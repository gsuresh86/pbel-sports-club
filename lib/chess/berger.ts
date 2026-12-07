/**
 * Berger (circle method) round-robin pairings with rotating colors.
 * Odd fields get a bye each round.
 */

import type { ChessPairingDraft } from '@/types';

export interface BergerPlayer {
  id: string;
  name: string;
  rating?: number;
}

export interface BergerRound {
  roundNumber: number;
  pairings: ChessPairingDraft[];
}

/**
 * Generate all Berger rounds for a fixed field.
 * Uses the classic circle method; player list is sorted by rating desc then name.
 */
export function generateBergerRounds(players: BergerPlayer[]): BergerRound[] {
  const sorted = [...players].sort((a, b) => {
    if ((b.rating ?? 0) !== (a.rating ?? 0)) return (b.rating ?? 0) - (a.rating ?? 0);
    return a.name.localeCompare(b.name);
  });

  const n = sorted.length;
  if (n < 2) return [];

  const byeNeeded = n % 2 === 1;
  const ids: (string | null)[] = sorted.map((p) => p.id);
  if (byeNeeded) ids.push(null); // virtual bye slot

  const m = ids.length; // even
  const roundsCount = m - 1;
  const fixed = ids[0];
  const rotating = ids.slice(1);
  const rounds: BergerRound[] = [];

  const whiteCount = new Map<string, number>();
  for (const id of ids) {
    if (id) whiteCount.set(id, 0);
  }

  for (let r = 0; r < roundsCount; r++) {
    const circle = [fixed, ...rotating];
    const pairings: ChessPairingDraft[] = [];
    let board = 1;

    for (let i = 0; i < m / 2; i++) {
      const a = circle[i];
      const b = circle[m - 1 - i];
      if (a == null && b == null) continue;
      if (a == null || b == null) {
        const playerId = (a ?? b)!;
        pairings.push({
          boardNumber: 0,
          whitePlayerId: playerId,
          blackPlayerId: null,
          isBye: true,
          notes: `Berger bye round ${r + 1}`,
        });
        continue;
      }
      // Prefer White for the player who has had fewer Whites so far (balances colors).
      const aWhite = whiteCount.get(a) ?? 0;
      const bWhite = whiteCount.get(b) ?? 0;
      let whiteId = a;
      let blackId = b;
      if (bWhite < aWhite) {
        whiteId = b;
        blackId = a;
      } else if (bWhite === aWhite && (r + i) % 2 === 1) {
        whiteId = b;
        blackId = a;
      }
      whiteCount.set(whiteId, (whiteCount.get(whiteId) ?? 0) + 1);
      pairings.push({
        boardNumber: board++,
        whitePlayerId: whiteId,
        blackPlayerId: blackId,
        notes: `Berger round ${r + 1}`,
      });
    }

    const games = pairings.filter((p) => !p.isBye);
    const byes = pairings.filter((p) => p.isBye);
    rounds.push({
      roundNumber: r + 1,
      pairings: [
        ...games.map((p, i) => ({ ...p, boardNumber: i + 1 })),
        ...byes.map((p, i) => ({ ...p, boardNumber: games.length + i + 1 })),
      ],
    });

    // Rotate: last of rotating moves to front
    const last = rotating.pop()!;
    rotating.unshift(last);
  }

  return rounds;
}

/** Quick check: each player plays every other exactly once (ignoring bye rounds). */
export function bergerIsComplete(players: BergerPlayer[], rounds: BergerRound[]): boolean {
  const ids = players.map((p) => p.id);
  const seen = new Map<string, Set<string>>();
  for (const id of ids) seen.set(id, new Set());

  for (const round of rounds) {
    for (const p of round.pairings) {
      if (p.isBye || !p.blackPlayerId) continue;
      seen.get(p.whitePlayerId)?.add(p.blackPlayerId);
      seen.get(p.blackPlayerId)?.add(p.whitePlayerId);
    }
  }

  for (const id of ids) {
    const opps = seen.get(id)!;
    for (const other of ids) {
      if (other === id) continue;
      if (!opps.has(other)) return false;
    }
  }
  return true;
}
