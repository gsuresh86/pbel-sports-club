import {
  addDoc,
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type {
  ChessFormat,
  ChessPairingDraft,
  ChessResult,
  ChessRound,
  ChessSection,
  Match,
  Registration,
  Tournament,
} from '@/types';
import { DEFAULT_CHESS_SECTIONS } from '@/lib/chess/index';
import {
  assignTournamentPairingNumbers,
  CHESS_RULESET_LABEL,
  generateDutchPairings,
  type ChessInitialColor,
  type DutchPlayerInput,
} from '@/lib/chess/dutch';
import { generateBergerRounds } from '@/lib/chess/berger';
import {
  buildTeamBoardPairings,
  shouldSwapTeamColors,
  computeTeamMatchPoints,
} from '@/lib/chess/team';
import {
  tournamentChessRoundsRef,
  tournamentChessSectionsRef,
  tournamentMatchRef,
  tournamentMatchesRef,
} from '@/lib/firestore-paths';
import { writeChessAudit } from '@/lib/chess/audit';
import { resolveChessWinnerName } from '@/lib/chess/results';
import { upsertPublicPlayer } from '@/lib/public-players';

export async function seedDefaultChessSections(
  tournamentId: string,
): Promise<ChessSection[]> {
  const existing = await getDocs(tournamentChessSectionsRef(tournamentId));
  if (!existing.empty) {
    return existing.docs.map((d) => ({ id: d.id, ...d.data() } as ChessSection));
  }
  const created: ChessSection[] = [];
  for (const s of DEFAULT_CHESS_SECTIONS) {
    const ref = await addDoc(tournamentChessSectionsRef(tournamentId), {
      tournamentId,
      name: s.name,
      slug: s.slug,
      eligibilityNote: s.name,
      status: 'active',
      sortOrder: s.sortOrder,
      createdAt: serverTimestamp(),
    });
    created.push({
      id: ref.id,
      tournamentId,
      name: s.name,
      slug: s.slug,
      eligibilityNote: s.name,
      status: 'active',
      sortOrder: s.sortOrder,
      createdAt: new Date(),
    });
  }
  return created;
}

function slugifySection(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'section';
}

export async function addChessSection(opts: {
  tournamentId: string;
  name: string;
  eligibilityNote?: string;
  actorId: string;
  actorName?: string;
}): Promise<ChessSection> {
  const name = opts.name.trim();
  if (!name) throw new Error('Section name is required');
  const existing = await getDocs(tournamentChessSectionsRef(opts.tournamentId));
  const maxOrder = existing.docs.reduce(
    (n, d) => Math.max(n, (d.data() as ChessSection).sortOrder ?? 0),
    0,
  );
  let slug = slugifySection(name);
  const used = new Set(existing.docs.map((d) => (d.data() as ChessSection).slug));
  if (used.has(slug)) slug = `${slug}-${maxOrder + 1}`;
  const ref = await addDoc(tournamentChessSectionsRef(opts.tournamentId), {
    tournamentId: opts.tournamentId,
    name,
    slug,
    eligibilityNote: opts.eligibilityNote?.trim() || name,
    status: 'active',
    sortOrder: maxOrder + 1,
    createdAt: serverTimestamp(),
  });
  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: 'section.add',
    entityType: 'chessSection',
    entityId: ref.id,
    after: { name, slug },
  });
  return {
    id: ref.id,
    tournamentId: opts.tournamentId,
    name,
    slug,
    eligibilityNote: opts.eligibilityNote?.trim() || name,
    status: 'active',
    sortOrder: maxOrder + 1,
    createdAt: new Date(),
  };
}

export async function removeChessSection(opts: {
  tournamentId: string;
  sectionId: string;
  actorId: string;
  actorName?: string;
}): Promise<void> {
  const regs = await getDocs(
    query(
      collection(db, 'tournaments', opts.tournamentId, 'registrations'),
      where('chessSectionId', '==', opts.sectionId),
    ),
  );
  if (!regs.empty) {
    throw new Error('Section is not empty — move or withdraw players first');
  }
  const rounds = await getDocs(
    query(
      tournamentChessRoundsRef(opts.tournamentId),
      where('sectionId', '==', opts.sectionId),
    ),
  );
  if (!rounds.empty) {
    throw new Error('Section already has rounds — cannot remove');
  }
  const { deleteDoc } = await import('firebase/firestore');
  await deleteDoc(doc(db, 'tournaments', opts.tournamentId, 'chessSections', opts.sectionId));
  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: 'section.remove',
    entityType: 'chessSection',
    entityId: opts.sectionId,
  });
}

