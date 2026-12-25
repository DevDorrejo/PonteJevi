import '@angular/compiler';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NgZone, createEnvironmentInjector } from '@angular/core';
import {
  DEFAULT_GEOFENCE_ZONES,
  buildGeofenceWalkWaypoints,
  classifyLocationError,
  evaluateGeofence,
  haversineDistanceMeters,
} from '../src/app/core/models/location.model.ts';
import {
  GEOLOCATION_ADAPTER_OVERRIDE,
  GeolocationService,
} from '../src/app/core/services/geolocation.service.ts';

function createNoopNgZone() {
  return { run: (fn) => fn() };
}

test('haversineDistanceMeters calcula distancia exacta, simetría y escalas reales', () => {
  const piantini = DEFAULT_GEOFENCE_ZONES[0].center; // 18.4721, -69.9396
  const uapaSantiago = DEFAULT_GEOFENCE_ZONES[2].center; // 19.4517, -70.6970

  assert.equal(haversineDistanceMeters(piantini, piantini), 0);

  const d1 = haversineDistanceMeters(piantini, uapaSantiago);
  const d2 = haversineDistanceMeters(uapaSantiago, piantini);
  assert.ok(Math.abs(d1 - d2) < 1e-6);
  assert.ok(d1 > 130_000 && d1 < 140_000, `Esperado ~135 km, recibido ${d1}`);

  const deltaLat = haversineDistanceMeters(
    { latitude: 18.4721, longitude: -69.9396 },
    { latitude: 18.4731, longitude: -69.9396 }
  );
  assert.ok(deltaLat > 110 && deltaLat < 112.5, `Esperado ~111 m, recibido ${deltaLat}`);
});

test('evaluateGeofence distingue dentro, borde exacto y fuera con marginMeters', () => {
  const zone = {
    id: 'test-zone',
    name: 'Zona Prueba',
    subtitle: 'Santo Domingo',
    center: { latitude: 18.4721, longitude: -69.9396 },
    radiusMeters: 250,
  };

  const inside = evaluateGeofence(zone.center, zone, 1000);
  assert.equal(inside.isInside, true);
  assert.equal(inside.distanceMeters, 0);
  assert.equal(inside.marginMeters, 250);

  // ~111.19 m al norte -> dentro
  const near = evaluateGeofence({ latitude: 18.4731, longitude: -69.9396 }, zone, 1001);
  assert.equal(near.isInside, true);
  assert.ok(near.marginMeters > 135 && near.marginMeters < 142);

  // Borde exacto usando la misma distancia calculada como radio
  const exactDist = haversineDistanceMeters(
    zone.center,
    { latitude: 18.4751, longitude: -69.9396 }
  );
  const boundary = evaluateGeofence(
    { latitude: 18.4751, longitude: -69.9396 },
    { ...zone, radiusMeters: exactDist },
    1002
  );
  assert.equal(boundary.isInside, true);
  assert.equal(boundary.marginMeters, 0);

  // ~556 m al norte -> fuera
  const outside = evaluateGeofence({ latitude: 18.4771, longitude: -69.9396 }, zone, 1003);
  assert.equal(outside.isInside, false);
  assert.ok(outside.distanceMeters > 500);
  assert.ok(outside.marginMeters > 250);
});

test('classifyLocationError categoriza permisos, GPS apagado, sin señal, timeout y respaldo', () => {
  assert.equal(
    classifyLocationError({ code: 1, message: 'User denied Geolocation' }).code,
    'PERMISSION_DENIED'
  );
  assert.equal(
    classifyLocationError({
      code: 1,
      message: 'Location permission denied. Review app permissions in settings.',
    }).code,
    'PERMISSION_DENIED'
  );
  assert.equal(
    classifyLocationError(
      new Error('Location permission denied. Review app permissions in settings.')
    ).code,
    'PERMISSION_DENIED'
  );
  assert.equal(
    classifyLocationError('Location permission denied. Review app permissions in settings.').code,
    'PERMISSION_DENIED'
  );
  assert.equal(
    classifyLocationError(new Error('Location services are not enabled')).code,
    'GPS_DISABLED'
  );
  assert.equal(
    classifyLocationError(new Error('Location settings error.')).code,
    'GPS_DISABLED'
  );
  assert.equal(
    classifyLocationError({ code: 2, message: 'Position unavailable' }).code,
    'NO_SIGNAL'
  );
  assert.equal(
    classifyLocationError({ code: 3, message: 'Timeout expired' }).code,
    'TIMEOUT'
  );
  assert.equal(
    classifyLocationError(new Error('Geolocation not supported')).code,
    'UNSUPPORTED'
  );
  assert.equal(classifyLocationError(new Error('Fallo genérico')).code, 'UNKNOWN');
});

