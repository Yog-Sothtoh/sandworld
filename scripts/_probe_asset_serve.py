"""Check which file the server actually serves for the lake plate URL.

Starts the API server, requests the asset path the region spec references, and compares the
bytes with the local file so asset edits cannot be silently ignored.
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

PROJECT = Path(r"C:\download\sandworld-clean-v3")
PORT = 18871
LOCAL = PROJECT / ".world_sandbox_assets" / "nirn_unified" / "lake_rumare_integrated" / "rumare_integrated_albedo.webp"


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:16]


def main() -> int:
    proc = subprocess.Popen(
        [sys.executable, "-m", "world_sandbox.api.server", "--host", "127.0.0.1",
         "--port", str(PORT), "--db", "world_sandbox.db", "--quiet"],
        cwd=PROJECT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(60):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/sandboxes", timeout=1)
                break
            except Exception:
                time.sleep(0.5)
        bodies = {}
        for url in (
            "/assets/nirn_unified/lake_rumare_integrated/rumare_integrated_albedo.webp",
            "/assets/nirn_unified/provincial_4k/cyrodiil/albedo_4k.webp",
        ):
            try:
                resp = urllib.request.urlopen(f"http://127.0.0.1:{PORT}{url}", timeout=5)
                data = resp.read()
                bodies[url] = (resp.status, len(data), sha(data), resp.headers.get("Cache-Control"))
            except Exception as exc:  # noqa: BLE001
                bodies[url] = ("ERR", str(exc), None, None)
        print(json.dumps(bodies, indent=2, ensure_ascii=False))
        print("local lake sha:", sha(LOCAL.read_bytes()), LOCAL.stat().st_size)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
    return 0


if __name__ == "__main__":
    sys.exit(main())
