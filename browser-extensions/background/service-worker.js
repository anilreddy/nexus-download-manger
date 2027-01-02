/* BloodFlow Capture — the service worker: the only place that owns state.
 *
 * The popup, the options page and the content script are views. They ask; this answers. Everything
 * that must survive the popup closing (the capture list, the queue, the pairing) lives in
 * `chrome.storage.local`, and everything that must not (live header values, the socket) lives here
 * and dies with the worker — which is the correct lifetime for a session token.
 *
 * The toolbar icon is driven from here too: the badge is the capture count, the title says which
 * transport is carrying it, and the icon changes for the four states the brief names — idle,
 * capturing, syncing, disconnected.
 */

import { MESSAGE, CONNECTION, toolbarState } from "../shared/protocol.js";
import { loadSettings, patchSettings, clearCaptures as clearStoredCaptures } from "../shared/storage.js";
import * as captures from "./capture.js";
import * as bridge from "./bridge.js";
import { installListeners, updateSettings as updateInterception, isInstalled } from "./intercept.js";

let settings = null;
let lastBadge = "";

/* ------------------------------------------------------------------------------- boot ----------- */

async function boot() {
  if (settings) {
    return settings;
  }
  settings = await loadSettings();
  await captures.ensureLoaded();
  await bridge.configure();
  await bridge.restorePairing();
  bridge.subscribe(() => {
    paintToolbar();
    broadcast({ type: "bridge:status-push", status: bridge.snapshotState() });
  });
  captures.subscribe(() => {
    paintToolbar();
    broadcast({ type: "captures:changed", targets: captures.all(), counts: captures.categoryCounts() });
  });
  if (settings.interception.enabled) {
    installListeners({
      settings,
      autoHandoff: (added) => {
        bridge.enqueue(added, { headers: captures.headersFor }).catch(() => {});
      },
    });
    await registerContentScripts();
  }
  bridge.connect().catch(() => {});
  paintToolbar();
  return settings;
}

boot().catch(() => {});

chrome.runtime.onInstalled?.addListener(() => {
  installContextMenus();
});

chrome.runtime.onStartup?.addListener(() => {
  bridge.connect().catch(() => {});
});

chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === "bloodflow.reconnect") {
    bridge.connect().catch(() => {});
  }
});

/* ------------------------------------------------------------------------------ toolbar -------- */

async function paintToolbar() {
  const state = bridge.snapshotState();
  const count = captures.count();
  const stateName = toolbarState({ connection: state.connection, capturing: true, count });
  const badge = count > 99 ? "99+" : count > 0 ? String(count) : "";

  try {
    await chrome.action.setBadgeText({ text: badge });
    await chrome.action.setBadgeBackgroundColor({
      color: state.connection === CONNECTION.ERROR ? "#7f1d1d" : "#d92d3e",
    });
    await chrome.action.setBadgeTextColor?.({ color: "#ffffff" });
    if (stateName !== lastBadge) {
      lastBadge = stateName;
      await chrome.action.setIcon({ path: iconPaths(stateName) });
    }
    const label =
      state.connection === CONNECTION.LOCAL
        ? `BloodFlow — connected to ${state.daemon || "local daemon"}`
        : state.connection === CONNECTION.SYNC
          ? "BloodFlow — WebSocket sync"
          : state.connection === CONNECTION.ERROR
            ? "BloodFlow — disconnected"
            : "BloodFlow — offline, queueing";
    await chrome.action.setTitle({ title: count > 0 ? `${label} · ${count} captured` : label });
  } catch {
    /* the action API is unavailable in a worker that lost its registration mid-update */
  }
}

/**
 * Register the scanner and the page pill for every site, but only after the person has asked for
 * interception *and* the browser has granted the optional host permission. Nothing is injected into
 * a page before that, which is what makes `host_permissions: []` in the manifest honest.
 */
async function registerContentScripts() {
  if (!chrome.scripting?.registerContentScripts) {
    return false;
  }
  const granted = await chrome.permissions
    .contains({ origins: ["http://*/*", "https://*/*"] })
    .catch(() => false);
  if (!granted) {
    return false;
  }
  try {
    await chrome.scripting.unregisterContentScripts({ ids: ["bloodflow-page"] }).catch(() => {});
    await chrome.scripting.registerContentScripts([
      {
        id: "bloodflow-page",
        matches: ["http://*/*", "https://*/*"],
        js: ["content/scanner.js", "content/overlay.js"],
        runAt: "document_idle",
        allFrames: false,
        persistAcrossSessions: true,
      },
    ]);
    return true;
  } catch {
    return false;
  }
}

