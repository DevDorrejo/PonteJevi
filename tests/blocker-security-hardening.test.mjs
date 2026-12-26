import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const cloudSyncSrc = readFileSync('src/app/core/services/cloud-sync.service.ts', 'utf8');
const deleteFnSrc = readFileSync('supabase/functions/delete-account/index.ts', 'utf8');
const migration019Src = readFileSync('supabase/migrations/019_blocker_security_hardening.sql', 'utf8');
const migration020Src = readFileSync('supabase/migrations/020_close_reaudit_blockers.sql', 'utf8');
const migration021Src = readFileSync('supabase/migrations/021_final_blocker_closure.sql', 'utf8');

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
