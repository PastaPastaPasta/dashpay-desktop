#!/usr/bin/env python3
"""Print workspace crates linked into the phone targets.

The phone checks compile dw-app and tauri-plugin-dw-device as libraries. Cargo
does not include dev-dependencies in that graph, so this walks only normal and
build dependencies from those two roots. Target-specific dependency tables are
included conservatively for both Android and iOS.
"""

from __future__ import annotations

import glob
import sys
import tomllib
from pathlib import Path


root = Path(__file__).resolve().parents[2]
manifests = glob.glob(str(root / "rust" / "crates" / "*" / "Cargo.toml"))
manifests += glob.glob(str(root / "rust" / "bin" / "*" / "Cargo.toml"))

packages: dict[str, dict] = {}
package_dirs: dict[str, str] = {}
for filename in manifests:
    path = Path(filename)
    with path.open("rb") as manifest:
        data = tomllib.load(manifest)
    name = data["package"]["name"]
    packages[name] = data
    package_dirs[name] = path.parent.name


def local_dependencies(data: dict) -> set[str]:
    dependencies: set[str] = set()
    tables = [data.get("dependencies", {}), data.get("build-dependencies", {})]
    for key, value in data.items():
        if key.startswith("target.") and isinstance(value, dict):
            tables.extend((value.get("dependencies", {}), value.get("build-dependencies", {})))
    for table in tables:
        for name, value in table.items():
            package_name = value.get("package", name) if isinstance(value, dict) else name
            if package_name in packages:
                dependencies.add(package_name)
    return dependencies


roots = {"dw-app", "tauri-plugin-dw-device"}
missing = roots - packages.keys()
if missing:
    print(f"phone-crates: missing roots: {', '.join(sorted(missing))}", file=sys.stderr)
    sys.exit(1)

seen = set(roots)
pending = list(roots)
while pending:
    name = pending.pop()
    for dependency in local_dependencies(packages[name]):
        if dependency not in seen:
            seen.add(dependency)
            pending.append(dependency)

for name in sorted(seen):
    print(package_dirs[name])
