// Was Claude lesen und ändern kann, ohne Fenster. Aufruf: node --test tests/claude.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { Log, plain } from '../ui/chat.js';
import { change, details, overview } from '../ui/claude.js';
import { Fresh } from '../ui/frisch.js';
import { asPreset, dims, fileName, findPreset, relink, vram, ids, joinTex, ownId, outputs, preset, setOwn, withPreset, withoutTex } from '../ui/model.js';
import { guess, packName } from '../ui/namen.js';
import { accept, findings, repair } from '../ui/pruefung.js';
import { readPresets, fromFile, toFile } from '../ui/projekt.js';

const T = (name, kind, x) => ({ id: 't' + ids.n++, name, kind, dir: 'gl', w: 4096, h: 4096, bits: 8, alpha: false, path: 'C:\\geheim\\' + name, stamp: '1', ...x });
const mat = (name, kinds) => { const tex = kinds.map((k) => T(name + '_' + k + '.png', k)); return { id: 'm' + ids.n++, name, src: '', tex, preset: 'gltf', on: true, outs: outputs(tex, 'gltf') }; };
const state = () => { const mats = [mat('Mauer', ['color', 'normal', 'rough', 'metal', 'ao']), mat('Kiste', ['color', 'normal', 'gloss', 'metal'])]; return { mats, cur: 0, out: mats[0].outs[2].id }; };
const R = () => ({ W: 4096, H: 4096, size: 1e6, p99: 0, max: 0, mean: 0 });
const out = (s, m, n) => s.mats.find((x) => x.name === m).outs.find((o) => o.name === n);
const go = (s, ...schritte) => ({ ...s, ...change(s, schritte) });
const no = (s, a, re) => { const was = s.mats; assert.throws(() => change(s, [a]), re); assert.equal(s.mats, was); };

