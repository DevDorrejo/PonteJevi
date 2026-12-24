import { Injectable } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

interface DeviceSettingsShareBridge {
  shareText(options: { title?: string; text?: string; url?: string }): Promise<void>;
}

const DeviceSettingsShare = registerPlugin<DeviceSettingsShareBridge>('DeviceSettings');

@Injectable({ providedIn: 'root' })
export class NativeShareService {
  async share(payload: { title: string; text: string; url: string }): Promise<'shared' | 'copied'> {
    if (Capacitor.isNativePlatform()) {
      try {
        await DeviceSettingsShare.shareText(payload);
        return 'shared';
      } catch {
        // Fallback below if native chooser fails
      }
    }

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share(payload);
        return 'shared';
      } catch {
        // Fallback below if cancelled or unavailable
      }
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(payload.url);
    }
    return 'copied';
  }
}
