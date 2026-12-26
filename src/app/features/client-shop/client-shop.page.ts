import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import {
  BarberProfile,
  ProductItem,
  PublicShopReview,
  ServiceItem,
  ShopItem,
  formatServicePrice,
  getPresetImageUrl,
  getVerticalCopy,
} from '../../core/models/barber.model';
import { buildShopProfileShareUrl } from '../../core/models/qr.model';
import { findActiveScheduleOverride, isOpenNow } from '../../core/models/working-hours.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { NativeShareService } from '../../core/services/native-share.service';
import { thumbnailUrl } from '../../core/services/supabase.service';
import { ClientBookingModalComponent } from '../../shared/components/client-booking-modal/client-booking-modal.component';

@Component({
  selector: 'app-client-shop',
  standalone: true,
  imports: [CommonModule, RouterLink, IonContent, IonIcon, IonModal, ClientBookingModalComponent],
  templateUrl: './client-shop.page.html',
  styleUrls: ['./client-shop.page.scss'],
})
export class ClientShopPage {
  readonly thumbnailUrl = thumbnailUrl;
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private appToast = inject(AppToastService);
  private nativeShare = inject(NativeShareService);
  store = inject(BarbershopStoreService);

  shopId = signal<string>('');
  activeTab = signal<'services' | 'team' | 'portfolio' | 'store' | 'reviews'>('services');
  isBookingOpen = signal(false);
  bookingBarberId = signal<string | null>(null);
  isGalleryOpen = signal(false);
  galleryIndex = signal(0);
  isLoadingReviews = signal(false);
  isLoadingStore = signal(false);

  shop = computed<ShopItem | null>(() => this.store.getShopById(this.shopId()));
  verticalCopy = computed(() => getVerticalCopy(this.shop()?.businessType));
  barbers = computed<BarberProfile[]>(() =>
    this.store.barbers().filter((b) => b.shopId === this.shopId())
  );

  photos = computed<string[]>(() => this.shop()?.photos ?? []);
  hasActiveStore = computed(() => this.store.shopHasActiveStore(this.shopId()));
  storePreviewProducts = computed<ProductItem[]>(() =>
    this.store.getActiveProductsForShop(this.shopId()).filter((p) => p.active && p.stockQty > 0).slice(0, 6)
  );
  reviews = computed<PublicShopReview[]>(() => this.store.shopReviewsByShop()[this.shopId()] ?? []);
  portfolio = computed(() => this.store.getPortfolioForShop(this.shopId()));

  shopStatus = computed(() => {
    const s = this.shop();
    if (!s) return { isOpen: false, label: 'Cerrado' };
    const ov = findActiveScheduleOverride(s.scheduleOverrides);
    const isOpen = s.isOpen && isOpenNow(s.workingHours, new Date(), s.scheduleOverrides);
    const label = ov
      ? ov.isClosed
        ? `Cerrado${ov.reason ? ' · ' + ov.reason : ''}`
        : `Horario especial${ov.reason ? ' · ' + ov.reason : ''}`
      : isOpen
        ? 'Abierto'
        : 'Cerrado';
    return { isOpen, label };
  });

  ratingSummary = computed(() => {
    const list = this.reviews();
    if (list.length > 0) {
      const avg = list.reduce((sum, r) => sum + r.rating, 0) / list.length;
      return { avg: avg.toFixed(1), count: list.length };
    }
    const barbers = this.barbers();
    const totalReviews = barbers.reduce((sum, b) => sum + (b.reviewCount || 0), 0);
    const avg = barbers.length
      ? barbers.reduce((sum, b) => sum + (b.rating || 5), 0) / barbers.length
      : 5;
    return { avg: avg.toFixed(1), count: totalReviews };
  });

