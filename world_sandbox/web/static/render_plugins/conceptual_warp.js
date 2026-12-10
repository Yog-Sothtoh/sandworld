/**
 * WorldSandbox V3 — Zone B Render Plugin: Conceptual Warp
 * Swirling layered translucent ring vortex + glowing core pulse + orbiting conceptual shards.
 */

export function createEntityVisual(node, ctx) {
  const { THREE } = ctx;
  const vb = node?.visual_binding || {};
  const scaleArr = Array.isArray(vb.scale) ? vb.scale : [1.4, 1.4, 1.4];
  const radius = Math.max(0.85, Math.max(Number(scaleArr[0]) || 1, Number(scaleArr[2]) || 1) * 0.85);
  const primary = new THREE.Color(vb.color || "#7e57c2");
  const accent = primary.clone().offsetHSL(0.11, 0.12, 0.14);

  const root = new THREE.Group();
  root.name = "plugin_conceptual_warp";

  // 1. Core orb + pulsing inner aura
  const coreMat = new THREE.MeshStandardMaterial({
    color: primary,
    emissive: primary,
    emissiveIntensity: 0.55,
    roughness: 0.22,
    metalness: 0.25,
    transparent: true,
    opacity: 0.88,
  });
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(radius * 0.34, 2), coreMat);
  root.add(core);

  const auraMat = new THREE.MeshBasicMaterial({
    color: accent,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const aura = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.52, 24, 18), auraMat);
  root.add(aura);

  // 2. Layered swirling translucent torus rings
  const rings = [];
  const ringCount = 5;
  for (let i = 0; i < ringCount; i++) {
    const r = radius * (0.58 + i * 0.17);
    const tube = Math.max(0.025, radius * (0.042 - i * 0.004));
    const geo = new THREE.TorusGeometry(r, tube, 14, 56);
    const mat = new THREE.MeshStandardMaterial({
      color: i % 2 === 0 ? primary : accent,
      emissive: i % 2 === 0 ? primary : accent,
      emissiveIntensity: 0.32,
      roughness: 0.3,
      transparent: true,
      opacity: Math.max(0.24, 0.72 - i * 0.1),
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.set(0.45 * i + 0.3, 0.6 * i, 0.25 * i);
    root.add(mesh);
    rings.push({
      mesh,
      speedX: (i % 2 === 0 ? 1 : -1) * (0.28 + i * 0.08),
      speedY: (i % 2 === 0 ? -1 : 1) * (0.45 - i * 0.05),
      speedZ: 0.15 * (i - 2),
    });
  }

  // 3. Orbiting geometric glyph shards
  const shardGroup = new THREE.Group();
  const shardGeo = new THREE.TetrahedronGeometry(radius * 0.095, 0);
  const shardMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: primary,
    emissiveIntensity: 0.4,
    roughness: 0.3,
  });
  const shards = [];
  for (let i = 0; i < 12; i++) {
    const m = new THREE.Mesh(shardGeo, shardMat);
    const angle = (i / 12) * Math.PI * 2;
    const dist = radius * (0.75 + (i % 3) * 0.22);
    const yOff = ((i % 4) - 1.5) * radius * 0.22;
    m.position.set(Math.cos(angle) * dist, yOff, Math.sin(angle) * dist);
    shardGroup.add(m);
    shards.push({ mesh: m, angle, dist, yOff, speed: 0.42 + (i % 3) * 0.14 });
  }
  root.add(shardGroup);

  function update(dt, liveNode, env) {
    const elapsed = env?.elapsed ?? 0;
    const intensity = Number(liveNode?.visual_binding?.state_params?.warp ?? 1.0);

    core.rotation.y += dt * 0.85 * intensity;
    core.rotation.x += dt * 0.42 * intensity;
    const pulse = 1.0 + 0.13 * Math.sin(elapsed * 2.8);
    aura.scale.setScalar(pulse);
    auraMat.opacity = 0.18 + 0.16 * (0.5 + 0.5 * Math.sin(elapsed * 2.8));

    for (const r of rings) {
      r.mesh.rotation.x += dt * r.speedX * intensity;
      r.mesh.rotation.y += dt * r.speedY * intensity;
      r.mesh.rotation.z += dt * r.speedZ * intensity;
    }

    for (const s of shards) {
      const a = s.angle + elapsed * s.speed * intensity;
      s.mesh.position.set(
        Math.cos(a) * s.dist,
        s.yOff + Math.sin(elapsed * 1.9 + s.angle) * radius * 0.12,
        Math.sin(a) * s.dist
      );
      s.mesh.rotation.y += dt * 1.6;
      s.mesh.rotation.x += dt * 1.1;
    }
  }

  function dispose() {
    core.geometry.dispose();
    coreMat.dispose();
    aura.geometry.dispose();
    auraMat.dispose();
    for (const r of rings) {
      r.mesh.geometry.dispose();
      r.mesh.material.dispose();
    }
    shardGeo.dispose();
    shardMat.dispose();
  }

  return { object3D: root, update, dispose };
}
