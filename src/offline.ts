// Kopplung ohne Internet: zwei Geräte im selben WLAN, ohne Vermittlungsdienst.
//
// Diese Datei gibt es gleichlautend in tz-app-einsatztagebuch, tz-app-meldung, tz-app-einsatzauftrag,
// tz-app-atemschutzueberwachung und tz-app-abstuetzen – Änderungen in allen fünf pflegen.
//
// WebRTC braucht zum Verbinden von beiden Seiten Adresse, Zugangsdaten und den Fingerabdruck des Zertifikats. Mit Internet
// tauscht sie der Vermittlungsdienst aus; hier stehen sie in einem Code, der als QR-Code, Datei oder über einen Handscanner
// von Gerät zu Gerät geht:
//   1. App:            angebotErstellen()   → Code 1 (TKA1…)
//   2. Einsatztagebuch: antwortErstellen(Code 1) → Code 2 (TKB1…)
//   3. App:            annehmen(Code 2)     → Verbindung steht
// Beide Seiten kennen dadurch den Fingerabdruck der anderen: Eine fremde Gegenstelle wird beim Verbindungsaufbau abgewiesen.
//
// Aufbau: Kennzeichen (4 Zeichen) + Base32 aus Kennung (4 Byte), Zugangsdaten, Fingerabdruck, Adressen, bei Code 1 App und
// Gerätename, Prüfsumme (2 Byte). Das Alphabet lässt I und O (Verwechslung) und Y und Z weg – Handscanner „tippen“ oft mit
// amerikanischer Tastaturbelegung, dabei wären Y und Z vertauscht. Aus demselben Grund gibt es keine Sonderzeichen.

import { APP_NAME, MAX_PDF, type Leitung, type QuelleApp } from './kopplung';

const ANGEBOT = 'TKA1';
const ANTWORT = 'TKB1';
/** So lange darf der zweite Code unterwegs sein (gemessen: bis hierhin kommt die Verbindung zuverlässig zustande) */
export const ANTWORT_FRIST_MS = 10 * 60 * 1000;

const APPS = Object.keys(APP_NAME) as QuelleApp[];

// ---------- Bytes ↔ Text ----------

const ZEICHEN = '0123456789ABCDEFGHJKLMNPQRSTUVWX';

export function base32(b: Uint8Array): string {
  let aus = '';
  let puffer = 0;
  let bits = 0;
  for (const x of b) {
    puffer = ((puffer << 8) | x) & 0xffff;
    bits += 8;
    while (bits >= 5) aus += ZEICHEN[(puffer >> (bits -= 5)) & 31];
  }
  return bits ? aus + ZEICHEN[(puffer << (5 - bits)) & 31] : aus;
}
export function base32Lesen(t: string): Uint8Array {
  const aus: number[] = [];
  let puffer = 0;
  let bits = 0;
  for (const z of t) {
    const w = ZEICHEN.indexOf(z);
    if (w < 0) throw new Error(BESCHAEDIGT);
    puffer = ((puffer << 5) | w) & 0xffff;
    bits += 5;
    if (bits >= 8) aus.push((puffer >> (bits -= 8)) & 255);
  }
  return new Uint8Array(aus);
}
const BESCHAEDIGT = 'Der Code ist unvollständig oder beschädigt. Bitte noch einmal einlesen.';

