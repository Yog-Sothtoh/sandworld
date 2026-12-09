"""Three-Zone CI Purity Gate, AST Stdlib Gate, UTF-8 Check, Anonymization Invariance, and JS Syntax Gate."""

from __future__ import annotations

import ast
import copy
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from examples import EXAMPLE_BUILDERS, load_all_examples
from world_sandbox.api.sdk import WorldSandboxSDK
from world_sandbox.packs.standard.projection import project_scene
from world_sandbox.plugins.builtin import conservation, spatial_continuity, state_machines

PROJECT_ROOT = Path(__file__).resolve().parent.parent
WORLD_SANDBOX_DIR = PROJECT_ROOT / "world_sandbox"
EXAMPLES_DIR = PROJECT_ROOT / "examples"
TESTS_DIR = PROJECT_ROOT / "tests"

SCAN_EXTENSIONS = frozenset({".py", ".lp", ".js", ".html", ".css", ".yaml", ".json"})

# Strictly forbidden third-party & heavyweight/I/O stdlib modules inside Layer 0 & Layer 1
FORBIDDEN_KERNEL_MODULES = frozenset(
    {
        "sqlite3",
        "rustworkx",
        "clingo",
        "yaml",
        "pyyaml",
        "http",
        "urllib",
        "socket",
        "subprocess",
        "asyncio",
        "multiprocessing",
        "requests",
        "fastapi",
        "flask",
        "numpy",
        "scipy",
        "networkx",
    }
)

# Forbidden single-word tokens in Zone A (matched on alphanumeric token boundaries so `_` splits tokens)
FORBIDDEN_ZONE_A_WORD_TOKENS = (
    "scp",
    "tamriel",
    "nirn",
    "mundus",
    "oblivion",
    "aetherius",
    "daedra",
    "aedra",
    "thalmor",
    "skyrim",
    "morrowind",
    "hume",
    "scranton",
    "tulpa",
    "umineko",
    "catbox",
    "plato",
    "chora",
    "demiurge",
    "spinoza",
    "leibniz",
    "monad",
    "anaxagoras",
    "nous",
    "aquinas",
    "ghazali",
    "sre",
    "zetianji",
    "gaia",
    "seers",
    "cesium",
    "earth",
    "tokyo",
    "beijing",
    "london",
    "paris",
    "sweden",
    "delhi",
    "mars",
    "jupiter",
    "flatland",
)

# Forbidden compound/marker substrings in Zone A (case-insensitive substring scan)
FORBIDDEN_ZONE_A_SUBSTRINGS = (
    "dragon_break",
    "twin_peaks",
    "black_lodge",
    "ground_256",
    "world_tree",
    "new_york",
    "solar_system",
    "single_town",
    "earth_cesium",
    "micro_to_cosmic",
    "underground_cavern",
    "non_euclidean",
    "multiverse_timetravel",
    "awakened_ontology",
    "exotic_cosmology",
    "_cosmic_markers",
    "_global_markers",
    "_non_spatial_markers",
)


def _iter_zone_a_files() -> list[Path]:
    """Collect every Zone A file defined in Section 0 of v3_api_contract.md."""
    files: set[Path] = set()

    single_files = [
        WORLD_SANDBOX_DIR / "__init__.py",
        WORLD_SANDBOX_DIR / "plugins" / "asp_runner.py",
        WORLD_SANDBOX_DIR / "plugins" / "backdrops.py",
        WORLD_SANDBOX_DIR / "web" / "static" / "index.html",
        WORLD_SANDBOX_DIR / "web" / "static" / "styles.css",
    ]
    for fp in single_files:
        if fp.is_file():
            files.add(fp)

    # Top-level JS app modules ONLY (vendor/ and render_plugins/ excluded)
    static_dir = WORLD_SANDBOX_DIR / "web" / "static"
    if static_dir.is_dir():
        for js_file in static_dir.glob("*.js"):
            if js_file.is_file():
                files.add(js_file)

    zone_a_dirs = [
        WORLD_SANDBOX_DIR / "kernel",
        WORLD_SANDBOX_DIR / "packs" / "standard",
        WORLD_SANDBOX_DIR / "runtime",
        WORLD_SANDBOX_DIR / "plugins" / "builtin",
        WORLD_SANDBOX_DIR / "writer",
        WORLD_SANDBOX_DIR / "agent_hooks",
        WORLD_SANDBOX_DIR / "api",
    ]
    for d in zone_a_dirs:
        if not d.is_dir():
            continue
        for fp in d.rglob("*"):
            if fp.is_file() and "__pycache__" not in fp.parts and fp.suffix.lower() in SCAN_EXTENSIONS:
                files.add(fp)

    return sorted(files)


