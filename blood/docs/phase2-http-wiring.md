# Phase 2 — the download queue, wired to the real engine

**Ask:** the shipped app and the shell provide the storage sink so `Controller.start` /
`complete` work from a real binary; a queue pump drives queued downloads through
`start` → `complete` (and the resumed path where a recovery record exists); the shell's
Start / Pause / Cancel / Remove / Retry / ClearCompleted actions and the add dialog do what
they say; the queue persists across restarts; settings load at startup and save on change.

**Status: wired, with the limits stated at the end.** Live in-transfer progress and
mid-transfer cancel and pause are real now, through the chunked pump: each stored window is
reported in the pump's live handle, and a cancel or pause asked through that handle stops
the transfer at the next window. No `https` is claimed. The live window still cannot show
or act on that progress mid-transfer — the shell drives the pump from its event loop, a
run blocks that loop until the transfer answers, and keys still arrive untranslated — so
what the window paints mid-transfer is the next frame after the run returns.

## What is real

### The programs provide the sink

`bloodflow.app` and `bloodflow.shell` both provide `bloodflow.storage.StorageSink.File`
in their `main`, so the engine's bytes land in real files from a binary built on either
program. `bloodflow.app` keeps its ready line literal — `provider=none` — because CI greps
for it; the line now adds `storage=file` and the settings directory, and the log says the
engine provider plugs into `Session.init_engine` once a `DownloadEngine` layer exists.
That layer exists now (`bloodflow.download`, `DownloadEngine.Http`), and `Session.init_engine`
calls it; the pump itself drives the exchange directly rather than through the layer, so
the two paths are the same engine reached two ways, not two engines.

### The pump (`bloodflow.desktop`, `pump.blood`)

The pump is the one place that drives queued downloads. It is an explicit step machine,
because one thread cannot interleave a loopback server's answer inside a single blocking
`Pump.run` call:

| Step | What it does |
| --- | --- |
| `Pump.begin_next(c)` | Takes the next download `Controller.next_ready` offers, under `max_concurrent`. It always starts the resumed pair (`Controller.start_resumed`): with no partial or record that degrades to the same plain `GET` the fresh pair sent, and a transfer failure after the first byte stored leaves a partial and a recovery record, so the retry continues instead of restarting from zero. Which shape was taken is the `begun` returned, so the caller finishes it the same way it started. |
| `Pump.finish(c, id, begun, at_ms, live)` | Finishes a started exchange with the engine's answer, dispatching on the shape `begin_next` returned. **This is where the chunked API landed.** The fresh branch calls `Controller.complete_chunked`, the resumed branch `Controller.complete_resumed_chunked`; both run `finish_chunked` / `finish_resume_chunked`, report each stored window into the live handle, and ask after each report whether the transfer is still wanted. |
| `Pump.run(c, at_ms, live)` | Loops `begin_next` → `finish` until nothing is ready, carrying the caller's live handle through. A failure does not stop the queue; the row is recorded failed and the next ready download starts. With a blocking `finish`, at most one transfer runs at a time, so `max_concurrent` is honoured but never uses parallelism. |

The chunked finish landed at the single call site named above, and `begin_next`, `run`,
the shell and the tests call it the way they did before, plus the live handle. A
transfer is stopped from another thread through that handle, and the rows the shell
paints carry the measured speed and estimate the handle last reported — nothing is
invented, and the stored row is untouched until the transfer settles.

### The live handle (`bloodflow.desktop`, `PumpLive` in `pump.blood`)

`PumpLive` is the pump's window onto a running transfer: which download is active, the
last `ChunkProgress` the chunk loop reported, and whether a cancel or a pause has been
asked. It is caller-owned, never stored in the queue or the screen, and passed explicitly
to `Pump.finish` / `Pump.run` / `Screen.view` / `Screen.key` — because `std.sync.Mutex`
is linear, a struct holding one becomes linear too, and the queue and the screen are
passed around, ignored and dropped in ways a linear value cannot be. The owner releases
it with `PumpLive.release` when the pump will not run again; the shell's `serve` loop and
its `smoke` path each own one for their loop.

