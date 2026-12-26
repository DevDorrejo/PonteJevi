import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  Component,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  SimpleChanges,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon } from '@ionic/angular/standalone';
import { ChatMessage, UserRole } from '../../../core/models/barber.model';
import { ChatService } from '../../../core/services/chat.service';

@Component({
  selector: 'app-schedule-chat-panel',
  standalone: true,
  imports: [CommonModule, FormsModule, IonIcon],
  templateUrl: './schedule-chat-panel.component.html',
  styleUrls: ['./schedule-chat-panel.component.scss'],
})
export class ScheduleChatPanelComponent implements OnInit, AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('chatThread') chatThread?: ElementRef<HTMLDivElement>;
  private chat = inject(ChatService);
  private threadId = '';
  private lastReadMessage = '';
  private focusScrollTimer?: ReturnType<typeof setTimeout>;
  private readonly onKeyboardChange = (ev: Event): void => {
    const detail = (ev as CustomEvent<{ visible?: boolean }>).detail;
    if (detail?.visible && this.isExpanded()) {
      this.scrollToBottom();
    }
  };

  @Input({ required: true }) appointmentId!: string;
  @Input({ required: true }) peerName!: string;
  @Input({ required: true }) viewerId!: string;
  @Input({ required: true }) viewerRole!: UserRole;
  @Input({ required: true }) viewerName!: string;
  @Input() etaMinutes: number | null | undefined = null;
  @Input() collapsible = false;
  @Input() expandedByDefault = true;
  @Input() fullHeight = false;

  private apptIdSig = signal<string>('');
  private roleSig = signal<UserRole>('client');
  private etaSig = signal<number | null>(null);

  draft = '';
  isExpanded = signal<boolean>(true);

  messages = computed(() => {
    const id = this.apptIdSig();
    return id ? this.chat.messagesForAppointment(id) : [];
  });

  unreadCount = computed(() => {
    const id = this.apptIdSig();
    return id ? this.chat.unreadCount(id, this.roleSig()) : 0;
  });

  quickReplies = computed(() => this.chat.quickReplies(this.roleSig(), this.etaSig()));

  constructor() {
    effect(() => {
      const latest = this.messages().at(-1);
      const id = this.apptIdSig();
      if (!this.isExpanded() || !id) return;
      this.scrollToBottom();
      if (latest && latest.id !== this.lastReadMessage && latest.senderId !== this.viewerId) {
        this.lastReadMessage = latest.id;
        untracked(() => this.chat.markRead(id, this.roleSig()));
      }
    });
  }

  ngOnInit(): void {
    this.isExpanded.set(this.collapsible ? this.expandedByDefault : true);
    this.syncSignals();
    if (this.appointmentId) {
      this.updateThread();
      if (this.isExpanded()) {
        this.chat.markRead(this.appointmentId, this.viewerRole);
      }
    }
    window.addEventListener('pj-keyboard-change', this.onKeyboardChange);
  }

  ngOnDestroy(): void {
    this.chat.unsubscribeFromAppointment(this.threadId);
    window.removeEventListener('pj-keyboard-change', this.onKeyboardChange);
    if (this.focusScrollTimer) {
      clearTimeout(this.focusScrollTimer);
      this.focusScrollTimer = undefined;
    }
  }

  onComposerFocus(): void {
    this.scrollToBottom();
    if (this.focusScrollTimer) {
      clearTimeout(this.focusScrollTimer);
    }
    this.focusScrollTimer = setTimeout(() => {
      this.scrollToBottom();
      this.focusScrollTimer = undefined;
    }, 260);
  }

  ngAfterViewInit(): void {
    this.scrollToBottom();
  }

  ngOnChanges(_changes: SimpleChanges): void {
    this.syncSignals();
    this.updateThread();
    this.scrollToBottom();
  }

  retryMessage(message: ChatMessage): void {
    this.chat.retry(message);
  }

  private updateThread(): void {
    if (this.threadId === this.appointmentId) return;
    if (this.threadId) this.chat.unsubscribeFromAppointment(this.threadId);
    this.threadId = this.appointmentId;
    if (this.threadId) this.chat.subscribeToAppointment(this.threadId);
  }

  toggleExpanded(): void {
    if (!this.collapsible) {
      return;
    }
    const next = !this.isExpanded();
    this.isExpanded.set(next);
    if (next && this.appointmentId) {
      this.chat.markRead(this.appointmentId, this.viewerRole);
      this.scrollToBottom();
    }
  }

  sendQuickReply(text: string): void {
    this.sendBody(text);
  }

  sendDraft(): void {
    if (!this.draft.trim()) {
      return;
    }
    this.sendBody(this.draft);
    this.draft = '';
  }

  formatTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return date.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' });
  }

  isMine(senderId: string, senderRole: UserRole): boolean {
    if (senderId && this.viewerId) {
      return senderId === this.viewerId;
    }
    return senderRole === this.viewerRole;
  }

  private sendBody(body: string): void {
    if (!this.appointmentId) {
      return;
    }
    this.chat.sendMessage({
      appointmentId: this.appointmentId,
      senderId: this.viewerId,
      senderName: this.viewerName,
      senderRole: this.viewerRole,
      body,
    });
    this.chat.markRead(this.appointmentId, this.viewerRole);
    this.scrollToBottom();
  }

  private scrollToBottom(): void {
    const run = () => {
      const el = this.chatThread?.nativeElement;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    };
    requestAnimationFrame(() => {
      run();
      setTimeout(run, 40);
    });
  }

  private syncSignals(): void {
    this.apptIdSig.set(this.appointmentId || '');
    this.roleSig.set(this.viewerRole || 'client');
    this.etaSig.set(typeof this.etaMinutes === 'number' ? this.etaMinutes : null);
  }
}
