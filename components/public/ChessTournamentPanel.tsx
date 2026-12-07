'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { onSnapshot, orderBy, query } from 'firebase/firestore';
import type { ChessSection, Match, PublicPlayer, Tournament } from '@/types';
import { tournamentChessSectionsRef } from '@/lib/firestore-paths';
import { computeChessStandings, formatPoints } from '@/lib/chess/standings';
import { formatChessResult } from '@/lib/chess/results';
import { cn } from '@/lib/utils';

interface ChessTournamentPanelProps {
  tournament: Tournament;
  matches: Match[];
  publicPlayers: PublicPlayer[];
}

export function ChessTournamentPanel({
  tournament,
  matches,
  publicPlayers,
}: ChessTournamentPanelProps) {
  const [sections, setSections] = useState<ChessSection[]>([]);
  const [sectionId, setSectionId] = useState('');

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
  const sectionMatches = matches
    .filter((m) => m.sectionId === sectionId)
    .sort(
      (a, b) =>
        (b.roundNumber ?? 0) - (a.roundNumber ?? 0) ||
        (a.boardNumber ?? 0) - (b.boardNumber ?? 0),
    );

  const currentRound = sectionMatches.reduce(
    (max, m) => Math.max(max, m.roundNumber ?? 0),
    0,
  );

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

  const pairings = sectionMatches.filter((m) => m.roundNumber === currentRound);

  return (
    <div className="space-y-6">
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

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {tournament.chessFormat ?? 'swiss'} · {tournament.chessTimeControl || '—'} · Round{' '}
          {currentRound || '—'}
        </p>
        <Link
          href={`/tournament/${tournament.id}/my-pairing`}
          className="text-sm font-medium text-amber-700 dark:text-amber-400 hover:underline"
        >
          My pairing (signed-in players)
        </Link>
      </div>

      <section className="space-y-3">
        <h3 className="text-lg font-semibold">Pairings</h3>
        <ul className="space-y-2">
          {pairings.map((m) => (
            <li
              key={m.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border bg-card p-4"
            >
              <div>
                <p className="text-xs text-muted-foreground">Board {m.boardNumber}</p>
                <p className="font-medium">
                  <span className="text-muted-foreground text-xs mr-1">W</span>
                  {m.player1Name}
                  <span className="mx-2 text-muted-foreground">vs</span>
                  <span className="text-muted-foreground text-xs mr-1">B</span>
                  {m.player2Name}
                </p>
              </div>
              <p className="text-lg font-semibold tabular-nums">
                {formatChessResult(m.chessResult) || '…'}
              </p>
            </li>
          ))}
          {pairings.length === 0 && (
            <li className="text-sm text-muted-foreground">No published pairings yet.</li>
          )}
        </ul>
      </section>

      <section className="space-y-3">
        <h3 className="text-lg font-semibold">Standings</h3>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm min-w-[560px]">
            <thead className="bg-muted/60">
              <tr>
                <th className="p-3 text-left">#</th>
                <th className="p-3 text-left">Player</th>
                <th className="p-3 text-right">Pts</th>
                <th className="p-3 text-right">BH</th>
                <th className="p-3 text-right">SB</th>
                <th className="p-3 text-left">Rounds</th>
              </tr>
            </thead>
            <tbody>
              {standings.map((row) => (
                <tr key={row.playerId} className="border-t">
                  <td className="p-3">{row.rank}</td>
                  <td className="p-3 font-medium">{row.name}</td>
                  <td className="p-3 text-right tabular-nums">{formatPoints(row.points)}</td>
                  <td className="p-3 text-right tabular-nums">{formatPoints(row.buchholz)}</td>
                  <td className="p-3 text-right tabular-nums">
                    {formatPoints(row.sonnebornBerger)}
                  </td>
                  <td className="p-3 text-xs text-muted-foreground">
                    {row.roundResults.join(' ')}
                  </td>
                </tr>
              ))}
              {standings.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-4 text-center text-muted-foreground">
                    Standings appear after results are entered.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Contact details and dates of birth are never shown on this page.
        </p>
      </section>

      <section className="space-y-3">
        <h3 className="text-lg font-semibold">Players</h3>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {sectionPlayers.map((p) => (
            <li key={p.id} className="rounded-lg border bg-card px-3 py-2 text-sm">
              <span className="font-medium">{p.name}</span>
              {p.chessRating != null && (
                <span className="ml-2 text-muted-foreground">({p.chessRating})</span>
              )}
              {p.schoolOrClub && (
                <span className="block text-xs text-muted-foreground">{p.schoolOrClub}</span>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
