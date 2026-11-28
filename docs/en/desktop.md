# Standalone and desktop builds (this fork)

This document covers the M0/M1 additions in `duxiangli/dsh-yanfield`. The upstream DSH plugin build, installation, and release flow remain unchanged; the desktop app is another runtime form over the same domain core.

## Build and run

Requirements: Node.js ≥ 22.19. The current pins are Electron 45.5.0 (Node 24.22.3 with working `node:sqlite`) and electron-builder 26.18.0.

- `npm ci`: install dependencies.
- `npm run build:desktop`: build the plugin, standalone web app, and desktop shell into `dist/desktop/` and `dist/standalone/`.
- `npm run start:desktop`: launch Electron in development mode.
- `npm run test:desktop`: build and run the desktop smoke test (OS encryption, key codec, staged backup, single-instance lock).
- `npm run dist:win`: produce a Windows NSIS installer in `release/`.

The plain local service is still available: run `npm run build:standalone`, then `npm run start:standalone`, and open `http://127.0.0.1:4780`.

## Desktop shell behavior

- The main process runs a loopback-only server bound to `127.0.0.1`. The renderer uses Chromium with context isolation and sandboxing; the page has no Node access.
- Single-instance lock: a second launch focuses the existing window. Windows file arguments and macOS `open-file` events are forwarded to that instance.
- Closing the window hides it to the tray by default. Quit from the tray or application menu to end the process.
- The application menu provides Open backup, Reload, Zoom, Full screen, Check for updates, Documentation, and About.
- The default data directory matches the standalone app: `%APPDATA%\Yanfield` on Windows. `YANFIELD_DB_PATH` overrides it.

## API key encryption

The desktop shell installs a `safeStorage` codec (Windows DPAPI / macOS Keychain / Linux libsecret). Provider keys are stored in SQLite as `yf-enc:v1:` ciphertext and transparently decrypted on read. The plugin and plain standalone server keep the default identity codec, so their behavior is unchanged.

- Legacy plaintext keys remain readable and are upgraded on the next write.
- Backups that include keys export portable plaintext keys (the backup format is unchanged); the target system re-encrypts them on import.
- After migrating to another machine, DPAPI/Keychain ciphertext from the source machine cannot be decrypted; re-enter the API keys.
- Electron 45 deprecates the synchronous `safeStorage` API. The current major pin uses the synchronous interface; a later upgrade should move to an async codec.

## `.yanfield` file association

The NSIS installer registers `.yanfield`. Double-clicking a backup works as follows:

1. The existing instance receives the file path, or the app starts if it is not running.
2. The main process stages the file in memory (unguessable ID, five-entry cap, ten-minute TTL, never persisted).
3. The renderer fetches it through `#import-backup=<id>` and opens Settings → Data → Import backup.
4. The normal preview, fingerprint check, and confirmation flow still applies; nothing is restored automatically.

The plugin has no staged entries, so the endpoint returns 404 there.

## First-run wizard

The standalone/desktop app shows a wizard on first launch: choose the official DeepSeek API, a local OpenAI-compatible service, or offline demo. Local services accept a base URL, model ID, context window, and optional key, with a capability probe before saving. Completion is stored in `AppSettings.standaloneSetupCompleted`, so it survives port changes and restarts; it can be skipped.

## Capability probing and degradation

`POST /api/providers/probe` checks connectivity, streaming, native tool calls, and context metadata. Results are stored on the model's `capabilities`.

- Tools supported: the normal multi-step read/propose/review loop runs.
- Tools unsupported: the app falls back to a single-pass reply and never changes manuscripts automatically.
- Non-streaming only: the provider retries with non-streaming completion and converts it back into the normal event stream.
- The official DeepSeek endpoint requires a key; local/custom compatible endpoints may use a blank key.

## Portable mode

Settings → Data includes a portable-mode switch through a narrow preload IPC bridge:

- Enable: SQLite `VACUUM INTO` copies the current database consistently to `data/yanfield.db` beside the app, writes `portable-mode.json`, and restarts.
- Disable: the marker is removed and the app restarts on the system user data directory; the portable folder and existing data are kept.
- Development mode uses a folder under Electron userData. Tests can override it with `YANFIELD_PORTABLE_DIR` / `YANFIELD_PORTABLE_MARKER`.

## Scheduled backups

Settings → Data → Scheduled backups supports daily/weekly frequency, run time, keeping 3/7/14/30 files, and Back up now. The app checks once a minute while running. Files are written atomically to `backups/` under the data directory and old files are pruned.

Scheduled backups **exclude API keys**. Use the manual encrypted backup for a complete migration.

## Updates and signing

- `electron-updater` is configured for GitHub Releases at `duxiangli/dsh-yanfield`.
- Packaged builds check ten seconds after startup; Help → Check for updates triggers a manual check. Downloads require user confirmation.
- The repository has no published Release yet, so the update path is not end-to-end verified. Publishing, tagging, and npm releases require an explicit owner decision.
- No code-signing certificate is configured, so Windows packages are unsigned and may trigger SmartScreen. Configure signing and notarization before public distribution.

## Network-restricted environments

Electron and electron-builder download binaries from GitHub by default. For restricted networks, set:

- `ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/`
- `ELECTRON_BUILDER_BINARIES_MIRROR=https://cdn.npmmirror.com/binaries/electron-builder-binaries/`

## Verification checklist

- `npm test`: plugin build, manifest, i18n, backup smoke, full smoke.
- `npm run smoke:standalone`: static shell, novel CRUD, demo provider, cross-site rejection.
- `npm run test:desktop`: Electron runtime, OS encryption, staged backup, single-instance lock, portable migration.
- Wizard and probing: use a mock OpenAI service to verify streaming, tools, non-streaming fallback, and no-tools degradation; scheduled backups verify immediate runs and retention.
- For the packaged app, also use CDP to verify window rendering, second-instance exit, `.yanfield` handoff, and the import dialog.

## License

PolyForm Noncommercial 1.0.0 still applies: personal use, study, modification, and sharing are allowed; commercial use is not. Copyright to the author's manuscripts remains with the author.
