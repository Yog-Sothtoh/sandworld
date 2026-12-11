// Diagnose CDLOD chunk geometry for seam / degenerate-triangle defects.
// Reports per-chunk max edge length, degenerate triangles, and NaN vertices.
(() => {
  const se = window.__worldSandboxApp?.engine;
  if (!se) return { error: "no engine" };
  const cam = se.camera;
  const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;

  const rows = [];
  let totalMeshes = 0;
  let visibleMeshes = 0;
  let nanChunks = 0;

  se.scene.traverse((o) => {
    if (!o.isMesh) return;
    if (!/^cdlod_f\d+_d\d+$/.test(o.name || "")) return;
    totalMeshes++;
    if (!o.visible) return;
    visibleMeshes++;

    const pos = o.geometry?.attributes?.position;
    const idx = o.geometry?.index;
    if (!pos || !idx) return;
    const arr = pos.array;
    const ia = idx.array;

    let nan = 0;
    for (let i = 0; i < arr.length; i++) {
      if (!Number.isFinite(arr[i])) { nan++; }
    }
    if (nan > 0) nanChunks++;

    // Edge-length statistics in world units.
    let maxEdge = 0;
    let sumEdge = 0;
    let edgeCount = 0;
    let hugeTris = 0;
    const triCount = ia.length / 3;
    const chunkArcGuess = (2 * Math.PI * R) / Math.pow(2, Number((o.name.match(/_d(\d+)$/) || [0, 0])[1]));
    for (let t = 0; t < triCount; t++) {
      const a = ia[t * 3] * 3, b = ia[t * 3 + 1] * 3, c = ia[t * 3 + 2] * 3;
      const ax = arr[a], ay = arr[a + 1], az = arr[a + 2];
      const bx = arr[b], by = arr[b + 1], bz = arr[b + 2];
      const cx2 = arr[c], cy2 = arr[c + 1], cz2 = arr[c + 2];
      const e1 = Math.hypot(bx - ax, by - ay, bz - az);
      const e2 = Math.hypot(cx2 - bx, cy2 - by, cz2 - bz);
      const e3 = Math.hypot(ax - cx2, ay - cy2, az - cz2);
      const m = Math.max(e1, e2, e3);
      if (m > maxEdge) maxEdge = m;
      sumEdge += m;
      edgeCount++;
      if (m > 0.25) hugeTris++;
    }

    const center = o.position;
    const dist = center.distanceTo(cam.position);
    rows.push({
      name: o.name,
      tris: triCount,
      maxEdge: Number(maxEdge.toFixed(4)),
      avgEdge: Number((sumEdge / Math.max(1, edgeCount)).toFixed(4)),
      hugeTris,
      nan,
      distToCam: Number(dist.toFixed(3)),
      chunkArcGuess: Number(chunkArcGuess.toFixed(3)),
      renderOrder: o.renderOrder,
      material: o.material?.type + (o.material?.wireframe ? ":wire" : ""),
      depthWrite: o.material?.depthWrite,
      transparent: o.material?.transparent,
    });
  });

  rows.sort((a, b) => b.maxEdge - a.maxEdge);
  return {
    planetRadius: R,
    totalMeshes,
    visibleMeshes,
    nanChunks,
    camera: [cam.position.x, cam.position.y, cam.position.z].map((v) => Number(v.toFixed(2))),
    cameraAlt: Number((cam.position.length() - R).toFixed(3)),
    worstByMaxEdge: rows.slice(0, 14),
    nearest: rows.slice().sort((a, b) => a.distToCam - b.distToCam).slice(0, 8),
  };
})()
