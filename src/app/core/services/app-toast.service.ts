import { Injectable, inject } from '@angular/core';
import { ToastController } from '@ionic/angular/standalone';

export type ToastTone = 'default' | 'success' | 'danger';

export interface AppToastOptions {
  duration?: number;
  position?: 'bottom' | 'top';
  tone?: ToastTone;
}

@Injectable({ providedIn: 'root' })
export class AppToastService {
  private toastCtrl = inject(ToastController);

  async show(message: string, options: AppToastOptions = {}): Promise<void> {
    const tone = options.tone ?? 'default';
    const cssClass = ['pj-toast'];
    if (tone === 'success') cssClass.push('pj-toast-success');
    if (tone === 'danger') cssClass.push('pj-toast-danger');

    const toast = await this.toastCtrl.create({
      message,
      duration: options.duration ?? 2100,
      position: options.position ?? 'bottom',
      cssClass,
    });
    await toast.present();
  }
}
