import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { environment } from '../../../environments/environment';
import { AppConfigService } from './app-config.service';
import { BarbershopStoreService } from './barbershop-store.service';
import { isUuid } from './cloud-sync.service';
import { NativeNotificationService } from './native-notification.service';
import { NetworkService } from './network.service';
import { SupabaseService } from './supabase.service';

interface Preferences {
  chat: boolean;
  bookings: boolean;
}

const MobilePush = registerPlugin<{
  prepare(options: { userId: string; endpoint: string }): Promise<{
    installationId?: string; credential?: string; token?: string;
  }>;
  deactivate(): Promise<void>;
}>('MobilePush');
const DeviceSettings = registerPlugin<{ openAppSettings(): Promise<void> }>('DeviceSettings');
const REGISTRATION_KEY = 'pj-push-registration';
const REGISTRATION_MAX_AGE_MS = 86_400_000;

@Injectable({ providedIn: 'root' })
export class MobilePushService {
  private store = inject(BarbershopStoreService);
  private supabase = inject(SupabaseService);
  private config = inject(AppConfigService);
  private native = inject(NativeNotificationService);
  private network = inject(NetworkService);
  private currentUserId: string | undefined;
  private lastRegistration = this.readRegistration();
  private work: Promise<unknown> = Promise.resolve();
  private readonly android = Capacitor.getPlatform() === 'android';
  readonly foreground = signal(true);
  readonly available = computed(() => this.android && this.supabase.isCloudReady()
    && this.config.isFeatureEnabled('mobile_push', false));
  readonly registered = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly preferences = signal<Preferences>({ chat: true, bookings: true });

  constructor() {
    effect(() => {
      const id = this.store.currentUser()?.id;
      const ready = this.store.isReady();
      const available = this.available();
      const foreground = this.foreground();
      const online = this.network.isOnline();
      if (!ready || !this.android) return;
      untracked(() => {
        if (id !== this.currentUserId) {
          if (this.currentUserId || !id) {
            this.saveRegistration(undefined);
            void this.enqueue(() => MobilePush.deactivate());
          }
          this.currentUserId = id;
          this.preferences.set(id ? this.readPreferences(id) : { chat: true, bookings: true });
          this.registered.set(false);
        }
        if (!isUuid(id)) return;
        if (!available) {
          this.registered.set(false);
          return;
        }
        if (foreground && online) void this.enqueue(() => this.refresh(id));
      });
    });
  }

  async requestInContext(): Promise<void> {
    const id = this.store.currentUser()?.id;
    if (!this.available() || !isUuid(id) || localStorage.getItem(`pj-push-asked:${id}`)) return;
    localStorage.setItem(`pj-push-asked:${id}`, '1');
    await this.enable();
  }

  async enable(): Promise<void> {
    const id = this.store.currentUser()?.id;
    if (!isUuid(id) || !this.available()) return;
    await this.enqueue(async () => {
      this.error.set('');
      if (!await this.native.permissionStatus() && !await this.native.ensurePermission()) {
        this.error.set('Activa las notificaciones de Ponte Jevi en los ajustes de Android.');
        return;
      }
      await this.refresh(id, true);
    });
  }

  async openAndroidSettings(): Promise<void> {
    await DeviceSettings.openAppSettings().catch(() => {});
  }

  async toggle(kind: keyof Preferences): Promise<void> {
    const id = this.store.currentUser()?.id;
    if (!isUuid(id)) return;
    await this.enqueue(async () => {
      const previous = this.preferences();
      const next = { ...previous, [kind]: !previous[kind] };
      this.preferences.set(next);
      if (await this.refresh(id)) {
        localStorage.setItem(`pj-push-preferences:${id}`, JSON.stringify(next));
      } else {
        this.preferences.set(previous);
      }
    });
  }

  private enqueue(operation: () => Promise<unknown>): Promise<void> {
    const run = async () => {
      this.busy.set(true);
      try { await operation(); }
      catch { this.error.set('No se pudo actualizar las notificaciones. Intenta de nuevo.'); }
      finally { this.busy.set(false); }
    };
    const pending = this.work.then(run, run);
    this.work = pending;
    return pending;
  }

  private async refresh(id: string, force = false): Promise<boolean> {
    if (this.store.currentUser()?.id !== id || !this.available() || !this.network.isOnline()) return false;
    if (!await this.native.permissionStatus()) {
      if (this.registered() || this.lastRegistration) await MobilePush.deactivate();
      this.saveRegistration(undefined);
      this.registered.set(false);
      return false;
    }
    const endpoint = new URL('/functions/v1/mobile-notifications', environment.supabaseUrl).href;
    const { installationId, credential, token } = await MobilePush.prepare({ userId: id, endpoint });
    if (this.store.currentUser()?.id !== id || !installationId || !credential || !token) {
      this.error.set('Las notificaciones push no están disponibles en este dispositivo.');
      return false;
    }
    const client = this.supabase.client;
    if (!client) return false;
    const preferences = this.preferences();
    const inputs = JSON.stringify([endpoint, id, installationId, credential, token, preferences]);
    const digest = await globalThis.crypto?.subtle?.digest('SHA-256', new TextEncoder().encode(inputs)).catch(() => null);
    const key = digest ? Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('') : inputs;
    if (this.store.currentUser()?.id !== id) return false;
    const receipt = this.lastRegistration;
    const age = receipt ? Date.now() - receipt.at : Infinity;
    if (!force && receipt?.key === key && age >= 0 && age < REGISTRATION_MAX_AGE_MS) {
      this.registered.set(true);
      this.error.set('');
      return true;
    }
    const { error } = await client.functions.invoke('mobile-notifications', {
      body: { operation: 'register', installationId, credential, fcmToken: token, ...preferences },
    });
    if (this.store.currentUser()?.id !== id) return false;
    if (!error) this.saveRegistration({ key, at: Date.now() }, Boolean(digest));
    this.registered.set(!error);
    this.error.set(error ? 'No se pudo activar las notificaciones. Intenta de nuevo.' : '');
    return !error;
  }

  private readRegistration(): { key: string; at: number } | undefined {
    try {
      const receipt = JSON.parse(localStorage.getItem(REGISTRATION_KEY) ?? 'null');
      if (receipt && typeof receipt.key === 'string' && /^[\da-f]{64}$/.test(receipt.key)
        && Number.isFinite(receipt.at)) return { key: receipt.key, at: receipt.at };
    } catch {
      // A missing receipt just requires a fresh registration.
    }
    return undefined;
  }

  private saveRegistration(receipt: { key: string; at: number } | undefined, persist = true): void {
    this.lastRegistration = receipt;
    try {
      if (receipt && persist) localStorage.setItem(REGISTRATION_KEY, JSON.stringify(receipt));
      else localStorage.removeItem(REGISTRATION_KEY);
    } catch {
      // Registration remains usable in memory if storage is unavailable.
    }
  }

  private readPreferences(id: string): Preferences {
    try {
      const stored = JSON.parse(localStorage.getItem(`pj-push-preferences:${id}`) ?? '{}');
      return { chat: stored.chat !== false, bookings: stored.bookings !== false };
    } catch {
      return { chat: true, bookings: true };
    }
  }
}
