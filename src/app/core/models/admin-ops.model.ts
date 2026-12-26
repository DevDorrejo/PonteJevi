// Shared operational models & pure helpers for Admin Ops, Telemetry, Remote Config, Support & Audit.

import type { PlanTier, UserRole } from './barber.model';
import type {
  SubscriptionPaymentRecord,
  SubscriptionProvider,
  SubscriptionStatus,
} from './subscription.model';

export type AccountStatus = 'active' | 'suspended' | 'banned';
export type ErrorSeverity = 'warn' | 'error' | 'fatal';
export type ErrorSource =
  | 'angular'
  | 'window'
  | 'sync'
  | 'storage'
  | 'auth'
  | 'network'
  | 'subscription'
  | 'manual';
export type ClientPlatform = 'web' | 'android' | 'ios';
export type BannerTone = 'info' | 'warning' | 'success';
export type UpdateRequirement = 'none' | 'recommended' | 'required';

export type SupportTicketCategory =
  | 'bug'
  | 'sync'
  | 'account'
  | 'billing'
  | 'abuse'
  | 'other';

const SUPPORT_TICKET_OPTIONS: ReadonlyArray<{ value: SupportTicketCategory; label: string }> = [
  { value: 'bug', label: 'Fallo en la app' },
  { value: 'sync', label: 'Mis turnos no se actualizan' },
  { value: 'account', label: 'Cuenta o acceso' },
  { value: 'abuse', label: 'Contenido o comportamiento inapropiado' },
  { value: 'billing', label: 'Suscripción o comprobante de pago' },
  { value: 'other', label: 'Otro' },
];

export function supportTicketOptions(role: UserRole) {
  return role === 'client'
    ? SUPPORT_TICKET_OPTIONS.filter((option) => option.value !== 'billing')
    : SUPPORT_TICKET_OPTIONS;
}

export type SupportTicketStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type SupportTicketPriority = 'low' | 'normal' | 'high' | 'urgent';

export type MarketingLeadStatus =
  | 'new'
  | 'contacted'
  | 'demo_scheduled'
  | 'active_founder'
  | 'waitlist'
  | 'dismissed';

export type StorageBucketId =
  | 'shop-images'
  | 'cut-images'
  | 'reference-images'
  | 'payment-receipts'
  | 'subscription-receipts';

export const ALL_STORAGE_BUCKETS: StorageBucketId[] = [
  'shop-images',
  'cut-images',
  'reference-images',
  'payment-receipts',
  'subscription-receipts',
];

export const PRIVATE_STORAGE_BUCKETS = new Set<StorageBucketId>([
  'reference-images',
  'payment-receipts',
  'subscription-receipts',
]);

export const APP_VERSION_NAME = '1.0.0';
export const ANDROID_BUILD_VERSION_CODE = 1;

export interface AppRemoteConfig {
  id: number;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  minAndroidVersionCode: number;
  recommendedAndroidVersionCode: number;
  androidUpdateUrl: string;
  globalBannerEnabled: boolean;
  globalBannerText: string;
  globalBannerTone: BannerTone;
  featureFlags: Record<string, boolean>;
  updatedAt?: string | null;
}

export const DEFAULT_APP_REMOTE_CONFIG: AppRemoteConfig = {
  id: 1,
  maintenanceMode: false,
  maintenanceMessage: 'Estamos realizando mejoras en Ponte Jevi. Volvemos pronto.',
  minAndroidVersionCode: 1,
  recommendedAndroidVersionCode: 1,
  androidUpdateUrl: 'https://pontejevi.com',
  globalBannerEnabled: false,
  globalBannerText: '',
  globalBannerTone: 'info',
  featureFlags: {},
  updatedAt: null,
};

export interface ErrorLogEntry {
  id: string;
  userId: string | null;
  fingerprint: string;
  severity: ErrorSeverity;
  source: ErrorSource;
  message: string;
  stack: string | null;
  route: string | null;
  platform: ClientPlatform;
  appVersion: string;
  context: Record<string, unknown>;
  resolvedAt: string | null;
  resolvedBy: string | null;
  createdAt: string;
}

export interface ErrorFingerprintGroup {
  fingerprint: string;
  severity: ErrorSeverity;
  source: ErrorSource;
  message: string;
  count: number;
  affectedUsers: number;
  latestAt: string;
  unresolvedCount: number;
  sample: ErrorLogEntry;
}

