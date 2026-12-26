import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import * as L from 'leaflet';
import { GeoPoint, formatDistance } from '../../core/models/location.model';
import {
  CLEAN_DARK_MAP_ATTRIBUTION,
  CLEAN_DARK_MAP_TILE_URL,
  OSM_MAX_ZOOM,
} from '../../core/models/osm.model';
import { ArrivalSyncEvaluation, TravelMode } from '../../core/models/routing.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { ChatService } from '../../core/services/chat.service';
import { GeolocationService } from '../../core/services/geolocation.service';
import { LocationPromptService } from '../../core/services/location-prompt.service';
import { RouteSyncService } from '../../core/services/route-sync.service';
import { environment } from '../../../environments/environment';

const DEFAULT_MAP_CENTER: GeoPoint = { latitude: 18.4628, longitude: -69.9182 };

@Component({
  selector: 'app-client-arrival-map',
  standalone: true,
  imports: [CommonModule, RouterLink, IonContent, IonIcon],
  templateUrl: './client-arrival-map.page.html',
  styleUrls: ['./client-arrival-map.page.scss'],
})
export class ClientArrivalMapPage implements AfterViewInit, OnDestroy {
  @ViewChild('mapContainer') mapContainer?: ElementRef<HTMLDivElement>;

  private router = inject(Router);
  private appToast = inject(AppToastService);
  private chat = inject(ChatService);
  private locationPrompt = inject(LocationPromptService);
  store = inject(BarbershopStoreService);
  geo = inject(GeolocationService);
  routeSync = inject(RouteSyncService);

  private map?: L.Map;
  private routeLine?: L.Polyline;
  private altRouteLines: L.Polyline[] = [];
  private originMarker?: L.CircleMarker;
  private shopMarker?: L.CircleMarker;
  private shopHalo?: L.CircleMarker;
  private simTimer?: ReturnType<typeof setInterval>;
  private hasAutoPromptedLocation = false;
  private readonly isVisible = signal(false);
  private refreshSequence = 0;

  simulating = signal(false);
  readonly showDemoShortcuts = environment.showDemoShortcuts;

  activeAppointment = computed(() => this.store.clientActiveAppointment());

  targetShop = computed(() => {
    const appt = this.activeAppointment();
    return appt ? this.store.getShopForBarber(appt.barberId) : null;
  });

  destinationPoint = computed<GeoPoint | null>(() => {
    const shop = this.targetShop();
    if (shop) {
      return { latitude: shop.latitude, longitude: shop.longitude };
    }
    return null;
  });

  originPoint = computed<GeoPoint | null>(() =>
    this.geo.simulatedGeofencePoint() ?? this.geo.currentPosition()
  );

  routeEstimate = computed(() => {
    const origin = this.originPoint();
    const destination = this.destinationPoint();
    return origin && destination ? this.routeSync.estimateFor(origin, destination) : null;
  });

  arrivalEval = computed<ArrivalSyncEvaluation | null>(() => {
    const appt = this.activeAppointment();
    const route = this.routeEstimate();
    if (!appt || !route) {
      return null;
    }
    return this.routeSync.evaluateForAppointment(
      appt,
      this.store.getQueueForBarber(appt.barberId),
      route,
      this.targetShop()?.geofenceRadiusMeters ?? 250
    );
  });

  constructor() {
    effect(() => {
      if (!this.isVisible()) return;
      const origin = this.originPoint();
      const destination = this.destinationPoint();
      const mode = this.routeSync.travelMode();
      untracked(() => void this.refreshRoute(origin, destination, mode));
    });
  }

  stateChipLabel(state: ArrivalSyncEvaluation['state']): string {
    switch (state) {
      case 'arrived':
        return 'EN EL LOCAL';
      case 'wait':
        return 'A TIEMPO';
      case 'leave_now':
        return 'SAL AHORA';
      case 'late':
        return 'CON RETRASO';
    }
  }

  formatRadius(meters: number): string {
    return meters >= 1000 ? '1 km' : `${meters} m`;
  }

  ngAfterViewInit(): void {
    this.initMap();
  }

  ionViewDidEnter(): void {
    this.isVisible.set(true);
    setTimeout(() => this.map?.invalidateSize(), 120);
    if (this.targetShop() && !this.originPoint() && !this.hasAutoPromptedLocation) {
      this.hasAutoPromptedLocation = true;
      void this.locateUser(true);
    }
  }

