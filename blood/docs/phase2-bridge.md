# Phase 2.48 — the daemon the extension was talking to

Phase 2.46 shipped a browser extension whose pairing protocol described a daemon that did not exist. The
extension said **Offline / Queueing** because it was offline, and `browser-extensions/docs/pairing-protocol.md`
said so in its first paragraph. This phase writes the other end: `bloodflow.bridge`, a program root in the
workspace, speaking the frames the extension already sends over the two transports the standard library can
carry — native messaging and loopback HTTP.

Native messaging is the transport that matters. The browser launches the process, the operating system
authenticates the channel, and there is no port to guess and no token for a person to copy. Loopback HTTP is
the fallback the extension already implements against the archived Rust bridge, and it is here so that
`curl` can be the second opinion on every frame.

## What was built

One package, six modules, one test file. Nothing is duplicated from `bloodflow.net` or `bloodflow.wire`, and
nothing in the rest of the workspace changed except two table rows in `docs/tools/check_architecture.py` and
one line in `workspace.blood`.

| file | what it owns |
| --- | --- |
| `bridge/package.blood` | the package's claims, its four capabilities and its `entry` |
| `bridge/src/protocol.blood` | the envelope as a value: `@derive(std.Json)` types, the error codes, validation |
| `bridge/src/frames.blood` | the 4-byte little-endian framing both transports share, and its bounds |
| `bridge/src/tokens.blood` | 24 random bytes as hex, a hint, and a comparison with no early exit |
| `bridge/src/http.blood` | request head and body, a header span, a bearer, a response |
| `bridge/src/queue.blood` | the 64-batch memory, keyed by `batch`, with eviction |
| `bridge/src/server.blood` | the daemon's state, `take` (what a frame means), and the loopback listener |
| `bridge/src/native.blood` | the origin check, `pair`, and the stdin/stdout loop |
| `bridge/src/main.blood` | `info`, `token`, `serve`, `native` — and the exit codes |
| `bridge/src/bridge_tests.blood` | everything the daemon decides, decided without a socket or a pipe |

The split is not cosmetic. `Daemon.take` is the only place a frame's `type` decides anything, and both
transports call it: the socket's job is to establish a bearer, the pipe's job is to trust the channel the
operating system gave it, and after that the two share one code path. That is why the HTTP server and the
native loop cannot drift apart — there is no second implementation to drift.

## The contract, frame by frame

| type | answer | where |
| --- | --- | --- |
| `hello` | `hello` with `daemon`, `version`, `protocol`, `paired` | `Daemon.take` |
| `pair` | `paired` with a minted `token` and `tokenHint` — native messaging only | `native.respond` |
| `enqueue` | `accepted` with `batch`, `accepted`, `rejected`, and `rejections` when any | `Daemon.enqueue` |
| `status.request` | `status` with `speed: 0` and the real queue depth | `Daemon.status` |
| `pause` / `resume` | `status`, naming no flows yet | `Daemon.take` |
| `telemetry.open` | `ui` with `opened: "telemetry"` | `Daemon.take` |
| anything else | `error` with `bad_request` | `Daemon.take` |

Every answer carries the request's `id`. Every refusal carries one of the protocol's six codes —
`unauthenticated`, `unsupported_version`, `bad_request`, `too_large`, `busy`, `internal` — and none of them
ever quotes a header value back, because a value in an answer is a value in a log.

## The bounds, and why each one is a constant

| bound | value | what it stops |
| --- | --- | --- |
| `MAX_FRAME` | 1 MiB | a peer announcing a length and expecting an allocation |
| `MAX_ITEMS` | 256 a batch | a page whose "Grab All" was a mistake becoming one queue entry |
| `MAX_TEXT` | 4096 bytes a URL | a field that is not a URL being stored as one |
| `CAPACITY` | 64 batches | a queue that grows for as long as the browser is open |
| `MAX_HEAD` | 8 KiB | a request head arriving one byte at a time forever |
| `MAX_BODY` | 1 MiB | a `Content-Length` that is really a memory request |

Each has a test. `tests` in `bridge_tests.blood` reach every refusal directly, because a refusal that is only
reachable through a socket is a refusal nobody will exercise.

## Decisions worth the paragraph

**Memory only, on purpose.** The queue is bounded and in memory, so a daemon that restarts forgets what it
accepted. That is the protocol's own trade (`pairing-protocol.md` § 8): a batch can contain live header
values, and a value on disk outlives the session that produced it. A restart therefore re-accepts a batch
that was delivered before it, which is the cost of not writing a cookie to disk.

**Idempotence keyed on `batch`.** A `batch` the daemon has answered is answered again with the first answer
and nothing is enqueued. The extension retries because a worker can be evicted mid-hand-off; without this, a
retry is a second download.

**Fail closed on a missing token.** With `BLOODFLOW_BRIDGE_TOKEN` unset, `serve` mints a token and prints only
its hint; a daemon with an empty token refuses every socket request. There is no mode where an unconfigured
bridge accepts hand-offs from any page that can reach the port, and `Daemon.paired` is the single place that
rule lives.

