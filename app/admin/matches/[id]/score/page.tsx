'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { doc, getDoc, updateDoc, setDoc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
  findMatchById,
  tournamentLiveScoreRef,
  tournamentMatchRef,
} from '@/lib/firestore-paths';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LiveScoreHeader } from '@/components/scoring/LiveScoreHeader';
import { RefereeScoreControls } from '@/components/scoring/RefereeScoreControls';
import {
  OptionalSetScoreFields,
  emptySetScoreRows,
  matchSetsToScorePairs,
  scorePairsToMatchSets,
  type SetScorePair,
} from '@/components/scoring/OptionalSetScoreFields';
import { Match, MatchSet, Tournament, Registration } from '@/types';
import {
  resolveMatchFormat,
  getSetsToWin,
  getMaxPointsPerSet,
  getMinSetScore,
  canIncrementScore,
  canCloseSet,
  getSetWinnerName,
  getFormatLabel,
  getMaxSetsInMatch,
  isBestOfFive,
  isMultiSetMatch,
  type MatchFormat,
} from '@/lib/match-scoring';
import { Play, Pause, Trophy, Target, RefreshCw, Edit3, ExternalLink, Copy, Check, ArrowLeft, ArrowLeftRight } from 'lucide-react';
import { scoreboardPath } from '@/lib/tournament-banner';
import {
  useInvalidateTournament,
  useTournamentMatches,
  useTournamentRegistrations,
} from '@/hooks/use-tournament-queries';
import { cn, getMatchLiveDisplayNames, formatMatchSideLabel } from '@/lib/utils';
import {
  getKnockoutPropagationUpdates,
  isKnockoutBracketPlaceholder,
  resolveKnockoutMatchDisplayNames,
} from '@/lib/knockoutBracket';
import {
  canAccessTournamentConsole,
  canWriteMatches,
  isFullTournamentAdmin,
  isSystemAdmin,
  isTournamentStaff,
} from '@/lib/permissions';
import { isChessSport } from '@/lib/chess';
import { ChessResultEntry } from '@/components/admin/chess/ChessResultEntry';
import { canAccessChessSection, saveChessResult } from '@/lib/chess/operations';
import type { ChessResult } from '@/types';

function resolveWinnerSide(match: Match, winner: string, regById: Map<string, Registration>): 1 | 2 | null {
  if (!winner) return null;
  const d1 = formatMatchSideLabel(match, 1, regById);
  const d2 = formatMatchSideLabel(match, 2, regById);
  if (winner === match.player1Name || winner === d1) return 1;
  if (winner === match.player2Name || winner === d2) return 2;
  return null;
}

