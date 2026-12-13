// Übergabe einer abgeschlossenen Atemschutzüberwachung an die App „Einsatztagebuch“ auf demselben Gerät.
//
// Die Apps laufen unter verschiedenen Adressen; ihr Speicher ist getrennt. Deshalb:
//   1. Hier wird das Einsatztagebuch in einem neuen Fenster/Tab mit „#atemschutz-empfang“ geöffnet.
//   2. Das ETB meldet sich mit { art: 'tz-etb-bereit' }.
//   3. Hier wird die PDF (mit eingebetteten Daten) geschickt: { art: 'tz-atemschutz', name, pdf }.
//   4. Das ETB bereitet daraus einen Eintrag mit der PDF als Anlage vor und antwortet mit
//      { art: 'tz-etb-ergebnis', ok, text }. Eingetragen wird erst, wenn der Nutzer im ETB „Eintragen“ tippt.
// Es werden nur Nachrichten des geöffneten Fensters und von bekannten Adressen angenommen.
//
// Ist das Einsatztagebuch bereits in einem Tab geöffnet (wie in tz-app-meldung), geht die Überwachung dorthin statt in einen neuen Tab:
// Die Brücke (unsichtbares iframe „bruecke.html“ der ETB-Adresse) erreicht über BroadcastChannel alle offenen ETB-Tabs.
//   hier → Brücke: { art: 'tz-etb-suchen' } | { art: 'tz-atemschutz', pdf }
//   Brücke → hier: { art: 'tz-etb-bruecke-bereit' } | { art: 'tz-etb-tabs', tabs } | { art: 'tz-etb-ergebnis', ok, text } | { art: 'tz-etb-keiner' }

export const ETB_ADRESSE = ((import.meta.env.VITE_ETB_ADRESSE as string | undefined) ?? '').trim() || 'https://einsatztagebuch.tz-lehrte.de/';

/** Adressen, unter denen das Einsatztagebuch läuft */
export function etbHerkunftErlaubt(origin: string): boolean {
  if (origin === new URL(ETB_ADRESSE).origin) return true;
  if (origin === 'https://einsatztagebuch.tz-lehrte.de' || origin === 'https://lukas2138.github.io') return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

export interface EtbErgebnis {
  ok: boolean;
  text: string;
}

/**
 * Öffnet das ETB und übergibt die PDF. `fenster` muss direkt im Klick geöffnet worden sein
 * (sonst blockiert der Browser das Pop-up); die PDF darf danach noch erzeugt werden.
 */
export function anEtbUebergeben(fenster: Window, pdf: Promise<{ name: string; bytes: Uint8Array }>, wartezeit = 30000): Promise<EtbErgebnis> {
  return new Promise((ok, fehler) => {
    let gesendet = false;
    const ende = (): void => {
      window.removeEventListener('message', empfang);
      clearTimeout(uhr);
      clearInterval(zu);
    };
    const uhr = setTimeout(() => {
      ende();
      fehler(new Error('Das Einsatztagebuch hat nicht geantwortet. Bitte dort die PDF über „⛑ Atemschutz übernehmen“ einlesen.'));
    }, wartezeit);
    const zu = setInterval(() => {
      if (fenster.closed) {
        ende();
        fehler(new Error('Das Fenster des Einsatztagebuchs wurde geschlossen.'));
      }
    }, 500);
    const empfang = (ev: MessageEvent): void => {
      if (ev.source !== fenster || !etbHerkunftErlaubt(ev.origin)) return;
      const d = ev.data as { art?: string; ok?: boolean; text?: string } | null;
      if (d?.art === 'tz-etb-bereit' && !gesendet) {
        gesendet = true;
        pdf.then(
          ({ name, bytes }) => fenster.postMessage({ art: 'tz-atemschutz', name, pdf: bytes }, ev.origin),
          (e: unknown) => {
            ende();
            fehler(e instanceof Error ? e : new Error(String(e)));
          }
        );
      }
      if (d?.art === 'tz-etb-ergebnis') {
        ende();
        ok({ ok: !!d.ok, text: String(d.text ?? '') });
      }
    };
    window.addEventListener('message', empfang);
  });
}

/** Name des ETB-Tabs, den diese App öffnet – ein zweites „An ETB übergeben“ verwendet ihn wieder. */
export const ETB_FENSTER = 'tz-einsatztagebuch';

export interface EtbTab {
  einsatz: string;
  aktiv: number;
}

/** Verbindung zu bereits geöffneten ETB-Tabs über die Brücke. */
export class EtbBruecke {
  private rahmen: HTMLIFrameElement | null = null;
  private bereit = false;
  private herkunft = '';
  private offen: ((r: EtbErgebnis | null) => void) | null = null;
  /** zuletzt bekannte offene ETB-Tabs */
  tabs: EtbTab[] = [];

  constructor(private readonly geaendert: () => void = () => undefined) {
    if (typeof document === 'undefined') return;
    window.addEventListener('message', this.empfang);
    const f = document.createElement('iframe');
    f.src = new URL('bruecke.html', ETB_ADRESSE).href;
    f.hidden = true;
    f.tabIndex = -1;
    f.setAttribute('aria-hidden', 'true');
    f.title = 'Verbindung zum Einsatztagebuch';
    document.body.appendChild(f);
    this.rahmen = f;
    // Liste aktuell halten, wenn die Seite wieder in den Vordergrund kommt
    window.addEventListener('focus', () => this.suchen());
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.suchen());
  }

  /** Ist ein ETB-Tab bekannt? */
  get vorhanden(): boolean {
    return this.bereit && this.tabs.length > 0;
  }

  suchen(): void {
    if (this.bereit) this.rahmen?.contentWindow?.postMessage({ art: 'tz-etb-suchen' }, this.herkunft);
  }

  /** PDF an den zuletzt genutzten offenen ETB-Tab; null, wenn keiner (mehr) antwortet. */
  senden(pdf: Uint8Array): Promise<EtbErgebnis | null> {
    const ziel = this.rahmen?.contentWindow;
    if (!this.bereit || !ziel) return Promise.resolve(null);
    this.offen?.(null);
    return new Promise((ok) => {
      const uhr = setTimeout(() => this.fertig(null), 8000);
      this.offen = (r) => {
        clearTimeout(uhr);
        ok(r);
      };
      ziel.postMessage({ art: 'tz-atemschutz', pdf }, this.herkunft);
    });
  }

  private fertig(r: EtbErgebnis | null): void {
    const f = this.offen;
    this.offen = null;
    f?.(r);
  }

  private readonly empfang = (ev: MessageEvent): void => {
    if (!this.rahmen || ev.source !== this.rahmen.contentWindow || !etbHerkunftErlaubt(ev.origin)) return;
    const d = ev.data as { art?: string; tabs?: unknown; ok?: unknown; text?: unknown } | null;
    switch (d?.art) {
      case 'tz-etb-bruecke-bereit':
        this.bereit = true;
        this.herkunft = ev.origin;
        this.suchen();
        break;
      case 'tz-etb-tabs':
        this.tabs = Array.isArray(d.tabs)
          ? (d.tabs as Record<string, unknown>[]).map((t) => ({ einsatz: String(t.einsatz ?? ''), aktiv: Number(t.aktiv) || 0 }))
          : [];
        this.geaendert();
        break;
      case 'tz-etb-ergebnis':
        this.fertig({ ok: !!d.ok, text: String(d.text ?? '') });
        break;
      case 'tz-etb-keiner':
        this.tabs = [];
        this.geaendert();
        this.fertig(null);
        break;
    }
  };
}
