# Mivo Desktop

The Windows desktop version of Mivo, built with **Tauri 2**: a Rust core with a lightweight web frontend. English by default, with an Arabic/RTL toggle in Settings. Dark-only, in Mivo's identity (Obsidian `#101012`, Graphite `#202024`, Ivory `#F2EEEE`, red `#F04452` accent).

> نسخة الويندوز من ميفو: قلب Rust وواجهة ويب خفيفة بـ Tauri 2. الإنجليزي هو الافتراضي، والعربي (RTL) متاح من الإعدادات.

## Features

- **Catalog**: real movies/TV/anime data (Cinemeta) — home spotlight and genre rails, Movies / TV / Anime / Discover with infinite scroll, smart search (including romaji anime titles).
- **Details**: backdrop, logo art, episodes/seasons, cast with photos, trailer (separate from Play), genuinely similar recommendations.
- **Playback**: Play plays the work itself in Mivo's own player, fullscreen on start. Sources are tried automatically — best quality first, silent fallback, no server picker. Only dubbings that actually exist for a title are offered; Arabic/English subtitles are fetched online when available. Seamless server switching, fast seeking, 8D audio option, Skip Intro/Recap, autoplay next episode, Picture-in-Picture and mini-player.
- **Sources**: import MegaRepo repositories and enable extensions; a native provider engine tries enabled sources on PC. Note: Android plugin code cannot run on desktop, and protected servers that cannot be extracted to a direct stream are skipped — video only ever plays in Mivo's own player, never in a server embed.
- **Library**: My List, Favorites, Watched, Not Interested, Favorite Characters, Continue Watching, Scene Bookmarks, history without duplicates.
- **Anime**: currently-airing titles and newly released episodes.
- **Downloads**: real download engine with progress, pause/resume/cancel, offline playback, automatic next-episode downloads.
- **Personalization**: recommendations from viewing history, Taste DNA profile, Cinema Wrapped monthly report.
- **Settings Center**: 12 searchable sections (General, Appearance, Playback, Player, Downloads, Keyboard & Controls, Library & Data, Network & Sources, Notifications, Privacy & Security, Advanced, About), typed versioned config, every control wired to real behavior. Includes Episode Opening Behavior (Cinematic / Watch Page / Fullscreen).
- **Account**: optional Google sign-in; the refresh token is kept in the Windows Credential Manager, never in localStorage.

No ads, and no fake ratings, cast, dubbings or placeholder data.

## Build and run

Mivo desktop is Windows-only, and a fresh clone does not build by itself: `src-tauri/icons/` and the three player files in `src-tauri/resources/` are gitignored, generated or fetched. The full, current steps live in the root README under [Building → Windows desktop](../README.md#building).

Requirements: Node.js 24, Rust stable with the MSVC toolchain, Python 3 with Pillow, and 7-Zip on PATH (the player fetch needs it).

**Icons first.** Tauri embeds them at `generate_context!`, so nothing compiles without them, dev included.

```powershell
# from the repo root
pip install pillow
python mivo-desktop/scripts/make_icons.py
```

**Run in dev.**

```powershell
cd mivo-desktop
npm install
npm run dev
```

**Build the Windows installer.** Needs the player files as well: the bundle carries them.

```powershell
cd mivo-desktop
npm install
pwsh -File scripts/fetch-libmpv.ps1
python scripts/check-libmpv-imports.py
npm run build
```

Output: NSIS (`.exe`) and MSI (`.msi`) in `src-tauri/target/release/bundle/`. `npm run build` runs `npm test` and `cargo test` first, so a failing test stops the build before Tauri starts. The **Mivo desktop (Windows)** workflow builds the same installers; only a manual run with `publish` enabled attaches them to a release.

## Architecture

- `src/` — frontend (HTML/CSS/JS, no framework): `index.html`, `boot-guard.js` (startup error guard), `orchestrator.js` (pure, unit-tested playback/discovery logic), `main.js`, `styles.css`. Settings are localStorage-only by design (see ARCHITECTURE.md).
- `src-tauri/src/lib.rs` — Rust core: catalog/details/search, native provider engine, stream extraction and local proxy, subtitles, Google OAuth.
- `src-tauri/src/downloads.rs` — download engine (direct + HLS, resume, progress events).
- `src-tauri/src/settings.rs` — uncompiled historical reference only; settings live in frontend localStorage (Rust settings commands were removed after they caused startup deaths).
- `src-tauri/tauri.conf.json` — app/window/installer configuration.

## License

GPL v3, same as the rest of Mivo (derived in part from CloudStream, GPL v3). See `LICENSE` in the repo root.
