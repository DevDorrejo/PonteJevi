// Immutable audit logging helper for admin-api mutations.

import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.121.0';
import { VerifiedAdminActor } from './admin-auth.ts';

export interface AuditEntryInput {
  actor: VerifiedAdminActor;
  action: string;
  targetType: string;
  targetId?: string | null;
  targetUserId?: string | null;
  reason: string;
  metadata?: Record<string, unknown>;
}

export function validateAuditReason(reason: unknown): string | null {
  if (typeof reason !== 'string') return null;
  const trimmed = reason.trim();
  if (trimmed.length < 3 || trimmed.length > 500) return null;
  return trimmed;
}

export async function writeAdminAuditLog(
  serviceClient: SupabaseClient,
  entry: AuditEntryInput
): Promise<void> {
  const { error } = await serviceClient.from('admin_audit_logs').insert({
    actor_id: entry.actor.id,
    actor_email: entry.actor.email,
    actor_role: entry.actor.role,
    action: entry.action,
    target_type: entry.targetType,
    target_id: entry.targetId ?? null,
    target_user_id: entry.targetUserId ?? null,
    reason: entry.reason,
    metadata: entry.metadata ?? {},
  });
  if (error) {
    throw new Error(`audit_log_write_failed: ${error.message}`);
  }
}
