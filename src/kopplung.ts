// Verbindung zwischen zwei Geräten: TZ-Apps (Meldung, Einsatzauftrag, Atemschutzüberwachung, Abstützungen) → Einsatztagebuch.
//
// Diese Datei gibt es gleichlautend in tz-app-einsatztagebuch, tz-app-meldung, tz-app-einsatzauftrag,
// tz-app-atemschutzueberwachung und tz-app-abstuetzen – Änderungen in allen fünf pflegen.
//
// 1. Koppeln (einmalig): Das ETB meldet sich beim Vermittlungsdienst unter einem 6-stelligen Code an. Die App verbindet sich
//    mit diesem Code; im ETB wird die Verbindung zugelassen. Das ETB gibt dann seine feste Kennung, eine Gerätekennung und
//    einen geheimen Schlüssel heraus. Der Code ist danach ungültig.
//      App → ETB: koppeln    ETB → App: warten, dann zugelassen | abgelehnt | besetzt
// 2. Verbinden (jedes Mal, von selbst): Die App verbindet sich mit der festen Kennung. Beide Seiten weisen nach, dass sie den
//    Schlüssel kennen (HMAC über zwei Zufallswerte) – der Schlüssel selbst wird dabei nicht übertragen.
//      App → ETB: hallo      ETB → App: frage      App → ETB: beweis      ETB → App: bereit
// 3. Übergeben: App → ETB: dokument { pdf }      ETB → App: quittung
//
// Ohne Internet übernimmt offline.ts den Aufbau; Schritt 1 und 2 entfallen, ab „bereit“ ist der Ablauf gleich.
//
// Der Vermittlungsdienst (PeerJS) dient dem Verbindungsaufbau. Die Inhalte laufen über einen verschlüsselten
// WebRTC-Datenkanal – im selben WLAN in der Regel direkt, sonst verschlüsselt über einen Relais-Server.
// PeerJS wird erst bei Bedarf geladen.

import type { DataConnection, Peer, PeerOptions } from 'peerjs';

/** App, aus der übergeben wird */
export type QuelleApp = 'meldung' | 'atemschutz' | 'einsatzauftrag' | 'abstuetzung';
export const APP_NAME: Readonly<Record<QuelleApp, string>> = {
  meldung: 'Meldung',
  atemschutz: 'Atemschutzüberwachung',
  einsatzauftrag: 'Einsatzauftrag',
  abstuetzung: 'Abstützungen',
};
export const istQuelle = (v: unknown): v is QuelleApp => typeof v === 'string' && Object.hasOwn(APP_NAME, v);

/** Verbindung zum anderen Gerät – über das Internet (PeerJS) oder ohne (offline.ts) */
export interface Leitung {
  readonly open: boolean;
  send(d: Record<string, unknown>): unknown;
  close(): void;
  on(art: 'data', f: (d: unknown) => void): unknown;
  on(art: 'close', f: () => void): unknown;
}

/** höchste Größe einer übergebenen PDF (wie bei Anlagen im ETB) */
export const MAX_PDF = 25 * 1024 * 1024;

// ---------- Code ----------

/** ohne O/0 und I/1, weil sie leicht verwechselt werden; genau 32 Zeichen */
const ZEICHEN = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LAENGE = 6;
export const CODE_GUELTIG_MS = 10 * 60 * 1000;

export function codeErzeugen(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(CODE_LAENGE)), (b) => ZEICHEN[b & 31]).join('');
}
/** K7M4PX → K7M-4PX */
export const codeAnzeige = (code: string): string => `${code.slice(0, 3)}-${code.slice(3)}`;
/** Eingabe (klein, mit Strich oder Leerzeichen) → Code; null, wenn es keiner sein kann */
export function codeLesen(eingabe: string): string | null {
  const c = eingabe.toUpperCase().replace(/[\s\-–—]/g, '');
  return c.length === CODE_LAENGE && [...c].every((z) => ZEICHEN.includes(z)) ? c : null;
}

// ---------- Vermittlung ----------

/**
 * Vermittlungsdienst. Standard = öffentlicher PeerJS-Dienst (0.peerjs.com).
 * Eigener PeerJS-Server: beim Bauen VITE_PEER_SERVER setzen, z. B. https://peer.tz-lehrte.de/ – in allen Apps gleich.
 */
