# Stable engine contract v0

This specification is language- and transport-neutral. It deliberately does not define a Rust trait, Blood service, C struct layout, JSON endpoint, or protobuf schema. Bindings may vary; observable semantics may not.

## Goals

- Support `create`, `start`, `pause`, `resume`, `cancel`, `status`, `statistics`, and `shutdown` explicitly.
- Adapt current Rust HTTP and BitTorrent behavior without removing it.
- Keep queue/schedule/database policy in the app.
- Make retries, duplicate commands, event loss, and shutdown outcomes unambiguous.
- Avoid values whose representation is unsafe across a future ABI.

## Versioning

Every provider reports:

- `contract_major`: incompatible semantic/layout generation;
- `contract_minor`: backward-compatible additions;
- `provider_id`: stable ASCII identifier, for example `rust-http`;
- `provider_version`: diagnostic string;
- capability flags.

A host rejects a different major version. Unknown fields and capabilities are ignored only when the chosen binding can safely skip them.

## Neutral scalar rules

- Task and request IDs are canonical lowercase UUID strings at serialized boundaries.
- Byte counts/rates are unsigned 64-bit logical values. A C binding must use fixed-width `uint64_t`, never `size_t` for persisted values.
- Durations use unsigned milliseconds; timestamps use signed Unix milliseconds.
- Paths are UTF-8 only in v0. The host rejects a destination it cannot represent and keeps native path authorization outside the provider.
- Enums use named values in text bindings and explicit validated integer discriminants in C.
- Text has explicit byte length and is never assumed NUL-terminated unless the binding says so.
- Secrets, URL credentials, browser tokens and raw authorization headers are not valid diagnostic fields.

## Provider capabilities

At minimum:

- protocols: `http`, `https`, `bittorrent`;
- `durable_recovery`;
- `segmented_transfer`;
- `task_rate_limit`;
- `upload_statistics`;
- `integrity_sha256`;
- `production_tls`;
- maximum concurrent tasks/segments if fixed.

A provider may advertise HTTPS only when its TLS path is approved for the deployment. The experimental Blood provider must report `production_tls = false` while official TLS guidance remains unchanged.

## Task request

`CreateRequest` contains:

- `request_id`: idempotency key for this command;
- `task_id`;
- `protocol`;
- `source_uri`;
- authorized destination descriptor/path;
- requested filename, if any;
- initial state: `created` or `queued` only;
- optional expected size and SHA-256 supplied by app policy;
- optional protocol resume envelope with a version and bounded bytes;
- limits: per-task rate and connection/segment ceilings;
- overwrite policy (v0 is `never` for HTTP final outputs unless explicitly authorized by torrent recovery).

The provider validates but does not reinterpret queue/category/schedule/rule metadata.

## Lifecycle states

Stable states are:

- `created`: registered, validated enough to inspect, no transfer running;
- `queued`: app has deferred start;
- `connecting`: resolving the host, dialling, and writing the request; ends when the request is on the wire;
- `initializing`: reading and validating the response, and checking recovery state;
- `resuming`: validating the checkpoint and the partial file before a continued transfer; ends when bytes flow, or when the transfer restarts from zero;
- `running`: transferring or, for a torrent capability, uploading after completion only when separately modeled;
- `pausing`: pause accepted, checkpoint not yet durable;
- `paused`: no transfer work is running and resumable state is checkpointed;
- `completed`: output finalized and required integrity check passed;
- `failed`: stopped with a stable error; may be retryable;
- `cancelling`: cancellation accepted, cleanup/checkpoint incomplete;
- `cancelled`: no transfer work remains; cleanup policy has finished.

Current Rust `Pending` maps to `created`, `Downloading` to `running`, and `Initializing`, `Queued`, `Paused`, `Completed`, `Failed`, `Cancelled` map directly. Transitional `pausing`/`cancelling` can be synthesized by an adapter until native engines expose them.

Minor addition: `connecting` and `resuming` are backward-compatible additions to this list — a host accepts them, and no existing state changes meaning. A provider that cannot tell the dial apart from response validation may report `initializing` for the whole pre-transfer phase, and one that cannot tell resume validation apart from the resumed transfer may report `running` once it has accepted the resume; the Blood provider distinguishes all three steps. `initializing` keeps its name and still covers the response-validation and recovery-checking step; only the dial, which it used to cover as well, now has its own name.

Terminal means `completed` or `cancelled`. `failed` is stopped but retryable by policy, so it is not terminal for command validation.

## State transition table

| From | Command | Result |
|---|---|---|
| absent | `create` | `created` or `queued`; must not start network/file transfer |
| `created`, `queued` | `start` | `connecting`, then `initializing`, then `running`/`completed`/`failed` |
| `connecting`, `initializing`, `running`, `resuming` | `pause` | `pausing`, then durable `paused` |
| `paused` | `resume` | `resuming`, then `running`/`completed`/`failed` |
| `failed` | `resume` | `resuming`, then `running`/`completed`/`failed`; retry only if error/provider marks retryable; clears transient error after acceptance |
| `connecting`, `initializing`, `running`, `resuming`, `pausing`, `paused`, `created`, `queued`, `failed` | `cancel` | `cancelling`, then `cancelled` |
| `completed`, `cancelled` | mutating command | `invalid_state`, except duplicate command with same request ID |
| any present state | `status`, `statistics` | authoritative snapshot, no state change |

