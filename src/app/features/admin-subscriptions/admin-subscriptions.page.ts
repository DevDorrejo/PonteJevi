import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { AlertController, IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import {
  BillingCycle,
  PLAN_CATALOG,
  PlanTier,
  formatUsd,
  getPlanDefinition,
} from '../../core/models/plan.model';
import {
  AdminSubscriptionRow,
  PlatformBankAccount,
} from '../../core/models/subscription.model';
import { AppToastService } from '../../core/services/app-toast.service';
import {
  AdminPaymentWithProfile,
  SubscriptionService,
} from '../../core/services/subscription.service';

@Component({
  selector: 'app-admin-subscriptions',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon, IonModal],
  templateUrl: './admin-subscriptions.page.html',
  styleUrls: ['./admin-subscriptions.page.scss'],
})
export class AdminSubscriptionsPage implements OnInit {
  private router = inject(Router);
  private appToast = inject(AppToastService);
  private alertCtrl = inject(AlertController);
  subscription = inject(SubscriptionService);

  readonly allPlans = PLAN_CATALOG;
  readonly isNativePlatform = Capacitor.isNativePlatform();

  activeTab = signal<'approvals' | 'subs' | 'promo'>('approvals');
  statusFilter = signal<'all' | 'trialing' | 'active' | 'grace_period' | 'expired'>('all');
  reviewNotes: Record<string, string> = {};
  reviewTarget = signal<{ payment: AdminPaymentWithProfile; decision: 'approved' | 'rejected' } | null>(null);
  isReviewing = signal(false);
  reviewError = signal('');
  reviewNeedsMfa = signal(false);
  grantNeedsMfa = signal(false);
  readonly adminBillingUrl = 'https://admin.pontejevi.app/admin/subscriptions';
  readonly canDismissReview = async (): Promise<boolean> => !this.isReviewing();

  // Receipt viewer modal
  isReceiptOpen = signal(false);
  receiptUrl = signal<string | null>(null);

  // Comp grant modal
  isGrantOpen = signal(false);
  grantTarget = signal<AdminSubscriptionRow | null>(null);
  grantTier: PlanTier = 'shop_pro';
  grantCycle: BillingCycle = 'monthly';
  grantDays = 30;
  grantDiscount = 50;
  grantNote = '';

  // Promo settings form
  promoEnabled = true;
  promoName = 'Oferta Fundadores · 50% permanente';
  promoDiscountPct = 50;
  promoEndsAt = '';
  promoMaxSlots: number | null = null;
  usdToDopRate = 60;

  // Bank account form modal
  isBankModalOpen = signal(false);
  editingBankId: string | null = null;
  bankName = '';
  bankAccountType = 'Ahorro';
  bankCurrency: 'DOP' | 'USD' = 'DOP';
  bankAccountNumber = '';
  bankHolderName = '';
  bankTaxId = '';
  bankWhatsapp = '';
  bankActive = true;

