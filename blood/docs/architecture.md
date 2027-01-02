# The BloodFlow workspace architecture

Twenty-five packages, one dependency direction, and a script that fails when either stops being true.
This document is the map; `blood/docs/tools/check_architecture.py` is the enforcement, and
`.github/workflows/blood-ci.yml` runs it on every push before the compiler is even downloaded.

The workspace pins one compiler release (`toolchain: "0.0.30"` in `blood/workspace.blood`), declares no
fetched packages, and every line that runs in a build is in this repository.

## 1. What the audit found

The rename that made the repository BloodFlow left the tree consistent but not *divided*: the
packages were named for what they were, not for what they were allowed to see. Four things were wrong
or unproven, and only one of them was a file move:

| Finding | Why it mattered | What changed |
| --- | --- | --- |
| **Configuration lived in two unrelated packages** — the types and range rules in `bloodflow.core`, the environment overrides in `bloodflow.session` | A leaf concern was at the bottom of the domain package, and its other half was inside the lifecycle package. Anything that only wanted to read a setting had to depend on the domain or on the application. | The new leaf `bloodflow.config` owns both halves: `Config`, its sections, its defaults, `ConfigError`, `Config.issues`, the `BLOODFLOW_*` overrides and the retired `NEXUS_*` aliases. It declares no capability, and its only dependency is `bloodflow.core`, for the connection ceiling its segment rule names. |
| **`bloodflow.desktop` declared a dependency on `bloodflow.core` that no file used** | An unused edge is coupling nobody chose; it also hid which package the application layer actually reads. | Removed. `bloodflow.app` and `bloodflow.conformance` lost the same dead edge once `Config` moved. |
| **Shutdown order was written twice** — `Session.stop` and `Session.stop_with_engine` each recorded the request, entered the drain and set the phase | Two copies of "the order is the contract" drift; the one nobody re-read is the one that is wrong. | One `Session.begin_stop`, called by both. The order (request → drain → phase → settle → publish → close) is defined once. |
| **Nothing enforced the declaration, only the use** | `blood check` proves a package uses only what it declares. It cannot prove the declaration is right: a cycle, a leaf with a dependency, a contract that asks for `.Fs`, a member missing from the workspace, a dependency nobody uses. | `check_architecture.py`: nine rules, all data-driven, run in CI. |

What was **not** changed, on purpose: no package was split or merged for looks, no capability was
added or removed to make a check pass, and no behaviour changed. Every count in this document is the
count the tree has.

## 2. The dependency graph

Read it bottom-up. A package may depend on anything in its own rank or a lower one, never above, so the
graph is acyclic by construction — and the checker still walks it, because a table of ranks is a thing
people edit.

```
rank 5  programs and proofs   app        conformance   windowhost   plates    shell     audit
rank 4  application services  session    desktop       runtime
rank 3  platform integration  download   disk          wire → net   net
rank 2  composition           pipeline   raster
rank 1  contracts             engine     http  transport  storage  render  window   config → core
rank 0  leaves                core       ui            platform
```

The authoritative edge list is the table below; the sketch above is only the shape.

The same graph, package by package, with the edges that exist and no others
(`python3 blood/docs/tools/check_architecture.py --verbose` prints this from the manifests):

