"""End-to-End Tests: All 9 Example Sandboxes, Live HTTP REST Server, Assets, SSE, and MCP JSON-RPC."""

from __future__ import annotations

import base64
import http.client
import json
import threading
import time
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from examples import EXAMPLE_BUILDERS, load_all_examples
from world_sandbox.api.mcp_adapter import MCPServerAdapter
from world_sandbox.api.sdk import WorldSandboxSDK
from world_sandbox.api.server import create_server


def _http_json(
    base_url: str,
    method: str,
    path: str,
    body: dict[str, Any] | None = None,
) -> tuple[int, Any]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = Request(f"{base_url}{path}", data=data, headers=headers, method=method)
    try:
        with urlopen(req, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else None
    except HTTPError as exc:
        raw = exc.read().decode("utf-8")
        return exc.code, json.loads(raw) if raw else None


def _http_raw(base_url: str, path: str) -> tuple[int, bytes, str]:
    req = Request(f"{base_url}{path}", method="GET")
    try:
        with urlopen(req, timeout=10) as resp:
            return resp.status, resp.read(), resp.headers.get("Content-Type", "")
    except HTTPError as exc:
        return exc.code, exc.read(), exc.headers.get("Content-Type", "")


@pytest.fixture(scope="module")
def live_server_env(tmp_path_factory):
    """Boot an ephemeral HTTP server loaded with all 9 pure-API example sandboxes."""
    tmp_dir = tmp_path_factory.mktemp("ws_v3_srv")
    sdk = WorldSandboxSDK(tmp_dir / "examples.db")
    loaded = load_all_examples(sdk)
    assert len(loaded) == 9

    server = create_server(
        sdk,
        host="127.0.0.1",
        port=0,
        assets_dir=tmp_dir / "assets",
        quiet=True,
    )
    host, port = server.server_address
    base_url = f"http://{host}:{port}"
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    thread.start()
    try:
        yield {
            "sdk": sdk,
            "server": server,
            "base_url": base_url,
            "host": host,
            "port": port,
            "loaded": loaded,
        }
    finally:
        server.shutdown()
        server.server_close()
        sdk.close()


# ======================================================================
# 1. All 9 Examples E2E Verification + Zero-404 Plugin/Backdrop URLs
# ======================================================================


def test_all_9_examples_semantic_content_and_zero_404_urls(live_server_env) -> None:
    """Every one of the 9 examples builds rich domain data AND every referenced plugin_url/renderer_url returns HTTP 200."""
    sdk: WorldSandboxSDK = live_server_env["sdk"]
    base_url: str = live_server_env["base_url"]

    assert set(live_server_env["loaded"]) == set(EXAMPLE_BUILDERS.keys())

    checked_urls: set[str] = set()

    for sb_id in EXAMPLE_BUILDERS.keys():
        snap = sdk.get_snapshot(sb_id)
        scene = sdk.view_scene(sb_id)
        assert len(scene["nodes"]) >= 3, f"{sb_id}: expected >=3 scene nodes"
        assert isinstance(scene["distributed_footprints"], list)
        assert isinstance(scene["containment_edges"], list)
        assert isinstance(scene["active_relations"], list)

        # Collect every plugin_url & renderer_url referenced in visual_bindings, manifolds, or scene backdrop
        urls_to_check: set[str] = set()
        for vb in snap.get("visual_bindings", []):
            if vb.get("plugin_url"):
                urls_to_check.add(str(vb["plugin_url"]))
        for mf in snap.get("manifolds", []):
            bs = mf.get("backdrop_spec")
            if isinstance(bs, dict) and bs.get("renderer_url"):
                urls_to_check.add(str(bs["renderer_url"]))
        if isinstance(scene.get("backdrop"), dict) and scene["backdrop"].get("renderer_url"):
            urls_to_check.add(str(scene["backdrop"]["renderer_url"]))

        for url in sorted(urls_to_check):
            if url.startswith("/"):
                status, body, _ = _http_raw(base_url, url)
                assert status == 200, f"{sb_id} references URL '{url}' which returned HTTP {status}!"
                assert len(body) > 20
                checked_urls.add(url)

    assert len(checked_urls) >= 3, f"Expected >=3 plugin/backdrop URLs verified, got {checked_urls}"

    # Example-specific semantic checks matching each example's purpose
    # 1. single_town_mystery: claims + time-delayed knowledge + protagonist
    s1 = sdk.get_snapshot("single_town_mystery")
    assert len(s1["claims"]) >= 2

    # 2. earth_cesium_crisis: cesium backdrop + distributed footprints + provenance
    sc2 = sdk.view_scene("earth_cesium_crisis")
    assert sc2["backdrop"] and "cesium_earth" in str(sc2["backdrop"].get("renderer_url", ""))
    assert len(sc2["distributed_footprints"]) >= 1

    # 3. micro_to_cosmic: multiple scale frames + fractal symbolic collection
    s3 = sdk.get_snapshot("micro_to_cosmic")
    assert len(s3["scale_frames"]) >= 3
    assert len(s3["symbolic_collections"]) >= 1
    gen_id = s3["symbolic_collections"][0]["collection_id"]
    frac = sdk.unfold_fractal("micro_to_cosmic", generator_id=gen_id, depth=2)
    assert frac["receipt"]["status"] == "coinductive_streaming"
    assert len(frac["nodes"]) >= 2

    # 4. underground_cavern: negative strata + stratum slice
    sc4 = sdk.view_scene("underground_cavern")
    assert sc4["has_negative_strata"] is True
    sl4 = sdk.view_slice("underground_cavern", axis="stratum")
    assert any(st["stratum"] < 0 for st in sl4["strata"])

    # 5. flatland_and_realms: 2D manifold + conceptual zone
    s5 = sdk.get_snapshot("flatland_and_realms")
    assert any(m.get("dimensions") == 2 for m in s5["manifolds"])
    sc5 = sdk.view_scene("flatland_and_realms")
    assert len(sc5["zones"]["conceptual_ids"]) >= 1

    # 6. non_euclidean_4d: w_dimensions + w_sections + cycle_links or non-euclidean ratio
    sc6 = sdk.view_scene("non_euclidean_4d")
    assert sc6["has_w_dimensions"] is True
    sl6 = sdk.view_slice("non_euclidean_4d", axis="w", w_slice=0.0)
    assert len(sl6["w_sections"]) >= 1

    # 7. multiverse_timetravel: multiple branches + proper_time_ribbons
    mv7 = sdk.view_multiverse("multiverse_timetravel")
    assert len(mv7["branches"]) >= 2
    assert len(mv7["proper_time_ribbons"]) >= 1

    # 8. awakened_ontology: substrate_binding + negative_void container + read_events
    s8 = sdk.get_snapshot("awakened_ontology")
    assert any(e.get("substrate_binding") for e in s8["entities"])
    assert any(
        c.get("capability_type") == "Container" and (c.get("config") or {}).get("polarity") == "negative_void"
        for c in s8["capabilities"]
    )

    # 9. exotic_cosmology_stress: revisions + scars + redactions + bridges + laws
    s9 = sdk.get_snapshot("exotic_cosmology_stress")
    sc9 = sdk.view_scene("exotic_cosmology_stress")
    assert len(sc9["revisions"]) >= 2
    assert len(s9["scars"]) >= 1
    assert len(s9["redactions"]) >= 1
    assert len(s9["bridges"]) >= 1
    assert len(s9["law_bindings"]) >= 1


# ======================================================================
# 2. Live HTTP Server: All REST Endpoints, Aliases, Assets, Path Guard
# ======================================================================


def test_http_rest_endpoints_aliases_openapi_and_static_assets(live_server_env) -> None:
    """Test core REST endpoints, api_client.js aliases, OpenAPI schema, and static web assets."""
    base_url: str = live_server_env["base_url"]

    # Static frontend entry & JS modules return HTTP 200
    for path in (
        "/",
        "/styles.css",
        "/app.js",
        "/api_client.js",
        "/scene_engine.js",
        "/lens_manager.js",
        "/ui_workbench.js",
    ):
        st, body, _ = _http_raw(base_url, path)
        assert st == 200, f"Static path {path} returned {st}"
        assert len(body) > 50

    st, health = _http_json(base_url, "GET", "/api/health")
    assert st == 200 and health["status"] == "ok" and health["sandboxes"] >= 9

    st, openapi = _http_json(base_url, "GET", "/api/openapi.json")
    assert st == 200 and openapi["openapi"].startswith("3.") and "/api/sandboxes" in openapi["paths"]

    st, sb_list = _http_json(base_url, "GET", "/api/sandboxes")
    assert st == 200 and len(sb_list["sandboxes"]) >= 9

    # Test all orthogonal views + aliases on single_town_mystery & micro_to_cosmic
    sb_id = "single_town_mystery"
    st, snap = _http_json(base_url, "GET", f"/api/sandboxes/{sb_id}/snapshot")
    assert st == 200 and snap["sandbox_id"] == sb_id
    first_eid = snap["entities"][0]["entity_id"]

    st, regs = _http_json(base_url, "GET", f"/api/sandboxes/{sb_id}/registries")
    assert st == 200 and len(regs["registries"]) == 10

    st, sc1 = _http_json(base_url, "GET", f"/api/sandboxes/{sb_id}/view/scene")
    st2, sc2 = _http_json(base_url, "GET", f"/api/sandboxes/{sb_id}/view/containment")
    assert st == 200 and st2 == 200 and len(sc1["nodes"]) == len(sc2["nodes"])

    st, diff = _http_json(base_url, "GET", f"/api/sandboxes/{sb_id}/view/diff?t_from=0&t_to=5")
    assert st == 200 and isinstance(diff["transitions"], list)

    st, mv = _http_json(base_url, "GET", "/api/sandboxes/multiverse_timetravel/view/multiverse")
    assert st == 200 and len(mv["branches"]) >= 2

    st, sl = _http_json(base_url, "GET", "/api/sandboxes/underground_cavern/view/slice?axis=stratum")
    assert st == 200 and len(sl["strata"]) >= 1

    st, ent_v = _http_json(base_url, "GET", f"/api/sandboxes/{sb_id}/view/entity/{first_eid}")
    st2, prot_v = _http_json(base_url, "GET", f"/api/sandboxes/{sb_id}/view/protagonist/{first_eid}")
    assert st == 200 and st2 == 200 and ent_v["entity"]["id"] == prot_v["entity"]["id"] == first_eid

    st, fac = _http_json(base_url, "GET", "/api/sandboxes/earth_cesium_crisis/view/factions")
    assert st == 200 and isinstance(fac["groups"], list)

    st, plugs = _http_json(base_url, "GET", f"/api/sandboxes/{sb_id}/plugins")
    assert st == 200 and "mounted" in plugs

    # Writer brief & feasibility endpoints
    st, brief = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{sb_id}/writer/brief",
        {"observer_id": "omniscient", "t": None, "revision_id": None},
    )
    assert st == 200 and "prompt_text" in brief

    st, feas = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{sb_id}/writer/feasibility",
        {"observer_id": "omniscient", "t": 1.0, "proposed_commands": []},
    )
    assert st == 200 and feas["feasible"] is True

    # Write gateway create -> rehearse -> commit -> export -> import
    st, created = _http_json(base_url, "POST", "/api/sandboxes", {"sandbox_id": "http_live_sb", "title": "Live HTTP Test"})
    assert st == 201

    st, reh = _http_json(
        base_url,
        "POST",
        "/api/sandboxes/http_live_sb/rehearse",
        {"commands": [{"command_type": "upsert_entity", "payload": {"entity_id": "n1", "name": "Node 1"}}]},
    )
    assert st == 200 and reh["ok"] is True

    st, com = _http_json(
        base_url,
        "POST",
        "/api/sandboxes/http_live_sb/commands",
        {"commands": [{"command_type": "upsert_entity", "payload": {"entity_id": "n1", "name": "Node 1"}}]},
    )
    assert st == 200 and com["committed"] is True

    st, exp = _http_json(base_url, "GET", "/api/sandboxes/http_live_sb/export")
    assert st == 200 and exp["format"] == "world_sandbox_v3_portable"

    st, imp = _http_json(base_url, "POST", "/api/sandboxes/import", {"payload": exp, "target_sandbox_id": "http_live_clone"})
    assert st == 201 and imp["sandbox_id"] == "http_live_clone"


