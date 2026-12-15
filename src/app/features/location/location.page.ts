import {
  AfterViewInit,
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
  IonRange,
  IonSegment,
  IonSegmentButton,
  IonToggle,
  ToastController,
} from '@ionic/angular/standalone';
import * as L from 'leaflet';
import {
  DEFAULT_GEOFENCE_ZONES,
  GeoPoint,
  GeoReading,
  GeofenceZone,
  buildGeofenceWalkWaypoints,
  formatCoord,
  formatDistance,
  isValidGeoPoint,
} from '../../core/models/location.model';
import { GeolocationService } from '../../core/services/geolocation.service';
import { MotionSensorService } from '../../core/services/motion-sensor.service';

interface MapBannerState {
  code: string;
  title: string;
  message: string;
  actionLabel: string;
  isPermission: boolean;
  dismissible: boolean;
}

@Component({
  selector: 'app-location',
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
    IonRange,
    IonSegment,
    IonSegmentButton,
    IonToggle,
  ],
  templateUrl: './location.page.html',
  styleUrls: ['./location.page.scss'],
})
export class LocationPage implements OnInit, AfterViewInit, OnDestroy {
  geo = inject(GeolocationService);
  motion = inject(MotionSensorService);
  private toastCtrl = inject(ToastController);
  private ngZone = inject(NgZone);

  @ViewChild('mapContainer') mapContainer?: ElementRef<HTMLDivElement>;

  readonly presetZones = DEFAULT_GEOFENCE_ZONES;

  activeTab = signal<'gps' | 'geofence' | 'sensors'>('gps');
  tapMapSetsGeofence = signal<boolean>(false);
  showManualCoords = signal<boolean>(false);
  shakeToRefreshGps = signal<boolean>(true);
  isSimulatingWalk = signal<boolean>(false);
  manualLatInput = signal<string>('');
  manualLngInput = signal<string>('');

  recentTrackReadings = computed<GeoReading[]>(() =>
    this.geo.trackPath().slice(-3).reverse()
  );

  bannerState = computed<MapBannerState | null>(() => {
    const err = this.geo.lastError();
    if (err) {
      const isPermission = err.code === 'PERMISSION_DENIED';
      return {
        code: err.code,
        title: err.title,
        message: err.guidance,
        actionLabel: isPermission ? 'Activar permisos' : 'Reintentar',
        isPermission,
        dismissible: true,
      };
    }

    const perm = this.geo.permissionState();
    if (perm === 'denied' || perm === 'prompt' || perm === 'prompt-with-rationale') {
      return {
        code: 'PERMISOS',
        title:
          perm === 'denied'
            ? 'Permiso de ubicación denegado'
            : 'Permiso de ubicación requerido',
        message: 'Activa el permiso para fijar tu posición GPS en el mapa.',
        actionLabel: 'Activar permisos',
        isPermission: true,
        dismissible: false,
      };
    }

    return null;
  });

  sensorStatusText = computed(() => {
    switch (this.motion.sensorStatus()) {
      case 'listening':
        return 'Recibiendo datos en tiempo real';
      case 'waiting_data':
        return 'Esperando eventos de hardware';
      case 'denied':
        return 'Permiso de movimiento denegado';
      case 'unsupported':
        return 'Sensores no disponibles';
      case 'error':
        return 'Error de sensores';
      default:
        return 'Detenido';
    }
  });

  private map?: L.Map;
  private userMarker?: L.Marker;
  private accuracyCircle?: L.Circle;
  private geofenceMarker?: L.Marker;
  private geofenceCircle?: L.Circle;
  private trackPolyline?: L.Polyline;
  private simMarker?: L.Marker;
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private isDraggingSimMarker = false;
  private lastSimPopupHtml = '';
  private hasAutoCentered = false;
  private lastNotifiedTransitionId: string | null = null;
  private lastGeofencePopupHtml = '';

