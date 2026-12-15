import './style.css';
import {
  TRUPP_STAND_TEXT,
  abgeschlossen,
  abschliessen,
  abschlussHindernisse,
  bezeichnung,
  bezugszeit,
  druckPruefen,
  laufzeit,
  messen,
  neuerTrupp,
  offenePunkte,
  pruefen,
  sha256,
  truppBelegt,
  truppBezeichnung,
  truppName,
  truppStand,
  zeitAusUhrzeit,
  zielOderRueckzug,
  zusammenfuehren,
} from './atemschutz';
import { TeileSammler, dateiInhalt, dateiLesen, linkFuer, lesen, qrInhalte, type Teil } from './codec';
import { ETB_ADRESSE, ETB_FENSTER, EtbBruecke, anEtbUebergeben } from './etb';
import { etbGeraet } from './geraete';
import { empfangen, scannerAdresse, scannerKennungAusAdresse, verbinden, type Empfaenger, type Sender } from './fernscanner';
import { dateiName, datumText, pdfErzeugen } from './pdf';
import { PDF_DATEN_ATEMSCHUTZ, datenAuslesen } from './pdfdaten';
import { herunterladen, qrPdf, qrPngSpeichern, qrSvg } from './qr';
import { KameraLeser, codeAusDatei, kameraVerfuegbar } from './qrleser';
import * as speicher from './speicher';
import './thema';
import { PUNKTE, PUNKT_MINUTEN, PUNKT_TEXT, type Person, type Punkt, type Trupp, type TruppArt, type Ueberwachung } from './typen';
import { Unterschriftenfeld } from './unterschrift';
import { datumTaktisch, klartext, taktisch, uhrzeit } from './zeit';

// ---------- Hilfen ----------

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Element #${id} fehlt`);
  return el as T;
}

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (z) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[z] ?? z);

let toastZeit = 0;
function melden(text: string, dauer = 3500): void {
  const m = $('toast');
  m.textContent = text;
  m.classList.add('sichtbar');
  clearTimeout(toastZeit);
  toastZeit = window.setTimeout(() => m.classList.remove('sichtbar'), dauer);
}

function fehler(e: unknown): void {
  melden(e instanceof Error ? e.message : String(e), 6000);
}

/** Führt eine Aktion aus, sperrt dabei den Knopf und meldet Fehler. */
async function mitKnopf(knopf: HTMLButtonElement, f: () => Promise<void>): Promise<void> {
  if (knopf.disabled) return;
  knopf.disabled = true;
  try {
    await f();
  } catch (e) {
    fehler(e);
  } finally {
    knopf.disabled = false;
  }
}

/** ISO → „hh:mm“ für <input type="time"> (Ortszeit) */
function alsUhrzeitFeld(iso: string): string {
  const t = uhrzeit(iso);
  return t ? `${t.slice(0, 2)}:${t.slice(2)}` : '';
}

/** Dauer in ms als „m:ss“ bzw. „h:mm:ss“ */
function dauer(ms: number): string {
  const s = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const z = (n: number): string => String(n).padStart(2, '0');
  return h ? `${h}:${z(m)}:${z(s % 60)}` : `${m}:${z(s % 60)}`;
}

const AKTIV_SCHLUESSEL = 'tz-atemschutz-aktiv';
const LETZTE_PERSON = 'tz-atemschutz-verantwortlich';

// ---------- Zustand ----------

let aktiv: Ueberwachung;
let renderLauf = 0;

const kopfFeld = {
  datum: $<HTMLInputElement>('f-datum'),
  einsatzstelle: $<HTMLInputElement>('f-einsatzstelle'),
  verantwortlich: $<HTMLInputElement>('f-verantwortlich'),
  lage: $<HTMLTextAreaElement>('f-lage'),
};

function truppVon(id: string | undefined): Trupp | undefined {
  return aktiv.trupps.find((t) => t.id === id);
}

function speichern(): void {
  speicher.speichere(aktiv);
  listeRendern();
  teilenVorbereiten();
}

// ---------- Liste ----------

function listeRendern(): void {
  const ul = $('ueberwachungen');
  const liste = speicher.alle().sort((a, b) => (b.geaendert ?? b.erstellt).localeCompare(a.geaendert ?? a.erstellt));
  ul.innerHTML = '';
  if (!liste.length) ul.innerHTML = '<li class="leer">Noch keine Überwachungen.</li>';
  for (const u of liste) {
    const li = document.createElement('li');
    const zu = abgeschlossen(u);
    const imEinsatz = u.trupps.filter((t) => truppStand(t) === 'einsatz').length;
    const stand = zu ? 'Abgeschlossen' : imEinsatz ? `${imEinsatz} im Einsatz` : 'Laufend';
    const belegt = u.trupps.filter(truppBelegt).length;
    li.innerHTML = `<button class="eintrag-liste${u.id === aktiv.id ? ' aktiv' : ''}">
        <span class="liste-symbol${zu ? ' zu' : imEinsatz ? ' einsatz' : ''}">ASÜ</span>
        <span class="liste-text"><strong>${esc(bezeichnung(u))}</strong>
        <small>${datumText(u.datum) || '–'} · ${belegt} ${belegt === 1 ? 'Trupp' : 'Trupps'} · ${stand}</small></span>
      </button>`;
    li.querySelector('button')?.addEventListener('click', () => {
      laden(u.id);
      document.body.classList.remove('liste-offen');
    });
    ul.appendChild(li);
  }
}

// ---------- Laden / Anzeigen ----------

function laden(id: string): void {
  const u = speicher.hole(id);
  if (!u) return;
  aktiv = u;
  localStorage.setItem(AKTIV_SCHLUESSEL, id);
  render();
}

const PERSON_TEXT = ['Truppführer/in', 'Helfer/in', 'Helfer/in', 'Helfer/in'];

