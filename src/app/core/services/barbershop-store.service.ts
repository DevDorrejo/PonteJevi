import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  AppState,
  AppointmentItem,
  AppointmentStatus,
  BarberKind,
  BarberProfile,
  ChatMessage,
  DaySlot,
  FREE_PLAN_MAX_ACTIVE_SERVICES,
  FREE_PLAN_MAX_BARBERS,
  FREE_PLAN_MAX_SHOPS,
  PlanTier,
  ServiceItem,
  ShopItem,
  UserAccount,
  UserRole,
  getPresetImageUrl,
} from '../models/barber.model';
import { NetworkService } from './network.service';
import { OfflineStorageService } from './offline-storage.service';

export const DEMO_CLIENT_ACCOUNT: UserAccount = {
  id: 'client-walddys',
  name: 'Walddys Dorrejo',
  email: 'cliente@pontejevi.do',
  role: 'client',
  provider: 'demo',
  avatarInitials: 'WD',
  phone: '809-555-0142',
  preferredCutNote: 'Fade medio con barba bien delineada',
  trustedBarberId: 'barber-jose',
  openTrustedCatalogFirst: true,
};

export const DEMO_BARBER_ACCOUNT: UserAccount = {
  id: 'barber-user-carlos',
  name: 'Carlos Reyes',
  email: 'carlos@pontejevi.do',
  role: 'barber',
  provider: 'demo',
  planTier: 'free',
  barberId: 'barber-carlos',
  avatarInitials: 'CR',
  phone: '809-555-0199',
};

export const DEMO_OWNER_ACCOUNT: UserAccount = {
  id: 'owner-user-jose',
  name: 'José Martínez',
  email: 'barberia@pontejevi.do',
  role: 'shop_owner',
  provider: 'demo',
  planTier: 'barbershop',
  barberId: 'barber-jose',
  avatarInitials: 'JM',
  phone: '809-555-0101',
};

