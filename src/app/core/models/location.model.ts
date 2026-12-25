// Modelos de geolocalización, geocerca Haversine y manejo de errores.

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface GeoReading extends GeoPoint {
  accuracy: number;
  altitude: number | null;
  altitudeAccuracy: number | null;
  heading: number | null;
  speed: number | null;
  timestamp: number;
}

export type LocationPermissionState =
  | 'granted'
  | 'denied'
  | 'prompt'
  | 'prompt-with-rationale'
  | 'unknown';

export type LocationErrorCode =
  | 'PERMISSION_DENIED'
  | 'GPS_DISABLED'
  | 'NO_SIGNAL'
  | 'TIMEOUT'
  | 'UNSUPPORTED'
  | 'UNKNOWN';

export interface LocationErrorInfo {
  code: LocationErrorCode;
  title: string;
  message: string;
  guidance: string;
  rawMessage?: string;
  timestamp: number;
}

export interface GeofenceZone {
  id: string;
  name: string;
  subtitle: string;
  center: GeoPoint;
  radiusMeters: number;
}

export interface GeofenceEvaluation {
  isInside: boolean;
  distanceMeters: number;
  radiusMeters: number;
  marginMeters: number;
  zone: GeofenceZone;
  evaluatedAt: number;
}

export interface GeofenceTransitionEvent {
  id: string;
  type: 'enter' | 'exit';
  zoneName: string;
  distanceMeters: number;
  radiusMeters: number;
  timestamp: number;
}

export const EARTH_RADIUS_METERS = 6_371_000;

export const DEFAULT_GEOFENCE_ZONES: GeofenceZone[] = [
  {
    id: 'barberia-piantini',
    name: 'Barbería El Clásico',
    subtitle: 'Piantini, Santo Domingo',
    center: { latitude: 18.4721, longitude: -69.9396 },
    radiusMeters: 250,
  },
  {
    id: 'zona-colonial',
    name: 'Sucursal Zona Colonial',
    subtitle: 'Calle El Conde, Santo Domingo',
    center: { latitude: 18.4730, longitude: -69.8834 },
    radiusMeters: 300,
  },
  {
    id: 'uapa-santiago',
    name: 'Campus UAPA Santiago',
    subtitle: 'Av. Hispanoamericana, Santiago',
    center: { latitude: 19.4517, longitude: -70.6970 },
    radiusMeters: 350,
  },
];

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Calcula la distancia geodésica en metros entre dos coordenadas mediante la fórmula de Haversine.
 */
export function haversineDistanceMeters(a: GeoPoint, b: GeoPoint): number {
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);

  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const clamped = Math.min(1, Math.max(0, h));
  const c = 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));

  return EARTH_RADIUS_METERS * c;
}

/**
 * Evalúa si un punto está dentro de una geocerca circular usando Haversine.
 */
export function evaluateGeofence(
  point: GeoPoint,
  zone: GeofenceZone,
  now = Date.now()
): GeofenceEvaluation {
  const distanceMeters = haversineDistanceMeters(point, zone.center);
  const radiusMeters = Math.max(1, zone.radiusMeters);
  const isInside = distanceMeters <= radiusMeters;
  const marginMeters = Math.abs(radiusMeters - distanceMeters);

  return {
    isInside,
    distanceMeters,
    radiusMeters,
    marginMeters,
    zone,
    evaluatedAt: now,
  };
}

/**
 * Clasifica errores de @capacitor/geolocation y GeolocationPositionError en mensajes claros.
 */
