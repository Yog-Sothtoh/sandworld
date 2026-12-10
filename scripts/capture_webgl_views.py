"""
Reusable Headless Chromium WebGL Screenshot Tool (WorldSandbox V3)
------------------------------------------------------------------
Captures live 3D WebGL views of the running WorldSandbox V3 engine using
Chromium + SwiftShader + CDP via `--no-proxy-server` and
`--host-resolver-rules="MAP local.worldsandbox 127.0.0.1"`.

Usage:
    python3 scripts/capture_webgl_views.py <output_dir> [prefix]
"""

import base64
import json
import os
import random
import socket
import struct
import subprocess
import sys
import time
import urllib.request


class SimpleCDP:
    def __init__(self, ws_url, timeout=75):
        rest = ws_url[5:]
        hp, path = rest.split("/", 1)
        h, p = hp.split(":")
        self.sock = socket.create_connection((h, int(p)), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall(
            (
                f"GET /{path} HTTP/1.1\r\nHost: {hp}\r\n"
                f"Upgrade: websocket\r\nConnection: Upgrade\r\n"
                f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
            ).encode()
        )
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.sock.recv(4096)
        self.msg_id = 0

    def _send(self, text):
        p = text.encode("utf-8")
        mk = os.urandom(4)
        hd = bytearray([0x81])
        n = len(p)
        if n < 126:
            hd.append(0x80 | n)
        elif n < 65536:
            hd.append(0x80 | 126)
            hd.extend(struct.pack("!H", n))
        else:
            hd.append(0x80 | 127)
            hd.extend(struct.pack("!Q", n))
        hd.extend(mk)
        self.sock.sendall(bytes(hd) + bytes(b ^ mk[i % 4] for i, b in enumerate(p)))

    def _rx(self, n):
        o = bytearray()
        while len(o) < n:
            c = self.sock.recv(n - len(o))
            if not c:
                raise EOFError("WebSocket closed")
            o.extend(c)
        return bytes(o)

    def _recv(self):
        while True:
            b1, b2 = self._rx(2)
            op = b1 & 0x0F
            m = (b2 & 0x80) != 0
            ln = b2 & 0x7F
            if ln == 126:
                ln = struct.unpack("!H", self._rx(2))[0]
            elif ln == 127:
                ln = struct.unpack("!Q", self._rx(8))[0]
            mk = self._rx(4) if m else b""
            d = self._rx(ln)
            if m:
                d = bytes(b ^ mk[i % 4] for i, b in enumerate(d))
            if op == 0x8:
                raise EOFError("Close frame")
            if op == 0x9:
                continue
            if op == 0x1:
                return d.decode("utf-8", "replace")

    def call(self, method, params=None):
        self.msg_id += 1
        cid = self.msg_id
        self._send(json.dumps({"id": cid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self._recv())
            if msg.get("id") == cid:
                if "error" in msg:
                    raise RuntimeError(str(msg["error"]))
                return msg.get("result", {})

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass


def capture_views(out_dir, prefix="webgl", width=960, height=540):
    os.makedirs(out_dir, exist_ok=True)
    port = random.randint(18800, 18990)
    cdp_port = random.randint(19300, 19490)
    server = subprocess.Popen(
        [
            "python3",
            "-m",
            "world_sandbox.api.server",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--db",
            "world_sandbox.db",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    chrome = None
    saved = []
    try:
        for _ in range(30):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/api/sandboxes", timeout=1).read()
                break
            except Exception:
                time.sleep(0.25)

        chrome = subprocess.Popen(
            [
                "chromium",
                "--headless=new",
                "--no-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu-sandbox",
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-webgl",
                "--ignore-gpu-blocklist",
                "--disable-extensions",
                "--no-proxy-server",
                "--host-resolver-rules=MAP local.worldsandbox 127.0.0.1",
                f"--window-size={width},{height}",
                f"--remote-debugging-port={cdp_port}",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        ws_url = None
        for _ in range(30):
            try:
                tabs = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json", timeout=1).read())
                ws_url = next(
                    (t["webSocketDebuggerUrl"] for t in tabs if t.get("type") == "page" and t.get("webSocketDebuggerUrl")),
                    None,
                )
                if ws_url:
                    break
            except Exception:
                time.sleep(0.25)
        if not ws_url:
            raise RuntimeError("Failed to connect to Chromium CDP")

        cdp = SimpleCDP(ws_url, timeout=75)
        cdp.call("Page.enable")
        cdp.call(
            "Emulation.setDeviceMetricsOverride",
            {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": False},
        )
        cdp.call("Page.navigate", {"url": f"http://local.worldsandbox:{port}/?sandbox_id=nirn_unified"})

        for _ in range(60):
            time.sleep(0.5)
            r = cdp.call(
                "Runtime.evaluate",
                {
                    "expression": "Boolean(window.__worldSandboxApp?.engine?._backdropInstance)",
                    "returnByValue": True,
                },
            )
            if r.get("result", {}).get("value"):
                break
        time.sleep(5.5)
        cdp.call(
            "Runtime.evaluate",
            {"expression": "window.__worldSandboxApp.engine.setLabelsVisible?.(false); 'ok';", "returnByValue": True},
        )

        def snap(suffix, js, wait_s=6.5):
            r = cdp.call("Runtime.evaluate", {"expression": js, "returnByValue": True})
            print(f"[{suffix}] ->", r.get("result", {}).get("value"))
            time.sleep(wait_s)
            shot = cdp.call("Page.captureScreenshot", {"format": "png"})
            p = os.path.join(out_dir, f"{prefix}_{suffix}.png")
            with open(p, "wb") as f:
                f.write(base64.b64decode(shot["data"]))
            print("Saved:", p, os.path.getsize(p))
            saved.append(p)

        # 1. Orbital Tamriel view
        snap(
            "01_planet_tamriel",
            """
            (() => {
              const se = window.__worldSandboxApp.engine;
              const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;
              const icPos = new se.camera.position.constructor(-7.3055, 1.9916, 6.5416);
              const dir = icPos.clone().normalize();
              se.controls.target.set(0, 0, 0);
              se.camera.position.copy(dir).multiplyScalar(R * 2.25);
              se.camera.up.set(0, 1, 0);
              se.controls.update();
              return 'planet_ok';
            })()
            """,
            5.0,
        )

        # 2. Continental aerial view: Cyrodiil + Lake Rumare + Jerall Mountains
        snap(
            "02_cyrodiil_mountains",
            """
            (() => {
              const se = window.__worldSandboxApp.engine;
              const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;
              const icPos = new se.camera.position.constructor(-7.3055, 1.9916, 6.5416);
              const up = icPos.clone().normalize();
              const north = new icPos.constructor(0, 1, 0).addScaledVector(up, -up.y).normalize();
              const east = north.clone().cross(up).normalize();
              const target = icPos.clone().addScaledVector(north, R * 0.04);
              const camPos = icPos.clone().addScaledVector(north, -R * 0.14).addScaledVector(east, -R * 0.03).addScaledVector(up, R * 0.085);
              se.controls.target.copy(target);
              se.camera.position.copy(camPos);
              se.camera.up.copy(up);
              se.controls.update();
              return 'cyrodiil_ok';
            })()
            """,
            6.5,
        )

        # 3. Close-up over Lake Rumare & Imperial City
        snap(
            "03_imperial_closeup",
            """
            (() => {
              const se = window.__worldSandboxApp.engine;
              const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;
              const icPos = new se.camera.position.constructor(-7.3055, 1.9916, 6.5416);
              const up = icPos.clone().normalize();
              const north = new icPos.constructor(0, 1, 0).addScaledVector(up, -up.y).normalize();
              const east = north.clone().cross(up).normalize();
              const target = icPos.clone().addScaledVector(up, R * 0.004);
              const camPos = icPos.clone().addScaledVector(north, -R * 0.042).addScaledVector(east, -R * 0.015).addScaledVector(up, R * 0.024);
              se.controls.target.copy(target);
              se.camera.position.copy(camPos);
              se.camera.up.copy(up);
              se.controls.update();
              return 'closeup_ok';
            })()
            """,
            6.5,
        )

        cdp.close()
    finally:
        if chrome:
            chrome.terminate()
            try:
                chrome.wait(timeout=3)
            except Exception:
                chrome.kill()
        server.terminate()
        try:
            server.wait(timeout=3)
        except Exception:
            server.kill()
    return saved


if __name__ == "__main__":
    out_d = sys.argv[1] if len(sys.argv) > 1 else "artifacts/file_generation/ttl=63d/output/live_webgl"
    pref = sys.argv[2] if len(sys.argv) > 2 else "webgl"
    capture_views(out_d, prefix=pref)
