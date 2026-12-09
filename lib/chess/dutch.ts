/**
 * FIDE Dutch System (C.04.3, effective 1 Feb 2026) pairing adapter for TourneyCraft.
 *
 * Ruleset label: FIDE-Dutch-C.04.3-2026
 * In-house TypeScript implementation — NOT FIDE-certified / not JA bit-for-bit.
 * See docs/chess/ENGINE_DECISION.md. No GPL engines.
 */

import type { ChessPairingDraft, ChessResult, Match } from '@/types';
import { pointsForPlayer } from '@/lib/chess/results';
import { computeChessStandings, type ChessStandingPlayer } from '@/lib/chess/standings';

export const CHESS_RULESET_LABEL = 'FIDE-Dutch-C.04.3-2026';

export type ChessInitialColor = 'W' | 'B';

export interface DutchPlayerInput {
  id: string;
  name: string;
  rating: number;
  seed?: number;
  /** Tournament Pairing Number (Article 1.1), 1-based ascending */
  tpn?: number;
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
  /** Full-point scored without playing (bye or equivalent) — C2 */
  hadFullPointUnplayed: boolean;
  points: number;
  /** Per completed round: +1 upfloat, -1 downfloat, 0 neither */
  floats: number[];
}

export type ColorPrefStrength = 'absolute' | 'strong' | 'mild' | 'none';

export interface ColorPreference {
  preference: Color | null;
  strength: ColorPrefStrength;
  absolute: Color | null;
  relative: Color | null;
  imbalance: number;
}

const STRENGTH_RANK: Record<ColorPrefStrength, number> = {
  absolute: 3,
  strong: 2,
  mild: 1,
  none: 0,
};

/** Max S2 transposition / exchange candidates evaluated per bracket (club sizes). */
const MAX_CANDIDATES_PER_BRACKET = 8000;

/**
 * Assign ascending TPNs (1..n) from rating desc, seed asc, name.
 * Used when locking the starting list or when TPN is missing at pair time.
 */
export function assignTournamentPairingNumbers(
  players: DutchPlayerInput[],
): DutchPlayerInput[] {
  const sorted = [...players].sort(initialSeedOrder);
  return sorted.map((p, i) => ({ ...p, tpn: i + 1 }));
}

function initialSeedOrder(a: DutchPlayerInput, b: DutchPlayerInput): number {
  if (b.rating !== a.rating) return b.rating - a.rating;
  if ((a.seed ?? 9999) !== (b.seed ?? 9999)) return (a.seed ?? 9999) - (b.seed ?? 9999);
  return a.name.localeCompare(b.name);
}

/** Article 1.2: score desc, then TPN ascending */
function rankOrder(a: BracketPlayer, b: BracketPlayer): number {
  if (b.history.points !== a.history.points) return b.history.points - a.history.points;
  return tpnOf(a) - tpnOf(b);
}

function tpnOf(bp: BracketPlayer): number {
  return bp.player.tpn ?? 9999;
}

/**
 * FIDE C.04.3 Article 1.7 — colour preference from played-game colours only.
 */
export function computeColorPreference(colors: Color[]): ColorPreference {
  let w = 0;
  let b = 0;
  for (const c of colors) {
    if (c === 'W') w++;
    else b++;
  }
  const imbalance = w - b;

  if (colors.length === 0) {
    return { preference: null, strength: 'none', absolute: null, relative: null, imbalance };
  }

  const last = colors[colors.length - 1];
  const alternate: Color = last === 'W' ? 'B' : 'W';
  const sameLastTwo =
    colors.length >= 2 && colors[colors.length - 1] === colors[colors.length - 2];

  let absolute: Color | null = null;
  if (imbalance > 1) absolute = 'B';
  else if (imbalance < -1) absolute = 'W';
  else if (sameLastTwo) absolute = alternate;

  if (absolute) {
    return {
      preference: absolute,
      strength: 'absolute',
      absolute,
      relative: absolute,
      imbalance,
    };
  }

  if (imbalance === 1) {
    return { preference: 'B', strength: 'strong', absolute: null, relative: 'B', imbalance };
  }
  if (imbalance === -1) {
    return { preference: 'W', strength: 'strong', absolute: null, relative: 'W', imbalance };
  }

  return {
    preference: alternate,
    strength: 'mild',
    absolute: null,
    relative: alternate,
    imbalance,
  };
}

interface BracketPlayer {
  player: DutchPlayerInput;
  history: History;
  pref: ColorPreference;
  topscorer: boolean;
}

interface PairCtx {
  initialColor: ChessInitialColor;
  isFinalRound: boolean;
  maxPossibleScore: number;
  notes: string[];
}

interface PairLink {
  a: BracketPlayer;
  b: BracketPlayer;
  white: BracketPlayer;
  black: BracketPlayer;
}

interface BracketCandidate {
  pairs: PairLink[];
  downfloaters: BracketPlayer[];
  /** MDP indices left in limbo (double-float) */
  limbo: BracketPlayer[];
  /** Generation sequence index (earlier = better tie-break per 3.8) */
  seq: number;
}