  constructor() {
    effect(() => {
      const zone = this.geo.geofenceZone();
      if (zone) {
        this.manualLatInput.set(zone.center.latitude.toFixed(6));
        this.manualLngInput.set(zone.center.longitude.toFixed(6));
      }
      this.syncGeofenceLayer();
    });

    effect(() => {
      this.geo.currentPosition();
      this.geo.trackPath();
      this.geo.geofenceEvaluation();
      this.syncUserAndTrackLayers();
      this.syncGeofenceLayer();
    });

    effect(() => {
      this.geo.simulatedGeofencePoint();
      this.geo.geofenceZone();
      this.geo.geofenceEvaluation();
      this.activeTab();
      this.syncSimulatedPointLayer();
    });

    effect(() => {
      const transition = this.geo.lastTransition();
      if (!transition || transition.id === this.lastNotifiedTransitionId) {
        return;
      }
      this.lastNotifiedTransitionId = transition.id;
      const msg =
        transition.type === 'enter'
          ? `Entraste a ${transition.zoneName} (${formatDistance(transition.distanceMeters)})`
          : `Saliste de ${transition.zoneName} (${formatDistance(transition.distanceMeters)})`;
      void this.showToast(msg, transition.type === 'enter' ? 'success' : 'warning');
    });
  }

  async ngOnInit(): Promise<void> {
    const state = await this.geo.refreshPermissionStatus();
    if (state === 'granted' && !this.geo.currentPosition()) {
      const reading = await this.geo.getCurrentLocation(true);
      if (reading) {
        this.centerOnUser(true);
      }
    }
  }

  ngAfterViewInit(): void {
    this.initMap();
  }

  ionViewDidEnter(): void {
    this.scheduleMapResize();
  }

  ngOnDestroy(): void {
    this.stopGeofenceSimulation();
    this.map?.remove();
    this.map = undefined;
  }

  onTabChange(event: CustomEvent<{ value?: string | number }>): void {
    const value = event.detail.value;
    if (value === 'gps' || value === 'geofence' || value === 'sensors') {
      this.activeTab.set(value);
      if (value !== 'sensors') {
        this.scheduleMapResize();
      }
    }
  }

  async onRequestPermissions(): Promise<void> {
    const ok = await this.geo.requestLocationPermissions();
    if (ok) {
      await this.showToast('Permiso de ubicación concedido.', 'success');
      const reading = await this.geo.getCurrentLocation(true);
      if (reading) {
        this.centerOnUser(true);
      }
    } else {
      await this.showToast('Permiso de ubicación no concedido.', 'danger');
    }
  }

  async onMyLocationTap(): Promise<void> {
    if (this.geo.currentPosition()) {
      this.centerOnUser(true);
    }
    if (this.geo.isLocating()) {
      return;
    }
    const reading = await this.geo.getCurrentLocation(true);
    if (reading) {
      this.centerOnUser(true);
    } else if (this.geo.lastError()) {
      await this.showToast(this.geo.lastError()!.title, 'danger');
    }
  }

  async onBannerAction(): Promise<void> {
    const banner = this.bannerState();
    if (!banner) {
      return;
    }
    if (banner.isPermission) {
      await this.onRequestPermissions();
      return;
    }
    await this.onMyLocationTap();
  }

  async onToggleTracking(): Promise<void> {
    if (this.geo.isTracking()) {
      await this.geo.stopTracking();
      await this.showToast('Rastreo continuo detenido.', 'medium');
      return;
    }

    const started = await this.geo.startTracking(true);
    if (started) {
      await this.showToast('Rastreo continuo watchPosition() activo.', 'success');
    } else if (this.geo.lastError()) {
      await this.showToast(this.geo.lastError()!.title, 'danger');
    }
  }

  onClearTrack(): void {
    this.geo.clearTrack();
    void this.showToast('Ruta de rastreo limpiada.', 'medium');
  }

