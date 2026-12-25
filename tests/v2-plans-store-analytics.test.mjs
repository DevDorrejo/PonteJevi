import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEnvironmentInjector, signal, ɵChangeDetectionScheduler, ɵEffectScheduler } from '@angular/core';
import { DEFAULT_GEOFENCE_ALERT_METERS } from '../src/app/core/models/barber.model.ts';
import {
  PLAN_CATALOG,
  getPlanDefinition,
  normalizePlanTier,
} from '../src/app/core/models/plan.model.ts';
import {
  buildWhatsAppRebookingUrl,
  buildWhatsAppTurnReminderUrl,
  computeBusinessStats,
  exportHistoryToCsv,
  filterAppointmentsByPeriod,
  findInactiveClientsForRebooking,
  formatDop,
} from '../src/app/core/models/analytics.model.ts';
import {
  formatPhoneNumber,
  normalizePhoneDigits,
} from '../src/app/core/models/phone.model.ts';
import { evaluateArrivalSync } from '../src/app/core/models/routing.model.ts';
import {
  QUICK_REBOOK_MAX_DISTANCE_METERS,
  filterNearbyCompletedBarbers,
} from '../src/app/core/models/location.model.ts';
import {
  buildSmartBookingDays,
  findActiveScheduleOverride,
  formatBookingRangeMonth,
  formatScheduleOverride,
  formatWorkingHours,
  isOpenNow,
  parseWorkingHours,
  toLocalDateKey,
} from '../src/app/core/models/working-hours.model.ts';
import {
  buildBarberShareUrl,
  buildQrSvgDataUrl,
  buildWalkInCheckInUrl,
  generateQrMatrix,
} from '../src/app/core/models/qr.model.ts';
import {
  BarbershopStoreService,
  buildEmptyProductionState,
} from '../src/app/core/services/barbershop-store.service.ts';
import { NetworkService } from '../src/app/core/services/network.service.ts';
import { OfflineStorageService } from '../src/app/core/services/offline-storage.service.ts';
import { SupabaseService } from '../src/app/core/services/supabase.service.ts';

function setup(t) {
  const injector = createEnvironmentInjector([
    { provide: ɵChangeDetectionScheduler, useValue: { notify() {} } },
    { provide: ɵEffectScheduler, useValue: { add() {}, remove() {}, schedule() {}, flush() {} } },
    { provide: NetworkService, useValue: { isOnline: signal(true), reconnectCount: signal(0) } },
    {
      provide: OfflineStorageService,
      useValue: {
        savedVersion: signal(0),
        pendingCount: signal(0),
        initialize: async (initial) => initial,
        saveAppState: async () => {},
        syncQueue: async () => 0,
      },
    },
    {
      provide: SupabaseService,
      useValue: { client: null, isConfigured: signal(false), isCloudReady: signal(false) },
    },
    { provide: BarbershopStoreService, useClass: BarbershopStoreService },
  ]);
  t.after(() => injector.destroy());
  return injector.get(BarbershopStoreService);
}

test('Catálogo de 6 planes normaliza claves antiguas y controla permisos por nivel', () => {
  assert.equal(PLAN_CATALOG.length, 6);
  assert.equal(normalizePlanTier('free'), 'barber_free');
  assert.equal(normalizePlanTier('barbershop'), 'shop_pro');

  assert.equal(getPlanDefinition('barber_free').maxActiveServices, 6);
  assert.equal(getPlanDefinition('barber_free').hasStore, false);
  assert.equal(getPlanDefinition('barber_pro').hasLoyalty, true);
  assert.equal(getPlanDefinition('barber_store').hasStore, true);
  assert.equal(getPlanDefinition('barber_store').hasExpenses, true);
  assert.equal(getPlanDefinition('shop_essential').maxBarbers, 5);
  assert.equal(getPlanDefinition('shop_pro').maxShops, 3);
  assert.equal(getPlanDefinition('shop_multi').hasCsvExport, true);
});

test('Tienda, categorías, stock y gastos respetan entitlements del plan y actualizan tickets', (t) => {
  const store = setup(t);
  store.loginWithDemo('barber'); // barber_free

  assert.equal(store.addProductCategory('Pomadas').ok, false);
  assert.equal(store.addShopExpense({ category: 'Insumos', description: 'Alcohol', amountDop: 300 }).ok, false);

  // Switch to Barbero Tienda
  store.switchPlanTier('barber_store');
  const cat = store.addProductCategory('Pomadas');
  assert.equal(cat.ok, true);
  const prod = store.addProduct({
    name: 'Pomada Mate',
    categoryId: cat.category.id,
    priceDop: 450,
    stockQty: 5,
  });
  assert.equal(prod.ok, true);

  const appt = store.addManualAppointment({
    barberId: store.currentBarberProfile().id,
    clientName: 'Cliente Prueba',
    productId: prod.product.id,
  });
  assert.ok(appt);
  assert.equal(appt.productsTotalDop, 450);
  assert.equal(store.products().find((p) => p.id === prod.product.id).stockQty, 4);

  assert.equal(store.addShopExpense({ category: 'Insumos', description: 'Cuchillas', amountDop: 500 }).ok, true);
});

