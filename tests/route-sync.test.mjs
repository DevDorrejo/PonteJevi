import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  estimateFallbackRoute,
  estimateTurnReadyMinutes,
  evaluateArrivalSync,
} from '../src/app/core/models/routing.model.ts';

function makeAppt(overrides = {}) {
  return {
    id: overrides.id ?? 'apt-1',
    clientId: overrides.clientId ?? 'c-1',
    clientName: overrides.clientName ?? 'Cliente',
    barberId: overrides.barberId ?? 'b-1',
    barberName: 'José',
    shopName: 'El Clásico',
    serviceId: 's-1',
    serviceName: 'Skin Fade',
    priceDop: 550,
    durationMinutes: overrides.durationMinutes ?? 30,
    dateLabel: 'Hoy',
    timeLabel: '12:00 PM',
    queueOrder: overrides.queueOrder ?? 1,
    isWalkIn: overrides.isWalkIn ?? false,
    status: overrides.status ?? 'confirmed',
    chairCode: 'Silla #1',
    createdAt: '2026-12-23T15:00:00Z',
    startedAt: overrides.startedAt,
  };
}

test('estimateFallbackRoute calcula distancia con factor vial y tiempos distintos para carro y a pie', () => {
  const origin = { latitude: 18.4628, longitude: -69.9182 };
  const dest = { latitude: 18.4721, longitude: -69.9396 };

  const driving = estimateFallbackRoute(origin, dest, 'driving', 1000);
  const walking = estimateFallbackRoute(origin, dest, 'walking', 1000);

  assert.equal(driving.source, 'fallback');
  assert.equal(driving.distanceMeters, walking.distanceMeters);
  assert.ok(driving.distanceMeters > 2000 && driving.distanceMeters < 4500);
  assert.ok(walking.durationMinutes > driving.durationMinutes);
  assert.ok(driving.polyline.length >= 2);
});

test('estimateTurnReadyMinutes suma tiempo restante en silla, turnos previos e ignora cancelled/no_show', () => {
  const now = Date.parse('2026-12-23T15:30:00Z');
  const inChair = makeAppt({
    id: 'apt-chair',
    status: 'in_service',
    durationMinutes: 40,
    queueOrder: 1,
    startedAt: new Date(now - 15 * 60_000).toISOString(), // 25 min remaining
  });
  const cancelled = makeAppt({ id: 'apt-cancel', status: 'cancelled', durationMinutes: 60, queueOrder: 2 });
  const noShow = makeAppt({ id: 'apt-noshow', status: 'no_show', durationMinutes: 45, queueOrder: 3 });
  const walkIn = makeAppt({ id: 'apt-walk', status: 'confirmed', isWalkIn: true, durationMinutes: 20, queueOrder: 4 });
  const target = makeAppt({ id: 'apt-target', status: 'confirmed', durationMinutes: 30, queueOrder: 5 });

  const ready = estimateTurnReadyMinutes(target, [inChair, cancelled, noShow, walkIn, target], now);
  assert.equal(ready, 45); // 25 remaining + 20 walk-in

  assert.equal(estimateTurnReadyMinutes(makeAppt({ id: 'c', status: 'called' }), [inChair], now), 0);
  assert.equal(estimateTurnReadyMinutes(makeAppt({ id: 'i', status: 'in_service' }), [inChair], now), 0);
});

test('evaluateArrivalSync clasifica arrived, wait, leave_now y late', () => {
  const arrived = evaluateArrivalSync(15, 1, 50);
  assert.equal(arrived.state, 'arrived');
  assert.equal(arrived.isArrived, true);

  const wait = evaluateArrivalSync(25, 10, 2200);
  assert.equal(wait.state, 'wait');
  assert.equal(wait.leaveInMinutes, 15);

  const now = evaluateArrivalSync(12, 11, 2200);
  assert.equal(now.state, 'leave_now');

  const late = evaluateArrivalSync(8, 18, 4200);
  assert.equal(late.state, 'late');
  assert.ok(late.leaveInMinutes < -3);
});
