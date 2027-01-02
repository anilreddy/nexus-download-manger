/* BloodFlow Capture — the mock IPC adapter.
 *
 * The popup and the options page are ordinary HTML, so they can be opened from disk with no browser
 * extension at all. What is missing on that path is `chrome.*`, and this module supplies it: a
 * storage area backed by `localStorage`, a message port that answers exactly the questions the real
 * service worker answers, and a daemon that is not running — which is the honest state of this
 * repository today, because the Blood implementation has no bridge server yet.
 *
 * It is loaded only when `chrome.runtime.id` is absent, so it cannot shadow the real API, and every
 * reply it makes is marked `mock: true` — the popup renders a small "Preview" pill when it sees that
 * flag rather than pretending a daemon answered.
 */

import { MESSAGE, CONNECTION } from "./protocol.js";
import { DEFAULTS, SETTINGS_KEY, CAPTURES_KEY, PAIRING_KEY } from "./storage.js";

const NS = "bloodflow.preview.";

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(NS + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(NS + key, JSON.stringify(value));
  } catch {
    /* a preview with no storage still renders: the state is simply not remembered */
  }
}

/* --------------------------------------------------------------- a capture list worth looking at - */

const FIXTURES = [
  {
    id: "fx-1",
    url: "https://downloads.example.org/bloodflow/BloodFlow-2.4.1-x86_64.AppImage",
    filename: "BloodFlow-2.4.1-x86_64.AppImage",
    category: "packages",
    reason: "download-attribute",
    bytes: 92176384,
    host: "downloads.example.org",
    addedAt: Date.now() - 42_000,
  },
  {
    id: "fx-2",
    url: "https://cdn.example.net/media/lecture-07/master.m3u8",
    filename: "master.m3u8",
    category: "media",
    reason: "stream",
    bytes: null,
    host: "cdn.example.net",
    addedAt: Date.now() - 180_000,
    note: "14 streams",
  },
  {
    id: "fx-3",
    url: "https://mirror.example.com/datasets/urban-heat/urban-heat-2025.parquet",
    filename: "urban-heat-2025.parquet",
    category: "data",
    reason: "network-mime",
    bytes: 421_318_656,
    host: "mirror.example.com",
    addedAt: Date.now() - 320_000,
  },
  {
    id: "fx-4",
    url: "https://files.example.dev/releases/source/bloodflow-2.4.1.tar.gz",
    filename: "bloodflow-2.4.1.tar.gz",
    category: "archives",
    reason: "link",
    bytes: 18_743_296,
    host: "files.example.dev",
    addedAt: Date.now() - 610_000,
  },
  {
    id: "fx-5",
    url: "https://docs.example.org/wire-protocol.pdf",
    filename: "wire-protocol.pdf",
    category: "docs",
    reason: "network-attachment",
    bytes: 2_412_544,
    host: "docs.example.org",
    addedAt: Date.now() - 900_000,
  },
];

const STATE = {
  fails: 0,
  connected: true,
  detectMs: Date.now(),
  speed: 7.4 * 1024 * 1024,
  flows: [
    { id: "flow-1", name: "ubuntu-heat-2025.parquet", progress: 0.42, paused: false, speed: 7.4 * 1024 * 1024 },
    { id: "flow-2", name: "BloodFlow-2.4.1-x86_64.AppImage", progress: 0.88, paused: false, speed: 3.1 * 1024 * 1024 },
    { id: "flow-3", name: "wire-protocol.pdf", progress: 0.16, paused: true, speed: 0 },
  ],
  telemetryOpened: 0,
};

/** Three seconds of synthetic history so the sparkline has something to draw on first paint. */
function seedHistory() {
  const history = [];
  let value = 2.2 * 1024 * 1024;
  for (let i = 0; i < 36; i += 1) {
    value = Math.max(120_000, value + (Math.sin(i / 3.1) + Math.cos(i / 7.3)) * 780_000);
    history.push(Math.round(value));
  }
  return history;
}

const HISTORY = seedHistory();

function status() {
  return {
    mock: true,
    connection: STATE.connected ? (STATE.fails === 0 ? CONNECTION.LOCAL : CONNECTION.SYNC) : CONNECTION.OFFLINE,
    transport: STATE.fails === 0 ? "native" : "websocket",
    daemon: STATE.connected ? "bloodflowd 2.4.1" : "",
    protocol: 1,
    speed: STATE.speed,
    history: HISTORY.slice(-32),
    queued: STATE.connected ? 0 : 3,
    flows: STATE.flows,
    lastError: STATE.connected ? "" : "native host exited (code 1)",
  };
}