function vermittlung(): PeerOptions {
  const url = (import.meta.env.VITE_PEER_SERVER as string | undefined)?.trim();
  if (!url) return {};
  const u = new URL(url);
  const secure = u.protocol === 'https:';
  return { host: u.hostname, port: Number(u.port) || (secure ? 443 : 80), path: u.pathname || '/', secure };
}

const CODE_PRAEFIX = 'tz-etb-code-';
const ETB_PRAEFIX = 'tz-etb-';

/** Zum Testen austauschbar */
export type PeerFabrik = (id?: string) => Promise<Peer>;

const peerStandard: PeerFabrik = async (id) => {
  const { Peer } = await import('peerjs');
  return id ? new Peer(id, vermittlung()) : new Peer(vermittlung());
};

const typVon = (e: unknown): string => (e as { type?: string } | null)?.type ?? '';

function fehlerText(e: unknown): string {
  switch (typVon(e)) {
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return 'Keine Verbindung zum Vermittlungsdienst (Internetverbindung?).';
    case 'browser-incompatible':
      return 'Dieser Browser unterstützt keine direkte Verbindung (WebRTC).';
    default:
      return 'Verbindung fehlgeschlagen' + (e instanceof Error && e.message ? `: ${e.message}` : '.');
  }
}

/** Meldet sich beim Vermittlungsdienst an. Bei Fehlern wird der Peer beendet und der ursprüngliche Fehler geworfen. */
async function anmelden(fabrik: PeerFabrik, id?: string): Promise<Peer> {
  const p = await fabrik(id);
  return new Promise((ok, fehler) => {
    let fertig = false;
    const aus = (e: unknown): void => {
      if (fertig) return;
      fertig = true;
      clearTimeout(uhr);
      p.destroy();
      fehler(e);
    };
    const uhr = setTimeout(() => aus(new Error('Vermittlungsdienst nicht erreichbar (Internetverbindung?).')), 15000);
    p.on('open', () => {
      if (fertig) return;
      fertig = true;
      clearTimeout(uhr);
      ok(p);
    });
    p.on('error', aus);
  });
}

// ---------- Schlüssel ----------

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const zufall = (bytes: number): string => hex(crypto.getRandomValues(new Uint8Array(bytes)));

