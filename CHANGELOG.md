# Changelog

All notable changes to this project will be documented in this file.

## [0.9.2] - Katla (2026-12-24)

### Added

- Experimental command execution: plugins can run allowlisted binaries on the server. Disabled by default.
- Setup guide for Obsidian Git in the docs.
- `ALLOWED_HOSTS` environment variable: limits the host names Ignis can be reached by.
- `path.win32` shim.

### Fixed

- Changes made to a note outside the browser right after saving it are no longer missed.

### Security

- Malformed requests and WebSocket messages no longer crash the server.
- Scripts in HTML and SVG files opened from a vault can no longer access Ignis.

## [0.9.1] - Katla (2026-12-04)

### Added

- Web viewer and web embeds in notes and Canvas, for sites that allow embedding.
- Browser tab title setting.
- `http` and `https` shims.
- `webContents.sendInputEvent` and spellcheck dictionary shims.

### Changed

- Obsidian pinned at 1.15.1.
- The cross-origin proxy supports streaming responses.
- Requests through the cross-origin proxy are forwarded more accurately.
- `Buffer` shim replaced with the `buffer` package.
- Expanded `events` shim.

### Fixed

- `requestUrl` now works with APIs that require a User-Agent.
- Offline installs with `OBSIDIAN_PACKAGE` no longer need network access.

### Security

- Image and attachment URLs no longer follow a symlink out of the vault.
- The cross-origin proxy's private-address block covers IPv6 addresses.

## [0.9.0] - Katla (2026-11-04)

### Added

- Saving Ignis to the home screen or desktop as a standalone window.
- Browser, mouse, and Android back buttons go back through note history.

### Changed

- Compatibility fixes for Obsidian 1.15.

### Fixed

- Restrictive umask no longer interferes with first startup.
- Renames no longer fail when applied to a file currently being saved.
- Removing a folder removes its contents from the metadata cache.

## [0.8.18] - Karm (2026-10-17)

### Fixed

- Search performance improved when notes are missing from content cache.
- `requestUrl` sends the `contentType` it is given.
- Direct-fetch hosts apply to every plugin request.

### Security

- Request headers, bodies, and URL query strings are no longer written to the browser console.

## [0.8.17] - Karm (2026-10-11)

### Added

- Docs, community, and support links in Ignis settings.
- `fs/promises` shim.

### Changed

- Obsidian pinned at 1.14.4.

### Fixed

- Bottom navigation is no longer cut off on phones.
- The mobile editor toolbar stays above the keyboard.
- Long-pressing text on mobile shows the browser's copy and paste menu.
- Ignis settings tab displays properly on phones.

## [0.8.16] - Karm (2026-10-04)

### Changed

- Opening a note in a new window opens it in a tab.
- Ignore rules are saved as you edit them, and suggestions already covered by a rule are hidden.
- Refresh vault from disk updates the file explorer immediately.
- Improved spacing in list editors, and the save indicator respects reduced motion.

### Fixed

- Edits made while the server is unreachable are no longer reverted when it reconnects.
- With write coalescing on, a file deleted right after saving stays deleted.
- `fs.utimes` works when called right after a write.
- `fs.stat` reports `ctimeMs` correctly.
- Headless Sync status spinner shows a more accurate state.
- Ignis plugin settings tabs no longer go missing from Settings after a reload.
- Enabling an Ignis plugin takes effect on the next reload.
- A vault folder created outside the vault manager loads correctly on its first open.

### Removed

- Demo mode and its `DEMO_*` variables.

## [0.8.15] - Karm (2026-10-01)

### Fixed

- File creation time is preserved.

## [0.8.14] - Karm (2026-09-27)

### Fixed

- Vaults with pop-out windows in their saved layout no longer break on load.
- Zoom handled properly.

## [0.8.13] - Karm (2026-09-25)

### Changed

- Obsidian pinned at 1.13.7.
- `OBSIDIAN_VERSION` and `OBSIDIAN_PACKAGE` only accept the pinned Obsidian version or newer.
- Ignis and Headless Sync settings tabs render without a loading step.
- Settings reopen on the last viewed Ignis tab.

