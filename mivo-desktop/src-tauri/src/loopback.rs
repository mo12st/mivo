//! The proxy's second front door.
//!
//! The webview plays through a Tauri custom scheme (`mivo-stream.localhost`),
//! which exists only inside WebView2. libmpv is not the webview: it has its own
//! network stack and asks the OS to resolve that name, which fails, and the
//! play stops with mpv's generic load error (`MPV_ERROR_LOADING_FAILED`, -13).
//! So the same handler is served here on a real loopback socket, and
//! `mpv_play` rewrites the URL to it before `loadfile`.
//!
//! Nothing about the proxy changes: `proxy_fetch_h` is the same function the
//! custom scheme calls, so the playlist rewrite, the header replay, the cookie
//! jar and the segment proxy all keep working, and `downloads::serve_local`
//! serves offline files the way the scheme does. The playlist rewrite is told
//! which front door it was served from, so variants, keys and segments come
//! back here rather than to a name mpv cannot resolve.
//!
//! Exposure, stated plainly: any process on this machine, and any page in any
//! browser on it, can reach this port. It is bound to 127.0.0.1 only, it
//! answers 403 to anything that does not carry this launch's token, and the
//! token is checked before the query is parsed, so an unauthenticated request
//! cannot cause a fetch or read a file. A local process that reads the token
//! out of mpv's command line can use the port as a proxy to public URLs: the
//! upstream guard still refuses private and loopback targets, so it reaches
//! nothing on this machine or its network that it could not already reach.

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

/// A request head is a request line plus a handful of headers. Anything
/// larger is not mpv, and is not read.
const MAX_HEAD: usize = 8 * 1024;
/// mpv keeps a couple of segments in flight; a cap keeps a local flood from
/// turning into unbounded threads.
const MAX_CONNECTIONS: usize = 24;

static BASE: OnceLock<Option<String>> = OnceLock::new();
static TOKEN: OnceLock<String> = OnceLock::new();
static OPEN: AtomicUsize = AtomicUsize::new(0);

/// Start the listener once. Returns the base URL a play should use, or None
/// when the socket could not be opened, in which case the app keeps using the
/// custom scheme exactly as it does today.
pub fn start() -> Option<String> {
    BASE.get_or_init(bind).clone()
}

fn bind() -> Option<String> {
    let token = new_token();
    let listener = match TcpListener::bind(("127.0.0.1", 0)) {
        Ok(l) => l,
        Err(e) => {
            crate::log_line("loopback", &format!("bind failed err={e}"));
            return None;
        }
    };
    let port = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(e) => {
            crate::log_line("loopback", &format!("no local addr err={e}"));
            return None;
        }
    };
    let _ = TOKEN.set(token.clone());
    let base = format!("http://127.0.0.1:{port}/{token}");
    let spawned = std::thread::Builder::new()
        .name("mivo-loopback".to_string())
        .spawn(move || {
            for conn in listener.incoming() {
                match conn {
                    Ok(stream) => {
                        std::thread::spawn(move || serve(stream));
                    }
                    Err(e) => crate::log_line("loopback", &format!("accept err={e}")),
                }
            }
        });
    match spawned {
        Ok(_) => {
            crate::log_line("loopback", &format!("listening port={port}"));
            Some(base)
        }
        Err(e) => {
            crate::log_line("loopback", &format!("thread failed err={e}"));
            None
        }
    }
}

/// The base the app should hand a player, or None when the socket did not
/// open. The webview asks for it at boot and uses it for both players; the
/// custom scheme stays the fallback, which is what a failed bind leaves.
pub fn base() -> Option<String> {
    BASE.get().and_then(|b| b.clone())
}

/// 128 bits from the OS-seeded generator. Guessing it is not a threat model
/// this port has to survive; being unguessable at all is.
fn new_token() -> String {
    let a: u64 = rand::random();
    let b: u64 = rand::random();
    format!("{a:016x}{b:016x}")
}

/// The URL a native play should load. Anything that is not the custom scheme
/// is returned untouched, and so is the scheme URL when no listener is up.
pub fn for_mpv(url: &str) -> String {
    match BASE.get().and_then(|b| b.as_deref()) {
        Some(base) => rewrite_against(base, url),
        None => url.to_string(),
    }
}

