import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon, ToastController } from '@ionic/angular/standalone';
import { BarberProfile, ShopItem } from '../../core/models/barber.model';
import { GeoPoint, formatDistance, haversineDistanceMeters } from '../../core/models/location.model';
import { findActiveScheduleOverride, isOpenNow } from '../../core/models/working-hours.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { GeolocationService } from '../../core/services/geolocation.service';
import { LocationPromptService } from '../../core/services/location-prompt.service';

const DEFAULT_REF_POINT: GeoPoint = { latitude: 18.4721, longitude: -69.9396 };

interface ShopWithMeta {
  shop: ShopItem;
  distanceMeters: number;
  barbers: BarberProfile[];
  waitMinutes: number;
  queueCount: number;
  isOpen: boolean;
  statusLabel: string;
}

interface BarberWithMeta {
  barber: BarberProfile;
  distanceMeters: number;
  waitMinutes: number;
  queueCount: number;
  isOpen: boolean;
  statusLabel: string;
}

@Component({
  selector: 'app-client-explore',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon],
  templateUrl: './client-explore.page.html',
  styleUrls: ['./client-explore.page.scss'],
})
export class ClientExplorePage {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private geo = inject(GeolocationService);
  private locationPrompt = inject(LocationPromptService);
  store = inject(BarbershopStoreService);

  activeTab = signal<'shops' | 'barbers'>('shops');
  sortBy = signal<'nearest' | 'fastest'>('nearest');
  search = signal('');

  hasHomeLocation = computed(() => Boolean(this.store.currentUser()?.homeLocation));
  hasRealLocation = computed(() =>
    Boolean(this.store.currentUser()?.homeLocation || this.geo.currentPosition())
  );
  trustedBarberId = computed(() => this.store.currentUser()?.trustedBarberId ?? null);

  referencePoint = computed<GeoPoint>(() => {
    const home = this.store.currentUser()?.homeLocation;
    if (home) {
      return { latitude: home.latitude, longitude: home.longitude };
    }
    const live = this.geo.currentPosition();
    if (live) {
      return { latitude: live.latitude, longitude: live.longitude };
    }
    return DEFAULT_REF_POINT;
  });

  referenceLabel = computed(() => {
    if (this.store.currentUser()?.homeLocation) return 'Ordenado desde tu casa';
    if (this.geo.currentPosition()) return 'Ordenado desde tu ubicación actual';
    return 'Ordenado desde Santo Domingo centro';
  });

