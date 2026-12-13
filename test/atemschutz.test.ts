import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  abschliessen,
  abschlussHindernisse,
  faelligePunkte,
  laufzeit,
  messen,
  neuerTrupp,
  offenePunkte,
  pruefen,
  truppName,
  truppStand,
  zeitAusUhrzeit,
  zielOderRueckzug,
  zusammenfuehren,
} from '../src/atemschutz';
import { TeileSammler, dateiInhalt, dateiLesen, lesen, linkFuer, qrInhalte } from '../src/codec';
import { dateiName, pdfErzeugen, seitenAufteilen } from '../src/pdf';
import { PDF_DATEN_ATEMSCHUTZ, datenAuslesen } from '../src/pdfdaten';
import type { Ueberwachung } from '../src/typen';

let n = 0;
const id = (): string => `id${n++}`;

/** Mustereintragung der Vorlage */
function muster(): Ueberwachung {
  const t1 = neuerTrupp('trupp', 't1');
  t1.funkruf = 'Atemschutztrupp 1';
  t1.personen[0] = { name: 'Maja Mustermann', ov: 'MS', pa: '' };
  t1.personen[1] = { name: 'Max Musterfrau', ov: 'MS', pa: '' };
  const tag = (hhmm: string): string => new Date(`2019-10-12T${hhmm}:00`).toISOString();
  t1.m = {
    start: { druck: '300', zeit: tag('14:15') },
    anschluss: { druck: '300', zeit: tag('14:15') },
    drittel1: { druck: '200', zeit: tag('14:25') },
    drittel2: { druck: '150', zeit: tag('14:35') },
    ende: { druck: '80', zeit: tag('14:42') },
  };
  t1.bemerkung = 'Einsatzziel 230 bar, Rückzug 140 bar\nLeine 1, rechte Hand, Haustür';
  t1.ziel = tag('14:21');
  t1.rueckzug = tag('14:37');
  t1.auftrag = 'Menschenrettung 1. OG, Wohnung links';
  t1.geraet = 'PA, 6,8 l / 300 bar';
  const t2 = neuerTrupp('trupp', 't2');
  const st = neuerTrupp('sicherheit', 'st');
  st.funkruf = 'Sicherheitstrupp 1';
  st.personen[0] = { name: 'Florian Meyer', ov: '', pa: '' };
  st.personen[1] = { name: 'Franziska Müller', ov: '', pa: '' };
  return {
    id: 'u1',
    datum: '2019-10-12',
    einsatzstelle: 'Reeperbahn 142, Hamburg',
    verantwortlich: 'GrFü B',
    lage: 'Brand im 1. OG, Treppenraum verraucht.',
    trupps: [t1, t2, st],
    abgeschlossen: '',
    h: '',
    erstellt: '2019-10-12T12:00:00.000Z',
  };
}

describe('Trupps', () => {
  it('benennt Trupps wie in der Vorlage', () => {
    const u = muster();
    expect(u.trupps.map((t) => truppName(u, t))).toEqual(['1. Trupp', '2. Trupp', 'Sicherheitstrupp']);
    u.trupps.push(neuerTrupp('sicherheit', 'st2'));
    expect(truppName(u, u.trupps[3]!)).toBe('2. Sicherheitstrupp');
  });

  it('erfasst Messpunkte und berechnet Fälligkeiten (10/20/30 Minuten nach Anschließen)', () => {
    const t = neuerTrupp('trupp', 'x');
    expect(() => messen(t, 'drittel1', '200')).toThrow(/Anschließen/);
    expect(() => messen(t, 'start', '')).toThrow(/Druck/);
    expect(() => messen(t, 'start', '500')).toThrow(/0 und 400/);
    const a = new Date('2026-12-13T14:00:00');
    messen(t, 'start', '300', a);
    messen(t, 'anschluss', '295', a);
    expect(truppStand(t)).toBe('einsatz');
    const nach = (min: number): Date => new Date(a.getTime() + min * 60_000);
    expect(offenePunkte(t, nach(5)).map((f) => f.punkt)).toEqual(['drittel1', 'drittel2', 'ende']);
    expect(faelligePunkte(t, nach(5))).toEqual([]);
    expect(faelligePunkte(t, nach(10)).map((f) => f.punkt)).toEqual(['drittel1']);
    messen(t, 'drittel1', '210', nach(11));
    expect(faelligePunkte(t, nach(25)).map((f) => f.punkt)).toEqual(['drittel2']);
    expect(laufzeit(t, nach(25))).toBe(25 * 60_000);
    messen(t, 'ende', '90', nach(28));
    expect(truppStand(t)).toBe('zurueck');
    expect(offenePunkte(t, nach(40))).toEqual([]);
    expect(laufzeit(t, nach(40))).toBe(28 * 60_000);
  });

  it('vermerkt den Druck bei Einsatzziel und Rückzug in der Bemerkung', () => {
    const t = neuerTrupp('trupp', 'x');
    zielOderRueckzug(t, 'ziel', '230');
    zielOderRueckzug(t, 'rueckzug', '140');
    expect(t.bemerkung).toBe('Einsatzziel 230 bar, Rückzug 140 bar');
    expect(t.ziel && t.rueckzug).toBeTruthy();
  });

  it('rechnet Uhrzeiten über Mitternacht richtig', () => {
    const bezug = new Date('2026-12-13T23:50:00');
    expect(new Date(zeitAusUhrzeit('00:10', bezug)).getDate()).toBe(14);
    expect(new Date(zeitAusUhrzeit('23:40', bezug)).getDate()).toBe(13);
    expect(zeitAusUhrzeit('25:00', bezug)).toBe('');
  });
});

