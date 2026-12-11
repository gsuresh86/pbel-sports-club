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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import type {
  ChessPairingDraft,
  ChessRound,
  ChessSection,
  Match,
  Registration,
  Tournament,
} from '@/types';
import {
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
  reopenChessRound,
  saveDraftPairings,
} from '@/lib/chess/operations';
import { hasPermission } from '@/lib/permissions';
import {
  tournamentAuditLogRef,
  tournamentChessRoundsRef,
  tournamentChessSectionsRef,
} from '@/lib/firestore-paths';
import { useInvalidateTournament, useTournamentTeams } from '@/hooks/use-tournament-queries';
import { ChessMatchesPanel } from '@/components/admin/chess/ChessMatchesPanel';
import { ChessRulesDialog } from '@/components/admin/chess/ChessRulesDialog';
import { computeChessStandings, formatPoints } from '@/lib/chess/standings';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';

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
  const { toast, ToastViewport } = useToast();
  const invalidateTournament = useInvalidateTournament();
  const [sections, setSections] = useState<ChessSection[]>([]);
  const [rounds, setRounds] = useState<ChessRound[]>([]);
  const [sectionId, setSectionId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [reopenDialogOpen, setReopenDialogOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [draftPairings, setDraftPairings] = useState<ChessPairingDraft[] | null>(null);
  const [teamParentId, setTeamParentId] = useState('');
  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [showAudit, setShowAudit] = useState(false);
  const [matchesToolbarEl, setMatchesToolbarEl] = useState<HTMLDivElement | null>(null);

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
  const sectionRegs = useMemo(
    () =>
      registrations.filter(
        (r) =>
          r.chessSectionId === sectionId ||
          (section && r.selectedCategory === `chess-${section.slug}`),
      ),
    [registrations, sectionId, section],
  );

  /** Points before the draft round (current score entering this pairing). */
  const draftScoreByPlayerId = useMemo(() => {
    const roundNumber = latestRound?.roundNumber ?? 0;
    const priorMatches = matches.filter(
      (m) =>
        m.sectionId === sectionId &&
        (m.roundNumber ?? 0) > 0 &&
        (m.roundNumber ?? 0) < roundNumber,
    );
    const rows = computeChessStandings({
      players: sectionRegs.map((r) => ({
        id: r.id,
        name: r.name,
        rating: r.ratingSnapshot ?? r.chessRating,
        status: r.chessPlayerStatus,
      })),
      matches: priorMatches,
      maxRound: roundNumber > 1 ? roundNumber - 1 : 0,
      tiebreaks: tournament.chessTiebreaks,
    });
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.playerId, row.points);
    for (const r of sectionRegs) {
      if (!map.has(r.id)) map.set(r.id, 0);
    }
    return map;
  }, [
    latestRound?.roundNumber,
    matches,
    sectionId,
    sectionRegs,
    tournament.chessTiebreaks,
  ]);

  useEffect(() => {
    if (latestRound?.status === 'draft' && latestRound.enginePairings) {
      setDraftPairings(latestRound.enginePairings.map((p) => ({ ...p })));
    } else {
      setDraftPairings(null);
      setOverrideReason('');
    }
  }, [latestRound?.id, latestRound?.status, latestRound?.enginePairings]);

  const teamTies = useMemo(
    () =>
      matches.filter(
        (m) =>
          m.matchKind === 'team-tie' ||
          (!!m.team1Id && !!m.team2Id && !m.parentMatchId),
      ),
    [matches],
  );

  const run = useCallback(
    async (fn: () => Promise<string | void>, ok: string) => {
      setBusy(true);
      try {
        const detail = await fn();
        invalidateTournament(tournament.id);
        const title = (typeof detail === 'string' && detail.trim()) || ok;
        if (title) {
          toast({ title, variant: 'success' });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Operation failed';
        if (msg !== 'Delete cancelled') {
          toast({ title: 'Error', description: msg, variant: 'error' });
        }
      } finally {
        setBusy(false);
      }
    },
    [invalidateTournament, toast, tournament.id],
  );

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
      {ToastViewport}
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Chess operations</h2>
          <p className="text-sm text-muted-foreground">
            {format} · {tournament.chessTimeControl || 'time control TBD'} ·{' '}
            {tournament.chessRuleset || 'FIDE-Dutch-C.04.3-2026'}
            {tournament.chessInitialColor
              ? ` · initial ${tournament.chessInitialColor === 'W' ? 'White' : 'Black'}`
              : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ChessRulesDialog tournament={tournament} />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-9 w-9"
            title="Refresh"
            aria-label="Refresh matches"
            disabled={busy}
            onClick={() => invalidateTournament(tournament.id)}
          >
            <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} />
          </Button>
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
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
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
                    return `Draft round created (${draft.pairings.length} boards). Review and approve.`;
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
                    return `Drafted ${results.length} section(s): ${results.map((r) => `${r.boards} boards`).join(', ')}`;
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
                  return `${n} Berger rounds drafted. Approve each to publish.`;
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
              disabled={busy || !(canRoundControl || isAdmin)}
              onClick={() => {
                setReopenReason('');
                setReopenDialogOpen(true);
              }}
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
          {latestRound && (canRoundControl || isAdmin) && (
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setDeleteReason('');
                setDeleteDialogOpen(true);
              }}
            >
              Delete round {latestRound.roundNumber}
            </Button>
          )}
        </div>
        <div ref={setMatchesToolbarEl} className="flex flex-wrap items-center gap-2" />
      </div>

      <Dialog
        open={reopenDialogOpen}
        onOpenChange={(open) => {
          setReopenDialogOpen(open);
          if (!open) setReopenReason('');
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Reopen round {latestRound?.roundNumber ?? ''}?
            </DialogTitle>
            <DialogDescription>
              The round will return to published so results can be corrected. A reason is required for the audit log.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reopen-round-reason">Reason (required)</Label>
            <Input
              id="reopen-round-reason"
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              placeholder="e.g. Result entered on wrong board"
              autoFocus
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setReopenDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || !reopenReason.trim() || !latestRound}
              onClick={() =>
                run(async () => {
                  if (!user || !latestRound) throw new Error('Sign in required');
                  await reopenChessRound({
                    tournamentId: tournament.id,
                    roundId: latestRound.id,
                    actorId: user.id,
                    actorName: user.name,
                    reason: reopenReason,
                  });
                  setReopenReason('');
                  setReopenDialogOpen(false);
                }, `Round ${latestRound?.roundNumber ?? ''} reopened`)
              }
            >
              {busy ? 'Reopening…' : `Reopen round ${latestRound?.roundNumber ?? ''}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          setDeleteDialogOpen(open);
          if (!open) setDeleteReason('');
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Delete round {latestRound?.roundNumber ?? ''}?
            </DialogTitle>
            <DialogDescription>
              {(() => {
                if (!latestRound) return 'This cannot be undone.';
                const startedOrDone = matches.some(
                  (m) =>
                    (m.chessRoundId === latestRound.id ||
                      (m.sectionId === latestRound.sectionId &&
                        m.roundNumber === latestRound.roundNumber)) &&
                    ((m.chessResult && m.chessResult !== 'unplayed') ||
                      m.status === 'live' ||
                      m.status === 'completed'),
                );
                return startedOrDone
                  ? 'This removes all boards for this round, including started or completed results. Earlier rounds are kept. You can pair this round number again afterward.'
                  : 'This removes the latest round and its boards for this section. You can pair this round number again afterward.';
              })()}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="delete-round-reason">Reason (required)</Label>
            <Input
              id="delete-round-reason"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="e.g. Wrong section paired; restart after results entered"
              autoFocus
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setDeleteDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy || !deleteReason.trim() || !latestRound}
              onClick={() =>
                run(async () => {
                  if (!user || !latestRound) throw new Error('Sign in required');
                  // Dynamic import avoids Turbopack HMR leaving a stale named-export binding
                  const { deleteChessRound } = await import('@/lib/chess/operations');
                  if (typeof deleteChessRound !== 'function') {
                    throw new Error('Delete round is unavailable — refresh the page and try again');
                  }
                  await deleteChessRound({
                    tournamentId: tournament.id,
                    roundId: latestRound.id,
                    actorId: user.id,
                    actorName: user.name,
                    reason: deleteReason,
                  });
                  setDeleteReason('');
                  setDraftPairings(null);
                  setDeleteDialogOpen(false);
                }, 'Round deleted')
              }
            >
              {busy ? 'Deleting…' : `Delete round ${latestRound?.roundNumber ?? ''}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Editable draft pairings */}
      {latestRound?.status === 'draft' && draftPairings && (
        <div className="rounded-xl border bg-card p-4 space-y-4">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <h3 className="text-base font-semibold">
              Draft pairings — Round {latestRound.roundNumber}
            </h3>
            <p className="text-xs text-muted-foreground">
              {draftPairings.length} board{draftPairings.length === 1 ? '' : 's'} · review before publish
            </p>
          </div>

          <EngineNotesBlock notes={latestRound.engineNotes} sectionName={section?.name} />

          <div className="space-y-2">
            <Label htmlFor="override-reason">Override reason (required if you edit boards)</Label>
            <Input
              id="override-reason"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Colour swap on board 2 by arbiter request"
            />
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm min-w-[820px]">
              <thead className="bg-muted/50">
                <tr>
                  <th className="p-2 text-left">#</th>
                  <th className="p-2 text-left">White</th>
                  <th className="p-2 text-center w-14">Pts</th>
                  <th className="p-2 text-center w-16">Result</th>
                  <th className="p-2 text-center w-14">Pts</th>
                  <th className="p-2 text-left">Black</th>
                  <th className="p-2 text-left">Actions</th>
                </tr>
              </thead>
              <tbody>
                {draftPairings.map((p, idx) => (
                  <tr key={`${p.boardNumber}-${idx}`} className="border-t">
                    <td className="p-2 tabular-nums font-medium">{p.boardNumber}</td>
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
                              {r.name} ({formatPoints(draftScoreByPlayerId.get(r.id) ?? 0)})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="p-2 text-center tabular-nums font-semibold">
                      {formatPoints(draftScoreByPlayerId.get(p.whitePlayerId) ?? 0)}
                    </td>
                    <td className="p-2 text-center tabular-nums text-muted-foreground">
                      {p.isBye ? '1-0' : '—'}
                    </td>
                    <td className="p-2 text-center tabular-nums font-semibold">
                      {p.isBye || !p.blackPlayerId
                        ? '—'
                        : formatPoints(draftScoreByPlayerId.get(p.blackPlayerId) ?? 0)}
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
                              {r.name} ({formatPoints(draftScoreByPlayerId.get(r.id) ?? 0)})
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
                  return `Created ${n} board games`;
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

      <ChessMatchesPanel
        tournament={tournament}
        matches={matches}
        registrations={registrations}
        sectionId={sectionId}
        onSectionIdChange={setSectionId}
        hideSectionPicker
        toolbarContainer={matchesToolbarEl}
      />

      <div className="flex flex-wrap gap-2">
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

type EngineNoteKind = 'meta' | 'bracket' | 'downfloat' | 'pab' | 'warning' | 'forced' | 'other';

function classifyEngineNote(line: string): EngineNoteKind {
  if (/^Ruleset\b/i.test(line)) return 'meta';
  if (/^Bracket\b/i.test(line)) return 'bracket';
  if (/^Downfloat\b/i.test(line)) return 'downfloat';
  if (/^PAB\b/i.test(line)) return 'pab';
  if (/^WARNING\b/i.test(line)) return 'warning';
  if (/^Forced\b/i.test(line)) return 'forced';
  return 'other';
}

function parseEngineMeta(header: string): { label: string; value: string }[] | null {
  if (!/^Ruleset\b/i.test(header)) return null;
  return header
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const ruleset = part.match(/^Ruleset\s+(.+)$/i);
      if (ruleset) return { label: 'Ruleset', value: ruleset[1] };
      const round = part.match(/^round\s+(.+)$/i);
      if (round) return { label: 'Round', value: round[1] };
      const section = part.match(/^section\s+(.+)$/i);
      if (section) return { label: 'Section', value: section[1] };
      const colour = part.match(/^initial-colour\s+(.+)$/i);
      if (colour) {
        return {
          label: 'Initial colour',
          value: colour[1] === 'W' ? 'White' : colour[1] === 'B' ? 'Black' : colour[1],
        };
      }
      return { label: '', value: part };
    });
}

function EngineNotesBlock({
  notes,
  sectionName,
}: {
  notes?: string | null;
  sectionName?: string;
}) {
  const lines = (notes || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const [first, ...rest] = lines;
  const meta = parseEngineMeta(first);
  const detailLines = meta ? rest : lines;

  return (
    <div className="rounded-lg border bg-muted/20 p-3 space-y-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        Engine summary
      </p>

      {meta && (
        <div className="flex flex-wrap gap-2">
          {meta.map((item) => {
            const value =
              item.label === 'Section' && sectionName ? sectionName : item.value;
            return (
              <span
                key={`${item.label}-${item.value}`}
                className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-xs"
              >
                {item.label ? (
                  <span className="text-muted-foreground">{item.label}</span>
                ) : null}
                <span className="font-medium tabular-nums">{value}</span>
              </span>
            );
          })}
        </div>
      )}

      {detailLines.length > 0 && (
        <ul className="max-h-48 space-y-1.5 overflow-y-auto text-sm">
          {detailLines.map((line, i) => {
            const kind = classifyEngineNote(line);
            const badge =
              kind === 'bracket'
                ? { label: 'Bracket', className: 'bg-slate-500/15 text-slate-700 dark:text-slate-300' }
                : kind === 'downfloat'
                  ? { label: 'Downfloat', className: 'bg-amber-500/15 text-amber-800 dark:text-amber-300' }
                  : kind === 'pab'
                    ? { label: 'PAB', className: 'bg-sky-500/15 text-sky-800 dark:text-sky-300' }
                    : kind === 'warning'
                      ? { label: 'Warning', className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' }
                      : kind === 'forced'
                        ? { label: 'Forced', className: 'bg-violet-500/15 text-violet-800 dark:text-violet-300' }
                        : null;
            const body =
              kind === 'bracket'
                ? line.replace(/^Bracket\s+/i, '')
                : kind === 'downfloat'
                  ? line.replace(/^Downfloat\s+/i, '')
                  : kind === 'pab'
                    ? line.replace(/^PAB\s+/i, '')
                    : kind === 'warning'
                      ? line.replace(/^WARNING:\s*/i, '')
                      : kind === 'forced'
                        ? line.replace(/^Forced\s+/i, '')
                        : line;

            return (
              <li
                key={`${i}-${line}`}
                className="flex items-start gap-2 rounded-md bg-background/70 px-2.5 py-1.5"
              >
                {badge ? (
                  <span
                    className={cn(
                      'mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                      badge.className,
                    )}
                  >
                    {badge.label}
                  </span>
                ) : null}
                <span className="min-w-0 leading-snug text-foreground/90">{body}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