export async function saveDraftPairings(opts: {
  tournamentId: string;
  roundId: string;
  pairings: ChessPairingDraft[];
  reason: string;
  actorId: string;
  actorName?: string;
}): Promise<void> {
  if (!opts.reason.trim()) throw new Error('Override reason is required');
  const roundRef = doc(db, 'tournaments', opts.tournamentId, 'chessRounds', opts.roundId);
  await updateDoc(roundRef, {
    enginePairings: opts.pairings,
    overrideReason: opts.reason.trim(),
    updatedAt: new Date(),
  });
  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: 'pairing.override-draft',
    entityType: 'chessRound',
    entityId: opts.roundId,
    reason: opts.reason,
    after: { pairings: opts.pairings.length },
  });
}

export async function lockChessStartingList(opts: {
  tournamentId: string;
  actorId: string;
  actorName?: string;
  registrations: Registration[];
  /** Article 5.1 initial-colour; default White if omitted */
  initialColor?: ChessInitialColor;
}): Promise<void> {
  const batch = writeBatch(db);
  const tournamentRef = doc(db, 'tournaments', opts.tournamentId);
  const initialColor: ChessInitialColor = opts.initialColor ?? 'W';
  batch.update(tournamentRef, {
    registrationLockedAt: new Date(),
    registrationOpen: false,
    chessInitialColor: initialColor,
    chessRuleset: CHESS_RULESET_LABEL,
    updatedAt: new Date(),
  });

  // Assign TPNs per section (Article 1.1)
  const approved = opts.registrations.filter((r) => r.registrationStatus === 'approved');
  const bySection = new Map<string, Registration[]>();
  for (const reg of approved) {
    const key = reg.chessSectionId || reg.selectedCategory || '_default';
    if (!bySection.has(key)) bySection.set(key, []);
    bySection.get(key)!.push(reg);
  }

  for (const regs of bySection.values()) {
    const numbered = assignTournamentPairingNumbers(
      regs.map((r) => ({
        id: r.id,
        name: r.name,
        rating: r.chessRating ?? 0,
      })),
    );
    for (const p of numbered) {
      const reg = regs.find((r) => r.id === p.id)!;
      const regRef = doc(db, 'tournaments', opts.tournamentId, 'registrations', reg.id);
      batch.update(regRef, {
        ratingSnapshot: reg.chessRating ?? null,
        chessPlayerStatus: reg.chessPlayerStatus ?? 'active',
        chessTpn: p.tpn,
      });
    }
  }

  await batch.commit();
  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: 'registration.lock',
    entityType: 'tournament',
    entityId: opts.tournamentId,
    after: { initialColor, sections: bySection.size },
  });
}

function toDutchPlayers(regs: Registration[]): DutchPlayerInput[] {
  return regs
    .filter((r) => r.registrationStatus === 'approved')
    .filter((r) => r.chessPlayerStatus !== 'withdrawn')
    .map((r) => ({
      id: r.id,
      name: r.name,
      rating: r.ratingSnapshot ?? r.chessRating ?? 0,
      tpn: r.chessTpn,
      status: r.chessPlayerStatus ?? 'active',
    }));
}

async function loadSectionMatches(
  tournamentId: string,
  sectionId: string,
): Promise<Match[]> {
  const snap = await getDocs(tournamentMatchesRef(tournamentId));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() } as Match))
    .filter((m) => m.sectionId === sectionId);
}

async function nextRoundNumber(tournamentId: string, sectionId: string): Promise<number> {
  const snap = await getDocs(
    query(tournamentChessRoundsRef(tournamentId), where('sectionId', '==', sectionId)),
  );
  let max = 0;
  snap.docs.forEach((d) => {
    const n = (d.data() as ChessRound).roundNumber ?? 0;
    if (n > max) max = n;
  });
  return max + 1;
}

