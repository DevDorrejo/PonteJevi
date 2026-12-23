import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import { AppointmentItem, BarberProfile } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { ScheduleChatPanelComponent } from '../../shared/components/schedule-chat-panel/schedule-chat-panel.component';

@Component({
  selector: 'app-pro-queue',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon, IonModal, ScheduleChatPanelComponent],
  templateUrl: './pro-queue.page.html',
  styleUrls: ['./pro-queue.page.scss'],
})
export class ProQueuePage {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  store = inject(BarbershopStoreService);

  selectedShopId = signal<string>('all');
  selectedBarberId = signal<string>('all');
  isWalkInModalOpen = signal(false);

  walkInClientName = '';
  walkInBarberId = '';
  walkInServiceId = '';
  walkInNotes = '';

  isShopOwner = computed(() => this.store.currentRole() === 'shop_owner');
  ownerShops = computed(() => this.store.currentOwnerShops());
  ownerBarbers = computed(() => this.store.currentOwnerBarbers());

  filteredQueue = computed<AppointmentItem[]>(() => {
    const shopId = this.selectedShopId();
    const barberId = this.selectedBarberId();
    return this.store
      .barberWaitingQueue()
      .filter((apt) => (shopId === 'all' ? true : apt.shopId === shopId))
      .filter((apt) => (barberId === 'all' ? true : apt.barberId === barberId))
      .sort((a, b) => {
        const rank = (s: AppointmentItem['status']) =>
          s === 'in_service' ? 0 : s === 'called' ? 1 : 2;
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        return (a.queueOrder ?? 99) - (b.queueOrder ?? 99);
      });
  });

  walkInServices = computed(() => {
    const barber = this.store.getBarberById(this.walkInBarberId);
    return barber?.services.filter((s) => s.active) ?? [];
  });

  openSettings(): void {
    void this.router.navigateByUrl('/pro/settings');
  }

  openWalkInModal(): void {
    const defaultBarber = this.ownerBarbers()[0] as BarberProfile | undefined;
    this.walkInBarberId = defaultBarber?.id ?? '';
    this.walkInServiceId = defaultBarber?.services.find((s) => s.active)?.id ?? '';
    this.walkInClientName = '';
    this.walkInNotes = '';
    this.isWalkInModalOpen.set(true);
  }

  onWalkInBarberChange(): void {
    const services = this.walkInServices();
    this.walkInServiceId = services[0]?.id ?? '';
  }

  async addWalkIn(): Promise<void> {
    if (!this.walkInBarberId) {
      return;
    }
    const created = this.store.addWalkInAppointment({
      barberId: this.walkInBarberId,
      clientName: this.walkInClientName || 'Cliente presencial',
      serviceId: this.walkInServiceId || undefined,
      notes: this.walkInNotes,
    });
    if (created) {
      this.isWalkInModalOpen.set(false);
      await this.toast(`${created.clientName} agregado a la fila presencial`);
    }
  }

  async callClient(appt: AppointmentItem): Promise<void> {
    this.store.callClientToChair(appt.id);
    await this.toast(`Llamando a ${appt.clientName} · ${appt.chairCode}`);
  }

  async startService(appt: AppointmentItem): Promise<void> {
    this.store.confirmClientAtChair(appt.id);
    await this.toast(`${appt.clientName} en silla`);
  }

  async finishService(appt: AppointmentItem): Promise<void> {
    this.store.completeService(appt.id);
    await this.toast(`Corte completado · ${appt.clientName}`);
  }

  async markNoShow(appt: AppointmentItem): Promise<void> {
    this.store.markNoShow(appt.id);
    await this.toast(`${appt.clientName} marcado como no llegó`);
  }

  statusLabel(status: AppointmentItem['status']): string {
    switch (status) {
      case 'in_service':
        return 'EN SILLA';
      case 'called':
        return 'LLAMADO';
      case 'pending':
        return 'PENDIENTE';
      default:
        return 'EN FILA';
    }
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({
      message,
      duration: 2000,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }
}
