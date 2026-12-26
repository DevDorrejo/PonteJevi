// Vertical domain configuration for barbershops, women's beauty salons, and unisex businesses.

import type { CutPreset } from './barber.model';

export type BusinessType = 'barbershop' | 'salon' | 'unisex';
export type ServicePriceType = 'fixed' | 'from' | 'quote';

export interface VerticalCopy {
  type: BusinessType;
  verticalBadge: string;
  businessNoun: string;
  businessPlural: string;
  specialistNoun: string;
  specialistPlural: string;
  serviceNoun: string;
  servicePlural: string;
  stationNoun: string;
  manageTitle: string;
  servicesTitle: string;
  addSpecialistLabel: string;
  addServiceLabel: string;
  placeholderShopName: string;
  placeholderServiceName: string;
  placeholderSpecialty: string;
  serviceCatalogTab: string;
  trustedLabel: string;
}

const VERTICAL_COPY_MAP: Record<BusinessType, VerticalCopy> = {
  barbershop: {
    type: 'barbershop',
    verticalBadge: 'Barbería',
    businessNoun: 'Barbería',
    businessPlural: 'Barberías',
    specialistNoun: 'Barbero',
    specialistPlural: 'Barberos',
    serviceNoun: 'Corte',
    servicePlural: 'Cortes',
    stationNoun: 'Silla',
    manageTitle: 'Barbería',
    servicesTitle: 'Mis cortes',
    addSpecialistLabel: 'Agregar barbero',
    addServiceLabel: 'Agregar corte',
    placeholderShopName: 'Barbería El Clásico',
    placeholderServiceName: 'Ej. Skin Fade + Barba',
    placeholderSpecialty: 'Cortes y barba',
    serviceCatalogTab: 'Catálogo',
    trustedLabel: 'Mi barbero de confianza',
  },
  salon: {
    type: 'salon',
    verticalBadge: 'Salón de belleza',
    businessNoun: 'Salón',
    businessPlural: 'Salones',
    specialistNoun: 'Estilista',
    specialistPlural: 'Estilistas',
    serviceNoun: 'Servicio',
    servicePlural: 'Servicios',
    stationNoun: 'Estación',
    manageTitle: 'Salón',
    servicesTitle: 'Mis servicios',
    addSpecialistLabel: 'Agregar estilista',
    addServiceLabel: 'Agregar servicio',
    placeholderShopName: 'Salón Bella Vista',
    placeholderServiceName: 'Ej. Lavado y Blower',
    placeholderSpecialty: 'Color, blower y tratamientos',
    serviceCatalogTab: 'Servicios',
    trustedLabel: 'Mi estilista de confianza',
  },
  unisex: {
    type: 'unisex',
    verticalBadge: 'Salón y Barbería',
    businessNoun: 'Salón y Barbería',
    businessPlural: 'Salones y Barberías',
    specialistNoun: 'Especialista',
    specialistPlural: 'Equipo',
    serviceNoun: 'Servicio',
    servicePlural: 'Servicios',
    stationNoun: 'Estación',
    manageTitle: 'Negocio',
    servicesTitle: 'Mis servicios',
    addSpecialistLabel: 'Agregar especialista',
    addServiceLabel: 'Agregar servicio',
    placeholderShopName: 'Studio Estilo Unisex',
    placeholderServiceName: 'Ej. Corte, Blower o Fade',
    placeholderSpecialty: 'Cortes, color y estilismo',
    serviceCatalogTab: 'Servicios',
    trustedLabel: 'Mi profesional de confianza',
  },
};

export function normalizeBusinessType(raw?: string | null): BusinessType {
  if (raw === 'salon' || raw === 'unisex') return raw;
  return 'barbershop';
}

export function normalizeServicePriceType(raw?: string | null): ServicePriceType {
  if (raw === 'from' || raw === 'quote') return raw;
  return 'fixed';
}

export function getVerticalCopy(type?: BusinessType | null): VerticalCopy {
  return VERTICAL_COPY_MAP[normalizeBusinessType(type)];
}

export const BARBER_SERVICE_PRESETS: CutPreset[] = [
  {
    key: 'skin-fade',
    label: 'Skin Fade',
    category: 'Corte',
    imageUrl: 'assets/cuts/skin-fade.svg',
    suggestedDuration: 35,
    suggestedPriceDop: 550,
  },
  {
    key: 'low-taper',
    label: 'Low Taper',
    category: 'Corte',
    imageUrl: 'assets/cuts/low-taper.svg',
    suggestedDuration: 35,
    suggestedPriceDop: 500,
  },
  {
    key: 'mid-fade-barba',
    label: 'Fade + Barba',
    category: 'Corte y Barba',
    imageUrl: 'assets/cuts/mid-fade-barba.svg',
    suggestedDuration: 45,
    suggestedPriceDop: 750,
  },
  {
    key: 'corte-clasico',
    label: 'Corte Clásico',
    category: 'Corte',
    imageUrl: 'assets/cuts/corte-clasico.svg',
    suggestedDuration: 30,
    suggestedPriceDop: 500,
  },
  {
    key: 'barba-navaja',
    label: 'Barba a Navaja',
    category: 'Barba',
    imageUrl: 'assets/cuts/barba-navaja.svg',
    suggestedDuration: 20,
    suggestedPriceDop: 350,
  },
  {
    key: 'cejas-perfilado',
    label: 'Cejas & Línea',
    category: 'Perfilado',
    imageUrl: 'assets/cuts/cejas-perfilado.svg',
    suggestedDuration: 15,
    suggestedPriceDop: 250,
  },
];