## [0.8.12] - Karm (2026-09-21)

### Fixed

- "Always trust plugins" setting is now applied consistently in fresh browsers.

## [0.8.11] - Karm (2026-09-19)

### Added

- Ignored paths: setting to exclude paths from the file watcher using gitignore patterns.
- `Refresh vault from disk` command.
- Per-vault setting to always trust plugins.
- More comprehensive configuration for Headless Sync.
- Dev flags to suppress write failure notices and force reading view.
- `process` shim.

### Changed

- Vault load speed improved by incremental file events.
- Vaults on unmonitorable file systems are periodically scanned.
- File watcher recovers after a vault folder is remounted.

### Fixed

- Headless Sync sign in made more reliable.
- Headless Sync now syncs all file types by default.
- Headless Sync handles a frozen process better.

## [0.8.10] - Karm (2026-08-20)

### Changed

- Faster boot: the vault file tree is served from a pre-compressed cache, and the client only resyncs metadata when it has changed.
- Vault watchers stop after 10 minutes idle instead of on the last disconnect.
- Improved watcher logs.
- Write coalescing is more robust. Failed saves show error.

### Fixed

- Images and attachments that fail to load are retried.
- Vault rename and remove are more reliable.
- Renaming a vault to an existing name is rejected.
- Websocket properly handles malformed frames.
- `Buffer` handles base64, hex, and latin1 encodings correctly.

## [0.8.9] - Karm (2026-07-30)

### Added

- Open a note via URL with the `?file=` query parameter, Added "as Ignis URL" option under 'Copy path' menu.
- `queryLocalFonts` shim, `crypto.randomUUID` and `crypto.subtle.digest` shims for plain HTTP access.
- Indicator notices for when a save is in-flight and save completion.
- Block input while a note is loading over a slow connection.

### Changed

- Better warning and info when accessing in an insecure context.
- Improved error messages for the proxy providing explanations for why a connection is blocked.
- Updating to a new Obsidian version is now smoother.
- Clipboard support improved over plain HTTP.

### Fixed

- Desktop Node APIs are no longer blocked on mobile
- The vault switcher now functions in mobile mode.
- Vault no longer loads from a stale browser-cached state.
- `fs.utimes` bug fixed.

## [0.8.8] - Karm (2026-07-05)

### Added

- Failed writes are retried in the background, with a status bar item for pending and failed writes.
- A symlink under `VAULT_ROOT` pointing at a directory is discovered as a vault.

### Changed

- Boot prefetch skips plugin asset directories and reads batches in parallel.
- A `chown` that fails on startup (read-only or NFS `root_squash` mounts) logs a warning instead of aborting.
- The "Spellcheck languages" setting is disabled, with a link to the browser's own language settings.

### Fixed

- WebDAV uploads through the cross-origin proxy no longer corrupt; the proxy recomputes `Content-Length` for the request body.

### Security

- `resolveVaultPath` resolves symlinks and confines each access to the vault's real path.

## [0.8.7] - Karm (2026-06-19)

### Added

- Direct-fetch host allowlist: hosts the browser fetches directly instead of through the cross-origin proxy, for CORS-friendly hosts.
- Insecure-context banner: warns when Ignis is served over plain HTTP at a non-localhost origin, where the browser disables crypto and clipboard APIs.

### Changed

- Boot prefetch warms the cache before Obsidian boots; Obsidian's static assets are served immutable.
- WebSocket heartbeat keeps live-sync connections alive through idle proxies, and the client resyncs its cache on reconnect.
- Small writes use `fetch` keepalive to survive page dismissal.

### Fixed

- Missing reads are answered from the cache instead of round-tripping.
- A blocked `window.close()` no longer strands the user on Obsidian's "Saving..." overlay.
- `mkdir`/`rmdir` resolve their path like other filesystem operations.

### Security

