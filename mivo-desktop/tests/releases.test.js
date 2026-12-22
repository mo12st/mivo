"use strict";
// Downloads: 4K releases.
//
// The fixtures are real pages captured from the source on 2026-12-22, so
// these tests fail if the listing shape changes rather than when someone
// edits a string. Every number asserted here is one a person sees on the
// Downloads page: the quality, the size, the file name.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../src/releases.js");

const FIX = path.join(__dirname, "fixtures", "releases");
const read = (f) => fs.readFileSync(path.join(FIX, f), "utf8").replace(/\r\n/g, "\n");
const PAGE = "https://4khdhub.lol/your-name-movie-933/";

test("search page yields the works it lists, with the site's own format chips", () => {
  const rows = R.parseSearch(read("search-your-name.html"), "https://4khdhub.lol");
  assert.equal(rows.length, 3);
  assert.equal(rows[0].title, "Your Name.");
  assert.equal(rows[0].year, 2016);
  assert.equal(rows[0].has4k, true, "the 4K badge on the card is what says 4K");
  assert.equal(rows[0].url, "https://4khdhub.lol/your-name-movie-933/");
  assert.ok(rows[0].poster && rows[0].poster.startsWith("https://"));
  assert.equal(rows[2].has4k, false);
});

test("a title page lists every release with its declared quality and size", () => {
  const page = R.parsePage(read("release-your-name.html"), PAGE);
  assert.equal(page.items.length, 10);
  const best = [...page.items].sort(R.byQualityDesc)[0];
  assert.equal(best.quality, "2160p");
  assert.equal(best.sizeText, "47.72 GB");
  assert.equal(best.sizeBytes, Math.round(47.72 * Math.pow(1024, 3)));
  assert.equal(best.kind, "video");
  assert.match(best.filename, /\.mkv$/);
  assert.match(best.languages, /Japanese/);
  // Every row is a real file with a real button, and no row invents a
  // quality the listing did not declare.
  for (const it of page.items) {
    assert.ok(it.filename, "a release without a file name is not a release");
    assert.ok(it.candidates.length >= 1, `${it.label} has no download button`);
    assert.ok(it.quality, `${it.label} has no declared quality`);
    assert.ok(it.sizeBytes > 0, `${it.label} has no declared size`);
  }
});

test("every button on these pages is a page, not a file", () => {
  const page = R.parsePage(read("release-your-name.html"), PAGE);
  const kinds = new Set(page.items.flatMap((it) => it.candidates.map((c) => c.kind)));
  assert.deepEqual([...kinds], ["page"],
    "these buttons open a page that hands the file out; the UI must say so");
});

test("a series page keeps season packs and single episodes apart", () => {
  const page = R.parsePage(read("series-solo-leveling.html"),
    "https://4khdhub.lol/solo-leveling-series-272/");
  const packs = page.items.filter((it) => it.kind === "archive");
  const episodes = page.items.filter((it) => it.kind === "video" && it.episode);
  assert.equal(packs.length, 4);
  assert.ok(packs.every((p) => p.sizeBytes > 0 && /\.zip$/.test(p.filename)));
  assert.ok(episodes.length >= 40, `expected the episode list, saw ${episodes.length}`);
  const one = episodes.find((e) => e.episode === "Episode-13");
  assert.ok(one, "episode 13 is in the listing");
  assert.equal(one.quality, "1080p");
  assert.equal(one.sizeText, "1.39 GB");
  assert.match(one.filename, /S02E13/);
});

test("sizes parse the way the section prints them", () => {
  assert.equal(R.parseSize("15.66 GB"), Math.round(15.66 * Math.pow(1024, 3)));
  assert.equal(R.parseSize("833.75 MB"), Math.round(833.75 * Math.pow(1024, 2)));
  assert.equal(R.parseSize("1.2 TB"), Math.round(1.2 * Math.pow(1024, 4)));
  assert.equal(R.parseSize("no size here"), null);
  assert.equal(R.parseSize(""), null);
});

