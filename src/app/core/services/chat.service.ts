import { Injectable, inject } from '@angular/core';
import { ChatMessage, UserRole } from '../models/barber.model';
import { BarbershopStoreService } from './barbershop-store.service';
import { SupabaseService } from './supabase.service';

@Injectable({ providedIn: 'root' })
export class ChatService {
  private store = inject(BarbershopStoreService);
  private supabase = inject(SupabaseService);

  private activeChannels = new Set<string>();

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
    const clean = input.body.trim();
    if (!clean) {
      return null;
    }

    const isClient = input.senderRole === 'client';
    const message: ChatMessage = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      appointmentId: input.appointmentId,
      senderId: input.senderId,
      senderName: input.senderName,
      senderRole: input.senderRole,
      body: clean,
      createdAt: new Date().toISOString(),
      readByClient: isClient,
      readByBarber: !isClient,
    };

    this.store.appendChatMessage(message);

    // Optional Realtime push when Supabase is configured
    const client = this.supabase.client;
    if (client && this.supabase.isCloudReady()) {
      void client.from('appointment_messages').insert({
        id: message.id,
        appointment_id: message.appointmentId,
        sender_id: message.senderId,
        sender_name: message.senderName,
        sender_role: message.senderRole,
        body: message.body,
        read_by_client: message.readByClient,
        read_by_barber: message.readByBarber,
      });
    }

    return message;
  }

  markRead(appointmentId: string, viewerRole: UserRole): void {
    this.store.markAppointmentMessagesRead(appointmentId, viewerRole);
  }

  subscribeToAppointment(appointmentId: string): void {
    const client = this.supabase.client;
    if (!client || this.activeChannels.has(appointmentId)) {
      return;
    }
    this.activeChannels.add(appointmentId);
    client
      .channel(`appt-chat-${appointmentId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'appointment_messages',
          filter: `appointment_id=eq.${appointmentId}`,
        },
        (payload) => {
          const row = payload.new as Record<string, unknown>;
          if (!row || typeof row['id'] !== 'string') {
            return;
          }
          this.store.appendChatMessage({
            id: row['id'],
            appointmentId: String(row['appointment_id'] ?? appointmentId),
            senderId: String(row['sender_id'] ?? ''),
            senderName: String(row['sender_name'] ?? 'Usuario'),
            senderRole: (row['sender_role'] as UserRole) ?? 'client',
            body: String(row['body'] ?? ''),
            createdAt: String(row['created_at'] ?? new Date().toISOString()),
            readByClient: Boolean(row['read_by_client']),
            readByBarber: Boolean(row['read_by_barber']),
          });
        }
      )
      .subscribe();
  }
}
