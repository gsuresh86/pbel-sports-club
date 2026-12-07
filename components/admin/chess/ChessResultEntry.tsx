'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { ChessResult, Match } from '@/types';
import { CHESS_RESULT_OPTIONS, formatChessResult } from '@/lib/chess/results';
import { cn } from '@/lib/utils';
import { ChessColorIcon } from '@/components/admin/chess/ChessColorIcon';

interface ChessResultEntryProps {
  match: Match;
  whiteName: string;
  blackName: string | null;
  disabled?: boolean;
  onSave: (result: ChessResult, tiebreakWinnerId?: string | null) => Promise<void>;
}

export function ChessResultEntry({
  match,
  whiteName,
  blackName,
  disabled,
  onSave,
}: ChessResultEntryProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isBye = match.player2Id === 'bye' || match.chessResult === 'bye';
  const isKnockout = !!match.knockoutType;

  const handle = async (result: ChessResult, tiebreakWinnerId?: string | null) => {
    setSaving(true);
    setError(null);
    try {
      await onSave(result, tiebreakWinnerId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save result');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border bg-card p-4 text-center">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">Board {match.boardNumber ?? '—'}</p>
        <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <ChessColorIcon color="white" className="mt-1" />
            <div className="min-w-0 text-left">
              <p className="text-xs text-muted-foreground">White</p>
              <p className="text-lg font-semibold truncate">{whiteName}</p>
            </div>
          </div>
          <div className="text-2xl font-bold tabular-nums">
            {formatChessResult(match.chessResult) || 'vs'}
          </div>
          <div className="flex items-start justify-end gap-2 min-w-0">
            <div className="min-w-0 text-right">
              <p className="text-xs text-muted-foreground">Black</p>
              <p className="text-lg font-semibold truncate">{blackName ?? 'Bye'}</p>
            </div>
            <ChessColorIcon color="black" className="mt-1" />
          </div>
        </div>
      </div>

      {isBye ? (
        <p className="text-sm text-muted-foreground text-center">Bye already awarded (1 point).</p>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <Label className="text-sm">Enter result</Label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Button
              type="button"
              size="lg"
              className="h-16 text-base"
              disabled={disabled || saving}
              onClick={() => handle('white-win')}
            >
              1–0 White
            </Button>
            <Button
              type="button"
              size="lg"
              variant="secondary"
              className="h-16 text-base"
              disabled={disabled || saving}
              onClick={() => handle('draw')}
            >
              ½–½ Draw
            </Button>
            <Button
              type="button"
              size="lg"
              className="h-16 text-base"
              disabled={disabled || saving}
              onClick={() => handle('black-win')}
            >
              0–1 Black
            </Button>
          </div>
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
          {isKnockout && match.chessResult === 'draw' && !match.tiebreakWinnerId && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
              <p className="text-sm font-medium">Knockout draw — choose who advances</p>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={saving}
                  onClick={() => handle('draw', match.whitePlayerId || match.player1Id)}
                >
                  {whiteName} advances
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={saving || !match.player2Id}
                  onClick={() => handle('draw', match.player2Id)}
                >
                  {blackName} advances
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {error && <p className={cn('text-sm text-destructive')}>{error}</p>}
    </div>
  );
}
