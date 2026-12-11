(() => {
  try {
    const app = window.__worldSandboxApp || null;
    const eng = app?.engine || null;
    const inst = eng?._backdropInstance || null;
    const dbg = window.__CDLOD_DEBUG__ || null;
    const out = { hasInstance: !!inst, hasDebug: !!dbg };

    const stats = () => {
      try { return inst && inst.getStats ? inst.getStats() : null; } catch (e) { return null; }
    };
    const s = stats();
    out.stats = s ? {
      activeSlots: s.activeSlots,
      activeRoadMaskKey: s.activeRoadMaskKey,
      activeBiomeSplatKey: s.activeBiomeSplatKey,
      uHasBiomeMaskFocus: s.uHasBiomeMaskFocus,
      uHasRoadMaskFocus: s.uHasRoadMaskFocus,
    } : null;

    // Walk the scene to find the terrain material and read the bound region textures.
    let mat = null;
    eng?.scene?.traverse((o) => {
      if (mat) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.uniforms && m.uniforms.uRegionAlbedo0) mat = m;
    });
    if (!mat) { out.uniforms = null; return JSON.stringify(out); }

    const u = mat.uniforms;
    const tex = (t) => {
      if (!t) return null;
      const img = t.image || {};
      return {
        w: img.width || null,
        h: img.height || null,
        src: img.currentSrc ? String(img.currentSrc).replace(/^https?:\/\/[^/]+/, "") : (img.src ? String(img.src).replace(/^https?:\/\/[^/]+/, "") : null),
      };
    };
    out.uniforms = {
      regionCount: u.uRegionCount ? u.uRegionCount.value : null,
      hasBiomeMaskMap: u.uHasBiomeMaskMap ? u.uHasBiomeMaskMap.value : null,
      biomeMaskMap: u.uBiomeMaskMap ? tex(u.uBiomeMaskMap.value) : null,
      hasBiomeFocus: u.uHasBiomeMaskFocus ? u.uHasBiomeMaskFocus.value : null,
      biomeFocus: u.uBiomeMaskFocus ? tex(u.uBiomeMaskFocus.value) : null,
      biomeBounds: u.uBiomeMaskBounds ? u.uBiomeMaskBounds.value.toArray() : null,
      hasRoadFocus: u.uHasRoadMaskFocus ? u.uHasRoadMaskFocus.value : null,
      roadFocus: u.uRoadMaskFocus ? tex(u.uRoadMaskFocus.value) : null,
      albedo0: u.uRegionAlbedo0 ? tex(u.uRegionAlbedo0.value) : null,
      albedo1: u.uRegionAlbedo1 ? tex(u.uRegionAlbedo1.value) : null,
      albedo2: u.uRegionAlbedo2 ? tex(u.uRegionAlbedo2.value) : null,
    };
    return JSON.stringify(out);
  } catch (e) {
    return JSON.stringify({ error: String((e && e.message) || e) });
  }
})()
