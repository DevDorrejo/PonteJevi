import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  AppointmentItem,
  AppointmentStatus,
  AppState,
  BarberKind,
  BarberProfile,
  DaySlot,
  ServiceItem,
  UserAccount,
  UserRole,
} from '../models/barber.model';
import { NfcCheckInResult, NfcPassPayload } from '../models/connectivity.model';
import { NetworkService } from './network.service';
import { OfflineStorageService } from './offline-storage.service';

// Clave usada por la versión anterior de la app.
const STORAGE_KEY = 'ponte_jevi_datos_v4';

export const DEMO_CLIENT_ACCOUNT: UserAccount = {
  id: 'client-walddys',
  name: 'Walddys Dorrejo',
  email: 'cliente@pontejevi.do',
  role: 'client',
  provider: 'demo',
  avatarInitials: 'WD',
  phone: '809-555-0142',
  preferredCutNote: '',
};

export const DEMO_BARBER_ACCOUNT: UserAccount = {
  id: 'barber-user-jose',
  name: 'José Martínez',
  email: 'barbero@pontejevi.do',
  role: 'barber',
  provider: 'demo',
  barberId: 'barber-jose',
  avatarInitials: 'JM',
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
    preferredCutNote: '',
  },
  {
    id: 'barber-user-jose',
    name: 'José Martínez',
    email: 'jmartinez.barberia@gmail.com',
    role: 'barber',
    provider: 'google',
    barberId: 'barber-jose',
    avatarInitials: 'JM',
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

// Perfil del barbero que viene registrado en la demo.
function createInitialBarbers(): BarberProfile[] {
  return [
    {
      id: 'barber-jose',
      name: 'José Martínez',
      shopName: 'Barbería El Clásico RD',
      specialty: 'Skin Fade · Barba a navaja',
      kind: 'barbershop',
      district: 'Piantini',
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
          name: 'Skin Fade + Barba',
          category: 'Corte y Barba',
          durationMinutes: 45,
          priceDop: 750,
          active: true,
        },
        {
          id: 'srv-jose-2',
          barberId: 'barber-jose',
          name: 'Corte Clásico a Tijera',
          category: 'Corte',
          durationMinutes: 35,
          priceDop: 550,
          active: true,
        },
        {
          id: 'srv-jose-3',
          barberId: 'barber-jose',
          name: 'Perfilado Express de Barba',
          category: 'Barba',
          durationMinutes: 20,
          priceDop: 350,
          active: true,
        },
      ],
    },
  ];
}

// Las citas se agregan desde la app.
function createInitialAppointments(): AppointmentItem[] {
  return [];
}

function createInitialAccounts(): UserAccount[] {
  return [
    {
      ...DEMO_CLIENT_ACCOUNT,
      password: 'demo1234',
    },
    {
      ...DEMO_BARBER_ACCOUNT,
      password: 'demo1234',
    },
  ];
}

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

function buildBarberProfileForAccount(name: string, barberId: string): BarberProfile {
  const firstName = name.trim().split(/\s+/)[0] || 'Nuevo';
  return {
    id: barberId,
    name: name.trim(),
    shopName: `Barbería de ${firstName}`,
    specialty: 'Cortes y barba',
    kind: 'barbershop',
    district: 'Santo Domingo',
    rating: 5.0,
    reviewCount: 1,
    chairLabel: 'Silla #1',
    initials: computeInitials(name),
    isAvailable: true,
    workingHours: 'Lun - Sáb · 9:00 AM - 7:00 PM',
    services: [
      {
        id: `srv-${Date.now()}`,
        barberId,
        name: 'Corte clásico',
        category: 'Corte',
        durationMinutes: 35,
        priceDop: 500,
        active: true,
      },
    ],
  };
}

// Servicio central compartido entre la vista del cliente y la del barbero
@Injectable({ providedIn: 'root' })
export class BarbershopStoreService {
  private network = inject(NetworkService);
  private offlineStorage = inject(OfflineStorageService);

  daySlots: DaySlot[] = INITIAL_DAY_SLOTS;
  private callTimers = new Map<string, ReturnType<typeof setTimeout>>();

  private state = signal<AppState>(this.loadInitialState());
  isReady = signal(false);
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

    // Intentamos sincronizar al iniciar, al guardar y al recuperar la conexión.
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

  // Cuentas registradas en este dispositivo.
  existingClients = computed(() =>
    this.state().registeredAccounts.filter((acc) => acc.role === 'client')
  );

  existingBarbers = computed(() =>
    this.state().registeredAccounts.filter((acc) => acc.role === 'barber')
  );