  centerOnUser(force = false): void {
    const pos = this.geo.currentPosition();
    if (!this.map || !pos) {
      return;
    }
    const currentZoom = this.map.getZoom();
    const targetZoom = force ? Math.max(currentZoom, 17) : currentZoom;
    this.map.setView([pos.latitude, pos.longitude], targetZoom, { animate: true });
  }

  centerOnGeofence(): void {
    const zone = this.geo.geofenceZone();
    if (!this.map || !zone) {
      return;
    }
    this.syncGeofenceLayer();
    const bounds = L.latLng(zone.center.latitude, zone.center.longitude)
      .toBounds(zone.radiusMeters * 2)
      .pad(0.35);
    this.map.fitBounds(bounds, { animate: true });
  }

  onDeleteGeofencePoint(): void {
    this.stopGeofenceSimulation();
    this.map?.closePopup();
    this.geo.clearGeofenceZone();
    this.syncGeofenceLayer();
    void this.showToast('Punto eliminado del mapa.', 'medium');
  }

  onToggleGeofenceSimulation(): void {
    if (this.isSimulatingWalk()) {
      this.stopGeofenceSimulation();
      return;
    }

    const zone = this.geo.geofenceZone();
    if (!zone) {
      void this.showToast('Selecciona o crea una zona primero.', 'warning');
      return;
    }

    const waypoints = buildGeofenceWalkWaypoints(zone, 16);
    if (this.map && waypoints.length >= 2) {
      const bounds = L.latLngBounds(
        waypoints.map((p) => [p.latitude, p.longitude] as L.LatLngExpression)
      ).pad(0.25);
      this.map.fitBounds(bounds, { animate: true });
    }

    this.isSimulatingWalk.set(true);

    let idx = 0;
    this.geo.setSimulatedGeofencePoint(waypoints[idx]);
    idx += 1;

    this.simTimer = setInterval(() => {
      this.ngZone.run(() => {
        if (idx >= waypoints.length) {
          this.stopGeofenceSimulation();
          return;
        }
        this.geo.setSimulatedGeofencePoint(waypoints[idx]);
        idx += 1;
      });
    }, 700);
  }

  stopGeofenceSimulation(): void {
    if (this.simTimer !== null) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
    this.isSimulatingWalk.set(false);
  }

  onClearSimulatedPoint(): void {
    this.stopGeofenceSimulation();
    this.map?.closePopup();
    this.geo.clearSimulatedGeofencePoint();
    this.syncSimulatedPointLayer();
    void this.showToast('Evaluando nuevamente con GPS real.', 'medium');
  }

  onSelectPresetZone(zone: GeofenceZone): void {
    this.geo.setGeofenceZone(zone);
    this.centerOnGeofence();
  }

  onUseCurrentLocationAsGeofence(): void {
    const pos = this.geo.currentPosition();
    if (!pos) {
      void this.showToast('Primero obtén tu ubicación GPS actual.', 'warning');
      return;
    }
    this.geo.setGeofenceCenter(
      { latitude: pos.latitude, longitude: pos.longitude },
      'Mi ubicación actual',
      `Centro GPS (±${Math.round(pos.accuracy)} m)`
    );
    this.centerOnGeofence();
  }

  onRangeRadiusChange(event: CustomEvent<{ value: number | { lower: number; upper: number } }>): void {
    const val = event.detail.value;
    if (typeof val === 'number') {
      this.geo.setGeofenceRadius(val);
    }
  }

  onApplyManualGeofence(): void {
    const lat = Number(this.manualLatInput());
    const lng = Number(this.manualLngInput());
    if (!isValidGeoPoint(lat, lng)) {
      void this.showToast('Coordenadas inválidas. Lat [-90, 90], Lng [-180, 180].', 'danger');
      return;
    }
    this.geo.setGeofenceCenter(
      { latitude: lat, longitude: lng },
      'Geocerca manual',
      `${lat.toFixed(4)}, ${lng.toFixed(4)}`
    );
    this.centerOnGeofence();
  }

