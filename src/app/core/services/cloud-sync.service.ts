import { Injectable, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { APP_VERSION_NAME } from '../models/admin-ops.model';
import {
  AppState,
  AppointmentItem,
  AppointmentServiceLine,
  BankAccountInfo,
  BarberProfile,
  ClientFavoriteItem,
  DailyCashCloseItem,
  PaymentMethod,
  PlanTier,
  PortfolioPhotoItem,
  ProductCategoryItem,
  ProductItem,
  PublicShopReview,
  ScheduleOverride,
  ServiceItem,
  ShopClientItem,
  ShopExpenseItem,
  ShopItem,
  StaffInvitationResult,
  StoreOrderItem,
  StoreOrderLine,
  StoreOrderStatus,
  StorefrontSummaryItem,
  UserAccount,
  UserNotificationItem,
  UserRole,
  normalizeBusinessType,
  normalizeHttpsPaymentLink,
  normalizePlanTier,
  normalizeServicePriceType,
} from '../models/barber.model';
import { getPlanDefinition } from '../models/plan.model';
import { SupabaseService } from './supabase.service';
import { TelemetryService } from './telemetry.service';

export type SnapshotScope = 'initial' | 'catalog' | 'clients' | 'products' | 'finance';

export interface CloudSnapshot {
  profile: UserAccount | null;
  shops: ShopItem[];
  barbers: BarberProfile[];
  appointments: AppointmentItem[];
  clients: ShopClientItem[];
  productCategories: ProductCategoryItem[];
  products: ProductItem[];
  expenses: ShopExpenseItem[];
  dailyCashCloses: DailyCashCloseItem[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined | null): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function initialsFrom(name: string): string {
  const parts = (name || 'PJ').trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((p) => p[0] ?? '').join('') || 'PJ').toUpperCase();
}

@Injectable({ providedIn: 'root' })
export class CloudSyncService {
  private supabase = inject(SupabaseService);
  private telemetry = inject(TelemetryService);
  private channel: RealtimeChannel | null = null;
  private debounceTimer?: ReturnType<typeof setTimeout>;
  private lastHeartbeatUserId: string | null = null;

  isHydrating = signal(false);
  lastCloudSyncAt = signal<string | null>(null);
  lastSyncError = signal<string | null>(null);

  async getSessionUser(): Promise<{
    id: string;
    email: string;
    name: string;
    isSuperAdmin: boolean;
  } | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return null;
    try {
      const { data, error } = await client.auth.getSession();
      if (error || !data.session?.user) return null;
      const u = data.session.user;
      let isSuperAdmin = Boolean(u.app_metadata?.['is_super_admin']);
      if (!isSuperAdmin) {
        const { data: fresh } = await client.auth.getUser();
        if (fresh.user?.app_metadata?.['is_super_admin']) {
          isSuperAdmin = true;
          await client.auth.refreshSession();
        }
      }
      const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
      const rawName = typeof meta['full_name'] === 'string'
        ? meta['full_name']
        : typeof meta['name'] === 'string'
          ? meta['name']
          : (u.email?.split('@')[0] ?? 'Usuario');
      return {
        id: u.id,
        email: (u.email ?? '').toLowerCase(),
        name: rawName,
        isSuperAdmin,
      };
    } catch {
      return null;
    }
  }

  async fetchSnapshot(userId: string, sessionIsSuperAdmin = false, scope: SnapshotScope = 'initial'): Promise<CloudSnapshot | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(userId)) {
      return null;
    }

    this.isHydrating.set(true);
    this.lastSyncError.set(null);
    try {
      const coreCatalog = scope === 'initial' || scope === 'catalog';
      const skipped = { data: null, error: null };
      const [
        profileRes,
        shopsRes,
        banksRes,
        barbersRes,
        servicesRes,
        apptsRes,
        clientsRes,
        catsRes,
        productsRes,
        expensesRes,
        closesRes,
      ] = await Promise.all([
        scope !== 'initial' ? skipped : client.from('profiles').select('*').eq('id', userId).maybeSingle(),
        !coreCatalog ? skipped : client.from('shops').select('*').order('created_at', { ascending: true }),
        !coreCatalog ? skipped : client.from('shop_bank_accounts').select('*').order('created_at', { ascending: true }),
        !coreCatalog ? skipped : client.from('barbers').select('*').order('created_at', { ascending: true }),
        !coreCatalog ? skipped : client.from('services').select('*').order('created_at', { ascending: true }),
        scope !== 'initial' ? skipped : client.from('appointments').select('*')
          .in('status', ['pending', 'confirmed', 'called', 'in_service']).order('scheduled_at', { ascending: false }).limit(250),
        scope !== 'clients' ? skipped : client.from('shop_clients').select('*').eq('owner_id', userId).order('name', { ascending: true }),
        scope !== 'products' ? skipped : client.from('product_categories').select('*').order('sort_order', { ascending: true }),
        scope !== 'products' ? skipped : client.from('products').select('*').order('created_at', { ascending: true }),
        scope !== 'finance' ? skipped : client.from('shop_expenses').select('*').eq('owner_id', userId).order('incurred_at', { ascending: false }),
        scope !== 'finance' ? skipped : client.from('daily_cash_closes').select('*').eq('owner_id', userId).order('close_date', { ascending: false }),
      ]);

      if ([profileRes, shopsRes, banksRes, barbersRes, servicesRes, apptsRes,
        clientsRes, catsRes, productsRes, expensesRes, closesRes].some((result) => result.error)) {
        throw new Error('No se pudo actualizar los datos en la nube');
      }

      const banksByShop = new Map<string, BankAccountInfo[]>();
      for (const row of (banksRes.data ?? []) as Record<string, unknown>[]) {
        const shopId = String(row['shop_id'] ?? '');
        const list = banksByShop.get(shopId) ?? [];
        list.push({
          id: String(row['id']),
          bankName: String(row['bank_name'] ?? ''),
          accountType: row['account_type'] === 'Corriente' ? 'Corriente' : 'Ahorro',
          accountNumber: String(row['account_number'] ?? ''),
          holderName: String(row['holder_name'] ?? ''),
        });
        banksByShop.set(shopId, list);
      }

      const shops: ShopItem[] = ((shopsRes.data ?? []) as Record<string, unknown>[]).map((s) => ({
        id: String(s['id']),
        ownerId: String(s['owner_id']),
        name: String(s['name'] ?? ''),
        businessType: normalizeBusinessType(typeof s['business_type'] === 'string' ? s['business_type'] : undefined),
        district: String(s['district'] ?? 'Santo Domingo'),
        address: String(s['address'] ?? ''),
        workingHours: String(s['working_hours'] ?? 'Lun - Sáb · 9:00 AM - 7:30 PM'),
        latitude: Number(s['latitude'] ?? 18.4721),
        longitude: Number(s['longitude'] ?? -69.9396),
        isOpen: Boolean(s['is_open'] ?? true),
        photos: Array.isArray(s['photos']) ? (s['photos'] as string[]) : [],
        geofenceRadiusMeters: Number(s['geofence_radius_meters'] ?? 250),
        chairCount: Number(s['chair_count'] ?? 4),
        scheduleOverrides: Array.isArray(s['schedule_overrides'])
          ? (s['schedule_overrides'] as ScheduleOverride[])
          : [],
        bankAccounts: banksByShop.get(String(s['id'])) ?? [],
        cardPaymentLink: normalizeHttpsPaymentLink(
          typeof s['card_payment_link'] === 'string' ? s['card_payment_link'] : undefined
        ),
      }));

      const shopMap = new Map(shops.map((s) => [s.id, s]));

      const servicesByBarber = new Map<string, ServiceItem[]>();
      for (const sr of (servicesRes.data ?? []) as Record<string, unknown>[]) {
        const barberId = String(sr['barber_id'] ?? '');
        const list = servicesByBarber.get(barberId) ?? [];
        list.push({
          id: String(sr['id']),
          barberId,
          shopId: sr['shop_id'] ? String(sr['shop_id']) : undefined,
          name: String(sr['name'] ?? ''),
          category: (sr['category'] as ServiceItem['category']) ?? 'Corte',
          durationMinutes: Number(sr['duration_minutes'] ?? 30),
          priceDop: Number(sr['price_dop'] ?? 0),
          priceType: normalizeServicePriceType(typeof sr['price_type'] === 'string' ? sr['price_type'] : undefined),
          requiresDeposit: Boolean(sr['requires_deposit'] ?? false),
          depositDop: Number(sr['deposit_dop'] ?? 0),
          presetKey: sr['preset_key'] ? String(sr['preset_key']) : undefined,
          imageUrl: sr['image_url'] ? String(sr['image_url']) : undefined,
          active: Boolean(sr['active'] ?? true),
          deletedAt: sr['deleted_at'] ? String(sr['deleted_at']) : null,
        });
        servicesByBarber.set(barberId, list);
      }

      const barbers: BarberProfile[] = ((barbersRes.data ?? []) as Record<string, unknown>[]).map((b) => {
        const id = String(b['id']);
        const shopId = String(b['shop_id'] ?? '');
        const shop = shopMap.get(shopId);
        const name = String(b['name'] ?? 'Barbero');
        const planTier = normalizePlanTier(String(b['plan_tier'] ?? 'barber_free'));
        return {
          id,
          ownerId: String(b['owner_id']),
          profileId: b['profile_id'] ? String(b['profile_id']) : null,
          shopId,
          shopName: shop?.name ?? 'Barbería',
          kind: getPlanDefinition(planTier).track === 'barbershop' ? 'barbershop' : 'independent',
          planTier,
          name,
          initials: String(b['initials'] ?? initialsFrom(name)),
          specialty: String(b['specialty'] ?? 'Cortes y barba'),
          roleTitle: b['role_title'] ? String(b['role_title']) : undefined,
          district: shop?.district ?? 'Santo Domingo',
          address: shop?.address ?? '',
          latitude: shop?.latitude ?? 18.4721,
          longitude: shop?.longitude ?? -69.9396,
          rating: Number(b['rating'] ?? 5),
          reviewCount: Number(b['review_count'] ?? 0),
          isAvailable: Boolean(b['is_available'] ?? true),
          chairLabel: String(b['chair_label'] ?? 'Silla #1'),
          workingHours: String(b['working_hours'] ?? shop?.workingHours ?? 'Lun - Sáb · 9:00 AM - 7:30 PM'),
          commissionPct: Number(b['commission_pct'] ?? 60),
          deletedAt: b['deleted_at'] ? String(b['deleted_at']) : null,
          services: servicesByBarber.get(id) ?? [],
        };
      });

      const barberMap = new Map(barbers.map((b) => [b.id, b]));

      const appointments = ((apptsRes.data ?? []) as Record<string, unknown>[]).map((row) =>
        this.appointmentFromRow(row, barberMap.get(String(row['barber_id'])), shops)
      );

      const clients: ShopClientItem[] = ((clientsRes.data ?? []) as Record<string, unknown>[]).map((c) => ({
        id: String(c['id']),
        ownerId: String(c['owner_id']),
        linkedProfileId: c['linked_profile_id'] ? String(c['linked_profile_id']) : undefined,
        name: String(c['name'] ?? ''),
        phone: c['phone'] ? String(c['phone']) : undefined,
        preferredCut: c['preferred_cut'] ? String(c['preferred_cut']) : undefined,
        notes: c['notes'] ? String(c['notes']) : undefined,
        visitCount: Number(c['visit_count'] ?? 0),
        loyaltyStamps: Number(c['loyalty_stamps'] ?? 0),
        totalSpentDop: Number(c['total_spent_dop'] ?? 0),
        lastVisitAt: c['last_visit_at'] ? String(c['last_visit_at']) : undefined,
        createdAt: String(c['created_at'] ?? new Date().toISOString()),
      }));

      const productCategories: ProductCategoryItem[] = ((catsRes.data ?? []) as Record<string, unknown>[]).map((pc) => ({
        id: String(pc['id']),
        ownerId: String(pc['owner_id']),
        shopId: pc['shop_id'] ? String(pc['shop_id']) : undefined,
        name: String(pc['name'] ?? ''),
        sortOrder: Number(pc['sort_order'] ?? 0),
      }));

      const products: ProductItem[] = ((productsRes.data ?? []) as Record<string, unknown>[]).map((p) => ({
        id: String(p['id']),
        ownerId: String(p['owner_id']),
        shopId: p['shop_id'] ? String(p['shop_id']) : undefined,
        categoryId: p['category_id'] ? String(p['category_id']) : '',
        name: String(p['name'] ?? ''),
        priceDop: Number(p['price_dop'] ?? 0),
        stockQty: Number(p['stock_qty'] ?? 0),
        lowStockThreshold: Number(p['low_stock_threshold'] ?? 3),
        imageUrl: p['image_url'] ? String(p['image_url']) : undefined,
        photos: Array.isArray(p['photos']) ? (p['photos'] as string[]) : [],
        active: Boolean(p['active'] ?? true),
      }));

      const expenses: ShopExpenseItem[] = ((expensesRes.data ?? []) as Record<string, unknown>[]).map((e) => ({
        id: String(e['id']),
        ownerId: String(e['owner_id']),
        shopId: e['shop_id'] ? String(e['shop_id']) : undefined,
        category: String(e['category'] ?? 'Operación'),
        description: String(e['description'] ?? ''),
        amountDop: Number(e['amount_dop'] ?? 0),
        incurredAt: String(e['incurred_at'] ?? e['created_at'] ?? new Date().toISOString()),
        createdAt: String(e['created_at'] ?? new Date().toISOString()),
      }));

      const dailyCashCloses: DailyCashCloseItem[] = ((closesRes.data ?? []) as Record<string, unknown>[]).map((dc) => ({
        id: String(dc['id']),
        ownerId: String(dc['owner_id']),
        dateKey: String(dc['close_date'] ?? ''),
        systemCashDop: 0,
        systemTransferDop: 0,
        systemCardDop: 0,
        systemTipsDop: 0,
        cashExpensesDop: 0,
        expectedCashDop: Number(dc['expected_cash_dop'] ?? 0),
        countedCashDop: Number(dc['counted_cash_dop'] ?? 0),
        differenceDop: Number(dc['difference_dop'] ?? 0),
        notes: dc['note'] ? String(dc['note']) : undefined,
        createdAt: String(dc['created_at'] ?? new Date().toISOString()),
      }));

      const pRow = profileRes.data as Record<string, unknown> | null;
      let profile: UserAccount | null = null;
      if (pRow) {
        const ownedBarber = barbers.find((b) => b.ownerId === userId);
        profile = {
          id: String(pRow['id']),
          name: String(pRow['full_name'] ?? 'Usuario'),
          email: String(pRow['email'] ?? ''),
          role: (pRow['role'] as UserRole) ?? 'client',
          provider: 'google',
          avatarInitials: String(pRow['avatar_initials'] ?? initialsFrom(String(pRow['full_name'] ?? 'PJ'))),
          phone: pRow['phone'] ? String(pRow['phone']) : undefined,
          preferredServiceCategories: Array.isArray(pRow['preferred_service_categories'])
            ? pRow['preferred_service_categories'].filter((value): value is string => typeof value === 'string')
            : undefined,
          preferredCutNote: pRow['preferred_cut_note'] ? String(pRow['preferred_cut_note']) : undefined,
          trustedBarberId: pRow['trusted_barber_id'] ? String(pRow['trusted_barber_id']) : null,
          openTrustedCatalogFirst: Boolean(pRow['open_trusted_catalog_first'] ?? true),
          clientGeofenceAlertMeters: Number(pRow['client_geofence_alert_meters'] ?? 250),
          planTier: normalizePlanTier(String(pRow['plan_tier'] ?? 'barber_free')) as PlanTier,
          barberId: ownedBarber?.id,
          isSuperAdmin: Boolean(sessionIsSuperAdmin),
          accountStatus:
            pRow['account_status'] === 'suspended' || pRow['account_status'] === 'banned'
              ? pRow['account_status']
              : 'active',
          statusReason: pRow['status_reason'] ? String(pRow['status_reason']) : null,
          homeLocation:
            pRow['home_latitude'] != null && pRow['home_longitude'] != null
              ? {
                  latitude: Number(pRow['home_latitude']),
                  longitude: Number(pRow['home_longitude']),
                  address: pRow['home_address'] ? String(pRow['home_address']) : undefined,
                }
              : undefined,
        };
      }

      this.lastCloudSyncAt.set(new Date().toISOString());
      this.touchClientHeartbeat(userId);
      return {
        profile,
        shops,
        barbers,
        appointments,
        clients,
        productCategories,
        products,
        expenses,
        dailyCashCloses,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al sincronizar con Supabase';
      this.lastSyncError.set(msg);
      void this.telemetry.captureError(err, {
        source: 'sync',
        severity: 'error',
        userId,
        context: { operation: 'fetchSnapshot' },
      });
      return null;
    } finally {
      this.isHydrating.set(false);
    }
  }

  private touchClientHeartbeat(userId: string): void {
    if (this.lastHeartbeatUserId === userId) return;
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(userId)) return;
    this.lastHeartbeatUserId = userId;
    const rawPlatform = Capacitor.getPlatform();
    const platform = rawPlatform === 'android' || rawPlatform === 'ios' ? rawPlatform : 'web';
    void Promise.resolve(
      client
        .from('profiles')
        .update({
          last_seen_at: new Date().toISOString(),
          last_app_version: APP_VERSION_NAME,
          last_platform: platform,
        })
        .eq('id', userId)
    ).catch(() => null);
  }

  async upsertProfile(user: UserAccount): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(user.id)) return;
    try {
      await client.from('profiles').upsert({
        id: user.id,
        email: user.email,
        full_name: user.name,
        phone: user.phone ?? null,
        avatar_initials: user.avatarInitials || initialsFrom(user.name),
        preferred_cut_note: user.preferredCutNote ?? '',
        ...(user.preferredServiceCategories === undefined ? {} : { preferred_service_categories: user.preferredServiceCategories }),
        role: user.role,
        plan_tier: user.planTier ?? (user.role === 'shop_owner' ? 'shop_pro' : 'barber_free'),
        trusted_barber_id: isUuid(user.trustedBarberId) ? user.trustedBarberId : null,
        open_trusted_catalog_first: Boolean(user.openTrustedCatalogFirst ?? true),
        client_geofence_alert_meters: user.clientGeofenceAlertMeters ?? 250,
        home_latitude: user.homeLocation?.latitude ?? null,
        home_longitude: user.homeLocation?.longitude ?? null,
        home_address: user.homeLocation?.address ?? null,
      });
    } catch {
      // Best-effort sync; offline queue retries later.
    }
  }

  appointmentFromRow(a: Record<string, unknown>, barber: BarberProfile | undefined, shops: ShopItem[]): AppointmentItem {
    const barberId = String(a['barber_id'] ?? '');
    const shopId = a['shop_id'] ? String(a['shop_id']) : barber?.shopId;
    const shop = shops.find((item) => item.id === shopId);
    const schedIso = String(a['scheduled_at'] ?? a['created_at'] ?? new Date().toISOString());
    const schedDate = new Date(schedIso);
    return {
      id: String(a['id']),
      clientId: String(a['client_id'] ?? ''),
      clientName: String(a['client_name'] ?? 'Cliente'),
      clientPhone: a['client_phone'] ? String(a['client_phone']) : undefined,
      shopClientId: a['shop_client_id'] ? String(a['shop_client_id']) : undefined,
      shopId,
      shopName: shop?.name ?? barber?.shopName ?? 'Barbería',
      barberId,
      barberName: barber?.name ?? 'Barbero',
      serviceId: String(a['service_id'] ?? ''),
      serviceName: String(a['service_name'] ?? 'Corte'),
      serviceItems: Array.isArray(a['service_items']) ? (a['service_items'] as AppointmentServiceLine[]) : [],
      priceDop: Number(a['price_dop'] ?? 0),
      durationMinutes: Number(a['duration_minutes'] ?? 30),
      depositRequiredDop: Number(a['deposit_required_dop'] ?? 0),
      depositPaidDop: Number(a['deposit_paid_dop'] ?? 0),
      depositReceiptImage: a['deposit_receipt_image'] ? String(a['deposit_receipt_image']) : undefined,
      depositReceiptVersion: a['deposit_receipt_version'] ? String(a['deposit_receipt_version']) : undefined,
      depositVerified: Boolean(a['deposit_verified'] ?? false),
      rescheduledFrom: a['rescheduled_from'] ? String(a['rescheduled_from']) : undefined,
      rescheduledCount: Number(a['rescheduled_count'] ?? 0),
      dateLabel: Number.isNaN(schedDate.getTime())
        ? 'Hoy'
        : schedDate.toLocaleDateString('es-DO', { weekday: 'short', day: 'numeric' }),
      timeLabel: Number.isNaN(schedDate.getTime())
        ? '9:00 AM'
        : schedDate.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' }),
      scheduledAt: schedIso,
      queueOrder: Number(a['queue_order'] ?? 0),
      calledAt: a['called_at'] ? String(a['called_at']) : undefined,
      startedAt: a['started_at'] ? String(a['started_at']) : undefined,
      clientEtaUpdatedAt: a['client_eta_updated_at'] ? String(a['client_eta_updated_at']) : undefined,
      syncStatus: 'synced',
      status: (a['status'] as AppointmentItem['status']) ?? 'confirmed',
      chairCode: String(a['chair_code'] ?? barber?.chairLabel ?? 'Silla #1'),
      notes: a['notes'] ? String(a['notes']) : undefined,
      referenceImage: a['reference_image'] ? String(a['reference_image']) : undefined,
      isWalkIn: Boolean(a['is_walk_in'] ?? false),
      clientEtaMinutes: a['client_eta_minutes'] != null ? Number(a['client_eta_minutes']) : undefined,
      clientDistanceMeters: a['client_distance_meters'] != null ? Number(a['client_distance_meters']) : undefined,
      clientShareEta: Boolean(a['client_share_eta'] ?? false),
      productItems: Array.isArray(a['product_items']) ? (a['product_items'] as AppointmentItem['productItems']) : [],
      productsTotalDop: Number(a['products_total_dop'] ?? 0),
      loyaltyRewardApplied: Boolean(a['loyalty_reward_applied'] ?? false),
      paymentMethod: a['payment_method'] ? (a['payment_method'] as AppointmentItem['paymentMethod']) : undefined,
      tipDop: Number(a['tip_dop'] ?? 0),
      paymentReference: a['payment_reference'] ? String(a['payment_reference']) : undefined,
      paymentCardLast4: a['payment_card_last4'] ? String(a['payment_card_last4']) : undefined,
      cashReceivedDop: a['cash_received_dop'] != null ? Number(a['cash_received_dop']) : undefined,
      cashChangeDop: a['cash_change_dop'] != null ? Number(a['cash_change_dop']) : undefined,
      paymentReceiptImage: a['payment_receipt_image'] ? String(a['payment_receipt_image']) : undefined,
      clientRating: a['client_rating'] != null ? Number(a['client_rating']) : undefined,
      clientReviewNote: a['client_review_note'] ? String(a['client_review_note']) : undefined,
      completedAt: a['completed_at'] ? String(a['completed_at']) : undefined,
      createdAt: String(a['created_at'] ?? new Date().toISOString()),
    };
  }

  async saveAppointment(a: AppointmentItem, userId: string): Promise<void> {
    const client = this.supabase.client;
    if (!client || !isUuid(a.barberId)) throw new Error('Turno sin barbero sincronizado');
    const { data } = await client.auth.getSession();
    if (data.session?.user.id !== userId) throw new Error('La sesión cambió');
    const row: Record<string, unknown> = {
      id: a.id,
      client_id: isUuid(a.clientId) && a.clientId !== a.shopClientId ? a.clientId : null,
      client_name: a.clientName,
      client_phone: a.clientPhone ?? null,
      shop_id: isUuid(a.shopId) ? a.shopId : null,
      barber_id: a.barberId,
      service_id: isUuid(a.serviceId) ? a.serviceId : null,
      service_name: a.serviceName,
      service_items: a.serviceItems ?? [],
      price_dop: a.priceDop,
      duration_minutes: a.durationMinutes,
      deposit_required_dop: a.depositRequiredDop ?? 0,
      rescheduled_from: a.rescheduledFrom ?? null,
      rescheduled_count: a.rescheduledCount ?? 0,
      chair_code: a.chairCode,
      scheduled_at: a.scheduledAt ?? a.createdAt,
      status: a.status,
      queue_order: a.queueOrder ?? 0,
      called_at: a.calledAt ?? null,
      started_at: a.startedAt ?? null,
      client_eta_updated_at: a.clientEtaUpdatedAt ?? null,
      notes: a.notes ?? '',
      reference_image: a.referenceImage ?? null,
      is_walk_in: Boolean(a.isWalkIn),
      client_eta_minutes: a.clientEtaMinutes ?? null,
      client_distance_meters: a.clientDistanceMeters ?? null,
      client_share_eta: Boolean(a.clientShareEta),
      shop_client_id: isUuid(a.shopClientId) ? a.shopClientId : null,
      product_items: a.productItems ?? [],
      products_total_dop: a.productsTotalDop ?? 0,
      loyalty_reward_applied: Boolean(a.loyaltyRewardApplied),
      payment_method: a.paymentMethod ?? null,
      tip_dop: a.tipDop ?? 0,
      payment_reference: a.paymentReference ?? null,
      payment_card_last4: a.paymentCardLast4 ?? null,
      cash_received_dop: a.cashReceivedDop ?? null,
      cash_change_dop: a.cashChangeDop ?? null,
      payment_receipt_image: a.paymentReceiptImage ?? null,
      client_rating: a.clientRating ?? null,
      client_review_note: a.clientReviewNote ?? null,
      completed_at: a.completedAt ?? null,
    };
    if (a.cloudWrite?.create !== false) {
      const { data: inserted, error } = await client.from('appointments').upsert(row, {
        onConflict: 'id', ignoreDuplicates: true,
      }).select('id').maybeSingle();
      if (error) throw error;
      if (inserted) return;
    }

    const fields = new Set(a.cloudWrite?.fields ?? []);
    const protectedFields = new Set([
      'deposit_required_dop',
      'deposit_paid_dop',
      'deposit_receipt_image',
      'deposit_receipt_version',
      'deposit_verified',
      'products_stock_reserved',
    ]);
    const changes = Object.fromEntries(Object.entries(row).filter(([key]) =>
      !protectedFields.has(key)
      && fields.has(key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()))
    ));
    const table = client.from('appointments');
    const request = Object.keys(changes).length ? table.update(changes).eq('id', a.id).select('id')
      : table.select('id').eq('id', a.id);
    const { data: saved, error } = await request.maybeSingle();
    if (error) throw error;
    if (!saved) throw new Error('Turno no disponible');
  }

  async fetchAppointment(id: string): Promise<Record<string, unknown> | null> {
    const client = this.supabase.client;
    if (!client || !isUuid(id)) return null;
    const { data, error } = await client.from('appointments').select('*').eq('id', id).maybeSingle();
    return error ? null : data;
  }

  async fetchAppointments(history: boolean | 'completed' = false, limit = 250): Promise<Record<string, unknown>[] | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return null;
    const query = client.from('appointments').select('*');
    const statuses = history === 'completed' ? ['completed'] : history
      ? ['completed', 'cancelled', 'no_show'] : ['pending', 'confirmed', 'called', 'in_service'];
    const { data, error } = await query.in('status', statuses)
      .order('scheduled_at', { ascending: false }).limit(limit);
    return error ? null : data;
  }

  private barberWriteRow(barber: BarberProfile) {
    return {
      id: barber.id,
      owner_id: barber.ownerId,
      shop_id: barber.shopId,
      name: barber.name,
      specialty: barber.specialty,
      role_title: barber.roleTitle ?? null,
      chair_label: barber.chairLabel,
      initials: barber.initials,
      is_available: barber.isAvailable,
      working_hours: barber.workingHours,
      plan_tier: barber.planTier ?? 'barber_free',
      commission_pct: barber.commissionPct ?? 60,
      deleted_at: barber.deletedAt ?? null,
    };
  }

  async pushStateDiff(prev: AppState, next: AppState): Promise<void> {
    const client = this.supabase.client;
    const user = next.currentUser;
    if (!client || !this.supabase.isCloudReady() || !user || !isUuid(user.id)) return;

    try {
      if (JSON.stringify(prev.currentUser) !== JSON.stringify(next.currentUser)) {
        await this.upsertProfile(user);
      }

      const prevShops = new Map((prev.shops ?? []).map((s) => [s.id, JSON.stringify(s)]));
      for (const s of next.shops ?? []) {
        if (s.ownerId === user.id && isUuid(s.id) && prevShops.get(s.id) !== JSON.stringify(s)) {
          await client.from('shops').upsert({
            id: s.id,
            owner_id: s.ownerId,
            name: s.name,
            business_type: normalizeBusinessType(s.businessType),
            district: s.district,
            address: s.address,
            working_hours: s.workingHours,
            latitude: s.latitude,
            longitude: s.longitude,
            is_open: s.isOpen,
            photos: s.photos ?? [],
            geofence_radius_meters: s.geofenceRadiusMeters ?? 250,
            chair_count: s.chairCount ?? 4,
            schedule_overrides: s.scheduleOverrides ?? [],
            card_payment_link: normalizeHttpsPaymentLink(s.cardPaymentLink) ?? null,
          });
        }
      }

      const prevBarbers = new Map(prev.barbers.map((barber) => [barber.id, JSON.stringify(this.barberWriteRow(barber))]));
      for (const b of next.barbers) {
        if (b.ownerId === user.id && isUuid(b.id) && isUuid(b.shopId)) {
          const row = this.barberWriteRow(b);
          if (prevBarbers.get(b.id) !== JSON.stringify(row)) await client.from('barbers').upsert(row);
        }
      }

      const previousServices = new Map(prev.barbers.flatMap((barber) =>
        barber.services.map((service) => [service.id, JSON.stringify(service)] as const)
      ));
      const services = next.barbers.filter((barber) => barber.ownerId === user.id && isUuid(barber.id))
        .flatMap((barber) => barber.services.filter((service) => isUuid(service.id)
          && previousServices.get(service.id) !== JSON.stringify(service)));
      if (services.length) {
        await client.from('services').upsert(services.map((service) => ({
          id: service.id, owner_id: user.id, barber_id: service.barberId,
          shop_id: isUuid(service.shopId) ? service.shopId : null,
          name: service.name, category: service.category, duration_minutes: service.durationMinutes,
          price_dop: service.priceDop, price_type: normalizeServicePriceType(service.priceType),
          requires_deposit: Boolean(service.requiresDeposit), deposit_dop: Math.max(0, Math.round(service.depositDop ?? 0)),
          preset_key: service.presetKey ?? null, image_url: service.imageUrl ?? null,
          active: service.active, deleted_at: service.deletedAt ?? null,
        })));
      }
    } catch {
      // Errors are non-fatal; next online sync retries cleanly.
    }
  }

  subscribeRealtime(onCatalogChange: () => void, onAppointment: (id: string, row: Record<string, unknown> | null) => void): void {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return;
    if (this.channel) return;

    const trigger = () => {
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => onCatalogChange(), 350);
    };

    this.channel = client
      .channel('pontejevi-live-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments' }, (event) => {
        const row = event.eventType === 'DELETE' ? event.old : event.new;
        const id = row['id'];
        if (typeof id === 'string') onAppointment(id, event.eventType === 'DELETE' ? null : row);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'barbers' }, trigger)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shops' }, trigger)
      .subscribe();
  }

  unsubscribeRealtime(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
    if (this.channel && this.supabase.client) {
      void this.supabase.client.removeChannel(this.channel);
    }
    this.channel = null;
  }

  storeOrderFromRow(row: Record<string, unknown>): StoreOrderItem {
    const rawItems = Array.isArray(row['items']) ? (row['items'] as Record<string, unknown>[]) : [];
    const items: StoreOrderLine[] = rawItems.map((item) => ({
      productId: String(item['productId'] ?? ''),
      name: String(item['name'] ?? ''),
      qty: Math.max(0, Number(item['qty'] ?? 0)),
      unitPriceDop: Math.max(0, Number(item['unitPriceDop'] ?? 0)),
      imageUrl: item['imageUrl'] ? String(item['imageUrl']) : undefined,
    }));
    const rawStatus = String(row['status'] ?? 'pending');
    const status: StoreOrderStatus = (
      rawStatus === 'confirmed' ||
      rawStatus === 'ready' ||
      rawStatus === 'completed' ||
      rawStatus === 'cancelled' ||
      rawStatus === 'expired'
    ) ? rawStatus : 'pending';
    const rawMethod = String(row['payment_method'] ?? 'cash');
    const paymentMethod: PaymentMethod = rawMethod === 'transfer' || rawMethod === 'card' ? rawMethod : 'cash';

    return {
      id: String(row['id']),
      orderCode: String(row['order_code'] ?? ''),
      clientId: String(row['client_id'] ?? ''),
      ownerId: String(row['owner_id'] ?? ''),
      shopId: String(row['shop_id'] ?? ''),
      clientName: String(row['client_name'] ?? 'Cliente'),
      clientPhone: row['client_phone'] ? String(row['client_phone']) : undefined,
      shopName: String(row['shop_name'] ?? ''),
      items,
      totalDop: Math.max(0, Number(row['total_dop'] ?? 0)),
      status,
      stockReserved: Boolean(row['stock_reserved'] ?? false),
      paymentMethod,
      paymentReference: row['payment_reference'] ? String(row['payment_reference']) : undefined,
      paymentReceiptImage: row['payment_receipt_image'] ? String(row['payment_receipt_image']) : undefined,
      paymentVerified: Boolean(row['payment_verified'] ?? false),
      clientNote: row['client_note'] ? String(row['client_note']) : undefined,
      cancelReason: row['cancel_reason'] ? String(row['cancel_reason']) : undefined,
      expiresAt: String(row['expires_at'] ?? new Date().toISOString()),
      readyAt: row['ready_at'] ? String(row['ready_at']) : undefined,
      completedAt: row['completed_at'] ? String(row['completed_at']) : undefined,
      cancelledAt: row['cancelled_at'] ? String(row['cancelled_at']) : undefined,
      createdAt: String(row['created_at'] ?? new Date().toISOString()),
      updatedAt: row['updated_at'] ? String(row['updated_at']) : undefined,
    };
  }

  async fetchStorefrontSummaries(): Promise<StorefrontSummaryItem[] | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return null;
    const { data, error } = await client.rpc('get_storefront_summary');
    if (error || !Array.isArray(data)) return null;
    return (data as Record<string, unknown>[]).map((row) => ({
      shopId: String(row['shop_id'] ?? ''),
      ownerId: String(row['owner_id'] ?? ''),
      productCount: Math.max(0, Number(row['product_count'] ?? 0)),
    })).filter((item) => item.shopId && item.productCount > 0);
  }

  async fetchShopStorefrontCatalog(
    shopId: string,
    ownerId: string
  ): Promise<{ categories: ProductCategoryItem[]; products: ProductItem[] } | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(ownerId)) return null;
    const [catsRes, productsRes] = await Promise.all([
      client.from('product_categories').select('*').eq('owner_id', ownerId).order('sort_order', { ascending: true }),
      client.from('products').select('*').eq('owner_id', ownerId).eq('active', true).order('name', { ascending: true }),
    ]);
    if (catsRes.error || productsRes.error) return null;
    const categories: ProductCategoryItem[] = ((catsRes.data ?? []) as Record<string, unknown>[])
      .filter((pc) => !pc['shop_id'] || String(pc['shop_id']) === shopId)
      .map((pc) => ({
        id: String(pc['id']),
        ownerId: String(pc['owner_id']),
        shopId: pc['shop_id'] ? String(pc['shop_id']) : undefined,
        name: String(pc['name'] ?? ''),
        sortOrder: Number(pc['sort_order'] ?? 0),
      }));
    const products: ProductItem[] = ((productsRes.data ?? []) as Record<string, unknown>[])
      .filter((p) => !p['shop_id'] || String(p['shop_id']) === shopId)
      .map((p) => ({
        id: String(p['id']),
        ownerId: String(p['owner_id']),
        shopId: p['shop_id'] ? String(p['shop_id']) : undefined,
        categoryId: p['category_id'] ? String(p['category_id']) : '',
        name: String(p['name'] ?? ''),
        priceDop: Number(p['price_dop'] ?? 0),
        stockQty: Number(p['stock_qty'] ?? 0),
        lowStockThreshold: Number(p['low_stock_threshold'] ?? 3),
        imageUrl: p['image_url'] ? String(p['image_url']) : undefined,
        photos: Array.isArray(p['photos']) ? (p['photos'] as string[]) : [],
        active: Boolean(p['active'] ?? true),
      }));
    return { categories, products };
  }

  async fetchShopPublicReviews(shopId: string, limit = 20): Promise<PublicShopReview[] | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(shopId)) return null;
    const { data, error } = await client.rpc('get_shop_public_reviews', {
      p_shop_id: shopId,
      p_limit: limit,
    });
    if (error || !Array.isArray(data)) return null;
    return (data as Record<string, unknown>[]).map((row) => ({
      id: String(row['id']),
      barberId: String(row['barber_id'] ?? ''),
      barberName: String(row['barber_name'] ?? 'Especialista'),
      serviceName: String(row['service_name'] ?? ''),
      reviewerName: String(row['reviewer_name'] ?? 'Cliente'),
      rating: Number(row['rating'] ?? 5),
      reviewNote: row['review_note'] ? String(row['review_note']) : undefined,
      completedAt: String(row['completed_at'] ?? new Date().toISOString()),
    }));
  }

  async fetchShopBankAccountsForShop(shopId: string): Promise<BankAccountInfo[] | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(shopId)) return null;
    const { data, error } = await client
      .from('shop_bank_accounts')
      .select('*')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: true });
    if (error || !Array.isArray(data)) return null;
    return (data as Record<string, unknown>[]).map((row) => ({
      id: String(row['id']),
      bankName: String(row['bank_name'] ?? ''),
      accountType: row['account_type'] === 'Corriente' ? 'Corriente' : 'Ahorro',
      accountNumber: String(row['account_number'] ?? ''),
      holderName: String(row['holder_name'] ?? ''),
    }));
  }

  async fetchStoreOrders(userId: string, role: UserRole): Promise<StoreOrderItem[] | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(userId)) return null;
    const filterCol = role === 'client' ? 'client_id' : 'owner_id';
    const { data, error } = await client
      .from('store_orders')
      .select('*')
      .eq(filterCol, userId)
      .order('created_at', { ascending: false })
      .limit(120);
    if (error || !Array.isArray(data)) return null;
    return (data as Record<string, unknown>[]).map((row) => this.storeOrderFromRow(row));
  }

  async createStoreOrderRpc(input: {
    shopId: string;
    items: Array<{ productId: string; qty: number }>;
    paymentMethod: PaymentMethod;
    clientNote?: string;
  }): Promise<{ ok: boolean; order?: StoreOrderItem; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Sin conexión con el servidor.' };
    }
    const { data, error } = await client.rpc('create_store_order', {
      p_shop_id: input.shopId,
      p_items: input.items,
      p_payment_method: input.paymentMethod,
      p_client_note: input.clientNote ?? '',
    });
    if (error || !data) {
      return { ok: false, error: error?.message || 'No se pudo crear el pedido.' };
    }
    return { ok: true, order: this.storeOrderFromRow(data as Record<string, unknown>) };
  }

  async updateStoreOrderPaymentProofRpc(input: {
    orderId: string;
    paymentMethod: PaymentMethod;
    paymentReference?: string;
    paymentReceiptImage?: string;
  }): Promise<{ ok: boolean; order?: StoreOrderItem; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Sin conexión con el servidor.' };
    }
    const { data, error } = await client.rpc('update_store_order_payment_proof', {
      p_order_id: input.orderId,
      p_payment_method: input.paymentMethod,
      p_payment_reference: input.paymentReference ?? null,
      p_payment_receipt_image: input.paymentReceiptImage ?? null,
    });
    if (error || !data) {
      return { ok: false, error: error?.message || 'No se pudo guardar el comprobante.' };
    }
    return { ok: true, order: this.storeOrderFromRow(data as Record<string, unknown>) };
  }

  async transitionStoreOrderStatusRpc(input: {
    orderId: string;
    nextStatus: Exclude<StoreOrderStatus, 'expired'>;
    paymentMethod?: PaymentMethod;
    paymentReference?: string;
    paymentVerified?: boolean;
    cancelReason?: string;
  }): Promise<{ ok: boolean; order?: StoreOrderItem; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Sin conexión con el servidor.' };
    }
    const { data, error } = await client.rpc('transition_store_order_status', {
      p_order_id: input.orderId,
      p_next_status: input.nextStatus,
      p_payment_method: input.paymentMethod ?? null,
      p_payment_reference: input.paymentReference ?? null,
      p_payment_verified: input.paymentVerified ?? null,
      p_cancel_reason: input.cancelReason ?? null,
    });
    if (error || !data) {
      return { ok: false, error: error?.message || 'No se pudo actualizar el pedido.' };
    }
    return { ok: true, order: this.storeOrderFromRow(data as Record<string, unknown>) };
  }

  async reserveAppointmentProductsRpc(
    appointmentId: string,
    items: Array<{ productId: string; qty: number }>
  ): Promise<{ ok: boolean; row?: Record<string, unknown>; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Sin conexión con el servidor.' };
    }
    const { data, error } = await client.rpc('reserve_appointment_products', {
      p_appointment_id: appointmentId,
      p_items: items,
    });
    if (error || !data) {
      return { ok: false, error: error?.message || 'No se pudieron reservar los productos.' };
    }
    return { ok: true, row: data as Record<string, unknown> };
  }

  async rescheduleAppointmentRpc(
    appointmentId: string,
    newScheduledAt: string
  ): Promise<{ ok: boolean; row?: Record<string, unknown>; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Sin conexión con el servidor.' };
    }
    const { data, error } = await client.rpc('reschedule_appointment', {
      p_appointment_id: appointmentId,
      p_new_scheduled_at: newScheduledAt,
    });
    if (error || !data) {
      return { ok: false, error: error?.message || 'No se pudo reprogramar la cita.' };
    }
    return { ok: true, row: data as Record<string, unknown> };
  }

  async submitAppointmentDepositProofRpc(input: {
    appointmentId: string;
    receiptPath?: string;
    paymentReference?: string;
  }): Promise<{ ok: boolean; row?: Record<string, unknown>; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Sin conexión con el servidor.' };
    }
    const { data, error } = await client.rpc('submit_appointment_deposit_proof', {
      p_appointment_id: input.appointmentId,
      p_receipt_path: input.receiptPath ?? null,
      p_payment_reference: input.paymentReference ?? null,
    });
    if (error || !data) {
      return { ok: false, error: error?.message || 'No se pudo guardar el comprobante de depósito.' };
    }
    return { ok: true, row: data as Record<string, unknown> };
  }

  async verifyAppointmentDepositRpc(
    appointmentId: string,
    verified: boolean,
    expectedReceipt?: string | null,
    expectedVersion?: string | null
  ): Promise<{ ok: boolean; row?: Record<string, unknown>; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Sin conexión con el servidor.' };
    }
    const { data, error } = await client.rpc('verify_appointment_deposit', {
      p_appointment_id: appointmentId,
      p_verified: verified,
      p_expected_receipt: expectedReceipt ?? null,
      p_expected_version: expectedVersion ?? null,
    });
    if (error || !data) {
      return { ok: false, error: error?.message || 'No se pudo verificar el depósito.' };
    }
    return { ok: true, row: data as Record<string, unknown> };
  }

  async fetchClientFavorites(clientId: string): Promise<ClientFavoriteItem[] | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(clientId)) return null;
    const { data, error } = await client
      .from('client_favorites')
      .select('*')
      .eq('client_id', clientId)
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: false });
    if (error || !Array.isArray(data)) return null;
    return (data as Record<string, unknown>[]).map((row) => ({
      id: String(row['id']),
      clientId: String(row['client_id']),
      barberId: String(row['barber_id']),
      shopId: row['shop_id'] ? String(row['shop_id']) : undefined,
      isPrimary: Boolean(row['is_primary'] ?? false),
      createdAt: String(row['created_at'] ?? new Date().toISOString()),
    }));
  }

  async upsertClientFavorite(item: Omit<ClientFavoriteItem, 'id' | 'createdAt'>): Promise<ClientFavoriteItem | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(item.clientId) || !isUuid(item.barberId)) return null;
    const { data, error } = await client
      .from('client_favorites')
      .upsert(
        {
          client_id: item.clientId,
          barber_id: item.barberId,
          shop_id: isUuid(item.shopId) ? item.shopId : null,
          is_primary: item.isPrimary,
        },
        { onConflict: 'client_id,barber_id' }
      )
      .select('*')
      .single();
    if (error || !data) return null;
    const row = data as Record<string, unknown>;
    return {
      id: String(row['id']),
      clientId: String(row['client_id']),
      barberId: String(row['barber_id']),
      shopId: row['shop_id'] ? String(row['shop_id']) : undefined,
      isPrimary: Boolean(row['is_primary'] ?? false),
      createdAt: String(row['created_at'] ?? new Date().toISOString()),
    };
  }

  async deleteClientFavorite(clientId: string, barberId: string): Promise<boolean> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(clientId) || !isUuid(barberId)) return false;
    const { error } = await client
      .from('client_favorites')
      .delete()
      .eq('client_id', clientId)
      .eq('barber_id', barberId);
    return !error;
  }

  async fetchShopPortfolio(shopId: string): Promise<PortfolioPhotoItem[] | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(shopId)) return null;
    const { data, error } = await client
      .from('barber_portfolio_photos')
      .select('*')
      .eq('shop_id', shopId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });
    if (error || !Array.isArray(data)) return null;
    return (data as Record<string, unknown>[]).map((row) => ({
      id: String(row['id']),
      barberId: String(row['barber_id']),
      ownerId: String(row['owner_id']),
      shopId: row['shop_id'] ? String(row['shop_id']) : undefined,
      imageUrl: String(row['image_url'] ?? ''),
      caption: row['caption'] ? String(row['caption']) : undefined,
      category: row['category'] ? String(row['category']) : 'Trabajo',
      sortOrder: Number(row['sort_order'] ?? 0),
      createdAt: String(row['created_at'] ?? new Date().toISOString()),
    }));
  }

  async insertPortfolioPhoto(photo: Omit<PortfolioPhotoItem, 'id' | 'createdAt'>): Promise<{ ok: boolean; item?: PortfolioPhotoItem; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return { ok: false, error: 'Sin conexión.' };
    const { data, error } = await client
      .from('barber_portfolio_photos')
      .insert({
        barber_id: photo.barberId,
        owner_id: photo.ownerId,
        shop_id: isUuid(photo.shopId) ? photo.shopId : null,
        image_url: photo.imageUrl,
        caption: photo.caption ?? '',
        category: photo.category ?? 'Trabajo',
        sort_order: photo.sortOrder,
      })
      .select('*')
      .single();
    if (error || !data) return { ok: false, error: error?.message || 'No se pudo subir la foto al portafolio.' };
    const row = data as Record<string, unknown>;
    return {
      ok: true,
      item: {
        id: String(row['id']),
        barberId: String(row['barber_id']),
        ownerId: String(row['owner_id']),
        shopId: row['shop_id'] ? String(row['shop_id']) : undefined,
        imageUrl: String(row['image_url'] ?? ''),
        caption: row['caption'] ? String(row['caption']) : undefined,
        category: row['category'] ? String(row['category']) : 'Trabajo',
        sortOrder: Number(row['sort_order'] ?? 0),
        createdAt: String(row['created_at'] ?? new Date().toISOString()),
      },
    };
  }

  async deletePortfolioPhoto(photoId: string): Promise<boolean> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(photoId)) return false;
    const { error } = await client.from('barber_portfolio_photos').delete().eq('id', photoId);
    return !error;
  }

  async createStaffInvitationRpc(
    barberId: string,
    inviteEmail?: string
  ): Promise<{ ok: boolean; invite?: StaffInvitationResult; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return { ok: false, error: 'Sin conexión.' };
    const { data, error } = await client.rpc('create_staff_invitation', {
      p_barber_id: barberId,
      p_invite_email: inviteEmail?.trim() || null,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row) return { ok: false, error: error?.message || 'No se pudo generar la invitación.' };
    const rec = row as Record<string, unknown>;
    return {
      ok: true,
      invite: {
        invitationId: String(rec['invitation_id'] ?? ''),
        inviteCode: String(rec['invite_code'] ?? ''),
        expiresAt: String(rec['expires_at'] ?? ''),
      },
    };
  }

  async acceptStaffInvitationRpc(code: string): Promise<{ ok: boolean; barberId?: string; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return { ok: false, error: 'Sin conexión.' };
    const { data, error } = await client.rpc('accept_staff_invitation', { p_code: code });
    if (error || !data) return { ok: false, error: error?.message || 'Código inválido o vencido.' };
    const row = data as Record<string, unknown>;
    return { ok: true, barberId: row['id'] ? String(row['id']) : undefined };
  }

  async unlinkStaffMemberRpc(barberId: string): Promise<{ ok: boolean; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return { ok: false, error: 'Sin conexión.' };
    const { error } = await client.rpc('unlink_staff_member', { p_barber_id: barberId });
    if (error) return { ok: false, error: error.message || 'No se pudo desvincular.' };
    return { ok: true };
  }

  async fetchUserNotifications(userId: string, limit = 60): Promise<UserNotificationItem[] | null> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(userId)) return null;
    const { data, error } = await client
      .from('user_notifications')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(data)) return null;
    return (data as Record<string, unknown>[]).map((row) => ({
      id: String(row['id']),
      userId: String(row['user_id']),
      kind: String(row['kind'] ?? 'info'),
      title: String(row['title'] ?? 'Aviso'),
      body: String(row['body'] ?? ''),
      targetRoute: String(row['target_route'] ?? '/client/home'),
      appointmentId: row['appointment_id'] ? String(row['appointment_id']) : undefined,
      storeOrderId: row['store_order_id'] ? String(row['store_order_id']) : undefined,
      readAt: row['read_at'] ? String(row['read_at']) : null,
      createdAt: String(row['created_at'] ?? new Date().toISOString()),
    }));
  }

  async markNotificationsReadRpc(ids?: string[]): Promise<boolean> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return false;
    const { error } = await client.rpc('mark_notifications_read', {
      p_ids: ids?.length ? ids : null,
    });
    return !error;
  }

  async deleteOwnAccountEdge(): Promise<{ ok: boolean; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Sin conexión con el servidor.' };
    }
    const { data, error } = await client.functions.invoke('delete-account', {
      body: { confirmation: 'ELIMINAR' },
    });
    if (error) {
      return { ok: false, error: error.message || 'No se pudo eliminar la cuenta.' };
    }
    const rec = data as { ok?: boolean; error?: string } | null;
    if (rec?.error) return { ok: false, error: rec.error };
    return { ok: true };
  }
}
