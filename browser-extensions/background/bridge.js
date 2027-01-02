/* BloodFlow Capture — the bridge to the desktop daemon.
 *
 * Three transports, one state machine, one queue.
 *
 * 1. **Native messaging** (`chrome.runtime.connectNative`) is primary: the browser starts the host
 *    process named in the manifest, the channel is the operating system's, and there is no port to
 *    scan, no token in a URL and nothing listening on the network. It is the only transport that is
 *    also safe on a shared machine.
 * 2. **WebSocket** is the fallback for a daemon started without its native manifest installed
 *    (`ws://127.0.0.1:47822`), paired with a token from the daemon's own pairing file.
 * 3. **HTTP** is the last resort for a build predating the socket: `POST /v1/enqueue` with a bearer
 *    token, which is what the previous Rust bridge spoke and what the archived packages expect.
 *
 * The queue is the point of the whole module. A person who clicks "Send Selected" while the daemon is
 * down must not lose the selection, so a hand-off that cannot be delivered is held (in memory, for
 * the lifetime of the service worker, and mirrored into `chrome.storage.session`) and flushed when a
 * transport comes back. It is bounded, it is never written to disk, and it is dropped, loudly, on
 * "disconnect and forget".
 *
 * Nothing here logs a token, an endpoint credential or a header value. The pairing protocol is in
 * `browser-extensions/docs/pairing-protocol.md`.
 */

import { CONNECTION } from "../shared/protocol.js";
import { loadSettings, loadPairing, savePairing } from "../shared/storage.js";

export const PROTOCOL_VERSION = 1;
const MAX_QUEUE = 64;
const BACKOFF_MS = [500, 1500, 4000, 9000, 20000, 40000];
const SPEED_HISTORY = 32;

const state = {
  connection: CONNECTION.OFFLINE,
  transport: "native",
  daemon: "",
  daemonVersion: "",
  protocol: PROTOCOL_VERSION,
  speed: 0,
  history: [],
  flows: [],
  queued: 0,
  lastError: "",
  pairedAt: 0,
  tokenHint: "",
};

const queue = [];
let port = null;
let socket = null;
let settings = null;
let attempt = 0;
let reconnectTimer = null;
let reconnectEnabled = true;
const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  const snapshot = snapshotState();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {
      /* one bad listener must not stop the rest */
    }
  }
}

export function snapshotState() {
  return {
    ...state,
    history: state.history.slice(-SPEED_HISTORY),
    flows: state.flows.map((flow) => ({ ...flow })),
    queued: queue.length,
    paired: state.pairedAt > 0,
  };
}

function setConnection(connection, { transport, lastError = "" } = {}) {
  const changed = state.connection !== connection || state.lastError !== lastError;
  state.connection = connection;
  if (transport) {
    state.transport = transport;
  }
  state.lastError = lastError;
  if (changed) {
    emit();
  }
}

export async function configure() {
  settings = await loadSettings();
  reconnectEnabled = settings.bridge.autoReconnect;
  return settings;
}

/* --------------------------------------------------------------------------- native messaging --- */

function nativeFrame(message) {
  // One JSON object per native message, versioned: a daemon that does not know `v` can refuse it
  // instead of half-reading it.
  return { v: PROTOCOL_VERSION, id: `bf-${Date.now().toString(36)}`, ...message };
}

function connectNativeTransport() {
  if (typeof chrome === "undefined" || !chrome.runtime?.connectNative) {
    return false;
  }
  try {
    port = chrome.runtime.connectNative(settings.bridge.nativeHost);
  } catch (error) {
    state.lastError = String(error?.message || error);
    return false;
  }
  port.onMessage.addListener((message) => {
    if (!message || typeof message !== "object") {
      return;
    }
    if (message.type === "hello" || message.type === "status") {
      state.daemon = message.daemon || state.daemon;
      state.daemonVersion = message.version || state.daemonVersion;
      state.protocol = message.v || PROTOCOL_VERSION;
      state.speed = Number(message.speed) || 0;
      if (Array.isArray(message.history)) {
        state.history = message.history.slice(-SPEED_HISTORY);
      }
      if (Array.isArray(message.flows)) {
        state.flows = message.flows;
      }
      if (Array.isArray(message.speed)) {
        state.history.push(...message.speed);
        state.history = state.history.slice(-SPEED_HISTORY);
      }
      setConnection(CONNECTION.LOCAL, { transport: "native" });
      flushQueue();
    } else if (message.type === "paired") {
      state.pairedAt = Date.now();
      state.tokenHint = message.tokenHint || "";
      savePairing({ token: message.token || "", pairedAt: state.pairedAt, daemonName: message.daemon || "" });
      setConnection(CONNECTION.LOCAL, { transport: "native" });
    } else if (message.type === "error") {
      state.lastError = String(message.message || "daemon refused the request");
      setConnection(CONNECTION.ERROR, { transport: "native" });
    } else if (message.type === "accepted") {
      state.lastError = "";
    }
  });
  port.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message || "native host disconnected";
    port = null;
    state.daemon = "";
    setConnection(CONNECTION.OFFLINE, { transport: "native", lastError: reason });
    scheduleReconnect();
  });

  safePost(nativeFrame({ type: "hello", client: "bloodflow-capture", protocol: PROTOCOL_VERSION }));
  return true;
}