/** Quality vector — lower is better; compared lexicographically C5 then C6…C21 */
type QualityKey =
  | 'c5_byeScore'
  | 'c6_downfloaters'
  | 'c7_downfloaterScores'
  | 'c9_byeUnplayed'
  | 'c10_topExtremeDiff'
  | 'c11_topThreeInRow'
  | 'c12_missedPref'
  | 'c13_missedStrong'
  | 'c14_repeatDown'
  | 'c15_mdpUpOpp'
  | 'c16_downTwoAgo'
  | 'c17_upTwoAgo'
  | 'c18_mdpDownScoreDiff'
  | 'c19_mdpUpScoreDiff'
  | 'c20_mdpDownTwoScoreDiff'
  | 'c21_mdpUpTwoScoreDiff'
  | 'seq';

type Quality = Record<QualityKey, number | number[]>;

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
      hadFullPointUnplayed: false,
      points: 0,
      floats: [],
    });
  }

  const byRound = new Map<number, Match[]>();
  for (const m of matches) {
    if (!m.chessResult || m.chessResult === 'unplayed') continue;
    const rn = m.roundNumber ?? 0;
    if (!byRound.has(rn)) byRound.set(rn, []);
    byRound.get(rn)!.push(m);
  }

  const rounds = [...byRound.keys()].sort((a, b) => a - b);
  for (const rn of rounds) {
    const roundMatches = byRound.get(rn)!;
    const pointsBefore = new Map<string, number>();
    for (const [id, h] of map) pointsBefore.set(id, h.points);

    for (const m of roundMatches) {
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
          wh.hadFullPointUnplayed = true;
          wh.points += 1;
          wh.floats.push(-1);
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

      // Floats for scored games between different pre-round scores (1.4.2)
      if (blackId && result !== 'bye') {
        const pw = pointsBefore.get(whiteId) ?? 0;
        const pb = pointsBefore.get(blackId) ?? 0;
        const whH = map.get(whiteId);
        const bhH = map.get(blackId);
        if (whH && bhH && pw !== pb) {
          if (pw > pb) {
            whH.floats.push(-1);
            bhH.floats.push(1);
          } else {
            whH.floats.push(1);
            bhH.floats.push(-1);
          }
        } else if (whH && bhH) {
          whH.floats.push(0);
          bhH.floats.push(0);
        }
      }
    }

    // Players who didn't appear this round get 0 float placeholder only if they were active
    // (skipped — float arrays only grow on participation / bye)
  }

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

/**
 * Generate the next Swiss Dutch round for a single section.
 */
