"""Stored camera captures ("pre-captured images") per study site and approach.

The runtime saves an annotated still from each online camera every
`CAPTURE_EVERY_S` seconds (and on demand from the dashboard). Files live in

    data/captures/<site_id>/<approach>/<unix_ts>_<camera_id>.jpg

with a small JSON sidecar holding the traffic state at capture time. Only
the newest `CAPTURE_KEEP` images per approach are kept. Images copied into
an approach folder by hand (.jpg/.jpeg/.png) are listed too, dated by their
file time.
"""
from __future__ import annotations

import json
import re
import time
from pathlib import Path

from backend.app.core.config import ROOT

CAPTURE_ROOT = ROOT / "data" / "captures"
IMAGE_EXT = {".jpg", ".jpeg", ".png"}
# Safe names only: no path separators, no "..".
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-]{0,120}$")
SAFE_ID = re.compile(r"[^A-Za-z0-9_\-]")


class CaptureStore:
    def __init__(self, root: Path = CAPTURE_ROOT, keep: int = 24) -> None:
        self.root = root
        self.keep = keep

    def _dir(self, site_id: str, approach: str) -> Path:
        return self.root / SAFE_ID.sub("_", site_id) / SAFE_ID.sub("_", approach)

    def save(self, site_id: str, approach: str, camera_id: str, jpg: bytes, meta: dict) -> dict:
        d = self._dir(site_id, approach)
        d.mkdir(parents=True, exist_ok=True)
        ts = time.time()
        name = f"{int(ts * 1000)}_{SAFE_ID.sub('_', camera_id)}.jpg"
        (d / name).write_bytes(jpg)
        info = {"name": name, "ts": round(ts, 3), "camera_id": camera_id, **meta}
        (d / f"{name}.json").write_text(json.dumps(info), encoding="utf-8")
        self._prune(d)
        return info

    def _images(self, d: Path) -> list[Path]:
        if not d.is_dir():
            return []
        return [p for p in d.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXT]

    def _prune(self, d: Path) -> None:
        imgs = sorted(self._images(d), key=lambda p: p.stat().st_mtime, reverse=True)
        for p in imgs[self.keep:]:
            p.unlink(missing_ok=True)
            p.with_name(p.name + ".json").unlink(missing_ok=True)

    def list(self, site_id: str, approach: str) -> list[dict]:
        out = []
        for p in self._images(self._dir(site_id, approach)):
            info = {"name": p.name, "ts": p.stat().st_mtime, "camera_id": None}
            side = p.with_name(p.name + ".json")
            if side.exists():
                try:
                    info.update(json.loads(side.read_text(encoding="utf-8")))
                except (OSError, ValueError):
                    pass
            out.append(info)
        return sorted(out, key=lambda i: i["ts"], reverse=True)

    def path(self, site_id: str, approach: str, name: str) -> Path | None:
        if not NAME_RE.match(name) or ".." in name or Path(name).suffix.lower() not in IMAGE_EXT:
            return None
        p = self._dir(site_id, approach) / name
        return p if p.is_file() else None
