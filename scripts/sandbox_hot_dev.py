#!/usr/bin/env python3
"""Persistent headless Chromium WebGL2 hot-reload daemon for fast shader/render iteration."""
import argparse, base64, importlib.util, json, os, signal, subprocess, sys, time, urllib.request
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SESSION_FILE = Path("/tmp/ws_hot_session.json")
PROFILE_DIR = Path("/tmp/ws_hot_profile")
SHOT_DIR = Path("/working_dir/c_73c7b62d0297a770/artifacts/file_generation/ttl=63d/output")
CDP_PORT = 19222

sys.path.insert(0, str(PROJECT_ROOT / "scripts"))
_spec = importlib.util.spec_from_file_location("capture_webgl_views", PROJECT_ROOT / "scripts" / "capture_webgl_views.py")
_cap = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(_cap)
SimpleCDP = _cap.SimpleCDP

def _eval(cdp, expr):
    r = cdp.call("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
    if "exceptionDetails" in r:
        raise RuntimeError(str(r["exceptionDetails"]))
    return r.get("result", {}).get("value")

def cmd_start():
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    clean_env = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()}
    proc = subprocess.Popen(
        ["/usr/bin/chromium", "--headless=new", "--no-sandbox", "--disable-dev-shm-usage",
         "--allow-file-access-from-files", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
         "--use-gl=angle", "--use-angle=swiftshader", "--hide-scrollbars", "--mute-audio",
         f"--user-data-dir={PROFILE_DIR}", "--window-size=960,540",
         f"--remote-debugging-port={CDP_PORT}", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=clean_env,
        start_new_session=True,
    )
    tabs = None
    for _ in range(50):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{CDP_PORT}/json", timeout=2) as r:
                tabs = json.loads(r.read()); break
        except Exception: time.sleep(0.2)
    ws = next(t["webSocketDebuggerUrl"] for t in tabs if t.get("type") == "page")
    cdp = SimpleCDP(ws, timeout=90)
    cdp.call("Page.enable"); cdp.call("Runtime.enable")
    cdp.call("Emulation.setDeviceMetricsOverride", {"width": 960, "height": 540, "deviceScaleFactor": 1, "mobile": False})
    cdp.call("Page.navigate", {"url": "file:///tmp/route_a_hot_harness.html"})
    t0 = time.time()
    for _ in range(60):
        if _eval(cdp, "Boolean(window.__hotDaemonReady)"):
            break
        time.sleep(0.25)
    SESSION_FILE.write_text(json.dumps({"pid": proc.pid, "port": CDP_PORT, "ws": ws}))
    print(f"[hot-dev] Daemon UP (pid={proc.pid}, port={CDP_PORT}, cold init={time.time()-t0:.2f}s)")

def cmd_reload(targets, modes):
    sess = json.loads(SESSION_FILE.read_text())
    cdp = SimpleCDP(sess["ws"], timeout=60)
    t0 = time.time()
    if targets:
        res_hr = _eval(cdp, f"window.__hotReloadModules({json.dumps(targets)})")
        print(f"[hot-dev] Hot-reloaded {targets} in {time.time()-t0:.2f}s -> {res_hr}")
    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    for m in modes:
        ts = time.time()
        res_r = _eval(cdp, f"window.__renderShot({json.dumps(m)})")
        shot = cdp.call("Page.captureScreenshot", {"format": "png"})
        out_p = SHOT_DIR / f"hot_{m}.png"
        out_p.write_bytes(base64.b64decode(shot["data"]))
        print(f"[hot-dev] Shot {out_p.name} ({time.time()-ts:.2f}s) -> {res_r}")

def cmd_stop():
    if not SESSION_FILE.exists():
        print("[hot-dev] No active session")
        return
    sess = json.loads(SESSION_FILE.read_text())
    try:
        os.killpg(os.getpgid(sess["pid"]), signal.SIGTERM)
    except Exception:
        pass
    SESSION_FILE.unlink(missing_ok=True)
    print(f"[hot-dev] Daemon stopped (pid={sess['pid']})")

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["start", "reload", "stop"])
    ap.add_argument("--targets", default="surface", help="comma-separated: surface,void,orrery")
    ap.add_argument("--modes", default="planet_base", help="comma-separated: planet_base,orrery_mirror,w_phase_void")
    args = ap.parse_args()
    if args.action == "start": cmd_start()
    elif args.action == "reload":
        t = [x for x in args.targets.split(",") if x] if args.targets else []
        m = [x for x in args.modes.split(",") if x] if args.modes else []
        cmd_reload(t, m)
    elif args.action == "stop": cmd_stop()