const captures = () => read("captures", FIXTURES);
const setCaptures = (list) => write("captures", list);
const settings = () => read("settings", structuredClone(DEFAULTS));
const setSettings = (next) => write("settings", next);

function tick() {
  STATE.speed = Math.max(0, STATE.speed + (Math.random() - 0.48) * 640_000);
  HISTORY.push(Math.round(STATE.speed));
  if (HISTORY.length > 64) {
    HISTORY.shift();
  }
  for (const flow of STATE.flows) {
    if (flow.paused) {
      continue;
    }
    flow.progress = Math.min(1, flow.progress + 0.012);
    flow.speed = Math.max(0, flow.speed + (Math.random() - 0.5) * 220_000);
  }
}
setInterval(tick, 1000);

/* ------------------------------------------------------------------------------- the chrome shim - */

function storageArea() {
  const listeners = [];
  const notify = (changes) => listeners.forEach((fn) => fn(changes, "local"));

  return {
    async get(key) {
      const keys = key === null || key === undefined ? null : Array.isArray(key) ? key : [key];
      const stored = {
        [SETTINGS_KEY]: settings(),
        [CAPTURES_KEY]: captures(),
        [PAIRING_KEY]: read("pairing", { token: "", pairedAt: 0, daemonName: "" }),
      };
      if (keys === null) {
        return { ...stored };
      }
      const out = {};
      for (const k of keys) {
        if (k in stored) {
          out[k] = stored[k];
        }
      }
      return out;
    },
    async set(values) {
      const changes = {};
      for (const [key, value] of Object.entries(values)) {
        if (key === SETTINGS_KEY) {
          setSettings(value);
        } else if (key === CAPTURES_KEY) {
          setCaptures(value);
        } else if (key === PAIRING_KEY) {
          write("pairing", value);
        }
        changes[key] = { newValue: value };
      }
      notify(changes);
    },
    async remove(key) {
      const keys = Array.isArray(key) ? key : [key];
      const changes = {};
      for (const k of keys) {
        if (k === CAPTURES_KEY) {
          setCaptures([]);
        }
        changes[k] = { oldValue: true };
      }
      notify(changes);
    },
    onChanged: {
      addListener: (fn) => listeners.push(fn),
      removeListener: (fn) => {
        const index = listeners.indexOf(fn);
        if (index >= 0) {
          listeners.splice(index, 1);
        }
      },
    },
  };
}

function handle(message) {
  const type = message?.type;
  switch (type) {
    case MESSAGE.CAPTURES_GET:
      return { mock: true, targets: captures(), tab: { title: "Example lecture page — 14 streams", url: "https://example.edu/lecture-07" } };
    case MESSAGE.CAPTURES_SCAN:
      return { mock: true, targets: captures(), added: 2, scanned: 5 };
    case MESSAGE.CAPTURES_CLEAR:
      setCaptures([]);
      return { mock: true, cleared: true };
    case MESSAGE.CAPTURES_REMOVE:
      setCaptures(captures().filter((t) => t.id !== message.id));
      return { mock: true };
    case MESSAGE.BRIDGE_STATUS:
      return status();
    case MESSAGE.BRIDGE_CONNECT:
      STATE.connected = true;
      STATE.fails = 0;
      return status();
    case MESSAGE.BRIDGE_DISCONNECT:
      STATE.connected = false;
      STATE.fails += 1;
      return status();
    case MESSAGE.BRIDGE_PAIR:
      return { ...status(), mock: true, paired: true, daemonName: "bloodflowd 2.4.1", tokenHint: "••••••••7c31" };
    case MESSAGE.SEND_TARGETS: {
      const ids = new Set(message.ids || []);
      const sent = captures().filter((t) => ids.has(t.id));
      setCaptures(captures().filter((t) => !ids.has(t.id)));
      return { mock: true, accepted: sent.length, rejected: 0, queued: !STATE.connected };
    }
    case MESSAGE.SEND_ALL:
      return { mock: true, accepted: captures().length, rejected: 0, queued: !STATE.connected };
    case MESSAGE.FLOW_PAUSE:
    case MESSAGE.FLOW_RESUME: {
      const flow = STATE.flows.find((f) => f.id === message.id);
      if (flow) {
        flow.paused = type === MESSAGE.FLOW_PAUSE;
        flow.speed = flow.paused ? 0 : 1_200_000;
      }
      return { ...status(), mock: true };
    }
    case MESSAGE.TELEMETRY_OPEN:
      STATE.telemetryOpened += 1;
      return { mock: true, opened: STATE.telemetryOpened === 1 };
    case MESSAGE.SETTINGS_GET:
      return { mock: true, settings: settings() };
    case MESSAGE.SETTINGS_PATCH: {
      const merged = { ...settings(), ...message.patch };
      setSettings(merged);
      return { mock: true, settings: merged };
    }
    case MESSAGE.THEME_SET: {
      const merged = { ...settings(), appearance: message.appearance };
      setSettings(merged);
      return { mock: true, appearance: message.appearance };
    }
    case MESSAGE.HOST_PERMISSION_REQUEST:
      return { mock: true, granted: true };
    case MESSAGE.OVERLAY_STATE:
      return { mock: true, enabled: false, streams: 14 };
    default:
      return { mock: true, error: `unhandled message: ${String(type)}` };
  }
}

