(() => {
  const se = window.__worldSandboxApp?.engine;
  const out = { hideResult: window.__HIDE_RESULT || null, hiddenMats: 0, terrainMats: [] };
  se?.scene?.traverse((o) => {
    const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of ms) if (m.visible === false) out.hiddenMats++;
    if (/^cdlod_f/.test(o.name || "")) {
      const m = o.material;
      out.terrainMats.push({ name: o.name, matVisible: m?.visible, matType: m?.type, meshVisible: o.visible });
    }
  });
  out.terrainMats = out.terrainMats.slice(0, 3);
  return out;
})()
