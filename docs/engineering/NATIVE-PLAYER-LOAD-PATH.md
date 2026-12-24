# The native player's load path, and the bug that survived every gate

Written 2026-12-24, after the first installed build played a real provider
stream in the native player and stopped with `mpv stopped on error -13`.

Three findings here were expensive. Read them before touching the native
player, the stream proxy, or any native proof.

---

## 1. `-13` is `MPV_ERROR_LOADING_FAILED`, and it hides which failure happened

The shipped libmpv is cut from `mpv-dev-x86_64-20261210-git-afd386480c.7z`,
pinned by hash in `mivo-desktop/scripts/fetch-libmpv.ps1`. In
`libmpv/client.h` at commit `afd386480c`, line 347 of that file:

```c
MPV_ERROR_COMMAND = -12,
/**
 * Generic error on loading (usually used with mpv_event_end_file.error).
 */
MPV_ERROR_LOADING_FAILED = -13,
/**
 * Initializing the audio output failed.
 */
MPV_ERROR_AO_INIT_FAILED = -14,
```

The app turns it into the toast at `mivo-desktop/src-tauri/src/mpv_window.rs`
(lines 769-773):

```rust
if (*ev).event_id == MPV_EVENT_END_FILE && !(*ev).data.is_null() {
    if end.reason == MPV_END_FILE_REASON_ERROR {
        state.error = format!("mpv stopped on error {}", end.error);
```

Every way a load can fail arrives as that one number: a host that does not
resolve, an HTTP status the demuxer will not open (403/404/502 from a CDN or
from our own proxy), a TLS failure, a playlist that parses to nothing. So a
`-13` toast does not say what happened, and neither did the app's own log,
because the log carried the formatted string and not mpv's reason.

**What a fix must carry:** mpv's own log lines. `MPV_EVENT_LOG_MESSAGE`
(`mpv_request_log_messages(handle, "info")`) into the app's existing log,
not a separate file, so the "Copy logs" paste a person sends contains the
sentence mpv wrote ("Failed to open ...", "Could not resolve hostname ...",
"HTTP error 403"). Without that, every native failure stays a number.

---

## 2. `mivo-stream.localhost` is a Tauri custom scheme: it exists inside the webview and nowhere else

`mivo-desktop/src-tauri/src/lib.rs:9593` registers the stream proxy:

```rust
.register_asynchronous_uri_scheme_protocol("mivo-stream", |_ctx, request, responder| {
```

On Windows, Tauri serves those URLs through WebView2's resource
interception, and Tauri's own documentation states the URL form: on Windows
and Android it is `http://{protocol}.localhost/{path}`, implemented with
`AddWebResourceRequestedFilter`. The name is answered *inside the webview,
before DNS is ever asked*: Chromium maps `*.localhost` to loopback by spec,
and WebView2 intercepts the request itself.

Nothing in this app maps that name for anything else:

- no hosts entry is written anywhere (nothing in the repo touches
  `system32\drivers\etc\hosts`),
- no listener binds it,
- no resolver hook installs it.

Windows' own resolver knows the literal `localhost` and nothing else; RFC
6761's `*.localhost` rule is not implemented by it.

So the host works only because a resolver that happens to live inside the
webview maps it. That is fine for the HTML5 player, which runs inside that
webview. It is fatal for mpv, which does its own resolution.

**What a fix must satisfy:** mpv must never be handed a URL whose host only
exists inside WebView2. Either the player gets a real address (a loopback
HTTP server serving the same handlers), or the player is routed through a
loopback forward proxy (`--http-proxy=http://127.0.0.1:<port>`) so the
request carries the absolute URL and the host is never resolved.

One seam to watch in either shape: `rewrite_playlist_h`
(`lib.rs:7300`) writes absolute segment and key URLs through
`proxy_url_h`, which hardcodes `http://mivo-stream.localhost/?u=...`. If the
player reaches the proxy by a different origin, the rewritten playlist must
be written against *that* origin, or the master playlist plays and the first
variant or segment dies. That is the difference between a fix that looks
green on a fixture and one that survives a real HLS stream.

---

## 3. Why no gate caught it: every native proof feeds mpv `127.0.0.1` with a local file

The native proofs in this repo are good ones, and all of them bypass the
proxy:

- `mivo-desktop/scripts/native-bar-proof.ps1` takes
  `-MediaUrl http://127.0.0.1:8731/odyssey-pilot.mkv` and the workflow
  passes exactly that (`.github/workflows/mivo-desktop-windows.yml:547`
  and `:567`).
- `mivo-desktop/scripts/native-install-proof.ps1:166` does the same.
- `mivo-desktop/pilot-mpv` plays `tests/media/odyssey-pilot.mkv` over the
  same loopback fixture.

Nothing in the repo has ever given mpv a `mivo-stream.localhost` URL. The
only files that mention that host are the HTML5 path's (`main.js`,
`orchestrator.js`) and their tests. So the native player's first real
provider stream was the one a person opened on his own machine, and it was
the first time that path had ever run anywhere.

**What a native proof has to look like from now on:** the installed app, the
app's own provider flow with the native engine on, and a captured frame from
the native window that is not flat. A local fixture playing is not proof of
this path and must not be reported as if it were. One cheap assertion worth
keeping beside that proof: on the runner, `mivo-stream.localhost` does not
resolve (`[System.Net.Dns]::GetHostAddresses` throws), which states the
mechanism as a fact instead of a reading of the code.

---

## The shortest version

The webview has a resolver for that name. mpv does not. Every native gate
used a local file, so nothing ever asked mpv to fetch through the proxy.
`-13` is the one number that covers all load failures, and the app threw
away mpv's own explanation.
