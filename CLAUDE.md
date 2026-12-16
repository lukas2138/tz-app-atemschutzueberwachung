# Regeln für Änderungen an tz-app-atemschutzueberwachung

## Anleitung immer mitpflegen (verbindlich)

`anleitung.html` beschreibt die Nutzung und alle Möglichkeiten der App. **Bei jeder Änderung** an Funktionen,
Bedienung, Knopf- oder Feldbeschriftungen, Formaten, PDF-Ausgabe, Weitergabe/Einlesen, Erinnerung, Übergabe an das
Einsatztagebuch, Grenzen oder Verhalten **wird `anleitung.html` im selben Commit angepasst**. Die Anleitung darf nie etwas
beschreiben, das es nicht (mehr) gibt, und muss jede neue Funktion enthalten. Danach `README.md` auf Stimmigkeit prüfen.
`test/anleitung.test.ts` prüft, dass jeder Knopf der App in der Anleitung vorkommt.

Ausnahme: rein interne Änderungen ohne sichtbare Auswirkung (Refactoring, Tests, Build).

## Weitere Arbeitsweise

- Vom Nutzer im Chat genannte Issues als GitHub-Issue im Repo anlegen und mit `Fixes #n` im Commit schließen.
- Sprache in Oberfläche, Anleitung, Commits und Issues: Deutsch.
- `npm run build` (Typprüfung + Tests + Build) muss vor dem Push durchlaufen.
- Link und QR-Code verwenden die feste Adresse `https://atemschutzueberwachung.tz-lehrte.de/` (`src/codec.ts`, `APP_ADRESSE`).
- Grundsätze der App: Layout nach Vorlage „Formblatt Atemschutzüberwachung“ (Anlage 5 zur THW-DV 7), PDF DIN A4 quer mit
  3 Trupps je Seite; optionale Zusatzangaben (Lage, Skizze je Bogen; Auftrag, Gefahrstoffe, Geräteart je Trupp);
  Erinnerung nach den Minuten im Spaltenkopf (10/20/30 nach Anschließen) – keine eigenen Rechenregeln erfinden;
  abgeschlossene Überwachungen sind unveränderlich (Prüfsumme); Daten bleiben lokal.
- Schnittstelle zur App Einsatztagebuch (`tz-app-einsatztagebuch`):
  - Jede PDF enthält die eingebettete Datei `tz-atemschutz.json` (Format `tz-atemschutz`, siehe `src/codec.ts`).
    `src/pdfdaten.ts` gibt es gleichlautend in tz-app-meldung, tz-app-atemschutzueberwachung, tz-app-abstuetzen und
    tz-app-einsatztagebuch – Änderungen in allen vier Repos nachziehen. Das ETB liest das Format in `src/atemschutz.ts`.
  - Direkte Übergabe per `postMessage` (`src/etb.ts`): ETB mit `#atemschutz-empfang` öffnen → `tz-etb-bereit` →
    `tz-atemschutz` { name, pdf } → `tz-etb-ergebnis`.
  - Bereits geöffnete ETB-Tabs: unsichtbares iframe `bruecke.html` des ETB (`EtbBruecke`), Nachricht `tz-atemschutz` { pdf };
    die Brücke erreicht die Tabs über BroadcastChannel `tz-etb-meldung`.
- Verbindung zu einem Einsatztagebuch auf einem anderen Gerät (Issue #3): `src/kopplung.ts` (Technik, gleichlautend in
  tz-app-einsatztagebuch, tz-app-meldung, tz-app-einsatzauftrag, tz-app-atemschutzueberwachung und tz-app-abstuetzen, samt
  `test/kopplung.test.ts`) und `src/geraete.ts` (Bedienung, gleichlautend in den vier sendenden Apps). Änderungen überall
  nachziehen, sonst verstehen sich die Apps nicht mehr. `VITE_PEER_SERVER` muss in allen Apps gleich sein.
- Kopplung ohne Internet (Issue #4): `src/offline.ts` (Code und Leitung), `src/codeaustausch.ts` (QR-Code, Datei, Kamera, Handscanner),
  `src/qrleser.ts` und `test/offline.test.ts`, ebenfalls gleichlautend in allen fünf Apps. Ändert sich der Aufbau des Codes, die Ziffer im
  Kennzeichen (`TKA1`/`TKB1`) erhöhen. `public/sw.js` ist bis auf den Namen des Zwischenspeichers in allen fünf gleich; was die
  Übergabe braucht, muss ohne Netz verfügbar sein (nicht erst bei Bedarf laden).
