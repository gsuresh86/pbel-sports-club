'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  addDoc,
  collection,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  doc,
  serverTimestamp,
  getDocs,
} from 'firebase/firestore';
import Papa from 'papaparse';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { adminPillBadgeClass } from '@/components/admin/admin-list-table';
import type { ChessPlayerStatus, ChessSection, Registration, Tournament, User } from '@/types';
import { tournamentChessSectionsRef } from '@/lib/firestore-paths';
import {
  ensureChessPlayerPublicProjection,
  linkPlayerToUser,
  seedDefaultChessSections,
  updateChessPlayer,
} from '@/lib/chess/operations';
import { writeChessAudit } from '@/lib/chess/audit';
import { upsertPublicPlayer } from '@/lib/public-players';
import { ageFromDob, normalizeImportDob, parseTowerFlat } from '@/lib/player-import';
import { ProfilePhotoUpload } from '@/components/ui/profile-photo-upload';
import { DatePickerInput } from '@/components/ui/date-picker-input';
import { ChessPlayerAvatar } from '@/components/admin/chess/ChessPlayerAvatar';
import { cn } from '@/lib/utils';
import { Link2, Pencil, Plus, Upload } from 'lucide-react';

function chessPlayerStatusBadgeClass(status: ChessPlayerStatus | string) {
  switch (status) {
    case 'active':
      return 'bg-emerald-50 text-emerald-700 border-emerald-100';
    case 'late':
      return 'bg-amber-50 text-amber-700 border-amber-100';
    case 'withdrawn':
      return 'bg-rose-50 text-rose-700 border-rose-100';
    default:
      return 'bg-slate-100 text-muted-foreground border-border';
  }
}
import { format } from 'date-fns';

const TOWERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P'] as const;

const EMPTY_FORM = {
  name: '',
  dateOfBirth: '',
  sectionId: '',
  chessRating: '',
  gender: 'male' as 'male' | 'female' | 'other',
  phone: '',
  email: '',
  tower: '',
  flatNumber: '',
  schoolOrClub: '',
  fideId: '',
  profilePhotoUrl: null as string | null,
};

/** Firestore rejects `undefined` field values — drop them before writes. */
function withoutUndefined<T extends Record<string, unknown>>(data: T): T {
  return Object.fromEntries(
    Object.entries(data).filter(([, v]) => v !== undefined),
  ) as T;
}

/** Match CSV section labels like "Open Category" to seeded sections ("Open"). */
function findSectionForImport(
  sections: ChessSection[],
  sectionName: string,
): ChessSection | undefined {
  const raw = sectionName.trim().toLowerCase();
  const slug = raw.replace(/\s+/g, '-');
  const stripped = raw.replace(/\s+category$/, '').trim();
  return sections.find(
    (s) =>
      s.name.toLowerCase() === raw ||
      s.name.toLowerCase() === stripped ||
      s.slug === slug ||
      s.slug === stripped.replace(/\s+/g, '-'),
  );
}

interface ChessPlayersPanelProps {
  tournament: Tournament;
  registrations: Registration[];
  onChanged?: () => void;
}

type CsvRow = Record<string, string>;

/** Normalize CSV headers so common aliases work without renaming columns. */
function normalizeCsvRows(rows: CsvRow[], fields: string[] | undefined): CsvRow[] {
  const alias: Record<string, string> = {
    player: 'name',
    playername: 'name',
    fullname: 'name',
    category: 'section',
    agegroup: 'section',
    group: 'section',
    selectcategorytoenroll: 'section',
    categorytoenroll: 'section',
    dob: 'dateOfBirth',
    dateofbirth: 'dateOfBirth',
    birthdate: 'dateOfBirth',
    rating: 'rating',
    fide: 'fideId',
    fideid: 'fideId',
    externalid: 'fideId',
    school: 'schoolOrClub',
    club: 'schoolOrClub',
    schoolorclub: 'schoolOrClub',
    tower: 'tower',
    flat: 'flatNumber',
    flatno: 'flatNumber',
    flatnumber: 'flatNumber',
    playerflatnumber: 'flatNumber',
    emailaddress: 'email',
    mobilenumberwhatsapp: 'phone',
    mobilenumber: 'phone',
    whatsapp: 'phone',
    phone: 'phone',
    email: 'email',
  };
  const mapKey = (raw: string) => {
    const key = raw.toLowerCase().replace(/[\s_-]+/g, '');
    return alias[key] ?? raw;
  };
  return rows.map((row) => {
    const next: CsvRow = {};
    for (const [k, v] of Object.entries(row)) {
      const nk = mapKey(k);
      if (next[nk] == null || next[nk] === '') next[nk] = v;
    }
    // Ensure required keys exist even if original header used alias only
    if (!next.name && fields) {
      for (const f of fields) {
        const nk = mapKey(f);
        if (nk === 'name' && row[f]) next.name = row[f];
        if (nk === 'section' && row[f]) next.section = row[f];
      }
    }
    return next;
  });
}

