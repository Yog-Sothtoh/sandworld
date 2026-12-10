"""Generic World Cartridge manifest discovery, generation, and validation.

Maintains strict Layer-separation between the zero-IP-hardcoded engine
(`world_sandbox/`) and pluggable per-world asset/data cartridges stored under
`.world_sandbox_assets/<sandbox_id>/` or `projects/<sandbox_id>/assets/`.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MANIFEST_FILENAME = "cartridge.json"
MANIFEST_SCHEMA_VERSION = "1.0"

_IMAGE_EXTS = frozenset({".png", ".webp", ".jpg", ".jpeg", ".ktx2", ".dds"})
_MODEL_EXTS = frozenset({".glb", ".gltf", ".obj", ".bin"})
_DATA_EXTS = frozenset({".json", ".geojson", ".csv", ".yaml", ".yml", ".txt", ".md"})


def _classify_extension(ext: str) -> str:
    low = ext.lower()
    if low in _IMAGE_EXTS:
        return "textures"
    if low in _MODEL_EXTS:
        return "models"
    if low in _DATA_EXTS:
        return "data"
    return "other"


def _sha256_file(path: Path, chunk_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(chunk_size)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def build_cartridge_manifest(
    sandbox_id: str,
    cartridge_root: Path,
    *,
    include_sha256: bool = False,
    title: str | None = None,
    render_plugins: list[str] | None = None,
) -> dict[str, Any]:
    """Scan a cartridge asset directory and construct a deterministic manifest."""
    root = Path(cartridge_root).resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"Cartridge directory not found: {root}")

    files: list[dict[str, Any]] = []
    by_category: dict[str, dict[str, int]] = {}
    by_group: dict[str, dict[str, int]] = {}
    total_bytes = 0

    for item in sorted(root.rglob("*")):
        if not item.is_file():
            continue
        rel = item.relative_to(root).as_posix()
        if rel == MANIFEST_FILENAME or rel.startswith(".") or "/." in rel:
            continue

        size = item.stat().st_size
        total_bytes += size
        category = _classify_extension(item.suffix)
        group = rel.split("/", 1)[0] if "/" in rel else "_root"

        cat_stat = by_category.setdefault(category, {"count": 0, "bytes": 0})
        cat_stat["count"] += 1
        cat_stat["bytes"] += size

        grp_stat = by_group.setdefault(group, {"count": 0, "bytes": 0})
        grp_stat["count"] += 1
        grp_stat["bytes"] += size

        entry: dict[str, Any] = {
            "path": rel,
            "size": size,
            "category": category,
            "group": group,
        }
        if include_sha256:
            entry["sha256"] = _sha256_file(item)
        files.append(entry)

    return {
        "schema_version": MANIFEST_SCHEMA_VERSION,
        "sandbox_id": sandbox_id,
        "title": title or sandbox_id,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "render_plugins": list(render_plugins or []),
        "summary": {
            "file_count": len(files),
            "total_bytes": total_bytes,
            "categories": dict(sorted(by_category.items())),
            "groups": dict(sorted(by_group.items())),
        },
        "files": files,
    }


def write_cartridge_manifest(
    sandbox_id: str,
    cartridge_root: Path,
    *,
    include_sha256: bool = False,
    title: str | None = None,
    render_plugins: list[str] | None = None,
) -> Path:
    """Build and atomically write `cartridge.json` inside `cartridge_root`."""
    manifest = build_cartridge_manifest(
        sandbox_id,
        cartridge_root,
        include_sha256=include_sha256,
        title=title,
        render_plugins=render_plugins,
    )
    target = Path(cartridge_root) / MANIFEST_FILENAME
    target.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return target


def resolve_cartridge_dir(
    sandbox_id: str,
    *,
    assets_dir: Path | None = None,
    projects_dir: Path | None = None,
) -> Path | None:
    """Resolve the asset root for a cartridge across projects/ and assets_dir."""
    if not sandbox_id or "/" in sandbox_id or "\\" in sandbox_id or ".." in sandbox_id:
        return None
    candidates: list[Path] = []
    if projects_dir is not None:
        candidates.append(Path(projects_dir) / sandbox_id / "assets")
    if assets_dir is not None:
        candidates.append(Path(assets_dir) / sandbox_id)
    for cand in candidates:
        if cand.is_dir():
            return cand
    return None


def load_cartridge_manifest(
    sandbox_id: str,
    *,
    assets_dir: Path | None = None,
    projects_dir: Path | None = None,
    auto_scan: bool = True,
) -> dict[str, Any] | None:
    """Load `cartridge.json` if present, or synthesize a summary scan on demand."""
    root = resolve_cartridge_dir(sandbox_id, assets_dir=assets_dir, projects_dir=projects_dir)
    if root is None:
        return None
    manifest_path = root / MANIFEST_FILENAME
    if manifest_path.is_file():
        try:
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except (OSError, json.JSONDecodeError):
            pass
    if not auto_scan:
        return None
    return build_cartridge_manifest(sandbox_id, root, include_sha256=False)


def discover_cartridges(
    *,
    assets_dir: Path | None = None,
    projects_dir: Path | None = None,
) -> list[dict[str, Any]]:
    """Discover all mounted world cartridges across projects/ and assets_dir."""
    seen: dict[str, Path] = {}
    if projects_dir is not None and Path(projects_dir).is_dir():
        for child in sorted(Path(projects_dir).iterdir()):
            assets_sub = child / "assets"
            if child.is_dir() and assets_sub.is_dir() and not child.name.startswith("."):
                seen[child.name] = assets_sub
    if assets_dir is not None and Path(assets_dir).is_dir():
        for child in sorted(Path(assets_dir).iterdir()):
            if child.is_dir() and not child.name.startswith(".") and child.name not in seen:
                seen[child.name] = child

    results: list[dict[str, Any]] = []
    for sandbox_id, root in sorted(seen.items()):
        manifest_path = root / MANIFEST_FILENAME
        has_manifest = manifest_path.is_file()
        summary: dict[str, Any] = {}
        title = sandbox_id
        render_plugins: list[str] = []
        if has_manifest:
            try:
                data = json.loads(manifest_path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    summary = data.get("summary") or {}
                    title = str(data.get("title") or sandbox_id)
                    render_plugins = list(data.get("render_plugins") or [])
            except (OSError, json.JSONDecodeError):
                has_manifest = False
        results.append(
            {
                "sandbox_id": sandbox_id,
                "title": title,
                "has_manifest": has_manifest,
                "render_plugins": render_plugins,
                "summary": summary,
            }
        )
    return results