export const SALON_SERVICE_PRESETS: CutPreset[] = [
  {
    key: 'lavado-blower',
    label: 'Lavado y Blower',
    category: 'Peinado',
    imageUrl: 'assets/cuts/salon-blower.svg',
    suggestedDuration: 60,
    suggestedPriceDop: 800,
  },
  {
    key: 'corte-dama',
    label: 'Corte de dama',
    category: 'Corte',
    imageUrl: 'assets/cuts/salon-blower.svg',
    suggestedDuration: 45,
    suggestedPriceDop: 900,
  },
  {
    key: 'tinte-completo',
    label: 'Tinte completo',
    category: 'Color',
    imageUrl: 'assets/cuts/salon-color.svg',
    suggestedDuration: 120,
    suggestedPriceDop: 2200,
  },
  {
    key: 'balayage-mechas',
    label: 'Balayage / Mechas',
    category: 'Color',
    imageUrl: 'assets/cuts/salon-color.svg',
    suggestedDuration: 240,
    suggestedPriceDop: 4500,
  },
  {
    key: 'keratina-alisado',
    label: 'Keratina / Alisado',
    category: 'Tratamiento',
    imageUrl: 'assets/cuts/salon-blower.svg',
    suggestedDuration: 210,
    suggestedPriceDop: 3800,
  },
  {
    key: 'hidratacion-capilar',
    label: 'Hidratación capilar',
    category: 'Tratamiento',
    imageUrl: 'assets/cuts/salon-blower.svg',
    suggestedDuration: 50,
    suggestedPriceDop: 1200,
  },
  {
    key: 'manicura',
    label: 'Manicura',
    category: 'Uñas',
    imageUrl: 'assets/cuts/salon-nails.svg',
    suggestedDuration: 45,
    suggestedPriceDop: 600,
  },
  {
    key: 'pedicura',
    label: 'Pedicura',
    category: 'Uñas',
    imageUrl: 'assets/cuts/salon-nails.svg',
    suggestedDuration: 55,
    suggestedPriceDop: 750,
  },
  {
    key: 'unas-acrilicas-gel',
    label: 'Uñas acrílicas / Gel',
    category: 'Uñas',
    imageUrl: 'assets/cuts/salon-nails.svg',
    suggestedDuration: 90,
    suggestedPriceDop: 1500,
  },
  {
    key: 'cejas-pestanas',
    label: 'Cejas y Pestañas',
    category: 'Cejas y Pestañas',
    imageUrl: 'assets/cuts/salon-lashes.svg',
    suggestedDuration: 45,
    suggestedPriceDop: 900,
  },
  {
    key: 'peinado-maquillaje',
    label: 'Peinado / Maquillaje',
    category: 'Peinado',
    imageUrl: 'assets/cuts/salon-lashes.svg',
    suggestedDuration: 90,
    suggestedPriceDop: 2500,
  },
  {
    key: 'trenzas',
    label: 'Trenzas',
    category: 'Peinado',
    imageUrl: 'assets/cuts/salon-blower.svg',
    suggestedDuration: 240,
    suggestedPriceDop: 3000,
  },
];

export const ALL_SERVICE_PRESETS: CutPreset[] = [
  ...BARBER_SERVICE_PRESETS,
  ...SALON_SERVICE_PRESETS,
];

export function getServicePresetsForBusiness(type?: BusinessType | null): CutPreset[] {
  const normalized = normalizeBusinessType(type);
  if (normalized === 'salon') return SALON_SERVICE_PRESETS;
  if (normalized === 'unisex') return ALL_SERVICE_PRESETS;
  return BARBER_SERVICE_PRESETS;
}

export const DEFAULT_SALON_PRODUCT_CATEGORIES = [
  'Shampoo y Mascarillas',
  'Goteros y Aceites',
  'Protectores térmicos',
  'Uñas',
  'Accesorios',
];

export const DEFAULT_BARBER_PRODUCT_CATEGORIES = [
  'Pomadas',
  'Aceite de Barba',
  'Aftershave',
  'Herramientas',
];

export function formatServicePrice(priceDop: number, priceType: ServicePriceType = 'fixed'): string {
  const safe = Number.isFinite(priceDop) ? Math.max(0, Math.round(priceDop)) : 0;
  if (priceType === 'quote' || safe <= 0) {
    return 'Precio a convenir';
  }
  const formatted = safe.toLocaleString('en-US');
  if (priceType === 'from') {
    return `Desde RD$ ${formatted}`;
  }
  return `RD$ ${formatted}`;
}
