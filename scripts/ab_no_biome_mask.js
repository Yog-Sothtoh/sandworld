(() => {
  // A/B hook: disables the biome mask samplers entirely so the shader falls back to its
  // procedural climate weights. Isolates whether the pale basin wash is the biome mask.
  let applied = false;
  const attach = () => {
    if (applied) return;
    const eng = window.__worldSandboxApp?.engine || null;
    let mat = null;
    eng?.scene?.traverse((o) => {
      if (mat) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.uniforms && m.uniforms.uHasBiomeMaskMap) mat = m;
    });
    if (!mat) return;
    applied = true;
    const u = mat.uniforms;
    const prev = mat.onBeforeRender;
    mat.onBeforeRender = function (...args) {
      u.uHasBiomeMaskMap.value = 0;
      if (u.uHasBiomeMaskFocus) u.uHasBiomeMaskFocus.value = 0;
      if (prev) prev.apply(this, args);
    };
    window.__abNoBiomeMask = true;
  };
  const timer = setInterval(attach, 120);
  setTimeout(() => clearInterval(timer), 120000);
})()
