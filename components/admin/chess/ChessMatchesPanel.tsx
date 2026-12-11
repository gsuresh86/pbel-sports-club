'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { onSnapshot, orderBy, query } from 'firebase/firestore';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ChessResult, ChessSection, Match, Registration, Tournament } from '@/types';
import { canAccessChessSection, saveChessResult } from '@/lib/chess/operations';
import {
  CHESS_RESULT_OPTIONS,
  chessWinningSide,
  formatChessResult,
  resultToPoints,
} from '@/lib/chess/results';
import { tournamentChessSectionsRef } from '@/lib/firestore-paths';
import { hasPermission } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { useInvalidateTournament } from '@/hooks/use-tournament-queries';
import { ChessColorIcon } from '@/components/admin/chess/ChessColorIcon';
import { ChessPlayerAvatar } from '@/components/admin/chess/ChessPlayerAvatar';
import {
  ChessStandingsTable,
  buildChessStandingsPdfHtml,
} from '@/components/admin/chess/ChessStandingsTable';
import { computeChessStandings } from '@/lib/chess/standings';
import { FileDown, LayoutGrid, Trophy } from 'lucide-react';

type BoardFilter = 'all' | 'pending' | 'completed';
type PanelView = 'boards' | 'results';

function escapeHtml(value: string): string {
  return value.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Printable pairing sheet for one round (browser print → PDF). */
export function buildChessPairingsPdfHtml(opts: {
  title: string;
  sectionName: string;
  roundNumber: number;
  matches: Match[];
  /** Score entering this round (Swiss Pts column). */
  scoreByPlayerId?: Map<string, number>;
}): string {
  const { title, sectionName, roundNumber, matches, scoreByPlayerId } = opts;
  const scoreOf = (id: string | null | undefined) => {
    if (!id || !scoreByPlayerId) return '—';
    const pts = scoreByPlayerId.get(id) ?? 0;
    // Export uses 0.5 (not ½), matching Swiss sheet style: 0, 0.5, 1, 1.5, …
    return Number.isInteger(pts) ? String(pts) : pts.toFixed(1);
  };
  /** Export uses ASCII 0.5 (not ½) to match Swiss sheet style, e.g. 0.5-0.5. */
  const exportResult = (raw: string) => raw.replaceAll('½', '0.5');
  const rows = matches
    .slice()
    .sort((a, b) => (a.boardNumber ?? 0) - (b.boardNumber ?? 0))
    .map((m) => {
      const { whiteId, whiteName, blackId, blackName } = whiteBlackSides(m);
      const isBye = m.player2Id === 'bye' || m.chessResult === 'bye';
      const result = exportResult(formatChessResult(m.chessResult) || '');
      return {
        board: String(m.boardNumber ?? '—'),
        white: whiteName,
        whiteScore: scoreOf(whiteId),
        black: isBye ? 'BYE' : (blackName ?? '—'),
        blackScore: isBye ? '—' : scoreOf(blackId),
        result: isBye && !result ? 'Bye' : result,
      };
    });

  const body = rows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.board)}</td><td>${escapeHtml(r.white)}</td><td>${escapeHtml(r.whiteScore)}</td><td>${escapeHtml(r.result)}</td><td>${escapeHtml(r.blackScore)}</td><td>${escapeHtml(r.black)}</td></tr>`,
    )
    .join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${escapeHtml(title)} — Round ${roundNumber} pairings</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#111}
  h1{font-size:18px;margin:0 0 4px} p{margin:0 0 16px;color:#555;font-size:12px}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th,td{border:1px solid #ddd;padding:6px 8px;text-align:left}
  th{background:#f5f5f5;font-weight:600}
  td:nth-child(1),td:nth-child(3),td:nth-child(4),td:nth-child(5){text-align:center}
  @media print{body{padding:0} @page{margin:12mm}}
</style></head><body>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(sectionName)} · Round ${roundNumber} · ${rows.length} board${rows.length === 1 ? '' : 's'} · Pts = score entering this round · printed ${new Date().toLocaleString('en-IN')}</p>
<table><thead><tr><th>#</th><th>White</th><th>Pts</th><th>Result</th><th>Pts</th><th>Black</th></tr></thead>
<tbody>${body || '<tr><td colspan="6">No pairings for this round.</td></tr>'}</tbody></table>
<script>window.onload=function(){window.print()}</script>
</body></html>`;
}

