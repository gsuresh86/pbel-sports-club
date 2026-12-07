'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/hooks/use-permissions';
import { canAccessTournamentConsole, isFullTournamentAdmin } from '@/lib/permissions';
import { updateDoc, setDoc, deleteDoc, deleteField } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  tournamentLiveScoreRef,
  tournamentMatchRef,
  adminMatchScorePath,
} from '@/lib/firestore-paths';
import {
  useTournament,
  useTournamentRegistrations,
  useTournamentMatches,
  useTournamentTeams,
  useTournamentPools,
  useInvalidateTournament,
} from '@/hooks/use-tournament-queries';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePickerInput, DateTimePickerInput } from '@/components/ui/date-picker-input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AdminListCard,
  adminDangerIconButtonClass,
  adminFilterInputClass,
  adminFilterSelectClass,
  adminIconButtonClass,
  adminPillBadgeClass,
  adminTableCellClass,
  adminTableCellFirstClass,
  adminTableCellLastClass,
  adminTableHeadClass,
  adminTableHeadFirstClass,
  adminTableHeadLastClass,
  adminTableHeadRowClass,
  adminTableRowClass,
} from '@/components/admin/admin-list-table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Match } from '@/types';
import type { CategoryType } from '@/types';
import { scoreboardPath } from '@/lib/tournament-banner';
import { useAlertDialog } from '@/components/ui/alert-dialog-component';
import GenerateMatchesPanel from '@/components/GenerateMatchesPanel';
import TeamMatchLineupDialog from '@/components/TeamMatchLineupDialog';
import { ChessOpsPanel } from '@/components/admin/chess/ChessOpsPanel';
import { isChessSport } from '@/lib/chess';
import { canAccessChessSection } from '@/lib/chess/operations';
import { formatChessResult } from '@/lib/chess/results';
import {
  isTeamTieMatch,
  isRubberMatch,
  countRubbersWon,
  sportUsesRubberLineup,
} from '@/lib/teamMatchRubbers';
import { isTeamCategory } from '@/lib/poolStandings';
import { getFormatLabel, MATCH_FORMAT_SELECT_OPTIONS, resolveMatchFormat, type MatchFormat } from '@/lib/match-scoring';
import {
  getKnockoutSlotMembers,
  bracketSlotDisplayLabel,
  getMatchKnockoutType,
  KNOCKOUT_ROUNDS,
  KNOCKOUT_ROUND_LABELS,
  type KnockoutRound,
  getKnockoutPropagationUpdates,
  resolveKnockoutBracketSide,
  resolveKnockoutMatchDisplayNames,
  type BracketSlotMember,
} from '@/lib/knockoutBracket';
import {
  getIplPlayoffSlotMembers,
  isIplPlayoffRound,
  normalizeIplPlayoffRound,
} from '@/lib/iplPlayoff';
import {
  categoriesMatch,
  categoryAssignmentIds,
  uniqueCategoryPlayers,
} from '@/lib/categoryLabels';
import { cn, formatMatchSideLabel, getMatchLiveDisplayNames } from '@/lib/utils';
import {
  Activity, ArrowDown, ArrowUp, ArrowUpDown,
  CheckCircle, ChevronDown, Download, Edit, FileDown, FilterX, Monitor, Play, Printer, Search, Swords, Trash2, X, ClipboardList, ExternalLink,
} from 'lucide-react';
import Link from 'next/link';

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function csvEscape(value: string | number | null | undefined): string {
  const s = value == null ? '' : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

const MATCH_FORMAT_ORDER: MatchFormat[] = [
  'single-set-11',
  'single-set',
  'single-set-30',
  'best-of-3-11pt',
  'best-of-3-15pt',
  'best-of-5-11pt',
  'best-of-3',
];

function formatOrderIndex(format: MatchFormat): number {
  const index = MATCH_FORMAT_ORDER.indexOf(format);
  return index === -1 ? MATCH_FORMAT_ORDER.length : index;
}

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const toISTLocal = (date: Date) => new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 16);
const fromISTLocal = (value: string) => new Date(new Date(value + ':00Z').getTime() - IST_OFFSET_MS);

function getMatchStatusColor(status: string) {
  switch (status) {
    case 'completed': return 'bg-emerald-50 text-emerald-700 border-emerald-100';
    case 'live': return 'bg-rose-50 text-rose-700 border-rose-100';
    case 'scheduled': return 'bg-sky-50 text-sky-700 border-sky-100';
    case 'not-scheduled': return 'bg-slate-100 text-muted-foreground border-border';
    case 'cancelled': return 'bg-slate-100 text-muted-foreground border-border';
    case 'postponed': return 'bg-amber-50 text-amber-700 border-amber-100';
    default: return 'bg-slate-100 text-muted-foreground border-border';
  }
}

function getMatchStatusLabel(status: string) {
  return status === 'not-scheduled' ? 'Not scheduled' : status;
}

const MATCH_STATUSES: Match['status'][] = [
  'not-scheduled', 'scheduled', 'live', 'completed', 'cancelled', 'postponed',
];