test("the disk check refuses, and says the numbers", () => {
  const file = Math.round(15.66 * Math.pow(1024, 3));
  const small = Math.round(9 * Math.pow(1024, 3));
  const refused = R.spaceVerdict(file, small);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "not-enough-space");
  assert.ok(refused.need > file, "the margin is on top of the file");
  assert.ok(refused.short > 0);
  const fine = R.spaceVerdict(Math.round(4 * Math.pow(1024, 3)), small);
  assert.equal(fine.ok, true);
  // No declared size, or no readable free space: refuse rather than guess.
  assert.equal(R.spaceVerdict(0, small).reason, "unknown-size");
  assert.equal(R.spaceVerdict(file, null).reason, "unknown-free");
});

test("a finished file is checked against the size the listing declared", () => {
  const declared = Math.round(15.66 * Math.pow(1024, 3));
  assert.equal(R.completedVerdict(declared, declared).ok, true);
  assert.equal(R.completedVerdict(declared, declared - 40 * 1024 * 1024).ok, true);
  const short = R.completedVerdict(declared, Math.round(9 * Math.pow(1024, 3)));
  assert.equal(short.ok, false);
  assert.ok(short.short > 0);
  assert.equal(R.completedVerdict(0, declared).checked, false);
});

test("the same file re-queued keeps one identity", () => {
  const a = R.fileKey("Your.Name.2016.2160p.AMZN.WEB-DL.mkv");
  const b = R.fileKey("Your.Name.2016.2160p.AMZN.WEB-DL.mkv");
  const c = R.fileKey("Your.Name.2016.1080p.AMZN.WEB-DL.mkv");
  assert.equal(a, b, "a retry must resume, not start a second copy");
  assert.notEqual(a, c);
});

test("search URLs cover the mirrors and encode the query", () => {
  const urls = R.searchUrls("solo leveling");
  assert.equal(urls.length, 2);
  assert.ok(urls[0].endsWith("/?s=solo%20leveling"));
  assert.deepEqual(R.searchUrls("   "), []);
});

test("a button that points at a file is recognised as one", () => {
  assert.equal(R.candidateKind("https://host.example/film.2160p.mkv"), "direct");
  assert.equal(R.candidateKind("https://host.example/season.zip?x=1"), "direct-archive");
  assert.equal(R.candidateKind("https://greenmotors.club/?id=abc"), "page");
});

test("the section is wired: module loaded before main, queue through the engine", () => {
  const index = fs.readFileSync(path.join(__dirname, "../src/index.html"), "utf8").replace(/\r\n/g, "\n");
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8").replace(/\r\n/g, "\n");
  assert.ok(index.indexOf('src="releases.js"') < index.indexOf('src="main.js"'),
    "releases.js must load before main.js, like every module it feeds");
  assert.match(main, /MivoReleases/);
  assert.match(main, /invoke\("download_start", \{ request: \{[\s\S]{0,400}itemId: `dlr-\$\{item\.key\}`/,
    "a queued release goes through the existing download engine");
  assert.match(main, /spaceVerdict\(item\.sizeBytes, dlDirInfo\?\.free_bytes\)/,
    "the disk check runs against the real free space before queueing");
  assert.match(main, /dlrVerifyCompleted\(rec\)/,
    "a completed download is checked against the declared size");
});

test("no source name on the surface", () => {
  const i18n = fs.readFileSync(path.join(__dirname, "../src/i18n.js"), "utf8");
  const strings = i18n.split("\n").filter((l) => l.includes("dlr")).join("\n");
  assert.ok(!/4khdhub|hubcloud|hubdrive|greenmotors/i.test(strings),
    "the Downloads page names what it offers, never where it came from");
});

test("the listing's own watermark is not shown as the file name", () => {
  const page = R.parsePage(read("release-your-name.html"), PAGE);
  const marked = page.items.filter((it) => /4kHdHub/i.test(it.filename));
  assert.ok(marked.length > 0, "some rows carry the site tag in the file name");
  for (const it of page.items) {
    assert.ok(!/4khdhub/i.test(it.display), `display name leaks the site: ${it.display}`);
    assert.match(it.display, /\.mkv$/);
  }
});
