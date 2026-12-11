// Focused raycast at the suspicious flat region vs a normal region: report which chunk and
// whether the hit triangle belongs to the core grid or to the skirt band.
(() => {
  const se = window.__worldSandboxApp?.engine;
  if (!se) return { error: "no engine" };
  const cam = se.camera;
  const V = cam.position.constructor;
  const dir = cam.getWorldDirection(new V());
  const right = new V().crossVectors(dir, cam.up).normalize();
  const upv = new V().crossVectors(right, dir).normalize();
  const ty = Math.tan(((cam.fov * Math.PI) / 180) / 2);
  const aspect = cam.aspect || 16 / 9;

  const chunks = [];
  se.scene.traverse((o) => { if (/^cdlod_f\d+_d\d+$/.test(o.name || "")) chunks.push(o); });

  function pick(nx, ny) {
    const rdir = new V().copy(dir).addScaledVector(right, nx * ty * aspect).addScaledVector(upv, ny * ty).normalize();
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
        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        const hx = rdir.y * e2z - rdir.z * e2y, hy = rdir.z * e2x - rdir.x * e2z, hz = rdir.x * e2y - rdir.y * e2x;
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-10) continue;
        const inv = 1 / det;
        const sx = ox - ax, sy = oy - ay, sz = oz - az;
        const u = (sx * hx + sy * hy + sz * hz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (rdir.x * qx + rdir.y * qy + rdir.z * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (tt <= 1e-4) continue;
        if (!best || tt < best.t) {
          const hxp = ox + rdir.x * tt, hyp = oy + rdir.y * tt, hzp = oz + rdir.z * tt;
          const coreTris = Math.pow(20, 2) * 2;
          best = {
            name: m.name,
            t: Number(tt.toFixed(3)),
            hitRadius: Number(Math.hypot(hxp, hyp, hzp).toFixed(4)),
            triIndex: Math.floor(t / 3),
            isSkirt: Math.floor(t / 3) >= coreTris,
            edgeLen: Number(Math.max(
              Math.hypot(bx - ax, by - ay, bz - az),
              Math.hypot(cx - bx, cy - by, cz - bz),
              Math.hypot(ax - cx, ay - cy, az - cz),
            ).toFixed(4)),
            // triangle normal vs radial -> flatness
            radialDot: (() => {
              const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
              const nl = Math.hypot(nx, ny, nz) || 1;
              const rl = Math.hypot(hxp, hyp, hzp) || 1;
              return Number(Math.abs((nx * hxp + ny * hyp + nz * hzp) / (nl * rl)).toFixed(3));
            })(),
          };
        }
      }
    }
    return best;
  }

  const probes = {
    sheet_center: [-0.625, 0.444],
    sheet_left: [-0.85, 0.30],
    outside_mountain: [-0.125, 0.667],
    below_water: [-0.3, -0.55],
  };
  const out = {};
  for (const k of Object.keys(probes)) out[k] = pick(probes[k][0], probes[k][1]);
  return out;
})()