  groupedServices = computed<Array<{ category: string; items: Array<ServiceItem & { barberId: string; barberName: string }> }>>(() => {
    const map = new Map<string, Array<ServiceItem & { barberId: string; barberName: string }>>();
    const seen = new Set<string>();
    for (const barber of this.barbers()) {
      for (const srv of barber.services) {
        if (!srv.active || srv.deletedAt) continue;
        const key = `${srv.name.trim().toLowerCase()}::${srv.priceDop}::${srv.durationMinutes}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const category = srv.category?.trim() || 'Servicios';
        const list = map.get(category) ?? [];
        list.push({ ...srv, barberId: barber.id, barberName: barber.name });
        map.set(category, list);
      }
    }
    return [...map.entries()].map(([category, items]) => ({ category, items }));
  });

  ionViewWillEnter(): void {
    const id = this.route.snapshot.paramMap.get('shopId') ?? '';
    this.shopId.set(id);
    if (id) {
      void this.store.loadStorefrontSummaries();
      void this.loadReviews();
      void this.loadStore();
    }
  }

  async selectTab(tab: 'services' | 'team' | 'portfolio' | 'store' | 'reviews'): Promise<void> {
    this.activeTab.set(tab);
    if (tab === 'portfolio' && this.portfolio().length === 0) {
      await this.store.loadShopPortfolio(this.shopId());
    }
    if (tab === 'reviews' && this.reviews().length === 0) {
      await this.loadReviews();
    }
    if (tab === 'store' && this.storePreviewProducts().length === 0) {
      await this.loadStore();
    }
  }

  serviceImage(srv: ServiceItem): string {
    return srv.imageUrl || getPresetImageUrl(srv.presetKey);
  }

  servicePrice(srv: ServiceItem): string {
    return formatServicePrice(srv.priceDop, srv.priceType);
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  barberWaitLabel(barberId: string): string {
    const info = this.store.estimateBarberWaitInfo(barberId);
    if (!this.shopStatus().isOpen) return 'Agenda próximo día';
    return info.queueCount === 0 ? 'Disponible ahora' : `~${info.waitMinutes} min · ${info.queueCount} en fila`;
  }

  openBooking(barberId?: string): void {
    const target = barberId ?? this.barbers()[0]?.id ?? null;
    if (!target) return;
    this.bookingBarberId.set(target);
    this.isBookingOpen.set(true);
  }

  closeBooking(): void {
    this.isBookingOpen.set(false);
    this.bookingBarberId.set(null);
  }

  onBooked(): void {
    this.closeBooking();
    void this.router.navigateByUrl('/client/home');
  }

  openStorefront(): void {
    if (!this.shopId()) return;
    void this.router.navigate(['/client/store', this.shopId()]);
  }

  openGallery(index: number): void {
    if (!this.photos().length) return;
    this.galleryIndex.set(index);
    this.isGalleryOpen.set(true);
  }

  stepGallery(delta: number): void {
    const total = this.photos().length;
    if (total <= 1) return;
    this.galleryIndex.set((this.galleryIndex() + delta + total) % total);
  }

  openMap(): void {
    const s = this.shop();
    if (!s) return;
    window.open(`https://www.google.com/maps/search/?api=1&query=${s.latitude},${s.longitude}`, '_blank', 'noopener,noreferrer');
  }

  async shareShop(): Promise<void> {
    const s = this.shop();
    if (!s) return;
    const url = buildShopProfileShareUrl(s.id);
    const shared = await this.nativeShare.share({
      title: s.name,
      text: `Mira los servicios y horarios de ${s.name} en Ponte Jevi`,
      url,
    });
    if (!shared) {
      await this.appToast.show('Enlace copiado');
    }
  }

  reviewDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  private async loadReviews(): Promise<void> {
    if (!this.shopId()) return;
    this.isLoadingReviews.set(true);
    try {
      await this.store.loadShopPublicReviews(this.shopId());
    } finally {
      this.isLoadingReviews.set(false);
    }
  }

  private async loadStore(): Promise<void> {
    if (!this.shopId()) return;
    this.isLoadingStore.set(true);
    try {
      await this.store.loadShopStorefront(this.shopId());
    } finally {
      this.isLoadingStore.set(false);
    }
  }
}
