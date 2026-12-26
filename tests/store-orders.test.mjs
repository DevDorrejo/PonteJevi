import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  computeBusinessStats,
  computeDailyCashSummary,
  filterStoreOrdersByPeriod,
} from '../src/app/core/models/analytics.model.ts';

const NOW = Date.parse('2026-12-26T16:00:00.000Z');
const TODAY_KEY = '2026-12-26';

function sampleOrder(overrides = {}) {
  return {
    id: 'ord-1',
    orderCode: 'PJ-A1B2C3',
    clientId: 'cli-1',
    ownerId: 'own-1',
    shopId: 'shop-1',
    clientName: 'Ana Pérez',
    shopName: 'Salón Bella',
    items: [
      { productId: 'p1', name: 'Mascarilla Keratina', qty: 2, unitPriceDop: 700 },
    ],
    totalDop: 1400,
    status: 'completed',
    stockReserved: false,
    paymentMethod: 'transfer',
    paymentVerified: true,
    expiresAt: '2026-12-28T16:00:00.000Z',
    completedAt: '2026-12-26T15:00:00.000Z',
    createdAt: '2026-12-26T14:00:00.000Z',
    ...overrides,
  };
}

test('filtra pedidos de tienda por período respetando límite del historial', () => {
  const orders = [
    sampleOrder({ id: 'recent', completedAt: new Date(NOW - 2 * 86_400_000).toISOString() }),
    sampleOrder({ id: 'old', completedAt: new Date(NOW - 20 * 86_400_000).toISOString() }),
  ];

  assert.deepEqual(
    filterStoreOrdersByPeriod(orders, '30d', 7, NOW).map((o) => o.id),
    ['recent']
  );
  assert.deepEqual(
    filterStoreOrdersByPeriod(orders, '30d', null, NOW).map((o) => o.id),
    ['recent', 'old']
  );
});

test('suma pedidos completados sin duplicar citas ni incluir cancelados o vencidos', () => {
  const barbers = [{ id: 'b1', name: 'Laura', commissionPct: 60 }];
  const appointments = [
    {
      id: 'apt-1',
      clientId: 'cli-1',
      clientName: 'Ana Pérez',
      barberId: 'b1',
      barberName: 'Laura',
      shopName: 'Salón Bella',
      serviceId: 's1',
      serviceName: 'Lavado y Blower',
      priceDop: 800,
      durationMinutes: 60,
      dateLabel: 'Hoy',
      timeLabel: '10:00 AM',
      status: 'completed',
      chairCode: 'Estación #1',
      productItems: [{ productId: 'p2', name: 'Gotero Brillo', qty: 1, unitPriceDop: 500 }],
      productsTotalDop: 500,
      paymentMethod: 'cash',
      tipDop: 100,
      completedAt: '2026-12-26T14:30:00.000Z',
      createdAt: '2026-12-26T13:00:00.000Z',
    },
  ];
  const storeOrders = [
    sampleOrder({ id: 'ord-completed', paymentMethod: 'transfer', totalDop: 1400 }),
    sampleOrder({ id: 'ord-cancelled', status: 'cancelled', totalDop: 900 }),
    sampleOrder({ id: 'ord-expired', status: 'expired', totalDop: 600 }),
    sampleOrder({ id: 'ord-pending', status: 'pending', totalDop: 500 }),
  ];

  const stats = computeBusinessStats(appointments, barbers, [], storeOrders);
  assert.equal(stats.totalCutsRevenueDop, 800);
  assert.equal(stats.totalProductsRevenueDop, 1900); // 500 cita + 1400 pedido completado
  assert.equal(stats.totalRevenueDop, 2700);
  assert.equal(stats.paymentBreakdown.cashDop, 1400); // 800 + 500 + 100 propina
  assert.equal(stats.paymentBreakdown.transferDop, 1400);
  assert.equal(stats.topProducts[0].name, 'Mascarilla Keratina');
  assert.equal(stats.topProducts[0].count, 2);

  const cashClose = computeDailyCashSummary(appointments, [], TODAY_KEY, storeOrders);
  assert.equal(cashClose.systemCashDop, 1400);
  assert.equal(cashClose.systemTransferDop, 1400);
  assert.equal(cashClose.systemCardDop, 0);
  assert.equal(cashClose.expectedCashDop, 1400);
});
