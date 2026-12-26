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

type StorageEntry = { bucket_id?: unknown; name?: unknown };

function groupStorageObjects(raw: unknown): Map<string, string[]> {
  const byBucket = new Map<string, Set<string>>();
  if (!Array.isArray(raw)) return new Map();

  for (const entry of raw as StorageEntry[]) {
    if (!entry || typeof entry !== 'object') continue;
    const bucket = typeof entry.bucket_id === 'string' ? entry.bucket_id.trim() : '';
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!bucket || !name || /(^|\/)\.\.(\/|$)/.test(name)) continue;
    let set = byBucket.get(bucket);
    if (!set) {
      set = new Set<string>();
      byBucket.set(bucket, set);
    }
    set.add(name);
  }

  return new Map(Array.from(byBucket.entries(), ([bucket, paths]) => [bucket, Array.from(paths)]));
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
    const { data: begun, error: beginError } = await supabase.rpc('begin_account_deletion', {
      p_user_id: userId,
    });
    if (beginError) {
      return json(500, { error: 'No se pudo iniciar la eliminación de la cuenta.' });
    }

    const grouped = groupStorageObjects(begun?.storage_objects);
    for (const [bucket, paths] of grouped.entries()) {
      for (let i = 0; i < paths.length; i += 100) {
        const batch = paths.slice(i, i + 100);
        const { error: removeError } = await supabase.storage.from(bucket).remove(batch);
        if (removeError) {
          await supabase.rpc('record_account_deletion_error', {
            p_user_id: userId,
            p_error: `${bucket}: ${removeError.message}`,
          });
          return json(503, {
            error: 'No se pudieron eliminar tus archivos privados. Intenta nuevamente.',
            retryable: true,
          });
        }
      }
    }

    const { error: prepError } = await supabase.rpc('prepare_account_deletion', {
      p_user_id: userId,
    });
    if (prepError) {
      await supabase.rpc('record_account_deletion_error', {
        p_user_id: userId,
        p_error: prepError.message,
      });
      if (prepError.code === '40001') {
        return json(409, {
          error: 'Se detectaron archivos nuevos pendientes de limpieza. Intenta nuevamente.',
          retryable: true,
        });
      }
      return json(500, { error: 'No se pudo preparar la eliminación de la cuenta.' });
    }

    const { error: deleteError } = await supabase.auth.admin.deleteUser(userId);
    if (deleteError) {
      await supabase.rpc('record_account_deletion_error', {
        p_user_id: userId,
        p_error: deleteError.message,
      });
      return json(500, {
        error: 'No se pudo eliminar la cuenta en autenticación. Intenta nuevamente.',
        retryable: true,
      });
    }

    const { error: completeError } = await supabase.rpc('complete_account_deletion', { p_user_id: userId });
    if (completeError) {
      return json(500, {
        error: 'La cuenta se eliminó, pero no se pudo finalizar el registro de limpieza.',
      });
    }
    return json(200, { ok: true });
  } catch {
    return json(500, { error: 'Error inesperado al eliminar la cuenta.' });
  }
});
