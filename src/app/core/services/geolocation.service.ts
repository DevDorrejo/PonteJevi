import { Injectable, InjectionToken, NgZone, OnDestroy, computed, inject, signal } from '@angular/core';
import {
  CallbackID,
  ClearWatchOptions,
  Geolocation,
  PermissionStatus,
  Position,
  PositionOptions,
  WatchPositionCallback,
} from '@capacitor/geolocation';
import {
  DEFAULT_GEOFENCE_ZONES,
  GeoPoint,
  GeoReading,
  GeofenceEvaluation,
  GeofenceTransitionEvent,
  GeofenceZone,
  LocationErrorInfo,
  LocationPermissionState,
  classifyLocationError,
  evaluateGeofence,
  haversineDistanceMeters,
  isValidGeoPoint,
} from '../models/location.model';

export interface GeolocationAdapter {
  checkPermissions(): Promise<PermissionStatus>;
  requestPermissions(): Promise<PermissionStatus>;
  getCurrentPosition(options?: PositionOptions): Promise<Position>;
  watchPosition(options: PositionOptions, callback: WatchPositionCallback): Promise<CallbackID>;
  clearWatch(options: ClearWatchOptions): Promise<void>;
}

export const GEOLOCATION_ADAPTER_OVERRIDE = new InjectionToken<GeolocationAdapter>(
  'GEOLOCATION_ADAPTER_OVERRIDE'
);

const MAX_TRACK_POINTS = 200;
const MAX_ERROR_HISTORY = 10;
const MAX_GEOFENCE_EVENTS = 15;
const MIN_TRACK_DELTA_METERS = 1;

function createNativeGeolocationAdapter(): GeolocationAdapter {
  return {
    checkPermissions: () => Geolocation.checkPermissions(),
    requestPermissions: () => Geolocation.requestPermissions(),
    getCurrentPosition: (options?: PositionOptions) => Geolocation.getCurrentPosition(options),
    watchPosition: (options: PositionOptions, callback: WatchPositionCallback) =>
      Geolocation.watchPosition(options, callback),
    clearWatch: (options: ClearWatchOptions) => Geolocation.clearWatch(options),
  };
}

@Injectable({ providedIn: 'root' })
export class GeolocationService implements OnDestroy {
  private ngZone = inject(NgZone);
  private adapter =
    inject(GEOLOCATION_ADAPTER_OVERRIDE, { optional: true }) ?? createNativeGeolocationAdapter();

  permissionState = signal<LocationPermissionState>('unknown');
  currentPosition = signal<GeoReading | null>(null);
  isLocating = signal<boolean>(false);
  isTracking = signal<boolean>(false);
  watchId = signal<string | null>(null);
  trackPath = signal<GeoReading[]>([]);
  updateCount = signal<number>(0);
  totalDistanceMeters = signal<number>(0);
  lastError = signal<LocationErrorInfo | null>(null);
  errorHistory = signal<LocationErrorInfo[]>([]);
  geofenceZone = signal<GeofenceZone | null>(DEFAULT_GEOFENCE_ZONES[0]);
  private fallbackRadius = signal<number>(DEFAULT_GEOFENCE_ZONES[0].radiusMeters);
  geofenceRadiusMeters = computed<number>(
    () => this.geofenceZone()?.radiusMeters ?? this.fallbackRadius()
  );
  simulatedGeofencePoint = signal<GeoPoint | null>(null);
  isUsingSimulatedGeofencePoint = computed<boolean>(
    () => this.simulatedGeofencePoint() !== null
  );
  geofenceEvents = signal<GeofenceTransitionEvent[]>([]);
  lastTransition = signal<GeofenceTransitionEvent | null>(null);

  geofenceEvaluation = computed<GeofenceEvaluation | null>(() => {
    const sim = this.simulatedGeofencePoint();
    const pos = this.currentPosition();
    const subject = sim ?? pos;
    const zone = this.geofenceZone();
    if (!subject || !zone) {
      return null;
    }
    return evaluateGeofence(subject, zone, sim ? Date.now() : (pos?.timestamp ?? Date.now()));
  });

