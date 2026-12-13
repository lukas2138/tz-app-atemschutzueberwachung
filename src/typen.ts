// Datentypen der Atemschutzüberwachung nach dem Formblatt „Atemschutzüberwachung“ (Anlage 5 zur THW-DV 7)
// und Normalisierung gespeicherter bzw. eingelesener Daten.

/** Überwachungszeitpunkte der Vorlage (Spalten „0 / 0 / 10 / 20 / 30 Minuten“) */
export type Punkt = 'start' | 'anschluss' | 'drittel1' | 'drittel2' | 'ende';
export const PUNKTE: readonly Punkt[] = ['start', 'anschluss', 'drittel1', 'drittel2', 'ende'];
export const PUNKT_TEXT: Record<Punkt, string> = {
  start: 'Start',
  anschluss: 'Anschließen',
  drittel1: '1/3 Einsatz',
  drittel2: '2/3 Einsatz',
  ende: 'Ende',
};
/** Minuten nach dem Anschließen laut Spaltenkopf der Vorlage */
export const PUNKT_MINUTEN: Record<Punkt, number> = { start: 0, anschluss: 0, drittel1: 10, drittel2: 20, ende: 30 };

/** Trupp oder Sicherheitstrupp (gelb in der Vorlage) */
export type TruppArt = 'trupp' | 'sicherheit';

export interface Person {
  name: string;
  ov: string;
  /** PA-Nr. (Nummer des Pressluftatmers) */
  pa: string;
}

export interface Messung {
  /** Flaschendruck in bar (als Text, wie eingegeben) */
  druck: string;
  /** Datum und Uhrzeit (ISO) */
  zeit: string;
}

export interface Trupp {
  id: string;
  art: TruppArt;
  funkruf: string;
  /** [0] Truppführerin/Truppführer, [1..3] Helferin/Helfer – immer 4 Zeilen wie in der Vorlage */
  personen: Person[];
  m: Record<Punkt, Messung>;
  bemerkung: string;
  /** Einsatzziel erreicht (ISO) */
  ziel: string;
  /** Rückzug angetreten (ISO) */
  rueckzug: string;
  /** optionale Zusatzangaben je Trupp */
  auftrag: string;
  gefahrstoffe: string;
  geraet: string;
}

export interface Bild {
  /** JPEG/PNG als data-URL – fehlt, wenn per QR-Code bzw. Link (ohne Bild) weitergegeben */
  bild?: string;
  /** SHA-256 des Bildes (hex) – geht in die Prüfsumme ein */
  bildH: string;
}

export interface Ueberwachung {
  id: string;
  /** Datum (ISO, Tagesbeginn in Ortszeit wird nicht verlangt – maßgeblich ist der Kalendertag) */
  datum: string;
  einsatzstelle: string;
  /** Feld „Verantwortlich“ (Atemschutzüberwachung) */
  verantwortlich: string;
  /** optional: Lage und Skizze (einmal je Bogen) */
  lage: string;
  skizze?: Bild;
  trupps: Trupp[];
  /** Unterschrift der/des Verantwortlichen beim Abschluss (freiwillig) */
  sig?: Bild;
  /** Abschluss (ISO); leer = laufende Überwachung */
  abgeschlossen: string;
  /** Prüfsumme (SHA-256) über alles; leer = laufende Überwachung, die noch bearbeitet werden kann */
  h: string;
  erstellt: string;
  geaendert?: string;
  /** nur lokal: auf dieses Gerät eingelesen (Link, QR-Code, Datei) und nicht hier angelegt */
  eingelesen?: boolean;
}

const str = (v: unknown): string => (v == null ? '' : String(v));

export const leerePerson = (): Person => ({ name: '', ov: '', pa: '' });

export function leereMessungen(): Record<Punkt, Messung> {
  return { start: { druck: '', zeit: '' }, anschluss: { druck: '', zeit: '' }, drittel1: { druck: '', zeit: '' }, drittel2: { druck: '', zeit: '' }, ende: { druck: '', zeit: '' } };
}

function bild(o: unknown): Bild | undefined {
  const s = o as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object' || typeof s.bildH !== 'string' || !s.bildH) return undefined;
  const b: Bild = { bildH: s.bildH };
  if (typeof s.bild === 'string' && s.bild.startsWith('data:image/')) b.bild = s.bild;
  return b;
}

export function truppNormalisieren(o: unknown, neueId: () => string): Trupp {
  const r = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
  const personen = (Array.isArray(r.personen) ? r.personen : []).slice(0, 4).map((p) => {
    const q = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    return { name: str(q.name), ov: str(q.ov), pa: str(q.pa) };
  });
  while (personen.length < 4) personen.push(leerePerson());
  const mRoh = (r.m && typeof r.m === 'object' ? r.m : {}) as Record<string, unknown>;
  const m = leereMessungen();
  for (const p of PUNKTE) {
    const x = mRoh[p] as Record<string, unknown> | undefined;
    if (x && typeof x === 'object') m[p] = { druck: str(x.druck), zeit: str(x.zeit) };
  }
  return {
    id: str(r.id) || neueId(),
    art: r.art === 'sicherheit' ? 'sicherheit' : 'trupp',
    funkruf: str(r.funkruf),
    personen,
    m,
    bemerkung: str(r.bemerkung),
    ziel: str(r.ziel),
    rueckzug: str(r.rueckzug),
    auftrag: str(r.auftrag),
    gefahrstoffe: str(r.gefahrstoffe),
    geraet: str(r.geraet),
  };
}

let zaehler = 0;
const ersatzId = (): string => `t${Date.now().toString(36)}${(zaehler++).toString(36)}`;

/** Bringt beliebige (z. B. eingelesene) Daten in die aktuelle Form. */
export function normalisieren(o: unknown): Ueberwachung | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (!r.id) return null;
  const u: Ueberwachung = {
    id: str(r.id),
    datum: str(r.datum),
    einsatzstelle: str(r.einsatzstelle),
    verantwortlich: str(r.verantwortlich),
    lage: str(r.lage),
    trupps: (Array.isArray(r.trupps) ? r.trupps : []).map((t) => truppNormalisieren(t, ersatzId)),
    abgeschlossen: str(r.abgeschlossen),
    h: str(r.h),
    erstellt: str(r.erstellt) || new Date().toISOString(),
  };
  const sk = bild(r.skizze);
  if (sk) u.skizze = sk;
  const sig = bild(r.sig);
  if (sig) u.sig = sig;
  if (typeof r.geaendert === 'string') u.geaendert = r.geaendert;
  if (r.eingelesen === true) u.eingelesen = true;
  return u;
}
