// Falsche Schnittstelle von Anthropic auf diesem PC. Damit läuft in der Prüfung das echte Claude Code, ohne Konto und ohne Netz.
// Je Nachricht steht fest, welche Werkzeuge "Claude" nacheinander ruft und was es am Ende sagt.
import http from 'node:http';

export function api(plan) {
  const seen = []; // alle Anfragen, für Prüfungen
  const server = http.createServer(async (q, r) => {
    let body = '';
    for await (const c of q) body += c;
    if (!/\/v1\/messages(\?|$)/.test(q.url)) return r.writeHead(404, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"not_found_error","message":"-"}}');
    const b = JSON.parse(body);
    seen.push(b);
    const parts = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content);
    // Schritte seit der letzten Nachricht des Nutzers zählen
    let done = 0, text = '';
    for (const m of [...b.messages].reverse().filter((m) => m.role === 'user')) {
      const n = parts(m).filter((p) => p.type === 'tool_result').length;
      if (n) { done += n; continue; }
      text = parts(m).map((p) => p.text || '').join('\n');
      if (Object.keys(plan).some((k) => text.includes(k))) break;
    }
    const steps = plan[Object.keys(plan).find((k) => text.includes(k))] || ['Hallo.'];
    let step = steps[Math.min(done, steps.length - 1)];
    if (step.wait) { await new Promise((f) => setTimeout(f, step.wait)); step = 'Zu spät.'; }
    const tool = typeof step !== 'string';
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, x) => r.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
    send('message_start', { message: { id: 'msg_' + seen.length, type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    if (tool) {
      send('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_' + seen.length, name: 'mcp__condense__' + step.tool, input: {} } });
      send('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(step.args || {}) } });
    } else {
      send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      for (const t of step.match(/.{1,12}/gs)) send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: t } });
    }
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
    send('message_stop', {});
    r.end();
  });
  /** Ergebnisse der Werkzeuge aus der letzten Anfrage */
  const results = () => (seen.at(-1)?.messages || []).filter((m) => m.role === 'user' && Array.isArray(m.content)).flatMap((m) => m.content.filter((p) => p.type === 'tool_result'));
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ port: server.address().port, seen, results, close: () => server.close() })));
}
/** Umgebung, mit der Claude Code nur diese Schnittstelle kennt */
export const apiEnv = (port, home) => ({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + port, ANTHROPIC_API_KEY: 'sk-ant-pruefung', CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' });
