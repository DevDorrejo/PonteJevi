import { CommonModule } from '@angular/common';
import { Component, Input, OnChanges, OnInit, SimpleChanges, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon } from '@ionic/angular/standalone';
import { UserRole } from '../../../core/models/barber.model';
import { ChatService } from '../../../core/services/chat.service';

@Component({
  selector: 'app-schedule-chat-panel',
  standalone: true,
  imports: [CommonModule, FormsModule, IonIcon],
  templateUrl: './schedule-chat-panel.component.html',
  styleUrls: ['./schedule-chat-panel.component.scss'],
})
export class ScheduleChatPanelComponent implements OnInit, OnChanges {
  private chat = inject(ChatService);

  @Input({ required: true }) appointmentId!: string;
  @Input({ required: true }) peerName!: string;
  @Input({ required: true }) viewerId!: string;
  @Input({ required: true }) viewerRole!: UserRole;
  @Input({ required: true }) viewerName!: string;
  @Input() etaMinutes: number | null | undefined = null;
  @Input() collapsible = false;
  @Input() expandedByDefault = true;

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

  ngOnInit(): void {
    this.isExpanded.set(this.collapsible ? this.expandedByDefault : true);
    this.syncSignals();
    if (this.appointmentId) {
      this.chat.subscribeToAppointment(this.appointmentId);
      if (this.isExpanded()) {
        this.chat.markRead(this.appointmentId, this.viewerRole);
      }
    }
  }

  ngOnChanges(_changes: SimpleChanges): void {
    this.syncSignals();
  }

  toggleExpanded(): void {
    if (!this.collapsible) {
      return;
    }
    const next = !this.isExpanded();
    this.isExpanded.set(next);
    if (next && this.appointmentId) {
      this.chat.markRead(this.appointmentId, this.viewerRole);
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
  }

  private syncSignals(): void {
    this.apptIdSig.set(this.appointmentId || '');
    this.roleSig.set(this.viewerRole || 'client');
    this.etaSig.set(typeof this.etaMinutes === 'number' ? this.etaMinutes : null);
  }
}
