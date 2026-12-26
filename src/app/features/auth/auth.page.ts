import { CommonModule } from '@angular/common';
import {
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  IonContent,
  IonIcon,
  IonModal,
} from '@ionic/angular/standalone';
import { BusinessType, UserRole, getVerticalCopy } from '../../core/models/barber.model';
import {
  COUNTRY_DIAL_OPTIONS,
  DEFAULT_COUNTRY_CODE,
  composeInternationalPhone,
  getCountryOption,
  isValidPhoneNumber,
  splitPhoneWithCountry,
} from '../../core/models/phone.model';
import { environment } from '../../../environments/environment';
import { AppToastService } from '../../core/services/app-toast.service';
import { AuthProviderService } from '../../core/services/auth-provider.service';
import { CloudSyncService } from '../../core/services/cloud-sync.service';
import { SubscriptionService } from '../../core/services/subscription.service';
import { SupabaseService } from '../../core/services/supabase.service';
import {
  BarbershopStoreService,
  GOOGLE_DEMO_ACCOUNTS,
} from '../../core/services/barbershop-store.service';
import { PhoneMaskDirective } from '../../shared/directives/phone-mask.directive';

const PhoneHint = registerPlugin<{ pickPhoneNumber(): Promise<{ phone?: string }> }>('GoogleAccountPicker');

@Component({
  selector: 'app-auth',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon, IonModal, PhoneMaskDirective],
  templateUrl: './auth.page.html',
  styleUrls: ['./auth.page.scss'],
})
export class AuthPage implements OnInit, OnDestroy {
  private router = inject(Router);
  private ngZone = inject(NgZone);
  private appToast = inject(AppToastService);
  private supabase = inject(SupabaseService);
  private cloudSync = inject(CloudSyncService);
  private subscription = inject(SubscriptionService);
  store = inject(BarbershopStoreService);
  authProvider = inject(AuthProviderService);

  private authStateSub?: { unsubscribe: () => void };
  private cloudSessionPromise: Promise<void> | null = null;
  private oauthFallbackTimer?: ReturnType<typeof setTimeout>;

  readonly countries = COUNTRY_DIAL_OPTIONS;

  isWebGoogleModalOpen = signal(false);
  showDevDemo = signal(false);
  isCheckingSession = signal(true);
  isBusy = signal(false);
  gisButtonMounted = signal(false);
  isSubmittingOnboarding = signal(false);
  authError = signal<string | null>(null);
  onboardingErrorField = signal<'name' | 'phone' | 'shopName' | 'district' | null>(null);

  private gisContainerEl: HTMLElement | null = null;
  private gisMountToken = 0;

  @ViewChild('gisGoogleBtn')
  set gisGoogleBtnRef(ref: ElementRef<HTMLElement> | undefined) {
    const el = ref?.nativeElement ?? null;
    if (el === this.gisContainerEl) return;
    this.gisContainerEl = el;
    if (el) {
      void this.mountWebGisButton(el);
    } else {
      this.gisButtonMounted.set(false);
    }
  }

  get isWebGisEligible(): boolean {
    return (
      !Capacitor.isNativePlatform() &&
      environment.production &&
      this.authProvider.hasGoogleOAuthClientId &&
      this.supabase.isCloudReady()
    );
  }

