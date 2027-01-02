<div align="center">

<img src="assets/icons/bloodflow-app-icon.png" alt="BloodFlow application icon" width="116">

<h1>BloodFlow</h1>

<p><strong>A native download manager for Windows, macOS and Linux.</strong></p>

<p>Real transfers, honest progress, and downloads that survive an interruption — written in Blood,
with no browser engine in the middle.</p>

<p>
  <a href="blood/docs/README.md"><img src="https://img.shields.io/badge/docs-Read_the_docs-D92D3E?style=flat-square&labelColor=101014" alt="Read the docs"></a>
  <a href="https://github.com/anilreddy/BloodFlow"><img src="https://img.shields.io/github/stars/anilreddy/BloodFlow?style=flat-square&labelColor=101014&color=D92D3E" alt="Star on GitHub"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/contributing-Get_involved-D92D3E?style=flat-square&labelColor=101014" alt="Contribute"></a>
</p>

[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-D92D3E?style=flat-square&labelColor=101014)](#platform-support)
[![Language](https://img.shields.io/badge/language-Blood-D92D3E?style=flat-square&labelColor=101014)](blood/workspace.blood)
[![License](https://img.shields.io/badge/license-GPL--3.0--or--later-D92D3E?style=flat-square&labelColor=101014)](#license)
[![Blood foundation](https://github.com/anilreddy/BloodFlow/actions/workflows/blood-ci.yml/badge.svg?branch=blood)](https://github.com/anilreddy/BloodFlow/actions/workflows/blood-ci.yml)

**Pre-release. No build has been published, and nothing is downloadable yet.** The first release is
gated on verified transfers and real platform packages — see the
[release plan](blood/docs/bloodflow-release-plan.md).

<img src="blood/docs/assets/bloodflow-ui.png" alt="Concept preview of the BloodFlow window: sidebar, download list and flow telemetry" width="1180">

<p><em>Concept preview — a design mockup of where the interface is headed, not a screenshot of the current build.</em></p>

</div>

---

## What BloodFlow is

BloodFlow is a download manager for the desktop: it takes a link, fetches the file, reports honestly
what happened to it, and leaves what it already wrote in a state it can describe. It is written in
[Blood](https://github.com/anomalyco/blood) and is meant to ship as a native application on Windows,
macOS and Linux — no Electron frame, no browser engine in the middle.

It exists because the download manager is a piece of software people leave running for hours, and
that is a bad place for a progress bar that lies. The objectives follow from that:

- **Honest reporting.** A percentage is shown only when the server stated a length. A speed is shown
  only when it was measured. A failure is a stated reason with a code, not a spinner that stops.
- **Nothing lost on interruption.** Bytes are written to a staging file, flushed, and published by a
  single rename only once the length on disk matches what was promised.
- **Immediate interface.** The model the window draws is a pure value with no I/O in its path, so a
  keystroke, a filter or a sort costs an allocation and a comparison, not a disk call.
- **Local by default.** Downloads, history and settings stay on the machine. There is no telemetry
  and no account.

The cross-platform ambition is stated carefully, because it is the part that is least finished: the
same code is compiled and tested on all three operating systems today, but a *desktop application*
needs a window, and a window needs a renderer this project does not have yet
([why](blood/docs/phase1-desktop-ui-feasibility.md)).

### Implemented, and planned

| Area | State |
| --- | --- |
| HTTP downloads, one connection per transfer, streamed to a real file | **Implemented and tested** |
| Ranges, `Content-Range` validation, recovery after an interruption | **Implemented and tested** at the transfer layer (not yet wired into the queue) |
| Queue admission, pause, resume, cancel, remove, clear-completed | **Implemented and tested** as a model |
| Progress accounting (received / written / expected) | **Implemented and tested** |
| Design system: 17 colour roles × 2 appearances, spacing, type, motion | **Implemented and tested** |
| Settings, shortcuts, notifications, hover/press/focus states | **Implemented and tested** as models |
| A window, an event loop, a renderer | **Not implemented** |
| HTTPS / TLS | **Refused on purpose** — `tls_unavailable` |
| BitTorrent | **Planned.** The protocol is recognised; no transfer code exists |
| Multi-connection / segmented transfer | **Not implemented** — the capability flag is `false` |
| Installers, packages, auto-update | **Not implemented** |
| The browser extension | **Built and validated** (MV3, preview + 27 tests) against a Blood bridge daemon (`bloodflow.bridge`) that speaks native messaging and loopback HTTP |

## Features

### Download management

A URL is validated into the three things a `GET` needs — authority, request target and `Host` — and
refused with a reason when it is not `http` or `https`, names no host, names port 0, or names no
usable file. The destination is checked with the same rules: a file name that would escape its
directory is refused before a socket is opened, rather than sanitised into something surprising. The
file is named by the caller when they say so, by the URL's last segment when that segment is a plain
leaf, and otherwise the download is refused rather than given an invented name.

### The queue

A controller holds the entries, decides which one may start, and runs at most `max_concurrent`
downloads at a time (five by default). Admission is first-in, first-out: the next entry to start is the
earliest one still queued, and only when a slot is free. Starting an entry calls into the real engine;
completing it hands the finished exchange back for publication. Every operation returns a new
controller instead of mutating one, which is what makes the queue testable without a renderer and what
lets the interaction layer hold a stable value while the queue moves on.

There is **no priority scheduling** in this queue: entries carry the order they were accepted in, not a
weight, and reordering is not implemented. That is a small omission rather than a hidden one — the
interface can show queue position because the order is a value.

### Progress, speed and statistics

Progress is counted in bytes the *storage* accepted, not bytes the socket delivered — the two differ
while a chunk is in flight, and the difference is exactly what a partial file is. A total is shown
only when the response framed one. Throughput is computed from measurements, so a row shows a speed
when one exists and an empty state when it does not; nothing is extrapolated into a number that looks
plausible. Byte counts, counts by section and completion totals are all values the tests assert.

### Pause, resume and recovery

Pause applies to a queued entry: it stops being eligible to start, and resume puts it back in order —
including an entry that failed, which is re-queued rather than retried behind your back. Ranges and
offset validation are implemented and tested at the transfer layer, so an exchange that was cut short
leaves a staging file plus a recovery record that describes it.

Two limits belong here rather than in a footnote. First, the queue is not yet wired to the resumable
pair: a failed row asks for the whole file again, because resuming is a capability the queue has not
adopted. Second, pausing cannot interrupt a transfer that is already running — the body loop has no
cancel hook — and no test kills a process mid-download and continues it in another, which is why the
`durable_recovery` capability flag stays `false`.

### Cancellation

`cancel` removes an entry and deletes its staging file and recovery record when the policy says so,
reporting whether anything was discarded. It is the queue's act, not the engine's: an exchange already
inside `finish` cannot be interrupted, so a cancelled row is simply gone and the answer that arrives
afterwards is recorded nowhere. Removing a download from the list never deletes a file that was already
published — those are two separate decisions, and the second one is yours.

### Errors and recovery

Every failure has a phase, an outcome, a code and a message: a network error, a protocol error, a
redirect (reported with its location, not followed), an HTTP status, or a filesystem error. The
interface renders the reason and a next action, not a generic failure. Redirects, retries and
back-off are caller policy by design — the engine returns a value and does not invent a loop.

### Multiple connections

Not implemented, and not half-implemented. The provider's capability set declares
`segmented_transfer: false` and the configuration value for segments is stored but unused. There is no
partial-range scheduler to mislead a caller and no second engine behind the first.

### Torrents

Planned. The protocol enum recognises `magnet:` and `bittorrent:` URIs so a link is classified
correctly, and the capability set reports `bittorrent: false`; there is no peer protocol, no DHT, no
announce logic in this tree. The retired Rust application had BitTorrent v1 over a backported
`librqbit`; that implementation is archived and is not a dependency of the active one
([what was archived](LEGACY-RUST.md)).

### Light and dark appearance

One palette, two appearances, resolved through a single role enum so a component asks for "secondary
text" rather than a hex string: canvas, surface, raised surface, three text weights, accent, hover,
pressed, tint, success, warning, danger and focus. Every text pair is held to a 4.5:1 contrast floor
and every mark to 3:1, asserted inside CI with integer arithmetic rather than admired in a design file.
A generated [colour sheet](blood/docs/bloodflow-theme-preview.html) shows both appearances and the
measured ratios; it is labelled as a colour sheet because it is not a screenshot.

### The native desktop experience

The application layer exists as tested models: preferences that are parsed and validated before they
are applied, keyboard bindings per platform that avoid the shortcuts a desktop already owns,
notification decisions (which event is worth telling someone about, and when it is not), and a
hover/press/focus/disabled/loading state machine. What does not exist is the window that would draw
any of it.

### Motion and interaction

Motion is part of the design system, not an afterthought: named durations for hover, press, release,
focus, completion and theme change, and every one of them collapses to 0 ms when the platform asks for
reduced motion. The interaction layer computes the transition (which phase, which duration, what
changes) and returns it as a value; a renderer would draw it, and a test asserts it. No animation has
been rendered, because nothing has a surface to animate on.

## Technology and architecture

### Blood, and the version

Blood is the active implementation language. `blood/workspace.blood` pins exactly one compiler
release — `toolchain: "0.0.30"` — and declares no fetched packages: only workspace members are
dependencies. That has a visible consequence for the product (it is why there is no TLS stack yet) and
a good one for review (every line that runs is in this repository).

Rust is the **legacy** implementation. It built the retired NEXUS betas, it is archived in place under
[`crates/`](crates), and no workflow compiles it. See [`LEGACY-RUST.md`](LEGACY-RUST.md).

### The name, and where it is written down

| | Value |
| --- | --- |
| Product | `BloodFlow Download Manager` |
| Display and window title | `BloodFlow` |
| Executable | `bloodflow` |
| Application identifier | `io.github.anilreddy.bloodflow` — reverse-domain of this repository, not a domain the project does not own |
| Packages | `bloodflow.core`, `bloodflow.ui`, `bloodflow.download`, … one per responsibility, in `blood/bloodflow/` |
| Configuration overrides | `BLOODFLOW_*`, and the `NEXUS_*` spelling it replaced is still read |
| Release archive | `BloodFlow-<version>-<platform>-<arch>.<ext>` |

Every one of those strings is produced by `blood/bloodflow/ui/src/product.blood` and asserted by
`product_tests.blood`; nothing spells the product name a second time. The names the rename
deliberately left readable — a data directory, a database file, an old variable — are listed in the
same file, with the reason beside each one, so that renaming one is a decision with a migration
rather than a find-and-replace. The full mapping is in
[bloodflow-identity.md](blood/docs/bloodflow-identity.md).

### How the pieces fit

Twenty-three Blood packages, each with one responsibility and an explicit capability list. Contracts
declare nothing and are pure; only the packages that touch the outside world ask for a capability.

| Layer | Packages | Responsibility |
| --- | --- | --- |
| Leaves | `bloodflow.core`, `bloodflow.ui` | Domain types and validation, and the presentation contracts. No dependency and no capability at all. |
| Configuration | `bloodflow.config` | The configuration tree: types, defaults, range rules and the `BLOODFLOW_*` overrides. Depends only on `core`, for the limits it validates against; no capability. |
| Contracts | `bloodflow.engine`, `bloodflow.http`, `bloodflow.transport`, `bloodflow.storage` | The engine, request, transport and storage service contracts, over the leaves. No capability. |
| Transport | `bloodflow.net`, `bloodflow.wire` | One linear TCP connection with name resolution; HTTP/1.1 response parsing with its four framings and a bounded streaming body. |
| Storage | `bloodflow.disk` | Real files: the path rule, the staging file, `fsync`, and publish-by-rename. |
| Transfer | `bloodflow.download` | The executed download: URL and destination rules, the `GET`, ranges, resume and the error vocabulary. |
| Simulation | `bloodflow.pipeline` | The same pipeline over a fixture transport and in-memory storage, so the whole flow is testable deterministically. |
| Application | `bloodflow.desktop` | The queue in front of the real engine, settings, shortcuts, notifications, and interaction state. Its loopback code is a test listener, not a server. |
| Interface | `bloodflow.ui` | Tokens, themes, metrics, navigation, the row model, search and order, responsive layout, and the loading/empty/error rule. |
| Window foundation | `bloodflow.window`, `bloodflow.windowhost` | The window lifecycle as a state machine, the frame pump with its two budgets, input intents with the focus gate, display scaling, and the bounded draw list — plus the program that executes them on every runner. No window opens anywhere: the toolkit is a fetched `[ffi]` package this workspace cannot adopt. |
| Rendering | `bloodflow.render`, `bloodflow.raster`, `bloodflow.plates` | The paint list, the glass layers and damage tracking as geometry; a CPU reference backend that evaluates a paint list into pixels and encodes a PNG; and the program that renders the design's screens to files. No GPU, no blur, no shadow, no font — the text is greeked and the plates say so. |
| Programs and proofs | `bloodflow.app`, `bloodflow.conformance`, `bloodflow.session`, `bloodflow.runtime`, `bloodflow.audit` | The bootstrap program, the deterministic end-to-end program, configuration and the event bus, and the capability proofs. |

### The download path

One transfer, end to end, is the shape the tests exercise:

```
controller.start(id)
   └─ bloodflow.download.begin  validate the URL and destination, dial, write the GET
        └─ bloodflow.net         one TCP connection, bounded reads
             └─ bloodflow.wire   parse the head, choose the framing, stream the body in 8 KiB windows
                  └─ bloodflow.disk  append to the staging file, check the length, flush, rename
   └─ bloodflow.download.finish read the result, mark the entry, publish the file
```

The split between `begin` and `finish` is deliberate: it is the only shape in which one blocking
thread can be both client and server in a test, and it is the shape a window needs, because the queue
can time a transfer without owning the socket.

### The queue and the controller

The controller owns entries and policy; it does not own a second engine. `start` delegates to
`bloodflow.download`, `complete` hands the finished exchange back, and `counts` feeds the interface's
badges. Everything is a function of a value — `add`, `start`, `complete`, `pause`, `resume`, `cancel`,
`remove`, `clear_completed`, `stop_all`, `shutdown`, `queue_position`, `next_ready`, `has_capacity`.

### The native desktop architecture, and the rendering strategy

**There is no renderer, no event loop and no window in this workspace.** That is a finding, not an
omission: Blood `0.0.30` ships a native toolkit as a *fetched* FFI package, this workspace declares no
fetched dependencies, and the hosted CI runners have neither a GPU nor a display. The window
architecture that would be needed — surface, event loop, redraw policy, per-platform integration — is
written down in
[phase2-desktop-window-architecture.md](blood/docs/phase2-desktop-window-architecture.md) and none of
it is implemented. Until it is, this project is a complete download engine and interface model
without a face.

### Cross-platform

The same workspace is loaded, checked, linted, tested and built on `ubuntu-latest`, `windows-latest`
and `macos-latest` in CI. Platform differences are not assumed away: the filesystem layer names
`F_FULLFSYNC` on macOS and `FlushFileBuffers` on Windows, the shortcut layer knows Command on macOS
and Control elsewhere, and the path rules are tested against both Windows and POSIX shapes.

### Testing

`blood test` runs the whole workspace — 993 cases in 76 suites — on all three runners. The bias is towards tests
that would fail if the behaviour were wrong: real sockets with a real server on the other end, real
files with a real rename, refusals asserted by code and message, and deterministic programs whose
output is diffed between two runs to catch non-determinism. Where a test cannot be honest — a window, a
TLS handshake, a process killed mid-download — the documentation says so instead of the test pretending.

## Install and develop

### Prerequisites

- **Blood `0.0.30`**, the version `blood/workspace.blood` pins. The compiler fetches its pinned
  toolchain when it is missing; CI downloads the release archive and verifies it against the vendor's
  `SHA256SUMS.txt` before using it. Do the same rather than trusting a floating version.
- No Rust toolchain. The archive is not built by anything here.
- For the browser extension: a Chromium-family browser or Firefox, and Python 3 for
  `browser-extensions/build.py`.

### Repository setup

```sh
git clone https://github.com/anilreddy/BloodFlow.git
cd BloodFlow/blood
```

### The development loop

```sh
blood load .        # load the pinned workspace and its standard library
blood check         # typecheck and ownership
blood lint          # soundness, style and dead-code advice; CI fails on any finding
blood test          # the full suite
```

### Building and running

```sh
blood build bloodflow.app.main    # compile the bootstrap program
blood run bloodflow.app.main      # run it: it reports that no provider is compiled in, and stops
blood run bloodflow.conformance.main  # the deterministic end-to-end program over the fixture provider
```

The bootstrap program says `provider=none` on purpose — there is no transfer provider wired into the
program root yet — and the conformance program runs the same lifecycle with the fixture so the
provider path is exercised. Neither opens a window, because there is no window to open.

### The browser extension

```sh
python3 browser-extensions/build.py --check                     # manifests, sources, icons
node --test "browser-extensions/test/*.test.mjs"                # the pure modules
python3 -m http.server 8080 --directory browser-extensions      # then open /preview/
```

Manifest V3, in the desktop application's own visual language: the squircle arterial-droplet emblem in
four toolbar states, Light / System / Dark resolved the way `Preference.resolve` resolves it, hairline
borders and tabular counters. It scans a page's links, media, sources, embeds, canvas exports and
stream manifests, reads two response headers to catch attachments a page never linked, and hands the
result to BloodFlow over **native messaging**, with a loopback WebSocket and HTTP as fallbacks.

Read this before installing it: the daemon it talks to, `blood/bloodflow/bridge`, exists and speaks the
protocol in [browser-extensions/docs/pairing-protocol.md](browser-extensions/docs/pairing-protocol.md)
over **native messaging** and **loopback HTTP** — it accepts, validates, remembers and acknowledges a
batch, and nothing is downloaded yet, because the queue is not wired to the download engine. The
WebSocket transport is not implemented. What the extension does without a daemon — scanning,
de-duplication, the capture list, every surface — works, and it queues in memory when the daemon is
not there. Details are in [browser-extensions/README.md](browser-extensions/README.md) and
[blood/docs/phase2-bridge.md](blood/docs/phase2-bridge.md).

## Project structure

```
blood/                     the active implementation
├── workspace.blood          26 members, the pinned toolchain, no fetched packages
├── bloodflow/
│   ├── core/                domain types, validation, identifiers, capability set (no dependency)
│   ├── config/              the configuration tree, its rules, BLOODFLOW_* overrides (no dependency)
│   ├── engine/              the DownloadEngine service contract and its fixture
│   ├── http/ transport/     request, response and destination contracts
│   ├── storage/             the storage-sink contract and the overwrite policy
│   ├── net/                 real TCP: one linear connection, its bytes, its failures
│   ├── wire/                HTTP/1.1 head parsing, four framings, bounded streaming
│   ├── disk/                real files: staging, fsync, publish-by-rename
│   ├── download/            the executed download: URL rules, GET, ranges, resume, errors
│   ├── pipeline/            the same flow over a fixture transport and memory storage
│   ├── desktop/             queue controller, settings, shortcuts, notices, interaction
│   ├── ui/                  tokens, themes, metrics, navigation, rows, layout, states
│   ├── window/              window lifecycle, frame pump, input intents, display, draw list
│   ├── windowhost/          the scripted host feed, executed by CI (no window opened)
│   ├── render/              the paint list, glass layers, effect levels, damage tracking
│   ├── raster/              the CPU reference backend: paint list to pixels, and a PNG encoder
│   ├── plates/              the program that renders the design's screens to PNG files
│   ├── session/ runtime/    configuration, the event bus, shutdown, the log sink
│   ├── platform/            the window interface and its X11 adapter (the only file naming a C symbol)
│   ├── shell/               the desktop program root: a real window, a blocking event loop
│   ├── bridge/              the daemon the browser extension talks to (native messaging, loopback HTTP)
│   ├── app/                 the bootstrap program root
│   ├── conformance/         the deterministic end-to-end program
│   └── audit/               capability proofs for the pinned compiler (tests only)
└── docs/                    capability statements, phase reports, the release plan

browser-extensions/        chrome/edge/firefox sources and their static validator
assets/icons/              BloodFlow marks, app icon, and the rasteriser that regenerates it
docs/                      records: legacy-rust/ (archived) and blood-migration/
crates/, Cargo.toml        ARCHIVED Rust implementation — see LEGACY-RUST.md
```

## Platform support

The legend is deliberately blunt: *tested* means a CI job on that operating system ran it, *not yet
verified* means the code is written for it but nothing has exercised it there, and *planned* means it
does not exist.

| | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Load, check, lint, test (`993` cases) | **Tested**, `windows-latest` | **Tested**, `macos-latest` | **Tested**, `ubuntu-latest` |
| Build the program root (`blood build`) | **Tested** | **Tested** | **Tested** |
| Real files: staging, `fsync`, rename | **Tested** (Windows flush) | **Tested** (`F_FULLFSYNC`) | **Tested** (POSIX rename) |
| Shortcut conventions | **Tested** as a model | **Tested** as a model | **Tested** as a model |
| Native window and event loop | **Not implemented** — no adapter; the program builds and exits `3` | **Not implemented** — no adapter; the program builds and exits `3` | **Tested** — real X11 window under Xvfb, resized/focused/closed from a second process |
| Installers (`setup.exe`, `.dmg`, `.AppImage`/`.deb`/`.rpm`) | **Planned** | **Planned** | **Planned** |
| Auto-update | **Planned** | **Planned** | **Planned** |
| Tray icon, notifications delivered to the OS | **Planned** | **Planned** | **Planned** |

A green CI job on three operating systems is not a desktop release, and this table does not present it
as one: the same code compiles and passes everywhere, and there is no window on any of them.

## Roadmap

The order is the order the work has to happen in; each step is done when a job or a test says so.

1. **Native desktop foundation** — a window, an event loop and a renderer on all three platforms, with
   the shell, list and interaction states drawn from the models that already exist.
2. **Download functionality from the application** — add, start, pause, resume, cancel and publish
   driven from the window rather than from a test harness, including live progress and speed.
3. **Torrent integration** — the peer protocol and its storage path, behind the same queue and the
   same interface, with its capability flag flipped only when its tests pass.
4. **UI and motion** — the transitions the design system already describes, rendered, and reduced
   motion honoured end to end.
5. **Cross-platform validation** — packaging and a real installation test per platform, with the
   artifacts produced by CI rather than by hand.
6. **Blood implementation hardening** — TLS when an auditable stack exists, and the capability flags
   raised one at a time, each with the test that earns it.
7. **The first official BloodFlow release** — `1.0.0`, gated as described in the
   [release plan](blood/docs/bloodflow-release-plan.md), published with checksums and an honest
   limitations section.

## Releases

**None are published.** The two NEXUS beta releases and their assets were withdrawn on 2026-12-30; the
withdrawal record, with every asset ID and the API confirmation, is in
[docs/legacy-rust/release-inventory.md](docs/legacy-rust/release-inventory.md). The tags
`v0.5.0-beta.2` and `v0.1.0-beta.1` are retained as the source anchors of those betas and will not be
reused — BloodFlow starts a new version line at `1.0.0`.

### Upgrading from NEXUS

Nothing you already have moves, and nothing you already export needs editing:

- **Your data.** The data directory keeps its name (`<data dir>/NEXUS`), and `nexus.db` keeps its
  name. The Blood workspace has no persistent store yet; when it gets one it opens that path rather
  than creating a second, empty directory beside it.
- **Your environment.** The nine overrides read at start-up — `NEXUS_DATABASE_PATH`,
  `NEXUS_MAX_CONCURRENT_DOWNLOADS`, `NEXUS_LOG_LEVEL` and the rest — are still read, each with a
  `BLOODFLOW_*` spelling that wins when both are set, so switching is a change you make one variable
  at a time. A value that cannot be parsed is still a start-up failure, and the message names the
  variable you actually set. `NEXUS_DATA_DIR` is kept for the same reason, though no Blood code
  resolves a data directory yet.
- **Your configuration file.** `application.name = "NEXUS"` in a file that already exists is kept: only
  the default changed.
- **An installed NEXUS beta.** It will not update itself — the assets it looks for are gone — so it has
  to be replaced by hand once a BloodFlow build exists. The data needs no export.

Both halves of that promise are enforced: `legacy_identifiers()` in
`blood/bloodflow/ui/src/product.blood` lists every old name and why it is still read, and the tests in
`product_tests.blood` and `session/src/config_env_tests.blood` fail if one of them stops being read or
starts being written. The mapping is in [bloodflow-identity.md](blood/docs/bloodflow-identity.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. In short: install the pinned
compiler, run `blood check`, `blood lint` and `blood test` from `blood/`, add a test for every
behaviour change, add no Rust, and describe which platforms you actually built — a Windows-only result
is not a cross-platform validation.

- **Bugs and proposals:** [GitHub Issues](https://github.com/anilreddy/BloodFlow/issues).
  Include the platform, the command you ran and what you expected; a failing test is the most useful
  report of all.
- **Documentation:** the active documentation lives in [`blood/docs/`](blood/docs/README.md) and starts
  with [what works](blood/docs/blood-supported-features.md) and
  [what does not](blood/docs/blood-known-limitations.md).
- **Archived material:** the retired Rust documentation is in [`docs/legacy-rust/`](docs/legacy-rust/)
  and the migration record in [`docs/blood-migration/`](docs/blood-migration/README.md).

### Security

There is no `SECURITY.md` yet, and private vulnerability reporting is not enabled on this repository,
so there is no confidential channel to offer. If you find something that affects people's files or
their machine, open an issue that says you have a security report and asks for a private channel — do
not put the details in the issue. The posture worth knowing in the meantime: the application is
local-only, holds no credentials, and keeps its settings and database under the data directory. The
loopback bridge the browser extension needs is not implemented in the active application, so there is
no listening socket to attack yet — that changes when the bridge is ported, and this section changes
with it.

## License

The repository is licensed under the **GNU General Public License v3.0 or later**
(`GPL-3.0-or-later`); see [LICENSE](LICENSE). The BloodFlow artwork in `assets/icons/` is original and
carried under the same licence.
