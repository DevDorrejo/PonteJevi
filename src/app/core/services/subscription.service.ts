import { Injectable, computed, inject, signal } from '@angular/core';
import { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import {
  BillingCycle,
  PlanTier,
  convertUsdToDop,
  getPlanPriceUsd,
  normalizePlanTier,
} from '../models/plan.model';
import {
  AdminSubscriptionRow,
  DEFAULT_BILLING_SETTINGS,
  PlatformBankAccount,
  PlatformBillingSettings,
  SubscriptionPaymentRecord,
  SubscriptionPaymentStatus,
  SubscriptionRecord,
  SubscriptionStatus,
  computeSubscriptionHealth,
} from '../models/subscription.model';
import { BarbershopStoreService } from './barbershop-store.service';
import { SupabaseService } from './supabase.service';

export interface AdminPaymentWithProfile extends SubscriptionPaymentRecord {
  ownerName?: string;
  ownerEmail?: string;
}

@Injectable({ providedIn: 'root' })
export class SubscriptionService {
  private supabase = inject(SupabaseService);
  private store = inject(BarbershopStoreService);
  private channel: RealtimeChannel | null = null;
  private loadedForUserId: string | null = null;
  private subscriptionLoad?: { userId: string; task: Promise<void>; followup?: Promise<void> };

  settings = signal<PlatformBillingSettings>(DEFAULT_BILLING_SETTINGS);
  subscription = signal<SubscriptionRecord | null>(null);
  payments = signal<SubscriptionPaymentRecord[]>([]);
  platformBankAccounts = signal<PlatformBankAccount[]>([]);
  allPlatformBankAccounts = signal<PlatformBankAccount[]>([]);
  adminPendingPayments = signal<AdminPaymentWithProfile[]>([]);
  adminSubscriptions = signal<AdminSubscriptionRow[]>([]);
  adminPendingCount = signal<number>(0);
  isLoading = signal<boolean>(false);

  health = computed(() =>
    computeSubscriptionHealth(
      this.subscription(),
      this.settings(),
      Date.now(),
      this.store.isSuperAdmin()
    )
  );

  isPaywallLocked = computed(
    () =>
      this.store.isProUser() &&
      !this.store.isSuperAdmin() &&
      this.health().isPaywallLocked
  );

  pendingPayment = computed(
    () => this.payments().find((p) => p.status === 'pending_review') ?? null
  );

  private foreground = true;

  setForeground(active: boolean): void {
    if (this.foreground === active) return;
    this.foreground = active;
    const user = this.store.currentUser();
    if (!active) this.unsubscribe();
    else if (user && this.store.isProUser()) void this.loadMySubscription(true);
  }

  async loadMySubscription(force = false): Promise<void> {
    const user = this.store.currentUser();
    if (!user || !this.store.isProUser()) {
      this.store.setPaywallLocked(false);
      return;
    }
    const running = this.subscriptionLoad;
    if (running?.userId === user.id) {
      if (!force) return running.task;
      running.followup ??= running.task.then(() =>
        this.store.currentUser()?.id === user.id ? this.loadMySubscription(true) : undefined);
      return running.followup;
    }
    if (!force && this.loadedForUserId === user.id && this.subscription()) {
      return;
    }

    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      this.loadedForUserId = user.id;
      this.store.setPaywallLocked(false);
      return;
    }

    this.isLoading.set(true);
    const defaultTier = user.role === 'shop_owner' ? 'shop_essential' : 'barber_free';
    const task = this.reconcileMySubscription(client, user.id, defaultTier).finally(() => {
      if (this.subscriptionLoad?.task === task) {
        this.subscriptionLoad = undefined;
        this.isLoading.set(false);
      }
    });
    this.subscriptionLoad = { userId: user.id, task };
    return task;
  }

  private async reconcileMySubscription(client: SupabaseClient, userId: string, defaultTier: PlanTier): Promise<void> {
    try {
      const [settingsRes, banksRes, paymentsRes] = await Promise.all([
        client.from('platform_billing_settings').select('*').eq('id', 1).maybeSingle(),
        client
          .from('platform_bank_accounts')
          .select('*')
          .eq('active', true)
          .order('sort_order', { ascending: true }),
        client
          .from('subscription_payments')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(30),
      ]);
      if (this.store.currentUser()?.id !== userId) return;

      if (settingsRes.data) {
        this.settings.set(this.mapSettings(settingsRes.data as Record<string, unknown>));
      }
      if (banksRes.data) {
        this.platformBankAccounts.set(
          (banksRes.data as Record<string, unknown>[]).map((r) => this.mapBank(r))
        );
      }
      if (paymentsRes.data) {
        this.payments.set(
          (paymentsRes.data as Record<string, unknown>[]).map((r) => this.mapPayment(r))
        );
      }

      // Reconcile server-side subscription state (trial -> grace -> expired)
      const { data: syncedRow } = await client.rpc('sync_my_subscription_state');
      if (this.store.currentUser()?.id !== userId) return;
      let sub = syncedRow ? this.mapSubscription(syncedRow as Record<string, unknown>) : null;

      if (!sub && !this.store.isSuperAdmin()) {
        const { data: trialRow } = await client.rpc('start_free_month_trial', {
          p_plan_tier: defaultTier,
        });
        if (this.store.currentUser()?.id !== userId) return;
        sub = trialRow ? this.mapSubscription(trialRow as Record<string, unknown>) : null;
      }

      this.subscription.set(sub);
      this.loadedForUserId = userId;

      if (sub && !this.store.isSuperAdmin()) {
        const nextRole = sub.planTier.startsWith('shop_') ? 'shop_owner' : 'barber';
        this.store.applySyncedPlanTier(sub.planTier, nextRole);
      }

      this.store.setPaywallLocked(this.isPaywallLocked());
      this.subscribeRealtime(userId);
    } catch {
      // Keep local state usable when offline or before migration propagates
    }
  }

  async startFreeMonthTrial(tier: 'barber_free' | 'shop_essential'): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      const now = Date.now();
      this.subscription.set({
        id: 'local-trial',
        userId: this.store.currentUser()?.id ?? 'local',
        planTier: tier,
        billingCycle: 'monthly',
        status: 'trialing',
        provider: 'trial',
        priceUsdCents: 0,
        lockedDiscountPct: 0,
        promoLockedAt: null,
        promoLostAt: null,
        trialStartedAt: new Date(now).toISOString(),
        trialEndsAt: new Date(now + 30 * 86_400_000).toISOString(),
        trialUsedAt: new Date(now).toISOString(),
        currentPeriodStart: new Date(now).toISOString(),
        currentPeriodEnd: new Date(now + 30 * 86_400_000).toISOString(),
        graceEndsAt: new Date(now + 33 * 86_400_000).toISOString(),
      });
      return;
    }

    const { data, error } = await client.rpc('start_free_month_trial', {
      p_plan_tier: tier,
    });
    if (!error && data) {
      const mapped = this.mapSubscription(data as Record<string, unknown>);
      this.subscription.set(mapped);
      this.store.applySyncedPlanTier(mapped.planTier);
      this.store.setPaywallLocked(this.isPaywallLocked());
    }
  }

  async submitBankTransfer(input: {
    requestedPlanTier: PlanTier;
    billingCycle: BillingCycle;
    bankName: string;
    referenceCode: string;
    payerNote?: string;
    receiptFile?: File | Blob | null;
  }): Promise<{ ok: boolean; error?: string }> {
    const user = this.store.currentUser();
    const client = this.supabase.client;
    if (!user || !client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Conéctate a internet para enviar tu comprobante.' };
    }
    if (input.requestedPlanTier === 'barber_free') {
      return { ok: false, error: 'Selecciona un plan pago para continuar.' };
    }
    if (!input.bankName.trim() || !input.referenceCode.trim()) {
      return { ok: false, error: 'Indica el banco y el número de referencia.' };
    }

    const discountPct =
      input.billingCycle === 'monthly' ? this.health().effectiveMonthlyDiscountPct : 0;
    const usdAmount = getPlanPriceUsd(input.requestedPlanTier, input.billingCycle, discountPct);
    const rate = this.settings().usdToDopRate;
    const dopRef = convertUsdToDop(usdAmount, rate);

    let receiptPath: string | null = null;
    if (input.receiptFile) {
      const ext = input.receiptFile.type === 'image/png' ? 'png' : 'jpg';
      const fileName = `${crypto.randomUUID()}.${ext}`;
      const path = `${user.id}/${fileName}`;
      const { error: uploadError } = await client.storage
        .from('subscription-receipts')
        .upload(path, input.receiptFile, {
          contentType: input.receiptFile.type || 'image/jpeg',
          upsert: false,
        });
      if (uploadError) {
        return { ok: false, error: 'No se pudo subir el comprobante. Intenta otra imagen.' };
      }
      receiptPath = path;
    }

    const { error } = await client.from('subscription_payments').insert({
      user_id: user.id,
      subscription_id: this.subscription()?.id ?? null,
      requested_plan_tier: input.requestedPlanTier,
      billing_cycle: input.billingCycle,
      amount_usd_cents: Math.round(usdAmount * 100),
      amount_dop_reference: dopRef,
      exchange_rate_used: rate,
      discount_pct_applied: discountPct,
      provider: 'bank_transfer',
      status: 'pending_review',
      bank_name: input.bankName.trim(),
      reference_code: input.referenceCode.trim(),
      receipt_path: receiptPath,
      payer_note: input.payerNote?.trim() || null,
    });

    if (error) {
      return { ok: false, error: error.message };
    }

    // Best-effort non-blocking ops alert when ADMIN_ALERT_WEBHOOK_URL is configured
    void client.functions
      .invoke('ops-notify', {
        body: {
          kind: 'pending_payment',
          title: `Nuevo comprobante pendiente · ${input.requestedPlanTier}`,
          message: `${user.name} (${user.email}) · ${input.bankName.trim()} Ref: ${input.referenceCode.trim()} · US$${usdAmount.toFixed(2)}`,
          metadata: {
            userId: user.id,
            planTier: input.requestedPlanTier,
            billingCycle: input.billingCycle,
            bankName: input.bankName.trim(),
          },
        },
      })
      .catch(() => null);

    await this.loadMySubscription(true);
    return { ok: true };
  }

  async loadAdminPendingCount(): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !this.store.isSuperAdmin()) return;
    const { count } = await client
      .from('subscription_payments')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending_review');
    this.adminPendingCount.set(count ?? 0);
  }

  async loadAdminDashboard(): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !this.store.isSuperAdmin()) return;
    this.isLoading.set(true);
    try {
      const [settingsRes, banksRes, paymentsRes, subsRes] = await Promise.all([
        client.from('platform_billing_settings').select('*').eq('id', 1).maybeSingle(),
        client.from('platform_bank_accounts').select('*').order('sort_order', { ascending: true }),
        client
          .from('subscription_payments')
          .select('*')
          .eq('status', 'pending_review')
          .order('created_at', { ascending: true }),
        client.rpc('admin_list_subscriptions'),
      ]);

      if (settingsRes.data) {
        this.settings.set(this.mapSettings(settingsRes.data as Record<string, unknown>));
      }
      if (banksRes.data) {
        const mapped = (banksRes.data as Record<string, unknown>[]).map((r) => this.mapBank(r));
        this.allPlatformBankAccounts.set(mapped);
        this.platformBankAccounts.set(mapped.filter((b) => b.active));
      }
      const subRows = ((subsRes.data ?? []) as Record<string, unknown>[]).map((r) =>
        this.mapAdminSubscription(r)
      );
      this.adminSubscriptions.set(subRows);
      const profileByUser = new Map(subRows.map((s) => [s.userId, s]));

      const pending = ((paymentsRes.data ?? []) as Record<string, unknown>[]).map((r) => {
        const pay = this.mapPayment(r);
        const owner = profileByUser.get(pay.userId);
        return {
          ...pay,
          ownerName: owner?.ownerName ?? 'Usuario',
          ownerEmail: owner?.ownerEmail ?? '',
        };
      });
      this.adminPendingPayments.set(pending);
      this.adminPendingCount.set(pending.length);
    } finally {
      this.isLoading.set(false);
    }
  }

  async getReceiptSignedUrl(path: string): Promise<string | null> {
    const client = this.supabase.client;
    if (!client || !path) return null;
    const { data, error } = await client.storage
      .from('subscription-receipts')
      .createSignedUrl(path, 300);
    if (error) return null;
    return data.signedUrl;
  }

  async reviewPayment(
    paymentId: string,
    decision: 'approved' | 'rejected',
    reviewNote?: string
  ): Promise<{ ok: boolean; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.store.isSuperAdmin()) return { ok: false, error: 'Sin permiso.' };
    const { error } = await client.rpc('admin_review_subscription_payment', {
      p_payment_id: paymentId,
      p_decision: decision,
      p_review_note: reviewNote?.trim() || null,
    });
    if (error) return { ok: false, error: error.message };
    await this.loadAdminDashboard();
    return { ok: true };
  }

  async grantCompSubscription(input: {
    userId: string;
    planTier: PlanTier;
    billingCycle: BillingCycle;
    days: number;
    lockedDiscountPct: number;
    note?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.store.isSuperAdmin()) return { ok: false, error: 'Sin permiso.' };
    const { error } = await client.rpc('admin_grant_subscription', {
      p_user_id: input.userId,
      p_plan_tier: input.planTier,
      p_billing_cycle: input.billingCycle,
      p_days: Math.max(1, Math.min(730, Math.round(input.days))),
      p_locked_discount_pct: Math.max(0, Math.min(90, Math.round(input.lockedDiscountPct))),
      p_note: input.note?.trim() || null,
    });
    if (error) return { ok: false, error: error.message };
    await this.loadAdminDashboard();
    return { ok: true };
  }

  async updateBillingSettings(
    patch: Partial<Omit<PlatformBillingSettings, 'id' | 'promoClaimedCount'>>
  ): Promise<{ ok: boolean; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.store.isSuperAdmin()) return { ok: false, error: 'Sin permiso.' };
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.promoEnabled !== undefined) payload['promo_enabled'] = patch.promoEnabled;
    if (patch.promoName !== undefined) payload['promo_name'] = patch.promoName.trim();
    if (patch.promoDiscountPct !== undefined) payload['promo_discount_pct'] = patch.promoDiscountPct;
    if (patch.promoEndsAt !== undefined) payload['promo_ends_at'] = patch.promoEndsAt;
    if (patch.promoMaxSlots !== undefined) payload['promo_max_slots'] = patch.promoMaxSlots;
    if (patch.usdToDopRate !== undefined) payload['usd_to_dop_rate'] = patch.usdToDopRate;

    const { error } = await client.from('platform_billing_settings').update(payload).eq('id', 1);
    if (error) return { ok: false, error: error.message };
    await this.loadAdminDashboard();
    return { ok: true };
  }

  async upsertPlatformBankAccount(
    input: Partial<PlatformBankAccount> & {
      bankName: string;
      accountNumber: string;
      holderName: string;
    }
  ): Promise<{ ok: boolean; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.store.isSuperAdmin()) return { ok: false, error: 'Sin permiso.' };
    const payload = {
      bank_name: input.bankName.trim(),
      account_type: input.accountType?.trim() || 'Ahorro',
      account_number: input.accountNumber.trim(),
      holder_name: input.holderName.trim(),
      tax_id: input.taxId?.trim() || null,
      whatsapp_number: input.whatsappNumber?.trim() || null,
      currency: input.currency ?? 'DOP',
      active: input.active ?? true,
      sort_order: input.sortOrder ?? 0,
      updated_at: new Date().toISOString(),
    };
    const { error } = input.id
      ? await client.from('platform_bank_accounts').update(payload).eq('id', input.id)
      : await client.from('platform_bank_accounts').insert(payload);
    if (error) return { ok: false, error: error.message };
    await this.loadAdminDashboard();
    return { ok: true };
  }

  async deletePlatformBankAccount(id: string): Promise<{ ok: boolean; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.store.isSuperAdmin()) return { ok: false, error: 'Sin permiso.' };
    const { error } = await client.from('platform_bank_accounts').delete().eq('id', id);
    if (error) return { ok: false, error: error.message };
    await this.loadAdminDashboard();
    return { ok: true };
  }

  unsubscribe(): void {
    if (this.channel && this.supabase.client) {
      void this.supabase.client.removeChannel(this.channel);
    }
    this.channel = null;
  }

  private subscribeRealtime(userId: string): void {
    const client = this.supabase.client;
    if (!client || this.channel || !this.foreground) return;
    this.channel = client
      .channel(`pj-subs-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'subscriptions', filter: `user_id=eq.${userId}` },
        () => void this.loadMySubscription(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'subscription_payments', filter: `user_id=eq.${userId}` },
        () => void this.loadMySubscription(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'platform_billing_settings' },
        () => void this.loadMySubscription(true)
      )
      .subscribe();
  }

  private mapSettings(r: Record<string, unknown>): PlatformBillingSettings {
    return {
      id: Number(r['id'] ?? 1),
      promoEnabled: Boolean(r['promo_enabled'] ?? true),
      promoName: String(r['promo_name'] ?? DEFAULT_BILLING_SETTINGS.promoName),
      promoDiscountPct: Number(r['promo_discount_pct'] ?? 50),
      promoEndsAt: r['promo_ends_at'] ? String(r['promo_ends_at']) : null,
      promoMaxSlots: r['promo_max_slots'] != null ? Number(r['promo_max_slots']) : null,
      promoClaimedCount: Number(r['promo_claimed_count'] ?? 0),
      usdToDopRate: Number(r['usd_to_dop_rate'] ?? 60),
      updatedAt: r['updated_at'] ? String(r['updated_at']) : undefined,
    };
  }

  private mapBank(r: Record<string, unknown>): PlatformBankAccount {
    return {
      id: String(r['id']),
      bankName: String(r['bank_name'] ?? ''),
      accountType: String(r['account_type'] ?? 'Ahorro'),
      accountNumber: String(r['account_number'] ?? ''),
      holderName: String(r['holder_name'] ?? ''),
      taxId: r['tax_id'] ? String(r['tax_id']) : null,
      whatsappNumber: r['whatsapp_number'] ? String(r['whatsapp_number']) : null,
      currency: r['currency'] === 'USD' ? 'USD' : 'DOP',
      active: Boolean(r['active'] ?? true),
      sortOrder: Number(r['sort_order'] ?? 0),
    };
  }

  private mapSubscription(r: Record<string, unknown>): SubscriptionRecord {
    return {
      id: String(r['id']),
      userId: String(r['user_id']),
      planTier: normalizePlanTier(String(r['plan_tier'] ?? 'barber_free')),
      billingCycle: r['billing_cycle'] === 'annual' ? 'annual' : 'monthly',
      status: (r['status'] as SubscriptionStatus) ?? 'trialing',
      provider: (r['provider'] as SubscriptionRecord['provider']) ?? 'trial',
      priceUsdCents: Number(r['price_usd_cents'] ?? 0),
      lockedDiscountPct: Number(r['locked_discount_pct'] ?? 0),
      promoLockedAt: r['promo_locked_at'] ? String(r['promo_locked_at']) : null,
      promoLostAt: r['promo_lost_at'] ? String(r['promo_lost_at']) : null,
      trialStartedAt: r['trial_started_at'] ? String(r['trial_started_at']) : null,
      trialEndsAt: r['trial_ends_at'] ? String(r['trial_ends_at']) : null,
      trialUsedAt: r['trial_used_at'] ? String(r['trial_used_at']) : null,
      currentPeriodStart: r['current_period_start'] ? String(r['current_period_start']) : null,
      currentPeriodEnd: r['current_period_end'] ? String(r['current_period_end']) : null,
      graceEndsAt: r['grace_ends_at'] ? String(r['grace_ends_at']) : null,
      updatedAt: r['updated_at'] ? String(r['updated_at']) : undefined,
    };
  }

  private mapAdminSubscription(r: Record<string, unknown>): AdminSubscriptionRow {
    return {
      ...this.mapSubscription(r),
      ownerName: String(r['owner_name'] ?? 'Usuario'),
      ownerEmail: String(r['owner_email'] ?? ''),
      ownerPhone: r['owner_phone'] ? String(r['owner_phone']) : null,
      ownerRole: String(r['owner_role'] ?? 'barber'),
    };
  }

  private mapPayment(r: Record<string, unknown>): SubscriptionPaymentRecord {
    return {
      id: String(r['id']),
      userId: String(r['user_id']),
      subscriptionId: r['subscription_id'] ? String(r['subscription_id']) : null,
      requestedPlanTier: normalizePlanTier(String(r['requested_plan_tier'] ?? 'barber_pro')),
      billingCycle: r['billing_cycle'] === 'annual' ? 'annual' : 'monthly',
      amountUsdCents: Number(r['amount_usd_cents'] ?? 0),
      amountDopReference: Number(r['amount_dop_reference'] ?? 0),
      exchangeRateUsed: Number(r['exchange_rate_used'] ?? 60),
      discountPctApplied: Number(r['discount_pct_applied'] ?? 0),
      provider: (r['provider'] as SubscriptionPaymentRecord['provider']) ?? 'bank_transfer',
      status: (r['status'] as SubscriptionPaymentStatus) ?? 'pending_review',
      bankName: r['bank_name'] ? String(r['bank_name']) : null,
      referenceCode: r['reference_code'] ? String(r['reference_code']) : null,
      receiptPath: r['receipt_path'] ? String(r['receipt_path']) : null,
      payerNote: r['payer_note'] ? String(r['payer_note']) : null,
      reviewNote: r['review_note'] ? String(r['review_note']) : null,
      reviewedBy: r['reviewed_by'] ? String(r['reviewed_by']) : null,
      reviewedAt: r['reviewed_at'] ? String(r['reviewed_at']) : null,
      createdAt: String(r['created_at'] ?? new Date().toISOString()),
    };
  }
}
