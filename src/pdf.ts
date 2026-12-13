// PDF nach dem „Formblatt Atemschutzüberwachung“ (Anlage 5 zur THW-DV 7), DIN A4 quer, mit pdf-lib – Vektortext, durchsuchbar.
// Je Seite drei Trupp-Blöcke wie in der Vorlage; rechts daneben die optionalen Zusatzangaben je Trupp
// (Auftrag, Gefahrstoffe, Geräteart). Lage und Skizze stehen auf einem Beiblatt.
// Die Überwachung wird zusätzlich als Datei „tz-atemschutz.json“ eingebettet (siehe pdfdaten.ts).
// Ein leerer Bogen ergibt einen leeren Vordruck zum Ausfüllen von Hand.

import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import { abgeschlossen, truppBelegt, truppName } from './atemschutz';
import { dateiInhalt } from './codec';
import { PDF_DATEN_ATEMSCHUTZ, datenEinbetten } from './pdfdaten';
import { PUNKTE, PUNKT_MINUTEN, PUNKT_TEXT, type Trupp, type Ueberwachung } from './typen';
import { datumTaktisch, taktisch, uhrzeit } from './zeit';

/** A4 quer in pt */
export const SEITE = { b: 841.89, h: 595.28 };
export const TRUPPS_JE_SEITE = 3;

const L = 24;
const R = 818;
/** Formular (links) und Spalte für Zusatzangaben (rechts) */
const FORM_R = 660;
const ZUSATZ_L = 668;
/** Trupp-Block: links Personen, rechts Überwachung */
const BAND_R = 42;
const PA_L = 207;
const LINKS_R = 262;
const RECHTS_L = 270;
const LABEL_R = 294;
const SPALTE = (FORM_R - LABEL_R) / 5;
const BLOCK_H = 152;
const BLOCK_ABSTAND = 8;
const BLOCK_OBEN = 92;

const SCHWARZ = rgb(0, 0, 0);
const DUNKELGRAU = rgb(0.3, 0.3, 0.3);
const KOPFGRAU = rgb(0.86, 0.86, 0.86);
const ENTWERTET = rgb(0.88, 0.88, 0.88);
const TRUPP_FARBE = rgb(0.11, 0.64, 0.84);
const SICHERHEIT_FARBE = rgb(0.98, 0.86, 0.1);
const SCHRIFT_BLAU = rgb(0, 0.12, 0.55);

interface Schriften {
  n: PDFFont;
  b: PDFFont;
  zeichen: Set<number>;
}

const ERSATZ: Record<string, string> = { '→': '->', '←': '<-', '⇒': '=>', '≥': '>=', '≤': '<=', '✓': 'v', '…': '...', '\t': '  ' };

/** Ersetzt Zeichen, die die PDF-Standardschrift nicht kennt (z. B. Emojis). */
function bereinigen(s: Schriften, text: string): string {
  let aus = '';
  for (const z of text.normalize('NFC')) {
    const cp = z.codePointAt(0) ?? 63;
    if (s.zeichen.has(cp)) aus += z;
    else aus += ERSATZ[z] ?? (cp < 32 ? '' : '?');
  }
  return aus;
}

export type Messen = (text: string, groesse: number) => number;