export async function generateSwissRoundDraft(opts: {
  tournament: Tournament;
  section: ChessSection;
  registrations: Registration[];
  actorId: string;
  actorName?: string;
}): Promise<{ roundId: string; pairings: ChessPairingDraft[]; notes: string[] }> {
  if (!opts.tournament.registrationLockedAt) {
    throw new Error('Lock the starting list before generating round 1');
  }
  const sectionRegs = opts.registrations.filter(
    (r) => r.chessSectionId === opts.section.id || r.selectedCategory === `chess-${opts.section.slug}`,
  );
  const previous = await loadSectionMatches(opts.tournament.id, opts.section.id);
  const completedPrevious = previous.filter(
    (m) => m.chessResult && m.chessResult !== 'unplayed',
  );
  const roundNumber = await nextRoundNumber(opts.tournament.id, opts.section.id);
  const planned = opts.tournament.chessRounds ?? 5;
  if (roundNumber > planned) {
    throw new Error(`All ${planned} planned rounds have been generated`);
  }

  // Ensure prior published round is closed before generating next
  if (roundNumber > 1) {
    const openSnap = await getDocs(
      query(
        tournamentChessRoundsRef(opts.tournament.id),
        where('sectionId', '==', opts.section.id),
        where('roundNumber', '==', roundNumber - 1),
      ),
    );
    const prevRound = openSnap.docs[0]?.data() as ChessRound | undefined;
    if (prevRound && prevRound.status !== 'closed') {
      throw new Error(`Close round ${roundNumber - 1} before pairing round ${roundNumber}`);
    }
  }

  const result = generateDutchPairings({
    players: toDutchPlayers(sectionRegs),
    previousMatches: completedPrevious,
    roundNumber,
    sectionId: opts.section.id,
    totalRounds: planned,
    initialColor: opts.tournament.chessInitialColor ?? 'W',
  });

  const roundRef = await addDoc(tournamentChessRoundsRef(opts.tournament.id), {
    tournamentId: opts.tournament.id,
    sectionId: opts.section.id,
    roundNumber,
    status: 'draft',
    generatedAt: serverTimestamp(),
    engineNotes: result.notes.join('\n'),
    enginePairings: result.pairings,
    createdAt: serverTimestamp(),
  });

  await writeChessAudit({
    tournamentId: opts.tournament.id,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: 'pairing.generate',
    entityType: 'chessRound',
    entityId: roundRef.id,
    after: { roundNumber, pairings: result.pairings.length, ruleset: CHESS_RULESET_LABEL },
  });

  return { roundId: roundRef.id, pairings: result.pairings, notes: result.notes };
}

export async function approveAndPublishRound(opts: {
  tournamentId: string;
  roundId: string;
  section: ChessSection;
  registrations: Registration[];
  venue: string;
  actorId: string;
  actorName?: string;
  overrides?: ChessPairingDraft[];
  overrideReason?: string;
}): Promise<void> {
  const roundRef = doc(db, 'tournaments', opts.tournamentId, 'chessRounds', opts.roundId);
  const { getDoc } = await import('firebase/firestore');
  const snap = await getDoc(roundRef);
  if (!snap.exists()) throw new Error('Round not found');
  const round = { id: snap.id, ...snap.data() } as ChessRound;
  if (round.status === 'published' || round.status === 'closed') {
    throw new Error('Round is already published');
  }

  const pairings = opts.overrides ?? round.enginePairings ?? [];
  if (opts.overrides && !opts.overrideReason?.trim()) {
    throw new Error('Override reason is required');
  }

  const byId = new Map(opts.registrations.map((r) => [r.id, r]));
  const batch = writeBatch(db);
  let matchNumber = 1;
  for (const p of pairings) {
    const white = byId.get(p.whitePlayerId);
    const black = p.blackPlayerId ? byId.get(p.blackPlayerId) : null;
    const matchRef = doc(tournamentMatchesRef(opts.tournamentId));
    const isBye = p.isBye || !p.blackPlayerId;
    batch.set(matchRef, {
      tournamentId: opts.tournamentId,
      sectionId: opts.section.id,
      category: `chess-${opts.section.slug}`,
      round: `${opts.section.name} R${round.roundNumber}`,
      roundNumber: round.roundNumber,
      boardNumber: p.boardNumber,
      matchNumber: matchNumber++,
      player1Id: p.whitePlayerId,
      player1Name: white?.name ?? 'White',
      player2Id: isBye ? 'bye' : p.blackPlayerId!,
      player2Name: isBye ? 'Bye' : black?.name ?? 'Black',
      whitePlayerId: p.whitePlayerId,
      chessRoundId: opts.roundId,
      chessResult: isBye ? 'bye' : null,
      status: isBye ? 'completed' : 'scheduled',
      winner: isBye ? white?.name ?? null : null,
      player1Score: isBye ? 1 : null,
      player2Score: isBye ? 0 : null,
      sets: [],
      scheduledTime: new Date(),
      venue: opts.venue,
      court: `Board ${p.boardNumber}`,
      overrideReason: opts.overrideReason ?? p.notes ?? null,
      updatedAt: new Date(),
      createdBy: opts.actorId,
    });
  }

  batch.update(roundRef, {
    status: 'published',
    approvedAt: new Date(),
    approvedBy: opts.actorId,
    publishedAt: new Date(),
    publishedBy: opts.actorId,
    ...(opts.overrides
      ? { enginePairings: opts.overrides, overrideReason: opts.overrideReason }
      : {}),
    updatedAt: new Date(),
  });

  await batch.commit();

  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: opts.overrides ? 'pairing.override-publish' : 'pairing.publish',
    entityType: 'chessRound',
    entityId: opts.roundId,
    reason: opts.overrideReason,
    after: { pairings: pairings.length },
  });
}