/** CRC-16/CCITT */
function pruefsumme(b: Uint8Array): number {
  let c = 0xffff;
  for (const x of b) {
    c ^= x << 8;
    for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c;
}

// ---------- Verbindungsdaten ----------

export interface Adresse {
  /** IPv4, IPv6 oder „….local“ (vom Browser verdeckte Adresse) */
  ip: string;
  port: number;
}
export interface Daten {
  /** verbindet Angebot und Antwort */
  kennung: string;
  ufrag: string;
  pwd: string;
  /** SHA-256, 64 Hexziffern */
  fingerabdruck: string;
  adressen: Adresse[];
  /** nur im Angebot */
  app?: QuelleApp;
  name?: string;
}

const MDNS = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/;
const hexBytes = (h: string): number[] => (h.match(/../g) ?? []).map((x) => parseInt(x, 16));
const alsHex = (b: Iterable<number>): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function ipv6Bytes(ip: string): number[] | null {
  const [vorn = '', hinten] = ip.split('::');
  const teil = (t: string): string[] => (t ? t.split(':') : []);
  const a = teil(vorn);
  const b = hinten === undefined ? [] : teil(hinten);
  const g = hinten === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return g.length === 8 && g.every((x) => /^[0-9a-f]{1,4}$/i.test(x)) ? g.flatMap((x) => hexBytes(x.padStart(4, '0'))) : null;
}

const ICE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Zugangsdaten bestehen aus 64 möglichen Zeichen → 6 Bit je Zeichen */
function icePacken(t: string): number[] {
  const aus = [t.length];
  let puffer = 0;
  let bits = 0;
  for (const z of t) {
    const w = ICE.indexOf(z);
    if (w < 0 || t.length > 255) throw new Error('Unerwartete Verbindungsdaten dieses Browsers.');
    puffer = ((puffer << 6) | w) & 0xffff;
    bits += 6;
    if (bits >= 8) aus.push((puffer >> (bits -= 8)) & 255);
  }
  if (bits) aus.push((puffer << (8 - bits)) & 255);
  return aus;
}

/** Liest Bytes der Reihe nach; wirft, wenn der Code zu kurz ist. */
class Leser {
  private i = 0;
  constructor(private readonly b: Uint8Array) {}
  nimm(n: number): Uint8Array {
    if (this.i + n > this.b.length) throw new Error(BESCHAEDIGT);
    return this.b.subarray(this.i, (this.i += n));
  }
  eins(): number {
    return this.nimm(1)[0]!;
  }
  ice(): string {
    const n = this.eins();
    let t = '';
    let puffer = 0;
    let bits = 0;
    for (const x of this.nimm(Math.ceil((n * 6) / 8))) {
      puffer = ((puffer << 8) | x) & 0xffff;
      bits += 8;
      while (bits >= 6 && t.length < n) t += ICE[(puffer >> (bits -= 6)) & 63];
    }
    return t;
  }
}

export function codeBauen(d: Daten): string {
  const b: number[] = [...hexBytes(d.kennung), ...icePacken(d.ufrag), ...icePacken(d.pwd), ...hexBytes(d.fingerabdruck)];
  const adressen = d.adressen.flatMap((a): number[][] => {
    const port = [a.port >> 8, a.port & 255];
    const m = MDNS.exec(a.ip);
    if (m) return [[1, ...hexBytes(m.slice(1).join('')), ...port]];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(a.ip)) return [[4, ...a.ip.split('.').map(Number), ...port]];
    const v6 = ipv6Bytes(a.ip);
    return v6 ? [[6, ...v6, ...port]] : [];
  });
  b.push(adressen.length, ...adressen.flat());
  if (d.app) {
    const name = new TextEncoder().encode([...(d.name ?? '')].slice(0, 40).join(''));
    b.push(APPS.indexOf(d.app), name.length, ...name);
  }
  const p = pruefsumme(new Uint8Array(b));
  return (d.app ? ANGEBOT : ANTWORT) + base32(new Uint8Array([...b, p >> 8, p & 255]));
}

