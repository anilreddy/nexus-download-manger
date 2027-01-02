/* BloodFlow Capture — Light / System / Dark, in one place, for all three surfaces.
 *
 * The rule is the desktop application's (`bloodflow.ui.theme.Preference.resolve`): there are two
 * appearances and one preference that follows the host. `system` is therefore resolved, never
 * written to the DOM as a third state, which is why `theme.css` only has to know two palettes.
 *
 * Two things keep the surfaces in step:
 *
 * - `chrome.storage.onChanged` — the popup, the options page and the content script all read the same
 *   key, so changing the theme on any of them repaints the others without a message;
 * - `prefers-color-scheme` — while the preference is System, a change in the OS repaints immediately;
 *   that is also how the extension stays in step with the desktop application, whose own System
 *   setting resolves from the same source.
 */

import { loadSettings, patchSettings, onSettingsChanged } from "./storage.js";

export const APPEARANCES = ["light", "system", "dark"];

export function isAppearance(value) {
  return APPEARANCES.includes(value);
}

/** `system` + the host's answer → `light` or `dark`. */
export function resolveAppearance(preference, systemIsDark) {
  if (preference === "light" || preference === "dark") {
    return preference;
  }
  return systemIsDark ? "dark" : "light";
}

export function systemIsDark() {
  if (typeof matchMedia !== "function") {
    return false;
  }
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

/** Write the resolved appearance; `[data-theme]` is what every rule in `theme.css` keys off. */
export function applyAppearance(root, preference) {
  const resolved = resolveAppearance(preference, systemIsDark());
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-preference", preference);
  root.style.colorScheme = resolved;
  return resolved;
}

/**
 * Keep `root` painted from storage, and from the OS while the preference is System.
 *
 * Returns a teardown function, and the current preference, which every caller needs anyway.
 */
export async function mountTheme(root = document.documentElement, onChange = () => {}) {
  let preference = "system";
  applyAppearance(root, preference);

  const settings = await loadSettings();
  preference = isAppearance(settings.appearance) ? settings.appearance : "system";
  applyAppearance(root, preference);
  onChange(preference);

  const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const onSystemChange = () => {
    if (preference === "system") {
      applyAppearance(root, preference);
      onChange(preference);
    }
  };
  if (media && media.addEventListener) {
    media.addEventListener("change", onSystemChange);
  }

  const stopStorage = onSettingsChanged((next) => {
    if (!isAppearance(next.appearance) || next.appearance === preference) {
      return;
    }
    preference = next.appearance;
    applyAppearance(root, preference);
    onChange(preference);
  });

  return {
    get preference() {
      return preference;
    },
    async set(next) {
      if (!isAppearance(next)) {
        return preference;
      }
      preference = next;
      applyAppearance(root, preference);
      onChange(preference);
      await patchSettings({ appearance: next });
      return preference;
    },
    dispose() {
      if (media && media.removeEventListener) {
        media.removeEventListener("change", onSystemChange);
      }
      stopStorage();
    },
  };
}

/** The next appearance in the popup's three-state cycle: light → system → dark → light. */
export function nextAppearance(current) {
  const index = APPEARANCES.indexOf(current);
  return APPEARANCES[(index + 1) % APPEARANCES.length];
}

export function appearanceLabel(preference) {
  switch (preference) {
    case "light":
      return "Light";
    case "dark":
      return "Dark";
    default:
      return "System";
  }
}
