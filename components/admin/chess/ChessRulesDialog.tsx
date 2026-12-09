'use client';

import { BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { CHESS_RULESET_LABEL } from '@/lib/chess/dutch';
import type { Tournament } from '@/types';

interface ChessRulesDialogProps {
  tournament?: Pick<
    Tournament,
    | 'chessRuleset'
    | 'chessFormat'
    | 'chessRounds'
    | 'chessTimeControl'
    | 'chessTiebreaks'
    | 'chessInitialColor'
  > | null;
  /** Optional trigger className overrides */
  triggerClassName?: string;
}

const TIEBREAK_LABELS: Record<string, string> = {
  points: 'Points',
  buchholz: 'Buchholz (BH)',
  'buchholz-cut1': 'Buchholz Cut-1 (BH-C1)',
  'sonneborn-berger': 'Sonneborn–Berger (SB)',
  wins: 'Number of wins',
  name: 'Name (alphabetical)',
};

export function ChessRulesDialog({ tournament, triggerClassName }: ChessRulesDialogProps) {
  const ruleset = tournament?.chessRuleset || CHESS_RULESET_LABEL;
  const format = tournament?.chessFormat || 'swiss';
  const rounds = tournament?.chessRounds;
  const timeControl = tournament?.chessTimeControl;
  const tiebreaks = tournament?.chessTiebreaks ?? [];
  const initialColor = tournament?.chessInitialColor ?? 'W';

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className={triggerClassName ?? 'h-9 w-9'}
          title="Pairing rules"
          aria-label="Show pairing rules"
        >
          <BookOpen className="h-4 w-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pairing rules</DialogTitle>
          <DialogDescription>
            Rules applied by TourneyCraft when generating and colouring boards for this event.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-muted-foreground">Ruleset</dt>
            <dd className="font-medium tabular-nums">{ruleset}</dd>
            <dt className="text-muted-foreground">System</dt>
            <dd className="font-medium">
              {format === 'round-robin'
                ? 'Berger round-robin'
                : format === 'team-swiss'
                  ? 'Team Swiss'
                  : 'FIDE Dutch Swiss (C.04.3)'}
            </dd>
            {rounds != null && (
              <>
                <dt className="text-muted-foreground">Rounds</dt>
                <dd className="font-medium">{rounds}</dd>
              </>
            )}
            {timeControl && (
              <>
                <dt className="text-muted-foreground">Time control</dt>
                <dd className="font-medium">{timeControl}</dd>
              </>
            )}
            {format !== 'round-robin' && (
              <>
                <dt className="text-muted-foreground">Initial colour</dt>
                <dd className="font-medium">
                  {initialColor === 'W' ? 'White' : 'Black'} (Art. 5.1 — odd TPN)
                </dd>
              </>
            )}
          </dl>

          {format !== 'round-robin' && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Absolute criteria</h3>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>
                  <span className="text-foreground font-medium">C1</span> — No rematches when a legal
                  alternative exists
                </li>
                <li>
                  <span className="text-foreground font-medium">C2</span> — A player who already had a
                  pairing-allocated bye (or unplayed full-point win) does not receive another
                </li>
                <li>
                  <span className="text-foreground font-medium">C3</span> — Non-topscorers with the same
                  absolute colour preference shall not meet
                </li>
                <li>
                  <span className="text-foreground font-medium">C5</span> — Bye goes to the lowest
                  eligible score group
                </li>
              </ul>
            </section>
          )}

          {format !== 'round-robin' && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Colour preference (Art. 1.7 / 5.2)</h3>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>
                  <span className="text-foreground font-medium">Absolute</span> — colour difference
                  beyond ±1, or the same colour in the last two played games
                </li>
                <li>
                  <span className="text-foreground font-medium">Strong</span> — colour difference ±1
                </li>
                <li>
                  <span className="text-foreground font-medium">Mild</span> — difference 0; alternate
                  the previous colour
                </li>
                <li>
                  Allocation order: grant both → stronger → alternate history → higher-ranked → odd
                  TPN gets initial colour (5.2.5)
                </li>
                <li>
                  Alternation is the <span className="text-foreground font-medium">mild</span> case
                  only — absolute/strong preferences override consecutive same-colour when due
                </li>
              </ul>
            </section>
          )}

          {format !== 'round-robin' && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Bracket search (Arts 3–4)</h3>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>Scoregroups top-down with moved-down players</li>
                <li>S1/S2 candidates via transpositions and resident exchanges</li>
                <li>Best candidate by C5 then quality criteria C6–C21 (float-aware)</li>
              </ul>
            </section>
          )}

          {tiebreaks.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Tie-break order</h3>
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                {tiebreaks.map((tb) => (
                  <li key={tb}>
                    <span className="text-foreground">{TIEBREAK_LABELS[tb] ?? tb}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="space-y-2 rounded-md border bg-muted/40 px-3 py-3">
            <h3 className="text-sm font-semibold">Official reference</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
              <dt>Source</dt>
              <dd className="text-foreground">
                FIDE Handbook — C. General Rules and Technical Recommendations for Tournaments /
                04. FIDE Swiss Rules /{' '}
                <span className="font-medium">C.04.3 FIDE (Dutch) System</span>
              </dd>
              <dt>Edition</dt>
              <dd className="text-foreground">
                Effective from 1 February 2026 (approved by the Council on 28 October 2025)
              </dd>
              <dt>URL</dt>
              <dd>
                <a
                  href="https://handbook.fide.com/chapter/C0403202602"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-foreground underline underline-offset-2 hover:text-foreground/80 break-all"
                >
                  https://handbook.fide.com/chapter/C0403202602
                </a>
              </dd>
              <dt>Terms</dt>
              <dd>
                <a
                  href="https://tec.fide.com/2025-fide-dutch-terms-and-definitions"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-foreground underline underline-offset-2 hover:text-foreground/80 break-all"
                >
                  FIDE Dutch terms and definitions
                </a>
              </dd>
            </dl>
            <p className="text-xs text-muted-foreground pt-1 border-t border-border/60">
              TourneyCraft uses an in-house TypeScript adaptation of this chapter —{' '}
              <span className="text-foreground font-medium">not FIDE-certified</span> and not
              bit-for-bit identical to JA / bbpPairings. The handbook text is the controlling rules
              source.
            </p>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
