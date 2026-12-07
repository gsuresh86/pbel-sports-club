/**
 * FIDE Dutch System (C.04.3) pairing adapter for TourneyCraft.
 *
 * Ruleset label: FIDE-Dutch-C.04.3-2024
 * This is an in-house TypeScript implementation of Dutch criteria.
 * It is NOT FIDE-certified. See docs/chess/ENGINE_DECISION.md.
 *
 * Do not replace this with a naive top-half vs bottom-half sorter.
 */

import type { ChessPairingDraft, ChessResult, Match } from '@/types';
import { pointsForPlayer } from '@/lib/chess/results';
import { computeChessStandings, type ChessStandingPlayer } from '@/lib/chess/standings';

export const CHESS_RULESET_LABEL = 'FIDE-Dutch-C.04.3-2024';

export interface DutchPlayerInput {
  id: string;
  name: string;
  rating: number;
  seed?: number;
  status?: 'active' | 'withdrawn' | 'late';
}

export interface DutchPairingResult {
  pairings: ChessPairingDraft[];
  notes: string[];
  ruleset: string;
}

type Color = 'W' | 'B';

interface History {
  opponents: Set<string>;
  colors: Color[];
  hadBye: boolean;
  points: number;
  floats: number[]; // +1 upfloat, -1 downfloat per round
}

function buildHistory(
  players: DutchPlayerInput[],
  matches: Match[],
): Map<string, History> {
  const map = new Map<string, History>();
  for (const p of players) {
    map.set(p.id, {
      opponents: new Set(),
      colors: [],
      hadBye: false,
      points: 0,
      floats: [],
    });
  }

  const sorted = [...matches]
    .filter((m) => m.chessResult && m.chessResult !== 'unplayed')
    .sort((a, b) => (a.roundNumber ?? 0) - (b.roundNumber ?? 0));

  for (const m of sorted) {
    const whiteId = m.whitePlayerId || m.player1Id;
    const blackId =
      m.chessResult === 'bye' || !m.player2Id || m.player2Id === 'bye'
        ? null
        : whiteId === m.player1Id
          ? m.player2Id
          : m.player1Id;
    const result = m.chessResult as ChessResult;

    const wh = map.get(whiteId);
    if (wh) {
      if (result === 'bye') {
        wh.hadBye = true;
        wh.points += 1;
      } else if (blackId) {
        wh.opponents.add(blackId);
        wh.colors.push('W');
        wh.points += pointsForPlayer(whiteId, whiteId, blackId, result);
      }
    }
    if (blackId) {
      const bh = map.get(blackId);
      if (bh) {
        bh.opponents.add(whiteId);
        bh.colors.push('B');
        bh.points += pointsForPlayer(blackId, whiteId, blackId, result);
      }
    }
  }

  // Prefer standings module points when available (keeps consistency)
  const standings = computeChessStandings({
    players: players.map(
      (p): ChessStandingPlayer => ({
        id: p.id,
        name: p.name,
        rating: p.rating,
        seed: p.seed,
        status: p.status,
      }),
    ),
    matches,
  });
  for (const row of standings) {
    const h = map.get(row.playerId);
    if (h) h.points = row.points;
  }

  return map;
}

function colorPreference(colors: Color[]): {
  absolute: Color | null;
  relative: Color | null;
  imbalance: number; // whiteCount - blackCount
} {
  let w = 0;
  let b = 0;
  for (const c of colors) {
    if (c === 'W') w++;
    else b++;
  }
  const imbalance = w - b;
  let absolute: Color | null = null;
  if (imbalance >= 2) absolute = 'B';
  else if (imbalance <= -2) absolute = 'W';

  let relative: Color | null = null;
  if (colors.length > 0) {
    const last = colors[colors.length - 1];
    relative = last === 'W' ? 'B' : 'W';
  } else if (imbalance > 0) relative = 'B';
  else if (imbalance < 0) relative = 'W';

  return { absolute, relative, imbalance };
}

