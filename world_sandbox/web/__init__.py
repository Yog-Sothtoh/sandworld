"""WorldSandbox V3 static web workbench package (Zone A)."""

from pathlib import Path

STATIC_DIR = Path(__file__).resolve().parent / "static"
VENDOR_DIR = STATIC_DIR / "vendor"
RENDER_PLUGINS_DIR = STATIC_DIR / "render_plugins"

__all__ = ["STATIC_DIR", "VENDOR_DIR", "RENDER_PLUGINS_DIR"]
