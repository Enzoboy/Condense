// Kleine Laufzeit für die Vorlage in index.html. Sie übersetzt die Vorlage einmal beim Start in Preact-Aufrufe.
//   {{name.feld}}                    Wert einsetzen
//   <sc-for list="{{x}}" as="y">     für jeden Eintrag wiederholen
//   <sc-if value="{{x}}">            nur zeigen, wenn x gesetzt ist
//   <sc-part name="x">               Baustein aus <template data-part="x"> einsetzen
import { h, render } from './vendor/preact.module.js';

const EVENTS = { ondoubleclick: 'ondblclick', onchange: 'oninput' };

function value(text) {
  const parts = text.split(/\{\{\s*([\w.]+)\s*\}\}/);
  if (parts.length === 1) return () => text;
  const get = (path) => {
    const k = path.split('.');
    return (s) => k.reduce((o, x) => (o == null ? o : o[x]), s);
  };
  const holes = parts.map((p, i) => (i % 2 ? get(p) : p));
  if (parts.length === 3 && !parts[0] && !parts[2]) return holes[1]; // allein stehend: der Wert selbst, auch Funktionen
  return (s) => holes.map((x) => (typeof x === 'string' ? x : (x(s) ?? ''))).join('');
}

function compile(node, parts) {
  if (node.nodeType === 3) {
    if (/^\s*$/.test(node.data) && node.data.includes('\n')) return null;
    return value(node.data);
  }
  if (node.nodeType !== 1) return null;
  const tag = node.localName;
  const list = (n) => [...n.childNodes].map((c) => compile(c, parts)).filter(Boolean);
  if (tag === 'sc-part') return compile(parts[node.getAttribute('name')], parts);
  const kids = list(tag === 'template' ? node.content : node),
    all = (s) => kids.map((k) => k(s));
  if (tag === 'template') return all;
  if (tag === 'sc-if') {
    const v = value(node.getAttribute('value'));
    return (s) => (v(s) ? all(s) : null);
  }
  if (tag === 'sc-for') {
    const v = value(node.getAttribute('list')),
      as = node.getAttribute('as');
    return (s) => (v(s) || []).map((x) => all({ ...s, [as]: x }));
  }
  const props = [...node.attributes].map((a) => [EVENTS[a.name] || a.name, value(a.value)]);
  return (s) => h(tag, Object.fromEntries(props.map(([k, v]) => [k, v(s)])), all(s));
}

export function start(App, host) {
  const parts = {};
  document.querySelectorAll('template[data-part]').forEach((t) => {
    parts[t.dataset.part] = t;
  });
  const view = compile(document.querySelector('#app'), parts),
    app = new App();
  let due = false;
  const draw = () => {
    due = false;
    render(h('div', null, view(app.renderVals())), host);
    app.componentDidUpdate();
  };
  app.redraw = () => {
    if (!due) {
      due = true;
      queueMicrotask(draw);
    }
  };
  render(h('div', null, view(app.renderVals())), host);
  app.componentDidMount();
  return app;
}