| Rank | Package | Depends on | Capabilities |
| --- | --- | --- | --- |
| 0 | `bloodflow.core` | — | none |
| 0 | `bloodflow.platform` | — | none |
| 0 | `bloodflow.ui` | — | none |
| 1 | `bloodflow.config` | core | none |
| 1 | `bloodflow.engine` | core | none |
| 1 | `bloodflow.http` | core | none |
| 1 | `bloodflow.render` | ui | none |
| 1 | `bloodflow.storage` | core, http, transport | none |
| 1 | `bloodflow.transport` | core, http | none |
| 1 | `bloodflow.window` | ui | none |
| 2 | `bloodflow.pipeline` | core, http, transport, storage | none |
| 2 | `bloodflow.raster` | render, ui | none |
| 3 | `bloodflow.disk` | core, http, storage, transport | .Fs |
| 3 | `bloodflow.download` | config, core, disk, engine, http, net, storage, transport, wire | .Clock, .Fs, .Net |
| 3 | `bloodflow.net` | — | .Net |
| 3 | `bloodflow.wire` | net | .Net |
| 4 | `bloodflow.desktop` | disk, download, http, storage, ui, wire | .Clock, .Fs, .Net |
| 4 | `bloodflow.runtime` | config, core | .Clock, .Stdio |
| 4 | `bloodflow.session` | config, core, engine, runtime | .Clock, .Env, .Stdio |
| 5 | `bloodflow.app` | config, session, runtime, desktop, disk, storage | .Clock, .Env, .Stdio, .Fs, .Net |
| 5 | `bloodflow.audit` | — | .Clock, .Env, .Fs, .Net, .Scheduler |
| 5 | `bloodflow.conformance` | config, engine, runtime, session | .Clock, .Env, .Fs, .Net, .Stdio |
| 5 | `bloodflow.plates` | raster, render, ui | .Fs, .Stdio |
| 5 | `bloodflow.shell` | config, platform, ui, render, raster, window, desktop, download, disk, runtime, storage | .Clock, .Env, .Stdio, .Fs, .Net |
| 5 | `bloodflow.windowhost` | window, ui | .Stdio |

That table is generated: `python3 blood/docs/tools/check_architecture.py --table` prints it from
the manifests, so it cannot drift from the packages it describes.

Twenty-five members, 68 declared edges, five leaves (`core`, `ui`, `platform`, `net`, `audit` — a
package with no dependency and, for the last three, a capability instead) and five program roots. `bloodflow.config` sits
at rank 1 with a single edge to `core`: the segment ceiling it validates against is a domain fact
(`MAX_CONNECTIONS`), and restating the number in the configuration package would be a second source of
truth for it. The graph is
the same on all three platforms: no package is conditional, and nothing is behind a `target_os` switch
because Blood 0.0.30 has no such switch. Platform differences live *inside* `disk`, `net` and the
key map in `desktop`, behind the same interface on every host.

## 3. What each package is for, and what it exposes

`pub` items are the interface. Anything not listed as `pub` is private to its package and the compiler
enforces that; a package can only reach another package through its declared `deps` and its `pub` surface.