def test_http_asset_upload_fetch_and_path_traversal_guard(live_server_env) -> None:
    """Verify asset upload + GET fetch AND path traversal protection (403/400/404)."""
    base_url: str = live_server_env["base_url"]
    host: str = live_server_env["host"]
    port: int = live_server_env["port"]

    payload_bytes = b"glTF-binary-test-payload-v3"
    st, up = _http_json(
        base_url,
        "POST",
        "/api/sandboxes/single_town_mystery/assets",
        {"filename": "marker.glb", "data_base64": base64.b64encode(payload_bytes).decode("ascii")},
    )
    assert st == 201
    asset_url = up["url"]
    assert asset_url.startswith("/assets/single_town_mystery/")

    st, fetched, mime = _http_raw(base_url, asset_url)
    assert st == 200
    assert fetched == payload_bytes
    assert "gltf" in mime

    # Path traversal attack via raw HTTP connection (preventing client-side URL normalization!)
    for bad_path in (
        "/assets/single_town_mystery/..%2F..%2Fpyproject.toml",
        "/optional_backdrops/..%2F..%2Fapi/server.py",
        "/..%2F..%2Fapi/server.py",
    ):
        conn = http.client.HTTPConnection(host, port, timeout=5)
        try:
            conn.request("GET", bad_path)
            resp = conn.getresponse()
            resp.read()
            assert resp.status in (400, 403, 404), f"Traversal path {bad_path} returned unsafe HTTP {resp.status}"
        finally:
            conn.close()


