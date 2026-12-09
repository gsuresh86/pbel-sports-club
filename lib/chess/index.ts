export * from '@/lib/chess/results';
export * from '@/lib/chess/standings';
export * from '@/lib/chess/dutch';
export * from '@/lib/chess/berger';
export * from '@/lib/chess/team';

export const DEFAULT_CHESS_SECTIONS = [
  { name: 'Under 9', slug: 'under-9', category: 'chess-under-9' as const, sortOrder: 1 },
  { name: 'Under 13', slug: 'under-13', category: 'chess-under-13' as const, sortOrder: 2 },
  { name: 'Open', slug: 'open', category: 'chess-open' as const, sortOrder: 3 },
];

export const DEFAULT_CHESS_TOURNAMENT = {
  name: 'PBEL Chess Championship 2026',
  venue: 'PBEL City Club House',
  chessFormat: 'swiss' as const,
  chessRounds: 5,
  chessBoards: 4,
  chessTimeControl: '15+10',
  chessRuleset: 'FIDE-Dutch-C.04.3-2026',
  chessInitialColor: 'W' as const,
  chessTiebreaks: [
    'points',
    'buchholz',
    'buchholz-cut1',
    'sonneborn-berger',
    'wins',
    'name',
  ] as const,
};

export function isChessSport(sport: string | null | undefined): boolean {
  return sport === 'chess';
}
