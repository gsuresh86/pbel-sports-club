import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Match } from '../../types/index.ts';
import {
  assignTournamentPairingNumbers,
  CHESS_RULESET_LABEL,
  computeColorPreference,
  decidePairColors,
  generateDutchPairings,
} from './dutch.ts';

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

test('Article 1.7.1: last two same colour yields absolute preference', () => {
  // Audit Case 2 — Nishank: W W B B → absolute White (avoid three Blacks)
  const nishank = computeColorPreference(['W', 'W', 'B', 'B']);
  assert.equal(nishank.strength, 'absolute');
  assert.equal(nishank.preference, 'W');
  assert.equal(nishank.imbalance, 0);

  // Geetika: W B W B → mild White (difference 0, last was Black)
  const geetika = computeColorPreference(['W', 'B', 'W', 'B']);
  assert.equal(geetika.strength, 'mild');
  assert.equal(geetika.preference, 'W');
  assert.equal(geetika.imbalance, 0);
});

test('Article 1.7.1: colour difference beyond ±1 is absolute', () => {
  const tooManyWhite = computeColorPreference(['W', 'W', 'W']);
  assert.equal(tooManyWhite.strength, 'absolute');
  assert.equal(tooManyWhite.preference, 'B');
  assert.equal(tooManyWhite.imbalance, 3);

  const tooManyBlack = computeColorPreference(['B', 'B']);
  assert.equal(tooManyBlack.strength, 'absolute');
  assert.equal(tooManyBlack.preference, 'W');
  assert.equal(tooManyBlack.imbalance, -2);
});

test('Article 1.7.2: strong preference follows colour difference, not last colour alone', () => {
  // W W B → difference +1 → strong Black, even though last game was Black
  const pref = computeColorPreference(['W', 'W', 'B']);
  assert.equal(pref.strength, 'strong');
  assert.equal(pref.preference, 'B');
  assert.equal(pref.imbalance, 1);

  // B B W → difference -1 → strong White, even though last game was White
  const preferWhite = computeColorPreference(['B', 'B', 'W']);
  assert.equal(preferWhite.strength, 'strong');
  assert.equal(preferWhite.preference, 'W');
  assert.equal(preferWhite.imbalance, -1);
});

test('Article 1.7.3: mild preference alternates when difference is zero', () => {
  const afterBlack = computeColorPreference(['W', 'B']);
  assert.equal(afterBlack.strength, 'mild');
  assert.equal(afterBlack.preference, 'W'); // last was B → alternate to W

  const afterWhite = computeColorPreference(['B', 'W']);
  assert.equal(afterWhite.strength, 'mild');
  assert.equal(afterWhite.preference, 'B');

  const none = computeColorPreference([]);
  assert.equal(none.strength, 'none');
  assert.equal(none.preference, null);
});

test('Article 5.2.1: grant both colour preferences when they differ', () => {
  const decided = decidePairColors({
    a: {
      id: 'wantsW',
      name: 'Wants White',
      rating: 1500,
      tpn: 2,
      colors: ['B'],
      points: 0,
    },
    b: {
      id: 'wantsB',
      name: 'Wants Black',
      rating: 1600,
      tpn: 1,
      colors: ['W'],
      points: 0,
    },
  });
  assert.equal(decided.whiteId, 'wantsW');
  assert.equal(decided.blackId, 'wantsB');
});

test('Article 5.2.2: absolute preference beats mild when both due White (audit Case 2)', () => {
  // Published R5 gave White to Geetika; FIDE 5.2.2 requires White for Nishank.
  const decided = decidePairColors({
    a: {
      id: 'nishank',
      name: 'Nishank Bisen',
      rating: 0,
      seed: 5,
      colors: ['W', 'W', 'B', 'B'],
      points: 2,
    },
    b: {
      id: 'geetika',
      name: 'Geetika goenka',
      rating: 0,
      seed: 1,
      colors: ['W', 'B', 'W', 'B'],
      points: 2,
    },
  });
  assert.equal(
    decided.whiteId,
    'nishank',
    'absolute White must beat mild White even if the mild player has a better seed',
  );
  assert.equal(decided.blackId, 'geetika');
});

