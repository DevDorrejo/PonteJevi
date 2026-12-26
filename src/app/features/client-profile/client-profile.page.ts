import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { Capacitor } from '@capacitor/core';
import { formatDop } from '../../core/models/analytics.model';
import { AppointmentItem, BarberProfile, StoreOrderItem } from '../../core/models/barber.model';
import { GeoPoint, formatDistance } from '../../core/models/location.model';
import { formatPhoneNumber, isValidPhoneNumber, splitPhoneWithCountry } from '../../core/models/phone.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { GeolocationService } from '../../core/services/geolocation.service';
import { EmailChangeCardComponent } from '../../shared/components/email-change-card/email-change-card.component';
import { ReportIssueCardComponent } from '../../shared/components/report-issue-modal/report-issue-modal.component';
import { PhoneMaskDirective } from '../../shared/directives/phone-mask.directive';

const DEFAULT_HOME_REF: GeoPoint = { latitude: 18.4721, longitude: -69.9396 };

import { NotificationSettingsComponent } from '../../shared/components/notification-settings.component';

@Component({
  selector: 'app-client-profile',
  standalone: true,
  imports: [
    NotificationSettingsComponent,
    CommonModule,
    FormsModule,
    IonContent,
    IonIcon,
    IonModal,
    EmailChangeCardComponent,
    ReportIssueCardComponent,
    PhoneMaskDirective,
  ],
  templateUrl: './client-profile.page.html',
  styleUrls: ['./client-profile.page.scss'],
})
export class ClientProfilePage implements OnInit {
  private router = inject(Router);
  private appToast = inject(AppToastService);
  private alertCtrl = inject(AlertController);
  private geo = inject(GeolocationService);
  store = inject(BarbershopStoreService);
  readonly isAndroid = Capacitor.getPlatform() === 'android';

  name = '';
  phone = '';
  preferredCutNote = '';
  trustedBarberId: string | null = null;
  openTrustedCatalogFirst = true;

  trustedBarber = computed(() => this.store.getBarberById(this.trustedBarberId));
  cutHistory = computed<AppointmentItem[]>(() => this.store.clientCompletedHistory().slice(0, 6));
  storeOrderHistory = computed<StoreOrderItem[]>(() => this.store.clientStoreOrderHistory().slice(0, 6));
  loyaltyWallet = computed(() => this.store.clientLoyaltyWallet());
  favoriteBarbers = computed(() =>
    this.store.clientFavorites()
      .map((f) => ({ fav: f, barber: this.store.getBarberById(f.barberId) }))
      .filter((entry): entry is { fav: typeof entry.fav; barber: BarberProfile } => Boolean(entry.barber))
  );
  receiptAppt = signal<AppointmentItem | null>(null);
  receiptOrder = signal<StoreOrderItem | null>(null);
  staffInviteCode = '';
  isJoiningTeam = signal(false);
  isDeleteModalOpen = signal(false);
  deleteConfirmText = '';
  isDeletingAccount = signal(false);

  hasRealLocation = computed(() => Boolean(this.geo.currentPosition()));

  referencePoint = computed<GeoPoint>(() => this.geo.currentPosition() ?? DEFAULT_HOME_REF);

  sortedBarbers = computed<Array<{ barber: BarberProfile; distanceMeters: number | null }>>(() => {
    const ref = this.referencePoint();
    return this.store
      .barbers()
      .map((barber) => ({
        barber,
        distanceMeters: this.store.getDistanceToBarberMeters(barber.id, ref),
      }))
      .sort((a, b) => (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999));
  });

  ionViewWillEnter(): void {
    void this.store.refreshCloudAppointments(true);
    void this.store.refreshStoreOrders();
    void this.store.loadClientFavorites();
  }

  setPrimaryFavorite(barberId: string): void {
    void this.store.toggleFavoriteBarber(barberId, true);
    this.trustedBarberId = barberId;
  }

  removeFavorite(barberId: string): void {
    void this.store.toggleFavoriteBarber(barberId, false);
  }

  openVisitReceipt(item: AppointmentItem): void {
    this.receiptOrder.set(null);
    this.receiptAppt.set(item);
  }