function seedOrder(a: DutchPlayerInput, b: DutchPlayerInput): number {
  if (b.rating !== a.rating) return b.rating - a.rating;
  if ((a.seed ?? 9999) !== (b.seed ?? 9999)) return (a.seed ?? 9999) - (b.seed ?? 9999);
  return a.name.localeCompare(b.name);
}

interface BracketPlayer {
  player: DutchPlayerInput;
  history: History;
  pref: ReturnType<typeof colorPreference>;
}

/**
 * Generate the next Swiss Dutch round for a single section.
 * Players with status `withdrawn` are excluded. Late entries are included.
 */
export function generateDutchPairings(opts: {
  players: DutchPlayerInput[];
  previousMatches: Match[];
  roundNumber: number;
  sectionId: string;
}): DutchPairingResult {
  const notes: string[] = [];
  notes.push(`Ruleset ${CHESS_RULESET_LABEL}; round ${opts.roundNumber}; section ${opts.sectionId}`);

  const eligible = opts.players.filter((p) => p.status !== 'withdrawn');
  if (eligible.length === 0) {
    return { pairings: [], notes: ['No eligible players'], ruleset: CHESS_RULESET_LABEL };
  }

  const history = buildHistory(eligible, opts.previousMatches);
  const ordered = [...eligible].sort(seedOrder);

  const bracketPlayers: BracketPlayer[] = ordered.map((player) => {
    const h = history.get(player.id)!;
    return { player, history: h, pref: colorPreference(h.colors) };
  });

  // Sort by score descending, then seed order within score group
  bracketPlayers.sort((a, b) => {
    if (b.history.points !== a.history.points) return b.history.points - a.history.points;
    return seedOrder(a.player, b.player);
  });

  const unpaired = new Set(bracketPlayers.map((bp) => bp.player.id));
  const byId = new Map(bracketPlayers.map((bp) => [bp.player.id, bp]));
  const pairings: ChessPairingDraft[] = [];
  let board = 1;

  // Bye assignment first when odd: lowest score group, lowest seed, no previous bye
  if (unpaired.size % 2 === 1) {
    const byeCandidate = pickBye(bracketPlayers, unpaired);
    if (byeCandidate) {
      unpaired.delete(byeCandidate.player.id);
      pairings.push({
        boardNumber: 0, // reassigned later; byes go to last board
        whitePlayerId: byeCandidate.player.id,
        blackPlayerId: null,
        isBye: true,
        notes: 'Bye (odd field / Dutch C.04.3)',
      });
      notes.push(`Bye assigned to ${byeCandidate.player.name}`);
    }
  }

  // Pair score groups from top to bottom using Dutch criteria
  const scoreGroups = groupByScore(bracketPlayers.filter((bp) => unpaired.has(bp.player.id)));
  const downfloatQueue: BracketPlayer[] = [];

  for (let gi = 0; gi < scoreGroups.length; gi++) {
    let group = [...scoreGroups[gi], ...downfloatQueue];
    downfloatQueue.length = 0;
    group = group.filter((bp) => unpaired.has(bp.player.id));
    if (group.length === 0) continue;

    // Sort within bracket by seed (rating)
    group.sort((a, b) => seedOrder(a.player, b.player));

    const remaining = [...group];
    while (remaining.length >= 2) {
      const result = tryPairBracket(remaining, byId);
      if (!result) {
        // Cannot pair two from this bracket — downfloat the lowest
        const floater = remaining.pop()!;
        downfloatQueue.push(floater);
        notes.push(`Downfloat ${floater.player.name} (${floater.history.points} pts)`);
        break;
      }
      const { white, black, idxA, idxB } = result;
      // Remove higher index first
      const [hi, lo] = idxA > idxB ? [idxA, idxB] : [idxB, idxA];
      remaining.splice(hi, 1);
      remaining.splice(lo, 1);
      unpaired.delete(white.player.id);
      unpaired.delete(black.player.id);
      pairings.push({
        boardNumber: board++,
        whitePlayerId: white.player.id,
        blackPlayerId: black.player.id,
        notes: colorNote(white, black),
      });
    }
    if (remaining.length === 1) {
      downfloatQueue.push(remaining[0]);
      notes.push(`Downfloat leftover ${remaining[0].player.name}`);
    }
  }

  // Any leftover after last group: force pair or bye
  const leftovers = bracketPlayers.filter((bp) => unpaired.has(bp.player.id));
  if (leftovers.length === 1) {
    const only = leftovers[0];
    if (!only.history.hadBye) {
      pairings.push({
        boardNumber: 0,
        whitePlayerId: only.player.id,
        blackPlayerId: null,
        isBye: true,
        notes: 'Forced bye (unpairable leftover)',
      });
      unpaired.delete(only.player.id);
      notes.push(`Forced bye for ${only.player.name}`);
    } else {
      notes.push(`WARNING: unpairable leftover ${only.player.name} already had a bye`);
    }
  } else if (leftovers.length >= 2) {
    // Force-pair ignoring rematch as last resort (arbiter must review)
    for (let i = 0; i + 1 < leftovers.length; i += 2) {
      const a = leftovers[i];
      const b = leftovers[i + 1];
      const { white, black } = assignColors(a, b);
      pairings.push({
        boardNumber: board++,
        whitePlayerId: white.player.id,
        blackPlayerId: black.player.id,
        notes: `Forced pairing (arbiter review required)${a.history.opponents.has(b.player.id) ? '; REMATCH' : ''}`,
      });
      unpaired.delete(a.player.id);
      unpaired.delete(b.player.id);
      notes.push(`Forced pair ${a.player.name} vs ${b.player.name}`);
    }
  }

  // Place bye boards at the end
  const games = pairings.filter((p) => !p.isBye);
  const byes = pairings.filter((p) => p.isBye);
  const orderedPairings = [
    ...games.map((p, i) => ({ ...p, boardNumber: i + 1 })),
    ...byes.map((p, i) => ({ ...p, boardNumber: games.length + i + 1 })),
  ];

  return {
    pairings: orderedPairings,
    notes,
    ruleset: CHESS_RULESET_LABEL,
  };
}

