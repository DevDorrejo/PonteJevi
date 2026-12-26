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

## Notificaciones Android de chat y turnos

Primero aplica las migraciones `013` a `015` en el entorno de prueba. El APK de ese entorno requiere la configuración Firebase correspondiente al identificador Android `com.pontejevi.app` y la URL y clave pública del proyecto Supabase de pruebas. Proporciona `android/app/google-services.json` al entorno de compilación. Los valores de la cuenta de servicio se cargan exclusivamente en los secretos de la función.

- `FCM_PROJECT_ID` identifica el proyecto de Firebase.
- `FCM_SERVICE_ACCOUNT` contiene el JSON de una cuenta autorizada para enviar mensajes a ese proyecto.
- `MOBILE_PUSH_DISPATCH_SECRET` autentica exclusivamente el despacho interno. Usa un valor aleatorio y guarda el mismo valor en Supabase Vault como `mobile_push_dispatch_secret`.
- Guarda en Vault la URL del endpoint de pruebas, incluido `/functions/v1/mobile-notifications`, como `mobile_push_dispatch_url`.
- Despliega `mobile-notifications` con `--no-verify-jwt`. La función verifica la sesión de Supabase durante el registro y la credencial restringida a la instalación para vista previa, respuesta y baja.

Programa el despacho en el servidor con Supabase Cron y `pg_net`. Empieza con la bandera `mobile_push` desactivada. La misma bandera controla la captura de eventos y el acceso desde el dispositivo.

```sql
select cron.schedule('pontejevi-mobile-push', '10 seconds', $job$
  select net.http_post(
    url := endpoint.decrypted_secret,
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || credential.decrypted_secret),
    body := '{"operation":"dispatch"}'::jsonb,
    timeout_milliseconds := 5000
  )
  from vault.decrypted_secrets endpoint
  cross join vault.decrypted_secrets credential
  where endpoint.name = 'mobile_push_dispatch_url'
    and credential.name = 'mobile_push_dispatch_secret'
    and exists (select 1 from public.app_config where id = 1 and feature_flags @> '{"mobile_push":true}');
$job$);
```

En el entorno de prueba, habilita `mobile_push` desde la configuración de la aplicación antes de registrar dispositivos. La función reintenta entregas temporales y retira tokens inválidos. Para detener el envío, desactiva la bandera. Revisa la antigüedad de los eventos pendientes, los reintentos y las entregas aceptadas por FCM de forma agregada. La aceptación por FCM y la presentación en el dispositivo son mediciones distintas.

### Verificación en un teléfono y una tableta

1. Con un cliente, un barbero independiente y un propietario con al menos dos sucursales, verifica alta, cambio de hora, cancelación, llamada a silla y chat. Prueba Wi-Fi y datos móviles, la app visible y en segundo plano, y el envío desde una notificación con la pantalla bloqueada.
2. Prueba que una respuesta pendiente se envíe una sola vez al recuperar conexión. Verifica la pérdida de permiso Android, rotación de token, cambio de cuenta y un cliente sin número disponible en el selector. Android vuelve a recibir avisos después de abrir manualmente una app detenida desde Ajustes.
3. En cada dispositivo compara tres repeticiones de inicio en frío, cinco minutos de navegación o agenda y quince minutos en segundo plano. Mantén la misma red, brillo y base de datos en las dos versiones. Registra bytes por UID de Android o del perfilador, solicitudes de la app, actividad de ubicación y latencia de un cambio en agenda. Comprueba que un cambio individual de turno no recargue el catálogo, tienda ni finanzas y que no haya rastreo periódico en reposo. Anota resultados por rol y modelo de dispositivo.