export function generateDutchPairings(opts: {
  players: DutchPlayerInput[];
  previousMatches: Match[];
  roundNumber: number;
  sectionId: string;
  totalRounds?: number;
  initialColor?: ChessInitialColor;
}): DutchPairingResult {
  const notes: string[] = [];
  const initialColor: ChessInitialColor = opts.initialColor ?? 'W';
  const totalRounds = opts.totalRounds ?? Math.max(opts.roundNumber, 1);
  const isFinalRound = opts.roundNumber >= totalRounds;
  // Topscorers (1.8): when pairing the final round, score > 50% of max possible (totalRounds).
  const topscorerThreshold = totalRounds / 2;

  notes.push(
    `Ruleset ${CHESS_RULESET_LABEL}; round ${opts.roundNumber}/${totalRounds}; section ${opts.sectionId}; initial-colour ${initialColor}`,
  );

  const eligible = opts.players.filter((p) => p.status !== 'withdrawn');
  if (eligible.length === 0) {
    return { pairings: [], notes: ['No eligible players'], ruleset: CHESS_RULESET_LABEL };
  }

  const withTpn = eligible.every((p) => p.tpn != null && p.tpn > 0)
    ? eligible
    : assignTournamentPairingNumbers(eligible);

  const history = buildHistory(withTpn, opts.previousMatches);
  const bracketPlayers: BracketPlayer[] = withTpn.map((player) => {
    const h = history.get(player.id)!;
    const topscorer = isFinalRound && h.points > topscorerThreshold;
    return {
      player,
      history: h,
      pref: computeColorPreference(h.colors),
      topscorer,
    };
  });

  bracketPlayers.sort(rankOrder);

  const ctx: PairCtx = {
    initialColor,
    isFinalRound,
    maxPossibleScore: topscorerThreshold,
    notes,
  };

  const unpaired = new Set(bracketPlayers.map((bp) => bp.player.id));
  const pairings: ChessPairingDraft[] = [];
  let board = 1;

  // C5/C2: with an odd field, reserve PAB for the lowest-score eligible player
  // (no prior PAB / full-point unplayed) before bracket search so the leftover
  // cannot be someone who already received a bye.
  if (unpaired.size % 2 === 1) {
    const pab = pickPairingAllocatedBye(bracketPlayers, unpaired);
    if (pab) {
      unpaired.delete(pab.player.id);
      pairings.push({
        boardNumber: 0,
        whitePlayerId: pab.player.id,
        blackPlayerId: null,
        isBye: true,
        notes: 'Pairing-allocated bye (C.04.3)',
      });
      notes.push(`PAB reserved for ${pab.player.name} (${pab.history.points} pts) [C5]`);
    }
  }

  // Process scoregroups top → bottom with MDP queue (1.9.2)
  const scoreGroups = groupByScore(bracketPlayers.filter((bp) => unpaired.has(bp.player.id)));
  let mdps: BracketPlayer[] = [];

  for (let gi = 0; gi < scoreGroups.length; gi++) {
    const residents = scoreGroups[gi].filter((bp) => unpaired.has(bp.player.id));
    const incoming = mdps.filter((m) => unpaired.has(m.player.id));
    const bracket = [...incoming, ...residents];
    mdps = [];
    if (bracket.length === 0) continue;

    bracket.sort(rankOrder);
    const paired = pairBracketDutch(
      bracket,
      incoming.length,
      ctx,
      gi === scoreGroups.length - 1,
    );

    for (const link of paired.pairs) {
      unpaired.delete(link.a.player.id);
      unpaired.delete(link.b.player.id);
      pairings.push({
        boardNumber: board++,
        whitePlayerId: link.white.player.id,
        blackPlayerId: link.black.player.id,
        notes: colorNote(link.white, link.black),
      });
    }
    mdps = paired.downfloaters.filter((d) => unpaired.has(d.player.id));
    for (const d of mdps) {
      notes.push(`Downfloat ${d.player.name} (${d.history.points} pts)`);
    }
  }

  // Flush remaining MDPs / leftovers
  const leftovers = bracketPlayers.filter((bp) => unpaired.has(bp.player.id)).sort(rankOrder);
  if (leftovers.length >= 2) {
    const forced = pairBracketDutch(leftovers, 0, ctx, true);
    for (const link of forced.pairs) {
      unpaired.delete(link.a.player.id);
      unpaired.delete(link.b.player.id);
      pairings.push({
        boardNumber: board++,
        whitePlayerId: link.white.player.id,
        blackPlayerId: link.black.player.id,
        notes: `${colorNote(link.white, link.black)}; remainder`,
      });
    }
    for (const d of forced.downfloaters) {
      if (!unpaired.has(d.player.id)) continue;
      // continue
    }
  }

  const still = bracketPlayers.filter((bp) => unpaired.has(bp.player.id)).sort(rankOrder);
  if (still.length === 1) {
    const only = still[0];
    if (!only.history.hadFullPointUnplayed && !only.history.hadBye) {
      pairings.push({
        boardNumber: 0,
        whitePlayerId: only.player.id,
        blackPlayerId: null,
        isBye: true,
        notes: 'Pairing-allocated bye (C.04.3)',
      });
      unpaired.delete(only.player.id);
      notes.push(`PAB assigned to ${only.player.name} (${only.history.points} pts) [C5]`);
    } else {
      notes.push(`WARNING: unpairable ${only.player.name} already had PAB/full-point unplayed [C2]`);
    }
  } else if (still.length >= 2) {
    // Last resort force pairs (may violate C1) — arbiter review
    for (let i = 0; i + 1 < still.length; i += 2) {
      const a = still[i];
      const b = still[i + 1];
      const { white, black } = assignColors(a, b, ctx);
      pairings.push({
        boardNumber: board++,
        whitePlayerId: white.player.id,
        blackPlayerId: black.player.id,
        notes: `Forced pairing (arbiter review)${a.history.opponents.has(b.player.id) ? '; REMATCH' : ''}`,
      });
      unpaired.delete(a.player.id);
      unpaired.delete(b.player.id);
      notes.push(`Forced pair ${a.player.name} vs ${b.player.name}`);
    }
    const last = still.filter((bp) => unpaired.has(bp.player.id));
    if (last.length === 1 && !last[0].history.hadBye && !last[0].history.hadFullPointUnplayed) {
      pairings.push({
        boardNumber: 0,
        whitePlayerId: last[0].player.id,
        blackPlayerId: null,
        isBye: true,
        notes: 'Forced PAB',
      });
      notes.push(`Forced PAB for ${last[0].player.name}`);
    }
  }

  // Prefer C5: if we have a bye and could have chosen lower — already handled by leaving lowest via bracket search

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

/** C5 — minimise assignee score; among ties prefer highest TPN (lowest ranked). C2 — no repeat PAB. */
function pickPairingAllocatedBye(
  players: BracketPlayer[],
  unpaired: Set<string>,
): BracketPlayer | null {
  const candidates = players
    .filter(
      (bp) =>
        unpaired.has(bp.player.id) &&
        !bp.history.hadBye &&
        !bp.history.hadFullPointUnplayed,
    )
    .sort((a, b) => {
      if (a.history.points !== b.history.points) return a.history.points - b.history.points;
      return tpnOf(b) - tpnOf(a); // highest TPN among lowest score
    });
  return candidates[0] ?? null;
}

function groupByScore(players: BracketPlayer[]): BracketPlayer[][] {
  const sorted = [...players].sort(rankOrder);
  const groups: BracketPlayer[][] = [];
  let current: BracketPlayer[] = [];
  let score: number | null = null;
  for (const bp of sorted) {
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
 * Pair a bracket using Dutch S1/S2 + transpositions/exchanges (Arts 3–4).
 * Returns best candidate pairs and downfloaters.
 */
function pairBracketDutch(
  bracket: BracketPlayer[],
  m0Count: number,
  ctx: PairCtx,
  isLastBracket: boolean,
): { pairs: PairLink[]; downfloaters: BracketPlayer[] } {
  const n = bracket.length;
  if (n < 2) {
    return { pairs: [], downfloaters: [...bracket] };
  }

  const sorted = [...bracket].sort(rankOrder);
  // Tag BSNs 1..n (4.1.1)
  const withBsn = sorted.map((bp, i) => ({ bp, bsn: i + 1 }));

  const m0 = Math.min(m0Count, n);
  const heterogeneous = m0 > 0;
  const maxPairs = Math.floor(n / 2);
  let m1 = heterogeneous ? Math.min(m0, maxPairs, n - m0) : 0;
  if (!heterogeneous) m1 = 0;

  const candidates: BracketCandidate[] = [];
  let seq = 0;

  const pushCandidate = (c: BracketCandidate) => {
    if (!absoluteCriteriaOk(c, ctx, isLastBracket)) return;
    c.seq = seq++;
    candidates.push(c);
  };

  if (!heterogeneous) {
    // Homogeneous: S1 = first MaxPairs, S2 = rest
    enumerateHomogeneous(withBsn, maxPairs, ctx, pushCandidate);
  } else {
    // Heterogeneous: try valid MDP sets then remainder
    enumerateHeterogeneous(withBsn, m0, maxPairs, ctx, pushCandidate);
  }

  if (candidates.length === 0) {
    // Relax C3 for topscorer-only / last resort absolute-legal rematch-free
    enumerateHomogeneous(withBsn, maxPairs, ctx, pushCandidate, true);
  }

  if (candidates.length === 0) {
    // Greedy fallback
    return greedyPair(sorted, ctx);
  }

  // Rank by quality (3.8): C5 then C6–C21 then earlier seq
  candidates.sort((a, b) => compareQuality(scoreCandidate(a, ctx, isLastBracket), scoreCandidate(b, ctx, isLastBracket)));
  const best = candidates[0];
  ctx.notes.push(
    `Bracket ${sorted[0].history.points}pts: ${best.pairs.length} pairs, ${best.downfloaters.length} downfloat(s), ${candidates.length} candidates evaluated`,
  );
  return { pairs: best.pairs, downfloaters: best.downfloaters };
}

function absoluteCriteriaOk(
  c: BracketCandidate,
  ctx: PairCtx,
  isLastBracket: boolean,
): boolean {
  for (const p of c.pairs) {
    // C1
    if (p.a.history.opponents.has(p.b.player.id)) return false;
    // C3 — non-topscorers with same absolute preference shall not meet
    if (violatesC3(p.a, p.b, ctx)) return false;
  }
  // C2 — if last bracket leaves exactly one downfloater as PAB, they must be eligible
  if (isLastBracket && c.downfloaters.length === 1) {
    const bye = c.downfloaters[0];
    if (bye.history.hadBye || bye.history.hadFullPointUnplayed) return false;
  }
  return true;
}

function violatesC3(a: BracketPlayer, b: BracketPlayer, _ctx: PairCtx): boolean {
  if (!sameAbsolutePreference(a, b)) return false;
  // Both topscorers may meet (1.8 / C3 only restricts non-topscorers)
  if (a.topscorer && b.topscorer) return false;
  // If either is non-topscorer with same absolute pref — forbidden
  if (!a.topscorer || !b.topscorer) return true;
  return false;
}

function sameAbsolutePreference(a: BracketPlayer, b: BracketPlayer): boolean {
  return (
    a.pref.strength === 'absolute' &&
    b.pref.strength === 'absolute' &&
    a.pref.preference !== null &&
    a.pref.preference === b.pref.preference
  );
}

function enumerateHomogeneous(
  withBsn: { bp: BracketPlayer; bsn: number }[],
  maxPairs: number,
  ctx: PairCtx,
  push: (c: BracketCandidate) => void,
  relaxC3 = false,
): void {
  const n = withBsn.length;
  if (maxPairs < 1) {
    push({ pairs: [], downfloaters: withBsn.map((x) => x.bp), limbo: [], seq: 0 });
    return;
  }

  const originalS1 = withBsn.slice(0, maxPairs);
  const originalS2 = withBsn.slice(maxPairs);

  // Resident exchanges (4.3) — include identity exchange (no swap) first
  const exchanges = generateResidentExchanges(originalS1, originalS2);
  let evaluated = 0;

  for (const ex of exchanges) {
    const s1 = ex.s1;
    const s2 = ex.s2;
    // Transpositions of S2 (4.2) — permute first N1 positions used for pairing
    const s2Perms = generateS2Transpositions(s2, s1.length);
    for (const s2Order of s2Perms) {
      if (evaluated++ > MAX_CANDIDATES_PER_BRACKET) return;
      const pairs: PairLink[] = [];
      let ok = true;
      for (let i = 0; i < s1.length; i++) {
        const a = s1[i].bp;
        const b = s2Order[i].bp;
        if (a.history.opponents.has(b.player.id)) {
          ok = false;
          break;
        }
        if (!relaxC3 && violatesC3(a, b, ctx)) {
          ok = false;
          break;
        }
        const { white, black } = assignColors(a, b, ctx);
        pairs.push({ a, b, white, black });
      }
      if (!ok) continue;
      const pairedIds = new Set(pairs.flatMap((p) => [p.a.player.id, p.b.player.id]));
      const downfloaters = withBsn.map((x) => x.bp).filter((bp) => !pairedIds.has(bp.player.id));
      push({ pairs, downfloaters, limbo: [], seq: 0 });
    }
  }
}

function enumerateHeterogeneous(
  withBsn: { bp: BracketPlayer; bsn: number }[],
  m0: number,
  maxPairs: number,
  ctx: PairCtx,
  push: (c: BracketCandidate) => void,
): void {
  // MDPs are the first m0 in bracket order (already sorted: MDPs should be prepended)
  // In our caller, MDPs are listed first in `bracket`.
  const mdps = withBsn.slice(0, m0);
  const residents = withBsn.slice(m0);
  const m1Max = Math.min(m0, maxPairs, residents.length);

  // Valid MDP sets: choose m1 of m0 (4.4) — try m1 from m1Max down to 0 for C6
  for (let m1 = m1Max; m1 >= 0; m1--) {
    const mdpSets = combinations(mdps, m1);
    // Sort by smallest differing BSN (4.4.2)
    mdpSets.sort((a, b) => {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if (a[i].bsn !== b[i].bsn) return a[i].bsn - b[i].bsn;
      }
      return a.length - b.length;
    });

    for (const s1 of mdpSets) {
      const limbo = mdps.filter((m) => !s1.some((x) => x.bp.player.id === m.bp.player.id));
      const s2Perms = generateS2Transpositions(residents, s1.length || 0);
      let evaluated = 0;
      for (const s2Order of s2Perms) {
        if (evaluated++ > MAX_CANDIDATES_PER_BRACKET / 2) break;
        const mdpPairs: PairLink[] = [];
        let ok = true;
        for (let i = 0; i < s1.length; i++) {
          const a = s1[i].bp;
          const b = s2Order[i].bp;
          if (a.history.opponents.has(b.player.id) || violatesC3(a, b, ctx)) {
            ok = false;
            break;
          }
          const { white, black } = assignColors(a, b, ctx);
          mdpPairs.push({ a, b, white, black });
        }
        if (!ok) continue;

        const used = new Set(
          [...mdpPairs.flatMap((p) => [p.a.player.id, p.b.player.id]), ...limbo.map((l) => l.bp.player.id)],
        );
        const remainder = residents.map((r) => r.bp).filter((bp) => !used.has(bp.player.id));
        // Pair remainder as homogeneous (no nested hetero recursion)
        const remWithBsn = remainder
          .sort(rankOrder)
          .map((bp, i) => ({ bp, bsn: i + 1 }));
        const remMax = Math.floor(remainder.length / 2);
        const remCandidates: BracketCandidate[] = [];
        enumerateHomogeneous(remWithBsn, remMax, ctx, (c) => remCandidates.push(c));
        const remBest =
          remCandidates.sort((a, b) =>
            compareQuality(scoreCandidate(a, ctx, false), scoreCandidate(b, ctx, false)),
          )[0] ?? greedyPair(remainder, ctx);

        const pairs = [...mdpPairs, ...remBest.pairs];
        const downfloaters = [...limbo.map((l) => l.bp), ...remBest.downfloaters];
        push({ pairs, downfloaters, limbo: limbo.map((l) => l.bp), seq: 0 });
      }
      if (m1 === 0) {
        const remPlayers = residents.map((r) => r.bp);
        const remWithBsn = remPlayers.sort(rankOrder).map((bp, i) => ({ bp, bsn: i + 1 }));
        const remMax = Math.floor(remPlayers.length / 2);
        const remCandidates: BracketCandidate[] = [];
        enumerateHomogeneous(remWithBsn, remMax, ctx, (c) => remCandidates.push(c));
        const remBest =
          remCandidates.sort((a, b) =>
            compareQuality(scoreCandidate(a, ctx, false), scoreCandidate(b, ctx, false)),
          )[0] ?? greedyPair(remPlayers, ctx);
        push({
          pairs: remBest.pairs,
          downfloaters: [...mdps.map((m) => m.bp), ...remBest.downfloaters],
          limbo: mdps.map((m) => m.bp),
          seq: 0,
        });
      }
    }
    // Once we have candidates at this m1, prefer higher m1 (C6) — but still collect lower for comparison
    if (m1 === m1Max) {
      // continue collecting
    }
  }
}

function combinations<T>(arr: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > arr.length) return [];
  if (k === arr.length) return [arr.slice()];
  const out: T[][] = [];
  const rec = (start: number, path: T[]) => {
    if (path.length === k) {
      out.push(path.slice());
      return;
    }
    for (let i = start; i < arr.length; i++) {
      path.push(arr[i]);
      rec(i + 1, path);
      path.pop();
    }
  };
  rec(0, []);
  return out;
}

/** Generate S2 transpositions sorted by lex of first N1 BSNs (4.2.2) */
function generateS2Transpositions<T extends { bsn: number }>(
  s2: T[],
  n1: number,
): T[][] {
  if (n1 <= 0) return [s2.slice()];
  if (s2.length === 0) return [[]];

  // Permute all of S2, sort by first n1 BSNs lexicographically
  const perms = permutations(s2);
  perms.sort((a, b) => {
    for (let i = 0; i < n1; i++) {
      const av = a[i]?.bsn ?? 0;
      const bv = b[i]?.bsn ?? 0;
      if (av !== bv) return av - bv;
    }
    return 0;
  });
  // Deduplicate by first n1 BSN signature when remainder order irrelevant for homogeneous pairing
  // Keep all for correctness on small n; cap later via MAX
  return perms;
}

function permutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr.slice()];
  if (arr.length > 8) {
    // Too large — use heuristic subset: identity + adjacent swaps + rotation
    const out: T[][] = [arr.slice()];
    for (let i = 0; i < arr.length - 1; i++) {
      const p = arr.slice();
      [p[i], p[i + 1]] = [p[i + 1], p[i]];
      out.push(p);
    }
    for (let i = 0; i < arr.length; i++) {
      out.push([...arr.slice(i), ...arr.slice(0, i)]);
    }
    return out;
  }
  const out: T[][] = [];
  const used = new Array(arr.length).fill(false);
  const path: T[] = [];
  const dfs = () => {
    if (path.length === arr.length) {
      out.push(path.slice());
      return;
    }
    for (let i = 0; i < arr.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      path.push(arr[i]);
      dfs();
      path.pop();
      used[i] = false;
    }
  };
  dfs();
  return out;
}