test('GeolocationService ejecuta getCurrentLocation, watchPosition, distancia, geocerca y errores', async (t) => {
  let watchCb;
  let clearedId = null;

  const fakeAdapter = {
    async checkPermissions() {
      return { location: 'granted', coarseLocation: 'granted' };
    },
    async requestPermissions() {
      return { location: 'granted', coarseLocation: 'granted' };
    },
    async getCurrentPosition() {
      return {
        timestamp: 1000,
        coords: {
          latitude: 18.4721,
          longitude: -69.9396,
          accuracy: 8.5,
          altitude: 22,
          altitudeAccuracy: 4,
          heading: 90,
          speed: 0,
        },
      };
    },
    async watchPosition(_options, callback) {
      watchCb = callback;
      return 'watch-1';
    },
    async clearWatch({ id }) {
      clearedId = id;
    },
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: GEOLOCATION_ADAPTER_OVERRIDE, useValue: fakeAdapter },
    { provide: GeolocationService, useClass: GeolocationService },
  ]);
  t.after(() => injector.destroy());

  const geo = injector.get(GeolocationService);

  const initial = await geo.getCurrentLocation();
  assert.ok(initial);
  assert.equal(geo.permissionState(), 'granted');
  assert.equal(geo.geofenceEvaluation()?.isInside, true);

  assert.equal(await geo.startTracking(), true);
  assert.equal(geo.isTracking(), true);
  assert.equal(geo.watchId(), 'watch-1');

  // Punto 1 (dentro del radio de 250 m)
  watchCb({
    timestamp: 2000,
    coords: {
      latitude: 18.4721,
      longitude: -69.9396,
      accuracy: 6,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: 1.2,
    },
  });

  // Punto 2 (~556 m al norte -> sale de la geocerca de 250 m)
  watchCb({
    timestamp: 3000,
    coords: {
      latitude: 18.4771,
      longitude: -69.9396,
      accuracy: 7,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: 1.5,
    },
  });

  // Punto 3 (regresa al centro -> entra a la geocerca)
  watchCb({
    timestamp: 4000,
    coords: {
      latitude: 18.4721,
      longitude: -69.9396,
      accuracy: 5,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: 0,
    },
  });

  assert.equal(geo.updateCount(), 3);
  assert.equal(geo.trackPath().length, 3);
  assert.ok(geo.totalDistanceMeters() > 1000);
  assert.equal(geo.geofenceEvents().length, 2);
  assert.equal(geo.geofenceEvents()[0].type, 'enter');
  assert.equal(geo.geofenceEvents()[1].type, 'exit');

  // Error de GPS desactivado durante el watch detiene la escucha automáticamente
  watchCb(null, new Error('Location services are not enabled'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(geo.lastError()?.code, 'GPS_DISABLED');
  assert.equal(geo.isTracking(), false);
  assert.equal(clearedId, 'watch-1');
});

test('GeolocationService registra PERMISSION_DENIED cuando el usuario rechaza permisos', async (t) => {
  const deniedAdapter = {
    async checkPermissions() {
      return { location: 'denied', coarseLocation: 'denied' };
    },
    async requestPermissions() {
      return { location: 'denied', coarseLocation: 'denied' };
    },
    async getCurrentPosition() {
      throw new Error('Should not be called');
    },
    async watchPosition() {
      throw new Error('Should not be called');
    },
    async clearWatch() {},
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: GEOLOCATION_ADAPTER_OVERRIDE, useValue: deniedAdapter },
    { provide: GeolocationService, useClass: GeolocationService },
  ]);
  t.after(() => injector.destroy());

  const geo = injector.get(GeolocationService);
  const reading = await geo.getCurrentLocation();
  assert.equal(reading, null);
  assert.equal(geo.permissionState(), 'denied');
  assert.equal(geo.lastError()?.code, 'PERMISSION_DENIED');
});

