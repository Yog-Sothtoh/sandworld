/**
 * WorldSandbox V3 — Zone B Render Plugin: Vortex Fractal
 * Self-similar recursive spiral vortex rings & orbiting micro-shards scaling seamlessly with depth.
 */

export function createEntityVisual(node, ctx) {
  const { THREE } = ctx;
  const vb = node?.visual_binding || {};
  const sc = Array.isArray(vb.scale) ? vb.scale : [1.4, 1.4, 1.4];
  const baseRadius = Math.max(0.85, Math.max(Number(sc[0]) || 1, Number(sc[2]) || 1) * 0.85);
  const scaleRatio = Math.min(0.78, Math.max(0.45, Number(vb.state_params?.scale_ratio ?? 0.64)));

  const colorOuter = new THREE.Color(vb.color || "#2d8fa3");
  const colorInner = new THREE.Color("#e09626");

  const root = new THREE.Group();
  root.name = "plugin_vortex_fractal";

  const levels = [];
  const depthCount = 5;
  const shardGeo = new THREE.OctahedronGeometry(0.08, 0);

  for (let d = 0; d < depthCount; d++) {
    const r = baseRadius * Math.pow(scaleRatio, d);
    const t = d / Math.max(1, depthCount - 1);
    const col = colorOuter.clone().lerp(colorInner, t);

    const levelGroup = new THREE.Group();
    levelGroup.position.y = (d - (depthCount - 1) * 0.5) * baseRadius * 0.24;

    // Self-similar logarithmic spiral curve
    const spiralPts = [];
    const segs = 48;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const theta = u * Math.PI * 3.5;
      const sr = r * (1.0 - u * 0.55);
      const sy = (u - 0.5) * r * 0.22;
      spiralPts.push(new THREE.Vector3(Math.cos(theta) * sr, sy, Math.sin(theta) * sr));
    }
    const spiralCurve = new THREE.CatmullRomCurve3(spiralPts);
    const spiralGeo = new THREE.TubeGeometry(spiralCurve, 44, Math.max(0.014, r * 0.042), 7, false);
    const spiralMat = new THREE.MeshStandardMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: 0.32 + t * 0.35,
      roughness: 0.3,
      transparent: true,
      opacity: 0.85 - d * 0.08,
    });
    const spiralMesh = new THREE.Mesh(spiralGeo, spiralMat);
    levelGroup.add(spiralMesh);

    // Framing ring
    const ringGeo = new THREE.TorusGeometry(r, Math.max(0.012, r * 0.025), 8, 40);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0.45,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    levelGroup.add(ringMesh);

    // Orbiting micro-shards scaled proportionally with depth
    const microShards = [];
    const shardMat = new THREE.MeshStandardMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: 0.45,
      roughness: 0.25,
    });
    const shardCount = 4 + d;
    for (let k = 0; k < shardCount; k++) {
      const m = new THREE.Mesh(shardGeo, shardMat);
      const ang = (k / shardCount) * Math.PI * 2;
      const shardScale = Math.max(0.35, Math.pow(scaleRatio, d) * 1.15);
      m.scale.setScalar(shardScale);
      m.position.set(Math.cos(ang) * r, 0, Math.sin(ang) * r);
      levelGroup.add(m);
      microShards.push(m);
    }

    root.add(levelGroup);
    levels.push({
      group: levelGroup,
      spiralGeo,
      spiralMat,
      ringGeo,
      ringMat,
      shardMat,
      microShards,
      dir: d % 2 === 0 ? 1 : -1,
      speed: 0.35 + d * 0.24,
      baseY: levelGroup.position.y,
      depthIndex: d,
    });
  }

  // Central recursive singularity seed
  const seedGeo = new THREE.IcosahedronGeometry(baseRadius * 0.14, 1);
  const seedMat = new THREE.MeshStandardMaterial({
    color: colorInner,
    emissive: colorInner,
    emissiveIntensity: 0.8,
    roughness: 0.2,
  });
  const seed = new THREE.Mesh(seedGeo, seedMat);
  root.add(seed);

  function update(dt, liveNode, env) {
    const elapsed = env?.elapsed ?? 0;
    const speedMul = Number(liveNode?.visual_binding?.state_params?.spin ?? 1.0);

    for (const lv of levels) {
      lv.group.rotation.y += dt * lv.speed * lv.dir * speedMul;
      lv.group.position.y = lv.baseY + Math.sin(elapsed * 1.6 + lv.depthIndex * 0.9) * baseRadius * 0.06;
      for (const sh of lv.microShards) {
        sh.rotation.x += dt * 1.4;
        sh.rotation.y += dt * 1.8;
      }
    }

    seed.rotation.y -= dt * 1.5;
    seed.scale.setScalar(1.0 + 0.16 * Math.sin(elapsed * 3.4));
  }

  function dispose() {
    shardGeo.dispose();
    seedGeo.dispose();
    seedMat.dispose();
    for (const lv of levels) {
      lv.spiralGeo.dispose();
      lv.spiralMat.dispose();
      lv.ringGeo.dispose();
      lv.ringMat.dispose();
      lv.shardMat.dispose();
    }
  }

  return { object3D: root, update, dispose };
}