export interface DiagnosticSnapshot {
  appVersion: string;
  androidVersionCode: number;
  platform: ClientPlatform;
  online: boolean;
  currentRoute: string;
  userId: string | null;
  role: UserRole | null;
  planTier: PlanTier | null;
  subscriptionStatus: SubscriptionStatus | null;
  isPaywallLocked: boolean;
  offlinePendingCount: number;
  offlinePendingSummaries: string[];
  lastCloudSyncAt: string | null;
  lastSyncError: string | null;
  storageError: string | null;
  recentErrorFingerprints: string[];
  capturedAt: string;
}

export interface SupportTicket {
  id: string;
  ticketCode: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  userPhone?: string | null;
  userRole?: string;
  category: SupportTicketCategory;
  subject: string;
  description: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  diagnostics: Partial<DiagnosticSnapshot>;
  adminNotes: string;
  publicReply: string;
  repliedAt: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUserSummary {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
  planTier: PlanTier;
  accountStatus: AccountStatus;
  statusReason: string | null;
  suspendedAt: string | null;
  lastSeenAt: string | null;
  lastAppVersion: string | null;
  lastPlatform: ClientPlatform | null;
  createdAt: string;
  subscriptionStatus: SubscriptionStatus | null;
  subscriptionProvider: SubscriptionProvider | null;
  subscriptionPeriodEnd: string | null;
  lockedDiscountPct: number;
}

export interface AdminUserInspection {
  auth: {
    id: string;
    email: string | null;
    emailConfirmedAt: string | null;
    lastSignInAt: string | null;
    createdAt: string | null;
    bannedUntil: string | null;
    providers: string[];
    isSuperAdmin: boolean;
  } | null;
  profile: Record<string, unknown> | null;
  subscription: Record<string, unknown> | null;
  subscriptionPayments: Array<Record<string, unknown>>;
  subscriptionEvents: Array<Record<string, unknown>>;
  shops: Array<Record<string, unknown>>;
  barbers: Array<Record<string, unknown>>;
  servicesCount: number;
  shopClientsCount: number;
  appointments: Array<Record<string, unknown>>;
  errors: ErrorLogEntry[];
  tickets: SupportTicket[];
  storageSummary: Array<{ bucket: StorageBucketId; count: number }>;
}

export interface StorageModerationObject {
  bucket: StorageBucketId;
  path: string;
  name: string;
  ownerId: string | null;
  size: number;
  mimeType: string;
  createdAt: string | null;
}

export interface MarketingLead {
  id: string;
  fullName: string;
  role: 'barber' | 'barbershop' | 'client';
  shopName: string | null;
  city: string;
  chairsCount: number | null;
  whatsapp: string | null;
  email: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  referralCode: string | null;
  status: MarketingLeadStatus;
  adminNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAuditLogEntry {
  id: string;
  actorId: string | null;
  actorEmail: string;
  actorRole: 'super_admin' | 'support' | 'system';
  action: string;
  targetType: string;
  targetId: string | null;
  targetUserId: string | null;
  reason: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminOverviewStats {
  totalUsers: number;
  usersByRole: { client: number; barber: number; shop_owner: number };
  suspendedUsers: number;
  subscriptionsByStatus: {
    trialing: number;
    active: number;
    grace_period: number;
    expired: number;
    canceled: number;
  };
  pendingPaymentsCount: number;
  expiringWithin7Days: number;
  errorsLast24h: number;
  unresolvedErrorsCount: number;
  openTicketsCount: number;
  newLeadsCount: number;
  maintenanceMode: boolean;
  recentAuditLogs: AdminAuditLogEntry[];
}

export type AdminPaymentReceipt = SubscriptionPaymentRecord;

// ---------------------------------------------------------------------------
// Pure operational helpers (unit-tested in tests/admin-ops.test.mjs)
// ---------------------------------------------------------------------------

export function compareAndroidVersion(
  currentVersionCode: number,
  minVersionCode: number,
  recommendedVersionCode: number
): UpdateRequirement {
  const cur = Number.isFinite(currentVersionCode) ? Math.floor(currentVersionCode) : 1;
  const min = Number.isFinite(minVersionCode) ? Math.floor(minVersionCode) : 1;
  const rec = Number.isFinite(recommendedVersionCode) ? Math.floor(recommendedVersionCode) : min;

  if (cur < min) return 'required';
  if (cur < Math.max(min, rec)) return 'recommended';
  return 'none';
}

export function scrubSensitiveText(input: string, maxLength = 1000): string {
  if (!input) return '';
  let text = String(input);
  // JWT tokens
  text = text.replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_JWT]');
  // Bearer tokens & query secrets
  text = text.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED_TOKEN]');
  text = text.replace(/([?&](?:access_token|refresh_token|apikey|token|code)=)[^&\s]+/gi, '$1[REDACTED]');
  // Emails
  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]');
  // Phone numbers (10-15 digits, not embedded inside hex/UUID strings)
  text = text.replace(/(?<![0-9a-fA-F-])(?:\+?\d[\d\s().-]{8,16}\d)(?![0-9a-fA-F-])/g, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.length >= 10 && digits.length <= 15 ? '[REDACTED_PHONE]' : match;
  });
  return text.trim().slice(0, maxLength);
}

