import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AlertController, IonIcon, IonModal } from '@ionic/angular/standalone';
import {
  AppointmentItem,
  BarberProfile,
  ServiceItem,
  getPresetImageUrl,
} from '../../../core/models/barber.model';
import {
  SmartDaySlot,
  SmartTimeSlot,
  buildSmartBookingDays,
  formatBookingRangeMonth,
  formatClosedDayMessage,
} from '../../../core/models/working-hours.model';
import { AppToastService } from '../../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../../core/services/barbershop-store.service';
import { SupabaseService } from '../../../core/services/supabase.service';

@Component({
  selector: 'app-client-booking-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, IonIcon, IonModal],
  templateUrl: './client-booking-modal.component.html',
  styleUrls: ['./client-booking-modal.component.scss'],
})
export class ClientBookingModalComponent implements OnChanges {
  private alertCtrl = inject(AlertController);
  private appToast = inject(AppToastService);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);

  @Input() isOpen = false;
  @Input() barberId: string | null = null;
  @Input() isWalkInCheckIn = false;

  @Output() dismissed = new EventEmitter<void>();
  @Output() booked = new EventEmitter<AppointmentItem>();

  selectedBarberId = signal<string | null>(null);
  selectedServiceId = signal<string | null>(null);
  selectedDayId = signal<string>('');
  selectedTimeSlot = signal<string>('');
  selectedSlotIso = signal<string | undefined>(undefined);
  referenceImage = signal<string | null>(null);
  isUploadingRef = signal(false);
  isRefLightboxOpen = signal(false);

  bookingNotes = '';
  clientRefPriceInput: number | null = null;

  selectedBarber = computed<BarberProfile | null>(() => {
    const id = this.selectedBarberId();
    return this.store.getBarberById(id) ?? this.store.trustedBarber() ?? this.store.barbers()[0] ?? null;
  });

  trustedBarber = computed(() => this.store.trustedBarber());

  activeServicesForSelected = computed<ServiceItem[]>(() => {
    const barber = this.selectedBarber();
    if (!barber) return [];
    const own = barber.services.filter((srv) => srv.active && !srv.deletedAt);
    if (own.length > 0) return own;
    if (barber.shopId) {
      const siblingServices = this.store
        .barbers()
        .filter((b) => b.shopId === barber.shopId)
        .flatMap((b) => b.services.filter((srv) => srv.active && !srv.deletedAt));
      if (siblingServices.length > 0) return siblingServices;
    }
    return [];
  });

  selectedServiceObj = computed<ServiceItem | null>(() => {
    const id = this.selectedServiceId();
    return this.activeServicesForSelected().find((s) => s.id === id) ?? null;
  });

  smartDays = computed<SmartDaySlot[]>(() => {
    const barber = this.selectedBarber();
    const shop = barber ? this.store.getShopForBarber(barber.id) : null;
    return buildSmartBookingDays({
      workingHours: barber?.workingHours,
      overrides: barber?.scheduleOverrides ?? shop?.scheduleOverrides,
      appointments: this.store.appointments(),
      barberId: barber?.id,
      daysCount: 7,
      stepMinutes: 30,
    });
  });

  selectedDaySlots = computed<SmartDaySlot | null>(() => {
    const days = this.smartDays();
    if (!days.length) return null;
    return days.find((d) => d.id === this.selectedDayId()) ?? days[0];
  });

  availableDaySlots = computed<SmartTimeSlot[]>(() =>
    (this.selectedDaySlots()?.timeSlots ?? []).filter((slot) => !slot.booked && !slot.isPast)
  );

  bookingMonthLabel = computed(() => formatBookingRangeMonth(this.smartDays()));

  ngOnChanges(changes: SimpleChanges): void {
    const opening = changes['isOpen'] && this.isOpen && !changes['isOpen'].previousValue;
    const barberChangedWhileOpen = changes['barberId'] && this.isOpen;
    if (opening || barberChangedWhileOpen) {
      const target =
        this.store.getBarberById(this.barberId) ??
        this.store.trustedBarber() ??
        this.store.barbers()[0] ??
        null;
      this.referenceImage.set(null);
      this.bookingNotes = this.store.currentUser()?.preferredCutNote ?? '';
      if (target) {
        this.initForBarber(target);
      }
    }
  }

  closeModal(): void {
    this.isRefLightboxOpen.set(false);
    this.dismissed.emit();
  }

  isSelectedBarberTrusted(): boolean {
    const current = this.selectedBarber();
    const trusted = this.trustedBarber();
    return Boolean(current && trusted && current.id === trusted.id);
  }

  serviceImage(service: ServiceItem): string {
    return service.imageUrl || getPresetImageUrl(service.presetKey);
  }

  cutPriceLabel(srv: ServiceItem): string {
    const barberId = this.selectedBarber()?.id ?? srv.barberId;
    const personal = this.store.getClientCutPrice(barberId, srv.id);
    if (personal) return `Mi ref: RD$ ${personal}`;
    return srv.priceDop > 0 ? `RD$ ${srv.priceDop}` : 'Precio a convenir';
  }

  selectService(srv: ServiceItem): void {
    this.selectedServiceId.set(srv.id);
    const barberId = this.selectedBarber()?.id ?? srv.barberId;
    this.clientRefPriceInput = this.store.getClientCutPrice(barberId, srv.id);
  }

  saveClientRefPrice(): void {
    const barber = this.selectedBarber();
    const srvId = this.selectedServiceId();
    if (!barber || !srvId) return;
    const val =
      this.clientRefPriceInput !== null && Number(this.clientRefPriceInput) > 0
        ? Math.round(Number(this.clientRefPriceInput))
        : null;
    this.store.setClientCutPrice(barber.id, srvId, val);
  }

  closedDayText(reason?: string): string {
    return formatClosedDayMessage(reason);
  }

  selectDay(dayId: string): void {
    this.selectedDayId.set(dayId);
    const day = this.smartDays().find((d) => d.id === dayId);
    const firstOpen = day?.timeSlots.find((s) => !s.booked && !s.isPast);
    this.selectedTimeSlot.set(firstOpen?.timeLabel ?? '');
    this.selectedSlotIso.set(firstOpen?.isoAt);
  }

  selectTimeSlot(slot: SmartTimeSlot): void {
    if (slot.booked || slot.isPast) return;
    this.selectedTimeSlot.set(slot.timeLabel);
    this.selectedSlotIso.set(slot.isoAt);
  }

  async onReferencePhotoSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.isUploadingRef.set(true);
    try {
      const clientId = this.store.currentUser()?.id || 'guest';
      const url = await this.supabase.uploadReferenceImage(clientId, file);
      this.referenceImage.set(url);
    } catch {
      await this.toast('No se pudo cargar la foto de referencia.');
    } finally {
      this.isUploadingRef.set(false);
      input.value = '';
    }
  }

  clearReferencePhoto(): void {
    this.referenceImage.set(null);
  }

  async joinWalkInNow(): Promise<void> {
    const barber = this.selectedBarber();
    const serviceId = this.selectedServiceId();
    if (!barber || !serviceId) return;
    const days = this.smartDays();
    const openDay = days.find((d) => !d.isClosed && d.timeSlots.some((s) => !s.booked && !s.isPast));
    const slot = openDay?.timeSlots.find((s) => !s.booked && !s.isPast);
    if (!openDay || !slot) {
      await this.toast('Elige otro día disponible.');
      return;
    }
    const appt = this.store.createAppointment({
      barberId: barber.id,
      serviceId,
      dateLabel: openDay.label,
      timeLabel: slot.timeLabel,
      scheduledAt: slot.isoAt,
      notes: this.bookingNotes || 'Registrado en la barbería',
      referenceImage: this.referenceImage() ?? undefined,
    });
    if (appt) {
      this.referenceImage.set(null);
      await this.toast(`¡En fila! ${barber.name} · ${openDay.label} ${slot.timeLabel}`);
      this.booked.emit(appt);
      this.dismissed.emit();
    }
  }

  async confirmBooking(): Promise<void> {
    const barber = this.selectedBarber();
    const service = this.selectedServiceObj();
    const day = this.selectedDaySlots();
    const timeLabel = this.selectedTimeSlot();
    if (!barber || !service || !day || !timeLabel || day.isClosed) return;

    let targetServiceId = service.id;
    if (!barber.services.some((s) => s.id === service.id)) {
      const cloned = this.store.addBarberService(barber.id, {
        name: service.name,
        category: service.category,
        durationMinutes: service.durationMinutes,
        priceDop: service.priceDop,
        presetKey: service.presetKey,
        imageUrl: service.imageUrl,
        active: true,
      });
      if (cloned.ok && cloned.service) {
        targetServiceId = cloned.service.id;
      }
    }

    this.saveClientRefPrice();

    const priceDisplay =
      service.priceDop > 0
        ? `RD$ ${service.priceDop}`
        : this.clientRefPriceInput && this.clientRefPriceInput > 0
          ? `Mi ref: RD$ ${Math.round(this.clientRefPriceInput)}`
          : 'Precio a convenir';

    const alert = await this.alertCtrl.create({
      header: '¿Confirmar esta cita?',
      message:
        `${barber.name} (${barber.shopName})\n` +
        `${service.name} · ${priceDisplay}\n` +
        `${day.label} a las ${timeLabel}`,
      buttons: [
        { text: 'Cambiar hora', role: 'cancel' },
        {
          text: 'Sí, confirmar',
          handler: () => {
            const appt = this.store.createAppointment({
              barberId: barber.id,
              serviceId: targetServiceId,
              dateLabel: day.label,
              timeLabel,
              scheduledAt: this.selectedSlotIso(),
              notes: this.bookingNotes,
              referenceImage: this.referenceImage() ?? undefined,
            });
            if (appt) {
              this.referenceImage.set(null);
              void this.toast(`Turno confirmado con ${barber.name} · ${day.label} ${timeLabel}`);
              this.booked.emit(appt);
              this.dismissed.emit();
            } else {
              void this.toast('No se pudo agendar el turno. Intenta nuevamente.');
            }
          },
        },
      ],
    });
    await alert.present();
  }

  private initForBarber(barber: BarberProfile): void {
    this.selectedBarberId.set(barber.id);
    const ownActive = barber.services.filter((s) => s.active && !s.deletedAt);
    const fallbackActive =
      ownActive.length > 0
        ? ownActive
        : barber.shopId
          ? this.store
              .barbers()
              .filter((b) => b.shopId === barber.shopId)
              .flatMap((b) => b.services.filter((s) => s.active && !s.deletedAt))
          : [];
    const firstSrvId = fallbackActive[0]?.id ?? null;
    this.selectedServiceId.set(firstSrvId);
    this.clientRefPriceInput = firstSrvId ? this.store.getClientCutPrice(barber.id, firstSrvId) : null;

    const shop = this.store.getShopForBarber(barber.id);
    const days = buildSmartBookingDays({
      workingHours: barber.workingHours,
      overrides: barber.scheduleOverrides ?? shop?.scheduleOverrides,
      appointments: this.store.appointments(),
      barberId: barber.id,
      daysCount: 7,
      stepMinutes: 30,
    });
    const firstOpenDay =
      days.find((d) => !d.isClosed && d.timeSlots.some((s) => !s.booked && !s.isPast)) ??
      days.find((d) => !d.isClosed) ??
      days[0];
    if (firstOpenDay) {
      this.selectedDayId.set(firstOpenDay.id);
      const firstSlot = firstOpenDay.timeSlots.find((s) => !s.booked && !s.isPast);
      this.selectedTimeSlot.set(firstSlot?.timeLabel ?? '');
      this.selectedSlotIso.set(firstSlot?.isoAt);
    }
  }

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message, { duration: 2400 });
  }
}
