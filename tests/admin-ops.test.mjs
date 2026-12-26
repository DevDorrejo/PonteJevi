import '@angular/compiler';
import { createEnvironmentInjector } from '@angular/core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { of } from 'rxjs';
import {
  evaluateSuperAdminAccess,
  evaluateWebSuperAdminAccess,
} from '../src/app/core/guards/admin-access.guard.ts';
import {
  hasRecoveryParams,
  mapRecoveryErrorMessage,
  validateRecoveryPassword,
} from '../src/app/features/auth/auth-recovery.helpers.ts';
import {
  ALL_STORAGE_BUCKETS,
  buildErrorFingerprint,
  compareAndroidVersion,
  formatBytes,
  generateSupportTicketCode,
  groupErrorsByFingerprint,
  sanitizeDiagnosticContext,
  scrubSensitiveText,
  supportTicketOptions,
} from '../src/app/core/models/admin-ops.model.ts';
import { SelectivePreloadingStrategy } from '../src/app/core/services/selective-preloading.strategy.ts';
import { SupabaseService } from '../src/app/core/services/supabase.service.ts';
import { TelemetryService } from '../src/app/core/services/telemetry.service.ts';

test('show subscription support only for barbers and shop owners', () => {
  assert.deepEqual(supportTicketOptions('client').map((option) => option.value), [
    'bug', 'sync', 'account', 'abuse', 'other',
  ]);
  for (const role of ['barber', 'shop_owner']) {
    assert.deepEqual(supportTicketOptions(role).map((option) => option.value), [
      'bug', 'sync', 'account', 'abuse', 'billing', 'other',
    ]);
  }
});

test('compareAndroidVersion classifies required, recommended, and none accurately', () => {
  assert.equal(compareAndroidVersion(1, 2, 3), 'required');
  assert.equal(compareAndroidVersion(2, 2, 3), 'recommended');
  assert.equal(compareAndroidVersion(3, 2, 3), 'none');
  assert.equal(compareAndroidVersion(5, 2, 3), 'none');
  assert.equal(compareAndroidVersion(1, 1, 1), 'none');
});

test('scrubSensitiveText redacts JWTs, bearer tokens, query tokens, emails, and phones', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF1234567890';
  const raw = `Auth failed for user@example.com phone (809) 555-1234 Bearer secretToken12345 ?access_token=xyz999 ${jwt}`;
  const scrubbed = scrubSensitiveText(raw);

  assert.equal(scrubbed.includes('user@example.com'), false);
  assert.equal(scrubbed.includes('555-1234'), false);
  assert.equal(scrubbed.includes('secretToken12345'), false);
  assert.equal(scrubbed.includes('xyz999'), false);
  assert.equal(scrubbed.includes('eyJhbGci'), false);
  assert.match(scrubbed, /\[REDACTED_EMAIL\]/);
  assert.match(scrubbed, /\[REDACTED_PHONE\]/);
  assert.match(scrubbed, /\[REDACTED_TOKEN\]/);
  assert.match(scrubbed, /\[REDACTED_JWT\]/);
});

test('buildErrorFingerprint normalizes UUIDs and numbers for stable grouping', () => {
  const fp1 = buildErrorFingerprint(
    'sync',
    'Failed updating shop 123e4567-e89b-12d3-a456-426614174000 after 3 retries',
    '/pro/manage?tab=1'
  );
  const fp2 = buildErrorFingerprint(
    'sync',
    'Failed updating shop 999e4567-e89b-12d3-a456-426614174999 after 12 retries',
    '/pro/manage?tab=2'
  );
  assert.equal(fp1, fp2);
  assert.ok(fp1.startsWith('sync:'));
});

test('sanitizeDiagnosticContext redacts sensitive keys and truncates arrays', () => {
  const clean = sanitizeDiagnosticContext({
    accessToken: 'top-secret',
    password: '123',
    route: '/pro/queue',
    note: 'contact admin@test.com',
    items: Array.from({ length: 15 }, (_, i) => `item-${i}`),
  });
  assert.equal(clean['accessToken'], '[REDACTED]');
  assert.equal(clean['password'], '[REDACTED]');
  assert.equal(clean['route'], '/pro/queue');
  assert.equal(clean['note'], 'contact [REDACTED_EMAIL]');
  assert.equal(Array.isArray(clean['items']) && clean['items'].length, 10);
});

