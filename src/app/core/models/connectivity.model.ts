// Modelos de conectividad inalámbrica real (Bluetooth LE, Wi-Fi Direct y NFC) y utilidades puras de protocolo.

import type { AppointmentItem, AppointmentStatus, BarberProfile } from './barber.model';

export type ConnectivityTransportMode = 'native' | 'web';

export type NfcHardwareStatus = 'ready' | 'disabled' | 'unsupported';

export interface BleScannedDevice {
  deviceId: string;
  name: string;
  rssi?: number;
  serviceUuids: string[];
  mode: ConnectivityTransportMode;
  isPonteJeviShop?: boolean;
}

export interface BleCharacteristicInfo {
  uuid: string;
  properties: {
    read: boolean;
    write: boolean;
    writeWithoutResponse: boolean;
    notify: boolean;
  };
}

export interface BleServiceInfo {
  uuid: string;
  characteristics: BleCharacteristicInfo[];
}

export interface BleHostCapabilities {
  supported: boolean;
  enabled: boolean;
  advertisingSupported: boolean;
}

export interface WifiDirectPeer {
  deviceName: string;
  deviceAddress: string;
  status: 'connected' | 'invited' | 'failed' | 'available' | 'unavailable';
  primaryDeviceType?: string;
}

export interface WifiDirectStatus {
  supported: boolean;
  enabled: boolean;
  thisDeviceName: string;
  groupFormed: boolean;
  isGroupOwner: boolean;
  groupOwnerAddress: string | null;
  socketConnected: boolean;
}

export interface ConnectivityLogEntry {
  id: string;
  transport: 'ble' | 'wifi_direct' | 'nfc';
  direction: 'tx' | 'rx' | 'system';
  summary: string;
  payload?: string;
  byteLength?: number;
  timestamp: string;
}

export type ShopSyncMessage =
  | {
      v: 1;
      kind: 'catalog_snapshot';
      barber: BarberProfile;
      waitingCount: number;
      sentAt: string;
    }
  | {
      v: 1;
      kind: 'appointment_checkin';
      appointment: AppointmentItem;
      sentAt: string;
    }
  | {
      v: 1;
      kind: 'checkin_ack';
      appointmentId: string;
      status: AppointmentStatus;
      chairCode: string;
      queuePosition: number;
      sentAt: string;
    }
  | {
      v: 1;
      kind: 'turn_status_update';
      appointmentId: string;
      status: AppointmentStatus;
      barberName: string;
      chairCode: string;
      sentAt: string;
    };

export interface NfcPassPayload {
  v: 1;
  type: 'chair_checkin' | 'appointment_pass';
  barberId: string;
  barberName: string;
  shopName: string;
  chairCode: string;
  appointmentId?: string;
  clientName?: string;
  serviceName?: string;
  issuedAt: string;
}

export interface NfcCheckInResult {
  ok: boolean;
  outcome: 'seated' | 'created_and_seated' | 'already_in_service' | 'barber_not_found' | 'no_waiting_appointment';
  message: string;
  appointmentId?: string;
}

export const PONTE_JEVI_BLE_SERVICE_UUID = '0000ffe0-0000-1000-8000-00805f9b34fb';
export const PONTE_JEVI_BLE_WRITE_CHAR_UUID = '0000ffe1-0000-1000-8000-00805f9b34fb';
export const PONTE_JEVI_BLE_READ_CHAR_UUID = '0000ffe2-0000-1000-8000-00805f9b34fb';
export const PONTE_JEVI_BLE_NOTIFY_CHAR_UUID = '0000ffe3-0000-1000-8000-00805f9b34fb';
export const PONTE_JEVI_BLE_CHAR_UUID = PONTE_JEVI_BLE_WRITE_CHAR_UUID;
export const NORDIC_UART_SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const HEART_RATE_SERVICE_UUID = '0000180d-0000-1000-8000-00805f9b34fb';

export const NFC_PASS_PREFIX = 'PJNFC:';
export const NFC_MAX_NDEF_BYTES = 480;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

/** Codifica texto UTF-8 (incluyendo JSON) a bytes listos para GATT write o NDEF. */
export function encodeUtf8Payload(text: string): Uint8Array {
  return utf8Encoder.encode(text);
}

/** Decodifica un arreglo de bytes UTF-8 recibido por BLE o NFC. */
export function decodeUtf8Payload(bytes: Uint8Array): string {
  return utf8Decoder.decode(bytes);
}

/** Calcula el tamaño exacto en bytes UTF-8 de una cadena. */
export function utf8ByteLength(text: string): number {
  return encodeUtf8Payload(text).byteLength;
}

/** Reduce una cita para envío por Bluetooth LE omitiendo imágenes base64 pesadas (reservadas para Wi-Fi Direct). */
export function buildCompactAppointmentForBle(apt: AppointmentItem): AppointmentItem {
  const hasHeavyDataUrl =
    typeof apt.referenceImage === 'string' && apt.referenceImage.startsWith('data:image/');
  if (!hasHeavyDataUrl) {
    return { ...apt };
  }
  const { referenceImage: _omitted, ...compact } = apt;
  return compact;
}

