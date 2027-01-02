#!/usr/bin/env python3
"""Check the BloodFlow workspace's package architecture, without a compiler.

`blood check` proves that the code compiles and that a package only uses what its `package.blood`
declares. It cannot prove the things that make the declaration itself right: that the graph has no
cycle, that a leaf stays a leaf, that a contract does not start importing the filesystem, that every
member of the workspace is a package on disk, or that a dependency nobody uses is not still listed.
Those are the rules this script enforces, so a boundary is a failing check rather than a review
comment that nobody re-reads.

Usage:

    python3 blood/docs/tools/check_architecture.py            # check, print a summary
    python3 blood/docs/tools/check_architecture.py --graph    # print the graph as DOT
    python3 blood/docs/tools/check_architecture.py --verbose  # print every package and its deps

Exit code is 0 when every rule holds, 1 otherwise. No compiler, no network, no third-party module.
"""

from __future__ import annotations

import argparse
import pathlib
import re
import sys

# ---------------------------------------------------------------- the rules, as data

# A leaf declares no dependency at all. Adding one is an architecture change, not a detail.
LEAVES = ("bloodflow.core", "bloodflow.ui", "bloodflow.platform")

# One rank per package. A dependency may only point at a rank that is lower or equal, so a cycle is
# impossible by construction and the "who may see whom" table is readable at a glance.
RANKS = {
    # 0 — leaves: no dependencies, no capability.
    "bloodflow.core": 0,
    "bloodflow.ui": 0,
    "bloodflow.platform": 0,
    # 1 — contracts: pure values and service interfaces over the leaves.
    "bloodflow.config": 1,
    "bloodflow.engine": 1,
    "bloodflow.http": 1,
    "bloodflow.transport": 1,
    "bloodflow.storage": 1,
    "bloodflow.render": 1,
    "bloodflow.window": 1,
    # 2 — simulation and pure composition: the same contracts, driven deterministically.
    "bloodflow.pipeline": 2,
    "bloodflow.raster": 2,
    # 3 — platform integration: the only packages that may touch the host's network or files.
    "bloodflow.net": 3,
    "bloodflow.wire": 3,
    "bloodflow.disk": 3,
    "bloodflow.download": 3,
    # 4 — application services: events, lifecycle, the queue in front of the engine.
    "bloodflow.runtime": 4,
    "bloodflow.session": 4,
    "bloodflow.desktop": 4,
    # 5 — programs and proofs.
    "bloodflow.app": 5,
    "bloodflow.conformance": 5,
    "bloodflow.windowhost": 5,
    "bloodflow.plates": 5,
    "bloodflow.shell": 5,
    "bloodflow.bridge": 5,
    "bloodflow.audit": 5,
}

# Packages whose declared capabilities must stay empty: a pure package that asks the host for
# something has stopped being pure, whatever its import list says.
PURE = (
    "bloodflow.core",
    "bloodflow.config",
    "bloodflow.ui",
    "bloodflow.engine",
    "bloodflow.http",
    "bloodflow.transport",
    "bloodflow.storage",
    "bloodflow.pipeline",
    "bloodflow.render",
    "bloodflow.raster",
    "bloodflow.window",
)

# Program roots, and the only packages allowed to declare an `entry`.
ROOTS = (
    "bloodflow.app",
    "bloodflow.conformance",
    "bloodflow.windowhost",
    "bloodflow.plates",
    "bloodflow.shell",
    "bloodflow.bridge",
)

# The one package allowed to declare an `ffi` block, and the only one that may reach the operating
# system's window API. A second FFI package would mean a second idea of what a native call is; the rule
# exists so the boundary is a line in this file rather than a convention.
HOST_FFI = ("bloodflow.platform",)

