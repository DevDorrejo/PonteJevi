import { Injectable, NgZone, OnDestroy, computed, inject, signal } from '@angular/core';
import { PluginListenerHandle } from '@capacitor/core';
import { ConnectionStatus, ConnectionType, Network } from '@capacitor/network';

// Servicio reactivo para detectar la conectividad en tiempo real usando @capacitor/network
@Injectable({ providedIn: 'root' })
export class NetworkService implements OnDestroy {
  private ngZone = inject(NgZone);

  private initialized = false;
  private networkListener?: PluginListenerHandle;
  private onWindowOnline = () =>
    this.ngZone.run(() =>
      this.applyStatus({ connected: true, connectionType: 'wifi' })
    );
  private onWindowOffline = () =>
    this.ngZone.run(() =>
      this.applyStatus({ connected: false, connectionType: 'none' })
    );

  // Estado reactivo observable desde componentes y servicios
  isOnline = signal<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  connectionType = signal<ConnectionType>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'none' : 'wifi'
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
  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }
    this.initialized = true;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onWindowOnline);
      window.addEventListener('offline', this.onWindowOffline);
    }

    try {
      const initialStatus = await Network.getStatus();
      this.ngZone.run(() => this.applyStatus(initialStatus));

      this.networkListener = await Network.addListener(
        'networkStatusChange',
        (status) => {
          this.ngZone.run(() => this.applyStatus(status));
        }
      );
    } catch {
      // Si el entorno no tiene puente nativo disponible, mantenemos el estado web del navegador
      this.ngZone.run(() => {
        const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
        this.applyStatus({
          connected: online,
          connectionType: online ? 'wifi' : 'none',
        });
      });
    }
  }

  // Fuerza una lectura puntual del estado de red actual
  async refreshStatus(): Promise<ConnectionStatus> {
    try {
      const current = await Network.getStatus();
      this.ngZone.run(() => this.applyStatus(current));
      return current;
    } catch {
      const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
      const fallback: ConnectionStatus = {
        connected: online,
        connectionType: online ? 'wifi' : 'none',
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
