// Ponte Jevi - Audited Super-Admin Operations Gateway
// Deploy: supabase functions deploy admin-api --no-verify-jwt
// Note: JWT verification + app_metadata.is_super_admin check is enforced inside
// verifySuperAdminRequest() against Supabase Auth on every request.

import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.121.0';
import { sendOptionalOpsAlert } from '../_shared/admin-alerts.ts';
import { validateAuditReason, writeAdminAuditLog } from '../_shared/admin-audit.ts';
import {
  VerifiedAdminActor,
  buildCorsHeaders,
  createServiceClient,
  jsonResponse,
  verifySuperAdminRequest,
} from '../_shared/admin-auth.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUuid(value: unknown, missingError = 'missing_user_id'): string {
  const id = String(value ?? '').trim();
  if (!id) throw new Error(missingError);
  if (!UUID_RE.test(id)) throw new Error('invalid_user_id');
  return id;
}

const VALID_BUCKETS = new Set([
  'shop-images',
  'cut-images',
  'reference-images',
  'payment-receipts',
  'subscription-receipts',
]);

const VALID_PLAN_TIERS = new Set([
  'barber_free',
  'barber_pro',
  'barber_store',
  'shop_essential',
  'shop_pro',
  'shop_multi',
]);

const VALID_ACCOUNT_STATUSES = new Set(['active', 'suspended', 'banned']);
const VALID_TICKET_STATUSES = new Set(['open', 'in_progress', 'resolved', 'closed']);
const VALID_TICKET_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);
const VALID_LEAD_STATUSES = new Set([
  'new',
  'contacted',
  'demo_scheduled',
  'active_founder',
  'waitlist',
  'dismissed',
]);

