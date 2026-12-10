import { Injectable, InjectionToken, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';
import {
  ConnectivityLogEntry,
  NfcHardwareStatus,
  NfcPassPayload,
  parseNfcPass,
  serializeNfcPass,
  utf8ByteLength,
} from '../models/connectivity.model';

export interface PonteJeviNfcStatusResult {
  supported: boolean;
  enabled: boolean;
}

export interface PonteJeviNfcTagReadEvent {
  tagId: string;
  records: string[];
}

export interface PonteJeviNfcPlugin {
  getStatus(): Promise<PonteJeviNfcStatusResult>;
  startRead(): Promise<void>;
  writeText(options: { text: string }): Promise<{ tagId: string; bytesWritten: number }>;
  stopSession(): Promise<void>;
  addListener(
    eventName: 'nfcTagRead',
    listenerFunc: (event: PonteJeviNfcTagReadEvent) => void
  ): Promise<PluginListenerHandle>;
}

export interface NfcAdapter {
  getStatus(): Promise<PonteJeviNfcStatusResult>;
  startRead(onTag: (event: PonteJeviNfcTagReadEvent) => void): Promise<void>;
  writeText(text: string): Promise<{ tagId: string; bytesWritten: number }>;
  stopSession(): Promise<void>;
}

export const NFC_ADAPTER_OVERRIDE = new InjectionToken<NfcAdapter>('NFC_ADAPTER_OVERRIDE');

const PonteJeviNfcNative = registerPlugin<PonteJeviNfcPlugin>('PonteJeviNfc');

interface WebNdefRecordLike {
  recordType: string;
  encoding?: string;
  data?: DataView;
}

interface WebNdefReadingEventLike {
  serialNumber?: string;
  message: {
    records: WebNdefRecordLike[];
  };
}

interface WebNdefReaderLike {
  scan(options?: { signal?: AbortSignal }): Promise<void>;
  write(
    message: string | { records: Array<{ recordType: string; data: string }> },
    options?: { signal?: AbortSignal }
  ): Promise<void>;
  addEventListener(type: 'reading', listener: (event: WebNdefReadingEventLike) => void): void;
  addEventListener(type: 'readingerror', listener: () => void): void;
}

type WebNdefReaderCtor = new () => WebNdefReaderLike;

function getWebNdefReaderCtor(): WebNdefReaderCtor | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as { NDEFReader?: WebNdefReaderCtor };
  return win.NDEFReader ?? null;
}

@Injectable({ providedIn: 'root' })
export class NfcService implements OnDestroy {
  private ngZone = inject(NgZone);
  private adapterOverride = inject(NFC_ADAPTER_OVERRIDE, { optional: true });

  private nativeTagListener?: PluginListenerHandle;
  private webAbortController?: AbortController;

  hardwareStatus = signal<NfcHardwareStatus>('unsupported');
  isBusy = signal<boolean>(false);
  activeOperation = signal<'idle' | 'reading' | 'writing'>('idle');
  lastTagId = signal<string | null>(null);
  lastRawPayload = signal<string | null>(null);
  lastParsedPass = signal<NfcPassPayload | null>(null);
  statusMessage = signal<string | null>(null);
  errorMessage = signal<string | null>(null);
  logs = signal<ConnectivityLogEntry[]>([]);

  async refreshStatus(): Promise<NfcHardwareStatus> {
    if (this.adapterOverride) {
      const status = await this.adapterOverride.getStatus();
      const mapped = !status.supported ? 'unsupported' : status.enabled ? 'ready' : 'disabled';
      this.hardwareStatus.set(mapped);
      return mapped;
    }

    if (Capacitor.isNativePlatform()) {
      try {
        const status = await PonteJeviNfcNative.getStatus();
        const mapped = !status.supported ? 'unsupported' : status.enabled ? 'ready' : 'disabled';
        this.hardwareStatus.set(mapped);
        return mapped;
      } catch {
        this.hardwareStatus.set('unsupported');
        return 'unsupported';
      }
    }

    const webSupported = getWebNdefReaderCtor() !== null;
    const mapped: NfcHardwareStatus = webSupported ? 'ready' : 'unsupported';
    this.hardwareStatus.set(mapped);
    return mapped;
  }

