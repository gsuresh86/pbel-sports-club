/** Shared helpers for Google Form / sheet player imports. */

/** Normalize DOB from ISO or Indian dd/mm/yyyy. */
export function normalizeImportDob(value: string): string | undefined {
  const raw = value.trim();
  if (!raw) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dmy = raw.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${month}-${day}`;
  }
  return raw;
}

/** Age in whole years as of a date (defaults to today). */
export function ageFromDob(value: string, asOf: Date = new Date()): number | undefined {
  const iso = normalizeImportDob(value);
  if (!iso) return undefined;
  const born = new Date(iso);
  if (Number.isNaN(born.getTime())) return undefined;
  let age = asOf.getFullYear() - born.getFullYear();
  const monthDiff = asOf.getMonth() - born.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && asOf.getDate() < born.getDate())) age -= 1;
  return Math.max(0, age);
}

/**
 * Split values like C206, L-1405, K703 into tower + flat.
 * Returns original as flatNumber when pattern does not match.
 */
export function parseTowerFlat(raw: string): { tower?: string; flatNumber: string } {
  const s = raw.trim();
  if (!s) return { flatNumber: '' };
  const match = s.match(/^([A-Za-z])\s*-?\s*(\d+[A-Za-z]?)$/);
  if (match) {
    return { tower: match[1].toUpperCase(), flatNumber: match[2] };
  }
  return { flatNumber: s };
}
