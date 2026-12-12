# Mivo

Mivo is a private media app for Android. It is a derived copy of CloudStream, which is licensed under the GNU General Public License v3.

Previously branded MIRA; renamed Mivo in December 2026. Application ID remains `com.mira.app`.

On first run the app adds the MegaRepo extension repository and installs a starter set of extensions in the background, capped at 20 MB, Arabic providers first. Extensions remain optional after that: they can be removed, and more can be installed by the user.

## Origin and license

- Original project: https://github.com/recloudstream/cloudstream (CloudStream, GPL v3)
- This project: https://github.com/mo12st/mivo

Mivo is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License version 3, as published by the Free Software Foundation, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the [LICENSE](LICENSE) file for the full text.

The original copyright notices in the source files are kept. Changes made for Mivo are described below.

## Changes from CloudStream

- App name, application id (`com.mira.app`), and visible strings changed to Mivo, including Arabic translations.
- Resource and build references updated to the `com.mira.app` namespace. The shared module uses the `com.mira.shared` package.
- Mivo colour palette applied to the theme and the home screens (Obsidian, Graphite, Crimson, Vivid Red, Ruby, Ivory).
- Manrope (text) and Bricolage Grotesque (headings) fonts added and used in the styles.
- New Mivo logo for the launcher icon, round icon, TV icon and splash.
- Three home layouts (Spotlight, Grid, Shelves) with a picker in Settings. Spotlight is the default.
- Weak titles hidden from home lists behind a setting that is on by default.
- Visible CloudStream identity removed: names, icons, links and the update source. Upstream in-app update checks are disabled, so the app does not offer CloudStream updates.
- Settings and extension links point to this repository instead of the upstream project.

## What is done and what is not

Done: the Mivo identity (name, icons, fonts, palette), the three home layouts with their Settings picker, the weak-title filter, and the settings and extension links.

Not yet brought in line with the Mivo design: discovery, title details, video player, library, extensions store.

Planned, not implemented: ratings from public sources.

## Building

Requirements: JDK 17 and the Android SDK.

```
./gradlew assembleDebug
```

Create a `local.properties` file with `sdk.dir` pointing to your Android SDK. This file is not committed.

## Status

The app builds and installs on Android phones. The version is 4.9.1 (versionCode 68), carried over from CloudStream.

Checks run on GitHub Actions. The Artifact Build workflow runs on every pull request: the Kotlin binary-compatibility check, the debug build, lint and the unit tests. The debug build workflow and the test build release workflow can be started by hand from the Actions tab.

Test builds are published on the [Releases](https://github.com/mo12st/mivo/releases) page as pre-releases, each with the version and the sha256 of the APK in its notes. They are test builds, not the final app.
