import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import { CUT_PRESETS, ServiceItem, getPresetImageUrl } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { SupabaseService } from '../../core/services/supabase.service';

type ManageTab = 'shops' | 'barbers' | 'cuts' | 'services';

@Component({
  selector: 'app-pro-manage',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon, IonModal],
  templateUrl: './pro-manage.page.html',
  styleUrls: ['./pro-manage.page.scss'],
})
export class ProManagePage {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);

  presets = CUT_PRESETS;
  activeTab = signal<ManageTab>('shops');

  isShopModalOpen = signal(false);
  isBarberModalOpen = signal(false);
  isServiceModalOpen = signal(false);

  shopName = '';
  shopDistrict = 'Piantini';
  shopAddress = '';
  shopHours = 'Lun - Sáb · 9:00 AM - 7:30 PM';

  barberName = '';
  barberSpecialty = 'Skin Fade · Barba';
  barberChair = 'Silla #3';
  barberShopId = '';

  srvBarberId = '';
  srvName = '';
  srvCategory = 'Corte';
  srvDuration = 35;
  srvPrice = 550;
  srvPresetKey = 'skin-fade';
  srvImageUrl = getPresetImageUrl('skin-fade');

  shops = computed(() => this.store.currentOwnerShops());
  barbers = computed(() => this.store.currentOwnerBarbers());
  allServices = computed(() =>
    this.barbers().flatMap((b) =>
      b.services.map((s) => ({ ...s, barberName: b.name, shopName: b.shopName }))
    )
  );
  cutsList = computed(() =>
    this.allServices().filter((s) => s.category.toLowerCase().includes('corte'))
  );

  openSettings(): void {
    void this.router.navigateByUrl('/pro/settings');
  }

  openShopModal(): void {
    this.shopName = '';
    this.shopDistrict = 'Santo Domingo';
    this.shopAddress = '';
    this.shopHours = 'Lun - Sáb · 9:00 AM - 7:30 PM';
    this.isShopModalOpen.set(true);
  }

  async saveShop(): Promise<void> {
    if (!this.shopName.trim()) return;
    const res = this.store.addShop({
      name: this.shopName,
      district: this.shopDistrict,
      address: this.shopAddress || this.shopDistrict,
      workingHours: this.shopHours,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo agregar el local');
      return;
    }
    this.isShopModalOpen.set(false);
    await this.toast('Local agregado');
  }

  openBarberModal(): void {
    this.barberName = '';
    this.barberSpecialty = 'Skin Fade · Barba';
    this.barberChair = `Silla #${this.barbers().length + 1}`;
    this.barberShopId = this.shops()[0]?.id ?? '';
    this.isBarberModalOpen.set(true);
  }

  async saveBarber(): Promise<void> {
    if (!this.barberName.trim() || !this.barberShopId) return;
    const res = this.store.addShopBarber({
      shopId: this.barberShopId,
      name: this.barberName,
      specialty: this.barberSpecialty,
      chairLabel: this.barberChair,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo agregar el barbero');
      return;
    }
    this.isBarberModalOpen.set(false);
    await this.toast('Barbero agregado');
  }

  openServiceModal(defaultCategory = 'Corte'): void {
    this.srvBarberId = this.barbers()[0]?.id ?? '';
    this.srvName = '';
    this.srvCategory = defaultCategory;
    this.srvDuration = 35;
    this.srvPrice = 550;
    this.srvPresetKey = 'skin-fade';
    this.srvImageUrl = getPresetImageUrl('skin-fade');
    this.isServiceModalOpen.set(true);
  }

  selectPreset(key: string): void {
    const p = this.presets.find((item) => item.key === key);
    if (!p) return;
    this.srvPresetKey = p.key;
    this.srvImageUrl = p.imageUrl;
    this.srvName = p.label;
    this.srvCategory = p.category;
    this.srvDuration = p.suggestedDuration;
    this.srvPrice = p.suggestedPriceDop;
  }

  async onFilePicked(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    const ownerId = this.store.currentUser()?.id;
    if (!file || !ownerId) return;
    this.srvImageUrl = await this.supabase.uploadCutImage(ownerId, file);
  }

  async saveService(): Promise<void> {
    if (!this.srvBarberId || !this.srvName.trim()) return;
    const res = this.store.addBarberService(this.srvBarberId, {
      name: this.srvName,
      category: this.srvCategory,
      durationMinutes: this.srvDuration,
      priceDop: this.srvPrice,
      presetKey: this.srvPresetKey,
      imageUrl: this.srvImageUrl,
      active: true,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo guardar');
      return;
    }
    this.isServiceModalOpen.set(false);
    await this.toast('Agregado al catálogo');
  }

  toggleShopOpen(id: string): void {
    this.store.toggleShopOpen(id);
  }

  toggleBarberAvailable(id: string): void {
    this.store.toggleBarberAvailable(id);
  }

  toggleService(barberId: string, serviceId: string): void {
    this.store.toggleServiceActive(barberId, serviceId);
  }

  serviceImg(srv: ServiceItem): string {
    return srv.imageUrl || getPresetImageUrl(srv.presetKey);
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({
      message,
      duration: 2200,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }
}
