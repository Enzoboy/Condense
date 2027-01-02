// Ohne Konsolenfenster unter Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cache;
mod chat;
mod mcp;
mod project;

use cache::Cache;
use condense_core::{decode, encode, inspect, measure, pack, pack_part, write, Image, Look, Measure, Raster, Spec};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, Window, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};

const READABLE: [&str; 8] = ["png", "jpg", "jpeg", "tga", "tif", "tiff", "webp", "bmp"];
/// Größte Kante der Bilder, die nur zur Anzeige an die Oberfläche gehen
const VIEW: usize = 2048;
const THUMB: usize = 256;

type Shared = Arc<Cache>;

/// Schwere Arbeit läuft neben der Oberfläche
async fn heavy<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|_| "Interner Fehler beim Rechnen.".to_string())?
}

/// Antwort für die Oberfläche: Länge des Kopfs, Kopf als JSON, danach die Pixel
fn frame(head: &impl Serialize, parts: &[&[u8]]) -> Response {
    let mut j = serde_json::to_vec(head).unwrap_or_default();
    j.resize(j.len().next_multiple_of(4), b' ');
    let mut out = Vec::with_capacity(4 + j.len() + parts.iter().map(|p| p.len()).sum::<usize>());
    out.extend_from_slice(&(j.len() as u32).to_le_bytes());
    out.extend_from_slice(&j);
    parts.iter().for_each(|p| out.extend_from_slice(p));
    Response::new(out)
}

fn readable(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| READABLE.contains(&e.to_ascii_lowercase().as_str()))
}

/// Ordner durchsuchen. Verknüpfungen auf Ordner bleiben außen vor, sie könnten im Kreis führen.
fn walk(p: &Path, out: &mut Vec<PathBuf>) {
    let Ok(dir) = std::fs::read_dir(p) else { return };
    let mut list: Vec<_> = dir.flatten().collect();
    list.sort_by_key(|e| e.file_name());
    for e in list {
        match e.file_type() {
            Ok(t) if t.is_dir() => walk(&e.path(), out),
            Ok(_) if readable(&e.path()) => out.push(e.path()),
            _ => {}
        }
    }
}

#[derive(Serialize)]
struct Found {
    files: Vec<PathBuf>,
    /// Dateien, deren Format Condense nicht liest
    skipped: usize,
}

#[tauri::command]
async fn scan(paths: Vec<PathBuf>) -> Result<Found, String> {
    heavy(move || {
        let mut f = Found { files: vec![], skipped: 0 };
        for p in paths {
            if p.is_dir() {
                walk(&p, &mut f.files);
            } else if readable(&p) {
                f.files.push(p);
            } else {
                f.skipped += 1;
            }
        }
        let mut seen = std::collections::HashSet::new();
        f.files.retain(|p| seen.insert(p.clone()));
        Ok(f)
    })
    .await
}

#[derive(Serialize)]
struct Opened {
    name: String,
    folder: String,
    w: usize,
    h: usize,
    bits: u8,
    alpha: bool,
    bytes: u64,
    stamp: String,
    pw: usize,
    ph: usize,
    /// Zahlen für die Textur-Prüfung
    look: Look,
}

#[tauri::command]
async fn open(path: PathBuf, cache: State<'_, Shared>) -> Result<Response, String> {
    let cache = cache.inner().clone();
    heavy(move || {
        let st = cache::stamp(&path)?;
        let im = cache.get(&path)?;
        let (pw, ph, px) = im.preview(THUMB);
        let text = |s: Option<&std::ffi::OsStr>| s.map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let head = Opened {
            name: text(path.file_name()),
            folder: text(path.parent().and_then(|p| p.file_name())),
            w: im.w,
            h: im.h,
            bits: im.bits(),
            alpha: im.has_alpha(),
            bytes: st.1,
            stamp: cache::text(&st),
            pw,
            ph,
            look: inspect(&im),
        };
        Ok(frame(&head, &[&px]))
    })
    .await
}

