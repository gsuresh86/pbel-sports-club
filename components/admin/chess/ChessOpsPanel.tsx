'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  ChessPairingDraft,
  ChessRound,
  ChessSection,
  Match,
  Registration,
  Tournament,
} from '@/types';
import {
  addChessSection,
  approveAndPublishRound,
  canAccessChessSection,
  chessFormatOf,
  chessPlayersToCsv,
  closeChessRound,
  createTeamBoardMatches,
  downloadTextFile,
  exportChessEventJson,
  finalizeTeamTieFromBoards,
  generateBergerForSection,
  generateSwissForAllSections,
  generateSwissRoundDraft,
  lockChessStartingList,
  removeChessSection,
  reopenChessRound,
  saveDraftPairings,
  seedDefaultChessSections,
} from '@/lib/chess/operations';
import { computeChessStandings, formatPoints } from '@/lib/chess/standings';
import { formatChessResult } from '@/lib/chess/results';
import { hasPermission } from '@/lib/permissions';
import {
  tournamentAuditLogRef,
  tournamentChessRoundsRef,
  tournamentChessSectionsRef,
} from '@/lib/firestore-paths';
import { cn } from '@/lib/utils';
import { useTournamentTeams } from '@/hooks/use-tournament-queries';

type AuditRow = {
  id: string;
  action?: string;
  actorName?: string | null;
  entityType?: string;
  entityId?: string;
  reason?: string | null;
  createdAt?: { toDate?: () => Date } | Date | null;
};

interface ChessOpsPanelProps {
  tournament: Tournament;
  registrations: Registration[];
  matches: Match[];
}

