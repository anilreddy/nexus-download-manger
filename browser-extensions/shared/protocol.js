/* BloodFlow Capture — the vocabulary the four surfaces share.
 *
 * The service worker is the only place that owns state; the popup, the options page and the content
 * script ask it questions. Naming those questions in one file is what keeps a typo from becoming a
 * `switch` arm that silently never runs — every message is a constant here, and the worker's router
 * throws on anything it does not recognise rather than ignoring it.
 */

export const MESSAGE = Object.freeze({
  // Capture list
  CAPTURES_GET: "captures:get",
  CAPTURES_SCAN: "captures:scan",
  CAPTURES_CLEAR: "captures:clear",
  CAPTURES_REMOVE: "captures:remove",
  PAGE_REPORT: "page:report",

  // Hand-off to the daemon
  SEND_TARGETS: "queue:send",
  SEND_ALL: "queue:send-all",
  FLOW_PAUSE: "flow:pause",
  FLOW_RESUME: "flow:resume",
  TELEMETRY_OPEN: "daemon:telemetry-open",

  // Bridge
  BRIDGE_STATUS: "bridge:status",
  BRIDGE_CONNECT: "bridge:connect",
  BRIDGE_PAIR: "bridge:pair",
  BRIDGE_DISCONNECT: "bridge:disconnect",

  // Settings and appearance
  SETTINGS_GET: "settings:get",
  SETTINGS_PATCH: "settings:patch",
  THEME_SET: "theme:set",
  HOST_PERMISSION_REQUEST: "host:request",

  // Overlay
  OVERLAY_STATE: "overlay:state",
  OVERLAY_HANDOFF: "overlay:handoff",
});

/** Where the bridge currently is, as the popup renders it. */
export const CONNECTION = Object.freeze({
  LOCAL: "local",
  SYNC: "sync",
  OFFLINE: "offline",
  ERROR: "error",
});

export const CONNECTION_LABEL = Object.freeze({
  local: "Connected · Local IPC",
  sync: "WebSocket Sync",
  offline: "Offline / Queueing",
  error: "Disconnected",
});

/** The toolbar icon state derived from the connection and the capture count. */
export function toolbarState({ connection, capturing, count }) {
  if (connection === CONNECTION.ERROR) {
    return "error";
  }
  if (connection === CONNECTION.OFFLINE) {
    return "offline";
  }
  if (connection === CONNECTION.SYNC) {
    return "sync";
  }
  return capturing && count > 0 ? "capturing" : "idle";
}

/** A cheap request id, used to correlate a reply with its question in the worker's log. */
export function requestId() {
  return `bf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
