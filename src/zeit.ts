// Taktische Zeitangaben (Datum-Zeit-Gruppe) in Ortszeit des Geräts.
//   Datum/Uhrzeit eines Eintrags: TThhmmMMMJJ, z. B. 131534DEZ26
//   Datum oben rechts:            TTMMMJJ,     z. B. 13DEZ26

export const MONATE = ['JAN', 'FEB', 'MRZ', 'APR', 'MAI', 'JUN', 'JUL', 'AUG', 'SEP', 'OKT', 'NOV', 'DEZ'] as const;

const zwei = (n: number): string => String(n).padStart(2, '0');

function alsDatum(d: Date | string): Date {
  return typeof d === 'string' ? new Date(d) : d;
}

/** TThhmmMMMJJ */
export function taktisch(d: Date | string): string {
  const t = alsDatum(d);
  if (Number.isNaN(t.getTime())) return '';
  return zwei(t.getDate()) + zwei(t.getHours()) + zwei(t.getMinutes()) + MONATE[t.getMonth()] + zwei(t.getFullYear() % 100);
}

/** TTMMMJJ */
export function datumTaktisch(d: Date | string): string {
  const t = alsDatum(d);
  if (Number.isNaN(t.getTime())) return '';
  return zwei(t.getDate()) + MONATE[t.getMonth()] + zwei(t.getFullYear() % 100);
}

/** Uhrzeit hhmm, z. B. 1534 */
export function uhrzeit(d: Date | string): string {
  const t = alsDatum(d);
  if (Number.isNaN(t.getTime())) return '';
  return zwei(t.getHours()) + zwei(t.getMinutes());
}

/** Klartext für Tooltips, z. B. „13.12.2026, 15:34:12“ */
export function klartext(d: Date | string): string {
  const t = alsDatum(d);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'medium' });
}
