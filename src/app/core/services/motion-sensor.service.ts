import { Injectable, InjectionToken, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { PluginListenerHandle } from '@capacitor/core';
import {
  AccelListener,
  AccelListenerEvent,
  Motion,
  OrientationListener,
  OrientationListenerEvent,
} from '@capacitor/motion';
import {
  AccelReading,
  OrientationReading,
  computeVectorMagnitude,
} from '../models/location.model';

export type MotionSensorStatus =
  | 'idle'
  | 'listening'
  | 'waiting_data'
  | 'denied'
  | 'unsupported'
  | 'error';

export interface MotionAdapter {
  addAccelListener(listener: AccelListener): Promise<PluginListenerHandle>;
  addOrientationListener(listener: OrientationListener): Promise<PluginListenerHandle>;
  requestPermission?(): Promise<'granted' | 'denied'>;
}

export const MOTION_ADAPTER_OVERRIDE = new InjectionToken<MotionAdapter>(
  'MOTION_ADAPTER_OVERRIDE'
);

const DEFAULT_UI_THROTTLE_MS = 100;
const SHAKE_COOLDOWN_MS = 1500;
const NO_DATA_TIMEOUT_MS = 3000;
const GRAVITY_MS2 = 9.81;

interface MotionPermissionConstructor {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

function createNativeMotionAdapter(): MotionAdapter {
  return {
    addAccelListener: (listener: AccelListener) => Motion.addListener('accel', listener),
    addOrientationListener: (listener: OrientationListener) =>
      Motion.addListener('orientation', listener),
    requestPermission: async () => {
      const globalObj = globalThis as {
        DeviceMotionEvent?: MotionPermissionConstructor;
        DeviceOrientationEvent?: MotionPermissionConstructor;
      };
      if (typeof globalObj.DeviceMotionEvent?.requestPermission === 'function') {
        const res = await globalObj.DeviceMotionEvent.requestPermission();
        if (res !== 'granted') {
          return 'denied';
        }
      }
      if (typeof globalObj.DeviceOrientationEvent?.requestPermission === 'function') {
        const res = await globalObj.DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') {
          return 'denied';
        }
      }
      return 'granted';
    },
  };
}

@Injectable({ providedIn: 'root' })
export class MotionSensorService implements OnDestroy {
  private ngZone = inject(NgZone);
  private overrideAdapter = inject(MOTION_ADAPTER_OVERRIDE, { optional: true });
  private adapter = this.overrideAdapter ?? createNativeMotionAdapter();

  isActive = signal<boolean>(false);
  sensorStatus = signal<MotionSensorStatus>('idle');
  accel = signal<AccelReading | null>(null);
  orientation = signal<OrientationReading | null>(null);
  sampleCount = signal<number>(0);
  shakeCount = signal<number>(0);
  lastShakeAt = signal<number | null>(null);
  shakeThreshold = signal<number>(15);
  lastError = signal<string | null>(null);

  private accelHandle: PluginListenerHandle | null = null;
  private orientationHandle: PluginListenerHandle | null = null;
  private noDataTimer: ReturnType<typeof setTimeout> | null = null;
  private onShakeCallback?: () => void;
  private lastAccelEmitAt = 0;
  private lastOrientationEmitAt = 0;
  private lastShakeTriggerAt = 0;

  ngOnDestroy(): void {
    void this.stopListening();
  }

  setShakeThreshold(thresholdMs2: number): void {
    if (!Number.isFinite(thresholdMs2)) {
      return;
    }
    this.shakeThreshold.set(Math.min(35, Math.max(5, Math.round(thresholdMs2))));
  }

  async startListening(
    onShake?: () => void,
    options?: { throttleMs?: number }
  ): Promise<boolean> {
    if (this.isActive()) {
      this.onShakeCallback = onShake;
      return true;
    }

    this.lastError.set(null);
    this.onShakeCallback = onShake;
    this.lastAccelEmitAt = 0;
    this.lastOrientationEmitAt = 0;

    if (this.adapter.requestPermission) {
      try {
        const perm = await this.adapter.requestPermission();
        if (perm !== 'granted') {
          this.sensorStatus.set('denied');
          this.lastError.set('Permiso de sensores de movimiento denegado por el sistema.');
          return false;
        }
      } catch (error) {
        this.sensorStatus.set('denied');
        this.lastError.set(
          error instanceof Error
            ? error.message
            : 'No se pudo obtener permiso para leer los sensores.'
        );
        return false;
      }
    }

    const throttleMs =
      options?.throttleMs ?? (this.overrideAdapter ? 0 : DEFAULT_UI_THROTTLE_MS);

    try {
      const accelHandle = await this.adapter.addAccelListener((event) => {
        this.ngZone.run(() => {
          this.handleAccelEvent(event, throttleMs);
        });
      });

      const orientationHandle = await this.adapter.addOrientationListener((event) => {
        this.ngZone.run(() => {
          this.handleOrientationEvent(event, throttleMs);
        });
      });

      this.accelHandle = accelHandle;
      this.orientationHandle = orientationHandle;
      this.isActive.set(true);
      this.sensorStatus.set('listening');
      this.scheduleNoDataCheck();
      return true;
    } catch (error) {
      await this.cleanupHandles();
      this.isActive.set(false);
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.toLowerCase().includes('not supported') || msg.toLowerCase().includes('unavailable')) {
        this.sensorStatus.set('unsupported');
        this.lastError.set('Los sensores de movimiento no están disponibles en este entorno.');
      } else {
        this.sensorStatus.set('error');
        this.lastError.set(msg || 'Error iniciando los sensores de movimiento.');
      }
      return false;
    }
  }

  async stopListening(): Promise<void> {
    this.clearNoDataTimer();
    await this.cleanupHandles();
    this.isActive.set(false);
    this.onShakeCallback = undefined;
    if (this.sensorStatus() === 'listening' || this.sensorStatus() === 'waiting_data') {
      this.sensorStatus.set('idle');
    }
  }

  private handleAccelEvent(event: AccelListenerEvent, throttleMs: number): void {
    const now = Date.now();
    const x = this.finiteOrZero(event.acceleration?.x);
    const y = this.finiteOrZero(event.acceleration?.y);
    const z = this.finiteOrZero(event.acceleration?.z);

    const gx = this.finiteOrZero(event.accelerationIncludingGravity?.x);
    const gy = this.finiteOrZero(event.accelerationIncludingGravity?.y);
    const gz = this.finiteOrZero(event.accelerationIncludingGravity?.z);

    const rawLinearMagnitude = computeVectorMagnitude(x, y, z);
    const gravityMagnitude = computeVectorMagnitude(gx, gy, gz);
    // Algunos Android WebViews reportan 0 en acceleration lineal y solo llenan accelerationIncludingGravity
    const linearMagnitude =
      rawLinearMagnitude >= 0.05 || gravityMagnitude < 0.05
        ? rawLinearMagnitude
        : Math.abs(gravityMagnitude - GRAVITY_MS2);

    const reading: AccelReading = {
      x,
      y,
      z,
      gx,
      gy,
      gz,
      magnitude: gravityMagnitude > 0 ? gravityMagnitude : rawLinearMagnitude,
      linearMagnitude,
      rotationAlpha: this.finiteOrZero(event.rotationRate?.alpha),
      rotationBeta: this.finiteOrZero(event.rotationRate?.beta),
      rotationGamma: this.finiteOrZero(event.rotationRate?.gamma),
      interval: this.finiteOrZero(event.interval),
      timestamp: now,
    };

    this.sampleCount.update((n) => n + 1);
    this.sensorStatus.set('listening');
    this.clearNoDataTimer();

    if (linearMagnitude >= this.shakeThreshold() && now - this.lastShakeTriggerAt >= SHAKE_COOLDOWN_MS) {
      this.lastShakeTriggerAt = now;
      this.shakeCount.update((n) => n + 1);
      this.lastShakeAt.set(now);
      this.onShakeCallback?.();
    }

    if (this.lastAccelEmitAt === 0 || throttleMs <= 0 || now - this.lastAccelEmitAt >= throttleMs) {
      this.lastAccelEmitAt = now;
      this.accel.set(reading);
    }
  }

  private handleOrientationEvent(event: OrientationListenerEvent, throttleMs: number): void {
    const now = Date.now();
    const reading: OrientationReading = {
      alpha: this.finiteOrZero(event.alpha),
      beta: this.finiteOrZero(event.beta),
      gamma: this.finiteOrZero(event.gamma),
      timestamp: now,
    };

    this.sampleCount.update((n) => n + 1);
    this.sensorStatus.set('listening');
    this.clearNoDataTimer();

    if (
      this.lastOrientationEmitAt === 0 ||
      throttleMs <= 0 ||
      now - this.lastOrientationEmitAt >= throttleMs
    ) {
      this.lastOrientationEmitAt = now;
      this.orientation.set(reading);
    }
  }

  private scheduleNoDataCheck(): void {
    this.clearNoDataTimer();
    this.noDataTimer = setTimeout(() => {
      if (this.isActive() && this.sampleCount() === 0) {
        this.sensorStatus.set('waiting_data');
        this.lastError.set(
          'Aún no llegan eventos del acelerómetro/giroscopio. Mueve el dispositivo o verifica si el navegador bloquea DeviceMotion sin HTTPS.'
        );
      }
    }, NO_DATA_TIMEOUT_MS);
  }

  private clearNoDataTimer(): void {
    if (this.noDataTimer !== null) {
      clearTimeout(this.noDataTimer);
      this.noDataTimer = null;
    }
  }

  private async cleanupHandles(): Promise<void> {
    const accel = this.accelHandle;
    const orient = this.orientationHandle;
    this.accelHandle = null;
    this.orientationHandle = null;
    try {
      await accel?.remove();
    } catch {
      // Ignorar al liberar listener ya removido
    }
    try {
      await orient?.remove();
    } catch {
      // Ignorar al liberar listener ya removido
    }
  }

  private finiteOrZero(value: number | null | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }
}
