import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const cloudSyncSrc = readFileSync('src/app/core/services/cloud-sync.service.ts', 'utf8');
const deleteFnSrc = readFileSync('supabase/functions/delete-account/index.ts', 'utf8');
const migration019Src = readFileSync('supabase/migrations/019_blocker_security_hardening.sql', 'utf8');
const migration020Src = readFileSync('supabase/migrations/020_close_reaudit_blockers.sql', 'utf8');
const migration021Src = readFileSync('supabase/migrations/021_final_blocker_closure.sql', 'utf8');
const migration022Src = readFileSync('supabase/migrations/022_micro_edge_closure.sql', 'utf8');
const migration023Src = readFileSync('supabase/migrations/023_lock_service_name_and_notifications.sql', 'utf8');
const migration024Src = readFileSync('supabase/migrations/024_staff_portfolio_reschedule_hardening.sql', 'utf8');
const mobileNotifySrc = readFileSync('supabase/functions/mobile-notifications/index.ts', 'utf8');
const androidMessagingSrc = readFileSync('android/app/src/main/java/com/pontejevi/app/MobileMessagingService.java', 'utf8');
const appComponentSrc = readFileSync('src/app/app.component.ts', 'utf8');
const storeSrc = readFileSync('src/app/core/services/barbershop-store.service.ts', 'utf8');
const clientProfileHtml = readFileSync('src/app/features/client-profile/client-profile.page.html', 'utf8');
const clientShopHtml = readFileSync('src/app/features/client-shop/client-shop.page.html', 'utf8');
const clientHomeHtml = readFileSync('src/app/features/client-home/client-home.page.html', 'utf8');
const clientStoreScss = readFileSync('src/app/features/client-store/client-store.page.scss', 'utf8');
const clientExploreScss = readFileSync('src/app/features/client-explore/client-explore.page.scss', 'utf8');
const proManageScss = readFileSync('src/app/features/pro-manage/pro-manage.page.scss', 'utf8');
const proServicesHtml = readFileSync('src/app/features/pro-services/pro-services.page.html', 'utf8');

test('saveAppointment no envía ni actualiza campos protegidos de depósito o reserva', () => {
  const start = cloudSyncSrc.indexOf('async saveAppointment(');
  assert.ok(start > -1, 'saveAppointment debe existir');
  const body = cloudSyncSrc.slice(start, start + 3500);
  assert.ok(!body.includes('deposit_paid_dop:'), 'no debe escribir deposit_paid_dop');
  assert.ok(!body.includes('deposit_receipt_image:'), 'no debe escribir deposit_receipt_image');
  assert.ok(!body.includes('deposit_receipt_version:'), 'no debe escribir deposit_receipt_version');
  assert.ok(!body.includes('deposit_verified:'), 'no debe escribir deposit_verified');
  assert.ok(!body.includes('products_stock_reserved:'), 'no debe escribir products_stock_reserved');
  assert.ok(body.includes('protectedFields'), 'debe excluir campos protegidos en updates');
  assert.ok(body.includes("'deposit_required_dop'"), 'debe excluir deposit_required_dop en updates');
  assert.ok(body.includes("'deposit_receipt_version'"), 'debe excluir deposit_receipt_version en updates');
  assert.ok(cloudSyncSrc.includes('p_expected_receipt'), 'verifyAppointmentDepositRpc debe enviar comprobante esperado');
  assert.ok(cloudSyncSrc.includes('p_expected_version'), 'verifyAppointmentDepositRpc debe enviar versión esperada');
});

