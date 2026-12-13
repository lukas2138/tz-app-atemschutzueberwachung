// QR-Code als SVG und PNG, Datei-Download

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import qrcode from 'qrcode-generator';

/** QR-Code als SVG. Ohne px füllt er den Container, mit px hat er eine feste Größe (zum Zeichnen auf ein Canvas). */
export function qrSvg(text: string, px?: number): string {
  const qr = qrcode(0, 'L');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const rand = 2;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + rand},${y + rand}h1v1h-1z`;
  const g = n + rand * 2;
  const groesse = px ? `width="${px}" height="${px}"` : 'width="100%" height="100%"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g} ${g}" ${groesse}><rect width="${g}" height="${g}" fill="#fff"/><path d="${d}" fill="#000" shape-rendering="crispEdges"/></svg>`;
}

async function qrLeinwand(text: string, px: number): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([qrSvg(text, px)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = px;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas wird nicht unterstützt.');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, px, px);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function qrPng(text: string, px: number): Promise<Blob> {
  const c = await qrLeinwand(text, px);
  const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  if (!b) throw new Error('PNG konnte nicht erzeugt werden.');
  return b;
}

export async function qrPngSpeichern(text: string, name: string): Promise<void> {
  herunterladen(await qrPng(text, 1024), name);
}

/** PDF mit einem QR-Code je Seite – zum Ausdrucken und Einlesen auf einem anderen Gerät. */
export async function qrPdf(codes: string[], titel: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fett = await doc.embedFont(StandardFonts.HelveticaBold);
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const sauber = (t: string): string => [...t].filter((z) => normal.getCharacterSet().includes(z.codePointAt(0) ?? 0)).join('');
  for (const [i, c] of codes.entries()) {
    const p = doc.addPage([595.28, 841.89]);
    const kopf = sauber(titel).slice(0, 70);
    p.drawText(kopf, { x: (595.28 - fett.widthOfTextAtSize(kopf, 16)) / 2, y: 780, size: 16, font: fett });
    const unter = `QR-Code ${i + 1} von ${codes.length}`;
    p.drawText(unter, { x: (595.28 - normal.widthOfTextAtSize(unter, 12)) / 2, y: 758, size: 12, font: normal });
    const img = await doc.embedPng(new Uint8Array(await (await qrPng(c, 1600)).arrayBuffer()));
    p.drawImage(img, { x: 85, y: 300, width: 425, height: 425 });
    const hinweis = [
      'Einlesen: In der App „Atemschutzüberwachung“ auf „QR-Code einlesen“ tippen und alle Codes nacheinander scannen.',
      'Die Überwachung steht danach auf dem Gerät bereit (z. B. zum Weiterführen). Unterschrift und Skizze',
      'sind im QR-Code nicht enthalten – dafür die PDF weitergeben.',
    ];
    hinweis.forEach((t, n) => p.drawText(sauber(t), { x: 60, y: 260 - n * 15, size: 10, font: normal, color: rgb(0.2, 0.2, 0.2) }));
  }
  doc.setTitle(titel);
  return doc.save();
}

export function herunterladen(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}