test('Article 5.2.3: when prefs collide equally, alternate opposite-colour history', () => {
  // Both mild White (Δ=0, last Black). 5.2.1/5.2.2 cannot decide.
  // Align histories from the end: B=B same, then W vs W same, then A=W vs B=B opposite
  // → alternate → A Black, B White.
  const alt = decidePairColors({
    a: {
      id: 'a',
      name: 'A',
      rating: 1500,
      tpn: 1,
      colors: ['W', 'B'],
      points: 1,
    },
    b: {
      id: 'b',
      name: 'B',
      rating: 1400,
      tpn: 2,
      colors: ['B', 'W', 'B'],
      points: 1,
    },
  });
  assert.equal(alt.whiteId, 'b');
  assert.equal(alt.blackId, 'a');
});

test('bye goes to lowest eligible score (C5), never a repeat PAB (C2)', () => {
  const players = [
    { id: 'hi', name: 'High', rating: 2000 },
    { id: 'mid', name: 'Mid', rating: 1800 },
    { id: 'low', name: 'Low', rating: 1600 },
  ];
  const previous: Match[] = [
    completed({
      id: 'r1-game',
      player1Id: 'hi',
      player2Id: 'mid',
      whitePlayerId: 'hi',
      chessResult: 'white-win',
      roundNumber: 1,
    }),
    completed({
      id: 'r1-bye',
      player1Id: 'low',
      player2Id: 'bye',
      whitePlayerId: 'low',
      chessResult: 'bye',
      roundNumber: 1,
    }),
  ];
  const r2 = generateDutchPairings({
    players,
    previousMatches: previous,
    roundNumber: 2,
    sectionId: 's',
  });
  const bye = r2.pairings.find((p) => p.isBye);
  assert.ok(bye);
  assert.notEqual(bye!.whitePlayerId, 'low', 'C2: prior PAB recipient must not get another bye');
  // Mid has 0, High has 1 — bye should prefer lowest score among eligible
  assert.equal(bye!.whitePlayerId, 'mid');
});

test('assignTournamentPairingNumbers ranks by rating then name', () => {
  const numbered = assignTournamentPairingNumbers([
    { id: 'b', name: 'Beta', rating: 1500 },
    { id: 'a', name: 'Alpha', rating: 1800 },
    { id: 'c', name: 'Charlie', rating: 1500 },
  ]);
  assert.equal(numbered[0].id, 'a');
  assert.equal(numbered[0].tpn, 1);
  assert.equal(numbered[1].id, 'b'); // Beta before Charlie at same rating
  assert.equal(numbered[1].tpn, 2);
  assert.equal(numbered[2].id, 'c');
  assert.equal(numbered[2].tpn, 3);
});

test('Article 5.2.5: odd TPN gets initial-colour when no preferences', () => {
  const decided = decidePairColors({
    a: {
      id: 'odd',
      name: 'Odd TPN',
      rating: 1600,
      tpn: 1,
      colors: [],
      points: 0,
    },
    b: {
      id: 'even',
      name: 'Even TPN',
      rating: 1500,
      tpn: 2,
      colors: [],
      points: 0,
    },
    initialColor: 'W',
  });
  // Higher ranked is odd TPN 1 → White (initial)
  assert.equal(decided.whiteId, 'odd');

  const decidedB = decidePairColors({
    a: {
      id: 'odd',
      name: 'Odd TPN',
      rating: 1600,
      tpn: 1,
      colors: [],
      points: 0,
    },
    b: {
      id: 'even',
      name: 'Even TPN',
      rating: 1500,
      tpn: 2,
      colors: [],
      points: 0,
    },
    initialColor: 'B',
  });
  // Odd TPN gets initial Black → even gets White
  assert.equal(decidedB.whiteId, 'even');
  assert.equal(decidedB.blackId, 'odd');
});