def _extract_ast_imports(py_path: Path) -> list[tuple[int, str]]:
    """Parse Python AST and return list of (lineno, imported_module_name)."""
    source = py_path.read_text(encoding="utf-8")
    tree = ast.parse(source, filename=str(py_path))
    imports: list[tuple[int, str]] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append((node.lineno, alias.name))
        elif isinstance(node, ast.ImportFrom):
            if node.level and node.level > 0:
                # Relative import inside same package
                continue
            if node.module:
                imports.append((node.lineno, node.module))
    return imports


def test_layer0_kernel_ast_stdlib_only() -> None:
    """Layer 0 (world_sandbox/kernel/) MUST import ONLY Python stdlib + world_sandbox.kernel."""
    kernel_dir = WORLD_SANDBOX_DIR / "kernel"
    py_files = sorted(p for p in kernel_dir.rglob("*.py") if "__pycache__" not in p.parts)
    assert py_files, "Expected Python files under world_sandbox/kernel/"

    stdlib_names = set(sys.stdlib_module_names) | {"__future__"}
    violations: list[str] = []

    for py_file in py_files:
        for lineno, mod in _extract_ast_imports(py_file):
            top = mod.split(".", 1)[0]
            if mod == "world_sandbox.kernel" or mod.startswith("world_sandbox.kernel."):
                continue
            if top in FORBIDDEN_KERNEL_MODULES:
                violations.append(f"{py_file.relative_to(PROJECT_ROOT)}:{lineno} imports forbidden module '{mod}'")
            elif top not in stdlib_names:
                violations.append(f"{py_file.relative_to(PROJECT_ROOT)}:{lineno} imports non-stdlib module '{mod}'")

    assert not violations, "Layer 0 stdlib-only purity violations:\n" + "\n".join(violations)


def test_layer1_standard_pack_ast_stdlib_only() -> None:
    """Layer 1 (world_sandbox/packs/standard/) MUST import ONLY stdlib + kernel + packs.standard."""
    pack_dir = WORLD_SANDBOX_DIR / "packs" / "standard"
    py_files = sorted(p for p in pack_dir.rglob("*.py") if "__pycache__" not in p.parts)
    assert py_files, "Expected Python files under world_sandbox/packs/standard/"

    stdlib_names = set(sys.stdlib_module_names) | {"__future__"}
    violations: list[str] = []

    for py_file in py_files:
        for lineno, mod in _extract_ast_imports(py_file):
            top = mod.split(".", 1)[0]
            if (
                mod == "world_sandbox.kernel"
                or mod.startswith("world_sandbox.kernel.")
                or mod == "world_sandbox.packs.standard"
                or mod.startswith("world_sandbox.packs.standard.")
            ):
                continue
            if top in FORBIDDEN_KERNEL_MODULES:
                violations.append(f"{py_file.relative_to(PROJECT_ROOT)}:{lineno} imports forbidden module '{mod}'")
            elif top not in stdlib_names:
                violations.append(f"{py_file.relative_to(PROJECT_ROOT)}:{lineno} imports non-stdlib module '{mod}'")

    assert not violations, "Layer 1 stdlib-only purity violations:\n" + "\n".join(violations)