export function buildErrorFingerprint(source: ErrorSource, message: string, route?: string | null): string {
  const preNormalized = String(message ?? '').replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    ':uuid'
  );
  const cleaned = scrubSensitiveText(preNormalized, 240)
    .toLowerCase()
    .replace(/\b\d+\b/g, ':n')
    .replace(/\s+/g, ' ')
    .trim();
  const normRoute = (route ?? '').split('?')[0].replace(/\/[0-9a-f-]{16,}/gi, '/:id').trim();
  const base = `${source}|${normRoute || '/'}|${cleaned || 'unknown'}`;
  // Fast deterministic 32-bit FNV-1a hash suffix for compact grouping
  let hash = 0x811c9dc5;
  for (let i = 0; i < base.length; i += 1) {
    hash ^= base.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `${source}:${hex}:${cleaned.slice(0, 64)}`.slice(0, 150);
}

export function sanitizeDiagnosticContext(
  context: Record<string, unknown> | undefined | null
): Record<string, unknown> {
  if (!context || typeof context !== 'object') return {};
  const blockedKeyRe = /(password|token|secret|authorization|cookie|jwt|apikey|key)/i;
  const out: Record<string, unknown> = {};
  let keysAdded = 0;

  for (const [k, v] of Object.entries(context)) {
    if (keysAdded >= 20) break;
    if (blockedKeyRe.test(k)) {
      out[k] = '[REDACTED]';
      keysAdded += 1;
      continue;
    }
    if (typeof v === 'string') {
      out[k] = scrubSensitiveText(v, 300);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    } else if (Array.isArray(v)) {
      out[k] = v.slice(0, 10).map((item) =>
        typeof item === 'string' ? scrubSensitiveText(item, 120) : item
      );
    } else if (v && typeof v === 'object') {
      out[k] = scrubSensitiveText(JSON.stringify(v), 300);
    }
    keysAdded += 1;
  }
  return out;
}

export function generateSupportTicketCode(now = new Date(), randomSeed?: number): string {
  const year = now.getUTCFullYear();
  const n =
    typeof randomSeed === 'number'
      ? Math.abs(Math.floor(randomSeed)) % 10000
      : Math.floor(1000 + Math.random() * 9000);
  return `PJ-${year}-${String(n).padStart(4, '0')}`;
}

export function groupErrorsByFingerprint(entries: ErrorLogEntry[]): ErrorFingerprintGroup[] {
  const map = new Map<
    string,
    {
      sample: ErrorLogEntry;
      count: number;
      unresolvedCount: number;
      users: Set<string>;
      latestAt: string;
    }
  >();

  for (const entry of entries) {
    const existing = map.get(entry.fingerprint);
    if (!existing) {
      const users = new Set<string>();
      if (entry.userId) users.add(entry.userId);
      map.set(entry.fingerprint, {
        sample: entry,
        count: 1,
        unresolvedCount: entry.resolvedAt ? 0 : 1,
        users,
        latestAt: entry.createdAt,
      });
    } else {
      existing.count += 1;
      if (!entry.resolvedAt) existing.unresolvedCount += 1;
      if (entry.userId) existing.users.add(entry.userId);
      if (entry.createdAt > existing.latestAt) {
        existing.latestAt = entry.createdAt;
        existing.sample = entry;
      }
    }
  }

  return Array.from(map.entries())
    .map(([fingerprint, g]) => ({
      fingerprint,
      severity: g.sample.severity,
      source: g.sample.source,
      message: g.sample.message,
      count: g.count,
      affectedUsers: g.users.size,
      latestAt: g.latestAt,
      unresolvedCount: g.unresolvedCount,
      sample: g.sample,
    }))
    .sort((a, b) => b.latestAt.localeCompare(a.latestAt));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}
