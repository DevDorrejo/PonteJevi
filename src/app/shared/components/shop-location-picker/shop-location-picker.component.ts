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
import { IonIcon } from '@ionic/angular/standalone';
import * as L from 'leaflet';
import {
  OSM_MAX_ZOOM,
  OSM_TILE_ATTRIBUTION,
  OSM_TILE_URL,
  OsmPlaceResult,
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
  imports: [CommonModule, FormsModule, IonIcon],
  templateUrl: './shop-location-picker.component.html',
  styleUrls: ['./shop-location-picker.component.scss'],
})
export class ShopLocationPickerComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('pickerMap') pickerMap?: ElementRef<HTMLDivElement>;

  private geo = inject(GeolocationService);
  private locationPrompt = inject(LocationPromptService);
  private osm = inject(OsmGeocodingService);

  @Input() latitude = 18.4721;
  @Input() longitude = -69.9396;
  @Input() geofenceRadiusMeters = 250;
  @Input() showGeofence = true;
  @Input() title = 'UBICACIÓN PRECISA (TOCA EL MAPA O USA MI UBICACIÓN)';
  @Output() locationChange = new EventEmitter<ShopLocationChange>();

  readonly radiusOptions = [100, 250, 350, 500, 1000];
  isLocating = signal(false);
  isSearching = signal(false);
  searchQuery = '';
  searchResults = signal<OsmPlaceResult[]>([]);
  resolvedAddress = signal<string>('');
  searchMessage = signal<string>('');
  gpsError = signal<string>('');
  gpsSuccess = signal<string>('');

  private map?: L.Map;
  private marker?: L.CircleMarker;
  private markerHalo?: L.CircleMarker;
  private circle?: L.Circle;
  private reverseRequestId = 0;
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
  }

  ngOnDestroy(): void {
    this.map?.remove();
    this.map = undefined;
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
        this.searchMessage.set('Sin resultados en OpenStreetMap. Toca el mapa o usa GPS.');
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
    this.syncOverlay(true);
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
      this.syncOverlay(true, 17);
      this.gpsSuccess.set(`Ubicación detectada (±${Math.round(reading.accuracy)} m)`);
      void this.resolveAddress(this.latitude, this.longitude);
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

  private initMap(): void {
    const host = this.pickerMap?.nativeElement;
    if (!host || this.map) return;

    this.map = L.map(host, {
      center: [this.latitude, this.longitude],
      zoom: 15,
      zoomControl: false,
      attributionControl: true,
    });
    this.map.attributionControl.setPrefix(false);

    L.tileLayer(OSM_TILE_URL, {
      maxZoom: OSM_MAX_ZOOM,
      attribution: OSM_TILE_ATTRIBUTION,
    }).addTo(this.map);

    this.map.on('click', (ev: L.LeafletMouseEvent) => {
      this.latitude = Number(ev.latlng.lat.toFixed(6));
      this.longitude = Number(ev.latlng.lng.toFixed(6));
      this.searchResults.set([]);
      this.searchMessage.set('');
      this.emit();
      this.syncOverlay(false);
      void this.resolveAddress(this.latitude, this.longitude);
    });

    this.syncOverlay(true);
    setTimeout(() => this.map?.invalidateSize(), 160);
  }

  private syncOverlay(recenter = false, zoomLevel = 15): void {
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
  }
}
