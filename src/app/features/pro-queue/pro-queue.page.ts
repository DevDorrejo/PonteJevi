import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import {
  AppointmentItem,
  BarberProfile,
  DEFAULT_GEOFENCE_ALERT_METERS,
  LOYALTY_STAMPS_FOR_REWARD,
  PaymentMethod,
  ShopClientItem,
} from '../../core/models/barber.model';
import { formatPhoneNumber } from '../../core/models/phone.model';
import { buildBarberShareUrl, buildQrSvgDataUrl } from '../../core/models/qr.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { ScheduleChatPanelComponent } from '../../shared/components/schedule-chat-panel/schedule-chat-panel.component';
import { PhoneMaskDirective } from '../../shared/directives/phone-mask.directive';

@Component({
  selector: 'app-pro-queue',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon, IonModal, ScheduleChatPanelComponent, PhoneMaskDirective],
  templateUrl: './pro-queue.page.html',
  styleUrls: ['./pro-queue.page.scss'],
})
export class ProQueuePage implements OnInit, OnDestroy {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private toastCtrl = inject(ToastController);
  private alertCtrl = inject(AlertController);
  private tvClockTimer?: ReturnType<typeof setInterval>;
  store = inject(BarbershopStoreService);

  selectedShopId = signal<string>('all');
  selectedBarberId = signal<string>('all');
  selectedAppointmentId = signal<string | null>(null);
  isBookModalOpen = signal(false);
  isTvBoardOpen = signal(false);
  tvClockLabel = signal('');
  isCheckoutOpen = signal(false);
  checkoutAppointment = signal<AppointmentItem | null>(null);
  checkoutPaymentMethod = signal<PaymentMethod>('cash');
  checkoutTipDop = signal(0);
  checkoutApplyReward = signal(false);
  zoomedRefImage = signal<string | null>(null);

  readonly loyaltyThreshold = LOYALTY_STAMPS_FOR_REWARD;
  readonly tipPresets = [0, 100, 200];

  clientSearch = signal('');
  creatingNewClient = signal(false);
  selectedShopClientId = signal<string | null>(null);

  newClientName = '';
  newClientPhone = '';
  bookBarberId = '';
  bookServiceId = '';
  bookProductId = '';
  bookNotes = '';

  plan = computed(() => this.store.currentPlanDefinition());
  isShopOwner = computed(() => this.store.currentRole() === 'shop_owner');
  ownerShops = computed(() => this.store.currentOwnerShops());
  ownerBarbers = computed(() => this.store.currentOwnerBarbers());
  availableProducts = computed(() => this.store.ownerProducts().filter((p) => p.active && p.stockQty > 0));

  matchingClients = computed<ShopClientItem[]>(() =>
    this.store.searchOwnerClients(this.clientSearch())
  );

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

  hasActiveFilters = computed(
    () => this.selectedShopId() !== 'all' || this.selectedBarberId() !== 'all'
  );

  totalQueueWaitMinutes = computed(() =>
    this.filteredQueue().reduce((acc, apt) => {
      const dur = Math.max(5, apt.durationMinutes || 30);
      if (apt.status === 'in_service') {
        const startedMs = apt.startedAt ? Date.parse(apt.startedAt) : NaN;
        if (Number.isFinite(startedMs)) {
          const elapsed = Math.max(0, (Date.now() - startedMs) / 60_000);
          return acc + Math.max(2, Math.round(dur - elapsed));
        }
        return acc + Math.max(5, Math.round(dur * 0.5));
      }
      return acc + dur;
    }, 0)
  );