  private preferredRadiusMeters = DEFAULT_GEOFENCE_ZONES[0].radiusMeters;
  private lastInsideState: boolean | null = null;

  ngOnDestroy(): void {
    void this.stopTracking();
  }

  async refreshPermissionStatus(): Promise<LocationPermissionState> {
    try {
      const status = await this.adapter.checkPermissions();
      const mapped = this.mapPermissionStatus(status);
      this.permissionState.set(mapped);
      return mapped;
    } catch (error) {
      if (this.isNotImplementedOnWeb(error)) {
        const webState = await this.queryWebPermissionState();
        this.permissionState.set(webState);
        return webState;
      }
      this.recordError(error);
      return this.permissionState();
    }
  }

  async requestLocationPermissions(): Promise<boolean> {
    try {
      const checked = await this.adapter.checkPermissions();
      const current = this.mapPermissionStatus(checked);
      this.permissionState.set(current);
      if (current === 'granted') {
        this.clearError();
        return true;
      }

      const requested = await this.adapter.requestPermissions();
      const mapped = this.mapPermissionStatus(requested);
      this.permissionState.set(mapped);

      if (mapped === 'granted') {
        this.clearError();
        return true;
      }

      this.recordError({
        code: 1,
        message: 'Location permission denied by user',
      });
      return false;
    } catch (error) {
      if (this.isNotImplementedOnWeb(error)) {
        const webState = await this.queryWebPermissionState();
        this.permissionState.set(webState);
        if (webState === 'denied') {
          this.recordError({
            code: 1,
            message: 'Location permission denied in browser settings',
          });
          return false;
        }
        return true;
      }
      this.recordError(error);
      return false;
    }
  }

  async getCurrentLocation(highAccuracy = true): Promise<GeoReading | null> {
    this.isLocating.set(true);
    try {
      const permitted = await this.ensurePermissionForRequest();
      if (!permitted) {
        return null;
      }

      let position: Position;
      try {
        position = await this.adapter.getCurrentPosition({
          enableHighAccuracy: highAccuracy,
          timeout: 8000,
          maximumAge: 15000,
        });
      } catch (primaryError) {
        if (!highAccuracy) {
          throw primaryError;
        }
        const primaryInfo = classifyLocationError(primaryError);
        if (primaryInfo.code === 'PERMISSION_DENIED' || primaryInfo.code === 'GPS_DISABLED') {
          throw primaryError;
        }
        position = await this.adapter.getCurrentPosition({
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000,
        });
      }

      const reading = this.toGeoReading(position);
      this.permissionState.set('granted');
      this.currentPosition.set(reading);
      this.clearError();
      this.evaluateAndTrackTransition(reading);
      return reading;
    } catch (error) {
      this.recordError(error);
      return null;
    } finally {
      this.isLocating.set(false);
    }
  }

  async startTracking(highAccuracy = true): Promise<boolean> {
    if (this.isTracking() && this.watchId()) {
      return true;
    }

    const permitted = await this.ensurePermissionForRequest();
    if (!permitted) {
      return false;
    }

    try {
      const id = await this.adapter.watchPosition(
        {
          enableHighAccuracy: highAccuracy,
          timeout: 15000,
          maximumAge: 3000,
        },
        (position, err) => {
          this.ngZone.run(() => {
            if (err) {
              const info = this.recordError(err);
              if (info.code === 'PERMISSION_DENIED' || info.code === 'GPS_DISABLED') {
                void this.stopTracking();
              }
              return;
            }
            if (!position) {
              return;
            }
            this.handleTrackedPosition(this.toGeoReading(position));
          });
        }
      );

      this.watchId.set(id);
      this.isTracking.set(true);
      this.clearError();
      return true;
    } catch (error) {
      this.recordError(error);
      this.isTracking.set(false);
      this.watchId.set(null);
      return false;
    }
  }