/** Bricht Text in Zeilen der Breite `breite` um; Zeilenumbrüche bleiben erhalten, überlange Wörter werden geteilt. */
export function umbrechen(text: string, breite: number, messen: Messen, groesse: number): string[] {
  const zeilen: string[] = [];
  for (const absatz of text.replace(/\r\n?/g, '\n').split('\n')) {
    let zeile = '';
    for (const wort of absatz.split(/ +/)) {
      const kandidat = zeile ? zeile + ' ' + wort : wort;
      if (messen(kandidat, groesse) <= breite) {
        zeile = kandidat;
        continue;
      }
      if (zeile) zeilen.push(zeile);
      zeile = '';
      let rest = wort;
      while (messen(rest, groesse) > breite) {
        let n = rest.length - 1;
        while (n > 1 && messen(rest.slice(0, n), groesse) > breite) n--;
        zeilen.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      zeile = rest;
    }
    zeilen.push(zeile);
  }
  while (zeilen.length && !zeilen.at(-1)?.trim()) zeilen.pop();
  return zeilen;
}

/** Trupps auf Seiten verteilen (je 3) */
export function seitenAufteilen<T>(trupps: T[]): T[][] {
  const seiten: T[][] = [];
  for (let i = 0; i < trupps.length; i += TRUPPS_JE_SEITE) seiten.push(trupps.slice(i, i + TRUPPS_JE_SEITE));
  return seiten.length ? seiten : [[]];
}

class Zeichner {
  constructor(
    readonly page: PDFPage,
    readonly s: Schriften
  ) {}

  /** Text an (x, Grundlinie y) – y von oben gemessen */
  text(t: string, x: number, y: number, groesse: number, fett = false, farbe: RGB = SCHWARZ): void {
    const b = bereinigen(this.s, t);
    if (!b) return;
    this.page.drawText(b, { x, y: SEITE.h - y, size: groesse, font: fett ? this.s.b : this.s.n, color: farbe });
  }

  breite(t: string, groesse: number, fett = false): number {
    return (fett ? this.s.b : this.s.n).widthOfTextAtSize(bereinigen(this.s, t), groesse);
  }

  textMitte(t: string, xl: number, xr: number, y: number, groesse: number, fett = false, farbe: RGB = SCHWARZ): void {
    this.text(t, (xl + xr - this.breite(t, groesse, fett)) / 2, y, groesse, fett, farbe);
  }

  textRechts(t: string, xr: number, y: number, groesse: number, fett = false, farbe: RGB = SCHWARZ): void {
    this.text(t, xr - this.breite(t, groesse, fett), y, groesse, fett, farbe);
  }

  /** Text, der notfalls verkleinert wird, damit er in die Breite passt */
  textPassend(t: string, x: number, y: number, maxBreite: number, groesse: number, fett = false, farbe: RGB = SCHWARZ): void {
    let g = groesse;
    while (g > 5 && this.breite(t, g, fett) > maxBreite) g -= 0.25;
    this.text(t, x, y, g, fett, farbe);
  }

  /** Senkrechter Text (von unten nach oben), mittig im Rechteck */
  textSenkrecht(t: string, xl: number, xr: number, yo: number, yu: number, groesse: number, fett = false, farbe: RGB = SCHWARZ): void {
    const b = bereinigen(this.s, t);
    const w = this.breite(b, groesse, fett);
    this.page.drawText(b, {
      x: (xl + xr) / 2 + groesse * 0.36,
      y: SEITE.h - (yo + yu) / 2 - w / 2,
      size: groesse,
      font: fett ? this.s.b : this.s.n,
      color: farbe,
      rotate: degrees(90),
    });
  }

  rechteck(x1: number, y1: number, x2: number, y2: number, fuellung?: RGB, rahmen = 0.75): void {
    this.page.drawRectangle({
      x: x1,
      y: SEITE.h - y2,
      width: x2 - x1,
      height: y2 - y1,
      ...(fuellung ? { color: fuellung } : {}),
      ...(rahmen ? { borderColor: SCHWARZ, borderWidth: rahmen } : {}),
    });
  }

  linie(x1: number, y1: number, x2: number, y2: number, staerke = 0.75, farbe: RGB = SCHWARZ): void {
    this.page.drawLine({ start: { x: x1, y: SEITE.h - y1 }, end: { x: x2, y: SEITE.h - y2 }, thickness: staerke, color: farbe });
  }

  /** Mehrzeiliger Text im Rechteck; verkleinert bis `min`, kürzt notfalls mit „…“ */
  absatz(t: string, x1: number, y1: number, x2: number, y2: number, groesse: number, min = 5.5): void {
    if (!t.trim()) return;
    const messen: Messen = (a, g) => this.breite(a, g);
    let g = groesse;
    let zeilen = umbrechen(t, x2 - x1, messen, g);
    const passt = (gr: number, n: number): boolean => n * gr * 1.18 <= y2 - y1;
    while (!passt(g, zeilen.length) && g > min) {
      g -= 0.25;
      zeilen = umbrechen(t, x2 - x1, messen, g);
    }
    const max = Math.max(1, Math.floor((y2 - y1) / (g * 1.18)));
    if (zeilen.length > max) zeilen = [...zeilen.slice(0, max - 1), (zeilen[max - 1] ?? '') + ' …'];
    zeilen.forEach((z, i) => this.text(z, x1, y1 + g + i * g * 1.18, g));
  }

  bild(img: PDFImage, x1: number, y1: number, x2: number, y2: number, links = false): void {
    const f = Math.min((x2 - x1) / img.width, (y2 - y1) / img.height);
    const b = img.width * f;
    const h = img.height * f;
    const x = links ? x1 : x1 + (x2 - x1 - b) / 2;
    this.page.drawImage(img, { x, y: SEITE.h - (y1 + (y2 - y1 + h) / 2), width: b, height: h });
  }
}

/** Datum des Bogens (JJJJ-MM-TT) als TTMMMJJ */
export function datumText(datum: string): string {
  return datum ? datumTaktisch(new Date(datum + 'T12:00')) : '';
}

function kopf(z: Zeichner, u: Ueberwachung, sig: PDFImage | null): void {
  z.text('Anlage 5 zur THW-DV 7: Formblatt Atemschutzüberwachung', L, 28, 9, false, DUNKELGRAU);
  z.text('ATEMSCHUTZÜBERWACHUNG', L, 50, 13);
  z.rechteck(L, 56, 200, 82);
  z.text('Datum:', L + 4, 73, 8);
  const d = datumText(u.datum);
  if (d) z.text(d, L + 40, 74, 12, true, SCHRIFT_BLAU);

  z.rechteck(RECHTS_L, 26, 600, 54);
  z.rechteck(RECHTS_L, 54, 600, 82);
  z.text('Einsatzstelle:', RECHTS_L + 4, 44, 8);
  z.text('Verantwortlich:', RECHTS_L + 4, 72, 8);
  if (u.einsatzstelle) z.textPassend(u.einsatzstelle.replace(/\s*\n\s*/g, ', '), RECHTS_L + 68, 45, 600 - RECHTS_L - 72, 11, true, SCHRIFT_BLAU);
  if (u.verantwortlich) z.textPassend(u.verantwortlich, RECHTS_L + 68, 73, sig ? 150 : 600 - RECHTS_L - 72, 11, true, SCHRIFT_BLAU);
  if (sig) z.bild(sig, 495, 56, 597, 80);

  // Schriftzug wie in der Vorlage, ohne Bildzeichen
  z.textRechts('Technisches', R, 44, 15, true, DUNKELGRAU);
  z.textRechts('Hilfswerk', R, 62, 15, true, DUNKELGRAU);
  z.text('Zusatzangaben (optional)', ZUSATZ_L, BLOCK_OBEN - 4, 7, true, DUNKELGRAU);
}

const druckText = (d: string): string => (d ? `${d} bar` : '');

function truppBlock(z: Zeichner, u: Ueberwachung, t: Trupp | null, y0: number): void {
  const art = t?.art ?? 'trupp';
  // --- links: Band, Funkrufname, Personen ---
  z.rechteck(L, y0, BAND_R, y0 + BLOCK_H, art === 'sicherheit' ? SICHERHEIT_FARBE : TRUPP_FARBE);
  z.textSenkrecht(t ? truppName(u, t) : 'Trupp', L, BAND_R, y0, y0 + BLOCK_H, 10, true);
  z.rechteck(BAND_R, y0, LINKS_R, y0 + 28);
  z.text('Funkrufname', BAND_R + 4, y0 + 10, 7.5);
  if (t?.funkruf) z.textPassend(t.funkruf, BAND_R + 8, y0 + 24, LINKS_R - BAND_R - 12, 11, true, SCHRIFT_BLAU);
  for (let k = 0; k < 4; k++) {
    const y = y0 + 28 + k * 31;
    z.rechteck(BAND_R, y, PA_L, y + 31);
    z.rechteck(PA_L, y, LINKS_R, y + 31);
    z.text(k === 0 ? 'Truppführerin / Truppführer (Name, OV)' : 'Helferin / Helfer (Name, OV)', BAND_R + 4, y + 9, 6.5);
    z.text('PA-Nr.', PA_L + 4, y + 9, 6.5);
    const p = t?.personen[k];
    if (p?.name || p?.ov) z.textPassend(p.ov ? `${p.name} (${p.ov})` : p.name, BAND_R + 8, y + 24, PA_L - BAND_R - 12, 10, true, SCHRIFT_BLAU);
    if (p?.pa) z.textPassend(p.pa, PA_L + 4, y + 24, LINKS_R - PA_L - 8, 10, true, SCHRIFT_BLAU);
  }

  // --- rechts: Überwachung ---
  const kopfU = y0 + 24;
  const druckU = kopfU + 34;
  const zeitU = druckU + 34;
  const infoU = y0 + BLOCK_H;
  z.rechteck(RECHTS_L, y0, FORM_R, kopfU, KOPFGRAU);
  z.linie(RECHTS_L, y0, LABEL_R, kopfU, 0.75);
  z.rechteck(RECHTS_L, kopfU, LABEL_R, zeitU, KOPFGRAU);
  z.textSenkrecht('Überw.', RECHTS_L, LABEL_R, kopfU, zeitU, 8.5);
  z.rechteck(RECHTS_L, zeitU, LABEL_R, infoU, KOPFGRAU);
  z.textSenkrecht('Info', RECHTS_L, LABEL_R, zeitU, infoU, 8.5);
  PUNKTE.forEach((p, i) => {
    const x1 = LABEL_R + i * SPALTE;
    const x2 = x1 + SPALTE;
    z.linie(x1, y0, x1, kopfU, 0.75);
    z.textMitte(`${PUNKT_MINUTEN[p]} Minuten`, x1, x2, y0 + 16, 9.5, true);
    z.rechteck(x1, kopfU, x2, druckU);
    z.rechteck(x1, druckU, x2, zeitU);
    z.text(`${PUNKT_TEXT[p]} (Druck)`, x1 + 3, kopfU + 8, 6);
    z.text(`${PUNKT_TEXT[p]} (Uhrzeit)`, x1 + 3, druckU + 8, 6);
    const m = t?.m[p];
    if (m?.druck) z.textMitte(druckText(m.druck), x1, x2, kopfU + 27, 12, true, SCHRIFT_BLAU);
    if (m?.zeit) z.textMitte(uhrzeit(m.zeit), x1, x2, druckU + 27, 12, true, SCHRIFT_BLAU);
  });
  const zielL = LABEL_R + 4 * SPALTE;
  const mitte = zeitU + (infoU - zeitU) / 2;
  z.rechteck(LABEL_R, zeitU, zielL, infoU);
  z.rechteck(zielL, zeitU, FORM_R, mitte);
  z.rechteck(zielL, mitte, FORM_R, infoU);
  z.text('Bemerkung:', LABEL_R + 3, zeitU + 8, 6);
  z.text('Einsatzziel (Uhrzeit)', zielL + 3, zeitU + 8, 6);
  z.text('Rückzug (Uhrzeit)', zielL + 3, mitte + 8, 6);
  if (t?.bemerkung) z.absatz(t.bemerkung, LABEL_R + 8, zeitU + 10, zielL - 6, infoU - 3, 9.5, 6);
  if (t?.ziel) z.textMitte(uhrzeit(t.ziel), zielL, FORM_R, zeitU + 25, 11, true, SCHRIFT_BLAU);
  if (t?.rueckzug) z.textMitte(uhrzeit(t.rueckzug), zielL, FORM_R, mitte + 25, 11, true, SCHRIFT_BLAU);

  // --- Zusatzangaben ---
  const abschnitte: [string, string, number][] = [
    ['Auftrag', t?.auftrag ?? '', 62],
    ['Gefahrstoffe', t?.gefahrstoffe ?? '', 45],
    ['Geräteart', t?.geraet ?? '', 45],
  ];
  let y = y0;
  for (const [name, text, h] of abschnitte) {
    z.rechteck(ZUSATZ_L, y, R, y + h, undefined, 0.6);
    z.text(name + ':', ZUSATZ_L + 3, y + 8, 6.5, true);
    z.absatz(text, ZUSATZ_L + 4, y + 10, R - 4, y + h - 2, 8, 5.5);
    y += h;
  }
}

/** Nach dem Abschluss: freie Trupp-Plätze entwerten (kein beschreibbarer Leerraum) */
function blockEntwerten(z: Zeichner, y0: number): void {
  z.rechteck(L, y0, R, y0 + BLOCK_H, ENTWERTET, 0.6);
  z.linie(L + 6, y0 + 6, R - 6, y0 + 6, 1);
  z.linie(R - 6, y0 + 6, L + 6, y0 + BLOCK_H - 6, 1);
  z.linie(L + 6, y0 + BLOCK_H - 6, R - 6, y0 + BLOCK_H - 6, 1);
  z.textMitte('– nicht belegt –', L, R, y0 + BLOCK_H / 2 - 8, 9, false, DUNKELGRAU);
}

function fusszeile(z: Zeichner, u: Ueberwachung, seite: number, seiten: number): void {
  const t: string[] = [];
  if (abgeschlossen(u)) t.push(`Abgeschlossen ${taktisch(u.abgeschlossen)}`, `Prüfsumme ${u.h.slice(0, 16)}`);
  else if (u.trupps.some(truppBelegt) || u.einsatzstelle.trim()) t.push(`LAUFEND – nicht abgeschlossen (Stand ${taktisch(u.geaendert ?? u.erstellt)})`);
  if (t.length) z.text(t.join(' · '), L, SEITE.h - 9, 6.5, false, DUNKELGRAU);
  if (seiten > 1) z.textRechts(`Seite ${seite} von ${seiten}`, R, SEITE.h - 9, 7, true);
}

async function bildEinbetten(doc: PDFDocument, daten?: string): Promise<PDFImage | null> {
  if (!daten) return null;
  try {
    return daten.startsWith('data:image/png') ? await doc.embedPng(daten) : await doc.embedJpg(daten);
  } catch {
    return null;
  }
}

function beiblatt(z: Zeichner, u: Ueberwachung, skizze: PDFImage | null): void {
  z.text('Anlage zur Atemschutzüberwachung', L, 28, 9, false, DUNKELGRAU);
  z.text('LAGE UND SKIZZE', L, 50, 13);
  const zeile = [datumText(u.datum), u.einsatzstelle.replace(/\s*\n\s*/g, ', ')].filter(Boolean).join(' · ');
  if (zeile) z.textPassend(zeile, RECHTS_L, 50, R - RECHTS_L - 150, 11, true, SCHRIFT_BLAU);
  z.textRechts('Technisches', R, 44, 15, true, DUNKELGRAU);
  z.textRechts('Hilfswerk', R, 62, 15, true, DUNKELGRAU);
  const oben = 74;
  const unten = SEITE.h - 22;
  const hatLage = !!u.lage.trim();
  const hatSkizze = !!(skizze || u.skizze);
  const lageR = hatSkizze ? 300 : R;
  if (hatLage || !hatSkizze) {
    z.rechteck(L, oben, lageR, unten);
    z.text('Lage:', L + 4, oben + 12, 8, true);
    z.absatz(u.lage, L + 8, oben + 18, lageR - 8, unten - 6, 10, 6);
  }
  if (hatSkizze) {
    const sl = hatLage ? lageR + 8 : L;
    z.rechteck(sl, oben, R, unten);
    z.text('Skizze:', sl + 4, oben + 12, 8, true);
    if (skizze) z.bild(skizze, sl + 8, oben + 18, R - 8, unten - 8);
    else z.textMitte('Die Skizze liegt auf diesem Gerät nicht vor (per Link/QR-Code eingelesen).', sl, R, (oben + unten) / 2, 9, false, DUNKELGRAU);
  }
}

export interface PdfErgebnis {
  bytes: Uint8Array;
  seiten: number;
}

async function schriftenEinbetten(doc: PDFDocument): Promise<Schriften> {
  const [n, b] = await Promise.all([doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold)]);
  return { n, b, zeichen: new Set(n.getCharacterSet()) };
}