  ionViewWillLeave(): void {
    this.isVisible.set(false);
    this.refreshSequence++;
    this.routeSync.cancelPendingRoute();
    this.stopSimulation();
  }

  ngOnDestroy(): void {
    this.stopSimulation();
    this.map?.remove();
    this.map = undefined;
  }

  selectMode(mode: TravelMode): void {
    this.routeSync.setTravelMode(mode);
  }

  selectAlternativeRoute(index: number): void {
    this.routeSync.selectRouteAlternative(index);
    const estimate = this.routeEstimate();
    const origin = this.originPoint();
    const destination = this.destinationPoint();
    if (!estimate || !origin || !destination) return;
    const appt = this.activeAppointment();
    if (appt && this.routeSync.shareEtaLive()) {
      this.store.updateClientLiveEta(appt.id, estimate.durationMinutes, estimate.distanceMeters, true);
    }
    this.drawOverlay(origin, destination, estimate.polyline);
  }

  kmText(meters: number): string {
    return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
  }

  async locateUser(silentIfDenied = false): Promise<void> {
    this.stopSimulation();
    this.geo.clearSimulatedGeofencePoint();
    await this.locationPrompt.requestCurrentLocationWithPrompt({ silentIfDenied });
  }

  recenterRoute(): void {
    if (!this.map || !this.routeLine) {
      return;
    }
    this.map.invalidateSize();
    const bounds = this.routeLine.getBounds();
    if (bounds.isValid()) {
      this.map.fitBounds(bounds.pad(0.24), { animate: true });
    }
  }

  openExternalNavigation(): void {
    const dest = this.destinationPoint();
    const orig = this.originPoint();
    if (!dest) return;
    const label = encodeURIComponent(this.targetShop()?.name || 'Barbería');
    const isAndroid = /android/i.test(navigator.userAgent);
    if (isAndroid) {
      const geoUrl = `geo:${dest.latitude},${dest.longitude}?q=${dest.latitude},${dest.longitude}(${label})`;
      const win = window.open(geoUrl, '_system');
      if (!win) {
        window.location.href = geoUrl;
      }
      return;
    }
    const osmUrl = orig
      ? `https://www.openstreetmap.org/directions?route=${orig.latitude}%2C${orig.longitude}%3B${dest.latitude}%2C${dest.longitude}`
      : `https://www.openstreetmap.org/?mlat=${dest.latitude}&mlon=${dest.longitude}#map=17/${dest.latitude}/${dest.longitude}`;
    window.open(osmUrl, '_blank', 'noopener');
  }

  toggleSimulation(): void {
    if (this.simulating()) {
      this.stopSimulation();
      return;
    }

    const start = this.originPoint() ?? DEFAULT_MAP_CENTER;
    const end = this.destinationPoint();
    if (!end) return;
    const steps = 10;
    let currentStep = 0;
    this.simulating.set(true);

    this.simTimer = setInterval(() => {
      currentStep += 1;
      const t = Math.min(1, currentStep / steps);
      const next: GeoPoint = {
        latitude: start.latitude + (end.latitude - start.latitude) * t,
        longitude: start.longitude + (end.longitude - start.longitude) * t,
      };
      this.geo.setSimulatedGeofencePoint(next);
      if (t >= 1) {
        this.stopSimulation();
      }
    }, 1200);
  }

  toggleShareEta(): void {
    const next = !this.routeSync.shareEtaLive();
    this.routeSync.setShareEtaLive(next);
    const appt = this.activeAppointment();
    const route = this.routeEstimate();
    if (appt) {
      this.store.updateClientLiveEta(
        appt.id,
        route?.durationMinutes ?? null,
        route?.distanceMeters ?? null,
        next
      );
    }
  }

  async notifyBarberInChat(): Promise<void> {
    const appt = this.activeAppointment();
    const user = this.store.currentUser();
    const ev = this.arrivalEval();
    if (!appt || !user) {
      await this.router.navigateByUrl('/client/home');
      return;
    }
    const text = ev?.isArrived
      ? 'Ya llegué al local.'
      : ev
        ? `Voy en camino, llego en aproximadamente ${ev.routeMinutes} min.`
        : 'Voy en camino.';
    this.chat.sendMessage({
      appointmentId: appt.id,
      senderId: user.id,
      senderName: user.name,
      senderRole: 'client',
      body: text,
    });
    await this.appToast.show('Aviso enviado al chat del turno');
    await this.router.navigateByUrl('/client/home');
  }

