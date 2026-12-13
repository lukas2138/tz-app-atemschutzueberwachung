// Unterschriftenfeld: mit Finger, Stift oder Maus auf einer Leinwand unterschreiben – auch für die Skizze.

export class Unterschriftenfeld {
  private readonly ctx: CanvasRenderingContext2D;
  private zeichnet = false;
  private leer = true;
  private letzter: { x: number; y: number } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas wird nicht unterstützt.');
    this.ctx = ctx;
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', this.runter);
    canvas.addEventListener('pointermove', this.bewegen);
    canvas.addEventListener('pointerup', this.hoch);
    canvas.addEventListener('pointercancel', this.hoch);
    canvas.addEventListener('pointerleave', this.hoch);
  }

  /** Leinwand an die angezeigte Größe anpassen und leeren (beim Öffnen des Dialogs aufrufen). */
  vorbereiten(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.loeschen();
  }

  loeschen(): void {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.leer = true;
  }

  get istLeer(): boolean {
    return this.leer;
  }

  private punkt(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private readonly runter = (e: PointerEvent): void => {
    e.preventDefault();
    this.canvas.setPointerCapture(e.pointerId);
    this.zeichnet = true;
    this.letzter = this.punkt(e);
    this.strich(this.letzter, this.letzter, e.pressure);
  };

  private readonly bewegen = (e: PointerEvent): void => {
    if (!this.zeichnet || !this.letzter) return;
    e.preventDefault();
    const p = this.punkt(e);
    this.strich(this.letzter, p, e.pressure);
    this.letzter = p;
  };

  private readonly hoch = (): void => {
    this.zeichnet = false;
    this.letzter = null;
  };

  private strich(a: { x: number; y: number }, b: { x: number; y: number }, druck: number): void {
    const c = this.ctx;
    c.strokeStyle = '#0a1a6b';
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.lineWidth = 1.6 + (druck > 0 && druck !== 0.5 ? druck * 1.6 : 0.8);
    c.beginPath();
    c.moveTo(a.x, a.y);
    c.lineTo(b.x + 0.01, b.y + 0.01);
    c.stroke();
    this.leer = false;
  }

  /** Zeichnung als PNG (data-URL), auf den beschriebenen Bereich zugeschnitten, höchstens maxB × maxH px (Unterschrift: 600 × 180). */
  alsPng(maxB = 600, maxH = 180): string | null {
    if (this.leer) return null;
    const { width: w, height: h } = this.canvas;
    const daten = this.ctx.getImageData(0, 0, w, h).data;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if ((daten[(y * w + x) * 4 + 3] ?? 0) > 10) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    const rand = 6;
    x0 = Math.max(0, x0 - rand);
    y0 = Math.max(0, y0 - rand);
    x1 = Math.min(w - 1, x1 + rand);
    y1 = Math.min(h - 1, y1 + rand);
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const f = Math.min(1, maxB / bw, maxH / bh);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bw * f));
    c.height = Math.max(1, Math.round(bh * f));
    c.getContext('2d')?.drawImage(this.canvas, x0, y0, bw, bh, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }
}