export function codeZerlegen(eingabe: string, erwartet: 'angebot' | 'antwort'): Daten {
  const t = eingabe.toUpperCase().replace(/[^0-9A-Z]/g, '');
  const kopf = t.slice(0, 4);
  if (kopf !== ANGEBOT && kopf !== ANTWORT) {
    throw new Error(/^TK[AB]\d/.test(kopf) ? 'Der Code stammt aus einer anderen Version der App. Bitte beide Apps aktualisieren.' : 'Das ist kein Kopplungscode der TZ-Apps.');
  }
  if ((kopf === ANGEBOT) !== (erwartet === 'angebot')) {
    throw new Error(erwartet === 'angebot' ? 'Das ist die Antwort des Einsatztagebuchs. Sie wird in der anderen App eingelesen.' : 'Das ist der erste Code aus einer App. Hier wird die Antwort aus dem Einsatztagebuch gebraucht.');
  }
  const alles = base32Lesen(t.slice(4));
  if (alles.length < 10) throw new Error(BESCHAEDIGT);
  const b = alles.subarray(0, -2);
  if (pruefsumme(b) !== ((alles.at(-2)! << 8) | alles.at(-1)!)) throw new Error(BESCHAEDIGT);
  const l = new Leser(b);
  const d: Daten = { kennung: alsHex(l.nimm(4)), ufrag: l.ice(), pwd: l.ice(), fingerabdruck: alsHex(l.nimm(32)), adressen: [] };
  for (let n = l.eins(); n > 0; n--) {
    const art = l.eins();
    if (art !== 1 && art !== 4 && art !== 6) throw new Error(BESCHAEDIGT);
    const a = l.nimm(art === 4 ? 4 : 16);
    const h = alsHex(a);
    const ip =
      art === 4
        ? [...a].join('.')
        : art === 1
          ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`
          : (h.match(/..../g) ?? []).join(':');
    d.adressen.push({ ip, port: (l.eins() << 8) | l.eins() });
  }
  if (erwartet === 'angebot') {
    d.app = APPS[l.eins()];
    if (!d.app) throw new Error('Der Code stammt aus einer neueren App. Bitte das Einsatztagebuch aktualisieren.');
    d.name = new TextDecoder().decode(l.nimm(l.eins())).replace(/\s+/g, ' ').trim() || APP_NAME[d.app];
  }
  return d;
}

/** höchstens so viele Adressen kommen in den Code – er soll gut scanbar bleiben */
const MAX_ADRESSEN = 4;

export function ausSdp(sdp: string): Pick<Daten, 'ufrag' | 'pwd' | 'fingerabdruck' | 'adressen'> {
  const wert = (r: RegExp): string => r.exec(sdp)?.[1] ?? '';
  const adressen = [...sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)]
    .map((m) => ({ ip: m[1]!.toLowerCase(), port: Number(m[2]) }))
    .filter((a) => !/^(127\.|169\.254\.|::1$|fe80:)/.test(a.ip));
  // Im WLAN reicht IPv4; IPv6 nur, wenn es nichts anderes gibt
  const v4 = adressen.filter((a) => !a.ip.includes(':'));
  return {
    ufrag: wert(/^a=ice-ufrag:(\S+)/m),
    pwd: wert(/^a=ice-pwd:(\S+)/m),
    fingerabdruck: wert(/^a=fingerprint:sha-256 (\S+)/im).replace(/:/g, '').toLowerCase(),
    adressen: (v4.length ? v4 : adressen).slice(0, MAX_ADRESSEN),
  };
}

/**
 * Baut aus den Daten die Beschreibung der Gegenseite. Das sendende Gerät beginnt immer die Verschlüsselung („active“):
 * Es ist das Gerät, das als letztes liest – so entsteht keine Wartezeit, wenn der zweite Code lange unterwegs war.
 */
export function alsSdp(d: Daten, art: 'angebot' | 'antwort'): string {
  return (
    [
      'v=0',
      `o=- ${parseInt(d.kennung, 16)} 2 IN IP4 127.0.0.1`,
      's=-',
      't=0 0',
      'a=group:BUNDLE 0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'c=IN IP4 0.0.0.0',
      ...d.adressen.map((a, i) => `a=candidate:${i + 1} 1 udp ${2122260223 - i * 256} ${a.ip} ${a.port} typ host generation 0`),
      `a=ice-ufrag:${d.ufrag}`,
      `a=ice-pwd:${d.pwd}`,
      `a=fingerprint:sha-256 ${(d.fingerabdruck.toUpperCase().match(/../g) ?? []).join(':')}`,
      `a=setup:${art === 'angebot' ? 'active' : 'passive'}`,
      'a=mid:0',
      'a=sctp-port:5000',
      'a=max-message-size:262144',
    ].join('\r\n') + '\r\n'
  );
}

// ---------- Leitung ----------

const STUECK = 16 * 1024;
const PUFFER = 1024 * 1024;

/** Datenkanal mit derselben Schnittstelle wie bei der Verbindung über das Internet. PDFs gehen in Stücken darüber. */
export class OfflineLeitung implements Leitung {
  private readonly h: { data: ((d: unknown) => void)[]; close: (() => void)[]; open: (() => void)[] } = { data: [], close: [], open: [] };
  private kette: Promise<void> = Promise.resolve();
  private kanal: RTCDataChannel | null = null;
  private zu = false;
  private empfang: { kopf: Record<string, unknown>; rest: number; teile: ArrayBuffer[] } | null = null;

  constructor(private readonly pc: RTCPeerConnection) {
    pc.addEventListener('connectionstatechange', () => {
      // „failed“ vor dem ersten Verbinden ist normal, solange der zweite Code noch unterwegs ist
      if (this.open && (pc.connectionState === 'failed' || pc.connectionState === 'closed')) this.close();
    });
  }

  anschliessen(k: RTCDataChannel): void {
    this.kanal = k;
    k.binaryType = 'arraybuffer';
    k.bufferedAmountLowThreshold = PUFFER / 4;
    k.addEventListener('message', (ev) => this.nachricht(ev.data));
    k.addEventListener('close', () => this.close());
    const auf = (): void => this.h.open.forEach((f) => f());
    if (k.readyState === 'open') queueMicrotask(auf);
    else k.addEventListener('open', auf);
  }

  get open(): boolean {
    return !this.zu && this.kanal?.readyState === 'open';
  }
  get beendet(): boolean {
    return this.zu;
  }

  on(art: 'data', f: (d: unknown) => void): void;
  on(art: 'close' | 'open', f: () => void): void;
  on(art: 'data' | 'close' | 'open', f: (d?: unknown) => void): void {
    (this.h[art] as ((d?: unknown) => void)[]).push(f);
  }

  send(d: Record<string, unknown>): void {
    this.kette = this.kette.then(() => this.schicken(d)).catch(() => this.close());
  }

  private async schicken(d: Record<string, unknown>): Promise<void> {
    const k = this.kanal;
    if (!k || !this.open) return;
    const { pdf, ...rest } = d;
    if (!(pdf instanceof ArrayBuffer)) {
      k.send(JSON.stringify(d));
      return;
    }
    k.send(JSON.stringify({ ...rest, laenge: pdf.byteLength }));
    for (let i = 0; i < pdf.byteLength; i += STUECK) {
      if (k.bufferedAmount > PUFFER) {
        await new Promise<void>((ok) => {
          k.addEventListener('bufferedamountlow', () => ok(), { once: true });
          k.addEventListener('close', () => ok(), { once: true });
        });
      }
      if (!this.open) return;
      k.send(pdf.slice(i, i + STUECK));
    }
  }

  private nachricht(roh: unknown): void {
    if (roh instanceof ArrayBuffer) {
      const e = this.empfang;
      if (!e || roh.byteLength > e.rest) return this.close();
      e.teile.push(roh);
      e.rest -= roh.byteLength;
      if (e.rest) return;
      this.empfang = null;
      void new Blob(e.teile).arrayBuffer().then((pdf) => this.melden({ ...e.kopf, pdf }));
      return;
    }
    let d: unknown;
    try {
      d = JSON.parse(String(roh));
    } catch {
      return this.close();
    }
    if (!d || typeof d !== 'object') return;
    const { laenge, ...kopf } = d as Record<string, unknown>;
    if (laenge === undefined) return this.melden(kopf);
    if (this.empfang || typeof laenge !== 'number' || !(laenge > 0) || laenge > MAX_PDF) return this.close();
    this.empfang = { kopf, rest: laenge, teile: [] };
  }

  private melden(d: unknown): void {
    this.h.data.forEach((f) => f(d));
  }

  close(): void {
    if (this.zu) return;
    this.zu = true;
    this.pc.close();
    this.h.close.forEach((f) => f());
  }
}

// ---------- Ablauf ----------

const OHNE_NETZ =
  'Dieses Gerät hat keine nutzbare Netzwerkadresse. Ist es mit dem WLAN verbunden? Falls ja, hilft es oft, dieser Seite die Kamera zu erlauben und es noch einmal zu versuchen.';

function neuePc(): RTCPeerConnection {
  if (!('RTCPeerConnection' in globalThis)) throw new Error('Dieser Browser unterstützt keine direkte Verbindung (WebRTC).');
  return new RTCPeerConnection({ iceServers: [] });
}

/** wartet, bis alle eigenen Adressen bekannt sind, höchstens 4 s */
function adressenSammeln(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((ok) => {
    const uhr = setTimeout(ok, 4000);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState !== 'complete') return;
      clearTimeout(uhr);
      ok();
    });
  });
}

async function eigeneDaten(pc: RTCPeerConnection): Promise<ReturnType<typeof ausSdp>> {
  await adressenSammeln(pc);
  const d = ausSdp(pc.localDescription?.sdp ?? '');
  if (!d.adressen.length) throw new Error(OHNE_NETZ);
  if (!d.ufrag || !d.pwd || d.fingerabdruck.length !== 64) throw new Error('Unerwartete Verbindungsdaten dieses Browsers.');
  return d;
}

/** Schritt 1 und 3, auf dem sendenden Gerät */
export class Angebot {
  private constructor(
    readonly code: string,
    readonly leitung: OfflineLeitung,
    private readonly pc: RTCPeerConnection,
    private readonly kennung: string
  ) {}

  static async erstellen(app: QuelleApp, name: string): Promise<Angebot> {
    const pc = neuePc();
    try {
      const leitung = new OfflineLeitung(pc);
      leitung.anschliessen(pc.createDataChannel('tz-etb'));
      await pc.setLocalDescription(await pc.createOffer());
      const kennung = alsHex(crypto.getRandomValues(new Uint8Array(4)));
      return new Angebot(codeBauen({ ...(await eigeneDaten(pc)), kennung, app, name }), leitung, pc, kennung);
    } catch (e) {
      pc.close();
      throw e;
    }
  }

  /** Wirft bei einem falschen Code – dann kann ein anderer eingelesen werden. */
  async annehmen(code: string): Promise<void> {
    const d = codeZerlegen(code, 'antwort');
    if (d.kennung !== this.kennung) throw new Error('Diese Antwort gehört zu einer anderen Kopplung. Im Einsatztagebuch den Code einlesen, der hier gerade angezeigt wird.');
    if (this.pc.signalingState !== 'have-local-offer') return;
    await this.pc.setRemoteDescription({ type: 'answer', sdp: alsSdp(d, 'antwort') });
  }
}

export interface Antwort {
  code: string;
  app: QuelleApp;
  name: string;
  leitung: OfflineLeitung;
}

/** Schritt 2, im Einsatztagebuch */
export async function antwortErstellen(code: string): Promise<Antwort> {
  const d = codeZerlegen(code, 'angebot');
  const pc = neuePc();
  try {
    const leitung = new OfflineLeitung(pc);
    pc.addEventListener('datachannel', (ev) => leitung.anschliessen(ev.channel), { once: true });
    await pc.setRemoteDescription({ type: 'offer', sdp: alsSdp(d, 'angebot') });
    await pc.setLocalDescription(await pc.createAnswer());
    return { code: codeBauen({ ...(await eigeneDaten(pc)), kennung: d.kennung }), app: d.app!, name: d.name!, leitung };
  } catch (e) {
    pc.close();
    throw e;
  }
}