  // Mostramos los barberos que tienen una cuenta registrada.
  barbers = computed(() => {
    const activeIds = new Set(
      this.existingBarbers()
        .map((acc) => acc.barberId)
        .filter((id): id is string => Boolean(id))
    );
    return this.state().barbers.filter((barber) => activeIds.has(barber.id)).map((barber) => ({
      ...barber,
      services: barber.services.map((service) => ({
        ...service, syncStatus: this.syncStatusFor('service', service.id),
      })),
    }));
  });

  appointments = computed(() => this.state().appointments.map((appointment) => ({
    ...appointment, syncStatus: this.syncStatusFor('appointment', appointment.id),
  })));

  private syncStatusFor(type: 'appointment' | 'service', id: string): 'pending' | 'synced' {
    return this.offlineStorage.pendingQueue().some((item) => item.entityType === type && item.entityId === id)
      ? 'pending' : 'synced';
  }

  clientAppointments = computed(() => {
    const user = this.currentUser();
    if (!user) {
      return [];
    }
    return this.appointments().filter((apt) => apt.clientId === user.id);
  });

  clientUpcoming = computed(() =>
    this.clientAppointments().filter((apt) => apt.status !== 'completed')
  );

  clientHistory = computed(() =>
    this.clientAppointments().filter((apt) => apt.status === 'completed')
  );

  clientCalledAppointment = computed(
    () => this.clientUpcoming().find((apt) => apt.status === 'called') ?? null
  );

  clientInServiceAppointment = computed(
    () => this.clientUpcoming().find((apt) => apt.status === 'in_service') ?? null
  );

  clientFocusAppointment = computed(() => {
    return (
      this.clientCalledAppointment() ??
      this.clientInServiceAppointment() ??
      this.clientUpcoming()[0] ??
      null
    );
  });

  activeBarberProfile = computed(() => {
    const barberId = this.currentUser()?.barberId;
    return (
      this.barbers().find((b) => b.id === barberId) ??
      this.barbers()[0] ??
      this.state().barbers[0]
    );
  });

  barberAppointments = computed(() => {
    const barberId = this.activeBarberProfile()?.id;
    if (!barberId) {
      return [];
    }
    return this.appointments().filter((apt) => apt.barberId === barberId);
  });

  barberWaitingQueue = computed(() =>
    this.barberAppointments().filter(
      (apt) => apt.status === 'confirmed' || apt.status === 'pending'
    )
  );

  barberCalledAppointment = computed(
    () => this.barberAppointments().find((apt) => apt.status === 'called') ?? null
  );

  barberInServiceAppointment = computed(
    () => this.barberAppointments().find((apt) => apt.status === 'in_service') ?? null
  );

  barberCompletedAppointments = computed(() =>
    this.barberAppointments().filter((apt) => apt.status === 'completed')
  );

  barberTodayRevenueDop = computed(() =>
    this.barberCompletedAppointments().reduce((acc, item) => acc + item.priceDop, 0)
  );

  filterBarbers(kind: 'all' | BarberKind, searchTerm = ''): BarberProfile[] {
    const normalized = searchTerm.trim().toLowerCase();
    return this.barbers().filter((barber) => {
      const kindMatch = kind === 'all' || barber.kind === kind;
      if (!kindMatch) {
        return false;
      }
      if (!normalized) {
        return true;
      }
      return (
        barber.name.toLowerCase().includes(normalized) ||
        barber.shopName.toLowerCase().includes(normalized) ||
        barber.district.toLowerCase().includes(normalized) ||
        barber.services.some((s) => s.active && s.name.toLowerCase().includes(normalized))
      );
    });
  }

  loginAsAccount(accountId: string): UserAccount | null {
    const found = this.state().registeredAccounts.find((acc) => acc.id === accountId);
    if (!found) {
      return null;
    }
    const sessionUser: UserAccount = { ...found };
    delete sessionUser.password;
    this.updateState((prev) => ({
      ...prev,
      currentUser: sessionUser,
    }));
    return sessionUser;
  }

  loginWithDemo(role: UserRole): UserAccount {
    const found = this.state().registeredAccounts.find((acc) => acc.role === role);
    const account: UserAccount = found
      ? { ...found }
      : role === 'barber'
        ? { ...DEMO_BARBER_ACCOUNT }
        : { ...DEMO_CLIENT_ACCOUNT };
    delete account.password;
    this.updateState((prev) => ({
      ...prev,
      currentUser: account,
    }));
    return account;
  }

  switchDemoRole(role: UserRole): UserAccount {
    return this.loginWithDemo(role);
  }