**The origin check is ours.** `allowed_origins` in the native messaging manifest is a hint the browser
enforces. `origin_allowed` checks the calling origin in the process, and when `BLOODFLOW_EXTENSION_ID` is set
the origin must name exactly that extension.

**No fabricated telemetry.** `status` answers `speed: 0` and the number of batches held. There is no engine
wired to this daemon yet, so a speed or a sparkline history would be a drawing of work that never started.
The popup's sparkline will be flat until that seam exists, and this document says so rather than letting the
UI imply otherwise.

## The seam this phase does not cross

A batch is validated, remembered and acknowledged; nothing is downloaded. Wiring the queue to
`bloodflow.desktop.Controller` means deciding three things this phase deliberately leaves to the next one:

1. What `Item` becomes — `bloodflow.http.Destination` plus the storage contract — including which category
   maps to which destination directory.
2. Where the replay headers go. `headers` in the frame is documented as coming from memory only; the daemon
   has no header type that carries an `Authorization` value without also being able to log it.
3. What a rejection means after acceptance. Today an item is either valid enough to be remembered or refused
   before it is; a queue that can fail later needs a state the popup can render.

Naming them is the honest alternative to a `TODO` that hides a design decision inside a function body.

## What is deliberately not here

- **No WebSocket transport.** `ws://127.0.0.1:47822` would need SHA-1, base64 and frame masking, none of which
  the standard library has. That is a phase of its own, not an afternoon inside this one; the extension's
  transport order already falls through to HTTP.
- **No TLS, no IPv6, no remote host.** `SocketAddr.localhost` is the only address the server names.
- **No file, no clock, no process, no scheduler.** `caps: [.Env, .Net, .Random, .Stdio]` is the whole list, so
  the compiler — not a review — guarantees the daemon cannot write to disk or start anything.
- **No concurrency.** One connection is answered and closed before the next is accepted. A bridge two tabs can
  saturate is a bridge whose bounds are not real.

## How it is checked

`python3 blood/docs/tools/check_architecture.py --root blood` reads the tables this phase edited:

```
packages: 26  members: 26  toolchain: 0.0.30
edges: 55  leaves: 6  roots: 6
architecture: ok — every rule in check_architecture.py holds
```

`bloodflow.bridge` is a rank-5 root with no dependencies, which is why the leaf count and the root count each
moved by one and the edge count did not move at all. The package has an `entry` and is therefore allowed to
be a program; it declares four capabilities and no `ffi`, which is what keeps it inside the standard library.

`blood test` runs `bridge_tests.blood` on the same three runners as the rest of the workspace. The tests cover
the frame parser (one frame, two frames in one read, a truncated frame, a length past the cap), the envelope
(unknown keys skipped, a newer protocol refused as `unsupported_version` rather than `bad_request`, every
error code), validation (no URL, a non-HTTP URL, zero items, 257 items), the token (48 hex characters, the
hint, a comparison that does not stop at the first difference), request parsing (head, length, bearer, a
duplicated length), the daemon (an unpaired caller learns nothing, a paired enqueue is accepted once and
repeats the first answer, an unknown path and an unknown type are answered), the queue (eviction, `seen`), the
port parser, and the two configuration paths (`Env.Empty` yields a daemon that refuses everything; an origin
must be an extension origin).

`blood run bloodflow.bridge.main` runs `info`, which prints the name, version, protocol, endpoint, native host
name and whether a token is configured — no token, only its hint. That is the smoke check that proves the
program root links and runs on each runner.

## What this phase cannot claim

- **No browser has connected.** `chrome.runtime.connectNative` needs a browser and an installed host manifest;
  CI has neither. The loop is exercised as a value (`Reader.next` over bytes, `respond` over a payload), not
  as a process a browser launched.
- **No extension has hand-off over a real socket.** The HTTP facade is tested as `Daemon.handle` over three
  strings. `read_request` and `write_response` need a descriptor, and the socket path is covered only by
  compiling.
- **macOS and Windows are compiled, not run here.** The loopback listener, `getentropy` and the origin check
  all go through `std.sys`, which has its own per-platform layers; a green Linux job is not a claim about
  Win32 native messaging.
- **The sparkline stays flat.** No engine, no speed, as stated above.

## Running it

```bash
# A pairing token for the extension's options page.
blood run bloodflow.bridge.main -- token

# The loopback daemon. Its token is the environment's, or a fresh one whose hint is printed.
BLOODFLOW_BRIDGE_PORT=47821 blood run bloodflow.bridge.main -- serve

# The transport a browser uses, with the origin the browser passes as the first argument.
blood run bloodflow.bridge.main -- native chrome-extension://<extension-id>/

# What this build is; also the smoke check CI runs.
blood run bloodflow.bridge.main
```

The native messaging manifest the extension expects is `com.bloodflow.daemon` with
`"type": "stdio"` and a `path` that points at the daemon, exactly as `pairing-protocol.md` § 2 spells it.
Installing it is a packaging step, not a code one, and this phase does not ship an installer — the README
says where the file goes on each platform rather than pretending a `blood run` can register it.
