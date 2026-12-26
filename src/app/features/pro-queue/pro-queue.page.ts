import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ActionSheetController, AlertController, IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { buildWhatsAppTurnReminderUrl, formatDop } from '../../core/models/analytics.model';
import {
  AppointmentItem,
  BankAccountInfo,
  BarberProfile,
  DEFAULT_GEOFENCE_ALERT_METERS,
  LOYALTY_STAMPS_FOR_REWARD,
  PaymentMethod,
  ShopClientItem,
  computeCheckoutBalanceDop,
} from '../../core/models/barber.model';
import {
  COUNTRY_DIAL_OPTIONS,
  DEFAULT_COUNTRY_CODE,
  composeInternationalPhone,
  formatPhoneNumber,
  getCountryOption,
  normalizePhoneForWhatsApp,
} from '../../core/models/phone.model';
import { buildBarberShareUrl, buildQrSvgDataUrl, buildWalkInCheckInUrl } from '../../core/models/qr.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { NativeShareService } from '../../core/services/native-share.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { ScheduleChatPanelComponent } from '../../shared/components/schedule-chat-panel/schedule-chat-panel.component';
import { SubscriptionPaywallGateComponent } from '../../shared/components/subscription-paywall-gate/subscription-paywall-gate.component';
import { PhoneMaskDirective } from '../../shared/directives/phone-mask.directive';
import { SubscriptionService } from '../../core/services/subscription.service';

import { MobilePushService } from '../../core/services/mobile-push.service';

@Component({
  selector: 'app-pro-queue',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon, IonModal, ScheduleChatPanelComponent, SubscriptionPaywallGateComponent, PhoneMaskDirective],
  templateUrl: './pro-queue.page.html',
  styleUrls: ['./pro-queue.page.scss'],
})
export class ProQueuePage implements OnInit, OnDestroy {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private appToast = inject(AppToastService);
  private nativeShare = inject(NativeShareService);
  private alertCtrl = inject(AlertController);
  private actionSheetCtrl = inject(ActionSheetController);
  private supabase = inject(SupabaseService);
  private push = inject(MobilePushService);
  private tvClockTimer?: ReturnType<typeof setInterval>;
  store = inject(BarbershopStoreService);
  subscription = inject(SubscriptionService);

  selectedShopId = signal<string>('all');
  selectedBarberId = signal<string>('all');
  selectedAppointmentId = signal<string | null>(null);
  isBookModalOpen = signal(false);
  isTvBoardOpen = signal(false);
  isQrModalOpen = signal(false);
  tvClockLabel = signal('');
  isCheckoutOpen = signal(false);
  checkoutAppointment = signal<AppointmentItem | null>(null);
  checkoutStep = signal<'summary' | 'cash' | 'transfer' | 'card'>('summary');
  checkoutPaymentMethod = signal<PaymentMethod>('cash');
  checkoutTipDop = signal(0);
  checkoutCutPriceDop = signal(0);
  checkoutApplyReward = signal(false);
  checkoutTransferRef = '';
  checkoutReceiptImage = signal<string | null>(null);
  isUploadingReceipt = signal(false);
  checkoutCardLast4 = '';
  checkoutCardRef = '';
  checkoutCashReceived = signal<number | null>(null);
  readonly cashQuickBills = [500, 1000, 2000];
  zoomedRefImage = signal<string | null>(null);

  readonly loyaltyThreshold = LOYALTY_STAMPS_FOR_REWARD;
  readonly tipPresets = [0, 100, 200];

  clientSearch = signal('');
  clientPickerOpen = signal(false);
  creatingNewClient = signal(false);
  selectedShopClientId = signal<string | null>(null);
  selectedShopClient = computed(() =>
    this.store.ownerClients().find((client) => client.id === this.selectedShopClientId())
  );

  readonly countries = COUNTRY_DIAL_OPTIONS;
  newClientName = '';
  newClientCountryCode = DEFAULT_COUNTRY_CODE;
  newClientPhone = '';
  bookBarberId = '';
  bookServiceId = '';
  bookProductId = '';
  bookNotes = '';

  get newClientDialCode(): string {
    return getCountryOption(this.newClientCountryCode).dialCode;
  }

  get newClientPhonePlaceholder(): string {
    return getCountryOption(this.newClientCountryCode).placeholder;
  }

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

  constructor() {
    effect(() => {
      this.stopTvClock();
      if (this.isTvBoardOpen() && this.push.foreground()) {
        this.updateTvClock();
        this.tvClockTimer = setInterval(() => this.updateTvClock(), 30_000);
      }
    });
  }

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
    return barber?.services.filter((s) => s.active && !s.deletedAt) ?? [];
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

