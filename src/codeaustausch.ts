// Kopplungscodes von Gerät zu Gerät bringen: anzeigen (QR-Code, Datei) und einlesen (Kamera, Bild, Datei, Handscanner).
// Gehört zur Kopplung ohne Internet (offline.ts); die Felder „of-…“ stehen in index.html.
//
// Diese Datei gibt es gleichlautend in tz-app-einsatztagebuch, tz-app-meldung, tz-app-einsatzauftrag,
// tz-app-atemschutzueberwachung und tz-app-abstuetzen – Änderungen in allen fünf pflegen.

import qrcode from 'qrcode-generator';
import { KameraLeser, codeAusDatei, kameraVerfuegbar } from './qrleser';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Kopplungscode irgendwo im Text (Datei mit Erläuterung, Eingabe mit Leerzeichen) */
export function codeFinden(text: string): string | null {
  return /TK[AB]\d[0-9A-Z]{40,}/.exec(text.toUpperCase().replace(/[ \t-]/g, ''))?.[0] ?? null;
}

function qrSvg(code: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(code, 'Alphanumeric');
  qr.make();
  const n = qr.getModuleCount();
  const rand = 4;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + rand},${y + rand}h1v1h-1z`;
  const g = n + rand * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g} ${g}" width="100%" height="100%" role="img" aria-label="Kopplungscode"><rect width="${g}" height="${g}" fill="#fff"/><path d="${d}" fill="#000" shape-rendering="crispEdges"/></svg>`;
}

/** Code als QR-Code und zum Speichern anbieten */
export function codeZeigen(code: string, dateiname: string, hinweis: string): void {
  $('of-qr').innerHTML = qrSvg(code);
  $('of-speichern').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`${hinweis}\r\n\r\n${code}\r\n`], { type: 'text/plain' }));
    a.download = dateiname.replace(/[^\p{L}\p{N}_. -]+/gu, '-');
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
  };
}

export class CodeEingabe {
  private beschaeftigt = false;
  private zuletzt = '';
  private readonly leser = new KameraLeser($<HTMLVideoElement>('of-video'), (t) => void this.verarbeiten(t, true));

  /** `gelesen` wirft, wenn der Code nicht passt; die Meldung erscheint dann unter der Eingabe. */
  constructor(private readonly gelesen: (code: string) => Promise<void>) {
    const knopf = $<HTMLButtonElement>('of-kamera-btn');
    knopf.hidden = !kameraVerfuegbar();
    knopf.addEventListener('click', () => {
      if (this.leser.aktiv) return this.stoppen();
      this.zuletzt = '';
      $('of-kamera').hidden = false;
      knopf.textContent = '■ Kamera stoppen';
      this.status('Kamera wird gestartet …');
      this.leser.starten().then(
        () => ($('of-kamera').hidden ? this.leser.stoppen() : this.status('QR-Code des anderen Geräts vor die Kamera halten.')),
        (e: unknown) => {
          this.stoppen();
          const n = e instanceof Error ? e.name : '';
          this.status(
            n === 'NotAllowedError'
              ? 'Der Zugriff auf die Kamera ist nicht erlaubt. Bitte im Browser freigeben oder die Datei verwenden.'
              : n === 'NotFoundError'
                ? 'Keine Kamera gefunden. Bitte die Datei oder einen Handscanner verwenden.'
                : 'Die Kamera lässt sich nicht starten. Bitte die Datei verwenden.',
            'fehler'
          );
        }
      );
    });
    $<HTMLInputElement>('of-datei').addEventListener('change', (ev) => {
      const feld = ev.target as HTMLInputElement;
      const datei = feld.files?.[0];
      feld.value = '';
      if (datei) void this.ausDatei(datei);
    });
    const text = $<HTMLInputElement>('of-text');
    text.addEventListener('input', () => {
      // Handscanner liefern den ganzen Code auf einmal und oft ohne Eingabetaste
      clearTimeout(this.tippen);
      this.tippen = setTimeout(() => codeFinden(text.value) && void this.ausText(), 400);
    });
    text.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      clearTimeout(this.tippen);
      void this.ausText();
    });
  }
  private tippen: ReturnType<typeof setTimeout> | undefined;

  status(text: string, art: 'ok' | 'fehler' | '' = ''): void {
    const s = $('of-status');
    s.textContent = text;
    s.className = 'qrl-status' + (art ? ' ' + art : '');
  }

  stoppen(): void {
    this.leser.stoppen();
    $('of-kamera').hidden = true;
    $('of-kamera-btn').textContent = '📷 Kamera starten';
  }

  leeren(): void {
    this.stoppen();
    $<HTMLInputElement>('of-text').value = '';
    this.status('');
  }

  private async ausText(): Promise<void> {
    const feld = $<HTMLInputElement>('of-text');
    const t = feld.value;
    if (!t.trim()) return;
    // gleich leeren, damit der nächste Scan nicht angehängt wird
    feld.value = '';
    await this.verarbeiten(t);
  }

  private async ausDatei(datei: File): Promise<void> {
    try {
      if (datei.type.startsWith('image/')) {
        const t = await codeAusDatei(datei);
        if (!t) throw new Error('Auf dem Bild ist kein QR-Code zu erkennen.');
        await this.verarbeiten(t);
      } else {
        if (datei.size > 10000) throw new Error('Das ist keine Kopplungsdatei der TZ-Apps.');
        await this.verarbeiten(await datei.text());
      }
    } catch (e) {
      this.status(e instanceof Error ? e.message : String(e), 'fehler');
    }
  }

  private async verarbeiten(text: string, kamera = false): Promise<void> {
    // die Kamera meldet denselben Code mehrmals in der Sekunde
    if (this.beschaeftigt || (kamera && text === this.zuletzt)) return;
    this.zuletzt = text;
    this.beschaeftigt = true;
    try {
      const code = codeFinden(text);
      if (!code) throw new Error('Das ist kein vollständiger Kopplungscode der TZ-Apps.');
      this.status('Code wird geprüft …');
      await this.gelesen(code);
    } catch (e) {
      this.status(e instanceof Error ? e.message : String(e), 'fehler');
    } finally {
      this.beschaeftigt = false;
    }
  }
}
