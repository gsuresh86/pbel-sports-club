import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Match } from '../../types/index.ts';
import { computeChessStandings } from './standings.ts';

function match(partial: Partial<Match> & Pick<Match, 'id' | 'player1Id' | 'player2Id' | 'chessResult'>): Match {
  return {
    tournamentId: 't1',
    round: `R${partial.roundNumber ?? 1}`,
    matchNumber: partial.boardNumber ?? 1,
    player1Name: partial.player1Id,
    player2Name: partial.player2Id,
    sets: [],
    scheduledTime: new Date(),
    venue: '',
    status: 'completed',
    updatedAt: new Date(),
    createdBy: 'test',
    whitePlayerId: partial.whitePlayerId ?? partial.player1Id,
    roundNumber: partial.roundNumber ?? 1,
    boardNumber: partial.boardNumber ?? 1,
    ...partial,
  } as Match;
}

test('draw gives half points and Buchholz uses opponent scores', () => {
  const players = [
    { id: 'a', name: 'Alice' },
    { id: 'b', name: 'Bob' },
    { id: 'c', name: 'Cara' },
  ];
  const matches = [
    match({
      id: 'm1',
      player1Id: 'a',
      player2Id: 'b',
      whitePlayerId: 'a',
      chessResult: 'draw',
      roundNumber: 1,
    }),
    match({
      id: 'm2',
      player1Id: 'c',
      player2Id: 'bye',
      whitePlayerId: 'c',
      chessResult: 'bye',
      roundNumber: 1,
    }),
  ];
  const rows = computeChessStandings({ players, matches });
  const byId = Object.fromEntries(rows.map((r) => [r.playerId, r]));
  assert.equal(byId.a.points, 0.5);
  assert.equal(byId.b.points, 0.5);
  assert.equal(byId.c.points, 1);
  // Cara leads on points
  assert.equal(rows[0].playerId, 'c');
});

test('forfeit counts as a played game for both sides', () => {
  const players = [
    { id: 'a', name: 'Alice' },
    { id: 'b', name: 'Bob' },
  ];
  const matches = [
    match({
      id: 'm1',
      player1Id: 'a',
      player2Id: 'b',
      whitePlayerId: 'a',
      chessResult: 'forfeit-black',
      roundNumber: 1,
    }),
  ];
  const rows = computeChessStandings({ players, matches });
  const byId = Object.fromEntries(rows.map((r) => [r.playerId, r]));
  assert.equal(byId.a.points, 1);
  assert.equal(byId.a.wins, 1);
  assert.equal(byId.b.points, 0);
  assert.equal(byId.b.losses, 1);
  assert.equal(byId.b.played, 1);
});

test('bye only once does not block later standings', () => {
  const players = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C' },
  ];
  const matches = [
    match({
      id: 'm1',
      player1Id: 'a',
      player2Id: 'bye',
      whitePlayerId: 'a',
      chessResult: 'bye',
      roundNumber: 1,
    }),
    match({
      id: 'm2',
      player1Id: 'b',
      player2Id: 'c',
      whitePlayerId: 'b',
      chessResult: 'white-win',
      roundNumber: 1,
    }),
  ];
  const rows = computeChessStandings({ players, matches });
  assert.equal(rows.find((r) => r.playerId === 'a')?.points, 1);
});
