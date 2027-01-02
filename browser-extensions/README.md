# BloodFlow Capture — the browser extension

A Manifest V3 extension that finds what a page can download and hands it to BloodFlow on the same
machine. It is the browser half of the application in `blood/`, and it looks like it: the same
squircle arterial-droplet emblem, the same Light / System / Dark setting resolved the same way, the
same hairline borders and tabular counters.

> **Status: the extension is complete, and the daemon it talks to now exists for two of its three
> transports.** `blood/bloodflow/bridge` speaks the protocol in
> [`docs/pairing-protocol.md`](docs/pairing-protocol.md) over **native messaging** and **loopback HTTP**;
> the WebSocket transport (`ws://127.0.0.1:47822`) is not implemented, and the extension falls through to
> HTTP as the protocol says. The daemon accepts, validates, remembers (bounded at 64 batches) and
> acknowledges a hand-off; it does not start a download yet, so the queue is not wired to the download
> engine. Without a daemon the extension reports **Offline / Queueing** and holds hand-offs in memory.
> Nothing here claims an end-to-end transfer that has not run, and
> [`../blood/docs/phase2-bridge.md`](../blood/docs/phase2-bridge.md) records exactly what the daemon does
> and does not do.

## Look at it without installing anything

```sh
python3 -m http.server 8080 --directory browser-extensions
# then open http://localhost:8080/preview/
```

`preview/index.html` loads the real popup (three times: light, dark, offline) and the real settings
page against `shared/mock-ipc.js`, which stands in for `chrome.*`. Every surface renders a small
**Preview** pill when it is running on the mock.

## Layout

```
browser-extensions/
├── manifest.json              MV3: permissions, optional host access, action, worker, options
├── background/
│   ├── service-worker.js      the router: the only owner of state
│   ├── capture.js             the capture store: one list, one de-duplication rule, one bound
│   ├── bridge.js              native messaging → WebSocket → HTTP, plus the offline queue
│   └── intercept.js           webRequest + downloads: observation only, never interference
├── content/
│   ├── scanner.js             the DOM scan: links, media, sources, embeds, canvas exports, streams
│   └── overlay.js             the optional page pill ("14 streams · Send to BloodFlow")
├── popup/                     the 400px surface
├── options/                   settings, appearance, interception rules, privacy
├── shared/
│   ├── theme.css              every colour, in three appearances
│   ├── theme.js               Light / System / Dark resolution, storage and media-query sync
│   ├── categories.js          what a thing is — the one classifier the whole extension shares
│   ├── format.js              sizes, speeds, counts, relative time
│   ├── icons.js               the 1.5px-stroke icon set, on a 24-unit grid
│   ├── protocol.js            the message vocabulary the four surfaces share
│   ├── storage.js             settings, their defaults, the pairing record
│   └── mock-ipc.js            the fixture adapter used by the preview and the tests
├── icons/                     five toolbar states × four sizes, drawn by `icons/generate.py`
├── docs/pairing-protocol.md   the contract the daemon has to meet
└── test/                      `node --test` over the parts that are pure functions
```

## Design parity

The palettes are the desktop's, value for value (`blood/bloodflow/ui/src/theme.blood`): warm-white
canvas `#f8f8fa` and white panels in light, `#101014` and `#19191f` in dark, the same text and border
ramps, and the same `1px` hairline. The accent is the one deliberate difference, taken from the brand
sheet for the web rather than the app's `#d92d3e`: `#c81e1e` in light, `#dc2626` in dark with
`#ef4444` for the dark hover — a 400px popup sits next to browser chrome, not next to the app's own
canvas.

`System` is not a third theme. `shared/theme.js` resolves it — from `prefers-color-scheme`, or from
the appearance the daemon reports — into the same two palettes the app has, which is exactly
`Preference.resolve` in `bloodflow.ui.theme`.

## What it captures

| source | what it sees |
| --- | --- |
| DOM scan | `<a>`, `<area>`, `<source>`, `<video>`, `<audio>`, `<picture>` (largest `srcset` entry), `<embed>`, `<object>`, `rel="alternate"`/`enclosure`, `<track>`, canvas export hooks, `blob:` players |
| Shapes | `.m3u8` / `.mpd` manifests and segments, `.tar.gz` / `.zip` / `.7z` / `.iso` / `.dmg` / `.AppImage` / `.blp`, datasets, documents |
| Response headers | `Content-Type` (bulk binary MIME) and `Content-Disposition: attachment`, with `Content-Length` as the size |
| Browser downloads | `chrome.downloads.onCreated` — the strongest signal there is |
| Right-click | link, page ("grab everything") and selection |

De-duplication is `dedupeKey(url)`: fragments dropped, `utm_*`/`gclid`/`fbclid` dropped, every other
query parameter kept — `?id=1` and `?id=2` are different downloads. Identity is that key plus the
filename, so two `download.php?id=` responses stay separate.

## What it never does

- Never reads, stores or logs a cookie value, an `Authorization` header, or a page body. Header
  *names* are recorded; the two values that make a signed URL work (`referer`) travel in memory at
  hand-off time and are never written to storage.
- Never blocks, redirects, cancels or rewrites a request. Manifest V3 removed blocking `webRequest`
  for ordinary extensions, and this design does not want it: a download manager that can rewrite
  traffic is a different product.
- Never captures before being asked. Interception is off by default, host access is
  `optional_host_permissions` requested explicitly, and the content script is registered only after
  both.
- Never sends anything off the machine. There is no configurable host — only a port and a path on
  loopback, or the OS channel native messaging uses.

## Permissions, and why each one

| permission | why |
| --- | --- |
| `storage` | settings, the capture list, the pairing record |
| `activeTab` | scan the tab the person opened the popup on, without standing host access |
| `scripting` | inject the scanner on that tab, and register it for allowed sites |
| `downloads` | observe browser downloads; the extension never calls `downloads.download` |
| `webRequest` | read two response headers, observationally |
| `contextMenus` | the three right-click actions |
| `nativeMessaging` | the primary bridge to the daemon |
| `alarms` | one reconnection alarm with backoff, so the worker is not a polling loop |
| `optional_host_permissions` | `*://*/*`, requested only when interception is turned on |

## Build and validate

```sh
python3 browser-extensions/build.py --check                            # manifest, sources, icons
python3 browser-extensions/build.py --output dist/browser-extensions   # chrome/, edge/, firefox/
node --test "browser-extensions/test/*.test.mjs"                       # 25 tests over the pure modules
python3 browser-extensions/icons/generate.py --check                   # 20 toolbar icons present

# the two surfaces, rendered without a browser (jsdom is not a dependency of this repository)
npm install --prefix /tmp/domcheck jsdom
BLOODFLOW_JSDOM=/tmp/domcheck/node_modules/jsdom \
  node --test --test-force-exit "browser-extensions/test/*.mjs"
```

The DOM check proves the popup and the settings page render against the mock — brand mark drawn, six
category chips, five fixture targets, a sparkline path, the seeded appearance applied. It proves
nothing about a pixel, which is why the preview above exists.

The build refuses a source that logs to the console, captures header values, or declares a permission
the README does not explain, so the privacy section above is enforced rather than promised.

## Install (unpacked)

1. `chrome://extensions` → **Developer mode** → **Load unpacked** → this folder.
2. Open the popup, then **Settings → Grant site access** if you want interception.
3. Install the native host manifest from `docs/pairing-protocol.md` once the daemon exists.

Firefox: `build.py --output …` writes a `firefox/` directory whose manifest uses `background.scripts`
and `browser_specific_settings`; load it from `about:debugging#/runtime/this-firefox`.