  // First-time Google account 2-step onboarding state (QA-04)
  onboardingUserId = signal<string | null>(null);
  onboardingEmail = signal<string | null>(null);
  onboardingIsSuperAdmin = signal(false);
  onboardingStep = signal<1 | 2>(1);
  selectedRole = signal<UserRole | null>(null);
  selectedBusinessType = signal<BusinessType>('barbershop');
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
    if (typeof window !== 'undefined') {
      const combined = `${window.location.search}&${window.location.hash}`;
      if (/(?:^|[?&#])type=recovery(?:&|$)/i.test(combined)) {
        await this.router.navigateByUrl(
          `/auth/recovery${window.location.search}${window.location.hash}`,
          { replaceUrl: true }
        );
        return;
      }
    }

    if (this.store.isAuthenticated()) {
      this.isCheckingSession.set(true);
      void this.navigateHome();
      return;
    }

    const hasOAuthCallback =
      typeof window !== 'undefined' &&
      (window.location.search.includes('code=') ||
        window.location.hash.includes('access_token='));

    if (this.supabase.isCloudReady() && this.supabase.client) {
      this.isCheckingSession.set(true);
      if (hasOAuthCallback) {
        this.oauthFallbackTimer = setTimeout(() => {
          if (!this.store.isAuthenticated() && !this.onboardingEmail()) {
            this.isCheckingSession.set(false);
          }
        }, 6000);
      }

      const { data } = this.supabase.client.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') {
          this.ngZone.run(() => {
            void this.router.navigateByUrl('/auth/recovery', { replaceUrl: true });
          });
          return;
        }
        if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session?.user) {
          this.ngZone.run(() => {
            this.isCheckingSession.set(true);
            void this.handleCloudSession({
              id: session.user.id,
              email: (session.user.email ?? '').toLowerCase(),
              name:
                typeof session.user.user_metadata?.['full_name'] === 'string'
                  ? session.user.user_metadata['full_name']
                  : typeof session.user.user_metadata?.['name'] === 'string'
                    ? session.user.user_metadata['name']
                    : (session.user.email?.split('@')[0] ?? 'Usuario'),
              isSuperAdmin: Boolean(session.user.app_metadata?.['is_super_admin']),
            });
          });
        } else if (event === 'INITIAL_SESSION' && !session && !hasOAuthCallback) {
          this.ngZone.run(() => {
            this.isCheckingSession.set(false);
          });
        }
      });
      this.authStateSub = data.subscription;

      const sessionUser = await this.cloudSync.getSessionUser();
      if (sessionUser) {
        await this.handleCloudSession(sessionUser);
      } else if (!hasOAuthCallback) {
        this.isCheckingSession.set(false);
      }
      return;
    }

    this.isCheckingSession.set(false);
  }

  ngOnDestroy(): void {
    this.authStateSub?.unsubscribe();
    if (this.oauthFallbackTimer) {
      clearTimeout(this.oauthFallbackTimer);
      this.oauthFallbackTimer = undefined;
    }
  }

  async startGoogleLogin(): Promise<void> {
    this.authError.set(null);
    this.isBusy.set(true);
    try {
      if (environment.production && this.supabase.isCloudReady()) {
        // Prefer native Android Credential Manager (no browser redirect popup)
        const nativeRes = await this.authProvider.signInWithNativeGoogle();
        if (nativeRes.cancelled) {
          return;
        }
        if (nativeRes.ok && nativeRes.userId && nativeRes.email) {
          this.isCheckingSession.set(true);
          await this.handleCloudSession({
            id: nativeRes.userId,
            email: nativeRes.email,
            name: nativeRes.displayName || 'Usuario Google',
            isSuperAdmin: nativeRes.isSuperAdmin,
          });
          return;
        }
        if (!nativeRes.fallbackToBrowser) {
          this.ngZone.run(() => {
            this.authError.set(nativeRes.error ?? 'No se pudo iniciar sesión con Google.');
          });
          return;
        }

        // Graceful fallback to browser PKCE OAuth only when native Credential Manager is unavailable
        const oauthRes = await this.authProvider.signInWithGoogleOAuth();
        if (oauthRes.ok) {
          return;
        }
        this.ngZone.run(() => {
          this.authError.set(oauthRes.error ?? 'No se pudo iniciar sesión con Google.');
        });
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

  async startGoogleOAuthFallback(): Promise<void> {
    this.authError.set(null);
    this.isBusy.set(true);
    try {
      const oauthRes = await this.authProvider.signInWithGoogleOAuth();
      if (!oauthRes.ok) {
        this.ngZone.run(() => {
          this.authError.set(oauthRes.error ?? 'No se pudo iniciar sesión con Google.');
        });
      }
    } finally {
      this.isBusy.set(false);
    }
  }

  private async mountWebGisButton(el: HTMLElement): Promise<void> {
    if (!this.isWebGisEligible) {
      this.gisButtonMounted.set(false);
      return;
    }
    const token = ++this.gisMountToken;
    const mounted = await this.authProvider.renderWebGoogleButton(el, (res) => {
      this.ngZone.run(() => {
        if (res.ok && res.userId && res.email) {
          this.authError.set(null);
          this.isCheckingSession.set(true);
          void this.handleCloudSession({
            id: res.userId,
            email: res.email,
            name: res.displayName || 'Usuario Google',
            isSuperAdmin: res.isSuperAdmin,
          });
          return;
        }
        if (res.error) {
          this.authError.set(res.error);
        }
        if (this.gisContainerEl && !this.store.isAuthenticated() && !this.onboardingEmail()) {
          void this.mountWebGisButton(this.gisContainerEl);
        }
      });
    });
    if (token === this.gisMountToken) {
      this.ngZone.run(() => this.gisButtonMounted.set(mounted));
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

  readonly canSuggestPhone = Capacitor.getPlatform() === 'android';

  async pickOnboardingPhone(): Promise<void> {
    if (!this.canSuggestPhone || this.onboardingPhone.trim()) return;
    try {
      const { phone } = await PhoneHint.pickPhoneNumber();
      if (!phone || this.onboardingStep() !== 2 || this.onboardingPhone.trim()) return;
      const parsed = splitPhoneWithCountry(phone);
      if (!isValidPhoneNumber(parsed.localNumber, parsed.dialCode)) return;
      this.onboardingCountryCode = parsed.countryCode;
      this.onboardingPhone = parsed.localNumber;
      this.authError.set(null);
      this.onboardingErrorField.set(null);
    } catch {
      // La entrada manual queda disponible.
    }
  }

  async completeOnboarding(): Promise<void> {
    if (this.isSubmittingOnboarding()) return;
    this.onboardingErrorField.set(null);
    this.authError.set(null);
    const email = this.onboardingEmail();
    const role = this.selectedRole();
    const vCopy = getVerticalCopy(this.selectedBusinessType());
    if (!email || !role) {
      this.authError.set('Selecciona tu tipo de cuenta.');
      return;
    }
    const cleanName = this.onboardingName.trim();
    if (!cleanName) {
      this.onboardingErrorField.set('name');
      this.authError.set('Escribe tu nombre completo para continuar.');
      return;
    }
    if (!isValidPhoneNumber(this.onboardingPhone, this.onboardingDialCode)) {
      this.onboardingErrorField.set('phone');
      this.authError.set(
        this.onboardingDialCode === '+1'
          ? 'Escribe un teléfono válido de 10 dígitos para continuar.'
          : 'Escribe un número de teléfono válido para continuar.'
      );
      return;
    }
    if (role !== 'client' && !this.onboardingShopName.trim()) {
      this.onboardingErrorField.set('shopName');
      this.authError.set(
        role === 'shop_owner'
          ? `Escribe el nombre de tu ${vCopy.businessNoun.toLowerCase()}.`
          : 'Escribe el nombre de tu local o estudio.'
      );
      return;
    }
    if (role !== 'client' && !this.onboardingDistrict.trim()) {
      this.onboardingErrorField.set('district');
      this.authError.set('Indica el sector donde se ubica tu negocio.');
      return;
    }

    this.isSubmittingOnboarding.set(true);
    this.authError.set(null);
    try {
      const phone = composeInternationalPhone(this.onboardingDialCode, this.onboardingPhone);
      const user = this.store.completeGoogleSignIn({
        id: this.onboardingUserId() ?? undefined,
        email,
        name: cleanName,
        role,
        businessType: role !== 'client' ? this.selectedBusinessType() : undefined,
        shopName: role !== 'client' ? this.onboardingShopName.trim() : undefined,
        district: role !== 'client' ? this.onboardingDistrict.trim() : undefined,
        phone,
        isSuperAdmin: this.onboardingIsSuperAdmin(),
      });
      if (this.supabase.isCloudReady()) {
        await this.cloudSync.upsertProfile(this.store.currentUser() ?? user);
        if (role === 'barber' || role === 'shop_owner') {
          await this.subscription.startFreeMonthTrial(
            role === 'shop_owner' ? 'shop_essential' : 'barber_free'
          );
        }
      }
      this.onboardingUserId.set(null);
      this.onboardingEmail.set(null);
      this.onboardingIsSuperAdmin.set(false);
      this.onboardingStep.set(1);
      this.selectedRole.set(null);
      await this.toast('¡Cuenta lista! Bienvenido a Ponte Jevi');
      await this.navigateHome();
    } finally {
      this.isSubmittingOnboarding.set(false);
    }
  }

  onboardingShopPlaceholder(): string {
    return getVerticalCopy(this.selectedBusinessType()).placeholderShopName;
  }

  selectBusinessType(type: BusinessType): void {
    this.selectedBusinessType.set(type);
  }

  async cancelOnboarding(): Promise<void> {
    this.onboardingUserId.set(null);
    this.onboardingEmail.set(null);
    this.onboardingIsSuperAdmin.set(false);
    this.onboardingStep.set(1);
    this.selectedRole.set(null);
    this.authError.set(null);
    await this.supabase.client?.auth.signOut();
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

  private async handleCloudSession(sessionUser: {
    id: string;
    email: string;
    name: string;
    isSuperAdmin?: boolean;
  }): Promise<void> {
    if (this.cloudSessionPromise) {
      await this.cloudSessionPromise;
      return;
    }
    if (this.onboardingEmail() === sessionUser.email || this.store.isAuthenticated()) {
      return;
    }
    this.cloudSessionPromise = (async () => {
      const synced = await this.store.syncFromCloud(sessionUser.id);
      if (synced && this.store.isAuthenticated()) {
        await this.ngZone.run(() => this.navigateHome());
        return;
      }
      await this.ngZone.run(async () => {
        this.onboardingUserId.set(sessionUser.id);
        this.onboardingIsSuperAdmin.set(Boolean(sessionUser.isSuperAdmin));
        await this.handleGoogleEmailPicked(sessionUser.email, sessionUser.name);
        if (!this.store.isAuthenticated()) {
          this.isCheckingSession.set(false);
        }
      });
    })().finally(() => {
      this.cloudSessionPromise = null;
      if (this.oauthFallbackTimer) {
        clearTimeout(this.oauthFallbackTimer);
        this.oauthFallbackTimer = undefined;
      }
    });
    await this.cloudSessionPromise;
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
