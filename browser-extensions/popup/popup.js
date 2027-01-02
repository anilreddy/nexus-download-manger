/* The popup — a view of the service worker, not a second copy of it.
 *
 * Everything shown here is either a message to the worker (`captures:*`, `queue:*`, `bridge:*`) or a
 * setting it reads back (`settings:get`). The one exception is the theme, which the popup applies
 * itself so that the first paint is the right appearance rather than a flash of the wrong one: the
 * value is in `chrome.storage.local`, and `theme.css` has a `prefers-color-scheme` fallback for the
 * milliseconds before this script runs.
 */

import { MESSAGE, CONNECTION, CONNECTION_LABEL } from "../shared/protocol.js";
import { CATEGORIES } from "../shared/categories.js";
import { bytes, speed as formatSpeed, hostOf, relativeTime, count } from "../shared/format.js";
import { icon, brandMark } from "../shared/icons.js";
import { mountTheme, nextAppearance, appearanceLabel } from "../shared/theme.js";
import { isPreview, installMockChrome } from "../shared/mock-ipc.js";

const state = {
  targets: [],
  counts: { all: 0 },
  category: "all",
  selected: new Set(),
  tab: null,
  status: null,
  settings: null,
  preview: false,
};

const el = {};

function $(id) {
  return document.getElementById(id);
}

async function send(message) {
  try {
    const reply = await chrome.runtime.sendMessage(message);
    return reply || {};
  } catch (error) {
    return { error: String(error?.message || error) };
  }
}

/* ------------------------------------------------------------------------------- chrome ------- */

function paintStaticIcons() {
  $("brand").append(brandMark({ size: 24 }));
  $("options-icon").append(icon("sliders", { size: 15 }));
  $("reconnect-icon").append(icon("refresh", { size: 13 }));
  $("telemetry-icon").append(icon("pulse", { size: 12 }));
  $("scan-icon").append(icon("browser", { size: 13 }));
}

function paintThemeButton(preference) {
  const holder = $("theme-icon");
  holder.replaceChildren(icon(preference === "dark" ? "moon" : preference === "light" ? "sun" : "monitor", { size: 15 }));
  const button = $("theme-toggle");
  button.setAttribute("aria-label", `Appearance: ${appearanceLabel(preference)} — click for ${appearanceLabel(nextAppearance(preference))}`);
  button.title = `Appearance: ${appearanceLabel(preference)}`;
}

/* -------------------------------------------------------------------------------- status ----- */

function paintStatus(status) {
  state.status = status;
  const connection = status?.connection || CONNECTION.OFFLINE;
  const dot = $("status-dot");
  dot.dataset.state = connection;
  $("status-label").textContent = CONNECTION_LABEL[connection] || CONNECTION_LABEL.offline;
  $("speed").textContent = formatSpeed(status?.speed || 0);
  $("preview-pill").hidden = !state.preview;

  const reconnect = $("reconnect");
  reconnect.title = connection === CONNECTION.LOCAL
    ? "Disconnect from the daemon"
    : "Reconnect to the daemon";
  reconnect.replaceChildren(icon(connection === CONNECTION.LOCAL ? "connected" : "refresh", { size: 13 }));

  paintSparkline(status?.history || []);
  paintFlows(status?.flows || []);
}