function iconPaths(stateName) {
  const sizes = [16, 32, 48, 128];
  const paths = {};
  for (const size of sizes) {
    paths[String(size)] = `icons/state-${stateName}-${size}.png`;
  }
  return paths;
}

function broadcast(message) {
  // `sendMessage` with no receiver is a rejected promise in MV3, not an error worth surfacing.
  chrome.runtime.sendMessage(message).catch(() => {});
}

/* ----------------------------------------------------------------------------- menus ----------- */

function installContextMenus() {
  if (!chrome.contextMenus) {
    return;
  }
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "bloodflow.link",
      title: "Send link to BloodFlow",
      contexts: ["link", "video", "audio", "image"],
    });
    chrome.contextMenus.create({
      id: "bloodflow.page",
      title: "Grab every download on this page",
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "bloodflow.selection",
      title: "Send selection to BloodFlow",
      contexts: ["selection"],
    });
  });
}

chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  await boot();
  if (info.menuItemId === "bloodflow.link" && info.linkUrl) {
    const added = await captures.add(
      [{ url: info.linkUrl, reason: "context-menu" }],
      { pageUrl: info.pageUrl, tabId: tab?.id ?? null },
    );
    if (added.length > 0 && settings.interception.autoHandoff) {
      await bridge.enqueue(added, { headers: captures.headersFor });
    }
  } else if (info.menuItemId === "bloodflow.page" && tab?.id !== undefined) {
    await scanTab(tab.id, tab.url || info.pageUrl || "");
  } else if (info.menuItemId === "bloodflow.selection" && info.selectionText) {
    const found = [];
    for (const match of info.selectionText.match(/https?:\/\/[^\s<>"')]+/g) || []) {
      found.push({ url: match, reason: "context-menu" });
    }
    await captures.add(found, { pageUrl: info.pageUrl, tabId: tab?.id ?? null });
  }
  paintToolbar();
});

/* ------------------------------------------------------------------------------ scanning ------- */

/**
 * Ask the content script for what is on the page, then keep the answer.
 *
 * A tab the person has never granted host access to answers nothing; in that case the popup's own
 * "Scan" button injects the scanner with `activeTab`, which is the grant a click produces.
 */
async function scanTab(tabId, pageUrl = "") {
  let report = null;
  try {
    report = await chrome.tabs.sendMessage(tabId, { type: MESSAGE.PAGE_REPORT, request: true });
  } catch {
    report = await injectScanner(tabId);
  }
  if (!report || !Array.isArray(report.targets)) {
    return { added: 0, scanned: 0 };
  }
  const added = await captures.add(report.targets, { pageUrl: report.url || pageUrl, tabId });
  await maybeAutoHandoff(added);
  return { added: added.length, scanned: report.targets.length };
}

async function injectScanner(tabId) {
  if (!chrome.scripting) {
    return null;
  }
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content/scanner.js"],
    });
    if (result?.result && Array.isArray(result.result.targets)) {
      return result.result;
    }
    const [second] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => globalThis.__bloodflowScan?.() || null,
    });
    return second?.result || null;
  } catch {
    return null;
  }
}

async function maybeAutoHandoff(added) {
  if (added.length === 0 || !settings?.interception.autoHandoff) {
    return;
  }
  await bridge.enqueue(added, { headers: captures.headersFor });
}

/* ------------------------------------------------------------------------------- router -------- */