async function nachweis(schluessel: string, seite: 'etb' | 'geraet', etb: string, n1: string, n2: string): Promise<string> {
  const te = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', te.encode(schluessel), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode([seite, etb, n1, n2].join('|')))));
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const satz = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

function pdfBytes(v: unknown): Uint8Array | null {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return null;
}

// ==================== Empfang (Einsatztagebuch) ====================

export interface Geraet {
  id: string;
  name: string;
  app: QuelleApp;
  schluessel: string;
  /** gekoppelt am (ISO) */
  seit: string;
}

export interface Anfrage {
  app: QuelleApp;
  name: string;
  zulassen(): void;
  ablehnen(): void;
}

/** Ein Kopplungscode: gültig bis zur ersten Entscheidung, zum Ablauf oder zu `beenden`. */
export class CodeAngebot {
  private anfrage: DataConnection | null = null;
  private aus = false;
  private uhr: ReturnType<typeof setTimeout> | undefined;

  private constructor(
    readonly code: string,
    readonly ende: number,
    private readonly peer: Peer,
    private readonly o: {
      etb: string;
      einsatz: () => string;
      anfrage: (a: Anfrage | null) => void;
      gekoppelt: (g: Geraet) => void;
      /** Code ist nicht mehr gültig */
      vorbei: (grund: 'abgelaufen' | 'abgelehnt' | 'getrennt') => void;
    }
  ) {
    peer.on('connection', (c) => this.verbindung(c));
    peer.on('disconnected', () => this.schluss('getrennt'));
    this.uhr = setTimeout(() => this.schluss('abgelaufen'), ende - Date.now());
  }

  static async erstellen(o: CodeAngebot['o'], fabrik: PeerFabrik = peerStandard): Promise<CodeAngebot> {
    for (let versuch = 0; ; versuch++) {
      const code = codeErzeugen();
      try {
        return new CodeAngebot(code, Date.now() + CODE_GUELTIG_MS, await anmelden(fabrik, CODE_PRAEFIX + code), o);
      } catch (e) {
        // Code zufällig gerade anderswo in Gebrauch → neuer Code
        if (typVon(e) === 'unavailable-id' && versuch < 3) continue;
        throw new Error(fehlerText(e));
      }
    }
  }

  private verbindung(c: DataConnection): void {
    c.on('data', (roh) => {
      const d = satz(roh);
      if (d.art !== 'koppeln' || !istQuelle(d.app) || this.aus || c === this.anfrage) return;
      if (this.anfrage) {
        void c.send({ art: 'besetzt' });
        return;
      }
      this.anfrage = c;
      const app = d.app;
      const name = text(d.name, 40) || APP_NAME[app];
      void c.send({ art: 'warten' });
      this.o.anfrage({
        app,
        name,
        zulassen: () => {
          if (this.aus || this.anfrage !== c) return;
          const g: Geraet = { id: zufall(8), name, app, schluessel: zufall(32), seit: new Date().toISOString() };
          this.o.gekoppelt(g);
          void c.send({ art: 'zugelassen', etb: this.o.etb, id: g.id, schluessel: g.schluessel, einsatz: this.o.einsatz() });
          this.beenden(3000);
        },
        ablehnen: () => {
          if (this.aus || this.anfrage !== c) return;
          void c.send({ art: 'abgelehnt' });
          this.schluss('abgelehnt', 1000);
        },
      });
    });
    c.on('close', () => {
      if (this.anfrage !== c || this.aus) return;
      this.anfrage = null;
      this.o.anfrage(null);
    });
  }

  private schluss(grund: 'abgelaufen' | 'abgelehnt' | 'getrennt', nachlauf = 0): void {
    if (this.aus) return;
    this.beenden(nachlauf);
    this.o.vorbei(grund);
  }

  /** Code ungültig machen; `nachlauf` lässt eine letzte Antwort noch durch. */
  beenden(nachlauf = 0): void {
    if (this.aus) return;
    this.aus = true;
    clearTimeout(this.uhr);
    setTimeout(() => this.peer.destroy(), nachlauf);
  }
}

export interface Dokument {
  id: string;
  app: QuelleApp;
  pdf: Uint8Array;
}

/** Hält das ETB für gekoppelte Geräte erreichbar. Nur ein Tab zur Zeit darf das tun (gleiche Kennung). */
export class EtbEmpfang {
  private peer: Peer | null = null;
  private laeuft = false;
  private pause = 0;
  private uhr: ReturnType<typeof setTimeout> | undefined;
  private readonly offen = new Map<Leitung, string>();
  /** ohne Internet gekoppelt (offline.ts) – unabhängig vom Vermittlungsdienst */
  private readonly direkt = new Map<Leitung, Geraet>();
  /** beim Vermittlungsdienst angemeldet */
  erreichbar = false;

  constructor(
    private readonly o: {
      etb: string;
      geraet: (id: string) => Geraet | undefined;
      einsatz: () => string;
      /** legt das Dokument ab und liefert die Rückmeldung für das andere Gerät; wirft bei Fehlern */
      dokument: (d: Dokument, g: Geraet) => Promise<string>;
      geaendert: () => void;
    },
    private readonly fabrik: PeerFabrik = peerStandard
  ) {}

  start(): void {
    if (this.laeuft) return;
    this.laeuft = true;
    void this.anmeldenJetzt();
  }

  stop(): void {
    this.laeuft = false;
    clearTimeout(this.uhr);
    this.peer?.destroy();
    this.peer = null;
    this.offen.clear();
    this.erreichbar = false;
    this.o.geaendert();
  }

  verbunden(id: string): boolean {
    return [...this.offen.values()].includes(id) || this.ohneInternet.some((g) => g.id === id);
  }

  /** Geräte, die gerade ohne Internet gekoppelt sind */
  get ohneInternet(): Geraet[] {
    return [...this.direkt.values()];
  }

  /** Nimmt eine ohne Internet aufgebaute Verbindung an. Ausgewiesen hat sich das Gerät durch den eingelesenen Code. */
  direktAnnehmen(c: Leitung, g: Geraet): void {
    this.direkt.set(c, g);
    c.on('close', () => {
      if (this.direkt.delete(c)) this.o.geaendert();
    });
    c.on('data', (roh) => void this.bedienen(c, g, satz(roh)).catch(() => c.close()));
    void c.send({ art: 'bereit', einsatz: this.o.einsatz() });
    this.o.geaendert();
  }

  /** Gerät wurde aus der Liste entfernt */
  trennen(id: string): void {
    for (const [c, g] of this.offen) {
      if (g !== id) continue;
      void c.send({ art: 'unbekannt' });
      setTimeout(() => c.close(), 500);
      this.offen.delete(c);
    }
    for (const [c, g] of this.direkt) {
      if (g.id !== id) continue;
      this.direkt.delete(c);
      void c.send({ art: 'unbekannt' });
      setTimeout(() => c.close(), 500);
    }
    this.o.geaendert();
  }

  private spaeter(f: () => void): void {
    clearTimeout(this.uhr);
    this.pause = Math.min(this.pause ? this.pause * 2 : 2000, 30000);
    this.uhr = setTimeout(() => this.laeuft && f(), this.pause);
  }

  private async anmeldenJetzt(): Promise<void> {
    try {
      const p = await anmelden(this.fabrik, ETB_PRAEFIX + this.o.etb);
      if (!this.laeuft) {
        p.destroy();
        return;
      }
      this.peer = p;
      this.da(true);
      p.on('connection', (c) => this.verbindung(c));
      p.on('open', () => this.da(true));
      // Verbindung zum Vermittlungsdienst verloren: bestehende Geräteverbindungen laufen weiter, neu anmelden
      p.on('disconnected', () => {
        if (this.peer !== p || p.destroyed) return;
        this.da(false);
        this.spaeter(() => {
          try {
            p.reconnect();
          } catch {
            p.destroy();
          }
        });
      });
      p.on('close', () => {
        if (this.peer !== p) return;
        this.peer = null;
        this.offen.clear();
        this.da(false);
        this.spaeter(() => void this.anmeldenJetzt());
      });
    } catch {
      // z. B. kein Internet oder Kennung nach dem Neuladen noch kurz belegt
      this.da(false);
      this.spaeter(() => void this.anmeldenJetzt());
    }
  }

  private da(ja: boolean): void {
    if (ja) this.pause = 0;
    this.erreichbar = ja;
    this.o.geaendert();
  }

  private verbindung(c: DataConnection): void {
    let g: Geraet | undefined;
    let erwartet = '';
    const frist = setTimeout(() => !this.offen.has(c) && c.close(), 20000);
    const weg = (): void => {
      clearTimeout(frist);
      if (this.offen.delete(c)) this.o.geaendert();
    };
    c.on('close', weg);
    c.on('error', weg);
    c.on('data', (roh) => {
      const d = satz(roh);
      void (async () => {
        if (d.art === 'hallo' && !g) {
          const id = text(d.id, 64);
          g = this.o.geraet(id);
          if (!g) {
            void c.send({ art: 'unbekannt' });
            setTimeout(() => c.close(), 500);
            return;
          }
          const n1 = text(d.n, 64);
          const n2 = zufall(16);
          erwartet = await nachweis(g.schluessel, 'geraet', this.o.etb, n1, n2);
          void c.send({ art: 'frage', n: n2, p: await nachweis(g.schluessel, 'etb', this.o.etb, n1, n2) });
          return;
        }
        if (d.art === 'beweis' && g && erwartet) {
          const gut = d.p === erwartet && !!this.o.geraet(g.id);
          erwartet = '';
          if (!gut) {
            c.close();
            return;
          }
          clearTimeout(frist);
          this.offen.set(c, g.id);
          void c.send({ art: 'bereit', einsatz: this.o.einsatz() });
          this.o.geaendert();
          return;
        }
        // ab hier nur geprüfte Verbindungen
        if (g && this.offen.has(c)) await this.bedienen(c, g, d);
      })().catch(() => c.close());
    });
  }

  /** Nachrichten eines Geräts, das sich ausgewiesen hat */
  private async bedienen(c: Leitung, g: Geraet, d: Record<string, unknown>): Promise<void> {
    if (d.art === 'ping') void c.send({ art: 'pong', einsatz: this.o.einsatz() });
    if (d.art === 'dokument') {
      const id = text(d.id, 64);
      let ok = true;
      let antwort: string;
      try {
        const pdf = pdfBytes(d.pdf);
        if (!pdf || !pdf.length) throw new Error('Die Übertragung ist unvollständig. Bitte noch einmal übergeben.');
        if (pdf.length > MAX_PDF) throw new Error('Die PDF ist größer als 25 MB.');
        antwort = await this.o.dokument({ id, app: g.app, pdf }, g);
      } catch (e) {
        ok = false;
        antwort = e instanceof Error ? e.message : String(e);
      }
      if (c.open) void c.send({ art: 'quittung', id, ok, text: antwort });
    }
  }
}

// ==================== Senden (übrige Apps) ====================

/** Auf dem sendenden Gerät gespeicherte Kopplung */
export interface Kopplung {
  etb: string;
  id: string;
  schluessel: string;
  /** Name dieses Geräts, wie er im ETB steht */
  name: string;
  /** zuletzt bekannte Bezeichnung des Einsatzes im ETB */
  einsatz: string;
}

/** Mit einem Code koppeln. Wirft bei Fehlern; `abbruch` beendet den Versuch. */
export async function koppeln(
  code: string,
  app: QuelleApp,
  name: string,
  o: { wartet: () => void; abbruch: AbortSignal },
  fabrik: PeerFabrik = peerStandard
): Promise<Kopplung> {
  let peer: Peer;
  try {
    peer = await anmelden(fabrik);
  } catch (e) {
    throw new Error(fehlerText(e));
  }
  try {
    return await new Promise<Kopplung>((ok, fehler) => {
      const nein = (t: string): void => fehler(new Error(t));
      const abbruch = (): void => nein('Abgebrochen.');
      if (o.abbruch.aborted) return abbruch();
      o.abbruch.addEventListener('abort', abbruch);
      const frist = setTimeout(() => nein('Das Einsatztagebuch antwortet nicht. Ist dort „Geräte verbinden“ noch geöffnet?'), 20000);
      peer.on('error', (e) => {
        clearTimeout(frist);
        nein(typVon(e) === 'peer-unavailable' ? 'Dieser Code ist nicht (mehr) gültig. Bitte den Code prüfen, der gerade im Einsatztagebuch angezeigt wird.' : fehlerText(e));
      });
      const c = peer.connect(CODE_PRAEFIX + code, { reliable: true });
      c.on('open', () => void c.send({ art: 'koppeln', app, name }));
      c.on('close', () => nein('Das Einsatztagebuch hat die Verbindung beendet. Bitte dort einen neuen Code anzeigen lassen.'));
      c.on('data', (roh) => {
        const d = satz(roh);
        clearTimeout(frist);
        if (d.art === 'warten') o.wartet();
        if (d.art === 'besetzt') nein('Dort wartet gerade schon ein anderes Gerät auf die Freigabe. Bitte gleich noch einmal versuchen.');
        if (d.art === 'abgelehnt') nein('Die Verbindung wurde im Einsatztagebuch abgelehnt.');
        if (d.art === 'zugelassen') {
          const k: Kopplung = { etb: text(d.etb, 64), id: text(d.id, 64), schluessel: text(d.schluessel, 128), name, einsatz: text(d.einsatz, 200) };
          if (k.etb && k.id && k.schluessel) ok(k);
          else nein('Das Einsatztagebuch hat unvollständig geantwortet. Bitte noch einmal verbinden.');
        }
      });
    });
  } finally {
    peer.destroy();
  }
}

export type Stand = 'verbinde' | 'verbunden' | 'getrennt' | 'unbekannt';

const PING_MS = 10000;
const PONG_FRIST_MS = 25000;

/** Dauerhafte Verbindung zum gekoppelten ETB; stellt sich nach Unterbrechungen von selbst wieder her. */
export class EtbVerbindung {
  stand: Stand = 'getrennt';
  einsatz: string;
  /** Grund, wenn nicht verbunden */
  grund = '';
  private peer: Peer | null = null;
  private conn: Leitung | null = null;
  /** ohne Internet gekoppelt: gilt, bis die Verbindung abreißt oder die App neu geladen wird */
  readonly ohneInternet: boolean;
  private aus = false;
  private lauf: Promise<boolean> | null = null;
  private pause = 0;
  private wieder: ReturnType<typeof setTimeout> | undefined;
  private ping: ReturnType<typeof setInterval> | undefined;
  private pingSeit = 0;
  private readonly offen = new Map<string, { ok: (r: { ok: boolean; text: string }) => void; fehler: (e: Error) => void }>();

  constructor(
    private readonly k: Kopplung,
    private readonly geaendert: () => void,
    private readonly fabrik: PeerFabrik = peerStandard,
    direkt?: Leitung
  ) {
    this.einsatz = k.einsatz;
    this.ohneInternet = !!direkt;
    if (!direkt) return;
    this.stand = 'verbinde';
    const schluss = (grund: string, unbekannt = false): void => {
      if (this.conn === direkt || this.stand === 'verbinde') this.getrennt(grund, unbekannt);
    };
    this.conn = direkt;
    direkt.on('close', () => schluss('Die Verbindung ohne Internet ist abgebrochen. Bitte neu koppeln.'));
    direkt.on('data', (roh) => {
      const d = satz(roh);
      if (d.art === 'unbekannt') schluss('Dieses Gerät wurde im Einsatztagebuch entfernt. Bitte neu koppeln.', true);
      else if (this.conn === direkt) this.nachricht(d, direkt, schluss);
    });
  }

  /** Verbindung, die ohne Internet aufgebaut wurde (offline.ts) */
  static direkt(leitung: Leitung, name: string, geaendert: () => void): EtbVerbindung {
    return new EtbVerbindung({ etb: '', id: '', schluessel: '', name, einsatz: '' }, geaendert, peerStandard, leitung);
  }

  /** Verbindet sofort (oder wartet auf den laufenden Versuch); true = verbunden. */
  verbinden(): Promise<boolean> {
    if (this.aus) return Promise.resolve(false);
    if (this.stand === 'verbunden') return Promise.resolve(true);
    if (this.ohneInternet) return Promise.resolve(false);
    clearTimeout(this.wieder);
    this.lauf ??= this.versuch().finally(() => (this.lauf = null));
    return this.lauf;
  }

  beenden(): void {
    this.aus = true;
    clearTimeout(this.wieder);
    this.abbau('Verbindung getrennt.');
  }

  private setze(stand: Stand, grund = ''): void {
    this.stand = stand;
    this.grund = grund;
    this.geaendert();
  }

  private abbau(grund: string): void {
    clearInterval(this.ping);
    const p = this.peer;
    const c = this.conn;
    this.peer = null;
    this.conn = null;
    p?.destroy();
    if (this.ohneInternet) c?.close();
    for (const a of this.offen.values()) a.fehler(new Error(`${grund} Bitte im Einsatztagebuch nachsehen, ob die Übergabe im Posteingang angekommen ist.`));
    this.offen.clear();
  }

  private getrennt(grund: string, unbekannt = false): void {
    this.abbau(grund);
    if (this.aus) return;
    this.setze(unbekannt ? 'unbekannt' : 'getrennt', grund);
    if (unbekannt || this.ohneInternet) return;
    this.pause = Math.min(this.pause ? this.pause * 2 : 3000, 60000);
    clearTimeout(this.wieder);
    this.wieder = setTimeout(() => void this.verbinden(), this.pause);
  }

  private async versuch(): Promise<boolean> {
    this.setze('verbinde');
    let peer: Peer;
    try {
      peer = await anmelden(this.fabrik);
    } catch (e) {
      this.getrennt(fehlerText(e));
      return false;
    }
    if (this.aus) {
      peer.destroy();
      return false;
    }
    this.peer = peer;
    return new Promise<boolean>((fertig) => {
      const schluss = (grund: string, unbekannt = false): void => {
        clearTimeout(frist);
        if (this.peer === peer) this.getrennt(grund, unbekannt);
        fertig(false);
      };
      const frist = setTimeout(() => schluss('Das Einsatztagebuch antwortet nicht.'), 20000);
      peer.on('error', (e) => {
        // Nach dem Aufbau stört ein Ausfall des Vermittlungsdienstes nicht mehr
        if (this.stand === 'verbunden' && this.conn?.open) return;
        schluss(typVon(e) === 'peer-unavailable' ? 'Das Einsatztagebuch ist auf dem anderen Gerät nicht geöffnet oder hat kein Internet.' : fehlerText(e));
      });
      const c = peer.connect(ETB_PRAEFIX + this.k.etb, { reliable: true });
      const n1 = zufall(16);
      let bewiesen = false;
      c.on('open', () => void c.send({ art: 'hallo', id: this.k.id, n: n1 }));
      c.on('close', () => schluss('Die Verbindung zum Einsatztagebuch wurde unterbrochen.'));
      c.on('data', (roh) => {
        const d = satz(roh);
        void (async () => {
          if (d.art === 'unbekannt') schluss('Dieses Gerät wurde im Einsatztagebuch entfernt. Bitte neu verbinden.', true);
          if (d.art === 'frage' && !bewiesen) {
            const n2 = text(d.n, 64);
            if (d.p !== (await nachweis(this.k.schluessel, 'etb', this.k.etb, n1, n2))) {
              schluss('Das andere Gerät ist nicht das gekoppelte Einsatztagebuch.');
              return;
            }
            bewiesen = true;
            void c.send({ art: 'beweis', p: await nachweis(this.k.schluessel, 'geraet', this.k.etb, n1, n2) });
            return;
          }
          if (!bewiesen || this.peer !== peer) return;
          this.nachricht(d, c, schluss);
          if (d.art !== 'bereit') return;
          clearTimeout(frist);
          fertig(true);
        })().catch((e: unknown) => schluss(fehlerText(e)));
      });
    });
  }

  /** Nachrichten des ETB, nachdem beide Seiten sich ausgewiesen haben */
  private nachricht(d: Record<string, unknown>, c: Leitung, schluss: (grund: string) => void): void {
    if (d.art === 'bereit') {
      this.conn = c;
      this.pause = 0;
      this.pingSeit = 0;
      this.einsatz = text(d.einsatz, 200);
      this.ping = setInterval(() => this.pingen(schluss), PING_MS);
      this.setze('verbunden');
    }
    if (d.art === 'pong') {
      this.pingSeit = 0;
      const e = text(d.einsatz, 200);
      if (e !== this.einsatz) {
        this.einsatz = e;
        this.geaendert();
      }
    }
    if (d.art === 'quittung') {
      const id = text(d.id, 64);
      this.offen.get(id)?.ok({ ok: d.ok === true, text: text(d.text, 600) });
      this.offen.delete(id);
    }
  }

  private pingen(schluss: (grund: string) => void): void {
    // während einer Übertragung warten Pings hinter den Daten – dann nicht prüfen
    if (this.offen.size) {
      this.pingSeit = 0;
      return;
    }
    if (this.pingSeit) {
      // Ohne Internet meldet die Leitung selbst, wenn sie endgültig abreißt; eine kurze WLAN-Störung soll nicht trennen
      if (!this.ohneInternet && Date.now() - this.pingSeit > PONG_FRIST_MS) schluss('Das Einsatztagebuch antwortet nicht mehr.');
      return;
    }
    this.pingSeit = Date.now();
    void this.conn?.send({ art: 'ping' });
  }

  /** Übergibt eine PDF; die Antwort kommt erst, wenn sie im ETB abgelegt (oder abgelehnt) ist. */
  senden(pdf: Uint8Array, wartezeit = 120000): Promise<{ ok: boolean; text: string }> {
    const c = this.conn;
    if (this.stand !== 'verbunden' || !c?.open) return Promise.reject(new Error('Keine Verbindung zum Einsatztagebuch.'));
    if (pdf.length > MAX_PDF) return Promise.reject(new Error('Die PDF ist größer als 25 MB.'));
    const id = zufall(8);
    return new Promise((ok, fehler) => {
      const uhr = setTimeout(() => {
        this.offen.delete(id);
        fehler(new Error('Das Einsatztagebuch hat den Empfang nicht bestätigt. Bitte dort im Posteingang nachsehen.'));
      }, wartezeit);
      this.offen.set(id, {
        ok: (r) => (clearTimeout(uhr), ok(r)),
        fehler: (e) => (clearTimeout(uhr), fehler(e)),
      });
      // eigene Kopie: genau diese Bytes, kein größerer Puffer dahinter
      void c.send({ art: 'dokument', id, pdf: pdf.slice().buffer });
    });
  }
}
