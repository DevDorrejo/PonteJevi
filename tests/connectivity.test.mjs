import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NgZone,
  createEnvironmentInjector,
  signal,
  ɵChangeDetectionScheduler,
  ɵEffectScheduler,
} from '@angular/core';
import { Storage } from '@ionic/storage-angular';
import {
  NFC_MAX_NDEF_BYTES,
  PONTE_JEVI_BLE_NOTIFY_CHAR_UUID,
  PONTE_JEVI_BLE_READ_CHAR_UUID,
  PONTE_JEVI_BLE_SERVICE_UUID,
  PONTE_JEVI_BLE_WRITE_CHAR_UUID,
  buildCompactAppointmentForBle,
  decodeUtf8Payload,
  encodeUtf8Payload,
  parseNfcPass,
  parseShopMessage,
  serializeNfcPass,
  serializeShopMessage,
} from '../src/app/core/models/connectivity.model.ts';
import {
  BLE_ADAPTER_OVERRIDE,
  BLE_HOST_ADAPTER_OVERRIDE,
  BluetoothService,
} from '../src/app/core/services/bluetooth.service.ts';
import {
  WIFI_DIRECT_ADAPTER_OVERRIDE,
  WifiDirectService,
} from '../src/app/core/services/wifi-direct.service.ts';
import {
  NFC_ADAPTER_OVERRIDE,
  NfcService,
} from '../src/app/core/services/nfc.service.ts';
import { NetworkService } from '../src/app/core/services/network.service.ts';
import { OfflineStorageService } from '../src/app/core/services/offline-storage.service.ts';
import { BarbershopStoreService } from '../src/app/core/services/barbershop-store.service.ts';

class FakeMemoryStorage {
  data = new Map();
  async create() { return this; }
  async get(key) { return structuredClone(this.data.get(key) ?? null); }
  async set(key, value) { this.data.set(key, structuredClone(value)); }
}

function createNoopNgZone() {
  return { run: (fn) => fn() };
}

test('serializeShopMessage, parseShopMessage y buildCompactAppointmentForBle manejan tramas P2P y fotos', () => {
  const aptWithPhoto = {
    id: 'apt-100',
    clientId: 'cli-1',
    clientName: 'Carlos Méndez',
    barberId: 'barber-jose',
    barberName: 'José Martínez',
    shopName: 'Barbería El Clásico RD',
    serviceId: 'srv-jose-1',
    serviceName: 'Skin Fade + Barba',
    priceDop: 750,
    durationMinutes: 45,
    dateLabel: 'Hoy',
    timeLabel: '2:00 PM',
    status: 'confirmed',
    chairCode: 'Silla #1',
    referenceImage: 'data:image/png;base64,' + 'A'.repeat(2500),
    createdAt: '2026-12-07T12:00:00.000Z',
  };

  const compact = buildCompactAppointmentForBle(aptWithPhoto);
  assert.equal(compact.referenceImage, undefined);
  assert.ok(aptWithPhoto.referenceImage.startsWith('data:image/'));

  const wire = serializeShopMessage({
    v: 1,
    kind: 'appointment_checkin',
    appointment: compact,
    sentAt: '2026-12-07T12:01:00.000Z',
  });
  const decoded = parseShopMessage(wire);
  assert.equal(decoded?.kind, 'appointment_checkin');
  assert.equal(decoded?.appointment.id, 'apt-100');

  assert.equal(parseShopMessage('no-json'), null);
  assert.equal(parseShopMessage('{"v":2,"kind":"unknown"}'), null);
});

test('serializeNfcPass y parseNfcPass completan ida y vuelta y rechazan entradas inválidas', () => {
  const pass = {
    v: 1,
    type: 'chair_checkin',
    barberId: 'barber-jose',
    barberName: 'José Martínez',
    shopName: 'Barbería El Clásico RD',
    chairCode: 'Silla #1',
    serviceName: 'Skin Fade + Barba',
    issuedAt: '2026-12-06T12:00:00.000Z',
  };

  const encoded = serializeNfcPass(pass);
  assert.ok(encoded.startsWith('PJNFC:'));
  assert.deepEqual(parseNfcPass(encoded), pass);
  assert.deepEqual(parseNfcPass(`\u0002es${encoded}`), pass);

  assert.equal(parseNfcPass(''), null);
  assert.equal(parseNfcPass('PJNFC:{json_invalido'), null);
  assert.equal(parseNfcPass(JSON.stringify({ v: 2, type: 'chair_checkin' })), null);

  assert.throws(
    () =>
      serializeNfcPass({
        ...pass,
        serviceName: 'X'.repeat(NFC_MAX_NDEF_BYTES + 20),
      }),
    /límite seguro/
  );
});

