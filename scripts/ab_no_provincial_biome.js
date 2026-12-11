(() => {
  // A/B hook: force the provincial biome focus off after the region slots settle, so the
  // shader falls back to the global 4K biome mask. Used to measure what the provincial
  // biome_4k layers actually contribute at a fixed camera pose.
  let applied = false;
  const timer = setInterval(() => {
    try {
      const app = window.__worldSandboxApp || null;
      const eng = app?.engine || null;
      let mat = null;
      eng?.scene?.traverse((o) => {
        if (mat) return;
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (m && m.uniforms && m.uniforms.uRegionAlbedo0) mat = m;
      });
      if (!mat) return;
      if (mat.uniforms.uHasBiomeMaskFocus) mat.uniforms.uHasBiomeMaskFocus.value = 0.0;
      if (mat.uniforms.uHasRoadMaskFocus) mat.uniforms.uHasRoadMaskFocus.value = 0.0;
      applied = true;
    } catch (e) {
      /* keep polling */
    }
  }, 120);
  setTimeout(() => clearInterval(timer), 60000);
  window.__WS_AB_PROVINCIAL_BIOME__ = () => applied;
})();