export function ChessPlayersPanel({
  tournament,
  registrations,
  onChanged,
}: ChessPlayersPanelProps) {
  const { user } = useAuth();
  const [sections, setSections] = useState<ChessSection[]>([]);
  const [sectionFilter, setSectionFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<{
    rows: CsvRow[];
    errors: string[];
  } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [linkUserId, setLinkUserId] = useState('');
  const [staffUsers, setStaffUsers] = useState<User[]>([]);

  const locked = !!tournament.registrationLockedAt;

  useEffect(() => {
    seedDefaultChessSections(tournament.id).catch(() => undefined);
    const unsub = onSnapshot(
      query(tournamentChessSectionsRef(tournament.id), orderBy('sortOrder', 'asc')),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as ChessSection));
        setSections(list);
      },
    );
    return () => unsub();
  }, [tournament.id]);

  useEffect(() => {
    getDocs(collection(db, 'users'))
      .then((snap) => {
        setStaffUsers(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as User)).filter((u) => u.isActive !== false),
        );
      })
      .catch(() => undefined);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registrations.filter((r) => {
      if (sectionFilter !== 'all' && r.chessSectionId !== sectionFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.fideId ?? '').toLowerCase().includes(q) ||
        (r.schoolOrClub ?? '').toLowerCase().includes(q) ||
        (r.tower ?? '').toLowerCase().includes(q) ||
        (r.flatNumber ?? '').toLowerCase().includes(q) ||
        `${r.tower ?? ''}${r.flatNumber ?? ''}`.toLowerCase().includes(q) ||
        (r.email ?? '').toLowerCase().includes(q)
      );
    });
  }, [registrations, sectionFilter, search]);

  const openAdd = () => {
    setEditingId(null);
    setFormError(null);
    setLinkUserId('');
    setForm({
      ...EMPTY_FORM,
      sectionId: sections[0]?.id || '',
    });
    setDrawerOpen(true);
  };

  const openEdit = (reg: Registration) => {
    setEditingId(reg.id);
    setFormError(null);
    setLinkUserId(reg.linkedUserId || '');
    setForm({
      name: reg.name || '',
      dateOfBirth: reg.dateOfBirth || '',
      sectionId: reg.chessSectionId || '',
      chessRating: reg.chessRating != null ? String(reg.chessRating) : '',
      gender: reg.gender || 'male',
      phone: reg.phone || '',
      email: reg.email || '',
      tower: reg.tower || '',
      flatNumber: reg.flatNumber || '',
      schoolOrClub: reg.schoolOrClub || '',
      fideId: reg.fideId || '',
      profilePhotoUrl: reg.profilePhotoUrl || null,
    });
    setDrawerOpen(true);
  };

  const savePlayer = async () => {
    if (!user) return;
    if (!form.name.trim() || !form.sectionId) {
      setFormError('Name and section are required');
      return;
    }
    const section = sections.find((s) => s.id === form.sectionId);
    const selectedCategory = (`chess-${section?.slug ?? 'open'}`) as Registration['selectedCategory'];
    const isLate = locked && !editingId;

    setBusy(true);
    setFormError(null);
    try {
      if (editingId) {
        await updateChessPlayer({
          tournamentId: tournament.id,
          registrationId: editingId,
          actorId: user.id,
          actorName: user.name,
          patch: {
            name: form.name.trim(),
            dateOfBirth: form.dateOfBirth || undefined,
            gender: form.gender,
            phone: form.phone || '',
            email: form.email || '',
            tower: form.tower || '',
            flatNumber: form.flatNumber.trim() || '',
            chessSectionId: form.sectionId,
            selectedCategory,
            chessRating: form.chessRating ? Number(form.chessRating) : undefined,
            schoolOrClub: form.schoolOrClub.trim() || '',
            fideId: form.fideId.trim() || '',
            profilePhotoUrl: form.profilePhotoUrl || '',
          },
        });
        if (linkUserId !== (registrations.find((r) => r.id === editingId)?.linkedUserId || '')) {
          await linkPlayerToUser({
            tournamentId: tournament.id,
            registrationId: editingId,
            linkedUserId: linkUserId || null,
            actorId: user.id,
            actorName: user.name,
          });
        }
        setMessage(`Updated ${form.name.trim()}`);
      } else {
        const rating = form.chessRating ? Number(form.chessRating) : undefined;
        const payload: Partial<Registration> = {
          tournamentId: tournament.id,
          name: form.name.trim(),
          age: form.dateOfBirth
            ? Math.max(
                0,
                new Date(tournament.startDate).getFullYear() -
                  new Date(form.dateOfBirth).getFullYear(),
              )
            : 0,
          gender: form.gender,
          phone: form.phone || '',
          email: form.email || '',
          expertiseLevel: 'intermediate',
          selectedCategory,
          chessSectionId: form.sectionId,
          chessPlayerStatus: isLate ? 'late' : 'active',
          registrationStatus: 'approved',
          paymentStatus: 'paid',
          registrationCode: `CHESS-${Date.now().toString(36).toUpperCase()}`,
          registeredAt: new Date(),
          approvedAt: new Date(),
          approvedBy: user.id,
        };
        if (form.dateOfBirth) payload.dateOfBirth = form.dateOfBirth;
        if (rating != null && !Number.isNaN(rating)) payload.chessRating = rating;
        if (form.tower) payload.tower = form.tower;
        if (form.flatNumber.trim()) payload.flatNumber = form.flatNumber.trim();
        if (form.schoolOrClub.trim()) payload.schoolOrClub = form.schoolOrClub.trim();
        if (form.fideId.trim()) payload.fideId = form.fideId.trim();
        if (form.profilePhotoUrl?.trim()) payload.profilePhotoUrl = form.profilePhotoUrl.trim();
        if (isLate && rating != null && !Number.isNaN(rating)) payload.ratingSnapshot = rating;
        if (linkUserId) payload.linkedUserId = linkUserId;

        const writePayload = withoutUndefined({
          ...payload,
          createdAt: serverTimestamp(),
        } as Record<string, unknown>);
        const ref = await addDoc(
          collection(db, 'tournaments', tournament.id, 'registrations'),
          writePayload,
        );
        await upsertPublicPlayer(db, tournament.id, ref.id, payload as Registration);
        await writeChessAudit({
          tournamentId: tournament.id,
          actorId: user.id,
          actorName: user.name,
          action: isLate ? 'player.late-entry' : 'player.add',
          entityType: 'registration',
          entityId: ref.id,
          after: { name: payload.name, sectionId: form.sectionId, late: isLate },
        });
        setMessage(isLate ? `Late entry: ${payload.name}` : `Added ${payload.name}`);
      }
      setDrawerOpen(false);
      onChanged?.();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (reg: Registration, status: 'active' | 'withdrawn' | 'late') => {
    if (!user) return;
    setBusy(true);
    try {
      await updateChessPlayer({
        tournamentId: tournament.id,
        registrationId: reg.id,
        actorId: user.id,
        actorName: user.name,
        patch: { chessPlayerStatus: status },
        reason: `status → ${status}`,
      });
      await ensureChessPlayerPublicProjection(tournament.id, {
        ...reg,
        chessPlayerStatus: status,
      });
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  const onCsvFile = (file: File) => {
    Papa.parse<CsvRow>(file, {
      header: true,
      skipEmptyLines: true,
      complete: (result) => {
        const errors: string[] = [];
        const rows = normalizeCsvRows(result.data, result.meta.fields);
        const headers = new Set(
          Object.keys(rows[0] ?? {}).map((h) => h.toLowerCase().replace(/[\s_-]+/g, '')),
        );
        // Also accept aliases as satisfying required columns
        if (!headers.has('name') && !headers.has('player') && !headers.has('fullname')) {
          errors.push('Missing column: name (or Player / Full Name)');
        }
        if (!headers.has('section') && !headers.has('category') && !headers.has('agegroup')) {
          errors.push('Missing column: section (or Category / Age Group)');
        }
        const seen = new Set<string>();
        rows.forEach((row, i) => {
          const name = (row.name || '').trim();
          const section = (row.section || '').trim();
          const dob = (row.dateOfBirth || row.dob || '').trim();
          const external = (row.fideId || row.externalId || '').trim();
          if (!name) errors.push(`Row ${i + 2}: name required`);
          if (!section) errors.push(`Row ${i + 2}: section required`);
          const key = `${name.toLowerCase()}|${dob}`;
          if (name && seen.has(key)) errors.push(`Row ${i + 2}: duplicate name+DOB`);
          if (name) seen.add(key);
          if (external) {
            const extKey = `ext:${external.toLowerCase()}`;
            if (seen.has(extKey)) errors.push(`Row ${i + 2}: duplicate external id`);
            seen.add(extKey);
          }
          const sectionMatch = findSectionForImport(sections, section);
          if (section && !sectionMatch) errors.push(`Row ${i + 2}: unknown section "${section}"`);
        });
        setImportPreview({ rows, errors });
      },
    });
  };

  const commitImport = async () => {
    if (!user || !importPreview || importPreview.errors.length) return;
    setBusy(true);
    setError(null);
    try {
      let added = 0;
      for (const row of importPreview.rows) {
        const name = (row.name || row.Name || '').trim();
        const sectionName = (row.section || row.Section || '').trim();
        const section = findSectionForImport(sections, sectionName);
        if (!section) continue;
        const dob = normalizeImportDob(row.dateOfBirth || row.dob || '');
        const schoolOrClub = (row.schoolOrClub || row.club || row.school || '').trim();
        const fideId = (row.fideId || row.externalId || '').trim();
        let tower = (row.tower || '').trim().toUpperCase();
        let flatNumber = (row.flatNumber || row.flat || '').trim();
        if (flatNumber && !tower) {
          const parsed = parseTowerFlat(flatNumber);
          if (parsed.tower) tower = parsed.tower;
          flatNumber = parsed.flatNumber;
        }
        const rating = row.rating ? Number(row.rating) : undefined;
        const asOf = tournament.startDate ? new Date(tournament.startDate) : new Date();
        const payload: Partial<Registration> = {
          tournamentId: tournament.id,
          name,
          age: dob ? ageFromDob(dob, asOf) ?? 0 : 0,
          gender: ((row.gender || 'other').toLowerCase() as Registration['gender']) || 'other',
          phone: (row.phone || '').trim(),
          email: (row.email || '').trim(),
          expertiseLevel: 'intermediate',
          selectedCategory: `chess-${section.slug}` as Registration['selectedCategory'],
          chessSectionId: section.id,
          chessPlayerStatus: locked ? 'late' : 'active',
          registrationStatus: 'approved',
          paymentStatus: 'paid',
          registrationCode: `CHESS-${Date.now().toString(36).toUpperCase()}-${added}`,
          registeredAt: new Date(),
          approvedAt: new Date(),
          approvedBy: user.id,
        };
        if (dob) payload.dateOfBirth = dob;
        if (rating != null && !Number.isNaN(rating)) payload.chessRating = rating;
        if (tower) payload.tower = tower;
        if (flatNumber) payload.flatNumber = flatNumber;
        if (schoolOrClub) payload.schoolOrClub = schoolOrClub;
        if (fideId) payload.fideId = fideId;
        if (locked && rating != null && !Number.isNaN(rating)) payload.ratingSnapshot = rating;

        const ref = await addDoc(
          collection(db, 'tournaments', tournament.id, 'registrations'),
          withoutUndefined({ ...payload, createdAt: serverTimestamp() } as Record<string, unknown>),
        );
        await upsertPublicPlayer(db, tournament.id, ref.id, payload as Registration);
        added++;
      }
      await writeChessAudit({
        tournamentId: tournament.id,
        actorId: user.id,
        actorName: user.name,
        action: 'player.csv-import',
        entityType: 'tournament',
        entityId: tournament.id,
        after: { added, locked },
      });
      setImportPreview(null);
      setMessage(`Imported ${added} players`);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border bg-card p-4 md:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Chess player register</h2>
          <p className="text-sm text-muted-foreground">
            Admin-only entry. {locked ? 'List locked — new adds become late entries.' : 'Public self-registration is closed.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy} asChild>
            <label className="cursor-pointer">
              <Upload className="mr-1.5 h-3.5 w-3.5" />
              Import CSV
              <input
                type="file"
                accept=".csv"
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onCsvFile(file);
                  e.target.value = '';
                }}
              />
            </label>
          </Button>
          <Button type="button" size="sm" onClick={openAdd}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {locked ? 'Late entry' : 'Add player'}
          </Button>
        </div>
      </div>

      {importPreview && (
        <div className="rounded-lg border p-3 space-y-2">
          <p className="text-sm font-medium">
            Preview: {importPreview.rows.length} rows · {importPreview.errors.length} errors
          </p>
          {importPreview.errors.slice(0, 8).map((err) => (
            <p key={err} className="text-xs text-destructive">{err}</p>
          ))}
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={busy || importPreview.errors.length > 0}
              onClick={commitImport}
            >
              Commit import
            </Button>
            <Button type="button" variant="ghost" onClick={() => setImportPreview(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2">
        <Input
          placeholder="Search name, school, id, email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-xs"
        />
        <Select value={sectionFilter} onValueChange={setSectionFilter}>
          <SelectTrigger className="sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sections</SelectItem>
            {sections.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {message && <p className="text-sm text-emerald-600">{message}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="p-2 text-left w-10" />
              <th className="p-2 text-left">Name</th>
              <th className="p-2 text-left">Section</th>
              <th className="p-2 text-right">Rating</th>
              <th className="p-2 text-left">Status</th>
              <th className="p-2 text-left">Linked</th>
              <th className="p-2 text-left">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const section = sections.find((s) => s.id === r.chessSectionId);
              return (
                <tr key={r.id} className="border-t">
                  <td className="p-2 pr-0">
                    <ChessPlayerAvatar name={r.name} photoUrl={r.profilePhotoUrl} />
                  </td>
                  <td className="p-2 font-medium">{r.name}</td>
                  <td className="p-2">{section?.name ?? r.selectedCategory}</td>
                  <td className="p-2 text-right tabular-nums">{r.chessRating ?? '—'}</td>
                  <td className="p-2">
                    <Badge
                      className={cn(
                        adminPillBadgeClass,
                        'capitalize',
                        chessPlayerStatusBadgeClass(r.chessPlayerStatus ?? 'active'),
                      )}
                    >
                      {r.chessPlayerStatus ?? 'active'}
                    </Badge>
                  </td>
                  <td className="p-2 text-xs text-muted-foreground">
                    {r.linkedUserId ? 'Yes' : '—'}
                  </td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => openEdit(r)}>
                        <Pencil className="h-3 w-3 mr-1" />
                        Edit
                      </Button>
                      {(r.chessPlayerStatus ?? 'active') === 'withdrawn' ? (
                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setStatus(r, 'active')}>
                          Activate
                        </Button>
                      ) : (
                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setStatus(r, 'withdrawn')}>
                          Withdraw
                        </Button>
                      )}
                      {locked && (r.chessPlayerStatus ?? 'active') !== 'late' && (
                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setStatus(r, 'late')}>
                          Mark late
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={7} className="p-4 text-center text-muted-foreground">
                  No players yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Drawer
        open={drawerOpen}
        onOpenChange={(open) => {
          setDrawerOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <DrawerContent
          side="right"
          className="max-w-md"
          onPointerDownOutside={(event) => {
            const target = event.target as HTMLElement | null;
            if (
              target?.closest(
                '[data-slot="popover-content"], [data-slot="calendar"], [data-radix-popper-content-wrapper]',
              )
            ) {
              event.preventDefault();
            }
          }}
          onInteractOutside={(event) => {
            const target = event.target as HTMLElement | null;
            if (
              target?.closest(
                '[data-slot="popover-content"], [data-slot="calendar"], [data-radix-popper-content-wrapper]',
              )
            ) {
              event.preventDefault();
            }
          }}
        >
          <DrawerHeader className="flex-shrink-0 border-b">
            <DrawerTitle>
              {editingId ? 'Edit player' : locked ? 'Late entry' : 'Add player'}
            </DrawerTitle>
            <DrawerDescription>
              {editingId
                ? 'Correcting a display name keeps the same id and pairing history.'
                : locked
                  ? 'Late entries join from the next round.'
                  : 'Required: name and section.'}
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <ProfilePhotoUpload
              label="Profile photo"
              tournamentId={tournament.id}
              uploadKey={editingId ? `chess-${editingId}` : 'chess-new'}
              value={form.profilePhotoUrl}
              onChange={(url) => setForm((prev) => ({ ...prev, profilePhotoUrl: url }))}
              onUploadingChange={setPhotoUploading}
              disabled={busy}
            />
            <div className="space-y-2">
              <Label>Name *</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
            </div>
            <div className="space-y-2">
              <Label>Section *</Label>
              <Select value={form.sectionId} onValueChange={(v) => setForm({ ...form, sectionId: v })}>
                <SelectTrigger>
                  <SelectValue placeholder="Section" />
                </SelectTrigger>
                <SelectContent>
                  {sections.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <DatePickerInput
                id="chess-player-dob"
                label="Date of birth"
                value={form.dateOfBirth}
                onChange={(dateOfBirth) => setForm({ ...form, dateOfBirth })}
                placeholder="dd/mm/yyyy"
                max={format(new Date(), 'yyyy-MM-dd')}
                className="space-y-2"
              />
              <div className="space-y-2">
                <Label>Rating</Label>
                <Input
                  type="number"
                  value={form.chessRating}
                  onChange={(e) => setForm({ ...form, chessRating: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Gender</Label>
              <Select
                value={form.gender}
                onValueChange={(v: 'male' | 'female' | 'other') => setForm({ ...form, gender: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="male">Male</SelectItem>
                  <SelectItem value="female">Female</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Phone</Label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Email</Label>
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Tower</Label>
                <Select
                  value={form.tower || 'none'}
                  onValueChange={(v) => setForm({ ...form, tower: v === 'none' ? '' : v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Tower" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not set</SelectItem>
                    {TOWERS.map((t) => (
                      <SelectItem key={t} value={t}>
                        Tower {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Flat number</Label>
                <Input
                  value={form.flatNumber}
                  onChange={(e) => setForm({ ...form, flatNumber: e.target.value })}
                  placeholder="e.g. 206"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>
                School / club <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                value={form.schoolOrClub}
                onChange={(e) => setForm({ ...form, schoolOrClub: e.target.value })}
                placeholder="Optional"
              />
            </div>
            <div className="space-y-2">
              <Label>
                FIDE / external ID <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                value={form.fideId}
                onChange={(e) => setForm({ ...form, fideId: e.target.value })}
                placeholder="Optional"
              />
            </div>
            <div className="space-y-2 rounded-lg border p-3">
              <Label className="flex items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5" />
                Link signed-in account (my pairing)
              </Label>
              <Select value={linkUserId || 'none'} onValueChange={(v) => setLinkUserId(v === 'none' ? '' : v)}>
                <SelectTrigger>
                  <SelectValue placeholder="No linked account" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No linked account</SelectItem>
                  {staffUsers.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name || u.email} ({u.email})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Or leave blank — player can match by the same email on /my-pairing.
              </p>
            </div>
            {formError && <p className="text-sm text-destructive">{formError}</p>}
          </div>
          <DrawerFooter className="flex-shrink-0 border-t flex-row justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy || photoUploading} onClick={savePlayer}>
              {busy ? 'Saving…' : editingId ? 'Save changes' : locked ? 'Add late entry' : 'Save player'}
            </Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
