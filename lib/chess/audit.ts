import { addDoc, serverTimestamp } from 'firebase/firestore';
import { tournamentAuditLogRef } from '@/lib/firestore-paths';

/** Firestore rejects `undefined`; coerce to `null` (and recurse into plain objects/arrays). */
function sanitizeForFirestore(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sanitizeForFirestore);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = sanitizeForFirestore(v);
  }
  return out;
}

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
    before: opts.before == null ? null : sanitizeForFirestore(opts.before),
    after: opts.after == null ? null : sanitizeForFirestore(opts.after),
    reason: opts.reason ?? null,
    createdAt: serverTimestamp(),
  });
  return ref.id;
}
