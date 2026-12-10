import { Injectable, InjectionToken, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';
import {
  ConnectivityLogEntry,
  ShopSyncMessage,
  WifiDirectPeer,
  WifiDirectStatus,
  serializeShopMessage,
  utf8ByteLength,
} from '../models/connectivity.model';

export interface PonteJeviWifiDirectPlugin {
  getStatus(): Promise<WifiDirectStatus>;
  discoverPeers(): Promise<void>;
  startBarberGroup(): Promise<WifiDirectStatus>;
  connectToPeer(options: { deviceAddress: string }): Promise<void>;
  sendMessage(options: { payload: string }): Promise<{ sentCount: number }>;
  disconnect(): Promise<void>;
  addListener(
    eventName: 'wifiPeersUpdated',
    listenerFunc: (data: { peers: WifiDirectPeer[] }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'wifiStatusChanged',
    listenerFunc: (status: WifiDirectStatus) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'wifiMessageReceived',
    listenerFunc: (data: { payload: string }) => void
  ): Promise<PluginListenerHandle>;
}

export interface WifiDirectAdapter {
  getStatus(): Promise<WifiDirectStatus>;
  discoverPeers(): Promise<void>;
  startBarberGroup(): Promise<WifiDirectStatus>;
  connectToPeer(deviceAddress: string): Promise<void>;
  sendMessage(payload: string): Promise<{ sentCount: number }>;
  disconnect(): Promise<void>;
  onPeersUpdated(cb: (peers: WifiDirectPeer[]) => void): Promise<() => Promise<void>>;
  onStatusChanged(cb: (status: WifiDirectStatus) => void): Promise<() => Promise<void>>;
  onMessageReceived(cb: (payload: string) => void): Promise<() => Promise<void>>;
}

export const WIFI_DIRECT_ADAPTER_OVERRIDE = new InjectionToken<WifiDirectAdapter>(
  'WIFI_DIRECT_ADAPTER_OVERRIDE'
);

const PonteJeviWifiDirectNative = registerPlugin<PonteJeviWifiDirectPlugin>('PonteJeviWifiDirect');

@Injectable({ providedIn: 'root' })
export class WifiDirectService implements OnDestroy {
  private ngZone = inject(NgZone);
  private adapterOverride = inject(WIFI_DIRECT_ADAPTER_OVERRIDE, { optional: true });

  private listenerCleanups: Array<() => Promise<void>> = [];
  private listenersBound = false;
  private incomingHandler?: (payload: string) => void;

  isSupported = signal<boolean>(false);
  isEnabled = signal<boolean>(false);
  thisDeviceName = signal<string>('Este dispositivo');
  isDiscovering = signal<boolean>(false);
  peers = signal<WifiDirectPeer[]>([]);
  groupFormed = signal<boolean>(false);
  isGroupOwner = signal<boolean>(false);
  groupOwnerAddress = signal<string | null>(null);
  socketConnected = signal<boolean>(false);
  statusMessage = signal<string | null>(null);
  errorMessage = signal<string | null>(null);
  logs = signal<ConnectivityLogEntry[]>([]);

  setIncomingMessageHandler(handler: (payload: string) => void): void {
    this.incomingHandler = handler;
  }

  async refreshStatus(): Promise<WifiDirectStatus> {
    await this.ensureListenersBound();

    try {
      let status: WifiDirectStatus;
      if (this.adapterOverride) {
        status = await this.adapterOverride.getStatus();
      } else if (Capacitor.isNativePlatform()) {
        status = await PonteJeviWifiDirectNative.getStatus();
      } else {
        status = {
          supported: false,
          enabled: false,
          thisDeviceName: 'Navegador web',
          groupFormed: false,
          isGroupOwner: false,
          groupOwnerAddress: null,
          socketConnected: false,
        };
      }
      this.applyStatus(status);
      return status;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(detail);
      return {
        supported: false,
        enabled: false,
        thisDeviceName: 'Sin acceso',
        groupFormed: false,
        isGroupOwner: false,
        groupOwnerAddress: null,
        socketConnected: false,
      };
    }
  }

  async discoverPeers(): Promise<void> {
    this.errorMessage.set(null);
    await this.ensureListenersBound();
    this.isDiscovering.set(true);
    this.statusMessage.set('Buscando dispositivos cercanos por Wi-Fi Direct...');

    try {
      if (this.adapterOverride) {
        await this.adapterOverride.discoverPeers();
      } else if (Capacitor.isNativePlatform()) {
        await PonteJeviWifiDirectNative.discoverPeers();
      } else {
        throw new Error('Wi-Fi Direct solo está disponible en dispositivos Android físicos.');
      }
      this.appendLog('system', 'Descubrimiento Wi-Fi Direct iniciado');
    } catch (error) {
      this.isDiscovering.set(false);
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(detail);
      this.appendLog('system', `Error en descubrimiento Wi-Fi Direct: ${detail}`);
    }
  }

  async startBarberGroup(): Promise<boolean> {
    this.errorMessage.set(null);
    await this.ensureListenersBound();

    try {
      let status: WifiDirectStatus;
      if (this.adapterOverride) {
        status = await this.adapterOverride.startBarberGroup();
      } else if (Capacitor.isNativePlatform()) {
        status = await PonteJeviWifiDirectNative.startBarberGroup();
      } else {
        throw new Error('La red Wi-Fi Direct de barbería requiere un equipo Android físico.');
      }
      this.applyStatus(status);
      this.statusMessage.set(
        `Red Wi-Fi Direct activa (${status.thisDeviceName}). Escuchando citas y fotos en puerto 8988.`
      );
      this.appendLog('system', `Grupo Wi-Fi Direct creado (${status.thisDeviceName})`);
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(detail);
      this.appendLog('system', `Error al crear grupo Wi-Fi Direct: ${detail}`);
      return false;
    }
  }

  async connectToPeer(deviceAddress: string): Promise<boolean> {
    this.errorMessage.set(null);
    await this.ensureListenersBound();

    try {
      if (this.adapterOverride) {
        await this.adapterOverride.connectToPeer(deviceAddress);
      } else if (Capacitor.isNativePlatform()) {
        await PonteJeviWifiDirectNative.connectToPeer({ deviceAddress });
      } else {
        throw new Error('Wi-Fi Direct requiere un equipo Android físico.');
      }
      this.statusMessage.set(`Conectando vía Wi-Fi Direct con ${deviceAddress}...`);
      this.appendLog('system', `Solicitud de enlace P2P enviada a ${deviceAddress}`);
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(detail);
      return false;
    }
  }

  async sendShopMessage(message: ShopSyncMessage): Promise<boolean> {
    const serialized = serializeShopMessage(message);
    return this.sendRawPayload(serialized, `Mensaje ${message.kind}`);
  }

  async sendRawPayload(payload: string, summary = 'Trama Wi-Fi Direct'): Promise<boolean> {
    this.errorMessage.set(null);
    const clean = payload.trim();
    if (!clean) {
      return false;
    }

    try {
      let sentCount = 0;
      if (this.adapterOverride) {
        const res = await this.adapterOverride.sendMessage(clean);
        sentCount = res.sentCount;
      } else if (Capacitor.isNativePlatform()) {
        const res = await PonteJeviWifiDirectNative.sendMessage({ payload: clean });
        sentCount = res.sentCount;
      } else {
        throw new Error('Wi-Fi Direct requiere un equipo Android físico.');
      }

      const bytes = utf8ByteLength(clean);
      this.statusMessage.set(`Enviado por Wi-Fi Direct (${bytes} bytes) a ${sentCount} par(es).`);
      this.appendLog('tx', summary, clean, bytes);
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(detail);
      this.appendLog('system', `Fallo envío Wi-Fi Direct: ${detail}`);
      return false;
    }
  }

  async disconnect(): Promise<void> {
    try {
      if (this.adapterOverride) {
        await this.adapterOverride.disconnect();
      } else if (Capacitor.isNativePlatform()) {
        await PonteJeviWifiDirectNative.disconnect();
      }
      this.groupFormed.set(false);
      this.isGroupOwner.set(false);
      this.groupOwnerAddress.set(null);
      this.socketConnected.set(false);
      this.isDiscovering.set(false);
      this.statusMessage.set('Enlace Wi-Fi Direct cerrado.');
      this.appendLog('system', 'Sesión Wi-Fi Direct cerrada');
    } catch {
      // Ignorar errores al cerrar sesión P2P inactiva
    }
  }

  private async ensureListenersBound(): Promise<void> {
    if (this.listenersBound) {
      return;
    }
    this.listenersBound = true;

    if (this.adapterOverride) {
      const u1 = await this.adapterOverride.onPeersUpdated((peers) => {
        this.ngZone.run(() => {
          this.peers.set(peers);
          this.isDiscovering.set(false);
        });
      });
      const u2 = await this.adapterOverride.onStatusChanged((status) => {
        this.ngZone.run(() => this.applyStatus(status));
      });
      const u3 = await this.adapterOverride.onMessageReceived((payload) => {
        this.ngZone.run(() => this.handleIncoming(payload));
      });
      this.listenerCleanups.push(u1, u2, u3);
      return;
    }

    if (Capacitor.isNativePlatform()) {
      const h1 = await PonteJeviWifiDirectNative.addListener('wifiPeersUpdated', (data) => {
        this.ngZone.run(() => {
          this.peers.set(data.peers ?? []);
          this.isDiscovering.set(false);
        });
      });
      const h2 = await PonteJeviWifiDirectNative.addListener('wifiStatusChanged', (status) => {
        this.ngZone.run(() => this.applyStatus(status));
      });
      const h3 = await PonteJeviWifiDirectNative.addListener('wifiMessageReceived', (data) => {
        this.ngZone.run(() => this.handleIncoming(data.payload));
      });
      this.listenerCleanups.push(
        () => h1.remove(),
        () => h2.remove(),
        () => h3.remove()
      );
    }
  }

  private handleIncoming(payload: string): void {
    const bytes = utf8ByteLength(payload);
    this.appendLog('rx', 'Recibido por Wi-Fi Direct', payload, bytes);
    this.statusMessage.set(`Datos recibidos por Wi-Fi Direct (${bytes} bytes).`);
    this.incomingHandler?.(payload);
  }

  private applyStatus(status: WifiDirectStatus): void {
    this.isSupported.set(status.supported);
    this.isEnabled.set(status.enabled);
    this.thisDeviceName.set(status.thisDeviceName || 'Este dispositivo');
    this.groupFormed.set(status.groupFormed);
    this.isGroupOwner.set(status.isGroupOwner);
    this.groupOwnerAddress.set(status.groupOwnerAddress);
    this.socketConnected.set(status.socketConnected);
  }

  private appendLog(
    direction: ConnectivityLogEntry['direction'],
    summary: string,
    payload?: string,
    byteLength?: number
  ): void {
    const entry: ConnectivityLogEntry = {
      id: `p2p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      transport: 'wifi_direct',
      direction,
      summary,
      payload,
      byteLength,
      timestamp: new Date().toLocaleTimeString('es-DO', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };
    this.logs.update((prev) => [entry, ...prev].slice(0, 40));
  }

  ngOnDestroy(): void {
    for (const remove of this.listenerCleanups) {
      void remove();
    }
    this.listenerCleanups = [];
  }
}
