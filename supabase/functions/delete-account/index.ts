import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
  'cache-control': 'no-store',
};

const json = (status: number, data: unknown = {}) =>
  Response.json(data, { status, headers: cors });

function sanitizePaths(raw: unknown, userPrefix: string): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((p) => p.trim())
    .filter((p) => p.startsWith(userPrefix) && !p.includes('..'));
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'Método no permitido' });

  try {
    const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    if (!bearer) return json(401, { error: 'Sesión requerida' });

    const { data: userRes, error: authError } = await supabase.auth.getUser(bearer);
    if (authError || !userRes?.user) {
      return json(401, { error: 'Sesión inválida' });
    }

    const body = await request.json().catch(() => null);
    if (!body || body.confirmation !== 'ELIMINAR') {
      return json(400, { error: 'Confirma escribiendo ELIMINAR.' });
    }

    const userId = userRes.user.id;
    const { data: cleanup, error: prepError } = await supabase.rpc('prepare_account_deletion', {
      p_user_id: userId,
    });
    if (prepError) {
      return json(500, { error: 'No se pudo preparar la eliminación de la cuenta.' });
    }

    const prefix = `${userId}/`;
    const refPaths = sanitizePaths(cleanup?.reference_images, prefix);
    const receiptPaths = sanitizePaths(cleanup?.payment_receipts, prefix);

    if (refPaths.length > 0) {
      await supabase.storage.from('reference-images').remove(refPaths).catch(() => null);
    }
    if (receiptPaths.length > 0) {
      await supabase.storage.from('payment-receipts').remove(receiptPaths).catch(() => null);
    }

    const { error: deleteError } = await supabase.auth.admin.deleteUser(userId);
    if (deleteError) {
      return json(500, { error: 'No se pudo eliminar la cuenta en autenticación.' });
    }

    return json(200, { ok: true });
  } catch {
    return json(500, { error: 'Error inesperado al eliminar la cuenta.' });
  }
});