  loginWithGoogle(email: string, name: string, role: UserRole): UserAccount {
    const trimmedEmail = email.trim().toLowerCase();
    const existing = this.state().registeredAccounts.find(
      (acc) => acc.email.toLowerCase() === trimmedEmail
    );
    if (existing) {
      const sessionUser: UserAccount = { ...existing };
      delete sessionUser.password;
      this.updateState((prev) => ({
        ...prev,
        currentUser: sessionUser,
      }));
      return sessionUser;
    }

    const preset = GOOGLE_DEMO_ACCOUNTS.find((acc) => acc.email === trimmedEmail);
    const displayName = name.trim() || preset?.name || trimmedEmail.split('@')[0];
    let createdBarberProfile: BarberProfile | null = null;
    let assignedBarberId: string | undefined;

    if (role === 'barber') {
      assignedBarberId = preset?.barberId ?? `barber-${Date.now()}`;
      if (!this.state().barbers.some((b) => b.id === assignedBarberId)) {
        createdBarberProfile = buildBarberProfileForAccount(displayName, assignedBarberId);
      }
    }

    const account: UserAccount = {
      id: preset?.id ?? `google-${Date.now()}`,
      name: displayName,
      email: trimmedEmail,
      role,
      provider: 'google',
      barberId: assignedBarberId,
      avatarInitials: computeInitials(displayName),
      phone: preset?.phone,
      preferredCutNote: preset?.preferredCutNote,
    };

    this.updateState((prev) => ({
      ...prev,
      currentUser: account,
      registeredAccounts: [...prev.registeredAccounts, account],
      barbers: createdBarberProfile ? [...prev.barbers, createdBarberProfile] : prev.barbers,
    }));
    return account;
  }

