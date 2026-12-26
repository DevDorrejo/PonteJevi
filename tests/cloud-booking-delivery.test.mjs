import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEnvironmentInjector } from '@angular/core';
import { CloudSyncService } from '../src/app/core/services/cloud-sync.service.ts';
import { SupabaseService } from '../src/app/core/services/supabase.service.ts';
import { TelemetryService } from '../src/app/core/services/telemetry.service.ts';

const USER = '10000000-0000-4000-8000-000000000001';
const APPOINTMENT = '10000000-0000-4000-8000-000000000002';
const BARBER = '10000000-0000-4000-8000-000000000003';

function setup(t, receipts, userId = USER) {
  const calls = [];
  const result = {
    select() { return this; },
    eq(field, value) { calls.push(['eq', field, value]); return this; },
    async maybeSingle() { return receipts.shift(); },
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: userId } } } }) },
    from(table) {
      assert.equal(table, 'appointments');
      return {
        upsert(row, options) { calls.push(['insert', row, options]); return result; },
        update(row) { calls.push(['update', row]); return result; },
        select() { return result; },
      };
    },
  };
  const injector = createEnvironmentInjector([
    CloudSyncService,
    { provide: SupabaseService, useValue: { client } },
    { provide: TelemetryService, useValue: {} },
  ]);
  t.after(() => injector.destroy());
  return { cloud: injector.get(CloudSyncService), calls };
}

function booking(create, fields = []) {
  return {
    id: APPOINTMENT, barberId: BARBER, clientId: USER, clientName: 'Cliente', status: 'confirmed',
    scheduledAt: '2026-12-26T14:00:00Z', queueOrder: 4, clientEtaMinutes: 5,
    cloudWrite: { userId: USER, revision: 'local', create, fields },
  };
}

test('reintenta la creación sin sobrescribir un turno ya confirmado en otro dispositivo', async (t) => {
  const { cloud, calls } = setup(t, [{ data: null }, { data: { id: APPOINTMENT } }]);
  await cloud.saveAppointment(booking(true), USER);
  assert.equal(calls[0][1].id, APPOINTMENT);
  assert.equal(calls[0][1].queue_order, 4);
  assert.deepEqual(calls[0][2], { onConflict: 'id', ignoreDuplicates: true });
  assert.deepEqual(calls.slice(1), [['eq', 'id', APPOINTMENT]]);
});

test('una actualización de ETA no vuelve a escribir el estado del turno', async (t) => {
  const { cloud, calls } = setup(t, [{ data: { id: APPOINTMENT } }]);
  await cloud.saveAppointment(booking(false, ['clientEtaMinutes']), USER);
  assert.deepEqual(calls, [['update', { client_eta_minutes: 5 }], ['eq', 'id', APPOINTMENT]]);
});

test('rechaza un pendiente de otra sesión y una actualización sin confirmación', async (t) => {
  const different = setup(t, [], BARBER);
  await assert.rejects(different.cloud.saveAppointment(booking(true), USER), /sesión/);
  assert.deepEqual(different.calls, []);
  const missing = setup(t, [{ data: null }]);
  await assert.rejects(missing.cloud.saveAppointment(booking(false, ['status']), USER), /Turno no disponible/);
});

test('evita enviar cambios de presentación como una actualización del barbero', async (t) => {
  const writes = [];
  const client = {
    from(table) {
      assert.equal(table, 'barbers');
      return { upsert: async (row) => { writes.push(row); } };
    },
  };
  const injector = createEnvironmentInjector([
    CloudSyncService,
    { provide: SupabaseService, useValue: { client, isCloudReady: () => true } },
    { provide: TelemetryService, useValue: {} },
  ]);
  t.after(() => injector.destroy());
  const cloud = injector.get(CloudSyncService);
  const previous = {
    currentUser: { id: USER },
    barbers: [{ id: BARBER, ownerId: USER, shopId: APPOINTMENT, name: 'Barbero', kind: 'barbershop',
      shopName: 'Local anterior', isAvailable: true, planTier: 'barber_free', services: [] }],
  };
  const updated = { ...previous, barbers: [{ ...previous.barbers[0], kind: 'independent', shopName: 'Local actual' }] };
  await cloud.pushStateDiff(previous, updated);
  assert.deepEqual(writes, []);
  await cloud.pushStateDiff(updated, { ...updated, barbers: [{ ...updated.barbers[0], isAvailable: false }] });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].is_available, false);
});