  async stopTracking(): Promise<void> {
    const id = this.watchId();
    this.watchId.set(null);
    this.isTracking.set(false);
    if (!id) {
      return;
    }

    try {
      await this.adapter.clearWatch({ id });
    } catch (error) {
      this.recordError(error);
    }
  }

  clearTrack(): void {
    this.trackPath.set([]);
    this.updateCount.set(0);
    this.totalDistanceMeters.set(0);
  }

  clearGeofenceZone(): void {
    this.geofenceZone.set(null);
    this.lastInsideState = null;
  }

  setSimulatedGeofencePoint(point: GeoPoint): void {
    if (!isValidGeoPoint(point.latitude, point.longitude)) {
      return;
    }
    const next = { latitude: point.latitude, longitude: point.longitude };
    this.simulatedGeofencePoint.set(next);
    this.evaluatePointTransition(next, Date.now());
  }

  clearSimulatedGeofencePoint(): void {
    this.simulatedGeofencePoint.set(null);
    this.lastInsideState = null;
    const pos = this.currentPosition();
    const zone = this.geofenceZone();
    if (pos && zone) {
      this.lastInsideState = evaluateGeofence(pos, zone, pos.timestamp).isInside;
    }
  }

  setGeofenceZone(zone: GeofenceZone): void {
    if (!isValidGeoPoint(zone.center.latitude, zone.center.longitude)) {
      return;
    }
    const radius = this.clampRadius(zone.radiusMeters);
    this.preferredRadiusMeters = radius;
    this.fallbackRadius.set(radius);
    this.geofenceZone.set({
      ...zone,
      radiusMeters: radius,
    });
    this.reEvaluateActiveSubject();
  }

  setGeofenceCenter(point: GeoPoint, name?: string, subtitle?: string): void {
    if (!isValidGeoPoint(point.latitude, point.longitude)) {
      return;
    }
    const current = this.geofenceZone();
    const radius = current?.radiusMeters ?? this.preferredRadiusMeters;
    this.geofenceZone.set({
      id: name ? 'custom' : (current?.id ?? 'custom'),
      name: name ?? 'Geocerca personalizada',
      subtitle: subtitle ?? `${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)}`,
      center: { latitude: point.latitude, longitude: point.longitude },
      radiusMeters: radius,
    });
    this.reEvaluateActiveSubject();
  }

  setGeofenceRadius(radiusMeters: number): void {
    const clamped = this.clampRadius(radiusMeters);
    this.preferredRadiusMeters = clamped;
    this.fallbackRadius.set(clamped);
    this.geofenceZone.update((zone) =>
      zone
        ? {
            ...zone,
            radiusMeters: clamped,
          }
        : null
    );
    this.reEvaluateActiveSubject();
  }

  clearError(): void {
    this.lastError.set(null);
  }

  private async ensurePermissionForRequest(): Promise<boolean> {
    try {
      const status = await this.adapter.checkPermissions();
      const mapped = this.mapPermissionStatus(status);
      this.permissionState.set(mapped);
      if (mapped === 'granted') {
        return true;
      }
      return this.requestLocationPermissions();
    } catch (error) {
      if (this.isNotImplementedOnWeb(error)) {
        const webState = await this.queryWebPermissionState();
        this.permissionState.set(webState);
        if (webState === 'denied') {
          this.recordError({
            code: 1,
            message: 'Location permission denied in browser settings',
          });
          return false;
        }
        return true;
      }
      this.recordError(error);
      return false;
    }
  }

  private handleTrackedPosition(reading: GeoReading): void {
    this.permissionState.set('granted');
    this.currentPosition.set(reading);
    this.clearError();
    this.updateCount.update((count) => count + 1);

    const path = this.trackPath();
    const prev = path.length > 0 ? path[path.length - 1] : null;
    if (prev) {
      const delta = haversineDistanceMeters(prev, reading);
      if (delta >= MIN_TRACK_DELTA_METERS) {
        this.totalDistanceMeters.update((total) => total + delta);
      }
    }

    this.trackPath.update((items) => [...items, reading].slice(-MAX_TRACK_POINTS));
    this.evaluateAndTrackTransition(reading);
  }