export async function closeChessRound(opts: {
  tournamentId: string;
  roundId: string;
  actorId: string;
  actorName?: string;
  force?: boolean;
}): Promise<void> {
  const { getDoc } = await import('firebase/firestore');
  const roundRef = doc(db, 'tournaments', opts.tournamentId, 'chessRounds', opts.roundId);
  const snap = await getDoc(roundRef);
  if (!snap.exists()) throw new Error('Round not found');
  const round = { id: snap.id, ...snap.data() } as ChessRound;

  const matches = (await loadSectionMatches(opts.tournamentId, round.sectionId)).filter(
    (m) => m.chessRoundId === opts.roundId || m.roundNumber === round.roundNumber,
  );
  const incomplete = matches.filter(
    (m) => !m.chessResult || m.chessResult === 'unplayed' || m.status !== 'completed',
  );
  if (incomplete.length > 0 && !opts.force) {
    throw new Error(
      `${incomplete.length} result(s) still open. Confirm them or force-close as chief arbiter.`,
    );
  }

  await updateDoc(roundRef, {
    status: 'closed',
    closedAt: new Date(),
    closedBy: opts.actorId,
    updatedAt: new Date(),
  });

  // Standing snapshot for reopen/compare
  try {
    const { computeChessStandings } = await import('@/lib/chess/standings');
    const regsSnap = await getDocs(
      collection(db, 'tournaments', opts.tournamentId, 'registrations'),
    );
    const regs = regsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as Registration))
      .filter((r) => r.chessSectionId === round.sectionId);
    const rows = computeChessStandings({
      players: regs
        .filter((r) => r.registrationStatus === 'approved')
        .map((r) => ({
          id: r.id,
          name: r.name,
          rating: r.ratingSnapshot ?? r.chessRating,
          status: r.chessPlayerStatus,
        })),
      matches: await loadSectionMatches(opts.tournamentId, round.sectionId),
    });
    await addDoc(collection(db, 'tournaments', opts.tournamentId, 'chessStandingSnapshots'), {
      tournamentId: opts.tournamentId,
      sectionId: round.sectionId,
      roundId: opts.roundId,
      roundNumber: round.roundNumber,
      rows,
      createdAt: serverTimestamp(),
      createdBy: opts.actorId,
    });
  } catch (e) {
    console.warn('Failed to write standing snapshot', e);
  }

  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: opts.force ? 'round.force-close' : 'round.close',
    entityType: 'chessRound',
    entityId: opts.roundId,
  });
}

export async function reopenChessRound(opts: {
  tournamentId: string;
  roundId: string;
  actorId: string;
  actorName?: string;
  reason: string;
}): Promise<void> {
  if (!opts.reason.trim()) throw new Error('Reason required to reopen a round');
  const roundRef = doc(db, 'tournaments', opts.tournamentId, 'chessRounds', opts.roundId);
  await updateDoc(roundRef, {
    status: 'published',
    closedAt: null,
    closedBy: null,
    updatedAt: new Date(),
  });
  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: 'round.reopen',
    entityType: 'chessRound',
    entityId: opts.roundId,
    reason: opts.reason,
  });
}

