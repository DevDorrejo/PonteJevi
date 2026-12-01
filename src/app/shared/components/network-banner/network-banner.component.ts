import { Component, inject } from '@angular/core';
import { IonIcon, IonSpinner } from '@ionic/angular/standalone';
import { NetworkService } from '../../../core/services/network.service';
import { OfflineStorageService } from '../../../core/services/offline-storage.service';

// Barra superior reactiva que muestra el estado de red, modo offline y sincronización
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
}
