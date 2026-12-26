import { Component, inject } from '@angular/core';
import { MobilePushService } from '../../core/services/mobile-push.service';

@Component({
  selector: 'app-notification-settings',
  standalone: true,
  template: `
    @if (push.available()) {
      <section>
        <h2>Notificaciones</h2>
        @if (push.registered()) {
          <label><input type="checkbox" [checked]="push.preferences().chat" [disabled]="push.busy()"
            (change)="push.toggle('chat')" /> Chat</label>
          <label><input type="checkbox" [checked]="push.preferences().bookings" [disabled]="push.busy()"
            (change)="push.toggle('bookings')" /> Turnos y reservas</label>
        } @else {
          <button type="button" [disabled]="push.busy()" (click)="push.enable()">Activar notificaciones</button>
          @if (push.error()) {
            <button type="button" (click)="push.openAndroidSettings()">Abrir ajustes de Android</button>
          }
        }
        @if (push.error()) { <p role="status">{{ push.error() }}</p> }
      </section>
    }
  `,
  styles: [`
    section { background: var(--pj-panel); border: 1px solid var(--pj-line); border-radius: 12px; padding: 16px; }
    h2 { color: var(--pj-gold); font-size: 1.125rem; margin: 0 0 8px; }
    label { display: flex; align-items: center; gap: 12px; min-height: 48px; }
    input { width: 20px; height: 20px; accent-color: var(--pj-gold); }
    button { color: var(--pj-gold); background: transparent; font: inherit; min-height: 48px; padding-inline: 8px; }
  `],
})
export class NotificationSettingsComponent {
  readonly push = inject(MobilePushService);
}
