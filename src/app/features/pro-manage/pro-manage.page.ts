import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import {
  BarberProfile,
  CUT_PRESETS,
  DEFAULT_GEOFENCE_ALERT_METERS,
  ScheduleOverride,
  ServiceItem,
  ShopItem,
  getPresetImageUrl,
} from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { SupabaseService } from '../../core/services/supabase.service';
import {
  ShopLocationChange,
  ShopLocationPickerComponent,
} from '../../shared/components/shop-location-picker/shop-location-picker.component';
import { WorkingHoursPickerComponent } from '../../shared/components/working-hours-picker/working-hours-picker.component';

type ManageTab = 'shops' | 'barbers' | 'cuts';

@Component({
  selector: 'app-pro-manage',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    IonContent,
    IonIcon,
    IonModal,
    ShopLocationPickerComponent,
    WorkingHoursPickerComponent,
  ],
  templateUrl: './pro-manage.page.html',
  styleUrls: ['./pro-manage.page.scss'],
})
export class ProManagePage {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private alertCtrl = inject(AlertController);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);

  presets = CUT_PRESETS;
  activeTab = signal<ManageTab>('shops');
  showTempIcons = signal(false);

  isShopModalOpen = signal(false);
  isBarberModalOpen = signal(false);
  isServiceModalOpen = signal(false);
  editingShopId = signal<string | null>(null);
  editingBarberId = signal<string | null>(null);
  editingServiceId = signal<string | null>(null);
  editingServiceBarberId = signal<string | null>(null);

  shopName = '';
  shopDistrict = 'Piantini';
  shopAddress = '';
  shopHours = 'Lun - Sáb · 9:00 AM - 7:30 PM';
  shopOverrides: ScheduleOverride[] = [];
  shopLat = 18.4721;
  shopLng = -69.9396;
  shopRadius = DEFAULT_GEOFENCE_ALERT_METERS;

  barberName = '';
  barberSpecialty = 'Skin Fade · Barba';
  barberChair = 'Silla #3';
  barberCommission = 55;
  barberShopId = '';

  srvBarberId = '';
  srvName = '';
  srvCategory = 'Corte';
  srvDuration = 35;
  srvPrice = 550;
  srvPresetKey = 'skin-fade';
  srvImageUrl = '';

  plan = computed(() => this.store.currentPlanDefinition());
  shops = computed(() => this.store.currentOwnerShops());
  barbers = computed(() => this.store.currentOwnerBarbers());
  allServices = computed(() =>
    this.barbers().flatMap((b) =>
      b.services.map((s) => ({ ...s, barberName: b.name, shopName: b.shopName }))
    )
  );
  editingShop = computed(() => this.shops().find((s) => s.id === this.editingShopId()) ?? null);

  openSettings(): void {
    void this.router.navigateByUrl('/pro/settings');
  }

  openShopModal(shop?: ShopItem): void {
    this.editingShopId.set(shop?.id ?? null);
    this.shopName = shop?.name ?? '';
    this.shopDistrict = shop?.district ?? 'Santo Domingo';
    this.shopAddress = shop?.address ?? '';
    this.shopHours = shop?.workingHours ?? 'Lun - Sáb · 9:00 AM - 7:30 PM';
    this.shopOverrides = [...(shop?.scheduleOverrides ?? [])];
    this.shopLat = shop?.latitude ?? 18.4721;
    this.shopLng = shop?.longitude ?? -69.9396;
    this.shopRadius = shop?.geofenceRadiusMeters ?? DEFAULT_GEOFENCE_ALERT_METERS;
    this.isShopModalOpen.set(true);
  }

  onLocationChanged(ev: ShopLocationChange): void {
    this.shopLat = ev.latitude;
    this.shopLng = ev.longitude;
    this.shopRadius = ev.geofenceRadiusMeters;
    if (ev.address && (ev.fromSearch || !this.shopAddress.trim())) {
      this.shopAddress = ev.address;
    }
    if (ev.district && (ev.fromSearch || !this.shopDistrict.trim() || this.shopDistrict === 'Santo Domingo')) {
      this.shopDistrict = ev.district;
    }
  }

  async onShopPhotoPicked(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    const ownerId = this.store.currentUser()?.id;
    const shopId = this.editingShopId();
    if (!file || !ownerId || !shopId) return;
    try {
      const url = await this.supabase.uploadShopImage(ownerId, file);
      const res = this.store.addShopPhoto(shopId, url);
      if (!res.ok) await this.toast(res.error ?? 'Límite de fotos alcanzado');
    } catch {
      await this.toast('No se pudo cargar la foto del local');
    }
  }

  removeShopPhoto(url: string): void {
    const shopId = this.editingShopId();
    if (shopId) this.store.removeShopPhoto(shopId, url);
  }

  async saveShop(): Promise<void> {
    if (!this.shopName.trim()) return;
    const editId = this.editingShopId();
    if (editId) {
      this.store.updateShop(editId, {
        name: this.shopName,
        district: this.shopDistrict,
        address: this.shopAddress || this.shopDistrict,
        workingHours: this.shopHours,
        scheduleOverrides: this.shopOverrides,
        latitude: this.shopLat,
        longitude: this.shopLng,
        geofenceRadiusMeters: this.shopRadius,
      });
      this.isShopModalOpen.set(false);
      await this.toast('Local actualizado');
      return;
    }

    const res = this.store.addShop({
      name: this.shopName,
      district: this.shopDistrict,
      address: this.shopAddress || this.shopDistrict,
      workingHours: this.shopHours,
      scheduleOverrides: this.shopOverrides,
      latitude: this.shopLat,
      longitude: this.shopLng,
      geofenceRadiusMeters: this.shopRadius,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo agregar el local');
      return;
    }
    this.isShopModalOpen.set(false);
    await this.toast('Local agregado');
  }

  openBarberModal(barber?: BarberProfile): void {
    this.editingBarberId.set(barber?.id ?? null);
    this.barberName = barber?.name ?? '';
    this.barberSpecialty = barber?.specialty ?? 'Skin Fade · Barba';
    this.barberChair = barber?.chairLabel ?? `Silla #${this.barbers().length + 1}`;
    this.barberCommission = barber?.commissionPct ?? 55;
    this.barberShopId = barber?.shopId ?? this.shops()[0]?.id ?? '';
    this.isBarberModalOpen.set(true);
  }

  async saveBarber(): Promise<void> {
    if (!this.barberName.trim() || !this.barberShopId) return;
    const editId = this.editingBarberId();
    if (editId) {
      this.store.updateBarberProfile({
        barberId: editId,
        shopId: this.barberShopId,
        name: this.barberName,
        specialty: this.barberSpecialty,
        chairLabel: this.barberChair,
        commissionPct: this.barberCommission,
      });
      this.isBarberModalOpen.set(false);
      await this.toast('Barbero actualizado');
      return;
    }

    const res = this.store.addShopBarber({
      shopId: this.barberShopId,
      name: this.barberName,
      specialty: this.barberSpecialty,
      chairLabel: this.barberChair,
      commissionPct: this.barberCommission,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo agregar el barbero');
      return;
    }
    this.isBarberModalOpen.set(false);
    await this.toast('Barbero agregado');
  }

  async confirmDeleteShop(shop: ShopItem): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Eliminar local?',
      message: `Se eliminará "${shop.name}". Los barberos asignados se moverán a otro local.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            const res = this.store.deleteShop(shop.id);
            void this.toast(res.ok ? 'Local eliminado' : (res.error ?? 'No se pudo eliminar'));
          },
        },
      ],
    });
    await alert.present();
  }

  async confirmDeleteBarber(barber: BarberProfile): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Eliminar barbero?',
      message: `Se eliminará "${barber.name}" de tu equipo.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            const res = this.store.deleteShopBarber(barber.id);
            void this.toast(res.ok ? 'Barbero eliminado' : (res.error ?? 'No se pudo eliminar'));
          },
        },
      ],
    });
    await alert.present();
  }

  isPrimaryBarber(barberId: string): boolean {
    return barberId === this.store.currentUser()?.barberId;
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  openServiceModal(): void {
    this.editingServiceId.set(null);
    this.editingServiceBarberId.set(null);
    this.srvBarberId = this.barbers()[0]?.id ?? '';
    this.srvName = '';
    this.srvCategory = 'Corte';
    this.srvDuration = 35;
    this.srvPrice = 550;
    this.srvPresetKey = 'skin-fade';
    this.srvImageUrl = '';
    this.showTempIcons.set(false);
    this.isServiceModalOpen.set(true);
  }

  openEditServiceModal(srv: ServiceItem & { barberId: string }): void {
    this.editingServiceId.set(srv.id);
    this.editingServiceBarberId.set(srv.barberId);
    this.srvBarberId = srv.barberId;
    this.srvName = srv.name;
    this.srvCategory = srv.category || 'Corte';
    this.srvDuration = srv.durationMinutes;
    this.srvPrice = srv.priceDop;
    this.srvPresetKey = srv.presetKey || 'skin-fade';
    this.srvImageUrl = srv.imageUrl || '';
    this.showTempIcons.set(false);
    this.isServiceModalOpen.set(true);
  }

  async confirmDeleteService(srv: ServiceItem & { barberId: string }): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Eliminar corte?',
      message: `Se eliminará "${srv.name}" del catálogo.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            this.store.deleteBarberService(srv.barberId, srv.id);
            void this.toast('Corte eliminado del catálogo');
          },
        },
      ],
    });
    await alert.present();
  }

  selectPreset(key: string): void {
    const p = this.presets.find((item) => item.key === key);
    if (!p) return;
    this.srvPresetKey = p.key;
    this.srvImageUrl = p.imageUrl;
    if (!this.srvName) {
      this.srvName = p.label;
      this.srvCategory = p.category;
      this.srvDuration = p.suggestedDuration;
      this.srvPrice = p.suggestedPriceDop;
    }
  }

  async onCutPhotoPicked(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    const ownerId = this.store.currentUser()?.id;
    if (!file || !ownerId) return;
    this.srvImageUrl = await this.supabase.uploadCutImage(ownerId, file);
  }

  async saveService(): Promise<void> {
    if (!this.srvBarberId || !this.srvName.trim()) return;
    const editId = this.editingServiceId();
    const editBarberId = this.editingServiceBarberId();
    if (editId && editBarberId) {
      const res = this.store.updateBarberService(editBarberId, editId, {
        name: this.srvName.trim(),
        category: this.srvCategory,
        durationMinutes: this.srvDuration,
        priceDop: this.srvPrice,
        presetKey: this.srvPresetKey,
        imageUrl: this.srvImageUrl || getPresetImageUrl(this.srvPresetKey),
      });
      if (!res.ok) {
        await this.toast(res.error ?? 'No se pudo actualizar');
        return;
      }
      this.editingServiceId.set(null);
      this.editingServiceBarberId.set(null);
      this.isServiceModalOpen.set(false);
      await this.toast('Corte actualizado');
      return;
    }

    const res = this.store.addBarberService(this.srvBarberId, {
      name: this.srvName,
      category: this.srvCategory,
      durationMinutes: this.srvDuration,
      priceDop: this.srvPrice,
      presetKey: this.srvPresetKey,
      imageUrl: this.srvImageUrl || getPresetImageUrl(this.srvPresetKey),
      active: true,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo guardar');
      return;
    }
    this.isServiceModalOpen.set(false);
    await this.toast('Agregado al catálogo');
  }

  toggleShopOpen(id: string): void { this.store.toggleShopOpen(id); }
  toggleBarberAvailable(id: string): void { this.store.toggleBarberAvailable(id); }
  toggleService(barberId: string, serviceId: string): void { this.store.toggleServiceActive(barberId, serviceId); }
  serviceImg(srv: ServiceItem): string { return srv.imageUrl || getPresetImageUrl(srv.presetKey); }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({ message, duration: 2200, position: 'top', color: 'dark' });
    await t.present();
  }
}
