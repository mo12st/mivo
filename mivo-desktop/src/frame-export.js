// Frame export, the webview's half: artwork in, premultiplied BGRA out.
//
// The up-next card carries a still, and `overlay-add` takes raw premultiplied
// BGRA, not a JPEG path. Decoding lives here because there is no image decoder
// in the crate, but the artwork's hosts send no CORS header, so these bytes
// cannot be fetched from this side: the app fetches them, this decodes and
// converts them, and the app writes the result where the bar can blit it.
//
// The two conversions are pure and the flow takes its dependencies as
// arguments, so both can be tested without a canvas.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoFrameExport = api;
})(typeof self !== "undefined" ? self : this, function () {
  // The card's plate: 16:9, small enough that a full frame is cheap to blit.
  const TARGET = { w: 320, h: 180 };

  function fitSize(sw, sh, maxW, maxH) {
    if (!(sw > 0) || !(sh > 0)) return { w: 0, h: 0 };
    const k = Math.min(maxW / sw, maxH / sh, 1);
    return { w: Math.max(1, Math.round(sw * k)), h: Math.max(1, Math.round(sh * k)) };
  }

  // Canvas hands back straight RGBA. mpv's overlay-add wants premultiplied
  // BGRA: the channel order is swapped and each colour is scaled by its own
  // alpha, or a translucent pixel draws as a bright halo.
  function toBgraPremultiplied(rgba) {
    const n = Math.floor(rgba.length / 4);
    const out = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      const r = rgba[j];
      const g = rgba[j + 1];
      const b = rgba[j + 2];
      const a = rgba[j + 3];
      out[j] = Math.round((b * a) / 255);
      out[j + 1] = Math.round((g * a) / 255);
      out[j + 2] = Math.round((r * a) / 255);
      out[j + 3] = a;
    }
    return out;
  }

  function bytesToBase64(bytes) {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToBytes(b64) {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  // The whole flow. `decode` and `draw` are passed in so this can run without
  // a canvas in a test; in the app they are the real ones.
  async function exportStill({ url, invoke, name, target, decode, draw }) {
    if (!url) return { ok: false, reason: "no artwork to export" };
    const b64 = await invoke("frame_image_bytes", { url });
    if (!b64) return { ok: false, reason: "the app returned no artwork bytes" };
    const bitmap = await decode(b64);
    const size = fitSize(bitmap.width, bitmap.height, (target || TARGET).w, (target || TARGET).h);
    if (!size.w || !size.h) return { ok: false, reason: "the artwork has no size" };
    const rgba = await draw(bitmap, size);
    const bgra = toBgraPremultiplied(rgba);
    const path = await invoke("frame_write", {
      name: name || "still",
      data: bytesToBase64(bgra),
      width: size.w,
      height: size.h,
    });
    if (!path) return { ok: false, reason: "the app did not return a frame path" };
    return { ok: true, path, width: size.w, height: size.h };
  }

  // The real decode and draw, used in the app only.
  async function realDecode(b64) {
    const bytes = base64ToBytes(b64);
    const type = bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : "image/png";
    // A Blob from these bytes is same-origin, so the canvas stays untainted
    // even though the artwork came from a host that sends no CORS header.
    return createImageBitmap(new Blob([bytes], { type }));
  }

  function realDraw(bitmap, size) {
    const canvas = document.createElement("canvas");
    canvas.width = size.w;
    canvas.height = size.h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, size.w, size.h);
    return ctx.getImageData(0, 0, size.w, size.h).data;
  }

  return {
    TARGET,
    fitSize,
    toBgraPremultiplied,
    bytesToBase64,
    base64ToBytes,
    exportStill,
    realDecode,
    realDraw,
  };
});
