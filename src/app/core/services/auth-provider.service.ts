import { Injectable, inject } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { environment } from '../../../environments/environment';
import { SupabaseService } from './supabase.service';

interface GoogleAccountPickerBridge {
  pickGoogleAccount(): Promise<{ email: string; accountType?: string }>;
  signInWithGoogleCredential(options: {
    serverClientId: string;
    nonce?: string;
  }): Promise<{ idToken: string; email?: string; displayName?: string }>;
}

interface GoogleIdentityCredentialResponse {
  credential?: string;
}

interface GoogleIdentityGlobal {
  accounts?: {
    id?: {
      initialize(config: {
        client_id: string;
        nonce?: string;
        ux_mode?: 'popup' | 'redirect';
        context?: 'signin' | 'signup' | 'use';
        auto_select?: boolean;
        callback: (response: GoogleIdentityCredentialResponse) => void;
      }): void;
      renderButton(
        parent: HTMLElement,
        options: {
          type?: 'standard' | 'icon';
          theme?: 'outline' | 'filled_blue' | 'filled_black';
          size?: 'large' | 'medium' | 'small';
          text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
          shape?: 'rectangular' | 'pill' | 'circle' | 'square';
          locale?: string;
          width?: number;
        }
      ): void;
      cancel?(): void;
    };
  };
}

export interface NativeGoogleSignInResult {
  ok: boolean;
  cancelled?: boolean;
  fallbackToBrowser?: boolean;
  userId?: string;
  email?: string;
  displayName?: string;
  isSuperAdmin?: boolean;
  error?: string;
}

async function generateNoncePair(): Promise<{ raw: string; hashed: string }> {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const raw = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return { raw, hashed };
}

const GIS_SCRIPT_ID = 'google-identity-services-sdk';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

let gisLoadPromise: Promise<boolean> | null = null;

function getGoogleIdentityGlobal(): GoogleIdentityGlobal | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { google?: GoogleIdentityGlobal }).google;
  return candidate?.accounts?.id ? candidate : null;
}

function loadGoogleIdentityScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (getGoogleIdentityGlobal()) {
    return Promise.resolve(true);
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<boolean>((resolve) => {
    const finish = (ok: boolean) => {
      if (!ok) gisLoadPromise = null;
      resolve(ok);
    };

    const timeout = setTimeout(() => finish(Boolean(getGoogleIdentityGlobal())), 5000);
    const existing = document.getElementById(GIS_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener(
        'load',
        () => {
          clearTimeout(timeout);
          finish(Boolean(getGoogleIdentityGlobal()));
        },
        { once: true }
      );
      existing.addEventListener(
        'error',
        () => {
          clearTimeout(timeout);
          finish(false);
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.id = GIS_SCRIPT_ID;
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      clearTimeout(timeout);
      finish(Boolean(getGoogleIdentityGlobal()));
    };
    script.onerror = () => {
      clearTimeout(timeout);
      finish(false);
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

const GoogleAccountPicker =
  registerPlugin<GoogleAccountPickerBridge>('GoogleAccountPicker');

export interface GoogleAccountPickResult {
  email: string;
  displayName: string;
  cancelled?: boolean;
  unsupportedOnWeb?: boolean;
  error?: string;
}

function deriveNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  const cleaned = local
    .replace(/[._-]+/g, ' ')
    .replace(/\d+/g, '')
    .trim();
  if (!cleaned) {
    return 'Usuario Google';
  }
  return cleaned
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

@Injectable({ providedIn: 'root' })
export class AuthProviderService {
  private supabase = inject(SupabaseService);

  readonly appleAuthEnabled = Boolean(environment.appleAuthEnabled);
  readonly showDemoShortcuts = Boolean(environment.showDemoShortcuts);
  readonly hasGoogleOAuthClientId = Boolean(environment.googleWebClientId?.trim());

  async renderWebGoogleButton(
    container: HTMLElement,
    onResult: (res: NativeGoogleSignInResult) => void
  ): Promise<boolean> {
    const client = this.supabase.client;
    if (
      Capacitor.isNativePlatform() ||
      !this.hasGoogleOAuthClientId ||
      !client ||
      !this.supabase.isCloudReady()
    ) {
      return false;
    }

    const loaded = await loadGoogleIdentityScript();
    const gsi = getGoogleIdentityGlobal()?.accounts?.id;
    if (!loaded || !gsi) {
      return false;
    }

    try {
      const nonce = await generateNoncePair();
      container.replaceChildren();
      gsi.initialize({
        client_id: environment.googleWebClientId.trim(),
        nonce: nonce.hashed,
        ux_mode: 'popup',
        context: 'signin',
        auto_select: false,
        callback: (resp: GoogleIdentityCredentialResponse) => {
          void this.handleWebGoogleCredential(resp.credential ?? '', nonce.raw).then(onResult);
        },
      });
      const width = Math.min(360, Math.max(240, Math.floor(container.clientWidth || 320)));
      gsi.renderButton(container, {
        type: 'standard',
        theme: 'filled_black',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        locale: 'es',
        width,
      });
      return true;
    } catch {
      return false;
    }
  }

  private async handleWebGoogleCredential(
    idToken: string,
    rawNonce: string
  ): Promise<NativeGoogleSignInResult> {
    const client = this.supabase.client;
    if (!client || !idToken) {
      return { ok: false, error: 'No se recibió credencial de Google.' };
    }

    const { data, error } = await client.auth.signInWithIdToken({
      provider: 'google',
      token: idToken,
      nonce: rawNonce,
    });
    if (error || !data.user) {
      return {
        ok: false,
        error: error?.message ?? 'No se pudo validar la sesión con Google.',
      };
    }

    const email = (data.user.email ?? '').trim().toLowerCase();
    const displayName =
      typeof data.user.user_metadata?.['full_name'] === 'string'
        ? data.user.user_metadata['full_name']
        : typeof data.user.user_metadata?.['name'] === 'string'
          ? data.user.user_metadata['name']
          : deriveNameFromEmail(email);

    return {
      ok: true,
      userId: data.user.id,
      email,
      displayName,
      isSuperAdmin: Boolean(data.user.app_metadata?.['is_super_admin']),
    };
  }

  async signInWithNativeGoogle(): Promise<NativeGoogleSignInResult> {
    const client = this.supabase.client;
    if (
      !Capacitor.isNativePlatform() ||
      !this.hasGoogleOAuthClientId ||
      !client ||
      !this.supabase.isCloudReady()
    ) {
      return { ok: false, fallbackToBrowser: true };
    }

    try {
      const nonce = await generateNoncePair();
      const cred = await GoogleAccountPicker.signInWithGoogleCredential({
        serverClientId: environment.googleWebClientId.trim(),
        nonce: nonce.hashed,
      });
      if (!cred.idToken) {
        return { ok: false, fallbackToBrowser: true, error: 'Token de Google no recibido.' };
      }

      const { data, error } = await client.auth.signInWithIdToken({
        provider: 'google',
        token: cred.idToken,
        nonce: nonce.raw,
      });
      if (error || !data.user) {
        return {
          ok: false,
          fallbackToBrowser: false,
          error: error?.message ?? 'No se pudo validar la sesión con Google.',
        };
      }

      const email = (data.user.email ?? cred.email ?? '').trim().toLowerCase();
      const displayName =
        cred.displayName?.trim() ||
        (typeof data.user.user_metadata?.['full_name'] === 'string'
          ? data.user.user_metadata['full_name']
          : deriveNameFromEmail(email));

      return {
        ok: true,
        userId: data.user.id,
        email,
        displayName,
        isSuperAdmin: Boolean(data.user.app_metadata?.['is_super_admin']),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      const upper = msg.toUpperCase();
      if (upper.includes('CANCEL')) {
        return { ok: false, cancelled: true };
      }
      if (upper.includes('UNSUPPORTED') || upper.includes('NO_CREDENTIAL')) {
        return {
          ok: false,
          fallbackToBrowser: true,
          error: 'Acceso nativo no disponible, abriendo selector web...',
        };
      }
      if (upper.includes('REAUTH') || upper.includes('UNREGISTERED')) {
        return {
          ok: false,
          fallbackToBrowser: false,
          error:
            'Google rechazó la app Android (falta registrar el cliente OAuth Android con el SHA-1 en Google Cloud).',
        };
      }
      return {
        ok: false,
        fallbackToBrowser: false,
        error: 'No se pudo completar el acceso nativo con Google. Intenta de nuevo.',
      };
    }
  }

  async signInWithGoogleOAuth(): Promise<{ ok: boolean; error?: string }> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady()) {
      return { ok: false, error: 'Sin conexión con el servidor de autenticación.' };
    }
    const redirectTo = Capacitor.isNativePlatform()
      ? 'pontejevi://auth-callback'
      : `${window.location.origin}/auth`;
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  }

  async pickGoogleAccount(): Promise<GoogleAccountPickResult> {
    if (!Capacitor.isNativePlatform()) {
      return { email: '', displayName: '', unsupportedOnWeb: true };
    }

    try {
      const picked = await GoogleAccountPicker.pickGoogleAccount();
      const email = (picked.email ?? '').trim().toLowerCase();
      if (!email) {
        return { email: '', displayName: '', cancelled: true };
      }
      return {
        email,
        displayName: deriveNameFromEmail(email),
      };
    } catch (err) {
      const msg = String(err ?? '');
      if (msg.toUpperCase().includes('CANCEL')) {
        return { email: '', displayName: '', cancelled: true };
      }
      return {
        email: '',
        displayName: '',
        unsupportedOnWeb: true,
        error: 'No se pudo abrir el selector de Google del dispositivo.',
      };
    }
  }

  async signInWithApple(): Promise<{ ok: boolean; error?: string }> {
    if (!this.appleAuthEnabled) {
      return {
        ok: false,
        error: 'Inicio de sesión con Apple disponible próximamente.',
      };
    }
    if (this.supabase.isCloudReady() && this.supabase.client) {
      const { error } = await this.supabase.client.auth.signInWithOAuth({
        provider: 'apple',
      });
      if (error) {
        return { ok: false, error: error.message };
      }
      return { ok: true };
    }
    return {
      ok: false,
      error: 'Configura Apple Sign-In en Supabase para activar esta opción.',
    };
  }
}
