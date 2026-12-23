import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon, ToastController } from '@ionic/angular/standalone';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';

@Component({
  selector: 'app-pro-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon],
  templateUrl: './pro-settings.page.html',
  styleUrls: ['./pro-settings.page.scss'],
})
export class ProSettingsPage implements OnInit {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  store = inject(BarbershopStoreService);

  name = '';
  shopName = '';
  specialty = '';
  district = '';
  workingHours = '';

  isFreePlan = computed(() => this.store.currentPlanTier() === 'free');
  barber = computed(() => this.store.currentBarberProfile());

  ngOnInit(): void {
    const b = this.barber();
    if (b) {
      this.name = b.name;
      this.shopName = b.shopName;
      this.specialty = b.specialty;
      this.district = b.district;
      this.workingHours = b.workingHours;
    }
  }

  async saveSettings(): Promise<void> {
    const b = this.barber();
    if (b) {
      this.store.updateBarberProfile({
        barberId: b.id,
        name: this.name,
        shopName: this.shopName,
        specialty: this.specialty,
        district: this.district,
        workingHours: this.workingHours,
      });
    }
    const t = await this.toastCtrl.create({
      message: 'Perfil del negocio guardado',
      duration: 2000,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }

  async upgrade(): Promise<void> {
    const res = this.store.upgradeBarberToBarbershop(this.shopName);
    if (res.ok) {
      const t = await this.toastCtrl.create({
        message: 'Plan actualizado a Barbería',
        duration: 2200,
        position: 'top',
        color: 'dark',
      });
      await t.present();
      await this.router.navigateByUrl('/pro/manage', { replaceUrl: true });
    }
  }

  async logout(): Promise<void> {
    this.store.logout();
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
  }
}