/// Stand der Dateien auf der Festplatte, `None` für fehlende. So merkt die Oberfläche Änderungen aus anderen Programmen.
#[tauri::command]
async fn stamps(paths: Vec<PathBuf>) -> Result<Vec<Option<String>>, String> {
    heavy(move || Ok(paths.iter().map(|p| cache::stamp(p).ok().map(|s| cache::text(&s))).collect())).await
}

fn sources(cache: &Cache, paths: &[PathBuf]) -> Result<Vec<Arc<Image>>, String> {
    paths.iter().map(|p| cache.get(p)).collect()
}

fn packed(spec: &Spec, src: &[Arc<Image>]) -> Raster {
    pack(spec, &src.iter().map(|a| a.as_ref()).collect::<Vec<_>>())
}

struct Made {
    raster: Raster,
    file: Vec<u8>,
    back: Raster,
    m: Measure,
}

/// Packen, speichern, wieder lesen, vergleichen. Export und Anzeige gehen denselben Weg.
fn make(spec: &Spec, src: &[Arc<Image>]) -> Result<Made, String> {
    if spec.slots.iter().filter_map(|s| s.src).any(|i| i >= src.len()) {
        return Err("Eine Quelle fehlt.".into());
    }
    let raster = packed(spec, src);
    let file = encode(spec, &raster)?;
    let back = decode(spec.fmt, &file)?;
    if (back.w, back.h) != (raster.w, raster.h) {
        return Err("Die gespeicherte Datei hat eine falsche Größe.".into());
    }
    let m = measure(spec.kind, spec.writes_alpha(), &raster, &back);
    if !spec.lossy() && m.max > 0.0 {
        return Err("Die gespeicherte Datei weicht ab. Condense hält sie zurück.".into());
    }
    Ok(Made { raster, file, back, m })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Rendered {
    /// Echte Größe der Ausgabe
    full_w: usize,
    full_h: usize,
    /// Größe der Bilder für die Anzeige
    w: usize,
    h: usize,
    size: usize,
    max: f32,
    mean: f32,
    p99: f32,
    /// Datei und Rechnung sind gleich, dann folgt nur ein Bild
    same: bool,
    pixels: bool,
}

#[tauri::command]
async fn render(spec: Spec, paths: Vec<PathBuf>, pixels: bool, cache: State<'_, Shared>, shown: State<'_, Arc<Shown>>) -> Result<Response, String> {
    let cache = cache.inner().clone();
    let shown = shown.inner().clone();
    heavy(move || {
        let src = sources(&cache, &paths)?;
        let r = make(&spec, &src)?;
        let (fw, fh) = (r.raster.w, r.raster.h);
        let same = !spec.lossy();
        let mut head = Rendered { full_w: fw, full_h: fh, w: fw, h: fh, size: r.file.len(), max: r.m.max, mean: r.m.mean, p99: r.m.p99, same, pixels };
        if !pixels {
            return Ok(frame(&head, &[]));
        }
        let (w, h, a) = r.raster.view(VIEW);
        (head.w, head.h) = (w, h);
        if same {
            return Ok(frame(&head, &[&a]));
        }
        let (_, _, b) = r.back.view(VIEW);
        let e: Vec<u8> = measure::error_map(spec.kind, spec.writes_alpha(), &r.raster, &r.back, VIEW).iter().flat_map(|v| v.to_le_bytes()).collect();
        // Der Vergleich fragt gleich nach Ausschnitten in voller Auflösung
        // `same` ist hier schon zurückgekehrt, es geht also nur um Dateien mit Verlust
        if fw.max(fh) > VIEW {
            *shown.0.lock().unwrap() = Some((Shown::key(&spec, &src), Arc::new(r.back)));
        }
        Ok(frame(&head, &[&a, &b, &e]))
    })
    .await
}

/// Die zuletzt gezeigte Datei mit Verlust, wieder gelesen. Alles andere rechnet `part` direkt aus den Quellen.
#[derive(Default)]
struct Shown(Mutex<Option<(Key, Arc<Raster>)>>);

/// Die schwachen Verweise halten die Adressen frei. So kann eine neue Quelle nie wie die alte aussehen.
struct Key(String, Vec<Weak<Image>>);

impl PartialEq for Key {
    fn eq(&self, o: &Self) -> bool {
        self.0 == o.0 && self.1.len() == o.1.len() && self.1.iter().zip(&o.1).all(|(a, b)| a.ptr_eq(b))
    }
}

impl Shown {
    fn key(spec: &Spec, src: &[Arc<Image>]) -> Key {
        Key(format!("{spec:?}"), src.iter().map(Arc::downgrade).collect())
    }
    fn get(&self, spec: &Spec, src: &[Arc<Image>]) -> Result<Arc<Raster>, String> {
        let key = Self::key(spec, src);
        let mut l = self.0.lock().unwrap();
        if let Some((k, r)) = l.as_ref() {
            if *k == key {
                return Ok(r.clone());
            }
        }
        *l = None; // zwei große Bilder zugleich wären zu viel
        let r = Arc::new(make(spec, src)?.back);
        *l = Some((key, r.clone()));
        Ok(r)
    }
}

/// Ein Ausschnitt in voller Auflösung für die Anzeige, Lage in Pixeln der Ausgabe.
/// `side`: "before" gepackt ohne Verkleinern, "raw" vor dem Speichern, "out" gespeichert und wieder gelesen.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn part(spec: Spec, paths: Vec<PathBuf>, side: String, x: usize, y: usize, w: usize, h: usize, to: usize, cache: State<'_, Shared>, shown: State<'_, Arc<Shown>>) -> Result<Response, String> {
    let (cache, shown) = (cache.inner().clone(), shown.inner().clone());
    heavy(move || {
        let src = sources(&cache, &paths)?;
        let refs: Vec<&Image> = src.iter().map(|a| a.as_ref()).collect();
        let spec = if side == "before" { Spec { max: 0, ..spec } } else { spec };
        if spec.slots.iter().filter_map(|s| s.src).any(|i| i >= src.len()) {
            return Err("Eine Quelle fehlt.".into());
        }
        let (_, (fw, fh)) = condense_core::pack::size(&spec, &refs);
        let (x, y) = (x.min(fw - 1), y.min(fh - 1));
        let area = (x, y, w.clamp(1, fw - x), h.clamp(1, fh - y));
        // Verlustfrei gespeicherte Werte sind geprüft gleich, dafür genügt die Rechnung
        let r = if side == "out" && spec.lossy() { shown.get(&spec, &src)?.part(area) } else { pack_part(&spec, &refs, area) };
        let to = to.clamp(64, 4096);
        let k = measure::step(r.w, r.h, to);
        let (w, h, px) = r.view(to);
        Ok(frame(&serde_json::json!({ "w": w, "h": h, "k": k, "x": area.0, "y": area.1, "fw": area.2, "fh": area.3, "W": fw, "H": fh }), &[&px]))
    })
    .await
}

