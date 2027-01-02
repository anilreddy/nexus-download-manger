/* The classifier is the one opinion four surfaces share, so it is the one that gets tests.
 *
 *   node --test browser-extensions/test/
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  classify,
  categoryOfExtension,
  dedupeKey,
  extensionOf,
  filenameOf,
  isBulkMime,
  isDispositionAttachment,
  isStreamManifest,
  parseDispositionFilename,
  reasonLabel,
  sanitiseFilename,
} from "../shared/categories.js";

test("a compound suffix is one answer, not two", () => {
  assert.equal(extensionOf("https://x.dev/a/bloodflow-2.4.1.tar.gz"), "tar.gz");
  assert.equal(categoryOfExtension("tar.gz"), "archives");
  assert.equal(classify({ url: "https://x.dev/a/bloodflow-2.4.1.tar.gz" }), "archives");
});

test("case matters only where the ecosystem makes it matter", () => {
  assert.equal(classify({ url: "https://x.dev/BloodFlow-2.4.1.AppImage" }), "packages");
  assert.equal(classify({ url: "https://x.dev/BloodFlow-2.4.1.appimage" }), "packages");
  assert.equal(classify({ url: "https://x.dev/tool.DMG" }), "packages");
});

test("stream manifests and their segments are media", () => {
  assert.equal(isStreamManifest("https://cdn.dev/master.m3u8?token=abc"), true);
  assert.equal(isStreamManifest("https://cdn.dev/manifest.mpd"), true);
  assert.equal(isStreamManifest("https://cdn.dev/clip.mp4"), false);
  assert.equal(classify({ url: "https://cdn.dev/master.m3u8" }), "media");
  assert.equal(classify({ url: "https://cdn.dev/seg-00042.m4s" }), "media");
});

test("a MIME type answers when the URL does not", () => {
  assert.equal(classify({ url: "https://x.dev/download?id=7", mime: "application/pdf" }), "docs");
  assert.equal(classify({ url: "https://x.dev/download?id=7", mime: "video/mp4; charset=binary" }), "media");
  assert.equal(classify({ url: "https://x.dev/download?id=7", mime: "application/vnd.android.package-archive" }), "packages");
  assert.equal(classify({ url: "https://x.dev/download?id=7", mime: "application/json" }), "data");
});

test("the longest MIME prefix wins", () => {
  assert.equal(classify({ url: "https://x.dev/blob", mime: "application/zip" }), "archives");
  assert.equal(classify({ url: "https://x.dev/blob", mime: "application/pdf" }), "docs");
});

test("nothing decides means nothing is offered", () => {
  assert.equal(classify({ url: "https://example.com/article" }), null);
  assert.equal(classify({ url: "https://example.com/about.html" }), null);
});

test("an explicit download attribute is a hint of last resort", () => {
  assert.equal(classify({ url: "https://example.com/thing", download: true }), "archives");
  assert.equal(classify({ url: "https://example.com/thing" }), null);
});

test("de-duplication drops the campaign, keeps the identity", () => {
  const a = dedupeKey("https://x.dev/file.zip?utm_source=news#frag");
  const b = dedupeKey("https://x.dev/file.zip");
  assert.equal(a, b);
  assert.notEqual(dedupeKey("https://x.dev/get?id=1"), dedupeKey("https://x.dev/get?id=2"));
  assert.notEqual(dedupeKey("https://x.dev/a"), dedupeKey("https://x.dev/b"));
  assert.equal(dedupeKey("https://x.dev/a/?gclid=1"), dedupeKey("https://x.dev/a"));
});

test("a filename comes from the header first and the URL second", () => {
  assert.equal(
    filenameOf({ url: "https://x.dev/download/7", disposition: 'attachment; filename="tool 1.4.dmg"' }),
    "tool 1.4.dmg",
  );
  assert.equal(
    filenameOf({ url: "https://x.dev/download/7", disposition: "attachment; filename*=UTF-8''tool%201.4.dmg" }),
    "tool 1.4.dmg",
  );
  assert.equal(filenameOf({ url: "https://x.dev/files/tool-1.4.AppImage?token=x" }), "tool-1.4.AppImage");
});

test("a filename is a name, not a path", () => {
  const traversing = sanitiseFilename("../../etc/passwd");
  assert.equal(/[\\/]/.test(traversing), false, "no path separator survives");
  assert.equal(traversing.startsWith("."), false, "no leading dot survives");
  assert.equal(sanitiseFilename("a:b*c?.zip"), "a_b_c_.zip");
  assert.equal(sanitiseFilename("  spaced.zip  "), "spaced.zip");
});

test("an attachment disposition is recognised, and only then", () => {
  assert.equal(isDispositionAttachment('attachment; filename="a.zip"'), true);
  assert.equal(isDispositionAttachment("ATTACHMENT"), true);
  assert.equal(isDispositionAttachment("inline"), false);
  assert.equal(isDispositionAttachment(""), false);
});

test("a bulk MIME type is what is never a page", () => {
  assert.equal(isBulkMime("application/octet-stream"), true);
  assert.equal(isBulkMime("video/mp4"), true);
  assert.equal(isBulkMime("application/pdf"), true);
  assert.equal(isBulkMime("text/html"), false);
  assert.equal(isBulkMime("application/json"), false);
});

test("a disposition parser survives the shapes servers actually send", () => {
  assert.equal(parseDispositionFilename('attachment;filename="a b.zip"'), "a b.zip");
  assert.equal(parseDispositionFilename("attachment; filename=a.zip"), "a.zip");
  assert.equal(parseDispositionFilename("attachment; filename*=UTF-8''%E2%9C%93.zip"), "✓.zip");
  assert.equal(parseDispositionFilename(""), "");
});

test("every reason has a label a person can read", () => {
  for (const reason of [
    "link",
    "download-attribute",
    "media-element",
    "stream",
    "canvas",
    "network-attachment",
    "network-mime",
    "browser-download",
    "context-menu",
    "something-new",
  ]) {
    const label = reasonLabel(reason);
    assert.equal(typeof label, "string");
    assert.ok(label.length > 0);
    assert.notEqual(label, reason, `reason ${reason} has no human label`);
  }
});