  openOrderReceiptDetail(ord: StoreOrderItem): void {
    this.receiptAppt.set(null);
    this.receiptOrder.set(ord);
  }

  closeReceiptModal(): void {
    this.receiptAppt.set(null);
    this.receiptOrder.set(null);
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  orderStatusLabel(status: StoreOrderItem['status']): string {
    if (status === 'completed') return 'Entregado';
    if (status === 'cancelled') return 'Cancelado';
    if (status === 'expired') return 'Vencido';
    return 'Activo';
  }

  ngOnInit(): void {
    const user = this.store.currentUser();
    if (user) {
      this.name = user.name;
      this.phone = formatPhoneNumber(user.phone ?? '');
      this.preferredCutNote = user.preferredCutNote ?? '';
      this.trustedBarberId = user.trustedBarberId ?? null;
      this.openTrustedCatalogFirst = user.openTrustedCatalogFirst ?? true;
    }
  }

  distanceSuffix(meters: number | null): string {
    if (!this.hasRealLocation() || meters === null) return '';
    return ` · ${formatDistance(meters)}`;
  }

  toggleOpenFirst(): void {
    this.openTrustedCatalogFirst = !this.openTrustedCatalogFirst;
    this.store.setOpenTrustedCatalogFirst(this.openTrustedCatalogFirst);
  }

  async saveProfile(): Promise<void> {
    const split = splitPhoneWithCountry(this.phone);
    if (!isValidPhoneNumber(split.localNumber, split.dialCode)) {
      await this.appToast.show('El teléfono es obligatorio (10 dígitos).');
      return;
    }
    this.phone = formatPhoneNumber(this.phone);
    this.store.updateClientProfile({
      name: this.name,
      phone: this.phone,
      preferredCutNote: this.preferredCutNote,
      trustedBarberId: this.trustedBarberId,
      openTrustedCatalogFirst: this.openTrustedCatalogFirst,
    });
    await this.appToast.show('Perfil actualizado');
  }

  personalPriceFor(item: AppointmentItem): number | null {
    return this.store.getClientCutPrice(item.barberId, item.serviceId);
  }

  async editPersonalPrice(item: AppointmentItem): Promise<void> {
    const current = this.personalPriceFor(item);
    const alert = await this.alertCtrl.create({
      header: 'Tu precio de referencia',
      message: `Solo visible para ti (${item.serviceName} con ${item.barberName}).`,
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
                  this.store.setClientCutPrice(item.barberId, item.serviceId, null);
                  void this.appToast.show('Precio de referencia eliminado');
                },
              },
            ]
          : []),
        {
          text: 'Guardar',
          handler: (data: { price?: string }) => {
            const parsed = Number(data?.price);
            const clean = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
            this.store.setClientCutPrice(item.barberId, item.serviceId, clean);
            void this.appToast.show(clean ? `Guardado: RD$ ${clean} (solo visible para ti)` : 'Sin precio guardado');
          },
        },
      ],
    });
    await alert.present();
  }

  repeatCutFromHistory(item: AppointmentItem): void {
    void this.router.navigate(['/client/home'], {
      queryParams: { bookBarberId: item.barberId },
    });
  }

  historyDateText(item: AppointmentItem): string {
    if (item.completedAt) {
      const d = new Date(item.completedAt);
      if (Number.isFinite(d.getTime())) {
        return d.toLocaleDateString('es-DO', { day: 'numeric', month: 'short' });
      }
    }
    return item.dateLabel || '';
  }

  async logout(): Promise<void> {
    this.store.logout();
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
  }

  async joinTeamWithCode(): Promise<void> {
    if (!this.staffInviteCode.trim() || this.isJoiningTeam()) return;
    this.isJoiningTeam.set(true);
    try {
      const res = await this.store.acceptStaffInvitation(this.staffInviteCode);
      if (!res.ok) {
        await this.appToast.show(res.error || 'No se pudo vincular el código.');
        return;
      }
      this.staffInviteCode = '';
      await this.appToast.show('¡Te uniste al equipo!');
      await this.router.navigateByUrl('/pro/queue', { replaceUrl: true });
    } finally {
      this.isJoiningTeam.set(false);
    }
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
}