test('Analítica calcula ingresos, comisiones, ganancia neta, inactivos WhatsApp y CSV', () => {
  const now = Date.parse('2026-12-23T18:00:00Z');
  const appts = [
    {
      id: 'a1', clientId: 'c1', shopClientId: 'sc1', clientName: 'Walddys', barberId: 'b1', barberName: 'José',
      shopName: 'El Clásico', serviceId: 's1', serviceName: 'Skin Fade', priceDop: 700, durationMinutes: 35,
      dateLabel: 'Hoy', timeLabel: '10:00 AM', status: 'completed', chairCode: '1',
      productsTotalDop: 450, productItems: [{ productId: 'p1', name: 'Pomada', qty: 1, unitPriceDop: 450 }],
      completedAt: new Date(now - 2 * 86_400_000).toISOString(), createdAt: new Date(now - 2 * 86_400_000).toISOString(),
    },
    {
      id: 'a2', clientId: 'c2', clientName: 'Pedro', barberId: 'b2', barberName: 'Luis',
      shopName: 'El Clásico', serviceId: 's2', serviceName: 'Low Taper', priceDop: 500, durationMinutes: 30,
      dateLabel: 'Hoy', timeLabel: '11:00 AM', status: 'completed', chairCode: '2',
      completedAt: new Date(now - 3 * 86_400_000).toISOString(), createdAt: new Date(now - 3 * 86_400_000).toISOString(),
    },
    {
      id: 'a3', clientId: 'c3', clientName: 'Old', barberId: 'b1', barberName: 'José',
      shopName: 'El Clásico', serviceId: 's1', serviceName: 'Skin Fade', priceDop: 700, durationMinutes: 35,
      dateLabel: 'Ant', timeLabel: '10:00 AM', status: 'completed', chairCode: '1',
      completedAt: new Date(now - 20 * 86_400_000).toISOString(), createdAt: new Date(now - 20 * 86_400_000).toISOString(),
    },
  ];
  const barbers = [
    { id: 'b1', name: 'José', commissionPct: 60, shopName: '', specialty: '', kind: 'barbershop', district: '', rating: 5, reviewCount: 1, chairLabel: '1', initials: 'JM', isAvailable: true, workingHours: '', services: [] },
    { id: 'b2', name: 'Luis', commissionPct: 50, shopName: '', specialty: '', kind: 'barbershop', district: '', rating: 5, reviewCount: 1, chairLabel: '2', initials: 'LP', isAvailable: true, workingHours: '', services: [] },
  ];
  const expenses = [{ id: 'e1', ownerId: 'o1', category: 'Insumos', description: 'Alcohol', amountDop: 200, incurredAt: new Date(now - 86_400_000).toISOString(), createdAt: '' }];

  // 7-day cap filters out 20-day-old item
  const capped = filterAppointmentsByPeriod(appts, '30d', 7, now);
  assert.equal(capped.length, 2);

  const stats = computeBusinessStats(capped, barbers, expenses);
  assert.equal(stats.totalCutsRevenueDop, 1200);
  assert.equal(stats.totalProductsRevenueDop, 450);
  assert.equal(stats.totalRevenueDop, 1650);
  assert.equal(stats.totalCommissionsDop, 670); // 420 + 250
  assert.equal(stats.totalExpensesDop, 200);
  assert.equal(stats.netProfitDop, 780); // 1650 - 200 - 670

  const csv = exportHistoryToCsv(capped);
  assert.ok(csv.startsWith('Fecha,Cliente,Barbero,Local'));
  assert.ok(csv.includes('Walddys'));

  const inactive = findInactiveClientsForRebooking([
    { id: 'c1', ownerId: 'o', name: 'Activo', visitCount: 2, loyaltyStamps: 2, totalSpentDop: 1000, lastVisitAt: new Date(now - 3 * 86_400_000).toISOString(), createdAt: '' },
    { id: 'c2', ownerId: 'o', name: 'Inactivo', phone: '809-555-0100', visitCount: 5, loyaltyStamps: 5, totalSpentDop: 3000, lastVisitAt: new Date(now - 18 * 86_400_000).toISOString(), createdAt: '' },
  ], 14, now);
  assert.equal(inactive.length, 1);
  assert.ok(buildWhatsAppRebookingUrl(inactive[0].phone, inactive[0].name, 'El Clásico').startsWith('https://wa.me/18095550100?text='));
});

test('evaluateArrivalSync dispara alerta cerca del local con radio configurable y defecto de 250 m', () => {
  assert.equal(DEFAULT_GEOFENCE_ALERT_METERS, 250);
  const inside350 = evaluateArrivalSync(10, 2, 300, 350);
  assert.equal(inside350.isNearShop, true);
  assert.equal(inside350.isArrived, false);
  assert.equal(inside350.alertRadiusMeters, 350);

  const outside200 = evaluateArrivalSync(10, 2, 300, 200);
  assert.equal(outside200.isNearShop, false);
});

