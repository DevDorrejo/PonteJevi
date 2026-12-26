import { CommonModule } from '@angular/common';
import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon, IonModal } from '@ionic/angular/standalone';
import {
  SupportTicketCategory,
  generateSupportTicketCode,
  supportTicketOptions,
} from '../../../core/models/admin-ops.model';
import { AppToastService } from '../../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../../core/services/barbershop-store.service';
import { DiagnosticsService } from '../../../core/services/diagnostics.service';
import { NetworkService } from '../../../core/services/network.service';
import { SupabaseService } from '../../../core/services/supabase.service';

interface MyTicketSummary {
  id: string;
  ticketCode: string;
  subject: string;
  status: string;
  publicReply: string;
  createdAt: string;
}

@Component({
  selector: 'app-report-issue-card',
  standalone: true,
  imports: [CommonModule, FormsModule, IonIcon, IonModal],
  host: { '(window:resize)': 'positionCategories()' },
  template: `
    <section class="pj-help-card" aria-label="Soporte y reporte de problemas">
      <div class="pj-help-head">
        <div>
          <strong>Ayuda</strong>
        </div>
        <button type="button" class="pj-help-btn" (click)="openModal()">
          <ion-icon name="help-buoy-outline" aria-hidden="true"></ion-icon>
          <span>Reportar problema</span>
        </button>
      </div>
      @if (recentTickets().length > 0) {
        <div class="pj-ticket-mini-list">
          @for (t of recentTickets(); track t.id) {
            <div class="pj-ticket-mini">
              <div>
                <strong>{{ t.ticketCode }}</strong>
                <span>{{ t.subject }}</span>
                @if (t.publicReply) {
                  <small class="pj-ticket-reply">Soporte: {{ t.publicReply }}</small>
                }
              </div>
              <span class="pj-ticket-pill" [attr.data-status]="t.status">
                {{ statusLabel(t.status) }}
              </span>
            </div>
          }
        </div>
      }
    </section>

    <ion-modal
      [isOpen]="isOpen()"
      [canDismiss]="canDismiss"
      (didDismiss)="isOpen.set(false)"
      cssClass="pj-dialog-compact"
    >
      <ng-template>
        <div class="pj-help-modal" (scroll)="positionCategories()">
          <div class="pj-help-modal-head">
            <div>
              <span class="pj-help-kicker">SOPORTE PONTE JEVI</span>
              <h3>Reportar un problema</h3>
            </div>
            <button
              type="button"
              class="pj-help-close"
              (click)="isOpen.set(false)"
              [disabled]="isSubmitting()"
              aria-label="Cerrar"
            >
              <ion-icon name="close-outline" aria-hidden="true"></ion-icon>
            </button>
          </div>

          @if (createdTicketCode()) {
            <div class="pj-ticket-success">
              <ion-icon name="checkmark-circle-outline" aria-hidden="true"></ion-icon>
              <h4>Reporte enviado</h4>
              <p>Tu código de seguimiento es:</p>
              <div class="pj-code-box">
                <code>{{ createdTicketCode() }}</code>
                <button type="button" (click)="copyCode(createdTicketCode()!)">
                  <ion-icon name="copy-outline" aria-hidden="true"></ion-icon>
                  <span>Copiar</span>
                </button>
              </div>
              <button type="button" class="pj-help-submit" (click)="isOpen.set(false)">
                Entendido
              </button>
            </div>
          } @else {
            <form class="pj-help-form" (ngSubmit)="submitTicket()" (focusin)="onFormFocus($event)">
              <div class="pj-help-field" (keydown.escape)="onCategoryEscape($event)">
                <span id="report-category-label" class="pj-category-label">Categoría</span>
                <div
                  class="pj-category-picker"
                  [class.is-expanded]="categoryExpanded()"
                  [class.opens-up]="categoryOpensUp()"
                >
                  <button
                    #categoryTrigger
                    type="button"
                    class="pj-category-trigger"
                    [attr.aria-label]="'Categoría: ' + categoryLabel()"
                    aria-controls="report-category-options"
                    [attr.aria-expanded]="categoryExpanded()"
                    [disabled]="isSubmitting()"
                    (click)="toggleCategories()"
                  >
                    <span>{{ categoryLabel() }}</span>
                    <ion-icon name="chevron-down-outline" aria-hidden="true"></ion-icon>
                  </button>
                  <div
                    id="report-category-options"
                    class="pj-category-panel"
                    [attr.inert]="categoryExpanded() ? null : ''"
                    [attr.aria-hidden]="categoryExpanded() ? null : 'true'"
                  >
                    <div
                      class="pj-category-options"
                      role="group"
                      aria-labelledby="report-category-label"
                      [style.max-height.px]="categoryMaxHeight()"
                    >
                      @for (option of categories(); track option.value) {
                        <button
                          type="button"
                          class="pj-category-option"
                          [attr.aria-pressed]="category() === option.value"
                          [disabled]="isSubmitting()"
                          (click)="selectCategory(option.value)"
                        >
                          <span>{{ option.label }}</span>
                          @if (category() === option.value) {
                            <ion-icon name="checkmark-outline" aria-hidden="true"></ion-icon>
                          }
                        </button>
                      }
                    </div>
                  </div>
                </div>
              </div>

              <label class="pj-help-field">
                <span>Asunto *</span>
                <input
                  type="text"
                  name="subject"
                  [(ngModel)]="subject"
                  [readOnly]="isSubmitting()"
                  maxlength="160"
                  placeholder="Ej. No cargan mis turnos de hoy"
                />
              </label>

              <label class="pj-help-field">
                <span>Descripción detallada *</span>
                <textarea
                  name="description"
                  [(ngModel)]="description"
                  [readOnly]="isSubmitting()"
                  rows="4"
                  maxlength="2000"
                  placeholder="Cuéntanos qué estabas haciendo y qué ocurrió..."
                ></textarea>
              </label>

              <label class="pj-diag-choice">
                <input
                  type="checkbox"
                  name="includeDiagnostics"
                  [(ngModel)]="includeDiagnostics"
                  [disabled]="isSubmitting()"
                  aria-describedby="report-diagnostics-description"
                />
                <span>
                  <strong>Adjuntar información técnica</strong>
                  <small id="report-diagnostics-description">
                    Comparte la versión de la app, la pantalla actual y datos de conexión, cuenta y errores recientes con soporte.
                  </small>
                </span>
              </label>

              @if (submitError(); as error) {
                <p class="pj-help-error" role="alert">{{ error }}</p>
              }

              <button
                type="submit"
                class="pj-help-submit"
                [disabled]="isSubmitting()"
              >
                {{ isSubmitting() ? 'Enviando...' : 'Enviar reporte' }}
              </button>
            </form>
          }
        </div>
      </ng-template>
    </ion-modal>
  `,
  styles: [
    `
      .pj-help-card {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 14px;
        border-radius: 16px;
        background: var(--pj-surface, #16181c);
        border: 1px solid var(--pj-line, rgba(255, 255, 255, 0.08));
      }
      .pj-help-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .pj-help-kicker {
        display: block;
        font-size: 0.68rem;
        font-weight: 800;
        letter-spacing: 0.07em;
        color: var(--pj-gold, #dab978);
      }
      .pj-help-head strong {
        font-size: 0.96rem;
        color: var(--pj-text, #f3f4f6);
      }
      .pj-help-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 36px;
        padding: 0 12px;
        border-radius: 10px;
        border: 1px solid rgba(218, 185, 120, 0.45);
        background: rgba(218, 185, 120, 0.12);
        color: var(--pj-gold, #dab978);
        font-size: 0.78rem;
        font-weight: 700;
        cursor: pointer;
      }
      .pj-ticket-mini-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding-top: 4px;
        border-top: 1px solid var(--pj-line, rgba(255, 255, 255, 0.08));
      }
      .pj-ticket-mini {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 0.78rem;
      }
      .pj-ticket-mini > div {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .pj-ticket-mini strong {
        color: var(--pj-gold, #dab978);
        font-size: 0.74rem;
      }
      .pj-ticket-mini span {
        color: var(--pj-text, #f3f4f6);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .pj-ticket-reply {
        margin-top: 2px;
        font-size: 0.72rem;
        color: #93c5fd;
        line-height: 1.35;
      }
      .pj-ticket-pill {
        flex-shrink: 0;
        padding: 2px 8px;
        border-radius: 999px;
        font-size: 0.68rem;
        font-weight: 700;
        background: rgba(255, 255, 255, 0.08);
        color: #d1d5db;
      }
      .pj-ticket-pill[data-status='open'] {
        background: rgba(245, 158, 11, 0.16);
        color: #fbbf24;
      }
      .pj-ticket-pill[data-status='in_progress'] {
        background: rgba(59, 130, 246, 0.18);
        color: #60a5fa;
      }
      .pj-ticket-pill[data-status='resolved'],
      .pj-ticket-pill[data-status='closed'] {
        background: rgba(34, 197, 94, 0.16);
        color: #4ade80;
      }
      .pj-help-modal {
        padding: 16px;
        max-height: min(70dvh, 100%);
        overflow-y: auto;
        background: #14161a;
        color: #f3f4f6;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .pj-help-modal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .pj-help-modal-head h3 {
        margin: 2px 0 0;
        font-size: 1.05rem;
      }
      .pj-help-close {
        width: 34px;
        height: 34px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.05);
        color: #f3f4f6;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
      .pj-help-form {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .pj-help-field {
        display: flex;
        flex-direction: column;
        gap: 5px;
        font-size: 0.78rem;
        color: #9aa0a6;
      }
      .pj-help-field input,
      .pj-help-field textarea {
        width: 100%;
        padding: 10px 12px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: #0d0f12;
        color: #f3f4f6;
        font-size: 0.88rem;
      }
      .pj-category-label {
        font-size: 1rem;
        line-height: 1.4;
        font-weight: 600;
        color: var(--pj-light);
      }
      .pj-category-picker {
        position: relative;
        border: 1.5px solid var(--pj-select-border);
        border-radius: 12px;
        background: var(--pj-select-bg);
        transition: border-color 180ms ease, border-radius 180ms ease;
      }
      .pj-category-picker.is-expanded,
      .pj-category-picker:focus-within {
        border-color: var(--pj-gold);
      }
      .pj-category-picker.is-expanded {
        z-index: 1;
        border-radius: 12px 12px 0 0;
      }
      .pj-category-picker.is-expanded.opens-up {
        border-radius: 0 0 12px 12px;
      }
      .pj-category-trigger,
      .pj-category-option {
        display: flex;
        width: 100%;
        min-height: 48px;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 9px 12px;
        border: 0;
        background: transparent;
        color: var(--pj-light);
        text-align: left;
        font-size: 1rem;
        line-height: 1.35;
        cursor: pointer;
      }
      .pj-category-trigger {
        font-weight: 650;
      }
      .pj-category-trigger ion-icon,
      .pj-category-option ion-icon {
        flex: 0 0 auto;
        color: var(--pj-gold);
      }
      .pj-category-trigger ion-icon {
        transition: transform 180ms ease;
      }
      .pj-category-picker.is-expanded .pj-category-trigger ion-icon {
        transform: rotate(180deg);
      }
      .pj-category-panel {
        position: absolute;
        inset-inline: -1.5px;
        inset-block-start: 100%;
        display: grid;
        grid-template-rows: 0fr;
        opacity: 0;
        pointer-events: none;
        transition: grid-template-rows 180ms ease, opacity 140ms ease;
      }
      .pj-category-picker.opens-up .pj-category-panel {
        inset-block-start: auto;
        inset-block-end: 100%;
      }
      .pj-category-picker.is-expanded .pj-category-panel {
        grid-template-rows: 1fr;
        opacity: 1;
        pointer-events: auto;
      }
      .pj-category-options {
        min-height: 0;
        box-sizing: border-box;
        overflow-y: auto;
        overscroll-behavior: contain;
        border: solid var(--pj-gold);
        border-width: 0 1.5px 1.5px;
        border-radius: 0 0 14px 14px;
        background: var(--pj-select-menu-bg);
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.55);
      }
      .pj-category-picker.opens-up .pj-category-options {
        border-width: 1.5px 1.5px 0;
        border-radius: 14px 14px 0 0;
      }
      .pj-category-option + .pj-category-option {
        border-top: 1px solid rgba(255, 255, 255, 0.08);
      }
      .pj-category-option[aria-pressed='true'] {
        background: var(--pj-select-option-selected-bg);
        color: var(--pj-gold);
      }
      .pj-category-trigger:focus-visible,
      .pj-category-option:focus-visible {
        outline: 2px solid var(--pj-gold);
        outline-offset: -3px;
      }
      @media (prefers-reduced-motion: reduce) {
        .pj-category-picker,
        .pj-category-trigger ion-icon,
        .pj-category-panel {
          transition: none;
        }
      }
      .pj-diag-choice {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: #0d0f12;
        padding: 8px 10px;
        font-size: 0.82rem;
        cursor: pointer;
      }
      .pj-diag-choice input {
        accent-color: var(--pj-gold, #dab978);
      }
      .pj-diag-choice small {
        display: block;
        margin-top: 3px;
        color: var(--pj-muted, #9aa0a6);
      }
      .pj-help-error {
        margin: 0;
        font-size: 0.82rem;
        color: #ff9b9b;
      }
      .pj-help-submit {
        height: 42px;
        border-radius: 12px;
        border: none;
        background: var(--pj-gold, #dab978);
        color: #101113;
        font-weight: 800;
        font-size: 0.88rem;
        cursor: pointer;
      }
      .pj-help-submit:disabled {
        opacity: 0.55;
      }
      .pj-ticket-success {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 8px;
        padding: 10px 4px;
      }
      .pj-ticket-success ion-icon {
        font-size: 2.2rem;
        color: #4ade80;
      }
      .pj-ticket-success h4 {
        margin: 0;
        font-size: 1.05rem;
      }
      .pj-ticket-success p {
        margin: 0;
        font-size: 0.82rem;
        color: #9aa0a6;
      }
      .pj-code-box {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        padding: 8px 12px;
        border-radius: 12px;
        background: #0d0f12;
        border: 1px solid rgba(218, 185, 120, 0.4);
      }
      .pj-code-box code {
        font-size: 1rem;
        font-weight: 800;
        color: var(--pj-gold, #dab978);
      }
      .pj-code-box button {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border: none;
        background: rgba(218, 185, 120, 0.16);
        color: var(--pj-gold, #dab978);
        padding: 4px 8px;
        border-radius: 8px;
        font-size: 0.74rem;
        font-weight: 700;
        cursor: pointer;
      }
    `,
  ],
})
export class ReportIssueCardComponent implements OnInit {
  private supabase = inject(SupabaseService);
  private store = inject(BarbershopStoreService);
  private diagnostics = inject(DiagnosticsService);
  private network = inject(NetworkService);
  private appToast = inject(AppToastService);
  @ViewChild('categoryTrigger') private categoryTrigger?: ElementRef<HTMLButtonElement>;
  private categoryDismissedAt = Number.NEGATIVE_INFINITY;

