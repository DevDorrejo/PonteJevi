import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseClient, createClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';
import { NetworkService } from './network.service';

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  private network = inject(NetworkService);
  private _client: SupabaseClient | null = null;

  private readonly hasEnv =
    Boolean(environment.supabaseUrl?.trim()) && Boolean(environment.supabaseAnonKey?.trim());

  isConfigured = signal<boolean>(this.hasEnv);
  isCloudReady = computed<boolean>(() => this.isConfigured() && this.network.isOnline());

  get client(): SupabaseClient | null {
    if (!this.hasEnv) {
      return null;
    }
    if (!this._client) {
      this._client = createClient(
        environment.supabaseUrl.trim(),
        environment.supabaseAnonKey.trim(),
        {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
          },
        }
      );
    }
    return this._client;
  }

  /**
   * Uploads a cut reference photo to the `cut-images` bucket when Supabase is configured
   * and online; otherwise converts the file to a local DataURL so offline/demo mode works.
   */
  async uploadCutImage(ownerId: string, file: File): Promise<string> {
    const supabase = this.client;
    if (supabase && this.network.isOnline()) {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
      const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'svg'].includes(ext) ? ext : 'jpg';
      const filePath = `${ownerId}/${crypto.randomUUID()}.${safeExt}`;
      const { error } = await supabase.storage.from('cut-images').upload(filePath, file, {
        upsert: true,
        contentType: file.type || 'image/jpeg',
      });
      if (!error) {
        const { data } = supabase.storage.from('cut-images').getPublicUrl(filePath);
        if (data?.publicUrl) {
          return data.publicUrl;
        }
      }
    }

    return this.readFileAsDataUrl(file);
  }

  private readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('No se pudo leer la imagen seleccionada.'));
        }
      };
      reader.onerror = () => reject(new Error('Error leyendo la imagen seleccionada.'));
      reader.readAsDataURL(file);
    });
  }
}
