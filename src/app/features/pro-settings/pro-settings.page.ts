import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { Capacitor } from '@capacitor/core';
import { formatDop } from '../../core/models/analytics.model';
import {
  BillingCycle,
  PlanDefinition,
  PlanTier,
  PlanTrack,
  convertUsdToDop,
  formatUsd,
  getAnnualSavingsUsd,
  getPlanDefinition,
  getPlanPriceUsd,
  getPlansByTrack,
} from '../../core/models/plan.model';
import {
  formatPhoneNumber,
  isValidPhoneNumber,
  normalizePhoneForWhatsApp,
  splitPhoneWithCountry,
} from '../../core/models/phone.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { SubscriptionService } from '../../core/services/subscription.service';
import { EmailChangeCardComponent } from '../../shared/components/email-change-card/email-change-card.component';
import { ReportIssueCardComponent } from '../../shared/components/report-issue-modal/report-issue-modal.component';
import { PhoneMaskDirective } from '../../shared/directives/phone-mask.directive';

import { NotificationSettingsComponent } from '../../shared/components/notification-settings.component';

@Component({
  selector: 'app-pro-settings',
  standalone: true,
  imports: [
    NotificationSettingsComponent,
    CommonModule,
    FormsModule,
    RouterLink,
    IonContent,
    IonIcon,
    IonModal,
    EmailChangeCardComponent,
    ReportIssueCardComponent,
    PhoneMaskDirective,
  ],
  templateUrl: './pro-settings.page.html',
  styleUrls: ['./pro-settings.page.scss'],
})
export class ProSettingsPage implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private appToast = inject(AppToastService);
  store = inject(BarbershopStoreService);
  subscription = inject(SubscriptionService);
  isDeleteModalOpen = signal(false);
  deleteConfirmText = '';
  isDeletingAccount = signal(false);

  async leaveTeam(): Promise<void> {
    const staff = this.store.linkedStaffBarber();
    if (!staff) return;
    const res = await this.store.unlinkStaffMember(staff.id);
    if (!res.ok) {
      await this.appToast.show(res.error || 'No se pudo desvincular.');
      return;
    }
    await this.appToast.show('Te desvinculaste del equipo.');
    await this.router.navigateByUrl('/client/home', { replaceUrl: true });
  }

  openDeleteAccountModal(): void {
    this.deleteConfirmText = '';
    this.isDeleteModalOpen.set(true);
  }

  async confirmDeleteAccount(): Promise<void> {
    if (this.deleteConfirmText.trim().toUpperCase() !== 'ELIMINAR' || this.isDeletingAccount()) return;
    this.isDeletingAccount.set(true);
    try {
      const res = await this.store.deleteOwnAccount();
      if (!res.ok) {
        await this.appToast.show(res.error || 'No se pudo eliminar la cuenta.');
        return;
      }
      this.isDeleteModalOpen.set(false);
      await this.appToast.show('Tu cuenta fue eliminada.');
      await this.router.navigateByUrl('/auth', { replaceUrl: true });
    } finally {
      this.isDeletingAccount.set(false);
    }
  }

  readonly isAndroid = Capacitor.getPlatform() === 'android';

  planTrack = signal<PlanTrack>('barber');
  billingCycle = signal<BillingCycle>('monthly');

  // Checkout modal state
  isCheckoutOpen = signal(false);
  checkoutTab = signal<'transfer' | 'card'>('transfer');
  checkoutPlanTier = signal<PlanTier>('barber_pro');
  checkoutBankName = '';
  checkoutRef = '';
  checkoutNote = '';
  checkoutReceiptFile: File | null = null;
  checkoutReceiptPreview = signal<string | null>(null);
  isSubmittingPayment = signal(false);

  name = '';
  phone = '';
  specialty = '';

  currentPlan = computed(() => this.store.currentPlanDefinition());
  plansForTrack = computed(() => getPlansByTrack(this.planTrack()));
  barber = computed(() => this.store.currentBarberProfile());
  subHealth = computed(() => this.subscription.health());
  checkoutPlan = computed(() => getPlanDefinition(this.checkoutPlanTier()));

  checkoutPriceUsd = computed(() => {
    const discount =
      this.billingCycle() === 'monthly' ? this.subHealth().effectiveMonthlyDiscountPct : 0;
    return getPlanPriceUsd(this.checkoutPlan(), this.billingCycle(), discount);
  });

  checkoutDopRef = computed(() =>
    convertUsdToDop(this.checkoutPriceUsd(), this.subscription.settings().usdToDopRate)
  );

  ngOnInit(): void {
    const user = this.store.currentUser();
    const b = this.barber();
    if (b) {
      this.name = b.name;
      this.specialty = b.specialty;
    } else {
      this.name = user?.name ?? '';
    }
    this.phone = formatPhoneNumber(user?.phone ?? '');
    this.planTrack.set(this.currentPlan().track);

    void this.subscription.loadMySubscription();

    const upgradeTier = this.route.snapshot.queryParamMap.get('upgrade');
    if (upgradeTier) {
      const target = getPlanDefinition(upgradeTier);
      this.planTrack.set(target.track);
      if (target.tier !== 'barber_free') {
        this.openCheckout(target.tier);
      }
    }
  }

  priceUsd(plan: PlanDefinition): number {
    const discount =
      this.billingCycle() === 'monthly' ? this.subHealth().effectiveMonthlyDiscountPct : 0;
    return getPlanPriceUsd(plan, this.billingCycle(), discount);
  }

  regularPriceUsd(plan: PlanDefinition): number {
    return getPlanPriceUsd(plan, this.billingCycle(), 0);
  }

  hasPromoOn(plan: PlanDefinition): boolean {
    return (
      plan.priceUsdMonthly > 0 &&
      this.billingCycle() === 'monthly' &&
      this.subHealth().effectiveMonthlyDiscountPct > 0
    );
  }

  annualSavings(plan: PlanDefinition): string {
    return formatUsd(getAnnualSavingsUsd(plan));
  }

  usd(amount: number): string {
    return formatUsd(amount);
  }

  dop(amount: number): string {
    return formatDop(amount);
  }

  dopRefFor(plan: PlanDefinition): string {
    return formatDop(
      convertUsdToDop(this.priceUsd(plan), this.subscription.settings().usdToDopRate)
    );
  }

  statusLabel(): string {
    const s = this.subHealth().status;
    if (s === 'active') return 'Activa';
    if (s === 'trialing') return 'Prueba 30 días';
    if (s === 'grace_period') return 'Período de gracia';
    if (s === 'expired') return 'Vencida';
    return 'Cancelada';
  }

  paymentStatusLabel(status: string): string {
    if (status === 'approved') return 'Aprobado';
    if (status === 'rejected') return 'Rechazado';
    if (status === 'pending_review') return 'En revisión';
    return status;
  }

  openCheckout(tier: PlanTier): void {
    if (tier === 'barber_free') return;
    this.checkoutPlanTier.set(tier);
    this.checkoutTab.set('transfer');
    const firstBank = this.subscription.platformBankAccounts()[0]?.bankName ?? '';
    this.checkoutBankName = this.checkoutBankName || firstBank;
    this.checkoutRef = '';
    this.checkoutNote = '';
    this.checkoutReceiptFile = null;
    this.checkoutReceiptPreview.set(null);
    this.isCheckoutOpen.set(true);
  }

  async copyAccount(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      await this.toast('Número de cuenta copiado');
    } catch {
      await this.toast(value);
    }
  }

  onReceiptSelected(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      void this.toast('La imagen no puede superar 5 MB.');
      return;
    }
    this.checkoutReceiptFile = file;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        this.checkoutReceiptPreview.set(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  whatsappNotifyUrl(phone?: string | null): string {
    const clean = normalizePhoneForWhatsApp(phone);
    if (!clean) return '';
    const msg = `Hola, envié mi transferencia para activar ${this.checkoutPlan().name} (${this.billingCycle() === 'annual' ? 'Anual' : 'Mensual'}) - ${this.usd(this.checkoutPriceUsd())} (Ref: ${this.checkoutRef || 'pendiente'}).`;
    return `https://wa.me/${clean}?text=${encodeURIComponent(msg)}`;
  }

  async submitTransfer(): Promise<void> {
    if (this.isSubmittingPayment()) return;
    this.isSubmittingPayment.set(true);
    try {
      const res = await this.subscription.submitBankTransfer({
        requestedPlanTier: this.checkoutPlanTier(),
        billingCycle: this.billingCycle(),
        bankName: this.checkoutBankName,
        referenceCode: this.checkoutRef,
        payerNote: this.checkoutNote,
        receiptFile: this.checkoutReceiptFile,
      });
      if (!res.ok) {
        await this.toast(res.error ?? 'No se pudo enviar el comprobante.');
        return;
      }
      this.isCheckoutOpen.set(false);
      await this.toast('Comprobante enviado. Lo revisaremos pronto.');
    } finally {
      this.isSubmittingPayment.set(false);
    }
  }

  renewCurrentPlan(): void {
    this.billingCycle.set(this.subscription.subscription()?.billingCycle ?? 'monthly');
    this.openCheckout(this.currentPlan().tier);
  }

  toggleLoyalty(): void {
    const next = !this.store.isLoyaltyEnabledForOwner();
    this.store.toggleOwnerLoyaltyEnabled(next);
    void this.toast(next ? 'Fidelidad activada (corte gratis cada 9)' : 'Fidelidad desactivada');
  }

  async saveSettings(): Promise<void> {
    const split = splitPhoneWithCountry(this.phone);
    if (!isValidPhoneNumber(split.localNumber, split.dialCode)) {
      await this.toast('El teléfono es obligatorio (10 dígitos).');
      return;
    }
    this.phone = formatPhoneNumber(this.phone);
    this.store.updateClientProfile({ name: this.name, phone: this.phone });
    const b = this.barber();
    if (b) {
      this.store.updateBarberProfile({
        barberId: b.id,
        name: this.name,
        specialty: this.specialty,
      });
    }
    await this.toast('Perfil actualizado');
  }

  async logout(): Promise<void> {
    this.subscription.unsubscribe();
    this.store.logout();
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
  }

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message);
  }
}
