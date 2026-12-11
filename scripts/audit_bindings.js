(() => {
  const se = window.__worldSandboxApp && window.__worldSandboxApp.engine;
  if (!se) return { error: "no engine" };

  // every asset the page has actually pulled over the wire so far
  const entries = performance.getEntriesByType("resource").filter((e) => e.name.includes("/assets/"));
  const fetched = Array.from(new Set(entries.map((e) => e.name.replace(location.origin, "")))).sort();
  const failed = Array.from(new Set(
    entries.filter((e) => Number(e.responseStatus) >= 400)
      .map((e) => `${e.responseStatus} ${e.name.replace(location.origin, "")}`)
  )).sort();

  // what the planetary surface material has bound right now
  const surface = {};
  se.scene.traverse((o) => {
    const m = o.material;
    if (!m || !m.uniforms || !m.uniforms.uHasSplatAtlas) return;
    if (surface.__done) return;
    surface.__done = true;
    surface.name = m.name || m.type;
    surface.textureSlots = {};
    surface.scalarFlags = {};
    for (const [k, holder] of Object.entries(m.uniforms)) {
      const v = holder && holder.value;
      if (v && v.isTexture) {
        surface.textureSlots[k] = v.image && v.image.width
          ? `${v.image.width}x${v.image.height}${v.flipY ? "" : " (flipY=off)"}`
          : "NO IMAGE";
      } else if (typeof v === "number" && /^(uHas|uShow|uUse|uEnable)/.test(k)) {
        surface.scalarFlags[k] = v;
      }
    }
  });

  const stats = se._backdropInstance && se._backdropInstance.getDebugStats
    ? se._backdropInstance.getDebugStats()
    : null;

  return {
    fetchedCount: fetched.length,
    fetched,
    failed,
    surface,
    stats,
  };
})()
