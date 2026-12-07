import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatChessResult,
  pointsForPlayer,
  resolveChessWinnerName,
  resultToPoints,
  swissRoundCell,
} from './results.ts';

test('resultToPoints maps standard outcomes', () => {
  assert.deepEqual(resultToPoints('white-win'), { white: 1, black: 0 });
  assert.deepEqual(resultToPoints('black-win'), { white: 0, black: 1 });
  assert.deepEqual(resultToPoints('draw'), { white: 0.5, black: 0.5 });
  assert.deepEqual(resultToPoints('bye'), { white: 1, black: 0 });
  assert.deepEqual(resultToPoints('forfeit-white'), { white: 0, black: 1 });
  assert.deepEqual(resultToPoints('forfeit-black'), { white: 1, black: 0 });
});

test('pointsForPlayer awards draw halves', () => {
  assert.equal(pointsForPlayer('w', 'w', 'b', 'draw'), 0.5);
  assert.equal(pointsForPlayer('b', 'w', 'b', 'draw'), 0.5);
  assert.equal(pointsForPlayer('w', 'w', 'b', 'white-win'), 1);
  assert.equal(pointsForPlayer('b', 'w', 'b', 'white-win'), 0);
});

test('bye awards one point to the named white side', () => {
  assert.equal(pointsForPlayer('p1', 'p1', null, 'bye'), 1);
  assert.equal(pointsForPlayer('p2', 'p1', null, 'bye'), 0);
});

test('formatChessResult uses standard notation', () => {
  assert.equal(formatChessResult('draw'), '½-½');
  assert.equal(formatChessResult('white-win'), '1-0');
});

test('swissRoundCell uses SwissSystem symbols', () => {
  assert.equal(
    swissRoundCell({
      playerId: 'a',
      whitePlayerId: 'a',
      blackPlayerId: 'b',
      result: 'white-win',
      opponentPairingNumber: 3,
    }),
    '+W3',
  );
  assert.equal(
    swissRoundCell({
      playerId: 'b',
      whitePlayerId: 'a',
      blackPlayerId: 'b',
      result: 'draw',
      opponentPairingNumber: 4,
    }),
    '=B4',
  );
  assert.equal(
    swissRoundCell({
      playerId: 'a',
      whitePlayerId: 'a',
      blackPlayerId: null,
      result: 'bye',
    }),
    '+',
  );
});

test('resolveChessWinnerName blocks draw without tiebreak', () => {
  assert.equal(
    resolveChessWinnerName({
      result: 'draw',
      whiteName: 'A',
      blackName: 'B',
      whiteId: 'a',
      blackId: 'b',
    }),
    null,
  );
  assert.equal(
    resolveChessWinnerName({
      result: 'draw',
      whiteName: 'A',
      blackName: 'B',
      whiteId: 'a',
      blackId: 'b',
      tiebreakWinnerId: 'b',
    }),
    'B',
  );
});