  isOpen = signal(false);
  isSubmitting = signal(false);
  submitError = signal('');
  createdTicketCode = signal<string | null>(null);
  recentTickets = signal<MyTicketSummary[]>([]);
  categories = computed(() => supportTicketOptions(this.store.currentRole()));
  category = signal<SupportTicketCategory>('bug');
  categoryExpanded = signal(false);
  categoryOpensUp = signal(false);
  categoryMaxHeight = signal(0);
  categoryLabel = computed(() => this.categories().find((option) => option.value === this.category())?.label ?? 'Otro');

  subject = '';
  description = '';
  includeDiagnostics = false;

  readonly canDismiss = async (): Promise<boolean> => {
    if (this.isSubmitting()) return false;
    if (!this.isOpen()) return true;
    const now = performance.now();
    if (this.categoryExpanded()) {
      this.categoryDismissedAt = now;
      this.closeCategories();
      return false;
    }
    // The native and Ionic Back handlers can request dismissal for the same press.
    return now - this.categoryDismissedAt >= 220;
  };

  async ngOnInit(): Promise<void> {
    await this.loadMyRecentTickets();
  }

  openModal(): void {
    this.createdTicketCode.set(null);
    this.submitError.set('');
    this.subject = '';
    this.description = '';
    this.category.set('bug');
    this.categoryExpanded.set(false);
    this.categoryDismissedAt = Number.NEGATIVE_INFINITY;
    this.includeDiagnostics = false;
    this.isOpen.set(true);
  }

