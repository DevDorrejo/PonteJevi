import { Injectable, computed, inject, signal } from '@angular/core';
import { Storage } from '@ionic/storage-angular';
import { OfflineQueueItem } from '../models/barber.model';

const APP_STATE_KEY = 'ponte_jevi_ionic_state_v1';
const OFFLINE_QUEUE_KEY = 'ponte_jevi_offline_queue_v1';
const LAST_SYNC_KEY = 'ponte_jevi_last_sync_v1';

// Servicio de almacenamiento persistente offline y cola de sincronización con @ionic/storage-angular
@Injectable({ providedIn: 'root' })
export class OfflineStorageService {
  private storage = inject(Storage);
  private storagePromise: Promise<Storage>;
  private clearBannerTimer?: ReturnType<typeof setTimeout>;

  pendingQueue = signal<OfflineQueueItem[]>([]);
  pendingCount = computed(() => this.pendingQueue().length);
  isSyncing = signal<boolean>(false);
  lastSyncedCount = signal<number>(0);
  lastSyncedAt = signal<string | null>(null);
  recentSyncMessage = signal<string | null>(null);

  constructor() {
    this.storagePromise = this.storage.create();
  }

  private async getDb(): Promise<Storage> {
    return this.storagePromise;
  }

  // Recupera del almacenamiento local de Ionic la cola pendiente y última sincronización
  async hydrate(): Promise<void> {
    try {
      const db = await this.getDb();
      const [savedQueue, lastSync] = await Promise.all([
        db.get(OFFLINE_QUEUE_KEY),
        db.get(LAST_SYNC_KEY),
      ]);
      if (Array.isArray(savedQueue)) {
        this.pendingQueue.set(savedQueue as OfflineQueueItem[]);
      }
      if (typeof lastSync === 'string' && lastSync) {
        this.lastSyncedAt.set(lastSync);
      }
    } catch {
      // Si falla la lectura inicial seguimos operando sin bloquear la app
    }
  }

  async saveAppState<T>(state: T): Promise<void> {
    try {
      const db = await this.getDb();
      await db.set(APP_STATE_KEY, state);
    } catch {
      // Respaldo tolerante a fallos si el almacenamiento local aún está iniciando
    }
  }

  async loadAppState<T>(): Promise<T | null> {
    try {
      const db = await this.getDb();
      const data = await db.get(APP_STATE_KEY);
      return (data as T) ?? null;
    } catch {
      return null;
    }
  }

  // Encola una operación realizada sin conexión para sincronizarla cuando vuelva la red
  async enqueue(
    item: Omit<OfflineQueueItem, 'id' | 'createdAt'>
  ): Promise<OfflineQueueItem> {
    const entry: OfflineQueueItem = {
      ...item,
      id: `sync-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      createdAt: new Date().toISOString(),
    };

    const nextQueue = [...this.pendingQueue(), entry];
    this.pendingQueue.set(nextQueue);

    try {
      const db = await this.getDb();
      await db.set(OFFLINE_QUEUE_KEY, nextQueue);
    } catch {
      // Si no se puede persistir en ese instante queda en memoria hasta el próximo guardado
    }

    return entry;
  }

  // Procesa y vacía la cola offline al detectar recuperación de red
  async syncQueue(onSynced: (items: OfflineQueueItem[]) => void): Promise<number> {
    const items = this.pendingQueue();
    if (items.length === 0 || this.isSyncing()) {
      return 0;
    }

    if (this.clearBannerTimer) {
      clearTimeout(this.clearBannerTimer);
      this.clearBannerTimer = undefined;
    }

    this.isSyncing.set(true);

    // Pausa breve para que la interfaz muestre claramente el proceso de sincronización
    await new Promise((resolve) => setTimeout(resolve, 900));

    try {
      const count = items.length;
      onSynced(items);

      const now = new Date().toISOString();
      this.pendingQueue.set([]);
      this.lastSyncedCount.set(count);
      this.lastSyncedAt.set(now);
      this.recentSyncMessage.set(
        `Conexión recuperada · ${count} ${count === 1 ? 'dato sincronizado' : 'datos sincronizados'}`
      );

      const db = await this.getDb();
      await Promise.all([db.set(OFFLINE_QUEUE_KEY, []), db.set(LAST_SYNC_KEY, now)]);

      this.clearBannerTimer = setTimeout(() => {
        this.recentSyncMessage.set(null);
      }, 5500);

      return count;
    } finally {
      this.isSyncing.set(false);
    }
  }
}
