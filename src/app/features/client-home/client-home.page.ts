import { Component, ViewChild, computed, inject, signal } from '@angular/core';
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
  IonHeader,
  IonIcon,
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
  IonList,
  IonModal,
  IonRefresher,
  IonRefresherContent,
  IonSegment,
  IonSegmentButton,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular/standalone';
import { AppointmentItem, AppointmentStatus } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { LongPressDirective } from '../../shared/directives/long-press.directive';
import { PinchZoomDirective } from '../../shared/directives/pinch-zoom.directive';

@Component({
  selector: 'app-client-home',
  standalone: true,
  imports: [
    RouterLink,
    LongPressDirective,
    PinchZoomDirective,
    IonButton,
    IonCard,
    IonCardContent,
    IonContent,
    IonFab,
    IonFabButton,
    IonHeader,
    IonIcon,
    IonItem,
    IonItemOption,
    IonItemOptions,
    IonItemSliding,
    IonLabel,
    IonList,
    IonModal,
    IonRefresher,
    IonRefresherContent,
    IonSegment,
    IonSegmentButton,
    IonTitle,
    IonToolbar,
  ],
  templateUrl: './client-home.page.html',
  styleUrls: ['./client-home.page.scss'],
})
export class ClientHomePage {
  @ViewChild('zoomRef') zoomDirective?: PinchZoomDirective;

  store = inject(BarbershopStoreService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private actionSheetCtrl = inject(ActionSheetController);
  private alertCtrl = inject(AlertController);

  activeTab = signal<'upcoming' | 'history'>('upcoming');
  pressingId = signal<string | null>(null);
  isZoomModalOpen = signal<boolean>(false);
  previewImageSrc = signal<string>('assets/brand/guia-degradado.svg');
  previewTitle = signal<string>('Guía técnica de corte');
  currentZoom = signal<number>(1);

  visibleAppointments = computed(() =>
    this.activeTab() === 'upcoming'
      ? this.store.clientUpcoming()
      : this.store.clientHistory()
  );

  onTabChange(event: CustomEvent): void {
    const value = event.detail.value;
    if (value === 'upcoming' || value === 'history') {
      this.activeTab.set(value);
    }
  }

  handleRefresh(event: CustomEvent): void {
    this.store.refreshFromStorage();
    setTimeout(async () => {
      (event.target as HTMLIonRefresherElement).complete();
      const toast = await this.toastCtrl.create({
        message: 'Estado de tus turnos actualizado',
        duration: 1400,
        position: 'bottom',
        color: 'dark',
      });
      await toast.present();
    }, 350);
  }

  async simulateCall(appointment: AppointmentItem): Promise<void> {
    this.store.simulateIncomingBarberCall(appointment.id, 1800);
    const toast = await this.toastCtrl.create({
      message: `Simulando llamado de ${appointment.barberName} en 2 segundos...`,
      duration: 1800,
      position: 'bottom',
      color: 'dark',
    });
    await toast.present();
  }

  async confirmArrival(appointment: AppointmentItem): Promise<void> {
    this.store.confirmClientAtChair(appointment.id);
    const toast = await this.toastCtrl.create({
      message: `Confirmaste llegada con ${appointment.barberName}. Ya estás en silla.`,
      duration: 2200,
      position: 'bottom',
      color: 'success',
    });
    await toast.present();
  }

  async switchQuickToBarber(): Promise<void> {
    this.store.switchDemoRole('barber');
    await this.router.navigateByUrl('/pro/queue', { replaceUrl: true });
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
      void this.cancelWithUndo(appointment, sliding);
    }
  }

  async openEditAppointment(
    appointment: AppointmentItem,
    sliding?: IonItemSliding
  ): Promise<void> {
    await sliding?.close();
    const alert = await this.alertCtrl.create({
      header: 'Editar turno',
      subHeader: `${appointment.serviceName} · ${appointment.barberName}`,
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
          placeholder: 'Nota para el barbero (opcional)',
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
                ? 'Turno actualizado correctamente'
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

  async cancelWithUndo(
    appointment: AppointmentItem,
    sliding?: IonItemSliding
  ): Promise<void> {
    await sliding?.close();
    const removed = this.store.cancelAppointment(appointment.id);
    if (!removed) {
      return;
    }

    const toast = await this.toastCtrl.create({
      message: `Turno eliminado: ${removed.serviceName}`,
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

  openReferenceZoom(appointment: AppointmentItem): void {
    this.previewImageSrc.set(appointment.referenceImage || 'assets/brand/guia-degradado.svg');
    this.previewTitle.set(`${appointment.serviceName} · ${appointment.barberName}`);
    this.currentZoom.set(1);
    this.isZoomModalOpen.set(true);
  }

  closeZoomModal(): void {
    this.isZoomModalOpen.set(false);
    this.currentZoom.set(1);
  }

  async openAppointmentActions(appointment: AppointmentItem): Promise<void> {
    this.pressingId.set(appointment.id);

    const buttons: Array<{
      text: string;
      role?: string;
      handler: () => void;
    }> = [
      {
        text: 'Ver guía / referencia con zoom',
        handler: () => {
          this.openReferenceZoom(appointment);
        },
      },
      {
        text: 'Ver detalle del turno',
        handler: () => {
          void this.showDetailsAlert(appointment);
        },
      },
    ];

    if (appointment.status === 'confirmed' || appointment.status === 'pending') {
      buttons.unshift({
        text: 'Simular llamado del barbero',
        handler: () => {
          void this.simulateCall(appointment);
        },
      });
    }

    if (appointment.status === 'called') {
      buttons.unshift({
        text: 'Confirmar llegada a silla',
        handler: () => {
          void this.confirmArrival(appointment);
        },
      });
    }

    if (appointment.status === 'completed') {
      buttons.push({
        text: 'Volver a agendar con este barbero',
        handler: () => {
          void this.router.navigate(['/client/book'], {
            queryParams: { barberId: appointment.barberId },
          });
        },
      });
    } else {
      buttons.unshift({
        text: 'Editar turno',
        handler: () => {
          void this.openEditAppointment(appointment);
        },
      });
      buttons.push({
        text: 'Borrar turno',
        role: 'destructive',
        handler: () => {
          void this.cancelWithUndo(appointment);
        },
      });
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

  statusLabel(status: AppointmentStatus): string {
    switch (status) {
      case 'called':
        return '¡TE ESTÁN LLAMANDO!';
      case 'in_service':
        return 'EN SILLA';
      case 'completed':
        return 'FINALIZADA';
      case 'pending':
        return 'PENDIENTE';
      default:
        return 'RESERVADA';
    }
  }

  private async showDetailsAlert(apt: AppointmentItem): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: apt.serviceName,
      subHeader: `${apt.barberName} · ${apt.shopName}`,
      message: `Cliente: ${apt.clientName} · ${apt.dateLabel} a las ${apt.timeLabel} · ${apt.chairCode} · RD$ ${apt.priceDop}${
        apt.notes ? ` · Nota: ${apt.notes}` : ''
      }`,
      buttons: ['Entendido'],
    });
    await alert.present();
  }
}
