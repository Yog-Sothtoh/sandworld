"""Zone B Optional Backdrop Plugin: Cesium Earth Globe provider metadata.

Strictly isolated in Zone B and mounted explicitly by opt-in sandboxes via the
generic Backdrop SPI (`renderer_url`). Does NOT modify `backdrop.js`.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

_MANIFEST_PATH = Path(__file__).resolve().parent / "manifest.json"

PROVIDER_ID = "cesium_earth"
RENDERER_URL = "/optional_backdrops/cesium_earth/backdrop.js"
MODE = "procedural_plugin"
DEFAULT_PARAMS: dict[str, Any] = {
    "radius": 6.0,
    "offline_fallback": True,
    "xray_supported": True,
}


def get_backdrop_provider() -> dict[str, Any]:
    """Return the canonical BackdropSpec dict for the Zone B cesium_earth provider."""
    if _MANIFEST_PATH.is_file():
        data = json.loads(_MANIFEST_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("provider_id", PROVIDER_ID)
            data.setdefault("renderer_url", RENDERER_URL)
            data.setdefault("mode", MODE)
            params = copy.deepcopy(DEFAULT_PARAMS)
            params.update(dict(data.get("params") or {}))
            data["params"] = params
            return data
    return {
        "provider_id": PROVIDER_ID,
        "renderer_url": RENDERER_URL,
        "mode": MODE,
        "label": "Cesium Earth Globe",
        "description": (
            "Zone B opt-in planetary globe backdrop with offline fallback and X-Ray support."
        ),
        "params": copy.deepcopy(DEFAULT_PARAMS),
        "supports_xray": True,
        "offline_capable": True,
    }


__all__ = ["DEFAULT_PARAMS", "MODE", "PROVIDER_ID", "RENDERER_URL", "get_backdrop_provider"]
