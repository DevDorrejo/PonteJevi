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
    // Future cloud upgrade path: if Supabase + Google Web Client ID are configured on web,
    // Supabase OAuth redirect can be initiated cleanly here.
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
