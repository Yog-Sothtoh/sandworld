// Full-scene pick: find which object actually forms the giant flat facet.
// Reports the nearest hit per screen point across every visible mesh.
(() => {
  const se = window.__worldSandboxApp?.engine;
  if (!se) return { error: "no engine" };
  const cam = se.camera;
  const R = se._backdropInstance?.getPlanetRadius?.() || 10.0;
  const V = cam.position.constructor;

  const meshes = [];
  se.scene.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.visible) return;
    if (!o.geometry?.attributes?.position) return;
    meshes.push(o);
  });

  const dir = cam.getWorldDirection(new V());
  const right = new V().crossVectors(dir, cam.up).normalize();
  const upv = new V().crossVectors(right, dir).normalize();
  const fovY = (cam.fov * Math.PI) / 180;
  const aspect = cam.aspect || 16 / 9;
  const ty = Math.tan(fovY / 2);

  function pickAt(nx, ny) {
    const rdir = new V().copy(dir)
      .addScaledVector(right, nx * ty * aspect)
      .addScaledVector(upv, ny * ty).normalize();
    const ox = cam.position.x, oy = cam.position.y, oz = cam.position.z;
    let best = null;
    for (const m of meshes) {
      const pos = m.geometry.attributes.position;
      const idx = m.geometry.index;
      const arr = pos.array;
      const mw = m.matrixWorld ? m.matrixWorld.elements : null;
      const px = mw ? mw[12] : m.position.x, py = mw ? mw[13] : m.position.y, pz = mw ? mw[14] : m.position.z;
      const count = idx ? idx.count : pos.count;
      const ia = idx ? idx.array : null;
      for (let t = 0; t < count; t += 3) {
        const a3 = (ia ? ia[t] : t) * 3;
        const b3 = (ia ? ia[t + 1] : t + 1) * 3;
        const c3 = (ia ? ia[t + 2] : t + 2) * 3;
        const ax = arr[a3] + px, ay = arr[a3 + 1] + py, az = arr[a3 + 2] + pz;
        const bx = arr[b3] + px, by = arr[b3 + 1] + py, bz = arr[b3 + 2] + pz;
        const cx = arr[c3] + px, cy = arr[c3 + 1] + py, cz = arr[c3 + 2] + pz;
        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        const hx = rdir.y * e2z - rdir.z * e2y;
        const hy = rdir.z * e2x - rdir.x * e2z;
        const hz = rdir.x * e2y - rdir.y * e2x;
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-10) continue;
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
          best = {
            name: m.name || m.type,
            t: Number(tt.toFixed(3)),
            hitRadius: Number((Math.hypot(ox + rdir.x * tt, oy + rdir.y * tt, oz + rdir.z * tt)).toFixed(4)),
            edgeLen: Number(Math.max(
              Math.hypot(bx - ax, by - ay, bz - az),
              Math.hypot(cx - bx, cy - by, cz - bz),
              Math.hypot(ax - cx, ay - cy, az - cz),
            ).toFixed(3)),
            mat: m.material?.type,
            transparent: !!m.material?.transparent,
          };
        }
      }
    }
    return best;
  }

  const picks = [];
  for (const [nx, ny] of [[0, -0.25], [0, -0.5], [0.2, -0.4], [-0.25, -0.35], [0, 0], [0, 0.35], [0, 0.6]]) {
    picks.push({ nx, ny, hit: pickAt(nx, ny) });
  }
  return {
    planetRadius: R,
    cameraAlt: Number((cam.position.length() - R).toFixed(3)),
    meshCount: meshes.length,
    picks,
  };
})()
