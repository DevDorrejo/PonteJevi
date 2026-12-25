// Pluggable client error telemetry service (Supabase-native sink by default).
// Includes PII scrubbing, fingerprint deduplication, and per-minute rate limiting.

import { ErrorHandler, Injectable, Injector, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import {
  APP_VERSION_NAME,
  ClientPlatform,
  ErrorSeverity,
  ErrorSource,
  buildErrorFingerprint,
  sanitizeDiagnosticContext,
  scrubSensitiveText,
} from '../models/admin-ops.model';
import { SupabaseService } from './supabase.service';

export interface TelemetryEvent {
  fingerprint: string;
  severity: ErrorSeverity;
  source: ErrorSource;
  message: string;
  stack: string | null;
  route: string | null;
  platform: ClientPlatform;
  appVersion: string;
  userId: string | null;
  context: Record<string, unknown>;
  createdAt: string;
}

export interface TelemetrySink {
  name: string;
  emit(event: TelemetryEvent): Promise<void> | void;
}

export interface CaptureErrorOptions {
  source: ErrorSource;
  severity?: ErrorSeverity;
  route?: string | null;
  userId?: string | null;
  context?: Record<string, unknown>;
}

const DEDUPE_WINDOW_MS = 60_000;
const RATE_WINDOW_MS = 60_000;
const MAX_EVENTS_PER_MINUTE = 20;

@Injectable({ providedIn: 'root' })
export class TelemetryService {
  private supabase = inject(SupabaseService);
  private injector = inject(Injector);

  private readonly externalSinks: TelemetrySink[] = [];
  private readonly lastSeenByFingerprint = new Map<string, number>();
  private readonly sentTimestamps: number[] = [];
  private globalListenersAttached = false;

  recentFingerprints = signal<string[]>([]);
  lastCapturedError = signal<string | null>(null);

  registerSink(sink: TelemetrySink): void {
    if (!this.externalSinks.some((s) => s.name === sink.name)) {
      this.externalSinks.push(sink);
    }
  }

  attachGlobalListeners(): void {
    if (this.globalListenersAttached || typeof window === 'undefined') return;
    this.globalListenersAttached = true;

    window.addEventListener('error', (event) => {
      if (event.error || event.message) {
        void this.captureError(event.error ?? event.message, {
          source: 'window',
          severity: 'error',
          context: {
            filename: event.filename || undefined,
            lineno: event.lineno || undefined,
            colno: event.colno || undefined,
          },
        });
      }
    });

    window.addEventListener('unhandledrejection', (event) => {
      void this.captureError(event.reason ?? 'Unhandled promise rejection', {
        source: 'window',
        severity: 'error',
      });
    });
  }

  async captureError(
    error: unknown,
    options: CaptureErrorOptions,
    nowMs = Date.now()
  ): Promise<boolean> {
    const rawMessage = this.extractMessage(error);
    const message = scrubSensitiveText(rawMessage, 1000) || 'Unknown error';
    const rawStack = error instanceof Error ? error.stack ?? null : null;
    const stack = rawStack ? scrubSensitiveText(rawStack, 4000) : null;

    const route = options.route ?? this.safeCurrentRoute();
    const fingerprint = buildErrorFingerprint(options.source, message, route);

    if (!this.shouldEmit(fingerprint, nowMs)) {
      return false;
    }

    const platform = this.detectPlatform();
    const userId = options.userId ?? (await this.resolveAuthUserId());
    const event: TelemetryEvent = {
      fingerprint,
      severity: options.severity ?? 'error',
      source: options.source,
      message,
      stack,
      route,
      platform,
      appVersion: APP_VERSION_NAME,
      userId,
      context: sanitizeDiagnosticContext(options.context),
      createdAt: new Date(nowMs).toISOString(),
    };

    this.recordRecentFingerprint(fingerprint, message);

    await Promise.allSettled([
      this.emitToSupabase(event),
      ...this.externalSinks.map((sink) => Promise.resolve(sink.emit(event))),
    ]);

    return true;
  }

  shouldEmit(fingerprint: string, nowMs = Date.now()): boolean {
    const prev = this.lastSeenByFingerprint.get(fingerprint);
    if (prev !== undefined && nowMs - prev < DEDUPE_WINDOW_MS) {
      return false;
    }

    while (this.sentTimestamps.length > 0 && nowMs - this.sentTimestamps[0] >= RATE_WINDOW_MS) {
      this.sentTimestamps.shift();
    }
    if (this.sentTimestamps.length >= MAX_EVENTS_PER_MINUTE) {
      return false;
    }

    this.lastSeenByFingerprint.set(fingerprint, nowMs);
    this.sentTimestamps.push(nowMs);
    return true;
  }

  private recordRecentFingerprint(fingerprint: string, message: string): void {
    this.lastCapturedError.set(message);
    this.recentFingerprints.update((list) => {
      const next = [fingerprint, ...list.filter((f) => f !== fingerprint)];
      return next.slice(0, 8);
    });
  }

  private async emitToSupabase(event: TelemetryEvent): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !event.userId) {
      return;
    }
    try {
      await client.from('app_error_logs').insert({
        user_id: event.userId,
        fingerprint: event.fingerprint,
        severity: event.severity,
        source: event.source,
        message: event.message,
        stack: event.stack,
        route: event.route,
        platform: event.platform,
        app_version: event.appVersion,
        context: event.context,
      });
    } catch {
      // Never rethrow from telemetry sink
    }
  }

  private async resolveAuthUserId(): Promise<string | null> {
    try {
      const client = this.supabase.client;
      if (!client) return null;
      const { data } = await client.auth.getSession();
      return data.session?.user?.id ?? null;
    } catch {
      return null;
    }
  }

  private safeCurrentRoute(): string | null {
    try {
      const router = this.injector.get(Router, null);
      return router ? router.url.split('?')[0] : null;
    } catch {
      return null;
    }
  }

  private detectPlatform(): ClientPlatform {
    try {
      const p = Capacitor.getPlatform();
      if (p === 'android' || p === 'ios') return p;
      return 'web';
    } catch {
      return 'web';
    }
  }

  private extractMessage(error: unknown): string {
    if (error instanceof Error) return error.message || error.name;
    if (typeof error === 'string') return error;
    if (error && typeof error === 'object' && 'message' in error) {
      return String((error as { message?: unknown }).message ?? 'Error');
    }
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
}

@Injectable()
export class AppErrorHandler implements ErrorHandler {
  private telemetry = inject(TelemetryService);

  handleError(error: unknown): void {
    console.error('[PonteJevi]', error);
    void this.telemetry.captureError(error, {
      source: 'angular',
      severity: 'error',
    });
  }
}
