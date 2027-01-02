// Startet das fertige Programm unter Windows, lädt Texturen, exportiert und prüft die Dateien Pixel für Pixel.
// Die Fernsteuerung kommt aus einer Richtlinie, siehe .github/workflows/windows.yml.
// Aufruf: node tests/start.mjs <condense.exe> <Ordner für Bilder und Dateien>
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { api, apiEnv } from './api.mjs';

const [exe, work] = process.argv.slice(2).map((p) => path.resolve(p)), N = 256, src = path.join(work, 'quellen', 'Wand'), out = path.join(work, 'export');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(src, { recursive: true });
fs.mkdirSync(out);

const tga = (name, f, up) => { // unkomprimiert, 24 Bit. `up`: erste Zeile unten, wie viele Programme es schreiben
  const b = Buffer.alloc(18 + N * N * 3); b[2] = 2; b.writeUInt16LE(N, 12); b.writeUInt16LE(N, 14); b[16] = 24; b[17] = up ? 0 : 0x20;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const [r, g, c] = f(x, y), i = 18 + ((up ? N - 1 - y : y) * N + x) * 3; b[i] = c; b[i + 1] = g; b[i + 2] = r; }
  fs.writeFileSync(path.join(src, name), b);
};
const ao = (x, y) => (x * 7 + y * 3) & 255, rough = (x, y) => (x ^ y) & 255, metal = (x, y) => (y * 5) & 255, gray = (f) => (x, y) => Array(3).fill(f(x, y));
// Normal Map in OpenGL aus der Höhe sin(x) * cos(y)
const nrm = (x, y) => { const v = [-Math.cos(x * 0.1) * Math.cos(y * 0.13) * 0.5, -Math.sin(x * 0.1) * Math.sin(y * 0.13) * 0.65, 1], l = Math.hypot(...v); return v.map((a) => Math.round((a / l + 1) * 127.5)); };
tga('Wand_AO.tga', gray(ao), true);
tga('Wand_Roughness.tga', gray(rough));
tga('Wand_Metallic.tga', gray(metal));
tga('Wand_Normal.tga', nrm);
tga('Wand_BaseColor.tga', (x, y) => [180, (x + y) >> 1, 60]);

const read = (file) => { const b = fs.readFileSync(path.join(out, 'Wand', file)), n = b[16] / 8; return (x, y) => { const i = 18 + b[0] + (y * N + x) * n; return [b[i + 2], b[i + 1], b[i]]; }; };
const same = (what, get, want) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const a = get(x, y), b = want(x, y); if (a.some((v, i) => v !== b[i])) throw new Error(`${what}: ${x},${y} ist ${a}, erwartet ${b}`); } console.log('ok  ' + what); };

