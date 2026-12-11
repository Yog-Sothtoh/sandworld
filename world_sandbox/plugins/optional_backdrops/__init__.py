"""Zone B opt-in optional backdrop providers package."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

_ROOT = Path(__file__).resolve().parent


def discover_optional_backdrops() -> list[dict[str, Any]]:
    """Discover all declarative optional backdrop provider manifests in Zone B."""
    providers: list[dict[str, Any]] = []
    for manifest in sorted(_ROOT.glob("*/manifest.json")):
        try:
            data = json.loads(manifest.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("provider_id"):
                providers.append(data)
        except Exception:
            continue
    return providers


__all__ = ["discover_optional_backdrops"]
