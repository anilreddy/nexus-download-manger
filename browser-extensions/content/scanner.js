/* BloodFlow Capture — the DOM scanner.
 *
 * What a page can tell you about what it is willing to hand over, without touching the network:
 * anchors (including `<area>`), `<source>` in every container, the media elements themselves,
 * `<embed>`/`<object>`, `<picture>`/`<img>` at full resolution, `<link rel="alternate">` and
 * `rel="enclosure"` feeds, and the two modern shapes — a `<canvas>` that has an export hook, and a
 * `blob:` URL a player registered.
 *
 * It is a classic script on purpose: it is injected by both `chrome.scripting.executeScript` (which
 * cannot inject modules) and the worker's dynamic registration, and a module would have to be
 * declared twice. The shared classifier is pulled in with a dynamic `import()` of the extension's own
 * URL, so the categories are the popup's categories and not a second opinion.
 *
 * Nothing here fetches, resolves or probes: a scan reads the DOM that is already rendered, which is
 * why it cannot be used to discover anything the page did not already disclose.
 */

(() => {
  "use strict";

  const MAX_TARGETS = 200;
  const seen = new Set();
  let api = null;

  async function loadCategories() {
    if (api) {
      return api;
    }
    const url = chrome.runtime.getURL("shared/categories.js");
    api = await import(url);
    return api;
  }

  function absolute(value, base) {
    if (!value) {
      return "";
    }
    try {
      return new URL(value, base).toString();
    } catch {
      return "";
    }
  }

  function attribute(element, name) {
    const value = element.getAttribute?.(name);
    return value === null || value === undefined ? "" : String(value).trim();
  }

  function push(list, candidate) {
    if (!candidate.url || seen.has(candidate.url)) {
      return;
    }
    seen.add(candidate.url);
    list.push(candidate);
  }

  /** The `<source>`s of a container, plus the container's `src`, with its `<track>`s as documents. */
  function mediaTargets(container, list) {
    const maybeSources = container.querySelectorAll?.("source") || [];
    for (const source of maybeSources) {
      push(list, {
        url: absolute(attribute(source, "src"), location.href),
        mime: attribute(source, "type"),
        reason: "media-element",
      });
    }
    const src = absolute(attribute(container, "src"), location.href);
    if (src) {
      push(list, { url: src, mime: attribute(container, "type"), reason: "media-element" });
    }
    for (const track of container.querySelectorAll?.("track") || []) {
      const trackSrc = absolute(attribute(track, "src"), location.href);
      if (trackSrc) {
        push(list, { url: trackSrc, reason: "media-element" });
      }
    }
  }

  function srcsetCandidates(value) {
    // `a.jpg 1x, b.jpg 2x` and `a.jpg 640w, b.jpg 1280w`: take the largest descriptor, which is the
    // one a download manager should offer.
    const parts = String(value || "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    let best = "";
    let bestWeight = -1;
    for (const part of parts) {
      const [url, descriptor = "1x"] = part.split(/\s+/);
      const weight = parseFloat(descriptor) || 1;
      if (weight > bestWeight) {
        best = url;
        bestWeight = weight;
      }
    }
    return best;
  }

  function scan() {
    const list = [];
    seen.clear();

    for (const anchor of document.querySelectorAll("a[href], area[href]")) {
      const href = absolute(attribute(anchor, "href"), location.href);
      if (!href) {
        continue;
      }
      push(list, {
        url: href,
        download: anchor.hasAttribute("download"),
        filename: attribute(anchor, "download") || "",
        reason: anchor.hasAttribute("download") ? "download-attribute" : "link",
      });
    }

    for (const source of document.querySelectorAll("source[src]")) {
      push(list, {
        url: absolute(attribute(source, "src"), location.href),
        mime: attribute(source, "type"),
        reason: "media-element",
      });
    }

    for (const media of document.querySelectorAll("video, audio")) {
      mediaTargets(media, list);
    }

    for (const picture of document.querySelectorAll("picture")) {
      for (const source of picture.querySelectorAll("source")) {
        const candidate = srcsetCandidates(attribute(source, "srcset")) || attribute(source, "src");
        push(list, { url: absolute(candidate, location.href), mime: attribute(source, "type"), reason: "media-element" });
      }
      const img = picture.querySelector("img");
      if (img) {
        push(list, { url: absolute(attribute(img, "currentSrc") || attribute(img, "src"), location.href), reason: "media-element" });
      }
    }

    for (const embed of document.querySelectorAll("embed[src], object[data]")) {
      push(list, {
        url: absolute(attribute(embed, "src") || attribute(embed, "data"), location.href),
        mime: attribute(embed, "type"),
        reason: "media-element",
      });
    }

    for (const link of document.querySelectorAll('link[rel~="alternate"], link[rel~="enclosure"]')) {
      push(list, {
        url: absolute(attribute(link, "href"), location.href),
        mime: attribute(link, "type"),
        reason: "link",
      });
    }

    // A canvas that drew something is a download only if the page exposes it as one; the heuristic is
    // an explicit `download` affordance next to it, which is what every exporter ships.
    for (const canvas of document.querySelectorAll("canvas")) {
      const parent = canvas.closest("a[href], figure, section, div");
      if (!parent) {
        continue;
      }
      const exporter = parent.querySelector('a[download][href^="blob:"], a[download][href^="data:"]');
      if (exporter) {
        push(list, {
          url: absolute(attribute(exporter, "href"), location.href),
          download: true,
          filename: attribute(exporter, "download") || "",
          reason: "canvas",
        });
      }
    }

    // A player that registered a blob URL keeps it on the element; those are single-use and are
    // surfaced as stream segments rather than as files.
    for (const element of document.querySelectorAll("video[src^='blob:'], audio[src^='blob:']")) {
      push(list, { url: attribute(element, "src"), reason: "stream" });
    }

    return list;
  }

  async function classifyAll(candidates) {
    const categories = await loadCategories();
    const out = [];
    for (const candidate of candidates) {
      const filename = candidate.filename || categories.filenameOf({ url: candidate.url });
      const category = categories.classify({
        url: candidate.url,
        mime: candidate.mime || "",
        filename,
        download: candidate.download === true,
      });
      if (!category) {
        continue;
      }
      out.push({
        url: candidate.url,
        filename,
        mime: candidate.mime || "",
        category,
        reason: candidate.reason,
        download: candidate.download === true,
      });
      if (out.length >= MAX_TARGETS) {
        break;
      }
    }
    return out;
  }

  async function report() {
    const candidates = scan();
    const targets = await classifyAll(candidates);
    const streams = targets.filter((t) => t.reason === "stream" || /\.(m3u8|mpd)$/i.test(t.url)).length;
    return {
      url: location.href,
      title: document.title,
      targets,
      scanned: candidates.length,
      streams,
    };
  }

  // Exposed for `chrome.scripting.executeScript({ func: ... })` and for the overlay.
  globalThis.__bloodflowScan = report;

  chrome.runtime.onMessage?.addListener((message, _sender, sendResponse) => {
    if (message?.type === "page:report") {
      report()
        .then((payload) => sendResponse(payload))
        .catch(() => sendResponse({ targets: [], url: location.href, title: document.title }));
      return true;
    }
    return false;
  });

  // One unrequested report per load, so a page the person is looking at already has its targets in
  // the popup. It is bounded and it is deduplicated by the worker.
  report()
    .then((payload) => chrome.runtime.sendMessage({ type: "page:report", ...payload }))
    .catch(() => {});

  // The overlay is a separate content script in the same isolated world (`content/overlay.js`), so it
  // can read `__bloodflowScan` directly instead of being injected into the page's own world, where a
  // strict CSP would refuse it and where it would have no extension APIs at all.
})();
