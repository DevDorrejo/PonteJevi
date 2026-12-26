// 6-tier multi-plan entitlement catalog for Independent Barbers and Barbershops.

export type PlanTier =
  | 'barber_free'
  | 'barber_pro'
  | 'barber_store'
  | 'shop_essential'
  | 'shop_pro'
  | 'shop_multi';

export type PlanTrack = 'barber' | 'barbershop';
export type BillingCycle = 'monthly' | 'annual';

export const ANNUAL_MONTHS_CHARGED = 10;
export const FREE_TRIAL_DAYS = 30;
export const GRACE_PERIOD_DAYS = 3;
export const DEFAULT_USD_TO_DOP_RATE = 60;

export interface PlanDefinition {
  tier: PlanTier;
  track: PlanTrack;
  name: string;
  shortBadge: string;
  priceUsdMonthly: number;
  priceDopMonthly: number;
  tagline: string;
  maxShops: number | null;
  maxBarbers: number | null;
  maxActiveServices: number | null;
  maxShopPhotos: number;
  maxClients: number | null;
  historyDaysLimit: number | null;
  hasStore: boolean;
  hasLoyalty: boolean;
  hasCommissions: boolean;
  hasExpenses: boolean;
  hasRebookingReminders: boolean;
  hasCsvExport: boolean;
  highlights: string[];
}

export const PLAN_CATALOG: PlanDefinition[] = [
  {
    tier: 'barber_free',
    track: 'barber',
    name: 'Gratis · 1 Mes',
    shortBadge: 'GRATIS 30D',
    priceUsdMonthly: 0,
    priceDopMonthly: 0,
    tagline: 'Prueba gratis por 30 días (hasta 10 clientes).',
    maxShops: 1,
    maxBarbers: 1,
    maxActiveServices: 6,
    maxShopPhotos: 1,
    maxClients: 10,
    historyDaysLimit: 7,
    hasStore: false,
    hasLoyalty: false,
    hasCommissions: false,
    hasExpenses: false,
    hasRebookingReminders: false,
    hasCsvExport: false,
    highlights: [
      '1 local o estudio · 1 profesional · máx. 6 servicios activos',
      '1 foto de portada · hasta 10 clientes · historial 7 días',
    ],
  },
  {
    tier: 'barber_pro',
    track: 'barber',
    name: 'Independiente Pro',
    shortBadge: 'PRO',
    priceUsdMonthly: 9,
    priceDopMonthly: 540,
    tagline: 'Fideliza clientes y llena tu agenda sin límites.',
    maxShops: 1,
    maxBarbers: 1,
    maxActiveServices: null,
    maxShopPhotos: 6,
    maxClients: null,
    historyDaysLimit: null,
    hasStore: false,
    hasLoyalty: true,
    hasCommissions: false,
    hasExpenses: false,
    hasRebookingReminders: true,
    hasCsvExport: false,
    highlights: [
      'Servicios, clientes e historial ilimitados · 6 fotos de local',
      'Sellos de fidelidad y recordatorios por WhatsApp',
    ],
  },
  {
    tier: 'barber_store',
    track: 'barber',
    name: 'Independiente Tienda',
    shortBadge: 'TIENDA',
    priceUsdMonthly: 15,
    priceDopMonthly: 900,
    tagline: 'Vende productos y controla tu ganancia neta.',
    maxShops: 1,
    maxBarbers: 1,
    maxActiveServices: null,
    maxShopPhotos: 6,
    maxClients: null,
    historyDaysLimit: null,
    hasStore: true,
    hasLoyalty: true,
    hasCommissions: false,
    hasExpenses: true,
    hasRebookingReminders: true,
    hasCsvExport: false,
    highlights: [
      'Todo Independiente Pro + Tienda de productos y pedidos',
      'Control de stock, tickets mixtos, gastos y ganancia neta',
    ],
  },
  {
    tier: 'shop_essential',
    track: 'barbershop',
    name: 'Negocio Esencial',
    shortBadge: 'ESENCIAL',
    priceUsdMonthly: 22,
    priceDopMonthly: 1320,
    tagline: 'Organiza tu equipo y cierre de caja diario.',
    maxShops: 1,
    maxBarbers: 5,
    maxActiveServices: null,
    maxShopPhotos: 6,
    maxClients: null,
    historyDaysLimit: null,
    hasStore: false,
    hasLoyalty: false,
    hasCommissions: true,
    hasExpenses: false,
    hasRebookingReminders: false,
    hasCsvExport: false,
    highlights: [
      '1 local · hasta 5 especialistas · catálogo y clientes ilimitados',
      'Agenda unificada + comisiones y cierre de caja',
    ],
  },
  {
    tier: 'shop_pro',
    track: 'barbershop',
    name: 'Negocio Pro',
    shortBadge: 'NEGOCIO PRO',
    priceUsdMonthly: 35,
    priceDopMonthly: 2100,
    tagline: 'Tienda, fidelidad, gastos y hasta 3 sucursales.',
    maxShops: 3,
    maxBarbers: 15,
    maxActiveServices: null,
    maxShopPhotos: 6,
    maxClients: null,
    historyDaysLimit: null,
    hasStore: true,
    hasLoyalty: true,
    hasCommissions: true,
    hasExpenses: true,
    hasRebookingReminders: true,
    hasCsvExport: false,
    highlights: [
      'Hasta 3 locales y 15 especialistas · tienda y pedidos',
      'Comisiones, gastos, ganancia neta, sellos y WhatsApp',
    ],
  },
  {
    tier: 'shop_multi',
    track: 'barbershop',
    name: 'Negocio Multi-Local',
    shortBadge: 'MULTI-LOCAL',
    priceUsdMonthly: 49,
    priceDopMonthly: 2940,
    tagline: 'Cadenas y franquicias con analítica consolidada.',
    maxShops: null,
    maxBarbers: null,
    maxActiveServices: null,
    maxShopPhotos: 6,
    maxClients: null,
    historyDaysLimit: null,
    hasStore: true,
    hasLoyalty: true,
    hasCommissions: true,
    hasExpenses: true,
    hasRebookingReminders: true,
    hasCsvExport: true,
    highlights: [
      'Locales, especialistas, servicios y clientes ilimitados',
      'Todo desbloqueado + exportación de datos consolidada',
    ],
  },
];

