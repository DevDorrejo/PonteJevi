import { Component, inject } from '@angular/core';
import { IonIcon, IonSpinner } from '@ionic/angular/standalone';
import { NetworkService } from '../../../core/services/network.service';
import { OfflineStorageService } from '../../../core/services/offline-storage.service';
import { BarbershopStoreService } from '../../../core/services/barbershop-store.service';

// Estado de conexión y cambios guardados en este dispositivo.
@Component({
  selector: 'app-network-banner',
  standalone: true,
  imports: [IonIcon, IonSpinner],
  templateUrl: './network-banner.component.html',
  styleUrls: ['./network-banner.component.scss'],
})
export class NetworkBannerComponent {
  network = inject(NetworkService);
  offlineStorage = inject(OfflineStorageService);
  store = inject(BarbershopStoreService);

  async retry(): Promise<void> {
    await this.network.refreshStatus();
    await this.store.retrySync();
  }
}
