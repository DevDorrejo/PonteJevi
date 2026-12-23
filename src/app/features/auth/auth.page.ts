import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonContent,
  IonIcon,
  IonModal,
  ToastController,
} from '@ionic/angular/standalone';
import { UserRole } from '../../core/models/barber.model';
import {
  BarbershopStoreService,
  GOOGLE_DEMO_ACCOUNTS,
} from '../../core/services/barbershop-store.service';

@Component({
  selector: 'app-auth',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon, IonModal],
  templateUrl: './auth.page.html',
  styleUrls: ['./auth.page.scss'],
})
export class AuthPage implements OnInit {
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  store = inject(BarbershopStoreService);

  mode = signal<'login' | 'register'>('login');
  selectedRole = signal<UserRole>('client');
  isGoogleModalOpen = signal(false);

  loginEmail = 'cliente@pontejevi.do';
  loginPassword = 'demo1234';
  authError = signal<string | null>(null);

  regName = '';
  regEmail = '';
  regPassword = '';
  regShopName = '';
  regDistrict = 'Santo Domingo';

  googleAccounts = GOOGLE_DEMO_ACCOUNTS;

  ngOnInit(): void {
    if (this.store.isAuthenticated()) {
      void this.navigateHome();
    }
  }

  setMode(next: 'login' | 'register'): void {
    this.mode.set(next);
    this.authError.set(null);
  }

  selectRole(role: UserRole): void {
    this.selectedRole.set(role);
    this.authError.set(null);
  }

  async submitLogin(): Promise<void> {
    this.authError.set(null);
    const result = this.store.loginWithPassword(this.loginEmail, this.loginPassword);
    if (!result.ok) {
      this.authError.set(result.error ?? 'No se pudo iniciar sesión.');
      return;
    }
    await this.navigateHome();
  }

  async submitRegister(): Promise<void> {
    this.authError.set(null);
    const result = this.store.registerAccount({
      name: this.regName,
      email: this.regEmail,
      password: this.regPassword,
      role: this.selectedRole(),
      shopName: this.regShopName,
      district: this.regDistrict,
    });
    if (!result.ok) {
      this.authError.set(result.error ?? 'No se pudo crear la cuenta.');
      return;
    }
    await this.toast('Cuenta creada. ¡Bienvenido a Ponte Jevi RD!');
    await this.navigateHome();
  }

  async quickDemo(role: UserRole): Promise<void> {
    this.store.loginWithDemo(role);
    await this.navigateHome();
  }

  async continueWithGoogleAccount(email: string, name: string, role: UserRole): Promise<void> {
    this.store.loginWithGoogle(email, name, role);
    this.isGoogleModalOpen.set(false);
    await this.navigateHome();
  }

  private async navigateHome(): Promise<void> {
    const dest = this.store.isProUser() ? '/pro/queue' : '/client/home';
    await this.router.navigateByUrl(dest, { replaceUrl: true });
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({
      message,
      duration: 2200,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }
}
