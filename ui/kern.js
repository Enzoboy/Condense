// Brücke zum Rechenkern. Alles, was Dateien oder Pixel der Quellen braucht, läuft in Rust.
const call = (name, args) => window.__TAURI__.core.invoke(name, args);

/** Antwort mit Pixeln: Länge des Kopfs, Kopf als JSON, danach die Bilder */
function frame(buf) {
  const n = new DataView(buf).getUint32(0, true),
    head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  let at = 4 + n;
  return {
    head,
    take: (T, count) => {
      const a = new T(buf, at, count);
      at += count * T.BYTES_PER_ELEMENT;
      return a;
    },
  };
}

export const kern = {
  scan: (paths) => call('scan', { paths }),
  pickFiles: () => call('pick_files'),
  pickFolder: (start) => call('pick_folder', { start: start || null }),
  askReplace: (count) => call('ask_replace', { count }),
  check: (targets, loaded) => call('check_targets', { targets, loaded }),
  write: (job, target, loaded) => call('export_one', { ...job, target, loaded }),

  begin: () => call('begin'),
  pickSave: (name, start) => call('pick_save', { name, start: start || null }),
  saveProject: (path, doc) => call('save_project', { path, doc }),
  openProject: (path) => call('open_project', { path }),
  backup: (data) => call('backup', { data }),
  askSave: () => call('ask_save'),
  report: (name, dirty) => call('report', { name, dirty }),
  quit: () => call('quit'),
  onSaveAndQuit: (f) => window.__TAURI__.event.listen('save-and-quit', f),

  claudeState: () => call('claude_state'),
  claudeSetup: (install) => call('claude_setup', { install }),
  claudeSend: (text, session, run) => call('claude_send', { text, session, run }),
  claudeStop: () => call('claude_stop'),
  claudeResult: (id, result) => call('claude_result', { id, result }),
  claudeGuide: () => call('claude_guide'),
  onClaude: (line, end, tool) =>
    Promise.all([
      window.__TAURI__.event.listen('claude-line', (e) => line(e.payload)),
      window.__TAURI__.event.listen('claude-end', (e) => end(e.payload)),
      window.__TAURI__.event.listen('claude-tool', (e) => tool(e.payload)),
    ]),

  async open(path) {
    const { head: t, take } = frame(await call('open', { path }));
    return { ...t, path, pv: { w: t.pw, h: t.ph, d: take(Uint8Array, t.pw * t.ph * 4) } };
  },
  /** Rechnet eine Ausgabe wie beim Export. Mit `pixels` kommen auch die Bilder für die Anzeige. */
  async render(job, pixels) {
    const { head: r, take } = frame(await call('render', { ...job, pixels })),
      n = r.w * r.h,
      info = { W: r.fullW, H: r.fullH, w: r.w, h: r.h, size: r.size, max: r.max, mean: r.mean, p99: r.p99 };
    if (!pixels) return info;
    const d = take(Uint8Array, n * 4);
    return r.same ? { ...info, d, out: d, err: null } : { ...info, d, out: take(Uint8Array, n * 4), err: take(Float32Array, n) };
  },
  /** Ausschnitt in voller Auflösung, Lage in Pixeln der Ausgabe */
  async part(job, side, x, y, w, h, to) {
    const { head: r, take } = frame(await call('part', { ...job, side, x, y, w, h, to }));
    return { ...r, d: take(Uint8Array, r.w * r.h * 4) };
  },
  stamps: (paths) => call('stamps', { paths }),
  loadPresets: () => call('load_presets'),
  savePresets: (list) => call('save_presets', { list }),
  async before(job) {
    const { head: r, take } = frame(await call('before', job));
    return { w: r.w, h: r.h, W: r.fullW, H: r.fullH, d: take(Uint8Array, r.w * r.h * 4) };
  },

  /** Dateien aus dem Explorer. `over` meldet, ob gerade Dateien über dem Fenster sind. */
  onDrop(over, drop) {
    const on = window.__TAURI__.event.listen;
    on('tauri://drag-enter', () => over(true));
    on('tauri://drag-leave', () => over(false));
    on('tauri://drag-drop', (e) => {
      over(false);
      drop(e.payload.paths || []);
    });
  },
};
