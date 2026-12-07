import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Match } from '../../types/index.ts';
import {
  buildTeamBoardPairings,
  computeTeamMatchPoints,
  computeTeamStandings,
  shouldSwapTeamColors,
} from './team.ts';

test('odd boards team A white, even boards team A black', () => {
  const a = [
    { id: 'a1', name: 'A1' },
    { id: 'a2', name: 'A2' },
    { id: 'a3', name: 'A3' },
    { id: 'a4', name: 'A4' },
  ];
  const b = [
    { id: 'b1', name: 'B1' },
    { id: 'b2', name: 'B2' },
    { id: 'b3', name: 'B3' },
    { id: 'b4', name: 'B4' },
  ];
  const boards = buildTeamBoardPairings({ teamAPlayers: a, teamBPlayers: b, boards: 4 });
  assert.equal(boards[0].whitePlayerId, 'a1');
  assert.equal(boards[1].whitePlayerId, 'b2');
  assert.equal(boards[2].whitePlayerId, 'a3');
  assert.equal(boards[3].whitePlayerId, 'b4');
});

test('swapColors inverts board colours', () => {
  const a = [
    { id: 'a1', name: 'A1' },
    { id: 'a2', name: 'A2' },
  ];
  const b = [
    { id: 'b1', name: 'B1' },
    { id: 'b2', name: 'B2' },
  ];
  const boards = buildTeamBoardPairings({
    teamAPlayers: a,
    teamBPlayers: b,
    boards: 2,
    swapColors: true,
  });
  assert.equal(boards[0].whitePlayerId, 'b1');
  assert.equal(boards[1].whitePlayerId, 'a2');
});

test('2-2 board draw yields 1 match point each', () => {
  const boards: Match[] = [
    {
      id: '1',
      tournamentId: 't',
      round: 'T1',
      matchNumber: 1,
      player1Id: 'a1',
      player1Name: 'A1',
      player2Id: 'b1',
      player2Name: 'B1',
      whitePlayerId: 'a1',
      chessResult: 'white-win',
      sets: [],
      scheduledTime: new Date(),
      venue: '',
      status: 'completed',
      updatedAt: new Date(),
      createdBy: 't',
    },
    {
      id: '2',
      tournamentId: 't',
      round: 'T1',
      matchNumber: 2,
      player1Id: 'b2',
      player1Name: 'B2',
      player2Id: 'a2',
      player2Name: 'A2',
      whitePlayerId: 'b2',
      chessResult: 'white-win',
      sets: [],
      scheduledTime: new Date(),
      venue: '',
      status: 'completed',
      updatedAt: new Date(),
      createdBy: 't',
    },
    {
      id: '3',
      tournamentId: 't',
      round: 'T1',
      matchNumber: 3,
      player1Id: 'a3',
      player1Name: 'A3',
      player2Id: 'b3',
      player2Name: 'B3',
      whitePlayerId: 'a3',
      chessResult: 'draw',
      sets: [],
      scheduledTime: new Date(),
      venue: '',
      status: 'completed',
      updatedAt: new Date(),
      createdBy: 't',
    },
    {
      id: '4',
      tournamentId: 't',
      round: 'T1',
      matchNumber: 4,
      player1Id: 'b4',
      player1Name: 'B4',
      player2Id: 'a4',
      player2Name: 'A4',
      whitePlayerId: 'b4',
      chessResult: 'draw',
      sets: [],
      scheduledTime: new Date(),
      venue: '',
      status: 'completed',
      updatedAt: new Date(),
      createdBy: 't',
    },
  ];
  const teamA = new Set(['a1', 'a2', 'a3', 'a4']);
  const pts = computeTeamMatchPoints(boards, teamA);
  // A wins board1 (1), loses board2 (0), draws board3 (0.5), draws board4 (0.5) => 2-2
  assert.equal(pts.teamABoardPoints, 2);
  assert.equal(pts.teamBBoardPoints, 2);
  assert.equal(pts.teamAMatchPoints, 1);
  assert.equal(pts.teamBMatchPoints, 1);
});

test('shouldSwapTeamColors after one meeting', () => {
  const ties: Match[] = [
    {
      id: 't1',
      tournamentId: 't',
      round: 'R1',
      matchNumber: 1,
      player1Id: 'teamA',
      player1Name: 'A',
      player2Id: 'teamB',
      player2Name: 'B',
      team1Id: 'teamA',
      team2Id: 'teamB',
      sets: [],
      scheduledTime: new Date(),
      venue: '',
      status: 'completed',
      updatedAt: new Date(),
      createdBy: 't',
    },
  ];
  assert.equal(shouldSwapTeamColors(ties, 'teamA', 'teamB'), true);
  assert.equal(shouldSwapTeamColors([], 'teamA', 'teamB'), false);
});

test('team standings sort by match points then board points', () => {
  const teams = [
    { id: 'a', name: 'Alpha' },
    { id: 'b', name: 'Beta' },
  ];
  const ties: Match[] = [
    {
      id: '1',
      tournamentId: 't',
      round: 'R1',
      matchNumber: 1,
      player1Id: 'a',
      player1Name: 'Alpha',
      player2Id: 'b',
      player2Name: 'Beta',
      team1Id: 'a',
      team2Id: 'b',
      player1Score: 2,
      player2Score: 0,
      sets: [{ setNumber: 1, player1Score: 3, player2Score: 1 }],
      scheduledTime: new Date(),
      venue: '',
      status: 'completed',
      updatedAt: new Date(),
      createdBy: 't',
    },
  ];
  const rows = computeTeamStandings({ teams, ties });
  assert.equal(rows[0].teamId, 'a');
  assert.equal(rows[0].matchPoints, 2);
  assert.equal(rows[1].matchPoints, 0);
});
