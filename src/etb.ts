// Übergabe einer abgeschlossenen Atemschutzüberwachung an die App „Einsatztagebuch“ auf demselben Gerät.
//
// Die Apps laufen unter verschiedenen Adressen; ihr Speicher ist getrennt. Deshalb:
//   1. Hier wird das Einsatztagebuch in einem neuen Fenster/Tab mit „#atemschutz-empfang“ geöffnet.
//   2. Das ETB meldet sich mit { art: 'tz-etb-bereit' }.
//   3. Hier wird die PDF (mit eingebetteten Daten) geschickt: { art: 'tz-atemschutz', name, pdf }.
//   4. Das ETB bereitet daraus einen Eintrag mit der PDF als Anlage vor und antwortet mit
//      { art: 'tz-etb-ergebnis', ok, text }. Eingetragen wird erst, wenn der Nutzer im ETB „Eintragen“ tippt.
// Es werden nur Nachrichten des geöffneten Fensters und von bekannten Adressen angenommen.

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
