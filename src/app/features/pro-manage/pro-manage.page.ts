import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import { openExternalNavigationApp } from '../../core/models/osm.model';
import {
  BarberProfile,
  BusinessType,
  ChairSlotStatus,
  DEFAULT_GEOFENCE_ALERT_METERS,
  DEFAULT_SHOP_CHAIR_COUNT,
  MAX_SHOP_CHAIR_COUNT,
  ScheduleOverride,
  ServiceItem,
  ServicePriceType,
  ShopItem,
  formatChairLabel,
  getPresetImageUrl,
  getServicePresetsForBusiness,
  normalizeBusinessType,
  normalizeServicePriceType,
  parseChairNumber,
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
    SubscriptionPaywallGateComponent,
    ShopLocationPickerComponent,
    WorkingHoursPickerComponent,
  ],
  templateUrl: './pro-manage.page.html',
  styleUrls: ['./pro-manage.page.scss'],
})
export class ProManagePage {
  private router = inject(Router);
  private appToast = inject(AppToastService);
  private alertCtrl = inject(AlertController);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);
  subscription = inject(SubscriptionService);

  verticalCopy = computed(() => this.store.ownerVerticalCopy());
  presets = computed(() => getServicePresetsForBusiness(this.store.ownerBusinessType()));
  activeTab = signal<ManageTab>('shops');
  shopModalTab = signal<'location' | 'hours'>('location');
  showTempIcons = signal(false);

  isShopModalOpen = signal(false);
  isBarberModalOpen = signal(false);
  isServiceModalOpen = signal(false);
  isSavingShop = signal(false);
  showDeletedBarbers = signal(true);
  showCutTrash = signal(false);
  editingShopId = signal<string | null>(null);
  editingBarberId = signal<string | null>(null);
  editingServiceId = signal<string | null>(null);
  editingServiceBarberId = signal<string | null>(null);
  private barberSnapshot = '';
  private allowBarberDismiss = false;

  shopName = '';
  shopBusinessType: BusinessType = 'barbershop';
  shopDistrict = 'Piantini';
  shopAddress = '';
  shopHours = 'Lun - Sáb · 9:00 AM - 7:30 PM';
  shopOverrides: ScheduleOverride[] = [];
  shopLat = 18.4721;
  shopLng = -69.9396;
  shopRadius = DEFAULT_GEOFENCE_ALERT_METERS;
  shopChairCount = DEFAULT_SHOP_CHAIR_COUNT;
  shopCardPaymentLink = '';
  readonly maxChairCount = MAX_SHOP_CHAIR_COUNT;

  // Shop photo lightbox (QA-22)
  zoomedShopPhoto = signal<string | null>(null);

  // Bank account draft (QA-23)
  newBankName = 'Banreservas';
  newBankType: 'Ahorro' | 'Corriente' = 'Ahorro';
  newBankNumber = '';
  newBankHolder = '';

  barberName = '';
  barberRoleTitle = '';
  barberSpecialty = 'Skin Fade · Barba';
  barberChair = 'Silla #1';
  barberCommission = 55;
  barberShopId = '';
  barberShopIdSignal = signal('');
  selectedChairNumber = signal<number>(1);
  chairWarning = signal<string | null>(null);

  barberShopChairSlots = computed<ChairSlotStatus[]>(() => {
    const sid = this.barberShopIdSignal();
    if (!sid) return [];
    return this.store.getShopChairSlots(sid, this.editingBarberId());
  });

  selectedChairSlot = computed<ChairSlotStatus | null>(() => {
    const num = this.selectedChairNumber();
    return this.barberShopChairSlots().find((s) => s.number === num) ?? null;
  });

  srvBarberId = '';
  srvName = '';
  srvCategory = 'Corte';
  srvDuration = 35;
  srvPrice: number | null = null;
  srvPriceType: ServicePriceType = 'fixed';
  srvRequiresDeposit = false;
  srvDepositDop = 0;
  srvPresetKey = 'skin-fade';
  srvImageUrl = '';

  plan = computed(() => this.store.currentPlanDefinition());
  shops = computed(() => this.store.currentOwnerShops());
  barbers = computed(() => this.store.currentOwnerBarbers());
  deletedBarbers = computed(() => this.store.deletedOwnerBarbers());
  trashedServices = computed(() => this.store.trashedOwnerServices());
  allServices = computed(() =>
    this.barbers().flatMap((b) =>
      b.services
        .filter((s) => !s.deletedAt)
        .map((s) => ({ ...s, barberName: b.name, shopName: b.shopName }))
    )
  );
  editingShop = computed(() => this.shops().find((s) => s.id === this.editingShopId()) ?? null);

  openSettings(): void {
    void this.router.navigateByUrl('/pro/settings');
  }

  openShopModal(shop?: ShopItem, initialTab: 'location' | 'hours' = 'location'): void {
    this.editingShopId.set(shop?.id ?? null);
    this.shopModalTab.set(initialTab);
    this.shopName = shop?.name ?? '';
    this.shopBusinessType = normalizeBusinessType(shop?.businessType);
    this.shopDistrict = shop?.district ?? 'Santo Domingo';
    this.shopAddress = shop?.address ?? '';
    this.shopHours = shop?.workingHours ?? 'Lun - Sáb · 9:00 AM - 7:30 PM';
    this.shopOverrides = [...(shop?.scheduleOverrides ?? [])];
    this.shopLat = shop?.latitude ?? 18.4721;
    this.shopLng = shop?.longitude ?? -69.9396;
    this.shopRadius = shop?.geofenceRadiusMeters ?? DEFAULT_GEOFENCE_ALERT_METERS;
    this.shopChairCount = shop?.chairCount ?? DEFAULT_SHOP_CHAIR_COUNT;
    this.shopCardPaymentLink = shop?.cardPaymentLink ?? '';
    this.newBankNumber = '';
    this.newBankHolder = this.store.currentUser()?.name ?? '';
    this.isShopModalOpen.set(true);
  }

  stepShopChairCount(delta: number): void {
    const editId = this.editingShopId();
    const minCount = editId
      ? Math.max(1, this.barbers().filter((b) => b.shopId === editId).length)
      : 1;
    const next = this.shopChairCount + delta;
    if (next < minCount) {
      void this.toast(minCount === 1 ? 'Hay 1 barbero activo en este local.' : `Hay ${minCount} barberos activos en este local.`);
      return;
    }
    this.shopChairCount = Math.min(this.maxChairCount, Math.max(minCount, next));
  }

  openShopPhotoLightbox(url: string): void {
    this.zoomedShopPhoto.set(url);
  }

  openShopNavigation(): void {
    openExternalNavigationApp(this.shopLat, this.shopLng, this.shopName || 'Barbería');
  }

  async addBankAccount(): Promise<void> {
    const shopId = this.editingShopId();
    if (!shopId) return;
    const res = this.store.addShopBankAccount(shopId, {
      bankName: this.newBankName,
      accountType: this.newBankType,
      accountNumber: this.newBankNumber,
      holderName: this.newBankHolder,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo guardar la cuenta');
      return;
    }
    this.newBankNumber = '';
    await this.toast('Cuenta bancaria agregada');
  }

  removeBankAccount(accountId: string): void {
    const shopId = this.editingShopId();
    if (shopId) this.store.removeShopBankAccount(shopId, accountId);
  }

  toggleLoyaltyProgram(): void {
    const next = !this.store.isLoyaltyEnabledForOwner();
    this.store.toggleOwnerLoyaltyEnabled(next);
    void this.toast(next ? 'Fidelidad activada (corte gratis cada 9)' : 'Fidelidad desactivada');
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
    if (this.isSavingShop() || !this.shopName.trim()) return;
    this.isSavingShop.set(true);
    try {
      const editId = this.editingShopId();
      const resolvedAddress =
        this.shopAddress.trim() ||
        this.shopDistrict.trim() ||
        `${this.shopLat.toFixed(4)}, ${this.shopLng.toFixed(4)}`;
      if (editId) {
        const res = this.store.updateShop(editId, {
          name: this.shopName,
          businessType: this.shopBusinessType,
          district: this.shopDistrict,
          address: resolvedAddress,
          workingHours: this.shopHours,
          scheduleOverrides: this.shopOverrides,
          latitude: this.shopLat,
          longitude: this.shopLng,
          geofenceRadiusMeters: this.shopRadius,
          chairCount: this.shopChairCount,
          cardPaymentLink: this.shopCardPaymentLink,
        });
        if (!res.ok) {
          await this.toast(res.error ?? 'No se pudo actualizar el local');
          return;
        }
        this.isShopModalOpen.set(false);
        await this.toast('Local actualizado');
        return;
      }

      const res = this.store.addShop({
        name: this.shopName,
        businessType: this.shopBusinessType,
        district: this.shopDistrict,
        address: resolvedAddress,
        workingHours: this.shopHours,
        scheduleOverrides: this.shopOverrides,
        latitude: this.shopLat,
        longitude: this.shopLng,
        geofenceRadiusMeters: this.shopRadius,
        chairCount: this.shopChairCount,
        cardPaymentLink: this.shopCardPaymentLink,
      });
      if (!res.ok) {
        await this.toast(res.error ?? 'No se pudo agregar el local');
        return;
      }
      this.isShopModalOpen.set(false);
      await this.toast('Local agregado');
    } finally {
      this.isSavingShop.set(false);
    }
  }

  openBarberModal(barber?: BarberProfile): void {
    this.editingBarberId.set(barber?.id ?? null);
    this.barberName = barber?.name ?? '';
    this.barberRoleTitle = barber?.roleTitle ?? '';
    this.barberSpecialty = barber?.specialty ?? this.verticalCopy().placeholderSpecialty;
    this.barberCommission = barber?.commissionPct ?? 55;
    this.barberShopId = barber?.shopId ?? this.shops()[0]?.id ?? '';
    this.barberShopIdSignal.set(this.barberShopId);

    const slots = this.barberShopId
      ? this.store.getShopChairSlots(this.barberShopId, barber?.id ?? null)
      : [];
    const existingNum = parseChairNumber(barber?.chairLabel);
    const chosenNum =
      existingNum && slots.some((s) => s.number === existingNum)
        ? existingNum
        : (slots.find((s) => s.available)?.number ?? slots[0]?.number ?? 1);
    this.selectedChairNumber.set(chosenNum);
    this.barberChair = formatChairLabel(chosenNum, false);
    this.updateChairWarningFor(chosenNum, false);

    this.allowBarberDismiss = false;
    this.captureBarberSnapshot();
    this.isBarberModalOpen.set(true);
  }

  onBarberShopChange(nextShopId: string): void {
    this.barberShopId = nextShopId;
    this.barberShopIdSignal.set(nextShopId);
    const slots = this.store.getShopChairSlots(nextShopId, this.editingBarberId());
    const firstFree = slots.find((s) => s.available) ?? slots[0];
    const num = firstFree?.number ?? 1;
    this.selectedChairNumber.set(num);
    this.barberChair = formatChairLabel(num, false);
    this.updateChairWarningFor(num, true);
  }

  stepBarberChair(delta: number): void {
    const slots = this.barberShopChairSlots();
    if (slots.length === 0) return;
    const next = Math.min(slots.length, Math.max(1, this.selectedChairNumber() + delta));
    this.selectBarberChair(next);
  }

  selectBarberChair(chairNum: number): void {
    this.selectedChairNumber.set(chairNum);
    this.barberChair = formatChairLabel(chairNum, false);
    this.updateChairWarningFor(chairNum, true);
  }

  private updateChairWarningFor(chairNum: number, notify: boolean): void {
    const slot = this.barberShopChairSlots().find((s) => s.number === chairNum);
    if (slot && !slot.available) {
      const msg = `${slot.label} está ocupada por ${slot.occupiedByName}. No se puede asignar.`;
      this.chairWarning.set(msg);
      if (notify) void this.appToast.show(msg, { position: 'top', tone: 'danger', duration: 2200 });
    } else {
      this.chairWarning.set(null);
    }
  }

  private captureBarberSnapshot(): void {
    this.barberSnapshot = JSON.stringify({
      name: this.barberName.trim(),
      shopId: this.barberShopId,
      chair: this.barberChair.trim(),
      comm: Number(this.barberCommission),
      spec: this.barberSpecialty.trim(),
    });
  }

  isBarberDirty(): boolean {
    const current = JSON.stringify({
      name: this.barberName.trim(),
      shopId: this.barberShopId,
      chair: this.barberChair.trim(),
      comm: Number(this.barberCommission),
      spec: this.barberSpecialty.trim(),
    });
    return current !== this.barberSnapshot;
  }

  readonly canDismissBarberModal = async (): Promise<boolean> => {
    if (this.allowBarberDismiss || !this.isBarberDirty()) {
      this.allowBarberDismiss = false;
      return true;
    }
    return this.confirmDiscardOrSaveBarber();
  };

  async requestCloseBarberModal(): Promise<void> {
    const ok = await this.canDismissBarberModal();
    if (ok) {
      this.allowBarberDismiss = true;
      this.isBarberModalOpen.set(false);
    }
  }

  private async confirmDiscardOrSaveBarber(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      void this.alertCtrl
        .create({
          header: 'Tienes cambios sin guardar',
          message: '¿Deseas guardar los datos del barbero o cancelar los cambios?',
          buttons: [
            { text: 'Seguir editando', role: 'cancel', handler: () => resolve(false) },
            {
              text: 'Cancelar cambios',
              role: 'destructive',
              handler: () => {
                this.allowBarberDismiss = true;
                resolve(true);
              },
            },
            {
              text: 'Guardar',
              handler: () => {
                this.allowBarberDismiss = true;
                void this.saveBarber();
                resolve(true);
              },
            },
          ],
        })
        .then((alert) => alert.present());
    });
  }

  async saveBarber(): Promise<void> {
    if (!this.barberName.trim() || !this.barberShopId) return;
    if (this.chairWarning()) {
      await this.toast(this.chairWarning()!);
      return;
    }
    const editId = this.editingBarberId();
    if (editId) {
      const res = this.store.updateBarberProfile({
        barberId: editId,
        shopId: this.barberShopId,
        name: this.barberName,
        roleTitle: this.barberRoleTitle,
        specialty: this.barberSpecialty,
        chairLabel: this.barberChair,
        commissionPct: this.barberCommission,
      });
      if (!res.ok) {
        await this.toast(res.error ?? 'No se pudo actualizar el barbero');
        return;
      }
      this.allowBarberDismiss = true;
      this.isBarberModalOpen.set(false);
      await this.toast('Barbero actualizado');
      return;
    }

    const res = this.store.addShopBarber({
      shopId: this.barberShopId,
      name: this.barberName,
      roleTitle: this.barberRoleTitle,
      specialty: this.barberSpecialty,
      chairLabel: this.barberChair,
      commissionPct: this.barberCommission,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo agregar el barbero');
      return;
    }
    this.allowBarberDismiss = true;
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
      message: `Podrás recuperar a "${barber.name}" junto con su silla (${barber.chairLabel}) si regresa a trabajar.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            const res = this.store.deleteShopBarber(barber.id);
            void this.toast(res.ok ? 'Barbero movido a recuperación' : (res.error ?? 'No se pudo eliminar'));
          },
        },
      ],
    });
    await alert.present();
  }

  async restoreBarber(barber: BarberProfile): Promise<void> {
    const res = this.store.restoreShopBarber(barber.id);
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo recuperar el barbero');
      return;
    }
    const chairNote = res.reassignedChairLabel
      ? ` (asignado a ${res.reassignedChairLabel} disponible)`
      : ` en ${res.barber?.chairLabel ?? barber.chairLabel}`;
    await this.toast(`${barber.name} recuperado${chairNote}`);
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
    this.srvPrice = null;
    this.srvPriceType = 'fixed';
    this.srvRequiresDeposit = false;
    this.srvDepositDop = 0;
    this.srvPresetKey = this.presets()[0]?.key || 'skin-fade';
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
    this.srvPrice = srv.priceDop > 0 ? srv.priceDop : null;
    this.srvPriceType = normalizeServicePriceType(srv.priceType);
    this.srvRequiresDeposit = Boolean(srv.requiresDeposit);
    this.srvDepositDop = srv.depositDop ?? 0;
    this.srvPresetKey = srv.presetKey || 'skin-fade';
    this.srvImageUrl = srv.imageUrl || '';
    this.showTempIcons.set(false);
    this.isServiceModalOpen.set(true);
  }

  async confirmDeleteService(srv: ServiceItem & { barberId: string }): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Mover corte a papelera?',
      message: `"${srv.name}" permanecerá 7 días en la papelera antes de eliminarse definitivamente.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Mover a papelera',
          role: 'destructive',
          handler: () => {
            this.store.deleteBarberService(srv.barberId, srv.id);
            void this.toast('Corte movido a la papelera (7 días)');
          },
        },
      ],
    });
    await alert.present();
  }

  async restoreService(barberId: string, serviceId: string): Promise<void> {
    const res = this.store.restoreBarberService(barberId, serviceId);
    await this.toast(res.error ?? 'Corte restaurado al catálogo');
  }

  async purgeService(barberId: string, serviceId: string, name: string): Promise<void> {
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

  selectPreset(key: string): void {
    const p = this.presets().find((item) => item.key === key);
    if (!p) return;
    this.srvPresetKey = p.key;
    this.srvImageUrl = p.imageUrl;
    if (!this.srvName) {
      this.srvName = p.label;
      this.srvCategory = p.category;
      this.srvDuration = p.suggestedDuration;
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
    const resolvedPrice =
      this.srvPrice !== null && Number(this.srvPrice) > 0 ? Math.round(Number(this.srvPrice)) : 0;
    if (editId && editBarberId) {
      const res = this.store.updateBarberService(editBarberId, editId, {
        name: this.srvName.trim(),
        category: this.srvCategory,
        durationMinutes: this.srvDuration,
        priceDop: resolvedPrice,
        priceType: this.srvPriceType,
        requiresDeposit: this.srvRequiresDeposit,
        depositDop: this.srvRequiresDeposit ? Math.max(0, Math.round(Number(this.srvDepositDop) || 0)) : 0,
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
      priceDop: resolvedPrice,
      priceType: this.srvPriceType,
      requiresDeposit: this.srvRequiresDeposit,
      depositDop: this.srvRequiresDeposit ? Math.max(0, Math.round(Number(this.srvDepositDop) || 0)) : 0,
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

  async inviteStaff(barber: BarberProfile): Promise<void> {
    const res = await this.store.createStaffInvitation(barber.id);
    if (!res.ok || !res.invite) {
      await this.toast(res.error || 'No se pudo generar la invitación.');
      return;
    }
    const code = res.invite.inviteCode;
    const alert = await this.alertCtrl.create({
      header: `Código para ${barber.name}`,
      message: `Comparte este código de un solo uso (válido por 72 h): ${code}`,
      buttons: [
        {
          text: 'Copiar código',
          handler: () => {
            void navigator.clipboard?.writeText(code).catch(() => null);
            void this.toast(`Código copiado: ${code}`);
          },
        },
        { text: 'Listo', role: 'cancel' },
      ],
    });
    await alert.present();
  }

  async unlinkStaff(barber: BarberProfile): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: `¿Desvincular a ${barber.name}?`,
      message: 'Su cuenta ya no podrá ver ni gestionar esta agenda.',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Desvincular',
          role: 'destructive',
          handler: () => {
            void this.store.unlinkStaffMember(barber.id).then((res) =>
              this.toast(res.ok ? `${barber.name} desvinculado` : (res.error || 'No se pudo desvincular'))
            );
          },
        },
      ],
    });
    await alert.present();
  }

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message);
  }
}
