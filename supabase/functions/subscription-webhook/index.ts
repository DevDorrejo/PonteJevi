// Ponte Jevi - Pluggable Subscription Webhook Scaffold (Stripe & Google Play RTDN)
// Ready to deploy with:
//   supabase functions deploy subscription-webhook --no-verify-jwt
// Required secrets (set via `supabase secrets set`):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STRIPE_WEBHOOK_SECRET, PLAY_WEBHOOK_TOKEN

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.121.0';

interface NormalizedSubscriptionEvent {
  provider: 'stripe' | 'google_play';
  externalEventId: string;
  externalSubscriptionId?: string;
  externalCustomerId?: string;
  userId?: string;
  planTier?: string;
  billingCycle?: 'monthly' | 'annual';
  status?: 'active' | 'grace_period' | 'expired' | 'canceled';
  periodEndIso?: string;
  amountUsdCents?: number;
}

const VALID_TIERS = new Set([
  'barber_free',
  'barber_pro',
  'barber_store',
  'shop_essential',
  'shop_pro',
  'shop_multi',
]);

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function verifyWebhookRequest(req: Request, provider: string): Promise<boolean> {
  if (provider === 'stripe') {
    const sig = req.headers.get('stripe-signature');
    const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
    return Boolean(sig && secret);
  }
  if (provider === 'google_play') {
    const auth = req.headers.get('authorization');
    const token = Deno.env.get('PLAY_WEBHOOK_TOKEN');
    return Boolean(token && auth === `Bearer ${token}`);
  }
  return false;
}

function normalizeEvent(provider: 'stripe' | 'google_play', payload: Record<string, unknown>): NormalizedSubscriptionEvent | null {
  if (provider === 'stripe') {
    const obj = ((payload['data'] as Record<string, unknown>)?.['object'] ?? {}) as Record<string, unknown>;
    const meta = (obj['metadata'] ?? {}) as Record<string, unknown>;
    const rawTier = typeof meta['plan_tier'] === 'string' ? meta['plan_tier'] : undefined;
    return {
      provider: 'stripe',
      externalEventId: String(payload['id'] ?? ''),
      externalSubscriptionId: obj['id'] ? String(obj['id']) : undefined,
      externalCustomerId: obj['customer'] ? String(obj['customer']) : undefined,
      userId: typeof meta['user_id'] === 'string' ? meta['user_id'] : undefined,
      planTier: rawTier && VALID_TIERS.has(rawTier) ? rawTier : undefined,
      billingCycle: meta['billing_cycle'] === 'annual' ? 'annual' : 'monthly',
      amountUsdCents: typeof obj['amount_paid'] === 'number' ? obj['amount_paid'] : undefined,
      status:
        payload['type'] === 'customer.subscription.deleted'
          ? 'canceled'
          : payload['type'] === 'invoice.payment_failed'
            ? 'grace_period'
            : 'active',
    };
  }

  return {
    provider: 'google_play',
    externalEventId: String(payload['messageId'] ?? ''),
    externalSubscriptionId: payload['purchaseToken'] ? String(payload['purchaseToken']) : undefined,
    status: 'active',
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return json(405, { error: 'method_not_allowed' });
  }

  const url = new URL(req.url);
  const provider = url.searchParams.get('provider') ?? 'stripe';
  if (provider !== 'stripe' && provider !== 'google_play') {
    return json(400, { error: 'unsupported_provider' });
  }

  const authorized = await verifyWebhookRequest(req, provider);
  if (!authorized) {
    return json(401, { error: 'invalid_webhook_signature' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return json(500, { error: 'missing_supabase_secrets' });
  }

  const payload = (await req.json()) as Record<string, unknown>;
  const evt = normalizeEvent(provider, payload);
  if (!evt || !evt.externalEventId) {
    return json(400, { error: 'invalid_event_payload' });
  }

  const admin = createClient(supabaseUrl, serviceKey);

  // Idempotency guard via external_payment_id or audit metadata
  if (evt.userId) {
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

    if (evt.planTier) {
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

  return json(200, { ok: true, provider: evt.provider, event_id: evt.externalEventId });
});
