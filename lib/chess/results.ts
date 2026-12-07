import type { ChessResult } from '@/types';

export type ChessColor = 'white' | 'black';

export interface ChessGamePoints {
  white: number;
  black: number;
}

/** Convert a chess result code into game points for White and Black. */
export function resultToPoints(result: ChessResult | null | undefined): ChessGamePoints {
  switch (result) {
    case 'white-win':
    case 'forfeit-black':
      return { white: 1, black: 0 };
    case 'black-win':
    case 'forfeit-white':
      return { white: 0, black: 1 };
    case 'draw':
      return { white: 0.5, black: 0.5 };
    case 'bye':
      return { white: 1, black: 0 };
    case 'unplayed':
    case undefined:
    case null:
      return { white: 0, black: 0 };
    default:
      return { white: 0, black: 0 };
  }
}

export function isDecisiveResult(result: ChessResult | null | undefined): boolean {
  return (
    result === 'white-win' ||
    result === 'black-win' ||
    result === 'forfeit-white' ||
    result === 'forfeit-black'
  );
}

export function isDrawResult(result: ChessResult | null | undefined): boolean {
  return result === 'draw';
}

export function isByeResult(result: ChessResult | null | undefined): boolean {
  return result === 'bye';
}

export function isForfeitResult(result: ChessResult | null | undefined): boolean {
  return result === 'forfeit-white' || result === 'forfeit-black';
}

/** Points awarded to a specific player id given whitePlayerId and result. */
export function pointsForPlayer(
  playerId: string,
  whitePlayerId: string | undefined | null,
  blackPlayerId: string | undefined | null,
  result: ChessResult | null | undefined,
): number {
  if (!result) return 0;
  if (result === 'bye') {
    // Bye is awarded to the named white/player1 side.
    return playerId === whitePlayerId ? 1 : 0;
  }
  const pts = resultToPoints(result);
  if (playerId === whitePlayerId) return pts.white;
  if (playerId === blackPlayerId) return pts.black;
  return 0;
}

/** Which side won the game for UI highlighting. Draws / unplayed return null. */
export function chessWinningSide(
  result: ChessResult | null | undefined,
): 'white' | 'black' | null {
  switch (result) {
    case 'white-win':
    case 'forfeit-black':
    case 'bye':
      return 'white';
    case 'black-win':
    case 'forfeit-white':
      return 'black';
    default:
      return null;
  }
}

/** Display label for result codes. */
export function formatChessResult(result: ChessResult | null | undefined): string {
  switch (result) {
    case 'white-win':
      return '1-0';
    case 'black-win':
      return '0-1';
    case 'draw':
      return '½-½';
    case 'bye':
      return 'Bye';
    case 'forfeit-white':
      return '0-1F';
    case 'forfeit-black':
      return '1-0F';
    case 'unplayed':
      return '—';
    default:
      return '';
  }
}

/** Short round-result token for a player (used in standings strip). */
export function roundResultToken(
  playerId: string,
  whitePlayerId: string | undefined | null,
  blackPlayerId: string | undefined | null,
  result: ChessResult | null | undefined,
  boardNumber?: number,
): string {
  if (!result || result === 'unplayed') return '*';
  if (result === 'bye') return '+';
  const pts = pointsForPlayer(playerId, whitePlayerId, blackPlayerId, result);
  const color = playerId === whitePlayerId ? 'w' : 'b';
  const score =
    pts === 1 ? '1' : pts === 0.5 ? '½' : '0';
  const board = boardNumber != null ? `${boardNumber}` : '';
  return `${score}${color}${board}`;
}

/**
 * SwissSystem-style standings cell: +W3 / -B5 / =W2 / + (bye) / empty (unplayed).
 * Opponent number is the starting pairing number (rating seed), not board number.
 */
export function swissRoundCell(opts: {
  playerId: string;
  whitePlayerId: string | undefined | null;
  blackPlayerId: string | undefined | null;
  result: ChessResult | null | undefined;
  opponentPairingNumber?: number | null;
}): string {
  const { playerId, whitePlayerId, blackPlayerId, result, opponentPairingNumber } = opts;
  if (!result || result === 'unplayed') return '';
  if (result === 'bye') return '+';
  const pts = pointsForPlayer(playerId, whitePlayerId, blackPlayerId, result);
  const symbol = pts === 1 ? '+' : pts === 0.5 ? '=' : '-';
  const color = playerId === whitePlayerId ? 'W' : 'B';
  const opp = opponentPairingNumber != null ? String(opponentPairingNumber) : '';
  return `${symbol}${color}${opp}`;
}

/**
 * Winner display name for decisive games / knockout advancement.
 * Draw returns null unless tiebreakWinnerId is provided.
 */
export function resolveChessWinnerName(opts: {
  result: ChessResult | null | undefined;
  whiteName: string;
  blackName: string | null;
  whiteId: string;
  blackId: string | null;
  tiebreakWinnerId?: string | null;
}): string | null {
  const { result, whiteName, blackName, whiteId, blackId, tiebreakWinnerId } = opts;
  if (result === 'white-win' || result === 'forfeit-black' || result === 'bye') return whiteName;
  if (result === 'black-win' || result === 'forfeit-white') return blackName;
  if (result === 'draw' && tiebreakWinnerId) {
    if (tiebreakWinnerId === whiteId) return whiteName;
    if (tiebreakWinnerId === blackId) return blackName;
  }
  return null;
}

export const CHESS_RESULT_OPTIONS: { value: ChessResult; label: string }[] = [
  { value: 'white-win', label: '1–0 White wins' },
  { value: 'black-win', label: '0–1 Black wins' },
  { value: 'draw', label: '½–½ Draw' },
  { value: 'forfeit-white', label: 'Forfeit (Black wins)' },
  { value: 'forfeit-black', label: 'Forfeit (White wins)' },
  { value: 'bye', label: 'Bye' },
  { value: 'unplayed', label: 'Unplayed' },
];