describe('Abschluss und Prüfsumme', () => {
  it('verhindert den Abschluss, solange ein Trupp im Einsatz ist', async () => {
    const u = muster();
    u.trupps[0]!.m.ende = { druck: '', zeit: '' };
    expect(abschlussHindernisse(u)).toEqual(['1. Trupp (Atemschutztrupp 1) ist noch im Einsatz (kein Ende eingetragen)']);
    await expect(abschliessen(u)).rejects.toThrow(/noch im Einsatz/);
  });

  it('schreibt fest, entfernt leere Trupps und erkennt Veränderungen', async () => {
    const u = muster();
    await abschliessen(u, undefined, new Date('2019-10-12T14:50:00'));
    expect(u.h).toMatch(/^[0-9a-f]{64}$/);
    expect(u.trupps.map((t) => t.id)).toEqual(['t1', 'st']);
    expect((await pruefen(u)).ok).toBe(true);
    u.trupps[0]!.m.ende.druck = '120';
    expect(await pruefen(u)).toEqual({ ok: false, grund: 'Inhalt verändert' });
  });
});

describe('Weitergabe', () => {
  it('Link und QR-Code ergeben dieselbe Überwachung', async () => {
    const u = muster();
    await abschliessen(u);
    const l = lesen(linkFuer(u));
    expect(l.art).toBe('ueberwachung');
    if (l.art === 'ueberwachung') {
      expect(l.ueberwachung.trupps).toEqual(u.trupps);
      expect(await pruefen(l.ueberwachung)).toEqual({ ok: true });
    }
    const codes = qrInhalte(u);
    expect(codes[0]).toMatch(/^https:\/\/atemschutzueberwachung\.tz-lehrte\.de\/#[aq]=/);
  });

  it('setzt mehrteilige QR-Codes wieder zusammen', () => {
    const u = muster();
    for (let i = 0; i < 9; i++) {
      const t = neuerTrupp('trupp', `z${i}`);
      t.bemerkung = Array.from({ length: 12 }, () => Math.random().toString(36).slice(2)).join(' ');
      u.trupps.push(t);
    }
    const codes = qrInhalte(u);
    expect(codes.length).toBeGreaterThan(1);
    const s = new TeileSammler();
    let erg: Ueberwachung | undefined;
    for (const c of codes.reverse()) {
      const g = lesen(c);
      if (g.art === 'teil') erg = s.hinzu(g.teil).ueberwachung ?? erg;
    }
    expect(erg?.trupps.length).toBe(u.trupps.length);
  });

  it('führt laufende und abgeschlossene Fassungen zusammen', async () => {
    const hier = muster();
    hier.geaendert = '2019-10-12T14:30:00.000Z';
    const ein = structuredClone(hier);
    ein.geaendert = '2019-10-12T14:40:00.000Z';
    ein.trupps[0]!.bemerkung = 'neu';
    expect(zusammenfuehren(hier, ein, id).art).toBe('ergaenzt');
    expect(zusammenfuehren(ein, hier, id).art).toBe('gleich');
    await abschliessen(ein);
    expect(zusammenfuehren(hier, ein, id).ueberwachung.h).toBe(ein.h);
    expect(zusammenfuehren(ein, hier, id).art).toBe('gleich');
    const anders = structuredClone(ein);
    anders.verantwortlich = 'ZFü';
    anders.h = 'x';
    expect(zusammenfuehren(ein, anders, id).art).toBe('abweichend');
  });

  it('Datei hin und zurück', () => {
    const u = { ...muster(), eingelesen: true };
    const [r] = dateiLesen(dateiInhalt([u]));
    expect(r?.eingelesen).toBeUndefined();
    expect(r?.trupps).toEqual(u.trupps);
    expect(() => dateiLesen('{"format":"tz-meldung"}')).toThrow();
  });
});

describe('PDF', () => {
  it('verteilt Trupps zu je 3 auf Seiten', () => {
    expect(seitenAufteilen([1, 2, 3, 4]).map((s) => s.length)).toEqual([3, 1]);
    expect(seitenAufteilen([])).toEqual([[]]);
  });

  it('erzeugt die PDF mit eingebetteten Daten', async () => {
    const u = muster();
    await abschliessen(u, undefined, new Date('2019-10-12T14:50:00'));
    const r = await pdfErzeugen(u);
    expect(r.seiten).toBe(2); // Formblatt + Beiblatt (Lage)
    const json = await datenAuslesen(r.bytes, PDF_DATEN_ATEMSCHUTZ);
    expect(dateiLesen(json ?? '')[0]?.h).toBe(u.h);
    expect(await datenAuslesen(r.bytes)).toBeNull(); // keine Meldungsdaten
    expect(dateiName(u, '.pdf')).toBe('Atemschutzueberwachung_12OKT19_Reeperbahn-142-Hamburg.pdf');
    if (process.env.PDF_AUSGABE) {
      writeFileSync(process.env.PDF_AUSGABE + '/muster.pdf', r.bytes);
      const laufend = muster();
      laufend.lage = '';
      writeFileSync(process.env.PDF_AUSGABE + '/laufend.pdf', (await pdfErzeugen(laufend)).bytes);
    }
  });
});