export function ChessOpsPanel({ tournament, registrations, matches }: ChessOpsPanelProps) {
  const { user } = useAuth();
  const [sections, setSections] = useState<ChessSection[]>([]);
  const [rounds, setRounds] = useState<ChessRound[]>([]);
  const [sectionId, setSectionId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [newSectionName, setNewSectionName] = useState('');
  const [draftPairings, setDraftPairings] = useState<ChessPairingDraft[] | null>(null);
  const [teamParentId, setTeamParentId] = useState('');
  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [showAudit, setShowAudit] = useState(false);

  const { data: teams = [] } = useTournamentTeams(tournament.id);

  const canPair = !!user && hasPermission(user, 'tournament.chess.pair', tournament.id);
  const canApprove = !!user && hasPermission(user, 'tournament.chess.approve', tournament.id);
  const canRoundControl =
    !!user && hasPermission(user, 'tournament.chess.round-control', tournament.id);
  const isAdmin =
    !!user &&
    (user.role === 'admin' ||
      user.role === 'super-admin' ||
      hasPermission(user, 'tournament.overview', tournament.id));

  const visibleSections = useMemo(
    () =>
      sections.filter((s) =>
        canAccessChessSection(user?.assignedChessSections, tournament.id, s.id),
      ),
    [sections, user?.assignedChessSections, tournament.id],
  );

  useEffect(() => {
    const unsub = onSnapshot(
      query(tournamentChessSectionsRef(tournament.id), orderBy('sortOrder', 'asc')),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as ChessSection));
        setSections(list);
      },
    );
    return () => unsub();
  }, [tournament.id]);

  useEffect(() => {
    if (!sectionId && visibleSections[0]) setSectionId(visibleSections[0].id);
    else if (sectionId && visibleSections.length && !visibleSections.some((s) => s.id === sectionId)) {
      setSectionId(visibleSections[0]?.id || '');
    }
  }, [visibleSections, sectionId]);

  useEffect(() => {
    const unsub = onSnapshot(tournamentChessRoundsRef(tournament.id), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as ChessRound));
      list.sort((a, b) => a.roundNumber - b.roundNumber);
      setRounds(list);
    });
    return () => unsub();
  }, [tournament.id]);

  useEffect(() => {
    if (!showAudit) return;
    const unsub = onSnapshot(
      query(tournamentAuditLogRef(tournament.id), orderBy('createdAt', 'desc'), limit(40)),
      (snap) => {
        setAuditRows(snap.docs.map((d) => ({ id: d.id, ...d.data() } as AuditRow)));
      },
    );
    return () => unsub();
  }, [tournament.id, showAudit]);

  const section = visibleSections.find((s) => s.id === sectionId);
  const sectionRounds = rounds.filter((r) => r.sectionId === sectionId);
  const latestRound = sectionRounds[sectionRounds.length - 1];
  const sectionMatches = useMemo(
    () => matches.filter((m) => m.sectionId === sectionId),
    [matches, sectionId],
  );
  const sectionRegs = useMemo(
    () =>
      registrations.filter(
        (r) =>
          r.chessSectionId === sectionId ||
          (section && r.selectedCategory === `chess-${section.slug}`),
      ),
    [registrations, sectionId, section],
  );

  useEffect(() => {
    if (latestRound?.status === 'draft' && latestRound.enginePairings) {
      setDraftPairings(latestRound.enginePairings.map((p) => ({ ...p })));
    } else {
      setDraftPairings(null);
      setOverrideReason('');
    }
  }, [latestRound?.id, latestRound?.status, latestRound?.enginePairings]);

  const standings = useMemo(
    () =>
      computeChessStandings({
        players: sectionRegs
          .filter((r) => r.registrationStatus === 'approved')
          .map((r) => ({
            id: r.id,
            name: r.name,
            rating: r.ratingSnapshot ?? r.chessRating,
            status: r.chessPlayerStatus,
          })),
        matches: sectionMatches,
        tiebreaks: tournament.chessTiebreaks,
        provisional: latestRound?.status !== 'closed',
      }),
    [sectionRegs, sectionMatches, tournament.chessTiebreaks, latestRound?.status],
  );

  const teamTies = useMemo(
    () =>
      matches.filter(
        (m) =>
          m.matchKind === 'team-tie' ||
          (!!m.team1Id && !!m.team2Id && !m.parentMatchId),
      ),
    [matches],
  );

  const run = useCallback(async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
      setMessage(ok);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Operation failed');
    } finally {
      setBusy(false);
    }
  }, []);

  const locked = !!tournament.registrationLockedAt;
  const format = chessFormatOf(tournament);

  const swapColors = (idx: number) => {
    if (!draftPairings) return;
    const next = draftPairings.map((p) => ({ ...p }));
    const row = next[idx];
    if (!row.blackPlayerId || row.isBye) return;
    next[idx] = {
      ...row,
      whitePlayerId: row.blackPlayerId,
      blackPlayerId: row.whitePlayerId,
      notes: `${row.notes || ''} · colour swap`.trim(),
    };
    setDraftPairings(next);
  };

  const makeBye = (idx: number) => {
    if (!draftPairings) return;
    const next = draftPairings.map((p) => ({ ...p }));
    const row = next[idx];
    next[idx] = {
      ...row,
      blackPlayerId: null,
      isBye: true,
      notes: 'Forced bye',
    };
    setDraftPairings(next);
  };

  const swapBoards = (idx: number) => {
    if (!draftPairings || idx >= draftPairings.length - 1) return;
    const next = draftPairings.map((p) => ({ ...p }));
    const a = next[idx];
    const b = next[idx + 1];
    next[idx] = { ...b, boardNumber: a.boardNumber };
    next[idx + 1] = { ...a, boardNumber: b.boardNumber };
    setDraftPairings(next);
  };

  const changeSide = (idx: number, side: 'white' | 'black', playerId: string) => {
    if (!draftPairings) return;
    const next = draftPairings.map((p) => ({ ...p }));
    const row = { ...next[idx] };
    if (side === 'white') row.whitePlayerId = playerId;
    else {
      row.blackPlayerId = playerId || null;
      row.isBye = !playerId;
    }
    row.notes = `${row.notes || ''} · manual`.trim();
    next[idx] = row;
    setDraftPairings(next);
  };

  return (
    <div className="space-y-6 rounded-xl border bg-card p-4 md:p-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Chess operations</h2>
          <p className="text-sm text-muted-foreground">
            {format} · {tournament.chessTimeControl || 'time control TBD'} ·{' '}
            {tournament.chessRuleset || 'FIDE-Dutch-C.04.3-2024'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !isAdmin}
            onClick={() => {
              downloadTextFile(
                `chess-players-${tournament.id}.csv`,
                chessPlayersToCsv(registrations),
                'text/csv;charset=utf-8',
              );
            }}
          >
            Export players CSV
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !isAdmin}
            onClick={() =>
              run(async () => {
                const data = await exportChessEventJson(tournament.id);
                downloadTextFile(
                  `chess-backup-${tournament.id}.json`,
                  JSON.stringify(data, null, 2),
                  'application/json',
                );
              }, 'JSON backup downloaded')
            }
          >
            JSON backup
          </Button>
        </div>
      </div>

      {/* Sections management */}
      <div className="rounded-lg border p-3 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end gap-2">
          <div className="space-y-1 flex-1">
            <Label>Sections</Label>
            <Select value={sectionId} onValueChange={setSectionId}>
              <SelectTrigger>
                <SelectValue placeholder="Select section" />
              </SelectTrigger>
              <SelectContent>
                {visibleSections.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            type="button"
            disabled={busy || locked || !(canPair || isAdmin)}
            onClick={() =>
              run(async () => {
                if (!user) throw new Error('Sign in required');
                await lockChessStartingList({
                  tournamentId: tournament.id,
                  actorId: user.id,
                  actorName: user.name,
                  registrations,
                });
              }, 'Starting list locked')
            }
          >
            {locked ? 'Starting list locked' : 'Lock starting list'}
          </Button>
        </div>
        {(isAdmin || canPair) && (
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              placeholder="New section name"
              value={newSectionName}
              onChange={(e) => setNewSectionName(e.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              disabled={busy || !newSectionName.trim()}
              onClick={() =>
                run(async () => {
                  if (!user) throw new Error('Sign in required');
                  const created = await addChessSection({
                    tournamentId: tournament.id,
                    name: newSectionName,
                    actorId: user.id,
                    actorName: user.name,
                  });
                  setNewSectionName('');
                  setSectionId(created.id);
                }, 'Section added')
              }
            >
              Add section
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !section}
              onClick={() =>
                run(async () => {
                  if (!user || !section) throw new Error('Missing section');
                  await removeChessSection({
                    tournamentId: tournament.id,
                    sectionId: section.id,
                    actorId: user.id,
                    actorName: user.name,
                  });
                  setSectionId('');
                }, 'Section removed')
              }
            >
              Remove empty section
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await seedDefaultChessSections(tournament.id);
                }, 'Default sections ensured')
              }
            >
              Ensure defaults
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {format === 'swiss' && (
          <>
            <Button
              type="button"
              disabled={busy || !section || !(canPair || isAdmin)}
              onClick={() =>
                run(async () => {
                  if (!user || !section) throw new Error('Missing context');
                  const draft = await generateSwissRoundDraft({
                    tournament,
                    section,
                    registrations,
                    actorId: user.id,
                    actorName: user.name,
                  });
                  setMessage(
                    `Draft round created (${draft.pairings.length} boards). Review and approve.`,
                  );
                }, 'Swiss round drafted')
              }
            >
              Pair next Swiss round
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy || !(canPair || isAdmin)}
              onClick={() =>
                run(async () => {
                  if (!user) throw new Error('Sign in required');
                  const results = await generateSwissForAllSections({
                    tournament,
                    sections: visibleSections,
                    registrations,
                    actorId: user.id,
                    actorName: user.name,
                  });
                  setMessage(
                    `Drafted ${results.length} section(s): ${results.map((r) => `${r.boards} boards`).join(', ')}`,
                  );
                }, 'All sections paired')
              }
            >
              Pair all sections
            </Button>
          </>
        )}
        {format === 'round-robin' && (
          <Button
            type="button"
            disabled={busy || !section || !(canPair || isAdmin)}
            onClick={() =>
              run(async () => {
                if (!user || !section) throw new Error('Missing context');
                const n = await generateBergerForSection({
                  tournament,
                  section,
                  registrations,
                  actorId: user.id,
                  actorName: user.name,
                });
                setMessage(`${n} Berger rounds drafted. Approve each to publish.`);
              }, 'Berger rounds drafted')
            }
          >
            Generate Berger rounds
          </Button>
        )}
        {latestRound && latestRound.status === 'draft' && (
          <Button
            type="button"
            disabled={busy || !(canApprove || isAdmin)}
            onClick={() =>
              run(async () => {
                if (!user || !section || !latestRound) throw new Error('Missing context');
                const changed =
                  !!draftPairings &&
                  JSON.stringify(draftPairings) !== JSON.stringify(latestRound.enginePairings);
                if (changed && !overrideReason.trim()) {
                  throw new Error('Enter an override reason before publishing changed pairings');
                }
                if (changed && draftPairings) {
                  await saveDraftPairings({
                    tournamentId: tournament.id,
                    roundId: latestRound.id,
                    pairings: draftPairings,
                    reason: overrideReason,
                    actorId: user.id,
                    actorName: user.name,
                  });
                }
                await approveAndPublishRound({
                  tournamentId: tournament.id,
                  roundId: latestRound.id,
                  section,
                  registrations,
                  venue: tournament.venue,
                  actorId: user.id,
                  actorName: user.name,
                  overrideReason: changed ? overrideReason.trim() : undefined,
                  overrides: changed ? draftPairings ?? undefined : undefined,
                });
              }, `Round ${latestRound.roundNumber} published`)
            }
          >
            Approve & publish round {latestRound.roundNumber}
          </Button>
        )}
        {latestRound && latestRound.status === 'published' && (
          <Button
            type="button"
            disabled={busy || !(canRoundControl || isAdmin)}
            onClick={() =>
              run(async () => {
                if (!user) throw new Error('Sign in required');
                await closeChessRound({
                  tournamentId: tournament.id,
                  roundId: latestRound.id,
                  actorId: user.id,
                  actorName: user.name,
                });
              }, `Round ${latestRound.roundNumber} closed (snapshot saved)`)
            }
          >
            Close round {latestRound.roundNumber}
          </Button>
        )}
        {latestRound && latestRound.status === 'closed' && (
          <Button
            type="button"
            variant="outline"
            disabled={busy || !(canRoundControl || isAdmin) || !reopenReason.trim()}
            onClick={() =>
              run(async () => {
                if (!user) throw new Error('Sign in required');
                await reopenChessRound({
                  tournamentId: tournament.id,
                  roundId: latestRound.id,
                  actorId: user.id,
                  actorName: user.name,
                  reason: reopenReason,
                });
              }, `Round ${latestRound.roundNumber} reopened`)
            }
          >
            Reopen round
          </Button>
        )}
        {latestRound && latestRound.status === 'published' && (canRoundControl || isAdmin) && (
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() =>
              run(async () => {
                if (!user) throw new Error('Sign in required');
                await closeChessRound({
                  tournamentId: tournament.id,
                  roundId: latestRound.id,
                  actorId: user.id,
                  actorName: user.name,
                  force: true,
                });
              }, `Round ${latestRound.roundNumber} force-closed`)
            }
          >
            Force-close (chief)
          </Button>
        )}
      </div>

      {latestRound?.status === 'closed' && (
        <div className="space-y-2">
          <Label>Reopen reason</Label>
          <Input value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
        </div>
      )}

      {message && <p className="text-sm text-emerald-600 dark:text-emerald-400">{message}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}

      {/* Editable draft pairings */}
      {latestRound?.status === 'draft' && draftPairings && (
        <div className="space-y-3">
          <h3 className="font-medium">Draft pairings — Round {latestRound.roundNumber}</h3>
          <p className="text-xs text-muted-foreground whitespace-pre-wrap">
            {latestRound.engineNotes}
          </p>
          <div className="space-y-2">
            <Label>Override reason (required if you edit boards)</Label>
            <Input
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Colour swap on board 2 by arbiter request"
            />
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm min-w-[720px]">
              <thead className="bg-muted/50">
                <tr>
                  <th className="p-2 text-left">Bd</th>
                  <th className="p-2 text-left">White</th>
                  <th className="p-2 text-left">Black</th>
                  <th className="p-2 text-left">Actions</th>
                </tr>
              </thead>
              <tbody>
                {draftPairings.map((p, idx) => (
                  <tr key={`${p.boardNumber}-${idx}`} className="border-t">
                    <td className="p-2">{p.boardNumber}</td>
                    <td className="p-2">
                      <Select
                        value={p.whitePlayerId}
                        onValueChange={(v) => changeSide(idx, 'white', v)}
                      >
                        <SelectTrigger className="h-8">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {sectionRegs.map((r) => (
                            <SelectItem key={r.id} value={r.id}>
                              {r.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="p-2">
                      <Select
                        value={p.isBye || !p.blackPlayerId ? 'bye' : p.blackPlayerId}
                        onValueChange={(v) =>
                          changeSide(idx, 'black', v === 'bye' ? '' : v)
                        }
                      >
                        <SelectTrigger className="h-8">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="bye">BYE</SelectItem>
                          {sectionRegs.map((r) => (
                            <SelectItem key={r.id} value={r.id}>
                              {r.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="p-2">
                      <div className="flex flex-wrap gap-1">
                        <Button type="button" size="sm" variant="outline" onClick={() => swapColors(idx)}>
                          Swap colours
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => makeBye(idx)}>
                          Force bye
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={idx >= draftPairings.length - 1}
                          onClick={() => swapBoards(idx)}
                        >
                          Swap w/ next
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Team boards */}
      {format === 'team' && (isAdmin || canPair) && (
        <div className="rounded-lg border p-3 space-y-3">
          <h3 className="font-medium">Team board matches</h3>
          <div className="flex flex-col sm:flex-row gap-2">
            <Select value={teamParentId} onValueChange={setTeamParentId}>
              <SelectTrigger className="sm:max-w-sm">
                <SelectValue placeholder="Select team-tie match" />
              </SelectTrigger>
              <SelectContent>
                {teamTies.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.player1Name} vs {m.player2Name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              disabled={busy || !teamParentId}
              onClick={() =>
                run(async () => {
                  if (!user || !teamParentId) throw new Error('Select a team tie');
                  const parent = teamTies.find((m) => m.id === teamParentId);
                  if (!parent) throw new Error('Match not found');
                  const teamA = teams.find((t) => t.id === (parent.team1Id || parent.player1Id));
                  const teamB = teams.find((t) => t.id === (parent.team2Id || parent.player2Id));
                  if (!teamA || !teamB) throw new Error('Teams not found');
                  const aPlayers = teamA.players
                    .map((id) => registrations.find((r) => r.id === id))
                    .filter(Boolean)
                    .map((r) => ({ id: r!.id, name: r!.name }));
                  const bPlayers = teamB.players
                    .map((id) => registrations.find((r) => r.id === id))
                    .filter(Boolean)
                    .map((r) => ({ id: r!.id, name: r!.name }));
                  const n = await createTeamBoardMatches({
                    tournament,
                    parentMatchId: parent.id,
                    teamAId: teamA.id,
                    teamBId: teamB.id,
                    teamAPlayers: aPlayers,
                    teamBPlayers: bPlayers,
                    actorId: user.id,
                  });
                  setMessage(`Created ${n} board games`);
                }, 'Board matches created')
              }
            >
              Generate boards
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy || !teamParentId}
              onClick={() =>
                run(async () => {
                  if (!teamParentId) throw new Error('Select a team tie');
                  const parent = teamTies.find((m) => m.id === teamParentId);
                  if (!parent) throw new Error('Match not found');
                  const teamA = teams.find((t) => t.id === (parent.team1Id || parent.player1Id));
                  await finalizeTeamTieFromBoards({
                    tournamentId: tournament.id,
                    parentMatchId: parent.id,
                    teamAPlayerIds: teamA?.players ?? [],
                  });
                }, 'Team tie finalized')
              }
            >
              Finalize from boards
            </Button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <h3 className="font-medium">
          Standings — {section?.name ?? 'Section'}{' '}
          <span className="text-xs font-normal text-muted-foreground">
            ({latestRound?.status === 'closed' ? 'final' : 'provisional'})
          </span>
        </h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm min-w-[640px]">
            <thead className="bg-muted/50">
              <tr>
                <th className="p-2 text-left">#</th>
                <th className="p-2 text-left">Player</th>
                <th className="p-2 text-right">Pts</th>
                <th className="p-2 text-right">W</th>
                <th className="p-2 text-right">D</th>
                <th className="p-2 text-right">L</th>
                <th className="p-2 text-right">BH</th>
                <th className="p-2 text-right">BH-C1</th>
                <th className="p-2 text-right">SB</th>
                <th className="p-2 text-left">Rounds</th>
              </tr>
            </thead>
            <tbody>
              {standings.map((row) => (
                <tr key={row.playerId} className="border-t">
                  <td className="p-2">{row.rank}</td>
                  <td className="p-2 font-medium">{row.name}</td>
                  <td className="p-2 text-right tabular-nums">{formatPoints(row.points)}</td>
                  <td className="p-2 text-right">{row.wins}</td>
                  <td className="p-2 text-right">{row.draws}</td>
                  <td className="p-2 text-right">{row.losses}</td>
                  <td className="p-2 text-right tabular-nums">{formatPoints(row.buchholz)}</td>
                  <td className="p-2 text-right tabular-nums">{formatPoints(row.buchholzCut1)}</td>
                  <td className="p-2 text-right tabular-nums">{formatPoints(row.sonnebornBerger)}</td>
                  <td className="p-2 text-xs text-muted-foreground">{row.roundResults.join(' ')}</td>
                </tr>
              ))}
              {standings.length === 0 && (
                <tr>
                  <td colSpan={10} className="p-4 text-center text-muted-foreground">
                    No standings yet for this section.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="font-medium">Published games</h3>
        <ul className="space-y-2">
          {sectionMatches
            .slice()
            .sort(
              (a, b) =>
                (a.roundNumber ?? 0) - (b.roundNumber ?? 0) ||
                (a.boardNumber ?? 0) - (b.boardNumber ?? 0),
            )
            .map((m) => (
              <li
                key={m.id}
                className={cn(
                  'flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border p-3',
                )}
              >
                <div>
                  <p className="text-xs text-muted-foreground">
                    R{m.roundNumber} · Bd {m.boardNumber}
                  </p>
                  <p className="font-medium">
                    {m.player1Name} — {m.player2Name}
                  </p>
                </div>
                <div className="text-sm font-semibold tabular-nums">
                  {formatChessResult(m.chessResult) || m.status}
                </div>
              </li>
            ))}
          {sectionMatches.length === 0 && (
            <li className="text-sm text-muted-foreground">No published games yet.</li>
          )}
        </ul>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => window.print()}>
          Print standings / pairings (PDF via browser print)
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setShowAudit((v) => !v)}
        >
          {showAudit ? 'Hide audit log' : 'Show audit log'}
        </Button>
      </div>

      {showAudit && (
        <div className="rounded-lg border p-3 space-y-2">
          <h3 className="font-medium">Recent audit entries</h3>
          <ul className="space-y-2 max-h-72 overflow-y-auto text-sm">
            {auditRows.map((row) => {
              const at =
                row.createdAt && typeof row.createdAt === 'object' && 'toDate' in row.createdAt
                  ? row.createdAt.toDate?.()
                  : row.createdAt instanceof Date
                    ? row.createdAt
                    : null;
              return (
                <li key={row.id} className="border-b pb-2 last:border-0">
                  <p className="font-medium">
                    {row.action}{' '}
                    <span className="text-muted-foreground font-normal">
                      · {row.entityType}/{row.entityId}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {row.actorName || '—'}
                    {at ? ` · ${at.toLocaleString()}` : ''}
                    {row.reason ? ` · ${row.reason}` : ''}
                  </p>
                </li>
              );
            })}
            {auditRows.length === 0 && (
              <li className="text-muted-foreground">No audit entries yet.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