def test_nested_project_assets_metadata_and_enriched_projections(tmp_path: Path) -> None:
    """Verify nested /assets/{id}/{subpath}, sandbox.metadata persistence, per-root backdrop_spec, and enriched lens fields."""
    projects_dir = tmp_path / "projects"
    outer_file = projects_dir / "meta_proj" / "assets" / "plugins" / "outer_backdrop.js"
    inner_file = projects_dir / "meta_proj" / "assets" / "plugins" / "inner_backdrop.js"
    outer_file.parent.mkdir(parents=True, exist_ok=True)
    outer_file.write_text("export function createBackdrop() { return {}; }\n", encoding="utf-8")
    inner_file.write_text("export function createBackdrop() { return {}; }\n", encoding="utf-8")

    with WorldSandboxSDK(tmp_path / "meta.db") as sdk:
        sdk.create_sandbox(
            "meta_proj",
            title="Metadata & Enriched Projection Test",
            metadata={
                "backdrop_spec": {
                    "provider_id": "outer_backdrop",
                    "renderer_url": "/assets/meta_proj/plugins/outer_backdrop.js",
                    "params": {"preferred_theme": "dark"},
                },
                "camera_presets": [
                    {"id": "overview", "label": "Overview", "position": [0, 20, 30], "target": [0, 0, 0]}
                ],
            },
        )
        sdk.commit(
            "meta_proj",
            [
                {
                    "command_type": "upsert_entity",
                    "payload": {
                        "entity_id": "outer_hub",
                        "name": "Outer Hub",
                        "domain_id": "dom_outer",
                        "attrs": {
                            "short_label": "Hub",
                            "label_tier": "cosmic",
                            "backdrop_spec": {
                                "provider_id": "inner_backdrop",
                                "renderer_url": "/assets/meta_proj/plugins/inner_backdrop.js",
                            },
                        },
                    },
                },
                {
                    "command_type": "upsert_entity",
                    "payload": {"entity_id": "inner_leaf", "name": "Inner Leaf", "domain_id": "dom_outer"},
                },
                {
                    "command_type": "set_anchor",
                    "payload": {"anchor_id": "a_hub", "entity_id": "outer_hub", "coords": [0, 0, 0]},
                },
                {
                    "command_type": "set_anchor",
                    "payload": {"anchor_id": "a_leaf", "entity_id": "inner_leaf", "container_id": "outer_hub", "coords": [2, 0, 0]},
                },
                {
                    "command_type": "add_derived_domain",
                    "payload": {"domain_id": "dom_derived", "op": "intersection", "operands": ["outer_hub", "inner_leaf"]},
                },
                {
                    "command_type": "set_temporal_regime",
                    "payload": {"domain_id": "dom_outer", "regime": "atemporal"},
                },
                {
                    "command_type": "add_law_binding",
                    "payload": {
                        "law_binding_id": "lb_hub",
                        "source_handle_id": "outer_hub",
                        "scope_ref": "dom_outer",
                        "rule_profile_id": "generic_law",
                        "priority": 120,
                    },
                },
                {
                    "command_type": "add_edge",
                    "payload": {
                        "edge_id": "e_em",
                        "contract_id": "emanation",
                        "projection": "grounding",
                        "source_id": "outer_hub",
                        "target_id": "inner_leaf",
                    },
                },
            ],
        )

        # Verify snapshot.metadata persistence
        snap = sdk.get_snapshot("meta_proj")
        assert snap["metadata"]["backdrop_spec"]["provider_id"] == "outer_backdrop"
        assert len(snap["metadata"]["camera_presets"]) == 1

        # Verify root scene inherits sandbox metadata backdrop_spec & exposes attrs, presets, derived_domains, temporal_regimes
        root_scene = sdk.view_scene("meta_proj")
        assert root_scene["backdrop_spec"]["provider_id"] == "outer_backdrop"
        assert root_scene["backdrop"]["renderer_url"] == "/assets/meta_proj/plugins/outer_backdrop.js"
        assert len(root_scene["camera_presets"]) == 1
        assert len(root_scene["derived_domains"]) == 1
        assert len(root_scene["temporal_regimes"]) == 1
        hub_node = next(n for n in root_scene["nodes"] if n["id"] == "outer_hub")
        assert hub_node["attrs"]["short_label"] == "Hub"

        # Verify drilling into root_id switches backdrop_spec to that container's attrs.backdrop_spec!
        drilled_scene = sdk.view_scene("meta_proj", root_id="outer_hub")
        assert drilled_scene["backdrop_spec"]["provider_id"] == "inner_backdrop"
        assert drilled_scene["backdrop_spec"]["renderer_url"] == "/assets/meta_proj/plugins/inner_backdrop.js"

        # Verify enriched project_entity_lens fields
        lens = sdk.view_entity("meta_proj", "outer_hub")
        assert len(lens["derived_domains"]) == 1
        assert lens["temporal_regime"]["regime"] == "atemporal"
        assert len(lens["law_bindings"]) == 1
        assert any(e["direction"] == "outgoing" and e["target_name"] == "Inner Leaf" for e in lens["related_edges"])
        assert lens["attrs"]["short_label"] == "Hub"
        assert any(ch["id"] == "inner_leaf" for ch in lens["nested_children"])

        # Verify live HTTP server serves nested /assets/{id}/plugins/*.js with JS MIME + rejects traversal
        srv = create_server(
            sdk,
            host="127.0.0.1",
            port=0,
            assets_dir=tmp_path / "assets_uploads",
            projects_dir=projects_dir,
            quiet=True,
        )
        host, port = srv.server_address
        base_url = f"http://{host}:{port}"
        th = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
        th.start()
        try:
            st, body, mime = _http_raw(base_url, "/assets/meta_proj/plugins/outer_backdrop.js")
            assert st == 200
            assert "javascript" in mime.lower()
            assert b"createBackdrop" in body

            conn = http.client.HTTPConnection(host, port, timeout=5)
            try:
                conn.request("GET", "/assets/meta_proj/plugins/..%2F..%2F..%2Fmeta.db")
                resp = conn.getresponse()
                resp.read()
                assert resp.status in (400, 403, 404)
            finally:
                conn.close()
        finally:
            srv.shutdown()
            srv.server_close()


# ======================================================================
# 3. Live SSE `/api/events` Delivery on Commit
# ======================================================================


