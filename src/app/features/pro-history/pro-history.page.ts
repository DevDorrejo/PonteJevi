import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import {
  HistoryPeriod,
  buildWhatsAppRebookingUrl,
  computeBusinessStats,
  exportHistoryToCsv,
  filterAppointmentsByPeriod,
  filterExpensesByPeriod,
  findInactiveClientsForRebooking,
  formatDop,
} from '../../core/models/analytics.model';
import { ShopExpenseItem } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';

@Component({
  selector: 'app-pro-history',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon, IonModal],
  templateUrl: './pro-history.page.html',
  styleUrls: ['./pro-history.page.scss'],
})
export class ProHistoryPage {
  private toastCtrl = inject(ToastController);
  private alertCtrl = inject(AlertController);
  store = inject(BarbershopStoreService);

  period = signal<HistoryPeriod>('30d');
  statusFilter = signal<'all' | 'completed' | 'active' | 'missed'>('all');
  search = signal('');
  isExpenseModalOpen = signal(false);

  expCategory = 'Insumos';
  expDesc = '';
  expAmount = 500;

  plan = computed(() => this.store.currentPlanDefinition());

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

  stats = computed(() =>
    computeBusinessStats(
      this.filteredAppointments(),
      this.store.currentOwnerBarbers(),
      this.plan().hasExpenses ? this.filteredExpenses() : []
    )
  );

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

  openExpenseModal(): void {
    this.expCategory = 'Insumos';
    this.expDesc = '';
    this.expAmount = 500;
    this.isExpenseModalOpen.set(true);
  }

  async saveExpense(): Promise<void> {
    const res = this.store.addShopExpense({
      category: this.expCategory,
      description: this.expDesc,
      amountDop: this.expAmount,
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

  money(amount: number): string {
    return formatDop(amount);
  }

  async downloadCsv(): Promise<void> {
    const csv = exportHistoryToCsv(this.filteredAppointments());
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ponte-jevi-historial-${this.period()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    await this.toast('CSV exportado');
  }

  whatsappRebook(phone: string | undefined, clientName: string): string {
    const shop = this.store.currentOwnerShops()[0]?.name ?? 'Ponte Jevi RD';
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
    const t = await this.toastCtrl.create({ message, duration: 2200, position: 'top', color: 'dark' });
    await t.present();
  }
}