test('parseWorkingHours y formatWorkingHours soportan rangos, todos los días y días sueltos', () => {
  const defaultParsed = parseWorkingHours('Lun - Sáb · 9:00 AM - 7:30 PM');
  assert.deepEqual(defaultParsed.days, ['lun', 'mar', 'mie', 'jue', 'vie', 'sab']);
  assert.equal(defaultParsed.openTime, '09:00');
  assert.equal(defaultParsed.closeTime, '19:30');
  assert.equal(formatWorkingHours(defaultParsed), 'Lun - Sáb · 9:00 AM - 7:30 PM');

  const allDays = parseWorkingHours('Todos los días · 10:00 AM - 8:00 PM');
  assert.equal(allDays.days.length, 7);
  assert.equal(formatWorkingHours(allDays), 'Todos los días · 10:00 AM - 8:00 PM');

  const custom = formatWorkingHours({
    days: ['lun', 'mie', 'vie'],
    openTime: '08:30',
    closeTime: '17:00',
  });
  assert.equal(custom, 'Lun, Mié, Vie · 8:30 AM - 5:00 PM');
  assert.deepEqual(parseWorkingHours(custom).days, ['lun', 'mie', 'vie']);
});

test('Tienda admite hasta 3 fotos, sin categoría y evita categorías duplicadas', (t) => {
  const store = setup(t);
  store.loginWithDemo('barber');
  store.switchPlanTier('barber_store');

  const firstCat = store.addProductCategory('Pomadas');
  const dupCat = store.addProductCategory('pomadas');
  assert.equal(firstCat.ok, true);
  assert.equal(dupCat.ok, true);
  assert.equal(dupCat.category.id, firstCat.category.id);

  const created = store.addProduct({
    name: 'Cera Matte',
    categoryId: '',
    priceDop: 500,
    stockQty: 8,
    photos: [
      'https://example.com/1.jpg',
      'https://example.com/2.jpg',
      'https://example.com/3.jpg',
      'https://example.com/4.jpg',
    ],
  });
  assert.equal(created.ok, true);
  assert.equal(created.product.categoryId, '');
  assert.equal(created.product.photos.length, 3);
  assert.equal(created.product.imageUrl, 'https://example.com/1.jpg');

  store.updateProduct(created.product.id, {
    photos: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
    categoryId: firstCat.category.id,
  });
  const updated = store.products().find((p) => p.id === created.product.id);
  assert.equal(updated.categoryId, firstCat.category.id);
  assert.deepEqual(updated.photos, ['https://example.com/a.jpg', 'https://example.com/b.jpg']);
  assert.equal(updated.imageUrl, 'https://example.com/a.jpg');
});

test('formatPhoneNumber y normalizePhoneDigits formatean teléfonos como (888) 888-8888', () => {
  assert.equal(formatPhoneNumber(''), '');
  assert.equal(formatPhoneNumber('809'), '(809');
  assert.equal(formatPhoneNumber('809555'), '(809) 555');
  assert.equal(formatPhoneNumber('8095550142'), '(809) 555-0142');
  assert.equal(formatPhoneNumber('18095550142'), '(809) 555-0142');
  assert.equal(formatPhoneNumber('+1 (809) 555-0142 ext 9'), '(809) 555-0142');
  assert.equal(normalizePhoneDigits('(809) 555-0142'), '8095550142');
});

test('Cambio de correo sin contraseña verifica OTP y actualiza usuario y registro', async (t) => {
  const store = setup(t);
  await new Promise((r) => setTimeout(r, 0));
  store.loginWithDemo('client');

  const badFormat = await store.requestEmailChange('correo-invalido');
  assert.equal(badFormat.ok, false);

  const dup = await store.requestEmailChange('carlos@pontejevi.app');
  assert.equal(dup.ok, false);

  const req = await store.requestEmailChange('nuevo.cliente@gmail.com');
  assert.equal(req.ok, true, req.error);
  assert.equal(req.mode, 'local_otp');
  assert.match(req.demoCode, /^\d{6}$/);

  const wrong = store.confirmEmailChangeWithCode('000000');
  assert.equal(wrong.ok, false);

  const ok = store.confirmEmailChangeWithCode(req.demoCode);
  assert.equal(ok.ok, true);
  assert.equal(store.currentUser().email, 'nuevo.cliente@gmail.com');
  assert.equal(store.pendingEmailChange(), null);
});

test('Google-only onboarding crea cuenta nueva y reutiliza existente; distancia usa homeLocation', (t) => {
  const store = setup(t);

  const created = store.completeGoogleSignIn({
    email: 'carlos.nuevo@gmail.com',
    name: 'Carlos Nuevo',
    role: 'client',
  });
  assert.equal(created.provider, 'google');
  assert.equal(store.findAccountByEmail('CARLOS.NUEVO@gmail.com')?.id, created.id);

  // Returning user logs back into same account
  const returning = store.completeGoogleSignIn({
    email: 'carlos.nuevo@gmail.com',
    name: 'Carlos Ignorado',
    role: 'barber',
  });
  assert.equal(returning.id, created.id);
  assert.equal(returning.role, 'client');

  // Home location persists and computes distance to barber
  store.updateClientProfile({
    phone: '8095551234',
    homeLocation: { latitude: 18.4721, longitude: -69.9396, district: 'Piantini' },
  });
  assert.equal(store.currentUser().phone, '(809) 555-1234');
  assert.equal(store.currentUser().homeLocation?.district, 'Piantini');

  const firstBarber = store.barbers()[0];
  const dist = store.getDistanceToBarberMeters(firstBarber.id, store.currentUser().homeLocation);
  assert.equal(typeof dist, 'number');
  assert.ok(dist >= 0);
});

