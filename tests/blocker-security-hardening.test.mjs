import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const cloudSyncSrc = readFileSync('src/app/core/services/cloud-sync.service.ts', 'utf8');
const deleteFnSrc = readFileSync('supabase/functions/delete-account/index.ts', 'utf8');
const migration019Src = readFileSync('supabase/migrations/019_blocker_security_hardening.sql', 'utf8');

test('saveAppointment no envía ni actualiza campos protegidos de depósito o reserva', () => {
  const start = cloudSyncSrc.indexOf('async saveAppointment(');
  assert.ok(start > -1, 'saveAppointment debe existir');
  const body = cloudSyncSrc.slice(start, start + 3500);
  assert.ok(!body.includes('deposit_paid_dop:'), 'no debe escribir deposit_paid_dop');
  assert.ok(!body.includes('deposit_receipt_image:'), 'no debe escribir deposit_receipt_image');
  assert.ok(!body.includes('deposit_verified:'), 'no debe escribir deposit_verified');
  assert.ok(!body.includes('products_stock_reserved:'), 'no debe escribir products_stock_reserved');
  assert.ok(body.includes('protectedFields'), 'debe excluir campos protegidos en updates');
  assert.ok(body.includes("'deposit_required_dop'"), 'debe excluir deposit_required_dop en updates');
});

test('delete-account ejecuta limpieza de Storage antes de anonimizar y verifica errores', () => {
  const beginIdx = deleteFnSrc.indexOf("rpc('begin_account_deletion'");
  const removeIdx = deleteFnSrc.indexOf('.remove(batch)');
  const prepIdx = deleteFnSrc.indexOf("rpc('prepare_account_deletion'");
  const delAuthIdx = deleteFnSrc.indexOf('auth.admin.deleteUser');
  const completeIdx = deleteFnSrc.indexOf("rpc('complete_account_deletion'");

  assert.ok(beginIdx > -1 && removeIdx > beginIdx, 'begin_account_deletion debe correr antes de remove');
  assert.ok(prepIdx > removeIdx, 'prepare_account_deletion debe correr después de remove');
  assert.ok(delAuthIdx > prepIdx, 'deleteUser debe correr después de prepare_account_deletion');
  assert.ok(completeIdx > delAuthIdx, 'complete_account_deletion debe correr después de deleteUser');
  const storageBlock = deleteFnSrc.slice(beginIdx, prepIdx);
  assert.ok(!storageBlock.includes('.catch(() => null)'), 'no debe ignorar errores de Storage');
  assert.ok(deleteFnSrc.includes('if (removeError)'), 'debe comprobar removeError');
  assert.ok(deleteFnSrc.includes("prepError.code === '40001'"), 'debe devolver conflicto reintentable ante objetos nuevos');
});

test('migración 019 define tablas y guardias para los tres bloqueantes', () => {
  assert.ok(migration019Src.includes('private.appointment_product_reservations'));
  assert.ok(migration019Src.includes('trg_00_guard_appointment_server_fields'));
  assert.ok(migration019Src.includes("(storage.foldername(storage.objects.name))[1] = a.client_id::text"));
  assert.ok(migration019Src.includes("(storage.foldername(storage.objects.name))[1] = o.client_id::text"));
  assert.ok(migration019Src.includes('private.account_deletion_requests'));
  assert.ok(migration019Src.includes('private.extract_storage_object_key'));
  assert.ok(migration019Src.includes('v_order.client_id is distinct from v_uid'));
});
