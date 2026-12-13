// Fachlogik der Atemschutzüberwachung – ohne Oberfläche und Speicher, damit sie testbar bleibt.
//
// Ablauf
//   Bogen anlegen (Datum, Einsatzstelle, Verantwortlich), Trupps mit Funkrufname, Personen und PA-Nr. eintragen.
//   Je Trupp werden Start, Anschließen, 1/3 Einsatz, 2/3 Einsatz und Ende mit Druck und Uhrzeit erfasst,
//   dazu Einsatzziel und Rückzug (Uhrzeit). Ab „Anschließen“ läuft die Uhr; 1/3, 2/3 und Ende sind nach
//   10, 20 und 30 Minuten fällig (Spaltenkopf der Vorlage).
//   „Abschließen“ schreibt den Bogen fest (Prüfsumme). Danach ist nichts mehr änderbar.

import { PUNKTE, PUNKT_MINUTEN, PUNKT_TEXT, leereMessungen, leerePerson, type Punkt, type Trupp, type TruppArt, type Ueberwachung } from './typen';

const hex = (buf: ArrayBuffer): string => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256(daten: string | Uint8Array | ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Diese Umgebung bietet keine Prüfsummen (nur über https nutzbar).');
  const bytes = typeof daten === 'string' ? new TextEncoder().encode(daten) : daten instanceof Uint8Array ? daten : new Uint8Array(daten);
  return hex(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
}

export const abgeschlossen = (u: Ueberwachung): boolean => !!u.h;

export function neuerTrupp(art: TruppArt, id: string): Trupp {
  return {
    id,
    art,
    funkruf: '',
    personen: [leerePerson(), leerePerson(), leerePerson(), leerePerson()],
    m: leereMessungen(),
    bemerkung: '',
    ziel: '',
    rueckzug: '',
    auftrag: '',
    gefahrstoffe: '',
    geraet: '',
  };
}

/** „1. Trupp“, „2. Trupp“ …, „Sicherheitstrupp“, „2. Sicherheitstrupp“ … – Zählung je Art in der Reihenfolge des Bogens. */
export function truppName(u: Ueberwachung, t: Trupp): string {
  const gleiche = u.trupps.filter((x) => x.art === t.art);
  const n = gleiche.findIndex((x) => x.id === t.id) + 1;
  if (t.art === 'sicherheit') return n > 1 ? `${n}. Sicherheitstrupp` : 'Sicherheitstrupp';
  return `${n || 1}. Trupp`;
}

/** Kurzbezeichnung eines Trupps, z. B. „1. Trupp (Atemschutztrupp 1)“ */
export function truppBezeichnung(u: Ueberwachung, t: Trupp): string {
  return t.funkruf.trim() ? `${truppName(u, t)} (${t.funkruf.trim()})` : truppName(u, t);
}

export type TruppStand = 'bereit' | 'vorbereitet' | 'einsatz' | 'zurueck';
export const TRUPP_STAND_TEXT: Record<TruppStand, string> = {
  bereit: 'Bereit',
  vorbereitet: 'Startdruck erfasst',
  einsatz: 'Im Einsatz',
  zurueck: 'Einsatz beendet',
};

export function truppStand(t: Trupp): TruppStand {
  if (t.m.ende.zeit) return 'zurueck';
  if (t.m.anschluss.zeit) return 'einsatz';
  if (t.m.start.zeit || t.m.start.druck) return 'vorbereitet';
  return 'bereit';
}

const MIN = 60_000;

/** Laufzeit in ms seit dem Anschließen (bis zum Ende, falls eingetragen); null ohne Anschließen. */
export function laufzeit(t: Trupp, jetzt = new Date()): number | null {
  if (!t.m.anschluss.zeit) return null;
  const a = new Date(t.m.anschluss.zeit).getTime();
  const e = t.m.ende.zeit ? new Date(t.m.ende.zeit).getTime() : jetzt.getTime();
  if (Number.isNaN(a) || Number.isNaN(e)) return null;
  return Math.max(0, e - a);
}

export interface Faelligkeit {
  punkt: Punkt;
  /** Zeitpunkt, zu dem der Punkt laut Vorlage fällig ist (ISO) */
  zeit: string;
  /** ms bis zur Fälligkeit; negativ = überfällig */
  rest: number;
}

/** Noch offene Prüfzeitpunkte (1/3, 2/3, Ende) eines Trupps im Einsatz, frühester zuerst. */
export function offenePunkte(t: Trupp, jetzt = new Date()): Faelligkeit[] {
  if (!t.m.anschluss.zeit || t.m.ende.zeit) return [];
  const a = new Date(t.m.anschluss.zeit).getTime();
  if (Number.isNaN(a)) return [];
  return (['drittel1', 'drittel2', 'ende'] as const)
    .filter((p) => !t.m[p].zeit)
    .map((p) => {
      const f = a + PUNKT_MINUTEN[p] * MIN;
      return { punkt: p, zeit: new Date(f).toISOString(), rest: f - jetzt.getTime() };
    });
}

/** Fällige (erreichte, aber nicht erfasste) Prüfzeitpunkte. */
export const faelligePunkte = (t: Trupp, jetzt = new Date()): Faelligkeit[] => offenePunkte(t, jetzt).filter((f) => f.rest <= 0);

/** Prüft einen eingegebenen Druck (bar). Leer ist erlaubt. */
export function druckPruefen(d: string): string {
  const t = d.trim().replace(',', '.');
  if (!t) return '';
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 400) throw new Error('Bitte den Druck in bar als Zahl zwischen 0 und 400 eingeben.');
  return String(Math.round(n));
}

