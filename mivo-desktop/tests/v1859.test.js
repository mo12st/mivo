// Home card media + hover: one media slot, three round controls.
//
// His reports, in order: two eye controls side by side (one struck
// through, one open), a circular play in the middle of the poster plus a
// rectangular Play plus Add to Library, and a trailer frame stuck over
// the poster with Arabic promo text burned in. The last one was the old
// .trailer-preview element: a 16:9 band pinned across the middle of a
// 2:3 poster, so both were visible at once and neither was cropped.
//
// The rule now: the card has one media box. The poster fills it with
// cover-fit; the muted trailer is the alternative occupant of that same
// box, cover-cropped, and the poster is hidden while it plays. The
// poster stays until the embed has loaded. Hover shows exactly three
// small round controls (chevron, plus, play) over a bottom scrim, and
// the title/meta stay below the image, never over it.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const artwork = read("src/artwork.js");
const cardFn = main.slice(main.indexOf("function card(i, matchPct, o = {})"),
  main.indexOf("// Scene bookmark card"));

test("the card has one media slot and exactly three round controls", () => {
  assert.match(main, /<div class="poster"><div class="media">\$\{art\(i\)\}<\/div>/);
  assert.match(main, /<div class="po"><div class="cbtns">/);
  assert.equal((cardFn.match(/<button class="cbtn/g) || []).length, 3,
    "the hover must carry exactly three controls");
  assert.match(main, /class="cbtn play"/);
});

test("the superseded hover controls are gone from the Home card", () => {
  // Episode stills on the details/season pages keep their own .po
  // controls; this pins the Home card renderer only.
  assert.doesNotMatch(cardFn, /class="bgenres"/);
  assert.doesNotMatch(cardFn, /class="bmatch"/);
  assert.doesNotMatch(cardFn, /class="po"><div class="top">/);
  assert.doesNotMatch(cardFn, /class="mid"><button class="rb"/);
  assert.doesNotMatch(cardFn, /class="acts"><button class="btn p sm"/);
  assert.doesNotMatch(cardFn, /notIntBtn\(i\)/);
  assert.doesNotMatch(cardFn, /watchedBtn\(i\)/);
});

test("the poster is not darkened, only a scrim behind the controls", () => {
  const po = (css.match(/\.po\{[^}]*\}/g) || []).join(" ");
  assert.ok(po, "no .po rule");
  assert.doesNotMatch(po, /background:/, "the whole poster is still darkened on hover");
  assert.match(css, /\.po::before\{content:"";position:absolute;inset-inline:0;bottom:0;height:34%/);
  assert.match(css, /\.cbtns\{position:absolute;inset-inline:0;bottom:12px;display:flex;justify-content:center/);
  assert.match(css, /\.cbtn\{pointer-events:auto;width:24px;height:24px;border-radius:50%/);
  assert.match(css, /\.cbtn\.play\{background:#fff;color:#101012\}/);
});

test("the trailer is an alternative in the slot, never a sibling layer", () => {
  assert.doesNotMatch(css, /\.trailer-preview/);
  assert.match(css, /\.poster \.media\{position:absolute;inset:0/);
  assert.match(css, /\.poster\.trailer-live \.media\{opacity:0\}/);
  assert.match(css, /\.media-video\{position:absolute;inset:0/);
  assert.match(css, /\.media-video iframe\{position:absolute;top:50%;left:50%;width:266\.7%;height:100%/);
  // 16:9 cover-cropped into a 2:3 box: the frame is wider than the card.
  const [, w] = css.match(/\.media-video iframe\{[^}]*width:([\d.]+)%/) || [];
  assert.ok(Number(w) > 100, "the embed is not cropped to the card box");
});

test("the poster stays until the player says it is playing, then swaps", () => {
  // v1.8.59 (card hover preview): the frame's load event is not
  // evidence. YouTube's "This video is unavailable" page loads like a
  // player and would have been revealed as if it were the trailer, so
  // the swap waits for the player's own onReady/onStateChange and an
  // onError puts the poster back.
  assert.match(main, /function trailerAvailable\(videoId, done\) \{/);
  assert.match(main, /probe\.naturalWidth > 120/);
  assert.match(main, /frame\.addEventListener\("load", \(\) => \{/);
  assert.match(main, /kind === "onError"/);
  assert.match(main, /trailerSlotEl\.classList\.add\(\"live\"\)/);
  assert.match(main, /trailerGiveUpTimer = setTimeout\(\(\) => \{/);
  assert.match(main, /, 6000\);/);
  assert.match(main, /trailerPreviewCard\.querySelector\("\.poster"\)\?\.classList\.remove\("trailer-live"\)/);
});

test("a provider image can never become a card poster", () => {
  // The whole chain reads catalogue fields and metahub only: no
  // provider thumbnail, no scraped promo frame, no episode still.
  const chain = artwork.slice(artwork.indexOf("const artCandidates"));
  for (const bad of ["thumbnail_url", "thumb", "promo", "provider"])
    assert.ok(!chain.includes(bad), `artwork chain reads ${bad}`);
  const fields = artwork.match(/const fields = backdrop[\s\S]*?;\n/)[0];
  for (const f of ["poster_url", "poster_alt_url", "backdrop_url", "logo_url"])
    assert.ok(fields.includes(f), `missing catalogue field ${f}`);
});

test("the card template balances its divs", () => {
  // The v1.8.59 rewrite removed the old .po .top/.mid/.bot wrappers but
  // kept one of their closing tags, so every card emitted one extra
  // </div>. The browser then closed .car after the first card and the
  // rest of the rail fell out of the flex row and stacked vertically -
  // his 2:25am Home screenshot. Count, do not eyeball.
  const i = main.indexOf("function card(i, matchPct, o = {}) {");
  const j = main.indexOf("// Scene bookmark card", i);
  assert.ok(i > 0 && j > i, "card() moved");
  const fn = main.slice(i, j);
  const start = fn.indexOf("return `") + "return `".length;
  let k = start, depth = 0, out = "";
  while (k < fn.length) {
    const ch = fn[k];
    if (ch === "\\") { k += 2; continue; }
    if (ch === "$" && fn[k + 1] === "{") {
      let d = 0; k += 2;
      while (k < fn.length) {
        if (fn[k] === "{") d += 1;
        else if (fn[k] === "}") { if (d === 0) { k += 1; break; } d -= 1; }
        k += 1;
      }
      out += "X"; continue;
    }
    if (ch === "`") break;
    out += ch; k += 1;
  }
  const opens = (out.match(/<div\b/g) || []).length;
  const closes = (out.match(/<\/div>/g) || []).length;
  assert.equal(opens, closes,
    `card() emits ${opens} <div> and ${closes} </div>`);
  // the caption must be inside the card, not a sibling of it
  assert.ok(out.lastIndexOf("</div>") > out.indexOf('class="cap"'),
    "the .cap block sits outside the card");
});
