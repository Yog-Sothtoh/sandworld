(() => {
  // A/B hook: drops one regional slot's albedo hit, chosen by window.__AB_SLOT (0..2).
  // Weighting happens at draw time because the engine rewrites these uniforms every frame.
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
    const slot = Number(window.__AB_SLOT ?? 2);
    const key = `uRegionHasAlbedo${slot}`;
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
