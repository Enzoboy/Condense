# Condense

Packt, verkleinert und konvertiert PBR-Texturen. Für Windows, später auch für Mac.

- `core`: Rechenkern in Rust, ohne Oberfläche. Jede Datei wird nach dem Speichern wieder gelesen und mit der Rechnung verglichen.
- `app`: Fenster, Dateien und Export (Tauri).
- `ui`: Oberfläche. Sie braucht keinen Bauschritt.
- `tests/start.mjs`: startet das fertige Programm unter Windows und prüft einen Export Pixel für Pixel.

Bauen: `cargo test --workspace`, dann im Ordner `app`: `npx @tauri-apps/cli@2 build`.

Projekte (`.condense`) sind JSON. Sie merken sich jede Textur relativ zum Projekt und mit vollem Pfad. `ui/projekt.js` beschreibt den Inhalt, `app/src/project.rs` die Pfade und die Sicherung.

## Vorlagen, Neuladen, volle Auflösung

- Eigene Vorlagen liegen als `vorlagen.json` im Datenordner des Programms. Sie merken sich je Kanal die Bedeutung (AO, Roughness und so weiter), nicht die Datei.
- `ui/frisch.js` fragt alle 1,5 Sekunden nach Datum und Größe der Quellen. Erst wenn eine geänderte Datei zweimal gleich aussieht, wird sie neu geladen. Rückgängig und Speicherzeichen bleiben davon unberührt.
- Vorschaubilder haben höchstens 2048 Pixel. `ui/kacheln.js` holt beim Zoomen den sichtbaren Teil in voller Auflösung (`part` in `app/src/main.rs`).
- 16 Bit gibt es für PNG und TIFF. Neue Ausgaben bekommen sie von selbst, wenn eine Normal Map oder Höhe mit 16 Bit darin liegt.

## Prüfung, Live-Export, Dateinamen

- `core/src/inspect.rs` misst jede Textur beim Laden. `ui/pruefung.js` macht daraus Funde. Ein Verdacht ist immer als solcher gekennzeichnet.
- Richtung einer Normal Map: Steigungen nach rechts und nach unten müssen zur selben Höhe gehören. Das passt nur mit dem richtigen Vorzeichen von Grün. Unklare Fälle meldet Condense nicht.
- Live-Export: `livePulse` in `ui/app.js` vergleicht den Stand jeder Ausgabe mit dem zuletzt geschriebenen. Fremde Dateien ersetzt er nur nach einer Frage. Er ist nach jedem Start aus.
- Gepackte Quellen (ORM, RMA, MRA, Mask Map, glTF) stehen mit ihrer Belegung unter `LAY` in `ui/model.js`.
- Der Installer trägt den Rechtsklick im Explorer ein (`app/hooks.nsh`).

## Claude

Das Chatfenster startet das installierte Claude Code (`app/src/chat.rs`), je Nachricht ein Aufruf. Die Anmeldung macht der Nutzer in Claude Code selbst, Condense sieht keine Zugangsdaten. Claude Code hat dort nur vier Werkzeuge (`app/src/tools.json`). Es ruft sie über `condense --mcp` (`app/src/mcp.rs`), das offene Fenster führt sie aus (`ui/claude.js`). Den Export startet nur der Nutzer.

`tests/claude.test.mjs` prüft die Regeln, `tests/api.mjs` ersetzt in der Prüfung die Schnittstelle von Anthropic.

Vor einer Weitergabe von Condense: Regeln von Anthropic prüfen, https://code.claude.com/docs/en/legal-and-compliance.