def test_zone_a_zero_hardcoding_full_extension_scan() -> None:
    """Zone A files (.py .lp .js .html .css .yaml .json) must contain ZERO forbidden tokens."""
    zone_a_files = _iter_zone_a_files()
    assert len(zone_a_files) >= 30, f"Expected >=30 Zone A files, found {len(zone_a_files)}"

    word_patterns = [
        (tok, re.compile(rf"(?<![a-z0-9]){re.escape(tok)}(?![a-z0-9])", re.IGNORECASE))
        for tok in FORBIDDEN_ZONE_A_WORD_TOKENS
    ]
    sub_patterns = [(tok, tok.lower()) for tok in FORBIDDEN_ZONE_A_SUBSTRINGS]

    hits: list[str] = []
    for fp in zone_a_files:
        text = fp.read_text(encoding="utf-8")
        rel = fp.relative_to(PROJECT_ROOT)
        for lineno, line in enumerate(text.splitlines(), start=1):
            lower_line = line.lower()
            for tok, pat in word_patterns:
                if pat.search(line):
                    hits.append(f"{rel}:{lineno}: forbidden word token '{tok}' -> {line.strip()[:120]}")
            for tok, low_tok in sub_patterns:
                if low_tok in lower_line:
                    hits.append(f"{rel}:{lineno}: forbidden substring '{tok}' -> {line.strip()[:120]}")

    assert not hits, "Zone A purity gate violations found:\n" + "\n".join(hits)


def test_zone_a_reverse_injected_example_identifiers_absent() -> None:
    """Sandbox IDs and distinctive entity IDs/names from examples/*.py must NEVER leak into Zone A."""
    generic_allowlist = frozenset(
        {
            "main",
            "default",
            "global",
            "system",
            "surface",
            "observer",
            "container",
            "entity",
            "portal",
            "chamber",
            "corridor",
            "archive",
            "faction",
            "domain",
            "branch",
            "revision",
            "physical",
            "conceptual",
            "origin",
            "bridge",
            "object",
            "region",
            "sector",
            "station",
            "colony",
            "vessel",
            "beacon",
            "witness",
            "artifact",
            "chronicle",
            "manifest",
            "timeline",
            "universe",
            "cosmos",
            "planet",
            "nucleus",
            "membrane",
        }
    )

    with WorldSandboxSDK(":memory:") as sdk:
        loaded = load_all_examples(sdk)
        assert len(loaded) == len(EXAMPLE_BUILDERS) == 9

        reverse_tokens: set[str] = set()
        for sb_id in loaded:
            reverse_tokens.add(sb_id.lower())
            snap = sdk.get_snapshot(sb_id)
            for ent in snap.get("entities", []):
                eid = str(ent.get("entity_id") or "").strip().lower()
                if len(eid) >= 7 and eid not in generic_allowlist and ("_" in eid or "-" in eid):
                    reverse_tokens.add(eid)
                name = str(ent.get("name") or "").strip().lower()
                if len(name) >= 8 and name not in generic_allowlist and " " in name:
                    reverse_tokens.add(name)

    assert len(reverse_tokens) >= 25, "Expected >=25 reverse-injected tokens from 9 examples"

    zone_a_files = _iter_zone_a_files()
    leaks: list[str] = []
    for fp in zone_a_files:
        text_lower = fp.read_text(encoding="utf-8").lower()
        rel = fp.relative_to(PROJECT_ROOT)
        for tok in sorted(reverse_tokens):
            if tok in text_lower:
                leaks.append(f"{rel}: leaked example token '{tok}'")

    assert not leaks, "Reverse-injected example tokens leaked into Zone A:\n" + "\n".join(leaks)


