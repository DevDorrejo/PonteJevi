import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon, IonModal } from '@ionic/angular/standalone';
import * as L from 'leaflet';
import {
  ESRI_SATELLITE_ATTRIBUTION,
  ESRI_SATELLITE_MAX_ZOOM,
  ESRI_SATELLITE_TILE_URL,
  NearbyLandmark,
  OSM_MAX_ZOOM,
  OSM_TILE_ATTRIBUTION,
  OSM_TILE_URL,
  OsmPlaceResult,
  openExternalNavigationApp,
} from '../../../core/models/osm.model';
import { GeolocationService } from '../../../core/services/geolocation.service';
import { LocationPromptService } from '../../../core/services/location-prompt.service';
import { OsmGeocodingService } from '../../../core/services/osm-geocoding.service';

export interface ShopLocationChange {
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
  address?: string;
  district?: string;
  fromSearch?: boolean;
}

@Component({
  selector: 'app-shop-location-picker',
  standalone: true,
  imports: [CommonModule, FormsModule, IonIcon, IonModal],
  templateUrl: './shop-location-picker.component.html',
  styleUrls: ['./shop-location-picker.component.scss'],
})
export class ShopLocationPickerComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('pickerMap') pickerMap?: ElementRef<HTMLDivElement>;
  @ViewChild('expandedMap') expandedMap?: ElementRef<HTMLDivElement>;

  private geo = inject(GeolocationService);
  private locationPrompt = inject(LocationPromptService);
  private osm = inject(OsmGeocodingService);

  @Input() latitude = 18.4721;
  @Input() longitude = -69.9396;
  @Input() geofenceRadiusMeters = 250;
  @Input() showGeofence = true;
  @Input() title = 'UBICACIÓN DEL LOCAL';
  @Output() locationChange = new EventEmitter<ShopLocationChange>();

  readonly radiusOptions = [100, 250, 350, 500, 1000];
  mapStyle = signal<'street' | 'satellite'>('street');
  isExpandedMapOpen = signal(false);
  isLocating = signal(false);
  isSearching = signal(false);
  isLoadingLandmarks = signal(false);
  nearbyLandmarks = signal<NearbyLandmark[]>([]);
  searchQuery = '';
  searchResults = signal<OsmPlaceResult[]>([]);
  resolvedAddress = signal<string>('');
  searchMessage = signal<string>('');
  gpsError = signal<string>('');
  gpsSuccess = signal<string>('');

  private map?: L.Map;
  private tileLayer?: L.TileLayer;
  private marker?: L.CircleMarker;
  private markerHalo?: L.CircleMarker;
  private circle?: L.Circle;
  private landmarkLayer?: L.LayerGroup;

  private fullMap?: L.Map;
  private fullTileLayer?: L.TileLayer;
  private fullMarker?: L.CircleMarker;
  private fullHalo?: L.CircleMarker;
  private fullLandmarkLayer?: L.LayerGroup;

  private reverseRequestId = 0;
  private landmarkRequestId = 0;
  private lastRenderedLat = NaN;
  private lastRenderedLng = NaN;

  ngAfterViewInit(): void {
    setTimeout(() => this.initMap(), 120);
  }

  ngOnChanges(_changes: SimpleChanges): void {
    const coordsChanged =
      Number.isFinite(this.latitude) &&
      Number.isFinite(this.longitude) &&
      (Math.abs(this.latitude - this.lastRenderedLat) > 1e-6 ||
        Math.abs(this.longitude - this.lastRenderedLng) > 1e-6);
    this.syncOverlay(coordsChanged);
    if (coordsChanged) {
      void this.loadLandmarks(this.latitude, this.longitude);
    }
  }

  ngOnDestroy(): void {
    this.map?.remove();
    this.map = undefined;
    this.fullMap?.remove();
    this.fullMap = undefined;
  }

  openExternalNavigation(): void {
    openExternalNavigationApp(this.latitude, this.longitude, this.resolvedAddress() || 'Ubicación');
  }

  setMapStyle(style: 'street' | 'satellite'): void {
    if (this.mapStyle() === style) return;
    this.mapStyle.set(style);
    this.applyTileLayer(this.map, false);
    this.applyTileLayer(this.fullMap, true);
  }

  openExpandedMap(): void {
    this.isExpandedMapOpen.set(true);
    setTimeout(() => this.initExpandedMap(), 160);
  }

  closeExpandedMap(): void {
    this.fullMap?.remove();
    this.fullMap = undefined;
    this.isExpandedMapOpen.set(false);
  }

  focusLandmark(lm: NearbyLandmark): void {
    this.map?.setView([lm.latitude, lm.longitude], 18, { animate: true });
    this.fullMap?.setView([lm.latitude, lm.longitude], 19, { animate: true });
  }

  async searchPlaces(): Promise<void> {
    const trimmed = this.searchQuery.trim();
    if (trimmed.length < 3) {
      this.searchResults.set([]);
      this.searchMessage.set('Escribe al menos 3 caracteres para buscar.');
      return;
    }

    this.isSearching.set(true);
    this.searchMessage.set('');
    try {
      const results = await this.osm.searchAddress(trimmed, 4);
      this.searchResults.set(results);
      if (results.length === 0) {
        this.searchMessage.set('No encontramos esa dirección. Toca el mapa o usa tu ubicación.');
      }
    } finally {
      this.isSearching.set(false);
    }
  }

  selectSearchResult(place: OsmPlaceResult): void {
    this.reverseRequestId++;
    this.latitude = Number(place.latitude.toFixed(6));
    this.longitude = Number(place.longitude.toFixed(6));
    this.searchResults.set([]);
    this.searchMessage.set('');
    this.resolvedAddress.set(
      [place.shortAddress, place.district].filter(Boolean).join(', ') || place.displayName
    );
    this.emit({
      address: place.shortAddress,
      district: place.district,
      fromSearch: true,
    });
    this.syncOverlay(true, 17);
    void this.loadLandmarks(this.latitude, this.longitude);
  }

  async useCurrentGps(): Promise<void> {
    this.isLocating.set(true);
    this.gpsError.set('');
    this.gpsSuccess.set('');
    try {
      const reading = await this.locationPrompt.requestCurrentLocationWithPrompt();
      if (!reading) {
        this.gpsError.set(
          this.geo.lastError()?.message ||
            'No se pudo obtener tu ubicación. Verifica permisos y activa la ubicación del dispositivo.'
        );
        return;
      }
      this.latitude = Number(reading.latitude.toFixed(6));
      this.longitude = Number(reading.longitude.toFixed(6));
      this.lastRenderedLat = this.latitude;
      this.lastRenderedLng = this.longitude;
      this.emit();
      this.map?.invalidateSize();
      this.syncOverlay(true, 18);
      this.gpsSuccess.set(`Ubicación detectada (±${Math.round(reading.accuracy)} m)`);
      void this.resolveAddress(this.latitude, this.longitude);
      void this.loadLandmarks(this.latitude, this.longitude);
    } finally {
      this.isLocating.set(false);
    }
  }

  selectRadius(meters: number): void {
    this.geofenceRadiusMeters = meters;
    this.emit();
    this.syncOverlay(false);
  }

  formatRadius(meters: number): string {
    return meters >= 1000 ? '1 km' : `${meters} m`;
  }

  private emit(extra?: { address?: string; district?: string; fromSearch?: boolean }): void {
    this.locationChange.emit({
      latitude: this.latitude,
      longitude: this.longitude,
      geofenceRadiusMeters: this.geofenceRadiusMeters,
      ...(extra?.address ? { address: extra.address } : {}),
      ...(extra?.district ? { district: extra.district } : {}),
      ...(extra?.fromSearch !== undefined ? { fromSearch: extra.fromSearch } : {}),
    });
  }

  private async resolveAddress(lat: number, lng: number): Promise<void> {
    const reqId = ++this.reverseRequestId;
    const place = await this.osm.reverseGeocode(lat, lng);
    if (reqId !== this.reverseRequestId || !place) {
      return;
    }
    const label = [place.shortAddress, place.district].filter(Boolean).join(', ') || place.displayName;
    this.resolvedAddress.set(label);
    this.emit({
      address: place.shortAddress,
      district: place.district,
      fromSearch: false,
    });
  }

  private async loadLandmarks(lat: number, lng: number): Promise<void> {
    const reqId = ++this.landmarkRequestId;
    this.isLoadingLandmarks.set(true);
    try {
      const list = await this.osm.fetchNearbyLandmarks(lat, lng, 320);
      if (reqId !== this.landmarkRequestId) return;
      this.nearbyLandmarks.set(list);
      this.renderLandmarks(this.map, false);
      this.renderLandmarks(this.fullMap, true);
    } finally {
      if (reqId === this.landmarkRequestId) {
        this.isLoadingLandmarks.set(false);
      }
    }
  }

  private applyTileLayer(targetMap: L.Map | undefined, isFull: boolean): void {
    if (!targetMap) return;
    if (isFull) {
      this.fullTileLayer?.remove();
    } else {
      this.tileLayer?.remove();
    }
    const isSat = this.mapStyle() === 'satellite';
    const layer = L.tileLayer(isSat ? ESRI_SATELLITE_TILE_URL : OSM_TILE_URL, {
      maxZoom: isSat ? ESRI_SATELLITE_MAX_ZOOM : OSM_MAX_ZOOM,
      attribution: isSat ? ESRI_SATELLITE_ATTRIBUTION : OSM_TILE_ATTRIBUTION,
    }).addTo(targetMap);
    layer.bringToBack();
    if (isFull) {
      this.fullTileLayer = layer;
    } else {
      this.tileLayer = layer;
    }
  }

  private renderLandmarks(targetMap: L.Map | undefined, isFull: boolean): void {
    if (!targetMap) return;
    const prev = isFull ? this.fullLandmarkLayer : this.landmarkLayer;
    prev?.remove();
    const group = L.layerGroup().addTo(targetMap);
    for (const lm of this.nearbyLandmarks()) {
      L.circleMarker([lm.latitude, lm.longitude], {
        radius: 5,
        color: '#101113',
        weight: 1.5,
        fillColor: '#dab978',
        fillOpacity: 0.92,
      })
        .bindTooltip(`${lm.name} (${lm.distanceMeters} m)`, { direction: 'top' })
        .addTo(group);
    }
    if (isFull) {
      this.fullLandmarkLayer = group;
    } else {
      this.landmarkLayer = group;
    }
  }

  private initMap(): void {
    const host = this.pickerMap?.nativeElement;
    if (!host || this.map) return;

    this.map = L.map(host, {
      center: [this.latitude, this.longitude],
      zoom: 16,
      zoomControl: false,
      attributionControl: true,
      dragging: false,
      touchZoom: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
    });
    this.map.attributionControl.setPrefix(false);
    this.applyTileLayer(this.map, false);

    this.map.on('click', (ev: L.LeafletMouseEvent) => {
      this.onMapTap(ev.latlng.lat, ev.latlng.lng);
    });

    this.syncOverlay(true, 16);
    void this.loadLandmarks(this.latitude, this.longitude);
    setTimeout(() => this.map?.invalidateSize(), 160);
  }

  private initExpandedMap(): void {
    const host = this.expandedMap?.nativeElement;
    if (!host || this.fullMap) return;

    this.fullMap = L.map(host, {
      center: [this.latitude, this.longitude],
      zoom: 18,
      zoomControl: true,
      attributionControl: true,
    });
    this.fullMap.attributionControl.setPrefix(false);
    this.applyTileLayer(this.fullMap, true);
    this.fullMap.on('click', (ev: L.LeafletMouseEvent) => {
      this.onMapTap(ev.latlng.lat, ev.latlng.lng);
    });
    this.syncExpandedOverlay(true);
    this.renderLandmarks(this.fullMap, true);
    setTimeout(() => this.fullMap?.invalidateSize(), 180);
  }

  private onMapTap(lat: number, lng: number): void {
    this.latitude = Number(lat.toFixed(6));
    this.longitude = Number(lng.toFixed(6));
    this.searchResults.set([]);
    this.searchMessage.set('');
    this.emit();
    this.syncOverlay(false);
    this.syncExpandedOverlay(false);
    void this.resolveAddress(this.latitude, this.longitude);
    void this.loadLandmarks(this.latitude, this.longitude);
  }

  private syncOverlay(recenter = false, zoomLevel = 16): void {
    if (!this.map) return;
    this.marker?.remove();
    this.markerHalo?.remove();
    this.circle?.remove();

    if (this.showGeofence) {
      this.circle = L.circle([this.latitude, this.longitude], {
        radius: Math.max(50, this.geofenceRadiusMeters),
        color: '#3b82f6',
        weight: 1.5,
        fillColor: '#3b82f6',
        fillOpacity: 0.14,
      }).addTo(this.map);
    }

    this.markerHalo = L.circleMarker([this.latitude, this.longitude], {
      radius: 15,
      color: '#ff3b5c',
      weight: 1.5,
      fillColor: '#ff3b5c',
      fillOpacity: 0.26,
    }).addTo(this.map);

    this.marker = L.circleMarker([this.latitude, this.longitude], {
      radius: 8,
      color: '#ffffff',
      weight: 3,
      fillColor: '#ff2d55',
      fillOpacity: 1,
    }).addTo(this.map);

    this.lastRenderedLat = this.latitude;
    this.lastRenderedLng = this.longitude;

    if (recenter) {
      this.map.setView([this.latitude, this.longitude], zoomLevel, { animate: true });
    }
    this.syncExpandedOverlay(recenter);
  }

  private syncExpandedOverlay(recenter = false): void {
    if (!this.fullMap) return;
    this.fullMarker?.remove();
    this.fullHalo?.remove();
    this.fullHalo = L.circleMarker([this.latitude, this.longitude], {
      radius: 18,
      color: '#ff3b5c',
      weight: 1.5,
      fillColor: '#ff3b5c',
      fillOpacity: 0.26,
    }).addTo(this.fullMap);
    this.fullMarker = L.circleMarker([this.latitude, this.longitude], {
      radius: 9,
      color: '#ffffff',
      weight: 3,
      fillColor: '#ff2d55',
      fillOpacity: 1,
    }).addTo(this.fullMap);
    if (recenter) {
      this.fullMap.setView([this.latitude, this.longitude], 18, { animate: true });
    }
  }
}