const handlers = {
  async [MESSAGE.CAPTURES_GET](message) {
    const tab = message.tabId !== undefined ? await tabInfo(message.tabId) : null;
    return { targets: captures.all(), counts: captures.categoryCounts(), tab };
  },

  async [MESSAGE.CAPTURES_SCAN](message) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const result = await scanTab(message.tabId ?? tab?.id, tab?.url || "");
    return { targets: captures.all(), counts: captures.categoryCounts(), ...result };
  },

  async [MESSAGE.CAPTURES_CLEAR]() {
    const removed = await captures.clear();
    await clearStoredCaptures();
    paintToolbar();
    return { cleared: removed };
  },

  async [MESSAGE.CAPTURES_REMOVE](message) {
    const removed = await captures.remove(message.id);
    paintToolbar();
    return { removed };
  },

  async [MESSAGE.PAGE_REPORT](message) {
    const added = await captures.add(message.targets || [], { pageUrl: message.url, tabId: message.tabId });
    await maybeAutoHandoff(added);
    return { added: added.length, total: captures.count() };
  },

  async [MESSAGE.SEND_TARGETS](message) {
    const ids = new Set(message.ids || []);
    const chosen = captures.all().filter((target) => ids.has(target.id));
    if (chosen.length === 0) {
      return { accepted: 0, rejected: 0, queued: false };
    }
    const result = await bridge.enqueue(chosen, { headers: captures.headersFor });
    if (result.ok) {
      for (const target of chosen) {
        await captures.remove(target.id);
      }
    }
    paintToolbar();
    return result;
  },

  async [MESSAGE.SEND_ALL](message) {
    const chosen = message.category && message.category !== "all"
      ? captures.byCategory(message.category)
      : captures.all();
    const result = await bridge.enqueue(chosen, { headers: captures.headersFor });
    if (result.ok) {
      for (const target of chosen) {
        await captures.remove(target.id);
      }
    }
    paintToolbar();
    return result;
  },

  async [MESSAGE.FLOW_PAUSE](message) {
    return bridge.setFlowPaused(message.id, true);
  },

  async [MESSAGE.FLOW_RESUME](message) {
    return bridge.setFlowPaused(message.id, false);
  },

  async [MESSAGE.TELEMETRY_OPEN]() {
    return bridge.openTelemetry();
  },

  async [MESSAGE.BRIDGE_STATUS]() {
    return bridge.snapshotState();
  },

  async [MESSAGE.BRIDGE_CONNECT]() {
    return bridge.connect();
  },

  async [MESSAGE.BRIDGE_PAIR](message) {
    const result = await bridge.pair(message.token || "");
    await bridge.connect().catch(() => {});
    return { ...result, status: bridge.snapshotState() };
  },

  async [MESSAGE.BRIDGE_DISCONNECT](message) {
    return bridge.disconnect({ forget: message.forget === true });
  },

  async [MESSAGE.SETTINGS_GET]() {
    return { settings };
  },

  async [MESSAGE.SETTINGS_PATCH](message) {
    settings = await patchSettings(message.patch || {});
    updateInterception(settings);
    if (settings.interception.enabled && !isInstalled()) {
      installListeners({
        settings,
        autoHandoff: (added) => bridge.enqueue(added, { headers: captures.headersFor }).catch(() => {}),
      });
    }
    if (settings.interception.enabled) {
      await registerContentScripts();
    }
    await bridge.configure();
    paintToolbar();
    return { settings };
  },

  async [MESSAGE.THEME_SET](message) {
    settings = await patchSettings({ appearance: message.appearance });
    return { appearance: settings.appearance };
  },

  async [MESSAGE.HOST_PERMISSION_REQUEST]() {
    const origins = ["http://*/*", "https://*/*"];
    const granted = await chrome.permissions.request({ origins });
    if (granted) {
      await registerContentScripts();
    }
    return { granted };
  },

  async [MESSAGE.OVERLAY_STATE]() {
    return { enabled: settings.overlay.enabled, minStreams: settings.overlay.minStreams };
  },

  async [MESSAGE.OVERLAY_HANDOFF](message) {
    const added = await captures.add(message.targets || [], { pageUrl: message.url });
    await bridge.enqueue(added, { headers: captures.headersFor });
    paintToolbar();
    return { accepted: added.length };
  },
};

async function tabInfo(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    return { id: tab.id, title: tab.title || "", url: tab.url || "", favIconUrl: tab.favIconUrl || "" };
  } catch {
    return null;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message?.type];
  if (!handler) {
    sendResponse({ error: `unhandled message: ${String(message?.type)}` });
    return false;
  }
  boot()
    .then(() => handler(message, sender))
    .then((reply) => sendResponse(reply))
    .catch((error) => sendResponse({ error: String(error?.message || error) }));
  return true; // keep the channel open for the async answer
});

/* The content script reports what it found without being asked, once, when it loads. */
chrome.tabs.onUpdated?.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete" || !settings?.interception.enabled) {
    return;
  }
  scanTab(tabId, tab?.url || "").catch(() => {});
});
