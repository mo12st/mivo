# MIVO Arabic pass: implementation spec

For the UI engine. Rules, not renders. Every value below is either a shipped token in `mivo-desktop/src/styles.css` or a measurement taken from the delivered v16 screens; where a number is arithmetic from shipped values I say so.

## Status

- The details page shipped in 1.8.186 and its Arabic version is done, including the hero band fix (commit 4e4b358).
- This spec applies the same treatment to everything that has not had it: Home, Discover, Library, Search, the player chrome, the studio/person works page, the character panel, and the shared components those screens are made of (rails, cards, captions, chips, tabs, meta lines, empty states, modals).
- The doctrine is already in the stylesheet at the Arabic block near line 2845: Cairo, no tracking, a little more line, never uppercase, Latin titles keep their own direction via `dir="auto"`. This spec turns the doctrine into one mechanic plus the list of places that miss it.

## 1. The mechanic: a mirror is never a second rule

**A1. A rule that only mirrors is written once**, using logical properties or a direction variable. Never a duplicate `[dir=rtl]` rule.

Add these once, next to the tokens:

```css
:root{
  --inl: to right;          /* inline axis, as a gradient direction */
  --xflip: 1;               /* multiplies any inline translate */
  --art-origin: 70%;        /* focal side of hero art */
  --logo-pos: left center;  /* work logo art */
  --chev-pos: right 12px center;
  --edge: 2px;              /* inline-start rules, insets, underlines */
}
[dir=rtl]{
  --inl: to left;
  --xflip: -1;
  --art-origin: 30%;
  --logo-pos: right center;
  --chev-pos: left 12px center;
  --edge: -2px;
}
```

Then the mirror becomes a substitution, not a rule:

| Instead of | Write |
| --- | --- |
| `linear-gradient(90deg, ...)` plus a `270deg` twin | `linear-gradient(var(--inl), ...)` |
| `transform: translateX(6%)` plus a `-6%` twin | `transform: translateX(calc(6% * var(--xflip)))` |
| `box-shadow: inset 2px 0 0 var(--red)` plus `-2px` twin | `box-shadow: inset var(--edge) 0 0 var(--red)` |
| `transform-origin: 70% 50%` plus `30%` twin | `transform-origin: var(--art-origin) 50%` |
| `object-position: left center` plus `right center` twin | `object-position: var(--logo-pos)` |
| `background-position: right 12px center` plus a twin | `background-position: var(--chev-pos)` |

**Verified in the engine.** Each substitution above was run through Chromium, the WebView2 lineage: `linear-gradient(var(--inl), ...)` computes to `to right`/`to left`, `translateX(calc(6% * var(--xflip)))` to `+45.84px`/`-45.84px`, `inset var(--edge) 0 0` to `2px`/`-2px`, `transform-origin` to 70%/30%, `object-position` to `left center`/`right center`. The mechanic is not theoretical.

**Why this is the rule and not a preference.** Two equal-specificity rules are decided by source order, and a top-level `[dir=rtl]` rule outranks every media query that restates the base selector. That is exactly how the Arabic details page broke for a night: `[dir=rtl] .spot-hero .shade` (0,3,0) beat the `max-width:900px` floor rule (0,2,0), so on a narrow window Arabic kept a 270deg side scrim where the layout wants a floor, and the stacked title and overview sat on bright art at 1.17:1. The fix scoped the mirror to `min-width:901px`. With `--inl` there is no mirror rule to scope, so the failure cannot recur.

**A2. Same bug class, live in the tree now.** `[dir=rtl] .dbanner-trailer{padding:0 8px 0 20px}` at line 210 (0,2,0) beats the `max-width:720px` `.dbanner-trailer{padding-inline-end:16px}` at line 209 (0,1,0). At 633px the Arabic trailer pill keeps its 20px end padding where the narrow layout wants 16px. Fix: `padding-inline: 8px 20px` in the one base rule, delete the mirror.

**A3. Dead duplicates are deleted, not left standing.** `[dir=rtl] .dback::after` is declared five times at top level: lines 207, 1203, 1282, 1320, 1650. Equal specificity means line 1650 wins and the other four have never applied. Collapse to one rule written with `var(--inl)`.

**A4. Lint.** 51 top-level `[dir=rtl]` rules exist; 4 of them restate a selector that also appears inside a media query: line 210 and line 1108 (`.dbanner-trailer`, two different variants), and line 2432 (`.dinfo h1`, `.ph h1`). Line 210 is the harmful one above; 1108 mirrors a variant that already sets `padding:0`, so it is redundant; 2432 sets only `letter-spacing`, which the media rules do not touch. A rule may restate a media-query selector only from inside the same media query. Ship that as a test (section 6).

