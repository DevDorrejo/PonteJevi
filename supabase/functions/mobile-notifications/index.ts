import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { GoogleAuth } from 'npm:google-auth-library@10.5.0';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const fcmProject = Deno.env.get('FCM_PROJECT_ID');
const credentials = Deno.env.get('FCM_SERVICE_ACCOUNT');
const dispatcherSecret = Deno.env.get('MOBILE_PUSH_DISPATCH_SECRET');
const google = credentials ? new GoogleAuth({
  credentials: JSON.parse(credentials),
  scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
}) : null;
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === 'string' && uuidPattern.test(value);
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
  'cache-control': 'no-store',
};
const json = (status: number, data: unknown = {}) => Response.json(data, { status, headers: cors });

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function enabled(): Promise<boolean> {
  const { data, error } = await supabase.from('app_config').select('feature_flags').eq('id', 1).single();
  if (error) throw error;
  return data.feature_flags?.mobile_push === true;
}

async function participant(appointmentId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabase.from('appointments')
    .select('client_id,barbers!inner(owner_id,profile_id)').eq('id', appointmentId).maybeSingle();
  if (error) throw error;
  if (!data) return false;
  const barber = Array.isArray(data.barbers) ? data.barbers[0] : data.barbers;
  return data.client_id === userId || barber?.owner_id === userId || barber?.profile_id === userId;
}

async function storeOrderParticipant(storeOrderId: string, userId: string, allowAnonymizedOwner = false): Promise<boolean> {
  const { data, error } = await supabase.from('store_orders')
    .select('client_id,owner_id').eq('id', storeOrderId).maybeSingle();
  if (error) throw error;
  if (!data) return false;
  if (allowAnonymizedOwner && data.client_id === null) {
    return data.owner_id === userId;
  }
  return data.client_id === userId || data.owner_id === userId;
}

