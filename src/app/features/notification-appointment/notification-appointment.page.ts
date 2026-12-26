import { DatePipe } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonContent } from '@ionic/angular/standalone';
import { AppointmentItem } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { CloudSyncService } from '../../core/services/cloud-sync.service';
import { ScheduleChatPanelComponent } from '../../shared/components/schedule-chat-panel/schedule-chat-panel.component';

@Component({
  selector: 'app-notification-appointment',
  standalone: true,
  imports: [DatePipe, IonContent, RouterLink, ScheduleChatPanelComponent],
  template: `
    <ion-content>
      <main>
        <a [routerLink]="store.isProUser() ? '/pro/queue' : '/client/home'">Volver a {{ store.isProUser() ? 'Agenda' : 'Inicio' }}</a>
        @if (loading()) {
          <p role="status">Cargando turno…</p>
        } @else if (appointment(); as item) {
          <h1>{{ item.serviceName }}</h1>
          <p>{{ item.scheduledAt | date:'medium' }}</p>
          <p>{{ statusLabels[item.status] }}</p>
          @if (store.currentUser(); as user) {
            <app-schedule-chat-panel [appointmentId]="item.id" [viewerId]="user.id"
              [viewerName]="user.name" [viewerRole]="user.role"
              [peerName]="user.role === 'client' ? item.barberName : item.clientName"></app-schedule-chat-panel>
          }
        } @else {
          <h1>Turno no disponible</h1>
          <p>Consulta la agenda o vuelve a intentarlo cuando tengas conexión.</p>
        }
      </main>
    </ion-content>
  `,
  styles: [`
    main { max-width: 720px; margin: auto; padding: 24px 16px; }
    a { color: var(--pj-gold); display: inline-flex; align-items: center; min-height: 48px; }
  `],
})
export class NotificationAppointmentPage {
  readonly store = inject(BarbershopStoreService);
  private cloud = inject(CloudSyncService);
  private destroyRef = inject(DestroyRef);
  readonly loading = signal(true);
  readonly appointment = signal<AppointmentItem | null>(null);
  readonly statusLabels = {
    pending: 'Pendiente',
    confirmed: 'Confirmado',
    called: 'Te llamaron a la silla',
    in_service: 'En servicio',
    completed: 'Completado',
    cancelled: 'Cancelado',
    no_show: 'No asistió',
  };
  private sequence = 0;

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      void this.open(params.get('id') ?? '');
    });
  }

  private async open(id: string): Promise<void> {
    const sequence = ++this.sequence;
    this.loading.set(true);
    this.appointment.set(null);
    const user = this.store.currentUser();
    try {
      const row = user && await this.cloud.fetchAppointment(id);
      if (sequence !== this.sequence || this.destroyRef.destroyed || this.store.currentUser()?.id !== user?.id) return;
      if (row) {
        const barber = this.store.getBarberById(String(row['barber_id']));
        this.appointment.set(this.cloud.appointmentFromRow(row, barber ?? undefined, this.store.shops()));
      }
    } finally {
      if (sequence === this.sequence && !this.destroyRef.destroyed) this.loading.set(false);
    }
  }
}