/**
 * Resident exchanges (4.3) sorted by FIDE comparison rules.
 * Always includes the identity (no exchange) first.
 */
function generateResidentExchanges<T extends { bsn: number }>(
  s1: T[],
  s2: T[],
): { s1: T[]; s2: T[] }[] {
  const out: { s1: T[]; s2: T[]; key: number[] }[] = [];
  out.push({ s1: s1.slice(), s2: s2.slice(), key: [0, 0, 0, 0] });

  const maxK = Math.min(s1.length, s2.length, 3); // cap exchange size for performance
  for (let k = 1; k <= maxK; k++) {
    const fromS1 = combinations(s1, k);
    const fromS2 = combinations(s2, k);
    for (const a of fromS1) {
      for (const b of fromS2) {
        const newS1 = [...s1.filter((x) => !a.includes(x)), ...b].sort((x, y) => x.bsn - y.bsn);
        const newS2 = [...s2.filter((x) => !b.includes(x)), ...a].sort((x, y) => x.bsn - y.bsn);
        const sumA = a.reduce((s, x) => s + x.bsn, 0);
        const sumB = b.reduce((s, x) => s + x.bsn, 0);
        const largestFromS1 = Math.max(...a.map((x) => x.bsn));
        const smallestFromS2 = Math.min(...b.map((x) => x.bsn));
        // Priority: smallest k, smallest |sumB-sumA| diff metric, largest from S1, smallest from S2
        out.push({
          s1: newS1,
          s2: newS2,
          key: [k, Math.abs(sumB - sumA), -largestFromS1, smallestFromS2],
        });
      }
    }
  }

  out.sort((a, b) => {
    for (let i = 0; i < a.key.length; i++) {
      if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
    }
    return 0;
  });

  return out.map(({ s1: x, s2: y }) => ({ s1: x, s2: y }));
}

