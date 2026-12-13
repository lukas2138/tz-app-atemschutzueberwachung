// Weitergabe einer Atemschutzüberwachung über Link, QR-Code und Datei.
//   #a=…           komplette Überwachung (Unterschrift im Link, nicht im QR-Code; Skizze nur in PDF und Datei)
//   #q=ID.i.n.…    Teil i von n – falls die Überwachung nicht in einen QR-Code passt
// Der Teil hinter „#“ wird vom Browser nicht an den Server geschickt – die Daten bleiben beim Nutzer.

import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { normalisieren, type Ueberwachung } from './typen';

const VERSION = 1;

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function vonB64url(str: string): Uint8Array {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}

/** Entfernt leere Texte und leere Objekte (Arrays behalten ihre Länge – die Reihenfolge zählt). */
function ausduennen(o: unknown): unknown {
  if (Array.isArray(o)) return o.map((x) => ausduennen(x) ?? {});
  if (o && typeof o === 'object') {
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) {
      const w = ausduennen(v);
      if (w === undefined || w === '' || (w && typeof w === 'object' && !Array.isArray(w) && !Object.keys(w).length)) continue;
      r[k] = w;
    }
    return r;
  }
  return o;
}

/** Kurzform für Link und QR-Code: ohne lokale Vermerke, Bilder je nach Weg nur als Prüfsumme. */
function kompakt(u: Ueberwachung, mitUnterschrift: boolean): unknown {
  const { eingelesen: _e, skizze, sig, ...rest } = u;
  const o: Record<string, unknown> = { v: VERSION, ...rest };
  if (skizze) o.skizze = { bildH: skizze.bildH };
  if (sig) o.sig = mitUnterschrift && sig.bild ? { bildH: sig.bildH, bild: sig.bild } : { bildH: sig.bildH };
  return ausduennen(o);
}

function langform(o: unknown): Ueberwachung {
  if (!o || typeof o !== 'object' || (o as { v?: unknown }).v !== VERSION) throw new Error('Unbekanntes Datenformat');
  const u = normalisieren(o);
  if (!u) throw new Error('Ungültige Daten');
  return u;
}

function packen(o: unknown): string {
  return b64url(deflateSync(strToU8(JSON.stringify(o)), { level: 9 }));
}

function entpacken(str: string): unknown {
  return JSON.parse(strFromU8(inflateSync(vonB64url(str)))) as unknown;
}

/**
 * Feste Adresse der App in Link und QR-Code – unabhängig davon, unter welcher Adresse die App gerade läuft.
 * Eingelesen werden Codes mit jeder Adresse, maßgeblich ist nur der Teil hinter „#“.
 */
export const APP_ADRESSE = 'https://atemschutzueberwachung.tz-lehrte.de/';
export const basis = (): string => APP_ADRESSE;

/** Link mit der kompletten Überwachung inkl. Unterschrift (ohne Skizze). */
export function linkFuer(u: Ueberwachung): string {
  return basis() + '#a=' + packen(kompakt(u, true));
}

/** Höchstlänge eines Links pro QR-Code – darüber wird der Code zu dicht, um ihn vom Bildschirm sicher zu lesen. */
export const QR_MAX_LAENGE = 1300;

/** QR-Code-Inhalte (ohne Bilder). Passt alles in einen Code, ist es ein #a=-Link, sonst mehrere #q=-Teile. */
export function qrInhalte(u: Ueberwachung): string[] {
  const daten = packen(kompakt(u, false));
  const einzeln = basis() + '#a=' + daten;
  if (einzeln.length <= QR_MAX_LAENGE) return [einzeln];
  const kennung = Math.random().toString(36).slice(2, 8);
  const kopf = basis().length + 4 + kennung.length + 10;
  const stueck = Math.max(200, QR_MAX_LAENGE - kopf);
  const n = Math.ceil(daten.length / stueck);
  return Array.from({ length: n }, (_, i) => `${basis()}#q=${kennung}.${i + 1}.${n}.${daten.slice(i * stueck, (i + 1) * stueck)}`);
}

export interface Teil {
  kennung: string;
  i: number;
  n: number;
  daten: string;
}

export type Gelesen = { art: 'ueberwachung'; ueberwachung: Ueberwachung } | { art: 'teil'; teil: Teil };

/** Liest einen Link bzw. QR-Code-Inhalt. */
export function lesen(text: string): Gelesen {
  const t = text.trim();
  const a = t.match(/#a=([A-Za-z0-9_-]+)/);
  if (a?.[1]) return { art: 'ueberwachung', ueberwachung: langform(entpacken(a[1])) };
  const q = t.match(/#q=([a-z0-9]+)\.(\d+)\.(\d+)\.([A-Za-z0-9_-]+)/);
  if (q?.[1] && q[4]) return { art: 'teil', teil: { kennung: q[1], i: Number(q[2]), n: Number(q[3]), daten: q[4] } };
  throw new Error('Kein Code der Atemschutzüberwachung');
}

/** Sammelt die Teile mehrteiliger QR-Codes; liefert die Überwachung, sobald alle Teile da sind. */
export class TeileSammler {
  private readonly teile = new Map<string, Map<number, Teil>>();

  hinzu(t: Teil): { ueberwachung?: Ueberwachung; vorhanden: number; n: number } {
    const m = this.teile.get(t.kennung) ?? new Map<number, Teil>();
    this.teile.set(t.kennung, m);
    m.set(t.i, t);
    if (m.size < t.n) return { vorhanden: m.size, n: t.n };
    const daten = Array.from({ length: t.n }, (_, i) => m.get(i + 1)?.daten ?? '').join('');
    this.teile.delete(t.kennung);
    return { ueberwachung: langform(entpacken(daten)), vorhanden: t.n, n: t.n };
  }
}

// ---------- Datei (JSON) – Sicherung und in der PDF eingebettete Daten ----------

export const DATEI_FORMAT = 'tz-atemschutz';

export interface Datei {
  format: typeof DATEI_FORMAT;
  version: 1;
  exportiert: string;
  ueberwachungen: Ueberwachung[];
}

export function dateiInhalt(liste: Ueberwachung[], zeitpunkt = new Date()): string {
  const datei: Datei = {
    format: DATEI_FORMAT,
    version: 1,
    exportiert: zeitpunkt.toISOString(),
    // „eingelesen“ ist nur ein lokaler Vermerk
    ueberwachungen: liste.map(({ eingelesen: _e, ...u }) => u),
  };
  return JSON.stringify(datei);
}

export function dateiLesen(text: string): Ueberwachung[] {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    throw new Error('Keine Datei der Atemschutzüberwachung.');
  }
  if (!o || typeof o !== 'object' || (o as { format?: unknown }).format !== DATEI_FORMAT) throw new Error('Keine Datei der Atemschutzüberwachung.');
  const r = o as Partial<Datei>;
  const liste = (Array.isArray(r.ueberwachungen) ? r.ueberwachungen : []).map(normalisieren).filter((e): e is Ueberwachung => !!e);
  if (!liste.length) throw new Error('Die Datei enthält keine Atemschutzüberwachung.');
  return liste;
}
