# Condense

Packt, verkleinert und konvertiert PBR-Texturen. Für Windows, später auch für Mac.

- `core`: Rechenkern in Rust, ohne Oberfläche. Jede Datei wird nach dem Speichern wieder gelesen und mit der Rechnung verglichen.
- `app`: Fenster, Dateien und Export (Tauri).
- `ui`: Oberfläche. Sie braucht keinen Bauschritt.
- `tests/start.mjs`: startet das fertige Programm unter Windows und prüft einen Export Pixel für Pixel.

Bauen: `cargo test --workspace`, dann im Ordner `app`: `npx @tauri-apps/cli@2 build`.

Projekte (`.condense`) sind JSON. Sie merken sich jede Textur relativ zum Projekt und mit vollem Pfad. `ui/projekt.js` beschreibt den Inhalt, `app/src/project.rs` die Pfade und die Sicherung.