interface AdminRequestBody {
  action?: string;
  payload?: Record<string, unknown>;
  reason?: string;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function requireReason(reason: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const valid = validateAuditReason(reason);
  if (!valid) {
    return {
      ok: false,
      error: 'Debes indicar un motivo de auditoría (mínimo 3 caracteres).',
    };
  }
  return { ok: true, value: valid };
}

async function handleOverview(admin: SupabaseClient): Promise<Record<string, unknown>> {
  const nowIso = new Date().toISOString();
  const last24hIso = new Date(Date.now() - 86_400_000).toISOString();
  const next7dIso = new Date(Date.now() + 7 * 86_400_000).toISOString();

  const [
    profilesRes,
    subsRes,
    pendingPayRes,
    errors24hRes,
    unresolvedErrorsRes,
    openTicketsRes,
    newLeadsRes,
    auditRes,
    configRes,
  ] = await Promise.all([
    admin.from('profiles').select('id, role, account_status'),
    admin.from('subscriptions').select('status, plan_tier, current_period_end, trial_ends_at'),
    admin
      .from('subscription_payments')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending_review'),
    admin
      .from('app_error_logs')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', last24hIso),
    admin
      .from('app_error_logs')
      .select('id', { count: 'exact', head: true })
      .is('resolved_at', null),
    admin
      .from('support_tickets')
      .select('id', { count: 'exact', head: true })
      .in('status', ['open', 'in_progress']),
    admin
      .from('marketing_leads')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'new'),
    admin
      .from('admin_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(15),
    admin.from('app_config').select('*').eq('id', 1).maybeSingle(),
  ]);

  const profiles = (profilesRes.data ?? []) as Array<{
    id: string;
    role: string;
    account_status: string;
  }>;
  const subs = (subsRes.data ?? []) as Array<{
    status: string;
    plan_tier: string;
    current_period_end: string | null;
    trial_ends_at: string | null;
  }>;

  const usersByRole = { client: 0, barber: 0, shop_owner: 0 };
  let suspendedUsers = 0;
  for (const p of profiles) {
    if (p.role === 'client') usersByRole.client += 1;
    else if (p.role === 'barber') usersByRole.barber += 1;
    else if (p.role === 'shop_owner') usersByRole.shop_owner += 1;
    if (p.account_status !== 'active') suspendedUsers += 1;
  }

  const subsByStatus = { trialing: 0, active: 0, grace_period: 0, expired: 0, canceled: 0 };
  let expiringWithin7Days = 0;
  for (const s of subs) {
    if (s.status in subsByStatus) {
      subsByStatus[s.status as keyof typeof subsByStatus] += 1;
    }
    const endIso = s.status === 'trialing' ? s.trial_ends_at : s.current_period_end;
    if (
      (s.status === 'active' || s.status === 'trialing') &&
      endIso &&
      endIso >= nowIso &&
      endIso <= next7dIso
    ) {
      expiringWithin7Days += 1;
    }
  }

  return {
    totalUsers: profiles.length,
    usersByRole,
    suspendedUsers,
    subscriptionsByStatus: subsByStatus,
    pendingPaymentsCount: pendingPayRes.count ?? 0,
    expiringWithin7Days,
    errorsLast24h: errors24hRes.count ?? 0,
    unresolvedErrorsCount: unresolvedErrorsRes.count ?? 0,
    openTicketsCount: openTicketsRes.count ?? 0,
    newLeadsCount: newLeadsRes.count ?? 0,
    maintenanceMode: Boolean((configRes.data as Record<string, unknown> | null)?.['maintenance_mode']),
    recentAuditLogs: auditRes.data ?? [],
  };
}

async function handleUsersList(
  admin: SupabaseClient,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const search = String(payload['search'] ?? '').trim().toLowerCase();
  const roleFilter = String(payload['role'] ?? 'all');
  const statusFilter = String(payload['accountStatus'] ?? 'all');
  const planFilter = String(payload['planTier'] ?? 'all');
  const limit = clampInt(payload['limit'], 50, 1, 200);
  const offset = clampInt(payload['offset'], 0, 0, 10_000);

  let query = admin
    .from('profiles')
    .select(
      'id, email, full_name, phone, role, plan_tier, account_status, status_reason, suspended_at, last_seen_at, last_app_version, last_platform, created_at',
      { count: 'exact' }
    )
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (roleFilter !== 'all') {
    query = query.eq('role', roleFilter);
  }
  if (statusFilter !== 'all') {
    query = query.eq('account_status', statusFilter);
  }
  if (planFilter !== 'all') {
    query = query.eq('plan_tier', planFilter);
  }
  if (search) {
    const safe = search.replace(/[,%()]/g, '');
    query = query.or(`email.ilike.%${safe}%,full_name.ilike.%${safe}%,phone.ilike.%${safe}%`);
  }

  const { data: profiles, count, error } = await query;
  if (error) throw new Error(error.message);

  const ids = (profiles ?? []).map((p) => String(p.id));
  const subMap = new Map<string, Record<string, unknown>>();
  if (ids.length > 0) {
    const { data: subs } = await admin
      .from('subscriptions')
      .select('user_id, status, provider, billing_cycle, current_period_end, trial_ends_at, locked_discount_pct')
      .in('user_id', ids);
    for (const s of (subs ?? []) as Array<Record<string, unknown>>) {
      subMap.set(String(s['user_id']), s);
    }
  }

  const users = (profiles ?? []).map((p) => {
    const sub = subMap.get(String(p.id));
    return {
      ...p,
      subscription_status: sub?.['status'] ?? null,
      subscription_provider: sub?.['provider'] ?? null,
      subscription_period_end: sub?.['current_period_end'] ?? sub?.['trial_ends_at'] ?? null,
      locked_discount_pct: sub?.['locked_discount_pct'] ?? 0,
    };
  });

  return {
    users,
    total: count ?? users.length,
    limit,
    offset,
  };
}

async function handleUserInspect(
  admin: SupabaseClient,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const targetUserId = requireUuid(payload['userId']);

  const [
    authRes,
    profileRes,
    subRes,
    paymentsRes,
    subEventsRes,
    shopsRes,
    barbersRes,
    servicesCountRes,
    clientsCountRes,
    apptsRes,
    errorsRes,
    ticketsRes,
  ] = await Promise.all([
    admin.auth.admin.getUserById(targetUserId),
    admin.from('profiles').select('*').eq('id', targetUserId).maybeSingle(),
    admin.from('subscriptions').select('*').eq('user_id', targetUserId).maybeSingle(),
    admin
      .from('subscription_payments')
      .select('*')
      .eq('user_id', targetUserId)
      .order('created_at', { ascending: false })
      .limit(20),
    admin
      .from('subscription_events')
      .select('*')
      .eq('user_id', targetUserId)
      .order('created_at', { ascending: false })
      .limit(25),
    admin.from('shops').select('*').eq('owner_id', targetUserId).order('created_at', { ascending: true }),
    admin.from('barbers').select('*').eq('owner_id', targetUserId).order('created_at', { ascending: true }),
    admin.from('services').select('id', { count: 'exact', head: true }).eq('owner_id', targetUserId),
    admin.from('shop_clients').select('id', { count: 'exact', head: true }).eq('owner_id', targetUserId),
    admin
      .from('appointments')
      .select('id, client_name, service_name, price_dop, status, scheduled_at, chair_code, is_walk_in')
      .eq('client_id', targetUserId)
      .order('scheduled_at', { ascending: false })
      .limit(25),
    admin
      .from('app_error_logs')
      .select('*')
      .eq('user_id', targetUserId)
      .order('created_at', { ascending: false })
      .limit(30),
    admin
      .from('support_tickets')
      .select('*')
      .eq('user_id', targetUserId)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  // Also include appointments for barbers owned by this user
  const ownedBarberIds = ((barbersRes.data ?? []) as Array<{ id: string }>).map((b) => b.id);
  let barberAppointments: unknown[] = [];
  if (ownedBarberIds.length > 0) {
    const { data: bAppts } = await admin
      .from('appointments')
      .select('id, client_name, service_name, price_dop, status, scheduled_at, chair_code, is_walk_in')
      .in('barber_id', ownedBarberIds)
      .order('scheduled_at', { ascending: false })
      .limit(25);
    barberAppointments = bAppts ?? [];
  }

  // Storage summary across all 5 buckets for this owner prefix
  const storageSummary: Array<{ bucket: string; count: number }> = [];
  for (const bucket of VALID_BUCKETS) {
    const { data: objs } = await admin.storage.from(bucket).list(targetUserId, { limit: 100 });
    storageSummary.push({ bucket, count: (objs ?? []).filter((o) => Boolean(o.id)).length });
  }

  const authUser = authRes.data?.user;
  return {
    auth: authUser
      ? {
          id: authUser.id,
          email: authUser.email,
          emailConfirmedAt: authUser.email_confirmed_at,
          lastSignInAt: authUser.last_sign_in_at,
          createdAt: authUser.created_at,
          bannedUntil: authUser.banned_until ?? null,
          providers: authUser.app_metadata?.['providers'] ?? [],
          isSuperAdmin: Boolean(authUser.app_metadata?.['is_super_admin'] === true),
        }
      : null,
    profile: profileRes.data ?? null,
    subscription: subRes.data ?? null,
    subscriptionPayments: paymentsRes.data ?? [],
    subscriptionEvents: subEventsRes.data ?? [],
    shops: shopsRes.data ?? [],
    barbers: barbersRes.data ?? [],
    servicesCount: servicesCountRes.count ?? 0,
    shopClientsCount: clientsCountRes.count ?? 0,
    appointments: barberAppointments.length > 0 ? barberAppointments : (apptsRes.data ?? []),
    errors: errorsRes.data ?? [],
    tickets: ticketsRes.data ?? [],
    storageSummary,
  };
}

async function handleUserSetStatus(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  payload: Record<string, unknown>,
  reason: string
): Promise<Record<string, unknown>> {
  const targetUserId = requireUuid(payload['userId']);
  const nextStatus = String(payload['accountStatus'] ?? '').trim();
  if (!VALID_ACCOUNT_STATUSES.has(nextStatus)) throw new Error('invalid_account_status');
  if (targetUserId === actor.id && nextStatus !== 'active') {
    throw new Error('cannot_suspend_self');
  }

  const nowIso = new Date().toISOString();
  const { data: existing } = await admin
    .from('profiles')
    .select('account_status, email')
    .eq('id', targetUserId)
    .maybeSingle();

  const { error: profErr } = await admin
    .from('profiles')
    .update({
      account_status: nextStatus,
      status_reason: nextStatus === 'active' ? null : reason,
      suspended_at: nextStatus === 'active' ? null : nowIso,
    })
    .eq('id', targetUserId);
  if (profErr) throw new Error(profErr.message);

  // Sync Supabase Auth ban duration & revoke sessions on suspend/ban
  const banDuration = nextStatus === 'active' ? 'none' : '876000h';
  const { error: authErr } = await admin.auth.admin.updateUserById(targetUserId, {
    ban_duration: banDuration,
  });
  if (authErr) throw new Error(authErr.message);

  let revoked: Record<string, unknown> | null = null;
  if (nextStatus !== 'active') {
    const { data: revData, error: revErr } = await admin.rpc('admin_revoke_user_sessions', {
      p_user_id: targetUserId,
    });
    if (revErr) throw new Error(`session_revoke_failed: ${revErr.message}`);
    revoked = (revData as Record<string, unknown>) ?? null;
  }

  await writeAdminAuditLog(admin, {
    actor,
    action: 'users.setStatus',
    targetType: 'profile',
    targetId: targetUserId,
    targetUserId,
    reason,
    metadata: {
      previousStatus: existing?.account_status ?? 'unknown',
      nextStatus,
      targetEmail: existing?.email ?? null,
      revoked,
    },
  });

  if (nextStatus !== 'active') {
    await sendOptionalOpsAlert({
      severity: 'warn',
      title: `Cuenta ${nextStatus === 'banned' ? 'baneada' : 'suspendida'}`,
      message: `${existing?.email ?? targetUserId} por ${actor.email}. Motivo: ${reason}`,
      metadata: { targetUserId, nextStatus },
    });
  }

  return { ok: true, accountStatus: nextStatus };
}

async function handleForceSignOut(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  payload: Record<string, unknown>,
  reason: string
): Promise<Record<string, unknown>> {
  const targetUserId = requireUuid(payload['userId']);

  const { data: revoked, error } = await admin.rpc('admin_revoke_user_sessions', {
    p_user_id: targetUserId,
  });
  if (error) throw new Error(`session_revoke_failed: ${error.message}`);

  await writeAdminAuditLog(admin, {
    actor,
    action: 'users.forceSignOut',
    targetType: 'auth.user',
    targetId: targetUserId,
    targetUserId,
    reason,
    metadata: (revoked as Record<string, unknown>) ?? {},
  });

  return { ok: true, revoked };
}

async function handleSendPasswordReset(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  payload: Record<string, unknown>,
  reason: string
): Promise<Record<string, unknown>> {
  const targetUserId = requireUuid(payload['userId'], 'missing_user_id_or_email');
  const email = String(payload['email'] ?? '').trim().toLowerCase();
  if (!email) throw new Error('missing_user_id_or_email');

  const redirectTo =
    Deno.env.get('PASSWORD_RESET_REDIRECT_URL')?.trim() || 'https://pontejevi.app/auth/recovery';
  const { error } = await admin.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw new Error(error.message);

  await writeAdminAuditLog(admin, {
    actor,
    action: 'users.sendPasswordReset',
    targetType: 'auth.user',
    targetId: targetUserId,
    targetUserId,
    reason,
    metadata: { email, redirectTo },
  });

  return { ok: true, email };
}

async function handleGrantCompSubscription(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  payload: Record<string, unknown>,
  reason: string
): Promise<Record<string, unknown>> {
  const targetUserId = requireUuid(payload['userId']);
  const planTier = String(payload['planTier'] ?? '').trim();
  const billingCycle = payload['billingCycle'] === 'annual' ? 'annual' : 'monthly';
  const days = clampInt(payload['days'], 30, 1, 3650);
  const lockedDiscountPct = clampInt(payload['lockedDiscountPct'], 50, 0, 90);

  if (!VALID_PLAN_TIERS.has(planTier)) throw new Error('invalid_plan_tier');

  const now = new Date();
  const nowMs = now.getTime();
  const { data: existingSub } = await admin
    .from('subscriptions')
    .select('current_period_end, status')
    .eq('user_id', targetUserId)
    .maybeSingle();

  const existingEndMs = existingSub?.current_period_end
    ? Date.parse(String(existingSub.current_period_end))
    : NaN;
  const baseMs =
    Number.isFinite(existingEndMs) && existingEndMs > nowMs ? existingEndMs : nowMs;
  const end = new Date(baseMs + days * 86_400_000);
  const nowIso = now.toISOString();
  const endIso = end.toISOString();

  const { data: sub, error: subErr } = await admin
    .from('subscriptions')
    .upsert(
      {
        user_id: targetUserId,
        plan_tier: planTier,
        billing_cycle: billingCycle,
        status: 'active',
        provider: 'admin_comp',
        price_usd_cents: 0,
        locked_discount_pct: lockedDiscountPct,
        promo_locked_at: lockedDiscountPct > 0 ? nowIso : null,
        promo_lost_at: null,
        current_period_start: nowIso,
        current_period_end: endIso,
        grace_ends_at: null,
        updated_by: actor.id,
        updated_at: nowIso,
      },
      { onConflict: 'user_id' }
    )
    .select('*')
    .single();
  if (subErr) throw new Error(subErr.message);

  const { error: profErr } = await admin
    .from('profiles')
    .update({ plan_tier: planTier })
    .eq('id', targetUserId);
  if (profErr) throw new Error(profErr.message);

  await admin.from('barbers').update({ plan_tier: planTier }).eq('owner_id', targetUserId);

  await admin.from('subscription_events').insert({
    user_id: targetUserId,
    subscription_id: sub.id,
    actor_id: actor.id,
    event_type: 'admin_comp_granted',
    metadata: {
      plan_tier: planTier,
      billing_cycle: billingCycle,
      days,
      locked_discount_pct: lockedDiscountPct,
      note: reason,
    },
  });

  await writeAdminAuditLog(admin, {
    actor,
    action: 'subscriptions.grantComp',
    targetType: 'subscription',
    targetId: String(sub.id),
    targetUserId,
    reason,
    metadata: { planTier, billingCycle, days, lockedDiscountPct, currentPeriodEnd: endIso },
  });

  return { ok: true, subscription: sub };
}

async function handleConfigUpdate(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  payload: Record<string, unknown>,
  reason: string
): Promise<Record<string, unknown>> {
  const { data: previous } = await admin.from('app_config').select('*').eq('id', 1).maybeSingle();

  const patch: Record<string, unknown> = {
    maintenance_mode: Boolean(payload['maintenance_mode']),
    maintenance_message: String(payload['maintenance_message'] ?? '').trim().slice(0, 400) ||
      'Estamos realizando mejoras en Ponte Jevi. Volvemos pronto.',
    min_android_version_code: clampInt(payload['min_android_version_code'], 1, 1, 999_999),
    recommended_android_version_code: clampInt(
      payload['recommended_android_version_code'],
      1,
      1,
      999_999
    ),
    android_update_url:
      String(payload['android_update_url'] ?? 'https://pontejevi.com').trim().slice(0, 300),
    global_banner_enabled: Boolean(payload['global_banner_enabled']),
    global_banner_text: String(payload['global_banner_text'] ?? '').trim().slice(0, 280),
    global_banner_tone: ['info', 'warning', 'success'].includes(
      String(payload['global_banner_tone'])
    )
      ? String(payload['global_banner_tone'])
      : 'info',
    feature_flags:
      payload['feature_flags'] && typeof payload['feature_flags'] === 'object'
        ? payload['feature_flags']
        : {},
    updated_by: actor.id,
  };

  if (payload['require_admin_mfa'] !== undefined) {
    const nextRequireMfa = Boolean(payload['require_admin_mfa']);
    if (nextRequireMfa && actor.aal !== 'aal2') {
      throw new Error('mfa_aal2_required_to_enable');
    }
    patch['require_admin_mfa'] = nextRequireMfa;
  }

  const { data: updated, error } = await admin
    .from('app_config')
    .update(patch)
    .eq('id', 1)
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  await writeAdminAuditLog(admin, {
    actor,
    action: 'config.update',
    targetType: 'app_config',
    targetId: '1',
    reason,
    metadata: {
      before: previous ?? {},
      after: updated,
    },
  });

  if (patch['maintenance_mode'] !== previous?.maintenance_mode) {
    await sendOptionalOpsAlert({
      severity: patch['maintenance_mode'] ? 'critical' : 'info',
      title: patch['maintenance_mode']
        ? 'Modo Mantenimiento ACTIVADO'
        : 'Modo Mantenimiento DESACTIVADO',
      message: `Cambio aplicado por ${actor.email}. Motivo: ${reason}`,
    });
  }

  return { ok: true, config: updated };
}

async function handleErrorsList(
  admin: SupabaseClient,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const severity = String(payload['severity'] ?? 'all');
  const source = String(payload['source'] ?? 'all');
  const platform = String(payload['platform'] ?? 'all');
  const unresolvedOnly = Boolean(payload['unresolvedOnly'] ?? true);
  const limit = clampInt(payload['limit'], 80, 1, 250);

  let query = admin
    .from('app_error_logs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (severity !== 'all') query = query.eq('severity', severity);
  if (source !== 'all') query = query.eq('source', source);
  if (platform !== 'all') query = query.eq('platform', platform);
  if (unresolvedOnly) query = query.is('resolved_at', null);

  const { data, count, error } = await query;
  if (error) throw new Error(error.message);

  return {
    errors: data ?? [],
    total: count ?? (data ?? []).length,
  };
}

async function handleErrorsResolve(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  payload: Record<string, unknown>,
  reason: string
): Promise<Record<string, unknown>> {
  const errorId = typeof payload['id'] === 'string' ? payload['id'].trim() : '';
  const fingerprint = typeof payload['fingerprint'] === 'string' ? payload['fingerprint'].trim() : '';
  if (!errorId && !fingerprint) throw new Error('missing_error_id_or_fingerprint');

  const nowIso = new Date().toISOString();
  let query = admin
    .from('app_error_logs')
    .update({ resolved_at: nowIso, resolved_by: actor.id })
    .is('resolved_at', null);

  if (errorId) {
    query = query.eq('id', errorId);
  } else {
    query = query.eq('fingerprint', fingerprint);
  }

  const { data, error } = await query.select('id');
  if (error) throw new Error(error.message);

  await writeAdminAuditLog(admin, {
    actor,
    action: 'errors.resolve',
    targetType: 'app_error_logs',
    targetId: errorId || fingerprint,
    reason,
    metadata: { resolvedCount: (data ?? []).length, fingerprint: fingerprint || null },
  });

  return { ok: true, resolvedCount: (data ?? []).length };
}

async function handleTicketsList(
  admin: SupabaseClient,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const status = String(payload['status'] ?? 'all');
  const priority = String(payload['priority'] ?? 'all');
  const limit = clampInt(payload['limit'], 80, 1, 200);

  let query = admin
    .from('support_tickets')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (status !== 'all') query = query.eq('status', status);
  if (priority !== 'all') query = query.eq('priority', priority);

  const { data: rows, count, error } = await query;
  if (error) throw new Error(error.message);

  const userIds = Array.from(new Set((rows ?? []).map((r) => String(r.user_id))));
  const profileMap = new Map<
    string,
    { full_name: string; email: string; phone: string | null; role: string }
  >();
  if (userIds.length > 0) {
    const { data: profiles } = await admin
      .from('profiles')
      .select('id, full_name, email, phone, role')
      .in('id', userIds);
    for (const p of profiles ?? []) {
      profileMap.set(String(p.id), {
        full_name: String(p.full_name ?? ''),
        email: String(p.email ?? ''),
        phone: p.phone ? String(p.phone) : null,
        role: String(p.role ?? ''),
      });
    }
  }

  const tickets = (rows ?? []).map((t) => {
    const owner = profileMap.get(String(t.user_id));
    return {
      ...t,
      user_name: owner?.full_name ?? 'Usuario',
      user_email: owner?.email ?? '',
      user_phone: owner?.phone ?? null,
      user_role: owner?.role ?? 'client',
    };
  });

  return { tickets, total: count ?? tickets.length };
}

async function handleTicketsUpdate(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  payload: Record<string, unknown>,
  reason: string
): Promise<Record<string, unknown>> {
  const id = String(payload['id'] ?? '').trim();
  const status = String(payload['status'] ?? '').trim();
  const priority = String(payload['priority'] ?? 'normal').trim();
  const adminNotes = String(payload['admin_notes'] ?? '').trim().slice(0, 2000);
  const publicReply = String(payload['public_reply'] ?? '').trim().slice(0, 2000);

  if (!id) throw new Error('missing_ticket_id');
  if (!VALID_TICKET_STATUSES.has(status)) throw new Error('invalid_ticket_status');
  if (!VALID_TICKET_PRIORITIES.has(priority)) throw new Error('invalid_ticket_priority');

  const nowIso = new Date().toISOString();
  const isResolved = status === 'resolved' || status === 'closed';
  const { data: updated, error } = await admin
    .from('support_tickets')
    .update({
      status,
      priority,
      admin_notes: adminNotes,
      public_reply: publicReply,
      replied_at: publicReply ? nowIso : null,
      resolved_at: isResolved ? nowIso : null,
      resolved_by: isResolved ? actor.id : null,
    })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  await writeAdminAuditLog(admin, {
    actor,
    action: 'tickets.update',
    targetType: 'support_ticket',
    targetId: id,
    targetUserId: String(updated.user_id ?? ''),
    reason,
    metadata: {
      ticketCode: updated.ticket_code,
      status,
      priority,
      hasPublicReply: Boolean(publicReply),
    },
  });

  return { ok: true, ticket: updated };
}

async function handleStorageList(
  admin: SupabaseClient,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const bucket = String(payload['bucket'] ?? 'shop-images').trim();
  const ownerPrefix = String(payload['ownerPrefix'] ?? '').trim();
  const limit = clampInt(payload['limit'], 80, 1, 200);

  if (!VALID_BUCKETS.has(bucket)) throw new Error('invalid_bucket');

  const objects: Array<Record<string, unknown>> = [];

  if (ownerPrefix) {
    const { data, error } = await admin.storage.from(bucket).list(ownerPrefix, {
      limit,
      sortBy: { column: 'created_at', order: 'desc' },
    });
    if (error) throw new Error(error.message);
    for (const obj of data ?? []) {
      if (!obj.id) continue;
      objects.push({
        bucket,
        path: `${ownerPrefix}/${obj.name}`,
        name: obj.name,
        ownerId: ownerPrefix,
        size: Number((obj.metadata as Record<string, unknown> | null)?.['size'] ?? 0),
        mimeType: String((obj.metadata as Record<string, unknown> | null)?.['mimetype'] ?? ''),
        createdAt: obj.created_at,
      });
    }
  } else {
    // List top-level owner folders, then collect recent objects inside each folder
    const { data: folders, error } = await admin.storage.from(bucket).list('', { limit: 40 });
    if (error) throw new Error(error.message);

    for (const item of folders ?? []) {
      if (item.id) {
        objects.push({
          bucket,
          path: item.name,
          name: item.name,
          ownerId: null,
          size: Number((item.metadata as Record<string, unknown> | null)?.['size'] ?? 0),
          mimeType: String((item.metadata as Record<string, unknown> | null)?.['mimetype'] ?? ''),
          createdAt: item.created_at,
        });
      } else if (item.name) {
        const { data: nested } = await admin.storage.from(bucket).list(item.name, {
          limit: 15,
          sortBy: { column: 'created_at', order: 'desc' },
        });
        for (const obj of nested ?? []) {
          if (!obj.id) continue;
          objects.push({
            bucket,
            path: `${item.name}/${obj.name}`,
            name: obj.name,
            ownerId: item.name,
            size: Number((obj.metadata as Record<string, unknown> | null)?.['size'] ?? 0),
            mimeType: String((obj.metadata as Record<string, unknown> | null)?.['mimetype'] ?? ''),
            createdAt: obj.created_at,
          });
        }
      }
      if (objects.length >= limit) break;
    }
  }

  return { bucket, objects: objects.slice(0, limit) };
}

async function handleStorageSignUrl(
  admin: SupabaseClient,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const bucket = String(payload['bucket'] ?? '').trim();
  const path = String(payload['path'] ?? '').trim();
  if (!VALID_BUCKETS.has(bucket) || !path) throw new Error('invalid_storage_target');

  const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, 300);
  if (error || !data?.signedUrl) throw new Error(error?.message ?? 'sign_url_failed');
  return { signedUrl: data.signedUrl, expiresInSeconds: 300 };
}

async function handleStorageDelete(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  payload: Record<string, unknown>,
  reason: string
): Promise<Record<string, unknown>> {
  const bucket = String(payload['bucket'] ?? '').trim();
  const path = String(payload['path'] ?? '').trim();
  if (!VALID_BUCKETS.has(bucket) || !path) throw new Error('invalid_storage_target');

  const { error } = await admin.storage.from(bucket).remove([path]);
  if (error) throw new Error(error.message);

  const maybeOwnerId = path.includes('/') ? path.split('/')[0] : null;
  await writeAdminAuditLog(admin, {
    actor,
    action: 'storage.delete',
    targetType: `storage:${bucket}`,
    targetId: path,
    targetUserId: maybeOwnerId && /^[0-9a-f-]{36}$/i.test(maybeOwnerId) ? maybeOwnerId : null,
    reason,
    metadata: { bucket, path },
  });

  return { ok: true, bucket, path };
}

async function handleLeadsList(
  admin: SupabaseClient,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const status = String(payload['status'] ?? 'all');
  const role = String(payload['role'] ?? 'all');
  const search = String(payload['search'] ?? '').trim().toLowerCase();
  const limit = clampInt(payload['limit'], 100, 1, 250);

  let query = admin
    .from('marketing_leads')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (status !== 'all') query = query.eq('status', status);
  if (role !== 'all') query = query.eq('role', role);
  if (search) {
    const safe = search.replace(/[,%()]/g, '');
    query = query.or(
      `full_name.ilike.%${safe}%,email.ilike.%${safe}%,shop_name.ilike.%${safe}%,city.ilike.%${safe}%`
    );
  }

  const { data, count, error } = await query;
  if (error) throw new Error(error.message);
  return { leads: data ?? [], total: count ?? (data ?? []).length };
}

async function handleLeadsUpdate(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  payload: Record<string, unknown>,
  reason: string
): Promise<Record<string, unknown>> {
  const id = String(payload['id'] ?? '').trim();
  const status = String(payload['status'] ?? '').trim();
  const adminNotes = String(payload['admin_notes'] ?? '').trim().slice(0, 2000);
  if (!id) throw new Error('missing_lead_id');
  if (!VALID_LEAD_STATUSES.has(status)) throw new Error('invalid_lead_status');

  const { data: updated, error } = await admin
    .from('marketing_leads')
    .update({ status, admin_notes: adminNotes })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  await writeAdminAuditLog(admin, {
    actor,
    action: 'leads.update',
    targetType: 'marketing_lead',
    targetId: id,
    reason,
    metadata: { email: updated.email, status },
  });

  return { ok: true, lead: updated };
}

async function handleAuditList(
  admin: SupabaseClient,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const actionFilter = String(payload['actionFilter'] ?? 'all');
  const targetUserId = String(payload['targetUserId'] ?? '').trim();
  const limit = clampInt(payload['limit'], 100, 1, 250);

  let query = admin
    .from('admin_audit_logs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(limit);

  if (actionFilter !== 'all') query = query.eq('action', actionFilter);
  if (targetUserId) query = query.eq('target_user_id', targetUserId);

  const { data, count, error } = await query;
  if (error) throw new Error(error.message);
  return { logs: data ?? [], total: count ?? (data ?? []).length };
}

async function handleMaintenanceRun(
  admin: SupabaseClient,
  actor: VerifiedAdminActor,
  reason: string
): Promise<Record<string, unknown>> {
  const { data, error } = await admin.rpc('admin_run_ops_maintenance');
  if (error) throw new Error(error.message);

  await writeAdminAuditLog(admin, {
    actor,
    action: 'maintenance.run',
    targetType: 'system',
    reason,
    metadata: (data as Record<string, unknown>) ?? {},
  });

  return { ok: true, result: data };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, 405, { error: 'method_not_allowed' });
  }

  let admin: SupabaseClient;
  try {
    admin = createServiceClient();
  } catch (err) {
    return jsonResponse(req, 500, { error: String(err) });
  }

  const authCheck = await verifySuperAdminRequest(req, admin);
  if (!authCheck.actor) {
    return jsonResponse(req, authCheck.errorStatus ?? 401, {
      error: authCheck.errorCode ?? 'unauthorized',
    });
  }

  let body: AdminRequestBody;
  try {
    body = (await req.json()) as AdminRequestBody;
  } catch {
    return jsonResponse(req, 400, { error: 'invalid_json_body' });
  }

  const action = String(body.action ?? '').trim();
  const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};

  try {
    switch (action) {
      case 'overview.get':
        return jsonResponse(req, 200, await handleOverview(admin));
      case 'users.list':
        return jsonResponse(req, 200, await handleUsersList(admin, payload));
      case 'users.inspect':
        return jsonResponse(req, 200, await handleUserInspect(admin, payload));
      case 'errors.list':
        return jsonResponse(req, 200, await handleErrorsList(admin, payload));
      case 'tickets.list':
        return jsonResponse(req, 200, await handleTicketsList(admin, payload));
      case 'storage.list':
        return jsonResponse(req, 200, await handleStorageList(admin, payload));
      case 'storage.signUrl':
        return jsonResponse(req, 200, await handleStorageSignUrl(admin, payload));
      case 'leads.list':
        return jsonResponse(req, 200, await handleLeadsList(admin, payload));
      case 'audit.list':
        return jsonResponse(req, 200, await handleAuditList(admin, payload));

      // Mutating actions require an explicit audit reason
      case 'users.setStatus':
      case 'users.forceSignOut':
      case 'users.sendPasswordReset':
      case 'subscriptions.grantComp':
      case 'config.update':
      case 'errors.resolve':
      case 'tickets.update':
      case 'storage.delete':
      case 'leads.update':
      case 'maintenance.run': {
        const reasonCheck = requireReason(body.reason);
        if (!reasonCheck.ok) {
          return jsonResponse(req, 400, { error: 'audit_reason_required', message: reasonCheck.error });
        }

        if (action === 'users.setStatus') {
          return jsonResponse(req, 200, await handleUserSetStatus(admin, authCheck.actor, payload, reasonCheck.value));
        }
        if (action === 'users.forceSignOut') {
          return jsonResponse(req, 200, await handleForceSignOut(admin, authCheck.actor, payload, reasonCheck.value));
        }
        if (action === 'users.sendPasswordReset') {
          return jsonResponse(req, 200, await handleSendPasswordReset(admin, authCheck.actor, payload, reasonCheck.value));
        }
        if (action === 'subscriptions.grantComp') {
          return jsonResponse(req, 200, await handleGrantCompSubscription(admin, authCheck.actor, payload, reasonCheck.value));
        }
        if (action === 'config.update') {
          return jsonResponse(req, 200, await handleConfigUpdate(admin, authCheck.actor, payload, reasonCheck.value));
        }
        if (action === 'errors.resolve') {
          return jsonResponse(req, 200, await handleErrorsResolve(admin, authCheck.actor, payload, reasonCheck.value));
        }
        if (action === 'tickets.update') {
          return jsonResponse(req, 200, await handleTicketsUpdate(admin, authCheck.actor, payload, reasonCheck.value));
        }
        if (action === 'storage.delete') {
          return jsonResponse(req, 200, await handleStorageDelete(admin, authCheck.actor, payload, reasonCheck.value));
        }
        if (action === 'leads.update') {
          return jsonResponse(req, 200, await handleLeadsUpdate(admin, authCheck.actor, payload, reasonCheck.value));
        }
        return jsonResponse(req, 200, await handleMaintenanceRun(admin, authCheck.actor, reasonCheck.value));
      }

      default:
        return jsonResponse(req, 400, { error: 'unknown_action', action });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse(req, 400, { error: message });
  }
});