| Package | Responsibility | Public interface, in one line | Tests |
| --- | --- | --- | --- |
| `bloodflow.core` | Domain types: identifiers, protocol and lifecycle enums, structured errors, the create request, the download state machine, progress, snapshots, the capability set | `TaskId`, `RequestId`, `State`/`DownloadState`, `EngineError`, `CreateRequest`, `Progress`, `Snapshot`, `Capabilities`, `is_safe_filename`, redaction | 7 suites |
| `bloodflow.config` | Configuration and preferences: types, defaults, range rules, `ConfigError`, and the `BLOODFLOW_*`/`NEXUS_*` environment overrides | `Config`, `ApplicationConfig`, `DownloadsConfig`, `StorageConfig`, `LoggingConfig`, `FeatureFlags`, `Config.issues`, `Config.check`, `from_env`, `parse_u64`, `parse_level` | 2 suites |
| `bloodflow.ui` | Presentation contracts: tokens, themes, metrics, navigation, rows, search/order, responsive layout, empty/loading/error rules | `Theme`, `Tokens`, `Layout`, `Row`, `Screen`, `Navigation`, `TextStyle`, the metric constants | 8 suites |
| `bloodflow.engine` | The `DownloadEngine` service contract and its deterministic fixture | `DownloadEngine`, `CommandResult`, `ShutdownReport`, `ProviderInfo` wiring, `Memory` + `MemoryControl` | 1 suite |
| `bloodflow.http` | The HTTP(S) request contract: metadata, the in-memory collection, ordering, priorities, cancellation, failure, retry, integrity, snapshots, events, commands, handlers, invariants | `DownloadMetadata`, `Destination`, `Collection`, `Priority`, `RetryPolicy`, `Command`/`CommandResult`, `DownloadEvent`, `Invariants` | 19 suites |
| `bloodflow.transport` | The transport contract: methods, headers, status, request/response, the `HttpTransport` service, response validation, the fetch run, body chunks | `HttpTransport`, `HttpRequest`, `HttpResponse`, `ResponseCheck`, `HttpFetch`, `BodyStream`, `BodySink` | 7 suites |
| `bloodflow.storage` | The storage contract: destination, lifecycle, `StorageSink`, the in-memory backend | `StorageTarget`, `StorageState`, `StorageSink`, `StorageControl` | 2 suites |
| `bloodflow.pipeline` | The whole flow over a fixture transport and memory storage, deterministically | `PipelineResult`, `run` | 1 suite |
| `bloodflow.render` | The renderer's vocabulary: the paint list, glass layers, effect levels, damage tracking | `PaintList`, `Paint`, `Layer`, `Elevation`, `Damage`, `Area` | 1 suite |
| `bloodflow.raster` | The CPU reference backend: paint list to pixels, a PNG encoder, compositing arithmetic | `Surface`, `render`, `Png` | 1 suite |
| `bloodflow.window` | The window lifecycle as a state machine, the frame pump with its two budgets, input intents, display scaling, the draw list | `Window`, `Stage`, `FramePump`, `Intent`, `Display`, `DrawList` | 4 suites |
| `bloodflow.net` | One linear TCP connection, its bytes and its failure vocabulary | `Connection`, `Endpoint`, `NetError` | 3 suites |
| `bloodflow.wire` | A real HTTP/1.1 response: head parsing, four framings, bounded streaming body | `Head`, `ResponseStream`, `Framing` | 2 suites |
| `bloodflow.disk` | Real files: the path rule, staging, `fsync`, publish-by-rename | `Storage`, `staging_name`, path helpers | 3 suites |
| `bloodflow.download` | HTTP download orchestration: the URL rule, the GET, ranges, resume, the error vocabulary, the exchange, and the HTTP `DownloadEngine` provider with its retry executor | `begin`, `finish`, `begin_resume`, `finish_resume`, `Target`, `user_agent`, `DownloadError`, `DownloadEngine.Http`, `HttpSettings`, `run_with_retries` | 8 suites |
| `bloodflow.runtime` | Events, the bounded bus, shutdown coordination, the log sink | `Event`, `EventKind`, `Bus`, `Emit`, `ShutdownCoordinator`, `Stderr`, `now_ms` | 3 suites |
| `bloodflow.session` | The application session: phases, provider wiring, the event log, exit codes and diagnostics, the deterministic walkthrough | `Session`, `Phase`, `StartupError`, `begin_stop`, `stop`, `stop_with_engine`, `run_conformance` | 2 suites |
| `bloodflow.desktop` | The application layer without a window: the queue in front of the real engine, settings, shortcuts, interaction, notices, a loopback test listener | `Controller`, `Settings`, `Shortcut`, `Interaction`, `Notice` | 2 suites |
| `bloodflow.app` | The application entry point and lifecycle: load configuration, validate it, open the log sink, run the session, exit with a code | `main`, `run_foundation` | — |
| `bloodflow.conformance` | The deterministic end-to-end program over the fixture provider | `main` | — |
| `bloodflow.windowhost` | The scripted host feed: the window layer executed on a runner with no window | `main` | — |
| `bloodflow.plates` | Renders the design's screens to PNG files | `main` | — |
| `bloodflow.audit` | Runtime capability proofs for the pinned compiler: tests only, no product code | — | 3 suites |

## 4. The rules, and why each one exists

Each rule lives in `check_architecture.py` as data, so changing the architecture means editing a table
and reading a diff — not remembering a convention.

1. **Every workspace member is a package on disk, and every package on disk is a member.** Otherwise a
   package is silently never compiled.
2. **The package name matches its directory.** `bloodflow/config` is `bloodflow.config`.
3. **The toolchain is pinned exactly** (`0.0.30`), so a run is reproducible.
4. **No self-dependency, no duplicate dependency, no dependency on a non-member.**
5. **The declared dependencies are exactly the ones the code uses.** An unused edge is coupling nobody
   chose; an undeclared one would fail the compiler anyway, and this makes the printed graph the real
   graph. A test-only edge is allowed only through `TEST_ONLY_DEPS`, with its reason beside it.
