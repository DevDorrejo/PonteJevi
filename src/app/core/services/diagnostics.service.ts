// Captures a sanitized client diagnostic snapshot for support tickets and troubleshooting.

import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  ANDROID_BUILD_VERSION_CODE,
  APP_VERSION_NAME,
  ClientPlatform,
  DiagnosticSnapshot,
  scrubSensitiveText,
} from '../models/admin-ops.model';
import { BarbershopStoreService } from './barbershop-store.service';
import { CloudSyncService } from './cloud-sync.service';
import { NetworkService } from './network.service';
import { OfflineStorageService } from './offline-storage.service';
import { SubscriptionService } from './subscription.service';
import { TelemetryService } from './telemetry.service';

@Injectable({ providedIn: 'root' })
export class DiagnosticsService {
  private router = inject(Router);
  private store = inject(BarbershopStoreService);
  private subscription = inject(SubscriptionService);
  private offlineStorage = inject(OfflineStorageService);
  private cloudSync = inject(CloudSyncService);
  private network = inject(NetworkService);
  private telemetry = inject(TelemetryService);

  async captureSnapshot(): Promise<DiagnosticSnapshot> {
    let appVersion = APP_VERSION_NAME;
    let androidVersionCode = ANDROID_BUILD_VERSION_CODE;
    const rawPlatform = Capacitor.getPlatform();
    const platform: ClientPlatform =
      rawPlatform === 'android' || rawPlatform === 'ios' ? rawPlatform : 'web';

    if (Capacitor.isNativePlatform()) {
      try {
        const info = await App.getInfo();
        if (info.version) appVersion = info.version;
        const parsedBuild = Number(info.build);
        if (Number.isFinite(parsedBuild) && parsedBuild > 0) {
          androidVersionCode = Math.floor(parsedBuild);
        }
      } catch {
        // Fallback to compile-time constants
      }
    }

    const user = this.store.currentUser();
    const sub = this.subscription.subscription();
    const pending = this.offlineStorage.pendingQueue();

    return {
      appVersion,
      androidVersionCode,
      platform,
      online: this.network.isOnline(),
      currentRoute: this.router.url.split('?')[0] || '/',
      userId: user?.id ?? null,
      role: user?.role ?? null,
      planTier: user?.planTier ?? null,
      subscriptionStatus: sub?.status ?? null,
      isPaywallLocked: this.subscription.isPaywallLocked(),
      offlinePendingCount: pending.length,
      offlinePendingSummaries: pending.slice(0, 10).map((item) => item.summary),
      lastCloudSyncAt: this.cloudSync.lastCloudSyncAt(),
      lastSyncError: this.cloudSync.lastSyncError()
        ? scrubSensitiveText(this.cloudSync.lastSyncError()!, 240)
        : null,
      storageError: this.offlineStorage.storageError()
        ? scrubSensitiveText(this.offlineStorage.storageError()!, 240)
        : null,
      recentErrorFingerprints: this.telemetry.recentFingerprints(),
      capturedAt: new Date().toISOString(),
    };
  }
}
