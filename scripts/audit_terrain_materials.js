(() => {
  // Which material is actually drawn? Group region-slot materials by visibility and count how
  // many distinct uniforms objects exist, so a per-material update cannot be missed.
  const eng = window.__worldSandboxApp?.engine || null;
  const groups = new Map();
  const uniformObjects = new Set();
  let visibleMeshCount = 0;
  let materialsWithoutSlots = 0;
  eng?.scene?.traverse((o) => {
    if (!(o.isMesh || o.isPoints || o.isLine)) return;
    if (o.visible) visibleMeshCount += 1;
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    mats.forEach((m) => {
      if (!m || !m.uniforms || !m.uniforms.uRegionCount) {
        materialsWithoutSlots += 1;
        return;
      }
      uniformObjects.add(m.uniforms);
      const sizes = [0, 1, 2].map((i) => {
        const t = m.uniforms[`uRegionAlbedo${i}`]?.value;
        const img = t && t.image;
        return img ? img.width + "x" + img.height : "none";
      });
      const key = "count=" + m.uniforms.uRegionCount.value + " alb=" + sizes.join(",");
      const g = groups.get(key) || { key: key, materials: 0, visibleMaterials: 0, sampleObject: null };
      g.materials += 1;
      if (o.visible) {
        g.visibleMaterials += 1;
        if (!g.sampleObject) g.sampleObject = o.type + ":" + (o.name || "?");
      }
      groups.set(key, g);
    });
  });
  return JSON.stringify({
    visibleMeshCount: visibleMeshCount,
    materialsWithoutRegionSlots: materialsWithoutSlots,
    distinctUniformObjects: uniformObjects.size,
    groups: [...groups.values()],
  });
})()
