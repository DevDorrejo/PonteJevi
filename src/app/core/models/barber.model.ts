// Core domain models for accounts, shops, barbers, cuts, clients, store, expenses, appointments, and chat.

import type { PlanTier } from './plan.model';
import type { ScheduleOverride } from './working-hours.model';
import type { BusinessType, ServicePriceType } from './vertical.model';
export {
  PLAN_CATALOG,
  getPlanDefinition,
  getPlansByTrack,
  normalizePlanTier,
} from './plan.model';
export {
  ALL_SERVICE_PRESETS,
  BARBER_SERVICE_PRESETS,
  DEFAULT_BARBER_PRODUCT_CATEGORIES,
  DEFAULT_SALON_PRODUCT_CATEGORIES,
  SALON_SERVICE_PRESETS,
  formatServicePrice,
  getServicePresetsForBusiness,
  getVerticalCopy,
  normalizeBusinessType,
  normalizeServicePriceType,
} from './vertical.model';
export type { PlanDefinition, PlanTier, PlanTrack } from './plan.model';
export type { ScheduleOverride } from './working-hours.model';
export type { BusinessType, ServicePriceType, VerticalCopy } from './vertical.model';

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
export const CUT_TRASH_RETENTION_DAYS = 7;
export const DEFAULT_SHOP_CHAIR_COUNT = 4;
export const MAX_SHOP_CHAIR_COUNT = 30;

export interface BankAccountInfo {
  id: string;
  bankName: string;
  accountType: 'Ahorro' | 'Corriente';
  accountNumber: string;
  holderName: string;
  taxId?: string;
}

export interface ChairSlotStatus {
  number: number;
  label: string;
  occupiedByBarberId: string | null;
  occupiedByName: string | null;
  available: boolean;
}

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
  businessType?: BusinessType;
  district: string;
  address: string;
  workingHours: string;
  scheduleOverrides?: ScheduleOverride[];
  latitude: number;
  longitude: number;
  geofenceRadiusMeters?: number;
  chairCount?: number;
  bankAccounts?: BankAccountInfo[];
  cardPaymentLink?: string;
  loyaltyEnabled?: boolean;
  photos?: string[];
  isOpen: boolean;
}