function truppHtml(t: Trupp, fest: boolean): string {
  const ro = fest ? ' disabled' : '';
  const personen = t.personen
    .map(
      (p: Person, i: number) => `<div class="person-zeile">
        <span class="person-rolle">${PERSON_TEXT[i]}</span>
        <input data-p="${i}" data-k="name" value="${esc(p.name)}" placeholder="Name" autocomplete="off"${ro}>
        <input data-p="${i}" data-k="ov" value="${esc(p.ov)}" placeholder="OV" autocomplete="off" class="ov"${ro}>
        <input data-p="${i}" data-k="pa" value="${esc(p.pa)}" placeholder="PA-Nr." autocomplete="off" class="pa"${ro}>
      </div>`
    )
    .join('');
  const punkte = PUNKTE.map(
    (p) => `<div class="punkt" data-punkt="${p}">
        <div class="punkt-kopf"><strong>${PUNKT_TEXT[p]}</strong><small>${PUNKT_MINUTEN[p]} min</small></div>
        <label class="druck"><input data-druck value="${esc(t.m[p].druck)}" inputmode="numeric" placeholder="Druck" aria-label="${PUNKT_TEXT[p]} Druck in bar"${ro}><span>bar</span></label>
        <input type="time" data-zeit value="${alsUhrzeitFeld(t.m[p].zeit)}" aria-label="${PUNKT_TEXT[p]} Uhrzeit"${ro}>
        <button class="knopf klein primaer" data-jetzt type="button"${fest ? ' hidden' : ''}>Jetzt</button>
        <small class="punkt-info" data-info></small>
      </div>`
  ).join('');
  const zr = (art: 'ziel' | 'rueckzug', text: string): string => `<div class="punkt punkt-zr" data-zr="${art}">
      <div class="punkt-kopf"><strong>${text}</strong><small>Uhrzeit</small></div>
      <input type="time" data-zeit value="${alsUhrzeitFeld(t[art])}" aria-label="${text} Uhrzeit"${ro}>
      <button class="knopf klein" data-jetzt type="button"${fest ? ' hidden' : ''}>Jetzt</button>
    </div>`;
  return `<section class="karte trupp${t.art === 'sicherheit' ? ' sicherheit' : ''}" data-id="${t.id}">
    <div class="trupp-kopf">
      <span class="trupp-band" data-name>${esc(truppName(aktiv, t))}</span>
      <input class="funkruf" data-f="funkruf" value="${esc(t.funkruf)}" placeholder="Funkrufname" aria-label="Funkrufname" autocomplete="off"${ro}>
      <span class="marke grau" data-stand></span>
      <span class="laufzeit" data-lauf title="Laufzeit seit Anschließen"></span>
      <span class="naechst" data-naechst></span>
      <span class="trupp-werkzeug"${fest ? ' hidden' : ''}>
        <button class="knopf-flach" data-akt="hoch" type="button" title="nach oben">▲</button>
        <button class="knopf-flach" data-akt="runter" type="button" title="nach unten">▼</button>
        <button class="knopf-flach gefahr" data-akt="weg" type="button" title="Trupp entfernen">✕</button>
      </span>
    </div>
    <div class="personen">${personen}</div>
    <div class="ueberw">${punkte}</div>
    <div class="info">
      <label class="feld feld-breit">Bemerkung
        <textarea data-f="bemerkung" rows="2" placeholder="z. B. Leine 1, rechte Hand, Haustür"${ro}>${esc(t.bemerkung)}</textarea>
      </label>
      ${zr('ziel', 'Einsatzziel')}
      ${zr('rueckzug', 'Rückzug')}
    </div>
    <details class="zusatz"${t.auftrag || t.gefahrstoffe || t.geraet ? ' open' : ''}>
      <summary>Zusatzangaben: Auftrag, Gefahrstoffe, Geräteart <small>(optional)</small></summary>
      <div class="feldreihe">
        <label class="feld feld-breit">Auftrag
          <textarea data-f="auftrag" rows="2"${ro}>${esc(t.auftrag)}</textarea>
        </label>
      </div>
      <div class="feldreihe">
        <label class="feld feld-breit">Gefahrstoffe
          <input data-f="gefahrstoffe" value="${esc(t.gefahrstoffe)}" autocomplete="off"${ro}>
        </label>
        <label class="feld feld-breit">Geräteart
          <input data-f="geraet" value="${esc(t.geraet)}" autocomplete="off" placeholder="z. B. PA, Flasche 6,8 l / 300 bar"${ro}>
        </label>
      </div>
    </details>
  </section>`;
}

function render(): void {
  const u = aktiv;
  const fest = abgeschlossen(u);

  const werte: [HTMLInputElement | HTMLTextAreaElement, string][] = [
    [kopfFeld.datum, u.datum],
    [kopfFeld.einsatzstelle, u.einsatzstelle],
    [kopfFeld.verantwortlich, u.verantwortlich],
    [kopfFeld.lage, u.lage],
  ];
  for (const [f, w] of werte) {
    if (document.activeElement !== f) f.value = w;
    f.disabled = fest;
  }
  if (u.lage || u.skizze) $<HTMLDetailsElement>('kopf-zusatz').open = true;
  skizzeAnzeigen();

  const sig = $('sig-anzeige');
  sig.hidden = !u.sig;
  sig.innerHTML = u.sig
    ? u.sig.bild
      ? `<small>Unterschrift Verantwortliche/r:</small><img src="${esc(u.sig.bild)}" alt="Unterschrift">`
      : '<small>Die Unterschrift liegt auf diesem Gerät nicht vor (per QR-Code eingelesen) – mit der PDF weitergeben.</small>'
    : '';

  $('trupps').innerHTML = u.trupps.map((t) => truppHtml(t, fest)).join('');
  $('aktionen-trupps').hidden = fest;
  $('aktionen-abschluss').hidden = fest;
  $('herkunft').hidden = !u.eingelesen;

  $<HTMLButtonElement>('btn-etb').disabled = !fest;
  etbTitel();
  void pruefungAnzeigen(++renderLauf);
  statusAktualisieren();
  teilenVorbereiten();
  listeRendern();
}

function skizzeAnzeigen(): void {
  const u = aktiv;
  const fest = abgeschlossen(u);
  const v = $('skizze-vorschau');
  v.hidden = !u.skizze;
  v.innerHTML = u.skizze
    ? u.skizze.bild
      ? `<img src="${esc(u.skizze.bild)}" alt="Skizze">`
      : '<small>Die Skizze liegt auf diesem Gerät nicht vor (per Link/QR-Code eingelesen).</small>'
    : '';
  $('btn-skizze-zeichnen').hidden = fest;
  $('lbl-skizze-bild').hidden = fest;
  $('btn-skizze-weg').hidden = fest || !u.skizze;
}

async function pruefungAnzeigen(lauf: number): Promise<void> {
  const el = $('pruef');
  if (!abgeschlossen(aktiv)) {
    el.hidden = true;
    return;
  }
  try {
    const r = await pruefen(aktiv);
    if (lauf !== renderLauf) return;
    el.hidden = false;
    el.textContent = r.ok ? '✓ Prüfsumme in Ordnung' : `⚠ ${r.grund}`;
    el.className = r.ok ? 'marke' : 'marke warn';
    el.title = `Prüfsumme ${aktiv.h}`;
  } catch (e) {
    el.hidden = false;
    el.textContent = '⚠ ' + (e instanceof Error ? e.message : String(e));
    el.className = 'marke warn';
  }
}

// ---------- Laufzeit, Fälligkeit, Erinnerung ----------

/** bereits gemeldete Fälligkeiten (Überwachung:Trupp:Punkt) – jede wird nur einmal mit Ton gemeldet */
const gemeldet = new Set<string>();