- Server error responses no longer include absolute server paths.
- `?workspace=` is validated; zip export skips symlinks; demo-mode vault names and quotas are enforced.

## [0.8.6] - Karm (2026-06-12)

### Added

- `OBSIDIAN_PACKAGE` env var: unpack a pre-placed `.deb`, `.asar.gz`, or `.asar` on first run instead of downloading, for offline or restricted networks.
- `PROXY_ALLOW_PRIVATE_HOSTS` env var: IPs or IPv4 CIDRs the cross-origin proxy may reach despite the private-address block.

### Changed

- `fs.promises.realpath` is answered from the client-side cache; vault load no longer issues one realpath request per folder.

### Fixed

- Sync file reads serve virtual plugin files the same as async reads.

### Security

- Cross-origin proxy rewritten for better security
- Filesystem and vault error responses no longer include absolute server paths.
- Protocol-relative (`//host`) requests route through the proxy guard.
- Vault names are validated on creation; `batch-read` caps the number of paths per request.
- Demo mode: `/api/ext/*` blocked, and several security fixes
- The `ob` CLI is spawned without a shell.
- Dependency bumps clearing npm audit.

## [0.8.5] - Karm (2026-06-07)

### Added

- Server settings panel in the Ignis settings tab.
- `assert`, `constants`, and `stream` shims, plus callback-style `fs` methods and `realpath`.

### Changed

- Write coalescing is now off by default (`WRITE_COALESCE_MS=0`).

### Fixed

- Native menus now stay disabled on platforms where its default is true
- `/app/data` is now created and owned by the runtime user.
- Caddy reverse-proxy example uses the current `basic_auth` directive.

### Security

- Cross-origin proxy rejects requests that resolve to private, loopback, or link-local addresses (SSRF guard).

## [0.8.4] - Karm (2026-06-03)

### Fixed

- Codeblocks calling clipboard APIs no longer causes reccursion error.

### Security

- Hardened same-origin checks, virtual-plugin URL validation, token file permissions, and log line bounds.

## [0.8.3] - Karm (2026-06-01)

### Added

- `WS_ORIGINS` env var to restrict allowed `Origin` headers on WebSocket connections.

### Fixed

- Ignis version is now rendered correctly.
- Tables in editing mode now render correctly in Firefox.

## [0.8.2] - Karm (2026-05-23)

### Fixed

- Various app menus crash when "Use native menus" enabled. Solved by forcing the setting off internally; the on-disk value is preserved across toggles.
- `/api/fs/rename` and `/api/fs/copyFile` reject missing path fields with 400 instead of silently resolving to the vault root.

## [0.8.1] - Karm (2026-05-17)

### Added

- "Available version" indicator in Ignis settings now links to the release page on GitHub.

### Fixed

- Update check no longer reports a new version available when only the SemVer build metadata differs.

## [0.8.0] - Karm (2026-05-16)

### Added

