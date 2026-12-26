import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { Storage } from '@ionic/storage-angular';
import { AppState, AppointmentItem, DemoData, OfflineQueueItem, ServiceItem } from '../models/barber.model';
import { NetworkService } from './network.service';

const STORAGE_KEY = 'ponte_jevi_offline_v2';

interface OfflineData {
  state: AppState;
  queue: OfflineQueueItem[];
  demo: DemoData;
  lastSyncedAt: string | null;
}

@Injectable({ providedIn: 'root' })
export class OfflineStorageService implements OnDestroy {
  private storage = inject(Storage);
  private network = inject(NetworkService);
  private db?: Storage;
  private saved?: OfflineData;
  private task: Promise<unknown> = Promise.resolve();
  private clearBannerTimer?: ReturnType<typeof setTimeout>;

  pendingQueue = signal<OfflineQueueItem[]>([]);
  pendingCount = computed(() => this.pendingQueue().length);
  demoData = signal<DemoData>({ appointments: [], services: [] });
  isSyncing = signal(false);
  savingCount = signal(0);
  savedVersion = signal(0);
  storageError = signal<string | null>(null);
  syncError = signal<string | null>(null);
  lastSyncedAt = signal<string | null>(null);
  recentSyncMessage = signal<string | null>(null);

  // Atendemos las escrituras en orden para no sobrescribir cambios nuevos.
  private runTask<T>(work: () => Promise<T>): Promise<T> {
    const next = this.task.then(work, work);
    this.task = next;
    return next;
  }

  async initialize(initialState: AppState): Promise<AppState> {
    return this.runTask(async () => {
      try {
        this.db = await this.storage.create();
        const saved: OfflineData | null = await this.db.get(STORAGE_KEY);
        if (saved) {
          if (!Array.isArray(saved.state?.appointments) || !Array.isArray(saved.state?.barbers) ||
              !Array.isArray(saved.state?.registeredAccounts) || !Array.isArray(saved.queue) ||
              !Array.isArray(saved.demo?.appointments) || !Array.isArray(saved.demo?.services)) {
            throw new Error('Los datos guardados no tienen el formato esperado.');
          }
          this.publish(saved);
        } else {
          // Conservamos los datos de la versión anterior al cambiar el almacenamiento.
          const oldState: AppState | null = await this.db.get('ponte_jevi_ionic_state_v1');
          const state = oldState ?? initialState;
          const oldQueue: OfflineQueueItem[] = await this.db.get('ponte_jevi_offline_queue_v1') ?? [];
          const queue = oldQueue.map((item) => {
            const data = item.entityType === 'appointment'
              ? state.appointments.find((apt) => apt.id === item.entityId)
              : state.barbers.flatMap((barber) => barber.services).find((srv) => srv.id === item.entityId);
            return { ...item, action: data ? item.action : 'delete', data } as OfflineQueueItem;
          });
          await this.commit({
            state, queue,
            demo: {
              appointments: state.appointments.filter((apt) => !queue.some((item) => item.entityId === apt.id)),
              services: state.barbers.flatMap((barber) => barber.services)
                .filter((srv) => !queue.some((item) => item.entityId === srv.id)),
            },
            lastSyncedAt: null,
          });
        }
        this.storageError.set(null);
        return this.saved!.state;
      } catch (error) {
        this.storageError.set('No se pudieron leer los datos locales. Reintenta para continuar.');
        throw error;
      }
    });
  }

  async saveAppState(state: AppState, queueDemoChanges = true): Promise<void> {
    this.savingCount.update((count) => count + 1);
    try {
      await this.runTask(async () => {
        const saved = this.requireData();
        const changes = queueDemoChanges ? [
          ...this.findChanges('appointment', saved.state.appointments, state.appointments),
          ...this.findChanges('service', saved.state.barbers.flatMap((barber) => barber.services),
            state.barbers.flatMap((barber) => barber.services)),
        ] : [];
        // El estado y sus pendientes quedan guardados en una misma escritura.
        await this.commit({ ...saved, state, queue: [...saved.queue, ...changes] });
        this.storageError.set(null);
        this.savedVersion.update((version) => version + 1);
      });
    } catch (error) {
      this.storageError.set('No se pudo guardar en el dispositivo. Conserva la app abierta y reintenta.');
      throw error;
    } finally {
      this.savingCount.update((count) => count - 1);
    }
  }