function greedyPair(
  sorted: BracketPlayer[],
  ctx: PairCtx,
): { pairs: PairLink[]; downfloaters: BracketPlayer[] } {
  const remaining = [...sorted];
  const pairs: PairLink[] = [];
  while (remaining.length >= 2) {
    let found = false;
    const a = remaining[0];
    for (let j = 1; j < remaining.length; j++) {
      const b = remaining[j];
      if (a.history.opponents.has(b.player.id)) continue;
      if (violatesC3(a, b, ctx)) continue;
      const { white, black } = assignColors(a, b, ctx);
      pairs.push({ a, b, white, black });
      remaining.splice(j, 1);
      remaining.splice(0, 1);
      found = true;
      break;
    }
    if (!found) {
      // downfloat lowest
      return { pairs, downfloaters: remaining };
    }
  }
  return { pairs, downfloaters: remaining };
}

function scoreCandidate(c: BracketCandidate, ctx: PairCtx, isLastBracket: boolean): Quality {
  const downScores = c.downfloaters.map((d) => d.history.points).sort((a, b) => b - a);

  let c5 = 0;
  let c9 = 0;
  if (isLastBracket && c.downfloaters.length === 1) {
    c5 = c.downfloaters[0].history.points;
    c9 = c.downfloaters[0].history.colors.length === 0 ? 1 : 0; // crude: unplayed games proxy
    void ctx;
  }

  let c10 = 0;
  let c11 = 0;
  let c12 = 0;
  let c13 = 0;
  let c14 = 0;
  let c15 = 0;
  let c16 = 0;
  let c17 = 0;
  const c18: number[] = [];
  const c19: number[] = [];
  const c20: number[] = [];
  const c21: number[] = [];

  for (const p of c.pairs) {
    const { white, black } = p;
    // After colour allocation — projected differences
    const wImb = white.pref.imbalance + 1;
    const bImb = black.pref.imbalance - 1;
    if (white.topscorer || black.topscorer) {
      if (Math.abs(wImb) > 2) c10++;
      if (Math.abs(bImb) > 2) c10++;
      const wCols = white.history.colors;
      const bCols = black.history.colors;
      if (wCols.length >= 2 && wCols[wCols.length - 1] === 'W' && wCols[wCols.length - 2] === 'W') c11++;
      if (bCols.length >= 2 && bCols[bCols.length - 1] === 'B' && bCols[bCols.length - 2] === 'B') c11++;
    }
    if (white.pref.preference && white.pref.preference !== 'W') c12++;
    if (black.pref.preference && black.pref.preference !== 'B') c12++;
    if (white.pref.strength === 'strong' && white.pref.preference !== 'W') c13++;
    if (black.pref.strength === 'strong' && black.pref.preference !== 'B') c13++;

    // Float history on downfloaters / MDP opponents — approximate using pair score diff
    const scoreDiff = Math.abs(p.a.history.points - p.b.history.points);
    if (scoreDiff > 0) {
      const higher = p.a.history.points >= p.b.history.points ? p.a : p.b;
      const lower = higher === p.a ? p.b : p.a;
      const hf = higher.history.floats;
      const lf = lower.history.floats;
      if (hf[hf.length - 1] === -1) c14++;
      if (lf[lf.length - 1] === 1) c15++;
      if (hf[hf.length - 2] === -1) c16++;
      if (lf[lf.length - 2] === 1) c17++;
      if (hf[hf.length - 1] === -1) c18.push(scoreDiff);
      if (lf[lf.length - 1] === 1) c19.push(scoreDiff);
      if (hf[hf.length - 2] === -1) c20.push(scoreDiff);
      if (lf[lf.length - 2] === 1) c21.push(scoreDiff);
    }
  }

  for (const d of c.downfloaters) {
    const f = d.history.floats;
    if (f[f.length - 1] === -1) c14++;
    if (f[f.length - 2] === -1) c16++;
  }

  c18.sort((a, b) => b - a);
  c19.sort((a, b) => b - a);
  c20.sort((a, b) => b - a);
  c21.sort((a, b) => b - a);

  return {
    c5_byeScore: c5,
    c6_downfloaters: c.downfloaters.length,
    c7_downfloaterScores: downScores,
    c9_byeUnplayed: c9,
    c10_topExtremeDiff: c10,
    c11_topThreeInRow: c11,
    c12_missedPref: c12,
    c13_missedStrong: c13,
    c14_repeatDown: c14,
    c15_mdpUpOpp: c15,
    c16_downTwoAgo: c16,
    c17_upTwoAgo: c17,
    c18_mdpDownScoreDiff: c18,
    c19_mdpUpScoreDiff: c19,
    c20_mdpDownTwoScoreDiff: c20,
    c21_mdpUpTwoScoreDiff: c21,
    seq: c.seq,
  };
}

