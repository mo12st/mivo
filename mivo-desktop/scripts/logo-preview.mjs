// Render the title slot with real assets so the fallback is seen, not
// described. Writes /tmp/logo-preview.html and, when Chrome is present,
// a PNG next to it.
//
//   node scripts/logo-preview.mjs [--out /tmp/logo-preview]
//
// This is a preview, not a view: nothing here is wired into the app.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const L = require(path.join(root, "src/logo-art.js"));

const argOut = process.argv.indexOf("--out");
const outBase = argOut > -1 ? process.argv[argOut + 1] : "/tmp/logo-preview";

const index = JSON.parse(readFileSync(path.join(root, "assets/logos/index.json"), "utf8"));
const works = JSON.parse(readFileSync(path.join(root, "assets/logos/works.json"), "utf8")).works;
const byId = new Map(works.map((w) => [w.id, w]));

// One case per shape the slot has to survive.
const cases = [
  ["tt39551330", "the mark he sent"],
  ["tt0245429", "very wide (9.45)"],
  ["tt0050083", "dark and near square"],
  ["tt0877057", "dark (luminance 17)"],
  ["tt18224594", "dark orange: luminance 88, contrast 1.55"],
  ["tt46984178", "no wordmark at all"],
  ["tt0000000", "no wordmark, long title (hypothetical work)",
    "The Lord of the Rings: The Return of the King"],
  ["tt2560140", "the mark, normal case"],
];

const rows = cases.map(([id, note, titleOverride]) => {
  const work = byId.get(id) || { id, title: id };
  const title = titleOverride || work.title;
  const item = { id, title, imdb_id: id };
  const asset = L.wordmarkAsset(index, item);
  // The module emits the app's relative path; this page lives outside
  // the app, so point the same files at their absolute location.
  const inner = L.wordmarkMarkup(item, asset)
    .replace(/src="assets\/logos\//g, `src="file://${root}/assets/logos/`);
  const state = asset
    ? `${asset.w}x${asset.h} · lum ${asset.luminance} · contrast ${asset.contrast}:1`
      + `${L.wordmarkLift(asset) ? " · lifted" : ""}`
    : `no asset (${index.rejected?.[id] || "not ingested"}) · typeset`;
  return `<figure>
    <div class="wmark-box">${inner}</div>
    <figcaption><b>${title}</b><span>${id} · ${note} · ${state}</span></figcaption>
  </figure>`;
}).join("\n");

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Title slot preview</title>
<link rel="stylesheet" href="file://${path.join(root, "src/styles.css")}">
<link rel="stylesheet" href="file://${path.join(root, "src/logo-art.css")}">
<style>
  body { background: var(--bg); color: var(--text); font-family: var(--font-body);
         margin: 0; padding: 40px 48px; }
  h1 { font-family: var(--font-head); font-size: 22px; margin: 0 0 4px; }
  p.note { color: var(--muted); margin: 0 0 28px; font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 26px 44px; }
  figure { margin: 0; border-top: 1px solid var(--line); padding-top: 14px; }
  figcaption { margin-top: 10px; font-size: 12px; color: var(--muted); display: flex;
               flex-direction: column; gap: 2px; }
  figcaption b { color: var(--text); font-size: 13px; }
</style></head>
<body>
  <h1>The title slot</h1>
  <p class="note">Real ingested assets on the app's own ground (#101012). The last two have no
  wordmark and show the typeset fallback in the same box.</p>
  <div class="grid">
${rows}
  </div>
</body></html>`;

mkdirSync(path.dirname(outBase), { recursive: true });
const htmlPath = `${outBase}.html`;
writeFileSync(htmlPath, html);
console.log("wrote", htmlPath);

const png = `${outBase}.png`;
try {
  execFileSync("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu",
    "--hide-scrollbars", "--force-device-scale-factor=2",
    "--window-size=1180,1120", `--screenshot=${png}`, `file://${htmlPath}`],
    { stdio: "pipe" });
  console.log("wrote", png);
} catch (e) {
  console.log("chrome not available:", String(e.message).split("\n")[0]);
}
