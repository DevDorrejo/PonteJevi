import { Injectable, NgZone, OnDestroy, computed, inject, signal } from '@angular/core';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { ConnectionStatus, ConnectionType, Network } from '@capacitor/network';

// Consulta la conexión y avisa cuando cambia.
@Injectable({ providedIn: 'root' })
export class NetworkService implements OnDestroy {
  private ngZone = inject(NgZone);

  private initialization?: Promise<void>;
  error = signal<string | null>(null);
  private networkListener?: PluginListenerHandle;
  private onWindowOnline = () =>
    this.ngZone.run(() =>
      this.applyStatus({ connected: true, connectionType: 'unknown' })
    );
  private onWindowOffline = () =>
    this.ngZone.run(() =>
      this.applyStatus({ connected: false, connectionType: 'none' })
    );

  // Estado reactivo observable desde componentes y servicios
  isOnline = signal<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  connectionType = signal<ConnectionType>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'none' : 'unknown'
  );
  lastChangedAt = signal<string>(new Date().toISOString());

  // Contador que sube cada vez que volvemos de estar sin conexión
  reconnectCount = signal<number>(0);

  statusLabel = computed(() => (this.isOnline() ? 'En línea' : 'Sin conexión'));

  connectionLabel = computed(() => {
    if (!this.isOnline()) {
      return 'Sin red';
    }
    switch (this.connectionType()) {
      case 'wifi':
        return 'WiFi';
      case 'cellular':
        return 'Datos móviles';
      case 'none':
        return 'Sin red';
      default:
        return 'Red activa';
    }
  });

  constructor() {
    void this.initialize();
  }

  // Consulta el estado inicial y escucha cambios nativos de red con Network.addListener
  initialize(): Promise<void> {
    this.initialization ??= this.startListening();
    return this.initialization;
  }

  private async startListening(): Promise<void> {
    if (!Capacitor.isNativePlatform() && typeof window !== 'undefined') {
      window.addEventListener('online', this.onWindowOnline);
      window.addEventListener('offline', this.onWindowOffline);
    }

    try {
      let changed = false;
      this.networkListener = await Network.addListener(
        'networkStatusChange',
        (status) => {
          changed = true;
          this.error.set(null);
          this.ngZone.run(() => this.applyStatus(status));
        }
      );
      const initialStatus = await Network.getStatus();
      this.error.set(null);
      if (!changed) {
        this.ngZone.run(() => this.applyStatus(initialStatus));
      }
    } catch (error) {
      console.warn('No se pudo consultar el estado de red.', error);
      this.ngZone.run(() => {
        const online = !Capacitor.isNativePlatform() && typeof navigator !== 'undefined' && navigator.onLine;
        this.error.set('No se pudo consultar la red. Reintenta la detección.');
        this.applyStatus({
          connected: online,
          connectionType: online ? 'unknown' : 'none',
        });
      });
    }
  }

  // Fuerza una lectura puntual del estado de red actual
  async refreshStatus(): Promise<ConnectionStatus> {
    try {
      if (!this.networkListener) {
        this.initialization = undefined;
        await this.initialize();
      }
      const current = await Network.getStatus();
      this.error.set(null);
      this.ngZone.run(() => this.applyStatus(current));
      return current;
    } catch (error) {
      console.warn('No se pudo actualizar el estado de red.', error);
      const online = !Capacitor.isNativePlatform() && typeof navigator !== 'undefined' && navigator.onLine;
      const fallback: ConnectionStatus = {
        connected: online,
        connectionType: online ? 'unknown' : 'none',
      };
      this.ngZone.run(() => this.applyStatus(fallback));
      return fallback;
    }
  }

  private applyStatus(status: ConnectionStatus): void {
    const wasOnline = this.isOnline();
    this.isOnline.set(status.connected);
    this.connectionType.set(status.connectionType);
    this.lastChangedAt.set(new Date().toISOString());

    // Disparamos la señal de reconexión solo al pasar de desconectado a conectado
    if (!wasOnline && status.connected) {
      this.reconnectCount.update((count) => count + 1);
    }
  }

  ngOnDestroy(): void {
    void this.networkListener?.remove();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onWindowOnline);
      window.removeEventListener('offline', this.onWindowOffline);
    }
  }
}
