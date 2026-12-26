import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseClient, createClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';
import { NetworkService } from './network.service';

export function thumbnailUrl(url: string): string {
  return url.replace(/(\/storage\/v1\/object\/public\/(?:shop-images|cut-images)\/[^/]+\/[a-f0-9-]{36})\.full\.(?:jpg|jpeg|png|webp)$/, '$1.thumb.jpg');
}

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
            detectSessionInUrl: true,
            flowType: 'pkce',
          },
        }
      );
    }
    return this._client;
  }

  async uploadCutImage(ownerId: string, file: File): Promise<string> {
    return this.uploadToBucket('cut-images', ownerId, file);
  }

  async uploadShopImage(ownerId: string, file: File): Promise<string> {
    return this.uploadToBucket('shop-images', ownerId, file);
  }

  async uploadReferenceImage(clientId: string, file: File): Promise<string> {
    return this.uploadPrivateToBucket('reference-images', clientId, file);
  }

  async uploadPaymentReceipt(ownerId: string, file: File): Promise<string> {
    return this.uploadPrivateToBucket('payment-receipts', ownerId, file);
  }

  async uploadClientOrderReceipt(clientId: string, file: File): Promise<string> {
    const processedFile = await this.compressImageFile(file);
    const supabase = this.client;
    if (supabase && this.network.isOnline()) {
      const ext = processedFile.name.split('.').pop()?.toLowerCase() || 'jpg';
      const safeExt = ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? ext : 'jpg';
      const filePath = `${clientId}/${crypto.randomUUID()}.${safeExt}`;
      const { error } = await supabase.storage.from('payment-receipts').upload(filePath, processedFile, {
        upsert: true,
        contentType: processedFile.type || 'image/jpeg',
      });
      if (!error) {
        return filePath;
      }
    }
    return this.readFileAsDataUrl(processedFile);
  }

  async getSignedPaymentReceiptUrl(pathOrUrl: string, expiresInSeconds = 3600): Promise<string | null> {
    const clean = (pathOrUrl ?? '').trim();
    if (!clean) return null;
    if (/^(https?:|data:image\/)/i.test(clean)) return clean;
    const supabase = this.client;
    if (!supabase || !this.network.isOnline()) return null;
    const { data, error } = await supabase.storage
      .from('payment-receipts')
      .createSignedUrl(clean, expiresInSeconds);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  }

  async compressImageFile(
    file: File,
    maxDimension = 1080,
    quality = 0.78
  ): Promise<File> {
    const isSvg =
      file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
    if (
      isSvg ||
      typeof document === 'undefined' ||
      typeof Image === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return file;
    }

    try {
      const objectUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('image-load-failed'));
          el.src = objectUrl;
        });

        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (!srcW || !srcH) return file;

        const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
        const targetW = Math.max(1, Math.round(srcW * scale));
        const targetH = Math.max(1, Math.round(srcH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return file;

        ctx.drawImage(img, 0, 0, targetW, targetH);

        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
        );
        if (!blob || blob.size === 0) return file;
        if (blob.size >= file.size && scale === 1) return file;

        const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
        return new File([blob], `${baseName}.jpg`, {
          type: 'image/jpeg',
          lastModified: Date.now(),
        });
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      return file;
    }
  }

  private async uploadToBucket(bucket: string, ownerId: string, file: File): Promise<string> {
    const processedFile = await this.compressImageFile(file);
    const supabase = this.client;
    if (supabase && this.network.isOnline()) {
      const ext = processedFile.name.split('.').pop()?.toLowerCase() || 'jpg';
      const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'svg'].includes(ext) ? ext : 'jpg';
      const storage = supabase.storage.from(bucket);
      const id = `${ownerId}/${crypto.randomUUID()}`;
      let variant = '';
      let thumbnailPath: string | undefined;
      if (processedFile.size > 80 * 1024 && safeExt !== 'svg') {
        const thumbnail = await this.compressImageFile(processedFile, 320, 0.72);
        if (thumbnail.type === 'image/jpeg' && thumbnail.size < processedFile.size) {
          const path = `${id}.thumb.jpg`;
          const { error } = await storage.upload(path, thumbnail, { contentType: 'image/jpeg', cacheControl: '86400' });
          if (!error) {
            variant = '.full';
            thumbnailPath = path;
          }
        }
      }
      const filePath = `${id}${variant}.${safeExt}`;
      const { error } = await storage.upload(filePath, processedFile, {
        contentType: processedFile.type || 'image/jpeg', cacheControl: '86400',
      });
      if (error && thumbnailPath) void storage.remove([thumbnailPath]);
      if (!error) {
        const { data } = supabase.storage.from(bucket).getPublicUrl(filePath);
        if (data?.publicUrl) {
          return data.publicUrl;
        }
      }
    }

    return this.readFileAsDataUrl(processedFile);
  }

  private async uploadPrivateToBucket(bucket: string, ownerId: string, file: File): Promise<string> {
    const processedFile = await this.compressImageFile(file);
    const supabase = this.client;
    if (supabase && this.network.isOnline()) {
      const ext = processedFile.name.split('.').pop()?.toLowerCase() || 'jpg';
      const safeExt = ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? ext : 'jpg';
      const filePath = `${ownerId}/${crypto.randomUUID()}.${safeExt}`;
      const { error } = await supabase.storage.from(bucket).upload(filePath, processedFile, {
        upsert: true,
        contentType: processedFile.type || 'image/jpeg',
      });
      if (!error) {
        const { data } = await supabase.storage
          .from(bucket)
          .createSignedUrl(filePath, 60 * 60 * 24 * 7);
        if (data?.signedUrl) {
          return data.signedUrl;
        }
      }
    }

    return this.readFileAsDataUrl(processedFile);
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
