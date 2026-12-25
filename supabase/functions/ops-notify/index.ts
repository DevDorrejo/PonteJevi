// Ponte Jevi - Optional Outbound Ops Notification Relay
// Deploy: supabase functions deploy ops-notify --no-verify-jwt
// Optional secrets:
//   ADMIN_ALERT_WEBHOOK_URL (Discord / Slack / Telegram relay URL)
//   OPS_NOTIFY_SHARED_SECRET (optional bearer secret for DB webhook triggers)

import { sendOptionalOpsAlert } from '../_shared/admin-alerts.ts';
import {
  buildCorsHeaders,
  createServiceClient,
  jsonResponse,
  timingSafeEqual,
} from '../_shared/admin-auth.ts';

type NotifyKind = 'support_ticket' | 'marketing_lead' | 'fatal_error' | 'pending_payment';

interface NotifyPayload {
  kind?: NotifyKind;
  title?: string;
  message?: string;
  metadata?: Record<string, unknown>;
}

const ALL_ALLOWED_KINDS = new Set<NotifyKind>([
  'support_ticket',
  'marketing_lead',
  'fatal_error',
  'pending_payment',
]);

// Regular authenticated app users may only trigger alerts for actions they originate.
const USER_ALLOWED_KINDS = new Set<NotifyKind>(['support_ticket', 'pending_payment']);

// In-isolate best-effort rate limit for user-initiated notifications (5 per 5 minutes).
const USER_RATE_WINDOW_MS = 5 * 60_000;
const USER_RATE_MAX_CALLS = 5;
const userRateBuckets = new Map<string, number[]>();

function isUserRateLimited(userId: string): boolean {
  const now = Date.now();
  const recent = (userRateBuckets.get(userId) ?? []).filter((ts) => now - ts < USER_RATE_WINDOW_MS);
  if (recent.length >= USER_RATE_MAX_CALLS) {
    userRateBuckets.set(userId, recent);
    return true;
  }
  recent.push(now);
  userRateBuckets.set(userId, recent);
  return false;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, 405, { error: 'method_not_allowed' });
  }

  // Authorize via OPS_NOTIFY_SHARED_SECRET (DB trigger), super_admin JWT, or regular authenticated JWT
  const sharedSecret = Deno.env.get('OPS_NOTIFY_SHARED_SECRET')?.trim();
  const authHeader = req.headers.get('authorization') ?? '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();

  let callerPrivilege: 'none' | 'user' | 'privileged' = 'none';
  let authenticatedUserId: string | null = null;

  if (sharedSecret && bearer && timingSafeEqual(bearer, sharedSecret)) {
    callerPrivilege = 'privileged';
  } else if (bearer) {
    try {
      const service = createServiceClient();
      const { data } = await service.auth.getUser(bearer);
      if (data?.user) {
        authenticatedUserId = data.user.id;
        callerPrivilege =
          data.user.app_metadata?.['is_super_admin'] === true ? 'privileged' : 'user';
      }
    } catch {
      callerPrivilege = 'none';
    }
  }

  if (callerPrivilege === 'none') {
    return jsonResponse(req, 401, { error: 'unauthorized' });
  }

  let body: NotifyPayload;
  try {
    body = (await req.json()) as NotifyPayload;
  } catch {
    return jsonResponse(req, 400, { error: 'invalid_json_body' });
  }

  const rawKind = String(body.kind ?? 'support_ticket') as NotifyKind;
  if (!ALL_ALLOWED_KINDS.has(rawKind)) {
    return jsonResponse(req, 400, { error: 'invalid_notification_kind' });
  }

  if (callerPrivilege === 'user') {
    if (!USER_ALLOWED_KINDS.has(rawKind)) {
      return jsonResponse(req, 403, { error: 'forbidden_notification_kind' });
    }
    if (authenticatedUserId && isUserRateLimited(authenticatedUserId)) {
      return jsonResponse(req, 429, { error: 'rate_limit_exceeded' });
    }
  }

  const kind: NotifyKind = rawKind;
  const severity = kind === 'fatal_error' ? 'critical' : kind === 'support_ticket' ? 'warn' : 'info';
  const title = String(body.title ?? `Evento operativo: ${kind}`).slice(0, 140);
  const message = String(body.message ?? '').slice(0, 600);

  const safeMetadata: Record<string, unknown> = {
    kind,
    ...(body.metadata && typeof body.metadata === 'object' ? body.metadata : {}),
  };
  if (authenticatedUserId) {
    // Prevent callers from spoofing another user's identity in ops metadata.
    safeMetadata['userId'] = authenticatedUserId;
  }

  const delivered = await sendOptionalOpsAlert({
    severity,
    title,
    message,
    metadata: safeMetadata,
  });

  return jsonResponse(req, 200, { ok: true, delivered });
});
