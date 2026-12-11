(() => {
  // Region-streaming cache state: count cap plus byte budget, and the active slots in use.
  try {
    const inst = window.__worldSandboxApp?.engine?._backdropInstance || null;
    if (!inst || !inst.getStats) return JSON.stringify({ error: "no backdrop instance" });
    const s = inst.getStats();
    return JSON.stringify({
      cached: s.detailRegionsCached ?? null,
      cacheMB: s.detailRegionsCacheMB ?? null,
      loaded: s.detailRegionsLoaded ?? null,
      total: s.detailRegionsTotal ?? null,
      activeSlots: s.activeSlots ?? null,
      slotWeights: s.slotWeights ?? null,
    });
  } catch (e) {
    return JSON.stringify({ error: String((e && e.message) || e) });
  }
})()
