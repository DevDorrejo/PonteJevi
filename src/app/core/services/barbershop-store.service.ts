import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  AppState,
  AppointmentItem,
  AppointmentProductLine,
  AppointmentServiceLine,
  AppointmentStatus,
  BankAccountInfo,
  BarberKind,
  BarberProfile,
  BusinessType,
  CUT_TRASH_RETENTION_DAYS,
  ChairSlotStatus,
  ChatMessage,
  ClientFavoriteItem,
  DEFAULT_GEOFENCE_ALERT_METERS,
  DEFAULT_SALON_PRODUCT_CATEGORIES,
  DEFAULT_SHOP_CHAIR_COUNT,
  DailyCashCloseItem,
  DaySlot,
  HomeLocation,
  LOYALTY_STAMPS_FOR_REWARD,
  MAX_SHOP_CHAIR_COUNT,
  PaymentMethod,
  PlanDefinition,
  PlanTier,
  PortfolioPhotoItem,
  ProductCategoryItem,
  ProductItem,
  PublicShopReview,
  ScheduleOverride,
  ServiceItem,
  ServicePriceType,
  ShopClientItem,
  ShopExpenseItem,
  ShopItem,
  StaffInvitationResult,
  StoreOrderItem,
  StoreOrderStatus,
  StorefrontSummaryItem,
  UserAccount,
  UserNotificationItem,
  UserRole,
  VerticalCopy,
  computeShopChairSlots,
  formatChairLabel,
  getPlanDefinition,
  getPresetImageUrl,
  getVerticalCopy,
  isStaffBarberProfile,
  normalizeBusinessType,
  normalizeHttpsPaymentLink,
  normalizeInviteCode,
  normalizePlanTier,
  normalizeServicePriceType,
  parseChairNumber,
} from '../models/barber.model';
import { GeoPoint, haversineDistanceMeters } from '../models/location.model';
import { formatPhoneNumber } from '../models/phone.model';
import { isOpenNow, toLocalDateKey } from '../models/working-hours.model';
import { environment } from '../../../environments/environment';
import { CloudSyncService, SnapshotScope, isUuid } from './cloud-sync.service';
import { NetworkService } from './network.service';
import { OfflineStorageService } from './offline-storage.service';
import { SupabaseService } from './supabase.service';

export const DEMO_CLIENT_ACCOUNT: UserAccount = {
  id: 'client-walddys',
  name: 'Walddys Dorrejo',
  email: 'cliente@pontejevi.app',
  role: 'client',
  provider: 'demo',
  avatarInitials: 'WD',
  phone: '809-555-0142',
  preferredCutNote: 'Fade medio con barba bien delineada',
  trustedBarberId: 'barber-jose',
  openTrustedCatalogFirst: true,
  clientGeofenceAlertMeters: DEFAULT_GEOFENCE_ALERT_METERS,
};

export const DEMO_BARBER_ACCOUNT: UserAccount = {
  id: 'barber-user-carlos',
  name: 'Carlos Reyes',
  email: 'carlos@pontejevi.app',
  role: 'barber',
  provider: 'demo',
  planTier: 'barber_free',
  barberId: 'barber-carlos',
  avatarInitials: 'CR',
  phone: '809-555-0199',
};

export const DEMO_OWNER_ACCOUNT: UserAccount = {
  id: 'owner-user-jose',
  name: 'José Martínez',
  email: 'barberia@pontejevi.app',
  role: 'shop_owner',
  provider: 'demo',
  planTier: 'shop_pro',
  barberId: 'barber-jose',
  avatarInitials: 'JM',
  phone: '809-555-0101',
};

export const GOOGLE_DEMO_ACCOUNTS: UserAccount[] = [
  { ...DEMO_CLIENT_ACCOUNT, email: 'wdorrejo@gmail.com', provider: 'google' },
  { ...DEMO_BARBER_ACCOUNT, email: 'carlos.studio@gmail.com', provider: 'google' },
  { ...DEMO_OWNER_ACCOUNT, email: 'jmartinez.barberia@gmail.com', provider: 'google' },
];

const INITIAL_DAY_SLOTS: DaySlot[] = [
  {
    id: 'today',
    label: 'Hoy',
    dayShort: 'HOY',
    timeSlots: ['11:00 AM', '11:30 AM', '12:15 PM', '2:00 PM', '3:30 PM', '5:00 PM'],
  },
  {
    id: 'tomorrow',
    label: 'Mañana',
    dayShort: 'MAÑ',
    timeSlots: ['9:30 AM', '10:30 AM', '1:00 PM', '2:45 PM', '4:15 PM', '6:00 PM'],
  },
  {
    id: 'sat',
    label: 'Sábado',
    dayShort: 'SÁB',
    timeSlots: ['9:00 AM', '10:00 AM', '11:30 AM', '1:30 PM', '3:00 PM', '4:30 PM'],
  },
];

function computeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PJ';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function normalizeShopNameKey(name?: string | null): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function createInitialShops(): ShopItem[] {
  return [
    {
      id: 'shop-clasico',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      name: 'Barbería El Clásico',
      district: 'Piantini',
      address: 'Av. Winston Churchill #45',
      workingHours: 'Lun - Sáb · 9:00 AM - 7:30 PM',
      latitude: 18.4721,
      longitude: -69.9396,
      geofenceRadiusMeters: 250,
      chairCount: DEFAULT_SHOP_CHAIR_COUNT,
      bankAccounts: [
        {
          id: 'bank-clasico-1',
          bankName: 'Banreservas',
          accountType: 'Ahorro',
          accountNumber: '960-123456-7',
          holderName: 'José Martínez',
        },
      ],
      photos: [],
      isOpen: true,
    },
    {
      id: 'shop-colonial',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      name: 'Sucursal Zona Colonial',
      district: 'Zona Colonial',
      address: 'Calle El Conde #108',
      workingHours: 'Mar - Dom · 10:00 AM - 8:00 PM',
      latitude: 18.4730,
      longitude: -69.8834,
      geofenceRadiusMeters: 250,
      chairCount: DEFAULT_SHOP_CHAIR_COUNT,
      bankAccounts: [],
      photos: [],
      isOpen: true,
    },
    {
      id: 'shop-carlos',
      ownerId: DEMO_BARBER_ACCOUNT.id,
      name: 'Studio Carlos Fade',
      district: 'Naco',
      address: 'C/ Fantino Falco #22',
      workingHours: 'Lun - Sáb · 9:30 AM - 7:00 PM',
      latitude: 18.4754,
      longitude: -69.9278,
      geofenceRadiusMeters: 250,
      chairCount: 1,
      bankAccounts: [],
      photos: [],
      isOpen: true,
    },
  ];
}

function createInitialBarbers(): BarberProfile[] {
  return [
    {
      id: 'barber-jose',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      shopId: 'shop-clasico',
      planTier: 'shop_pro',
      commissionPct: 60,
      name: 'José Martínez',
      shopName: 'Barbería El Clásico',
      specialty: 'Skin Fade · Barba a navaja',
      kind: 'barbershop',
      district: 'Piantini',
      address: 'Av. Winston Churchill #45',
      latitude: 18.4721,
      longitude: -69.9396,
      rating: 4.9,
      reviewCount: 142,
      chairLabel: 'Silla #1',
      initials: 'JM',
      isAvailable: true,
      workingHours: 'Lun - Sáb · 9:00 AM - 7:30 PM',
      services: [
        {
          id: 'srv-jose-1',
          barberId: 'barber-jose',
          shopId: 'shop-clasico',
          name: 'Skin Fade + Barba',
          category: 'Corte y Barba',
          durationMinutes: 45,
          priceDop: 750,
          presetKey: 'mid-fade-barba',
          imageUrl: getPresetImageUrl('mid-fade-barba'),
          active: true,
        },
        {
          id: 'srv-jose-2',
          barberId: 'barber-jose',
          shopId: 'shop-clasico',
          name: 'Skin Fade Limpio',
          category: 'Corte',
          durationMinutes: 35,
          priceDop: 550,
          presetKey: 'skin-fade',
          imageUrl: getPresetImageUrl('skin-fade'),
          active: true,
        },
        {
          id: 'srv-jose-3',
          barberId: 'barber-jose',
          shopId: 'shop-clasico',
          name: 'Corte Clásico a Tijera',
          category: 'Corte',
          durationMinutes: 35,
          priceDop: 550,
          presetKey: 'corte-clasico',
          imageUrl: getPresetImageUrl('corte-clasico'),
          active: true,
        },
        {
          id: 'srv-jose-4',
          barberId: 'barber-jose',
          shopId: 'shop-clasico',
          name: 'Perfilado Express de Barba',
          category: 'Barba',
          durationMinutes: 20,
          priceDop: 350,
          presetKey: 'barba-navaja',
          imageUrl: getPresetImageUrl('barba-navaja'),
          active: true,
        },
      ],
    },
    {
      id: 'barber-luis',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      shopId: 'shop-colonial',
      planTier: 'shop_pro',
      commissionPct: 50,
      name: 'Luis Pérez',
      shopName: 'Sucursal Zona Colonial',
      specialty: 'Low Taper · Estilo urbano',
      kind: 'barbershop',
      district: 'Zona Colonial',
      address: 'Calle El Conde #108',
      latitude: 18.4730,
      longitude: -69.8834,
      rating: 4.8,
      reviewCount: 89,
      chairLabel: 'Silla #2',
      initials: 'LP',
      isAvailable: true,
      workingHours: 'Mar - Dom · 10:00 AM - 8:00 PM',
      services: [
        {
          id: 'srv-luis-1',
          barberId: 'barber-luis',
          shopId: 'shop-colonial',
          name: 'Low Taper + Línea',
          category: 'Corte',
          durationMinutes: 35,
          priceDop: 500,
          presetKey: 'low-taper',
          imageUrl: getPresetImageUrl('low-taper'),
          active: true,
        },
        {
          id: 'srv-luis-2',
          barberId: 'barber-luis',
          shopId: 'shop-colonial',
          name: 'Cejas & Perfilado',
          category: 'Perfilado',
          durationMinutes: 15,
          priceDop: 250,
          presetKey: 'cejas-perfilado',
          imageUrl: getPresetImageUrl('cejas-perfilado'),
          active: true,
        },
      ],
    },
    {
      id: 'barber-carlos',
      ownerId: DEMO_BARBER_ACCOUNT.id,
      shopId: 'shop-carlos',
      planTier: 'barber_free',
      commissionPct: 100,
      name: 'Carlos Reyes',
      shopName: 'Studio Carlos Fade',
      specialty: 'Fade limpio · Cejas y línea',
      kind: 'independent',
      district: 'Naco',
      address: 'C/ Fantino Falco #22',
      latitude: 18.4754,
      longitude: -69.9278,
      rating: 4.9,
      reviewCount: 64,
      chairLabel: 'Estudio #1',
      initials: 'CR',
      isAvailable: true,
      workingHours: 'Lun - Sáb · 9:30 AM - 7:00 PM',
      services: [
        {
          id: 'srv-carlos-1',
          barberId: 'barber-carlos',
          shopId: 'shop-carlos',
          name: 'Mid Fade + Barba',
          category: 'Corte y Barba',
          durationMinutes: 45,
          priceDop: 700,
          presetKey: 'mid-fade-barba',
          imageUrl: getPresetImageUrl('mid-fade-barba'),
          active: true,
        },
        {
          id: 'srv-carlos-2',
          barberId: 'barber-carlos',
          shopId: 'shop-carlos',
          name: 'Skin Fade',
          category: 'Corte',
          durationMinutes: 35,
          priceDop: 500,
          presetKey: 'skin-fade',
          imageUrl: getPresetImageUrl('skin-fade'),
          active: true,
        },
        {
          id: 'srv-carlos-3',
          barberId: 'barber-carlos',
          shopId: 'shop-carlos',
          name: 'Low Taper',
          category: 'Corte',
          durationMinutes: 30,
          priceDop: 450,
          presetKey: 'low-taper',
          imageUrl: getPresetImageUrl('low-taper'),
          active: true,
        },
        {
          id: 'srv-carlos-4',
          barberId: 'barber-carlos',
          shopId: 'shop-carlos',
          name: 'Cejas & Línea',
          category: 'Perfilado',
          durationMinutes: 15,
          priceDop: 250,
          presetKey: 'cejas-perfilado',
          imageUrl: getPresetImageUrl('cejas-perfilado'),
          active: true,
        },
      ],
    },
  ];
}

function createInitialClients(): ShopClientItem[] {
  const now = Date.now();
  return [
    {
      id: 'cli-owner-walddys',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      linkedClientId: DEMO_CLIENT_ACCOUNT.id,
      name: 'Walddys Dorrejo',
      phone: '809-555-0142',
      preferredCut: 'Skin Fade + Barba',
      notes: 'Fade medio con barba delineada',
      visitCount: 12,
      loyaltyStamps: 7,
      totalSpentDop: 9450,
      lastVisitAt: new Date(now - 2 * 86_400_000).toISOString(),
      createdAt: new Date(now - 90 * 86_400_000).toISOString(),
    },
    {
      id: 'cli-owner-pedro',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      name: 'Pedro Gómez',
      phone: '809-555-0188',
      preferredCut: 'Low Taper',
      notes: 'Prefiere tijera arriba',
      visitCount: 8,
      loyaltyStamps: 9,
      totalSpentDop: 5600,
      lastVisitAt: new Date(now - 16 * 86_400_000).toISOString(),
      createdAt: new Date(now - 75 * 86_400_000).toISOString(),
    },
    {
      id: 'cli-owner-rafael',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      name: 'Rafael Núñez',
      phone: '829-555-0174',
      preferredCut: 'Corte Clásico',
      notes: 'Sin navaja en el cuello',
      visitCount: 4,
      loyaltyStamps: 4,
      totalSpentDop: 2200,
      lastVisitAt: new Date(now - 21 * 86_400_000).toISOString(),
      createdAt: new Date(now - 60 * 86_400_000).toISOString(),
    },
    {
      id: 'cli-carlos-johan',
      ownerId: DEMO_BARBER_ACCOUNT.id,
      name: 'Johan Medina',
      phone: '829-555-0133',
      preferredCut: 'Mid Fade + Barba',
      notes: 'Línea marcada natural',
      visitCount: 5,
      loyaltyStamps: 5,
      totalSpentDop: 3500,
      lastVisitAt: new Date(now - 3 * 86_400_000).toISOString(),
      createdAt: new Date(now - 45 * 86_400_000).toISOString(),
    },
  ];
}

function createInitialProductCategories(): ProductCategoryItem[] {
  return [
    { id: 'cat-pomadas', ownerId: DEMO_OWNER_ACCOUNT.id, name: 'Pomadas', sortOrder: 1 },
    { id: 'cat-barba', ownerId: DEMO_OWNER_ACCOUNT.id, name: 'Barba', sortOrder: 2 },
    { id: 'cat-aftershave', ownerId: DEMO_OWNER_ACCOUNT.id, name: 'Aftershave', sortOrder: 3 },
  ];
}

function createInitialProducts(): ProductItem[] {
  return [
    {
      id: 'prod-1',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      categoryId: 'cat-pomadas',
      name: 'Pomada Mate Strong',
      priceDop: 450,
      stockQty: 14,
      lowStockThreshold: 3,
      active: true,
    },
    {
      id: 'prod-2',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      categoryId: 'cat-barba',
      name: 'Aceite de Barba RD',
      priceDop: 550,
      stockQty: 9,
      lowStockThreshold: 3,
      active: true,
    },
    {
      id: 'prod-3',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      categoryId: 'cat-pomadas',
      name: 'Cera Efecto Natural',
      priceDop: 400,
      stockQty: 2,
      lowStockThreshold: 3,
      active: true,
    },
    {
      id: 'prod-4',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      categoryId: 'cat-aftershave',
      name: 'Bálsamo Aftershave',
      priceDop: 500,
      stockQty: 11,
      lowStockThreshold: 3,
      active: true,
    },
  ];
}

function createInitialExpenses(): ShopExpenseItem[] {
  const now = Date.now();
  return [
    {
      id: 'exp-1',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      shopId: 'shop-clasico',
      category: 'Insumos',
      description: 'Cuchillas, alcohol y toallas',
      amountDop: 1850,
      incurredAt: new Date(now - 3 * 86_400_000).toISOString(),
      createdAt: new Date(now - 3 * 86_400_000).toISOString(),
    },
    {
      id: 'exp-2',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      shopId: 'shop-clasico',
      category: 'Servicios',
      description: 'Recarga de agua y café clientes',
      amountDop: 1350,
      incurredAt: new Date(now - 8 * 86_400_000).toISOString(),
      createdAt: new Date(now - 8 * 86_400_000).toISOString(),
    },
  ];
}

function createInitialAppointments(): AppointmentItem[] {
  const now = Date.now();
  return [
    {
      id: 'apt-live-1',
      clientId: 'walkin-miguel',
      clientName: 'Miguel Ángel',
      clientPhone: '809-555-0181',
      shopId: 'shop-clasico',
      barberId: 'barber-jose',
      barberName: 'José Martínez',
      shopName: 'Barbería El Clásico',
      serviceId: 'srv-jose-2',
      serviceName: 'Skin Fade Limpio',
      priceDop: 550,
      durationMinutes: 35,
      dateLabel: 'Hoy',
      timeLabel: '11:45 AM',
      scheduledAt: new Date(now - 13 * 60_000).toISOString(),
      queueOrder: 1,
      isWalkIn: false,
      status: 'in_service',
      chairCode: 'Silla #1',
      notes: 'Natural arriba',
      createdAt: new Date(now - 60 * 60_000).toISOString(),
      startedAt: new Date(now - 13 * 60_000).toISOString(),
      syncStatus: 'synced',
    },
    {
      id: 'apt-live-2',
      clientId: DEMO_CLIENT_ACCOUNT.id,
      shopClientId: 'cli-owner-walddys',
      clientName: DEMO_CLIENT_ACCOUNT.name,
      clientPhone: DEMO_CLIENT_ACCOUNT.phone,
      shopId: 'shop-clasico',
      barberId: 'barber-jose',
      barberName: 'José Martínez',
      shopName: 'Barbería El Clásico',
      serviceId: 'srv-jose-1',
      serviceName: 'Skin Fade + Barba',
      priceDop: 750,
      durationMinutes: 45,
      dateLabel: 'Hoy',
      timeLabel: '12:15 PM',
      scheduledAt: new Date(now + 22 * 60_000).toISOString(),
      queueOrder: 2,
      isWalkIn: false,
      status: 'confirmed',
      chairCode: 'Silla #1',
      notes: 'Fade medio con barba bien delineada',
      productItems: [{ productId: 'prod-1', name: 'Pomada Mate Strong', qty: 1, unitPriceDop: 450 }],
      productsTotalDop: 450,
      createdAt: new Date(now - 35 * 60_000).toISOString(),
      clientEtaMinutes: 14,
      clientDistanceMeters: 180,
      clientShareEta: true,
      clientEtaUpdatedAt: new Date(now - 2 * 60_000).toISOString(),
      syncStatus: 'synced',
    },
    {
      id: 'apt-carlos-1',
      clientId: 'client-johan',
      shopClientId: 'cli-carlos-johan',
      clientName: 'Johan Medina',
      clientPhone: '829-555-0133',
      shopId: 'shop-carlos',
      barberId: 'barber-carlos',
      barberName: 'Carlos Reyes',
      shopName: 'Studio Carlos Fade',
      serviceId: 'srv-carlos-1',
      serviceName: 'Mid Fade + Barba',
      priceDop: 700,
      durationMinutes: 45,
      dateLabel: 'Hoy',
      timeLabel: '12:30 PM',
      scheduledAt: new Date(now + 18 * 60_000).toISOString(),
      queueOrder: 1,
      isWalkIn: false,
      status: 'confirmed',
      chairCode: 'Estudio #1',
      notes: 'Línea marcada natural',
      createdAt: new Date(now - 25 * 60_000).toISOString(),
      clientEtaMinutes: 11,
      clientDistanceMeters: 1400,
      clientShareEta: true,
      clientEtaUpdatedAt: new Date(now - 60_000).toISOString(),
      syncStatus: 'synced',
    },
    // Seeded history (last 14 days) for Statistics & Commissions
    {
      id: 'apt-hist-1',
      clientId: DEMO_CLIENT_ACCOUNT.id,
      shopClientId: 'cli-owner-walddys',
      clientName: 'Walddys Dorrejo',
      shopId: 'shop-clasico',
      barberId: 'barber-jose',
      barberName: 'José Martínez',
      shopName: 'Barbería El Clásico',
      serviceId: 'srv-jose-1',
      serviceName: 'Skin Fade + Barba',
      priceDop: 750,
      durationMinutes: 45,
      dateLabel: 'Ayer',
      timeLabel: '3:00 PM',
      scheduledAt: new Date(now - 2 * 86_400_000).toISOString(),
      completedAt: new Date(now - 2 * 86_400_000).toISOString(),
      status: 'completed',
      chairCode: 'Silla #1',
      productItems: [{ productId: 'prod-1', name: 'Pomada Mate Strong', qty: 1, unitPriceDop: 450 }],
      productsTotalDop: 450,
      createdAt: new Date(now - 2 * 86_400_000).toISOString(),
      syncStatus: 'synced',
    },
    {
      id: 'apt-hist-2',
      clientId: 'cli-luis-1',
      shopClientId: 'cli-owner-pedro',
      clientName: 'Pedro Gómez',
      shopId: 'shop-colonial',
      barberId: 'barber-luis',
      barberName: 'Luis Pérez',
      shopName: 'Sucursal Zona Colonial',
      serviceId: 'srv-luis-1',
      serviceName: 'Low Taper + Línea',
      priceDop: 500,
      durationMinutes: 35,
      dateLabel: 'Hace 4 días',
      timeLabel: '5:00 PM',
      scheduledAt: new Date(now - 4 * 86_400_000).toISOString(),
      completedAt: new Date(now - 4 * 86_400_000).toISOString(),
      status: 'completed',
      chairCode: 'Silla #2',
      productItems: [{ productId: 'prod-2', name: 'Aceite de Barba RD', qty: 1, unitPriceDop: 550 }],
      productsTotalDop: 550,
      createdAt: new Date(now - 4 * 86_400_000).toISOString(),
      syncStatus: 'synced',
    },
    {
      id: 'apt-hist-3',
      clientId: 'cli-noshow-1',
      clientName: 'Kelvin Santana',
      shopId: 'shop-clasico',
      barberId: 'barber-jose',
      barberName: 'José Martínez',
      shopName: 'Barbería El Clásico',
      serviceId: 'srv-jose-2',
      serviceName: 'Skin Fade Limpio',
      priceDop: 550,
      durationMinutes: 35,
      dateLabel: 'Hace 5 días',
      timeLabel: '11:30 AM',
      scheduledAt: new Date(now - 5 * 86_400_000).toISOString(),
      status: 'no_show',
      chairCode: 'Silla #1',
      createdAt: new Date(now - 5 * 86_400_000).toISOString(),
      syncStatus: 'synced',
    },
    {
      id: 'apt-hist-4',
      clientId: 'cli-carlos-old',
      shopClientId: 'cli-carlos-johan',
      clientName: 'Johan Medina',
      shopId: 'shop-carlos',
      barberId: 'barber-carlos',
      barberName: 'Carlos Reyes',
      shopName: 'Studio Carlos Fade',
      serviceId: 'srv-carlos-1',
      serviceName: 'Mid Fade + Barba',
      priceDop: 700,
      durationMinutes: 45,
      dateLabel: 'Hace 3 días',
      timeLabel: '4:00 PM',
      scheduledAt: new Date(now - 3 * 86_400_000).toISOString(),
      completedAt: new Date(now - 3 * 86_400_000).toISOString(),
      status: 'completed',
      chairCode: 'Estudio #1',
      createdAt: new Date(now - 3 * 86_400_000).toISOString(),
      syncStatus: 'synced',
    },
    {
      id: 'apt-hist-5',
      clientId: 'cli-old-12d',
      shopClientId: 'cli-owner-rafael',
      clientName: 'Rafael Núñez',
      shopId: 'shop-clasico',
      barberId: 'barber-jose',
      barberName: 'José Martínez',
      shopName: 'Barbería El Clásico',
      serviceId: 'srv-jose-3',
      serviceName: 'Corte Clásico a Tijera',
      priceDop: 550,
      durationMinutes: 35,
      dateLabel: 'Hace 12 días',
      timeLabel: '1:00 PM',
      scheduledAt: new Date(now - 12 * 86_400_000).toISOString(),
      completedAt: new Date(now - 12 * 86_400_000).toISOString(),
      status: 'completed',
      chairCode: 'Silla #1',
      createdAt: new Date(now - 12 * 86_400_000).toISOString(),
      syncStatus: 'synced',
    },
  ];
}