/** Erfasst Druck und Uhrzeit (jetzt) an einem Überwachungspunkt. */
export function messen(t: Trupp, p: Punkt, druck: string, jetzt = new Date()): void {
  const d = druckPruefen(druck);
  if (!d) throw new Error(`Bitte den Druck für „${PUNKT_TEXT[p]}“ eingeben.`);
  if (p !== 'start' && p !== 'anschluss' && !t.m.anschluss.zeit) throw new Error('Zuerst „Anschließen“ erfassen.');
  t.m[p] = { druck: d, zeit: jetzt.toISOString() };
}

/** Einsatzziel bzw. Rückzug jetzt eintragen; ein angegebener Druck wird in der Bemerkung vermerkt (wie im Muster). */
export function zielOderRueckzug(t: Trupp, art: 'ziel' | 'rueckzug', druck: string, jetzt = new Date()): void {
  const d = druckPruefen(druck);
  t[art] = jetzt.toISOString();
  if (d) {
    const vermerk = `${art === 'ziel' ? 'Einsatzziel' : 'Rückzug'} ${d} bar`;
    t.bemerkung = t.bemerkung.trim() ? `${t.bemerkung.trim()}, ${vermerk}` : vermerk;
  }
}

/**
 * Uhrzeit „hh:mm“ (z. B. aus einem Eingabefeld) in einen Zeitpunkt umrechnen: Es gilt der Tag, an dem die Uhrzeit dem
 * Bezugszeitpunkt am nächsten liegt (über Mitternacht hinweg richtig).
 */
export function zeitAusUhrzeit(hhmm: string, bezug: Date): string {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(hhmm.trim());
  if (!m) return '';
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return '';
  let best: Date | null = null;
  for (const tage of [-1, 0, 1]) {
    const d = new Date(bezug);
    d.setDate(d.getDate() + tage);
    d.setHours(h, min, 0, 0);
    if (!best || Math.abs(d.getTime() - bezug.getTime()) < Math.abs(best.getTime() - bezug.getTime())) best = d;
  }
  return best ? best.toISOString() : '';
}

/** Bezugszeitpunkt für von Hand eingetragene Uhrzeiten eines Trupps: frühester erfasster Zeitpunkt, sonst Datum des Bogens bzw. jetzt. */
export function bezugszeit(u: Ueberwachung, t: Trupp, jetzt = new Date()): Date {
  const zeiten = [...PUNKTE.map((p) => t.m[p].zeit), t.ziel, t.rueckzug].filter(Boolean).map((z) => new Date(z).getTime()).filter((n) => !Number.isNaN(n));
  if (zeiten.length) return new Date(Math.min(...zeiten));
  if (u.datum) {
    const d = new Date(u.datum + 'T12:00');
    if (!Number.isNaN(d.getTime()) && d.toDateString() !== jetzt.toDateString()) return d;
  }
  return jetzt;
}

/** Trupp hat Angaben (für Liste, PDF-Entwertung, Entfernen) */
export function truppBelegt(t: Trupp): boolean {
  return (
    !!t.funkruf.trim() ||
    t.personen.some((p) => p.name.trim() || p.ov.trim() || p.pa.trim()) ||
    PUNKTE.some((p) => t.m[p].druck || t.m[p].zeit) ||
    !!(t.bemerkung.trim() || t.ziel || t.rueckzug || t.auftrag.trim() || t.gefahrstoffe.trim() || t.geraet.trim())
  );
}

/** Inhalt, über den die Prüfsumme gebildet wird (Bilder nur über ihre Prüfsumme). */
function pruefInhalt(u: Ueberwachung): string {
  return JSON.stringify([
    'tz-atemschutz-1',
    u.id,
    u.datum,
    u.einsatzstelle,
    u.verantwortlich,
    u.lage,
    u.skizze?.bildH ?? null,
    u.trupps.map((t) => [
      t.id,
      t.art,
      t.funkruf,
      t.personen.map((p) => [p.name, p.ov, p.pa]),
      PUNKTE.map((p) => [t.m[p].druck, t.m[p].zeit]),
      t.bemerkung,
      t.ziel,
      t.rueckzug,
      t.auftrag,
      t.gefahrstoffe,
      t.geraet,
    ]),
    u.sig?.bildH ?? null,
    u.abgeschlossen,
  ]);
}

