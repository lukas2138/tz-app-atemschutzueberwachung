// „Mit ETB verbinden“: Verbindung zum Einsatztagebuch auf einem anderen Gerät (Bedienung; Technik in kopplung.ts).
//
// Diese Datei gibt es gleichlautend in tz-app-meldung, tz-app-einsatzauftrag, tz-app-atemschutzueberwachung und
// tz-app-abstuetzen – Änderungen in allen vieren pflegen. Der Dialog „dlg-verbinden“ steht in index.html.

import { CodeEingabe, codeZeigen } from './codeaustausch';
import { Angebot } from './offline';
import { APP_NAME, EtbVerbindung, codeLesen, koppeln, type Kopplung, type QuelleApp } from './kopplung';

const SCHLUESSEL = 'tz-etb-kopplung';

function gespeichert(): Kopplung | null {
  try {
    const k = JSON.parse(localStorage.getItem(SCHLUESSEL) ?? 'null') as Partial<Kopplung> | null;
    return k && k.etb && k.id && k.schluessel ? { etb: k.etb, id: k.id, schluessel: k.schluessel, name: k.name ?? '', einsatz: k.einsatz ?? '' } : null;
  } catch {
    return null;
  }
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export interface EtbGeraet {
  /** Ist diese App mit einem Einsatztagebuch auf einem anderen Gerät verbunden (auch wenn es gerade nicht erreichbar ist)? */
  readonly gekoppelt: boolean;
  /** Übergibt die PDF an das andere Gerät und meldet das Ergebnis; ist es nicht erreichbar, öffnet sich der Dialog. */
  uebergeben(pdf: () => Promise<Uint8Array> | Uint8Array): Promise<void>;
}

export function etbGeraet(o: {
  app: QuelleApp;
  melden: (text: string, dauer?: number) => void;
  /** Übergabe auf demselben Gerät; wird direkt im Klick aufgerufen (neuer Tab) */
  lokal: () => void;
}): EtbGeraet {
  const dlg = $<HTMLDialogElement>('dlg-verbinden');
  const knopf = $('btn-verbinden');
  const code = $<HTMLInputElement>('kv-code');
  const name = $<HTMLInputElement>('kv-name');
  const ok = $<HTMLButtonElement>('kv-ok');
  let kopplung = gespeichert();
  let verbindung: EtbVerbindung | null = null;
  let abbruch: AbortController | null = null;

  const status = (text: string, art: 'ok' | 'fehler' | '' = ''): void => {
    const s = $('kv-status');
    s.textContent = text;
    s.className = 'qrl-status' + (art ? ' ' + art : '');
  };
  const einsatzText = (): string => {
    const e = verbindung?.einsatz || (verbindung?.ohneInternet ? '' : kopplung?.einsatz);
    return e ? ` „${e}“` : '';
  };
  let offlineName = '';

  function zeigen(): void {
    const v = verbindung;
    const an = v?.stand === 'verbunden';
    knopf.classList.toggle('verbunden', an);
    knopf.classList.toggle('gestoert', !!v && !an);
    $('btn-verbinden-text').textContent = !v ? 'Mit ETB verbinden' : an ? 'ETB verbunden' : v.stand === 'verbinde' ? 'ETB wird verbunden …' : 'ETB nicht erreichbar';
    knopf.title = an
      ? `Verbunden mit dem Einsatztagebuch${einsatzText()} auf einem anderen Gerät – „An ETB übergeben“ geht dorthin.`
      : 'Mit dem Einsatztagebuch auf einem anderen Gerät verbinden';
    $('kv-neu').hidden = !!v;
    $('kv-da').hidden = !v;
    $('kv-aktionen').hidden = !v;
    $('kv-offline').hidden = an;
    if (!v) return;
    $('kv-einsatz').textContent = einsatzText();
    $('kv-geraet').textContent = (v.ohneInternet ? offlineName : kopplung?.name) ?? '';
    $('kv-erneut').hidden = an || v.ohneInternet || v.stand === 'unbekannt';
    $<HTMLButtonElement>('kv-erneut').disabled = v.stand === 'verbinde';
    if (an) status(`✓ Verbunden${v.ohneInternet ? ' (ohne Internet, bis zum Neuladen)' : ''}. „→ An ETB übergeben“ geht an dieses Einsatztagebuch.`, 'ok');
    else if (v.stand === 'verbinde') status('Verbindung wird aufgebaut …');
    else status(v.grund, 'fehler');
  }

  function starten(): void {
    if (!kopplung) return;
    verbindung = new EtbVerbindung(kopplung, zeigen);
    void verbindung.verbinden();
  }

  function beenden(): void {
    const v = verbindung;
    verbindung = null;
    v?.beenden();
    kopplung = null;
  }

  function oeffnen(): void {
    if (!verbindung) status('');
    zeigen();
    if (!dlg.open) dlg.showModal();
    if (!verbindung) code.focus();
  }

  knopf.addEventListener('click', oeffnen);
  $<HTMLFormElement>('kv-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (abbruch) return;
    const c = codeLesen(code.value);
    if (!c) {
      status('Der Code hat 6 Zeichen, z. B. K7M-4PX (ohne O, 0, I und 1).', 'fehler');
      code.focus();
      return;
    }
    const a = new AbortController();
    abbruch = a;
    ok.disabled = true;
    status('Verbindung wird aufgebaut …');
    koppeln(c, o.app, name.value.trim() || APP_NAME[o.app], { wartet: () => status('Bitte jetzt im Einsatztagebuch „Zulassen“ tippen.'), abbruch: a.signal })
      .then(
        (k) => {
          kopplung = k;
          localStorage.setItem(SCHLUESSEL, JSON.stringify(k));
          code.value = '';
          starten();
        },
        (e: unknown) => {
          if (!a.signal.aborted) status(e instanceof Error ? e.message : String(e), 'fehler');
        }
      )
      .finally(() => {
        if (abbruch === a) abbruch = null;
        ok.disabled = false;
      });
  });
  dlg.addEventListener('close', () => {
    abbruch?.abort();
    abbruch = null;
  });
  $('kv-schliessen').addEventListener('click', () => dlg.close());
  $('kv-erneut').addEventListener('click', () => void verbindung?.verbinden());
  $('kv-lokal').addEventListener('click', () => {
    dlg.close();
    o.lokal();
  });
  $('kv-trennen').addEventListener('click', () => {
    if (verbindung?.ohneInternet) {
      // eine früher über den kurzen Code eingerichtete Kopplung bleibt bestehen
      beenden();
      kopplung = gespeichert();
      starten();
      zeigen();
      if (!verbindung) status('Getrennt.');
      return;
    }
    beenden();
    localStorage.removeItem(SCHLUESSEL);
    zeigen();
    status('Getrennt. Im Einsatztagebuch kann das Gerät aus der Liste entfernt werden.');
  });

  // Kopplung in einem anderen Tab dieser App geändert
  window.addEventListener('storage', (ev) => {
    if (ev.key !== SCHLUESSEL || verbindung?.ohneInternet) return;
    beenden();
    kopplung = gespeichert();
    starten();
    zeigen();
  });
  // Nach einer Unterbrechung nicht erst auf den nächsten Versuch warten
  const wecken = (): void => {
    if (verbindung?.stand === 'getrennt' && !verbindung.ohneInternet) void verbindung.verbinden();
  };
  window.addEventListener('online', wecken);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wecken());

  // ---------- Ohne Internet ----------
  const dlgOffline = $<HTMLDialogElement>('dlg-offline');
  let angebot: Angebot | null = null;
  let angebotLauf = 0;

  const eingabe = new CodeEingabe(async (c) => {
    const a = angebot;
    if (!a) throw new Error('Bitte zuerst den Code aus Schritt 1 im Einsatztagebuch einlesen.');
    await a.annehmen(c);
    eingabe.stoppen();
    eingabe.status('Verbindung wird aufgebaut …');
    const frist = setTimeout(() => {
      if (angebot !== a) return;
      void neuesAngebot().then(() =>
        eingabe.status(
          'Keine Verbindung. Sind beide Geräte im selben WLAN, und ist die Antwort noch gültig? Manche WLANs (z. B. Gastnetze) sperren Verbindungen zwischen Geräten. Oben steht ein neuer Code für den nächsten Versuch.',
          'fehler'
        )
      );
    }, 30000);
    a.leitung.on('open', () => {
      clearTimeout(frist);
      if (angebot !== a) return;
      angebot = null;
      verbindung?.beenden();
      verbindung = EtbVerbindung.direkt(a.leitung, offlineName, zeigen);
      zeigen();
      eingabe.leeren();
      dlgOffline.close();
      o.melden('✓ Mit dem Einsatztagebuch verbunden (ohne Internet).', 6000);
    });
  });

  async function neuesAngebot(): Promise<void> {
    const n = ++angebotLauf;
    angebot?.leitung.close();
    angebot = null;
    eingabe.leeren();
    $('of-qr').innerHTML = '';
    $<HTMLButtonElement>('of-speichern').disabled = true;
    offlineName = name.value.trim() || kopplung?.name || APP_NAME[o.app];
    try {
      const a = await Angebot.erstellen(o.app, offlineName);
      if (n !== angebotLauf) {
        a.leitung.close();
        return;
      }
      angebot = a;
      codeZeigen(a.code, `Kopplung 1 von ${offlineName}.txt`, `Kopplungscode von „${offlineName}“ (App ${APP_NAME[o.app]}). Im Einsatztagebuch unter „Geräte verbinden“ – „Ohne Internet koppeln“ einlesen.`);
      $<HTMLButtonElement>('of-speichern').disabled = false;
    } catch (e) {
      if (n === angebotLauf) eingabe.status(e instanceof Error ? e.message : String(e), 'fehler');
    }
  }

  $('kv-offline').addEventListener('click', () => {
    dlg.close();
    dlgOffline.showModal();
    // ein bereits weitergegebener Code bleibt gültig, wenn das Fenster zwischendurch geschlossen war
    if (!angebot) void neuesAngebot();
  });
  $('of-neu').addEventListener('click', () => void neuesAngebot());
  $('of-schliessen').addEventListener('click', () => dlgOffline.close());
  dlgOffline.addEventListener('close', () => eingabe.stoppen());
  window.addEventListener('beforeunload', (ev) => {
    if (verbindung?.ohneInternet && verbindung.stand === 'verbunden') ev.preventDefault();
  });

  starten();
  zeigen();

  return {
    get gekoppelt() {
      return !!verbindung;
    },
    async uebergeben(pdf) {
      const v = verbindung;
      if (!v) return;
      if (v.stand !== 'verbunden') {
        o.melden('Verbindung zum Einsatztagebuch wird aufgebaut …', 20000);
        if (!(await v.verbinden())) {
          o.melden('Noch nicht übergeben – das Einsatztagebuch auf dem anderen Gerät ist nicht erreichbar.', 8000);
          oeffnen();
          return;
        }
      }
      o.melden('Wird an das andere Gerät übergeben …', 120000);
      const r = await v.senden(await pdf());
      o.melden(`${r.ok ? '✓' : '⚠'} ${r.text}`, 10000);
    },
  };
}
