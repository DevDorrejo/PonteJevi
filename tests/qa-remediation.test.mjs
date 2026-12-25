import '@angular/compiler';
import {
  createEnvironmentInjector,
  signal,
  ɵChangeDetectionScheduler,
  ɵEffectScheduler,
} from '@angular/core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { BarbershopStoreService } from '../src/app/core/services/barbershop-store.service.ts';
import { NetworkService } from '../src/app/core/services/network.service.ts';
import { OfflineStorageService } from '../src/app/core/services/offline-storage.service.ts';
import { SupabaseService } from '../src/app/core/services/supabase.service.ts';

import {
  buildHistoryCsvPreview,
  buildWhatsAppRebookingUrl,
  computeDailyCashSummary,
  computeSavingsAndInvestable,
  summarizeExpensesByCategory,
} from '../src/app/core/models/analytics.model.ts';
import {
  CUT_TRASH_RETENTION_DAYS,
  computeShopChairSlots,
  parseChairNumber,
} from '../src/app/core/models/barber.model.ts';
import {
  buildExternalNavigationUrl,
  buildNominatimFallbackLandmarks,
  parseOverpassLandmarks,
} from '../src/app/core/models/osm.model.ts';
import {
  composeInternationalPhone,
  formatPhoneForCountry,
  formatPhoneNumber,
  isValidPhoneNumber,
  normalizePhoneForWhatsApp,
  splitPhoneWithCountry,
} from '../src/app/core/models/phone.model.ts';
import {
  buildBarberShareUrl,
  buildWalkInCheckInUrl,
  parseBookingDeepLink,
} from '../src/app/core/models/qr.model.ts';
import { guardWalkingDurationMinutes } from '../src/app/core/models/routing.model.ts';
import {
  buildSmartBookingDays,
  formatClosedDayMessage,
} from '../src/app/core/models/working-hours.model.ts';

test('QA-06: closed day copy matches exact requested phrasing', () => {
  assert.equal(formatClosedDayMessage(), 'No se estará laborando, elige otra fecha');
  assert.equal(formatClosedDayMessage('Día libre'), 'No se estará laborando, elige otra fecha');
  assert.equal(
    formatClosedDayMessage('Navidad'),
    'No se estará laborando (Navidad), elige otra fecha'
  );

  // Sunday closed day in Lun-Sáb schedule leaves closedReason empty so default phrasing applies
  const sundayNoon = new Date(2026, 11, 27, 12, 0, 0);
  const days = buildSmartBookingDays({
    workingHours: 'Lun - Sáb · 9:00 AM - 7:30 PM',
    now: sundayNoon,
    daysCount: 1,
  });
  assert.equal(days[0].isClosed, true);
  assert.equal(formatClosedDayMessage(days[0].closedReason), 'No se estará laborando, elige otra fecha');
});

test('QA-02: QR URLs use https://pontejevi.app/book and parser accepts .app/.com/.do and scheme', () => {
  const url = buildBarberShareUrl('barber-jose', true);
  assert.equal(url, 'https://pontejevi.app/book?barberId=barber-jose&trusted=1');
  const parsed = parseBookingDeepLink(url);
  assert.deepEqual(parsed, { barberId: 'barber-jose', trusted: true, checkin: false });

  const walkIn = buildWalkInCheckInUrl('barber-carlos');
  assert.equal(walkIn, 'https://pontejevi.app/book?barberId=barber-carlos&trusted=1&checkin=1');
  assert.deepEqual(parseBookingDeepLink(walkIn), {
    barberId: 'barber-carlos',
    trusted: true,
    checkin: true,
  });

  assert.deepEqual(parseBookingDeepLink('pontejevi://book?barberId=barber-1&trusted=1'), {
    barberId: 'barber-1',
    trusted: true,
    checkin: false,
  });

  assert.deepEqual(parseBookingDeepLink('https://pontejevi.com/book?barberId=barber-2'), {
    barberId: 'barber-2',
    trusted: true,
    checkin: false,
  });

  assert.deepEqual(parseBookingDeepLink('https://pontejevi.do/book?barberId=barber-3'), {
    barberId: 'barber-3',
    trusted: true,
    checkin: false,
  });

  assert.equal(parseBookingDeepLink('https://pontejevi.rd/book?barberId=barber-old'), null);
  assert.equal(parseBookingDeepLink('https://evil.example/book?barberId=barber-1'), null);
});

