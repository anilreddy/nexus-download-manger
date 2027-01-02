# What the Blood implementation supports

The current statement of capability for the Blood workspace (`blood/`), as opposed to the phase
reports, which describe what each phase added at the time. Every line marked **works** is exercised
by a test in this repository that runs on Linux, Windows and macOS; every line marked **refused**
is a value the code returns rather than a silent failure.

## Works

### Accepting a download

- A URL is parsed into the three things a `GET` needs — authority, request target, `Host` header —
  and refused with a reason when it is not `http`/`https`, names no host, names port 0, or names no
  usable file (`bloodflow.download.Target.parse`).
- A destination directory and an optional file name are validated with the same rules the rest of
  the workspace uses (`Destination.issues`, `is_safe_filename`, `DiskPath`), so a name that escapes
  the directory is refused before a socket is opened (`NameNotPlain`, `NameEscapes`).
- The file name is the caller's, when stated; otherwise the last path segment of the URL, when it
  is a plain leaf; otherwise the download is refused rather than given an invented name.

### Transferring

- One real connection over TCP with name resolution (`bloodflow.net`), one `GET`, `Connection: close`,
  `Accept-Encoding: identity`.
- HTTP/1.1 responses with `Content-Length`, `Transfer-Encoding: chunked`, or close-delimited bodies;
  bounded head size, bounded header count, bounded read window.
- Bodies streamed in bounded pieces (8 KiB windows by default), never accumulated.
- Progress counted in bytes the *storage* accepted, with the promised length when the response
  states one.

### Storing

- A staging file in the destination directory, appended piece by piece, with the file's size checked
  after every append.
- `fsync` (`F_FULLFSYNC` on macOS, `FlushFileBuffers` on Windows) before the file is published.
- Publication by one rename (`renameat` / `MoveFileExW` with replace), only after the length on disk
  equals the length the server promised.
- `OverwritePolicy.Refuse` and `.Replace` on both download paths.

### Ranges and recovery (Phase 2.38)

- `Accept-Ranges` interpretation; `Range: bytes=<from>-<to|>` generation.
- `Content-Range` parsed strictly and validated against the request that was sent: the offset must
  be the one asked for, the end must not pass an asked last byte, the total must agree with a total
  already known.
- `If-Range` guarded by a strong entity tag, or by the modification date when there is no strong tag.
- A record beside the partial file (`<name>.bloodflow-resume`) holding the URL, destination, stated
  total, bytes stored and last validators, read back strictly.
- Interruptions of every asserted kind — peer close, truncation, short write — leave the partial and
  update the record, and the next attempt continues at the offset the file actually ends at.
- `200` where a `206` was asked for is a restart from byte zero, reported as `restarted`.
- `416` keeps the partial and reports `range_not_satisfiable` rather than destroying bytes.
- A changed validator refuses the continuation with `recovery_refused` / `resource_changed`.

### Running the queue (shell and app)

- The shipped app and the shell provide the file storage sink, so the controller's
  `start` / `complete` work from a real binary (`phase2-http-wiring.md`).
- A queue pump drives queued downloads through `start` → `complete`, in queue order
  under `max_concurrent`, and takes the resumed pair where a recovery record exists.
- The shell's Start, Pause (queued rows), Cancel, Remove, Retry and ClearCompleted act
  on the queue; the add dialog queues a typed URL and surfaces the engine's refusal;
  removing a finished download asks first and only then deletes the published file.
- The queue persists at `$HOME/.config/bloodflow/queue` (`bloodflow-queue-v1`, one
  `key=value` record per download) and recovers on startup with incomplete downloads
  restored to Paused, never auto-started; corrupt records are refused, never fatal.
- Settings load at startup (saved file, else defaults from the configuration) and save
  when they change.

### Failing safely

- `404` is `NotFound`; other non-2xx is `StatusRejected` with the code and reason.
- A redirect is refused explicitly (`RedirectNotFollowed`) with the location it named.
- An `https` URL is refused before anything is dialled (`tls_unavailable`, `ErrorCode.Tls`).
- A zero-byte body is reported as `EmptyBody` and no file is claimed.
- A destination that cannot be opened is refused before a byte is stored.
- Every failure carries the step it belongs to, the outcome it ends with, the engine's own error
  code, and a sentence rendered from its own values.

## Partial

- **Pause.** Not an operation. A download can be *interrupted* and resumed, but there is no pause
  verb and no state in which a live exchange waits.
- **Cancellation.** `bloodflow.wire.ResponseStream.close` and `bloodflow.runtime.ShutdownCoordinator` exist
  and are tested; there is no cancel handle attached to a download in flight.