- Demo mode: per-session vaults, auto-cleanup, proxy allowlist, login blocking. See [examples/demo/](https://github.com/Nystik-gh/ignis/tree/main/apps/ignis-server/examples/demo).
- No-op guard in the bridge plugin and headless-sync plugin when loaded outside Ignis.
- "Open workspace in new tab" command now loads the workspace preset rather than the per-tab live state.
- Real digests for `crypto.createHash` (SHA-1/SHA-256/SHA-512/MD5) via `@noble/hashes`.
- `LEGAL.md` with the full EU Software Directive rationale.

### Changed

- Obsidian pinned at 1.12.7.
- Entrypoint downloads `.asar.gz` instead of `.deb`. Smaller image, simpler extraction.
- FS shim path translation moved from the transport layer up to the shim's public surface, so caches and metadata operate only on physical paths.
- Readme cleanup.

### Fixed

- `navigator.vibrate` made conditional. Firefox setups with `dom.vibrator.enabled` off no longer hit a `TypeError`.
- Write coalescer no longer holds HTTP responses open for the full debounce window. Buffered writes return immediately with synthetic mtime/size; only the first/stale writes wait on disk.
- Prefetch race in workspaces-per-tab resolved by the path-translation refactor.

## [0.7.6] - Orm (2026-04-05)

### Changed

- file patching to in-flight injection

## [0.7.5] - Orm (2026-04-05)

### Added

- per tab workspaces
- self-host auth examples
- better documentation

## [0.7.4] - Orm (2026-03-30)

### Added

- guards against running Obsidian sync and headless sync simultaneously

### Changed

- improved status indicator for headless sync

## [0.7.3] - Orm (2026-03-30)

### Added

- status bar indicator for headless sync

## [0.7.2] - Orm (2026-03-29)

### Added

- utils shim

### Fixed

- right sidebar toggle with css overrides
- clipboard functionality

## [0.7.1] - Orm (2026-03-29)

### Added

- Server plugin system
- obsidian-headless integration via server plugin

## [0.6.4] - Slifer (2026-03-24)

### Added

- Context menu items for downloading files and folders

## [0.6.3] - Slifer (2026-03-24)

### Changed

- Use stack fingerprinting to identify caller context for file staging registry

## [0.6.2] - Slifer (2026-03-24)

### Added

- File watcher system with WebSocket-based live sync for external vault changes
- Real-time detection of file create, modify, delete, and rename operations
- Echo guard to suppress events from local operations (prevents feedback loops)
- Automatic reconnection with exponential backoff for WebSocket client

## [0.6.1] - Slifer (2026-03-24)

### Added

- `fetch()` shim that proxies cross-origin requests through `/api/proxy` to bypass CORS restrictions
- Automatic `Origin: app://obsidian.md` header injection for cross-origin requests to match Obsidian desktop app
- User-Agent forwarding from browser to proxy for cross-origin requests

### Fixed

- Obsidian Sync API authentication now works in browser (was blocked by CORS)
- Proxy response headers cleaned to exclude hop-by-hop headers (`content-encoding`, `transfer-encoding`, `content-length`, `connection`)

## [0.6.0] - Slifer (2026-03-23)

### Added

- `zlib` shim using `pako` library for compression/decompression operations (deflate, inflate, gzip, gunzip, etc.)
- File descriptor operations: `fs.open()`, `fs.read()`, `fs.close()`, `fs.fstat()` and sync variants
- `fs.promises.open()` returning FileHandle objects with `stat()`, `read()`, `close()` methods
- `showOpenDialog` electron dialog shim with browser file picker and vault upload
- `showOpenDialogSync` hacky workaround using file staging registry and two-step upload flow
- Enhanced `Buffer` shim with `alloc()`, `allocUnsafe()`, `byteLength()`, and `isEncoding()` methods

### Fixed

- `MessageDialog` modal dismiss error when confirm button clicked
- Dialog shim modal event ordering to prevent null reference errors

## [0.5.0] - Scatha (2026-03-22)

### Added

- Compression middleware (gzip/brotli) for API responses to reduce bandwidth
- Plugin installation prompt system with per-vault trust flags
- Versioning system with cache-busting query parameters on script URLs
- Option to install ignis-bridge plugin to vaults imported at runtime

### Changed

- Auto-creation of default vault now requires `AUTO_CREATE_DEFAULT=true` environment variable
- Script URLs (`ignis-ui.js`, `shim-loader.js`) now include version query params for automatic cache invalidation
- Cache headers: versioned assets cached for 1 year, non-versioned for 5 minutes

### Fixed

- Vault manager not displaying when no vaults exist
- `window.close()` now shows vault manager when no vault is configured

### Removed

- Unused `VAULT_PATH` environment variable fallback logic

## [0.4.0] - Gostir (2026-03-18)

### Added

- Vault management: create, rename, delete vaults
- Last active vault persistence: remembers which vault was open
- Plugin trust preservation: keeps plugin trust status when renaming vaults

### Changed

- Refactored vault operations into shared service

### Fixed

- Issues with dialogs and vault rename operations

---

_Changelog tracking started at version 0.4.0. For earlier versions, please refer to commit history._
