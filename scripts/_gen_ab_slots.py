"""Generate per-slot A/B injection files for the region albedo diagnostic."""
from __future__ import annotations

import pathlib

HOOK = """(() => {
  const slot = __SLOT__;
  const key = "uRegionHasAlbedo" + slot;
  let applied = false;
  const attach = () => {
    if (applied) return;
    const eng = window.__worldSandboxApp && window.__worldSandboxApp.engine;
    let mat = null;
    if (eng && eng.scene) {
      eng.scene.traverse((o) => {
        if (mat) return;
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (m && m.uniforms && m.uniforms.uRegionCount) mat = m;
      });
    }
    if (!mat) return;
    applied = true;
    const u = mat.uniforms;
    const prev = mat.onBeforeRender;
    mat.onBeforeRender = function (...args) {
      if (u[key]) u[key].value = 0;
      if (prev) prev.apply(this, args);
    };
    window.__abStrippedSlot = slot;
  };
  const timer = setInterval(attach, 120);
  setTimeout(() => clearInterval(timer), 120000);
})()
"""

out = pathlib.Path(__file__).parent
for slot in (0, 1, 2):
    (out / f"ab_slot{slot}.js").write_text(HOOK.replace("__SLOT__", str(slot)), encoding="utf-8")
    print("wrote", out / f"ab_slot{slot}.js")
