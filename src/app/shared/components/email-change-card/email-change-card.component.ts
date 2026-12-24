import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon, ToastController } from '@ionic/angular/standalone';
import { BarbershopStoreService } from '../../../core/services/barbershop-store.service';

@Component({
  selector: 'app-email-change-card',
  standalone: true,
  imports: [CommonModule, FormsModule, IonIcon],
  templateUrl: './email-change-card.component.html',
  styleUrls: ['./email-change-card.component.scss'],
})
export class EmailChangeCardComponent {
  private toastCtrl = inject(ToastController);
  store = inject(BarbershopStoreService);

  isEditing = signal(false);
  isSubmitting = signal(false);
  newEmail = '';
  otpCode = '';
  errorMessage = signal('');
  demoCodeNotice = signal('');

  openForm(): void {
    this.errorMessage.set('');
    this.demoCodeNotice.set('');
    this.newEmail = '';
    this.otpCode = '';
    this.isEditing.set(true);
  }

  cancel(): void {
    this.store.cancelPendingEmailChange();
    this.isEditing.set(false);
    this.errorMessage.set('');
    this.demoCodeNotice.set('');
    this.newEmail = '';
    this.otpCode = '';
  }

  async sendVerification(): Promise<void> {
    this.errorMessage.set('');
    this.isSubmitting.set(true);
    try {
      const res = await this.store.requestEmailChange(this.newEmail);
      if (!res.ok) {
        this.errorMessage.set(res.error ?? 'No se pudo iniciar el cambio de correo.');
        return;
      }
      if (res.mode === 'local_otp' && res.demoCode) {
        this.demoCodeNotice.set(res.demoCode);
        await this.toast(`Código de verificación enviado (demo: ${res.demoCode})`);
      } else {
        await this.toast('Revisa tu bandeja para confirmar el nuevo correo.');
      }
    } finally {
      this.isSubmitting.set(false);
    }
  }

  async verifyCode(): Promise<void> {
    this.errorMessage.set('');
    const res = this.store.confirmEmailChangeWithCode(this.otpCode);
    if (!res.ok) {
      this.errorMessage.set(res.error ?? 'Código inválido.');
      return;
    }
    this.isEditing.set(false);
    this.demoCodeNotice.set('');
    this.newEmail = '';
    this.otpCode = '';
    await this.toast('Correo actualizado y verificado.');
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toastCtrl.create({
      message,
      duration: 2800,
      position: 'top',
      color: 'dark',
    });
    await t.present();
  }
}
