#!/usr/bin/env python3
"""Headless WebGL performance probe for WorldSandbox V3 (Windows / Edge or Chrome).

Boots the stdlib API server against a SQLite DB, drives real Chromium via raw CDP,
instruments the live render loop (`_animate` / `_renderFrame`), and reports frame-time
percentiles plus WebGL draw-call / triangle / texture statistics per camera view.

Usage:
    python scripts/perf_probe.py
    python scripts/perf_probe.py --db world_sandbox.db --width 1600 --height 900 --dsf 1
    python scripts/perf_probe.py --views planet,continent,closeup,aurbis --out perf_baseline.json
    python scripts/perf_probe.py --shots out_dir        # also save PNG screenshots per view

Exit code is non-zero when a view drops below --min-fps or the page reports JS errors,
so this can be used as a CI performance gate.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

_spec = importlib.util.spec_from_file_location("capture_webgl_views", PROJECT_ROOT / "scripts" / "capture_webgl_views.py")
_cap = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_cap)
SimpleCDP = _cap.SimpleCDP

BROWSER_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
]


def find_browser(explicit: str | None = None) -> str:
    if explicit:
        return explicit
    for cand in BROWSER_CANDIDATES:
        if os.path.exists(cand):
            return cand
    raise SystemExit("No Chromium-based browser found; pass --browser <path>")


# --------------------------------------------------------------------------------------
# Camera views. Each is a JS expression that repositions the live camera deterministically.
# --------------------------------------------------------------------------------------
def _ocean_view(
    lat: float,
    lon: float,
    *,
    alt: float,
    back: float,
    ahead: float,
    sun_up: float = 0.85,
    sun_north: float = 0.45,
    sun_east: float = 0.15,
    w_phase: float | None = None,
) -> str:
    """Geodetic camera placed over open water: `alt`/`back`/`ahead` are fractions of planet R.

    The sun is re-aimed locally (the planet spins with world time, so a fixed zone can sit on the
    night side). `sun_up` near 0 gives a grazing horizon sun for the timeless-mirage view.
    `w_phase` drives the epistemic W axis for zones whose phenomena are gated behind it.
    """
    w_line = (
        f"if (typeof se.setWPhase === 'function') se.setWPhase({w_phase});"
        if w_phase is not None
        else ""
    )
    return f"""
        (() => {{
          const se = window.__worldSandboxApp.engine;
          const bd = se._backdropInstance;
          const R = bd?.getPlanetRadius?.() || 10.0;
          {w_line}
          const pt = bd?.getSurfacePointAtLatLon?.({lat}, {lon});
          if (!pt) return 'ocean:no-surface-point';
          const up = pt.position.clone().normalize();
          const north = new se.camera.position.constructor(0, 1, 0).addScaledVector(up, -up.y).normalize();
          const east = north.clone().cross(up).normalize();
          se.controls.target.copy(pt.position).addScaledVector(north, R * {ahead});
          se.camera.position.copy(pt.position)
            .addScaledVector(up, R * {alt})
            .addScaledVector(north, -R * {back});
          se.camera.up.copy(up);
          se.controls.update();
          const sun = up.clone().multiplyScalar({sun_up})
            .addScaledVector(north, {sun_north})
            .addScaledVector(east, {sun_east})
            .normalize();
          se.setSunDirection?.([sun.x, sun.y, sun.z], true);
          return 'ocean {lat},{lon} alt=' + (R * {alt}).toFixed(3)
            + ' normElev=' + Number(pt.normElevation ?? -1).toFixed(4)
            + ' elev=' + Number(pt.elevation ?? 0).toFixed(3);
        }})()
        """


def _lyg_view(progress: float) -> str:
    """Drive the Lyg eversion shell to a fixed homotopy progress and frame the whole sphere."""
    return f"""
        (() => {{
          const se = window.__worldSandboxApp.engine;
          if (typeof se.setWPhase === 'function') se.setWPhase(-0.98);
          if (typeof se.setEversionMode === 'function') se.setEversionMode({progress});
          const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;
          const dir = new se.camera.position.constructor(-7.3055, 1.9916, 6.5416).normalize();
          se.controls.target.set(0, 0, 0);
          se.camera.position.copy(dir).multiplyScalar(R * 2.35);
          se.camera.up.set(0, 1, 0);
          se.controls.update();
          // Light the hemisphere facing the camera so the everted surface reads as a solid body.
          const sun = dir.clone().multiplyScalar(0.82).addScaledVector(
            new se.camera.position.constructor(0, 1, 0), 0.34).normalize();
          se.setSunDirection?.([sun.x, sun.y, sun.z], true);
          return 'lyg progress={progress}';
        }})()
        """


VIEWS: dict[str, tuple[str, str]] = {
    "skyrim": (
        "天际省低空掠飞 · 非赛洛迪尔省份惰性流式验证",
        """
        (() => {
          const se = window.__worldSandboxApp.engine;
          const bd = se._backdropInstance;
          const R = bd?.getPlanetRadius?.() || 10.0;
          const pt = bd?.getSurfacePointAtLatLon?.(35, -45);
          if (!pt) return 'skyrim:viewport-missing';
          const up = pt.position.clone().normalize();
          const north = new se.camera.position.constructor(0, 1, 0).addScaledVector(up, -up.y).normalize();
          se.controls.target.copy(pt.position);
          se.camera.position.copy(pt.position).addScaledVector(up, R * 0.02).addScaledVector(north, -R * 0.035);
          se.camera.up.copy(up);
          se.controls.update();
          return 'skyrim alt=' + (R * 0.02).toFixed(3);
        })()
        """,
    ),
    "orrery_hall": (
        "巨型星象仪展览厅 · 蒙德斯全景",
        """
        (() => {
          const se = window.__worldSandboxApp.engine;
          se.applyCameraPreset?.('preset_orrery_cathedral');
          if (!se.applyCameraPreset) {
            se.controls.target.set(0, -0.5, 0);
            se.camera.position.set(0, -20.5, 97.5);
            se.controls.update();
          }
          return 'orrery_hall';
        })()
        """,
    ),
    "lens_closeup": (
        "引力透镜 · 贴近行星limb",
        """
        (() => {
          const se = window.__worldSandboxApp.engine;
          const V = se.camera.position.constructor;
          const R = (se._getPlanetaryRadius && se._getPlanetaryRadius()) || 10;
          const dir = new V(-0.62, 0.22, 0.75).normalize();
          se.controls.target.set(0, 0, 0);
          se.camera.position.copy(dir).multiplyScalar(R * 4.2);
          se.camera.up.set(0, 1, 0);
          se.controls.update();
          return 'lens @ ' + (R * 4.2).toFixed(1) + 'u';
        })()
        """,
    ),
    "hopf_closeup": (
        "未过滤态 · 单个 Hopf 纤维丛近景（带状金属丝验收）",
        """
        (() => {
          const se = window.__worldSandboxApp.engine;
          const V = se.camera.position.constructor;
          let target = null;
          se.scene.traverse((o) => {
            if (target) return;
            if (o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.aSide) target = o;
          });
          if (!target) return 'hopf:no-ribbon-mesh';
          const wp = target.getWorldPosition(new V());
          const dist = (target.scale.x || 1) * 7.2;
          se.controls.target.copy(wp);
          se.camera.position.copy(wp).add(new V(dist * 0.62, dist * 0.34, dist * 0.71));
          se.camera.up.set(0, 1, 0);
          se.controls.update();
          return 'hopf closeup @ ' + [wp.x, wp.y, wp.z].map((v) => v.toFixed(1)).join(',');
        })()
        """,
    ),
    "planet": (
        "奈恩行星轨道 · 晨昏线与诸大陆",
        """
        (() => {
          const se = window.__worldSandboxApp.engine;
          const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;
          const dir = new se.camera.position.constructor(-7.3055, 1.9916, 6.5416).normalize();
          se.controls.target.set(0, 0, 0);
          se.camera.position.copy(dir).multiplyScalar(R * 2.25);
          se.camera.up.set(0, 1, 0);
          se.controls.update();
          return 'planet';
        })()
        """,
    ),
    "continent": (
        "泰姆瑞尔大陆 · 低斜地平线全景（赛洛迪尔 + 杰拉尔山脊）",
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
          return 'continent';
        })()
        """,
    ),
    "closeup": (
        "鲁马尔湖与帝都轮城 · 湖心近景（地形 LOD 最深处）",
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
          return 'closeup';
        })()
        """,
    ),
    "aurbis": (
        "无滤镜奥比斯 · 八辐无限位面与十六湮灭（最重一帧）",
        """
        (() => {
          const se = window.__worldSandboxApp.engine;
          se.applyCameraPreset?.('preset_unfiltered_aurbis');
          if (!se.applyCameraPreset) {
            se.controls.target.set(0, 1.5, 0);
            se.camera.position.set(-41.0, 29.078, -13.3217);
            se.controls.update();
          }
          return 'aurbis';
        })()
        """,
    ),
    "ocean_west": (
        "约库达西海 · 记忆沉积水下地层（过去 / 水即记忆）",
        _ocean_view(15.5, -150.0, alt=0.022, back=0.016, ahead=0.030),
    ),
    "ocean_east": (
        "阿卡维尔东海 · 未坍缩分歧海岸与相干波前（未来）",
        _ocean_view(-32.5, 136.0, alt=0.022, back=0.016, ahead=0.030),
    ),
    "ocean_north": (
        "阿特莫拉北海 · 凝固浪尖与应力冰裂（时间停滞）",
        _ocean_view(74.0, -10.0, alt=0.022, back=0.012, ahead=0.020),
    ),
    "ocean_south": (
        "奥德莫里斯南海 · 极低掠射角雪花石膏海市蜃楼（时间之外）",
        _ocean_view(
            -64.0, -55.0, alt=0.005, back=0.032, ahead=0.200,
            sun_up=0.16, sun_north=0.62, w_phase=0.62,
        ),
    ),
    "lyg_b": (
        "Lyg 阶段 B · 正则球面外翻中段（自交双曲线）",
        _lyg_view(0.45),
    ),
    "lyg_c": (
        "Lyg 阶段 C · 三维反射镜像稳定（反向手性海岸）",
        _lyg_view(0.72),
    ),
    "lyg_d": (
        "Lyg 阶段 D · 破碎地质残骸板片漂移",
        _lyg_view(1.0),
    ),
    "probe_w1": ("西海候选 1", _ocean_view(20.0, -120.0, alt=0.02, back=0.02, ahead=0.05)),
    "probe_w2": ("西海候选 2", _ocean_view(5.0, -140.0, alt=0.02, back=0.02, ahead=0.05)),
    "probe_e1": ("东海候选 1", _ocean_view(-20.0, 150.0, alt=0.02, back=0.02, ahead=0.05)),
    "probe_e2": ("东海候选 2", _ocean_view(-35.0, 135.0, alt=0.02, back=0.02, ahead=0.05)),
    "probe_n1": ("北海候选 1", _ocean_view(62.0, -35.0, alt=0.015, back=0.015, ahead=0.04)),
    "probe_s1": ("南海候选 1", _ocean_view(-55.0, -50.0, alt=0.006, back=0.03, ahead=0.18, sun_up=0.16, sun_north=0.62, w_phase=0.62)),
}

INSTRUMENT_JS = r"""
(() => {
  if (window.__perfInstalled) return 'already';
  const se = window.__worldSandboxApp.engine;
  const P = {
    animate: [], render: [], deltas: [], drawCalls: [], triangles: [],
    dpr: [], profile: {}, labels: 0,
    errors: window.__pageErrors || (window.__pageErrors = []),
  };
  window.__perf = P;

  // Count every real draw over the whole frame (not just the last pass).
  if (se.renderer?.info) se.renderer.info.autoReset = false;

  const prof = (key, fn) => {
    const rec = (P.profile[key] = P.profile[key] || []);
    return function (...a) {
      const t0 = performance.now();
      try {
        return fn.apply(this, a);
      } finally {
        rec.push(performance.now() - t0);
      }
    };
  };

  const engineMethods = [
    '_updatePlanetarySurfaceLighting', '_updateLabelLOD', '_updateCognitiveState',
    '_updateDynamicClipPlanes', '_updateDynamicSunLighting', '_updateCutawayRoofs',
    '_updatePlanetarySpaceBackground', '_updateTemporalOceanPass', '_updateEversionShell',
    '_updateNestedPortal', '_applySmoothZoom', '_renderFrame', '_evaluateWheelAutoZoom',
  ];
  for (const name of engineMethods) {
    if (typeof se[name] === 'function') se[name] = prof(name, se[name].bind(se));
  }
  if (se._backdropInstance && typeof se._backdropInstance.update === 'function') {
    se._backdropInstance.update = prof('backdrop.update', se._backdropInstance.update.bind(se._backdropInstance));
  }
  if (se.labelRenderer && typeof se.labelRenderer.render === 'function') {
    const origLabel = se.labelRenderer.render.bind(se.labelRenderer);
    se.labelRenderer.render = function (...a) {
      const t0 = performance.now();
      const r = origLabel(...a);
      P.profile['labelRenderer.render'] = P.profile['labelRenderer.render'] || [];
      P.profile['labelRenderer.render'].push(performance.now() - t0);
      P.labels++;
      return r;
    };
  }

  const origAnimate = se._animate.bind(se);
  se._animate = function (now) {
    const info = se.renderer?.info;
    if (info) info.reset();
    const t0 = performance.now();
    origAnimate(now);
    P.animate.push(performance.now() - t0);
    if (info) {
      P.drawCalls.push(info.render.calls);
      P.triangles.push(info.render.triangles);
    }
    P.dpr.push(se._perfCurrentDpr ?? 0);
  };

  let lastT = 0;
  const cadence = (t) => {
    if (lastT) P.deltas.push(t - lastT);
    lastT = t;
    requestAnimationFrame(cadence);
  };
  requestAnimationFrame(cadence);

  // Continuous slow orbit driver: keeps the engine out of its idle-throttled path so the
  // sampled frames are the ones a user actually experiences while dragging the camera.
  P.drive = false;
  P.driveAzimuth = 0;
  const drive = () => {
    if (P.drive) {
      const cam = se.camera;
      const tgt = se.controls.target;
      const off = cam.position.clone().sub(tgt);
      const len = off.length();
      if (len > 1e-4) {
        P.driveAzimuth += 0.006;
        const cos = Math.cos(0.006), sin = Math.sin(0.006);
        const x = off.x * cos - off.z * sin;
        const z = off.x * sin + off.z * cos;
        cam.position.set(tgt.x + x, tgt.y + off.y, tgt.z + z);
        se._lastWheelTs = performance.now() - 5000;
      }
    }
    requestAnimationFrame(drive);
  };
  requestAnimationFrame(drive);

  window.__perfInstalled = true;
  return 'installed';
})()
"""

RESET_JS = r"""
(() => {
  const P = window.__perf;
  if (!P) return 'no-perf';
  P.animate.length = 0; P.render.length = 0; P.deltas.length = 0;
  P.drawCalls.length = 0; P.triangles.length = 0; P.dpr.length = 0;
  P.labels = 0;
  for (const k of Object.keys(P.profile)) P.profile[k].length = 0;
  return 'reset';
})()
"""

SCENE_STATS_JS = r"""
(() => {
  const se = window.__worldSandboxApp.engine;
  const r = se.renderer;
  const counts = { mesh: 0, instancedMesh: 0, line: 0, points: 0, sprite: 0, group: 0, lights: 0, shadowCasters: 0, visibleMeshes: 0, visibleTriangles: 0 };
  const mats = new Set(), geos = new Set(), texs = new Set();
  se.scene.traverse((o) => {
    if (o.isInstancedMesh) counts.instancedMesh++; else if (o.isMesh) counts.mesh++;
    if (o.isLine) counts.line++;
    if (o.isPoints) counts.points++;
    if (o.isSprite) counts.sprite++;
    if (o.isGroup) counts.group++;
    if (o.isLight) counts.lights++;
    if (o.castShadow) counts.shadowCasters++;
    if (o.isMesh && o.visible) {
      counts.visibleMeshes++;
      const g = o.geometry;
      if (g) {
        const tri = g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
        counts.visibleTriangles += Math.round(tri) * (o.isInstancedMesh ? o.count : 1);
      }
    }
    const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of ms) {
      mats.add(m.uuid);
      for (const k of Object.keys(m)) {
        const v = m[k];
        if (v && v.isTexture) texs.add(v.uuid);
        if (v && Array.isArray(v)) for (const vv of v) if (vv && vv.isTexture) texs.add(vv.uuid);
      }
    }
    if (o.geometry) geos.add(o.geometry.uuid);
  });
  const gl = r.getContext();
  return {
    objects: counts,
    uniqueMaterials: mats.size,
    uniqueGeometries: geos.size,
    uniqueSceneTextures: texs.size,
    rendererMemory: { geometries: r.info.memory.geometries, textures: r.info.memory.textures },
    programs: r.info.programs ? r.info.programs.length : null,
    pixelRatio: r.getPixelRatio(),
    drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    shadowMap: { enabled: r.shadowMap.enabled, autoUpdate: r.shadowMap.autoUpdate, type: r.shadowMap.type },
    canvasCss: [r.domElement.clientWidth, r.domElement.clientHeight],
  };
})()
"""

SAMPLE_JS = r"""
(() => {
  const P = window.__perf;
  const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const percentile = (arr, p) => {
    if (!arr.length) return 0;
    const a = Array.from(arr).sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor(a.length * p))];
  };
  const d = P.deltas;
  const long20 = d.filter((x) => x > 20).length;
  const long33 = d.filter((x) => x > 33.4).length;
  const profile = {};
  for (const k of Object.keys(P.profile)) {
    const arr = P.profile[k];
    if (!arr.length) continue;
    profile[k] = {
      p50: +percentile(arr, 0.5).toFixed(2),
      p95: +percentile(arr, 0.95).toFixed(2),
      max: +Math.max(...arr).toFixed(2),
      avg: +avg(arr).toFixed(2),
      n: arr.length,
    };
  }
  const animateArr = P.animate;
  const renderArr = P.profile['_renderFrame'] || [];
  return {
    frames: d.length,
    frameMs: { p50: percentile(d, 0.5), p95: percentile(d, 0.95), max: d.length ? Math.max(...d) : 0, avg: avg(d) },
    droppedRatio: d.length ? long20 / d.length : 0,
    stallRatio: d.length ? long33 / d.length : 0,
    animateMs: { p50: percentile(animateArr, 0.5), p95: percentile(animateArr, 0.95), avg: avg(animateArr) },
    renderMs: { p50: percentile(renderArr, 0.5), p95: percentile(renderArr, 0.95), avg: avg(renderArr) },
    drawCalls: { p50: percentile(P.drawCalls, 0.5), max: P.drawCalls.length ? Math.max(...P.drawCalls) : 0 },
    triangles: { p50: percentile(P.triangles, 0.5), max: P.triangles.length ? Math.max(...P.triangles) : 0 },
    dpr: { start: P.dpr[0] ?? null, end: P.dpr.length ? P.dpr[P.dpr.length - 1] : null },
    labelUpdates: P.labels,
    profile,
    jsErrors: (window.__pageErrors || []).slice(0, 12),
  };
})()
"""

EARLY_GUARD_JS = r"""
(() => {
  window.__pageErrors = [];
  window.addEventListener('error', (e) => {
    window.__pageErrors.push(String((e && e.message) || e) + ' @ ' + String((e && e.filename) || '') + ':' + String((e && e.lineno) || ''));
  });
  window.addEventListener('unhandledrejection', (e) => {
    window.__pageErrors.push('unhandledrejection: ' + String((e && e.reason) || e));
  });
  const origError = console.error.bind(console);
  console.error = function (...args) {
    window.__pageErrors.push('console.error: ' + args.map((a) => (typeof a === 'string' ? a : String(a))).join(' '));
  };
  return 'guarded';
})()
"""


def wait_json(url: str, timeout_s: float = 30.0) -> object:
    deadline = time.time() + timeout_s
    last: Exception | None = None
    while time.time() < deadline:
        try:
            return json.loads(urllib.request.urlopen(url, timeout=2).read())
        except Exception as exc:  # noqa: BLE001
            last = exc
            time.sleep(0.25)
    raise RuntimeError(f"Endpoint never became ready: {url} ({last})")


# --------------------------------------------------------------------------------------
# Reusable session: boot the server + headless browser once and keep them alive so repeated
# probe runs skip the ~90 s cold start (SQLite load, 47k-instance city build, 14 texture
# decodes, 126 shader programs). A stamp over the static JS mtimes guarantees a stale page is
# never reused after a source edit - any change forces a real reload.
# --------------------------------------------------------------------------------------
SESSION_FILE = "session.json"


def _static_stamp() -> str:
    """Fingerprint of the served frontend sources (mtime + size), used to detect stale sessions."""
    root = PROJECT_ROOT / "world_sandbox" / "web" / "static"
    digest = hashlib.sha1()
    for path in sorted(root.rglob("*.js")):
        st = path.stat()
        digest.update(f"{path.name}:{int(st.st_mtime)}:{st.st_size};".encode())
    return digest.hexdigest()[:16]


def _load_session(sess_dir: Path) -> dict | None:
    path = sess_dir / SESSION_FILE
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return None


def _save_session(sess_dir: Path, data: dict) -> None:
    sess_dir.mkdir(parents=True, exist_ok=True)
    (sess_dir / SESSION_FILE).write_text(json.dumps(data, indent=2), encoding="utf-8")


def _session_alive(data: dict) -> bool:
    """Both the stdlib server and the CDP page target must answer before we attach."""
    try:
        wait_json(f"http://127.0.0.1:{data['server_port']}/api/sandboxes", timeout_s=3)
        tabs = wait_json(f"http://127.0.0.1:{data['cdp_port']}/json", timeout_s=3)
        return any(t.get("type") == "page" and t.get("webSocketDebuggerUrl") for t in tabs)
    except Exception:  # noqa: BLE001
        return False


def _kill_session(data: dict | None) -> None:
    if not data:
        return
    for key in ("chrome_pid", "server_pid"):
        pid = data.get(key)
        if not pid:
            continue
        try:
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        except Exception:  # noqa: BLE001
            try:
                os.kill(int(pid), 9)
            except Exception:  # noqa: BLE001
                pass
    profile_dir = data.get("profile_dir")
    if profile_dir:
        shutil.rmtree(profile_dir, ignore_errors=True)


# Reset engine state between reused runs so a previous view's W phase / eversion override /
# adaptive DPR never bleeds into the next measurement.
# Boot breakdown: where the cold page load actually goes (navigation milestones + slowest fetches).
BOOT_TIMING_JS = r"""
(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  const res = performance.getEntriesByType('resource')
    .map((e) => ({ n: (e.name || '').split('/').pop().slice(0, 42), d: Math.round(e.duration) }))
    .sort((a, b) => b.d - a.d).slice(0, 8);
  const total = res.reduce((s, r) => s + r.d, 0);
  return {
    now: Math.round(performance.now()),
    nav: nav ? {
      domInteractive: Math.round(nav.domInteractive),
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd),
      loadEvent: Math.round(nav.loadEventEnd),
      responseEnd: Math.round(nav.responseEnd),
    } : null,
    resourceCount: performance.getEntriesByType('resource').length,
    resourceSumMs: total,
    slowest: res,
  };
})()
"""

PRE_VIEW_RESET_JS = r"""(() => {
  const se = window.__worldSandboxApp && window.__worldSandboxApp.engine;
  if (!se) return 'no-engine';
  if (typeof se.setEversionMode === 'function') se.setEversionMode(null);
  if (typeof se.setWPhase === 'function') se.setWPhase(0);
  if (se.renderer) {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.2);
    se._perfCurrentDpr = dpr;
    se._perfLastDprAdjustTs = performance.now();
    se.renderer.setPixelRatio(dpr);
  }
  return 'state-reset';
})()
"""



TEXTURE_TRACE_JS = r"""
(() => {
  const se = window.__worldSandboxApp.engine;
  let tex = null;
  se.scene.traverse((o) => {
    if (tex) return;
    const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of ms) for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) { tex = m[k]; break; }
  });
  if (!tex) return 'no-texture-found';
  const proto = Object.getPrototypeOf(tex);
  const desc = Object.getOwnPropertyDescriptor(proto, 'needsUpdate');
  if (!desc || !desc.set) return 'no-setter';
  window.__texTrace = { count: 0, stacks: {}, sizes: {} };
  Object.defineProperty(proto, 'needsUpdate', {
    configurable: true,
    get() { return desc.get.call(this); },
    set(v) {
      if (v) {
        const T = window.__texTrace;
        T.count++;
        const st = (new Error().stack || '').split('\n').slice(2, 5).map((s) => s.trim()).join(' < ');
        T.stacks[st] = (T.stacks[st] || 0) + 1;
        const key = (this.image && (this.image.width + 'x' + this.image.height)) || 'n/a';
        T.sizes[key] = (T.sizes[key] || 0) + 1;
      }
      desc.set.call(this, v);
    },
  });
  return 'texture-trace-installed';
})()
"""

TEXTURE_TRACE_READ_JS = r"""
(() => {
  const T = window.__texTrace;
  if (!T) return null;
  const top = Object.entries(T.stacks).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return { totalSets: T.count, topStacks: top, sizes: T.sizes };
})()
"""


def summarize_cpu_profile(profile: dict, top_n: int = 30) -> list[dict]:
    """Aggregate a CDP CPU profile into self-time ranking with 3-level caller chains."""
    nodes = {n["id"]: n for n in profile.get("nodes", [])}
    parents: dict[int, int] = {}
    for node in nodes.values():
        for child in node.get("children", []) or []:
            parents[child] = node["id"]
    total_ticks = sum(n.get("hitCount", 0) for n in nodes.values()) or 1

    def label(node_id: int) -> str:
        cf = nodes[node_id].get("callFrame", {})
        name = cf.get("functionName") or "(anonymous)"
        url = cf.get("url", "") or ""
        if url:
            name = f"{name} @ {url.rsplit('/', 1)[-1]}:{cf.get('lineNumber', 0) + 1}"
        return name

    agg: dict[str, dict] = {}
    for nid, node in nodes.items():
        hits = node.get("hitCount", 0)
        if not hits:
            continue
        chain = []
        cur = nid
        for _ in range(3):
            if cur is None or cur not in nodes:
                break
            chain.append(label(cur))
            cur = parents.get(cur)
        rec = agg.setdefault(chain[0], {"name": chain[0], "hits": 0, "callers": set()})
        rec["hits"] += hits
        if len(chain) > 1:
            rec["callers"].add(" < ".join(chain[1:]))
    ranked = sorted(agg.values(), key=lambda r: -r["hits"])[:top_n]
    for rec in ranked:
        rec["selfPct"] = round(rec["hits"] / total_ticks * 100, 2)
        rec["callers"] = sorted(rec["callers"])[:3]
    return ranked


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="world_sandbox.db")
    parser.add_argument("--sandbox-id", default="nirn_unified")
    parser.add_argument("--width", type=int, default=1600)
    parser.add_argument("--height", type=int, default=900)
    parser.add_argument("--dsf", type=float, default=1.0, help="deviceScaleFactor (simulate HiDPI)")
    parser.add_argument("--warmup", type=float, default=None,
                        help="seconds to let CDLOD/textures settle (default: 6 cold, 1 when reusing a session)")
    parser.add_argument("--settle", type=float, default=1.6, help="seconds per view before sampling")
    parser.add_argument("--samples", type=float, default=3.0, help="sampling window per view (s)")
    parser.add_argument("--views", default="orrery_hall,planet,continent,closeup,aurbis")
    parser.add_argument("--out", default=None, help="write JSON report here")
    parser.add_argument("--shots", default=None, help="directory for PNG screenshots")
    parser.add_argument("--min-fps", type=float, default=0.0, help="fail when a view's median fps is below this")
    parser.add_argument("--drive", choices=["on", "off"], default="on",
                        help="continuously orbit the camera during sampling (user-drag load, not idle throttle)")
    parser.add_argument("--cpu-profile", action="store_true",
                        help="also run the CDP sampling profiler per view and rank self-time hotspots")
    parser.add_argument("--trace-textures", action="store_true",
                        help="count per-frame texture.needsUpdate sets and their call sites")
    parser.add_argument("--pre-js", default=None,
                        help="JS expression evaluated once before sampling (A/B toggles, e.g. disable bloom)")
    parser.add_argument("--save-profile", default=None,
                        help="write the raw per-view CDP CPU profiles (JSON) for subtree analysis")
    parser.add_argument("--dump-js", default=None,
                        help="JS expression evaluated once per view after sampling; its value lands in the "
                             "report under views/<id>/dump (used for material / flag / asset audits)")
    parser.add_argument("--browser", default=None)
    parser.add_argument("--session", default=None,
                        help="session dir for a reusable server+browser (e.g. .perf_session). Only useful when the "
                             "probe is run from a terminal that survives between runs; sandboxed shells kill the "
                             "child process tree on exit")
    parser.add_argument("--profile-dir", default=".perf_profile",
                        help="persistent Chromium profile (keeps the GPU shader cache: the 126-program cold "
                             "compile dominates page load). Assets are still re-fetched because the probe forces "
                             "Network.setCacheDisabled")
    parser.add_argument("--fresh-profile", action="store_true",
                        help="wipe the persistent profile first (cold shader cache; use after a driver/GPU change)")
    parser.add_argument("--shader-debug", action="store_true",
                        help="turn three.js shader error reporting back on (the app disables it for "
                             "boot speed, which makes a broken GLSL fail silently)")
    parser.add_argument("--early-js", default=None,
                        help="extra JS injected before any page script runs (hooks that must see boot)")
    parser.add_argument("--ready-timeout", type=float, default=300.0,
                        help="seconds to wait for window.__bootReady (cold shader prewarm can take minutes)")
    parser.add_argument("--fresh", action="store_true",
                        help="ignore any saved session and cold-start (the new one is still kept alive)")
    parser.add_argument("--stop-session", action="store_true",
                        help="kill the server+browser recorded in --session and exit")
    args = parser.parse_args()
    for opt in ("pre_js", "dump_js", "early_js"):
        val = getattr(args, opt)
        if val and val.startswith("@"):
            setattr(args, opt, Path(val[1:]).read_text(encoding="utf-8"))

    browser = find_browser(args.browser)
    out_dir = Path(args.shots) if args.shots else None
    if out_dir:
        out_dir.mkdir(parents=True, exist_ok=True)

    sess_dir = Path(args.session) if args.session else None
    session = _load_session(sess_dir) if sess_dir else None
    if args.stop_session:
        _kill_session(session)
        if sess_dir:
            (sess_dir / SESSION_FILE).unlink(missing_ok=True)
        print("[probe] session stopped")
        return 0

    stamp = _static_stamp()
    reuse = bool(
        session and not args.fresh and session.get("stamp") == stamp and _session_alive(session)
    )
    if session and not reuse:
        _kill_session(session)
        session = None
    keep_alive = sess_dir is not None
    warmup = args.warmup if args.warmup is not None else (1.0 if reuse else 6.0)

    t_start = time.time()
    marks: dict[str, float] = {}

    server = None
    chrome = None
    profile_dir = None
    temp_profile = False
    ws_url = ""
    cdp_port = 0
    server_port = 0
    report: dict = {"views": {}, "meta": {}}
    try:
        if reuse:
            server_port = session["server_port"]
            cdp_port = session["cdp_port"]
            ws_url = session["ws_url"]
            profile_dir = session.get("profile_dir")
            marks["attach"] = round(time.time() - t_start, 2)
            print(f"[probe] reusing live session (stamp {stamp}) - cold start skipped")
        else:
            server_port = random.randint(18700, 18890)
            cdp_port = random.randint(19200, 19390)
            server = subprocess.Popen(
                [sys.executable, "-m", "world_sandbox.api.server", "--host", "127.0.0.1",
                 "--port", str(server_port), "--db", args.db, "--quiet"],
                cwd=str(PROJECT_ROOT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            wait_json(f"http://127.0.0.1:{server_port}/api/sandboxes")
            marks["server_boot"] = round(time.time() - t_start, 2)
            # Persistent profile: Chromium's GPU program cache lives here, and the 126-program
            # cold shader compile dominates page load (~100 s measured). Asset staleness is not a
            # concern because the probe forces Network.setCacheDisabled below, so a reused profile
            # can never serve a stale texture or module.
            if args.profile_dir:
                profile_dir = str((PROJECT_ROOT / args.profile_dir).resolve())
                if args.fresh_profile:
                    shutil.rmtree(profile_dir, ignore_errors=True)
                Path(profile_dir).mkdir(parents=True, exist_ok=True)
            else:
                profile_dir = tempfile.mkdtemp(prefix="ws_probe_profile_")
                temp_profile = True
            chrome = subprocess.Popen(
                [browser, "--headless=new", "--no-first-run", "--no-default-browser-check",
                 "--disable-extensions", "--no-proxy-server", "--ignore-gpu-blocklist",
                 "--enable-unsafe-swiftshader", "--disable-background-timer-throttling",
                 "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
                 "--hide-scrollbars", "--mute-audio",
                 f"--user-data-dir={profile_dir}",
                 f"--window-size={args.width},{args.height}",
                 f"--remote-debugging-port={cdp_port}", "about:blank"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            tabs = wait_json(f"http://127.0.0.1:{cdp_port}/json")
            ws_url = next((t["webSocketDebuggerUrl"] for t in tabs if t.get("type") == "page"), None)
            if not ws_url:
                raise RuntimeError("No debuggable page target")
            marks["browser_launch"] = round(time.time() - t_start, 2)

        cdp = SimpleCDP(ws_url, timeout=120)
        cdp.call("Page.enable")
        cdp.call("Runtime.enable")
        try:
            cdp.call("Network.enable")
            cdp.call("Network.setCacheDisabled", {"cacheDisabled": True})
        except Exception:
            pass
        cdp.call("Page.addScriptToEvaluateOnNewDocument", {"source": EARLY_GUARD_JS})
        if args.shader_debug:
            cdp.call("Page.addScriptToEvaluateOnNewDocument",
                     {"source": "try{localStorage.setItem('ws.shaderDebug','1')}catch(e){}"})
        if args.early_js:
            cdp.call("Page.addScriptToEvaluateOnNewDocument", {"source": args.early_js})
        cdp.call("Emulation.setDeviceMetricsOverride",
                 {"width": args.width, "height": args.height, "deviceScaleFactor": args.dsf, "mobile": False})
        url = f"http://127.0.0.1:{server_port}/?sandbox_id={args.sandbox_id}"

        ready = False
        if reuse:
            r = cdp.call("Runtime.evaluate",
                         {"expression": "Boolean(window.__worldSandboxApp?.engine?._backdropInstance)",
                          "returnByValue": True})
            ready = bool(r.get("result", {}).get("value"))
        if not ready:
            cdp.call("Page.navigate", {"url": url})
            # Cold shader prewarm can legitimately take minutes on a fresh profile, so the
            # readiness window has to be generous; a too-short window silently looks like a
            # crash. Poll `__bootReady`, which the engine sets only after prewarm finishes.
            ready_deadline = time.time() + args.ready_timeout
            while time.time() < ready_deadline:
                r = cdp.call("Runtime.evaluate",
                             {"expression": "Boolean(window.__bootReady)", "returnByValue": True})
                if r.get("result", {}).get("value"):
                    ready = True
                    break
                time.sleep(0.5)
            marks["page_load"] = round(time.time() - t_start, 2)
        if not ready:
            raise RuntimeError(f"Engine never became ready within {args.ready_timeout:.0f}s "
                               f"(window.__bootReady stayed false)")

        report["meta"] = {
            "url": url, "width": args.width, "height": args.height, "dsf": args.dsf,
            "browser": Path(browser).name, "db": args.db, "reused_session": reuse,
            "gpu": cdp.call("Runtime.evaluate", {
                "expression": """
                (() => { const c = document.createElement('canvas'); const gl = c.getContext('webgl2');
                  const e = gl && gl.getExtension('WEBGL_debug_renderer_info');
                  return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })()
                """, "returnByValue": True}).get("result", {}).get("value"),
        }

        if warmup:
            time.sleep(warmup)
        marks["ready"] = round(time.time() - t_start, 2)
        boot = cdp.call("Runtime.evaluate", {"expression": BOOT_TIMING_JS, "returnByValue": True}).get("result", {}).get("value")
        report["meta"]["boot"] = boot
        if boot:
            nav = boot.get("nav") or {}
            print(f"[probe] boot: ready@page={boot.get('now')}ms  dcl={nav.get('domContentLoaded')}ms "
                  f"load={nav.get('loadEvent')}ms  resources={boot.get('resourceCount')} "
                  f"({boot.get('resourceSumMs')}ms summed)")
            print(f"[probe] boot slowest: " + ", ".join(f"{r['n']}={r['d']}ms" for r in boot.get("slowest", [])[:6]))
        if reuse:
            print(f"[probe] timing: {marks}")
        cdp.call("Runtime.evaluate", {"expression": INSTRUMENT_JS, "returnByValue": True})
        if args.cpu_profile:
            cdp.call("Profiler.enable")
        if args.trace_textures:
            tr = cdp.call("Runtime.evaluate", {"expression": TEXTURE_TRACE_JS, "returnByValue": True})
            print(f"[probe] texture tracer: {tr.get('result', {}).get('value')}")
        if args.pre_js:
            pre = cdp.call("Runtime.evaluate", {"expression": args.pre_js, "returnByValue": True})
            print(f"[probe] pre-js -> {pre.get('result', {}).get('value')}")
        report["scene"] = cdp.call("Runtime.evaluate", {"expression": SCENE_STATS_JS, "returnByValue": True}).get("result", {}).get("value")

        print(f"[probe] GPU={report['meta']['gpu']}  canvas={args.width}x{args.height} dsf={args.dsf}")
        print(f"[probe] scene: {json.dumps(report['scene'], ensure_ascii=False)[:400]}")

        failures: list[str] = []
        for view_id in [v.strip() for v in args.views.split(",") if v.strip()]:
            if view_id not in VIEWS:
                print(f"[probe] unknown view '{view_id}', skipping")
                continue
            label, setup_js = VIEWS[view_id]
            cdp.call("Runtime.evaluate", {"expression": PRE_VIEW_RESET_JS, "returnByValue": True})
            cdp.call("Runtime.evaluate", {"expression": setup_js, "returnByValue": True})
            cdp.call("Runtime.evaluate",
                     {"expression": f"window.__perf.drive = {str(args.drive == 'on').lower()}; 'ok'",
                      "returnByValue": True})
            time.sleep(args.settle)
            cdp.call("Runtime.evaluate", {"expression": RESET_JS, "returnByValue": True})
            if args.cpu_profile:
                cdp.call("Profiler.setSamplingInterval", {"interval": 150})
                cdp.call("Profiler.start")
            time.sleep(args.samples)
            profile_raw = cdp.call("Profiler.stop").get("profile") if args.cpu_profile else None
            if args.trace_textures:
                tracer = cdp.call("Runtime.evaluate", {"expression": TEXTURE_TRACE_READ_JS, "returnByValue": True})
                tex_trace = tracer.get("result", {}).get("value")
                if tex_trace:
                    print(f"              texture sets: {tex_trace['totalSets']} in {args.samples}s; "
                          f"sizes={tex_trace['sizes']}")
                    for line, n in tex_trace["topStacks"][:3]:
                        print(f"                {n:>5}x  {line[:180]}")
                    report.setdefault("textureTrace", {})[view_id] = tex_trace
            stats = cdp.call("Runtime.evaluate", {"expression": SAMPLE_JS, "returnByValue": True}).get("result", {}).get("value") or {}
            view_stats = cdp.call("Runtime.evaluate", {"expression": SCENE_STATS_JS, "returnByValue": True}).get("result", {}).get("value") or {}
            frames = max(1, stats.get("frames", 1))
            p50 = stats.get("frameMs", {}).get("p50", 0)
            fps = 1000.0 / p50 if p50 else 0.0
            entry = {
                "label": label,
                "fpsMedian": round(fps, 1),
                "frameMs": {k: round(v, 2) for k, v in stats.get("frameMs", {}).items()},
                "droppedRatio": round(stats.get("droppedRatio", 0), 3),
                "stallRatio": round(stats.get("stallRatio", 0), 3),
                "animateMs": {k: round(v, 2) for k, v in stats.get("animateMs", {}).items()},
                "renderMs": {k: round(v, 2) for k, v in stats.get("renderMs", {}).items()},
                "drawCalls": {k: round(v, 1) for k, v in stats.get("drawCalls", {}).items()},
                "triangles": stats.get("triangles", {}),
                "dpr": stats.get("dpr", {}),
                "labelUpdates": stats.get("labelUpdates", 0),
                "profile": stats.get("profile", {}),
                "pixelRatio": view_stats.get("pixelRatio"),
                "drawingBuffer": view_stats.get("drawingBuffer"),
                "visibleMeshes": view_stats.get("objects", {}).get("visibleMeshes"),
                "visibleTriangles": view_stats.get("objects", {}).get("visibleTriangles"),
                "jsErrors": stats.get("jsErrors", []),
            }
            report["views"][view_id] = entry
            if args.dump_js:
                dump = cdp.call("Runtime.evaluate", {"expression": args.dump_js, "returnByValue": True})
                entry["dump"] = dump.get("result", {}).get("value")
                print(f"              dump: {str(entry['dump'])[:220]}")
            if profile_raw:
                hotspots = summarize_cpu_profile(profile_raw)
                entry["hotspots"] = hotspots
                print(f"              cpu hotspots: " + ", ".join(
                    f"{h['name']}={h['selfPct']}%" for h in hotspots[:5]))
                if args.save_profile:
                    prof_dir = Path(args.save_profile)
                    prof_dir.mkdir(parents=True, exist_ok=True)
                    (prof_dir / f"{view_id}.json").write_text(json.dumps(profile_raw), encoding="utf-8")
            top = sorted(entry["profile"].items(), key=lambda kv: -kv[1]["p50"])[:4]
            print(
                f"[{view_id:>12}] frame p50={entry['frameMs'].get('p50')}ms p95={entry['frameMs'].get('p95')}ms "
                f"max={entry['frameMs'].get('max')}ms drop20={entry['droppedRatio'] * 100:.0f}% stall33={entry['stallRatio'] * 100:.0f}% | "
                f"animate p50={entry['animateMs'].get('p50')} p95={entry['animateMs'].get('p95')} | "
                f"render p50={entry['renderMs'].get('p50')} p95={entry['renderMs'].get('p95')} | "
                f"calls={entry['drawCalls'].get('p50')} tris={entry['triangles'].get('p50')} dpr={entry['dpr'].get('start')}->{entry['dpr'].get('end')} "
                f"| top: " + ", ".join(f"{k}={v['p50']}ms" for k, v in top)
            )
            if entry["jsErrors"]:
                failures.append(f"{view_id}: JS errors {entry['jsErrors'][:2]}")
            if args.min_fps and entry["fpsMedian"] < args.min_fps:
                failures.append(f"{view_id}: {entry['fpsMedian']} fps < {args.min_fps}")

            if out_dir:
                shot = cdp.call("Page.captureScreenshot", {"format": "png"})
                png = out_dir / f"perf_{view_id}.png"
                png.write_bytes(base64.b64decode(shot["data"]))
                print(f"              saved {png}")

        if args.out:
            out_path = Path(args.out)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"[probe] report -> {out_path}")
        if failures:
            print("[probe] FAILURES:\n  " + "\n  ".join(failures))
            return 1
        marks["total"] = round(time.time() - t_start, 2)
        print(f"[probe] timing: {marks}")
        return 0
    finally:
        live = keep_alive and not args.stop_session and (
            reuse or (chrome is not None and chrome.poll() is None)
        )
        if live:
            data = {
                "server_port": server_port, "cdp_port": cdp_port, "ws_url": ws_url,
                "profile_dir": profile_dir, "stamp": stamp,
                "db": args.db, "sandbox_id": args.sandbox_id,
                "width": args.width, "height": args.height, "dsf": args.dsf,
            }
            if reuse:
                data["server_pid"] = session.get("server_pid")
                data["chrome_pid"] = session.get("chrome_pid")
            else:
                data["server_pid"] = server.pid if server else None
                data["chrome_pid"] = chrome.pid if chrome else None
            _save_session(sess_dir, data)
            print(f"[probe] session alive -> {sess_dir / SESSION_FILE} (stop with --stop-session)")
        else:
            if chrome:
                chrome.terminate()
                try:
                    chrome.wait(timeout=5)
                except Exception:  # noqa: BLE001
                    chrome.kill()
            if server:
                server.terminate()
                try:
                    server.wait(timeout=5)
                except Exception:  # noqa: BLE001
                    server.kill()
            # The throwaway browser profile is ~700MB per run; leaving it behind quietly eats the disk.
            if temp_profile and profile_dir:
                shutil.rmtree(profile_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
