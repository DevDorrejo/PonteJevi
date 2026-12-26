import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  computeCheckoutBalanceDop,
  summarizeSelectedServices,
} from '../src/app/core/models/barber.model.ts';

test('resume combos de múltiples servicios sumando duración y depósitos', () => {
  const single = summarizeSelectedServices([
    { id: 's1', barberId: 'b1', name: 'Skin Fade', category: 'Corte', durationMinutes: 35, priceDop: 550, active: true },
  ]);
  assert.equal(single.primaryServiceId, 's1');
  assert.equal(single.serviceName, 'Skin Fade');
  assert.equal(single.totalDurationMinutes, 35);
  assert.equal(single.totalPriceDop, 550);
  assert.equal(single.depositRequiredDop, 0);

  const combo = summarizeSelectedServices([
    { id: 's1', barberId: 'b1', name: 'Balayage', category: 'Color', durationMinutes: 260, priceDop: 4500, requiresDeposit: true, depositDop: 1000, active: true },
    { id: 's2', barberId: 'b1', name: 'Keratina', category: 'Tratamiento', durationMinutes: 240, priceDop: 3500, requiresDeposit: true, depositDop: 800, active: true },
    { id: 's3', barberId: 'b1', name: 'Blower', category: 'Peinado', durationMinutes: 180, priceDop: 800, active: true },
  ]);
  assert.equal(combo.serviceName, 'Balayage + 2 más');
  assert.equal(combo.totalDurationMinutes, 600); // clamped to 600m max
  assert.equal(combo.totalPriceDop, 8800);
  assert.equal(combo.depositRequiredDop, 1800);
  assert.equal(combo.items.length, 3);
});

test('calcula saldo restante descontando depósito verificado y evitando negativos', () => {
  assert.equal(
    computeCheckoutBalanceDop({ cutPriceDop: 4500, productsTotalDop: 700, tipDop: 300, depositPaidDop: 1000 }),
    4500
  );
  assert.equal(
    computeCheckoutBalanceDop({ cutPriceDop: 500, depositPaidDop: 1000 }),
    0
  );
  assert.equal(
    computeCheckoutBalanceDop({ cutPriceDop: 800, productsTotalDop: 500, loyaltyRewardApplied: true, depositPaidDop: 200 }),
    300
  );
});
