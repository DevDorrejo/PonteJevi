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
  private threads = new Map<string, { open: number; collapsed: number }>();
  private threadLoads = new Map<string, Promise<void>>();
  private initialThreadSync?: ReturnType<typeof setTimeout>;
  private unreadSyncScheduled = false;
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
    if (!this.unreadCount(appointmentId, viewerRole)) return;
    this.store.markAppointmentMessagesRead(appointmentId, viewerRole);
    const client = this.supabase.client;
    if (client && this.supabase.isCloudReady() && this.foreground && this.network.isOnline() && isUuid(appointmentId)) {
      void client.rpc('read_appointment_messages', { p_appointment_id: appointmentId }).then(() => {});
    }
  }

  subscribeToAppointment(id: string, expanded: boolean): void {
    const count = this.threads.get(id) ?? { open: 0, collapsed: 0 };
    this.threads.set(id, { open: count.open + Number(expanded), collapsed: count.collapsed + Number(!expanded) });
    const userId = this.store.currentUser()?.id;
    if (!userId || !this.foreground || !this.channel || this.initialThreadSync) return;
    if (expanded && !count.open) void this.loadThread(id, userId);
    if (!expanded && !count.collapsed && !count.open) this.scheduleUnreadSync(userId);
  }

  unsubscribeFromAppointment(id: string, expanded: boolean): void {
    const count = this.threads.get(id);
    if (!count) return;
    if (expanded) count.open--;
    else count.collapsed--;
    if (!count.open && !count.collapsed) this.threads.delete(id);
  }

  private loadThread(id: string, userId: string): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.supabase.isCloudReady() || !this.network.isOnline() || !isUuid(id)) return Promise.resolve();
    const key = `${userId}:${id}`;
    const running = this.threadLoads.get(key);
    if (running) return running;
    const load = Promise.resolve(client.from('appointment_messages').select('*')
      .eq('appointment_id', id).order('created_at', { ascending: false }).limit(60)).then(({ data }) => {
      if (this.store.currentUser()?.id === userId && data?.length) {
        this.store.mergeChatMessages(data.map((row) => this.fromRow(row)));
      }
    }).catch(() => {}).finally(() => this.threadLoads.delete(key));
    this.threadLoads.set(key, load);
    return load;
  }

  private scheduleUnreadSync(userId: string): void {
    if (this.unreadSyncScheduled) return;
    this.unreadSyncScheduled = true;
    queueMicrotask(() => {
      this.unreadSyncScheduled = false;
      if (this.foreground && this.store.currentUser()?.id === userId) void this.loadUnread(userId).catch(() => {});
    });
  }

  private async loadUnread(userId: string): Promise<void> {
    const client = this.supabase.client;
    if (!client || !this.network.isOnline()) return;
    const isClient = this.store.currentRole() === 'client';
    const readFlag = isClient ? 'read_by_client' : 'read_by_barber';
    const localReadFlag = isClient ? 'readByClient' : 'readByBarber';
    const ids = [...this.threads].filter(([id, count]) => !count.open && isUuid(id)).map(([id]) => id);
    if (!ids.length) return;
    const requested = new Set(ids);
    const previousUnread = this.store.messages().filter((message) => requested.has(message.appointmentId)
      && !message[localReadFlag] && (!message.delivery || message.delivery === 'sent'));
    const messages: ChatMessage[] = [];
    for (let start = 0; start < ids.length; start += 40) {
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client.from('appointment_messages').select('*')
          .in('appointment_id', ids.slice(start, start + 40)).eq(readFlag, false)
          .order('created_at', { ascending: false }).order('id').range(offset, offset + 499);
        if (error || !data || !this.foreground || this.store.currentUser()?.id !== userId) return;
        messages.push(...data.map((row) => this.fromRow(row)));
        if (data.length < 500) break;
      }
    }
    this.store.mergeChatMessages(messages, { previousUnread, readFlag: localReadFlag });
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
    const channel = client.channel(`appointment-messages-${userId}`);
    this.channel = channel;
    const refreshThreads = () => {
      if (this.channel !== channel || !this.foreground || this.store.currentUser()?.id !== userId) return;
      if (this.initialThreadSync) clearTimeout(this.initialThreadSync);
      this.initialThreadSync = undefined;
      for (const [id, count] of this.threads) {
        if (count.open) void this.loadThread(id, userId);
      }
      this.scheduleUnreadSync(userId);
    };
    // Wait for the live stream before fetching when possible, with HTTP fallback if joining is slow.
    this.initialThreadSync = setTimeout(refreshThreads, 1800);
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointment_messages' }, (event) => {
        if (!this.foreground || this.store.currentUser()?.id !== userId || event.eventType === 'DELETE') return;
        this.store.mergeChatMessages([this.fromRow(event.new)]);
      })
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED' || this.channel !== channel || this.store.currentUser()?.id !== userId) return;
        refreshThreads();
        for (const message of this.store.messages()) {
          if (message.senderId === userId && message.delivery === 'pending') void this.deliver(message);
        }
      });
  }

  private disconnect(): void {
    if (this.initialThreadSync) clearTimeout(this.initialThreadSync);
    this.initialThreadSync = undefined;
    if (this.channel) void this.supabase.client?.removeChannel(this.channel);
    this.channel = undefined;
  }
}
