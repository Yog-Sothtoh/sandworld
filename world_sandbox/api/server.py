"""Stdlib ThreadingHTTPServer REST, SSE, Asset, and Static Server for WorldSandbox V3 (Zone A).

Zero external web framework dependencies; zero hardcoded example or provider names.
Supports OpenAPI 3.1 schema, all 9 orthogonal projections, write gateway aliases,
non-blocking SSE event streaming, multipart/JSON/binary local asset uploads with
path-traversal protection, and generic `--bootstrap module:callable` loading.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import importlib
import json
import math
import mimetypes
import os
import re
import tempfile
import uuid
from email.parser import BytesParser
from email.policy import default as email_default_policy
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, unquote, urlparse

from world_sandbox.api.sdk import WorldSandboxSDK
from world_sandbox.runtime.cartridge_manifest import (
    discover_cartridges,
    load_cartridge_manifest,
)
from world_sandbox.runtime.command_bus import CommandError
from world_sandbox.runtime.plugin_loader import PluginError, PluginSecurityError, TraitConflictError

_PACKAGE_ROOT = Path(__file__).resolve().parent.parent
_DEFAULT_STATIC_DIR = _PACKAGE_ROOT / "web" / "static"
_DEFAULT_BACKDROPS_DIR = _PACKAGE_ROOT / "plugins" / "optional_backdrops"
_DEFAULT_ASSETS_DIR = _PACKAGE_ROOT.parent / ".world_sandbox_assets"
_DEFAULT_PROJECTS_DIR = _PACKAGE_ROOT.parent / "projects"

_SAFE_SEGMENT_RE = re.compile(r"[^A-Za-z0-9._-]+")
_MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB
_BLOCKED_UPLOAD_EXTENSIONS = frozenset(
    {
        ".html",
        ".htm",
        ".svg",
        ".js",
        ".mjs",
        ".py",
        ".pyc",
        ".pyd",
        ".dll",
        ".exe",
        ".bat",
        ".ps1",
        ".sh",
    }
)


class PayloadTooLargeError(Exception):
    """Raised when an HTTP request body exceeds the configured size limit."""


class ForbiddenError(Exception):
    """Raised when an HTTP client attempts a privileged operation disallowed by server policy."""


def _reject_json_constant(token: str) -> Any:
    raise ValueError(f"Non-standard JSON constant '{token}' is not allowed")


def _check_plugin_mount_payload(payload: Any, *, allow_trusted: bool) -> None:
    if allow_trusted or not isinstance(payload, dict):
        return
    if bool(payload.get("trusted", False)) or payload.get("allowed_roots") is not None:
        raise ForbiddenError(
            "HTTP clients are forbidden from setting 'trusted' or 'allowed_roots' "
            "unless allow_trusted_http_plugins=True on the server"
        )
    for nested_key in ("manifest", "plugin"):
        nested = payload.get(nested_key)
        if isinstance(nested, dict):
            if bool(nested.get("trusted", False)) or nested.get("allowed_roots") is not None:
                raise ForbiddenError(
                    "HTTP clients are forbidden from setting 'trusted' or 'allowed_roots' "
                    "unless allow_trusted_http_plugins=True on the server"
                )


def _enforce_commands_http_plugin_policy(commands: Any, *, allow_trusted: bool) -> None:
    if allow_trusted:
        return
    if isinstance(commands, dict):
        items: list[Any] = [commands]
    elif isinstance(commands, list):
        items = commands
    else:
        return
    for raw in items:
        if not isinstance(raw, dict):
            continue
        ctype = str(raw.get("command_type") or raw.get("type") or raw.get("command") or "")
        payload = raw.get("payload") if isinstance(raw.get("payload"), dict) else raw
        if ctype == "batch":
            sub_cmds = payload.get("commands")
            if isinstance(sub_cmds, list):
                _enforce_commands_http_plugin_policy(sub_cmds, allow_trusted=allow_trusted)
        elif ctype == "mount_plugin":
            _check_plugin_mount_payload(raw, allow_trusted=allow_trusted)
            if payload is not raw:
                _check_plugin_mount_payload(payload, allow_trusted=allow_trusted)

_EXACT_MIME_TYPES: dict[str, str] = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".wasm": "application/wasm",
    ".glsl": "text/plain; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".yaml": "application/yaml; charset=utf-8",
    ".yml": "application/yaml; charset=utf-8",
}


def _guess_mime(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in _EXACT_MIME_TYPES:
        return _EXACT_MIME_TYPES[ext]
    guessed, _ = mimetypes.guess_type(str(path))
    return guessed or "application/octet-stream"


def _is_compressible_mime(mime: str) -> bool:
    base = mime.split(";", 1)[0].strip().lower()
    return base.startswith("text/") or base in (
        "application/javascript",
        "application/json",
        "application/yaml",
        "image/svg+xml",
        "model/gltf+json",
    )


def _etag_matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    norm_target = etag.strip()
    if norm_target.startswith("W/"):
        norm_target = norm_target[2:].strip()
    for part in if_none_match.split(","):
        token = part.strip()
        if token == "*":
            return True
        if token.startswith("W/"):
            token = token[2:].strip()
        if token == norm_target:
            return True
    return False


def _sanitize_segment(raw: str, fallback: str = "item") -> str:
    cleaned = _SAFE_SEGMENT_RE.sub("_", str(raw or "").strip()).strip("._")
    if not cleaned or cleaned in (".", ".."):
        return fallback
    return cleaned[:160]


def _sanitize_sandbox_segment(raw: str, fallback: str = "sandbox") -> str:
    text = str(raw or "").strip()
    base = _sanitize_segment(text, fallback=fallback)
    if any(ord(ch) > 127 for ch in text):
        digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:8]
        max_base = 160 - 1 - len(digest)
        return f"{base[:max_base]}_{digest}"
    return base


def _safe_resolve_under(base_dir: Path, rel_parts: list[str]) -> Path | None:
    """Resolve relative path segments strictly inside base_dir, rejecting any traversal."""
    base_resolved = base_dir.resolve()
    clean_parts: list[str] = []
    for part in rel_parts:
        seg = unquote(part)
        if not seg or seg in (".", "..") or "\\" in seg or "/" in seg or "\x00" in seg:
            return None
        clean_parts.append(seg)
    if not clean_parts:
        return None
    candidate = (base_resolved.joinpath(*clean_parts)).resolve()
    try:
        candidate.relative_to(base_resolved)
    except ValueError:
        return None
    return candidate


def _q_str(qs: dict[str, list[str]], key: str, default: str | None = None) -> str | None:
    vals = qs.get(key)
    if not vals:
        return default
    val = str(vals[0]).strip()
    return val if val != "" else default


def _q_float(qs: dict[str, list[str]], key: str, default: float | None = None) -> float | None:
    raw = _q_str(qs, key)
    if raw is None:
        return default
    try:
        val = float(raw)
    except ValueError as exc:
        raise ValueError(f"Query parameter '{key}' must be a valid float") from exc
    if not math.isfinite(val):
        raise ValueError(f"Query parameter '{key}' must be a finite float")
    return val


def _q_int(qs: dict[str, list[str]], key: str, default: int | None = None) -> int | None:
    raw = _q_str(qs, key)
    if raw is None:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ValueError(f"Query parameter '{key}' must be a valid integer") from exc


def _parse_multipart_file(content_type: str, raw_body: bytes) -> tuple[str, bytes]:
    """Parse multipart/form-data using Python stdlib email parser (Python 3.13 compatible)."""
    header_block = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8")
    msg = BytesParser(policy=email_default_policy).parsebytes(header_block + raw_body)
    if not msg.is_multipart():
        raise ValueError("Invalid multipart/form-data payload")
    for part in msg.iter_parts():
        disp = part.get_content_disposition()
        if disp != "form-data":
            continue
        filename = part.get_filename()
        field_name = part.get_param("name", header="content-disposition")
        if filename or field_name == "file":
            payload = part.get_payload(decode=True)
            if payload is None:
                payload = b""
            return filename or f"upload_{uuid.uuid4().hex[:8]}.bin", payload
    raise ValueError("No file part found in multipart/form-data upload")


def build_openapi_schema() -> dict[str, Any]:
    """Return a clean OpenAPI 3.1.0 description of all WorldSandbox V3 REST endpoints."""
    paths: dict[str, dict[str, Any]] = {
            "/api/health": {"get": {"summary": "Server health check"}},
            "/api/openapi.json": {"get": {"summary": "OpenAPI 3.1 schema"}},
            "/api/events": {"get": {"summary": "Server-Sent Events stream (sandbox_id query param)"}},
            "/api/sandboxes": {
                "get": {"summary": "List sandboxes"},
                "post": {"summary": "Create sandbox"},
            },
            "/api/sandboxes/{sandbox_id}": {"get": {"summary": "Get sandbox metadata"}},
            "/api/sandboxes/import": {"post": {"summary": "Import portable sandbox JSON"}},
            "/api/sandboxes/{sandbox_id}/import": {
                "post": {"summary": "Import portable sandbox JSON into explicit target ID"}
            },
            "/api/sandboxes/{sandbox_id}/snapshot": {"get": {"summary": "Get normalized WorldSnapshot"}},
            "/api/sandboxes/{sandbox_id}/registries": {"get": {"summary": "Get all 10 open registries"}},
            "/api/sandboxes/{sandbox_id}/export": {"get": {"summary": "Export portable single-file JSON"}},
            "/api/sandboxes/{sandbox_id}/checkpoints": {
                "get": {"summary": "List checkpoints"},
                "post": {"summary": "Create checkpoint"},
            },
            "/api/sandboxes/{sandbox_id}/rollback": {
                "post": {"summary": "Compensating append-only rollback to checkpoint or tx_seq"}
            },
            "/api/sandboxes/{sandbox_id}/search": {"get": {"summary": "Full-text FTS5 ledger search"}},
            "/api/sandboxes/{sandbox_id}/commands": {"post": {"summary": "Atomic write gateway commit"}},
            "/api/sandboxes/{sandbox_id}/commands/commit": {"post": {"summary": "Alias for atomic commit"}},
            "/api/sandboxes/{sandbox_id}/rehearse": {"post": {"summary": "Dry-run command rehearsal"}},
            "/api/sandboxes/{sandbox_id}/commands/rehearse": {"post": {"summary": "Alias for rehearsal"}},
            "/api/sandboxes/{sandbox_id}/view/scene": {"get": {"summary": "Containment/scene projection"}},
            "/api/sandboxes/{sandbox_id}/view/containment": {"get": {"summary": "Alias for scene projection"}},
            "/api/sandboxes/{sandbox_id}/view/diff": {
                "get": {
                    "summary": "Temporal diff & trajectories",
                    "parameters": [
                        {"name": "t_from", "in": "query", "schema": {"type": "number"}},
                        {"name": "t_to", "in": "query", "schema": {"type": "number"}},
                        {"name": "branch_id", "in": "query", "schema": {"type": "string"}},
                        {"name": "revision_id", "in": "query", "schema": {"type": "string"}},
                        {"name": "to_branch_id", "in": "query", "schema": {"type": "string"}},
                        {"name": "to_revision_id", "in": "query", "schema": {"type": "string"}},
                        {"name": "observer_id", "in": "query", "schema": {"type": "string"}},
                    ],
                }
            },
            "/api/sandboxes/{sandbox_id}/view/multiverse": {"get": {"summary": "Branches & proper-time ribbons"}},
            "/api/sandboxes/{sandbox_id}/view/slice": {"get": {"summary": "XYT / Stratum / W-axis slice"}},
            "/api/sandboxes/{sandbox_id}/view/fractal/unfold": {"get": {"summary": "Bounded fractal stream"}},
            "/api/sandboxes/{sandbox_id}/view/entity/{entity_id}": {"get": {"summary": "4-in-1 entity lens"}},
            "/api/sandboxes/{sandbox_id}/view/protagonist/{entity_id}": {"get": {"summary": "Alias for entity lens"}},
            "/api/sandboxes/{sandbox_id}/view/provenance/{entity_id}": {"get": {"summary": "Physical vs custody provenance"}},
            "/api/sandboxes/{sandbox_id}/view/factions": {"get": {"summary": "Distributed group footprints"}},
            "/api/sandboxes/{sandbox_id}/view/order": {"get": {"summary": "Discrete/dense order window"}},
            "/api/sandboxes/{sandbox_id}/plugins": {"get": {"summary": "List mounted and available plugins"}},
            "/api/sandboxes/{sandbox_id}/plugins/projections": {
                "get": {"summary": "List Slot 4 query projections registered by active plugins"}
            },
            "/api/sandboxes/{sandbox_id}/plugins/visual_metadata": {
                "get": {"summary": "Get Slot 6 visual metadata registered by active plugins"}
            },
            "/api/sandboxes/{sandbox_id}/plugins/mount": {"post": {"summary": "Mount opt-in plugin"}},
            "/api/sandboxes/{sandbox_id}/plugins/unmount": {"post": {"summary": "Unmount plugin losslessly"}},
            "/api/sandboxes/{sandbox_id}/translate": {"post": {"summary": "Cross-domain bridge translation"}},
            "/api/sandboxes/{sandbox_id}/assets": {"post": {"summary": "Upload local asset (.glb/.gltf/image)"}},
            "/assets/{sandbox_id}/{filename}": {"get": {"summary": "Serve uploaded sandbox asset"}},
            "/optional_backdrops/{subpath}": {"get": {"summary": "Serve optional backdrop plugin asset"}},
            "/api/sandboxes/{sandbox_id}/writer/brief": {"post": {"summary": "Compile anti-spoiler writing brief"}},
            "/api/sandboxes/{sandbox_id}/writer/feasibility": {"post": {"summary": "Check scene feasibility"}},
            "/api/sandboxes/{sandbox_id}/writer/propose_delta": {"post": {"summary": "Propose chapter state delta"}},
            "/api/sandboxes/{sandbox_id}/chapters": {
                "get": {"summary": "List manuscript chapters"},
                "post": {"summary": "Upsert manuscript chapter"},
            },
            "/api/sandboxes/{sandbox_id}/staging": {
                "get": {"summary": "List staged command batches"},
                "post": {"summary": "Stage candidate commands for human review"},
            },
            "/api/sandboxes/{sandbox_id}/staging/{staging_id}/approve": {
                "post": {"summary": "Approve and commit a pending staged batch"},
            },
            "/api/sandboxes/{sandbox_id}/staging/{staging_id}/reject": {
                "post": {"summary": "Reject a pending staged batch"},
            },
            "/api/sandboxes/{sandbox_id}/vectors": {
                "post": {"summary": "Upsert float16 embedding vector for a canonical record"},
            },
            "/api/sandboxes/{sandbox_id}/vectors/search": {
                "post": {"summary": "Symbol-filtered float16 cosine similarity search"},
            },
            "/api/sandboxes/{sandbox_id}/provenance": {
                "get": {"summary": "Query records by source provenance / chapter citation"},
            },
            "/api/sandboxes/{sandbox_id}/retire": {
                "post": {"summary": "Append tombstone to retire a canonical record"},
            },
            "/api/schema/commands": {
                "get": {"summary": "Self-describing catalog of all supported command_types, payload schemas, and tool routing guidance"},
            },
            "/api/sandboxes/{sandbox_id}/partial-order": {
                "post": {"summary": "Evaluate causal/temporal partial order and cycles"},
            },
        }

    created_post_paths = {
        "/api/sandboxes",
        "/api/sandboxes/import",
        "/api/sandboxes/{sandbox_id}/import",
        "/api/sandboxes/{sandbox_id}/checkpoints",
        "/api/sandboxes/{sandbox_id}/assets",
        "/api/sandboxes/{sandbox_id}/chapters",
        "/api/sandboxes/{sandbox_id}/staging",
        "/api/sandboxes/{sandbox_id}/vectors",
    }
    for route_path, methods in paths.items():
        for method, op in methods.items():
            if not isinstance(op, dict) or "responses" in op:
                continue
            if route_path == "/api/events":
                op["responses"] = {
                    "200": {"description": "Server-Sent Events stream (text/event-stream)"},
                }
            elif method == "post" and route_path in created_post_paths:
                op["responses"] = {
                    "201": {"description": "Resource created"},
                    "400": {"description": "Invalid request payload"},
                }
                if route_path == "/api/sandboxes/{sandbox_id}/assets":
                    op["responses"]["413"] = {"description": "Uploaded asset exceeds maximum size limit"}
            elif method == "post":
                op["responses"] = {
                    "200": {"description": "Operation completed"},
                    "400": {"description": "Invalid request payload"},
                    "409": {"description": "Blocked by active rules or trait conflict"},
                }
            else:
                op["responses"] = {
                    "200": {"description": "Successful response"},
                }
                if "{sandbox_id}" in route_path or "{subpath}" in route_path:
                    op["responses"]["404"] = {"description": "Resource not found"}

    post_body_schemas: dict[str, dict[str, Any]] = {
        "/api/sandboxes": {
            "type": "object",
            "properties": {
                "sandbox_id": {"type": "string"},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "metadata": {"type": "object"},
                "exist_ok": {"type": "boolean"},
            },
        },
        "/api/sandboxes/import": {
            "type": "object",
            "properties": {"payload": {"type": "object"}, "target_sandbox_id": {"type": "string"}},
        },
        "/api/sandboxes/{sandbox_id}/import": {
            "type": "object",
            "properties": {"payload": {"type": "object"}},
        },
        "/api/sandboxes/{sandbox_id}/checkpoints": {
            "type": "object",
            "properties": {"label": {"type": "string"}},
        },
        "/api/sandboxes/{sandbox_id}/rollback": {
            "type": "object",
            "properties": {"checkpoint_id": {"type": "string"}, "target_tx_seq": {"type": "integer"}, "reason": {"type": "string"}},
        },
        "/api/sandboxes/{sandbox_id}/rehearse": {
            "type": "object",
            "required": ["commands"],
            "properties": {
                "commands": {"type": "array", "items": {"type": "object", "required": ["command_type", "payload"], "properties": {"command_type": {"type": "string"}, "payload": {"type": "object"}}}},
                "t": {"type": "number"}, "branch_id": {"type": "string"}, "revision_id": {"type": "string"},
            },
        },
        "/api/sandboxes/{sandbox_id}/commit": {
            "type": "object",
            "required": ["commands"],
            "properties": {
                "commands": {"type": "array", "items": {"type": "object", "required": ["command_type", "payload"], "properties": {"command_type": {"type": "string"}, "payload": {"type": "object"}}}},
                "t": {"type": "number"}, "branch_id": {"type": "string"}, "revision_id": {"type": "string"},
                "force_exempt": {"type": "boolean"}, "exemption_proofs": {"type": "array", "items": {"type": "object"}},
            },
        },
        "/api/sandboxes/{sandbox_id}/plugins/mount": {
            "type": "object",
            "required": ["plugin_id"],
            "properties": {"plugin_id": {"type": "string"}, "config": {"type": "object"}},
        },
        "/api/sandboxes/{sandbox_id}/plugins/unmount": {
            "type": "object",
            "required": ["plugin_id"],
            "properties": {"plugin_id": {"type": "string"}, "reason": {"type": "string"}, "force_exempt": {"type": "boolean"}},
        },
        "/api/sandboxes/{sandbox_id}/translate": {
            "type": "object",
            "required": ["attrs", "source_domain", "target_domain"],
            "properties": {"attrs": {"type": "object"}, "source_domain": {"type": "string"}, "target_domain": {"type": "string"}, "bridge": {"type": "object"}, "dormant_attrs": {"type": "object"}},
        },
        "/api/sandboxes/{sandbox_id}/writer/brief": {
            "type": "object",
            "properties": {
                "observer_id": {"type": "string"}, "pov_observer_id": {"type": "string"},
                "t": {"type": "number"}, "branch_id": {"type": "string"}, "revision_id": {"type": "string"},
                "focus_entity_ids": {"type": "array", "items": {"type": "string"}}, "chapter_id": {"type": "string"},
                "target_container_id": {"type": "string"},
                "query_vector": {"type": "array", "items": {"type": "number"}},
                "vector_model_id": {"type": "string"}, "vector_top_k": {"type": "integer"},
            },
        },
        "/api/sandboxes/{sandbox_id}/writer/feasibility": {
            "type": "object",
            "properties": {
                "proposed_commands": {"type": "array", "items": {"type": "object"}},
                "observer_id": {"type": "string"}, "t": {"type": "number"}, "branch_id": {"type": "string"},
                "revision_id": {"type": "string"}, "chapter_id": {"type": "string"},
                "target_container_id": {"type": "string"}, "proposed_action": {"type": "string"},
            },
        },
        "/api/sandboxes/{sandbox_id}/writer/propose_delta": {
            "type": "object",
            "required": ["chapter_id", "summary_commands"],
            "properties": {
                "chapter_id": {"type": "string"}, "summary_commands": {"type": "array", "items": {"type": "object"}},
                "t": {"type": "number"}, "branch_id": {"type": "string"}, "revision_id": {"type": "string"},
            },
        },
        "/api/sandboxes/{sandbox_id}/chapters": {
            "type": "object",
            "properties": {
                "chapter_id": {"type": "string"}, "title": {"type": "string"}, "summary": {"type": "string"},
                "order_key": {"type": "number"}, "world_time": {"type": "number"},
                "entity_ids": {"type": "array", "items": {"type": "string"}},
                "event_ids": {"type": "array", "items": {"type": "string"}}, "content": {"type": "string"},
            },
        },
        "/api/sandboxes/{sandbox_id}/staging": {
            "type": "object",
            "required": ["commands"],
            "properties": {
                "commands": {"type": "array", "items": {"type": "object", "required": ["command_type", "payload"]}},
                "reason": {"type": "string"}, "confidence": {"type": "number"},
                "metadata": {"type": "object"}, "staging_id": {"type": "string"},
            },
        },
        "/api/sandboxes/{sandbox_id}/staging/{staging_id}/approve": {
            "type": "object",
            "properties": {"resolution_note": {"type": "string"}, "force_exempt": {"type": "boolean"}, "exemption_proofs": {"type": "array", "items": {"type": "object"}}},
        },
        "/api/sandboxes/{sandbox_id}/staging/{staging_id}/reject": {
            "type": "object",
            "properties": {"resolution_note": {"type": "string"}},
        },
        "/api/sandboxes/{sandbox_id}/vectors": {
            "type": "object",
            "required": ["kind", "record_id", "vector"],
            "properties": {
                "kind": {"type": "string"}, "record_id": {"type": "string"},
                "vector": {"type": "array", "items": {"type": "number"}}, "model_id": {"type": "string"},
            },
        },
        "/api/sandboxes/{sandbox_id}/vectors/search": {
            "type": "object",
            "required": ["query_vector"],
            "properties": {
                "query_vector": {"type": "array", "items": {"type": "number"}},
                "model_id": {"type": "string"}, "kinds": {"type": "array", "items": {"type": "string"}},
                "allowed_record_ids": {"type": "array", "items": {"type": "string"}}, "top_k": {"type": "integer"},
            },
        },
        "/api/sandboxes/{sandbox_id}/retire": {
            "type": "object",
            "required": ["kind", "record_id"],
            "properties": {
                "kind": {"type": "string"}, "record_id": {"type": "string"},
                "reason": {"type": "string"}, "branch_id": {"type": "string"},
                "revision_id": {"type": "string"}, "force_exempt": {"type": "boolean"},
            },
        },
        "/api/sandboxes/{sandbox_id}/partial-order": {
            "type": "object",
            "properties": {
                "events": {"type": "array", "items": {"type": "object"}},
                "order_edges": {"type": "array", "items": {"type": "object"}},
                "query_pairs": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}},
            },
        },
    }

    for route_path, methods in paths.items():
        path_params = re.findall(r"\{([^}]+)\}", route_path)
        for method, op in methods.items():
            if not isinstance(op, dict):
                continue
            if path_params and "parameters" not in op:
                op["parameters"] = [
                    {"name": p, "in": "path", "required": True, "schema": {"type": "string"}}
                    for p in path_params
                ]
            if method == "post" and "requestBody" not in op:
                schema = post_body_schemas.get(route_path, {"type": "object"})
                op["requestBody"] = {
                    "required": True,
                    "content": {"application/json": {"schema": schema}},
                }

    return {
        "openapi": "3.1.0",
        "info": {
            "title": "WorldSandbox V3 API",
            "version": "3.0.0",
            "description": "Domain-neutral spatiotemporal narrative consistency engine REST & SSE API.",
        },
        "paths": paths,
    }


class WorldSandboxHTTPServer(ThreadingHTTPServer):
    """Multi-threaded stdlib HTTP server holding shared WorldSandboxSDK and static paths."""

    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        sdk: WorldSandboxSDK,
        *,
        static_dir: Path | None = None,
        backdrops_dir: Path | None = None,
        assets_dir: Path | None = None,
        projects_dir: Path | None = None,
        quiet: bool = False,
        allow_trusted_http_plugins: bool = False,
    ) -> None:
        self.sdk = sdk
        self.static_dir = Path(static_dir) if static_dir is not None else _DEFAULT_STATIC_DIR
        self.backdrops_dir = (
            Path(backdrops_dir) if backdrops_dir is not None else _DEFAULT_BACKDROPS_DIR
        )
        self.assets_dir = Path(assets_dir) if assets_dir is not None else _DEFAULT_ASSETS_DIR
        self.projects_dir = Path(projects_dir) if projects_dir is not None else _DEFAULT_PROJECTS_DIR
        self.quiet = bool(quiet)
        self.allow_trusted_http_plugins = bool(allow_trusted_http_plugins)
        super().__init__(server_address, WorldSandboxRequestHandler)


class WorldSandboxRequestHandler(BaseHTTPRequestHandler):
    """HTTP request dispatcher for REST API, SSE stream, asset upload, and static files."""

    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        srv = getattr(self, "server", None)
        if srv is not None and getattr(srv, "quiet", False):
            return
        super().log_message(fmt, *args)

    @property
    def sdk(self) -> WorldSandboxSDK:
        return self.server.sdk  # type: ignore[attr-defined]

    # ------------------------------------------------------------------
    # Response helpers
    # ------------------------------------------------------------------

    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, HEAD")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept, X-Filename, Last-Event-ID")

    def _send_json(self, payload: Any, status: int = HTTPStatus.OK) -> None:
        raw = json.dumps(
            payload,
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        ).encode("utf-8")
        self.send_response(int(status))
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def _send_error_json(
        self,
        status: int,
        message: str,
        *,
        extra: dict[str, Any] | None = None,
    ) -> None:
        body: dict[str, Any] = {"error": message, "detail": message}
        if extra:
            body.update(extra)
        self._send_json(body, status=status)

    def _send_file(self, path: Path, *, extra_headers: dict[str, str] | None = None, cache_control: str = "no-cache") -> None:
        if not path.is_file():
            self._send_error_json(HTTPStatus.NOT_FOUND, f"File not found: {path.name}")
            return
        st = path.stat()
        mime = _guess_mime(path)
        compressible = _is_compressible_mime(mime)
        etag = f'W/"{st.st_size:x}-{st.st_mtime_ns:x}"'

        if _etag_matches(self.headers.get("If-None-Match"), etag):
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self._send_cors_headers()
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            if compressible:
                self.send_header("Vary", "Accept-Encoding")
            if extra_headers:
                for hk, hv in extra_headers.items():
                    self.send_header(hk, hv)
            self.end_headers()
            return

        if self.command == "HEAD":
            self.send_response(HTTPStatus.OK)
            self._send_cors_headers()
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(st.st_size))
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            if compressible:
                self.send_header("Vary", "Accept-Encoding")
            if extra_headers:
                for hk, hv in extra_headers.items():
                    self.send_header(hk, hv)
            self.end_headers()
            return

        data = path.read_bytes()
        accept_enc = str(self.headers.get("Accept-Encoding") or "").lower()
        use_gzip = compressible and ("gzip" in accept_enc)
        if use_gzip:
            data = gzip.compress(data, compresslevel=6)

        self.send_response(HTTPStatus.OK)
        self._send_cors_headers()
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache_control)
        if compressible:
            self.send_header("Vary", "Accept-Encoding")
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
        if extra_headers:
            for hk, hv in extra_headers.items():
                self.send_header(hk, hv)
        self.end_headers()
        self.wfile.write(data)

    def _read_body_bytes(self, *, max_bytes: int | None = None) -> bytes:
        length_header = self.headers.get("Content-Length")
        if not length_header:
            return b""
        length = int(length_header)
        if length < 0:
            raise ValueError("Invalid negative Content-Length")
        if max_bytes is not None and length > max_bytes:
            raise PayloadTooLargeError(
                f"Request body size ({length} bytes) exceeds limit ({max_bytes} bytes)"
            )
        if length == 0:
            return b""
        return self.rfile.read(length)

    def _read_json_body(self) -> dict[str, Any]:
        raw = self._read_body_bytes(max_bytes=_MAX_UPLOAD_BYTES)
        if not raw:
            return {}
        try:
            parsed = json.loads(raw.decode("utf-8"), parse_constant=_reject_json_constant)
        except RecursionError as exc:
            raise RecursionError("JSON nesting depth exceeded") from exc
        except Exception as exc:
            raise ValueError(f"Malformed JSON request body: {exc}") from exc
        if not isinstance(parsed, dict):
            raise ValueError("JSON request body must be an object")
        return parsed

    # ------------------------------------------------------------------
    # HTTP Method Entrypoints
    # ------------------------------------------------------------------

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self) -> None:
        self._dispatch_get(is_head=True)

    def do_GET(self) -> None:
        self._dispatch_get(is_head=False)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query, keep_blank_values=True)
        try:
            self._route_post(path, qs)
        except PayloadTooLargeError as exc:
            self._send_error_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, str(exc))
        except ForbiddenError as exc:
            self._send_error_json(HTTPStatus.FORBIDDEN, str(exc))
        except (ValueError, TypeError, RecursionError, CommandError, PluginSecurityError) as exc:
            self._send_error_json(HTTPStatus.BAD_REQUEST, str(exc))
        except TraitConflictError as exc:
            self._send_error_json(
                HTTPStatus.CONFLICT,
                str(exc),
                extra={"trait_conflict": exc.to_dict()},
            )
        except PluginError as exc:
            self._send_error_json(HTTPStatus.BAD_REQUEST, str(exc))
        except KeyError as exc:
            self._send_error_json(HTTPStatus.NOT_FOUND, str(exc))
        except Exception as exc:
            self._send_error_json(HTTPStatus.INTERNAL_SERVER_ERROR, f"Internal server error: {exc}")

    # ------------------------------------------------------------------
    # GET / HEAD Routing
    # ------------------------------------------------------------------

    def _dispatch_get(self, *, is_head: bool) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query, keep_blank_values=True)
        try:
            if path == "/api/health":
                sandboxes = self.sdk.list_sandboxes()
                self._send_json(
                    {
                        "status": "ok",
                        "version": "3.0.0",
                        "sandboxes": len(sandboxes),
                    }
                )
                return

            if path == "/api/openapi.json":
                self._send_json(build_openapi_schema())
                return

            if path == "/api/schema/commands":
                from world_sandbox.api.command_catalog import describe_commands
                self._send_json(
                    describe_commands(
                        command_type=_q_str(qs, "command_type"),
                        category=_q_str(qs, "category"),
                    )
                )
                return

            if path == "/api/events":
                if is_head:
                    self.send_response(HTTPStatus.OK)
                    self._send_cors_headers()
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                self._handle_sse(qs)
                return

            if path == "/api/sandboxes":
                sandboxes = self.sdk.list_sandboxes()
                active_id = sandboxes[0]["sandbox_id"] if sandboxes else None
                self._send_json({"sandboxes": sandboxes, "active_id": active_id})
                return

            if path.startswith("/api/sandboxes/"):
                self._route_sandbox_get(path, qs)
                return

            if path == "/api/cartridges":
                cartridges = discover_cartridges(
                    assets_dir=self.server.assets_dir,  # type: ignore[attr-defined]
                    projects_dir=self.server.projects_dir,  # type: ignore[attr-defined]
                )
                self._send_json({"cartridges": cartridges})
                return

            if path.startswith("/api/cartridges/"):
                parts = [p for p in path[len("/api/cartridges/"):].split("/") if p]
                if len(parts) == 2 and parts[1] == "manifest":
                    manifest = load_cartridge_manifest(
                        parts[0],
                        assets_dir=self.server.assets_dir,  # type: ignore[attr-defined]
                        projects_dir=self.server.projects_dir,  # type: ignore[attr-defined]
                    )
                    if manifest is None:
                        self._send_error_json(HTTPStatus.NOT_FOUND, f"Cartridge '{parts[0]}' not found")
                        return
                    self._send_json(manifest)
                    return
                self._send_error_json(HTTPStatus.NOT_FOUND, f"Unknown cartridge route: {path}")
                return

            if path.startswith("/optional_backdrops/"):
                rel = [p for p in path[len("/optional_backdrops/"):].split("/") if p]
                target = _safe_resolve_under(self.server.backdrops_dir, rel)  # type: ignore[attr-defined]
                if target is None:
                    self._send_error_json(HTTPStatus.FORBIDDEN, "Invalid backdrop path")
                    return
                self._send_file(target)
                return

            if path.startswith("/assets/"):
                rel = [p for p in path[len("/assets/"):].split("/") if p]
                if len(rel) < 2:
                    self._send_error_json(
                        HTTPStatus.NOT_FOUND,
                        "Asset path must be /assets/{sandbox_id}/{subpath}",
                    )
                    return
                target = _safe_resolve_under(self.server.assets_dir, rel)  # type: ignore[attr-defined]
                if target is None:
                    self._send_error_json(HTTPStatus.FORBIDDEN, "Invalid asset path")
                    return
                if not target.is_file():
                    proj_target = _safe_resolve_under(
                        self.server.projects_dir,  # type: ignore[attr-defined]
                        [rel[0], "assets", *rel[1:]],
                    )
                    if proj_target is None:
                        self._send_error_json(HTTPStatus.FORBIDDEN, "Invalid asset path")
                        return
                    if proj_target.is_file():
                        target = proj_target
                extra_hdrs = {"X-Content-Type-Options": "nosniff"}
                if target.suffix.lower() == ".png":
                    low_name = target.name.lower()
                    is_16bit_height = ("rg16" in low_name or "16bit" in low_name or ("height" in low_name and "rough_height" not in low_name))
                    if not is_16bit_height:
                        webp_candidate = target.with_suffix(".webp")
                        accepts_webp = "image/webp" in str(self.headers.get("Accept") or "").lower()
                        if webp_candidate.is_file() and (accepts_webp or not target.is_file()):
                            target = webp_candidate
                            extra_hdrs["Vary"] = "Accept"
                self._send_file(target, extra_headers=extra_hdrs, cache_control="public, max-age=86400")
                return

            # Static frontend files
            static_dir: Path = self.server.static_dir  # type: ignore[attr-defined]
            if path == "/favicon.ico":
                fav = static_dir / "favicon.ico"
                if fav.is_file():
                    self._send_file(fav)
                else:
                    self.send_response(HTTPStatus.NO_CONTENT)
                    self._send_cors_headers()
                    self.send_header("Content-Length", "0")
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                return

            if path in ("/", "", "/index.html"):
                self._send_file(static_dir / "index.html")
                return

            rel = [p for p in path.lstrip("/").split("/") if p]
            target = _safe_resolve_under(static_dir, rel)
            if target is None:
                self._send_error_json(HTTPStatus.FORBIDDEN, "Invalid static asset path")
                return
            self._send_file(target)

        except (ValueError, TypeError, RecursionError) as exc:
            self._send_error_json(HTTPStatus.BAD_REQUEST, str(exc))
        except KeyError as exc:
            self._send_error_json(HTTPStatus.NOT_FOUND, str(exc))
        except Exception as exc:
            self._send_error_json(HTTPStatus.INTERNAL_SERVER_ERROR, f"Internal server error: {exc}")

    def _route_sandbox_get(self, path: str, qs: dict[str, list[str]]) -> None:
        parts = [unquote(p) for p in path[len("/api/sandboxes/"):].split("/") if p]
        if not parts:
            self._send_error_json(HTTPStatus.NOT_FOUND, "Missing sandbox_id")
            return
        sandbox_id = parts[0]
        rest = parts[1:]

        if not rest:
            meta = self.sdk.store.get_sandbox(sandbox_id)
            if meta is None:
                self._send_error_json(HTTPStatus.NOT_FOUND, f"Sandbox '{sandbox_id}' not found")
                return
            self._send_json(meta)
            return

        if rest == ["snapshot"]:
            up_to = _q_int(qs, "up_to_tx_seq")
            self._send_json(self.sdk.get_snapshot(sandbox_id, up_to_tx_seq=up_to))
            return

        if rest == ["registries"]:
            self._send_json(
                {"sandbox_id": sandbox_id, "registries": self.sdk.get_registries(sandbox_id)}
            )
            return

        if rest == ["export"]:
            self._send_json(self.sdk.export_sandbox(sandbox_id))
            return

        if rest == ["checkpoints"]:
            self._send_json(
                {"sandbox_id": sandbox_id, "checkpoints": self.sdk.list_checkpoints(sandbox_id)}
            )
            return

        if rest == ["search"]:
            q = _q_str(qs, "q", "") or ""
            limit = _q_int(qs, "limit", 25) or 25
            kinds_raw = _q_str(qs, "kinds")
            kinds = [k.strip() for k in kinds_raw.split(",") if k.strip()] if kinds_raw else None
            results = self.sdk.search_text(sandbox_id, q, kinds=kinds, limit=limit)
            self._send_json({"sandbox_id": sandbox_id, "query": q, "results": results})
            return

        if rest == ["plugins"]:
            self._send_json(self.sdk.list_plugins(sandbox_id))
            return

        if rest == ["plugins", "projections"]:
            raw_projs = self.sdk.get_plugin_projections(sandbox_id)
            projections_out: dict[str, Any] = {}
            for pname, entry in sorted(raw_projs.items()):
                if isinstance(entry, dict):
                    fn = entry.get("projection")
                    projections_out[pname] = {
                        "name": pname,
                        "plugin_id": entry.get("plugin_id"),
                        "callable_name": getattr(fn, "__name__", None) if callable(fn) else None,
                        "doc": (getattr(fn, "__doc__", None) or "").strip() if callable(fn) else "",
                    }
                else:
                    projections_out[pname] = {"name": pname}
            self._send_json(
                {
                    "sandbox_id": sandbox_id,
                    "projection_names": sorted(projections_out.keys()),
                    "projections": projections_out,
                }
            )
            return

        if rest == ["plugins", "visual_metadata"]:
            self._send_json(
                {
                    "sandbox_id": sandbox_id,
                    "visual_metadata": self.sdk.get_plugin_visual_metadata(sandbox_id),
                }
            )
            return

        if rest == ["chapters"]:
            self._send_json(
                {"sandbox_id": sandbox_id, "chapters": self.sdk.list_chapters(sandbox_id)}
            )
            return

        if rest == ["scenes"]:
            scenes = self.sdk.list_scenes(
                sandbox_id,
                branch_id=_q_str(qs, "branch_id", "main") or "main",
                t=_q_float(qs, "t"),
                observer_id=_q_str(qs, "observer_id"),
            )
            self._send_json({"sandbox_id": sandbox_id, "scenes": scenes})
            return

        if len(rest) == 2 and rest[0] == "scenes":
            sc = self.sdk.get_scene(
                sandbox_id,
                rest[1],
                branch_id=_q_str(qs, "branch_id", "main") or "main",
                t=_q_float(qs, "t"),
                observer_id=_q_str(qs, "observer_id"),
            )
            self._send_json({"sandbox_id": sandbox_id, "scene": sc})
            return

        if len(rest) == 2 and rest[0] == "events":
            ev = self.sdk.get_event_detail(
                sandbox_id,
                rest[1],
                branch_id=_q_str(qs, "branch_id", "main") or "main",
                observer_id=_q_str(qs, "observer_id"),
            )
            self._send_json({"sandbox_id": sandbox_id, "event": ev})
            return

        if rest in (["view", "scene"], ["view", "containment"]):
            self._send_json(
                self.sdk.view_scene(
                    sandbox_id,
                    t=_q_float(qs, "t"),
                    axis_mode=_q_str(qs, "axis_mode", "world_time") or "world_time",
                    branch_id=_q_str(qs, "branch_id", "main") or "main",
                    revision_id=_q_str(qs, "revision_id"),
                    compare_revision_id=_q_str(qs, "compare_revision_id"),
                    observer_id=_q_str(qs, "observer_id", "omniscient") or "omniscient",
                    root_id=_q_str(qs, "root_id"),
                    w_slice=_q_float(qs, "w_slice"),
                    depth_budget=_q_int(qs, "depth_budget", 12) or 12,
                )
            )
            return

        if rest == ["view", "diff"]:
            t_from = _q_float(qs, "t_from", 0.0)
            t_to = _q_float(qs, "t_to", 1.0)
            self._send_json(
                self.sdk.view_diff(
                    sandbox_id,
                    t_from=t_from if t_from is not None else 0.0,
                    t_to=t_to if t_to is not None else 1.0,
                    branch_id=_q_str(qs, "branch_id", "main") or "main",
                    revision_id=_q_str(qs, "revision_id"),
                    to_branch_id=_q_str(qs, "to_branch_id"),
                    to_revision_id=_q_str(qs, "to_revision_id"),
                    observer_id=_q_str(qs, "observer_id", "omniscient") or "omniscient",
                )
            )
            return

        if rest == ["view", "multiverse"]:
            self._send_json(
                self.sdk.view_multiverse(
                    sandbox_id,
                    observer_id=_q_str(qs, "observer_id", "omniscient") or "omniscient",
                )
            )
            return

        if rest == ["view", "slice"]:
            w_val = _q_float(qs, "w_slice", 0.0)
            self._send_json(
                self.sdk.view_slice(
                    sandbox_id,
                    axis=_q_str(qs, "axis", "xyt") or "xyt",
                    branch_id=_q_str(qs, "branch_id", "main") or "main",
                    revision_id=_q_str(qs, "revision_id"),
                    observer_id=_q_str(qs, "observer_id", "omniscient") or "omniscient",
                    t_min=_q_float(qs, "t_min"),
                    t_max=_q_float(qs, "t_max"),
                    w_slice=w_val if w_val is not None else 0.0,
                )
            )
            return

        if rest == ["view", "fractal", "unfold"]:
            gen_id = _q_str(qs, "generator_id")
            if not gen_id:
                raise ValueError("Query parameter 'generator_id' is required")
            depth_val = _q_int(qs, "depth", 2)
            window_limit_val = _q_int(qs, "window_limit", 32)
            self._send_json(
                self.sdk.unfold_fractal(
                    sandbox_id,
                    generator_id=gen_id,
                    depth=depth_val if depth_val is not None else 2,
                    path=_q_str(qs, "path", "") or "",
                    window_limit=window_limit_val if window_limit_val is not None else 32,
                )
            )
            return

        if len(rest) == 3 and rest[0] == "view" and rest[1] in ("entity", "protagonist"):
            entity_id = rest[2]
            self._send_json(
                self.sdk.view_entity(
                    sandbox_id,
                    entity_id,
                    t=_q_float(qs, "t"),
                    branch_id=_q_str(qs, "branch_id", "main") or "main",
                    revision_id=_q_str(qs, "revision_id"),
                    observer_id=_q_str(qs, "observer_id", "omniscient") or "omniscient",
                )
            )
            return

        if len(rest) == 3 and rest[0] == "view" and rest[1] == "provenance":
            entity_id = rest[2]
            self._send_json(
                self.sdk.view_provenance(
                    sandbox_id,
                    entity_id,
                    branch_id=_q_str(qs, "branch_id"),
                    revision_id=_q_str(qs, "revision_id"),
                    t=_q_float(qs, "t"),
                )
            )
            return

        if rest == ["view", "factions"]:
            self._send_json(
                self.sdk.view_factions(
                    sandbox_id,
                    t=_q_float(qs, "t"),
                    branch_id=_q_str(qs, "branch_id", "main") or "main",
                    revision_id=_q_str(qs, "revision_id"),
                    observer_id=_q_str(qs, "observer_id", "omniscient") or "omniscient",
                )
            )
            return

        if rest == ["view", "order"]:
            start = _q_float(qs, "start", 0.0)
            end = _q_float(qs, "end", 10.0)
            samples_val = _q_int(qs, "samples", 16)
            self._send_json(
                self.sdk.view_order(
                    sandbox_id,
                    order_id=_q_str(qs, "order_id"),
                    start=start if start is not None else 0.0,
                    end=end if end is not None else 10.0,
                    samples=samples_val if samples_val is not None else 16,
                    branch_id=_q_str(qs, "branch_id"),
                    revision_id=_q_str(qs, "revision_id"),
                )
            )
            return

        if rest == ["staging"]:
            limit_val = _q_int(qs, "limit", 100)
            self._send_json(
                {
                    "sandbox_id": sandbox_id,
                    "staging_items": self.sdk.list_staging(
                        sandbox_id,
                        status=_q_str(qs, "status"),
                        limit=limit_val if limit_val is not None else 100,
                    ),
                }
            )
            return

        if rest == ["provenance"]:
            raw_kinds = _q_str(qs, "kinds")
            kinds_list = [k.strip() for k in raw_kinds.split(",") if k.strip()] if raw_kinds else None
            self._send_json(
                {
                    "sandbox_id": sandbox_id,
                    "records": self.sdk.query_provenance(
                        sandbox_id,
                        query=_q_str(qs, "q") or _q_str(qs, "query"),
                        kinds=kinds_list,
                    ),
                }
            )
            return

        self._send_error_json(HTTPStatus.NOT_FOUND, f"Unknown endpoint: /api/sandboxes/{sandbox_id}/{'/'.join(rest)}")

    # ------------------------------------------------------------------
    # POST Routing
    # ------------------------------------------------------------------

    def _route_post(self, path: str, qs: dict[str, list[str]]) -> None:
        if path == "/api/sandboxes":
            body = self._read_json_body()
            sid = str(body.get("sandbox_id") or body.get("id") or f"sb_{uuid.uuid4().hex[:8]}").strip()
            created = self.sdk.create_sandbox(
                sid,
                title=str(body.get("title") or sid),
                description=str(body.get("description") or ""),
                metadata=body.get("metadata") if isinstance(body.get("metadata"), dict) else None,
                exist_ok=bool(body.get("exist_ok", False)),
            )
            self._send_json(created, status=HTTPStatus.CREATED)
            return

        if path == "/api/sandboxes/import":
            body = self._read_json_body()
            portable = body.get("payload") if isinstance(body.get("payload"), dict) else body
            explicit_target = _q_str(qs, "target_sandbox_id") or body.get("target_sandbox_id")
            if explicit_target:
                res = self.sdk.import_sandbox(portable, target_sandbox_id=str(explicit_target))
            else:
                sb_meta = portable.get("sandbox") if isinstance(portable.get("sandbox"), dict) else {}
                base_id = str(sb_meta.get("sandbox_id") or portable.get("sandbox_id") or f"imported_{uuid.uuid4().hex[:6]}")
                chosen_id = base_id
                if self.sdk.store.get_facts(chosen_id):
                    chosen_id = f"{base_id}_copy_{uuid.uuid4().hex[:6]}"
                res = self.sdk.import_sandbox(portable, target_sandbox_id=chosen_id)
            self._send_json(res, status=HTTPStatus.CREATED)
            return

        if not path.startswith("/api/sandboxes/"):
            self._send_error_json(HTTPStatus.NOT_FOUND, f"Unknown POST endpoint: {path}")
            return

        parts = [unquote(p) for p in path[len("/api/sandboxes/"):].split("/") if p]
        if len(parts) < 2:
            self._send_error_json(HTTPStatus.NOT_FOUND, f"Incomplete POST endpoint: {path}")
            return
        sandbox_id = parts[0]
        rest = parts[1:]

        if rest == ["assets"]:
            self._handle_asset_upload(sandbox_id)
            return

        body = self._read_json_body()

        if rest == ["import"]:
            portable = body.get("payload") if isinstance(body.get("payload"), dict) else body
            res = self.sdk.import_sandbox(portable, target_sandbox_id=sandbox_id)
            self._send_json(res, status=HTTPStatus.CREATED)
            return

        if rest == ["checkpoints"]:
            res = self.sdk.create_checkpoint(sandbox_id, label=str(body.get("label") or ""))
            self._send_json(res, status=HTTPStatus.CREATED)
            return

        if rest == ["rollback"]:
            target = body.get("checkpoint_id")
            if target is None:
                target = body.get("target_tx_seq", body.get("target"))
            if target is None:
                raise ValueError("rollback requires 'checkpoint_id' or 'target_tx_seq'")
            res = self.sdk.rollback_to_snapshot(
                sandbox_id, target, reason=str(body.get("reason") or "rollback")
            )
            self._send_json(res)
            return

        if rest in (["commands"], ["commands", "commit"]):
            commands = body.get("commands")
            if commands is None:
                if "command_type" in body or "type" in body:
                    commands = [body]
                else:
                    raise ValueError("Request body must include 'commands' list")
            allow_trusted = bool(getattr(self.server, "allow_trusted_http_plugins", False))
            _enforce_commands_http_plugin_policy(commands, allow_trusted=allow_trusted)
            res = self.sdk.commit(
                sandbox_id,
                commands,
                t=body.get("t"),
                branch_id=str(body.get("branch_id") or "main"),
                revision_id=body.get("revision_id"),
                scope_ref=str(body.get("scope_ref") or "global"),
                seed=int(body.get("seed", 0)),
                exemption_proofs=body.get("exemption_proofs"),
                force_exempt=bool(body.get("force_exempt", False)),
                conflict_policy=body.get("conflict_policy"),
                max_steps=int(body.get("max_steps", 1000)),
                time_budget_ms=float(body.get("time_budget_ms", 2000.0)),
            )
            if not res.get("committed", False):
                diags = res.get("diagnostics") or []
                first_msg = next(
                    (d.get("message") for d in diags if d.get("severity") == "error"),
                    "Commit blocked by active rules",
                )
                self._send_json({**res, "detail": first_msg}, status=HTTPStatus.CONFLICT)
                return
            self._send_json(res)
            return

        if rest in (["rehearse"], ["commands", "rehearse"]):
            commands = body.get("commands")
            if commands is None:
                if "command_type" in body or "type" in body:
                    commands = [body]
                else:
                    raise ValueError("Request body must include 'commands' list")
            allow_trusted = bool(getattr(self.server, "allow_trusted_http_plugins", False))
            _enforce_commands_http_plugin_policy(commands, allow_trusted=allow_trusted)
            res = self.sdk.rehearse(
                sandbox_id,
                commands,
                t=body.get("t"),
                branch_id=str(body.get("branch_id") or "main"),
                revision_id=body.get("revision_id"),
                scope_ref=str(body.get("scope_ref") or "global"),
                seed=int(body.get("seed", 0)),
                exemption_proofs=body.get("exemption_proofs"),
                conflict_policy=body.get("conflict_policy"),
                max_steps=int(body.get("max_steps", 1000)),
                time_budget_ms=float(body.get("time_budget_ms", 2000.0)),
                include_snapshot=bool(body.get("include_snapshot", False)),
            )
            self._send_json(res)
            return

        if rest == ["plugins", "mount"]:
            allow_trusted = bool(getattr(self.server, "allow_trusted_http_plugins", False))
            _check_plugin_mount_payload(body, allow_trusted=allow_trusted)
            plugin_input = (
                body.get("manifest")
                or body.get("source")
                or body.get("plugin_id")
            )
            if not plugin_input:
                raise ValueError("plugins/mount requires 'plugin_id', 'manifest', or 'source'")
            res = self.sdk.mount_plugin(
                sandbox_id,
                plugin_input,
                config=body.get("config") if isinstance(body.get("config"), dict) else None,
                trusted=bool(body.get("trusted", False)),
                allowed_roots=body.get("allowed_roots"),
                force_exempt=bool(body.get("force_exempt", False)),
            )
            if not res.get("committed", False):
                diags = res.get("diagnostics") or []
                msg = diags[0].get("message") if diags else "Plugin mount rejected"
                self._send_json({**res, "detail": msg}, status=HTTPStatus.CONFLICT)
                return
            self._send_json(res)
            return

        if rest == ["plugins", "unmount"]:
            pid = str(body.get("plugin_id") or "").strip()
            if not pid:
                raise ValueError("plugins/unmount requires 'plugin_id'")
            res = self.sdk.unmount_plugin(
                sandbox_id,
                pid,
                reason=str(body.get("reason") or "unmounted"),
                force_exempt=bool(body.get("force_exempt", False)),
            )
            self._send_json(res)
            return

        if rest == ["translate"]:
            attrs = body.get("attrs")
            if not isinstance(attrs, dict):
                raise ValueError("translate requires an 'attrs' dict")
            src_dom = str(body.get("source_domain") or "").strip()
            dst_dom = str(body.get("target_domain") or "").strip()
            if not src_dom or not dst_dom:
                raise ValueError("translate requires 'source_domain' and 'target_domain'")
            res = self.sdk.translate_cross_domain(
                sandbox_id,
                attrs,
                src_dom,
                dst_dom,
                bridge=body.get("bridge"),
                dormant_attrs=body.get("dormant_attrs"),
            )
            self._send_json(res)
            return

        if rest == ["writer", "brief"]:
            res = self.sdk.compile_writing_brief(
                sandbox_id,
                observer_id=body.get("observer_id"),
                pov_observer_id=body.get("pov_observer_id"),
                t=body.get("t"),
                branch_id=str(body.get("branch_id") or "main"),
                revision_id=body.get("revision_id"),
                focus_entity_ids=body.get("focus_entity_ids"),
                chapter_id=body.get("chapter_id"),
                target_container_id=body.get("target_container_id"),
                query_vector=body.get("query_vector"),
                vector_model_id=str(body.get("vector_model_id") or "default"),
                vector_top_k=int(body.get("vector_top_k", 5)),
            )
            self._send_json(res)
            return

        if rest == ["writer", "feasibility"]:
            res = self.sdk.check_scene_feasibility(
                sandbox_id,
                proposed_commands=body.get("proposed_commands"),
                observer_id=body.get("observer_id"),
                pov_observer_id=body.get("pov_observer_id"),
                t=body.get("t"),
                branch_id=str(body.get("branch_id") or "main"),
                revision_id=body.get("revision_id"),
                chapter_id=body.get("chapter_id"),
                target_container_id=body.get("target_container_id"),
                proposed_action=body.get("proposed_action"),
            )
            self._send_json(res)
            return

        if rest == ["writer", "propose_delta"]:
            cid = str(body.get("chapter_id") or "").strip()
            cmds = body.get("summary_commands")
            if not cid or not isinstance(cmds, list):
                raise ValueError("writer/propose_delta requires 'chapter_id' and 'summary_commands'")
            res = self.sdk.propose_chapter_delta(
                sandbox_id,
                chapter_id=cid,
                summary_commands=cmds,
                t=body.get("t"),
                branch_id=str(body.get("branch_id") or "main"),
                revision_id=body.get("revision_id"),
            )
            self._send_json(res)
            return

        if rest == ["chapters"]:
            cid = str(body.get("chapter_id") or f"ch_{uuid.uuid4().hex[:8]}").strip()
            extra = {
                k: v
                for k, v in body.items()
                if k
                not in (
                    "chapter_id",
                    "title",
                    "summary",
                    "order_key",
                    "world_time",
                    "branch_id",
                    "revision_id",
                    "entity_ids",
                    "event_ids",
                    "content",
                    "metadata",
                )
            }
            res = self.sdk.upsert_chapter(
                sandbox_id,
                cid,
                title=str(body.get("title") or cid),
                summary=str(body.get("summary") or ""),
                order_key=body.get("order_key"),
                world_time=body.get("world_time"),
                branch_id=str(body.get("branch_id") or "main"),
                revision_id=str(body.get("revision_id") or "rev_0"),
                entity_ids=body.get("entity_ids"),
                event_ids=body.get("event_ids"),
                content=str(body.get("content") or ""),
                metadata=body.get("metadata") if isinstance(body.get("metadata"), dict) else None,
                **extra,
            )
            self._send_json(res, status=HTTPStatus.CREATED)
            return

        if rest == ["staging"]:
            cmds = body.get("commands")
            if not isinstance(cmds, list):
                raise ValueError("staging requires a 'commands' list")
            res = self.sdk.stage_commands(
                sandbox_id,
                cmds,
                reason=str(body.get("reason") or ""),
                confidence=float(body["confidence"]) if body.get("confidence") is not None else None,
                metadata=body.get("metadata") if isinstance(body.get("metadata"), dict) else None,
                staging_id=body.get("staging_id"),
            )
            self._send_json(res, status=HTTPStatus.CREATED)
            return

        if len(rest) == 3 and rest[0] == "staging" and rest[2] == "approve":
            staging_id = rest[1]
            res = self.sdk.approve_staging(
                sandbox_id,
                staging_id,
                resolution_note=str(body.get("resolution_note") or "approved"),
                force_exempt=bool(body.get("force_exempt", False)),
                exemption_proofs=body.get("exemption_proofs"),
            )
            self._send_json(res)
            return

        if len(rest) == 3 and rest[0] == "staging" and rest[2] == "reject":
            staging_id = rest[1]
            ok = self.sdk.reject_staging(
                sandbox_id,
                staging_id,
                resolution_note=str(body.get("resolution_note") or "rejected"),
            )
            self._send_json({"staging_id": staging_id, "rejected": bool(ok)})
            return

        if rest == ["vectors"]:
            kind = str(body.get("kind") or "").strip()
            record_id = str(body.get("record_id") or "").strip()
            vector = body.get("vector")
            if not kind or not record_id or not isinstance(vector, list):
                raise ValueError("vectors requires 'kind', 'record_id', and 'vector' list")
            res = self.sdk.upsert_vector(
                sandbox_id,
                kind,
                record_id,
                vector,
                model_id=str(body.get("model_id") or "default"),
            )
            self._send_json(res, status=HTTPStatus.CREATED)
            return

        if rest == ["vectors", "search"]:
            qvec = body.get("query_vector")
            if not isinstance(qvec, list):
                raise ValueError("vectors/search requires a 'query_vector' list")
            hits = self.sdk.search_vectors(
                sandbox_id,
                qvec,
                model_id=str(body.get("model_id") or "default"),
                kinds=body.get("kinds"),
                allowed_record_ids=body.get("allowed_record_ids"),
                top_k=int(body.get("top_k", 10)),
            )
            self._send_json({"sandbox_id": sandbox_id, "hits": hits})
            return

        if rest == ["retire"]:
            kind = str(body.get("kind") or "").strip()
            record_id = str(body.get("record_id") or "").strip()
            if not kind or not record_id:
                raise ValueError("retire requires 'kind' and 'record_id'")
            res = self.sdk.retire_record(
                sandbox_id,
                kind,
                record_id,
                reason=str(body.get("reason") or ""),
                branch_id=body.get("branch_id"),
                revision_id=body.get("revision_id"),
                force_exempt=bool(body.get("force_exempt", False)),
            )
            self._send_json(res)
            return

        if rest == ["partial-order"]:
            res = self.sdk.evaluate_partial_order(
                sandbox_id,
                events=body.get("events"),
                order_edges=body.get("order_edges"),
                query_pairs=body.get("query_pairs"),
            )
            self._send_json(res)
            return

        self._send_error_json(HTTPStatus.NOT_FOUND, f"Unknown POST endpoint: {path}")

    # ------------------------------------------------------------------
    # Local Asset Upload (multipart/form-data, JSON base64, raw binary)
    # ------------------------------------------------------------------

    def _handle_asset_upload(self, sandbox_id: str) -> None:
        raw_body = self._read_body_bytes(max_bytes=_MAX_UPLOAD_BYTES)
        content_type = str(self.headers.get("Content-Type") or "")
        ct_lower = content_type.lower()

        filename: str
        data: bytes
        if "multipart/form-data" in ct_lower:
            filename, data = _parse_multipart_file(content_type, raw_body)
        elif "application/json" in ct_lower:
            if raw_body:
                try:
                    parsed = json.loads(
                        raw_body.decode("utf-8"),
                        parse_constant=_reject_json_constant,
                    )
                except RecursionError as exc:
                    raise RecursionError("JSON nesting depth exceeded") from exc
                except Exception as exc:
                    raise ValueError(f"Malformed JSON request body: {exc}") from exc
            else:
                parsed = {}
            if not isinstance(parsed, dict):
                raise ValueError("JSON asset upload must be an object")
            filename = str(parsed.get("filename") or f"asset_{uuid.uuid4().hex[:8]}.bin")
            b64 = parsed.get("data_base64") or parsed.get("content_base64") or parsed.get("data")
            if not isinstance(b64, str):
                raise ValueError("JSON asset upload requires 'data_base64' string")
            if "," in b64 and b64.startswith("data:"):
                b64 = b64.split(",", 1)[1]
            try:
                data = base64.b64decode(b64, validate=True)
            except Exception as exc:
                raise ValueError(f"Invalid base64 asset payload: {exc}") from exc
        else:
            filename = str(self.headers.get("X-Filename") or f"asset_{uuid.uuid4().hex[:8]}.bin")
            data = raw_body

        if len(data) > _MAX_UPLOAD_BYTES:
            raise PayloadTooLargeError(
                f"Uploaded asset size ({len(data)} bytes) exceeds limit ({_MAX_UPLOAD_BYTES} bytes)"
            )

        safe_sb = _sanitize_sandbox_segment(sandbox_id, fallback="sandbox")
        raw_path = Path(filename)
        stem = _sanitize_segment(raw_path.stem, fallback="asset")
        ext = re.sub(r"[^A-Za-z0-9.]", "", raw_path.suffix.lower())[:16]
        if ext in _BLOCKED_UPLOAD_EXTENSIONS:
            raise ValueError(f"Uploading executable script extension '{ext}' is not allowed")
        safe_name = f"{stem}{ext}"

        assets_root: Path = self.server.assets_dir  # type: ignore[attr-defined]
        target = _safe_resolve_under(assets_root, [safe_sb, safe_name])
        if target is None:
            raise ValueError("Asset destination failed path-traversal check")
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp_path: str | None = None
        try:
            with tempfile.NamedTemporaryFile(
                dir=target.parent,
                prefix=f".{safe_name}.",
                suffix=".tmp",
                delete=False,
            ) as tmp_file:
                tmp_path = tmp_file.name
                tmp_file.write(data)
                tmp_file.flush()
            os.replace(tmp_path, target)
            tmp_path = None
        finally:
            if tmp_path is not None:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

        url = f"/assets/{safe_sb}/{safe_name}"
        self._send_json(
            {
                "sandbox_id": sandbox_id,
                "filename": safe_name,
                "url": url,
                "asset_ref": url,
                "size": len(data),
                "mime_type": _guess_mime(target),
            },
            status=HTTPStatus.CREATED,
        )

    # ------------------------------------------------------------------
    # SSE Streaming
    # ------------------------------------------------------------------

    def _handle_sse(self, qs: dict[str, list[str]]) -> None:
        sandbox_id = _q_str(qs, "sandbox_id", "*") or "*"
        max_events = _q_int(qs, "max_events")
        heartbeat_sec = _q_float(qs, "heartbeat_seconds", 15.0) or 15.0

        last_id_raw = self.headers.get("Last-Event-ID") or _q_str(qs, "since_seq")
        last_seq: int | None = None
        if last_id_raw is not None:
            try:
                last_seq = int(str(last_id_raw).strip())
            except ValueError:
                last_seq = None

        self.send_response(HTTPStatus.OK)
        self._send_cors_headers()
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        self.close_connection = True

        sub = self.sdk.sse_hub.subscribe(sandbox_id, last_event_seq=last_seq)
        try:
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            for chunk in sub.iter_sse(
                heartbeat_seconds=max(0.05, float(heartbeat_sec)),
                max_events=max_events,
            ):
                self.wfile.write(chunk.encode("utf-8"))
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            sub.close()


def _load_bootstrap_callable(spec: str) -> Callable[[WorldSandboxSDK], Any]:
    if ":" not in spec:
        raise ValueError(f"Bootstrap spec must be 'module.path:callable_name', got {spec!r}")
    mod_name, fn_name = spec.split(":", 1)
    mod = importlib.import_module(mod_name.strip())
    fn = getattr(mod, fn_name.strip(), None)
    if not callable(fn):
        raise ValueError(f"Bootstrap target '{spec}' is not callable")
    return fn


def create_server(
    sdk: WorldSandboxSDK | None = None,
    *,
    host: str = "127.0.0.1",
    port: int = 8765,
    db_path: str | Path = ":memory:",
    static_dir: Path | None = None,
    backdrops_dir: Path | None = None,
    assets_dir: Path | None = None,
    projects_dir: Path | None = None,
    bootstrap_fn: Callable[[WorldSandboxSDK], Any] | None = None,
    bootstrap_spec: str | None = None,
    quiet: bool = False,
    allow_trusted_http_plugins: bool = False,
) -> WorldSandboxHTTPServer:
    """Create a configured WorldSandboxHTTPServer ready for serve_forever()."""
    engine_sdk = sdk if sdk is not None else WorldSandboxSDK(db_path=db_path)
    if bootstrap_spec:
        fn = _load_bootstrap_callable(bootstrap_spec)
        fn(engine_sdk)
    if bootstrap_fn is not None:
        bootstrap_fn(engine_sdk)
    return WorldSandboxHTTPServer(
        (host, int(port)),
        engine_sdk,
        static_dir=static_dir,
        backdrops_dir=backdrops_dir,
        assets_dir=assets_dir,
        projects_dir=projects_dir,
        quiet=quiet,
        allow_trusted_http_plugins=allow_trusted_http_plugins,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WorldSandbox V3 HTTP/SSE Server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Bind port (default: 8765)")
    parser.add_argument("--db", default=":memory:", help="SQLite DB path or :memory:")
    parser.add_argument(
        "--assets-dir",
        default=str(_DEFAULT_ASSETS_DIR),
        help="Directory for uploaded local assets",
    )
    parser.add_argument(
        "--bootstrap",
        default=None,
        help="Optional generic module:callable hook invoked with WorldSandboxSDK on startup",
    )
    parser.add_argument("--quiet", action="store_true", help="Suppress per-request access logs")
    args = parser.parse_args(argv)

    server = create_server(
        host=args.host,
        port=args.port,
        db_path=args.db,
        assets_dir=Path(args.assets_dir),
        bootstrap_spec=args.bootstrap,
        quiet=args.quiet,
    )
    bound_host, bound_port = server.server_address[:2]
    print(f"WorldSandbox V3 server listening on http://{bound_host}:{bound_port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        server.sdk.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