- **Queue and scheduling.** The desktop queue is wired to the real engine: the pump in
  `bloodflow.desktop` drives queued downloads through `start` → `complete` (and the resumed
  pair where a recovery record exists), in queue order under `max_concurrent`, and the shell
  acts on it (`phase2-http-wiring.md`). The models (`bloodflow.http` collection, priority,
  ordering; `bloodflow.engine.memory` state) still drive the *mock* transport through the
  pipeline, and the real network engine is not wired to them.
- **Integrity.** Length is verified; no checksum is computed, so no hash is claimed anywhere.
- **Progress reporting to a caller.** A completed or failed `DownloadResult` carries the accounting;
  there is no live event stream from the download member (the event models live in `bloodflow.http`).

### The interface (Phase 2.41)

- A design system as values: two palettes, fourteen roles, a type scale, spacing, radii, elevation,
  motion (including reduced motion), icon sizes and the minimum window — asserted by tests, including
  the separation floors between text, borders and the surfaces behind them.
- The interface's state model: the seven sections with counts and badges, keyboard order, the download
  row with speed and ETA as `Option` (absent unless measured), case-insensitive search, the section
  filter, four sorts, three window classes with the minimum size, and the loading / empty / no-results
  / error / content rule with its copy.
- A window, opened on Linux under X11 and presented with the CPU reference backend (`bloodflow.shell`,
  Phase 2.48): the live screen, click-to-activate sidebar, rows, search focus, dialog and menu, and
  damage-gated repaint on resize and expose. See `phase2-rendering-design-system.md`.

### Rendering (Phase 2.46)

- A **paint list**: five commands (`Fill`, `Text`, `Clip`, `Shadow`, `Blur`), each naming a colour
  *role* rather than a hex value, with a countable tally and a geometry type (`Area`) whose
  antialiasing contract every backend shares. Pure: no clock, no file, no device.
- A **glass stack** of four layers, each deciding its own alpha, radius, elevation and border, at three
  effect levels (`full`, `reduced`, `flat`) that give up depth in a stated order.
- **Eleven components** — window shell, title bar, sidebar, navigation item, toolbar, download row,
  progress, status dot, button, details panel, dialog and menu — drawn from the layout and the tokens,
  with no hard-coded size or colour, and every one tested for the case it gets wrong (a zero-sized
  area draws nothing; a row of unknown length draws no percentage; a focused control grows a ring
  rather than moving). Phase 2.48 adds four more — tabs, tooltip, search field and text input — with
  hit-test geometry helpers that share each emitter's arithmetic.
- A **CPU reference backend** (`bloodflow.raster`) that evaluates a paint list into an RGB image as a pure
  function, with integer source-over compositing and 4×4 corner coverage, and a **PNG encoder** written
  against `std.bytes` — signature, `IHDR`, one stored-deflate `IDAT`, `IEND`, CRC-32 and Adler-32.
- **Seven plates** (`bloodflow.plates`), the design's own screens rendered to `dist/plates/*.png` on every
  runner, asserted to be PNGs by their signature and byte-identical across two runs, and published as
  the `bloodflow-plates` artifact. They are rendered output of synthetic sample rows — not screenshots.

## Unsupported

- **HTTPS.** No TLS stack is available at Blood 0.0.30. Measured in Phase 2.33, stated in every
  report since, and refused rather than faked.
- **Redirect following.** Bounded chains, scheme downgrade rules and re-validation are not
  implemented.
- **Concurrent or segmented downloads.** One connection, one range, appended in order. Two
  exchanges into the same destination are not coordinated beyond the overwrite policy and the
  partial-file rules.
- **Torrents, magnet links, multi-source downloads.** Out of scope for every Blood phase.
- **A GPU renderer, a font, or an animation player.** Phase 2.46 renders frames on the CPU
  with no blur, no shadow and no glyphs; the text in a plate is a greeked bar. Phase 2.48 opens a
  real window on Linux under X11 and presents those frames to it, and repaints on damage — but
  there is still no GPU backend, no glyph, and no frame clock.
- **A user interface on Windows or macOS.** The shell is a native desktop UI on Linux/X11; the
  Win32 and Cocoa adapters do not exist, and the shell builds but cannot open a window there.
- **Automatic retry.** A failure returns a failure and, where useful, a record. When to try again is
  the caller's decision.
- **Resume across a process restart.** The record is on disk and is read back by tests, but no test
  kills a process mid-download and continues in a second one.
- **Proxy support, authentication, cookies, compression.** Not implemented; `Accept-Encoding` is
  `identity` on purpose.
