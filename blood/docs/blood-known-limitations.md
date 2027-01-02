# Known limitations of the Blood implementation

Limitations grouped by the reason they exist, because the reason is what decides whether a
limitation is fixable inside this workspace or waits on the language and its standard library.

## 1. Limits of the Blood 0.0.30 ecosystem

- **No TLS.** There is no verified TLS stack this workspace may integrate: dependency models admit
  only workspace members, the pure-Blood stacks examined in Phase 2.33 showed 21 certificate-path
  false accepts, and AWS-LC would require unsandboxed native code. Every `https` URL is therefore
  parsed, reported and refused with `tls_unavailable`. No proxy, no SNI, no ALPN, no certificate
  validation, no hostname verification exists to audit — because nothing exists to verify.
- **No fetched packages.** Only workspace members are dependencies
  (`workspace.blood` declares fifteen), so a third-party HTTP or TLS implementation cannot be
  pulled in.
- **`std`'s URL parser is the boundary.** Control-character handling in the path and the treatment
  of `user:pass@` are the parser's behaviour, not this workspace's, and are not asserted by any test
  here. A download member that needs to guarantee them must validate the string itself.

## 2. Deliberate scope of the download member

- **One exchange at a time.** `begin`/`finish` and `begin_resume`/`finish_resume` each own one
  connection and one staging file. There is no lock between two exchanges into the same directory:
  what prevents corruption is the staging-name rule, the `CreateNew` open, and the overwrite policy.
- **No redirect following.** A `3xx` is a stated refusal that carries the location, not a follow.
- **No retry.** A failure is a value. Retrying, backing off and giving up are the caller's policy.
- **No pause.** An exchange runs to a result. Recovery after an interruption is supported; waiting
  mid-exchange is not.
- **No live cancellation handle.** The stream can be closed and the runtime can shut down, but no
  value represents "cancel this download" that another part of a program can hold.
- **No checksum.** Lengths are verified end to end; hashes are not computed, so none are claimed.
  A server that lies about both its length and its validators is not detectable by this layer.
- **No resume across a process restart, asserted.** The record is durable and is read back by tests,
  but no test kills a process mid-download and continues it in a second process.
- **No concurrency, segmentation or multi-source.** Out of scope, and unimplemented rather than
  half-implemented: there is no partial-range scheduler to mislead a caller.

## 3. Limits of the queue, pipeline and scheduling

- The queue, priority, retry and lifecycle **models** are complete and tested, and the **pipeline**
  drives them through `bloodflow.transport.HttpFetch`, which is a mock transport.
- The **real** engine (`bloodflow.download`) is wired to the desktop queue: the pump in
  `bloodflow.desktop` drives queued downloads through `start` → `complete` (and the resumed
  pair where a recovery record exists), and the shell's Start / Cancel / Remove / Retry act
  on it (`phase2-http-wiring.md`). It is still not wired to the pipeline models
  (`bloodflow.http` collection, priority, ordering): no task id, no progress event, no state
  transition is produced by a real transfer for those models. Two well-tested halves, an
  unimplemented join — narrower now than it was.
- `bloodflow.app` is a bootstrap program. It prints what it is and shuts down; it has no download verb.

## 4. Behaviour that is refused rather than supported

| input | answer |
| --- | --- |
| `https://…` | `tls_unavailable`, before a socket is opened |
| `ftp://…`, `file://…`, a relative path | `UnsupportedScheme` / `InvalidUrl` |
| a URL whose last segment is not a plain leaf, with no destination name given | `UnsafeFilename` |
| a destination inside the directory (`../x`, `a/b`, `C:`, `CON`) | `NameNotPlain` / `NameEscapes` |
| port 0, an empty host | `InvalidUrl` |
| a zero-byte body | `EmptyBody`; no file published |
| a `3xx` | `RedirectNotFollowed` with the location |
| a `404` | `NotFound` |
| a `206` whose `Content-Range` does not answer the request | `RangeMismatch` |
| a `416` | `RangeNotSatisfiable`; the partial is kept |
| a changed entity tag on a resumed range | `RecoveryRefused` / `resource_changed` |
| a record whose `stored` disagrees with the partial file | `RecoveryRefused` / `length_disagrees`, before any dial |
| a record for a different URL | `RecoveryRefused` / `corrupt` |

## 5. Platform-specific differences

The code is written against these, and the three OS jobs of `blood-ci.yml` run the same tests:

- **Flush.** `fsync` on Linux, `F_FULLFSYNC` on macOS, `FlushFileBuffers` on Windows. The directory
  entry is not flushed on any of the three, so the rename is durable in the disk layer's sense and
  no further.
- **Publish.** `renameat` on POSIX replaces atomically; `MoveFileExW` with
  `MOVEFILE_REPLACE_EXISTING` does the same on Windows. A destination that is a directory fails
  and leaves the earlier file untouched.
- **Names.** The plain-leaf rule is applied per path flavour: Windows refuses reserved device names
  and drive letters that POSIX accepts. A destination valid on Linux may be refused on Windows,
  which is a stated refusal rather than a silent difference.
- **Temporary directories.** Tests ask the host for its temporary directory
  (`std.sys.temp_dir`) and build their rooms under it; no test hard-codes `/tmp`.