test('GeolocationService detiene la consulta y registra GPS_DISABLED si checkPermissions indica ubicación apagada', async (t) => {
  let getCurrentPositionCalls = 0;
  const disabledAdapter = {
    async checkPermissions() {
      throw new Error('Location services are not enabled');
    },
    async requestPermissions() {
      throw new Error('Location services are not enabled');
    },
    async getCurrentPosition() {
      getCurrentPositionCalls += 1;
      throw new Error('Should not reach getCurrentPosition');
    },
    async watchPosition() {
      throw new Error('Should not reach watchPosition');
    },
    async clearWatch() {},
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: GEOLOCATION_ADAPTER_OVERRIDE, useValue: disabledAdapter },
    { provide: GeolocationService, useClass: GeolocationService },
  ]);
  t.after(() => injector.destroy());

  const geo = injector.get(GeolocationService);
  const reading = await geo.getCurrentLocation();
  assert.equal(reading, null);
  assert.equal(getCurrentPositionCalls, 0);
  assert.equal(geo.lastError()?.code, 'GPS_DISABLED');
});

test('GeolocationService permite eliminar y volver a crear un punto de geocerca conservando el radio', async (t) => {
  const fakeAdapter = {
    async checkPermissions() {
      return { location: 'granted', coarseLocation: 'granted' };
    },
    async requestPermissions() {
      return { location: 'granted', coarseLocation: 'granted' };
    },
    async getCurrentPosition() {
      return {
        timestamp: 5000,
        coords: {
          latitude: 18.4743,
          longitude: -69.896,
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
      };
    },
    async watchPosition() {
      return 'watch-gf';
    },
    async clearWatch() {},
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: GEOLOCATION_ADAPTER_OVERRIDE, useValue: fakeAdapter },
    { provide: GeolocationService, useClass: GeolocationService },
  ]);
  t.after(() => injector.destroy());

  const geo = injector.get(GeolocationService);
  await geo.getCurrentLocation();
  geo.setGeofenceRadius(400);
  assert.equal(geo.geofenceRadiusMeters(), 400);
  assert.ok(geo.geofenceEvaluation());

  geo.clearGeofenceZone();
  assert.equal(geo.geofenceZone(), null);
  assert.equal(geo.geofenceEvaluation(), null);
  assert.equal(geo.geofenceRadiusMeters(), 400);

  geo.setGeofenceCenter({ latitude: 18.4743, longitude: -69.896 }, 'Punto en el mapa');
  assert.equal(geo.geofenceZone()?.radiusMeters, 400);
  assert.equal(geo.geofenceEvaluation()?.isInside, true);
});

test('buildGeofenceWalkWaypoints inicia fuera, cruza por el centro y sale fuera de la geocerca', () => {
  const zone = DEFAULT_GEOFENCE_ZONES[0];
  const points = buildGeofenceWalkWaypoints(zone, 16);
  assert.equal(points.length, 17);

  const startDist = haversineDistanceMeters(points[0], zone.center);
  const midDist = haversineDistanceMeters(points[8], zone.center);
  const endDist = haversineDistanceMeters(points[16], zone.center);

  assert.ok(startDist > zone.radiusMeters, `Inicio debe quedar fuera (${startDist} m)`);
  assert.equal(midDist, 0, 'Punto medio debe pasar exactamente por el centro');
  assert.ok(endDist > zone.radiusMeters, `Final debe quedar fuera (${endDist} m)`);
});

