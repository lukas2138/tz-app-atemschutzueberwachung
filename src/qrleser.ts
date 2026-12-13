// QR-Codes lesen – aus dem Kamerabild oder aus einem Foto/Screenshot.
// jsQR läuft in allen Browsern (auch Safari auf dem iPhone, das keinen eingebauten BarcodeDetector hat).

import jsQR from 'jsqr';

const leinwand = document.createElement('canvas');
const ctx = leinwand.getContext('2d', { willReadFrequently: true });

/** Sucht einen QR-Code im Bild; verkleinert große Bilder auf höchstens maxKante Pixel. */
function lesen(bild: CanvasImageSource, breite: number, hoehe: number, maxKante: number): string | null {
  if (!ctx || !breite || !hoehe) return null;
  const f = Math.min(1, maxKante / Math.max(breite, hoehe));
  const w = Math.max(1, Math.round(breite * f));
  const h = Math.max(1, Math.round(hoehe * f));
  leinwand.width = w;
  leinwand.height = h;
  ctx.drawImage(bild, 0, 0, w, h);
  const daten = ctx.getImageData(0, 0, w, h);
  return jsQR(daten.data, w, h, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}

/** Sucht im Ausschnitt (sx, sy, sw, sh) des Bildes; verkleinert auf höchstens maxKante Pixel. */
function lesenAusschnitt(bild: ImageBitmap, sx: number, sy: number, sw: number, sh: number, maxKante: number): string | null {
  if (!ctx) return null;
  const f = Math.min(1, maxKante / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * f));
  const h = Math.max(1, Math.round(sh * f));
  leinwand.width = w;
  leinwand.height = h;
  ctx.drawImage(bild, sx, sy, sw, sh, 0, 0, w, h);
  return jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}

/**
 * QR-Code aus einer Bilddatei (Foto, Screenshot, Scan eines Ausdrucks).
 * Probiert erst das ganze Bild in mehreren Größen, dann Ausschnitte in voller Auflösung –
 * so wird auch ein kleiner Code auf einem fotografierten A4-Blatt gefunden.
 */
export async function codeAusDatei(datei: File): Promise<string | null> {
  const bild = await createImageBitmap(datei);
  try {
    const { width: W, height: H } = bild;
    for (const kante of [1200, 2000, 3000, 800]) {
      const t = lesenAusschnitt(bild, 0, 0, W, H, kante);
      if (t) return t;
    }
    // überlappende Ausschnitte (3 × 3 Raster, je halbe Kantenlänge), unten rechts zuerst
    const ausschnitte: [number, number][] = [];
    for (const fy of [1, 0.5, 0]) for (const fx of [1, 0.5, 0]) ausschnitte.push([fx, fy]);
    for (const [fx, fy] of ausschnitte) {
      const t = lesenAusschnitt(bild, (W / 2) * fx, (H / 2) * fy, W / 2, H / 2, 2400);
      if (t) return t;
    }
    return null;
  } finally {
    bild.close();
  }
}

export const kameraVerfuegbar = (): boolean => !!navigator.mediaDevices?.getUserMedia;

/** Liest laufend QR-Codes aus der Rückkamera und meldet jeden erkannten Inhalt. */
export class KameraLeser {
  private strom: MediaStream | null = null;
  private laeuft = false;
  private letzteMessung = 0;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly gefunden: (text: string) => void
  ) {}

  get aktiv(): boolean {
    return this.laeuft;
  }

  async starten(): Promise<void> {
    if (this.laeuft) return;
    this.strom = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    this.video.srcObject = this.strom;
    this.video.setAttribute('playsinline', '');
    this.video.muted = true;
    await this.video.play();
    this.laeuft = true;
    requestAnimationFrame(this.schritt);
  }

  stoppen(): void {
    this.laeuft = false;
    this.strom?.getTracks().forEach((t) => t.stop());
    this.strom = null;
    this.video.srcObject = null;
  }

  private readonly schritt = (zeit: number): void => {
    if (!this.laeuft) return;
    // etwa 6-mal pro Sekunde auswerten – schont den Akku
    if (zeit - this.letzteMessung > 160 && this.video.readyState >= 2) {
      this.letzteMessung = zeit;
      const t = lesen(this.video, this.video.videoWidth, this.video.videoHeight, 800);
      if (t) this.gefunden(t);
    }
    requestAnimationFrame(this.schritt);
  };
}
