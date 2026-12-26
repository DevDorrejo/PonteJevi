import { Injectable, inject } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { AlertController } from '@ionic/angular/standalone';
import { GeoReading } from '../models/location.model';
import { GeolocationService } from './geolocation.service';

interface DeviceSettingsPluginBridge {
  openLocationSettings(): Promise<void>;
  openAppSettings(): Promise<void>;
}

const DeviceSettings = registerPlugin<DeviceSettingsPluginBridge>('DeviceSettings');

@Injectable({ providedIn: 'root' })
export class LocationPromptService {
  private geo = inject(GeolocationService);
  private alertCtrl = inject(AlertController);
  private activePrompt = false;

  async requestCurrentLocationWithPrompt(options?: {
    silentIfDenied?: boolean;
    highAccuracy?: boolean;
  }): Promise<GeoReading | null> {
    const highAccuracy = options?.highAccuracy ?? true;
    const reading = await this.geo.getCurrentLocation(highAccuracy);
    if (reading) {
      return reading;
    }

    if (this.activePrompt) {
      return null;
    }

    const code = this.geo.lastError()?.code;
    if (code === 'GPS_DISABLED') {
      return this.showGpsDisabledDialog(highAccuracy);
    }

    if (code === 'PERMISSION_DENIED' && !options?.silentIfDenied) {
      await this.showPermissionDeniedDialog();
    }

    return null;
  }

  private async showGpsDisabledDialog(highAccuracy: boolean): Promise<GeoReading | null> {
    this.activePrompt = true;
    try {
      let retryRequested = false;
      const alert = await this.alertCtrl.create({
        header: 'Ubicación desactivada',
        message:
          'Activa la ubicación de tu dispositivo para mostrar tu posición en el mapa y los barberos más cercanos.',
        buttons: [
          {
            text: 'Cancelar',
            role: 'cancel',
          },
          {
            text: 'Abrir ajustes',
            handler: () => {
              void this.openLocationSettings();
            },
          },
          {
            text: 'Reintentar',
            handler: () => {
              retryRequested = true;
            },
          },
        ],
      });
      await alert.present();
      await alert.onDidDismiss();

      if (retryRequested) {
        return await this.geo.getCurrentLocation(highAccuracy);
      }
      return null;
    } finally {
      this.activePrompt = false;
    }
  }

  private async showPermissionDeniedDialog(): Promise<void> {
    this.activePrompt = true;
    try {
      const alert = await this.alertCtrl.create({
        header: 'Permiso de ubicación necesario',
        message:
          'Activa el permiso de ubicación para Ponte Jevi en los ajustes de tu dispositivo.',
        buttons: [
          {
            text: 'Cancelar',
            role: 'cancel',
          },
          {
            text: 'Abrir ajustes',
            handler: () => {
              void this.openAppSettings();
            },
          },
        ],
      });
      await alert.present();
      await alert.onDidDismiss();
    } finally {
      this.activePrompt = false;
    }
  }

  private async openLocationSettings(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      return;
    }
    try {
      await DeviceSettings.openLocationSettings();
    } catch {
      // Ignore gracefully if device settings intent is unavailable.
    }
  }

  private async openAppSettings(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      return;
    }
    try {
      await DeviceSettings.openAppSettings();
    } catch {
      // Ignore gracefully if app settings intent is unavailable.
    }
  }
}