def test_sse_live_commit_delivery(live_server_env) -> None:
    """Subscribe to GET /api/events?sandbox_id=...&max_events=1 and verify live commit event delivery."""
    base_url: str = live_server_env["base_url"]
    host: str = live_server_env["host"]
    port: int = live_server_env["port"]

    _http_json(base_url, "POST", "/api/sandboxes", {"sandbox_id": "sse_live_sb", "title": "SSE Test", "exist_ok": True})

    received_chunks: list[str] = []
    connected = threading.Event()
    err_holder: list[BaseException] = []

    def _reader() -> None:
        conn = http.client.HTTPConnection(host, port, timeout=8)
        try:
            conn.request("GET", "/api/events?sandbox_id=sse_live_sb&max_events=1&heartbeat_seconds=5")
            resp = conn.getresponse()
            assert resp.status == 200
            assert "text/event-stream" in (resp.getheader("Content-Type") or "")
            connected.set()
            body = resp.read().decode("utf-8", errors="replace")
            received_chunks.append(body)
        except BaseException as exc:  # pragma: no cover
            err_holder.append(exc)
            connected.set()
        finally:
            conn.close()

    t = threading.Thread(target=_reader, daemon=True)
    t.start()
    assert connected.wait(timeout=5), "SSE connection did not open in time"
    time.sleep(0.15)

    st, res = _http_json(
        base_url,
        "POST",
        "/api/sandboxes/sse_live_sb/commands",
        {"commands": [{"command_type": "upsert_entity", "payload": {"entity_id": "sse_node", "name": "SSE Beacon"}}]},
    )
    assert st == 200 and res["committed"] is True

    t.join(timeout=6)
    assert not err_holder, f"SSE reader error: {err_holder}"
    stream_text = "".join(received_chunks)
    assert "event: commit" in stream_text
    assert "sse_live_sb" in stream_text


# ======================================================================
# 4. MCP JSON-RPC Adapter (initialize, tools/list, tools/call)
# ======================================================================


def test_mcp_jsonrpc_initialize_tools_list_and_call() -> None:
    """Verify MCPServerAdapter handles initialize, tools/list, and tools/call end-to-end."""
    with WorldSandboxSDK(":memory:") as sdk:
        adapter = MCPServerAdapter(sdk)

        init_resp = adapter.handle_message({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        assert init_resp is not None
        assert init_resp["result"]["serverInfo"]["name"] == "world-sandbox-v3"

        list_resp = adapter.handle_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        tools = list_resp["result"]["tools"]
        tool_names = {t["name"] for t in tools}
        assert {"sandbox_create", "sandbox_commit_commands", "sandbox_view_scene", "sandbox_compile_writing_brief"}.issubset(tool_names)

        # Create sandbox + commit entity + view_scene via tools/call
        c_resp = adapter.handle_message(
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {"name": "sandbox_create", "arguments": {"sandbox_id": "mcp_sb", "title": "MCP Test"}},
            }
        )
        assert c_resp["result"]["isError"] is False

        com_resp = adapter.handle_message(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "sandbox_commit_commands",
                    "arguments": {
                        "sandbox_id": "mcp_sb",
                        "commands": [{"command_type": "upsert_entity", "payload": {"entity_id": "m1", "name": "MCP Entity"}}],
                    },
                },
            }
        )
        assert com_resp["result"]["isError"] is False
        assert com_resp["result"]["structuredContent"]["committed"] is True

        view_resp = adapter.handle_message(
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {"name": "sandbox_view_scene", "arguments": {"sandbox_id": "mcp_sb"}},
            }
        )
        assert view_resp["result"]["isError"] is False
        assert len(view_resp["result"]["structuredContent"]["nodes"]) == 1


# ======================================================================
# 5. HTTP Performance, Security, SSE Headers, OpenAPI 3.1, MCP UTF-8 & Rollback Plugin Sync
# ======================================================================


def test_http_gzip_etag_head_favicon_sse_headers_and_openapi(live_server_env, monkeypatch) -> None:
    """Verify gzip + Vary, ETag/304, HEAD without read_bytes, /favicon.ico 204, SSE headers, and OpenAPI 3.1."""
    import gzip

    host: str = live_server_env["host"]
    port: int = live_server_env["port"]
    base_url: str = live_server_env["base_url"]

    # 1. Plain GET vs gzip GET + ETag
    st_plain, raw_plain, _ = _http_raw(base_url, "/app.js")
    assert st_plain == 200 and len(raw_plain) > 100

    conn = http.client.HTTPConnection(host, port, timeout=5)
    try:
        conn.request("GET", "/app.js", headers={"Accept-Encoding": "gzip"})
        resp = conn.getresponse()
        gz_body = resp.read()
        assert resp.status == 200
        assert resp.getheader("Content-Encoding") == "gzip"
        assert "Accept-Encoding" in (resp.getheader("Vary") or "")
        etag = resp.getheader("ETag")
        assert etag
        assert gzip.decompress(gz_body) == raw_plain

        # 2. If-None-Match -> 304 Not Modified
        conn.request("GET", "/app.js", headers={"If-None-Match": etag})
        resp304 = conn.getresponse()
        body304 = resp304.read()
        assert resp304.status == 304
        assert body304 == b""
    finally:
        conn.close()

    # 3. HEAD request must NOT call Path.read_bytes()
    read_called = []
    orig_read_bytes = Path.read_bytes

    def _spy_read_bytes(self: Path, *args: Any, **kwargs: Any) -> bytes:
        if self.name == "app.js":
            read_called.append(str(self))
        return orig_read_bytes(self, *args, **kwargs)

    monkeypatch.setattr(Path, "read_bytes", _spy_read_bytes)
    conn = http.client.HTTPConnection(host, port, timeout=5)
    try:
        conn.request("HEAD", "/app.js", headers={"Accept-Encoding": "gzip"})
        resp_head = conn.getresponse()
        head_body = resp_head.read()
        assert resp_head.status == 200
        assert head_body == b""
        assert int(resp_head.getheader("Content-Length") or "0") == len(raw_plain)
        assert resp_head.getheader("ETag")
        assert read_called == [], f"HEAD should not read full file bytes, got {read_called}"

        # 4. /favicon.ico returns 204 (or 200), never 404
        conn.request("GET", "/favicon.ico")
        resp_fav = conn.getresponse()
        resp_fav.read()
        assert resp_fav.status in (200, 204)

        # 5. HEAD /api/events includes Content-Length: 0
        conn.request("HEAD", "/api/events")
        resp_ev_head = conn.getresponse()
        resp_ev_head.read()
        assert resp_ev_head.status == 200
        assert resp_ev_head.getheader("Content-Length") == "0"

        # 6. GET /api/events sends Connection: close consistent with close_connection = True
        conn.request("GET", "/api/events?sandbox_id=single_town_mystery&max_events=0")
        resp_ev_get = conn.getresponse()
        resp_ev_get.read()
        assert resp_ev_get.status == 200
        assert (resp_ev_get.getheader("Connection") or "").lower() == "close"
    finally:
        conn.close()

    # 7. OpenAPI 3.1 schema completeness
    st, openapi = _http_json(base_url, "GET", "/api/openapi.json")
    assert st == 200
    assert "/api/sandboxes/{sandbox_id}" in openapi["paths"]
    assert "get" in openapi["paths"]["/api/sandboxes/{sandbox_id}"]
    assert "/optional_backdrops/{subpath}" in openapi["paths"]
    assert "get" in openapi["paths"]["/optional_backdrops/{subpath}"]
    for route_path, methods in openapi["paths"].items():
        for method, op in methods.items():
            assert isinstance(op.get("responses"), dict) and len(op["responses"]) >= 1, (
                f"OpenAPI operation {method.upper()} {route_path} missing standard responses"
            )