`start` on `connecting`/`initializing`/`running`/`resuming`, `pause` on `paused`, and `cancel` on `cancelled` are idempotent success only when the request is a replay or the operation's desired state is already true. They must never create a second worker.

## Commands

### `create(request) -> CommandResult`

Registers a task without starting it. Duplicate `(task_id, request_id)` returns the original result. Reusing a task ID with different immutable input returns `conflict`. Success means the provider can answer `status`; it does not mean source reachability.

Existing Rust adapters implement this by constructing current tasks in `Paused`/`Queued` and must suppress auto-start.

### `start(task_id, request_id) -> CommandResult`

Starts a `created`/`queued` task. It returns after start acceptance, not after completion. Current adapters call `resume` after a dormant create.

### `pause(task_id, request_id, deadline_ms) -> CommandResult`

Requests cooperative stop. Success is returned only when status is durably `paused`, or the result explicitly says `accepted` and provides a completion token that can be waited/polled. A boundary must not call a mere in-memory flag durable pause.

### `resume(task_id, request_id) -> CommandResult`

Revalidates the source and checkpoint before transfer. Resource-validator mismatch may safely reset progress to zero and increments revision. Resume never trusts file length alone.

### `cancel(task_id, request_id, cleanup) -> CommandResult`

Stops work and applies `keep_partial` or `delete_partial` policy. Completed final output is never deleted by `cancel`. Deleting the user's completed file requires a separate product operation outside this contract.

### `status(task_id) -> TaskSnapshot`

Returns immutable task identity, provider ID, state, monotonically increasing `revision`, byte progress, total size if known, final path if reserved, retry count, last stable error, integrity result, and bounded/versioned resume metadata.

### `statistics(task_id) -> StatisticsSnapshot`

Returns revision/time, download and upload rates, downloaded/uploaded bytes, ETA if meaningful, active connections/workers, and optional protocol fields (peers, seeds, pieces). Missing metrics are absent/unsupported, never fabricated as zero unless zero is semantically true.

### `shutdown(mode, deadline_ms) -> ShutdownReport`

`graceful` stops accepting creates/starts, pauses/checkpoints recoverable tasks, and reports each task as `checkpointed`, `completed`, `cancelled`, or `failed`. `abort` is test/emergency-only. Shutdown is idempotent. A provider may not report success while workers can still write output.

## Command result

A command result contains:

- `outcome`: `applied`, `already_applied`, `accepted`, or `rejected`;
- current `revision` and state;
- optional completion token for an accepted asynchronous transition;
- optional stable error.

Bindings must not use “no exception” as the only success signal.

## Error model

Stable categories:

- `not_found`;
- `invalid_argument`;
- `invalid_state`;
- `unsupported_protocol`;
- `unsupported_capability`;
- `conflict`;
- `busy` / `limit_reached`;
- `network` (retryable flag and sanitized phase/status);
- `tls` (sanitized; no secrets/cert bytes by default);
- `source_changed`;
- `integrity_mismatch`;
- `filesystem` (sanitized operation, no unrestricted local path);
- `checkpoint_corrupt`;
- `provider_unavailable`;
- `provider_fault`;
- `shutdown`;
- `internal` as a last resort.

Every error includes a stable code, safe message, retryable boolean, and optional bounded details. Rust `EngineError::Internal(String)` must be mapped to a more specific category where evidence exists before exposing it across a boundary.

## Revisions and events

Every visible mutation increments `revision`. Events have:

- provider/task ID;
- revision;
- event kind (`state_hint`, `progress_hint`, `statistics_hint`, `error_hint`);
- occurrence time.

Events may be coalesced or dropped. They contain no state that cannot be recovered with `status`/`statistics`. Completion is confirmed by a snapshot, not by receiving an event.

## Persistence and resume envelopes

The app/database remains the durable record owner. Provider resume data is:

- bounded by a host-defined maximum;
- versioned independently from the contract;
- treated as untrusted on restore;
- written atomically with the corresponding task revision;
- never a database connection string or native pointer.

For current Rust adapters, repository writes remain internal during the transition. A durable Blood provider is prohibited until the host persistence port and crash-ordering tests exist.

## Conformance requirements

Every provider/adapter must pass the same cases:

1. create does not transfer;
2. start is single-worker and idempotent;
3. pause reaches a durable checkpoint and progress stops;
4. resume preserves validated bytes and restarts changed sources;
5. cancel obeys cleanup and cannot delete completed output;
6. recovery rejects oversized, overlapping or inconsistent resume state;
7. event loss does not change eventual status;
8. shutdown leaves no writer and returns a per-task report;
9. rate limits apply to the aggregate task, not independently per segment;
10. output bytes match a deterministic fixture and required SHA-256;
11. paths cannot escape the authorized destination;
12. unknown versions/enums/lengths fail closed.