test('QA-10: walking ETA sanity guard catches car-speed durations from demo server', () => {
  // 2000m in 300s (24 km/h) is car speed -> recompute at 4.8 km/h = 25 min
  assert.equal(guardWalkingDurationMinutes(2000, 300), 25);
  // 2000m in 1560s (4.6 km/h) is realistic walking -> keep ~26 min
  assert.equal(guardWalkingDurationMinutes(2000, 1560), 26);
  // Very close distance returns 0 min
  assert.equal(guardWalkingDurationMinutes(20, 10), 0);
});

test('QA-12: expense category summary and savings/investable math', () => {
  const summary = summarizeExpensesByCategory([
    { id: '1', ownerId: 'u', category: 'Insumos', description: 'Navajas', amountDop: 1000, incurredAt: '2026-12-20T12:00:00Z', createdAt: '2026-12-20T12:00:00Z' },
    { id: '2', ownerId: 'u', category: 'Insumos', description: 'Alcohol', amountDop: 500, incurredAt: '2026-12-21T12:00:00Z', createdAt: '2026-12-21T12:00:00Z' },
    { id: '3', ownerId: 'u', category: 'Alquiler', description: 'Local', amountDop: 500, incurredAt: '2026-12-22T12:00:00Z', createdAt: '2026-12-22T12:00:00Z' },
  ]);
  assert.equal(summary.length, 2);
  assert.equal(summary[0].category, 'Insumos');
  assert.equal(summary[0].count, 2);
  assert.equal(summary[0].totalDop, 1500);
  assert.equal(summary[0].pct, 75);

  assert.deepEqual(computeSavingsAndInvestable(10000, 20), {
    savingsDop: 2000,
    investableDop: 8000,
  });
  assert.deepEqual(computeSavingsAndInvestable(-500, 20), {
    savingsDop: 0,
    investableDop: 0,
  });
});

test('QA-14: CSV preview matches downloadable CSV output and sums completed revenue', () => {
  const preview = buildHistoryCsvPreview([
    {
      id: 'a1',
      clientId: 'c1',
      clientName: 'Juan Pérez',
      barberId: 'b1',
      barberName: 'José',
      shopName: 'El Clásico',
      serviceId: 's1',
      serviceName: 'Skin Fade',
      priceDop: 550,
      productsTotalDop: 450,
      durationMinutes: 35,
      dateLabel: 'Hoy',
      timeLabel: '10:00 AM',
      status: 'completed',
      chairCode: 'Silla #1',
      createdAt: '2026-12-24T14:00:00Z',
    },
    {
      id: 'a2',
      clientId: 'c2',
      clientName: 'Luis',
      barberId: 'b1',
      barberName: 'José',
      shopName: 'El Clásico',
      serviceId: 's1',
      serviceName: 'Fade',
      priceDop: 500,
      durationMinutes: 35,
      dateLabel: 'Hoy',
      timeLabel: '11:00 AM',
      status: 'cancelled',
      chairCode: 'Silla #1',
      createdAt: '2026-12-24T15:00:00Z',
    },
  ]);
  assert.equal(preview.rows.length, 2);
  assert.equal(preview.rows[0][0], '2026-12-24 14:00');
  assert.equal(preview.rows[1][0], '2026-12-24 15:00');
  assert.ok(!preview.rows[0][0].includes('T'));
  assert.equal(preview.totalRevenueDop, 1000);
  assert.ok(preview.csv.startsWith('Fecha,Cliente,Barbero,Local,Servicio,Estado,Corte RD$,Productos RD$,Total RD$'));
});

