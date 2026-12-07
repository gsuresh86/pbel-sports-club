import { cn } from '@/lib/utils';

/** Standard chess king glyph used as a White / Black color marker. */
export function ChessColorIcon({
  color,
  className,
  title,
}: {
  color: 'white' | 'black';
  className?: string;
  title?: string;
}) {
  const label = title ?? (color === 'white' ? 'White' : 'Black');
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[15px] leading-none select-none',
        color === 'white'
          ? 'border-zinc-300 bg-white text-zinc-900 shadow-sm'
          : 'border-zinc-700 bg-zinc-900 text-white',
        className,
      )}
    >
      {color === 'white' ? '♔' : '♚'}
    </span>
  );
}
