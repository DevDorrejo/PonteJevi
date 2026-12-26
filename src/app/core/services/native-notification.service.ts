import { Injectable } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

interface LocalNotifyPluginInterface {
  ensurePermission(): Promise<{ granted: boolean }>;
  permissionStatus(): Promise<{ granted: boolean }>;
  notify(options: { title: string; body: string; id?: number }): Promise<{ sent: boolean; reason?: string }>;
}

const LocalNotify = registerPlugin<LocalNotifyPluginInterface>('LocalNotify');

@Injectable({ providedIn: 'root' })
export class NativeNotificationService {
  private permissionAttempted = false;
  private granted = false;

  async permissionStatus(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    try {
      const result = await LocalNotify.permissionStatus();
      this.granted = Boolean(result.granted);
      return this.granted;
    } catch {
      return false;
    }
  }

  async ensurePermission(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
      return false;
    }
    if (this.granted) {
      return true;
    }
    if (this.permissionAttempted) {
      return false;
    }
    this.permissionAttempted = true;
    try {
      const res = await LocalNotify.ensurePermission();
      this.granted = Boolean(res?.granted);
      return this.granted;
    } catch {
      return false;
    }
  }

  async notify(title: string, body: string, id?: number): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
      return false;
    }
    try {
      if (!this.granted) {
        const ok = await this.ensurePermission();
        if (!ok) return false;
      }
      const res = await LocalNotify.notify({
        title,
        body,
        id: id ?? Math.floor(Date.now() % 2_000_000_000),
      });
      return Boolean(res?.sent);
    } catch {
      return false;
    }
  }
}