export function classifyLocationError(error: unknown, now = Date.now()): LocationErrorInfo {
  const obj = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : null;
  const rawMessage =
    typeof error === 'string'
      ? error
      : typeof obj?.['message'] === 'string'
        ? obj['message']
        : '';
  const rawCode = typeof obj?.['code'] === 'number' ? obj['code'] : undefined;
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('not supported') ||
    lower.includes('unsupported') ||
    lower.includes('no geolocation')
  ) {
    return {
      code: 'UNSUPPORTED',
      title: 'Geolocalización no soportada',
      message: 'Este navegador o dispositivo no expone servicios de ubicación compatibles.',
      guidance: 'Prueba en un dispositivo Android físico o en un navegador moderno sobre HTTPS/localhost.',
      rawMessage: rawMessage || undefined,
      timestamp: now,
    };
  }

  const isPermissionMessage =
    lower.includes('denied') ||
    lower.includes('permission') ||
    lower.includes('permiso');

  if (
    lower.includes('location services are not enabled') ||
    lower.includes('location disabled') ||
    lower.includes('gps disabled') ||
    lower.includes('gps is disabled') ||
    lower.includes('gps desactivado') ||
    (!isPermissionMessage && (lower.includes('disabled') || lower.includes('settings')))
  ) {
    return {
      code: 'GPS_DISABLED',
      title: 'GPS o ubicación desactivados',
      message: 'Los servicios de ubicación del dispositivo están apagados o restringidos en el sistema.',
      guidance: 'Activa la Ubicación / GPS en los ajustes rápidos del teléfono y vuelve a intentar.',
      rawMessage: rawMessage || undefined,
      timestamp: now,
    };
  }

  if (rawCode === 1 || isPermissionMessage) {
    return {
      code: 'PERMISSION_DENIED',
      title: 'Permiso de ubicación denegado',
      message: 'La aplicación no tiene autorización para consultar tu posición GPS.',
      guidance: 'Pulsa "Solicitar permisos" o habilita Ubicación (Precisa) para Ponte Jevi en Ajustes > Aplicaciones.',
      rawMessage: rawMessage || undefined,
      timestamp: now,
    };
  }

  if (rawCode === 3 || lower.includes('timeout') || lower.includes('timed out') || lower.includes('tiempo')) {
    return {
      code: 'TIMEOUT',
      title: 'Tiempo de espera agotado',
      message: 'El receptor GPS tardó demasiado en fijar las coordenadas actuales.',
      guidance: 'Acércate a una ventana o zona abierta con vista al cielo e intenta nuevamente.',
      rawMessage: rawMessage || undefined,
      timestamp: now,
    };
  }

  if (
    rawCode === 2 ||
    lower.includes('unavailable') ||
    lower.includes('no signal') ||
    lower.includes('sin señal') ||
    lower.includes('unable to retrieve') ||
    lower.includes('position unavailable')
  ) {
    return {
      code: 'NO_SIGNAL',
      title: 'Sin señal GPS disponible',
      message: 'No se pudo obtener una lectura satelital o de red confiable en este momento.',
      guidance: 'Verifica que el GPS esté encendido, evita sótanos o techos metálicos y reintenta.',
      rawMessage: rawMessage || undefined,
      timestamp: now,
    };
  }

  return {
    code: 'UNKNOWN',
    title: 'Error de geolocalización',
    message: rawMessage || 'Ocurrió un error inesperado al consultar la ubicación del dispositivo.',
    guidance: 'Comprueba permisos y estado del GPS antes de reintentar.',
    rawMessage: rawMessage || undefined,
    timestamp: now,
  };
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) {
    return '0 m';
  }
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(2)} km`;
}

export function formatCoord(value: number, digits = 6): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  return value.toFixed(digits);
}

export function isValidGeoPoint(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

/**
 * Genera una trayectoria lineal sur-norte que cruza la geocerca activa (fuera -> centro -> fuera)
 * para simular el movimiento del punto de prueba sin alterar el GPS real.
 */
export function buildGeofenceWalkWaypoints(zone: GeofenceZone, steps = 16): GeoPoint[] {
  const totalSteps = Math.max(4, Math.round(steps));
  const halfSpanMeters = Math.max(zone.radiusMeters * 1.6, zone.radiusMeters + 40);
  const points: GeoPoint[] = [];

  for (let i = 0; i <= totalSteps; i += 1) {
    const t = -1 + (2 * i) / totalSteps;
    const deltaLat = (t * halfSpanMeters) / 111_320;
    const latitude = Math.min(89.9, Math.max(-89.9, zone.center.latitude + deltaLat));
    points.push({
      latitude,
      longitude: zone.center.longitude,
    });
  }

  return points;
}

export const QUICK_REBOOK_MAX_DISTANCE_METERS = 5000;

export function filterNearbyCompletedBarbers<
  T extends { id: string; isAvailable: boolean; deletedAt?: string | null },
>(options: {
  barbers: readonly T[];
  completedBarberIds: ReadonlySet<string>;
  origin: GeoPoint | null;
  getDistanceMeters: (barberId: string, origin: GeoPoint) => number | null;
  maxDistanceMeters?: number;
  limit?: number;
}): Array<{ barber: T; distanceMeters: number }> {
  const {
    barbers,
    completedBarberIds,
    origin,
    getDistanceMeters,
    maxDistanceMeters = QUICK_REBOOK_MAX_DISTANCE_METERS,
    limit = 4,
  } = options;
  if (!origin || completedBarberIds.size === 0) return [];
  const matches: Array<{ barber: T; distanceMeters: number }> = [];
  for (const barber of barbers) {
    if (barber.deletedAt || !barber.isAvailable) continue;
    if (!completedBarberIds.has(barber.id)) continue;
    const distanceMeters = getDistanceMeters(barber.id, origin);
    if (
      distanceMeters === null ||
      !Number.isFinite(distanceMeters) ||
      distanceMeters > maxDistanceMeters
    ) {
      continue;
    }
    matches.push({ barber, distanceMeters });
  }
  return matches.sort((a, b) => a.distanceMeters - b.distanceMeters).slice(0, limit);
}