/** Aktualisiert Stand, Laufzeit und Fälligkeiten aller Trupps (jede Sekunde und nach Änderungen). */
function statusAktualisieren(jetzt = new Date()): void {
  const u = aktiv;
  const fest = abgeschlossen(u);
  const st = $('stand');
  const imEinsatz = u.trupps.filter((t) => truppStand(t) === 'einsatz').length;
  st.textContent = fest ? `Abgeschlossen ${taktisch(u.abgeschlossen)}` : imEinsatz ? `Laufend – ${imEinsatz} im Einsatz` : 'Laufend';
  st.className = 'marke' + (fest ? ' ende' : imEinsatz ? ' ersetzt' : ' grau');

  const alarme: { t: Trupp; punkt: Punkt; seit: number }[] = [];
  for (const karte of document.querySelectorAll<HTMLElement>('#trupps .trupp')) {
    const t = truppVon(karte.dataset.id);
    if (!t) continue;
    const ts = truppStand(t);
    const standEl = karte.querySelector<HTMLElement>('[data-stand]');
    if (standEl) {
      standEl.textContent = TRUPP_STAND_TEXT[ts];
      standEl.className = 'marke' + (ts === 'einsatz' ? ' ersetzt' : ts === 'zurueck' ? ' ende' : ' grau');
    }
    const lz = laufzeit(t, jetzt);
    const laufEl = karte.querySelector<HTMLElement>('[data-lauf]');
    if (laufEl) laufEl.textContent = lz == null ? '' : `⏱ ${dauer(lz)}`;
    const offen = fest ? [] : offenePunkte(t, jetzt);
    const naechst = karte.querySelector<HTMLElement>('[data-naechst]');
    const erster = offen[0];
    if (naechst) {
      naechst.textContent = erster ? (erster.rest <= 0 ? `${PUNKT_TEXT[erster.punkt]} fällig seit ${dauer(erster.rest)}` : `${PUNKT_TEXT[erster.punkt]} in ${dauer(erster.rest)}`) : '';
      naechst.classList.toggle('faellig', !!erster && erster.rest <= 0);
    }
    karte.classList.toggle('im-einsatz', ts === 'einsatz');
    karte.classList.toggle('alarm-trupp', offen.some((f) => f.rest <= 0));
    for (const zelle of karte.querySelectorAll<HTMLElement>('.punkt[data-punkt]')) {
      const p = zelle.dataset.punkt as Punkt;
      const f = offen.find((x) => x.punkt === p);
      const erfasst = !!t.m[p].zeit;
      zelle.classList.toggle('faellig', !!f && f.rest <= 0);
      zelle.classList.toggle('erfasst', erfasst);
      const info = zelle.querySelector<HTMLElement>('[data-info]');
      if (info) info.textContent = f ? (f.rest <= 0 ? 'fällig!' : `fällig ${uhrzeit(f.zeit)}`) : '';
      const jetztBtn = zelle.querySelector<HTMLButtonElement>('[data-jetzt]');
      if (jetztBtn) jetztBtn.hidden = fest || erfasst;
      if (f && f.rest <= 0) alarme.push({ t, punkt: p, seit: -f.rest });
    }
    for (const zelle of karte.querySelectorAll<HTMLElement>('.punkt[data-zr]')) {
      const art = zelle.dataset.zr as 'ziel' | 'rueckzug';
      zelle.classList.toggle('erfasst', !!t[art]);
      const jetztBtn = zelle.querySelector<HTMLButtonElement>('[data-jetzt]');
      if (jetztBtn) jetztBtn.hidden = fest || !!t[art] || !t.m.anschluss.zeit || !!t.m.ende.zeit;
    }
  }

  // Alarmleiste und neue Fälligkeiten melden
  const leiste = $('alarm');
  leiste.hidden = !alarme.length;
  leiste.innerHTML = alarme
    .map((a) => `<button type="button" data-ziel="${a.t.id}">⚠ <strong>${esc(truppBezeichnung(u, a.t))}</strong>: ${PUNKT_TEXT[a.punkt]} fällig seit ${dauer(a.seit)} – Druck abfragen</button>`)
    .join('');
  const neu = alarme.filter((a) => !gemeldet.has(`${u.id}:${a.t.id}:${a.punkt}`));
  for (const a of neu) gemeldet.add(`${u.id}:${a.t.id}:${a.punkt}`);
  if (neu.length) {
    erinnern();
    melden(neu.map((a) => `${truppBezeichnung(u, a.t)}: ${PUNKT_TEXT[a.punkt]} fällig`).join(' · '), 8000);
  }
  document.title = (alarme.length ? '⚠ ' : '') + 'Atemschutzüberwachung – TZ-App';
  wachHalten(!fest && imEinsatz > 0);
}


let audio: AudioContext | null = null;
/** Audio muss nach einer Nutzeraktion freigegeben werden – beim ersten Tippen erledigt. */
function audioFreigeben(): void {
  if (audio) return;
  try {
    audio = new AudioContext();
  } catch {
    audio = null;
  }
}
document.addEventListener('pointerdown', audioFreigeben, { once: true });

function erinnern(): void {
  if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]);
  const a = audio;
  if (!a) return;
  void a.resume().then(() => {
    for (let i = 0; i < 3; i++) {
      const o = a.createOscillator();
      const g = a.createGain();
      o.type = 'square';
      o.frequency.value = 880;
      g.gain.value = 0.12;
      o.connect(g).connect(a.destination);
      const t0 = a.currentTime + i * 0.3;
      o.start(t0);
      o.stop(t0 + 0.18);
    }
  });
}

// Bildschirm anlassen, solange ein Trupp im Einsatz ist (sofern der Browser das kann)
let wachSperre: WakeLockSentinel | null = null;
let wachGewuenscht = false;
function wachHalten(an: boolean): void {
  wachGewuenscht = an;
  if (!('wakeLock' in navigator)) return;
  if (an && !wachSperre && document.visibilityState === 'visible') {
    navigator.wakeLock
      .request('screen')
      .then((s) => {
        wachSperre = s;
        s.addEventListener('release', () => (wachSperre = null));
      })
      .catch(() => undefined);
  } else if (!an && wachSperre) {
    void wachSperre.release();
    wachSperre = null;
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    wachSperre = null;
    wachHalten(wachGewuenscht);
    statusAktualisieren();
  }
});

