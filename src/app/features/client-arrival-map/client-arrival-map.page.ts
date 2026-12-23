import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon, ToastController } from '@ionic/angular/standalone';
import * as L from 'leaflet';
import { GeoPoint, formatDistance } from '../../core/models/location.model';
import { ArrivalSyncEvaluation, TravelMode } from '../../core/models/routing.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { ChatService } from '../../core/services/chat.service';
import { GeolocationService } from '../../core/services/geolocation.service';
import { RouteSyncService } from '../../core/services/route-sync.service';

const DEFAULT_CLIENT_ORIGIN: GeoPoint = { latitude: 18.4628, longitude: -69.9182 };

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
  private toastCtrl = inject(ToastController);
  private chat = inject(ChatService);
  store = inject(BarbershopStoreService);
  geo = inject(GeolocationService);
  routeSync = inject(RouteSyncService);

  private map?: L.Map;
  private routeLine?: L.Polyline;
  private originMarker?: L.CircleMarker;
  private shopMarker?: L.CircleMarker;
  private simTimer?: ReturnType<typeof setInterval>;

  simulating = signal(false);

  activeAppointment = computed(() => this.store.clientActiveAppointment());

  targetShop = computed(() => {
    const appt = this.activeAppointment();
    if (appt) {
      return this.store.getShopForBarber(appt.barberId);
    }
    const trusted = this.store.trustedBarber();
    if (trusted) {
      return this.store.getShopForBarber(trusted.id);
    }
    return this.store.shops()[0] ?? null;
  });

  destinationPoint = computed<GeoPoint>(() => {
    const shop = this.targetShop();
    if (shop) {
      return { latitude: shop.latitude, longitude: shop.longitude };
    }
    return { latitude: 18.4721, longitude: -69.9396 };
  });

  originPoint = computed<GeoPoint>(() => {
    const sim = this.geo.simulatedGeofencePoint();
    if (sim) {
      return sim;
    }
    const pos = this.geo.currentPosition();
    if (pos) {
      return { latitude: pos.latitude, longitude: pos.longitude };
    }
    return DEFAULT_CLIENT_ORIGIN;
  });

  arrivalEval = computed<ArrivalSyncEvaluation | null>(() => {
    const appt = this.activeAppointment();
    const route = this.routeSync.routeEstimate();
    if (!appt || !route) {
      return null;
    }
    return this.routeSync.evaluateForAppointment(
      appt,
      this.store.getQueueForBarber(appt.barberId),
      route
    );
  });

  ngAfterViewInit(): void {
    this.initMap();
    void this.refreshRoute();
  }

  ionViewDidEnter(): void {
    setTimeout(() => this.map?.invalidateSize(), 120);
  }

  ngOnDestroy(): void {
    this.stopSimulation();
    this.map?.remove();
    this.map = undefined;
  }

  async selectMode(mode: TravelMode): Promise<void> {
    this.routeSync.setTravelMode(mode);
    await this.refreshRoute();
  }

  async locateUser(): Promise<void> {
    this.stopSimulation();
    this.geo.clearSimulatedGeofencePoint();
    await this.geo.getCurrentLocation();
    await this.refreshRoute();
  }

  toggleSimulation(): void {
    if (this.simulating()) {
      this.stopSimulation();
      return;
    }

    const start = this.originPoint();
    const end = this.destinationPoint();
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
      void this.refreshRoute();
      if (t >= 1) {
        this.stopSimulation();
      }
    }, 1200);
  }

  toggleShareEta(): void {
    const next = !this.routeSync.shareEtaLive();
    this.routeSync.setShareEtaLive(next);
    const appt = this.activeAppointment();
    const route = this.routeSync.routeEstimate();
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
      : `Voy en camino, llego en ${ev?.routeMinutes ?? 10} min.`;
    this.chat.sendMessage({
      appointmentId: appt.id,
      senderId: user.id,
      senderName: user.name,
      senderRole: 'client',
      body: text,
    });
    const t = await this.toastCtrl.create({
      message: 'Aviso enviado al chat del turno',
      duration: 2000,
      position: 'top',
      color: 'dark',
    });
    await t.present();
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
    const dest = this.destinationPoint();
    this.map = L.map(host, {
      center: [dest.latitude, dest.longitude],
      zoom: 14,
      zoomControl: false,
      attributionControl: false,
    });

    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 19,
    }).addTo(this.map);
  }

  private async refreshRoute(): Promise<void> {
    const origin = this.originPoint();
    const dest = this.destinationPoint();
    const estimate = await this.routeSync.fetchRoute(origin, dest, this.routeSync.travelMode());

    const appt = this.activeAppointment();
    if (appt && this.routeSync.shareEtaLive()) {
      this.store.updateClientLiveEta(appt.id, estimate.durationMinutes, estimate.distanceMeters, true);
    }

    this.drawOverlay(origin, dest, estimate.polyline);
  }

  private drawOverlay(origin: GeoPoint, dest: GeoPoint, polyline: GeoPoint[]): void {
    if (!this.map) {
      return;
    }
    this.routeLine?.remove();
    this.originMarker?.remove();
    this.shopMarker?.remove();

    const latLngs: L.LatLngExpression[] = polyline.map((pt) => [pt.latitude, pt.longitude]);
    this.routeLine = L.polyline(latLngs, {
      color: '#3b82f6',
      weight: 5,
      opacity: 0.92,
    }).addTo(this.map);

    this.originMarker = L.circleMarker([origin.latitude, origin.longitude], {
      radius: 8,
      color: '#f7f4ec',
      weight: 2,
      fillColor: '#3b82f6',
      fillOpacity: 1,
    }).addTo(this.map);

    this.shopMarker = L.circleMarker([dest.latitude, dest.longitude], {
      radius: 9,
      color: '#101113',
      weight: 2,
      fillColor: '#dab978',
      fillOpacity: 1,
    }).addTo(this.map);

    const bounds = this.routeLine.getBounds();
    if (bounds.isValid()) {
      this.map.fitBounds(bounds, { padding: [46, 46] });
    }
  }
}
