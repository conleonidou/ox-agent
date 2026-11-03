#!/usr/bin/env python3
"""Fetches the OX model's weights on the developer's Mac (docs/ox-model-design.md, section 6.2).

Downloads exactly the files pinned in mobile/modules/ox-model/model.lock.json into the git-ignored
mobile/modules/ox-model/ios/OXModel/ and stops if any size or SHA-256 differs. The app never
downloads a model; without this folder it builds as before and the OX model reports modelMissing.
"""
import hashlib
import json
import shutil
import sys
import urllib.request
from pathlib import Path

root = Path(__file__).resolve().parents[1]
module = root / "mobile" / "modules" / "ox-model"
target = module / "ios" / "OXModel"
lock = json.loads((module / "model.lock.json").read_text())


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def verified(path: Path, entry: dict) -> bool:
    return path.is_file() and path.stat().st_size == entry["size"] and digest(path) == entry["sha256"]


target.mkdir(parents=True, exist_ok=True)
for entry in lock["files"]:
    path = target / entry["path"]
    if verified(path, entry):
        print(f"ok      {entry['path']}")
        continue
    url = f"https://huggingface.co/{entry['repo']}/resolve/{entry['revision']}/{entry['path']}"
    partial = path.with_suffix(path.suffix + ".partial")
    print(f"fetch   {entry['path']} ({entry['size']:,} bytes)")
    with urllib.request.urlopen(url) as response, partial.open("wb") as out:
        shutil.copyfileobj(response, out, 1 << 20)
    if not verified(partial, entry):
        partial.unlink()
        sys.exit(f"Hash or size mismatch for {entry['path']}; nothing was kept")
    partial.replace(path)

pinned = {e["path"] for e in lock["files"]}
for extra in target.iterdir():
    if extra.name not in pinned:
        sys.exit(f"Unpinned file in {target}: {extra.name}")
print(f"OX model ready in {target.relative_to(root)}")