function compareQuality(a: Quality, b: Quality): number {
  const keys: QualityKey[] = [
    'c5_byeScore',
    'c6_downfloaters',
    'c7_downfloaterScores',
    'c9_byeUnplayed',
    'c10_topExtremeDiff',
    'c11_topThreeInRow',
    'c12_missedPref',
    'c13_missedStrong',
    'c14_repeatDown',
    'c15_mdpUpOpp',
    'c16_downTwoAgo',
    'c17_upTwoAgo',
    'c18_mdpDownScoreDiff',
    'c19_mdpUpScoreDiff',
    'c20_mdpDownTwoScoreDiff',
    'c21_mdpUpTwoScoreDiff',
    'seq',
  ];
  for (const k of keys) {
    const av = a[k];
    const bv = b[k];
    if (Array.isArray(av) && Array.isArray(bv)) {
      const len = Math.max(av.length, bv.length);
      for (let i = 0; i < len; i++) {
        const x = av[i] ?? -Infinity;
        const y = bv[i] ?? -Infinity;
        // minimise scores descending — lower first element better for C7
        if (x !== y) return x - y;
      }
    } else if (typeof av === 'number' && typeof bv === 'number') {
      if (av !== bv) return av - bv;
    }
  }
  return 0;
}

function higherRanked(a: BracketPlayer, b: BracketPlayer): BracketPlayer {
  return rankOrder(a, b) <= 0 ? a : b;
}

