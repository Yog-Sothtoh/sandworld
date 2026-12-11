// Decisive chunk identification: paint each chunk a unique flat colour, force one render,
// then read the framebuffer back at sample points and map colour -> chunk name.
// Also reports each visible chunk's projected screen radius, which is what actually matters.
(() => {
  const se = window.__worldSandboxApp?.engine;
  if (!se) return { error: "no engine" };
  const cam = se.camera;
  const renderer = se.renderer;
  const gl = renderer.getContext();

  // --- paint -------------------------------------------------------------------
  let protoMat = null;
  se.scene.traverse((o) => {
    if (!protoMat && o.isMesh && o.material && o.material.type === "MeshBasicMaterial") protoMat = o.material;
  });
  const chunks = [];
  se.scene.traverse((o) => {
    if (/^cdlod_f\d+_d\d+$/.test(o.name || "")) chunks.push(o);
  });
  const map = {};
  chunks.forEach((o, i) => {
    const depth = Number((o.name.match(/_d(\d+)$/) || [0, 0])[1]);
    const m = protoMat.clone();
    m.color = protoMat.color.clone();
    // Unique, well separated colour per chunk index.
    const idx = i + 1;
    m.color.setRGB((idx * 17 % 255) / 255, (idx * 59 % 255) / 255, (idx * 131 % 255) / 255);
    m.wireframe = false;
    m.transparent = false;
    m.map = null;
    m.depthTest = true;
    m.depthWrite = true;
    m.side = 2; // DoubleSide
    o.material = m;
    const hex = m.color.getHex();
    map[`${hex}`] = { name: o.name, depth, visible: o.visible };
  });

  renderer.render(se.scene, cam);

  // --- projected size ----------------------------------------------------------
  const vpH = renderer.domElement.height;
  const fovRad = (cam.fov * Math.PI) / 180;
  const pxPerUnitAt = (d) => (vpH / (2 * Math.tan(fovRad / 2))) / Math.max(1e-4, d);
  const projected = chunks
    .filter((o) => o.visible)
    .map((o) => {
      const d = o.position.distanceTo(cam.position);
      const r = o.geometry?.boundingSphere?.radius || 0;
      return {
        name: o.name,
        depth: Number((o.name.match(/_d(\d+)$/) || [0, 0])[1]),
        dist: Number(d.toFixed(3)),
        worldRadius: Number(r.toFixed(3)),
        screenRadiusPx: Math.round(r * pxPerUnitAt(d)),
        tris: Math.floor((o.geometry.index?.count || 0) / 3),
      };
    })
    .sort((a, b) => b.screenRadiusPx - a.screenRadiusPx);

  // --- pixel readback ----------------------------------------------------------
  const W = renderer.domElement.width;
  const H = renderer.domElement.height;
  const buf = new Uint8Array(4);
  const samples = [];
  const pts = [[0, 0], [0, 0.25], [0, -0.25], [0, -0.45], [0.2, -0.4], [-0.2, -0.3], [0, 0.5], [0.4, 0.1], [-0.4, 0.1]];
  for (const [nx, ny] of pts) {
    const px = Math.round((nx * 0.5 + 0.5) * (W - 1));
    const py = Math.round((ny * 0.5 + 0.5) * (H - 1));
    gl.readPixels(px, H - 1 - py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const hex = ((buf[0] << 16) | (buf[1] << 8) | buf[2]).toString(16).padStart(6, "0");
    const hit = map[`${parseInt(hex, 16)}`] || null;
    // Nearest known colour (readback may be off by a bit due to lighting/AA).
    let best = null, bestD = 1e9;
    const r0 = buf[0], g0 = buf[1], b0 = buf[2];
    for (const k of Object.keys(map)) {
      const v = parseInt(k, 16);
      const dr = (v >> 16) - r0, dg = ((v >> 8) & 255) - g0, db = (v & 255) - b0;
      const dd = dr * dr + dg * dg + db * db;
      if (dd < bestD) { bestD = dd; best = map[k]; }
    }
    samples.push({ nx, ny, rgb: [r0, g0, b0], exact: hit, nearest: best?.name || null, nearestDepth: best?.depth ?? null, dist: Math.round(Math.sqrt(bestD)) });
  }

  return {
    canvas: [W, H],
    chunkCount: chunks.length,
    topByScreenRadius: projected.slice(0, 10),
    samples,
  };
})()
