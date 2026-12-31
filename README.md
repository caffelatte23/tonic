<p align="center">
  <img src="apps/desktop/resources/icon/icon.png" width="84" alt="Tonic icon">
</p>

<h1 align="center">Tonic</h1>

<p align="center">
  <strong>Keep your music library on your PC, listen anywhere.</strong><br>
  A local-first desktop and mobile music player with direct LAN sync — no cloud, no account required.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Android-lightgrey.svg" alt="Platform: Windows | Android">
  <img src="https://img.shields.io/badge/TypeScript-Monorepo-3178C6.svg" alt="TypeScript Monorepo">
</p>

---

Tonic uses your Windows PC as the master music library and syncs selected albums and playlists to your Android phone over your home LAN. Your phone plays everything offline, and play/skip counts sync back to the PC on the next connection.

> [!NOTE]
> Tonic is a personal project and is not distributed on app stores. You can use the Windows installer from [Releases](https://github.com/caffelatte23/tonic/releases) (v1.4.0+) or build both apps from source.

## Features

### Library & Tagging (Desktop)

- **Folder watching & import** — Automatically imports FLAC, MP3, M4A, and Opus files from watched directories.
- **Browse & search** — Filter and search across tracks, albums, and artists.
- **Tag & artwork editor** — Edit metadata individually or in bulk, drag-and-drop cover art, and renumber tracks in selection order.
- **MusicBrainz lookup** — Search albums on MusicBrainz and selectively apply track titles, release year, genre, and cover art.

### Playback

- **Desktop (Windows)** — Gapless playback via `mpv`, queue management, shuffle, repeat, and audio output device switching.
- **Mobile (Android)** — Background playback with notification, lock screen, and Bluetooth controls, plus a home screen with recently played albums and playlists.
- **Local mobile tracks** — Play existing on-device audio alongside synced tracks (all device audio or selected folders), edit tags/artwork on mobile, and transfer tracks to PC or Tonic storage.
- **Playlists & Smart Playlists** — Manual playlists plus dynamic smart playlists filtered by play count, last played date, date added, genre, and more.
- **Themes** — System default, Dark, and Monochrome.

### Local LAN Sync

- **One-time QR pairing** — Pair your phone with the desktop app by scanning a QR code; LAN HTTP traffic is authenticated with a pairing token.
- **Selective copy sync** — Pick playlists and albums on desktop with a live storage usage preview against your phone's free space. Supports internal storage and SD cards.
- **Non-destructive & resumable** — Sync copies tracks to mobile without deleting unselected tracks; interrupted transfers resume from where they left off. Removing synced tracks on mobile keeps the PC originals intact and prevents re-syncing.
- **Two-way playlists & play stats** — Play and skip events recorded offline on mobile merge back to the PC, and playlists edited on either device merge cleanly on sync.
- **Automatic reconnection** — Remembers known PC addresses so syncing keeps working even when switching between Wi-Fi and wired Ethernet.

See [CHANGELOG.md](CHANGELOG.md) for release history.

## Getting Started

### Prerequisites

- **Windows PC** (for the desktop app)
- **Node.js 26** and **pnpm 12**
- **Android device**, **Android SDK**, and **JDK 21** (if building the mobile app)
- Both devices connected to the same local network (router)

### 1. Install dependencies

```sh
git clone https://github.com/caffelatte23/tonic.git
cd tonic
pnpm install
```

### 2. Run or package the desktop app

Tonic uses [mpv](https://mpv.io/) on Windows for audio playback. First fetch and hash-verify the Windows mpv binary into `apps/desktop/resources/mpv/`:

```sh
cd apps/desktop
pnpm fetch-mpv
pnpm dev
```

To build a Windows (x64) installer (`apps/desktop/release/Tonic Setup <version>.exe`), run from the repository root after `pnpm fetch-mpv`:

```sh
pnpm --filter @tonic/desktop package
```

> [!TIP]
> - Prebuilt Windows installers are available on [Releases](https://github.com/caffelatte23/tonic/releases) starting from v1.4.0. Because the installer is unsigned, Windows SmartScreen may show a warning.
> - When Windows Firewall prompts on first launch, allow **Private networks** so mobile LAN sync can connect.
> - Both dev and installed builds share the library and settings at `%APPDATA%\@tonic\desktop` (preserved on uninstall).

### 3. Build and install the mobile app

Connect your Android device via USB debugging and run:

```sh
cd apps/mobile
pnpm android
```

Open Tonic on your phone, go to the **Sync** tab, and scan the QR code displayed on the desktop app to pair.

> Release APK builds require setting `TONIC_KEYSTORE` and `TONIC_KEYSTORE_PASSWORD` environment variables.

## Project Structure

| Directory | Description |
| --- | --- |
| `apps/desktop/` | Windows desktop app (Electron, React, Panda CSS, SQLite, mpv) |
| `apps/mobile/` | Android mobile app (Expo, `expo-audio`, SQLite) |
| `packages/core/` | Shared types, LAN sync protocol, and play count calculation |
| `packages/tokens/` | Shared design tokens (colors, spacing, typography) used by desktop and mobile |

## Development

```sh
pnpm test        # Run unit tests (Vitest)
pnpm typecheck   # Type-check all workspaces
pnpm lint        # Run Oxlint (--deny-warnings)
pnpm fmt:check   # Check formatting with Oxfmt
pnpm run audit   # Audit production dependencies (fails on High+ vulnerabilities)
```

For desktop end-to-end tests:

```sh
pnpm --filter @tonic/desktop e2e
```

## License

[MIT License](LICENSE)

### Third-Party Notices

- **mpv** (bundled in Windows release packages, not committed to this repository) is licensed under [GPL-2.0-or-later](https://github.com/mpv-player/mpv/blob/master/Copyright). Its license text and source reference (v0.42.0) are included in `resources/mpv/`.
- **IBM Plex** fonts are licensed under the [SIL Open Font License 1.1](https://openfontlicense.org/).
- **Material Symbols** icons used in the mobile app are licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).