  sortedShops = computed<ShopWithMeta[]>(() => {
    const ref = this.referencePoint();
    const q = this.search().trim().toLowerCase();
    const allBarbers = this.store.barbers();
    const sortMode = this.sortBy();

    return this.store
      .shops()
      .map((shop) => {
        const barbers = allBarbers.filter((b) => b.shopId === shop.id);
        const distanceMeters = haversineDistanceMeters(ref, {
          latitude: shop.latitude,
          longitude: shop.longitude,
        });
        const waits = barbers.map((b) => this.store.estimateBarberWaitInfo(b.id));
        const waitMinutes = waits.length > 0 ? Math.min(...waits.map((w) => w.waitMinutes)) : 999;
        const queueCount = waits.reduce((acc, w) => acc + w.queueCount, 0);
        const activeOv = findActiveScheduleOverride(shop.scheduleOverrides);
        const isOpen = shop.isOpen && isOpenNow(shop.workingHours, new Date(), shop.scheduleOverrides);
        const statusLabel = activeOv
          ? activeOv.isClosed
            ? `Cerrado${activeOv.reason ? ' · ' + activeOv.reason : ''}`
            : `Horario especial${activeOv.reason ? ' · ' + activeOv.reason : ''}`
          : isOpen
            ? 'Abierto'
            : 'Cerrado';
        return { shop, barbers, distanceMeters, waitMinutes, queueCount, isOpen, statusLabel };
      })
      .filter(({ shop, barbers }) => {
        if (!q) return true;
        const barberHaystack = barbers
          .map((b) => `${b.name} ${b.specialty} ${b.services.map((s) => s.name).join(' ')}`)
          .join(' ');
        return `${shop.name} ${shop.district} ${shop.address} ${barberHaystack}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        if (sortMode === 'fastest') {
          if (a.waitMinutes !== b.waitMinutes) return a.waitMinutes - b.waitMinutes;
        }
        return a.distanceMeters - b.distanceMeters;
      });
  });

  sortedBarbers = computed<BarberWithMeta[]>(() => {
    const ref = this.referencePoint();
    const q = this.search().trim().toLowerCase();
    const sortMode = this.sortBy();

    return this.store
      .barbers()
      .map((barber) => {
        const shop = this.store.getShopForBarber(barber.id);
        const wait = this.store.estimateBarberWaitInfo(barber.id);
        const overrides = barber.scheduleOverrides?.length ? barber.scheduleOverrides : shop?.scheduleOverrides;
        const activeOv = findActiveScheduleOverride(overrides);
        const isOpen = (shop ? shop.isOpen : true) && isOpenNow(barber.workingHours, new Date(), overrides);
        const statusLabel = activeOv
          ? activeOv.isClosed
            ? `Cerrado${activeOv.reason ? ' · ' + activeOv.reason : ''}`
            : `Horario especial${activeOv.reason ? ' · ' + activeOv.reason : ''}`
          : isOpen
            ? 'Abierto'
            : 'Cerrado';
        return {
          barber,
          distanceMeters: this.store.getDistanceToBarberMeters(barber.id, ref) ?? 999_999,
          waitMinutes: wait.waitMinutes,
          queueCount: wait.queueCount,
          isOpen,
          statusLabel,
        };
      })
      .filter(({ barber }) => {
        if (!q) return true;
        const srv = barber.services.map((s) => s.name).join(' ');
        return `${barber.name} ${barber.shopName} ${barber.district} ${barber.specialty} ${srv}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        if (sortMode === 'fastest') {
          if (a.waitMinutes !== b.waitMinutes) return a.waitMinutes - b.waitMinutes;
        }
        return a.distanceMeters - b.distanceMeters;
      });
  });

  waitLabel(waitMinutes: number, queueCount: number): string {
    if (waitMinutes <= 0 || queueCount === 0) return 'Disponible ahora';
    return `~${waitMinutes} min · ${queueCount} en fila`;
  }

  barberMiniWait(barberId: string): string {
    const info = this.store.estimateBarberWaitInfo(barberId);
    return info.queueCount === 0 ? 'Libre' : `~${info.waitMinutes}m`;
  }

  async bookFastest(shopId?: string): Promise<void> {
    const pick = this.store.findFastestAvailableBarber(shopId);
    if (!pick) {
      const t = await this.toastCtrl.create({
        message: 'No hay barberos disponibles en este momento.',
        duration: 2000,
        position: 'top',
        color: 'dark',
      });
      await t.present();
      return;
    }
    this.bookBarber(pick.barber.id);
  }

  formatDist(meters: number): string {
    return meters >= 999_999 ? '—' : formatDistance(meters);
  }

  async locateNow(): Promise<void> {
    await this.locationPrompt.requestCurrentLocationWithPrompt();
  }

  async toggleFavorite(barber: BarberProfile): Promise<void> {
    const nextId = this.trustedBarberId() === barber.id ? null : barber.id;
    this.store.setTrustedBarber(nextId);
    const t = await this.toastCtrl.create({
      message: nextId
        ? `${barber.name} guardado como tu favorito`
        : `${barber.name} quitado de favoritos`,
      duration: 2000,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }

  bookBarber(barberId: string): void {
    void this.router.navigate(['/client/home'], {
      queryParams: { bookBarberId: barberId },
    });
  }
}
