import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  AlertController,
  IonContent,
  IonIcon,
  IonModal,
} from '@ionic/angular/standalone';
import { AppointmentItem, BarberProfile, ServiceItem, getPresetImageUrl } from '../../core/models/barber.model';
import { GeoPoint, formatDistance } from '../../core/models/location.model';
import { estimateFallbackRoute, estimateTurnReadyMinutes } from '../../core/models/routing.model';
import {
  SmartDaySlot,
  SmartTimeSlot,
  buildSmartBookingDays,
  formatBookingRangeMonth,
  formatClosedDayMessage,
} from '../../core/models/working-hours.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { GeolocationService } from '../../core/services/geolocation.service';
import { RouteSyncService } from '../../core/services/route-sync.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { ScheduleChatPanelComponent } from '../../shared/components/schedule-chat-panel/schedule-chat-panel.component';

const DEFAULT_CLIENT_ORIGIN: GeoPoint = { latitude: 18.4628, longitude: -69.9182 };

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
  private route = inject(ActivatedRoute);
  private appToast = inject(AppToastService);
  private alertCtrl = inject(AlertController);
  private geo = inject(GeolocationService);
  private routeSync = inject(RouteSyncService);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);

  isBookModalOpen = signal(false);
  isWalkInCheckIn = signal(false);
  clientRefPriceInput: number | null = null;
  openedFromExplore = signal(false);
  isRefLightboxOpen = signal(false);

  selectedBarberId = signal<string | null>(null);
  selectedServiceId = signal<string | null>(null);
  selectedDayId = signal<string>('');
  selectedTimeSlot = signal<string>('');
  selectedSlotIso = signal<string | undefined>(undefined);
  referenceImage = signal<string | null>(null);
  isUploadingRef = signal(false);
  bookingNotes = '';

  draftRating = signal(5);
  reviewNote = '';
  readonly ratingStars = [1, 2, 3, 4, 5];

  activeAppointment = computed(() => this.store.clientActiveAppointment());
  lastCompleted = computed(() => this.store.clientLastCompletedAppointment());
  pendingRating = computed(() => this.store.clientPendingRatingAppointment());
  daysSinceLastCut = computed(() => this.store.daysSinceLastClientCut());
  showRebookReminder = computed(
    () => !this.activeAppointment() && (this.daysSinceLastCut() ?? 0) >= 12
  );
  trustedBarber = computed(() => this.store.trustedBarber());
  trustedLoyalty = computed(() => this.store.trustedBarberLoyalty());
  loyaltySlots = [1, 2, 3, 4, 5, 6, 7, 8, 9];

  clientFirstName = computed(
    () => (this.store.currentUser()?.name ?? '').trim().split(/\s+/)[0] || ''
  );

  quickDiscoveryBarbers = computed<
    Array<{
      barber: BarberProfile;
      distanceLabel: string;
      minPriceDop: number | null;
      activeServiceCount: number;
    }>
  >(() => {
    const home = this.store.currentUser()?.homeLocation;
    const live = this.geo.currentPosition();
    const ref: GeoPoint | null = home
      ? { latitude: home.latitude, longitude: home.longitude }
      : live
        ? { latitude: live.latitude, longitude: live.longitude }
        : null;

    return this.store
      .barbers()
      .map((barber) => {
        const activeServices = barber.services.filter((s) => s.active && !s.deletedAt);
        const pricedServices = activeServices.filter((s) => s.priceDop > 0);
        const minPriceDop =
          pricedServices.length > 0
            ? Math.min(...pricedServices.map((s) => s.priceDop))
            : null;
        const meters = ref
          ? this.store.getDistanceToBarberMeters(barber.id, ref)
          : null;
        return {
          barber,
          distanceMeters: meters,
          distanceLabel: meters !== null ? formatDistance(meters) : '',
          minPriceDop,
          activeServiceCount: activeServices.length,
        };
      })
      .sort((a, b) => {
        if (a.barber.isAvailable !== b.barber.isAvailable) {
          return a.barber.isAvailable ? -1 : 1;
        }
        const da = a.distanceMeters ?? 999_999;
        const db = b.distanceMeters ?? 999_999;
        if (da !== db) return da - db;
        return (b.barber.rating ?? 0) - (a.barber.rating ?? 0);
      })
      .slice(0, 4)
      .map(({ distanceMeters: _m, ...rest }) => rest);
  });

  turnReadyMinutes = computed(() => {
    const appt = this.activeAppointment();
    if (!appt) {
      return 0;
    }
    return estimateTurnReadyMinutes(appt, this.store.getQueueForBarber(appt.barberId));
  });

  routeMinutes = computed(() => {
    const live = this.routeSync.routeEstimate();
    if (live) {
      return live.durationMinutes;
    }
    const appt = this.activeAppointment();
    if (appt?.clientEtaMinutes !== null && appt?.clientEtaMinutes !== undefined) {
      return appt.clientEtaMinutes;
    }
    if (!appt) {
      return 0;
    }
    const shop = this.store.getShopForBarber(appt.barberId);
    const dest: GeoPoint = shop
      ? { latitude: shop.latitude, longitude: shop.longitude }
      : { latitude: 18.4721, longitude: -69.9396 };
    const sim = this.geo.simulatedGeofencePoint();
    const pos = this.geo.currentPosition();
    const origin: GeoPoint = sim
      ? sim
      : pos
        ? { latitude: pos.latitude, longitude: pos.longitude }
        : DEFAULT_CLIENT_ORIGIN;
    return estimateFallbackRoute(origin, dest, this.routeSync.travelMode()).durationMinutes;
  });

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
    const own = barber.services.filter((srv) => srv.active && !srv.deletedAt);
    if (own.length > 0) return own;
    // Fallback to same-shop active services so newly added barbers are immediately bookable (QA-01)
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

  ngOnInit(): void {
    this.route.queryParamMap.subscribe((params) => {
      const bookBarberId = params.get('bookBarberId');
      const setTrusted = params.get('trusted') === '1';
      const checkIn = params.get('checkin') === '1';
      const fromExplore = params.get('from') === 'explore';
      if (bookBarberId) {
        if (setTrusted) {
          this.store.setTrustedBarber(bookBarberId);
        }
        this.isWalkInCheckIn.set(checkIn);
        this.openedFromExplore.set(fromExplore);
        this.openBookingModal(bookBarberId);
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { bookBarberId: null, trusted: null, checkin: null, from: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }
    });

    const active = this.activeAppointment();
    if (active && !this.routeSync.routeEstimate()) {
      const shop = this.store.getShopForBarber(active.barberId);
      const dest: GeoPoint = shop
        ? { latitude: shop.latitude, longitude: shop.longitude }
        : { latitude: 18.4721, longitude: -69.9396 };
      const sim = this.geo.simulatedGeofencePoint();
      const pos = this.geo.currentPosition();
      const origin: GeoPoint = sim
        ? sim
        : pos
          ? { latitude: pos.latitude, longitude: pos.longitude }
          : DEFAULT_CLIENT_ORIGIN;
      void this.routeSync.fetchRoute(origin, dest, this.routeSync.travelMode());
    }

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

    this.referenceImage.set(null);
    if (targetBarber) {
      this.selectBarberForBooking(targetBarber);
    }
    this.bookingNotes = this.store.currentUser()?.preferredCutNote ?? '';
    this.isBookModalOpen.set(true);
  }

  selectBarberForBooking(barber: BarberProfile): void {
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

  goToExplore(opts?: { locate?: boolean; view?: 'list' | 'map'; tab?: 'shops' | 'barbers' }): void {
    this.openedFromExplore.set(false);
    this.isBookModalOpen.set(false);
    const queryParams: Record<string, string> = {};
    if (opts?.locate) queryParams['locate'] = '1';
    if (opts?.view) queryParams['view'] = opts.view;
    if (opts?.tab) queryParams['tab'] = opts.tab;
    void this.router.navigate(['/client/explore'], { queryParams });
  }

  closeBookingBack(): void {
    const returnToExplore = this.openedFromExplore();
    this.openedFromExplore.set(false);
    this.isBookModalOpen.set(false);
    if (returnToExplore) {
      void this.router.navigateByUrl('/client/explore');
    }
  }

  clientPersonalPrice(barberId: string, serviceId: string): number | null {
    return this.store.getClientCutPrice(barberId, serviceId);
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

  async editClientRefPriceForAppointment(appt: AppointmentItem): Promise<void> {
    const current = this.store.getClientCutPrice(appt.barberId, appt.serviceId);
    const alert = await this.alertCtrl.create({
      header: 'Tu precio de referencia',
      message: `Solo visible para ti (${appt.serviceName} con ${appt.barberName}).`,
      inputs: [
        {
          name: 'price',
          type: 'number',
          placeholder: 'Ej. 500',
          value: current ? String(current) : '',
          attributes: { min: 0 },
        },
      ],
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        ...(current
          ? [
              {
                text: 'Quitar',
                handler: () => {
                  this.store.setClientCutPrice(appt.barberId, appt.serviceId, null);
                  void this.toast('Precio de referencia eliminado');
                },
              },
            ]
          : []),
        {
          text: 'Guardar',
          handler: (data: { price?: string }) => {
            const parsed = Number(data?.price);
            const clean = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
            this.store.setClientCutPrice(appt.barberId, appt.serviceId, clean);
            void this.toast(clean ? `Guardado: RD$ ${clean} (solo visible para ti)` : 'Sin precio guardado');
          },
        },
      ],
    });
    await alert.present();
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

  async confirmBooking(): Promise<void> {
    const barber = this.selectedBarber();
    const service = this.selectedServiceObj();
    const day = this.selectedDaySlots();
    const timeLabel = this.selectedTimeSlot();
    if (!barber || !service || !day || !timeLabel || day.isClosed) {
      return;
    }

    // Ensure fallback shop service is usable if barber didn't have a personal copy yet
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

    // Save client-only personal reference price without altering barber's service/appointment price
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
              this.openedFromExplore.set(false);
              this.isBookModalOpen.set(false);
              void this.toast(`Turno confirmado con ${barber.name} · ${day.label} ${timeLabel}`);
            } else {
              void this.toast('No se pudo agendar el turno. Intenta nuevamente.');
            }
          },
        },
      ],
    });
    await alert.present();
  }

  async cancelActiveTurn(): Promise<void> {
    const appt = this.activeAppointment();
    if (!appt || appt.status === 'in_service') {
      return;
    }
    const alert = await this.alertCtrl.create({
      header: '¿Cancelar turno?',
      message: `Se cancelará tu turno con ${appt.barberName} (${appt.serviceName}).`,
      buttons: [
        { text: 'Mantener', role: 'cancel' },
        {
          text: 'Cancelar turno',
          role: 'destructive',
          handler: () => {
            this.store.cancelAppointment(appt.id);
            void this.toast('Turno cancelado.');
          },
        },
      ],
    });
    await alert.present();
  }

  async repeatLastCut(): Promise<void> {
    const last = this.lastCompleted();
    if (!last) {
      this.openBookingModal();
      return;
    }
    const barber = this.store.getBarberById(last.barberId);
    const service = barber?.services.find((s) => s.id === last.serviceId && s.active);
    if (!barber || !service) {
      this.openBookingModal(last.barberId);
      return;
    }
    const shop = this.store.getShopForBarber(barber.id);
    const days = buildSmartBookingDays({
      workingHours: barber.workingHours,
      overrides: barber.scheduleOverrides ?? shop?.scheduleOverrides,
      appointments: this.store.appointments(),
      barberId: barber.id,
      daysCount: 7,
      stepMinutes: 30,
    });
    const openDay = days.find((d) => !d.isClosed && d.timeSlots.some((s) => !s.booked && !s.isPast));
    const slot = openDay?.timeSlots.find((s) => !s.booked && !s.isPast);
    if (!openDay || !slot) {
      this.openBookingModal(barber.id);
      return;
    }
    const appt = this.store.createAppointment({
      barberId: barber.id,
      serviceId: service.id,
      dateLabel: openDay.label,
      timeLabel: slot.timeLabel,
      scheduledAt: slot.isoAt,
      notes: last.notes || this.store.currentUser()?.preferredCutNote || '',
      referenceImage: last.referenceImage,
    });
    if (appt) {
      await this.toast(`Turno repetido: ${service.name} · ${openDay.label} ${slot.timeLabel}`);
    }
  }

  async bookFastestAvailable(): Promise<void> {
    const pick = this.store.findFastestAvailableBarber();
    if (!pick) {
      this.openBookingModal();
      return;
    }
    this.openBookingModal(pick.barber.id);
    const waitText = pick.queueCount === 0 ? 'disponible ahora' : `~${pick.waitMinutes} min de espera`;
    await this.toast(`${pick.barber.name} · ${waitText}`);
  }

  async submitRating(): Promise<void> {
    const appt = this.pendingRating();
    if (!appt) return;
    const ok = this.store.rateCompletedAppointment(appt.id, this.draftRating(), this.reviewNote);
    if (ok) {
      this.reviewNote = '';
      this.draftRating.set(5);
      await this.toast(`¡Gracias por calificar a ${appt.barberName}!`);
    }
  }

  skipRating(): void {
    const appt = this.pendingRating();
    if (!appt) return;
    this.store.dismissRatingPrompt(appt.id);
    this.reviewNote = '';
    this.draftRating.set(5);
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
      this.isWalkInCheckIn.set(false);
      this.isBookModalOpen.set(false);
      await this.toast(`¡En fila! ${barber.name} · ${openDay.label} ${slot.timeLabel}`);
    }
  }

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message, { duration: 2400 });
  }
}
