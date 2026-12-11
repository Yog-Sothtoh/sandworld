/**
 * Generic 4K PBR Relief Globe & Four-Model Observer-Relative 3D Cosmology Backdrop Plugin (Zero Hardcoding).
 *
 * Aesthetic & Architectural Layers:
 *  1. 4K PBR Relief Globe (`albedo_url`, `normal_url`, `roughness_url`, `heightmap_url`) with graceful
 *     procedural aged-vellum & antique-slate cartographic fallback, feathered warm-parchment/pale-bronze
 *     Fresnel atmospheric limb glow (zero neon bloom, zero hard shell seam), W-axis brushed-bronze
 *     longitude optical wipe (`setWPhase`), and bidirectional ocean micro-shimmer (`setTimeFlow`).
 *  2. Four Distinct 3D Cosmological Visual Models (`setObserverPerspective(mode, meta)`), smoothly
 *     cross-faded in `update()`:
 *     - `"armillary"` (default; legacy alias `"mortal"`): monumental architectural dark-bronze gothic
 *       orrery — unobstructed central globe framed by a single slender golden equatorial ring and
 *       turned polar finial spire; heavy fluted dark-bronze central column rising from giant openwork
 *       spoked cogwheels, a cantilevered annular observation gallery ring, and a colonnaded helical
 *       observation ramp; bold sculpted S-curved gothic cantilever arms with double-ribbed trusses,
 *       spoked gear elbow joints, pointed architectural cusps, and crescent yokes cradling large
 *       weathered stone/marble planetary spheres across dramatic 3D elevations.
 *     - `"lunar_lattice"`: hides mechanical gothic orrery and outer planets entirely; elevates the 2
 *       cratered moons as luminous sculptural focal bodies linked to the central globe by a refined
 *       silver-gold spherical geodesic filigree loom & smooth catenary weave, accompanied by a faint
 *       tilted dark-moon eclipse ring and sparse warm-silver starfield.
 *     - `"cyclic_horizon"` (legacy alias `"structural"`): hides mechanical gothic orrery and outer
 *       planets entirely; surrounds the globe with an undulating 3D double-helix matte obsidian &
 *       antique bronze-foil endless horizon ribbon, plus a majestic high-latitude etched gold-leaf
 *       & translucent ivory star-bridge arch with twin balustrade filaments ascending to an outer
 *       luminous portal halo.
 *     - `"unfiltered_planes"` (legacy alias `"transcendent"`): strips away all cultural frames and
 *       mechanical arms; reveals pure deep space, the 4K globe, 8 outer planetary spheres with sleek
 *       asymptotic hyperbolic Fresnel edge-unfolding distortion, 16 true 3D spherically distributed
 *       volumetric obsidian gravitational-lensing apertures (Fibonacci sphere scatter with asymmetric
 *       Einstein-ring caustics), outer etched gold-light star pinholes with a fine copperplate radiant
 *       aperture, and an ultra-fine vertical axial light filament emergent on equatorial side-view.
 */

