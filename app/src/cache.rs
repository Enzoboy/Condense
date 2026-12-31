//! Geladene Quellen. Eine Datei wird neu gelesen, sobald sie sich auf der Festplatte ändert.

use condense_core::{load, Image};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

const BUDGET: usize = 1_500_000_000;

struct Entry {
    path: PathBuf,
    stamp: (Option<SystemTime>, u64),
    im: Arc<Image>,
}

/// Zuletzt benutzte Bilder stehen hinten
#[derive(Default)]
pub struct Cache(Mutex<Vec<Entry>>);

pub fn stamp(path: &Path) -> Result<(Option<SystemTime>, u64), String> {
    let m = std::fs::metadata(path).map_err(|_| format!("Die Datei fehlt: {}", path.display()))?;
    Ok((m.modified().ok(), m.len()))
}

pub fn text(s: &(Option<SystemTime>, u64)) -> String {
    format!("{s:?}")
}

impl Cache {
    pub fn get(&self, path: &Path) -> Result<Arc<Image>, String> {
        let now = stamp(path)?;
        {
            let mut l = self.0.lock().unwrap();
            if let Some(i) = l.iter().position(|e| e.path == path) {
                let e = l.remove(i);
                if e.stamp == now {
                    let im = e.im.clone();
                    l.push(e);
                    return Ok(im);
                }
            }
        }
        // Das Lesen dauert, darum ohne Sperre
        let im = Arc::new(load(path)?);
        let mut l = self.0.lock().unwrap();
        l.retain(|e| e.path != path);
        l.push(Entry { path: path.into(), stamp: now, im: im.clone() });
        let mut sum: usize = l.iter().map(|e| e.im.bytes()).sum();
        while sum > BUDGET && l.len() > 1 {
            sum -= l.remove(0).im.bytes();
        }
        Ok(im)
    }
}
