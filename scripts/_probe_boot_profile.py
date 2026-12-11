#!/usr/bin/env python3
"""Cold-boot CPU profiler for WorldSandbox V3.

The probe's own `--cpu-profile` only samples *after* the page is ready, so the 90 s cold start
never shows up. This boots the page with the CDP sampling profiler already running and ranks the
self-time hotspots of the whole load, which is where the page-load budget actually goes.

Usage:
    python scripts/_probe_boot_profile.py
    python scripts/_probe_boot_profile.py --seconds 120 --interval 500 --profile-dir .perf_profile
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import random
import shutil
import subprocess
import sys
import time
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

_spec = importlib.util.spec_from_file_location("perf_probe", PROJECT_ROOT / "scripts" / "perf_probe.py")
_pp = importlib.util.module_from_spec(_spec)
sys.modules["perf_probe"] = _pp
_spec.loader.exec_module(_pp)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="world_sandbox.db")
    ap.add_argument("--sandbox-id", default="nirn_unified")
    ap.add_argument("--width", type=int, default=1600)
    ap.add_argument("--height", type=int, default=900)
    ap.add_argument("--seconds", type=float, default=120.0, help="max wait for the engine to become ready")
    ap.add_argument("--interval", type=int, default=500, help="profiler sampling interval in microseconds")
    ap.add_argument("--profile-dir", default=".perf_profile")
    ap.add_argument("--fresh-profile", action="store_true")
    ap.add_argument("--out", default=None)
    args = ap.parse_args()

    browser = _pp.find_browser(None)
    server_port = random.randint(18700, 18890)
    cdp_port = random.randint(19200, 19390)

    profile_dir = str((PROJECT_ROOT / args.profile_dir).resolve()) if args.profile_dir else None
    if profile_dir:
        if args.fresh_profile:
            shutil.rmtree(profile_dir, ignore_errors=True)
        Path(profile_dir).mkdir(parents=True, exist_ok=True)
    else:
        import tempfile
        profile_dir = tempfile.mkdtemp(prefix="ws_boot_profile_")

    server = subprocess.Popen(
        [sys.executable, "-m", "world_sandbox.api.server", "--host", "127.0.0.1",
         "--port", str(server_port), "--db", args.db, "--quiet"],
        cwd=str(PROJECT_ROOT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    chrome = None
    try:
        _pp.wait_json(f"http://127.0.0.1:{server_port}/api/sandboxes")
        chrome = subprocess.Popen(
            [browser, "--headless=new", "--no-first-run", "--no-default-browser-check",
             "--disable-extensions", "--no-proxy-server", "--ignore-gpu-blocklist",
             "--enable-unsafe-swiftshader", "--disable-background-timer-throttling",
             "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
             "--hide-scrollbars", "--mute-audio", f"--user-data-dir={profile_dir}",
             f"--window-size={args.width},{args.height}",
             f"--remote-debugging-port={cdp_port}", "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        tabs = _pp.wait_json(f"http://127.0.0.1:{cdp_port}/json")
        ws_url = next(t["webSocketDebuggerUrl"] for t in tabs if t.get("type") == "page")
        cdp = _pp.SimpleCDP(ws_url, timeout=180)
        cdp.call("Page.enable")
        cdp.call("Runtime.enable")
        cdp.call("Profiler.enable")
        cdp.call("Profiler.setSamplingInterval", {"interval": args.interval})

        t0 = time.time()
        cdp.call("Profiler.start")
        cdp.call("Page.navigate", {"url": f"http://127.0.0.1:{server_port}/?sandbox_id={args.sandbox_id}"})

        ready_at = None
        deadline = t0 + args.seconds
        while time.time() < deadline:
            time.sleep(0.5)
            r = cdp.call("Runtime.evaluate", {
                "expression": "Boolean(window.__worldSandboxApp?.engine?._backdropInstance)",
                "returnByValue": True})
            if r.get("result", {}).get("value"):
                ready_at = time.time() - t0
                break

        profile = cdp.call("Profiler.stop").get("profile") or {}
        hotspots = _pp.summarize_cpu_profile(profile, top_n=25)
        print(f"[boot-profile] engine ready in {ready_at if ready_at else '>%.0fs' % args.seconds}")
        for h in hotspots:
            print(f"  {h['selfPct']:5.1f}%  {h['name'][:110]}")
            for caller in h["callers"][:2]:
                print(f"           <- {caller[:110]}")
        if args.out:
            Path(args.out).write_text(json.dumps({"readyAt": ready_at, "hotspots": hotspots},
                                                 ensure_ascii=False, indent=2), encoding="utf-8")
        return 0
    finally:
        if chrome:
            chrome.terminate()
        server.terminate()


if __name__ == "__main__":
    raise SystemExit(main())
