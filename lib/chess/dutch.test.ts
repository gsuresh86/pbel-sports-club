import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Match } from '../../types/index.ts';
import { CHESS_RULESET_LABEL, generateDutchPairings } from './dutch.ts';

function completed(
  partial: Partial<Match> & {
    id: string;
    player1Id: string;
    player2Id: string;
    chessResult: Match['chessResult'];
    roundNumber: number;
  },
): Match {
  return {
    tournamentId: 't1',
    round: `R${partial.roundNumber}`,
    matchNumber: 1,
    player1Name: partial.player1Id,
    player2Name: partial.player2Id,
    sets: [],
    scheduledTime: new Date(),
    venue: '',
    status: 'completed',
    updatedAt: new Date(),
    createdBy: 'test',
    whitePlayerId: partial.whitePlayerId ?? partial.player1Id,
    boardNumber: 1,
    sectionId: 's1',
    ...partial,
  } as Match;
}

test('Dutch engine records ruleset and isolates section input', () => {
  const players = [
    { id: '1', name: 'A', rating: 1800 },
    { id: '2', name: 'B', rating: 1700 },
    { id: '3', name: 'C', rating: 1600 },
    { id: '4', name: 'D', rating: 1500 },
  ];
  const result = generateDutchPairings({
    players,
    previousMatches: [],
    roundNumber: 1,
    sectionId: 'under-9',
  });
  assert.equal(result.ruleset, CHESS_RULESET_LABEL);
  assert.equal(result.pairings.length, 2);
  const ids = new Set(result.pairings.flatMap((p) => [p.whitePlayerId, p.blackPlayerId].filter(Boolean)));
  assert.equal(ids.size, 4);
});

test('odd field gets one bye and no rematch in round 2 when avoidable', () => {
  const players = [
    { id: '1', name: 'A', rating: 2000 },
    { id: '2', name: 'B', rating: 1900 },
    { id: '3', name: 'C', rating: 1800 },
  ];
  const r1 = generateDutchPairings({
    players,
    previousMatches: [],
    roundNumber: 1,
    sectionId: 'open',
  });
  const bye = r1.pairings.find((p) => p.isBye);
  assert.ok(bye, 'round 1 should have a bye');

  const previous: Match[] = r1.pairings.map((p, i) =>
    completed({
      id: `r1-${i}`,
      player1Id: p.whitePlayerId,
      player2Id: p.blackPlayerId ?? 'bye',
      whitePlayerId: p.whitePlayerId,
      chessResult: p.isBye ? 'bye' : 'white-win',
      roundNumber: 1,
      boardNumber: p.boardNumber,
    }),
  );

  const r2 = generateDutchPairings({
    players,
    previousMatches: previous,
    roundNumber: 2,
    sectionId: 'open',
  });
  const bye2 = r2.pairings.find((p) => p.isBye);
  assert.ok(bye2);
  assert.notEqual(bye2!.whitePlayerId, bye!.whitePlayerId, 'bye should rotate');

  for (const p of r2.pairings) {
    if (p.isBye || !p.blackPlayerId) continue;
    const rematch = previous.some(
      (m) =>
        (m.player1Id === p.whitePlayerId && m.player2Id === p.blackPlayerId) ||
        (m.player1Id === p.blackPlayerId && m.player2Id === p.whitePlayerId),
    );
    assert.equal(rematch, false, 'should avoid rematch');
  }
});

test('withdrawn players are not paired', () => {
  const players = [
    { id: '1', name: 'A', rating: 1800 },
    { id: '2', name: 'B', rating: 1700, status: 'withdrawn' as const },
    { id: '3', name: 'C', rating: 1600 },
    { id: '4', name: 'D', rating: 1500 },
  ];
  const result = generateDutchPairings({
    players,
    previousMatches: [],
    roundNumber: 1,
    sectionId: 's',
  });
  const ids = result.pairings.flatMap((p) => [p.whitePlayerId, p.blackPlayerId]);
  assert.ok(!ids.includes('2'));
});