$('alarm').addEventListener('click', (ev) => {
  const ziel = (ev.target as HTMLElement).closest<HTMLElement>('[data-ziel]')?.dataset.ziel;
  if (ziel) document.querySelector(`.trupp[data-id="${ziel}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

// ---------- Bearbeiten (nur laufende Überwachung) ----------

function aendern(f: (u: Ueberwachung) => void): void {
  if (abgeschlossen(aktiv)) return;
  f(aktiv);
  speichern();
  statusAktualisieren();
}

kopfFeld.datum.addEventListener('change', () => aendern((u) => (u.datum = kopfFeld.datum.value)));
kopfFeld.einsatzstelle.addEventListener('input', () => aendern((u) => (u.einsatzstelle = kopfFeld.einsatzstelle.value)));
kopfFeld.verantwortlich.addEventListener('input', () => aendern((u) => (u.verantwortlich = kopfFeld.verantwortlich.value)));
kopfFeld.lage.addEventListener('input', () => aendern((u) => (u.lage = kopfFeld.lage.value)));

const truppsEl = $('trupps');

truppsEl.addEventListener('input', (ev) => {
  const el = ev.target as HTMLInputElement | HTMLTextAreaElement;
  const t = truppVon(el.closest<HTMLElement>('.trupp')?.dataset.id);
  if (!t) return;
  const f = el.dataset.f as 'funkruf' | 'bemerkung' | 'auftrag' | 'gefahrstoffe' | 'geraet' | undefined;
  if (f) aendern(() => (t[f] = el.value));
  else if (el.dataset.p != null && el.dataset.k) {
    const p = t.personen[Number(el.dataset.p)];
    const k = el.dataset.k as keyof Person;
    if (p) aendern(() => (p[k] = el.value));
  }
});

truppsEl.addEventListener('change', (ev) => {
  const el = ev.target as HTMLInputElement;
  const t = truppVon(el.closest<HTMLElement>('.trupp')?.dataset.id);
  if (!t) return;
  const zelle = el.closest<HTMLElement>('.punkt');
  const p = zelle?.dataset.punkt as Punkt | undefined;
  const zr = zelle?.dataset.zr as 'ziel' | 'rueckzug' | undefined;
  if ('druck' in el.dataset && p) {
    try {
      const d = druckPruefen(el.value);
      aendern(() => (t.m[p].druck = d));
      el.value = d;
    } catch (e) {
      el.value = t.m[p].druck;
      fehler(e);
    }
  } else if ('zeit' in el.dataset) {
    const iso = el.value ? zeitAusUhrzeit(el.value, bezugszeit(aktiv, t)) : '';
    aendern(() => {
      if (p) t.m[p].zeit = iso;
      else if (zr) t[zr] = iso;
    });
    if (iso) el.title = klartext(iso);
  }
});

truppsEl.addEventListener('click', (ev) => {
  const knopf = (ev.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!knopf) return;
  const karte = knopf.closest<HTMLElement>('.trupp');
  const t = truppVon(karte?.dataset.id);
  if (!t || abgeschlossen(aktiv)) return;
  const zelle = knopf.closest<HTMLElement>('.punkt');
  if ('jetzt' in knopf.dataset && zelle) {
    const druckFeld = zelle.querySelector<HTMLInputElement>('[data-druck]');
    if (zelle.dataset.punkt) messenOeffnen(t, { punkt: zelle.dataset.punkt as Punkt }, druckFeld?.value ?? '');
    else if (zelle.dataset.zr) messenOeffnen(t, { zr: zelle.dataset.zr as 'ziel' | 'rueckzug' }, '');
    return;
  }
  const i = aktiv.trupps.indexOf(t);
  switch (knopf.dataset.akt) {
    case 'hoch':
    case 'runter': {
      const j = knopf.dataset.akt === 'hoch' ? i - 1 : i + 1;
      const anderer = aktiv.trupps[j];
      if (!anderer) return;
      aktiv.trupps[j] = t;
      aktiv.trupps[i] = anderer;
      speichern();
      render();
      document.querySelector(`.trupp[data-id="${t.id}"]`)?.scrollIntoView({ block: 'nearest' });
      break;
    }
    case 'weg':
      if (truppBelegt(t) && !confirm(`${truppBezeichnung(aktiv, t)} mit allen Angaben entfernen?`)) return;
      aktiv.trupps.splice(i, 1);
      speichern();
      render();
      melden('Trupp entfernt.');
      break;
  }
});

function truppHinzu(art: TruppArt): void {
  if (abgeschlossen(aktiv)) return;
  const t = neuerTrupp(art, speicher.neueId());
  // Sicherheitstrupps stehen am Ende, neue Trupps davor
  const ersterSt = aktiv.trupps.findIndex((x) => x.art === 'sicherheit');
  if (art === 'trupp' && ersterSt >= 0) aktiv.trupps.splice(ersterSt, 0, t);
  else aktiv.trupps.push(t);
  speichern();
  render();
  const karte = document.querySelector<HTMLElement>(`.trupp[data-id="${t.id}"]`);
  karte?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  karte?.querySelector<HTMLInputElement>('.funkruf')?.focus({ preventScroll: true });
}
$('btn-trupp-neu').addEventListener('click', () => truppHinzu('trupp'));
$('btn-st-neu').addEventListener('click', () => truppHinzu('sicherheit'));

// ---------- Druck und Uhrzeit erfassen („Jetzt“) ----------

let messung: { truppId: string; punkt?: Punkt; zr?: 'ziel' | 'rueckzug'; zeit: Date } | null = null;
const msDruck = $<HTMLInputElement>('ms-druck');

function messenOeffnen(t: Trupp, was: { punkt?: Punkt; zr?: 'ziel' | 'rueckzug' }, druck: string): void {
  const zeit = new Date();
  messung = { truppId: t.id, ...was, zeit };
  const name = was.punkt ? PUNKT_TEXT[was.punkt] : was.zr === 'ziel' ? 'Einsatzziel erreicht' : 'Rückzug angetreten';
  $('ms-titel').textContent = name;
  $('ms-trupp').textContent = truppBezeichnung(aktiv, t);
  $('ms-zeit').textContent = `${uhrzeit(zeit)} (${taktisch(zeit)})`;
  $('ms-hinweis').textContent = was.punkt
    ? 'Druck des Trupps eintragen (bei mehreren Geräten den niedrigsten).'
    : 'Druck freiwillig – er wird in der Bemerkung vermerkt (z. B. „Einsatzziel 230 bar“).';
  msDruck.value = druck;
  $<HTMLDialogElement>('dlg-messen').showModal();
  msDruck.focus();
  msDruck.select();
}

function messenAusfuehren(): void {
  if (!messung) return;
  const t = truppVon(messung.truppId);
  if (!t) return;
  if (messung.punkt) messen(t, messung.punkt, msDruck.value, messung.zeit);
  else if (messung.zr) zielOderRueckzug(t, messung.zr, msDruck.value, messung.zeit);
  const p = messung.punkt;
  messung = null;
  $<HTMLDialogElement>('dlg-messen').close();
  speichern();
  render();
  if (p === 'anschluss') melden(`${truppBezeichnung(aktiv, t)} angeschlossen – Laufzeit läuft, 1/3 fällig um ${uhrzeit(new Date(new Date(t.m.anschluss.zeit).getTime() + 10 * 60_000))}.`, 6000);
  if (p === 'ende') melden(`${truppBezeichnung(aktiv, t)}: Ende eingetragen (Laufzeit ${dauer(laufzeit(t) ?? 0)}).`, 6000);
}

$('ms-ok').addEventListener('click', () => {
  try {
    messenAusfuehren();
  } catch (e) {
    fehler(e);
  }
});
msDruck.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') {
    ev.preventDefault();
    $('ms-ok').click();
  }
});
$('ms-abbrechen').addEventListener('click', () => $<HTMLDialogElement>('dlg-messen').close());

// ---------- Skizze ----------

const skizzePad = new Unterschriftenfeld($<HTMLCanvasElement>('sk-canvas'));

async function skizzeSetzen(bild: string): Promise<void> {
  const h = await sha256(bild);
  aendern((u) => (u.skizze = { bild, bildH: h }));
  skizzeAnzeigen();
}

$('btn-skizze-zeichnen').addEventListener('click', () => {
  $<HTMLDialogElement>('dlg-skizze').showModal();
  requestAnimationFrame(() => skizzePad.vorbereiten());
});
$('sk-leeren').addEventListener('click', () => skizzePad.loeschen());
$('sk-abbrechen').addEventListener('click', () => $<HTMLDialogElement>('dlg-skizze').close());
const btnSkOk = $<HTMLButtonElement>('sk-ok');
btnSkOk.addEventListener('click', () =>
  void mitKnopf(btnSkOk, async () => {
    const png = skizzePad.alsPng(1600, 1200);
    if (!png) throw new Error('Die Skizze ist leer.');
    await skizzeSetzen(png);
    $<HTMLDialogElement>('dlg-skizze').close();
    melden('Skizze übernommen.');
  })
);

/** Bild auf höchstens 1600 px Kantenlänge verkleinern (JPEG) */
async function bildVerkleinern(datei: File): Promise<string> {
  const bmp = await createImageBitmap(datei);
  const f = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * f);
  c.height = Math.round(bmp.height * f);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas wird nicht unterstützt.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c.toDataURL('image/jpeg', 0.85);
}

$<HTMLInputElement>('f-skizze').addEventListener('change', (ev) => {
  const input = ev.target as HTMLInputElement;
  const datei = input.files?.[0];
  input.value = '';
  if (!datei) return;
  bildVerkleinern(datei)
    .then(skizzeSetzen)
    .then(() => melden('Bild als Skizze übernommen.'))
    .catch(() => fehler(new Error('Das Bild konnte nicht gelesen werden.')));
});
$('btn-skizze-weg').addEventListener('click', () => {
  if (!confirm('Skizze entfernen?')) return;
  aendern((u) => delete u.skizze);
  skizzeAnzeigen();
});

// ---------- Abschluss ----------

const pad = new Unterschriftenfeld($<HTMLCanvasElement>('ab-sig'));

$('btn-abschliessen').addEventListener('click', () => {
  const f = abschlussHindernisse(aktiv);
  if (f.length) {
    fehler(new Error(`Abschließen noch nicht möglich: ${f.join('; ')}.`));
    return;
  }
  $<HTMLDialogElement>('dlg-abschluss').showModal();
  requestAnimationFrame(() => pad.vorbereiten());
});
$('ab-abbrechen').addEventListener('click', () => $<HTMLDialogElement>('dlg-abschluss').close());
$('ab-sig-leeren').addEventListener('click', () => pad.loeschen());
const btnAbOk = $<HTMLButtonElement>('ab-ok');
btnAbOk.addEventListener('click', () =>
  void mitKnopf(btnAbOk, async () => {
    const kopie: Ueberwachung = structuredClone(aktiv);
    await abschliessen(kopie, pad.alsPng() ?? undefined);
    aktiv = kopie;
    speicher.speichere(aktiv);
    if (aktiv.verantwortlich) localStorage.setItem(LETZTE_PERSON, aktiv.verantwortlich);
    $<HTMLDialogElement>('dlg-abschluss').close();
    render();
    melden(`Überwachung abgeschlossen (${taktisch(aktiv.abgeschlossen)}) – jetzt PDF weitergeben oder an das ETB übergeben.`, 7000);
  })
);

// ---------- PDF ----------

async function pdfBlob(u = aktiv): Promise<Blob> {
  const r = await pdfErzeugen(u);
  return new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

// Teilen über das Teilen-Menü des Geräts (Web Share API): navigator.share() muss unmittelbar aus dem Klick
// heraus aufgerufen werden – deshalb wird die PDF vorab im Hintergrund erzeugt.
const teilenMoeglich = typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
const pdfTeilbar = ((): boolean => {
  if (!teilenMoeglich) return false;
  try {
    return navigator.canShare({ files: [new File(['%PDF'], 'test.pdf', { type: 'application/pdf' })] });
  } catch {
    return false;
  }
})();

const standSchluessel = (u: Ueberwachung): string => `${u.id}:${u.geaendert ?? ''}:${u.h}`;
let fertigePdf: { schluessel: string; blob: Blob } | null = null;
let teilenZeit = 0;

function teilenVorbereiten(): void {
  if (!pdfTeilbar) return;
  clearTimeout(teilenZeit);
  teilenZeit = window.setTimeout(() => {
    const u = aktiv;
    const schluessel = standSchluessel(u);
    if (fertigePdf?.schluessel === schluessel) return;
    pdfBlob(u)
      .then((blob) => {
        if (standSchluessel(aktiv) === schluessel) fertigePdf = { schluessel, blob };
      })
      .catch(() => undefined);
  }, 600);
}

function pdfTeilen(): Promise<void> {
  const bereit = fertigePdf?.schluessel === standSchluessel(aktiv) ? fertigePdf.blob : null;
  if (bereit) {
    const datei = new File([bereit], dateiName(aktiv, '.pdf'), { type: 'application/pdf' });
    // ohne vorheriges await – sonst verfällt die Nutzeraktion
    return navigator.share({ files: [datei], title: `Atemschutzüberwachung ${bezeichnung(aktiv)}` }).catch((e: unknown) => {
      if ((e as Error).name === 'AbortError') return;
      herunterladen(bereit, dateiName(aktiv, '.pdf'));
      melden('Teilen wurde vom Browser abgelehnt – PDF gespeichert.', 6000);
    });
  }
  return pdfBlob().then((blob) => {
    herunterladen(blob, dateiName(aktiv, '.pdf'));
    melden('Die PDF war noch nicht fertig vorbereitet – sie wurde gespeichert.', 6000);
  });
}

// ---------- Link & QR ----------

let qrCodes: string[] = [];
let qrIndex = 0;

function qrZeigen(): void {
  $('qr').innerHTML = qrSvg(qrCodes[qrIndex] ?? '');
  $('qr-blaettern').hidden = qrCodes.length < 2;
  $('qr-stand').textContent = `Code ${qrIndex + 1} von ${qrCodes.length}`;
}

function teilenOeffnen(): void {
  qrCodes = qrInhalte(aktiv);
  qrIndex = 0;
  $<HTMLTextAreaElement>('link').value = linkFuer(aktiv);
  const teile = [qrCodes.length > 1 ? `QR-Code: verteilt auf ${qrCodes.length} Codes – alle nacheinander einlesen.` : 'QR-Code: die ganze Überwachung in einem Code.'];
  if (!abgeschlossen(aktiv)) teile.push('Stand jetzt – spätere Eingaben bitte erneut weitergeben.');
  if (aktiv.sig?.bild) teile.push('Die Unterschrift ist nur im Link und in der PDF enthalten, nicht im QR-Code.');
  if (aktiv.skizze) teile.push('Die Skizze ist nur in der PDF enthalten.');
  $('teilen-umfang').textContent = teile.join(' ');
  qrZeigen();
  $<HTMLDialogElement>('dlg-teilen').showModal();
}

// ---------- Einlesen (Link, QR-Code, Datei) ----------

function uebernehmen(ein: Ueberwachung): string {
  const hier = speicher.hole(ein.id);
  const r = zusammenfuehren(hier, ein, speicher.neueId);
  const u = r.ueberwachung;
  if (r.art === 'neu' || r.art === 'abweichend' || hier?.eingelesen) u.eingelesen = true;
  else delete u.eingelesen;
  if (r.art !== 'gleich') speicher.speichere(u);
  laden(u.id);
  const name = bezeichnung(u);
  switch (r.art) {
    case 'neu':
      return `Überwachung „${name}“ eingelesen.`;
    case 'ergaenzt':
      return `Überwachung „${name}“ aktualisiert.`;
    case 'gleich':
      return `Überwachung „${name}“ ist auf diesem Gerät bereits aktuell.`;
    case 'abweichend':
      return `Überwachung „${name}“ weicht von der Fassung auf diesem Gerät ab – als eigene Überwachung abgelegt.`;
  }
}

async function dateiEinlesen(datei: File): Promise<void> {
  const bytes = new Uint8Array(await datei.arrayBuffer());
  const istPdf = datei.type === 'application/pdf' || /\.pdf$/i.test(datei.name) || new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';
  let text: string | null;
  if (istPdf) {
    text = await datenAuslesen(bytes, PDF_DATEN_ATEMSCHUTZ);
    if (!text) throw new Error('Diese PDF enthält keine Daten einer Atemschutzüberwachung (nur PDFs aus dieser App lassen sich einlesen).');
  } else text = new TextDecoder().decode(bytes);
  const liste = dateiLesen(text);
  const texte = liste.map(uebernehmen);
  melden(liste.length > 1 ? `${liste.length} Überwachungen eingelesen.` : (texte[0] ?? ''), 7000);
}

// ---------- QR-Code einlesen ----------

const sammler = new TeileSammler();
const gefunden = new Map<string, Ueberwachung>();
const teilStand = new Map<string, string>();
const leser = new KameraLeser($<HTMLVideoElement>('qrl-video'), (t) => codeVerarbeiten(t));
let letzterCode = '';

function qrlStatus(text: string, istFehler = false): void {
  const s = $('qrl-status');
  s.textContent = text;
  s.classList.toggle('fehler', istFehler);
}

function qrlListe(): void {
  const ul = $('qrl-liste');
  ul.innerHTML = '';
  for (const [, t] of teilStand) ul.insertAdjacentHTML('beforeend', `<li>▦ <span>${esc(t)}</span></li>`);
  for (const u of gefunden.values()) ul.insertAdjacentHTML('beforeend', `<li>✓ <span>${esc(bezeichnung(u))}</span></li>`);
  $<HTMLButtonElement>('qrl-uebernehmen').disabled = !gefunden.size;
}

function teilAufnehmen(t: Teil): void {
  const r = sammler.hinzu(t);
  if (r.ueberwachung) {
    teilStand.delete(t.kennung);
    gefunden.set(r.ueberwachung.id, r.ueberwachung);
    qrlStatus(`Alle ${r.n} Codes gelesen: ${bezeichnung(r.ueberwachung)}.`);
    if (leser.aktiv) leserStoppen();
  } else {
    teilStand.set(t.kennung, `Mehrteiliger Code: ${r.vorhanden} von ${r.n} gelesen`);
    qrlStatus(`Code ${t.i} von ${t.n} gelesen – weiter mit dem nächsten.`);
  }
  qrlListe();
}

function codeVerarbeiten(text: string): void {
  if (text === letzterCode) return;
  letzterCode = text;
  try {
    const g = lesen(text);
    if (g.art === 'ueberwachung') {
      gefunden.set(g.ueberwachung.id, g.ueberwachung);
      qrlStatus(`Gelesen: ${bezeichnung(g.ueberwachung)}.`);
      if (leser.aktiv) leserStoppen();
      qrlListe();
    } else teilAufnehmen(g.teil);
  } catch {
    qrlStatus('Kein Code der Atemschutzüberwachung.', true);
  }
}

function leserStoppen(): void {
  leser.stoppen();
  $('qrl-kamera').hidden = true;
  $('qrl-kamera-btn').textContent = '📷 Kamera starten';
}

function qrLesenOeffnen(): void {
  gefunden.clear();
  teilStand.clear();
  letzterCode = '';
  qrlStatus('');
  qrlListe();
  $('qrl-kamera-btn').hidden = !kameraVerfuegbar();
  $<HTMLDialogElement>('dlg-qr-lesen').showModal();
}

// ---------- Neue Überwachung ----------

function istLeer(u: Ueberwachung): boolean {
  return !abgeschlossen(u) && !u.einsatzstelle.trim() && !u.lage.trim() && !u.skizze && !u.trupps.some(truppBelegt);
}

function neueUeberwachung(): void {
  if (istLeer(aktiv)) {
    kopfFeld.einsatzstelle.focus();
    return;
  }
  const u = speicher.leer();
  u.verantwortlich = localStorage.getItem(LETZTE_PERSON) ?? '';
  speicher.speichere(u);
  laden(u.id);
  kopfFeld.einsatzstelle.focus();
}

// ---------- Ereignisse ----------

$('btn-liste').addEventListener('click', () => document.body.classList.toggle('liste-offen'));
$('btn-neu').addEventListener('click', neueUeberwachung);

const btnPdf = $<HTMLButtonElement>('btn-pdf');
btnPdf.addEventListener('click', () => void mitKnopf(btnPdf, async () => herunterladen(await pdfBlob(), dateiName(aktiv, '.pdf'))));
const btnDrucken = $<HTMLButtonElement>('btn-drucken');
btnDrucken.addEventListener('click', () => {
  // Fenster sofort öffnen (sonst blockiert der Browser das Pop-up), PDF danach hineinladen
  const w = window.open('', '_blank');
  void mitKnopf(btnDrucken, async () => {
    try {
      const blob = await pdfBlob();
      const url = URL.createObjectURL(blob);
      if (w) w.location.href = url;
      else herunterladen(blob, dateiName(aktiv, '.pdf'));
      setTimeout(() => URL.revokeObjectURL(url), 120_000);
    } catch (e) {
      w?.close();
      throw e;
    }
  });
});
const btnPdfTeilen = $<HTMLButtonElement>('btn-pdf-teilen');
btnPdfTeilen.hidden = !pdfTeilbar;
btnPdfTeilen.addEventListener('click', () => void mitKnopf(btnPdfTeilen, pdfTeilen));

$('btn-teilen').addEventListener('click', () => {
  try {
    teilenOeffnen();
  } catch (e) {
    fehler(e);
  }
});
$('qr-zurueck').addEventListener('click', () => {
  qrIndex = (qrIndex - 1 + qrCodes.length) % qrCodes.length;
  qrZeigen();
});
$('qr-weiter').addEventListener('click', () => {
  qrIndex = (qrIndex + 1) % qrCodes.length;
  qrZeigen();
});
$('btn-link-kopieren').addEventListener('click', () => {
  const t = $<HTMLTextAreaElement>('link').value;
  navigator.clipboard.writeText(t).then(
    () => melden('Link kopiert.'),
    () => {
      $<HTMLTextAreaElement>('link').select();
      melden('Bitte den markierten Link kopieren.');
    }
  );
});
const btnLinkTeilen = $<HTMLButtonElement>('btn-link-teilen');
btnLinkTeilen.hidden = !('share' in navigator);
btnLinkTeilen.addEventListener('click', () => {
  navigator.share({ title: `Atemschutzüberwachung ${bezeichnung(aktiv)}`, url: $<HTMLTextAreaElement>('link').value }).catch(() => undefined);
});
const btnQrPng = $<HTMLButtonElement>('btn-qr-png');
btnQrPng.addEventListener('click', () =>
  void mitKnopf(btnQrPng, () =>
    qrPngSpeichern(qrCodes[qrIndex] ?? '', dateiName(aktiv, qrCodes.length > 1 ? `_QR_${qrIndex + 1}von${qrCodes.length}.png` : '_QR.png'))
  )
);
const btnQrPdf = $<HTMLButtonElement>('btn-qr-pdf');
btnQrPdf.addEventListener('click', () =>
  void mitKnopf(btnQrPdf, async () => {
    const bytes = await qrPdf(qrCodes, `Atemschutzüberwachung ${bezeichnung(aktiv)}`);
    herunterladen(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), dateiName(aktiv, '_QR-Codes.pdf'));
  })
);

const btnEtb = $<HTMLButtonElement>('btn-etb');
function etbTitel(): void {
  const n = bruecke.tabs.length;
  btnEtb.title = !abgeschlossen(aktiv)
    ? 'Erst nach dem Abschließen möglich'
    : n
      ? `Einsatztagebuch ist bereits geöffnet${bruecke.tabs[0]?.einsatz ? ` („${bruecke.tabs[0].einsatz}“)` : ''} – die Überwachung geht in diesen Tab.`
      : 'Öffnet das Einsatztagebuch in einem neuen Tab.';
}
const bruecke = new EtbBruecke(etbTitel);

function etbNeuerTab(u: Ueberwachung): void {
  // Fenster direkt im Klick öffnen, sonst blockiert der Browser das Pop-up.
  // Der feste Fenstername sorgt dafür, dass ein von hier geöffneter ETB-Tab wiederverwendet wird.
  const w = window.open(ETB_ADRESSE + '#atemschutz-empfang', ETB_FENSTER);
  if (!w) {
    fehler(new Error('Das Einsatztagebuch konnte nicht geöffnet werden (Pop-up blockiert?). Alternativ die PDF speichern und im ETB über „⛑ Atemschutz übernehmen“ einlesen.'));
    return;
  }
  const pdf = pdfErzeugen(u).then((r) => ({ name: dateiName(u, '.pdf'), bytes: r.bytes }));
  void mitKnopf(btnEtb, async () => {
    melden('Einsatztagebuch wird geöffnet …');
    const r = await anEtbUebergeben(w, pdf);
    melden((r.ok ? '✓ ' : '⚠ ') + r.text, 8000);
  });
}

function etbUebergeben(aufDiesemGeraet = false): void {
  if (!abgeschlossen(aktiv)) {
    fehler(new Error('Bitte die Überwachung zuerst abschließen.'));
    return;
  }
  const u = aktiv;
  // Mit dem Einsatztagebuch auf einem anderen Gerät verbunden (Issue #3)
  if (anderesGeraet.gekoppelt && !aufDiesemGeraet) {
    void mitKnopf(btnEtb, () => anderesGeraet.uebergeben(async () => (await pdfErzeugen(u)).bytes));
    return;
  }
  if (!bruecke.vorhanden) {
    etbNeuerTab(u);
    return;
  }
  // Einsatztagebuch ist bereits in einem Tab geöffnet → dorthin
  void mitKnopf(btnEtb, async () => {
    melden('Überwachung wird an das geöffnete Einsatztagebuch übergeben …');
    const r = await bruecke.senden((await pdfErzeugen(u)).bytes);
    if (r) {
      melden((r.ok ? '✓ ' : '⚠ ') + r.text + (r.ok ? ' Das Einsatztagebuch ist bereits in einem Tab geöffnet – bitte dorthin wechseln.' : ''), 10000);
      return;
    }
    melden('Das Einsatztagebuch ist nicht mehr geöffnet. Bitte noch einmal „→ An ETB übergeben“ tippen – es öffnet sich dann neu.', 8000);
  });
}
const anderesGeraet = etbGeraet({ app: 'atemschutz', melden, lokal: () => etbUebergeben(true) });
btnEtb.addEventListener('click', () => etbUebergeben());

$('btn-loeschen').addEventListener('click', () => {
  $('loeschen-name').textContent = bezeichnung(aktiv);
  $<HTMLDialogElement>('dlg-loeschen').showModal();
});
$('loeschen-abbrechen').addEventListener('click', () => $<HTMLDialogElement>('dlg-loeschen').close());
$('loeschen-sichern').addEventListener('click', () => btnPdf.click());
$('loeschen-ok').addEventListener('click', () => {
  speicher.loesche(aktiv.id);
  $<HTMLDialogElement>('dlg-loeschen').close();
  const rest = speicher.alle();
  const naechste = rest[0] ?? speicher.leer();
  if (!rest.length) speicher.speichere(naechste);
  laden(naechste.id);
  melden('Überwachung gelöscht.');
});

const btnAlle = $<HTMLButtonElement>('btn-alle-sichern');
btnAlle.addEventListener('click', () =>
  void mitKnopf(btnAlle, async () => {
    const blob = new Blob([dateiInhalt(speicher.alle())], { type: 'application/json' });
    herunterladen(blob, `Atemschutzueberwachung_Sicherung_${datumTaktisch(new Date())}.atemschutz.json`);
  })
);
$<HTMLInputElement>('datei-import').addEventListener('change', (ev) => {
  const input = ev.target as HTMLInputElement;
  const datei = input.files?.[0];
  input.value = '';
  if (datei) dateiEinlesen(datei).catch(fehler);
});

$('btn-qr-lesen').addEventListener('click', qrLesenOeffnen);
$('qrl-kamera-btn').addEventListener('click', () => {
  if (leser.aktiv) {
    leserStoppen();
    return;
  }
  $('qrl-kamera').hidden = false;
  $('qrl-kamera-btn').textContent = '■ Kamera stoppen';
  leser.starten().catch((e: unknown) => {
    leserStoppen();
    qrlStatus('Kamera nicht verfügbar: ' + (e instanceof Error ? e.message : String(e)), true);
  });
});
$<HTMLInputElement>('qrl-datei').addEventListener('change', (ev) => {
  const input = ev.target as HTMLInputElement;
  const dateien = [...(input.files ?? [])];
  input.value = '';
  void (async () => {
    for (const d of dateien) {
      const t = await codeAusDatei(d).catch(() => null);
      if (t) codeVerarbeiten(t);
      else qrlStatus(`In „${d.name}“ wurde kein QR-Code gefunden.`, true);
    }
  })();
});

// ---------- Handy als Scanner (PC-Seite) ----------

let empfaenger: Empfaenger | null = null;

function handyStatus(text: string, art: 'ok' | 'fehler' | '' = ''): void {
  const s = $('qrl-handy-status');
  s.textContent = text;
  s.className = 'qrl-status' + (art ? ' ' + art : '');
}

function handyBeenden(): void {
  empfaenger?.beenden();
  empfaenger = null;
  $('qrl-handy').hidden = true;
  $('qrl-handy-btn').hidden = false;
}

async function handyKoppeln(): Promise<void> {
  if (leser.aktiv) leserStoppen();
  $('qrl-handy').hidden = false;
  $('qrl-handy-btn').hidden = true;
  $('qrl-handy-qr').innerHTML = '';
  handyStatus('Verbindung wird vorbereitet …');
  try {
    empfaenger = await empfangen({
      verbunden: (geraet) => handyStatus(`✓ Handy verbunden (${geraet}) – QR-Codes jetzt mit dem Handy scannen.`, 'ok'),
      getrennt: () => handyStatus('Handy getrennt. Zum erneuten Verbinden den Code noch einmal scannen.'),
      fehler: (t) => handyStatus(t, 'fehler'),
      code: (text) => {
        letzterCode = '';
        codeVerarbeiten(text);
        const st = $('qrl-status');
        return { ok: !st.classList.contains('fehler'), text: st.textContent || 'Übertragen.' };
      },
    });
    $('qrl-handy-qr').innerHTML = qrSvg(scannerAdresse(empfaenger.kennung));
    handyStatus('Warte auf das Handy …');
  } catch (e) {
    handyStatus(e instanceof Error ? e.message : String(e), 'fehler');
  }
}

$('qrl-handy-btn').addEventListener('click', () => void handyKoppeln());
$('qrl-handy-ende').addEventListener('click', handyBeenden);

// ---------- Scanner-Modus (Handy-Seite) ----------

let sender: Sender | null = null;
let fsLeser: KameraLeser | null = null;
let fsLetzter = '';

function fsStatus(text: string, art: 'ok' | 'fehler' | '' = ''): void {
  const s = $('fs-status');
  s.textContent = text;
  s.className = 'qrl-status' + (art ? ' ' + art : '');
}

function fsKameraStarten(): void {
  if (!fsLeser || fsLeser.aktiv) return;
  $('fs-kamera').hidden = false;
  $('fs-kamera-btn').hidden = true;
  fsLeser.starten().catch((e: unknown) => {
    $('fs-kamera').hidden = true;
    $('fs-kamera-btn').hidden = false;
    fsStatus('Kamera nicht verfügbar: ' + (e instanceof Error ? e.message : String(e)), 'fehler');
  });
}

function scannerModus(kennung: string): void {
  $<HTMLDialogElement>('dlg-fernscanner').showModal();
  fsLeser = new KameraLeser($<HTMLVideoElement>('fs-video'), (text) => {
    if (text === fsLetzter || !sender) return;
    fsLetzter = text;
    sender.senden(text);
    fsStatus('Gesendet – warte auf den PC …');
  });
  verbinden(kennung, {
    verbunden: () => {
      fsStatus('✓ Mit dem PC verbunden – QR-Code vor die Kamera halten.', 'ok');
      fsKameraStarten();
    },
    getrennt: () => {
      fsStatus('Verbindung zum PC beendet.', 'fehler');
      fsLeser?.stoppen();
    },
    fehler: (t) => fsStatus(t, 'fehler'),
    antwort: (ok, text) => {
      fsStatus(`${ok ? '✓' : '⚠'} PC: ${text}`, ok ? 'ok' : 'fehler');
      $('fs-liste').insertAdjacentHTML('afterbegin', `<li>${ok ? '✓' : '⚠'} <span>${esc(text)}</span></li>`);
      if (navigator.vibrate) navigator.vibrate(ok ? 80 : [60, 60, 60]);
      if (!ok) setTimeout(() => (fsLetzter = ''), 2500);
    },
  })
    .then((s) => (sender = s))
    .catch((e: unknown) => fsStatus(e instanceof Error ? e.message : String(e), 'fehler'));
}

$('fs-kamera-btn').addEventListener('click', fsKameraStarten);
$('fs-ende').addEventListener('click', () => {
  fsLeser?.stoppen();
  sender?.beenden();
  sender = null;
  history.replaceState(null, '', location.pathname + location.search);
  $<HTMLDialogElement>('dlg-fernscanner').close();
});
$<HTMLDialogElement>('dlg-fernscanner').addEventListener('cancel', (ev) => ev.preventDefault());

const dlgQr = $<HTMLDialogElement>('dlg-qr-lesen');
dlgQr.addEventListener('close', () => {
  leserStoppen();
  handyBeenden();
});
$('qrl-abbrechen').addEventListener('click', () => dlgQr.close());
$('qrl-uebernehmen').addEventListener('click', () => {
  const texte = [...gefunden.values()].map(uebernehmen);
  dlgQr.close();
  melden(texte.join(' '), 7000);
});

// ---------- Start ----------

function start(): void {
  const liste = speicher.alle();
  const gemerkt = localStorage.getItem(AKTIV_SCHLUESSEL);
  let u = liste.find((e) => e.id === gemerkt) ?? liste[0];
  if (!u) {
    u = speicher.leer();
    speicher.speichere(u);
  }
  aktiv = u;
  laden(u.id);

  // Handy als Scanner für einen PC: #scanner=…
  const scannerKennung = scannerKennungAusAdresse(location.hash);
  if (scannerKennung) scannerModus(scannerKennung);

  // Weitergabe per Link: #a=… (komplett) oder #q=… (Teil eines mehrteiligen QR-Codes)
  const hash = location.hash;
  if (/#[aq]=/.test(hash)) {
    history.replaceState(null, '', location.pathname + location.search);
    try {
      const g = lesen(hash);
      if (g.art === 'ueberwachung') melden(uebernehmen(g.ueberwachung), 7000);
      else {
        qrLesenOeffnen();
        teilAufnehmen(g.teil);
      }
    } catch (e) {
      fehler(e);
    }
  }

  // Laufzeiten und Erinnerungen jede Sekunde
  setInterval(() => {
    if (!abgeschlossen(aktiv)) statusAktualisieren();
  }, 1000);
}

start();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => undefined);
}
