import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import {
  PaymentMethod,
  ProductCategoryItem,
  ProductItem,
  ShopItem,
} from '../../core/models/barber.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { thumbnailUrl } from '../../core/services/supabase.service';

@Component({
  selector: 'app-client-store',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon, IonModal],
  templateUrl: './client-store.page.html',
  styleUrls: ['./client-store.page.scss'],
})
export class ClientStorePage {
  readonly thumbnailUrl = thumbnailUrl;
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private appToast = inject(AppToastService);
  store = inject(BarbershopStoreService);

  shopId = signal<string>('');
  selectedCategoryId = signal<string>('all');
  search = signal('');
  isLoading = signal(false);
  isCheckoutOpen = signal(false);
  isSubmitting = signal(false);
  checkoutError = signal('');

  cart = signal<Record<string, number>>({});
  paymentMethod = signal<PaymentMethod>('cash');
  clientNote = '';

  galleryProduct = signal<ProductItem | null>(null);
  galleryIndex = signal(0);

  shop = computed<ShopItem | null>(() => this.store.getShopById(this.shopId()));
  categories = computed<ProductCategoryItem[]>(() =>
    this.store.getCategoriesForShop(this.shopId())
  );
  allProducts = computed<ProductItem[]>(() =>
    this.store.getActiveProductsForShop(this.shopId()).filter((p) => p.active)
  );

  filteredProducts = computed<ProductItem[]>(() => {
    const cat = this.selectedCategoryId();
    const q = this.search().trim().toLowerCase();
    return this.allProducts().filter((p) => {
      if (cat !== 'all' && p.categoryId !== cat) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  cartLines = computed(() => {
    const map = this.cart();
    const list: Array<{ product: ProductItem; qty: number; subtotalDop: number }> = [];
    for (const p of this.allProducts()) {
      const qty = Math.min(p.stockQty, map[p.id] ?? 0);
      if (qty > 0) {
        list.push({ product: p, qty, subtotalDop: qty * p.priceDop });
      }
    }
    return list;
  });

  cartCount = computed(() => this.cartLines().reduce((sum, l) => sum + l.qty, 0));
  cartTotalDop = computed(() => this.cartLines().reduce((sum, l) => sum + l.subtotalDop, 0));

  async ionViewWillEnter(): Promise<void> {
    const id = this.route.snapshot.paramMap.get('shopId') ?? '';
    this.shopId.set(id);
    if (!id) return;
    this.isLoading.set(true);
    try {
      await this.store.loadShopStorefront(id);
    } finally {
      this.isLoading.set(false);
    }
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  productCover(p: ProductItem): string {
    return p.photos?.[0] || p.imageUrl || '';
  }

  productPhotos(p: ProductItem): string[] {
    if (p.photos?.length) return p.photos;
    return p.imageUrl ? [p.imageUrl] : [];
  }

  categoryName(catId: string): string {
    return this.categories().find((c) => c.id === catId)?.name ?? 'General';
  }

  qtyInCart(productId: string): number {
    return this.cart()[productId] ?? 0;
  }

  increment(p: ProductItem): void {
    if (p.stockQty <= 0) return;
    this.cart.update((current) => {
      const next = Math.min(p.stockQty, 25, (current[p.id] ?? 0) + 1);
      return { ...current, [p.id]: next };
    });
  }

  decrement(p: ProductItem): void {
    this.cart.update((current) => {
      const next = Math.max(0, (current[p.id] ?? 0) - 1);
      if (next === 0) {
        const copy = { ...current };
        delete copy[p.id];
        return copy;
      }
      return { ...current, [p.id]: next };
    });
  }

  openGallery(p: ProductItem): void {
    if (!this.productPhotos(p).length) return;
    this.galleryProduct.set(p);
    this.galleryIndex.set(0);
  }

  stepGallery(delta: number): void {
    const p = this.galleryProduct();
    if (!p) return;
    const total = this.productPhotos(p).length;
    if (total <= 1) return;
    this.galleryIndex.set((this.galleryIndex() + delta + total) % total);
  }

  openCheckout(): void {
    if (this.cartCount() === 0) return;
    this.checkoutError.set('');
    this.isCheckoutOpen.set(true);
  }

  async submitOrder(): Promise<void> {
    if (this.isSubmitting() || this.cartLines().length === 0) return;
    this.checkoutError.set('');
    this.isSubmitting.set(true);
    try {
      const res = await this.store.createStoreOrder({
        shopId: this.shopId(),
        items: this.cartLines().map((line) => ({ productId: line.product.id, qty: line.qty })),
        paymentMethod: this.paymentMethod(),
        clientNote: this.clientNote.trim() || undefined,
      });
      if (!res.ok || !res.order) {
        this.checkoutError.set(res.error || 'No se pudo confirmar tu pedido.');
        return;
      }
      this.cart.set({});
      this.clientNote = '';
      this.isCheckoutOpen.set(false);
      await this.appToast.show(
        res.order.paymentMethod === 'transfer'
          ? `Pedido ${res.order.orderCode} reservado. Sube tu comprobante en Inicio.`
          : `Pedido ${res.order.orderCode} reservado para recoger en ${res.order.shopName}.`
      );
      await this.router.navigateByUrl('/client/home');
    } finally {
      this.isSubmitting.set(false);
    }
  }
}