/**
 * Delete the latest round for a section, including all board matches
 * (even if results were entered). Earlier rounds are left intact so
 * round numbers stay sequential for the next pairing.
 */
export async function deleteChessRound(opts: {
  tournamentId: string;
  roundId: string;
  actorId: string;
  actorName?: string;
  reason: string;
}): Promise<{ deletedMatches: number; roundNumber: number }> {
  if (!opts.reason.trim()) throw new Error('Reason required to delete a round');

  const { getDoc, deleteDoc } = await import('firebase/firestore');
  const roundRef = doc(db, 'tournaments', opts.tournamentId, 'chessRounds', opts.roundId);
  const snap = await getDoc(roundRef);
  if (!snap.exists()) throw new Error('Round not found');
  const round = { id: snap.id, ...snap.data() } as ChessRound;

  // Only the latest round in the section may be deleted
  const sectionRoundsSnap = await getDocs(
    query(
      tournamentChessRoundsRef(opts.tournamentId),
      where('sectionId', '==', round.sectionId),
    ),
  );
  let maxRound = 0;
  sectionRoundsSnap.docs.forEach((d) => {
    const n = (d.data() as ChessRound).roundNumber ?? 0;
    if (n > maxRound) maxRound = n;
  });
  if ((round.roundNumber ?? 0) !== maxRound) {
    throw new Error(
      `Only the latest round (R${maxRound}) can be deleted. Delete newer rounds first.`,
    );
  }

  const matches = (await loadSectionMatches(opts.tournamentId, round.sectionId)).filter(
    (m) => m.chessRoundId === opts.roundId || m.roundNumber === round.roundNumber,
  );

  // Delete matches in batches of 400 (Firestore limit 500)
  for (let i = 0; i < matches.length; i += 400) {
    const chunk = matches.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const m of chunk) {
      batch.delete(tournamentMatchRef(opts.tournamentId, m.id));
    }
    await batch.commit();
  }

  // Delete standing snapshots for this round
  const snaps = await getDocs(
    query(
      collection(db, 'tournaments', opts.tournamentId, 'chessStandingSnapshots'),
      where('roundId', '==', opts.roundId),
    ),
  );
  for (let i = 0; i < snaps.docs.length; i += 400) {
    const chunk = snaps.docs.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const d of chunk) batch.delete(d.ref);
    await batch.commit();
  }

  await deleteDoc(roundRef);

  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: 'round.delete',
    entityType: 'chessRound',
    entityId: opts.roundId,
    reason: opts.reason,
    before: {
      roundNumber: round.roundNumber,
      status: round.status,
      matchesDeleted: matches.length,
    },
  });

  return { deletedMatches: matches.length, roundNumber: round.roundNumber };
}

export async function saveChessResult(opts: {
  tournamentId: string;
  matchId: string;
  result: ChessResult;
  actorId: string;
  actorName?: string;
  tiebreakWinnerId?: string | null;
}): Promise<void> {
  const { getDoc } = await import('firebase/firestore');
  const matchRef = tournamentMatchRef(opts.tournamentId, opts.matchId);
  const snap = await getDoc(matchRef);
  if (!snap.exists()) throw new Error('Match not found');
  const match = { id: snap.id, ...snap.data() } as Match;
  const previous = match.chessResult ?? null;

  const whiteId = match.whitePlayerId || match.player1Id;
  const blackId = match.player2Id === 'bye' ? null : match.player2Id;
  const winnerName = resolveChessWinnerName({
    result: opts.result,
    whiteName: match.player1Id === whiteId ? match.player1Name : match.player2Name,
    blackName: blackId
      ? match.player1Id === blackId
        ? match.player1Name
        : match.player2Name
      : null,
    whiteId,
    blackId,
    tiebreakWinnerId: opts.tiebreakWinnerId,
  });

  const whiteName =
    match.player1Id === whiteId ? match.player1Name : match.player2Name;

  await updateDoc(matchRef, {
    chessResult: opts.result,
    previousResult: previous,
    resultEnteredBy: match.resultEnteredBy ?? opts.actorId,
    resultUpdatedBy: opts.actorId,
    resultUpdatedAt: new Date(),
    status: opts.result === 'unplayed' ? 'scheduled' : 'completed',
    winner: winnerName,
    player1Score:
      opts.result === 'white-win' || opts.result === 'forfeit-black' || opts.result === 'bye'
        ? 1
        : opts.result === 'draw'
          ? 0.5
          : 0,
    player2Score:
      opts.result === 'black-win' || opts.result === 'forfeit-white'
        ? 1
        : opts.result === 'draw'
          ? 0.5
          : 0,
    tiebreakWinnerId: opts.tiebreakWinnerId ?? null,
    actualEndTime: new Date(),
    updatedAt: new Date(),
  });

  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: previous ? 'result.correct' : 'result.enter',
    entityType: 'match',
    entityId: opts.matchId,
    before: { chessResult: previous },
    after: { chessResult: opts.result, winner: winnerName },
  });

  void whiteName;
}

