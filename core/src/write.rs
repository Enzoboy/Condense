//! Dateien sicher schreiben: erst daneben, dann umbenennen. Ein Abbruch lässt nie eine halbe Datei zurück.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Macht aus einem Namen einen gültigen Dateinamen für Windows und Mac
pub fn clean(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }).collect();
    let s = s.trim().trim_end_matches(['.', ' ']).to_string();
    let base = s.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (base.len() == 4 && (base.starts_with("COM") || base.starts_with("LPT")) && base.ends_with(|c: char| c.is_ascii_digit()));
    if s.is_empty() { "Unbenannt".into() } else if reserved { format!("_{s}") } else { s }
}

/// Zeigen beide Pfade auf dieselbe Datei? Groß und klein, Links und `..` zählen nicht.
pub fn same_file(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

pub fn write(path: &Path, data: &[u8]) -> Result<(), String> {
    let dir = path.parent().ok_or("Der Zielordner fehlt.")?;
    fs::create_dir_all(dir).map_err(|e| format!("Ordner nicht anlegbar: {e}"))?;
    let mut name = path.file_name().ok_or("Der Dateiname fehlt.")?.to_os_string();
    name.push(format!(".{}.tmp", std::process::id()));
    let tmp: PathBuf = dir.join(name);
    let run = || -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, path)
    };
    run().map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Datei nicht schreibbar: {e}")
    })
}