| Call | What it does |
| --- | --- |
| `PumpLive.new()` / `release(move live)` | Creates the handle; consumes it exactly once. |
| `PumpLive.begin(live, id)` / `clear(live)` | Marks a transfer active (clearing progress and flags); clears the window when it settles. |
| `PumpLive.progress(live, id)` | The last reported progress for the active download, or `None` — after it settles, or for any other id. |
| `PumpLive.request_cancel(live, id)` / `request_pause(live, id)` | Asks the active transfer to stop. A request only lands while that download is active; one arriving between transfers is dropped when the next transfer starts. |

The stop is observed at the next chunk boundary after the request: the chunk loop
consults `should_stop` before the first read and after every report. A transfer blocked
in a read with no data arriving cannot be interrupted until data arrives or the
connection fails — `std` offers no socket read deadline, and `request_timeout_ms` is
carried and recorded, not enforced, so no deadline is faked. On a stop the fresh path
aborts its staging file (no partial is kept); the resumed path — which is the path the
pump always takes — keeps the partial and its recovery record, and the shutdown policy
then decides: `DiscardPartials` deletes them, `KeepPartials` keeps them. The row
settles as Paused for a pause (a pause is not a failure, so the row carries no error),
and a cancelled row is removed from the queue — there is no Cancelled status in
`bloodflow.ui.Status`, and removal is the queue's existing meaning of "cancelled".

### The shell's actions (`bloodflow.shell`, `screen.blood`)

`Screen.apply_command` now does the work instead of refusing it:

| Command | Behaviour |
| --- | --- |
| Start | Selected Paused / Failed → `resume` (re-queue only, as before). Selected Queued, or no selection → `Pump.run` over the whole queue, in order, under the live handle. |
| Pause | Queued rows are held by the queue, as before. A Downloading row asks the transfer to stop through the live handle, and the pump settles it as Paused with its partial kept. |
| Cancel | Queued, Paused and Failed rows go through `Controller.cancel` with the settings' shutdown policy; with `DiscardPartials` the staging file and recovery record go, never the published file. A Downloading row asks the transfer to stop through the live handle, and the row leaves this screen at once — the pump settles the row and applies the policy once the transfer has stopped. |
| Remove | A finished download asks first: the dialog opens as a delete confirmation, and only the primary button deletes the published file and the row. Any other row is removed at once, and a remove never deletes a published file. |
| Retry | Failed → `resume` path. |
| ClearCompleted | As before. |
| Add dialog | Typing edits the URL; the primary button (and Enter) calls `Controller.add`. A refusal keeps the dialog open with the engine's own reason — an `https` URL is refused with `This build has no TLS, so https links cannot be downloaded yet.` — and a queued URL closes the dialog, selects the new row and opens the details panel. |

Rows show the stored bytes the engine recorded (`Row.permille` from `written` /
`expected`); while a transfer is running, `Screen.view` overlays the live handle's last
report on the row — `written` from the window stored, `size` from the length promised,
`speed` from the measured rate (only when it is above zero), and the ETA derived from
those two — and `Screen.rows` keeps returning the stored truth, so the two never
disagree about what the engine recorded. `Row.speed` is fed only with measured values,
never invented. Open is still a no-op: no platform file-open exists.

The dialog's typed URL and refusal live in `Screen` state (`dialog_url`,
`dialog_error`) and are asserted by tests, but `bloodflow.render` draws the dialog with
fixed text and no input field, so the live window does not yet draw what was typed or why
it was refused. That is a render follow-up, not a wiring gap.

### Queue persistence (`bloodflow.storage`, `queue.blood`; IO in `desktop`, `queue_file.blood`)