  selectCategory(category: SupportTicketCategory): void {
    this.category.set(category);
    this.closeCategories();
  }

  toggleCategories(): void {
    this.categoryExpanded.update((expanded) => !expanded);
    this.positionCategories();
  }

  positionCategories(): void {
    if (!this.categoryExpanded()) return;
    const trigger = this.categoryTrigger?.nativeElement;
    const field = trigger?.getBoundingClientRect();
    const dialog = trigger?.closest('.pj-help-modal')?.getBoundingClientRect();
    if (!field || !dialog) return;
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const above = Math.max(0, field.top - Math.max(dialog.top, viewportTop) - 3);
    const below = Math.max(0, Math.min(dialog.bottom, viewportBottom) - field.bottom - 3);
    const opensUp = below < Math.min(this.categories().length * 48, 192) && above > below;
    this.categoryOpensUp.set(opensUp);
    this.categoryMaxHeight.set(Math.min(300, opensUp ? above : below));
  }

  onFormFocus(event: FocusEvent): void {
    if (this.categoryExpanded() && event.target instanceof Element && !event.target.closest('.pj-category-picker')) {
      this.categoryExpanded.set(false);
    }
  }

  onCategoryEscape(event: Event): void {
    if (!this.categoryExpanded()) return;
    event.preventDefault();
    event.stopPropagation();
    this.closeCategories();
  }

