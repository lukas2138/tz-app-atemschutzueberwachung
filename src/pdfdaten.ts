// Daten in einer PDF: Die PDFs der TZ-Apps „Meldung“ und „Atemschutzüberwachung“ tragen ihre Daten zusätzlich als
// eingebettete Datei („tz-meldung.json“ bzw. „tz-atemschutz.json“). So ist die PDF zugleich Ausdruck und Datenträger:
// Sie lässt sich in der jeweiligen App wieder einlesen und in der App „Einsatztagebuch“ als Eintrag übernehmen.
//
// Diese Datei gibt es gleichlautend in tz-app-meldung, tz-app-atemschutzueberwachung und tz-app-einsatztagebuch –
// Änderungen in allen dreien pflegen.

import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from 'pdf-lib';

/** Eingebettete Datei der App „Meldung“ (Format „tz-meldung“) */
export const PDF_DATEN_NAME = 'tz-meldung.json';
/** Eingebettete Datei der App „Atemschutzüberwachung“ (Format „tz-atemschutz“) */
export const PDF_DATEN_ATEMSCHUTZ = 'tz-atemschutz.json';

const BESCHREIBUNG: Record<string, string> = {
  [PDF_DATEN_NAME]: 'Meldungsdaten (TZ-App Meldung)',
  [PDF_DATEN_ATEMSCHUTZ]: 'Daten der Atemschutzüberwachung (TZ-App Atemschutzüberwachung)',
};

/** Bettet den Text (JSON) als Datei `name` in die PDF ein. */
export async function datenEinbetten(doc: PDFDocument, json: string, zeit: Date, name = PDF_DATEN_NAME): Promise<void> {
  await doc.attach(new TextEncoder().encode(json), name, {
    mimeType: 'application/json',
    description: BESCHREIBUNG[name] ?? name,
    creationDate: zeit,
    modificationDate: zeit,
  });
}

function nameText(o: unknown): string {
  if (o instanceof PDFString || o instanceof PDFHexString) return o.decodeText();
  return '';
}

/** Liest die eingebettete Datei `name` aus einer PDF; null, wenn es keine gibt. */
export async function datenAuslesen(bytes: Uint8Array | ArrayBuffer, name = PDF_DATEN_NAME): Promise<string | null> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  } catch {
    return null;
  }
  const namen = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  const dateien = namen?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  const liste = dateien?.lookupMaybe(PDFName.of('Names'), PDFArray);
  if (!liste) return null;
  for (let i = 0; i + 1 < liste.size(); i += 2) {
    if (nameText(liste.lookup(i)) !== name) continue;
    const spec = liste.lookupMaybe(i + 1, PDFDict);
    const ef = spec?.lookupMaybe(PDFName.of('EF'), PDFDict);
    const strom = ef?.lookup(PDFName.of('F'));
    if (!(strom instanceof PDFRawStream)) continue;
    return new TextDecoder().decode(decodePDFRawStream(strom).decode());
  }
  return null;
}
