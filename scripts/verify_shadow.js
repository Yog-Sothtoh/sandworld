(() => {
  // Deterministic A/B of the terrain key-shadow path: same frame, same camera,
  // only uShadowStrength changes. Raw renderer.render() (no post FX) so bloom and
  // tone-mapping cannot mask the effect.
  const se = window.__worldSandboxApp.engine;
  const bd = se._backdropInstance;
  const sh = se.keyLight?.shadow;
  const gl = se.renderer.getContext();
  const w = se.renderer.domElement.width;
  const h = se.renderer.domElement.height;
  if (!bd?.setKeyShadow || !sh?.map?.texture) {
    return JSON.stringify({ error: "shadow map or setKeyShadow unavailable" });
  }

  const buf = new Uint8Array(w * h * 4);
  function grab() {
    // The engine leaves its post-process target bound; render straight to the canvas.
    se.renderer.setRenderTarget(null);
    se.renderer.render(se.scene, se.camera);
    gl.finish();
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    return buf.slice();
  }
  function meanLuma(arr) {
    let s = 0;
    let c = 0;
    for (let i = 0; i < arr.length; i += 4 * 7) {
      s += arr[i] * 0.299 + arr[i + 1] * 0.587 + arr[i + 2] * 0.114;
      c++;
    }
    return c ? +(s / c).toFixed(2) : -1;
  }

  bd.setKeyShadow(sh.map.texture, sh.matrix, 0.0, sh.mapSize?.width || 2048);
  const off = grab();
  bd.setKeyShadow(sh.map.texture, sh.matrix, 0.88, sh.mapSize?.width || 2048);
  const on = grab();

  const GW = 48;
  const GH = 27;
  const cellDark = new Float32Array(GW * GH);
  const cellN = new Float32Array(GW * GH);
  let darker = 0;
  let brighter = 0;
  let sumD = 0;
  let n = 0;
  let maxD = 0;
  const step = 3;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const la = (off[i] * 0.299 + off[i + 1] * 0.587 + off[i + 2] * 0.114);
      const lb = (on[i] * 0.299 + on[i + 1] * 0.587 + on[i + 2] * 0.114);
      const d = lb - la; // negative => darkened by shadow
      sumD += d;
      n++;
      if (d < -8) darker++;
      if (d > 8) brighter++;
      if (Math.abs(d) > maxD) maxD = Math.abs(d);
      const cx = Math.min(GW - 1, Math.floor((x / w) * GW));
      const cy = Math.min(GH - 1, Math.floor((y / h) * GH));
      const ci = cy * GW + cx;
      cellN[ci]++;
      if (d < -8) cellDark[ci]++;
    }
  }
  // Coarse map: 0 = untouched, 9 = heavily shadowed (fraction of darkened samples).
  let grid = "";
  for (let ry = GH - 1; ry >= 0; ry--) {
    let row = "";
    for (let rx = 0; rx < GW; rx++) {
      const ci = ry * GW + rx;
      const f = cellN[ci] ? cellDark[ci] / cellN[ci] : 0;
      row += f <= 0.005 ? "." : String(Math.min(9, Math.max(1, Math.round(f * 9))));
    }
    grid += row + "\n";
  }
  // Is the shadow map actually populated? Read the packed-depth RT back and count
  // texels whose depth is < 1 (i.e. something was rendered into it).
  function readOccupancy() {
    const mw = sh.map.width;
    const mh = sh.map.height;
    const px = new Uint8Array(mw * mh * 4);
    se.renderer.readRenderTargetPixels(sh.map, 0, 0, mw, mh, px);
    let occupied = 0;
    let samples = 0;
    const stepM = Math.max(1, Math.floor(mw / 256));
    for (let y = 0; y < mh; y += stepM) {
      for (let x = 0; x < mw; x += stepM) {
        const i = (y * mw + x) * 4;
        samples++;
        if (px[i] !== 255 || px[i + 1] !== 255 || px[i + 2] !== 255) occupied++;
      }
    }
    return { pct: +((occupied / samples) * 100).toFixed(2), corner: [px[0], px[1], px[2], px[3]] };
  }
  let mapStats = null;
  let mapStatsAfterForce = null;
  try {
    mapStats = { size: [sh.map.width, sh.map.height], ...readOccupancy() };
    // Force one shadow pass with the current frustum and read again.
    se.renderer.shadowMap.needsUpdate = true;
    se.renderer.setRenderTarget(null);
    se.renderer.render(se.scene, se.camera);
    mapStatsAfterForce = readOccupancy();
  } catch (e) {
    mapStats = { error: String(e).slice(0, 160) };
  }
  const sc2 = sh.camera;
  const shadowCam = sc2
    ? { left: sc2.left, right: sc2.right, top: sc2.top, bottom: sc2.bottom, near: sc2.near, far: sc2.far }
    : null;

  return JSON.stringify({
    canvas: [w, h],
    shadowCam,
    mapSize: sh.mapSize?.width,
    mapStats,
    mapStatsAfterForce,
    shadowCamProj0: sc2?.projectionMatrix?.elements?.[0],
    shadowCamX: [sc2?.position?.x, sc2?.position?.y, sc2?.position?.z].map((v) => +Number(v).toFixed(2)),
    terrainShadowStrength: (() => {
      let m = null;
      se.scene.traverse((o) => {
        const mm = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!m && mm?.uniforms?.uShadowStrength) m = mm;
      });
      return m ? m.uniforms.uShadowStrength.value : null;
    })(),
    meanLumaOff: meanLuma(off),
    meanLumaOn: meanLuma(on),
    meanDeltaLuma: +(sumD / n).toFixed(2),
    darkerPct: +((darker / n) * 100).toFixed(2),
    brighterPct: +((brighter / n) * 100).toFixed(2),
    maxAbsDelta: +maxD.toFixed(1),
    strengthRestored: (() => {
      let mat = null;
      se.scene.traverse((o) => {
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!mat && m?.uniforms?.uShadowStrength) mat = m;
      });
      return mat ? mat.uniforms.uShadowStrength.value : null;
    })(),
    shadowGrid: grid,
  });
})()