export default function LiveScoringPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const matchId = params.id as string;
  const queryTournamentId =
    searchParams.get('tournamentId')?.trim() ||
    searchParams.get('tournament')?.trim() ||
    null;
  const [match, setMatch] = useState<Match | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [currentSet, setCurrentSet] = useState(1);
  const [player1Score, setPlayer1Score] = useState(0);
  const [player2Score, setPlayer2Score] = useState(0);
  const [player1Sets, setPlayer1Sets] = useState(0);
  const [player2Sets, setPlayer2Sets] = useState(0);
  const [winner, setWinner] = useState<string>('');
  // Direct score entry
  const [directSetsP1, setDirectSetsP1] = useState<string>('0');
  const [directSetsP2, setDirectSetsP2] = useState<string>('0');
  const [directSetScores, setDirectSetScores] = useState<SetScorePair[]>(emptySetScoreRows());
  const [manualWinnerSide, setManualWinnerSide] = useState<1 | 2 | null>(null);
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [matchFormat, setMatchFormat] = useState<MatchFormat>('best-of-3');
  const [sidesSwapped, setSidesSwapped] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const { data: registrations = [] } = useTournamentRegistrations(match?.tournamentId ?? '', {
    enabled: !!match?.tournamentId,
  });
  const {
    data: tournamentMatches = [],
    isLoading: tournamentMatchesLoading,
  } = useTournamentMatches(match?.tournamentId ?? '', {
    enabled: !!match?.tournamentId,
  });
  const invalidateTournament = useInvalidateTournament();
  const regById = new Map(registrations.map(r => [r.id, r]));
  const resolvedMatch = match
    ? {
        ...match,
        ...resolveKnockoutMatchDisplayNames(match, tournamentMatches),
      }
    : null;
  const rawDisplayNames = resolvedMatch
    ? getMatchLiveDisplayNames(resolvedMatch, regById)
    : { player1Name: '', player2Name: '' };
  const player1Resolved = !match
    || !isKnockoutBracketPlaceholder(match.player1Id, match.player1Name)
    || resolvedMatch?.player1Name !== match.player1Name;
  const player2Resolved = !match
    || !isKnockoutBracketPlaceholder(match.player2Id, match.player2Name)
    || resolvedMatch?.player2Name !== match.player2Name;
  const bracketSidesReady = player1Resolved && player2Resolved;
  const displayNames = {
    player1Name: player1Resolved ? rawDisplayNames.player1Name : 'TBD',
    player2Name: player2Resolved ? rawDisplayNames.player2Name : 'TBD',
  };
  const winnerDisplayName = match && resolvedMatch && winner
    ? (() => {
        const side =
          resolveWinnerSide(match, winner, regById)
          ?? resolveWinnerSide(resolvedMatch, winner, regById);
        return side ? formatMatchSideLabel(resolvedMatch, side, regById) : winner;
      })()
    : winner;

  const tournamentIdForAccess = match?.tournamentId ?? '';
  const canAccessChessMatchSection =
    !match?.sectionId ||
    canAccessChessSection(user?.assignedChessSections, match.tournamentId, match.sectionId);
  const canAccessScoring =
    !!user &&
    !!tournamentIdForAccess &&
    canAccessTournamentConsole(user, tournamentIdForAccess) &&
    canWriteMatches(user, tournamentIdForAccess) &&
    canAccessChessMatchSection;
  const canAttemptScoring =
    !!user &&
    (isSystemAdmin(user.role) ||
      user.role === 'tournament-admin' ||
      (isTournamentStaff(user.role) && (user.assignedTournaments?.length ?? 0) > 0));
  const isMatchStaffOnly =
    !!user &&
    canWriteMatches(user, tournamentIdForAccess) &&
    !isFullTournamentAdmin(user, tournamentIdForAccess);
  const isFullAdmin = !!user && isFullTournamentAdmin(user, tournamentIdForAccess);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setLoading(false);
      router.push('/login');
      return;
    }
    if (!canAttemptScoring) {
      setLoading(false);
      router.push('/login');
      return;
    }
    if (matchId) {
      loadMatch();
    }
  }, [user, authLoading, router, matchId, queryTournamentId, canAttemptScoring]);

  useEffect(() => {
    if (match?.status === 'completed' && match.winner) {
      setManualWinnerSide(
        resolveWinnerSide(match, match.winner, regById)
        ?? (resolvedMatch ? resolveWinnerSide(resolvedMatch, match.winner, regById) : null),
      );
    }
  }, [match, registrations, tournamentMatches]);

  const loadMatch = async () => {
    try {
      const resolved = await findMatchById(matchId, queryTournamentId);

      if (resolved) {
        const data = resolved.data;
        const matchData = {
          id: matchId,
          ...data,
          scheduledTime: (data.scheduledTime as { toDate?: () => Date })?.toDate?.(),
          actualStartTime: (data.actualStartTime as { toDate?: () => Date })?.toDate?.(),
          actualEndTime: (data.actualEndTime as { toDate?: () => Date })?.toDate?.(),
          updatedAt: (data.updatedAt as { toDate?: () => Date })?.toDate?.(),
        } as Match;
        if (!canWriteMatches(user, matchData.tournamentId)) {
          router.push('/login');
          return;
        }
        const scopedRole =
          user?.role === 'tournament-admin' || isTournamentStaff(user?.role);
        if (scopedRole && user?.assignedTournaments?.length) {
          if (!user.assignedTournaments.includes(matchData.tournamentId)) {
            router.push(isMatchStaffOnly ? '/login' : '/admin/tournaments');
            return;
          }
        }
        setMatch(matchData);
        let loadedTournament: Tournament | null = null;
        if (matchData.tournamentId) {
          try {
            const tourSnap = await getDoc(doc(db, 'tournaments', matchData.tournamentId));
            if (tourSnap.exists()) {
              const tourData = tourSnap.data();
              loadedTournament = {
                id: tourSnap.id,
                ...tourData,
                startDate: tourData.startDate?.toDate(),
                endDate: tourData.endDate?.toDate(),
                registrationDeadline: tourData.registrationDeadline?.toDate(),
                createdAt: tourData.createdAt?.toDate(),
                updatedAt: tourData.updatedAt?.toDate(),
              } as Tournament;
              setTournament(loadedTournament);
            }
          } catch {
            // keep default
          }
        }
        setMatchFormat(resolveMatchFormat(matchData, loadedTournament));
        setupLiveScoreListener(resolved.tournamentId);

        // Initialize scores if match is live
        if (matchData.status === 'live') {
          setPlayer1Sets(matchData.sets?.filter(s => s.player1Score > s.player2Score).length || 0);
          setPlayer2Sets(matchData.sets?.filter(s => s.player2Score > s.player1Score).length || 0);
          setCurrentSet((matchData.sets?.length || 0) + 1);
        }
        // When completed: sync Live Score card from match result and pre-fill edit form
        if (matchData.status === 'completed') {
          setWinner(matchData.winner || '');
          setManualWinnerSide(resolveWinnerSide(matchData, matchData.winner || '', regById));
          setPlayer1Sets(matchData.player1Score ?? 0);
          setPlayer2Sets(matchData.player2Score ?? 0);
          const sets = matchData.sets || [];
          const lastSet = sets[sets.length - 1];
          setPlayer1Score(lastSet?.player1Score ?? 0);
          setPlayer2Score(lastSet?.player2Score ?? 0);
          setCurrentSet(sets.length || 1);
          setDirectSetsP1(String(matchData.player1Score ?? 0));
          setDirectSetsP2(String(matchData.player2Score ?? 0));
          setDirectSetScores(matchSetsToScorePairs(sets, getMaxSetsInMatch(resolveMatchFormat(matchData, loadedTournament))));
        }
      } else {
        alert('Match not found');
        router.push(
          isMatchStaffOnly && user?.assignedTournaments?.[0]
            ? `/admin/tournaments/${user.assignedTournaments[0]}/matches`
            : '/admin/matches'
        );
      }
    } catch (error) {
      console.error('Error loading match:', error);
      alert('Failed to load match details');
    } finally {
      setLoading(false);
    }
  };

  const setupLiveScoreListener = (tournamentId: string) => {
    return onSnapshot(tournamentLiveScoreRef(tournamentId, matchId), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setSidesSwapped(data.sidesSwapped ?? false);
        if (data.winnerName) setWinner(data.winnerName);
        if (data.isLive) {
          setPlayer1Score(data.player1CurrentScore ?? 0);
          setPlayer2Score(data.player2CurrentScore ?? 0);
          setPlayer1Sets(data.player1Sets ?? 0);
          setPlayer2Sets(data.player2Sets ?? 0);
          setCurrentSet(data.currentSet ?? 1);
        }
      }
    });
  };

  const copyScoreboardUrl = async () => {
    const url = `${window.location.origin}${scoreboardPath(matchId, match?.tournamentId)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      alert(`Copy this URL for the TV scoreboard:\n${url}`);
    }
  };

  const startMatch = async () => {
    if (!bracketSidesReady) {
      alert('This match is waiting for the previous match result.');
      return;
    }
    try {
      setUpdating(true);
      await updateDoc(tournamentMatchRef(match!.tournamentId, matchId), {
        status: 'live',
        actualStartTime: new Date(),
        updatedAt: new Date(),
      });
      
      // Create initial live score (doc id = matchId so updates and listeners work)
      await setDoc(tournamentLiveScoreRef(match!.tournamentId, matchId), {
        matchId,
        tournamentId: match!.tournamentId,
        currentSet: 1,
        player1Sets: 0,
        player2Sets: 0,
        player1CurrentScore: 0,
        player2CurrentScore: 0,
        ...getMatchLiveDisplayNames(resolvedMatch ?? match!, regById),
        isLive: true,
        sidesSwapped: false,
        lastPointWonBy: null,
        lastUpdated: new Date(),
        updatedBy: user?.id,
      });
      setSidesSwapped(false);
      
      loadMatch();
    } catch (error) {
      console.error('Error starting match:', error);
      alert('Failed to start match');
    } finally {
      setUpdating(false);
    }
  };

  const MAX_POINTS_PER_SET = getMaxPointsPerSet(matchFormat);
  const MIN_SET_SCORE = getMinSetScore(matchFormat);
  const setsToWin = getSetsToWin(matchFormat);

  const writeLiveScore = async (overrides: {
    p1: number;
    p2: number;
    sets1: number;
    sets2: number;
    set: number;
    live?: boolean;
    /** Side that won the last point; null clears the serving indicator (e.g. new set). */
    lastPointWonBy?: 'player1' | 'player2' | null;
  }) => {
    if (!match) return;
    const names = getMatchLiveDisplayNames(resolvedMatch ?? match, regById);
    await updateDoc(tournamentLiveScoreRef(match!.tournamentId, matchId), {
      matchId,
      tournamentId: match.tournamentId,
      currentSet: overrides.set,
      player1Sets: overrides.sets1,
      player2Sets: overrides.sets2,
      player1CurrentScore: overrides.p1,
      player2CurrentScore: overrides.p2,
      ...names,
      isLive: overrides.live !== false,
      sidesSwapped,
      lastPointWonBy: overrides.lastPointWonBy ?? null,
      lastUpdated: new Date(),
      updatedBy: user?.id,
    });
  };

  const applyKnockoutPropagation = async (completedMatch: Match) => {
    const updates = getKnockoutPropagationUpdates(completedMatch, tournamentMatches);
    await Promise.all(
      updates.map(patch =>
        updateDoc(tournamentMatchRef(completedMatch.tournamentId, patch.matchId), {
          ...(patch.player1Id != null && { player1Id: patch.player1Id }),
          ...(patch.player1Name != null && { player1Name: patch.player1Name }),
          ...(patch.player2Id != null && { player2Id: patch.player2Id }),
          ...(patch.player2Name != null && { player2Name: patch.player2Name }),
          updatedAt: new Date(),
        }),
      ),
    );
  };

  const applySetWin = async (p1Score: number, p2Score: number) => {
    if (!match || match.status !== 'live' || winner) return;
    const newP1Sets = p1Score > p2Score ? player1Sets + 1 : player1Sets;
    const newP2Sets = p2Score > p1Score ? player2Sets + 1 : player2Sets;
    setPlayer1Sets(newP1Sets);
    setPlayer2Sets(newP2Sets);
    const newSet: MatchSet = {
      setNumber: currentSet,
      player1Score: p1Score,
      player2Score: p2Score,
    };
    const updatedSets = [...(match.sets || []), newSet];
    setMatch({ ...match, sets: updatedSets });
    await updateDoc(tournamentMatchRef(match!.tournamentId, matchId), {
      sets: updatedSets,
      updatedAt: new Date(),
    });
    if (newP1Sets >= setsToWin || newP2Sets >= setsToWin) {
      await completeMatch(
        getSetWinnerName(p1Score, p2Score, resolvedMatch ?? match, regById),
        newP1Sets,
        newP2Sets,
      );
    } else {
      setPlayer1Score(0);
      setPlayer2Score(0);
      setCurrentSet(currentSet + 1);
      await writeLiveScore({
        p1: 0,
        p2: 0,
        sets1: newP1Sets,
        sets2: newP2Sets,
        set: currentSet + 1,
      });
    }
  };

  const updateScore = async (player: 'player1' | 'player2', increment: boolean = true) => {
    if (!match || match.status !== 'live' || winner) return;

    const curP1 = player1Score;
    const curP2 = player2Score;
    let newP1 = curP1;
    let newP2 = curP2;

    if (increment) {
      if (player === 'player1') {
        if (!canIncrementScore(curP1, curP2, matchFormat)) return;
        newP1 = curP1 + 1;
      } else {
        if (!canIncrementScore(curP2, curP1, matchFormat)) return;
        newP2 = curP2 + 1;
      }
    } else {
      if (player === 'player1') newP1 = Math.max(0, curP1 - 1);
      else newP2 = Math.max(0, curP2 - 1);
    }

    // Rally-point scoring: the winner of the last rally serves next. On a
    // correction (decrement) the genuine last point belongs to the opponent.
    const lastPointWonBy: 'player1' | 'player2' = increment
      ? player
      : player === 'player1'
        ? 'player2'
        : 'player1';

    try {
      setUpdating(true);
      setPlayer1Score(newP1);
      setPlayer2Score(newP2);
      await writeLiveScore({
        p1: newP1,
        p2: newP2,
        sets1: player1Sets,
        sets2: player2Sets,
        set: currentSet,
        lastPointWonBy,
      });

      if (increment && canCloseSet(newP1, newP2, matchFormat)) {
        await applySetWin(newP1, newP2);
      }
    } catch (error) {
      console.error('Error updating score:', error);
      alert('Failed to update score');
    } finally {
      setUpdating(false);
    }
  };

  const setScoreTo = async (player: 'player1' | 'player2', value: number) => {
    if (!match || match.status !== 'live' || winner) return;
    const clamped = Math.max(0, Math.min(MAX_POINTS_PER_SET, value));
    const newP1 = player === 'player1' ? clamped : player1Score;
    const newP2 = player === 'player2' ? clamped : player2Score;
    try {
      setUpdating(true);
      setPlayer1Score(newP1);
      setPlayer2Score(newP2);
      await writeLiveScore({
        p1: newP1,
        p2: newP2,
        sets1: player1Sets,
        sets2: player2Sets,
        set: currentSet,
        lastPointWonBy: player,
      });
      if (canCloseSet(newP1, newP2, matchFormat)) {
        await applySetWin(newP1, newP2);
      }
    } catch (error) {
      console.error('Error setting score:', error);
      alert('Failed to update score');
    } finally {
      setUpdating(false);
    }
  };

  const closeSet = async () => {
    if (!match || match.status !== 'live' || winner) return;
    const p1Score = player1Score;
    const p2Score = player2Score;
    if (!canCloseSet(p1Score, p2Score, matchFormat)) {
      const hint =
        matchFormat === 'single-set-30'
          ? '30pt game: first player to reach 30 wins.'
          : `Score must reach at least ${MIN_SET_SCORE} with a 2-point lead (e.g. ${MIN_SET_SCORE}-${MIN_SET_SCORE - 2}).`;
      alert(hint);
      return;
    }
    try {
      setUpdating(true);
      await applySetWin(p1Score, p2Score);
    } catch (error) {
      console.error('Error closing set:', error);
      alert('Failed to close set');
    } finally {
      setUpdating(false);
    }
  };

  const completeMatch = async (matchWinner: string, setsP1?: number, setsP2?: number) => {
    try {
      setWinner(matchWinner);
      const p1 = setsP1 ?? player1Sets;
      const p2 = setsP2 ?? player2Sets;
      const completedAt = new Date();
      await updateDoc(tournamentMatchRef(match!.tournamentId, matchId), {
        status: 'completed',
        winner: matchWinner,
        player1Score: p1,
        player2Score: p2,
        actualEndTime: completedAt,
        updatedAt: completedAt,
      });
      await applyKnockoutPropagation({
        ...(resolvedMatch ?? match!),
        status: 'completed',
        winner: matchWinner,
        player1Score: p1,
        player2Score: p2,
      });
      setMatch((m) =>
        m
          ? { ...m, status: 'completed', winner: matchWinner, player1Score: p1, player2Score: p2 }
          : m
      );

      await updateDoc(tournamentLiveScoreRef(match!.tournamentId, matchId), {
        isLive: false,
        winnerName: matchWinner,
        matchCompletedAt: completedAt,
        lastUpdated: completedAt,
        updatedBy: user?.id,
      });
      invalidateTournament(match!.tournamentId);

      alert(`Congratulations, ${matchWinner}! Match completed.`);
    } catch (error) {
      console.error('Error completing match:', error);
      alert('Failed to complete match');
    }
  };

  const toggleSwapSides = async () => {
    if (!match || match.status !== 'live') return;
    const next = !sidesSwapped;
    try {
      setUpdating(true);
      setSidesSwapped(next);
      await updateDoc(tournamentLiveScoreRef(match!.tournamentId, matchId), {
        sidesSwapped: next,
        lastUpdated: new Date(),
        updatedBy: user?.id,
      });
    } catch (error) {
      console.error('Error swapping sides:', error);
      setSidesSwapped(!next);
      alert('Failed to swap sides');
    } finally {
      setUpdating(false);
    }
  };

  const submitDirectScore = async () => {
    if (!match) return;
    if (!bracketSidesReady) {
      alert('This match is waiting for the previous match result.');
      return;
    }
    // Honour tournament match format for scoring
    const directSetsToWin = getSetsToWin(matchFormat);
    const p1 = parseInt(directSetsP1, 10) || 0;
    const p2 = parseInt(directSetsP2, 10) || 0;
    if (p1 < 0 || p2 < 0 || p1 > 3 || p2 > 3) {
      alert('Sets won must be between 0 and 3 each.');
      return;
    }
    const total = p1 + p2;
    const maxSets = Math.max(p1, p2);
    if (directSetsToWin === 1) {
      if (total !== 1 || maxSets !== 1) {
        alert('Single set: enter 1-0 or 0-1.');
        return;
      }
    } else {
      if (total < 2 || total > 5 || maxSets < 2) {
        alert('Best of 3: one player must win 2 sets (e.g. 2-0 or 2-1).');
        return;
      }
    }
    let winnerSide: 1 | 2;
    if (p1 > p2) winnerSide = 1;
    else if (p2 > p1) winnerSide = 2;
    else {
      if (!manualWinnerSide) {
        alert('Sets are tied. Select the winner below before updating.');
        return;
      }
      winnerSide = manualWinnerSide;
    }
    const matchWinner = formatMatchSideLabel(resolvedMatch ?? match, winnerSide, regById);
    const sets = scorePairsToMatchSets(directSetScores);
    try {
      setUpdating(true);
      setWinner(matchWinner);
      setManualWinnerSide(winnerSide);
      const update: Record<string, unknown> = {
        status: 'completed',
        winner: matchWinner,
        player1Score: p1,
        player2Score: p2,
        actualEndTime: new Date(),
        updatedAt: new Date(),
      };
      if (sets.length > 0) update.sets = sets;
      if (!match.actualStartTime) update.actualStartTime = new Date();
      await updateDoc(tournamentMatchRef(match!.tournamentId, matchId), update);
      await applyKnockoutPropagation({
        ...(resolvedMatch ?? match),
        status: 'completed',
        winner: matchWinner,
        player1Score: p1,
        player2Score: p2,
        ...(sets.length > 0 && { sets }),
      });
      try {
        await updateDoc(tournamentLiveScoreRef(match!.tournamentId, matchId), {
          isLive: false,
          winnerName: matchWinner,
          matchCompletedAt: new Date(),
          lastUpdated: new Date(),
          updatedBy: user?.id,
        });
      } catch {
        // liveScores doc may not exist
      }
      invalidateTournament(match.tournamentId);
      alert(
        match.status === 'completed'
          ? `Score updated. Congratulations, ${matchWinner}!`
          : `Congratulations, ${matchWinner}! Result saved.`
      );
      loadMatch();
    } catch (error) {
      console.error('Error saving direct score:', error);
      alert('Failed to save result');
    } finally {
      setUpdating(false);
    }
  };

  const saveWinnerOnly = async (side: 1 | 2) => {
    if (!match) return;
    if (!bracketSidesReady) {
      alert('This match is waiting for the previous match result.');
      return;
    }
    const matchWinner = formatMatchSideLabel(resolvedMatch ?? match, side, regById);
    try {
      setUpdating(true);
      setWinner(matchWinner);
      setManualWinnerSide(side);
      const completedAt = new Date();
      await updateDoc(tournamentMatchRef(match.tournamentId, matchId), {
        winner: matchWinner,
        status: 'completed',
        actualEndTime: match.actualEndTime ?? completedAt,
        updatedAt: completedAt,
      });
      await applyKnockoutPropagation({
        ...(resolvedMatch ?? match),
        winner: matchWinner,
        status: 'completed',
        actualEndTime: match.actualEndTime ?? completedAt,
        updatedAt: completedAt,
      });
      setMatch((m) => (m ? { ...m, winner: matchWinner, status: 'completed' } : m));
      try {
        await updateDoc(tournamentLiveScoreRef(match.tournamentId, matchId), {
          isLive: false,
          winnerName: matchWinner,
          matchCompletedAt: completedAt,
          lastUpdated: completedAt,
          updatedBy: user?.id,
        });
      } catch {
        // liveScores doc may not exist
      }
      invalidateTournament(match.tournamentId);
      alert(`Winner set to ${matchWinner}.`);
    } catch (error) {
      console.error('Error setting winner:', error);
      alert('Failed to set winner');
    } finally {
      setUpdating(false);
    }
  };

  const resetSet = async () => {
    if (!match || match.status !== 'live') return;
    try {
      setUpdating(true);
      setPlayer1Score(0);
      setPlayer2Score(0);
      await updateDoc(tournamentLiveScoreRef(match!.tournamentId, matchId), {
        player1CurrentScore: 0,
        player2CurrentScore: 0,
        lastPointWonBy: null,
        lastUpdated: new Date(),
        updatedBy: user?.id,
      });
    } catch (error) {
      console.error('Error resetting set:', error);
      alert('Failed to reset set scores');
    } finally {
      setUpdating(false);
    }
  };

  const formatLabel = getFormatLabel(matchFormat);
  const optionalSetCount = getMaxSetsInMatch(matchFormat);

  const updateDirectSetScore = (index: number, field: 'p1' | 'p2', value: string) => {
    setDirectSetScores((prev) =>
      prev.map((row, i) => (i === index ? { ...row, [field]: value } : row)),
    );
  };

  const detailMatchId = match?.parentMatchId ?? matchId;
  const matchesBackHref = match?.tournamentId
    ? `/admin/tournaments/${match.tournamentId}/matches/${detailMatchId}`
    : '/admin/matches';

  if (loading || authLoading || tournamentMatchesLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-gray-900"></div>
          <p className="mt-4 text-muted-foreground">Loading match details...</p>
        </div>
      </div>
    );
  }

  if (!match) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-red-600 mb-4">Match Not Found</h1>
          <Button
            onClick={() => router.push(
              isMatchStaffOnly && user?.assignedTournaments?.[0]
                ? `/admin/tournaments/${user.assignedTournaments[0]}/matches`
                : '/admin/matches'
            )}
          >
            Back to Matches
          </Button>
        </div>
      </div>
    );
  }

  if (tournament && isChessSport(tournament.sport)) {
    const whiteId = match.whitePlayerId || match.player1Id;
    const whiteName =
      match.player1Id === whiteId ? match.player1Name : match.player2Name;
    const blackName =
      match.player2Id === 'bye'
        ? null
        : match.player1Id === whiteId
          ? match.player2Name
          : match.player1Name;
    return (
      <div className="min-h-dvh bg-muted px-3 py-4 sm:px-4">
        <div className="max-w-lg mx-auto space-y-4">
          <Button
            variant="ghost"
            size="sm"
            className="touch-manipulation -ml-1 px-2"
            onClick={() => router.push(matchesBackHref)}
          >
            <ArrowLeft className="h-4 w-4 mr-1" />
            Matches
          </Button>
          <h1 className="text-xl font-semibold">
            {match.round} · Board {match.boardNumber ?? '—'}
          </h1>
          <ChessResultEntry
            match={match}
            whiteName={whiteName}
            blackName={blackName}
            disabled={!canAccessScoring}
            onSave={async (result: ChessResult, tiebreakWinnerId) => {
              if (!user) throw new Error('Sign in required');
              await saveChessResult({
                tournamentId: match.tournamentId,
                matchId: match.id,
                result,
                actorId: user.id,
                actorName: user.name,
                tiebreakWinnerId,
              });
              invalidateTournament(match.tournamentId);
              const refreshed = await findMatchById(match.id, match.tournamentId);
              if (refreshed) {
                setMatch({ id: refreshed.ref.id, ...refreshed.data } as Match);
              }
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-muted">
      {/* Sticky top bar */}
      <div className="sticky top-0 z-10 bg-card border-b shadow-sm px-3 py-3 sm:px-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="max-w-4xl mx-auto flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 flex items-start gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0 touch-manipulation -ml-1 px-2"
              onClick={() => router.push(matchesBackHref)}
              title="Back to matches"
            >
              <ArrowLeft className="h-4 w-4 sm:mr-1" />
              <span className="hidden sm:inline">Matches</span>
            </Button>
            <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Target className="h-5 w-5 text-blue-500 shrink-0" />
              <h1 className="font-semibold text-sm sm:text-base truncate">
                {match.round} · Match {match.matchNumber}
              </h1>
              <Badge className={`shrink-0 ${match.status === 'live' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'}`}>
                {match.status === 'live' ? (
                  <span className="flex items-center gap-1">
                    <Play className="h-3 w-3" />
                    LIVE
                  </span>
                ) : (
                  match.status
                )}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-1 truncate">
              {displayNames.player1Name} vs {displayNames.player2Name}
              {match.court ? ` · Court ${match.court}` : ''}
              {' · '}
              {formatLabel}
            </p>
            </div>
          </div>
          <div className="flex shrink-0 gap-1">
            <Button
              variant="outline"
              size="sm"
              className="touch-manipulation"
              onClick={copyScoreboardUrl}
              title="Copy scoreboard URL"
            >
              {copiedUrl ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="touch-manipulation"
              asChild
            >
              <a href={scoreboardPath(matchId, match.tournamentId)} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4 sm:mr-1" />
                <span className="hidden sm:inline">Scoreboard</span>
              </a>
            </Button>
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto py-4 px-3 sm:py-6 sm:px-4 pb-36 sm:pb-8">
        {/* Start match */}
        {match.status === 'scheduled' && (
          <div className="mb-6 text-center">
            <p className="text-sm text-muted-foreground mb-4">
              {new Date(match.scheduledTime).toLocaleDateString()} at{' '}
              {new Date(match.scheduledTime).toLocaleTimeString()}
              {match.venue ? ` · ${match.venue}` : ''}
            </p>
            <Button
              onClick={startMatch}
              disabled={updating}
              className="w-full sm:w-auto min-h-14 text-lg touch-manipulation bg-green-600 hover:bg-green-700"
            >
              <Play className="h-5 w-5 mr-2" />
              Start Match
            </Button>
          </div>
        )}

        {/* Live score + controls */}
        {(match.status === 'live' || match.status === 'completed') && (
          <div className="mb-6 rounded-xl bg-card border shadow-sm p-4 sm:p-6">
            <LiveScoreHeader
              player1Name={displayNames.player1Name}
              player2Name={displayNames.player2Name}
              player1Score={player1Score}
              player2Score={player2Score}
              player1Sets={player1Sets}
              player2Sets={player2Sets}
              currentSet={currentSet}
              isLive={match.status === 'live'}
              winner={winnerDisplayName || undefined}
              sidesSwapped={sidesSwapped}
              size="large"
            />
          </div>
        )}

        {match.status === 'live' && !winner && (
          <>
            <RefereeScoreControls
              player1Name={displayNames.player1Name}
              player2Name={displayNames.player2Name}
              player1Score={player1Score}
              player2Score={player2Score}
              maxPoints={MAX_POINTS_PER_SET}
              canIncrementP1={canIncrementScore(player1Score, player2Score, matchFormat)}
              canIncrementP2={canIncrementScore(player2Score, player1Score, matchFormat)}
              sidesSwapped={sidesSwapped}
              updating={updating}
              onIncrement={(p) => updateScore(p, true)}
              onDecrement={(p) => updateScore(p, false)}
              onSwapSides={toggleSwapSides}
              className="mb-4"
            />

            <div className="hidden sm:flex flex-wrap justify-center gap-3 mb-6">
              <Button
                onClick={toggleSwapSides}
                disabled={updating}
                variant="outline"
                className="flex items-center gap-2 touch-manipulation"
              >
                <ArrowLeftRight className="h-4 w-4" />
                {sidesSwapped ? 'Restore sides' : 'Swap sides'}
              </Button>
              <Button
                onClick={closeSet}
                disabled={updating || !canCloseSet(player1Score, player2Score, matchFormat)}
                variant="outline"
                className="flex items-center gap-2 touch-manipulation"
              >
                <Trophy className="h-4 w-4" />
                Close set ({player1Score}-{player2Score})
              </Button>
              <Button
                onClick={resetSet}
                disabled={updating}
                variant="outline"
                className="flex items-center gap-2 touch-manipulation"
              >
                <RefreshCw className="h-4 w-4" />
                Reset Set
              </Button>
            </div>
            {!canCloseSet(player1Score, player2Score, matchFormat) &&
              (player1Score >= MIN_SET_SCORE - 1 || player2Score >= MIN_SET_SCORE - 1) && (
                <p className="hidden sm:block text-center text-xs text-muted-foreground mb-6">
                  {matchFormat === 'single-set-30'
                    ? 'First to 30 wins the set automatically.'
                    : `Reach ${MIN_SET_SCORE}+ with a 2-point lead (e.g. ${MIN_SET_SCORE}-${MIN_SET_SCORE - 2}) to close the set.`}
                </p>
              )}

          </>
        )}

        {/* Secondary sections */}
        <Tabs defaultValue={isMatchStaffOnly ? 'history' : 'more'} className="mt-2">
          <TabsList className="w-full grid grid-cols-2">
            {!isMatchStaffOnly && <TabsTrigger value="more">More</TabsTrigger>}
            <TabsTrigger value="history" className={isMatchStaffOnly ? 'col-span-2' : ''}>History</TabsTrigger>
          </TabsList>

          {!isMatchStaffOnly && (
          <TabsContent value="more" className="mt-4 space-y-4">
            {/* Set score directly */}
            {(match.status === 'scheduled' || (match.status === 'live' && !winner)) && (
              <Card className="border-amber-200 bg-amber-50/50">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Edit3 className="h-5 w-5" />
                    Set score directly
                  </CardTitle>
                  <CardDescription>
                    {isMultiSetMatch(matchFormat)
                      ? isBestOfFive(matchFormat)
                        ? 'Best of 5: enter sets won (e.g. 3-0, 3-1, or 3-2). Optionally add each set score below.'
                        : 'Best of 3: enter sets won (e.g. 2-0 or 2-1). Optionally add each set score below.'
                      : `Single set: enter 1-0 or 0-1. Optionally add the set score below.`}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="directSetsP1">{displayNames.player1Name} – Sets won</Label>
                        <Input
                          id="directSetsP1"
                          type="number"
                          min={0}
                          max={setsToWin}
                          value={directSetsP1}
                          onChange={(e) => setDirectSetsP1(e.target.value)}
                          className="mt-1"
                        />
                      </div>
                      <div>
                        <Label htmlFor="directSetsP2">{displayNames.player2Name} – Sets won</Label>
                        <Input
                          id="directSetsP2"
                          type="number"
                          min={0}
                          max={setsToWin}
                          value={directSetsP2}
                          onChange={(e) => setDirectSetsP2(e.target.value)}
                          className="mt-1"
                        />
                      </div>
                    </div>
                    <OptionalSetScoreFields
                      rows={directSetScores}
                      setCount={optionalSetCount}
                      player1Label={displayNames.player1Name}
                      player2Label={displayNames.player2Name}
                      onChange={updateDirectSetScore}
                    />
                    <Button onClick={submitDirectScore} disabled={updating} className="w-full sm:w-auto">
                      Save result
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Edit score - completed */}
            {match.status === 'completed' && (
              <Card className="border-blue-200 bg-blue-50/50">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Edit3 className="h-5 w-5" />
                    Edit score
                  </CardTitle>
                  <CardDescription>
                    Set or change the winner, or update sets won below. Same format rules apply (
                    {isMultiSetMatch(matchFormat)
                      ? isBestOfFive(matchFormat)
                        ? 'best of 5: 3-0, 3-1, or 3-2'
                        : 'best of 3: 2-0 or 2-1'
                      : 'single set: 1-0 or 0-1'}
                    ).
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <div>
                      <Label className="text-sm text-foreground/80">Winner</Label>
                      <p className="text-xs text-muted-foreground mt-1 mb-2">
                        Tap a player to set the winner without changing scores. Required when sets won are tied.
                      </p>
                      <div className="flex gap-2 flex-wrap">
                        <Button
                          type="button"
                          variant={manualWinnerSide === 1 ? 'default' : 'outline'}
                          className={cn(
                            'flex-1 min-w-[140px] justify-center gap-1.5',
                            manualWinnerSide === 1 && 'bg-indigo-600 hover:bg-indigo-700',
                          )}
                          onClick={() => saveWinnerOnly(1)}
                          disabled={updating}
                        >
                          <Trophy className="h-4 w-4" />
                          {displayNames.player1Name}
                        </Button>
                        <Button
                          type="button"
                          variant={manualWinnerSide === 2 ? 'default' : 'outline'}
                          className={cn(
                            'flex-1 min-w-[140px] justify-center gap-1.5',
                            manualWinnerSide === 2 && 'bg-amber-600 hover:bg-amber-700',
                          )}
                          onClick={() => saveWinnerOnly(2)}
                          disabled={updating}
                        >
                          <Trophy className="h-4 w-4" />
                          {displayNames.player2Name}
                        </Button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="editDirectSetsP1">{displayNames.player1Name} – Sets won</Label>
                        <Input
                          id="editDirectSetsP1"
                          type="number"
                          min={0}
                          max={setsToWin}
                          value={directSetsP1}
                          onChange={(e) => setDirectSetsP1(e.target.value)}
                          className="mt-1"
                        />
                      </div>
                      <div>
                        <Label htmlFor="editDirectSetsP2">{displayNames.player2Name} – Sets won</Label>
                        <Input
                          id="editDirectSetsP2"
                          type="number"
                          min={0}
                          max={setsToWin}
                          value={directSetsP2}
                          onChange={(e) => setDirectSetsP2(e.target.value)}
                          className="mt-1"
                        />
                      </div>
                    </div>
                    <OptionalSetScoreFields
                      rows={directSetScores}
                      setCount={optionalSetCount}
                      player1Label={displayNames.player1Name}
                      player2Label={displayNames.player2Name}
                      onChange={updateDirectSetScore}
                    />
                    <Button onClick={submitDirectScore} disabled={updating} className="w-full sm:w-auto">
                      Update score
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Match actions */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Match Actions</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col sm:flex-row gap-3">
                  {match.status === 'live' && !winner && (
                    <Button
                      onClick={() => {
                        const w =
                          player1Sets > player2Sets
                            ? match.player1Name
                            : player2Sets > player1Sets
                              ? match.player2Name
                              : '';
                        if (w) completeMatch(w, player1Sets, player2Sets);
                        else
                          alert(
                            'Use Set score directly to enter result, or complete the current set.'
                          );
                      }}
                      disabled={updating}
                      variant="outline"
                      className="flex items-center gap-2 touch-manipulation"
                    >
                      <Pause className="h-4 w-4" />
                      End Match
                    </Button>
                  )}
                  <Button
                    onClick={() => router.push(matchesBackHref)}
                    variant="outline"
                    className="touch-manipulation"
                  >
                    Back to Matches
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
          )}

          <TabsContent value="history" className="mt-4">
            {match.sets && match.sets.length > 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Previous Sets</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {match.sets.map((set, index) => (
                      <div
                        key={index}
                        className="flex justify-between items-center p-3 bg-muted rounded-lg"
                      >
                        <span className="font-medium">Set {set.setNumber}</span>
                        <div className="flex items-center gap-4">
                          <span className="text-blue-600 font-semibold">{set.player1Score}</span>
                          <span className="text-muted-foreground">-</span>
                          <span className="text-red-600 font-semibold">{set.player2Score}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ) : (
              <p className="text-center text-muted-foreground py-8 text-sm">No completed sets yet</p>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* Fixed bottom bar — mobile live scoring */}
      {match.status === 'live' && !winner && (
        <div className="fixed bottom-0 inset-x-0 z-20 sm:hidden bg-card border-t shadow-lg px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex gap-2">
            <Button
              onClick={closeSet}
              disabled={updating || !canCloseSet(player1Score, player2Score, matchFormat)}
              variant="outline"
              className="flex-1 min-h-12 touch-manipulation"
            >
              <Trophy className="h-4 w-4 mr-1" />
              Close set
            </Button>
            <Button
              onClick={resetSet}
              disabled={updating}
              variant="outline"
              className="min-h-12 touch-manipulation px-4"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
