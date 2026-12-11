(() => {
  const se = window.__worldSandboxApp.engine;
  const THREE = window.THREE || null;
  const R = se._backdropInstance?.getPlanetRadius?.() || 0;
  const tgt = se.controls.target;
  const camAlt = se.camera.position.length() - R;
  let nCast = 0;
  let maxR = 0;
  let maxWallH = 0;
  const box = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
  const tmp = { x: 0, y: 0, z: 0 };
  se.scene.traverse((o) => {
    if (!o.isMesh || !o.castShadow || !o.geometry) return;
    nCast++;
    const g = o.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const c = g.boundingSphere.center.clone().applyMatrix4(o.matrixWorld);
    const d = Math.hypot(c.x - tgt.x, c.y - tgt.y, c.z - tgt.z);
    if (d > maxR) maxR = d;
    const rad = g.boundingSphere.radius;
    if (rad > maxWallH) maxWallH = rad;
    box.min[0] = Math.min(box.min[0], c.x); box.min[1] = Math.min(box.min[1], c.y); box.min[2] = Math.min(box.min[2], c.z);
    box.max[0] = Math.max(box.max[0], c.x); box.max[1] = Math.max(box.max[1], c.y); box.max[2] = Math.max(box.max[2], c.z);
  });
  const sc = se.keyLight?.shadow?.camera;
  const r3 = (v) => +v.toFixed(4);
  return JSON.stringify({
    planetR: r3(R),
    camAlt: r3(camAlt),
    target: [r3(tgt.x), r3(tgt.y), r3(tgt.z)],
    framingHint: "halfExt world units vs city extent",
    shadowCasters: nCast,
    casterMaxDistFromTarget: r3(maxR),
    largestCasterBoundingRadius: r3(maxWallH),
    casterCenterBox: { min: box.min.map(r3), max: box.max.map(r3) },
    currentFrustum: sc ? { halfExt: r3(sc.right), near: r3(sc.near), far: r3(sc.far) } : null,
    shadowDistFromLight: r3(se.keyLight.position.distanceTo(tgt)),
    currentShaderBiasAssumption: "depth-space 0.0007..0.0024 normalized over [near, far]",
  });
})()
