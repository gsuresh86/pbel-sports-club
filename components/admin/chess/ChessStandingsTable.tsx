'use client';

import type { ChessStandingComputed } from '@/lib/chess/standings';
import { formatPoints } from '@/lib/chess/standings';
import { cn } from '@/lib/utils';

interface ChessStandingsTableProps {
  rows: ChessStandingComputed[];
  roundCount: number;
  className?: string;
  /** Compact cells for print/PDF. */
  dense?: boolean;
}

/** Shared tied-rank display like "1-2" when points (and primary order) match. */
function displayPos(rows: ChessStandingComputed[], index: number): string {
  const row = rows[index];
  let start = index;
  let end = index;
  while (start > 0 && rows[start - 1].points === row.points) start--;
  while (end < rows.length - 1 && rows[end + 1].points === row.points) end++;
  if (start === end) return String(row.rank);
  return `${rows[start].rank}-${rows[end].rank}`;
}

export function ChessStandingsTable({
  rows,
  roundCount,
  className,
  dense,
}: ChessStandingsTableProps) {
  const rounds = Math.max(roundCount, rows[0]?.roundResults.length ?? 0, 0);
  const pad = dense ? 'p-1.5' : 'p-2';

  return (
    <div className={cn('overflow-x-auto rounded-lg border', className)}>
      <table className={cn('w-full text-sm', dense ? 'min-w-[520px]' : 'min-w-[640px]')}>
        <thead className="bg-muted/50">
          <tr>
            <th className={cn(pad, 'text-left')}>Pos</th>
            <th className={cn(pad, 'text-left')}>Name</th>
            <th className={cn(pad, 'text-right')}>Points</th>
            <th className={cn(pad, 'text-right')}>Rating</th>
            {Array.from({ length: rounds }, (_, i) => (
              <th key={i} className={cn(pad, 'text-center whitespace-nowrap')}>
                Rnd #{i + 1}
              </th>
            ))}
            <th className={cn(pad, 'text-right')}>BH</th>
            <th className={cn(pad, 'text-right')}>BH-C1</th>
            <th className={cn(pad, 'text-right')}>SB</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.playerId} className="border-t">
              <td className={cn(pad, 'tabular-nums text-muted-foreground')}>
                {displayPos(rows, index)}
              </td>
              <td className={cn(pad, 'font-medium')}>{row.name}</td>
              <td className={cn(pad, 'text-right tabular-nums font-semibold')}>
                {formatPoints(row.points)}
              </td>
              <td className={cn(pad, 'text-right tabular-nums text-muted-foreground')}>
                {row.rating ?? '—'}
              </td>
              {Array.from({ length: rounds }, (_, i) => (
                <td
                  key={i}
                  className={cn(pad, 'text-center tabular-nums text-xs sm:text-sm font-medium')}
                >
                  {row.roundResults[i] || '—'}
                </td>
              ))}
              <td className={cn(pad, 'text-right tabular-nums')}>{formatPoints(row.buchholz)}</td>
              <td className={cn(pad, 'text-right tabular-nums')}>
                {formatPoints(row.buchholzCut1)}
              </td>
              <td className={cn(pad, 'text-right tabular-nums')}>
                {formatPoints(row.sonnebornBerger)}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td
                colSpan={4 + rounds + 3}
                className="p-4 text-center text-muted-foreground"
              >
                No standings yet for this section.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function buildChessStandingsPdfHtml(opts: {
  title: string;
  sectionName: string;
  rows: ChessStandingComputed[];
  roundCount: number;
}): string {
  const { title, sectionName, rows, roundCount } = opts;
  const rounds = Math.max(roundCount, rows[0]?.roundResults.length ?? 0, 0);
  const heads = [
    'Pos',
    'Name',
    'Points',
    'Rating',
    ...Array.from({ length: rounds }, (_, i) => `Rnd #${i + 1}`),
    'BH',
    'BH-C1',
    'SB',
  ];
  const body = rows
    .map((row, index) => {
      const pos = displayPos(rows, index);
      const cells = [
        pos,
        row.name,
        formatPoints(row.points),
        row.rating != null ? String(row.rating) : '—',
        ...Array.from({ length: rounds }, (_, i) => row.roundResults[i] || '—'),
        formatPoints(row.buchholz),
        formatPoints(row.buchholzCut1),
        formatPoints(row.sonnebornBerger),
      ];
      return `<tr>${cells.map((c) => `<td>${String(c).replace(/</g, '&lt;')}</td>`).join('')}</tr>`;
    })
    .join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${title} — Standings</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#111}
  h1{font-size:18px;margin:0 0 4px} p{margin:0 0 16px;color:#555;font-size:12px}
  table{width:100%;border-collapse:collapse;font-size:11px}
  th,td{border:1px solid #ddd;padding:5px 6px;text-align:left}
  th{background:#f5f5f5;font-weight:600}
  td:nth-child(n+3){text-align:center}
  @media print{body{padding:0} @page{margin:10mm}}
</style></head><body>
<h1>${title.replace(/</g, '&lt;')}</h1>
<p>${sectionName.replace(/</g, '&lt;')} · ${rows.length} player${rows.length === 1 ? '' : 's'} · printed ${new Date().toLocaleString('en-IN')}</p>
<table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
<tbody>${body || `<tr><td colspan="${heads.length}">No standings yet.</td></tr>`}</tbody></table>
<script>window.onload=function(){window.print()}</script>
</body></html>`;
}