export function installMockChrome({ connection = CONNECTION.LOCAL } = {}) {
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id) {
    return false; // a real extension host is present; the mock stays out of the way
  }

  // A preview can drive the mock from its own URL, which is how `preview/index.html` shows the
  // popup in three states side by side without three copies of this file.
  const params = new URLSearchParams(typeof location !== "undefined" ? location.search : "");
  const seededConnection = params.get("connection");
  if (seededConnection && ["local", "sync", "offline", "error"].includes(seededConnection)) {
    connection = seededConnection;
  }
  const seededTheme = params.get("appearance");
  if (seededTheme && ["light", "system", "dark"].includes(seededTheme)) {
    const seeded = settings();
    setSettings({ ...seeded, appearance: seededTheme });
  }

  STATE.connected = connection !== CONNECTION.OFFLINE;
  STATE.fails = connection === CONNECTION.ERROR ? 1 : 0;

  const listeners = [];
  globalThis.chrome = {
    runtime: {
      id: "preview",
      lastError: undefined,
      getURL: (path) => new URL(path, location.href).toString(),
      onMessage: {
        addListener: (fn) => listeners.push(fn),
        removeListener: (fn) => {
          const index = listeners.indexOf(fn);
          if (index >= 0) {
            listeners.splice(index, 1);
          }
        },
      },
      sendMessage(message, callback) {
        const reply = handle(message);
        if (typeof callback === "function") {
          setTimeout(() => callback(reply), 60);
          return undefined;
        }
        return new Promise((resolve) => setTimeout(() => resolve(reply), 60));
      },
      connectNative: () => ({ postMessage() {}, disconnect() {}, onMessage: { addListener() {} }, onDisconnect: { addListener() {} } }),
      openOptionsPage: () => {
        location.href = "../options/options.html";
      },
      getManifest: () => ({ version: "2.0.0" }),
    },
    storage: { local: storageArea(), onChanged: { addListener: () => {}, removeListener: () => {} } },
    tabs: {
      async query() {
        return [{ id: 1, url: "https://example.edu/lecture-07", title: "Example lecture page — 14 streams", active: true }];
      },
      async sendMessage() {
        return { mock: true, targets: [] };
      },
      create: () => undefined,
    },
    permissions: {
      async contains() {
        return true;
      },
      async request() {
        return true;
      },
    },
    scripting: {
      async executeScript() {
        return [{ result: { mock: true } }];
      },
      async registerContentScripts() {},
    },
    downloads: { async download() { return 1; }, onCreated: { addListener() {} } },
    action: {
      setBadgeText: () => {},
      setBadgeBackgroundColor: () => {},
      setTitle: () => {},
      setIcon: () => {},
    },
    contextMenus: { create: () => {}, onClicked: { addListener: () => {} }, removeAll: () => {} },
    webRequest: {
      onHeadersReceived: { addListener: () => {}, removeListener: () => {} },
    },
    alarms: { create: () => {}, onAlarm: { addListener: () => {} } },
  };

  // The real worker broadcasts status; the mock answers on demand, so a page that expects pushes
  // gets them from here instead of polling.
  setInterval(() => {
    const snapshot = status();
    for (const fn of listeners) {
      try {
        fn({ type: "bridge:status-push", status: snapshot });
      } catch {
        /* a listener that throws must not stop the others */
      }
    }
    window.dispatchEvent(new CustomEvent("bloodflow:status", { detail: snapshot }));
  }, 1500);

  return true;
}

/** True when this document is running on the mock rather than inside an extension. */
export function isPreview() {
  return typeof chrome === "undefined" || !chrome.runtime || chrome.runtime.id === "preview";
}