6. **Leaves are leaves.** `core` and `ui` declare no dependency, so the domain and the presentation
   contract cannot reach the host, the filesystem or each other. `config` may depend on `core` and on
   nothing else: a setting is validated against the domain's limits, not against a platform.
7. **A dependency points at an equal or lower rank.** Contracts cannot depend on platform integration;
   platform integration cannot depend on the application layer; nothing depends on a program.
8. **Pure packages declare no capability.** `core`, `config`, `ui`, `engine`, `http`, `transport`,
   `storage`, `pipeline`, `render`, `raster` and `window` must keep `caps: []`. Only a program root
   declares an `entry`, and its entry belongs to it.
9. **A test file lives in its package's namespace or a sub-namespace of it**, so a test cannot reach a
   boundary the workspace does not declare.

What the compiler already enforces, and this script does not repeat: that a package only *uses* what it
declares (`blood check`), that capabilities are declared to be used, and that no capability is used
without being declared. The two checks are complementary: one proves the code matches the declaration,
the other proves the declaration matches the architecture.

## 5. Ownership and lifecycle of shared resources

Ownership is by construction: the value that owns a resource is the only thing that can reach it, and
Blood's move rules mean "shared" always means "passed down once", never "global".

| Resource | Owner | Created | Released |
| --- | --- | --- | --- |
| Configuration tree | the program root (`bloodflow.app.main`), then the session (a clone, immutable) | `Config.default()` then `from_env` | when the program returns; nothing mutates it afterwards, so a setting cannot change under a running download |
| Event bus (bounded, 256) | the session | `Session.begin` | `Session.stop` closes it; a second close is a no-op and publishes nothing |
| Shutdown coordinator | the session | `Session.begin` | `finish()` marks it stopped; the deadline is 5 000 ms |
| Identifier source | the session | `Session.begin` | with the session |
| Provider (engine) identity | the root provides the engine; the session records `ProviderInfo` | `Session.init_engine`, before `ready`, once | `stop_with_engine` settles every task through `DownloadEngine.shutdown(.Graceful, deadline)` |
| TCP connection | one transfer (`bloodflow.download`) | `begin` dials | `finish`/failure closes it; the connection has one life and one response |
| Staging file | one transfer, through `bloodflow.disk` | `begin` creates `<name>.bloodflow-part` | `finish` flushes, checks the length, renames; a cancel follows the configured partial-output policy |
| Rendered frames | the `plates` program | one run | written to `dist/plates`, published as a CI artifact |

There is no hidden global state: no mutable statics, no singleton, no thread-local. The only ambient
services are the host capabilities (`std.sys.*`, `std.Log`), and they are bound by `provide` at the one
place a program root may bind them.

## 6. Startup, shutdown, and failure

The order is written once per program root and everywhere else in the session, and it is the order the
tests assert.

```
bloodflow.app.main
  provide { Stdio, Env, Clock.Live }
    run_foundation
      Config.default() → from_env(…)            # configuration package; a bad value is named
      Config.issues(config)                      # validation, before anything is opened
      provide { runtime.Stderr(config.logging) } # the one log sink, at its real level
        foundation_app
          Session.begin(config, now)             # re-validates: a caller cannot skip the rule
          session.ready()                        # phase Starting → Ready, publishes ApplicationStarted
          session.stop()                         # begin_stop → finish: publish, then close the bus
```

- **Failure is a stage, not an exception path.** A configuration failure is `EXIT_CONFIG`, a start-up
  failure is `EXIT_STARTUP`, success is `EXIT_OK`; each is a named constant in `bloodflow.session`, and
  the diagnostic names the field or the stage that failed.
- **A provider failure aborts start-up.** `init_engine` leaves the session in `Starting`, publishes
  nothing and returns a `provider`-stage failure; there is no "run without an engine" state, which is
  what the test `a failed provider initialization aborts start-up instead of running without an engine`
  pins.
- **Shutdown is idempotent and ordered**: `begin_stop` records the request and enters the drain,
  `stop_with_engine` settles the provider, `finish` publishes `ApplicationShutdown` and closes the bus.
  A second stop publishes nothing (test), a stop before `ready` still records one clean shutdown (test),
  and the provider cannot be initialized after a stop (test).