test('BluetoothService soporta modo Cliente GATT y modo Barbero Host en paralelo', async (t) => {
  let scanCallback;
  let disconnectCallback;
  let notifyCallback;
  let hostCountCallback;
  let hostMsgCallback;
  const writes = [];
  const hostBroadcasts = [];

  const fakeBleClient = {
    async initialize() {},
    async requestLEScan(_services, onFound) {
      scanCallback = onFound;
    },
    async stopLEScan() {},
    async connect(_deviceId, onDisconnect) {
      disconnectCallback = onDisconnect;
    },
    async getServices() {
      return [
        {
          uuid: PONTE_JEVI_BLE_SERVICE_UUID,
          characteristics: [
            { uuid: PONTE_JEVI_BLE_WRITE_CHAR_UUID, properties: { read: false, write: true, writeWithoutResponse: true, notify: false } },
            { uuid: PONTE_JEVI_BLE_READ_CHAR_UUID, properties: { read: true, write: false, writeWithoutResponse: false, notify: false } },
            { uuid: PONTE_JEVI_BLE_NOTIFY_CHAR_UUID, properties: { read: true, write: false, writeWithoutResponse: false, notify: true } },
          ],
        },
      ];
    },
    async read() {
      return encodeUtf8Payload('{"v":1,"kind":"catalog_snapshot","barber":{"id":"barber-jose","name":"José"},"waitingCount":0,"sentAt":"2026-12-07T12:00:00Z"}');
    },
    async write(deviceId, serviceUuid, charUuid, bytes) {
      writes.push({ deviceId, serviceUuid, charUuid, text: decodeUtf8Payload(bytes) });
    },
    async startNotifications(_deviceId, _serviceUuid, _charUuid, onData) {
      notifyCallback = onData;
    },
    async stopNotifications() {},
    async disconnect() {},
  };

  const fakeBleHost = {
    async getCapabilities() {
      return { supported: true, enabled: true, advertisingSupported: true };
    },
    async startBarberHost() {
      return { hosting: true, serviceUuid: PONTE_JEVI_BLE_SERVICE_UUID };
    },
    async updateCatalog() {},
    async notifyClients(payload) {
      hostBroadcasts.push(payload);
      return { notifiedCount: 1 };
    },
    async stopBarberHost() {},
    async onClientCountChange(cb) {
      hostCountCallback = cb;
      return async () => {};
    },
    async onHostMessage(cb) {
      hostMsgCallback = cb;
      return async () => {};
    },
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: BLE_ADAPTER_OVERRIDE, useValue: fakeBleClient },
    { provide: BLE_HOST_ADAPTER_OVERRIDE, useValue: fakeBleHost },
    { provide: BluetoothService, useClass: BluetoothService },
  ]);
  t.after(() => injector.destroy());

  const ble = injector.get(BluetoothService);
  const caps = await ble.refreshHostCapabilities();
  assert.equal(caps.advertisingSupported, true);

  // Modo Barbero Host
  let hostIncoming = null;
  ble.setIncomingHandlers({
    onHostMessage: (payload) => { hostIncoming = payload; },
  });
  assert.equal(await ble.startBarberHost('{"shop":"El Clásico"}'), true);
  assert.equal(ble.isHosting(), true);
  hostCountCallback(2);
  assert.equal(ble.hostClientCount(), 2);
  hostMsgCallback({ deviceAddress: '11:22:33:44:55:66', payload: '{"ping":true}' });
  assert.equal(hostIncoming, '{"ping":true}');
  assert.equal(await ble.broadcastToClients('{"status":"called"}'), 1);
  assert.equal(hostBroadcasts[0], '{"status":"called"}');
  await ble.stopBarberHost();
  assert.equal(ble.isHosting(), false);

  // Modo Cliente GATT
  await ble.startScan(PONTE_JEVI_BLE_SERVICE_UUID, 5000);
  scanCallback({
    deviceId: 'AA:BB:CC:11:22:33',
    name: 'Galaxy Tab Barbería',
    rssi: -48,
    serviceUuids: [PONTE_JEVI_BLE_SERVICE_UUID],
    mode: 'native',
    isPonteJeviShop: true,
  });
  await ble.connect('AA:BB:CC:11:22:33');
  const catalogRead = await ble.readCharacteristic();
  assert.match(catalogRead ?? '', /catalog_snapshot/);

  await ble.toggleNotifications();
  assert.equal(await ble.sendPayload('{"checkin":1}'), true);
  assert.equal(writes[0].charUuid, PONTE_JEVI_BLE_WRITE_CHAR_UUID);
  notifyCallback(encodeUtf8Payload('{"status":"called"}'));
  assert.equal(ble.logs()[0].direction, 'rx');

  disconnectCallback('AA:BB:CC:11:22:33');
  assert.equal(ble.connectedDevice(), null);
});

