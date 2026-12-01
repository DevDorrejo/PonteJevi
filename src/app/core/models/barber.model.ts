// Tipos base para manejar cuentas reales, barberos, servicios y turnos de la app

export type UserRole = 'client' | 'barber';
export type AuthProvider = 'password' | 'google' | 'demo';
export type BarberKind = 'barbershop' | 'independent';
export type SyncState = 'synced' | 'pending';
export type AppointmentStatus =
  | 'confirmed'
  | 'pending'
  | 'called'
  | 'in_service'
  | 'completed';

export interface OfflineQueueItem {
  id: string;
  entityType: 'appointment' | 'service' | 'profile';
  action: 'create' | 'update' | 'delete';
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  provider: AuthProvider;
  barberId?: string;
  avatarInitials: string;
  phone?: string;
  preferredCutNote?: string;
  password?: string;
}

export interface ServiceItem {
  id: string;
  barberId: string;
  name: string;
  category: string;
  durationMinutes: number;
  priceDop: number;
  active: boolean;
  syncStatus?: SyncState;
}

export interface BarberProfile {
  id: string;
  name: string;
  shopName: string;
  specialty: string;
  kind: BarberKind;
  district: string;
  rating: number;
  reviewCount: number;
  chairLabel: string;
  initials: string;
  isAvailable: boolean;
  workingHours: string;
  services: ServiceItem[];
}

export interface AppointmentItem {
  id: string;
  clientId: string;
  clientName: string;
  clientPhone?: string;
  barberId: string;
  barberName: string;
  shopName: string;
  serviceId: string;
  serviceName: string;
  priceDop: number;
  durationMinutes: number;
  dateLabel: string;
  timeLabel: string;
  status: AppointmentStatus;
  chairCode: string;
  notes?: string;
  referenceImage?: string;
  createdAt: string;
  calledAt?: string;
  syncStatus?: SyncState;
}

export interface DaySlot {
  id: string;
  label: string;
  dayShort: string;
  timeSlots: string[];
}
