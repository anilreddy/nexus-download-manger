# BloodFlow — one identity, one name per thing

**The identity pass.** The repository was `nexus-download-manager` and the product was NEXUS. The
product-facing names moved in an earlier phase (`phase2-branding-bloodflow.md`); this pass finishes the
job inside the active implementation, so that a person reading the tree, an installer naming a file, a
service unit exporting a variable and a contributor writing an import all say the same word.

The rule is unchanged, and it is the reason this document has two halves rather than one:

> **A name a person reads moves. A name a person's data lives under is still read.**

## 1. What is called what

| Role | Value | Produced by |
| --- | --- | --- |
| Product | `BloodFlow Download Manager` | `product_name()` |
| Display name, window title, sidebar header | `BloodFlow` | `product_short()`, `product_window_title()` |
| Tagline | `Powered by Blood` | `product_tagline()` |
| Executable | `bloodflow` | `product_executable()` |
| Application identifier | `io.github.anilreddy.bloodflow` | `product_app_id()` |
| Configuration prefix | `BLOODFLOW_` | `product_env_prefix()` |
| Old configuration prefix, still read | `NEXUS_` | `product_legacy_env_prefix()` |
| Data directory name | `BloodFlow` | `product_data_dir_name()` |
| Database file name | `bloodflow.db` | `product_database_name()` |
| Release archive | `BloodFlow-<version>-<platform>-<arch>.<ext>` | `product_artifact_name(...)` |
| CI artifact | `bloodflow-plates` | `.github/workflows/blood-ci.yml` |
| Packages | `bloodflow.core`, `bloodflow.ui`, … | `blood/bloodflow/*/package.blood` |

Every string in that table comes from `blood/bloodflow/ui/src/product.blood` and is asserted by
`blood/bloodflow/ui/src/product_tests.blood` — including the negative assertions, which are the ones
that keep a rename from half-happening: no product-facing string contains `NEXUS`, the executable is one
lowercase word, the application identifier ends in it, and the archive name carries the version the
build reported rather than a default.

**Why `io.github.anilreddy.bloodflow`.** An identifier has to be unique, stable and owned by whoever
ships the build. This project owns no domain, so claiming one would be a lie in the one place the
operating system trusts it. It does own the repository that produces the build, and GitHub publishes
that owner as `anilreddy.github.io`, so the reverse-domain of the source of truth is the honest answer.

**Why `bloodflow` and not `BloodFlow`** for the executable: it is a file name on three filesystems at
once, typed from a terminal more often than clicked, and the product's own spelling is still what every
window, menu and installer *shows*.

## 2. The rename map

| Old | New |
| --- | --- |
| `blood/nexus/` | `blood/bloodflow/` |
| package `nexus.core` … `nexus.plates` (22) | `bloodflow.core` … `bloodflow.plates` |
| `namespace nexus.<pkg>;` | `namespace bloodflow.<pkg>;` |
| every qualified reference, e.g. `nexus.ui.Row` | `bloodflow.ui.Row` |
| program roots `nexus.app.main`, `nexus.conformance.main`, `nexus.windowhost.main`, `nexus.plates.main` | `bloodflow.app.main`, `bloodflow.conformance.main`, `bloodflow.windowhost.main`, `bloodflow.plates.main` |
| `NEXUS_MAX_CONCURRENT_DOWNLOADS`, `_MAX_SEGMENTS_PER_DOWNLOAD`, `_MAX_GLOBAL_CONNECTIONS`, `_CONNECT_TIMEOUT_MS`, `_REQUEST_TIMEOUT_MS`, `_MAX_RETRIES`, `_LOG_LEVEL`, `_DEFAULT_DIRECTORY`, `_DATABASE_PATH` | the same nine with a `BLOODFLOW_` prefix — the old names are still read (§4) |
| bootstrap log lines `nexus: ready`, `nexus: stopped` | `bloodflow: ready`, `bloodflow: stopped` (the CI assertion moved with them) |
| staging suffix `.nexus-part`, record suffix `.nexus-resume` | `.bloodflow-part`, `.bloodflow-resume` |
| `User-Agent: nexus/0.0.30` | `User-Agent: bloodflow/0.0.30` |
| workflow artifact `nexus-plates` | `bloodflow-plates` |
| `github.com/anilreddy/nexus-download-manager` in active documents | `github.com/anilreddy/BloodFlow` |

`crates/`, `Cargo.toml`, `Cargo.lock`, `vendor/`, `docs/legacy-rust/`, `LEGACY-RUST.md` and the two
archived helpers in `.github/scripts/` are **not** in this map: they are the withdrawn Rust
implementation, kept as history under their own names (§6).

