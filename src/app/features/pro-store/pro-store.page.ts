import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AlertController, IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import { MAX_PRODUCT_PHOTOS, ProductItem } from '../../core/models/barber.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { SubscriptionService } from '../../core/services/subscription.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { SubscriptionPaywallGateComponent } from '../../shared/components/subscription-paywall-gate/subscription-paywall-gate.component';

@Component({
  selector: 'app-pro-store',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon, IonModal, SubscriptionPaywallGateComponent],
  templateUrl: './pro-store.page.html',
  styleUrls: ['./pro-store.page.scss'],
})
export class ProStorePage implements OnInit {
  private router = inject(Router);
  private appToast = inject(AppToastService);
  private alertCtrl = inject(AlertController);
  private supabase = inject(SupabaseService);
  store = inject(BarbershopStoreService);
  subscription = inject(SubscriptionService);

  readonly maxProductPhotos = MAX_PRODUCT_PHOTOS;
  selectedCategoryId = signal<string>('uncategorized');
  isProductModalOpen = signal(false);
  isCategoryModalOpen = signal(false);
  isQuickSaleModalOpen = signal(false);
  isGalleryOpen = signal(false);
  galleryProduct = signal<ProductItem | null>(null);
  galleryIndex = signal(0);
  editingProductId = signal<string | null>(null);
  private productSnapshot = '';
  private allowProductDismiss = false;

  saleProductId = '';
  saleQty = 1;

  prodName = '';
  prodCategoryId = '';
  prodCategoryInput = '';
  prodPrice = 450;
  prodStock = 10;
  prodLowThreshold = 3;
  prodPhotos: string[] = [];
  newCategoryName = '';

  plan = computed(() => this.store.currentPlanDefinition());
  categories = computed(() => this.store.ownerProductCategories());
  private validCategoryIds = computed(() => new Set(this.categories().map((c) => c.id)));
  uncategorizedCount = computed(() => {
    const valid = this.validCategoryIds();
    return this.store.ownerProducts().filter((p) => !p.categoryId || !valid.has(p.categoryId)).length;
  });
  products = computed(() => {
    const cat = this.selectedCategoryId();
    const valid = this.validCategoryIds();
    return this.store
      .ownerProducts()
      .filter((p) => {
        if (cat === 'low_stock') {
          return p.stockQty <= p.lowStockThreshold;
        }
        return cat === 'uncategorized'
          ? !p.categoryId || !valid.has(p.categoryId)
          : p.categoryId === cat;
      });
  });
  inStockProducts = computed(() =>
    this.store.ownerProducts().filter((p) => p.active && p.stockQty > 0)
  );
  selectedSaleProduct = computed<ProductItem | null>(
    () => this.inStockProducts().find((p) => p.id === this.saleProductId) ?? null
  );
  lowStockCount = computed(
    () => this.store.ownerProducts().filter((p) => p.stockQty <= p.lowStockThreshold).length
  );
  monthlyProductSalesDop = computed(() => {
    const cutoff = Date.now() - 30 * 86_400_000;
    return this.store
      .ownerAllAppointments()
      .filter(
        (a) =>
          a.status === 'completed' &&
          Date.parse(a.completedAt || a.createdAt) >= cutoff
      )
      .reduce((acc, a) => acc + (a.productsTotalDop || 0), 0);
  });

  ngOnInit(): void {
    if (this.uncategorizedCount() === 0 && this.categories().length > 0) {
      const firstPopulated = this.categories().find((c) => this.countInCategory(c.id) > 0);
      this.selectedCategoryId.set(firstPopulated?.id ?? this.categories()[0].id);
    }
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  categoryName(catId: string): string {
    return this.categories().find((c) => c.id === catId)?.name ?? 'Sin categoría';
  }

  countInCategory(catId: string): number {
    return this.store.ownerProducts().filter((p) => p.categoryId === catId).length;
  }

  productCover(product: ProductItem): string {
    return product.photos?.[0] || product.imageUrl || '';
  }

  productPhotoCount(product: ProductItem): number {
    if (product.photos?.length) return product.photos.length;
    return product.imageUrl ? 1 : 0;
  }

  selectModalCategory(catId: string): void {
    this.prodCategoryId = catId;
    this.prodCategoryInput = '';
  }

  openNewCategory(): void {
    this.newCategoryName = '';
    this.isCategoryModalOpen.set(true);
  }

  async saveCategory(): Promise<void> {
    const res = this.store.addProductCategory(this.newCategoryName);
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo crear la categoría');
      return;
    }
    this.isCategoryModalOpen.set(false);
    if (res.category) {
      this.selectedCategoryId.set(res.category.id);
    }
    await this.toast(`Categoría "${res.category?.name}" lista`);
  }