## 2. Type

**B1. Family and line.** Keep `[dir=rtl] body{font-family:Cairo,...;line-height:calc(var(--lh-body) + .1)}` (1.6). Card titles take the same lift: `--lh-card` 1.35 becomes 1.45 in Arabic, which is what diacritics and descenders need at `--fs-card` 14.5px.

**B2. No tracking, never uppercase, on any Arabic-bearing text.** The two neutralisation lists (lines 2430-2432 and 2848-2850) cover 11 selectors. These carry `letter-spacing` or `text-transform:uppercase` and are not covered, so Arabic currently gets tracked and uppercased labels:

`.art-ph small` `.sugg h6` `.pmenu h6` `.fl` `.kv small` `.pbadge` `.credit small` `.trv .lbl2` `.aspanel label` `.aspanel details summary` `.nextup .nu-tx small` `.watch-credits small` `.cm-role` `.char-facts small` `.works-head small` `.theme-kind` `.hub-next h3` `.hub-lbl` `.spot-thumb-t` `.spot-thumb-t::before` `.sec>h3::before` `.snav button::before` `.tag` `.kind-tag` `.dinfo .tagrow` `.spot-hero .tag` `.sc-month`

Extend the list now. The list is the wrong mechanism long term, so pair it with the guard test in section 6: a new rule that sets `letter-spacing` or `text-transform` must either be neutralised for `[dir=rtl]` or be marked `.latin`.

**B3. Latin-only labels stay LTR and keep their tracking.** `.imdb-badge`, `.mal-badge`, `.brand`, `img.wordmark`, `.rank-num`, `.sc-hours b`, and any title rendered with `dir="auto"`. Give them `direction:ltr; unicode-bidi:isolate` in both directions so a Latin badge inside an Arabic meta line never reorders.

**B4. Digits.** The Arabic locale is `ar-EG-u-nu-latn` (main.js:614), so digits stay Latin. Every numeric run gets `font-variant-numeric:tabular-nums` and `unicode-bidi:isolate`. `.meta` and `.cap span` have the isolate; add `.er .rt3`, `.epc .rt`, `.cr`, `.cast .va`, episode counters.

**B5. Two-line title reservation measured in the Arabic face.** `.mc .cap b{min-height:2.7em}` is two lines at `--lh-card` 1.35. In Arabic at 1.45 it must be `min-height:2.9em` (2 x 1.45), or long Arabic titles push the caption row and the poster baseline moves, which is the one thing the owner rejected twice. Same rule for the horizontal episode card title: reserve 2 x 1.45.

## 3. Components, screen by screen

Nothing below needs a mirror rule. Where a side is unavoidable it is named in section 4.

**Poster card** (`.mc`): 176px wide (144 compact), poster 2:3, caption below, title 2 lines reserved, meta 1 line. In Arabic the caption reads `text-align:start`, the two-line clamp stays, the meta keeps Latin digits.

**Wide card, only where width carries information**: trailers (`.tc`, 16:9), episode rows (`.er`, 16:9 thumb), continue watching (progress bar). Never a poster. This is a shape rule and does not change with direction.

**Work logo art as the title**: `.dlogo` on the details page, and only there, because only the hero has art wide enough to carry a mark. `object-position: var(--logo-pos)`, `max-width:min(420px,80%)`, `max-height:110px`.

**IMDb in the metadata line**: `.meta` order is `IMDb` value, then `MAL` value, inside one isolate so the pair never splits across the bidi boundary. Same Latin badge styling in both directions.

**Hero action row, no sticky bar**: the actions stay in the header where they are. There is no duplicate bar that follows the scroll, because nothing may permanently eat picture, and that rule outranks the convenience of a pinned Play. In Arabic the row simply mirrors: the primary sits at the inline start of the row, the secondary controls follow in reading order.

**Horizontal episode cards**: thumb 16:9 at 148px (190px on the details list), title reserved two lines, meta one line, description clamped two lines. Flex row order reverses by itself in RTL. The play triangle does not mirror (section 4).

**Genre rails** (`.fr`, `.fl`): the label column is 64px in Latin, which is too narrow for `تصنيف`. Make it `width:max-content; max-width:96px` with `margin-inline-end:10px`, no uppercase, and let the chip row take the rest. Chips keep their pill shape and their 8px gap.