test('QA-15: daily cash reconciliation computes expected cash net of expenses', () => {
  const day = '2026-12-24';
  const summary = computeDailyCashSummary(
    [
      {
        id: '1', clientId: 'c1', clientName: 'A', barberId: 'b1', barberName: 'J', shopName: 'S',
        serviceId: 's1', serviceName: 'Fade', priceDop: 700, tipDop: 100, paymentMethod: 'cash',
        durationMinutes: 30, dateLabel: 'Hoy', timeLabel: '9:00 AM', status: 'completed', chairCode: 'S1',
        completedAt: '2026-12-24T13:00:00.000Z', createdAt: '2026-12-24T13:00:00.000Z',
      },
      {
        id: '2', clientId: 'c2', clientName: 'B', barberId: 'b1', barberName: 'J', shopName: 'S',
        serviceId: 's1', serviceName: 'Fade', priceDop: 600, paymentMethod: 'transfer',
        durationMinutes: 30, dateLabel: 'Hoy', timeLabel: '10:00 AM', status: 'completed', chairCode: 'S1',
        completedAt: '2026-12-24T14:00:00.000Z', createdAt: '2026-12-24T14:00:00.000Z',
      },
    ],
    [
      {
        id: 'e1', ownerId: 'u', category: 'Insumos', description: 'Agua', amountDop: 200,
        incurredAt: '2026-12-24T15:00:00.000Z', createdAt: '2026-12-24T15:00:00.000Z',
      },
    ],
    day
  );
  assert.equal(summary.systemCashDop, 800);
  assert.equal(summary.systemTransferDop, 600);
  assert.equal(summary.cashExpensesDop, 200);
  assert.equal(summary.expectedCashDop, 600);
  assert.equal(summary.completedCount, 2);
});

test('QA-16: international country phone parsing, formatting, and WhatsApp links', () => {
  assert.equal(composeInternationalPhone('+1', '8095551234'), '(809) 555-1234');
  assert.equal(composeInternationalPhone('+34', '612345678'), '+34 612 345 678');
  assert.equal(formatPhoneForCountry('612345678', '+34'), '612 345 678');
  assert.equal(formatPhoneNumber('+34 612345678'), '+34 612 345 678');
  assert.equal(formatPhoneNumber('8095550142'), '(809) 555-0142');

  const esSplit = splitPhoneWithCountry('+34 612 345 678');
  assert.equal(esSplit.countryCode, 'ES');
  assert.equal(esSplit.dialCode, '+34');
  assert.equal(esSplit.localNumber, '612 345 678');

  assert.equal(normalizePhoneForWhatsApp('+34 612 345 678'), '34612345678');
  assert.equal(normalizePhoneForWhatsApp('(809) 555-0142'), '18095550142');
  assert.ok(buildWhatsAppRebookingUrl('+34 612 345 678', 'Ana', 'RD').includes('wa.me/34612345678'));
});

test('QA-17: cut trash retention constant is 7 days', () => {
  assert.equal(CUT_TRASH_RETENTION_DAYS, 7);
});

test('QA-21: chair number parsing and availability slot calculation', () => {
  assert.equal(parseChairNumber('Silla #3'), 3);
  assert.equal(parseChairNumber('Estudio #1'), 1);
  assert.equal(parseChairNumber('Sin asignar'), null);

  const slots = computeShopChairSlots(3, [
    { id: 'b1', chairLabel: 'Silla #1', name: 'José', deletedAt: null },
    { id: 'b2', chairLabel: 'Silla #2', name: 'Luis', deletedAt: '2026-12-24T12:00:00Z' },
  ]);
  assert.equal(slots.length, 3);
  assert.equal(slots[0].available, false);
  assert.equal(slots[0].occupiedByName, 'José');
  assert.equal(slots[1].available, true, 'barbero eliminado debe liberar su silla');
  assert.equal(slots[2].available, true);

  // Exclude self while editing keeps own chair selectable
  const editSlots = computeShopChairSlots(
    3,
    [{ id: 'b1', chairLabel: 'Silla #1', name: 'José', deletedAt: null }],
    'b1'
  );
  assert.equal(editSlots[0].available, true);
});

