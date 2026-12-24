import { Injectable, signal } from '@angular/core';
import { AppointmentItem } from '../models/barber.model';
import { GeoPoint } from '../models/location.model';
import {
  ArrivalSyncEvaluation,
  RouteEstimate,
  TravelMode,
  estimateFallbackRoute,
  estimateTurnReadyMinutes,
  evaluateArrivalSync,
} from '../models/routing.model';

interface OsrmRouteResponse {
  code?: string;
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: {
      coordinates?: Array<[number, number]>;
    };
  }>;
}

const OSRM_TIMEOUT_MS = 4500;

@Injectable({ providedIn: 'root' })
export class RouteSyncService {
  travelMode = signal<TravelMode>('driving');
  routeEstimate = signal<RouteEstimate | null>(null);
  isFetchingRoute = signal<boolean>(false);
  shareEtaLive = signal<boolean>(true);
  lastRouteError = signal<string | null>(null);

  setTravelMode(mode: TravelMode): void {
    this.travelMode.set(mode);
  }

  setShareEtaLive(enabled: boolean): void {
    this.shareEtaLive.set(enabled);
  }

  async fetchRoute(
    origin: GeoPoint,
    destination: GeoPoint,
    mode: TravelMode = this.travelMode()
  ): Promise<RouteEstimate> {
    this.travelMode.set(mode);
    this.isFetchingRoute.set(true);
    this.lastRouteError.set(null);

    const profile = mode === 'walking' ? 'foot' : 'driving';
    const url =
      `https://router.project-osrm.org/route/v1/${profile}/` +
      `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}` +
      `?overview=full&geometries=geojson`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OSRM_TIMEOUT_MS);

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`OSRM HTTP ${response.status}`);
      }
      const data = (await response.json()) as OsrmRouteResponse;
      const route = data.routes?.[0];
      const coords = route?.geometry?.coordinates;
      if (!route || !coords || coords.length < 2) {
        throw new Error('Ruta OSRM vacía');
      }

      const estimate: RouteEstimate = {
        mode,
        source: 'osrm',
        distanceMeters: Math.round(route.distance ?? 0),
        durationMinutes: Math.max(
          route.distance && route.distance < 30 ? 0 : 1,
          Math.round((route.duration ?? 0) / 60)
        ),
        polyline: coords.map(([longitude, latitude]) => ({ latitude, longitude })),
        updatedAt: Date.now(),
      };
      this.routeEstimate.set(estimate);
      return estimate;
    } catch {
      const fallback = estimateFallbackRoute(origin, destination, mode);
      this.routeEstimate.set(fallback);
      this.lastRouteError.set('Usando ruta estimada sin conexión');
      return fallback;
    } finally {
      clearTimeout(timer);
      this.isFetchingRoute.set(false);
    }
  }

  evaluateForAppointment(
    appointment: AppointmentItem,
    barberQueue: AppointmentItem[],
    route: RouteEstimate | null = this.routeEstimate(),
    alertRadiusMeters = 250,
    nowMs = Date.now()
  ): ArrivalSyncEvaluation {
    const turnReady = estimateTurnReadyMinutes(appointment, barberQueue, nowMs);
    const routeMinutes = route?.durationMinutes ?? 0;
    const distanceMeters = route?.distanceMeters ?? 0;
    return evaluateArrivalSync(turnReady, routeMinutes, distanceMeters, alertRadiusMeters);
  }
}
