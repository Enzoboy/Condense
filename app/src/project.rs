//! Projektdateien und Sicherung. Den Inhalt kennt die Oberfläche, hier geht es um Pfade und sicheres Schreiben.

use condense_core::write;
use serde_json::Value;
use std::fs::File;
use std::path::{Component, Path, PathBuf};

pub const EXT: &str = "condense";
/// Neuere Projekte lehnt das Programm ab, statt beim Speichern etwas zu verlieren
const FORMAT: u64 = 1;

/// Weg von einem Ordner zu einer Datei, mit `/` auf jedem System. `None`: anderes Laufwerk.
fn relative(from: &Path, to: &Path) -> Option<String> {
    let (a, b): (Vec<_>, Vec<_>) = (from.components().collect(), to.components().collect());
    let same = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    if same == 0 || a[same..].iter().chain(&b[same..]).any(|c| !matches!(c, Component::Normal(_))) {
        return None;
    }
    let up = std::iter::repeat_n("..".to_string(), a.len() - same);
    Some(up.chain(b[same..].iter().map(|c| c.as_os_str().to_string_lossy().into_owned())).collect::<Vec<_>>().join("/"))
}

/// `a/../b` ohne Umweg. Sonst hätte dieselbe Datei zwei Pfade.
fn join(base: &Path, rel: &str) -> PathBuf {
    let mut p = base.to_path_buf();
    for part in rel.split('/') {
        match part {
            ".." => drop(p.pop()),
            "" | "." => {}
            x => p.push(x),
        }
    }
    p
}

fn textures(doc: &mut Value) -> impl Iterator<Item = &mut Value> {
    let mats = doc.get_mut("mats").and_then(Value::as_array_mut).into_iter().flatten();
    mats.flat_map(|m| m.get_mut("tex").and_then(Value::as_array_mut).into_iter().flatten()).filter(|t| t.is_object())
}

pub fn save(path: &Path, mut doc: Value) -> Result<(), String> {
    let base = path.parent().ok_or("Der Zielordner fehlt.")?.to_path_buf();
    let rel = |v: &Value| v.as_str().filter(|s| !s.is_empty()).and_then(|s| relative(&base, Path::new(s)));
    for t in textures(&mut doc) {
        if let Some(r) = rel(&t["path"]) {
            t["rel"] = r.into();
        }
    }
    if let Some(r) = rel(&doc["dir"]) {
        doc["dirRel"] = r.into();
    }
    write::write(path, &serde_json::to_vec_pretty(&doc).map_err(|e| e.to_string())?)
}

/// Liest ein Projekt und sucht die Texturen: zuerst neben dem Projekt, dann am alten Ort
pub fn open(path: &Path) -> Result<Value, String> {
    let data = std::fs::read(path).map_err(|e| format!("Projekt nicht lesbar: {e}"))?;
    let mut doc: Value = serde_json::from_slice(&data).map_err(|_| "Diese Datei ist kein Condense-Projekt.".to_string())?;
    match doc.get("format").and_then(Value::as_u64) {
        None => return Err("Diese Datei ist kein Condense-Projekt.".into()),
        Some(f) if f > FORMAT => return Err("Dieses Projekt kommt aus einer neueren Version von Condense.".into()),
        _ => {}
    }
    let base = path.parent().unwrap_or(Path::new("")).to_path_buf();
    for t in textures(&mut doc) {
        let near = t.get("rel").and_then(Value::as_str).map(|r| join(&base, r)).filter(|p| p.is_file());
        if let Some(p) = near {
            t["old"] = t["path"].clone();
            t["path"] = p.to_string_lossy().into_owned().into();
        }
    }
    let near = doc.get("dirRel").and_then(Value::as_str).map(|r| join(&base, r)).filter(|p| p.is_dir());
    let old = doc.get("dir").and_then(Value::as_str).map(PathBuf::from).filter(|p| p.is_dir());
    doc["dir"] = near.or(old).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default().into();
    Ok(doc)
}

/// Sicherung je Programmlauf. Solange die Sperrdatei gesperrt ist, lebt das Programm noch.
pub struct Backup {
    file: PathBuf,
    lock: PathBuf,
    _held: Option<File>,
}

