import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEnvironmentInjector, signal } from '@angular/core';
import { Storage } from '@ionic/storage-angular';
import { OfflineStorageService } from '../src/app/core/services/offline-storage.service.ts';
import { NetworkService } from '../src/app/core/services/network.service.ts';

const KEY = 'ponte_jevi_offline_v2';
const emptyState = () => ({ currentUser: null, registeredAccounts: [], barbers: [], appointments: [] });
const appointment = (id, notes = 'Corte clásico') => ({
  id, notes, clientId: 'cliente', clientName: 'Cliente', barberId: 'barbero',
  barberName: 'Barbero', shopName: 'Barbería', serviceId: 'corte', serviceName: 'Corte',
  priceDop: 500, durationMinutes: 30, dateLabel: 'Hoy', timeLabel: '11:00 AM',
  status: 'confirmed', chairCode: '1', createdAt: '2026-12-03T10:00:00Z',
});

class LocalStorage {
  data = new Map();
  failWrite = false;
  beforeWrite = async () => {};
  afterWrite = () => {};
  async create() { return this; }
  async get(key) { return structuredClone(this.data.get(key) ?? null); }
  async set(key, value) {
    await this.beforeWrite(value);
    if (this.failWrite) {
      this.failWrite = false;
      throw new Error('Almacenamiento no disponible');
    }
    this.data.set(key, structuredClone(value));
    this.afterWrite(value);
  }
}

async function setup(t, db = new LocalStorage()) {
  const online = signal(false);
  const injector = createEnvironmentInjector([
    { provide: Storage, useValue: db },
    { provide: NetworkService, useValue: { isOnline: online } },
    { provide: OfflineStorageService, useClass: OfflineStorageService },
  ]);
  t.after(() => injector.destroy());
  const service = injector.get(OfflineStorageService);
  await service.initialize(emptyState());
  return { db, service, online };
}

test('guarda la cita en el destino antes de retirar su pendiente', async (t) => {
  const { db, service, online } = await setup(t);
  await service.saveAppState({ ...emptyState(), appointments: [appointment('uno')] });
  assert.equal(service.pendingCount(), 1);
  assert.equal(service.demoData().appointments.length, 0);
  assert.equal(await service.syncQueue(), 0);
  online.set(true);
  assert.equal(await service.syncQueue(), 1);
  const saved = await db.get(KEY);
  assert.equal(saved.demo.appointments[0].id, 'uno');
  assert.equal(saved.demo.appointments[0].notes, 'Corte clásico');
  assert.equal(saved.queue.length, 0);
  assert.ok(saved.lastSyncedAt);
});

test('recupera estado y cola después de cerrar y abrir sin conexión', async (t) => {
  const first = await setup(t);
  await first.service.saveAppState({ ...emptyState(), appointments: [appointment('uno')] });
  const second = await setup(t, first.db);
  const restored = await second.service.initialize(emptyState());
  assert.equal(restored.appointments[0].id, 'uno');
  assert.equal(second.service.pendingCount(), 1);
  assert.equal(await second.service.syncQueue(), 0);
  second.online.set(true);
  await second.service.syncQueue();
  assert.equal(second.service.demoData().appointments[0].id, 'uno');
});

test('conserva los pendientes y permite reintentar si falla la escritura del destino', async (t) => {
  const { db, service, online } = await setup(t);
  await service.saveAppState({ ...emptyState(), appointments: [appointment('uno')] });
  online.set(true);
  db.failWrite = true;
  t.mock.method(console, 'error', () => {});
  assert.equal(await service.syncQueue(), 0);
  assert.equal(service.pendingCount(), 1);
  assert.equal(service.demoData().appointments.length, 0);
  assert.equal((await db.get(KEY)).queue.length, 1);
  assert.ok(service.syncError());
  assert.equal(await service.syncQueue(), 1);
  assert.equal(service.pendingCount(), 0);
  assert.equal(service.syncError(), null);
});

test('una pérdida de red a mitad del proceso deja el resto para la siguiente conexión', async (t) => {
  const { db, service, online } = await setup(t);
  await service.saveAppState({ ...emptyState(), appointments: [appointment('uno'), appointment('dos')] });
  db.afterWrite = () => online.set(false);
  online.set(true);
  assert.equal(await service.syncQueue(), 1);
  assert.equal(service.pendingCount(), 1);
  assert.equal(service.recentSyncMessage(), null);
  db.afterWrite = () => {};
  online.set(true);
  assert.equal(await service.syncQueue(), 1);
  assert.equal(service.demoData().appointments.length, 2);
});

