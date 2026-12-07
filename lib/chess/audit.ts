import { addDoc, serverTimestamp } from 'firebase/firestore';
import { tournamentAuditLogRef } from '@/lib/firestore-paths';

export async function writeChessAudit(opts: {
  tournamentId: string;
  actorId: string;
  actorName?: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string;
}): Promise<string> {
  const ref = await addDoc(tournamentAuditLogRef(opts.tournamentId), {
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName ?? null,
    action: opts.action,
    entityType: opts.entityType,
    entityId: opts.entityId,
    before: opts.before ?? null,
    after: opts.after ?? null,
    reason: opts.reason ?? null,
    createdAt: serverTimestamp(),
  });
  return ref.id;
}