test('Round 1 Dutch: S1×S2 pairs 1–3 and 2–4; odd TPN gets initial White', () => {
  const players = assignTournamentPairingNumbers([
    { id: '1', name: 'A', rating: 2000 },
    { id: '2', name: 'B', rating: 1900 },
    { id: '3', name: 'C', rating: 1800 },
    { id: '4', name: 'D', rating: 1700 },
  ]);
  const r1 = generateDutchPairings({
    players,
    previousMatches: [],
    roundNumber: 1,
    sectionId: 's',
    initialColor: 'W',
    totalRounds: 5,
  });
  assert.equal(r1.ruleset, CHESS_RULESET_LABEL);
  const allPairs = r1.pairings.filter((p) => !p.isBye);
  assert.equal(allPairs.length, 2);

  const pairKeys = allPairs.map((p) =>
    [p.whitePlayerId, p.blackPlayerId].sort().join('-'),
  );
  assert.ok(pairKeys.includes('1-3'), 'TPN 1 should meet TPN 3');
  assert.ok(pairKeys.includes('2-4'), 'TPN 2 should meet TPN 4');

  const p13 = allPairs.find(
    (p) =>
      (p.whitePlayerId === '1' && p.blackPlayerId === '3') ||
      (p.whitePlayerId === '3' && p.blackPlayerId === '1'),
  )!;
  // Higher ranked (TPN 1, odd) gets initial colour White
  assert.equal(p13.whitePlayerId, '1');
});

test('late entries are paired; only withdrawn are excluded', () => {
  const result = generateDutchPairings({
    players: [
      { id: '1', name: 'A', rating: 1800, tpn: 1 },
      { id: '2', name: 'B', rating: 1700, tpn: 2, status: 'late' },
      { id: '3', name: 'C', rating: 1600, tpn: 3 },
      { id: '4', name: 'D', rating: 1500, tpn: 4, status: 'withdrawn' },
    ],
    previousMatches: [],
    roundNumber: 1,
    sectionId: 's',
  });
  const ids = result.pairings.flatMap((p) => [p.whitePlayerId, p.blackPlayerId]);
  assert.ok(ids.includes('2'), 'late entry must be paired');
  assert.ok(!ids.includes('4'), 'withdrawn must be excluded');
  assert.equal(result.pairings.filter((p) => !p.isBye).length, 1); // 3 players → 1 game + bye
  assert.ok(result.pairings.some((p) => p.isBye));
});

test('odd field: 5 rounds keep one PAB and never repeat bye recipient (C2/C5)', () => {
  const players = assignTournamentPairingNumbers(
    Array.from({ length: 7 }, (_, i) => ({
      id: String(i + 1),
      name: `P${i + 1}`,
      rating: 2000 - i * 10,
    })),
  );

  let previous: Match[] = [];
  const byeRecipients: string[] = [];

  for (let round = 1; round <= 5; round++) {
    const draft = generateDutchPairings({
      players,
      previousMatches: previous,
      roundNumber: round,
      sectionId: 'sim',
      totalRounds: 5,
      initialColor: 'W',
    });

    assert.equal(draft.pairings.filter((p) => p.isBye).length, 1, `R${round} one bye`);
    const bye = draft.pairings.find((p) => p.isBye)!;
    assert.ok(!byeRecipients.includes(bye.whitePlayerId), `R${round} bye must not repeat`);
    byeRecipients.push(bye.whitePlayerId);

    previous = [
      ...previous,
      ...draft.pairings.map((p, i) =>
        completed({
          id: `r${round}-${i}`,
          player1Id: p.whitePlayerId,
          player2Id: p.blackPlayerId ?? 'bye',
          whitePlayerId: p.whitePlayerId,
          chessResult: p.isBye ? 'bye' : 'white-win',
          roundNumber: round,
          boardNumber: p.boardNumber,
        }),
      ),
    ];
  }

  assert.equal(new Set(byeRecipients).size, 5);
});