  openNewProduct(): void {
    this.editingProductId.set(null);
    this.prodName = '';
    const activeCat = this.selectedCategoryId();
    this.prodCategoryId =
      activeCat !== 'uncategorized' && activeCat !== 'low_stock' ? activeCat : '';
    this.prodCategoryInput = '';
    this.prodPrice = 450;
    this.prodStock = 10;
    this.prodLowThreshold = 3;
    this.prodPhotos = [];
    this.allowProductDismiss = false;
    this.captureProductSnapshot();
    this.isProductModalOpen.set(true);
  }

  openEditProduct(product: ProductItem): void {
    this.editingProductId.set(product.id);
    this.prodName = product.name;
    this.prodCategoryId = this.validCategoryIds().has(product.categoryId) ? product.categoryId : '';
    this.prodCategoryInput = '';
    this.prodPrice = product.priceDop;
    this.prodStock = product.stockQty;
    this.prodLowThreshold = product.lowStockThreshold;
    this.prodPhotos = product.photos?.length
      ? [...product.photos].slice(0, this.maxProductPhotos)
      : product.imageUrl
        ? [product.imageUrl]
        : [];
    this.allowProductDismiss = false;
    this.captureProductSnapshot();
    this.isProductModalOpen.set(true);
  }

  private captureProductSnapshot(): void {
    this.productSnapshot = JSON.stringify({
      name: this.prodName.trim(),
      catId: this.prodCategoryId,
      catIn: this.prodCategoryInput.trim(),
      price: Number(this.prodPrice),
      stock: Number(this.prodStock),
      photos: this.prodPhotos,
    });
  }

  isProductDirty(): boolean {
    const current = JSON.stringify({
      name: this.prodName.trim(),
      catId: this.prodCategoryId,
      catIn: this.prodCategoryInput.trim(),
      price: Number(this.prodPrice),
      stock: Number(this.prodStock),
      photos: this.prodPhotos,
    });
    return current !== this.productSnapshot;
  }

  readonly canDismissProductModal = async (): Promise<boolean> => {
    if (this.allowProductDismiss || !this.isProductDirty()) {
      this.allowProductDismiss = false;
      return true;
    }
    return this.confirmDiscardOrSaveProduct();
  };

  async requestCloseProductModal(): Promise<void> {
    const ok = await this.canDismissProductModal();
    if (ok) {
      this.allowProductDismiss = true;
      this.isProductModalOpen.set(false);
    }
  }