export async function generateBergerForSection(opts: {
  tournament: Tournament;
  section: ChessSection;
  registrations: Registration[];
  actorId: string;
  actorName?: string;
}): Promise<number> {
  if (!opts.tournament.registrationLockedAt) {
    throw new Error('Lock the starting list before generating Berger rounds');
  }
  const sectionRegs = opts.registrations
    .filter((r) => r.registrationStatus === 'approved')
    .filter((r) => r.chessPlayerStatus !== 'withdrawn')
    .filter(
      (r) =>
        r.chessSectionId === opts.section.id ||
        r.selectedCategory === `chess-${opts.section.slug}`,
    );
  const rounds = generateBergerRounds(
    sectionRegs.map((r) => ({
      id: r.id,
      name: r.name,
      rating: r.ratingSnapshot ?? r.chessRating ?? 0,
    })),
  );

  let created = 0;
  for (const round of rounds) {
    const roundRef = await addDoc(tournamentChessRoundsRef(opts.tournament.id), {
      tournamentId: opts.tournament.id,
      sectionId: opts.section.id,
      roundNumber: round.roundNumber,
      status: 'draft',
      generatedAt: serverTimestamp(),
      engineNotes: 'Berger round-robin',
      enginePairings: round.pairings,
      createdAt: serverTimestamp(),
    });
    created++;
    void roundRef;
  }

  await writeChessAudit({
    tournamentId: opts.tournament.id,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: 'pairing.berger-generate',
    entityType: 'chessSection',
    entityId: opts.section.id,
    after: { rounds: created },
  });

  return created;
}

export async function createTeamBoardMatches(opts: {
  tournament: Tournament;
  parentMatchId: string;
  teamAId: string;
  teamBId: string;
  teamAPlayers: { id: string; name: string }[];
  teamBPlayers: { id: string; name: string }[];
  actorId: string;
}): Promise<number> {
  const previousTies = (await getDocs(tournamentMatchesRef(opts.tournament.id))).docs
    .map((d) => ({ id: d.id, ...d.data() } as Match))
    .filter((m) => m.matchKind === 'team-tie' && m.status === 'completed');
  const swap = shouldSwapTeamColors(previousTies, opts.teamAId, opts.teamBId);
  const boards = buildTeamBoardPairings({
    teamAPlayers: opts.teamAPlayers,
    teamBPlayers: opts.teamBPlayers,
    boards: opts.tournament.chessBoards ?? 4,
    swapColors: swap,
  });

  const parentRef = tournamentMatchRef(opts.tournament.id, opts.parentMatchId);
  const batch = writeBatch(db);
  for (const b of boards) {
    const ref = doc(tournamentMatchesRef(opts.tournament.id));
    batch.set(ref, {
      tournamentId: opts.tournament.id,
      matchKind: 'rubber',
      rubberType: 'single',
      rubberNumber: b.boardNumber,
      parentMatchId: opts.parentMatchId,
      boardNumber: b.boardNumber,
      round: 'Team boards',
      matchNumber: b.boardNumber,
      player1Id: b.whitePlayerId,
      player1Name: b.whitePlayerName,
      player2Id: b.blackPlayerId,
      player2Name: b.blackPlayerName,
      whitePlayerId: b.whitePlayerId,
      team1Id: opts.teamAId,
      team2Id: opts.teamBId,
      sets: [],
      status: 'scheduled',
      scheduledTime: new Date(),
      venue: opts.tournament.venue,
      court: `Board ${b.boardNumber}`,
      updatedAt: new Date(),
      createdBy: opts.actorId,
    });
  }
  batch.update(parentRef, {
    rubbersGenerated: true,
    matchKind: 'team-tie',
    updatedAt: new Date(),
  });
  await batch.commit();
  return boards.length;
}

