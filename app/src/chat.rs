//! Chat mit Claude. Condense startet das auf dem PC installierte, unveränderte Claude Code im Hintergrund,
//! je Nachricht ein Aufruf. Die Anmeldung macht der Nutzer in Claude Code selbst, Condense sieht keine Zugangsdaten.
//! Seine Werkzeuge erreicht Claude über `condense --mcp` (mcp.rs) und eine Verbindung auf diesem PC, die nur
//! während einer Nachricht offen ist und einen Schlüssel verlangt.

use crate::mcp;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

const SERVER: &str = "condense";

/// Feste Schalter ohne Text des Nutzers, seine Nachricht geht über stdin.
/// Keine eingebauten Werkzeuge, keine fremden Server und Einstellungen: Claude erreicht hier nur Condense.
fn arguments(session: &str) -> Vec<String> {
    let mut a: Vec<String> = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", "", "--setting-sources", "", "--disable-slash-commands", "--strict-mcp-config", "--mcp-config", "mcp.json", "--allowedTools", "mcp__condense", "--permission-mode", "dontAsk", "--system-prompt-file", "anleitung.txt"]
        .map(String::from)
        .to_vec();
    if !session.is_empty() && session.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        a.extend(["--resume".into(), session.into()]);
    }
    a
}

fn found_in(dirs: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    // Die .cmd legt npm an. Eine echte Programmdatei hat Vorrang.
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    let dirs: Vec<_> = dirs.into_iter().filter(|d| d.is_absolute()).collect();
    names.iter().find_map(|n| dirs.iter().map(|d| d.join(n)).find(|p| p.is_file()))
}

fn program() -> Option<PathBuf> {
    let var = |n: &str| std::env::var_os(n).map(PathBuf::from).unwrap_or_default();
    let mut dirs = vec![var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).join(".local").join("bin")];
    if cfg!(windows) {
        let winget = var("LOCALAPPDATA").join("Microsoft").join("WinGet");
        dirs.push(winget.join("Links"));
        // Ohne Recht auf Verknüpfungen liegt die Datei nur im Paketordner
        let packages = std::fs::read_dir(winget.join("Packages")).into_iter().flatten().flatten();
        dirs.extend(packages.filter(|e| e.file_name().to_string_lossy().starts_with("Anthropic.ClaudeCode")).map(|e| e.path()));
    } else {
        // Vom Finder gestartet kennt ein Mac-Programm nur den kurzen PATH
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    dirs.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()));
    dirs.extend(os::saved_path().iter().flat_map(std::env::split_paths));
    found_in(dirs)
}

#[cfg(windows)]
mod os {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::process::CommandExt;
    use std::process::{Child, Command};
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::*;
    use windows_sys::Win32::System::Registry::*;
    use windows_sys::Win32::System::Threading::{CREATE_NEW_CONSOLE, CREATE_NO_WINDOW};

    /// PATH aus der Registry. Eine frische Installation steht dort, aber noch nicht in der Umgebung dieses Prozesses.
    pub fn saved_path() -> Vec<OsString> {
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        [(HKEY_CURRENT_USER, "Environment"), (HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment")]
            .into_iter()
            .filter_map(|(root, key)| {
                let (key, name, mut buf) = (wide(key), wide("Path"), vec![0u16; 32768]);
                let mut size = (buf.len() * 2) as u32;
                let e = unsafe { RegGetValueW(root, key.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size) };
                (e == 0).then(|| OsString::from_wide(&buf[..buf.iter().position(|c| *c == 0).unwrap_or(0)]))
            })
            .collect()
    }
    pub fn hidden(c: &mut Command) -> &mut Command {
        c.creation_flags(CREATE_NO_WINDOW)
    }
    pub fn console(c: &mut Command) -> &mut Command {
        c.creation_flags(CREATE_NEW_CONSOLE)
    }

    /// Beendet auch die Unterprozesse, spätestens wenn Condense endet
    pub struct Tree(HANDLE);
    unsafe impl Send for Tree {}
    impl Tree {
        pub fn new(child: &Child) -> Self {
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                let mut limit: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const limit).cast(), size_of_val(&limit) as u32);
                AssignProcessToJobObject(job, child.as_raw_handle() as HANDLE);
                Tree(job)
            }
        }
        pub fn kill(&self) {
            unsafe { TerminateJobObject(self.0, 1) };
        }
    }
    impl Drop for Tree {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(unix)]
mod os {
    use std::ffi::OsString;
    use std::os::unix::process::CommandExt;
    use std::process::{Child, Command};

    pub fn saved_path() -> Vec<OsString> {
        vec![]
    }
    pub fn hidden(c: &mut Command) -> &mut Command {
        c.process_group(0)
    }
    pub fn console(c: &mut Command) -> &mut Command {
        c.process_group(0)
    }