fn rewrite_against(base: &str, url: &str) -> String {
    match url.strip_prefix(crate::SCHEME_BASE) {
        // The scheme form is "<base>/?u=...", so the rest starts with '/'.
        // A name that merely begins with the scheme host
        // ("mivo-stream.localhost.evil") is not the proxy and is left alone.
        Some(rest) if rest.is_empty() || rest.starts_with('/') => format!("{base}{rest}"),
        _ => url.to_string(),
    }
}

/// mpv echoes the URL it was given, and that URL carries the token in its
/// path. crash.log gets "<token>" instead.
pub fn redact(line: &str) -> String {
    match TOKEN.get() {
        Some(t) if !t.is_empty() => line.replace(t.as_str(), "<token>"),
        _ => line.to_string(),
    }
}

struct Open;
impl Drop for Open {
    fn drop(&mut self) {
        OPEN.fetch_sub(1, Ordering::SeqCst);
    }
}

fn serve(mut stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
    if OPEN.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
        OPEN.fetch_sub(1, Ordering::SeqCst);
        let body = b"busy";
        write_response(&mut stream, 503, &text_headers(), body, false);
        return;
    }
    let _open = Open;

    let mut reader = match stream.try_clone() {
        Ok(s) => BufReader::new(s),
        Err(_) => return,
    };
    let mut lines: Vec<String> = Vec::new();
    let mut total = 0usize;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) => return,
            Ok(n) => total += n,
            Err(_) => return,
        }
        if total > MAX_HEAD {
            write_response(&mut stream, 431, &text_headers(), b"head too large", false);
            return;
        }
        if line == "\r\n" || line == "\n" {
            break;
        }
        lines.push(line.trim_end().to_string());
    }
    if lines.is_empty() {
        return;
    }

    let mut parts = lines[0].split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let head_only = method == "HEAD";
    if !(method == "GET" || head_only || method == "OPTIONS") {
        write_response(&mut stream, 405, &text_headers(), b"method", false);
        return;
    }
    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p, q),
        None => (target, ""),
    };

    // The token is checked before the query is parsed: nothing below this
    // point runs for a request that did not carry it.
    let want = match TOKEN.get() {
        Some(t) => t.as_str(),
        None => {
            write_response(&mut stream, 503, &text_headers(), b"no token", false);
            return;
        }
    };
    if !constant_eq(path.trim_matches('/'), want) {
        crate::log_line("loopback", &format!("reject reason=no-token path={}", path.len()));
        write_response(&mut stream, 403, &text_headers(), b"forbidden", false);
        return;
    }

    if method == "OPTIONS" {
        // A byte-range playlist fetch from the webview is a cross-origin
        // request carrying Range, which the browser preflights.
        let mut h = text_headers();
        h.push(("Access-Control-Allow-Origin".to_string(), "*".to_string()));
        h.push(("Access-Control-Allow-Methods".to_string(), "GET, HEAD, OPTIONS".to_string()));
        h.push(("Access-Control-Allow-Headers".to_string(), "range, origin, accept".to_string()));
        h.push(("Access-Control-Max-Age".to_string(), "600".to_string()));
        write_response(&mut stream, 204, &h, b"", false);
        return;
    }
    let stream_url = crate::query_param(query, "u").unwrap_or_default();
    let referer = crate::query_param(query, "r").unwrap_or_default();
    let stream_headers = crate::parse_proxy_headers(
        &crate::query_param(query, "h").unwrap_or_default());
    let session_id = crate::query_param(query, "sid").filter(|v| crate::valid_session_id(v));
    let local_id = crate::query_param(query, "f").unwrap_or_default();
    let local_file = crate::query_param(query, "file").unwrap_or_default();
    let range = header_value(&lines, "range");

    let (status, headers, body) = if !local_id.is_empty() {
        crate::log_line("loopback", "in kind=local");
        crate::downloads::serve_local(&local_id, &local_file, range)
    } else {
        let base = match BASE.get().and_then(|b| b.as_deref()) {
            Some(b) => b.to_string(),
            None => {
                write_response(&mut stream, 503, &text_headers(), b"no base", false);
                return;
            }
        };
        let host = crate::host_of(&stream_url);
        crate::log_line("loopback", &format!(
            "in kind=stream host={host} range={} referer={} sid={}",
            if range.is_some() { "yes" } else { "no" },
            if referer.is_empty() { "no" } else { "yes" },
            if session_id.is_some() { "yes" } else { "no" }));
        match tauri::async_runtime::block_on(crate::proxy_fetch_h(
            &stream_url, &referer, range, &stream_headers,
            session_id.as_deref(), &base))
        {
            Ok(x) => x,
            Err(e) => {
                // The failure text carries the signed URL; collapse it to
                // the host before it is written down.
                let msg: String = e.replace(stream_url.as_str(), host.as_str())
                    .chars().take(140).collect();
                crate::log_line("loopback", &format!("fail host={host} err={msg}"));
                (502, text_headers(), e.into_bytes())
            }
        }
    };

    write_response(&mut stream, status, &headers, &body, head_only);
}

