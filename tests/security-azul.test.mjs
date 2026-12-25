import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { normalizeHttpsPaymentLink } from '../src/app/core/models/barber.model.ts';

test('normalizeHttpsPaymentLink accepts valid HTTPS AZUL/card links and rejects unsafe URLs', () => {
  assert.equal(
    normalizeHttpsPaymentLink('https://pagos.azul.com.do/pago/mi-barberia'),
    'https://pagos.azul.com.do/pago/mi-barberia'
  );
  assert.equal(
    normalizeHttpsPaymentLink('  https://pruebas.azul.com.do/PaymentPage?id=123  '),
    'https://pruebas.azul.com.do/PaymentPage?id=123'
  );
  assert.equal(normalizeHttpsPaymentLink('http://pagos.azul.com.do/pago/test'), undefined);
  assert.equal(normalizeHttpsPaymentLink('javascript:alert(1)'), undefined);
  assert.equal(normalizeHttpsPaymentLink('data:text/html,<script>alert(1)</script>'), undefined);
  assert.equal(normalizeHttpsPaymentLink('https://user:pass@pagos.azul.com.do/pago'), undefined);
  assert.equal(normalizeHttpsPaymentLink(''), undefined);
  assert.equal(normalizeHttpsPaymentLink('https://pagos.azul.com.do/' + 'a'.repeat(500)), undefined);
});

test('Edge Functions enforce cryptographic AZUL/Stripe webhook verification, scoped CORS, and ops-notify limits', () => {
  const webhook = fs.readFileSync('supabase/functions/subscription-webhook/index.ts', 'utf8');
  assert.match(webhook, /AZUL_AUTH_KEY/);
  assert.match(webhook, /verifyAzulSignature/);
  assert.match(webhook, /verifyStripeSignature/);
  assert.match(webhook, /computeHmacHex\('SHA-512'/);
  assert.match(webhook, /computeHmacHex\('SHA-256'/);
  assert.match(webhook, /timingSafeEqual/);
  assert.match(webhook, /UUID_RE/);
  assert.match(webhook, /duplicate:\s*true/);
  assert.doesNotMatch(webhook, /return Boolean\(sig && secret\)/);

  const adminAuth = fs.readFileSync('supabase/functions/_shared/admin-auth.ts', 'utf8');
  assert.match(adminAuth, /export function timingSafeEqual/);
  assert.doesNotMatch(adminAuth, /\/\^https:\\\/\\\/\[a-z0-9-\]\+\\\.pages\\\.dev\$\/i/);
  assert.match(adminAuth, /ponte-\?jevi/);

  const opsNotify = fs.readFileSync('supabase/functions/ops-notify/index.ts', 'utf8');
  assert.match(opsNotify, /timingSafeEqual/);
  assert.match(opsNotify, /USER_ALLOWED_KINDS/);
  assert.match(opsNotify, /forbidden_notification_kind/);
  assert.match(opsNotify, /rate_limit_exceeded/);

  const mig009 = fs.readFileSync('supabase/migrations/009_azul_payments_and_security.sql', 'utf8');
  assert.match(mig009, /card_payment_link/);
  assert.match(mig009, /shops_card_payment_link_https_check/);
  assert.match(mig009, /'azul'/);
  assert.match(mig009, /idx_subscription_events_external_event_id_unique/);
});

test('Web headers, landing DOM rendering, and Android release manifest enforce P1 security controls', () => {
  const appHeaders = fs.readFileSync('src/_headers', 'utf8');
  assert.match(appHeaders, /Content-Security-Policy-Report-Only:/);
  assert.match(appHeaders, /frame-ancestors 'none'/);

  const landingHeaders = fs.readFileSync('landing/_headers', 'utf8');
  assert.match(landingHeaders, /Content-Security-Policy:/);
  assert.match(landingHeaders, /script-src 'self'/);
  assert.match(landingHeaders, /frame-ancestors 'none'/);

  const landingJs = fs.readFileSync('landing/app.js', 'utf8');
  assert.doesNotMatch(landingJs, /el\.innerHTML\s*=\s*val/);

  const manifest = fs.readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:fullBackupContent="@xml\/backup_rules"/);
  assert.match(manifest, /android:dataExtractionRules="@xml\/data_extraction_rules"/);

  const gradle = fs.readFileSync('android/app/build.gradle', 'utf8');
  assert.match(gradle, /minifyEnabled true/);
  assert.match(gradle, /shrinkResources true/);

  const proguard = fs.readFileSync('android/app/proguard-rules.pro', 'utf8');
  assert.match(proguard, /com\.getcapacitor\.Plugin/);
  assert.match(proguard, /androidx\.credentials\.\*\*/);
});
