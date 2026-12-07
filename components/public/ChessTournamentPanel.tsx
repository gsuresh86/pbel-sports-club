'use client';

import { useEffect, useMemo, useState } from 'react';
import { onSnapshot, orderBy, query } from 'firebase/firestore';
import type { ChessSection, Match, PublicPlayer, Tournament } from '@/types';
import { tournamentChessSectionsRef } from '@/lib/firestore-paths';
import { computeChessStandings } from '@/lib/chess/standings';
import { chessWinningSide, formatChessResult, resultToPoints } from '@/lib/chess/results';
import { cn } from '@/lib/utils';
import { ChessColorIcon } from '@/components/admin/chess/ChessColorIcon';
import { ChessPlayerAvatar } from '@/components/admin/chess/ChessPlayerAvatar';
import { ChessStandingsTable } from '@/components/admin/chess/ChessStandingsTable';

interface ChessTournamentPanelProps {
  tournament: Tournament;
  matches: Match[];
  publicPlayers: PublicPlayer[];
}

function isPendingBoard(match: Match): boolean {
  if (match.player2Id === 'bye' || match.chessResult === 'bye') return false;
  return !match.chessResult || match.chessResult === 'unplayed' || match.status === 'scheduled';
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

export function ChessTournamentPanel({
  tournament,
  matches,
  publicPlayers,
}: ChessTournamentPanelProps) {
  const [sections, setSections] = useState<ChessSection[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [selectedRound, setSelectedRound] = useState(0);
  const [roundTouched, setRoundTouched] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(
      query(tournamentChessSectionsRef(tournament.id), orderBy('sortOrder', 'asc')),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as ChessSection));
        setSections(list);
        if (!sectionId && list[0]) setSectionId(list[0].id);
      },
    );
    return () => unsub();
  }, [tournament.id, sectionId]);

  const section = sections.find((s) => s.id === sectionId);
  const sectionPlayers = publicPlayers.filter(
    (p) =>
      p.chessSectionId === sectionId ||
      (section && p.selectedCategory === `chess-${section.slug}`),
  );
  const photoByPlayerId = useMemo(() => {
    const map = new Map<string, string | undefined>();
    for (const p of publicPlayers) {
      map.set(p.id, p.profilePhotoUrl);
    }
    return map;
  }, [publicPlayers]);
  const sectionMatches = useMemo(
    () =>
      matches
        .filter((m) => m.sectionId === sectionId)
        .sort(
          (a, b) =>
            (b.roundNumber ?? 0) - (a.roundNumber ?? 0) ||
            (a.boardNumber ?? 0) - (b.boardNumber ?? 0),
        ),
    [matches, sectionId],
  );

  const roundNumbers = useMemo(
    () =>
      Array.from(
        new Set(sectionMatches.map((m) => m.roundNumber ?? 0).filter((n) => n > 0)),
      ).sort((a, b) => a - b),
    [sectionMatches],
  );

  const currentRound = useMemo(() => defaultRound(sectionMatches), [sectionMatches]);

  useEffect(() => {
    setRoundTouched(false);
  }, [sectionId]);

  useEffect(() => {
    if (roundTouched && roundNumbers.includes(selectedRound)) return;
    setSelectedRound(currentRound);
  }, [currentRound, roundNumbers, roundTouched, selectedRound]);

  const standings = useMemo(
    () =>
      computeChessStandings({
        players: sectionPlayers.map((p) => ({
          id: p.id,
          name: p.name,
          rating: p.chessRating,
          status: p.chessPlayerStatus,
        })),
        matches: sectionMatches,
        tiebreaks: tournament.chessTiebreaks,
      }),
    [sectionPlayers, sectionMatches, tournament.chessTiebreaks],
  );

  const roundCount = useMemo(
    () => sectionMatches.reduce((n, m) => Math.max(n, m.roundNumber ?? 0), 0),
    [sectionMatches],
  );

  const pairings = sectionMatches
    .filter((m) => m.roundNumber === selectedRound)
    .sort((a, b) => (a.boardNumber ?? 0) - (b.boardNumber ?? 0));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap gap-2">
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSectionId(s.id)}
            className={cn(
              'rounded-full border px-4 py-2 text-sm font-medium transition-colors',
              sectionId === s.id
                ? 'bg-foreground text-background'
                : 'bg-card hover:bg-muted',
            )}
          >
            {s.name}
          </button>
        ))}
      </div>

      <p className="text-sm text-muted-foreground">
        {tournament.chessFormat ?? 'swiss'} · {tournament.chessTimeControl || '—'}
        {currentRound > 0 ? ` · Current round ${currentRound}` : ''}
      </p>

      <section className="space-y-3">
        <h3 className="text-lg font-semibold">Standings</h3>
        <ChessStandingsTable rows={standings} roundCount={roundCount} />
        <p className="text-xs text-muted-foreground">
          Contact details and dates of birth are never shown on this page.
        </p>
      </section>

      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h3 className="text-lg font-semibold">Pairings</h3>
          {roundNumbers.length > 0 && (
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
                  R{n}
                </button>
              ))}
            </div>
          )}
        </div>

        <ul className="space-y-2">
          {pairings.map((m) => {
            const pts = resultToPoints(m.chessResult);
            const hasResult = !!m.chessResult && m.chessResult !== 'unplayed';
            const winner = hasResult ? chessWinningSide(m.chessResult) : null;
            const isDraw = m.chessResult === 'draw';
            const whiteId = m.whitePlayerId || m.player1Id;
            const whiteName = m.player1Id === whiteId ? m.player1Name : m.player2Name;
            const isBye = m.player2Id === 'bye';
            const blackId = isBye ? null : m.player1Id === whiteId ? m.player2Id : m.player1Id;
            const blackName = isBye
              ? 'Bye'
              : m.player1Id === whiteId
                ? m.player2Name
                : m.player1Name;
            const whitePhoto = photoByPlayerId.get(whiteId);
            const blackPhoto = blackId ? photoByPlayerId.get(blackId) : undefined;
            return (
              <li
                key={m.id}
                className="rounded-xl border bg-card p-4"
              >
                <div className="flex items-center justify-between gap-2 mb-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Board {String(m.boardNumber ?? '—').padStart(2, '0')}
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {formatChessResult(m.chessResult) || '…'}
                  </p>
                </div>
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                  <div
                    className={cn(
                      'min-w-0 text-left flex items-start gap-2 rounded-lg p-1.5 -m-1.5',
                      winner === 'white' && 'bg-emerald-500/15 ring-1 ring-emerald-500/40',
                      isDraw && 'bg-muted/60',
                      winner === 'black' && 'opacity-60',
                    )}
                  >
                    <ChessPlayerAvatar name={whiteName} photoUrl={whitePhoto} size="md" />
                    <div className="min-w-0">
                      <p
                        className={cn(
                          'font-medium truncate',
                          winner === 'white' && 'text-emerald-700 dark:text-emerald-400 font-semibold',
                        )}
                      >
                        {whiteName}
                        {winner === 'white' && (
                          <span className="ml-1.5 text-[10px] font-bold uppercase">Win</span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <ChessColorIcon color="white" className="h-3.5 w-3.5" />
                        White
                      </p>
                    </div>
                  </div>
                  <div className="text-center px-1">
                    {hasResult ? (
                      <p className="text-base font-bold tabular-nums whitespace-nowrap">
                        <span className={cn(winner === 'white' && 'text-emerald-700 dark:text-emerald-400')}>
                          {pts.white === 0.5 ? '½' : pts.white}
                        </span>
                        <span className="mx-1.5 text-muted-foreground font-normal">—</span>
                        <span className={cn(winner === 'black' && 'text-emerald-700 dark:text-emerald-400')}>
                          {pts.black === 0.5 ? '½' : pts.black}
                        </span>
                      </p>
                    ) : (
                      <span className="text-sm text-muted-foreground">vs</span>
                    )}
                  </div>
                  <div
                    className={cn(
                      'min-w-0 text-right flex items-start justify-end gap-2 rounded-lg p-1.5 -m-1.5',
                      winner === 'black' && 'bg-emerald-500/15 ring-1 ring-emerald-500/40',
                      isDraw && 'bg-muted/60',
                      winner === 'white' && 'opacity-60',
                    )}
                  >
                    <div className="min-w-0">
                      <p
                        className={cn(
                          'font-medium truncate',
                          winner === 'black' && 'text-emerald-700 dark:text-emerald-400 font-semibold',
                        )}
                      >
                        {winner === 'black' && (
                          <span className="mr-1.5 text-[10px] font-bold uppercase">Win</span>
                        )}
                        {blackName}
                      </p>
                      <p className="text-xs text-muted-foreground flex items-center justify-end gap-1">
                        Black
                        <ChessColorIcon color="black" className="h-3.5 w-3.5" />
                      </p>
                    </div>
                    <ChessPlayerAvatar name={blackName} photoUrl={blackPhoto} size="md" />
                  </div>
                </div>
              </li>
            );
          })}
          {selectedRound > 0 && pairings.length === 0 && (
            <li className="text-sm text-muted-foreground">No pairings for this round.</li>
          )}
          {selectedRound === 0 && (
            <li className="text-sm text-muted-foreground">No published pairings yet.</li>
          )}
        </ul>
      </section>

      <section className="space-y-3">
        <h3 className="text-lg font-semibold">Players</h3>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {sectionPlayers.map((p) => (
            <li key={p.id} className="flex items-center gap-2.5 rounded-lg border bg-card px-3 py-2 text-sm">
              <ChessPlayerAvatar name={p.name} photoUrl={p.profilePhotoUrl} />
              <div className="min-w-0">
                <span className="font-medium">{p.name}</span>
                {p.chessRating != null && (
                  <span className="ml-2 text-muted-foreground">({p.chessRating})</span>
                )}
                {p.schoolOrClub && (
                  <span className="block text-xs text-muted-foreground">{p.schoolOrClub}</span>
                )}
              </div>
            </li>
          ))}
          {sectionPlayers.length === 0 && (
            <li className="text-sm text-muted-foreground">No players listed yet.</li>
          )}
        </ul>
      </section>
    </div>
  );
}