function mostRecentOppositeColors(
  a: BracketPlayer,
  b: BracketPlayer,
): { aColor: Color; bColor: Color } | null {
  const aCols = a.history.colors;
  const bCols = b.history.colors;
  const max = Math.min(aCols.length, bCols.length);
  for (let back = 1; back <= max; back++) {
    const ac = aCols[aCols.length - back];
    const bc = bCols[bCols.length - back];
    if (ac !== bc) return { aColor: ac, bColor: bc };
  }
  return null;
}

export function decidePairColors(opts: {
  a: {
    id: string;
    name: string;
    rating: number;
    seed?: number;
    tpn?: number;
    colors: Color[];
    points: number;
  };
  b: {
    id: string;
    name: string;
    rating: number;
    seed?: number;
    tpn?: number;
    colors: Color[];
    points: number;
  };
  initialColor?: ChessInitialColor;
}): { whiteId: string; blackId: string } {
  const toBp = (p: (typeof opts)['a']): BracketPlayer => ({
    player: { id: p.id, name: p.name, rating: p.rating, seed: p.seed, tpn: p.tpn },
    history: {
      opponents: new Set(),
      colors: p.colors,
      hadBye: false,
      hadFullPointUnplayed: false,
      points: p.points,
      floats: [],
    },
    pref: computeColorPreference(p.colors),
    topscorer: false,
  });
  const ctx: PairCtx = {
    initialColor: opts.initialColor ?? 'W',
    isFinalRound: false,
    maxPossibleScore: 0,
    notes: [],
  };
  const { white, black } = assignColors(toBp(opts.a), toBp(opts.b), ctx);
  return { whiteId: white.player.id, blackId: black.player.id };
}