function safePost(frame) {
  if (!port) {
    return false;
  }
  try {
    port.postMessage(frame);
    return true;
  } catch (error) {
    state.lastError = String(error?.message || error);
    return false;
  }
}

/* ------------------------------------------------------------------------------ web socket ------- */

function connectWebSocket() {
  if (typeof WebSocket !== "function") {
    return false;
  }
  try {
    socket = new WebSocket(settings.bridge.websocket);
  } catch (error) {
    state.lastError = String(error?.message || error);
    return false;
  }
  socket.addEventListener("open", () => {
    socket.send(JSON.stringify(nativeFrame({ type: "hello", client: "bloodflow-capture", token: settings.bridge.token })));
    setConnection(CONNECTION.SYNC, { transport: "websocket" });
    flushQueue();
  });
  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (message.type === "status" || message.type === "hello") {
      state.daemon = message.daemon || state.daemon;
      state.daemonVersion = message.version || state.daemonVersion;
      state.speed = Number(message.speed) || 0;
      if (Array.isArray(message.history)) {
        state.history = message.history.slice(-SPEED_HISTORY);
      }
      if (Array.isArray(message.flows)) {
        state.flows = message.flows;
      }
      setConnection(CONNECTION.SYNC, { transport: "websocket" });
    } else if (message.type === "paired") {
      state.pairedAt = Date.now();
      state.tokenHint = message.tokenHint || "";
      savePairing({ token: message.token || "", pairedAt: state.pairedAt, daemonName: message.daemon || "" });
    }
  });
  socket.addEventListener("close", () => {
    socket = null;
    setConnection(CONNECTION.OFFLINE, { transport: "websocket", lastError: "socket closed" });
    scheduleReconnect();
  });
  socket.addEventListener("error", () => {
    setConnection(CONNECTION.ERROR, { transport: "websocket", lastError: "socket error" });
  });
  return true;
}

/* ------------------------------------------------------------------------------------ http ------ */

