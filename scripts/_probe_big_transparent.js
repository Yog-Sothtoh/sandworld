// Rank every TRANSPARENT mesh in backdrop_root by how much of the screen it plausibly covers,
// so the huge translucent facet that sits in front of the terrain can be named.
(() => {
  const se = window.__worldSandboxApp?.engine;
  if (!se) return { error: "no engine" };
  const cam = se.camera;
  const renderer = se.renderer;
  const vpH = renderer.domElement.height;
  const pxPerUnitAt = (d) => (vpH / (2 * Math.tan(((cam.fov * Math.PI) / 180) / 2))) / Math.max(1e-4, d);
  const V = cam.position.constructor;

  let root = null;
  se.scene.traverse((o) => { if (o.name === "backdrop_root") root = o; });
  if (!root) return { error: "no backdrop_root" };

  function chain(o) {
    const out = [];
    let p = o;
    while (p && out.length < 6) { out.push(p.name || p.type); p = p.parent; }
    return out.join(" < ");
  }

  const rows = [];
  root.traverse((o) => {
    if (!o.isMesh || !o.material || !o.material.transparent) return;
    if (o.isInstancedMesh) return;
    o.updateMatrixWorld();
    const e = o.matrixWorld.elements;
    const sx = Math.hypot(e[0], e[1], e[2]);
    const geo = o.geometry;
    const bs = geo?.boundingSphere;
    const wp = o.getWorldPosition(new V());
    const dist = wp.distanceTo(cam.position);
    const worldR = bs ? bs.radius * sx : 0;
    // closest approach of the bounding sphere to the camera
    const near = Math.max(0.001, dist - worldR);
    rows.push({
      chain: chain(o),
      dist: Number(dist.toFixed(2)),
      worldR: Number(worldR.toFixed(2)),
      screenRadiusPx: Math.round(worldR * pxPerUnitAt(near)),
      opacity: o.material.opacity,
      depthWrite: o.material.depthWrite,
      renderOrder: o.renderOrder,
      tris: Math.floor((geo?.index?.count || 0) / 3),
      visible: o.visible,
    });
  });

  rows.sort((a, b) => b.screenRadiusPx - a.screenRadiusPx);
  return { total: rows.length, top: rows.slice(0, 14) };
})()
