// Shared super-admin authentication and CORS utilities for Ponte Jevi Edge Functions.

import { SupabaseClient, createClient } from 'https://esm.sh/@supabase/supabase-js@2.121.0';

export interface VerifiedAdminActor {
  id: string;
  email: string;
  role: 'super_admin';
  aal: string | null;
}

const ALLOWED_ORIGINS = new Set([
  'https://pontejevi.app',
  'https://www.pontejevi.app',
  'https://admin.pontejevi.app',
  'https://pontejevi.com',
  'https://www.pontejevi.com',
  'https://pontejevi.do',
  'https://www.pontejevi.do',
  'https://localhost',
  'http://localhost:8100',
  'http://localhost:4200',
  'http://127.0.0.1:8100',
  'http://127.0.0.1:4200',
]);

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const extraOrigin = Deno.env.get('ADMIN_ALLOWED_ORIGIN') ?? '';
  const isAllowed =
    ALLOWED_ORIGINS.has(origin) ||
    (Boolean(extraOrigin) && origin === extraOrigin) ||
    /^https:\/\/([a-z0-9-]+\.)?ponte-?jevi[a-z0-9-]*\.pages\.dev$/i.test(origin);

  return {
    'Access-Control-Allow-Origin': isAllowed ? origin : 'https://pontejevi.app',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export function jsonResponse(
  req: Request,
  status: number,
  body: Record<string, unknown>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req),
      'Content-Type': 'application/json',
    },
  });
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    throw new Error('missing_supabase_service_secrets');
  }
  return createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export async function verifySuperAdminRequest(
  req: Request,
  serviceClient: SupabaseClient
): Promise<{ actor?: VerifiedAdminActor; errorStatus?: number; errorCode?: string }> {
  const authHeader = req.headers.get('authorization') ?? '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    return { errorStatus: 401, errorCode: 'missing_authorization_token' };
  }

  const jwt = match[1].trim();
  const { data, error } = await serviceClient.auth.getUser(jwt);
  if (error || !data?.user) {
    return { errorStatus: 401, errorCode: 'invalid_or_expired_token' };
  }

  const user = data.user;
  const isSuperAdmin = Boolean(user.app_metadata?.['is_super_admin'] === true);
  if (!isSuperAdmin) {
    return { errorStatus: 403, errorCode: 'super_admin_required' };
  }

  // MFA gate: enforced when env REQUIRE_ADMIN_MFA=true, app_config.require_admin_mfa=true,
  // or whenever the admin account already has a verified MFA factor enrolled.
  // Fails closed if app_config lookup errors.
  const aal = decodeJwtAalClaim(jwt);
  const envRequiresMfa = Deno.env.get('REQUIRE_ADMIN_MFA')?.trim().toLowerCase() === 'true';
  const { data: cfg, error: cfgErr } = await serviceClient
    .from('app_config')
    .select('require_admin_mfa')
    .eq('id', 1)
    .maybeSingle();
  if (cfgErr) {
    return { errorStatus: 503, errorCode: 'mfa_config_unavailable' };
  }
  const hasVerifiedFactor =
    Array.isArray(user.factors) && user.factors.some((f) => f.status === 'verified');

  if ((envRequiresMfa || Boolean(cfg?.require_admin_mfa) || hasVerifiedFactor) && aal !== 'aal2') {
    return { errorStatus: 403, errorCode: 'mfa_aal2_required' };
  }

  return {
    actor: {
      id: user.id,
      email: (user.email ?? 'admin@pontejevi.app').toLowerCase(),
      role: 'super_admin',
      aal,
    },
  };
}

function decodeJwtAalClaim(jwt: string): string | null {
  try {
    const parts = jwt.split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded)) as Record<string, unknown>;
    return typeof payload['aal'] === 'string' ? payload['aal'] : null;
  } catch {
    return null;
  }
}
