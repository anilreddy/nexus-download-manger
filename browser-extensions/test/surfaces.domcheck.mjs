/* A DOM check for the two rendered surfaces, without a browser.
 *
 * The extension's popup and options page are ordinary HTML plus an ES module, so they can be run
 * against `jsdom` with the mock IPC adapter standing in for `chrome.*`. That is not a substitute for
 * looking at them — nothing here proves a pixel — but it does prove the thing that breaks silently: a
 * selector that matches nothing, a message the worker never answers, a render that throws before it
 * paints.
 *
 * It lives beside the unit tests and is skip-by-default because `jsdom` is not a dependency of this
 * repository (nothing here needs npm to build the extension). Run it with:
 *
 *     npm install --prefix /tmp/domcheck jsdom
 *     BLOODFLOW_JSDOM=/tmp/domcheck/node_modules/jsdom node --test browser-extensions/test/
 *
 * Without that variable the file reports itself skipped rather than pretending to pass.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const jsdomPath = process.env.BLOODFLOW_JSDOM ? path.join(process.env.BLOODFLOW_JSDOM, "lib/api.js") : "";

async function loadDom(htmlName) {
  const { JSDOM } = await import(jsdomPath);
  const html = readFileSync(path.join(root, htmlName), "utf8");
  const dom = new JSDOM(html, {
    url: `http://localhost/${htmlName}?appearance=dark&connection=local`,
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  return dom;
}

test("the popup renders its header, chips, targets and sparkline", { skip: !jsdomPath && "set BLOODFLOW_JSDOM" }, async () => {
  const dom = await loadDom("popup/popup.html");
  const { window } = dom;

  // The mock installs `chrome` and answers every message the surface sends.
  const { installMockChrome } = await import(path.join(root, "shared/mock-ipc.js"));
  window.chrome = undefined;
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.location = window.location;
  globalThis.localStorage = window.localStorage;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.CustomEvent = window.CustomEvent;
  globalThis.Event = window.Event;
  installMockChrome({ connection: "local" });
  window.chrome = globalThis.chrome;

  await import(path.join(root, "popup/popup.js"));
  await new Promise((resolve) => setTimeout(resolve, 400));

  const doc = window.document;
  assert.ok(doc.querySelector("#brand svg"), "the brand mark is drawn");
  assert.equal(doc.querySelectorAll("#chips .bf-chip").length, 6, "six category chips");
  assert.ok(doc.querySelectorAll("#targets .target").length >= 5, "the fixture targets are listed");
  assert.match(doc.querySelector("#spark-line").getAttribute("d") || "", /^M /, "the sparkline has a path");
  assert.equal(doc.querySelector("#status-label").textContent, "Connected · Local IPC");
  assert.equal(doc.querySelector("#preview-pill").hidden, false, "the preview pill is honest about the mock");
  assert.equal(doc.documentElement.getAttribute("data-theme"), "dark", "the seeded appearance is applied");
});

test("the options page paints every control from settings", { skip: !jsdomPath && "set BLOODFLOW_JSDOM" }, async () => {
  const dom = await loadDom("options/options.html");
  const { window } = dom;
  const { installMockChrome } = await import(path.join(root, "shared/mock-ipc.js"));

  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.location = window.location;
  globalThis.localStorage = window.localStorage;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.IntersectionObserver = window.IntersectionObserver || class {
    observe() {}
    disconnect() {}
  };
  window.chrome = undefined;
  installMockChrome({ connection: "local" });
  window.chrome = globalThis.chrome;

  await import(path.join(root, "options/options.js"));
  await new Promise((resolve) => setTimeout(resolve, 400));

  const doc = window.document;
  assert.equal(doc.querySelectorAll(".theme-card").length, 3, "three appearance cards");
  const transport = doc.querySelector('[data-setting="bridge.transport"]');
  assert.equal(transport.value, "native", "the default transport is native messaging");
  assert.ok(doc.querySelector("#rail-brand svg"), "the rail carries the brand mark");
  assert.equal(doc.querySelector("#preview-pill").hidden, false);
});