    pub struct Tree(i32);
    impl Tree {
        pub fn new(child: &Child) -> Self {
            Tree(child.id() as i32)
        }
        pub fn kill(&self) {
            unsafe { libc::kill(-self.0, libc::SIGKILL) };
        }
    }
}

/// Was gerade läuft: eine Nachricht, die Installation oder die Anmeldung. Immer nur eins.
struct Run {
    tree: os::Tree,
    stopped: Arc<AtomicBool>,
}

pub struct Chat {
    dir: PathBuf,
    run: Mutex<Option<Run>>,
    waiting: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    next: AtomicU64,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Missing,
    SignedOut,
    Ready,
}

impl Chat {
    pub fn new(dir: PathBuf) -> Self {
        Chat { dir, run: Mutex::new(None), waiting: Default::default(), next: AtomicU64::new(1) }
    }
    fn command(&self, exe: &Path) -> Command {
        let mut c = Command::new(exe);
        c.current_dir(&self.dir).env("MAX_MCP_OUTPUT_TOKENS", "100000"); // viele Pakete am Stück lesen
        c
    }
    fn begin(&self, c: &mut Command) -> Result<(Child, Arc<AtomicBool>), String> {
        let mut run = self.run.lock().unwrap();
        if run.is_some() {
            return Err("Claude arbeitet noch.".into());
        }
        let child = c.spawn().map_err(|e| format!("Der Start ging nicht: {e}"))?;
        let stopped = Arc::new(AtomicBool::new(false));
        *run = Some(Run { tree: os::Tree::new(&child), stopped: stopped.clone() });
        Ok((child, stopped))
    }
    /// Erst warten, dann freigeben. So kann `stop` nie einen fremden Prozess treffen.
    fn end(&self, child: &mut Child) -> Option<i32> {
        let code = child.wait().ok().and_then(|s| s.code());
        *self.run.lock().unwrap() = None;
        code
    }
    pub fn stop(&self) {
        if let Some(r) = self.run.lock().unwrap().as_ref() {
            r.stopped.store(true, Ordering::Relaxed);
            r.tree.kill();
        }
        self.waiting.lock().unwrap().clear();
    }
    pub fn state(&self) -> State {
        let Some(exe) = program() else { return State::Missing };
        let _ = std::fs::create_dir_all(&self.dir);
        let ok = os::hidden(self.command(&exe).args(["auth", "status"])).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
        if ok.is_ok_and(|s| s.success()) { State::Ready } else { State::SignedOut }
    }
    /// Installation und Anmeldung laufen im eigenen Konsolenfenster, der Nutzer bestätigt dort selbst.
    /// Liefert den Code des Programms, `None` nach einem Abbruch.
    pub fn setup(&self, install: bool) -> Result<Option<i32>, String> {
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let mut c = if install {
            if !cfg!(windows) {
                return Err("Die Installation von hier geht nur unter Windows.".into());
            }
            let mut c = self.command(Path::new("winget.exe"));
            c.args(["install", "--id", "Anthropic.ClaudeCode", "--exact", "--source", "winget"]);
            c
        } else {
            let mut c = self.command(&program().ok_or("Claude Code fehlt.")?);
            c.args(["auth", "login"]);
            c
        };
        let (mut child, stopped) = self.begin(os::console(&mut c))?;
        let code = self.end(&mut child);
        Ok(if stopped.load(Ordering::Relaxed) { None } else { code })
    }
    pub fn answer(&self, id: u64, result: Value) {
        if let Some(s) = self.waiting.lock().unwrap().remove(&id) {
            let _ = s.send(result);
        }
    }

