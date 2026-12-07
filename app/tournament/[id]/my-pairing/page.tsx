'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { collection, getDocs, query, where } from 'firebase/firestore';
import Link from 'next/link';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import type { Match, Registration, Tournament } from '@/types';
import { doc, getDoc } from 'firebase/firestore';
import { tournamentMatchesRef } from '@/lib/firestore-paths';
import { formatChessResult } from '@/lib/chess/results';
import { computeChessStandings, formatPoints } from '@/lib/chess/standings';
import { isChessSport } from '@/lib/chess';

export default function MyChessPairingPage() {
  const params = useParams();
  const tournamentId = params.id as string;
  const { user, loading: authLoading } = useAuth();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [registration, setRegistration] = useState<Registration | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [sectionRegs, setSectionRegs] = useState<Registration[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) return;
    (async () => {
      try {
        const tSnap = await getDoc(doc(db, 'tournaments', tournamentId));
        if (!tSnap.exists()) {
          setError('Tournament not found');
          return;
        }
        const t = { id: tSnap.id, ...tSnap.data() } as Tournament;
        setTournament(t);
        if (!isChessSport(t.sport)) {
          setError('This page is for chess tournaments only');
          return;
        }
        const regsSnap = await getDocs(
          query(
            collection(db, 'tournaments', tournamentId, 'registrations'),
            where('linkedUserId', '==', user.id),
          ),
        );
        let reg =
          regsSnap.docs[0] != null
            ? ({ id: regsSnap.docs[0].id, ...regsSnap.docs[0].data() } as Registration)
            : null;
        if (!reg && user.email) {
          const byEmail = await getDocs(
            query(
              collection(db, 'tournaments', tournamentId, 'registrations'),
              where('email', '==', user.email),
            ),
          );
          if (byEmail.docs[0]) {
            reg = { id: byEmail.docs[0].id, ...byEmail.docs[0].data() } as Registration;
          }
        }
        if (!reg) {
          setError('No player registration is linked to your account yet. Ask the organizer to link your invitation.');
          return;
        }
        setRegistration(reg);
        const mSnap = await getDocs(tournamentMatchesRef(tournamentId));
        const allMatches = mSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Match));
        setMatches(allMatches.filter((m) => m.sectionId === reg!.chessSectionId));
        const allRegs = await getDocs(collection(db, 'tournaments', tournamentId, 'registrations'));
        setSectionRegs(
          allRegs.docs
            .map((d) => ({ id: d.id, ...d.data() } as Registration))
            .filter((r) => r.chessSectionId === reg!.chessSectionId),
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load');
      }
    })();
  }, [user, authLoading, tournamentId]);

  const myGames = useMemo(() => {
    if (!registration) return [];
    return matches
      .filter(
        (m) =>
          m.player1Id === registration.id ||
          m.player2Id === registration.id ||
          m.whitePlayerId === registration.id,
      )
      .sort((a, b) => (b.roundNumber ?? 0) - (a.roundNumber ?? 0));
  }, [matches, registration]);

  const current = myGames[0];
  const standings = useMemo(
    () =>
      computeChessStandings({
        players: sectionRegs.map((r) => ({
          id: r.id,
          name: r.name,
          rating: r.ratingSnapshot ?? r.chessRating,
          status: r.chessPlayerStatus,
        })),
        matches,
        tiebreaks: tournament?.chessTiebreaks,
      }),
    [sectionRegs, matches, tournament?.chessTiebreaks],
  );

  if (authLoading) {
    return <div className="p-8 text-center text-muted-foreground">Loading…</div>;
  }

  if (!user) {
    return (
      <div className="max-w-lg mx-auto p-8 space-y-4 text-center">
        <h1 className="text-xl font-semibold">My pairing</h1>
        <p className="text-muted-foreground">Sign in to see your board, colour, and opponent.</p>
        <Button asChild>
          <Link href={`/login?next=/tournament/${tournamentId}/my-pairing`}>Sign in</Link>
        </Button>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-lg mx-auto p-8 space-y-4 text-center">
        <h1 className="text-xl font-semibold">My pairing</h1>
        <p className="text-destructive">{error}</p>
        <Button asChild variant="outline">
          <Link href={`/tournament/${tournamentId}`}>Back to event</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto p-4 sm:p-8 space-y-6">
      <div>
        <p className="text-sm text-muted-foreground">{tournament?.name}</p>
        <h1 className="text-2xl font-semibold">Hello, {registration?.name}</h1>
      </div>

      {current ? (
        <div className="rounded-2xl border bg-card p-5 space-y-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            Round {current.roundNumber} · Board {current.boardNumber}
          </p>
          <p className="text-lg font-medium">
            You play{' '}
            <span className="font-bold">
              {(current.whitePlayerId || current.player1Id) === registration?.id
                ? 'White'
                : 'Black'}
            </span>
          </p>
          <p>
            Opponent:{' '}
            <span className="font-semibold">
              {current.player1Id === registration?.id
                ? current.player2Name
                : current.player1Name}
            </span>
          </p>
          <p className="text-2xl font-bold tabular-nums">
            {formatChessResult(current.chessResult) || 'Result pending'}
          </p>
        </div>
      ) : (
        <p className="text-muted-foreground">No pairing published for you yet.</p>
      )}

      <div className="space-y-2">
        <h2 className="font-semibold">Section standings</h2>
        <ul className="rounded-xl border divide-y">
          {standings.slice(0, 10).map((row) => (
            <li
              key={row.playerId}
              className={`flex justify-between px-3 py-2 text-sm ${
                row.playerId === registration?.id ? 'bg-amber-500/10 font-semibold' : ''
              }`}
            >
              <span>
                {row.rank}. {row.name}
              </span>
              <span className="tabular-nums">{formatPoints(row.points)}</span>
            </li>
          ))}
        </ul>
      </div>

      <Button asChild variant="outline" className="w-full">
        <Link href={`/tournament/${tournamentId}`}>Public event page</Link>
      </Button>
    </div>
  );
}