impl Backup {
    pub fn new(dir: &Path) -> Self {
        let _ = std::fs::create_dir_all(dir);
        // Die Prozessnummer allein könnte sich nach einem Absturz wiederholen
        let time = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
        let name = format!("sicherung-{time}-{}", std::process::id());
        let lock = dir.join(format!("{name}.lock"));
        let held = File::create(&lock).ok().filter(|f| f.try_lock().is_ok());
        Backup { file: dir.join(format!("{name}.json")), lock, _held: held }
    }
    pub fn write(&self, data: &Value) -> Result<(), String> {
        write::write(&self.file, &serde_json::to_vec(data).map_err(|e| e.to_string())?)
    }
    pub fn clear(&self) {
        let _ = std::fs::remove_file(&self.file);
    }
    pub fn end(&self) {
        self.clear();
        let _ = std::fs::remove_file(&self.lock);
    }
    /// Sicherungen abgestürzter Läufe, neueste zuerst
    pub fn left(&self) -> Vec<PathBuf> {
        let Some(Ok(dir)) = self.file.parent().map(std::fs::read_dir) else { return vec![] };
        let mut found = vec![];
        for lock in dir.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "lock") && *p != self.lock) {
            if File::open(&lock).is_ok_and(|f| f.try_lock().is_ok()) {
                let _ = std::fs::remove_file(&lock);
            }
        }
        if let Ok(dir) = std::fs::read_dir(self.file.parent().unwrap()) {
            found.extend(dir.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "json") && !p.with_extension("lock").exists()));
        }
        found.sort();
        found.reverse();
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn dir(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("condense-projekt-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn projekt_findet_texturen_nach_dem_verschieben() {
        let d = dir("umzug");
        for f in ["alt/tex/a.png", "fest/b.png"] {
            write::write(&d.join(f), b"x").unwrap();
        }
        let p = |f: &str| join(&d, f).to_string_lossy().into_owned();
        let doc = json!({ "format": 1, "dir": p("alt/export"), "mats": [{ "tex": [{ "path": p("alt/tex/a.png") }, { "path": p("fest/b.png") }, { "path": p("weg.png") }] }] });
        save(&d.join("alt/projekt/x.condense"), doc).unwrap();
        std::fs::rename(d.join("alt"), d.join("neu")).unwrap();
        std::fs::create_dir(d.join("neu/export")).unwrap();
        let o = open(&d.join("neu/projekt/x.condense")).unwrap();
        let t = &o["mats"][0]["tex"];
        assert_eq!((t[0]["path"].as_str().unwrap(), t[0]["old"].as_str().unwrap()), (&*p("neu/tex/a.png"), &*p("alt/tex/a.png")));
        assert_eq!((t[1]["path"].as_str().unwrap(), t[2]["path"].as_str().unwrap()), (&*p("fest/b.png"), &*p("weg.png")));
        assert_eq!(o["dir"].as_str().unwrap(), p("neu/export"));
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn fremde_und_neuere_dateien_werden_abgelehnt() {
        let d = dir("fremd");
        for (text, want) in [("hallo", "kein Condense"), ("{}", "kein Condense"), ("[1]", "kein Condense"), (r#"{"format":2}"#, "neueren")] {
            std::fs::write(d.join("x"), text).unwrap();
            assert!(open(&d.join("x")).unwrap_err().contains(want), "{text}");
        }
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn sicherung_gehoert_nur_beendeten_laeufen() {
        let d = dir("sicherung");
        let old = Backup::new(&d);
        old.write(&json!({ "a": 1 })).unwrap();
        let file = old.file.clone();
        std::thread::sleep(std::time::Duration::from_millis(3));
        let new = Backup::new(&d);
        new.write(&json!({ "a": 2 })).unwrap();
        assert!(new.left().is_empty()); // der alte Lauf lebt noch
        drop(old); // wie bei einem Absturz: gibt nur die Sperre frei
        assert_eq!(new.left(), vec![file]);
        new.end();
        assert!(!new.file.exists() && !new.lock.exists());
        std::fs::remove_dir_all(d).unwrap();
    }
}
