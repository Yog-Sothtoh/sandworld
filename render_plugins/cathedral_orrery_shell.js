/**
 * Standalone Museum-Grade Cathedral Rotunda & Four-Culture Orrery Shell Module (Zero Hardcoding).
 *
 * Extracted and cinema-upgraded from `textured_globe.js` for clean mounting around any live
 * central planet (e.g. `planetary_cdlod.js`). Leaves the central planetary volume
 * (`r <= planetRadius * 1.12`) completely open and unobstructed.
 *
 * Exported API:
 *   createCathedralOrreryShell({ THREE, planetRadius, params, theme, maxAnisotropy, sunDir })
 *     -> {
 *          group,
 *          update(dt, elapsed, camera),
 *          setObserverPerspective(mode, meta),
 *          getObserverPerspective(),
 *          setDescentFade(fade01),
 *          getDescentFade(),
 *          setTheme(theme),
 *          setTimeFlow(velocity, currentTime),
 *          dispose(),
 *        }
 */

export function createCathedralOrreryShell(options = {}) {
  const THREE = options?.THREE;
  if (!THREE) {
    throw new Error("createCathedralOrreryShell requires options.THREE");
  }

  const params = (options.params && typeof options.params === "object") ? options.params : {};
  const radius = Number.isFinite(Number(options.planetRadius)) && Number(options.planetRadius) > 0
    ? Number(options.planetRadius)
    : (Number.isFinite(Number(params.radius)) && Number(params.radius) > 0 ? Number(params.radius) : 9.2);

  const showOrrery = params.orrery_rings !== false;
  const voidApertureCount = params.void_windows !== undefined
    ? Math.max(0, Math.min(32, Math.floor(Number(params.void_windows) || 0)))
    : 16;
  const outerRingRadius = Number.isFinite(Number(params.outer_ring_radius))
    ? Number(params.outer_ring_radius)
    : radius * 2.85;
  const radiantApertureAngle = Number.isFinite(Number(params.solar_aperture_angle))
    ? Number(params.solar_aperture_angle)
    : 0.42;

  const maxAnisotropy = Math.min(
    16,
    Math.max(1, Number.isFinite(Number(options.maxAnisotropy)) ? Number(options.maxAnisotropy) : 8)
  );

  const root = new THREE.Group();
  root.name = "cathedral_orrery_shell";

  let isDisposed = false;
  const disposableGeos = new Set();
  const disposableMats = new Set();
  const disposableTexs = new Set();

  function trackGeo(g) { if (g) disposableGeos.add(g); return g; }
  function trackMat(m) { if (m) disposableMats.add(m); return m; }
  function trackTex(t) { if (t) disposableTexs.add(t); return t; }

  // ---------------------------------------------------------------------------
  // Shared Reactive State & Uniforms (4 Independent Cosmology Model Weights + Descent Fade)
  // ---------------------------------------------------------------------------
  let currentMode = "armillary";
  const targetWeights = { armillary: 1.0, lunar_lattice: 0.0, cyclic_horizon: 0.0, unfiltered_planes: 0.0 };
  const weights = { armillary: 1.0, lunar_lattice: 0.0, cyclic_horizon: 0.0, unfiltered_planes: 0.0 };

  let currentSideFactor = 0.0;
  let timeFlowVelocity = 1.0;
  let lastExternalTime = null;
  let simTime = 0.0;
  let currentTheme = options.theme === "dark" ? "dark" : "light";
  let descentFade = 1.0;

  const initialSunDir = (options.sunDir && options.sunDir.isVector3)
    ? options.sunDir.clone().normalize()
    : new THREE.Vector3(0.42, 0.82, 0.38).normalize();

  const sharedUniforms = {
    uGlobeRadius: { value: radius },
    uThemeDark: { value: currentTheme === "dark" ? 1.0 : 0.0 },
    uOceanTime: { value: 0.0 },
    uArmillary: { value: 1.0 },
    uLunar: { value: 0.0 },
    uCyclic: { value: 0.0 },
    uUnfiltered: { value: 0.0 },
    uSideView: { value: 0.0 },
    uDescentFade: { value: 1.0 },
    uKeyLightDir: { value: initialSunDir },
  };

  // ---------------------------------------------------------------------------
  // Deterministic Noise & Fast Procedural Sculptural Textures
  // ---------------------------------------------------------------------------
  function hash2(ix, iy) {
    const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  }
  function valueNoise2(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1);
    const d = hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function fbmSphericalFast(x, y, z) {
    let v = 0.0;
    let amp = 0.56;
    let freq = 1.95;
    for (let o = 0; o < 3; o++) {
      const n1 = valueNoise2(x * freq + z * freq * 0.71 + 11.3, y * freq - z * freq * 0.53 + 7.1);
      v += amp * n1;
      freq *= 2.1;
      amp *= 0.5;
    }
    return Math.max(0.0, Math.min(1.0, (v - 0.45) * 1.45 + 0.45));
  }

  // Procedural high-detail cratered regolith & weathered mineral satellite textures (512x256)
  function buildCrateredSatelliteBundle(baseHex, craterHex, seedOffset) {
    const w = 512;
    const h = 256;
    const cAlb = document.createElement("canvas");
    cAlb.width = w; cAlb.height = h;
    const gA = cAlb.getContext("2d");
    const imgA = gA.createImageData(w, h);
    const dA = imgA.data;

    const cBump = document.createElement("canvas");
    cBump.width = w; cBump.height = h;
    const gB = cBump.getContext("2d");
    const imgB = gB.createImageData(w, h);
    const dB = imgB.data;

    const baseCol = new THREE.Color(baseHex);
    const darkCol = new THREE.Color(craterHex);

    // Multi-scale crater distribution: 8 broad weathered basins + 34 crisp micro-craters
    const craters = [];
    for (let i = 0; i < 42; i++) {
      const u = hash2(i * 3.17 + seedOffset, 1.93);
      const v = hash2(i * 5.41 + seedOffset, 7.11);
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const isBasin = i < 8;
      craters.push({
        x: Math.sin(phi) * Math.cos(theta),
        y: Math.cos(phi),
        z: Math.sin(phi) * Math.sin(theta),
        r: isBasin
          ? (0.14 + hash2(i * 2.3 + seedOffset, 9.7) * 0.14)
          : (0.032 + Math.pow(hash2(i * 2.3 + seedOffset, 9.7), 2.0) * 0.085),
        depth: isBasin
          ? (0.28 + hash2(i * 8.1 + seedOffset, 4.3) * 0.24)
          : (0.36 + hash2(i * 8.1 + seedOffset, 4.3) * 0.42),
        isBasin,
      });
    }

    for (let y = 0; y < h; y++) {
      const lat = (y / (h - 1)) * Math.PI - Math.PI * 0.5;
      const cosLat = Math.cos(lat);
      const sinLat = Math.sin(lat);
      for (let x = 0; x < w; x++) {
        const lon = (x / w) * Math.PI * 2;
        const sx = cosLat * Math.cos(lon);
        const sy = sinLat;
        const sz = cosLat * Math.sin(lon);

        const mareNoise = fbmSphericalFast(sx * 1.35 + seedOffset, sy * 1.35, sz * 1.35);
        const midDetail = fbmSphericalFast(sx * 3.8 - seedOffset * 0.7, sy * 3.8 + 1.4, sz * 3.8);
        const microGrain = valueNoise2(sx * 14.0 + sz * 9.0 + seedOffset, sy * 14.0 - sx * 6.0);
        const fissureRaw = Math.abs(fbmSphericalFast(sx * 4.5 + seedOffset * 1.3, sy * 4.5, sz * 4.5) - 0.5) * 2.0;
        const fissure = Math.pow(Math.max(0.0, 1.0 - fissureRaw * 5.0), 2.4);

        let hVal = 0.52 + (mareNoise - 0.5) * 0.26 + (midDetail - 0.5) * 0.16 + (microGrain - 0.5) * 0.08 - fissure * 0.10;
        let craterShadow = 0.0;
        let rimBright = 0.0;

        for (let c = 0; c < craters.length; c++) {
          const cr = craters[c];
          const dot = Math.max(-1, Math.min(1, sx * cr.x + sy * cr.y + sz * cr.z));
          if (dot < 0.72) continue;
          const ang = Math.acos(dot);
          const q = ang / cr.r;
          if (q < 1.38) {
            if (q < 0.84) {
              const qn = q / 0.84;
              const bowl = (1.0 - qn * qn * qn) * cr.depth;
              hVal -= bowl * (cr.isBasin ? 0.16 : 0.24);
              craterShadow = Math.max(craterShadow, bowl * (cr.isBasin ? 0.34 : 0.42));
            } else {
              const rimT = 1.0 - Math.abs(q - 1.02) / 0.36;
              if (rimT > 0) {
                hVal += rimT * rimT * cr.depth * 0.14;
                rimBright = Math.max(rimBright, rimT * cr.depth * 0.24);
              }
            }
          }
        }

        hVal = Math.max(0, Math.min(1, hVal));
        const mareShade = Math.max(0, 0.52 - mareNoise) * 0.58;
        const mixT = Math.max(0, Math.min(1, 0.16 + mareShade + craterShadow * 0.50 + fissure * 0.26 - rimBright * 0.34 + (0.5 - hVal) * 0.34));
        const speck = 0.96 + (hash2(x * 1.7 + seedOffset, y * 2.3) - 0.5) * 0.08;
        const r = (baseCol.r * (1 - mixT) + darkCol.r * mixT + rimBright * 0.14) * speck * 255;
        const g = (baseCol.g * (1 - mixT) + darkCol.g * mixT + rimBright * 0.12) * speck * 255;
        const b = (baseCol.b * (1 - mixT) + darkCol.b * mixT + rimBright * 0.10) * speck * 255;

        const p = (y * w + x) * 4;
        dA[p] = Math.max(0, Math.min(255, Math.round(r)));
        dA[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
        dA[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
        dA[p + 3] = 255;

        const bByte = Math.round(hVal * 255);
        dB[p] = bByte; dB[p + 1] = bByte; dB[p + 2] = bByte; dB[p + 3] = 255;
      }
    }

    gA.putImageData(imgA, 0, 0);
    gB.putImageData(imgB, 0, 0);

    const albedoTex = trackTex(new THREE.CanvasTexture(cAlb));
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.wrapS = THREE.RepeatWrapping;
    albedoTex.wrapT = THREE.ClampToEdgeWrapping;
    albedoTex.anisotropy = maxAnisotropy;

    const bumpTex = trackTex(new THREE.CanvasTexture(cBump));
    bumpTex.colorSpace = THREE.NoColorSpace;
    bumpTex.wrapS = THREE.RepeatWrapping;
    bumpTex.wrapT = THREE.ClampToEdgeWrapping;
    bumpTex.anisotropy = maxAnisotropy;

    return { albedoTex, bumpTex };
  }

  // Procedural museum-grade weathered limestone / fractured marble / mineral-veined planet bundle (512x256)
  function buildWeatheredStoneBundle(hexLight, hexMid, hexDark, seed) {
    const w = 512;
    const h = 256;
    const cAlb = document.createElement("canvas");
    cAlb.width = w; cAlb.height = h;
    const gA = cAlb.getContext("2d");
    const imgA = gA.createImageData(w, h);
    const dA = imgA.data;

    const cBump = document.createElement("canvas");
    cBump.width = w; cBump.height = h;
    const gB = cBump.getContext("2d");
    const imgB = gB.createImageData(w, h);
    const dB = imgB.data;

    const colL = new THREE.Color(hexLight);
    const colM = new THREE.Color(hexMid);
    const colD = new THREE.Color(hexDark);

    // Subtle weathered erosion pits & ancient impact dimples on carved stone spheres
    const pits = [];
    for (let i = 0; i < 18; i++) {
      const u = hash2(i * 4.31 + seed, 2.71);
      const v = hash2(i * 6.17 + seed, 8.33);
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      pits.push({
        x: Math.sin(phi) * Math.cos(theta),
        y: Math.cos(phi),
        z: Math.sin(phi) * Math.sin(theta),
        r: 0.055 + Math.pow(hash2(i * 3.1 + seed, 5.9), 1.8) * 0.13,
        depth: 0.25 + hash2(i * 7.3 + seed, 1.4) * 0.35,
      });
    }

    for (let y = 0; y < h; y++) {
      const lat = (y / (h - 1)) * Math.PI - Math.PI * 0.5;
      const cosLat = Math.cos(lat);
      const sinLat = Math.sin(lat);
      for (let x = 0; x < w; x++) {
        const lon = (x / w) * Math.PI * 2;
        const sx = cosLat * Math.cos(lon);
        const sy = sinLat;
        const sz = cosLat * Math.sin(lon);

        // Domain-warped spherical FBM for organic geological strata & marble swirls
        const warpX = (fbmSphericalFast(sx * 1.9 + seed * 0.6, sy * 1.9, sz * 1.9) - 0.5) * 0.55;
        const warpY = (fbmSphericalFast(sx * 1.9 - seed * 0.4, sy * 1.9 + 3.1, sz * 1.9) - 0.5) * 0.55;
        const nBase = fbmSphericalFast((sx + warpX) * 1.85 + seed, (sy + warpY) * 1.85, sz * 1.85);
        const nMid = fbmSphericalFast(sx * 4.2 - seed * 0.5, sy * 4.2 + 1.9, sz * 4.2);
        const nFine = valueNoise2(sx * 11.5 + sz * 7.4 + seed * 1.7, sy * 11.5 - sx * 5.2);

        // Primary dark fractured marble cracks + secondary fine mineral veins (calcite/ochre)
        const veinRaw = Math.abs(fbmSphericalFast((sx + warpX * 0.7) * 3.4 - seed, (sy + warpY * 0.7) * 3.4 + 2.4, sz * 3.4) - 0.5) * 2.0;
        const crack = Math.pow(Math.max(0.0, 1.0 - veinRaw * 5.2), 2.8);
        const paleVeinRaw = Math.abs(fbmSphericalFast(sx * 5.6 + seed * 1.4, sy * 5.6 - 1.8, sz * 5.6) - 0.5) * 2.0;
        const paleVein = Math.pow(Math.max(0.0, 1.0 - paleVeinRaw * 6.5), 3.0);

        let pitDip = 0.0;
        let pitRim = 0.0;
        for (let c = 0; c < pits.length; c++) {
          const pt = pits[c];
          const dot = Math.max(-1, Math.min(1, sx * pt.x + sy * pt.y + sz * pt.z));
          if (dot < 0.80) continue;
          const q = Math.acos(dot) / pt.r;
          if (q < 1.32) {
            if (q < 0.85) {
              const bowl = (1.0 - (q / 0.85) * (q / 0.85)) * pt.depth;
              pitDip = Math.max(pitDip, bowl);
            } else {
              const rt = 1.0 - Math.abs(q - 1.02) / 0.30;
              if (rt > 0) pitRim = Math.max(pitRim, rt * pt.depth);
            }
          }
        }

        const t1 = Math.max(0, Math.min(1, nBase * 0.56 + nMid * 0.28 + nFine * 0.16 - pitDip * 0.22 + pitRim * 0.12));
        let r, gr, b;
        if (t1 < 0.46) {
          const u = t1 / 0.46;
          r = colD.r * (1 - u) + colM.r * u;
          gr = colD.g * (1 - u) + colM.g * u;
          b = colD.b * (1 - u) + colM.b * u;
        } else {
          const u = (t1 - 0.46) / 0.54;
          r = colM.r * (1 - u) + colL.r * u;
          gr = colM.g * (1 - u) + colL.g * u;
          b = colM.b * (1 - u) + colL.b * u;
        }

        // Apply hairline dark cracks, subtle bright mineral calcite veins, and mineral grain
        const crackShade = 1.0 - crack * 0.46 - pitDip * 0.18;
        const microSpeck = 0.94 + (hash2(x * 1.3 + seed, y * 1.7) - 0.5) * 0.12;
        r = r * crackShade * microSpeck + paleVein * (colL.r * 0.24 + 0.08) + pitRim * 0.06;
        gr = gr * crackShade * microSpeck + paleVein * (colL.g * 0.22 + 0.07) + pitRim * 0.055;
        b = b * crackShade * microSpeck + paleVein * (colL.b * 0.18 + 0.05) + pitRim * 0.045;

        const p = (y * w + x) * 4;
        dA[p] = Math.max(0, Math.min(255, Math.round(r * 255)));
        dA[p + 1] = Math.max(0, Math.min(255, Math.round(gr * 255)));
        dA[p + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
        dA[p + 3] = 255;

        const bumpVal = Math.max(0, Math.min(1, nBase * 0.36 + nMid * 0.26 + nFine * 0.28 - crack * 0.42 - pitDip * 0.30 + pitRim * 0.18 + paleVein * 0.08 + 0.12));
        const bByte = Math.round(bumpVal * 255);
        dB[p] = bByte; dB[p + 1] = bByte; dB[p + 2] = bByte; dB[p + 3] = 255;
      }
    }

    gA.putImageData(imgA, 0, 0);
    gB.putImageData(imgB, 0, 0);

    const albedoTex = trackTex(new THREE.CanvasTexture(cAlb));
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.wrapS = THREE.RepeatWrapping;
    albedoTex.wrapT = THREE.ClampToEdgeWrapping;
    albedoTex.anisotropy = maxAnisotropy;

    const bumpTex = trackTex(new THREE.CanvasTexture(cBump));
    bumpTex.colorSpace = THREE.NoColorSpace;
    bumpTex.wrapS = THREE.RepeatWrapping;
    bumpTex.wrapT = THREE.ClampToEdgeWrapping;
    bumpTex.anisotropy = maxAnisotropy;

    return { albedoTex, bumpTex };
  }

  // Procedural brushed-bronze micro-grain bump texture for warm metallic highlights
  function buildBrushedBronzeBump() {
    const w = 256;
    const h = 128;
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    const img = g.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      const streak = valueNoise2(y * 0.85, 3.7);
      for (let x = 0; x < w; x++) {
        const fine = valueNoise2(x * 0.08 + streak * 2.0, y * 0.65);
        const micro = hash2(x * 1.1, y * 2.7);
        const v = Math.round(Math.max(0, Math.min(1, 0.5 + (fine - 0.5) * 0.42 + (micro - 0.5) * 0.14)) * 255);
        const p = (y * w + x) * 4;
        d[p] = v; d[p + 1] = v; d[p + 2] = v; d[p + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const tex = trackTex(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 2);
    tex.anisotropy = maxAnisotropy;
    return tex;
  }

  // ---------------------------------------------------------------------------
  // Procedural Architectural Geometry Builders (Openwork Gears, Bold Gothic Ribs)
  // ---------------------------------------------------------------------------
  function buildSpokedGearGeometry(outerR, innerR, teethCount, toothDepth, thickness, spokeCount = 6) {
    const shape = new THREE.Shape();
    const step = (Math.PI * 2) / teethCount;
    for (let i = 0; i < teethCount; i++) {
      const a0 = i * step;
      const a1 = a0 + step * 0.22;
      const a2 = a0 + step * 0.34;
      const a3 = a0 + step * 0.66;
      const a4 = a0 + step * 0.78;
      const rBase = outerR - toothDepth;
      if (i === 0) shape.moveTo(Math.cos(a0) * rBase, Math.sin(a0) * rBase);
      else shape.lineTo(Math.cos(a0) * rBase, Math.sin(a0) * rBase);
      shape.lineTo(Math.cos(a1) * rBase, Math.sin(a1) * rBase);
      shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
      shape.lineTo(Math.cos(a3) * outerR, Math.sin(a3) * outerR);
      shape.lineTo(Math.cos(a4) * rBase, Math.sin(a4) * rBase);
    }
    shape.closePath();

    const hubR = Math.max(innerR * 0.42, outerR * 0.24);
    const rimInnerR = Math.max(hubR + 0.12, innerR);
    if (spokeCount >= 3 && rimInnerR > hubR * 1.25) {
      const sector = (Math.PI * 2) / spokeCount;
      const pad = 0.15;
      for (let s = 0; s < spokeCount; s++) {
        const s0 = s * sector + pad;
        const s1 = (s + 1) * sector - pad;
        if (s1 <= s0 + 0.06) continue;
        const hole = new THREE.Path();
        const arcSteps = 8;
        hole.moveTo(Math.cos(s0) * hubR, Math.sin(s0) * hubR);
        for (let k = 0; k <= arcSteps; k++) {
          const a = s0 + (s1 - s0) * (k / arcSteps);
          hole.lineTo(Math.cos(a) * rimInnerR, Math.sin(a) * rimInnerR);
        }
        for (let k = arcSteps; k >= 0; k--) {
          const a = s0 + (s1 - s0) * (k / arcSteps);
          hole.lineTo(Math.cos(a) * hubR, Math.sin(a) * hubR);
        }
        hole.closePath();
        shape.holes.push(hole);
      }
    }

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: true,
      bevelThickness: thickness * 0.18,
      bevelSize: thickness * 0.14,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -thickness * 0.5);
    return trackGeo(geo);
  }

  // Sleek upright gothic knife-ridge blade beam (continuous radial-plane frame -> zero twist or pinch!)
  function buildTaperedGothicBeam(curve, radiusFn, tubularSegs = 48, radialSegs = 8, planeSideVec = null) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const pt = new THREE.Vector3();
    const tan = new THREE.Vector3();
    const side = new THREE.Vector3();
    const up = new THREE.Vector3();
    const worldUp = new THREE.Vector3(0, 1, 0);
    const fallbackUp = new THREE.Vector3(1, 0, 0);
    const nVec = new THREE.Vector3();

    for (let i = 0; i <= tubularSegs; i++) {
      const u = i / tubularSegs;
      curve.getPointAt(u, pt);
      curve.getTangentAt(u, tan).normalize();
      if (planeSideVec) {
        // Project fixed tangential side vector orthogonal to curve tangent for 100% continuous blade spine
        side.copy(planeSideVec).addScaledVector(tan, -planeSideVec.dot(tan));
        if (side.lengthSq() < 1e-6) {
          side.crossVectors(tan, worldUp);
        }
        side.normalize();
        up.crossVectors(side, tan).normalize();
      } else {
        const refUp = Math.abs(tan.y) > 0.94 ? fallbackUp : worldUp;
        side.crossVectors(tan, refUp).normalize();
        up.crossVectors(side, tan).normalize();
      }

      const rad = radiusFn(u);
      for (let j = 0; j <= radialSegs; j++) {
        const v = j / radialSegs;
        const ang = v * Math.PI * 2;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const keel = 1.0 + 0.38 * Math.pow(Math.abs(c), 2.8);
        const rx = rad * 0.32 * s;
        const ry = rad * 1.42 * c * keel;
        nVec.set(
          up.x * ry + side.x * rx,
          up.y * ry + side.y * rx,
          up.z * ry + side.z * rx
        );
        positions.push(pt.x + nVec.x, pt.y + nVec.y, pt.z + nVec.z);
        nVec.normalize();
        normals.push(nVec.x, nVec.y, nVec.z);
        uvs.push(u, v);
      }
    }

    const row = radialSegs + 1;
    for (let i = 0; i < tubularSegs; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = i * row + j;
        const b = (i + 1) * row + j;
        const c = (i + 1) * row + (j + 1);
        const d = i * row + (j + 1);
        indices.push(a, b, d, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return trackGeo(geo);
  }

  // ---------------------------------------------------------------------------
  // Calibrated Brushed Antique Bronze & Brass Materials (Cinema Specular Luster)
  // ---------------------------------------------------------------------------
  const brushedBronzeBump = buildBrushedBronzeBump();

  function attachBronzeSheenShader(mat, keyTag, rimStrength, warmTintHex) {
    const rimCol = new THREE.Color(warmTintHex);
    mat.customProgramCacheKey = () => `cathedral_bronze_sheen_v2_${keyTag}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uKeyLightDir = sharedUniforms.uKeyLightDir;
      shader.uniforms.uRimColor = { value: rimCol };
      shader.uniforms.uRimStrength = { value: rimStrength };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vBrWPos;\nvarying vec3 vBrWNorm;`)
        .replace("#include <project_vertex>", `#include <project_vertex>\nvBrWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvBrWNorm = normalize(mat3(modelMatrix) * objectNormal);`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform vec3 uKeyLightDir;\nuniform vec3 uRimColor;\nuniform float uRimStrength;\nvarying vec3 vBrWPos;\nvarying vec3 vBrWNorm;`)
        .replace("#include <color_fragment>", `#include <color_fragment>
{
  vec3 N0 = normalize(vBrWNorm);
  float cavityContrast = mix(0.76, 1.08, clamp(N0.y * 0.5 + 0.5, 0.0, 1.0));
  diffuseColor.rgb *= cavityContrast;
}`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
{
  vec3 N = normalize(vBrWNorm);
  vec3 V = normalize(cameraPosition - vBrWPos);
  vec3 L = normalize(uKeyLightDir);
  vec3 H = normalize(L + V);
  vec3 Ltop = normalize(vec3(0.18, 0.96, 0.22));
  vec3 Htop = normalize(Ltop + V);
  float topWarm = clamp(N.y * 0.58 + 0.42, 0.0, 1.0);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float rim = pow(1.0 - ndotv, 2.8);
  float satinSpec = pow(clamp(dot(N, H), 0.0, 1.0), 22.0);
  float crispGlint = pow(clamp(dot(N, Htop), 0.0, 1.0), 76.0) * (0.45 + 0.55 * rim);
  float edgeSpark = pow(1.0 - ndotv, 4.6) * clamp(dot(N, Ltop) * 0.5 + 0.5, 0.0, 1.0);
  vec3 glintCol = mix(uRimColor, vec3(1.0, 0.94, 0.76), 0.55);
  totalEmissiveRadiance += uRimColor * (rim * topWarm * 0.46 + satinSpec * 0.52) * uRimStrength
                         + glintCol * (crispGlint * 0.92 + edgeSpark * 0.65) * uRimStrength;
}`);
    };
  }

  const darkOxidizedBronzeMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#3c3023"),
    emissive: new THREE.Color("#130e08"),
    emissiveIntensity: 0.30,
    bumpMap: brushedBronzeBump,
    bumpScale: 0.035,
    roughness: 0.34,
    metalness: 0.70,
    transparent: true,
    opacity: 1.0,
  }));
  attachBronzeSheenShader(darkOxidizedBronzeMat, "dark", 0.46, "#efc270");

  const patinatedBronzeMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#7a5f3b"),
    emissive: new THREE.Color("#1f160a"),
    emissiveIntensity: 0.34,
    bumpMap: brushedBronzeBump,
    bumpScale: 0.028,
    roughness: 0.28,
    metalness: 0.72,
    transparent: true,
    opacity: 1.0,
  }));
  attachBronzeSheenShader(patinatedBronzeMat, "patina", 0.50, "#f5cc7d");

  const gildedBrassMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#dcb96e"),
    emissive: new THREE.Color("#3a2a10"),
    emissiveIntensity: 0.42,
    bumpMap: brushedBronzeBump,
    bumpScale: 0.018,
    roughness: 0.22,
    metalness: 0.76,
    transparent: true,
    opacity: 1.0,
  }));
  attachBronzeSheenShader(gildedBrassMat, "brass", 0.52, "#ffe29c");

  const galleryDeckMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#4a3c2d"),
    emissive: new THREE.Color("#16100a"),
    emissiveIntensity: 0.38,
    roughness: 0.52,
    metalness: 0.44,
    transparent: true,
    opacity: 1.0,
  }));

  // ---------------------------------------------------------------------------
  // Shared Sculpted Satellites (2 Matte Cratered Moons — Well-Lit Hero Angles)
  // ---------------------------------------------------------------------------
  const satBundleA = buildCrateredSatelliteBundle("#c48f68", "#5b3a24", 1.7);
  const satBundleB = buildCrateredSatelliteBundle("#cbc3b6", "#5e574e", 6.3);
  const satBundles = [satBundleA, satBundleB];

  const defaultSatellites = [
    { radius: radius * 0.145, orbit_radius: radius * 1.62, inclination: 0.32, asc_node: 0.35, phase: 2.15, speed: 0.052 },
    { radius: radius * 0.105, orbit_radius: radius * 1.98, inclination: -0.34, asc_node: 0.55, phase: 0.42, speed: 0.036 },
  ];
  const rawSats = Array.isArray(params.satellites) ? params.satellites : defaultSatellites;
  const satelliteEntries = [];

  for (let idx = 0; idx < rawSats.length; idx++) {
    const s = rawSats[idx] || {};
    const satR = Number.isFinite(Number(s.radius)) ? Number(s.radius) : radius * (idx === 0 ? 0.145 : 0.105);
    const orbR = Math.max(
      radius * 1.38,
      Number.isFinite(Number(s.orbit_radius)) ? Number(s.orbit_radius) : radius * (1.62 + idx * 0.36)
    );
    const inc = Number.isFinite(Number(s.inclination)) ? Number(s.inclination) : (idx % 2 === 0 ? 0.32 : -0.34);
    const ascNode = Number.isFinite(Number(s.asc_node)) ? Number(s.asc_node) : (0.35 + idx * 0.20);
    const phase = Number.isFinite(Number(s.phase)) ? Number(s.phase) : (idx === 0 ? 2.15 : 0.42);
    const speed = Number.isFinite(Number(s.speed)) ? Number(s.speed) : 0.052 / (1 + idx * 0.4);
    const bundle = satBundles[idx % satBundles.length];

    const orbitPivot = new THREE.Group();
    orbitPivot.name = `satellite_orbit_${idx}`;
    orbitPivot.rotation.set(inc, ascNode, inc * 0.22);
    root.add(orbitPivot);

    const satMat = trackMat(new THREE.MeshStandardMaterial({
      map: bundle.albedoTex,
      bumpMap: bundle.bumpTex,
      bumpScale: 0.28,
      roughness: 0.86,
      metalness: 0.08,
      emissive: new THREE.Color(idx === 0 ? "#24150b" : "#22211e"),
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 1.0,
    }));
    satMat.customProgramCacheKey = () => `cathedral_lunar_moon_v1_${idx}`;
    satMat.onBeforeCompile = (shader) => {
      shader.uniforms.uLunar = sharedUniforms.uLunar;
      shader.uniforms.uThemeDark = sharedUniforms.uThemeDark;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vMoonWPos;\nvarying vec3 vMoonWNorm;`)
        .replace("#include <project_vertex>", `#include <project_vertex>\nvMoonWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvMoonWNorm = normalize(mat3(modelMatrix) * objectNormal);`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform float uLunar;\nuniform float uThemeDark;\nvarying vec3 vMoonWPos;\nvarying vec3 vMoonWNorm;`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
if (uLunar > 0.01) {
  vec3 vDir = normalize(cameraPosition - vMoonWPos);
  float rim = pow(1.0 - clamp(abs(dot(normalize(vMoonWNorm), vDir)), 0.0, 1.0), 2.1);
  totalEmissiveRadiance += vec3(0.42, 0.39, 0.32) * rim * uLunar * mix(0.45, 0.95, uThemeDark);
}`);
    };

    const satMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(satR, 44, 32)), satMat);
    satMesh.castShadow = true;
    satMesh.receiveShadow = true;
    satMesh.position.set(Math.cos(phase) * orbR, 0, Math.sin(phase) * orbR);
    orbitPivot.add(satMesh);

    satelliteEntries.push({
      pivot: orbitPivot,
      mesh: satMesh,
      mat: satMat,
      baseRadius: satR,
      orbitRadius: orbR,
      initialAngle: phase,
      orbitSpeed: speed,
    });
  }

  // ---------------------------------------------------------------------------
  // MODEL 1: `"armillary"` — Cathedral-Scale Monumental Gothic Orrery & Rotunda
  // ---------------------------------------------------------------------------
  const armillaryGroup = new THREE.Group();
  armillaryGroup.name = "cosmology_model_armillary";
  const armillaryRotatingAssembly = new THREE.Group();
  armillaryRotatingAssembly.name = "armillary_rotating_cantilever_assembly";
  const animatedGears = [];
  const rotundaMaterials = [];
  const rotundaBays = [];
  let oculusKeyLight = null;
  let warmFloorBounceLight = null;
  let coolStoneFillLight = null;

  // Cathedral Rotunda spatial constants (scaled cleanly from `radius`)
  const basePlinthY = -radius * 3.25;
  const rotundaFloorR = radius * 5.55; // ~51 units at R=9.2 (spacious museum rotunda)
  const rotundaCorniceY = radius * 2.85;
  const rotundaWallH = rotundaCorniceY - basePlinthY;
  const rotundaDomeTopY = radius * 6.05;
  const rotundaOculusR = radius * 2.15;

  // Procedural Cathedral Textures (Polished Marble Floor + Roughness Map, Sandstone Lancet Wall, Frescoed Dome)
  function buildRotundaFloorTextures() {
    const size = 1024;
    const c = document.createElement("canvas");
    c.width = size; c.height = size;
    const g = c.getContext("2d");

    const cr = document.createElement("canvas");
    cr.width = size; cr.height = size;
    const gr = cr.getContext("2d");

    const cx = size * 0.5;
    const cy = size * 0.5;

    // Sunlit warm ivory-gold central reflection pool transitioning to deep polished bluestone perimeter
    const radGrad = g.createRadialGradient(cx, cy, size * 0.03, cx, cy, size * 0.50);
    radGrad.addColorStop(0.0, "#f7e6b8");
    radGrad.addColorStop(0.22, "#ead5a1");
    radGrad.addColorStop(0.42, "#cbbda0");
    radGrad.addColorStop(0.62, "#748896");
    radGrad.addColorStop(0.82, "#465b69");
    radGrad.addColorStop(1.0, "#2b3b47");
    g.fillStyle = radGrad;
    g.fillRect(0, 0, size, size);

    // Base polished marble roughness (mirror-glossy in bluestone perimeter & central reflection pool)
    const roughGrad = gr.createRadialGradient(cx, cy, size * 0.03, cx, cy, size * 0.50);
    roughGrad.addColorStop(0.0, "#2a2a2a");
    roughGrad.addColorStop(0.38, "#383838");
    roughGrad.addColorStop(0.72, "#242424");
    roughGrad.addColorStop(1.0, "#303030");
    gr.fillStyle = roughGrad;
    gr.fillRect(0, 0, size, size);

    // Subtle marble veining & polished stone tonal variation
    for (let i = 0; i < 72; i++) {
      const ang = hash2(i * 3.1, 1.7) * Math.PI * 2;
      const r0 = hash2(i * 2.3, 4.9) * size * 0.44;
      const r1 = r0 + (0.06 + hash2(i * 5.7, 2.1) * 0.14) * size;
      g.strokeStyle = i % 2 === 0 ? "rgba(255, 249, 234, 0.12)" : "rgba(38, 52, 62, 0.09)";
      g.lineWidth = 1.2 + hash2(i, 8.3) * 3.2;
      g.beginPath();
      g.arc(cx, cy, (r0 + r1) * 0.5, ang, ang + 0.35 + hash2(i, 9.1) * 0.55);
      g.stroke();
    }

    // Concentric stone slab rings & radial ashlar seams (slightly rougher in joints)
    g.strokeStyle = "rgba(44, 52, 58, 0.24)";
    g.lineWidth = 1.6;
    gr.strokeStyle = "#888888";
    gr.lineWidth = 2.2;
    for (const frac of [0.16, 0.28, 0.42, 0.56, 0.72, 0.86, 0.96]) {
      g.beginPath(); g.arc(cx, cy, size * 0.5 * frac, 0, Math.PI * 2); g.stroke();
      gr.beginPath(); gr.arc(cx, cy, size * 0.5 * frac, 0, Math.PI * 2); gr.stroke();
    }
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * size * 0.14, cy + Math.sin(a) * size * 0.14);
      g.lineTo(cx + Math.cos(a) * size * 0.50, cy + Math.sin(a) * size * 0.50);
      g.stroke();
      gr.beginPath();
      gr.moveTo(cx + Math.cos(a) * size * 0.14, cy + Math.sin(a) * size * 0.14);
      gr.lineTo(cx + Math.cos(a) * size * 0.50, cy + Math.sin(a) * size * 0.50);
      gr.stroke();
    }

    // Crisp inlaid astronomical brass rings, astrolabe degree ticks & compass meridians
    g.strokeStyle = "rgba(212, 174, 98, 0.68)";
    g.lineWidth = 2.8;
    gr.strokeStyle = "#1c1c1c";
    gr.lineWidth = 3.4;
    for (const frac of [0.34, 0.54, 0.74, 0.91]) {
      const rr = size * 0.5 * frac;
      g.beginPath(); g.arc(cx, cy, rr, 0, Math.PI * 2); g.stroke();
      gr.beginPath(); gr.arc(cx, cy, rr, 0, Math.PI * 2); gr.stroke();
      // Delicate secondary hairline inset ring
      g.save();
      g.strokeStyle = "rgba(34, 42, 48, 0.42)";
      g.lineWidth = 1.4;
      g.beginPath(); g.arc(cx, cy, rr - 4.5, 0, Math.PI * 2); g.stroke();
      g.restore();
    }
    // Fine astrolabe degree ticks around the primary 0.54 and 0.74 brass rings
    g.strokeStyle = "rgba(222, 188, 114, 0.52)";
    g.lineWidth = 1.4;
    for (let k = 0; k < 72; k++) {
      const a = (k / 72) * Math.PI * 2;
      const isMajor = (k % 6 === 0);
      const r0 = size * 0.5 * 0.74;
      const len = isMajor ? 11.0 : 5.5;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * (r0 - len), cy + Math.sin(a) * (r0 - len));
      g.lineTo(cx + Math.cos(a) * (r0 + len * 0.5), cy + Math.sin(a) * (r0 + len * 0.5));
      g.stroke();
    }

    const albedoTex = trackTex(new THREE.CanvasTexture(c));
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.anisotropy = maxAnisotropy;

    const roughTex = trackTex(new THREE.CanvasTexture(cr));
    roughTex.colorSpace = THREE.NoColorSpace;
    roughTex.anisotropy = maxAnisotropy;

    return { albedoTex, roughTex };
  }

  function buildRotundaWallTexture() {
    const w = 1024;
    const h = 512;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");

    // Monumental vaulted limestone gradient: sunlit warm cornice down to cool shadowed plinth
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, "#a99474");
    bg.addColorStop(0.22, "#9a8a73");
    bg.addColorStop(0.58, "#7e7971");
    bg.addColorStop(0.86, "#5e6264");
    bg.addColorStop(1.0, "#43494e");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    // Subtle ashlar masonry courses with staggered vertical joints & tonal stone variation
    const courseH = 26;
    for (let row = 0; row * courseH < h; row++) {
      const y0 = row * courseH;
      const cols = 24;
      const colW = w / cols;
      const stagger = (row % 2) * (colW * 0.5);
      for (let col = -1; col <= cols; col++) {
        const tone = (hash2(col * 3.1 + 1.7, row * 5.3 + 2.1) - 0.5) * 14;
        g.fillStyle = tone > 0
          ? `rgba(245, 228, 198, ${(tone / 14) * 0.055})`
          : `rgba(26, 28, 34, ${(-tone / 14) * 0.075})`;
        g.fillRect(col * colW + stagger, y0, colW - 1, courseH - 1);
      }
      g.strokeStyle = "rgba(38, 34, 30, 0.18)";
      g.lineWidth = 1.1;
      g.beginPath();
      g.moveTo(0, y0);
      g.lineTo(w, y0);
      g.stroke();
    }

    const bays = 12;
    const bayW = w / bays;
    for (let i = 0; i < bays; i++) {
      const bx = i * bayW + bayW * 0.5;
      const archW = bayW * 0.58;
      const archBot = h * 0.98;
      const archSpring = h * 0.50;
      const archApex = h * 0.13;

      // Deep shadowed outer spandrel drop-shadow framing each pointed lancet bay
      g.fillStyle = "rgba(24, 26, 30, 0.24)";
      g.beginPath();
      g.moveTo(bx - archW * 0.56, archBot);
      g.lineTo(bx - archW * 0.56, archSpring - 4);
      g.quadraticCurveTo(bx - archW * 0.50, archApex + 26, bx, archApex - 8);
      g.quadraticCurveTo(bx + archW * 0.50, archApex + 26, bx + archW * 0.56, archSpring - 4);
      g.lineTo(bx + archW * 0.56, archBot);
      g.closePath();
      g.fill();

      // Deep recessed pointed lancet alcove (shadowed cool slate-indigo depth at doorway base)
      const alcGrad = g.createLinearGradient(0, archApex, 0, archBot);
      alcGrad.addColorStop(0.0, "#5c5952");
      alcGrad.addColorStop(0.40, "#43494f");
      alcGrad.addColorStop(0.76, "#283139");
      alcGrad.addColorStop(1.0, "#141c23");
      g.fillStyle = alcGrad;
      g.beginPath();
      g.moveTo(bx - archW * 0.5, archBot);
      g.lineTo(bx - archW * 0.5, archSpring);
      g.quadraticCurveTo(bx - archW * 0.45, archApex + 32, bx, archApex);
      g.quadraticCurveTo(bx + archW * 0.45, archApex + 32, bx + archW * 0.5, archSpring);
      g.lineTo(bx + archW * 0.5, archBot);
      g.closePath();
      g.fill();

      // Inner dark doorway recess at the lower third of each lancet
      const doorGrad = g.createLinearGradient(0, h * 0.58, 0, archBot);
      doorGrad.addColorStop(0.0, "rgba(18, 24, 30, 0.58)");
      doorGrad.addColorStop(1.0, "rgba(8, 12, 16, 0.88)");
      g.fillStyle = doorGrad;
      g.beginPath();
      g.moveTo(bx - archW * 0.30, archBot);
      g.lineTo(bx - archW * 0.30, h * 0.72);
      g.quadraticCurveTo(bx - archW * 0.26, h * 0.59, bx, h * 0.54);
      g.quadraticCurveTo(bx + archW * 0.26, h * 0.59, bx + archW * 0.30, h * 0.72);
      g.lineTo(bx + archW * 0.30, archBot);
      g.closePath();
      g.fill();

      // Warm golden grazing highlight on the outer arch bevel
      g.strokeStyle = "rgba(246, 224, 178, 0.62)";
      g.lineWidth = 3.2;
      g.beginPath();
      g.moveTo(bx - archW * 0.5, archBot);
      g.lineTo(bx - archW * 0.5, archSpring);
      g.quadraticCurveTo(bx - archW * 0.45, archApex + 32, bx, archApex);
      g.quadraticCurveTo(bx + archW * 0.45, archApex + 32, bx + archW * 0.5, archSpring);
      g.lineTo(bx + archW * 0.5, archBot);
      g.stroke();

      // Recessed inner Gothic tracery sub-arch & vertical mullion bar
      g.strokeStyle = "rgba(198, 184, 156, 0.36)";
      g.lineWidth = 1.9;
      g.beginPath();
      g.moveTo(bx - archW * 0.33, archBot);
      g.lineTo(bx - archW * 0.33, archSpring + 10);
      g.quadraticCurveTo(bx - archW * 0.28, archApex + 52, bx, archApex + 22);
      g.quadraticCurveTo(bx + archW * 0.28, archApex + 52, bx + archW * 0.33, archSpring + 10);
      g.lineTo(bx + archW * 0.33, archBot);
      g.stroke();

      // Delicate upper lancet tracery rosette & mullion
      g.strokeStyle = "rgba(182, 168, 144, 0.28)";
      g.lineWidth = 1.4;
      g.beginPath();
      g.arc(bx, archApex + 56, archW * 0.14, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(bx, archApex + 70);
      g.lineTo(bx, h * 0.54);
      g.stroke();

      // Pilaster shadow gutter between bays
      const px = i * bayW;
      const pilShadow = g.createLinearGradient(px - 10, 0, px + 10, 0);
      pilShadow.addColorStop(0.0, "rgba(22, 20, 18, 0.0)");
      pilShadow.addColorStop(0.5, "rgba(22, 20, 18, 0.32)");
      pilShadow.addColorStop(1.0, "rgba(22, 20, 18, 0.0)");
      g.fillStyle = pilShadow;
      g.fillRect(px - 10, 0, 20, h);
    }

    // Molded upper cornice band with warm top bevel and deep cast shadow lip underneath
    g.fillStyle = "rgba(232, 208, 162, 0.52)";
    g.fillRect(0, 0, w, 20);
    g.fillStyle = "rgba(42, 34, 24, 0.56)";
    g.fillRect(0, 20, w, 12);
    g.fillStyle = "rgba(20, 22, 26, 0.28)";
    g.fillRect(0, 32, w, 14);

    // Lower baseboard dado molding
    g.fillStyle = "rgba(26, 30, 36, 0.42)";
    g.fillRect(0, h - 22, w, 22);

    const tex = trackTex(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = maxAnisotropy;
    return tex;
  }

  function buildRotundaDomeTexture() {
    const w = 1024;
    const h = 512;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");

    // Warm sunlit ochre-limestone dome curving from shadowed cornice (bottom) to golden oculus (top)
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, "#e5ca96");
    bg.addColorStop(0.24, "#cbb082");
    bg.addColorStop(0.58, "#a88f69");
    bg.addColorStop(0.84, "#887559");
    bg.addColorStop(1.0, "#6c5e49");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    // Subtle stone plaster grain across dome vaults
    for (let i = 0; i < 180; i++) {
      const gx = hash2(i * 2.1, 7.3) * w;
      const gy = hash2(i * 4.7, 1.9) * h;
      const gr = 18 + hash2(i * 6.3, 3.1) * 44;
      g.fillStyle = i % 2 === 0 ? "rgba(255, 236, 194, 0.04)" : "rgba(44, 34, 22, 0.055)";
      g.beginPath();
      g.arc(gx, gy, gr, 0, Math.PI * 2);
      g.fill();
    }

    // Deep coffered dome panels between horizontal rings and 12 meridian ribs
    const bays = 12;
    const bayW = w / bays;
    const bands = [0.06, 0.24, 0.44, 0.72, 0.94];
    for (let b = 0; b < bands.length - 1; b++) {
      const yTop = h * bands[b];
      const yBot = h * bands[b + 1];
      for (let i = 0; i < bays; i++) {
        const x0 = i * bayW + 8;
        const x1 = (i + 1) * bayW - 8;
        const padY = (yBot - yTop) * 0.11;
        // Shadowed coffer recess
        const cofGrad = g.createLinearGradient(0, yTop + padY, 0, yBot - padY);
        cofGrad.addColorStop(0.0, "rgba(42, 32, 20, 0.34)");
        cofGrad.addColorStop(0.32, "rgba(58, 46, 30, 0.14)");
        cofGrad.addColorStop(0.82, "rgba(255, 232, 184, 0.08)");
        cofGrad.addColorStop(1.0, "rgba(255, 236, 190, 0.22)");
        g.fillStyle = cofGrad;
        g.fillRect(x0, yTop + padY, x1 - x0, (yBot - yTop) - padY * 2);

        g.strokeStyle = "rgba(56, 44, 28, 0.36)";
        g.lineWidth = 1.6;
        g.strokeRect(x0, yTop + padY, x1 - x0, (yBot - yTop) - padY * 2);
      }
    }

    // Horizontal structural coffer rings with shadow underside & warm upper lip
    for (const yf of [0.24, 0.44, 0.72, 0.94]) {
      g.fillStyle = "rgba(52, 40, 26, 0.44)";
      g.fillRect(0, h * yf - 4, w, 8);
      g.fillStyle = "rgba(246, 224, 178, 0.38)";
      g.fillRect(0, h * yf - 6, w, 2.5);
    }

    // 12 Meridian ribs + painted circular sage-limestone fresco medallions
    for (let i = 0; i < bays; i++) {
      const bx = i * bayW;
      // Bold shadowed meridian rib gutter
      g.fillStyle = "rgba(54, 42, 28, 0.46)";
      g.fillRect(bx - 5, 0, 10, h);
      g.fillStyle = "rgba(248, 226, 180, 0.34)";
      g.fillRect(bx - 2, 0, 3, h);

      // Painted fresco medallion in the broad middle coffer band (y ~ 0.58)
      const mx = bx + bayW * 0.5;
      const my = h * 0.58;
      const mr = bayW * 0.29;

      // Outer carved recess shadow
      g.fillStyle = "rgba(44, 36, 24, 0.42)";
      g.beginPath();
      g.arc(mx, my, mr * 1.10, 0, Math.PI * 2);
      g.fill();

      // Cool sage-patina plaster medallion disc (matching classical cathedral frescoes)
      const medGrad = g.createRadialGradient(mx - mr * 0.2, my - mr * 0.2, mr * 0.1, mx, my, mr);
      medGrad.addColorStop(0.0, "#b8c0ae");
      medGrad.addColorStop(0.72, "#8f9b8c");
      medGrad.addColorStop(1.0, "#687368");
      g.fillStyle = medGrad;
      g.beginPath();
      g.arc(mx, my, mr, 0, Math.PI * 2);
      g.fill();

      // Carved stone molding rim
      g.strokeStyle = "rgba(238, 218, 178, 0.58)";
      g.lineWidth = 2.6;
      g.stroke();

      // Inner emblem ring & geometric astronomical motif (varies subtly per bay)
      g.strokeStyle = "rgba(54, 62, 56, 0.62)";
      g.lineWidth = 1.7;
      g.beginPath();
      g.arc(mx, my, mr * 0.68, 0, Math.PI * 2);
      g.stroke();

      g.beginPath();
      const rot = (i % 4) * (Math.PI * 0.25);
      for (let s = 0; s < 4; s++) {
        const a = rot + s * (Math.PI * 0.5);
        g.moveTo(mx + Math.cos(a) * mr * 0.18, my + Math.sin(a) * mr * 0.18);
        g.lineTo(mx + Math.cos(a) * mr * 0.54, my + Math.sin(a) * mr * 0.54);
      }
      g.stroke();
      g.beginPath();
      g.arc(mx, my, mr * 0.22, 0, Math.PI * 2);
      g.stroke();
    }

    const tex = trackTex(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = maxAnisotropy;
    return tex;
  }

  // 8 Monumental Weathered Stone / Marble Planetary Bodies with Dramatic Cathedral Scale Hierarchy
  const planetArchSpecs = [
    // 0: Hero Upper-Right Colossal Giant (1.35x central planet!) — sunlit blue-slate & warm-ochre marble + double bronze ring + companion
    { az: 0.44, dist: radius * 2.96, y: radius * 2.58, pRad: radius * 1.35, hexL: "#e2eceb", hexM: "#9fb5b8", hexD: "#5a6e73", hasDoubleRing: true, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.32, elbowLift: 0.24, hasCompanion: true, speed: 0.008 },
    // 1: Hero Upper-Left Giant (0.95x central planet!) — luminous pale-sage weathered limestone + crescent cradle & pointer finial
    { az: 2.62, dist: radius * 3.04, y: radius * 2.22, pRad: radius * 0.95, hexL: "#efeee0", hexM: "#bcc3b3", hexD: "#747d6e", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.36, elbowLift: 0.90, hasPointerFinial: true, speed: 0.008 },
    // 2: Mid-Right Cracked Alabaster/Marble Sphere (0.68x) cradled in sweeping winged gothic crescent arm
    { az: 0.06, dist: radius * 2.68, y: -radius * 0.22, pRad: radius * 0.68, hexL: "#ede7db", hexM: "#bbb2a3", hexD: "#6c6358", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.44, elbowLift: -0.26, hasWingSpurs: true, speed: 0.008 },
    // 3: Mid-Left Weathered Ivory Stone Sphere (0.62x) with slender tilted single bronze ring
    { az: 3.00, dist: radius * 2.64, y: -radius * 0.08, pRad: radius * 0.62, hexL: "#e8e0d1", hexM: "#b6aa97", hexD: "#685e50", hasDoubleRing: false, hasSingleRing: true, hasArm: true, armRootY: -radius * 1.38, elbowLift: -0.14, speed: 0.008 },
    // 4: High-Rear-Center Weathered Pale-Sage Sphere (0.50x) framed directly beneath the gothic oculus
    { az: -1.58, dist: radius * 1.76, y: radius * 2.62, pRad: radius * 0.50, hexL: "#dce1d6", hexM: "#9ea79b", hexD: "#5b635a", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.26, elbowLift: 1.10, speed: 0.008 },
    // 5: Rear-Right Mid-High Oxidized Sandstone Sphere (0.64x)
    { az: -0.94, dist: radius * 3.05, y: radius * 1.12, pRad: radius * 0.64, hexL: "#e2cfb5", hexM: "#ac9273", hexD: "#64513c", hasDoubleRing: false, hasSingleRing: true, hasArm: true, armRootY: -radius * 1.34, elbowLift: 0.48, speed: 0.008 },
    // 6: Rear-Left Mid-Low Slate-Marble Sphere (0.54x)
    { az: -2.28, dist: radius * 2.96, y: radius * 0.38, pRad: radius * 0.54, hexL: "#d2d9de", hexM: "#919da6", hexD: "#545f67", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.40, elbowLift: 0.16, speed: 0.008 },
    // 7: Inner-Left Small Warm Limestone Companion tucked near the central golden equatorial ring
    { az: 2.34, dist: radius * 1.66, y: -radius * 0.20, pRad: radius * 0.24, hexL: "#ebe1ca", hexM: "#baa88b", hexD: "#6f614c", hasDoubleRing: false, hasSingleRing: false, hasArm: false, armRootY: -radius * 1.24, elbowLift: 0.0, speed: 0.008 },
  ];

  // Sleek Mathematically Pure Hyperbolic Fresnel Edge-Unfolding Veil Shader (Unfiltered Planes)
  function createHyperbolicVeilMaterial(baseColor) {
    return trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uUnfiltered: sharedUniforms.uUnfiltered,
        uThemeDark: sharedUniforms.uThemeDark,
        uOceanTime: sharedUniforms.uOceanTime,
        uDescentFade: sharedUniforms.uDescentFade,
        uBaseColor: { value: baseColor.clone() },
      },
      vertexShader: `
        uniform float uUnfiltered;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          vec3 n = normalize(normal);
          vec4 worldPos0 = modelMatrix * vec4(position, 1.0);
          vec3 worldNorm = normalize(mat3(modelMatrix) * n);
          vec3 vDir = normalize(cameraPosition - worldPos0.xyz);
          float grazing = 1.0 - abs(dot(worldNorm, vDir));
          float hypWarp = tanh(grazing * 2.2) * 0.28 * uUnfiltered;
          vec3 displaced = position * (1.0 + hypWarp);
          vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
          vNormalW = worldNorm;
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform float uUnfiltered;
        uniform float uThemeDark;
        uniform float uOceanTime;
        uniform float uDescentFade;
        uniform vec3 uBaseColor;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          float vis = smoothstep(0.12, 0.88, uUnfiltered) * uDescentFade;
          if (vis < 0.005) discard;
          float ndotv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0);
          float outerFade = smoothstep(0.015, 0.22, ndotv);
          float fresnel = pow(1.0 - ndotv, 2.2) * outerFade;
          float hypCoord = atanh(clamp(1.0 - ndotv, 0.0, 0.95));
          // Dual-harmonic hyperbolic foliation contours (primary gold + fine secondary geodesic)
          float contourMain = exp(-pow(abs(fract(hypCoord * 2.8 - uOceanTime * 0.07) - 0.5) / 0.042, 2.0));
          float contourSub = exp(-pow(abs(fract(hypCoord * 5.6 - uOceanTime * 0.14) - 0.5) / 0.032, 2.0)) * 0.42;
          float contour = clamp(contourMain + contourSub, 0.0, 1.0);
          vec3 goldEtch = mix(vec3(0.50, 0.36, 0.14), vec3(0.96, 0.84, 0.56), uThemeDark);
          vec3 slateVeil = mix(uBaseColor * 0.82, uBaseColor * 1.15, uThemeDark);
          vec3 tint = mix(slateVeil, goldEtch, 0.58 + 0.40 * contour);
          float alpha = vis * fresnel * (0.28 + 0.78 * contour) * mix(0.82, 0.95, uThemeDark);
          gl_FragColor = vec4(tint, clamp(alpha, 0.0, 0.78));
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    }));
  }

  const outerPlanetGroup = new THREE.Group();
  outerPlanetGroup.name = "outer_planetary_bodies";
  root.add(outerPlanetGroup);
  const outerPlanetEntries = [];
  const armillaryPlanetHardware = [];

  for (let i = 0; i < planetArchSpecs.length; i++) {
    const sp = planetArchSpecs[i];
    const stoneBundle = buildWeatheredStoneBundle(sp.hexL, sp.hexM, sp.hexD, i * 4.1 + 1.3);
    const px = Math.cos(sp.az) * sp.dist;
    const py = sp.y;
    const pz = Math.sin(sp.az) * sp.dist;

    const holder = new THREE.Group();
    holder.position.set(px, py, pz);
    outerPlanetGroup.add(holder);

    const pMat = trackMat(new THREE.MeshStandardMaterial({
      map: stoneBundle.albedoTex,
      bumpMap: stoneBundle.bumpTex,
      bumpScale: 0.46,
      roughness: 0.82,
      metalness: 0.07,
      emissive: new THREE.Color(sp.hexM),
      emissiveIntensity: 0.16,
      transparent: true,
      opacity: 1.0,
    }));
    pMat.customProgramCacheKey = () => "cathedral_outer_planet_core_v2";
    pMat.onBeforeCompile = (shader) => {
      shader.uniforms.uArmillary = sharedUniforms.uArmillary;
      shader.uniforms.uUnfiltered = sharedUniforms.uUnfiltered;
      shader.uniforms.uThemeDark = sharedUniforms.uThemeDark;
      shader.uniforms.uKeyLightDir = sharedUniforms.uKeyLightDir;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vPlanetWNormal;\nvarying vec3 vPlanetWPos;`)
        .replace("#include <project_vertex>", `#include <project_vertex>\nvPlanetWNormal = normalize(mat3(modelMatrix) * objectNormal);\nvPlanetWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform float uArmillary;\nuniform float uUnfiltered;\nuniform float uThemeDark;\nuniform vec3 uKeyLightDir;\nvarying vec3 vPlanetWNormal;\nvarying vec3 vPlanetWPos;`)
        .replace("#include <color_fragment>", `#include <color_fragment>
if (uArmillary > 0.01) {
  vec3 Np = normalize(vPlanetWNormal);
  vec3 Lp = normalize(uKeyLightDir);
  float keyFactor = clamp(dot(Np, Lp) * 0.5 + 0.5, 0.0, 1.0);
  // Sculpted warm-oculus key side vs. cool shadowed cathedral slate underside
  vec3 shadowTone = mix(vec3(0.70, 0.76, 0.85), vec3(1.06, 1.02, 0.94), smoothstep(0.18, 0.82, keyFactor));
  diffuseColor.rgb *= mix(vec3(1.0), shadowTone, uArmillary * 0.72);
}`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
{
  vec3 Np = normalize(vPlanetWNormal);
  vec3 vDir = normalize(cameraPosition - vPlanetWPos);
  float rim = pow(1.0 - clamp(abs(dot(Np, vDir)), 0.0, 1.0), 2.3);
  if (uArmillary > 0.01) {
    vec3 toCenter = normalize(-vPlanetWPos);
    float centerGlow = clamp(dot(Np, toCenter), 0.0, 1.0);
    float oculusTop = clamp(dot(Np, normalize(vec3(0.2, 0.95, 0.2))), 0.0, 1.0);
    totalEmissiveRadiance += (vec3(0.95, 0.76, 0.40) * centerGlow * 0.22 + vec3(0.98, 0.88, 0.64) * rim * oculusTop * 0.26) * uArmillary;
  }
  if (uUnfiltered > 0.01) {
    totalEmissiveRadiance += vec3(0.62, 0.48, 0.24) * rim * uUnfiltered * mix(0.42, 0.85, uThemeDark);
  }
}`);
    };

    const pMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(sp.pRad, 52, 36)), pMat);
    pMesh.castShadow = true;
    pMesh.receiveShadow = true;
    holder.add(pMesh);

    const veilMesh = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(sp.pRad * 1.36, 40, 28)),
      createHyperbolicVeilMaterial(new THREE.Color(sp.hexM))
    );
    veilMesh.renderOrder = 4;
    holder.add(veilMesh);

    const hwGroup = new THREE.Group();
    if (sp.hasDoubleRing) {
      const rIn = sp.pRad * 1.13;
      const rOut = sp.pRad * 1.25;
      const ringFrame = new THREE.Group();
      ringFrame.rotation.set(0.36, 0.22, -0.44);

      const innerR = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(rIn, 0.14, 12, 112)), darkOxidizedBronzeMat);
      innerR.rotation.x = Math.PI / 2;
      ringFrame.add(innerR);

      const outerR = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(rOut, 0.18, 12, 112)), patinatedBronzeMat);
      outerR.rotation.x = Math.PI / 2;
      ringFrame.add(outerR);

      const midWire = new THREE.Mesh(trackGeo(new THREE.TorusGeometry((rIn + rOut) * 0.5, 0.06, 8, 96)), gildedBrassMat);
      midWire.rotation.x = Math.PI / 2;
      ringFrame.add(midWire);

      const strutGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.055, rOut - rIn, 6));
      const rMid = (rIn + rOut) * 0.5;
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        const strut = new THREE.Mesh(strutGeo, patinatedBronzeMat);
        strut.position.set(Math.cos(a) * rMid, 0, Math.sin(a) * rMid);
        strut.rotation.z = Math.PI / 2;
        strut.rotation.y = -a;
        ringFrame.add(strut);
      }
      hwGroup.add(ringFrame);
    } else if (sp.hasSingleRing) {
      const sRing = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(sp.pRad * 1.44, 0.065, 10, 84)),
        patinatedBronzeMat
      );
      sRing.rotation.set(Math.PI / 2 + 0.16, 0.1, -0.14);
      hwGroup.add(sRing);
    }

    if (sp.hasCompanion) {
      const compBundle = buildWeatheredStoneBundle("#bcc6be", "#838e86", "#49534b", 9.9);
      const compMat = trackMat(new THREE.MeshStandardMaterial({
        map: compBundle.albedoTex,
        bumpMap: compBundle.bumpTex,
        bumpScale: 0.24,
        roughness: 0.86,
        metalness: 0.05,
        emissive: new THREE.Color("#2a302b"),
        emissiveIntensity: 0.26,
        transparent: true,
        opacity: 1.0,
      }));
      const compMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(sp.pRad * 0.34, 32, 24)), compMat);
      compMesh.position.set(sp.pRad * 0.94, -sp.pRad * 0.44, -sp.pRad * 0.58);
      hwGroup.add(compMesh);
      armillaryPlanetHardware.push({ obj: compMesh, mat: compMat });
    }

    holder.add(hwGroup);
    armillaryPlanetHardware.push({ obj: hwGroup, mat: null });

    outerPlanetEntries.push({
      holder,
      mesh: pMesh,
      mat: pMat,
      veil: veilMesh,
      spec: sp,
      baseAz: sp.az,
      dist: sp.dist,
      baseY: sp.y,
      basePos: new THREE.Vector3(px, py, pz),
      pRad: sp.pRad,
      orbitSpeed: sp.speed,
    });
  }

  // Build Cathedral Rotunda + Monumental Gothic Orrery Structure (Model 1: `"armillary"`)
  let dustMotesPoints = null;
  if (showOrrery) {
    // 1.0) Semi-Open Cathedral Rotunda (Polished Marble Floor + BackSide Lancet Wall + Vaulted Dome + Oculus + God-Rays + Dust Motes)
    const rotundaGroup = new THREE.Group();
    rotundaGroup.name = "armillary_cathedral_rotunda";

    const floorTexBundle = buildRotundaFloorTextures();
    const wallTex = buildRotundaWallTexture();
    const domeTex = buildRotundaDomeTexture();

    const rotundaFloorMat = trackMat(new THREE.MeshStandardMaterial({
      map: floorTexBundle.albedoTex,
      roughnessMap: floorTexBundle.roughTex,
      roughness: 0.84,
      metalness: 0.26,
      emissive: new THREE.Color("#241d14"),
      emissiveIntensity: 0.18,
      transparent: true,
      opacity: 1.0,
      side: THREE.FrontSide,
    }));
    // Polished-marble specular reflection pool under the central planet + cool bluestone Fresnel perimeter
    rotundaFloorMat.customProgramCacheKey = () => "cathedral_marble_floor_sheen_v2";
    rotundaFloorMat.onBeforeCompile = (shader) => {
      shader.uniforms.uGlobeRadius = sharedUniforms.uGlobeRadius;
      shader.uniforms.uThemeDark = sharedUniforms.uThemeDark;
      shader.uniforms.uKeyLightDir = sharedUniforms.uKeyLightDir;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vFloorWPos;`)
        .replace("#include <project_vertex>", `#include <project_vertex>\nvFloorWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform float uGlobeRadius;\nuniform float uThemeDark;\nuniform vec3 uKeyLightDir;\nvarying vec3 vFloorWPos;`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
{
  vec3 V = normalize(cameraPosition - vFloorWPos);
  float fresnel = pow(1.0 - clamp(abs(V.y), 0.0, 1.0), 2.2);
  float rNorm = length(vFloorWPos.xz) / max(1.0, uGlobeRadius * 5.55);
  float ang = atan(vFloorWPos.z, vFloorWPos.x);
  // Soft sunlit reflection pool under the central planet with subtle oculus tracery dapple
  float oculusPool = exp(-pow(rNorm / 0.42, 2.0));
  float innerGlow = exp(-pow(rNorm / 0.22, 2.0));
  float traceryDapple = 0.92 + 0.08 * cos(ang * 16.0);
  // Subtle specular glint along concentric inlaid brass floor tracks
  float brassTrack = exp(-pow((rNorm - 0.56) / 0.008, 2.0))
                   + exp(-pow((rNorm - 0.75) / 0.008, 2.0))
                   + exp(-pow((rNorm - 0.92) / 0.008, 2.0));
  vec3 warmPool = (vec3(0.68, 0.55, 0.30) * oculusPool * traceryDapple + vec3(0.44, 0.36, 0.20) * innerGlow)
                * (0.45 + 0.55 * fresnel) * mix(0.62, 0.42, uThemeDark);
  vec3 coolReflect = vec3(0.18, 0.28, 0.38) * fresnel * smoothstep(0.34, 0.95, rNorm) * mix(0.42, 0.30, uThemeDark);
  vec3 brassSheen = vec3(0.95, 0.78, 0.42) * brassTrack * (0.28 + 0.72 * fresnel) * mix(0.55, 0.45, uThemeDark);
  totalEmissiveRadiance += warmPool + coolReflect + brassSheen;
}`);
    };

    function attachRotundaChiaroscuroShader(mat, keyTag, opts = {}) {
      const grazeStrength = opts.grazeStrength ?? 0.34;
      const shadowFloor = opts.shadowFloor ?? 0.54;
      const oculusWarmth = opts.oculusWarmth ?? 0.36;
      const isBackSide = Boolean(opts.isBackSide);
      mat.customProgramCacheKey = () => `cathedral_rotunda_chiaroscuro_v1_${keyTag}`;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uKeyLightDir = sharedUniforms.uKeyLightDir;
        shader.uniforms.uThemeDark = sharedUniforms.uThemeDark;
        shader.uniforms.uPlinthY = { value: basePlinthY };
        shader.uniforms.uDomeTopY = { value: rotundaDomeTopY };
        shader.uniforms.uFloorR = { value: rotundaFloorR };
        shader.uniforms.uOculusR = { value: rotundaOculusR };
        shader.uniforms.uGrazeStrength = { value: grazeStrength };
        shader.uniforms.uShadowFloor = { value: shadowFloor };
        shader.uniforms.uOculusWarmth = { value: oculusWarmth };
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", `#include <common>
varying vec3 vCatWPos;
varying vec3 vCatWNorm;`)
          .replace("#include <project_vertex>", `#include <project_vertex>
vCatWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vCatWNorm = normalize(mat3(modelMatrix) * objectNormal);`);
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", `#include <common>
uniform vec3 uKeyLightDir;
uniform float uThemeDark;
uniform float uPlinthY;
uniform float uDomeTopY;
uniform float uFloorR;
uniform float uOculusR;
uniform float uGrazeStrength;
uniform float uShadowFloor;
uniform float uOculusWarmth;
varying vec3 vCatWPos;
varying vec3 vCatWNorm;`)
          .replace("#include <color_fragment>", `#include <color_fragment>
{
  float h01 = clamp((vCatWPos.y - uPlinthY) / max(1.0, uDomeTopY - uPlinthY), 0.0, 1.0);
  float rHoriz = length(vCatWPos.xz);
  float oculusProx = exp(-pow(max(0.0, rHoriz - uOculusR * 0.85) / max(1.0, uFloorR * 0.42), 2.0)) * smoothstep(0.45, 0.96, h01);
  // Deepen lower perimeter walls & shadow bands while keeping sunlit upper vault luminous
  float chiaroscuro = mix(uShadowFloor, 1.06, smoothstep(0.04, 0.86, h01)) + oculusProx * 0.18;
  // Subtle directional architectural shadow across the rotunda azimuth
  vec3 radialDir = normalize(vec3(vCatWPos.x, 0.0, vCatWPos.z) + vec3(1e-4));
  float azShade = 0.84 + 0.24 * clamp(dot(-radialDir, normalize(vec3(uKeyLightDir.x, 0.0, uKeyLightDir.z) + vec3(1e-4))) * 0.5 + 0.5, 0.0, 1.0);
  vec3 coolRecessTint = mix(vec3(0.86, 0.90, 0.95), vec3(1.04, 0.98, 0.88), smoothstep(0.18, 0.80, h01));
  diffuseColor.rgb *= chiaroscuro * azShade * coolRecessTint;
}`)
          .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
{
  vec3 N = normalize(vCatWNorm) * ${isBackSide ? "-1.0" : "1.0"};
  vec3 V = normalize(cameraPosition - vCatWPos);
  vec3 L = normalize(uKeyLightDir);
  float h01 = clamp((vCatWPos.y - uPlinthY) / max(1.0, uDomeTopY - uPlinthY), 0.0, 1.0);
  float rHoriz = length(vCatWPos.xz);
  float oculusRimGlow = exp(-pow(max(0.0, rHoriz - uOculusR * 0.92) / max(1.0, uFloorR * 0.30), 2.0)) * smoothstep(0.62, 0.98, h01);
  // Warm golden grazing highlight on inner arch bevels, dome ribs, and sunlit oculus rim
  float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.5);
  float topSun = clamp(dot(N, normalize(vec3(L.x * 0.4, 0.92, L.z * 0.4))) * 0.5 + 0.5, 0.0, 1.0);
  vec3 goldGraze = mix(vec3(0.98, 0.82, 0.48), vec3(1.0, 0.86, 0.56), uThemeDark);
  totalEmissiveRadiance += goldGraze * (fresnel * topSun * uGrazeStrength * (0.35 + 0.65 * h01) + oculusRimGlow * uOculusWarmth);
}`);
      };
    }

    const rotundaWallMat = trackMat(new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: 0.88,
      metalness: 0.03,
      emissive: new THREE.Color("#241f19"),
      emissiveIntensity: 0.16,
      transparent: true,
      opacity: 1.0,
      side: THREE.BackSide,
    }));
    attachRotundaChiaroscuroShader(rotundaWallMat, "wall", { grazeStrength: 0.22, shadowFloor: 0.56, oculusWarmth: 0.12, isBackSide: true });

    const rotundaDomeMat = trackMat(new THREE.MeshStandardMaterial({
      map: domeTex,
      roughness: 0.84,
      metalness: 0.04,
      emissive: new THREE.Color("#33281b"),
      emissiveIntensity: 0.20,
      transparent: true,
      opacity: 1.0,
      side: THREE.BackSide,
    }));
    attachRotundaChiaroscuroShader(rotundaDomeMat, "dome", { grazeStrength: 0.30, shadowFloor: 0.62, oculusWarmth: 0.42, isBackSide: true });

    const rotundaStoneMat = trackMat(new THREE.MeshStandardMaterial({
      color: new THREE.Color("#988972"),
      roughness: 0.78,
      metalness: 0.07,
      emissive: new THREE.Color("#1f1911"),
      emissiveIntensity: 0.14,
      transparent: true,
      opacity: 1.0,
    }));
    attachRotundaChiaroscuroShader(rotundaStoneMat, "stone", { grazeStrength: 0.48, shadowFloor: 0.48, oculusWarmth: 0.54, isBackSide: false });

    const rotundaOculusSkyMat = trackMat(new THREE.MeshBasicMaterial({
      color: new THREE.Color("#d6ebf2"),
      transparent: true,
      opacity: 0.94,
      side: THREE.BackSide,
      depthWrite: false,
    }));
    rotundaMaterials.push(rotundaFloorMat, rotundaWallMat, rotundaDomeMat, rotundaStoneMat, rotundaOculusSkyMat);

    // Wide Polished Marble & Bluestone Circular Floor
    const rotundaFloor = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(rotundaFloorR, 96)),
      rotundaFloorMat
    );
    rotundaFloor.rotation.x = -Math.PI * 0.5;
    rotundaFloor.position.y = basePlinthY;
    rotundaFloor.receiveShadow = true;
    rotundaGroup.add(rotundaFloor);

    // Concentric Inlaid Gilded Brass Floor Rings
    for (const ringFrac of [0.56, 0.75, 0.92]) {
      const inlaidRing = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(rotundaFloorR * ringFrac, 0.085, 8, 128)),
        gildedBrassMat
      );
      inlaidRing.rotation.x = Math.PI * 0.5;
      inlaidRing.position.y = basePlinthY + 0.03;
      rotundaGroup.add(inlaidRing);
    }

    // BackSide Cylindrical Rotunda Wall (auto-culls near side when camera orbits outside)
    const rotundaWall = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(rotundaFloorR, rotundaFloorR, rotundaWallH, 72, 1, true)),
      rotundaWallMat
    );
    rotundaWall.position.y = basePlinthY + rotundaWallH * 0.5;
    rotundaGroup.add(rotundaWall);

    // BackSide Vaulted Cathedral Dome curving from cornice up to the open Oculus
    const domePts = [];
    const domeSteps = 20;
    for (let k = 0; k <= domeSteps; k++) {
      const t = k / domeSteps;
      const phi = t * Math.PI * 0.5;
      const rVal = rotundaOculusR + (rotundaFloorR - rotundaOculusR) * Math.cos(phi);
      const yVal = rotundaCorniceY + (rotundaDomeTopY - rotundaCorniceY) * Math.sin(phi);
      domePts.push(new THREE.Vector2(rVal, yVal));
    }
    const rotundaDome = new THREE.Mesh(
      trackGeo(new THREE.LatheGeometry(domePts, 72)),
      rotundaDomeMat
    );
    rotundaGroup.add(rotundaDome);

    // Luminous Sky-Blue / Ivory Skylight Cap above Oculus
    const oculusSkyCap = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(rotundaOculusR * 1.25, 36, 16, 0, Math.PI * 2, 0, Math.PI * 0.38)),
      rotundaOculusSkyMat
    );
    oculusSkyCap.position.y = rotundaDomeTopY - rotundaOculusR * 0.72;
    rotundaGroup.add(oculusSkyCap);

    // Molded Stone Oculus Rim Rings
    const oculusRim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(rotundaOculusR, 0.55, 12, 72)),
      rotundaStoneMat
    );
    oculusRim.rotation.x = Math.PI * 0.5;
    oculusRim.position.y = rotundaDomeTopY;
    rotundaGroup.add(oculusRim);

    const oculusInnerRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(rotundaOculusR * 0.66, 0.24, 10, 64)),
      rotundaStoneMat
    );
    oculusInnerRing.rotation.x = Math.PI * 0.5;
    oculusInnerRing.position.y = rotundaDomeTopY + 0.45;
    rotundaGroup.add(oculusInnerRing);

    // Gothic Tracery Mullions & Pointed Arches inside the Skylight Oculus
    const oculusSpokes = 16;
    for (let k = 0; k < oculusSpokes; k++) {
      const a0 = (k / oculusSpokes) * Math.PI * 2;
      const a1 = ((k + 1) / oculusSpokes) * Math.PI * 2;
      const aMid = (a0 + a1) * 0.5;
      const mullionCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(a0) * rotundaOculusR * 0.98, rotundaDomeTopY, Math.sin(a0) * rotundaOculusR * 0.98),
        new THREE.Vector3(Math.cos(a0) * rotundaOculusR * 0.80, rotundaDomeTopY + 0.30, Math.sin(a0) * rotundaOculusR * 0.80),
        new THREE.Vector3(Math.cos(aMid) * rotundaOculusR * 0.68, rotundaDomeTopY + 0.45, Math.sin(aMid) * rotundaOculusR * 0.68),
        new THREE.Vector3(Math.cos(a1) * rotundaOculusR * 0.80, rotundaDomeTopY + 0.30, Math.sin(a1) * rotundaOculusR * 0.80),
        new THREE.Vector3(Math.cos(a1) * rotundaOculusR * 0.98, rotundaDomeTopY, Math.sin(a1) * rotundaOculusR * 0.98),
      ]);
      const mullion = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(mullionCurve, 16, 0.16, 6, false)),
        rotundaStoneMat
      );
      rotundaGroup.add(mullion);
    }

    // 12 3D Engaged Gothic Pilaster & Pointed Lancet Arch Bays (camera-aware exterior cutaway!)
    const bayCount = 12;
    const pilasterGeo = trackGeo(new THREE.CylinderGeometry(0.62, 0.78, rotundaWallH, 10));
    const plinthGeo = trackGeo(new THREE.CylinderGeometry(1.05, 1.25, 2.2, 10));
    const capGeo = trackGeo(new THREE.CylinderGeometry(1.18, 0.74, 1.8, 10));
    const archRad = rotundaFloorR - 0.65;

    for (let k = 0; k < bayCount; k++) {
      const bayAng = (k / bayCount) * Math.PI * 2;
      const bayNext = ((k + 1) / bayCount) * Math.PI * 2;
      const bayMid = (bayAng + bayNext) * 0.5;
      const c = Math.cos(bayAng);
      const s = Math.sin(bayAng);

      const bayGrp = new THREE.Group();

      const col = new THREE.Mesh(pilasterGeo, rotundaStoneMat);
      col.position.set(c * archRad, basePlinthY + rotundaWallH * 0.5, s * archRad);
      bayGrp.add(col);

      const plinth = new THREE.Mesh(plinthGeo, rotundaStoneMat);
      plinth.position.set(c * archRad, basePlinthY + 1.1, s * archRad);
      bayGrp.add(plinth);

      const cap = new THREE.Mesh(capGeo, rotundaStoneMat);
      cap.position.set(c * archRad, rotundaCorniceY - 0.9, s * archRad);
      bayGrp.add(cap);

      const aL = bayAng + (bayNext - bayAng) * 0.16;
      const aR = bayNext - (bayNext - bayAng) * 0.16;
      const aL2 = bayAng + (bayNext - bayAng) * 0.28;
      const aR2 = bayNext - (bayNext - bayAng) * 0.28;
      const lancetSpringY = basePlinthY + rotundaWallH * 0.54;
      const lancetShoulderY = basePlinthY + rotundaWallH * 0.78;
      const lancetApexY = rotundaCorniceY - 2.2;

      const leftArcCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(aL) * archRad, basePlinthY + 0.1, Math.sin(aL) * archRad),
        new THREE.Vector3(Math.cos(aL) * archRad, lancetSpringY, Math.sin(aL) * archRad),
        new THREE.Vector3(Math.cos(aL2) * archRad, lancetShoulderY, Math.sin(aL2) * archRad),
        new THREE.Vector3(Math.cos(bayMid) * archRad, lancetApexY, Math.sin(bayMid) * archRad),
      ]);
      const rightArcCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(aR) * archRad, basePlinthY + 0.1, Math.sin(aR) * archRad),
        new THREE.Vector3(Math.cos(aR) * archRad, lancetSpringY, Math.sin(aR) * archRad),
        new THREE.Vector3(Math.cos(aR2) * archRad, lancetShoulderY, Math.sin(aR2) * archRad),
        new THREE.Vector3(Math.cos(bayMid) * archRad, lancetApexY, Math.sin(bayMid) * archRad),
      ]);
      bayGrp.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(leftArcCurve, 18, 0.30, 6, false)), rotundaStoneMat));
      bayGrp.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(rightArcCurve, 18, 0.30, 6, false)), rotundaStoneMat));

      const ribPts = [];
      for (let m = 0; m <= 12; m++) {
        const t = m / 12;
        const phi = t * Math.PI * 0.5;
        const rVal = (rotundaOculusR + (rotundaFloorR - rotundaOculusR) * Math.cos(phi)) - 0.45;
        const yVal = rotundaCorniceY + (rotundaDomeTopY - rotundaCorniceY) * Math.sin(phi);
        ribPts.push(new THREE.Vector3(c * rVal, yVal, s * rVal));
      }
      const domeRib = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPts), 16, 0.38, 6, false)),
        rotundaStoneMat
      );
      bayGrp.add(domeRib);

      const corniceArcPts = [];
      for (let m = 0; m <= 6; m++) {
        const a = bayAng + (bayNext - bayAng) * (m / 6);
        corniceArcPts.push(new THREE.Vector3(Math.cos(a) * archRad, rotundaCorniceY, Math.sin(a) * archRad));
      }
      const corniceArc = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(corniceArcPts), 10, 0.46, 6, false)),
        rotundaStoneMat
      );
      bayGrp.add(corniceArc);

      rotundaGroup.add(bayGrp);
      rotundaBays.push({ group: bayGrp, dirX: Math.cos(bayMid), dirZ: Math.sin(bayMid) });
    }

    // Restrained Volumetric Golden God-Ray Cones descending from the Oculus onto the Central Planet
    const godRayMat = trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uArmillary: sharedUniforms.uArmillary,
        uThemeDark: sharedUniforms.uThemeDark,
        uOceanTime: sharedUniforms.uOceanTime,
        uDescentFade: sharedUniforms.uDescentFade,
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 wPos = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * wPos;
        }
      `,
      fragmentShader: `
        uniform float uArmillary;
        uniform float uThemeDark;
        uniform float uOceanTime;
        uniform float uDescentFade;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          float vis = smoothstep(0.08, 0.90, uArmillary) * uDescentFade;
          if (vis < 0.005) discard;
          float edgeSoft = pow(clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0), 3.1);
          float vFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.56, vUv.y);
          float upperWarm = 0.68 + 0.62 * smoothstep(0.28, 0.90, vUv.y);
          // Multi-frequency silky sunbeam striations mimicking Gothic oculus tracery shafts
          float s1 = 0.5 + 0.5 * sin(vUv.x * 18.84955 + uOceanTime * 0.14);
          float s2 = 0.5 + 0.5 * sin(vUv.x * 43.98229 - uOceanTime * 0.09);
          float streak = 0.52 + 0.32 * pow(s1, 1.8) + 0.16 * pow(s2, 2.2);
          vec3 topIvory = mix(vec3(1.0, 0.96, 0.82), vec3(1.0, 0.88, 0.58), uThemeDark);
          vec3 botAmber = mix(vec3(0.96, 0.84, 0.56), vec3(0.92, 0.72, 0.38), uThemeDark);
          vec3 goldShaft = mix(botAmber, topIvory, smoothstep(0.15, 0.85, vUv.y));
          float alpha = vis * edgeSoft * vFade * upperWarm * streak * mix(0.18, 0.15, uThemeDark);
          gl_FragColor = vec4(goldShaft, clamp(alpha, 0.0, 0.21));
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    }));

    const godRaySpecs = [
      { topR: radius * 0.95, botR: radius * 2.55, h: radius * 8.6, pos: [radius * 0.15, radius * 1.15, -radius * 0.20], rot: [0.16, 0.0, 0.18] },
      { topR: radius * 0.65, botR: radius * 1.95, h: radius * 8.4, pos: [-radius * 1.05, radius * 1.25, -radius * 0.55], rot: [0.14, 0.2, 0.22] },
      { topR: radius * 0.72, botR: radius * 2.15, h: radius * 8.5, pos: [radius * 1.25, radius * 1.20, -radius * 0.35], rot: [0.18, -0.15, 0.14] },
      { topR: radius * 0.52, botR: radius * 1.72, h: radius * 8.3, pos: [-radius * 0.25, radius * 1.32, radius * 0.72], rot: [-0.14, 0.12, 0.19] },
    ];
    for (const gr of godRaySpecs) {
      const cone = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(gr.topR, gr.botR, gr.h, 32, 1, true)),
        godRayMat
      );
      cone.position.set(gr.pos[0], gr.pos[1], gr.pos[2]);
      cone.rotation.set(gr.rot[0], gr.rot[1], gr.rot[2]);
      cone.renderOrder = 3;
      rotundaGroup.add(cone);
    }

    // Subtle Floating Sunlit Dust Motes Drifting inside the Cathedral God-Rays
    const moteCount = 220;
    const motePos = new Float32Array(moteCount * 3);
    const moteSize = new Float32Array(moteCount);
    const motePhase = new Float32Array(moteCount);
    for (let i = 0; i < moteCount; i++) {
      const ang = hash2(i * 2.17, 5.41) * Math.PI * 2;
      const radialFrac = Math.pow(hash2(i * 4.31, 1.93), 0.65);
      const yFrac = hash2(i * 6.73, 3.19);
      const yM = basePlinthY + 1.5 + yFrac * (rotundaDomeTopY - basePlinthY - 2.5);
      const coneR = radius * (1.25 + (1.0 - yFrac) * 2.25) * radialFrac;
      let mx = Math.cos(ang) * coneR;
      let mz = Math.sin(ang) * coneR;
      // Keep central planet volume (r <= planetRadius * 1.20) clear of dust motes
      const distCenter = Math.hypot(mx, yM, mz);
      if (distCenter < radius * 1.25) {
        const push = (radius * 1.32) / Math.max(0.01, Math.hypot(mx, mz));
        mx *= push;
        mz *= push;
      }
      motePos[i * 3] = mx;
      motePos[i * 3 + 1] = yM;
      motePos[i * 3 + 2] = mz;
      moteSize[i] = 1.6 + hash2(i * 8.11, 2.53) * 2.6;
      motePhase[i] = hash2(i * 3.71, 9.13) * Math.PI * 2;
    }
    const moteGeo = trackGeo(new THREE.BufferGeometry());
    moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
    moteGeo.setAttribute("aSize", new THREE.BufferAttribute(moteSize, 1));
    moteGeo.setAttribute("aPhase", new THREE.BufferAttribute(motePhase, 1));

    const moteMat = trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uArmillary: sharedUniforms.uArmillary,
        uThemeDark: sharedUniforms.uThemeDark,
        uOceanTime: sharedUniforms.uOceanTime,
        uDescentFade: sharedUniforms.uDescentFade,
      },
      vertexShader: `
        uniform float uOceanTime;
        attribute float aSize;
        attribute float aPhase;
        varying float vPhase;
        void main() {
          vPhase = aPhase;
          vec3 p = position;
          p.x += sin(uOceanTime * 0.22 + aPhase) * 0.35;
          p.y += cos(uOceanTime * 0.16 + aPhase * 1.3) * 0.42;
          p.z += sin(uOceanTime * 0.19 + aPhase * 0.7) * 0.35;
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(aSize * (135.0 / max(10.0, -mvPos.z)), 1.4, 5.4);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uArmillary;
        uniform float uThemeDark;
        uniform float uOceanTime;
        uniform float uDescentFade;
        varying float vPhase;
        void main() {
          float vis = smoothstep(0.12, 0.90, uArmillary) * uDescentFade;
          if (vis < 0.005) discard;
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = length(p);
          if (d > 1.0) discard;
          float core = exp(-d * d * 3.8);
          float shimmer = 0.48 + 0.52 * sin(uOceanTime * 0.95 + vPhase * 2.1);
          vec3 col = mix(vec3(1.0, 0.95, 0.78), vec3(0.98, 0.86, 0.56), uThemeDark);
          gl_FragColor = vec4(col, vis * core * shimmer * mix(0.42, 0.36, uThemeDark));
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    dustMotesPoints = new THREE.Points(moteGeo, moteMat);
    dustMotesPoints.name = "cathedral_godray_dust_motes";
    dustMotesPoints.renderOrder = 4;
    rotundaGroup.add(dustMotesPoints);

    // Cinema Lighting Rig inside Rotunda (all dynamically scaled by wArm * descentFade):
    // 1. Warm Oculus Key Light illuminating central planet space, bronze arms & stone planets
    oculusKeyLight = new THREE.PointLight("#ffe4ad", 1.85, radius * 16.0, 1.2);
    oculusKeyLight.position.set(radius * 0.95, radius * 4.4, radius * 1.15);
    rotundaGroup.add(oculusKeyLight);

    // 2. Warm Floor Bounce Light reflecting golden oculus radiance up onto under-arches & gears
    warmFloorBounceLight = new THREE.PointLight("#f5cf8a", 0.78, radius * 12.0, 1.4);
    warmFloorBounceLight.position.set(-radius * 0.4, basePlinthY + radius * 0.8, radius * 0.6);
    rotundaGroup.add(warmFloorBounceLight);

    // 3. Cool Stone Perimeter Fill Light creating warm-gold vs. cool-bluestone depth contrast
    coolStoneFillLight = new THREE.PointLight("#9ab8cc", 0.72, radius * 16.0, 1.3);
    coolStoneFillLight.position.set(-radius * 3.2, radius * 0.6, -radius * 2.6);
    rotundaGroup.add(coolStoneFillLight);

    armillaryGroup.add(rotundaGroup);

    // 1a) Single Razor-Slender Golden Equatorial Ring around Central Planet (radius * 1.72 — fully clear of <= 1.12!)
    const centralEqRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(radius * 1.72, 0.055, 12, 144)),
      gildedBrassMat
    );
    centralEqRing.rotation.set(Math.PI / 2, 0, 0.05);
    armillaryGroup.add(centralEqRing);

    // Delicate turned-brass polar spire & 3 stacked graduated discs above north pole (base starts at y = 1.16 * R)
    const spireGroup = new THREE.Group();
    const spireShaft = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.035, 0.095, radius * 0.96, 12)),
      gildedBrassMat
    );
    spireShaft.position.y = radius * 1.64; // bottom at 1.64 - 0.48 = 1.16 * R
    spireGroup.add(spireShaft);

    const discSpecs = [
      { y: radius * 1.24, r: 0.54, h: 0.09 },
      { y: radius * 1.35, r: 0.40, h: 0.08 },
      { y: radius * 1.45, r: 0.28, h: 0.07 },
    ];
    for (const ds of discSpecs) {
      const disc = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(ds.r, ds.r * 1.08, ds.h, 24)), patinatedBronzeMat);
      disc.position.y = ds.y;
      spireGroup.add(disc);
    }
    const spireNeedle = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.11, radius * 0.56, 10)), gildedBrassMat);
    spireNeedle.position.y = radius * 2.34;
    spireGroup.add(spireNeedle);
    armillaryGroup.add(spireGroup);

    // 1b) Heavy Fluted Central Dark-Bronze Pedestal Column & Tiered Stone-Bronze Plinth
    // Top cleanly terminates at -radius * 1.15 so r <= 1.12 * R is 100% open for live CDLOD planet!
    const colProfile = [
      new THREE.Vector2(0.01, basePlinthY),
      new THREE.Vector2(radius * 1.25, basePlinthY),
      new THREE.Vector2(radius * 1.12, basePlinthY + radius * 0.22),
      new THREE.Vector2(radius * 0.88, basePlinthY + radius * 0.44),
      new THREE.Vector2(radius * 0.58, -radius * 2.52),
      new THREE.Vector2(radius * 0.44, -radius * 1.98),
      new THREE.Vector2(radius * 0.56, -radius * 1.56),
      new THREE.Vector2(radius * 0.42, -radius * 1.36),
      new THREE.Vector2(radius * 0.48, -radius * 1.22),
      new THREE.Vector2(radius * 0.26, -radius * 1.15),
    ];
    const mainColumn = new THREE.Mesh(
      trackGeo(new THREE.LatheGeometry(colProfile, 36)),
      darkOxidizedBronzeMat
    );
    mainColumn.castShadow = true;
    mainColumn.receiveShadow = true;
    armillaryGroup.add(mainColumn);

    for (let r = 0; r < 8; r++) {
      const a = (r / 8) * Math.PI * 2;
      const ribCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(a) * radius * 0.86, basePlinthY + radius * 0.24, Math.sin(a) * radius * 0.86),
        new THREE.Vector3(Math.cos(a) * radius * 0.54, -radius * 2.18, Math.sin(a) * radius * 0.54),
        new THREE.Vector3(Math.cos(a) * radius * 0.62, -radius * 1.50, Math.sin(a) * radius * 0.62),
        new THREE.Vector3(Math.cos(a) * radius * 0.36, -radius * 1.18, Math.sin(a) * radius * 0.36),
      ]);
      const ribMesh = new THREE.Mesh(
        buildTaperedGothicBeam(ribCurve, (u) => 0.16 * (1.20 - 0.55 * u), 24, 6),
        patinatedBronzeMat
      );
      armillaryGroup.add(ribMesh);
    }

    // 1c) Monumental Tiered Base Plinth + Giant Openwork Spoked Main Gears & Meshing Pinions
    const plinthTier1 = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(radius * 2.38, radius * 2.52, 0.46, 64)),
      galleryDeckMat
    );
    plinthTier1.position.y = basePlinthY + 0.23;
    plinthTier1.receiveShadow = true;
    armillaryGroup.add(plinthTier1);

    const plinthTier2 = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(radius * 1.92, radius * 2.04, 0.38, 64)),
      darkOxidizedBronzeMat
    );
    plinthTier2.position.y = basePlinthY + 0.62;
    plinthTier2.receiveShadow = true;
    armillaryGroup.add(plinthTier2);

    const floorBrassRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(radius * 2.42, 0.085, 10, 96)),
      gildedBrassMat
    );
    floorBrassRing.rotation.x = Math.PI / 2;
    floorBrassRing.position.y = basePlinthY + 0.48;
    armillaryGroup.add(floorBrassRing);

    const baseHorizGear = new THREE.Mesh(
      buildSpokedGearGeometry(radius * 1.88, radius * 1.38, 44, 0.30, 0.42, 8),
      patinatedBronzeMat
    );
    baseHorizGear.rotation.x = Math.PI / 2;
    baseHorizGear.position.y = basePlinthY + 1.05;
    armillaryGroup.add(baseHorizGear);
    animatedGears.push({ obj: baseHorizGear, axis: "z", speed: 0.036 });

    const vertGearConfigs = [
      { az: 0.34, r: radius * 1.18, dist: radius * 1.06, y: basePlinthY + radius * 0.92, teeth: 26, spokes: 8, speed: -0.048 },
      { az: 0.72, r: radius * 0.56, dist: radius * 1.62, y: basePlinthY + radius * 0.60, teeth: 16, spokes: 5, speed: 0.095 },
      { az: 2.66, r: radius * 1.02, dist: radius * 1.02, y: basePlinthY + radius * 0.84, teeth: 22, spokes: 7, speed: 0.056 },
      { az: 2.28, r: radius * 0.50, dist: radius * 1.54, y: basePlinthY + radius * 0.54, teeth: 14, spokes: 5, speed: -0.105 },
      { az: -1.52, r: radius * 1.08, dist: radius * 1.04, y: basePlinthY + radius * 0.86, teeth: 24, spokes: 7, speed: -0.050 },
    ];
    for (const vg of vertGearConfigs) {
      const gMesh = new THREE.Mesh(
        buildSpokedGearGeometry(vg.r, vg.r * 0.72, vg.teeth, 0.28, 0.38, vg.spokes),
        vg.r > radius * 0.8 ? patinatedBronzeMat : darkOxidizedBronzeMat
      );
      gMesh.position.set(Math.cos(vg.az) * vg.dist, vg.y, Math.sin(vg.az) * vg.dist);
      gMesh.rotation.y = -vg.az + Math.PI * 0.5;
      gMesh.castShadow = true;
      armillaryGroup.add(gMesh);
      animatedGears.push({ obj: gMesh, axis: "z", speed: vg.speed });
    }

    // 1d) Cantilevered Annular Observation Gallery Platform + Fine Balustrade + 96-Baluster Helical Ramp
    const galleryY = -radius * 1.48;
    const galInnerR = radius * 1.08;
    const galOuterR = radius * 2.18;
    const galShape = new THREE.Shape();
    galShape.absarc(0, 0, galOuterR, 0, Math.PI * 2, false);
    const galHole = new THREE.Path();
    galHole.absarc(0, 0, galInnerR, 0, Math.PI * 2, true);
    galShape.holes.push(galHole);

    const galleryDeck = new THREE.Mesh(
      trackGeo(new THREE.ExtrudeGeometry(galShape, {
        depth: 0.20,
        bevelEnabled: true,
        bevelThickness: 0.045,
        bevelSize: 0.045,
        bevelSegments: 2,
      })),
      galleryDeckMat
    );
    galleryDeck.rotation.x = Math.PI / 2;
    galleryDeck.position.y = galleryY;
    galleryDeck.castShadow = true;
    galleryDeck.receiveShadow = true;
    armillaryGroup.add(galleryDeck);

    const galOuterTrim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(galOuterR, 0.06, 10, 112)), gildedBrassMat);
    galOuterTrim.rotation.x = Math.PI / 2;
    galOuterTrim.position.y = galleryY - 0.06;
    armillaryGroup.add(galOuterTrim);

    const galInnerTrim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(galInnerR, 0.05, 10, 96)), gildedBrassMat);
    galInnerTrim.rotation.x = Math.PI / 2;
    galInnerTrim.position.y = galleryY - 0.06;
    armillaryGroup.add(galInnerTrim);

    const galRailTop = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(galOuterR - 0.08, 0.032, 8, 112)), gildedBrassMat);
    galRailTop.rotation.x = Math.PI / 2;
    galRailTop.position.y = galleryY + 0.56;
    armillaryGroup.add(galRailTop);

    const galRailMid = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(galOuterR - 0.08, 0.022, 6, 112)), patinatedBronzeMat);
    galRailMid.rotation.x = Math.PI / 2;
    galRailMid.position.y = galleryY + 0.28;
    armillaryGroup.add(galRailMid);

    const finePostGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.022, 0.56, 6));
    for (let k = 0; k < 48; k++) {
      const a = (k / 48) * Math.PI * 2;
      const gp = new THREE.Mesh(finePostGeo, patinatedBronzeMat);
      gp.position.set(Math.cos(a) * (galOuterR - 0.08), galleryY + 0.28, Math.sin(a) * (galOuterR - 0.08));
      armillaryGroup.add(gp);
    }

    const rampTurns = 1.16;
    const rampSegs = 96;
    const rampWidth = radius * 0.34;
    const rampStartAng = 0.62;
    const rampPos = [];
    const rampIdx = [];
    const railPtsOuterTop = [];
    const railPtsOuterMid = [];
    const railPtsInnerTop = [];

    for (let i = 0; i <= rampSegs; i++) {
      const t = i / rampSegs;
      const ang = rampStartAng + t * Math.PI * 2 * rampTurns;
      const rMid = radius * (1.88 + t * 0.88);
      const yVal = galleryY - 0.14 - t * (galleryY - basePlinthY - 0.30);
      const c = Math.cos(ang);
      const s = Math.sin(ang);

      const rIn = rMid - rampWidth * 0.5;
      const rOut = rMid + rampWidth * 0.5;
      rampPos.push(c * rIn, yVal, s * rIn);
      rampPos.push(c * rOut, yVal, s * rOut);

      railPtsOuterTop.push(new THREE.Vector3(c * rOut, yVal + 0.56, s * rOut));
      railPtsOuterMid.push(new THREE.Vector3(c * rOut, yVal + 0.28, s * rOut));
      railPtsInnerTop.push(new THREE.Vector3(c * rIn, yVal + 0.56, s * rIn));

      if (i > 0 && i % 8 === 0 && yVal > basePlinthY + 0.45) {
        const colH = yVal - basePlinthY;
        const pillar = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.055, 0.082, colH, 8)),
          darkOxidizedBronzeMat
        );
        pillar.position.set(c * rMid, basePlinthY + colH * 0.5, s * rMid);
        armillaryGroup.add(pillar);

        const capCollar = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.14, 0.06, 0.26, 8)),
          patinatedBronzeMat
        );
        capCollar.position.set(c * rMid, yVal - 0.14, s * rMid);
        armillaryGroup.add(capCollar);
      }

      const postO = new THREE.Mesh(finePostGeo, patinatedBronzeMat);
      postO.position.set(c * rOut, yVal + 0.28, s * rOut);
      armillaryGroup.add(postO);

      if (i % 2 === 0) {
        const postI = new THREE.Mesh(finePostGeo, patinatedBronzeMat);
        postI.position.set(c * rIn, yVal + 0.28, s * rIn);
        armillaryGroup.add(postI);
      }
    }
    for (let i = 0; i < rampSegs; i++) {
      const a = i * 2;
      rampIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const rampGeo = new THREE.BufferGeometry();
    rampGeo.setAttribute("position", new THREE.Float32BufferAttribute(rampPos, 3));
    rampGeo.setIndex(rampIdx);
    rampGeo.computeVertexNormals();
    const rampMesh = new THREE.Mesh(trackGeo(rampGeo), trackMat(new THREE.MeshStandardMaterial({
      color: new THREE.Color("#4e4030"),
      emissive: new THREE.Color("#16100a"),
      emissiveIntensity: 0.36,
      roughness: 0.56,
      metalness: 0.42,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1.0,
    })));
    armillaryGroup.add(rampMesh);
    armillaryPlanetHardware.push({ obj: rampMesh, mat: rampMesh.material });

    const outerRailTopMesh = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPtsOuterTop), 96, 0.032, 6, false)),
      gildedBrassMat
    );
    armillaryGroup.add(outerRailTopMesh);

    const outerRailMidMesh = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPtsOuterMid), 96, 0.020, 6, false)),
      patinatedBronzeMat
    );
    armillaryGroup.add(outerRailMidMesh);

    const innerRailMesh = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPtsInnerTop), 96, 0.026, 6, false)),
      patinatedBronzeMat
    );
    armillaryGroup.add(innerRailMesh);

    // Delicate Gothic Pointed Entrance Archway at the foot of the spiral ramp
    const footAng = rampStartAng + Math.PI * 2 * rampTurns;
    const footR = radius * (1.88 + 0.88);
    const footC = Math.cos(footAng);
    const footS = Math.sin(footAng);
    const archHalfW = rampWidth * 0.62;
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(footC * (footR - archHalfW), basePlinthY, footS * (footR - archHalfW)),
      new THREE.Vector3(footC * (footR - archHalfW), basePlinthY + radius * 0.44, footS * (footR - archHalfW)),
      new THREE.Vector3(footC * footR, basePlinthY + radius * 0.72, footS * footR),
      new THREE.Vector3(footC * (footR + archHalfW), basePlinthY + radius * 0.44, footS * (footR + archHalfW)),
      new THREE.Vector3(footC * (footR + archHalfW), basePlinthY, footS * (footR + archHalfW)),
    ]);
    const entranceArch = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(archCurve, 28, 0.075, 6, false)),
      gildedBrassMat
    );
    armillaryGroup.add(entranceArch);

    // 1e) MONUMENTAL 2x-Span Gothic Knife-Blade Cantilever Arms with Openwork Truss Webs & Giant Gear Elbows
    for (let i = 0; i < planetArchSpecs.length; i++) {
      const sp = planetArchSpecs[i];
      if (!sp.hasArm) continue;

      const c = Math.cos(sp.az);
      const s = Math.sin(sp.az);
      const tx = -s;
      const tz = c;
      const sideSign = (i % 2 === 0) ? 1.0 : -1.0;

      const pTarget = new THREE.Vector3(c * sp.dist, sp.y - sp.pRad * 1.04, s * sp.dist);
      const pRoot = new THREE.Vector3(c * radius * 0.48, sp.armRootY, s * radius * 0.48);

      const midDist = sp.dist * 0.64;
      const elbowY = sp.armRootY * 0.16 + sp.y * 0.78 + radius * sp.elbowLift * 0.42;
      const pShoulder = new THREE.Vector3(
        c * radius * 1.46 + tx * radius * 0.28 * sideSign,
        sp.armRootY + radius * 0.72,
        s * radius * 1.46 + tz * radius * 0.28 * sideSign
      );
      const pElbow = new THREE.Vector3(
        c * midDist + tx * radius * 0.34 * sideSign,
        elbowY,
        s * midDist + tz * radius * 0.34 * sideSign
      );
      const pWrist = new THREE.Vector3(
        c * (sp.dist * 0.88) + tx * radius * 0.08 * sideSign,
        sp.y - sp.pRad * 1.32,
        s * (sp.dist * 0.88) + tz * radius * 0.08 * sideSign
      );

      const armCurve = new THREE.CatmullRomCurve3([pRoot, pShoulder, pElbow, pWrist, pTarget]);
      const armScale = sp.pRad > radius * 0.85 ? 1.24 : (sp.pRad > radius * 0.55 ? 1.06 : 0.92);

      const armPlaneSide = new THREE.Vector3(tx, 0, tz).normalize();
      const armBeam = new THREE.Mesh(
        buildTaperedGothicBeam(
          armCurve,
          (u) => {
            const rootThick = 0.34 * (1.0 - u * 0.66);
            const elbowFlare = 0.28 * Math.exp(-Math.pow((u - 0.50) / 0.16, 2.0));
            return Math.max(0.12, (rootThick + elbowFlare + 0.07) * armScale);
          },
          64,
          8,
          armPlaneSide
        ),
        darkOxidizedBronzeMat
      );
      armBeam.castShadow = true;
      armillaryRotatingAssembly.add(armBeam);

      // Openwork Gothic Truss Lower Chord + Cross-Web Struts
      const pStrutMid = new THREE.Vector3(
        (pShoulder.x + pElbow.x) * 0.5,
        (pShoulder.y + pElbow.y) * 0.5 - radius * 0.42,
        (pShoulder.z + pElbow.z) * 0.5
      );
      const trussCurve = new THREE.CatmullRomCurve3([pRoot, pStrutMid, pElbow]);
      const trussMesh = new THREE.Mesh(
        buildTaperedGothicBeam(trussCurve, (u) => (0.16 + 0.09 * Math.sin(u * Math.PI)) * armScale, 32, 6, armPlaneSide),
        patinatedBronzeMat
      );
      armillaryRotatingAssembly.add(trussMesh);

      for (const frac of [0.28, 0.50, 0.74]) {
        const ptUpper = armCurve.getPointAt(frac * 0.52);
        const ptLower = trussCurve.getPointAt(frac);
        const webCurve = new THREE.LineCurve3(ptUpper, ptLower);
        const webRib = new THREE.Mesh(
          trackGeo(new THREE.TubeGeometry(webCurve, 4, 0.08 * armScale, 5, false)),
          patinatedBronzeMat
        );
        armillaryRotatingAssembly.add(webRib);
      }

      const brassCrest = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(armCurve, 52, 0.085 * armScale, 6, false)),
        gildedBrassMat
      );
      brassCrest.position.y += 0.22 * armScale;
      armillaryRotatingAssembly.add(brassCrest);

      const elbowGearR = (1.05 + sp.pRad * 0.14) * armScale;
      const elbowGear = new THREE.Mesh(
        buildSpokedGearGeometry(elbowGearR, elbowGearR * 0.64, 18, 0.16, 0.30, 6),
        patinatedBronzeMat
      );
      elbowGear.position.copy(pElbow);
      elbowGear.rotation.y = -sp.az + Math.PI * 0.5;
      armillaryRotatingAssembly.add(elbowGear);
      animatedGears.push({ obj: elbowGear, axis: "z", speed: (i % 2 === 0 ? 0.09 : -0.08) });

      const elbowBoss = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.32 * armScale, 14, 10)),
        gildedBrassMat
      );
      elbowBoss.position.copy(pElbow);
      armillaryRotatingAssembly.add(elbowBoss);

      const spurH = radius * 0.72 * armScale;
      const elbowSpur = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.34 * armScale, spurH, 4)),
        darkOxidizedBronzeMat
      );
      elbowSpur.position.set(pElbow.x, pElbow.y - spurH * 0.48, pElbow.z);
      elbowSpur.rotation.x = Math.PI;
      elbowSpur.rotation.y = sp.az;
      armillaryRotatingAssembly.add(elbowSpur);

      const cradleR = sp.pRad * 1.10;
      const cradleArc = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(cradleR, 0.15 * armScale, 10, 56, Math.PI * 1.12)),
        patinatedBronzeMat
      );
      cradleArc.position.set(c * sp.dist, sp.y, s * sp.dist);
      cradleArc.rotation.y = -sp.az + Math.PI * 0.5;
      cradleArc.rotation.z = Math.PI * 0.94;
      armillaryRotatingAssembly.add(cradleArc);

      const cradleSpireBot = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.20 * armScale, sp.pRad * 0.48, 4)),
        darkOxidizedBronzeMat
      );
      cradleSpireBot.position.set(pTarget.x, pTarget.y - sp.pRad * 0.22, pTarget.z);
      cradleSpireBot.rotation.x = Math.PI;
      armillaryRotatingAssembly.add(cradleSpireBot);

      if (sp.hasPointerFinial) {
        const pointer = new THREE.Mesh(
          trackGeo(new THREE.ConeGeometry(0.18, sp.pRad * 0.85, 5)),
          patinatedBronzeMat
        );
        pointer.position.set(c * sp.dist + tx * sp.pRad * 1.32, sp.y + sp.pRad * 0.12, s * sp.dist + tz * sp.pRad * 1.32);
        pointer.rotation.z = -Math.PI * 0.5;
        pointer.rotation.y = -sp.az;
        armillaryRotatingAssembly.add(pointer);
      }

      if (sp.hasWingSpurs) {
        for (const ws of [-1, 1]) {
          const wingSpur = new THREE.Mesh(
            trackGeo(new THREE.ConeGeometry(0.24, sp.pRad * 0.85, 4)),
            darkOxidizedBronzeMat
          );
          wingSpur.position.set(
            pTarget.x + tx * sp.pRad * 0.52 * ws,
            pTarget.y - sp.pRad * 0.28,
            pTarget.z + tz * sp.pRad * 0.52 * ws
          );
          wingSpur.rotation.x = Math.PI;
          wingSpur.rotation.z = ws * 0.36;
          armillaryRotatingAssembly.add(wingSpur);
        }
      }
    }

    armillaryGroup.add(armillaryRotatingAssembly);
    root.add(armillaryGroup);
  }

  // ---------------------------------------------------------------------------
  // MODEL 2: `"lunar_lattice"` — Refined Twin-Moon Spherical Geodesic Filigree Loom
  // ---------------------------------------------------------------------------
  const lunarGroup = new THREE.Group();
  lunarGroup.name = "cosmology_model_lunar_lattice";
  root.add(lunarGroup);

  const latticeLineMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uLunar: sharedUniforms.uLunar,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uLunar;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;
      void main() {
        float vis = uLunar * uDescentFade;
        if (vis < 0.005) discard;
        vec3 vDir = normalize(cameraPosition - vWorldPos);
        float limb = pow(1.0 - clamp(abs(dot(normalize(vLocalDir), vDir)), 0.0, 1.0), 1.65);
        float shimmer = 0.80 + 0.20 * sin(vLocalDir.y * 9.0 + vLocalDir.x * 7.0 + uOceanTime * 0.65);
        float harmonic = 0.72 + 0.28 * sin(vLocalDir.y * 16.0 - vLocalDir.z * 12.0 + uOceanTime * 0.8);
        vec3 silverGoldLight = mix(vec3(0.36, 0.32, 0.26), vec3(0.56, 0.46, 0.28), limb);
        vec3 silverGoldDark = mix(vec3(0.76, 0.78, 0.84), vec3(0.96, 0.90, 0.72), limb);
        vec3 col = mix(silverGoldLight, silverGoldDark, uThemeDark);
        float alpha = vis * (0.12 + 0.62 * limb) * shimmer * harmonic * mix(0.76, 0.90, uThemeDark);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.84));
      }
    `,
    transparent: true,
    depthWrite: false,
  }));

  const geoFineIco = trackGeo(new THREE.IcosahedronGeometry(radius * 1.46, 3));
  const innerLatticeMesh = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(geoFineIco)), latticeLineMat);
  innerLatticeMesh.renderOrder = 3;
  lunarGroup.add(innerLatticeMesh);

  const outerLatticeGroup = new THREE.Group();
  const greatCircleGeo = trackGeo(new THREE.TorusGeometry(radius * 2.16, 0.014, 6, 160));
  const lunarFiligreeRingMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uLunar: sharedUniforms.uLunar,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uLunar;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      varying vec2 vUv;
      void main() {
        float vis = uLunar * uDescentFade;
        if (vis < 0.005) discard;
        float pulse = 0.64 + 0.36 * sin(vUv.x * 50.265 - uOceanTime * 0.95);
        float ticks = 1.0 - smoothstep(0.0, 0.14, abs(fract(vUv.x * 36.0) - 0.5));
        vec3 baseCol = mix(vec3(0.42, 0.36, 0.26), vec3(0.88, 0.85, 0.76), uThemeDark);
        vec3 glintCol = mix(vec3(0.64, 0.50, 0.24), vec3(1.0, 0.94, 0.78), uThemeDark);
        vec3 col = mix(baseCol, glintCol, ticks * 0.65);
        gl_FragColor = vec4(col, vis * (pulse * 0.76 + ticks * 0.30) * mix(0.66, 0.86, uThemeDark));
      }
    `,
    transparent: true,
    depthWrite: false,
  }));

  for (let k = 0; k < 6; k++) {
    const gc = new THREE.Mesh(greatCircleGeo, lunarFiligreeRingMat);
    gc.rotation.set(0.35 + k * 0.42, k * (Math.PI / 6), (k % 2 === 0 ? 1 : -1) * 0.28);
    outerLatticeGroup.add(gc);
  }
  lunarGroup.add(outerLatticeGroup);

  const nodePositions = [];
  for (let i = 0; i < 36; i++) {
    const yN = 1.0 - ((i + 0.5) / 36) * 2.0;
    const rH = Math.sqrt(Math.max(0, 1 - yN * yN));
    const th = i * Math.PI * (3 - Math.sqrt(5));
    const rN = radius * 2.16;
    nodePositions.push(Math.cos(th) * rH * rN, yN * rN, Math.sin(th) * rH * rN);
  }
  const latticeNodesGeo = trackGeo(new THREE.BufferGeometry());
  latticeNodesGeo.setAttribute("position", new THREE.Float32BufferAttribute(nodePositions, 3));
  const latticeNodesMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uLunar: sharedUniforms.uLunar,
      uThemeDark: sharedUniforms.uThemeDark,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(150.0 / max(10.0, -mvPos.z), 2.4, 6.5);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uLunar;
      uniform float uThemeDark;
      uniform float uDescentFade;
      void main() {
        float vis = uLunar * uDescentFade;
        if (vis < 0.005) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float d = length(p);
        if (d > 1.0) discard;
        float core = exp(-d * d * 9.5);
        float glyphRing = exp(-pow((d - 0.68) / 0.11, 2.0)) * 0.72;
        vec3 col = mix(vec3(0.48, 0.39, 0.22), vec3(0.98, 0.93, 0.76), uThemeDark);
        gl_FragColor = vec4(col, vis * clamp(core + glyphRing, 0.0, 1.0) * mix(0.84, 0.96, uThemeDark));
      }
    `,
    transparent: true,
    depthWrite: false,
  }));
  const latticeNodesPoints = new THREE.Points(latticeNodesGeo, latticeNodesMat);
  latticeNodesPoints.renderOrder = 4;
  lunarGroup.add(latticeNodesPoints);

  for (let idx = 0; idx < satelliteEntries.length; idx++) {
    const sat = satelliteEntries[idx];
    const orbGroup = new THREE.Group();
    orbGroup.rotation.copy(sat.pivot.rotation);

    const filMain = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(sat.orbitRadius, 0.022, 8, 160)),
      lunarFiligreeRingMat
    );
    filMain.rotation.x = Math.PI / 2;
    orbGroup.add(filMain);

    const filHarmonic = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(sat.orbitRadius * 1.04, 0.011, 6, 160)),
      lunarFiligreeRingMat
    );
    filHarmonic.rotation.x = Math.PI / 2 + 0.05;
    orbGroup.add(filHarmonic);

    for (let k = 0; k < 10; k++) {
      const a0 = (k / 10) * Math.PI * 2;
      const a1 = a0 + 0.36;
      const pOut = new THREE.Vector3(Math.cos(a0) * sat.orbitRadius, 0, Math.sin(a0) * sat.orbitRadius);
      const pMid = new THREE.Vector3(
        Math.cos(a0 + 0.18) * (sat.orbitRadius * 0.78),
        radius * 0.32 * (k % 2 === 0 ? 1 : -1),
        Math.sin(a0 + 0.18) * (sat.orbitRadius * 0.78)
      );
      const pIn = new THREE.Vector3(Math.cos(a1) * radius * 1.18, 0, Math.sin(a1) * radius * 1.18);
      const cCurve = new THREE.QuadraticBezierCurve3(pOut, pMid, pIn);
      const cPts = cCurve.getPoints(18);
      const cLine = new THREE.Line(trackGeo(new THREE.BufferGeometry().setFromPoints(cPts)), latticeLineMat);
      orbGroup.add(cLine);
    }
    lunarGroup.add(orbGroup);
  }

  const eclipseRingMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uLunar: sharedUniforms.uLunar,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uLunar;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      varying vec2 vUv;
      void main() {
        float vis = uLunar * uDescentFade;
        if (vis < 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float ang = atan(p.y, p.x);

        float ringDist = abs(r - 0.84);
        float umbraBand = exp(-pow(ringDist / 0.042, 2.0));
        float innerCorona = exp(-pow((r - 0.795) / 0.006, 2.0));
        float outerCorona = exp(-pow((r - 0.885) / 0.007, 2.0));
        float glintAng = cos(ang - uOceanTime * 0.14 - 0.75);
        float diamondGlint = pow(clamp(glintAng, 0.0, 1.0), 22.0) * exp(-pow((r - 0.885) / 0.018, 2.0));

        float fineTick = (1.0 - smoothstep(0.0, 0.10, abs(fract(ang * 5.729578) - 0.5))) * exp(-pow((r - 0.84) / 0.022, 2.0)) * 0.32;
        vec3 umbraCol = mix(vec3(0.12, 0.11, 0.15), vec3(0.015, 0.018, 0.030), uThemeDark);
        vec3 silverRim = mix(vec3(0.56, 0.48, 0.32), vec3(0.96, 0.93, 0.82), uThemeDark);
        vec3 glintCol = mix(vec3(0.95, 0.84, 0.54), vec3(1.0, 0.97, 0.88), uThemeDark);
        vec3 col = mix(umbraCol, silverRim, clamp((innerCorona + outerCorona) * 0.90 + fineTick, 0.0, 1.0));
        col = mix(col, glintCol, clamp(diamondGlint * 1.35, 0.0, 1.0));
        float alpha = vis * clamp(umbraBand * 0.38 + (innerCorona + outerCorona) * 0.56 + fineTick * 0.5 + diamondGlint * 0.90, 0.0, 0.86);
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  const eclipseRingMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(radius * 4.55, radius * 4.55)),
    eclipseRingMat
  );
  eclipseRingMesh.rotation.set(Math.PI * 0.5 - 0.48, 0.32, 0.16);
  eclipseRingMesh.renderOrder = 2;
  lunarGroup.add(eclipseRingMesh);

  const lunarStarCount = 135;
  const lunarStarPos = new Float32Array(lunarStarCount * 3);
  const lunarStarSize = new Float32Array(lunarStarCount);
  const lunarStarPhase = new Float32Array(lunarStarCount);
  for (let i = 0; i < lunarStarCount; i++) {
    const u = hash2(i * 4.13, 2.71);
    const v = hash2(i * 6.29, 8.17);
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const rS = radius * (2.75 + hash2(i * 1.9, 5.3) * 1.35);
    lunarStarPos[i * 3] = Math.sin(phi) * Math.cos(theta) * rS;
    lunarStarPos[i * 3 + 1] = Math.cos(phi) * rS;
    lunarStarPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * rS;
    lunarStarSize[i] = 2.0 + hash2(i * 7.1, 3.3) * 3.0;
    lunarStarPhase[i] = hash2(i * 9.3, 1.7) * Math.PI * 2;
  }
  const lunarStarGeo = trackGeo(new THREE.BufferGeometry());
  lunarStarGeo.setAttribute("position", new THREE.BufferAttribute(lunarStarPos, 3));
  lunarStarGeo.setAttribute("aSize", new THREE.BufferAttribute(lunarStarSize, 1));
  lunarStarGeo.setAttribute("aPhase", new THREE.BufferAttribute(lunarStarPhase, 1));
  const lunarStarMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uLunar: sharedUniforms.uLunar,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      attribute float aSize;
      attribute float aPhase;
      varying float vPhase;
      void main() {
        vPhase = aPhase;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * (150.0 / max(10.0, -mvPos.z)), 1.5, 7.2);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uLunar;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      varying float vPhase;
      void main() {
        float vis = uLunar * uDescentFade;
        if (vis < 0.005) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float d = length(p);
        if (d > 1.0) discard;
        float core = exp(-d * d * 7.0);
        float twinkle = 0.78 + 0.22 * sin(uOceanTime * 0.8 + vPhase);
        vec3 col = mix(vec3(0.45, 0.42, 0.36), vec3(0.92, 0.90, 0.84), uThemeDark);
        gl_FragColor = vec4(col, vis * twinkle * core * mix(0.62, 0.88, uThemeDark));
      }
    `,
    transparent: true,
    depthWrite: false,
  }));
  const lunarStars = new THREE.Points(lunarStarGeo, lunarStarMat);
  lunarStars.renderOrder = 2;
  lunarGroup.add(lunarStars);

  // ---------------------------------------------------------------------------
  // MODEL 3: `"cyclic_horizon"` — Undulating 3D Double-Helix Obsidian/Bronze
  //          Endless Loop Ribbon + Majestic High-Latitude Star-Bridge Arch
  // ---------------------------------------------------------------------------
  const cyclicGroup = new THREE.Group();
  cyclicGroup.name = "cosmology_model_cyclic_horizon";
  root.add(cyclicGroup);

  function buildUndulatingRibbonGeometry(baseR, ribbonWidth, waveAmpY, waveAmpR, waveFreq, phaseOffset, twistTurns, segU = 240, segV = 8) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const pCenter = new THREE.Vector3();
    const pNext = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const radial = new THREE.Vector3();
    const binormal = new THREE.Vector3();

    const evalCurve = (theta, target) => {
      const r = baseR + waveAmpR * Math.cos(waveFreq * theta + phaseOffset);
      const y = waveAmpY * Math.sin(waveFreq * theta + phaseOffset);
      target.set(Math.cos(theta) * r, y, Math.sin(theta) * r);
    };

    for (let i = 0; i <= segU; i++) {
      const u = i / segU;
      const theta = u * Math.PI * 2;
      evalCurve(theta, pCenter);
      evalCurve(theta + 0.005, pNext);
      tangent.subVectors(pNext, pCenter).normalize();
      radial.set(Math.cos(theta), 0, Math.sin(theta)).normalize();
      binormal.crossVectors(tangent, radial).normalize();
      radial.crossVectors(binormal, tangent).normalize();

      const twist = theta * twistTurns + phaseOffset * 0.5;
      const cosT = Math.cos(twist);
      const sinT = Math.sin(twist);

      const wDirX = radial.x * cosT + binormal.x * sinT;
      const wDirY = radial.y * cosT + binormal.y * sinT;
      const wDirZ = radial.z * cosT + binormal.z * sinT;

      const nDirX = -radial.x * sinT + binormal.x * cosT;
      const nDirY = -radial.y * sinT + binormal.y * cosT;
      const nDirZ = -radial.z * sinT + binormal.z * cosT;

      for (let j = 0; j <= segV; j++) {
        const v = j / segV;
        const offset = (v - 0.5) * ribbonWidth;
        const camber = (1.0 - Math.pow((v - 0.5) * 2.0, 2.0)) * ribbonWidth * 0.16;
        positions.push(
          pCenter.x + wDirX * offset + nDirX * camber,
          pCenter.y + wDirY * offset + nDirY * camber,
          pCenter.z + wDirZ * offset + nDirZ * camber
        );
        normals.push(nDirX, nDirY, nDirZ);
        uvs.push(u, v);
      }
    }

    const row = segV + 1;
    for (let i = 0; i < segU; i++) {
      for (let j = 0; j < segV; j++) {
        const a = i * row + j;
        const b = (i + 1) * row + j;
        const c = (i + 1) * row + (j + 1);
        const d = i * row + (j + 1);
        indices.push(a, b, d, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return trackGeo(geo);
  }

  const obsidianRibbonMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uCyclic: sharedUniforms.uCyclic,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
      uKeyLightDir: sharedUniforms.uKeyLightDir,
    },
    vertexShader: `
      uniform float uOceanTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        float wave = sin(uv.x * 18.84955 - uOceanTime * 0.55) * 0.34;
        vec3 pos = position + vec3(0.0, wave, 0.0);
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uCyclic;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      uniform vec3 uKeyLightDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = uCyclic * uDescentFade;
        if (vis < 0.005) discard;
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        if (dot(N, V) < 0.0) N = -N;
        vec3 L = normalize(uKeyLightDir);
        vec3 H = normalize(L + V);

        float ndotl = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
        float spec = pow(clamp(dot(N, H), 0.0, 1.0), 26.0);
        float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.2);

        float across = abs(vUv.y - 0.5) * 2.0;
        float border = smoothstep(0.76, 0.90, across);
        float scaleCoord = vUv.x * 64.0 + across * 0.85;
        float chevron = 1.0 - smoothstep(0.0, 0.16, abs(fract(scaleCoord) - 0.5));
        float scaleMask = chevron * (1.0 - border) * smoothstep(0.15, 0.72, across) * 0.48;

        vec3 obsidianBase = mix(vec3(0.11, 0.115, 0.135), vec3(0.075, 0.082, 0.105), uThemeDark);
        vec3 obsidianLit = obsidianBase * (0.72 + 0.88 * ndotl) + vec3(0.24, 0.25, 0.30) * spec * 0.65;
        vec3 bronzeFoil = mix(vec3(0.64, 0.48, 0.24), vec3(0.88, 0.70, 0.38), uThemeDark) * (0.70 + 0.65 * ndotl + spec * 0.7);

        vec3 col = mix(obsidianLit, bronzeFoil, clamp(border * 0.92 + scaleMask, 0.0, 1.0));
        col += vec3(0.58, 0.46, 0.26) * rim * 0.34;
        gl_FragColor = vec4(col, vis * 0.96);
      }
    `,
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
  }));

  const bronzeRibbonMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uCyclic: sharedUniforms.uCyclic,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
      uKeyLightDir: sharedUniforms.uKeyLightDir,
    },
    vertexShader: `
      uniform float uOceanTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        float wave = sin(uv.x * 18.84955 - uOceanTime * 0.55 + 3.14159) * 0.34;
        vec3 pos = position + vec3(0.0, wave, 0.0);
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uCyclic;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      uniform vec3 uKeyLightDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = uCyclic * uDescentFade;
        if (vis < 0.005) discard;
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        if (dot(N, V) < 0.0) N = -N;
        vec3 L = normalize(uKeyLightDir);
        vec3 H = normalize(L + V);

        float ndotl = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
        float spec = pow(clamp(dot(N, H), 0.0, 1.0), 36.0);
        float across = abs(vUv.y - 0.5) * 2.0;
        float spine = 1.0 - smoothstep(0.0, 0.24, across);
        float brush = 0.90 + 0.10 * sin(vUv.y * 50.0 + vUv.x * 120.0);

        vec3 bronzeBase = mix(vec3(0.58, 0.43, 0.21), vec3(0.78, 0.60, 0.32), uThemeDark);
        vec3 goldHigh = mix(vec3(0.86, 0.70, 0.40), vec3(0.96, 0.84, 0.54), uThemeDark);
        vec3 col = mix(bronzeBase, goldHigh, spine * 0.55) * brush * (0.60 + 0.72 * ndotl) + goldHigh * spec * 0.65;
        gl_FragColor = vec4(col, vis * 0.92);
      }
    `,
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
  }));

  const cyclicHelixGroup = new THREE.Group();
  const obsidianRibbonMesh = new THREE.Mesh(
    buildUndulatingRibbonGeometry(radius * 2.28, radius * 0.19, radius * 0.46, radius * 0.16, 3, 0.0, 1.0, 240, 8),
    obsidianRibbonMat
  );
  cyclicHelixGroup.add(obsidianRibbonMesh);

  const bronzeRibbonMesh = new THREE.Mesh(
    buildUndulatingRibbonGeometry(radius * 2.28, radius * 0.095, radius * 0.46, radius * 0.16, 3, Math.PI, 1.0, 240, 6),
    bronzeRibbonMat
  );
  cyclicHelixGroup.add(bronzeRibbonMesh);
  cyclicGroup.add(cyclicHelixGroup);

  // Unobstructed High-Latitude Etched Gold-Leaf & Translucent Ivory Star-Bridge Arch (starts outside r > 1.16 * R)
  const bridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(radius * 0.56, radius * 0.96, radius * 0.34),
    new THREE.Vector3(radius * 1.02, radius * 1.60, radius * 0.56),
    new THREE.Vector3(radius * 1.74, radius * 1.96, radius * 0.88),
    new THREE.Vector3(radius * 2.46, radius * 1.74, radius * 1.18),
    new THREE.Vector3(radius * 3.04, radius * 1.24, radius * 1.36),
  ]);

  function buildBridgeArchGeometry(curve, segU = 96, segV = 8) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const p = new THREE.Vector3();
    const pN = new THREE.Vector3();
    const tan = new THREE.Vector3();
    const side = new THREE.Vector3();
    const norm = new THREE.Vector3();
    const worldUp = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i <= segU; i++) {
      const u = i / segU;
      curve.getPointAt(u, p);
      curve.getPointAt(Math.min(1, u + 0.005), pN);
      tan.subVectors(pN, p).normalize();
      side.crossVectors(tan, worldUp).normalize();
      norm.crossVectors(side, tan).normalize();

      const halfW = radius * (0.062 + 0.092 * Math.sin(u * Math.PI) + 0.028 * u);
      for (let j = 0; j <= segV; j++) {
        const v = j / segV;
        const off = (v - 0.5) * 2.0 * halfW;
        const camber = (1.0 - Math.pow((v - 0.5) * 2.0, 2.0)) * halfW * 0.26;
        positions.push(
          p.x + side.x * off + norm.x * camber,
          p.y + side.y * off + norm.y * camber,
          p.z + side.z * off + norm.z * camber
        );
        normals.push(norm.x, norm.y, norm.z);
        uvs.push(u, v);
      }
    }
    const row = segV + 1;
    for (let i = 0; i < segU; i++) {
      for (let j = 0; j < segV; j++) {
        const a = i * row + j;
        const b = (i + 1) * row + j;
        const c = (i + 1) * row + (j + 1);
        const d = i * row + (j + 1);
        indices.push(a, b, d, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return trackGeo(geo);
  }

  const starBridgeMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uCyclic: sharedUniforms.uCyclic,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uCyclic;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      varying vec2 vUv;
      void main() {
        float vis = uCyclic * uDescentFade;
        if (vis < 0.005) discard;
        float across = abs(vUv.y - 0.5) * 2.0;
        float edgeGold = smoothstep(0.76, 0.92, across);
        float innerRail = exp(-pow((across - 0.56) / 0.045, 2.0)) * 0.65;
        float spine = 1.0 - smoothstep(0.0, 0.11, across);
        float stepCoord = vUv.x * 56.0 - uOceanTime * 0.32;
        float steps = (1.0 - smoothstep(0.0, 0.14, abs(fract(stepCoord) - 0.5))) * (1.0 - edgeGold) * 0.62;
        float endFade = smoothstep(0.0, 0.045, vUv.x) * (1.0 - smoothstep(0.94, 1.0, vUv.x));

        vec3 ivory = mix(vec3(0.90, 0.86, 0.76), vec3(0.98, 0.95, 0.88), uThemeDark);
        vec3 goldLeaf = mix(vec3(0.62, 0.45, 0.18), vec3(0.97, 0.82, 0.46), uThemeDark);
        vec3 col = mix(ivory, goldLeaf, clamp(edgeGold * 0.96 + innerRail * 0.72 + steps * 0.80 + spine * 0.55, 0.0, 1.0));
        float alpha = vis * endFade * (0.52 + 0.46 * max(max(edgeGold, innerRail), steps * 0.86 + spine * 0.58)) * mix(0.92, 0.96, uThemeDark);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));

  const starBridgeMesh = new THREE.Mesh(buildBridgeArchGeometry(bridgeCurve, 96, 8), starBridgeMat);
  starBridgeMesh.renderOrder = 4;
  cyclicGroup.add(starBridgeMesh);

  const bridgeEndPos = bridgeCurve.getPointAt(1.0);
  const bridgePortalMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uCyclic: sharedUniforms.uCyclic,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uCyclic;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      varying vec2 vUv;
      void main() {
        float vis = uCyclic * uDescentFade;
        if (vis < 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);
        float core = exp(-r * r * 8.2);
        float ring1 = exp(-pow((r - 0.42) / 0.015, 2.0)) * 0.92;
        float ring2 = exp(-pow((r - 0.70) / 0.012, 2.0)) * 0.66;
        float ring3 = exp(-pow((r - 0.90) / 0.009, 2.0)) * 0.40;
        float spokes = pow(abs(cos(ang * 6.0 + uOceanTime * 0.08)), 36.0) * smoothstep(0.18, 0.42, r) * (1.0 - smoothstep(0.72, 0.92, r)) * 0.42;
        vec3 ivory = mix(vec3(0.92, 0.84, 0.66), vec3(1.0, 0.97, 0.88), uThemeDark);
        vec3 gold = mix(vec3(0.56, 0.40, 0.16), vec3(0.94, 0.78, 0.44), uThemeDark);
        vec3 col = mix(gold, ivory, clamp(core + spokes * 0.5, 0.0, 1.0));
        float alpha = vis * clamp(core * 0.76 + ring1 + ring2 + ring3 + spokes, 0.0, 0.92) * mix(0.82, 0.95, uThemeDark);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  const bridgePortalMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(radius * 0.96, radius * 0.96)),
    bridgePortalMat
  );
  bridgePortalMesh.position.copy(bridgeEndPos);
  bridgePortalMesh.renderOrder = 5;
  cyclicGroup.add(bridgePortalMesh);

  // ---------------------------------------------------------------------------
  // MODEL 4: `"unfiltered_planes"` — Pure Deep Space, 16 True 3D Volumetric
  //          Obsidian Gravitational-Lensing Apertures (Asymmetric Einstein Caustics),
  //          Fine Copperplate Radiant Aperture, & Ultra-Fine Vertical Axial Filament
  // ---------------------------------------------------------------------------
  const unfilteredGroup = new THREE.Group();
  unfilteredGroup.name = "cosmology_model_unfiltered_planes";
  root.add(unfilteredGroup);

  const lensingGroup = new THREE.Group();
  lensingGroup.name = "spherical_gravitational_lensing_apertures";
  unfilteredGroup.add(lensingGroup);

  const lensingCoreMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uUnfiltered: sharedUniforms.uUnfiltered,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
      uKeyLightDir: sharedUniforms.uKeyLightDir,
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uUnfiltered;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      uniform vec3 uKeyLightDir;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        float vis = smoothstep(0.08, 0.88, uUnfiltered) * uDescentFade;
        if (vis < 0.005) discard;

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(vViewDir);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float horizonCore = smoothstep(0.22, 0.50, ndotv);
        float asym = 0.34 + 0.66 * clamp(dot(N, normalize(uKeyLightDir)) * 0.5 + 0.5, 0.0, 1.0);
        // Razor-crisp relativistic Doppler-beamed Einstein photon ring + subtle gravitational indigo shear
        float photonRing = exp(-pow((ndotv - 0.25) / 0.034, 2.0)) * (0.45 + 0.75 * asym);
        float innerHair = exp(-pow((ndotv - 0.33) / 0.018, 2.0)) * 0.55;
        float outerShear = pow(1.0 - ndotv, 3.4) * smoothstep(0.0, 0.14, ndotv) * (0.58 + 0.42 * asym);

        vec3 voidBlack = mix(vec3(0.020, 0.022, 0.034), vec3(0.004, 0.005, 0.010), uThemeDark);
        vec3 lensGold = mix(vec3(0.76, 0.56, 0.24), vec3(0.98, 0.84, 0.50), uThemeDark);
        vec3 lensIndigo = mix(vec3(0.24, 0.30, 0.46), vec3(0.38, 0.48, 0.72), uThemeDark);

        vec3 rimCol = mix(lensIndigo, lensGold, clamp(0.45 + 0.62 * asym, 0.0, 1.0));
        vec3 col = mix(voidBlack, rimCol, clamp(photonRing * 0.98 + innerHair * 0.65 + outerShear * 0.60, 0.0, 1.0));
        float alpha = vis * clamp(horizonCore * 0.98 + photonRing * 0.94 + innerHair * 0.60 + outerShear * 0.52, 0.0, 0.99);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  }));

  const lensingHaloMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uUnfiltered: sharedUniforms.uUnfiltered,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uUnfiltered;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      varying vec2 vUv;
      void main() {
        float vis = smoothstep(0.10, 0.90, uUnfiltered) * uDescentFade;
        if (vis < 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || r < 0.40) discard;
        float ang = atan(p.y, p.x);
        float causticA = exp(-pow((r - 0.56) / 0.016, 2.0));
        float causticB = exp(-pow((r - 0.76) / 0.011, 2.0)) * 0.55;
        float doppler = pow(0.5 + 0.5 * cos(ang - 0.85 - uOceanTime * 0.16), 2.0);
        float arcMod = 0.32 + 0.68 * doppler;
        vec3 warmCaustic = mix(vec3(0.64, 0.46, 0.18), vec3(0.96, 0.80, 0.46), uThemeDark);
        vec3 coolCaustic = mix(vec3(0.32, 0.38, 0.52), vec3(0.48, 0.58, 0.80), uThemeDark);
        vec3 col = mix(coolCaustic, warmCaustic, 0.35 + 0.65 * doppler);
        float alpha = vis * (causticA + causticB) * arcMod * mix(0.62, 0.78, uThemeDark);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.80));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));

  const lensingEntries = [];
  if (voidApertureCount > 0) {
    const goldenAngle = Math.PI * (3.0 - Math.sqrt(5.0));
    const lensOrbGeo = trackGeo(new THREE.SphereGeometry(1.0, 32, 24));
    const lensHaloGeo = trackGeo(new THREE.PlaneGeometry(3.3, 3.3));

    for (let i = 0; i < voidApertureCount; i++) {
      const yNorm = 1.0 - ((i + 0.5) / voidApertureCount) * 2.0;
      const rHoriz = Math.sqrt(Math.max(0.0, 1.0 - yNorm * yNorm));
      const theta = goldenAngle * i + 0.68;
      const shellR = radius * (2.56 + (i % 3) * 0.28);
      const apertureR = radius * (0.125 + (i % 4) * 0.024);

      const holder = new THREE.Group();
      holder.position.set(
        Math.cos(theta) * rHoriz * shellR,
        yNorm * shellR * 0.90,
        Math.sin(theta) * rHoriz * shellR
      );

      const orb = new THREE.Mesh(lensOrbGeo, lensingCoreMat);
      orb.scale.setScalar(apertureR);
      orb.renderOrder = 3;
      holder.add(orb);

      const halo = new THREE.Mesh(lensHaloGeo, lensingHaloMat);
      halo.scale.setScalar(apertureR);
      halo.renderOrder = 4;
      holder.add(halo);

      lensingGroup.add(holder);
      lensingEntries.push({ holder, halo });
    }
  }

  const firmamentGroup = new THREE.Group();
  firmamentGroup.name = "unfiltered_firmament_pinholes";
  unfilteredGroup.add(firmamentGroup);

  const starCount = 240;
  const starPositions = new Float32Array(starCount * 3);
  const starSizes = new Float32Array(starCount);
  const starPhases = new Float32Array(starCount);
  for (let i = 0; i < starCount; i++) {
    const u = hash2(i * 1.37, 4.19);
    const v = hash2(i * 2.91, 9.73);
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const rShell = outerRingRadius * (1.12 + hash2(i * 3.1, 1.7) * 0.34);
    starPositions[i * 3] = Math.sin(phi) * Math.cos(theta) * rShell;
    starPositions[i * 3 + 1] = Math.cos(phi) * rShell;
    starPositions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * rShell;
    starSizes[i] = 2.0 + hash2(i * 5.7, 2.3) * 3.4;
    starPhases[i] = hash2(i * 7.3, 8.1) * Math.PI * 2;
  }
  const starGeo = trackGeo(new THREE.BufferGeometry());
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
  starGeo.setAttribute("aSize", new THREE.BufferAttribute(starSizes, 1));
  starGeo.setAttribute("aPhase", new THREE.BufferAttribute(starPhases, 1));

  const starMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uUnfiltered: sharedUniforms.uUnfiltered,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      attribute float aSize;
      attribute float aPhase;
      varying float vPhase;
      void main() {
        vPhase = aPhase;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * (155.0 / max(10.0, -mvPos.z)), 1.5, 8.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uUnfiltered;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      varying float vPhase;
      void main() {
        float vis = smoothstep(0.12, 0.88, uUnfiltered) * uDescentFade;
        if (vis < 0.005) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float d = length(p);
        if (d > 1.0) discard;
        float core = exp(-d * d * 7.5);
        float crossPin = exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 3.2) + exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 3.2);
        float twinkle = 0.84 + 0.16 * sin(uOceanTime * 0.9 + vPhase);
        vec3 darkPin = mix(vec3(0.78, 0.64, 0.38), vec3(0.96, 0.88, 0.66), core);
        vec3 lightPin = mix(vec3(0.46, 0.34, 0.16), vec3(0.66, 0.50, 0.24), core);
        vec3 pinCol = mix(lightPin, darkPin, uThemeDark);
        float alpha = vis * twinkle * clamp(core + crossPin * 0.26, 0.0, 1.0) * mix(0.64, 0.92, uThemeDark);
        gl_FragColor = vec4(pinCol, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
  }));
  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.renderOrder = 3;
  firmamentGroup.add(starPoints);

  const radiantApertureMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uUnfiltered: sharedUniforms.uUnfiltered,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
      uDescentFade: sharedUniforms.uDescentFade,
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uUnfiltered;
      uniform float uThemeDark;
      uniform float uOceanTime;
      uniform float uDescentFade;
      varying vec2 vUv;
      void main() {
        float vis = smoothstep(0.12, 0.88, uUnfiltered) * uDescentFade;
        if (vis < 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);

        float apertureCore = exp(-r * r * 14.0);
        float irisRing1 = exp(-pow((r - 0.26) / 0.012, 2.0)) * 0.86;
        float irisRing2 = exp(-pow((r - 0.48) / 0.009, 2.0)) * 0.52;
        float rayNeedle = pow(abs(cos(ang * 4.0 + uOceanTime * 0.03)), 48.0) * exp(-r * 2.8) * smoothstep(0.16, 0.30, r);
        float rayMinor = pow(abs(cos(ang * 8.0 - uOceanTime * 0.02)), 36.0) * exp(-r * 3.8) * smoothstep(0.22, 0.36, r) * 0.45;
        float softHalo = exp(-r * r * 5.2) * mix(0.20, 0.42, uThemeDark);

        vec3 coreParchment = mix(vec3(0.92, 0.82, 0.56), vec3(0.98, 0.92, 0.76), uThemeDark);
        vec3 etchedGold = mix(vec3(0.48, 0.35, 0.16), vec3(0.88, 0.72, 0.42), uThemeDark);
        vec3 col = mix(etchedGold, coreParchment, clamp(apertureCore * 0.90, 0.0, 1.0));

        float alpha = vis * clamp(apertureCore * 0.90 + irisRing1 + irisRing2 + rayNeedle * 0.78 + rayMinor + softHalo, 0.0, 0.92);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  const radiantApertureMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(radius * 0.92, radius * 0.92)),
    radiantApertureMat
  );
  radiantApertureMesh.position.set(
    Math.cos(radiantApertureAngle) * outerRingRadius * 1.12,
    radius * 0.86,
    Math.sin(radiantApertureAngle) * outerRingRadius * 1.12
  );
  radiantApertureMesh.name = "primary_radiant_aperture";
  radiantApertureMesh.renderOrder = 5;
  firmamentGroup.add(radiantApertureMesh);

  const axialFilamentGroup = new THREE.Group();
  axialFilamentGroup.name = "side_view_axial_filament";
  unfilteredGroup.add(axialFilamentGroup);

  const filamentHeight = outerRingRadius * 1.62;
  const axialFilamentMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uUnfiltered: sharedUniforms.uUnfiltered,
      uSideView: sharedUniforms.uSideView,
      uThemeDark: sharedUniforms.uThemeDark,
      uDescentFade: sharedUniforms.uDescentFade,
      uGlobeRadius: sharedUniforms.uGlobeRadius,
      uFilamentHalfH: { value: filamentHeight * 0.5 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vLocalY;
      void main() {
        vUv = uv;
        vLocalY = position.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uUnfiltered;
      uniform float uSideView;
      uniform float uThemeDark;
      uniform float uDescentFade;
      uniform float uGlobeRadius;
      uniform float uFilamentHalfH;
      varying vec2 vUv;
      varying float vLocalY;
      void main() {
        float modeW = smoothstep(0.14, 0.90, uUnfiltered);
        float sideBoost = mix(0.34, 1.0, pow(uSideView, 1.10));
        float vis = modeW * sideBoost * uDescentFade;
        if (vis < 0.005) discard;

        // Leave central planet volume (|y| <= planetRadius * 1.12) cleanly open
        float planetClear = smoothstep(uGlobeRadius * 1.10, uGlobeRadius * 1.24, abs(vLocalY));
        if (planetClear < 0.005) discard;

        float across = abs(vUv.x - 0.5) * 2.0;
        float yNorm = abs(vLocalY) / max(1.0, uFilamentHalfH);
        float endFade = 1.0 - smoothstep(0.84, 1.0, yNorm);

        float hair = exp(-pow(across / 0.032, 2.0));
        float glow = exp(-pow(across / 0.14, 2.0)) * 0.22;
        float ticks = (1.0 - smoothstep(0.0, 0.08, abs(fract(vUv.y * 28.0) - 0.5))) * exp(-pow(across / 0.20, 2.0)) * 0.28;

        vec3 col = mix(vec3(0.58, 0.45, 0.22), vec3(0.96, 0.88, 0.68), uThemeDark);
        float alpha = vis * planetClear * endFade * clamp(hair * 0.92 + glow + ticks, 0.0, 0.90);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));

  const filGeo = trackGeo(new THREE.PlaneGeometry(radius * 0.16, filamentHeight));
  const filMeshA = new THREE.Mesh(filGeo, axialFilamentMat);
  filMeshA.renderOrder = 4;
  axialFilamentGroup.add(filMeshA);
  const filMeshB = new THREE.Mesh(filGeo, axialFilamentMat);
  filMeshB.rotation.y = Math.PI * 0.5;
  filMeshB.renderOrder = 4;
  axialFilamentGroup.add(filMeshB);

  // ---------------------------------------------------------------------------
  // Perspective, Dual-Theme & Smooth Descent Fade Synchronization
  // ---------------------------------------------------------------------------
  function applyVisuals() {
    const fade = descentFade;
    sharedUniforms.uDescentFade.value = fade;

    const shellVisible = fade > 0.015;
    root.visible = shellVisible;

    const wArm = weights.armillary;
    const wLun = weights.lunar_lattice;
    const wCyc = weights.cyclic_horizon;
    const wUnf = weights.unfiltered_planes;
    const isDark = currentTheme === "dark";

    sharedUniforms.uArmillary.value = wArm;
    sharedUniforms.uLunar.value = wLun;
    sharedUniforms.uCyclic.value = wCyc;
    sharedUniforms.uUnfiltered.value = wUnf;
    sharedUniforms.uSideView.value = currentSideFactor;

    // 1) Monumental Gothic Orrery dual-theme bronze/brass calibration + descent fade
    const armOpacity = THREE.MathUtils.smoothstep(wArm, 0.04, 0.92) * fade;
    darkOxidizedBronzeMat.color.set(isDark ? "#524230" : "#3c3023");
    patinatedBronzeMat.color.set(isDark ? "#967649" : "#7a5f3b");
    gildedBrassMat.color.set(isDark ? "#f0d48a" : "#dcb96e");
    galleryDeckMat.color.set(isDark ? "#62523d" : "#4a3c2d");

    darkOxidizedBronzeMat.opacity = armOpacity;
    patinatedBronzeMat.opacity = armOpacity;
    gildedBrassMat.opacity = armOpacity;
    galleryDeckMat.opacity = armOpacity;

    const armDepthWrite = armOpacity > 0.85;
    darkOxidizedBronzeMat.depthWrite = armDepthWrite;
    patinatedBronzeMat.depthWrite = armDepthWrite;
    gildedBrassMat.depthWrite = armDepthWrite;
    galleryDeckMat.depthWrite = armDepthWrite;

    const armVisible = shellVisible && armOpacity > 0.015;
    if (showOrrery) {
      armillaryGroup.visible = armVisible;
    }
    for (const rm of rotundaMaterials) {
      const baseOp = rm.isMeshBasicMaterial ? 0.94 : 1.0;
      rm.opacity = armOpacity * baseOp;
      if (!rm.isMeshBasicMaterial) {
        rm.depthWrite = armDepthWrite;
      }
    }
    const lightFade = wArm * fade;
    if (oculusKeyLight) {
      oculusKeyLight.intensity = lightFade * (isDark ? 2.35 : 2.05);
    }
    if (warmFloorBounceLight) {
      warmFloorBounceLight.intensity = lightFade * (isDark ? 1.04 : 0.92);
    }
    if (coolStoneFillLight) {
      coolStoneFillLight.intensity = lightFade * (isDark ? 0.85 : 0.72);
    }
    if (dustMotesPoints) {
      dustMotesPoints.visible = armVisible;
    }
    for (const hw of armillaryPlanetHardware) {
      hw.obj.visible = armVisible;
      if (hw.mat) {
        hw.mat.opacity = armOpacity;
        hw.mat.depthWrite = armDepthWrite;
      }
    }

    // 2) Satellites: subtle in Armillary, sculptural focal heroes in Lunar Lattice (1.78x)
    const satVisWeight = Math.max(wArm * 0.95, wLun);
    const satScale = 1.0 + wLun * 0.78;
    const satOpacity = THREE.MathUtils.smoothstep(satVisWeight, 0.04, 0.85) * fade;
    for (const sat of satelliteEntries) {
      sat.mesh.scale.setScalar(satScale);
      sat.mat.opacity = satOpacity;
      sat.mat.depthWrite = satOpacity > 0.85;
      sat.mesh.visible = shellVisible && satOpacity > 0.015;
    }

    // 3) Outer 8 Weathered Stone Planets: ONLY in Armillary & Unfiltered Planes
    const planetVisWeight = Math.max(wArm, wUnf);
    const planetOpacity = THREE.MathUtils.smoothstep(planetVisWeight, 0.04, 0.85) * fade;
    for (const op of outerPlanetEntries) {
      op.mat.opacity = planetOpacity;
      op.mat.depthWrite = planetOpacity > 0.85;
      op.mesh.visible = shellVisible && planetOpacity > 0.015;
      op.veil.visible = shellVisible && (wUnf * fade) > 0.05;
      const unfScale = Math.min(1.0, (radius * 0.30) / Math.max(op.pRad, 0.01));
      const targetScale = 1.0 + wUnf * (unfScale - 1.0);
      op.mesh.scale.setScalar(targetScale);
      op.veil.scale.setScalar(targetScale);
      const posFactor = 1.0 - wUnf * 0.26;
      op.holder.position.set(op.basePos.x * posFactor, op.basePos.y * posFactor, op.basePos.z * posFactor);
    }

    // 4) Model-specific groups & depthWrite for translucent fades
    lunarGroup.visible = shellVisible && (wLun * fade) > 0.015;
    cyclicGroup.visible = shellVisible && (wCyc * fade) > 0.015;
    unfilteredGroup.visible = shellVisible && (wUnf * fade) > 0.015;

    const cycDepthWrite = (wCyc * fade) > 0.85;
    obsidianRibbonMat.depthWrite = cycDepthWrite;
    bronzeRibbonMat.depthWrite = cycDepthWrite;
  }

  // ---------------------------------------------------------------------------
  // Public Hooks (Mode Mapping, Smooth Descent Fade, Theme, Time Flow)
  // ---------------------------------------------------------------------------
  function normalizeMode(mode) {
    const norm = String(mode || "armillary").trim().toLowerCase();
    if (norm === "lunar_lattice" || norm === "lunar" || norm === "lattice") {
      return "lunar_lattice";
    }
    if (
      norm === "cyclic_horizon" ||
      norm === "cyclic" ||
      norm === "horizon" ||
      norm === "structural" ||
      norm === "analytical" ||
      norm === "schematic"
    ) {
      return "cyclic_horizon";
    }
    if (
      norm === "unfiltered_planes" ||
      norm === "unfiltered" ||
      norm === "planes" ||
      norm === "transcendent" ||
      norm === "omniscient" ||
      norm === "enlightened"
    ) {
      return "unfiltered_planes";
    }
    return "armillary";
  }

  function setObserverPerspective(mode, meta = null) {
    const resolved = normalizeMode(mode);
    currentMode = resolved;
    targetWeights.armillary = resolved === "armillary" ? 1.0 : 0.0;
    targetWeights.lunar_lattice = resolved === "lunar_lattice" ? 1.0 : 0.0;
    targetWeights.cyclic_horizon = resolved === "cyclic_horizon" ? 1.0 : 0.0;
    targetWeights.unfiltered_planes = resolved === "unfiltered_planes" ? 1.0 : 0.0;

    if (meta && typeof meta === "object" && meta.immediate === true) {
      weights.armillary = targetWeights.armillary;
      weights.lunar_lattice = targetWeights.lunar_lattice;
      weights.cyclic_horizon = targetWeights.cyclic_horizon;
      weights.unfiltered_planes = targetWeights.unfiltered_planes;
      applyVisuals();
    }
  }

  function getObserverPerspective() {
    return {
      mode: currentMode,
      weights: { ...weights },
      targetWeights: { ...targetWeights },
      sideView: currentSideFactor,
    };
  }

  function setDescentFade(fade01) {
    const num = Number(fade01);
    const clamped = Number.isFinite(num) ? Math.max(0.0, Math.min(1.0, num)) : 1.0;
    if (Math.abs(clamped - descentFade) > 1e-5) {
      descentFade = clamped;
      applyVisuals();
    }
  }

  function getDescentFade() {
    return descentFade;
  }

  function setTheme(theme) {
    currentTheme = theme === "dark" ? "dark" : "light";
    sharedUniforms.uThemeDark.value = currentTheme === "dark" ? 1.0 : 0.0;
    applyVisuals();
  }

  function setTimeFlow(velocity, currentTime) {
    if (velocity !== undefined && velocity !== null && Number.isFinite(Number(velocity))) {
      timeFlowVelocity = Number(velocity);
    }
    if (currentTime !== undefined && currentTime !== null && Number.isFinite(Number(currentTime))) {
      const nextT = Number(currentTime);
      if (lastExternalTime === null) {
        simTime = nextT;
      } else {
        const delta = nextT - lastExternalTime;
        if (Math.abs(delta) > 1e-6) simTime += delta;
      }
      lastExternalTime = nextT;
      sharedUniforms.uOceanTime.value = simTime;
    }
  }

  const _camLocalDir = new THREE.Vector3();
  const _rootWorldPos = new THREE.Vector3();

  function update(dt, elapsed, camera) {
    if (isDisposed) return;
    const clampedDt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;

    const lerpAlpha = clampedDt > 0 ? (1.0 - Math.exp(-clampedDt * 4.2)) : 1.0;
    for (const key of ["armillary", "lunar_lattice", "cyclic_horizon", "unfiltered_planes"]) {
      weights[key] += (targetWeights[key] - weights[key]) * lerpAlpha;
      if (Math.abs(targetWeights[key] - weights[key]) < 0.0005) {
        weights[key] = targetWeights[key];
      }
    }

    const activeCam = (camera && camera.isCamera) ? camera : null;
    if (activeCam) {
      root.getWorldPosition(_rootWorldPos);
      _camLocalDir.copy(activeCam.position).sub(_rootWorldPos);
      if (_camLocalDir.lengthSq() > 1e-6) {
        _camLocalDir.normalize();
        const absElev = Math.abs(_camLocalDir.y);
        const rawSide = 1.0 - THREE.MathUtils.smoothstep(absElev, 0.12, 0.52);
        const sideLerp = clampedDt > 0 ? (1.0 - Math.exp(-clampedDt * 5.0)) : 1.0;
        currentSideFactor += (rawSide - currentSideFactor) * sideLerp;
      }
      radiantApertureMesh.lookAt(activeCam.position);
      bridgePortalMesh.lookAt(activeCam.position);
      for (const le of lensingEntries) {
        le.halo.lookAt(activeCam.position);
      }

      // Camera-aware exterior cutaway for 12 3D Cathedral Rotunda colonnade bays
      if (rotundaBays.length > 0 && armillaryGroup.visible) {
        const camRelX = activeCam.position.x - _rootWorldPos.x;
        const camRelZ = activeCam.position.z - _rootWorldPos.z;
        const camDistXZ = Math.hypot(camRelX, camRelZ);
        const isOutside = camDistXZ > rotundaFloorR * 0.88;
        const invXZ = camDistXZ > 1e-4 ? 1.0 / camDistXZ : 0.0;
        const cdx = camRelX * invXZ;
        const cdz = camRelZ * invXZ;
        for (const bay of rotundaBays) {
          if (!isOutside) {
            bay.group.visible = true;
          } else {
            const dot = bay.dirX * cdx + bay.dirZ * cdz;
            bay.group.visible = dot < 0.22;
          }
        }
      }
    }

    applyVisuals();

    if (clampedDt > 0) {
      simTime += clampedDt * timeFlowVelocity;
      sharedUniforms.uOceanTime.value = simTime;
    }

    if (!root.visible) return;

    const effectiveFlow = timeFlowVelocity;
    if (clampedDt > 0) {
      for (const g of animatedGears) {
        g.obj.rotation[g.axis] += clampedDt * g.speed * effectiveFlow;
      }
      innerLatticeMesh.rotation.y += clampedDt * 0.014 * effectiveFlow;
      outerLatticeGroup.rotation.y -= clampedDt * 0.009 * effectiveFlow;
      latticeNodesPoints.rotation.y = outerLatticeGroup.rotation.y;
      cyclicHelixGroup.rotation.y += clampedDt * 0.018 * effectiveFlow;
    }

    const armRotationY = simTime * 0.010;
    armillaryRotatingAssembly.rotation.y = armRotationY;
    outerPlanetGroup.rotation.y = armRotationY;

    for (const op of outerPlanetEntries) {
      if (clampedDt > 0) {
        op.mesh.rotation.y += clampedDt * 0.07 * effectiveFlow;
      }
    }

    for (const sat of satelliteEntries) {
      const ang = sat.initialAngle + simTime * sat.orbitSpeed;
      sat.mesh.position.set(Math.cos(ang) * sat.orbitRadius, 0, Math.sin(ang) * sat.orbitRadius);
      if (clampedDt > 0) {
        sat.mesh.rotation.y += clampedDt * 0.12 * effectiveFlow;
      }
    }
  }

  function dispose() {
    isDisposed = true;
    for (const g of disposableGeos) g.dispose();
    for (const m of disposableMats) m.dispose();
    for (const t of disposableTexs) t.dispose();
    disposableGeos.clear();
    disposableMats.clear();
    disposableTexs.clear();
  }

  applyVisuals();

  return {
    group: root,
    update,
    setObserverPerspective,
    getObserverPerspective,
    setDescentFade,
    getDescentFade,
    setTheme,
    setTimeFlow,
    dispose,
  };
}