test('guarda ediciones y eliminaciones de citas y servicios sin duplicarlos', async (t) => {
  const { service, online } = await setup(t);
  const srv = { id: 'srv', barberId: 'barbero', name: 'Corte', category: 'Corte', durationMinutes: 30, priceDop: 500, active: true };
  const initial = { ...emptyState(), appointments: [appointment('uno')], barbers: [{ id: 'barbero', services: [srv] }] };
  await service.saveAppState(initial);
  online.set(true);
  await service.syncQueue();
  online.set(false);
  const edited = { ...initial, appointments: [appointment('uno', 'Con barba')],
    barbers: [{ id: 'barbero', services: [{ ...srv, active: false }] }] };
  await service.saveAppState(edited);
  online.set(true);
  await service.syncQueue();
  assert.equal(service.demoData().appointments.length, 1);
  assert.equal(service.demoData().appointments[0].notes, 'Con barba');
  assert.equal(service.demoData().services[0].active, false);
  await service.saveAppState(emptyState());
  await service.syncQueue();
  assert.deepEqual(service.demoData(), { appointments: [], services: [] });
  assert.equal(await service.syncQueue(), 0);
});

test('atiende guardados nuevos durante la sincronización sin perderlos', async (t) => {
  const { db, service, online } = await setup(t);
  await service.saveAppState({ ...emptyState(), appointments: [appointment('uno')] });
  let release;
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const pause = new Promise((resolve) => { release = resolve; });
  db.beforeWrite = async () => { entered(); await pause; };
  online.set(true);
  const syncing = service.syncQueue();
  await started;
  const saving = service.saveAppState({ ...emptyState(), appointments: [appointment('uno', 'Editada durante sync')] });
  release();
  await Promise.all([syncing, saving]);
  assert.equal(service.pendingCount(), 0);
  assert.equal(service.demoData().appointments.length, 1);
  assert.equal(service.demoData().appointments[0].notes, 'Editada durante sync');
});

test('dos intentos simultáneos no procesan dos veces la misma operación', async (t) => {
  const { service, online } = await setup(t);
  await service.saveAppState({ ...emptyState(), appointments: [appointment('uno')] });
  online.set(true);
  const counts = await Promise.all([service.syncQueue(), service.syncQueue()]);
  assert.equal(counts.reduce((sum, count) => sum + count, 0), 1);
  assert.equal(service.demoData().appointments.length, 1);
});

test('un guardado fallido no sustituye el estado durable ni anuncia éxito', async (t) => {
  const { db, service } = await setup(t);
  db.failWrite = true;
  const state = { ...emptyState(), appointments: [appointment('uno')] };
  await assert.rejects(service.saveAppState(state));
  assert.ok(service.storageError());
  assert.equal((await db.get(KEY)).state.appointments.length, 0);
  assert.equal(service.savedVersion(), 0);
  await service.saveAppState(state);
  assert.equal(service.storageError(), null);
  assert.equal((await db.get(KEY)).queue.length, 1);
});

test('restaura una lista vacía y migra los pendientes anteriores con sus datos', async (t) => {
  const db = new LocalStorage();
  db.data.set('ponte_jevi_ionic_state_v1', { ...emptyState(), appointments: [appointment('vieja')] });
  db.data.set('ponte_jevi_offline_queue_v1', [{
    id: 'pendiente', entityType: 'appointment', entityId: 'vieja', action: 'create',
    summary: 'Cita anterior', createdAt: '2026-12-01',
  }]);
  const { service, online } = await setup(t, db);
  online.set(true);
  await service.syncQueue();
  assert.equal(service.demoData().appointments[0].id, 'vieja');
  await service.saveAppState(emptyState());
  const restored = await service.initialize({ ...emptyState(), appointments: [appointment('no-debe-aparecer')] });
  assert.deepEqual(restored.appointments, []);
});

test('un error de lectura no reemplaza los datos existentes por una lista vacía', async (t) => {
  const { db, service } = await setup(t);
  await service.saveAppState({ ...emptyState(), appointments: [appointment('uno')] });
  const saved = await db.get(KEY);
  db.get = async () => { throw new Error('Lectura no disponible'); };
  await assert.rejects(service.initialize(emptyState()));
  assert.ok(service.storageError());
  assert.deepEqual(db.data.get(KEY), saved);
});