/// Die gepackten Werte in voller Größe, für die linke Seite des Vergleichs
#[tauri::command]
async fn before(spec: Spec, paths: Vec<PathBuf>, cache: State<'_, Shared>) -> Result<Response, String> {
    let cache = cache.inner().clone();
    heavy(move || {
        let r = packed(&Spec { max: 0, bits: 8, ..spec }, &sources(&cache, &paths)?);
        let (w, h, px) = r.view(VIEW);
        Ok(frame(&serde_json::json!({ "w": w, "h": h, "fullW": r.w, "fullH": r.h }), &[&px]))
    })
    .await
}

#[derive(Deserialize)]
struct Target {
    dir: PathBuf,
    /// Unterordner je Paket, leer heißt keiner
    folder: String,
    /// Dateiname ohne Endung
    name: String,
    fmt: condense_core::Format,
}

impl Target {
    fn path(&self) -> PathBuf {
        let base = if self.folder.is_empty() { self.dir.clone() } else { self.dir.join(write::clean(&self.folder)) };
        base.join(format!("{}.{}", write::clean(&self.name), self.fmt.ext()))
    }
}

#[derive(Serialize, Default)]
struct Plan {
    exists: usize,
    /// Zwei Ausgaben hätten denselben Namen
    double: Vec<String>,
    /// Hier würde eine geladene Quelle ersetzt
    source: Vec<String>,
}

