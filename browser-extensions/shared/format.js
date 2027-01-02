/* BloodFlow Capture — the numbers, written the way the desktop application writes them.
 *
 * Every counter in the popup is tabular (see `theme.css`), so the only remaining question is what the
 * characters are: a size has one decimal until it is large enough that the decimal is noise, a speed
 * carries its unit, and a duration is never rendered as `0:00:00` when it is three seconds old.
 * Pure functions, because a formatting bug is the cheapest kind to test and the most visible.
 */

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** `1_234_567` → `1.2 MB`. Binary units, one decimal, matching the desktop's row metadata. */
export function bytes(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) {
    return "—";
  }
  let value = Math.max(0, Number(n));
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) {
    return `${Math.round(value)} ${UNITS[0]}`;
  }
  const digits = value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

/** `1_234_567` → `1.2 MB/s`. */
export function speed(bytesPerSecond) {
  if (bytesPerSecond === null || bytesPerSecond === undefined || Number(bytesPerSecond) <= 0) {
    return "0 B/s";
  }
  return `${bytes(bytesPerSecond)}/s`;
}

/** A count with a unit that agrees with it: `1 stream`, `14 streams`. */
export function count(n, singular, plural = `${singular}s`) {
  const value = Number(n) || 0;
  return `${value} ${value === 1 ? singular : plural}`;
}

/** Elapsed time, coarse on purpose: `4s`, `3m`, `2h`. */
export function duration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) {
    return `${s}s`;
  }
  if (s < 3600) {
    return `${Math.floor(s / 60)}m`;
  }
  if (s < 86400) {
    return `${Math.floor(s / 3600)}h`;
  }
  return `${Math.floor(s / 86400)}d`;
}

/** `2026-12-30T10:00:00Z` → `just now`, `4m ago`, `2d ago`. */
export function relativeTime(timestamp, now = Date.now()) {
  const then = typeof timestamp === "number" ? timestamp : Date.parse(timestamp);
  if (!Number.isFinite(then)) {
    return "—";
  }
  const delta = Math.max(0, now - then) / 1000;
  if (delta < 10) {
    return "just now";
  }
  if (delta < 60) {
    return `${Math.round(delta)}s ago`;
  }
  return `${duration(delta)} ago`;
}

/** A host without `www.`, which is what a row's secondary line shows. */
export function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** A percentage, clamped and integer: a progress bar's label, never `101%`. */
export function percent(part, whole) {
  if (!whole || whole <= 0) {
    return "0%";
  }
  return `${Math.min(100, Math.max(0, Math.round((part / whole) * 100)))}%`;
}