test('delete-account ejecuta limpieza de Storage antes de anonimizar y verifica errores', () => {
  const beginIdx = deleteFnSrc.indexOf("rpc('begin_account_deletion'");
  const removeIdx = deleteFnSrc.indexOf('.remove(batch)');
  const prepIdx = deleteFnSrc.indexOf("rpc('prepare_account_deletion'");
  const delAuthIdx = deleteFnSrc.indexOf('auth.admin.deleteUser');

  assert.ok(beginIdx > -1 && removeIdx > beginIdx, 'begin_account_deletion debe correr antes de remove');
  assert.ok(prepIdx > removeIdx, 'prepare_account_deletion debe correr después de remove');
  assert.ok(delAuthIdx > prepIdx, 'deleteUser debe correr después de prepare_account_deletion');
  const storageBlock = deleteFnSrc.slice(beginIdx, prepIdx);
  assert.ok(!storageBlock.includes('.catch(() => null)'), 'no debe ignorar errores de Storage');
  assert.ok(deleteFnSrc.includes('if (removeError)'), 'debe comprobar removeError');
  assert.ok(deleteFnSrc.includes("prepError.code === '40001'"), 'debe devolver conflicto reintentable ante objetos nuevos');
  assert.ok(!deleteFnSrc.includes('entry.name.trim()'), 'no debe recortar espacios en claves de Storage');
  assert.ok(!deleteFnSrc.includes('entry.bucket_id.trim()'), 'no debe recortar espacios en identificadores de bucket');
  assert.ok(!deleteFnSrc.includes("name.includes('..')"), 'solo debe bloquear segmentos traversal');
  assert.ok(migration021Src.includes('references auth.users (id) on delete cascade'), 'limpieza atómica en cascada');
});

test('migraciones 019 y 020 cierran integridad de inventario, depósitos, eliminación y avisos', () => {
  assert.ok(migration019Src.includes('private.appointment_product_reservations'));
  assert.ok(migration019Src.includes('trg_00_guard_appointment_server_fields'));
  assert.ok(migration020Src.includes('deposit_receipt_version'));
  assert.ok(migration020Src.includes('p.shop_id = v_barber.shop_id'));
  assert.ok(migration020Src.includes('storage.objects.owner_id = a.client_id::text'));
  assert.ok(migration020Src.includes('storage.objects.owner_id = o.client_id::text'));
  assert.ok(migration020Src.includes('alter policy payment_receipts_update_own'));
  assert.ok(migration020Src.includes('alter policy payment_receipts_delete_own'));
  assert.ok(migration020Src.includes('update public.shop_clients'));
  assert.ok(migration020Src.includes("new.status = 'ready' and new.client_id is not null"));
  assert.ok(migration021Src.includes('where b.id = old.barber_id'), 'guard UPDATE usa OLD.barber_id');
  assert.ok(migration021Src.includes('coalesce(o.version, o.id::text) = v_appt.deposit_receipt_version'), 'verify valida versión viva en Storage');
  assert.ok(migration021Src.includes('deposit_receipt_image is null'), 'cliente no borra cita con comprobante');
  assert.ok(migration021Src.includes("preferred_cut = ''"), 'anonimiza preferred_cut en shop_clients');
  assert.ok(migration021Src.includes('client_review_note = null'), 'limpia client_review_note');
  assert.ok(migration021Src.includes('alter policy payment_receipts_insert_own'), 'bloquea subidas de cuentas suspendidas');
});

test('migración 022 cierra casos borde residuales de inventario, depósitos y eliminación', () => {
  assert.ok(migration022Src.includes('verified_by_rpc boolean not null default false'), 'marca reservas verificadas por RPC');
  assert.ok(migration022Src.includes('where verified_by_rpc = false'), 'elimina reservas heredadas no verificadas');
  assert.ok(migration022Src.includes('Servicio inválido para este establecimiento.'), 'rechaza service_items inválidos');
  assert.ok(migration022Src.includes('new.service_name := v_svc_name;'), 'normaliza service_name desde el catálogo');
  assert.ok(migration022Src.includes('for share;'), 'bloquea fila de comprobante durante verificación');
  assert.ok(migration022Src.includes('set deposit_receipt_version = coalesce(o.version, o.id::text)'), 'completa versiones heredadas de comprobantes');
  assert.ok(migration022Src.includes('and payment_reference is null'), 'impide borrar cita con referencia de depósito');
  assert.ok(migration022Src.includes('create or replace function private.can_upload_storage('), 'centraliza bloqueo de subidas');
  for (const policy of [
    'cut_images_insert_own',
    'cut_images_update_own',
    'shop_images_insert_own',
    'shop_images_update_own',
    'reference_images_insert_own',
    'reference_images_update_own',
    'payment_receipts_insert_own',
    'payment_receipts_update_own',
    'sub_receipts_insert_own',
    'sub_receipts_update_own',
  ]) {
    assert.ok(migration022Src.includes(`alter policy ${policy} on storage.objects`), `actualiza política ${policy}`);
  }
  assert.ok(!migration022Src.includes('btrim(p_raw)'), 'preserva espacios exactos en claves de Storage');
  assert.ok(migration022Src.includes('add column if not exists subject_user_id uuid'), 'rastrea usuario sujeto en notificaciones');
  assert.ok(!migration022Src.includes('position(nm in lower('), 'no usa coincidencia por subcadena de nombre');
  assert.ok(migration022Src.includes('private.anonymize_deleted_user_records('), 'modulariza anonimización');
  assert.ok(migration022Src.includes("where client_id is null\n      and client_name = 'Cuenta eliminada'"), 'limpia notas previas anonimizadas');
});