/**
 * FIDE C.04.3 Article 5.2 — colour allocation (descending priority).
 */
function assignColors(
  a: BracketPlayer,
  b: BracketPlayer,
  ctx: PairCtx,
): { white: BracketPlayer; black: BracketPlayer } {
  const pa = a.pref.preference;
  const pb = b.pref.preference;

  // 5.2.1 Grant both colour preferences
  if (pa && pb && pa !== pb) {
    return pa === 'W' ? { white: a, black: b } : { white: b, black: a };
  }

  // 5.2.2 Grant the stronger colour preference
  if (pa && pb && pa === pb) {
    const ra = STRENGTH_RANK[a.pref.strength];
    const rb = STRENGTH_RANK[b.pref.strength];
    if (ra !== rb) {
      const winner = ra > rb ? a : b;
      return pa === 'W'
        ? { white: winner, black: winner === a ? b : a }
        : { white: winner === a ? b : a, black: winner };
    }
    if (a.pref.strength === 'absolute' && b.pref.strength === 'absolute') {
      const wa = Math.abs(a.pref.imbalance);
      const wb = Math.abs(b.pref.imbalance);
      if (wa !== wb) {
        const winner = wa > wb ? a : b;
        return pa === 'W'
          ? { white: winner, black: winner === a ? b : a }
          : { white: winner === a ? b : a, black: winner };
      }
    }
  } else if (pa && !pb) {
    return pa === 'W' ? { white: a, black: b } : { white: b, black: a };
  } else if (pb && !pa) {
    return pb === 'W' ? { white: b, black: a } : { white: a, black: b };
  }

  // 5.2.3 Alternate vs most recent opposite colours
  const opposite = mostRecentOppositeColors(a, b);
  if (opposite) {
    return opposite.aColor === 'W' ? { white: b, black: a } : { white: a, black: b };
  }

  // 5.2.4 Grant preference of higher ranked player
  const top = higherRanked(a, b);
  const other = top === a ? b : a;
  if (top.pref.preference === 'W') return { white: top, black: other };
  if (top.pref.preference === 'B') return { white: other, black: top };

  // 5.2.5 Odd TPN → initial-colour; even → opposite
  const topTpn = tpnOf(top);
  const giveInitial = topTpn % 2 === 1;
  const topColor: Color = giveInitial
    ? ctx.initialColor
    : ctx.initialColor === 'W'
      ? 'B'
      : 'W';
  return topColor === 'W' ? { white: top, black: other } : { white: other, black: top };
}

function colorNote(white: BracketPlayer, black: BracketPlayer): string {
  const parts: string[] = [];
  if (white.pref.strength === 'absolute' && white.pref.preference === 'W') {
    parts.push('W absolute due');
  } else if (white.pref.preference === 'W') {
    parts.push(`W ${white.pref.strength} due`);
  }
  if (black.pref.strength === 'absolute' && black.pref.preference === 'B') {
    parts.push('B absolute due');
  } else if (black.pref.preference === 'B') {
    parts.push(`B ${black.pref.strength} due`);
  }
  if (sameAbsolutePreference(white, black)) {
    parts.push('same absolute pref (C3 review)');
  }
  if (white.history.opponents.has(black.player.id)) parts.push('REMATCH');
  return parts.join('; ') || 'Dutch pairing';
}

export function generateRoundOnePairings(opts: {
  players: DutchPlayerInput[];
  sectionId: string;
  initialColor?: ChessInitialColor;
  totalRounds?: number;
}): DutchPairingResult {
  return generateDutchPairings({
    players: opts.players,
    previousMatches: [],
    roundNumber: 1,
    sectionId: opts.sectionId,
    initialColor: opts.initialColor,
    totalRounds: opts.totalRounds,
  });
}
