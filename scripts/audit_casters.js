(() => {
  const se = window.__worldSandboxApp.engine;
  const sh = se.keyLight.shadow;
  const sc = sh.camera;
  const tgt = se.controls.target;
  // Build the same frustum three uses for shadow caster culling.
  const THREE = se.camera.constructor;
  const M4 = se.camera.projectionMatrix.constructor;
  const F = window.__frustum || null;

  const out = [];
  let total = 0;
  se.scene.updateMatrixWorld(true);
  se.scene.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.castShadow) return;
    total++;
    const p = o.geometry?.boundingSphere
      ? o.geometry.boundingSphere.center.clone().applyMatrix4(o.matrixWorld)
      : o.getWorldPosition(new (o.position.constructor)());
    const d = Math.hypot(p.x - tgt.x, p.y - tgt.y, p.z - tgt.z);
    // depth along light direction from the shadow camera
    const dz = p.clone().sub(sc.position).dot(
      tgt.clone().sub(sc.position).normalize()
    );
    out.push({
      n: o.name || o.type,
      d: +d.toFixed(2),
      depth: +dz.toFixed(2),
      vis: o.visible,
      inScene: !!o.parent,
      layers: o.layers.mask,
      mat: (o.material && o.material.type) || "?",
    });
  });
  out.sort((a, b) => a.d - b.d);

  return JSON.stringify({
    totalCasters: total,
    frustum: { l: sc.left, r: sc.right, n: sc.near, f: sc.far },
    camPos: [sc.position.x, sc.position.y, sc.position.z].map((v) => +v.toFixed(2)),
    targetPos: [se.keyLight.target.position.x, se.keyLight.target.position.y, se.keyLight.target.position.z].map((v) => +v.toFixed(2)),
    controlsTarget: [tgt.x, tgt.y, tgt.z].map((v) => +v.toFixed(2)),
    lightLayers: se.keyLight.layers.mask,
    shadowMapState: {
      enabled: se.renderer.shadowMap.enabled,
      autoUpdate: se.renderer.shadowMap.autoUpdate,
      needsUpdate: se.renderer.shadowMap.needsUpdate,
      type: se.renderer.shadowMap.type,
    },
    nearestCasters: out.slice(0, 10),
    farthestCasters: out.slice(-5),
    castersInsideFrustumDepth: out.filter((c) => c.depth > sc.near && c.depth < sc.far).length,
    castersWithDepthBelowNear: out.filter((c) => c.depth <= sc.near).length,
    castersBeyondFar: out.filter((c) => c.depth >= sc.far).length,
  });
})()
