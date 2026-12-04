import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  ActionSheetController,
  IonButton,
  IonCard,
  IonCardContent,
  IonChip,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
  IonList,
  IonModal,
  IonTitle,
  IonToggle,
  IonToolbar,
  ToastController,
} from '@ionic/angular/standalone';
import { ServiceItem } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { NetworkService } from '../../core/services/network.service';
import { LongPressDirective } from '../../shared/directives/long-press.directive';

const SERVICE_CATEGORIES = ['Corte', 'Corte y Barba', 'Barba', 'Cejas y Detalles'];

@Component({
  selector: 'app-pro-services',
  standalone: true,
  imports: [
    FormsModule,
    LongPressDirective,
    IonButton,
    IonCard,
    IonCardContent,
    IonChip,
    IonContent,
    IonHeader,
    IonIcon,
    IonInput,
    IonItem,
    IonItemOption,
    IonItemOptions,
    IonItemSliding,
    IonLabel,
    IonList,
    IonModal,
    IonTitle,
    IonToggle,
    IonToolbar,
  ],
  templateUrl: './pro-services.page.html',
  styleUrls: ['./pro-services.page.scss'],
})
export class ProServicesPage {
  store = inject(BarbershopStoreService);
  private network = inject(NetworkService);
  private toastCtrl = inject(ToastController);
  private actionSheetCtrl = inject(ActionSheetController);

  categories = SERVICE_CATEGORIES;
  barber = computed(() => this.store.activeBarberProfile());
  services = computed(() => this.barber().services);
  pressingId = signal<string | null>(null);

  // Campos para crear servicio nuevo
  newName = '';
  newCategory = 'Corte';
  newDuration = 40;
  newPrice = 700;

  // Estado del modal de edición
  isEditModalOpen = signal<boolean>(false);
  editingServiceId = '';
  editName = '';
  editCategory = 'Corte';
  editDuration = 40;
  editPrice = 700;

  toggleService(service: ServiceItem): void {
    this.store.toggleServiceActive(this.barber().id, service.id);
  }

  async addService(): Promise<void> {
    const created = this.store.addBarberService(this.barber().id, {
      name: this.newName,
      category: this.newCategory,
      durationMinutes: Number(this.newDuration),
      priceDop: Number(this.newPrice),
    });

    if (!created) {
      const toast = await this.toastCtrl.create({
        message: 'Completa el nombre del servicio, una duración mayor a 0 y el precio en RD$.',
        duration: 2200,
        position: 'bottom',
        color: 'warning',
      });
      await toast.present();
      return;
    }

    if (!await this.store.waitForSave()) {
      return;
    }

    this.newName = '';
    const isOffline = !this.network.isOnline();
    const toast = await this.toastCtrl.create({
      message: isOffline
        ? 'Estás sin conexión, el servicio se guardó localmente para sincronizarlo luego.'
        : `Servicio agregado: ${created.name} (RD$ ${created.priceDop})`,
      duration: isOffline ? 2800 : 2000,
      position: 'bottom',
      color: isOffline ? 'warning' : 'success',
    });
    await toast.present();
  }

  onServiceSwipe(event: Event, service: ServiceItem, sliding: IonItemSliding): void {
    const detail = (event as CustomEvent<{ side?: string }>).detail;
    if (detail?.side === 'start') {
      void this.openEditService(service, sliding);
    } else if (detail?.side === 'end') {
      void this.deleteService(service, sliding);
    }
  }

  async openEditService(service: ServiceItem, sliding?: IonItemSliding): Promise<void> {
    await sliding?.close();
    this.editingServiceId = service.id;
    this.editName = service.name;
    this.editCategory = service.category;
    this.editDuration = service.durationMinutes;
    this.editPrice = service.priceDop;
    this.isEditModalOpen.set(true);
  }

  async openServiceActions(service: ServiceItem): Promise<void> {
    this.pressingId.set(service.id);
    const sheet = await this.actionSheetCtrl.create({
      header: `${service.name} · RD$ ${service.priceDop}`,
      buttons: [
        {
          text: 'Editar servicio',
          handler: () => {
            void this.openEditService(service);
          },
        },
        {
          text: service.active ? 'Pausar servicio' : 'Activar servicio',
          handler: () => {
            this.toggleService(service);
          },
        },
        {
          text: 'Borrar servicio',
          role: 'destructive',
          handler: () => {
            void this.deleteService(service);
          },
        },
        {
          text: 'Cerrar',
          role: 'cancel',
          handler: () => {},
        },
      ],
    });
    await sheet.present();
    await sheet.onDidDismiss();
    this.pressingId.set(null);
  }

  closeEditModal(): void {
    this.isEditModalOpen.set(false);
    this.editingServiceId = '';
  }

  async saveEditedService(): Promise<void> {
    if (!this.editingServiceId) {
      return;
    }
    const ok = this.store.updateBarberService(this.barber().id, this.editingServiceId, {
      name: this.editName,
      category: this.editCategory,
      durationMinutes: Number(this.editDuration),
      priceDop: Number(this.editPrice),
    });

    if (!ok) {
      const toast = await this.toastCtrl.create({
        message: 'Revisa que el nombre, la duración y el precio sean válidos.',
        duration: 2000,
        position: 'bottom',
        color: 'warning',
      });
      await toast.present();
      return;
    }

    if (!await this.store.waitForSave()) {
      return;
    }

    this.isEditModalOpen.set(false);
    const toast = await this.toastCtrl.create({
      message: `Servicio actualizado: ${this.editName.trim()}`,
      duration: 1800,
      position: 'bottom',
      color: 'success',
    });
    await toast.present();
  }

  async deleteService(service: ServiceItem, sliding?: IonItemSliding): Promise<void> {
    await sliding?.close();
    const barberId = this.barber().id;
    const removed = this.store.deleteBarberService(barberId, service.id);
    if (!removed) {
      return;
    }

    const toast = await this.toastCtrl.create({
      message: `Servicio eliminado: ${removed.name}`,
      duration: 3200,
      position: 'bottom',
      color: 'dark',
      buttons: [
        {
          text: 'Deshacer',
          role: 'cancel',
          handler: () => {
            this.store.restoreBarberService(barberId, removed);
          },
        },
      ],
    });
    await toast.present();
  }
}
