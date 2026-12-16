// Verbindung zwischen zwei Geräten (src/kopplung.ts) mit nachgebildetem Vermittlungsdienst.
// Gleichlautend in allen fünf Apps.
import type { Peer } from 'peerjs';
import { afterEach, describe, expect, it } from 'vitest';
import { CodeAngebot, EtbEmpfang, EtbVerbindung, codeAnzeige, codeErzeugen, codeLesen, koppeln, type Geraet, type Kopplung, type PeerFabrik } from '../src/kopplung';

class Sender {
  private h: Record<string, ((x?: unknown) => void)[]> = {};
  on(art: string, f: (x?: unknown) => void): this {
    (this.h[art] ??= []).push(f);
    return this;
  }
  los(art: string, x?: unknown): void {
    for (const f of this.h[art] ?? []) f(x);
  }
}
class Leitung extends Sender {
  open = true;
  gegen!: Leitung;
  send(d: unknown): void {
    if (this.open) queueMicrotask(() => this.gegen.los('data', structuredClone(d)));
  }
  close(): void {
    if (!this.open) return;
    this.open = this.gegen.open = false;
    queueMicrotask(() => (this.los('close'), this.gegen.los('close')));
  }
}
const netz = new Map<string, Knoten>();
let nr = 0;
class Knoten extends Sender {
  destroyed = false;
  leitungen: Leitung[] = [];
  constructor(readonly id: string) {
    super();
    setTimeout(() => {
      if (netz.has(id)) return this.los('error', Object.assign(new Error('belegt'), { type: 'unavailable-id' }));
      netz.set(id, this);
      this.los('open');
    });
  }
  connect(id: string): Leitung {
    const a = new Leitung();
    const b = new Leitung();
    [a.gegen, b.gegen] = [b, a];
    queueMicrotask(() => {
      const ziel = netz.get(id);
      if (!ziel) return this.los('error', Object.assign(new Error('weg'), { type: 'peer-unavailable' }));
      this.leitungen.push(a);
      ziel.leitungen.push(b);
      ziel.los('connection', b);
      queueMicrotask(() => a.los('open'));
    });
    return a;
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (netz.get(this.id) === this) netz.delete(this.id);
    for (const l of this.leitungen) l.close();
    this.los('close');
  }
}
const fabrik: PeerFabrik = async (id) => new Knoten(id ?? `zufall-${nr++}`) as unknown as Peer;

const aufraeumen: (() => void)[] = [];
afterEach(() => {
  for (const f of aufraeumen.splice(0)) f();
  netz.clear();
});

async function gekoppelt(zulassen = true): Promise<{ geraete: Geraet[]; k: Promise<Kopplung>; code: string }> {
  const geraete: Geraet[] = [];
  const a = await CodeAngebot.erstellen(
    {
      etb: 'etb1',
      einsatz: () => 'Hochwasser',
      anfrage: (x) => x && (zulassen ? x.zulassen() : x.ablehnen()),
      gekoppelt: (g) => geraete.push(g),
      vorbei: () => undefined,
    },
    fabrik
  );
  return { geraete, code: a.code, k: koppeln(a.code, 'meldung', 'PC Funk', { wartet: () => undefined, abbruch: new AbortController().signal }, fabrik) };
}
function etb(geraete: Geraet[], dokument = async (): Promise<string> => 'liegt im Posteingang'): EtbEmpfang {
  const e = new EtbEmpfang({ etb: 'etb1', geraet: (id) => geraete.find((g) => g.id === id), einsatz: () => 'Hochwasser', dokument, geaendert: () => undefined }, fabrik);
  e.start();
  aufraeumen.push(() => e.stop());
  return e;
}
function app(k: Kopplung): EtbVerbindung {
  const v = new EtbVerbindung(k, () => undefined, fabrik);
  aufraeumen.push(() => v.beenden());
  return v;
}
const kurz = (): Promise<void> => new Promise((ok) => setTimeout(ok, 20));