  async onToggleSensors(): Promise<void> {
    if (this.motion.isActive()) {
      await this.motion.stopListening();
      await this.showToast('Sensores detenidos.', 'medium');
      return;
    }

    const started = await this.motion.startListening(() => {
      if (this.shakeToRefreshGps()) {
        void this.showToast('Sacudida detectada · Actualizando GPS...', 'warning');
        void this.geo.getCurrentLocation(true);
      } else {
        void this.showToast('Sacudida detectada por acelerómetro.', 'medium');
      }
    });

    if (started) {
      await this.showToast('Acelerómetro y giroscopio activos.', 'success');
    } else if (this.motion.lastError()) {
      await this.showToast(this.motion.lastError()!, 'danger');
    }
  }

  onShakeThresholdChange(event: CustomEvent<{ value: number | { lower: number; upper: number } }>): void {
    const val = event.detail.value;
    if (typeof val === 'number') {
      this.motion.setShakeThreshold(val);
    }
  }

  fmtCoord(value: number | null | undefined, digits = 6): string {
    return typeof value === 'number' ? formatCoord(value, digits) : '—';
  }

  fmtDist(meters: number | null | undefined): string {
    return typeof meters === 'number' ? formatDistance(meters) : '—';
  }

  fmtTime(timestamp: number | null | undefined): string {
    if (!timestamp) {
      return '—';
    }
    return new Date(timestamp).toLocaleTimeString('es-DO', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  axisPercent(value: number, maxAbs = 20): number {
    if (!Number.isFinite(value)) {
      return 0;
    }
    return Math.min(100, Math.round((Math.abs(value) / maxAbs) * 100));
  }

  tiltOffsetPx(angleDeg: number | undefined): number {
    if (typeof angleDeg !== 'number' || !Number.isFinite(angleDeg)) {
      return 0;
    }
    const clamped = Math.max(-45, Math.min(45, angleDeg));
    return Math.round((clamped / 45) * 34);
  }

  private initMap(): void {
    if (this.map || !this.mapContainer?.nativeElement) {
      return;
    }

    const initialCenter =
      this.geo.geofenceZone()?.center ?? DEFAULT_GEOFENCE_ZONES[0].center;
    const map = L.map(this.mapContainer.nativeElement, {
      center: [initialCenter.latitude, initialCenter.longitude],
      zoom: 15,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    L.DomEvent.on(map.getContainer(), 'click', (domEv) => {
      const target = domEv.target as HTMLElement | null;
      if (target?.closest('[data-action="delete-geofence"]')) {
        L.DomEvent.stop(domEv);
        this.ngZone.run(() => {
          this.onDeleteGeofencePoint();
        });
        return;
      }
      if (target?.closest('[data-action="delete-sim-point"]')) {
        L.DomEvent.stop(domEv);
        this.ngZone.run(() => {
          this.onClearSimulatedPoint();
        });
      }
    });

    map.on('click', (ev: L.LeafletMouseEvent) => {
      if (this.activeTab() !== 'geofence' || !this.tapMapSetsGeofence()) {
        return;
      }
      this.ngZone.run(() => {
        const existing = this.geo.geofenceZone();
        if (existing) {
          const markerPoint = map.latLngToContainerPoint([
            existing.center.latitude,
            existing.center.longitude,
          ]);
          if (ev.containerPoint.distanceTo(markerPoint) <= 40) {
            this.geofenceMarker?.openPopup();
            return;
          }
        }

        this.geo.setGeofenceCenter(
          { latitude: ev.latlng.lat, longitude: ev.latlng.lng },
          'Punto en el mapa',
          `${ev.latlng.lat.toFixed(4)}, ${ev.latlng.lng.toFixed(4)}`
        );
        this.syncGeofenceLayer();
        this.geofenceMarker?.openPopup();
        void this.showToast('Centro de geocerca actualizado desde el mapa.', 'success');
      });
    });

    this.map = map;
    this.syncGeofenceLayer();
    this.syncUserAndTrackLayers();
    this.scheduleMapResize();
  }

  private scheduleMapResize(): void {
    setTimeout(() => {
      this.map?.invalidateSize();
    }, 180);
  }

  private syncUserAndTrackLayers(): void {
    if (!this.map) {
      return;
    }

    const pos = this.geo.currentPosition();
    const path = this.geo.trackPath();
    const latLngs: L.LatLngExpression[] = path.map((p) => [p.latitude, p.longitude]);

    if (latLngs.length >= 2) {
      if (!this.trackPolyline) {
        this.trackPolyline = L.polyline(latLngs, {
          color: '#2563eb',
          weight: 4,
          opacity: 0.9,
        }).addTo(this.map);
      } else {
        this.trackPolyline.setLatLngs(latLngs);
      }
    } else if (this.trackPolyline) {
      this.trackPolyline.remove();
      this.trackPolyline = undefined;
    }

    if (!pos) {
      this.userMarker?.remove();
      this.userMarker = undefined;
      this.accuracyCircle?.remove();
      this.accuracyCircle = undefined;
      return;
    }

    const coords: L.LatLngExpression = [pos.latitude, pos.longitude];
    const popupHtml = `
      <div class="pj-map-popup">
        <strong>Tu posición GPS</strong><br />
        Lat: ${formatCoord(pos.latitude, 6)}<br />
        Lng: ${formatCoord(pos.longitude, 6)}<br />
        Precisión: ±${Math.round(pos.accuracy)} m
      </div>
    `;

    if (!this.userMarker) {
      const icon = L.divIcon({
        className: 'pj-user-div-icon',
        html: '<span class="pj-user-pulse"></span><span class="pj-user-dot"></span>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      this.userMarker = L.marker(coords, { icon }).addTo(this.map).bindPopup(popupHtml);
    } else {
      this.userMarker.setLatLng(coords).setPopupContent(popupHtml);
    }

    const safeRadius = Math.max(5, pos.accuracy || 5);
    if (!this.accuracyCircle) {
      this.accuracyCircle = L.circle(coords, {
        radius: safeRadius,
        color: '#2563eb',
        weight: 1.5,
        fillColor: '#3b82f6',
        fillOpacity: 0.14,
      }).addTo(this.map);
    } else {
      this.accuracyCircle.setLatLng(coords).setRadius(safeRadius);
    }

    if ((this.geo.isTracking() && this.activeTab() === 'gps') || !this.hasAutoCentered) {
      this.hasAutoCentered = true;
      this.map.panTo(coords, { animate: true });
    }
  }

  private syncGeofenceLayer(): void {
    if (!this.map) {
      return;
    }

    const zone = this.geo.geofenceZone();
    if (!zone) {
      this.geofenceMarker?.remove();
      this.geofenceMarker = undefined;
      this.geofenceCircle?.remove();
      this.geofenceCircle = undefined;
      this.lastGeofencePopupHtml = '';
      return;
    }

    const evalResult = this.geo.geofenceEvaluation();
    const center: L.LatLngExpression = [zone.center.latitude, zone.center.longitude];
    const strokeColor = !evalResult
      ? '#dab978'
      : evalResult.isInside
        ? '#8ed2ae'
        : '#e26d6d';

    const popupHtml = `
      <div class="pj-map-popup">
        <strong>${zone.name}</strong><br />
        Radio: ${formatDistance(zone.radiusMeters)}<br />
        ${
          evalResult
            ? `Distancia: ${formatDistance(evalResult.distanceMeters)} (${evalResult.isInside ? 'Dentro' : 'Fuera'})`
            : 'Sin lectura GPS aún'
        }
        <div class="pj-popup-actions">
          <button type="button" class="pj-popup-del-btn" data-action="delete-geofence">Eliminar punto</button>
        </div>
      </div>
    `;

    if (!this.geofenceMarker) {
      const icon = L.divIcon({
        className: 'pj-geofence-div-icon',
        html: '<span class="pj-geofence-pin"></span>',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      this.lastGeofencePopupHtml = popupHtml;
      this.geofenceMarker = L.marker(center, { icon }).addTo(this.map).bindPopup(popupHtml);
    } else {
      this.geofenceMarker.setLatLng(center);
      if (popupHtml !== this.lastGeofencePopupHtml) {
        this.lastGeofencePopupHtml = popupHtml;
        this.geofenceMarker.setPopupContent(popupHtml);
      }
    }

    if (!this.geofenceCircle) {
      this.geofenceCircle = L.circle(center, {
        radius: zone.radiusMeters,
        color: strokeColor,
        weight: 2,
        dashArray: '6 4',
        fillColor: strokeColor,
        fillOpacity: 0.14,
      }).addTo(this.map);
    } else {
      this.geofenceCircle.setLatLng(center).setRadius(zone.radiusMeters).setStyle({
        color: strokeColor,
        fillColor: strokeColor,
      });
    }
  }

  private syncSimulatedPointLayer(): void {
    if (!this.map) {
      return;
    }

    const pt = this.geo.simulatedGeofencePoint();
    if (this.activeTab() !== 'geofence' || !pt) {
      this.simMarker?.remove();
      this.simMarker = undefined;
      this.lastSimPopupHtml = '';
      return;
    }

    const evalResult = this.geo.geofenceEvaluation();
    const coords: L.LatLngExpression = [pt.latitude, pt.longitude];
    const popupHtml = `
      <div class="pj-map-popup">
        <strong>Punto simulado (arrastrable)</strong><br />
        ${formatCoord(pt.latitude, 5)}, ${formatCoord(pt.longitude, 5)}<br />
        ${
          evalResult
            ? `Distancia: ${formatDistance(evalResult.distanceMeters)} (${evalResult.isInside ? 'Dentro' : 'Fuera'})`
            : 'Sin zona activa'
        }
        <div class="pj-popup-actions">
          <button type="button" class="pj-popup-del-btn" data-action="delete-sim-point">Quitar punto de prueba</button>
        </div>
      </div>
    `;

    if (!this.simMarker) {
      const icon = L.divIcon({
        className: 'pj-sim-div-icon',
        html: '<span class="pj-sim-ring"></span><span class="pj-sim-dot"></span>',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      this.lastSimPopupHtml = popupHtml;
      const marker = L.marker(coords, {
        icon,
        draggable: true,
        zIndexOffset: 300,
      })
        .addTo(this.map)
        .bindPopup(popupHtml);

      marker.on('dragstart', () => {
        this.isDraggingSimMarker = true;
        this.ngZone.run(() => {
          this.stopGeofenceSimulation();
        });
      });
      marker.on('drag', () => {
        this.ngZone.run(() => {
          const ll = marker.getLatLng();
          this.geo.setSimulatedGeofencePoint({ latitude: ll.lat, longitude: ll.lng });
        });
      });
      marker.on('dragend', () => {
        this.isDraggingSimMarker = false;
        this.ngZone.run(() => {
          const ll = marker.getLatLng();
          this.geo.setSimulatedGeofencePoint({ latitude: ll.lat, longitude: ll.lng });
        });
      });

      this.simMarker = marker;
    } else {
      if (!this.isDraggingSimMarker) {
        this.simMarker.setLatLng(coords);
      }
      if (popupHtml !== this.lastSimPopupHtml) {
        this.lastSimPopupHtml = popupHtml;
        this.simMarker.setPopupContent(popupHtml);
      }
    }
  }

  private async showToast(
    message: string,
    color: 'success' | 'warning' | 'danger' | 'medium'
  ): Promise<void> {
    const toast = await this.toastCtrl.create({
      message,
      duration: 2400,
      position: 'top',
      color,
    });
    await toast.present();
  }
}
