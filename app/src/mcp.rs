//! Model Context Protocol über stdio: `condense --mcp`. Claude Code startet diesen Prozess.
//! Er kennt das Protokoll und die Liste der Werkzeuge. Jeden Aufruf reicht er an das offene Condense weiter.
//! Spricht den alten Handshake (initialize, bis 2025-11-25) und die zustandslose Fassung 2026-07-28.

use serde_json::{json, Map, Value};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::time::Duration;

/// Adresse und Schlüssel des offenen Programms stehen in der Umgebung dieses Prozesses, siehe chat.rs
pub const PORT: &str = "CONDENSE_PORT";
pub const KEY: &str = "CONDENSE_KEY";
/// So lange darf ein Werkzeug rechnen
pub const WAIT: Duration = Duration::from_secs(90);

const MODERN: &str = "2026-07-28";
const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const GUIDE: &str = "Condense packt, verkleinert und exportiert PBR-Texturen. Die Werkzeuge arbeiten am Projekt, das der Nutzer gerade geöffnet hat.";

pub fn tools() -> Value {
    serde_json::from_str(include_str!("tools.json")).expect("tools.json ist gültig")
}

pub fn text(t: &str, error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": t }], "isError": error })
}

/// Antwort auf eine Zeile. `None`, wenn keine vorgesehen ist (Benachrichtigungen).
fn answer(line: &str, call: &dyn Fn(&str, &Value) -> Value) -> Option<Value> {
    let fail = |id: Value, code: i32, message: &str| Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }));
    let Ok(q) = serde_json::from_str::<Value>(line) else { return fail(Value::Null, -32700, "Parse error") };
    if !q.is_object() {
        return fail(Value::Null, -32600, "Invalid Request");
    }
    let id = q.get("id")?.clone();
    if !id.is_string() && !id.is_number() {
        return fail(Value::Null, -32600, "Invalid Request");
    }
    let Some(method) = q["method"].as_str() else {
        return if q.get("result").or(q.get("error")).is_some() { None } else { fail(id, -32600, "Invalid Request") };
    };
    let none = json!({});
    let params = q.get("params").unwrap_or(&none);
    if !params.is_object() {
        return fail(id, -32602, "Invalid params");
    }
    let meta = &params["_meta"];
    let version = meta["io.modelcontextprotocol/protocolVersion"].as_str();
    if let Some(v) = version.filter(|v| *v != MODERN) {
        let known: Vec<_> = [MODERN].iter().chain(&LEGACY).collect();
        return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32022, "message": "Unsupported protocol version", "data": { "supported": known, "requested": v } } }));
    }
    let modern = version.is_some();
    if modern && meta.get("io.modelcontextprotocol/clientCapabilities").is_none() {
        return fail(id, -32602, "Missing clientCapabilities");
    }
    let info = json!({ "name": "condense", "title": "Condense", "version": env!("CARGO_PKG_VERSION") });
    let can = json!({ "tools": {} });
    let (mut result, cache) = match method {
        "initialize" if !modern => {
            let want = params["protocolVersion"].as_str().unwrap_or("");
            let use_ = LEGACY.iter().find(|v| **v == want).unwrap_or(&LEGACY[0]);
            (json!({ "protocolVersion": use_, "capabilities": can, "serverInfo": info, "instructions": GUIDE }), false)
        }
        "server/discover" if modern => (json!({ "supportedVersions": [MODERN], "capabilities": can, "instructions": GUIDE }), true),
        "server/discover" => return fail(id, -32602, "Missing protocolVersion"),
        "ping" => (json!({}), false),
        "tools/list" => (json!({ "tools": tools() }), true),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or("");
            if !tools().as_array().is_some_and(|l| l.iter().any(|t| t["name"] == name)) {
                return fail(id, -32602, "Unknown tool");
            }
            let args = params.get("arguments").unwrap_or(&none);
            if !args.is_object() {
                return fail(id, -32602, "Invalid arguments");
            }
            (call(name, args), false)
        }
        _ => return fail(id, -32601, "Method not found"),
    };
    if modern {
        let r: &mut Map<String, Value> = result.as_object_mut()?;
        r.insert("resultType".into(), "complete".into());
        r.insert("_meta".into(), json!({ "io.modelcontextprotocol/serverInfo": info }));
        if cache {
            r.insert("ttlMs".into(), 3_600_000.into());
            r.insert("cacheScope".into(), "public".into());
        }
    }
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

