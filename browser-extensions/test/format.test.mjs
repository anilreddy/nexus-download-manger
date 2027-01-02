/* Counters, settings and the toolbar state machine — the parts a screenshot cannot prove. */

import test from "node:test";
import assert from "node:assert/strict";

import { bytes, speed, count, duration, relativeTime, hostOf, percent } from "../shared/format.js";
import { mergeSettings, maskToken, DEFAULTS } from "../shared/storage.js";
import { CONNECTION, toolbarState, CONNECTION_LABEL, MESSAGE } from "../shared/protocol.js";

test("sizes are binary, one decimal, and never '1024 KB'", () => {
  assert.equal(bytes(0), "0 B");
  assert.equal(bytes(512), "512 B");
  assert.equal(bytes(1024), "1.0 KB");
  assert.equal(bytes(1536), "1.5 KB");
  assert.equal(bytes(1024 * 1024), "1.0 MB");
  assert.equal(bytes(1024 * 1024 * 1024 * 1.5), "1.5 GB");
  assert.equal(bytes(1024 * 1024 * 100), "100 MB");
  assert.equal(bytes(null), "—");
  assert.equal(bytes(undefined), "—");
});

test("a speed carries its unit and never a negative", () => {
  assert.equal(speed(1024 * 1024), "1.0 MB/s");
  assert.equal(speed(0), "0 B/s");
  assert.equal(speed(-5), "0 B/s");
});

test("a count agrees with its noun", () => {
  assert.equal(count(1, "stream"), "1 stream");
  assert.equal(count(14, "stream"), "14 streams");
  assert.equal(count(0, "item"), "0 items");
});

test("durations are coarse on purpose", () => {
  assert.equal(duration(3), "3s");
  assert.equal(duration(90), "1m");
  assert.equal(duration(3600 * 2), "2h");
  assert.equal(duration(86400), "1d");
});

test("relative time reads like a person wrote it", () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  assert.equal(relativeTime(now - 2_000, now), "just now");
  assert.equal(relativeTime(now - 40_000, now), "40s ago");
  assert.equal(relativeTime(now - 300_000, now), "5m ago");
  assert.equal(relativeTime("not a date", now), "—");
});

test("a host loses its www and a percentage never exceeds 100", () => {
  assert.equal(hostOf("https://www.example.org/a/b?c=1"), "example.org");
  assert.equal(hostOf("nonsense"), "");
  assert.equal(percent(1, 2), "50%");
  assert.equal(percent(3, 2), "100%");
  assert.equal(percent(0, 0), "0%");
});

test("settings merge only along the defaults' shape", () => {
  const merged = mergeSettings(structuredClone(DEFAULTS), {
    appearance: "dark",
    bridge: { token: "abc", transport: "websocket" },
    interception: { enabled: true, minBytes: "2048" },
    somethingElse: { evil: true },
  });
  assert.equal(merged.appearance, "dark");
  assert.equal(merged.bridge.token, "abc");
  assert.equal(merged.bridge.transport, "websocket");
  assert.equal(merged.bridge.nativeHost, DEFAULTS.bridge.nativeHost, "untouched keys keep their default");
  assert.equal(merged.interception.minBytes, 2048, "a numeric string from an <input> becomes a number");
  assert.equal(merged.interception.enabled, true);
  assert.equal("somethingElse" in merged, false, "an unknown key is dropped, not stored");
});

test("a hostile or stale value cannot change a type", () => {
  const merged = mergeSettings(structuredClone(DEFAULTS), { appearance: 7, followDesktop: "yes" });
  assert.equal(merged.appearance, DEFAULTS.appearance);
  assert.equal(merged.followDesktop, DEFAULTS.followDesktop);
});

test("a token is masked to its last four characters", () => {
  assert.equal(maskToken(""), "");
  assert.equal(maskToken("short"), "•••••");
  const masked = maskToken("0123456789abcdef0123456789abcdef");
  assert.ok(masked.endsWith("cdef"));
  assert.equal(masked.includes("0123"), false);
});

test("the toolbar state is a function of the connection, not of a render", () => {
  assert.equal(toolbarState({ connection: CONNECTION.LOCAL, capturing: true, count: 0 }), "idle");
  assert.equal(toolbarState({ connection: CONNECTION.LOCAL, capturing: true, count: 3 }), "capturing");
  assert.equal(toolbarState({ connection: CONNECTION.SYNC, capturing: true, count: 3 }), "sync");
  assert.equal(toolbarState({ connection: CONNECTION.OFFLINE, capturing: true, count: 3 }), "offline");
  assert.equal(toolbarState({ connection: CONNECTION.ERROR, capturing: true, count: 3 }), "error");
});

test("every connection has a label and every message has a unique name", () => {
  for (const connection of Object.values(CONNECTION)) {
    assert.equal(typeof CONNECTION_LABEL[connection], "string");
    assert.ok(CONNECTION_LABEL[connection].length > 0);
  }
  const values = Object.values(MESSAGE);
  assert.equal(new Set(values).size, values.length, "two messages share a name");
  assert.ok(values.every((value) => value.includes(":")), "message names are namespaced");
});
