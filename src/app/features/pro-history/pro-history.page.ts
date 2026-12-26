import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import {
  HistoryPeriod,
  buildHistoryCsvPreview,
  buildWhatsAppRebookingUrl,
  computeBusinessStats,
  computeDailyCashSummary,
  computeSavingsAndInvestable,
  filterAppointmentsByPeriod,
  filterExpensesByPeriod,
  filterStoreOrdersByPeriod,
  findInactiveClientsForRebooking,
  formatDop,
  summarizeExpensesByCategory,
} from '../../core/models/analytics.model';
import { ShopExpenseItem } from '../../core/models/barber.model';
import { toLocalDateKey } from '../../core/models/working-hours.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { NativeShareService } from '../../core/services/native-share.service';
import { SubscriptionService } from '../../core/services/subscription.service';
import { SubscriptionPaywallGateComponent } from '../../shared/components/subscription-paywall-gate/subscription-paywall-gate.component';

export const EXPENSE_CATEGORIES = [
  'Insumos',
  'Alquiler',
  'Servicios',
  'Equipos',
  'Marketing',
  'Mantenimiento',
  'Nómina',
  'Otro',
];

@Component({
  selector: 'app-pro-history',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon, IonModal, SubscriptionPaywallGateComponent],
  templateUrl: './pro-history.page.html',
  styleUrls: ['./pro-history.page.scss'],
})
export class ProHistoryPage {
  private appToast = inject(AppToastService);
  private alertCtrl = inject(AlertController);
  private nativeShare = inject(NativeShareService);
  store = inject(BarbershopStoreService);
  subscription = inject(SubscriptionService);

  readonly expenseCategories = EXPENSE_CATEGORIES;
  readonly savingsPresets = [10, 20, 30, 40];

  period = signal<HistoryPeriod>('7d');
  statusFilter = signal<'all' | 'completed' | 'active' | 'missed'>('all');
  search = signal('');
  expenseLedgerCategory = signal<string>('all');

  isExpenseModalOpen = signal(false);
  isExpensesListModalOpen = signal(false);
  isCsvPreviewOpen = signal(false);

  expCategory = 'Insumos';
  expDate = toLocalDateKey(new Date());
  expDesc = '';
  expAmount = 500;

  // Daily reconciliation (QA-15)
  closeDateKey = signal(toLocalDateKey(new Date()));
  countedCashInput = signal<number | null>(null);
  closeNotes = '';

  plan = computed(() => this.store.currentPlanDefinition());

  ionViewWillEnter(): void {
    void this.store.refreshCloudAppointments(true);
    void this.store.loadCloudSection('finance');
    void this.store.refreshStoreOrders();
  }

  constructor() {
    effect(() => {
      if (
        this.plan().historyDaysLimit !== null &&
        (this.period() === '30d' || this.period() === 'month')
      ) {
        this.period.set('7d');
      }
    });
  }

  savingsTargetPct = computed(() => this.store.currentUser()?.monthlySavingsTargetPct ?? 20);