function createInitialMessages(): ChatMessage[] {
  const now = Date.now();
  return [
    {
      id: 'msg-seed-1',
      appointmentId: 'apt-live-2',
      senderId: DEMO_OWNER_ACCOUNT.id,
      senderName: 'José Martínez',
      senderRole: 'shop_owner',
      body: 'Voy terminando el cliente actual, llega en ~20 min.',
      createdAt: new Date(now - 6 * 60_000).toISOString(),
      readByClient: false,
      readByBarber: true,
    },
    {
      id: 'msg-seed-2',
      appointmentId: 'apt-live-2',
      senderId: DEMO_CLIENT_ACCOUNT.id,
      senderName: 'Walddys Dorrejo',
      senderRole: 'client',
      body: 'Perfecto, salgo en 8 min.',
      createdAt: new Date(now - 4 * 60_000).toISOString(),
      readByClient: true,
      readByBarber: false,
    },
    {
      id: 'msg-seed-3',
      appointmentId: 'apt-carlos-1',
      senderId: 'client-johan',
      senderName: 'Johan Medina',
      senderRole: 'client',
      body: 'Voy saliendo de Tiradentes, llego en 11 min.',
      createdAt: new Date(now - 3 * 60_000).toISOString(),
      readByClient: true,
      readByBarber: false,
    },
  ];
}

function createInitialAccounts(): UserAccount[] {
  return [
    { ...DEMO_CLIENT_ACCOUNT, password: 'demo1234' },
    { ...DEMO_BARBER_ACCOUNT, password: 'demo1234' },
    { ...DEMO_OWNER_ACCOUNT, password: 'demo1234' },
  ];
}

export function buildEmptyProductionState(): AppState {
  return {
    currentUser: null,
    registeredAccounts: [],
    shops: [],
    barbers: [],
    appointments: [],
    messages: [],
    clients: [],
    productCategories: [],
    products: [],
    storeOrders: [],
    expenses: [],
    dailyCashCloses: [],
  };
}

function buildInitialState(): AppState {
  if (environment.production) {
    return buildEmptyProductionState();
  }
  return {
    currentUser: null,
    registeredAccounts: createInitialAccounts(),
    shops: createInitialShops(),
    barbers: createInitialBarbers(),
    appointments: createInitialAppointments(),
    messages: createInitialMessages(),
    clients: createInitialClients(),
    productCategories: createInitialProductCategories(),
    products: createInitialProducts(),
    expenses: createInitialExpenses(),
    dailyCashCloses: [],
  };
}

@Injectable({ providedIn: 'root' })
export class BarbershopStoreService {
  private network = inject(NetworkService);
  private offlineStorage = inject(OfflineStorageService);
  private supabase = inject(SupabaseService, { optional: true });
  private cloudSync = inject(CloudSyncService, { optional: true });

  daySlots: DaySlot[] = INITIAL_DAY_SLOTS;

  private state = signal<AppState>(buildInitialState());
  isReady = signal(false);
  pendingAutoOpenTrustedCatalog = signal(false);
  pendingDeepLink = signal<{ barberId: string; trusted: boolean; checkin: boolean } | null>(null);
  pendingEmailChange = signal<{
    newEmail: string;
    code: string;
    mode: 'supabase' | 'local_otp';
    expiresAt: number;
  } | null>(null);
  private flushingAppointments = false;
  private cloudSectionLoads = new Map<string, Promise<void>>();
  private readonly finalStatuses = new Set(['completed', 'cancelled', 'no_show']);
  private foreground = true;

  lastTurnTransition = signal<{
    appointmentId: string;
    status: AppointmentStatus;
    barberName: string;
    chairCode: string;
    seq: number;
  } | null>(null);
  private pendingSave: Promise<boolean> = Promise.resolve(true);
  private readonly readyPromise: Promise<void>;

  constructor() {
    this.readyPromise = this.bootstrapOfflineStorage();

    effect(() => {
      const ready = this.isReady();
      const online = this.network.isOnline();
      this.network.reconnectCount();
      this.offlineStorage.savedVersion();
      if (ready && online) {
        untracked(() => {
          void this.syncOfflineChanges();
        });
      }
    });
  }

  waitUntilReady(): Promise<void> {
    return this.readyPromise;
  }

  currentUser = computed(() => this.state().currentUser);
  isAuthenticated = computed(() => this.state().currentUser !== null);
  isSuperAdmin = computed(() => Boolean(this.state().currentUser?.isSuperAdmin));
  paywallLocked = signal(false);

  setPaywallLocked(locked: boolean): void {
    this.paywallLocked.set(Boolean(locked));
  }

  private isOperationalWriteLocked(): boolean {
    return this.paywallLocked() && !this.isSuperAdmin();
  }

  private readonly paywallErrorMsg =
    'Tu suscripción venció. Renueva tu plan en Ajustes para continuar.';
  currentRole = computed<UserRole>(() => this.state().currentUser?.role ?? 'client');
  isProUser = computed(() => {
    const role = this.currentRole();
    return role === 'barber' || role === 'shop_owner';
  });

  currentPlanTier = computed<PlanTier>(() => {
    const user = this.state().currentUser;
    if (!user) return 'barber_free';
    if (user.planTier) return normalizePlanTier(user.planTier);
    return user.role === 'shop_owner' ? 'shop_pro' : 'barber_free';
  });

  currentPlanDefinition = computed<PlanDefinition>(() =>
    getPlanDefinition(this.currentPlanTier())
  );

  shops = computed<ShopItem[]>(() => this.state().shops ?? []);
  messages = computed<ChatMessage[]>(() => this.state().messages ?? []);
  allBarbers = computed<BarberProfile[]>(() => this.state().barbers);
  barbers = computed<BarberProfile[]>(() =>
    this.state().barbers.filter((b) => !b.deletedAt)
  );
  appointments = computed<AppointmentItem[]>(() => this.state().appointments);
  clients = computed<ShopClientItem[]>(() => this.state().clients ?? []);
  productCategories = computed<ProductCategoryItem[]>(() => this.state().productCategories ?? []);
  products = computed<ProductItem[]>(() => this.state().products ?? []);
  storeOrders = computed<StoreOrderItem[]>(() => this.state().storeOrders ?? []);
  expenses = computed<ShopExpenseItem[]>(() => this.state().expenses ?? []);
  dailyCashCloses = computed<DailyCashCloseItem[]>(() => this.state().dailyCashCloses ?? []);

  readonly storefrontSummaries = signal<StorefrontSummaryItem[]>([]);
  readonly storefrontCatalogByShop = signal<Record<string, { categories: ProductCategoryItem[]; products: ProductItem[] }>>({});
  readonly shopReviewsByShop = signal<Record<string, PublicShopReview[]>>({});
  readonly bankAccountsByShop = signal<Record<string, BankAccountInfo[]>>({});