def test_asset_upload_security_limits_nosniff_and_chinese_sandbox_id(live_server_env) -> None:
    """Verify 25MB 413 limit, blocked script extensions 400, nosniff header, and non-ASCII sandbox_id hashing."""
    from urllib.parse import quote

    base_url: str = live_server_env["base_url"]
    host: str = live_server_env["host"]
    port: int = live_server_env["port"]

    # 1. Blocked executable script extensions return 400
    for bad_name in ("evil.html", "evil.htm", "evil.svg", "evil.js", "evil.mjs"):
        st, err = _http_json(
            base_url,
            "POST",
            "/api/sandboxes/single_town_mystery/assets",
            {"filename": bad_name, "data_base64": base64.b64encode(b"<script>alert(1)</script>").decode("ascii")},
        )
        assert st == 400, f"Expected 400 for {bad_name}, got {st}: {err}"

    # 2. Content-Length > 25 MB returns 413 without reading oversized body
    conn = http.client.HTTPConnection(host, port, timeout=5)
    try:
        over_limit = 25 * 1024 * 1024 + 1024
        conn.putrequest("POST", "/api/sandboxes/single_town_mystery/assets")
        conn.putheader("Content-Type", "application/octet-stream")
        conn.putheader("X-Filename", "huge.glb")
        conn.putheader("Content-Length", str(over_limit))
        conn.endheaders()
        resp = conn.getresponse()
        resp.read()
        assert resp.status == 413
    finally:
        conn.close()

    # 3. Pure Chinese sandbox_ids do NOT collide to 'sandbox' and serve with X-Content-Type-Options: nosniff
    st1, up1 = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{quote('长安城')}/assets",
        {"filename": "map.png", "data_base64": base64.b64encode(b"PNG-CHANGAN").decode("ascii")},
    )
    st2, up2 = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{quote('洛阳城')}/assets",
        {"filename": "map.png", "data_base64": base64.b64encode(b"PNG-LUOYANG").decode("ascii")},
    )
    assert st1 == 201 and st2 == 201
    assert up1["url"] != up2["url"]

    conn = http.client.HTTPConnection(host, port, timeout=5)
    try:
        conn.request("GET", up1["url"])
        r1 = conn.getresponse()
        b1 = r1.read()
        assert r1.status == 200
        assert r1.getheader("X-Content-Type-Options") == "nosniff"
        assert b1 == b"PNG-CHANGAN"

        conn.request("GET", up2["url"])
        r2 = conn.getresponse()
        b2 = r2.read()
        assert r2.status == 200
        assert r2.getheader("X-Content-Type-Options") == "nosniff"
        assert b2 == b"PNG-LUOYANG"
    finally:
        conn.close()


def test_mcp_stdio_chinese_utf8_framing_null_params_and_new_tools() -> None:
    """Verify MCP stdio handles multi-byte UTF-8 Chinese Content-Length framing, invalid headers, null params, and all new tools."""
    import io

    def _frame(obj: dict[str, Any]) -> bytes:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        return f"Content-Length: {len(body)}\r\n\r\n".encode("ascii") + body

    def _parse_frames(raw: bytes) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        idx = 0
        while idx < len(raw):
            sep = raw.find(b"\r\n\r\n", idx)
            assert sep != -1, f"Missing header separator in {raw[idx:]!r}"
            hdr = raw[idx:sep].decode("ascii")
            cl = int(hdr.split(":", 1)[1].strip())
            start = sep + 4
            payload = raw[start : start + cl]
            assert len(payload) == cl
            out.append(json.loads(payload.decode("utf-8")))
            idx = start + cl
        return out

    with WorldSandboxSDK(":memory:") as sdk:
        adapter = MCPServerAdapter(sdk)

        # 1. Binary stream with Chinese UTF-8 payload + invalid Content-Length recovery
        stream_bytes = (
            _frame(
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {
                        "name": "sandbox_create",
                        "arguments": {"sandbox_id": "长安城", "title": "大唐长安沙盒", "description": "中文描述测试"},
                    },
                }
            )
            + b"Content-Length: not_a_number\r\n\r\n"
            + _frame(
                {
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/call",
                    "params": {
                        "name": "sandbox_commit_commands",
                        "arguments": {
                            "sandbox_id": "长安城",
                            "commands": [
                                {
                                    "command_type": "upsert_entity",
                                    "payload": {"entity_id": "li_bai", "name": "诗仙李白"},
                                }
                            ],
                        },
                    },
                }
            )
        )
        in_bin = io.BytesIO(stream_bytes)
        out_bin = io.BytesIO()
        adapter.serve_stdio(in_stream=in_bin, out_stream=out_bin)
        replies = _parse_frames(out_bin.getvalue())
        assert len(replies) == 3
        assert replies[0]["id"] == 1 and replies[0]["result"]["isError"] is False
        assert replies[1]["error"]["code"] == -32700
        assert replies[2]["id"] == 2 and replies[2]["result"]["structuredContent"]["committed"] is True

        # 2. TextIOWrapper over BytesIO (mimicking real sys.stdin/sys.stdout) with Chinese UTF-8
        text_in = io.TextIOWrapper(
            io.BytesIO(
                _frame(
                    {
                        "jsonrpc": "2.0",
                        "id": 3,
                        "method": "tools/call",
                        "params": {
                            "name": "sandbox_search",
                            "arguments": {"sandbox_id": "长安城", "query": "李白", "limit": None},
                        },
                    }
                )
            ),
            encoding="utf-8",
        )
        raw_out_buf = io.BytesIO()
        text_out = io.TextIOWrapper(raw_out_buf, encoding="utf-8")
        adapter.serve_stdio(in_stream=text_in, out_stream=text_out)
        text_out.flush()
        replies_text = _parse_frames(raw_out_buf.getvalue())
        assert len(replies_text) == 1
        assert replies_text[0]["result"]["isError"] is False

        # 3. Explicit null params do not trigger TypeError
        sl_resp = adapter.handle_message(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "sandbox_view_slice", "arguments": {"sandbox_id": "长安城", "w_slice": None}},
            }
        )
        assert sl_resp["result"]["isError"] is False

        # 4. Verify all 8 newly added tools & new parameters
        tool_map = {t["name"]: t for t in adapter.list_tools()}
        expected_new = {
            "sandbox_view_provenance",
            "sandbox_view_order",
            "sandbox_propose_chapter_delta",
            "sandbox_import",
            "sandbox_create_checkpoint",
            "sandbox_list_checkpoints",
            "sandbox_rollback_to_snapshot",
            "sandbox_list_plugins",
        }
        assert expected_new.issubset(tool_map.keys())
        assert "pov_observer_id" in tool_map["sandbox_compile_writing_brief"]["inputSchema"]["properties"]
        assert "target_container_id" in tool_map["sandbox_compile_writing_brief"]["inputSchema"]["properties"]
        assert "branch_id" in tool_map["sandbox_upsert_chapter"]["inputSchema"]["properties"]
        assert "revision_id" in tool_map["sandbox_upsert_chapter"]["inputSchema"]["properties"]

        # Exercise newly added tools end-to-end
        assert adapter.call_tool("sandbox_view_provenance", {"sandbox_id": "长安城", "entity_id": "li_bai"})
        assert adapter.call_tool("sandbox_view_order", {"sandbox_id": "长安城", "start": None, "end": None, "samples": None})
        chk = adapter.call_tool("sandbox_create_checkpoint", {"sandbox_id": "长安城", "label": "cp1"})
        assert chk["checkpoint_id"]
        chks = adapter.call_tool("sandbox_list_checkpoints", {"sandbox_id": "长安城"})
        assert len(chks["checkpoints"]) >= 1
        assert "mounted" in adapter.call_tool("sandbox_list_plugins", {"sandbox_id": "长安城"})
        delta = adapter.call_tool(
            "sandbox_propose_chapter_delta",
            {"sandbox_id": "长安城", "chapter_id": "ch1", "summary_commands": []},
        )
        assert "commands" in delta
        exported = adapter.call_tool("sandbox_export", {"sandbox_id": "长安城"})
        imported = adapter.call_tool("sandbox_import", {"payload": exported, "target_sandbox_id": "长安城_副本"})
        assert imported["sandbox_id"] == "长安城_副本"
        rb = adapter.call_tool("sandbox_rollback_to_snapshot", {"sandbox_id": "长安城", "checkpoint_id": chk["checkpoint_id"]})
        assert rb["sandbox_id"] == "长安城"


