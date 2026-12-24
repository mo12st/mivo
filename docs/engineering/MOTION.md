# MIVO motion spec

For the UI engine. The token system already exists in `mivo-desktop/src/styles.css` (v1.8.113, line 2557 onward); this spec makes it the only source, assigns one role per interaction, and lists the drift to remove. Every duration below is a token, never a literal.

## 1. The tokens

`--t` comes from the theme's `animMs` (orchestrator.js:5283, applied at main.js:2355) and is the user's animation-speed setting:

| setting | `--t` |
| --- | --- |
| calm | 320ms |
| balanced (default) | 200ms |
| snappy | 110ms |

Derived once, already in the tree:

```css
:root{
  --motion-fast: calc(var(--t) * .7);
  --motion-med:  calc(var(--t) * 1.2);
  --motion-slow: calc(var(--t) * 2.1);
  --motion-ease: cubic-bezier(.22,1,.36,1);
  --ease:        cubic-bezier(.2,.7,.2,1);
  --focus-scale: 1.035;
}
```

| token | calm | balanced | snappy |
| --- | --- | --- | --- |
| `--motion-fast` | 224ms | 140ms | 77ms |
| `--motion-med` | 384ms | 240ms | 132ms |
| `--motion-slow` | 672ms | 420ms | 231ms |

Two easings, two jobs, no third: `--motion-ease` for anything that moves, grows or lifts; `--ease` for opacity-only crossfades. A rule that hard-codes milliseconds is a bug.

## 2. The five rules

**M1. Tokens only.** Every new `animation` and `transition` uses one of the three duration tokens. The only literals allowed are the loops (skeleton 1.3s, indeterminate loader 1.2s, hero progress 7s, spinner 0.8s) and the 8s art drift, which is a drift rather than an interaction.

**M2. Transform and opacity only.** Never animate `width`, `height`, `top`, `left`, `margin`, `filter`, or a box-shadow's shape. The two existing width animations (`.affgrow`, `.spotbar`) stay as they are and no new one is added.

