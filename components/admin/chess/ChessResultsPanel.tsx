'use client';

import { useEffect, useMemo, useState } from 'react';
import { onSnapshot, orderBy, query } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ChessSection, Match, Registration, Tournament } from '@/types';
import { canAccessChessSection } from '@/lib/chess/operations';
import { computeChessStandings } from '@/lib/chess/standings';
import { tournamentChessSectionsRef } from '@/lib/firestore-paths';
import { useAuth } from '@/contexts/AuthContext';
import { RefreshCw, FileDown } from 'lucide-react';
import {
  ChessStandingsTable,
  buildChessStandingsPdfHtml,
} from '@/components/admin/chess/ChessStandingsTable';
import { cn } from '@/lib/utils';

interface ChessResultsPanelProps {
  tournament: Tournament;
  registrations: Registration[];
  matches: Match[];
  onRefresh: () => void;
  refreshing?: boolean;
}

export function ChessResultsPanel({
  tournament,
  registrations,
  matches,
  onRefresh,
  refreshing,
}: ChessResultsPanelProps) {
  const { user } = useAuth();
  const [sections, setSections] = useState<ChessSection[]>([]);
  const [sectionId, setSectionId] = useState('');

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
        setSections(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ChessSection)));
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

  const section = visibleSections.find((s) => s.id === sectionId);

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

  const sectionMatches = useMemo(
    () => matches.filter((m) => m.sectionId === sectionId),
    [matches, sectionId],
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

  const exportPdf = () => {
    const html = buildChessStandingsPdfHtml({
      title: tournament.name,
      sectionName: section?.name ?? 'Section',
      rows: standings,
      roundCount,
    });
    const win = window.open('', '_blank');
    if (!win) {
      window.alert('Allow popups to open the print / PDF view.');
      return;
    }
    win.document.write(html);
    win.document.close();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h3 className="text-base font-semibold sm:text-lg">Standings</h3>
          <p className="text-xs text-muted-foreground sm:text-sm">
            One table per section — round results as columns
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={sectionId} onValueChange={setSectionId}>
            <SelectTrigger className="w-[180px] h-9">
              <SelectValue placeholder="Section" />
            </SelectTrigger>
            <SelectContent>
              {visibleSections.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-9 w-9"
            title="Refresh"
            aria-label="Refresh standings"
            onClick={onRefresh}
            disabled={refreshing}
          >
            <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-9" onClick={exportPdf}>
            <FileDown className="h-4 w-4 mr-1.5" />
            Export PDF
          </Button>
        </div>
      </div>

      <ChessStandingsTable rows={standings} roundCount={roundCount} />
    </div>
  );
}