def test_utf8_no_bom_across_all_project_sources() -> None:
    """All .py .lp .js .html .css .yaml .json files in world_sandbox/, examples/, tests/ must be UTF-8 without BOM."""
    bad_files: list[str] = []
    checked = 0
    for root in (WORLD_SANDBOX_DIR, EXAMPLES_DIR, TESTS_DIR):
        if not root.is_dir():
            continue
        for fp in sorted(root.rglob("*")):
            if not fp.is_file():
                continue
            if "__pycache__" in fp.parts or "vendor" in fp.parts:
                continue
            if fp.suffix.lower() not in SCAN_EXTENSIONS:
                continue
            checked += 1
            raw = fp.read_bytes()
            if raw.startswith(b"\xef\xbb\xbf"):
                bad_files.append(f"{fp.relative_to(PROJECT_ROOT)}: contains UTF-8 BOM")
                continue
            try:
                raw.decode("utf-8")
            except UnicodeDecodeError as exc:
                bad_files.append(f"{fp.relative_to(PROJECT_ROOT)}: invalid UTF-8 ({exc})")

    assert checked >= 50, f"Expected >=50 source files checked, got {checked}"
    assert not bad_files, "UTF-8 (no BOM) violations:\n" + "\n".join(bad_files)


def _anonymize_snapshot(snapshot: dict[str, Any]) -> tuple[dict[str, Any], dict[str, str]]:
    """Deterministically rename every entity_id and name to opaque ent_1, ent_2, ... tokens."""
    entity_ids = sorted(
        {str(e.get("entity_id")) for e in snapshot.get("entities", []) if e.get("entity_id")}
    )
    id_map = {eid: f"ent_{idx + 1}" for idx, eid in enumerate(entity_ids)}
    name_map = {eid: f"Opaque_{idx + 1}" for idx, eid in enumerate(entity_ids)}

    def _replace_val(val: Any) -> Any:
        if isinstance(val, str):
            return id_map.get(val, val)
        if isinstance(val, list):
            return [_replace_val(x) for x in val]
        if isinstance(val, dict):
            out: dict[str, Any] = {}
            for k, v in val.items():
                nk = id_map.get(k, k) if isinstance(k, str) else k
                out[nk] = _replace_val(v)
            return out
        return val

    anon = copy.deepcopy(snapshot)
    for ent in anon.get("entities", []):
        old_id = str(ent.get("entity_id") or "")
        if old_id in id_map:
            ent["entity_id"] = id_map[old_id]
            ent["name"] = name_map[old_id]
        if ent.get("reifies_ref"):
            ent["reifies_ref"] = _replace_val(ent["reifies_ref"])
        if ent.get("substrate_binding"):
            ent["substrate_binding"] = _replace_val(ent["substrate_binding"])
        if ent.get("attrs"):
            ent["attrs"] = _replace_val(ent["attrs"])

    for col in (
        "capabilities",
        "spatial_anchors",
        "states",
        "visual_bindings",
        "edges",
        "hyperedges",
        "morphisms",
        "events",
        "read_events",
        "claims",
        "stances",
        "redactions",
        "scars",
        "proper_time_steps",
        "lineages",
        "law_bindings",
    ):
        anon[col] = _replace_val(anon.get(col, []))

    return anon, id_map


