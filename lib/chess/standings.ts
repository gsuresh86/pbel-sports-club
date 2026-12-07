import type { ChessResult, ChessTiebreak, Match } from '@/types';
import { isByeResult, pointsForPlayer, swissRoundCell } from '@/lib/chess/results';

export const DEFAULT_CHESS_TIEBREAKS: ChessTiebreak[] = [
  'points',
  'buchholz',
  'buchholz-cut1',
  'sonneborn-berger',
  'wins',
  'name',
];

export interface ChessStandingPlayer {
  id: string;
  name: string;
  rating?: number;
  seed?: number;
  status?: 'active' | 'withdrawn' | 'late';
}

export interface ChessStandingComputed {
  playerId: string;
  name: string;
  rank: number;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  played: number;
  buchholz: number;
  buchholzCut1: number;
  sonnebornBerger: number;
  /** Swiss-style cells per round (+W3, -B5, =W2, +, or empty). */
  roundResults: string[];
  rating?: number;
  /** Starting pairing number (1-based, by rating then name). */
  pairingNumber?: number;
}

interface PlayerAccum {
  id: string;
  name: string;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  played: number;
  /** Opponent ids per round (null = bye) */
  opponents: (string | null)[];
  /** Points scored against each opponent (same index) */
  scoresVs: number[];
  /** Result tokens per round */
  roundResults: string[];
}

function emptyAccum(p: ChessStandingPlayer): PlayerAccum {
  return {
    id: p.id,
    name: p.name,
    points: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    played: 0,
    opponents: [],
    scoresVs: [],
    roundResults: [],
  };
}

function whiteBlackIds(match: Match): { whiteId: string; blackId: string | null } {
  const whiteId = match.whitePlayerId || match.player1Id;
  const blackId =
    match.chessResult === 'bye' || !match.player2Id || match.player2Id === 'bye'
      ? null
      : whiteId === match.player1Id
        ? match.player2Id
        : match.player1Id;
  return { whiteId, blackId };
}

/**
 * Compute chess standings for one section from completed (or published) matches.
 * Bye uses a virtual opponent with the player's own score (club FIDE-style).
 * Forfeits count as a played game; only the awarded side gets the point.
 */