## 3. The packages, and the boundary between them

Twenty-three members, one responsibility each — the graph, the ranks and the rules that keep them are
in [`architecture.md`](architecture.md). Capabilities are declared per package, so the compiler —
not a review — is what says a package cannot open a socket or read a file.

| Package | Responsibility | Capabilities | Depends on |
| --- | --- | --- | --- |
| `bloodflow.core` | domain types, validation, identifiers, capability set | none | — |
| `bloodflow.config` | the configuration tree: types, defaults, range rules, `BLOODFLOW_*` overrides | none | core |
| `bloodflow.ui` | design system and interface state: tokens, themes, metrics, rows, layout, states | none | — |
| `bloodflow.engine` | the `DownloadEngine` service contract and its fixture | none | core |
| `bloodflow.http` | the HTTP request/destination contract and its validation | none | core |
| `bloodflow.transport` | the transport contract: methods, headers, status, chunks | none | core, http |
| `bloodflow.storage` | the storage contract: destination, lifecycle, `StorageSink` | none | core, http, transport |
| `bloodflow.pipeline` | the whole flow over a fixture transport and memory storage | none | core, http, transport, storage |
| `bloodflow.runtime` | events, the bounded bus, shutdown, the log sink | `.Clock`, `.Stdio` | config, core |
| `bloodflow.session` | session phases, provider wiring, the shared walkthrough | `.Clock`, `.Env`, `.Stdio` | config, core, engine, runtime |
| `bloodflow.net` | one linear TCP connection, its bytes and its failures | `.Net` | — |
| `bloodflow.wire` | HTTP/1.1 head parsing, four framings, bounded streaming body | `.Net` | net |
| `bloodflow.disk` | real files: path rule, staging, `fsync`, publish-by-rename | `.Fs` | core, http, storage, transport |
| `bloodflow.download` | the executed download: URL rule, `GET`, ranges, resume | `.Fs`, `.Net` | core, disk, http, net, storage, transport, wire |
| `bloodflow.desktop` | the application without a window: settings, shortcuts, interaction, notices, the queue | `.Fs`, `.Net` | disk, download, http, storage, ui, wire |
| `bloodflow.window` | window lifecycle, frame pump, input intents, display scaling, draw list | none | ui |
| `bloodflow.render` | paint list, glass layers, effect levels, damage tracking | none | ui |
| `bloodflow.raster` | the CPU reference backend and a PNG encoder | none | ui, render |
| `bloodflow.app` | the bootstrap program root | `.Clock`, `.Env`, `.Stdio` | config, session, runtime |
| `bloodflow.conformance` | the deterministic end-to-end program | `.Clock`, `.Env`, `.Stdio` | config, engine, runtime, session |
| `bloodflow.windowhost` | the scripted host feed, executed on every runner | `.Stdio` | ui, window |
| `bloodflow.plates` | renders the design's screens to PNG files | `.Fs`, `.Stdio` | ui, render, raster |
| `bloodflow.audit` | capability proofs for the pinned compiler; tests only | `.Clock`, `.Env`, `.Fs`, `.Net`, `.Scheduler` | — |

Three boundaries are worth stating, because they are what the grouping is for:

- **Nothing depends on the interface except the interface's own shallow consumers.** `core` and `ui`
  depend on nothing; `desktop` and the four render/window packages sit above them; no contract knows a
  window exists.
- **Configuration is its own package.** `bloodflow.config` holds the types, the defaults, the range
  rules and the environment overrides; `bloodflow.core` holds the domain and nothing else, so a package
  that only reads a setting no longer has to reach into the domain, and the domain does not carry a
  settings tree it never uses. The single edge back — `config` → `core` — is the connection ceiling the
  segment rule names, not a general licence. See [`architecture.md`](architecture.md) §1.
- **There is no torrent package.** There is no torrent engine in this workspace, and no empty
  `bloodflow.torrent` shell that would suggest one: the protocol is recognised in `core`, and the engine
  is a planned row in the migration register, not a directory.

## 4. What is still read, and never written

`legacy_identifiers()` in `product.blood` is the list, with the reason beside each entry, and
`product_tests.blood` fails if an entry stops saying `NEXUS` or starts saying `BLOODFLOW` — the list is
read-only compatibility, so a new name on it means a rename quietly reversed itself.