export async function pdfErzeugen(u: Ueberwachung): Promise<PdfErgebnis> {
  const doc = await PDFDocument.create();
  const s = await schriftenEinbetten(doc);
  const fest = abgeschlossen(u);
  // abgeschlossen: nur belegte Trupps; laufend: alle angelegten (leere Blöcke zum Ausfüllen von Hand)
  const trupps = fest ? u.trupps.filter(truppBelegt) : u.trupps;
  const formSeiten = seitenAufteilen<Trupp | null>(trupps);
  const sig = await bildEinbetten(doc, u.sig?.bild);
  const skizze = await bildEinbetten(doc, u.skizze?.bild);
  const mitBeiblatt = !!(u.lage.trim() || u.skizze);
  const seiten = formSeiten.length + (mitBeiblatt ? 1 : 0);

  for (const [i, gruppe] of formSeiten.entries()) {
    const z = new Zeichner(doc.addPage([SEITE.b, SEITE.h]), s);
    kopf(z, u, sig);
    for (let k = 0; k < TRUPPS_JE_SEITE; k++) {
      const y0 = BLOCK_OBEN + k * (BLOCK_H + BLOCK_ABSTAND);
      const t = gruppe[k];
      if (t) truppBlock(z, u, t, y0);
      else if (fest) blockEntwerten(z, y0);
      else truppBlock(z, u, null, y0);
    }
    if (mitBeiblatt) z.textRechts('Lage/Skizze: siehe Beiblatt', 600, 20, 7, true, DUNKELGRAU);
    fusszeile(z, u, i + 1, seiten);
  }
  if (mitBeiblatt) {
    const z = new Zeichner(doc.addPage([SEITE.b, SEITE.h]), s);
    beiblatt(z, u, skizze);
    fusszeile(z, u, seiten, seiten);
  }

  // feste Zeitangaben → gleiche Überwachung ergibt dieselbe Datei
  const zeit = new Date(u.abgeschlossen || u.geaendert || u.erstellt);
  doc.setTitle(`Atemschutzüberwachung ${u.einsatzstelle.split('\n')[0] ?? ''}`.trim());
  doc.setSubject('Formblatt Atemschutzüberwachung (Anlage 5 zur THW-DV 7)');
  doc.setCreator('TZ-App Atemschutzüberwachung');
  doc.setProducer('TZ-App Atemschutzüberwachung (pdf-lib)');
  doc.setCreationDate(zeit);
  doc.setModificationDate(zeit);
  await datenEinbetten(doc, dateiInhalt([u], zeit), zeit, PDF_DATEN_ATEMSCHUTZ);
  return { bytes: await doc.save(), seiten };
}

/** Dateiname, z. B. „Atemschutzueberwachung_13DEZ26_Reeperbahn-142-Hamburg.pdf“ */
export function dateiName(u: Ueberwachung, endung: string): string {
  const ort = (u.einsatzstelle.split('\n')[0] ?? '').trim().slice(0, 40);
  const teile = ['Atemschutzueberwachung', datumText(u.datum) || datumTaktisch(u.erstellt), ort].filter(Boolean);
  return teile.join('_').replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/-+$/, '') + endung;
}