test('GeolocationService simula movimiento en geocerca sin alterar currentPosition real y restaura GPS real', async (t) => {
  const realPos = {
    timestamp: 7000,
    coords: {
      latitude: 18.4743,
      longitude: -69.896,
      accuracy: 11,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
  };
  const fakeAdapter = {
    async checkPermissions() {
      return { location: 'granted', coarseLocation: 'granted' };
    },
    async requestPermissions() {
      return { location: 'granted', coarseLocation: 'granted' };
    },
    async getCurrentPosition() {
      return realPos;
    },
    async watchPosition() {
      return 'watch-sim';
    },
    async clearWatch() {},
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: GEOLOCATION_ADAPTER_OVERRIDE, useValue: fakeAdapter },
    { provide: GeolocationService, useClass: GeolocationService },
  ]);
  t.after(() => injector.destroy());

  const geo = injector.get(GeolocationService);
  await geo.getCurrentLocation();
  const piantini = DEFAULT_GEOFENCE_ZONES[0];
  geo.setGeofenceZone(piantini);
  assert.equal(geo.geofenceEvaluation()?.isInside, false);

  const waypoints = buildGeofenceWalkWaypoints(piantini, 16);
  geo.setSimulatedGeofencePoint(waypoints[0]); // Fuera
  assert.equal(geo.isUsingSimulatedGeofencePoint(), true);
  assert.equal(geo.geofenceEvaluation()?.isInside, false);

  geo.setSimulatedGeofencePoint(waypoints[8]); // Centro (entra)
  assert.equal(geo.geofenceEvaluation()?.isInside, true);
  assert.equal(geo.geofenceEvents()[0].type, 'enter');

  geo.setSimulatedGeofencePoint(waypoints[16]); // Sale
  assert.equal(geo.geofenceEvaluation()?.isInside, false);
  assert.equal(geo.geofenceEvents()[0].type, 'exit');

  // El GPS real permanece intacto
  assert.equal(geo.currentPosition()?.latitude, 18.4743);
  assert.equal(geo.currentPosition()?.longitude, -69.896);

  geo.clearSimulatedGeofencePoint();
  assert.equal(geo.isUsingSimulatedGeofencePoint(), false);
  assert.equal(geo.geofenceEvaluation()?.isInside, false);
  assert.ok((geo.geofenceEvaluation()?.distanceMeters ?? 0) > 4000);
});

test('GeolocationService acepta permiso aproximado (coarseLocation granted) en Android 12+', async (t) => {
  const coarseOnlyAdapter = {
    async checkPermissions() {
      return { location: 'denied', coarseLocation: 'granted' };
    },
    async requestPermissions() {
      return { location: 'denied', coarseLocation: 'granted' };
    },
    async getCurrentPosition() {
      return {
        timestamp: 6000,
        coords: {
          latitude: 18.4721,
          longitude: -69.9396,
          accuracy: 35,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
      };
    },
    async watchPosition() {
      return 'w-coarse';
    },
    async clearWatch() {},
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: GEOLOCATION_ADAPTER_OVERRIDE, useValue: coarseOnlyAdapter },
    { provide: GeolocationService, useClass: GeolocationService },
  ]);
  t.after(() => injector.destroy());

  const geo = injector.get(GeolocationService);
  const reading = await geo.getCurrentLocation(true);
  assert.ok(reading);
  assert.equal(geo.permissionState(), 'granted');
  assert.equal(reading.latitude, 18.4721);
});

test('GeolocationService reintenta con enableHighAccuracy false si el GPS de alta precisión expira', async (t) => {
  const calls = [];
  const fallbackAdapter = {
    async checkPermissions() {
      return { location: 'granted', coarseLocation: 'granted' };
    },
    async requestPermissions() {
      return { location: 'granted', coarseLocation: 'granted' };
    },
    async getCurrentPosition(opts) {
      calls.push(opts?.enableHighAccuracy);
      if (opts?.enableHighAccuracy) {
        throw { code: 3, message: 'Timeout expired' };
      }
      return {
        timestamp: 7000,
        coords: {
          latitude: 18.481,
          longitude: -69.929,
          accuracy: 42,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
      };
    },
    async watchPosition() {
      return 'w-fb';
    },
    async clearWatch() {},
  };

  const injector = createEnvironmentInjector([
    { provide: NgZone, useValue: createNoopNgZone() },
    { provide: GEOLOCATION_ADAPTER_OVERRIDE, useValue: fallbackAdapter },
    { provide: GeolocationService, useClass: GeolocationService },
  ]);
  t.after(() => injector.destroy());

  const geo = injector.get(GeolocationService);
  const reading = await geo.getCurrentLocation(true);
  assert.ok(reading);
  assert.deepEqual(calls, [true, false]);
  assert.equal(reading.latitude, 18.481);
  assert.equal(geo.lastError(), null);
});
