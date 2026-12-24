import { Injectable } from '@angular/core';
import {
  NOMINATIM_BASE_URL,
  NearbyLandmark,
  OVERPASS_ENDPOINTS,
  OsmPlaceResult,
  buildNominatimFallbackLandmarks,
  parseNominatimPlace,
  parseNominatimSearchResults,
  parseOverpassLandmarks,
} from '../models/osm.model';

const NOMINATIM_TIMEOUT_MS = 4500;
const OVERPASS_TIMEOUT_MS = 6500;

@Injectable({ providedIn: 'root' })
export class OsmGeocodingService {
  async searchAddress(query: string, limit = 5): Promise<OsmPlaceResult[]> {
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      return [];
    }

    const url =
      `${NOMINATIM_BASE_URL}/search?format=jsonv2&addressdetails=1&countrycodes=do` +
      `&limit=${limit}&q=${encodeURIComponent(trimmed)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NOMINATIM_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'Accept-Language': 'es' },
      });
      if (!response.ok) {
        return [];
      }
      const data = await response.json();
      return parseNominatimSearchResults(data);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  async reverseGeocode(latitude: number, longitude: number): Promise<OsmPlaceResult | null> {
    const url =
      `${NOMINATIM_BASE_URL}/reverse?format=jsonv2&addressdetails=1` +
      `&lat=${latitude}&lon=${longitude}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NOMINATIM_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'Accept-Language': 'es' },
      });
      if (!response.ok) {
        return null;
      }
      const data = await response.json();
      return parseNominatimPlace(data);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchNearbyLandmarks(
    latitude: number,
    longitude: number,
    radiusMeters = 320
  ): Promise<NearbyLandmark[]> {
    const r = Math.max(80, Math.min(500, Math.round(radiusMeters)));
    const query =
      `[out:json][timeout:6];` +
      `(nwr["name"](around:${r},${latitude},${longitude}););` +
      `out center 20;`;

    for (const endpoint of OVERPASS_ENDPOINTS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });
        if (!response.ok) continue;
        const data = await response.json();
        const parsed = parseOverpassLandmarks(data, { latitude, longitude });
        if (parsed.length > 0) return parsed;
      } catch {
        // Try next mirror or Nominatim fallback below.
      } finally {
        clearTimeout(timer);
      }
    }

    const fallbackPlace = await this.reverseGeocode(latitude, longitude);
    return buildNominatimFallbackLandmarks(fallbackPlace, { latitude, longitude });
  }
}