export const GOOGLE_DEMO_ACCOUNTS: UserAccount[] = [
  {
    id: 'client-walddys',
    name: 'Walddys Dorrejo',
    email: 'wdorrejo@gmail.com',
    role: 'client',
    provider: 'google',
    avatarInitials: 'WD',
    phone: '809-555-0142',
    preferredCutNote: 'Fade medio con barba bien delineada',
    trustedBarberId: 'barber-jose',
    openTrustedCatalogFirst: true,
  },
  {
    id: 'barber-user-carlos',
    name: 'Carlos Reyes',
    email: 'carlos.studio@gmail.com',
    role: 'barber',
    provider: 'google',
    planTier: 'free',
    barberId: 'barber-carlos',
    avatarInitials: 'CR',
    phone: '809-555-0199',
  },
  {
    id: 'owner-user-jose',
    name: 'José Martínez',
    email: 'jmartinez.barberia@gmail.com',
    role: 'shop_owner',
    provider: 'google',
    planTier: 'barbershop',
    barberId: 'barber-jose',
    avatarInitials: 'JM',
    phone: '809-555-0101',
  },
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
  if (parts.length === 0) {
    return 'PJ';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function createInitialShops(): ShopItem[] {
  return [
    {
      id: 'shop-clasico',
      ownerId: DEMO_OWNER_ACCOUNT.id,
      name: 'Barbería El Clásico RD',
      district: 'Piantini',
      address: 'Av. Winston Churchill #45',
      workingHours: 'Lun - Sáb · 9:00 AM - 7:30 PM',
      latitude: 18.4721,
      longitude: -69.9396,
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
      planTier: 'barbershop',
      name: 'José Martínez',
      shopName: 'Barbería El Clásico RD',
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
      planTier: 'barbershop',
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
      planTier: 'free',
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
      shopName: 'Barbería El Clásico RD',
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
      clientName: DEMO_CLIENT_ACCOUNT.name,
      clientPhone: DEMO_CLIENT_ACCOUNT.phone,
      shopId: 'shop-clasico',
      barberId: 'barber-jose',
      barberName: 'José Martínez',
      shopName: 'Barbería El Clásico RD',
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
      createdAt: new Date(now - 35 * 60_000).toISOString(),
      clientEtaMinutes: 14,
      clientDistanceMeters: 3100,
      clientShareEta: true,
      clientEtaUpdatedAt: new Date(now - 2 * 60_000).toISOString(),
      syncStatus: 'synced',
    },
    {
      id: 'apt-carlos-1',
      clientId: 'client-johan',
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
      clientDistanceMeters: 2400,
      clientShareEta: true,
      clientEtaUpdatedAt: new Date(now - 60_000).toISOString(),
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

function buildInitialState(): AppState {
  return {
    currentUser: null,
    registeredAccounts: createInitialAccounts(),
    shops: createInitialShops(),
    barbers: createInitialBarbers(),
    appointments: createInitialAppointments(),
    messages: createInitialMessages(),
  };
}

@Injectable({ providedIn: 'root' })
export class BarbershopStoreService {
  private network = inject(NetworkService);
  private offlineStorage = inject(OfflineStorageService);

  daySlots: DaySlot[] = INITIAL_DAY_SLOTS;

  private state = signal<AppState>(buildInitialState());
  isReady = signal(false);
  pendingAutoOpenTrustedCatalog = signal(false);
  lastTurnTransition = signal<{
    appointmentId: string;
    status: AppointmentStatus;
    barberName: string;
    chairCode: string;
    seq: number;
  } | null>(null);
  private pendingSave: Promise<boolean> = Promise.resolve(true);

  constructor() {
    void this.bootstrapOfflineStorage();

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

  currentUser = computed(() => this.state().currentUser);
  isAuthenticated = computed(() => this.state().currentUser !== null);
  currentRole = computed<UserRole>(() => this.state().currentUser?.role ?? 'client');
  isProUser = computed(() => {
    const role = this.currentRole();
    return role === 'barber' || role === 'shop_owner';
  });
  currentPlanTier = computed<PlanTier>(() => {
    const user = this.state().currentUser;
    if (!user) {
      return 'free';
    }
    if (user.role === 'shop_owner') {
      return 'barbershop';
    }
    return user.planTier ?? 'free';
  });

  shops = computed<ShopItem[]>(() => this.state().shops ?? []);
  messages = computed<ChatMessage[]>(() => this.state().messages ?? []);
  barbers = computed<BarberProfile[]>(() => this.state().barbers);
  appointments = computed<AppointmentItem[]>(() => this.state().appointments);

  existingClients = computed(() =>
    this.state().registeredAccounts.filter((acc) => acc.role === 'client')
  );

  currentOwnerShops = computed<ShopItem[]>(() => {
    const user = this.currentUser();
    if (!user) {
      return [];
    }
    return this.shops().filter((shop) => shop.ownerId === user.id);
  });

  currentOwnerBarbers = computed<BarberProfile[]>(() => {
    const user = this.currentUser();
    if (!user) {
      return [];
    }
    return this.barbers().filter(
      (barber) => barber.ownerId === user.id || barber.id === user.barberId
    );
  });

  currentBarberProfile = computed<BarberProfile | null>(() => {
    const user = this.currentUser();
    if (!user) {
      return null;
    }
    return (
      this.barbers().find((b) => b.id === user.barberId) ??
      this.barbers().find((b) => b.ownerId === user.id) ??
      null
    );
  });

  trustedBarber = computed<BarberProfile | null>(() => {
    const user = this.currentUser();
    const id = user?.trustedBarberId;
    if (!id) {
      return null;
    }
    return this.barbers().find((b) => b.id === id) ?? null;
  });

  clientAppointments = computed<AppointmentItem[]>(() => {
    const user = this.currentUser();
    if (!user) {
      return [];
    }
    return this.appointments()
      .filter((apt) => apt.clientId === user.id)
      .sort((a, b) => this.appointmentSortValue(b) - this.appointmentSortValue(a));
  });

  clientActiveAppointment = computed<AppointmentItem | null>(() => {
    return (
      this.clientAppointments().find(
        (apt) =>
          apt.status !== 'completed' &&
          apt.status !== 'cancelled' &&
          apt.status !== 'no_show'
      ) ?? null
    );
  });

  clientCalledAppointment = computed<AppointmentItem | null>(() => {
    return this.clientAppointments().find((apt) => apt.status === 'called') ?? null;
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
    if (!barberId) {
      return null;
    }
    return this.barbers().find((barber) => barber.id === barberId) ?? null;
  }

  getShopById(shopId: string | null | undefined): ShopItem | null {
    if (!shopId) {
      return null;
    }
    return this.shops().find((shop) => shop.id === shopId) ?? null;
  }

  getShopForBarber(barberId: string): ShopItem | null {
    const barber = this.getBarberById(barberId);
    if (!barber) {
      return null;
    }
    if (barber.shopId) {
      const shop = this.getShopById(barber.shopId);
      if (shop) {
        return shop;
      }
    }
    return this.shops().find((shop) => shop.name === barber.shopName) ?? null;
  }

  getQueueForBarber(barberId: string): AppointmentItem[] {
    return this.appointments()
      .filter((apt) => apt.barberId === barberId)
      .sort((a, b) => (a.queueOrder ?? 999) - (b.queueOrder ?? 999));
  }

  getActiveServiceCount(barberId: string): number {
    const barber = this.getBarberById(barberId);
    if (!barber) {
      return 0;
    }
    return barber.services.filter((srv) => srv.active).length;
  }

  filterBarbers(kind: 'all' | BarberKind, searchTerm = ''): BarberProfile[] {
    const query = searchTerm.trim().toLowerCase();
    return this.barbers().filter((barber) => {
      if (kind !== 'all' && barber.kind !== kind) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        barber.name.toLowerCase().includes(query) ||
        barber.shopName.toLowerCase().includes(query) ||
        barber.district.toLowerCase().includes(query) ||
        barber.services.some((s) => s.active && s.name.toLowerCase().includes(query))
      );
    });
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

  loginWithGoogle(email: string, name: string, role: UserRole): UserAccount {
    const normalized = email.trim().toLowerCase();
    const existing = this.state().registeredAccounts.find(
      (acc) => acc.email.toLowerCase() === normalized
    );
    if (existing) {
      const user = this.sanitizeUser(existing);
      this.updateState((current) => ({ ...current, currentUser: user }));
      return user;
    }

    const result = this.registerAccount({
      name,
      email: normalized,
      password: '',
      role,
      provider: 'google',
    });
    return result.user!;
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
    name: string;
    email: string;
    password: string;
    role: UserRole;
    shopName?: string;
    district?: string;
    phone?: string;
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

    const userId = `user-${Date.now()}`;
    const planTier: PlanTier = input.role === 'shop_owner' ? 'barbershop' : 'free';
    const isPro = input.role === 'barber' || input.role === 'shop_owner';
    const shopId = isPro ? `shop-${Date.now()}` : undefined;
    const barberId = isPro ? `barber-${Date.now()}` : undefined;
    const shopName =
      input.shopName?.trim() ||
      (input.role === 'shop_owner'
        ? `Barbería ${cleanName.split(' ')[0]}`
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
      avatarInitials: computeInitials(cleanName),
      trustedBarberId: input.role === 'client' ? 'barber-jose' : null,
      openTrustedCatalogFirst: input.role === 'client',
    };

    const newShop: ShopItem | null = isPro
      ? {
          id: shopId!,
          ownerId: userId,
          name: shopName,
          district,
          address: district,
          workingHours: 'Lun - Sáb · 9:00 AM - 7:30 PM',
          latitude: 18.4721,
          longitude: -69.9396,
          isOpen: true,
        }
      : null;

    const newBarber: BarberProfile | null = isPro
      ? {
          id: barberId!,
          ownerId: userId,
          shopId,
          planTier,
          name: cleanName,
          shopName,
          specialty: 'Cortes modernos y barba',
          kind: input.role === 'shop_owner' ? 'barbershop' : 'independent',
          district,
          address: district,
          latitude: 18.4721,
          longitude: -69.9396,
          rating: 5.0,
          reviewCount: 0,
          chairLabel: input.role === 'shop_owner' ? 'Silla #1' : 'Estudio #1',
          initials: computeInitials(cleanName),
          isAvailable: true,
          workingHours: 'Lun - Sáb · 9:00 AM - 7:30 PM',
          services: [
            {
              id: `srv-${Date.now()}-1`,
              barberId: barberId!,
              shopId,
              name: 'Skin Fade',
              category: 'Corte',
              durationMinutes: 35,
              priceDop: 500,
              presetKey: 'skin-fade',
              imageUrl: getPresetImageUrl('skin-fade'),
              active: true,
            },
            {
              id: `srv-${Date.now()}-2`,
              barberId: barberId!,
              shopId,
              name: 'Corte Clásico',
              category: 'Corte',
              durationMinutes: 30,
              priceDop: 450,
              presetKey: 'corte-clasico',
              imageUrl: getPresetImageUrl('corte-clasico'),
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
    this.updateState((current) => ({ ...current, currentUser: null }));
  }

  consumeAutoOpenTrustedCatalog(): boolean {
    const shouldOpen = this.pendingAutoOpenTrustedCatalog();
    if (shouldOpen) {
      this.pendingAutoOpenTrustedCatalog.set(false);
    }
    return shouldOpen;
  }

  // ---------------------------------------------------------------------------
  // Client profile & Trusted Barber ("Mi Barbero de Confianza")
  // ---------------------------------------------------------------------------

  updateClientProfile(input: {
    name?: string;
    phone?: string;
    preferredCutNote?: string;
    trustedBarberId?: string | null;
    openTrustedCatalogFirst?: boolean;
  }): void {
    const user = this.currentUser();
    if (!user) {
      return;
    }
    const nextName = input.name?.trim() || user.name;
    const patch: Partial<UserAccount> = {
      name: nextName,
      avatarInitials: computeInitials(nextName),
      ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
      ...(input.preferredCutNote !== undefined
        ? { preferredCutNote: input.preferredCutNote.trim() }
        : {}),
      ...(input.trustedBarberId !== undefined ? { trustedBarberId: input.trustedBarberId } : {}),
      ...(input.openTrustedCatalogFirst !== undefined
        ? { openTrustedCatalogFirst: input.openTrustedCatalogFirst }
        : {}),
    };
    this.patchCurrentAccount(patch);
  }

  setTrustedBarber(barberId: string | null): void {
    this.patchCurrentAccount({ trustedBarberId: barberId });
  }

  setOpenTrustedCatalogFirst(enabled: boolean): void {
    this.patchCurrentAccount({ openTrustedCatalogFirst: enabled });
  }

  // ---------------------------------------------------------------------------
  // Plan upgrade (Free Independent Barber -> Barbershop)
  // ---------------------------------------------------------------------------

  upgradeBarberToBarbershop(shopName?: string): { ok: boolean; error?: string } {
    const user = this.currentUser();
    if (!user) {
      return { ok: false, error: 'Inicia sesión para actualizar tu plan.' };
    }
    if (user.role === 'client') {
      return { ok: false, error: 'Solo cuentas de barbero pueden subir a Barbería.' };
    }

    this.updateState((current) => {
      const updatedUser: UserAccount = {
        ...user,
        role: 'shop_owner',
        planTier: 'barbershop',
      };
      const updatedAccounts = current.registeredAccounts.map((acc) =>
        acc.id === user.id ? { ...acc, role: 'shop_owner' as UserRole, planTier: 'barbershop' as PlanTier } : acc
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
              planTier: 'barbershop' as PlanTier,
              kind: 'barbershop' as BarberKind,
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

    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Shop CRUD (1 shop allowed on Free Plan, unlimited on Barbershop)
  // ---------------------------------------------------------------------------

  addShop(input: {
    name: string;
    district: string;
    address: string;
    workingHours?: string;
    latitude?: number;
    longitude?: number;
  }): { ok: boolean; error?: string; shop?: ShopItem } {
    const user = this.currentUser();
    if (!user || (user.role !== 'barber' && user.role !== 'shop_owner')) {
      return { ok: false, error: 'No tienes permiso para crear locales.' };
    }
    const existingCount = this.shops().filter((s) => s.ownerId === user.id).length;
    if (this.currentPlanTier() === 'free' && existingCount >= FREE_PLAN_MAX_SHOPS) {
      return {
        ok: false,
        error: 'El Plan Gratis permite 1 local o estudio. Sube a Barbería para agregar más.',
      };
    }

    const shop: ShopItem = {
      id: `shop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ownerId: user.id,
      name: input.name.trim() || 'Nuevo Local',
      district: input.district.trim() || 'Santo Domingo',
      address: input.address.trim() || input.district.trim() || 'Santo Domingo',
      workingHours: input.workingHours?.trim() || 'Lun - Sáb · 9:00 AM - 7:30 PM',
      latitude: Number.isFinite(input.latitude) ? Number(input.latitude) : 18.4721,
      longitude: Number.isFinite(input.longitude) ? Number(input.longitude) : -69.9396,
      isOpen: true,
    };

    this.updateState((current) => ({
      ...current,
      shops: [...(current.shops ?? []), shop],
    }));
    return { ok: true, shop };
  }

  updateShop(
    shopId: string,
    patch: Partial<Pick<ShopItem, 'name' | 'district' | 'address' | 'workingHours' | 'latitude' | 'longitude' | 'isOpen'>>
  ): void {
    this.updateState((current) => {
      const nextShops = (current.shops ?? []).map((shop) =>
        shop.id === shopId ? { ...shop, ...patch } : shop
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
                }
              : barber
          )
        : current.barbers;

      return { ...current, shops: nextShops, barbers: nextBarbers };
    });
  }

  toggleShopOpen(shopId: string): void {
    const shop = this.getShopById(shopId);
    if (!shop) {
      return;
    }
    this.updateShop(shopId, { isOpen: !shop.isOpen });
  }

  // ---------------------------------------------------------------------------
  // Barber CRUD
  // ---------------------------------------------------------------------------

  updateBarberProfile(input: {
    barberId?: string;
    name?: string;
    shopName?: string;
    specialty?: string;
    district?: string;
    address?: string;
    chairLabel?: string;
    workingHours?: string;
    isAvailable?: boolean;
  }): void {
    const user = this.currentUser();
    const targetId = input.barberId || user?.barberId;
    if (!targetId) {
      return;
    }

    this.updateState((current) => {
      const nextBarbers = current.barbers.map((barber) => {
        if (barber.id !== targetId) {
          return barber;
        }
        const nextName = input.name?.trim() || barber.name;
        return {
          ...barber,
          name: nextName,
          initials: computeInitials(nextName),
          ...(input.shopName !== undefined ? { shopName: input.shopName.trim() } : {}),
          ...(input.specialty !== undefined ? { specialty: input.specialty.trim() } : {}),
          ...(input.district !== undefined ? { district: input.district.trim() } : {}),
          ...(input.address !== undefined ? { address: input.address.trim() } : {}),
          ...(input.chairLabel !== undefined ? { chairLabel: input.chairLabel.trim() } : {}),
          ...(input.workingHours !== undefined ? { workingHours: input.workingHours.trim() } : {}),
          ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
        };
      });

      const updatedUser =
        user && user.barberId === targetId && input.name?.trim()
          ? {
              ...user,
              name: input.name.trim(),
              avatarInitials: computeInitials(input.name.trim()),
            }
          : current.currentUser;

      return { ...current, barbers: nextBarbers, currentUser: updatedUser };
    });
  }

  addShopBarber(input: {
    shopId: string;
    name: string;
    specialty: string;
    chairLabel?: string;
  }): { ok: boolean; error?: string; barber?: BarberProfile } {
    const user = this.currentUser();
    if (!user || (user.role !== 'barber' && user.role !== 'shop_owner')) {
      return { ok: false, error: 'No tienes permiso para agregar barberos.' };
    }
    const existingCount = this.barbers().filter((b) => b.ownerId === user.id).length;
    if (this.currentPlanTier() === 'free' && existingCount >= FREE_PLAN_MAX_BARBERS) {
      return {
        ok: false,
        error: 'El Plan Gratis permite 1 barbero. Sube a Barbería para gestionar equipo.',
      };
    }

    const shop = this.getShopById(input.shopId);
    const cleanName = input.name.trim() || 'Nuevo Barbero';
    const barber: BarberProfile = {
      id: `barber-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ownerId: user.id,
      shopId: input.shopId,
      planTier: this.currentPlanTier(),
      name: cleanName,
      shopName: shop?.name ?? 'Barbería',
      specialty: input.specialty.trim() || 'Cortes modernos y barba',
      kind: 'barbershop',
      district: shop?.district ?? 'Santo Domingo',
      address: shop?.address ?? '',
      latitude: shop?.latitude ?? 18.4721,
      longitude: shop?.longitude ?? -69.9396,
      rating: 5.0,
      reviewCount: 0,
      chairLabel: input.chairLabel?.trim() || `Silla #${existingCount + 1}`,
      initials: computeInitials(cleanName),
      isAvailable: true,
      workingHours: shop?.workingHours ?? 'Lun - Sáb · 9:00 AM - 7:30 PM',
      services: [],
    };

    this.updateState((current) => ({
      ...current,
      barbers: [...current.barbers, barber],
    }));
    return { ok: true, barber };
  }

  toggleBarberAvailable(barberId: string): void {
    const barber = this.getBarberById(barberId);
    if (!barber) {
      return;
    }
    this.updateBarberProfile({ barberId, isAvailable: !barber.isAvailable });
  }

  // ---------------------------------------------------------------------------
  // Services & Cuts CRUD (6 active max for Free Plan)
  // ---------------------------------------------------------------------------

  addBarberService(
    barberId: string,
    input: {
      name: string;
      category: string;
      durationMinutes: number;
      priceDop: number;
      presetKey?: string;
      imageUrl?: string;
      active?: boolean;
    }
  ): { ok: boolean; error?: string; service?: ServiceItem } {
    const barber = this.getBarberById(barberId);
    if (!barber) {
      return { ok: false, error: 'Barbero no encontrado.' };
    }
    const wantActive = input.active ?? true;
    const isFree = (barber.planTier ?? this.currentPlanTier()) === 'free';
    const activeCount = barber.services.filter((s) => s.active).length;

    if (wantActive && isFree && activeCount >= FREE_PLAN_MAX_ACTIVE_SERVICES) {
      return {
        ok: false,
        error: `El Plan Gratis permite máximo ${FREE_PLAN_MAX_ACTIVE_SERVICES} cortes o servicios activos. Sube a Barbería para catálogo ilimitado.`,
      };
    }

    const service: ServiceItem = {
      id: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      barberId,
      shopId: barber.shopId,
      name: input.name.trim(),
      category: input.category.trim() || 'Corte',
      durationMinutes: Math.max(5, Math.round(input.durationMinutes || 30)),
      priceDop: Math.max(0, Math.round(input.priceDop || 0)),
      presetKey: input.presetKey,
      imageUrl: input.imageUrl || getPresetImageUrl(input.presetKey),
      active: wantActive,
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
    const existing = barber?.services.find((s) => s.id === serviceId);
    if (!barber || !existing) {
      return { ok: false, error: 'Servicio no encontrado.' };
    }

    if (patch.active === true && !existing.active) {
      const isFree = (barber.planTier ?? this.currentPlanTier()) === 'free';
      const activeCount = barber.services.filter((s) => s.active).length;
      if (isFree && activeCount >= FREE_PLAN_MAX_ACTIVE_SERVICES) {
        return {
          ok: false,
          error: `Límite alcanzado (${FREE_PLAN_MAX_ACTIVE_SERVICES}/${FREE_PLAN_MAX_ACTIVE_SERVICES} activos). Sube a Barbería para activar más.`,
        };
      }
    }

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
                      ...patch,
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
    const removed = barber?.services.find((s) => s.id === serviceId) ?? null;
    if (!removed) {
      return null;
    }
    this.updateState((current) => ({
      ...current,
      barbers: current.barbers.map((b) =>
        b.id === barberId
          ? { ...b, services: b.services.filter((s) => s.id !== serviceId) }
          : b
      ),
    }));
    return removed;
  }

  toggleServiceActive(barberId: string, serviceId: string): { ok: boolean; error?: string } {
    const barber = this.getBarberById(barberId);
    const service = barber?.services.find((s) => s.id === serviceId);
    if (!service) {
      return { ok: false, error: 'Servicio no encontrado.' };
    }
    return this.updateBarberService(barberId, serviceId, { active: !service.active });
  }

  // ---------------------------------------------------------------------------
  // Appointments & live queue
  // ---------------------------------------------------------------------------

  createAppointment(input: {
    barberId: string;
    serviceId: string;
    dateLabel: string;
    timeLabel: string;
    notes?: string;
    referenceImage?: string;
  }): AppointmentItem | null {
    const user = this.currentUser();
    const barber = this.getBarberById(input.barberId);
    const service = barber?.services.find((s) => s.id === input.serviceId);
    if (!user || !barber || !service) {
      return null;
    }

    const nextOrder =
      Math.max(
        0,
        ...this.appointments()
          .filter((a) => a.barberId === barber.id)
          .map((a) => a.queueOrder ?? 0)
      ) + 1;

    const appointment: AppointmentItem = {
      id: `apt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      clientId: user.id,
      clientName: user.name,
      clientPhone: user.phone,
      shopId: barber.shopId,
      barberId: barber.id,
      barberName: barber.name,
      shopName: barber.shopName,
      serviceId: service.id,
      serviceName: service.name,
      priceDop: service.priceDop,
      durationMinutes: service.durationMinutes,
      dateLabel: input.dateLabel,
      timeLabel: input.timeLabel,
      scheduledAt: new Date(Date.now() + nextOrder * 30 * 60_000).toISOString(),
      queueOrder: nextOrder,
      isWalkIn: false,
      status: 'confirmed',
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

  addWalkInAppointment(input: {
    barberId: string;
    clientName: string;
    serviceId?: string;
    serviceName?: string;
    durationMinutes?: number;
    priceDop?: number;
    notes?: string;
  }): AppointmentItem | null {
    const barber = this.getBarberById(input.barberId);
    if (!barber) {
      return null;
    }
    const service = input.serviceId
      ? barber.services.find((s) => s.id === input.serviceId)
      : barber.services.find((s) => s.active);

    const nextOrder =
      Math.max(
        0,
        ...this.appointments()
          .filter((a) => a.barberId === barber.id)
          .map((a) => a.queueOrder ?? 0)
      ) + 1;

    const appointment: AppointmentItem = {
      id: `apt-walk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      clientId: `walkin-${Date.now()}`,
      clientName: input.clientName.trim() || 'Cliente presencial',
      shopId: barber.shopId,
      barberId: barber.id,
      barberName: barber.name,
      shopName: barber.shopName,
      serviceId: service?.id ?? 'custom-walkin',
      serviceName: input.serviceName?.trim() || service?.name || 'Corte rápido',
      priceDop: input.priceDop ?? service?.priceDop ?? 500,
      durationMinutes: input.durationMinutes ?? service?.durationMinutes ?? 30,
      dateLabel: 'Hoy',
      timeLabel: 'Presencial',
      scheduledAt: new Date().toISOString(),
      queueOrder: nextOrder,
      isWalkIn: true,
      status: 'confirmed',
      chairCode: barber.chairLabel,
      notes: input.notes?.trim() ?? 'Llegó sin cita',
      createdAt: new Date().toISOString(),
      syncStatus: this.network.isOnline() ? 'synced' : 'pending',
    };

    this.updateState((current) => ({
      ...current,
      appointments: [...current.appointments, appointment],
    }));
    return appointment;
  }

  callClientToChair(appointmentId: string): void {
    this.transitionAppointment(appointmentId, 'called', {
      calledAt: new Date().toISOString(),
    });
  }

  confirmClientAtChair(appointmentId: string): void {
    this.transitionAppointment(appointmentId, 'in_service', {
      startedAt: new Date().toISOString(),
    });
  }

  completeService(appointmentId: string): void {
    this.transitionAppointment(appointmentId, 'completed', {
      completedAt: new Date().toISOString(),
    });
  }

  markNoShow(appointmentId: string): void {
    this.transitionAppointment(appointmentId, 'no_show');
  }

  cancelAppointment(appointmentId: string): void {
    this.transitionAppointment(appointmentId, 'cancelled');
  }

  updateClientLiveEta(
    appointmentId: string,
    etaMinutes: number | null,
    distanceMeters: number | null,
    shareEta: boolean
  ): void {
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
        if (apt.id !== appointmentId) {
          return apt;
        }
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
  // Embedded schedule chat helpers
  // ---------------------------------------------------------------------------

  appendChatMessage(message: ChatMessage): void {
    this.updateState((current) => {
      const existing = current.messages ?? [];
      if (existing.some((m) => m.id === message.id)) {
        return current;
      }
      return {
        ...current,
        messages: [...existing, message],
      };
    });
  }

  markAppointmentMessagesRead(appointmentId: string, viewerRole: UserRole): void {
    const isClient = viewerRole === 'client';
    this.updateState((current) => {
      const list = current.messages ?? [];
      let changed = false;
      const updated = list.map((msg) => {
        if (msg.appointmentId !== appointmentId) {
          return msg;
        }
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
    await this.offlineStorage.syncQueue();
  }

  async syncOfflineChanges(): Promise<number> {
    return this.offlineStorage.syncQueue();
  }

  private async bootstrapOfflineStorage(): Promise<void> {
    try {
      const restored = await this.offlineStorage.initialize(this.state());
      this.state.set(this.normalizeState(restored));
    } catch {
      // Keep in-memory initial seed when storage is unavailable
    } finally {
      this.isReady.set(true);
    }
  }

  private normalizeState(raw: AppState): AppState {
    const hasSeedShops = Array.isArray(raw.shops) && raw.shops.length > 0;
    const hasSeedBarbers = Array.isArray(raw.barbers) && raw.barbers.length > 0;
    const hasSeedAccounts = Array.isArray(raw.registeredAccounts) && raw.registeredAccounts.length > 0;
    return {
      currentUser: raw.currentUser ?? null,
      registeredAccounts: hasSeedAccounts ? raw.registeredAccounts : createInitialAccounts(),
      shops: hasSeedShops ? raw.shops! : createInitialShops(),
      barbers: hasSeedBarbers ? raw.barbers : createInitialBarbers(),
      appointments: Array.isArray(raw.appointments) ? raw.appointments : createInitialAppointments(),
      messages: Array.isArray(raw.messages) ? raw.messages : createInitialMessages(),
    };
  }

  private updateState(updater: (current: AppState) => AppState): void {
    const next = updater(this.state());
    this.state.set(next);
    if (this.isReady()) {
      this.pendingSave = this.offlineStorage
        .saveAppState(next)
        .then(() => true)
        .catch(() => false);
    }
  }

  private patchCurrentAccount(patch: Partial<UserAccount>): void {
    const user = this.currentUser();
    if (!user) {
      return;
    }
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
