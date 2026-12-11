(() => {
  const se = window.__worldSandboxApp && window.__worldSandboxApp.engine;
  const bd = se && se._backdropInstance;
  if (!bd || !bd.object3D) return { error: "no backdrop" };
  const out = [];
  bd.object3D.traverse((o) => {
    const m = o.material;
    if (!m || !m.uniforms) return;
    const u = m.uniforms;
    if (!u.uTemporalGlobal) return;
    const vec = (v) => (v && v.toArray ? v.toArray().map((x) => Math.round(x * 1000) / 1000) : null);
    out.push({
      mat: m.name || m.type,
      temporalGlobal: vec(u.uTemporalGlobal.value),
      tuning: vec(u.uTemporalTuning?.value),
      observerFilter: vec(u.uObserverFilter?.value),
      seaLevel: u.uSeaLevel?.value,
      anchor: vec(u.uTemporalAnchor?.value),
      cameraAlt: u.uCameraAlt?.value,
    });
  });
  return { materials: out.slice(0, 4), count: out.length };
})()
