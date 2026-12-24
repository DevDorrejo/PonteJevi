// Road routing estimation, turn-ready calculation, and client arrival sync logic.

import { AppointmentItem } from './barber.model';
import { GeoPoint, haversineDistanceMeters } from './location.model';

export type TravelMode = 'driving' | 'walking';
export type RouteSource = 'osrm' | 'fallback';
export type ArrivalSyncState = 'wait' | 'leave_now' | 'late' | 'arrived';

export interface RouteEstimate {
  mode: TravelMode;
  source: RouteSource;
  distanceMeters: number;
  durationMinutes: number;
  polyline: GeoPoint[];
  updatedAt: number;
  routeLabel?: string;
}

export interface ArrivalSyncEvaluation {
  state: ArrivalSyncState;
  badgeLabel: string;
  headline: string;
  detail: string;
  leaveInMinutes: number;
  turnReadyMinutes: number;
  routeMinutes: number;
  distanceMeters: number;
  isArrived: boolean;
  isNearShop: boolean;
  alertRadiusMeters: number;
}

const ROAD_FACTOR = 1.28;
const DRIVING_KMH = 24;
const WALKING_KMH = 4.8;
const MAX_REALISTIC_WALKING_KMH = 7.0;
const DEFAULT_ARRIVAL_RADIUS_METERS = 250;

export function guardWalkingDurationMinutes(
  distanceMeters: number,
  reportedDurationSeconds: number
): number {
  const safeDist = Math.max(0, distanceMeters);
  if (safeDist < 30) return 0;
  const reportedSeconds = Math.max(0, reportedDurationSeconds);
  const impliedKmh = reportedSeconds > 0 ? (safeDist / 1000) / (reportedSeconds / 3600) : 999;
  if (impliedKmh > MAX_REALISTIC_WALKING_KMH || reportedSeconds <= 0) {
    return Math.max(1, Math.round(((safeDist / 1000) / WALKING_KMH) * 60));
  }
  return Math.max(1, Math.round(reportedSeconds / 60));
}

export function estimateFallbackRoute(
  origin: GeoPoint,
  destination: GeoPoint,
  mode: TravelMode,
  now = Date.now()
): RouteEstimate {
  const straightMeters = haversineDistanceMeters(origin, destination);
  const distanceMeters = Math.round(straightMeters * ROAD_FACTOR);
  const speedMetersPerMinute = ((mode === 'driving' ? DRIVING_KMH : WALKING_KMH) * 1000) / 60;
  const durationMinutes =
    straightMeters < 30 ? 0 : Math.max(1, Math.round(distanceMeters / speedMetersPerMinute));

  const segments = 10;
  const polyline: GeoPoint[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const bend = Math.sin(t * Math.PI) * 0.00055 * (mode === 'driving' ? 1 : 0.45);
    polyline.push({
      latitude: origin.latitude + (destination.latitude - origin.latitude) * t + bend,
      longitude: origin.longitude + (destination.longitude - origin.longitude) * t - bend * 0.6,
    });
  }

  return {
    mode,
    source: 'fallback',
    distanceMeters,
    durationMinutes,
    polyline,
    updatedAt: now,
  };
}

function isBlockingQueueStatus(status: AppointmentItem['status']): boolean {
  return status === 'in_service' || status === 'called' || status === 'confirmed' || status === 'pending';
}

function compareQueueOrder(a: AppointmentItem, b: AppointmentItem): number {
  const statusRank = (s: AppointmentItem['status']): number => {
    if (s === 'in_service') return 0;
    if (s === 'called') return 1;
    return 2;
  };
  const rankDiff = statusRank(a.status) - statusRank(b.status);
  if (rankDiff !== 0) {
    return rankDiff;
  }

  const orderA = typeof a.queueOrder === 'number' ? a.queueOrder : Number.MAX_SAFE_INTEGER;
  const orderB = typeof b.queueOrder === 'number' ? b.queueOrder : Number.MAX_SAFE_INTEGER;
  if (orderA !== orderB) {
    return orderA - orderB;
  }

  const timeA = a.scheduledAt ? Date.parse(a.scheduledAt) : Date.parse(a.createdAt);
  const timeB = b.scheduledAt ? Date.parse(b.scheduledAt) : Date.parse(b.createdAt);
  return (Number.isFinite(timeA) ? timeA : 0) - (Number.isFinite(timeB) ? timeB : 0);
}