def test_anonymization_invariance_projection_and_rules() -> None:
    """Renaming all entity names/IDs to opaque tokens produces identical topology, projection, and diagnostics."""
    with WorldSandboxSDK(":memory:") as sdk:
        sb_id = EXAMPLE_BUILDERS["single_town_mystery"](sdk)
        # Also inject a deliberate spatial continuity & unique-item conservation violation
        sdk.commit(
            sb_id,
            [
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": "relic_alpha",
                        "name": "Silver Compass",
                        "entity_type": "item",
                        "tags": ["unique"],
                        "attrs": {"unique": True},
                    },
                },
                {
                    "command_type": "add_edge",
                    "payload": {
                        "edge_id": "own_a",
                        "contract_id": "ownership",
                        "projection": "ownership",
                        "source_id": "detective_lin",
                        "target_id": "relic_alpha",
                        "valid_from": 0.0,
                        "valid_to": 10.0,
                    },
                },
                {
                    "command_type": "add_edge",
                    "payload": {
                        "edge_id": "own_b",
                        "contract_id": "ownership",
                        "projection": "ownership",
                        "source_id": "mayor_chen",
                        "target_id": "relic_alpha",
                        "valid_from": 0.0,
                        "valid_to": 10.0,
                    },
                },
            ],
            force_exempt=True,
        )
        orig_snap = sdk.get_snapshot(sb_id)

    anon_snap, id_map = _anonymize_snapshot(orig_snap)

    orig_scene = project_scene(orig_snap, t=2.0, observer_id="omniscient")
    anon_scene = project_scene(anon_snap, t=2.0, observer_id="omniscient")

    # Identical node count, zone partition sizes, containment edge topology, relation count
    assert len(orig_scene["nodes"]) == len(anon_scene["nodes"])
    assert len(orig_scene["zones"]["physical_ids"]) == len(anon_scene["zones"]["physical_ids"])
    assert len(orig_scene["zones"]["conceptual_ids"]) == len(anon_scene["zones"]["conceptual_ids"])
    assert len(orig_scene["zones"]["unanchored_ids"]) == len(anon_scene["zones"]["unanchored_ids"])

    orig_containment_mapped = sorted(
        (id_map.get(e["parent"], e["parent"]), id_map.get(e["child"], e["child"]))
        for e in orig_scene["containment_edges"]
    )
    anon_containment = sorted((e["parent"], e["child"]) for e in anon_scene["containment_edges"])
    assert orig_containment_mapped == anon_containment

    assert len(orig_scene["active_relations"]) == len(anon_scene["active_relations"])
    assert len(orig_scene["distributed_footprints"]) == len(anon_scene["distributed_footprints"])

    # Identical rule diagnostic codes from builtin plugins
    for mod in (spatial_continuity, state_machines, conservation):
        d1, _, r1 = mod.evaluate(orig_snap, {"t": 2.0})
        d2, _, r2 = mod.evaluate(anon_snap, {"t": 2.0})
        assert sorted(d.code for d in d1) == sorted(d.code for d in d2), (
            f"Rule diagnostics changed under anonymization for {mod.PLUGIN_ID}"
        )
        assert r1.status == r2.status


def test_node_syntax_check_all_js_modules() -> None:
    """Run `node --check` on ALL frontend JS modules, render_plugins, and cesium_earth backdrop."""
    node_bin = shutil.which("node")
    if node_bin is None:
        pytest.skip("node executable not found on PATH")

    js_files: list[Path] = []
    static_dir = WORLD_SANDBOX_DIR / "web" / "static"
    js_files.extend(sorted(static_dir.glob("*.js")))
    js_files.extend(sorted((static_dir / "render_plugins").glob("*.js")))
    backdrop_js = (
        WORLD_SANDBOX_DIR / "plugins" / "optional_backdrops" / "cesium_earth" / "backdrop.js"
    )
    assert backdrop_js.is_file(), f"Missing backdrop.js at {backdrop_js}"
    js_files.append(backdrop_js)

    assert len(js_files) >= 10, f"Expected >=10 JS files to validate, got {len(js_files)}"

    failures: list[str] = []
    for js_path in js_files:
        source_code = js_path.read_text(encoding="utf-8")
        proc = subprocess.run(
            [node_bin, "--input-type=module", "--check"],
            input=source_code,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            failures.append(
                f"{js_path.relative_to(PROJECT_ROOT)}: exit={proc.returncode}\n{proc.stderr.strip()}"
            )

    assert not failures, "JavaScript syntax check failures:\n" + "\n".join(failures)
