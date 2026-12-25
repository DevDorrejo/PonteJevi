// Ponte Jevi - Optional Outbound Ops Notification Relay
// Deploy: supabase functions deploy ops-notify --no-verify-jwt
// Optional secrets:
//   ADMIN_ALERT_WEBHOOK_URL (Discord / Slack / Telegram relay URL)
//   OPS_NOTIFY_SHARED_SECRET (optional bearer secret for DB webhook triggers)

import { sendOptionalOpsAlert } from '../_shared/admin-alerts.ts';
import { buildCorsHeaders, createServiceClient, jsonResponse } from '../_shared/admin-auth.ts';

interface NotifyPayload {
  kind?: 'support_ticket' | 'marketing_lead' | 'fatal_error' | 'pending_payment';
  title?: string;
  message?: string;
  metadata?: Record<string, unknown>;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, 405, { error: 'method_not_allowed' });
  }

  // Authorize either via OPS_NOTIFY_SHARED_SECRET (DB trigger) or valid authenticated Supabase JWT
  const sharedSecret = Deno.env.get('OPS_NOTIFY_SHARED_SECRET')?.trim();
  const authHeader = req.headers.get('authorization') ?? '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();

  let authorized = false;
  if (sharedSecret && bearer === sharedSecret) {
    authorized = true;
  } else if (bearer) {
    try {
      const service = createServiceClient();
      const { data } = await service.auth.getUser(bearer);
      if (data?.user) {
        authorized = true;
      }
    } catch {
      authorized = false;
    }
  }

  if (!authorized) {
    return jsonResponse(req, 401, { error: 'unauthorized' });
  }

  let body: NotifyPayload;
  try {
    body = (await req.json()) as NotifyPayload;
  } catch {
    return jsonResponse(req, 400, { error: 'invalid_json_body' });
  }

  const kind = body.kind ?? 'support_ticket';
  const severity = kind === 'fatal_error' ? 'critical' : kind === 'support_ticket' ? 'warn' : 'info';
  const title = String(body.title ?? `Evento operativo: ${kind}`).slice(0, 140);
  const message = String(body.message ?? '').slice(0, 600);

  const delivered = await sendOptionalOpsAlert({
    severity,
    title,
    message,
    metadata: { kind, ...(body.metadata ?? {}) },
  });

  return jsonResponse(req, 200, { ok: true, delivered });
});