  async startRead(
    onPassRead?: (pass: NfcPassPayload | null, raw: string, tagId: string) => void
  ): Promise<void> {
    this.errorMessage.set(null);
    if (this.isBusy()) {
      await this.stopSession();
    }

    this.isBusy.set(true);
    this.activeOperation.set('reading');
    this.statusMessage.set('Acerca la etiqueta NFC a la parte trasera del teléfono...');

    try {
      if (this.adapterOverride) {
        await this.adapterOverride.startRead((event) => {
          this.ngZone.run(() => {
            const raw = event.records[0] ?? '';
            this.handleTagDiscovered(event.tagId, raw, onPassRead);
            this.isBusy.set(false);
            this.activeOperation.set('idle');
          });
        });
        return;
      }

      if (Capacitor.isNativePlatform()) {
        const status = await this.refreshStatus();
        if (status === 'unsupported') {
          throw new Error('Este dispositivo no cuenta con hardware NFC.');
        }
        if (status === 'disabled') {
          throw new Error('Activa NFC en los ajustes de Android para leer etiquetas.');
        }

        await this.nativeTagListener?.remove();
        this.nativeTagListener = await PonteJeviNfcNative.addListener('nfcTagRead', (event) => {
          this.ngZone.run(() => {
            const raw = event.records[0] ?? '';
            this.handleTagDiscovered(event.tagId, raw, onPassRead);
            this.isBusy.set(false);
            this.activeOperation.set('idle');
          });
        });
        await PonteJeviNfcNative.startRead();
        return;
      }

      const WebNdefReader = getWebNdefReaderCtor();
      if (!WebNdefReader) {
        throw new Error('Web NFC no está disponible en este dispositivo.');
      }

      this.webAbortController = new AbortController();
      const reader = new WebNdefReader();
      reader.addEventListener('reading', (event) => {
        this.ngZone.run(() => {
          const firstText = this.extractWebNdefText(event);
          this.handleTagDiscovered(event.serialNumber || 'WEB-NFC-TAG', firstText, onPassRead);
          this.webAbortController?.abort();
          this.isBusy.set(false);
          this.activeOperation.set('idle');
        });
      });
      reader.addEventListener('readingerror', () => {
        this.ngZone.run(() => {
          this.errorMessage.set('No se pudo leer el contenido de la etiqueta NFC.');
          this.isBusy.set(false);
          this.activeOperation.set('idle');
        });
      });
      await reader.scan({ signal: this.webAbortController.signal });
    } catch (error) {
      this.isBusy.set(false);
      this.activeOperation.set('idle');
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(detail);
      this.statusMessage.set(null);
      this.appendLog('system', `Error al iniciar lectura NFC: ${detail}`);
    }
  }