test('WifiDirectService descubre pares, crea grupo P2P y transfiere mensajes con foto', async (t) => {
  let peersCb;
  let statusCb;
  let msgCb;
  const sentMessages = [];

  const fakeWifi = {
    async getStatus() {
      return {
        supported: true,
        enabled: true,
        thisDeviceName: 'Galaxy Tab S10 FE',
        groupFormed: false,
        isGroupOwner: false,
        groupOwnerAddress: null,
        socketConnected: false,
      };
    },
    async discoverPeers() {
      peersCb([
        { deviceName: 'Pixel Cliente', deviceAddress: '02:00:00:11:22:33', status: 'available' },
      ]);
    },
    async startBarberGroup() {
      return {
        supported: true,
        enabled: true,
        thisDeviceName: 'Galaxy Tab S10 FE',
        groupFormed: true,
        isGroupOwner: true,
        groupOwnerAddress: '192.168.49.1',
        socketConnected: true,
      };
    },
    async connectToPeer() {},
    async sendMessage(payload) {
      sentMessages.push(payload);
      return { sentCount: 1 };
    },
    async disconnect() {},
    async onPeersUpdated(cb) { peersCb = cb; return async () => {}; },
    async onStatusChanged(cb) { statusCb = cb; return async () => {}; },
    async onMessageReceived(cb) { msgCb = cb; return async () => {}; },
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: WIFI_DIRECT_ADAPTER_OVERRIDE, useValue: fakeWifi },
    { provide: WifiDirectService, useClass: WifiDirectService },
  ]);
  t.after(() => injector.destroy());

  const wifi = injector.get(WifiDirectService);
  let received = null;
  wifi.setIncomingMessageHandler((payload) => { received = payload; });

  await wifi.refreshStatus();
  assert.equal(wifi.isSupported(), true);
  assert.equal(wifi.thisDeviceName(), 'Galaxy Tab S10 FE');

  await wifi.discoverPeers();
  assert.equal(wifi.peers().length, 1);
  assert.equal(wifi.peers()[0].deviceName, 'Pixel Cliente');

  assert.equal(await wifi.startBarberGroup(), true);
  assert.equal(wifi.groupFormed(), true);
  assert.equal(wifi.isGroupOwner(), true);

  assert.equal(
    await wifi.sendRawPayload('{"v":1,"kind":"turn_status_update"}', 'Turno'),
    true
  );
  assert.equal(sentMessages.length, 1);

  msgCb('{"v":1,"kind":"appointment_checkin"}');
  assert.equal(received, '{"v":1,"kind":"appointment_checkin"}');
  statusCb({
    supported: true,
    enabled: true,
    thisDeviceName: 'Galaxy Tab S10 FE',
    groupFormed: false,
    isGroupOwner: false,
    groupOwnerAddress: null,
    socketConnected: false,
  });
  assert.equal(wifi.groupFormed(), false);
});