export function estimateTurnReadyMinutes(
  target: AppointmentItem,
  barberQueue: AppointmentItem[],
  nowMs = Date.now()
): number {
  if (
    target.status === 'called' ||
    target.status === 'in_service' ||
    target.status === 'completed' ||
    target.status === 'cancelled' ||
    target.status === 'no_show'
  ) {
    return 0;
  }

  const activeAhead = barberQueue
    .filter((item) => item.barberId === target.barberId && isBlockingQueueStatus(item.status))
    .sort(compareQueueOrder);

  let waitMinutes = 0;
  for (const item of activeAhead) {
    if (item.id === target.id) {
      break;
    }

    const duration = Math.max(5, item.durationMinutes || 30);
    if (item.status === 'in_service') {
      const startedMs = item.startedAt ? Date.parse(item.startedAt) : NaN;
      if (Number.isFinite(startedMs)) {
        const elapsedMinutes = Math.max(0, (nowMs - startedMs) / 60_000);
        waitMinutes += Math.max(2, Math.round(duration - elapsedMinutes));
      } else {
        waitMinutes += Math.max(5, Math.round(duration * 0.5));
      }
    } else {
      waitMinutes += duration;
    }
  }

  return Math.max(0, Math.round(waitMinutes));
}

export function evaluateArrivalSync(
  turnReadyMinutes: number,
  routeMinutes: number,
  distanceMeters: number,
  arrivalRadiusMeters = DEFAULT_ARRIVAL_RADIUS_METERS
): ArrivalSyncEvaluation {
  const safeTurn = Math.max(0, Math.round(turnReadyMinutes));
  const safeRoute = Math.max(0, Math.round(routeMinutes));
  const safeDistance = Math.max(0, Math.round(distanceMeters));
  const safeRadius = Math.min(1000, Math.max(50, Math.round(arrivalRadiusMeters)));
  const isNearShop = safeDistance <= safeRadius;

  if (safeDistance <= Math.min(80, safeRadius)) {
    return {
      state: 'arrived',
      badgeLabel: 'LLEGASTE',
      headline: 'Ya estás en el local',
      detail: 'Avisa al barbero en el chat o acércate a la silla cuando te llame.',
      leaveInMinutes: 0,
      turnReadyMinutes: safeTurn,
      routeMinutes: safeRoute,
      distanceMeters: safeDistance,
      isArrived: true,
      isNearShop: true,
      alertRadiusMeters: safeRadius,
    };
  }

  if (isNearShop) {
    return {
      state: 'leave_now',
      badgeLabel: `CERCA · ${safeDistance} m`,
      headline: `Estás cerca del local (${safeDistance} m)`,
      detail: `Entraste en tu radio de alerta de ${safeRadius} m. Avisa al barbero en el chat.`,
      leaveInMinutes: 0,
      turnReadyMinutes: safeTurn,
      routeMinutes: safeRoute,
      distanceMeters: safeDistance,
      isArrived: false,
      isNearShop: true,
      alertRadiusMeters: safeRadius,
    };
  }

  const leaveInMinutes = safeTurn - safeRoute;

  if (leaveInMinutes > 3) {
    return {
      state: 'wait',
      badgeLabel: `SAL EN ${leaveInMinutes} MIN`,
      headline: `Sal en ${leaveInMinutes} min`,
      detail: `Tu turno estará listo en ~${safeTurn} min y la ruta toma ${safeRoute} min.`,
      leaveInMinutes,
      turnReadyMinutes: safeTurn,
      routeMinutes: safeRoute,
      distanceMeters: safeDistance,
      isArrived: false,
      isNearShop: false,
      alertRadiusMeters: safeRadius,
    };
  }

  if (leaveInMinutes >= -3) {
    return {
      state: 'leave_now',
      badgeLabel: 'SAL AHORA',
      headline: 'Sal ahora mismo',
      detail: `Llegarás justo a tiempo: ruta ${safeRoute} min vs. turno en ~${safeTurn} min.`,
      leaveInMinutes: 0,
      turnReadyMinutes: safeTurn,
      routeMinutes: safeRoute,
      distanceMeters: safeDistance,
      isArrived: false,
      isNearShop: false,
      alertRadiusMeters: safeRadius,
    };
  }

  const lateBy = Math.abs(leaveInMinutes);
  return {
    state: 'late',
    badgeLabel: `VAS ${lateBy} MIN TARDE`,
    headline: `Vas ~${lateBy} min tarde`,
    detail: `Avisa en el chat que estás en camino (${safeRoute} min) para guardar tu turno.`,
    leaveInMinutes,
    turnReadyMinutes: safeTurn,
    routeMinutes: safeRoute,
    distanceMeters: safeDistance,
    isArrived: false,
    isNearShop: false,
    alertRadiusMeters: safeRadius,
  };
}
