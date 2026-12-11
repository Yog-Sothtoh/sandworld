(() => {
  const app = window.__worldSandboxApp;
  const se = app && app.engine;
  if (!se || !se.scene) return { error: "engine/scene unavailable" };
  const scene = se.scene;
  const cam = se.camera;
  const frustum = new (window.THREE ? window.THREE.Frustum : Object)();
  const rows = [];
  const rootNameOf = (o) => {
    let r = o;
    let name = "(detached)";
    while (r) {
      if (!r.parent || r.parent === scene) { name = r.name || r.type; break; }
      r = r.parent;
    }
    return name;
  };
  const effVisible = (o) => {
    let p = o;
    while (p) { if (!p.visible) return false; p = p.parent; }
    return true;
  };
  const triCount = (g) => {
    if (!g) return 0;
    if (g.index) return g.index.count / 3;
    const pos = g.attributes && g.attributes.position;
    return pos ? pos.count / 3 : 0;
  };
  const byRoot = new Map();
  scene.traverse((o) => {
    if (!o.isMesh && !o.isInstancedMesh && !o.isPoints && !o.isLine) return;
    if (!effVisible(o)) return;
    const g = o.geometry;
    let tris = triCount(g);
    const inst = o.isInstancedMesh ? (o.count || 1) : 1;
    tris *= inst;
    if (!tris) return;
    const root = rootNameOf(o);
    let rec = byRoot.get(root);
    if (!rec) { rec = { root, tris: 0, meshes: 0, instanced: 0, calls: 0, mats: new Set() }; byRoot.set(root, rec); }
    rec.tris += tris;
    rec.meshes += 1;
    if (o.isInstancedMesh) rec.instanced += 1;
    rec.calls += 1;
    const m = o.material;
    if (Array.isArray(m)) m.forEach((x) => x && rec.mats.add(x.uuid));
    else if (m) rec.mats.add(m.uuid);
  });
  for (const rec of byRoot.values()) {
    rows.push({ root: rec.root, tris: Math.round(rec.tris), meshes: rec.meshes, instanced: rec.instanced, calls: rec.calls, mats: rec.mats.size });
  }
  rows.sort((a, b) => b.tris - a.tris);
  const total = rows.reduce((s, r) => s + r.tris, 0);
  return {
    totalTris: total,
    totalCalls: rows.reduce((s, r) => s + r.calls, 0),
    top: rows.slice(0, 14),
    rootCount: rows.length,
  };
})()