  private findChanges(
    entityType: OfflineQueueItem['entityType'],
    previous: (AppointmentItem | ServiceItem)[],
    current: (AppointmentItem | ServiceItem)[]
  ): OfflineQueueItem[] {
    const changes: OfflineQueueItem[] = [];
    for (const data of current) {
      const old = previous.find((item) => item.id === data.id);
      if (!old || this.recordText(old) !== this.recordText(data)) {
        changes.push({
          id: crypto.randomUUID(), entityType, entityId: data.id,
          action: old ? 'update' : 'create', data,
          summary: entityType === 'appointment' ? 'Cambio de cita' : 'Cambio de servicio',
          createdAt: new Date().toISOString(),
        });
      }
    }
    for (const data of previous) {
      if (!current.some((item) => item.id === data.id)) {
        changes.push({
          id: crypto.randomUUID(), entityType, entityId: data.id, action: 'delete',
          summary: entityType === 'appointment' ? 'Eliminar cita' : 'Eliminar servicio',
          createdAt: new Date().toISOString(),
        });
      }
    }
    return changes;
  }

  private recordText(record: AppointmentItem | ServiceItem): string {
    const { syncStatus, ...data } = record;
    return JSON.stringify(data);
  }

  // En AP4 el destino es otra copia local. Todavía no hay un servidor.
  async syncQueue(): Promise<number> {
    if (this.isSyncing() || !this.network.isOnline() || this.storageError()) {
      return 0;
    }
    this.isSyncing.set(true);
    this.syncError.set(null);
    this.recentSyncMessage.set(null);
    let count = 0;

    try {
      while (this.network.isOnline()) {
        const processed = await this.runTask(async () => {
          const saved = this.requireData();
          const item = saved.queue[0];
          if (!item || !this.network.isOnline() || this.storageError()) {
            return false;
          }
          const demo = this.applyChange(saved.demo, item);
          // Retiramos la operación cuando su resultado queda guardado.
          await this.commit({
            ...saved, demo, queue: saved.queue.slice(1),
            lastSyncedAt: new Date().toISOString(),
          });
          return true;
        });
        if (!processed) {
          break;
        }
        count++;
      }
      if (count > 0 && this.pendingCount() === 0 && this.network.isOnline()) {
        this.recentSyncMessage.set(`Sincronización local completada · ${count} cambio(s)`);
        clearTimeout(this.clearBannerTimer);
        this.clearBannerTimer = setTimeout(() => this.recentSyncMessage.set(null), 5500);
      }
      return count;
    } catch (error) {
      this.syncError.set('No se completó la sincronización local. Los cambios siguen pendientes.');
      console.error('No se pudo sincronizar la copia local.', error);
      return count;
    } finally {
      this.isSyncing.set(false);
    }
  }

  private applyChange(demo: DemoData, item: OfflineQueueItem): DemoData {
    if (item.action !== 'delete' && (!item.data || item.data.id !== item.entityId)) {
      throw new Error('La operación pendiente no tiene sus datos.');
    }
    if (item.entityType === 'appointment') {
      const appointments = demo.appointments.filter((apt) => apt.id !== item.entityId);
      if (item.action !== 'delete') {
        appointments.push({ ...item.data as AppointmentItem, syncStatus: 'synced' });
      }
      return { ...demo, appointments };
    }
    const services = demo.services.filter((srv) => srv.id !== item.entityId);
    if (item.action !== 'delete') {
      services.push({ ...item.data as ServiceItem, syncStatus: 'synced' });
    }
    return { ...demo, services };
  }

  private requireData(): OfflineData {
    if (!this.saved || !this.db) {
      throw new Error('El almacenamiento todavía no está listo.');
    }
    return this.saved;
  }

  private async commit(data: OfflineData): Promise<void> {
    if (!this.db) {
      throw new Error('El almacenamiento todavía no está listo.');
    }
    await this.db.set(STORAGE_KEY, data);
    this.publish(data);
  }

  private publish(data: OfflineData): void {
    this.saved = data;
    this.pendingQueue.set(data.queue);
    this.demoData.set(data.demo);
    this.lastSyncedAt.set(data.lastSyncedAt);
  }

  ngOnDestroy(): void {
    clearTimeout(this.clearBannerTimer);
  }
}
