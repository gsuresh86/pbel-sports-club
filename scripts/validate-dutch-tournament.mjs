/**
 * Replay FIDE Dutch pairings for a live tournament and diff vs published boards.
 * Usage: node --env-file=.env.local scripts/validate-dutch-tournament.mjs <tournamentId>
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createRequire as cr } from 'node:module';

const require = createRequire(import.meta.url);
const admin = require('firebase-admin');

const tournamentId = process.argv[2] || 'm4gU7FOD4t3avQtY1A9R';
const projectId =
  process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

if (!projectId || !clientEmail || !privateKey) {
  console.error('Missing Firebase Admin env (PROJECT_ID, CLIENT_EMAIL, PRIVATE_KEY)');
  process.exit(1);
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
  });
}

const db = admin.firestore();

// Dynamic import of TS engine via tsx-registered path — run this file with:
//   node --import tsx --env-file=.env.local scripts/validate-dutch-tournament.mjs
const { generateDutchPairings, computeColorPreference } = await import(
  '../lib/chess/dutch.ts'
);
const { pointsForPlayer } = await import('../lib/chess/results.ts');

function nameOf(regsById, id) {
  if (!id || id === 'bye') return 'BYE';
  return regsById.get(id)?.name ?? id;
}

function matchToHistoryShape(m) {
  return {
    id: m.id,
    tournamentId: m.tournamentId,
    round: m.round,
    matchNumber: m.matchNumber ?? 1,
    player1Id: m.player1Id,
    player1Name: m.player1Name,
    player2Id: m.player2Id,
    player2Name: m.player2Name,
    sets: m.sets ?? [],
    scheduledTime: m.scheduledTime?.toDate?.() ?? new Date(),
    venue: m.venue ?? '',
    status: m.status ?? 'completed',
    updatedAt: m.updatedAt?.toDate?.() ?? new Date(),
    createdBy: m.createdBy ?? 'validate',
    whitePlayerId: m.whitePlayerId ?? m.player1Id,
    boardNumber: m.boardNumber,
    sectionId: m.sectionId,
    roundNumber: m.roundNumber,
    chessResult: m.chessResult,
    chessRoundId: m.chessRoundId,
  };
}

function pairingKey(whiteId, blackId) {
  if (!blackId || blackId === 'bye') return `BYE:${whiteId}`;
  const [a, b] = [whiteId, blackId].sort();
  return `PAIR:${a}|${b}`;
}

function colorDiffs(published, expected, regsById) {
  const issues = [];
  const expByPair = new Map();
  for (const p of expected) {
    expByPair.set(pairingKey(p.whitePlayerId, p.blackPlayerId), p);
  }
  for (const m of published) {
    const whiteId = m.whitePlayerId || m.player1Id;
    const blackId =
      m.chessResult === 'bye' || !m.player2Id || m.player2Id === 'bye'
        ? null
        : m.player2Id === whiteId
          ? m.player1Id
          : m.player2Id;
    const key = pairingKey(whiteId, blackId);
    const exp = expByPair.get(key);
    if (!exp) {
      issues.push({
        type: 'unexpected-or-different-pair',
        board: m.boardNumber,
        published: `${nameOf(regsById, whiteId)} vs ${nameOf(regsById, blackId)}`,
      });
      continue;
    }
    if (exp.isBye || !exp.blackPlayerId) continue;
    if (exp.whitePlayerId !== whiteId) {
      issues.push({
        type: 'colour-swap',
        board: m.boardNumber,
        publishedWhite: nameOf(regsById, whiteId),
        publishedBlack: nameOf(regsById, blackId),
        engineWhite: nameOf(regsById, exp.whitePlayerId),
        engineBlack: nameOf(regsById, exp.blackPlayerId),
      });
    }
  }
  return issues;
}

function missingPairs(published, expected, regsById) {
  const pubKeys = new Set();
  for (const m of published) {
    const whiteId = m.whitePlayerId || m.player1Id;
    const blackId =
      m.chessResult === 'bye' || !m.player2Id || m.player2Id === 'bye'
        ? null
        : m.player2Id === whiteId
          ? m.player1Id
          : m.player2Id;
    pubKeys.add(pairingKey(whiteId, blackId));
  }
  const missing = [];
  for (const p of expected) {
    const key = pairingKey(p.whitePlayerId, p.blackPlayerId);
    if (!pubKeys.has(key)) {
      missing.push({
        type: 'engine-pair-not-published',
        engine: `${nameOf(regsById, p.whitePlayerId)} (W) vs ${nameOf(regsById, p.blackPlayerId)} (B)`,
        boardHint: p.boardNumber,
        notes: p.notes,
      });
    }
  }
  return missing;
}

function buildColorMap(matches, playerIds) {
  const map = new Map();
  for (const id of playerIds) map.set(id, []);
  const sorted = [...matches]
    .filter((m) => m.chessResult && m.chessResult !== 'unplayed')
    .sort((a, b) => (a.roundNumber ?? 0) - (b.roundNumber ?? 0));
  for (const m of sorted) {
    const whiteId = m.whitePlayerId || m.player1Id;
    const isBye = m.chessResult === 'bye' || !m.player2Id || m.player2Id === 'bye';
    if (isBye) continue;
    const blackId = m.player2Id === whiteId ? m.player1Id : m.player2Id;
    if (map.has(whiteId)) map.get(whiteId).push('W');
    if (map.has(blackId)) map.get(blackId).push('B');
  }
  return map;
}

function scanConsecutiveSameColour(matches, regsById) {
  const byPlayer = new Map();
  const sorted = [...matches]
    .filter((m) => m.chessResult && m.chessResult !== 'unplayed' && m.chessResult !== 'bye')
    .filter((m) => m.player2Id && m.player2Id !== 'bye')
    .sort((a, b) => (a.roundNumber ?? 0) - (b.roundNumber ?? 0) || (a.boardNumber ?? 0) - (b.boardNumber ?? 0));

  for (const m of sorted) {
    const whiteId = m.whitePlayerId || m.player1Id;
    const blackId = m.player2Id === whiteId ? m.player1Id : m.player2Id;
    for (const [id, color] of [
      [whiteId, 'W'],
      [blackId, 'B'],
    ]) {
      if (!byPlayer.has(id)) byPlayer.set(id, []);
      byPlayer.get(id).push({ round: m.roundNumber, color, board: m.boardNumber });
    }
  }

  const streaks = [];
  for (const [id, hist] of byPlayer) {
    for (let i = 1; i < hist.length; i++) {
      if (hist[i].color === hist[i - 1].color) {
        streaks.push({
          player: nameOf(regsById, id),
          rounds: `${hist[i - 1].round}-${hist[i].round}`,
          colour: hist[i].color,
          boards: `${hist[i - 1].board}/${hist[i].board}`,
        });
      }
    }
  }
  return streaks;
}

async function main() {
  const tSnap = await db.doc(`tournaments/${tournamentId}`).get();
  if (!tSnap.exists) {
    console.error('Tournament not found:', tournamentId);
    process.exit(1);
  }
  const tournament = { id: tSnap.id, ...tSnap.data() };
  console.log('Tournament:', tournament.name || tournamentId);
  console.log('Ruleset:', tournament.chessRuleset, '| planned rounds:', tournament.chessRounds);

  const [secSnap, regSnap, roundSnap, matchSnap] = await Promise.all([
    db.collection(`tournaments/${tournamentId}/chessSections`).get(),
    db.collection(`tournaments/${tournamentId}/registrations`).get(),
    db.collection(`tournaments/${tournamentId}/chessRounds`).get(),
    db.collection(`tournaments/${tournamentId}/matches`).get(),
  ]);

  const sections = secSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const registrations = regSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const rounds = roundSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.roundNumber ?? 0) - (b.roundNumber ?? 0));
  const matches = matchSnap.docs.map((d) => matchToHistoryShape({ id: d.id, ...d.data() }));

  console.log(
    `Sections: ${sections.length}, registrations: ${registrations.length}, rounds: ${rounds.length}, matches: ${matches.length}`,
  );

  const regsById = new Map(registrations.map((r) => [r.id, r]));

  for (const section of sections.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))) {
    console.log('\n' + '='.repeat(72));
    console.log(`SECTION: ${section.name} (${section.id})`);

    const sectionRegs = registrations.filter(
      (r) =>
        r.chessSectionId === section.id ||
        r.selectedCategory === `chess-${section.slug}`,
    );
    const players = sectionRegs
      .filter((r) => (r.chessPlayerStatus ?? 'active') !== 'withdrawn')
      .map((r) => ({
        id: r.id,
        name: r.name,
        rating: r.ratingSnapshot ?? r.chessRating ?? 0,
        seed: r.seed,
        status: r.chessPlayerStatus ?? 'active',
      }));

    const sectionMatches = matches
      .filter((m) => m.sectionId === section.id)
      .sort((a, b) => (a.roundNumber ?? 0) - (b.roundNumber ?? 0) || (a.boardNumber ?? 0) - (b.boardNumber ?? 0));

    const sectionRounds = rounds.filter((r) => r.sectionId === section.id);
    console.log(`Players: ${players.length} | Rounds stored: ${sectionRounds.length}`);

    const streaks = scanConsecutiveSameColour(sectionMatches, regsById);
    console.log(`\nPublished consecutive same-colour streaks: ${streaks.length}`);
    for (const s of streaks) {
      console.log(`  - ${s.player}: ${s.colour} in R${s.rounds} (boards ${s.boards})`);
    }

    for (const round of sectionRounds) {
      const rn = round.roundNumber;
      const prior = sectionMatches.filter(
        (m) =>
          (m.roundNumber ?? 0) < rn &&
          m.chessResult &&
          m.chessResult !== 'unplayed',
      );
      const published = sectionMatches
        .filter((m) => m.roundNumber === rn)
        .sort((a, b) => (a.boardNumber ?? 0) - (b.boardNumber ?? 0));

      const engine = generateDutchPairings({
        players,
        previousMatches: prior,
        roundNumber: rn,
        sectionId: section.id,
      });

      console.log(`\n--- Round ${rn} (status=${round.status}) ---`);
      console.log(`Published boards: ${published.length} | Engine boards: ${engine.pairings.length}`);
      if (round.overrideReason) console.log(`Override reason: ${round.overrideReason}`);

      // Side-by-side table
      console.log('Published:');
      for (const m of published) {
        const w = nameOf(regsById, m.whitePlayerId || m.player1Id);
        const isBye = m.chessResult === 'bye' || m.player2Id === 'bye' || !m.player2Id;
        const b = isBye
          ? 'BYE'
          : nameOf(
              regsById,
              m.player2Id === (m.whitePlayerId || m.player1Id) ? m.player1Id : m.player2Id,
            );
        console.log(
          `  Bd ${String(m.boardNumber).padStart(2)}  ${w} vs ${b}  [${m.chessResult ?? 'pending'}]`,
        );
      }
      console.log('Engine (current code):');
      for (const p of engine.pairings) {
        console.log(
          `  Bd ${String(p.boardNumber).padStart(2)}  ${nameOf(regsById, p.whitePlayerId)} vs ${nameOf(regsById, p.blackPlayerId)}  ${p.notes ? `(${p.notes})` : ''}`,
        );
      }

      const colourIssues = colorDiffs(published, engine.pairings, regsById);
      const missing = missingPairs(published, engine.pairings, regsById);
      const extra = colourIssues.filter((i) => i.type === 'unexpected-or-different-pair');
      const swaps = colourIssues.filter((i) => i.type === 'colour-swap');

      // Opponent-set equality (ignore colours/boards)
      const pubOpp = new Set(
        published.map((m) => {
          const w = m.whitePlayerId || m.player1Id;
          const b =
            m.chessResult === 'bye' || !m.player2Id || m.player2Id === 'bye'
              ? null
              : m.player2Id === w
                ? m.player1Id
                : m.player2Id;
          return pairingKey(w, b);
        }),
      );
      const engOpp = new Set(engine.pairings.map((p) => pairingKey(p.whitePlayerId, p.blackPlayerId)));
      const sameOpponents =
        pubOpp.size === engOpp.size && [...pubOpp].every((k) => engOpp.has(k));

      console.log(`Same opponent pairs as engine? ${sameOpponents ? 'YES' : 'NO'}`);
      if (swaps.length) {
        console.log(`Colour swaps vs engine (${swaps.length}):`);
        for (const s of swaps) {
          console.log(
            `  Bd ${s.board}: published ${s.publishedWhite} (W) / ${s.publishedBlack} (B) → engine wants ${s.engineWhite} (W)`,
          );
        }
      }
      if (!sameOpponents) {
        console.log(`Engine pairs missing from published (${missing.length}):`);
        for (const m of missing) console.log(`  - ${m.engine}`);
        console.log(`Published pairs not in engine (${extra.length}):`);
        for (const e of extra) console.log(`  - ${e.published}`);
      }

      // For each published non-bye pair, show preference strengths entering the round
      const colorsBefore = buildColorMap(prior, players.map((p) => p.id));
      console.log('Colour preferences entering this round (for published pairs):');
      for (const m of published) {
        if (m.chessResult === 'bye' || !m.player2Id || m.player2Id === 'bye') continue;
        const wId = m.whitePlayerId || m.player1Id;
        const bId = m.player2Id === wId ? m.player1Id : m.player2Id;
        const wp = computeColorPreference(colorsBefore.get(wId) ?? []);
        const bp = computeColorPreference(colorsBefore.get(bId) ?? []);
        const decided = {
          // inline decide using exported API via regenerate pair note
        };
        console.log(
          `  ${nameOf(regsById, wId)} [${wp.strength}/${wp.preference ?? '-'} Δ${wp.imbalance} hist=${(colorsBefore.get(wId) ?? []).join('') || '∅'}]` +
            ` vs ${nameOf(regsById, bId)} [${bp.strength}/${bp.preference ?? '-'} Δ${bp.imbalance} hist=${(colorsBefore.get(bId) ?? []).join('') || '∅'}]`,
        );
        // Flag if published white loses to stronger preference for White
        if (
          bp.preference === 'W' &&
          wp.preference === 'W' &&
          ({ absolute: 3, strong: 2, mild: 1, none: 0 }[bp.strength] >
            { absolute: 3, strong: 2, mild: 1, none: 0 }[wp.strength])
        ) {
          console.log(
            `    !! DEFECT: Black had stronger White preference (${bp.strength}) than White (${wp.strength})`,
          );
        }
        if (
          wp.preference === 'B' &&
          bp.preference === 'B' &&
          ({ absolute: 3, strong: 2, mild: 1, none: 0 }[wp.strength] >
            { absolute: 3, strong: 2, mild: 1, none: 0 }[bp.strength])
        ) {
          console.log(
            `    !! DEFECT: White had stronger Black preference (${wp.strength}) than Black (${bp.strength})`,
          );
        }
        if (wp.preference === 'B' && bp.preference !== 'B' && bp.preference !== 'W') {
          // white preferred black but got white while black had no pref — soft
        }
        if (wp.strength === 'absolute' && wp.preference === 'B') {
          console.log(`    !! DEFECT: published White had absolute preference for Black`);
        }
        if (bp.strength === 'absolute' && bp.preference === 'W') {
          console.log(`    !! DEFECT: published Black had absolute preference for White`);
        }
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
