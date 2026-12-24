import { Injectable } from '@angular/core';
import {
  NOMINATIM_BASE_URL,
  OsmPlaceResult,
  parseNominatimPlace,
  parseNominatimSearchResults,
} from '../models/osm.model';

const NOMINATIM_TIMEOUT_MS = 4500;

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
}