  private reEvaluateActiveSubject(): void {
    const sim = this.simulatedGeofencePoint();
    if (sim) {
      this.evaluatePointTransition(sim, Date.now());
      return;
    }
    const pos = this.currentPosition();
    if (pos) {
      this.evaluateAndTrackTransition(pos);
    }
  }

  private evaluateAndTrackTransition(reading: GeoReading): void {
    if (this.simulatedGeofencePoint()) {
      return;
    }
    this.evaluatePointTransition(reading, reading.timestamp);
  }

  private evaluatePointTransition(point: GeoPoint, timestamp: number): void {
    const zone = this.geofenceZone();
    if (!zone) {
      this.lastInsideState = null;
      return;
    }
    const evaluation = evaluateGeofence(point, zone, timestamp);
    if (this.lastInsideState !== null && evaluation.isInside !== this.lastInsideState) {
      const event: GeofenceTransitionEvent = {
        id: `gf-${timestamp}-${Math.random().toString(36).slice(2, 7)}`,
        type: evaluation.isInside ? 'enter' : 'exit',
        zoneName: evaluation.zone.name,
        distanceMeters: evaluation.distanceMeters,
        radiusMeters: evaluation.radiusMeters,
        timestamp,
      };
      this.lastTransition.set(event);
      this.geofenceEvents.update((events) => [event, ...events].slice(0, MAX_GEOFENCE_EVENTS));
    }
    this.lastInsideState = evaluation.isInside;
  }

  private recordError(error: unknown): LocationErrorInfo {
    const info = classifyLocationError(error);
    if (info.code === 'PERMISSION_DENIED') {
      this.permissionState.set('denied');
    }
    this.lastError.set(info);
    this.errorHistory.update((history) => [info, ...history].slice(0, MAX_ERROR_HISTORY));
    return info;
  }

  private toGeoReading(position: Position): GeoReading {
    const c = position.coords;
    return {
      latitude: c.latitude,
      longitude: c.longitude,
      accuracy: Number.isFinite(c.accuracy) ? c.accuracy : 0,
      altitude: c.altitude ?? null,
      altitudeAccuracy: c.altitudeAccuracy ?? null,
      heading: c.heading ?? null,
      speed: c.speed ?? null,
      timestamp: position.timestamp || Date.now(),
    };
  }

  private mapPermissionStatus(status: PermissionStatus): LocationPermissionState {
    if (status.location === 'granted' || status.coarseLocation === 'granted') {
      return 'granted';
    }
    const raw = status.location ?? status.coarseLocation ?? 'prompt';
    if (
      raw === 'denied' ||
      raw === 'prompt' ||
      raw === 'prompt-with-rationale'
    ) {
      return raw;
    }
    return 'unknown';
  }

  private isNotImplementedOnWeb(error: unknown): boolean {
    const msg =
      typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message: unknown }).message).toLowerCase()
        : '';
    return msg.includes('not implemented');
  }

  private async queryWebPermissionState(): Promise<LocationPermissionState> {
    try {
      const nav = (globalThis as { navigator?: Navigator }).navigator;
      if (!nav?.permissions?.query) {
        return 'prompt';
      }
      const result = await nav.permissions.query({ name: 'geolocation' });
      if (result.state === 'granted' || result.state === 'denied' || result.state === 'prompt') {
        return result.state;
      }
      return 'prompt';
    } catch {
      return 'prompt';
    }
  }

  private clampRadius(meters: number): number {
    if (!Number.isFinite(meters)) {
      return 250;
    }
    return Math.min(5000, Math.max(25, Math.round(meters)));
  }
}
