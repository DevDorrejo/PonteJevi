import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Output, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { IonIcon } from '@ionic/angular/standalone';
import {
  PlanDefinition,
  PlanTier,
  UserRole,
  getPlansByTrack,
} from '../../../core/models/barber.model';
import { AppToastService } from '../../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../../core/services/barbershop-store.service';
import { SubscriptionService } from '../../../core/services/subscription.service';

@Component({
  selector: 'app-super-admin-mode-card',
  standalone: true,
  imports: [CommonModule, IonIcon],
  template: `
    @if (store.isSuperAdmin()) {
      <section class="pj-sa-card" aria-label="Cambio de modo Super Admin">
        <div class="pj-sa-head">
          <div class="pj-sa-badge">
            <ion-icon name="shield-checkmark-outline" aria-hidden="true"></ion-icon>
            <span>SUPER ADMIN · CAMBIO DE MODO</span>
          </div>
          <span class="pj-sa-active">{{ activeLabel() }}</span>
        </div>

        <div class="pj-sa-roles">
          <button
            type="button"
            class="pj-sa-role-btn"
            [class.active]="store.currentRole() === 'client'"
            (click)="selectMode('client')"
          >
            <ion-icon name="person-outline" aria-hidden="true"></ion-icon>
            <span>Cliente</span>
          </button>
          <button
            type="button"
            class="pj-sa-role-btn"
            [class.active]="store.currentRole() === 'barber'"
            (click)="selectMode('barber', defaultBarberTier())"
          >
            <ion-icon name="cut-outline" aria-hidden="true"></ion-icon>
            <span>Barbero</span>
          </button>
          <button
            type="button"
            class="pj-sa-role-btn"
            [class.active]="store.currentRole() === 'shop_owner'"
            (click)="selectMode('shop_owner', defaultShopTier())"
          >
            <ion-icon name="storefront-outline" aria-hidden="true"></ion-icon>
            <span>Barbería</span>
          </button>
        </div>

        <div class="pj-sa-group">
          <span class="pj-sa-kicker">PLANES BARBERO</span>
          <div class="pj-sa-plans">
            @for (plan of barberPlans; track plan.tier) {
              <button
                type="button"
                class="pj-sa-plan-chip"
                [class.active]="isPlanActive('barber', plan.tier)"
                (click)="selectMode('barber', plan.tier)"
              >
                {{ shortPlanName(plan) }}
              </button>
            }
          </div>
        </div>

        <div class="pj-sa-group">
          <span class="pj-sa-kicker">PLANES BARBERÍA</span>
          <div class="pj-sa-plans">
            @for (plan of shopPlans; track plan.tier) {
              <button
                type="button"
                class="pj-sa-plan-chip"
                [class.active]="isPlanActive('shop_owner', plan.tier)"
                (click)="selectMode('shop_owner', plan.tier)"
              >
                {{ shortPlanName(plan) }}
              </button>
            }
          </div>
        </div>

        <button type="button" class="pj-sa-billing-btn" (click)="openAdminBilling()">
          <span class="pj-sa-billing-left">
            <ion-icon name="wallet-outline" aria-hidden="true"></ion-icon>
            <span>Gestionar Suscripciones</span>
          </span>
          @if (subscription.adminPendingCount() > 0) {
            <span class="pj-sa-pending-badge">{{ subscription.adminPendingCount() }}</span>
          } @else {
            <ion-icon name="chevron-forward-outline" aria-hidden="true"></ion-icon>
          }
        </button>

        @if (!isNativePlatform) {
          <button type="button" class="pj-sa-billing-btn" (click)="openAdminConsole()">
            <span class="pj-sa-billing-left">
              <ion-icon name="server-outline" aria-hidden="true"></ion-icon>
              <span>Abrir Consola Admin</span>
            </span>
            <ion-icon name="chevron-forward-outline" aria-hidden="true"></ion-icon>
          </button>
        }
      </section>
    }
  `,
  styles: [
    `
      .pj-sa-card {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 14px;
        border-radius: 16px;
        background: linear-gradient(160deg, rgba(218, 185, 120, 0.12), rgba(20, 21, 24, 0.96));
        border: 1px solid rgba(218, 185, 120, 0.42);
      }

      .pj-sa-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }

      .pj-sa-badge {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        color: var(--pj-gold);
        font-size: 0.72rem;
        font-weight: 800;
        letter-spacing: 0.06em;
      }

      .pj-sa-badge ion-icon {
        font-size: 0.96rem;
      }

      .pj-sa-active {
        font-size: 0.72rem;
        font-weight: 800;
        padding: 3px 9px;
        border-radius: 999px;
        background: rgba(218, 185, 120, 0.18);
        color: var(--pj-gold);
      }

      .pj-sa-roles {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }

      .pj-sa-role-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 40px;
        padding: 0 8px;
        border-radius: 11px;
        border: 1px solid var(--pj-line);
        background: rgba(16, 17, 19, 0.85);
        color: var(--pj-text);
        font-size: 0.8rem;
        font-weight: 700;
        cursor: pointer;
      }

      .pj-sa-role-btn.active {
        border-color: var(--pj-gold);
        background: rgba(218, 185, 120, 0.2);
        color: var(--pj-gold);
      }

      .pj-sa-group {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .pj-sa-kicker {
        font-size: 0.68rem;
        font-weight: 800;
        letter-spacing: 0.06em;
        color: var(--pj-muted);
      }

      .pj-sa-plans {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 6px;
      }

      .pj-sa-plan-chip {
        height: 34px;
        padding: 0 6px;
        border-radius: 9px;
        border: 1px solid var(--pj-line);
        background: rgba(16, 17, 19, 0.72);
        color: var(--pj-muted);
        font-size: 0.72rem;
        font-weight: 700;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        cursor: pointer;
      }

      .pj-sa-plan-chip.active {
        border-color: var(--pj-gold);
        background: var(--pj-gold);
        color: #121212;
        font-weight: 800;
      }

      .pj-sa-billing-btn {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        height: 40px;
        padding: 0 12px;
        border-radius: 11px;
        border: 1px solid rgba(218, 185, 120, 0.5);
        background: rgba(218, 185, 120, 0.14);
        color: var(--pj-gold);
        font-size: 0.8rem;
        font-weight: 800;
        cursor: pointer;
      }

      .pj-sa-billing-left {
        display: inline-flex;
        align-items: center;
        gap: 7px;
      }

      .pj-sa-pending-badge {
        min-width: 20px;
        height: 20px;
        padding: 0 6px;
        border-radius: 999px;
        background: #ff2d55;
        color: #fff;
        font-size: 0.7rem;
        font-weight: 800;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
    `,
  ],
})
export class SuperAdminModeCardComponent {
  @Output() modeSwitched = new EventEmitter<void>();

