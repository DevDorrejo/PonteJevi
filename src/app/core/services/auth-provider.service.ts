import { Injectable, inject } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { environment } from '../../../environments/environment';
import { SupabaseService } from './supabase.service';

interface GoogleAccountPickerBridge {
  pickGoogleAccount(): Promise<{ email: string; accountType?: string }>;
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
