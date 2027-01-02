/* BloodFlow Capture — the capture store.
 *
 * One list, one de-duplication rule, one bound. Everything that finds a downloadable thing — the
 * content script's DOM scan, the worker's network interception, a browser download, the context menu
 * — funnels through `CaptureStore.add`, so the popup never has to reconcile three shapes.
 *
 * What is deliberately *not* stored: header values. A target keeps the fact that a request carried a
 * `Referer`, a `Cookie` header and an `Authorization` header — the daemon needs to know to replay the
 * session — but never their contents, because a token in `chrome.storage.local` is a token in every
 * future bug report. The daemon asks the worker for the live headers at hand-off time, and the worker
 * answers from the request it is holding in memory, never from disk.
 */

import { classify, dedupeKey, extensionOf, filenameOf, hostOf } from "../shared/categories.js";
import { loadCaptures, saveCaptures } from "../shared/storage.js";

const MAX_TARGETS = 500;

let targets = [];
let loaded = false;
const listeners = new Set();
const liveHeaders = new Map(); // dedupeKey → { referer, cookieScope, authorization, headers } — memory only

function uid() {
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function ensureLoaded() {
  if (loaded) {
    return targets;
  }
  targets = await loadCaptures();
  loaded = true;
  return targets;
}

export function all() {
  return targets;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify({ added = [], removed = [] } = {}) {
  for (const fn of listeners) {
    fn({ targets, added, removed });
  }
}

/**
 * Add candidates and return the ones that were genuinely new.
 *
 * A candidate is `{ url, filename?, mime?, size?, reason, download?, disposition?, pageUrl?, headers? }`.
 * Identity is `dedupeKey(url)` plus the filename when the URL carries none: two different
 * `download.php?id=` responses are two targets, and the filename is what tells them apart.
 */
export async function add(candidates, { pageUrl = "", tabId = null } = {}) {
  await ensureLoaded();
  const now = Date.now();
  const added = [];

  for (const candidate of candidates) {
    if (!candidate || typeof candidate.url !== "string" || candidate.url.length === 0) {
      continue;
    }
    if (!/^(https?|blob|data|ftp):/i.test(candidate.url)) {
      continue;
    }
    const filename = filenameOf({ url: candidate.url, disposition: candidate.disposition || "" });
    const key = `${dedupeKey(candidate.url)}#${filename}`;
    const existing = targets.find((t) => t.key === key);
    if (existing) {
      // A later sighting knows more than the first one: keep the better size, the MIME, the category.
      if (candidate.size && !existing.bytes) {
        existing.bytes = candidate.size;
      }
      if (candidate.mime && !existing.mime) {
        existing.mime = candidate.mime;
      }
      existing.lastSeenAt = now;
      continue;
    }
    const category = classify({
      url: candidate.url,
      mime: candidate.mime || "",
      filename,
      download: candidate.download === true,
    });
    if (!category) {
      continue;
    }
    const target = {
      id: uid(),
      key,
      url: candidate.url,
      filename,
      extension: extensionOf(candidate.url),
      category,
      reason: candidate.reason || "link",
      mime: candidate.mime || "",
      bytes: Number.isFinite(candidate.size) && candidate.size > 0 ? candidate.size : null,
      host: hostOf(candidate.url),
      pageUrl: candidate.pageUrl || pageUrl,
      tabId,
      addedAt: now,
      lastSeenAt: now,
      // Never the values: names only, plus whether the request carried them.
      auth: {
        hasReferer: Boolean(candidate.headers?.hasReferer),
        hasCookies: Boolean(candidate.headers?.hasCookies),
        hasAuthorization: Boolean(candidate.headers?.hasAuthorization),
        headerNames: Array.isArray(candidate.headers?.names) ? candidate.headers.names.slice(0, 24) : [],
      },
    };
    targets.push(target);
    added.push(target);
    if (candidate.headers) {
      liveHeaders.set(key, candidate.headers);
      if (liveHeaders.size > 64) {
        liveHeaders.delete(liveHeaders.keys().next().value);
      }
    }
  }

  if (added.length > 0) {
    targets.sort((a, b) => b.addedAt - a.addedAt);
    targets = targets.slice(0, MAX_TARGETS);
    await saveCaptures(targets);
    notify({ added });
  } else {
    notify({});
  }
  return added;
}

export async function remove(id) {
  await ensureLoaded();
  const index = targets.findIndex((t) => t.id === id);
  if (index < 0) {
    return false;
  }
  const [removed] = targets.splice(index, 1);
  liveHeaders.delete(removed.key);
  await saveCaptures(targets);
  notify({ removed: [removed] });
  return true;
}

export async function clear() {
  await ensureLoaded();
  const removed = targets.slice();
  targets = [];
  liveHeaders.clear();
  await saveCaptures(targets);
  notify({ removed });
  return removed.length;
}

/** The headers a hand-off may carry: the daemon replays them, this process never persists them. */
export function headersFor(id) {
  const target = targets.find((t) => t.id === id);
  return target ? liveHeaders.get(target.key) || null : null;
}

export function count() {
  return targets.length;
}

export function byCategory(category) {
  if (!category || category === "all") {
    return targets;
  }
  return targets.filter((t) => t.category === category);
}

export function categoryCounts() {
  const counts = { all: targets.length, packages: 0, media: 0, archives: 0, docs: 0, data: 0 };
  for (const target of targets) {
    if (target.category in counts) {
      counts[target.category] += 1;
    }
  }
  return counts;
}

/** Replace the list from a page report while keeping anything found by interception that is newer. */
export async function mergePageReport(reportTargets, context) {
  const added = await add(reportTargets, context);
  return { addedCount: added.length, total: targets.length };
}

export { MAX_TARGETS };
