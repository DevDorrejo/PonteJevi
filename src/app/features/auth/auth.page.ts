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
import { AuthProviderService } from '../../core/services/auth-provider.service';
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
  authProvider = inject(AuthProviderService);

  isWebGoogleModalOpen = signal(false);
  showDevDemo = signal(false);
  isBusy = signal(false);
  authError = signal<string | null>(null);

  // First-time Google account onboarding state
  onboardingEmail = signal<string | null>(null);
  selectedRole = signal<UserRole>('client');
  onboardingName = '';
  onboardingShopName = '';
  onboardingDistrict = 'Santo Domingo';

  // Web fallback Gmail entry
  webEmailInput = '';
  googleAccounts = GOOGLE_DEMO_ACCOUNTS;

  ngOnInit(): void {
    if (this.store.isAuthenticated()) {
      void this.navigateHome();
    }
  }

  async startGoogleLogin(): Promise<void> {
    this.authError.set(null);
    this.isBusy.set(true);
    try {
      const res = await this.authProvider.pickGoogleAccount();
      if (res.cancelled) {
        return;
      }
      if (res.unsupportedOnWeb || !res.email) {
        this.webEmailInput = '';
        this.isWebGoogleModalOpen.set(true);
        return;
      }
      await this.handleGoogleEmailPicked(res.email, res.displayName);
    } finally {
      this.isBusy.set(false);
    }
  }

  async submitWebGoogleEmail(): Promise<void> {
    const clean = this.webEmailInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      this.authError.set('Escribe un correo de Gmail válido.');
      return;
    }
    this.authError.set(null);
    this.isWebGoogleModalOpen.set(false);
    const derivedName = clean
      .split('@')[0]
      .replace(/[._-]+/g, ' ')
      .replace(/\d+/g, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
      .join(' ');
    await this.handleGoogleEmailPicked(clean, derivedName || 'Usuario Google');
  }

  async pickDemoGoogleAccount(email: string, name: string, role: UserRole): Promise<void> {
    this.isWebGoogleModalOpen.set(false);
    this.store.completeGoogleSignIn({ email, name, role });
    await this.navigateHome();
  }

  async completeOnboarding(): Promise<void> {
    const email = this.onboardingEmail();
    if (!email) {
      return;
    }
    const cleanName = this.onboardingName.trim();
    if (!cleanName) {
      this.authError.set('Escribe tu nombre para continuar.');
      return;
    }
    this.authError.set(null);
    this.store.completeGoogleSignIn({
      email,
      name: cleanName,
      role: this.selectedRole(),
      shopName: this.onboardingShopName,
      district: this.onboardingDistrict,
    });
    this.onboardingEmail.set(null);
    await this.toast('¡Cuenta lista! Bienvenido a Ponte Jevi RD');
    await this.navigateHome();
  }

  cancelOnboarding(): void {
    this.onboardingEmail.set(null);
    this.authError.set(null);
  }

  selectRole(role: UserRole): void {
    this.selectedRole.set(role);
    this.authError.set(null);
  }

  async startAppleLogin(): Promise<void> {
    const res = await this.authProvider.signInWithApple();
    if (!res.ok) {
      await this.toast(res.error ?? 'Apple disponible próximamente.');
    }
  }

  async quickDemo(role: UserRole): Promise<void> {
    this.store.loginWithDemo(role);
    await this.navigateHome();
  }

  private async handleGoogleEmailPicked(email: string, suggestedName: string): Promise<void> {
    const existing = this.store.findAccountByEmail(email);
    if (existing) {
      this.store.completeGoogleSignIn({
        email: existing.email,
        name: existing.name,
        role: existing.role,
      });
      await this.navigateHome();
      return;
    }

    this.onboardingEmail.set(email);
    this.onboardingName = suggestedName;
    this.onboardingShopName = '';
    this.onboardingDistrict = 'Santo Domingo';
    this.selectedRole.set('client');
  }

  private async navigateHome(): Promise<void> {
    const dest = this.store.isProUser() ? '/pro/queue' : '/client/home';
    await this.router.navigateByUrl(dest, { replaceUrl: true });
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({
      message,
      duration: 2400,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }
}
