// Helles/dunkles Layout. Standard ist „Automatisch“ = Systemeinstellung des Browsers (prefers-color-scheme).
// Die Wahl gilt für App, Anleitung und Impressum und bleibt auf dem Gerät gespeichert.
// Ein kleines Skript im <head> jeder Seite setzt die gespeicherte Wahl schon vor dem Zeichnen (kein Aufblitzen).
// Die PDF ist davon nicht betroffen – sie bleibt immer schwarz auf weiß.

export type Thema = 'auto' | 'hell' | 'dunkel';

export const THEMA_SCHLUESSEL = 'tz-thema';
const REIHENFOLGE: Thema[] = ['auto', 'hell', 'dunkel'];
// Symbole als SVG – Schriftzeichen wie ◐ fehlen in manchen Schriften
const SVG = (inhalt: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inhalt}</svg>`;
const ANZEIGE: Record<Thema, { symbol: string; text: string }> = {
  auto: { symbol: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>'), text: 'Automatisch' },
  hell: {
    symbol: SVG('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    text: 'Hell',
  },
  dunkel: { symbol: SVG('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'), text: 'Dunkel' },
};

export function themaLesen(): Thema {
  try {
    const t = localStorage.getItem(THEMA_SCHLUESSEL);
    return t === 'hell' || t === 'dunkel' ? t : 'auto';
  } catch {
    return 'auto';
  }
}

export function themaAnwenden(t: Thema): void {
  if (t === 'auto') delete document.documentElement.dataset.thema;
  else document.documentElement.dataset.thema = t;
  try {
    if (t === 'auto') localStorage.removeItem(THEMA_SCHLUESSEL);
    else localStorage.setItem(THEMA_SCHLUESSEL, t);
  } catch {
    /* Speichern nicht möglich – gilt dann nur bis zum Neuladen */
  }
}

/** Verbindet den Umschalter (Automatisch → Hell → Dunkel → Automatisch …). */
export function themaKnopf(knopf: HTMLElement): void {
  const zeigen = (): void => {
    const t = themaLesen();
    const a = ANZEIGE[t];
    const symbol = knopf.querySelector('[data-thema-symbol]');
    const text = knopf.querySelector('[data-thema-text]');
    if (symbol) symbol.innerHTML = a.symbol;
    if (text) text.textContent = a.text;
    knopf.title = `Darstellung: ${a.text} – tippen zum Wechseln (Automatisch = Systemeinstellung)`;
  };
  knopf.addEventListener('click', () => {
    const jetzt = REIHENFOLGE.indexOf(themaLesen());
    themaAnwenden(REIHENFOLGE[(jetzt + 1) % REIHENFOLGE.length] ?? 'auto');
    zeigen();
  });
  zeigen();
}

// Seiten ohne eigenes Skript (Anleitung) binden den Umschalter hierüber ein.
const k = typeof document !== 'undefined' ? document.getElementById('btn-thema') : null;
if (k && !k.dataset.verbunden) {
  k.dataset.verbunden = '1';
  themaKnopf(k);
}