export function computeChessStandings(opts: {
  players: ChessStandingPlayer[];
  matches: Match[];
  maxRound?: number;
  tiebreaks?: ChessTiebreak[];
  provisional?: boolean;
}): ChessStandingComputed[] {
  const {
    players,
    matches,
    maxRound,
    tiebreaks = DEFAULT_CHESS_TIEBREAKS,
  } = opts;

  const map = new Map<string, PlayerAccum>();
  const ratingById = new Map<string, number | undefined>();
  for (const p of players) {
    if (p.status === 'withdrawn' && !matches.some((m) => involvesPlayer(m, p.id))) {
      continue;
    }
    map.set(p.id, emptyAccum(p));
    ratingById.set(p.id, p.rating);
  }

  // Starting pairing numbers: rating desc, then name (stable seed order).
  const pairingNumberById = new Map<string, number>();
  [...players]
    .filter((p) => map.has(p.id))
    .sort(
      (a, b) =>
        (b.rating ?? 0) - (a.rating ?? 0) ||
        (a.seed ?? 0) - (b.seed ?? 0) ||
        a.name.localeCompare(b.name),
    )
    .forEach((p, i) => pairingNumberById.set(p.id, i + 1));

  const sortedMatches = [...matches]
    .filter((m) => m.chessResult && m.chessResult !== 'unplayed')
    .filter((m) => maxRound == null || (m.roundNumber ?? 0) <= maxRound)
    .sort((a, b) => (a.roundNumber ?? 0) - (b.roundNumber ?? 0) || (a.boardNumber ?? 0) - (b.boardNumber ?? 0));

  const maxR =
    maxRound ??
    Math.max(
      sortedMatches.reduce((n, m) => Math.max(n, m.roundNumber ?? 0), 0),
      matches.reduce((n, m) => Math.max(n, m.roundNumber ?? 0), 0),
    );

  for (const acc of map.values()) {
    acc.opponents = Array(maxR).fill(null);
    acc.scoresVs = Array(maxR).fill(0);
    acc.roundResults = Array(maxR).fill('');
  }

  for (const match of sortedMatches) {
    const roundIdx = (match.roundNumber ?? 1) - 1;
    if (roundIdx < 0) continue;
    const result = match.chessResult as ChessResult;
    const { whiteId, blackId } = whiteBlackIds(match);

    const apply = (playerId: string, opponentId: string | null) => {
      const acc = map.get(playerId);
      if (!acc) return;
      const pts = pointsForPlayer(playerId, whiteId, blackId ?? undefined, result);
      acc.points += pts;
      if (result === 'bye') {
        acc.roundResults[roundIdx] = '+';
        acc.opponents[roundIdx] = null;
        acc.scoresVs[roundIdx] = 1;
        return;
      }
      acc.played++;
      if (pts === 1) acc.wins++;
      else if (pts === 0.5) acc.draws++;
      else acc.losses++;
      acc.opponents[roundIdx] = opponentId;
      acc.scoresVs[roundIdx] = pts;
      acc.roundResults[roundIdx] = swissRoundCell({
        playerId,
        whitePlayerId: whiteId,
        blackPlayerId: blackId ?? undefined,
        result,
        opponentPairingNumber: opponentId ? pairingNumberById.get(opponentId) ?? null : null,
      });
    };

    if (isByeResult(result)) {
      apply(whiteId, null);
      continue;
    }
    if (blackId) {
      apply(whiteId, blackId);
      apply(blackId, whiteId);
    }
  }

  // Tie-break calculations need final points first
  const pointsById = new Map<string, number>();
  for (const acc of map.values()) pointsById.set(acc.id, acc.points);

  const rows: ChessStandingComputed[] = [];
  for (const acc of map.values()) {
    const oppScores = acc.opponents.map((oppId) => {
      if (oppId == null) {
        // Bye: virtual opponent scores the same as the player
        return acc.points;
      }
      return pointsById.get(oppId) ?? 0;
    });
    const buchholz = oppScores.reduce((s, v) => s + v, 0);
    const sortedOpp = [...oppScores].sort((a, b) => a - b);
    const buchholzCut1 =
      sortedOpp.length > 1 ? sortedOpp.slice(1).reduce((s, v) => s + v, 0) : buchholz;
    let sb = 0;
    for (let i = 0; i < acc.opponents.length; i++) {
      const oppId = acc.opponents[i];
      const scored = acc.scoresVs[i] ?? 0;
      if (oppId == null) {
        // Bye contributes own score * 1 for SB in some systems; use 0 for bye SB (common club practice)
        continue;
      }
      sb += scored * (pointsById.get(oppId) ?? 0);
    }

    rows.push({
      playerId: acc.id,
      name: acc.name,
      rank: 0,
      points: acc.points,
      wins: acc.wins,
      draws: acc.draws,
      losses: acc.losses,
      played: acc.played,
      buchholz,
      buchholzCut1,
      sonnebornBerger: sb,
      roundResults: acc.roundResults,
      rating: ratingById.get(acc.id),
      pairingNumber: pairingNumberById.get(acc.id),
    });
  }

  rows.sort((a, b) => compareStandings(a, b, tiebreaks));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  return rows;
}

function involvesPlayer(match: Match, playerId: string): boolean {
  return (
    match.player1Id === playerId ||
    match.player2Id === playerId ||
    match.whitePlayerId === playerId
  );
}

function tiebreakValue(row: ChessStandingComputed, key: ChessTiebreak): number | string {
  switch (key) {
    case 'points':
      return row.points;
    case 'buchholz':
      return row.buchholz;
    case 'buchholz-cut1':
      return row.buchholzCut1;
    case 'sonneborn-berger':
      return row.sonnebornBerger;
    case 'wins':
      return row.wins;
    case 'name':
      return row.name.toLowerCase();
    default:
      return 0;
  }
}

export function compareStandings(
  a: ChessStandingComputed,
  b: ChessStandingComputed,
  tiebreaks: ChessTiebreak[] = DEFAULT_CHESS_TIEBREAKS,
): number {
  for (const key of tiebreaks) {
    const av = tiebreakValue(a, key);
    const bv = tiebreakValue(b, key);
    if (typeof av === 'string' && typeof bv === 'string') {
      if (av < bv) return -1;
      if (av > bv) return 1;
      continue;
    }
    const diff = (bv as number) - (av as number);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function formatPoints(points: number): string {
  if (Number.isInteger(points)) return String(points);
  if (points % 1 === 0.5) return `${Math.floor(points)}½`;
  return points.toFixed(1);
}