export async function createBackdrop(spec, ctx) {
  const THREE = ctx?.THREE;
  if (!THREE) {
    throw new Error("textured_globe backdrop requires ctx.THREE");
  }

  const params = (spec && spec.params && typeof spec.params === "object") ? spec.params : {};
  const radius = Number.isFinite(Number(params.radius)) && Number(params.radius) > 0 ? Number(params.radius) : 9.2;
  const rotationSpeed = Number.isFinite(Number(params.rotation_speed)) ? Number(params.rotation_speed) : 0.022;
  const seaLevelNorm = Number.isFinite(Number(params.sea_level)) ? Number(params.sea_level) : 0.44;
  const normalScaleVal = Number.isFinite(Number(params.normal_scale)) ? Number(params.normal_scale) : 1.15;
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
    Math.max(1, ctx?.renderer?.capabilities?.getMaxAnisotropy?.() || 8)
  );

  const root = new THREE.Group();
  root.name = "backdrop_cosmology_globe";

  let isDisposed = false;
  const disposableGeos = new Set();
  const disposableMats = new Set();
  const disposableTexs = new Set();

  function trackGeo(g) { if (g) disposableGeos.add(g); return g; }
  function trackMat(m) { if (m) disposableMats.add(m); return m; }
  function trackTex(t) { if (t) disposableTexs.add(t); return t; }

  // ---------------------------------------------------------------------------
  // Shared Reactive State & Uniforms (4 Independent Cosmology Model Weights)
  // ---------------------------------------------------------------------------
  let currentMode = "armillary";
  const targetWeights = { armillary: 1.0, lunar_lattice: 0.0, cyclic_horizon: 0.0, unfiltered_planes: 0.0 };
  const weights = { armillary: 1.0, lunar_lattice: 0.0, cyclic_horizon: 0.0, unfiltered_planes: 0.0 };

  let currentSideFactor = 0.0;
  let currentWPhase = 0.0;
  let timeFlowVelocity = 1.0;
  let lastExternalTime = null;
  let simTime = 0.0;
  let currentTheme = "light";

  const sharedUniforms = {
    uWPhase: { value: 0.0 },
    uGlobeRadius: { value: radius },
    uSeaLevel: { value: seaLevelNorm },
    uThemeDark: { value: 0.0 },
    uOceanTime: { value: 0.0 },
    uTimeVelocity: { value: 1.0 },
    uArmillary: { value: 1.0 },
    uLunar: { value: 0.0 },
    uCyclic: { value: 0.0 },
    uUnfiltered: { value: 0.0 },
    uSideView: { value: 0.0 },
    uKeyLightDir: { value: new THREE.Vector3(0.45, 0.78, 0.42).normalize() },
  };

  function resolveActiveCamera(passedCamera) {
    if (passedCamera && passedCamera.isCamera) return passedCamera;
    if (ctx?.camera && ctx.camera.isCamera) return ctx.camera;
    return null;
  }

  // ---------------------------------------------------------------------------
  // Deterministic Noise & Fast Procedural Sculptural Textures (<120ms startup)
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
  function fbmSpherical(x, y, z) {
    let v = 0.0;
    let amp = 0.54;
    let freq = 1.95;
    for (let o = 0; o < 4; o++) {
      const n1 = valueNoise2(x * freq + z * freq * 0.71 + 11.3, y * freq - z * freq * 0.53 + 7.1);
      const n2 = valueNoise2(z * freq - x * freq * 0.47 + 3.7, y * freq + x * freq * 0.61 + 19.4);
      v += amp * (n1 * 0.55 + n2 * 0.45);
      freq *= 2.04;
      amp *= 0.5;
    }
    return Math.max(0.0, Math.min(1.0, (v - 0.50) * 1.48 + 0.45));
  }

  // Procedural cratered matte rust-bronze / pale-silver satellite textures
  function buildCrateredSatelliteBundle(baseHex, craterHex, seedOffset) {
    const w = 256;
    const h = 128;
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

    const craters = [];
    for (let i = 0; i < 30; i++) {
      const u = hash2(i * 3.17 + seedOffset, 1.93);
      const v = hash2(i * 5.41 + seedOffset, 7.11);
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      craters.push({
        x: Math.sin(phi) * Math.cos(theta),
        y: Math.cos(phi),
        z: Math.sin(phi) * Math.sin(theta),
        r: 0.08 + Math.pow(hash2(i * 2.3 + seedOffset, 9.7), 2.2) * 0.32,
        depth: 0.45 + hash2(i * 8.1 + seedOffset, 4.3) * 0.55,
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

        let hVal = 0.54 + (fbmSphericalFast(sx * 1.8 + seedOffset, sy * 1.8, sz * 1.8) - 0.5) * 0.30;
        let craterShadow = 0.0;
        let rimBright = 0.0;

        for (let c = 0; c < craters.length; c++) {
          const cr = craters[c];
          const dot = Math.max(-1, Math.min(1, sx * cr.x + sy * cr.y + sz * cr.z));
          const ang = Math.acos(dot);
          const q = ang / cr.r;
          if (q < 1.32) {
            if (q < 0.85) {
              const bowl = (1.0 - (q / 0.85) * (q / 0.85)) * cr.depth;
              hVal -= bowl * 0.28;
              craterShadow = Math.max(craterShadow, bowl * 0.65);
            } else {
              const rimT = 1.0 - Math.abs(q - 1.02) / 0.30;
              if (rimT > 0) {
                hVal += rimT * rimT * cr.depth * 0.14;
                rimBright = Math.max(rimBright, rimT * cr.depth * 0.28);
              }
            }
          }
        }

        hVal = Math.max(0, Math.min(1, hVal));
        const mixT = Math.max(0, Math.min(1, 0.22 + craterShadow * 0.58 - rimBright * 0.35 + (0.5 - hVal) * 0.38));
        const r = (baseCol.r * (1 - mixT) + darkCol.r * mixT + rimBright * 0.16) * 255;
        const g = (baseCol.g * (1 - mixT) + darkCol.g * mixT + rimBright * 0.14) * 255;
        const b = (baseCol.b * (1 - mixT) + darkCol.b * mixT + rimBright * 0.11) * 255;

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

  // Procedural weathered limestone / fractured marble / slate planet bundle (albedo + bump)
  function buildWeatheredStoneBundle(hexLight, hexMid, hexDark, seed) {
    const w = 256;
    const h = 128;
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

    for (let y = 0; y < h; y++) {
      const lat = (y / (h - 1)) * Math.PI - Math.PI * 0.5;
      const cosLat = Math.cos(lat);
      const sinLat = Math.sin(lat);
      for (let x = 0; x < w; x++) {
        const lon = (x / w) * Math.PI * 2;
        const sx = cosLat * Math.cos(lon);
        const sy = sinLat;
        const sz = cosLat * Math.sin(lon);

        const nBase = fbmSphericalFast(sx * 1.65 + seed, sy * 1.65, sz * 1.65);
        const nFine = valueNoise2(sx * 6.5 + sz * 4.2 + seed * 1.7, sy * 6.5 - sx * 3.1);
        const veinRaw = Math.abs(fbmSphericalFast(sx * 3.1 - seed, sy * 3.1 + 2.4, sz * 3.1) - 0.5) * 2.0;
        const crack = Math.pow(Math.max(0.0, 1.0 - veinRaw * 4.4), 2.5);

        const t1 = Math.max(0, Math.min(1, nBase * 0.72 + nFine * 0.28));
        let r, gr, b;
        if (t1 < 0.45) {
          const u = t1 / 0.45;
          r = colD.r * (1 - u) + colM.r * u;
          gr = colD.g * (1 - u) + colM.g * u;
          b = colD.b * (1 - u) + colM.b * u;
        } else {
          const u = (t1 - 0.45) / 0.55;
          r = colM.r * (1 - u) + colL.r * u;
          gr = colM.g * (1 - u) + colL.g * u;
          b = colM.b * (1 - u) + colL.b * u;
        }

        const crackShade = 1.0 - crack * 0.36;
        const microSpeck = 0.95 + (hash2(x * 1.3 + seed, y * 1.7) - 0.5) * 0.10;
        r *= crackShade * microSpeck;
        gr *= crackShade * microSpeck;
        b *= crackShade * microSpeck;

        const p = (y * w + x) * 4;
        dA[p] = Math.max(0, Math.min(255, Math.round(r * 255)));
        dA[p + 1] = Math.max(0, Math.min(255, Math.round(gr * 255)));
        dA[p + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
        dA[p + 3] = 255;

        const bumpVal = Math.max(0, Math.min(1, nBase * 0.45 + nFine * 0.45 - crack * 0.35 + 0.12));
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

  function buildProceduralVellumBundle() {
    const w = 512;
    const h = 256;
    const albedoCanvas = document.createElement("canvas");
    albedoCanvas.width = w; albedoCanvas.height = h;
    const aCtx = albedoCanvas.getContext("2d");
    const aImg = aCtx.createImageData(w, h);
    const aData = aImg.data;

    const bumpCanvas = document.createElement("canvas");
    bumpCanvas.width = w; bumpCanvas.height = h;
    const bCtx = bumpCanvas.getContext("2d");
    const bImg = bCtx.createImageData(w, h);
    const bData = bImg.data;

    const roughCanvas = document.createElement("canvas");
    roughCanvas.width = w; roughCanvas.height = h;
    const rCtx = roughCanvas.getContext("2d");
    const rImg = rCtx.createImageData(w, h);
    const rData = rImg.data;

    const heights = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const lat = (y / (h - 1)) * Math.PI - Math.PI * 0.5;
      const cosLat = Math.cos(lat);
      const sinLat = Math.sin(lat);
      for (let x = 0; x < w; x++) {
        const lon = (x / w) * Math.PI * 2;
        const sx = cosLat * Math.cos(lon);
        const sy = sinLat;
        const sz = cosLat * Math.sin(lon);
        const polarIce = Math.pow(Math.abs(sinLat), 4.0) * 0.16;
        heights[y * w + x] = Math.max(0, Math.min(1, fbmSpherical(sx, sy, sz) + polarIce));
      }
    }

    const denom = Math.max(0.08, 1.0 - seaLevelNorm);
    const lx = -0.62, ly = 0.58, lz = -0.52;

    for (let y = 0; y < h; y++) {
      const ym = Math.max(0, y - 1);
      const yp = Math.min(h - 1, y + 1);
      for (let x = 0; x < w; x++) {
        const xm = (x - 1 + w) % w;
        const xp = (x + 1) % w;
        const idx = y * w + x;
        const p = idx * 4;
        const raw = heights[idx];

        const bByte = Math.round(raw * 255);
        bData[p] = bByte; bData[p + 1] = bByte; bData[p + 2] = bByte; bData[p + 3] = 255;

        let r, gr, b, roughVal;
        if (raw <= seaLevelNorm) {
          const depthRatio = raw / Math.max(0.01, seaLevelNorm);
          const shelf = Math.pow(depthRatio, 2.2);
          r = 76 + shelf * 44; gr = 98 + shelf * 42; b = 109 + shelf * 34;
          roughVal = 88;
        } else {
          const elev = (raw - seaLevelNorm) / denom;
          const isCoast =
            heights[y * w + xm] <= seaLevelNorm ||
            heights[y * w + xp] <= seaLevelNorm ||
            heights[ym * w + x] <= seaLevelNorm ||
            heights[yp * w + x] <= seaLevelNorm;

          const gx = (heights[y * w + xp] - heights[y * w + xm]) * 16.0;
          const gy = (heights[yp * w + x] - heights[ym * w + x]) * 16.0;
          const invLen = 1.0 / Math.sqrt(gx * gx + 1.0 + gy * gy);
          const ndotl = Math.max(0.0, (-gx * lx + ly - gy * lz) * invLen);
          const shade = 0.70 + ndotl * 0.44;

          if (elev < 0.06) {
            r = 152; gr = 136; b = 108;
          } else if (elev < 0.36) {
            const t = (elev - 0.06) / 0.30;
            r = 216 - t * 22; gr = 202 - t * 20; b = 172 - t * 24;
          } else if (elev < 0.72) {
            const t = (elev - 0.36) / 0.36;
            r = 194 - t * 38; gr = 182 - t * 44; b = 148 - t * 38;
          } else {
            const t = Math.min(1, (elev - 0.72) / 0.24);
            r = 156 + t * 70; gr = 138 + t * 76; b = 110 + t * 92;
          }
          if (isCoast) { r *= 0.64; gr *= 0.60; b *= 0.54; }
          r *= shade; gr *= shade; b *= shade;
          roughVal = Math.round(208 + elev * 36);
        }

        aData[p] = Math.max(0, Math.min(255, Math.round(r)));
        aData[p + 1] = Math.max(0, Math.min(255, Math.round(gr)));
        aData[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
        aData[p + 3] = 255;

        rData[p] = roughVal; rData[p + 1] = roughVal; rData[p + 2] = roughVal; rData[p + 3] = 255;
      }
    }

    aCtx.putImageData(aImg, 0, 0);
    aCtx.strokeStyle = "rgba(74, 58, 36, 0.16)";
    aCtx.lineWidth = 1;
    for (let x = 0; x <= w; x += w / 16) {
      aCtx.beginPath(); aCtx.moveTo(x, 0); aCtx.lineTo(x, h); aCtx.stroke();
    }
    for (let y = h / 8; y < h; y += h / 8) {
      aCtx.beginPath(); aCtx.moveTo(0, y); aCtx.lineTo(w, y); aCtx.stroke();
    }

    bCtx.putImageData(bImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    const albedoTex = trackTex(new THREE.CanvasTexture(albedoCanvas));
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.wrapS = THREE.RepeatWrapping;
    albedoTex.wrapT = THREE.ClampToEdgeWrapping;
    albedoTex.anisotropy = maxAnisotropy;

    const bumpTex = trackTex(new THREE.CanvasTexture(bumpCanvas));
    bumpTex.colorSpace = THREE.NoColorSpace;
    bumpTex.wrapS = THREE.RepeatWrapping;
    bumpTex.wrapT = THREE.ClampToEdgeWrapping;
    bumpTex.anisotropy = maxAnisotropy;

    const roughTex = trackTex(new THREE.CanvasTexture(roughCanvas));
    roughTex.colorSpace = THREE.NoColorSpace;
    roughTex.wrapS = THREE.RepeatWrapping;
    roughTex.wrapT = THREE.ClampToEdgeWrapping;
    roughTex.anisotropy = maxAnisotropy;

    return { albedoTex, bumpTex, roughTex };
  }

  async function buildCartographicTextureFromHeightmap(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const w = 2048;
        const h = 1024;
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0, w, h);
        const imgData = g.getImageData(0, 0, w, h);
        const d = imgData.data;
        const denom = Math.max(0.05, 1.0 - seaLevelNorm);

        const elevArr = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) elevArr[i] = d[i * 4] / 255.0;

        const lx = -0.62, ly = 0.58, lz = -0.52;
        for (let y = 0; y < h; y++) {
          const ym = Math.max(0, y - 1);
          const yp = Math.min(h - 1, y + 1);
          for (let x = 0; x < w; x++) {
            const xm = (x - 1 + w) % w;
            const xp = (x + 1) % w;
            const idx = y * w + x;
            const p = idx * 4;
            const raw = elevArr[idx];
            let r, gr, b;

            if (raw <= seaLevelNorm) {
              const depthRatio = raw / Math.max(0.01, seaLevelNorm);
              r = 84 + depthRatio * 34; gr = 104 + depthRatio * 32; b = 116 + depthRatio * 24;
            } else {
              const elev = (raw - seaLevelNorm) / denom;
              const isCoast =
                elevArr[y * w + xm] <= seaLevelNorm ||
                elevArr[y * w + xp] <= seaLevelNorm ||
                elevArr[ym * w + x] <= seaLevelNorm ||
                elevArr[yp * w + x] <= seaLevelNorm;

              const gx = (elevArr[y * w + xp] - elevArr[y * w + xm]) * 16.0;
              const gy = (elevArr[yp * w + x] - elevArr[ym * w + x]) * 16.0;
              const invLen = 1.0 / Math.sqrt(gx * gx + 1.0 + gy * gy);
              const ndotl = Math.max(0.0, (-gx * lx + ly - gy * lz) * invLen);
              const shade = 0.70 + ndotl * 0.44;

              if (elev < 0.05) {
                r = 148; gr = 132; b = 104;
              } else if (elev < 0.35) {
                const t = (elev - 0.05) / 0.30;
                r = 216 - t * 24; gr = 204 - t * 22; b = 176 - t * 26;
              } else if (elev < 0.72) {
                const t = (elev - 0.35) / 0.37;
                r = 192 - t * 38; gr = 182 - t * 44; b = 150 - t * 42;
              } else {
                const t = Math.min(1, (elev - 0.72) / 0.25);
                r = 154 + t * 76; gr = 138 + t * 84; b = 108 + t * 102;
              }
              if (isCoast) { r *= 0.66; gr *= 0.62; b *= 0.56; }
              r *= shade; gr *= shade; b *= shade;
            }
            d[p] = Math.max(0, Math.min(255, Math.round(r)));
            d[p + 1] = Math.max(0, Math.min(255, Math.round(gr)));
            d[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
            d[p + 3] = 255;
          }
        }
        g.putImageData(imgData, 0, 0);

        g.strokeStyle = "rgba(66, 52, 34, 0.14)";
        g.lineWidth = 1.2;
        for (let x = 0; x <= w; x += w / 16) {
          g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
        }
        for (let y = h / 8; y < h; y += h / 8) {
          g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
        }

        const tex = trackTex(new THREE.CanvasTexture(c));
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = maxAnisotropy;
        resolve(tex);
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  const texLoader = new THREE.TextureLoader();
  texLoader.setCrossOrigin("anonymous");

  function loadTextureAsync(url, isSRGB) {
    return new Promise((resolve, reject) => {
      texLoader.load(
        url,
        (tex) => {
          if (isDisposed) {
            tex.dispose();
            resolve(null);
            return;
          }
          tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.anisotropy = maxAnisotropy;
          tex.needsUpdate = true;
          trackTex(tex);
          resolve(tex);
        },
        undefined,
        reject
      );
    });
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

  // Sleek upright gothic knife-ridge blade beam (world-up aligned frame -> zero Frenet twist!)
  function buildTaperedGothicBeam(curve, radiusFn, tubularSegs = 48, radialSegs = 8) {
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
      // Keep gothic blade spine cleanly aligned in the vertical arch plane
      const refUp = Math.abs(tan.y) > 0.94 ? fallbackUp : worldUp;
      side.crossVectors(tan, refUp).normalize();
      up.crossVectors(side, tan).normalize();

      const rad = radiusFn(u);
      for (let j = 0; j <= radialSegs; j++) {
        const v = j / radialSegs;
        const ang = v * Math.PI * 2;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        // Taut, razor-sharp gothic knife-ridge blade profile with crisp dorsal & ventral keels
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
  // 1) Central 4K PBR Relief Globe + W-Axis Meridian Wipe + Ocean Time Shimmer
  // ---------------------------------------------------------------------------
  const fallbackBundle = buildProceduralVellumBundle();
  const globeGeo = trackGeo(new THREE.SphereGeometry(radius, 96, 64));
  const globeMat = trackMat(new THREE.MeshStandardMaterial({
    map: fallbackBundle.albedoTex,
    bumpMap: fallbackBundle.bumpTex,
    bumpScale: 0.30,
    roughnessMap: fallbackBundle.roughTex,
    roughness: 1.0,
    metalness: 0.05,
  }));

  globeMat.customProgramCacheKey = () => "textured_globe_w_wipe_ocean_v5";
  globeMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWPhase = sharedUniforms.uWPhase;
    shader.uniforms.uGlobeRadius = sharedUniforms.uGlobeRadius;
    shader.uniforms.uThemeDark = sharedUniforms.uThemeDark;
    shader.uniforms.uOceanTime = sharedUniforms.uOceanTime;
    shader.uniforms.uTimeVelocity = sharedUniforms.uTimeVelocity;

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vGlobeLocalPos;
varying vec3 vGlobeWorldPos;
varying vec3 vGlobeWorldNormal;`
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
vGlobeLocalPos = transformed;
vGlobeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vGlobeWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uWPhase;
uniform float uGlobeRadius;
uniform float uThemeDark;
uniform float uOceanTime;
uniform float uTimeVelocity;
varying vec3 vGlobeLocalPos;
varying vec3 vGlobeWorldPos;
varying vec3 vGlobeWorldNormal;

float globeWipeHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}`
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
float wipeMaskVal = 0.0;
float wipeFoilMask = 0.0;
float wipeCoreLine = 0.0;
float wipeBrush = 1.0;
float oceanGlint = 0.0;
{
  vec3 unitP = normalize(vGlobeLocalPos);
  float lat = asin(clamp(unitP.y, -1.0, 1.0));
  float lon = atan(unitP.x, unitP.z);
  float uLon = clamp(lon / 3.14159265359 * 0.5 + 0.5, 0.0, 1.0);
  vec3 viewDirW = normalize(cameraPosition - vGlobeWorldPos);
  float limbSoft = smoothstep(0.10, 0.42, clamp(abs(dot(normalize(vGlobeWorldNormal), viewDirW)), 0.0, 1.0));

  float waterBias = clamp((diffuseColor.b - diffuseColor.r) * 4.2 + 0.12, 0.0, 1.0);
  float oceanMask = smoothstep(0.18, 0.55, waterBias);
  if (oceanMask > 0.01) {
    float flowDir = sign(uTimeVelocity + 0.0001);
    float waveA = sin(lon * 24.0 - uOceanTime * 1.45 * flowDir + lat * 12.0);
    float waveB = cos(lon * 38.0 + uOceanTime * 1.12 * flowDir - lat * 26.0);
    float shimmer = pow(clamp(0.5 + 0.5 * (waveA * 0.6 + waveB * 0.4), 0.0, 1.0), 4.0);
    oceanGlint = oceanMask * shimmer * 0.095 * limbSoft;
    diffuseColor.rgb += vec3(0.84, 0.79, 0.68) * oceanGlint * (1.0 - 0.30 * uThemeDark);
  }

  float absW = abs(uWPhase);
  float wipeActive = smoothstep(0.001, 0.012, absW);
  if (wipeActive > 0.0005) {
    float signedDist = (uWPhase >= 0.0) ? (absW - uLon) : (uLon - (1.0 - absW));
    float aaLon = max(length(vec2(dFdx(unitP.x), dFdy(unitP.x))) * 0.48, 0.0024);
    float backSeamFade = smoothstep(-0.985, -0.92, unitP.z);
    wipeMaskVal = wipeActive * smoothstep(-aaLon, aaLon, signedDist);

    float edgePresence = smoothstep(0.002, 0.024, absW) * (1.0 - smoothstep(0.976, 0.998, absW)) * backSeamFade;
    float dArc = abs(signedDist) * (3.14159265359 * 2.0 * uGlobeRadius * max(0.25, cos(lat)));
    wipeBrush = 0.84 + 0.16 * sin(lat * 64.0 + lon * 14.0);
    wipeCoreLine = edgePresence * exp(-pow(dArc / 0.062, 2.0));
    float bezelSheen = edgePresence * exp(-pow(dArc / 0.20, 2.0)) * 0.22;
    float grooveDark = edgePresence * smoothstep(0.042, 0.092, dArc) * (1.0 - smoothstep(0.092, 0.22, dArc)) * 0.44;

    if (wipeMaskVal > 0.001) {
      float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
      float invLum = 1.0 - clamp(lum, 0.0, 1.0);
      float landProxy = smoothstep(0.32, 0.62, lum) * (1.0 - oceanMask * 0.85);

      float cMaj = lum * 9.0;
      float fMaj = abs(fract(cMaj - 0.5) - 0.5) / max(fwidth(cMaj), 0.032);
      float lineMajor = (1.0 - smoothstep(0.0, 1.35, fMaj)) * (0.35 + 0.65 * landProxy) * limbSoft;

      float gratLon = abs(fract(uLon * 12.0 - 0.5) - 0.5) / max(aaLon * 12.0, 0.022);
      float gratLat = abs(fract((lat / 3.14159265 + 0.5) * 8.0 - 0.5) - 0.5) / 0.030;
      float gratLine = (1.0 - smoothstep(0.0, 1.4, min(gratLon, gratLat))) * 0.24 * limbSoft;

      float hatch = sin(lon * 44.0 + lat * 44.0) * 0.5 + 0.5;
      float grain = globeWipeHash(floor(vec2(lon, lat) * 84.0));
      float etchTex = mix(0.90, 1.06, hatch * 0.55 + grain * 0.45);

      vec3 obsidianDeep = mix(vec3(0.020, 0.022, 0.028), vec3(0.014, 0.016, 0.022), uThemeDark);
      vec3 obsidianSlate = mix(vec3(0.066, 0.070, 0.084), vec3(0.050, 0.054, 0.068), uThemeDark);
      vec3 obsidianCol = mix(obsidianDeep, obsidianSlate, invLum * 0.56 + landProxy * 0.44) * etchTex;

      vec3 bronzeFoil = vec3(0.56, 0.41, 0.20) * (0.88 + 0.12 * wipeBrush);
      vec3 bronzeRidge = vec3(0.75, 0.58, 0.31);
      float ridgeAccent = pow(landProxy, 1.5) * 0.36;
      wipeFoilMask = clamp(lineMajor * 0.72 + gratLine + ridgeAccent, 0.0, 1.0);

      vec3 mirrorCol = mix(obsidianCol, mix(bronzeFoil, bronzeRidge, landProxy * 0.65), wipeFoilMask);
      diffuseColor.rgb = mix(diffuseColor.rgb, mirrorCol, wipeMaskVal);
    }

    diffuseColor.rgb *= (1.0 - grooveDark);
    vec3 scanBronze = vec3(0.84, 0.66, 0.35) * wipeBrush;
    diffuseColor.rgb = mix(diffuseColor.rgb, scanBronze, clamp(wipeCoreLine * 0.96 + bezelSheen * 0.34, 0.0, 1.0));
  }
}`
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor - oceanGlint * 1.2, 0.20, 1.0);
if (wipeMaskVal > 0.001) {
  roughnessFactor = mix(roughnessFactor, mix(0.64, 0.28, wipeFoilMask), wipeMaskVal);
}
if (wipeCoreLine > 0.001) {
  roughnessFactor = mix(roughnessFactor, 0.22, wipeCoreLine);
}`
      )
      .replace(
        "#include <metalnessmap_fragment>",
        `#include <metalnessmap_fragment>
if (wipeMaskVal > 0.001) {
  metalnessFactor = mix(metalnessFactor, mix(0.16, 0.84, wipeFoilMask), wipeMaskVal);
}
if (wipeCoreLine > 0.001) {
  metalnessFactor = mix(metalnessFactor, 0.90, wipeCoreLine);
}`
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
if (wipeCoreLine > 0.001) {
  totalEmissiveRadiance += vec3(0.44, 0.32, 0.14) * wipeCoreLine * wipeBrush * mix(0.52, 0.84, uThemeDark);
}`
      );
  };

  const globeMesh = new THREE.Mesh(globeGeo, globeMat);
  globeMesh.castShadow = true;
  globeMesh.receiveShadow = true;
  globeMesh.name = "primary_globe";
  root.add(globeMesh);

  // Parallel 4K PBR texture loading
  const [albedoTex, normalTex, roughnessTex, heightTex] = await Promise.all([
    params.albedo_url ? loadTextureAsync(params.albedo_url, true).catch(() => null) : Promise.resolve(null),
    params.normal_url ? loadTextureAsync(params.normal_url, false).catch(() => null) : Promise.resolve(null),
    params.roughness_url ? loadTextureAsync(params.roughness_url, false).catch(() => null) : Promise.resolve(null),
    (params.heightmap_url || params.bump_url)
      ? loadTextureAsync(params.heightmap_url || params.bump_url, false).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (!isDisposed) {
    if (albedoTex) {
      globeMat.map = albedoTex;
      globeMat.color.setHex(0xffffff);
    } else if (params.heightmap_url) {
      try {
        const cartoTex = await buildCartographicTextureFromHeightmap(params.heightmap_url);
        if (!isDisposed && cartoTex) globeMat.map = cartoTex;
      } catch {
        // Retain procedural vellum bundle
      }
    }
    if (normalTex) {
      globeMat.normalMap = normalTex;
      globeMat.normalScale = new THREE.Vector2(normalScaleVal, normalScaleVal);
      globeMat.bumpMap = null;
    } else if (heightTex) {
      globeMat.bumpMap = heightTex;
      globeMat.bumpScale = 0.32;
    }
    if (roughnessTex) {
      globeMat.roughnessMap = roughnessTex;
      globeMat.roughness = 1.0;
    }
    globeMat.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // 1b) Feathered Warm-Parchment / Pale-Bronze Fresnel Atmospheric Limb Glow
  // ---------------------------------------------------------------------------
  const atmoGeo = trackGeo(new THREE.SphereGeometry(radius * 1.055, 64, 48));
  const atmoMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uThemeDark: sharedUniforms.uThemeDark,
      uUnfiltered: sharedUniforms.uUnfiltered,
      uLunar: sharedUniforms.uLunar,
      uArmillary: sharedUniforms.uArmillary,
      uWPhase: sharedUniforms.uWPhase,
      uKeyLightDir: sharedUniforms.uKeyLightDir,
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uThemeDark;
      uniform float uUnfiltered;
      uniform float uLunar;
      uniform float uArmillary;
      uniform float uWPhase;
      uniform vec3 uKeyLightDir;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        float ndotv = clamp(dot(normalize(vWorldNormal), normalize(vViewDir)), 0.0, 1.0);
        float innerFresnel = pow(1.0 - ndotv, 2.7);
        float outerFeather = smoothstep(0.0, 0.32, ndotv);
        float rimBand = innerFresnel * outerFeather * 2.2;

        float sunWrap = clamp(dot(normalize(vWorldNormal), normalize(uKeyLightDir)) * 0.5 + 0.5, 0.0, 1.0);
        vec3 warmGold = vec3(0.92, 0.78, 0.48);
        vec3 paleBronze = vec3(0.76, 0.60, 0.36);
        vec3 silverMist = vec3(0.80, 0.82, 0.86);
        vec3 coolSlate = vec3(0.44, 0.49, 0.54);
        vec3 warmTint = mix(paleBronze, warmGold, 0.45 + 0.35 * uArmillary);
        warmTint = mix(warmTint, silverMist, uLunar * 0.45);
        vec3 baseTint = mix(coolSlate, warmTint, 0.34 + 0.66 * sunWrap);
        baseTint = mix(baseTint, paleBronze, abs(uWPhase) * 0.25);
        float alpha = rimBand * mix(0.22, 0.34, uThemeDark);
        gl_FragColor = vec4(baseTint, clamp(alpha, 0.0, 0.38));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
  }));
  const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
  atmoMesh.name = "atmosphere_fresnel_rim";
  atmoMesh.renderOrder = 2;
  root.add(atmoMesh);

  // ---------------------------------------------------------------------------
  // Calibrated Antique Bronze & Brass Materials (Env-Map-Independent Rich Luster)
  // ---------------------------------------------------------------------------
  const darkOxidizedBronzeMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#5a4a36"),
    emissive: new THREE.Color("#18120a"),
    emissiveIntensity: 0.45,
    roughness: 0.44,
    metalness: 0.52,
    transparent: true,
    opacity: 1.0,
  }));
  const patinatedBronzeMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#886d46"),
    emissive: new THREE.Color("#22190c"),
    emissiveIntensity: 0.42,
    roughness: 0.36,
    metalness: 0.58,
    transparent: true,
    opacity: 1.0,
  }));
  const gildedBrassMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#d4b46c"),
    emissive: new THREE.Color("#33250e"),
    emissiveIntensity: 0.40,
    roughness: 0.26,
    metalness: 0.66,
    transparent: true,
    opacity: 1.0,
  }));
  const galleryDeckMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#483b2c"),
    emissive: new THREE.Color("#140f09"),
    emissiveIntensity: 0.38,
    roughness: 0.58,
    metalness: 0.38,
    transparent: true,
    opacity: 1.0,
  }));

  // ---------------------------------------------------------------------------
  // Shared Sculpted Satellites (2 Matte Cratered Moons — Well-Lit Hero Angles)
  // ---------------------------------------------------------------------------
  const satBundleA = buildCrateredSatelliteBundle("#c48f68", "#5b3a24", 1.7);
  const satBundleB = buildCrateredSatelliteBundle("#cbc3b6", "#5e574e", 6.3);
  const satBundles = [satBundleA, satBundleB];

  // Placed at complementary 3D hero positions so both moons catch key light clearly in Lunar Lattice!
  const defaultSatellites = [
    { radius: radius * 0.145, orbit_radius: radius * 1.62, inclination: 0.32, asc_node: 0.35, phase: 2.15, speed: 0.052 },
    { radius: radius * 0.105, orbit_radius: radius * 1.98, inclination: -0.34, asc_node: 0.55, phase: 0.42, speed: 0.036 },
  ];
  const rawSats = Array.isArray(params.satellites) ? params.satellites : defaultSatellites;
  const satelliteEntries = [];

  for (let idx = 0; idx < rawSats.length; idx++) {
    const s = rawSats[idx] || {};
    const satR = Number.isFinite(Number(s.radius)) ? Number(s.radius) : radius * (idx === 0 ? 0.145 : 0.105);
    const orbR = Number.isFinite(Number(s.orbit_radius)) ? Number(s.orbit_radius) : radius * (1.62 + idx * 0.36);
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
    // Subtle silver-gold moonlight rim in lunar_lattice mode
    // Same reasoning as the cathedral satellites: `idx` never reaches the shader, so it must
    // not partition the program cache (ten identical links per cold boot otherwise).
    satMat.customProgramCacheKey = () => "sculpted_lunar_moon_v5";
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
  //   - Semi-open BackSide Cathedral Rotunda (polished marble/bluestone floor,
  //     12 3D gothic lancet colonnade bays with camera-aware exterior cutaway,
  //     vaulted frescoed dome, gothic tracery oculus & restrained golden god-rays)
  //   - Unobstructed central glowing globe + slender golden equatorial ring + polar spire
  //   - Heavy tiered plinth + fluted bronze column + giant openwork cogwheels & pinions
  //   - Annular upper observation gallery + ultra-fine balustraded spiral ramp & entrance arch
  //   - 2x-span sweeping gothic knife-blade cantilever arms with openwork truss webs,
  //     giant spoked gear elbows, sharp gothic finials & dramatic giant stone planets
  // ---------------------------------------------------------------------------
  const armillaryGroup = new THREE.Group();
  armillaryGroup.name = "cosmology_model_armillary";
  const armillaryRotatingAssembly = new THREE.Group();
  armillaryRotatingAssembly.name = "armillary_rotating_cantilever_assembly";
  const animatedGears = [];
  const rotundaMaterials = [];
  const rotundaBays = [];
  let armillaryLocalLight = null;

  // Cathedral Rotunda spatial constants (scaled cleanly from `radius`)
  const basePlinthY = -radius * 3.25;
  const rotundaFloorR = radius * 5.55; // ~51 units: spacious sunlit cathedral floor for full-height interior framing
  const rotundaCorniceY = radius * 2.85;
  const rotundaWallH = rotundaCorniceY - basePlinthY;
  const rotundaDomeTopY = radius * 6.05;
  const rotundaOculusR = radius * 2.15;

  // Procedural Cathedral Textures (Polished Marble Floor, Sandstone Lancet Wall, Frescoed Dome)
  function buildRotundaFloorTexture() {
    const size = 1024;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d");
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Sunlit warm ivory-gold center transitioning to cool polished bluestone perimeter
    const radGrad = g.createRadialGradient(cx, cy, size * 0.04, cx, cy, size * 0.50);
    radGrad.addColorStop(0.0, "#f2e5c4");
    radGrad.addColorStop(0.28, "#e6d8b8");
    radGrad.addColorStop(0.52, "#c6c4b6");
    radGrad.addColorStop(0.74, "#86969e");
    radGrad.addColorStop(0.92, "#596b76");
    radGrad.addColorStop(1.0, "#43535d");
    g.fillStyle = radGrad;
    g.fillRect(0, 0, size, size);

    // Subtle marble veining & polished stone tonal variation
    for (let i = 0; i < 64; i++) {
      const ang = hash2(i * 3.1, 1.7) * Math.PI * 2;
      const r0 = hash2(i * 2.3, 4.9) * size * 0.44;
      const r1 = r0 + (0.06 + hash2(i * 5.7, 2.1) * 0.14) * size;
      g.strokeStyle = i % 2 === 0 ? "rgba(255, 248, 232, 0.10)" : "rgba(42, 54, 62, 0.08)";
      g.lineWidth = 1.2 + hash2(i, 8.3) * 3.2;
      g.beginPath();
      g.arc(cx, cy, (r0 + r1) * 0.5, ang, ang + 0.35 + hash2(i, 9.1) * 0.55);
      g.stroke();
    }

    // Concentric stone slab rings & radial ashlar seams
    g.strokeStyle = "rgba(48, 56, 62, 0.22)";
    g.lineWidth = 1.6;
    for (const frac of [0.16, 0.28, 0.42, 0.56, 0.72, 0.86, 0.96]) {
      g.beginPath();
      g.arc(cx, cy, size * 0.5 * frac, 0, Math.PI * 2);
      g.stroke();
    }
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * size * 0.14, cy + Math.sin(a) * size * 0.14);
      g.lineTo(cx + Math.cos(a) * size * 0.50, cy + Math.sin(a) * size * 0.50);
      g.stroke();
    }

    // Subtle inlaid astronomical brass arcs & floor astrolabe lines
    g.strokeStyle = "rgba(182, 148, 86, 0.42)";
    g.lineWidth = 2.6;
    for (const frac of [0.34, 0.54, 0.74, 0.91]) {
      g.beginPath();
      g.arc(cx, cy, size * 0.5 * frac, 0, Math.PI * 2);
      g.stroke();
    }

    const tex = trackTex(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAnisotropy;
    return tex;
  }

  function buildRotundaWallTexture() {
    const w = 1024;
    const h = 512;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");

    // Warm sunlit sandstone/limestone vertical gradient
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, "#d8c7a8");
    bg.addColorStop(0.28, "#c8baa2");
    bg.addColorStop(0.68, "#aba297");
    bg.addColorStop(1.0, "#83827e");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    // Subtle horizontal stone ashlar courses
    g.strokeStyle = "rgba(62, 54, 44, 0.12)";
    g.lineWidth = 1.2;
    for (let y = 24; y < h; y += 28) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }

    // 12 tall gothic lancet arch bays matching the 3D colonnade
    const bays = 12;
    const bayW = w / bays;
    for (let i = 0; i < bays; i++) {
      const bx = i * bayW + bayW * 0.5;
      const archW = bayW * 0.54;
      const archBot = h * 0.96;
      const archSpring = h * 0.52;
      const archApex = h * 0.14;

      // Recessed lancet alcove shadow
      const alcGrad = g.createLinearGradient(0, archApex, 0, archBot);
      alcGrad.addColorStop(0.0, "#979288");
      alcGrad.addColorStop(0.55, "#74787a");
      alcGrad.addColorStop(1.0, "#4c545a");
      g.fillStyle = alcGrad;
      g.beginPath();
      g.moveTo(bx - archW * 0.5, archBot);
      g.lineTo(bx - archW * 0.5, archSpring);
      g.quadraticCurveTo(bx - archW * 0.46, archApex + 34, bx, archApex);
      g.quadraticCurveTo(bx + archW * 0.46, archApex + 34, bx + archW * 0.5, archSpring);
      g.lineTo(bx + archW * 0.5, archBot);
      g.closePath();
      g.fill();

      // Inner nested pointed arch molding
      g.strokeStyle = "rgba(232, 218, 192, 0.45)";
      g.lineWidth = 3.0;
      g.stroke();

      // Upper bay blind tracery highlight
      g.strokeStyle = "rgba(74, 64, 52, 0.24)";
      g.lineWidth = 2.0;
      g.beginPath();
      g.moveTo(bx - archW * 0.34, archBot);
      g.lineTo(bx - archW * 0.34, archSpring + 10);
      g.quadraticCurveTo(bx - archW * 0.30, archApex + 52, bx, archApex + 24);
      g.quadraticCurveTo(bx + archW * 0.30, archApex + 52, bx + archW * 0.34, archSpring + 10);
      g.lineTo(bx + archW * 0.34, archBot);
      g.stroke();
    }

    // Upper architectural cornice frieze band
    g.fillStyle = "rgba(235, 222, 196, 0.42)";
    g.fillRect(0, 0, w, 26);
    g.fillStyle = "rgba(86, 72, 54, 0.34)";
    g.fillRect(0, 26, w, 8);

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

    // Warm sunlit ochre-ivory vaulted stone gradient (brighter toward oculus top)
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, "#f2e5c6");
    bg.addColorStop(0.32, "#dfc9a2");
    bg.addColorStop(0.72, "#c6b08c");
    bg.addColorStop(1.0, "#a9987c");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    // Subtle vaulted stone courses & coffer bands
    g.strokeStyle = "rgba(104, 86, 62, 0.22)";
    g.lineWidth = 3.0;
    for (const yf of [0.16, 0.36, 0.62, 0.86]) {
      g.beginPath();
      g.moveTo(0, h * yf);
      g.lineTo(w, h * yf);
      g.stroke();
    }

    // 12 radial vault bays with painted celadon-slate astronomical fresco medallions
    const bays = 12;
    const bayW = w / bays;
    for (let i = 0; i < bays; i++) {
      const bx = i * bayW;
      // Radial rib shadow line
      g.fillStyle = "rgba(128, 108, 82, 0.36)";
      g.fillRect(bx - 3, 0, 6, h);

      // Decorative frescoed medallion in the middle coffer of each vault bay
      const mx = bx + bayW * 0.5;
      const my = h * 0.50;
      const mr = bayW * 0.28;

      g.fillStyle = "rgba(176, 184, 168, 0.62)";
      g.beginPath();
      g.arc(mx, my, mr, 0, Math.PI * 2);
      g.fill();

      g.strokeStyle = "rgba(102, 92, 74, 0.45)";
      g.lineWidth = 2.6;
      g.stroke();

      g.strokeStyle = "rgba(86, 98, 88, 0.48)";
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(mx, my, mr * 0.68, 0, Math.PI * 2);
      g.stroke();

      // Abstract geometric astronomical emblem inside each medallion
      g.beginPath();
      g.moveTo(mx - mr * 0.42, my);
      g.lineTo(mx + mr * 0.42, my);
      g.moveTo(mx, my - mr * 0.42);
      g.lineTo(mx, my + mr * 0.42);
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
    // 0: Hero Upper-Right Colossal Giant (1.35x central globe!) — sunlit blue-slate & warm-ochre marble + double bronze ring + companion
    { az: 0.44, dist: radius * 2.96, y: radius * 2.58, pRad: radius * 1.35, hexL: "#e2eceb", hexM: "#9fb5b8", hexD: "#5a6e73", hasDoubleRing: true, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.24, elbowLift: 0.24, hasCompanion: true, speed: 0.008 },
    // 1: Hero Upper-Left Giant (0.95x central globe!) — luminous pale-sage weathered limestone + crescent cradle & pointer finial
    { az: 2.62, dist: radius * 3.04, y: radius * 2.22, pRad: radius * 0.95, hexL: "#efeee0", hexM: "#bcc3b3", hexD: "#747d6e", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.28, elbowLift: 0.90, hasPointerFinial: true, speed: 0.008 },
    // 2: Mid-Right Cracked Alabaster/Marble Sphere (0.68x) cradled in sweeping winged gothic crescent arm
    { az: 0.06, dist: radius * 2.68, y: -radius * 0.22, pRad: radius * 0.68, hexL: "#ede7db", hexM: "#bbb2a3", hexD: "#6c6358", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.38, elbowLift: -0.26, hasWingSpurs: true, speed: 0.008 },
    // 3: Mid-Left Weathered Ivory Stone Sphere (0.62x) with slender tilted single bronze ring
    { az: 3.00, dist: radius * 2.64, y: -radius * 0.08, pRad: radius * 0.62, hexL: "#e8e0d1", hexM: "#b6aa97", hexD: "#685e50", hasDoubleRing: false, hasSingleRing: true, hasArm: true, armRootY: -radius * 1.32, elbowLift: -0.14, speed: 0.008 },
    // 4: High-Rear-Center Weathered Pale-Sage Sphere (0.50x) framed directly beneath the gothic oculus
    { az: -1.58, dist: radius * 1.76, y: radius * 2.62, pRad: radius * 0.50, hexL: "#dce1d6", hexM: "#9ea79b", hexD: "#5b635a", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.18, elbowLift: 1.10, speed: 0.008 },
    // 5: Rear-Right Mid-High Oxidized Sandstone Sphere (0.64x)
    { az: -0.94, dist: radius * 3.05, y: radius * 1.12, pRad: radius * 0.64, hexL: "#e2cfb5", hexM: "#ac9273", hexD: "#64513c", hasDoubleRing: false, hasSingleRing: true, hasArm: true, armRootY: -radius * 1.28, elbowLift: 0.48, speed: 0.008 },
    // 6: Rear-Left Mid-Low Slate-Marble Sphere (0.54x)
    { az: -2.28, dist: radius * 2.96, y: radius * 0.38, pRad: radius * 0.54, hexL: "#d2d9de", hexM: "#919da6", hexD: "#545f67", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.34, elbowLift: 0.16, speed: 0.008 },
    // 7: Inner-Left Small Warm Limestone Companion tucked near the central golden equatorial ring
    { az: 2.34, dist: radius * 1.66, y: -radius * 0.20, pRad: radius * 0.24, hexL: "#ebe1ca", hexM: "#baa88b", hexD: "#6f614c", hasDoubleRing: false, hasSingleRing: false, hasArm: false, armRootY: -radius * 1.15, elbowLift: 0.0, speed: 0.008 },
  ];

  // Sleek Mathematically Pure Hyperbolic Fresnel Edge-Unfolding Veil Shader (Unfiltered Planes)
  function createHyperbolicVeilMaterial(baseColor) {
    return trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uUnfiltered: sharedUniforms.uUnfiltered,
        uThemeDark: sharedUniforms.uThemeDark,
        uOceanTime: sharedUniforms.uOceanTime,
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
          // Pure smooth asymptotic hyperbolic limb expansion (zero lumpy sine wobble)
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
        uniform vec3 uBaseColor;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          float vis = smoothstep(0.12, 0.88, uUnfiltered);
          if (vis < 0.005) discard;
          float ndotv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0);
          // Smooth outer feather so there is zero hard bubble edge
          float outerFade = smoothstep(0.02, 0.26, ndotv);
          float fresnel = pow(1.0 - ndotv, 2.4) * outerFade;
          float hypCoord = atanh(clamp(1.0 - ndotv, 0.0, 0.94));
          // Razor-fine hyperbolic foliation lines
          float contour = exp(-pow(abs(fract(hypCoord * 2.6 - uOceanTime * 0.07) - 0.5) / 0.055, 2.0));
          vec3 goldEtch = mix(vec3(0.56, 0.42, 0.20), vec3(0.92, 0.80, 0.54), uThemeDark);
          vec3 tint = mix(uBaseColor, goldEtch, 0.62 + 0.34 * contour);
          float alpha = vis * fresnel * (0.34 + 0.66 * contour) * mix(0.74, 0.92, uThemeDark);
          gl_FragColor = vec4(tint, clamp(alpha, 0.0, 0.72));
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
      bumpScale: 0.34,
      roughness: 0.84,
      metalness: 0.06,
      emissive: new THREE.Color(sp.hexM),
      emissiveIntensity: 0.30,
      transparent: true,
      opacity: 1.0,
    }));
    pMat.customProgramCacheKey = () => "outer_planet_hyperbolic_core_v5";
    pMat.onBeforeCompile = (shader) => {
      shader.uniforms.uUnfiltered = sharedUniforms.uUnfiltered;
      shader.uniforms.uThemeDark = sharedUniforms.uThemeDark;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vPlanetWNormal;\nvarying vec3 vPlanetWPos;`)
        .replace("#include <project_vertex>", `#include <project_vertex>\nvPlanetWNormal = normalize(mat3(modelMatrix) * objectNormal);\nvPlanetWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform float uUnfiltered;\nuniform float uThemeDark;\nvarying vec3 vPlanetWNormal;\nvarying vec3 vPlanetWPos;`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
if (uUnfiltered > 0.01) {
  vec3 vDir = normalize(cameraPosition - vPlanetWPos);
  float rim = pow(1.0 - clamp(abs(dot(normalize(vPlanetWNormal), vDir)), 0.0, 1.0), 2.3);
  totalEmissiveRadiance += vec3(0.62, 0.48, 0.24) * rim * uUnfiltered * mix(0.42, 0.85, uThemeDark);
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
  if (showOrrery) {
    // 1.0) Semi-Open Cathedral Rotunda (Polished Marble Floor + BackSide Lancet Wall + Vaulted Dome + Oculus + God-Rays)
    const rotundaGroup = new THREE.Group();
    rotundaGroup.name = "armillary_cathedral_rotunda";

    const floorTex = buildRotundaFloorTexture();
    const wallTex = buildRotundaWallTexture();
    const domeTex = buildRotundaDomeTexture();

    const rotundaFloorMat = trackMat(new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.28,
      metalness: 0.16,
      emissive: new THREE.Color("#2e271d"),
      emissiveIntensity: 0.36,
      transparent: true,
      opacity: 1.0,
      side: THREE.FrontSide,
    }));
    const rotundaWallMat = trackMat(new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: 0.84,
      metalness: 0.04,
      emissive: new THREE.Color("#3a3228"),
      emissiveIntensity: 0.42,
      transparent: true,
      opacity: 1.0,
      side: THREE.BackSide,
    }));
    const rotundaDomeMat = trackMat(new THREE.MeshStandardMaterial({
      map: domeTex,
      roughness: 0.82,
      metalness: 0.04,
      emissive: new THREE.Color("#483c2c"),
      emissiveIntensity: 0.46,
      transparent: true,
      opacity: 1.0,
      side: THREE.BackSide,
    }));
    const rotundaStoneMat = trackMat(new THREE.MeshStandardMaterial({
      color: new THREE.Color("#c8bba4"),
      roughness: 0.78,
      metalness: 0.06,
      emissive: new THREE.Color("#362e23"),
      emissiveIntensity: 0.36,
      transparent: true,
      opacity: 1.0,
    }));
    const rotundaOculusSkyMat = trackMat(new THREE.MeshBasicMaterial({
      color: new THREE.Color("#dcecf2"),
      transparent: true,
      opacity: 0.92,
      side: THREE.BackSide,
      depthWrite: false,
    }));
    rotundaMaterials.push(rotundaFloorMat, rotundaWallMat, rotundaDomeMat, rotundaStoneMat, rotundaOculusSkyMat);

    // Wide Polished Marble & Bluestone Circular Floor (radius ~44.2)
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

    // BackSide Cylindrical Rotunda Wall (auto-culls near side when camera orbits outside!)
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

    // Molded Stone Oculus Rim Ring (cornice arcs are placed per-bay for clean exterior camera cutaway)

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

      // Engaged gothic pilaster column + plinth + capital
      const col = new THREE.Mesh(pilasterGeo, rotundaStoneMat);
      col.position.set(c * archRad, basePlinthY + rotundaWallH * 0.5, s * archRad);
      bayGrp.add(col);

      const plinth = new THREE.Mesh(plinthGeo, rotundaStoneMat);
      plinth.position.set(c * archRad, basePlinthY + 1.1, s * archRad);
      bayGrp.add(plinth);

      const cap = new THREE.Mesh(capGeo, rotundaStoneMat);
      cap.position.set(c * archRad, rotundaCorniceY - 0.9, s * archRad);
      bayGrp.add(cap);

      // Tall Smooth Ogival Pointed Gothic Lancet Arch Frame (left & right arcs meeting at sharp apex)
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

      // Vaulted Stone Dome Rib sweeping seamlessly from cornice ring up to the Oculus rim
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

      // Per-bay molded stone cornice arc (automatically hides with bay in exterior cutaway!)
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

    // Restrained Volumetric Golden God-Ray Cones descending from the Oculus onto the Central Globe
    const godRayMat = trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uArmillary: sharedUniforms.uArmillary,
        uThemeDark: sharedUniforms.uThemeDark,
        uOceanTime: sharedUniforms.uOceanTime,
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
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          float vis = smoothstep(0.08, 0.90, uArmillary);
          if (vis < 0.005) discard;
          // Ultra-soft edge falloff so cones have zero hard edges
          float edgeSoft = pow(clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0), 2.15);
          // Smooth vertical fade at both top (oculus) and bottom (floor)
          float vFade = smoothstep(0.0, 0.26, vUv.y) * smoothstep(1.0, 0.62, vUv.y);
          float shimmer = 0.92 + 0.08 * sin(vUv.x * 18.85 + uOceanTime * 0.25);
          vec3 goldShaft = mix(vec3(1.0, 0.94, 0.76), vec3(0.98, 0.84, 0.52), uThemeDark);
          float alpha = vis * edgeSoft * vFade * shimmer * mix(0.18, 0.16, uThemeDark);
          gl_FragColor = vec4(goldShaft, clamp(alpha, 0.0, 0.22));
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

    // Warm Cathedral Skylight PointLight illuminating the central golden globe & giant bronze arms
    armillaryLocalLight = new THREE.PointLight("#ffe2ab", 1.35, radius * 14.0, 1.3);
    armillaryLocalLight.position.set(radius * 0.9, radius * 3.4, radius * 1.1);
    rotundaGroup.add(armillaryLocalLight);

    armillaryGroup.add(rotundaGroup);

    // 1a) Single Razor-Slender Golden Equatorial Ring around Central Globe (unobstructed!)
    const centralEqRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(radius * 1.72, 0.055, 12, 144)),
      gildedBrassMat
    );
    centralEqRing.rotation.set(Math.PI / 2, 0, 0.05);
    armillaryGroup.add(centralEqRing);

    // Delicate turned-brass polar spire & 3 stacked graduated discs above north pole
    const spireGroup = new THREE.Group();
    const spireShaft = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.035, 0.095, radius * 1.05, 12)),
      gildedBrassMat
    );
    spireShaft.position.y = radius * 1.56;
    spireGroup.add(spireShaft);

    const discSpecs = [
      { y: radius * 1.20, r: 0.54, h: 0.09 },
      { y: radius * 1.31, r: 0.40, h: 0.08 },
      { y: radius * 1.41, r: 0.28, h: 0.07 },
    ];
    for (const ds of discSpecs) {
      const disc = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(ds.r, ds.r * 1.08, ds.h, 24)), patinatedBronzeMat);
      disc.position.y = ds.y;
      spireGroup.add(disc);
    }
    const spireNeedle = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.11, radius * 0.56, 10)), gildedBrassMat);
    spireNeedle.position.y = radius * 2.30;
    spireGroup.add(spireNeedle);
    armillaryGroup.add(spireGroup);

    // 1b) Heavy Fluted Central Dark-Bronze Pedestal Column & Tiered Stone-Bronze Plinth
    const colProfile = [
      new THREE.Vector2(0.01, basePlinthY),
      new THREE.Vector2(radius * 1.25, basePlinthY),
      new THREE.Vector2(radius * 1.12, basePlinthY + radius * 0.22),
      new THREE.Vector2(radius * 0.88, basePlinthY + radius * 0.44),
      new THREE.Vector2(radius * 0.58, -radius * 2.52),
      new THREE.Vector2(radius * 0.44, -radius * 1.98),
      new THREE.Vector2(radius * 0.56, -radius * 1.56),
      new THREE.Vector2(radius * 0.42, -radius * 1.32),
      new THREE.Vector2(radius * 0.50, -radius * 1.12),
      new THREE.Vector2(radius * 0.24, -radius * 1.01),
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
        new THREE.Vector3(Math.cos(a) * radius * 0.62, -radius * 1.48, Math.sin(a) * radius * 0.62),
        new THREE.Vector3(Math.cos(a) * radius * 0.38, -radius * 1.06, Math.sin(a) * radius * 0.38),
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

    // Towering vertical spoked main gears + meshing secondary pinions (40m monumental clockwork scale!)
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

    // 1d) Cantilevered Annular Observation Gallery Platform + Fine Balustrade + Colonnaded Helical Ramp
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

    // Fine closely-spaced balustrade around the upper observation gallery (key 40m human-scale cue!)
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

    // Sweeping Slender Helical Observation Ramp with Dense Fine Balusters & Gothic Entrance Arch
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

      // Tall slender gothic colonnade pillars supporting the spiral ramp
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

      // Closely-spaced ultra-fine railing balusters (every segment on outer edge, every 2nd on inner)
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

      // Sweeping cathedral flying-buttress shoulder & wide arched gothic elbow
      const midDist = sp.dist * 0.64;
      const elbowY = sp.armRootY * 0.16 + sp.y * 0.78 + radius * sp.elbowLift * 0.42;
      const pShoulder = new THREE.Vector3(
        c * radius * 1.38 + tx * radius * 0.26 * sideSign,
        sp.armRootY + radius * 0.78,
        s * radius * 1.38 + tz * radius * 0.26 * sideSign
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

      const armBeam = new THREE.Mesh(
        buildTaperedGothicBeam(
          armCurve,
          (u) => {
            const rootThick = 0.38 * (1.0 - u * 0.68);
            const elbowFlare = 0.34 * Math.exp(-Math.pow((u - 0.50) / 0.15, 2.0));
            return Math.max(0.14, (rootThick + elbowFlare + 0.08) * armScale);
          },
          64,
          8
        ),
        darkOxidizedBronzeMat
      );
      armBeam.castShadow = true;
      armillaryRotatingAssembly.add(armBeam);

      // Openwork Gothic Truss Lower Chord + Cross-Web Struts (architectural cutouts!)
      const pStrutMid = new THREE.Vector3(
        (pShoulder.x + pElbow.x) * 0.5,
        (pShoulder.y + pElbow.y) * 0.5 - radius * 0.42,
        (pShoulder.z + pElbow.z) * 0.5
      );
      const trussCurve = new THREE.CatmullRomCurve3([pRoot, pStrutMid, pElbow]);
      const trussMesh = new THREE.Mesh(
        buildTaperedGothicBeam(trussCurve, (u) => (0.18 + 0.10 * Math.sin(u * Math.PI)) * armScale, 32, 6),
        patinatedBronzeMat
      );
      armillaryRotatingAssembly.add(trussMesh);

      // 3 Diagonal Gothic Web Cross-Ribs linking main blade to lower truss chord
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

      // Burnished gilded-brass dorsal ridge highlight running along the gothic knife-blade crest
      const brassCrest = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(armCurve, 52, 0.085 * armScale, 6, false)),
        gildedBrassMat
      );
      brassCrest.position.y += 0.22 * armScale;
      armillaryRotatingAssembly.add(brassCrest);

      // Giant Spoked Mechanical Gear Elbow Joint oriented prominently in silhouette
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

      // Long Razor-Sharp Gothic Downward Finial Cusp beneath the elbow
      const spurH = radius * 0.72 * armScale;
      const elbowSpur = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.34 * armScale, spurH, 4)),
        darkOxidizedBronzeMat
      );
      elbowSpur.position.set(pElbow.x, pElbow.y - spurH * 0.48, pElbow.z);
      elbowSpur.rotation.x = Math.PI;
      elbowSpur.rotation.y = sp.az;
      armillaryRotatingAssembly.add(elbowSpur);

      // Sculpted Crescent Cradle Yoke cupping the giant planet from beneath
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
      varying vec3 vWorldPos;
      varying vec3 vLocalDir;
      void main() {
        if (uLunar < 0.005) discard;
        vec3 vDir = normalize(cameraPosition - vWorldPos);
        // Delicate rim-concentrated silk-metal filigree (zero center clutter!)
        float limb = pow(1.0 - clamp(abs(dot(normalize(vLocalDir), vDir)), 0.0, 1.0), 1.65);
        float shimmer = 0.80 + 0.20 * sin(vLocalDir.y * 9.0 + vLocalDir.x * 7.0 + uOceanTime * 0.65);
        vec3 silverGoldLight = vec3(0.42, 0.38, 0.30);
        vec3 silverGoldDark = vec3(0.90, 0.86, 0.74);
        vec3 col = mix(silverGoldLight, silverGoldDark, uThemeDark);
        float alpha = uLunar * (0.08 + 0.54 * limb) * shimmer * mix(0.68, 0.86, uThemeDark);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.78));
      }
    `,
    transparent: true,
    depthWrite: false,
  }));

  // Fine high-subdivision spherical geodesic silk-net (subdivision 3 -> truly spherical, zero chunky polygons!)
  const geoFineIco = trackGeo(new THREE.IcosahedronGeometry(radius * 1.46, 3));
  const innerLatticeMesh = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(geoFineIco)), latticeLineMat);
  innerLatticeMesh.renderOrder = 3;
  lunarGroup.add(innerLatticeMesh);

  // Smooth great-circle astrolabe filigree rings (6 intersecting oblique spherical meridians at radius * 2.15)
  const outerLatticeGroup = new THREE.Group();
  const greatCircleGeo = trackGeo(new THREE.TorusGeometry(radius * 2.16, 0.014, 6, 160));
  const lunarFiligreeRingMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uLunar: sharedUniforms.uLunar,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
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
      varying vec2 vUv;
      void main() {
        if (uLunar < 0.005) discard;
        float pulse = 0.62 + 0.38 * sin(vUv.x * 50.265 - uOceanTime * 1.0);
        vec3 col = mix(vec3(0.46, 0.41, 0.32), vec3(0.92, 0.88, 0.76), uThemeDark);
        gl_FragColor = vec4(col, uLunar * pulse * mix(0.55, 0.78, uThemeDark));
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

  // Delicate luminous silver-gold nodal beads along the outer spherical intersections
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
      void main() {
        if (uLunar < 0.005) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float d = length(p);
        if (d > 1.0) discard;
        float core = exp(-d * d * 5.2);
        vec3 col = mix(vec3(0.48, 0.42, 0.28), vec3(0.96, 0.92, 0.78), uThemeDark);
        gl_FragColor = vec4(col, uLunar * core * mix(0.76, 0.92, uThemeDark));
      }
    `,
    transparent: true,
    depthWrite: false,
  }));
  const latticeNodesPoints = new THREE.Points(latticeNodesGeo, latticeNodesMat);
  latticeNodesPoints.renderOrder = 4;
  lunarGroup.add(latticeNodesPoints);

  // Twin-Moon Silver-Gold Orbital Filaments & Graceful Curved Catenary Weave Strands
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

    // 10 smooth curved catenary silk arcs weaving between the lunar orbit and the central globe shell
    for (let k = 0; k < 10; k++) {
      const a0 = (k / 10) * Math.PI * 2;
      const a1 = a0 + 0.36;
      const pOut = new THREE.Vector3(Math.cos(a0) * sat.orbitRadius, 0, Math.sin(a0) * sat.orbitRadius);
      const pMid = new THREE.Vector3(
        Math.cos(a0 + 0.18) * (sat.orbitRadius * 0.78),
        radius * 0.32 * (k % 2 === 0 ? 1 : -1),
        Math.sin(a0 + 0.18) * (sat.orbitRadius * 0.78)
      );
      const pIn = new THREE.Vector3(Math.cos(a1) * radius * 1.15, 0, Math.sin(a1) * radius * 1.15);
      const cCurve = new THREE.QuadraticBezierCurve3(pOut, pMid, pIn);
      const cPts = cCurve.getPoints(18);
      const cLine = new THREE.Line(trackGeo(new THREE.BufferGeometry().setFromPoints(cPts)), latticeLineMat);
      orbGroup.add(cLine);
    }
    lunarGroup.add(orbGroup);
  }

  // Subtle Faint Tilted Dark-Moon Eclipse Ring (refined hairline silver corona + diamond glint)
  const eclipseRingMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uLunar: sharedUniforms.uLunar,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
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
      varying vec2 vUv;
      void main() {
        if (uLunar < 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float ang = atan(p.y, p.x);

        float ringDist = abs(r - 0.84);
        float umbraBand = exp(-pow(ringDist / 0.042, 2.0));
        float innerCorona = exp(-pow((r - 0.795) / 0.006, 2.0));
        float outerCorona = exp(-pow((r - 0.885) / 0.007, 2.0));
        float glintAng = cos(ang - uOceanTime * 0.14 - 0.75);
        float diamondGlint = pow(clamp(glintAng, 0.0, 1.0), 22.0) * exp(-pow((r - 0.885) / 0.018, 2.0));

        vec3 umbraCol = mix(vec3(0.14, 0.13, 0.16), vec3(0.018, 0.020, 0.032), uThemeDark);
        vec3 silverRim = mix(vec3(0.52, 0.48, 0.38), vec3(0.92, 0.90, 0.82), uThemeDark);
        vec3 col = mix(umbraCol, silverRim, clamp((innerCorona + outerCorona) * 0.85 + diamondGlint * 1.4, 0.0, 1.0));
        float alpha = uLunar * clamp(umbraBand * 0.36 + (innerCorona + outerCorona) * 0.46 + diamondGlint * 0.82, 0.0, 0.78);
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

  // Sparse Warm-Silver Starfield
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
      varying float vPhase;
      void main() {
        if (uLunar < 0.005) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float d = length(p);
        if (d > 1.0) discard;
        float core = exp(-d * d * 7.0);
        float twinkle = 0.78 + 0.22 * sin(uOceanTime * 0.8 + vPhase);
        vec3 col = mix(vec3(0.45, 0.42, 0.36), vec3(0.92, 0.90, 0.84), uThemeDark);
        gl_FragColor = vec4(col, uLunar * twinkle * core * mix(0.62, 0.88, uThemeDark));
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
      uniform vec3 uKeyLightDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        if (uCyclic < 0.005) discard;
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
        gl_FragColor = vec4(col, uCyclic * 0.96);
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
      uniform vec3 uKeyLightDir;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        if (uCyclic < 0.005) discard;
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
        gl_FragColor = vec4(col, uCyclic * 0.92);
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

  // Unobstructed High-Latitude Etched Gold-Leaf & Translucent Ivory Star-Bridge Arch
  const bridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(radius * 0.48, radius * 0.82, radius * 0.28),
    new THREE.Vector3(radius * 0.96, radius * 1.56, radius * 0.54),
    new THREE.Vector3(radius * 1.72, radius * 1.94, radius * 0.88),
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
      varying vec2 vUv;
      void main() {
        if (uCyclic < 0.005) discard;
        float across = abs(vUv.y - 0.5) * 2.0;
        float edgeGold = smoothstep(0.72, 0.90, across);
        float spine = 1.0 - smoothstep(0.0, 0.14, across);
        float stepCoord = vUv.x * 48.0 - uOceanTime * 0.35;
        float steps = (1.0 - smoothstep(0.0, 0.18, abs(fract(stepCoord) - 0.5))) * (1.0 - edgeGold) * 0.52;
        float endFade = smoothstep(0.0, 0.05, vUv.x) * (1.0 - smoothstep(0.93, 1.0, vUv.x));

        vec3 ivory = mix(vec3(0.88, 0.83, 0.72), vec3(0.96, 0.93, 0.86), uThemeDark);
        vec3 goldLeaf = mix(vec3(0.64, 0.48, 0.22), vec3(0.95, 0.80, 0.46), uThemeDark);
        vec3 col = mix(ivory, goldLeaf, clamp(edgeGold * 0.92 + steps * 0.78 + spine * 0.48, 0.0, 1.0));
        float alpha = uCyclic * endFade * (0.48 + 0.48 * max(edgeGold, steps * 0.82 + spine * 0.52)) * mix(0.88, 0.95, uThemeDark);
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
      varying vec2 vUv;
      void main() {
        if (uCyclic < 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float core = exp(-r * r * 6.8);
        float ring1 = exp(-pow((r - 0.44) / 0.018, 2.0)) * 0.88;
        float ring2 = exp(-pow((r - 0.72) / 0.014, 2.0)) * 0.58;
        float ring3 = exp(-pow((r - 0.90) / 0.010, 2.0)) * 0.32;
        vec3 ivory = mix(vec3(0.86, 0.78, 0.60), vec3(0.98, 0.95, 0.86), uThemeDark);
        vec3 gold = mix(vec3(0.56, 0.42, 0.18), vec3(0.90, 0.74, 0.42), uThemeDark);
        vec3 col = mix(gold, ivory, core);
        float alpha = uCyclic * clamp(core * 0.70 + ring1 + ring2 + ring3, 0.0, 0.88) * mix(0.75, 0.92, uThemeDark);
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
      uniform vec3 uKeyLightDir;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        float vis = smoothstep(0.08, 0.88, uUnfiltered);
        if (vis < 0.005) discard;

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(vViewDir);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        // Deep velvet-obsidian event horizon core
        float horizonCore = smoothstep(0.24, 0.54, ndotv);
        // Razor-sharp asymmetric optical Einstein-ring caustic (brighter on directional crescent)
        float asym = 0.42 + 0.58 * clamp(dot(N, normalize(uKeyLightDir)) * 0.5 + 0.5, 0.0, 1.0);
        float photonRing = exp(-pow((ndotv - 0.28) / 0.045, 2.0)) * asym;
        float outerShear = pow(1.0 - ndotv, 3.8) * smoothstep(0.0, 0.14, ndotv) * (0.55 + 0.45 * asym);

        vec3 voidBlack = mix(vec3(0.028, 0.030, 0.042), vec3(0.005, 0.007, 0.012), uThemeDark);
        vec3 lensGold = mix(vec3(0.56, 0.42, 0.20), vec3(0.90, 0.74, 0.42), uThemeDark);
        vec3 lensSlate = mix(vec3(0.26, 0.30, 0.38), vec3(0.38, 0.45, 0.58), uThemeDark);

        vec3 rimCol = mix(lensSlate, lensGold, 0.55 * asym + 0.25);
        vec3 col = mix(voidBlack, rimCol, clamp(photonRing * 0.92 + outerShear * 0.55, 0.0, 1.0));
        float alpha = vis * clamp(horizonCore * 0.96 + photonRing * 0.88 + outerShear * 0.48, 0.0, 0.98);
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
      varying vec2 vUv;
      void main() {
        float vis = smoothstep(0.10, 0.90, uUnfiltered);
        if (vis < 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || r < 0.40) discard;
        float ang = atan(p.y, p.x);
        // Ultra-fine asymmetric gravitational caustic arcs (no thick cartoon ring)
        float causticA = exp(-pow((r - 0.58) / 0.014, 2.0));
        float causticB = exp(-pow((r - 0.76) / 0.010, 2.0)) * 0.45;
        float arcMod = 0.28 + 0.72 * pow(0.5 + 0.5 * cos(ang - 0.85 - uOceanTime * 0.16), 2.2);
        vec3 col = mix(vec3(0.48, 0.37, 0.20), vec3(0.86, 0.72, 0.44), uThemeDark);
        float alpha = vis * (causticA + causticB) * arcMod * mix(0.48, 0.66, uThemeDark);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.68));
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
      varying float vPhase;
      void main() {
        float vis = smoothstep(0.12, 0.88, uUnfiltered);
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

  // Fine Copperplate-Engraved Radiant Aperture (delicate needle rays & soft luminous iris)
  const radiantApertureMat = trackMat(new THREE.ShaderMaterial({
    uniforms: {
      uUnfiltered: sharedUniforms.uUnfiltered,
      uThemeDark: sharedUniforms.uThemeDark,
      uOceanTime: sharedUniforms.uOceanTime,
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
      varying vec2 vUv;
      void main() {
        float vis = smoothstep(0.12, 0.88, uUnfiltered);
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
      uniform float uSideView;
      uniform float uThemeDark;
      varying vec2 vUv;
      void main() {
        float modeW = smoothstep(0.14, 0.90, uUnfiltered);
        float sideBoost = mix(0.06, 1.0, pow(uSideView, 1.25));
        float vis = modeW * sideBoost;
        if (vis < 0.005) discard;

        float across = abs(vUv.x - 0.5) * 2.0;
        float yNorm = abs(vUv.y - 0.5) * 2.0;
        float endFade = 1.0 - smoothstep(0.84, 1.0, yNorm);

        float hair = exp(-pow(across / 0.032, 2.0));
        float glow = exp(-pow(across / 0.14, 2.0)) * 0.22;
        float ticks = (1.0 - smoothstep(0.0, 0.08, abs(fract(vUv.y * 28.0) - 0.5))) * exp(-pow(across / 0.20, 2.0)) * 0.28;

        vec3 col = mix(vec3(0.58, 0.45, 0.22), vec3(0.96, 0.88, 0.68), uThemeDark);
        float alpha = vis * endFade * clamp(hair * 0.92 + glow + ticks, 0.0, 0.90);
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
  // Perspective & Dual-Theme Visual Synchronization
  // ---------------------------------------------------------------------------
  function applyPerspectiveVisuals() {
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

    // 1) Monumental Gothic Orrery dual-theme bronze/brass calibration
    const armOpacity = THREE.MathUtils.smoothstep(wArm, 0.04, 0.92);
    darkOxidizedBronzeMat.color.set(isDark ? "#705c43" : "#5e4e39");
    patinatedBronzeMat.color.set(isDark ? "#a48656" : "#866b43");
    gildedBrassMat.color.set(isDark ? "#ebd088" : "#d0aa5c");
    galleryDeckMat.color.set(isDark ? "#62523d" : "#524432");

    darkOxidizedBronzeMat.opacity = armOpacity;
    patinatedBronzeMat.opacity = armOpacity;
    gildedBrassMat.opacity = armOpacity;
    galleryDeckMat.opacity = armOpacity;

    const armDepthWrite = armOpacity > 0.85;
    darkOxidizedBronzeMat.depthWrite = armDepthWrite;
    patinatedBronzeMat.depthWrite = armDepthWrite;
    gildedBrassMat.depthWrite = armDepthWrite;
    galleryDeckMat.depthWrite = armDepthWrite;

    const armVisible = armOpacity > 0.012;
    if (showOrrery) {
      armillaryGroup.visible = armVisible;
    }
    for (const rm of rotundaMaterials) {
      const baseOp = rm.isMeshBasicMaterial ? 0.92 : 1.0;
      rm.opacity = armOpacity * baseOp;
      if (!rm.isMeshBasicMaterial) {
        rm.depthWrite = armDepthWrite;
      }
    }
    if (armillaryLocalLight) {
      armillaryLocalLight.intensity = wArm * (isDark ? 1.65 : 1.30);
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
    const satOpacity = THREE.MathUtils.smoothstep(satVisWeight, 0.04, 0.85);
    for (const sat of satelliteEntries) {
      sat.mesh.scale.setScalar(satScale);
      sat.mat.opacity = satOpacity;
      sat.mat.depthWrite = satOpacity > 0.85;
      sat.mesh.visible = satOpacity > 0.015;
    }

    // 3) Outer 8 Weathered Stone Planets: ONLY in Armillary & Unfiltered Planes (zero occlusion in Lunar/Cyclic!)
    const planetVisWeight = Math.max(wArm, wUnf);
    const planetOpacity = THREE.MathUtils.smoothstep(planetVisWeight, 0.04, 0.85);
    for (const op of outerPlanetEntries) {
      op.mat.opacity = planetOpacity;
      op.mat.depthWrite = planetOpacity > 0.85;
      op.mesh.visible = planetOpacity > 0.015;
      op.veil.visible = wUnf > 0.10;
      // Keep dramatic cathedral-scale giants in Armillary, while normalizing them cleanly in Unfiltered Planes
      const unfScale = Math.min(1.0, (radius * 0.30) / Math.max(op.pRad, 0.01));
      const targetScale = 1.0 + wUnf * (unfScale - 1.0);
      op.mesh.scale.setScalar(targetScale);
      op.veil.scale.setScalar(targetScale);
      const posFactor = 1.0 - wUnf * 0.26;
      op.holder.position.set(op.basePos.x * posFactor, op.basePos.y * posFactor, op.basePos.z * posFactor);
    }

    // 4) Model-specific groups
    lunarGroup.visible = wLun > 0.01;
    cyclicGroup.visible = wCyc > 0.01;
    unfilteredGroup.visible = wUnf > 0.01;
  }

  // ---------------------------------------------------------------------------
  // Public Plugin Hooks (Backward-Compatible Mode Mapping)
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
      applyPerspectiveVisuals();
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

  function setWPhase(w) {
    const num = Number(w);
    const clamped = Number.isFinite(num) ? Math.max(-1.0, Math.min(1.0, num)) : 0.0;
    currentWPhase = clamped;
    sharedUniforms.uWPhase.value = clamped;
  }

  function getWPhase() {
    return currentWPhase;
  }

  function setTimeFlow(velocity, currentTime) {
    if (velocity !== undefined && velocity !== null && Number.isFinite(Number(velocity))) {
      timeFlowVelocity = Number(velocity);
      sharedUniforms.uTimeVelocity.value = timeFlowVelocity;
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

  function setTheme(theme) {
    currentTheme = theme === "dark" ? "dark" : "light";
    sharedUniforms.uThemeDark.value = currentTheme === "dark" ? 1.0 : 0.0;
    applyPerspectiveVisuals();
  }

  const _camLocalDir = new THREE.Vector3();
  const _rootWorldPos = new THREE.Vector3();

  function update(dt, elapsed, camera) {
    const clampedDt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;

    const lerpAlpha = clampedDt > 0 ? (1.0 - Math.exp(-clampedDt * 4.2)) : 1.0;
    for (const key of ["armillary", "lunar_lattice", "cyclic_horizon", "unfiltered_planes"]) {
      weights[key] += (targetWeights[key] - weights[key]) * lerpAlpha;
      if (Math.abs(targetWeights[key] - weights[key]) < 0.0005) {
        weights[key] = targetWeights[key];
      }
    }

    const activeCam = resolveActiveCamera(camera);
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
      // Camera-aware exterior cutaway for 3D Cathedral Rotunda colonnade bays:
      // inside rotunda -> full 360° enclosure; outside rotunda -> hide only near-side bays facing camera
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

    applyPerspectiveVisuals();

    if (clampedDt > 0) {
      simTime += clampedDt * timeFlowVelocity;
      sharedUniforms.uOceanTime.value = simTime;
    }

    const effectiveFlow = timeFlowVelocity;
    if (rotationSpeed !== 0 && clampedDt > 0) {
      globeMesh.rotation.y += clampedDt * rotationSpeed * effectiveFlow;
    }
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

  applyPerspectiveVisuals();

  return {
    object3D: root,
    providesGroundSurface: true,
    setObserverPerspective,
    getObserverPerspective,
    setWPhase,
    getWPhase,
    setTimeFlow,
    setTheme,
    update,
    dispose,
  };
}