    /// Ein Aufruf aus `condense --mcp`: an die Oberfläche geben und auf ihre Antwort warten
    fn tool(&self, app: &AppHandle, s: TcpStream, key: &str) -> std::io::Result<()> {
        let mut line = String::new();
        s.set_read_timeout(Some(std::time::Duration::from_secs(5)))?;
        BufReader::new((&s).take(4 << 20)).read_line(&mut line)?;
        let q: Value = serde_json::from_str(&line)?;
        if q["key"] != key {
            return Ok(());
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.waiting.lock().unwrap().insert(id, tx);
        let _ = app.emit("claude-tool", json!({ "id": id, "tool": q["tool"], "args": q["args"] }));
        let r = rx.recv_timeout(mcp::WAIT).unwrap_or_else(|_| mcp::text("Condense hat nicht rechtzeitig geantwortet.", true));
        self.waiting.lock().unwrap().remove(&id);
        (&s).write_all(format!("{r}\n").as_bytes())
    }

    /// Startet eine Nachricht. Zeilen kommen als `claude-line`, das Ende als `claude-end`, beide mit `run`.
    pub fn send(app: &AppHandle, text: String, session: String, run: u64) -> Result<(), String> {
        let io = |e: std::io::Error| format!("Claude lässt sich nicht verbinden: {e}");
        let me = app.state::<Chat>();
        let exe = program().ok_or("Claude Code fehlt.")?;
        std::fs::create_dir_all(&me.dir).map_err(io)?;
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(io)?;
        let port = listener.local_addr().map_err(io)?.port();
        let mut raw = [0u8; 24];
        getrandom::fill(&mut raw).map_err(|e| e.to_string())?;
        let key: String = raw.iter().map(|b| format!("{b:02x}")).collect();
        let own = std::env::current_exe().map_err(io)?;
        let env = json!({ mcp::PORT: port.to_string(), mcp::KEY: key });
        let conf = json!({ "mcpServers": { SERVER: { "command": own, "args": ["--mcp"], "env": env } } });
        std::fs::write(me.dir.join("mcp.json"), conf.to_string()).map_err(io)?;
        std::fs::write(me.dir.join("anleitung.txt"), include_str!("anleitung.txt")).map_err(io)?;
        let errors = me.dir.join("fehler.txt");
        let err = std::fs::File::create(&errors).map_err(io)?;

        let mut c = me.command(&exe);
        c.args(arguments(&session)).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(err);
        let (mut child, stopped) = me.begin(os::hidden(&mut c))?;
        drop(c);

        let over = Arc::new(AtomicBool::new(false));
        let (a, o) = (app.clone(), over.clone());
        std::thread::spawn(move || {
            for s in listener.incoming().flatten() {
                if o.load(Ordering::Relaxed) {
                    break;
                }
                let (a, key) = (a.clone(), key.clone());
                std::thread::spawn(move || a.state::<Chat>().tool(&a, s, &key));
            }
        });
        if let Some(mut w) = child.stdin.take() {
            std::thread::spawn(move || w.write_all(text.as_bytes()));
        }
        let app = app.clone();
        std::thread::spawn(move || {
            if let Some(out) = child.stdout.take() {
                for line in BufReader::new(out).split(b'\n') {
                    let Ok(line) = line else { break };
                    let _ = app.emit("claude-line", json!({ "run": run, "line": String::from_utf8_lossy(&line) }));
                }
            }
            let me = app.state::<Chat>();
            me.end(&mut child);
            over.store(true, Ordering::Relaxed);
            let _ = TcpStream::connect(("127.0.0.1", port)); // weckt den Zuhörer, damit er endet
            let _ = std::fs::remove_file(me.dir.join("mcp.json"));
            let note = std::fs::read(&errors).map(|b| String::from_utf8_lossy(&b).trim().to_string()).unwrap_or_default();
            let tail: String = note.chars().skip(note.chars().count().saturating_sub(400)).collect();
            let _ = app.emit("claude-end", json!({ "run": run, "stopped": stopped.load(Ordering::Relaxed), "note": tail }));
        });
        Ok(())
    }
}

/// Seite von Anthropic für die Installation von Hand
pub fn guide() -> Result<(), String> {
    const URL: &str = "https://code.claude.com/docs/en/setup";
    let mut c = if cfg!(windows) {
        let mut c = Command::new("rundll32.exe");
        c.arg("url.dll,FileProtocolHandler");
        c
    } else {
        Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" })
    };
    c.arg(URL).spawn().map(drop).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nur_eine_echte_sitzung_kommt_in_den_aufruf() {
        assert!(arguments("3f-A9").ends_with(&["--resume".into(), "3f-A9".into()]));
        for s in ["", "a b", "x --tools default", "../x"] {
            assert!(!arguments(s).contains(&"--resume".to_string()));
        }
    }

    #[test]
    fn programm_vor_skript() {
        let d = std::env::temp_dir().join(format!("condense-claude-{}", std::process::id()));
        let (a, b) = (d.join("a"), d.join("b"));
        for p in [&a, &b] {
            std::fs::create_dir_all(p).unwrap();
        }
        assert_eq!(found_in([a.clone(), b.clone()]), None);
        if cfg!(windows) {
            std::fs::write(a.join("claude.cmd"), "").unwrap();
            assert_eq!(found_in([a.clone(), b.clone()]), Some(a.join("claude.cmd")));
        }
        let n = b.join(if cfg!(windows) { "claude.exe" } else { "claude" });
        std::fs::write(&n, "").unwrap();
        assert_eq!(found_in([a, b]), Some(n));
        std::fs::remove_dir_all(d).unwrap();
    }
}
