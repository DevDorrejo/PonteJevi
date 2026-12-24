// Core domain models for accounts, shops, barbers, cuts, clients, store, expenses, appointments, and chat.

import type { PlanTier } from './plan.model';
import type { ScheduleOverride } from './working-hours.model';
export {
  PLAN_CATALOG,
  getPlanDefinition,
  getPlansByTrack,
  normalizePlanTier,
} from './plan.model';
export type { PlanDefinition, PlanTier, PlanTrack } from './plan.model';
export type { ScheduleOverride } from './working-hours.model';

export type UserRole = 'client' | 'barber' | 'shop_owner';
export type AuthProvider = 'password' | 'google' | 'apple' | 'demo';
export type PaymentMethod = 'cash' | 'transfer' | 'card';

export interface HomeLocation {
  latitude: number;
  longitude: number;
  address?: string;
  district?: string;
}
export type BarberKind = 'barbershop' | 'independent';
export type SyncState = 'synced' | 'pending';

export type AppointmentStatus =
  | 'pending'
  | 'confirmed'
  | 'called'
  | 'in_service'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export const FREE_PLAN_MAX_ACTIVE_SERVICES = 6;
export const FREE_PLAN_MAX_SHOPS = 1;
export const FREE_PLAN_MAX_BARBERS = 1;
export const DEFAULT_GEOFENCE_ALERT_METERS = 250;
export const LOYALTY_STAMPS_FOR_REWARD = 9;

export interface CutPreset {
  key: string;
  label: string;
  category: string;
  imageUrl: string;
  suggestedDuration: number;
  suggestedPriceDop: number;
}

export const CUT_PRESETS: CutPreset[] = [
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

export interface OfflineQueueItem {
  id: string;
  entityType: 'appointment' | 'service';
  action: 'create' | 'update' | 'delete';
  entityId: string;
  summary: string;
  createdAt: string;
  data?: AppointmentItem | ServiceItem;
}

export interface ShopItem {
  id: string;
  ownerId: string;
  name: string;
  district: string;
  address: string;
  workingHours: string;
  scheduleOverrides?: ScheduleOverride[];
  latitude: number;
  longitude: number;
  geofenceRadiusMeters?: number;
  photos?: string[];
  isOpen: boolean;
}

export interface ShopClientItem {
  id: string;
  ownerId: string;
  linkedClientId?: string | null;
  name: string;
  phone?: string;
  preferredCut?: string;
  notes?: string;
  visitCount: number;
  loyaltyStamps: number;
  totalSpentDop: number;
  lastVisitAt?: string | null;
  createdAt: string;
}

export interface ProductCategoryItem {
  id: string;
  ownerId: string;
  shopId?: string;
  name: string;
  sortOrder: number;
}

export const MAX_PRODUCT_PHOTOS = 3;

export interface ProductItem {
  id: string;
  ownerId: string;
  shopId?: string;
  categoryId: string;
  name: string;
  priceDop: number;
  stockQty: number;
  lowStockThreshold: number;
  imageUrl?: string;
  photos?: string[];
  active: boolean;
}

export interface AppointmentProductLine {
  productId: string;
  name: string;
  qty: number;
  unitPriceDop: number;
}

export interface ShopExpenseItem {
  id: string;
  ownerId: string;
  shopId?: string;
  category: string;
  description: string;
  amountDop: number;
  incurredAt: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  appointmentId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  body: string;
  createdAt: string;
  readByClient: boolean;
  readByBarber: boolean;
}

export interface AppState {
  currentUser: UserAccount | null;
  registeredAccounts: UserAccount[];
  barbers: BarberProfile[];
  appointments: AppointmentItem[];
  shops?: ShopItem[];
  messages?: ChatMessage[];
  clients?: ShopClientItem[];
  productCategories?: ProductCategoryItem[];
  products?: ProductItem[];
  expenses?: ShopExpenseItem[];
}

export interface DemoData {
  appointments: AppointmentItem[];
  services: ServiceItem[];
}

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  provider: AuthProvider;
  planTier?: PlanTier;
  barberId?: string;
  trustedBarberId?: string | null;
  openTrustedCatalogFirst?: boolean;
  clientGeofenceAlertMeters?: number;
  homeLocation?: HomeLocation | null;
  avatarInitials: string;
  phone?: string;
  preferredCutNote?: string;
  password?: string;
}

export interface ServiceItem {
  id: string;
  barberId: string;
  shopId?: string;
  name: string;
  category: string;
  durationMinutes: number;
  priceDop: number;
  presetKey?: string;
  imageUrl?: string;
  active: boolean;
  syncStatus?: SyncState;
}

export interface BarberProfile {
  id: string;
  ownerId?: string;
  shopId?: string;
  planTier?: PlanTier;
  commissionPct?: number;
  name: string;
  shopName: string;
  specialty: string;
  kind: BarberKind;
  district: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  rating: number;
  reviewCount: number;
  chairLabel: string;
  initials: string;
  isAvailable: boolean;
  workingHours: string;
  scheduleOverrides?: ScheduleOverride[];
  services: ServiceItem[];
}

export interface AppointmentItem {
  id: string;
  clientId: string;
  shopClientId?: string | null;
  clientName: string;
  clientPhone?: string;
  shopId?: string;
  barberId: string;
  barberName: string;
  shopName: string;
  serviceId: string;
  serviceName: string;
  priceDop: number;
  durationMinutes: number;
  dateLabel: string;
  timeLabel: string;
  scheduledAt?: string;
  queueOrder?: number;
  isWalkIn?: boolean;
  status: AppointmentStatus;
  chairCode: string;
  notes?: string;
  referenceImage?: string;
  productItems?: AppointmentProductLine[];
  productsTotalDop?: number;
  loyaltyRewardApplied?: boolean;
  paymentMethod?: PaymentMethod;
  tipDop?: number;
  createdAt: string;
  calledAt?: string;
  startedAt?: string;
  completedAt?: string;
  clientEtaMinutes?: number | null;
  clientDistanceMeters?: number | null;
  clientShareEta?: boolean;
  clientEtaUpdatedAt?: string | null;
  clientRating?: number;
  clientReviewNote?: string;
  syncStatus?: SyncState;
}

export interface DaySlot {
  id: string;
  label: string;
  dayShort: string;
  timeSlots: string[];
}

export function getPresetImageUrl(presetKey?: string): string {
  const match = CUT_PRESETS.find((preset) => preset.key === presetKey);
  return match?.imageUrl ?? CUT_PRESETS[0].imageUrl;
}