  filteredAppointments = computed(() => {
    const base = filterAppointmentsByPeriod(
      this.store.ownerAllAppointments(),
      this.period(),
      this.plan().historyDaysLimit
    );
    const q = this.search().trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (a) =>
        a.clientName.toLowerCase().includes(q) ||
        a.serviceName.toLowerCase().includes(q) ||
        a.barberName.toLowerCase().includes(q)
    );
  });

  statusCounts = computed(() => {
    const list = this.filteredAppointments();
    let completed = 0;
    let active = 0;
    let missed = 0;
    for (const apt of list) {
      if (apt.status === 'completed') completed += 1;
      else if (apt.status === 'no_show' || apt.status === 'cancelled') missed += 1;
      else active += 1;
    }
    return { all: list.length, completed, active, missed };
  });

  visibleAppointments = computed(() => {
    const f = this.statusFilter();
    const list = this.filteredAppointments();
    if (f === 'all') return list;
    if (f === 'completed') return list.filter((a) => a.status === 'completed');
    if (f === 'missed') return list.filter((a) => a.status === 'no_show' || a.status === 'cancelled');
    return list.filter(
      (a) => a.status !== 'completed' && a.status !== 'no_show' && a.status !== 'cancelled'
    );
  });

  filteredExpenses = computed(() =>
    filterExpensesByPeriod(
      this.store.ownerExpenses(),
      this.period(),
      this.plan().historyDaysLimit
    )
  );

  expenseCategoryBreakdown = computed(() =>
    summarizeExpensesByCategory(this.filteredExpenses())
  );

  visibleLedgerExpenses = computed(() => {
    const cat = this.expenseLedgerCategory();
    const list = this.filteredExpenses();
    return cat === 'all' ? list : list.filter((e) => e.category === cat);
  });

  filteredStoreOrders = computed(() =>
    filterStoreOrdersByPeriod(
      this.store.ownerStoreOrders(),
      this.period(),
      this.plan().historyDaysLimit
    )
  );

  stats = computed(() =>
    computeBusinessStats(
      this.filteredAppointments(),
      this.store.currentOwnerBarbers(),
      this.plan().hasExpenses ? this.filteredExpenses() : [],
      this.filteredStoreOrders()
    )
  );

  savingsInfo = computed(() =>
    computeSavingsAndInvestable(this.stats().netProfitDop, this.savingsTargetPct())
  );

  dailySummary = computed(() =>
    computeDailyCashSummary(
      this.store.ownerAllAppointments(),
      this.store.ownerExpenses(),
      this.closeDateKey(),
      this.store.ownerStoreOrders()
    )
  );

  dailyDifferenceDop = computed<number | null>(() => {
    const counted = this.countedCashInput();
    if (counted === null || counted === undefined || !Number.isFinite(Number(counted))) {
      return null;
    }
    return Math.round(Number(counted)) - this.dailySummary().expectedCashDop;
  });

  recentDailyCloses = computed(() => this.store.ownerDailyCashCloses().slice(0, 5));

  csvPreview = computed(() => buildHistoryCsvPreview(this.filteredAppointments()));

  balanceBars = computed(() => {
    const s = this.stats();
    const comm = s.barberCommissions.length > 1 ? s.totalCommissionsDop : 0;
    const total = Math.max(1, s.totalRevenueDop + s.totalExpensesDop + comm);
    return {
      revenuePct: Math.round((s.totalRevenueDop / total) * 100),
      expensesPct: Math.round((s.totalExpensesDop / total) * 100),
      commissionsPct: Math.round((comm / total) * 100),
      appliedCommissionsDop: comm,
    };
  });

  maxCutCount = computed(() =>
    Math.max(1, ...this.stats().topCuts.map((c) => c.count))
  );

  inactiveClients = computed(() =>
    findInactiveClientsForRebooking(this.store.ownerClients(), 14)
  );

  // QA-13: Menu on pressing "Gasto"
  async openExpenseMenu(): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Gastos del local',
      message: '¿Qué deseas hacer?',
      buttons: [
        {
          text: 'Ver gastos',
          handler: () => {
            this.expenseLedgerCategory.set('all');
            this.isExpensesListModalOpen.set(true);
          },
        },
        {
          text: 'Registrar gasto',
          handler: () => {
            this.openExpenseModal();
          },
        },
        { text: 'Cancelar', role: 'cancel' },
      ],
    });
    await alert.present();
  }

  openExpenseModal(): void {
    this.expCategory = 'Insumos';
    this.expDate = toLocalDateKey(new Date());
    this.expDesc = '';
    this.expAmount = 500;
    this.isExpenseModalOpen.set(true);
  }

  setSavingsTarget(pct: number): void {
    this.store.setMonthlySavingsTargetPct(pct);
    void this.toast(`Meta de ahorro actualizada a ${Math.round(pct)}%`);
  }

  async saveExpense(): Promise<void> {
    const incurredIso = this.expDate
      ? new Date(`${this.expDate}T12:00:00`).toISOString()
      : new Date().toISOString();
    const res = this.store.addShopExpense({
      category: this.expCategory,
      description: this.expDesc,
      amountDop: this.expAmount,
      incurredAt: incurredIso,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo registrar el gasto');
      return;
    }
    this.isExpenseModalOpen.set(false);
    await this.toast('Gasto registrado');
  }

  async deleteExpense(exp: ShopExpenseItem): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Eliminar gasto?',
      message: `Se eliminará "${exp.description}" (${formatDop(exp.amountDop)}).`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            this.store.deleteShopExpense(exp.id);
            void this.toast('Gasto eliminado');
          },
        },
      ],
    });
    await alert.present();
  }

  // QA-15: Daily Cash Close
  async saveDailyClose(): Promise<void> {
    const counted = this.countedCashInput();
    if (counted === null || !Number.isFinite(Number(counted)) || Number(counted) < 0) {
      await this.toast('Ingresa el efectivo físico contado en caja.');
      return;
    }
    const summary = this.dailySummary();
    const res = this.store.recordDailyCashClose({
      dateKey: summary.dateKey,
      systemCashDop: summary.systemCashDop,
      systemTransferDop: summary.systemTransferDop,
      systemCardDop: summary.systemCardDop,
      systemTipsDop: summary.systemTipsDop,
      cashExpensesDop: summary.cashExpensesDop,
      expectedCashDop: summary.expectedCashDop,
      countedCashDop: Number(counted),
      notes: this.closeNotes,
    });
    if (!res.ok || !res.item) {
      await this.toast(res.error ?? 'No se pudo guardar el cuadre');
      return;
    }
    this.closeNotes = '';
    const diffLabel =
      res.item.differenceDop === 0
        ? 'Caja cuadrada ✓'
        : res.item.differenceDop > 0
          ? `Sobrante ${formatDop(res.item.differenceDop)}`
          : `Faltante ${formatDop(res.item.differenceDop)}`;
    await this.toast(`Cuadre guardado · ${diffLabel}`);
  }

  // QA-14: CSV Preview & Download/Share
  openCsvPreview(): void {
    this.isCsvPreviewOpen.set(true);
  }

  async downloadCsv(): Promise<void> {
    const csv = this.csvPreview().csv;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ponte-jevi-historial-${this.period()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    this.isCsvPreviewOpen.set(false);
    await this.toast('Datos exportados');
  }

  async shareCsv(): Promise<void> {
    const preview = this.csvPreview();
    await this.nativeShare.share({
      title: `Ponte Jevi · Historial (${this.period()})`,
      text: preview.csv,
      url: '',
    });
  }

  formatExpenseDate(iso?: string): string {
    if (!iso) return '—';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return iso.slice(0, 10);
    return new Date(ms).toLocaleDateString('es-DO', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  whatsappRebook(phone: string | undefined, clientName: string): string {
    const shop = this.store.currentOwnerShops()[0]?.name ?? 'Ponte Jevi';
    return buildWhatsAppRebookingUrl(phone, clientName, shop);
  }

  statusText(status: string): string {
    switch (status) {
      case 'completed': return 'Completado';
      case 'no_show': return 'No llegó';
      case 'cancelled': return 'Cancelado';
      case 'in_service': return 'En silla';
      case 'called': return 'Llamado';
      default: return 'Confirmado';
    }
  }

  statusBadgeClass(status: string): 'completed' | 'active' | 'missed' {
    if (status === 'completed') return 'completed';
    if (status === 'no_show' || status === 'cancelled') return 'missed';
    return 'active';
  }

  paymentLabel(method?: string): string {
    if (method === 'transfer') return 'Transferencia';
    if (method === 'card') return 'Tarjeta';
    return 'Efectivo';
  }

  daysInactiveLabel(lastVisitAt?: string | null): string {
    if (!lastVisitAt) return 'Sin visita';
    const days = Math.max(0, Math.floor((Date.now() - Date.parse(lastVisitAt)) / 86_400_000));
    return `Hace ${days}d`;
  }

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message);
  }
}
