-- Ponte Jevi - Migration 009 (AZUL Payment Gateway, Shop Card Payment Links & Webhook Idempotency)
-- Adds:
--   1. shops.card_payment_link (HTTPS-only link for AZUL / card payment links at checkout)
--   2. 'azul' provider support in subscriptions and subscription_payments
--   3. Unique partial index on subscription_events external_event_id for webhook replay protection

-- ---------------------------------------------------------------------------
-- 1. Shop card / AZUL payment link (validated HTTPS-only at DB layer)
-- ---------------------------------------------------------------------------

alter table public.shops
  add column if not exists card_payment_link text;

alter table public.shops
  drop constraint if exists shops_card_payment_link_https_check;

alter table public.shops
  add constraint shops_card_payment_link_https_check
  check (
    card_payment_link is null
    or (
      char_length(btrim(card_payment_link)) between 10 and 500
      and btrim(card_payment_link) ~* '^https://'
    )
  );

-- ---------------------------------------------------------------------------
-- 2. Add 'azul' as a first-class subscription payment provider
-- ---------------------------------------------------------------------------

alter table public.subscriptions
  drop constraint if exists subscriptions_provider_check;

alter table public.subscriptions
  add constraint subscriptions_provider_check
  check (provider in ('trial', 'bank_transfer', 'azul', 'stripe', 'google_play', 'apple_iap', 'admin_comp'));

alter table public.subscription_payments
  drop constraint if exists subscription_payments_provider_check;

alter table public.subscription_payments
  add constraint subscription_payments_provider_check
  check (provider in ('bank_transfer', 'azul', 'stripe', 'google_play', 'apple_iap', 'admin_comp'));

-- ---------------------------------------------------------------------------
-- 3. Webhook idempotency unique partial index on external_event_id
-- ---------------------------------------------------------------------------

create unique index if not exists idx_subscription_events_external_event_id_unique
  on public.subscription_events ((metadata ->> 'external_event_id'))
  where (metadata ->> 'external_event_id') is not null
    and char_length(btrim(metadata ->> 'external_event_id')) > 0;
