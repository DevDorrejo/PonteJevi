import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RouteSyncService } from '../src/app/core/services/route-sync.service.ts';
import {
  CLEAN_DARK_MAP_TILE_URL,
  OSM_TILE_URL,
  parseNominatimPlace,
  parseNominatimSearchResults,
} from '../src/app/core/models/osm.model.ts';
import {
  estimateFallbackRoute,
  estimateTurnReadyMinutes,
  evaluateArrivalSync,
} from '../src/app/core/models/routing.model.ts';

function makeAppt(overrides = {}) {
  return {
    id: overrides.id ?? 'apt-1',
    clientId: overrides.clientId ?? 'c-1',
    clientName: overrides.clientName ?? 'Cliente',
    barberId: overrides.barberId ?? 'b-1',
    barberName: 'José',
    shopName: 'El Clásico',
    serviceId: 's-1',
    serviceName: 'Skin Fade',
    priceDop: 550,
    durationMinutes: overrides.durationMinutes ?? 30,
    dateLabel: 'Hoy',
    timeLabel: '12:00 PM',
    queueOrder: overrides.queueOrder ?? 1,
    isWalkIn: overrides.isWalkIn ?? false,
    status: overrides.status ?? 'confirmed',
    chairCode: 'Silla #1',
    createdAt: '2026-12-23T15:00:00Z',
    startedAt: overrides.startedAt,
  };
}

test('estimateFallbackRoute calcula distancia con factor vial y tiempos distintos para carro y a pie', () => {
  const origin = { latitude: 18.4628, longitude: -69.9182 };
  const dest = { latitude: 18.4721, longitude: -69.9396 };

  const driving = estimateFallbackRoute(origin, dest, 'driving', 1000);
  const walking = estimateFallbackRoute(origin, dest, 'walking', 1000);

  assert.equal(driving.source, 'fallback');
  assert.equal(driving.distanceMeters, walking.distanceMeters);
  assert.ok(driving.distanceMeters > 2000 && driving.distanceMeters < 4500);
  assert.ok(walking.durationMinutes > driving.durationMinutes);
  assert.ok(driving.polyline.length >= 2);
});

test('solo reutiliza una ruta para el origen, destino y modo vigentes', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => ({ ok: false }));
  const service = new RouteSyncService();
  const origin = { latitude: 18.4628, longitude: -69.9182 };
  const destination = { latitude: 18.4721, longitude: -69.9396 };
  const route = await service.fetchRoute(origin, destination);

  assert.equal(route.source, 'fallback');
  assert.equal(service.estimateFor({ ...origin }, { ...destination }), route);
  assert.equal(service.estimateFor({ ...origin, latitude: 18.46 }, destination), null);
  assert.equal(service.estimateFor(origin, { ...destination, latitude: 18.47 }), null);
  service.setTravelMode('walking');
  assert.equal(service.estimateFor(origin, destination), null);
});

test('estimateTurnReadyMinutes suma tiempo restante en silla, turnos previos e ignora cancelled/no_show', () => {
  const now = Date.parse('2026-12-23T15:30:00Z');
  const inChair = makeAppt({
    id: 'apt-chair',
    status: 'in_service',
    durationMinutes: 40,
    queueOrder: 1,
    startedAt: new Date(now - 15 * 60_000).toISOString(), // 25 min remaining
  });
  const cancelled = makeAppt({ id: 'apt-cancel', status: 'cancelled', durationMinutes: 60, queueOrder: 2 });
  const noShow = makeAppt({ id: 'apt-noshow', status: 'no_show', durationMinutes: 45, queueOrder: 3 });
  const walkIn = makeAppt({ id: 'apt-walk', status: 'confirmed', isWalkIn: true, durationMinutes: 20, queueOrder: 4 });
  const target = makeAppt({ id: 'apt-target', status: 'confirmed', durationMinutes: 30, queueOrder: 5 });

  const ready = estimateTurnReadyMinutes(target, [inChair, cancelled, noShow, walkIn, target], now);
  assert.equal(ready, 45); // 25 remaining + 20 walk-in

  assert.equal(estimateTurnReadyMinutes(makeAppt({ id: 'c', status: 'called' }), [inChair], now), 0);
  assert.equal(estimateTurnReadyMinutes(makeAppt({ id: 'i', status: 'in_service' }), [inChair], now), 0);
});