  ngOnInit(): void {
    this.route.queryParamMap.subscribe((params) => {
      const clientId = params.get('bookClientId');
      if (clientId) {
        this.openBookClientModal(clientId);
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { bookClientId: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }
    });
  }

  clearFilters(): void {
    this.selectedShopId.set('all');
    this.selectedBarberId.set('all');
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  phoneText(phone?: string): string {
    return phone ? formatPhoneNumber(phone) : 'Sin teléfono';
  }

  activeDetail = computed<AppointmentItem | null>(() => {
    const list = this.filteredQueue();
    const id = this.selectedAppointmentId();
    return list.find((a) => a.id === id) ?? list[0] ?? null;
  });

  bookServices = computed(() => {
    const barber = this.store.getBarberById(this.bookBarberId);
    return barber?.services.filter((s) => s.active) ?? [];
  });

  tvChairs = computed(() => {
    const shopId = this.selectedShopId();
    const barbers = this.ownerBarbers().filter((b) =>
      shopId === 'all' ? true : b.shopId === shopId
    );
    const active = this.filteredQueue();
    return barbers.map((barber) => {
      const current =
        active.find((a) => a.barberId === barber.id && a.status === 'in_service') ??
        active.find((a) => a.barberId === barber.id && a.status === 'called') ??
        null;
      return { barber, current };
    });
  });

  tvNextQueue = computed(() => {
    return this.filteredQueue()
      .filter((a) => a.status === 'pending' || a.status === 'confirmed')
      .slice(0, 6);
  });

  currentBarber = computed<BarberProfile | null>(() => this.store.currentBarberProfile());

  tvQrDataUrl = computed(() => {
    const barber = this.currentBarber() ?? this.ownerBarbers()[0];
    if (!barber) return '';
    return buildQrSvgDataUrl(buildBarberShareUrl(barber.id, true), { quietZone: 3 });
  });

  checkoutClient = computed<ShopClientItem | null>(() => {
    const appt = this.checkoutAppointment();
    return appt ? this.store.getShopClientForAppointment(appt) : null;
  });

  checkoutEligibleForReward = computed(() => {
    const client = this.checkoutClient();
    return Boolean(client && (client.loyaltyStamps ?? 0) >= LOYALTY_STAMPS_FOR_REWARD);
  });

  checkoutTotalDop = computed(() => {
    const appt = this.checkoutAppointment();
    if (!appt) return 0;
    const cut = this.checkoutApplyReward() ? 0 : Math.max(0, appt.priceDop || 0);
    const prods = Math.max(0, appt.productsTotalDop || 0);
    const tip = Math.max(0, Math.round(this.checkoutTipDop() || 0));
    return cut + prods + tip;
  });

  toggleMyAvailability(): void {
    const b = this.currentBarber();
    if (!b) return;
    this.store.toggleBarberAvailable(b.id);
    const next = !b.isAvailable;
    void this.toast(next ? 'Ahora estás disponible' : 'Estado: En pausa');
  }

  openReferenceZoom(url?: string): void {
    if (url) this.zoomedRefImage.set(url);
  }

  closeReferenceZoom(): void {
    this.zoomedRefImage.set(null);
  }

  openTvBoard(): void {
    this.updateTvClock();
    this.stopTvClock();
    this.tvClockTimer = setInterval(() => this.updateTvClock(), 30_000);
    this.isTvBoardOpen.set(true);
  }

  closeTvBoard(): void {
    this.stopTvClock();
    this.isTvBoardOpen.set(false);
  }

  ngOnDestroy(): void {
    this.stopTvClock();
  }

  private updateTvClock(): void {
    const now = new Date();
    this.tvClockLabel.set(
      now.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit', hour12: true })
    );
  }

  private stopTvClock(): void {
    if (this.tvClockTimer) {
      clearInterval(this.tvClockTimer);
      this.tvClockTimer = undefined;
    }
  }

  openSettings(): void {
    void this.router.navigateByUrl('/pro/settings');
  }

  openBookClientModal(preselectClientId?: string): void {
    const defaultBarber = this.ownerBarbers()[0] as BarberProfile | undefined;
    this.bookBarberId = defaultBarber?.id ?? '';
    this.bookServiceId = defaultBarber?.services.find((s) => s.active)?.id ?? '';
    this.bookProductId = '';
    this.bookNotes = '';
    this.clientSearch.set('');
    this.creatingNewClient.set(false);
    const chosen = preselectClientId
      ? this.store.ownerClients().find((c) => c.id === preselectClientId)
      : this.store.ownerClients()[0];
    this.selectedShopClientId.set(chosen?.id ?? null);
    if (preselectClientId && chosen?.preferredCut) {
      this.bookNotes = chosen.preferredCut;
    }
    this.newClientName = '';
    this.newClientPhone = '';
    this.isBookModalOpen.set(true);
  }

  selectClient(client: ShopClientItem): void {
    this.selectedShopClientId.set(client.id);
    this.creatingNewClient.set(false);
    if (client.preferredCut && !this.bookNotes) {
      this.bookNotes = client.preferredCut;
    }
  }

  onBookBarberChange(): void {
    this.bookServiceId = this.bookServices()[0]?.id ?? '';
  }

  async confirmManualBooking(): Promise<void> {
    if (!this.bookBarberId) return;

    let shopClientId: string | null = null;
    let clientName = '';
    let clientPhone = '';

    if (this.creatingNewClient()) {
      clientName = this.newClientName.trim() || 'Cliente';
      clientPhone = this.newClientPhone.trim();
      const cliRes = this.store.addOrUpdateShopClient({
        name: clientName,
        phone: clientPhone,
        preferredCut: this.bookServices().find((s) => s.id === this.bookServiceId)?.name,
        notes: this.bookNotes,
      });
      if (!cliRes.ok) {
        await this.toast(cliRes.error ?? 'No se pudo registrar el cliente');
        return;
      }
      shopClientId = cliRes.client?.id ?? null;
    } else {
      const picked = this.store.ownerClients().find((c) => c.id === this.selectedShopClientId());
      shopClientId = picked?.id ?? null;
      clientName = picked?.name ?? (this.clientSearch().trim() || 'Cliente');
      clientPhone = picked?.phone ?? '';
    }

    const created = this.store.addManualAppointment({
      barberId: this.bookBarberId,
      shopClientId,
      clientName,
      clientPhone,
      serviceId: this.bookServiceId || undefined,
      notes: this.bookNotes,
      productId: this.bookProductId || undefined,
    });
    if (created) {
      this.selectedAppointmentId.set(created.id);
      this.isBookModalOpen.set(false);
      await this.toast(`${created.clientName} agendado`);
    }
  }

  async attachProduct(appt: AppointmentItem, event: Event): Promise<void> {
    const productId = (event.target as HTMLSelectElement).value;
    if (!productId) return;
    const res = this.store.attachProductToAppointment(appt.id, productId, 1);
    (event.target as HTMLSelectElement).value = '';
    await this.toast(res.ok ? 'Producto agregado al ticket' : (res.error ?? 'Error'));
  }

  async callClient(appt: AppointmentItem): Promise<void> {
    this.store.callClientToChair(appt.id);
    await this.toast(`Llamando a ${appt.clientName} · ${appt.chairCode}`);
  }

  async startService(appt: AppointmentItem): Promise<void> {
    this.store.confirmClientAtChair(appt.id);
    await this.toast(`${appt.clientName} en silla`);
  }

  finishService(appt: AppointmentItem): void {
    this.checkoutAppointment.set(appt);
    this.checkoutPaymentMethod.set('cash');
    this.checkoutTipDop.set(0);
    const client = this.store.getShopClientForAppointment(appt);
    this.checkoutApplyReward.set(Boolean(client && (client.loyaltyStamps ?? 0) >= LOYALTY_STAMPS_FOR_REWARD));
    this.isCheckoutOpen.set(true);
  }

  onCustomTipChange(value: string | number): void {
    const parsed = Number(value);
    this.checkoutTipDop.set(Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0);
  }

  async confirmCheckout(): Promise<void> {
    const appt = this.checkoutAppointment();
    if (!appt) return;
    const total = this.checkoutTotalDop();
    const rewardApplied = this.checkoutEligibleForReward() && this.checkoutApplyReward();
    this.store.completeService(appt.id, {
      applyLoyaltyReward: rewardApplied,
      paymentMethod: this.checkoutPaymentMethod(),
      tipDop: this.checkoutTipDop(),
    });
    this.isCheckoutOpen.set(false);
    this.checkoutAppointment.set(null);
    await this.toast(
      `Cobrado ${this.money(total)} · ${appt.clientName}${rewardApplied ? ' (Corte gratis 9/9)' : ''}`
    );
  }

  async markNoShow(appt: AppointmentItem): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Marcar como no llegó?',
      message: `${appt.clientName} saldrá de la fila activa.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'No llegó',
          role: 'destructive',
          handler: () => {
            this.store.markNoShow(appt.id);
            void this.toast(`${appt.clientName} marcado como no llegó`);
          },
        },
      ],
    });
    await alert.present();
  }

  isNearShop(appt: AppointmentItem): boolean {
    const dist = appt.clientDistanceMeters;
    if (dist === null || dist === undefined || !appt.clientShareEta) return false;
    const shop = this.store.getShopForBarber(appt.barberId);
    const radius = shop?.geofenceRadiusMeters ?? DEFAULT_GEOFENCE_ALERT_METERS;
    return dist <= radius;
  }

  ticketTotal(appt: AppointmentItem): number {
    return (appt.loyaltyRewardApplied ? 0 : appt.priceDop) + (appt.productsTotalDop || 0);
  }

  statusLabel(status: AppointmentItem['status']): string {
    switch (status) {
      case 'in_service': return 'EN SILLA';
      case 'called': return 'LLAMADO';
      case 'pending': return 'PENDIENTE';
      default: return 'EN FILA';
    }
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({ message, duration: 2200, position: 'top', color: 'dark' });
    await t.present();
  }
}