export function normalizeHttpsPaymentLink(raw: string | null | undefined): string | undefined {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return undefined;
    if (parsed.username || parsed.password) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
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
  customPriceDop?: number | null;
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

export type StoreOrderStatus =
  | 'pending'
  | 'confirmed'
  | 'ready'
  | 'completed'
  | 'cancelled'
  | 'expired';

export interface StoreOrderLine {
  productId: string;
  name: string;
  qty: number;
  unitPriceDop: number;
  imageUrl?: string;
}

export interface StoreOrderItem {
  id: string;
  orderCode: string;
  clientId: string;
  ownerId: string;
  shopId: string;
  clientName: string;
  clientPhone?: string;
  shopName: string;
  items: StoreOrderLine[];
  totalDop: number;
  status: StoreOrderStatus;
  stockReserved: boolean;
  paymentMethod: PaymentMethod;
  paymentReference?: string;
  paymentReceiptImage?: string;
  paymentVerified: boolean;
  clientNote?: string;
  cancelReason?: string;
  expiresAt: string;
  readyAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface StorefrontSummaryItem {
  shopId: string;
  ownerId: string;
  productCount: number;
}

export interface AppointmentServiceLine {
  serviceId: string;
  name: string;
  durationMinutes: number;
  priceDop: number;
  priceType?: ServicePriceType;
}

export interface ClientFavoriteItem {
  id: string;
  clientId: string;
  barberId: string;
  shopId?: string;
  isPrimary: boolean;
  createdAt: string;
}

export interface PortfolioPhotoItem {
  id: string;
  barberId: string;
  ownerId: string;
  shopId?: string;
  imageUrl: string;
  caption?: string;
  category?: string;
  sortOrder: number;
  createdAt: string;
}

export interface UserNotificationItem {
  id: string;
  userId: string;
  kind: string;
  title: string;
  body: string;
  targetRoute: string;
  appointmentId?: string;
  storeOrderId?: string;
  readAt?: string | null;
  createdAt: string;
}

export interface StaffInvitationResult {
  invitationId: string;
  inviteCode: string;
  expiresAt: string;
}

export interface PublicShopReview {
  id: string;
  barberId: string;
  barberName: string;
  serviceName: string;
  reviewerName: string;
  rating: number;
  reviewNote?: string;
  completedAt: string;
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

export interface DailyCashCloseItem {
  id: string;
  ownerId: string;
  dateKey: string;
  systemCashDop: number;
  systemTransferDop: number;
  systemCardDop: number;
  systemTipsDop: number;
  cashExpensesDop: number;
  expectedCashDop: number;
  countedCashDop: number;
  differenceDop: number;
  notes?: string;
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
  delivery?: 'pending' | 'sent' | 'failed';
}

export interface AppState {
  currentUser: UserAccount | null;
  registeredAccounts: UserAccount[];
  barbers: BarberProfile[];
  appointments: AppointmentItem[];
  detachedAppointmentWrites?: AppointmentItem[];
  shops?: ShopItem[];
  messages?: ChatMessage[];
  clients?: ShopClientItem[];
  productCategories?: ProductCategoryItem[];
  products?: ProductItem[];
  storeOrders?: StoreOrderItem[];
  clientFavorites?: ClientFavoriteItem[];
  portfolioPhotos?: PortfolioPhotoItem[];
  notifications?: UserNotificationItem[];
  expenses?: ShopExpenseItem[];
  dailyCashCloses?: DailyCashCloseItem[];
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
  preferredServiceCategories?: string[];
  clientCutPrices?: Record<string, number>;
  monthlySavingsTargetPct?: number;
  password?: string;
  isSuperAdmin?: boolean;
  accountStatus?: 'active' | 'suspended' | 'banned';
  statusReason?: string | null;
}

export interface ServiceItem {
  id: string;
  barberId: string;
  shopId?: string;
  name: string;
  category: string;
  durationMinutes: number;
  priceDop: number;
  priceType?: ServicePriceType;
  requiresDeposit?: boolean;
  depositDop?: number;
  presetKey?: string;
  imageUrl?: string;
  active: boolean;
  deletedAt?: string | null;
  syncStatus?: SyncState;
}

export interface BarberProfile {
  id: string;
  ownerId?: string;
  profileId?: string | null;
  shopId?: string;
  planTier?: PlanTier;
  commissionPct?: number;
  name: string;
  shopName: string;
  specialty: string;
  roleTitle?: string;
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
  deletedAt?: string | null;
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
  serviceItems?: AppointmentServiceLine[];
  priceDop: number;
  durationMinutes: number;
  depositRequiredDop?: number;
  depositPaidDop?: number;
  depositReceiptImage?: string;
  depositReceiptVersion?: string;
  depositVerified?: boolean;
  rescheduledFrom?: string;
  rescheduledCount?: number;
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
  paymentReference?: string;
  paymentCardLast4?: string;
  cashReceivedDop?: number;
  cashChangeDop?: number;
  paymentReceiptImage?: string;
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
  cloudWrite?: { userId: string; revision: string; create: boolean; fields: string[] };
  cloudWriteFailed?: boolean;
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

export function parseChairNumber(label?: string | null): number | null {
  if (!label) return null;
  const match = String(label).match(/(\d+)/);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isInteger(num) && num >= 1 ? num : null;
}

export function formatChairLabel(chairNumber: number, isIndependent = false): string {
  const safe = Math.max(1, Math.round(chairNumber || 1));
  return isIndependent ? `Estudio #${safe}` : `Silla #${safe}`;
}

export function summarizeSelectedServices(services: ServiceItem[]): {
  primaryServiceId: string;
  serviceName: string;
  totalDurationMinutes: number;
  totalPriceDop: number;
  depositRequiredDop: number;
  items: AppointmentServiceLine[];
} {
  const safe = services.filter(Boolean);
  const items: AppointmentServiceLine[] = safe.map((srv) => ({
    serviceId: srv.id,
    name: srv.name,
    durationMinutes: Math.max(5, Math.round(srv.durationMinutes || 30)),
    priceDop: Math.max(0, Math.round(srv.priceDop || 0)),
    priceType: srv.priceType,
  }));
  const totalDurationMinutes = Math.min(
    600,
    Math.max(5, items.reduce((sum, item) => sum + item.durationMinutes, 0))
  );
  const totalPriceDop = items.reduce((sum, item) => sum + item.priceDop, 0);
  const depositRequiredDop = safe.reduce(
    (sum, srv) => sum + (srv.requiresDeposit ? Math.max(0, Math.round(srv.depositDop || 0)) : 0),
    0
  );
  const serviceName = items.length === 1
    ? items[0].name
    : items.length === 2
      ? `${items[0].name} + ${items[1].name}`
      : items.length > 2
        ? `${items[0].name} + ${items.length - 1} más`
        : '';
  return {
    primaryServiceId: items[0]?.serviceId ?? '',
    serviceName,
    totalDurationMinutes,
    totalPriceDop,
    depositRequiredDop,
    items,
  };
}

export function computeCheckoutBalanceDop(input: {
  cutPriceDop: number;
  productsTotalDop?: number;
  tipDop?: number;
  depositPaidDop?: number;
  loyaltyRewardApplied?: boolean;
}): number {
  const serviceDue = input.loyaltyRewardApplied ? 0 : Math.max(0, Math.round(input.cutPriceDop || 0));
  const products = Math.max(0, Math.round(input.productsTotalDop || 0));
  const tip = Math.max(0, Math.round(input.tipDop || 0));
  const deposit = Math.max(0, Math.round(input.depositPaidDop || 0));
  return Math.max(0, serviceDue + products + tip - deposit);
}

export function isStaffBarberProfile(
  barber: Pick<BarberProfile, 'ownerId' | 'profileId'> | null | undefined,
  userId?: string | null
): boolean {
  if (!barber || !userId) return false;
  return Boolean(barber.profileId && barber.profileId === userId && barber.ownerId !== userId);
}

export function normalizeInviteCode(raw?: string | null): string {
  return String(raw ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function computeShopChairSlots(
  chairCount: number,
  activeShopBarbers: BarberProfile[],
  excludeBarberId?: string | null
): ChairSlotStatus[] {
  const occupants = new Map<number, BarberProfile>();
  let maxAssigned = 0;
  for (const barber of activeShopBarbers) {
    if (barber.deletedAt) continue;
    if (excludeBarberId && barber.id === excludeBarberId) continue;
    const num = parseChairNumber(barber.chairLabel);
    if (num !== null) {
      occupants.set(num, barber);
      if (num > maxAssigned) maxAssigned = num;
    }
  }
  const total = Math.max(1, Math.min(MAX_SHOP_CHAIR_COUNT, Math.max(chairCount || DEFAULT_SHOP_CHAIR_COUNT, maxAssigned)));
  const slots: ChairSlotStatus[] = [];
  for (let n = 1; n <= total; n += 1) {
    const occ = occupants.get(n) ?? null;
    slots.push({
      number: n,
      label: formatChairLabel(n),
      occupiedByBarberId: occ?.id ?? null,
      occupiedByName: occ?.name ?? null,
      available: occ === null,
    });
  }
  return slots;
}