**M3. No blur in motion.** The app's policy is two deliberate filters, the spoiler blur and the soft hero. A third would need the owner. So the panel's defocus ramp is a static grade applied at open, not an animated `filter: blur()`. (The reset still needs the `filter:blur` exception for the ramp to render at all; that file is the UI engine's.)

**M4. Reduced motion kills everything.** `body.reduce` (setting `reducedMotion` auto/on/off, main.js:3067) and `@media (prefers-reduced-motion: reduce)` both set animation and transition to none. Every role below inherits that; no role may set `animation` inline or with `!important`, which would escape the kill switch.

**M5. State is legible at rest.** Motion confirms, it never carries the only signal. The focus ring, the selected tab rule, the current episode edge and the played progress are all visible with every animation off.

## 3. Roles

Each row is one role: what it applies to, what changes, the token, the easing. Durations are the balanced values; calm and snappy scale from `--t` automatically.

| # | Role | Applies to | Property | From to | Duration | Easing |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | Card lift | `.mc .poster`, `.tc .poster` on `:hover`/`:focus-visible` | `transform` | `translateY(0)` to `translateY(-3px)` | `--motion-med` | `--motion-ease` |
| R2 | Focus scale and shadow | `.mc`, `.ec`, `.ext-card`, `.poster` on `:focus-visible` | `transform`, `box-shadow` | `scale(1)` to `scale(var(--focus-scale))`; none to `0 10px 24px rgba(0,0,0,.45)` | `--motion-med` | `--motion-ease` |
| R3 | Rail enlargement (his request) | `.mc.hv` on `:hover`/`:focus-visible` | `transform` | `scale(1)` to `scale(1.6)`, replacing the R1 lift | `--motion-med` | `--motion-ease`, origin `center bottom` |
| R4 | Caption band reveal | `.mc.hv .hcap` | `visibility` + `opacity` | hidden to shown, no height change | `--motion-fast` | `ease` |
| R5 | Hero art settle | `.slide .art img` | `transform` | `translateX(calc(6% * var(--xflip))) scale(1.05)` to `translateX(calc(3% * var(--xflip))) scale(1.12)` | 8s | `linear` |
| R6 | Banner melt | `.melt`, `.dback::after`, `.spot-hero .shade` | none | static, never transitions, never moves on scroll | | |
| R7 | Hero copy in | `.spot-hero .sc .tagrow`, `.sc h1`, `.sc p`, `.acts` | `opacity`, `transform` | `0, translateY(8px)` to `1, none` | `--motion-med` | `--motion-ease`, 40ms stagger, once per navigation |
| R8 | Panel scrim | `.scrim`, `.trl` | `opacity` | `0` to `1` | `--motion-fast` | `ease` |
| R9 | Panel card | `.modal`, `.char-card` | `opacity`, `transform` | `0, translateY(10px) scale(.96)` to `1, none` | `--motion-med` | `--motion-ease`, origin `--ox --oy` (default `center bottom`) |
| R10 | Panel exit | same | `opacity` only | `1` to `0` | `--motion-fast` | `ease`, no scale out |
| R11 | Panel pager | `.modal` body | `opacity` crossfade | old to new, no slide | `--motion-fast` | `ease` |
| R12 | ~~Sticky Play/Resume~~ | not shipping, see below | | | | |
| R13 | Episode row hover | `.er`, `.eprow` | `background-color` | `--bg2` to `--card` | `--motion-fast` | `ease` |
| R14 | Thumb play overlay | `.er .th .pl2`, `.epplay` | `opacity` | `0` to `1` | `--motion-fast` | `ease` |
| R15 | Tab underline | `.dtabs button.on::after`, `.tabs button.on::after` | `transform` | `translateX` + `scaleX` from the previous item | `--motion-med` | `--motion-ease`, never `width` |
| R16 | Page in | `.vin` | `opacity`, `transform` | `0, translateY(8px)` to `1, none` | `--motion-med` | `--motion-ease` |
| R17 | Page forward/back | `.vin.nav-anim` | `opacity`, `transform` | `0, translateX(calc(14px * var(--xflip)))` to `1, none` | `--motion-med` | `--motion-ease` |
| R18 | Button press | `.btn`, `.ib`, `.chip` on `:active` | `transform` | `scale(1)` to `scale(.97)` | `--motion-fast` | `--ease` |
| R19 | Toast | toast element | `opacity`, `transform` | `0, translateY(12px) scale(.97)` to `1, none` | `--motion-med` | `--motion-ease` |
| R20 | Work logo in | `.dlogo.ok` | `opacity` | `0` to `1` | `--motion-med` | `ease` |
| R21 | Artwork in | `.art img.ok` | `opacity` | `0` to `1` | `--motion-med` | `ease` |

Notes on the three that are easy to get wrong:

- **R12 does not ship.** There is no sticky Play bar on the details page: the hero action row stays in the header and nothing else occupies picture. The role is kept in the table as struck through so the next reader sees it was considered and dropped, not forgotten.

- **R3 and R4.** The enlarged card grows from `transform-origin: center bottom`, so it rises off its baseline instead of drifting up and clipping its own caption. The caption band is reserved and revealed; it is never animated by height, because a height transition on a card in a horizontal rail forces a reflow of the whole row.
- **R6.** The melt is the gradient band that ties art into field. It is part of the ground, so it does not animate and it does not react to scroll. What moves at the hero is the art (R5) and the copy (R7).
- **R9.** The card's origin is set from the element that opened it (`--ox`/`--oy` in percentages of the card). Without that hook the default `center bottom` still reads correctly; the hook is an improvement, not a requirement.

## 4. Drift to remove

`animation: rise` is used with 11 different durations today: `.18s`, `.2s`, `.22s`, `.25s` (twice), `.28s`, `.3s`, `.35s` (three times), `.4s`, plus `var(--t)`, `calc(var(--t)*1.6)` and `calc(var(--t)*1.8)`. Collapse to: hero copy and page-in `--motion-med`; list and row entrances `--motion-fast`; nothing literal.

`animation: pop` has `.18s`, `.22s`, `calc(var(--t)*.9)` and `calc(var(--t)*1.2)`. All four become `--motion-med`, which is the panel card role. The scrim's own `fade .18s` and the later `calc(var(--t)*.8)` are the same role twice; keep the token form and delete the literal.

`.dlogo{transition:opacity .3s}` and `.art img{transition:opacity .3s}` become `--motion-med`. `.slide{transition:opacity .6s}` is the spotlight crossfade: keep it slow, written as `--motion-slow` (420ms at balanced) or as a whitelisted 600ms literal if the crossfade is meant to sit outside the speed setting. An anonymous `.6s` is the thing to remove.

Two transition stacks also carry three properties where one is enough: `.er` and `.ec` transition `background`, `transform` and, on hover, nothing that changes position. Keep the background only; a row that lifts under the cursor in a long list reads as a misfire.

## 5. Speed setting, reduced motion, lite mode

- The three speeds exist to be felt, so every role above must respond to `--t`. A role that only looks right at 200ms is a role with a literal in it.
- `body.reduce` and the media query are the kill switch. New roles inherit them by using CSS transitions; anything driven from JS must check `reducedMotion()` (main.js:3067) before starting, the way the spotlight rotation and parallax already do.
- Lite mode (`body.lite`) keeps the rail enlargement (R3), because a scale is composited and not decoded, and drops the flat lift (R1) and the focus shadow (R2). That is the existing split and this spec keeps it.

## 6. Verification

1. A test that walks the stylesheet: every `animation:` and `transition:` duration is one of the three tokens, or one of the whitelisted loops.
2. A test that sets `body.reduce` and asserts computed `animation-duration` and `transition-duration` are `0s` or `.001ms` on a sample of elements.
3. A test that no rule transitions `width`, `height`, `top`, `left` or `margin`.
4. Manual, on the details screen at all three speeds: rail focus, panel open and close, tab change, page back. At 633: confirm the enlarged rail card does not clip at the rail edge.

## 7. Decisions

- **Panel entrance**: scale-from-card (R9) with the `center bottom` fallback. The fallback is the part that makes it safe on a small screen, so it ships with the role rather than as an optional refinement.
- **No sticky Play bar**: R12 is dropped. The hero action row stays in the header.
