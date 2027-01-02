/* BloodFlow Capture — the page pill.
 *
 * On a page with several streams (a lecture portal, a video site, a firmware download index) the
 * popup is a second click away and the count is the only thing a person needs. The pill answers that
 * in one line: `14 streams · Send to BloodFlow`, floating above the page's own chrome, dismissing
 * itself, and remembering that it was dismissed for this host.
 *
 * It is off by default. It appears only when the options page says so *and* the scan found at least
 * `minStreams` targets, and it is a shadow-rooted element with its own stylesheet, so a page's CSS
 * cannot restyle it and its CSS cannot leak into the page.
 */

(() => {
  "use strict";

  const HOST = "bloodflow-pill";
  let root = null;
  let hostElement = null;
  let state = { enabled: false, minStreams: 2 };
  let report = null;

  const STYLE = `
    :host { all: initial; }
    .pill {
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 2147483646;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 10px 8px 12px;
      border: 1px solid var(--bf-border, #2c2c35);
      border-radius: 999px;
      background: var(--bf-surface, #19191f);
      color: var(--bf-text, #f5f5f7);
      font: 500 12px/1.2 ui-sans-serif, -apple-system, "Segoe UI", Inter, sans-serif;
      box-shadow: 0 8px 24px rgb(0 0 0 / 28%);
      animation: rise 180ms cubic-bezier(.2,0,.13,1);
    }
    @keyframes rise { from { transform: translateY(6px); opacity: 0 } to { transform: none; opacity: 1 } }
    .dot { width: 8px; height: 8px; border-radius: 999px; background: var(--bf-accent, #dc2626); flex: none }
    .label { font-variant-numeric: tabular-nums; white-space: nowrap }
    .label b { font-weight: 600 }
    button {
      all: unset;
      cursor: pointer;
      border-radius: 999px;
      padding: 5px 10px;
      background: var(--bf-accent, #dc2626);
      color: #fff;
      font: inherit;
      font-size: 11.5px;
      white-space: nowrap;
    }
    button:hover { background: var(--bf-accent-hover, #ef4444) }
    .close {
      all: unset;
      cursor: pointer;
      width: 18px; height: 18px;
      display: grid; place-items: center;
      border-radius: 999px;
      color: var(--bf-text-secondary, #a3a3b0);
      font-size: 13px;
    }
    .close:hover { background: rgb(255 255 255 / 8%); color: var(--bf-text, #f5f5f7) }
  `;

  function dismissed(host) {
    try {
      return sessionStorage.getItem(`bloodflow:pill:${host}`) === "1";
    } catch {
      return false;
    }
  }

  function dismiss(host) {
    try {
      sessionStorage.setItem(`bloodflow:pill:${host}`, "1");
    } catch {
      /* a page that forbids storage still gets the pill hidden for this view */
    }
  }

  function build(count) {
    hostElement = document.createElement("div");
    hostElement.id = HOST;
    hostElement.style.all = "initial";
    root = hostElement.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = STYLE;

    const pill = document.createElement("div");
    pill.className = "pill";

    const dot = document.createElement("span");
    dot.className = "dot";

    const label = document.createElement("span");
    label.className = "label";
    label.innerHTML = `<b>${count}</b> ${count === 1 ? "stream" : "streams"}`;

    const send = document.createElement("button");
    send.textContent = "Send to BloodFlow";
    send.addEventListener("click", async () => {
      send.textContent = "Sending…";
      try {
        const reply = await chrome.runtime.sendMessage({
          type: "overlay:handoff",
          targets: report?.targets || [],
          url: report?.url || location.href,
        });
        send.textContent = reply?.accepted ? "Sent ✓" : "Queued ✓";
      } catch {
        send.textContent = "Queued ✓";
      }
      setTimeout(() => pill.remove(), 1400);
    });

    const close = document.createElement("button");
    close.className = "close";
    close.textContent = "✕";
    close.setAttribute("aria-label", "Hide for this site");
    close.addEventListener("click", () => {
      dismiss(location.hostname);
      pill.remove();
    });

    pill.append(dot, label, send, close);
    root.append(style, pill);
    document.documentElement.appendChild(hostElement);
  }

  async function evaluate() {
    if (!state.enabled) {
      return;
    }
    if (dismissed(location.hostname)) {
      return;
    }
    if (!globalThis.__bloodflowScan) {
      return;
    }
    try {
      report = await globalThis.__bloodflowScan();
    } catch {
      return;
    }
    const streams = report.targets.filter((t) => t.reason === "stream" || /\.(m3u8|mpd)$/i.test(t.url)).length;
    const count = streams >= state.minStreams ? streams : report.targets.length;
    if (count < state.minStreams || document.getElementById(HOST)) {
      return;
    }
    build(count);
  }

  chrome.runtime
    .sendMessage({ type: "overlay:state" })
    .then((reply) => {
      state = { enabled: Boolean(reply?.enabled), minStreams: Number(reply?.minStreams) || 2 };
      // The scanner reports asynchronously on load; give it the frame it needs, then look.
      setTimeout(evaluate, 600);
    })
    .catch(() => {});

  // A single-page app can load a new episode without a navigation: one more look, once, on settle.
  let timer = null;
  const observer = new MutationObserver(() => {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      if (!document.getElementById(HOST)) {
        evaluate();
      }
    }, 1500);
  });
  try {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  } catch {
    /* a document that cannot be observed simply gets the one look above */
  }
})();
