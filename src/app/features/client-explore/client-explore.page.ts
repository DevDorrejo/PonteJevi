import { CommonModule } from '@angular/common';
import {
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import * as L from 'leaflet';
import {
  AppointmentItem,
  BarberProfile,
  BusinessType,
  ShopItem,
  getVerticalCopy,
  normalizeBusinessType,
} from '../../core/models/barber.model';
import { GeoPoint, formatDistance, haversineDistanceMeters } from '../../core/models/location.model';
import {
  CLEAN_DARK_MAP_ATTRIBUTION,
  CLEAN_DARK_MAP_TILE_URL,
  ESRI_SATELLITE_ATTRIBUTION,
  ESRI_SATELLITE_MAX_ZOOM,
  ESRI_SATELLITE_TILE_URL,
  OSM_MAX_ZOOM,
} from '../../core/models/osm.model';
import { findActiveScheduleOverride, isOpenNow } from '../../core/models/working-hours.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { GeolocationService } from '../../core/services/geolocation.service';
import { LocationPromptService } from '../../core/services/location-prompt.service';
import { ClientBookingModalComponent } from '../../shared/components/client-booking-modal/client-booking-modal.component';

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

import { thumbnailUrl } from '../../core/services/supabase.service';

@Component({
  selector: 'app-client-explore',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon, ClientBookingModalComponent],
  templateUrl: './client-explore.page.html',
  styleUrls: ['./client-explore.page.scss'],
})
export class ClientExplorePage implements OnInit, OnDestroy {
  readonly thumbnailUrl = thumbnailUrl;
  @ViewChild('nearbyMap') nearbyMapHost?: ElementRef<HTMLDivElement>;

  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private ngZone = inject(NgZone);
  private appToast = inject(AppToastService);
  private geo = inject(GeolocationService);
  private locationPrompt = inject(LocationPromptService);
  store = inject(BarbershopStoreService);

  activeTab = signal<'shops' | 'barbers'>('shops');
  businessFilter = signal<'all' | BusinessType>('all');
  onlyWithStore = signal(false);
  viewMode = signal<'list' | 'map'>('list');
  mapStyle = signal<'street' | 'satellite'>('street');
  sortChoice = signal<'nearest' | 'fastest'>('nearest');
  sortBy = computed(() => this.hasRealLocation() ? this.sortChoice() : 'fastest');
  search = signal('');
  isLocating = signal(false);
  selectedShopId = signal<string | null>(null);
  isBookingOpen = signal(false);
  bookingBarberId = signal<string | null>(null);

  isEditingServicePreferences = signal(false);
  preferenceDraft = signal<string[]>([]);
  servicePreferences = computed(() => this.store.currentUser()?.preferredServiceCategories);
  serviceCategories = computed(() => [...new Set(this.store.barbers().flatMap((barber) =>
    barber.services.filter((service) => service.active && !service.deletedAt)
      .map((service) => service.category.trim()).filter(Boolean)
  ))].sort((left, right) => left.localeCompare(right, 'es')));

  editServicePreferences(): void {
    this.preferenceDraft.set(this.servicePreferences() ?? []);
    this.isEditingServicePreferences.set(true);
  }

  toggleServicePreference(category: string): void {
    this.preferenceDraft.update((draft) => draft.includes(category)
      ? draft.filter((value) => value !== category)
      : draft.length < 20 ? [...draft, category] : draft);
  }

  saveServicePreferences(values: string[]): void {
    this.store.setPreferredServiceCategories(values);
    this.isEditingServicePreferences.set(false);
  }

  matchesServicePreferences(barber: BarberProfile): boolean {
    const preferences = this.servicePreferences() ?? [];
    return barber.services.some((service) => service.active && !service.deletedAt
      && preferences.includes(service.category.trim()));
  }

  private map?: L.Map;
  private tileLayer?: L.TileLayer;
  private markersLayer?: L.LayerGroup;
  private userLayer?: L.LayerGroup;
  private hasFittedMap = false;
  private mapTimer?: ReturnType<typeof setTimeout>;

  hasRealLocation = computed(() => Boolean(this.geo.currentPosition()));
  trustedBarberId = computed(() => this.store.currentUser()?.trustedBarberId ?? null);

  referencePoint = computed<GeoPoint>(() => this.geo.currentPosition() ?? DEFAULT_REF_POINT);

  referenceLabel = computed(() =>
    this.hasRealLocation() ? 'Encuentra barberías, salones y estilistas' : 'Activa tu ubicación para ordenar por cercanía'
  );

  verticalBadge(shop: ShopItem): string {
    return getVerticalCopy(shop.businessType).verticalBadge;
  }

  hasStore(shopId?: string): boolean {
    return this.store.shopHasActiveStore(shopId);
  }

  openShopProfile(shopId: string): void {
    void this.router.navigate(['/client/shop', shopId]);
  }

