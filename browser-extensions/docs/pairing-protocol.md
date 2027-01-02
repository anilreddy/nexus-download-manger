# BloodFlow Capture — pairing protocol, v1

> **Status: implemented on the daemon side for two of the three transports.** `blood/bloodflow/bridge`
> reads and answers these frames over **native messaging** (the primary transport) and **loopback HTTP**;
> the **WebSocket** transport in § 1 is not implemented, because the standard library has no WebSocket and
> that transport would mean hand-writing SHA-1, base64 and frame masking. The daemon validates, remembers
> (bounded at 64 batches), acknowledges and answers every frame, and does not start a download yet — the
> queue is not wired to the transfer engine. `blood/docs/phase2-bridge.md` says what that means for
> `status`: `speed` is `0` rather than invented.

The extension has exactly one job beyond scanning pages: hand a list of targets to a process on the
same machine. There are three ways to reach that process, and they carry the same frames.

## 1. Transports

| transport | how | who starts it | when it is used |
| --- | --- | --- | --- |
| **Native messaging** | `chrome.runtime.connectNative("com.bloodflow.daemon")` | the browser launches the host | primary; no port, no token on the wire |
| **WebSocket** | `ws://127.0.0.1:47822` | the daemon | daemon running without the native manifest |
| **HTTP** | `POST http://127.0.0.1:47821/v1/enqueue` | the daemon | legacy builds; the previous Rust bridge's shape |

All three are loopback- or OS-channel only. The extension contains no code path that can reach a
remote host: there is no configurable hostname, only a port and a path.

## 2. Native messaging host manifest

The daemon installs a host manifest for `com.bloodflow.daemon`:

```json
{
  "name": "com.bloodflow.daemon",
  "description": "BloodFlow download daemon",
  "path": "/usr/local/bin/bloodflowd",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://<extension-id>/"]
}
```

`path` is the daemon binary itself (or a launcher that speaks the protocol on stdin/stdout). The
browser passes the calling extension's origin in `argv[1]`; the daemon must refuse a caller whose
origin is not in its own allowlist, because `allowed_origins` is a hint the browser enforces and the
process should not rely on a hint.

## 3. Framing

Every message is **one JSON object**, UTF-8, no trailing newline requirement, prefixed on native
messaging and on the socket by the transport's own length encoding (native messaging: 4-byte
little-endian length; WebSocket: one text frame; HTTP: one request body).

```json
{ "v": 1, "id": "bf-lz3k9a-4f1", "type": "hello", "client": "bloodflow-capture" }
```

| field | type | meaning |
| --- | --- | --- |
| `v` | integer | protocol version; a daemon that does not know it must answer `error` |
| `id` | string | request correlation, echoed in the reply |
| `type` | string | one of the types below |
| `token` | string | pairing token, only in `hello` on socket transports |

Unknown fields are ignored. Unknown `type` values are answered with `error` — silence is not a valid
response, because a client that cannot tell "not understood" from "not delivered" will retry forever.

## 4. Handshake

```
extension → daemon   { "v":1, "type":"hello", "client":"bloodflow-capture", "protocol":1, "token":"…" }
daemon → extension   { "v":1, "type":"hello", "daemon":"bloodflowd", "version":"2.4.1",
                       "protocol":1, "paired":true }
```

The daemon then pushes status whenever it changes:

```json
{ "v":1, "type":"status", "speed":7340032, "history":[…32 samples…],
  "flows":[{"id":"flow-1","name":"…","progress":0.42,"paused":false,"speed":7340032}],
  "queued":0 }
```

`history` is bytes-per-second, oldest first, at most 32 samples; the popup draws it as the sparkline.
`flows` is the daemon's own list, capped by the daemon — the extension renders three and counts the
rest.

On native messaging the handshake is identical, but `token` is omitted: the OS already established
which process is talking, and the daemon treats the channel as authenticated once it has validated
the caller's origin.

