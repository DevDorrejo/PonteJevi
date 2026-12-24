import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import {
  CUT_PRESETS,
  DEFAULT_GEOFENCE_ALERT_METERS,
  ScheduleOverride,
  ServiceItem,
  getPresetImageUrl,
} from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { SupabaseService } from '../../core/services/supabase.service';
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
    ShopLocationPickerComponent,
    WorkingHoursPickerComponent,
  ],
  templateUrl: './pro-services.page.html',
  styleUrls: ['./pro-services.page.scss'],
})
export class ProServicesPage {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private alertCtrl = inject(AlertController);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);

  presets = CUT_PRESETS;
  isCutModalOpen = signal(false);
  isShopModalOpen = signal(false);
  showTempIcons = signal(false);
  editingServiceId = signal<string | null>(null);

  cutName = '';
  cutCategory = 'Corte';
  cutDuration = 35;
  cutPrice = 550;
  cutPresetKey = 'skin-fade';
  cutImageUrl = '';

  shopName = '';
  shopDistrict = '';
  shopAddress = '';
  shopHours = '';
  shopOverrides: ScheduleOverride[] = [];
  shopLat = 18.4721;
  shopLng = -69.9396;
  shopRadius = DEFAULT_GEOFENCE_ALERT_METERS;

  plan = computed(() => this.store.currentPlanDefinition());
  barber = computed(() => this.store.currentBarberProfile());
  shop = computed(() => {
    const b = this.barber();
    return b ? this.store.getShopForBarber(b.id) : null;
  });
  services = computed(() => this.barber()?.services ?? []);
  activeCount = computed(() => this.services().filter((s) => s.active).length);
  progressPercent = computed(() => {
    const max = this.plan().maxActiveServices;
    if (!max) return 100;
    return Math.min(100, Math.round((this.activeCount() / max) * 100));
  });

  openSettings(): void {
    void this.router.navigateByUrl('/pro/settings');
  }

  openNewCutModal(): void {
    this.editingServiceId.set(null);
    this.cutName = '';
    this.cutCategory = 'Corte';
    this.cutDuration = 35;
    this.cutPrice = 550;
    this.cutPresetKey = 'skin-fade';
    this.cutImageUrl = '';
    this.showTempIcons.set(false);
    this.isCutModalOpen.set(true);
  }

  openEditCutModal(srv: ServiceItem): void {
    this.editingServiceId.set(srv.id);
    this.cutName = srv.name;
    this.cutCategory = srv.category;
    this.cutDuration = srv.durationMinutes;
    this.cutPrice = srv.priceDop;
    this.cutPresetKey = srv.presetKey || 'skin-fade';
    this.cutImageUrl = srv.imageUrl || '';
    this.showTempIcons.set(false);
    this.isCutModalOpen.set(true);
  }

  selectPreset(key: string): void {
    const preset = this.presets.find((p) => p.key === key);
    if (!preset) return;
    this.cutPresetKey = preset.key;
    this.cutImageUrl = preset.imageUrl;
    if (!this.editingServiceId() && !this.cutName) {
      this.cutName = preset.label;
      this.cutCategory = preset.category;
      this.cutDuration = preset.suggestedDuration;
      this.cutPrice = preset.suggestedPriceDop;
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
    const res = editingId
      ? this.store.updateBarberService(b.id, editingId, {
          name: this.cutName,
          category: this.cutCategory,
          durationMinutes: this.cutDuration,
          priceDop: this.cutPrice,
          presetKey: this.cutPresetKey,
          imageUrl: finalImg,
        })
      : this.store.addBarberService(b.id, {
          name: this.cutName,
          category: this.cutCategory,
          durationMinutes: this.cutDuration,
          priceDop: this.cutPrice,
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
      header: '¿Eliminar corte?',
      message: `Se eliminará "${srv.name}" de tu catálogo.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            this.store.deleteBarberService(b.id, srv.id);
            void this.toast('Corte eliminado');
          },
        },
      ],
    });
    await alert.present();
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  openShopModal(): void {
    const s = this.shop();
    this.shopName = s?.name ?? this.barber()?.shopName ?? '';
    this.shopDistrict = s?.district ?? this.barber()?.district ?? '';
    this.shopAddress = s?.address ?? this.barber()?.address ?? '';
    this.shopHours = s?.workingHours ?? this.barber()?.workingHours ?? '';
    this.shopOverrides = [...(s?.scheduleOverrides ?? [])];
    this.shopLat = s?.latitude ?? 18.4721;
    this.shopLng = s?.longitude ?? -69.9396;
    this.shopRadius = s?.geofenceRadiusMeters ?? DEFAULT_GEOFENCE_ALERT_METERS;
    this.isShopModalOpen.set(true);
  }

  async saveShop(): Promise<void> {
    const s = this.shop();
    if (s) {
      this.store.updateShop(s.id, {
        name: this.shopName,
        district: this.shopDistrict,
        address: this.shopAddress,
        workingHours: this.shopHours,
        scheduleOverrides: this.shopOverrides,
        latitude: this.shopLat,
        longitude: this.shopLng,
        geofenceRadiusMeters: this.shopRadius,
      });
    }
    this.isShopModalOpen.set(false);
    await this.toast('Local, GPS y geocerca guardados');
  }

  toggleShopOpen(): void {
    const s = this.shop();
    if (s) this.store.toggleShopOpen(s.id);
  }

  cutImage(srv: ServiceItem): string {
    return srv.imageUrl || getPresetImageUrl(srv.presetKey);
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({ message, duration: 2400, position: 'top', color: 'dark' });
    await t.present();
  }
}