test('migración 023 bloquea service_name/duration_minutes, protege user_notifications y preserva ? en claves crudas', () => {
  assert.ok(migration023Src.includes('new.service_name is distinct from old.service_name'), 'bloquea cambio de service_name en UPDATE');
  assert.ok(migration023Src.includes('new.duration_minutes is distinct from old.duration_minutes'), 'bloquea cambio de duration_minutes en UPDATE');
  assert.ok(migration023Src.includes("strpos(p_raw, '/storage/v1/object/') > 0 or p_raw ~* '^https?://'"), 'solo recorta query/hash en URLs');
  assert.ok(migration023Src.includes('revoke update on public.user_notifications from authenticated;'), 'revoca UPDATE global en notificaciones');
  assert.ok(migration023Src.includes('grant update (read_at) on public.user_notifications to authenticated;'), 'permite UPDATE solo en read_at');
  assert.ok(migration023Src.includes("a.client_name = 'Cuenta eliminada'"), 'redacta notificaciones de citas ya anonimizadas');
  assert.ok(migration023Src.includes("o.client_name = 'Cuenta eliminada'"), 'redacta notificaciones de pedidos ya anonimizados');
});

test('migración 024, push Android/Edge y reglas UI cierran hallazgos restantes', () => {
  assert.ok(migration024Src.includes('idx_barbers_profile_id_unique'), 'garantiza estación única por cuenta');
  assert.ok(migration024Src.includes('trg_guard_barber_profile_link'), 'bloquea cambio directo de profile_id');
  assert.ok(migration024Src.includes('u.email_confirmed_at'), 'exige correo verificado de Auth');
  assert.ok(migration024Src.includes('new.shop_id := v_barber.shop_id;'), 'deriva shop_id del especialista');
  assert.ok(migration024Src.includes('before insert or update of barber_id, shop_id, owner_id'), 'revalida límite en traslados');
  assert.ok(migration024Src.includes('other.scheduled_at < v_new_end'), 'valida solape de intervalo completo');
  assert.ok(mobileNotifySrc.includes('if (markErr) throw markErr;'), 'reintenta si falla marcar evento procesado');
  assert.ok(mobileNotifySrc.includes('allowAnonymizedOwner'), 'resuelve participante en pedidos cancelados/vencidos');
  assert.ok(androidMessagingSrc.includes('case "order_ready" ->'), 'Android procesa avisos de pedidos');
  assert.ok(androidMessagingSrc.includes('.authority("pedido")'), 'Android enlaza a pedido');
  assert.ok(appComponentSrc.includes('pontejevi:\\/\\/pedido\\/'), 'deep link de pedido en app');
  assert.ok(storeSrc.includes('ownerId: barber.ownerId'), 'portafolio envía ownerId del dueño');
  assert.ok(!clientProfileHtml.includes('setPrimaryFavorite('), 'sin botón Principal duplicado en Perfil');
  assert.ok((clientShopHtml.match(/Ver tienda/g) ?? []).length === 1, 'un solo botón Ver tienda en perfil del local');
  assert.ok(clientHomeHtml.includes('perfil público del local'), 'aviso de privacidad en reseñas');
  assert.ok(clientStoreScss.includes('min-height: 48px;'), 'filtros de Tienda >= 48px');
  assert.ok(clientExploreScss.includes('min-height: 48px;'), 'acciones de Explorar >= 48px');
  assert.ok(proServicesHtml.includes('width:48px;height:48px'), 'botón borrar foto >= 48px');
  assert.ok(proManageScss.includes('.pj-edit-mini { min-height: 48px;'), 'controles de Gestión >= 48px');
});
