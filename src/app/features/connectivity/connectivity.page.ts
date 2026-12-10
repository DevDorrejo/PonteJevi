import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonChip,
  IonContent,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSegment,
  IonSegmentButton,
  ToastController,
} from '@ionic/angular/standalone';
import {
  HEART_RATE_SERVICE_UUID,
  NORDIC_UART_SERVICE_UUID,
  NFC_MAX_NDEF_BYTES,
  NfcCheckInResult,
  PONTE_JEVI_BLE_SERVICE_UUID,
  serializeNfcPass,
  utf8ByteLength,
} from '../../core/models/connectivity.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { BluetoothService } from '../../core/services/bluetooth.service';
import { ConnectivitySyncService } from '../../core/services/connectivity-sync.service';
import { NfcService } from '../../core/services/nfc.service';
import { WifiDirectService } from '../../core/services/wifi-direct.service';

@Component({
  selector: 'app-connectivity',
  standalone: true,
  imports: [
    FormsModule,
    IonButton,
    IonCard,
    IonCardContent,
    IonChip,
    IonContent,
    IonIcon,
    IonInput,
    IonItem,
    IonLabel,
    IonList,
    IonNote,
    IonSegment,
    IonSegmentButton,
  ],
  templateUrl: './connectivity.page.html',
  styleUrls: ['./connectivity.page.scss'],
})
export class ConnectivityPage implements OnInit {
  store = inject(BarbershopStoreService);
  ble = inject(BluetoothService);
  wifi = inject(WifiDirectService);
  nfc = inject(NfcService);
  sync = inject(ConnectivitySyncService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);

  readonly serviceFilters = [
    { label: 'Todos', uuid: '' },
    { label: 'Barbería Ponte Jevi', uuid: PONTE_JEVI_BLE_SERVICE_UUID },
    { label: 'UART', uuid: NORDIC_UART_SERVICE_UUID },
    { label: 'Pulso 180D', uuid: HEART_RATE_SERVICE_UUID },
  ];

  readonly maxNdefBytes = NFC_MAX_NDEF_BYTES;

  activeTab = signal<'ble' | 'wifi_direct' | 'nfc'>('ble');
  customBlePayload = signal<string>('');
  customWifiPayload = signal<string>('');
  lastCheckInResult = signal<NfcCheckInResult | null>(null);

  showNfcTab = computed(() => this.nfc.hardwareStatus() !== 'unsupported');

  bleCapabilityLabel = computed(() => {
    if (this.ble.isNativeAvailable()) {
      return this.ble.hostCapabilities().enabled ? 'BLE · Android activo' : 'BLE · Android';
    }
    if (this.ble.isWebBluetoothAvailable()) {
      return 'BLE · Web Bluetooth';
    }
    return 'BLE · No disponible';
  });

  wifiCapabilityLabel = computed(() => {
    if (!this.wifi.isSupported()) {
      return 'Wi-Fi Direct · Solo Android';
    }
    return this.wifi.isEnabled() ? 'Wi-Fi Direct · Activo' : 'Wi-Fi Direct · Enciende Wi-Fi';
  });

  nfcCapabilityLabel = computed(() => {
    switch (this.nfc.hardwareStatus()) {
      case 'ready':
        return 'NFC · Listo';
      case 'disabled':
        return 'NFC · Desactivado';
      default:
        return 'NFC · Sin chip en este equipo';
    }
  });

  previewPass = computed(() => this.store.buildConnectivityTurnPass());

  previewPassBytes = computed(() => {
    try {
      return utf8ByteLength(serializeNfcPass(this.previewPass()));
    } catch {
      return NFC_MAX_NDEF_BYTES + 1;
    }
  });

  async ngOnInit(): Promise<void> {
    await Promise.all([
      this.ble.refreshHostCapabilities(),
      this.wifi.refreshStatus(),
      this.nfc.refreshStatus(),
    ]);
  }

  onTabChange(event: CustomEvent): void {
    const value = event.detail.value;
    if (value === 'ble' || value === 'wifi_direct' || value === 'nfc') {
      this.activeTab.set(value);
    }
  }

  async toggleRole(): Promise<void> {
    const nextRole = this.store.currentRole() === 'barber' ? 'client' : 'barber';
    this.store.switchDemoRole(nextRole);
    const toast = await this.toastCtrl.create({
      message:
        nextRole === 'barber'
          ? 'Vista cambiada a Barbero (Pro)'
          : 'Vista cambiada a Cliente',
      duration: 1400,
      position: 'bottom',
      color: 'dark',
    });
    await toast.present();
  }

