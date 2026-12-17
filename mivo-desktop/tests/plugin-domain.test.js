// Plugin site recovery (v1.8.4x): the domain a repository plugin really
// talks to is a string literal inside its own .cs3 archive. These tests
// pin the recovery rules — which host wins, what is rejected, and when
// nothing is chosen — against archives built here, plus the wiring that
// keeps the plugin URL in the index and reads the engine's own table.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const O = require("../src/orchestrator.js");

function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xFF;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// Minimal zip writer (no zip64): enough for the reader under test.
function makeZip(files) {
  const locals = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const raw = Buffer.from(f.data);
    const deflated = !!f.deflate;
    const body = deflated ? zlib.deflateRawSync(raw) : raw;
    const method = deflated ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt32LE(crc32(raw), 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(raw.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

const dexWith = (...urls) => Buffer.from(
  "Lcom/example/MainAPI;\u0001" + urls.map((u) => u + "\u0000").join("") + "Ljava/lang/String;",
  "utf8");

test("stored archive: the plugin's own host wins over an embed host", async () => {
  const zip = makeZip([{ name: "classes.dex", data: dexWith("https://akwam.ss", "https://gofile.io/d/x") }]);
  const got = await O.pluginDomainFromArchive(zip, { internalName: "Akwam", name: "Akwam" });
  assert.ok(got, "a domain was recovered");
  assert.equal(got.domain, "akwam.ss");
  assert.equal(got.confidence, "name");
});

test("deflated archive: same answer through the inflate path", async () => {
  const zip = makeZip([{ name: "classes.dex", data: dexWith("https://cimacub.com/", "https://app.videas.com/x"), deflate: true }]);
  const got = await O.pluginDomainFromArchive(zip, { internalName: "CimaClub", name: "CimaClub" });
  assert.ok(got);
  assert.equal(got.domain, "cimacub.com");
});

test("a name match beats a more frequent unrelated host", async () => {
  const zip = makeZip([{ name: "classes.dex", data: dexWith(
    "https://shhahid4u.cam/a", "https://shhahid4u.cam/b", "https://gat.animerco.org/") }]);
  const got = await O.pluginDomainFromArchive(zip, { internalName: "Animerco", name: "Animerco" });
  assert.equal(got.domain, "gat.animerco.org");
  assert.equal(got.confidence, "name");
});

test("file hosts, CDNs and libraries are rejected outright", async () => {
  const zip = makeZip([{ name: "classes.dex", data: dexWith(
    "https://gofile.io/x", "https://mega.nz/y", "https://raw.githubusercontent.com/z",
    "https://cdn.jsdelivr.net/q", "https://t.me/chan", "https://drive.google.com/f") }]);
  assert.equal(await O.pluginDomainFromArchive(zip, { internalName: "Anime4up" }), null);
});

test("one mention among several competitors proves nothing", async () => {
  const zip = makeZip([{ name: "classes.dex", data: dexWith(
    "https://one-embed.example/x", "https://two-embed.example/y") }]);
  assert.equal(await O.pluginDomainFromArchive(zip, { internalName: "Random" }), null);
});

test("a single accepted host with nothing competing is the site by elimination", async () => {
  const zip = makeZip([{ name: "classes.dex", data: dexWith("https://5tv.rest/") }]);
  const got = await O.pluginDomainFromArchive(zip, { internalName: "5TV", name: "5TV" });
  assert.equal(got.domain, "5tv.rest");
});

test("no dex entry means no recovery, never a guess", async () => {
  const zip = makeZip([{ name: "res/raw/keep.xml", data: Buffer.from("<x/>") }]);
  assert.equal(await O.pluginDomainFromArchive(zip, { internalName: "Thing" }), null);
});

test("the short name is still matched (5TV, Cee)", () => {
  const pick = O.pickPluginDomain(
    [{ host: "cee.buzz", count: 1 }, { host: "somewhere-else.tv", count: 3 }],
    { internalName: "Cee", name: "Cee" });
  assert.equal(pick.domain, "cee.buzz");
});

test("the index keeps the plugin archive URL", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  assert.ok(/url: typeof pl\.url === "string"/.test(main), "trimPlugin keeps url");
  assert.ok(/async function learnPluginDomains/.test(main), "learner exists");
  assert.ok(/invoke\("fetch_plugin_bytes"/.test(main), "learner reads archives through the Rust command");
  assert.ok(/invoke\("provider_specs"\)/.test(main), "engine table is read, not mirrored");
  assert.ok(/mivo-plugin-domains/.test(main), "only the recovered host is stored");
});

test("Rust exposes both commands and registers them", () => {
  const rs = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");
  assert.ok(/async fn fetch_plugin_bytes/.test(rs));
  assert.ok(/fn provider_specs/.test(rs));
  assert.ok(/fetch_plugin_bytes, provider_specs/.test(rs), "registered in the handler list");
  assert.ok(/MAX_PLUGIN_BYTES/.test(rs), "the archive download is capped");
});
