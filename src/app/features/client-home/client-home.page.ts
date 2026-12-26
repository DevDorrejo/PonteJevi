import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import {
  AppointmentItem,
  BankAccountInfo,
  BarberProfile,
  StoreOrderItem,
  getVerticalCopy,
} from '../../core/models/barber.model';
import { SupabaseService } from '../../core/services/supabase.service';
import {
  GeoPoint,
  filterNearbyCompletedBarbers,
  formatDistance,
} from '../../core/models/location.model';
import { estimateFallbackRoute, estimateTurnReadyMinutes } from '../../core/models/routing.model';
import { SmartDaySlot, SmartTimeSlot, buildSmartBookingDays } from '../../core/models/working-hours.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { GeolocationService } from '../../core/services/geolocation.service';
import { RouteSyncService } from '../../core/services/route-sync.service';
import { ClientBookingModalComponent } from '../../shared/components/client-booking-modal/client-booking-modal.component';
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
    ClientBookingModalComponent,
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
  private supabase = inject(SupabaseService);
  geo = inject(GeolocationService);
  private routeSync = inject(RouteSyncService);
  store = inject(BarbershopStoreService);

  isBookModalOpen = signal(false);
  bookingBarberId = signal<string | null>(null);
  isWalkInCheckIn = signal(false);

  draftRating = signal(5);
  reviewNote = '';
  readonly ratingStars = [1, 2, 3, 4, 5];

  selectedTurnId = signal<string | null>(null);
  activeAppointments = computed<AppointmentItem[]>(() => this.store.clientActiveAppointments());
  activeAppointment = computed<AppointmentItem | null>(() => {
    const list = this.activeAppointments();
    if (!list.length) return null;
    const picked = this.selectedTurnId();
    return list.find((a) => a.id === picked) ?? list[0];
  });
  isRescheduleOpen = signal(false);
  rescheduleTarget = signal<AppointmentItem | null>(null);
  rescheduleDayId = signal('');
  rescheduleTimeLabel = signal('');
  rescheduleIsoAt = signal('');
  isRescheduling = signal(false);
  uploadingDepositId = signal<string | null>(null);
  depositRefDraft = signal<Record<string, string>>({});
  rescheduleDays = computed<SmartDaySlot[]>(() => {
    const appt = this.rescheduleTarget();
    if (!appt) return [];
    const barber = this.store.getBarberById(appt.barberId);
    const shop = barber ? this.store.getShopForBarber(barber.id) : null;
    return buildSmartBookingDays({
      workingHours: barber?.workingHours,
      overrides: barber?.scheduleOverrides ?? shop?.scheduleOverrides,
      appointments: this.store.appointments().filter((a) => a.id !== appt.id),
      barberId: appt.barberId,
      daysCount: 7,
      stepMinutes: 30,
    });
  });
  rescheduleActiveDay = computed<SmartDaySlot | null>(() => {
    const days = this.rescheduleDays();
    if (!days.length) return null;
    return days.find((d) => d.id === this.rescheduleDayId()) ?? days[0];
  });
  rescheduleOpenSlots = computed<SmartTimeSlot[]>(() =>
    (this.rescheduleActiveDay()?.timeSlots ?? []).filter((s) => !s.booked && !s.isPast)
  );
  lastCompleted = computed(() => this.store.clientLastCompletedAppointment());
  pendingRating = computed(() => this.store.clientPendingRatingAppointment());
  daysSinceLastCut = computed(() => this.store.daysSinceLastClientCut());
  showRebookReminder = computed(
    () => !this.activeAppointment() && (this.daysSinceLastCut() ?? 0) >= 12
  );
  trustedBarber = computed(() => this.store.trustedBarber());
  trustedLoyalty = computed(() => this.store.trustedBarberLoyalty());
  trustedHasStore = computed(() => this.store.shopHasActiveStore(this.trustedBarber()?.shopId));
  trustedLabel = computed(() => {
    const shop = this.trustedBarber() ? this.store.getShopForBarber(this.trustedBarber()!.id) : null;
    return getVerticalCopy(shop?.businessType).trustedLabel;
  });
  activeStoreOrders = computed<StoreOrderItem[]>(() => this.store.clientActiveStoreOrders());
  expandedPaymentOrderId = signal<string | null>(null);
  orderRefDraft = signal<Record<string, string>>({});
  uploadingReceiptOrderId = signal<string | null>(null);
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
    const live = this.geo.currentPosition();
    const ref: GeoPoint | null = live
      ? { latitude: live.latitude, longitude: live.longitude }
      : null;
    const completedBarberIds = new Set(
      this.store.clientCompletedHistory().map((apt) => apt.barberId)
    );

    return filterNearbyCompletedBarbers({
      barbers: this.store.barbers(),
      completedBarberIds,
      origin: ref,
      getDistanceMeters: (id, origin) => this.store.getDistanceToBarberMeters(id, origin),
    }).map(({ barber, distanceMeters }) => {
      const activeServices = barber.services.filter((s) => s.active && !s.deletedAt);
      const pricedServices = activeServices.filter((s) => s.priceDop > 0);
      const minPriceDop =
        pricedServices.length > 0
          ? Math.min(...pricedServices.map((s) => s.priceDop))
          : null;
      return {
        barber,
        distanceLabel: formatDistance(distanceMeters),
        minPriceDop,
        activeServiceCount: activeServices.length,
      };
    });
  });

  turnReadyMinutes = computed(() => {
    const appt = this.activeAppointment();
    if (!appt) return 0;
    return estimateTurnReadyMinutes(appt, this.store.appointments());
  });

  routeEstimate = computed(() => {
    const appt = this.activeAppointment();
    const shop = appt ? this.store.getShopForBarber(appt.barberId) : null;
    const origin = this.geo.simulatedGeofencePoint() ?? this.geo.currentPosition();
    if (!origin || !shop) return null;
    const destination = { latitude: shop.latitude, longitude: shop.longitude };
    return this.routeSync.estimateFor(origin, destination) ??
      estimateFallbackRoute(origin, destination, this.routeSync.travelMode());
  });
  routeMinutes = computed(() => this.routeEstimate()?.durationMinutes ?? null);
  leaveInMinutes = computed(() => Math.max(0, this.turnReadyMinutes() - (this.routeMinutes() ?? 0)));

  ngOnInit(): void {
    this.route.queryParamMap.subscribe((params) => {
      const bookBarberId = params.get('bookBarberId');
      const setTrusted = params.get('trusted') === '1';
      const checkIn = params.get('checkin') === '1';
      if (bookBarberId) {
        if (setTrusted) {
          this.store.setTrustedBarber(bookBarberId);
        }
        this.isWalkInCheckIn.set(checkIn);
        this.openBookingModal(bookBarberId);
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { bookBarberId: null, trusted: null, checkin: null, from: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }
    });

    if (!this.geo.currentPosition() && this.store.clientCompletedHistory().length > 0) {
      void this.geo.getCurrentLocation();
    }

    const autoOpen = this.store.consumeAutoOpenTrustedCatalog();
    if (autoOpen && !this.activeAppointment() && this.trustedBarber()) {
      this.openBookingModal(this.trustedBarber()!.id);
    }
  }

  ionViewWillEnter(): void {
    void this.store.refreshStoreOrders();
    void this.store.refreshNotifications();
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
    if (!targetBarber) {
      void this.toast('No hay barberos disponibles en este momento.');
      this.goToExplore({ locate: true });
      return;
    }
    this.bookingBarberId.set(targetBarber.id);
    this.isBookModalOpen.set(true);
  }

  closeBookingModal(): void {
    this.isBookModalOpen.set(false);
    this.isWalkInCheckIn.set(false);
  }

  goToExplore(opts?: { locate?: boolean; view?: 'list' | 'map'; tab?: 'shops' | 'barbers' }): void {
    this.isBookModalOpen.set(false);
    const queryParams: Record<string, string> = {};
    if (opts?.locate) queryParams['locate'] = '1';
    if (opts?.view) queryParams['view'] = opts.view;
    if (opts?.tab) queryParams['tab'] = opts.tab;
    void this.router.navigate(['/client/explore'], { queryParams });
  }

  clientPersonalPrice(barberId: string, serviceId: string): number | null {
    return this.store.getClientCutPrice(barberId, serviceId);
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

  async cancelActiveTurn(): Promise<void> {
    const appt = this.activeAppointment();
    if (!appt) return;
    const alert = await this.alertCtrl.create({
      header: '¿Cancelar tu turno?',
      message: `Se liberará tu espacio con ${appt.barberName} (${appt.dateLabel} ${appt.timeLabel}).`,
      buttons: [
        { text: 'Mantener turno', role: 'cancel' },
        {
          text: 'Sí, cancelar',
          role: 'destructive',
          handler: () => {
            this.store.cancelAppointment(appt.id);
            void this.toast('Turno cancelado');
          },
        },
      ],
    });
    await alert.present();
  }

  async repeatLastCut(): Promise<void> {
    const last = this.lastCompleted();
    if (!last) {
      this.goToExplore({ locate: true });
      return;
    }
    const barber = this.store.getBarberById(last.barberId);
    const service = barber?.services.find((s) => s.id === last.serviceId && s.active && !s.deletedAt);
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
      this.goToExplore({ locate: true });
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

  queueBadgeText(): string {
    const appt = this.activeAppointment();
    if (!appt) return '';
    if (appt.status === 'in_service') return 'EN SILLA';
    if (appt.status === 'called') return '¡TE LLAMARON!';
    const queue = this.store
      .getQueueForBarber(appt.barberId)
      .filter((item) => item.status !== 'completed' && item.status !== 'cancelled' && item.status !== 'no_show');
    const idx = queue.findIndex((item) => item.id === appt.id);
    return `#${idx >= 0 ? idx + 1 : 1} EN TURNO`;
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  orderStatusLabel(status: StoreOrderItem['status']): string {
    if (status === 'ready') return 'Listo para recoger';
    if (status === 'confirmed') return 'Confirmado';
    if (status === 'completed') return 'Entregado';
    if (status === 'cancelled') return 'Cancelado';
    if (status === 'expired') return 'Vencido';
    return 'Pendiente';
  }

  orderShopAddress(order: StoreOrderItem): string {
    const shop = this.store.getShopById(order.shopId);
    return shop ? `${shop.address} · ${shop.workingHours}` : order.shopName;
  }

  orderExpiryLabel(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('es-DO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  orderBankAccounts(order: StoreOrderItem): BankAccountInfo[] {
    return this.store.getBankAccountsForShop(order.shopId);
  }

  orderCardLink(order: StoreOrderItem): string | undefined {
    return this.store.getShopById(order.shopId)?.cardPaymentLink;
  }

  toggleOrderPayment(order: StoreOrderItem): void {
    const next = this.expandedPaymentOrderId() === order.id ? null : order.id;
    this.expandedPaymentOrderId.set(next);
    if (next) {
      void this.store.loadShopBankAccounts(order.shopId);
    }
  }

  setOrderRefDraft(orderId: string, value: string): void {
    this.orderRefDraft.update((prev) => ({ ...prev, [orderId]: value }));
  }

  async copyBankAccount(accountNumber: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(accountNumber);
      await this.toast('Número de cuenta copiado');
    } catch {
      await this.toast(accountNumber);
    }
  }

  async uploadOrderReceipt(order: StoreOrderItem, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const userId = this.store.currentUser()?.id;
    if (!file || !userId) {
      input.value = '';
      return;
    }
    this.uploadingReceiptOrderId.set(order.id);
    try {
      const path = await this.supabase.uploadClientOrderReceipt(userId, file);
      const ref = (this.orderRefDraft()[order.id] ?? order.paymentReference ?? '').trim() || undefined;
      const res = await this.store.attachStoreOrderPaymentProof({
        orderId: order.id,
        paymentMethod: 'transfer',
        paymentReference: ref,
        paymentReceiptImage: path,
      });
      await this.toast(res.ok ? 'Comprobante enviado para verificación' : (res.error || 'No se pudo enviar el comprobante'));
    } catch {
      await this.toast('No se pudo subir el comprobante');
    } finally {
      this.uploadingReceiptOrderId.set(null);
      input.value = '';
    }
  }

  async saveOrderTransferRef(order: StoreOrderItem): Promise<void> {
    const ref = (this.orderRefDraft()[order.id] ?? '').trim();
    if (!ref) return;
    const res = await this.store.attachStoreOrderPaymentProof({
      orderId: order.id,
      paymentMethod: 'transfer',
      paymentReference: ref,
    });
    await this.toast(res.ok ? 'Referencia guardada' : (res.error || 'No se pudo guardar'));
  }

  async confirmCancelOrder(order: StoreOrderItem): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Cancelar pedido?',
      message: `Se liberará el stock reservado del pedido ${order.orderCode}.`,
      buttons: [
        { text: 'No', role: 'cancel' },
        {
          text: 'Cancelar pedido',
          role: 'destructive',
          handler: () => {
            void this.store
              .transitionStoreOrderStatus({ orderId: order.id, nextStatus: 'cancelled' })
              .then((res) => this.toast(res.ok ? 'Pedido cancelado y stock liberado' : (res.error || 'No se pudo cancelar')));
          },
        },
      ],
    });
    await alert.present();
  }

  openRescheduleModal(appt: AppointmentItem): void {
    this.rescheduleTarget.set(appt);
    const barber = this.store.getBarberById(appt.barberId);
    const shop = barber ? this.store.getShopForBarber(barber.id) : null;
    const days = buildSmartBookingDays({
      workingHours: barber?.workingHours,
      overrides: barber?.scheduleOverrides ?? shop?.scheduleOverrides,
      appointments: this.store.appointments().filter((a) => a.id !== appt.id),
      barberId: appt.barberId,
      daysCount: 7,
      stepMinutes: 30,
    });
    const openDay = days.find((d) => !d.isClosed && d.timeSlots.some((s) => !s.booked && !s.isPast)) ?? days[0];
    this.rescheduleDayId.set(openDay?.id ?? '');
    const firstSlot = openDay?.timeSlots.find((s) => !s.booked && !s.isPast);
    this.rescheduleTimeLabel.set(firstSlot?.timeLabel ?? '');
    this.rescheduleIsoAt.set(firstSlot?.isoAt ?? '');
    this.isRescheduleOpen.set(true);
  }

  pickRescheduleDay(dayId: string): void {
    this.rescheduleDayId.set(dayId);
    const day = this.rescheduleDays().find((d) => d.id === dayId);
    const first = day?.timeSlots.find((s) => !s.booked && !s.isPast);
    this.rescheduleTimeLabel.set(first?.timeLabel ?? '');
    this.rescheduleIsoAt.set(first?.isoAt ?? '');
  }

  pickRescheduleSlot(slot: SmartTimeSlot): void {
    this.rescheduleTimeLabel.set(slot.timeLabel);
    this.rescheduleIsoAt.set(slot.isoAt);
  }

  async confirmReschedule(): Promise<void> {
    const appt = this.rescheduleTarget();
    const day = this.rescheduleActiveDay();
    if (!appt || !day || !this.rescheduleIsoAt() || this.isRescheduling()) return;
    this.isRescheduling.set(true);
    try {
      const res = await this.store.rescheduleAppointment(appt.id, {
        dateLabel: day.label,
        timeLabel: this.rescheduleTimeLabel(),
        scheduledAt: this.rescheduleIsoAt(),
      });
      if (!res.ok) {
        await this.toast(res.error || 'No se pudo reprogramar la cita.');
        return;
      }
      this.isRescheduleOpen.set(false);
      await this.toast(`Cita reprogramada: ${day.label} · ${this.rescheduleTimeLabel()}`);
    } finally {
      this.isRescheduling.set(false);
    }
  }

  setDepositRefDraft(apptId: string, value: string): void {
    this.depositRefDraft.update((prev) => ({ ...prev, [apptId]: value }));
  }

  async uploadDepositReceipt(appt: AppointmentItem, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const userId = this.store.currentUser()?.id;
    if (!file || !userId) {
      input.value = '';
      return;
    }
    this.uploadingDepositId.set(appt.id);
    try {
      const path = await this.supabase.uploadClientOrderReceipt(userId, file);
      const ref = (this.depositRefDraft()[appt.id] || appt.paymentReference || '').trim() || undefined;
      const res = await this.store.submitAppointmentDepositProof(appt.id, { receiptPath: path, paymentReference: ref });
      await this.toast(res.ok ? 'Comprobante de depósito enviado' : (res.error || 'No se pudo enviar'));
    } catch {
      await this.toast('No se pudo subir el comprobante');
    } finally {
      this.uploadingDepositId.set(null);
      input.value = '';
    }
  }

  depositBankAccounts(appt: AppointmentItem): BankAccountInfo[] {
    return appt.shopId ? this.store.getBankAccountsForShop(appt.shopId) : [];
  }

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message, { duration: 2400 });
  }
}