**Production companies as brand tiles**: new component, same grid as posters. 4:3 plate (logo art contained, never cropped), name one line below, whole tile opens the existing studio works page (`studio-works` in main.js:19206). Tile order follows the writing direction automatically.

**Character panel**: mirrors as a whole. Portrait stays at the card's inline start, the pager arrows swap, the eyebrow's title suffix is dropped at 633 as it already is.

**Empty and error states**: `.es` centres in both directions; the icon sits above the text, never beside it, so there is no side to mirror.

## 4. The sides that must stay physical, and why

| Element | Stays physical | Why |
| --- | --- | --- |
| Player scrubber, timecode, seek | `direction:ltr` always | A timeline is a number line, not a sentence. The control row order mirrors; the bar does not. |
| Play triangle, `.tplay`, `.epplay`, `.er .th .pl2` | never mirrored | It points at the timeline, not at the text. A mirrored play glyph reads as a bug. |
| Chevrons: `.go`, `.car-arrow`, `.snav`, `.cst .go` | mirrored with `--xflip` | A chevron points at the next item in reading order, so it follows the direction. |
| Logo art `object-position` | mirrored, `--logo-pos` | The mark must sit over the text column, never over the art's focal point. |
| Hero and ambient glow origin | mirrored, `--art-origin` | The light belongs on the art side; if it mirrors the other way it washes the text column. |
| Poster progress fill | fills from the inline start | Progress reads in the reading direction. |
| `.dback::after` vertical floor | never mirrored | A floor is vertical. Only its horizontal stop mirrors, through `--inl`. |

## 5. Contrast floor, with the measurements

**The floor.** Body text under 24px (or under 18.66px bold) reaches **4.5:1** against the brightest pixel of the ground under its box. Large text reaches **3:1**. Non-text that carries meaning (focus ring, state hairlines, icons) reaches **3:1**. Over artwork the ground must be guaranteed by the scrim, never by the art, so it is measured against pure white, the worst case any art can produce.

**Table A, the app's flat surfaces** (arithmetic from the shipped tokens, no art involved):

| ink | on `--bg` | on `--bg2` | on `--card` | on `--elev` |
| --- | --- | --- | --- | --- |
| `--text` #F2EEEE | 16.51 | 15.83 | 14.10 | 12.74 |
| `--soft` #CFCBCC | 11.83 | 11.34 | 10.10 | 9.13 |
| `--muted` #A3A3AB | 7.59 | 7.28 | 6.48 | 5.86 |
| `--red` #F04452 | 5.12 | 4.91 | **4.37** | **3.95** |

Consequence: red text below 18.66px bold fails on `--card` and `--elev`. The standing rule is no small red text over artwork; this extends it to red on the card and elevated surfaces. Red stays a fill, a hairline and a focus ring.

