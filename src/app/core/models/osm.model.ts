export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_TILE_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
export const OSM_MAX_ZOOM = 19;
export const NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';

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
