import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  ActionSheetController,
  AlertController,
  IonButton,
  IonCard,
  IonCardContent,
  IonContent,
  IonFab,
  IonFabButton,
  IonIcon,
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
  IonList,
  IonRefresher,
  IonRefresherContent,
  IonSegment,
  IonSegmentButton,
  ToastController,
} from '@ionic/angular/standalone';
import { AppointmentItem } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { LongPressDirective } from '../../shared/directives/long-press.directive';

@Component({
  selector: 'app-pro-queue',
  standalone: true,
  imports: [
    RouterLink,
    LongPressDirective,
    IonButton,
    IonCard,
    IonCardContent,
    IonContent,
    IonFab,
    IonFabButton,
    IonIcon,
    IonItem,
    IonItemOption,
    IonItemOptions,
    IonItemSliding,
    IonLabel,
    IonList,
    IonRefresher,
    IonRefresherContent,
    IonSegment,
    IonSegmentButton,
  ],
  templateUrl: './pro-queue.page.html',
  styleUrls: ['./pro-queue.page.scss'],
})
export class ProQueuePage {
  store = inject(BarbershopStoreService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private actionSheetCtrl = inject(ActionSheetController);
  private alertCtrl = inject(AlertController);

  activeTab = signal<'waiting' | 'completed'>('waiting');
  pressingId = signal<string | null>(null);

  visibleQueue = computed(() =>
    this.activeTab() === 'waiting'
      ? this.store.barberWaitingQueue()
      : this.store.barberCompletedAppointments()
  );

  onTabChange(event: CustomEvent): void {
    const val = event.detail.value;
    if (val === 'waiting' || val === 'completed') {
      this.activeTab.set(val);
    }
  }

  handleRefresh(event: CustomEvent): void {
    this.store.refreshFromStorage();
    setTimeout(async () => {
      (event.target as HTMLIonRefresherElement).complete();
      const toast = await this.toastCtrl.create({
        message: 'Lista de turnos sincronizada',
        duration: 1400,
        position: 'bottom',
        color: 'dark',
      });
      await toast.present();
    }, 350);
  }

  async switchQuickToClient(): Promise<void> {
    this.store.switchDemoRole('client');
    await this.router.navigateByUrl('/client/home', { replaceUrl: true });
  }

  async callClient(appointment: AppointmentItem): Promise<void> {
    this.store.callClientToChair(appointment.id);
    const toast = await this.toastCtrl.create({
      message: `Llamando a ${appointment.clientName} (${appointment.chairCode})`,
      duration: 2200,
      position: 'bottom',
      color: 'warning',
    });
    await toast.present();
  }

  async seatClient(appointment: AppointmentItem): Promise<void> {
    this.store.confirmClientAtChair(appointment.id);
    const toast = await this.toastCtrl.create({
      message: `${appointment.clientName} pasó a silla`,
      duration: 1800,
      position: 'bottom',
      color: 'success',
    });
    await toast.present();
  }

  async finishService(appointment: AppointmentItem): Promise<void> {
    this.store.completeService(appointment.id);
    const toast = await this.toastCtrl.create({
      message: `Servicio finalizado · RD$ ${appointment.priceDop}`,
      duration: 2000,
      position: 'bottom',
      color: 'success',
    });
    await toast.present();
  }

  onItemSwipe(event: Event, appointment: AppointmentItem, sliding: IonItemSliding): void {
    const detail = (event as CustomEvent<{ side?: string }>).detail;
    if (appointment.status === 'completed') {
      void sliding.close();
      return;
    }
    if (detail?.side === 'start') {
      void this.openEditAppointment(appointment, sliding);
    } else if (detail?.side === 'end') {
      void this.removeAppointment(appointment, sliding);
    }
  }

  async openEditAppointment(
    appointment: AppointmentItem,
    sliding?: IonItemSliding
  ): Promise<void> {
    await sliding?.close();
    const alert = await this.alertCtrl.create({
      header: 'Editar turno',
      subHeader: `${appointment.clientName} · ${appointment.serviceName}`,
      inputs: [
        {
          name: 'dateLabel',
          type: 'text',
          value: appointment.dateLabel,
          placeholder: 'Día (ej. Hoy, Mañana)',
        },
        {
          name: 'timeLabel',
          type: 'text',
          value: appointment.timeLabel,
          placeholder: 'Hora (ej. 5:30 PM)',
        },
        {
          name: 'notes',
          type: 'text',
          value: appointment.notes ?? '',
          placeholder: 'Nota del turno (opcional)',
        },
      ],
      buttons: [
        {
          text: 'Cancelar',
          role: 'cancel',
        },
        {
          text: 'Guardar cambios',
          handler: async (data: { dateLabel?: string; timeLabel?: string; notes?: string }) => {
            const ok = this.store.updateAppointment(appointment.id, {
              dateLabel: data?.dateLabel ?? '',
              timeLabel: data?.timeLabel ?? '',
              notes: data?.notes ?? '',
            });
            const toast = await this.toastCtrl.create({
              message: ok
                ? `Turno actualizado: ${appointment.clientName}`
                : 'Completa el día y la hora para guardar.',
              duration: 1800,
              position: 'bottom',
              color: ok ? 'success' : 'warning',
            });
            await toast.present();
            return ok;
          },
        },
      ],
    });
    await alert.present();
  }

  async removeAppointment(
    appointment: AppointmentItem,
    sliding?: IonItemSliding
  ): Promise<void> {
    await sliding?.close();
    const removed = this.store.cancelAppointment(appointment.id);
    if (!removed) {
      return;
    }

    const toast = await this.toastCtrl.create({
      message: `Turno eliminado: ${removed.clientName}`,
      duration: 3400,
      position: 'bottom',
      color: 'dark',
      buttons: [
        {
          text: 'Deshacer',
          role: 'cancel',
          handler: () => {
            this.store.restoreAppointment(removed);
          },
        },
      ],
    });
    await toast.present();
  }

  async openQueueActions(appointment: AppointmentItem): Promise<void> {
    this.pressingId.set(appointment.id);

    const buttons: Array<{
      text: string;
      role?: string;
      handler: () => void;
    }> = [];

    if (appointment.status === 'confirmed' || appointment.status === 'pending') {
      buttons.push({
        text: 'Llamar a silla',
        handler: () => {
          void this.callClient(appointment);
        },
      });
    }

    if (appointment.status === 'called') {
      buttons.push({
        text: 'Marcar en silla',
        handler: () => {
          void this.seatClient(appointment);
        },
      });
    }

    if (appointment.status !== 'completed') {
      buttons.push(
        {
          text: 'Editar turno',
          handler: () => {
            void this.openEditAppointment(appointment);
          },
        },
        {
          text: 'Finalizar corte',
          handler: () => {
            void this.finishService(appointment);
          },
        },
        {
          text: 'Borrar turno',
          role: 'destructive',
          handler: () => {
            void this.removeAppointment(appointment);
          },
        }
      );
    }

    buttons.push({
      text: 'Cerrar',
      role: 'cancel',
      handler: () => {},
    });

    const sheet = await this.actionSheetCtrl.create({
      header: `${appointment.clientName} · ${appointment.serviceName}`,
      buttons,
    });
    await sheet.present();
    await sheet.onDidDismiss();
    this.pressingId.set(null);
  }
}