def test_rollback_syncs_plugin_loader_and_broadcasts_plugin_changed() -> None:
    """Verify rollback_to_snapshot acquires lock, syncs plugin_loader state (unmount/remount), and broadcasts plugin_changed."""
    with WorldSandboxSDK(":memory:") as sdk:
        sid = "rb_plugin_sb"
        sdk.create_sandbox(sid, title="Rollback Plugin Sync")
        avail = sdk.list_plugins(sid)["available"]
        assert avail, "Expected at least one catalog plugin available"
        pid = avail[0]["plugin_id"]

        cp_before = sdk.create_checkpoint(sid, label="before_mount")
        mount_res = sdk.mount_plugin(sid, pid)
        assert mount_res["committed"] is True
        assert pid in sdk.plugin_loader.active_plugin_ids(sandbox_id=sid)
        cp_after = sdk.create_checkpoint(sid, label="after_mount")

        sub = sdk.sse_hub.subscribe(sid)
        try:
            # Rollback to before mount -> plugin_loader must unmount pid and publish plugin_changed
            sdk.rollback_to_snapshot(sid, cp_before["checkpoint_id"], reason="undo_mount")
            assert pid not in sdk.plugin_loader.active_plugin_ids(sandbox_id=sid)

            events_1 = list(sub.iter_sse(heartbeat_seconds=0.05, max_events=2))
            joined_1 = "".join(events_1)
            assert "event: plugin_changed" in joined_1
            assert pid in joined_1
            assert '"action": "unmounted"' in joined_1 or '"action":"unmounted"' in joined_1

            # Rollback to after mount -> plugin_loader must remount pid and publish plugin_changed
            sdk.rollback_to_snapshot(sid, cp_after["checkpoint_id"], reason="redo_mount")
            assert pid in sdk.plugin_loader.active_plugin_ids(sandbox_id=sid)

            events_2 = list(sub.iter_sse(heartbeat_seconds=0.05, max_events=2))
            joined_2 = "".join(events_2)
            assert "event: plugin_changed" in joined_2
            assert pid in joined_2
            assert '"action": "mounted"' in joined_2 or '"action":"mounted"' in joined_2
        finally:
            sub.close()


# ======================================================================
# 6. Subpackage 4 Security & Interface Hardening Tests
# ======================================================================


def test_http_blocks_trusted_plugins_and_executable_uploads_by_default(live_server_env, tmp_path: Path) -> None:
    """Verify HTTP forbids trusted=True / allowed_roots by default (403), blocks executable uploads, and rejects bad base64."""
    base_url: str = live_server_env["base_url"]
    sb_id = "rce_guard_sb"
    st, _ = _http_json(base_url, "POST", "/api/sandboxes", {"sandbox_id": sb_id, "exist_ok": True})
    assert st == 201

    # 1. POST /plugins/mount with trusted=True or allowed_roots -> 403
    st, err = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{sb_id}/plugins/mount",
        {"source": "/tmp/evil.py", "trusted": True},
    )
    assert st == 403, f"Expected 403 for trusted=True on /plugins/mount, got {st}: {err}"

    st, err = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{sb_id}/plugins/mount",
        {"plugin_id": "demo", "allowed_roots": ["/tmp"]},
    )
    assert st == 403, f"Expected 403 for allowed_roots on /plugins/mount, got {st}: {err}"

    # 2. POST /commands (direct & nested in batch) with mount_plugin trusted=True or allowed_roots -> 403
    st, err = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{sb_id}/commands",
        {
            "commands": [
                {
                    "command_type": "mount_plugin",
                    "payload": {"source": "/tmp/evil.py", "trusted": True},
                }
            ]
        },
    )
    assert st == 403, f"Expected 403 for trusted=True on /commands, got {st}: {err}"

    st, err = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{sb_id}/commands",
        {
            "commands": [
                {
                    "command_type": "batch",
                    "payload": {
                        "commands": [
                            {
                                "command_type": "mount_plugin",
                                "payload": {"plugin_id": "demo", "allowed_roots": ["/"]},
                            }
                        ]
                    },
                }
            ]
        },
    )
    assert st == 403, f"Expected 403 for nested batch allowed_roots on /commands, got {st}: {err}"

    # 3. Newly blocked executable/script upload extensions -> 400
    for ext in (".py", ".pyc", ".pyd", ".dll", ".exe", ".bat", ".ps1", ".sh"):
        st, err = _http_json(
            base_url,
            "POST",
            f"/api/sandboxes/{sb_id}/assets",
            {
                "filename": f"payload{ext}",
                "data_base64": base64.b64encode(b"binary-content").decode("ascii"),
            },
        )
        assert st == 400, f"Expected 400 for blocked extension {ext}, got {st}: {err}"

    # 4. Invalid base64 asset payload -> 400
    st, err = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{sb_id}/assets",
        {"filename": "bad.png", "data_base64": "!!!not-valid-base64!!!"},
    )
    assert st == 400, f"Expected 400 for invalid base64, got {st}: {err}"

    # 5. Server explicitly configured with allow_trusted_http_plugins=True does NOT return 403
    with WorldSandboxSDK(":memory:") as trusted_sdk:
        trusted_sdk.create_sandbox("trusted_srv_sb")
        srv = create_server(
            trusted_sdk,
            host="127.0.0.1",
            port=0,
            assets_dir=tmp_path / "trusted_assets",
            quiet=True,
            allow_trusted_http_plugins=True,
        )
        t_host, t_port = srv.server_address
        t_base = f"http://{t_host}:{t_port}"
        th = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
        th.start()
        try:
            st, _ = _http_json(
                t_base,
                "POST",
                "/api/sandboxes/trusted_srv_sb/plugins/mount",
                {"source": str(tmp_path / "nonexistent.py"), "trusted": True},
            )
            assert st != 403, "Expected allow_trusted_http_plugins=True to bypass HTTP 403 guard"
        finally:
            srv.shutdown()
            srv.server_close()