test('isOpenNow evalúa días y rangos de horario correctamente', () => {
  // 2026-12-23 is Wednesday (mie)
  const wedOpen = new Date(2026, 11, 23, 14, 0);
  const wedClosed = new Date(2026, 11, 23, 21, 0);
  const sunMidday = new Date(2026, 11, 27, 12, 0);

  assert.equal(isOpenNow('Lun - Sáb · 9:00 AM - 7:30 PM', wedOpen), true);
  assert.equal(isOpenNow('Lun - Sáb · 9:00 AM - 7:30 PM', wedClosed), false);
  assert.equal(isOpenNow('Lun - Sáb · 9:00 AM - 7:30 PM', sunMidday), false);
  assert.equal(isOpenNow('Mar - Dom · 10:00 AM - 8:00 PM', sunMidday), true);
  assert.equal(isOpenNow('Todos los días · 10:00 PM - 2:00 AM', new Date(2026, 11, 23, 23, 0)), true);
  assert.equal(isOpenNow('Todos los días · 10:00 PM - 2:00 AM', new Date(2026, 11, 23, 15, 0)), false);
});

test('estimateBarberWaitInfo, findFastestAvailableBarber, rate y dismissRatingPrompt funcionan', async (t) => {
  const store = setup(t);
  await new Promise((r) => setTimeout(r, 0));
  store.loginWithDemo('client');

  const joseWait = store.estimateBarberWaitInfo('barber-jose');
  assert.equal(typeof joseWait.queueCount, 'number');
  assert.equal(typeof joseWait.waitMinutes, 'number');

  const openWed = new Date(2026, 11, 23, 14, 0);
  const fastest = store.findFastestAvailableBarber(null, openWed);
  assert.ok(fastest);
  assert.ok(fastest.barber.id);
  const scopedFastest = store.findFastestAvailableBarber('shop-colonial', openWed);
  assert.equal(scopedFastest?.barber.shopId, 'shop-colonial');

  // Create and complete two appointments to test rating and dismiss
  const firstAppt = store.createAppointment({
    barberId: 'barber-carlos',
    serviceId: store.getBarberById('barber-carlos').services[0].id,
    dateLabel: 'Hoy',
    timeLabel: '2:00 PM',
  });
  assert.ok(firstAppt);
  store.completeService(firstAppt.id);

  const prevCount = store.getBarberById('barber-carlos').reviewCount;
  assert.equal(store.clientPendingRatingAppointment()?.id, firstAppt.id);
  assert.equal(store.rateCompletedAppointment(firstAppt.id, 5, 'Durísimo el fade'), true);
  assert.equal(store.getBarberById('barber-carlos').reviewCount, prevCount + 1);
  assert.equal(
    store.appointments().find((a) => a.id === firstAppt.id)?.clientRating,
    5
  );
  assert.notEqual(store.clientPendingRatingAppointment()?.id, firstAppt.id);

  const secondAppt = store.createAppointment({
    barberId: 'barber-carlos',
    serviceId: store.getBarberById('barber-carlos').services[0].id,
    dateLabel: 'Hoy',
    timeLabel: '3:00 PM',
  });
  store.completeService(secondAppt.id);
  store.dismissRatingPrompt(secondAppt.id);
  assert.equal(
    store.appointments().find((a) => a.id === secondAppt.id)?.clientRating,
    0
  );
  assert.notEqual(store.clientPendingRatingAppointment()?.id, secondAppt.id);
});

test('formatDop formatea montos positivos, negativos y cero con separadores', () => {
  assert.equal(formatDop(0), 'RD$ 0');
  assert.equal(formatDop(5600), 'RD$ 5,600');
  assert.equal(formatDop(9450), 'RD$ 9,450');
  assert.equal(formatDop(-3200), '-RD$ 3,200');
  assert.equal(formatDop(Number.NaN), 'RD$ 0');
});

test('deleteShop, updateBarberProfile shopId y deleteShopBarber mantienen invariantes', async (t) => {
  const store = setup(t);
  await new Promise((r) => setTimeout(r, 0));
  store.loginWithDemo('shop_owner');

  const ownerShops = store.currentOwnerShops();
  assert.ok(ownerShops.length >= 2);
  const [firstShop, secondShop] = ownerShops;

  const added = store.addShopBarber({
    shopId: secondShop.id,
    name: 'Rafael Prueba',
    specialty: 'Fade',
    commissionPct: 50,
  });
  assert.equal(added.ok, true);

  // Move barber to firstShop
  store.updateBarberProfile({ barberId: added.barber.id, shopId: firstShop.id });
  assert.equal(store.getBarberById(added.barber.id)?.shopId, firstShop.id);
  assert.equal(store.getBarberById(added.barber.id)?.shopName, firstShop.name);

  // Move back to secondShop, then delete secondShop -> barber reassigned to firstShop
  store.updateBarberProfile({ barberId: added.barber.id, shopId: secondShop.id });
  assert.equal(store.deleteShop(secondShop.id).ok, true);
  assert.equal(store.getBarberById(added.barber.id)?.shopId, firstShop.id);

  // Cannot delete the last remaining shop
  assert.equal(store.deleteShop(firstShop.id).ok, false);

  // Cannot delete owner's primary barber, can delete secondary barber
  assert.equal(store.deleteShopBarber(store.currentUser().barberId).ok, false);
  assert.equal(store.deleteShopBarber(added.barber.id).ok, true);
});