fn plan(targets: &[Target], loaded: &[PathBuf]) -> Plan {
    let mut p = Plan::default();
    let mut seen = std::collections::HashSet::new();
    for t in targets {
        let f = t.path();
        let name = f.file_name().unwrap_or_default().to_string_lossy().into_owned();
        if !seen.insert(f.to_string_lossy().to_lowercase()) {
            p.double.push(name);
        } else if f.exists() {
            if loaded.iter().any(|q| write::same_file(q, &f)) { p.source.push(name) } else { p.exists += 1 }
        }
    }
    p
}

#[tauri::command]
async fn check_targets(targets: Vec<Target>, loaded: Vec<PathBuf>) -> Result<Plan, String> {
    heavy(move || Ok(plan(&targets, &loaded))).await
}

#[derive(Serialize, Debug)]
struct Written {
    size: usize,
    held: bool,
    p99: f32,
}

fn export(cache: &Cache, spec: &Spec, paths: &[PathBuf], target: &Target, loaded: &[PathBuf]) -> Result<Written, String> {
    let to = target.path();
    if loaded.iter().chain(paths).any(|q| write::same_file(q, &to)) {
        return Err("Dort liegt eine Quelle. Condense ersetzt keine Quellen.".into());
    }
    let r = make(spec, &sources(cache, paths)?)?;
    let held = spec.held(&r.m);
    if !held {
        write::write(&to, &r.file)?;
    }
    Ok(Written { size: r.file.len(), held, p99: r.m.p99 })
}

#[tauri::command]
async fn export_one(spec: Spec, paths: Vec<PathBuf>, target: Target, loaded: Vec<PathBuf>, cache: State<'_, Shared>) -> Result<Written, String> {
    let cache = cache.inner().clone();
    heavy(move || export(&cache, &spec, &paths, &target, &loaded)).await
}

#[tauri::command]
async fn pick_files(window: WebviewWindow) -> Result<Vec<PathBuf>, String> {
    heavy(move || {
        let l = window.dialog().file().set_parent(&window).set_title("Öffnen").add_filter("Texturen und Projekte", &[&READABLE[..], &[project::EXT]].concat()).blocking_pick_files();
        Ok(l.unwrap_or_default().into_iter().filter_map(|f| f.into_path().ok()).collect())
    })
    .await
}

#[tauri::command]
async fn pick_folder(window: WebviewWindow, start: Option<PathBuf>) -> Result<Option<PathBuf>, String> {
    heavy(move || {
        let mut d = window.dialog().file().set_parent(&window).set_title("Ordner für den Export");
        if let Some(s) = start.filter(|s| s.is_dir()) {
            d = d.set_directory(s);
        }
        Ok(d.blocking_pick_folder().and_then(|f| f.into_path().ok()))
    })
    .await
}

fn replace_box(window: &WebviewWindow, count: usize) -> bool {
    let text = if count == 1 { "Eine Datei ist schon da. Ersetzen?".to_string() } else { format!("{count} Dateien sind schon da. Ersetzen?") };
    window
        .dialog()
        .message(text)
        .title("Condense")
        .parent(window)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Ersetzen".into(), "Abbrechen".into()))
        .blocking_show()
}

#[tauri::command]
async fn ask_replace(window: WebviewWindow, count: usize) -> Result<bool, String> {
    heavy(move || Ok(replace_box(&window, count))).await
}

/// Was die Oberfläche zuletzt gemeldet hat. Das Schließen entscheidet damit ohne sie.
#[derive(Default)]
struct Session {
    name: Mutex<String>,
    dirty: AtomicBool,
    asking: AtomicBool,
}

#[derive(Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Answer {
    Save,
    Drop,
    Stay,
}