  private router = inject(Router);
  private appToast = inject(AppToastService);
  store = inject(BarbershopStoreService);
  subscription = inject(SubscriptionService);

  readonly isNativePlatform = Capacitor.isNativePlatform();

  async openAdminBilling(): Promise<void> {
    this.modeSwitched.emit();
    await this.router.navigateByUrl('/admin/subscriptions');
  }

  openAdminConsole(): void {
    this.modeSwitched.emit();
    window.open('https://admin.pontejevi.app', '_blank', 'noopener,noreferrer');
  }

  readonly barberPlans = getPlansByTrack('barber');
  readonly shopPlans = getPlansByTrack('barbershop');

  activeLabel = computed(() => {
    const role = this.store.currentRole();
    if (role === 'client') return 'Cliente';
    return `${role === 'shop_owner' ? 'Barbería' : 'Barbero'} · ${this.store.currentPlanDefinition().name}`;
  });

  defaultBarberTier = computed<PlanTier>(() => {
    const tier = this.store.currentPlanTier();
    return tier.startsWith('barber_') ? tier : 'barber_free';
  });

  defaultShopTier = computed<PlanTier>(() => {
    const tier = this.store.currentPlanTier();
    return tier.startsWith('shop_') ? tier : 'shop_pro';
  });

  isPlanActive(role: UserRole, tier: PlanTier): boolean {
    return this.store.currentRole() === role && this.store.currentPlanTier() === tier;
  }

  shortPlanName(plan: PlanDefinition): string {
    return plan.name.replace(/^Barbero\s+/i, '').replace(/^Barbería\s+/i, '');
  }

  async selectMode(role: UserRole, tier?: PlanTier): Promise<void> {
    const res = this.store.switchSuperAdminMode(role, tier);
    if (!res.ok) {
      await this.appToast.show(res.error ?? 'No se pudo cambiar de modo.');
      return;
    }
    const label =
      role === 'client'
        ? 'Cliente'
        : `${this.store.currentRole() === 'shop_owner' ? 'Barbería' : 'Barbero'} (${this.store.currentPlanDefinition().name})`;
    await this.appToast.show(`Modo activo: ${label}`);
    this.modeSwitched.emit();
    if (res.route) {
      await this.router.navigateByUrl(res.route, { replaceUrl: true });
    }
  }
}