test('Excepciones de horario (un día, varios días, feriado/emergencia) y sincronización de tienda', async (t) => {
  const local = new Date(2026, 11, 25, 11, 0); // Dec 25, 2026 (Friday) 11:00 AM
  assert.equal(toLocalDateKey(local), '2026-12-25');

  const closedHoliday = {
    id: 'ov-1',
    startDate: '2026-12-25',
    endDate: '2026-12-25',
    isClosed: true,
    reason: 'Navidad',
  };
  assert.equal(isOpenNow('Lun - Sáb · 9:00 AM - 7:30 PM', local, [closedHoliday]), false);
  assert.equal(formatScheduleOverride(closedHoliday), '25 dic · Cerrado · Navidad');

  const multiClosed = {
    id: 'ov-2',
    startDate: '2026-12-24',
    endDate: '2026-12-26',
    isClosed: true,
    reason: 'Vacaciones',
  };
  assert.equal(isOpenNow('Lun - Sáb · 9:00 AM - 7:30 PM', local, [multiClosed]), false);
  assert.equal(formatScheduleOverride(multiClosed), '24 dic - 26 dic · Cerrado · Vacaciones');

  const specialDay = {
    id: 'ov-3',
    startDate: '2026-12-25',
    endDate: '2026-12-25',
    isClosed: false,
    openTime: '10:00',
    closeTime: '14:00',
    reason: 'Medio día',
  };
  // Shortest span wins over multiClosed
  assert.equal(findActiveScheduleOverride([multiClosed, specialDay], local)?.id, 'ov-3');
  assert.equal(isOpenNow('Lun - Sáb · 9:00 AM - 7:30 PM', local, [multiClosed, specialDay]), true);
  assert.equal(
    isOpenNow('Lun - Sáb · 9:00 AM - 7:30 PM', new Date(2026, 11, 25, 16, 0), [specialDay]),
    false
  );
  assert.equal(
    formatScheduleOverride(specialDay),
    '25 dic · 10:00 AM - 2:00 PM · Medio día'
  );

  // Store syncs scheduleOverrides from shop to its barbers
  const store = setup(t);
  await new Promise((r) => setTimeout(r, 0));
  store.loginWithDemo('shop_owner');
  const firstShop = store.currentOwnerShops()[0];
  store.updateShop(firstShop.id, { scheduleOverrides: [closedHoliday] });
  const shopBarber = store.barbers().find((b) => b.shopId === firstShop.id);
  assert.equal(shopBarber?.scheduleOverrides?.[0]?.id, 'ov-1');
});

test('buildSmartBookingDays genera 7 días reales con feriados, horarios especiales y cupos ocupados', () => {
  const now = new Date(2026, 11, 24, 11, 10, 0); // Thu 24 Dec 2026 11:10 AM
  const tomorrow = new Date(2026, 11, 25, 12, 0, 0);
  const sat = new Date(2026, 11, 26, 12, 0, 0);

  const days = buildSmartBookingDays({
    workingHours: 'Lun - Sáb · 9:00 AM - 1:00 PM',
    overrides: [
      {
        id: 'ov-nav',
        startDate: toLocalDateKey(tomorrow),
        endDate: toLocalDateKey(tomorrow),
        isClosed: true,
        reason: 'Navidad',
      },
      {
        id: 'ov-sat',
        startDate: toLocalDateKey(sat),
        endDate: toLocalDateKey(sat),
        isClosed: false,
        openTime: '10:00',
        closeTime: '12:00',
        reason: 'Especial',
      },
    ],
    appointments: [
      {
        barberId: 'b1',
        status: 'confirmed',
        scheduledAt: new Date(2026, 11, 24, 12, 0, 0).toISOString(),
        dateLabel: 'Hoy',
        timeLabel: '12:00 PM',
      },
      {
        barberId: 'b1',
        status: 'cancelled',
        scheduledAt: new Date(2026, 11, 24, 12, 30, 0).toISOString(),
        dateLabel: 'Hoy',
        timeLabel: '12:30 PM',
      },
    ],
    barberId: 'b1',
    daysCount: 7,
    stepMinutes: 30,
    now,
  });

  assert.equal(days.length, 7);
  assert.equal(days[0].label, 'Hoy');
  const slot1000 = days[0].timeSlots.find((s) => s.timeLabel === '10:00 AM');
  const slot1200 = days[0].timeSlots.find((s) => s.timeLabel === '12:00 PM');
  const slot1230 = days[0].timeSlots.find((s) => s.timeLabel === '12:30 PM');
  assert.equal(slot1000?.isPast, true);
  assert.equal(slot1200?.booked, true);
  assert.equal(slot1230?.booked, false);

  assert.equal(days[1].label, 'Mañana');
  assert.equal(days[1].isClosed, true);
  assert.equal(days[1].closedReason, 'Navidad');
  assert.equal(days[1].timeSlots.length, 0);

  assert.equal(days[2].isClosed, false);
  assert.equal(days[2].overrideLabel, 'Especial');
  assert.equal(days[2].timeSlots.length, 4); // 10:00, 10:30, 11:00, 11:30

  // Sunday (Dec 27) closed by regular schedule
  assert.equal(days[3].isClosed, true);
});

