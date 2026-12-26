// Remote operational configuration service (maintenance mode, Android version gate, global banner, feature flags).

import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import {
  ANDROID_BUILD_VERSION_CODE,
  AppRemoteConfig,
  BannerTone,
  DEFAULT_APP_REMOTE_CONFIG,
  UpdateRequirement,
  compareAndroidVersion,
} from '../models/admin-ops.model';
import { BarbershopStoreService } from './barbershop-store.service';
import { SupabaseService } from './supabase.service';

const CONFIG_CACHE_KEY = 'ponte_jevi_remote_config_v1';
const DISMISSED_BANNER_KEY = 'ponte_jevi_dismissed_banner_v1';

@Injectable({ providedIn: 'root' })
export class AppConfigService implements OnDestroy {
  private supabase = inject(SupabaseService);
  private store = inject(BarbershopStoreService);
  private channel: RealtimeChannel | null = null;
  private initialized = false;
  private foreground = true;

  config = signal<AppRemoteConfig>(this.readCachedConfig());
  currentAndroidVersionCode = signal<number>(ANDROID_BUILD_VERSION_CODE);
  dismissedBannerText = signal<string>(this.readDismissedBanner());
  recommendedUpdateDismissed = signal<boolean>(false);

  isMaintenanceBlocking = computed<boolean>(
    () => this.config().maintenanceMode && !this.store.isSuperAdmin()
  );

  isMaintenanceWarningForAdmin = computed<boolean>(
    () => this.config().maintenanceMode && this.store.isSuperAdmin()
  );

  updateRequirement = computed<UpdateRequirement>(() => {
    if (Capacitor.getPlatform() !== 'android') {
      return 'none';
    }
    const cfg = this.config();
    const req = compareAndroidVersion(
      this.currentAndroidVersionCode(),
      cfg.minAndroidVersionCode,
      cfg.recommendedAndroidVersionCode
    );
    if (req === 'recommended' && this.recommendedUpdateDismissed()) {
      return 'none';
    }
    return req;
  });

  visibleBanner = computed<{ text: string; tone: BannerTone } | null>(() => {
    const cfg = this.config();
    const text = cfg.globalBannerText.trim();
    if (!cfg.globalBannerEnabled || !text) return null;
    if (this.dismissedBannerText() === text) return null;
    return { text, tone: cfg.globalBannerTone };
  });

  isFeatureEnabled(key: string, defaultValue = true): boolean {
    const flags = this.config().featureFlags;
    if (key in flags) {
      return Boolean(flags[key]);
    }
    return defaultValue;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (Capacitor.getPlatform() === 'android') {
      try {
        const info = await App.getInfo();
        const code = Number(info.build);
        if (Number.isFinite(code) && code > 0) {
          this.currentAndroidVersionCode.set(Math.floor(code));
        }
      } catch {
        // Keep compile-time default
      }
    }

    await this.refresh();
    this.subscribeRealtime();
  }

  async refresh(): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) return;

    try {
      const { data, error } = await client
        .from('app_config')
        .select('*')
        .eq('id', 1)
        .maybeSingle();
      if (!error && data) {
        const mapped = this.mapRow(data as Record<string, unknown>);
        this.config.set(mapped);
        this.writeCachedConfig(mapped);
      }
    } catch {
      // Keep cached or default config offline
    }
  }

  dismissCurrentBanner(): void {
    const text = this.config().globalBannerText.trim();
    if (!text) return;
    this.dismissedBannerText.set(text);
    try {
      localStorage.setItem(DISMISSED_BANNER_KEY, text);
    } catch {
      // Ignore storage quota issues
    }
  }

  dismissRecommendedUpdate(): void {
    this.recommendedUpdateDismissed.set(true);
  }

  applyUpdatedConfig(raw: Record<string, unknown>): void {
    const mapped = this.mapRow(raw);
    this.config.set(mapped);
    this.writeCachedConfig(mapped);
  }

  setForeground(active: boolean): void {
    this.foreground = active;
    if (!active) this.ngOnDestroy();
    else if (this.initialized) {
      void this.refresh();
      this.subscribeRealtime();
    }
  }

  private subscribeRealtime(): void {
    const client = this.supabase.client;
    if (!client || this.channel || !this.foreground) return;

    this.channel = client
      .channel('pj-app-config')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_config', filter: 'id=eq.1' },
        (payload) => {
          const row = payload.new as Record<string, unknown> | undefined;
          if (row && Object.keys(row).length > 0) {
            this.applyUpdatedConfig(row);
          }
        }
      )
      .subscribe();
  }

  private mapRow(row: Record<string, unknown>): AppRemoteConfig {
    const tone = String(row['global_banner_tone'] ?? 'info');
    const rawFlags = row['feature_flags'];
    const featureFlags: Record<string, boolean> = {};
    if (rawFlags && typeof rawFlags === 'object' && !Array.isArray(rawFlags)) {
      for (const [k, v] of Object.entries(rawFlags as Record<string, unknown>)) {
        featureFlags[k] = Boolean(v);
      }
    }

    return {
      id: 1,
      maintenanceMode: Boolean(row['maintenance_mode']),
      maintenanceMessage:
        String(row['maintenance_message'] ?? '').trim() ||
        DEFAULT_APP_REMOTE_CONFIG.maintenanceMessage,
      minAndroidVersionCode: Math.max(1, Number(row['min_android_version_code'] ?? 1)),
      recommendedAndroidVersionCode: Math.max(
        1,
        Number(row['recommended_android_version_code'] ?? 1)
      ),
      androidUpdateUrl:
        String(row['android_update_url'] ?? '').trim() ||
        DEFAULT_APP_REMOTE_CONFIG.androidUpdateUrl,
      globalBannerEnabled: Boolean(row['global_banner_enabled']),
      globalBannerText: String(row['global_banner_text'] ?? ''),
      globalBannerTone:
        tone === 'warning' || tone === 'success' ? tone : 'info',
      featureFlags,
      updatedAt: row['updated_at'] ? String(row['updated_at']) : null,
    };
  }

  private readCachedConfig(): AppRemoteConfig {
    try {
      const raw = localStorage.getItem(CONFIG_CACHE_KEY);
      if (!raw) return DEFAULT_APP_REMOTE_CONFIG;
      return { ...DEFAULT_APP_REMOTE_CONFIG, ...(JSON.parse(raw) as Partial<AppRemoteConfig>) };
    } catch {
      return DEFAULT_APP_REMOTE_CONFIG;
    }
  }

  private writeCachedConfig(cfg: AppRemoteConfig): void {
    try {
      localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(cfg));
    } catch {
      // Ignore storage failures
    }
  }

  private readDismissedBanner(): string {
    try {
      return localStorage.getItem(DISMISSED_BANNER_KEY) ?? '';
    } catch {
      return '';
    }
  }

  ngOnDestroy(): void {
    if (this.channel && this.supabase.client) {
      void this.supabase.client.removeChannel(this.channel);
      this.channel = null;
    }
  }
}
