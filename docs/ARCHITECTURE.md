# Architecture

Ignis runs Obsidian in a browser by replacing its Electron backend with a shim layer that routes Node.js and Electron API calls to an Express server over HTTP and WebSocket.

## Contents

- [Overview](#overview)
- [Shim Layer](#shim-layer)
  - [Loading](#loading)
  - [Modules](#modules)
  - [Filesystem](#filesystem)
  - [Transforms](#transforms)
  - [IPC](#ipc)
  - [Cross-origin requests](#cross-origin-requests)
  - [Workspaces in browser tabs](#workspaces-in-browser-tabs)
- [Bridge](#bridge)
- [Vaults](#vaults)
- [Server](#server)
- [Plugins](#plugins)
  - [Obsidian Plugins](#obsidian-plugins)
  - [Ignis Plugins](#ignis-plugins)
  - [Virtual Plugins](#virtual-plugins)

## Overview

```
Browser                          Server
┌──────────────────────┐         ┌──────────────────────┐
│ Obsidian (unmodified)│         │ Express              │
│         ↕            │  HTTP   │   /api/fs/*          │
│ Shim layer           │ <────>  │   /api/vault/*       │
│   fs, electron, etc. │   WS    │   /api/plugins/*     │
│         ↕            │ <────>  │   /api/ext/:plugin/* │
│ Bridge               │         │ Ignis plugins        │
└──────────────────────┘         └──────────────────────┘
                                          ↕
                                    Filesystem (vaults/)
```

The shim layer makes Obsidian think it's running in Electron. The bridge adds Ignis-specific features inside Obsidian.

## Shim Layer

### Loading

The server serves our own index.html. After scanning what scripts Obsidian's own index.html loads, the page loads first the shim loader and Ignis's UI bundle, followed by Obsidian's scripts. The browser caches Obsidian's files indefinitely, invalidating the cache when the Obsidian version changes. Obsidian's files are never modified, neither on disk nor in transit.

Before injecting Obsidian's scripts, the shim loader sets `localStorage.EmulateMobile` based on viewport width (< 600px) so Obsidian boots into its mobile UI on phones and narrow windows. A MutationObserver strips the `emulate-mobile` class Obsidian then adds to `document.body`: the mobile UI is driven by `is-mobile` and `Platform.isMobile`, while `emulate-mobile` only gates plugin requires of Node builtins, so stripping it lets those requires reach the shims without affecting the mobile UI. The loader replaces the module system, then issues a single blocking bootstrap request that returns the vault info, vault list, metadata tree, and Ignis plugin list in one pre-compressed response. The request has to be blocking because Obsidian makes synchronous filesystem calls during page load, before the event loop is running, so the cache has to already be populated.

Immediately after the bootstrap response is applied, the client prefetches file content into the ContentCache (`POST /api/fs/batch-read`), split into two slices. A priority slice (the `.obsidian` root configs plus each plugin's `main.js`, `manifest.json`, and `styles.css`) is awaited before Obsidian's scripts are injected, so Obsidian's synchronous boot reads hit the cache rather than the network. A bulk slice of the remaining text content streams afterward without blocking boot. The boot splash reflects prefetch progress.

### Modules

| Module               | Implementation                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `fs` / `original-fs` | HTTP transport + client-side metadata cache + 50MB LRU content cache. Full surface.             |
| `path`               | path-browserify for POSIX paths. `path.win32` is Node's win32 implementation.                   |
| `url`                | Browser URL API wrapper                                                                         |
| `process`            | Platform/version stubs. When command execution is enabled, each variable set with `EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_<NAME>` is available in `env` as `<NAME>`. |
| `crypto`             | `randomBytes`, `randomUUID`, `scrypt` use Web Crypto. `createHash` produces real digests for SHA-1/SHA-256/SHA-512/MD5 via `@noble/hashes`. On plain HTTP at a non-localhost origin, where the browser withholds Web Crypto, the shim fills the gaps it safely can: `crypto.subtle.digest` via `@noble/hashes`, `randomUUID` built from `getRandomValues`; the remaining `subtle` operations reject and report. The UI shows a once-per-origin insecure-context modal, and blocked API calls raise notices. |
| `electron`           | `ipcRenderer` dispatcher, `webFrame` stubs, `clipboard`, `nativeImage`, `safeStorage` (passthrough, reports unavailable). |
| `@electron/remote`   | Partial: `clipboard`, `shell`, `dialog` (with a sync file picker workaround), `Menu`, `BrowserWindow`, `nativeTheme`, `session`, `systemPreferences`, `screen`, `nativeImage`, `Notification`, `app`. |
| `zlib`               | Sync + callback variants via pako (`deflate`, `inflate`, `gzip`, `gunzip`, raw). Streaming classes (`createGzip` etc.), and Brotli functions throw. |
| `os`                 | Identity stubs (`platform()` returns `"linux"`, `hostname()` returns `"localhost"`, etc.).      |
| `events`             | Standard EventEmitter implementation.                                                           |
| `util`               | Common helpers (`promisify`, `inherits`, type guards).                                          |
| `child_process`      | Functions on the child_process module execute the requested binaries on the server using `/api/exec`. `fork` is not supported and throws an error. If command execution is disabled (default), every function fails with `ENOENT`. |
| `net`                | All classes/functions throw.                                                                    |
| `tty`                | `isatty()` returns false; the stream constructors throw.                                        |
| `worker_threads`     | `Worker` throws; `isMainThread` is true.                                                        |
| `module`             | `createRequire()` returns the shim's `require`; `builtinModules` lists the shimmed modules.     |
| `http` / `https`     | `request()` and `get()` are routed like `fetch`; `createServer` throws. |
| `buffer`             | The `buffer` npm package, also installed as `window.Buffer`. |
| `assert`             | Standard assertions: `assert`, `equal`, `strictEqual`, `deepEqual`, `throws`. |
| `constants`          | File access and mode constants (`F_OK`, `O_RDONLY`, `S_IFMT`, etc.) for the reported Linux platform. |
| `stream`             | Base classes (`Stream`, `Readable`, `Writable`, `Duplex`, `Transform`, `PassThrough`) extending EventEmitter. Data-flow methods warn and do nothing. |

Electron's `<webview>` is implemented as a sandboxed `<iframe>`.

Unknown modules return an empty proxy and log a warning, except `btime`, `get-fonts`, and `vibrancy-win`, which throw `Cannot find module`. The `node:` prefix is stripped. The shim exposes two console helpers, `window.__shimLog()` (everything that has been accessed) and `window.__shimMisses()` (accessed-but-missing properties).

### Filesystem

Two caches on the client side. The **MetadataCache** holds `{ type, size, mtime, ctime }` for every entry, populated from the bootstrap response. Sync filesystem calls (`existsSync`, `statSync`, `readdirSync`) read from it and never hit the network. The **ContentCache** is a 50 MB LRU of file bytes, populated lazily on first read and warmed by the indexer pre-fetch on cold start. An async read that misses on a text file also triggers a read-ahead: one batch of other uncached notes, the missed note's folder first. Later reads of those notes wait for that batch instead of making their own requests, and a batch that would not fit in the cache's free room is skipped. Both caches are kept current by WebSocket watcher events: writes from another tab or external changes on disk invalidate or update the relevant entries within a second. Until the server confirms a write, watcher events, resyncs, and server reads do not overwrite the cached entries for that file, and the ContentCache does not evict the written content.

Reads not satisfied by ContentCache go through the transport layer to `/api/fs/readFile`. Sync calls use synchronous XHR to keep Obsidian's pre-boot module code working. Async calls use fetch. The transport handles vault id injection, base64 encoding for binary files, and mapping HTTP error codes back to Node errno values (`ENOENT`, `EEXIST`, `ENOTDIR`).

Writes go through a server-side write coalescer (`packages/server-core/src/write-coalescer.js`). The coalescer keeps track of pending writes in a serialized queue per path. Removing or replacing a path waits for any write already on its way to disk. If the removal or replacement succeeds, buffered writes to that path are dropped. Reading a path with pending writes returns the newest pending content, so clients never see stale data.

For slow filesystems like rclone FUSE mounts, a coalesce window can be used to debounce writes. The window is set with `WRITE_COALESCE_MS` or the 'Write coalesce window' setting, and is off at the default of `0`. With a window set, the first write to a path goes to disk immediately, and later writes within the window are buffered and flushed when the debounce timer fires. The timer resets on each write. Buffered writes return to the HTTP client immediately with synthetic metadata so connection-pool starvation on rapid-fire writes (e.g. `workspace.json` autosaves) doesn't stall unrelated reads. A successful flush updates the cached metadata tree. A flush that fails is retried with backoff; when retries are exhausted the buffer is dropped and a give-up event goes out over the WebSocket. All pending writes are flushed on graceful shutdown.

A write that fails at the transport is queued per path and retried in the background with backoff, so a transient network or server error does not lose the write. The queue drains immediately when the tab is hidden or the page unloads. A dirty-state store tracks which paths have writes still pending and which have exhausted their retries and failed. This state is exposed to other client components.

### Transforms

The shim has a transforms registry (`packages/shim/src/fs/transforms.js`) for hooks applied at the public shim surface, before caches or transport see the path. Three hook types:

- **Path resolvers** map a logical path to a physical path. Resolvers are registered with a path predicate, and the first one that matches handles the path.
- **Read transforms** post-process bytes returned by a read (cache hit or transport miss).
- **Write transforms** pre-process bytes before a write hits the cache or transport.

A read or write transform is registered under an exact path or a path predicate. All transforms that match a path run in the order they were registered.

All hooks are synchronous. They fire once at the shim entry; downstream layers (content cache, metadata cache, transport) operate only on resolved physical paths and as-stored bytes. This keeps cache keys coherent with what transport actually reads and writes, so prefetch and on-demand fetches share the same cache slot.

### IPC

Electron's `ipcRenderer` is the renderer's channel to the main process for things only that process can do: looking up the active vault, opening a new vault window, performing cross-origin requests, printing to PDF. Ignis has no main process, so the shim is an in-process router that returns values for sync calls and fires side effects for async ones.

Sync channels covered include `vault`, `version`, `vault-list`, `vault-open`, `vault-remove`, `file-url`, `starter`, and `help`. Each maps to a handler that returns immediately. Async channels: `request-url` is routed to the CORS proxy (or fetched directly when the host is on the direct-fetch allowlist), `print-to-pdf` triggers a hidden popup iframe, `context-menu` replies on the next tick. The standard `on`/`once`/`removeListener` interface works as it would in Electron.

### Cross-origin requests

Obsidian on the desktop can make arbitrary cross-origin HTTP requests because it runs as an Electron app rather than a sandboxed browser context. In a browser tab, the same requests would be blocked by CORS or rejected by the same-origin policy. Plugin installs from GitHub, theme asset downloads, calls to third-party APIs: all of it assumes cross-origin is available.

The shim handles this transparently. `window.fetch` and `requestUrl` are intercepted. Same-origin requests pass through unchanged, as do requests to hosts on the user-configured direct-fetch allowlist, which the browser fetches directly subject to its own CORS enforcement. All other cross-origin requests are POSTed to `/api/proxy`, which performs the outbound call from the server. The `http` and `https` modules send their requests the same way. Requests through the proxy are sent with the identifying headers desktop Obsidian would send for the same call, such as its User-Agent. `fetch` and the `http` modules receive the response body as a stream, as sent by the upstream server. `requestUrl` receives the full response, base64-encoded to preserve binary content through the JSON encoding and decoding.

Browsers only allow six HTTP/1.1 connections per server. The proxy requests are allowed to take up four connections and two are left reserved for Ignis operations. Having Ignis open in multiple tabs may still saturate all 6 connections.

The proxy rejects requests whose hostname resolves to a private, loopback, or link-local address (SSRF guard) unless that address is listed in `PROXY_ALLOW_PRIVATE_HOSTS`. Redirects are followed on the server one hop at a time so every hop passes the same check. Outbound access is governed by `proxyMode`: `any` (the default) reaches any public host, `allowlist` restricts to a configured host list, and `disabled` blocks all proxying. Under the default `any`, the proxy is an open relay to public hosts, which is one of the reasons the server needs to be behind authentication when exposed to the internet.

### Workspaces in browser tabs

Obsidian's Workspaces core plugin lets you save a window layout under a name. Ignis adds a `?workspace=<name>` URL parameter that binds a tab to a specific layout. The bridge plugin's "Open workspace in new tab" command opens the picked workspace in a fresh tab.

The implementation uses all three transforms (above): a path resolver redirects `.obsidian/workspace.json` to `.obsidian/workspace.<name>.json` so each tab has its own state file; a read transform overrides the `active` field on `workspaces.json` so the current tab's menu shows its own workspace as selected; a write transform keeps the canonical `active` value stable on disk so concurrent tabs don't clobber each other.

Two tabs in the same workspace share the same state file and stay in sync through the file watcher. Two tabs in different workspaces hold independent layout state.

## Bridge

Ignis's built-in integration with the Obsidian UI. It subclasses Obsidian's `Plugin` to get convenient hooks (commands, ribbon icons, status bar items, settings tabs, workspace events), but it is not a plugin in the managed sense: it isn't discovered, toggled, enabled per vault, or installed into `.obsidian/plugins/`. It's bundled into `shim-loader.js` (source in `packages/bridge/`), instantiated directly by the shim loader after Obsidian boots, and always on.

The bridge contributes:

- **File actions**: a ribbon icon for uploading files into the current folder, and right-click menu items: Download (single file), Download as ZIP (folder), Upload file (folder), and "as Ignis URL" (copies a `?vault=&file=` link to the note).
- **Commands**: `Open workspace in new tab`, and `Refresh vault from disk`, which reconciles the whole vault against disk, ignored paths included.
- **Status bar item**: a dot showing connection state (color, from the WebSocket) and write state (a pulse while writes are pending or retrying), with a sticky failure Notice offering Retry when writes give up.
- **Tab title**: sets the browser tab's title to the open note's name, the vault name, or both, configurable in Ignis's settings (`tab-title.js`).
- **Loading gate**: patches `MarkdownView.onLoadFile` so a note whose content is still loading stays in reading mode with a loading indicator and blocked input, restoring the prior editing mode when the read settles (`loading-gate.js`, `view-mode.js`).
- **Image retry**: an `<img>` pointed at `/vault-files/` that fails to load is re-requested a few times with backoff and cache busting. (`image-retry.js`).
- **Save notices**: a "Saving..." Notice when a save takes more than a couple of seconds, changing to "Saved" when it finishes, and an error Notice when a write gives up; config-file writes get no saving notice (`notices/save-notice.js`, `notices/write-giveup-notice.js`).
- **Runtime warnings**: listens for the shim's `ignis:insecure-api` and `ignis:proxy-blocked` events and shows a Notice for each, rate limited so retry loops don't spam. For a blocked proxy connection the Notice has a Details button that opens a modal explaining how to unblock it (`notices/insecure-api-notice.js`, `notices/proxy-block-notice.js`). The Ignis settings tab also shows a warning when the connection is insecure.
- **Settings injection**: monkey-patches `app.setting.onOpen` to add Ignis' settings tabs in their own "Ignis" sidebar group. Each enabled Ignis plugin's companion is pulled into a separate "Ignis Core Plugins" sidebar group.
- **Dev flags**: two server flags, delivered with the bootstrap, for vaults on a read-only mount. `DEV_FORCE_READING_VIEW` pins every markdown view to reading mode (`reading-lock.js`); `DEV_SUPPRESS_WRITE_FAILURES` disables write failure notices.

## Vaults

Any subdirectory under the vault root is treated as a vault. The active vault is selected via a `?vault=` URL parameter. Without the queryparam, the last active vault is loaded (from `localStorage.last-vault`), or the first discovered.

## Server

An Express server that handles filesystem operations, vault management, static file serving, and plugin route dispatch.

**Route groups:**
- `/api/fs/*` - filesystem operations (read, write, stat, tree, mkdir, batch-read, download, download-zip, etc.). `/tree` returns the whole vault's metadata tree from the bootstrap cache with an ETag, answering 304 on `If-None-Match`.
- `/api/vault/*` - vault CRUD, config, and manual refresh.
- `/api/bootstrap` - one-shot cold-start endpoint; returns vault info + list + metadata tree + plugin list as a single pre-compressed response, cached per vault, kept current by watcher and route events, and rebuilt in the background when found stale.
- `/api/proxy` - cross-origin HTTP proxy used by the fetch, requestUrl, and http shims.
- `/api/exec` - executes a binary on the server for the `child_process` shim and returns its output once it exits. Only allowlisted binaries are executed, and the working directory must be inside the vault. Returns 403 if command execution is disabled.
- `/api/version` - Ignis version (SemVer), per-build identifier, and pinned Obsidian version.
- `/api/settings/*` - read and update the runtime server settings, the ones in Ignis's settings tabs.
- `/api/plugins/*` - Ignis plugin management (list, enable, disable). __WIP__
- `/api/ext/:pluginId/*` - routes registered by individual Ignis plugins.
- `/vault-files/<vaultId>/<path>` - static file serving rooted at a vault, used by Obsidian for image/attachment resource URLs. Paths that lead outside the vault, including through a symlink, are refused.

**WebSocket:** A file watcher monitors vault directories and pushes change events to connected clients, keeping the client-side metadata and content caches in sync. A vault's watcher starts when the first client connects and is shared by every client on that vault, so a reload picks up the running watcher; it stops 10 minutes after the last listener goes away. An echo guard suppresses events caused by the same client's recent writes so they don't bounce back. A ping/pong heartbeat keeps connections alive through idle-timeout proxies and terminates any that stop responding. On every socket open, first connect included, the client resyncs its metadata cache from `/api/fs/tree`, conditioned on the tree ETag so an unchanged tree answers 304. That recovers file events missed while the socket was down, and the same resync runs when the server rebuilds the vault's tree. Paths matched by the ignore rules are not watched. The watcher also relays plugin-defined message types (e.g. headless-sync status broadcasts).

**SSE fallback:** When a proxy or gateway refuses `Upgrade: websocket`, the client switches to a downstream-only Server-Sent Events stream at `GET /api/events?vault=` after the socket closes without ever opening. WebSocket and SSE register through the same transport interface in `packages/server-core/src/ws.js`, so watcher events, broadcasts, channel gating, and the vault resync on open behave identically. The WebSocket retry behaviour is unchanged, and SSE carries no upstream messages. To avoid exhausting the HTTP/1.1 per-origin connection limit, tabs share one stream via BroadcastChannel and a localStorage leader lease: the leader tab holds the EventSource and relays events and open notifications to followers.

**Vault mutations:** renaming or removing a vault stops that vault's watcher first (`apps/ignis-server/server/vault/lifecycle.js`). If the mutation throws, the vault list is refreshed, the watcher is restarted, and that vault's sockets are closed.

## Plugins

Aside from the built-in [Bridge](#bridge), three kinds of plugin exist in Ignis, distinguished by who loads them and where they run.

### Obsidian Plugins

Standard community and core Obsidian plugins. Obsidian evals plugin code with its own require that checks its internal module map first, then falls back to the window-level require, which Ignis replaces with the shim. Plugins that use the filesystem, path utilities, or crypto get shim implementations transparently. Plugins that need raw sockets or native addons load but throw on first use; the error message names the missing API. Plugins that use `child_process` can execute binaries on the server if command execution is enabled. Command execution calls fail with `ENOENT` when the feature is disabled.

### Ignis Plugins

A plugin system for extending the server. Still early, the core lifecycle works but the API surface is minimal and likely to change.

An Ignis plugin is a Node.js package under `apps/ignis-server/server/plugins/<name>/` that exports an id, name, and a `register` function. On load it receives a context object with access to config, the WebSocket server, a file watcher, an Express router, a logger, and a persistent data directory. Plugins are enabled and disabled per vault, with state persisted in `data/plugin-config.json`. When enabled, a plugin's Express router is mounted at `/api/ext/<pluginId>/`.

An Ignis plugin can optionally ship a **virtual plugin** (see below): an Obsidian-side companion that provides the in-app UI. The Ignis plugin handles server logic and routes; the virtual plugin runs in the browser.

The one Ignis plugin currently in the repo is **headless-sync** (`apps/ignis-server/server/plugins/headless-sync/`). It wraps the [obsidian-headless](https://github.com/obsidianmd/obsidian-headless) CLI (`ob`) and runs `ob sync --continuous` as a per-vault child process under a per-vault sync configuration. Process state (running/stopped/error, pid, last activity, recent log lines) is broadcast to subscribed clients over a WebSocket channel.

### Virtual Plugins

The client-side companion of an Ignis plugin: a standard Obsidian plugin (a `manifest.json` plus a bundled script) that Ignis loads in the browser rather than installing to disk. The virtual-plugin-loader (`packages/shim/src/virtual-plugin-loader.js`) fetches the bundle from the server, evals it, instantiates the plugin class against the live `app`. Loaded instances are tracked in `window.__ignis.plugins` and can be toggled per vault. Nothing is ever written to `.obsidian/plugins/`.

headless-sync's companion (`ignis-headless-sync`) adds a status bar item, a settings tab with the sync controls, configuration, and log, and a core-sync guard that hides Obsidian's own Sync setting from `core-plugins.json` reads while headless sync is active for that vault, so a different device syncing the "Active core plugins list" can't accidentally re-enable it.
