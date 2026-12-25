import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon, IonModal } from '@ionic/angular/standalone';
import { formatDop } from '../../core/models/analytics.model';
import { PlanTier, PlanTrack, getPlansByTrack } from '../../core/models/barber.model';
import {
  formatPhoneNumber,
  isValidPhoneNumber,
  splitPhoneWithCountry,
} from '../../core/models/phone.model';
import { buildBarberShareUrl, buildQrSvgDataUrl } from '../../core/models/qr.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { NativeShareService } from '../../core/services/native-share.service';
import { EmailChangeCardComponent } from '../../shared/components/email-change-card/email-change-card.component';
import { SuperAdminModeCardComponent } from '../../shared/components/super-admin-mode-card/super-admin-mode-card.component';
import { PhoneMaskDirective } from '../../shared/directives/phone-mask.directive';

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
    SuperAdminModeCardComponent,
    PhoneMaskDirective,
  ],
  templateUrl: './pro-settings.page.html',
  styleUrls: ['./pro-settings.page.scss'],
})
export class ProSettingsPage implements OnInit {
  private router = inject(Router);
  private appToast = inject(AppToastService);
  private nativeShare = inject(NativeShareService);
  store = inject(BarbershopStoreService);

  planTrack = signal<PlanTrack>('barber');
  isQrModalOpen = signal(false);

  name = '';
  phone = '';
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
    const title = this.barber()?.name || 'Ponte Jevi';
    const result = await this.nativeShare.share({
      title: `Reserva con ${title}`,
      text: `Agenda tu turno en Ponte Jevi con ${title}`,
      url,
    });
    if (result === 'copied') {
      await this.toast('Enlace copiado');
    }
  }

  toggleLoyalty(): void {
    const next = !this.store.isLoyaltyEnabledForOwner();
    this.store.toggleOwnerLoyaltyEnabled(next);
    void this.toast(next ? 'Fidelidad activada (corte gratis cada 9)' : 'Fidelidad desactivada');
  }

  money(amount: number): string {
    return formatDop(amount);
  }

  ngOnInit(): void {
    const user = this.store.currentUser();
    const b = this.barber();
    if (b) {
      this.name = b.name;
      this.specialty = b.specialty;
    } else {
      this.name = user?.name ?? '';
    }
    this.phone = formatPhoneNumber(user?.phone ?? '');
    this.planTrack.set(this.currentPlan().track);
  }

  async saveSettings(): Promise<void> {
    const split = splitPhoneWithCountry(this.phone);
    if (!isValidPhoneNumber(split.localNumber, split.dialCode)) {
      await this.toast('El teléfono es obligatorio (10 dígitos).');
      return;
    }
    this.phone = formatPhoneNumber(this.phone);
    this.store.updateClientProfile({ name: this.name, phone: this.phone });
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
    await this.appToast.show(message);
  }
}
