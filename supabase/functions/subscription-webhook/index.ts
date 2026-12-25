// Ponte Jevi - Pluggable Subscription Webhook (AZUL RD, Stripe & Google Play RTDN)
// Ready to deploy with:
//   supabase functions deploy subscription-webhook --no-verify-jwt
// Required secrets (set via `supabase secrets set`):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//   AZUL_AUTH_KEY (for provider=azul HMAC-SHA512 verification)
//   STRIPE_WEBHOOK_SECRET (for provider=stripe HMAC-SHA256 verification)
//   PLAY_WEBHOOK_TOKEN (for provider=google_play bearer verification)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.121.0';
import { timingSafeEqual } from '../_shared/admin-auth.ts';

type WebhookProvider = 'azul' | 'stripe' | 'google_play';

interface NormalizedSubscriptionEvent {
  provider: WebhookProvider;
  externalEventId: string;
  externalSubscriptionId?: string;
  externalCustomerId?: string;
  userId?: string;
  planTier?: string;
  billingCycle?: 'monthly' | 'annual';
  status?: 'active' | 'grace_period' | 'expired' | 'canceled';
  periodEndIso?: string;
  amountUsdCents?: number;
  approved: boolean;
}

const VALID_TIERS = new Set([
  'barber_free',
  'barber_pro',
  'barber_store',
  'shop_essential',
  'shop_pro',
  'shop_multi',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STRIPE_TOLERANCE_SECONDS = 300;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function computeHmacHex(
  algorithm: 'SHA-256' | 'SHA-512',
  secret: string,
  message: string
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: algorithm },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyStripeSignature(rawBody: string, header: string | null, secret: string): Promise<boolean> {
  if (!header || !secret) return false;
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2);
    if (k === 't' && v) timestamp = v;
    if (k === 'v1' && v) signatures.push(v.toLowerCase());
  }
  if (!timestamp || signatures.length === 0) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > STRIPE_TOLERANCE_SECONDS) return false;

  const expected = await computeHmacHex('SHA-256', secret, `${timestamp}.${rawBody}`);
  return signatures.some((sig) => timingSafeEqual(sig, expected));
}

async function verifyAzulSignature(
  rawBody: string,
  payload: Record<string, unknown>,
  headerSig: string | null,
  authKey: string
): Promise<boolean> {
  if (!authKey) return false;

  // 1) JSON webhook signed via x-azul-signature header (HMAC-SHA512 over raw body)
  if (headerSig) {
    const clean = headerSig.replace(/^sha512=/i, '').trim().toLowerCase();
    if (!clean) return false;
    const expected = await computeHmacHex('SHA-512', authKey, rawBody);
    return timingSafeEqual(clean, expected);
  }

  // 2) AZUL Payment Page callback AuthHash (HMAC-SHA512 over canonical AZUL response fields)
  const providedHash = String(payload['AuthHash'] ?? '').trim().toLowerCase();
  if (!providedHash) return false;
  const canonical = [
    payload['OrderNumber'],
    payload['Amount'],
    payload['AuthorizationCode'],
    payload['DateTime'],
    payload['ResponseCode'],
    payload['IsoCode'],
    payload['ResponseMessage'],
    payload['ErrorDescription'],
    payload['RRN'],
  ]
    .map((v) => String(v ?? ''))
    .join('');
  if (!canonical) return false;

  const expected = await computeHmacHex('SHA-512', authKey, canonical);
  return timingSafeEqual(providedHash, expected);
}

async function verifyWebhookRequest(
  req: Request,
  provider: WebhookProvider,
  rawBody: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  if (provider === 'azul') {
    const authKey = Deno.env.get('AZUL_AUTH_KEY')?.trim() ?? '';
    return verifyAzulSignature(rawBody, payload, req.headers.get('x-azul-signature'), authKey);
  }
  if (provider === 'stripe') {
    const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET')?.trim() ?? '';
    return verifyStripeSignature(rawBody, req.headers.get('stripe-signature'), secret);
  }
  if (provider === 'google_play') {
    const auth = req.headers.get('authorization') ?? '';
    const token = Deno.env.get('PLAY_WEBHOOK_TOKEN')?.trim() ?? '';
    return Boolean(token && timingSafeEqual(auth, `Bearer ${token}`));
  }
  return false;
}