  private async confirmDiscardOrSaveProduct(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      void this.alertCtrl
        .create({
          header: 'Tienes cambios sin guardar',
          message: '¿Deseas guardar los cambios del producto o descartarlos?',
          buttons: [
            {
              text: 'Seguir editando',
              role: 'cancel',
              handler: () => resolve(false),
            },
            {
              text: 'Cancelar cambios',
              role: 'destructive',
              handler: () => {
                this.allowProductDismiss = true;
                resolve(true);
              },
            },
            {
              text: 'Guardar',
              handler: () => {
                this.allowProductDismiss = true;
                void this.saveProduct();
                resolve(true);
              },
            },
          ],
        })
        .then((alert) => alert.present());
    });
  }

  async onFilePicked(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    const ownerId = this.store.currentUser()?.id;
    if (files.length === 0 || !ownerId) {
      input.value = '';
      return;
    }

    const remaining = Math.max(0, this.maxProductPhotos - this.prodPhotos.length);
    if (remaining === 0) {
      input.value = '';
      await this.toast(`Máximo ${this.maxProductPhotos} fotos por producto`);
      return;
    }

    if (files.length > remaining) {
      await this.toast(`Solo se agregarán ${remaining} foto(s) (máximo ${this.maxProductPhotos})`);
    }

    try {
      for (const file of files.slice(0, remaining)) {
        const url = await this.supabase.uploadShopImage(ownerId, file);
        this.prodPhotos = [...this.prodPhotos, url].slice(0, this.maxProductPhotos);
      }
    } catch {
      await this.toast('No se pudo cargar una o más fotos del producto');
    } finally {
      input.value = '';
    }
  }

  removeProductPhoto(index: number): void {
    this.prodPhotos = this.prodPhotos.filter((_, idx) => idx !== index);
  }

  async saveProduct(): Promise<void> {
    let catId = this.prodCategoryId;
    const typedCategory = this.prodCategoryInput.trim();
    if (typedCategory) {
      const existing = this.categories().find(
        (c) => c.name.trim().toLowerCase() === typedCategory.toLowerCase()
      );
      if (existing) {
        catId = existing.id;
      } else {
        const catRes = this.store.addProductCategory(typedCategory);
        if (!catRes.ok) {
          await this.toast(catRes.error ?? 'No se pudo crear la categoría');
          return;
        }
        catId = catRes.category?.id ?? '';
      }
    }

    const photos = this.prodPhotos.slice(0, this.maxProductPhotos);
    const editingId = this.editingProductId();
    if (editingId) {
      this.store.updateProduct(editingId, {
        name: this.prodName.trim(),
        categoryId: catId,
        priceDop: this.prodPrice,
        stockQty: this.prodStock,
        lowStockThreshold: this.prodLowThreshold,
        photos,
        imageUrl: photos[0] || undefined,
      });
      this.selectedCategoryId.set(catId || 'uncategorized');
      this.allowProductDismiss = true;
      this.isProductModalOpen.set(false);
      await this.toast('Producto actualizado');
      return;
    }

    const res = this.store.addProduct({
      name: this.prodName,
      categoryId: catId,
      priceDop: this.prodPrice,
      stockQty: this.prodStock,
      lowStockThreshold: this.prodLowThreshold,
      photos,
      imageUrl: photos[0] || undefined,
    });
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo guardar el producto');
      return;
    }
    this.selectedCategoryId.set(catId || 'uncategorized');
    this.allowProductDismiss = true;
    this.isProductModalOpen.set(false);
    await this.toast('Producto agregado a la tienda');
  }

  async quickSale(product: ProductItem): Promise<void> {
    const res = this.store.recordQuickProductSale(product.id, 1);
    if (!res.ok) {
      await this.toast(res.error ?? 'Producto agotado');
      return;
    }
    await this.toast(`Venta registrada: ${product.name} · ${formatDop(product.priceDop)}`);
  }

  openQuickSaleModal(): void {
    const list = this.inStockProducts();
    if (list.length === 0) {
      void this.toast('No hay productos disponibles para vender.');
      return;
    }
    this.saleProductId = list[0].id;
    this.saleQty = 1;
    this.isQuickSaleModalOpen.set(true);
  }

  quickSaleTotalDop(): number {
    const prod = this.selectedSaleProduct();
    if (!prod) return 0;
    const qty = Math.max(1, Math.round(Number(this.saleQty) || 1));
    return prod.priceDop * qty;
  }

  async confirmQuickSale(): Promise<void> {
    const prod = this.selectedSaleProduct();
    if (!prod) return;
    const qty = Math.max(1, Math.min(prod.stockQty, Math.round(Number(this.saleQty) || 1)));
    const res = this.store.recordQuickProductSale(prod.id, qty);
    if (!res.ok) {
      await this.toast(res.error ?? 'No se pudo registrar la venta');
      return;
    }
    this.isQuickSaleModalOpen.set(false);
    await this.toast(`Venta: ${qty}× ${prod.name} · ${formatDop(prod.priceDop * qty)}`);
  }

  async restockProduct(product: ProductItem, delta = 5): Promise<void> {
    this.store.updateProduct(product.id, { stockQty: product.stockQty + delta });
    await this.toast(`Inventario actualizado: ${product.name} (${product.stockQty + delta})`);
  }

  async deleteProduct(product: ProductItem): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: '¿Eliminar producto?',
      message: `Se eliminará "${product.name}" de tu tienda.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            this.store.deleteProduct(product.id);
            void this.toast('Producto eliminado');
          },
        },
      ],
    });
    await alert.present();
  }

  async unlockStore(): Promise<void> {
    const nextTier = this.store.currentRole() === 'shop_owner' ? 'shop_pro' : 'barber_store';
    await this.router.navigate(['/pro/settings'], { queryParams: { upgrade: nextTier } });
  }

  openGallery(product: ProductItem): void {
    const photos = this.galleryPhotosOf(product);
    if (!photos.length) return;
    this.galleryProduct.set(product);
    this.galleryIndex.set(0);
    this.isGalleryOpen.set(true);
  }

  galleryPhotosOf(product: ProductItem | null): string[] {
    if (!product) return [];
    if (product.photos?.length) return product.photos;
    return product.imageUrl ? [product.imageUrl] : [];
  }

  stepGallery(delta: number): void {
    const photos = this.galleryPhotosOf(this.galleryProduct());
    if (photos.length <= 1) return;
    this.galleryIndex.update((i) => (i + delta + photos.length) % photos.length);
  }

  openPlans(): void {
    void this.router.navigateByUrl('/pro/settings');
  }

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message);
  }
}
