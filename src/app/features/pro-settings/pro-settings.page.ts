import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon, IonModal, ToastController } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import { PlanTier, PlanTrack, getPlansByTrack } from '../../core/models/barber.model';
import { buildBarberShareUrl, buildQrSvgDataUrl } from '../../core/models/qr.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { EmailChangeCardComponent } from '../../shared/components/email-change-card/email-change-card.component';

@Component({
  selector: 'app-pro-settings',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    IonContent,
    IonIcon,
    IonModal,
    EmailChangeCardComponent,
  ],
  templateUrl: './pro-settings.page.html',
  styleUrls: ['./pro-settings.page.scss'],
})
export class ProSettingsPage implements OnInit {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  store = inject(BarbershopStoreService);

  planTrack = signal<PlanTrack>('barber');
  isQrModalOpen = signal(false);

  name = '';
  specialty = '';

  currentPlan = computed(() => this.store.currentPlanDefinition());
  plansForTrack = computed(() => getPlansByTrack(this.planTrack()));
  barber = computed(() => this.store.currentBarberProfile());

  shareUrl = computed(() => {
    const id = this.barber()?.id ?? this.store.currentOwnerBarbers()[0]?.id ?? '';
    return id ? buildBarberShareUrl(id, true) : '';
  });

  qrSvgDataUrl = computed(() => {
    const url = this.shareUrl();
    return url ? buildQrSvgDataUrl(url, { quietZone: 4 }) : '';
  });

  async copyShareLink(): Promise<void> {
    const url = this.shareUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      await this.toast('Enlace copiado');
    } catch {
      await this.toast(url);
    }
  }

  async shareQrLink(): Promise<void> {
    const url = this.shareUrl();
    if (!url) return;
    const title = this.barber()?.name || 'Ponte Jevi RD';
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Reserva con ${title}`,
          text: `Agenda tu turno en Ponte Jevi RD con ${title}`,
          url,
        });
        return;
      } catch {
        // User cancelled or unsupported
      }
    }
    await this.copyShareLink();
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  ngOnInit(): void {
    const b = this.barber();
    if (b) {
      this.name = b.name;
      this.specialty = b.specialty;
    } else {
      this.name = this.store.currentUser()?.name ?? '';
    }
    this.planTrack.set(this.currentPlan().track);
  }

  async saveSettings(): Promise<void> {
    const b = this.barber();
    if (b) {
      this.store.updateBarberProfile({
        barberId: b.id,
        name: this.name,
        specialty: this.specialty,
      });
    }
    await this.toast('Perfil actualizado');
  }

  async choosePlan(tier: PlanTier): Promise<void> {
    const res = this.store.switchPlanTier(tier, this.barber()?.shopName);
    if (res.ok) {
      await this.toast(`Plan actualizado a ${this.store.currentPlanDefinition().name}`);
    }
  }

  async logout(): Promise<void> {
    this.store.logout();
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({ message, duration: 2200, position: 'top', color: 'dark' });
    await t.present();
  }
}
