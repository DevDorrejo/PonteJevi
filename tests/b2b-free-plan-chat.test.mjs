import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEnvironmentInjector, signal, ɵChangeDetectionScheduler, ɵEffectScheduler } from '@angular/core';
import { FREE_PLAN_MAX_ACTIVE_SERVICES } from '../src/app/core/models/barber.model.ts';
import { BarbershopStoreService } from '../src/app/core/services/barbershop-store.service.ts';
import { ChatService } from '../src/app/core/services/chat.service.ts';
import { NetworkService } from '../src/app/core/services/network.service.ts';
import { OfflineStorageService } from '../src/app/core/services/offline-storage.service.ts';
import { SupabaseService } from '../src/app/core/services/supabase.service.ts';

function setup(t) {
  const online = signal(true);
  const offlineMock = {
    savedVersion: signal(0),
    pendingCount: signal(0),
    initialize: async (initial) => initial,
    saveAppState: async () => {},
    syncQueue: async () => 0,
  };
  const supabaseMock = {
    client: null,
    isConfigured: signal(false),
    isCloudReady: signal(false),
  };

  const injector = createEnvironmentInjector([
    { provide: ɵChangeDetectionScheduler, useValue: { notify() {} } },
    { provide: ɵEffectScheduler, useValue: { add() {}, remove() {}, schedule() {}, flush() {} } },
    { provide: NetworkService, useValue: { isOnline: online, reconnectCount: signal(0) } },
    { provide: OfflineStorageService, useValue: offlineMock },
    { provide: SupabaseService, useValue: supabaseMock },
    { provide: BarbershopStoreService, useClass: BarbershopStoreService },
    { provide: ChatService, useClass: ChatService },
  ]);
  t.after(() => injector.destroy());

  return {
    store: injector.get(BarbershopStoreService),
    chat: injector.get(ChatService),
  };
}

test('Plan Gratis limita barbero independiente a 1 local y máximo 6 cortes activos', async (t) => {
  const { store } = setup(t);
  store.loginWithDemo('barber');

  const barber = store.currentBarberProfile();
  assert.ok(barber);
  assert.equal(store.currentPlanTier(), 'barber_free');
  assert.equal(store.currentOwnerShops().length, 1);

  // 2nd shop blocked on Free Plan
  const secondShop = store.addShop({ name: 'Otro Local', district: 'Naco', address: 'C/ 1' });
  assert.equal(secondShop.ok, false);

  // Seed starts with 4 active services -> add 2 more (total 6)
  assert.equal(store.getActiveServiceCount(barber.id), 4);
  assert.equal(
    store.addBarberService(barber.id, { name: 'Corte 5', category: 'Corte', durationMinutes: 25, priceDop: 400 }).ok,
    true
  );
  assert.equal(
    store.addBarberService(barber.id, { name: 'Corte 6', category: 'Corte', durationMinutes: 25, priceDop: 400 }).ok,
    true
  );
  assert.equal(store.getActiveServiceCount(barber.id), FREE_PLAN_MAX_ACTIVE_SERVICES);

  // 7th active blocked
  const seventh = store.addBarberService(barber.id, {
    name: 'Corte 7',
    category: 'Corte',
    durationMinutes: 25,
    priceDop: 400,
  });
  assert.equal(seventh.ok, false);

  // Adding paused 7th is allowed, activating it is blocked
  const pausedSeventh = store.addBarberService(barber.id, {
    name: 'Corte 7 Pausado',
    category: 'Corte',
    durationMinutes: 25,
    priceDop: 400,
    active: false,
  });
  assert.equal(pausedSeventh.ok, true);
  assert.equal(store.toggleServiceActive(barber.id, pausedSeventh.service.id).ok, false);

  // 1-tap upgrade lifts caps
  assert.equal(store.upgradeBarberToBarbershop('Studio Pro RD').ok, true);
  assert.equal(store.currentRole(), 'shop_owner');
  assert.equal(store.currentPlanTier(), 'shop_pro');
  assert.equal(store.addShop({ name: 'Sucursal 2', district: 'Piantini', address: 'Av. 27' }).ok, true);
  assert.equal(store.toggleServiceActive(barber.id, pausedSeventh.service.id).ok, true);
});

test('Mi Barbero de Confianza persiste y cola soporta presencial, no_show y ETA en vivo', (t) => {
  const { store } = setup(t);
  store.loginWithDemo('client');
  assert.equal(store.trustedBarber()?.id, 'barber-jose');

  store.setTrustedBarber('barber-carlos');
  store.setOpenTrustedCatalogFirst(false);
  assert.equal(store.trustedBarber()?.id, 'barber-carlos');
  assert.equal(store.currentUser()?.openTrustedCatalogFirst, false);

  const walkIn = store.addWalkInAppointment({ barberId: 'barber-jose', clientName: 'Pedro WalkIn' });
  assert.ok(walkIn);
  assert.equal(walkIn.isWalkIn, true);

  store.updateClientLiveEta(walkIn.id, 9, 1800, true);
  const updated = store.appointments().find((a) => a.id === walkIn.id);
  assert.equal(updated.clientEtaMinutes, 9);
  assert.equal(updated.clientShareEta, true);

  store.markNoShow(walkIn.id);
  assert.equal(store.appointments().find((a) => a.id === walkIn.id).status, 'no_show');
});

test('ChatService envía mensajes, calcula no leídos y marca leídos por rol', (t) => {
  const { store, chat } = setup(t);
  store.loginWithDemo('client');
  const active = store.clientActiveAppointment();
  assert.ok(active);

  const beforeClientUnread = chat.unreadCount(active.id, 'client');
  assert.ok(beforeClientUnread >= 1);

  chat.markRead(active.id, 'client');
  assert.equal(chat.unreadCount(active.id, 'client'), 0);

  const sent = chat.sendMessage({
    appointmentId: active.id,
    senderId: store.currentUser().id,
    senderName: store.currentUser().name,
    senderRole: 'client',
    body: 'Ya voy bajando.',
  });
  assert.ok(sent);
  assert.equal(chat.unreadCount(active.id, 'client'), 0);
  assert.ok(chat.unreadCount(active.id, 'shop_owner') >= 1);

  chat.markRead(active.id, 'shop_owner');
  assert.equal(chat.unreadCount(active.id, 'shop_owner'), 0);
});