# Dependencies that are used by a package's tests only. Each one is a deliberate exception, with the
# reason this table has to carry: a shared type that lives in a higher package, used to build a fixture.
TEST_ONLY_DEPS = {
    # `disk` builds `bloodflow.http.Destination` in its tests to prove the path rule against the same
    # value the storage contract uses. The production code takes the destination as a parameter and
    # never names the HTTP package. Moving `Destination` down to `bloodflow.core` would remove the edge;
    # that is a change to the request contract, not a tidy-up, so it is recorded rather than hidden.
    "bloodflow.disk": {"bloodflow.http"},
}

# A package in `blood/` that is not a workspace member would never be compiled; a member that is not a
# package on disk would never load. Both are silent failures without this list.
def package_files(workspace_dir: pathlib.Path) -> dict[str, dict]:
    packages: dict[str, dict] = {}
    for manifest in sorted(workspace_dir.glob("*/*/package.blood")):
        text = manifest.read_text(encoding="utf-8")
        name = re.search(r'^\s*name:\s*"([^"]+)"', text, re.M)
        if not name:
            continue
        deps = re.findall(r'Dep\s*\{\s*name:\s*"([^"]+)"', text)
        caps = re.search(r"^\s*caps:\s*\[([^\]]*)\]", text, re.M)
        entry = re.search(r'^\s*entry:\s*"([^"]+)"', text, re.M)
        ffi = re.search(r"^\s*ffi:\s*(?!\.None)", text, re.M)
        # A package may carry an *empty* `ffi: Ffi {}` to mark that something below it reaches C, which
        # is what `allow_ffi` on its dep is for; listed symbols are what makes it a host adapter.
        ffi_symbols = []
        if ffi:
            block = text[ffi.start():]
            listed = re.search(r"symbols:\s*\[(.*?)\]", block, re.S)
            if listed:
                ffi_symbols = re.findall(r'"([^"]+)"', listed.group(1))
        caps_declared = re.search(r"^\s*caps:\s*\[", text, re.M) is not None
        packages[name.group(1)] = {
            "dir": manifest.parent,
            "manifest": manifest,
            "deps": deps,
            "caps": [c.strip() for c in (caps.group(1) if caps else "").split(",") if c.strip()],
            "entry": entry.group(1) if entry else None,
            "ffi": ffi is not None,
            "ffi_symbols": ffi_symbols,
            "caps_declared": caps_declared,
        }
    return packages


def workspace_members(workspace_file: pathlib.Path) -> tuple[list[str], str]:
    text = workspace_file.read_text(encoding="utf-8")
    members = re.findall(r'^\s*"([^"]+)"', text, re.M)
    toolchain = re.search(r'toolchain:\s*"([^"]+)"', text)
    return members, toolchain.group(1) if toolchain else ""


