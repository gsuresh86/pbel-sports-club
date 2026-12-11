/**
 * Illustrative "Round 4 pairings" card for the homepage chess spotlight.
 * Pure CSS animation (knight hop + staggered results); respects reduced motion
 * via the `.chess-*` rules in globals.css.
 */

const PAIRINGS = [
  { board: 1, white: 'Aarav K.', whitePts: '3', black: 'Meera S.', blackPts: '3', result: '1–0' },
  { board: 2, white: 'Rohan P.', whitePts: '2½', black: 'Isha R.', blackPts: '2½', result: '½–½' },
  { board: 3, white: 'Kabir M.', whitePts: '2', black: 'Anu V.', blackPts: '2', result: '0–1' },
  { board: 4, white: 'Dev T.', whitePts: '2', black: 'Bye', blackPts: '', result: '1–0' },
];

export function ChessPairingPreview() {
  return (
    <div className="relative">
      <div
        aria-hidden
        className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-violet-500/20 via-fuchsia-500/10 to-transparent blur-2xl"
      />
      <div className="relative bg-card border border-violet-500/30 rounded-3xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-violet-600 dark:text-violet-400">
              Swiss · Round 4 of 7
            </p>
            <p className="text-sm font-black text-foreground">Community Rapid Open</p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-full">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Live
          </span>
        </div>

        <div className="grid sm:grid-cols-[minmax(0,9rem)_1fr] gap-5 p-5">
          {/* Mini board with a hopping knight */}
          <div
            aria-hidden
            className="relative mx-auto w-36 sm:w-full aspect-square rounded-lg overflow-hidden ring-1 ring-border grid grid-cols-8"
          >
            {Array.from({ length: 64 }, (_, i) => {
              const dark = (Math.floor(i / 8) + (i % 8)) % 2 === 1;
              return (
                <div
                  key={i}
                  className={dark ? 'bg-violet-400' : 'bg-violet-100'}
                />
              );
            })}
            <span
              className="chess-knight-hop absolute w-[12.5%] h-[12.5%] flex items-center justify-center text-slate-900 text-[0.95rem] sm:text-lg leading-none drop-shadow-[0_1px_0_rgba(255,255,255,0.6)]"
              style={{ left: '75%', top: '87.5%' }}
            >
              ♘
            </span>
            <span
              className="absolute w-[12.5%] h-[12.5%] flex items-center justify-center text-slate-900 text-[0.95rem] sm:text-lg leading-none drop-shadow-[0_1px_0_rgba(255,255,255,0.6)]"
              style={{ left: '50%', top: '0%' }}
            >
              ♚
            </span>
            <span
              className="absolute w-[12.5%] h-[12.5%] flex items-center justify-center text-slate-900 text-[0.95rem] sm:text-lg leading-none drop-shadow-[0_1px_0_rgba(255,255,255,0.6)]"
              style={{ left: '50%', top: '87.5%' }}
            >
              ♔
            </span>
          </div>

          {/* Pairings */}
          <ul className="space-y-2" aria-label="Sample round pairings">
            {PAIRINGS.map((p, i) => (
              <li
                key={p.board}
                className="grid grid-cols-[1.25rem_minmax(0,1fr)_1.75rem_auto_1.75rem_minmax(0,1fr)] items-center gap-1.5 text-xs sm:text-sm bg-muted/60 border border-border rounded-xl px-3 py-2"
              >
                <span className="font-black text-muted-foreground">{p.board}</span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2.5 h-2.5 shrink-0 rounded-sm bg-white border border-slate-400" />
                  <span className="truncate font-semibold text-foreground">{p.white}</span>
                </span>
                <span className="text-center tabular-nums text-[11px] font-bold text-muted-foreground">
                  {p.whitePts}
                </span>
                <span
                  className="chess-result-in font-black tabular-nums text-violet-700 dark:text-violet-300 px-1 text-center"
                  style={{ animationDelay: `${600 + i * 450}ms` }}
                >
                  {p.result}
                </span>
                <span className="text-center tabular-nums text-[11px] font-bold text-muted-foreground">
                  {p.blackPts || '—'}
                </span>
                <span className="flex items-center justify-end gap-1.5 min-w-0">
                  <span
                    className={`truncate font-semibold ${p.black === 'Bye' ? 'italic text-muted-foreground' : 'text-foreground'}`}
                  >
                    {p.black}
                  </span>
                  {p.black !== 'Bye' && (
                    <span className="w-2.5 h-2.5 shrink-0 rounded-sm bg-slate-900 border border-slate-400" />
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-5 pb-5 text-[11px] font-semibold text-muted-foreground">
          {['Colour balanced', 'Auto bye', 'Buchholz · SB tiebreaks', 'PDF pairing sheet'].map((t) => (
            <span key={t} className="bg-muted border border-border px-2.5 py-1 rounded-full">
              {t}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