test('NfcService informa estado real de hardware y lee/escribe NDEF', async (t) => {
  let tagBuffer = '';
  let readListener;
  let adapterStatus = { supported: false, enabled: false };

  const fakeNfc = {
    async getStatus() { return adapterStatus; },
    async startRead(onTag) { readListener = onTag; },
    async writeText(text) {
      tagBuffer = text;
      return { tagId: '04:11:22:33:44:55:66', bytesWritten: encodeUtf8Payload(text).byteLength };
    },
    async stopSession() {},
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: NFC_ADAPTER_OVERRIDE, useValue: fakeNfc },
    { provide: NfcService, useClass: NfcService },
  ]);
  t.after(() => injector.destroy());

  const nfc = injector.get(NfcService);
  assert.equal(await nfc.refreshStatus(), 'unsupported');

  adapterStatus = { supported: true, enabled: true };
  assert.equal(await nfc.refreshStatus(), 'ready');

  const pass = {
    v: 1,
    type: 'chair_checkin',
    barberId: 'barber-jose',
    barberName: 'José Martínez',
    shopName: 'Barbería El Clásico RD',
    chairCode: 'Silla #1',
    issuedAt: '2026-12-06T12:00:00.000Z',
  };

  assert.equal(await nfc.writePass(pass), true);
  let receivedPass = null;
  await nfc.startRead((parsed) => { receivedPass = parsed; });
  readListener({ tagId: '04:11:22:33:44:55:66', records: [tagBuffer] });
  assert.equal(receivedPass?.barberId, 'barber-jose');
});

test('BarbershopStoreService sincroniza catálogos remotos, citas P2P y estados de turno en vivo', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const db = new FakeMemoryStorage();
  const online = signal(false);

  const injector = createEnvironmentInjector([
    { provide: ɵChangeDetectionScheduler, useValue: { notify() {} } },
    { provide: ɵEffectScheduler, useValue: { schedule() {}, remove() {}, flush() {} } },
    { provide: Storage, useValue: db },
    {
      provide: NetworkService,
      useValue: {
        isOnline: online,
        reconnectCount: signal(0),
        initialize: async () => {},
      },
    },
    { provide: OfflineStorageService, useClass: OfflineStorageService },
    { provide: BarbershopStoreService, useClass: BarbershopStoreService },
  ]);
  t.after(() => injector.destroy());

  const store = injector.get(BarbershopStoreService);
  for (let i = 0; i < 40 && !store.isReady(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(store.isReady(), true);

  store.loginWithDemo('client');
  store.upsertRemoteBarberCatalog({
    id: 'barber-luis',
    name: 'Luis Pérez',
    shopName: 'Barbería Metro',
    specialty: 'Crop Fade',
    kind: 'barbershop',
    district: 'Naco',
    rating: 4.8,
    reviewCount: 40,
    chairLabel: 'Silla #2',
    initials: 'LP',
    isAvailable: true,
    workingHours: '9:00 AM - 7:00 PM',
    services: [
      {
        id: 'srv-luis-1',
        barberId: 'barber-luis',
        name: 'Taper Fade',
        category: 'Corte',
        durationMinutes: 30,
        priceDop: 500,
        active: true,
      },
    ],
  });
  assert.ok(store.barbers().some((b) => b.id === 'barber-luis'));

  const booked = store.createAppointment({
    barberId: 'barber-luis',
    serviceId: 'srv-luis-1',
    dateLabel: 'Hoy',
    timeLabel: '3:00 PM',
  });
  assert.ok(booked);
  assert.equal(store.applyRemoteTurnStatus(booked.id, 'called', 'Silla #2'), true);
  assert.equal(store.clientCalledAppointment()?.id, booked.id);

  // Recepción en cola del barbero desde otro dispositivo
  store.loginWithDemo('barber');
  const received = store.receivePeerAppointment({
    ...booked,
    id: 'apt-peer-1',
    clientName: 'Cliente Wi-Fi Direct',
    status: 'confirmed',
  });
  assert.equal(received.queuePosition, 1);
  assert.ok(store.barberWaitingQueue().some((a) => a.id === 'apt-peer-1'));
});
