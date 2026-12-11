(() => {
  const app = window.__worldSandboxApp;
  const se = app && app.engine;
  if (!se || !se.scene) return { error: "engine/scene unavailable" };
  const scene = se.scene;
  const out = [];
  scene.traverse((o) => {
    const ud = o.userData || {};
    if (ud.detailLevel === undefined) return;
    let instances = 0;
    let tris = 0;
    o.traverse((c) => {
      if (!c.isInstancedMesh) return;
      instances += c.count;
      const g = c.geometry;
      const base = g ? (g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0)) : 0;
      tris += base * c.count;
    });
    out.push({
      name: o.name,
      angRad: Math.round((ud.detailAngRad || 0) * 10000) / 10000,
      detail: Math.round((ud.detailLevel || 0) * 1000) / 1000,
      instances,
      tris: Math.round(tris),
    });
  });
  return { cities: out, camera: se.camera ? { pos: se.camera.position.toArray().map((v) => Math.round(v * 100) / 100) } : null };
})()
