// Verlauf des Gesprächs. Liest die Ausgabe von Claude Code: eine JSON-Zeile je Ereignis (--output-format stream-json).
// Einträge: { kind: 'me' | 'claude' | 'change' | 'problem' | 'plan', … }
const DOES = {
  pakete_lesen: 'Liest die Pakete',
  pakete_aendern: 'Ändert die Pakete',
  vorschau_ansehen: 'Sieht sich das Bild an',
  export_vorschlagen: 'Bereitet den Export vor',
};

/** Text ohne Auszeichnungen, das Fenster zeigt nur einfachen Text */
export const plain = (t) =>
  t
    .replace(/^ *#+ +/gm, '')
    .replace(/^( *)[-*] +/gm, '$1• ')
    .replace(/\*\*|`/g, '')
    .trimEnd();

export class Log {
  constructor() {
    this.items = [];
    this.session = '';
    this.does = '';
    this.ended = this.signedOut = this.writing = this.streamed = false;
  }
  add(x) {
    this.items.push(x);
    this.writing = false;
    return x;
  }
  ask(t) {
    this.add({ kind: 'me', t });
    this.does = 'Denkt nach';
    this.ended = this.signedOut = this.streamed = false;
  }
  problem(t) {
    this.add({ kind: 'problem', t });
  }
  /** Unbekanntes wird übergangen, neue Versionen schicken mehr Ereignisse */
  line(text) {
    let v;
    try {
      v = JSON.parse(text);
    } catch {
      return;
    }
    if (!v || typeof v !== 'object') return;
    if (typeof v.session_id === 'string' && v.session_id) this.session = v.session_id;
    if (v.type === 'stream_event') this.event(v.event || {});
    else if (v.type === 'assistant') {
      // Ganze Nachricht: nur nötig, wenn der Text nicht schon Stück für Stück kam. <synthetic> sind Meldungen von Claude Code selbst
      const m = v.message || {};
      if (m.model !== '<synthetic>' && !this.streamed && Array.isArray(m.content))
        m.content.forEach((p) => p.type === 'text' && this.add({ kind: 'claude', t: p.text }));
    } else if (v.type === 'result') {
      this.ended = true;
      this.does = '';
      if (!v.is_error) return;
      const why = String(v.result || (Array.isArray(v.errors) && v.errors.find(Boolean)) || '');
      this.signedOut = /\/login|Not logged in/.test(why);
      if (why.includes('No conversation found')) {
        this.session = '';
        this.problem('Der bisherige Verlauf ist auf diesem PC nicht mehr da. Schick die Nachricht noch einmal. Dann beginnt ein neues Gespräch.');
      } else if (!this.signedOut) this.problem(why ? 'Claude meldet: ' + why : 'Claude konnte die Anfrage nicht beenden.');
    }
  }
  event(e) {
    if (e.type === 'message_start') this.streamed = false;
    else if (e.type === 'content_block_start') {
      const b = e.content_block || {};
      this.writing = false;
      this.streamed = true;
      this.does = b.type === 'text' ? 'Schreibt' : (b.type === 'tool_use' && DOES[String(b.name).split('__').pop()]) || 'Denkt nach';
    } else if (e.type === 'content_block_delta' && e.delta && e.delta.type === 'text_delta') {
      if (!this.writing) this.add({ kind: 'claude', t: '' });
      this.writing = true;
      this.items[this.items.length - 1].t += e.delta.text;
    }
  }
}
