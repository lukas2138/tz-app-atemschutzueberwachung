// Handy als QR-Code-Scanner für die App am PC (übernommen aus tz-app-einsatztagebuch, dort Issue #8).
//
// Ablauf:
//   1. PC: „QR-Code einlesen“ → „Handy als Scanner“. Der PC meldet sich mit einer zufälligen Kennung beim
//      Vermittlungsdienst an und zeigt einen QR-Code mit der App-Adresse und dieser Kennung (#scanner=…).
//   2. Handy: Code mit der Kamera-App scannen → App öffnet sich im Scanner-Modus und verbindet sich mit dem PC.
//   3. Jeder QR-Code, den das Handy liest, wird an den PC geschickt und dort wie ein Kamera-Scan verarbeitet.
//
// Der Vermittlungsdienst (PeerJS) wird nur für den Verbindungsaufbau gebraucht. Die gescannten Inhalte laufen über
// einen WebRTC-Datenkanal, der Ende-zu-Ende verschlüsselt ist – im selben WLAN direkt von Gerät zu Gerät,
// lässt das WLAN keine direkte Verbindung zu, verschlüsselt über einen Relais-Server.
// PeerJS wird erst bei Bedarf geladen.

import type { DataConnection, Peer, PeerOptions } from 'peerjs';
import { APP_ADRESSE } from './codec';

/**
 * Vermittlungsdienst. Standard = öffentlicher PeerJS-Dienst (0.peerjs.com).
 * Eigener PeerJS-Server: beim Bauen die Umgebungsvariable VITE_PEER_SERVER setzen,
 * z. B. VITE_PEER_SERVER=https://peer.tz-lehrte.de/ (Pfad = PeerJS-Pfad).
 */
function vermittlung(): PeerOptions {
  const url = (import.meta.env.VITE_PEER_SERVER as string | undefined)?.trim();
  if (!url) return {};
  const u = new URL(url);
  const secure = u.protocol === 'https:';
  return { host: u.hostname, port: Number(u.port) || (secure ? 443 : 80), path: u.pathname || '/', secure };
}
export const VERMITTLUNG: PeerOptions = vermittlung();

const PRAEFIX = 'tz-atemschutz-scan-';

export type Nachricht = { art: 'code'; text: string; nr: number } | { art: 'antwort'; nr: number; text: string; ok: boolean } | { art: 'hallo'; geraet: string };

async function peerErzeugen(id?: string): Promise<Peer> {
  const { Peer } = await import('peerjs');
  return new Promise((ok, fehler) => {
    const p = id ? new Peer(id, VERMITTLUNG) : new Peer(VERMITTLUNG);
    const zeit = setTimeout(() => fehler(new Error('Vermittlungsdienst nicht erreichbar (Internetverbindung?).')), 15000);
    p.on('open', () => {
      clearTimeout(zeit);
      ok(p);
    });
    p.on('error', (e) => {
      clearTimeout(zeit);
      fehler(new Error(fehlerText(e)));
    });
  });
}

function fehlerText(e: unknown): string {
  const typ = (e as { type?: string }).type ?? '';
  switch (typ) {
    case 'peer-unavailable':
      return 'Der PC ist nicht mehr erreichbar – dort „Handy als Scanner“ neu öffnen und den neuen Code scannen.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return 'Keine Verbindung zum Vermittlungsdienst (Internetverbindung?).';
    case 'browser-incompatible':
      return 'Dieser Browser unterstützt keine direkte Verbindung (WebRTC).';
    case 'unavailable-id':
      return 'Kennung bereits vergeben – bitte erneut versuchen.';
    default:
      return 'Verbindung fehlgeschlagen' + (e instanceof Error && e.message ? `: ${e.message}` : '.');
  }
}

/** Adresse, die das Handy öffnet. Läuft die App lokal (localhost), wird die feste App-Adresse verwendet. */
export function scannerAdresse(kennung: string): string {
  const lokal = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  const basis = lokal || location.protocol !== 'https:' ? APP_ADRESSE : location.origin + location.pathname;
  return `${basis}#scanner=${kennung}`;
}

export function scannerKennungAusAdresse(hash: string): string | null {
  const m = hash.match(/#scanner=([a-z0-9-]{8,64})/);
  return m?.[1] ?? null;
}

// ---------- PC-Seite ----------

export interface Empfaenger {
  kennung: string;
  beenden(): void;
}

export async function empfangen(
  rueckmeldung: {
    verbunden: (geraet: string) => void;
    getrennt: () => void;
    fehler: (text: string) => void;
    /** liefert die Rückmeldung, die auf dem Handy angezeigt wird */
    code: (text: string) => { ok: boolean; text: string };
  }
): Promise<Empfaenger> {
  const kennung = PRAEFIX + Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, '0')).join('');
  const peer = await peerErzeugen(kennung);
  let aktiv: DataConnection | null = null;
  peer.on('connection', (conn) => {
    // nur ein Handy zur Zeit
    if (aktiv?.open) {
      conn.on('open', () => conn.close());
      return;
    }
    aktiv = conn;
    conn.on('data', (d) => {
      const n = d as Nachricht;
      if (n?.art === 'hallo') rueckmeldung.verbunden(String(n.geraet).slice(0, 60));
      if (n?.art === 'code' && typeof n.text === 'string') {
        const r = rueckmeldung.code(n.text.slice(0, 20000));
        conn.send({ art: 'antwort', nr: n.nr, ...r } satisfies Nachricht);
      }
    });
    conn.on('close', () => {
      if (aktiv === conn) {
        aktiv = null;
        rueckmeldung.getrennt();
      }
    });
  });
  peer.on('disconnected', () => {
    if (!peer.destroyed) peer.reconnect();
  });
  peer.on('error', (e) => rueckmeldung.fehler(fehlerText(e)));
  return {
    kennung,
    beenden: () => peer.destroy(),
  };
}

// ---------- Handy-Seite ----------

export interface Sender {
  senden(text: string): void;
  beenden(): void;
}

export async function verbinden(
  kennung: string,
  rueckmeldung: { verbunden: () => void; getrennt: () => void; fehler: (text: string) => void; antwort: (ok: boolean, text: string) => void }
): Promise<Sender> {
  const peer = await peerErzeugen();
  const conn = peer.connect(kennung, { reliable: true });
  let nr = 0;
  const zeit = setTimeout(() => {
    if (!conn.open) rueckmeldung.fehler('Der PC antwortet nicht – dort „Handy als Scanner“ geöffnet lassen und erneut versuchen.');
  }, 15000);
  conn.on('open', () => {
    clearTimeout(zeit);
    conn.send({ art: 'hallo', geraet: navigator.userAgent.match(/\(([^;)]+)/)?.[1] ?? 'Handy' } satisfies Nachricht);
    rueckmeldung.verbunden();
  });
  conn.on('data', (d) => {
    const n = d as Nachricht;
    if (n?.art === 'antwort') rueckmeldung.antwort(!!n.ok, String(n.text));
  });
  conn.on('close', () => rueckmeldung.getrennt());
  peer.on('error', (e) => rueckmeldung.fehler(fehlerText(e)));
  return {
    senden: (text) => {
      if (conn.open) conn.send({ art: 'code', text, nr: ++nr } satisfies Nachricht);
      else rueckmeldung.fehler('Nicht verbunden.');
    },
    beenden: () => peer.destroy(),
  };
}