fn ask_save_box(app: &AppHandle, window: Option<&WebviewWindow>) -> Answer {
    let name = app.state::<Session>().name.lock().unwrap().clone();
    let (yes, no) = ("Speichern", "Nicht speichern");
    let mut d = app
        .dialog()
        .message(if name.is_empty() { "Das Projekt ist noch nicht gespeichert.".to_string() } else { format!("„{name}“ hat ungespeicherte Änderungen.") })
        .title("Condense")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::YesNoCancelCustom(yes.into(), no.into(), "Abbrechen".into()));
    if let Some(w) = window {
        d = d.parent(w);
    }
    match d.blocking_show_with_result() {
        MessageDialogResult::Yes => Answer::Save,
        MessageDialogResult::No => Answer::Drop,
        MessageDialogResult::Custom(t) if t == yes => Answer::Save,
        MessageDialogResult::Custom(t) if t == no => Answer::Drop,
        _ => Answer::Stay,
    }
}

#[tauri::command]
async fn ask_save(window: WebviewWindow) -> Result<Answer, String> {
    heavy(move || Ok(ask_save_box(window.app_handle(), Some(&window)))).await
}

#[tauri::command]
fn report(window: WebviewWindow, session: State<'_, Session>, name: String, dirty: bool) {
    let title = match (name.is_empty(), dirty) {
        (true, false) => "Condense".to_string(),
        (true, true) => "Ohne Namen* - Condense".to_string(),
        (false, d) => format!("{name}{} - Condense", if d { "*" } else { "" }),
    };
    let _ = window.set_title(&title);
    *session.name.lock().unwrap() = name;
    session.dirty.store(dirty, Ordering::Relaxed);
}

/// Nach dem Speichern beim Schließen
#[tauri::command]
fn quit(window: WebviewWindow) {
    let _ = window.destroy();
}

fn on_window(window: &Window, event: &WindowEvent) {
    let app = window.app_handle().clone();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            let s = app.state::<Session>();
            if !s.dirty.load(Ordering::Relaxed) {
                return;
            }
            api.prevent_close();
            if s.asking.swap(true, Ordering::Relaxed) {
                return;
            }
            tauri::async_runtime::spawn_blocking(move || {
                let w = app.get_webview_window("main");
                let a = ask_save_box(&app, w.as_ref());
                app.state::<Session>().asking.store(false, Ordering::Relaxed);
                match (a, w) {
                    (Answer::Save, _) => drop(app.emit("save-and-quit", ())),
                    (Answer::Drop, Some(w)) => drop(w.destroy()),
                    _ => {}
                }
            });
        }
        WindowEvent::Destroyed => {
            if let Some(b) = app.try_state::<project::Backup>() {
                b.end();
            }
            if let Some(c) = app.try_state::<chat::Chat>() {
                c.stop();
            }
        }
        _ => {}
    }
}

#[tauri::command]
async fn save_project(path: PathBuf, doc: serde_json::Value, app: AppHandle) -> Result<(), String> {
    heavy(move || {
        project::save(&path, doc)?;
        app.state::<project::Backup>().clear();
        Ok(())
    })
    .await
}

#[tauri::command]
async fn open_project(path: PathBuf) -> Result<serde_json::Value, String> {
    heavy(move || project::open(&path)).await
}

/// `None` löscht die Sicherung, denn dann gibt es nichts zu retten
#[tauri::command]
async fn backup(data: Option<serde_json::Value>, app: AppHandle) -> Result<(), String> {
    heavy(move || {
        let b = app.state::<project::Backup>();
        match data {
            Some(d) => b.write(&d),
            None => {
                b.clear();
                Ok(())
            }
        }
    })
    .await
}

#[derive(Serialize)]
struct Begin {
    /// Datei, mit der das Programm gestartet wurde
    open: Option<PathBuf>,
    /// Stand vor einem Absturz, wenn der Nutzer ihn haben will
    backup: Option<serde_json::Value>,
}

#[tauri::command]
async fn begin(window: WebviewWindow) -> Result<Begin, String> {
    heavy(move || {
        let left = window.state::<project::Backup>().left();
        let read = |p: &PathBuf| std::fs::read(p).ok().and_then(|d| serde_json::from_slice(&d).ok());
        let mut backup = left.iter().find_map(read);
        if backup.is_some() {
            let yes = window
                .dialog()
                .message("Condense wurde nicht richtig beendet. Den letzten Stand wiederherstellen?")
                .title("Condense")
                .parent(&window)
                .buttons(MessageDialogButtons::OkCancelCustom("Wiederherstellen".into(), "Verwerfen".into()))
                .blocking_show();
            if !yes {
                backup = None;
            }
            left.iter().for_each(|p| drop(std::fs::remove_file(p)));
        }
        Ok(Begin { open: std::env::args_os().nth(1).map(PathBuf::from).filter(|p| p.exists()).and_then(|p| std::path::absolute(p).ok()), backup })
    })
    .await
}