function normalizeEvent(
  provider: WebhookProvider,
  payload: Record<string, unknown>
): NormalizedSubscriptionEvent | null {
  if (provider === 'azul') {
    const isoCode = String(payload['IsoCode'] ?? '').trim();
    const orderNumber = String(payload['OrderNumber'] ?? payload['AzulOrderId'] ?? '').trim();
    const rrn = String(payload['RRN'] ?? '').trim();
    const authCode = String(payload['AuthorizationCode'] ?? '').trim();
    const externalEventId = [orderNumber, rrn || authCode].filter(Boolean).join(':');
    const custom1 = String(payload['CustomOrderId'] ?? payload['userId'] ?? '').trim();
    const meta = (payload['metadata'] ?? {}) as Record<string, unknown>;
    const userId = String(meta['user_id'] ?? custom1).trim() || undefined;
    const rawTier = String(meta['plan_tier'] ?? payload['planTier'] ?? '').trim();
    const billingCycle = (meta['billing_cycle'] ?? payload['billingCycle']) === 'annual' ? 'annual' : 'monthly';
    const rawAmount = Number(payload['Amount'] ?? 0);
    const approved = isoCode === '00';
    return {
      provider: 'azul',
      externalEventId,
      externalSubscriptionId: orderNumber || undefined,
      externalCustomerId: rrn || authCode || undefined,
      userId,
      planTier: rawTier && VALID_TIERS.has(rawTier) ? rawTier : undefined,
      billingCycle,
      amountUsdCents: Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount) : undefined,
      status: approved ? 'active' : 'grace_period',
      approved,
    };
  }

  if (provider === 'stripe') {
    const obj = ((payload['data'] as Record<string, unknown>)?.['object'] ?? {}) as Record<string, unknown>;
    const meta = (obj['metadata'] ?? {}) as Record<string, unknown>;
    const rawTier = typeof meta['plan_tier'] === 'string' ? meta['plan_tier'] : undefined;
    return {
      provider: 'stripe',
      externalEventId: String(payload['id'] ?? '').trim(),
      externalSubscriptionId: obj['id'] ? String(obj['id']) : undefined,
      externalCustomerId: obj['customer'] ? String(obj['customer']) : undefined,
      userId: typeof meta['user_id'] === 'string' ? meta['user_id'].trim() : undefined,
      planTier: rawTier && VALID_TIERS.has(rawTier) ? rawTier : undefined,
      billingCycle: meta['billing_cycle'] === 'annual' ? 'annual' : 'monthly',
      amountUsdCents: typeof obj['amount_paid'] === 'number' ? obj['amount_paid'] : undefined,
      status:
        payload['type'] === 'customer.subscription.deleted'
          ? 'canceled'
          : payload['type'] === 'invoice.payment_failed'
            ? 'grace_period'
            : 'active',
      approved: true,
    };
  }

  return {
    provider: 'google_play',
    externalEventId: String(payload['messageId'] ?? '').trim(),
    externalSubscriptionId: payload['purchaseToken'] ? String(payload['purchaseToken']) : undefined,
    status: 'active',
    approved: true,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return json(405, { error: 'method_not_allowed' });
  }

  const url = new URL(req.url);
  const provider = (url.searchParams.get('provider') ?? 'azul') as WebhookProvider;
  if (provider !== 'azul' && provider !== 'stripe' && provider !== 'google_play') {
    return json(400, { error: 'unsupported_provider' });
  }

  const rawBody = await req.text();
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return json(400, { error: 'invalid_json_body' });
  }

  const authorized = await verifyWebhookRequest(req, provider, rawBody, payload);
  if (!authorized) {
    return json(401, { error: 'invalid_webhook_signature' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return json(500, { error: 'missing_supabase_secrets' });
  }

  const evt = normalizeEvent(provider, payload);
  if (!evt || !evt.externalEventId) {
    return json(400, { error: 'invalid_event_payload' });
  }

  if (evt.userId && !UUID_RE.test(evt.userId)) {
    return json(400, { error: 'invalid_user_id' });
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Idempotency guard: ignore already-processed external events
  const { data: existingEvent } = await admin
    .from('subscription_events')
    .select('id')
    .contains('metadata', { external_event_id: evt.externalEventId })
    .maybeSingle();

  if (existingEvent) {
    return json(200, {
      ok: true,
      duplicate: true,
      provider: evt.provider,
      event_id: evt.externalEventId,
    });
  }

  if (evt.userId && evt.approved) {
    const nowIso = new Date().toISOString();
    const graceIso = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const { data: sub } = await admin
      .from('subscriptions')
      .upsert(
        {
          user_id: evt.userId,
          provider: evt.provider,
          external_subscription_id: evt.externalSubscriptionId ?? null,
          external_customer_id: evt.externalCustomerId ?? null,
          plan_tier: evt.planTier ?? 'barber_pro',
          billing_cycle: evt.billingCycle ?? 'monthly',
          status: evt.status ?? 'active',
          price_usd_cents: evt.amountUsdCents ?? 0,
          current_period_start: nowIso,
          current_period_end: evt.periodEndIso ?? null,
          grace_ends_at: evt.status === 'grace_period' ? graceIso : null,
          updated_at: nowIso,
        },
        { onConflict: 'user_id' }
      )
      .select('id')
      .single();

    if (evt.planTier && evt.status === 'active') {
      const nextRole = evt.planTier.startsWith('shop_') ? 'shop_owner' : 'barber';
      await admin.from('profiles').update({ plan_tier: evt.planTier, role: nextRole }).eq('id', evt.userId);
      await admin.from('barbers').update({ plan_tier: evt.planTier }).eq('owner_id', evt.userId);
    }

    await admin.from('subscription_events').insert({
      user_id: evt.userId,
      subscription_id: sub?.id ?? null,
      event_type: `webhook_${evt.provider}_${evt.status ?? 'event'}`,
      to_tier: evt.planTier ?? null,
      metadata: { external_event_id: evt.externalEventId },
    });
  }

  return json(200, {
    ok: true,
    approved: evt.approved,
    provider: evt.provider,
    event_id: evt.externalEventId,
  });
});