/** Serializa un mensaje de sincronización P2P (BLE o Wi-Fi Direct) a JSON compacto. */
export function serializeShopMessage(msg: ShopSyncMessage): string {
  return JSON.stringify(msg);
}

/** Parsea y valida un mensaje P2P `ShopSyncMessage` sin lanzar excepciones ante tramas ajenas. */
export function parseShopMessage(raw: string): ShopSyncMessage | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const rec = parsed as Record<string, unknown>;
  if (rec['v'] !== 1 || typeof rec['kind'] !== 'string' || typeof rec['sentAt'] !== 'string') {
    return null;
  }

  switch (rec['kind']) {
    case 'catalog_snapshot': {
      const barber = rec['barber'] as Record<string, unknown> | undefined;
      if (!barber || typeof barber['id'] !== 'string' || typeof barber['name'] !== 'string') {
        return null;
      }
      return parsed as ShopSyncMessage;
    }
    case 'appointment_checkin': {
      const apt = rec['appointment'] as Record<string, unknown> | undefined;
      if (!apt || typeof apt['id'] !== 'string' || typeof apt['barberId'] !== 'string') {
        return null;
      }
      return parsed as ShopSyncMessage;
    }
    case 'checkin_ack': {
      if (
        typeof rec['appointmentId'] !== 'string' ||
        typeof rec['status'] !== 'string' ||
        typeof rec['chairCode'] !== 'string'
      ) {
        return null;
      }
      return parsed as ShopSyncMessage;
    }
    case 'turn_status_update': {
      if (
        typeof rec['appointmentId'] !== 'string' ||
        typeof rec['status'] !== 'string' ||
        typeof rec['barberName'] !== 'string'
      ) {
        return null;
      }
      return parsed as ShopSyncMessage;
    }
    default:
      return null;
  }
}

/**
 * Serializa un pase NFC de Ponte Jevi RD en formato compacto con prefijo PJNFC:
 * validando el límite seguro de 480 bytes para etiquetas NTAG213/215/216.
 */
export function serializeNfcPass(pass: NfcPassPayload): string {
  const cleanPass: NfcPassPayload = {
    v: 1,
    type: pass.type,
    barberId: pass.barberId.trim(),
    barberName: pass.barberName.trim(),
    shopName: pass.shopName.trim(),
    chairCode: pass.chairCode.trim(),
    ...(pass.appointmentId ? { appointmentId: pass.appointmentId.trim() } : {}),
    ...(pass.clientName ? { clientName: pass.clientName.trim() } : {}),
    ...(pass.serviceName ? { serviceName: pass.serviceName.trim() } : {}),
    issuedAt: pass.issuedAt,
  };

  const encoded = `${NFC_PASS_PREFIX}${JSON.stringify(cleanPass)}`;
  const byteSize = utf8ByteLength(encoded);
  if (byteSize > NFC_MAX_NDEF_BYTES) {
    throw new Error(
      `El pase NFC supera el límite seguro de ${NFC_MAX_NDEF_BYTES} bytes (${byteSize} bytes). Acorta los datos.`
    );
  }
  return encoded;
}

/**
 * Limpia encabezados opcionales de registro NDEF Text o prefijo PJNFC:
 * y valida estrictamente el esquema del pase NFC sin lanzar excepciones.
 */
export function parseNfcPass(raw: string): NfcPassPayload | null {
  if (typeof raw !== 'string') {
    return null;
  }

  let candidate = raw.trim();
  if (!candidate) {
    return null;
  }

  const jsonStart = candidate.indexOf('{');
  if (candidate.includes(NFC_PASS_PREFIX)) {
    candidate = candidate.slice(candidate.indexOf(NFC_PASS_PREFIX) + NFC_PASS_PREFIX.length).trim();
  } else if (jsonStart > 0 && candidate.charCodeAt(0) < 32) {
    candidate = candidate.slice(jsonStart).trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const type = record['type'];
  const barberId = record['barberId'];
  const barberName = record['barberName'];
  const shopName = record['shopName'];
  const chairCode = record['chairCode'];
  const issuedAt = record['issuedAt'];

  if (
    record['v'] !== 1 ||
    (type !== 'chair_checkin' && type !== 'appointment_pass') ||
    typeof barberId !== 'string' || !barberId.trim() ||
    typeof barberName !== 'string' || !barberName.trim() ||
    typeof shopName !== 'string' || !shopName.trim() ||
    typeof chairCode !== 'string' || !chairCode.trim() ||
    typeof issuedAt !== 'string' || !issuedAt.trim()
  ) {
    return null;
  }

  const result: NfcPassPayload = {
    v: 1,
    type,
    barberId: barberId.trim(),
    barberName: barberName.trim(),
    shopName: shopName.trim(),
    chairCode: chairCode.trim(),
    issuedAt: issuedAt.trim(),
  };

  if (typeof record['appointmentId'] === 'string' && record['appointmentId'].trim()) {
    result.appointmentId = record['appointmentId'].trim();
  }
  if (typeof record['clientName'] === 'string' && record['clientName'].trim()) {
    result.clientName = record['clientName'].trim();
  }
  if (typeof record['serviceName'] === 'string' && record['serviceName'].trim()) {
    result.serviceName = record['serviceName'].trim();
  }

  return result;
}