test('evaluateArrivalSync clasifica arrived, wait, leave_now y late', () => {
  const arrived = evaluateArrivalSync(15, 1, 50);
  assert.equal(arrived.state, 'arrived');
  assert.equal(arrived.isArrived, true);

  const wait = evaluateArrivalSync(25, 10, 2200);
  assert.equal(wait.state, 'wait');
  assert.equal(wait.leaveInMinutes, 15);

  const now = evaluateArrivalSync(12, 11, 2200);
  assert.equal(now.state, 'leave_now');

  const late = evaluateArrivalSync(8, 18, 4200);
  assert.equal(late.state, 'late');
  assert.ok(late.leaveInMinutes < -3);
});

test('OSM_TILE_URL usa OpenStreetMap gratuito sin CartoDB ni llaves API', () => {
  assert.match(OSM_TILE_URL, /^https:\/\/tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png$/);
  assert.ok(!OSM_TILE_URL.includes('cartocdn'));
  assert.ok(!/key=|token=|apikey=/i.test(OSM_TILE_URL));
});

test('CLEAN_DARK_MAP_TILE_URL usa Esri World Street Map sin CartoDB ni llaves API', () => {
  assert.equal(
    CLEAN_DARK_MAP_TILE_URL,
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
  );
  assert.ok(!CLEAN_DARK_MAP_TILE_URL.includes('cartocdn'));
  assert.ok(!/key=|token=|apikey=/i.test(CLEAN_DARK_MAP_TILE_URL));
});

test('parseNominatimSearchResults extrae dirección y sector en RD y descarta entradas inválidas', () => {
  const results = parseNominatimSearchResults([
    {
      lat: '18.4721',
      lon: '-69.9396',
      display_name: 'Avenida Winston Churchill 45, Piantini, Santo Domingo, República Dominicana',
      address: {
        road: 'Avenida Winston Churchill',
        house_number: '45',
        neighbourhood: 'Piantini',
        city: 'Santo Domingo',
      },
    },
    {
      lat: 'not-a-number',
      lon: '-69.9',
      display_name: 'Inválida',
    },
    null,
    {
      lat: 18.485,
      lon: -69.931,
      name: 'Plaza Central',
      display_name: 'Plaza Central, Ensanche Paraíso, Santo Domingo',
      address: {
        suburb: 'Ensanche Paraíso',
        city: 'Santo Domingo',
      },
    },
  ]);

  assert.equal(results.length, 2);
  assert.equal(results[0].shortAddress, 'Avenida Winston Churchill 45');
  assert.equal(results[0].district, 'Piantini');
  assert.equal(results[0].latitude, 18.4721);
  assert.equal(results[0].longitude, -69.9396);
  assert.equal(results[1].shortAddress, 'Plaza Central');
  assert.equal(results[1].district, 'Ensanche Paraíso');
});

test('parseNominatimPlace procesa geocodificación inversa y rechaza payloads malformados', () => {
  const parsed = parseNominatimPlace({
    lat: '18.4628',
    lon: '-69.9182',
    display_name: 'Calle El Conde, Zona Colonial, Santo Domingo',
    address: {
      road: 'Calle El Conde',
      city_district: 'Zona Colonial',
      city: 'Santo Domingo',
    },
  });

  assert.ok(parsed);
  assert.equal(parsed.shortAddress, 'Calle El Conde');
  assert.equal(parsed.district, 'Zona Colonial');
  assert.equal(parsed.latitude, 18.4628);
  assert.equal(parsed.longitude, -69.9182);

  assert.equal(parseNominatimPlace(null), null);
  assert.equal(parseNominatimPlace({}), null);
  assert.equal(parseNominatimPlace({ lat: '', lon: '-69.9' }), null);
});