fn ask(port: u16, key: &str, name: &str, args: &Value) -> std::io::Result<Value> {
    let mut s = TcpStream::connect(("127.0.0.1", port))?;
    s.set_read_timeout(Some(WAIT + Duration::from_secs(10)))?;
    s.write_all(format!("{}\n", json!({ "key": key, "tool": name, "args": args })).as_bytes())?;
    let mut line = String::new();
    BufReader::new(s).read_line(&mut line)?;
    Ok(serde_json::from_str(&line)?)
}

/// Läuft, bis Claude Code die Eingabe schließt
pub fn serve() {
    let port = std::env::var(PORT).ok().and_then(|p| p.parse().ok()).unwrap_or(0);
    let key = std::env::var(KEY).unwrap_or_default();
    let call = |name: &str, args: &Value| ask(port, &key, name, args).unwrap_or_else(|_| text("Condense antwortet nicht. Vielleicht ist es geschlossen.", true));
    let mut out = std::io::stdout();
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        if let Some(a) = answer(&line, &call) {
            if writeln!(out, "{a}").and_then(|_| out.flush()).is_err() {
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn go(q: Value) -> Option<Value> {
        answer(&q.to_string(), &|n, a| text(&format!("{n} {a}"), false))
    }

    #[test]
    fn alter_handshake() {
        let r = go(json!({ "jsonrpc": "2.0", "id": 0, "method": "initialize", "params": { "protocolVersion": "2025-06-18" } })).unwrap();
        assert_eq!(r["result"]["protocolVersion"], "2025-06-18");
        assert!(go(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).is_none());
        let l = go(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" })).unwrap();
        assert_eq!(l["result"]["tools"].as_array().unwrap().len(), 4);
        assert!(l["result"].get("resultType").is_none());
        let c = go(json!({ "jsonrpc": "2.0", "id": "a", "method": "tools/call", "params": { "name": "pakete_lesen", "arguments": { "paket": "Mauer" } } })).unwrap();
        assert_eq!(c["result"]["content"][0]["text"], r#"pakete_lesen {"paket":"Mauer"}"#);
        assert_eq!(c["id"], "a");
    }

    #[test]
    fn neue_fassung() {
        let meta = json!({ "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {} });
        let r = go(json!({ "jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": { "_meta": meta } })).unwrap();
        assert_eq!((&r["result"]["supportedVersions"][0], &r["result"]["resultType"]), (&json!(MODERN), &json!("complete")));
        let r = go(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": { "_meta": { "io.modelcontextprotocol/protocolVersion": "2030-01-01" } } })).unwrap();
        assert_eq!(r["error"]["code"], -32022);
    }

    #[test]
    fn falsche_anfragen() {
        assert_eq!(answer("{", &|_, _| Value::Null).unwrap()["error"]["code"], -32700);
        for (q, code) in [
            (json!([1]), -32600),
            (json!({ "id": 1 }), -32600),
            (json!({ "id": 1, "method": "weg" }), -32601),
            (json!({ "id": 1, "method": "tools/call", "params": { "name": "weg" } }), -32602),
            (json!({ "id": 1, "method": "tools/call", "params": { "name": "pakete_lesen", "arguments": 3 } }), -32602),
        ] {
            assert_eq!(go(q).unwrap()["error"]["code"], code);
        }
    }
}
