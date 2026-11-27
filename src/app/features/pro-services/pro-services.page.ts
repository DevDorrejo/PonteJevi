import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonChip,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonModal,
  IonTitle,
  IonToggle,
  IonToolbar,
  ToastController,
} from '@ionic/angular/standalone';
import { ServiceItem } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';

const SERVICE_CATEGORIES = ['Corte', 'Corte y Barba', 'Barba', 'Cejas y Detalles'];

@Component({
  selector: 'app-pro-services',
  standalone: true,
  imports: [
    FormsModule,
    IonButton,
    IonCard,
    IonCardContent,
    IonChip,
    IonContent,
    IonHeader,
    IonIcon,
    IonInput,
    IonItem,
    IonLabel,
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
  private toastCtrl = inject(ToastController);

  categories = SERVICE_CATEGORIES;
  barber = computed(() => this.store.activeBarberProfile());
  services = computed(() => this.barber().services);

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

    this.newName = '';
    const toast = await this.toastCtrl.create({
      message: `Servicio agregado: ${created.name} (RD$ ${created.priceDop})`,
      duration: 2000,
      position: 'bottom',
      color: 'success',
    });
    await toast.present();
  }

  openEditService(service: ServiceItem): void {
    this.editingServiceId = service.id;
    this.editName = service.name;
    this.editCategory = service.category;
    this.editDuration = service.durationMinutes;
    this.editPrice = service.priceDop;
    this.isEditModalOpen.set(true);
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

    this.isEditModalOpen.set(false);
    const toast = await this.toastCtrl.create({
      message: `Servicio actualizado: ${this.editName.trim()}`,
      duration: 1800,
      position: 'bottom',
      color: 'success',
    });
    await toast.present();
  }

  async deleteService(service: ServiceItem): Promise<void> {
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
