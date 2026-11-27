import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonButton,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonSegment,
  IonSegmentButton,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular/standalone';
import { UserAccount, UserRole } from '../../core/models/barber.model';
import {
  BarbershopStoreService,
  GOOGLE_DEMO_ACCOUNTS,
} from '../../core/services/barbershop-store.service';

@Component({
  selector: 'app-auth',
  standalone: true,
  imports: [
    FormsModule,
    IonButton,
    IonContent,
    IonHeader,
    IonIcon,
    IonInput,
    IonItem,
    IonLabel,
    IonList,
    IonModal,
    IonSegment,
    IonSegmentButton,
    IonTitle,
    IonToolbar,
  ],
  templateUrl: './auth.page.html',
  styleUrls: ['./auth.page.scss'],
})
export class AuthPage {
  store = inject(BarbershopStoreService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);

  mode = signal<'login' | 'register'>('login');
  registerRole = signal<UserRole>('client');
  errorMessage = signal<string>('');
  isGmailModalOpen = signal<boolean>(false);

  loginEmail = '';
  loginPassword = '';

  registerName = '';
  registerEmail = '';
  registerPassword = '';

  customGmailAddress = '';
  customGmailName = '';
  customGmailRole = signal<UserRole>('client');

  gmailPresets = GOOGLE_DEMO_ACCOUNTS;

  onModeChange(event: CustomEvent): void {
    const val = event.detail.value;
    if (val === 'login' || val === 'register') {
      this.mode.set(val);
      this.errorMessage.set('');
    }
  }

  onRegisterRoleChange(event: CustomEvent): void {
    const role = event.detail.value as UserRole;
    if (role === 'client' || role === 'barber') {
      this.registerRole.set(role);
    }
  }

  async submitLogin(): Promise<void> {
    this.errorMessage.set('');
    const result = this.store.loginWithPassword(this.loginEmail, this.loginPassword);
    if (!result.ok || !result.user) {
      this.errorMessage.set(result.error ?? 'No se pudo iniciar sesión.');
      return;
    }
    await this.navigateForRole(result.user.role, `Bienvenido, ${result.user.name}`);
  }

  async submitRegister(): Promise<void> {
    this.errorMessage.set('');
    const result = this.store.registerAccount(
      this.registerName,
      this.registerEmail,
      this.registerPassword,
      this.registerRole()
    );
    if (!result.ok || !result.user) {
      this.errorMessage.set(result.error ?? 'No se pudo completar el registro.');
      return;
    }
    await this.navigateForRole(
      result.user.role,
      `Cuenta creada como ${result.user.role === 'barber' ? 'Barbero' : 'Cliente'}`
    );
  }

  openGmailModal(): void {
    this.errorMessage.set('');
    this.isGmailModalOpen.set(true);
  }

  closeGmailModal(): void {
    this.isGmailModalOpen.set(false);
  }

  async selectPresetGmail(email: string, name: string, role: UserRole): Promise<void> {
    this.isGmailModalOpen.set(false);
    const user = this.store.loginWithGoogle(email, name, role);
    await this.navigateForRole(user.role, `Sesión Gmail iniciada: ${user.email}`);
  }

  async submitCustomGmail(): Promise<void> {
    const trimmed = this.customGmailAddress.trim().toLowerCase();
    if (!trimmed || !trimmed.includes('@')) {
      const toast = await this.toastCtrl.create({
        message: 'Escribe un correo Gmail válido (ej. nombre@gmail.com).',
        duration: 2000,
        position: 'bottom',
        color: 'warning',
      });
      await toast.present();
      return;
    }

    const displayName = this.customGmailName.trim() || trimmed.split('@')[0];
    this.isGmailModalOpen.set(false);
    const user = this.store.loginWithGoogle(trimmed, displayName, this.customGmailRole());
    await this.navigateForRole(user.role, `Conectado con Google: ${user.email}`);
  }

  async enterAccount(account: UserAccount): Promise<void> {
    const user = this.store.loginAsAccount(account.id);
    if (!user) {
      return;
    }
    const label = user.role === 'barber' ? 'Sesión Barbero activa' : 'Sesión Cliente activa';
    await this.navigateForRole(user.role, `${label} · ${user.name}`);
  }

  private async navigateForRole(role: UserRole, toastMessage: string): Promise<void> {
    const toast = await this.toastCtrl.create({
      message: toastMessage,
      duration: 1800,
      position: 'bottom',
      color: 'dark',
    });
    await toast.present();
    await this.router.navigateByUrl(role === 'barber' ? '/pro/queue' : '/client/home', {
      replaceUrl: true,
    });
  }
}
