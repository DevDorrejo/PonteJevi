import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  IonContent,
  IonIcon,
  IonModal,
  ToastController,
} from '@ionic/angular/standalone';
import { BarberProfile, ServiceItem, getPresetImageUrl } from '../../core/models/barber.model';
import { estimateTurnReadyMinutes } from '../../core/models/routing.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { ScheduleChatPanelComponent } from '../../shared/components/schedule-chat-panel/schedule-chat-panel.component';

@Component({
  selector: 'app-client-home',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    IonContent,
    IonIcon,
    IonModal,
    ScheduleChatPanelComponent,
  ],
  templateUrl: './client-home.page.html',
  styleUrls: ['./client-home.page.scss'],
})
export class ClientHomePage implements OnInit {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  store = inject(BarbershopStoreService);

  isBookModalOpen = signal(false);
  isTrustedPickerOpen = signal(false);
  showAllBarbersInModal = signal(false);

  selectedBarberId = signal<string | null>(null);
  selectedServiceId = signal<string | null>(null);
  selectedDayId = signal<string>('today');
  selectedTimeSlot = signal<string>('12:15 PM');
  bookingNotes = '';
  searchTerm = '';

  activeAppointment = computed(() => this.store.clientActiveAppointment());
  trustedBarber = computed(() => this.store.trustedBarber());

  turnReadyMinutes = computed(() => {
    const appt = this.activeAppointment();
    if (!appt) {
      return 0;
    }
    return estimateTurnReadyMinutes(appt, this.store.getQueueForBarber(appt.barberId));
  });

  routeMinutes = computed(() => this.activeAppointment()?.clientEtaMinutes ?? 14);

  leaveInMinutes = computed(() => Math.max(0, this.turnReadyMinutes() - this.routeMinutes()));

  selectedBarber = computed<BarberProfile | null>(() => {
    const id = this.selectedBarberId();
    return this.store.getBarberById(id) ?? this.store.trustedBarber() ?? this.store.barbers()[0] ?? null;
  });

  activeServicesForSelected = computed<ServiceItem[]>(() => {
    const barber = this.selectedBarber();
    if (!barber) {
      return [];
    }
    return barber.services.filter((srv) => srv.active);
  });

  filteredBarbers = computed<BarberProfile[]>(() =>
    this.store.filterBarbers('all', this.searchTerm)
  );

  selectedDaySlots = computed(() => {
    return (
      this.store.daySlots.find((d) => d.id === this.selectedDayId()) ?? this.store.daySlots[0]
    );
  });

  ngOnInit(): void {
    const autoOpen = this.store.consumeAutoOpenTrustedCatalog();
    if (autoOpen && !this.activeAppointment() && this.trustedBarber()) {
      this.openBookingModal(this.trustedBarber()!.id);
    }
  }

  openProfile(): void {
    void this.router.navigateByUrl('/client/profile');
  }

  openBookingModal(barberId?: string): void {
    const targetBarber =
      this.store.getBarberById(barberId) ??
      this.store.trustedBarber() ??
      this.store.barbers()[0] ??
      null;

    this.showAllBarbersInModal.set(false);
    if (targetBarber) {
      this.selectBarberForBooking(targetBarber);
    }
    this.bookingNotes = this.store.currentUser()?.preferredCutNote ?? '';
    this.isBookModalOpen.set(true);
  }

  selectBarberForBooking(barber: BarberProfile): void {
    this.selectedBarberId.set(barber.id);
    const firstService = barber.services.find((s) => s.active);
    this.selectedServiceId.set(firstService?.id ?? null);
    this.showAllBarbersInModal.set(false);
  }

  toggleExploreOthers(): void {
    this.showAllBarbersInModal.update((v) => !v);
  }

  selectDay(dayId: string): void {
    this.selectedDayId.set(dayId);
    const day = this.store.daySlots.find((d) => d.id === dayId);
    if (day?.timeSlots.length) {
      this.selectedTimeSlot.set(day.timeSlots[0]);
    }
  }

  async confirmBooking(): Promise<void> {
    const barber = this.selectedBarber();
    const serviceId = this.selectedServiceId();
    if (!barber || !serviceId) {
      return;
    }
    const day = this.selectedDaySlots();
    const appt = this.store.createAppointment({
      barberId: barber.id,
      serviceId,
      dateLabel: day.label,
      timeLabel: this.selectedTimeSlot(),
      notes: this.bookingNotes,
    });
    if (appt) {
      this.isBookModalOpen.set(false);
      await this.toast(`Turno confirmado con ${barber.name} · ${day.label} ${this.selectedTimeSlot()}`);
    }
  }

  async setTrustedBarber(barberId: string): Promise<void> {
    this.store.setTrustedBarber(barberId);
    this.isTrustedPickerOpen.set(false);
    const b = this.store.getBarberById(barberId);
    await this.toast(`${b?.name ?? 'Barbero'} guardado como tu barbero de confianza`);
  }

  async cancelActiveTurn(): Promise<void> {
    const appt = this.activeAppointment();
    if (!appt) {
      return;
    }
    this.store.cancelAppointment(appt.id);
    await this.toast('Turno cancelado.');
  }

  serviceImage(service: ServiceItem): string {
    return service.imageUrl || getPresetImageUrl(service.presetKey);
  }

  isSelectedBarberTrusted(): boolean {
    const current = this.selectedBarber();
    const trusted = this.trustedBarber();
    return Boolean(current && trusted && current.id === trusted.id);
  }

  queueBadgeText(): string {
    const appt = this.activeAppointment();
    if (!appt) {
      return '';
    }
    if (appt.status === 'in_service') {
      return 'EN SILLA';
    }
    if (appt.status === 'called') {
      return '¡TE LLAMARON!';
    }
    const queue = this.store
      .getQueueForBarber(appt.barberId)
      .filter((item) => item.status !== 'completed' && item.status !== 'cancelled' && item.status !== 'no_show');
    const idx = queue.findIndex((item) => item.id === appt.id);
    return `#${idx >= 0 ? idx + 1 : 1} EN TURNO`;
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({
      message,
      duration: 2400,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }
}
