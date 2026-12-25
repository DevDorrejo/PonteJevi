import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonIcon } from '@ionic/angular/standalone';
import { SubscriptionService } from '../../../core/services/subscription.service';

@Component({
  selector: 'app-subscription-paywall-gate',
  standalone: true,
  imports: [CommonModule, RouterLink, IonIcon],
  template: `
    <section class="pj-paywall-gate" role="alert">
      <div class="pj-pw-icon">
        <ion-icon name="lock-closed-outline" aria-hidden="true"></ion-icon>
      </div>
      <span class="pj-pw-kicker">CUENTA PAUSADA · SUSCRIPCIÓN VENCIDA</span>
      <h2>Activa tu plan para continuar</h2>
      <p>
        Tu mes gratis o suscripción ha vencido. Todos tus clientes, citas, cortes y reportes
        están guardados de forma segura y se reactivarán al instante cuando confirmemos tu pago.
      </p>
      @if (sub.health().eligibleForFoundingPromo) {
        <div class="pj-pw-promo">
          Oferta Fundadores: {{ sub.settings().promoDiscountPct }}% de descuento permanente en planes mensuales.
        </div>
      }
      <a routerLink="/pro/settings" class="pj-pw-cta">
        Ver planes y activar
      </a>
    </section>
  `,
  styles: [
    `
      .pj-paywall-gate {
        max-width: 460px;
        margin: 48px auto;
        padding: 28px 22px;
        border-radius: 20px;
        background: #17181c;
        border: 1px solid rgba(226, 109, 109, 0.45);
        text-align: center;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
      }

      .pj-pw-icon {
        width: 58px;
        height: 58px;
        border-radius: 999px;
        display: grid;
        place-items: center;
        background: rgba(226, 109, 109, 0.14);
        color: #f08a8a;
        font-size: 1.7rem;
      }

      .pj-pw-kicker {
        font-size: 0.7rem;
        font-weight: 800;
        letter-spacing: 0.08em;
        color: #f08a8a;
      }

      .pj-paywall-gate h2 {
        margin: 0;
        font-size: 1.25rem;
        font-weight: 800;
        color: var(--pj-text);
      }

      .pj-paywall-gate p {
        margin: 0;
        font-size: 0.88rem;
        line-height: 1.45;
        color: var(--pj-muted);
      }

      .pj-pw-promo {
        padding: 8px 12px;
        border-radius: 10px;
        background: rgba(83, 198, 134, 0.14);
        border: 1px solid rgba(83, 198, 134, 0.4);
        color: #7ee2aa;
        font-size: 0.8rem;
        font-weight: 700;
      }

      .pj-pw-cta {
        margin-top: 6px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        height: 46px;
        padding: 0 24px;
        border-radius: 12px;
        background: var(--pj-gold);
        color: #121212;
        font-weight: 800;
        font-size: 0.92rem;
        text-decoration: none;
      }
    `,
  ],
})
export class SubscriptionPaywallGateComponent {
  sub = inject(SubscriptionService);
}
