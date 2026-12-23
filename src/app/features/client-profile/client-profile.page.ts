import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon, ToastController } from '@ionic/angular/standalone';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';

@Component({
  selector: 'app-client-profile',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IonContent, IonIcon],
  templateUrl: './client-profile.page.html',
  styleUrls: ['./client-profile.page.scss'],
})
export class ClientProfilePage implements OnInit {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  store = inject(BarbershopStoreService);

  name = '';
  phone = '';
  preferredCutNote = '';
  trustedBarberId: string | null = null;
  openTrustedCatalogFirst = true;

  trustedBarber = computed(() => this.store.getBarberById(this.trustedBarberId));

  ngOnInit(): void {
    const user = this.store.currentUser();
    if (user) {
      this.name = user.name;
      this.phone = user.phone ?? '';
      this.preferredCutNote = user.preferredCutNote ?? '';
      this.trustedBarberId = user.trustedBarberId ?? null;
      this.openTrustedCatalogFirst = user.openTrustedCatalogFirst ?? true;
    }
  }

  toggleOpenFirst(): void {
    this.openTrustedCatalogFirst = !this.openTrustedCatalogFirst;
    this.store.setOpenTrustedCatalogFirst(this.openTrustedCatalogFirst);
  }

  async saveProfile(): Promise<void> {
    this.store.updateClientProfile({
      name: this.name,
      phone: this.phone,
      preferredCutNote: this.preferredCutNote,
      trustedBarberId: this.trustedBarberId,
      openTrustedCatalogFirst: this.openTrustedCatalogFirst,
    });
    const t = await this.toastCtrl.create({
      message: 'Perfil actualizado',
      duration: 2000,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }

  async logout(): Promise<void> {
    this.store.logout();
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
  }
}