async function dispatch(): Promise<Response> {
  if (!google || !fcmProject) return json(503);
  const token = await google.getAccessToken();
  if (!token) return json(503);
  const { data: events, error } = await supabase.rpc('claim_mobile_push_events', { p_limit: 25 });
  if (error) throw error;
  let sent = 0;
  for (const event of events ?? []) {
    try {
      const isStoreOrder = Boolean(event.store_order_id);
      if (isStoreOrder) {
        const allowAnonymized = event.kind === 'order_cancelled' || event.kind === 'order_expired';
        if (!await storeOrderParticipant(event.store_order_id, event.recipient_id, allowAnonymized)) {
          const { error: skipErr } = await supabase.from('mobile_push_events').update({ processed_at: new Date().toISOString() }).eq('id', event.id);
          if (skipErr) throw skipErr;
          continue;
        }
      } else if (event.kind !== 'cancelled' && !await participant(event.appointment_id, event.recipient_id)) {
        const { error: skipErr } = await supabase.from('mobile_push_events').update({ processed_at: new Date().toISOString() }).eq('id', event.id);
        if (skipErr) throw skipErr;
        continue;
      }
      if (!isStoreOrder && event.kind === 'called') {
        const { data, error } = await supabase.from('appointments').select('status').eq('id', event.appointment_id).maybeSingle();
        if (error) throw error;
        if (data?.status !== 'called') {
          const { error: skipErr } = await supabase.from('mobile_push_events').update({ processed_at: new Date().toISOString() }).eq('id', event.id);
          if (skipErr) throw skipErr;
          continue;
        }
      }
      const { data: installations, error: installationError } = await supabase
        .from('mobile_push_installations').select('id,fcm_token,profiles!inner(account_status)')
        .eq('profiles.account_status', 'active').eq('user_id', event.recipient_id)
        .eq(event.kind === 'chat' ? 'chat_enabled' : 'bookings_enabled', true)
        .gte('updated_at', new Date(Date.now() - 60 * 86400_000).toISOString());
      if (installationError) throw installationError;
      const { data: delivered, error: deliveryError } = await supabase
        .from('mobile_push_deliveries').select('installation_id').eq('event_id', event.id);
      if (deliveryError) throw deliveryError;
      const sentTo = new Set(delivered.map((item) => item.installation_id));
      for (const installation of installations) {
        const ttl = Math.floor((Date.parse(event.expires_at) - Date.now()) / 1000);
        if (ttl <= 0 || sentTo.has(installation.id)) continue;
        const response = await fetch(`https://fcm.googleapis.com/v1/projects/${fcmProject}/messages:send`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ message: {
            token: installation.fcm_token,
            android: { priority: event.kind === 'call_ended' ? 'NORMAL' : 'HIGH', ttl: `${ttl}s` },
            data: isStoreOrder
              ? {
                eventId: event.id, installationId: installation.id, storeOrderId: event.store_order_id,
                kind: event.kind, expiresAt: String(Date.parse(event.expires_at)),
              }
              : {
                eventId: event.id, installationId: installation.id, appointmentId: event.appointment_id,
                kind: event.kind, expiresAt: String(Date.parse(event.expires_at)),
              },
          } }),
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) {
          const failure = await response.json().catch(() => ({}));
          if (failure.error?.details?.some((detail: { errorCode?: string }) => detail.errorCode === 'UNREGISTERED')) {
            await supabase.from('mobile_push_installations').delete()
              .eq('id', installation.id).eq('fcm_token', installation.fcm_token);
            continue;
          }
          throw new Error(`FCM status ${response.status}`);
        }
        const { error: recordError } = await supabase.from('mobile_push_deliveries').upsert({
          event_id: event.id, installation_id: installation.id,
        });
        if (recordError) throw recordError;
        sent++;
      }
      const { error: markErr } = await supabase.from('mobile_push_events').update({ processed_at: new Date().toISOString() }).eq('id', event.id);
      if (markErr) throw markErr;
    } catch {
      // La reserva se libera aunque falle el proveedor o se interrumpa la función.
      const delay = Math.min(900, 15 * 2 ** Math.min(event.attempts, 6));
      await supabase.from('mobile_push_events').update({ next_attempt_at: new Date(Date.now() + delay * 1000).toISOString() })
        .eq('id', event.id);
    }
  }
  await supabase.from('mobile_push_events').delete().lt('expires_at', new Date(Date.now() - 7 * 86400_000).toISOString());
  return json(200, { sent, claimed: events?.length ?? 0 });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return json(405);
  try {
    const input = await request.json().catch(() => null);
    if (!input || typeof input !== 'object') return json(400);
    const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    if (input.operation === 'dispatch') {
      return dispatcherSecret && bearer === dispatcherSecret ? await dispatch() : json(401);
    }
    if (!isUuid(input.installationId) || typeof input.credential !== 'string' || input.credential.length !== 72) {
      return json(400);
    }
    const hash = await digest(input.credential);
    if (input.operation === 'register') {
      const { data, error } = await supabase.auth.getUser(bearer);
      if (error || !data.user) return json(401);
      if (!await enabled()) return json(403);
      if (typeof input.fcmToken !== 'string' || !input.fcmToken || input.fcmToken.length > 4096
          || typeof input.chat !== 'boolean' || typeof input.bookings !== 'boolean') return json(400);
      const { error: registerError } = await supabase.rpc('register_mobile_push', {
        p_id: input.installationId, p_user_id: data.user.id, p_hash: hash,
        p_token: input.fcmToken, p_chat: input.chat, p_bookings: input.bookings,
      });
      return json(registerError ? 409 : 200);
    }
    const { data: installation, error } = await supabase.from('mobile_push_installations')
      .select('id,user_id,chat_enabled,updated_at').eq('id', input.installationId).eq('credential_hash', hash).maybeSingle();
    if (error) throw error;
    if (!installation) return json(401);
    if (input.operation === 'revoke') {
      const { error: revokeError } = await supabase.from('mobile_push_installations').delete()
        .eq('id', installation.id).eq('credential_hash', hash);
      return json(revokeError ? 503 : 200);
    }
    if (!installation.chat_enabled || !await enabled()
        || Date.parse(installation.updated_at) < Date.now() - 60 * 86400_000) return json(403);
    if (!isUuid(input.eventId)) return json(400);
    const { data: event, error: eventError } = await supabase.from('mobile_push_events')
      .select('appointment_id,message_id,expires_at').eq('id', input.eventId)
      .eq('recipient_id', installation.user_id).eq('kind', 'chat').maybeSingle();
    if (eventError) throw eventError;
    if (!event || Date.parse(event.expires_at) <= Date.now()
        || !await participant(event.appointment_id, installation.user_id)) return json(403);
    if (input.operation === 'preview') {
      const { data, error: messageError } = await supabase.from('appointment_messages')
        .select('body,sender_name').eq('id', event.message_id).eq('appointment_id', event.appointment_id).maybeSingle();
      if (messageError) throw messageError;
      return data ? json(200, { body: data.body, sender: data.sender_name }) : json(404);
    }
    if (input.operation !== 'reply' || !isUuid(input.requestId) || typeof input.body !== 'string') return json(400);
    const body = input.body.trim();
    if (!body || Array.from(body).length > 1000) return json(400);
    const { error: replyError } = await supabase.rpc('send_appointment_message', {
      p_id: input.requestId, p_appointment_id: event.appointment_id, p_body: body, p_sender_id: installation.user_id,
    });
    return json(replyError ? (replyError.code === '42501' ? 403 : replyError.code === '23505' ? 409 : 503) : 200);
  } catch {
    return json(503);
  }
});
