import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AlertController, IonContent, IonIcon } from '@ionic/angular/standalone';
import { AppointmentItem, BarberProfile } from '../../core/models/barber.model';
import {
  GeoPoint,
  filterNearbyCompletedBarbers,
  formatDistance,
} from '../../core/models/location.model';
import { estimateFallbackRoute, estimateTurnReadyMinutes } from '../../core/models/routing.model';
import { buildSmartBookingDays } from '../../core/models/working-hours.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { GeolocationService } from '../../core/services/geolocation.service';
import { RouteSyncService } from '../../core/services/route-sync.service';
import { ClientBookingModalComponent } from '../../shared/components/client-booking-modal/client-booking-modal.component';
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
  private geo = inject(GeolocationService);
  private routeSync = inject(RouteSyncService);
  store = inject(BarbershopStoreService);

  isBookModalOpen = signal(false);
  bookingBarberId = signal<string | null>(null);
  isWalkInCheckIn = signal(false);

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

  routeMinutes = computed(() => {
    const estimate = this.routeSync.routeEstimate();
    if (estimate) return estimate.durationMinutes;
    const appt = this.activeAppointment();
    if (!appt) return 0;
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

    if (!this.geo.currentPosition() && this.store.clientCompletedHistory().length > 0) {
      void this.geo.getCurrentLocation();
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

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message, { duration: 2400 });
  }
}
