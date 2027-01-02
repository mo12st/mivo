<p align="center"><img src="docs/mivo-logo.png" width="140" alt="Mivo logo"></p>

# Mivo

<p align="center"><strong>STREAM BEYOND</strong></p>

Mivo is a private, cinematic media app for **Windows** — dark-only, minimal, with red as a signal accent. The Windows desktop app defaults to English with an Arabic/RTL toggle.

> ملحوظة: ميفو تطبيق وسائط خاص للويندوز، داكن دائمًا، والإنجليزي هو الافتراضي مع إمكانية التبديل للعربي.

## Download / تحميل

- **Windows:** download the latest installer from [Releases](https://github.com/mo12st/mivo/releases) — `Mivo_<version>_x64-setup.exe` (NSIS) or the `.msi`. The in-app updater offers the newest release that carries a `.exe` asset, so a version that is not published there is never offered as an update.
- Installers are attached to a release only by a manual run of the [Mivo desktop (Windows) workflow](https://github.com/mo12st/mivo/actions/workflows/mivo-desktop-windows.yml) with `publish` enabled. A normal push run builds proof and screenshot artifacts, not installers.

These are test builds under active development, not final releases.

## Platforms

### Windows desktop (`mivo-desktop/`)

A Tauri 2 app (Rust core, web UI) — see [`mivo-desktop/README.md`](mivo-desktop/README.md).

- Real catalog (Cinemeta), home spotlight and rails, Movies / TV / Anime / Discover, rich details with episodes, cast and trailer.
- Playback in Mivo's own player: automatic best-quality source selection with fallback, real dubbing/subtitle options only, Arabic subtitles fetched online when available, fullscreen on play, seamless server switching, 8D audio option.
- MegaRepo repositories can be imported on desktop; extensions are tried through a native provider engine (Android plugin code itself cannot run on PC, and protected servers that cannot be extracted to a direct stream are skipped — video only ever plays in Mivo's own player, never in a server embed).
- Smart Downloads, Skip Intro/Recap, autoplay and Continue Watching, personalized recommendations, Scene Bookmarks, Picture-in-Picture, Taste DNA, Cinema Wrapped monthly report.
- Library lists: My List, Favorites, Watched, Not Interested, Favorite Characters; Anime section with currently-airing titles and newly released episodes.
- Full Settings Center (12 searchable sections), Episode Opening Behavior modes, Google sign-in.

## Building

### Windows desktop

Mivo desktop is Windows-only. A fresh clone does **not** build by itself: the app icons and the native player files are generated or fetched, never committed. These are the steps CI runs, in the same order.

Requirements:

- Node.js 24 (what CI pins; the test script relies on `node --test` with a glob)
- Rust stable with the MSVC toolchain, plus the Windows build tools
- Python 3 with Pillow
- 7-Zip on PATH — the player fetch unpacks `.7z` archives with `7z`
- PowerShell 7 (`pwsh`) for the fetch script

**1. Icons.** Needed to compile at all, dev included: Tauri embeds them at `generate_context!`, so `npm run dev` fails without them.

```powershell
# from the repo root
pip install pillow
python mivo-desktop/scripts/make_icons.py
```

**2. Frontend tooling and tests.**

```powershell
cd mivo-desktop
npm install
npm test
node scripts/behavioral-gate.mjs "$env:TEMP\bgate"
```

**3. Native player files.** Needed to bundle, and for the native player at runtime. Two pinned downloads (~125 MB), every archive and every file checked against its SHA-256.

```powershell
pwsh -File scripts/fetch-libmpv.ps1
python scripts/check-libmpv-imports.py
```

**4. Build.**

```powershell
npm run build
```

Installers land in `src-tauri/target/release/bundle/nsis` and `.../msi`.

Notes:

- `npm run build` runs `npm test` and `cargo test` first (the `prebuild` script), so a failing Rust test stops the build before Tauri starts.
- `fetch-libmpv.ps1` needs 7-Zip on PATH and network access to the mpv GitHub release and to sdk.lunarg.com. Both are pinned by size and SHA-256; LunarG serves "latest", so when it publishes a new runtime the fetch fails loudly on purpose. Bump the four `$vk*` values in the script after reading the import gate's output for the new libmpv.
- `libmpv-2.dll` (~123 MB) is deliberately not in git. A loose `Mivo.exe` without it beside it has no native player and falls back to the HTML5 player, so test playback from an installed build.
- The import gate reads the real import table of the shipped DLL and fails on anything Windows does not provide. That is what keeps a new mpv archive from reintroducing the missing-`vulkan-1.dll` failure.

## Status

Active development. Desktop builds come from GitHub Actions artifacts. These are test builds, not final releases — expect rough edges, especially around source availability, which depends on third-party sites.

## Origin and license

- Original project: https://github.com/recloudstream/cloudstream (CloudStream, GPL v3)
- This project: https://github.com/mo12st/mivo

Mivo is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License version 3, as published by the Free Software Foundation, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the [LICENSE](LICENSE) file for the full text.

Original copyright notices in source files are kept. Mivo's changes include the rebrand and identity, the redesigned surfaces, the first-run extension bootstrap, and the Windows desktop app.