test('QA-22: parseOverpassLandmarks deduplicates and sorts nearest first', () => {
  const origin = { latitude: 18.4721, longitude: -69.9396 };
  const parsed = parseOverpassLandmarks(
    {
      elements: [
        { lat: 18.4730, lon: -69.9396, tags: { name: 'Colmado Sol', shop: 'convenience' } },
        { lat: 18.4723, lon: -69.9396, tags: { name: 'Farmacia Carol', amenity: 'pharmacy' } },
        { lat: 18.4723, lon: -69.9396, tags: { name: 'farmacia carol', amenity: 'pharmacy' } },
        { center: { lat: 18.4725, lon: -69.9398 }, tags: { name: 'Torre Piantini', building: 'yes' } },
      ],
    },
    origin
  );
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].name, 'Farmacia Carol');
  assert.equal(parsed[0].kind, 'Salud');
  assert.equal(parsed[1].kind, 'Edificio / Casa');
  assert.equal(parsed[2].kind, 'Comercio');
  assert.ok(parsed[0].distanceMeters <= parsed[1].distanceMeters);
});

test('QA-22: buildNominatimFallbackLandmarks returns street/sector reference when Overpass is empty', () => {
  const origin = { latitude: 18.4721, longitude: -69.9396 };
  const fallback = buildNominatimFallbackLandmarks(
    {
      displayName: 'Av. Winston Churchill, Piantini, Santo Domingo',
      shortAddress: 'Av. Winston Churchill',
      district: 'Piantini',
      latitude: 18.4722,
      longitude: -69.9396,
    },
    origin
  );
  assert.equal(fallback.length, 2);
  assert.equal(fallback[0].name, 'Av. Winston Churchill');
  assert.equal(fallback[0].kind, 'Calle');
  assert.equal(fallback[1].name, 'Piantini');
  assert.equal(fallback[1].kind, 'Sector');
  assert.deepEqual(buildNominatimFallbackLandmarks(null, origin), []);
});

test('buildExternalNavigationUrl supports Android geo chooser (Waze/Maps), iOS Apple Maps, and OSM web', () => {
  const androidUrl = buildExternalNavigationUrl(18.4721, -69.9396, 'Barbería El Clásico', 'android');
  assert.equal(
    androidUrl,
    'geo:18.4721,-69.9396?q=18.4721,-69.9396(Barber%C3%ADa%20El%20Cl%C3%A1sico)'
  );
  const iosUrl = buildExternalNavigationUrl(18.4721, -69.9396, 'Barbería El Clásico', 'ios');
  assert.equal(
    iosUrl,
    'https://maps.apple.com/?daddr=18.4721,-69.9396&q=Barber%C3%ADa%20El%20Cl%C3%A1sico'
  );
  const webUrl = buildExternalNavigationUrl(18.4721, -69.9396, 'Barbería El Clásico', 'web');
  assert.equal(webUrl, 'https://www.openstreetmap.org/directions?to=18.4721%2C-69.9396');
});

