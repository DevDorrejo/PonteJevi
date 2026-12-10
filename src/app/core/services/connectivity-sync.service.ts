import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import {
  PONTE_JEVI_BLE_READ_CHAR_UUID,
  PONTE_JEVI_BLE_SERVICE_UUID,
  ShopSyncMessage,
  buildCompactAppointmentForBle,
  parseShopMessage,
  serializeShopMessage,
} from '../models/connectivity.model';
import { BarbershopStoreService } from './barbershop-store.service';
import { BluetoothService } from './bluetooth.service';
import { WifiDirectService } from './wifi-direct.service';

@Injectable({ providedIn: 'root' })
export class ConnectivitySyncService {
  private store = inject(BarbershopStoreService);
  private ble = inject(BluetoothService);
  private wifi = inject(WifiDirectService);

  private lastBroadcastSeq = 0;

  lastSyncNotice = signal<string | null>(null);

  constructor() {
    this.ble.setIncomingHandlers({
      onHostMessage: (payload) => this.handleIncomingPayload('ble', payload),
      onClientMessage: (payload) => this.handleIncomingPayload('ble', payload),
    });
    this.wifi.setIncomingMessageHandler((payload) =>
      this.handleIncomingPayload('wifi_direct', payload)
    );

    // Cuando el barbero llama, sienta o finaliza un turno, lo notifica en vivo a los clientes conectados.
    effect(() => {
      const transition = this.store.lastTurnTransition();
      if (!transition || transition.seq === this.lastBroadcastSeq) {
        return;
      }
      this.lastBroadcastSeq = transition.seq;

      untracked(() => {
        if (this.store.currentRole() !== 'barber') {
          return;
        }
        const updateMsg: ShopSyncMessage = {
          v: 1,
          kind: 'turn_status_update',
          appointmentId: transition.appointmentId,
          status: transition.status,
          barberName: transition.barberName,
          chairCode: transition.chairCode,
          sentAt: new Date().toISOString(),
        };
        const json = serializeShopMessage(updateMsg);

        if (this.ble.isHosting()) {
          void this.ble.broadcastToClients(json);
        }
        if (this.wifi.socketConnected() && this.wifi.isGroupOwner()) {
          void this.wifi.sendShopMessage(updateMsg);
        }
      });
    });
  }

  buildCatalogSnapshotJson(): string {
    const barber = this.store.activeBarberProfile();
    const msg: ShopSyncMessage = {
      v: 1,
      kind: 'catalog_snapshot',
      barber,
      waitingCount: this.store.barberWaitingQueue().length,
      sentAt: new Date().toISOString(),
    };
    return serializeShopMessage(msg);
  }

  async toggleBarberBleHosting(): Promise<boolean> {
    if (this.ble.isHosting()) {
      await this.ble.stopBarberHost();
      return false;
    }
    return this.ble.startBarberHost(this.buildCatalogSnapshotJson());
  }

  async syncCatalogFromConnectedBle(): Promise<boolean> {
    const raw = await this.ble.readCharacteristic(
      PONTE_JEVI_BLE_SERVICE_UUID,
      PONTE_JEVI_BLE_READ_CHAR_UUID
    );
    return raw !== null;
  }

  async sendActiveAppointmentOverBle(): Promise<boolean> {
    const apt = this.store.clientFocusAppointment() ?? this.store.clientUpcoming()[0];
    if (!apt) {
      this.lastSyncNotice.set('Agenda una cita primero para enviarla por Bluetooth LE.');
      return false;
    }
    const msg: ShopSyncMessage = {
      v: 1,
      kind: 'appointment_checkin',
      appointment: buildCompactAppointmentForBle(apt),
      sentAt: new Date().toISOString(),
    };
    return this.ble.sendPayload(serializeShopMessage(msg));
  }

  async sendCatalogOverWifiDirect(): Promise<boolean> {
    const barber = this.store.activeBarberProfile();
    const msg: ShopSyncMessage = {
      v: 1,
      kind: 'catalog_snapshot',
      barber,
      waitingCount: this.store.barberWaitingQueue().length,
      sentAt: new Date().toISOString(),
    };
    return this.wifi.sendShopMessage(msg);
  }

  async sendActiveAppointmentOverWifiDirect(): Promise<boolean> {
    const apt = this.store.clientFocusAppointment() ?? this.store.clientUpcoming()[0];
    if (!apt) {
      this.lastSyncNotice.set('Agenda una cita primero para enviarla por Wi-Fi Direct.');
      return false;
    }
    const msg: ShopSyncMessage = {
      v: 1,
      kind: 'appointment_checkin',
      appointment: apt,
      sentAt: new Date().toISOString(),
    };
    return this.wifi.sendShopMessage(msg);
  }

  private handleIncomingPayload(transport: 'ble' | 'wifi_direct', raw: string): void {
    const message = parseShopMessage(raw);
    if (!message) {
      return;
    }

    switch (message.kind) {
      case 'catalog_snapshot': {
        this.store.upsertRemoteBarberCatalog(message.barber);
        this.lastSyncNotice.set(
          `Catálogo sincronizado de ${message.barber.shopName} (${message.barber.services.length} servicios).`
        );
        break;
      }
      case 'appointment_checkin': {
        const { appointment, queuePosition } = this.store.receivePeerAppointment(message.appointment);
        this.lastSyncNotice.set(
          `Nueva cita recibida de ${appointment.clientName} (${appointment.serviceName}).`
        );

        const ack: ShopSyncMessage = {
          v: 1,
          kind: 'checkin_ack',
          appointmentId: appointment.id,
          status: appointment.status,
          chairCode: appointment.chairCode,
          queuePosition,
          sentAt: new Date().toISOString(),
        };
        if (transport === 'ble' && this.ble.isHosting()) {
          void this.ble.broadcastToClients(serializeShopMessage(ack));
        } else if (transport === 'wifi_direct' && this.wifi.socketConnected()) {
          void this.wifi.sendShopMessage(ack);
        }
        break;
      }
      case 'checkin_ack': {
        this.lastSyncNotice.set(
          `Barbería confirmó recepción de tu turno en ${message.chairCode} (posición #${message.queuePosition}).`
        );
        break;
      }
      case 'turn_status_update': {
        const applied = this.store.applyRemoteTurnStatus(
          message.appointmentId,
          message.status,
          message.chairCode
        );
        if (applied) {
          const statusText =
            message.status === 'called'
              ? `¡${message.barberName} te llama a ${message.chairCode}!`
              : message.status === 'in_service'
                ? `Ya estás en atención en ${message.chairCode}.`
                : 'Tu servicio fue finalizado.';
          this.lastSyncNotice.set(statusText);
        }
        break;
      }
    }
  }
}
