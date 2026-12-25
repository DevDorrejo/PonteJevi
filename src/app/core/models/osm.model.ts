import { GeoPoint, haversineDistanceMeters } from './location.model';

export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_TILE_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
export const OSM_MAX_ZOOM = 19;
export const CLEAN_DARK_MAP_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
export const CLEAN_DARK_MAP_ATTRIBUTION = 'Tiles © Esri';
export const CLEAN_DARK_MAP_SUBDOMAINS = '';
export const ESRI_SATELLITE_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const ESRI_SATELLITE_ATTRIBUTION = 'Imagery © Esri';
export const ESRI_SATELLITE_MAX_ZOOM = 19;
export const NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
export const OVERPASS_API_URL = OVERPASS_ENDPOINTS[0];

export interface NearbyLandmark {
  name: string;
  kind: string;
  distanceMeters: number;
  latitude: number;
  longitude: number;
}

export interface OsmPlaceResult {
  displayName: string;
  shortAddress: string;
  district: string;
  latitude: number;
  longitude: number;
}

interface NominatimAddress {
  road?: string;
  house_number?: string;
  neighbourhood?: string;
  suburb?: string;
  city_district?: string;
  town?: string;
  city?: string;
  state?: string;
}

interface NominatimRawPlace {
  lat?: string | number;
  lon?: string | number;
  name?: string;
  display_name?: string;
  address?: NominatimAddress;
}

export function parseNominatimPlace(raw: unknown): OsmPlaceResult | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const obj = raw as NominatimRawPlace;
  const latitude = Number(obj.lat);
  const longitude = Number(obj.lon);
  if (
    obj.lat === undefined ||
    obj.lat === '' ||
    obj.lon === undefined ||
    obj.lon === '' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return null;
  }

  const displayName = typeof obj.display_name === 'string' ? obj.display_name.trim() : '';
  const addr = obj.address && typeof obj.address === 'object' ? obj.address : undefined;

  const road = typeof addr?.road === 'string' ? addr.road.trim() : '';
  const houseNumber = typeof addr?.house_number === 'string' ? addr.house_number.trim() : '';
  const street = [road, houseNumber].filter(Boolean).join(' ').trim();

  const fallbackName =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim()
      : displayName
        ? displayName.split(',')[0].trim()
        : '';

  const shortAddress = street || fallbackName;
  const district = (
    addr?.neighbourhood ||
    addr?.suburb ||
    addr?.city_district ||
    addr?.town ||
    addr?.city ||
    addr?.state ||
    ''
  ).trim();

  return {
    displayName: displayName || shortAddress,
    shortAddress,
    district,
    latitude,
    longitude,
  };
}

export function parseNominatimSearchResults(raw: unknown): OsmPlaceResult[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const results: OsmPlaceResult[] = [];
  for (const item of raw) {
    const parsed = parseNominatimPlace(item);
    if (parsed) {
      results.push(parsed);
    }
  }
  return results;
}

interface OverpassElement {
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string | undefined>;
}

function classifyLandmarkKind(tags: Record<string, string | undefined>): string {
  if (tags['amenity'] === 'restaurant' || tags['amenity'] === 'cafe' || tags['amenity'] === 'fast_food') {
    return 'Restaurante';
  }
  if (tags['amenity'] === 'pharmacy' || tags['amenity'] === 'hospital' || tags['amenity'] === 'clinic') {
    return 'Salud';
  }
  if (tags['amenity'] === 'bank' || tags['amenity'] === 'atm') {
    return 'Banco';
  }
  if (tags['amenity'] === 'school' || tags['amenity'] === 'university') {
    return 'Educación';
  }
  if (tags['shop']) {
    return 'Comercio';
  }
  if (tags['building']) {
    return 'Edificio / Casa';
  }
  if (tags['highway']) {
    return 'Calle';
  }
  return 'Referencia';
}

export function parseOverpassLandmarks(raw: unknown, origin: GeoPoint): NearbyLandmark[] {
  if (!raw || typeof raw !== 'object') return [];
  const elements = (raw as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) return [];

  const seen = new Set<string>();
  const list: NearbyLandmark[] = [];

  for (const entry of elements) {
    const el = entry as OverpassElement;
    const tags = el?.tags;
    const name = tags?.['name']?.trim();
    if (!name) continue;

    const norm = name.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(norm)) continue;

    const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
    const lon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      continue;
    }

    seen.add(norm);
    const distanceMeters = Math.round(haversineDistanceMeters(origin, { latitude: lat, longitude: lon }));
    list.push({
      name,
      kind: classifyLandmarkKind(tags ?? {}),
      distanceMeters,
      latitude: lat,
      longitude: lon,
    });
  }

  return list.sort((a, b) => a.distanceMeters - b.distanceMeters).slice(0, 8);
}

export function buildNominatimFallbackLandmarks(
  place: OsmPlaceResult | null,
  origin: GeoPoint
): NearbyLandmark[] {
  if (!place) return [];
  const label = place.shortAddress?.trim() || place.district?.trim() || '';
  if (!label) return [];
  const distanceMeters = Math.round(
    haversineDistanceMeters(origin, { latitude: place.latitude, longitude: place.longitude })
  );
  const items: NearbyLandmark[] = [
    {
      name: label,
      kind: place.shortAddress?.trim() ? 'Calle' : 'Sector',
      distanceMeters,
      latitude: place.latitude,
      longitude: place.longitude,
    },
  ];
  const dist = place.district?.trim();
  if (dist && dist.toLowerCase() !== label.toLowerCase()) {
    items.push({
      name: dist,
      kind: 'Sector',
      distanceMeters,
      latitude: place.latitude,
      longitude: place.longitude,
    });
  }
  return items;
}

export function buildExternalNavigationUrl(
  latitude: number,
  longitude: number,
  label = 'Barbería',
  platform: 'android' | 'ios' | 'web' = 'web'
): string {
  const encodedLabel = encodeURIComponent((label || 'Barbería').trim());
  if (platform === 'android') {
    return `geo:${latitude},${longitude}?q=${latitude},${longitude}(${encodedLabel})`;
  }
  if (platform === 'ios') {
    return `https://maps.apple.com/?daddr=${latitude},${longitude}&q=${encodedLabel}`;
  }
  return `https://www.openstreetmap.org/directions?to=${latitude}%2C${longitude}`;
}

export function openExternalNavigationApp(
  latitude: number,
  longitude: number,
  label = 'Barbería'
): void {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/android/i.test(ua)) {
    const url = buildExternalNavigationUrl(latitude, longitude, label, 'android');
    const win = window.open(url, '_system');
    if (!win) {
      window.location.href = url;
    }
    return;
  }
  const platform = /iphone|ipad|ipod/i.test(ua) ? 'ios' : 'web';
  const url = buildExternalNavigationUrl(latitude, longitude, label, platform);
  window.open(url, '_blank', 'noopener');
}
