import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import {
  buildWhatsAppRebookingUrl,
  findInactiveClientsForRebooking,
  formatDop,
} from '../../core/models/analytics.model';
import {
  LOYALTY_STAMPS_FOR_REWARD,
  ShopClientItem,
} from '../../core/models/barber.model';
import { formatPhoneNumber } from '../../core/models/phone.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { PhoneMaskDirective } from '../../shared/directives/phone-mask.directive';

@Component({
  selector: 'app-pro-clients',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon, IonModal, PhoneMaskDirective],
  templateUrl: './pro-clients.page.html',
  styleUrls: ['./pro-clients.page.scss'],
})
export class ProClientsPage {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private alertCtrl = inject(AlertController);
  store = inject(BarbershopStoreService);

  search = signal('');
  selectedClientId = signal<string | null>(null);
  isModalOpen = signal(false);
  editingId = signal<string | null>(null);

  formName = '';
  formPhone = '';
  formPreferredCut = '';
  formNotes = '';

  readonly maxStamps = LOYALTY_STAMPS_FOR_REWARD;
  plan = computed(() => this.store.currentPlanDefinition());

  accountCuts = computed<string[]>(() => {
    const names = new Set<string>();
    for (const barber of this.store.currentOwnerBarbers()) {
      for (const srv of barber.services ?? []) {
        const clean = srv.name?.trim();
        if (clean) names.add(clean);
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'es'));
  });

  clients = computed(() => this.store.searchOwnerClients(this.search()));
  inactiveIds = computed(
    () => new Set(findInactiveClientsForRebooking(this.store.ownerClients(), 14).map((c) => c.id))
  );
  selectedClient = computed<ShopClientItem | null>(() => {
    const list = this.clients();
    const id = this.selectedClientId();
    return list.find((c) => c.id === id) ?? list[0] ?? null;
  });

  openNew(): void {
    this.editingId.set(null);
    this.formName = '';
    this.formPhone = '';
    this.formPreferredCut = '';
    this.formNotes = '';
    this.isModalOpen.set(true);
  }

  openEdit(client: ShopClientItem): void {
    this.editingId.set(client.id);
    this.formName = client.name;
    this.formPhone = client.phone ?? '';
    this.formPreferredCut = client.preferredCut ?? '';
    this.formNotes = client.notes ?? '';
    this.isModalOpen.set(true);
  }

  async save(): Promise<void> {
    const res = this.store.addOrUpdateShopClient({
      id: this.editingId() || undefined,
      name: this.formName,
      phone: this.formPhone,
      preferredCut: this.formPreferredCut,
      notes: this.formNotes,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo guardar el cliente');
      return;
    }
    this.isModalOpen.set(false);
    if (res.client) this.selectedClientId.set(res.client.id);
    await this.toast('Cliente guardado en tu base');
  }

  async deleteClient(client: ShopClientItem): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Eliminar cliente?',
      message: `Se eliminará "${client.name}" y sus sellos de fidelidad.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            this.store.deleteShopClient(client.id);
            if (this.selectedClientId() === client.id) this.selectedClientId.set(null);
            void this.toast('Cliente eliminado');
          },
        },
      ],
    });
    await alert.present();
  }

  phoneText(phone?: string): string {
    return phone ? formatPhoneNumber(phone) : 'Sin teléfono';
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  whatsappLink(client: ShopClientItem): string {
    const shop = this.store.currentOwnerShops()[0]?.name ?? 'Ponte Jevi RD';
    return buildWhatsAppRebookingUrl(client.phone, client.name, shop);
  }

  formatLastVisit(iso?: string | null): string {
    if (!iso) return 'Sin visitas aún';
    const diffDays = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));
    if (diffDays === 0) return 'Hoy';
    if (diffDays === 1) return 'Ayer';
    return `Hace ${diffDays} días`;
  }

  goToQueue(client: ShopClientItem): void {
    void this.router.navigate(['/pro/queue'], {
      queryParams: { bookClientId: client.id },
    });
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({ message, duration: 2200, position: 'top', color: 'dark' });
    await t.present();
  }
}
