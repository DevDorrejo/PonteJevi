import { BillingCycle, DEFAULT_USD_TO_DOP_RATE, PlanTier } from './plan.model';

export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'grace_period'
  | 'expired'
  | 'canceled';

export type SubscriptionProvider =
  | 'trial'
  | 'bank_transfer'
  | 'azul'
  | 'stripe'
  | 'google_play'
  | 'apple_iap'
  | 'admin_comp';

export type SubscriptionPaymentStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'refunded'
  | 'void';

export interface PlatformBillingSettings {
  id: number;
  promoEnabled: boolean;
  promoName: string;
  promoDiscountPct: number;
  promoEndsAt: string | null;
  promoMaxSlots: number | null;
  promoClaimedCount: number;
  usdToDopRate: number;
  updatedAt?: string;
}

export interface PlatformBankAccount {
  id: string;
  bankName: string;
  accountType: string;
  accountNumber: string;
  holderName: string;
  taxId?: string | null;
  whatsappNumber?: string | null;
  currency: 'DOP' | 'USD';
  active: boolean;
  sortOrder: number;
}

export interface SubscriptionRecord {
  id: string;
  userId: string;
  planTier: PlanTier;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  provider: SubscriptionProvider;
  priceUsdCents: number;
  lockedDiscountPct: number;
  promoLockedAt: string | null;
  promoLostAt: string | null;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  trialUsedAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  updatedAt?: string;
}