| Identifier | Why it is still read |
| --- | --- |
| `NEXUS_DATA_DIR` | points at an existing data directory; the first Blood store must read it |
| `NEXUS_DATABASE_PATH` | points at an existing database file |
| the other eight `NEXUS_*` overrides | a shell profile or service unit already exports them |
| `<data dir>/NEXUS`, `<data dir>/nexus.db` | where the archived application keeps tasks, settings and history |
| `application.name = "NEXUS"` in an existing file | a value already on disk; only the default changed |
| the archived Rust `nexus-*` crates and `nexus` binary | the withdrawn implementation's own build graph |
| `NEXUS-<version>-<platform>.<ext>` | the assets the withdrawn betas were published under |
| `NexusBridge`, `nexus-send-link`, `X-Nexus-Auth`, `nexusBridgeSettings` | the browser extension's bridge vocabulary, spoken by the archived application's loopback server |

The mechanism is small and it is tested:

- `env_name(primary, legacy)` returns the name that answered — the new one when it is set, the old one
  when only that is, and the new one when neither is, so an unset variable keeps its default.
- The reader then reports a failure against **the variable that answered**, so a bad
  `NEXUS_MAX_SEGMENTS_PER_DOWNLOAD` is named as `NEXUS_MAX_SEGMENTS_PER_DOWNLOAD`, not silently
  translated into an error about a variable the person never wrote.
- `bloodflow/config/src/config_env_tests.blood` proves all three: the retired spelling is read, the new one wins when both are
  set, a bad retired value fails against its own name, and the nine pairs differ only in their prefix.

## 5. What did not change, and why

| Kept | Reason |
| --- | --- |
| `crates/`, `Cargo.toml`, `Cargo.lock`, `vendor/` | the archived Rust implementation. Editing its identifiers would be rewriting history with no build to check it; `LEGACY-RUST.md` is its door. |
| `docs/legacy-rust/`, the `NEXUS` prose in `docs/blood-migration/` | migration records that describe what was, in the names it was. |
| `assets/icons/nexus-app-icon-{32,64,128,256,1024}.png`, `nexus-app-icon.ico` | the archived build embeds those exact file names with `include_bytes!`. The BloodFlow marks (`bloodflow-app-icon.png`, `bloodflow-app.svg`, `bloodflow-mark-{light,dark}.svg`) are the identity the active tree and the README use. |
| `.github/scripts/ui-smoke.sh`, `.github/scripts/zbus-backport-check.sh` | archived Rust CI helpers, each carrying a banner saying so; no workflow invokes them. |
| branch names like `arena/5315ac2b-nexus-download-manager` inside phase reports | a record of which branch a change landed from. Renaming a branch would not rename the history it is describing. |
| tags `v0.5.0-beta.2`, `v0.1.0-beta.1` | the source anchors of the withdrawn betas, documented in `docs/legacy-rust/release-inventory.md`. |

## 6. What a person upgrading has to do

Nothing, to keep their data. In detail:

1. **Keep their variables.** The `NEXUS_*` spelling still works. To move to `BLOODFLOW_*`, set both for
   one release, then drop the old one — the new spelling wins when both are present, so the two cannot
   disagree.
2. **Keep their data directory.** `<data dir>/NEXUS` and `nexus.db` are still where the data is. No Blood
   store exists yet; the first one opens that path rather than creating a second, empty directory.
3. **Replace an installed NEXUS beta by hand.** It will not update itself: the assets it looks for were
   withdrawn with the beta releases, and BloodFlow starts a new version line at `1.0.0`.

## 7. What was verified, and what was not

Written down here rather than implied, because a rename is exactly the kind of change where a green
compile hides a stale string.

Run on this branch:

- `python3 -m py_compile scripts/*.py browser-extensions/build.py` and `bash -n` over
  `.github/scripts/*.sh`, for the scripts that still parse.
- A repository-wide sweep for `nexus`, `Nexus` and `NEXUS`, whose result is §5 — every remaining
  occurrence is in an archived file, a historical record, or the compatibility list.
- The Blood workspace itself: `load`, `check`, `lint`, `test`, the bootstrap run, the deterministic
  conformance pair, the window host run, and the seven rendered frames — on `ubuntu-latest`,
  `windows-latest` and `macos-latest`, in run
  [`53267479254`](https://github.com/anilreddy/BloodFlow/actions/runs/53267479254) at `4e463a1`: 991 of 991 cases
  passed on all three runners, in 76 suites.

Not run, and therefore not claimed:

- **No installer, no archive and no desktop entry was produced.** The packaging pipeline does not exist
  (`bloodflow-release-plan.md` §2), so the identifier, the executable name and the archive name in §1
  are *declared and tested as strings*, not observed in a built artifact. Nothing in this document
  should be read as "an installer was built".
- **No window was opened.** `bloodflow.plates` renders frames on a CPU with no display; that is what the
  CI artifact contains.
- **No Rust was compiled.** The archive is not built by any job, and the names kept for it in §5 are
  there so that it still *could* be, not because anything checks it.
