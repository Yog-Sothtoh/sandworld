// Identify the giant-triangle meshes: rank every visible mesh by its longest triangle edge,
// and dump the parent chain + material signature so the owner plugin is unambiguous.
(() => {
  const se = window.__worldSandboxApp?.engine;
  if (!se) return { error: "no engine" };
  const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;

  function chain(o) {
    const out = [];
    let p = o;
    while (p && out.length < 7) {
      out.push(p.name || p.type);
      p = p.parent;
    }
    return out.join(" < ");
  }

  const rows = [];
  se.scene.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.visible) return;
    const pos = o.geometry?.attributes?.position;
    if (!pos) return;
    const arr = pos.array;
    const idx = o.geometry.index;
    const ia = idx ? idx.array : null;
    const count = idx ? idx.count : pos.count;
    let maxEdge = 0;
    let maxTri = null;
    // Sample at most 6000 triangles per mesh: we only need the worst offender.
    const stride = Math.max(3, Math.floor(count / 3 / 6000) * 3);
    for (let t = 0; t < count; t += stride) {
      const a3 = (ia ? ia[t] : t) * 3;
      const b3 = (ia ? ia[t + 1] : t + 1) * 3;
      const c3 = (ia ? ia[t + 2] : t + 2) * 3;
      const e = Math.max(
        Math.hypot(arr[b3] - arr[a3], arr[b3 + 1] - arr[a3 + 1], arr[b3 + 2] - arr[a3 + 2]),
        Math.hypot(arr[c3] - arr[b3], arr[c3 + 1] - arr[b3 + 1], arr[c3 + 2] - arr[b3 + 2]),
        Math.hypot(arr[a3] - arr[c3], arr[a3 + 1] - arr[c3 + 1], arr[a3 + 2] - arr[c3 + 2]),
      );
      if (e > maxEdge) {
        maxEdge = e;
        maxTri = [arr[a3], arr[a3 + 1], arr[a3 + 2]];
      }
    }
    if (maxEdge <= 0) return;
    rows.push({
      name: o.name || o.type,
      chain: chain(o),
      tris: Math.floor(count / 3),
      maxEdge: Number(maxEdge.toFixed(3)),
      mat: o.material?.type,
      matName: o.material?.name || "",
      transparent: !!o.material?.transparent,
      opacity: o.material?.opacity,
      depthWrite: o.material?.depthWrite,
      depthTest: o.material?.depthTest,
      renderOrder: o.renderOrder,
      visible: o.visible,
      sampleVert: maxTri ? maxTri.map((v) => Number(v.toFixed(2))) : null,
    });
  });

  rows.sort((a, b) => b.maxEdge - a.maxEdge);
  return {
    planetRadius: R,
    meshCount: rows.length,
    topByMaxEdge: rows.slice(0, 16),
  };
})()
