<div align="center">

<img src="public/azulene.svg" alt="Azulene Vanadium" width="120" height="120" />

# Azulene Vanadium

**A desktop text editor that stays fast when files and folders stop being small.**

<a href="LICENSE"><img alt="License: GPL-3.0-only" src="https://img.shields.io/badge/license-GPL--3.0--only-blue" /></a>
<img alt="Version" src="https://img.shields.io/badge/version-0.0.1-informational" />
<img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" />
<img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" />
<img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" />

<sub>English · <a href="docs/README.zh-CN.md">简体中文</a></sub>

</div>

---

Azulene Vanadium is a cross-platform desktop text editor built for people who work in **folders**, not just files. It combines a CodeMirror 6 editing surface with a Rust backend that treats file I/O as a first-class, bounded operation, so opening a 100 MB log or keeping a 50,000-file workspace responsive does not require faith.

The project is written from scratch: a Tauri 2 shell, a typed Rust core, a React 19 front end, and a small in-house component library. It is free software under the GPL-3.0.

## Table of contents

- [Features](#features)
- [Platform support](#platform-support)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Project layout](#project-layout)
- [Architecture](#architecture)
- [Configuration and data](#configuration-and-data)
- [Scripts](#scripts)
- [Building a release](#building-a-release)
- [Contributing](#contributing)
- [License](#license)
- [Credits](#credits)

## Features

### Workspace

- **Folder-based workspace** with a virtualized explorer tree, so directories with tens of thousands of entries stay scrollable.
- **File search** with fuzzy subsequence matching (default), whole-word and regular-expression modes, plus a case-sensitivity toggle. On Windows the search can go through the Everything index; everywhere else an in-process walker does the work. Both honour `.gitignore` and a user-maintained exclusion list, and cap results at 512 for a predictable UI.
- **File management** in place: create, rename, move, copy, cut and paste, plus copy path, all from the context menu. Drag to move inside the tree; drag files out to other applications on Windows.
- **External change tracking** — the workspace refreshes itself when files change on disk (Windows).
- **Workspace history** and optional restore of the last workspace at startup.

### Editing

- **CodeMirror 6** with syntax highlighting and language support across a wide range of file types.
- **Tabs** with drag reordering and a per-tab state cache, so switching back to a file restores scroll position and selection.
- **Autosave** with a debounce and a hard maximum wait, triggered on blur as well, and flushed before a tab closes or the window quits.
- **Encoding and line-ending fidelity**: UTF-8, UTF-8 with BOM, UTF-16 LE and UTF-16 BE are detected on open and written back unchanged; LF and CRLF are preserved rather than normalised.
- **Conflict detection and atomic writes**: a save is rejected if the file changed on disk since it was opened, and the file is replaced atomically from a temporary sibling file instead of being truncated in place.

#### Handling large files

The editor adapts to the file instead of the other way round. Before anything is loaded, a cheap `stat_file` probe reports the size, encoding, line endings and longest sampled line; the front end then picks a tier.

| File size     | Behaviour                                                              |
| ------------- | ---------------------------------------------------------------------- |
| up to 1 MiB   | Full editor, editable                                                  |
| up to 10 MiB  | Full editor, editable; wrapping is forced off when lines are very long |
| above 10 MiB  | Read-only editor                                                       |
| above 50 MiB  | Windowed read-only viewer that loads more lines on demand              |
| above 500 MiB | Refused, with an explanation instead of a frozen window                |

A single sampled line longer than 64 KiB also forces read-only mode. Every threshold is configurable.

### Interface

- Frameless window with a custom title bar and window controls.
- Light, dark and follow-system themes.
- Settings dialog with General, Appearance, Editor, Key Mapping and About sections.
- Recordable shortcuts with modifier validation, for save, close tab, and next/previous tab.
- English and Simplified Chinese, switchable at runtime.
- Screen colour picker that samples any pixel on the desktop (Windows, macOS, Linux).
- Everything stays on the machine: no telemetry and no background network traffic.

## Platform support

The core editor, workspace, settings, theming and localisation are cross-platform. Some shell integrations are currently Windows-only because they bind directly to Win32 APIs.

| Capability                                                   | Windows | macOS | Linux |
| ------------------------------------------------------------ | :-----: | :---: | :---: |
| Editor, workspace, tabs, search, settings, i18n, themes      |   ✅    |  ✅   |  ✅   |
| Search via the Everything index                              |   ✅    |   —   |   —   |
| Search via the native walker                                 |   ✅    |  ✅   |  ✅   |
| Create, rename and move files                                |   ✅    |  ✅   |  ✅   |
| File clipboard (cut / copy / paste via the system clipboard) |   ✅    |   —   |   —   |
| Delete to the recycle bin                                    |   ✅    |   —   |   —   |
| Drag files out to other applications                         |   ✅    |   —   |   —   |
| Workspace watcher (auto refresh)                             |   ✅    |   —   |   —   |
| Screen colour picker                                         |   ✅    |  ✅   |  ✅   |

> Status: 0.0.1, an early pre-release. Windows is the reference platform and the only one with the full set of shell integrations. There is no CI pipeline and no published installer yet.

## Tech stack

| Layer             | Choice                                                                |
| ----------------- | --------------------------------------------------------------------- |
| Application shell | [Tauri 2](https://v2.tauri.app/)                                      |
| Backend           | Rust (edition 2024, nightly toolchain)                                |
| Front end         | React 19 + TypeScript 6                                               |
| Build             | Vite 8                                                                |
| Editor surface    | CodeMirror 6 (`@codemirror/*`, `@codemirror/language-data`)           |
| State             | Zustand 5                                                             |
| Styling           | SCSS with design tokens and a custom `Ave*` component kit             |
| Motion            | GSAP                                                                  |
| i18n              | i18next + react-i18next                                               |
| IPC               | tauri-specta, generating typed TypeScript bindings from Rust commands |
| Logging           | tauri-plugin-log                                                      |
| Virtualisation    | `@tanstack/react-virtual`                                             |

## Getting started

### Prerequisites

- **Node.js** 22 or newer and **pnpm** 12 (pinned through `packageManager`).
- **Rust** — the repository pins a nightly toolchain in `src-tauri/rust-toolchain.toml`, so `rustup` will select it automatically.
- **Platform tooling** — WebView2 on Windows, Xcode command line tools on macOS, and `webkit2gtk` plus the usual build dependencies on Linux. See [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

### Run it

```console
pnpm install
pnpm tauri dev
```

`pnpm dev` alone starts the Vite front end in a browser for quick UI work; IPC commands are unavailable there, so use `pnpm tauri dev` when you need the real application.

### Regenerate the IPC bindings

The TypeScript bindings in `src/bindings.ts` are generated from the Rust command signatures and are committed. After changing a command, regenerate them instead of editing the file by hand:

```console
cd src-tauri
cargo run --bin export-bindings --features export-bindings
```

Debug builds rewrite the file on startup as well, which is why the bindings stay in sync during development.

## Project layout

```text
.
├── public/                       # Static assets (logo)
├── src/                          # React front end
│   ├── app/                      # Application shell and window composition
│   ├── api/                      # Thin wrappers over the generated IPC bindings
│   ├── components/
│   │   ├── layout/               # Title bar, sidebar, explorer, status bar, settings
│   │   └── ui/                   # In-house component kit (AveButton, AveDialog, …)
│   ├── features/                 # Editor sessions, autosave, search, tabs, themes, shortcuts
│   ├── stores/                   # Zustand stores (config, documents, tabs, workspace, …)
│   ├── i18n/                     # i18next setup
│   ├── styles/                   # SCSS tokens, mixins and globals
│   ├── bindings.ts               # Generated by tauri-specta — do not edit by hand
│   └── types/                    # Shared TypeScript types
├── src-tauri/                    # Rust backend
│   ├── src/commands/             # One module per command group (fs, io, search, watch, …)
│   ├── src/utils/                # Layered config, search backends, gitignore handling
│   ├── src/config.rs             # Configuration schema, defaults and migration
│   ├── resources/lang/           # en_us.json, zh_cn.json
│   ├── resources/everything/     # Everything SDK (Windows)
│   └── tauri.conf.json           # Window, CSP, bundling and resource configuration
└── package.json
```

## Architecture

Four decisions shape most of the code base.

**Typed IPC, end to end.** Every command is a Rust function registered in one place (`src-tauri/src/commands.rs`), and tauri-specta exports its signature into `src/bindings.ts`. The front end never calls `invoke` directly; it goes through the wrappers in `src/api/`, so a command rename breaks the build instead of the runtime. The two commands that move raw bytes, `read_file_bytes` and `save_chunk`, are the deliberate exception — their bodies sit outside the typed schema, so `src/api/io.ts` invokes them directly.

**File I/O is explicitly staged.** Opening a file starts with a cheap `stat_file` probe — size, encoding, line endings, longest sampled line — and the front end uses that to choose an editing tier. Bytes then move in chunks, and saving is a session: `save_begin` records that the file is unchanged since it was opened, `save_chunk` streams into a temporary sibling file, `save_commit` re-checks the file and replaces it atomically, and `save_abort` throws the temporary file away. A concurrent edit on disk can never be silently overwritten.

**Search backends behind one command.** Indexed search (Everything, Windows) and a native walker share request parsing, filtering and result limits, so behaviour is consistent regardless of the engine underneath. Both apply `.gitignore` rules and the user's exclusion list.

**Configuration is layered and recoverable.** A read-only layer ships with the application and the user layer lives in the platform's application data directory; writes are atomic and a corrupt configuration is copied to `config.json.bak` before defaults are restored.

## Configuration and data

User data lives in the platform application data directory:

| Platform | Directory                                                                  |
| -------- | -------------------------------------------------------------------------- |
| Windows  | `%APPDATA%\com.azuremy.azulene-vanadium`                                   |
| macOS    | `~/Library/Application Support/com.azuremy.azulene-vanadium`               |
| Linux    | `$XDG_DATA_HOME/com.azuremy.azulene-vanadium` (usually `~/.local/share/…`) |

| File                     | Purpose                                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `config.json`            | User settings: language, theme, startup workspace, notifications, key map, editor defaults                                        |
| `config.json.bak`        | Backup written when a corrupt configuration is replaced with defaults                                                             |
| `search-exclusions.json` | Directories skipped by search (`{"directories": ["node_modules", "target", …]}`), seeded with `.git`, `node_modules` and `target` |
| `logs/`                  | Application logs, rotated at startup, 50 KB per file                                                                              |

Notable configuration groups:

- **General** — `language`, `startupWorkspace` (`empty`, `last` or `path`), `startupWorkspacePath`, `workspaceHistoryLimit`, `notificationDurationSeconds`.
- **Appearance** — `isDark`, `followSystemTheme`, `isMaximized`.
- **Editor** — autosave, size thresholds, tab size, indentation, wrapping, line numbers, font family and size, state cache size, open concurrency.
- **Key map** — recorded shortcuts for save, close tab, and next/previous tab, stored as `KeyboardEvent.code` values.

Set `APP_LOG_LEVEL` (for example `trace`, `info`, `warn`) to override the log level; invalid values are ignored. The default is debug in development builds and info in release builds.

## Scripts

| Script              | What it does                                                    |
| ------------------- | --------------------------------------------------------------- |
| `pnpm dev`          | Vite dev server on port 1420 (front end only)                   |
| `pnpm build`        | Type-check and build the front end                              |
| `pnpm preview`      | Serve the built front end                                       |
| `pnpm tauri`        | Tauri CLI passthrough (`pnpm tauri dev`, `pnpm tauri build`, …) |
| `pnpm lint`         | ESLint over the whole repository                                |
| `pnpm lint:fix`     | ESLint with automatic fixes                                     |
| `pnpm format`       | Prettier write                                                  |
| `pnpm format:check` | Prettier check                                                  |
| `pnpm check`        | `lint` followed by `format:check`                               |

## Building a release

```console
pnpm install
pnpm tauri build
```

Tauri produces platform bundles in `src-tauri/target/release/bundle/`. Cross-compilation is not supported by Tauri; build on the target platform.

## Contributing

Issues and pull requests are welcome. Before opening a pull request:

1. Keep `pnpm check` green and `cargo check` clean.
2. Follow the existing commit style: conventional commits, scoped by area (`feat(explorer): …`, `fix(editor): …`, `chore(license): …`).
3. Match the surrounding code — the repository is written in English, including identifiers, comments and commit messages.
4. By contributing you agree to license your work under the GPL-3.0.

Because the project is at an early stage, please open an issue before starting significant work so the direction can be agreed on first.

## License

Copyright © 2026 Azuremy.

Azulene Vanadium is free software: you can redistribute it and/or modify it under the terms of the **GNU General Public License, version 3 only** (GPL-3.0-only), as published by the Free Software Foundation.

This program is distributed in the hope that it will be useful, but **without any warranty**; without even the implied warranty of merchantability or fitness for a particular purpose. See [LICENSE](LICENSE) for the full text.

## Credits

- Icons: [Feather](https://feathericons.com/), [IconPark](https://iconpark.oceanengine.com/official) and [Storyset](https://storyset.com/).
- Fonts: JetBrains Mono and Poppins (SIL OFL 1.1), Source Han Sans (SIL OFL 1.1).
- Indexed search on Windows is powered by the [Everything](https://www.voidtools.com/) SDK.
-