let app, env = process.env;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), bad = [];
async function start(...args) {
  app = spawn(exe, args, { env });
  app.on('exit', (c) => console.log('Programm beendet: ' + c));
  let browser, page;
  for (let i = 0; !browser; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:9333'); } catch (e) { if (i > 40) throw e; await sleep(500); } }
  for (let i = 0; !page && i < 40; i++) { page = browser.contexts().flatMap((c) => c.pages()).find((p) => /tauri/.test(p.url())); if (!page) await sleep(250); }
  page.on('pageerror', (e) => bad.push(String(e)));
  await page.waitForFunction(() => window.condense);
  return page;
}
const state = () => { const s = window.condense.state; return JSON.stringify([s.all, s.tree, s.mats.map((m) => [m.name, m.on, m.tex.map((t) => [t.name, t.kind, t.dir, !!t.fehlt, t.w]), m.outs.map((o) => [o.name, o.fmt, o.less, o.max, o.dir, o.slots.map((y) => [m.tex.findIndex((t) => t.id === y.tex), y.ch, !!y.inv, y.val])])])]); };
let code = 1;
try {
  let page = await start(path.dirname(src)); // so startet der Rechtsklick im Explorer
  await page.screenshot({ path: path.join(work, '1-start.png') });
  const ready = () => { const c = window.condense; return !c.on && !c.state.mats[0].leer && c.state.mats.every((m) => m.outs.every((o) => c.last[o.id] && c.last[o.id].k === c.key(m, o))); };
  await page.waitForFunction(ready);
  await page.evaluate(() => { const c = window.condense; c.setState({ mats: c.state.mats.map((m) => ({ ...m, outs: m.outs.map((o) => ({ ...o, fmt: 'tga', less: true, dir: 'both' })) })) }); });
  await page.waitForTimeout(300);
  await page.waitForFunction(ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(work, '2-geladen.png') });
  await page.evaluate((dir) => window.condense.setState({ dir }), out);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.waitForFunction(() => /gespeichert/.test(window.condense.state.msg));
  console.log(await page.evaluate(() => window.condense.state.msg));
  await page.screenshot({ path: path.join(work, '3-export.png') });
  same('ORM: AO, Roughness und Metallic liegen auf R, G und B', read('Wand_ORM.tga'), (x, y) => [ao(x, y), rough(x, y), metal(x, y)]);
  same('Normal OpenGL ist unverändert', read('Wand_Normal_GL.tga'), nrm);
  same('Normal DirectX hat ein gedrehtes Grün', read('Wand_Normal_DX.tga'), (x, y) => { const [r, g, b] = nrm(x, y); return [r, 255 - g, b]; });
  // Vorlagen: feste und eigene, dann mit 16 Bit exportieren
  await page.evaluate(() => { const c = window.condense; c.setState({ xp: false }); c.preset('unreal'); c.setState({ out: c.m().outs[2].id }); c.edit({ fmt: 'png', bits: 16 }); });
  await page.getByRole('button', { name: 'Vorlage speichern' }).click();
  await page.waitForTimeout(200);
  await page.keyboard.type('Mein Spiel');
  await page.screenshot({ path: path.join(work, '3b-vorlage.png') });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Mein Spiel gespeichert/.test(window.condense.state.msg));
  if (!fs.readFileSync(path.join(process.env.LOCALAPPDATA, 'de.alchemist.condense', 'vorlagen.json'), 'utf8').includes('Mein Spiel')) throw new Error('Vorlage liegt nicht auf der Festplatte');
  await page.evaluate(() => { const c = window.condense; c.preset('gltf'); c.preset('eigen:Mein Spiel'); return c.write([c.m()], 99); });
  const deep = fs.readFileSync(path.join(out, 'Wand', 'Wand_ORM.png'));
  if (deep[24] !== 16) throw new Error('PNG hat ' + deep[24] + ' Bit');
  console.log('ok  Eigene Vorlage und PNG mit 16 Bit');
  // Ein anderes Programm ändert eine Textur
  tga('Wand_AO.tga', gray((x, y) => 255 - ao(x, y)), true);
  await page.waitForFunction(() => /Wand_AO.tga neu geladen/.test(window.condense.state.msg));
  await page.waitForFunction(ready);
  await page.evaluate(() => { const c = window.condense; c.edit({ fmt: 'tga' }); return c.write([c.m()], 99); });
  same('Geänderte AO ist im Export', read('Wand_ORM.tga'), (x, y) => [255 - ao(x, y), rough(x, y), metal(x, y)]);
  // Live-Export: Dieselbe Textur ändert sich noch einmal, die Datei folgt von selbst
  await page.evaluate(() => { window.condense.pattern('T_{paket}_{ausgabe}'); return window.condense.goLive(); });
  const live = path.join(out, 'Wand', 'T_Wand_ORM.tga');
  for (let i = 0; !fs.existsSync(live); i++) { if (i > 60) throw new Error('Live-Export schreibt nicht'); await sleep(250); }
  await page.waitForFunction(() => window.condense.state.live && !window.condense.busy);
  tga('Wand_AO.tga', gray((x, y) => (ao(x, y) + 9) & 255), true);
  await page.waitForFunction(() => /^Live: 1 Datei gespeichert/.test(window.condense.state.msg));
  same('Live-Export schreibt die Änderung unter eigenem Namen', read('T_Wand_ORM.tga'), (x, y) => [(ao(x, y) + 9) & 255, rough(x, y), metal(x, y)]);
  await page.evaluate(() => { window.condense.goLive(); window.condense.pattern(''); });
  // Textur-Prüfung: Die Normal Map ist OpenGL. Als DirectX gelesen muss ein Verdacht kommen, ein Klick behebt ihn
  await page.evaluate(() => { const c = window.condense; c.mat((m) => ({ ...m, okay: [], tex: m.tex.map((t) => (t.kind === 'normal' ? { ...t, dir: 'dx' } : t)) })); });
  await page.getByRole('button', { name: 'Prüfung' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(work, '3d-pruefung.png') });
  await page.getByRole('button', { name: 'Als OpenGL lesen' }).click();
  await page.waitForFunction(() => window.condense.m().tex.find((t) => t.kind === 'normal').dir === 'gl');
  await page.evaluate(() => window.condense.setState({ side: '' }));
  console.log('ok  Prüfung findet und behebt die falsche Richtung');
  // Volle Auflösung im 2D-Bild, danach geht die große Textur wieder aus dem Projekt
  const G = 2560, big = Buffer.alloc(18 + G * G * 3); big[2] = 2; big.writeUInt16LE(G, 12); big.writeUInt16LE(G, 14); big[16] = 24; big[17] = 0x20;
  for (let i = 0; i < G * G * 3; i++) big[18 + i] = (Math.floor(i / 3) * 37 + (i % 3) * 80) & 255;
  fs.mkdirSync(path.join(work, 'gross')); fs.writeFileSync(path.join(work, 'gross', 'Gross_BaseColor.tga'), big);
  await page.evaluate((p) => window.condense.load([p]), path.join(work, 'gross'));
  await page.evaluate(() => { const c = window.condense; c.setState({ out: c.m().outs[0].id }); c.state.all = false; c.edit({ fmt: 'png', less: true, max: 0 }); c.state.all = true; c.setState({ view: 3, mode: 1 }); });
  await page.waitForFunction(ready);
  await page.evaluate(() => window.condense.down({ key: '0', target: window.condense.el.root, preventDefault() {} }));
  await page.waitForFunction(() => { const f = window.condense.tiles.slots.f; return f && f.tile && f.tile.k === 1 && !f.busy; });
  const t = await page.evaluate(() => { const q = window.condense.tiles.slots.f.tile; return { x: q.x, y: q.y, w: q.w, d: Array.from(q.d.subarray(0, 400)) }; });
  for (let i = 0; i < 100; i++) { const b = 18 + (t.y * G + t.x + i) * 3; if (t.d[i * 4] !== big[b + 2] || t.d[i * 4 + 2] !== big[b]) throw new Error('Ausschnitt ist nicht genau'); }
  await page.screenshot({ path: path.join(work, '3c-voll.png') });
  console.log('ok  Das 2D-Bild zeigt jeden Pixel');
  await page.evaluate(() => { const c = window.condense; c.setState({ tx: c.m().tex[0].id }); c.drop(); c.setState({ view: 0 }); });
  await page.waitForFunction(() => window.condense.state.mats.length === 1);
  await page.evaluate(() => { const c = window.condense; c.setState({ mats: c.state.mats.map((m) => ({ ...m, outs: m.outs.map((o) => ({ ...o, fmt: 'tga', less: true, max: 0, dir: 'both' })) })) }); });
  await page.waitForFunction(ready);
  // Projekt speichern, Ordner umbenennen, mit der Projektdatei starten
  await page.evaluate((f) => { window.condense.file = f; return window.condense.saveProject(); }, path.join(work, 'quellen', 'Haus.condense'));
  const want = await page.evaluate(state);
  await page.waitForTimeout(300);
  await new Promise((r) => { app.once('exit', r); execFileSync('taskkill', ['/PID', String(app.pid)]); }); // wie ein Klick auf das Kreuz
  const kept = fs.readdirSync(path.join(process.env.LOCALAPPDATA, 'de.alchemist.condense', 'sicherung'));
  if (kept.length) throw new Error('Sicherung blieb liegen: ' + kept);
  await sleep(1500);
  fs.renameSync(path.join(work, 'quellen'), path.join(work, 'umgezogen'));
  page = await start(path.join(work, 'umgezogen', 'Haus.condense'));
  await page.waitForFunction(() => /geöffnet/.test(window.condense.state.msg));
  const now = await page.evaluate(state);
  if (now !== want) throw new Error('Projekt ist anders:\n' + want + '\n' + now);
  await page.waitForFunction(ready);
  if (await page.evaluate(() => window.condense.dirty)) throw new Error('Projekt gilt sofort als geändert');
  console.log('ok  Projekt ist nach dem Umzug des Ordners gleich');
  await page.screenshot({ path: path.join(work, '4-projekt.png') });
  // Chat mit dem echten Claude Code und einer falschen Schnittstelle
  app.kill();
  await sleep(1500);
  const claude = await api({
    Umstellen: [
      { tool: 'pakete_lesen' },
      { tool: 'pakete_aendern', args: { schritte: [{ aktion: 'ausgabe', pakete: ['alle'], typ: 'normal', richtung: 'directx', groesse: 128 }] } },
      { tool: 'vorschau_ansehen', args: { ausgabe: 'Normal' } },
      { tool: 'export_vorschlagen' },
      'Fertig. Die Normal Map nutzt jetzt DirectX, größer als 128 ist sie nicht mehr. Äöü ß.',
    ],
    Warten: [{ wait: 60000 }],
  });
  const bin = path.resolve('node_modules', '.bin'), key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path');
  env = { ...process.env, [key]: bin + path.delimiter + process.env[key], ...apiEnv(claude.port, path.join(work, 'claude')) };
  page = await start(path.join(work, 'umgezogen', 'Haus.condense'));
  await page.waitForFunction(() => /geöffnet/.test(window.condense.state.msg));
  await page.getByRole('button', { name: 'Claude' }).first().click();
  await page.waitForFunction(() => window.condense.state.cl, null, { timeout: 60000 });
  const cl = await page.evaluate(() => window.condense.state.cl);
  if (cl !== 'ready') throw new Error('Claude Code: ' + cl);
  const say = async (t) => { await page.getByRole('textbox', { name: 'Nachricht an Claude' }).fill(t); await page.keyboard.press('Enter'); };
  const quiet = () => page.waitForFunction(() => window.condense.state.task === '', null, { timeout: 60000 });
  await say('Umstellen, bitte. Äöü');
  await quiet();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(work, '5-claude.png') });
  const log = await page.evaluate(() => window.condense.log.items.map((x) => [x.kind, x.t || x.state]));
  console.log(JSON.stringify(log));
  if (log.map((x) => x[0]).join() !== 'me,change,plan,claude' || !log[3][1].endsWith('Äöü ß.')) throw new Error('Gespräch ist anders');
  if (!claude.seen.some((q) => JSON.stringify(q.messages).includes('Umstellen, bitte. Äöü'))) throw new Error('Nachricht kam falsch an');
  if (!claude.results().some((r) => JSON.stringify(r.content).includes('"image"'))) throw new Error('Kein Bild für Claude');
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  await page.waitForFunction(() => window.condense.state.mats[0].outs[1].dir === 'both');
  console.log('ok  Claude liest, ändert, sieht und schlägt den Export vor, Zurück nimmt es zurück');
  await say('Warten');
  await sleep(4000);
  await page.getByRole('button', { name: 'Anhalten' }).click();
  await quiet();
  await sleep(500);
  const left = execFileSync('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*--mcp*' -and $_.Name -match 'claude|condense|node' }).Count"]).toString().trim();
  if (left && left !== '0') throw new Error(left + ' Prozesse laufen nach dem Anhalten weiter');
  console.log('ok  Anhalten beendet alle Prozesse');
  claude.close();
  console.log('Schrift: ' + (await page.evaluate(() => document.fonts.check('12px Bahnschrift'))));
  if (bad.length) throw new Error(bad.join('\n'));
  code = 0;
} catch (e) { console.error(e); } finally { if (app) app.kill(); }
process.exit(code);