test('completeService soporta cierre con método de pago, propina y premio 9/9 en analítica', async (t) => {
  const store = setup(t);
  await new Promise((r) => setTimeout(r, 0));
  store.loginWithDemo('barber');
  const barber = store.currentBarberProfile();

  const a1 = store.addManualAppointment({
    barberId: barber.id,
    clientName: 'Cliente Tarjeta',
    priceDop: 600,
  });
  const a2 = store.addManualAppointment({
    barberId: barber.id,
    clientName: 'Cliente Transferencia',
    priceDop: 500,
  });
  const a3 = store.addManualAppointment({
    barberId: barber.id,
    clientName: 'Cliente Legacy',
    priceDop: 400,
  });

  store.completeService(a1.id, { paymentMethod: 'card', tipDop: 100 });
  store.completeService(a2.id, { applyLoyaltyReward: true, paymentMethod: 'transfer', tipDop: 200 });
  // Backward-compatible boolean call
  store.completeService(a3.id, false);

  const completed = store.ownerAllAppointments().filter((a) => [a1.id, a2.id, a3.id].includes(a.id));
  const stats = computeBusinessStats(completed, [barber], []);
  assert.equal(stats.totalCutsRevenueDop, 1000); // 600 + 0 (reward) + 400
  assert.equal(stats.totalTipsDop, 300); // 100 + 200
  assert.equal(stats.paymentBreakdown.cardDop, 700);
  assert.equal(stats.paymentBreakdown.transferDop, 200);
  assert.equal(stats.paymentBreakdown.cashDop, 400);
});

test('generateQrMatrix y buildQrSvgDataUrl generan QR válido con 3 patrones finder', () => {
  const url = buildBarberShareUrl('barber-jose', true);
  assert.ok(url.includes('barberId=barber-jose'));
  assert.ok(url.includes('trusted=1'));

  const matrix = generateQrMatrix(url);
  const size = matrix.length;
  assert.ok(size >= 21 && (size - 21) % 4 === 0);
  assert.equal(matrix[0].length, size);

  const hasFinderAt = (r0, c0) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const expected =
          r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        assert.equal(matrix[r0 + r][c0 + c], expected);
      }
    }
  };
  hasFinderAt(0, 0);
  hasFinderAt(0, size - 7);
  hasFinderAt(size - 7, 0);

  const dataUrl = buildQrSvgDataUrl(url);
  assert.ok(dataUrl.startsWith('data:image/svg+xml;charset=utf-8,'));
  assert.ok(decodeURIComponent(dataUrl).includes('<svg'));
});

test('Walk-in check-in QR, recordatorio WhatsApp, toggle de fidelidad, resumen de hoy y geocerca 250 m', async (t) => {
  const walkInUrl = buildWalkInCheckInUrl('barber-jose');
  assert.ok(walkInUrl.includes('barberId=barber-jose'));
  assert.ok(walkInUrl.includes('checkin=1'));

  const waUrl = buildWhatsAppTurnReminderUrl('(809) 555-0142', 'Walddys', 'El Clásico RD', 12);
  assert.ok(waUrl.startsWith('https://wa.me/18095550142?text='));
  assert.ok(decodeURIComponent(waUrl).includes('12 min'));

  const store = setup(t);
  await new Promise((r) => setTimeout(r, 0));
  const carlosShop = store.shops().find((s) => s.id === 'shop-carlos');
  assert.equal(carlosShop?.geofenceRadiusMeters, 250);

  store.loginWithDemo('shop_owner');
  assert.equal(store.isLoyaltyEnabledForOwner(), true);
  store.toggleOwnerLoyaltyEnabled(false);
  assert.equal(store.isLoyaltyEnabledForOwner(), false);
  const firstShopId = store.currentOwnerShops()[0].id;
  assert.equal(store.isLoyaltyEnabledForShop(firstShopId), false);
  store.toggleOwnerLoyaltyEnabled(true);
  assert.equal(store.isLoyaltyEnabledForShop(firstShopId), true);

  const barber = store.currentOwnerBarbers()[0];
  const before = store.ownerTodaySummary();
  const appt = store.addManualAppointment({ barberId: barber.id, clientName: 'Hoy Test', priceDop: 600 });
  store.completeService(appt.id, { paymentMethod: 'cash', tipDop: 100 });
  const after = store.ownerTodaySummary();
  assert.equal(after.completedCount, before.completedCount + 1);
  assert.equal(after.totalRevenueDop, before.totalRevenueDop + 700);
  assert.equal(after.totalTipsDop, before.totalTipsDop + 100);
});