#[tauri::command]
async fn pick_save(window: WebviewWindow, name: String, start: Option<PathBuf>) -> Result<Option<PathBuf>, String> {
    heavy(move || {
        let mut d = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Projekt speichern")
            .add_filter("Condense-Projekt", &[project::EXT])
            .set_file_name(format!("{}.{}", write::clean(&name), project::EXT));
        if let Some(s) = start.filter(|s| s.is_dir()) {
            d = d.set_directory(s);
        }
        let Some(p) = d.blocking_save_file().and_then(|f| f.into_path().ok()) else { return Ok(None) };
        if p.extension().is_some_and(|e| e.eq_ignore_ascii_case(project::EXT)) {
            return Ok(Some(p));
        }
        let mut full = p.into_os_string();
        full.push(".");
        full.push(project::EXT);
        let full = PathBuf::from(full);
        // Nach der ergänzten Endung hat der Dialog nicht gefragt
        if full.exists() && !replace_box(&window, 1) {
            return Ok(None);
        }
        Ok(Some(full))
    })
    .await
}

fn presets_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("vorlagen.json"))
}

/// Eigene Vorlagen des Nutzers. Den Inhalt kennt die Oberfläche.
#[tauri::command]
async fn load_presets(app: AppHandle) -> Result<serde_json::Value, String> {
    heavy(move || {
        let f = presets_file(&app)?;
        match std::fs::read(&f) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(serde_json::json!([])),
            Err(e) => Err(format!("Vorlagen nicht lesbar: {e}")),
            Ok(d) => serde_json::from_slice(&d).map_err(|_| {
                // Beiseite legen, damit das nächste Speichern sie nicht überschreibt
                let _ = std::fs::rename(&f, f.with_extension("defekt.json"));
                "Die Datei mit deinen Vorlagen ist beschädigt. Condense hat sie beiseitegelegt.".into()
            }),
        }
    })
    .await
}

#[tauri::command]
async fn save_presets(app: AppHandle, list: serde_json::Value) -> Result<(), String> {
    heavy(move || write::write(&presets_file(&app)?, &serde_json::to_vec_pretty(&list).map_err(|e| e.to_string())?)).await
}

#[tauri::command]
async fn claude_state(app: AppHandle) -> Result<chat::State, String> {
    heavy(move || Ok(app.state::<chat::Chat>().state())).await
}

#[tauri::command]
async fn claude_setup(app: AppHandle, install: bool) -> Result<Option<i32>, String> {
    heavy(move || app.state::<chat::Chat>().setup(install)).await
}

#[tauri::command]
async fn claude_send(app: AppHandle, text: String, session: String, run: u64) -> Result<(), String> {
    heavy(move || chat::Chat::send(&app, text, session, run)).await
}

#[tauri::command]
fn claude_stop(chat: State<'_, chat::Chat>) {
    chat.stop();
}

/// Antwort der Oberfläche auf `claude-tool`
#[tauri::command]
fn claude_result(chat: State<'_, chat::Chat>, id: u64, result: serde_json::Value) {
    chat.answer(id, result);
}

#[tauri::command]
fn claude_guide() -> Result<(), String> {
    chat::guide()
}

/// Auf kleinen Bildschirmen passt die Startgröße nicht, dann füllt das Fenster den Bildschirm
fn fit(app: &AppHandle) -> tauri::Result<()> {
    let Some(w) = app.get_webview_window("main") else { return Ok(()) };
    if let Some(m) = w.current_monitor()? {
        let (screen, own) = (m.work_area().size, w.outer_size()?);
        if own.width > screen.width || own.height > screen.height {
            w.maximize()?;
        }
    }
    Ok(())
}