describe('Code', () => {
  it('hat 6 gut unterscheidbare Zeichen', () => {
    for (let i = 0; i < 500; i++) expect(codeErzeugen()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });
  it('wird mit Strich angezeigt und in jeder Schreibweise gelesen', () => {
    expect(codeAnzeige('K7M4PX')).toBe('K7M-4PX');
    for (const t of ['K7M-4PX', 'k7m4px', ' k7m 4px ', 'K7M–4PX']) expect(codeLesen(t)).toBe('K7M4PX');
    for (const t of ['', 'K7M4P', 'K7M4PXX', 'K7M4P0', 'K7M4PI']) expect(codeLesen(t)).toBeNull();
  });
});

describe('Koppeln und übergeben', () => {
  it('koppelt nach dem Zulassen, verbindet und bestätigt die Übergabe', async () => {
    const { geraete, k } = await gekoppelt();
    const kopplung = await k;
    expect(kopplung).toMatchObject({ etb: 'etb1', name: 'PC Funk', einsatz: 'Hochwasser' });
    expect(geraete[0]).toMatchObject({ id: kopplung.id, schluessel: kopplung.schluessel, app: 'meldung', name: 'PC Funk' });
    let bekommen: Uint8Array | null = null;
    const e = etb(geraete, (async (d: { pdf: Uint8Array }) => ((bekommen = d.pdf), 'ok')) as never);
    await kurz();
    const v = app(kopplung);
    expect(await v.verbinden()).toBe(true);
    expect(e.verbunden(kopplung.id)).toBe(true);
    expect(await v.senden(new Uint8Array([1, 2, 3]))).toEqual({ ok: true, text: 'ok' });
    expect([...bekommen!]).toEqual([1, 2, 3]);
  });

  it('meldet eine Ablehnung und einen falschen Code', async () => {
    const { k, geraete } = await gekoppelt(false);
    await expect(k).rejects.toThrow('abgelehnt');
    expect(geraete).toEqual([]);
    await expect(koppeln('ZZZZZZ', 'meldung', 'x', { wartet: () => undefined, abbruch: new AbortController().signal }, fabrik)).rejects.toThrow('nicht (mehr) gültig');
  });

  it('gibt Fehler beim Ablegen an das sendende Gerät zurück', async () => {
    const { geraete, k } = await gekoppelt();
    const kopplung = await k;
    etb(geraete, async () => Promise.reject(new Error('Speicher voll')));
    await kurz();
    const v = app(kopplung);
    await v.verbinden();
    expect(await v.senden(new Uint8Array([1]))).toEqual({ ok: false, text: 'Speicher voll' });
  });

  it('weist einen falschen Schlüssel auf beiden Seiten ab', async () => {
    const { geraete, k } = await gekoppelt();
    const kopplung = await k;
    const e = etb(geraete);
    await kurz();
    const v = app({ ...kopplung, schluessel: 'falsch' });
    expect(await v.verbinden()).toBe(false);
    expect(v.grund).toContain('nicht das gekoppelte');
    expect(e.verbunden(kopplung.id)).toBe(false);
    // Gerät, das den Schlüssel nicht kennt und die Prüfung des ETB übergeht
    const p = (await fabrik()) as unknown as Knoten;
    await kurz();
    const c = p.connect('tz-etb-etb1');
    c.on('open', () => c.send({ art: 'hallo', id: kopplung.id, n: 'x' }));
    c.on('data', (d) => (d as { art: string }).art === 'frage' && c.send({ art: 'beweis', p: 'geraten' }));
    await kurz();
    expect(c.open).toBe(false);
    expect(e.verbunden(kopplung.id)).toBe(false);
  });

  it('nimmt ohne Nachweis keine Dokumente an', async () => {
    const { geraete, k } = await gekoppelt();
    await k;
    let n = 0;
    etb(geraete, async () => (n++, 'ok'));
    await kurz();
    const p = (await fabrik()) as unknown as Knoten;
    await kurz();
    const c = p.connect('tz-etb-etb1');
    c.on('open', () => c.send({ art: 'dokument', id: '1', pdf: new Uint8Array([1]).buffer }));
    await kurz();
    expect(n).toBe(0);
  });

  it('trennt entfernte Geräte und sagt ihnen Bescheid', async () => {
    const { geraete, k } = await gekoppelt();
    const kopplung = await k;
    const e = etb(geraete);
    await kurz();
    const v = app(kopplung);
    await v.verbinden();
    geraete.length = 0;
    e.trennen(kopplung.id);
    await kurz();
    expect(v.stand).toBe('unbekannt');
    await expect(v.senden(new Uint8Array([1]))).rejects.toThrow('Keine Verbindung');
  });

  it('übergibt auch über eine ohne Internet aufgebaute Leitung', async () => {
    const a = new Leitung();
    const b = new Leitung();
    [a.gegen, b.gegen] = [b, a];
    const e = etb([]);
    const v = EtbVerbindung.direkt(a as never, 'PC Bau', () => undefined);
    aufraeumen.push(() => v.beenden());
    e.direktAnnehmen(b as never, { id: 'x', name: 'PC Bau', app: 'abstuetzung', schluessel: '', seit: '' });
    await kurz();
    expect(v.stand).toBe('verbunden');
    expect(e.verbunden('x')).toBe(true);
    expect(await v.senden(new Uint8Array([1]))).toEqual({ ok: true, text: 'liegt im Posteingang' });
    // Abmelden beim Vermittlungsdienst berührt diese Verbindung nicht
    e.stop();
    expect(e.verbunden('x')).toBe(true);
    b.close();
    await kurz();
    expect(v.stand).toBe('getrennt');
    expect(await v.verbinden()).toBe(false);
    expect(e.verbunden('x')).toBe(false);
  });
});
