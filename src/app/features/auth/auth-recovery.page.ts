import { CommonModule } from '@angular/common';
import { Component, NgZone, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { SupabaseService } from '../../core/services/supabase.service';
import {
  hasRecoveryParams,
  mapRecoveryErrorMessage,
  validateRecoveryPassword,
} from './auth-recovery.helpers';

export { hasRecoveryParams, mapRecoveryErrorMessage, validateRecoveryPassword };

interface RecoveryTotpFactor {
  id: string;
  friendlyName: string;
}

@Component({
  selector: 'app-auth-recovery',
  standalone: true,
  imports: [CommonModule, FormsModule, IonContent, IonIcon],
  styleUrls: ['./auth.page.scss'],
  template: `
    <ion-content class="pj-auth-content">
      <div class="pj-auth-wrap">
        <div class="pj-brand-hero">
          <h1>
            <img src="assets/brand/ponte-jevi-logo.svg" alt="Ponte Jevi" class="pj-logo-img" />
          </h1>
          <p>Recuperación segura de acceso</p>
        </div>

        @if (viewState() === 'verifying') {
          <section class="pj-auth-card pj-session-splash" role="status" aria-live="polite">
            <span class="pj-session-spinner" aria-hidden="true"></span>
            <span>Verificando enlace de recuperación...</span>
          </section>
        } @else if (viewState() === 'invalid') {
          <section class="pj-auth-card">
            <span class="pj-section-label">ENLACE NO VÁLIDO</span>
            <p class="pj-provider-copy">
              {{ errorMsg() || 'El enlace de recuperación expiró o no es válido.' }}
            </p>
            <button type="button" class="pj-primary-btn" (click)="goToAuth()">
              Volver a iniciar sesión
            </button>
          </section>
        } @else if (viewState() === 'mfa') {
          <form class="pj-auth-card" (ngSubmit)="submitMfaChallenge()">
            <span class="pj-section-label">VERIFICACIÓN 2FA REQUERIDA</span>
            <p class="pj-provider-copy">
              Esta cuenta tiene autenticación en dos pasos activa. Introduce el código de 6 dígitos para cambiar tu contraseña.
            </p>
            @if (recoveryEmail()) {
              <span class="pj-email-chip">{{ recoveryEmail() }}</span>
            }

            @if (totpFactors().length > 1) {
              <label class="pj-field">
                <span>Autenticador</span>
                <select
                  class="pj-country-select"
                  name="selectedFactorId"
                  [(ngModel)]="selectedFactorId"
                  style="width: 100%; height: 44px"
                >
                  @for (f of totpFactors(); track f.id) {
                    <option [value]="f.id">{{ f.friendlyName }}</option>
                  }
                </select>
              </label>
            }

            <label class="pj-field">
              <span>Código 2FA (6 dígitos)</span>
              <input
                type="text"
                name="totpCode"
                [(ngModel)]="totpCode"
                [attr.aria-invalid]="!!errorMsg()"
                [attr.aria-describedby]="!!errorMsg() ? 'recovery-code-error' : null"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="6"
                placeholder="000000"
                style="text-align: center; letter-spacing: 0.28em; font-weight: 700"
                required
              />
            </label>

            @if (errorMsg()) {
              <p id="recovery-code-error" class="pj-error-text" role="alert">{{ errorMsg() }}</p>
            }

            <button type="submit" class="pj-primary-btn" [disabled]="isSubmitting()">
              {{ isSubmitting() ? 'Verificando...' : 'Verificar código y continuar' }}
            </button>
          </form>
        } @else if (viewState() === 'success') {
          <section class="pj-auth-card">
            <span class="pj-section-label">LISTO</span>
            <h2 class="pj-step-title">Contraseña actualizada</h2>
            <p class="pj-provider-copy">
              Tu nueva contraseña ya quedó guardada. Puedes entrar ahora o volver al inicio de sesión.
            </p>
            <div class="pj-onboard-actions" style="flex-direction: column">
              <button
                type="button"
                class="pj-primary-btn"
                style="width: 100%"
                [disabled]="isSubmitting()"
                (click)="enterApp()"
              >
                {{ isSubmitting() ? 'Entrando...' : 'Entrar a Ponte Jevi' }}
              </button>
              <button
                type="button"
                class="pj-cancel-btn"
                style="width: 100%"
                [disabled]="isSubmitting()"
                (click)="signOutAndGoToAuth()"
              >
                Ir al inicio de sesión
              </button>
            </div>
          </section>
        } @else {
          <form class="pj-auth-card" (ngSubmit)="submitNewPassword()">
            <span class="pj-section-label">NUEVA CONTRASEÑA</span>
            <p class="pj-provider-copy">
              Escribe una nueva contraseña de al menos 8 caracteres para recuperar tu cuenta.
            </p>
            @if (recoveryEmail()) {
              <span class="pj-email-chip">{{ recoveryEmail() }}</span>
            }

            <label class="pj-field">
              <span>Nueva contraseña</span>
              <div class="pj-recovery-input-wrap">
                <input
                  [type]="showPassword() ? 'text' : 'password'"
                  name="newPassword"
                  [(ngModel)]="newPassword"
                  [attr.aria-invalid]="!!errorMsg() && newPassword.length < 8"
                  [attr.aria-describedby]="!!errorMsg() && newPassword.length < 8 ? 'recovery-password-error' : null"
                  placeholder="Mínimo 8 caracteres"
                  autocomplete="new-password"
                  minlength="8"
                  required
                />
                <button
                  type="button"
                  class="pj-recovery-eye-btn"
                  [attr.aria-label]="showPassword() ? 'Ocultar contraseña' : 'Mostrar contraseña'"
                  (click)="showPassword.set(!showPassword())"
                >
                  <ion-icon
                    [name]="showPassword() ? 'eye-off-outline' : 'eye-outline'"
                    aria-hidden="true"
                  ></ion-icon>
                </button>
              </div>
              @if (errorMsg() && newPassword.length < 8) {
                <small id="recovery-password-error" class="pj-error-text" role="alert">{{ errorMsg() }}</small>
              }
            </label>

            <label class="pj-field">
              <span>Confirmar contraseña</span>
              <input
                [type]="showPassword() ? 'text' : 'password'"
                name="confirmPassword"
                [(ngModel)]="confirmPassword"
                [attr.aria-invalid]="!!errorMsg() && newPassword.length >= 8 && newPassword !== confirmPassword"
                [attr.aria-describedby]="!!errorMsg() && newPassword.length >= 8 && newPassword !== confirmPassword ? 'recovery-confirm-error' : null"
                placeholder="Repite la nueva contraseña"
                autocomplete="new-password"
                minlength="8"
                required
              />
              @if (errorMsg() && newPassword.length >= 8 && newPassword !== confirmPassword) {
                <small id="recovery-confirm-error" class="pj-error-text" role="alert">{{ errorMsg() }}</small>
              }
            </label>

            @if (errorMsg() && newPassword.length >= 8 && newPassword === confirmPassword) {
              <p class="pj-error-text" role="alert">{{ errorMsg() }}</p>
            }

            <button type="submit" class="pj-primary-btn" [disabled]="isSubmitting()">
              {{ isSubmitting() ? 'Guardando...' : 'Guardar nueva contraseña' }}
            </button>
          </form>
        }
      </div>
    </ion-content>
  `,
  styles: [
    `
      .pj-recovery-input-wrap {
        position: relative;
        display: flex;
        align-items: center;
      }
      .pj-recovery-input-wrap input {
        width: 100%;
        padding-right: 44px;
      }
      .pj-recovery-eye-btn {
        position: absolute;
        right: 6px;
        width: 34px;
        height: 34px;
        border: 0;
        border-radius: 10px;
        background: transparent;
        color: var(--pj-muted);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 1.15rem;
        cursor: pointer;
      }
    `,
  ],
})
export class AuthRecoveryPage implements OnInit, OnDestroy {
  private router = inject(Router);
  private ngZone = inject(NgZone);
  private supabase = inject(SupabaseService);
  private store = inject(BarbershopStoreService);
  private appToast = inject(AppToastService);

  viewState = signal<'verifying' | 'mfa' | 'form' | 'invalid' | 'success'>('verifying');
  isSubmitting = signal(false);
  showPassword = signal(false);
  errorMsg = signal<string | null>(null);
  recoveryEmail = signal<string | null>(null);
  totpFactors = signal<RecoveryTotpFactor[]>([]);

  newPassword = '';
  confirmPassword = '';
  totpCode = '';
  selectedFactorId = '';

  private authSub?: { unsubscribe: () => void };
  private fallbackTimer?: ReturnType<typeof setTimeout>;
  private handlingSession = false;

  async ngOnInit(): Promise<void> {
    if (!this.supabase.isCloudReady() || !this.supabase.client) {
      this.errorMsg.set('No hay conexión disponible para verificar el enlace.');
      this.viewState.set('invalid');
      return;
    }

    const search = typeof window !== 'undefined' ? window.location.search : '';
    const hash = typeof window !== 'undefined' ? window.location.hash : '';
    const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
    const hadRecoveryParams = hasRecoveryParams(search, hash);
    const navState =
      typeof history !== 'undefined'
        ? (history.state as { recoveryVerified?: boolean } | null)
        : null;
    const isNativeVerified = Boolean(navState?.recoveryVerified);

    const urlError =
      searchParams.get('error_description') ||
      hashParams.get('error_description') ||
      searchParams.get('error') ||
      hashParams.get('error');
    if (urlError) {
      this.scrubUrl();
      this.errorMsg.set(mapRecoveryErrorMessage(urlError));
      this.viewState.set('invalid');
      return;
    }

    const client = this.supabase.client;
    const { data: subData } = client.auth.onAuthStateChange((event, session) => {
      this.ngZone.run(() => {
        if (!session) return;
        const isValidEvent =
          event === 'PASSWORD_RECOVERY' || (event === 'SIGNED_IN' && hadRecoveryParams);
        if (isValidEvent && this.viewState() === 'verifying') {
          void this.prepareRecoveryForm(session.user.email ?? null);
        }
      });
    });
    this.authSub = subData.subscription;

    // 1. Token hash template (recommended for PKCE clients)
    const tokenHash = searchParams.get('token_hash') || hashParams.get('token_hash');
    const typeParam = searchParams.get('type') || hashParams.get('type');
    if (tokenHash && typeParam === 'recovery') {
      const { data, error } = await client.auth.verifyOtp({
        token_hash: tokenHash,
        type: 'recovery',
      });
      this.scrubUrl();
      if (error) {
        this.clearFallbackTimer();
        this.errorMsg.set(mapRecoveryErrorMessage(error.message));
        this.viewState.set('invalid');
        return;
      }
      await this.prepareRecoveryForm(data.user?.email ?? data.session?.user.email ?? null);
      return;
    }

    // 2. Default Supabase implicit-flow recovery link (#access_token=...&refresh_token=...&type=recovery)
    const accessToken = hashParams.get('access_token') || searchParams.get('access_token');
    const refreshToken = hashParams.get('refresh_token') || searchParams.get('refresh_token');
    if (accessToken && refreshToken && typeParam === 'recovery') {
      const { data, error } = await client.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      this.scrubUrl();
      if (error) {
        this.clearFallbackTimer();
        this.errorMsg.set(mapRecoveryErrorMessage(error.message));
        this.viewState.set('invalid');
        return;
      }
      await this.prepareRecoveryForm(data.user?.email ?? data.session?.user.email ?? null);
      return;
    }

    // 3. Verified session handed off directly by native Android deep-link handler
    if (isNativeVerified) {
      const { data: sessionData } = await client.auth.getSession();
      if (sessionData.session) {
        this.scrubUrl();
        await this.prepareRecoveryForm(sessionData.session.user.email ?? null);
        return;
      }
    }

    // 4. PKCE ?code=... recovery callback (wait for auth state exchange or exchange manually)
    if (hadRecoveryParams) {
      const code = searchParams.get('code');
      if (code) {
        const { data, error } = await client.auth.exchangeCodeForSession(code);
        if (!error && data.session) {
          this.scrubUrl();
          await this.prepareRecoveryForm(data.session.user.email ?? null);
          return;
        }
      }

      this.fallbackTimer = setTimeout(() => {
        this.ngZone.run(() => {
          if (this.viewState() === 'verifying') {
            this.errorMsg.set(
              'El enlace de recuperación expiró o ya fue utilizado. Solicita uno nuevo.'
            );
            this.viewState.set('invalid');
          }
        });
      }, 6000);
      return;
    }

    // Never allow an unrelated pre-existing session to change its password without a recovery credential
    this.errorMsg.set('Abre este enlace directamente desde el correo de recuperación.');
    this.viewState.set('invalid');
  }

  ngOnDestroy(): void {
    this.authSub?.unsubscribe();
    this.clearFallbackTimer();
  }

  private async prepareRecoveryForm(email: string | null): Promise<void> {
    if (this.handlingSession) return;
    this.handlingSession = true;
    this.clearFallbackTimer();
    this.errorMsg.set(null);
    this.recoveryEmail.set(email);

    const client = this.supabase.client;
    if (!client) {
      this.viewState.set('invalid');
      return;
    }

    try {
      const [aalRes, factorsRes] = await Promise.all([
        client.auth.mfa.getAuthenticatorAssuranceLevel(),
        client.auth.mfa.listFactors(),
      ]);
      const verified = (factorsRes.data?.totp ?? [])
        .filter((f) => f.status === 'verified')
        .map((f) => ({
          id: f.id,
          friendlyName: f.friendly_name?.trim() || 'Autenticador TOTP',
        }));

      if (verified.length > 0 && aalRes.data?.currentLevel !== 'aal2') {
        this.totpFactors.set(verified);
        this.selectedFactorId = verified[0].id;
        this.viewState.set('mfa');
        return;
      }
    } catch {
      // Proceed to form; Supabase Auth still enforces AAL2 server-side
    }

    this.viewState.set('form');
  }

  async submitMfaChallenge(): Promise<void> {
    if (this.isSubmitting()) return;
    const client = this.supabase.client;
    const factorId = this.selectedFactorId || this.totpFactors()[0]?.id;
    const code = this.totpCode.replace(/\s+/g, '');
    if (!client || !factorId) {
      this.errorMsg.set('No se encontró un autenticador verificado.');
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      this.errorMsg.set('Introduce el código numérico de 6 dígitos.');
      return;
    }

    this.isSubmitting.set(true);
    this.errorMsg.set(null);
    try {
      const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
      if (error) {
        this.errorMsg.set('Código 2FA inválido o expirado. Intenta nuevamente.');
        return;
      }
      this.totpCode = '';
      this.viewState.set('form');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  async submitNewPassword(): Promise<void> {
    if (this.isSubmitting()) return;
    const validationErr = validateRecoveryPassword(this.newPassword, this.confirmPassword);
    if (validationErr) {
      this.errorMsg.set(validationErr);
      return;
    }

    const client = this.supabase.client;
    if (!client) {
      this.errorMsg.set('No hay conexión disponible con el servidor.');
      return;
    }

    this.isSubmitting.set(true);
    this.errorMsg.set(null);
    try {
      const { error } = await client.auth.updateUser({ password: this.newPassword });
      if (error) {
        this.errorMsg.set(mapRecoveryErrorMessage(error.message));
        return;
      }
      this.newPassword = '';
      this.confirmPassword = '';
      this.viewState.set('success');
      await this.appToast.show('Contraseña actualizada');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  async enterApp(): Promise<void> {
    this.isSubmitting.set(true);
    try {
      await this.store.syncFromCloud();
      if (this.store.isAuthenticated()) {
        const dest = this.store.isProUser() ? '/pro/queue' : '/client/home';
        await this.router.navigateByUrl(dest, { replaceUrl: true });
      } else {
        await this.router.navigateByUrl('/auth', { replaceUrl: true });
      }
    } finally {
      this.isSubmitting.set(false);
    }
  }

  async signOutAndGoToAuth(): Promise<void> {
    this.isSubmitting.set(true);
    try {
      await this.supabase.client?.auth.signOut().catch(() => null);
      await this.router.navigateByUrl('/auth', { replaceUrl: true });
    } finally {
      this.isSubmitting.set(false);
    }
  }

  goToAuth(): void {
    void this.router.navigateByUrl('/auth', { replaceUrl: true });
  }

  private scrubUrl(): void {
    if (typeof window !== 'undefined' && typeof window.history?.replaceState === 'function') {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }

  private clearFallbackTimer(): void {
    if (this.fallbackTimer) {
      clearTimeout(this.fallbackTimer);
      this.fallbackTimer = undefined;
    }
  }
}