## 5. Pairing

Pairing exists for the transports where a channel is not already authenticated.

1. The person opens the daemon's UI and chooses **Pair a browser extension**. The daemon prints (and
   copies) a token: 32+ characters, base64url, generated from the OS CSPRNG.
2. In the extension's settings the person pastes it and clicks **Pair**.
3. The extension sends `{ "type":"hello", "token":"…" }`. The daemon verifies the token in constant
   time, replies `paired: true`, and may rotate the token, returning the new one in
   `{ "type":"paired", "token":"…", "tokenHint":"••••7c31" }`.

On native messaging the flow is the reverse: the extension sends `{ "type":"pair" }` and the daemon
answers with a token it generated. That is the whole reason native messaging is the default — there is
no string for a person to copy, and no window in which a token sits in a clipboard.

The extension stores the token in `chrome.storage.local` and renders it masked (`maskToken()` in
`shared/storage.js`). It is never logged, never placed in a URL, and never sent on a transport that
did not ask for it.

## 6. Hand-off

```json
{
  "v": 1,
  "type": "enqueue",
  "batch": "b-lz3k9a",
  "sentAt": "2026-12-30T10:04:11Z",
  "items": [
    {
      "url": "https://example.org/dist/tool-1.4.AppImage",
      "filename": "tool-1.4.AppImage",
      "mime": "application/octet-stream",
      "bytes": 92176384,
      "category": "packages",
      "reason": "download-attribute",
      "pageUrl": "https://example.org/downloads",
      "auth": { "hasReferer": true, "hasCookies": true, "hasAuthorization": false,
                "headerNames": ["content-type", "content-length", "referer", "cookie"] },
      "headers": { "referer": "https://example.org/downloads" }
    }
  ]
}
```

`auth` is the *description* of the original request; `headers` carries the values the daemon needs to
replay a signed URL, and it is populated from memory only — the extension never writes header values to
storage, and a target restored from storage therefore has `auth` and no `headers`.

Reply:

```json
{ "v":1, "id":"…", "type":"accepted", "batch":"b-lz3k9a", "accepted":1, "rejected":0 }
```

Rejections are per-item and named, so the popup can say which one failed rather than "1 failed":

```json
{ "v":1, "id":"…", "type":"accepted", "accepted":0, "rejected":1,
  "rejections":[{"url":"…","code":"too_large","message":"exceeds the configured limit"}] }
```

## 7. Other types

| type | direction | payload | answer |
| --- | --- | --- | --- |
| `pause` | extension → daemon | `flow` | `status` |
| `resume` | extension → daemon | `flow` | `status` |
| `telemetry.open` | extension → daemon | — | `{ "type":"ui", "opened":"telemetry" }` |
| `status.request` | extension → daemon | — | `status` |
| `error` | daemon → extension | `code`, `message` | — |

Error codes are stable strings: `unauthenticated`, `unsupported_version`, `bad_request`,
`too_large`, `busy`, `internal`.

## 8. Queueing and delivery

A hand-off that cannot be delivered is held **in the extension**, in memory, bounded to 64 batches,
and flushed in order when a transport returns. It is deliberately not persisted: a batch can contain
live header values, and a value on disk outlives the session that produced it. The popup shows
`Offline / Queueing` and the pending count; closing the browser discards what was queued, which the
settings page states in the same words.

The daemon must be idempotent on `batch`: a reconnect can deliver a batch twice, and the second
delivery is expected to answer `accepted` with the same count rather than downloading twice.

## 9. What this document does not claim

- The daemon implements § 3–§ 8 over native messaging and HTTP, not over WebSocket, and no
  batch has yet become a download.
- Nothing here has been exercised against a real socket or a real native host; the extension's side is
  exercised by `browser-extensions/test/` against the mock, and by loading the extension unpacked.
- The token format is a recommendation, not a wire requirement: any string the daemon can verify in
  constant time is a valid token.
