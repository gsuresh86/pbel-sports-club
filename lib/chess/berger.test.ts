import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bergerIsComplete, generateBergerRounds } from './berger.ts';

test('Berger pairs everyone once for even field', () => {
  const players = [
    { id: '1', name: 'A', rating: 2000 },
    { id: '2', name: 'B', rating: 1900 },
    { id: '3', name: 'C', rating: 1800 },
    { id: '4', name: 'D', rating: 1700 },
  ];
  const rounds = generateBergerRounds(players);
  assert.equal(rounds.length, 3);
  assert.equal(bergerIsComplete(players, rounds), true);
});

test('Berger odd field has one bye per round and still complete among real players', () => {
  const players = [
    { id: '1', name: 'A', rating: 2000 },
    { id: '2', name: 'B', rating: 1900 },
    { id: '3', name: 'C', rating: 1800 },
  ];
  const rounds = generateBergerRounds(players);
  assert.equal(rounds.length, 3);
  for (const r of rounds) {
    assert.equal(r.pairings.filter((p) => p.isBye).length, 1);
  }
  assert.equal(bergerIsComplete(players, rounds), true);
});

test('Berger balances colors roughly', () => {
  const players = Array.from({ length: 6 }, (_, i) => ({
    id: String(i + 1),
    name: `P${i + 1}`,
    rating: 2000 - i * 10,
  }));
  const rounds = generateBergerRounds(players);
  const whiteCount = new Map<string, number>();
  for (const p of players) whiteCount.set(p.id, 0);
  for (const r of rounds) {
    for (const pair of r.pairings) {
      if (pair.isBye) continue;
      whiteCount.set(pair.whitePlayerId, (whiteCount.get(pair.whitePlayerId) ?? 0) + 1);
    }
  }
  for (const p of players) {
    const w = whiteCount.get(p.id)!;
    // 5 rounds → white count 2 or 3
    assert.ok(w >= 2 && w <= 3, `${p.id} white=${w}`);
  }
});
