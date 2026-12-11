/**
 * WorldSandbox V3 — Zone B Render Plugin: Fractured Body
 * Parametric celestial/structural body whose crust fractures, shifts tint, and separates
 * radial shards smoothly & reversibly according to node.visual_binding.state_params.fracture (0.0 -> 1.0).
 */

export function createEntityVisual(node, ctx) {
  const { THREE } = ctx;
  const vb = node?.visual_binding || {};
  const sc = Array.isArray(vb.scale) ? vb.scale : [1.4, 1.4, 1.4];
  const radius = Math.max(0.75, Math.max(Number(sc[0]) || 1, Number(sc[1]) || 1, Number(sc[2]) || 1) * 0.65);

  const intactColor = new THREE.Color(vb.color || "#4b7b96");
  const scorchedColor = new THREE.Color("#c9432e");
  const coreEmissive = new THREE.Color("#ff6b2b");

  const root = new THREE.Group();
  root.name = "plugin_fractured_body";

  // 1. Inner molten/glowing core (revealed as crust separates)
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0xff8a3d,
    emissive: coreEmissive,
    emissiveIntensity: 0.2,
    roughness: 0.35,
    metalness: 0.15,
  });
  const innerCore = new THREE.Mesh(new THREE.IcosahedronGeometry(radius * 0.72, 2), coreMat);
  root.add(innerCore);

  // 2. Faceted crust shards built from an icosahedron split into individual triangle wedges
  const sourceGeo = new THREE.IcosahedronGeometry(radius, 1);
  const nonIndexed = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo;
  const posAttr = nonIndexed.getAttribute("position");
  const triCount = Math.floor(posAttr.count / 3);

  const shards = [];
  const shardMat = new THREE.MeshStandardMaterial({
    color: intactColor.clone(),
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0.0,
    roughness: 0.58,
    metalness: 0.18,
    flatShading: true,
    side: THREE.DoubleSide,
  });

  const rimMat = new THREE.LineBasicMaterial({
    color: 0xffa04a,
    transparent: true,
    opacity: 0.0,
  });

  for (let i = 0; i < triCount; i++) {
    const a = new THREE.Vector3().fromBufferAttribute(posAttr, i * 3);
    const b = new THREE.Vector3().fromBufferAttribute(posAttr, i * 3 + 1);
    const c = new THREE.Vector3().fromBufferAttribute(posAttr, i * 3 + 2);

    const centroid = new THREE.Vector3().add(a).add(b).add(c).divideScalar(3);
    const normal = centroid.clone().normalize();

    // Give each crust plate finite thickness toward inner radius
    const innerScale = 0.86;
    const aIn = a.clone().multiplyScalar(innerScale);
    const bIn = b.clone().multiplyScalar(innerScale);
    const cIn = c.clone().multiplyScalar(innerScale);

    // Build local-origin prism wedge geometry around centroid so rotation pivots cleanly
    const verts = [];
    const pushTri = (v1, v2, v3) => {
      verts.push(
        v1.x - centroid.x, v1.y - centroid.y, v1.z - centroid.z,
        v2.x - centroid.x, v2.y - centroid.y, v2.z - centroid.z,
        v3.x - centroid.x, v3.y - centroid.y, v3.z - centroid.z
      );
    };
    // Outer face + inner face + 3 side bevel faces
    pushTri(a, b, c);
    pushTri(cIn, bIn, aIn);
    pushTri(a, aIn, bIn);
    pushTri(a, bIn, b);
    pushTri(b, bIn, cIn);
    pushTri(b, cIn, c);
    pushTri(c, cIn, aIn);
    pushTri(c, aIn, a);

    const wedgeGeo = new THREE.BufferGeometry();
    wedgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    wedgeGeo.computeVertexNormals();

    const mesh = new THREE.Mesh(wedgeGeo, shardMat);
    mesh.position.copy(centroid);

    const edgeLines = new THREE.LineSegments(new THREE.EdgesGeometry(wedgeGeo, 25), rimMat);
    mesh.add(edgeLines);

    root.add(mesh);

    // Deterministic twist axis & displacement multiplier per shard
    const seed = (i * 1.6180339) % 1;
    const rotAxis = new THREE.Vector3(Math.sin(i * 2.1), Math.cos(i * 1.7), Math.sin(i * 0.9)).normalize();
    shards.push({
      mesh,
      basePos: centroid,
      normal,
      rotAxis,
      radialBoost: 0.72 + seed * 0.68,
      maxAngle: 0.25 + seed * 0.55,
      edgeLines,
    });
  }
  sourceGeo.dispose();
  if (nonIndexed !== sourceGeo) nonIndexed.dispose();

  // 3. Ejecta dust ring visible as fracture increases
  const dustCount = 160;
  const dustPositions = new Float32Array(dustCount * 3);
  const dustMeta = [];
  for (let i = 0; i < dustCount; i++) {
    const ang = (i / dustCount) * Math.PI * 2;
    const rad = radius * (1.25 + Math.random() * 0.85);
    const y = (Math.random() - 0.5) * radius * 0.45;
    dustPositions[i * 3] = Math.cos(ang) * rad;
    dustPositions[i * 3 + 1] = y;
    dustPositions[i * 3 + 2] = Math.sin(ang) * rad;
    dustMeta.push({ ang, rad, y });
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    color: 0xe68846,
    size: Math.max(0.04, radius * 0.055),
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const dustCloud = new THREE.Points(dustGeo, dustMat);
  root.add(dustCloud);

  // Smoothly interpolated current fracture value (0.0 intact -> 1.0 fully fractured)
  let currentFracture = clamp01(node?.visual_binding?.state_params?.fracture ?? 0);

  function clamp01(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.min(1, Math.max(0, n));
  }

  function applyFractureState(f) {
    // Interpolate crust tint & heat glow
    shardMat.color.copy(intactColor).lerp(scorchedColor, f * 0.85);
    shardMat.emissive.copy(coreEmissive).multiplyScalar(f * 0.35);
    shardMat.emissiveIntensity = f * 0.65;
    rimMat.opacity = Math.min(0.85, f * 1.15);

    coreMat.emissiveIntensity = 0.15 + f * 1.45;
    innerCore.scale.setScalar(0.82 + f * 0.16);

    dustMat.opacity = Math.max(0, (f - 0.1) * 0.85);
    dustCloud.scale.setScalar(0.8 + f * 0.5);

    const q = new THREE.Quaternion();
    for (const s of shards) {
      const disp = f * radius * 0.72 * s.radialBoost;
      s.mesh.position.copy(s.basePos).addScaledVector(s.normal, disp);
      q.setFromAxisAngle(s.rotAxis, f * s.maxAngle);
      s.mesh.quaternion.copy(q);
    }
  }

  applyFractureState(currentFracture);

  function update(dt, liveNode, env) {
    const rawFrac =
      liveNode?.observed_form?.visual_override?.state_params?.fracture ??
      liveNode?.visual_binding?.state_params?.fracture ??
      0;
    const targetFracture = clamp01(rawFrac);

    // Smooth reversible approach (works identically scrubbing forward or backward)
    const lerpRate = Math.min(1, dt * 7.5);
    currentFracture += (targetFracture - currentFracture) * lerpRate;
    if (Math.abs(targetFracture - currentFracture) < 0.001) {
      currentFracture = targetFracture;
    }

    applyFractureState(currentFracture);

    const elapsed = env?.elapsed ?? 0;
    root.rotation.y += dt * (0.14 + currentFracture * 0.08);
    dustCloud.rotation.y -= dt * 0.32;
    if (currentFracture > 0.02) {
      innerCore.rotation.y -= dt * 0.25;
      coreMat.emissiveIntensity = 0.25 + currentFracture * (1.2 + 0.25 * Math.sin(elapsed * 3.5));
    }
  }

  function dispose() {
    innerCore.geometry.dispose();
    coreMat.dispose();
    for (const s of shards) {
      s.mesh.geometry.dispose();
      s.edgeLines.geometry.dispose();
    }
    shardMat.dispose();
    rimMat.dispose();
    dustGeo.dispose();
    dustMat.dispose();
  }

  return { object3D: root, update, dispose };
}
