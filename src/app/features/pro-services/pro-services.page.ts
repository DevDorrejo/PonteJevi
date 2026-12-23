import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import {
  CUT_PRESETS,
  FREE_PLAN_MAX_ACTIVE_SERVICES,
  ServiceItem,
  getPresetImageUrl,
} from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { SupabaseService } from '../../core/services/supabase.service';

@Component({
  selector: 'app-pro-services',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon, IonModal],
  templateUrl: './pro-services.page.html',
  styleUrls: ['./pro-services.page.scss'],
})
export class ProServicesPage {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);

  presets = CUT_PRESETS;
  maxActive = FREE_PLAN_MAX_ACTIVE_SERVICES;

  isCutModalOpen = signal(false);
  isShopModalOpen = signal(false);
  editingServiceId = signal<string | null>(null);

  cutName = '';
  cutCategory = 'Corte';
  cutDuration = 35;
  cutPrice = 550;
  cutPresetKey = 'skin-fade';
  cutImageUrl = getPresetImageUrl('skin-fade');

  shopName = '';
  shopDistrict = '';
  shopAddress = '';
  shopHours = '';

  barber = computed(() => this.store.currentBarberProfile());
  shop = computed(() => {
    const b = this.barber();
    return b ? this.store.getShopForBarber(b.id) : null;
  });
  services = computed(() => this.barber()?.services ?? []);
  activeCount = computed(() => this.services().filter((s) => s.active).length);
  isFreePlan = computed(() => this.store.currentPlanTier() === 'free');
  progressPercent = computed(() =>
    Math.min(100, Math.round((this.activeCount() / this.maxActive) * 100))
  );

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
    this.cutImageUrl = getPresetImageUrl('skin-fade');
    this.isCutModalOpen.set(true);
  }

  openEditCutModal(srv: ServiceItem): void {
    this.editingServiceId.set(srv.id);
    this.cutName = srv.name;
    this.cutCategory = srv.category;
    this.cutDuration = srv.durationMinutes;
    this.cutPrice = srv.priceDop;
    this.cutPresetKey = srv.presetKey || 'skin-fade';
    this.cutImageUrl = srv.imageUrl || getPresetImageUrl(srv.presetKey);
    this.isCutModalOpen.set(true);
  }

  selectPreset(key: string): void {
    const preset = this.presets.find((p) => p.key === key);
    if (!preset) return;
    this.cutPresetKey = preset.key;
    this.cutImageUrl = preset.imageUrl;
    if (!this.editingServiceId()) {
      this.cutName = preset.label;
      this.cutCategory = preset.category;
      this.cutDuration = preset.suggestedDuration;
      this.cutPrice = preset.suggestedPriceDop;
    }
  }

  async onFilePicked(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const ownerId = this.store.currentUser()?.id;
    if (!file || !ownerId) return;
    try {
      this.cutImageUrl = await this.supabase.uploadCutImage(ownerId, file);
    } catch {
      await this.toast('No se pudo cargar la foto seleccionada');
    }
  }

  async saveCut(): Promise<void> {
    const b = this.barber();
    if (!b || !this.cutName.trim()) return;

    const editingId = this.editingServiceId();
    const result = editingId
      ? this.store.updateBarberService(b.id, editingId, {
          name: this.cutName,
          category: this.cutCategory,
          durationMinutes: this.cutDuration,
          priceDop: this.cutPrice,
          presetKey: this.cutPresetKey,
          imageUrl: this.cutImageUrl,
        })
      : this.store.addBarberService(b.id, {
          name: this.cutName,
          category: this.cutCategory,
          durationMinutes: this.cutDuration,
          priceDop: this.cutPrice,
          presetKey: this.cutPresetKey,
          imageUrl: this.cutImageUrl,
          active: true,
        });

    if (!result.ok) {
      await this.toast(result.error ?? 'No se pudo guardar el corte');
      return;
    }
    this.isCutModalOpen.set(false);
    await this.toast(editingId ? 'Corte actualizado' : 'Corte agregado a tu catálogo');
  }

  async toggleActive(srv: ServiceItem): Promise<void> {
    const b = this.barber();
    if (!b) return;
    const res = this.store.toggleServiceActive(b.id, srv.id);
    if (!res.ok) {
      await this.toast(res.error ?? 'Límite alcanzado');
    }
  }

  deleteCut(srv: ServiceItem): void {
    const b = this.barber();
    if (!b) return;
    this.store.deleteBarberService(b.id, srv.id);
  }

  openShopModal(): void {
    const s = this.shop();
    this.shopName = s?.name ?? this.barber()?.shopName ?? '';
    this.shopDistrict = s?.district ?? this.barber()?.district ?? '';
    this.shopAddress = s?.address ?? this.barber()?.address ?? '';
    this.shopHours = s?.workingHours ?? this.barber()?.workingHours ?? '';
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
      });
    } else if (this.barber()) {
      this.store.updateBarberProfile({
        barberId: this.barber()!.id,
        shopName: this.shopName,
        district: this.shopDistrict,
        address: this.shopAddress,
        workingHours: this.shopHours,
      });
    }
    this.isShopModalOpen.set(false);
    await this.toast('Local actualizado');
  }

  toggleShopOpen(): void {
    const s = this.shop();
    if (s) {
      this.store.toggleShopOpen(s.id);
    }
  }

  async upgradeNow(): Promise<void> {
    const res = this.store.upgradeBarberToBarbershop(this.shop()?.name);
    if (res.ok) {
      await this.toast('¡Cuenta actualizada a Barbería! Catálogo y locales ilimitados.');
      await this.router.navigateByUrl('/pro/manage');
    }
  }

  cutImage(srv: ServiceItem): string {
    return srv.imageUrl || getPresetImageUrl(srv.presetKey);
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({
      message,
      duration: 2400,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }
}
