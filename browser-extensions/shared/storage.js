/* BloodFlow Capture — settings, their defaults, and the one way to change them.
 *
 * `chrome.storage.local` is the only place anything is persisted, because the task is a local bridge
 * to a local daemon: there is no account, no sync storage and nothing that leaves the machine. Every
 * default below is the *quiet* one — interception off until asked for, automatic hand-off off, the
 * overlay off — so an install that never opens the options page captures nothing.
 *
 * The shapes are plain objects with primitives only: a settings blob has to survive a round trip
 * through JSON, because it is what the popup sends the worker and what the worker sends the daemon.
 */

export const SETTINGS_KEY = "bloodflow.capture.settings";
export const CAPTURES_KEY = "bloodflow.capture.targets";
export const PAIRING_KEY = "bloodflow.capture.pairing";
export const SETTINGS_VERSION = 1;

export const DEFAULTS = Object.freeze({
  version: SETTINGS_VERSION,

  // Appearance. `system` is the default because the desktop's default is System.
  appearance: "system",
  followDesktop: true,

  bridge: {
    // `native` is the primary transport: a real OS-level channel, no port, no token on the wire.
    transport: "native",
    nativeHost: "com.bloodflow.daemon",
    endpoint: "http://127.0.0.1:47821",
    websocket: "ws://127.0.0.1:47822",
    autoReconnect: true,
    // Never rendered in full, never logged: the popup shows `••••` and a length.
    token: "",
  },

  interception: {
    // Off until the person grants host access and says so.
    enabled: false,
    attachments: true,
    bulkMime: true,
    browserDownloads: true,
    autoHandoff: false,
    minBytes: 1048576,
    allowedDomains: [],
    blockedDomains: [],
  },

  overlay: {
    enabled: false,
    minStreams: 2,
  },

  queue: {
    pauseWhenOffline: true,
    categoryFilter: "all",
    regex: "",
    maxBytes: 0,
  },
});

/** A deep merge that only walks the defaults' own shape, so a stale or hostile blob cannot add keys. */
export function mergeSettings(base, patch) {
  if (!patch || typeof patch !== "object") {
    return base;
  }
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in out)) {
      continue; // unknown keys are dropped, not stored
    }
    const current = out[key];
    if (current && typeof current === "object" && !Array.isArray(current)) {
      out[key] = mergeSettings(current, value);
    } else if (Array.isArray(current)) {
      out[key] = Array.isArray(value) ? value.filter((v) => typeof v === "string") : current;
    } else if (typeof current === typeof value || current === undefined) {
      out[key] = value;
    } else if (typeof current === "number" && typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      out[key] = Number.isFinite(parsed) ? parsed : current;
    }
  }
  return out;
}

function chromeApi() {
  return typeof chrome !== "undefined" && chrome.storage ? chrome : null;
}

export async function loadSettings() {
  const api = chromeApi();
  if (!api) {
    return structuredClone(DEFAULTS);
  }
  const stored = await api.storage.local.get(SETTINGS_KEY);
  return mergeSettings(structuredClone(DEFAULTS), stored?.[SETTINGS_KEY]);
}

export async function saveSettings(settings) {
  const api = chromeApi();
  if (!api) {
    return settings;
  }
  await api.storage.local.set({ [SETTINGS_KEY]: settings });
  return settings;
}

export async function patchSettings(patch) {
  const current = await loadSettings();
  return saveSettings(mergeSettings(current, patch));
}

/** Settings and appearance changes, from anywhere, delivered to every open surface. */
export function onSettingsChanged(callback) {
  const api = chromeApi();
  if (!api || !api.storage.onChanged) {
    return () => {};
  }
  const listener = (changes, area) => {
    if (area !== "local" || !changes[SETTINGS_KEY]) {
      return;
    }
    callback(mergeSettings(structuredClone(DEFAULTS), changes[SETTINGS_KEY].newValue));
  };
  api.storage.onChanged.addListener(listener);
  return () => api.storage.onChanged.removeListener(listener);
}

export async function loadCaptures() {
  const api = chromeApi();
  if (!api) {
    return [];
  }
  const stored = await api.storage.local.get(CAPTURES_KEY);
  return Array.isArray(stored?.[CAPTURES_KEY]) ? stored[CAPTURES_KEY] : [];
}

export async function saveCaptures(targets) {
  const api = chromeApi();
  if (!api) {
    return;
  }
  // The capture list is a cache, not a record: it is bounded so a page with thousands of segments
  // cannot grow the extension's storage without limit.
  const bounded = targets.slice(0, 500);
  await api.storage.local.set({ [CAPTURES_KEY]: bounded });
}

export async function loadPairing() {
  const api = chromeApi();
  if (!api) {
    return { token: "", pairedAt: 0, daemonName: "" };
  }
  const stored = await api.storage.local.get(PAIRING_KEY);
  return stored?.[PAIRING_KEY] || { token: "", pairedAt: 0, daemonName: "" };
}

export async function savePairing(pairing) {
  const api = chromeApi();
  if (!api) {
    return pairing;
  }
  await api.storage.local.set({ [PAIRING_KEY]: pairing });
  return pairing;
}

/** The one-click reset the privacy section promises. */
export async function clearCaptures() {
  const api = chromeApi();
  if (!api) {
    return;
  }
  await api.storage.local.remove(CAPTURES_KEY);
}

/** `••••••••3f9a` — enough to tell two tokens apart, not enough to use one. */
export function maskToken(token) {
  const value = String(token || "");
  if (value.length === 0) {
    return "";
  }
  if (value.length <= 8) {
    return "•".repeat(value.length);
  }
  return `${"•".repeat(Math.min(10, value.length - 4))}${value.slice(-4)}`;
}
