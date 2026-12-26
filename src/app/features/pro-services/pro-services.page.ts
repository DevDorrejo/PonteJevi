import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import { openExternalNavigationApp } from '../../core/models/osm.model';
import {
  BusinessType,
  DEFAULT_GEOFENCE_ALERT_METERS,
  ScheduleOverride,
  ServiceItem,
  ServicePriceType,
  getPresetImageUrl,
  getServicePresetsForBusiness,
  normalizeBusinessType,
  normalizeServicePriceType,
} from '../../core/models/barber.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { SubscriptionService } from '../../core/services/subscription.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { SubscriptionPaywallGateComponent } from '../../shared/components/subscription-paywall-gate/subscription-paywall-gate.component';
import {
  ShopLocationChange,
  ShopLocationPickerComponent,
} from '../../shared/components/shop-location-picker/shop-location-picker.component';
import { WorkingHoursPickerComponent } from '../../shared/components/working-hours-picker/working-hours-picker.component';

@Component({
  selector: 'app-pro-services',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    IonContent,
    IonIcon,
    IonModal,
    SubscriptionPaywallGateComponent,
    ShopLocationPickerComponent,
    WorkingHoursPickerComponent,
  ],
  templateUrl: './pro-services.page.html',
  styleUrls: ['./pro-services.page.scss'],
})
export class ProServicesPage {
  private router = inject(Router);
  private appToast = inject(AppToastService);
  private alertCtrl = inject(AlertController);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);
  subscription = inject(SubscriptionService);

  verticalCopy = computed(() => this.store.ownerVerticalCopy());
  presets = computed(() => getServicePresetsForBusiness(this.store.ownerBusinessType()));
  isCutModalOpen = signal(false);
  isShopModalOpen = signal(false);
  shopModalTab = signal<'location' | 'hours'>('location');
  showTempIcons = signal(false);
  showCutTrash = signal(false);
  editingServiceId = signal<string | null>(null);
  zoomedShopPhoto = signal<string | null>(null);
  newBankName = 'Banreservas';
  newBankType: 'Ahorro' | 'Corriente' = 'Ahorro';
  newBankNumber = '';
  newBankHolder = '';

  cutName = '';
  cutCategory = 'Corte';
  cutDuration = 35;
  cutPrice: number | null = null;
  cutPriceType: ServicePriceType = 'fixed';
  cutRequiresDeposit = false;
  cutDepositDop = 0;
  cutPresetKey = 'skin-fade';
  cutImageUrl = '';
  portfolioCaption = '';
  portfolioPhotos = computed(() => this.store.getPortfolioForBarber(this.barber()?.id));

  shopName = '';
  shopBusinessType: BusinessType = 'barbershop';
  shopDistrict = '';
  shopAddress = '';
  shopHours = '';
  shopOverrides: ScheduleOverride[] = [];
  shopLat = 18.4721;
  shopLng = -69.9396;
  shopRadius = DEFAULT_GEOFENCE_ALERT_METERS;
  shopCardPaymentLink = '';

  plan = computed(() => this.store.currentPlanDefinition());
  barber = computed(() => this.store.currentBarberProfile());
  shop = computed(() => {
    const b = this.barber();
    return b ? this.store.getShopForBarber(b.id) : null;
  });
  services = computed(() => (this.barber()?.services ?? []).filter((s) => !s.deletedAt));
  trashedServices = computed(() => this.store.trashedOwnerServices());
  activeCount = computed(() => this.services().filter((s) => s.active).length);
  openSettings(): void {
    void this.router.navigateByUrl('/pro/settings');
  }

  openNewCutModal(): void {
    this.editingServiceId.set(null);
    this.cutName = '';
    this.cutCategory = 'Corte';
    this.cutDuration = 35;
    this.cutPrice = null;
    this.cutPriceType = 'fixed';
    this.cutRequiresDeposit = false;
    this.cutDepositDop = 0;
    this.cutPresetKey = this.presets()[0]?.key || 'skin-fade';
    this.cutImageUrl = '';
    this.showTempIcons.set(false);
    this.isCutModalOpen.set(true);
  }

  openEditCutModal(srv: ServiceItem): void {
    this.editingServiceId.set(srv.id);
    this.cutName = srv.name;
    this.cutCategory = srv.category;
    this.cutDuration = srv.durationMinutes;
    this.cutPrice = srv.priceDop > 0 ? srv.priceDop : null;
    this.cutPriceType = normalizeServicePriceType(srv.priceType);
    this.cutRequiresDeposit = Boolean(srv.requiresDeposit);
    this.cutDepositDop = srv.depositDop ?? 0;
    this.cutPresetKey = srv.presetKey || 'skin-fade';
    this.cutImageUrl = srv.imageUrl || '';
    this.showTempIcons.set(false);
    this.isCutModalOpen.set(true);
  }

  selectPreset(key: string): void {
    const preset = this.presets().find((p) => p.key === key);
    if (!preset) return;
    this.cutPresetKey = preset.key;
    this.cutImageUrl = preset.imageUrl;
    if (!this.editingServiceId() && !this.cutName) {
      this.cutName = preset.label;
      this.cutCategory = preset.category;
      this.cutDuration = preset.suggestedDuration;
    }
  }

  async onCutPhotoPicked(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    const ownerId = this.store.currentUser()?.id;
    if (!file || !ownerId) return;
    try {
      this.cutImageUrl = await this.supabase.uploadCutImage(ownerId, file);
    } catch {
      await this.toast('No se pudo cargar la foto del corte');
    }
  }

  async onShopPhotoPicked(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    const ownerId = this.store.currentUser()?.id;
    const s = this.shop();
    if (!file || !ownerId || !s) return;
    try {
      const url = await this.supabase.uploadShopImage(ownerId, file);
      const res = this.store.addShopPhoto(s.id, url);
      if (!res.ok) await this.toast(res.error ?? 'Límite de fotos alcanzado');
    } catch {
      await this.toast('No se pudo subir la foto del local');
    }
  }

  removeShopPhoto(url: string): void {
    const s = this.shop();
    if (s) this.store.removeShopPhoto(s.id, url);
  }

  openShopPhotoLightbox(url: string): void {
    this.zoomedShopPhoto.set(url);
  }

  openShopNavigation(): void {
    openExternalNavigationApp(this.shopLat, this.shopLng, this.shopName || 'Barbería');
  }

  async addBankAccount(): Promise<void> {
    const s = this.shop();
    if (!s) return;
    const res = this.store.addShopBankAccount(s.id, {
      bankName: this.newBankName,
      accountType: this.newBankType,
      accountNumber: this.newBankNumber,
      holderName: this.newBankHolder || this.store.currentUser()?.name || '',
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo agregar la cuenta');
      return;
    }
    this.newBankNumber = '';
    await this.toast('Cuenta bancaria agregada');
  }

  removeBankAccount(accountId: string): void {
    const s = this.shop();
    if (s) this.store.removeShopBankAccount(s.id, accountId);
  }

  onLocationChanged(ev: ShopLocationChange): void {
    this.shopLat = ev.latitude;
    this.shopLng = ev.longitude;
    this.shopRadius = ev.geofenceRadiusMeters;
    if (ev.address && (ev.fromSearch || !this.shopAddress.trim())) {
      this.shopAddress = ev.address;
    }
    if (ev.district && (ev.fromSearch || !this.shopDistrict.trim())) {
      this.shopDistrict = ev.district;
    }
  }

  async saveCut(): Promise<void> {
    const b = this.barber();
    if (!b || !this.cutName.trim()) return;
    const finalImg = this.cutImageUrl || getPresetImageUrl(this.cutPresetKey);
    const editingId = this.editingServiceId();
    const resolvedPrice =
      this.cutPrice !== null && Number(this.cutPrice) > 0 ? Math.round(Number(this.cutPrice)) : 0;
    const res = editingId
      ? this.store.updateBarberService(b.id, editingId, {
          name: this.cutName,
          category: this.cutCategory,
          durationMinutes: this.cutDuration,
          priceDop: resolvedPrice,
          priceType: this.cutPriceType,
          requiresDeposit: this.cutRequiresDeposit,
          depositDop: this.cutRequiresDeposit ? Math.max(0, Math.round(Number(this.cutDepositDop) || 0)) : 0,
          presetKey: this.cutPresetKey,
          imageUrl: finalImg,
        })
      : this.store.addBarberService(b.id, {
          name: this.cutName,
          category: this.cutCategory,
          durationMinutes: this.cutDuration,
          priceDop: resolvedPrice,
          priceType: this.cutPriceType,
          requiresDeposit: this.cutRequiresDeposit,
          depositDop: this.cutRequiresDeposit ? Math.max(0, Math.round(Number(this.cutDepositDop) || 0)) : 0,
          presetKey: this.cutPresetKey,
          imageUrl: finalImg,
          active: true,
        });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo guardar');
      return;
    }
    this.isCutModalOpen.set(false);
    await this.toast(editingId ? 'Corte actualizado' : 'Corte agregado');
  }

  async toggleActive(srv: ServiceItem): Promise<void> {
    const b = this.barber();
    if (!b) return;
    const res = this.store.toggleServiceActive(b.id, srv.id);
    if (!res.ok) await this.toast(res.error ?? 'Límite alcanzado');
  }

  async deleteCut(srv: ServiceItem): Promise<void> {
    const b = this.barber();
    if (!b) return;
    const alert = await this.alertCtrl.create({
      header: '¿Mover corte a papelera?',
      message: `"${srv.name}" permanecerá 7 días en la papelera antes de eliminarse definitivamente.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Mover a papelera',
          role: 'destructive',
          handler: () => {
            this.store.deleteBarberService(b.id, srv.id);
            void this.toast('Corte movido a la papelera (7 días)');
          },
        },
      ],
    });
    await alert.present();
  }

  async restoreCut(barberId: string, serviceId: string): Promise<void> {
    const res = this.store.restoreBarberService(barberId, serviceId);
    await this.toast(res.error ?? 'Corte restaurado');
  }

  async purgeCut(barberId: string, serviceId: string, name: string): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Eliminar definitivamente?',
      message: `"${name}" se borrará permanentemente y no podrás recuperarlo.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar ya',
          role: 'destructive',
          handler: () => {
            this.store.permanentlyDeleteBarberService(barberId, serviceId);
            void this.toast('Corte eliminado definitivamente');
          },
        },
      ],
    });
    await alert.present();
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  openShopModal(initialTab: 'location' | 'hours' = 'location'): void {
    const s = this.shop();
    this.shopModalTab.set(initialTab);
    this.shopName = s?.name ?? this.barber()?.shopName ?? '';
    this.shopBusinessType = normalizeBusinessType(s?.businessType);
    this.shopDistrict = s?.district ?? this.barber()?.district ?? '';
    this.shopAddress = s?.address ?? this.barber()?.address ?? '';
    this.shopHours = s?.workingHours ?? this.barber()?.workingHours ?? '';
    this.shopOverrides = [...(s?.scheduleOverrides ?? [])];
    this.shopLat = s?.latitude ?? 18.4721;
    this.shopLng = s?.longitude ?? -69.9396;
    this.shopRadius = s?.geofenceRadiusMeters ?? DEFAULT_GEOFENCE_ALERT_METERS;
    this.shopCardPaymentLink = s?.cardPaymentLink ?? '';
    this.isShopModalOpen.set(true);
  }

  async saveShop(): Promise<void> {
    const s = this.shop();
    if (s) {
      const res = this.store.updateShop(s.id, {
        name: this.shopName,
        businessType: this.shopBusinessType,
        district: this.shopDistrict,
        address: this.shopAddress,
        workingHours: this.shopHours,
        scheduleOverrides: this.shopOverrides,
        latitude: this.shopLat,
        longitude: this.shopLng,
        geofenceRadiusMeters: this.shopRadius,
        cardPaymentLink: this.shopCardPaymentLink,
      });
      if (!res.ok) {
        await this.toast(res.error ?? 'No se pudo guardar el local');
        return;
      }
    }
    this.isShopModalOpen.set(false);
    await this.toast('Ubicación y datos del local guardados');
  }

  toggleShopOpen(): void {
    const s = this.shop();
    if (s) this.store.toggleShopOpen(s.id);
  }

  cutImage(srv: ServiceItem): string {
    return srv.imageUrl || getPresetImageUrl(srv.presetKey);
  }

  async onPortfolioPhotoPicked(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const ownerId = this.store.currentUser()?.id;
    const b = this.barber();
    if (!file || !ownerId || !b) {
      input.value = '';
      return;
    }
    try {
      const url = await this.supabase.uploadCutImage(ownerId, file);
      const res = await this.store.addPortfolioPhoto({
        barberId: b.id,
        imageUrl: url,
        caption: this.portfolioCaption,
        category: this.verticalCopy().serviceNoun,
      });
      if (!res.ok) await this.toast(res.error || 'No se pudo agregar al portafolio.');
      else {
        this.portfolioCaption = '';
        await this.toast('Foto agregada al portafolio');
      }
    } catch {
      await this.toast('No se pudo subir la foto');
    } finally {
      input.value = '';
    }
  }

  async deletePortfolioPhoto(id: string): Promise<void> {
    await this.store.deletePortfolioPhoto(id);
    await this.toast('Foto eliminada del portafolio');
  }

  ionViewWillEnter(): void {
    const shopId = this.shop()?.id;
    if (shopId) void this.store.loadShopPortfolio(shopId);
  }

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message);
  }
}
