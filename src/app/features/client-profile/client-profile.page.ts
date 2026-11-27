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
  IonList,
  IonRefresher,
  IonRefresherContent,
  MenuController,
  ToastController,
} from '@ionic/angular/standalone';
import { UserAccount } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';

@Component({
  selector: 'app-client-profile',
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
    IonList,
    IonRefresher,
    IonRefresherContent,
  ],
  templateUrl: './client-profile.page.html',
  styleUrls: ['./client-profile.page.scss'],
})
export class ClientProfilePage implements OnInit {
  store = inject(BarbershopStoreService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private menuCtrl = inject(MenuController);

  editName = '';
  editEmail = '';
  editPhone = '';
  editPreferredNote = '';

  ngOnInit(): void {
    this.loadClientForm();
  }

  private loadClientForm(): void {
    const user = this.store.currentUser();
    this.editName = user?.name ?? '';
    this.editEmail = user?.email ?? '';
    this.editPhone = user?.phone ?? '';
    this.editPreferredNote = user?.preferredCutNote ?? '';
  }

  handleRefresh(event: CustomEvent): void {
    this.store.refreshFromStorage();
    this.loadClientForm();
    setTimeout(() => {
      (event.target as HTMLIonRefresherElement).complete();
    }, 300);
  }

  async saveClientData(): Promise<void> {
    const res = this.store.updateClientProfile({
      name: this.editName,
      email: this.editEmail,
      phone: this.editPhone,
      preferredCutNote: this.editPreferredNote,
    });

    if (!res.ok) {
      const toast = await this.toastCtrl.create({
        message: res.error ?? 'No se pudieron guardar los datos.',
        duration: 2200,
        position: 'bottom',
        color: 'warning',
      });
      await toast.present();
      return;
    }

    const toast = await this.toastCtrl.create({
      message: 'Tus datos personales fueron actualizados.',
      duration: 2000,
      position: 'bottom',
      color: 'success',
    });
    await toast.present();
  }

  async switchToBarber(barberAcc: UserAccount): Promise<void> {
    this.store.loginAsAccount(barberAcc.id);
    const toast = await this.toastCtrl.create({
      message: `Cambiado a vista Barbero: ${barberAcc.name}`,
      duration: 1800,
      position: 'bottom',
      color: 'dark',
    });
    await toast.present();
    await this.router.navigateByUrl('/pro/queue', { replaceUrl: true });
  }

  async resetBlankClient(): Promise<void> {
    this.store.resetSimulation();
    const toast = await this.toastCtrl.create({
      message: 'Turnos reiniciados en blanco para empezar otra prueba.',
      duration: 2000,
      position: 'bottom',
      color: 'dark',
    });
    await toast.present();
    await this.router.navigateByUrl('/client/home');
  }

  async openSideMenu(): Promise<void> {
    await this.menuCtrl.open('main-menu');
  }

  async logout(): Promise<void> {
    this.store.logout();
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
  }
}
