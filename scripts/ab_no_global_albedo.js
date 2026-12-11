(() => {
  // A/B hook: disables the global planet albedo sampler so the base layer falls back to the
  // procedural palette. Used to identify whether the pale wash comes from the planet map.
  let applied = false;
  const attach = () => {
    if (applied) return;
    const eng = window.__worldSandboxApp?.engine || null;
    let mat = null;
    eng?.scene?.traverse((o) => {
      if (mat) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.uniforms && m.uniforms.uHasAlbedoMap) mat = m;
    });
    if (!mat) return;
    applied = true;
    const u = mat.uniforms;
    const prev = mat.onBeforeRender;
    mat.onBeforeRender = function (...args) {
      u.uHasAlbedoMap.value = 0;
      if (prev) prev.apply(this, args);
    };
    window.__abNoGlobalAlbedo = true;
  };
  const timer = setInterval(attach, 120);
  setTimeout(() => clearInterval(timer), 120000);
})()