  private closeCategories(): void {
    this.categoryTrigger?.nativeElement.focus({ preventScroll: true });
    this.categoryExpanded.set(false);
  }

  statusLabel(status: string): string {
    if (status === 'in_progress') return 'En revisión';
    if (status === 'resolved') return 'Resuelto';
    if (status === 'closed') return 'Cerrado';
    return 'Abierto';
  }

  async copyCode(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      await this.appToast.show(`Código ${code} copiado.`);
    } catch {
      await this.appToast.show(`Código: ${code}`);
    }
  }

  async submitTicket(): Promise<void> {
    if (this.isSubmitting()) return;
    this.submitError.set('');
    const subject = this.subject.trim();
    const description = this.description.trim();
    if (subject.length < 3) {
      this.submitError.set('Escribe un asunto breve (mínimo 3 caracteres).');
      return;
    }
    if (description.length < 5) {
      this.submitError.set('Describe el problema con al menos 5 caracteres.');
      return;
    }

    const client = this.supabase.client;
    const user = this.store.currentUser();
    if (!this.network.isOnline() || !client || !this.supabase.isCloudReady() || !user) {
      this.submitError.set('Conéctate a internet e intenta enviar el reporte de nuevo.');
      return;
    }

    this.isSubmitting.set(true);
    try {
      const diagnostics = this.includeDiagnostics ? await this.diagnostics.captureSnapshot() : {};
      const selected = this.category();
      const category = this.categories().some((option) => option.value === selected)
        ? selected
        : 'other';
      const ticketCode = generateSupportTicketCode();
      const { error } = await client.from('support_tickets').insert({
        ticket_code: ticketCode,
        user_id: user.id,
        category,
        subject,
        description,
        diagnostics,
      });

      if (error) throw error;

      // Best-effort non-blocking webhook alert relay
      void client.functions
        .invoke('ops-notify', {
          body: {
            kind: 'support_ticket',
            title: `Nuevo ticket ${ticketCode}`,
            message: `[${category}] ${subject} — ${user.email}`,
            metadata: { ticketCode, userId: user.id, category },
          },
        })
        .catch(() => null);

      this.createdTicketCode.set(ticketCode);
      void this.loadMyRecentTickets();
    } catch {
      this.submitError.set('No pudimos enviar el reporte. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  private async loadMyRecentTickets(): Promise<void> {
    const client = this.supabase.client;
    const user = this.store.currentUser();
    if (!client || !this.supabase.isCloudReady() || !user) return;
    try {
      const { data } = await client
        .from('support_tickets')
        .select('id, ticket_code, subject, status, public_reply, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(3);
      if (data) {
        this.recentTickets.set(
          (data as Array<Record<string, unknown>>).map((r) => ({
            id: String(r['id']),
            ticketCode: String(r['ticket_code'] ?? ''),
            subject: String(r['subject'] ?? ''),
            status: String(r['status'] ?? 'open'),
            publicReply: String(r['public_reply'] ?? ''),
            createdAt: String(r['created_at'] ?? ''),
          }))
        );
      }
    } catch {
      // Ignore offline read failure
    }
  }
}