  async toggleBarberBleHost(): Promise<void> {
    const started = await this.sync.toggleBarberBleHosting();
    if (started) {
      await this.showToast('Recepción BLE de barbería activa', 'success');
    }
  }

  async refreshHostCatalog(): Promise<void> {
    await this.ble.updateHostCatalog(this.sync.buildCatalogSnapshotJson());
    await this.showToast('Catálogo actualizado en el servidor GATT', 'success');
  }

  async selectFilter(uuid: string): Promise<void> {
    this.ble.selectedServiceFilter.set(uuid);
    if (this.ble.isScanning()) {
      await this.ble.startScan(uuid);
    }
  }

  async toggleBleScan(): Promise<void> {
    if (this.ble.isScanning()) {
      await this.ble.stopScan();
    } else {
      await this.ble.startScan(this.ble.selectedServiceFilter());
    }
  }

  async syncCatalogFromBle(): Promise<void> {
    const ok = await this.sync.syncCatalogFromConnectedBle();
    await this.showToast(
      ok ? 'Catálogo recibido desde la barbería' : 'No se pudo leer el catálogo GATT',
      ok ? 'success' : 'warning'
    );
  }

  async sendAppointmentOverBle(): Promise<void> {
    const ok = await this.sync.sendActiveAppointmentOverBle();
    if (ok) {
      await this.showToast('Cita enviada a la barbería por BLE', 'success');
    }
  }

  async sendCustomBlePayload(): Promise<void> {
    const ok = await this.ble.sendPayload(this.customBlePayload());
    if (ok) {
      this.customBlePayload.set('');
      await this.showToast('Mensaje enviado por GATT', 'success');
    }
  }

  async toggleWifiBarberGroup(): Promise<void> {
    if (this.wifi.groupFormed() && this.wifi.isGroupOwner()) {
      await this.wifi.disconnect();
      return;
    }
    const ok = await this.wifi.startBarberGroup();
    if (ok) {
      await this.showToast('Red Wi-Fi Direct de barbería lista', 'success');
    }
  }

  async sendCatalogWifiDirect(): Promise<void> {
    const ok = await this.sync.sendCatalogOverWifiDirect();
    if (ok) {
      await this.showToast('Catálogo enviado por Wi-Fi Direct', 'success');
    }
  }

  async sendAppointmentWifiDirect(): Promise<void> {
    const ok = await this.sync.sendActiveAppointmentOverWifiDirect();
    if (ok) {
      await this.showToast('Cita y foto enviadas por Wi-Fi Direct', 'success');
    }
  }

  async sendCustomWifiPayload(): Promise<void> {
    const text = this.customWifiPayload().trim();
    if (!text) {
      return;
    }
    const ok = await this.wifi.sendRawPayload(text, 'Mensaje directo');
    if (ok) {
      this.customWifiPayload.set('');
      await this.showToast('Enviado por Wi-Fi Direct', 'success');
    }
  }

  async startNfcCheckInRead(): Promise<void> {
    this.lastCheckInResult.set(null);
    await this.nfc.startRead((pass) => {
      if (!pass) {
        return;
      }
      const outcome = this.store.applyNfcCheckIn(pass);
      this.lastCheckInResult.set(outcome);
      void this.showToast(outcome.message, outcome.ok ? 'success' : 'warning');
    });
  }

  async writeNfcTurnTag(): Promise<void> {
    const ok = await this.nfc.writePass(this.previewPass());
    if (ok) {
      await this.showToast('Etiqueta NFC grabada con éxito', 'success');
    }
  }

  async goToTurnView(): Promise<void> {
    const target = this.store.currentRole() === 'barber' ? '/pro/queue' : '/client/home';
    await this.router.navigateByUrl(target);
  }

  peerStatusLabel(status: string): string {
    switch (status) {
      case 'connected':
        return 'Conectado';
      case 'invited':
        return 'Invitado';
      case 'available':
        return 'Disponible';
      case 'failed':
        return 'Fallido';
      default:
        return 'No disponible';
    }
  }

  shortUuid(uuid: string): string {
    if (uuid.length <= 14) {
      return uuid;
    }
    return `${uuid.slice(0, 8)}…${uuid.slice(-4)}`;
  }

  private async showToast(message: string, color: 'success' | 'warning' | 'dark'): Promise<void> {
    const toast = await this.toastCtrl.create({
      message,
      duration: 2100,
      position: 'bottom',
      color,
    });
    await toast.present();
  }
}
