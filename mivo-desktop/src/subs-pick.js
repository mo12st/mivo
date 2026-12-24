// The bar's "Load from file" row, on the app's side of the wire.
//
// The bar draws the row, but a file dialog is a window thing and mpv has
// none, so the click comes back here as `mivo-subfile` over the message
// channel the bar already uses. The webview then opens a picker it never
// shows, the chosen text goes to the app's own command (which writes it
// where mpv can read it), and the bar adds the track itself with the path it
// gets back. No new dependency and no dialog plugin: the picker is the
// webview's own <input type="file">.
//
// Everything the flow touches is passed in, so the rules can be tested
// without a window: pick -> check -> hand to the app -> tell the bar.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoSubsPick = api;
})(typeof self !== "undefined" ? self : this, function () {
  const EXTENSIONS = ["srt", "ass", "ssa", "vtt"];
  const ACCEPT = EXTENSIONS.map((e) => `.${e}`).join(",");
  // A subtitle is text: past a few megabytes it is not a subtitle, and the
  // bytes cross the IPC boundary as a string.
  const MAX_BYTES = 4 * 1024 * 1024;

  function extensionOf(name) {
    const base = String(name || "").split(/[\\/]/).pop() || "";
    const dot = base.lastIndexOf(".");
    // dot <= 0 rejects both "no extension" and a dotfile like ".srt".
    if (dot <= 0) return "";
    return base.slice(dot + 1).toLowerCase();
  }

  function refuseReason(file) {
    if (!file) return "no file was picked";
    const ext = extensionOf(file.name);
    if (!EXTENSIONS.includes(ext)) {
      return `the player reads ${EXTENSIONS.join(", ")}, not ${ext || "a file with no extension"}`;
    }
    if (!(file.size > 0)) return "the picked file is empty";
    if (file.size > MAX_BYTES) return `the file is ${file.size} bytes; the limit is ${MAX_BYTES}`;
    return "";
  }

  function readText(file) {
    if (typeof file.text === "function") return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("read failed"));
      reader.readAsText(file, "utf-8");
    });
  }

  async function accept(file, { invoke, tellBar }) {
    const why = refuseReason(file);
    if (why) return { ok: false, reason: why };
    const text = await readText(file);
    // A file of nothing but whitespace is a pick that would add an empty
    // track and look like the row did nothing.
    if (!String(text).trim()) return { ok: false, reason: "the picked file is empty" };
    const path = await invoke("subs_load_file", { name: file.name, text });
    if (!path) return { ok: false, reason: "the app did not return a path" };
    tellBar("sub-file", path);
    return { ok: true, path };
  }

  function open({ doc, invoke, tellBar, log }) {
    if (!doc || typeof invoke !== "function") return null;
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = ACCEPT;
    input.style.display = "none";
    doc.body.appendChild(input);
    const drop = () => { try { input.remove(); } catch { /* already gone */ } };
    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      if (!file) { drop(); return; }
      try {
        const out = await accept(file, { invoke, tellBar });
        if (!out.ok && typeof log === "function") log(`subs-load-refused ${out.reason}`);
      } catch (e) {
        if (typeof log === "function") {
          log(`subs-load-failed ${String((e && e.message) || e).slice(0, 120)}`);
        }
      } finally {
        drop();
      }
    }, { once: true });
    input.click();
    return input;
  }

  return { EXTENSIONS, ACCEPT, MAX_BYTES, extensionOf, refuseReason, accept, open };
});