function paintSparkline(history) {
  const values = history.length > 1 ? history : [0, 0];
  const width = 360;
  const height = 34;
  const max = Math.max(...values, 1);
  const step = width / (values.length - 1);
  const points = values.map((value, index) => {
    const x = index * step;
    const y = height - 2 - (Math.min(value, max) / max) * (height - 6);
    return [x, y];
  });
  // A smooth line: midpoint quadratics, which read as a rate rather than as a bar chart.
  let line = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length; i += 1) {
    const [px, py] = points[i - 1];
    const [x, y] = points[i];
    const cx = (px + x) / 2;
    line += ` Q ${cx.toFixed(1)} ${py.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  const area = `${line} L ${width} ${height} L 0 ${height} Z`;
  $("spark-line").setAttribute("d", line);
  $("spark-area").setAttribute("d", area);
}

function paintFlows(flows) {
  const active = flows.filter((flow) => !flow.paused);
  const total = active.reduce((sum, flow) => sum + (flow.speed || 0), 0);
  $("flow-summary").textContent = flows.length === 0
    ? "No active flows"
    : `${count(active.length, "flow")} active · ${formatSpeed(total)}`;

  const wrap = document.querySelector(".sparkline-wrap");
  let list = document.getElementById("flows");
  if (flows.length === 0) {
    list?.remove();
    return;
  }
  if (!list) {
    list = document.createElement("ul");
    list.id = "flows";
    list.className = "flows";
    wrap.append(list);
  }
  list.replaceChildren(
    ...flows.slice(0, 3).map((flow) => {
      const row = document.createElement("li");
      row.className = "flow";
      const bar = document.createElement("span");
      bar.className = "flow-bar";
      const fill = document.createElement("span");
      fill.style.width = `${Math.round((flow.progress || 0) * 100)}%`;
      bar.append(fill);
      const name = document.createElement("span");
      name.className = "flow-name";
      name.textContent = flow.name;
      const button = document.createElement("button");
      button.className = "bf-icon-button flow-toggle";
      button.type = "button";
      button.title = flow.paused ? "Resume" : "Pause";
      button.setAttribute("aria-label", `${flow.paused ? "Resume" : "Pause"} ${flow.name}`);
      button.append(icon(flow.paused ? "play" : "pause", { size: 12 }));
      button.addEventListener("click", async () => {
        const reply = await send({ type: flow.paused ? MESSAGE.FLOW_RESUME : MESSAGE.FLOW_PAUSE, id: flow.id });
        if (reply && !reply.error) {
          paintStatus(reply);
        }
      });
      row.append(bar, name, button);
      return row;
    }),
  );
}

/* -------------------------------------------------------------------------------- chips ------ */

function paintChips() {
  const chips = $("chips");
  chips.replaceChildren(
    ...CATEGORIES.map((category) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "bf-chip";
      button.setAttribute("aria-pressed", String(state.category === category.id));
      button.append(icon(category.icon, { size: 12 }));
      const label = document.createElement("span");
      label.textContent = category.label;
      const counter = document.createElement("span");
      counter.className = "counter";
      counter.textContent = String(state.counts[category.id] ?? 0);
      button.append(label, counter);
      button.addEventListener("click", () => {
        state.category = category.id;
        paintChips();
        paintTargets();
      });
      return button;
    }),
  );
}

/* ------------------------------------------------------------------------------- targets ----- */

function categoryIcon(category) {
  const found = CATEGORIES.find((entry) => entry.id === category);
  return found ? found.icon : "download";
}

function visibleTargets() {
  if (state.category === "all") {
    return state.targets;
  }
  return state.targets.filter((target) => target.category === state.category);
}

function paintTargets() {
  const list = $("targets");
  const targets = visibleTargets();
  $("empty").hidden = targets.length > 0;
  list.hidden = targets.length === 0;

  list.replaceChildren(
    ...targets.map((target) => {
      const item = document.createElement("li");
      item.className = "target";
      item.dataset.checked = String(state.selected.has(target.id));

      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = state.selected.has(target.id);
      box.setAttribute("aria-label", `Select ${target.filename || target.url}`);
      box.addEventListener("change", () => {
        if (box.checked) {
          state.selected.add(target.id);
        } else {
          state.selected.delete(target.id);
        }
        item.dataset.checked = String(box.checked);
        paintSelection();
      });

      const badge = document.createElement("span");
      badge.className = "target-icon";
      badge.append(icon(categoryIcon(target.category), { size: 14 }));

      const body = document.createElement("div");
      body.className = "target-body";
      const name = document.createElement("div");
      name.className = "target-name";
      name.textContent = target.filename || target.url;
      name.title = target.url;
      const meta = document.createElement("div");
      meta.className = "target-meta";
      const parts = [
        span("size", target.bytes ? bytes(target.bytes) : "size unknown"),
        span("sep", "·"),
        span("", target.host || hostOf(target.url)),
        span("sep", "·"),
        span("", target.note || relativeTime(target.addedAt)),
      ];
      meta.append(...parts);
      body.append(name, meta);

      item.append(box, badge, body);
      item.addEventListener("click", (event) => {
        if (event.target === box) {
          return;
        }
        box.checked = !box.checked;
        box.dispatchEvent(new Event("change"));
      });
      return item;
    }),
  );

  paintSelection();
}

function span(className, text) {
  const element = document.createElement("span");
  if (className) {
    element.className = className;
  }
  element.textContent = text;
  return element;
}

function paintSelection() {
  const visible = visibleTargets();
  const selected = visible.filter((target) => state.selected.has(target.id)).length;
  $("selection-label").textContent = `${selected} selected`;
  $("send-selected").disabled = selected === 0;
  $("select-all").checked = visible.length > 0 && selected === visible.length;
  $("select-all").indeterminate = selected > 0 && selected < visible.length;
  $("grab-all").textContent = `Grab all${state.counts.all ? ` (${state.counts.all})` : ""}`;
}

/* ------------------------------------------------------------------------------- actions ----- */

function toast(message) {
  const element = $("toast");
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    element.hidden = true;
  }, 2200);
}

async function refresh() {
  const reply = await send({ type: MESSAGE.CAPTURES_GET });
  if (reply.error) {
    return;
  }
  state.targets = reply.targets || [];
  state.counts = reply.counts || { all: state.targets.length };
  state.tab = reply.tab || state.tab;
  // Drop selections for targets that are gone (sent, or cleared from the options page).
  const alive = new Set(state.targets.map((target) => target.id));
  for (const id of [...state.selected]) {
    if (!alive.has(id)) {
      state.selected.delete(id);
    }
  }
  paintPage();
  paintChips();
  paintTargets();
}

function paintPage() {
  const tab = state.tab;
  $("page-title").textContent = tab?.title || "This tab";
  $("page-host").textContent = tab?.url ? hostOf(tab.url) : "";
}

async function scan() {
  const button = $("scan");
  button.disabled = true;
  const reply = await send({ type: MESSAGE.CAPTURES_SCAN });
  button.disabled = false;
  if (reply.error) {
    toast(reply.error);
    return;
  }
  state.targets = reply.targets || state.targets;
  state.counts = reply.counts || state.counts;
  paintChips();
  paintTargets();
  toast(reply.added ? `${count(reply.added, "target")} found` : "Nothing new on this page");
}

async function sendSelected() {
  const ids = [...state.selected];
  if (ids.length === 0) {
    return;
  }
  const button = $("send-selected");
  button.disabled = true;
  const reply = await send({ type: MESSAGE.SEND_TARGETS, ids });
  if (reply.error) {
    toast(reply.error);
    button.disabled = false;
    return;
  }
  state.selected.clear();
  await refresh();
  toast(reply.queued ? `Queued ${count(reply.accepted, "item")} until the daemon is up` : `Sent ${count(reply.accepted, "item")} to BloodFlow`);
}

async function grabAll() {
  await send({ type: MESSAGE.SEND_ALL, category: state.category });
  await refresh();
  toast("Handing the page to BloodFlow");
}

/* ---------------------------------------------------------------------------------- boot ----- */

async function boot() {
  state.preview = isPreview();
  if (state.preview) {
    installMockChrome();
  }
  paintStaticIcons();

  const theme = await mountTheme(document.documentElement, paintThemeButton);
  $("theme-toggle").addEventListener("click", () => {
    theme.set(nextAppearance(theme.preference));
  });

  $("options-link").addEventListener("click", () => {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      location.href = "../options/options.html";
    }
  });

  $("reconnect").addEventListener("click", async () => {
    const connected = state.status?.connection === CONNECTION.LOCAL;
    const reply = connected
      ? await send({ type: MESSAGE.BRIDGE_DISCONNECT })
      : await send({ type: MESSAGE.BRIDGE_CONNECT });
    if (reply && !reply.error) {
      paintStatus(reply);
      toast(connected ? "Disconnected" : "Reconnecting…");
    }
  });

  $("telemetry").addEventListener("click", async () => {
    const reply = await send({ type: MESSAGE.TELEMETRY_OPEN });
    toast(reply.ok ? "Telemetry opened in BloodFlow" : "The desktop app is not reachable");
  });

  $("scan").addEventListener("click", scan);
  $("grab-all").addEventListener("click", grabAll);
  $("send-selected").addEventListener("click", sendSelected);
  $("select-all").addEventListener("change", (event) => {
    const visible = visibleTargets();
    if (event.target.checked) {
      for (const target of visible) {
        state.selected.add(target.id);
      }
    } else {
      for (const target of visible) {
        state.selected.delete(target.id);
      }
    }
    paintTargets();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "bridge:status-push") {
      paintStatus(message.status);
    } else if (message?.type === "captures:changed") {
      refresh();
    }
  });

  await refresh();
  paintStatus(await send({ type: MESSAGE.BRIDGE_STATUS }));

  // The worker pushes changes, but a daemon's speed changes on its own; one slow poll keeps a popup
  // that is genuinely open in step without a message per tick.
  setInterval(async () => {
    paintStatus(await send({ type: MESSAGE.BRIDGE_STATUS }));
  }, 1500);
}

boot().catch((error) => {
  document.body.innerHTML = `<p style="padding:16px;font:13px sans-serif;color:#a80e28">${String(error)}</p>`;
});

export { state };
