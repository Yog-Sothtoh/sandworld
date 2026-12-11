(() => {
  // A/B hook: strips the provincial/detail albedo plates from the terrain shader.
  // The engine rewrites these uniforms every frame, so zeroing them once is not enough —
  // the override has to happen at draw time, in onBeforeRender.
  let applied = false;
  const attach = () => {
    if (applied) return;
    const eng = window.__worldSandboxApp?.engine || null;
    let mat = null;
    eng?.scene?.traverse((o) => {
      if (mat) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.uniforms && m.uniforms.uRegionCount) mat = m;
    });
    if (!mat) return;
    applied = true;
    const u = mat.uniforms;
    const prev = mat.onBeforeRender;
    mat.onBeforeRender = function (...args) {
      u.uRegionCount.value = 0;
      for (const k of ["uRegionHasAlbedo0", "uRegionHasAlbedo1", "uRegionHasAlbedo2"]) {
        if (u[k]) u[k].value = 0;
      }
      if (prev) prev.apply(this, args);
    };
    window.__abStrippedRegionAlbedo = true;
  };
  const timer = setInterval(attach, 120);
  setTimeout(() => clearInterval(timer), 120000);
})()