test('assetlinks.json binds com.pontejevi.app to a valid SHA-256 certificate fingerprint', () => {
  const raw = fs.readFileSync(new URL('../src/.well-known/assetlinks.json', import.meta.url), 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(Array.isArray(parsed), true);
  assert.equal(parsed[0].target.package_name, 'com.pontejevi.app');
  const fp = parsed[0].target.sha256_cert_fingerprints[0];
  assert.match(fp, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
});

test('isValidPhoneNumber enforces 10 digits for +1 and 7-12 digits for international dials', () => {
  assert.equal(isValidPhoneNumber('', '+1'), false);
  assert.equal(isValidPhoneNumber('(809) 555-01', '+1'), false);
  assert.equal(isValidPhoneNumber('(809) 555-0142', '+1'), true);
  assert.equal(isValidPhoneNumber('18095550142', '+1'), true);
  assert.equal(isValidPhoneNumber('123456', '+34'), false);
  assert.equal(isValidPhoneNumber('612 345 678', '+34'), true);
});

test('switchSuperAdminMode enforces guard and preserves data across client, barber, and shop_owner', async (t) => {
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
  ]);
  t.after(() => injector.destroy());

  const store = injector.get(BarbershopStoreService);
  await store.readyPromise;

  // Regular user cannot switch modes
  store.completeGoogleSignIn({
    id: '11111111-1111-4111-8111-111111111111',
    email: 'regular@example.com',
    name: 'Regular Client',
    role: 'client',
    phone: '(809) 555-0100',
    isSuperAdmin: false,
  });
  const denied = store.switchSuperAdminMode('shop_owner', 'shop_pro');
  assert.equal(denied.ok, false);
  assert.equal(store.currentRole(), 'client');

  // Super-admin switches client -> barber -> shop_owner -> client -> barber
  store.completeGoogleSignIn({
    id: '22222222-2222-4222-8222-222222222222',
    email: 'admin@example.com',
    name: 'Super Admin',
    role: 'client',
    phone: '(809) 555-0199',
    isSuperAdmin: true,
  });
  assert.equal(store.isSuperAdmin(), true);

  const toBarber = store.switchSuperAdminMode('barber', 'barber_free');
  assert.equal(toBarber.ok, true);
  assert.equal(toBarber.route, '/pro/queue');
  assert.equal(store.currentRole(), 'barber');
  assert.equal(store.currentPlanTier(), 'barber_free');

  const firstShop = store.shops().find((s) => s.ownerId === '22222222-2222-4222-8222-222222222222');
  const firstBarber = store.barbers().find((b) => b.ownerId === '22222222-2222-4222-8222-222222222222');
  assert.ok(firstShop);
  assert.ok(firstBarber);
  assert.match(firstShop.id, /^[0-9a-f-]{36}$/i);
  assert.match(firstBarber.id, /^[0-9a-f-]{36}$/i);
  assert.match(firstBarber.services[0].id, /^[0-9a-f-]{36}$/i);

  const toShop = store.switchSuperAdminMode('shop_owner', 'shop_multi');
  assert.equal(toShop.ok, true);
  assert.equal(toShop.route, '/pro/queue');
  assert.equal(store.currentRole(), 'shop_owner');
  assert.equal(store.currentPlanTier(), 'shop_multi');

  const toClient = store.switchSuperAdminMode('client');
  assert.equal(toClient.ok, true);
  assert.equal(toClient.route, '/client/home');
  assert.equal(store.currentRole(), 'client');

  const backToBarber = store.switchSuperAdminMode('barber', 'barber_store');
  assert.equal(backToBarber.ok, true);
  assert.equal(store.currentRole(), 'barber');
  assert.equal(store.currentPlanTier(), 'barber_store');

  // Reuses exact same shop and barber records without duplicating
  const shopsAfter = store.shops().filter((s) => s.ownerId === '22222222-2222-4222-8222-222222222222');
  const barbersAfter = store.barbers().filter((b) => b.ownerId === '22222222-2222-4222-8222-222222222222');
  assert.equal(shopsAfter.length, 1);
  assert.equal(barbersAfter.length, 1);
  assert.equal(shopsAfter[0].id, firstShop.id);
  assert.equal(barbersAfter[0].id, firstBarber.id);
});
