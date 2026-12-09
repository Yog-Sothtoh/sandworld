/**
 * WorldSandbox V3 — Zone B Render Plugin: Planar Grid
 * Crisp 2D plane-world architectural sheet with embedded geometric cross-section silhouettes.
 */

export function createEntityVisual(node, ctx) {
  const { THREE } = ctx;
  const vb = node?.visual_binding || {};
  const sc = Array.isArray(vb.scale) ? vb.scale : [3.2, 0.15, 3.2];
  const width = Math.max(2.2, (Number(sc[0]) || 2.8) * 1.35);
  const depth = Math.max(2.2, (Number(sc[2]) || 2.8) * 1.35);
  const accent = new THREE.Color(vb.color || "#2a7b8c");
  const isDark = ctx.theme === "dark";

  const root = new THREE.Group();
  root.name = "plugin_planar_grid";

  // 1. Procedural high-contrast 2D plane texture
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const g = canvas.getContext("2d");

  g.fillStyle = isDark ? "#18232e" : "#f7f4ec";
  g.fillRect(0, 0, 512, 512);

  // Fine architectural grid
  g.strokeStyle = isDark ? "rgba(95, 175, 195, 0.22)" : "rgba(35, 110, 128, 0.18)";
  g.lineWidth = 1;
  for (let i = 0; i <= 512; i += 32) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 512);
    g.stroke();
    g.beginPath();
    g.moveTo(0, i);
    g.lineTo(512, i);
    g.stroke();
  }

  // Major cross-axes
  g.strokeStyle = `#${accent.getHexString()}`;
  g.globalAlpha = 0.55;
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(256, 0);
  g.lineTo(256, 512);
  g.moveTo(0, 256);
  g.lineTo(512, 256);
  g.stroke();

  // Concentric planar metric rings
  g.globalAlpha = 0.35;
  for (const r of [80, 150, 220]) {
    g.beginPath();
    g.arc(256, 256, r, 0, Math.PI * 2);
    g.stroke();
  }

  // Border rule
  g.globalAlpha = 0.85;
  g.lineWidth = 5;
  g.strokeRect(4, 4, 504, 504);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const sheetGeo = new THREE.BoxGeometry(width, 0.06, depth);
  const sheetMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.65,
    metalness: 0.05,
    transparent: true,
    opacity: Number(vb.opacity ?? 0.92),
  });
  const sheet = new THREE.Mesh(sheetGeo, sheetMat);
  root.add(sheet);

  const edgeFrame = new THREE.LineSegments(
    new THREE.EdgesGeometry(sheetGeo),
    new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.88 })
  );
  root.add(edgeFrame);

  // 2. Embedded flat 2D geometric cross-section silhouettes gliding on the plane
  const silhouettes = [];
  const flatSpecs = [
    { sides: 3, r: 0.24, color: 0xd97a29, ox: -width * 0.22, oz: -depth * 0.16, speed: 0.55 },
    { sides: 4, r: 0.22, color: 0x2c7a52, ox: width * 0.2, oz: -depth * 0.18, speed: -0.45 },
    { sides: 5, r: 0.26, color: 0x6b4c9a, ox: -width * 0.16, oz: depth * 0.2, speed: 0.38 },
    { sides: 32, r: 0.25, color: accent.getHex(), ox: width * 0.18, oz: depth * 0.18, speed: 0.65 },
  ];

  for (const sp of flatSpecs) {
    const geo = new THREE.CircleGeometry(sp.r, sp.sides);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: sp.color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(sp.ox, 0.045, sp.oz);

    const outlineGeo = new THREE.RingGeometry(sp.r * 0.95, sp.r * 1.12, sp.sides);
    outlineGeo.rotateX(-Math.PI / 2);
    const outline = new THREE.Mesh(
      outlineGeo,
      new THREE.MeshBasicMaterial({ color: isDark ? 0xe7ecf2 : 0x1e242b, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
    );
    mesh.add(outline);

    root.add(mesh);
    silhouettes.push({ mesh, outline, spec: sp });
  }

  function update(dt, _liveNode, env) {
    const elapsed = env?.elapsed ?? 0;
    for (const s of silhouettes) {
      s.mesh.rotation.y += dt * s.spec.speed;
      s.mesh.position.x = s.spec.ox + Math.sin(elapsed * 0.7 + s.spec.sides) * 0.16;
      s.mesh.position.z = s.spec.oz + Math.cos(elapsed * 0.6 + s.spec.sides) * 0.16;
    }
  }

  function dispose() {
    sheetGeo.dispose();
    sheetMat.dispose();
    tex.dispose();
    edgeFrame.geometry.dispose();
    edgeFrame.material.dispose();
    for (const s of silhouettes) {
      s.mesh.geometry.dispose();
      s.mesh.material.dispose();
      s.outline.geometry.dispose();
      s.outline.material.dispose();
    }
  }

  return { object3D: root, update, dispose };
}