fn text_headers() -> Vec<(String, String)> {
    vec![("Content-Type".to_string(), "text/plain".to_string())]
}

fn header_value(lines: &[String], name: &str) -> Option<String> {
    let want = format!("{name}:");
    for line in lines.iter().skip(1) {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with(&want) {
            return Some(line[want.len()..].trim().to_string());
        }
    }
    None
}

/// Length-independent compare for the token. The port is loopback-only, so
/// timing is not the threat; this costs nothing and removes the question.
fn constant_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for i in 0..a.len() {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        204 => "No Content",
        206 => "Partial Content",
        301 => "Moved Permanently",
        302 => "Found",
        304 => "Not Modified",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        416 => "Range Not Satisfiable",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        _ => "OK",
    }
}

/// Hop-by-hop headers belong to the connection this response replaces, so
/// they are not copied from the upstream reply.
fn is_hop_by_hop(name: &str) -> bool {
    matches!(name.to_ascii_lowercase().as_str(),
        "connection" | "keep-alive" | "transfer-encoding" | "content-length"
        | "te" | "trailer" | "upgrade" | "proxy-authenticate" | "proxy-authorization")
}

fn write_response(stream: &mut TcpStream, status: u16, headers: &[(String, String)],
                  body: &[u8], head_only: bool) {
    let mut out = String::with_capacity(256);
    out.push_str(&format!("HTTP/1.1 {status} {}\r\n", reason(status)));
    let mut saw_type = false;
    for (k, v) in headers {
        if is_hop_by_hop(k) {
            continue;
        }
        if k.eq_ignore_ascii_case("content-type") {
            saw_type = true;
        }
        if v.contains('\r') || v.contains('\n') {
            continue;
        }
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    if !saw_type {
        out.push_str("Content-Type: application/octet-stream\r\n");
    }
    if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("access-control-allow-origin")) {
        out.push_str("Access-Control-Allow-Origin: *\r\n");
    }
    out.push_str(&format!("Content-Length: {}\r\n", body.len()));
    out.push_str("Accept-Ranges: bytes\r\n");
    // The body is complete in memory, so there is nothing to reuse the
    // connection for; mpv opens a fresh one per request.
    out.push_str("Connection: close\r\n\r\n");
    let _ = stream.write_all(out.as_bytes());
    if !head_only {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
    let _ = stream.shutdown(std::net::Shutdown::Both);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn the_token_is_the_only_way_in() {
        // Bound in the test process, so this is the same code the app runs.
        let base = start().expect("listener");
        let addr = base.trim_start_matches("http://");
        let host_port = addr.split('/').next().unwrap().to_string();
        let token = base.rsplit('/').next().unwrap().to_string();
        assert_eq!(token.len(), 32, "token is 128 bits of hex");

        let send_method = |method: &str, target: &str| -> String {
            let mut s = TcpStream::connect(&host_port).expect("connect");
            let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
            let req = format!("{method} {target} HTTP/1.1\r\nHost: {host_port}\r\nOrigin: http://tauri.localhost\r\nAccess-Control-Request-Method: GET\r\nAccess-Control-Request-Headers: range\r\n\r\n");
            s.write_all(req.as_bytes()).expect("write");
            let mut buf = Vec::new();
            let _ = s.read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).into_owned()
        };
        let send = |target: &str| -> String { send_method("GET", target) };

        // No token: refused, and refused before any query is parsed. The
        // query here names a stream, and the answer must still be 403 with
        // no fetch attempted.
        let refused = send("/?u=https://cdn.example/v.m3u8");
        assert!(refused.starts_with("HTTP/1.1 403"),
            "a request without the token was not refused: {refused}");
        assert!(!refused.contains("cdn.example"),
            "the refusal echoed the target: {refused}");

        // A wrong token of the right shape is refused the same way.
        let wrong = send(&format!("/{}?u=https://cdn.example/v.m3u8", "0".repeat(32)));
        assert!(wrong.starts_with("HTTP/1.1 403"), "wrong token accepted: {wrong}");

        // The local-file branch is behind the same gate, and an unknown id
        // answers 404 without touching the disk or the network, so this
        // proves the gate opens without a fetch.
        let locked = send("/?f=nope&file=x");
        assert!(locked.starts_with("HTTP/1.1 403"),
            "the local-file branch answered without the token: {locked}");
        let preflight_no_token = send_method("OPTIONS", "/?u=https://cdn.example/v.m3u8");
        assert!(preflight_no_token.starts_with("HTTP/1.1 403"),
            "preflight without token was not refused: {preflight_no_token}");
        let preflight = send_method("OPTIONS",
            &format!("/{token}/?u=https://cdn.example/v.m3u8"));
        assert!(preflight.starts_with("HTTP/1.1 204"),
            "preflight with token failed: {preflight}");
        assert!(preflight.contains("Access-Control-Allow-Origin: *"));
        assert!(preflight.contains("Access-Control-Allow-Headers: range"));
        let allowed = send(&format!("/{token}/?f=nope&file=x"));
        assert!(!allowed.starts_with("HTTP/1.1 403"),
            "the real token was refused: {allowed}");
        assert!(allowed.contains("404"),
            "an unknown download should be a 404: {allowed}");
    }

    #[test]
    fn a_playlist_served_here_names_this_door_in_its_children() {
        // The trap: the rewrite used to hardcode the custom scheme, so mpv
        // would load the master and die on the first variant. With the base
        // threaded through, every child names the door it came from.
        let base = "http://127.0.0.1:4567/deadbeef";
        let text = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n\
                    #EXTINF:4,\nseg1.ts\n#EXTINF:4,\nseg2.ts\n";
        let out = crate::rewrite_playlist_b(text, "https://cdn.example/v.m3u8",
            "https://ref.example/", &Default::default(), None, base);
        let children: Vec<&str> = out.lines().filter(|l| !l.starts_with('#')).collect();
        assert_eq!(children.len(), 2, "segments lost: {out}");
        for line in children {
            assert!(line.starts_with(base),
                "a segment does not point at the door it was served from: {line}");
            assert!(!line.contains("mivo-stream.localhost"),
                "a segment still names the webview-only scheme: {line}");
        }
        assert!(out.contains(base), "the key URI does not point at this door: {out}");
        assert!(!out.contains("mivo-stream.localhost"), "scheme host survived: {out}");
    }

    #[test]
    fn only_the_scheme_url_is_rewritten_for_mpv() {
        let base = "http://127.0.0.1:4567/deadbeef";
        assert_eq!(
            rewrite_against(base, "http://mivo-stream.localhost/?u=https%3A%2F%2Fc%2Fv.m3u8&r=x"),
            "http://127.0.0.1:4567/deadbeef/?u=https%3A%2F%2Fc%2Fv.m3u8&r=x");
        // A direct URL is mpv's own business and is never rewritten.
        let direct = "https://cdn.example/v.m3u8?token=1";
        assert_eq!(rewrite_against(base, direct), direct);
        // A different host that merely looks local is not the proxy.
        let other = "http://mivo-stream.localhost.evil/?u=x";
        assert_eq!(rewrite_against(base, other), other);
        // With no listener, the scheme URL is left exactly as it was.
        if BASE.get().is_none() {
            let scheme = "http://mivo-stream.localhost/?u=x";
            assert_eq!(for_mpv(scheme), scheme);
        }
    }
}