- **Determinism is a design parameter.** The session takes its timestamp instead of reading a clock
  (`at_ms`), identifiers come from a counter, and the conformance program binds `Clock.Fixed`, so two
  runs print the same bytes. CI diffs them.
- **No cleanup path is unreachable.** The only resources with a lifetime longer than one call are the
  bus and the coordinator, both owned by the session, and both closed in `finish`. A program that
  returns early returns before either exists.

## 7. Test architecture

- **In-package suites.** 82 `*_tests.blood` files, 1119 cases, one suite per file, next to the code it
  tests. They compile only in a test build and use `test_caps` for the host services a fixture needs.
- **No network in a unit test.** The only packages that touch a socket in a test are `net`, `wire`,
  `download`, `desktop` and `audit`, and each one starts a loopback server on `127.0.0.1` and talks to
  itself. Nothing reaches the internet, and a test that cannot be honest about a host does not pretend.
- **Fixtures do not read global state.** A fixture builds its own directory under the OS temp directory
  and removes it in a `defer`; the event bus, the id source and the clock are constructed per test; the
  configuration tree is a value the test writes out in full rather than a mutated default.
- **Determinism is asserted, not assumed.** Where a program prints, CI runs it twice and diffs the
  bytes; where the renderer writes, CI compares two runs and reads the PNG headers back.
- **Boundaries are tested as rules.** This script is the dependency-boundary check; it runs before the
  compiler, so a violated boundary fails a build in seconds with the violating edge named.

## 8. Known architectural limitations

Written down because a document that only lists what is clean is a document that stops being read.

1. **There is no torrent package.** The protocol is recognised in `bloodflow.core` (`.BitTorrent`, with
   the capability flag `false`) and the engine is a planned row in
   `rust-migration-register.md`. An empty `bloodflow.torrent` would be a promise the repository cannot
   keep, so it does not exist; when the engine lands it will be a rank-1 contract plus a rank-3
   implementation, and the ranks table will say so.
2. **`Destination` lives in `bloodflow.http`.** It is a storage target, but `DownloadMetadata` embeds
   it, so the cheapest honest place today is the request contract. The consequence is the single
   test-only edge in the workspace (`bloodflow.disk` → `bloodflow.http`), recorded in `TEST_ONLY_DEPS`.
   The generated table above lists it, because a manifest cannot say "tests only" — the checker is where
   that distinction lives. Moving `Destination` down to `bloodflow.core` would remove the edge and touch
   12 files; that is a change to the request contract, not a tidy-up, so it is queued rather than
   smuggled in.
3. **`bloodflow.desktop` is the application layer, not the UI layer.** The queue, settings, shortcuts,
   notices and interaction states live there; `bloodflow.ui` is the presentation contract and
   `bloodflow.app` is the entry point. The name follows the phase that created it. Renaming it to
   `bloodflow.application` is a one-line manifest change plus a doc sweep, and it is deliberately not
   part of this change.
4. **`bloodflow.audit` is a package of tests only.** It exists so the capability proofs are compiled
   where they are read; it has no product code and nothing depends on it.
5. **Nothing here is concurrent.** Transfers are synchronous, one connection at a time, and the queue
   admits at most `max_concurrent` entries by counting rather than by spawning. There is therefore no
   synchronisation to review yet — and no claim of parallelism to defend.
6. **No packaging pipeline, so no shipped identity is observed.** The executable, application
   identifier and archive names are declared and tested as strings
   (`bloodflow.ui.product`), not seen in a built installer.

## 9. Changing the architecture

1. Edit the package's `package.blood` (name, deps, caps) and, if a rank moved, edit `RANKS` in
   `check_architecture.py` in the same commit.
2. Run `python3 blood/docs/tools/check_architecture.py` — it prints the new edge count and fails on any
   rule the change breaks, naming the edge.
3. Update this document: the graph table, the responsibility row, and the reason the boundary moved.
4. Run `blood check`, `blood lint` and `blood test`; the compiler is what proves the code matches the
   declaration the script just approved.
