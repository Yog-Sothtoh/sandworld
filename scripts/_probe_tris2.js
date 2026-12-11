(() => {
  const app = window.__worldSandboxApp;
  const se = app && app.engine;
  if (!se || !se.scene) return { error: "engine/scene unavailable" };
  const scene = se.scene;
  const tri = (g) => {
    if (!g) return 0;
    if (g.index) return g.index.count / 3;
    const p = g.attributes && g.attributes.position;
    return p ? p.count / 3 : 0;
  };
  const effVisible = (o) => {
    let p = o;
    while (p) { if (!p.visible) return false; p = p.parent; }
    return true;
  };
  const rows = [];
  let instTris = 0, meshTris = 0;
  scene.traverse((o) => {
    if (!(o.isMesh || o.isInstancedMesh)) return;
    if (!effVisible(o)) return;
    const base = tri(o.geometry);
    const count = o.isInstancedMesh ? (o.count || 1) : 1;
    const t = base * count;
    if (!t) return;
    if (o.isInstancedMesh) instTris += t; else meshTris += t;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    rows.push({
      name: o.name || "(unnamed)",
      parent: o.parent ? (o.parent.name || o.parent.type) : "-",
      inst: o.isInstancedMesh ? count : 0,
      base: Math.round(base),
      tris: Math.round(t),
      mat: m ? (m.name || m.type) : "-",
      castShadow: o.castShadow ? 1 : 0,
    });
  });
  rows.sort((a, b) => b.tris - a.tris);
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.name}|${r.parent}`;
    let g = groups.get(key);
    if (!g) { g = { name: r.name, parent: r.parent, tris: 0, n: 0, inst: 0 }; groups.set(key, g); }
    g.tris += r.tris; g.n += 1; g.inst = Math.max(g.inst, r.inst);
  }
  const grouped = [...groups.values()].sort((a, b) => b.tris - a.tris).slice(0, 18);
  return {
    instancedTris: Math.round(instTris),
    plainMeshTris: Math.round(meshTris),
    topObjects: rows.slice(0, 12),
    topGroups: grouped,
  };
})()
