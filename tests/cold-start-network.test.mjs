import '@angular/compiler';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { createEnvironmentInjector, signal, ɵChangeDetectionScheduler, ɵEffectScheduler } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { AppConfigService } from '../src/app/core/services/app-config.service.ts';
import { BarbershopStoreService } from '../src/app/core/services/barbershop-store.service.ts';
import { ChatService } from '../src/app/core/services/chat.service.ts';
import { NativeNotificationService } from '../src/app/core/services/native-notification.service.ts';
import { NetworkService } from '../src/app/core/services/network.service.ts';
import { SubscriptionService } from '../src/app/core/services/subscription.service.ts';
import { SupabaseService } from '../src/app/core/services/supabase.service.ts';
import { environment } from '../src/environments/environment.ts';

const userId = '20000000-0000-4000-8000-000000000001';
const firstId = '20000000-0000-4000-8000-000000000002';
const secondId = '20000000-0000-4000-8000-000000000003';

function setup(t, providers) {
  const injector = createEnvironmentInjector([
    { provide: ɵChangeDetectionScheduler, useValue: { notify() {} } },
    { provide: ɵEffectScheduler, useValue: { add() {}, remove() {}, schedule() {}, flush() {} } },
    { provide: NetworkService, useValue: { isOnline: signal(true) } },
    ...providers,
  ]);
  t.after(() => injector.destroy());
  return injector;
}

test('agrupa los chats cerrados y carga una sola vez el historial al abrir un chat', async (t) => {
  const queries = [];
  let subscribed;
  const channel = {
    on() { return this; },
    subscribe(onStatus) { subscribed = onStatus; return this; },
  };
  const client = {
    channel: () => channel,
    removeChannel() {},
    from(table) {
      assert.equal(table, 'appointment_messages');
      const query = {
        select() { return this; },
        order() { return this; },
        in(field, value) { queries.push([field, value]); return this; },
        eq(field, value) { queries.push([field, value]); return this; },
        range() { return Promise.resolve({ data: [], error: null }); },
        limit() { return Promise.resolve({ data: [], error: null }); },
      };
      return query;
    },
  };
  const store = { currentUser: signal({ id: userId }), currentRole: () => 'barber', messages: () => [] };
  const chat = setup(t, [ChatService,
    { provide: BarbershopStoreService, useValue: store },
    { provide: SupabaseService, useValue: { client, isCloudReady: () => true } },
  ]).get(ChatService);
  t.after(() => chat.setForeground(false));

  chat.subscribeToAppointment(firstId, false);
  chat.subscribeToAppointment(secondId, false);
  chat.connect(userId);
  assert.deepEqual(queries, []);
  subscribed('SUBSCRIBED');
  await setImmediate();
  assert.deepEqual(queries, [['appointment_id', [firstId, secondId]], ['read_by_barber', false]]);

  chat.unsubscribeFromAppointment(firstId, false);
  chat.subscribeToAppointment(firstId, true);
  chat.subscribeToAppointment(firstId, true);
  await setImmediate();
  assert.deepEqual(queries.slice(2), [['appointment_id', firstId]]);
});

test('reutiliza un registro push confirmado entre inicios y registra un token nuevo', async (t) => {
  const oldPlatform = Capacitor.getPlatform;
  const oldHeaders = Capacitor.PluginHeaders;
  const oldPromise = Capacitor.nativePromise;
  const oldUrl = environment.supabaseUrl;
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  } });
  Capacitor.getPlatform = () => 'android';
  environment.supabaseUrl = 'https://example.test';
  Capacitor.PluginHeaders = [{ name: 'MobilePush', methods: [{ name: 'prepare', rtype: 'promise' }] }];
  let token = 'primer-token-ficticio';
  Capacitor.nativePromise = async () => ({ installationId: firstId, credential: 'credencial-ficticia', token });
  t.after(() => {
    Capacitor.getPlatform = oldPlatform;
    Capacitor.PluginHeaders = oldHeaders;
    Capacitor.nativePromise = oldPromise;
    environment.supabaseUrl = oldUrl;
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage);
    else delete globalThis.localStorage;
  });
  const { MobilePushService } = await import('../src/app/core/services/mobile-push.service.ts');
  const calls = [];
  const client = { functions: { invoke: async (_name, { body }) => { calls.push(body.fcmToken); return {}; } } };
  const providers = [MobilePushService,
    { provide: BarbershopStoreService, useValue: { currentUser: signal({ id: userId }), isReady: signal(true) } },
    { provide: AppConfigService, useValue: { isFeatureEnabled: () => true } },
    { provide: NativeNotificationService, useValue: { permissionStatus: async () => true } },
    { provide: SupabaseService, useValue: { client, isCloudReady: () => true } },
  ];
  assert.equal(await setup(t, providers).get(MobilePushService).refresh(userId), true);
  const receipt = storage.get('pj-push-registration');
  assert.ok(receipt);
  assert.doesNotMatch(receipt, /primer-token-ficticio|credencial-ficticia/);

  const restarted = setup(t, providers).get(MobilePushService);
  assert.equal(await restarted.refresh(userId), true);
  assert.equal(restarted.registered(), true);
  assert.deepEqual(calls, ['primer-token-ficticio']);
  token = 'nuevo-token-ficticio';
  assert.equal(await restarted.refresh(userId), true);
  assert.deepEqual(calls, ['primer-token-ficticio', 'nuevo-token-ficticio']);
});

test('comparte las solicitudes de suscripción entre dos cargas de inicio', async (t) => {
  const requests = [];
  const channel = { on() { return this; }, subscribe() { return this; } };
  const client = {
    from(table) {
      requests.push(table);
      return {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        maybeSingle: async () => ({ data: null }),
        limit: async () => ({ data: [] }),
        then: (resolve) => Promise.resolve({ data: [] }).then(resolve),
      };
    },
    rpc: async (name) => {
      requests.push(name);
      return { data: { id: firstId, user_id: userId, plan_tier: 'barber_free', status: 'active' } };
    },
    channel: () => channel,
  };
  const store = {
    currentUser: signal({ id: userId, role: 'barber' }), isProUser: () => true, isSuperAdmin: () => false,
    setPaywallLocked() {}, applySyncedPlanTier() {},
  };
  const service = setup(t, [SubscriptionService,
    { provide: BarbershopStoreService, useValue: store },
    { provide: SupabaseService, useValue: { client, isCloudReady: () => true } },
  ]).get(SubscriptionService);
  await Promise.all([service.loadMySubscription(), service.loadMySubscription()]);
  assert.deepEqual(requests, [
    'platform_billing_settings', 'platform_bank_accounts', 'subscription_payments', 'sync_my_subscription_state',
  ]);
});
