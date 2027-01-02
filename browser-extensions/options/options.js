/* The options page — every setting, saved as it is changed.
 *
 * There is no Save button, and that is a decision: a settings page with a Save button has a dirty
 * state, and a dirty state is a way to lose a change. Each control writes its own value through
 * `settings:patch`, the worker merges it against the defaults, and the popup picks the change up from
 * `chrome.storage.onChanged` without a message.
 */

import { MESSAGE, CONNECTION, CONNECTION_LABEL } from "../shared/protocol.js";
import { icon, brandMark } from "../shared/icons.js";
import { mountTheme, APPEARANCES, appearanceLabel } from "../shared/theme.js";
import { bytes } from "../shared/format.js";
import { maskToken } from "../shared/storage.js";
import { isPreview, installMockChrome } from "../shared/mock-ipc.js";

const state = {
  settings: null,
  status: null,
  preview: false,
};

async function send(message) {
  try {
    return (await chrome.runtime.sendMessage(message)) || {};
  } catch (error) {
    return { error: String(error?.message || error) };
  }
}

function get(path, object = state.settings) {
  return path.split(".").reduce((value, key) => (value == null ? undefined : value[key]), object);
}

function setDeep(target, path, value) {
  const keys = path.split(".");
  let cursor = target;
  for (const key of keys.slice(0, -1)) {
    cursor[key] = cursor[key] && typeof cursor[key] === "object" ? { ...cursor[key] } : {};
    cursor = cursor[key];
  }
  cursor[keys[keys.length - 1]] = value;
  return target;
}

/* -------------------------------------------------------------------------------- paint ------- */

function paintAppearance(active) {
  for (const card of document.querySelectorAll(".theme-card")) {
    const isActive = card.dataset.appearance === active;
    card.setAttribute("aria-checked", String(isActive));
    card.tabIndex = isActive ? 0 : -1;
  }
}

function paintControls() {
  for (const input of document.querySelectorAll("[data-setting]")) {
    const path = input.dataset.setting;
    const value = get(path);
    if (input.type === "checkbox") {
      input.checked = Boolean(value);
    } else if (input.tagName === "TEXTAREA") {
      input.value = Array.isArray(value) ? value.join("\n") : String(value ?? "");
    } else if (input.type === "password") {
      input.value = String(value ?? "");
      input.placeholder = value ? maskToken(value) : input.placeholder;
    } else {
      input.value = value === undefined || value === null ? "" : String(value);
    }
  }
  const minBytes = get("interception.minBytes") || 0;
  document.getElementById("min-bytes-label").textContent = minBytes > 0 ? bytes(minBytes) : "no floor";
}

function paintStatus(status) {
  state.status = status;
  const connection = status?.connection || CONNECTION.OFFLINE;
  const dot = document.getElementById("rail-dot");
  dot.dataset.state = connection;
  document.getElementById("rail-status").textContent =
    connection === CONNECTION.LOCAL && status.daemon ? `${status.daemon}` : CONNECTION_LABEL[connection];

  const note = document.getElementById("pairing-note");
  if (status?.paired) {
    note.textContent = `Paired ${status.tokenHint ? `· token ${status.tokenHint}` : ""}${status.daemon ? ` · ${status.daemon}` : ""}`;
  } else if (status?.lastError) {
    note.textContent = `Not paired — ${status.lastError}`;
  } else {
    note.textContent = "Not paired. Native messaging pairs without a token.";
  }
}

async function paintCacheCount() {
  const reply = await send({ type: MESSAGE.CAPTURES_GET });
  const count = (reply.targets || []).length;
  document.getElementById("cache-count").textContent =
    count === 0 ? "The capture list is empty." : `${count} captured target${count === 1 ? "" : "s"} stored locally.`;
  document.getElementById("version").textContent = `BloodFlow Capture ${chrome.runtime.getManifest?.().version || "2.0.0"}`;
}

/* -------------------------------------------------------------------------------- wiring ------ */

async function save(path, value) {
  const patch = setDeep({}, path, value);
  const reply = await send({ type: MESSAGE.SETTINGS_PATCH, patch });
  if (reply.settings) {
    state.settings = reply.settings;
    paintControls();
  }
}

