import { Injectable, InjectionToken, NgZone, OnDestroy, computed, inject, signal } from '@angular/core';
import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';
import {
  BleClient,
  BleService,
  ScanResult,
  dataViewToNumbers,
  numbersToDataView,
} from '@capacitor-community/bluetooth-le';
import {
  BleHostCapabilities,
  BleScannedDevice,
  BleServiceInfo,
  ConnectivityLogEntry,
  ConnectivityTransportMode,
  HEART_RATE_SERVICE_UUID,
  NORDIC_UART_SERVICE_UUID,
  PONTE_JEVI_BLE_NOTIFY_CHAR_UUID,
  PONTE_JEVI_BLE_READ_CHAR_UUID,
  PONTE_JEVI_BLE_SERVICE_UUID,
  PONTE_JEVI_BLE_WRITE_CHAR_UUID,
  decodeUtf8Payload,
  encodeUtf8Payload,
} from '../models/connectivity.model';

export interface BleAdapter {
  initialize(): Promise<void>;
  requestLEScan(services: string[], onFound: (device: BleScannedDevice) => void): Promise<void>;
  stopLEScan(): Promise<void>;
  connect(deviceId: string, onDisconnect: (deviceId: string) => void): Promise<void>;
  getServices(deviceId: string): Promise<BleServiceInfo[]>;
  read?(deviceId: string, serviceUuid: string, charUuid: string): Promise<Uint8Array>;
  write(deviceId: string, serviceUuid: string, charUuid: string, bytes: Uint8Array): Promise<void>;
  startNotifications(
    deviceId: string,
    serviceUuid: string,
    charUuid: string,
    onData: (bytes: Uint8Array) => void
  ): Promise<void>;
  stopNotifications(deviceId: string, serviceUuid: string, charUuid: string): Promise<void>;
  disconnect(deviceId: string): Promise<void>;
}

export interface BleHostAdapter {
  getCapabilities(): Promise<BleHostCapabilities>;
  startBarberHost(catalogJson: string): Promise<{ hosting: boolean; serviceUuid: string }>;
  updateCatalog(catalogJson: string): Promise<void>;
  notifyClients(payload: string): Promise<{ notifiedCount: number }>;
  stopBarberHost(): Promise<void>;
  onClientCountChange(cb: (count: number) => void): Promise<() => Promise<void>>;
  onHostMessage(cb: (event: { deviceAddress: string; payload: string }) => void): Promise<() => Promise<void>>;
}

export const BLE_ADAPTER_OVERRIDE = new InjectionToken<BleAdapter>('BLE_ADAPTER_OVERRIDE');
export const BLE_HOST_ADAPTER_OVERRIDE = new InjectionToken<BleHostAdapter>('BLE_HOST_ADAPTER_OVERRIDE');

