// Owner identification: for a fixed screen point, list EVERY mesh the ray crosses, ordered by
// distance, with parent chain + world scale, so the giant transparent facet has a name.
(() => {
  const se = window.__worldSandboxApp?.engine;
  if (!se) return { error: "no engine" };
  const cam = se.camera;
  const V = cam.position.constructor;

  const meshes = [];
  se.scene.traverse((o) => {
    if (o.isMesh && o.visible && o.geometry?.attributes?.position) meshes.push(o);
  });

  const dir = cam.getWorldDirection(new V());
  const right = new V().crossVectors(dir, cam.up).normalize();
  const upv = new V().crossVectors(right, dir).normalize();
  const ty = Math.tan(((cam.fov * Math.PI) / 180) / 2);
  const aspect = cam.aspect || 16 / 9;

  function chain(o) {
    const out = [];
    let p = o;
    while (p && out.length < 8) { out.push(p.name || p.type); p = p.parent; }
    return out.join(" < ");
  }

  function castsAt(nx, ny) {
    const rdir = new V().copy(dir).addScaledVector(right, nx * ty * aspect).addScaledVector(upv, ny * ty).normalize();
    const ox = cam.position.x, oy = cam.position.y, oz = cam.position.z;
    const hits = [];
    for (const m of meshes) {
      const pos = m.geometry.attributes.position;
      const idx = m.geometry.index;
      const arr = pos.array;
      const ia = idx ? idx.array : null;
      const count = idx ? idx.count : pos.count;
      m.updateMatrixWorld();
      const e = m.matrixWorld.elements;
      let best = null;
      for (let t = 0; t < count; t += 3) {
        const a3 = (ia ? ia[t] : t) * 3, b3 = (ia ? ia[t + 1] : t + 1) * 3, c3 = (ia ? ia[t + 2] : t + 2) * 3;
        const ax = arr[a3], ay = arr[a3 + 1], az = arr[a3 + 2];
        const bx = arr[b3], by = arr[b3 + 1], bz = arr[b3 + 2];
        const cx = arr[c3], cy = arr[c3 + 1], cz = arr[c3 + 2];
        // world = M * local (assume no shear; use full 4x4 for correctness)
        const w0x = e[0] * ax + e[4] * ay + e[8] * az + e[12];
        const w0y = e[1] * ax + e[5] * ay + e[9] * az + e[13];
        const w0z = e[2] * ax + e[6] * ay + e[10] * az + e[14];
        const w1x = e[0] * bx + e[4] * by + e[8] * bz + e[12];
        const w1y = e[1] * bx + e[5] * by + e[9] * bz + e[13];
        const w1z = e[2] * bx + e[6] * by + e[10] * bz + e[14];
        const w2x = e[0] * cx + e[4] * cy + e[8] * cz + e[12];
        const w2y = e[1] * cx + e[5] * cy + e[9] * cz + e[13];
        const w2z = e[2] * cx + e[6] * cy + e[10] * cz + e[14];
        const e1x = w1x - w0x, e1y = w1y - w0y, e1z = w1z - w0z;
        const e2x = w2x - w0x, e2y = w2y - w0y, e2z = w2z - w0z;
        const hx = rdir.y * e2z - rdir.z * e2y, hy = rdir.z * e2x - rdir.x * e2z, hz = rdir.x * e2y - rdir.y * e2x;
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-10) continue;
        const inv = 1 / det;
        const sx = ox - w0x, sy = oy - w0y, sz = oz - w0z;
        const u = (sx * hx + sy * hy + sz * hz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (rdir.x * qx + rdir.y * qy + rdir.z * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (tt <= 1e-4) continue;
        if (!best || tt < best.t) {
          best = {
            t: Number(tt.toFixed(3)),
            edge: Number(Math.max(
              Math.hypot(e1x, e1y, e1z),
              Math.hypot(w2x - w1x, w2y - w1y, w2z - w1z),
              Math.hypot(w0x - w2x, w0y - w2y, w0z - w2z),
            ).toFixed(3)),
          };
        }
      }
      if (best) {
        hits.push({
          chain: chain(m),
          t: best.t,
          worldEdge: best.edge,
          tris: Math.floor(count / 3),
          mat: m.material?.type,
          matName: m.material?.name || "",
          transparent: !!m.material?.transparent,
          depthWrite: m.material?.depthWrite,
          renderOrder: m.renderOrder,
          scale: [e[0], e[5], e[10]].map((s) => Number(Math.hypot(s, 0).toFixed(4))),
        });
      }
    }
    hits.sort((a, b) => a.t - b.t);
    return hits.slice(0, 6);
  }

  return {
    cameraAlt: Number((cam.position.length() - (se._backdropInstance?.getPlanetRadius?.() || 10)).toFixed(3)),
    at_0_0: castsAt(0, 0),
    at_02_m04: castsAt(0.2, -0.4),
  };
})()
