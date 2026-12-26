import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon, IonModal } from '@ionic/angular/standalone';
import {
  AppointmentItem,
  BarberProfile,
  ProductItem,
  ServiceItem,
  formatServicePrice,
  getPresetImageUrl,
  summarizeSelectedServices,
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

import { MobilePushService } from '../../../core/services/mobile-push.service';

@Component({
  selector: 'app-client-booking-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, IonIcon, IonModal],
  templateUrl: './client-booking-modal.component.html',
  styleUrls: ['./client-booking-modal.component.scss'],
})
export class ClientBookingModalComponent implements OnChanges {
  private push = inject(MobilePushService);
  private appToast = inject(AppToastService);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);

  @Input() isOpen = false;
  @Input() barberId: string | null = null;
  @Input() isWalkInCheckIn = false;

  @Output() dismissed = new EventEmitter<void>();
  @Output() booked = new EventEmitter<AppointmentItem>();
  @ViewChild('bookingModal') private bookingModal?: IonModal;

  selectedBarberId = signal<string | null>(null);
  selectedServiceId = signal<string | null>(null);
  selectedServiceIds = signal<string[]>([]);
  selectedDayId = signal<string>('');
  selectedTimeSlot = signal<string>('');
  selectedSlotIso = signal<string | undefined>(undefined);
  referenceImage = signal<string | null>(null);
  isUploadingRef = signal(false);
  isBooking = signal(false);
  bookingError = signal('');
  isRefLightboxOpen = signal(false);
  isProductsExpanded = signal(false);
  selectedProductQtys = signal<Record<string, number>>({});

  bookingNotes = '';
  clientRefPriceInput: number | null = null;

  shopHasStore = computed(() => {
    const shopId = this.selectedBarber()?.shopId;
    return this.store.shopHasActiveStore(shopId);
  });

  availableShopProducts = computed<ProductItem[]>(() => {
    const shopId = this.selectedBarber()?.shopId;
    if (!shopId) return [];
    return this.store.getActiveProductsForShop(shopId).filter((p) => p.active && p.stockQty > 0);
  });

  selectedProductsTotalDop = computed(() => {
    const qtys = this.selectedProductQtys();
    return this.availableShopProducts().reduce(
      (sum, p) => sum + (qtys[p.id] ?? 0) * p.priceDop,
      0
    );
  });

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

  selectedServicesList = computed<ServiceItem[]>(() => {
    const ids = this.selectedServiceIds();
    const list = this.activeServicesForSelected();
    const matched = list.filter((s) => ids.includes(s.id));
    if (matched.length > 0) return matched;
    const single = this.selectedServiceObj();
    return single ? [single] : [];
  });

  comboSummary = computed(() => summarizeSelectedServices(this.selectedServicesList()));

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
      this.isProductsExpanded.set(false);
      this.selectedProductQtys.set({});
      this.isBooking.set(false);
      this.bookingError.set('');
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
    return formatServicePrice(srv.priceDop, srv.priceType);
  }

  toggleProductsDrawer(): void {
    const next = !this.isProductsExpanded();
    this.isProductsExpanded.set(next);
    const shopId = this.selectedBarber()?.shopId;
    if (next && shopId) {
      void this.store.loadShopStorefront(shopId);
    }
  }

  productQty(productId: string): number {
    return this.selectedProductQtys()[productId] ?? 0;
  }

  stepProductQty(product: ProductItem, delta: number): void {
    this.selectedProductQtys.update((current) => {
      const next = Math.min(product.stockQty, 25, Math.max(0, (current[product.id] ?? 0) + delta));
      if (next === 0) {
        const copy = { ...current };
        delete copy[product.id];
        return copy;
      }
      return { ...current, [product.id]: next };
    });
  }

  isServiceSelected(srvId: string): boolean {
    return this.selectedServiceIds().includes(srvId) || this.selectedServiceId() === srvId;
  }

  selectService(srv: ServiceItem): void {
    const current = this.selectedServiceIds();
    if (current.includes(srv.id)) {
      if (current.length > 1) {
        const next = current.filter((id) => id !== srv.id);
        this.selectedServiceIds.set(next);
        this.selectedServiceId.set(next[0]);
      }
    } else {
      const next = [...current, srv.id];
      this.selectedServiceIds.set(next);
      this.selectedServiceId.set(srv.id);
    }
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
    if (this.isBooking() || this.isUploadingRef()) return;
    this.bookingError.set('');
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
    this.isBooking.set(true);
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
      await this.finishBooking(appt, `¡En fila! ${barber.name} · ${openDay.label} ${slot.timeLabel}`);
    } else {
      this.isBooking.set(false);
      this.bookingError.set('No se pudo agendar el turno. Intenta de nuevo.');
    }
  }

  async confirmBooking(): Promise<void> {
    if (this.isBooking() || this.isUploadingRef()) return;
    this.bookingError.set('');
    const barber = this.selectedBarber();
    const service = this.selectedServiceObj();
    const day = this.selectedDaySlots();
    if (!barber || !service || !day || day.isClosed) return;

    const timeLabel = this.selectedTimeSlot();
    const slot = day.timeSlots.find((item) =>
      item.timeLabel === timeLabel && item.isoAt === this.selectedSlotIso() && !item.booked && !item.isPast
    );
    if (!slot) {
      this.bookingError.set('Ese horario ya no está disponible. Elige otra hora.');
      return;
    }

    this.isBooking.set(true);
    let booked = false;
    try {
      let serviceId = service.id;
      if (!barber.services.some((item) => item.id === serviceId)) {
        const cloned = this.store.addBarberService(barber.id, {
          name: service.name,
          category: service.category,
          durationMinutes: service.durationMinutes,
          priceDop: service.priceDop,
          presetKey: service.presetKey,
          imageUrl: service.imageUrl,
          active: true,
        });
        if (!cloned.ok || !cloned.service) {
          this.bookingError.set('Ese corte no está disponible. Elige otro corte o barbero.');
          return;
        }
        serviceId = cloned.service.id;
        this.selectedServiceId.set(serviceId);
      }

      const combo = this.comboSummary();
      const appointment = this.store.createAppointment({
        barberId: barber.id,
        serviceId,
        serviceItems: combo.items.length ? combo.items : undefined,
        serviceName: combo.serviceName || undefined,
        durationMinutes: combo.totalDurationMinutes || undefined,
        priceDop: combo.totalPriceDop,
        depositRequiredDop: combo.depositRequiredDop,
        dateLabel: day.label,
        timeLabel,
        scheduledAt: slot.isoAt,
        notes: this.bookingNotes,
        referenceImage: this.referenceImage() ?? undefined,
      });
      if (!appointment) {
        this.bookingError.set('No se pudo agendar el turno. Intenta de nuevo.');
        return;
      }

      booked = true;
      this.saveClientRefPrice();
      await this.finishBooking(appointment, `Turno confirmado con ${barber.name} · ${day.label} ${timeLabel}`);
    } finally {
      if (!booked) this.isBooking.set(false);
    }
  }

  private async finishBooking(appointment: AppointmentItem, message: string): Promise<void> {
    const addonItems = Object.entries(this.selectedProductQtys())
      .filter(([, qty]) => qty > 0)
      .map(([productId, qty]) => ({ productId, qty }));
    this.referenceImage.set(null);
    this.selectedProductQtys.set({});
    const dismissed = await this.bookingModal?.dismiss();
    if (!dismissed) this.dismissed.emit();
    this.booked.emit(appointment);
    await this.store.waitForSave();
    if (addonItems.length > 0) {
      const res = await this.store.reserveProductsForAppointment(appointment.id, addonItems);
      if (!res.ok) {
        void this.toast(res.error || 'La cita se agendó, pero no se pudieron reservar los productos.');
      }
    }
    const current = this.store.appointments().find((item) => item.id === appointment.id);
    void this.toast(current?.cloudWrite ? 'Turno guardado. Confirmación pendiente de sincronización.' : message);
    void this.push.requestInContext();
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
    this.selectedServiceIds.set(firstSrvId ? [firstSrvId] : []);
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
