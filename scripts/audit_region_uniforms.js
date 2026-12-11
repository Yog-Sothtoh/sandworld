(() => {
  try {
    const eng = window.__worldSandboxApp?.engine || null;
    let mat = null;
    eng?.scene?.traverse((o) => {
      if (mat) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.uniforms && m.uniforms.uRegionCount) mat = m;
    });
    const u = mat?.uniforms || null;
    return JSON.stringify({
      stripped: !!window.__abStrippedRegionAlbedo,
      regionCount: u?.uRegionCount?.value ?? null,
      hasAlb0: u?.uRegionHasAlbedo0?.value ?? null,
      hasAlb1: u?.uRegionHasAlbedo1?.value ?? null,
      hasAlb2: u?.uRegionHasAlbedo2?.value ?? null,
      w0: u?.uRegionWeight0?.value ?? null,
      w1: u?.uRegionWeight1?.value ?? null,
      w2: u?.uRegionWeight2?.value ?? null,
    });
  } catch (e) {
    return JSON.stringify({ error: String((e && e.message) || e) });
  }
})()
