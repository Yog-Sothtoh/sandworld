/**
 * WorldSandbox V3 — Zone B Render Plugin: Quantum Foam
 * Animated particle probability cloud + custom GLSL interference foam lattice + entanglement filaments.
 */

export function createEntityVisual(node, ctx) {
  const { THREE } = ctx;
  const vb = node?.visual_binding || {};
  const baseScale = Array.isArray(vb.scale) ? Math.max(...vb.scale.map((n) => Number(n) || 1)) : 1.0;
  const radius = Math.max(0.8, baseScale * 0.95);
  const baseColor = new THREE.Color(vb.color || "#36b5c9");
  const secondaryColor = baseColor.clone().offsetHSL(0.14, 0.08, 0.06);

  const root = new THREE.Group();
  root.name = "plugin_quantum_foam";

  // 1. Custom Shader translucent quantum foam lattice sphere
  const shaderMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColorA: { value: baseColor.clone() },
      uColorB: { value: secondaryColor.clone() },
      uOpacity: { value: Number(vb.opacity ?? 0.65) },
    },
    vertexShader: `
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vPos;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec3 p = position;
        float ripple = sin(p.x * 5.2 + uTime * 2.1) * cos(p.y * 5.2 - uTime * 1.7) * sin(p.z * 5.2 + uTime * 1.3);
        p += normal * (ripple * 0.085);
        vPos = p;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vPos;
      void main() {
        float fresnel = pow(1.0 - abs(dot(normalize(vNormal), vec3(0.0, 0.0, 1.0))), 2.2);
        float cells = 0.5 + 0.5 * sin(vPos.x * 9.0 + uTime * 2.5) * cos(vPos.y * 9.0 - uTime * 1.9) * sin(vPos.z * 9.0 + uTime);
        vec3 col = mix(uColorA, uColorB, clamp(cells * 0.7 + fresnel * 0.5, 0.0, 1.0));
        float alpha = clamp((0.18 + fresnel * 0.68 + cells * 0.22) * uOpacity, 0.08, 0.92);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const foamShell = new THREE.Mesh(new THREE.IcosahedronGeometry(radius * 0.66, 3), shaderMat);
  root.add(foamShell);

  // Wireframe geometric lattice envelope
  const latticeMat = new THREE.MeshBasicMaterial({
    color: baseColor,
    wireframe: true,
    transparent: true,
    opacity: 0.26,
  });
  const lattice = new THREE.Mesh(new THREE.IcosahedronGeometry(radius * 0.72, 1), latticeMat);
  root.add(lattice);

  // 2. Animated particle probability cloud
  const count = 420;
  const positions = new Float32Array(count * 3);
  const baseAngles = new Float32Array(count * 3); // [theta, phi, radialFactor]
  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const rFactor = 0.28 + Math.pow(Math.random(), 0.7) * 0.92;
    baseAngles[i * 3] = theta;
    baseAngles[i * 3 + 1] = phi;
    baseAngles[i * 3 + 2] = rFactor;

    const r = radius * rFactor;
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }

  const cloudGeo = new THREE.BufferGeometry();
  cloudGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const cloudMat = new THREE.PointsMaterial({
    color: secondaryColor,
    size: Math.max(0.055, radius * 0.065),
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const cloud = new THREE.Points(cloudGeo, cloudMat);
  root.add(cloud);

  // 3. Entanglement filaments connecting dynamic paired nodes
  const pairCount = 36;
  const linePos = new Float32Array(pairCount * 2 * 3);
  const pairIndices = [];
  for (let i = 0; i < pairCount; i++) {
    pairIndices.push([i * 3, (i * 7 + 13) % count]);
  }
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.BufferAttribute(linePos, 3));
  const lineMat = new THREE.LineBasicMaterial({
    color: baseColor,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const filaments = new THREE.LineSegments(lineGeo, lineMat);
  root.add(filaments);

  function update(dt, liveNode, env) {
    const elapsed = env?.elapsed ?? 0;
    const density = Number(liveNode?.visual_binding?.state_params?.fluctuation ?? 1.0);
    shaderMat.uniforms.uTime.value = elapsed * Math.max(0.2, density);

    foamShell.rotation.y += dt * 0.28;
    lattice.rotation.y -= dt * 0.18;
    lattice.rotation.x += dt * 0.11;

    const posAttr = cloudGeo.getAttribute("position");
    for (let i = 0; i < count; i++) {
      const th = baseAngles[i * 3] + elapsed * (0.25 + (i % 7) * 0.04);
      const ph = baseAngles[i * 3 + 1] + Math.sin(elapsed * 0.9 + i * 0.3) * 0.18;
      const pulse = 1.0 + 0.14 * Math.sin(elapsed * 2.4 + i * 0.7) * density;
      const r = radius * baseAngles[i * 3 + 2] * pulse;

      posAttr.setXYZ(
        i,
        r * Math.sin(ph) * Math.cos(th),
        r * Math.cos(ph),
        r * Math.sin(ph) * Math.sin(th)
      );
    }
    posAttr.needsUpdate = true;

    const fAttr = lineGeo.getAttribute("position");
    for (let p = 0; p < pairCount; p++) {
      const [a, b] = pairIndices[p];
      fAttr.setXYZ(p * 2, posAttr.getX(a), posAttr.getY(a), posAttr.getZ(a));
      fAttr.setXYZ(p * 2 + 1, posAttr.getX(b), posAttr.getY(b), posAttr.getZ(b));
    }
    fAttr.needsUpdate = true;
    lineMat.opacity = 0.25 + 0.28 * (0.5 + 0.5 * Math.sin(elapsed * 2.2));
  }

  function dispose() {
    foamShell.geometry.dispose();
    shaderMat.dispose();
    lattice.geometry.dispose();
    latticeMat.dispose();
    cloudGeo.dispose();
    cloudMat.dispose();
    lineGeo.dispose();
    lineMat.dispose();
  }

  return { object3D: root, update, dispose };
}
