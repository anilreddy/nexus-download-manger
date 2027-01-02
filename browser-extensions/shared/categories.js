/* BloodFlow Capture — what a thing is, decided once.
 *
 * The popup's filter chips, the options page's auto-capture rules and the daemon's queue all have to
 * agree about whether a `.tar.gz` is an archive or a package, and the only way they can agree is if
 * one module answers. Nothing here touches the DOM or `chrome.*`, so `node --test` can call it, and
 * `browser-extensions/test/categories.test.mjs` does.
 */

export const CATEGORIES = [
  { id: "all", label: "All", icon: "queue" },
  { id: "packages", label: "Packages", icon: "package" },
  { id: "media", label: "Media", icon: "media" },
  { id: "archives", label: "Archives", icon: "archive" },
  { id: "docs", label: "Docs", icon: "document" },
  { id: "data", label: "Data", icon: "data" },
];

/* Longest suffix first: `.tar.gz` has to be tested before `.gz`, and `.AppImage` before `.img`. */
const EXTENSIONS = [
  // Packages a desktop distributes: the shapes BloodFlow itself ships in.
  ["blp", "packages"], ["AppImage", "packages"], ["appimage", "packages"], ["dmg", "packages"],
  ["pkg", "packages"], ["msi", "packages"], ["msix", "packages"], ["deb", "packages"],
  ["rpm", "packages"], ["snap", "packages"], ["flatpak", "packages"], ["apk", "packages"],
  ["exe", "packages"], ["nupkg", "packages"], ["crx", "packages"], ["xpi", "packages"],

  // Archives, including the two-part suffixes that must win over the single-part ones.
  ["tar.gz", "archives"], ["tar.bz2", "archives"], ["tar.xz", "archives"], ["tar.zst", "archives"],
  ["tgz", "archives"], ["tbz2", "archives"], ["txz", "archives"], ["zip", "archives"],
  ["7z", "archives"], ["rar", "archives"], ["iso", "archives"], ["img", "archives"],
  ["gz", "archives"], ["bz2", "archives"], ["xz", "archives"], ["zst", "archives"],
  ["tar", "archives"], ["cab", "archives"], ["lz4", "archives"],

  // Media, including the manifests and the segment shapes a stream is made of.
  ["m3u8", "media"], ["mpd", "media"], ["mp4", "media"], ["m4v", "media"], ["mkv", "media"],
  ["webm", "media"], ["mov", "media"], ["avi", "media"], ["flv", "media"], ["wmv", "media"],
  ["ts", "media"], ["m4s", "media"], ["mp3", "media"], ["m4a", "media"], ["aac", "media"],
  ["flac", "media"], ["ogg", "media"], ["opus", "media"], ["wav", "media"], ["vtt", "media"],
  ["srt", "media"], ["webp", "media"], ["avif", "media"], ["jpeg", "media"], ["jpg", "media"],
  ["png", "media"], ["gif", "media"], ["svg", "media"],

  // Documents: the shapes a person keeps rather than plays.
  ["pdf", "docs"], ["epub", "docs"], ["mobi", "docs"], ["djvu", "docs"], ["doc", "docs"],
  ["docx", "docs"], ["odt", "docs"], ["rtf", "docs"], ["ppt", "docs"], ["pptx", "docs"],
  ["key", "docs"], ["pages", "docs"], ["txt", "docs"], ["md", "docs"],

  // Data and code: datasets, notebooks, model weights.
  ["csv", "data"], ["tsv", "data"], ["json", "data"], ["jsonl", "data"], ["ndjson", "data"],
  ["parquet", "data"], ["arrow", "data"], ["feather", "data"], ["safetensors", "data"],
  ["onnx", "data"], ["pt", "data"], ["pth", "data"], ["gguf", "data"], ["sqlite", "data"],
  ["db", "data"], ["xml", "data"], ["yaml", "data"], ["yml", "data"], ["ipynb", "data"],
  ["sh", "data"], ["py", "data"], ["js", "data"], ["wasm", "data"],
];

export const EXTENSION_TO_CATEGORY = new Map(EXTENSIONS);

const MIME_PREFIXES = [
  ["video/", "media"],
  ["audio/", "media"],
  ["image/", "media"],
  ["text/", "docs"],
  ["font/", "data"],
  ["application/pdf", "docs"],
  ["application/epub", "docs"],
  ["application/msword", "docs"],
  ["application/vnd.openxmlformats-officedocument", "docs"],
  ["application/vnd.oasis.opendocument", "docs"],
  ["application/zip", "archives"],
  ["application/x-tar", "archives"],
  ["application/gzip", "archives"],
  ["application/x-7z", "archives"],
  ["application/x-rar", "archives"],
  ["application/x-iso9660", "archives"],
  ["application/x-apple-diskimage", "packages"],
  ["application/vnd.android.package-archive", "packages"],
  ["application/vnd.debian.binary-package", "packages"],
  ["application/x-msi", "packages"],
  ["application/x-msdownload", "packages"],
  ["application/octet-stream", "packages"],
  ["application/x-mpegurl", "media"],
  ["application/vnd.apple.mpegurl", "media"],
  ["application/dash+xml", "media"],
  ["application/json", "data"],
  ["application/x-ndjson", "data"],
  ["application/wasm", "data"],
];

/** MIME types whose size alone is enough to suspect a download worth offering. */
export const BULK_MIME_PREFIXES = [
  "video/",
  "audio/",
  "image/",
  "font/",
  "application/octet-stream",
  "application/zip",
  "application/gzip",
  "application/x-tar",
  "application/x-7z-compressed",
  "application/x-rar-compressed",
  "application/pdf",
  "application/x-iso9660-image",
  "application/x-apple-diskimage",
  "application/vnd.android.package-archive",
  "application/x-msdownload",
];