function formatDate(date: Date) {
  return new Date(date).toLocaleString('en-IN', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function formatDateShort(date: Date) {
  return new Date(date).toLocaleString('en-IN', {
    day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

type SortKey = 'matchNumber' | 'round' | 'status' | 'scheduledTime';

type EditSideOption = { id: string; name: string; displayLabel: string };

function sortEditSideOptions(options: EditSideOption[]): EditSideOption[] {
  return [...options].sort((a, b) =>
    a.displayLabel.localeCompare(b.displayLabel, undefined, { sensitivity: 'base' }),
  );
}

function slotsToEditOptions(slots: BracketSlotMember[]): EditSideOption[] {
  return sortEditSideOptions(slots.map(s => ({
    id: s.id,
    name: s.slotLabel || s.name,
    displayLabel: bracketSlotDisplayLabel(s),
  })));
}

function withCurrentOption(options: EditSideOption[], id: string, name: string): EditSideOption[] {
  if (!id || options.some(o => o.id === id)) return options;
  return sortEditSideOptions([{ id, name, displayLabel: name }, ...options]);
}

function EditSideSelect({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  options: EditSideOption[];
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selected = options.find(option => option.id === value);
  const query = search.trim().toLocaleLowerCase();
  const filteredOptions = query
    ? options.filter(option => option.displayLabel.toLocaleLowerCase().includes(query))
    : options;

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setSearch('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full justify-between bg-card px-3 font-normal"
        >
          <span className="truncate text-left">
            {selected?.displayLabel ?? placeholder}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="z-[100] w-[var(--radix-popover-trigger-width)] p-0"
        align="start"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="border-b border-border p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${placeholder.toLocaleLowerCase()}…`}
              className="h-8 pl-8 text-xs"
              autoFocus
            />
          </div>
        </div>
        <div className="max-h-60 overflow-y-auto p-1">
          {filteredOptions.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">No matches found.</p>
          ) : (
            filteredOptions.map(option => (
              <button
                key={option.id}
                type="button"
                className={cn(
                  'flex w-full rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground',
                  value === option.id && 'bg-accent text-accent-foreground',
                )}
                onClick={() => {
                  onChange(option.id);
                  setOpen(false);
                  setSearch('');
                }}
              >
                {option.displayLabel}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

async function applyKnockoutPropagation(
  tournamentId: string,
  completedMatch: Match,
  allMatches: Match[],
) {
  const updates = getKnockoutPropagationUpdates(completedMatch, allMatches);
  await Promise.all(
    updates.map(patch =>
      updateDoc(tournamentMatchRef(tournamentId, patch.matchId), {
        ...(patch.player1Id != null && { player1Id: patch.player1Id }),
        ...(patch.player1Name != null && { player1Name: patch.player1Name }),
        ...(patch.player2Id != null && { player2Id: patch.player2Id }),
        ...(patch.player2Name != null && { player2Name: patch.player2Name }),
        updatedAt: new Date(),
      }),
    ),
  );
}

function formatAdminMatchSideLabel(
  match: Match,
  side: 1 | 2,
  allMatches: Match[],
  regById: Map<string, { name?: string; partnerName?: string | null }>,
): string {
  const id = side === 1 ? match.player1Id : match.player2Id;
  const name = side === 1 ? match.player1Name : match.player2Name;
  const resolved = resolveKnockoutBracketSide(id, name, match, allMatches);
  if (resolved) return resolved;
  return formatMatchSideLabel(match, side, regById);
}

export default function MatchesPage() {
  const { user } = useAuth();
  const params = useParams();
  const router = useRouter();
  const tournamentId = params.id as string;
  const { canWriteMatches, canAccessRoute } = usePermissions(tournamentId);
  const isFullAdmin = !!user && isFullTournamentAdmin(user, tournamentId);
  const isMatchStaffOnly = !!user && canWriteMatches() && !isFullAdmin;
  const canRunMatches = canWriteMatches();
  const queriesEnabled =
    !!user &&
    canAccessTournamentConsole(user, tournamentId) &&
    canAccessRoute('matches') &&
    !!tournamentId;
  const { alert, AlertDialogComponent } = useAlertDialog();

  const { data: tournamentData } = useTournament(tournamentId, { enabled: queriesEnabled });
  const { data: registrationsData = [] } = useTournamentRegistrations(tournamentId, { enabled: queriesEnabled });
  const { data: matchesData = [] } = useTournamentMatches(tournamentId, { enabled: queriesEnabled });
  const { data: teamsData = [] } = useTournamentTeams(tournamentId, { enabled: queriesEnabled });
  const { data: poolsData = [] } = useTournamentPools(tournamentId, { enabled: queriesEnabled });
  const invalidateTournament = useInvalidateTournament();

  const tournament = tournamentData ?? null;
  const participants = registrationsData;
  const matches = matchesData;
  const teams = teamsData;

  const teamIds = new Set(teams.map(t => t.id));
  // Registration lookup so doubles matches can show both partners' first names
  const regById = new Map(participants.map(p => [p.id, p]));
  const poolNameToCategory = new Map(poolsData.map(p => [p.name, p.category]));
  const rubberMatches = matches.filter(isRubberMatch);
  const rubbersByParent = rubberMatches.reduce((map, rubber) => {
    const parentId = rubber.parentMatchId!;
    const list = map.get(parentId) ?? [];
    list.push(rubber);
    map.set(parentId, list);
    return map;
  }, new Map<string, Match[]>());
  for (const list of rubbersByParent.values()) {
    list.sort((a, b) => (a.rubberNumber ?? 0) - (b.rubberNumber ?? 0));
  }
  const topLevelMatches = matches.filter(m => !isRubberMatch(m));
  const totalMatches = topLevelMatches.length;

  const getMatchCategory = (match: Match) => match.category ?? poolNameToCategory.get(match.round);

  const getEditSideOptions = (match: Match): EditSideOption[] => {
    const category = getMatchCategory(match);
    const knockoutType = getMatchKnockoutType(match);
    if (knockoutType && knockoutType !== 'KO' && knockoutType !== 'PQ' && category) {
      const slots = getKnockoutSlotMembers(knockoutType, category as CategoryType, topLevelMatches);
      if (slots?.length) return slotsToEditOptions(slots);
    }
    if (isIplPlayoffRound(match.round)) {
      const normalized = normalizeIplPlayoffRound(match.round)!;
      if (normalized === 'Qualifier2' || normalized === 'F') {
        const slots = getIplPlayoffSlotMembers(normalized, category as CategoryType, topLevelMatches);
        if (slots?.length) return slotsToEditOptions(slots);
      }
    }
    if (category && isTeamCategory(category)) {
      return sortEditSideOptions(
        teams
          .filter(t => categoriesMatch(t.category, category))
          .map(t => ({ id: t.id, name: t.name, displayLabel: t.name })),
      );
    }
    const approvedParticipants = participants.filter(p => p.registrationStatus === 'approved');
    const eligibleParticipants = category
      ? uniqueCategoryPlayers(
          category,
          approvedParticipants,
          categoryAssignmentIds(category, teams, poolsData),
        )
      : approvedParticipants;
    return sortEditSideOptions(
      eligibleParticipants.map(p => ({ id: p.id, name: p.name, displayLabel: p.name })),
    );
  };

  const [search, setSearch] = useState('');
  const [roundFilter, setRoundFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [formatFilter, setFormatFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('scheduled');
  const [dateFilter, setDateFilter] = useState<string>('');

  const distinctRounds = Array.from(new Set(topLevelMatches.map(m => m.round))).sort();
  const distinctCategories = Array.from(
    new Set([
      ...poolsData.map(p => p.category).filter(Boolean),
      ...topLevelMatches.map(m => m.category).filter(Boolean),
    ]),
  ).sort() as string[];

  const distinctFormats = Array.from(
    new Set(topLevelMatches.map(m => resolveMatchFormat(m, tournament))),
  ).sort((a, b) => formatOrderIndex(a) - formatOrderIndex(b));

  const q = search.toLowerCase();
  const filteredMatches = topLevelMatches.filter(m => {
    if (
      tournament &&
      isChessSport(tournament.sport) &&
      m.sectionId &&
      !canAccessChessSection(user?.assignedChessSections, tournament.id, m.sectionId)
    ) {
      return false;
    }
    if (q) {
      const sideLabels = [
        formatAdminMatchSideLabel(m, 1, topLevelMatches, regById),
        formatAdminMatchSideLabel(m, 2, topLevelMatches, regById),
      ];
      if (![...sideLabels, m.round].some(s => s.toLowerCase().includes(q))) return false;
    }
    if (roundFilter !== 'all' && m.round !== roundFilter) return false;
    const matchCategory = m.category ?? poolNameToCategory.get(m.round);
    if (categoryFilter !== 'all' && matchCategory !== categoryFilter) return false;
    if (formatFilter !== 'all' && resolveMatchFormat(m, tournament) !== formatFilter) return false;
    if (statusFilter !== 'all' && m.status !== statusFilter) return false;
    if (dateFilter) {
      const matchDate = toISTLocal(new Date(m.scheduledTime)).slice(0, 10);
      if (matchDate !== dateFilter) return false;
    }
    return true;
  });

  const anyFilterActive = q || roundFilter !== 'all' || categoryFilter !== 'all' || formatFilter !== 'all' || statusFilter !== 'scheduled' || dateFilter;
  const clearFilters = () => { setSearch(''); setRoundFilter('all'); setCategoryFilter('all'); setFormatFilter('all'); setStatusFilter('scheduled'); setDateFilter(''); };

  // Sorting
  const [sortKey, setSortKey] = useState<SortKey>('scheduledTime');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('asc'); }
  };

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return <ArrowUpDown className="inline h-3 w-3 ml-1 opacity-40" />;
    return sortDir === 'asc'
      ? <ArrowUp className="inline h-3 w-3 ml-1" />
      : <ArrowDown className="inline h-3 w-3 ml-1" />;
  };

  const sortedMatches = [...filteredMatches].sort((a, b) => {
    let cmp = 0;
    switch (sortKey) {
      case 'matchNumber': cmp = String(a.matchNumber).localeCompare(String(b.matchNumber), undefined, { numeric: true }); break;
      case 'round': cmp = a.round.localeCompare(b.round); break;
      case 'status': cmp = a.status.localeCompare(b.status); break;
      case 'scheduledTime': {
        const tA = a.scheduledTime ? new Date(a.scheduledTime).getTime() : 0;
        const tB = b.scheduledTime ? new Date(b.scheduledTime).getTime() : 0;
        cmp = tA - tB;
        break;
      }
    }
    if (cmp === 0) cmp = String(a.matchNumber).localeCompare(String(b.matchNumber), undefined, { numeric: true });
    return sortDir === 'asc' ? cmp : -cmp;
  });

  // Multi-select
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<Match['status'] | ''>('');
  const [bulkWorking, setBulkWorking] = useState(false);

  const visibleIds = sortedMatches.map(m => m.id);
  const selectedVisible = visibleIds.filter(id => selectedIds.has(id));
  const allVisibleSelected = visibleIds.length > 0 && selectedVisible.length === visibleIds.length;

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleIds.forEach(id => next.delete(id));
      else visibleIds.forEach(id => next.add(id));
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const applyBulkStatus = async (status: Match['status']) => {
    if (selectedVisible.length === 0) return;
    setBulkWorking(true);
    try {
      await Promise.all(selectedVisible.map(id =>
        updateDoc(tournamentMatchRef(tournamentId, id), { status, updatedAt: new Date() })
      ));
      invalidateTournament(tournamentId);
      setBulkStatus('');
      clearSelection();
    } catch (e) {
      console.error(e);
      alert({ title: 'Error', description: 'Failed to update matches', variant: 'error' });
    } finally {
      setBulkWorking(false);
    }
  };

  const bulkDelete = async () => {
    if (selectedVisible.length === 0) return;
    if (!confirm(`Delete ${selectedVisible.length} selected match${selectedVisible.length === 1 ? '' : 'es'}? This cannot be undone.`)) return;
    setBulkWorking(true);
    try {
      await Promise.all(selectedVisible.map(id => deleteDoc(tournamentMatchRef(tournamentId, id))));
      invalidateTournament(tournamentId);
      clearSelection();
    } catch (e) {
      console.error(e);
      alert({ title: 'Error', description: 'Failed to delete matches', variant: 'error' });
    } finally {
      setBulkWorking(false);
    }
  };

  const [lineupMatch, setLineupMatch] = useState<Match | null>(null);
  const usesRubberLineup = sportUsesRubberLineup(tournament?.sport);
  const isRubberLineupMatch = (match: Match) =>
    usesRubberLineup && isTeamTieMatch(match, teamIds);

  // Match action handlers
  const handleStartMatch = async (match: Match) => {
    if (isRubberLineupMatch(match) && !match.rubbersGenerated) {
      setLineupMatch(match);
      return;
    }
    try {
      const resolvedMatch = {
        ...match,
        ...resolveKnockoutMatchDisplayNames(match, topLevelMatches),
      };
      const displayNames = getMatchLiveDisplayNames(resolvedMatch, regById);
      await updateDoc(tournamentMatchRef(tournamentId, match.id), { status: 'live', actualStartTime: new Date(), updatedAt: new Date() });
      await setDoc(tournamentLiveScoreRef(tournamentId, match.id), {
        matchId: match.id,
        tournamentId: match.tournamentId,
        ...displayNames,
        currentSet: 1,
        player1Sets: 0,
        player2Sets: 0,
        player1CurrentScore: 0,
        player2CurrentScore: 0,
        isLive: true,
        lastUpdated: new Date(),
      });
      invalidateTournament(tournamentId);
      if (!isRubberLineupMatch(match)) {
        router.push(adminMatchScorePath(match.id, tournamentId));
      }
    } catch (e) {
      console.error(e);
      alert({ title: 'Error', description: 'Failed to start match', variant: 'error' });
    }
  };

  const handleCompleteMatch = async (match: Match) => {
    const isTeamMatch = isRubberLineupMatch(match);
    let winner = match.winner ?? '';
    let p1Score = match.player1Score;
    let p2Score = match.player2Score;

    if (isTeamMatch) {
      const rubbers = rubbersByParent.get(match.id) ?? [];
      const { team1, team2 } = countRubbersWon(rubbers);
      if (team1 === team2 && !winner) {
        alert({ title: 'Tie', description: 'Rubber scores are tied. Use the match details page to override the winner.', variant: 'error' });
        return;
      }
      p1Score = team1;
      p2Score = team2;
      if (!winner) winner = team1 > team2 ? match.player1Name : match.player2Name;
    } else {
      if (!winner) {
        const p1 = match.player1Score ?? 0;
        const p2 = match.player2Score ?? 0;
        winner = p1 > p2 ? match.player1Name : p2 > p1 ? match.player2Name : '';
      }
    }

    const label = winner ? `Winner: ${winner}` : 'Winner not yet determined — you can set it from the match details page.';
    if (!confirm(`Complete this match?\n${label}`)) return;

    try {
      const completed: Match = {
        ...match,
        status: 'completed',
        ...(winner && { winner }),
        ...(p1Score !== undefined && { player1Score: p1Score }),
        ...(p2Score !== undefined && { player2Score: p2Score }),
      };
      await updateDoc(tournamentMatchRef(tournamentId, match.id), {
        status: 'completed',
        ...(winner && { winner }),
        ...(p1Score !== undefined && { player1Score: p1Score }),
        ...(p2Score !== undefined && { player2Score: p2Score }),
        actualEndTime: new Date(),
        updatedAt: new Date(),
      });
      await applyKnockoutPropagation(tournamentId, completed, topLevelMatches);
      invalidateTournament(tournamentId);
    } catch (e) {
      console.error(e);
      alert({ title: 'Error', description: 'Failed to complete match', variant: 'error' });
    }
  };

  const handleDeleteMatch = async (matchId: string) => {
    if (!confirm('Delete this match? This cannot be undone.')) return;
    try {
      await deleteDoc(tournamentMatchRef(tournamentId, matchId));
      invalidateTournament(tournamentId);
    } catch (e) {
      console.error(e);
      alert({ title: 'Error', description: 'Failed to delete match', variant: 'error' });
    }
  };

  const [editMatchOpen, setEditMatchOpen] = useState(false);
  const [editingMatch, setEditingMatch] = useState<Match | null>(null);
  const [editMatchForm, setEditMatchForm] = useState({
    round: '',
    knockoutType: 'none' as 'none' | KnockoutRound,
    matchNumber: '',
    player1Id: '',
    player2Id: '',
    scheduledTime: '',
    venue: '',
    court: '',
    referee: '',
    status: 'scheduled' as Match['status'],
    notes: '',
    matchFormat: 'best-of-3' as MatchFormat,
  });
  const [savingMatch, setSavingMatch] = useState(false);
  const [genDrawerOpen, setGenDrawerOpen] = useState(false);

  const openEditMatch = (match: Match) => {
    setEditingMatch(match);
    setEditMatchForm({
      round: match.round,
      knockoutType: getMatchKnockoutType(match) ?? 'none',
      matchNumber: String(match.matchNumber),
      player1Id: match.player1Id,
      player2Id: match.player2Id,
      scheduledTime: toISTLocal(new Date(match.scheduledTime)),
      venue: match.venue,
      court: match.court ?? '',
      referee: match.referee ?? '',
      status: match.status,
      notes: match.notes ?? '',
      matchFormat: (match as any).matchFormat ?? 'best-of-3',
    });
    setEditMatchOpen(true);
  };

  const saveEditMatch = async () => {
    if (!editingMatch) return;
    const category = getMatchCategory(editingMatch);
    const isTeamCat = category && isTeamCategory(category);
    const sideOptions = getEditSideOptions(editingMatch);
    const opts1 = withCurrentOption(sideOptions, editingMatch.player1Id, editingMatch.player1Name);
    const opts2 = withCurrentOption(sideOptions, editingMatch.player2Id, editingMatch.player2Name);
    const lookup1 = opts1.find(o => o.id === editMatchForm.player1Id);
    const lookup2 = opts2.find(o => o.id === editMatchForm.player2Id);
    if (!lookup1 || !lookup2) {
      alert({ title: 'Error', description: `Select valid ${isTeamCat ? 'teams' : 'players'}`, variant: 'error' });
      return;
    }
    setSavingMatch(true);
    try {
      await updateDoc(tournamentMatchRef(tournamentId, editingMatch.id), {
        round: editMatchForm.round,
        ...(editMatchForm.knockoutType !== 'none'
          ? { knockoutType: editMatchForm.knockoutType }
          : { knockoutType: deleteField() }),
        matchNumber: /^\d+$/.test(editMatchForm.matchNumber) ? parseInt(editMatchForm.matchNumber) : editMatchForm.matchNumber,
        player1Id: lookup1.id,
        player1Name: lookup1.name,
        player2Id: lookup2.id,
        player2Name: lookup2.name,
        scheduledTime: fromISTLocal(editMatchForm.scheduledTime),
        venue: editMatchForm.venue,
        court: editMatchForm.court || null,
        referee: editMatchForm.referee || null,
        status: editMatchForm.status,
        notes: editMatchForm.notes || null,
        matchFormat: editMatchForm.matchFormat,
        updatedAt: new Date(),
      });
      invalidateTournament(tournamentId);
      setEditMatchOpen(false);
    } catch (e) {
      console.error(e);
      alert({ title: 'Error', description: 'Failed to save match', variant: 'error' });
    } finally {
      setSavingMatch(false);
    }
  };

  if (!tournament) return null;

  const renderTeamTieScore = (match: Match) => {
    const rubbers = rubbersByParent.get(match.id) ?? [];
    if (rubbers.length === 0) return <span className="text-muted-foreground">—</span>;
    const { team1, team2 } = countRubbersWon(rubbers);
    return <span className="font-semibold">{team1}-{team2}</span>;
  };

  const renderLineupButton = (match: Match, compact = false) => {
    if (!isRubberLineupMatch(match) || !match.rubbersGenerated) return null;
    return (
      <Button
        size="sm"
        variant="outline"
        className={compact ? 'min-h-11 h-auto text-xs touch-manipulation' : 'h-7 px-2 text-xs touch-manipulation'}
        onClick={() => setLineupMatch(match)}
      >
        <ClipboardList className={compact ? 'h-3.5 w-3.5 mr-1' : 'h-3 w-3 mr-1'} />
        Edit Lineup
      </Button>
    );
  };

  // Reusable score display
  const renderScore = (match: Match) => {
    if (isChessSport(tournament?.sport) && match.chessResult) {
      return <span className="font-semibold tabular-nums">{formatChessResult(match.chessResult)}</span>;
    }
    if (isRubberLineupMatch(match)) return renderTeamTieScore(match);
    if (match.status === 'completed')
      return <span className="font-semibold">{match.player1Score ?? '-'}-{match.player2Score ?? '-'}</span>;
    if (match.status === 'live' && match.sets?.length)
      return <span className="text-green-600 text-xs">{match.sets.map(s => `${s.player1Score}-${s.player2Score}`).join(', ')}</span>;
    return <span className="text-muted-foreground">-</span>;
  };

  const isChess = !!tournament && isChessSport(tournament.sport);

  const exportMatchRows = sortedMatches.map((m) => {
    const side1 = formatAdminMatchSideLabel(m, 1, topLevelMatches, regById);
    const side2 = formatAdminMatchSideLabel(m, 2, topLevelMatches, regById);
    const score = isChessSport(tournament?.sport) && m.chessResult
      ? formatChessResult(m.chessResult)
      : m.status === 'completed' || m.status === 'live'
        ? `${m.player1Score ?? '-'}–${m.player2Score ?? '-'}`
        : '';
    const when = m.scheduledTime
      ? new Date(m.scheduledTime).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
      : '';
    return {
      matchNumber: m.matchNumber ?? '',
      round: m.round ?? '',
      board: m.boardNumber ?? '',
      side1,
      side2,
      score,
      status: getMatchStatusLabel(m.status),
      court: m.court ?? '',
      when,
      category: m.category ?? '',
    };
  });

  const exportMatchesCsv = () => {
    if (exportMatchRows.length === 0) {
      alert({ title: 'Nothing to export', description: 'No matches match the current filters.', variant: 'error' });
      return;
    }
    const headers = isChess
      ? ['Round', 'Board', 'White', 'Black', 'Result', 'Status', 'Court', 'Scheduled', 'Category']
      : ['Match #', 'Round', 'Player 1', 'Player 2', 'Score', 'Status', 'Court', 'Scheduled', 'Category'];
    const lines = [
      headers.join(','),
      ...exportMatchRows.map((r) =>
        (isChess
          ? [r.round, r.board, r.side1, r.side2, r.score, r.status, r.court, r.when, r.category]
          : [r.matchNumber, r.round, r.side1, r.side2, r.score, r.status, r.court, r.when, r.category]
        )
          .map(csvEscape)
          .join(','),
      ),
    ];
    const slug = (tournament?.name || tournamentId).replace(/[^\w.-]+/g, '-').toLowerCase();
    downloadBlob(`matches-${slug}.csv`, lines.join('\n'), 'text/csv;charset=utf-8');
  };

  const exportMatchesPdf = () => {
    if (exportMatchRows.length === 0) {
      alert({ title: 'Nothing to export', description: 'No matches match the current filters.', variant: 'error' });
      return;
    }
    const title = tournament?.name || 'Matches';
    const colHeads = isChess
      ? ['Round', 'Bd', 'White', 'Black', 'Result', 'Status', 'Court', 'Time']
      : ['#', 'Round', 'Player 1', 'Player 2', 'Score', 'Status', 'Court', 'Time'];
    const rowsHtml = exportMatchRows
      .map((r) => {
        const cells = isChess
          ? [r.round, r.board, r.side1, r.side2, r.score, r.status, r.court, r.when]
          : [r.matchNumber, r.round, r.side1, r.side2, r.score, r.status, r.court, r.when];
        return `<tr>${cells.map((c) => `<td>${String(c).replace(/</g, '&lt;')}</td>`).join('')}</tr>`;
      })
      .join('');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${title} — Matches</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#111}
  h1{font-size:18px;margin:0 0 4px} p{margin:0 0 16px;color:#555;font-size:12px}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th,td{border:1px solid #ddd;padding:6px 8px;text-align:left}
  th{background:#f5f5f5;font-weight:600}
  @media print{body{padding:0} @page{margin:12mm}}
</style></head><body>
<h1>${title}</h1>
<p>${exportMatchRows.length} match${exportMatchRows.length === 1 ? '' : 'es'} · printed ${new Date().toLocaleString('en-IN')}</p>
<table><thead><tr>${colHeads.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
<tbody>${rowsHtml}</tbody></table>
<script>window.onload=function(){window.print()}</script>
</body></html>`;
    const win = window.open('', '_blank');
    if (!win) {
      alert({
        title: 'Popup blocked',
        description: 'Allow popups to open the print / PDF view.',
        variant: 'error',
      });
      return;
    }
    win.document.write(html);
    win.document.close();
  };

  const matchesListCard = (
      <AdminListCard
        title="Matches"
        subtitle={`Showing ${filteredMatches.length} of ${totalMatches}`}
        toolbar={
          <div className="flex w-full min-w-0 items-center gap-2 overflow-x-auto">
            <div className="relative w-44 shrink-0 sm:w-52">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search players, rounds"
                className={cn(adminFilterInputClass, 'w-full pl-9 pr-3')}
              />
            </div>

            <Select value={roundFilter} onValueChange={setRoundFilter}>
              <SelectTrigger className={cn(adminFilterSelectClass, 'w-32 shrink-0')}>
                <SelectValue placeholder="Round / Pool" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Rounds</SelectItem>
                {distinctRounds.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
              </SelectContent>
            </Select>

            {distinctCategories.length > 0 && (
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className={cn(adminFilterSelectClass, 'w-36 shrink-0')}>
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {distinctCategories.map(c => (
                    <SelectItem key={c} value={c}>
                      {c.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {distinctFormats.length > 0 && (
              <Select value={formatFilter} onValueChange={setFormatFilter}>
                <SelectTrigger className={cn(adminFilterSelectClass, 'w-36 shrink-0')}>
                  <SelectValue placeholder="Format" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Formats</SelectItem>
                  {distinctFormats.map(format => (
                    <SelectItem key={format} value={format}>
                      {getFormatLabel(format)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className={cn(adminFilterSelectClass, 'w-32 shrink-0')}>
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="not-scheduled">Not scheduled</SelectItem>
                <SelectItem value="scheduled">Scheduled</SelectItem>
                <SelectItem value="live">Live</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
                <SelectItem value="postponed">Postponed</SelectItem>
              </SelectContent>
            </Select>

            <DatePickerInput
              value={dateFilter}
              onChange={setDateFilter}
              placeholder="Filter by date"
              className="w-auto shrink-0 space-y-0"
              triggerClassName="h-9 w-auto rounded-xl px-3 text-sm"
            />

            {anyFilterActive && (
              <button
                type="button"
                onClick={clearFilters}
                title="Clear filters"
                aria-label="Clear filters"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <FilterX className="h-3.5 w-3.5" />
              </button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="h-9 w-9 shrink-0 rounded-xl"
                  title="Export matches"
                  aria-label="Export matches"
                  disabled={sortedMatches.length === 0}
                >
                  <Download className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={exportMatchesCsv}>
                  <FileDown className="h-4 w-4 mr-2" />
                  Export CSV
                </DropdownMenuItem>
                <DropdownMenuItem onClick={exportMatchesPdf}>
                  <Printer className="h-4 w-4 mr-2" />
                  Print / PDF
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {isFullAdmin && (
              <>
                <Button
                  type="button"
                  size="icon"
                  className="h-9 w-9 shrink-0 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
                  onClick={() => setGenDrawerOpen(true)}
                  title="Generate matches"
                  aria-label="Generate matches"
                >
                  <Swords className="h-3.5 w-3.5" />
                </Button>
                {totalMatches > 0 && (
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="h-9 w-9 shrink-0 rounded-xl text-rose-600 border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                    title="Clear all matches"
                    aria-label="Clear all matches"
                    onClick={async () => {
                      if (!confirm(`Delete all ${totalMatches} match${totalMatches === 1 ? '' : 'es'} for this tournament? This cannot be undone.`)) return;
                      try {
                        await Promise.all(matches.map((m) => deleteDoc(tournamentMatchRef(tournamentId, m.id))));
                        invalidateTournament(tournamentId);
                      } catch (e) {
                        console.error(e);
                        alert({ title: 'Error', description: 'Failed to clear matches', variant: 'error' });
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </>
            )}
          </div>
        }
      >

      {/* Bulk action bar */}
      {isFullAdmin && selectedVisible.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
          <span className="text-xs font-medium text-blue-900">{selectedVisible.length} selected</span>
          <Select
            value={bulkStatus}
            onValueChange={(v: Match['status']) => { setBulkStatus(v); applyBulkStatus(v); }}
            disabled={bulkWorking}
          >
            <SelectTrigger className="h-8 w-40 text-xs bg-card">
              <SelectValue placeholder="Set status…" />
            </SelectTrigger>
            <SelectContent>
              {MATCH_STATUSES.map(s => (
                <SelectItem key={s} value={s}>{getMatchStatusLabel(s)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs text-red-500 border-red-200 hover:bg-red-50 hover:text-red-600 hover:border-red-300"
            onClick={bulkDelete}
            disabled={bulkWorking}
          >
            <Trash2 className="h-3.5 w-3.5 mr-1" />
            Delete
          </Button>
          <button
            onClick={clearSelection}
            disabled={bulkWorking}
            className="text-xs text-muted-foreground hover:text-gray-800 hover:underline"
          >
            Clear
          </button>
        </div>
      )}

          {/* ── Mobile card list (hidden md+) ── */}
          <div className="md:hidden divide-y divide-gray-100">
            {sortedMatches.map((match) => (
              <div
                key={match.id}
                className={cn(
                  'px-3 py-3 space-y-2',
                  selectedIds.has(match.id) && 'bg-blue-50',
                )}
              >
                {/* Top row */}
                <div className="flex items-start gap-2">
                  {isFullAdmin && (
                    <Checkbox
                      className="mt-0.5 flex-shrink-0"
                      checked={selectedIds.has(match.id)}
                      onCheckedChange={() => toggleSelect(match.id)}
                      aria-label={`Select match ${match.matchNumber}`}
                    />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs text-muted-foreground font-medium">
                        #{match.matchNumber} · {match.round}
                      </span>
                      <Badge className={cn(adminPillBadgeClass, 'capitalize', getMatchStatusColor(match.status))}>
                        {getMatchStatusLabel(match.status)}
                      </Badge>
                    </div>
                    {/* Players */}
                    <div className="mt-1 text-sm font-medium leading-snug">
                      <span>{formatAdminMatchSideLabel(match, 1, topLevelMatches, regById)}</span>
                      <span className="text-muted-foreground font-normal mx-1.5">vs</span>
                      <span>{formatAdminMatchSideLabel(match, 2, topLevelMatches, regById)}</span>
                    </div>
                    {/* Score + time */}
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">{formatDateShort(new Date(match.scheduledTime))}</span>
                      <span className="text-xs">{renderScore(match)}</span>
                    </div>
                  </div>
                </div>
                {/* Action buttons */}
                <div className="flex items-center gap-1.5 pt-1 border-t border-border">
                  {canRunMatches && match.status === 'scheduled' && (
                    <Button
                      size="sm"
                      className="min-h-11 h-auto text-xs bg-green-600 hover:bg-green-700 touch-manipulation"
                      onClick={() => handleStartMatch(match)}
                    >
                      <Play className="h-3.5 w-3.5 mr-1" />
                      {isRubberLineupMatch(match) && !match.rubbersGenerated ? 'Set Lineup' : 'Start'}
                    </Button>
                  )}
                  {canRunMatches && match.status === 'live' && (
                    <Button
                      size="sm"
                      className="min-h-11 h-auto text-xs bg-green-600 hover:bg-green-700 touch-manipulation"
                      onClick={() => handleCompleteMatch(match)}
                    >
                      <CheckCircle className="h-3.5 w-3.5 mr-1" />
                      Complete
                    </Button>
                  )}
                  {canRunMatches && match.status !== 'completed' && renderLineupButton(match, true)}
                  {(match.status === 'scheduled' || match.status === 'live') && !isRubberLineupMatch(match) && (
                    <Link href={adminMatchScorePath(match.id, tournamentId)} className="flex-1">
                      <Button size="sm" variant="outline" className="w-full min-h-11 h-auto text-xs touch-manipulation">
                        <Swords className="h-3.5 w-3.5 mr-1" />
                        {match.status === 'scheduled' ? 'Score' : 'Update'}
                      </Button>
                    </Link>
                  )}
                  {match.status === 'live' && !isRubberLineupMatch(match) && (
                    <Link href={scoreboardPath(match.id, tournamentId)} target="_blank" rel="noopener noreferrer">
                      <Button size="sm" variant="outline" className="min-h-11 h-11 w-11 p-0 flex-shrink-0 touch-manipulation" title="Open TV scoreboard">
                        <Monitor className="h-3.5 w-3.5" />
                      </Button>
                    </Link>
                  )}
                  <Link href={`/admin/tournaments/${tournamentId}/matches/${match.id}`} className="ml-auto">
                    <Button size="sm" variant="outline" className="min-h-11 h-auto px-3 text-xs touch-manipulation gap-1">
                      <ExternalLink className="h-3.5 w-3.5" />
                      View
                    </Button>
                  </Link>
                  {canRunMatches && (
                    <Button
                      size="sm" variant="ghost"
                      className="min-h-11 h-11 w-11 p-0 flex-shrink-0 touch-manipulation"
                      onClick={() => openEditMatch(match)}
                      title="Edit match"
                    >
                      <Edit className="h-4 w-4" />
                    </Button>
                  )}
                  {isFullAdmin && (
                    <>
                      <Button
                        size="sm" variant="ghost"
                        className="h-9 w-9 p-0 flex-shrink-0 touch-manipulation text-red-400 hover:text-red-600 hover:bg-red-50"
                        onClick={() => handleDeleteMatch(match.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* ── Desktop table (hidden below md) ── */}
          <div className="hidden md:block overflow-auto max-h-[calc(100vh-16rem)]">
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow className={adminTableHeadRowClass}>
                  {isFullAdmin && (
                    <TableHead className={cn(adminTableHeadFirstClass, 'w-10')}>
                      <Checkbox
                        checked={allVisibleSelected}
                        onCheckedChange={toggleSelectAll}
                        aria-label="Select all matches"
                      />
                    </TableHead>
                  )}
                  <TableHead
                    className={cn(adminTableHeadClass, 'cursor-pointer select-none whitespace-nowrap', !isFullAdmin && 'pl-5')}
                    onClick={() => toggleSort('matchNumber')}
                  >
                    Match # <SortIcon col="matchNumber" />
                  </TableHead>
                  <TableHead
                    className={cn(adminTableHeadClass, 'cursor-pointer select-none')}
                    onClick={() => toggleSort('round')}
                  >
                    Round <SortIcon col="round" />
                  </TableHead>
                  <TableHead className={adminTableHeadClass}>Player 1</TableHead>
                  <TableHead className={adminTableHeadClass}>Player 2</TableHead>
                  <TableHead className={adminTableHeadClass}>Score</TableHead>
                  <TableHead
                    className={cn(adminTableHeadClass, 'cursor-pointer select-none')}
                    onClick={() => toggleSort('status')}
                  >
                    Status <SortIcon col="status" />
                  </TableHead>
                  <TableHead
                    className={cn(adminTableHeadClass, 'cursor-pointer select-none whitespace-nowrap')}
                    onClick={() => toggleSort('scheduledTime')}
                  >
                    Time <SortIcon col="scheduledTime" />
                  </TableHead>
                  <TableHead className={adminTableHeadLastClass}>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedMatches.map((match) => (
                  <TableRow
                    key={match.id}
                    className={adminTableRowClass(selectedIds.has(match.id) ? 'bg-sky-50' : undefined)}
                  >
                    {isFullAdmin && (
                      <TableCell className={adminTableCellFirstClass}>
                        <Checkbox
                          checked={selectedIds.has(match.id)}
                          onCheckedChange={() => toggleSelect(match.id)}
                          aria-label={`Select match ${match.matchNumber}`}
                        />
                      </TableCell>
                    )}
                    <TableCell className={cn(adminTableCellClass, 'font-medium', !isFullAdmin && 'pl-5')}>
                      <Link
                        href={`/admin/tournaments/${tournamentId}/matches/${match.id}`}
                        className="hover:underline hover:text-blue-600"
                      >
                        #{match.matchNumber}
                      </Link>
                      {isTeamTieMatch(match, teamIds) && (
                        <Badge
                          variant="outline"
                          className={cn(adminPillBadgeClass, 'ml-1 text-[10px] border-slate-300 bg-slate-50 text-slate-700')}
                        >
                          Team
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className={adminTableCellClass}>{match.round}</TableCell>
                    <TableCell className={cn(adminTableCellClass, 'max-w-[160px] truncate')}>{formatAdminMatchSideLabel(match, 1, topLevelMatches, regById)}</TableCell>
                    <TableCell className={cn(adminTableCellClass, 'max-w-[160px] truncate')}>{formatAdminMatchSideLabel(match, 2, topLevelMatches, regById)}</TableCell>
                    <TableCell className={adminTableCellClass}>{renderScore(match)}</TableCell>
                    <TableCell className={adminTableCellClass}>
                      <Badge className={cn(adminPillBadgeClass, 'capitalize', getMatchStatusColor(match.status))}>
                        {getMatchStatusLabel(match.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className={cn(adminTableCellClass, 'whitespace-nowrap text-muted-foreground')}>{formatDate(new Date(match.scheduledTime))}</TableCell>
                    <TableCell className={adminTableCellLastClass}>
                      <div className="flex items-center justify-end gap-1">
                        {canRunMatches && match.status === 'scheduled' && (
                          <Button
                            size="sm"
                            className="h-7 px-2 text-xs bg-green-600 hover:bg-green-700 touch-manipulation"
                            onClick={() => handleStartMatch(match)}
                          >
                            <Play className="h-3 w-3 mr-1" />
                            {isRubberLineupMatch(match) && !match.rubbersGenerated ? 'Lineup' : 'Start'}
                          </Button>
                        )}
                        {canRunMatches && match.status === 'live' && (
                          <Button
                            size="sm"
                            className="h-7 px-2 text-xs bg-green-600 hover:bg-green-700 touch-manipulation"
                            onClick={() => handleCompleteMatch(match)}
                          >
                            <CheckCircle className="h-3 w-3 mr-1" />
                            Complete
                          </Button>
                        )}
                        {canRunMatches && match.status !== 'completed' && renderLineupButton(match)}
                        {(match.status === 'scheduled' || match.status === 'live') && !isRubberLineupMatch(match) && (
                          <Link href={adminMatchScorePath(match.id, tournamentId)} className="inline-block">
                            <Button size="sm" variant="outline" className="h-8 rounded-xl px-2 text-xs touch-manipulation">
                              <Swords className="h-3 w-3 mr-1" />
                              {match.status === 'scheduled' ? 'Score' : 'Update'}
                            </Button>
                          </Link>
                        )}
                        {match.status === 'live' && !isRubberLineupMatch(match) && (
                          <Link href={scoreboardPath(match.id, tournamentId)} target="_blank" rel="noopener noreferrer" className="inline-block">
                            <Button size="sm" variant="ghost" className={adminIconButtonClass} title="Open TV scoreboard">
                              <Monitor className="h-3 w-3" />
                            </Button>
                          </Link>
                        )}
                        <Link href={`/admin/tournaments/${tournamentId}/matches/${match.id}`} className="inline-block">
                          <Button size="sm" variant="ghost" className={adminIconButtonClass} title="View match details">
                            <ExternalLink className="h-3 w-3" />
                          </Button>
                        </Link>
                        {canRunMatches && (
                          <Button
                            size="sm" variant="ghost"
                            className={adminIconButtonClass}
                            onClick={() => openEditMatch(match)}
                            title="Edit match"
                          >
                            <Edit className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {isFullAdmin && (
                          <Button
                            size="sm" variant="ghost"
                            className={adminDangerIconButtonClass}
                            onClick={() => handleDeleteMatch(match.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Empty state */}
          {filteredMatches.length === 0 && (
            <div className="text-center py-8">
              <Activity className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
              {totalMatches === 0 ? (
                <>
                  <h3 className="text-lg font-medium text-foreground mb-2">No matches scheduled</h3>
                  <p className="text-muted-foreground">
                    {isMatchStaffOnly
                      ? 'No matches have been scheduled for this tournament yet.'
                      : <>Click <strong>Generate</strong> to create matches from pools.</>}
                  </p>
                </>
              ) : (
                <>
                  <h3 className="text-lg font-medium text-foreground mb-2">No matches match your filters</h3>
                  <button className="text-sm text-blue-600 hover:underline" onClick={clearFilters}>Clear filters</button>
                </>
              )}
            </div>
          )}
      </AdminListCard>
  );

  return (
    <div className="space-y-4 sm:space-y-6">
      {AlertDialogComponent}

      {isChess && tournament ? (
        <Tabs defaultValue="operations">
          <TabsList className="w-full grid grid-cols-2 sm:w-fit">
            <TabsTrigger value="operations">Operations</TabsTrigger>
            <TabsTrigger value="matches">Matches</TabsTrigger>
          </TabsList>
          <TabsContent value="operations" className="mt-4">
            <ChessOpsPanel
              tournament={tournament}
              registrations={participants}
              matches={matches}
            />
          </TabsContent>
          <TabsContent value="matches" className="mt-4">
            {matchesListCard}
          </TabsContent>
        </Tabs>
      ) : (
        matchesListCard
      )}

      {/* Generate Matches Panel */}
      {isFullAdmin && genDrawerOpen && (
        <>
          {/* Backdrop — z-[51]: covers left-nav sidebar (z-50) so only the panel is lit */}
          <div
            className="fixed inset-0 z-[51] bg-black/40"
            onClick={() => setGenDrawerOpen(false)}
          />
          {/* Panel — z-[52]: above backdrop; Radix portals forced to z-[60] via globals.css */}
          <div className="fixed inset-y-0 right-0 z-[52] flex w-full max-w-4xl flex-col bg-card shadow-2xl">
            <div className="flex flex-shrink-0 items-center justify-between border-b px-4 py-3">
              <h2 className="text-base font-semibold">Create Matches</h2>
              <button
                onClick={() => setGenDrawerOpen(false)}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-gray-800 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              {tournament && user && (
                <GenerateMatchesPanel
                  tournament={tournament}
                  user={user}
                  onNotify={alert}
                  onGenerated={(totalCreated) => {
                    setGenDrawerOpen(false);
                    alert({
                      title: 'Done!',
                      description: `Created ${totalCreated} match${totalCreated === 1 ? '' : 'es'} successfully.`,
                      variant: 'success',
                    });
                  }}
                />
              )}
            </div>
          </div>
        </>
      )}

      {/* Edit Match Dialog */}
      {canRunMatches && <Dialog open={editMatchOpen} onOpenChange={setEditMatchOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto p-4 sm:p-6">
          <DialogHeader className="pr-8 text-left">
            <DialogTitle>Edit Match</DialogTitle>
            <DialogDescription>Update match details</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1 min-w-0">
                <Label>Match type</Label>
                <Select
                  value={editMatchForm.knockoutType}
                  onValueChange={(v) => setEditMatchForm((f) => ({ ...f, knockoutType: v as 'none' | KnockoutRound }))}
                >
                  <SelectTrigger className="w-full"><SelectValue placeholder="None (pool / friendly)" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None (pool / friendly)</SelectItem>
                    {KNOCKOUT_ROUNDS.map(type => (
                      <SelectItem key={type} value={type}>
                        {KNOCKOUT_ROUND_LABELS[type]} ({type})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 min-w-0">
                <Label>Round label</Label>
                <Input value={editMatchForm.round} onChange={(e) => setEditMatchForm((f) => ({ ...f, round: e.target.value }))} placeholder="e.g. MD QF" />
              </div>
              <div className="space-y-1 min-w-0 sm:col-span-2">
                <Label>Match #</Label>
                <Input type="text" value={editMatchForm.matchNumber} onChange={(e) => setEditMatchForm((f) => ({ ...f, matchNumber: e.target.value }))} />
              </div>
            </div>
            {(() => {
              if (!editingMatch) return null;
              const category = getMatchCategory(editingMatch);
              const isTeamCat = category && isTeamCategory(category);
              const sideOptions = getEditSideOptions(editingMatch);
              const opts1 = withCurrentOption(sideOptions, editingMatch.player1Id, editingMatch.player1Name);
              const opts2 = withCurrentOption(
                sideOptions,
                editingMatch.player2Id,
                editingMatch.player2Name,
              ).filter(o => o.id !== editMatchForm.player1Id);
              const label1 = isTeamCat ? 'Team 1' : 'Player 1';
              const label2 = isTeamCat ? 'Team 2' : 'Player 2';
              const placeholder = isTeamCat ? 'Select team' : 'Select player';
              return (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1 min-w-0">
                    <Label>{label1}</Label>
                    <EditSideSelect
                      value={editMatchForm.player1Id}
                      onChange={(v) => setEditMatchForm((f) => ({ ...f, player1Id: v }))}
                      options={opts1}
                      placeholder={placeholder}
                    />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <Label>{label2}</Label>
                    <EditSideSelect
                      value={editMatchForm.player2Id}
                      onChange={(v) => setEditMatchForm((f) => ({ ...f, player2Id: v }))}
                      options={opts2}
                      placeholder={placeholder}
                    />
                  </div>
                </div>
              );
            })()}
            <div className="space-y-1 min-w-0">
              <Label>Scheduled Time (IST)</Label>
              <DateTimePickerInput value={editMatchForm.scheduledTime} onChange={(value) => setEditMatchForm((f) => ({ ...f, scheduledTime: value }))} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1 min-w-0">
                <Label>Status</Label>
                <Select value={editMatchForm.status} onValueChange={(v: Match['status']) => setEditMatchForm((f) => ({ ...f, status: v }))}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="not-scheduled">Not scheduled</SelectItem>
                    <SelectItem value="scheduled">Scheduled</SelectItem>
                    <SelectItem value="live">Live</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                    <SelectItem value="postponed">Postponed</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 min-w-0">
                <Label>Venue</Label>
                <Input value={editMatchForm.venue} onChange={(e) => setEditMatchForm((f) => ({ ...f, venue: e.target.value }))} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1 min-w-0">
                <Label>Court</Label>
                <Input value={editMatchForm.court} onChange={(e) => setEditMatchForm((f) => ({ ...f, court: e.target.value }))} placeholder="e.g. Court 1" />
              </div>
              <div className="space-y-1 min-w-0">
                <Label>Referee</Label>
                <Input value={editMatchForm.referee} onChange={(e) => setEditMatchForm((f) => ({ ...f, referee: e.target.value }))} />
              </div>
            </div>
            <div className="space-y-1 min-w-0">
              <Label>Match Format</Label>
              <Select value={editMatchForm.matchFormat} onValueChange={(v: MatchFormat) => setEditMatchForm((f) => ({ ...f, matchFormat: v }))}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MATCH_FORMAT_SELECT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1 min-w-0">
              <Label>Notes</Label>
              <Input value={editMatchForm.notes} onChange={(e) => setEditMatchForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Optional notes" />
            </div>
            <DialogFooter className="gap-2 pt-2 sm:pt-0">
              <Button variant="outline" onClick={() => setEditMatchOpen(false)}>Cancel</Button>
              <Button onClick={saveEditMatch} disabled={savingMatch}>{savingMatch ? 'Saving…' : 'Save Changes'}</Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>}

      {canRunMatches && lineupMatch && user && (() => {
        const team1 = teams.find(t => t.id === lineupMatch.player1Id);
        const team2 = teams.find(t => t.id === lineupMatch.player2Id);
        if (!team1 || !team2) return null;
        return (
          <TeamMatchLineupDialog
            open={!!lineupMatch}
            onOpenChange={(open) => { if (!open) setLineupMatch(null); }}
            match={lineupMatch}
            team1={team1}
            team2={team2}
            registrations={participants}
            userId={user.id}
            existingRubbers={rubbersByParent.get(lineupMatch.id) ?? []}
            onSaved={() => invalidateTournament(tournamentId)}
          />
        );
      })()}
    </div>
  );
}
