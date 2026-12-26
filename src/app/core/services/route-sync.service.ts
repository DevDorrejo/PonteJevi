import { Injectable, signal } from '@angular/core';
import { AppointmentItem } from '../models/barber.model';
import { haversineDistanceMeters, GeoPoint } from '../models/location.model';
import {
  ArrivalSyncEvaluation,
  RouteEstimate,
  TravelMode,
  estimateFallbackRoute,
  estimateTurnReadyMinutes,
  evaluateArrivalSync,
  guardWalkingDurationMinutes,
} from '../models/routing.model';

interface OsrmRouteItem {
  distance?: number;
  duration?: number;
  geometry?: {
    coordinates?: Array<[number, number]>;
  };
}

interface OsrmRouteResponse {
  code?: string;
  routes?: OsrmRouteItem[];
}

const OSRM_TIMEOUT_MS = 5000;

@Injectable({ providedIn: 'root' })
export class RouteSyncService {
  travelMode = signal<TravelMode>('driving');
  routeEstimate = signal<RouteEstimate | null>(null);
  routeAlternatives = signal<RouteEstimate[]>([]);
  selectedRouteIndex = signal<number>(0);
  isFetchingRoute = signal<boolean>(false);
  shareEtaLive = signal<boolean>(true);
  lastRouteError = signal<string | null>(null);

  private activeController: AbortController | null = null;
  private requestSeq = 0;
  private endpoints: { origin: GeoPoint; destination: GeoPoint } | null = null;

  cancelPendingRoute(): void {
    this.requestSeq++;
    this.activeController?.abort();
    this.activeController = null;
    this.isFetchingRoute.set(false);
  }

  estimateFor(origin: GeoPoint, destination: GeoPoint): RouteEstimate | null {
    const estimate = this.routeEstimate();
    const endpoints = this.endpoints;
    if (
      estimate?.mode === this.travelMode() &&
      endpoints != null &&
      haversineDistanceMeters(origin, endpoints.origin) < 50 &&
      endpoints.destination.latitude === destination.latitude &&
      endpoints.destination.longitude === destination.longitude
    ) {
      return estimate;
    }
    return null;
  }

  setTravelMode(mode: TravelMode): void {
    this.travelMode.set(mode);
  }

  setShareEtaLive(enabled: boolean): void {
    this.shareEtaLive.set(enabled);
  }

  selectRouteAlternative(index: number): void {
    const alts = this.routeAlternatives();
    if (index < 0 || index >= alts.length) return;
    this.selectedRouteIndex.set(index);
    this.routeEstimate.set(alts[index]);
  }

  async fetchRoute(
    origin: GeoPoint,
    destination: GeoPoint,
    mode: TravelMode = this.travelMode()
  ): Promise<RouteEstimate> {
    this.activeController?.abort();
    const controller = new AbortController();
    this.activeController = controller;
    const seq = ++this.requestSeq;

    this.travelMode.set(mode);
    this.isFetchingRoute.set(true);
    this.lastRouteError.set(null);

    const coordsPath = `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`;
    const urls =
      mode === 'walking'
        ? [
            `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${coordsPath}?overview=full&geometries=geojson`,
            `https://router.project-osrm.org/route/v1/foot/${coordsPath}?overview=full&geometries=geojson`,
          ]
        : [
            `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordsPath}?overview=full&geometries=geojson&alternatives=true`,
            `https://router.project-osrm.org/route/v1/driving/${coordsPath}?overview=full&geometries=geojson&alternatives=true`,
          ];

    const timer = setTimeout(() => controller.abort(), OSRM_TIMEOUT_MS);

    try {
      let routes: OsrmRouteItem[] | null = null;
      for (const url of urls) {
        try {
          const response = await fetch(url, { signal: controller.signal });
          if (!response.ok) continue;
          const data = (await response.json()) as OsrmRouteResponse;
          if (data.routes && data.routes.length > 0 && data.routes[0].geometry?.coordinates?.length) {
            routes = data.routes;
            break;
          }
        } catch (err) {
          if (controller.signal.aborted) throw err;
        }
      }

      if (!routes || routes.length === 0) {
        throw new Error('Ruta OSRM vacía');
      }

      const estimates = this.buildAlternatives(routes, mode);
      if (seq === this.requestSeq) {
        this.endpoints = { origin, destination };
        this.routeAlternatives.set(estimates);
        this.selectedRouteIndex.set(0);
        this.routeEstimate.set(estimates[0]);
      }
      return estimates[0];
    } catch {
      const fallback = estimateFallbackRoute(origin, destination, mode);
      fallback.routeLabel = mode === 'walking' ? 'A pie' : 'Estimada';
      if (seq === this.requestSeq) {
        this.endpoints = { origin, destination };
        this.routeAlternatives.set([fallback]);
        this.selectedRouteIndex.set(0);
        this.routeEstimate.set(fallback);
        this.lastRouteError.set('Usando ruta estimada sin conexión');
      }
      return fallback;
    } finally {
      clearTimeout(timer);
      if (seq === this.requestSeq) {
        this.isFetchingRoute.set(false);
        this.activeController = null;
      }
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

  private buildAlternatives(rawRoutes: OsrmRouteItem[], mode: TravelMode): RouteEstimate[] {
    const now = Date.now();
    const mapped: RouteEstimate[] = [];
    for (const r of rawRoutes) {
      const coords = r.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const distanceMeters = Math.round(r.distance ?? 0);
      const rawSeconds = r.duration ?? 0;
      const durationMinutes =
        mode === 'walking'
          ? guardWalkingDurationMinutes(distanceMeters, rawSeconds)
          : Math.max(distanceMeters < 30 ? 0 : 1, Math.round(rawSeconds / 60));

      mapped.push({
        mode,
        source: 'osrm',
        distanceMeters,
        durationMinutes,
        polyline: coords.map(([longitude, latitude]) => ({ latitude, longitude })),
        updatedAt: now,
      });
    }

    if (mode === 'walking' || mapped.length <= 1) {
      if (mapped[0]) mapped[0].routeLabel = mode === 'walking' ? 'A pie' : 'Más rápida';
      return mapped.slice(0, 1);
    }

    // Pick fastest and shortest distinct route when driving alternatives are returned
    const fastest = [...mapped].sort((a, b) => a.durationMinutes - b.durationMinutes)[0];
    const shortest = [...mapped].sort((a, b) => a.distanceMeters - b.distanceMeters)[0];
    fastest.routeLabel = 'Más rápida';

    if (shortest !== fastest && Math.abs(shortest.distanceMeters - fastest.distanceMeters) >= 80) {
      shortest.routeLabel = 'Más corta';
      return [fastest, shortest];
    }

    const alternate = mapped.find((item) => item !== fastest);
    if (alternate) {
      alternate.routeLabel = 'Alterna';
      return [fastest, alternate];
    }
    return [fastest];
  }
}
