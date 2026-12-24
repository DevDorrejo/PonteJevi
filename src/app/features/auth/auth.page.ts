import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonContent,
  IonIcon,
  IonModal,
} from '@ionic/angular/standalone';
import { UserRole } from '../../core/models/barber.model';
import {
  COUNTRY_DIAL_OPTIONS,
  DEFAULT_COUNTRY_CODE,
  composeInternationalPhone,
  getCountryOption,
} from '../../core/models/phone.model';
import { environment } from '../../../environments/environment';
import { AppToastService } from '../../core/services/app-toast.service';
import { AuthProviderService } from '../../core/services/auth-provider.service';
import { CloudSyncService } from '../../core/services/cloud-sync.service';
import { SupabaseService } from '../../core/services/supabase.service';
import {
  BarbershopStoreService,
  GOOGLE_DEMO_ACCOUNTS,
} from '../../core/services/barbershop-store.service';
import { PhoneMaskDirective } from '../../shared/directives/phone-mask.directive';

@Component({
  selector: 'app-auth',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon, IonModal, PhoneMaskDirective],
  templateUrl: './auth.page.html',
  styleUrls: ['./auth.page.scss'],
})
export class AuthPage implements OnInit {
  private router = inject(Router);
  private appToast = inject(AppToastService);
  private supabase = inject(SupabaseService);
  private cloudSync = inject(CloudSyncService);
  store = inject(BarbershopStoreService);
  authProvider = inject(AuthProviderService);

  readonly countries = COUNTRY_DIAL_OPTIONS;

  isWebGoogleModalOpen = signal(false);
  showDevDemo = signal(false);
  isBusy = signal(false);
  isSubmittingOnboarding = signal(false);
  authError = signal<string | null>(null);

  // First-time Google account 2-step onboarding state (QA-04)
  onboardingEmail = signal<string | null>(null);
  onboardingStep = signal<1 | 2>(1);
  selectedRole = signal<UserRole | null>(null);
  onboardingName = '';
  onboardingCountryCode = DEFAULT_COUNTRY_CODE;
  onboardingPhone = '';
  onboardingShopName = '';
  onboardingDistrict = 'Santo Domingo';

  // Web fallback Gmail entry
  webEmailInput = '';
  googleAccounts = GOOGLE_DEMO_ACCOUNTS;

  get onboardingDialCode(): string {
    return getCountryOption(this.onboardingCountryCode).dialCode;
  }

  get onboardingPhonePlaceholder(): string {
    return getCountryOption(this.onboardingCountryCode).placeholder;
  }

  async ngOnInit(): Promise<void> {
    if (this.store.isAuthenticated()) {
      void this.navigateHome();
      return;
    }
    if (this.supabase.isCloudReady()) {
      const sessionUser = await this.cloudSync.getSessionUser();
      if (sessionUser) {
        const synced = await this.store.syncFromCloud(sessionUser.id);
        if (synced && this.store.isAuthenticated()) {
          await this.navigateHome();
          return;
        }
        await this.handleGoogleEmailPicked(sessionUser.email, sessionUser.name);
      }
    }
  }

  async startGoogleLogin(): Promise<void> {
    this.authError.set(null);
    this.isBusy.set(true);
    try {
      if (environment.production && this.supabase.isCloudReady()) {
        const oauthRes = await this.authProvider.signInWithGoogleOAuth();
        if (oauthRes.ok) {
          return;
        }
        this.authError.set(oauthRes.error ?? 'No se pudo iniciar sesión con Google.');
        return;
      }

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

  selectRole(role: UserRole): void {
    this.selectedRole.set(role);
    this.authError.set(null);
  }

  goToOnboardingStep2(): void {
    if (!this.selectedRole()) {
      this.authError.set('Selecciona qué tipo de cuenta necesitas para continuar.');
      return;
    }
    this.authError.set(null);
    this.onboardingStep.set(2);
  }

  backToRoleStep(): void {
    this.authError.set(null);
    this.onboardingStep.set(1);
  }

  roleBadgeLabel(role: UserRole | null): string {
    if (role === 'shop_owner') return 'Propietario de Barbería';
    if (role === 'barber') return 'Barbero Independiente';
    return 'Cliente';
  }

  async completeOnboarding(): Promise<void> {
    if (this.isSubmittingOnboarding()) return;
    const email = this.onboardingEmail();
    const role = this.selectedRole();
    if (!email || !role) {
      this.authError.set('Selecciona tu tipo de cuenta.');
      return;
    }
    const cleanName = this.onboardingName.trim();
    if (!cleanName) {
      this.authError.set('Escribe tu nombre completo para continuar.');
      return;
    }
    if (role !== 'client' && !this.onboardingShopName.trim()) {
      this.authError.set(
        role === 'shop_owner'
          ? 'Escribe el nombre de tu barbería.'
          : 'Escribe el nombre de tu local o estudio.'
      );
      return;
    }
    if (role !== 'client' && !this.onboardingDistrict.trim()) {
      this.authError.set('Indica el sector donde se ubica tu negocio.');
      return;
    }

    this.isSubmittingOnboarding.set(true);
    this.authError.set(null);
    try {
      const phone =
        role === 'client' && this.onboardingPhone.trim()
          ? composeInternationalPhone(this.onboardingDialCode, this.onboardingPhone)
          : undefined;
      this.store.completeGoogleSignIn({
        email,
        name: cleanName,
        role,
        shopName: role !== 'client' ? this.onboardingShopName.trim() : undefined,
        district: role !== 'client' ? this.onboardingDistrict.trim() : undefined,
      });
      if (phone) {
        this.store.updateClientProfile({ phone });
      }
      this.onboardingEmail.set(null);
      this.onboardingStep.set(1);
      this.selectedRole.set(null);
      await this.toast('¡Cuenta lista! Bienvenido a Ponte Jevi');
      await this.navigateHome();
    } finally {
      this.isSubmittingOnboarding.set(false);
    }
  }

  cancelOnboarding(): void {
    this.onboardingEmail.set(null);
    this.onboardingStep.set(1);
    this.selectedRole.set(null);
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
    this.onboardingStep.set(1);
    this.selectedRole.set(null);
    this.onboardingName = suggestedName;
    this.onboardingCountryCode = DEFAULT_COUNTRY_CODE;
    this.onboardingPhone = '';
    this.onboardingShopName = '';
    this.onboardingDistrict = 'Santo Domingo';
  }

  private async navigateHome(): Promise<void> {
    const pendingLink = this.store.consumePendingDeepLink();
    if (pendingLink && !this.store.isProUser()) {
      await this.router.navigate(['/client/home'], {
        queryParams: {
          bookBarberId: pendingLink.barberId,
          trusted: pendingLink.trusted ? '1' : null,
          checkin: pendingLink.checkin ? '1' : null,
        },
        replaceUrl: true,
      });
      return;
    }
    const dest = this.store.isProUser() ? '/pro/queue' : '/client/home';
    await this.router.navigateByUrl(dest, { replaceUrl: true });
  }

  private async toast(message: string): Promise<void> {
    await this.appToast.show(message, { duration: 2400 });
  }
}