interface PonteJeviBleServerPlugin {
  getCapabilities(): Promise<BleHostCapabilities>;
  startBarberHost(options: { catalogJson: string }): Promise<{ hosting: boolean; serviceUuid: string }>;
  updateCatalog(options: { catalogJson: string }): Promise<void>;
  notifyClients(options: { payload: string }): Promise<{ notifiedCount: number }>;
  stopBarberHost(): Promise<void>;
  addListener(
    eventName: 'bleHostClientCount',
    listenerFunc: (data: { count: number; deviceAddress?: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'bleHostMessage',
    listenerFunc: (data: { deviceAddress: string; payload: string }) => void
  ): Promise<PluginListenerHandle>;
}

const PonteJeviBleServerNative = registerPlugin<PonteJeviBleServerPlugin>('PonteJeviBleServer');

interface WebBluetoothCharacteristicLike {
  uuid: string;
  properties: {
    read: boolean;
    write: boolean;
    writeWithoutResponse: boolean;
    notify: boolean;
  };
  readValue(): Promise<DataView>;
  writeValue(value: BufferSource): Promise<void>;
  startNotifications(): Promise<WebBluetoothCharacteristicLike>;
  stopNotifications(): Promise<WebBluetoothCharacteristicLike>;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  value?: DataView | null;
}

interface WebBluetoothServiceLike {
  uuid: string;
  getCharacteristics(): Promise<WebBluetoothCharacteristicLike[]>;
}

interface WebBluetoothGattServerLike {
  connected: boolean;
  connect(): Promise<WebBluetoothGattServerLike>;
  disconnect(): void;
  getPrimaryServices(): Promise<WebBluetoothServiceLike[]>;
}

interface WebBluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: WebBluetoothGattServerLike;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

interface WebBluetoothNavigatorLike {
  requestDevice(options: {
    acceptAllDevices?: boolean;
    filters?: Array<{ services: string[] }>;
    optionalServices?: string[];
  }): Promise<WebBluetoothDeviceLike>;
}

const KNOWN_OPTIONAL_SERVICES = [
  PONTE_JEVI_BLE_SERVICE_UUID,
  NORDIC_UART_SERVICE_UUID,
  HEART_RATE_SERVICE_UUID,
];

function mapBleServices(services: BleService[]): BleServiceInfo[] {
  return services.map((service) => ({
    uuid: service.uuid,
    characteristics: service.characteristics.map((char) => ({
      uuid: char.uuid,
      properties: {
        read: Boolean(char.properties.read),
        write: Boolean(char.properties.write),
        writeWithoutResponse: Boolean(char.properties.writeWithoutResponse),
        notify: Boolean(char.properties.notify),
      },
    })),
  }));
}

function getWebBluetooth(): WebBluetoothNavigatorLike | null {
  if (typeof navigator === 'undefined') {
    return null;
  }
  const nav = navigator as unknown as { bluetooth?: WebBluetoothNavigatorLike };
  return nav.bluetooth ?? null;
}

function includesPonteJeviService(uuids: string[]): boolean {
  return uuids.some((uuid) => uuid.toLowerCase() === PONTE_JEVI_BLE_SERVICE_UUID);
}

@Injectable({ providedIn: 'root' })
export class BluetoothService implements OnDestroy {
  private ngZone = inject(NgZone);
  private adapterOverride = inject(BLE_ADAPTER_OVERRIDE, { optional: true });
  private hostAdapterOverride = inject(BLE_HOST_ADAPTER_OVERRIDE, { optional: true });

  private scanStopTimer?: ReturnType<typeof setTimeout>;
  private scanCountdownTimer?: ReturnType<typeof setInterval>;

  private webDevices = new Map<string, WebBluetoothDeviceLike>();
  private webCharacteristics = new Map<string, WebBluetoothCharacteristicLike>();
  private webNotifyListeners = new Map<string, (event: Event) => void>();
  private webDisconnectHandlers = new Map<string, () => void>();

  private hostListenersCleanup: Array<() => Promise<void>> = [];
  private incomingHostMessageHandler?: (payload: string, deviceAddress: string) => void;
  private incomingClientMessageHandler?: (payload: string, deviceId: string) => void;

  isNativeAvailable = signal<boolean>(Capacitor.isNativePlatform());
  isWebBluetoothAvailable = signal<boolean>(getWebBluetooth() !== null);

  mode = computed<ConnectivityTransportMode>(() => {
    if (this.adapterOverride) {
      return 'native';
    }
    return this.isNativeAvailable() ? 'native' : 'web';
  });

  // Estado del modo Cliente BLE (escaneo y conexión GATT)
  isScanning = signal<boolean>(false);
  scanRemainingSeconds = signal<number>(0);
  selectedServiceFilter = signal<string>('');
  devices = signal<BleScannedDevice[]>([]);
  connectedDevice = signal<BleScannedDevice | null>(null);
  discoveredServices = signal<BleServiceInfo[]>([]);
  selectedServiceUuid = signal<string>(PONTE_JEVI_BLE_SERVICE_UUID);
  selectedCharUuid = signal<string>(PONTE_JEVI_BLE_WRITE_CHAR_UUID);
  isNotifying = signal<boolean>(false);

  // Estado del modo Barbero Host BLE (GATT Server + Advertising)
  hostCapabilities = signal<BleHostCapabilities>({
    supported: false,
    enabled: false,
    advertisingSupported: false,
  });
  isHosting = signal<boolean>(false);
  hostClientCount = signal<number>(0);

  statusMessage = signal<string | null>(null);
  errorMessage = signal<string | null>(null);
  logs = signal<ConnectivityLogEntry[]>([]);

  setIncomingHandlers(handlers: {
    onClientMessage?: (payload: string, deviceId: string) => void;
    onHostMessage?: (payload: string, deviceAddress: string) => void;
  }): void {
    this.incomingClientMessageHandler = handlers.onClientMessage;
    this.incomingHostMessageHandler = handlers.onHostMessage;
  }

  async refreshHostCapabilities(): Promise<BleHostCapabilities> {
    try {
      if (this.hostAdapterOverride) {
        const caps = await this.hostAdapterOverride.getCapabilities();
        this.hostCapabilities.set(caps);
        return caps;
      }
      if (Capacitor.isNativePlatform()) {
        const caps = await PonteJeviBleServerNative.getCapabilities();
        this.hostCapabilities.set(caps);
        return caps;
      }
    } catch {
      // Sin servidor GATT nativo en navegador web
    }
    const fallback: BleHostCapabilities = {
      supported: false,
      enabled: false,
      advertisingSupported: false,
    };
    this.hostCapabilities.set(fallback);
    return fallback;
  }

  async startBarberHost(catalogJson: string): Promise<boolean> {
    this.errorMessage.set(null);
    try {
      await this.cleanupHostListeners();

      if (this.hostAdapterOverride) {
        const unsubCount = await this.hostAdapterOverride.onClientCountChange((count) => {
          this.ngZone.run(() => this.hostClientCount.set(count));
        });
        const unsubMsg = await this.hostAdapterOverride.onHostMessage((ev) => {
          this.ngZone.run(() => this.handleHostIncoming(ev.payload, ev.deviceAddress));
        });
        this.hostListenersCleanup.push(unsubCount, unsubMsg);
        await this.hostAdapterOverride.startBarberHost(catalogJson);
      } else if (Capacitor.isNativePlatform()) {
        const countHandle = await PonteJeviBleServerNative.addListener('bleHostClientCount', (data) => {
          this.ngZone.run(() => this.hostClientCount.set(data.count));
        });
        const msgHandle = await PonteJeviBleServerNative.addListener('bleHostMessage', (data) => {
          this.ngZone.run(() => this.handleHostIncoming(data.payload, data.deviceAddress));
        });
        this.hostListenersCleanup.push(
          () => countHandle.remove(),
          () => msgHandle.remove()
        );
        await PonteJeviBleServerNative.startBarberHost({ catalogJson });
      } else {
        throw new Error(
          'El modo recepción BLE (servidor GATT) requiere ejecutar la app en un dispositivo Android físico.'
        );
      }

      this.isHosting.set(true);
      this.statusMessage.set('Recepción BLE activa: clientes cercanos pueden descubrir esta barbería.');
      this.appendLog('system', 'Recepción BLE iniciada (servicio GATT 0000ffe0)');
      return true;
    } catch (error) {
      await this.cleanupHostListeners();
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(detail);
      this.appendLog('system', `No se pudo iniciar recepción BLE: ${detail}`);
      return false;
    }
  }

  async updateHostCatalog(catalogJson: string): Promise<void> {
    if (!this.isHosting()) {
      return;
    }
    try {
      if (this.hostAdapterOverride) {
        await this.hostAdapterOverride.updateCatalog(catalogJson);
      } else if (Capacitor.isNativePlatform()) {
        await PonteJeviBleServerNative.updateCatalog({ catalogJson });
      }
    } catch {
      // Actualización no crítica del snapshot en caché GATT
    }
  }

  async broadcastToClients(payload: string): Promise<number> {
    if (!this.isHosting()) {
      return 0;
    }
    try {
      let notifiedCount = 0;
      if (this.hostAdapterOverride) {
        const res = await this.hostAdapterOverride.notifyClients(payload);
        notifiedCount = res.notifiedCount;
      } else if (Capacitor.isNativePlatform()) {
        const res = await PonteJeviBleServerNative.notifyClients({ payload });
        notifiedCount = res.notifiedCount;
      }
      this.appendLog(
        'tx',
        `Notificación BLE a ${notifiedCount} cliente(s)`,
        payload,
        encodeUtf8Payload(payload).byteLength
      );
      return notifiedCount;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.appendLog('system', `Error al notificar por BLE: ${detail}`);
      return 0;
    }
  }

  async stopBarberHost(): Promise<void> {
    try {
      if (this.hostAdapterOverride) {
        await this.hostAdapterOverride.stopBarberHost();
      } else if (Capacitor.isNativePlatform()) {
        await PonteJeviBleServerNative.stopBarberHost();
      }
    } catch {
      // Ignoramos cierre si ya estaba detenido
    } finally {
      await this.cleanupHostListeners();
      this.isHosting.set(false);
      this.hostClientCount.set(0);
      this.statusMessage.set('Recepción BLE detenida.');
      this.appendLog('system', 'Recepción BLE detenida');
    }
  }

  async startScan(serviceUuidFilter = this.selectedServiceFilter(), durationMs = 10000): Promise<void> {
    this.selectedServiceFilter.set(serviceUuidFilter);
    this.errorMessage.set(null);

    if (this.isScanning()) {
      await this.stopScan();
    }

    const activeMode = this.mode();
    this.devices.set([]);
    this.isScanning.set(true);
    this.scanRemainingSeconds.set(Math.max(1, Math.ceil(durationMs / 1000)));
    this.statusMessage.set(
      serviceUuidFilter
        ? `Escaneando BLE filtrado (${serviceUuidFilter.slice(0, 8)}...)`
        : 'Escaneando dispositivos Bluetooth LE reales...'
    );

    const services = serviceUuidFilter ? [serviceUuidFilter] : [];

    try {
      if (this.adapterOverride) {
        await this.adapterOverride.initialize();
        await this.adapterOverride.requestLEScan(services, (found) => {
          this.ngZone.run(() => this.upsertDevice(found));
        });
        this.scheduleAutoStop(durationMs);
        return;
      }

      if (activeMode === 'native') {
        await BleClient.initialize({ androidNeverForLocation: false });
        const enabled = await BleClient.isEnabled();
        if (!enabled) {
          await BleClient.requestEnable();
        }
        await BleClient.requestLEScan(
          services.length > 0 ? { services } : {},
          (result: ScanResult) => {
            const uuids = result.uuids ?? result.device.uuids ?? [];
            this.ngZone.run(() => {
              this.upsertDevice({
                deviceId: result.device.deviceId,
                name: result.localName || result.device.name || 'Dispositivo BLE sin nombre',
                rssi: result.rssi,
                serviceUuids: uuids,
                mode: 'native',
                isPonteJeviShop: includesPonteJeviService(uuids),
              });
            });
          }
        );
        this.scheduleAutoStop(durationMs);
        return;
      }

      const webBt = getWebBluetooth();
      if (!webBt) {
        this.isScanning.set(false);
        this.scanRemainingSeconds.set(0);
        this.errorMessage.set(
          'Web Bluetooth no está disponible en este navegador. Ejecuta la app en Android o en Chrome sobre HTTPS/localhost.'
        );
        return;
      }

      const selected = await webBt.requestDevice(
        services.length > 0
          ? { filters: [{ services }], optionalServices: KNOWN_OPTIONAL_SERVICES }
          : { acceptAllDevices: true, optionalServices: KNOWN_OPTIONAL_SERVICES }
      );

      this.webDevices.set(selected.id, selected);
      this.upsertDevice({
        deviceId: selected.id,
        name: selected.name || 'Dispositivo Web Bluetooth',
        serviceUuids: services,
        mode: 'web',
        isPonteJeviShop: includesPonteJeviService(services),
      });
      this.isScanning.set(false);
      this.scanRemainingSeconds.set(0);
      this.statusMessage.set(`Dispositivo seleccionado: ${selected.name || selected.id}`);
      this.appendLog('system', `Web Bluetooth seleccionó ${selected.name || selected.id}`);
    } catch (error) {
      this.clearScanTimers();
      this.isScanning.set(false);
      this.scanRemainingSeconds.set(0);
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(`Error al escanear BLE: ${detail}`);
      this.appendLog('system', `Fallo de escaneo BLE: ${detail}`);
    }
  }

  async stopScan(): Promise<void> {
    this.clearScanTimers();
    if (!this.isScanning()) {
      this.scanRemainingSeconds.set(0);
      return;
    }

    try {
      if (this.adapterOverride) {
        await this.adapterOverride.stopLEScan();
      } else if (this.mode() === 'native') {
        await BleClient.stopLEScan();
      }
    } catch {
      // Ignoramos cierre si el escaneo ya había terminado
    } finally {
      this.isScanning.set(false);
      this.scanRemainingSeconds.set(0);
      this.statusMessage.set(
        this.devices().length > 0
          ? `Escaneo finalizado: ${this.devices().length} dispositivo(s) cercano(s).`
          : 'Escaneo finalizado sin periféricos BLE anunciándose cerca.'
      );
    }
  }

  async connect(deviceId: string): Promise<void> {
    this.errorMessage.set(null);
    await this.stopScan();

    const target = this.devices().find((d) => d.deviceId === deviceId);
    if (!target) {
      this.errorMessage.set('El dispositivo seleccionado ya no está en la lista.');
      return;
    }

    if (this.connectedDevice() && this.connectedDevice()!.deviceId !== deviceId) {
      await this.disconnect();
    }

    const activeMode = this.mode();
    try {
      let services: BleServiceInfo[] = [];

      if (this.adapterOverride) {
        await this.adapterOverride.connect(deviceId, (id) => {
          this.ngZone.run(() => this.handleUnexpectedDisconnect(id));
        });
        services = await this.adapterOverride.getServices(deviceId);
      } else if (activeMode === 'native') {
        await BleClient.connect(deviceId, (id) => {
          this.ngZone.run(() => this.handleUnexpectedDisconnect(id));
        });
        const rawServices = await BleClient.getServices(deviceId);
        services = mapBleServices(rawServices);
      } else {
        const webDevice = this.webDevices.get(deviceId);
        if (!webDevice?.gatt) {
          throw new Error('Dispositivo Web Bluetooth sin servidor GATT.');
        }
        const existingDisconnect = this.webDisconnectHandlers.get(deviceId);
        if (existingDisconnect) {
          webDevice.removeEventListener('gattserverdisconnected', existingDisconnect);
        }
        const onWebDisconnect = () => {
          this.ngZone.run(() => this.handleUnexpectedDisconnect(deviceId));
        };
        this.webDisconnectHandlers.set(deviceId, onWebDisconnect);
        webDevice.addEventListener('gattserverdisconnected', onWebDisconnect);

        const server = await webDevice.gatt.connect();
        const primaryServices = await server.getPrimaryServices();
        for (const service of primaryServices) {
          const chars = await service.getCharacteristics();
          const charInfos = chars.map((char) => {
            this.webCharacteristics.set(`${deviceId}|${service.uuid.toLowerCase()}|${char.uuid.toLowerCase()}`, char);
            return {
              uuid: char.uuid,
              properties: {
                read: Boolean(char.properties.read),
                write: Boolean(char.properties.write),
                writeWithoutResponse: Boolean(char.properties.writeWithoutResponse),
                notify: Boolean(char.properties.notify),
              },
            };
          });
          services.push({ uuid: service.uuid, characteristics: charInfos });
        }
      }

      const isShop = services.some((s) => s.uuid.toLowerCase() === PONTE_JEVI_BLE_SERVICE_UUID);
      const updatedTarget: BleScannedDevice = { ...target, isPonteJeviShop: isShop || target.isPonteJeviShop };
      this.connectedDevice.set(updatedTarget);
      this.discoveredServices.set(services);
      this.pickDefaultCharacteristic(services);
      this.statusMessage.set(`Conectado a ${updatedTarget.name} (${services.length} servicio(s) GATT).`);
      this.appendLog('system', `Conectado a ${updatedTarget.name} (${updatedTarget.deviceId})`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(`No se pudo conectar a ${target.name}: ${detail}`);
      this.appendLog('system', `Error de conexión con ${target.name}: ${detail}`);
    }
  }

  async readCharacteristic(
    serviceUuid = PONTE_JEVI_BLE_SERVICE_UUID,
    charUuid = PONTE_JEVI_BLE_READ_CHAR_UUID
  ): Promise<string | null> {
    const device = this.connectedDevice();
    if (!device) {
      this.errorMessage.set('Conecta primero a una barbería o dispositivo BLE.');
      return null;
    }

    try {
      let bytes: Uint8Array;
      if (this.adapterOverride?.read) {
        bytes = await this.adapterOverride.read(device.deviceId, serviceUuid, charUuid);
      } else if (this.mode() === 'native') {
        const dv = await BleClient.read(device.deviceId, serviceUuid, charUuid);
        bytes = new Uint8Array(dataViewToNumbers(dv));
      } else {
        const char = this.webCharacteristics.get(
          `${device.deviceId}|${serviceUuid.toLowerCase()}|${charUuid.toLowerCase()}`
        );
        if (!char) {
          throw new Error('Característica GATT de lectura no disponible.');
        }
        const dv = await char.readValue();
        bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
      }

      const text = decodeUtf8Payload(bytes);
      this.appendLog('rx', `Lectura GATT desde ${device.name}`, text, bytes.byteLength);
      this.incomingClientMessageHandler?.(text, device.deviceId);
      return text;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(`Error al leer característica GATT: ${detail}`);
      return null;
    }
  }

  async sendPayload(textOrJson: string): Promise<boolean> {
    const device = this.connectedDevice();
    if (!device) {
      this.errorMessage.set('Conecta primero un dispositivo BLE antes de enviar datos.');
      return false;
    }

    const payload = textOrJson.trim();
    if (!payload) {
      this.errorMessage.set('Escribe un mensaje o selecciona el turno actual para enviar.');
      return false;
    }

    const serviceUuid = this.selectedServiceUuid();
    const charUuid = this.selectedCharUuid();
    const bytes = encodeUtf8Payload(payload);
    this.errorMessage.set(null);

    try {
      if (this.adapterOverride) {
        await this.adapterOverride.write(device.deviceId, serviceUuid, charUuid, bytes);
      } else if (this.mode() === 'native') {
        const dataView = numbersToDataView(Array.from(bytes));
        await BleClient.write(device.deviceId, serviceUuid, charUuid, dataView);
      } else {
        const char = this.webCharacteristics.get(
          `${device.deviceId}|${serviceUuid.toLowerCase()}|${charUuid.toLowerCase()}`
        );
        if (!char) {
          throw new Error('Característica GATT seleccionada no encontrada.');
        }
        await char.writeValue(bytes);
      }

      this.appendLog('tx', `Enviado a ${device.name}`, payload, bytes.byteLength);
      this.statusMessage.set(`Datos enviados (${bytes.byteLength} bytes) por GATT.`);
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(`Error al enviar datos BLE: ${detail}`);
      this.appendLog('system', `Fallo de envío BLE: ${detail}`);
      return false;
    }
  }

  async toggleNotifications(): Promise<void> {
    const device = this.connectedDevice();
    if (!device) {
      this.errorMessage.set('Conecta un dispositivo BLE para suscribirte a notificaciones.');
      return;
    }

    const serviceUuid = this.selectedServiceUuid();
    const notifyCharUuid = this.findNotifyCharacteristicUuid(serviceUuid) ?? this.selectedCharUuid();
    this.errorMessage.set(null);

    try {
      if (this.isNotifying()) {
        await this.stopActiveNotifications(device.deviceId, serviceUuid, notifyCharUuid);
        this.statusMessage.set('Notificaciones GATT detenidas.');
        this.appendLog('system', 'Suscripción GATT desactivada');
        return;
      }

      const handleBytes = (bytes: Uint8Array) => {
        const text = decodeUtf8Payload(bytes);
        this.appendLog('rx', `Notificación de ${device.name}`, text, bytes.byteLength);
        this.statusMessage.set(`Aviso recibido por BLE (${bytes.byteLength} bytes).`);
        this.incomingClientMessageHandler?.(text, device.deviceId);
      };

      if (this.adapterOverride) {
        await this.adapterOverride.startNotifications(device.deviceId, serviceUuid, notifyCharUuid, (bytes) => {
          this.ngZone.run(() => handleBytes(bytes));
        });
      } else if (this.mode() === 'native') {
        await BleClient.startNotifications(device.deviceId, serviceUuid, notifyCharUuid, (dataView) => {
          const bytes = new Uint8Array(dataViewToNumbers(dataView));
          this.ngZone.run(() => handleBytes(bytes));
        });
      } else {
        const key = `${device.deviceId}|${serviceUuid.toLowerCase()}|${notifyCharUuid.toLowerCase()}`;
        const char = this.webCharacteristics.get(key);
        if (!char) {
          throw new Error('Característica GATT de notificaciones no encontrada.');
        }
        const listener = () => {
          if (char.value) {
            const bytes = new Uint8Array(
              char.value.buffer,
              char.value.byteOffset,
              char.value.byteLength
            );
            this.ngZone.run(() => handleBytes(bytes));
          }
        };
        this.webNotifyListeners.set(key, listener);
        char.addEventListener('characteristicvaluechanged', listener);
        await char.startNotifications();
      }

      this.isNotifying.set(true);
      this.statusMessage.set('Notificaciones GATT activas para recibir llamados en vivo.');
      this.appendLog('system', `Suscrito a notificaciones (${notifyCharUuid.slice(0, 8)}...)`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(`Error en notificaciones GATT: ${detail}`);
    }
  }

  async disconnect(): Promise<void> {
    const device = this.connectedDevice();
    if (!device) {
      return;
    }

    const serviceUuid = this.selectedServiceUuid();
    const notifyCharUuid = this.findNotifyCharacteristicUuid(serviceUuid) ?? this.selectedCharUuid();

    try {
      if (this.isNotifying()) {
        await this.stopActiveNotifications(device.deviceId, serviceUuid, notifyCharUuid);
      }
      if (this.adapterOverride) {
        await this.adapterOverride.disconnect(device.deviceId);
      } else if (this.mode() === 'native') {
        await BleClient.disconnect(device.deviceId);
      } else {
        const webDevice = this.webDevices.get(device.deviceId);
        const handler = this.webDisconnectHandlers.get(device.deviceId);
        if (webDevice && handler) {
          webDevice.removeEventListener('gattserverdisconnected', handler);
          this.webDisconnectHandlers.delete(device.deviceId);
        }
        webDevice?.gatt?.disconnect();
      }
      this.appendLog('system', `Desconectado de ${device.name}`);
      this.statusMessage.set(`Desconectado de ${device.name}.`);
    } catch {
      // Si el periférico ya cerró enlace, limpiamos el estado local igual
    } finally {
      this.clearConnectionState();
    }
  }

  private handleHostIncoming(payload: string, deviceAddress: string): void {
    this.appendLog(
      'rx',
      `Recibido de ${deviceAddress}`,
      payload,
      encodeUtf8Payload(payload).byteLength
    );
    this.incomingHostMessageHandler?.(payload, deviceAddress);
  }

  private handleUnexpectedDisconnect(deviceId: string): void {
    const current = this.connectedDevice();
    if (!current || current.deviceId !== deviceId) {
      return;
    }
    const name = current.name;
    this.clearConnectionState();
    this.errorMessage.set(`Se perdió la conexión con ${name}. Puedes reconectar desde la lista.`);
    this.statusMessage.set(null);
    this.appendLog('system', `Desconexión inesperada de ${name} (${deviceId})`);
  }

  private async stopActiveNotifications(
    deviceId: string,
    serviceUuid: string,
    charUuid: string
  ): Promise<void> {
    try {
      if (this.adapterOverride) {
        await this.adapterOverride.stopNotifications(deviceId, serviceUuid, charUuid);
      } else if (this.mode() === 'native') {
        await BleClient.stopNotifications(deviceId, serviceUuid, charUuid);
      } else {
        const key = `${deviceId}|${serviceUuid.toLowerCase()}|${charUuid.toLowerCase()}`;
        const char = this.webCharacteristics.get(key);
        const listener = this.webNotifyListeners.get(key);
        if (char && listener) {
          char.removeEventListener('characteristicvaluechanged', listener);
          await char.stopNotifications();
          this.webNotifyListeners.delete(key);
        }
      }
    } finally {
      this.isNotifying.set(false);
    }
  }

  private clearConnectionState(): void {
    this.connectedDevice.set(null);
    this.discoveredServices.set([]);
    this.isNotifying.set(false);
  }

  private findNotifyCharacteristicUuid(serviceUuid: string): string | null {
    const service = this.discoveredServices().find(
      (s) => s.uuid.toLowerCase() === serviceUuid.toLowerCase()
    );
    if (!service) {
      return null;
    }
    const dedicatedNotify = service.characteristics.find(
      (c) => c.uuid.toLowerCase() === PONTE_JEVI_BLE_NOTIFY_CHAR_UUID
    );
    if (dedicatedNotify) {
      return dedicatedNotify.uuid;
    }
    return service.characteristics.find((c) => c.properties.notify)?.uuid ?? null;
  }

  private pickDefaultCharacteristic(services: BleServiceInfo[]): void {
    const ponteJeviService = services.find(
      (s) => s.uuid.toLowerCase() === PONTE_JEVI_BLE_SERVICE_UUID
    );
    if (ponteJeviService) {
      this.selectedServiceUuid.set(ponteJeviService.uuid);
      const writeChar =
        ponteJeviService.characteristics.find(
          (c) => c.uuid.toLowerCase() === PONTE_JEVI_BLE_WRITE_CHAR_UUID
        ) ??
        ponteJeviService.characteristics.find((c) => c.properties.write || c.properties.writeWithoutResponse);
      if (writeChar) {
        this.selectedCharUuid.set(writeChar.uuid);
        return;
      }
    }

    for (const service of services) {
      const writable = service.characteristics.find(
        (c) => c.properties.write || c.properties.writeWithoutResponse || c.properties.notify
      );
      if (writable) {
        this.selectedServiceUuid.set(service.uuid);
        this.selectedCharUuid.set(writable.uuid);
        return;
      }
    }
    if (services[0]?.characteristics[0]) {
      this.selectedServiceUuid.set(services[0].uuid);
      this.selectedCharUuid.set(services[0].characteristics[0].uuid);
    }
  }

  private scheduleAutoStop(durationMs: number): void {
    this.clearScanTimers();
    this.scanRemainingSeconds.set(Math.max(1, Math.ceil(durationMs / 1000)));
    this.scanCountdownTimer = setInterval(() => {
      this.ngZone.run(() => {
        this.scanRemainingSeconds.update((secs) => (secs > 1 ? secs - 1 : 0));
      });
    }, 1000);
    this.scanStopTimer = setTimeout(() => {
      this.ngZone.run(() => {
        void this.stopScan();
      });
    }, durationMs);
  }

  private clearScanTimers(): void {
    if (this.scanStopTimer) {
      clearTimeout(this.scanStopTimer);
      this.scanStopTimer = undefined;
    }
    if (this.scanCountdownTimer) {
      clearInterval(this.scanCountdownTimer);
      this.scanCountdownTimer = undefined;
    }
  }

  private upsertDevice(device: BleScannedDevice): void {
    this.devices.update((current) => {
      const existingIndex = current.findIndex((item) => item.deviceId === device.deviceId);
      if (existingIndex === -1) {
        const next = [...current, device];
        return next.sort((a, b) => Number(Boolean(b.isPonteJeviShop)) - Number(Boolean(a.isPonteJeviShop)));
      }
      const next = [...current];
      next[existingIndex] = { ...next[existingIndex], ...device };
      return next;
    });
  }

  private async cleanupHostListeners(): Promise<void> {
    const cleanups = this.hostListenersCleanup.splice(0);
    for (const remove of cleanups) {
      try {
        await remove();
      } catch {
        // Ignoramos listeners ya liberados
      }
    }
  }

  private appendLog(
    direction: ConnectivityLogEntry['direction'],
    summary: string,
    payload?: string,
    byteLength?: number
  ): void {
    const entry: ConnectivityLogEntry = {
      id: `ble-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      transport: 'ble',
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
    this.clearScanTimers();
    void this.stopScan();
    void this.disconnect();
    void this.stopBarberHost();
  }
}
