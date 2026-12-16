# TZ-App Atemschutzüberwachung

Web-App für das **Formblatt Atemschutzüberwachung (Anlage 5 zur THW-DV 7)** – Trupps überwachen mit Laufzeit und
Erinnerung, als PDF weiterschicken und an ein Einsatztagebuch übergeben. Alles läuft im Browser, kein Login, kein Server,
keine Cloud.

**Aufruf:** https://atemschutzueberwachung.tz-lehrte.de/ (GitHub Pages)

## Funktionen

Die ausführliche Bedienungsanleitung steht in der App unter **„Anleitung“** (auf dem Handy „?“) (`anleitung.html`).
**Sie wird bei jeder Änderung der App mit angepasst** (siehe `CLAUDE.md`).

- **Felder wie Vorlage**: Datum, Einsatzstelle, Verantwortlich; je Trupp Funkrufname, Truppführer/in und bis zu drei
  Helfer/innen (Name, OV) mit PA-Nr.; Überwachung Start, Anschließen, 1/3 Einsatz, 2/3 Einsatz, Ende (Druck und Uhrzeit,
  0/0/10/20/30 Minuten); Bemerkung, Einsatzziel, Rückzug. Datum `TTMMMJJ`, Uhrzeit `hhmm`.
- **Beliebig viele Trupps** (Trupp blau, Sicherheitstrupp gelb), Reihenfolge änderbar.
- **„Jetzt“** erfasst Druck und Uhrzeit mit einem Tipp; Einsatzziel/Rückzug mit optionalem Druck (Vermerk in der Bemerkung).
- **Laufzeit und Erinnerung**: Uhr je Trupp ab Anschließen; 1/3, 2/3 und Ende werden nach 10, 20 und 30 Minuten fällig –
  rote Markierung, Alarmleiste, Ton, Vibration; Bildschirm bleibt an, solange ein Trupp im Einsatz ist.
- **Zusatzangaben (optional)**: Lage und Skizze (zeichnen oder Bild) je Bogen; Auftrag, Gefahrstoffe, Geräteart je Trupp.
- **Abschließen** mit freiwilliger Unterschrift der/des Verantwortlichen schreibt den Bogen fest (Prüfsumme SHA-256).
- **PDF** (DIN A4 quer, Vektortext) nach Vorlage, 3 Trupps je Seite, Zusatzangaben in eigener Spalte, Lage/Skizze auf
  Beiblatt; freie Plätze werden nach dem Abschluss entwertet. Die PDF enthält die Daten als eingebettete Datei
  `tz-atemschutz.json` und lässt sich wieder einlesen.
- **Weitergabe**: PDF teilen (Teilen-Menü), Link, QR-Code (mehrteilig bei großen Bögen), QR-Codes als PDF,
  Handy als QR-Scanner für den PC – auch für laufende Überwachungen (Weiterführen auf anderem Gerät).
- **Übergabe an das Einsatztagebuch** (`tz-app-einsatztagebuch`): „→ An ETB übergeben“ bereitet im ETB einen Eintrag mit der
  PDF als Anlage vor – in einem bereits geöffneten ETB-Tab (über `bruecke.html` des ETB und BroadcastChannel), sonst in einem
  neuen Tab; auf anderen Geräten die PDF im ETB über „⛑ Atemschutz übernehmen“ einlesen.
- **Verbindung zu einem anderen Gerät**: „⇆ Mit ETB verbinden“ koppelt die App über einen 6-stelligen Code mit dem Einsatztagebuch
  auf einem anderen PC (WebRTC über PeerJS, Internet nötig). „→ An ETB übergeben“ geht dann in dessen Posteingang.
  Ohne Internet, im selben WLAN: „Ohne Internet koppeln“ per QR-Code, Datei oder Handscanner in beide Richtungen.
- Helles/dunkles Layout, offline-fähig (PWA), Sicherung aller Überwachungen als Datei.

## Aufbau

TypeScript (strict) mit [Vite](https://vite.dev/), Tests mit Vitest. GitHub Actions baut bei jedem Push auf `main`
und veröffentlicht `dist/` auf GitHub Pages (`.github/workflows/pages.yml`).
In den Repository-Einstellungen muss unter *Settings → Pages → Source* „GitHub Actions“ gewählt und als
*Custom domain* `atemschutzueberwachung.tz-lehrte.de` eingetragen sein (DNS: CNAME `atemschutzueberwachung` → `lukas2138.github.io`).

| Pfad | Inhalt |
|---|---|
| `index.html`, `src/style.css` | Oberfläche (Design wie TZ-App Einsatztagebuch/Meldung) |
| `anleitung.html` | Anleitung – bei jeder Änderung mitpflegen |
| `src/main.ts` | Bedienung, Laufzeit und Erinnerung |
| `src/atemschutz.ts` | Fachlogik: Messpunkte, Fälligkeiten, Abschluss, Prüfsumme, Zusammenführen |
| `src/typen.ts` | Datentypen |
| `src/pdf.ts` | PDF nach Vorlage (A4 quer) mit pdf-lib |
| `src/pdfdaten.ts` | Daten in der PDF einbetten/auslesen (gleichlautend in Meldung und ETB) |
| `src/codec.ts` | Link/QR-Kodierung, Datei |
| `src/etb.ts` | Übergabe an das Einsatztagebuch (postMessage, Brücke zu offenen ETB-Tabs) |
| `src/kopplung.ts`, `src/geraete.ts` | Verbindung zum Einsatztagebuch auf einem anderen Gerät (PeerJS/WebRTC) |
| `src/offline.ts`, `src/codeaustausch.ts` | Kopplung ohne Internet: Code bauen/lesen, anzeigen und einlesen |
| `src/fernscanner.ts` | Handy als QR-Scanner für den PC (PeerJS/WebRTC) |
| `src/qr.ts`, `src/qrleser.ts` | QR-Code erzeugen und lesen |
| `src/unterschrift.ts`, `src/thema.ts`, `src/zeit.ts` | Zeichenfeld (Unterschrift, Skizze), hell/dunkel, Zeitformate |
| `src/speicher.ts` | localStorage |
| `test/` | Tests |

```bash
npm ci
npm run dev        # Entwicklungsserver
npm test           # Tests
npm run build      # Typprüfung + Tests + Build nach dist/
```

Für einen lokalen Test der ETB-Übergabe: `VITE_ETB_ADRESSE=http://localhost:5174/ npm run dev`.

## Lizenzen

- pdf-lib: MIT · PeerJS: MIT · fflate: MIT · qrcode-generator (Kazuhiko Arase): MIT · jsQR (Cosmo Wolfe): Apache 2.0
- Layout nach dem „Formblatt Atemschutzüberwachung“ (Anlage 5 zur THW-DV 7); oben rechts nur der Schriftzug, ohne Bildzeichen