export function normalizePlanTier(raw?: string | null): PlanTier {
  if (!raw) return 'barber_free';
  if (raw === 'free') return 'barber_free';
  if (raw === 'barbershop') return 'shop_pro';
  const match = PLAN_CATALOG.find((item) => item.tier === raw);
  return match ? match.tier : 'barber_free';
}

export function getPlanDefinition(tier?: string | null): PlanDefinition {
  const normalized = normalizePlanTier(tier);
  return PLAN_CATALOG.find((item) => item.tier === normalized) ?? PLAN_CATALOG[0];
}

export function getPlansByTrack(track: PlanTrack): PlanDefinition[] {
  return PLAN_CATALOG.filter((item) => item.track === track);
}

export function getPlanPriceUsd(
  planOrTier: PlanDefinition | PlanTier,
  cycle: BillingCycle,
  discountPct = 0
): number {
  const plan = typeof planOrTier === 'string' ? getPlanDefinition(planOrTier) : planOrTier;
  if (plan.priceUsdMonthly <= 0) return 0;
  if (cycle === 'annual') {
    return plan.priceUsdMonthly * ANNUAL_MONTHS_CHARGED;
  }
  const safeDiscount = Math.min(90, Math.max(0, Math.round(discountPct)));
  return Math.round(plan.priceUsdMonthly * (100 - safeDiscount)) / 100;
}

export function getAnnualSavingsUsd(planOrTier: PlanDefinition | PlanTier): number {
  const plan = typeof planOrTier === 'string' ? getPlanDefinition(planOrTier) : planOrTier;
  return plan.priceUsdMonthly * (12 - ANNUAL_MONTHS_CHARGED);
}

export function convertUsdToDop(usd: number, rate = DEFAULT_USD_TO_DOP_RATE): number {
  const safeRate = rate > 0 ? rate : DEFAULT_USD_TO_DOP_RATE;
  return Math.round(Math.max(0, usd) * safeRate);
}

export function formatUsd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const formatted = Number.isInteger(safe) ? String(safe) : safe.toFixed(2);
  return `US$ ${formatted}`;
}