test('QA-01/03/17/19: herencia de cortes, bloqueo de local duplicado, papelera 7 días y recuperación de barbero', async (t) => {
  const store = setup(t);
  await new Promise((r) => setTimeout(r, 0));
  store.loginWithDemo('shop_owner');

  const firstShop = store.currentOwnerShops()[0];
  const dupShop = store.addShop({
    name: firstShop.name.toLowerCase(),
    district: firstShop.district,
    address: firstShop.address,
  });
  assert.equal(dupShop.ok, false);

  const addedBarberRes = store.addShopBarber({
    shopId: firstShop.id,
    name: 'Luis Recuperable',
    specialty: 'Fade',
    chairLabel: 'Silla #3',
    commissionPct: 50,
  });
  assert.equal(addedBarberRes.ok, true);
  const newBarber = addedBarberRes.barber;
  assert.ok(newBarber.services.length > 0, 'nuevo barbero debe heredar cortes activos');

  // Soft-delete barber (QA-19) and recover preserving chair
  const delB = store.deleteShopBarber(newBarber.id);
  assert.equal(delB.ok, true);
  assert.ok(!store.currentOwnerBarbers().some((b) => b.id === newBarber.id));
  assert.ok(store.deletedOwnerBarbers().some((b) => b.id === newBarber.id && b.chairLabel === 'Silla #3'));
  const recB = store.restoreShopBarber(newBarber.id);
  assert.equal(recB.ok, true);
  assert.ok(store.currentOwnerBarbers().some((b) => b.id === newBarber.id && b.chairLabel === 'Silla #3'));

  // Soft-delete service (QA-17) and restore from trash
  const srv = newBarber.services[0];
  store.deleteBarberService(newBarber.id, srv.id);
  assert.ok(store.trashedOwnerServices().some((s) => s.id === srv.id && s.daysLeft === 7));
  const recS = store.restoreBarberService(newBarber.id, srv.id);
  assert.equal(recS.ok, true);
  assert.ok(!store.trashedOwnerServices().some((s) => s.id === srv.id));
});

test('QA-20/21/23: deduplicación estricta, control de sillas, cuentas bancarias y metadata de pago', async (t) => {
  const store = setup(t);
  await new Promise((r) => setTimeout(r, 0));
  store.loginWithDemo('shop_owner');

  const shop = store.currentOwnerShops()[0];
  const otherShop = store.currentOwnerShops()[1];
  // QA-20: rename to duplicate existing name rejected
  const dupRename = store.updateShop(otherShop.id, { name: shop.name.toUpperCase() });
  assert.equal(dupRename.ok, false);

  // QA-21: set shop chairCount = 2, occupy chair #2, verify occupied block & recovery reassignment
  const capRes = store.updateShop(shop.id, { chairCount: 2 });
  assert.equal(capRes.ok, true);

  const occupiedAdd = store.addShopBarber({
    shopId: shop.id,
    name: 'Ocupa Silla 1',
    specialty: 'Fade',
    chairLabel: 'Silla #1',
  });
  assert.equal(occupiedAdd.ok, false);

  const b2Res = store.addShopBarber({
    shopId: shop.id,
    name: 'Barbero Dos',
    specialty: 'Fade',
    chairLabel: 'Silla #2',
  });
  assert.equal(b2Res.ok, true);

  // Delete Barbero Dos -> frees Silla #2
  store.deleteShopBarber(b2Res.barber.id);
  // New barber takes Silla #2
  const b3Res = store.addShopBarber({
    shopId: shop.id,
    name: 'Barbero Tres',
    specialty: 'Barba',
  });
  assert.equal(b3Res.ok, true);
  assert.equal(b3Res.barber.chairLabel, 'Silla #2');

  // Recover Barbero Dos when all 2 chairs are full -> fails cleanly
  const fullRestore = store.restoreShopBarber(b2Res.barber.id);
  assert.equal(fullRestore.ok, false);

  // Expand chairCount to 3 -> recover auto-assigns Silla #3
  store.updateShop(shop.id, { chairCount: 3 });
  const recovered = store.restoreShopBarber(b2Res.barber.id);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.reassignedChairLabel, 'Silla #3');

  // QA-23: bank accounts CRUD + payment metadata on completeService
  const bankRes = store.addShopBankAccount(shop.id, {
    bankName: 'Popular',
    accountType: 'Corriente',
    accountNumber: '777-888999-0',
    holderName: 'José Martínez',
  });
  assert.equal(bankRes.ok, true);
  const apt = store.addManualAppointment({ barberId: b3Res.barber.id, clientName: 'Pago Ref', priceDop: 650 });
  store.completeService(apt.id, {
    paymentMethod: 'transfer',
    paymentReference: 'REF-12345',
    tipDop: 50,
  });
  const doneApt = store.appointments().find((a) => a.id === apt.id);
  assert.equal(doneApt.paymentMethod, 'transfer');
  assert.equal(doneApt.paymentReference, 'REF-12345');
  assert.equal(doneApt.tipDop, 50);
  store.removeShopBankAccount(shop.id, bankRes.account.id);
});

test('Beta prod state starts empty without demo shops, barbers, or accounts', () => {
  const empty = buildEmptyProductionState();
  assert.equal(empty.currentUser, null);
  assert.equal(empty.registeredAccounts.length, 0);
  assert.equal(empty.shops.length, 0);
  assert.equal(empty.barbers.length, 0);
  assert.equal(empty.appointments.length, 0);
  assert.equal(empty.clients.length, 0);
  assert.equal(empty.products.length, 0);
});