  todaySummary = computed(() => this.store.ownerTodaySummary());

  shareBarber = computed(() => this.currentBarber() ?? this.ownerBarbers()[0] ?? null);

  shareUrl = computed(() => {
    const b = this.shareBarber();
    return b ? buildBarberShareUrl(b.id, true) : '';
  });

  qrSvgDataUrl = computed(() => {
    const url = this.shareUrl();
    return url ? buildQrSvgDataUrl(url, { quietZone: 4 }) : '';
  });

  tvQrDataUrl = computed(() => {
    const barber = this.shareBarber();
    if (!barber) return '';
    return buildQrSvgDataUrl(buildWalkInCheckInUrl(barber.id), { quietZone: 3 });
  });

  whatsappReminderUrl(appt: AppointmentItem): string {
    return buildWhatsAppTurnReminderUrl(
      appt.clientPhone,
      appt.clientName,
      appt.shopName,
      this.totalQueueWaitMinutes()
    );
  }

  async copyShareLink(): Promise<void> {
    const url = this.shareUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      await this.toast('Enlace copiado');
    } catch {
      await this.toast(url);
    }
  }

  async shareQrLink(): Promise<void> {
    const url = this.shareUrl();
    if (!url) return;
    const title = this.shareBarber()?.name || 'Ponte Jevi';
    const result = await this.nativeShare.share({
      title: `Reserva con ${title}`,
      text: `Agenda tu turno en Ponte Jevi con ${title}`,
      url,
    });
    if (result === 'copied') {
      await this.toast('Enlace copiado');
    }
  }

  checkoutClient = computed<ShopClientItem | null>(() => {
    const appt = this.checkoutAppointment();
    return appt ? this.store.getShopClientForAppointment(appt) : null;
  });

  checkoutEligibleForReward = computed(() => {
    const appt = this.checkoutAppointment();
    const client = this.checkoutClient();
    if (!appt || !this.store.isLoyaltyEnabledForShop(appt.shopId)) return false;
    return Boolean(client && (client.loyaltyStamps ?? 0) >= LOYALTY_STAMPS_FOR_REWARD);
  });

  checkoutTotalDop = computed(() => {
    const appt = this.checkoutAppointment();
    if (!appt) return 0;
    return computeCheckoutBalanceDop({
      cutPriceDop: this.checkoutCutPriceDop() || 0,
      productsTotalDop: appt.productsTotalDop || 0,
      tipDop: this.checkoutTipDop() || 0,
      depositPaidDop: appt.depositPaidDop || 0,
      loyaltyRewardApplied: this.checkoutApplyReward(),
    });
  });

  async viewDepositReceipt(appt: AppointmentItem): Promise<void> {
    if (!appt.depositReceiptImage) return;
    const url = await this.supabase.getSignedPaymentReceiptUrl(appt.depositReceiptImage);
    if (!url) {
      await this.toast('No se pudo cargar el comprobante de depósito.');
      return;
    }
    this.openReferenceZoom(url);
  }

  async verifyDeposit(appt: AppointmentItem, verified = true): Promise<void> {
    const res = await this.store.verifyAppointmentDeposit(
      appt.id,
      verified,
      appt.depositReceiptImage ?? null,
      appt.depositReceiptVersion ?? null
    );
    await this.toast(
      res.ok
        ? (verified ? 'Depósito verificado y cita confirmada' : 'Verificación de depósito removida')
        : (res.error || 'No se pudo actualizar el depósito')
    );
  }

  effectiveCutPrice(appt: AppointmentItem): number {
    if (appt.priceDop > 0) return appt.priceDop;
    const cli = this.store.getShopClientForAppointment(appt);
    return cli?.customPriceDop && cli.customPriceDop > 0 ? cli.customPriceDop : 0;
  }

  onCheckoutCutPriceChange(value: string | number): void {
    const parsed = Number(value);
    this.checkoutCutPriceDop.set(Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0);
  }

  checkoutShopBankAccounts = computed<BankAccountInfo[]>(() => {
    const appt = this.checkoutAppointment();
    const shop = appt?.shopId
      ? this.store.getShopById(appt.shopId)
      : (this.store.currentOwnerShops()[0] ?? null);
    return shop?.bankAccounts ?? [];
  });

  checkoutShopCardPaymentLink = computed<string | null>(() => {
    const appt = this.checkoutAppointment();
    const shop = appt?.shopId
      ? this.store.getShopById(appt.shopId)
      : (this.store.currentOwnerShops()[0] ?? null);
    return shop?.cardPaymentLink ?? null;
  });

  checkoutCashChangeDop = computed<number | null>(() => {
    const rec = this.checkoutCashReceived();
    if (rec === null || rec === undefined || !Number.isFinite(Number(rec))) return null;
    return Math.round(Number(rec)) - this.checkoutTotalDop();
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
    this.isTvBoardOpen.set(true);
  }

  closeTvBoard(): void {
    this.stopTvClock();
    this.isTvBoardOpen.set(false);
  }

  ionViewWillLeave(): void {
    this.closeTvBoard();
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
    void this.store.loadCloudSection('clients');
    if (this.plan().hasStore) void this.store.loadCloudSection('products');
    const defaultBarber = this.ownerBarbers()[0] as BarberProfile | undefined;
    this.bookBarberId = defaultBarber?.id ?? '';
    this.bookServiceId = defaultBarber?.services.find((s) => s.active)?.id ?? '';
    this.bookProductId = '';
    this.bookNotes = '';
    this.clientSearch.set('');
    this.clientPickerOpen.set(false);
    this.creatingNewClient.set(false);
    const chosen = preselectClientId
      ? this.store.ownerClients().find((c) => c.id === preselectClientId)
      : this.store.ownerClients()[0];
    this.selectedShopClientId.set(chosen?.id ?? null);
    if (preselectClientId && chosen?.preferredCut) {
      this.bookNotes = chosen.preferredCut;
    }
    this.newClientName = '';
    this.newClientCountryCode = DEFAULT_COUNTRY_CODE;
    this.newClientPhone = '';
    this.isBookModalOpen.set(true);
  }

  selectClient(client: ShopClientItem): void {
    this.selectedShopClientId.set(client.id);
    this.clientPickerOpen.set(false);
    this.creatingNewClient.set(false);
    if (client.preferredCut && !this.bookNotes) {
      this.bookNotes = client.preferredCut;
    }
  }

  onClientSearchFocusOut(event: FocusEvent): void {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) {
      this.clientPickerOpen.set(false);
    }
  }

  closeClientSearch(event: Event): void {
    if (!this.clientPickerOpen()) return;
    event.stopPropagation();
    (event.currentTarget as HTMLElement).querySelector('input')?.focus({ preventScroll: true });
    this.clientPickerOpen.set(false);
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
      clientPhone = this.newClientPhone.trim()
        ? composeInternationalPhone(this.newClientDialCode, this.newClientPhone)
        : '';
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
    await this.toast(res.ok ? 'Producto agregado a la cuenta' : (res.error ?? 'Error'));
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
    this.checkoutStep.set('summary');
    this.checkoutPaymentMethod.set('cash');
    this.checkoutTipDop.set(0);
    this.checkoutCutPriceDop.set(this.effectiveCutPrice(appt));
    this.checkoutTransferRef = '';
    this.checkoutReceiptImage.set(null);
    this.checkoutCardLast4 = '';
    this.checkoutCardRef = '';
    this.checkoutCashReceived.set(null);
    const client = this.store.getShopClientForAppointment(appt);
    const enabled = this.store.isLoyaltyEnabledForShop(appt.shopId);
    this.checkoutApplyReward.set(
      Boolean(enabled && client && (client.loyaltyStamps ?? 0) >= LOYALTY_STAMPS_FOR_REWARD)
    );
    this.isCheckoutOpen.set(true);
  }

  openPaymentMethodScreen(method: PaymentMethod): void {
    this.checkoutPaymentMethod.set(method);
    this.checkoutStep.set(method);
    if (method === 'cash' && this.checkoutCashReceived() === null) {
      this.checkoutCashReceived.set(this.checkoutTotalDop());
    }
  }

  backToCheckoutSummary(): void {
    this.checkoutStep.set('summary');
  }

  selectCashBill(amount: number): void {
    this.checkoutCashReceived.set(amount);
  }

  async copyBankDetails(acc: BankAccountInfo): Promise<void> {
    const total = this.checkoutTotalDop();
    const text =
      `${acc.bankName} (${acc.accountType})\n` +
      `Cuenta: ${acc.accountNumber}\n` +
      `Titular: ${acc.holderName}\n` +
      `Monto: ${this.money(total)}`;
    try {
      await navigator.clipboard.writeText(text);
      await this.toast('Datos bancarios copiados');
    } catch {
      await this.toast(acc.accountNumber);
    }
  }

  whatsappBankDetailsUrl(acc: BankAccountInfo): string {
    const appt = this.checkoutAppointment();
    const total = this.money(this.checkoutTotalDop());
    const msg =
      `Hola ${appt?.clientName ?? ''}, aquí los datos para transferir ${total}:\n` +
      `Banco: ${acc.bankName} (${acc.accountType})\n` +
      `Cuenta: ${acc.accountNumber}\n` +
      `Titular: ${acc.holderName}`;
    const phone = normalizePhoneForWhatsApp(appt?.clientPhone);
    const encoded = encodeURIComponent(msg);
    return phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  }

  async copyCardPaymentLink(link: string): Promise<void> {
    const total = this.money(this.checkoutTotalDop());
    const text = `Link de pago con tarjeta / AZUL (${total}):\n${link}`;
    try {
      await navigator.clipboard.writeText(text);
      await this.toast('Link de pago AZUL copiado');
    } catch {
      await this.toast(link);
    }
  }

  whatsappCardPaymentUrl(link: string): string {
    const appt = this.checkoutAppointment();
    const total = this.money(this.checkoutTotalDop());
    const msg =
      `Hola ${appt?.clientName ?? ''}, aquí tienes el link de pago AZUL / tarjeta por ${total}:\n` +
      `${link}`;
    const phone = normalizePhoneForWhatsApp(appt?.clientPhone);
    const encoded = encodeURIComponent(msg);
    return phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  }

  async onReceiptPhotoSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.isUploadingReceipt.set(true);
    try {
      const ownerId = this.store.currentUser()?.id || 'shop';
      const url = await this.supabase.uploadReferenceImage(ownerId, file);
      this.checkoutReceiptImage.set(url);
    } catch {
      await this.toast('No se pudo cargar el comprobante.');
    } finally {
      this.isUploadingReceipt.set(false);
      input.value = '';
    }
  }

  onCustomTipChange(value: string | number): void {
    const parsed = Number(value);
    this.checkoutTipDop.set(Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0);
  }

  async confirmCheckout(): Promise<void> {
    const appt = this.checkoutAppointment();
    if (!appt) return;
    const total = this.checkoutTotalDop();
    const method = this.checkoutPaymentMethod();
    const rewardApplied = this.checkoutEligibleForReward() && this.checkoutApplyReward();

    if (method === 'cash') {
      const rec = this.checkoutCashReceived();
      if (rec !== null && Number(rec) < total) {
        await this.toast(`Faltan ${this.money(total - Number(rec))} para completar el cobro.`);
        return;
      }
    }

    const changeDop = this.checkoutCashChangeDop();
    this.store.completeService(appt.id, {
      applyLoyaltyReward: rewardApplied,
      paymentMethod: method,
      paymentReference:
        method === 'transfer'
          ? this.checkoutTransferRef
          : method === 'card'
            ? this.checkoutCardRef
            : undefined,
      paymentCardLast4: method === 'card' ? this.checkoutCardLast4 : undefined,
      cashReceivedDop: method === 'cash' && this.checkoutCashReceived() !== null ? Number(this.checkoutCashReceived()) : undefined,
      cashChangeDop: method === 'cash' && changeDop !== null ? Math.max(0, changeDop) : undefined,
      paymentReceiptImage: method === 'transfer' ? (this.checkoutReceiptImage() ?? undefined) : undefined,
      tipDop: this.checkoutTipDop(),
      cutPriceDop: rewardApplied ? undefined : this.checkoutCutPriceDop(),
    });
    const methodName = method === 'transfer' ? 'Transferencia' : method === 'card' ? 'Tarjeta' : 'Efectivo';
    this.isCheckoutOpen.set(false);
    this.checkoutAppointment.set(null);
    this.checkoutStep.set('summary');
    await this.toast(
      `Cobrado ${this.money(total)} (${methodName}) · ${appt.clientName}${rewardApplied ? ' (Corte gratis 9/9)' : ''}`
    );
  }

  ionViewWillEnter(): void {
    void this.store.refreshNotifications();
  }

  async openAppointmentActions(appt: AppointmentItem, event: Event): Promise<void> {
    event.stopPropagation();
    const sheet = await this.actionSheetCtrl.create({
      header: appt.clientName,
      cssClass: 'pj-queue-actions',
      buttons: [
        { text: 'No llegó', role: 'destructive' },
        { text: 'Cancelar', role: 'cancel' },
      ],
    });
    await sheet.present();
    const result = await sheet.onDidDismiss();
    if (result.role === 'destructive') await this.markNoShow(appt);
  }

  private async markNoShow(appt: AppointmentItem): Promise<void> {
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
    await this.appToast.show(message);
  }
}