export async function finalizeTeamTieFromBoards(opts: {
  tournamentId: string;
  parentMatchId: string;
  teamAPlayerIds: string[];
}): Promise<void> {
  const snap = await getDocs(
    query(
      tournamentMatchesRef(opts.tournamentId),
      where('parentMatchId', '==', opts.parentMatchId),
    ),
  );
  const boards = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Match));
  if (boards.some((b) => !b.chessResult || b.chessResult === 'unplayed')) {
    throw new Error('All board results must be entered first');
  }
  const pts = computeTeamMatchPoints(boards, new Set(opts.teamAPlayerIds));
  const parentRef = tournamentMatchRef(opts.tournamentId, opts.parentMatchId);
  const { getDoc } = await import('firebase/firestore');
  const parentSnap = await getDoc(parentRef);
  const parent = parentSnap.data() as Match;
  const winner =
    pts.teamAMatchPoints > pts.teamBMatchPoints
      ? parent.player1Name
      : pts.teamBMatchPoints > pts.teamAMatchPoints
        ? parent.player2Name
        : undefined;

  await updateDoc(parentRef, {
    status: 'completed',
    player1Score: pts.teamAMatchPoints,
    player2Score: pts.teamBMatchPoints,
    sets: [
      {
        setNumber: 1,
        player1Score: pts.teamABoardPoints,
        player2Score: pts.teamBBoardPoints,
      },
    ],
    winner: winner ?? null,
    chessResult: winner ? undefined : 'draw',
    updatedAt: new Date(),
    actualEndTime: new Date(),
  });
}

export function chessFormatOf(tournament: Tournament): ChessFormat {
  return tournament.chessFormat ?? 'swiss';
}

/** Empty/missing assignment = all sections. */
export function canAccessChessSection(
  assigned: Record<string, string[]> | undefined,
  tournamentId: string,
  sectionId: string,
): boolean {
  const list = assigned?.[tournamentId];
  if (!list || list.length === 0) return true;
  return list.includes(sectionId);
}

export async function generateSwissForAllSections(opts: {
  tournament: Tournament;
  sections: ChessSection[];
  registrations: Registration[];
  actorId: string;
  actorName?: string;
}): Promise<{ sectionId: string; roundId: string; boards: number }[]> {
  const out: { sectionId: string; roundId: string; boards: number }[] = [];
  for (const section of opts.sections.filter((s) => s.status === 'active')) {
    const draft = await generateSwissRoundDraft({
      tournament: opts.tournament,
      section,
      registrations: opts.registrations,
      actorId: opts.actorId,
      actorName: opts.actorName,
    });
    out.push({ sectionId: section.id, roundId: draft.roundId, boards: draft.pairings.length });
  }
  return out;
}

export async function linkPlayerToUser(opts: {
  tournamentId: string;
  registrationId: string;
  linkedUserId: string | null;
  actorId: string;
  actorName?: string;
}): Promise<void> {
  const regRef = doc(db, 'tournaments', opts.tournamentId, 'registrations', opts.registrationId);
  await updateDoc(regRef, {
    linkedUserId: opts.linkedUserId,
    updatedAt: new Date(),
  });
  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: opts.linkedUserId ? 'player.link' : 'player.unlink',
    entityType: 'registration',
    entityId: opts.registrationId,
    after: { linkedUserId: opts.linkedUserId },
  });
}

