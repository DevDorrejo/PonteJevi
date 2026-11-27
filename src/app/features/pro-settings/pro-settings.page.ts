import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonContent,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonSegment,
  IonSegmentButton,
  MenuController,
  ToastController,
} from '@ionic/angular/standalone';
import { BarberKind, UserAccount } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';

@Component({
  selector: 'app-pro-settings',
  standalone: true,
  imports: [
    FormsModule,
    IonButton,
    IonCard,
    IonCardContent,
    IonContent,
    IonIcon,
    IonInput,
    IonItem,
    IonLabel,
    IonSegment,
    IonSegmentButton,
  ],
  templateUrl: './pro-settings.page.html',
  styleUrls: ['./pro-settings.page.scss'],
})
export class ProSettingsPage implements OnInit {
  store = inject(BarbershopStoreService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private menuCtrl = inject(MenuController);

  editName = '';
  editEmail = '';
  editShopName = '';
  editKind: BarberKind = 'barbershop';
  editDistrict = '';
  editSpecialty = '';
  editWorkingHours = '';
  editChairLabel = '';

  ngOnInit(): void {
    this.loadProfileForm();
  }

  private loadProfileForm(): void {
    const user = this.store.currentUser();
    const barber = this.store.activeBarberProfile();
    this.editName = barber?.name ?? user?.name ?? '';
    this.editEmail = user?.email ?? '';
    this.editShopName = barber?.shopName ?? '';
    this.editKind = barber?.kind ?? 'barbershop';
    this.editDistrict = barber?.district ?? '';
    this.editSpecialty = barber?.specialty ?? '';
    this.editWorkingHours = barber?.workingHours ?? '';
    this.editChairLabel = barber?.chairLabel ?? '';
  }

  onKindChange(event: CustomEvent): void {
    const val = event.detail.value as BarberKind;
    if (val === 'barbershop' || val === 'independent') {
      this.editKind = val;
    }
  }

  async saveBarberProfile(): Promise<void> {
    const res = this.store.updateBarberProfile({
      name: this.editName,
      email: this.editEmail,
      shopName: this.editShopName,
      kind: this.editKind,
      district: this.editDistrict,
      specialty: this.editSpecialty,
      workingHours: this.editWorkingHours,
      chairLabel: this.editChairLabel,
    });

    if (!res.ok) {
      const toast = await this.toastCtrl.create({
        message: res.error ?? 'No se pudo actualizar tu perfil.',
        duration: 2200,
        position: 'bottom',
        color: 'warning',
      });
      await toast.present();
      return;
    }

    const toast = await this.toastCtrl.create({
      message: 'Perfil de barbero guardado correctamente.',
      duration: 2000,
      position: 'bottom',
      color: 'success',
    });
    await toast.present();
  }

  async switchToClient(clientAccount: UserAccount): Promise<void> {
    this.store.loginAsAccount(clientAccount.id);
    const toast = await this.toastCtrl.create({
      message: `Cambiado a vista Cliente: ${clientAccount.name}`,
      duration: 1800,
      position: 'bottom',
      color: 'dark',
    });
    await toast.present();
    await this.router.navigateByUrl('/client/home', { replaceUrl: true });
  }

  async resetSimulation(): Promise<void> {
    this.store.resetSimulation();
    const toast = await this.toastCtrl.create({
      message: 'Turnos vaciados para iniciar otra prueba.',
      duration: 1800,
      position: 'bottom',
      color: 'dark',
    });
    await toast.present();
    await this.router.navigateByUrl('/pro/queue');
  }

  async openSideMenu(): Promise<void> {
    await this.menuCtrl.open('main-menu');
  }

  async logout(): Promise<void> {
    this.store.logout();
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
  }
}
