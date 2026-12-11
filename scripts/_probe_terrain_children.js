// Enumerate every mesh under planetary_cdlod_terrain with world-space size, transparency and
// projected screen radius — to name the translucent overlay that spans the screen.
(() => {
  const se = window.__worldSandboxApp?.engine;
  if (!se) return { error: "no engine" };
  const cam = se.camera;
  const renderer = se.renderer;
  const vpH = renderer.domElement.height;
  const pxPerUnitAt = (d) => (vpH / (2 * Math.tan(((cam.fov * Math.PI) / 180) / 2))) / Math.max(1e-4, d);

  let root = null;
  se.scene.traverse((o) => { if (o.name === "planetary_cdlod_terrain") root = o; });
  if (!root) return { error: "terrain group not found" };

  const rows = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.updateMatrixWorld();
    const e = o.matrixWorld.elements;
    const sx = Math.hypot(e[0], e[1], e[2]);
    const geo = o.geometry;
    const pos = geo?.attributes?.position;
    const idx = geo?.index;
    const count = idx ? idx.count : (pos ? pos.count : 0);
    // world-space max edge (sampled)
    let maxEdge = 0;
    const arr = pos?.array;
    const ia = idx?.array;
    if (arr) {
      const stride = Math.max(3, Math.floor(count / 3 / 3000) * 3);
      for (let t = 0; t < count; t += stride) {
        const a3 = (ia ? ia[t] : t) * 3, b3 = (ia ? ia[t + 1] : t + 1) * 3;
        if (a3 + 2 >= arr.length || b3 + 2 >= arr.length) break;
        const dx = arr[b3] - arr[a3], dy = arr[b3 + 1] - arr[a3 + 1], dz = arr[b3 + 2] - arr[a3 + 2];
        const d = Math.hypot(dx, dy, dz) * sx;
        if (d > maxEdge) maxEdge = d;
      }
    }
    const wp = o.getWorldPosition(new (cam.position.constructor)());
    const dist = wp.distanceTo(cam.position);
    const bs = geo?.boundingSphere;
    const worldR = bs ? bs.radius * sx : 0;
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    rows.push({
      name: o.name || "(unnamed)",
      tris: Math.floor(count / 3),
      scale: Number(sx.toFixed(4)),
      worldMaxEdge: Number(maxEdge.toFixed(3)),
      worldRadius: Number(worldR.toFixed(3)),
      distToCam: Number(dist.toFixed(2)),
      screenRadiusPx: Math.round(worldR * pxPerUnitAt(dist)),
      mats: mats.map((m) => `${m.type}${m.transparent ? ":tr" : ""}${m.opacity < 1 ? ":op" + Number(m.opacity).toFixed(2) : ""}`).join(","),
      visible: o.visible,
      renderOrder: o.renderOrder,
    });
  });

  rows.sort((a, b) => b.screenRadiusPx - a.screenRadiusPx);
  return {
    total: rows.length,
    transparentOnes: rows.filter((r) => r.mats.includes(":tr")).slice(0, 12),
    biggestOnScreen: rows.slice(0, 12),
  };
})()