interface ChessMatchesPanelProps {
  tournament: Tournament;
  matches: Match[];
  /** Used to resolve profile photos on board cards. */
  registrations?: Registration[];
  /** When set, section is controlled by the parent (single-screen ops). */
  sectionId?: string;
  onSectionIdChange?: (sectionId: string) => void;
  hideSectionPicker?: boolean;
  /** Host element for Results / Export PDF (e.g. ops CTA row right side). */
  toolbarContainer?: HTMLElement | null;
}

function whiteBlackSides(match: Match): {
  whiteId: string;
  whiteName: string;
  blackId: string | null;
  blackName: string | null;
} {
  const whiteId = match.whitePlayerId || match.player1Id;
  const whiteName =
    match.player1Id === whiteId ? match.player1Name : match.player2Name;
  if (match.player2Id === 'bye') {
    return { whiteId, whiteName, blackId: null, blackName: null };
  }
  const blackId = match.player1Id === whiteId ? match.player2Id : match.player1Id;
  const blackName = match.player1Id === whiteId ? match.player2Name : match.player1Name;
  return { whiteId, whiteName, blackId, blackName };
}

function isPendingBoard(match: Match): boolean {
  if (match.player2Id === 'bye' || match.chessResult === 'bye') return false;
  return !match.chessResult || match.chessResult === 'unplayed' || match.status === 'scheduled';
}

function isCompletedBoard(match: Match): boolean {
  return !!match.chessResult && match.chessResult !== 'unplayed';
}

function defaultRound(matches: Match[]): number {
  if (matches.length === 0) return 0;
  const rounds = Array.from(
    new Set(matches.map((m) => m.roundNumber ?? 0).filter((n) => n > 0)),
  ).sort((a, b) => a - b);
  if (rounds.length === 0) return 0;
  const withPending = rounds
    .slice()
    .reverse()
    .find((r) => matches.some((m) => m.roundNumber === r && isPendingBoard(m)));
  return withPending ?? rounds[rounds.length - 1];
}