export interface SubscriptionPaymentRecord {
  id: string;
  userId: string;
  subscriptionId?: string | null;
  requestedPlanTier: PlanTier;
  billingCycle: BillingCycle;
  amountUsdCents: number;
  amountDopReference: number;
  exchangeRateUsed: number;
  discountPctApplied: number;
  provider: Exclude<SubscriptionProvider, 'trial'>;
  status: SubscriptionPaymentStatus;
  bankName?: string | null;
  referenceCode?: string | null;
  receiptPath?: string | null;
  payerNote?: string | null;
  reviewNote?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface AdminSubscriptionRow extends SubscriptionRecord {
  ownerName: string;
  ownerEmail: string;
  ownerPhone?: string | null;
  ownerRole: string;
}

export interface SubscriptionHealth {
  status: SubscriptionStatus;
  isPaywallLocked: boolean;
  isInGracePeriod: boolean;
  daysRemaining: number | null;
  graceDaysRemaining: number | null;
  hasLockedFoundingPromo: boolean;
  eligibleForFoundingPromo: boolean;
  effectiveMonthlyDiscountPct: number;
  showRenewalBanner: boolean;
  bannerSeverity: 'info' | 'warn' | 'danger' | null;
  bannerMessage: string | null;
}

export const DEFAULT_BILLING_SETTINGS: PlatformBillingSettings = {
  id: 1,
  promoEnabled: true,
  promoName: 'Oferta Fundadores · 50% permanente',
  promoDiscountPct: 50,
  promoEndsAt: null,
  promoMaxSlots: null,
  promoClaimedCount: 0,
  usdToDopRate: DEFAULT_USD_TO_DOP_RATE,
};

const MS_PER_DAY = 86_400_000;

export function isFoundingPromoAvailable(
  settings: PlatformBillingSettings,
  nowMs = Date.now()
): boolean {
  if (!settings.promoEnabled || settings.promoDiscountPct <= 0) {
    return false;
  }
  if (settings.promoEndsAt) {
    const endMs = Date.parse(settings.promoEndsAt);
    if (Number.isFinite(endMs) && nowMs > endMs) {
      return false;
    }
  }
  if (settings.promoMaxSlots !== null && settings.promoClaimedCount >= settings.promoMaxSlots) {
    return false;
  }
  return true;
}

export function computeSubscriptionHealth(
  sub: SubscriptionRecord | null,
  settings: PlatformBillingSettings = DEFAULT_BILLING_SETTINGS,
  nowMs = Date.now(),
  isSuperAdmin = false
): SubscriptionHealth {
  const promoOpen = isFoundingPromoAvailable(settings, nowMs);

  if (!sub) {
    return {
      status: 'trialing',
      isPaywallLocked: false,
      isInGracePeriod: false,
      daysRemaining: 30,
      graceDaysRemaining: null,
      hasLockedFoundingPromo: false,
      eligibleForFoundingPromo: promoOpen,
      effectiveMonthlyDiscountPct: promoOpen ? settings.promoDiscountPct : 0,
      showRenewalBanner: false,
      bannerSeverity: null,
      bannerMessage: null,
    };
  }

  const endIso = sub.status === 'trialing' ? (sub.trialEndsAt ?? sub.currentPeriodEnd) : sub.currentPeriodEnd;
  const endMs = endIso ? Date.parse(endIso) : NaN;
  const graceMs = sub.graceEndsAt
    ? Date.parse(sub.graceEndsAt)
    : Number.isFinite(endMs)
      ? endMs + 3 * MS_PER_DAY
      : NaN;

  let derivedStatus: SubscriptionStatus = sub.status;
  if (sub.status === 'trialing' || sub.status === 'active') {
    if (Number.isFinite(endMs) && nowMs > endMs) {
      derivedStatus = Number.isFinite(graceMs) && nowMs <= graceMs ? 'grace_period' : 'expired';
    }
  } else if (sub.status === 'grace_period') {
    if (Number.isFinite(graceMs) && nowMs > graceMs) {
      derivedStatus = 'expired';
    }
  }

  const isExpired = derivedStatus === 'expired' || derivedStatus === 'canceled';
  const isInGracePeriod = derivedStatus === 'grace_period';
  const isPaywallLocked = !isSuperAdmin && isExpired;

  const daysRemaining = Number.isFinite(endMs)
    ? Math.max(0, Math.ceil((endMs - nowMs) / MS_PER_DAY))
    : null;
  const graceDaysRemaining = Number.isFinite(graceMs)
    ? Math.max(0, Math.ceil((graceMs - nowMs) / MS_PER_DAY))
    : null;

  const hasLockedFoundingPromo = !isExpired && sub.lockedDiscountPct > 0;
  const eligibleForFoundingPromo = hasLockedFoundingPromo || promoOpen;
  const effectiveMonthlyDiscountPct = hasLockedFoundingPromo
    ? sub.lockedDiscountPct
    : promoOpen
      ? settings.promoDiscountPct
      : 0;

  let showRenewalBanner = false;
  let bannerSeverity: 'info' | 'warn' | 'danger' | null = null;
  let bannerMessage: string | null = null;

  if (isExpired) {
    showRenewalBanner = true;
    bannerSeverity = 'danger';
    bannerMessage = 'Tu suscripción venció. Renueva tu plan para reactivar tu agenda.';
  } else if (isInGracePeriod) {
    showRenewalBanner = true;
    bannerSeverity = 'danger';
    const dLabel = graceDaysRemaining === 1 ? '1 día' : `${graceDaysRemaining ?? 0} días`;
    bannerMessage = hasLockedFoundingPromo
      ? `Período de gracia: te quedan ${dLabel} para renovar y conservar tu ${sub.lockedDiscountPct}% permanente.`
      : `Período de gracia: te quedan ${dLabel} antes de pausar tu cuenta.`;
  } else if (derivedStatus === 'trialing' && daysRemaining !== null && daysRemaining <= 7) {
    showRenewalBanner = true;
    bannerSeverity = 'warn';
    const dLabel = daysRemaining === 1 ? '1 día' : `${daysRemaining} días`;
    bannerMessage = promoOpen
      ? `Tu mes gratis termina en ${dLabel}. Suscríbete ahora con ${settings.promoDiscountPct}% permanente.`
      : `Tu mes gratis termina en ${dLabel}. Elige un plan para no perder acceso.`;
  } else if (derivedStatus === 'active' && daysRemaining !== null && daysRemaining <= 5) {
    showRenewalBanner = true;
    bannerSeverity = 'info';
    const dLabel = daysRemaining === 1 ? '1 día' : `${daysRemaining} días`;
    bannerMessage = `Tu plan se vence en ${dLabel}. Envía tu comprobante para renovar sin pausa.`;
  }

  return {
    status: derivedStatus,
    isPaywallLocked,
    isInGracePeriod,
    daysRemaining,
    graceDaysRemaining,
    hasLockedFoundingPromo,
    eligibleForFoundingPromo,
    effectiveMonthlyDiscountPct,
    showRenewalBanner,
    bannerSeverity,
    bannerMessage,
  };
}