The queue file is `bloodflow-queue-v1`: a banner first line, then blank-line-separated
records of `key=value` lines in fixed order — `id, url, directory, filename, status,
expected, written, order, created_ms, completed_ms, error`. The default location is
`$HOME/.config/bloodflow/queue` (`Settings.path`'s sibling); the save creates the
directory when a fresh machine has none, stages beside the file, flushes and publishes
by rename, reusing the settings-file pattern.

Decoding is strict, like the recovery record: an unknown or repeated key, a missing
required field, a non-numeric number, an unknown status, an empty URL or directory, a
filename failing `is_safe_filename`, id 0, `written > expected`, or a duplicate id
refuses that record; a wrong banner refuses the whole file. A refused record never stops
startup — it is counted, and the rest recover. On startup, incomplete downloads are
restored to Paused, never auto-started.

Resume validators (etag / last-modified) are deliberately not copied into the queue
record: they live in the recovery record beside the partial file, which is
authoritative; the queue record carries the resume offset (`written`) and the total
(`expected`).

### Settings (`bloodflow.desktop`, `settings.blood`)

`Settings.load` is wired at shell and app startup: the saved file when there is one,
the defaults only when there is none. The defaults come from the configuration's own
knobs — `config.downloads.default_directory` (or `$HOME/Downloads`), `max_concurrent_downloads`
clamped to 1–5, `delete_temp_on_cancel` → the shutdown policy. `Settings.save` runs when
settings change: the shell persists after every handled event (the queue after every
event, the settings only when they differ from what was last saved), and a write failure
is logged to stderr while the window stays open.

`config.downloads.resume_on_startup` is deliberately not honoured yet: recovery is
unconditional to Paused, and honouring `false` would need a decision about what happens
to unrestored records — persisting the live queue would destroy them. That decision is
deferred, not silently taken.

## What is not real, and what is not claimed

- **No HTTPS.** Every `https` URL is refused at the door with the engine's own sentence.
  Nothing here adds TLS.
- **No live repaint or click mid-transfer in the live window.** The progress, cancel and
  pause above are real through the pump API, and the loopback and screen tests prove them
  against a forked server — but the shell drives the pump from its event loop, a run
  blocks that loop until the transfer answers, and keys still arrive as raw keycodes the
  shell cannot translate. So no frame is painted and no click or key can land while a
  transfer is on the wire; the window shows the next frame after the run returns. A
  threaded or step-wise pump is the follow-up, not this round.
- **Resume always takes the resumed pair — and three failures still restart from zero.**
  The open design decision is closed: `Pump.begin_next` always uses `Controller.start_resumed`,
  which sends the same plain `GET` as the fresh pair when there is nothing stored, and
  keeps the partial and writes the recovery record when a transfer fails after the first
  byte was stored. What restarts from zero, and why: a failure before any byte was stored
  — dial refused, DNS failure, status refusal, validation refusal — leaves nothing to
  resume, so the retry correctly starts at zero; a 200 answer to a range request is a
  server that ignored the range, so the partial is abandoned and the body written again
  from zero (the result reports `restarted`); and a partial or record that disagrees with
  this download — record URL or filename unlike the target, or `record.stored` unlike the
  partial's size — is refused with a recovery error before anything is dialled, rather
  than overwritten. The remedy for that last one is to cancel the failed row with
  `DiscardPartials`, which clears the stale files, and re-add it.
- **No live keyboard or hover in production.** The shell still reports keys as raw
  keycodes and the platform delivers no pointer-motion events; `Screen.key` / `Screen.hover`
  are implemented and tested, and stay off live. The dialog's typed URL and refusal are
  not drawn yet (above).
- **Open is a no-op**, and there is still no Torrents section.

## Evidence from the run

Run 2027-01-02, Blood 0.0.30, from `blood/`:

- `blood load .` → `ok: load`; `blood --all-errors check` → `ok: check`.
- `blood test bloodflow.storage` → 51 passed; `bloodflow.desktop` → 50 passed;
  `bloodflow.shell` → 27 passed; `bloodflow.engine` → 15 passed (after the provider move
  below); `bloodflow.download` → 110 passed; `bloodflow.http` → 298 passed;
  `bloodflow.app` has no tests (bootstrap only).
- `blood test` (full) → 1118 passed, 1 failed: the known sandbox DNS test
  (`bloodflow.net.a name that does not exist is reported as a DNS failure`,
  `"accepted" != "dns"`), which passes on GitHub CI.
- The changed tests run on their own: the two engine tests, the verified-declaration
  capabilities test, the four updated pump tests and the new screen live-progress test →
  8 picked, 8 passed. The five new pump tests (live progress, cancel with each shutdown
  policy, pause-and-resume, fresh-attempt bootstrap) → 5 picked, 5 passed.
- `blood lint` → exit 0. `sleep_in_test`, `blocking_sleep_in_task` and `unwired_export` are
  allowed in `blood-lint.json`; the remaining findings are advice-only. The warnings on the
  new tests are the `sleep_in_test` / `blocking_sleep_in_task` pair the engine's own cancel
  and pause tests already carry — a real socket transfer cannot be driven by a fixed clock —
  and the one `needless_clone` the new tests introduced was removed.
- `blood run bloodflow.conformance.main` twice, diffed → identical; `events=6 dropped=0
  coalesced=0`, `step=complete applied state=completed`.
- `blood build bloodflow.app.main` and `blood build bloodflow.shell.main -o
  /tmp/bloodflow-shell-check` → both `ok: built`.
- Shell smoke under `xvfb-run` on a fresh `HOME` → exit 0, `painted=yes
  color=16316666`, `status=ok`, and the queue file is created at
  `$HOME/.config/bloodflow/queue` holding only the banner.
- Serve + drive under a persistent Xvfb → drive reports `window=2097153 resized=yes
  focused=yes closed=yes`; serve exit 0 with `resized width=1024 height=720`,
  `focus_gained`, `close_requested`, `loop handled=7`, `status=ok`.
- `docs/tools/check_architecture.py` → clean: `architecture: ok`, 25 packages, 68 edges. The
  four violations the first run found are fixed by the provider move below.

## Follow-up: the HTTP provider moves to `bloodflow.download`

The first run of this phase left the HTTP provider (`DownloadEngine.Http` and its retry
executor) in `bloodflow.engine`, a rank-1 pure contract package. That broke the architecture
checker two ways: the contract depended on rank-3 packages (`disk`, `download`, `wire`), and
a pure package declared capabilities (`.Clock`, `.Fs`, `.Net`). The fix moves the provider to
`bloodflow.download`, the rank-3 HTTP orchestration package, as
`bloodflow.engine.DownloadEngine.Http` — the same shape as `bloodflow.disk` implementing
`bloodflow.storage.StorageSink.File`. The contract package is a contract again
(`caps: []`, one dependency on `core`); `bloodflow.session` goes back to the base manifest;
`bloodflow.download` gains the `config` and `engine` dependencies the provider needs.

Two things the move itself surfaced, both fixed in the moved code:

- Test names must be unique per namespace: the provider test "a server that ignores the
  range restarts the body from zero" collided with the resume test of the same name, so the
  provider one is now "the engine restarts the body from zero when the server ignores the
  range".
- Fields are sealed to their own namespace: the layer body (which belongs to the contract's
  namespace by its qualified name) cannot write `HttpState` fields, so `initialize` calls
  `HttpState.note_initialized()` instead of writing `initialized` and `initialize_calls`
  itself. The same rule is why the layer calls namespace functions for everything else.
- `same_transfer` (three field equalities on a `CreateRequest`) stays a private copy in each
  provider: neither provider may reach into the other's private helpers, and the two
  `create_existing` implementations already mirror each other.

Verification after the move, Blood 0.0.30, `BLOOD_JOBS=2`, per-test timeout 60 s:
`blood load .` ok, `blood --all-errors check` ok, `blood lint` exit 0, full suite 1118
passed with the same one known sandbox DNS failure, `bloodflow.download` 110 passed,
`bloodflow.engine` 15 passed, `bloodflow.desktop` + `bloodflow.shell` + `bloodflow.storage`
+ `bloodflow.http` 426 passed. `docs/architecture.md` was regenerated from the manifests
(`--table`) so the graph, the counts (25 members, 68 edges) and the download row match.

One environment note, recorded because it stopped the run: the full suite stalled once in
the link step with the linker parked on a futex at zero CPU — the cause was the machine, not
a test. `/tmp` (a 512 MB tmpfs) was 100% full and available RAM was ~49 MB. The pinned
toolchain was moved off the tmpfs to `~/workspace/.blood-toolchain` (identical copy,
`diff -r` clean), stale test HOME directories were removed, and the suite runs with
`BLOOD_JOBS=2` and a 60 s per-test timeout. No test hangs: with those limits the full
suite finishes in under a minute.
