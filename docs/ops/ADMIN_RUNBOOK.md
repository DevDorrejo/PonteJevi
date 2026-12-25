# Ponte Jevi — Admin & Operations Runbook

## 1. Super-Admin Bootstrap & Revocation

Admin access is controlled strictly by `auth.users.raw_app_meta_data.is_super_admin` (never `user_metadata`).

Grant super-admin to an existing user (run in Supabase SQL Editor as `postgres`):

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"is_super_admin": true}'::jsonb
where lower(email) = 'admin@pontejevi.app';
```

Revoke super-admin:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) - 'is_super_admin'
where lower(email) = 'former-admin@pontejevi.app';
```

After granting or revoking, the user must refresh their session (or sign out and back in) for the new JWT claim to take effect.

---

## 2. Database Migrations & Security Verification

Apply migrations in order (`005_subscriptions.sql` followed by `006_admin_ops_schema.sql`):

```bash
supabase db push
```

Verify RLS, foreign-key indexes, and function exposure:

```bash
supabase db advisors
```

Key security invariants to confirm:
- `public.admin_audit_logs` has zero `anon`/`authenticated` grants or policies (accessible exclusively via `service_role` in `admin-api`).
- `public.profiles` protects `plan_tier` (`trg_guard_profile_plan_tier`) and `account_status` (`trg_guard_profile_account_status`) from non-admin client updates.
- `public.admin_run_ops_maintenance()` has `EXECUTE` revoked from `PUBLIC`, `anon`, and `authenticated` (granted only to `service_role`).

---

## 3. Deploying Edge Functions & Optional Alert Webhooks

Deploy the audited admin gateway and optional alert relay:

```bash
supabase functions deploy admin-api --no-verify-jwt
supabase functions deploy ops-notify --no-verify-jwt
```

> Both functions enforce JWT verification directly against Supabase Auth inside `_shared/admin-auth.ts` (`admin-api` additionally enforces `app_metadata.is_super_admin === true`).

Optional secrets (set via `supabase secrets set`):
- `ADMIN_ALERT_WEBHOOK_URL`: Discord, Slack, or Telegram relay webhook URL. When unset, outbound alerts are a clean no-op.
- `REQUIRE_ADMIN_MFA`: Set to `true` **after** enrolling TOTP MFA on your super-admin account to enforce `aal2` on every `admin-api` request.
- `ADMIN_ALLOWED_ORIGIN`: Additional allowed web origin for CORS (e.g., staging domain).
- `PASSWORD_RESET_REDIRECT_URL`: Defaults to `https://pontejevi.app/auth`.
- `OPS_NOTIFY_SHARED_SECRET`: Optional bearer token if wiring Postgres database webhooks into `ops-notify`.

### Stripe Webhook Hardening Reminder

Before enabling live Stripe traffic on `supabase/functions/subscription-webhook/index.ts`, upgrade `verifyWebhookRequest()` from header presence check to full Stripe HMAC-SHA256 signature verification (`t=...,v1=...`) with timestamp tolerance.

---

## 4. Emergency Procedures

### Toggle Maintenance Mode if `/admin` is Unreachable

```sql
-- Enable maintenance mode immediately (Realtime broadcasts to connected clients)
update public.app_config
set maintenance_mode = true,
    maintenance_message = 'Estamos realizando mantenimiento de emergencia. Volvemos en minutos.'
where id = 1;

-- Disable maintenance mode
update public.app_config
set maintenance_mode = false
where id = 1;
```

### Force Android App Update

Update `min_android_version_code` in `/admin/config` (or `public.app_config`) to match the new `versionCode` in `android/app/build.gradle`. Devices below `min_android_version_code` see a blocking update modal; devices below `recommended_android_version_code` see a dismissible prompt.

### Run Subscription Reconciliation & Error Log Pruning Manually

Use the **"Ejecutar mantenimiento ahora"** button in `/admin/overview`, or run via SQL:

```sql
select public.admin_run_ops_maintenance();
```

### Troubleshooting a User Report

1. Open `/admin/support` and locate the user's ticket code (`PJ-YYYY-XXXX`).
2. Review the attached `DiagnosticSnapshot` (app version, platform, online status, subscription/paywall state, offline queue length, `lastSyncError`, and `recentErrorFingerprints`).
3. Click **Inspeccionar usuario** to jump to `/admin/users/:id` (read-only view of Auth metadata, subscription/payments/events, shops/barbers, recent appointments, error logs, tickets, and 5-bucket storage counts).
4. Cross-reference matching fingerprints in `/admin/diagnostics`, resolve once mitigated, and update the ticket status + internal notes.
