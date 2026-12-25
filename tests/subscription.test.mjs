import '@angular/compiler';
import {
  createEnvironmentInjector,
  signal,
  ɵChangeDetectionScheduler,
  ɵEffectScheduler,
} from '@angular/core';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PLAN_CATALOG,
  convertUsdToDop,
  formatUsd,
  getAnnualSavingsUsd,
  getPlanDefinition,
  getPlanPriceUsd,
} from '../src/app/core/models/plan.model.ts';
import {
  DEFAULT_BILLING_SETTINGS,
  computeSubscriptionHealth,
  isFoundingPromoAvailable,
} from '../src/app/core/models/subscription.model.ts';
import { BarbershopStoreService } from '../src/app/core/services/barbershop-store.service.ts';
import { NetworkService } from '../src/app/core/services/network.service.ts';
import { OfflineStorageService } from '../src/app/core/services/offline-storage.service.ts';
import { SupabaseService } from '../src/app/core/services/supabase.service.ts';

function setupStore(t, cloudReady = false) {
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
    isConfigured: signal(cloudReady),
    isCloudReady: signal(cloudReady),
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
  return injector.get(BarbershopStoreService);
}

test('USD pricing ladder, 50% Founding promo, annual 2-months-free, and DOP conversion', () => {
  assert.equal(PLAN_CATALOG.length, 6);
  const free = getPlanDefinition('barber_free');
  assert.equal(free.maxClients, 10);
  assert.equal(free.priceUsdMonthly, 0);

  assert.equal(getPlanPriceUsd('barber_pro', 'monthly', 0), 9);
  assert.equal(getPlanPriceUsd('barber_pro', 'monthly', 50), 4.5);
  assert.equal(getPlanPriceUsd('barber_pro', 'annual', 50), 90);
  assert.equal(getAnnualSavingsUsd('barber_pro'), 18);

  assert.equal(getPlanPriceUsd('barber_store', 'monthly', 50), 7.5);
  assert.equal(getPlanPriceUsd('shop_essential', 'monthly', 50), 11);
  assert.equal(getPlanPriceUsd('shop_pro', 'monthly', 50), 17.5);
  assert.equal(getPlanPriceUsd('shop_multi', 'monthly', 50), 24.5);
  assert.equal(getPlanPriceUsd('shop_multi', 'annual', 0), 490);

  assert.equal(formatUsd(4.5), 'US$ 4.50');
  assert.equal(formatUsd(22), 'US$ 22');
  assert.equal(convertUsdToDop(15, 60), 900);
  assert.equal(convertUsdToDop(4.5, 60), 270);
});

test('Founding promo availability respects toggle, deadline, and max slots', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  assert.equal(isFoundingPromoAvailable(DEFAULT_BILLING_SETTINGS, now), true);
  assert.equal(
    isFoundingPromoAvailable({ ...DEFAULT_BILLING_SETTINGS, promoEnabled: false }, now),
    false
  );
  assert.equal(
    isFoundingPromoAvailable(
      { ...DEFAULT_BILLING_SETTINGS, promoEndsAt: '2026-12-20T00:00:00Z' },
      now
    ),
    false
  );
  assert.equal(
    isFoundingPromoAvailable(
      { ...DEFAULT_BILLING_SETTINGS, promoMaxSlots: 50, promoClaimedCount: 50 },
      now
    ),
    false
  );
});

test('Subscription lifecycle: 30d trial -> 3d grace -> expired hard paywall and Super-Admin exemption', () => {
  const day = 86_400_000;
  const start = Date.parse('2026-12-01T00:00:00Z');
  const sub = {
    id: 'sub-1',
    userId: 'u-1',
    planTier: 'shop_essential',
    billingCycle: 'monthly',
    status: 'trialing',
    provider: 'trial',
    priceUsdCents: 0,
    lockedDiscountPct: 50,
    promoLockedAt: new Date(start).toISOString(),
    promoLostAt: null,
    trialStartedAt: new Date(start).toISOString(),
    trialEndsAt: new Date(start + 30 * day).toISOString(),
    trialUsedAt: new Date(start).toISOString(),
    currentPeriodStart: new Date(start).toISOString(),
    currentPeriodEnd: new Date(start + 30 * day).toISOString(),
    graceEndsAt: new Date(start + 33 * day).toISOString(),
  };

  // Day 10: trialing, unlocked
  const h1 = computeSubscriptionHealth(sub, DEFAULT_BILLING_SETTINGS, start + 10 * day, false);
  assert.equal(h1.status, 'trialing');
  assert.equal(h1.isPaywallLocked, false);
  assert.equal(h1.hasLockedFoundingPromo, true);

  // Day 26: trial ending banner
  const h2 = computeSubscriptionHealth(sub, DEFAULT_BILLING_SETTINGS, start + 26 * day, false);
  assert.equal(h2.showRenewalBanner, true);
  assert.equal(h2.bannerSeverity, 'warn');

  // Day 31: grace period (not locked yet, urgent banner)
  const h3 = computeSubscriptionHealth(sub, DEFAULT_BILLING_SETTINGS, start + 31 * day, false);
  assert.equal(h3.status, 'grace_period');
  assert.equal(h3.isInGracePeriod, true);
  assert.equal(h3.isPaywallLocked, false);
  assert.equal(h3.bannerSeverity, 'danger');

  // Day 34: expired -> hard paywall locked + loses founding promo lock
  const h4 = computeSubscriptionHealth(sub, DEFAULT_BILLING_SETTINGS, start + 34 * day, false);
  assert.equal(h4.status, 'expired');
  assert.equal(h4.isPaywallLocked, true);
  assert.equal(h4.hasLockedFoundingPromo, false);

  // Super-Admin is always exempt from paywall lock
  const hAdmin = computeSubscriptionHealth(sub, DEFAULT_BILLING_SETTINGS, start + 34 * day, true);
  assert.equal(hAdmin.isPaywallLocked, false);
});

test('barber_free enforces 10-client limit and cloud switchPlanTier blocks regular paid upgrades', async (t) => {
  const store = setupStore(t, true);
  await store.readyPromise;

  store.completeGoogleSignIn({
    id: '33333333-3333-4333-8333-333333333333',
    email: 'freebarber@example.com',
    name: 'Free Barber',
    role: 'barber',
    phone: '(809) 555-0111',
    isSuperAdmin: false,
  });

  // Cloud regular user cannot self-upgrade paid plans via switchPlanTier
  const blocked = store.switchPlanTier('shop_multi');
  assert.equal(blocked.ok, false);
  assert.equal(store.currentPlanTier(), 'barber_free');

  // 10 clients succeed, 11th is blocked
  for (let i = 1; i <= 10; i++) {
    const res = store.addOrUpdateShopClient({ name: `Cliente ${i}` });
    assert.equal(res.ok, true);
  }
  const eleventh = store.addOrUpdateShopClient({ name: 'Cliente 11' });
  assert.equal(eleventh.ok, false);

  // Paywall lock blocks operational writes for non-admin
  store.setPaywallLocked(true);
  const lockedShop = store.addShop({ name: 'Extra', district: 'Naco', address: 'Naco' });
  assert.equal(lockedShop.ok, false);
  const lockedExp = store.addShopExpense({ category: 'Insumos', description: 'Gel', amountDop: 200 });
  assert.equal(lockedExp.ok, false);
});
