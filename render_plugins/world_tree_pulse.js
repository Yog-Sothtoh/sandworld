/**
 * WorldSandbox V3 — Zone B Render Plugin: World Tree Pulse
 * Translucent axial trunk cylinder + pulsing crimson core nodes + vascular light threads.
 */

export function createEntityVisual(node, ctx) {
  const { THREE } = ctx;
  const vb = node?.visual_binding || {};
  const sc = Array.isArray(vb.scale) ? vb.scale : [1.2, 2.8, 1.2];
  const radius = Math.max(0.45, Math.max(Number(sc[0]) || 1, Number(sc[2]) || 1) * 0.45);
  const height = Math.max(2.2, (Number(sc[1]) || 2.4) * 1.15);

  const trunkColor = new THREE.Color(vb.color || "#3f8c7a");
  const coreColor = new THREE.Color("#d9404a");

  const root = new THREE.Group();
  root.name = "plugin_world_tree_pulse";

  // 1. Translucent outer trunk cylinder + architectural wireframe
  const trunkGeo = new THREE.CylinderGeometry(radius * 0.72, radius * 1.05, height, 24, 6, true);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: trunkColor,
    emissive: trunkColor,
    emissiveIntensity: 0.2,
    roughness: 0.35,
    transparent: true,
    opacity: 0.32,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  root.add(trunk);

  // Canopy & Root crown rings
  const crownTop = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 1.25, radius * 0.075, 12, 36),
    new THREE.MeshStandardMaterial({ color: trunkColor, emissive: trunkColor, emissiveIntensity: 0.3, transparent: true, opacity: 0.7 })
  );
  crownTop.rotation.x = Math.PI / 2;
  crownTop.position.y = height * 0.48;
  root.add(crownTop);

  const crownBase = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 1.45, radius * 0.085, 12, 36),
    new THREE.MeshStandardMaterial({ color: trunkColor, emissive: trunkColor, emissiveIntensity: 0.22, transparent: true, opacity: 0.6 })
  );
  crownBase.rotation.x = Math.PI / 2;
  crownBase.position.y = -height * 0.48;
  root.add(crownBase);

  // 2. Vascular spiral light threads running root -> canopy
  const threadCount = 8;
  const threadCurves = [];
  const threadMeshes = [];
  const threadMat = new THREE.MeshBasicMaterial({
    color: coreColor,
    transparent: true,
    opacity: 0.62,
  });

  for (let i = 0; i < threadCount; i++) {
    const baseAngle = (i / threadCount) * Math.PI * 2;
    const pts = [];
    const segs = 12;
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const y = (u - 0.5) * height;
      const flare = u < 0.18 ? 1.45 - u * 2.5 : u > 0.82 ? 0.72 + (u - 0.82) * 3.0 : 0.85 - u * 0.15;
      const r = radius * flare * 0.88;
      const ang = baseAngle + u * Math.PI * 1.65;
      pts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    threadCurves.push(curve);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, Math.max(0.02, radius * 0.045), 6, false), threadMat);
    root.add(tube);
    threadMeshes.push(tube);
  }

  // 3. Pulsing crimson core heart nodes + ascending pulse packets along vascular threads
  const coreNodes = [];
  const coreNodeGeo = new THREE.SphereGeometry(radius * 0.24, 18, 14);
  const coreNodeMat = new THREE.MeshStandardMaterial({
    color: coreColor,
    emissive: coreColor,
    emissiveIntensity: 0.78,
    roughness: 0.25,
  });
  for (let i = 0; i < 4; i++) {
    const y = ((i + 0.5) / 4 - 0.5) * height * 0.75;
    const m = new THREE.Mesh(coreNodeGeo, coreNodeMat);
    m.position.set(0, y, 0);
    root.add(m);
    coreNodes.push({ mesh: m, phase: i * 1.1 });
  }

  const packets = [];
  const packetGeo = new THREE.SphereGeometry(Math.max(0.055, radius * 0.11), 10, 8);
  const packetMat = new THREE.MeshBasicMaterial({ color: 0xff8a7a });
  for (let i = 0; i < threadCount; i++) {
    const p = new THREE.Mesh(packetGeo, packetMat);
    root.add(p);
    packets.push({ mesh: p, curve: threadCurves[i], offset: i / threadCount });
  }

  function update(dt, liveNode, env) {
    const elapsed = env?.elapsed ?? 0;
    const rate = Number(liveNode?.visual_binding?.state_params?.pulse_rate ?? 1.0);

    root.rotation.y += dt * 0.14;
    crownTop.rotation.z += dt * 0.3;
    crownBase.rotation.z -= dt * 0.22;

    for (const cn of coreNodes) {
      const s = 0.85 + 0.3 * Math.sin(elapsed * 3.0 * rate + cn.phase);
      cn.mesh.scale.setScalar(s);
    }

    for (const pk of packets) {
      const u = (elapsed * 0.24 * rate + pk.offset) % 1;
      pk.mesh.position.copy(pk.curve.getPoint(u));
    }
  }

  function dispose() {
    trunkGeo.dispose();
    trunkMat.dispose();
    crownTop.geometry.dispose();
    crownTop.material.dispose();
    crownBase.geometry.dispose();
    crownBase.material.dispose();
    for (const tm of threadMeshes) tm.geometry.dispose();
    threadMat.dispose();
    coreNodeGeo.dispose();
    coreNodeMat.dispose();
    packetGeo.dispose();
    packetMat.dispose();
  }

  return { object3D: root, update, dispose };
}