test('groupErrorsByFingerprint aggregates counts, affected users, and latest timestamp', () => {
  const groups = groupErrorsByFingerprint([
    {
      id: '1',
      userId: 'u1',
      fingerprint: 'sync:aaa',
      severity: 'error',
      source: 'sync',
      message: 'Sync timeout',
      stack: null,
      route: '/pro/queue',
      platform: 'android',
      appVersion: '1.0.0',
      context: {},
      resolvedAt: null,
      resolvedBy: null,
      createdAt: '2026-12-24T10:00:00Z',
    },
    {
      id: '2',
      userId: 'u2',
      fingerprint: 'sync:aaa',
      severity: 'error',
      source: 'sync',
      message: 'Sync timeout',
      stack: null,
      route: '/pro/queue',
      platform: 'android',
      appVersion: '1.0.0',
      context: {},
      resolvedAt: '2026-12-24T12:00:00Z',
      resolvedBy: 'admin',
      createdAt: '2026-12-24T11:00:00Z',
    },
  ]);

  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].affectedUsers, 2);
  assert.equal(groups[0].unresolvedCount, 1);
  assert.equal(groups[0].latestAt, '2026-12-24T11:00:00Z');
});

test('generateSupportTicketCode and formatBytes produce expected formatting', () => {
  assert.equal(generateSupportTicketCode(new Date('2026-12-25T00:00:00Z'), 42), 'PJ-2026-0042');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.0 MB');
  assert.equal(ALL_STORAGE_BUCKETS.includes('subscription-receipts'), true);
  assert.equal(ALL_STORAGE_BUCKETS.length, 5);
});

test('Admin access guards enforce auth, super-admin role, and web-only ops isolation', () => {
  assert.equal(
    evaluateSuperAdminAccess({
      isAuthenticated: false,
      isSuperAdmin: true,
      isProUser: true,
      isNativePlatform: false,
    }),
    '/auth'
  );
  assert.equal(
    evaluateSuperAdminAccess({
      isAuthenticated: true,
      isSuperAdmin: false,
      isProUser: false,
      isNativePlatform: false,
    }),
    '/client/home'
  );
  assert.equal(
    evaluateSuperAdminAccess({
      isAuthenticated: true,
      isSuperAdmin: true,
      isProUser: true,
      isNativePlatform: true,
    }),
    true
  );

  // Desktop ops routes redirect native Android super-admins to /admin/subscriptions
  assert.equal(
    evaluateWebSuperAdminAccess({
      isAuthenticated: true,
      isSuperAdmin: true,
      isProUser: true,
      isNativePlatform: true,
    }),
    '/admin/subscriptions'
  );
  assert.equal(
    evaluateWebSuperAdminAccess({
      isAuthenticated: true,
      isSuperAdmin: true,
      isProUser: true,
      isNativePlatform: false,
    }),
    true
  );
});

test('SelectivePreloadingStrategy skips routes with data.preload === false', () => {
  const strategy = new SelectivePreloadingStrategy();
  let loadedAdmin = false;
  let loadedClient = false;

  strategy.preload({ path: 'admin', data: { preload: false } }, () => {
    loadedAdmin = true;
    return of('admin');
  });
  strategy.preload({ path: 'client/home' }, () => {
    loadedClient = true;
    return of('client');
  });

  assert.equal(loadedAdmin, false);
  assert.equal(loadedClient, true);
});

test('TelemetryService deduplicates within 60s and rate-limits at 20 events/minute', () => {
  const injector = createEnvironmentInjector([
    TelemetryService,
    { provide: SupabaseService, useValue: { client: null, isCloudReady: () => false } },
  ]);
  const telemetry = injector.get(TelemetryService);

  const t0 = 1_700_000_000_000;
  assert.equal(telemetry.shouldEmit('sync:dup', t0), true);
  assert.equal(telemetry.shouldEmit('sync:dup', t0 + 10_000), false);
  assert.equal(telemetry.shouldEmit('sync:dup', t0 + 61_000), true);

  // Fill up the 20/min window starting at t1 (>60s after t0 + 61_000)
  const t1 = t0 + 130_000;
  for (let i = 0; i < 20; i += 1) {
    assert.equal(telemetry.shouldEmit(`angular:fp-${i}`, t1 + i), true);
  }
  assert.equal(telemetry.shouldEmit('angular:fp-overflow', t1 + 500), false);
});