  openShopStore(shopId: string): void {
    void this.router.navigate(['/client/store', shopId]);
  }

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
        if (this.businessFilter() !== 'all' && normalizeBusinessType(shop.businessType) !== this.businessFilter()) {
          return false;
        }
        if (this.onlyWithStore() && !this.store.shopHasActiveStore(shop.id)) {
          return false;
        }
        if (!q) return true;
        const barberHaystack = barbers
          .map((b) => `${b.name} ${b.specialty} ${b.services.map((s) => s.name).join(' ')}`)
          .join(' ');
        return `${shop.name} ${shop.district} ${shop.address} ${barberHaystack}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const preference = Number(b.barbers.some((barber) => this.matchesServicePreferences(barber)))
          - Number(a.barbers.some((barber) => this.matchesServicePreferences(barber)));
        if (preference) return preference;
        if (sortMode === 'fastest') {
          const availability = Number(b.isOpen && b.barbers.some((barber) => barber.isAvailable)) -
            Number(a.isOpen && a.barbers.some((barber) => barber.isAvailable));
          if (availability) return availability;
          if (a.waitMinutes !== b.waitMinutes) return a.waitMinutes - b.waitMinutes;
          if (!this.hasRealLocation()) return a.shop.name.localeCompare(b.shop.name, 'es');
        }
        return a.distanceMeters - b.distanceMeters;
      });
  });

  selectedShop = computed<ShopWithMeta | null>(() => {
    const list = this.sortedShops();
    if (list.length === 0) return null;
    const id = this.selectedShopId();
    return list.find((s) => s.shop.id === id) ?? list[0];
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
        const shop = this.store.getShopForBarber(barber.id);
        if (this.businessFilter() !== 'all' && normalizeBusinessType(shop?.businessType) !== this.businessFilter()) {
          return false;
        }
        if (this.onlyWithStore() && !this.store.shopHasActiveStore(barber.shopId)) {
          return false;
        }
        if (!q) return true;
        const srv = barber.services.map((s) => s.name).join(' ');
        return `${barber.name} ${barber.shopName} ${barber.district} ${barber.specialty} ${srv}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const preference = Number(this.matchesServicePreferences(b.barber)) - Number(this.matchesServicePreferences(a.barber));
        if (preference) return preference;
        if (sortMode === 'fastest') {
          const availability = Number(b.isOpen && b.barber.isAvailable) -
            Number(a.isOpen && a.barber.isAvailable);
          if (availability) return availability;
          if (a.waitMinutes !== b.waitMinutes) return a.waitMinutes - b.waitMinutes;
          if (!this.hasRealLocation()) return a.barber.name.localeCompare(b.barber.name, 'es');
        }
        return a.distanceMeters - b.distanceMeters;
      });
  });

  constructor() {
    effect(() => {
      const mode = this.viewMode();
      this.sortedShops();
      this.selectedShopId();
      this.referencePoint();
      if (mode === 'map' && this.map) {
        this.renderMapMarkers();
      }
    });
  }

  ngOnInit(): void {
    const qp = this.route.snapshot.queryParamMap;
    if (qp.get('tab') === 'barbers') {
      this.activeTab.set('barbers');
    }
    if (qp.get('view') === 'map') {
      this.setViewMode('map');
    }
    if (qp.get('locate') === '1' && !this.geo.currentPosition()) {
      void this.locateNow();
    }
  }

  ionViewDidEnter(): void {
    void this.store.loadStorefrontSummaries();
    if (this.viewMode() === 'map') this.scheduleMap();
  }

  ionViewWillLeave(): void {
    this.destroyMap();
  }

  ngOnDestroy(): void {
    this.destroyMap();
  }

  setViewMode(mode: 'list' | 'map'): void {
    if (this.viewMode() === mode && (mode === 'list' || this.map)) return;
    this.viewMode.set(mode);
    if (mode === 'list') {
      this.destroyMap();
    } else {
      this.scheduleMap();
    }
  }

  setMapStyle(style: 'street' | 'satellite'): void {
    if (this.mapStyle() === style) return;
    this.mapStyle.set(style);
    this.applyTileLayer();
  }

  waitLabel(waitMinutes: number, queueCount: number, isOpen = true): string {
    if (!isOpen) return 'Fuera de horario · Agenda próximo día';
    if (waitMinutes <= 0 || queueCount === 0) return 'Disponible ahora';
    return `~${waitMinutes} min · ${queueCount} en fila`;
  }

  barberMiniWait(barberId: string, isOpen = true): string {
    if (!isOpen) return 'Agenda';
    const info = this.store.estimateBarberWaitInfo(barberId);
    return info.queueCount === 0 ? 'Libre' : `~${info.waitMinutes}m`;
  }

  async openShopBooking(item: ShopWithMeta): Promise<void> {
    this.openShopProfile(item.shop.id);
  }

  async bookFastest(shopId?: string): Promise<void> {
    const pick = this.store.findFastestAvailableBarber(shopId);
    if (!pick) {
      await this.appToast.show('No hay barberos disponibles en este momento.');
      return;
    }
    this.bookBarber(pick.barber.id);
  }

  formatDist(meters: number): string {
    return meters >= 999_999 ? '—' : formatDistance(meters);
  }

  async locateNow(): Promise<void> {
    this.isLocating.set(true);
    try {
      await this.locationPrompt.requestCurrentLocationWithPrompt({ highAccuracy: false });
      const pos = this.geo.currentPosition();
      if (this.map && pos) {
        this.hasFittedMap = false;
        this.renderMapMarkers();
      }
    } finally {
      this.isLocating.set(false);
    }
  }

  isFavorite(barberId: string): boolean {
    return this.store.favoriteBarberIds().has(barberId);
  }

  async toggleFavorite(barber: BarberProfile): Promise<void> {
    const added = await this.store.toggleFavoriteBarber(barber.id);
    await this.appToast.show(
      added
        ? `${barber.name} agregado a tus favoritos`
        : `${barber.name} quitado de favoritos`
    );
  }

  bookBarber(barberId: string): void {
    this.bookingBarberId.set(barberId);
    this.isBookingOpen.set(true);
  }

  closeBookingModal(): void {
    this.isBookingOpen.set(false);
  }

  onBookingConfirmed(_appt: AppointmentItem): void {
    this.isBookingOpen.set(false);
    void this.router.navigateByUrl('/client/home');
  }

  private scheduleMap(): void {
    clearTimeout(this.mapTimer);
    this.mapTimer = setTimeout(() => this.initMap(), 80);
  }

  private destroyMap(): void {
    clearTimeout(this.mapTimer);
    this.map?.remove();
    this.map = undefined;
    this.tileLayer = undefined;
    this.markersLayer = undefined;
    this.userLayer = undefined;
    this.hasFittedMap = false;
  }

  private initMap(): void {
    const host = this.nearbyMapHost?.nativeElement;
    if (!host || this.viewMode() !== 'map') return;
    if (this.map) {
      this.map.invalidateSize();
      return;
    }
    const ref = this.referencePoint();
    this.map = L.map(host, {
      center: [ref.latitude, ref.longitude],
      zoom: 14,
      zoomControl: false,
      attributionControl: true,
    });
    this.map.attributionControl.setPrefix(false);
    this.applyTileLayer();
    this.renderMapMarkers();
    setTimeout(() => this.map?.invalidateSize(), 180);
  }

  private applyTileLayer(): void {
    if (!this.map) return;
    this.tileLayer?.remove();
    const isSat = this.mapStyle() === 'satellite';
    this.tileLayer = L.tileLayer(isSat ? ESRI_SATELLITE_TILE_URL : CLEAN_DARK_MAP_TILE_URL, {
      maxZoom: isSat ? ESRI_SATELLITE_MAX_ZOOM : OSM_MAX_ZOOM,
      attribution: isSat ? ESRI_SATELLITE_ATTRIBUTION : CLEAN_DARK_MAP_ATTRIBUTION,
    }).addTo(this.map);
    this.tileLayer.bringToBack();
  }

  private renderMapMarkers(): void {
    if (!this.map) return;
    this.markersLayer?.remove();
    this.userLayer?.remove();

    const shops = this.sortedShops();
    const selectedId = this.selectedShop()?.shop.id ?? null;
    const markers = L.layerGroup().addTo(this.map);
    const boundsPoints: L.LatLngExpression[] = [];

    for (const item of shops) {
      if (!Number.isFinite(item.shop.latitude) || !Number.isFinite(item.shop.longitude)) continue;
      boundsPoints.push([item.shop.latitude, item.shop.longitude]);
      const isSelected = item.shop.id === selectedId;
      const marker = L.circleMarker([item.shop.latitude, item.shop.longitude], {
        radius: isSelected ? 10 : 7,
        color: isSelected ? '#ffffff' : '#101113',
        weight: isSelected ? 2.5 : 2,
        fillColor: '#dab978',
        fillOpacity: isSelected ? 1 : 0.92,
      })
        .bindTooltip(`${item.shop.name} · ${item.shop.district}`, { direction: 'top' })
        .addTo(markers);

      marker.on('click', () => {
        this.ngZone.run(() => {
          this.selectedShopId.set(item.shop.id);
          this.map?.panTo([item.shop.latitude, item.shop.longitude], { animate: true });
        });
      });
    }
    this.markersLayer = markers;

    const live = this.geo.currentPosition();
    if (live) {
      boundsPoints.push([live.latitude, live.longitude]);
      const userGroup = L.layerGroup().addTo(this.map);
      L.circleMarker([live.latitude, live.longitude], {
        radius: 13,
        color: 'rgba(225, 29, 72, 0.35)',
        weight: 0,
        fillColor: '#e11d48',
        fillOpacity: 0.24,
      }).addTo(userGroup);
      L.circleMarker([live.latitude, live.longitude], {
        radius: 6,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#e11d48',
        fillOpacity: 1,
      }).addTo(userGroup);
      this.userLayer = userGroup;
    }

    if (!this.hasFittedMap && boundsPoints.length > 0) {
      if (boundsPoints.length === 1) {
        this.map.setView(boundsPoints[0], 15, { animate: false });
      } else {
        this.map.fitBounds(L.latLngBounds(boundsPoints), {
          padding: [44, 44],
          maxZoom: 15,
          animate: false,
        });
      }
      this.hasFittedMap = true;
    }
  }
}
