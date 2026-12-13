// Lokale Ablage im Browser (localStorage). Nichts verlässt das Gerät.

import { neuerTrupp } from './atemschutz';
import { normalisieren, type Ueberwachung } from './typen';

const SCHLUESSEL = 'tz-atemschutz-v1';

export function neueId(): string {
  return crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '').slice(0, 16) : Math.random().toString(36).slice(2, 18);
}

export function alle(): Ueberwachung[] {
  try {
    const roh: unknown = JSON.parse(localStorage.getItem(SCHLUESSEL) ?? '[]');
    if (!Array.isArray(roh)) return [];
    return roh.map(normalisieren).filter((e): e is Ueberwachung => !!e);
  } catch {
    return [];
  }
}

function schreibe(liste: Ueberwachung[]): void {
  try {
    localStorage.setItem(SCHLUESSEL, JSON.stringify(liste));
  } catch (e) {
    throw new Error('Speicher voll – bitte ältere Überwachungen sichern und löschen. (' + String(e) + ')');
  }
}

export function hole(id: string): Ueberwachung | null {
  return alle().find((e) => e.id === id) ?? null;
}

export function speichere(u: Ueberwachung): void {
  const liste = alle();
  u.geaendert = new Date().toISOString();
  const i = liste.findIndex((e) => e.id === u.id);
  if (i >= 0) liste[i] = u;
  else liste.push(u);
  schreibe(liste);
}

export function loesche(id: string): void {
  schreibe(alle().filter((e) => e.id !== id));
}

/** Heutiges Datum als JJJJ-MM-TT (Ortszeit) */
export function heute(d = new Date()): string {
  const z = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

/** Neuer Bogen wie die Vorlage: 1. Trupp, 2. Trupp, Sicherheitstrupp */
export function leer(): Ueberwachung {
  return {
    id: neueId(),
    datum: heute(),
    einsatzstelle: '',
    verantwortlich: '',
    lage: '',
    trupps: [neuerTrupp('trupp', neueId()), neuerTrupp('trupp', neueId()), neuerTrupp('sicherheit', neueId())],
    abgeschlossen: '',
    h: '',
    erstellt: new Date().toISOString(),
  };
}
