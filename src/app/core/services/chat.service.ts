import { Injectable, effect, inject, untracked } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { ChatMessage, UserRole } from '../models/barber.model';
import { BarbershopStoreService } from './barbershop-store.service';
import { isUuid } from './cloud-sync.service';
import { NetworkService } from './network.service';
import { SupabaseService } from './supabase.service';

@Injectable({ providedIn: 'root' })
export class ChatService {
  private store = inject(BarbershopStoreService);
  private supabase = inject(SupabaseService);

  private network = inject(NetworkService);
  private channel?: RealtimeChannel;
  private foreground = true;
  private threads = new Map<string, number>();
  private sending = new Set<string>();

  constructor() {
    effect(() => {
      const id = this.store.currentUser()?.id;
      const online = this.network.isOnline();
      untracked(() => {
        this.disconnect();
        if (id && online && this.foreground) this.connect(id);
      });
    });
  }

  setForeground(active: boolean): void {
    if (this.foreground === active) return;
    this.foreground = active;
    const id = this.store.currentUser()?.id;
    if (!active) this.disconnect();
    else if (id && this.network.isOnline()) this.connect(id);
  }


  messagesForAppointment(appointmentId: string): ChatMessage[] {
    return this.store
      .messages()
      .filter((msg) => msg.appointmentId === appointmentId)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }

  unreadCount(appointmentId: string, viewerRole: UserRole): number {
    const isClient = viewerRole === 'client';
    return this.store
      .messages()
      .filter(
        (msg) =>
          msg.appointmentId === appointmentId &&
          (isClient ? !msg.readByClient : !msg.readByBarber)
      ).length;
  }

  totalUnreadForRole(appointmentIds: string[], viewerRole: UserRole): number {
    const idSet = new Set(appointmentIds);
    const isClient = viewerRole === 'client';
    return this.store
      .messages()
      .filter(
        (msg) =>
          idSet.has(msg.appointmentId) &&
          (isClient ? !msg.readByClient : !msg.readByBarber)
      ).length;
  }

  quickReplies(role: UserRole, etaMinutes?: number | null): string[] {
    if (role === 'client') {
      const etaChip =
        typeof etaMinutes === 'number' && etaMinutes > 0
          ? `En camino (${etaMinutes} min)`
          : 'En camino';
      return [etaChip, '5 min tarde', 'Llegué'];
    }
    return ['Ven saliendo', 'Te llamo en 5 min', 'Silla lista'];
  }

  sendMessage(input: {
    appointmentId: string;
    senderId: string;
    senderName: string;
    senderRole: UserRole;
    body: string;
  }): ChatMessage | null {
    const clean = Array.from(input.body.trim()).slice(0, 1000).join('');
    if (!clean) {
      return null;
    }

    const isClient = input.senderRole === 'client';
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      appointmentId: input.appointmentId,
      senderId: input.senderId,
      senderName: input.senderName,
      senderRole: input.senderRole,
      body: clean,
      createdAt: new Date().toISOString(),
      readByClient: isClient,
      readByBarber: !isClient,
      delivery: this.supabase.isCloudReady() && isUuid(input.appointmentId) ? 'pending' : undefined,
    };

    this.store.appendChatMessage(message);

    if (message.delivery) {
      void this.store.waitForSave().then((saved) => {
        if (saved) void this.deliver(message);
        else this.store.setChatDelivery(message.id, 'failed');
      });
    }

    return message;
  }

  retry(message: ChatMessage): void {
    if (message.senderId !== this.store.currentUser()?.id) return;
    this.store.setChatDelivery(message.id, 'pending');
    void this.deliver(message);
  }

  private async deliver(message: ChatMessage): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.foreground || !this.network.isOnline() || this.sending.has(message.id)
      || message.senderId !== this.store.currentUser()?.id) return;
    this.sending.add(message.id);
    try {
      const { data } = await client.auth.getSession();
      if (data.session?.user.id !== message.senderId) return;
      const { error } = await client.rpc('send_appointment_message', {
        p_id: message.id, p_appointment_id: message.appointmentId, p_body: message.body,
      });
      if (error) throw error;
      this.store.setChatDelivery(message.id, 'sent');
    } catch {
      if (this.network.isOnline()) this.store.setChatDelivery(message.id, 'failed');
    } finally {
      this.sending.delete(message.id);
    }
  }

  markRead(appointmentId: string, viewerRole: UserRole): void {
    this.store.markAppointmentMessagesRead(appointmentId, viewerRole);
    const client = this.supabase.client;
    if (client && this.supabase.isCloudReady() && this.foreground && this.network.isOnline() && isUuid(appointmentId)) {
      void client.rpc('read_appointment_messages', { p_appointment_id: appointmentId }).then(() => {});
    }
  }

  subscribeToAppointment(id: string): void {
    this.threads.set(id, (this.threads.get(id) ?? 0) + 1);
    const userId = this.store.currentUser()?.id;
    if (userId && this.foreground) void this.loadThread(id, userId);
  }

  unsubscribeFromAppointment(id: string): void {
    const count = this.threads.get(id) ?? 0;
    if (count > 1) this.threads.set(id, count - 1);
    else this.threads.delete(id);
  }

  private async loadThread(id: string, userId: string): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !this.network.isOnline() || !isUuid(id)) return;
    const { data } = await client.from('appointment_messages').select('*')
      .eq('appointment_id', id).order('created_at', { ascending: false }).limit(60);
    if (this.store.currentUser()?.id === userId && data?.length) {
      this.store.mergeChatMessages(data.map((row) => this.fromRow(row)));
    }
  }

  private fromRow(row: Record<string, unknown>): ChatMessage {
    return {
      id: String(row['id']), appointmentId: String(row['appointment_id']),
      senderId: String(row['sender_id'] ?? ''), senderName: String(row['sender_name'] ?? 'Usuario'),
      senderRole: row['sender_role'] as UserRole, body: String(row['body']),
      createdAt: String(row['created_at']), readByClient: Boolean(row['read_by_client']),
      readByBarber: Boolean(row['read_by_barber']),
    };
  }

  private connect(userId: string): void {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !isUuid(userId) || this.channel) return;
    this.channel = client.channel(`appointment-messages-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointment_messages' }, (event) => {
        if (!this.foreground || this.store.currentUser()?.id !== userId || event.eventType === 'DELETE') return;
        this.store.mergeChatMessages([this.fromRow(event.new)]);
      })
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED' || this.store.currentUser()?.id !== userId) return;
        for (const id of this.threads.keys()) void this.loadThread(id, userId);
        for (const message of this.store.messages()) {
          if (message.senderId === userId && message.delivery === 'pending') void this.deliver(message);
        }
      });
  }

  private disconnect(): void {
    if (this.channel) void this.supabase.client?.removeChannel(this.channel);
    this.channel = undefined;
  }
}