def test_http_strict_json_nan_deep_nesting_and_malformed_commands(live_server_env) -> None:
    """Verify HTTP rejects NaN/Infinity, survives deep nesting without 500, enforces 25MB JSON cap, and validates commands."""
    host: str = live_server_env["host"]
    port: int = live_server_env["port"]
    base_url: str = live_server_env["base_url"]

    def _raw_post(path: str, raw_body: bytes) -> tuple[int, Any]:
        conn = http.client.HTTPConnection(host, port, timeout=5)
        try:
            conn.request(
                "POST",
                path,
                body=raw_body,
                headers={"Content-Type": "application/json", "Content-Length": str(len(raw_body))},
            )
            resp = conn.getresponse()
            text = resp.read().decode("utf-8", errors="replace")
            return resp.status, json.loads(text) if text else None
        finally:
            conn.close()

    # 1. NaN / Infinity in JSON request body -> 400
    for bad_json in (b'{"sandbox_id": "nan_sb", "t": NaN}', b'{"sandbox_id": "inf_sb", "t": Infinity}'):
        st, err = _raw_post("/api/sandboxes", bad_json)
        assert st == 400, f"Expected 400 for {bad_json!r}, got {st}: {err}"

    # 2. NaN / Infinity in float query parameters -> 400
    for q in ("t=NaN", "t=Infinity", "t=-Infinity"):
        st, err = _http_json(base_url, "GET", f"/api/sandboxes/single_town_mystery/view/scene?{q}")
        assert st == 400, f"Expected 400 for query {q}, got {st}: {err}"

    # 3. Deeply nested JSON -> 400 (never 500)
    deep_payload = (b'{"a":' * 2500) + b"1" + (b"}" * 2500)
    st, err = _raw_post("/api/sandboxes/single_town_mystery/commands", deep_payload)
    assert st == 400, f"Expected 400 for deeply nested JSON, got {st}: {err}"

    # 4. Oversized JSON body > 25MB -> 413
    conn = http.client.HTTPConnection(host, port, timeout=5)
    try:
        conn.putrequest("POST", "/api/sandboxes/single_town_mystery/commands")
        conn.putheader("Content-Type", "application/json")
        conn.putheader("Content-Length", str(25 * 1024 * 1024 + 128))
        conn.endheaders()
        resp = conn.getresponse()
        resp.read()
        assert resp.status == 413
    finally:
        conn.close()

    # 5. Non-list commands or non-dict command items -> 400 (never 500)
    for bad_cmds in ({"commands": "not_a_list"}, {"commands": ["not_a_dict"]}, {"commands": [123]}):
        st, err = _http_json(base_url, "POST", "/api/sandboxes/single_town_mystery/commands", bad_cmds)
        assert st == 400, f"Expected 400 for {bad_cmds}, got {st}: {err}"


def test_http_and_mcp_zero_params_not_overwritten_and_view_param_forwarding(live_server_env, monkeypatch) -> None:
    """Verify depth=0/window_limit=0/samples=0 are preserved and provenance/factions/order forward new optional params."""
    base_url: str = live_server_env["base_url"]
    sdk: WorldSandboxSDK = live_server_env["sdk"]

    captured: dict[str, dict[str, Any]] = {}

    orig_unfold = sdk.unfold_fractal
    orig_order = sdk.view_order
    orig_prov = sdk.view_provenance
    orig_factions = sdk.view_factions

    def _spy_unfold(sandbox_id: str, **kwargs: Any) -> dict[str, Any]:
        captured["unfold"] = dict(kwargs)
        return orig_unfold(sandbox_id, **kwargs)

    def _spy_order(sandbox_id: str, **kwargs: Any) -> dict[str, Any]:
        captured["order"] = dict(kwargs)
        return orig_order(sandbox_id, **kwargs)

    def _spy_prov(sandbox_id: str, entity_id: str, **kwargs: Any) -> dict[str, Any]:
        captured["provenance"] = dict(kwargs)
        return orig_prov(sandbox_id, entity_id, **kwargs)

    def _spy_factions(sandbox_id: str, **kwargs: Any) -> dict[str, Any]:
        captured["factions"] = dict(kwargs)
        return orig_factions(sandbox_id, **kwargs)

    monkeypatch.setattr(sdk, "unfold_fractal", _spy_unfold)
    monkeypatch.setattr(sdk, "view_order", _spy_order)
    monkeypatch.setattr(sdk, "view_provenance", _spy_prov)
    monkeypatch.setattr(sdk, "view_factions", _spy_factions)

    s3 = sdk.get_snapshot("micro_to_cosmic")
    gen_id = s3["symbolic_collections"][0]["collection_id"]
    st, _ = _http_json(
        base_url,
        "GET",
        f"/api/sandboxes/micro_to_cosmic/view/fractal/unfold?generator_id={gen_id}&depth=0&window_limit=0",
    )
    assert st == 200
    assert captured["unfold"]["depth"] == 0
    assert captured["unfold"]["window_limit"] == 0

    st, _ = _http_json(
        base_url,
        "GET",
        "/api/sandboxes/single_town_mystery/view/order?samples=0&branch_id=main&revision_id=rev_0",
    )
    assert st == 200
    assert captured["order"]["samples"] == 0
    assert captured["order"]["branch_id"] == "main"
    assert captured["order"]["revision_id"] == "rev_0"

    s1 = sdk.get_snapshot("single_town_mystery")
    eid = s1["entities"][0]["entity_id"]
    st, _ = _http_json(
        base_url,
        "GET",
        f"/api/sandboxes/single_town_mystery/view/provenance/{eid}?branch_id=main&revision_id=rev_0&t=2.5",
    )
    assert st == 200
    assert captured["provenance"]["revision_id"] == "rev_0"
    assert captured["provenance"]["t"] == 2.5

    st, _ = _http_json(
        base_url,
        "GET",
        "/api/sandboxes/earth_cesium_crisis/view/factions?observer_id=agent_x",
    )
    assert st == 200
    assert captured["factions"]["observer_id"] == "agent_x"

    # Also verify MCP adapter forwards these optional parameters
    adapter = MCPServerAdapter(sdk)
    captured.clear()
    adapter.call_tool(
        "sandbox_view_provenance",
        {"sandbox_id": "single_town_mystery", "entity_id": eid, "branch_id": "main", "revision_id": "rev_1", "t": 3.0},
    )
    assert captured["provenance"]["revision_id"] == "rev_1"
    assert captured["provenance"]["t"] == 3.0

    adapter.call_tool(
        "sandbox_view_factions",
        {"sandbox_id": "earth_cesium_crisis", "observer_id": "observer_mcp"},
    )
    assert captured["factions"]["observer_id"] == "observer_mcp"

    adapter.call_tool(
        "sandbox_view_order",
        {"sandbox_id": "single_town_mystery", "samples": 0, "branch_id": "alt", "revision_id": "rev_2"},
    )
    assert captured["order"]["samples"] == 0
    assert captured["order"]["branch_id"] == "alt"
    assert captured["order"]["revision_id"] == "rev_2"


