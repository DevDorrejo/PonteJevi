import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isStaffBarberProfile,
  normalizeInviteCode,
} from '../src/app/core/models/barber.model.ts';

test('distingue personal vinculado de propietario de negocio', () => {
  const ownerId = 'owner-1';
  const staffId = 'staff-1';

  assert.equal(isStaffBarberProfile({ ownerId, profileId: ownerId }, ownerId), false);
  assert.equal(isStaffBarberProfile({ ownerId, profileId: null }, staffId), false);
  assert.equal(isStaffBarberProfile({ ownerId, profileId: staffId }, staffId), true);
  assert.equal(isStaffBarberProfile({ ownerId, profileId: staffId }, 'other-user'), false);
  assert.equal(isStaffBarberProfile(null, staffId), false);
});

test('normaliza códigos de invitación de personal', () => {
  assert.equal(normalizeInviteCode(' ab-12 cd34 '), 'AB12CD34');
  assert.equal(normalizeInviteCode(''), '');
  assert.equal(normalizeInviteCode(null), '');
});