  loginWithPassword(email: string, password: string): { ok: boolean; error?: string; user?: UserAccount } {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password.trim()) {
      return { ok: false, error: 'Ingresa tu correo y contraseña.' };
    }
    const found = this.state().registeredAccounts.find(
      (acc) => acc.email.toLowerCase() === normalizedEmail
    );
    if (!found) {
      return { ok: false, error: 'Cuenta no encontrada. Regístrate o entra con una cuenta existente.' };
    }
    if (found.password && found.password !== password) {
      return { ok: false, error: 'Contraseña incorrecta.' };
    }
    const sessionUser: UserAccount = { ...found };
    delete sessionUser.password;
    this.updateState((prev) => ({
      ...prev,
      currentUser: sessionUser,
    }));
    return { ok: true, user: sessionUser };
  }

  registerAccount(
    name: string,
    email: string,
    password: string,
    role: UserRole
  ): { ok: boolean; error?: string; user?: UserAccount } {
    const trimmedName = name.trim();
    const normalizedEmail = email.trim().toLowerCase();
    if (!trimmedName || !normalizedEmail || password.trim().length < 4) {
      return {
        ok: false,
        error: 'Completa tu nombre, correo válido y una contraseña de mínimo 4 caracteres.',
      };
    }

    const exists = this.state().registeredAccounts.some(
      (acc) => acc.email.toLowerCase() === normalizedEmail
    );
    if (exists) {
      return { ok: false, error: 'Ese correo ya existe. Prueba iniciando sesión.' };
    }

    const newBarberId = role === 'barber' ? `barber-${Date.now()}` : undefined;
    const newBarberProfile = newBarberId
      ? buildBarberProfileForAccount(trimmedName, newBarberId)
      : null;

    const newAccount: UserAccount = {
      id: `user-${Date.now()}`,
      name: trimmedName,
      email: normalizedEmail,
      role,
      provider: 'password',
      barberId: newBarberId,
      avatarInitials: computeInitials(trimmedName),
      password,
    };

    const sessionUser: UserAccount = { ...newAccount };
    delete sessionUser.password;

    this.updateState((prev) => ({
      ...prev,
      currentUser: sessionUser,
      registeredAccounts: [...prev.registeredAccounts, newAccount],
      barbers: newBarberProfile ? [...prev.barbers, newBarberProfile] : prev.barbers,
    }));

    return { ok: true, user: sessionUser };
  }

  // Actualiza los datos editables del cliente y los sincroniza con sus turnos pendientes
  updateClientProfile(input: {
    name: string;
    email: string;
    phone: string;
    preferredCutNote: string;
  }): { ok: boolean; error?: string } {
    const user = this.currentUser();
    if (!user || user.role !== 'client') {
      return { ok: false, error: 'No hay una sesión de cliente activa.' };
    }

    const trimmedName = input.name.trim();
    const trimmedEmail = input.email.trim().toLowerCase();
    if (!trimmedName || !trimmedEmail || !trimmedEmail.includes('@')) {
      return { ok: false, error: 'Escribe un nombre y un correo electrónico válido.' };
    }

    const duplicateEmail = this.state().registeredAccounts.some(
      (acc) => acc.id !== user.id && acc.email.toLowerCase() === trimmedEmail
    );
    if (duplicateEmail) {
      return { ok: false, error: 'Ese correo ya pertenece a otra cuenta registrada.' };
    }

    const trimmedPhone = input.phone.trim();
    const trimmedNote = input.preferredCutNote.trim();
    const initials = computeInitials(trimmedName);

    const updatedSession: UserAccount = {
      ...user,
      name: trimmedName,
      email: trimmedEmail,
      phone: trimmedPhone || undefined,
      preferredCutNote: trimmedNote || undefined,
      avatarInitials: initials,
    };

    this.updateState((prev) => ({
      ...prev,
      currentUser: updatedSession,
      registeredAccounts: prev.registeredAccounts.map((acc) =>
        acc.id === user.id
          ? {
              ...acc,
              name: trimmedName,
              email: trimmedEmail,
              phone: trimmedPhone || undefined,
              preferredCutNote: trimmedNote || undefined,
              avatarInitials: initials,
            }
          : acc
      ),
      appointments: prev.appointments.map((apt) =>
        apt.clientId === user.id && apt.status !== 'completed'
          ? {
              ...apt,
              clientName: trimmedName,
              clientPhone: trimmedPhone || undefined,
            }
          : apt
      ),
    }));

    return { ok: true };
  }

  // Actualiza el perfil del barbero activo, su cuenta y los turnos pendientes de su silla
  updateBarberProfile(input: {
    name: string;
    email: string;
    shopName: string;
    kind: BarberKind;
    district: string;
    specialty: string;
    workingHours: string;
    chairLabel: string;
  }): { ok: boolean; error?: string } {
    const user = this.currentUser();
    const barber = this.activeBarberProfile();
    if (!user || user.role !== 'barber' || !barber) {
      return { ok: false, error: 'No hay un perfil de barbero activo.' };
    }

    const trimmedName = input.name.trim();
    const trimmedEmail = input.email.trim().toLowerCase();
    const trimmedShop = input.shopName.trim();
    if (!trimmedName || !trimmedEmail.includes('@') || !trimmedShop) {
      return { ok: false, error: 'Completa tu nombre, correo válido y nombre de barbería.' };
    }

    const duplicateEmail = this.state().registeredAccounts.some(
      (acc) => acc.id !== user.id && acc.email.toLowerCase() === trimmedEmail
    );
    if (duplicateEmail) {
      return { ok: false, error: 'Ese correo ya está asignado a otra cuenta.' };
    }

    const initials = computeInitials(trimmedName);
    const trimmedChair = input.chairLabel.trim() || barber.chairLabel;

    const updatedUser: UserAccount = {
      ...user,
      name: trimmedName,
      email: trimmedEmail,
      avatarInitials: initials,
    };

    this.updateState((prev) => ({
      ...prev,
      currentUser: updatedUser,
      registeredAccounts: prev.registeredAccounts.map((acc) =>
        acc.id === user.id
          ? {
              ...acc,
              name: trimmedName,
              email: trimmedEmail,
              avatarInitials: initials,
            }
          : acc
      ),
      barbers: prev.barbers.map((item) =>
        item.id === barber.id
          ? {
              ...item,
              name: trimmedName,
              shopName: trimmedShop,
              kind: input.kind,
              district: input.district.trim() || item.district,
              specialty: input.specialty.trim() || item.specialty,
              workingHours: input.workingHours.trim() || item.workingHours,
              chairLabel: trimmedChair,
              initials,
            }
          : item
      ),
      appointments: prev.appointments.map((apt) =>
        apt.barberId === barber.id && apt.status !== 'completed'
          ? {
              ...apt,
              barberName: trimmedName,
              shopName: trimmedShop,
              chairCode: trimmedChair,
            }
          : apt
      ),
    }));

    return { ok: true };
  }

  logout(): void {
    this.clearPendingTimers();
    this.updateState((prev) => ({
      ...prev,
      currentUser: null,
    }));
  }

  createAppointment(input: {
    barberId: string;
    serviceId: string;
    dateLabel: string;
    timeLabel: string;
    notes?: string;
    referenceImage?: string;
  }): AppointmentItem | null {
    const user = this.currentUser();
    const barber = this.barbers().find((b) => b.id === input.barberId);
    const service = barber?.services.find((s) => s.id === input.serviceId);
    if (!user || !barber || !service) {
      return null;
    }

    const created: AppointmentItem = {
      id: `apt-${Date.now()}`,
      clientId: user.id,
      clientName: user.name,
      clientPhone: user.phone,
      barberId: barber.id,
      barberName: barber.name,
      shopName: barber.shopName,
      serviceId: service.id,
      serviceName: service.name,
      priceDop: service.priceDop,
      durationMinutes: service.durationMinutes,
      dateLabel: input.dateLabel,
      timeLabel: input.timeLabel,
      status: 'confirmed',
      chairCode: barber.chairLabel,
      notes: input.notes?.trim() || undefined,
      referenceImage: input.referenceImage || 'assets/brand/guia-degradado.svg',
      createdAt: new Date().toISOString(),
    };

    this.updateState((prev) => ({
      ...prev,
      appointments: [created, ...prev.appointments],
    }));

    return created;
  }

  // Permite editar fecha, hora y nota de un turno pendiente desde el swipe o menú rápido
  updateAppointment(
    appointmentId: string,
    input: {
      dateLabel: string;
      timeLabel: string;
      notes?: string;
    }
  ): boolean {
    const trimmedDate = input.dateLabel.trim();
    const trimmedTime = input.timeLabel.trim();
    if (!trimmedDate || !trimmedTime) {
      return false;
    }

    const exists = this.appointments().some((apt) => apt.id === appointmentId);
    if (!exists) {
      return false;
    }

    const trimmedNotes = input.notes?.trim() ?? '';
    this.updateState((prev) => ({
      ...prev,
      appointments: prev.appointments.map((apt) =>
        apt.id === appointmentId
          ? {
              ...apt,
              dateLabel: trimmedDate,
              timeLabel: trimmedTime,
              notes: trimmedNotes || undefined,
            }
          : apt
      ),
    }));

    return true;
  }

  cancelAppointment(appointmentId: string): AppointmentItem | null {
    const target = this.appointments().find((apt) => apt.id === appointmentId) ?? null;
    if (!target) {
      return null;
    }
    this.cancelTimerFor(appointmentId);
    this.updateState((prev) => ({
      ...prev,
      appointments: prev.appointments.filter((apt) => apt.id !== appointmentId),
    }));
    return target;
  }

  restoreAppointment(appointment: AppointmentItem): void {
    this.updateState((prev) => {
      if (prev.appointments.some((a) => a.id === appointment.id)) {
        return prev;
      }
      return {
        ...prev,
        appointments: [appointment, ...prev.appointments],
      };
    });
  }

  // Pasa el turno seleccionado a "called" y deja solo un llamado activo por silla
  callClientToChair(appointmentId: string): void {
    const target = this.appointments().find((a) => a.id === appointmentId);
    if (!target) {
      return;
    }
    const now = new Date().toISOString();
    this.updateState((prev) => ({
      ...prev,
      appointments: prev.appointments.map((apt) => {
        if (apt.id === appointmentId) {
          return { ...apt, status: 'called', calledAt: now };
        }
        if (apt.barberId === target.barberId && apt.status === 'called') {
          return { ...apt, status: 'confirmed' };
        }
        return apt;
      }),
    }));
    this.emitTurnTransition(target.id, 'called', target.barberName, target.chairCode);
  }

  // Permite disparar el aviso del barbero directo desde la vista del cliente durante la demo
  simulateIncomingBarberCall(appointmentId: string, delayMs = 2200): void {
    this.cancelTimerFor(appointmentId);
    const timer = setTimeout(() => {
      this.callTimers.delete(appointmentId);
      this.callClientToChair(appointmentId);
    }, delayMs);
    this.callTimers.set(appointmentId, timer);
  }

  confirmClientAtChair(appointmentId: string): void {
    const target = this.appointments().find((a) => a.id === appointmentId);
    this.updateState((prev) => ({
      ...prev,
      appointments: prev.appointments.map((apt) =>
        apt.id === appointmentId ? { ...apt, status: 'in_service' } : apt
      ),
    }));
    if (target) {
      this.emitTurnTransition(target.id, 'in_service', target.barberName, target.chairCode);
    }
  }

  completeService(appointmentId: string): void {
    const target = this.appointments().find((a) => a.id === appointmentId);
    this.updateState((prev) => ({
      ...prev,
      appointments: prev.appointments.map((apt) =>
        apt.id === appointmentId ? { ...apt, status: 'completed' } : apt
      ),
    }));
    if (target) {
      this.emitTurnTransition(target.id, 'completed', target.barberName, target.chairCode);
    }
  }

  // Registra o actualiza en el cliente el catálogo recibido de un barbero por BLE o Wi-Fi Direct.
  upsertRemoteBarberCatalog(barber: BarberProfile): void {
    this.updateState((prev) => {
      const hasAccount = prev.registeredAccounts.some(
        (acc) => acc.role === 'barber' && acc.barberId === barber.id
      );
      const nextAccounts = hasAccount
        ? prev.registeredAccounts
        : [
            ...prev.registeredAccounts,
            {
              id: `remote-${barber.id}`,
              name: barber.name,
              email: `${barber.id}@pontejevi.local`,
              role: 'barber' as UserRole,
              provider: 'demo' as const,
              barberId: barber.id,
              avatarInitials: barber.initials || computeInitials(barber.name),
            },
          ];

      const exists = prev.barbers.some((b) => b.id === barber.id);
      const nextBarbers = exists
        ? prev.barbers.map((b) => (b.id === barber.id ? { ...b, ...barber } : b))
        : [barber, ...prev.barbers];

      return {
        ...prev,
        registeredAccounts: nextAccounts,
        barbers: nextBarbers,
      };
    });
  }

  // Inserta o actualiza en la cola del barbero una cita enviada por otro dispositivo vía BLE o Wi-Fi Direct.
  receivePeerAppointment(incoming: AppointmentItem): { appointment: AppointmentItem; queuePosition: number } {
    const activeBarber = this.activeBarberProfile();
    const normalized: AppointmentItem = {
      ...incoming,
      barberId: activeBarber?.id || incoming.barberId,
      barberName: activeBarber?.name || incoming.barberName,
      shopName: activeBarber?.shopName || incoming.shopName,
      chairCode: incoming.chairCode || activeBarber?.chairLabel || 'Silla #1',
    };

    this.updateState((prev) => {
      const exists = prev.appointments.some((apt) => apt.id === normalized.id);
      const appointments = exists
        ? prev.appointments.map((apt) => (apt.id === normalized.id ? normalized : apt))
        : [normalized, ...prev.appointments];
      return { ...prev, appointments };
    });

    const waiting = this.barberWaitingQueue();
    const idx = waiting.findIndex((apt) => apt.id === normalized.id);
    return {
      appointment: normalized,
      queuePosition: idx >= 0 ? idx + 1 : waiting.length,
    };
  }

  // Aplica en el teléfono del cliente una actualización de turno enviada en vivo desde la tableta del barbero.
  applyRemoteTurnStatus(appointmentId: string, status: AppointmentStatus, chairCode?: string): boolean {
    const existing = this.appointments().find((apt) => apt.id === appointmentId);
    if (!existing) {
      return false;
    }
    const calledAt = status === 'called' ? new Date().toISOString() : existing.calledAt;
    this.updateState((prev) => ({
      ...prev,
      appointments: prev.appointments.map((apt) =>
        apt.id === appointmentId
          ? {
              ...apt,
              status,
              chairCode: chairCode || apt.chairCode,
              calledAt,
            }
          : apt
      ),
    }));
    return true;
  }

  private emitTurnTransition(
    appointmentId: string,
    status: AppointmentStatus,
    barberName: string,
    chairCode: string
  ): void {
    this.lastTurnTransition.update((prev) => ({
      appointmentId,
      status,
      barberName,
      chairCode,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }

  // Construye un pase NFC/BLE compacto a partir del turno activo o de la silla del barbero.
  buildConnectivityTurnPass(): NfcPassPayload {
    const activeApt =
      this.currentRole() === 'barber'
        ? this.barberInServiceAppointment() ??
          this.barberCalledAppointment() ??
          this.barberWaitingQueue()[0] ??
          null
        : this.clientFocusAppointment();

    if (activeApt) {
      return {
        v: 1,
        type: 'appointment_pass',
        barberId: activeApt.barberId,
        barberName: activeApt.barberName,
        shopName: activeApt.shopName,
        chairCode: activeApt.chairCode,
        appointmentId: activeApt.id,
        clientName: activeApt.clientName,
        serviceName: activeApt.serviceName,
        issuedAt: new Date().toISOString(),
      };
    }

    const barber = this.activeBarberProfile();
    return {
      v: 1,
      type: 'chair_checkin',
      barberId: barber.id,
      barberName: barber.name,
      shopName: barber.shopName,
      chairCode: barber.chairLabel,
      serviceName: barber.services.find((s) => s.active)?.name ?? barber.services[0]?.name,
      issuedAt: new Date().toISOString(),
    };
  }

  // Aplica un check-in recibido por etiqueta NFC y actualiza la cola de turnos de forma durable.
  applyNfcCheckIn(pass: NfcPassPayload): NfcCheckInResult {
    const user = this.currentUser();
    const barber = this.barbers().find((b) => b.id === pass.barberId);
    if (!barber) {
      return {
        ok: false,
        outcome: 'barber_not_found',
        message: 'El barbero indicado en la etiqueta NFC no está registrado en la app.',
      };
    }

    if (user?.role === 'barber') {
      const candidates = this.appointments().filter(
        (apt) => apt.barberId === barber.id && apt.status !== 'completed'
      );
      const target =
        (pass.appointmentId
          ? candidates.find((apt) => apt.id === pass.appointmentId)
          : undefined) ??
        candidates.find((apt) => apt.status === 'called' || apt.status === 'confirmed' || apt.status === 'pending') ??
        candidates[0];

      if (!target) {
        return {
          ok: false,
          outcome: 'no_waiting_appointment',
          message: `Etiqueta de ${pass.chairCode} leída, pero no hay turnos en espera para asignar.`,
        };
      }

      if (target.status === 'in_service') {
        return {
          ok: true,
          outcome: 'already_in_service',
          appointmentId: target.id,
          message: `${target.clientName} ya está en atención en ${pass.chairCode}.`,
        };
      }

      this.confirmClientAtChair(target.id);
      return {
        ok: true,
        outcome: 'seated',
        appointmentId: target.id,
        message: `Check-in NFC aplicado: ${target.clientName} pasó a ${pass.chairCode}.`,
      };
    }

    const clientId = user?.id ?? 'client-walddys';
    const clientName = user?.name ?? 'Cliente Ponte Jevi';
    const clientAppointments = this.appointments().filter(
      (apt) => apt.clientId === clientId && apt.status !== 'completed'
    );
    const existing =
      (pass.appointmentId
        ? clientAppointments.find((apt) => apt.id === pass.appointmentId)
        : undefined) ?? clientAppointments.find((apt) => apt.barberId === barber.id);

    if (existing) {
      if (existing.status === 'in_service') {
        return {
          ok: true,
          outcome: 'already_in_service',
          appointmentId: existing.id,
          message: `Tu turno (${existing.serviceName}) ya estaba en atención en ${pass.chairCode}.`,
        };
      }
      this.confirmClientAtChair(existing.id);
      return {
        ok: true,
        outcome: 'seated',
        appointmentId: existing.id,
        message: `Check-in NFC confirmado: pasaste a ${pass.chairCode} con ${barber.name}.`,
      };
    }

    const service =
      barber.services.find((s) => s.active && (!pass.serviceName || s.name === pass.serviceName)) ??
      barber.services.find((s) => s.active) ??
      barber.services[0];

    if (!service) {
      return {
        ok: false,
        outcome: 'barber_not_found',
        message: 'El barbero no tiene servicios disponibles para crear el turno NFC.',
      };
    }

    const now = new Date();
    const created: AppointmentItem = {
      id: `apt-nfc-${Date.now()}`,
      clientId,
      clientName,
      clientPhone: user?.phone,
      barberId: barber.id,
      barberName: barber.name,
      shopName: barber.shopName,
      serviceId: service.id,
      serviceName: service.name,
      priceDop: service.priceDop,
      durationMinutes: service.durationMinutes,
      dateLabel: 'Hoy',
      timeLabel: now.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' }),
      status: 'in_service',
      chairCode: pass.chairCode || barber.chairLabel,
      notes: 'Check-in rápido por NFC',
      referenceImage: 'assets/brand/guia-degradado.svg',
      createdAt: now.toISOString(),
    };

    this.updateState((prev) => ({
      ...prev,
      appointments: [created, ...prev.appointments],
    }));

    return {
      ok: true,
      outcome: 'created_and_seated',
      appointmentId: created.id,
      message: `Turno express NFC creado y en silla (${pass.chairCode} · ${barber.name}).`,
    };
  }

  addBarberService(
    barberId: string,
    input: { name: string; category: string; durationMinutes: number; priceDop: number }
  ): ServiceItem | null {
    const trimmedName = input.name.trim();
    if (!trimmedName || input.priceDop <= 0 || input.durationMinutes <= 0) {
      return null;
    }
    const newService: ServiceItem = {
      id: `srv-${Date.now()}`,
      barberId,
      name: trimmedName,
      category: input.category.trim() || 'Corte',
      durationMinutes: Math.round(input.durationMinutes),
      priceDop: Math.round(input.priceDop),
      active: true,
    };

    this.updateState((prev) => ({
      ...prev,
      barbers: prev.barbers.map((barber) =>
        barber.id === barberId
          ? { ...barber, services: [newService, ...barber.services] }
          : barber
      ),
    }));

    return newService;
  }

  updateBarberService(
    barberId: string,
    serviceId: string,
    changes: { name: string; category: string; durationMinutes: number; priceDop: number }
  ): boolean {
    const trimmedName = changes.name.trim();
    if (!trimmedName || changes.durationMinutes <= 0 || changes.priceDop <= 0) {
      return false;
    }

    const durationMinutes = Math.round(changes.durationMinutes);
    const priceDop = Math.round(changes.priceDop);
    const category = changes.category.trim() || 'Corte';

    this.updateState((prev) => ({
      ...prev,
      barbers: prev.barbers.map((barber) =>
        barber.id === barberId
          ? {
              ...barber,
              services: barber.services.map((srv) =>
                srv.id === serviceId
                  ? {
                      ...srv,
                      name: trimmedName,
                      category,
                      durationMinutes,
                      priceDop,
                    }
                  : srv
              ),
            }
          : barber
      ),
      appointments: prev.appointments.map((apt) =>
        apt.serviceId === serviceId && apt.status !== 'completed'
          ? { ...apt, serviceName: trimmedName, durationMinutes, priceDop }
          : apt
      ),
    }));

    return true;
  }

  deleteBarberService(barberId: string, serviceId: string): ServiceItem | null {
    const barber = this.state().barbers.find((b) => b.id === barberId);
    const target = barber?.services.find((s) => s.id === serviceId) ?? null;
    if (!target) {
      return null;
    }
    this.updateState((prev) => ({
      ...prev,
      barbers: prev.barbers.map((item) =>
        item.id === barberId
          ? { ...item, services: item.services.filter((s) => s.id !== serviceId) }
          : item
      ),
    }));
    return target;
  }

  restoreBarberService(barberId: string, service: ServiceItem): void {
    this.updateState((prev) => ({
      ...prev,
      barbers: prev.barbers.map((item) =>
        item.id === barberId && !item.services.some((s) => s.id === service.id)
          ? { ...item, services: [service, ...item.services] }
          : item
      ),
    }));
  }

  toggleServiceActive(barberId: string, serviceId: string): void {
    this.updateState((prev) => ({
      ...prev,
      barbers: prev.barbers.map((barber) =>
        barber.id === barberId
          ? {
              ...barber,
              services: barber.services.map((srv) =>
                srv.id === serviceId ? { ...srv, active: !srv.active } : srv
              ),
            }
          : barber
      ),
    }));
  }

  resetSimulation(): void {
    this.clearPendingTimers();
    this.updateState((prev) => ({
      ...prev,
      appointments: createInitialAppointments(),
    }));
  }

  refreshFromStorage(): void {
    void this.retrySync();
  }

  private cancelTimerFor(id: string): void {
    const existing = this.callTimers.get(id);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.callTimers.delete(id);
    }
  }

  private clearPendingTimers(): void {
    for (const timer of this.callTimers.values()) {
      clearTimeout(timer);
    }
    this.callTimers.clear();
  }

  private updateState(updater: (prev: AppState) => AppState): void {
    const next = updater(this.state());
    this.state.set(next);
    this.persistState(next);
  }

  private loadInitialState(): AppState {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AppState>;
        if (Array.isArray(parsed.barbers) && Array.isArray(parsed.appointments)) {
          return {
            currentUser: parsed.currentUser ?? null,
            registeredAccounts: Array.isArray(parsed.registeredAccounts)
              ? parsed.registeredAccounts
              : createInitialAccounts(),
            barbers: parsed.barbers,
            appointments: parsed.appointments,
          };
        }
      }
    } catch (error) {
      console.warn('No se pudieron leer los datos de la versión anterior.', error);
    }

    const initial: AppState = {
      currentUser: null,
      registeredAccounts: createInitialAccounts(),
      barbers: createInitialBarbers(),
      appointments: createInitialAppointments(),
    };
    return initial;
  }

  private persistState(snapshot: AppState): void {
    this.pendingSave = this.offlineStorage.saveAppState(snapshot).then(
      () => true,
      (error) => {
        console.error('No se pudieron guardar los cambios locales.', error);
        return false;
      }
    );
  }

  async waitForSave(): Promise<boolean> {
    return this.pendingSave;
  }

  private async bootstrapOfflineStorage(): Promise<void> {
    try {
      await this.network.initialize();
      const saved = await this.offlineStorage.initialize(this.state());
      this.state.set(saved);
      this.isReady.set(true);
    } catch (error) {
      console.error('No se pudo abrir el almacenamiento local.', error);
    }
  }

  async retrySync(): Promise<void> {
    if (!this.isReady()) {
      await this.bootstrapOfflineStorage();
      return;
    }
    this.persistState(this.state());
    if (await this.waitForSave()) {
      await this.syncOfflineChanges();
    }
  }

  async syncOfflineChanges(): Promise<number> {
    if (!this.isReady()) {
      return 0;
    }
    return this.offlineStorage.syncQueue();
  }
}