def references(package_dir: pathlib.Path) -> tuple[set[str], set[str]]:
    """Packages named by production code and by test code, separately."""
    prod: set[str] = set()
    test: set[str] = set()
    for source in sorted(package_dir.glob("src/*.blood")):
        target = test if source.name.endswith("_tests.blood") else prod
        for line in source.read_text(encoding="utf-8").splitlines():
            if line.lstrip().startswith("///"):
                continue  # a document may name any package; only code is a dependency
            target |= set(re.findall(r"\bbloodflow\.[a-z]+\b", line))
    return prod, test


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default="blood", help="the directory holding workspace.blood")
    parser.add_argument("--graph", action="store_true", help="print the graph as DOT and exit")
    parser.add_argument("--table", action="store_true", help="print the Markdown table for the architecture document and exit")
    parser.add_argument("--verbose", action="store_true", help="print every package and its deps")
    args = parser.parse_args()

    root = pathlib.Path(args.root).resolve()
    workspace_file = root / "workspace.blood"
    if not workspace_file.is_file():
        print(f"error: no workspace at {workspace_file}", file=sys.stderr)
        return 1

    packages = package_files(root)
    members, toolchain = workspace_members(workspace_file)
    failures: list[str] = []

    # 1. Every member is a package on disk, and every package on disk is a member.
    for member in members:
        expected = "bloodflow." + pathlib.PurePosixPath(member).name
        if expected not in packages:
            failures.append(f"member {member!r} declares {expected!r}, which no package.blood defines")
    declared_member_dirs = {"bloodflow." + pathlib.PurePosixPath(m).name for m in members}
    for name in packages:
        if name not in declared_member_dirs:
            failures.append(f"package {name!r} exists on disk but is not a workspace member")

    # 2. The name matches the directory, so a reader can find a package from its name.
    for name, meta in packages.items():
        if meta["dir"].name != name.split(".", 1)[1]:
            failures.append(f"{name}: directory {meta['dir'].name!r} does not match the package name")

    # 3. The toolchain is pinned, exactly.
    if not re.fullmatch(r"\d+\.\d+\.\d+", toolchain or ""):
        failures.append(f"workspace.blood does not pin a release toolchain (found {toolchain!r})")

    # 4. No dependency on an unknown package, no dependency on itself, no duplicate declaration.
    for name, meta in packages.items():
        if meta["deps"].count(name):
            failures.append(f"{name}: depends on itself")
        if len(set(meta["deps"])) != len(meta["deps"]):
            failures.append(f"{name}: declares the same dependency twice")
        for dep in meta["deps"]:
            if dep not in packages:
                failures.append(f"{name}: depends on {dep!r}, which is not a member")

    # 5. Declared dependencies are exactly the ones the code uses. An unused dependency is coupling
    #    nobody chose; an undeclared one is a dependency the compiler would reject anyway, but saying
    #    so here makes the graph the tool prints the graph that is real.
    usage: dict[str, set[str]] = {}
    for name, meta in packages.items():
        prod, test = references(meta["dir"])
        prod.discard(name)
        test.discard(name)
        usage[name] = prod
        allowed_extra = TEST_ONLY_DEPS.get(name, set())
        for dep in meta["deps"]:
            if dep == name:
                continue
            if dep not in prod and dep not in test:
                failures.append(f"{name}: declares {dep!r}, which nothing in the package uses")
            elif dep not in prod and dep not in allowed_extra:
                failures.append(
                    f"{name}: {dep!r} is used by tests only and is not in TEST_ONLY_DEPS "
                    f"(add it there with the reason, or remove it)"
                )
        for dep in sorted(prod):
            if dep in packages and dep not in meta["deps"] and dep != name:
                failures.append(f"{name}: uses {dep!r} without declaring it")

    # 6. Leaves are leaves, and a dependency only points downwards.
    for name, meta in packages.items():
        if name in LEAVES and meta["deps"]:
            failures.append(f"{name}: is a leaf and must declare no dependency, found {meta['deps']}")
        for dep in meta["deps"]:
            if dep in RANKS and RANKS.get(name, 0) < RANKS[dep]:
                failures.append(
                    f"{name} (rank {RANKS[name]}) depends on {dep} (rank {RANKS[dep]}): "
                    f"a dependency may only point at an equal or lower rank"
                )

    # 7. No cycles, said explicitly even though the ranks make one impossible: the check is what
    #    fails if somebody changes RANKS without thinking about it.
    state: dict[str, int] = {}

    def visit(node: str, path: list[str]) -> None:
        if state.get(node) == 2:
            return
        if state.get(node) == 1:
            cycle = " -> ".join(path[path.index(node):] + [node])
            failures.append(f"dependency cycle: {cycle}")
            return
        state[node] = 1
        for dep in packages.get(node, {}).get("deps", []):
            if dep in packages:
                visit(dep, path + [node])
        state[node] = 2

    for name in sorted(packages):
        visit(name, [])

    # 8. Pure packages declare no capability, and only a program root declares an entry.
    for name, meta in packages.items():
        if name in PURE and meta["caps"]:
            failures.append(f"{name}: is pure and must declare no capability, found {meta['caps']}")
        if name in HOST_FFI and not meta["ffi_symbols"]:
            failures.append(f"{name}: is in HOST_FFI but declares no `ffi` block")
        if meta["ffi_symbols"] and name not in HOST_FFI:
            failures.append(
                f"{name}: lists C symbols, and only {', '.join(HOST_FFI)} may: a native call is the "
                "platform package's job, not a package's own"
            )
        if name in HOST_FFI and meta["caps_declared"]:
            failures.append(
                f"{name}: declares `caps`, and must not: `.Ffi` and `.Unsafe` are not manifest capability "
                "names, so narrowing the default set takes away the ability to name a C function"
            )
        if name not in HOST_FFI and not meta["caps_declared"]:
            failures.append(
                f"{name}: declares no `caps` — every package but {', '.join(HOST_FFI)} states the host "
                "access it wants; omitting the line means every capability locally"
            )
        if name in HOST_FFI and meta["entry"]:
            failures.append(f"{name}: is in HOST_FFI and declares an entry; the adapter is a library")
        if meta["entry"] and name not in ROOTS:
            failures.append(f"{name}: declares an entry but is not a program root")
        if name in ROOTS and not meta["entry"]:
            failures.append(f"{name}: is a program root and must declare an entry")
        if meta["entry"] and not meta["entry"].startswith(name + "."):
            failures.append(f"{name}: entry {meta['entry']!r} does not belong to the package")

    # 9. Tests are in-package, so a test can only reach what the package may reach.
    for name, meta in packages.items():
        for source in meta["dir"].glob("src/*_tests.blood"):
            first = next(
                (ln for ln in source.read_text(encoding="utf-8").splitlines()
                 if ln.startswith("namespace ")), "")
            declared = first.strip()
            # A test file may live in the package's own namespace or a sub-namespace of it, which is
            # how a package keeps its proofs apart. Anything else would be a test reaching into a
            # package boundary the workspace does not declare.
            if declared and declared != f"namespace {name};" and not declared.startswith(f"namespace {name}."):
                failures.append(f"{source}: declares {declared!r}, not a namespace under {name!r}")

    # ---- output
    if args.graph:
        print("digraph bloodflow {")
        print("  rankdir=BT; node [shape=box, fontname=monospace];")
        for name in sorted(packages):
            if not packages[name]["deps"]:
                print(f'  "{name}";')
            for dep in packages[name]["deps"]:
                print(f'  "{name}" -> "{dep}";')
        print("}")
        return 0

    if args.table:
        print("| Rank | Package | Depends on | Capabilities |")
        print("| --- | --- | --- | --- |")
        for name in sorted(packages, key=lambda n: (RANKS.get(n, 99), n)):
            meta = packages[name]
            deps = ", ".join(d.replace("bloodflow.", "") for d in meta["deps"]) or "—"
            caps = ", ".join(meta["caps"]) or "none"
            print(f"| {RANKS.get(name, '?')} | `{name}` | {deps} | {caps} |")
        return 0

    if args.verbose:
        for name in sorted(packages):
            meta = packages[name]
            caps = ",".join(meta["caps"]) or "-"
            print(f"{name:24} rank={RANKS.get(name, '?')} caps=[{caps}]")
            sources = list((meta["dir"] / "src").glob("*.blood"))
            print(f"    files={len(sources)} deps={', '.join(meta['deps']) or '-'}")

    print(f"packages: {len(packages)}  members: {len(members)}  toolchain: {toolchain}")
    print(f"edges: {sum(len(m['deps']) for m in packages.values())}  "
          f"leaves: {sum(1 for m in packages.values() if not m['deps'])}  "
          f"roots: {sum(1 for m in packages.values() if m['entry'])}")

    if failures:
        print(f"\n{len(failures)} architecture violation(s):", file=sys.stderr)
        for failure in failures:
            print(f"  - {failure}", file=sys.stderr)
        return 1

    print("architecture: ok — every rule in check_architecture.py holds")
    return 0


if __name__ == "__main__":
    sys.exit(main())