test('Precio opcional en cortes, precio personal del cliente y precio acordado por cliente', (t) => {
  const store = setup(t);
  store.loginWithDemo('barber');
  const barber = store.currentOwnerBarbers()[0];
  assert.ok(barber);

  // 1. Optional cut price saves as 0
  const srvRes = store.addBarberService(barber.id, {
    name: 'Corte a convenir',
    category: 'Corte',
    durationMinutes: 30,
    priceDop: null,
    active: true,
  });
  assert.equal(srvRes.ok, true);
  assert.equal(srvRes.service.priceDop, 0);

  // 2. Barber per-client agreed price applies automatically on manual appointment
  const cliRes = store.addOrUpdateShopClient({
    name: 'Cliente Precio Fijo',
    customPriceDop: 450,
  });
  assert.equal(cliRes.ok, true);
  assert.equal(cliRes.client.customPriceDop, 450);

  const manual = store.addManualAppointment({
    barberId: barber.id,
    shopClientId: cliRes.client.id,
    clientName: cliRes.client.name,
    serviceId: srvRes.service.id,
  });
  assert.ok(manual);
  assert.equal(manual.priceDop, 450);

  // Completing with adjusted checkout cut price updates appointment & client total
  store.completeService(manual.id, { paymentMethod: 'cash', cutPriceDop: 600 });
  const doneManual = store.appointments().find((a) => a.id === manual.id);
  const updatedCli = store.clients().find((c) => c.id === cliRes.client.id);
  assert.equal(doneManual.priceDop, 600);
  assert.equal(updatedCli.totalSpentDop, 600);

  // 3. Client-only personal reference price does NOT alter barber service or appointment price
  store.loginWithDemo('client');
  store.setClientCutPrice(barber.id, srvRes.service.id, 525);
  assert.equal(store.getClientCutPrice(barber.id, srvRes.service.id), 525);

  const clientAppt = store.createAppointment({
    barberId: barber.id,
    serviceId: srvRes.service.id,
    dateLabel: 'Hoy',
    timeLabel: '3:00 PM',
  });
  assert.ok(clientAppt);
  assert.equal(clientAppt.priceDop, 0);
  assert.equal(store.getBarberById(barber.id).services.find((s) => s.id === srvRes.service.id).priceDop, 0);

  store.setClientCutPrice(barber.id, srvRes.service.id, null);
  assert.equal(store.getClientCutPrice(barber.id, srvRes.service.id), null);
});

test('Calendario de reserva no repite número de día, clasifica estados y resume mes único o cruce de año', () => {
  const days = buildSmartBookingDays({
    workingHours: 'Lun - Sáb · 9:00 AM - 1:00 PM',
    overrides: [
      { id: 'h1', startDate: '2026-12-26', endDate: '2026-12-26', isClosed: true, reason: 'Festivo' },
      { id: 's1', startDate: '2026-12-28', endDate: '2026-12-28', isClosed: false, openTime: '10:00', closeTime: '12:00', reason: 'Extendido' },
    ],
    now: new Date(2026, 11, 25, 11, 0, 0),
    daysCount: 5,
    stepMinutes: 30,
  });

  // No duplicate day numbers inside weekdayShort
  for (const d of days) {
    assert.ok(!/\d/.test(d.weekdayShort), `weekdayShort should not contain digits: ${d.weekdayShort}`);
  }
  assert.equal(days[0].statusKind, 'open');
  assert.equal(days[1].statusKind, 'holiday');
  assert.equal(days[2].statusKind, 'closed'); // Sunday off
  assert.equal(days[3].statusKind, 'special');
  assert.equal(days[1].availableCount, 0);
  assert.ok(days[0].availableCount > 0);
  assert.equal(formatBookingRangeMonth(days), 'Diciembre 2026');

  const crossYear = buildSmartBookingDays({
    workingHours: 'Lun - Dom · 9:00 AM - 1:00 PM',
    now: new Date(2026, 11, 29, 9, 0, 0),
    daysCount: 7,
  });
  assert.equal(formatBookingRangeMonth(crossYear), 'Dic 2026 – Ene 2027');
});

test('filterNearbyCompletedBarbers exige cercanía, disponibilidad y corte completado previo', () => {
  const origin = { latitude: 18.4721, longitude: -69.9396 };
  const barbers = [
    { id: 'b-near-new', isAvailable: true },
    { id: 'b-near-done-2', isAvailable: true },
    { id: 'b-near-done-1', isAvailable: true },
    { id: 'b-near-paused', isAvailable: true, deletedAt: null },
    { id: 'b-unavail', isAvailable: false },
    { id: 'b-far-done', isAvailable: true },
  ];
  const distances = {
    'b-near-new': 100,
    'b-near-done-2': 2400,
    'b-near-done-1': 650,
    'b-near-paused': 300,
    'b-unavail': 200,
    'b-far-done': 8230,
  };
  const completed = new Set(['b-near-done-2', 'b-near-done-1', 'b-unavail', 'b-far-done']);
  const getDistanceMeters = (id) => distances[id] ?? null;

  assert.equal(QUICK_REBOOK_MAX_DISTANCE_METERS, 5000);
  assert.deepEqual(
    filterNearbyCompletedBarbers({ barbers, completedBarberIds: completed, origin: null, getDistanceMeters }),
    []
  );
  assert.deepEqual(
    filterNearbyCompletedBarbers({ barbers, completedBarberIds: new Set(), origin, getDistanceMeters }),
    []
  );

  const result = filterNearbyCompletedBarbers({
    barbers,
    completedBarberIds: completed,
    origin,
    getDistanceMeters,
  });
  assert.deepEqual(
    result.map((r) => r.barber.id),
    ['b-near-done-1', 'b-near-done-2']
  );
  assert.deepEqual(
    result.map((r) => r.distanceMeters),
    [650, 2400]
  );
});