export async function updateChessPlayer(opts: {
  tournamentId: string;
  registrationId: string;
  patch: Partial<Registration>;
  actorId: string;
  actorName?: string;
  reason?: string;
}): Promise<void> {
  const regRef = doc(db, 'tournaments', opts.tournamentId, 'registrations', opts.registrationId);
  const { getDoc } = await import('firebase/firestore');
  const snap = await getDoc(regRef);
  if (!snap.exists()) throw new Error('Player not found');
  const before = snap.data() as Registration;
  const allowed: Record<string, unknown> = {};
  const keys: (keyof Registration)[] = [
    'name',
    'dateOfBirth',
    'gender',
    'phone',
    'email',
    'tower',
    'flatNumber',
    'chessRating',
    'schoolOrClub',
    'fideId',
    'chessSectionId',
    'selectedCategory',
    'chessPlayerStatus',
    'profilePhotoUrl',
  ];
  for (const k of keys) {
    if (opts.patch[k] !== undefined) allowed[k] = opts.patch[k];
  }
  if (Object.keys(allowed).length === 0) throw new Error('Nothing to update');
  const { deleteField } = await import('firebase/firestore');
  const firestoreUpdate: Record<string, unknown> = { updatedAt: new Date() };
  for (const [k, v] of Object.entries(allowed)) {
    firestoreUpdate[k] = v === null || v === '' ? deleteField() : v;
  }
  await updateDoc(regRef, firestoreUpdate);
  const merged = { ...before, ...allowed, id: opts.registrationId } as Registration;
  const clearingPhoto =
    Object.prototype.hasOwnProperty.call(allowed, 'profilePhotoUrl') &&
    (allowed.profilePhotoUrl === null || allowed.profilePhotoUrl === '');
  if (clearingPhoto) {
    merged.profilePhotoUrl = undefined;
  }
  await upsertPublicPlayer(db, opts.tournamentId, opts.registrationId, merged);
  if (clearingPhoto) {
    try {
      await updateDoc(doc(db, 'tournaments', opts.tournamentId, 'publicPlayers', opts.registrationId), {
        profilePhotoUrl: deleteField(),
        updatedAt: new Date(),
      });
    } catch {
      // Public projection may not exist yet; registration clear already applied.
    }
  }
  await writeChessAudit({
    tournamentId: opts.tournamentId,
    actorId: opts.actorId,
    actorName: opts.actorName,
    action: 'player.edit',
    entityType: 'registration',
    entityId: opts.registrationId,
    before: {
      name: before.name,
      chessSectionId: before.chessSectionId,
      chessRating: before.chessRating,
    },
    after: allowed,
    reason: opts.reason,
  });
}

export async function ensureChessPlayerPublicProjection(
  tournamentId: string,
  registration: Registration,
): Promise<void> {
  if (registration.registrationStatus !== 'approved') return;
  await upsertPublicPlayer(db, tournamentId, registration.id, registration);
}

/** Export helpers */
export function chessPlayersToCsv(rows: Registration[]): string {
  const header = [
    'name',
    'dateOfBirth',
    'section',
    'rating',
    'gender',
    'phone',
    'email',
    'tower',
    'flatNumber',
    'schoolOrClub',
    'fideId',
    'status',
  ];
  const lines = [header.join(',')];
  for (const r of rows) {
    const cols = [
      r.name,
      r.dateOfBirth ?? '',
      r.chessSectionId ?? r.selectedCategory,
      r.chessRating?.toString() ?? '',
      r.gender,
      r.phone,
      r.email,
      r.tower ?? '',
      r.flatNumber ?? '',
      r.schoolOrClub ?? '',
      r.fideId ?? '',
      r.chessPlayerStatus ?? 'active',
    ].map((c) => `"${String(c).replace(/"/g, '""')}"`);
    lines.push(cols.join(','));
  }
  return lines.join('\n');
}

export function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportChessEventJson(tournamentId: string): Promise<Record<string, unknown>> {
  const tournamentSnap = await getDocs(collection(db, 'tournaments'));
  void tournamentSnap;
  const { getDoc } = await import('firebase/firestore');
  const t = await getDoc(doc(db, 'tournaments', tournamentId));
  const sections = await getDocs(tournamentChessSectionsRef(tournamentId));
  const rounds = await getDocs(tournamentChessRoundsRef(tournamentId));
  const matches = await getDocs(tournamentMatchesRef(tournamentId));
  const regs = await getDocs(collection(db, 'tournaments', tournamentId, 'registrations'));
  return {
    exportedAt: new Date().toISOString(),
    tournament: t.data(),
    sections: sections.docs.map((d) => ({ id: d.id, ...d.data() })),
    rounds: rounds.docs.map((d) => ({ id: d.id, ...d.data() })),
    matches: matches.docs.map((d) => ({ id: d.id, ...d.data() })),
    registrations: regs.docs.map((d) => {
      const data = d.data();
      // Strip nothing for organizer backup; UI download is admin-only
      return { id: d.id, ...data };
    }),
  };
}