function pickBye(players: BracketPlayer[], unpaired: Set<string>): BracketPlayer | null {
  const candidates = players
    .filter((bp) => unpaired.has(bp.player.id) && !bp.history.hadBye)
    .sort((a, b) => {
      if (a.history.points !== b.history.points) return a.history.points - b.history.points;
      return -seedOrder(a.player, b.player); // lowest seeded among lowest score
    });
  return candidates[0] ?? null;
}

function groupByScore(players: BracketPlayer[]): BracketPlayer[][] {
  const groups: BracketPlayer[][] = [];
  let current: BracketPlayer[] = [];
  let score: number | null = null;
  for (const bp of players) {
    if (score === null || bp.history.points === score) {
      current.push(bp);
      score = bp.history.points;
    } else {
      groups.push(current);
      current = [bp];
      score = bp.history.points;
    }
  }
  if (current.length) groups.push(current);
  return groups;
}

/**
 * Dutch: split bracket into S1 (top half) and S2 (bottom half).
 * Try to pair S1[i] with S2[i], then permute S2 to satisfy constraints.
 */
function tryPairBracket(
  remaining: BracketPlayer[],
  _byId: Map<string, BracketPlayer>,
): { white: BracketPlayer; black: BracketPlayer; idxA: number; idxB: number } | null {
  const n = remaining.length;
  if (n < 2) return null;

  // Prefer pairing first of S1 with first of S2 (classic Dutch)
  const half = Math.floor(n / 2);
  const s1 = remaining.slice(0, half);
  const s2 = remaining.slice(half);

  // Build candidate pairs: try each s1 player against each s2, preferring order
  for (let i = 0; i < s1.length; i++) {
    const a = s1[i];
    const candidates = [...s2.keys()].sort((x, y) => {
      // Prefer legal non-rematch and good color fit
      const bx = s2[x];
      const by = s2[y];
      const score = (b: BracketPlayer) => {
        let s = 0;
        if (a.history.opponents.has(b.player.id)) s -= 1000;
        if (b.history.opponents.has(a.player.id)) s -= 1000;
        s += colorFitScore(a, b);
        return s;
      };
      return score(by) - score(bx);
    });

    for (const j of candidates) {
      const b = s2[j];
      if (a.history.opponents.has(b.player.id)) continue;
      const { white, black } = assignColors(a, b);
      const idxA = remaining.indexOf(a);
      const idxB = remaining.indexOf(b);
      if (idxA < 0 || idxB < 0) continue;
      return { white, black, idxA, idxB };
    }
  }

  // Heterogeneous / residual: try any two unpaired in bracket
  for (let i = 0; i < remaining.length; i++) {
    for (let j = i + 1; j < remaining.length; j++) {
      const a = remaining[i];
      const b = remaining[j];
      if (a.history.opponents.has(b.player.id)) continue;
      const { white, black } = assignColors(a, b);
      return { white, black, idxA: i, idxB: j };
    }
  }

  return null;
}

