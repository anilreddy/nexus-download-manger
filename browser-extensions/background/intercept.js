/* BloodFlow Capture — network interception.
 *
 * Three sources, in the order of how much they know:
 *
 * - `webRequest.onHeadersReceived` sees the response line, so it knows the MIME type, the real size
 *   (`Content-Length`) and whether the server meant it as a download (`Content-Disposition:
 *   attachment`). It is the only source that can catch a `download?id=1234` — a URL that says nothing.
 * - `chrome.downloads.onCreated` sees what the browser itself decided to download, which is the most
 *   confident signal of all: somebody clicked and the browser agreed.
 * - The content script's DOM scan (see `content/scanner.js`) covers everything static.
 *
 * The listeners here are **observational**. Manifest V3 removed blocking `webRequest` for ordinary
 * extensions, and that is the right outcome for a download manager: nothing in this file cancels,
 * redirects or rewrites a request. It reads two headers, drops the response, and never touches the
 * body. Header *values* are read only to know whether a session exists; the daemon gets the live
 * headers in memory at hand-off time (see `bridge.enqueue`) and the extension never stores them.
 */

import { add } from "./capture.js";
import { isBulkMime, isDispositionAttachment, parseDispositionFilename } from "../shared/categories.js";

const TRACKED = new Set([
  "content-type",
  "content-length",
  "content-disposition",
  "referer",
  "cookie",
  "authorization",
  "origin",
  "user-agent",
]);

let installed = false;
let currentSettings = null;
let onAutoHandoff = () => {};

function hostAllowed(url, rules) {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  const matches = (pattern) => {
    const trimmed = String(pattern || "").trim().toLowerCase();
    if (trimmed === "") {
      return false;
    }
    if (trimmed.startsWith("*.")) {
      return host === trimmed.slice(2) || host.endsWith(trimmed.slice(1));
    }
    return host === trimmed || host.endsWith(`.${trimmed}`);
  };
  const blocked = (rules.blockedDomains || []).some(matches);
  if (blocked) {
    return false;
  }
  const allowed = rules.allowedDomains || [];
  if (allowed.filter((entry) => String(entry).trim() !== "").length === 0) {
    return true;
  }
  return allowed.some(matches);
}

function headerOf(headers, name) {
  const found = headers.find((header) => String(header.name).toLowerCase() === name);
  return found ? String(found.value ?? "") : "";
}

/** What the worker is allowed to remember about a request's headers: names, and three booleans. */
function describeHeaders(headers) {
  const names = [];
  for (const header of headers) {
    const lower = String(header.name).toLowerCase();
    if (TRACKED.has(lower) && !names.includes(lower)) {
      names.push(lower);
    }
  }
  return {
    hasReferer: headerOf(headers, "referer").length > 0,
    hasCookies: headerOf(headers, "cookie").length > 0,
    hasAuthorization: headerOf(headers, "authorization").length > 0,
    names,
    // These two are the *only* values that travel: they are what makes a signed URL work again.
    referer: headerOf(headers, "referer"),
  };
}

async function consider(url, details, tabId) {
  if (!currentSettings?.interception.enabled) {
    return;
  }
  const rules = currentSettings.interception;
  if (!hostAllowed(url, rules)) {
    return;
  }
  const headers = details.responseHeaders || [];
  const mime = headerOf(headers, "content-type");
  const disposition = headerOf(headers, "content-disposition");
  const length = Number(headerOf(headers, "content-length")) || 0;
  const attachment = isDispositionAttachment(disposition);
  const bulk = isBulkMime(mime) && length >= rules.minBytes;

  if (!(attachment && rules.attachments) && !(bulk && rules.bulkMime)) {
    return;
  }

  const filename = parseDispositionFilename(disposition);
  const added = await add(
    [
      {
        url,
        mime,
        disposition,
        filename,
        size: length || undefined,
        reason: attachment ? "network-attachment" : "network-mime",
        headers: describeHeaders(headers),
      },
    ],
    { pageUrl: details.documentUrl || details.initiator || "", tabId: tabId ?? null },
  );

  if (added.length > 0 && rules.autoHandoff) {
    onAutoHandoff(added);
  }
}

/** Register the listeners once, and only when the person has granted host access. */
export function installListeners({ settings, autoHandoff }) {
  currentSettings = settings;
  onAutoHandoff = autoHandoff || (() => {});
  if (installed) {
    return true;
  }
  if (typeof chrome === "undefined" || !chrome.webRequest?.onHeadersReceived) {
    return false;
  }

  chrome.webRequest.onHeadersReceived.addListener(
    (details) => {
      // Observational: the listener returns nothing, so Chrome treats the response as untouched.
      if (details.tabId < 0) {
        return;
      }
      consider(details.url, details, details.tabId).catch(() => {});
    },
    { urls: ["http://*/*", "https://*/*"], types: ["main_frame", "sub_frame", "object", "media", "xmlhttprequest", "other"] },
    ["responseHeaders"],
  );

  if (chrome.downloads?.onCreated) {
    chrome.downloads.onCreated.addListener((item) => {
      if (!currentSettings?.interception.enabled || !currentSettings.interception.browserDownloads) {
        return;
      }
      if (!hostAllowed(item.url || item.finalUrl || "", currentSettings.interception)) {
        return;
      }
      add(
        [
          {
            url: item.finalUrl || item.url,
            filename: item.filename,
            mime: item.mime,
            size: item.fileSize > 0 ? item.fileSize : undefined,
            reason: "browser-download",
          },
        ],
        { pageUrl: item.referrer || "" },
      ).catch(() => {});
    });
  }

  installed = true;
  return true;
}

export function updateSettings(settings) {
  currentSettings = settings;
}

export function isInstalled() {
  return installed;
}