**Table B, the scrim a text needs over pure white art** (`--bg` #101012 composited over #FFFFFF, ink is ivory at the weight shown):

| ink weight | scrim alpha needed for 4.5:1 | for 3:1 |
| --- | --- | --- |
| 100% | 62% | 50% |
| 82% | 68% | 56% |
| 70% | 74% | 61% |
| 60% | 81% | 66% |

**Why this table matters.** At `max-width:900px` the hero stacks and `.spot-hero .shade` becomes a vertical floor (94% `--bg` at the bottom, 25% at the 62% stop). The unscoped `[dir=rtl]` mirror replaced that whole gradient with a 270deg side scrim, so the stacked title and overview sat on raw art with no floor under them. 25% of `--bg` over white art is 1.10:1, over a #EBE6DC art pixel 1.34:1, which brackets the reported 1.17:1. The failure was invisible as a design judgement and obvious as arithmetic, which is the argument for a floor with a number attached.

**Table C, measured on the delivered v16 screens.** Ground is the median pixel of the text's own box, so it is the surface the text actually sits on. Ink is the shipped colour composited over that ground.

| element | ink | ground | ratio | size |
| --- | --- | --- | --- | --- |
| hero eyebrow `.eb` | 80% ivory | #80704B | **3.31:1** | 12px |
| hero meta | 90% | #3A4737 | 7.29:1 | 14px |
| about lead | 99% | #505438 | 6.73:1 | 21.5px |
| about body | 82% | #4C5235 | 5.44:1 | 15.5px |
| cast name | 97% | #3B4728 | 8.24:1 | 13.5px |
| cast actor | 60% | #3A4627 | **4.32:1** | 13.5px |
| episode title | 100% | #1F3418 | 11.70:1 | 14px |
| episode meta | 68% | #1C3115 | 6.47:1 | 11.5px |
| poster caption | 70% | #152311 | 7.59:1 | 12px |

Two failures, both small text on a ground the design assumed was darker than it is:

1. **Hero eyebrow, 3.31:1.** Ink alone cannot fix it: 100% ivory over the same art is 4.21:1, still short at 12px. It needs a ground. A 62% `--bg` floor under the eyebrow gives 7.47:1 at 80% ink and 10.70:1 at 100%. So: small text over hero art sits on a floor of at least 62%, or it is not set over art at all.
2. **Cast actor, 4.32:1.** Either the ink goes to 75% (5.78:1) or the panel under it carries a floor, which fixes it at the shipped 60% weight (5.84:1 over a 55% floor).

**The panel rule that comes out of this.** Any panel that overlaps artwork carries an opaque floor of `rgba(6,10,12,.55)` as part of its own background, not as a removable second layer. Over the measured bright ground #4C5235 that floor gives 9.06:1 at 82% ink and 7.06:1 at 70%. Blur alone does not count as a floor: a blurred bright art patch is still bright.

## 6. Verification

Two tests, in the shape of the existing `tests/rtl-hero-scrim.test.js`:

1. `tests/rtl-mirror.test.js`. Fails when a top-level `[dir=rtl]` rule's base selector also appears inside a media query. Fails when a new rule sets `letter-spacing` or `text-transform` and is neither neutralised for `[dir=rtl]` nor marked `.latin`.
2. `tests/contrast.test.js`. Parses the tokens, recomputes Table A and Table B, fails on any pair under its floor, and fails when an over-art surface has no floor at or above the alpha in Table B for its ink weight.

Manual check on the Arabic plate set at 633 and 1440: details, home, library. Each screen is checked with the writing direction flipped at runtime, not re-authored.

## 7. Decisions

- **Company tiles** open the existing studio works page (`studio-works`). No new route, no second header. Section 3 already assumes this.
- **No sticky Play bar** on the details page. The hero action row stays in the header and nothing else occupies picture. Section 3 has been corrected to match.
- **Panel entrance** is scale-from-card with a `center bottom` fallback, which is what makes it safe on a small screen. Specified as R9 in the motion spec.

One item genuinely open:

- **`ar` or `eg` for the copy.** Both are in the i18n. Implement against `ar` meanwhile, because that is what the shipped strings already use and a mismatch between the copy and the two-line reservations above is worse than either choice. The owner picks when he is engaged; the reservations are measured against Cairo either way, so the layout work does not wait on it.

## As built (2026-12-24, branch `arabic-pass`)

Landed with this document:

- **A2 fixed.** `.dbanner-trailer` carries `padding-block:0; padding-inline:8px 20px`, and both `[dir=rtl]` mirrors are deleted. The narrow-layout rule at `max-width:720px` now wins in both directions because there is no equal-selector RTL rule to outrank it.
- **A3 was already fixed** by `0924508d0` (the details-page landing): `.dback::after` is declared once, with no `[dir=rtl]` variants. The five duplicates this spec lists are not in the shipped tree.
- **B2 landed as one list.** The three scattered neutralisation fragments are replaced by a single `[dir=rtl]` list covering the 27 selectors this document names, plus the Latin-only labels (`.imdb-badge`, `.mal-badge`, `.brand`, `img.wordmark`, `.rank-num`, `.sc-hours b`) pinned `direction:ltr; unicode-bidi:isolate`.
- **`--inl` exists** (`:root{--inl:to right}` / `[dir=rtl]{--inl:to left}`) and the details text floor uses it, so the mirror is a substitution.

**One measurement in this document does not reproduce.** Table B says 100% ink over pure white art needs a 62% scrim for 4.5:1. By the document's own method, `--bg` #101012 at 62% over #FFFFFF composites to luminance 0.419, and ivory #F2EEEE is 0.937, which is **2.10:1**, not 7.47:1. Solving for 4.5:1 gives an alpha of about **89%**, and for `--muted` ink about 96%.

So the shipped floor is 96% across the text column, fading only in the 110px the box was grown by, and the over-art facts and genre lines move from `--muted` to `--soft`. Measured at 1280 with the text hidden: ground 0.108–0.135 in both directions, which is 5.33:1 at the worst pixel for ivory and 4.6:1 for `--soft`.

Still to do from this spec, not in this branch: B1 (Arabic `--lh-card` 1.45 and the 2.9em reservations), B4 (tabular-nums and isolate on the remaining numeric runs), B5, the company tiles component, and the two verification tests in section 6.
