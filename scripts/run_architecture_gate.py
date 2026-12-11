#!/usr/bin/env python3
"""One-command full-stack architecture gate for WorldSandbox V3.

Usage:
    python3 scripts/run_architecture_gate.py
    python3 scripts/run_architecture_gate.py --browser
    python3 scripts/run_architecture_gate.py --refresh-manifest nirn_unified
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))


def run_pytest_suite() -> int:
    env = dict(os.environ)
    env["PYTHONPATH"] = str(PROJECT_ROOT)
    cmd = [sys.executable, "-m", "pytest", "-q", "tests/"]
    print(f"[GATE] Running: {' '.join(cmd)}")
    proc = subprocess.run(cmd, cwd=PROJECT_ROOT, env=env, check=False)
    return proc.returncode


def refresh_manifest(sandbox_id: str, include_sha256: bool = False) -> int:
    from world_sandbox.runtime.cartridge_manifest import (
        resolve_cartridge_dir,
        write_cartridge_manifest,
    )

    assets_dir = PROJECT_ROOT / ".world_sandbox_assets"
    projects_dir = PROJECT_ROOT / "projects"
    root = resolve_cartridge_dir(sandbox_id, assets_dir=assets_dir, projects_dir=projects_dir)
    if root is None:
        print(f"[ERROR] Cartridge directory not found for sandbox_id='{sandbox_id}'", file=sys.stderr)
        return 1
    out = write_cartridge_manifest(sandbox_id, root, include_sha256=include_sha256)
    print(f"[MANIFEST] Wrote {out}")
    return 0


def run_browser_smoke(db_path: Path) -> int:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("[SKIP] playwright not installed; skipping headless browser smoke test")
        return 0

    from world_sandbox.api.server import create_server

    server = create_server(
        host="127.0.0.1",
        port=0,
        db_path=db_path if db_path.is_file() else ":memory:",
        quiet=True,
    )
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    console_errors: list[str] = []
    page_errors: list[str] = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                ],
            )
            page = browser.new_page(viewport={"width": 960, "height": 540})
            page.on(
                "console",
                lambda msg: console_errors.append(msg.text)
                if msg.type == "error"
                else None,
            )
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.goto(f"http://127.0.0.1:{port}/", wait_until="domcontentloaded", timeout=30000)
            time.sleep(3.0)
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        server.sdk.close()

    if page_errors or console_errors:
        print(f"[FAIL] Browser smoke detected {len(page_errors)} pageerror(s), {len(console_errors)} console.error(s)")
        for e in page_errors:
            print("  [pageerror]", e)
        for e in console_errors:
            print("  [console.error]", e)
        return 1

    print("[PASS] Headless Chromium smoke test: 0 pageerror, 0 console.error")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="WorldSandbox V3 Architecture Gate")
    parser.add_argument("--browser", action="store_true", help="Also run headless Chromium zero-error smoke check")
    parser.add_argument("--db", default="world_sandbox.db", help="DB path for browser smoke check")
    parser.add_argument("--refresh-manifest", default=None, help="Regenerate cartridge.json for given sandbox_id")
    parser.add_argument("--sha256", action="store_true", help="Include SHA-256 hashes when refreshing manifest")
    args = parser.parse_args()

    if args.refresh_manifest:
        rc = refresh_manifest(args.refresh_manifest, include_sha256=args.sha256)
        if rc != 0:
            return rc

    rc = run_pytest_suite()
    if rc != 0:
        return rc

    if args.browser:
        rc = run_browser_smoke(PROJECT_ROOT / args.db)
        if rc != 0:
            return rc

    print("[ALL GATES PASSED]")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