fn main() {
    // Claude Code startet Condense so ein zweites Mal, ohne Fenster
    if std::env::args_os().nth(1).is_some_and(|a| a == "--mcp") {
        return mcp::serve();
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Shared::default())
        .manage(Arc::new(Shown::default()))
        .manage(Session::default())
        .on_window_event(on_window)
        .invoke_handler(tauri::generate_handler![scan, open, stamps, part, load_presets, save_presets, render, before, check_targets, export_one, pick_files, pick_folder, ask_replace, ask_save, report, quit, save_project, open_project, backup, begin, pick_save, claude_state, claude_setup, claude_send, claude_stop, claude_result, claude_guide])
        .setup(|app| {
            app.manage(project::Backup::new(&app.path().app_local_data_dir()?.join("sicherung")));
            app.manage(chat::Chat::new(app.path().app_local_data_dir()?.join("claude")));
            fit(app.handle())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Condense konnte nicht starten");
}

#[cfg(test)]
mod tests {
    use super::*;
    use condense_core::{Format, Kind, Pixels, Slot};

    fn dir(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("condense-app-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    fn spec(kind: Kind, fmt: Format, lossless: bool) -> Spec {
        let s = |ch| Slot { src: Some(0), ch, inv: false, val: 0.0 };
        Spec { kind, slots: [s(0), s(1), s(2), Slot { src: None, ch: 0, inv: false, val: 255.0 }], alpha: false, fmt, lossless, q: 40, max: 0, flip: false, bits: 8 }
    }
    fn noise(p: &Path) {
        let mut s = 7u32;
        let px = (0..64 * 64 * 3).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; s as u8 }).collect();
        let im = Image { w: 64, h: 64, n: 3, px: Pixels::U8(px) };
        let sp = spec(Kind::Pack, Format::Png, true);
        write::write(p, &encode(&sp, &pack(&sp, &[&im])).unwrap()).unwrap();
    }
    fn target(d: &Path, folder: &str, name: &str, fmt: Format) -> Target {
        Target { dir: d.into(), folder: folder.into(), name: name.into(), fmt }
    }

    #[test]
    fn export_schreibt_haelt_zurueck_und_schuetzt_quellen() {
        let d = dir("export");
        let a = d.join("a.png");
        noise(&a);
        let c = Cache::default();
        let ok = target(&d, "Mauer", "Mauer_ORM", Format::Png);
        assert!(!export(&c, &spec(Kind::Pack, Format::Png, true), &[a.clone()], &ok, &[]).unwrap().held);
        assert_eq!(condense_core::load(&d.join("Mauer/Mauer_ORM.png")).unwrap().w, 64);

        let bad = target(&d, "", "n", Format::Jpg);
        assert!(export(&c, &spec(Kind::Normal, Format::Jpg, false), &[a.clone()], &bad, &[]).unwrap().held);
        assert!(!bad.path().exists());

        let before = std::fs::read(&a).unwrap();
        assert!(export(&c, &spec(Kind::Pack, Format::Png, true), &[a.clone()], &target(&d, "", "a", Format::Png), &[]).is_err());
        assert_eq!(std::fs::read(&a).unwrap(), before);
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn plan_findet_doppelte_vorhandene_und_quellen() {
        let d = dir("plan");
        noise(&d.join("a.png"));
        noise(&d.join("alt.png"));
        let t = ["a", "alt", "neu", "Neu"].map(|n| target(&d, "", n, Format::Png));
        let p = plan(&t, &[d.join("a.png")]);
        assert_eq!((p.exists, p.double, p.source), (1, vec!["Neu.png".to_string()], vec!["a.png".to_string()]));
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn geaenderte_datei_wird_neu_gelesen() {
        let d = dir("cache");
        let (a, c) = (d.join("a.png"), Cache::default());
        noise(&a);
        let one = c.get(&a).unwrap();
        assert!(Arc::ptr_eq(&one, &c.get(&a).unwrap()));
        std::fs::write(&a, [1, 2, 3]).unwrap();
        assert!(c.get(&a).is_err());
        std::fs::remove_dir_all(d).unwrap();
    }
}
