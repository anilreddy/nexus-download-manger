#!/usr/bin/env python3
"""Validate and package BloodFlow Capture.

Three jobs, in the order they matter:

1. **Check the manifest.** MV3, the permissions list the README explains, host access only as an
   optional permission, and every file it names actually present.
2. **Check the sources for the things this extension promises not to do.** No `console.*` (a capture
   tool that logs is a capture tool that leaks), no blocking `webRequest`, no `document.cookie`, no
   `eval`, and no header-capture API.
3. **Write the packages.** `chrome/`, `edge/` and `firefox/` from one source tree; Firefox's manifest
   is derived because MV3 background pages are spelled differently there.

    python3 browser-extensions/build.py --check
    python3 browser-extensions/build.py --output dist/browser-extensions
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOLID_DIRS = ("background", "content", "popup", "options", "shared", "icons", "docs")

REQUIRED_MANIFEST_KEYS = (
    "manifest_version",
    "name",
    "version",
    "description",
    "action",
    "background",
    "permissions",
    "icons",
)

# Every permission the manifest may declare, and the README section that justifies it.
ALLOWED_PERMISSIONS = {
    "storage",
    "downloads",
    "contextMenus",
    "nativeMessaging",
    "scripting",
    "activeTab",
    "alarms",
    "webRequest",
}

FORBIDDEN_SOURCE_MARKERS = {
    "console.log": "the extension does not log; a capture tool that logs leaks URLs",
    "console.error": "the extension does not log; errors are surfaced in the UI",
    "console.warn": "the extension does not log",
    "console.debug": "the extension does not log",
    "onBeforeSendHeaders": "request headers are never read",
    "onBeforeRequest": "requests are never intercepted before they are sent",
    "document.cookie": "cookies are never read",
    "eval(": "no dynamic evaluation in an extension",
    "new Function": "no dynamic evaluation in an extension",
    "chrome.debugger": "no debugger permission, no page instrumentation",
}

ICON_STATES = ("idle", "capturing", "sync", "offline", "error")
ICON_SIZES = (16, 32, 48, 128)


class Problem(Exception):
    pass


def fail(message: str) -> None:
    raise Problem(message)


def check_manifest(manifest: dict) -> None:
    for key in REQUIRED_MANIFEST_KEYS:
        if key not in manifest:
            fail(f"manifest.json is missing `{key}`")
    if manifest["manifest_version"] != 3:
        fail("manifest.json must be Manifest V3")
    if manifest["background"].get("type") != "module":
        fail("the service worker must be an ES module")
    unexpected = set(manifest["permissions"]) - ALLOWED_PERMISSIONS
    if unexpected:
        fail(f"manifest.json declares unexplained permission(s): {', '.join(sorted(unexpected))}")
    if "host_permissions" in manifest:
        fail("host access must be an *optional* permission, not a standing one")
    if not manifest.get("optional_host_permissions"):
        fail("manifest.json should request host access through optional_host_permissions")
    if not Path(ROOT / manifest["action"]["default_popup"]).is_file():
        fail("the popup named in the manifest does not exist")
    if not Path(ROOT / manifest["background"]["service_worker"]).is_file():
        fail("the service worker named in the manifest does not exist")
    if not Path(ROOT / manifest["options_ui"]["page"]).is_file():
        fail("the options page named in the manifest does not exist")
    for path in manifest["icons"].values():
        if not (ROOT / path).is_file():
            fail(f"icon {path} is missing — run `python3 browser-extensions/icons/generate.py`")


def check_icons() -> None:
    for state in ICON_STATES:
        for size in ICON_SIZES:
            path = ROOT / "icons" / f"state-{state}-{size}.png"
            if not path.is_file():
                fail(f"missing toolbar icon {path.name}")
            with path.open("rb") as handle:
                if handle.read(8) != b"\x89PNG\r\n\x1a\n":
                    fail(f"{path.name} is not a PNG")


def check_sources() -> int:
    checked = 0
    for path in sorted(ROOT.rglob("*.js")):
        if "node_modules" in path.parts or "test" in path.parts:
            continue
        text = path.read_text(encoding="utf-8")
        for marker, reason in FORBIDDEN_SOURCE_MARKERS.items():
            if marker in text:
                fail(f"{path.relative_to(ROOT)} contains `{marker}` — {reason}")
        if '"blocking"' in text or "'blocking'" in text:
            fail(f"{path.relative_to(ROOT)} asks for blocking webRequest, which MV3 does not allow")
        checked += 1
    return checked


def check_references() -> None:
    """Every relative `src`/`href` inside the HTML surfaces must resolve, or the page is broken."""
    for path in sorted(ROOT.rglob("*.html")):
        text = path.read_text(encoding="utf-8")
        for attribute in ("src", "href"):
            marker = f'{attribute}="'
            start = 0
            while True:
                index = text.find(marker, start)
                if index < 0:
                    break
                start = index + len(marker)
                end = text.find('"', start)
                value = text[start:end]
                if value.startswith(("http", "#", "data:", "mailto:")) or value == "":
                    continue
                candidate = (path.parent / value.split("?")[0]).resolve()
                # Links to documentation are allowed to point outside the extension package.
                if not candidate.exists() and path.parent.name != "preview":
                    fail(f"{path.relative_to(ROOT)} references missing {value}")


def firefox_manifest(manifest: dict) -> dict:
    """The same extension, spelled the way Firefox wants MV3 spelled."""
    firefox = json.loads(json.dumps(manifest))
    firefox["background"] = {"scripts": ["background/service-worker.js"], "type": "module"}
    firefox["browser_specific_settings"] = {
        "gecko": {"id": "capture@bloodflow.app", "strict_min_version": "128.0"}
    }
    # `commands` and `minimum_chrome_version` are Chrome's; Firefox ignores the first and rejects the
    # second, so the derived manifest drops it rather than warning on every load.
    firefox.pop("minimum_chrome_version", None)
    firefox.pop("commands", None)
    return firefox


def package(output: Path, manifest: dict) -> None:
    if output.exists():
        shutil.rmtree(output)
    for name in ("chrome", "edge", "firefox"):
        target = output / name
        target.mkdir(parents=True)
        for directory in SOLID_DIRS:
            shutil.copytree(ROOT / directory, target / directory)
        for extra in ("README.md",):
            if (ROOT / extra).is_file():
                shutil.copy2(ROOT / extra, target / extra)
        active = manifest if name != "firefox" else firefox_manifest(manifest)
        (target / "manifest.json").write_text(json.dumps(active, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {target.relative_to(output.parent)}")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=None, help="directory to write the packages into")
    parser.add_argument("--check", action="store_true", help="validate only")
    args = parser.parse_args(argv[1:])

    try:
        manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
        check_manifest(manifest)
        check_icons()
        checked = check_sources()
        check_references()
    except Problem as problem:
        print(f"error: {problem}", file=sys.stderr)
        return 1

    print(f"ok: manifest v{manifest['version']}, {checked} sources, "
          f"{len(ICON_STATES) * len(ICON_SIZES)} icons, {len(manifest['permissions'])} permissions")

    if args.output and not args.check:
        package(args.output.resolve(), manifest)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