  distanceText(meters: number): string {
    return formatDistance(meters);
  }

  private stopSimulation(): void {
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = undefined;
    }
    this.simulating.set(false);
  }

  private initMap(): void {
    const host = this.mapContainer?.nativeElement;
    if (!host || this.map) {
      return;
    }
    const dest = this.destinationPoint() ?? DEFAULT_MAP_CENTER;
    this.map = L.map(host, {
      center: [dest.latitude, dest.longitude],
      zoom: 14,
      zoomControl: false,
      attributionControl: true,
    });
    this.map.attributionControl.setPrefix(false);

    L.tileLayer(CLEAN_DARK_MAP_TILE_URL, {
      maxZoom: OSM_MAX_ZOOM,
      attribution: CLEAN_DARK_MAP_ATTRIBUTION,
    }).addTo(this.map);
  }

  private async refreshRoute(origin: GeoPoint | null, dest: GeoPoint | null, mode: TravelMode): Promise<void> {
    const sequence = ++this.refreshSequence;
    this.clearRouteOverlay();
    if (!origin || !dest) {
      if (dest) this.map?.setView([dest.latitude, dest.longitude], 14);
      const appt = this.activeAppointment();
      if (appt && (appt.clientEtaMinutes != null || appt.clientDistanceMeters != null)) {
        this.store.updateClientLiveEta(appt.id, null, null, this.routeSync.shareEtaLive());
      }
      return;
    }
    const estimate = this.routeSync.estimateFor(origin, dest) ?? await this.routeSync.fetchRoute(origin, dest, mode);
    if (sequence !== this.refreshSequence || !this.isVisible()) return;

    const appt = this.activeAppointment();
    if (appt && this.routeSync.shareEtaLive()) {
      this.store.updateClientLiveEta(appt.id, estimate.durationMinutes, estimate.distanceMeters, true);
    }

    this.drawOverlay(origin, dest, estimate.polyline);
  }

  private clearRouteOverlay(): void {
    this.routeLine?.remove();
    this.routeLine = undefined;
    for (const alt of this.altRouteLines) alt.remove();
    this.altRouteLines = [];
    this.originMarker?.remove();
    this.shopMarker?.remove();
    this.shopHalo?.remove();
  }

  private drawOverlay(origin: GeoPoint, dest: GeoPoint, polyline: GeoPoint[]): void {
    if (!this.map) return;
    this.clearRouteOverlay();

    const selectedIdx = this.routeSync.selectedRouteIndex();
    const alts = this.routeSync.routeAlternatives();
    alts.forEach((alt, idx) => {
      if (idx === selectedIdx) return;
      const altCoords: L.LatLngExpression[] = alt.polyline.map((pt) => [pt.latitude, pt.longitude]);
      const line = L.polyline(altCoords, {
        color: '#8f96a3',
        weight: 4,
        opacity: 0.55,
        dashArray: '6 8',
      }).addTo(this.map!);
      this.altRouteLines.push(line);
    });

    const latLngs: L.LatLngExpression[] = polyline.map((pt) => [pt.latitude, pt.longitude]);
    this.routeLine = L.polyline(latLngs, {
      color: this.routeSync.travelMode() === 'walking' ? '#8ed2ae' : '#3b82f6',
      weight: 5,
      opacity: 0.94,
    }).addTo(this.map);

    this.originMarker = L.circleMarker([origin.latitude, origin.longitude], {
      radius: 8,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '#3b82f6',
      fillOpacity: 1,
    }).addTo(this.map);

    this.shopHalo = L.circleMarker([dest.latitude, dest.longitude], {
      radius: 15,
      color: '#ff3b5c',
      weight: 1.5,
      fillColor: '#ff3b5c',
      fillOpacity: 0.25,
    }).addTo(this.map);

    this.shopMarker = L.circleMarker([dest.latitude, dest.longitude], {
      radius: 8.5,
      color: '#ffffff',
      weight: 3,
      fillColor: '#ff2d55',
      fillOpacity: 1,
    }).addTo(this.map);

    const allPts: L.LatLngExpression[] = [
      [origin.latitude, origin.longitude],
      [dest.latitude, dest.longitude],
      ...latLngs,
    ];
    const bounds = L.latLngBounds(allPts);
    if (bounds.isValid()) {
      this.map.fitBounds(bounds.pad(0.22));
    }
  }
}
