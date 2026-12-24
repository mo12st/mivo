// Rules stay rules.
//
// A selector list that loses its declaration block does not disappear: CSS
// keeps reading until it finds a `{`, so the leftover selectors adopt the next
// rule's body. That is how every Arabic heading silently became
// position:absolute;inset:0;opacity:0 - invisible, and the size of the page -
// when a comma-terminated list was left dangling above the ambient-tint block.
// A comment is whitespace in a selector, so nothing warns; only a check does.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const raw = fs.readFileSync(path.join(__dirname, "..", "src/styles.css"), "utf8")
  .replace(/\r\n/g, "\n");

// Split into rules without stripping comments, so a comment inside a selector
// list is still visible to the check. Braces inside comments and strings are
// not structural.
const rules = [];
{
  let sel = "", body = "", depth = 0, i = 0;
  while (i < raw.length) {
    const c = raw[i];
    if (c === "/" && raw[i + 1] === "*") {
      const end = raw.indexOf("*/", i + 2);
      const chunk = raw.slice(i, end === -1 ? raw.length : end + 2);
      if (depth === 0) sel += chunk; else body += chunk;
      i = end === -1 ? raw.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      let j = i + 1;
      while (j < raw.length && raw[j] !== quote) j += raw[j] === "\\" ? 2 : 1;
      const chunk = raw.slice(i, j + 1);
      if (depth === 0) sel += chunk; else body += chunk;
      i = j + 1;
      continue;
    }
    if (c === "{") { depth++; if (depth === 1) { i++; continue; } }
    if (c === "}") {
      depth--;
      if (depth === 0) { rules.push({ selector: sel.trim(), body: body.trim() }); sel = ""; body = ""; i++; continue; }
    }
    if (depth === 0) sel += c; else body += c;
    i++;
  }
  assert.strictEqual(depth, 0, "styles.css ends with an unclosed block");
}

const strip = (sel) => sel.replace(/^(\s*\/\*[\s\S]*?\*\/\s*)+/, "").trim();

test("no selector list runs into the next rule through a comment", () => {
  const broken = rules.filter((r) => /,\s*(?:\/\*[\s\S]*?\*\/\s*)+[^,]/.test(r.selector) ||
    /,\s*$/.test(r.selector));
  assert.deepStrictEqual(broken.map((r) => r.selector.slice(0, 80)), [],
    "a comma-terminated selector list is swallowing the next rule's body");
});

test("no rule mixes an id with a bare heading selector", () => {
  const mixed = rules.filter((r) => /#[\w-]/.test(r.selector) && /(^|,)\s*\[dir=rtl\]\s+h[1-6]\b/.test(r.selector));
  assert.deepStrictEqual(mixed.map((r) => r.selector.slice(0, 80)), []);
});

test("the Arabic heading rule is a rule, and only neutralises tracking", () => {
  const heading = rules.filter((r) => /(^|,)\s*\[dir=rtl\]\s+h1\b/.test(strip(r.selector)));
  assert.ok(heading.length >= 1, "the [dir=rtl] h1 rule is gone");
  for (const r of heading) {
    assert.match(r.body, /letter-spacing:\s*0/, `${r.selector.slice(0, 60)} lost its letter-spacing:0`);
    assert.doesNotMatch(r.body, /position\s*:|opacity\s*:|inset\s*:/,
      `${r.selector.slice(0, 60)} carries positioning declarations it never had`);
  }
});

test("the ambient tint keeps its own body", () => {
  const amb = rules.find((r) => strip(r.selector) === "#amb-a,#amb-b");
  assert.ok(amb, "#amb-a rule is gone");
  assert.strictEqual(strip(amb.selector), "#amb-a,#amb-b");
  assert.match(amb.body, /position:\s*absolute/);
  assert.match(amb.body, /inset:\s*0/);
});