function ResultButtons({
  match,
  disabled,
  selected,
  onSave,
  compact,
}: {
  match: Match;
  disabled?: boolean;
  selected?: ChessResult | null;
  onSave: (result: ChessResult) => Promise<void>;
  compact?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);

  const handle = async (result: ChessResult) => {
    setSaving(true);
    setError(null);
    try {
      await onSave(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save result');
    } finally {
      setSaving(false);
    }
  };

  const primary: { value: ChessResult; label: string }[] = [
    { value: 'white-win', label: '1–0' },
    { value: 'draw', label: '½–½' },
    { value: 'black-win', label: '0–1' },
  ];

  return (
    <div className="space-y-2">
      <div className={cn('grid grid-cols-3 gap-2', compact && 'gap-1.5')}>
        {primary.map((opt) => {
          const active = selected === opt.value;
          return (
            <Button
              key={opt.value}
              type="button"
              size={compact ? 'default' : 'lg'}
              variant={active ? 'default' : 'outline'}
              className={cn(
                compact ? 'h-11 text-sm font-semibold' : 'h-14 text-base font-semibold',
                active && 'ring-2 ring-offset-2 ring-primary',
              )}
              disabled={disabled || saving}
              onClick={() => handle(opt.value)}
            >
              {opt.label}
            </Button>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {compact ? 'Enter result directly here' : 'Tap a result to save'}
        </p>
        <button
          type="button"
          className="text-xs font-medium text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
          onClick={() => setShowMore((v) => !v)}
        >
          {showMore ? 'Hide options' : 'More options'}
        </button>
      </div>
      {showMore && (
        <div className="grid grid-cols-2 gap-2">
          {CHESS_RESULT_OPTIONS.filter((o) =>
            ['forfeit-white', 'forfeit-black', 'unplayed'].includes(o.value),
          ).map((opt) => (
            <Button
              key={opt.value}
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || saving}
              onClick={() => handle(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

function BoardCard({
  match,
  disabled,
  onSave,
  photoByPlayerId,
  scoreByPlayerId,
}: {
  match: Match;
  disabled?: boolean;
  onSave: (result: ChessResult) => Promise<void>;
  photoByPlayerId: Map<string, string | undefined>;
  scoreByPlayerId: Map<string, number>;
}) {
  const { whiteId, whiteName, blackId, blackName } = whiteBlackSides(match);
  const isBye = match.player2Id === 'bye' || match.chessResult === 'bye';
  const completed = isCompletedBoard(match);
  const pending = isPendingBoard(match);
  const [editing, setEditing] = useState(false);
  const pts = resultToPoints(match.chessResult);
  const winner = completed ? chessWinningSide(match.chessResult) : null;
  const isDraw = completed && match.chessResult === 'draw';
  const whitePhoto = photoByPlayerId.get(whiteId);
  const blackPhoto = blackId ? photoByPlayerId.get(blackId) : undefined;
  const formatCardPts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const whiteScore = formatCardPts(scoreByPlayerId.get(whiteId) ?? 0);
  const blackScore = blackId ? formatCardPts(scoreByPlayerId.get(blackId) ?? 0) : null;
  const cardResult =
    match.chessResult === 'draw'
      ? '0.5-0.5'
      : (formatChessResult(match.chessResult) || '').replaceAll('½', '0.5');

  useEffect(() => {
    if (!completed) setEditing(false);
  }, [completed, match.chessResult]);

  const showResultEntry = !isBye && (pending || editing);

  return (
    <div className="rounded-xl border bg-card px-3 py-2.5 space-y-2 shadow-sm">
      {/* Row 1 — board + status + edit */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground shrink-0">
            Board {String(match.boardNumber ?? '—').padStart(2, '0')}
          </p>
          {isBye ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">Bye</span>
          ) : completed && !editing ? (
            <span className="rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 px-2 py-0.5 text-[11px] font-medium">
              ✓ Done
            </span>
          ) : (
            <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-2 py-0.5 text-[11px] font-medium">
              ● Pending
            </span>
          )}
        </div>
        {!isBye && completed && !editing && (
          <button
            type="button"
            className="text-xs font-medium text-primary hover:underline underline-offset-2 shrink-0"
            disabled={disabled}
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        )}
        {editing && (
          <button
            type="button"
            className="text-xs font-medium text-muted-foreground hover:text-foreground shrink-0"
            onClick={() => setEditing(false)}
          >
            Cancel
          </button>
        )}
      </div>

      {/* Row 2 — White | Result | Black (Pts on colour line) */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <div
          className={cn(
            'min-w-0 text-left flex items-center gap-2 rounded-md px-1.5 py-1 transition-colors',
            winner === 'white' && 'bg-emerald-500/15 ring-1 ring-emerald-500/40',
            isDraw && 'bg-muted/60',
            winner === 'black' && 'opacity-60',
          )}
        >
          <ChessPlayerAvatar name={whiteName} photoUrl={whitePhoto} size="sm" />
          <div className="min-w-0">
            <p
              className={cn(
                'text-sm font-semibold truncate leading-tight',
                winner === 'white' && 'text-emerald-700 dark:text-emerald-400',
              )}
            >
              {whiteName}
              {winner === 'white' && <span className="ml-1 text-[10px] font-bold uppercase">Win</span>}
            </p>
            <p className="text-[11px] text-muted-foreground flex items-center gap-1 leading-tight">
              <ChessColorIcon color="white" className="h-3 w-3" />
              White
              <span className="tabular-nums font-bold text-foreground" title="Score entering this round">
                · {whiteScore}
              </span>
            </p>
          </div>
        </div>

        <div className="text-center px-0.5 min-w-[2.75rem]">
          {completed && !editing ? (
            <p className="text-base font-bold tabular-nums whitespace-nowrap leading-none">
              {cardResult ||
                `${pts.white === 0.5 ? '0.5' : pts.white}-${pts.black === 0.5 ? '0.5' : pts.black}`}
            </p>
          ) : isBye ? (
            <span className="text-sm font-semibold text-muted-foreground">1-0</span>
          ) : (
            <span className="text-xs text-muted-foreground font-medium">vs</span>
          )}
        </div>

        <div
          className={cn(
            'min-w-0 text-right flex items-center justify-end gap-2 rounded-md px-1.5 py-1 transition-colors',
            winner === 'black' && 'bg-emerald-500/15 ring-1 ring-emerald-500/40',
            isDraw && 'bg-muted/60',
            winner === 'white' && 'opacity-60',
          )}
        >
          <div className="min-w-0">
            <p
              className={cn(
                'text-sm font-semibold truncate leading-tight',
                winner === 'black' && 'text-emerald-700 dark:text-emerald-400',
              )}
            >
              {winner === 'black' && <span className="mr-1 text-[10px] font-bold uppercase">Win</span>}
              {blackName ?? 'Bye'}
            </p>
            <p className="text-[11px] text-muted-foreground flex items-center justify-end gap-1 leading-tight">
              {blackScore != null && (
                <span className="tabular-nums font-bold text-foreground" title="Score entering this round">
                  {blackScore} ·
                </span>
              )}
              Black
              <ChessColorIcon color="black" className="h-3 w-3" />
            </p>
          </div>
          <ChessPlayerAvatar name={blackName ?? 'Bye'} photoUrl={blackPhoto} size="sm" />
        </div>
      </div>

      {showResultEntry && (
        <ResultButtons
          match={match}
          disabled={disabled}
          selected={match.chessResult}
          compact
          onSave={async (result) => {
            await onSave(result);
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}

export function ChessMatchesPanel({
  tournament,
  matches,
  registrations = [],
  sectionId: controlledSectionId,
  onSectionIdChange,
  hideSectionPicker = false,
  toolbarContainer = null,
}: ChessMatchesPanelProps) {
  const { user } = useAuth();
  const invalidateTournament = useInvalidateTournament();
  const [sections, setSections] = useState<ChessSection[]>([]);
  const [internalSectionId, setInternalSectionId] = useState('');
  const sectionId = controlledSectionId ?? internalSectionId;
  const setSectionId = onSectionIdChange ?? setInternalSectionId;
  const [selectedRound, setSelectedRound] = useState(0);
  const [filter, setFilter] = useState<BoardFilter>('all');
  const [search, setSearch] = useState('');
  const [roundTouched, setRoundTouched] = useState(false);
  const [knownMaxRound, setKnownMaxRound] = useState(0);
  const [panelView, setPanelView] = useState<PanelView>('boards');

  const photoByPlayerId = useMemo(() => {
    const map = new Map<string, string | undefined>();
    for (const r of registrations) {
      map.set(r.id, r.profilePhotoUrl);
    }
    return map;
  }, [registrations]);

  const canScore =
    !!user &&
    (hasPermission(user, 'tournament.matches.write', tournament.id) ||
      hasPermission(user, 'tournament.chess.approve', tournament.id) ||
      user.role === 'admin' ||
      user.role === 'super-admin');

  const visibleSections = useMemo(
    () =>
      sections.filter((s) =>
        canAccessChessSection(user?.assignedChessSections, tournament.id, s.id),
      ),
    [sections, user?.assignedChessSections, tournament.id],
  );

  const section = visibleSections.find((s) => s.id === sectionId);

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
    if (controlledSectionId != null) return;
    if (!sectionId && visibleSections[0]) setSectionId(visibleSections[0].id);
    else if (sectionId && visibleSections.length && !visibleSections.some((s) => s.id === sectionId)) {
      setSectionId(visibleSections[0]?.id || '');
    }
  }, [visibleSections, sectionId, controlledSectionId, setSectionId]);

  const sectionMatches = useMemo(
    () =>
      matches
        .filter((m) => m.sectionId === sectionId)
        .filter((m) =>
          canAccessChessSection(
            user?.assignedChessSections,
            tournament.id,
            m.sectionId ?? sectionId,
          ),
        ),
    [matches, sectionId, user?.assignedChessSections, tournament.id],
  );

  const roundNumbers = useMemo(
    () =>
      Array.from(
        new Set(sectionMatches.map((m) => m.roundNumber ?? 0).filter((n) => n > 0)),
      ).sort((a, b) => a - b),
    [sectionMatches],
  );

  useEffect(() => {
    setRoundTouched(false);
    setKnownMaxRound(0);
  }, [sectionId]);

  useEffect(() => {
    const maxRound = roundNumbers.length ? roundNumbers[roundNumbers.length - 1] : 0;
    const next = defaultRound(sectionMatches);

    // Only auto-jump when a new higher round is published — never override a manual pick.
    if (maxRound > knownMaxRound) {
      setKnownMaxRound(maxRound);
      setSelectedRound(next || maxRound);
      setRoundTouched(false);
      return;
    }

    if (roundTouched && roundNumbers.includes(selectedRound)) return;
    if (!roundNumbers.includes(selectedRound)) {
      setSelectedRound(next);
    }
  }, [sectionMatches, roundNumbers, roundTouched, selectedRound, knownMaxRound]);

  const selectedRoundBoards = useMemo(
    () =>
      sectionMatches
        .filter((m) => m.roundNumber === selectedRound)
        .sort((a, b) => (a.boardNumber ?? 0) - (b.boardNumber ?? 0)),
    [sectionMatches, selectedRound],
  );

  const roundMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return selectedRoundBoards
      .filter((m) => {
        if (filter === 'pending') return isPendingBoard(m);
        if (filter === 'completed') return isCompletedBoard(m) || m.chessResult === 'bye';
        return true;
      })
      .filter((m) => {
        if (!q) return true;
        const { whiteName, blackName } = whiteBlackSides(m);
        const board = String(m.boardNumber ?? '');
        return (
          whiteName.toLowerCase().includes(q) ||
          (blackName?.toLowerCase().includes(q) ?? false) ||
          board.includes(q)
        );
      });
  }, [selectedRoundBoards, filter, search]);

  const nextPending = roundMatches.find((m) => isPendingBoard(m));

  const sectionRegs = useMemo(
    () =>
      registrations.filter(
        (r) =>
          r.registrationStatus === 'approved' &&
          (r.chessSectionId === sectionId ||
            (section && r.selectedCategory === `chess-${section.slug}`)),
      ),
    [registrations, sectionId, section],
  );

  const roundCount = useMemo(
    () => sectionMatches.reduce((n, m) => Math.max(n, m.roundNumber ?? 0), 0),
    [sectionMatches],
  );

  const standings = useMemo(
    () =>
      computeChessStandings({
        players: sectionRegs.map((r) => ({
          id: r.id,
          name: r.name,
          rating: r.ratingSnapshot ?? r.chessRating,
          status: r.chessPlayerStatus,
        })),
        matches: sectionMatches,
        tiebreaks: tournament.chessTiebreaks,
      }),
    [sectionRegs, sectionMatches, tournament.chessTiebreaks],
  );

  /** Score entering the selected round (Pts next to names — same as Swiss pairing sheets). */
  const scoreByPlayerId = useMemo(() => {
    const priorMax = Math.max(0, selectedRound - 1);
    const rows = computeChessStandings({
      players: sectionRegs.map((r) => ({
        id: r.id,
        name: r.name,
        rating: r.ratingSnapshot ?? r.chessRating,
        status: r.chessPlayerStatus,
      })),
      matches: sectionMatches.filter((m) => (m.roundNumber ?? 0) <= priorMax),
      maxRound: priorMax,
      tiebreaks: tournament.chessTiebreaks,
    });
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.playerId, row.points);
    for (const r of sectionRegs) {
      if (!map.has(r.id)) map.set(r.id, 0);
    }
    return map;
  }, [sectionRegs, sectionMatches, selectedRound, tournament.chessTiebreaks]);

  const handleSave = async (match: Match, result: ChessResult) => {
    if (!user) throw new Error('Sign in required');
    await saveChessResult({
      tournamentId: tournament.id,
      matchId: match.id,
      result,
      actorId: user.id,
      actorName: user.name,
    });
    invalidateTournament(tournament.id);
  };

  const openPrintWindow = (html: string) => {
    const win = window.open('', '_blank');
    if (!win) {
      window.alert('Allow popups to open the print / PDF view.');
      return;
    }
    win.document.write(html);
    win.document.close();
  };

  const exportPairingsPdf = () => {
    if (selectedRound <= 0 || selectedRoundBoards.length === 0) {
      window.alert('No pairings to export for this round.');
      return;
    }
    openPrintWindow(
      buildChessPairingsPdfHtml({
        title: tournament.name,
        sectionName: section?.name ?? 'Section',
        roundNumber: selectedRound,
        matches: selectedRoundBoards,
        scoreByPlayerId,
      }),
    );
  };

  const exportStandingsPdf = () => {
    if (standings.length === 0) {
      window.alert('No standings to export for this section.');
      return;
    }
    openPrintWindow(
      buildChessStandingsPdfHtml({
        title: tournament.name,
        sectionName: section?.name ?? 'Section',
        rows: standings,
        roundCount,
      }),
    );
  };

  const toolbarButtons = (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-9"
        onClick={() => setPanelView((v) => (v === 'results' ? 'boards' : 'results'))}
      >
        {panelView === 'results' ? (
          <>
            <LayoutGrid className="h-4 w-4 mr-1.5" />
            Rounds
          </>
        ) : (
          <>
            <Trophy className="h-4 w-4 mr-1.5" />
            Results
          </>
        )}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-9"
        disabled={
          panelView === 'results'
            ? standings.length === 0
            : selectedRound <= 0 || selectedRoundBoards.length === 0
        }
        onClick={panelView === 'results' ? exportStandingsPdf : exportPairingsPdf}
      >
        <FileDown className="h-4 w-4 mr-1.5" />
        Export PDF
      </Button>
    </>
  );

  const toolbar: ReactNode = toolbarContainer
    ? createPortal(toolbarButtons, toolbarContainer)
    : (
        <div className="flex flex-wrap items-center gap-2">{toolbarButtons}</div>
      );

  return (
    <div className="space-y-4">
      {!hideSectionPicker && (
        <div className="flex flex-wrap gap-2">
          {visibleSections.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSectionId(s.id)}
              className={cn(
                'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                sectionId === s.id
                  ? 'bg-foreground text-background'
                  : 'bg-card hover:bg-muted',
              )}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      {toolbarContainer ? toolbar : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {panelView === 'results'
            ? 'Standings'
            : selectedRound > 0
              ? `Round ${selectedRound} boards`
              : 'Boards'}
        </h3>
        {!toolbarContainer ? toolbar : null}
      </div>

      {panelView === 'results' ? (
        <ChessStandingsTable rows={standings} roundCount={roundCount} />
      ) : (
        <>
          {roundNumbers.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {roundNumbers.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => {
                    setSelectedRound(n);
                    setRoundTouched(true);
                  }}
                  className={cn(
                    'h-9 min-w-9 rounded-lg border px-3 text-sm font-semibold tabular-nums transition-colors',
                    selectedRound === n
                      ? 'bg-foreground text-background border-foreground'
                      : 'bg-card hover:bg-muted',
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No published rounds yet. Pair and approve a round above to enter results here.
            </p>
          )}

          <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
            <div className="flex rounded-lg border p-0.5 bg-muted/40 w-full sm:w-auto">
              {(
                [
                  ['all', 'All boards'],
                  ['pending', 'Pending'],
                  ['completed', 'Completed'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilter(value)}
                  className={cn(
                    'flex-1 sm:flex-none rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                    filter === value
                      ? 'bg-card shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-1 gap-2">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Find player / board…"
                className="h-9"
              />
              {nextPending && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 shrink-0"
                  onClick={() => {
                    setFilter('pending');
                    document
                      .getElementById(`chess-board-${nextPending.id}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }}
                >
                  Next pending ↓
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-3">
            {roundMatches.map((m) => (
              <div key={m.id} id={`chess-board-${m.id}`}>
                <BoardCard
                  match={m}
                  disabled={!canScore}
                  photoByPlayerId={photoByPlayerId}
                  scoreByPlayerId={scoreByPlayerId}
                  onSave={(result) => handleSave(m, result)}
                />
              </div>
            ))}
            {selectedRound > 0 && roundMatches.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-8">
                No boards match this filter for round {selectedRound}.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
