"""Frontend & Engine/Cartridge Architecture Gate.

Automated regression guards aligned with AGENTS.md & V3 Four-Layer Architecture:
1. D3D11/ANGLE WebGL2 fragment shader sampler2D budget (<= 16 per shader).
   WebGL2 guarantees MAX_TEXTURE_IMAGE_UNITS >= 16 in the fragment stage, so 16 is
   the largest count that links on every conformant device (ANGLE/D3D11 included).
   The runtime side of this contract lives in scene_engine.js, which compares the
   actual gl.MAX_TEXTURE_IMAGE_UNITS against the surface shader's declared count.
2. Recursive ES Module syntax (`node --check`) & relative import target resolution.
3. Engine-vs-Cartridge boundary: zero world binary assets or >2 MB files inside `world_sandbox/`.
4. Generic Cartridge Manifest contract (`cartridge_manifest.py`).
"""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

from world_sandbox.runtime.cartridge_manifest import (
    MANIFEST_FILENAME,
    build_cartridge_manifest,
    discover_cartridges,
    load_cartridge_manifest,
    write_cartridge_manifest,
)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
WORLD_SANDBOX_DIR = PROJECT_ROOT / "world_sandbox"
STATIC_DIR = WORLD_SANDBOX_DIR / "web" / "static"

MAX_FRAGMENT_SAMPLERS = 16
MAX_ENGINE_FILE_BYTES = 2 * 1024 * 1024  # 2 MiB hard ceiling for non-vendor engine code
FORBIDDEN_ENGINE_ASSET_EXTS = frozenset(
    {".glb", ".gltf", ".png", ".webp", ".jpg", ".jpeg", ".dds", ".ktx2", ".db"}
)

_SHADER_EXPORT_RE = re.compile(
    r"(?:export\s+)?const\s+([A-Z0-9_]*FRAGMENT[A-Z0-9_]*SHADER[A-Z0-9_]*)\s*=\s*(?:/\*[\s\S]*?\*/\s*)?`([\s\S]*?)`;",
    re.MULTILINE,
)
_SAMPLER2D_RE = re.compile(r"^\s*uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?sampler2D\s+\w+\s*;", re.MULTILINE)
_RELATIVE_IMPORT_RE = re.compile(
    r"""(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.\.?/[^'"]+)['"]"""
)


def _iter_frontend_js_files() -> list[Path]:
    files: list[Path] = []
    for path in sorted(STATIC_DIR.rglob("*.js")):
        rel_parts = path.relative_to(STATIC_DIR).parts
        if "vendor" in rel_parts:
            continue
        files.append(path)
    return files


def test_glsl_fragment_sampler_budget() -> None:
    """Every exported fragment shader MUST stay within <= 16 uniform sampler2D bindings."""
    shader_files = [
        p for p in _iter_frontend_js_files() if "shader" in p.name.lower() or "FRAGMENT" in p.read_text(encoding="utf-8")
    ]
    checked = 0
    violations: list[str] = []

    for js_path in shader_files:
        text = js_path.read_text(encoding="utf-8")
        for match in _SHADER_EXPORT_RE.finditer(text):
            shader_name = match.group(1)
            body = match.group(2)
            # Strip single-line comments before counting active uniform sampler2D declarations
            uncommented = re.sub(r"//.*", "", body)
            samplers = _SAMPLER2D_RE.findall(uncommented)
            checked += 1
            if len(samplers) > MAX_FRAGMENT_SAMPLERS:
                violations.append(
                    f"{js_path.relative_to(PROJECT_ROOT)}::{shader_name} has {len(samplers)} "
                    f"uniform sampler2D declarations (limit: {MAX_FRAGMENT_SAMPLERS})"
                )

    assert checked >= 1, "Expected at least one exported fragment shader to verify"
    assert not violations, "GLSL fragment sampler2D budget exceeded:\n" + "\n".join(violations)