  filteredSubs = computed(() => {
    const filter = this.statusFilter();
    const list = this.subscription.adminSubscriptions();
    if (filter === 'all') return list;
    return list.filter((s) => s.status === filter);
  });

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    await this.subscription.loadAdminDashboard();
    const s = this.subscription.settings();
    this.promoEnabled = s.promoEnabled;
    this.promoName = s.promoName;
    this.promoDiscountPct = s.promoDiscountPct;
    this.promoEndsAt = s.promoEndsAt ? s.promoEndsAt.slice(0, 10) : '';
    this.promoMaxSlots = s.promoMaxSlots;
    this.usdToDopRate = s.usdToDopRate;
  }

  goBack(): void {
    void this.router.navigateByUrl('/pro/settings');
  }

  inspectUser(userId: string): void {
    window.open(`https://admin.pontejevi.app/admin/users/${userId}`, '_blank', 'noopener,noreferrer');
  }

  planName(tier: string): string {
    return getPlanDefinition(tier).name;
  }

  usd(amount: number): string {
    return formatUsd(amount);
  }

  dop(amount: number): string {
    return formatDop(amount);
  }

  async openReceipt(pay: AdminPaymentWithProfile): Promise<void> {
    if (!pay.receiptPath) {
      await this.appToast.show('Este pago no tiene foto adjunta.');
      return;
    }
    const url = await this.subscription.getReceiptSignedUrl(pay.receiptPath);
    if (!url) {
      await this.appToast.show('No se pudo abrir el comprobante.');
      return;
    }
    this.receiptUrl.set(url);
    this.isReceiptOpen.set(true);
  }

  openReview(payment: AdminPaymentWithProfile, decision: 'approved' | 'rejected'): void {
    if (this.reviewTarget() || this.isReviewing()) return;
    this.reviewError.set('');
    this.reviewNeedsMfa.set(false);
    this.reviewTarget.set({ payment, decision });
  }

  async confirmReview(): Promise<void> {
    const target = this.reviewTarget();
    if (!target || this.isReviewing() || this.reviewNeedsMfa()) return;
    const { payment, decision } = target;
    this.isReviewing.set(true);
    this.reviewError.set('');
    try {
      const note = this.reviewNotes[payment.id] ?? '';
      const result = await this.subscription.reviewPayment(payment.id, decision, note);
      if (!result.ok) {
        if (result.error?.includes('mfa_aal2_required')) {
          this.reviewNeedsMfa.set(true);
          this.reviewError.set('Confirma tu identidad con la verificación en dos pasos para continuar.');
        } else {
          this.reviewError.set(result.error ?? 'No se pudo procesar el pago.');
        }
        return;
      }
      delete this.reviewNotes[payment.id];
      this.reviewTarget.set(null);
      void this.appToast.show(decision === 'approved' ? 'Pago aprobado y plan activado' : 'Pago rechazado');
    } catch {
      this.reviewError.set('No se pudo procesar el pago. Actualiza la lista antes de volver a intentarlo.');
    } finally {
      this.isReviewing.set(false);
    }
  }

  openGrantModal(row: AdminSubscriptionRow): void {
    this.grantNeedsMfa.set(false);
    this.grantTarget.set(row);
    this.grantTier = row.planTier;
    this.grantCycle = row.billingCycle;
    this.grantDays = 30;
    this.grantDiscount = row.lockedDiscountPct || 50;
    this.grantNote = '';
    this.isGrantOpen.set(true);
  }

  async submitGrant(): Promise<void> {
    const target = this.grantTarget();
    if (!target) return;
    const res = await this.subscription.grantCompSubscription({
      userId: target.userId,
      planTier: this.grantTier,
      billingCycle: this.grantCycle,
      days: this.grantDays,
      lockedDiscountPct: this.grantDiscount,
      note: this.grantNote,
    });
    if (!res.ok) {
      if (res.error?.includes('mfa_aal2_required')) {
        this.grantNeedsMfa.set(true);
      } else {
        await this.appToast.show(res.error ?? 'No se pudo otorgar cortesía.');
      }
      return;
    }
    this.isGrantOpen.set(false);
    await this.appToast.show('Suscripción actualizada');
  }

  async savePromoSettings(): Promise<void> {
    const res = await this.subscription.updateBillingSettings({
      promoEnabled: this.promoEnabled,
      promoName: this.promoName,
      promoDiscountPct: Math.max(0, Math.min(90, Math.round(this.promoDiscountPct))),
      promoEndsAt: this.promoEndsAt ? `${this.promoEndsAt}T23:59:59Z` : null,
      promoMaxSlots: this.promoMaxSlots && this.promoMaxSlots > 0 ? this.promoMaxSlots : null,
      usdToDopRate: Math.max(1, Number(this.usdToDopRate) || 60),
    });
    if (!res.ok) {
      await this.appToast.show(res.error ?? 'No se pudo guardar.');
      return;
    }
    await this.appToast.show('Campaña y tasa actualizadas');
  }

  openBankModal(bank?: PlatformBankAccount): void {
    this.editingBankId = bank?.id ?? null;
    this.bankName = bank?.bankName ?? '';
    this.bankAccountType = bank?.accountType ?? 'Ahorro';
    this.bankCurrency = bank?.currency ?? 'DOP';
    this.bankAccountNumber = bank?.accountNumber ?? '';
    this.bankHolderName = bank?.holderName ?? '';
    this.bankTaxId = bank?.taxId ?? '';
    this.bankWhatsapp = bank?.whatsappNumber ?? '';
    this.bankActive = bank?.active ?? true;
    this.isBankModalOpen.set(true);
  }

  async saveBank(): Promise<void> {
    if (!this.bankName.trim() || !this.bankAccountNumber.trim() || !this.bankHolderName.trim()) {
      await this.appToast.show('Completa banco, número de cuenta y titular.');
      return;
    }
    const res = await this.subscription.upsertPlatformBankAccount({
      id: this.editingBankId ?? undefined,
      bankName: this.bankName,
      accountType: this.bankAccountType,
      currency: this.bankCurrency,
      accountNumber: this.bankAccountNumber,
      holderName: this.bankHolderName,
      taxId: this.bankTaxId,
      whatsappNumber: this.bankWhatsapp,
      active: this.bankActive,
    });
    if (!res.ok) {
      await this.appToast.show(res.error ?? 'No se pudo guardar la cuenta.');
      return;
    }
    this.isBankModalOpen.set(false);
    await this.appToast.show('Cuenta bancaria guardada');
  }

  async deleteBank(bank: PlatformBankAccount): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Eliminar cuenta?',
      message: `${bank.bankName} · ${bank.accountNumber}`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: async () => {
            await this.subscription.deletePlatformBankAccount(bank.id);
            await this.appToast.show('Cuenta eliminada');
          },
        },
      ],
    });
    await alert.present();
  }
}
