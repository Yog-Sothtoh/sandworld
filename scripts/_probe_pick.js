// Pick the artifact with a manual Moller-Trumbore raycast (no THREE handle needed in page),
// and audit whether coarse chunks stay visible underneath their own children.
(() => {
  const se = window.__worldSandboxApp?.engine;
  if (!se) return { error: "no engine" };
  const cam = se.camera;
  const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;

  const chunks = [];
  se.scene.traverse((o) => {
    if (o.isMesh && /^cdlod_f\d+_d\d+$/.test(o.name || "")) chunks.push(o);
  });

  const visible = chunks.filter((m) => m.visible).map((m) => ({
    name: m.name,
    depth: Number((m.name.match(/_d(\d+)$/) || [0, 0])[1]),
    center: [m.position.x, m.position.y, m.position.z],
    dist: m.position.distanceTo(cam.position),
    bsRadius: m.geometry?.boundingSphere?.radius || 0,
  }));

  // --- parent-under-child audit -------------------------------------------------
  const overlaps = [];
  for (let i = 0; i < visible.length; i++) {
    for (let j = 0; j < visible.length; j++) {
      if (i === j) continue;
      const a = visible[i], b = visible[j];
      if (a.depth >= b.depth) continue; // a must be the coarser one
      const d = Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1], a.center[2] - b.center[2]);
      // Coarse chunk fully contains the fine one if the fine centre sits well inside.
      if (d < a.bsRadius * 0.55) {
        overlaps.push({ coarse: a.name, coarseDepth: a.depth, fine: b.name, fineDepth: b.depth, sep: Number(d.toFixed(2)) });
      }
    }
  }

  // --- manual raycast -----------------------------------------------------------
  const dir = cam.getWorldDirection(new (cam.position.constructor)());
  const right = new (cam.position.constructor)().crossVectors(dir, cam.up).normalize();
  const upv = new (cam.position.constructor)().crossVectors(right, dir).normalize();
  const fovY = (cam.fov * Math.PI) / 180;
  const aspect = cam.aspect || 16 / 9;

  function pickAt(nx, ny) {
    // nx,ny in NDC (-1..1)
    const ty = Math.tan(fovY / 2);
    const rdir = new (cam.position.constructor)()
      .copy(dir)
      .addScaledVector(right, nx * ty * aspect)
      .addScaledVector(upv, ny * ty)
      .normalize();
    const ox = cam.position.x, oy = cam.position.y, oz = cam.position.z;
    let best = null;
    for (const m of chunks) {
      if (!m.visible) continue;
      const pos = m.geometry?.attributes?.position;
      const idx = m.geometry?.index;
      if (!pos || !idx) continue;
      const arr = pos.array, ia = idx.array;
      const px = m.position.x, py = m.position.y, pz = m.position.z;
      for (let t = 0; t < ia.length; t += 3) {
        const a3 = ia[t] * 3, b3 = ia[t + 1] * 3, c3 = ia[t + 2] * 3;
        const ax = arr[a3] + px, ay = arr[a3 + 1] + py, az = arr[a3 + 2] + pz;
        const bx = arr[b3] + px, by = arr[b3 + 1] + py, bz = arr[b3 + 2] + pz;
        const cx = arr[c3] + px, cy = arr[c3 + 1] + py, cz = arr[c3 + 2] + pz;
        // edges
        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        const hx = rdir.y * e2z - rdir.z * e2y;
        const hy = rdir.z * e2x - rdir.x * e2z;
        const hz = rdir.x * e2y - rdir.y * e2x;
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-9) continue;
        const inv = 1 / det;
        const sx = ox - ax, sy = oy - ay, sz = oz - az;
        const u = (sx * hx + sy * hy + sz * hz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (rdir.x * qx + rdir.y * qy + rdir.z * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (tt <= 1e-4) continue;
        if (!best || tt < best.t) {
          const hx2 = ox + rdir.x * tt, hy2 = oy + rdir.y * tt, hz2 = oz + rdir.z * tt;
          best = {
            name: m.name,
            t: Number(tt.toFixed(3)),
            hitRadius: Number(Math.hypot(hx2, hy2, hz2).toFixed(4)),
            aboveSurface: Number((Math.hypot(hx2, hy2, hz2) - R).toFixed(4)),
            triVerts: [a3, b3, c3],
            edgeLen: Number(Math.max(
              Math.hypot(bx - ax, by - ay, bz - az),
              Math.hypot(cx - bx, cy - by, cz - bz),
              Math.hypot(ax - cx, ay - cy, az - cz),
            ).toFixed(3)),
          };
        }
      }
    }
    return best;
  }

  const picks = [];
  for (const [nx, ny] of [[0, -0.25], [0, -0.45], [0.15, -0.35], [-0.2, -0.3], [0, 0], [0, 0.3]]) {
    picks.push({ nx, ny, hit: pickAt(nx, ny) });
  }

  const depthHist = {};
  visible.forEach((v) => { depthHist[v.depth] = (depthHist[v.depth] || 0) + 1; });

  return {
    planetRadius: R,
    cameraAlt: Number((cam.position.length() - R).toFixed(3)),
    chunkCount: chunks.length,
    visibleCount: visible.length,
    depthHistogram: depthHist,
    overlaps: overlaps.slice(0, 10),
    overlapCount: overlaps.length,
    picks,
  };
})()