  async writePass(pass: NfcPassPayload): Promise<boolean> {
    this.errorMessage.set(null);
    let serialized: string;
    try {
      serialized = serializeNfcPass(pass);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(detail);
      return false;
    }

    if (this.isBusy()) {
      await this.stopSession();
    }

    const byteCount = utf8ByteLength(serialized);
    this.isBusy.set(true);
    this.activeOperation.set('writing');
    this.statusMessage.set(
      `Acerca una etiqueta NTAG grabable (${byteCount} bytes) para guardar el pase...`
    );

    try {
      if (this.adapterOverride) {
        const result = await this.adapterOverride.writeText(serialized);
        this.lastTagId.set(result.tagId);
        this.lastRawPayload.set(serialized);
        this.lastParsedPass.set(parseNfcPass(serialized));
        this.statusMessage.set(
          `Etiqueta NFC grabada correctamente (${result.bytesWritten} bytes).`
        );
        this.appendLog('tx', `Escrito en etiqueta ${result.tagId}`, serialized, result.bytesWritten);
        return true;
      }

      if (Capacitor.isNativePlatform()) {
        const status = await this.refreshStatus();
        if (status === 'unsupported') {
          throw new Error('Este dispositivo no cuenta con hardware NFC.');
        }
        if (status === 'disabled') {
          throw new Error('Activa NFC en los ajustes de Android antes de grabar.');
        }
        const result = await PonteJeviNfcNative.writeText({ text: serialized });
        this.lastTagId.set(result.tagId);
        this.lastRawPayload.set(serialized);
        this.lastParsedPass.set(parseNfcPass(serialized));
        this.statusMessage.set(
          `Etiqueta NFC grabada correctamente (${result.bytesWritten} bytes).`
        );
        this.appendLog('tx', `Escrito en etiqueta ${result.tagId}`, serialized, result.bytesWritten);
        return true;
      }

      const WebNdefReader = getWebNdefReaderCtor();
      if (!WebNdefReader) {
        throw new Error('La escritura NFC requiere un equipo Android con chip NFC.');
      }
      this.webAbortController = new AbortController();
      const writer = new WebNdefReader();
      await writer.write(
        { records: [{ recordType: 'text', data: serialized }] },
        { signal: this.webAbortController.signal }
      );
      this.lastTagId.set('WEB-NFC-TAG');
      this.lastRawPayload.set(serialized);
      this.lastParsedPass.set(parseNfcPass(serialized));
      this.statusMessage.set(`Etiqueta Web NFC grabada (${byteCount} bytes).`);
      this.appendLog('tx', 'Escrito vía Web NFC', serialized, byteCount);
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.errorMessage.set(`No se pudo grabar la etiqueta NFC: ${detail}`);
      this.statusMessage.set(null);
      this.appendLog('system', `Fallo de escritura NFC: ${detail}`);
      return false;
    } finally {
      this.isBusy.set(false);
      this.activeOperation.set('idle');
    }
  }

  async stopSession(): Promise<void> {
    this.webAbortController?.abort();
    this.webAbortController = undefined;

    try {
      await this.nativeTagListener?.remove();
      this.nativeTagListener = undefined;
      if (this.adapterOverride) {
        await this.adapterOverride.stopSession();
      } else if (Capacitor.isNativePlatform()) {
        await PonteJeviNfcNative.stopSession();
      }
    } catch {
      // Ignoramos cierre de sesión cuando no había lector activo
    } finally {
      this.isBusy.set(false);
      this.activeOperation.set('idle');
    }
  }

  private handleTagDiscovered(
    tagId: string,
    raw: string,
    onPassRead?: (pass: NfcPassPayload | null, raw: string, tagId: string) => void
  ): void {
    const parsed = parseNfcPass(raw);
    const bytes = utf8ByteLength(raw);
    this.lastTagId.set(tagId);
    this.lastRawPayload.set(raw);
    this.lastParsedPass.set(parsed);

    if (parsed) {
      this.errorMessage.set(null);
      this.statusMessage.set(
        `Etiqueta leída (${tagId}): ${parsed.shopName} · ${parsed.chairCode}`
      );
      this.appendLog('rx', `Lectura NDEF válida (${tagId})`, raw, bytes);
    } else {
      this.errorMessage.set(
        'Se detectó la etiqueta NFC, pero su contenido no corresponde a un pase de Ponte Jevi RD.'
      );
      this.statusMessage.set(null);
      this.appendLog('rx', `Etiqueta sin formato Ponte Jevi (${tagId})`, raw, bytes);
    }

    onPassRead?.(parsed, raw, tagId);
  }

  private extractWebNdefText(event: WebNdefReadingEventLike): string {
    for (const record of event.message.records) {
      if (record.data) {
        const decoder = new TextDecoder(record.encoding || 'utf-8');
        return decoder.decode(record.data);
      }
    }
    return '';
  }

  private appendLog(
    direction: ConnectivityLogEntry['direction'],
    summary: string,
    payload?: string,
    byteLength?: number
  ): void {
    const entry: ConnectivityLogEntry = {
      id: `nfc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      transport: 'nfc',
      direction,
      summary,
      payload,
      byteLength,
      timestamp: new Date().toLocaleTimeString('es-DO', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };
    this.logs.update((prev) => [entry, ...prev].slice(0, 40));
  }

  ngOnDestroy(): void {
    void this.stopSession();
  }
}