/** The extension of a URL's last path segment, lower-cased, longest two-part form kept. */
export function extensionOf(url) {
  let path;
  try {
    path = new URL(url, "https://placeholder.invalid").pathname;
  } catch {
    path = String(url || "").split(/[?#]/)[0];
  }
  const last = path.split("/").filter(Boolean).pop() || "";
  const lower = last.toLowerCase();
  const index = lower.lastIndexOf(".");
  if (index <= 0 || index === lower.length - 1) {
    return "";
  }
  const ext = lower.slice(index + 1);
  // Keep the compound forms whole: `tar.gz` is one answer, not two.
  const compound = lower.slice(index - 3);
  if (compound.startsWith("tar.")) {
    return compound;
  }
  return ext;
}

export function categoryOfExtension(ext) {
  if (!ext) {
    return null;
  }
  const direct = EXTENSION_TO_CATEGORY.get(ext);
  if (direct) {
    return direct;
  }
  // Case matters only where the ecosystem makes it matter (`AppImage`); try both spellings.
  return EXTENSION_TO_CATEGORY.get(ext.toLowerCase()) || EXTENSION_TO_CATEGORY.get(capitalise(ext)) || null;
}

function capitalise(s) {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}

export function categoryOfMime(mime) {
  if (!mime) {
    return null;
  }
  const type = String(mime).split(";")[0].trim().toLowerCase();
  // Longest prefix wins, so `application/vnd.android.package-archive` beats `application/`.
  let best = null;
  for (const [prefix, category] of MIME_PREFIXES) {
    if (type === prefix || type.startsWith(prefix)) {
      if (!best || prefix.length > best[0].length) {
        best = [prefix, category];
      }
    }
  }
  return best ? best[1] : null;
}

export function isBulkMime(mime) {
  if (!mime) {
    return false;
  }
  const type = String(mime).split(";")[0].trim().toLowerCase();
  return BULK_MIME_PREFIXES.some((prefix) => type === prefix || type.startsWith(prefix));
}

/** A stream manifest: the two dialects every browser plays, and the segment shapes beside them. */
export function isStreamManifest(url) {
  const ext = extensionOf(url);
  return ext === "m3u8" || ext === "mpd";
}

/**
 * The single answer: a category, or `null` when nothing about the target says it is downloadable.
 *
 * A hint is a MIME type, a `Content-Disposition` filename, or an explicit `download` attribute on the
 * element — all of which outrank the URL, because a query string can end in anything.
 */
export function classify({ url, mime = "", filename = "", download = false }) {
  for (const candidate of [filename, url]) {
    const byExtension = categoryOfExtension(extensionOf(candidate));
    if (byExtension) {
      return byExtension;
    }
  }
  const byMime = categoryOfMime(mime);
  if (byMime) {
    return byMime;
  }
  return download ? "archives" : null;
}

/**
 * The identity of a target, for de-duplication.
 *
 * Two links to the same file differ by fragment, by `utm_*`, and by trailing slash; the bytes are the
 * same. Fragments never leave the browser, and the campaign parameters are dropped, but every other
 * query parameter is kept: `?id=1` and `?id=2` are different downloads and merging them would hand
 * the daemon the wrong file.
 */
export function dedupeKey(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return String(url || "").trim();
  }
  parsed.hash = "";
  const drop = [];
  parsed.searchParams.forEach((_, key) => {
    if (key.toLowerCase().startsWith("utm_") || key === "gclid" || key === "fbclid") {
      drop.push(key);
    }
  });
  for (const key of drop) {
    parsed.searchParams.delete(key);
  }
  let path = parsed.pathname.replace(/\/+$/, "");
  if (path === "") {
    path = "/";
  }
  parsed.pathname = path;
  return parsed.toString();
}

/** The filename a target would land as, from a `Content-Disposition` first and the URL second. */
export function filenameOf({ url, disposition = "" }) {
  const fromHeader = parseDispositionFilename(disposition);
  if (fromHeader) {
    return sanitiseFilename(fromHeader);
  }
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
    return sanitiseFilename(decodeURIComponent(last));
  } catch {
    return sanitiseFilename(String(url || "").split(/[?#]/)[0].split("/").pop() || "");
  }
}

/** `attachment; filename="a b.zip"` and `filename*=UTF-8''a%20b.zip`, both. */
export function parseDispositionFilename(disposition) {
  if (!disposition) {
    return "";
  }
  const extended = /filename\*\s*=\s*([^;]+)/i.exec(disposition);
  if (extended) {
    const raw = extended[1].trim().replace(/^["']|["']$/g, "");
    const parts = raw.split("''");
    const encoded = parts.length === 2 ? parts[1] : raw;
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|([^;]+))/i.exec(disposition);
  if (plain) {
    return (plain[2] || plain[3] || "").trim();
  }
  return "";
}

/** No path separators, no control characters, no leading dots: a name, not a path. */
export function sanitiseFilename(name) {
  return String(name || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 180);
}

export function isDispositionAttachment(disposition) {
  return /^\s*attachment\b/i.test(String(disposition || ""));
}

/** A human reason a target was surfaced, which the popup shows instead of a mystery row. */
export function reasonLabel(reason) {
  switch (reason) {
    case "link":
      return "Link";
    case "download-attribute":
      return "Download link";
    case "media-element":
      return "Media element";
    case "stream":
      return "Stream manifest";
    case "canvas":
      return "Canvas export";
    case "network-attachment":
      return "Attachment";
    case "network-mime":
      return "Binary response";
    case "browser-download":
      return "Browser download";
    case "context-menu":
      return "Right-click";
    default:
      return "Detected";
  }
}