test('even field: 5 rounds with no rematches when the graph still allows (C1)', () => {
  const players = assignTournamentPairingNumbers(
    Array.from({ length: 8 }, (_, i) => ({
      id: String(i + 1),
      name: `P${i + 1}`,
      rating: 2000 - i * 10,
    })),
  );

  let previous: Match[] = [];
  const playedPairs = new Set<string>();

  for (let round = 1; round <= 5; round++) {
    const draft = generateDutchPairings({
      players,
      previousMatches: previous,
      roundNumber: round,
      sectionId: 'sim8',
      totalRounds: 5,
      initialColor: 'W',
    });

    assert.equal(draft.pairings.filter((p) => p.isBye).length, 0, `R${round} no bye`);
    for (const p of draft.pairings) {
      if (!p.blackPlayerId) continue;
      const key = [p.whitePlayerId, p.blackPlayerId].sort().join('-');
      assert.ok(!playedPairs.has(key), `R${round} rematch ${key}`);
      playedPairs.add(key);
    }

    previous = [
      ...previous,
      ...draft.pairings.map((p, i) =>
        completed({
          id: `r${round}-${i}`,
          player1Id: p.whitePlayerId,
          player2Id: p.blackPlayerId!,
          whitePlayerId: p.whitePlayerId,
          chessResult: 'white-win',
          roundNumber: round,
          boardNumber: p.boardNumber,
        }),
      ),
    ];
  }

  assert.equal(playedPairs.size, 5 * 4); // 5 rounds × 4 games
});

test('C3: non-topscorers with same absolute preference are not paired when alternative exists', () => {
  // Six players on 0 points entering R2: after R1, three winners have W (strong B),
  // three losers have B (strong W). Use absolute via WW on a dedicated mini-field:
  // A,B both WW (absolute Black); E,F both BB (absolute White); C,D mixed so legal.
  const players = [
    { id: 'a', name: 'A', rating: 2000, tpn: 1 },
    { id: 'b', name: 'B', rating: 1900, tpn: 2 },
    { id: 'c', name: 'C', rating: 1800, tpn: 3 },
    { id: 'd', name: 'D', rating: 1700, tpn: 4 },
    { id: 'e', name: 'E', rating: 1600, tpn: 5 },
    { id: 'f', name: 'F', rating: 1500, tpn: 6 },
  ];
  // R1: A-C, B-D, E-F — winners A,B,E get White history later we add R2 colours via matches
  // Build absolute same-pref without exhausting opponents:
  // After two rounds: A and B have WW (abs B); they have not played each other;
  // opponents available: C,D,E,F with different prefs.
  const previous: Match[] = [
    completed({
      id: 'r1-ac',
      player1Id: 'a',
      player2Id: 'c',
      whitePlayerId: 'a',
      chessResult: 'white-win',
      roundNumber: 1,
    }),
    completed({
      id: 'r1-bd',
      player1Id: 'b',
      player2Id: 'd',
      whitePlayerId: 'b',
      chessResult: 'white-win',
      roundNumber: 1,
    }),
    completed({
      id: 'r1-ef',
      player1Id: 'e',
      player2Id: 'f',
      whitePlayerId: 'e',
      chessResult: 'black-win',
      roundNumber: 1,
    }),
    completed({
      id: 'r2-ae',
      player1Id: 'a',
      player2Id: 'e',
      whitePlayerId: 'a',
      chessResult: 'white-win',
      roundNumber: 2,
    }),
    completed({
      id: 'r2-bf',
      player1Id: 'b',
      player2Id: 'f',
      whitePlayerId: 'b',
      chessResult: 'white-win',
      roundNumber: 2,
    }),
    completed({
      id: 'r2-cd',
      player1Id: 'c',
      player2Id: 'd',
      whitePlayerId: 'd',
      chessResult: 'white-win',
      roundNumber: 2,
    }),
  ];
  // A: WW abs B; B: WW abs B — must not meet each other while C/D available
  assert.equal(computeColorPreference(['W', 'W']).preference, 'B');

  const r3 = generateDutchPairings({
    players,
    previousMatches: previous,
    roundNumber: 3,
    sectionId: 's',
    totalRounds: 5,
    initialColor: 'W',
  });
  for (const p of r3.pairings) {
    if (p.isBye || !p.blackPlayerId) continue;
    const pair = [p.whitePlayerId, p.blackPlayerId].sort().join('-');
    assert.notEqual(
      pair,
      'a-b',
      'C3: A and B both absolute Black must not meet when alternatives exist',
    );
  }
});

test('ruleset label is 2026 Dutch', () => {
  assert.equal(CHESS_RULESET_LABEL, 'FIDE-Dutch-C.04.3-2026');
});