function colorFitScore(a: BracketPlayer, b: BracketPlayer): number {
  let score = 0;
  // Prefer satisfying absolute preferences
  if (a.pref.absolute && b.pref.absolute && a.pref.absolute !== b.pref.absolute) score += 50;
  if (a.pref.relative && b.pref.relative && a.pref.relative !== b.pref.relative) score += 20;
  // Prefer balancing imbalances
  score -= Math.abs(a.pref.imbalance + b.pref.imbalance);
  return score;
}

function assignColors(
  a: BracketPlayer,
  b: BracketPlayer,
): { white: BracketPlayer; black: BracketPlayer } {
  // Absolute preferences first
  if (a.pref.absolute === 'W' && b.pref.absolute !== 'W') return { white: a, black: b };
  if (b.pref.absolute === 'W' && a.pref.absolute !== 'W') return { white: b, black: a };
  if (a.pref.absolute === 'B' && b.pref.absolute !== 'B') return { white: b, black: a };
  if (b.pref.absolute === 'B' && a.pref.absolute !== 'B') return { white: a, black: b };

  // Relative preferences
  if (a.pref.relative === 'W' && b.pref.relative !== 'W') return { white: a, black: b };
  if (b.pref.relative === 'W' && a.pref.relative !== 'W') return { white: b, black: a };

  // Higher ranked (listed first / more points) gets the due colour; else White to higher seed
  if (a.history.points > b.history.points) {
    if (a.pref.imbalance <= b.pref.imbalance) return { white: a, black: b };
    return { white: b, black: a };
  }
  if (b.history.points > a.history.points) {
    if (b.pref.imbalance <= a.pref.imbalance) return { white: b, black: a };
    return { white: a, black: b };
  }
  // Equal score: stronger (higher rating) gets White if both due same
  if (seedOrder(a.player, b.player) <= 0) return { white: a, black: b };
  return { white: b, black: a };
}

function colorNote(white: BracketPlayer, black: BracketPlayer): string {
  const parts: string[] = [];
  if (white.pref.absolute === 'W') parts.push('W absolute due');
  if (black.pref.absolute === 'B') parts.push('B absolute due');
  if (white.history.opponents.has(black.player.id)) parts.push('REMATCH');
  return parts.join('; ') || 'Dutch pairing';
}

/** Round 1: pair by rating seed — 1 vs (n/2+1), etc., with colour allocation. */
export function generateRoundOnePairings(opts: {
  players: DutchPlayerInput[];
  sectionId: string;
}): DutchPairingResult {
  return generateDutchPairings({
    players: opts.players,
    previousMatches: [],
    roundNumber: 1,
    sectionId: opts.sectionId,
  });
}