- **Sockets.** `Connection`, `Endpoint` and the listener tests use `std.sys.Net` only; Windows has no
  `SO_REUSEADDR`-equivalent dance in this code because listeners are always bound to port 0.

## 6. The interface

- **A window, on Linux only.** Phase 2.48 opens a real window under X11 and presents the CPU
  reference backend's frames to it with `XPutImage` (`bloodflow.shell`, `phase2-rendering-design-system.md`).
  The fetched `[ffi]` UI package (`ui`) is still not adopted — no fetched dependency, no
  `package.lock`, no GPU — and the Win32 and Cocoa adapters do not exist on disk, so the shell
  builds on all three CI platforms but opens a window only on Linux. `bloodflow.ui` still holds
  the design system and the state model, and draws nothing (Phase 2.41, `phase2-desktop-ui.md`).
- **Live keyboard input, for the shortcuts only.** The X11 adapter translates a keycode through
  the server's keymap (`XKeycodeToKeysym`), so the implemented and tested keyboard dispatch
  (`Screen.key`: focus order, all thirteen shortcuts) has a production caller: the shell
  dispatches a named key and reports it as `shell: key=Space intent=key`, and a key the shortcut
  map does not bind is still reported as `shell: key=untranslated keycode=N` rather than guessed
  at. Typing a URL into the dialog is still untranslated — the shortcut names are the only ones
  the map binds — and the renderer does not yet draw the dialog's typed URL or its refusal.
- **No live hover or press.** The platform delivers no pointer-motion, button-release or wheel
  events, so `Screen.hover` — implemented and tested — has no production caller yet, and a click
  activates in one step. Hover and press visuals are computed and tested, and stay off live.
- **The download engine is wired into the shell, with the gaps named in
  `phase2-http-wiring.md`.** Start drives the queue pump through the real engine, Cancel /
  Remove / Retry work, the queue persists and recovers paused, and settings load and save.
  Live in-transfer progress and mid-transfer cancel and pause are real through the pump's
  chunked finish — each stored window is reported in the live handle, and a cancel or pause
  asked through it stops the transfer at the next window — and the live window now shows and
  acts on them mid-transfer: the finish streams on a pump task while the event loop wakes
  every 16 ms to repaint from the live handle, so progress advances on screen while the
  transfer is on the wire and a key or a click lands mid-transfer. Two gaps remain in that
  shape: the begin — the dial that marks the row — still runs on the main thread, so a slow
  connect briefly blocks the loop, and shutting the window down while a transfer is stalled
  on a dead socket read waits for that read to answer before the join returns. Open is
  still a no-op — no platform file-open exists. The context menu's items are not bound to commands yet,
  and there is no Torrents section in the section model.
- **No WCAG claim.** Legibility is checked as Rec. 601 luma separation, not as a contrast ratio: the
  ratio needs the sRGB curve raised to 2.4, and this workspace has no floating point. The floors are
  stated in `theme.blood` and the tests assert them; they are not a certification.
- **No locale-aware sorting.** Search folds ASCII case only, and the four sorts are on numbers (order,
  size, progress, status). Name collation needs a collation table this toolchain does not supply.
- **No virtualised list.** The query answers with positions and is O(n²) in the number of matching
  rows, which is fine for a screen of rows and is not a plan for ten thousand. That needs a measured
  benchmark before it is claimed.
- **The plates are not screenshots.** They are CPU renders of the real components over synthetic sample
  rows, and the program prints that caption every time it runs. Three things they do not contain: any
  blur, any shadow, and any glyph — a text run is a solid bar at the run's x-height. A plate therefore
  proves layout, colour and composition, and proves nothing about type.
- **No GPU, no animation, no partial repaint by the backend.** `bloodflow.render` computes the damage between two
  frames and tests it, and Phase 2.48 gates the present on that damage — but the reference backend
  itself still redraws whole frames, because applying damage is a backend capability that has no
  backend. `Effects.full()` exists as a level a future device could be given, and nothing here can perform it.
- **No font, and no plan to invent one.** Greeked text is a stated substitute, not a first step: a
  typeface is an asset with licensing and shaping problems, and `std` has no text API at all.
- **No tray, no file drop, no Linux notifications.** Phase 1 found none of these in the toolkit, and
  no phase has closed them; a download manager without a tray is a beta decision.
- **No DPI query on X11.** The renderer sizes its pixel buffer at logical size times scale, but X11
  has no DPI query in the current FFI surface, so the scale defaults to 1000 and a HiDPI X11 display
  renders at nominal scale.

## 6. Limits of this phase's evidence

- **No performance numbers.** No benchmark harness exists at 0.0.30, and timing a shared CI runner
  would not be reproducible. Throughput, memory and CPU are unmeasured and unclaimed.
- **No soak run.** Every test runs once per operating system per push. A defect that needs hundreds
  of iterations to appear would not have appeared.
- **No descriptor accounting across failures.** Affine types make a missing close a compile error,
  but the number of open descriptors after a failed exchange is not measured.
- **No HTTPS server.** There is none to test against, because there is no client to connect to it.
- **No remote host.** Every server in every test is this process on the loopback interface.