  clientFavorites = computed<ClientFavoriteItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    const stored = (this.state().clientFavorites ?? []).filter((f) => f.clientId === user.id);
    if (stored.length > 0) {
      return [...stored].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
    }
    if (user.trustedBarberId) {
      const b = this.getBarberById(user.trustedBarberId);
      if (b) {
        return [{
          id: `fav-${user.trustedBarberId}`,
          clientId: user.id,
          barberId: b.id,
          shopId: b.shopId,
          isPrimary: true,
          createdAt: new Date().toISOString(),
        }];
      }
    }
    return [];
  });

  favoriteBarberIds = computed<Set<string>>(() => {
    const set = new Set(this.clientFavorites().map((f) => f.barberId));
    const primary = this.currentUser()?.trustedBarberId;
    if (primary) set.add(primary);
    return set;
  });

  clientLoyaltyWallet = computed<Array<{ shopName: string; ownerId: string; loyaltyStamps: number; visitCount: number }>>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.clients()
      .filter((c) => c.linkedClientId === user.id && (c.loyaltyStamps > 0 || c.visitCount > 0))
      .map((c) => {
        const shop = this.shops().find((s) => s.ownerId === c.ownerId);
        return {
          shopName: shop?.name ?? 'Local Ponte Jevi',
          ownerId: c.ownerId,
          loyaltyStamps: c.loyaltyStamps ?? 0,
          visitCount: c.visitCount ?? 0,
        };
      })
      .sort((a, b) => b.loyaltyStamps - a.loyaltyStamps);
  });

  portfolioPhotos = computed<PortfolioPhotoItem[]>(() => this.state().portfolioPhotos ?? []);

  linkedStaffBarber = computed<BarberProfile | null>(() => {
    const user = this.currentUser();
    if (!user) return null;
    return this.barbers().find((b) => isStaffBarberProfile(b, user.id)) ?? null;
  });

  isStaffMember = computed<boolean>(() => Boolean(this.linkedStaffBarber()));

  userNotifications = computed<UserNotificationItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return (this.state().notifications ?? [])
      .filter((n) => n.userId === user.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  });

  unreadInAppNotificationsCount = computed<number>(() =>
    this.userNotifications().filter((n) => !n.readAt).length
  );

  clientActiveStoreOrders = computed<StoreOrderItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.storeOrders()
      .filter((o) => o.clientId === user.id && (o.status === 'pending' || o.status === 'confirmed' || o.status === 'ready'))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  });

  clientStoreOrderHistory = computed<StoreOrderItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.storeOrders()
      .filter((o) => o.clientId === user.id && (o.status === 'completed' || o.status === 'cancelled' || o.status === 'expired'))
      .sort((a, b) => Date.parse(b.completedAt || b.cancelledAt || b.createdAt) - Date.parse(a.completedAt || a.cancelledAt || a.createdAt));
  });

  ownerStoreOrders = computed<StoreOrderItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.storeOrders()
      .filter((o) => o.ownerId === user.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  });

  ownerPendingStoreOrdersCount = computed<number>(() =>
    this.ownerStoreOrders().filter((o) => o.status === 'pending' || o.status === 'confirmed').length
  );

  ownerBusinessType = computed<BusinessType>(() => {
    const primary = this.currentOwnerShops()[0];
    return normalizeBusinessType(primary?.businessType);
  });

  ownerVerticalCopy = computed<VerticalCopy>(() => getVerticalCopy(this.ownerBusinessType()));

  currentOwnerShops = computed<ShopItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const result: ShopItem[] = [];
    for (const shop of this.shops()) {
      if (shop.ownerId !== user.id) continue;
      const nameKey = normalizeShopNameKey(shop.name);
      if (seenIds.has(shop.id) || (nameKey && seenNames.has(nameKey))) continue;
      seenIds.add(shop.id);
      if (nameKey) seenNames.add(nameKey);
      result.push(shop);
    }
    return result;
  });

  currentOwnerBarbers = computed<BarberProfile[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    const staff = this.linkedStaffBarber();
    if (staff) return [staff];
    return this.barbers().filter(
      (barber) => barber.ownerId === user.id || barber.id === user.barberId
    );
  });

  deletedOwnerBarbers = computed<BarberProfile[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.allBarbers().filter(
      (barber) => Boolean(barber.deletedAt) && barber.ownerId === user.id
    );
  });

  trashedOwnerServices = computed<
    Array<ServiceItem & { barberName: string; shopName: string; daysLeft: number }>
  >(() => {
    const now = Date.now();
    const retentionMs = CUT_TRASH_RETENTION_DAYS * 86_400_000;
    const rows: Array<ServiceItem & { barberName: string; shopName: string; daysLeft: number }> = [];
    for (const barber of this.currentOwnerBarbers()) {
      for (const srv of barber.services ?? []) {
        if (!srv.deletedAt) continue;
        const deletedMs = Date.parse(srv.deletedAt);
        if (!Number.isFinite(deletedMs)) continue;
        const remainingMs = deletedMs + retentionMs - now;
        if (remainingMs <= 0) continue;
        rows.push({
          ...srv,
          barberName: barber.name,
          shopName: barber.shopName,
          daysLeft: Math.max(1, Math.ceil(remainingMs / 86_400_000)),
        });
      }
    }
    return rows.sort((a, b) => Date.parse(b.deletedAt!) - Date.parse(a.deletedAt!));
  });

  ownerDailyCashCloses = computed<DailyCashCloseItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.dailyCashCloses()
      .filter((c) => c.ownerId === user.id)
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  });

  ownerClients = computed<ShopClientItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.clients()
      .filter((c) => c.ownerId === user.id)
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  });

  ownerProductCategories = computed<ProductCategoryItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.productCategories()
      .filter((c) => c.ownerId === user.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  });

  ownerProducts = computed<ProductItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.products().filter((p) => p.ownerId === user.id);
  });

  ownerExpenses = computed<ShopExpenseItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.expenses()
      .filter((e) => e.ownerId === user.id)
      .sort((a, b) => Date.parse(b.incurredAt) - Date.parse(a.incurredAt));
  });

  ownerAllAppointments = computed<AppointmentItem[]>(() => {
    const allowedIds = new Set(this.currentOwnerBarbers().map((b) => b.id));
    return this.appointments().filter((apt) => allowedIds.has(apt.barberId));
  });

  currentBarberProfile = computed<BarberProfile | null>(() => {
    const user = this.currentUser();
    if (!user) return null;
    return (
      this.barbers().find((b) => b.id === user.barberId) ??
      this.barbers().find((b) => b.ownerId === user.id) ??
      null
    );
  });

  trustedBarber = computed<BarberProfile | null>(() => {
    const id = this.currentUser()?.trustedBarberId;
    if (!id) return null;
    return this.barbers().find((b) => b.id === id) ?? null;
  });

  trustedBarberLoyalty = computed<ShopClientItem | null>(() => {
    const user = this.currentUser();
    const barber = this.trustedBarber();
    if (!user || !barber?.ownerId) return null;
    if (!this.isLoyaltyEnabledForShop(barber.shopId)) return null;
    return (
      this.clients().find(
        (c) =>
          c.ownerId === barber.ownerId &&
          (c.linkedClientId === user.id || (user.phone && c.phone === user.phone))
      ) ?? null
    );
  });

  isLoyaltyEnabledForShop(shopId?: string | null): boolean {
    if (!shopId) return true;
    const shop = this.shops().find((s) => s.id === shopId);
    return shop ? shop.loyaltyEnabled !== false : true;
  }

  isLoyaltyEnabledForOwner = computed<boolean>(() => {
    const shops = this.currentOwnerShops();
    if (shops.length === 0) return true;
    return shops.some((s) => s.loyaltyEnabled !== false);
  });

  toggleOwnerLoyaltyEnabled(enabled: boolean): void {
    const ownerShopIds = new Set(this.currentOwnerShops().map((s) => s.id));
    if (ownerShopIds.size === 0) return;
    this.updateState((current) => ({
      ...current,
      shops: (current.shops ?? []).map((s) =>
        ownerShopIds.has(s.id)
          ? { ...s, loyaltyEnabled: enabled, syncStatus: this.network.isOnline() ? 'synced' : 'pending' }
          : s
      ),
    }));
  }

  ownerTodaySummary = computed<{
    completedCount: number;
    totalRevenueDop: number;
    totalTipsDop: number;
  }>(() => {
    const todayKey = toLocalDateKey(new Date());
    let completedCount = 0;
    let totalRevenueDop = 0;
    let totalTipsDop = 0;
    for (const apt of this.ownerAllAppointments()) {
      if (apt.status !== 'completed') continue;
      const refIso = apt.completedAt || apt.createdAt;
      const parsed = Date.parse(refIso);
      if (!Number.isFinite(parsed) || toLocalDateKey(new Date(parsed)) !== todayKey) continue;
      completedCount += 1;
      const cut = apt.loyaltyRewardApplied ? 0 : Math.max(0, apt.priceDop || 0);
      const prods = Math.max(0, apt.productsTotalDop || 0);
      const tip = Math.max(0, apt.tipDop || 0);
      totalRevenueDop += cut + prods + tip;
      totalTipsDop += tip;
    }
    return { completedCount, totalRevenueDop, totalTipsDop };
  });

  clientAppointments = computed<AppointmentItem[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    return this.appointments()
      .filter((apt) => apt.clientId === user.id)
      .sort((a, b) => this.appointmentSortValue(b) - this.appointmentSortValue(a));
  });

  clientActiveAppointments = computed<AppointmentItem[]>(() => {
    return this.clientAppointments().filter(
      (apt) =>
        apt.status !== 'completed' &&
        apt.status !== 'cancelled' &&
        apt.status !== 'no_show'
    );
  });

  clientActiveAppointment = computed<AppointmentItem | null>(() => {
    return this.clientActiveAppointments()[0] ?? null;
  });

  clientCalledAppointment = computed<AppointmentItem | null>(() => {
    return this.clientAppointments().find((apt) => apt.status === 'called') ?? null;
  });

  clientLastCompletedAppointment = computed<AppointmentItem | null>(() => {
    return this.clientCompletedHistory()[0] ?? null;
  });

  clientCompletedHistory = computed<AppointmentItem[]>(() => {
    return this.clientAppointments()
      .filter((apt) => apt.status === 'completed')
      .sort((a, b) => {
        const timeA = a.completedAt ? Date.parse(a.completedAt) : this.appointmentSortValue(a);
        const timeB = b.completedAt ? Date.parse(b.completedAt) : this.appointmentSortValue(b);
        return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
      });
  });

  getShopClientForAppointment(appt: AppointmentItem): ShopClientItem | null {
    if (!appt.shopClientId) return null;
    return this.clients().find((c) => c.id === appt.shopClientId) ?? null;
  }

  clientPendingRatingAppointment = computed<AppointmentItem | null>(() => {
    return (
      this.clientAppointments()
        .filter((apt) => apt.status === 'completed' && apt.clientRating === undefined)
        .sort((a, b) => {
          const timeA = a.completedAt ? Date.parse(a.completedAt) : this.appointmentSortValue(a);
          const timeB = b.completedAt ? Date.parse(b.completedAt) : this.appointmentSortValue(b);
          return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
        })[0] ?? null
    );
  });

  daysSinceLastClientCut = computed<number | null>(() => {
    const last = this.clientLastCompletedAppointment();
    if (!last) return null;
    const raw = last.completedAt ?? last.createdAt;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) return null;
    const diff = Date.now() - ms;
    return diff <= 0 ? 0 : Math.floor(diff / 86_400_000);
  });

  barberWaitingQueue = computed<AppointmentItem[]>(() => {
    const allowedIds = new Set(this.currentOwnerBarbers().map((b) => b.id));
    return this.appointments().filter(
      (apt) =>
        allowedIds.has(apt.barberId) &&
        (apt.status === 'pending' ||
          apt.status === 'confirmed' ||
          apt.status === 'called' ||
          apt.status === 'in_service')
    );
  });

  getBarberById(barberId: string | null | undefined): BarberProfile | null {
    if (!barberId) return null;
    return this.barbers().find((barber) => barber.id === barberId) ?? null;
  }

  getShopById(shopId: string | null | undefined): ShopItem | null {
    if (!shopId) return null;
    return this.shops().find((shop) => shop.id === shopId) ?? null;
  }

  getShopForBarber(barberId: string): ShopItem | null {
    const barber = this.getBarberById(barberId);
    if (!barber) return null;
    if (barber.shopId) {
      const shop = this.getShopById(barber.shopId);
      if (shop) return shop;
    }
    return this.shops().find((shop) => shop.name === barber.shopName) ?? null;
  }

  getQueueForBarber(barberId: string): AppointmentItem[] {
    return this.appointments()
      .filter((apt) => apt.barberId === barberId)
      .sort((a, b) => (a.queueOrder ?? 999) - (b.queueOrder ?? 999));
  }

  estimateBarberWaitInfo(
    barberId: string,
    nowMs = Date.now()
  ): { queueCount: number; waitMinutes: number } {
    const blocking = this.getQueueForBarber(barberId).filter(
      (apt) =>
        apt.status === 'in_service' ||
        apt.status === 'called' ||
        apt.status === 'confirmed' ||
        apt.status === 'pending'
    );
    let waitMinutes = 0;
    for (const apt of blocking) {
      const duration = Math.max(5, apt.durationMinutes || 30);
      if (apt.status === 'in_service') {
        const startedMs = apt.startedAt ? Date.parse(apt.startedAt) : NaN;
        if (Number.isFinite(startedMs)) {
          const elapsedMinutes = Math.max(0, (nowMs - startedMs) / 60_000);
          waitMinutes += Math.max(2, Math.round(duration - elapsedMinutes));
        } else {
          waitMinutes += Math.max(5, Math.round(duration * 0.5));
        }
      } else {
        waitMinutes += duration;
      }
    }
    return {
      queueCount: blocking.length,
      waitMinutes: Math.max(0, Math.round(waitMinutes)),
    };
  }

  findFastestAvailableBarber(
    shopId?: string | null,
    now: Date = new Date()
  ): { barber: BarberProfile; waitMinutes: number; queueCount: number } | null {
    const pool = this.barbers().filter((b) => (shopId ? b.shopId === shopId : true));
    if (pool.length === 0) return null;

    const nowMs = now.getTime();
    const candidates = pool.map((barber) => {
      const shop = this.getShopForBarber(barber.id);
      const isOpen =
        (shop ? shop.isOpen : true) &&
        isOpenNow(barber.workingHours, now, barber.scheduleOverrides ?? shop?.scheduleOverrides);
      const wait = this.estimateBarberWaitInfo(barber.id, nowMs);
      return {
        barber,
        waitMinutes: wait.waitMinutes,
        queueCount: wait.queueCount,
        openRank: isOpen && barber.isAvailable ? 0 : barber.isAvailable ? 1 : 2,
      };
    });

    candidates.sort((a, b) => {
      if (a.openRank !== b.openRank) return a.openRank - b.openRank;
      if (a.waitMinutes !== b.waitMinutes) return a.waitMinutes - b.waitMinutes;
      if (a.queueCount !== b.queueCount) return a.queueCount - b.queueCount;
      return b.barber.rating - a.barber.rating;
    });

    const best = candidates[0];
    return {
      barber: best.barber,
      waitMinutes: best.waitMinutes,
      queueCount: best.queueCount,
    };
  }

  getActiveServiceCount(barberId: string): number {
    const barber = this.getBarberById(barberId);
    return barber ? barber.services.filter((srv) => srv.active).length : 0;
  }

  filterBarbers(kind: 'all' | BarberKind, searchTerm = ''): BarberProfile[] {
    const query = searchTerm.trim().toLowerCase();
    return this.barbers().filter((barber) => {
      if (kind !== 'all' && barber.kind !== kind) return false;
      if (!query) return true;
      return (
        barber.name.toLowerCase().includes(query) ||
        barber.shopName.toLowerCase().includes(query) ||
        barber.district.toLowerCase().includes(query) ||
        barber.services.some((s) => s.active && s.name.toLowerCase().includes(query))
      );
    });
  }

  searchOwnerClients(query: string): ShopClientItem[] {
    const clean = query.trim().toLowerCase();
    if (!clean) return this.ownerClients();
    return this.ownerClients().filter(
      (c) =>
        c.name.toLowerCase().includes(clean) ||
        (c.phone ?? '').toLowerCase().includes(clean) ||
        (c.preferredCut ?? '').toLowerCase().includes(clean)
    );
  }

  // ---------------------------------------------------------------------------
  // Auth & accounts
  // ---------------------------------------------------------------------------

  loginWithDemo(role: UserRole): UserAccount {
    const template =
      role === 'shop_owner'
        ? DEMO_OWNER_ACCOUNT
        : role === 'barber'
          ? DEMO_BARBER_ACCOUNT
          : DEMO_CLIENT_ACCOUNT;

    const existing = this.state().registeredAccounts.find((acc) => acc.id === template.id);
    const user = this.sanitizeUser(existing ?? template);
    this.updateState((current) => ({ ...current, currentUser: user }));
    if (user.role === 'client' && user.openTrustedCatalogFirst && user.trustedBarberId) {
      this.pendingAutoOpenTrustedCatalog.set(true);
    }
    return user;
  }

  findAccountByEmail(email: string): UserAccount | null {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;
    const found = this.state().registeredAccounts.find(
      (acc) => acc.email.toLowerCase() === normalized
    );
    return found ? this.sanitizeUser(found) : null;
  }

  getDistanceToShopMeters(shopId: string, refPoint: GeoPoint): number | null {
    const shop = this.getShopById(shopId);
    if (!shop) return null;
    return haversineDistanceMeters(refPoint, {
      latitude: shop.latitude,
      longitude: shop.longitude,
    });
  }

  getDistanceToBarberMeters(barberId: string, refPoint: GeoPoint): number | null {
    const shop = this.getShopForBarber(barberId);
    if (!shop) return null;
    return haversineDistanceMeters(refPoint, {
      latitude: shop.latitude,
      longitude: shop.longitude,
    });
  }

  completeGoogleSignIn(input: {
    id?: string;
    email: string;
    name: string;
    role: UserRole;
    businessType?: BusinessType;
    shopName?: string;
    district?: string;
    phone?: string;
    isSuperAdmin?: boolean;
  }): UserAccount {
    const normalized = input.email.trim().toLowerCase();
    const existing = this.state().registeredAccounts.find(
      (acc) => (input.id && acc.id === input.id) || acc.email.toLowerCase() === normalized
    );
    if (existing) {
      const merged: UserAccount = {
        ...existing,
        ...(input.isSuperAdmin !== undefined ? { isSuperAdmin: input.isSuperAdmin } : {}),
        ...(input.phone?.trim() ? { phone: input.phone.trim() } : {}),
      };
      const user = this.sanitizeUser(merged);
      this.updateState((current) => ({
        ...current,
        currentUser: user,
        registeredAccounts: current.registeredAccounts.map((acc) =>
          acc.id === existing.id ? merged : acc
        ),
      }));
      if (user.role === 'client' && user.openTrustedCatalogFirst && user.trustedBarberId) {
        this.pendingAutoOpenTrustedCatalog.set(true);
      }
      return user;
    }

    const result = this.registerAccount({
      id: input.id,
      name: input.name.trim() || normalized.split('@')[0],
      email: normalized,
      password: '',
      role: input.role,
      businessType: input.businessType,
      shopName: input.shopName,
      district: input.district,
      phone: input.phone,
      isSuperAdmin: input.isSuperAdmin,
      provider: 'google',
    });
    return result.user!;
  }

  loginWithGoogle(email: string, name: string, role: UserRole): UserAccount {
    return this.completeGoogleSignIn({ email, name, role });
  }

  loginWithPassword(
    email: string,
    password: string
  ): { ok: boolean; error?: string; user?: UserAccount } {
    const normalized = email.trim().toLowerCase();
    const found = this.state().registeredAccounts.find(
      (acc) => acc.email.toLowerCase() === normalized
    );
    if (!found) {
      return { ok: false, error: 'No encontramos una cuenta con ese correo.' };
    }
    if (found.password && found.password !== password) {
      return { ok: false, error: 'La contraseña no coincide. Intenta de nuevo.' };
    }
    const user = this.sanitizeUser(found);
    this.updateState((current) => ({ ...current, currentUser: user }));
    if (user.role === 'client' && user.openTrustedCatalogFirst && user.trustedBarberId) {
      this.pendingAutoOpenTrustedCatalog.set(true);
    }
    return { ok: true, user };
  }

  registerAccount(input: {
    id?: string;
    name: string;
    email: string;
    password: string;
    role: UserRole;
    businessType?: BusinessType;
    shopName?: string;
    district?: string;
    phone?: string;
    isSuperAdmin?: boolean;
    provider?: UserAccount['provider'];
  }): { ok: boolean; error?: string; user?: UserAccount } {
    const cleanName = input.name.trim();
    const cleanEmail = input.email.trim().toLowerCase();
    if (!cleanName || !cleanEmail) {
      return { ok: false, error: 'Completa tu nombre y correo electrónico.' };
    }
    const duplicate = this.state().registeredAccounts.find(
      (acc) => acc.email.toLowerCase() === cleanEmail
    );
    if (duplicate) {
      return { ok: false, error: 'Ya existe una cuenta registrada con ese correo.' };
    }

    const genId = (prefix: string): string =>
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${prefix}-${Date.now()}`;
    const userId = input.id?.trim() || genId('user');
    const planTier: PlanTier = input.role === 'shop_owner' ? 'shop_essential' : 'barber_free';
    const isPro = input.role === 'barber' || input.role === 'shop_owner';
    const businessType = normalizeBusinessType(input.businessType);
    const vCopy = getVerticalCopy(businessType);
    const shopId = isPro ? genId('shop') : undefined;
    const barberId = isPro ? genId('barber') : undefined;
    const shopName =
      input.shopName?.trim() ||
      (input.role === 'shop_owner'
        ? `${vCopy.businessNoun} ${cleanName.split(' ')[0]}`
        : `Studio ${cleanName.split(' ')[0]}`);
    const district = input.district?.trim() || 'Santo Domingo';

    const newAccount: UserAccount = {
      id: userId,
      name: cleanName,
      email: cleanEmail,
      password: input.password || undefined,
      role: input.role,
      planTier,
      provider: input.provider ?? 'password',
      barberId,
      phone: input.phone?.trim(),
      isSuperAdmin: Boolean(input.isSuperAdmin),
      avatarInitials: computeInitials(cleanName),
      trustedBarberId: input.role === 'client' && !environment.production ? 'barber-jose' : null,
      openTrustedCatalogFirst: input.role === 'client',
      clientGeofenceAlertMeters: DEFAULT_GEOFENCE_ALERT_METERS,
    };

    const newShop: ShopItem | null = isPro
      ? {
          id: shopId!,
          ownerId: userId,
          name: shopName,
          businessType,
          district,
          address: district,
          workingHours: 'Lun - Sáb · 9:00 AM - 7:30 PM',
          latitude: 18.4721,
          longitude: -69.9396,
          geofenceRadiusMeters: DEFAULT_GEOFENCE_ALERT_METERS,
          photos: [],
          isOpen: true,
        }
      : null;

    const newBarber: BarberProfile | null = isPro
      ? {
          id: barberId!,
          ownerId: userId,
          shopId,
          planTier,
          commissionPct: input.role === 'shop_owner' ? 60 : 100,
          name: cleanName,
          shopName,
          specialty: vCopy.placeholderSpecialty,
          roleTitle: vCopy.specialistNoun,
          kind: input.role === 'shop_owner' ? 'barbershop' : 'independent',
          district,
          address: district,
          latitude: 18.4721,
          longitude: -69.9396,
          rating: 5.0,
          reviewCount: 0,
          chairLabel: input.role === 'shop_owner' ? `${vCopy.stationNoun} #1` : 'Estudio #1',
          initials: computeInitials(cleanName),
          isAvailable: true,
          workingHours: 'Lun - Sáb · 9:00 AM - 7:30 PM',
          services: [
            businessType === 'salon'
              ? {
                  id: genId('srv'),
                  barberId: barberId!,
                  shopId,
                  name: 'Lavado y Blower',
                  category: 'Peinado',
                  durationMinutes: 60,
                  priceDop: 800,
                  priceType: 'fixed',
                  presetKey: 'lavado-blower',
                  imageUrl: 'assets/cuts/salon-blower.svg',
                  active: true,
                }
              : {
                  id: genId('srv'),
                  barberId: barberId!,
                  shopId,
                  name: 'Skin Fade',
                  category: 'Corte',
                  durationMinutes: 35,
                  priceDop: 500,
                  priceType: 'fixed',
                  presetKey: 'skin-fade',
                  imageUrl: getPresetImageUrl('skin-fade'),
                  active: true,
                },
          ],
        }
      : null;

    const sanitized = this.sanitizeUser(newAccount);
    this.updateState((current) => ({
      ...current,
      currentUser: sanitized,
      registeredAccounts: [...current.registeredAccounts, newAccount],
      shops: newShop ? [...(current.shops ?? []), newShop] : (current.shops ?? []),
      barbers: newBarber ? [...current.barbers, newBarber] : current.barbers,
    }));

    return { ok: true, user: sanitized };
  }

  logout(): void {
    this.pendingAutoOpenTrustedCatalog.set(false);
    this.cloudSync?.unsubscribeRealtime();
    void this.supabase?.client?.auth.signOut();
    this.updateState((current) => ({ ...current, currentUser: null }));
  }

  async syncFromCloud(userId?: string): Promise<boolean> {
    if (!this.cloudSync) return false;
    const sessionUser = await this.cloudSync.getSessionUser();
    const targetId = userId ?? sessionUser?.id;
    if (!targetId) return false;
    if (!sessionUser || sessionUser.id !== targetId) return false;
    const sessionIsSuperAdmin = sessionUser.isSuperAdmin;
    const snap = await this.cloudSync.fetchSnapshot(targetId, sessionIsSuperAdmin);
    if (!snap) return false;
    const current = this.state();
    const sameUser = current.currentUser?.id === targetId;
    const local = [...current.appointments, ...(current.detachedAppointmentWrites ?? [])];
    const alreadyCompleted = sameUser ? local.filter((item) => this.finalStatuses.has(item.status)) : [];
    this.persistCloudView({
      ...current,
      currentUser: snap.profile ?? (sameUser && current.currentUser
        ? { ...current.currentUser, isSuperAdmin: sessionIsSuperAdmin || Boolean(current.currentUser.isSuperAdmin) }
        : null),
      shops: snap.shops.length || environment.production ? snap.shops : current.shops,
      barbers: snap.barbers.length || environment.production ? snap.barbers : current.barbers,
      appointments: snap.appointments.length || environment.production
        ? this.mergeAppointments([...alreadyCompleted, ...snap.appointments], local, targetId)
        : current.appointments,
      detachedAppointmentWrites: local.filter((item) => item.cloudWrite && item.cloudWrite.userId !== targetId),
      clients: sameUser || !environment.production ? current.clients : [],
      productCategories: sameUser || !environment.production ? current.productCategories : [],
      products: sameUser || !environment.production ? current.products : [],
      expenses: sameUser || !environment.production ? current.expenses : [],
      dailyCashCloses: sameUser || !environment.production ? current.dailyCashCloses : [],
    });
    this.listenForCloudChanges(targetId);
    void this.flushAppointmentWrites();
    if (snap.profile?.role === 'client') void this.refreshCloudAppointments('completed', 10);
    return true;
  }

  setForeground(active: boolean): void {
    if (this.foreground === active) return;
    this.foreground = active;
    const userId = this.currentUser()?.id;
    if (!active) this.cloudSync?.unsubscribeRealtime();
    else if (userId) {
      this.listenForCloudChanges(userId);
      void this.refreshCloudAppointments();
      void this.flushAppointmentWrites();
    }
  }

  async refreshCloudAppointments(history: boolean | 'completed' = false, limit = 250): Promise<void> {
    const userId = this.currentUser()?.id;
    if (!userId || !isUuid(userId) || !this.cloudSync) return;
    const rows = await this.cloudSync.fetchAppointments(history, limit);
    if (!rows || this.currentUser()?.id !== userId) return;
    const current = this.state();
    const remote = rows.map((row) => this.cloudSync!.appointmentFromRow(
      row, current.barbers.find((barber) => barber.id === row['barber_id']), current.shops ?? []
    ));
    const other = current.appointments.filter((item) => limit < 250 || this.finalStatuses.has(item.status) !== (history !== false));
    this.persistCloudView({ ...current, appointments: this.mergeAppointments([...other, ...remote], current.appointments, userId) });
  }

  loadCloudSection(scope: Exclude<SnapshotScope, 'initial' | 'catalog'>): Promise<void> {
    const userId = this.currentUser()?.id;
    if (!isUuid(userId) || !this.cloudSync || !this.network.isOnline()) return Promise.resolve();
    const key = userId + ':' + scope;
    const running = this.cloudSectionLoads.get(key);
    if (running) return running;
    const work = this.cloudSync.fetchSnapshot(userId, false, scope).then((snapshot) => {
      if (!snapshot || this.currentUser()?.id !== userId) return;
      const current = this.state();
      if (scope === 'clients') this.persistCloudView({ ...current, clients: snapshot.clients });
      if (scope === 'products') this.persistCloudView({
        ...current, products: snapshot.products, productCategories: snapshot.productCategories,
      });
      if (scope === 'finance') this.persistCloudView({
        ...current, expenses: snapshot.expenses, dailyCashCloses: snapshot.dailyCashCloses,
      });
    }).finally(() => this.cloudSectionLoads.delete(key));
    this.cloudSectionLoads.set(key, work);
    return work;
  }

  private mergeAppointments(remote: AppointmentItem[], local: AppointmentItem[], userId: string): AppointmentItem[] {
    const merged = new Map(remote.map((appointment) => [appointment.id, appointment]));
    for (const appointment of local) {
      if (appointment.cloudWrite?.userId === userId ||
          (!isUuid(appointment.id) && (appointment.clientId === userId ||
            this.barbers().some((barber) => barber.id === appointment.barberId && barber.ownerId === userId)))) {
        merged.set(appointment.id, appointment);
      }
    }
    return [...merged.values()];
  }

  private listenForCloudChanges(userId: string): void {
    if (!this.foreground || !isUuid(userId) || this.currentUser()?.id !== userId) return;
    this.cloudSync?.subscribeRealtime(
      () => void this.refreshCloudCatalog(userId),
      (id, row) => {
        if (!this.foreground || this.currentUser()?.id !== userId) return;
        const current = this.state();
        const previous = current.appointments.find((appointment) => appointment.id === id);
        if (previous?.cloudWrite || (!previous && !row)) return;
        const appointments = current.appointments.filter((appointment) => appointment.id !== id);
        if (row && this.cloudSync) {
          const appointment = this.cloudSync.appointmentFromRow(
            row, current.barbers.find((barber) => barber.id === row['barber_id']), current.shops ?? []
          );
          appointments.push(appointment);
          if (appointment.status === 'called' && previous?.calledAt !== appointment.calledAt) {
            this.lastTurnTransition.set({
              appointmentId: id, status: 'called', barberName: appointment.barberName,
              chairCode: appointment.chairCode, seq: (this.lastTurnTransition()?.seq ?? 0) + 1,
            });
          }
        }
        this.persistCloudView({ ...current, appointments });
      },
    );
  }

  private async refreshCloudCatalog(userId: string): Promise<void> {
    if (!this.cloudSync || this.currentUser()?.id !== userId) return;
    const catalog = await this.cloudSync.fetchSnapshot(userId, false, 'catalog');
    if (!catalog || this.currentUser()?.id !== userId) return;
    const current = this.state();
    this.persistCloudView({ ...current, shops: catalog.shops, barbers: catalog.barbers });
  }

  private persistCloudView(state: AppState): void {
    this.state.set(state);
    if (this.isReady()) {
      void this.offlineStorage.saveAppState(state, false).catch(() => {});
    }
  }

  private async flushAppointmentWrites(): Promise<void> {
    if (this.flushingAppointments || !this.network.isOnline() || !this.cloudSync) return;
    const cloud = this.cloudSync;
    const userId = this.currentUser()?.id;
    if (!isUuid(userId)) return;
    this.flushingAppointments = true;
    const attempted = new Set<string>();
    try {
      while (this.currentUser()?.id === userId && this.network.isOnline()) {
        if (!await this.pendingSave) break;
        const pending = this.appointments().find((appointment) =>
          appointment.cloudWrite?.userId === userId && !attempted.has(appointment.cloudWrite.revision)
        );
        const revision = pending?.cloudWrite?.revision;
        if (!pending || !revision) break;
        attempted.add(revision);
        let failed = false;
        try {
          await cloud.saveAppointment(pending, userId);
        } catch {
          failed = this.network.isOnline();
          if (!failed) break;
        }
        if (this.currentUser()?.id !== userId) break;
        const current = this.state();
        this.persistCloudView({
          ...current,
          appointments: current.appointments.map((appointment) => appointment.cloudWrite?.revision === revision
            ? { ...appointment, cloudWrite: failed ? appointment.cloudWrite : undefined,
              cloudWriteFailed: failed, syncStatus: failed ? 'pending' : 'synced' }
            : appointment),
        });
      }
    } finally {
      this.flushingAppointments = false;
    }
  }

  consumeAutoOpenTrustedCatalog(): boolean {
    const shouldOpen = this.pendingAutoOpenTrustedCatalog();
    if (shouldOpen) {
      this.pendingAutoOpenTrustedCatalog.set(false);
    }
    return shouldOpen;
  }

  setPendingDeepLink(link: { barberId: string; trusted: boolean; checkin: boolean } | null): void {
    this.pendingDeepLink.set(link);
  }

  consumePendingDeepLink(): { barberId: string; trusted: boolean; checkin: boolean } | null {
    const current = this.pendingDeepLink();
    if (current) {
      this.pendingDeepLink.set(null);
    }
    return current;
  }

  setMonthlySavingsTargetPct(pct: number): void {
    const clamped = Math.min(90, Math.max(0, Math.round(pct)));
    this.patchCurrentAccount({ monthlySavingsTargetPct: clamped });
  }

  // ---------------------------------------------------------------------------
  // Client profile, Trusted Barber & Arrival Alert Distance
  // ---------------------------------------------------------------------------

  updateClientProfile(input: {
    name?: string;
    phone?: string;
    preferredCutNote?: string;
    trustedBarberId?: string | null;
    openTrustedCatalogFirst?: boolean;
    clientGeofenceAlertMeters?: number;
    homeLocation?: HomeLocation | null;
  }): void {
    const user = this.currentUser();
    if (!user) return;
    const nextName = input.name?.trim() || user.name;
    const patch: Partial<UserAccount> = {
      name: nextName,
      avatarInitials: computeInitials(nextName),
      ...(input.phone !== undefined ? { phone: formatPhoneNumber(input.phone) } : {}),
      ...(input.preferredCutNote !== undefined
        ? { preferredCutNote: input.preferredCutNote.trim() }
        : {}),
      ...(input.trustedBarberId !== undefined ? { trustedBarberId: input.trustedBarberId } : {}),
      ...(input.openTrustedCatalogFirst !== undefined
        ? { openTrustedCatalogFirst: input.openTrustedCatalogFirst }
        : {}),
      ...(input.homeLocation !== undefined ? { homeLocation: input.homeLocation } : {}),
      ...(input.clientGeofenceAlertMeters !== undefined
        ? {
            clientGeofenceAlertMeters: Math.min(
              1000,
              Math.max(50, Math.round(input.clientGeofenceAlertMeters))
            ),
          }
        : {}),
    };
    this.patchCurrentAccount(patch);
  }

  async requestEmailChange(newEmail: string): Promise<{
    ok: boolean;
    error?: string;
    mode?: 'supabase' | 'local_otp';
    demoCode?: string;
  }> {
    const user = this.currentUser();
    if (!user) {
      return { ok: false, error: 'Debes iniciar sesión para cambiar tu correo.' };
    }
    const normalized = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      return { ok: false, error: 'Escribe un correo electrónico válido.' };
    }
    if (normalized === user.email.toLowerCase()) {
      return { ok: false, error: 'Ese ya es tu correo actual.' };
    }
    const taken = this.state().registeredAccounts.some(
      (acc) => acc.id !== user.id && acc.email.toLowerCase() === normalized
    );
    if (taken) {
      return { ok: false, error: 'Ese correo ya está registrado en otra cuenta.' };
    }

    if (this.supabase?.isCloudReady() && this.supabase.client) {
      const { error } = await this.supabase.client.auth.updateUser({ email: normalized });
      if (error) {
        return { ok: false, error: error.message };
      }
      this.pendingEmailChange.set({
        newEmail: normalized,
        code: '',
        mode: 'supabase',
        expiresAt: Date.now() + 24 * 60 * 60_000,
      });
      return { ok: true, mode: 'supabase' };
    }

    const code = String(Math.floor(100000 + Math.random() * 900000));
    this.pendingEmailChange.set({
      newEmail: normalized,
      code,
      mode: 'local_otp',
      expiresAt: Date.now() + 10 * 60_000,
    });
    return { ok: true, mode: 'local_otp', demoCode: code };
  }

  confirmEmailChangeWithCode(inputCode: string): { ok: boolean; error?: string } {
    const pending = this.pendingEmailChange();
    if (!pending) {
      return { ok: false, error: 'No hay un cambio de correo pendiente.' };
    }
    if (Date.now() > pending.expiresAt) {
      this.pendingEmailChange.set(null);
      return { ok: false, error: 'El código expiró. Solicita uno nuevo.' };
    }
    if (inputCode.trim() !== pending.code) {
      return { ok: false, error: 'Código incorrecto. Verifica los 6 dígitos.' };
    }
    this.patchCurrentAccount({ email: pending.newEmail });
    this.pendingEmailChange.set(null);
    return { ok: true };
  }

  cancelPendingEmailChange(): void {
    this.pendingEmailChange.set(null);
  }

  setTrustedBarber(barberId: string | null): void {
    this.patchCurrentAccount({ trustedBarberId: barberId });
  }

  setOpenTrustedCatalogFirst(enabled: boolean): void {
    this.patchCurrentAccount({ openTrustedCatalogFirst: enabled });
  }

  setClientGeofenceAlertMeters(meters: number): void {
    const clamped = Math.min(1000, Math.max(50, Math.round(meters)));
    this.patchCurrentAccount({ clientGeofenceAlertMeters: clamped });
  }

  // ---------------------------------------------------------------------------
  // 6-Tier Plan Switcher & Feature Entitlements
  // ---------------------------------------------------------------------------

  switchPlanTier(nextTier: PlanTier, shopName?: string): { ok: boolean; error?: string } {
    const user = this.currentUser();
    if (!user) return { ok: false, error: 'Inicia sesión para cambiar tu plan.' };
    if (user.role === 'client') {
      return { ok: false, error: 'Solo cuentas de barbero o barbería pueden cambiar de plan.' };
    }
    if (this.supabase?.isCloudReady() && !user.isSuperAdmin && nextTier !== 'barber_free') {
      return {
        ok: false,
        error: 'Activa tu plan desde Ajustes → Suscripción.',
      };
    }

    this.applySyncedPlanTier(nextTier, undefined, shopName);
    return { ok: true };
  }

  applySyncedPlanTier(nextTier: PlanTier, roleOverride?: UserRole, shopName?: string): void {
    const user = this.currentUser();
    if (!user || user.role === 'client') return;
    const def = getPlanDefinition(nextTier);
    const nextRole: UserRole =
      roleOverride ?? (def.track === 'barbershop' ? 'shop_owner' : 'barber');
    const nextKind: BarberKind = def.track === 'barbershop' ? 'barbershop' : 'independent';

    this.updateState((current) => {
      const updatedUser: UserAccount = { ...user, role: nextRole, planTier: nextTier };
      const updatedAccounts = current.registeredAccounts.map((acc) =>
        acc.id === user.id ? { ...acc, role: nextRole, planTier: nextTier } : acc
      );
      const updatedShops = (current.shops ?? []).map((shop) =>
        shop.ownerId === user.id && shopName?.trim()
          ? { ...shop, name: shopName.trim() }
          : shop
      );
      const updatedBarbers = current.barbers.map((barber) =>
        barber.ownerId === user.id || barber.id === user.barberId
          ? {
              ...barber,
              planTier: nextTier,
              kind: nextKind,
              shopName: shopName?.trim() || barber.shopName,
            }
          : barber
      );

      return {
        ...current,
        currentUser: this.sanitizeUser(updatedUser),
        registeredAccounts: updatedAccounts,
        shops: updatedShops,
        barbers: updatedBarbers,
      };
    });
  }

  upgradeBarberToBarbershop(shopName?: string): { ok: boolean; error?: string } {
    return this.switchPlanTier('shop_pro', shopName);
  }

  switchSuperAdminMode(
    role: UserRole,
    planTier?: PlanTier
  ): { ok: boolean; error?: string; route?: string } {
    const user = this.currentUser();
    if (!user || !user.isSuperAdmin) {
      return { ok: false, error: 'Solo el super-admin puede cambiar de modo.' };
    }

    if (role === 'client') {
      this.updateState((current) => {
        const updatedUser: UserAccount = { ...user, role: 'client' };
        const hasExisting = current.registeredAccounts.some((acc) => acc.id === user.id);
        const updatedAccounts = hasExisting
          ? current.registeredAccounts.map((acc) =>
              acc.id === user.id ? { ...acc, role: 'client' as UserRole } : acc
            )
          : [...current.registeredAccounts, updatedUser];
        return {
          ...current,
          currentUser: this.sanitizeUser(updatedUser),
          registeredAccounts: updatedAccounts,
        };
      });
      return { ok: true, route: '/client/home' };
    }

    const nextTier: PlanTier =
      planTier ?? (role === 'shop_owner' ? 'shop_pro' : 'barber_free');
    const def = getPlanDefinition(nextTier);
    const nextRole: UserRole = def.track === 'barbershop' ? 'shop_owner' : 'barber';
    const nextKind: BarberKind = def.track === 'barbershop' ? 'barbershop' : 'independent';

    const genId = (prefix: string): string =>
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${prefix}-${Date.now()}`;

    this.updateState((current) => {
      const existingShop = (current.shops ?? []).find((s) => s.ownerId === user.id);
      const existingBarber = current.barbers.find(
        (b) => b.ownerId === user.id || (user.barberId ? b.id === user.barberId : false)
      );

      const firstName = user.name.trim().split(/\s+/)[0] || 'Jevi';
      const defaultShopName =
        nextRole === 'shop_owner' ? `Barbería ${firstName}` : `Studio ${firstName}`;
      const shopId = existingShop?.id ?? existingBarber?.shopId ?? genId('shop');
      const barberId = existingBarber?.id ?? genId('barber');

      const ensuredShops = existingShop
        ? (current.shops ?? [])
        : [
            ...(current.shops ?? []),
            {
              id: shopId,
              ownerId: user.id,
              name: existingBarber?.shopName || defaultShopName,
              district: existingBarber?.district || 'Santo Domingo',
              address: existingBarber?.address || 'Santo Domingo',
              workingHours: existingBarber?.workingHours || 'Lun - Sáb · 9:00 AM - 7:30 PM',
              latitude: existingBarber?.latitude ?? 18.4721,
              longitude: existingBarber?.longitude ?? -69.9396,
              geofenceRadiusMeters: DEFAULT_GEOFENCE_ALERT_METERS,
              photos: [],
              isOpen: true,
            },
          ];

      const ensuredBarbers = existingBarber
        ? current.barbers.map((barber) =>
            barber.id === existingBarber.id
              ? { ...barber, planTier: nextTier, kind: nextKind, shopId }
              : barber
          )
        : [
            ...current.barbers,
            {
              id: barberId,
              ownerId: user.id,
              shopId,
              planTier: nextTier,
              commissionPct: nextRole === 'shop_owner' ? 60 : 100,
              name: user.name,
              shopName: existingShop?.name || defaultShopName,
              specialty: 'Cortes modernos y barba',
              kind: nextKind,
              district: existingShop?.district || 'Santo Domingo',
              address: existingShop?.address || 'Santo Domingo',
              latitude: existingShop?.latitude ?? 18.4721,
              longitude: existingShop?.longitude ?? -69.9396,
              rating: 5.0,
              reviewCount: 0,
              chairLabel: nextRole === 'shop_owner' ? 'Silla #1' : 'Estudio #1',
              initials: computeInitials(user.name),
              isAvailable: true,
              workingHours: existingShop?.workingHours || 'Lun - Sáb · 9:00 AM - 7:30 PM',
              services: [
                {
                  id: genId('srv'),
                  barberId,
                  shopId,
                  name: 'Skin Fade',
                  category: 'Corte',
                  durationMinutes: 35,
                  priceDop: 500,
                  presetKey: 'skin-fade',
                  imageUrl: getPresetImageUrl('skin-fade'),
                  active: true,
                },
              ],
            },
          ];

      const updatedUser: UserAccount = {
        ...user,
        role: nextRole,
        planTier: nextTier,
        barberId,
      };
      const hasExisting = current.registeredAccounts.some((acc) => acc.id === user.id);
      const updatedAccounts = hasExisting
        ? current.registeredAccounts.map((acc) =>
            acc.id === user.id
              ? { ...acc, role: nextRole, planTier: nextTier, barberId }
              : acc
          )
        : [...current.registeredAccounts, updatedUser];

      return {
        ...current,
        currentUser: this.sanitizeUser(updatedUser),
        registeredAccounts: updatedAccounts,
        shops: ensuredShops,
        barbers: ensuredBarbers,
      };
    });

    return { ok: true, route: '/pro/queue' };
  }

  // ---------------------------------------------------------------------------
  // Shop CRUD, GPS Location, Geofence Alert Radius & Photo Gallery
  // ---------------------------------------------------------------------------

  addShop(input: {
    name: string;
    businessType?: BusinessType;
    district: string;
    address: string;
    workingHours?: string;
    scheduleOverrides?: ScheduleOverride[];
    latitude?: number;
    longitude?: number;
    geofenceRadiusMeters?: number;
    chairCount?: number;
    cardPaymentLink?: string;
  }): { ok: boolean; error?: string; shop?: ShopItem } {
    const user = this.currentUser();
    if (!user || !this.isProUser()) {
      return { ok: false, error: 'No tienes permiso para crear locales.' };
    }
    if (this.isOperationalWriteLocked()) {
      return { ok: false, error: this.paywallErrorMsg };
    }
    const plan = this.currentPlanDefinition();
    const ownerShops = this.shops().filter((s) => s.ownerId === user.id);
    if (plan.maxShops !== null && ownerShops.length >= plan.maxShops) {
      return {
        ok: false,
        error: `${plan.name} permite máximo ${plan.maxShops} local(es). Sube tu plan para agregar más sucursales.`,
      };
    }

    const normalizedName = normalizeShopNameKey(input.name.trim() || 'Nuevo Local');
    const duplicate = ownerShops.some(
      (s) => normalizeShopNameKey(s.name) === normalizedName
    );
    if (duplicate) {
      return {
        ok: false,
        error: 'Ya tienes un local registrado con ese nombre.',
      };
    }

    const rawCardLink = String(input.cardPaymentLink ?? '').trim();
    const normalizedCardLink = rawCardLink ? normalizeHttpsPaymentLink(rawCardLink) : undefined;
    if (rawCardLink && !normalizedCardLink) {
      return { ok: false, error: 'El link de pago AZUL / tarjeta debe iniciar con https://.' };
    }

    const shop: ShopItem = {
      id: crypto.randomUUID(),
      ownerId: user.id,
      name: input.name.trim() || 'Nuevo Local',
      businessType: normalizeBusinessType(input.businessType),
      district: input.district.trim() || 'Santo Domingo',
      address: input.address.trim() || input.district.trim() || 'Santo Domingo',
      workingHours: input.workingHours?.trim() || 'Lun - Sáb · 9:00 AM - 7:30 PM',
      scheduleOverrides: input.scheduleOverrides ?? [],
      latitude: Number.isFinite(input.latitude) ? Number(input.latitude) : 18.4721,
      longitude: Number.isFinite(input.longitude) ? Number(input.longitude) : -69.9396,
      geofenceRadiusMeters: Math.min(
        1000,
        Math.max(50, Math.round(input.geofenceRadiusMeters ?? DEFAULT_GEOFENCE_ALERT_METERS))
      ),
      chairCount: Math.max(
        1,
        Math.min(MAX_SHOP_CHAIR_COUNT, Math.round(input.chairCount ?? DEFAULT_SHOP_CHAIR_COUNT))
      ),
      bankAccounts: [],
      cardPaymentLink: normalizedCardLink,
      photos: [],
      isOpen: true,
    };

    this.updateState((current) => ({ ...current, shops: [...(current.shops ?? []), shop] }));
    return { ok: true, shop };
  }

  updateShop(
    shopId: string,
    patch: Partial<
      Pick<
        ShopItem,
        | 'name'
        | 'businessType'
        | 'district'
        | 'address'
        | 'workingHours'
        | 'scheduleOverrides'
        | 'latitude'
        | 'longitude'
        | 'geofenceRadiusMeters'
        | 'chairCount'
        | 'bankAccounts'
        | 'cardPaymentLink'
        | 'photos'
        | 'isOpen'
      >
    >
  ): { ok: boolean; error?: string } {
    const existing = this.getShopById(shopId);
    if (!existing) {
      return { ok: false, error: 'Local no encontrado.' };
    }
    if (patch.name !== undefined) {
      const nextKey = normalizeShopNameKey(patch.name);
      const duplicate = this.shops().some(
        (s) => s.id !== shopId && s.ownerId === existing.ownerId && normalizeShopNameKey(s.name) === nextKey
      );
      if (duplicate) {
        return { ok: false, error: 'Ya existe otro local con ese nombre.' };
      }
    }
    if (typeof patch.chairCount === 'number') {
      const activeInShop = this.barbers().filter((b) => b.shopId === shopId).length;
      if (patch.chairCount < activeInShop) {
        return {
          ok: false,
          error: `Hay ${activeInShop} barbero(s) activos en este local. No puedes bajar las sillas de ${activeInShop}.`,
        };
      }
    }

    let normalizedCardLinkPatch: { cardPaymentLink?: string } = {};
    if (patch.cardPaymentLink !== undefined) {
      const rawLink = String(patch.cardPaymentLink ?? '').trim();
      if (!rawLink) {
        normalizedCardLinkPatch = { cardPaymentLink: undefined };
      } else {
        const safe = normalizeHttpsPaymentLink(rawLink);
        if (!safe) {
          return { ok: false, error: 'El link de pago AZUL / tarjeta debe iniciar con https://.' };
        }
        normalizedCardLinkPatch = { cardPaymentLink: safe };
      }
    }

    const sanitizedPatch = {
      ...patch,
      ...normalizedCardLinkPatch,
      ...(typeof patch.chairCount === 'number'
        ? { chairCount: Math.max(1, Math.min(MAX_SHOP_CHAIR_COUNT, Math.round(patch.chairCount))) }
        : {}),
    };

    this.updateState((current) => {
      const nextShops = (current.shops ?? []).map((shop) =>
        shop.id === shopId ? { ...shop, ...sanitizedPatch } : shop
      );
      const updatedShop = nextShops.find((s) => s.id === shopId);
      const nextBarbers = updatedShop
        ? current.barbers.map((barber) =>
            barber.shopId === shopId
              ? {
                  ...barber,
                  shopName: updatedShop.name,
                  district: updatedShop.district,
                  address: updatedShop.address,
                  latitude: updatedShop.latitude,
                  longitude: updatedShop.longitude,
                  workingHours: updatedShop.workingHours,
                  scheduleOverrides: updatedShop.scheduleOverrides ?? barber.scheduleOverrides ?? [],
                }
              : barber
          )
        : current.barbers;

      return { ...current, shops: nextShops, barbers: nextBarbers };
    });
    return { ok: true };
  }

  addShopBankAccount(
    shopId: string,
    input: Omit<BankAccountInfo, 'id'>
  ): { ok: boolean; error?: string; account?: BankAccountInfo } {
    const shop = this.getShopById(shopId);
    if (!shop) return { ok: false, error: 'Local no encontrado.' };
    if (!input.bankName.trim() || !input.accountNumber.trim() || !input.holderName.trim()) {
      return { ok: false, error: 'Completa banco, número de cuenta y titular.' };
    }
    const account: BankAccountInfo = {
      id: `bank-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      bankName: input.bankName.trim(),
      accountType: input.accountType === 'Corriente' ? 'Corriente' : 'Ahorro',
      accountNumber: input.accountNumber.trim(),
      holderName: input.holderName.trim(),
      taxId: input.taxId?.trim() || undefined,
    };
    this.updateShop(shopId, { bankAccounts: [...(shop.bankAccounts ?? []), account] });
    return { ok: true, account };
  }

  removeShopBankAccount(shopId: string, accountId: string): void {
    const shop = this.getShopById(shopId);
    if (!shop) return;
    this.updateShop(shopId, {
      bankAccounts: (shop.bankAccounts ?? []).filter((a) => a.id !== accountId),
    });
  }

  getShopChairSlots(shopId: string, excludeBarberId?: string | null): ChairSlotStatus[] {
    const shop = this.getShopById(shopId);
    const activeShopBarbers = this.barbers().filter((b) => b.shopId === shopId);
    return computeShopChairSlots(
      shop?.chairCount ?? DEFAULT_SHOP_CHAIR_COUNT,
      activeShopBarbers,
      excludeBarberId
    );
  }

  getNextAvailableChair(shopId: string, excludeBarberId?: string | null): ChairSlotStatus | null {
    return this.getShopChairSlots(shopId, excludeBarberId).find((slot) => slot.available) ?? null;
  }

  updateShopLocation(
    shopId: string,
    latitude: number,
    longitude: number,
    geofenceRadiusMeters?: number
  ): void {
    const patch: Partial<ShopItem> = { latitude, longitude };
    if (typeof geofenceRadiusMeters === 'number') {
      patch.geofenceRadiusMeters = Math.min(1000, Math.max(50, Math.round(geofenceRadiusMeters)));
    }
    this.updateShop(shopId, patch);
  }

  addShopPhoto(shopId: string, photoUrl: string): { ok: boolean; error?: string } {
    const shop = this.getShopById(shopId);
    if (!shop) return { ok: false, error: 'Local no encontrado.' };
    const plan = this.currentPlanDefinition();
    const currentPhotos = shop.photos ?? [];
    if (currentPhotos.length >= plan.maxShopPhotos) {
      return {
        ok: false,
        error: `${plan.name} permite máximo ${plan.maxShopPhotos} foto(s) del local.`,
      };
    }
    this.updateShop(shopId, { photos: [...currentPhotos, photoUrl] });
    return { ok: true };
  }

  removeShopPhoto(shopId: string, photoUrl: string): void {
    const shop = this.getShopById(shopId);
    if (!shop) return;
    this.updateShop(shopId, { photos: (shop.photos ?? []).filter((p) => p !== photoUrl) });
  }

  toggleShopOpen(shopId: string): void {
    const shop = this.getShopById(shopId);
    if (!shop) return;
    this.updateShop(shopId, { isOpen: !shop.isOpen });
  }

  deleteShop(shopId: string): { ok: boolean; error?: string } {
    const user = this.currentUser();
    if (!user || !this.isProUser()) {
      return { ok: false, error: 'No tienes permiso para eliminar locales.' };
    }
    const ownerShops = this.shops().filter((s) => s.ownerId === user.id);
    if (ownerShops.length <= 1) {
      return { ok: false, error: 'Debes mantener al menos un local activo.' };
    }
    const target = ownerShops.find((s) => s.id === shopId);
    if (!target) {
      return { ok: false, error: 'Local no encontrado.' };
    }
    const fallbackShop = ownerShops.find((s) => s.id !== shopId)!;

    this.updateState((current) => ({
      ...current,
      shops: (current.shops ?? []).filter((s) => s.id !== shopId),
      barbers: current.barbers.map((barber) =>
        barber.shopId === shopId
          ? {
              ...barber,
              shopId: fallbackShop.id,
              shopName: fallbackShop.name,
              district: fallbackShop.district,
              address: fallbackShop.address,
              latitude: fallbackShop.latitude,
              longitude: fallbackShop.longitude,
              workingHours: fallbackShop.workingHours,
            }
          : barber
      ),
    }));
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Barber CRUD
  // ---------------------------------------------------------------------------

  updateBarberProfile(input: {
    barberId?: string;
    shopId?: string;
    name?: string;
    shopName?: string;
    specialty?: string;
    roleTitle?: string;
    district?: string;
    address?: string;
    chairLabel?: string;
    workingHours?: string;
    scheduleOverrides?: ScheduleOverride[];
    commissionPct?: number;
    isAvailable?: boolean;
  }): { ok: boolean; error?: string } {
    const user = this.currentUser();
    const targetId = input.barberId || user?.barberId;
    if (!targetId) return { ok: false, error: 'Barbero no encontrado.' };

    const currentBarber = this.allBarbers().find((b) => b.id === targetId);
    const targetShopId = input.shopId ?? currentBarber?.shopId;
    let resolvedChairLabel = input.chairLabel;

    if (
      targetShopId &&
      currentBarber?.kind === 'barbershop' &&
      (input.chairLabel !== undefined || (input.shopId && input.shopId !== currentBarber.shopId))
    ) {
      const requestedNum = parseChairNumber(input.chairLabel ?? currentBarber.chairLabel);
      const slots = this.getShopChairSlots(targetShopId, targetId);
      const shop = this.getShopById(targetShopId);
      const shopChanged = Boolean(input.shopId && input.shopId !== currentBarber.shopId);
      if (shopChanged && input.chairLabel === undefined) {
        const preferred = requestedNum !== null ? slots.find((s) => s.number === requestedNum) : undefined;
        const autoSlot = preferred?.available ? preferred : slots.find((s) => s.available);
        if (!autoSlot) {
          return {
            ok: false,
            error: `No hay sillas disponibles en ${shop?.name ?? 'el local destino'}.`,
          };
        }
        resolvedChairLabel = autoSlot.label;
      } else if (requestedNum !== null) {
        const slot = slots.find((s) => s.number === requestedNum);
        if (!slot) {
          const cap = shop?.chairCount ?? DEFAULT_SHOP_CHAIR_COUNT;
          return {
            ok: false,
            error: `Este local solo tiene ${cap === 1 ? '1 silla' : cap + ' sillas'}.`,
          };
        }
        if (!slot.available) {
          return {
            ok: false,
            error: `${slot.label} ya está ocupada por ${slot.occupiedByName}. No se puede asignar.`,
          };
        }
        resolvedChairLabel = formatChairLabel(requestedNum, false);
      }
    }

    this.updateState((current) => {
      const nextShop = input.shopId
        ? (current.shops ?? []).find((s) => s.id === input.shopId) ?? null
        : null;

      const nextBarbers = current.barbers.map((barber) => {
        if (barber.id !== targetId) return barber;
        const nextName = input.name?.trim() || barber.name;
        const shopChanged = Boolean(nextShop && nextShop.id !== barber.shopId);
        return {
          ...barber,
          name: nextName,
          initials: computeInitials(nextName),
          ...(nextShop
            ? {
                shopId: nextShop.id,
                shopName: nextShop.name,
                district: nextShop.district,
                address: nextShop.address,
                latitude: nextShop.latitude,
                longitude: nextShop.longitude,
                workingHours: nextShop.workingHours,
              }
            : {}),
          ...(!shopChanged && input.shopName !== undefined ? { shopName: input.shopName.trim() } : {}),
          ...(input.specialty !== undefined ? { specialty: input.specialty.trim() } : {}),
          ...(input.roleTitle !== undefined ? { roleTitle: input.roleTitle.trim() || undefined } : {}),
          ...(!shopChanged && input.district !== undefined ? { district: input.district.trim() } : {}),
          ...(!shopChanged && input.address !== undefined ? { address: input.address.trim() } : {}),
          ...(resolvedChairLabel !== undefined ? { chairLabel: resolvedChairLabel.trim() } : {}),
          ...(!shopChanged && input.workingHours !== undefined ? { workingHours: input.workingHours.trim() } : {}),
          ...(input.scheduleOverrides !== undefined ? { scheduleOverrides: input.scheduleOverrides } : {}),
          ...(input.commissionPct !== undefined
            ? { commissionPct: Math.min(100, Math.max(0, Math.round(input.commissionPct))) }
            : {}),
          ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
        };
      });

      const updatedUser =
        user && user.barberId === targetId && input.name?.trim()
          ? { ...user, name: input.name.trim(), avatarInitials: computeInitials(input.name.trim()) }
          : current.currentUser;

      return { ...current, barbers: nextBarbers, currentUser: updatedUser };
    });
    return { ok: true };
  }

  addShopBarber(input: {
    shopId: string;
    name: string;
    specialty: string;
    roleTitle?: string;
    chairLabel?: string;
    commissionPct?: number;
  }): { ok: boolean; error?: string; barber?: BarberProfile } {
    const user = this.currentUser();
    if (!user || !this.isProUser()) {
      return { ok: false, error: 'No tienes permiso para agregar barberos.' };
    }
    if (this.isOperationalWriteLocked()) {
      return { ok: false, error: this.paywallErrorMsg };
    }
    const plan = this.currentPlanDefinition();
    const existingCount = this.barbers().filter((b) => b.ownerId === user.id).length;
    if (plan.maxBarbers !== null && existingCount >= plan.maxBarbers) {
      return {
        ok: false,
        error: `${plan.name} permite máximo ${plan.maxBarbers} barbero(s).`,
      };
    }

    const shop = this.getShopById(input.shopId);
    const slots = this.getShopChairSlots(input.shopId);
    const requestedNum = parseChairNumber(input.chairLabel);
    let resolvedChairLabel: string;
    if (requestedNum !== null) {
      const slot = slots.find((s) => s.number === requestedNum);
      if (!slot) {
        const cap = shop?.chairCount ?? DEFAULT_SHOP_CHAIR_COUNT;
        return {
          ok: false,
          error: `Este local solo tiene ${cap === 1 ? '1 silla' : cap + ' sillas'}. Aumenta la cantidad en Editar local.`,
        };
      }
      if (!slot.available) {
        return {
          ok: false,
          error: `${slot.label} ya está ocupada por ${slot.occupiedByName}. Elige una silla disponible.`,
        };
      }
      resolvedChairLabel = slot.label;
    } else {
      const freeSlot = slots.find((s) => s.available);
      if (!freeSlot) {
        return {
          ok: false,
          error: `No hay sillas disponibles en ${shop?.name ?? 'este local'}. Aumenta la cantidad de sillas en Editar local.`,
        };
      }
      resolvedChairLabel = freeSlot.label;
    }

    const cleanName = input.name.trim() || 'Nuevo Barbero';
    const newBarberId = crypto.randomUUID();
    const templateOwnerBarber =
      this.barbers().find(
        (b) => b.ownerId === user.id && b.shopId === input.shopId && b.services.some((s) => s.active && !s.deletedAt)
      ) ??
      this.barbers().find((b) => b.ownerId === user.id && b.services.some((s) => s.active && !s.deletedAt));

    const seededServices: ServiceItem[] = templateOwnerBarber
      ? templateOwnerBarber.services
          .filter((s) => s.active && !s.deletedAt)
          .slice(0, 6)
          .map((s) => ({
            ...s,
            id: crypto.randomUUID(),
            barberId: newBarberId,
            shopId: input.shopId,
            deletedAt: null,
            syncStatus: this.network.isOnline() ? 'synced' : 'pending',
          }))
      : [
          {
            id: crypto.randomUUID(),
            barberId: newBarberId,
            shopId: input.shopId,
            name: 'Skin Fade',
            category: 'Corte',
            durationMinutes: 35,
            priceDop: 500,
            presetKey: 'skin-fade',
            imageUrl: getPresetImageUrl('skin-fade'),
            active: true,
            deletedAt: null,
          },
        ];

    const barber: BarberProfile = {
      id: newBarberId,
      ownerId: user.id,
      shopId: input.shopId,
      planTier: this.currentPlanTier(),
      commissionPct: input.commissionPct ?? 55,
      name: cleanName,
      shopName: shop?.name ?? 'Barbería',
      specialty: input.specialty.trim() || 'Cortes modernos y barba',
      roleTitle: input.roleTitle?.trim() || undefined,
      kind: 'barbershop',
      district: shop?.district ?? 'Santo Domingo',
      address: shop?.address ?? '',
      latitude: shop?.latitude ?? 18.4721,
      longitude: shop?.longitude ?? -69.9396,
      rating: 5.0,
      reviewCount: 0,
      chairLabel: resolvedChairLabel,
      initials: computeInitials(cleanName),
      isAvailable: true,
      deletedAt: null,
      workingHours: shop?.workingHours ?? 'Lun - Sáb · 9:00 AM - 7:30 PM',
      services: seededServices,
    };

    this.updateState((current) => ({ ...current, barbers: [...current.barbers, barber] }));
    return { ok: true, barber };
  }

  toggleBarberAvailable(barberId: string): void {
    const barber = this.getBarberById(barberId);
    if (!barber) return;
    this.updateBarberProfile({ barberId, isAvailable: !barber.isAvailable });
  }

  deleteShopBarber(barberId: string): { ok: boolean; error?: string } {
    const user = this.currentUser();
    if (!user || !this.isProUser()) {
      return { ok: false, error: 'No tienes permiso para eliminar barberos.' };
    }
    if (barberId === user.barberId) {
      return { ok: false, error: 'No puedes eliminar el perfil principal del propietario.' };
    }
    const ownerBarbers = this.barbers().filter((b) => b.ownerId === user.id);
    if (ownerBarbers.length <= 1) {
      return { ok: false, error: 'Debes mantener al menos un barbero activo.' };
    }
    const exists = ownerBarbers.some((b) => b.id === barberId);
    if (!exists) {
      return { ok: false, error: 'Barbero no encontrado.' };
    }
    const deletedAt = new Date().toISOString();
    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.map((b) =>
        b.id === barberId ? { ...b, deletedAt, isAvailable: false } : b
      ),
    }));
    return { ok: true };
  }

  restoreShopBarber(barberId: string): {
    ok: boolean;
    error?: string;
    barber?: BarberProfile;
    reassignedChairLabel?: string;
  } {
    const user = this.currentUser();
    if (!user || !this.isProUser()) {
      return { ok: false, error: 'No tienes permiso para recuperar barberos.' };
    }
    const target = this.allBarbers().find(
      (b) => b.id === barberId && b.ownerId === user.id && Boolean(b.deletedAt)
    );
    if (!target) {
      return { ok: false, error: 'Barbero eliminado no encontrado.' };
    }
    const plan = this.currentPlanDefinition();
    const activeCount = this.barbers().filter((b) => b.ownerId === user.id).length;
    if (plan.maxBarbers !== null && activeCount >= plan.maxBarbers) {
      return {
        ok: false,
        error: `${plan.name} permite máximo ${plan.maxBarbers} barbero(s) activo(s).`,
      };
    }

    let nextChairLabel = target.chairLabel;
    let reassignedChairLabel: string | undefined;
    if (target.shopId) {
      const shop = this.getShopById(target.shopId);
      const slots = this.getShopChairSlots(target.shopId, barberId);
      const maxChairs = shop?.chairCount ?? DEFAULT_SHOP_CHAIR_COUNT;
      const prevNum = parseChairNumber(target.chairLabel);
      const prevSlot = prevNum !== null && prevNum <= maxChairs
        ? slots.find((s) => s.number === prevNum)
        : undefined;
      if (prevSlot?.available) {
        nextChairLabel = prevSlot.label;
      } else {
        const freeSlot = slots.find((s) => s.available && s.number <= maxChairs);
        if (!freeSlot) {
          return {
            ok: false,
            error: `No hay sillas disponibles en ${shop?.name ?? 'el local'}. Aumenta la cantidad de sillas o libera una primero.`,
          };
        }
        nextChairLabel = freeSlot.label;
        reassignedChairLabel = freeSlot.label;
      }
    }

    const restored: BarberProfile = {
      ...target,
      chairLabel: nextChairLabel,
      deletedAt: null,
      isAvailable: true,
    };
    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.map((b) => (b.id === barberId ? restored : b)),
    }));
    return { ok: true, barber: restored, reassignedChairLabel };
  }

  permanentlyDeleteShopBarber(barberId: string): void {
    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.filter((b) => b.id !== barberId),
    }));
  }

  // ---------------------------------------------------------------------------
  // Services & Cuts CRUD (with 7-day soft-delete trash)
  // ---------------------------------------------------------------------------

  addBarberService(
    barberId: string,
    input: {
      name: string;
      category: string;
      durationMinutes: number;
      priceDop?: number | null;
      priceType?: ServicePriceType;
      requiresDeposit?: boolean;
      depositDop?: number;
      presetKey?: string;
      imageUrl?: string;
      active?: boolean;
    }
  ): { ok: boolean; error?: string; service?: ServiceItem } {
    const barber = this.getBarberById(barberId);
    if (!barber) return { ok: false, error: 'Barbero no encontrado.' };
    if (this.isOperationalWriteLocked()) {
      return { ok: false, error: this.paywallErrorMsg };
    }
    const wantActive = input.active ?? true;
    const plan = getPlanDefinition(barber.planTier ?? this.currentPlanTier());
    const activeCount = barber.services.filter((s) => s.active && !s.deletedAt).length;

    if (wantActive && plan.maxActiveServices !== null && activeCount >= plan.maxActiveServices) {
      return {
        ok: false,
        error: `${plan.name} permite máximo ${plan.maxActiveServices} cortes o servicios activos. Sube tu plan para catálogo ilimitado.`,
      };
    }

    const service: ServiceItem = {
      id: crypto.randomUUID(),
      barberId,
      shopId: barber.shopId,
      name: input.name.trim(),
      category: input.category.trim() || 'Corte',
      durationMinutes: Math.min(600, Math.max(5, Math.round(input.durationMinutes || 30))),
      priceDop: Math.max(0, Math.round(Number(input.priceDop) || 0)),
      priceType: normalizeServicePriceType(input.priceType),
      requiresDeposit: Boolean(input.requiresDeposit),
      depositDop: input.requiresDeposit ? Math.max(0, Math.round(Number(input.depositDop) || 0)) : 0,
      presetKey: input.presetKey,
      imageUrl: input.imageUrl || getPresetImageUrl(input.presetKey),
      active: wantActive,
      deletedAt: null,
      syncStatus: this.network.isOnline() ? 'synced' : 'pending',
    };

    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.map((b) =>
        b.id === barberId ? { ...b, services: [...b.services, service] } : b
      ),
    }));
    return { ok: true, service };
  }

  updateBarberService(
    barberId: string,
    serviceId: string,
    patch: Partial<Omit<ServiceItem, 'id' | 'barberId'>>
  ): { ok: boolean; error?: string } {
    const barber = this.getBarberById(barberId);
    const existing = barber?.services.find((s) => s.id === serviceId && !s.deletedAt);
    if (!barber || !existing) return { ok: false, error: 'Servicio no encontrado.' };

    if (patch.active === true && !existing.active) {
      const plan = getPlanDefinition(barber.planTier ?? this.currentPlanTier());
      const activeCount = barber.services.filter((s) => s.active && !s.deletedAt).length;
      if (plan.maxActiveServices !== null && activeCount >= plan.maxActiveServices) {
        return {
          ok: false,
          error: `Límite alcanzado (${plan.maxActiveServices}/${plan.maxActiveServices} activos). Sube tu plan para activar más.`,
        };
      }
    }

    const normalizedPatch: Partial<Omit<ServiceItem, 'id' | 'barberId'>> =
      'priceDop' in patch
        ? { ...patch, priceDop: Math.max(0, Math.round(Number(patch.priceDop) || 0)) }
        : patch;

    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.map((b) =>
        b.id !== barberId
          ? b
          : {
              ...b,
              services: b.services.map((s) =>
                s.id === serviceId
                  ? {
                      ...s,
                      ...normalizedPatch,
                      syncStatus: this.network.isOnline() ? 'synced' : 'pending',
                    }
                  : s
              ),
            }
      ),
    }));
    return { ok: true };
  }

  deleteBarberService(barberId: string, serviceId: string): ServiceItem | null {
    const barber = this.getBarberById(barberId);
    const target = barber?.services.find((s) => s.id === serviceId && !s.deletedAt) ?? null;
    if (!target) return null;
    const deletedAt = new Date().toISOString();
    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.map((b) =>
        b.id === barberId
          ? {
              ...b,
              services: b.services.map((s) =>
                s.id === serviceId ? { ...s, active: false, deletedAt } : s
              ),
            }
          : b
      ),
    }));
    return { ...target, active: false, deletedAt };
  }

  restoreBarberService(barberId: string, serviceId: string): { ok: boolean; error?: string } {
    const barber = this.allBarbers().find((b) => b.id === barberId);
    const target = barber?.services.find((s) => s.id === serviceId && Boolean(s.deletedAt));
    if (!barber || !target) return { ok: false, error: 'Corte no encontrado en la papelera.' };

    const plan = getPlanDefinition(barber.planTier ?? this.currentPlanTier());
    const activeCount = barber.services.filter((s) => s.active && !s.deletedAt).length;
    const restoreAsActive = plan.maxActiveServices === null || activeCount < plan.maxActiveServices;

    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.map((b) =>
        b.id !== barberId
          ? b
          : {
              ...b,
              services: b.services.map((s) =>
                s.id === serviceId ? { ...s, deletedAt: null, active: restoreAsActive } : s
              ),
            }
      ),
    }));
    return {
      ok: true,
      error: restoreAsActive ? undefined : 'Restaurado como pausado (alcanzaste el límite de cortes activos).',
    };
  }

  permanentlyDeleteBarberService(barberId: string, serviceId: string): void {
    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.map((b) =>
        b.id === barberId
          ? { ...b, services: b.services.filter((s) => s.id !== serviceId) }
          : b
      ),
    }));
  }

  toggleServiceActive(barberId: string, serviceId: string): { ok: boolean; error?: string } {
    const barber = this.getBarberById(barberId);
    const service = barber?.services.find((s) => s.id === serviceId && !s.deletedAt);
    if (!service) return { ok: false, error: 'Servicio no encontrado.' };
    return this.updateBarberService(barberId, serviceId, { active: !service.active });
  }

  getClientCutPrice(barberId: string, serviceId: string): number | null {
    if (!barberId || !serviceId) return null;
    const raw = this.currentUser()?.clientCutPrices?.[`${barberId}:${serviceId}`];
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
  }

  setClientCutPrice(barberId: string, serviceId: string, priceDop: number | null): void {
    const user = this.currentUser();
    if (!user || !barberId || !serviceId) return;
    const key = `${barberId}:${serviceId}`;
    const nextMap: Record<string, number> = { ...(user.clientCutPrices ?? {}) };
    if (priceDop !== null && Number.isFinite(Number(priceDop)) && Number(priceDop) > 0) {
      nextMap[key] = Math.round(Number(priceDop));
    } else {
      delete nextMap[key];
    }
    const updatedUser: UserAccount = { ...user, clientCutPrices: nextMap };
    this.updateState((current) => ({
      ...current,
      currentUser: updatedUser,
      registeredAccounts: current.registeredAccounts.map((acc) =>
        acc.id === updatedUser.id ? updatedUser : acc
      ),
    }));
  }

  // ---------------------------------------------------------------------------
  // Private Client Database & Loyalty Stamps
  // ---------------------------------------------------------------------------

  addOrUpdateShopClient(input: {
    id?: string;
    ownerId?: string;
    linkedClientId?: string | null;
    name: string;
    phone?: string;
    preferredCut?: string;
    notes?: string;
    customPriceDop?: number | null;
  }): { ok: boolean; error?: string; client?: ShopClientItem } {
    const ownerId = input.ownerId || this.currentUser()?.id;
    if (!ownerId) return { ok: false, error: 'Sesión no válida.' };
    if (ownerId === this.currentUser()?.id && this.isOperationalWriteLocked()) {
      return { ok: false, error: this.paywallErrorMsg };
    }
    const cleanName = input.name.trim();
    if (!cleanName) return { ok: false, error: 'El nombre del cliente es obligatorio.' };

    const existingList = this.clients().filter((c) => c.ownerId === ownerId);
    const matchById = input.id ? existingList.find((c) => c.id === input.id) : undefined;
    if (matchById) {
      const customPriceDop =
        input.customPriceDop !== undefined
          ? input.customPriceDop !== null && Number(input.customPriceDop) > 0
            ? Math.round(Number(input.customPriceDop))
            : null
          : matchById.customPriceDop ?? null;
      const updated: ShopClientItem = {
        ...matchById,
        name: cleanName,
        phone:
          input.phone !== undefined ? formatPhoneNumber(input.phone) : matchById.phone,
        preferredCut: input.preferredCut?.trim() ?? matchById.preferredCut,
        notes: input.notes?.trim() ?? matchById.notes,
        customPriceDop,
      };
      this.updateState((current) => ({
        ...current,
        clients: (current.clients ?? []).map((c) => (c.id === updated.id ? updated : c)),
      }));
      return { ok: true, client: updated };
    }

    const plan = this.currentPlanDefinition();
    if (
      ownerId === this.currentUser()?.id &&
      plan.maxClients !== null &&
      existingList.length >= plan.maxClients
    ) {
      return {
        ok: false,
        error: `${plan.name} permite hasta ${plan.maxClients} clientes. Sube tu plan para base ilimitada.`,
      };
    }

    const created: ShopClientItem = {
      id: `cli-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      linkedClientId: input.linkedClientId ?? null,
      name: cleanName,
      phone: input.phone ? formatPhoneNumber(input.phone) : undefined,
      preferredCut: input.preferredCut?.trim(),
      notes: input.notes?.trim(),
      visitCount: 0,
      loyaltyStamps: 0,
      totalSpentDop: 0,
      customPriceDop:
        input.customPriceDop !== undefined &&
        input.customPriceDop !== null &&
        Number(input.customPriceDop) > 0
          ? Math.round(Number(input.customPriceDop))
          : null,
      lastVisitAt: null,
      createdAt: new Date().toISOString(),
    };
    this.updateState((current) => ({ ...current, clients: [...(current.clients ?? []), created] }));
    return { ok: true, client: created };
  }

  deleteShopClient(clientId: string): void {
    this.updateState((current) => ({
      ...current,
      clients: (current.clients ?? []).filter((c) => c.id !== clientId),
    }));
  }

  private upsertClientForBooking(
    ownerId: string | undefined,
    info: { name: string; phone?: string; linkedClientId?: string | null; preferredCut?: string }
  ): string | null {
    if (!ownerId) return null;
    const normPhone = (info.phone ?? '').replace(/\D+/g, '');
    const normName = info.name.trim().toLowerCase();
    const existing = this.clients().find(
      (c) =>
        c.ownerId === ownerId &&
        ((info.linkedClientId && c.linkedClientId === info.linkedClientId) ||
          (normPhone && (c.phone ?? '').replace(/\D+/g, '') === normPhone) ||
          c.name.trim().toLowerCase() === normName)
    );
    if (existing) return existing.id;

    const ownerAcc = this.state().registeredAccounts.find((a) => a.id === ownerId);
    const plan = getPlanDefinition(ownerAcc?.planTier ?? 'barber_free');
    const ownerCount = this.clients().filter((c) => c.ownerId === ownerId).length;
    if (plan.maxClients !== null && ownerCount >= plan.maxClients) return null;

    const created: ShopClientItem = {
      id: `cli-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      linkedClientId: info.linkedClientId ?? null,
      name: info.name.trim(),
      phone: info.phone?.trim(),
      preferredCut: info.preferredCut,
      visitCount: 0,
      loyaltyStamps: 0,
      totalSpentDop: 0,
      lastVisitAt: null,
      createdAt: new Date().toISOString(),
    };
    this.updateState((current) => ({ ...current, clients: [...(current.clients ?? []), created] }));
    return created.id;
  }

  // ---------------------------------------------------------------------------
  // Store: Product Categories & Products
  // ---------------------------------------------------------------------------

  addProductCategory(name: string, shopId?: string): { ok: boolean; error?: string; category?: ProductCategoryItem } {
    const user = this.currentUser();
    if (!user || !this.currentPlanDefinition().hasStore) {
      return { ok: false, error: 'Tu plan actual no incluye Tienda de productos.' };
    }
    if (this.isOperationalWriteLocked()) {
      return { ok: false, error: this.paywallErrorMsg };
    }
    const clean = name.trim();
    if (!clean) return { ok: false, error: 'Escribe el nombre de la categoría.' };
    const existing = this.ownerProductCategories().find(
      (c) => c.name.trim().toLowerCase() === clean.toLowerCase()
    );
    if (existing) {
      return { ok: true, category: existing };
    }
    const cat: ProductCategoryItem = {
      id: `cat-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      ownerId: user.id,
      shopId,
      name: clean,
      sortOrder: this.ownerProductCategories().length + 1,
    };
    this.updateState((current) => ({
      ...current,
      productCategories: [...(current.productCategories ?? []), cat],
    }));
    return { ok: true, category: cat };
  }

  deleteProductCategory(categoryId: string): void {
    this.updateState((current) => ({
      ...current,
      productCategories: (current.productCategories ?? []).filter((c) => c.id !== categoryId),
    }));
  }

  addProduct(input: {
    name: string;
    categoryId: string;
    priceDop: number;
    stockQty: number;
    lowStockThreshold?: number;
    imageUrl?: string;
    photos?: string[];
    shopId?: string;
  }): { ok: boolean; error?: string; product?: ProductItem } {
    const user = this.currentUser();
    if (!user || !this.currentPlanDefinition().hasStore) {
      return { ok: false, error: 'Tu plan actual no incluye Tienda de productos.' };
    }
    if (this.isOperationalWriteLocked()) {
      return { ok: false, error: this.paywallErrorMsg };
    }
    if (!input.name.trim()) return { ok: false, error: 'Escribe el nombre del producto.' };

    const rawPhotos = [
      ...(input.photos ?? []),
      ...(input.imageUrl ? [input.imageUrl] : []),
    ];
    const normalizedPhotos = Array.from(
      new Set(rawPhotos.map((u) => u.trim()).filter(Boolean))
    ).slice(0, 3);

    const product: ProductItem = {
      id: `prod-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      ownerId: user.id,
      shopId: input.shopId,
      categoryId: (input.categoryId ?? '').trim(),
      name: input.name.trim(),
      priceDop: Math.max(0, Math.round(input.priceDop || 0)),
      stockQty: Math.max(0, Math.round(input.stockQty || 0)),
      lowStockThreshold: Math.max(0, Math.round(input.lowStockThreshold ?? 3)),
      imageUrl: normalizedPhotos[0],
      photos: normalizedPhotos,
      active: true,
    };
    this.updateState((current) => ({ ...current, products: [...(current.products ?? []), product] }));
    return { ok: true, product };
  }

  updateProduct(productId: string, patch: Partial<Omit<ProductItem, 'id' | 'ownerId'>>): void {
    this.updateState((current) => ({
      ...current,
      products: (current.products ?? []).map((p) => {
        if (p.id !== productId) return p;
        const next: ProductItem = { ...p, ...patch };
        if (patch.categoryId !== undefined) {
          next.categoryId = patch.categoryId.trim();
        }
        if (patch.photos !== undefined) {
          const normalizedPhotos = Array.from(
            new Set(patch.photos.map((u) => u.trim()).filter(Boolean))
          ).slice(0, 3);
          next.photos = normalizedPhotos;
          next.imageUrl = normalizedPhotos[0];
        } else if (patch.imageUrl !== undefined) {
          const cleanImg = patch.imageUrl.trim();
          next.imageUrl = cleanImg || undefined;
          next.photos = cleanImg ? [cleanImg] : [];
        }
        return next;
      }),
    }));
  }

  deleteProduct(productId: string): void {
    this.updateState((current) => ({
      ...current,
      products: (current.products ?? []).filter((p) => p.id !== productId),
    }));
  }

  attachProductToAppointment(
    appointmentId: string,
    productId: string,
    qty = 1
  ): { ok: boolean; error?: string } {
    const product = this.products().find((p) => p.id === productId);
    if (!product) return { ok: false, error: 'Producto no encontrado.' };
    if (!this.currentPlanDefinition().hasStore) {
      return { ok: false, error: 'Actualiza a Barbero Tienda o Barbería Pro para agregar productos.' };
    }
    if (product.stockQty < qty) {
      return { ok: false, error: `Stock insuficiente (${product.stockQty} disponibles).` };
    }

    this.updateState((current) => {
      const nextProducts = (current.products ?? []).map((p) =>
        p.id === productId ? { ...p, stockQty: Math.max(0, p.stockQty - qty) } : p
      );
      const nextAppointments = current.appointments.map((apt) => {
        if (apt.id !== appointmentId) return apt;
        const lines: AppointmentProductLine[] = [...(apt.productItems ?? [])];
        const existing = lines.find((l) => l.productId === productId);
        if (existing) {
          existing.qty += qty;
        } else {
          lines.push({ productId, name: product.name, qty, unitPriceDop: product.priceDop });
        }
        const productsTotalDop = lines.reduce((sum, l) => sum + l.qty * l.unitPriceDop, 0);
        return { ...apt, productItems: lines, productsTotalDop };
      });
      return { ...current, products: nextProducts, appointments: nextAppointments };
    });
    return { ok: true };
  }

  recordQuickProductSale(productId: string, qty = 1): { ok: boolean; error?: string } {
    const user = this.currentUser();
    const barber = this.currentBarberProfile();
    const product = this.products().find((p) => p.id === productId);
    if (!user || !barber || !product) return { ok: false, error: 'Producto no disponible.' };
    if (!this.currentPlanDefinition().hasStore) {
      return { ok: false, error: 'Tu plan actual no incluye ventas de tienda.' };
    }
    if (this.isOperationalWriteLocked()) {
      return { ok: false, error: this.paywallErrorMsg };
    }
    if (product.stockQty < qty) return { ok: false, error: 'Sin stock suficiente.' };

    const saleAppt: AppointmentItem = {
      id: `apt-sale-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      clientId: 'store-sale',
      clientName: 'Venta en Tienda',
      shopId: barber.shopId,
      barberId: barber.id,
      barberName: barber.name,
      shopName: barber.shopName,
      serviceId: 'store-only',
      serviceName: `Producto: ${product.name}`,
      priceDop: 0,
      durationMinutes: 0,
      dateLabel: 'Hoy',
      timeLabel: 'Tienda',
      scheduledAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      status: 'completed',
      chairCode: 'Mostrador',
      productItems: [{ productId, name: product.name, qty, unitPriceDop: product.priceDop }],
      productsTotalDop: product.priceDop * qty,
      createdAt: new Date().toISOString(),
      syncStatus: 'synced',
    };

    this.updateState((current) => ({
      ...current,
      products: (current.products ?? []).map((p) =>
        p.id === productId ? { ...p, stockQty: Math.max(0, p.stockQty - qty) } : p
      ),
      appointments: [...current.appointments, saleAppt],
    }));
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Client Storefront, Public Reviews & Pickup Store Orders
  // ---------------------------------------------------------------------------

  shopHasActiveStore(shopId?: string | null): boolean {
    if (!shopId) return false;
    const summary = this.storefrontSummaries().find((item) => item.shopId === shopId);
    if (summary && summary.productCount > 0) return true;
    const shop = this.getShopById(shopId);
    if (!shop) return false;
    return this.products().some(
      (p) =>
        p.ownerId === shop.ownerId &&
        p.active &&
        p.stockQty > 0 &&
        (!p.shopId || p.shopId === shopId)
    );
  }

  barberHasActiveStore(barberId?: string | null): boolean {
    const barber = this.getBarberById(barberId);
    return this.shopHasActiveStore(barber?.shopId);
  }

  getActiveProductsForShop(shopId?: string | null): ProductItem[] {
    if (!shopId) return [];
    const cached = this.storefrontCatalogByShop()[shopId];
    if (cached?.products) return cached.products;
    const shop = this.getShopById(shopId);
    if (!shop) return [];
    return this.products().filter(
      (p) => p.ownerId === shop.ownerId && p.active && (!p.shopId || p.shopId === shopId)
    );
  }

  getCategoriesForShop(shopId?: string | null): ProductCategoryItem[] {
    if (!shopId) return [];
    const cached = this.storefrontCatalogByShop()[shopId];
    if (cached?.categories) return cached.categories;
    const shop = this.getShopById(shopId);
    if (!shop) return [];
    return this.productCategories()
      .filter((c) => c.ownerId === shop.ownerId && (!c.shopId || c.shopId === shopId))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  getBankAccountsForShop(shopId?: string | null): BankAccountInfo[] {
    if (!shopId) return [];
    const loaded = this.bankAccountsByShop()[shopId];
    if (loaded?.length) return loaded;
    return this.getShopById(shopId)?.bankAccounts ?? [];
  }

  async loadStorefrontSummaries(): Promise<void> {
    if (this.cloudSync && this.supabase?.isCloudReady() && this.network.isOnline()) {
      const summaries = await this.cloudSync.fetchStorefrontSummaries();
      if (summaries) {
        this.storefrontSummaries.set(summaries);
      }
      return;
    }
    const map = new Map<string, StorefrontSummaryItem>();
    for (const shop of this.shops()) {
      const count = this.products().filter(
        (p) => p.ownerId === shop.ownerId && p.active && p.stockQty > 0 && (!p.shopId || p.shopId === shop.id)
      ).length;
      if (count > 0) map.set(shop.id, { shopId: shop.id, ownerId: shop.ownerId, productCount: count });
    }
    this.storefrontSummaries.set([...map.values()]);
  }

  async loadShopStorefront(shopId: string): Promise<{ categories: ProductCategoryItem[]; products: ProductItem[] }> {
    const shop = this.getShopById(shopId);
    if (!shop) return { categories: [], products: [] };
    if (this.cloudSync && this.supabase?.isCloudReady() && this.network.isOnline() && isUuid(shop.ownerId)) {
      const catalog = await this.cloudSync.fetchShopStorefrontCatalog(shopId, shop.ownerId);
      if (catalog) {
        this.storefrontCatalogByShop.update((prev) => ({ ...prev, [shopId]: catalog }));
        return catalog;
      }
    }
    const local = {
      categories: this.productCategories()
        .filter((c) => c.ownerId === shop.ownerId && (!c.shopId || c.shopId === shopId))
        .sort((a, b) => a.sortOrder - b.sortOrder),
      products: this.products().filter(
        (p) => p.ownerId === shop.ownerId && p.active && (!p.shopId || p.shopId === shopId)
      ),
    };
    this.storefrontCatalogByShop.update((prev) => ({ ...prev, [shopId]: local }));
    return local;
  }

  async loadShopPublicReviews(shopId: string): Promise<PublicShopReview[]> {
    if (this.cloudSync && this.supabase?.isCloudReady() && this.network.isOnline() && isUuid(shopId)) {
      const reviews = await this.cloudSync.fetchShopPublicReviews(shopId);
      if (reviews) {
        this.shopReviewsByShop.update((prev) => ({ ...prev, [shopId]: reviews }));
        return reviews;
      }
    }
    const local: PublicShopReview[] = this.appointments()
      .filter((a) => a.shopId === shopId && a.status === 'completed' && a.clientRating)
      .sort((a, b) => Date.parse(b.completedAt || b.createdAt) - Date.parse(a.completedAt || a.createdAt))
      .slice(0, 20)
      .map((a) => ({
        id: a.id,
        barberId: a.barberId,
        barberName: a.barberName,
        serviceName: a.serviceName,
        reviewerName: (a.clientName || 'Cliente').trim().split(/\s+/)[0] || 'Cliente',
        rating: a.clientRating!,
        reviewNote: a.clientReviewNote?.trim() || undefined,
        completedAt: a.completedAt || a.createdAt,
      }));
    this.shopReviewsByShop.update((prev) => ({ ...prev, [shopId]: local }));
    return local;
  }

  async loadShopBankAccounts(shopId: string): Promise<BankAccountInfo[]> {
    if (this.cloudSync && this.supabase?.isCloudReady() && this.network.isOnline() && isUuid(shopId)) {
      const accounts = await this.cloudSync.fetchShopBankAccountsForShop(shopId);
      if (accounts) {
        this.bankAccountsByShop.update((prev) => ({ ...prev, [shopId]: accounts }));
        return accounts;
      }
    }
    return this.getShopById(shopId)?.bankAccounts ?? [];
  }

  async refreshStoreOrders(): Promise<void> {
    const user = this.currentUser();
    if (!user || !this.cloudSync || !this.supabase?.isCloudReady() || !isUuid(user.id)) return;
    if (!this.network.isOnline()) return;
    const remote = await this.cloudSync.fetchStoreOrders(user.id, user.role);
    if (!remote || this.currentUser()?.id !== user.id) return;
    const current = this.state();
    this.persistCloudView({ ...current, storeOrders: remote });
  }

  async createStoreOrder(input: {
    shopId: string;
    items: Array<{ productId: string; qty: number }>;
    paymentMethod: PaymentMethod;
    clientNote?: string;
  }): Promise<{ ok: boolean; order?: StoreOrderItem; error?: string }> {
    const user = this.currentUser();
    const shop = this.getShopById(input.shopId);
    if (!user || !shop) return { ok: false, error: 'Local o sesión no disponible.' };
    if (!input.items.length) return { ok: false, error: 'Agrega al menos un producto.' };

    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(shop.id) && isUuid(user.id)) {
      if (!this.network.isOnline()) {
        return { ok: false, error: 'Necesitas conexión para reservar stock en la tienda.' };
      }
      const res = await this.cloudSync.createStoreOrderRpc(input);
      if (!res.ok || !res.order) return { ok: false, error: res.error || 'No se pudo crear el pedido.' };
      const order = res.order;
      this.updateState((current) => ({
        ...current,
        storeOrders: [order, ...(current.storeOrders ?? []).filter((o) => o.id !== order.id)],
      }));
      void this.loadShopStorefront(shop.id);
      if (order.paymentMethod === 'transfer') {
        void this.loadShopBankAccounts(shop.id);
      }
      return { ok: true, order };
    }

    // Local fallback (non-production demo mode).
    const catalog = this.getActiveProductsForShop(shop.id);
    const lines: StoreOrderItem['items'] = [];
    const qtyById = new Map<string, number>();
    for (const item of input.items) {
      const qty = Math.max(0, Math.round(item.qty));
      if (qty < 1) continue;
      qtyById.set(item.productId, (qtyById.get(item.productId) ?? 0) + qty);
    }
    let total = 0;
    for (const [productId, qty] of qtyById.entries()) {
      const prod = catalog.find((p) => p.id === productId);
      if (!prod || !prod.active) return { ok: false, error: 'Uno o más productos no están disponibles.' };
      if (prod.stockQty < qty) return { ok: false, error: `Stock insuficiente para ${prod.name}.` };
      lines.push({
        productId: prod.id,
        name: prod.name,
        qty,
        unitPriceDop: prod.priceDop,
        imageUrl: prod.photos?.[0] || prod.imageUrl,
      });
      total += prod.priceDop * qty;
    }
    if (!lines.length) return { ok: false, error: 'Agrega al menos un producto.' };

    const nowIso = new Date().toISOString();
    const order: StoreOrderItem = {
      id: crypto.randomUUID(),
      orderCode: `PJ-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      clientId: user.id,
      ownerId: shop.ownerId,
      shopId: shop.id,
      clientName: user.name,
      clientPhone: user.phone,
      shopName: shop.name,
      items: lines,
      totalDop: total,
      status: 'pending',
      stockReserved: true,
      paymentMethod: input.paymentMethod,
      paymentVerified: false,
      clientNote: input.clientNote?.trim() || undefined,
      expiresAt: new Date(Date.now() + 48 * 3_600_000).toISOString(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.updateState((current) => ({
      ...current,
      products: (current.products ?? []).map((p) => {
        const deduct = qtyById.get(p.id) ?? 0;
        return deduct > 0 ? { ...p, stockQty: Math.max(0, p.stockQty - deduct) } : p;
      }),
      storeOrders: [order, ...(current.storeOrders ?? [])],
    }));
    this.storefrontCatalogByShop.update((prev) => {
      const existing = prev[shop.id];
      if (!existing) return prev;
      return {
        ...prev,
        [shop.id]: {
          ...existing,
          products: existing.products.map((p) => {
            const deduct = qtyById.get(p.id) ?? 0;
            return deduct > 0 ? { ...p, stockQty: Math.max(0, p.stockQty - deduct) } : p;
          }),
        },
      };
    });
    return { ok: true, order };
  }

  async attachStoreOrderPaymentProof(input: {
    orderId: string;
    paymentMethod: PaymentMethod;
    paymentReference?: string;
    paymentReceiptImage?: string;
  }): Promise<{ ok: boolean; order?: StoreOrderItem; error?: string }> {
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(input.orderId)) {
      const res = await this.cloudSync.updateStoreOrderPaymentProofRpc(input);
      if (!res.ok || !res.order) return { ok: false, error: res.error || 'No se pudo actualizar el pago.' };
      const order = res.order;
      this.updateState((current) => ({
        ...current,
        storeOrders: (current.storeOrders ?? []).map((o) => (o.id === order.id ? order : o)),
      }));
      return { ok: true, order };
    }
    let updated: StoreOrderItem | undefined;
    this.updateState((current) => ({
      ...current,
      storeOrders: (current.storeOrders ?? []).map((o) => {
        if (o.id !== input.orderId) return o;
        updated = {
          ...o,
          paymentMethod: input.paymentMethod,
          paymentReference: input.paymentReference?.trim() || o.paymentReference,
          paymentReceiptImage: input.paymentReceiptImage || o.paymentReceiptImage,
          updatedAt: new Date().toISOString(),
        };
        return updated;
      }),
    }));
    return updated ? { ok: true, order: updated } : { ok: false, error: 'Pedido no encontrado.' };
  }

  async transitionStoreOrderStatus(input: {
    orderId: string;
    nextStatus: Exclude<StoreOrderStatus, 'expired'>;
    paymentMethod?: PaymentMethod;
    paymentReference?: string;
    paymentVerified?: boolean;
    cancelReason?: string;
  }): Promise<{ ok: boolean; order?: StoreOrderItem; error?: string }> {
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(input.orderId)) {
      const res = await this.cloudSync.transitionStoreOrderStatusRpc(input);
      if (!res.ok || !res.order) return { ok: false, error: res.error || 'No se pudo actualizar el pedido.' };
      const order = res.order;
      this.updateState((current) => ({
        ...current,
        storeOrders: (current.storeOrders ?? []).map((o) => (o.id === order.id ? order : o)),
      }));
      if (input.nextStatus === 'cancelled') {
        void this.loadShopStorefront(order.shopId);
      }
      return { ok: true, order };
    }

    const existing = this.storeOrders().find((o) => o.id === input.orderId);
    if (!existing) return { ok: false, error: 'Pedido no encontrado.' };
    const shouldRestore = input.nextStatus === 'cancelled' && existing.stockReserved;
    const nowIso = new Date().toISOString();
    const restoreMap = new Map<string, number>();
    if (shouldRestore) {
      for (const line of existing.items) {
        restoreMap.set(line.productId, (restoreMap.get(line.productId) ?? 0) + line.qty);
      }
    }
    const nextOrder: StoreOrderItem = {
      ...existing,
      status: input.nextStatus,
      paymentMethod: input.paymentMethod ?? existing.paymentMethod,
      paymentReference: input.paymentReference ?? existing.paymentReference,
      paymentVerified: input.paymentVerified ?? existing.paymentVerified,
      stockReserved: input.nextStatus === 'cancelled' || input.nextStatus === 'completed' ? false : existing.stockReserved,
      readyAt: input.nextStatus === 'ready' ? (existing.readyAt || nowIso) : existing.readyAt,
      expiresAt: input.nextStatus === 'ready'
        ? new Date(Math.max(Date.parse(existing.expiresAt), Date.now() + 48 * 3_600_000)).toISOString()
        : existing.expiresAt,
      completedAt: input.nextStatus === 'completed' ? nowIso : existing.completedAt,
      cancelledAt: input.nextStatus === 'cancelled' ? nowIso : existing.cancelledAt,
      cancelReason: input.nextStatus === 'cancelled' ? (input.cancelReason || existing.cancelReason) : existing.cancelReason,
      updatedAt: nowIso,
    };
    this.updateState((current) => ({
      ...current,
      products: shouldRestore
        ? (current.products ?? []).map((p) => {
            const add = restoreMap.get(p.id) ?? 0;
            return add > 0 ? { ...p, stockQty: p.stockQty + add } : p;
          })
        : current.products,
      storeOrders: (current.storeOrders ?? []).map((o) => (o.id === existing.id ? nextOrder : o)),
    }));
    return { ok: true, order: nextOrder };
  }

  async reserveProductsForAppointment(
    appointmentId: string,
    items: Array<{ productId: string; qty: number }>
  ): Promise<{ ok: boolean; error?: string }> {
    if (!items.length) return { ok: true };
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(appointmentId)) {
      const res = await this.cloudSync.reserveAppointmentProductsRpc(appointmentId, items);
      if (!res.ok || !res.row) return { ok: false, error: res.error || 'No se pudieron reservar los productos.' };
      const current = this.state();
      const updatedAppt = this.cloudSync.appointmentFromRow(
        res.row,
        current.barbers.find((b) => b.id === res.row!['barber_id']),
        current.shops ?? []
      );
      this.persistCloudView({
        ...current,
        appointments: current.appointments.map((a) => (a.id === updatedAppt.id ? updatedAppt : a)),
      });
      return { ok: true };
    }
    for (const item of items) {
      const res = this.attachProductToAppointment(appointmentId, item.productId, item.qty);
      if (!res.ok) return res;
    }
    return { ok: true };
  }

  seedSalonProductCategoriesIfEmpty(shopId?: string): void {
    const existing = this.ownerProductCategories();
    if (existing.length > 0) return;
    for (const name of DEFAULT_SALON_PRODUCT_CATEGORIES) {
      this.addProductCategory(name, shopId);
    }
  }

  // ---------------------------------------------------------------------------
  // Reschedule, Deposits, Multi-Favorites & Specialist Portfolio (Wave 2)
  // ---------------------------------------------------------------------------

  async rescheduleAppointment(
    appointmentId: string,
    next: { dateLabel: string; timeLabel: string; scheduledAt: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const existing = this.appointments().find((a) => a.id === appointmentId);
    if (!existing) return { ok: false, error: 'Cita no encontrada.' };
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(appointmentId)) {
      const res = await this.cloudSync.rescheduleAppointmentRpc(appointmentId, next.scheduledAt);
      if (!res.ok || !res.row) return { ok: false, error: res.error || 'No se pudo reprogramar la cita.' };
      const current = this.state();
      const updated = this.cloudSync.appointmentFromRow(
        res.row,
        current.barbers.find((b) => b.id === res.row!['barber_id']),
        current.shops ?? []
      );
      this.persistCloudView({
        ...current,
        appointments: current.appointments.map((a) => (a.id === updated.id ? updated : a)),
      });
      return { ok: true };
    }
    this.updateState((current) => ({
      ...current,
      appointments: current.appointments.map((a) =>
        a.id === appointmentId
          ? {
              ...a,
              rescheduledFrom: a.rescheduledFrom || a.scheduledAt,
              scheduledAt: next.scheduledAt,
              dateLabel: next.dateLabel,
              timeLabel: next.timeLabel,
              rescheduledCount: (a.rescheduledCount ?? 0) + 1,
            }
          : a
      ),
    }));
    return { ok: true };
  }

  async submitAppointmentDepositProof(
    appointmentId: string,
    input: { receiptPath?: string; paymentReference?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(appointmentId)) {
      const res = await this.cloudSync.submitAppointmentDepositProofRpc({
        appointmentId,
        receiptPath: input.receiptPath,
        paymentReference: input.paymentReference,
      });
      if (!res.ok || !res.row) return { ok: false, error: res.error || 'No se pudo enviar el comprobante.' };
      const current = this.state();
      const updated = this.cloudSync.appointmentFromRow(
        res.row,
        current.barbers.find((b) => b.id === res.row!['barber_id']),
        current.shops ?? []
      );
      this.persistCloudView({
        ...current,
        appointments: current.appointments.map((a) => (a.id === updated.id ? updated : a)),
      });
      return { ok: true };
    }
    this.updateState((current) => ({
      ...current,
      appointments: current.appointments.map((a) =>
        a.id === appointmentId
          ? {
              ...a,
              depositReceiptImage: input.receiptPath || a.depositReceiptImage,
              paymentReference: input.paymentReference?.trim() || a.paymentReference,
            }
          : a
      ),
    }));
    return { ok: true };
  }

  async verifyAppointmentDeposit(
    appointmentId: string,
    verified: boolean,
    expectedReceipt?: string | null,
    expectedVersion?: string | null
  ): Promise<{ ok: boolean; error?: string }> {
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(appointmentId)) {
      const res = await this.cloudSync.verifyAppointmentDepositRpc(
        appointmentId,
        verified,
        expectedReceipt,
        expectedVersion
      );
      if (!res.ok || !res.row) return { ok: false, error: res.error || 'No se pudo verificar el depósito.' };
      const current = this.state();
      const updated = this.cloudSync.appointmentFromRow(
        res.row,
        current.barbers.find((b) => b.id === res.row!['barber_id']),
        current.shops ?? []
      );
      this.persistCloudView({
        ...current,
        appointments: current.appointments.map((a) => (a.id === updated.id ? updated : a)),
      });
      return { ok: true };
    }
    this.updateState((current) => ({
      ...current,
      appointments: current.appointments.map((a) =>
        a.id === appointmentId
          ? {
              ...a,
              depositVerified: verified,
              depositPaidDop: verified ? (a.depositRequiredDop ?? 0) : 0,
              status: verified && a.status === 'pending' ? 'confirmed' : a.status,
            }
          : a
      ),
    }));
    return { ok: true };
  }

  async loadClientFavorites(): Promise<void> {
    const user = this.currentUser();
    if (!user || !this.cloudSync || !this.supabase?.isCloudReady() || !isUuid(user.id)) return;
    if (!this.network.isOnline()) return;
    const remote = await this.cloudSync.fetchClientFavorites(user.id);
    if (!remote || this.currentUser()?.id !== user.id) return;
    this.persistCloudView({ ...this.state(), clientFavorites: remote });
  }

  async toggleFavoriteBarber(barberId: string, makePrimary = false): Promise<boolean> {
    const user = this.currentUser();
    const barber = this.getBarberById(barberId);
    if (!user || !barber) return false;
    const existing = this.clientFavorites().find((f) => f.barberId === barberId);

    if (existing && !makePrimary) {
      if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(user.id) && isUuid(barberId)) {
        await this.cloudSync.deleteClientFavorite(user.id, barberId);
      }
      const nextFavs = (this.state().clientFavorites ?? []).filter((f) => !(f.clientId === user.id && f.barberId === barberId));
      const nextPrimary = user.trustedBarberId === barberId ? (nextFavs[0]?.barberId ?? null) : user.trustedBarberId;
      this.updateState((current) => ({
        ...current,
        clientFavorites: nextFavs,
        currentUser: current.currentUser ? { ...current.currentUser, trustedBarberId: nextPrimary } : null,
      }));
      return false;
    }

    const isPrimary = makePrimary || !user.trustedBarberId;
    let fav: ClientFavoriteItem = {
      id: existing?.id ?? crypto.randomUUID(),
      clientId: user.id,
      barberId,
      shopId: barber.shopId,
      isPrimary,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(user.id) && isUuid(barberId)) {
      const saved = await this.cloudSync.upsertClientFavorite({
        clientId: user.id,
        barberId,
        shopId: barber.shopId,
        isPrimary,
      });
      if (saved) fav = saved;
    }
    this.updateState((current) => {
      const base = (current.clientFavorites ?? []).filter((f) => !(f.clientId === user.id && f.barberId === barberId));
      const updated = [fav, ...base.map((f) => (isPrimary && f.clientId === user.id ? { ...f, isPrimary: false } : f))];
      return {
        ...current,
        clientFavorites: updated,
        currentUser: current.currentUser && isPrimary ? { ...current.currentUser, trustedBarberId: barberId } : current.currentUser,
      };
    });
    return true;
  }

  getPortfolioForShop(shopId?: string | null): PortfolioPhotoItem[] {
    if (!shopId) return [];
    return this.portfolioPhotos()
      .filter((p) => p.shopId === shopId)
      .sort((a, b) => a.sortOrder - b.sortOrder || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  getPortfolioForBarber(barberId?: string | null): PortfolioPhotoItem[] {
    if (!barberId) return [];
    return this.portfolioPhotos()
      .filter((p) => p.barberId === barberId)
      .sort((a, b) => a.sortOrder - b.sortOrder || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async loadShopPortfolio(shopId: string): Promise<void> {
    if (!this.cloudSync || !this.supabase?.isCloudReady() || !isUuid(shopId) || !this.network.isOnline()) return;
    const remote = await this.cloudSync.fetchShopPortfolio(shopId);
    if (!remote) return;
    const others = this.portfolioPhotos().filter((p) => p.shopId !== shopId);
    this.persistCloudView({ ...this.state(), portfolioPhotos: [...others, ...remote] });
  }

  async addPortfolioPhoto(input: {
    barberId: string;
    imageUrl: string;
    caption?: string;
    category?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const user = this.currentUser();
    const barber = this.getBarberById(input.barberId);
    if (!user || !barber) return { ok: false, error: 'Especialista no disponible.' };
    const limit = this.currentPlanTier() === 'barber_free' ? 3 : 12;
    const currentCount = this.getPortfolioForBarber(barber.id).length;
    if (currentCount >= limit) {
      return { ok: false, error: `Límite de ${limit} fotos de portafolio alcanzado para tu plan.` };
    }
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(barber.id) && isUuid(barber.ownerId)) {
      const res = await this.cloudSync.insertPortfolioPhoto({
        barberId: barber.id,
        ownerId: barber.ownerId,
        shopId: barber.shopId,
        imageUrl: input.imageUrl,
        caption: input.caption?.trim() || '',
        category: input.category?.trim() || 'Trabajo',
        sortOrder: currentCount + 1,
      });
      if (!res.ok || !res.item) return { ok: false, error: res.error };
      this.updateState((current) => ({
        ...current,
        portfolioPhotos: [res.item!, ...(current.portfolioPhotos ?? [])],
      }));
      return { ok: true };
    }
    const item: PortfolioPhotoItem = {
      id: crypto.randomUUID(),
      barberId: barber.id,
      ownerId: user.id,
      shopId: barber.shopId,
      imageUrl: input.imageUrl,
      caption: input.caption?.trim() || '',
      category: input.category?.trim() || 'Trabajo',
      sortOrder: currentCount + 1,
      createdAt: new Date().toISOString(),
    };
    this.updateState((current) => ({
      ...current,
      portfolioPhotos: [item, ...(current.portfolioPhotos ?? [])],
    }));
    return { ok: true };
  }

  async deletePortfolioPhoto(photoId: string): Promise<void> {
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(photoId)) {
      await this.cloudSync.deletePortfolioPhoto(photoId);
    }
    this.updateState((current) => ({
      ...current,
      portfolioPhotos: (current.portfolioPhotos ?? []).filter((p) => p.id !== photoId),
    }));
  }

  // ---------------------------------------------------------------------------
  // Staff Invitations, In-App Notification Inbox & Account Deletion (Wave 3)
  // ---------------------------------------------------------------------------

  async createStaffInvitation(
    barberId: string,
    inviteEmail?: string
  ): Promise<{ ok: boolean; invite?: StaffInvitationResult; error?: string }> {
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(barberId)) {
      return this.cloudSync.createStaffInvitationRpc(barberId, inviteEmail);
    }
    const code = Math.random().toString(36).slice(2, 10).toUpperCase();
    return {
      ok: true,
      invite: {
        invitationId: crypto.randomUUID(),
        inviteCode: code,
        expiresAt: new Date(Date.now() + 72 * 3_600_000).toISOString(),
      },
    };
  }

  async acceptStaffInvitation(rawCode: string): Promise<{ ok: boolean; error?: string }> {
    const code = normalizeInviteCode(rawCode);
    if (code.length < 6) return { ok: false, error: 'Escribe un código válido.' };
    const user = this.currentUser();
    if (!user) return { ok: false, error: 'Debes iniciar sesión.' };

    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(user.id)) {
      const res = await this.cloudSync.acceptStaffInvitationRpc(code);
      if (!res.ok) return { ok: false, error: res.error };
      await this.syncFromCloud(user.id);
      return { ok: true };
    }
    return { ok: false, error: 'Las invitaciones requieren conexión con el servidor.' };
  }

  async unlinkStaffMember(barberId: string): Promise<{ ok: boolean; error?: string }> {
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(barberId)) {
      const res = await this.cloudSync.unlinkStaffMemberRpc(barberId);
      if (!res.ok) return res;
    }
    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.map((b) =>
        b.id === barberId ? { ...b, profileId: null } : b
      ),
    }));
    return { ok: true };
  }

  async refreshNotifications(): Promise<void> {
    const user = this.currentUser();
    if (!user || !this.cloudSync || !this.supabase?.isCloudReady() || !isUuid(user.id)) return;
    if (!this.network.isOnline()) return;
    const remote = await this.cloudSync.fetchUserNotifications(user.id);
    if (!remote || this.currentUser()?.id !== user.id) return;
    this.persistCloudView({ ...this.state(), notifications: remote });
  }

  async markNotificationsRead(ids?: string[]): Promise<void> {
    const user = this.currentUser();
    if (!user) return;
    const idSet = ids?.length ? new Set(ids) : null;
    const nowIso = new Date().toISOString();
    this.updateState((current) => ({
      ...current,
      notifications: (current.notifications ?? []).map((n) => {
        if (n.userId !== user.id || n.readAt) return n;
        if (idSet && !idSet.has(n.id)) return n;
        return { ...n, readAt: nowIso };
      }),
    }));
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(user.id)) {
      await this.cloudSync.markNotificationsReadRpc(ids);
    }
  }

  async deleteOwnAccount(): Promise<{ ok: boolean; error?: string }> {
    const user = this.currentUser();
    if (!user) return { ok: false, error: 'Sin sesión activa.' };
    if (this.cloudSync && this.supabase?.isCloudReady() && isUuid(user.id)) {
      const res = await this.cloudSync.deleteOwnAccountEdge();
      if (!res.ok) return res;
      await this.supabase.client?.auth.signOut().catch(() => null);
    }
    this.logout();
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Expenses (Net Profit Tracking)
  // ---------------------------------------------------------------------------

  addShopExpense(input: {
    category: string;
    description: string;
    amountDop: number;
    shopId?: string;
    incurredAt?: string;
  }): { ok: boolean; error?: string; expense?: ShopExpenseItem } {
    const user = this.currentUser();
    if (!user || !this.currentPlanDefinition().hasExpenses) {
      return { ok: false, error: 'Tu plan no incluye control de gastos.' };
    }
    if (this.isOperationalWriteLocked()) {
      return { ok: false, error: this.paywallErrorMsg };
    }
    const cleanDesc = input.description.trim();
    if (!cleanDesc || input.amountDop <= 0) {
      return { ok: false, error: 'Completa descripción y monto mayor a 0.' };
    }
    const expense: ShopExpenseItem = {
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      ownerId: user.id,
      shopId: input.shopId,
      category: input.category.trim() || 'Operación',
      description: cleanDesc,
      amountDop: Math.round(input.amountDop),
      incurredAt: input.incurredAt || new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    this.updateState((current) => ({ ...current, expenses: [...(current.expenses ?? []), expense] }));
    return { ok: true, expense };
  }

  deleteShopExpense(expenseId: string): void {
    this.updateState((current) => ({
      ...current,
      expenses: (current.expenses ?? []).filter((e) => e.id !== expenseId),
    }));
  }

  recordDailyCashClose(input: {
    dateKey: string;
    systemCashDop: number;
    systemTransferDop: number;
    systemCardDop: number;
    systemTipsDop: number;
    cashExpensesDop: number;
    expectedCashDop: number;
    countedCashDop: number;
    notes?: string;
  }): { ok: boolean; error?: string; item?: DailyCashCloseItem } {
    const user = this.currentUser();
    if (!user || !this.isProUser()) {
      return { ok: false, error: 'No tienes permiso para guardar cuadres.' };
    }
    const counted = Math.max(0, Math.round(input.countedCashDop));
    const expected = Math.round(input.expectedCashDop);
    const item: DailyCashCloseItem = {
      id: `close-${user.id}-${input.dateKey}`,
      ownerId: user.id,
      dateKey: input.dateKey,
      systemCashDop: Math.round(input.systemCashDop),
      systemTransferDop: Math.round(input.systemTransferDop),
      systemCardDop: Math.round(input.systemCardDop),
      systemTipsDop: Math.round(input.systemTipsDop),
      cashExpensesDop: Math.round(input.cashExpensesDop),
      expectedCashDop: expected,
      countedCashDop: counted,
      differenceDop: counted - expected,
      notes: input.notes?.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    this.updateState((current) => {
      const rest = (current.dailyCashCloses ?? []).filter(
        (c) => !(c.ownerId === user.id && c.dateKey === input.dateKey)
      );
      return { ...current, dailyCashCloses: [item, ...rest] };
    });
    return { ok: true, item };
  }

  // ---------------------------------------------------------------------------
  // Appointments & Live Queue
  // ---------------------------------------------------------------------------

  createAppointment(input: {
    barberId: string;
    serviceId: string;
    serviceItems?: AppointmentServiceLine[];
    serviceName?: string;
    durationMinutes?: number;
    priceDop?: number;
    depositRequiredDop?: number;
    dateLabel: string;
    timeLabel: string;
    scheduledAt?: string;
    notes?: string;
    referenceImage?: string;
  }): AppointmentItem | null {
    const user = this.currentUser();
    const barber = this.getBarberById(input.barberId);
    const service = barber?.services.find((s) => s.id === input.serviceId);
    if (!user || !barber || !service) return null;

    const resolvedName = input.serviceName?.trim() || service.name;
    const resolvedDuration = Math.min(600, Math.max(5, Math.round(input.durationMinutes ?? service.durationMinutes)));
    const resolvedPrice = Math.max(0, Math.round(input.priceDop ?? service.priceDop));
    const resolvedDeposit = Math.max(
      0,
      Math.round(input.depositRequiredDop ?? (service.requiresDeposit ? (service.depositDop ?? 0) : 0))
    );
    const resolvedItems: AppointmentServiceLine[] = input.serviceItems?.length
      ? input.serviceItems
      : [{ serviceId: service.id, name: service.name, durationMinutes: service.durationMinutes, priceDop: service.priceDop, priceType: service.priceType }];

    const shopClientId = this.upsertClientForBooking(barber.ownerId, {
      name: user.name,
      phone: user.phone,
      linkedClientId: user.id,
      preferredCut: resolvedName,
    });

    const nextOrder =
      Math.max(
        0,
        ...this.appointments()
          .filter((a) => a.barberId === barber.id)
          .map((a) => a.queueOrder ?? 0)
      ) + 1;

    const appointment: AppointmentItem = {
      id: crypto.randomUUID(),
      clientId: user.id,
      shopClientId,
      clientName: user.name,
      clientPhone: user.phone,
      shopId: barber.shopId,
      barberId: barber.id,
      barberName: barber.name,
      shopName: barber.shopName,
      serviceId: service.id,
      serviceName: resolvedName,
      serviceItems: resolvedItems,
      priceDop: resolvedPrice,
      durationMinutes: resolvedDuration,
      depositRequiredDop: resolvedDeposit,
      depositPaidDop: 0,
      depositVerified: false,
      dateLabel: input.dateLabel,
      timeLabel: input.timeLabel,
      scheduledAt:
        input.scheduledAt && Number.isFinite(Date.parse(input.scheduledAt))
          ? input.scheduledAt
          : new Date(Date.now() + nextOrder * 30 * 60_000).toISOString(),
      queueOrder: nextOrder,
      isWalkIn: false,
      status: resolvedDeposit > 0 ? 'pending' : 'confirmed',
      chairCode: barber.chairLabel,
      notes: input.notes?.trim() ?? '',
      referenceImage: input.referenceImage,
      createdAt: new Date().toISOString(),
      clientShareEta: true,
      syncStatus: this.network.isOnline() ? 'synced' : 'pending',
    };

    this.updateState((current) => ({
      ...current,
      appointments: [...current.appointments, appointment],
    }));
    return appointment;
  }

  addManualAppointment(input: {
    barberId: string;
    shopClientId?: string | null;
    clientName: string;
    clientPhone?: string;
    serviceId?: string;
    serviceName?: string;
    durationMinutes?: number;
    priceDop?: number;
    notes?: string;
    productId?: string;
  }): AppointmentItem | null {
    const barber = this.getBarberById(input.barberId);
    if (!barber) return null;
    const service = input.serviceId
      ? barber.services.find((s) => s.id === input.serviceId)
      : barber.services.find((s) => s.active);

    const resolvedClientId =
      input.shopClientId ||
      this.upsertClientForBooking(barber.ownerId, {
        name: input.clientName.trim() || 'Cliente',
        phone: input.clientPhone,
        preferredCut: input.serviceName?.trim() || service?.name,
      });

    const nextOrder =
      Math.max(
        0,
        ...this.appointments()
          .filter((a) => a.barberId === barber.id)
          .map((a) => a.queueOrder ?? 0)
      ) + 1;

    const matchedClient = resolvedClientId
      ? this.clients().find((c) => c.id === resolvedClientId)
      : undefined;
    const resolvedPriceDop =
      input.priceDop !== undefined
        ? Math.max(0, Math.round(Number(input.priceDop) || 0))
        : matchedClient?.customPriceDop && matchedClient.customPriceDop > 0
          ? matchedClient.customPriceDop
          : Math.max(0, Math.round(service?.priceDop ?? 0));

    const appointment: AppointmentItem = {
      id: crypto.randomUUID(),
      clientId: matchedClient?.linkedClientId || resolvedClientId || `manual-${Date.now()}`,
      shopClientId: resolvedClientId,
      clientName: input.clientName.trim() || 'Cliente',
      clientPhone: input.clientPhone?.trim(),
      shopId: barber.shopId,
      barberId: barber.id,
      barberName: barber.name,
      shopName: barber.shopName,
      serviceId: service?.id ?? 'custom-manual',
      serviceName: input.serviceName?.trim() || service?.name || 'Corte rápido',
      priceDop: resolvedPriceDop,
      durationMinutes: input.durationMinutes ?? service?.durationMinutes ?? 30,
      dateLabel: 'Hoy',
      timeLabel: 'Agendado',
      scheduledAt: new Date().toISOString(),
      queueOrder: nextOrder,
      isWalkIn: true,
      status: 'confirmed',
      chairCode: barber.chairLabel,
      notes: input.notes?.trim() ?? '',
      createdAt: new Date().toISOString(),
      syncStatus: this.network.isOnline() ? 'synced' : 'pending',
    };

    this.updateState((current) => ({
      ...current,
      appointments: [...current.appointments, appointment],
    }));

    if (input.productId) {
      this.attachProductToAppointment(appointment.id, input.productId, 1);
    }
    return this.appointments().find((a) => a.id === appointment.id) ?? appointment;
  }

  addWalkInAppointment(input: {
    barberId: string;
    clientName: string;
    serviceId?: string;
    serviceName?: string;
    durationMinutes?: number;
    priceDop?: number;
    notes?: string;
  }): AppointmentItem | null {
    if (this.isOperationalWriteLocked()) {
      return null;
    }
    return this.addManualAppointment(input);
  }

  callClientToChair(appointmentId: string): void {
    this.transitionAppointment(appointmentId, 'called', { calledAt: new Date().toISOString() });
  }

  confirmClientAtChair(appointmentId: string): void {
    this.transitionAppointment(appointmentId, 'in_service', { startedAt: new Date().toISOString() });
  }

  completeService(
    appointmentId: string,
    options:
      | boolean
      | {
          applyLoyaltyReward?: boolean;
          paymentMethod?: PaymentMethod;
          paymentReference?: string;
          paymentCardLast4?: string;
          cashReceivedDop?: number;
          cashChangeDop?: number;
          paymentReceiptImage?: string;
          tipDop?: number;
          cutPriceDop?: number;
        } = false
  ): void {
    const resolved =
      typeof options === 'boolean'
        ? {
            applyLoyaltyReward: options,
            paymentMethod: 'cash' as PaymentMethod,
            tipDop: 0,
            cutPriceDop: undefined as number | undefined,
            paymentReference: undefined,
            paymentCardLast4: undefined,
            cashReceivedDop: undefined,
            cashChangeDop: undefined,
            paymentReceiptImage: undefined,
          }
        : {
            applyLoyaltyReward: Boolean(options.applyLoyaltyReward),
            paymentMethod: (options.paymentMethod ?? 'cash') as PaymentMethod,
            tipDop: Math.max(0, Math.round(options.tipDop ?? 0)),
            cutPriceDop:
              typeof options.cutPriceDop === 'number' && Number.isFinite(options.cutPriceDop)
                ? Math.max(0, Math.round(options.cutPriceDop))
                : undefined,
            paymentReference: options.paymentReference?.trim() || undefined,
            paymentCardLast4: options.paymentCardLast4?.replace(/\D/g, '').slice(-4) || undefined,
            cashReceivedDop:
              typeof options.cashReceivedDop === 'number' && Number.isFinite(options.cashReceivedDop)
                ? Math.max(0, Math.round(options.cashReceivedDop))
                : undefined,
            cashChangeDop:
              typeof options.cashChangeDop === 'number' && Number.isFinite(options.cashChangeDop)
                ? Math.round(options.cashChangeDop)
                : undefined,
            paymentReceiptImage: options.paymentReceiptImage || undefined,
          };

    const completedAt = new Date().toISOString();
    const target = this.appointments().find((a) => a.id === appointmentId);
    const finalCutPrice = resolved.cutPriceDop ?? target?.priceDop ?? 0;
    this.transitionAppointment(appointmentId, 'completed', {
      completedAt,
      ...(resolved.cutPriceDop !== undefined ? { priceDop: finalCutPrice } : {}),
      loyaltyRewardApplied: resolved.applyLoyaltyReward,
      paymentMethod: resolved.paymentMethod,
      tipDop: resolved.tipDop,
      ...(resolved.paymentReference ? { paymentReference: resolved.paymentReference } : {}),
      ...(resolved.paymentCardLast4 ? { paymentCardLast4: resolved.paymentCardLast4 } : {}),
      ...(resolved.cashReceivedDop !== undefined ? { cashReceivedDop: resolved.cashReceivedDop } : {}),
      ...(resolved.cashChangeDop !== undefined ? { cashChangeDop: resolved.cashChangeDop } : {}),
      ...(resolved.paymentReceiptImage ? { paymentReceiptImage: resolved.paymentReceiptImage } : {}),
    });

    if (target?.shopClientId) {
      const cutTotal = resolved.applyLoyaltyReward ? 0 : finalCutPrice;
      const spent = cutTotal + (target.productsTotalDop || 0) + resolved.tipDop;
      this.updateState((current) => ({
        ...current,
        clients: (current.clients ?? []).map((c) => {
          if (c.id !== target.shopClientId) return c;
          const nextStamps = resolved.applyLoyaltyReward
            ? 0
            : Math.min(LOYALTY_STAMPS_FOR_REWARD, (c.loyaltyStamps ?? 0) + 1);
          return {
            ...c,
            visitCount: (c.visitCount ?? 0) + 1,
            loyaltyStamps: nextStamps,
            totalSpentDop: (c.totalSpentDop ?? 0) + spent,
            lastVisitAt: completedAt,
          };
        }),
      }));
    }
  }

  markNoShow(appointmentId: string): void {
    this.transitionAppointment(appointmentId, 'no_show');
  }

  cancelAppointment(appointmentId: string): void {
    this.transitionAppointment(appointmentId, 'cancelled');
  }

  rateCompletedAppointment(appointmentId: string, rating: number, note?: string): boolean {
    const clamped = Math.min(5, Math.max(1, Math.round(rating)));
    const target = this.appointments().find(
      (apt) => apt.id === appointmentId && apt.status === 'completed'
    );
    if (!target) return false;

    const wasUnrated = target.clientRating === undefined || target.clientRating === 0;
    const prevRating = target.clientRating ?? 0;
    const trimmedNote = note?.trim() || undefined;

    this.updateState((current) => ({
      ...current,
      appointments: current.appointments.map((apt) =>
        apt.id === appointmentId
          ? {
              ...apt,
              clientRating: clamped,
              clientReviewNote: trimmedNote,
              syncStatus: this.network.isOnline() ? 'synced' : 'pending',
            }
          : apt
      ),
      barbers: current.barbers.map((barber) => {
        if (barber.id !== target.barberId) return barber;
        const count = barber.reviewCount ?? 0;
        const nextCount = wasUnrated ? count + 1 : Math.max(1, count);
        const totalScore = wasUnrated
          ? barber.rating * count + clamped
          : barber.rating * count - prevRating + clamped;
        return {
          ...barber,
          reviewCount: nextCount,
          rating: Number((totalScore / nextCount).toFixed(2)),
        };
      }),
    }));
    return true;
  }

  dismissRatingPrompt(appointmentId: string): void {
    this.updateState((current) => ({
      ...current,
      appointments: current.appointments.map((apt) =>
        apt.id === appointmentId && apt.status === 'completed' && apt.clientRating === undefined
          ? { ...apt, clientRating: 0 }
          : apt
      ),
    }));
  }

  updateClientLiveEta(
    appointmentId: string,
    etaMinutes: number | null,
    distanceMeters: number | null,
    shareEta: boolean
  ): void {
    const previous = this.appointments().find((appointment) => appointment.id === appointmentId);
    if (!previous) return;
    const previousEta = previous.clientEtaMinutes ?? null;
    const previousDistance = previous.clientDistanceMeters ?? null;
    const nextEta = shareEta ? etaMinutes : null;
    const nextDistance = shareEta ? distanceMeters : null;
    const distanceChanged = previousDistance !== nextDistance && (
      previousDistance === null || nextDistance === null || Math.abs(previousDistance - nextDistance) >= 100
    );
    if (Boolean(previous.clientShareEta) === shareEta && previousEta === nextEta && !distanceChanged) return;
    this.updateState((current) => ({
      ...current,
      appointments: current.appointments.map((apt) =>
        apt.id === appointmentId
          ? {
              ...apt,
              clientShareEta: shareEta,
              clientEtaMinutes: shareEta ? etaMinutes : null,
              clientDistanceMeters: shareEta ? distanceMeters : null,
              clientEtaUpdatedAt: new Date().toISOString(),
            }
          : apt
      ),
    }));
  }

  private transitionAppointment(
    appointmentId: string,
    status: AppointmentStatus,
    extra: Partial<AppointmentItem> = {}
  ): void {
    let target: AppointmentItem | undefined;
    this.updateState((current) => ({
      ...current,
      appointments: current.appointments.map((apt) => {
        if (apt.id !== appointmentId) return apt;
        target = {
          ...apt,
          ...extra,
          status,
          syncStatus: this.network.isOnline() ? 'synced' : 'pending',
        };
        return target;
      }),
    }));
    if (target) {
      const seq = (this.lastTurnTransition()?.seq ?? 0) + 1;
      this.lastTurnTransition.set({
        appointmentId: target.id,
        status,
        barberName: target.barberName,
        chairCode: target.chairCode,
        seq,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Chat helpers
  // ---------------------------------------------------------------------------

  appendChatMessage(message: ChatMessage): void {
    this.updateState((current) => {
      const existing = current.messages ?? [];
      if (existing.some((m) => m.id === message.id)) return current;
      return { ...current, messages: [...existing, message] };
    });
  }

  setChatDelivery(id: string, delivery: ChatMessage['delivery']): void {
    const current = this.state();
    this.persistCloudView({
      ...current, messages: (current.messages ?? []).map((msg) => msg.id === id ? { ...msg, delivery } : msg),
    });
  }

  mergeChatMessages(messages: ChatMessage[], snapshot?: {
    previousUnread: ChatMessage[];
    readFlag: 'readByClient' | 'readByBarber';
  }): void {
    if (!messages.length && !snapshot?.previousUnread.length) return;
    const current = this.state();
    const merged = new Map((current.messages ?? []).map((message) => [message.id, message]));
    if (snapshot) {
      const stillUnread = new Set(messages.map((message) => message.id));
      for (const previous of snapshot.previousUnread) {
        if (!stillUnread.has(previous.id) && merged.get(previous.id) === previous) {
          merged.set(previous.id, { ...previous, [snapshot.readFlag]: true });
        }
      }
    }
    for (const message of messages) merged.set(message.id, { ...message, delivery: 'sent' });
    this.persistCloudView({ ...current, messages: [...merged.values()] });
  }

  markAppointmentMessagesRead(appointmentId: string, viewerRole: UserRole): void {
    const isClient = viewerRole === 'client';
    this.updateState((current) => {
      const list = current.messages ?? [];
      let changed = false;
      const updated = list.map((msg) => {
        if (msg.appointmentId !== appointmentId) return msg;
        if (isClient && !msg.readByClient) {
          changed = true;
          return { ...msg, readByClient: true };
        }
        if (!isClient && !msg.readByBarber) {
          changed = true;
          return { ...msg, readByBarber: true };
        }
        return msg;
      });
      return changed ? { ...current, messages: updated } : current;
    });
  }

  // ---------------------------------------------------------------------------
  // Persistence & offline sync
  // ---------------------------------------------------------------------------

  async waitForSave(): Promise<boolean> {
    return this.pendingSave;
  }

  async retrySync(): Promise<void> {
    await this.flushAppointmentWrites();
    await this.offlineStorage.syncQueue();
  }

  async syncOfflineChanges(): Promise<number> {
    await this.flushAppointmentWrites();
    return this.offlineStorage.syncQueue();
  }

  private async bootstrapOfflineStorage(): Promise<void> {
    try {
      const restored = await this.offlineStorage.initialize(this.state());
      this.state.set(this.normalizeState(restored));
      if (this.cloudSync && this.supabase?.isCloudReady()) {
        void this.syncFromCloud();
      }
    } catch {
      // Keep in-memory seed if storage unavailable
    } finally {
      this.isReady.set(true);
    }
  }

  private normalizeState(raw: AppState): AppState {
    const hasSeedShops = Array.isArray(raw.shops) && raw.shops.length > 0;
    const hasSeedBarbers = Array.isArray(raw.barbers) && raw.barbers.length > 0;
    const hasSeedAccounts = Array.isArray(raw.registeredAccounts) && raw.registeredAccounts.length > 0;
    const normalizeAcc = (acc: UserAccount): UserAccount => ({
      ...acc,
      planTier: acc.role === 'client' ? acc.planTier : normalizePlanTier(acc.planTier ?? (acc.role === 'shop_owner' ? 'shop_pro' : 'barber_free')),
      clientGeofenceAlertMeters: acc.clientGeofenceAlertMeters ?? DEFAULT_GEOFENCE_ALERT_METERS,
    });

    const hasLocalStorage = typeof localStorage !== 'undefined';
    const shouldMigrateGeo250 = hasLocalStorage && !localStorage.getItem('pj_geo_250_v2');
    const legacySeedShopIds = new Set(['shop-clasico', 'shop-colonial', 'shop-carlos']);
    const rawShops = (hasSeedShops ? raw.shops! : environment.production ? [] : createInitialShops()).map((s) => {
      const baseRadius = s.geofenceRadiusMeters ?? DEFAULT_GEOFENCE_ALERT_METERS;
      const migratedRadius =
        shouldMigrateGeo250 && legacySeedShopIds.has(s.id) && (baseRadius === 200 || baseRadius === 100)
          ? DEFAULT_GEOFENCE_ALERT_METERS
          : baseRadius;
      return {
        ...s,
        geofenceRadiusMeters: migratedRadius,
        photos: s.photos ?? [],
        scheduleOverrides: Array.isArray(s.scheduleOverrides) ? s.scheduleOverrides : [],
      };
    });

    // Deduplicate shops strictly by ownerId + normalized name (QA-20) and remap dangling shopIds
    const seenShopKey = new Map<string, ShopItem>();
    const shopIdRemap = new Map<string, string>();
    const normalizedShops: ShopItem[] = [];
    for (const shop of rawShops) {
      const normalizedShop: ShopItem = {
        ...shop,
        chairCount: Math.max(1, Math.min(MAX_SHOP_CHAIR_COUNT, Math.round(shop.chairCount ?? DEFAULT_SHOP_CHAIR_COUNT))),
        bankAccounts: Array.isArray(shop.bankAccounts) ? shop.bankAccounts : [],
      };
      const key = `${normalizedShop.ownerId}|${normalizeShopNameKey(normalizedShop.name)}`;
      const canonical = seenShopKey.get(key);
      if (canonical) {
        shopIdRemap.set(normalizedShop.id, canonical.id);
        if ((canonical.photos?.length ?? 0) === 0 && (normalizedShop.photos?.length ?? 0) > 0) {
          canonical.photos = normalizedShop.photos;
        }
        if ((canonical.bankAccounts?.length ?? 0) === 0 && (normalizedShop.bankAccounts?.length ?? 0) > 0) {
          canonical.bankAccounts = normalizedShop.bankAccounts;
        }
      } else {
        seenShopKey.set(key, normalizedShop);
        normalizedShops.push(normalizedShop);
      }
    }

    if (shouldMigrateGeo250) {
      try {
        localStorage.setItem('pj_geo_250_v2', '1');
      } catch {
        // Ignore storage quota/access errors
      }
    }

    // Auto-purge soft-deleted cuts older than CUT_TRASH_RETENTION_DAYS (QA-17)
    const trashCutoffMs = Date.now() - CUT_TRASH_RETENTION_DAYS * 86_400_000;
    const normalizedBarbers = (hasSeedBarbers ? raw.barbers : environment.production ? [] : createInitialBarbers()).map((b) => ({
      ...b,
      shopId: b.shopId ? (shopIdRemap.get(b.shopId) ?? b.shopId) : b.shopId,
      planTier: normalizePlanTier(b.planTier ?? (b.kind === 'barbershop' ? 'shop_pro' : 'barber_free')),
      commissionPct: b.commissionPct ?? (b.kind === 'barbershop' ? 60 : 100),
      scheduleOverrides: Array.isArray(b.scheduleOverrides) ? b.scheduleOverrides : [],
      services: (b.services ?? []).filter((srv) => {
        if (!srv.deletedAt) return true;
        const deletedMs = Date.parse(srv.deletedAt);
        return Number.isFinite(deletedMs) && deletedMs >= trashCutoffMs;
      }),
    }));

    const normalizedAppointments = (Array.isArray(raw.appointments) ? raw.appointments : environment.production ? [] : createInitialAppointments()).map((apt) =>
      apt.shopId && shopIdRemap.has(apt.shopId)
        ? { ...apt, shopId: shopIdRemap.get(apt.shopId) }
        : apt
    );

    return {
      currentUser: raw.currentUser ? normalizeAcc(raw.currentUser) : null,
      registeredAccounts: (hasSeedAccounts ? raw.registeredAccounts : environment.production ? [] : createInitialAccounts()).map(normalizeAcc),
      shops: normalizedShops,
      barbers: normalizedBarbers,
      appointments: normalizedAppointments,
      messages: Array.isArray(raw.messages) ? raw.messages : environment.production ? [] : createInitialMessages(),
      clients: Array.isArray(raw.clients) && raw.clients.length > 0 ? raw.clients : environment.production ? [] : createInitialClients(),
      productCategories:
        Array.isArray(raw.productCategories) && raw.productCategories.length > 0
          ? raw.productCategories
          : environment.production ? [] : createInitialProductCategories(),
      products: Array.isArray(raw.products) && raw.products.length > 0 ? raw.products : environment.production ? [] : createInitialProducts(),
      expenses: Array.isArray(raw.expenses) ? raw.expenses : environment.production ? [] : createInitialExpenses(),
      dailyCashCloses: Array.isArray(raw.dailyCashCloses) ? raw.dailyCashCloses : [],
    };
  }

  private updateState(updater: (current: AppState) => AppState): void {
    const prev = this.state();
    let next = updater(prev);
    if (next === prev) return;
    if (this.supabase?.isCloudReady() && next.currentUser && isUuid(next.currentUser.id) && next.appointments !== prev.appointments) {
      const userId = next.currentUser.id;
      const previous = new Map(prev.appointments.map((appointment) => [appointment.id, appointment]));
      next = {
        ...next,
        appointments: next.appointments.map((appointment) => {
          const prior = previous.get(appointment.id);
          if (prior === appointment || !isUuid(appointment.id) || !isUuid(appointment.barberId)) return appointment;
          const fields = prior ? Object.keys(appointment).filter((field) => field !== 'cloudWrite'
            && JSON.stringify(appointment[field as keyof AppointmentItem]) !== JSON.stringify(prior[field as keyof AppointmentItem])) : [];
          return {
            ...appointment, syncStatus: 'pending', cloudWriteFailed: false,
            cloudWrite: { userId, revision: crypto.randomUUID(), create: !prior || prior.cloudWrite?.create === true,
              fields: [...new Set([...(prior?.cloudWrite?.fields ?? []), ...fields])] },
          };
        }),
      };
    }
    this.state.set(next);
    if (this.isReady()) {
      this.pendingSave = this.offlineStorage
        .saveAppState(next, !(this.supabase?.isCloudReady() && isUuid(next.currentUser?.id)))
        .then(() => {
          void this.flushAppointmentWrites();
          return true;
        })
        .catch(() => false);
      if (this.cloudSync && this.supabase?.isCloudReady() && next.currentUser) {
        void this.cloudSync.pushStateDiff(prev, next);
      }
    }
  }

  setPreferredServiceCategories(values: string[]): void {
    if (this.currentUser()?.role !== 'client') return;
    const categories = [...new Set(values.map((value) => value.trim()).filter(Boolean))].slice(0, 20);
    this.patchCurrentAccount({ preferredServiceCategories: categories });
  }

  private patchCurrentAccount(patch: Partial<UserAccount>): void {
    const user = this.currentUser();
    if (!user) return;
    this.updateState((current) => ({
      ...current,
      currentUser: { ...user, ...patch },
      registeredAccounts: current.registeredAccounts.map((acc) =>
        acc.id === user.id ? { ...acc, ...patch } : acc
      ),
    }));
  }

  private sanitizeUser(account: UserAccount): UserAccount {
    const { password: _removed, ...safe } = account;
    return safe;
  }

  private appointmentSortValue(item: AppointmentItem): number {
    const parsed = item.scheduledAt ? Date.parse(item.scheduledAt) : Date.parse(item.createdAt);
    return Number.isFinite(parsed) ? parsed : 0;
  }
}
