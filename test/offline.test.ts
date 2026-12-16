// Kopplungscode ohne Internet (src/offline.ts, src/codeaustausch.ts). Gleichlautend in allen fünf Apps.
// Der Verbindungsaufbau selbst braucht einen Browser und wird hier nicht geprüft.
import { describe, expect, it } from 'vitest';
import { alsSdp, ausSdp, base32, base32Lesen, codeBauen, codeZerlegen, type Daten } from '../src/offline';

const daten: Daten = {
  kennung: 'deadbeef',
  ufrag: 'x9+/',
  pwd: 'abcdefghijklmnopqrstuvwx',
  fingerabdruck: '0f'.repeat(32),
  adressen: [
    { ip: '192.168.1.20', port: 54321 },
    { ip: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d.local', port: 9 },
    { ip: 'fd00:0000:0000:0000:0000:0000:0000:0001', port: 65535 },
  ],
};
const angebot: Daten = { ...daten, app: 'abstuetzung', name: 'PC Führung' };

describe('Kopplungscode', () => {
  it('kommt unverändert zurück', () => {
    expect(codeZerlegen(codeBauen(angebot), 'angebot')).toEqual(angebot);
    expect(codeZerlegen(codeBauen(daten), 'antwort')).toEqual(daten);
  });
  it('gilt auch für die längeren Zugangsdaten von Firefox', () => {
    const d = { ...daten, ufrag: '1a2b3c4d', pwd: '0123456789abcdef0123456789abcdef' };
    expect(codeZerlegen(codeBauen(d), 'antwort')).toEqual(d);
  });
  it('übersteht Handscanner: nur Ziffern und Großbuchstaben ohne I, O, Y, Z', () => {
    const c = codeBauen(angebot);
    expect(c).toMatch(/^[0-9A-HJ-NP-X]+$/);
    expect(codeZerlegen(` ${c.toLowerCase().replace(/(.{10})/g, '$1 ')}\r\n`, 'angebot')).toEqual(angebot);
  });
  it('erkennt jeden einzelnen falschen und jeden fehlenden Buchstaben', () => {
    const c = codeBauen(angebot);
    for (let i = 4; i < c.length - 1; i++) {
      const falsch = c.slice(0, i) + (c[i] === 'A' ? 'B' : 'A') + c.slice(i + 1);
      expect(() => codeZerlegen(falsch, 'angebot'), `Stelle ${i}`).toThrow();
    }
    for (const n of [5, 20, c.length - 2]) expect(() => codeZerlegen(c.slice(0, n), 'angebot')).toThrow('unvollständig');
  });
  it('sagt, wenn der falsche der beiden Codes eingelesen wird', () => {
    expect(() => codeZerlegen(codeBauen(daten), 'angebot')).toThrow('Das ist die Antwort');
    expect(() => codeZerlegen(codeBauen(angebot), 'antwort')).toThrow('erste Code');
    expect(() => codeZerlegen('https://example.org', 'angebot')).toThrow('kein Kopplungscode');
    expect(() => codeZerlegen('TKA2ABCDEF', 'angebot')).toThrow('anderen Version');
  });
  it('wandelt Bytes beliebiger Länge', () => {
    for (let n = 0; n < 40; n++) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255);
      expect([...base32Lesen(base32(b))]).toEqual([...b]);
    }
  });
});

describe('Verbindungsdaten', () => {
  const zeile = (ip: string, port: number, art = 'udp'): string => `a=candidate:1 1 ${art} 2122260223 ${ip} ${port} typ host generation 0`;
  const kopf = ['v=0', 'a=ice-ufrag:abcd', 'a=ice-pwd:abcdefghijklmnopqrstuvwx', `a=fingerprint:sha-256 ${Array(32).fill('0F').join(':')}`];

  it('nimmt nur brauchbare Adressen, IPv6 nur ersatzweise', () => {
    const s = [...kopf, zeile('192.168.1.20', 5), zeile('127.0.0.1', 5), zeile('169.254.3.4', 5), zeile('fe80::1', 5), zeile('fd00::1', 5), zeile('192.168.1.20', 9, 'tcp')].join('\r\n');
    expect(ausSdp(s)).toEqual({ ufrag: 'abcd', pwd: 'abcdefghijklmnopqrstuvwx', fingerabdruck: '0f'.repeat(32), adressen: [{ ip: '192.168.1.20', port: 5 }] });
    expect(ausSdp([...kopf, zeile('fd00::1', 5)].join('\r\n')).adressen).toEqual([{ ip: 'fd00::1', port: 5 }]);
  });
  it('baut daraus wieder eine Beschreibung mit denselben Angaben', () => {
    const v4 = { ...daten, adressen: daten.adressen.slice(0, 2) };
    const { kennung: _, ...rest } = v4;
    expect(ausSdp(alsSdp(v4, 'angebot'))).toEqual(rest);
    expect(alsSdp(v4, 'angebot')).toContain('a=setup:active');
    expect(alsSdp(v4, 'antwort')).toContain('a=setup:passive');
  });
});