test('lesen: Übersicht und Einzelheiten ohne Ordner des Nutzers', () => {
  const s = state(), o = overview(s, R), d = details(s, 'kiste', R);
  assert.equal(o.offenes_paket, 'Mauer');
  assert.equal(o.gewaehlte_ausgabe, 'ORM');
  assert.match(o.pakete[0].ausgaben[1], /^Normal: PNG, opengl, 4096×4096, 977 kB$/);
  assert.deepEqual(d.ausgaben[2].kanaele.G, { textur: 'Kiste_gloss.png', quellkanal: 'R', umgekehrt: true });
  assert.ok(!JSON.stringify([o, d]).includes('geheim'));
  assert.throws(() => details(s, 'Weg', R), /gibt es nicht/);
  const many = { ...s, mats: Array.from({ length: 130 }, (_, i) => mat('P' + i, ['color'])) };
  assert.equal(overview(many, R).weiter_ab, 60);
  assert.equal(overview(many, R, 120).pakete.length, 10);
});
test('eine Änderung für alle Pakete', () => {
  let s = go(state(), { aktion: 'ausgabe', pakete: ['alle'], typ: 'normal', richtung: 'directx' }, { aktion: 'ausgabe', pakete: ['alle'], typ: 'alle', groesse: 2048 });
  for (const m of s.mats) { assert.equal(m.outs[1].dir, 'dx'); assert.ok(m.outs.every((o) => o.max === 2048)); assert.equal(m.outs[0].dir, 'gl'); }
  assert.equal(s.text, 'Normal: DirectX (2 Pakete)\nAlle Ausgaben: 2K (2 Pakete)');
  assert.equal(go(s, { aktion: 'ausgabe', pakete: ['alle'], typ: 'normal', richtung: 'directx' }).mats, s.mats);
  assert.equal(go(s, { aktion: 'vorlage', pakete: ['alle'], vorlage: 'gltf' }).mats === s.mats, false); // Richtung kommt aus der Vorlage
});
test('ganz oder gar nicht', () => {
  const s = state(), was = s.mats;
  assert.throws(() => change(s, [{ aktion: 'im_export', pakete: ['Mauer'], an: false }, { aktion: 'kanal', pakete: ['Mauer'], ausgabe: 'ORM', kanal: 'X', wert: 1 }]), /Schritt 2.*nichts geändert/);
  assert.equal(s.mats, was);
  assert.ok(was[0].on);
});
test('Qualität: Normal Maps bleiben ohne ausdrücklichen Wunsch verlustfrei', () => {
  const s = state(), n = { aktion: 'ausgabe', pakete: ['alle'], ausgabe: 'Normal' };
  no(s, { ...n, format: 'jpg' }, /bleiben verlustfrei/);
  no(s, { ...n, format: 'png', verlustfrei: false }, /immer verlustfrei/);
  no(s, { ...n, format: 'jpg', verlustfrei: true }, /nie verlustfrei/);
  no(s, { ...n, qualitaet: 50 }, /mit Verlust/);
  let q = go(s, { ...n, format: 'webp' });
  assert.ok(out(q, 'Mauer', 'Normal').less);
  q = go(s, { ...n, verlustfrei: false, qualitaet: 95 });
  assert.deepEqual([out(q, 'Mauer', 'Normal').fmt, out(q, 'Mauer', 'Normal').less, out(q, 'Mauer', 'Normal').q], ['jpg', false, 95]);
  q = go(q, { ...n, verlustfrei: true });
  assert.deepEqual([out(q, 'Mauer', 'Normal').fmt, out(q, 'Mauer', 'Normal').less], ['png', true]);
  no(s, { ...n, ausgabe: 'BaseColor', richtung: 'directx' }, /nur für Normal/);
  no(s, { ...n, groesse: 1000 }, /Zweierpotenz/);
  // Alpha und JPG
  q = go(s, { aktion: 'kanal', pakete: ['Mauer'], ausgabe: 'ORM', kanal: 'A', bedeutung: 'smooth' });
  no(q, { aktion: 'ausgabe', pakete: ['Mauer'], ausgabe: 'ORM', format: 'jpg' }, /keinen Kanal A/);
  assert.equal(out(go(q, { aktion: 'ausgabe', pakete: ['Mauer'], ausgabe: 'ORM', verlustfrei: false }), 'Mauer', 'ORM').fmt, 'webp');
});
test('Kanäle belegen', () => {
  let s = go(state(), { aktion: 'ausgabe_neu', pakete: ['alle'], name: 'MRA' }, ...['metal', 'rough', 'ao'].map((bedeutung, i) => ({ aktion: 'kanal', pakete: ['alle'], ausgabe: 'MRA', kanal: 'RGB'[i], bedeutung })));
  const o = out(s, 'Kiste', 'MRA');
  assert.equal(o.slots[1].inv, true); // aus Glossiness
  assert.deepEqual([o.slots[2].tex, o.slots[2].val], [null, 255]);
  assert.match(s.notes.join(), /„Kiste“ hat keine passende Textur für ao/);
  assert.equal(s.mats[0].preset, '');
  const k = { aktion: 'kanal', pakete: ['Mauer'], ausgabe: 'ORM', kanal: 'R' };
  assert.equal(out(go(s, { ...k, textur: 'mauer_METAL.png', quellkanal: 'G', umkehren: true }), 'Mauer', 'ORM').slots[0].ch, 1);
  no(s, { ...k, wert: 3, bedeutung: 'ao' }, /nur eins/);
  no(s, { ...k, wert: 300 }, /0 bis 255/);
  no(s, k, /fehlt bedeutung/);
  no(s, { ...k, kanal: 'RGB', bedeutung: 'color' }, /gepackt/);
  no(s, { ...k, ausgabe: 'BaseColor', wert: 3 }, /RGB und A/);
  no(s, { ...k, ausgabe: 'Weg', wert: 3 }, /Keines/);
  no(s, { aktion: 'ausgabe_neu', pakete: ['Mauer'], name: 'orm' }, /zwei Ausgaben/);
  assert.equal(out(go(s, { ...k, leeren: true }), 'Mauer', 'ORM').slots[0].used, undefined);
});
test('Texturen und Pakete', () => {
  let s = go(state(), { aktion: 'textur', pakete: ['Mauer'], textur: 'Mauer_normal.png', richtung: 'directx' });
  assert.equal(s.mats[0].tex[1].dir, 'dx');
  no(s, { aktion: 'textur', pakete: ['alle'], textur: 'Mauer_normal.png', richtung: 'directx' }, /genau ein Paket/);
  s = go(s, { aktion: 'textur_verschieben', pakete: ['Mauer'], textur: 'Mauer_ao.png', nach: 'Kiste' });
  assert.equal(s.mats[0].tex.length, 4);
  assert.equal(out(s, 'Kiste', 'ORM').slots[0].tex, s.mats[1].tex.at(-1).id);
  assert.equal(out(s, 'Mauer', 'ORM').slots[0].tex, null);
  s = go(s, { aktion: 'ausgabe_entfernen', pakete: ['alle'], ausgabe: 'BaseColor' }, { aktion: 'ausgabe_entfernen', pakete: ['alle'], ausgabe: 'Normal' });
  no(s, { aktion: 'ausgabe_entfernen', pakete: ['Mauer'], ausgabe: 'ORM' }, /mindestens eine/);
  no(s, { aktion: 'im_export', pakete: ['Weg'], an: true }, /gibt es nicht/);
  no(s, { aktion: 'weg', pakete: ['alle'] }, /gibt es nicht/);
  no(s, { aktion: 'im_export', an: true }, /„pakete“ fehlt/);
});
test('Verlauf aus der Ausgabe von Claude Code', () => {
  const l = new Log(), say = (x) => l.line(JSON.stringify(x)), ev = (event) => say({ type: 'stream_event', event });
  l.ask('Hallo');
  say({ type: 'system', session_id: 'abc-1' });
  ev({ type: 'message_start' });
  ev({ type: 'content_block_start', content_block: { type: 'text' } });
  ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Ich ' } });
  ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'lese.' } });
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Ich lese.' }] } });
  ev({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'mcp__condense__pakete_lesen' } });
  assert.equal(l.does, 'Liest die Pakete');
  l.line('kein json'); l.line('null'); l.line('');
  assert.deepEqual(l.items.map((x) => x.t), ['Hallo', 'Ich lese.']);
  say({ type: 'result', is_error: false });
  assert.ok(l.ended && l.session === 'abc-1');
  say({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' });
  assert.ok(l.signedOut && l.items.length === 2);
  l.ask('x'); say({ type: 'result', is_error: true, errors: ['No conversation found with session ID: 1'] });
  assert.equal(l.session, '');
  assert.equal(plain('## Titel\n- **eins** `zwei`\n  * drei\n'), 'Titel\n• eins zwei\n  • drei');
});
test('16 Bit', () => {
  const tex = [T('a_n.png', 'normal', { bits: 16 }), T('a_ao.png', 'ao', { bits: 16 }), T('a_h.png', 'height', { bits: 16 })], o = outputs(tex, 'gltf');
  assert.deepEqual(o.map((x) => x.bits), [8, 16, 8]);
  const s = { mats: [{ id: 'm', name: 'a', src: '', tex, preset: 'gltf', on: true, outs: o }], cur: 0, out: o[2].id };
  assert.equal(out(go(s, { aktion: 'kanal', pakete: ['a'], ausgabe: 'ORM', kanal: 'B', textur: 'a_h.png' }), 'a', 'ORM').bits, 16);
  const q = go(s, { aktion: 'ausgabe', pakete: ['a'], ausgabe: 'ORM', format: 'tiff', bit: 16 });
  assert.equal(q.text, 'ORM: TIFF, 16 Bit');
  assert.equal(details(q, 'a', R).ausgaben[2].bit, 16);
  no(s, { aktion: 'ausgabe', pakete: ['a'], ausgabe: 'ORM', format: 'tga', bit: 16 }, /nur mit png und tiff/);
  no(s, { aktion: 'ausgabe', pakete: ['a'], ausgabe: 'BaseColor', bit: 16 }, /nur mit png und tiff/);
  const d = JSON.parse(JSON.stringify(toFile({ ...q, all: true })));
  assert.deepEqual(fromFile(d, new Map()).mats[0].outs.map((x) => x.bits), [8, 16, 16]);
});
test('eigene Vorlagen', () => {
  let s = go(state(), { aktion: 'kanal', pakete: ['Mauer'], ausgabe: 'ORM', kanal: 'R', bedeutung: 'smooth' }, { aktion: 'ausgabe', pakete: ['Mauer'], ausgabe: 'ORM', format: 'tga', groesse: 1024, neuer_name: 'Spiel' });
  const list = JSON.parse(JSON.stringify([{ name: 'Mein Spiel', outs: asPreset(s.mats[0]) }]));
  setOwn(readPresets(list));
  assert.equal(findPreset('mein spiel'), ownId('Mein Spiel'));
  s = go(s, { aktion: 'vorlage', pakete: ['alle'], vorlage: 'Mein Spiel' });
  assert.deepEqual(overview(s, R).eigene_vorlagen, ['Mein Spiel']);
  const k = s.mats[1], o = k.outs[2]; // Kiste hat Gloss statt Roughness und keine AO
  assert.deepEqual([o.name, o.fmt, o.max, o.slots[0].tex, o.slots[0].inv, o.slots[1].inv, o.slots[2].tex], ['Spiel', 'tga', 1024, k.tex[2].id, false, true, k.tex[3].id]);
  assert.ok(s.mats.every((m) => preset(m) === ownId('Mein Spiel')));
  assert.equal(preset(go(s, { aktion: 'ausgabe', pakete: ['Kiste'], ausgabe: 'Spiel', groesse: 512 }).mats[1]), '');
  assert.equal(preset(joinTex(withoutTex(k, k.tex[2].id), [k.tex[2]])), ownId('Mein Spiel'));
  const back = fromFile(JSON.parse(JSON.stringify(toFile({ ...s, all: true }))), new Map());
  assert.equal(preset(back.mats[1]), ownId('Mein Spiel'));
  setOwn([]); // gelöscht: Das Paket bleibt, wie es ist
  assert.equal(preset(k), '');
  assert.equal(joinTex(k, []).outs[2].name, 'Spiel');
  no(s, { aktion: 'vorlage', pakete: ['alle'], vorlage: 'Mein Spiel' }, /gibt es nicht/);
  assert.equal(withPreset(k, 'unreal').outs[1].dir, 'dx');
  assert.deepEqual(readPresets([null, { name: 'x' }, { name: 'y', outs: [null] }, 5]), []);
});
test('geänderte Dateien', async () => {
  const s = state(), f = new Fresh(), tex = s.mats.flatMap((m) => m.tex), p = tex[0].path, disk = new Map(tex.map((t) => [t.path, t.stamp]));
  let bad = false, opens = 0;
  const kern = { stamps: async (l) => l.map((x) => disk.get(x) ?? null), open: async (x) => { opens++; if (bad) throw 'halb'; return { name: x.split('\\').pop(), stamp: disk.get(x), w: 8, h: 8 }; } };
  const look = () => f.look(tex, kern);
  assert.equal((await look()).size + (await look()).size, 0);
  disk.set(p, '2'); assert.equal((await look()).size, 0); // das andere Programm schreibt vielleicht noch
  const by = await look(); assert.deepEqual([...by.keys()], [p]);
  const { put, names } = f.apply(by), old = s.mats, now = put(old);
  assert.equal(put(old), now); assert.equal(now[1], old[1]); assert.equal(now[0].tex[0].w, 8); assert.equal(now[0].tex[0].id, old[0].tex[0].id); assert.deepEqual([...names], ['Mauer_color.png']);
  const other = [{ ...old[0], on: false }]; assert.equal(put(other)[0].tex[0], now[0].tex[0]);
  bad = true; opens = 0; disk.set(p, '3'); await look();
  for (let i = 0; i < 3; i++) assert.equal((await look()).size, 0);
  await assert.rejects(look(), /nicht lesbar: halb/); await look(); assert.equal(opens, 4);
  bad = false; disk.delete(p); for (let i = 0; i < 3; i++) assert.equal((await look()).size, 0);
  assert.equal((await look()).get(p), null);
});
const LOOK = { min: [0, 0, 0, 255], max: [200, 200, 200, 255], mean: [90, 90, 90, 255], gray: 1, unit: 0, green: 0, dark: 0, bright: 0, need: 4096, fake16: false };
const flat = (f) => ({ w: 64, h: 64, d: Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => (i % 4 === 3 ? 255 : f((i >> 2) % 64, i >> 8))) });
const seen = (name, kind, look, x) => T(name, kind, { look: { ...LOOK, ...look }, pv: flat(() => 9), ...x });
const pack = (tex, p = 'gltf') => ({ id: 'm' + ids.n++, name: 'A', src: '', tex, preset: p, on: true, outs: outputs(tex, p, 'A') });
const types = (m) => findings(m).map((x) => x.type).sort().join();
const NRM = { gray: 0, unit: 1, mean: [127, 127, 240, 255], green: 0.9 };
test('gepackte Texturen erkennen und zerlegen', () => {
  assert.deepEqual(['Wand_ORM.png', 'Wand_ARM.tga', 'Wand_rma.png', 'Lantern_roughnessMetallic.png', 'Corset_occlusionRoughnessMetallic.png', 'Tor_MaskMap.png', 'Tor_Mask_Map.png', 'Tor_MetallicSmoothness.tif', 'Tor_Mask.png', 'Form_2K.png', 'WallORM.png', 'Storm.png'].map((f) => guess(f) + ' ' + packName(f, 'x')),
    ['orm Wand', 'orm Wand', 'rma Wand', 'mr Lantern', 'orm Corset', 'mask Tor', 'mask Tor', 'ms Tor', 'other Tor', 'other Form', 'orm Wall', 'other Storm']);
  const mm = T('A_MaskMap.png', 'mask'), L = (m) => m.outs.find((o) => o.type === 'pack').slots.map((y) => y.tex ? 'RGBA'[y.ch] + (y.inv ? '!' : '') : y.val);
  assert.deepEqual(L(pack([mm], 'unreal')), ['G', 'A!', 'R', 255]); // Unity nach Unreal
  assert.deepEqual(L(pack([mm], 'unity')), ['R', 'G', 'B', 'A']); // Detailmaske bleibt
  assert.deepEqual(L(pack([T('A_ORM.png', 'orm')], 'unity')), ['B', 'R', 0, 'G!']);
  const ao = T('A_AO.png', 'ao'), e = pack([mm, ao], 'einzeln');
  assert.deepEqual(e.outs.map((o) => o.name), ['AO', 'Roughness', 'Metallic']);
  assert.equal(e.outs[0].slots[0].tex, ao.id); // eine eigene Datei geht vor
  assert.deepEqual(L({ outs: [e.outs[1]] }), ['A!', 'A!', 'A!', 255]);
  assert.deepEqual(joinTex(e, [T('A_Normal.png', 'normal')]).outs.map((o) => o.name), ['AO', 'Roughness', 'Metallic', 'Normal']);
  setOwn([{ name: 'V', outs: asPreset(pack([mm], 'unreal')), pat: 'T_{paket}' }]); // Vorlage aus einer gepackten Textur gilt auch für einzelne
  assert.deepEqual(L(pack([T('a_r.png', 'rough'), ao], ownId('V'))), ['R', 'R', 0, 255]);
  assert.deepEqual(L(pack([T('A_ORM.png', 'orm')], ownId('V'))), ['R', 'G', 'B', 255]);
  setOwn([]);
});
test('Dateinamen und Speicher', () => {
  const m = pack([T('A_n.png', 'normal'), T('A_ORM.png', 'orm')]), n = m.outs[1], o = m.outs[2], name = (pat, o, d = 'gl') => fileName({ ...m, pat }, o, d);
  assert.deepEqual([name('', o), name('T_{paket}_{ausgabe}', o), name('{ausgabe}-{Größe}', { ...o, max: 512 }), name('{paket}_{ausgabe}_{richtung}', o), name('{paket}_{ausgabe}_{richtung}', { ...n, dir: 'both' }, 'dx'), name('', { ...n, dir: 'both' }, 'dx'), name('{paket}_{x}', o)],
    ['A_ORM', 'T_A_ORM', 'ORM-512', 'A_ORM', 'A_Normal_DX', 'A_Normal_DX', 'A_{x}']);
  assert.deepEqual(dims(m, { ...o, max: 1024 }), [1024, 1024]);
  assert.equal(vram([4, 4]), 16 * 3); assert.equal(Math.round(vram([4096, 4096]) / 1048576 * 10), 213);
  const s = { mats: [m], cur: 0, out: o.id }, q = go(s, { aktion: 'dateiname', pakete: ['alle'], muster: 'T_{paket}_{ausgabe}' });
  assert.equal(details(q, 'A', R).ausgaben[2].datei, 'T_A_ORM.png');
  no(s, { aktion: 'dateiname', pakete: ['alle'], muster: 'X' }, /braucht \{ausgabe\}/);
  assert.equal(fromFile(JSON.parse(JSON.stringify(toFile({ ...q, all: true }))), new Map()).mats[0].pat, 'T_{paket}_{ausgabe}');
});
test('Prüfung', () => {
  let m = pack([seen('A_n.png', 'normal', { ...NRM, green: -0.9 })]);
  assert.equal(types(m), 'richtung'); assert.equal(findings(m)[0].sure, false);
  const f = repair(m, 'richtung:A_n.png'); assert.equal(f.tex[0].dir, 'dx'); assert.equal(types(f), ''); assert.equal(types(accept(m, 'richtung:A_n.png')), '');
  assert.equal(types(pack([seen('A_n.png', 'normal', { ...NRM, green: -0.23 })])), ''); // unklar: nichts behaupten
  assert.equal(types(pack([seen('A_n.jpg', 'normal', NRM)])), 'jpg');
  m = pack([seen('A_ao.png', 'ao', NRM)]); // falsch benannt: Typ ändern belegt die Kanäle neu
  assert.equal(types(m), 'normal'); m = repair(m, 'normal:A_ao.png'); assert.equal(m.outs[1].slots[0].tex, m.tex[0].id); assert.equal(m.outs[2].slots[0].tex, null);
  m = repair(pack([seen('A_ao.png', 'ao', { max: [0, 0, 0, 255], min: [0, 0, 0, 255], need: 0 })]), 'schwarz:A_ao.png'); assert.equal(m.outs[2].slots[0].val, 255);
  const cave = (x, y) => (x + y) % 32 * 8, inv = (x, y) => 255 - cave(x, y), ro = (pv) => pack([seen('A_ao.png', 'ao', {}, { pv: flat(cave) }), seen('A_r.png', 'rough', {}, { pv: flat(pv) })]);
  assert.equal(types(ro(inv)), ''); assert.equal(types(ro(cave)), 'glanz');
  m = ro(cave); const g = repair(m, 'glanz:A_r.png'); assert.equal(g.tex[1].kind, 'gloss'); assert.equal(g.outs[2].slots[1].inv, true); assert.equal(types(g), '');
  m = pack([seen('A_ORM.png', 'orm', { need: 1024, gray: 0 })]); assert.equal(types(m), 'detail'); m = repair(m, 'detail:ORM'); assert.equal(m.outs[2].max, 1024); assert.equal(types(m), '');
  assert.equal(types(pack([seen('A_ao.png', 'ao', { need: 1024 }), seen('A_r.png', 'rough', {})])), ''); // eine feine Quelle genügt
  m = pack([seen('A_n.png', 'normal', { ...NRM, fake16: true }, { bits: 16, w: 1000 })]); assert.equal(types(m), 'bit,zweier'); assert.equal(repair(m, 'bit:A_n.png').outs[1].bits, 8);
  const d = details({ mats: [m], cur: 0, out: m.outs[0].id }, 'A', R); assert.match(d.funde[0], /^A_n.png: Keine Zweierpotenz\. 1000/);
  assert.deepEqual(fromFile(JSON.parse(JSON.stringify(toFile({ mats: [accept(m, 'bit:A_n.png')], all: true }))), new Map()).mats[0].okay, ['bit:A_n.png']);
});