export const pruefsumme = (u: Ueberwachung): Promise<string> => sha256(pruefInhalt(u));

export interface Pruefergebnis {
  ok: boolean;
  grund?: string;
}

export async function pruefen(u: Ueberwachung): Promise<Pruefergebnis> {
  if (!u.h) return { ok: true };
  if ((await pruefsumme(u)) !== u.h) return { ok: false, grund: 'Inhalt verändert' };
  if (u.sig?.bild && (await sha256(u.sig.bild)) !== u.sig.bildH) return { ok: false, grund: 'Unterschrift verändert' };
  if (u.skizze?.bild && (await sha256(u.skizze.bild)) !== u.skizze.bildH) return { ok: false, grund: 'Skizze verändert' };
  return { ok: true };
}

/** Was vor dem Abschließen noch fehlt bzw. dagegen spricht */
export function abschlussHindernisse(u: Ueberwachung): string[] {
  const f: string[] = [];
  if (!u.einsatzstelle.trim()) f.push('Einsatzstelle fehlt');
  if (!u.verantwortlich.trim()) f.push('Verantwortlich fehlt');
  for (const t of u.trupps) if (truppStand(t) === 'einsatz') f.push(`${truppBezeichnung(u, t)} ist noch im Einsatz (kein Ende eingetragen)`);
  return f;
}

/** Schließt die Überwachung ab und schreibt sie fest. Unterschrift (freiwillig) als PNG-data-URL. */
export async function abschliessen(u: Ueberwachung, sigBild?: string, jetzt = new Date()): Promise<void> {
  if (abgeschlossen(u)) throw new Error('Die Überwachung ist bereits abgeschlossen.');
  const f = abschlussHindernisse(u);
  if (f.length) throw new Error(`Abschließen nicht möglich: ${f.join('; ')}.`);
  u.einsatzstelle = u.einsatzstelle.trim();
  u.verantwortlich = u.verantwortlich.trim();
  u.lage = u.lage.replace(/\s+$/, '');
  for (const t of u.trupps) {
    t.funkruf = t.funkruf.trim();
    for (const p of t.personen) {
      p.name = p.name.trim();
      p.ov = p.ov.trim();
      p.pa = p.pa.trim();
    }
    t.bemerkung = t.bemerkung.trim();
  }
  // nicht belegte Trupps fallen weg
  u.trupps = u.trupps.filter(truppBelegt);
  if (sigBild) u.sig = { bild: sigBild, bildH: await sha256(sigBild) };
  else delete u.sig;
  u.abgeschlossen = jetzt.toISOString();
  u.h = await pruefsumme(u);
}

export function bezeichnung(u: Ueberwachung): string {
  return u.einsatzstelle.split('\n')[0]?.trim() || 'Ohne Einsatzstelle';
}

export type Ergebnis = { art: 'neu' | 'ergaenzt' | 'gleich' | 'abweichend'; ueberwachung: Ueberwachung };

/**
 * Führt eine eingelesene Überwachung mit der gespeicherten Fassung zusammen.
 *  - nicht vorhanden → neu
 *  - hier laufend, eingelesen abgeschlossen → eingelesene übernehmen
 *  - beide laufend → die zuletzt geänderte gilt
 *  - hier abgeschlossen, eingelesen laufend → hier bleibt
 *  - beide abgeschlossen, gleich → fehlende Bilder ergänzen; verschieden → eingelesene als eigene Überwachung
 */
export function zusammenfuehren(hier: Ueberwachung | null, ein: Ueberwachung, neueId: () => string): Ergebnis {
  if (!hier) return { art: 'neu', ueberwachung: ein };
  if (hier.h && ein.h && hier.h !== ein.h) return { art: 'abweichend', ueberwachung: { ...ein, id: neueId() } };
  if (!hier.h && ein.h) return { art: 'ergaenzt', ueberwachung: ein };
  if (hier.h && !ein.h) return { art: 'gleich', ueberwachung: hier };
  if (!hier.h && !ein.h) {
    const neuer = (ein.geaendert ?? ein.erstellt) > (hier.geaendert ?? hier.erstellt);
    if (!neuer) return { art: 'gleich', ueberwachung: hier };
    const u = { ...ein };
    if (!u.skizze?.bild && hier.skizze?.bild && hier.skizze.bildH === u.skizze?.bildH) u.skizze = { ...hier.skizze };
    return { art: 'ergaenzt', ueberwachung: u };
  }
  const u = { ...hier };
  let geaendert = false;
  for (const k of ['sig', 'skizze'] as const) {
    const b = ein[k];
    if (!u[k]?.bild && b?.bild && b.bildH === u[k]?.bildH) {
      u[k] = { ...b };
      geaendert = true;
    }
  }
  return { art: geaendert ? 'ergaenzt' : 'gleich', ueberwachung: u };
}
