<p align="center"><img src="docs/mivo-logo.png" width="140" alt="Mivo logo"></p>

# mivo

<p align="center"><strong>STREAM BEYOND</strong></p>

Mivo is a private, cinematic media app for **Windows** — dark-only, minimal, with red as a signal accent. The Windows desktop app defaults to English with an Arabic/RTL toggle.

> ملحوظة: ميفو تطبيق وسائط خاص للويندوز، داكن دائمًا، والإنجليزي هو الافتراضي مع إمكانية التبديل للعربي.

## Download / تحميل

[![Download for Windows](https://img.shields.io/badge/Download-Windows%20Desktop-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/mo12st/mivo/actions/workflows/mivo-desktop-windows.yml)

- **Windows:** open the [Mivo desktop (Windows) workflow](https://github.com/mo12st/mivo/actions/workflows/mivo-desktop-windows.yml), pick the latest successful run, and download the `mivo-desktop-windows` artifact (NSIS `.exe` + MSI installers inside). Desktop installers ship as Actions artifacts for now, not as release assets.

These are test builds under active development, not final releases.

## Platforms

### Windows desktop (`mivo-desktop/`)

A Tauri 2 app (Rust core, web UI) — see [`mivo-desktop/README.md`](mivo-desktop/README.md).

- Real catalog (Cinemeta), home spotlight and rails, Movies / TV / Anime / Discover, rich details with episodes, cast and trailer.
- Playback in Mivo's own player: automatic best-quality source selection with fallback, real dubbing/subtitle options only, Arabic subtitles fetched online when available, fullscreen on play, seamless server switching, 8D audio option.
- MegaRepo repositories can be imported on desktop; extensions are tried through a native provider engine (Android plugin code itself cannot run on PC, and protected servers may fall back to their own embed player).
- Smart Downloads, Skip Intro/Recap, autoplay and Continue Watching, personalized recommendations, Scene Bookmarks, Picture-in-Picture, Taste DNA, Cinema Wrapped monthly report.
- Library lists: My List, Favorites, Watched, Not Interested, Favorite Characters; Anime section with currently-airing titles and newly released episodes.
- Full Settings Center (12 searchable sections), Episode Opening Behavior modes, Google sign-in.

## Building

### Windows desktop

Requirements: Node.js, Rust (stable), and Windows build tools (MSVC) on Windows.

```bash
cd mivo-desktop
npm install
npm run dev     # development
npm run build   # NSIS (.exe) + MSI installers
```

Installers are also built by the **Mivo desktop (Windows)** GitHub Actions workflow; download the `mivo-desktop-windows` artifact from a run.

## Status

Active development. Desktop builds come from GitHub Actions artifacts. These are test builds, not final releases — expect rough edges, especially around source availability, which depends on third-party sites.

## Origin and license

- Original project: https://github.com/recloudstream/cloudstream (CloudStream, GPL v3)
- This project: https://github.com/mo12st/mivo

Mivo is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License version 3, as published by the Free Software Foundation, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the [LICENSE](LICENSE) file for the full text.

Original copyright notices in source files are kept. Mivo's changes include the rebrand and identity, the redesigned surfaces, the first-run extension bootstrap, and the Windows desktop app.