def test_frontend_recursive_js_syntax_and_imports() -> None:
    """Recursively verify ES Module syntax and ensure all relative imports resolve on disk."""
    node_bin = shutil.which("node")
    if node_bin is None:
        pytest.skip("node executable not found on PATH")

    js_files = _iter_frontend_js_files()
    assert len(js_files) >= 10, f"Expected >= 10 frontend JS files, found {len(js_files)}"

    syntax_failures: list[str] = []
    broken_imports: list[str] = []

    for js_path in js_files:
        source = js_path.read_text(encoding="utf-8")
        proc = subprocess.run(
            [node_bin, "--input-type=module", "--check"],
            input=source,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            syntax_failures.append(
                f"{js_path.relative_to(PROJECT_ROOT)}: exit={proc.returncode}\n{proc.stderr.strip()}"
            )

        for imp_match in _RELATIVE_IMPORT_RE.finditer(source):
            specifier = imp_match.group(1).split("?", 1)[0].split("#", 1)[0]
            resolved = (js_path.parent / specifier).resolve()
            if not resolved.is_file():
                broken_imports.append(
                    f"{js_path.relative_to(PROJECT_ROOT)} -> '{specifier}' (missing: {resolved})"
                )

    assert not syntax_failures, "Frontend JS syntax errors:\n" + "\n".join(syntax_failures)
    assert not broken_imports, "Broken relative ES module imports:\n" + "\n".join(broken_imports)


def test_engine_dir_has_no_world_binary_assets() -> None:
    """Enforce Engine-vs-Cartridge boundary: no world binary assets or >2 MiB files in world_sandbox/."""
    violations: list[str] = []
    for path in sorted(WORLD_SANDBOX_DIR.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(WORLD_SANDBOX_DIR)
        if "vendor" in rel.parts or "__pycache__" in rel.parts:
            continue
        if path.suffix.lower() in FORBIDDEN_ENGINE_ASSET_EXTS:
            violations.append(f"Binary world asset inside engine dir: world_sandbox/{rel.as_posix()}")
        size = path.stat().st_size
        if size > MAX_ENGINE_FILE_BYTES:
            violations.append(
                f"Oversized engine file ({size / (1024 * 1024):.2f} MiB > 2.00 MiB): world_sandbox/{rel.as_posix()}"
            )

    assert not violations, "Engine/Cartridge boundary violations:\n" + "\n".join(violations)


def test_cartridge_manifest_roundtrip_and_discovery(tmp_path: Path) -> None:
    """Generic cartridge manifest builder, writer, loader, and discovery work cleanly."""
    assets_root = tmp_path / ".world_sandbox_assets"
    cart_dir = assets_root / "alpha_world"
    (cart_dir / "textures").mkdir(parents=True)
    (cart_dir / "models").mkdir(parents=True)
    (cart_dir / "textures" / "albedo.webp").write_bytes(b"RIFF....WEBP")
    (cart_dir / "models" / "citadel.glb").write_bytes(b"glTF\x02\x00\x00\x00")

    manifest_path = write_cartridge_manifest(
        "alpha_world",
        cart_dir,
        include_sha256=True,
        title="Alpha World",
        render_plugins=["planetary_cdlod", "megacity_builder"],
    )
    assert manifest_path.name == MANIFEST_FILENAME
    assert manifest_path.is_file()

    discovered = discover_cartridges(assets_dir=assets_root)
    assert len(discovered) == 1
    assert discovered[0]["sandbox_id"] == "alpha_world"
    assert discovered[0]["has_manifest"] is True
    assert discovered[0]["summary"]["file_count"] == 2

    loaded = load_cartridge_manifest("alpha_world", assets_dir=assets_root)
    assert loaded is not None
    assert loaded["title"] == "Alpha World"
    assert loaded["summary"]["categories"]["textures"]["count"] == 1
    assert loaded["summary"]["categories"]["models"]["count"] == 1
    assert all("sha256" in f for f in loaded["files"])

    # Also verify pure in-memory build_cartridge_manifest without SHA256
    quick = build_cartridge_manifest("alpha_world", cart_dir, include_sha256=False)
    assert quick["summary"]["file_count"] == 2
    assert all("sha256" not in f for f in quick["files"])