test('Migration 006 and admin-api enforce RLS, audit immutability, and server-side super-admin checks', () => {
  const sql = fs.readFileSync('supabase/migrations/006_admin_ops_schema.sql', 'utf8');
  assert.match(sql, /alter table public\.admin_audit_logs enable row level security/i);
  assert.match(sql, /revoke all on public\.admin_audit_logs from anon, authenticated/i);
  assert.match(sql, /alter table public\.app_config enable row level security/i);
  assert.match(sql, /alter table public\.app_error_logs enable row level security/i);
  assert.match(sql, /alter table public\.support_tickets enable row level security/i);
  assert.match(sql, /alter table public\.marketing_leads enable row level security/i);
  assert.match(
    sql,
    /revoke execute on function public\.admin_run_ops_maintenance\(\) from public, anon, authenticated/i
  );

  const adminAuth = fs.readFileSync('supabase/functions/_shared/admin-auth.ts', 'utf8');
  assert.match(adminAuth, /serviceClient\.auth\.getUser\(jwt\)/);
  assert.match(adminAuth, /app_metadata\?\.\['is_super_admin'\] === true/);
  assert.match(adminAuth, /'https:\/\/localhost'/);

  const adminApi = fs.readFileSync('supabase/functions/admin-api/index.ts', 'utf8');
  assert.match(adminApi, /cannot_suspend_self/);
  assert.match(adminApi, /audit_reason_required/);
  assert.match(adminApi, /subscription-receipts/);
  assert.match(adminApi, /admin_revoke_user_sessions/);
  assert.doesNotMatch(adminApi, /auth\.admin\.signOut\(targetUserId/);

  const mig010 = fs.readFileSync('supabase/migrations/010_support_session_security_fixes.sql', 'utf8');
  assert.match(mig010, /revoke select on public\.support_tickets from authenticated/i);
  assert.doesNotMatch(mig010, /grant select \([^)]*admin_notes/i);
  assert.match(
    mig010,
    /revoke execute on function public\.admin_revoke_user_sessions\(uuid\) from public, anon, authenticated/i
  );
});

test('Password recovery helpers validate passwords, params, and error messages', () => {
  assert.equal(validateRecoveryPassword('short', 'short'), 'La nueva contraseña debe tener al menos 8 caracteres.');
  assert.equal(validateRecoveryPassword('password123', 'password456'), 'Las contraseñas no coinciden.');
  assert.equal(validateRecoveryPassword('password123', 'password123'), null);

  assert.equal(hasRecoveryParams('?code=abc123', ''), true);
  assert.equal(hasRecoveryParams('', '#access_token=tok&type=recovery'), true);
  assert.equal(hasRecoveryParams('?token_hash=xyz&type=recovery', ''), true);
  assert.equal(hasRecoveryParams('?foo=bar', '#section'), false);

  assert.match(mapRecoveryErrorMessage('New password should be different from the old password'), /distinta/i);
  assert.match(mapRecoveryErrorMessage('weak_password'), /débil/i);
  assert.match(mapRecoveryErrorMessage('OTP expired'), /expiró/i);
});

test('Migration 011, admin-auth, admin-api, and routes align MFA and password recovery', () => {
  const mig011 = fs.readFileSync('supabase/migrations/011_admin_mfa_billing_alignment.sql', 'utf8');
  assert.match(mig011, /add column if not exists require_admin_mfa boolean not null default false/i);
  assert.match(mig011, /create or replace function private\.is_admin_mfa_satisfied\(\)/i);
  assert.match(
    mig011,
    /revoke all on function private\.is_admin_mfa_satisfied\(\) from public, anon/i
  );
  assert.match(mig011, /mfa_aal2_required/i);
  assert.match(mig011, /platform_billing_settings_update_admin/i);
  assert.match(mig011, /platform_bank_accounts_insert_admin/i);
  assert.match(mig011, /subscription_payments_update_admin/i);

  const adminAuth = fs.readFileSync('supabase/functions/_shared/admin-auth.ts', 'utf8');
  assert.match(adminAuth, /require_admin_mfa/);
  assert.match(adminAuth, /hasVerifiedFactor/);
  assert.match(adminAuth, /mfa_aal2_required/);
  assert.match(adminAuth, /mfa_config_unavailable/);

  const mig012 = fs.readFileSync('supabase/migrations/012_admin_mfa_read_alignment.sql', 'utf8');
  assert.match(mig012, /subscriptions_select_scoped/i);
  assert.match(mig012, /subscription_payments_select_scoped/i);
  assert.match(mig012, /sub_receipts_select_scoped/i);

  const recoveryPage = fs.readFileSync('src/app/features/auth/auth-recovery.page.ts', 'utf8');
  assert.match(recoveryPage, /setSession/);
  assert.match(recoveryPage, /challengeAndVerify/);
  assert.match(recoveryPage, /isNativeVerified/);

  const adminApi = fs.readFileSync('supabase/functions/admin-api/index.ts', 'utf8');
  assert.match(adminApi, /https:\/\/pontejevi\.app\/auth\/recovery/);
  assert.match(adminApi, /mfa_aal2_required_to_enable/);

  const routes = fs.readFileSync('src/app/app.routes.ts', 'utf8');
  assert.match(routes, /path:\s*'auth\/recovery'/);
});

test('Web Google Identity Services headers and nonce-verified ID token sign-in are configured', () => {
  const headers = fs.readFileSync('src/_headers', 'utf8');
  assert.match(headers, /Cross-Origin-Opener-Policy:\s*same-origin-allow-popups/);
  assert.match(headers, /https:\/\/accounts\.google\.com\/gsi\/client/);
  assert.match(headers, /https:\/\/accounts\.google\.com\/gsi\//);

  const authProvider = fs.readFileSync('src/app/core/services/auth-provider.service.ts', 'utf8');
  assert.match(authProvider, /renderWebGoogleButton/);
  assert.match(authProvider, /signInWithIdToken/);
  assert.match(authProvider, /generateNoncePair/);
});
