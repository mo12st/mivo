<p align="center"><img src="docs/mivo-logo.png" width="140" alt="Mivo ruby gem logo"></p>

# Mivo

Mivo is a private, cinematic media app for **Android** and **Windows** — dark-only, minimal, with red as a signal accent. The Android app is Arabic-first (RTL); the Windows desktop app defaults to English with an Arabic/RTL toggle.

> ملحوظة: ميفو تطبيق وسائط خاص للأندرويد والويندوز، داكن دائمًا، العربي أولًا على الأندرويد، والإنجليزي هو الافتراضي على الكمبيوتر مع إمكانية التبديل للعربي.

## Download / تحميل

[![Download for Android](https://img.shields.io/badge/Download-Android%20APK-3DDC84?style=for-the-badge&logo=android&logoColor=white)](https://github.com/mo12st/mivo/releases/latest)
[![Download for Windows](https://img.shields.io/badge/Download-Windows%20Desktop-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/mo12st/mivo/actions/workflows/mivo-desktop-windows.yml)

- **Android:** download the APK from the [latest release](https://github.com/mo12st/mivo/releases/latest) (all builds: [Releases](https://github.com/mo12st/mivo/releases)).
- **Windows:** open the [Mivo desktop (Windows) workflow](https://github.com/mo12st/mivo/actions/workflows/mivo-desktop-windows.yml), pick the latest successful run, and download the `mivo-desktop-windows` artifact (NSIS `.exe` + MSI installers inside). Desktop installers ship as Actions artifacts for now, not as release assets.

These are test builds under active development, not final releases.

## Platforms

### Android

Derived from [CloudStream](https://github.com/recloudstream/cloudstream) (GPL v3), rebuilt with Mivo's own identity: Obsidian `#101012` background, Graphite `#202024` cards, Ivory `#F2EEEE` primary actions, red `#F04452` accent, Bricolage Grotesque headings, Manrope body, Cairo/Tajawal for Arabic.

- Netflix-pattern home, details, library and player surfaces in Mivo's identity (no Netflix assets).
- On first run, the MegaRepo extension repository is added and a starter set of extensions installs in the background (size-capped, Arabic providers first). Extensions are user-managed after that.
- Player with Mivo controls below the progress bar, Arabic labels, subtitles and episode navigation.
- Downloads, library, history and search built on the inherited CloudStream engine.
- No ads. No source/provider names on the app surface. No fake ratings, cast or placeholder data.

### Windows desktop (`mivo-desktop/`)

A Tauri 2 app (Rust core, web UI) — see [`mivo-desktop/README.md`](mivo-desktop/README.md).

- Real catalog (Cinemeta), home spotlight and rails, Movies / TV / Anime / Discover, rich details with episodes, cast and trailer.
- Playback in Mivo's own player: automatic best-quality source selection with fallback, real dubbing/subtitle options only, Arabic subtitles fetched online when available, fullscreen on play, seamless server switching, 8D audio option.
- MegaRepo repositories can be imported on desktop; extensions are tried through a native provider engine (Android plugin code itself cannot run on PC, and protected servers may fall back to their own embed player).
- Smart Downloads, Skip Intro/Recap, autoplay and Continue Watching, personalized recommendations, Scene Bookmarks, Picture-in-Picture, Taste DNA, Cinema Wrapped monthly report.
- Library lists: My List, Favorites, Watched, Not Interested, Favorite Characters; Anime section with currently-airing titles and newly released episodes.
- Full Settings Center (12 searchable sections), Episode Opening Behavior modes, Google sign-in.

## Building

### Android

Requirements: JDK 17 and the Android SDK. Create `local.properties` with `sdk.dir` pointing to your SDK (not committed).

```bash
./gradlew assembleDebug
```

Application ID is `com.mira.app` (kept from the project's earlier MIRA branding for install continuity); user-visible branding is Mivo.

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

Active development. Android test builds are published as pre-releases on the [Releases](https://github.com/mo12st/mivo/releases) page; desktop builds come from GitHub Actions artifacts. These are test builds, not final releases — expect rough edges, especially around source availability, which depends on third-party sites.

## Origin and license

- Original project: https://github.com/recloudstream/cloudstream (CloudStream, GPL v3)
- This project: https://github.com/mo12st/mivo

Mivo is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License version 3, as published by the Free Software Foundation, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the [LICENSE](LICENSE) file for the full text.

Original copyright notices in source files are kept. Mivo's changes include the rebrand and identity, the redesigned surfaces, the first-run extension bootstrap, and the Windows desktop app.
