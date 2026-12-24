// 6-tier multi-plan entitlement catalog for Independent Barbers and Barbershops.

export type PlanTier =
  | 'barber_free'
  | 'barber_pro'
  | 'barber_store'
  | 'shop_essential'
  | 'shop_pro'
  | 'shop_multi';

export type PlanTrack = 'barber' | 'barbershop';

export interface PlanDefinition {
  tier: PlanTier;
  track: PlanTrack;
  name: string;
  shortBadge: string;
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
    name: 'Barbero Gratis',
    shortBadge: 'GRATIS',
    priceDopMonthly: 0,
    tagline: 'Para empezar tu estudio personal sin costo.',
    maxShops: 1,
    maxBarbers: 1,
    maxActiveServices: 6,
    maxShopPhotos: 1,
    maxClients: 25,
    historyDaysLimit: 7,
    hasStore: false,
    hasLoyalty: false,
    hasCommissions: false,
    hasExpenses: false,
    hasRebookingReminders: false,
    hasCsvExport: false,
    highlights: [
      '1 local o estudio · 1 barbero · máx. 6 cortes activos',
      '1 foto de portada · hasta 25 clientes · historial 7 días',
    ],
  },
  {
    tier: 'barber_pro',
    track: 'barber',
    name: 'Barbero Pro',
    shortBadge: 'PRO',
    priceDopMonthly: 490,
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
      'Cortes, clientes e historial ilimitados · 6 fotos de local',
      'Sellos de fidelidad y recordatorios por WhatsApp',
    ],
  },
  {
    tier: 'barber_store',
    track: 'barber',
    name: 'Barbero Tienda',
    shortBadge: 'TIENDA',
    priceDopMonthly: 890,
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
      'Todo Barbero Pro + Tienda de productos y categorías',
      'Control de stock, tickets mixtos, gastos y ganancia neta',
    ],
  },
  {
    tier: 'shop_essential',
    track: 'barbershop',
    name: 'Barbería Esencial',
    shortBadge: 'ESENCIAL',
    priceDopMonthly: 1290,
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
      '1 local · hasta 5 barberos · catálogo y clientes ilimitados',
      'Agenda unificada + comisiones y cierre de caja',
    ],
  },
  {
    tier: 'shop_pro',
    track: 'barbershop',
    name: 'Barbería Pro',
    shortBadge: 'BARBERÍA PRO',
    priceDopMonthly: 1990,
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
      'Hasta 3 locales y 15 barberos · tienda y categorías',
      'Comisiones, gastos, ganancia neta, sellos y WhatsApp',
    ],
  },
  {
    tier: 'shop_multi',
    track: 'barbershop',
    name: 'Barbería Multi-Local',
    shortBadge: 'MULTI-LOCAL',
    priceDopMonthly: 2990,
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
      'Locales, barberos, cortes y clientes ilimitados',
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