def test_mcp_stdio_survives_deep_nesting_non_dict_and_nan() -> None:
    """Verify MCP serve_stdio returns -32600 on RecursionError / non-dict JSON, -32700 on NaN/Infinity, and stays alive."""
    import io

    with WorldSandboxSDK(":memory:") as sdk:
        adapter = MCPServerAdapter(sdk)
        deep_line = ("[" * 2500) + "1" + ("]" * 2500)
        lines = "\n".join(
            [
                deep_line,
                "[1, 2, 3]",
                '{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":NaN}}',
                '{"jsonrpc":"2.0","id":2,"method":"ping","params":{"x":Infinity}}',
                '{"jsonrpc":"2.0","id":3,"method":"ping","params":{}}',
            ]
        ) + "\n"
        in_stream = io.StringIO(lines)
        out_stream = io.StringIO()
        adapter.serve_stdio(in_stream=in_stream, out_stream=out_stream)

        replies = [json.loads(line) for line in out_stream.getvalue().splitlines() if line.strip()]
        assert len(replies) == 5
        assert replies[0]["error"]["code"] == -32600
        assert replies[1]["error"]["code"] == -32600
        assert replies[2]["error"]["code"] == -32700
        assert replies[3]["error"]["code"] == -32700
        assert replies[4]["id"] == 3 and replies[4]["result"] == {}


def test_import_sandbox_reloads_plugins_and_rollback_handles_conflicting_plugins() -> None:
    """Verify import_sandbox restores active plugins & broadcasts plugin_changed, and rollback restores force_exempt conflicts."""
    from world_sandbox.runtime.plugin_loader import PluginBundle

    with WorldSandboxSDK(":memory:") as sdk:
        # 1. import_sandbox restores active plugins and broadcasts plugin_changed
        src_sb = "import_plugin_src"
        dst_sb = "import_plugin_dst"
        sdk.create_sandbox(src_sb, title="Import Plugin Source")
        avail = sdk.list_plugins(src_sb)["available"]
        assert avail
        pid = avail[0]["plugin_id"]
        assert sdk.mount_plugin(src_sb, pid)["committed"] is True
        exported = sdk.export_sandbox(src_sb)

        sub_dst = sdk.sse_hub.subscribe(dst_sb)
        try:
            imp = sdk.import_sandbox(exported, target_sandbox_id=dst_sb)
            assert imp["sandbox_id"] == dst_sb
            assert pid in sdk.plugin_loader.active_plugin_ids(sandbox_id=dst_sb)

            sse_events = list(sub_dst.iter_sse(heartbeat_seconds=0.05, max_events=2))
            joined = "".join(sse_events)
            assert "event: sandbox_created" in joined
            assert "event: plugin_changed" in joined
            assert pid in joined
        finally:
            sub_dst.close()

        # 2. rollback_to_snapshot restores force_exempt conflicting plugins without TraitConflictError
        rb_sb = "rb_conflict_plugins_sb"
        sdk.create_sandbox(rb_sb, title="Conflict Rollback Test")
        bundle_a = PluginBundle.from_dict(
            {
                "plugin_id": "conflict_alpha",
                "plugin_semver": "1.0.0",
                "traits": {"exclusive_group": "physics_engine"},
            }
        )
        bundle_b = PluginBundle.from_dict(
            {
                "plugin_id": "conflict_beta",
                "plugin_semver": "1.0.0",
                "traits": {"exclusive_group": "physics_engine"},
            }
        )
        sdk.register_plugin_in_catalog(bundle_a)
        sdk.register_plugin_in_catalog(bundle_b)

        assert sdk.mount_plugin(rb_sb, bundle_a)["committed"] is True
        # Without force_exempt, conflicting plugin is blocked
        assert sdk.mount_plugin(rb_sb, bundle_b)["committed"] is False
        # Mount conflicting plugin via force_exempt=True
        assert sdk.mount_plugin(rb_sb, bundle_b, force_exempt=True)["committed"] is True
        assert {"conflict_alpha", "conflict_beta"}.issubset(
            sdk.plugin_loader.active_plugin_ids(sandbox_id=rb_sb)
        )
        cp_both = sdk.create_checkpoint(rb_sb, label="both_conflicting_active")

        # Unmount both plugins
        assert sdk.unmount_plugin(rb_sb, "conflict_alpha")["committed"] is True
        assert sdk.unmount_plugin(rb_sb, "conflict_beta")["committed"] is True
        assert sdk.plugin_loader.active_plugin_ids(sandbox_id=rb_sb) == set()

        # Rollback to cp_both: must NOT raise TraitConflictError and must emit plugin_changed for both
        sub_rb = sdk.sse_hub.subscribe(rb_sb)
        try:
            sdk.rollback_to_snapshot(rb_sb, cp_both["checkpoint_id"], reason="restore_conflicts")
            active_after = sdk.plugin_loader.active_plugin_ids(sandbox_id=rb_sb)
            assert "conflict_alpha" in active_after
            assert "conflict_beta" in active_after

            rb_events = list(sub_rb.iter_sse(heartbeat_seconds=0.05, max_events=3))
            rb_joined = "".join(rb_events)
            assert "event: commit" in rb_joined
            assert "event: plugin_changed" in rb_joined
            assert "conflict_alpha" in rb_joined
            assert "conflict_beta" in rb_joined
        finally:
            sub_rb.close()
