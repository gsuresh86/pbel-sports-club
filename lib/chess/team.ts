/**
 * Team chess: parent fixture + N board games.
 * Odd boards: team A White; even boards: team A Black.
 * Colors swap the next time those teams meet.
 * Match points: 2 / 1 / 0 from sum of board points; game points break ties.
 */

import type { ChessResult, Match } from '@/types';
import { pointsForPlayer, resultToPoints } from '@/lib/chess/results';

export interface TeamBoardPlayer {
  id: string;
  name: string;
}

export interface TeamBoardDraft {
  boardNumber: number;
  whitePlayerId: string;
  whitePlayerName: string;
  blackPlayerId: string;
  blackPlayerName: string;
  /** Side that is team A on this board */
  teamAColor: 'white' | 'black';
}

/**
 * Build board pairings from ordered rosters.
 * @param swapColors when true, invert the odd/even colour rule (second meeting).
 */
export function buildTeamBoardPairings(opts: {
  teamAPlayers: TeamBoardPlayer[];
  teamBPlayers: TeamBoardPlayer[];
  boards?: number;
  swapColors?: boolean;
}): TeamBoardDraft[] {
  const boards = opts.boards ?? 4;
  const drafts: TeamBoardDraft[] = [];
  for (let i = 0; i < boards; i++) {
    const a = opts.teamAPlayers[i];
    const b = opts.teamBPlayers[i];
    if (!a || !b) break;
    const boardNumber = i + 1;
    // Odd boards: A White; even: A Black — unless swapped
    let aIsWhite = boardNumber % 2 === 1;
    if (opts.swapColors) aIsWhite = !aIsWhite;
    drafts.push({
      boardNumber,
      whitePlayerId: aIsWhite ? a.id : b.id,
      whitePlayerName: aIsWhite ? a.name : b.name,
      blackPlayerId: aIsWhite ? b.id : a.id,
      blackPlayerName: aIsWhite ? b.name : a.name,
      teamAColor: aIsWhite ? 'white' : 'black',
    });
  }
  return drafts;
}

export interface TeamMatchPoints {
  teamABoardPoints: number;
  teamBBoardPoints: number;
  /** 2 win, 1 draw, 0 loss */
  teamAMatchPoints: number;
  teamBMatchPoints: number;
}

/** Sum board points for a completed team tie (rubbers/board matches). */
export function computeTeamMatchPoints(
  boardMatches: Match[],
  teamAPlayerIds: Set<string>,
): TeamMatchPoints {
  let teamA = 0;
  let teamB = 0;
  for (const m of boardMatches) {
    if (!m.chessResult || m.chessResult === 'unplayed') continue;
    const whiteId = m.whitePlayerId || m.player1Id;
    const blackId =
      whiteId === m.player1Id ? m.player2Id : m.player1Id;
    const pts = resultToPoints(m.chessResult as ChessResult);
    const whiteIsA = teamAPlayerIds.has(whiteId);
    if (whiteIsA) {
      teamA += pts.white;
      teamB += pts.black;
    } else {
      teamB += pts.white;
      teamA += pts.black;
    }
    // Also attribute via pointsForPlayer for consistency when whitePlayerId set
    void pointsForPlayer;
  }

  let teamAMatchPoints = 0;
  let teamBMatchPoints = 0;
  if (teamA > teamB) {
    teamAMatchPoints = 2;
  } else if (teamB > teamA) {
    teamBMatchPoints = 2;
  } else {
    teamAMatchPoints = 1;
    teamBMatchPoints = 1;
  }

  return {
    teamABoardPoints: teamA,
    teamBBoardPoints: teamB,
    teamAMatchPoints,
    teamBMatchPoints,
  };
}

export interface TeamStandingRow {
  teamId: string;
  name: string;
  matchPoints: number;
  boardPoints: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
}

/**
 * Aggregate team standings from completed parent team-tie matches.
 * Parent match should store player1Score/player2Score as match points (0/1/2)
 * and sets[0] board-point totals when available; we also accept board child matches.
 */
export function computeTeamStandings(opts: {
  teams: { id: string; name: string }[];
  /** Completed parent team-tie matches */
  ties: Match[];
}): TeamStandingRow[] {
  const map = new Map<string, TeamStandingRow>();
  for (const t of opts.teams) {
    map.set(t.id, {
      teamId: t.id,
      name: t.name,
      matchPoints: 0,
      boardPoints: 0,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
    });
  }

  for (const tie of opts.ties) {
    if (tie.status !== 'completed') continue;
    const t1 = tie.team1Id || tie.player1Id;
    const t2 = tie.team2Id || tie.player2Id;
    const r1 = map.get(t1);
    const r2 = map.get(t2);
    if (!r1 || !r2) continue;

    const mp1 = tie.player1Score ?? 0;
    const mp2 = tie.player2Score ?? 0;
    const bp1 = tie.sets?.[0]?.player1Score ?? 0;
    const bp2 = tie.sets?.[0]?.player2Score ?? 0;

    r1.played++;
    r2.played++;
    r1.matchPoints += mp1;
    r2.matchPoints += mp2;
    r1.boardPoints += bp1;
    r2.boardPoints += bp2;
    if (mp1 > mp2) {
      r1.wins++;
      r2.losses++;
    } else if (mp2 > mp1) {
      r2.wins++;
      r1.losses++;
    } else {
      r1.draws++;
      r2.draws++;
    }
  }

  return [...map.values()].sort((a, b) => {
    if (b.matchPoints !== a.matchPoints) return b.matchPoints - a.matchPoints;
    if (b.boardPoints !== a.boardPoints) return b.boardPoints - a.boardPoints;
    return a.name.localeCompare(b.name);
  });
}

/** Whether colors should swap for a rematch of the same two teams. */
export function shouldSwapTeamColors(
  previousTies: Match[],
  teamAId: string,
  teamBId: string,
): boolean {
  const meetings = previousTies.filter((t) => {
    const a = t.team1Id || t.player1Id;
    const b = t.team2Id || t.player2Id;
    return (a === teamAId && b === teamBId) || (a === teamBId && b === teamAId);
  });
  return meetings.length % 2 === 1;
}