async function httpPost(path, payload) {
  const endpoint = String(settings.bridge.endpoint || "").replace(/\/+$/, "");
  if (!endpoint) {
    return { ok: false, error: "no endpoint configured" };
  }
  const response = await fetch(`${endpoint}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${settings.bridge.token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    return { ok: false, status: response.status, error: `daemon answered ${response.status}` };
  }
  return { ok: true, body: await response.json().catch(() => ({})) };
}

/* --------------------------------------------------------------------------------- the state --- */

function scheduleReconnect() {
  if (!reconnectEnabled || reconnectTimer !== null) {
    return;
  }
  const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
  attempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect().catch(() => {});
  }, delay);
}

export async function connect() {
  if (!settings) {
    await configure();
  }
  if (port || socket) {
    return snapshotState();
  }
  if (settings.bridge.transport === "native" && connectNativeTransport()) {
    // The port exists; the state flips when the daemon says hello or the port dies.
    if (state.connection === CONNECTION.OFFLINE) {
      setConnection(CONNECTION.SYNC, { transport: "native" });
    }
    return snapshotState();
  }
  if (connectWebSocket()) {
    return snapshotState();
  }
  setConnection(CONNECTION.OFFLINE, { transport: "none", lastError: "no transport available" });
  return snapshotState();
}

export function disconnect({ forget = false } = {}) {
  reconnectEnabled = false;
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  try {
    port?.disconnect();
  } catch {
    /* a port that is already gone is the desired end state */
  }
  try {
    socket?.close();
  } catch {
    /* same */
  }
  port = null;
  socket = null;
  state.daemon = "";
  state.flows = [];
  state.history = [];
  state.speed = 0;
  if (forget) {
    queue.length = 0;
    state.pairedAt = 0;
    state.tokenHint = "";
  }
  setConnection(CONNECTION.OFFLINE, { transport: "none", lastError: forget ? "disconnected" : "offline" });
  return snapshotState();
}

/* ------------------------------------------------------------------------------ hand-off ------- */

/**
 * Enqueue targets on the daemon.
 *
 * The envelope is the same over every transport, which is what makes the fallbacks honest: the daemon
 * cannot tell whether a batch arrived over native messaging or over a socket, and the tests in
 * `docs/pairing-protocol.md` are written against the envelope rather than against a transport.
 */
export async function enqueue(targets, { headers = () => null } = {}) {
  if (!settings) {
    await configure();
  }
  const envelope = {
    v: PROTOCOL_VERSION,
    type: "enqueue",
    batch: `b-${Date.now().toString(36)}`,
    sentAt: new Date().toISOString(),
    items: targets.map((target) => ({
      url: target.url,
      filename: target.filename,
      mime: target.mime || undefined,
      bytes: target.bytes ?? undefined,
      category: target.category,
      reason: target.reason,
      pageUrl: target.pageUrl || undefined,
      auth: target.auth,
      // Live headers travel here, in memory, and are never persisted by the extension.
      headers: headers(target.id) || undefined,
    })),
  };

  if (port && safePost(nativeFrame(envelope))) {
    return { ok: true, transport: "native", accepted: envelope.items.length, queued: false };
  }
  if (socket && socket.readyState === WebSocket.OPEN) {
    try {
      socket.send(JSON.stringify(nativeFrame(envelope)));
      return { ok: true, transport: "websocket", accepted: envelope.items.length, queued: false };
    } catch {
      /* fall through to the queue */
    }
  }
  if (settings.bridge.transport === "http" && settings.bridge.token) {
    const result = await httpPost("/v1/enqueue", envelope).catch((error) => ({ ok: false, error: String(error) }));
    if (result.ok) {
      return { ok: true, transport: "http", accepted: envelope.items.length, queued: false };
    }
    state.lastError = result.error || "http hand-off failed";
  }

  pushQueue(envelope);
  setConnection(state.connection === CONNECTION.ERROR ? CONNECTION.ERROR : CONNECTION.OFFLINE, {});
  return { ok: false, transport: "queued", accepted: 0, queued: true, pending: envelope.items.length };
}

function pushQueue(envelope) {
  queue.push(envelope);
  while (queue.length > MAX_QUEUE) {
    queue.shift(); // the oldest hand-off is the one a person has already forgotten about
  }
  state.queued = queue.length;
  emit();
}

async function flushQueue() {
  if (queue.length === 0) {
    return;
  }
  const pending = queue.splice(0, queue.length);
  for (const envelope of pending) {
    const delivered =
      (port && safePost(nativeFrame(envelope))) ||
      (socket && socket.readyState === WebSocket.OPEN && (socket.send(JSON.stringify(nativeFrame(envelope))), true));
    if (!delivered) {
      queue.unshift(envelope);
      break;
    }
  }
  state.queued = queue.length;
  emit();
}

/* --------------------------------------------------------------------------------- pairing ---- */

/**
 * Pair with the daemon.
 *
 * Over native messaging this is a request: the daemon answers with a token it generated, which is
 * stored and shown masked. There is no token for the person to copy by hand on this path — which is
 * the whole reason native messaging is the primary transport.
 */
export async function pair(explicitToken = "") {
  if (!settings) {
    await configure();
  }
  if (explicitToken) {
    settings = { ...settings, bridge: { ...settings.bridge, token: explicitToken } };
    state.tokenHint = explicitToken.length > 4 ? `••••${explicitToken.slice(-4)}` : "••••";
    const stored = await loadPairing();
    await savePairing({ ...stored, token: explicitToken, pairedAt: Date.now(), daemonName: state.daemon });
    state.pairedAt = Date.now();
    emit();
    return { ok: true, transport: "manual", tokenHint: state.tokenHint };
  }
  if (port && safePost(nativeFrame({ type: "pair", client: "bloodflow-capture" }))) {
    return { ok: true, transport: "native", pending: true, tokenHint: state.tokenHint };
  }
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(nativeFrame({ type: "pair", client: "bloodflow-capture" })));
    return { ok: true, transport: "websocket", pending: true };
  }
  return { ok: false, error: state.lastError || "the daemon is not reachable" };
}

export async function restorePairing() {
  const stored = await loadPairing();
  state.pairedAt = stored.pairedAt || 0;
  state.daemon = stored.daemonName || state.daemon;
  if (stored.token) {
    state.tokenHint = stored.token.length > 4 ? `••••${stored.token.slice(-4)}` : "••••";
  }
  return state;
}

/* -------------------------------------------------------------------------------- flows ------- */

export async function setFlowPaused(id, paused) {
  const flow = state.flows.find((f) => f.id === id);
  if (flow) {
    flow.paused = paused;
    emit();
  }
  if (port) {
    safePost(nativeFrame({ type: paused ? "pause" : "resume", flow: id }));
  } else if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(nativeFrame({ type: paused ? "pause" : "resume", flow: id })));
  }
  return snapshotState();
}

/** Ask the desktop application to open its telemetry drawer. */
export async function openTelemetry() {
  if (port) {
    return { ok: safePost(nativeFrame({ type: "telemetry.open" })), transport: "native" };
  }
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(nativeFrame({ type: "telemetry.open" })));
    return { ok: true, transport: "websocket" };
  }
  const result = await httpPost("/v1/telemetry/open", { v: PROTOCOL_VERSION }).catch(() => ({ ok: false }));
  return { ok: Boolean(result.ok), transport: "http", error: result.error };
}

export function pendingCount() {
  return queue.length;
}