function wireControls() {
  for (const input of document.querySelectorAll("[data-setting]")) {
    const path = input.dataset.setting;
    if (input.type === "checkbox") {
      input.addEventListener("change", () => save(path, input.checked));
    } else if (input.tagName === "TEXTAREA") {
      input.addEventListener("change", () => {
        const entries = input.value
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        save(path, entries);
      });
    } else if (input.type === "number") {
      input.addEventListener("change", () => save(path, Number(input.value) || 0));
    } else {
      input.addEventListener("change", () => save(path, input.value.trim()));
      if (input.type === "password") {
        input.addEventListener("blur", () => {
          input.value = get(path) || "";
        });
      }
    }
  }
}

async function wireTheme() {
  const theme = await mountTheme(document.documentElement, paintAppearance);
  for (const card of document.querySelectorAll(".theme-card")) {
    card.addEventListener("click", async () => {
      const next = card.dataset.appearance;
      if (!APPEARANCES.includes(next)) {
        return;
      }
      await theme.set(next);
      card.focus();
      document.getElementById("rail-status").title = `Appearance: ${appearanceLabel(next)}`;
    });
  }
  return theme;
}

function wireActions() {
  document.getElementById("pair").addEventListener("click", async () => {
    const input = document.querySelector('[data-setting="bridge.token"]');
    const token = input.value.trim();
    const reply = await send({ type: MESSAGE.BRIDGE_PAIR, token: token.length > 0 ? token : undefined });
    paintStatus(reply.status || (await send({ type: MESSAGE.BRIDGE_STATUS })));
    document.getElementById("pairing-note").textContent = reply.ok
      ? token
        ? "Token stored — the daemon verifies it on the next hand-off."
        : "Asked the daemon to pair; it will answer on the native channel."
      : `Pairing failed — ${reply.error || "no transport"}`;
  });

  document.getElementById("reconnect").addEventListener("click", async () => {
    const reply = await send({ type: MESSAGE.BRIDGE_CONNECT });
    paintStatus(reply);
    document.getElementById("pairing-note").textContent = "Reconnecting…";
  });

  document.getElementById("grant").addEventListener("click", async () => {
    const reply = await send({ type: MESSAGE.HOST_PERMISSION_REQUEST });
    document.getElementById("grant-note").textContent = reply.granted
      ? "Granted — interception can see responses on the sites you allowed."
      : "Not granted — the popup can still scan the tab you click from.";
  });

  document.getElementById("clear-cache").addEventListener("click", async () => {
    const reply = await send({ type: MESSAGE.CAPTURES_CLEAR });
    document.getElementById("cache-count").textContent = reply.cleared
      ? `Cleared ${reply.cleared} captured target${reply.cleared === 1 ? "" : "s"}.`
      : "The capture list was already empty.";
  });
}

function wireRail() {
  const links = [...document.querySelectorAll(".rail-link")];
  const sections = links
    .map((link) => document.getElementById(link.dataset.section))
    .filter(Boolean);

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) {
          continue;
        }
        for (const link of links) {
          link.setAttribute("aria-current", String(link.dataset.section === entry.target.id));
        }
      }
    },
    { rootMargin: "-20% 0px -60% 0px", threshold: 0 },
  );
  for (const section of sections) {
    observer.observe(section);
  }
}

/* ---------------------------------------------------------------------------------- boot ----- */

async function boot() {
  state.preview = isPreview();
  if (state.preview) {
    installMockChrome();
    document.getElementById("preview-pill").hidden = false;
  }

  document.getElementById("rail-brand").append(brandMark({ size: 26 }));
  document.getElementById("reconnect-icon").append(icon("refresh", { size: 13 }));
  document.getElementById("clear-icon").append(icon("trash", { size: 13 }));

  await wireTheme();

  const settings = await send({ type: MESSAGE.SETTINGS_GET });
  state.settings = settings.settings || {};
  paintControls();
  wireControls();
  wireActions();
  wireRail();

  paintStatus(await send({ type: MESSAGE.BRIDGE_STATUS }));
  await paintCacheCount();

  // A daemon that reconnects while this page is open should say so without a reload.
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "bridge:status-push") {
      paintStatus(message.status);
    } else if (message?.type === "captures:changed") {
      paintCacheCount();
    }
  });

  setInterval(async () => {
    paintStatus(await send({ type: MESSAGE.BRIDGE_STATUS }));
  }, 3000);
}

boot().catch((error) => {
  document.querySelector(".content").insertAdjacentHTML(
    "afterbegin",
    `<p class="lede" style="color:var(--danger)">${String(error)}</p>`,
  );
});
