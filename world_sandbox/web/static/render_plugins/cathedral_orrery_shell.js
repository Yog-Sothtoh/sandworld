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

import {
  createCosmologyModel,
  stepCosmologyModel,
  rotateSO4,
  setObserverMode,
} from "./cosmology_model.js";
import {
  createNonEuclideanCosmologyShell,
  updateNonEuclideanCosmologyShell,
} from "./non_euclidean_cosmology_shell.js";
import {
  createCelestialConstellationField,
} from "./celestial_constellation_field.js";

export function createCathedralOrreryShell(options = {}) {
  const THREE = options?.THREE;
  if (!THREE) {
    throw new Error("createCathedralOrreryShell requires options.THREE");
  }

  const params = (options.params && typeof options.params === "object") ? options.params : {};
  // Cartridge-truth gate for the optional photography/atlas upgrade pack: the caller
  // passes a predicate backed by the cartridge asset manifest, so a cartridge that does
  // not ship these files never issues the request (procedural fallbacks stay in charge).
  const assetPackExists = typeof options.assetPackExists === "function"
    ? options.assetPackExists
    : () => true;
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
  // External High-Res Pseudo-3D Asset Pack Loader (Graceful Procedural Fallback)
  // ---------------------------------------------------------------------------
  const CATHEDRAL_ASSET_BASE = "/%61ssets/orrery_cathedral/";
  const assetTexLoader = new THREE.TextureLoader();
  const assetCache = new Map();
  const assetStatus = { total: 0, loaded: 0, failed: 0, skipped: 0, urls: [] };
  root.userData.cathedralAssets = assetStatus;

  function loadCathedralAssetTex(filename, opts = {}) {
    const url = CATHEDRAL_ASSET_BASE + filename;
    if (assetCache.has(url)) return assetCache.get(url);
    if (!assetPackExists(url)) {
      // Optional upgrade absent from this cartridge: skip the request entirely.
      assetStatus.skipped += 1;
      return null;
    }
    assetStatus.total += 1;
    assetStatus.urls.push(url);
    const tex = assetTexLoader.load(
      url,
      (loadedTex) => {
        if (isDisposed) {
          loadedTex.dispose();
          return;
        }
        assetStatus.loaded += 1;
        if (typeof opts.onLoad === "function") opts.onLoad(loadedTex);
      },
      undefined,
      () => {
        assetStatus.failed += 1;
        if (typeof opts.onError === "function") opts.onError();
      }
    );
    tex.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = opts.wrapS ?? THREE.ClampToEdgeWrapping;
    tex.wrapT = opts.wrapT ?? THREE.ClampToEdgeWrapping;
    tex.anisotropy = maxAnisotropy;
    tex.generateMipmaps = opts.mipmaps !== false;
    trackTex(tex);
    assetCache.set(url, tex);
    return tex;
  }

  const scholarStandees = [];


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

  const cosmologyModel = options.cosmologyModel || createCosmologyModel({
    mode: currentMode,
    abstraction: 0.0,
  });
  if (typeof window !== "undefined") {
    window.__cosmologyModel = cosmologyModel;
  }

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
    uHysteresis: { value: 0.0 },
    uHolonomyPhase: { value: 0.0 },
    uKeyLightDir: { value: initialSunDir },
  };

  // ---------------------------------------------------------------------------
  // Deterministic Noise & Fast Procedural Sculptural Textures
  // ---------------------------------------------------------------------------
  function hash2(ix, iy) {
    // Integer bit-mix instead of sin(): the trig version ran 15M+ Math.sin calls while baking the
    // ten satellite regolith plates (31% of the whole boot profile). Same deterministic [0,1)
    // lattice hash, ~8x cheaper.
    let h = Math.imul(Math.floor(ix * 8192) | 0, 374761393) ^ Math.imul(Math.floor(iy * 8192) | 0, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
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

  // True 3D Sculpted Diamond / Beveled-Ridge Cantilever Beam with Crisp Faceted Knife-Spine Normals
  function buildSculptedRidgeBeam(curve, widthFn, heightFn, tubularSegs = 56, planeSideVec = null) {
    // 8-facet beveled diamond-hex profile (sharp dorsal & ventral knife-ridges + wide chamfered shoulders)
    const profile = [
      [0.0, 1.0],
      [0.54, 0.56],
      [1.0, 0.04],
      [0.54, -0.52],
      [0.0, -1.0],
      [-0.54, -0.52],
      [-1.0, 0.04],
      [-0.54, 0.56],
    ];
    const pCount = profile.length;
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

    // Precompute ring points along curve
    const rings = [];
    for (let i = 0; i <= tubularSegs; i++) {
      const u = i / tubularSegs;
      curve.getPointAt(u, pt);
      curve.getTangentAt(u, tan).normalize();
      if (planeSideVec) {
        side.copy(planeSideVec).addScaledVector(tan, -planeSideVec.dot(tan));
        if (side.lengthSq() < 1e-6) side.crossVectors(tan, worldUp);
        side.normalize();
        up.crossVectors(side, tan).normalize();
      } else {
        const refUp = Math.abs(tan.y) > 0.94 ? fallbackUp : worldUp;
        side.crossVectors(tan, refUp).normalize();
        up.crossVectors(side, tan).normalize();
      }
      const hw = widthFn(u);
      const hh = heightFn(u);
      const ring = [];
      for (let j = 0; j < pCount; j++) {
        const px = profile[j][0] * hw;
        const py = profile[j][1] * hh;
        ring.push(new THREE.Vector3(
          pt.x + side.x * px + up.x * py,
          pt.y + side.y * px + up.y * py,
          pt.z + side.z * px + up.z * py
        ));
      }
      rings.push(ring);
    }

    // Build creased per-facet quads so the central knife-ridge catches razor-sharp warm-gold rim glints
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const fn = new THREE.Vector3();
    let vIdx = 0;
    for (let i = 0; i < tubularSegs; i++) {
      const u0 = i / tubularSegs;
      const u1 = (i + 1) / tubularSegs;
      const r0 = rings[i];
      const r1 = rings[i + 1];
      for (let j = 0; j < pCount; j++) {
        const jn = (j + 1) % pCount;
        const p00 = r0[j];
        const p10 = r1[j];
        const p11 = r1[jn];
        const p01 = r0[jn];
        e1.subVectors(p10, p00);
        e2.subVectors(p01, p00);
        fn.crossVectors(e1, e2);
        if (fn.lengthSq() < 1e-10) fn.set(0, 1, 0);
        else fn.normalize();

        const v0 = j / pCount;
        const v1 = (j + 1) / pCount;
        positions.push(
          p00.x, p00.y, p00.z,
          p10.x, p10.y, p10.z,
          p11.x, p11.y, p11.z,
          p01.x, p01.y, p01.z
        );
        for (let k = 0; k < 4; k++) normals.push(fn.x, fn.y, fn.z);
        uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
        indices.push(vIdx, vIdx + 1, vIdx + 2, vIdx, vIdx + 2, vIdx + 3);
        vIdx += 4;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return trackGeo(geo);
  }

  // ---------------------------------------------------------------------------
  // Calibrated Brushed Antique Bronze & Brass Materials (Cinema Specular Luster)
  // ---------------------------------------------------------------------------
  const brushedBronzeBump = buildBrushedBronzeBump();

  function attachBronzeSheenShader(mat, keyTag, rimStrength, warmTintHex) {
    const rimCol = new THREE.Color(warmTintHex);
    // The injected GLSL is identical for every caller; rim strength and tint are uniforms
    // (`uRimStrength` / `uRimColor`). Splitting the cache per `keyTag` cost five redundant
    // full-PBR links at boot for no visual difference.
    mat.customProgramCacheKey = () => "cathedral_bronze_sheen_v2";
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
  // Deep sculptural oxidized cast-bronze body (rich dark silhouette with hammered micro-texture)
  float pat1 = sin(vBrWPos.x * 1.85 + sin(vBrWPos.y * 2.1)) * cos(vBrWPos.z * 1.75 + vBrWPos.y * 1.4);
  float pat2 = sin(vBrWPos.x * 5.2 - vBrWPos.y * 4.8 + vBrWPos.z * 4.4);
  float hammered = 0.88 + 0.09 * pat1 + 0.05 * pat2;
  float verdigrisMask = smoothstep(0.45, 0.90, pat1 * 0.65 + pat2 * 0.35) * smoothstep(0.15, 0.85, N0.y);
  float cavityContrast = mix(0.16, 0.54, clamp(N0.y * 0.5 + 0.5, 0.0, 1.0));
  diffuseColor.rgb = mix(diffuseColor.rgb * cavityContrast * hammered * 0.72, vec3(0.04, 0.08, 0.08), verdigrisMask * 0.12);
}`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
{
  vec3 N = normalize(vBrWNorm);
  vec3 V = normalize(cameraPosition - vBrWPos);
  vec3 L = normalize(uKeyLightDir);
  vec3 H = normalize(L + V);
  vec3 Ltop = normalize(vec3(-0.18, 0.96, 0.20));
  vec3 Htop = normalize(Ltop + V);
  float topWarm = smoothstep(-0.10, 0.82, N.y);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  // Razor-crisp warm-gold rim specular strictly on knife-ridges, bevels & elbow joints (keeps faces deep dark silhouette)
  float sharpRim = pow(1.0 - ndotv, 4.8) * (0.25 + 0.75 * topWarm);
  float bladeEdge = pow(1.0 - ndotv, 7.5) * clamp(dot(N, Ltop) * 0.5 + 0.5, 0.0, 1.0);
  float crispSpec = pow(clamp(dot(N, H), 0.0, 1.0), 64.0) * (0.35 + 0.65 * topWarm);
  float topGlint = pow(clamp(dot(N, Htop), 0.0, 1.0), 110.0) * (0.40 + 0.60 * sharpRim);
  vec3 glintCol = mix(uRimColor, vec3(1.0, 0.94, 0.74), 0.58);
  totalEmissiveRadiance += uRimColor * (sharpRim * 0.72 + crispSpec * 0.46) * uRimStrength
                         + glintCol * (topGlint * 1.28 + bladeEdge * 1.08) * uRimStrength;
}`);
    };
  }

  const darkOxidizedBronzeMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#0d0a07"),
    emissive: new THREE.Color("#040302"),
    emissiveIntensity: 0.03,
    bumpMap: brushedBronzeBump,
    bumpScale: 0.10,
    roughness: 0.30,
    metalness: 0.90,
    envMapIntensity: 0.05,
    fog: false,
    transparent: true,
    opacity: 1.0,
  }));
  attachBronzeSheenShader(darkOxidizedBronzeMat, "dark", 0.72, "#f8d882");

  const patinatedBronzeMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#19130d"),
    emissive: new THREE.Color("#050402"),
    emissiveIntensity: 0.035,
    bumpMap: brushedBronzeBump,
    bumpScale: 0.08,
    roughness: 0.28,
    metalness: 0.88,
    envMapIntensity: 0.09,
    fog: false,
    transparent: true,
    opacity: 1.0,
  }));
  attachBronzeSheenShader(patinatedBronzeMat, "patina", 0.76, "#ffe094");

  const gildedBrassMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#a8843c"),
    emissive: new THREE.Color("#181004"),
    emissiveIntensity: 0.14,
    bumpMap: brushedBronzeBump,
    bumpScale: 0.024,
    roughness: 0.26,
    metalness: 0.86,
    envMapIntensity: 0.34,
    fog: false,
    transparent: true,
    opacity: 1.0,
  }));
  attachBronzeSheenShader(gildedBrassMat, "brass", 0.36, "#ffe49c");

  const galleryDeckMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#0c0907"),
    emissive: new THREE.Color("#030201"),
    emissiveIntensity: 0.02,
    bumpMap: brushedBronzeBump,
    bumpScale: 0.06,
    roughness: 0.72,
    metalness: 0.28,
    envMapIntensity: 0.025,
    fog: false,
    transparent: true,
    opacity: 1.0,
  }));
  attachBronzeSheenShader(galleryDeckMat, "deck", 0.32, "#e8c87e");

  // ---------------------------------------------------------------------------
  // Shared Sculpted Satellites (2 Matte Cratered Moons — Well-Lit Hero Angles)
  // ---------------------------------------------------------------------------
  const satBundleA = buildCrateredSatelliteBundle("#c48f68", "#5b3a24", 1.7);
  const satBundleB = buildCrateredSatelliteBundle("#cbc3b6", "#5e574e", 6.3);
  const satBundles = [satBundleA, satBundleB];

  const defaultSatellites = [
    { radius: radius * 0.145, orbit_radius: radius * 1.62, inclination: 0.32, asc_node: 0.35, phase: 2.62, speed: 0.052 },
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
    const phase = Number.isFinite(Number(s.phase)) ? Number(s.phase) : (idx === 0 ? 2.62 : 0.42);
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
      emissiveIntensity: 0.22,
      fog: false,
      transparent: true,
      opacity: 1.0,
    }));
    // All satellites inject byte-identical GLSL; `idx` only changes the emissive colour, which
    // is a uniform. Keying the program cache on `idx` forced ten copies of the full PBR shader
    // to link separately on every cold boot.
    satMat.customProgramCacheKey = () => "cathedral_lunar_moon_v1";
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
    satMesh.receiveShadow = false;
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

  // Grand Orrery Exhibition Hall spatial constants (strict 1:1 8964.jpg rotunda framing)
  const basePlinthY = -radius * 3.25;
  const rotundaFloorR = radius * 10.6;
  const rotundaCorniceY = radius * 2.55;
  const rotundaWallH = rotundaCorniceY - basePlinthY;
  const rotundaDomeTopY = radius * 5.25;
  const rotundaOculusR = radius * 3.55;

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

    // 8964.jpg floor: warm sunlit ivory-gold central pool (r < 0.36) transitioning sharply into deep cool slate-blue polished marble
    const radGrad = g.createRadialGradient(cx, cy, size * 0.02, cx, cy, size * 0.50);
    radGrad.addColorStop(0.0, "#f2dca2");
    radGrad.addColorStop(0.22, "#dfc484");
    radGrad.addColorStop(0.35, "#9ea8a4");
    radGrad.addColorStop(0.46, "#567082");
    radGrad.addColorStop(0.68, "#3b5263");
    radGrad.addColorStop(1.0, "#243542");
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

    // Crisp inlaid dark-bronze astronomical floor rings & subtle astrolabe degree ticks (8964.jpg)
    g.strokeStyle = "rgba(24, 30, 36, 0.82)";
    g.lineWidth = 3.6;
    gr.strokeStyle = "#141414";
    gr.lineWidth = 4.0;
    for (const frac of [0.34, 0.48, 0.64, 0.84]) {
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

    // 8964.jpg chiaroscuro cathedral colonnade: shadowed warm-taupe cornice falling into deep cool slate-blue stone
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, "#94846e");
    bg.addColorStop(0.22, "#7c8084");
    bg.addColorStop(0.55, "#64727e");
    bg.addColorStop(0.86, "#4e5e6c");
    bg.addColorStop(1.0, "#3b4a58");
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

      // Soft painterly outer spandrel shadow framing each pointed lancet bay
      g.fillStyle = "rgba(72, 78, 86, 0.14)";
      g.beginPath();
      g.moveTo(bx - archW * 0.56, archBot);
      g.lineTo(bx - archW * 0.56, archSpring - 4);
      g.quadraticCurveTo(bx - archW * 0.50, archApex + 26, bx, archApex - 8);
      g.quadraticCurveTo(bx + archW * 0.50, archApex + 26, bx + archW * 0.56, archSpring - 4);
      g.lineTo(bx + archW * 0.56, archBot);
      g.closePath();
      g.fill();

      // 8964.jpg deep cool slate-teal pointed lancet alcove with moody architectural depth
      const alcGrad = g.createLinearGradient(0, archApex, 0, archBot);
      alcGrad.addColorStop(0.0, "#68717a");
      alcGrad.addColorStop(0.42, "#515f6c");
      alcGrad.addColorStop(0.76, "#394856");
      alcGrad.addColorStop(1.0, "#24313d");
      g.fillStyle = alcGrad;
      g.beginPath();
      g.moveTo(bx - archW * 0.5, archBot);
      g.lineTo(bx - archW * 0.5, archSpring);
      g.quadraticCurveTo(bx - archW * 0.45, archApex + 32, bx, archApex);
      g.quadraticCurveTo(bx + archW * 0.45, archApex + 32, bx + archW * 0.5, archSpring);
      g.lineTo(bx + archW * 0.5, archBot);
      g.closePath();
      g.fill();

      // Soft atmospheric doorway recess at the lower third of each lancet (misty blue-grey matching 8964.jpg)
      const doorGrad = g.createLinearGradient(0, h * 0.58, 0, archBot);
      doorGrad.addColorStop(0.0, "rgba(24, 34, 44, 0.56)");
      doorGrad.addColorStop(1.0, "rgba(12, 18, 26, 0.84)");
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

      // Subtle recessed stone niche shadow in the middle coffer band (hosts the real 3D POM relief medallion mesh)
      const mx = bx + bayW * 0.5;
      const my = h * 0.58;
      const mr = bayW * 0.30;
      const nicheGrad = g.createRadialGradient(mx, my, mr * 0.65, mx, my, mr * 1.18);
      nicheGrad.addColorStop(0.0, "rgba(38, 30, 20, 0.36)");
      nicheGrad.addColorStop(0.75, "rgba(32, 26, 18, 0.26)");
      nicheGrad.addColorStop(1.0, "rgba(32, 26, 18, 0.0)");
      g.fillStyle = nicheGrad;
      g.beginPath();
      g.arc(mx, my, mr * 1.18, 0, Math.PI * 2);
      g.fill();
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
    // 0: Hero Upper-Right Colossal Giant (1.62x central planet) — sunlit blue-slate & warm-ochre marble + double bronze ring + companion
    { az: 0.42, dist: radius * 3.45, y: radius * 3.15, pRad: radius * 1.62, hexL: "#e4eeed", hexM: "#8daab0", hexD: "#4d636a", hasDoubleRing: true, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.42, elbowLift: 0.35, hasCompanion: true, speed: 0.006 },
    // 1: Hero Upper-Left Giant (1.12x central planet) — luminous pale-sage weathered limestone + crescent cradle & pointer finial
    { az: 2.66, dist: radius * 3.55, y: radius * 2.72, pRad: radius * 1.12, hexL: "#f0efe2", hexM: "#bcc4b4", hexD: "#6e7868", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.44, elbowLift: 0.95, hasPointerFinial: true, speed: 0.006 },
    // 2: Mid-Right Cracked Alabaster/Marble Sphere (0.76x) cradled in sweeping winged gothic crescent arm
    { az: 0.08, dist: radius * 3.15, y: -radius * 0.42, pRad: radius * 0.76, hexL: "#efe9dd", hexM: "#bdb4a5", hexD: "#6c6358", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.52, elbowLift: -0.22, hasWingSpurs: true, speed: 0.006 },
    // 3: Mid-Left Weathered Ivory Stone Sphere (0.68x) with slender tilted single bronze ring
    { az: 2.98, dist: radius * 3.10, y: -radius * 0.16, pRad: radius * 0.68, hexL: "#eae2d3", hexM: "#b8ac99", hexD: "#685e50", hasDoubleRing: false, hasSingleRing: true, hasArm: true, armRootY: -radius * 1.46, elbowLift: -0.10, speed: 0.006 },
    // 4: High-Rear-Center Weathered Pale-Sage Sphere (0.54x) framed directly beneath the gothic oculus
    { az: -1.62, dist: radius * 1.95, y: radius * 3.18, pRad: radius * 0.54, hexL: "#dfe5da", hexM: "#a2aba0", hexD: "#5b635a", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.32, elbowLift: 1.15, speed: 0.006 },
    // 5: Rear-Right Mid-High Oxidized Sandstone Sphere (0.68x)
    { az: -0.92, dist: radius * 3.55, y: radius * 1.25, pRad: radius * 0.68, hexL: "#e4d2b8", hexM: "#ae9476", hexD: "#64513c", hasDoubleRing: false, hasSingleRing: true, hasArm: true, armRootY: -radius * 1.42, elbowLift: 0.52, speed: 0.006 },
    // 6: Rear-Left Mid-Low Slate-Marble Sphere (0.58x)
    { az: -2.26, dist: radius * 3.45, y: radius * 0.45, pRad: radius * 0.58, hexL: "#d4dce2", hexM: "#93a0aa", hexD: "#545f67", hasDoubleRing: false, hasSingleRing: false, hasArm: true, armRootY: -radius * 1.48, elbowLift: 0.20, speed: 0.006 },
    // 7: Inner-Left Small Warm Limestone Companion tucked near the central golden equatorial ring
    { az: 2.38, dist: radius * 1.72, y: -radius * 0.22, pRad: radius * 0.26, hexL: "#ede3cc", hexM: "#bca98d", hexD: "#6f614c", hasDoubleRing: false, hasSingleRing: false, hasArm: false, armRootY: -radius * 1.30, elbowLift: 0.0, speed: 0.006 },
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
        varying vec3 vLocalDir;
        void main() {
          vec3 n = normalize(normal);
          vLocalDir = n;
          vec4 worldPos0 = modelMatrix * vec4(position, 1.0);
          vec3 worldNorm = normalize(mat3(modelMatrix) * n);
          vec3 vDir = normalize(cameraPosition - worldPos0.xyz);
          float grazing = 1.0 - abs(dot(worldNorm, vDir));
          float hypWarp = tanh(grazing * 2.6) * 0.36 * uUnfiltered;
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
        varying vec3 vLocalDir;
        void main() {
          float vis = smoothstep(0.10, 0.88, uUnfiltered) * uDescentFade;
          if (vis < 0.005) discard;
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(vViewDir);
          float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
          float outerFade = smoothstep(0.012, 0.16, ndotv);
          float fresnel = pow(1.0 - ndotv, 1.55) * outerFade;
          float hypCoord = atanh(clamp(1.0 - ndotv, 0.0, 0.96));
          float az = atan(vLocalDir.z, vLocalDir.x);
          float lat = asin(clamp(vLocalDir.y, -1.0, 1.0));
          // Poincare hyperbolic geodesic grid (conformal foliation rings + curved hyperbolic meridians + Einstein lensing ring)
          float ringMain = exp(-pow(abs(fract(hypCoord * 2.4 - uOceanTime * 0.06) - 0.5) / 0.068, 2.0));
          float ringSub  = exp(-pow(abs(fract(hypCoord * 4.8 - uOceanTime * 0.12) - 0.5) / 0.052, 2.0)) * 0.52;
          float geoMerid = exp(-pow(abs(fract((az / 6.2831853) * 12.0 + hypCoord * 0.42 + uOceanTime * 0.02) - 0.5) / 0.072, 2.0));
          float geoArc   = exp(-pow(abs(fract((lat / 3.1415926) * 8.0 - hypCoord * 0.34) - 0.5) / 0.068, 2.0)) * 0.72;
          float einsteinRing = exp(-pow((ndotv - 0.34) / 0.045, 2.0));
          float grid = clamp(ringMain + ringSub + (geoMerid * 0.85 + geoArc * 0.68) * smoothstep(0.10, 0.58, 1.0 - ndotv), 0.0, 1.0);
          // High-contrast theme-aware palette (deep cobalt-indigo & burnished antique gold on parchment; luminous cyan-gold in dark)
          vec3 indigoGrid = mix(vec3(0.14, 0.24, 0.44), vec3(0.46, 0.78, 0.98), uThemeDark);
          vec3 goldCaustic = mix(vec3(0.62, 0.42, 0.10), vec3(1.00, 0.86, 0.52), uThemeDark);
          vec3 baseField = mix(mix(vec3(0.22, 0.30, 0.46), uBaseColor * 0.55, 0.35), uBaseColor * 1.10, uThemeDark);
          vec3 tint = mix(baseField, indigoGrid, grid * 0.72);
          tint = mix(tint, goldCaustic, clamp(einsteinRing * 0.88 + ringMain * 0.52, 0.0, 1.0));
          float alpha = vis * (fresnel * (0.28 + 0.72 * grid) + einsteinRing * 0.62) * mix(0.86, 0.94, uThemeDark);
          gl_FragColor = vec4(tint, clamp(alpha, 0.0, 0.86));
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

  const planetAssetPairs = [
    ["planet_blue_marble.webp", "planet_blue_marble_normal.webp", "#d6e4ea"],      // 0: Hero Upper-Right Giant (cool cerulean-slate marble)
    ["planet_sage_stone.webp", "planet_sage_stone_normal.webp", "#e4eadc"],        // 1: Hero Upper-Left Giant (mottled sage ancient stone)
    ["planet_ivory_limestone.webp", "planet_ivory_limestone_normal.webp", "#f2ece2"], // 2: Mid-Right Alabaster/Limestone
    ["planet_ivory_limestone.webp", "planet_ivory_limestone_normal.webp", "#e4dfd2"], // 3: Mid-Left Weathered Ivory Stone
    ["planet_sage_stone.webp", "planet_sage_stone_normal.webp", "#dce4dc"],        // 4: High-Rear-Center Pale Sage
    ["planet_ochre_sandstone.webp", "planet_ochre_sandstone_normal.webp", "#e8d6bc"], // 5: Rear-Right Oxidized Sandstone
    ["planet_blue_marble.webp", "planet_blue_marble_normal.webp", "#c4d2dc"],      // 6: Rear-Left Slate Marble
    ["planet_ochre_sandstone.webp", "planet_ochre_sandstone_normal.webp", "#eadcc6"], // 7: Inner-Left Small Warm Limestone
  ];

  for (let i = 0; i < planetArchSpecs.length; i++) {
    const sp = planetArchSpecs[i];
    const stoneBundle = buildWeatheredStoneBundle(sp.hexL, sp.hexM, sp.hexD, i * 4.1 + 1.3);
    const assetPair = planetAssetPairs[i % planetAssetPairs.length];
    const px = Math.cos(sp.az) * sp.dist;
    const py = sp.y;
    const pz = Math.sin(sp.az) * sp.dist;

    const holder = new THREE.Group();
    holder.position.set(px, py, pz);
    outerPlanetGroup.add(holder);

    const pMat = trackMat(new THREE.MeshStandardMaterial({
      color: new THREE.Color(assetPair[2]),
      map: stoneBundle.albedoTex,
      bumpMap: stoneBundle.bumpTex,
      bumpScale: 0.72,
      roughness: 0.88,
      metalness: 0.04,
      envMapIntensity: 0.10,
      emissive: new THREE.Color(sp.hexD),
      emissiveIntensity: 0.02,
      fog: false,
      transparent: true,
      opacity: 1.0,
    }));
    // Async upgrade to Nano Banana 3 seamless 2:1 painted stone sphere + derived tangent-space normal map
    loadCathedralAssetTex(assetPair[0], {
      srgb: true,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      onLoad: (tex) => {
        pMat.map = tex;
        pMat.needsUpdate = true;
      },
    });
    loadCathedralAssetTex(assetPair[1], {
      srgb: false,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      onLoad: (ntex) => {
        pMat.normalMap = ntex;
        pMat.normalScale = new THREE.Vector2(1.45, 1.45);
        pMat.bumpMap = null;
        pMat.needsUpdate = true;
      },
    });
    pMat.customProgramCacheKey = () => "cathedral_outer_planet_core_v3";
    pMat.onBeforeCompile = (shader) => {
      shader.uniforms.uArmillary = sharedUniforms.uArmillary;
      shader.uniforms.uUnfiltered = sharedUniforms.uUnfiltered;
      shader.uniforms.uThemeDark = sharedUniforms.uThemeDark;
      shader.uniforms.uKeyLightDir = sharedUniforms.uKeyLightDir;
      shader.uniforms.uHysteresis = sharedUniforms.uHysteresis;
      shader.uniforms.uHolonomyPhase = sharedUniforms.uHolonomyPhase;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vPlanetWNormal;\nvarying vec3 vPlanetWPos;`)
        .replace("#include <project_vertex>", `#include <project_vertex>\nvPlanetWNormal = normalize(mat3(modelMatrix) * objectNormal);\nvPlanetWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform float uArmillary;\nuniform float uUnfiltered;\nuniform float uThemeDark;\nuniform vec3 uKeyLightDir;\nuniform float uHysteresis;\nuniform float uHolonomyPhase;\nvarying vec3 vPlanetWNormal;\nvarying vec3 vPlanetWPos;`)
        .replace("#include <color_fragment>", `#include <color_fragment>
if (uArmillary > 0.01) {
  vec3 Np = normalize(vPlanetWNormal);
  // 8964.jpg sculptural stone sphere chiaroscuro: crisp oculus key light vs deep cool-slate/umber terminator
  vec3 L_oculus = normalize(vec3(-0.24, 0.90, 0.36));
  float ndotl = dot(Np, L_oculus);
  float litMask = smoothstep(-0.22, 0.62, ndotl);
  // Subtle warm-ochre weathering mottled into shadow transition + cool sky-cyan on top sunlit crest
  vec3 deepShadow = vec3(0.24, 0.30, 0.36);
  vec3 termMid = vec3(0.72, 0.68, 0.60);
  vec3 sunlitCrest = vec3(1.12, 1.09, 1.02);
  vec3 stoneLight = mix(deepShadow, termMid, smoothstep(0.0, 0.48, litMask));
  stoneLight = mix(stoneLight, sunlitCrest, smoothstep(0.42, 1.0, litMask));
  // Subtle underside warm bounce facing central halo (restrained so terminator stays dramatic!)
  vec3 toCenter = normalize(-vPlanetWPos);
  float innerBounce = pow(clamp(dot(Np, toCenter), 0.0, 1.0), 2.6) * 0.16;
  stoneLight += vec3(0.92, 0.74, 0.42) * innerBounce;
  diffuseColor.rgb *= mix(vec3(1.0), stoneLight, uArmillary * 0.96);
}`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
{
  vec3 Np = normalize(vPlanetWNormal);
  vec3 vDir = normalize(cameraPosition - vPlanetWPos);
  float ndotv = clamp(abs(dot(Np, vDir)), 0.0, 1.0);
  float rim = pow(1.0 - ndotv, 3.6);
  if (uArmillary > 0.01) {
    vec3 toCenter = normalize(-vPlanetWPos);
    float centerGlow = pow(clamp(dot(Np, toCenter), 0.0, 1.0), 3.2);
    float oculusTop = smoothstep(0.05, 0.85, dot(Np, normalize(vec3(-0.22, 0.92, 0.32))));
    // Whisper-thin cool sky-rim on top + restrained warm amber grazing rim facing central halo
    totalEmissiveRadiance += (vec3(0.95, 0.78, 0.44) * centerGlow * 0.12
                            + vec3(0.84, 0.92, 0.96) * rim * oculusTop * 0.22
                            + vec3(0.94, 0.80, 0.52) * rim * centerGlow * 0.18) * uArmillary;
    // Perceptual Hysteresis afterimage (5-8s decay): razor-thin whisper-faint copperplate meridian/parallel hairlines + negative-refraction shadow whisper
    if (uHysteresis > 0.004) {
      float latH = asin(clamp(Np.y, -1.0, 1.0));
      float lonH = atan(Np.z, Np.x) + uHolonomyPhase * 0.45;
      float poleTaper = smoothstep(1.38, 0.55, abs(latH));
      float merLine = exp(-pow(abs(fract((lonH / 6.2831853) * 16.0) - 0.5) / 0.011, 2.0)) * poleTaper;
      float parLine = exp(-pow(abs(fract((latH / 3.14159265 + 0.5) * 10.0) - 0.5) / 0.011, 2.0));
      float eqLine = exp(-pow(abs(latH) / 0.0085, 2.0));
      float gridMask = max(max(merLine * 0.68, parLine * 0.62), eqLine * 0.92);
      // Shimmers delicately along terminator & grazing silhouette, keeping stone texture clean and sharp
      float grazeBoost = 0.22 + 0.78 * pow(1.0 - ndotv, 1.55);
      vec3 copperLine = mix(vec3(0.92, 0.84, 0.64), vec3(0.80, 0.88, 0.96), 0.30);
      // Negative-refraction indigo-platinum undertone strictly in shadowed hemisphere
      float shadowSide = smoothstep(0.22, -0.50, dot(Np, normalize(vec3(-0.24, 0.90, 0.36))));
      vec3 negRefr = vec3(0.18, 0.30, 0.52) * shadowSide * pow(1.0 - ndotv, 2.0) * 0.24;
      totalEmissiveRadiance += (copperLine * gridMask * grazeBoost * 0.18 + negRefr) * uHysteresis * uArmillary;
    }
  }
  if (uUnfiltered > 0.01) {
    totalEmissiveRadiance += vec3(0.62, 0.48, 0.24) * pow(1.0 - ndotv, 2.2) * uUnfiltered * mix(0.45, 0.88, uThemeDark);
  }
}`);
    };

    const pMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(sp.pRad, 52, 36)), pMat);
    pMesh.castShadow = true;
    pMesh.receiveShadow = false;
    holder.add(pMesh);

    const veilMesh = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(sp.pRad * 1.82, 48, 32)),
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
        color: new THREE.Color("#cfd8d0"),
        map: compBundle.albedoTex,
        bumpMap: compBundle.bumpTex,
        bumpScale: 0.45,
        roughness: 0.88,
        metalness: 0.04,
        envMapIntensity: 0.08,
        emissive: new THREE.Color("#101511"),
        emissiveIntensity: 0.03,
        fog: false,
        transparent: true,
        opacity: 1.0,
      }));
      loadCathedralAssetTex("planet_sage_stone.webp", {
        srgb: true,
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        onLoad: (tex) => { compMat.map = tex; compMat.needsUpdate = true; },
      });
      loadCathedralAssetTex("planet_sage_stone_normal.webp", {
        srgb: false,
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        onLoad: (ntex) => { compMat.normalMap = ntex; compMat.normalScale = new THREE.Vector2(1.2, 1.2); compMat.bumpMap = null; compMat.needsUpdate = true; },
      });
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
  let rotundaFloorMesh = null;
  const mirrorRT = showOrrery
    ? new THREE.WebGLRenderTarget(1024, 1024, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        depthBuffer: true,
        stencilBuffer: false,
      })
    : null;
  if (mirrorRT && mirrorRT.texture) {
    mirrorRT.texture.generateMipmaps = false;
  }
  const mirrorCam = new THREE.PerspectiveCamera(58, 1.0, 0.5, 4000);
  const mirrorMatrix = new THREE.Matrix4();
  const _mirrorBiasMatrix = new THREE.Matrix4().set(
    0.5, 0.0, 0.0, 0.5,
    0.0, 0.5, 0.0, 0.5,
    0.0, 0.0, 0.5, 0.5,
    0.0, 0.0, 0.0, 1.0
  );
  const _mirrorWorldPos = new THREE.Vector3();
  const _mirrorCamPos = new THREE.Vector3();
  const _mirrorCamFwd = new THREE.Vector3();
  const _mirrorCamTarget = new THREE.Vector3();
  const _mirrorClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const mirrorUniforms = {
    uMirrorTex: { value: mirrorRT ? mirrorRT.texture : null },
    uMirrorMatrix: { value: mirrorMatrix },
    uMirrorStrength: { value: 0.0 },
  };
  if (showOrrery) {
    // 1.0) Semi-Open Cathedral Rotunda (Polished Marble Floor + BackSide Lancet Wall + Vaulted Dome + Oculus + God-Rays + Dust Motes)
    const rotundaGroup = new THREE.Group();
    rotundaGroup.name = "armillary_cathedral_rotunda";

    const floorTexBundle = buildRotundaFloorTextures();
    const wallTex = buildRotundaWallTexture();
    const domeTex = buildRotundaDomeTexture();

    // Dedicated Energy-Conserving Real-Time Planar Mirror Polished Marble ShaderMaterial
    // Uses true mix(marbleBase, mirrorSample, fresnelRefl) so dark scholars, arches & bronze machinery cast crisp dark reflections!
    const rotundaFloorMat = trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uArmillary: sharedUniforms.uArmillary,
        uDescentFade: sharedUniforms.uDescentFade,
        uGlobeRadius: sharedUniforms.uGlobeRadius,
        uThemeDark: sharedUniforms.uThemeDark,
        uFloorMap: { value: floorTexBundle.albedoTex },
        uMirrorTex: mirrorUniforms.uMirrorTex,
        uMirrorMatrix: mirrorUniforms.uMirrorMatrix,
        uMirrorStrength: mirrorUniforms.uMirrorStrength,
        uHysteresis: sharedUniforms.uHysteresis,
        uHolonomyPhase: sharedUniforms.uHolonomyPhase,
      },
      vertexShader: `
        uniform mat4 uMirrorMatrix;
        varying vec2 vUv;
        varying vec3 vFloorWPos;
        varying vec4 vMirrorProj;
        void main() {
          vUv = uv;
          vec4 wPos = modelMatrix * vec4(position, 1.0);
          vFloorWPos = wPos.xyz;
          vMirrorProj = uMirrorMatrix * wPos;
          gl_Position = projectionMatrix * viewMatrix * wPos;
        }
      `,
      fragmentShader: `
        uniform float uArmillary;
        uniform float uDescentFade;
        uniform float uGlobeRadius;
        uniform float uThemeDark;
        uniform sampler2D uFloorMap;
        uniform sampler2D uMirrorTex;
        uniform float uMirrorStrength;
        uniform float uHysteresis;
        uniform float uHolonomyPhase;
        varying vec2 vUv;
        varying vec3 vFloorWPos;
        varying vec4 vMirrorProj;
        void main() {
          float vis = smoothstep(0.06, 0.90, uArmillary) * uDescentFade;
          if (vis < 0.01) discard;

          float rNorm = length(vFloorWPos.xz) / max(1.0, uGlobeRadius * 10.6);
          float ang = atan(vFloorWPos.z, vFloorWPos.x);
          vec3 V = normalize(cameraPosition - vFloorWPos);
          float ndotv = clamp(abs(V.y), 0.0, 1.0);

          // 1. Cut-marble slab joints, natural veining & delicate engraved astrolabe floor geometry
          float radJoint = smoothstep(0.0085, 0.0, abs(fract(ang / 0.26179938) - 0.5));
          float ringJoint = smoothstep(0.0065, 0.0, abs(fract(rNorm * 6.0) - 0.5));
          float slabGrout = 1.0 - max(radJoint, ringJoint) * 0.26;
          float v1 = sin(vFloorWPos.x * 0.18 + vFloorWPos.z * 0.14 + sin(vFloorWPos.x * 0.07 - vFloorWPos.z * 0.09) * 3.2);
          float v2 = sin(vFloorWPos.x * 0.42 - vFloorWPos.z * 0.34 + v1 * 1.6);
          float vein = 0.88 + 0.12 * smoothstep(0.58, 0.96, abs(v1)) + 0.06 * smoothstep(0.72, 0.98, abs(v2));
          float astroCircle = smoothstep(0.006, 0.0, abs(fract(rNorm * 4.5 + 0.12) - 0.5)) * smoothstep(0.30, 0.54, rNorm);
          float astroArc = smoothstep(0.008, 0.0, abs(sin(ang * 6.0 + rNorm * 8.5))) * smoothstep(0.34, 0.62, rNorm) * (1.0 - smoothstep(0.76, 0.95, rNorm));
          float engraving = 1.0 - max(astroCircle, astroArc * 0.55) * 0.28;

          // 2. 8964.jpg marble color field: luminous warm sunlit gold central pool -> icy cool slate-blue polished marble perimeter
          float poolMask = exp(-pow(rNorm / 0.36, 2.3));
          float innerHot = exp(-pow(rNorm / 0.22, 2.0));
          float traceryDapple = 0.92 + 0.08 * cos(ang * 16.0);
          vec3 coolSlateMarble = mix(vec3(0.15, 0.27, 0.38), vec3(0.08, 0.15, 0.22), smoothstep(0.42, 0.92, rNorm));
          vec3 warmGoldPool = vec3(0.92, 0.75, 0.42) * traceryDapple + vec3(0.22, 0.16, 0.07) * innerHot;
          vec3 marbleBase = mix(coolSlateMarble, warmGoldPool, clamp(poolMask * 1.08, 0.0, 1.0));
          vec3 texHint = texture2D(uFloorMap, vUv).rgb;
          marbleBase = mix(marbleBase, marbleBase * (0.65 + 0.55 * texHint), 0.32);

          // Contact ambient occlusion around central mechanism pit & outer rotunda colonnade wall base
          float pitAO = mix(0.32, 1.0, smoothstep(0.16, 0.28, rNorm));
          float wallAO = mix(1.0, 0.44, smoothstep(0.78, 0.98, rNorm));
          marbleBase *= slabGrout * vein * engraving * pitAO * wallAO;

          // 3. Real-Time Planar Mirror Reflection blended via physical Schlick Fresnel (mix() preserves crisp dark silhouettes!)
          float fresnel = 0.28 + 0.56 * pow(1.0 - ndotv, 1.85);
          // Stronger mirror reflection on icy cool blue marble perimeter, warm diffuse pool right under plinth
          float reflMix = fresnel * mix(0.48, 0.80, smoothstep(0.22, 0.44, rNorm));
          vec3 finalCol = marbleBase;

          if (uMirrorStrength > 0.005 && vMirrorProj.w > 0.001) {
            float microRipple = sin(vFloorWPos.x * 0.32 + vFloorWPos.z * 0.26) * 0.0008;
            // Perceptual Hysteresis: gentle reflection-angle shear drift decaying back to true planar reflection
            vec2 hystShift = vec2(
              sin(uHolonomyPhase + rNorm * 4.2) * 0.015 + cos(ang * 2.0) * 0.006,
              cos(uHolonomyPhase - ang * 1.5) * 0.008
            ) * uHysteresis;
            vec2 mUV = (vMirrorProj.xy / vMirrorProj.w) + vec2(microRipple, microRipple * 0.5) + hystShift;
            float inBounds = smoothstep(0.0, 0.02, mUV.x) * smoothstep(1.0, 0.98, mUV.x)
                           * smoothstep(0.0, 0.02, mUV.y) * smoothstep(1.0, 0.98, mUV.y);
            if (inBounds > 0.001) {
              // Subtle anisotropic vertical polished-marble blur (7-tap kernel)
              float blurX = mix(0.0005, 0.0013, smoothstep(0.18, 0.85, rNorm));
              float blurY = blurX * 2.6;
              vec3 mSum = texture2D(uMirrorTex, clamp(mUV, 0.002, 0.998)).rgb * 0.34;
              mSum += texture2D(uMirrorTex, clamp(mUV + vec2(0.0,  blurY), 0.002, 0.998)).rgb * 0.15;
              mSum += texture2D(uMirrorTex, clamp(mUV + vec2(0.0, -blurY), 0.002, 0.998)).rgb * 0.15;
              mSum += texture2D(uMirrorTex, clamp(mUV + vec2( blurX,  blurY * 0.7), 0.002, 0.998)).rgb * 0.09;
              mSum += texture2D(uMirrorTex, clamp(mUV + vec2(-blurX,  blurY * 0.7), 0.002, 0.998)).rgb * 0.09;
              mSum += texture2D(uMirrorTex, clamp(mUV + vec2( blurX, -blurY * 0.7), 0.002, 0.998)).rgb * 0.09;
              mSum += texture2D(uMirrorTex, clamp(mUV + vec2(-blurX, -blurY * 0.7), 0.002, 0.998)).rgb * 0.09;
              // Gentle filmic curve preserving crisp dark scholar & gothic arch reflections without blowing out highlights
              mSum = max(mSum, vec3(0.0)) / (vec3(1.0) + mSum * 0.45);
              vec3 mirrorTint = mix(vec3(1.02, 0.90, 0.66), vec3(0.68, 0.84, 0.96), smoothstep(0.24, 0.46, rNorm));
              vec3 reflected = mSum * mirrorTint * wallAO;
              finalCol = mix(marbleBase, reflected, reflMix * uMirrorStrength * inBounds);
            }
          }

          // 4. Concentric inlaid dark-bronze floor tracks + warm sunlit golden floor bounce near plinth
          float brassTrack = exp(-pow((rNorm - 0.48) / 0.0032, 2.0))
                           + exp(-pow((rNorm - 0.64) / 0.0032, 2.0))
                           + exp(-pow((rNorm - 0.84) / 0.0032, 2.0));
          finalCol = mix(finalCol, vec3(0.14, 0.11, 0.07) + vec3(0.24, 0.18, 0.09) * fresnel, clamp(brassTrack * 0.85, 0.0, 0.9));
          finalCol += vec3(0.28, 0.21, 0.09) * innerHot * (0.65 + 0.35 * fresnel);

          if (uHysteresis > 0.004) {
            // Whisper-faint copperplate astrolabe hairline resonance + subtle negative-refraction shadow sheen
            float hystRing = exp(-pow(abs(fract(rNorm * 6.0 + uHolonomyPhase * 0.08) - 0.5) / 0.0085, 2.0)) * smoothstep(0.26, 0.55, rNorm);
            float hystRad = exp(-pow(abs(fract((ang + uHolonomyPhase * 0.25) / 0.392699) - 0.5) / 0.0095, 2.0)) * smoothstep(0.30, 0.58, rNorm);
            vec3 negRefrTint = vec3(0.12, 0.22, 0.40) * (1.0 - poolMask) * (0.20 + 0.80 * fresnel) * 0.14;
            vec3 hystEtch = vec3(0.88, 0.83, 0.70) * max(hystRing * 0.85, hystRad * 0.55) * 0.095;
            finalCol += (negRefrTint + hystEtch) * uHysteresis;
          }
          finalCol *= mix(1.0, 0.82, uThemeDark);
          gl_FragColor = vec4(finalCol, vis);
        }
      `,
      transparent: true,
      depthWrite: true,
      side: THREE.FrontSide,
    }));

    function attachRotundaChiaroscuroShader(mat, keyTag, opts = {}) {
      const grazeStrength = opts.grazeStrength ?? 0.34;
      const shadowFloor = opts.shadowFloor ?? 0.54;
      const oculusWarmth = opts.oculusWarmth ?? 0.36;
      const isBackSide = Boolean(opts.isBackSide);
      // `isBackSide` is the only value that actually reaches the GLSL (it flips the shading
      // normal), so it alone may partition the program cache. Everything else is a uniform.
      mat.customProgramCacheKey = () => `cathedral_rotunda_chiaroscuro_v1_${isBackSide ? "back" : "front"}`;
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
  // Dramatic 8964.jpg chiaroscuro: deep cool slate-blue lower arcade + warm aged ochre dome + strong architectural AO
  float chiaroscuro = mix(uShadowFloor, 1.06, smoothstep(0.06, 0.84, h01)) + oculusProx * 0.18;
  float floorAO = mix(0.58, 1.0, smoothstep(0.0, 0.16, h01));
  float corniceAO = 1.0 - 0.42 * exp(-pow((h01 - 0.68) / 0.038, 2.0));
  float bayAng = atan(vCatWPos.z, vCatWPos.x);
  float pilasterAO = 1.0 - 0.32 * pow(0.5 + 0.5 * cos(bayAng * 12.0), 3.6) * smoothstep(0.86, 0.52, h01);
  float ribAO = 1.0 - 0.24 * pow(0.5 + 0.5 * cos(bayAng * 12.0), 5.0) * smoothstep(0.60, 0.92, h01);
  float grain = 0.94 + 0.06 * sin(vCatWPos.x * 0.95 + vCatWPos.y * 1.15) * cos(vCatWPos.z * 0.90 - vCatWPos.y * 0.85);
  vec3 radialDir = normalize(vec3(vCatWPos.x, 0.0, vCatWPos.z) + vec3(1e-4));
  // 8964.jpg diagonal warm sunlight falling from upper-left to lower-right + deep shadowed flank alcoves
  float sideLight = smoothstep(-0.55, 0.75, radialDir.x * 0.55 - radialDir.z * 0.45);
  float azShade = mix(0.56, 1.18, sideLight * (0.38 + 0.62 * h01));
  vec3 coolArcade = vec3(0.68, 0.80, 0.92);
  vec3 warmDome = vec3(1.16, 0.96, 0.70);
  vec3 coolRecessTint = mix(coolArcade, warmDome, smoothstep(0.38, 0.76, h01) * (0.45 + 0.55 * sideLight));
  // Subtle cool sky-blue bounce right around the oculus rim
  vec3 oculusCool = mix(vec3(1.0), vec3(0.86, 0.95, 1.04), oculusProx * 0.45);
  diffuseColor.rgb *= chiaroscuro * floorAO * corniceAO * pilasterAO * ribAO * grain * azShade * coolRecessTint * oculusCool;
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
  // Restrained albedo-multiplied GI bounce: preserves deep lancet shadows while giving warm dome volume
  vec3 giLower = mix(vec3(0.16, 0.22, 0.30), vec3(0.10, 0.14, 0.20), uThemeDark);
  vec3 giUpper = mix(vec3(0.44, 0.34, 0.20), vec3(0.22, 0.17, 0.11), uThemeDark);
  totalEmissiveRadiance += diffuseColor.rgb * mix(giLower, giUpper, smoothstep(0.36, 0.80, h01)) * 0.28;
}`);
      };
    }

    const rotundaWallMat = trackMat(new THREE.MeshStandardMaterial({
      map: wallTex,
      bumpMap: brushedBronzeBump,
      bumpScale: 0.18,
      roughness: 0.94,
      metalness: 0.02,
      envMapIntensity: 0.12,
      emissive: new THREE.Color("#0a0f14"),
      emissiveIntensity: 0.03,
      fog: false,
      transparent: true,
      opacity: 1.0,
      side: THREE.BackSide,
    }));
    attachRotundaChiaroscuroShader(rotundaWallMat, "wall", { grazeStrength: 0.22, shadowFloor: 0.16, oculusWarmth: 0.10, isBackSide: true });

    const rotundaDomeMat = trackMat(new THREE.MeshStandardMaterial({
      map: domeTex,
      roughness: 0.90,
      metalness: 0.02,
      envMapIntensity: 0.14,
      emissive: new THREE.Color("#16100a"),
      emissiveIntensity: 0.04,
      fog: false,
      transparent: true,
      opacity: 1.0,
      side: THREE.BackSide,
    }));
    attachRotundaChiaroscuroShader(rotundaDomeMat, "dome", { grazeStrength: 0.26, shadowFloor: 0.44, oculusWarmth: 0.28, isBackSide: true });

    const rotundaStoneMat = trackMat(new THREE.MeshStandardMaterial({
      color: new THREE.Color("#5a5c5c"),
      bumpMap: brushedBronzeBump,
      bumpScale: 0.20,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.12,
      emissive: new THREE.Color("#0c1014"),
      emissiveIntensity: 0.02,
      fog: false,
      transparent: true,
      opacity: 1.0,
    }));
    attachRotundaChiaroscuroShader(rotundaStoneMat, "stone", { grazeStrength: 0.26, shadowFloor: 0.18, oculusWarmth: 0.16, isBackSide: false });

    const oculusSkyUniforms = {
      uArmillary: sharedUniforms.uArmillary,
      uDescentFade: sharedUniforms.uDescentFade,
      uSkyTex: { value: null },
      uHasSkyTex: { value: 0.0 },
    };
    loadCathedralAssetTex("oculus_sky_360.webp", {
      srgb: true,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      onLoad: (tex) => {
        oculusSkyUniforms.uSkyTex.value = tex;
        oculusSkyUniforms.uHasSkyTex.value = 1.0;
      },
    });
    const rotundaOculusSkyMat = trackMat(new THREE.ShaderMaterial({
      uniforms: oculusSkyUniforms,
      vertexShader: `
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uArmillary;
        uniform float uDescentFade;
        uniform sampler2D uSkyTex;
        uniform float uHasSkyTex;
        varying vec3 vLocalPos;
        void main() {
          float vis = smoothstep(0.05, 0.85, uArmillary) * uDescentFade;
          if (vis < 0.01) discard;
          vec3 d = normalize(vLocalPos);
          float zenith = clamp((d.y - 0.35) / 0.65, 0.0, 1.0);
          vec3 fallbackCol = mix(vec3(0.68, 0.85, 0.94), vec3(0.26, 0.54, 0.78), pow(zenith, 0.68));
          vec3 col = fallbackCol;
          if (uHasSkyTex > 0.5) {
            // Equirectangular 360 sky dome sampling mapped smoothly across the oculus hemisphere
            float u = atan(d.z, d.x) / 6.2831853 + 0.5;
            float v = clamp(0.15 + zenith * 0.82, 0.02, 0.98);
            vec3 skySample = texture2D(uSkyTex, vec2(u, v)).rgb;
            col = mix(fallbackCol, skySample * vec3(0.96, 1.00, 1.05), 0.92);
          }
          gl_FragColor = vec4(col, vis * 0.99);
        }
      `,
      transparent: true,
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
    rotundaFloorMesh = rotundaFloor;
    rotundaGroup.add(rotundaFloor);

    // Concentric Inlaid Dark-Bronze Floor Rings (smooth matte dark bronze — zero grazing specular dash-aliasing)
    const inlaidRingMat = trackMat(new THREE.MeshBasicMaterial({
      color: new THREE.Color("#141210"),
      transparent: true,
      opacity: 0.92,
      fog: false,
    }));
    rotundaMaterials.push(inlaidRingMat);
    for (const ringFrac of [0.48, 0.66]) {
      const inlaidRing = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(rotundaFloorR * ringFrac, 0.14, 8, 144)),
        inlaidRingMat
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

    // Soft optical bloom halo spilling cool-cyan & warm-ivory daylight out from the Oculus rim
    const oculusBloomMat = trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uArmillary: sharedUniforms.uArmillary,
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
        uniform float uArmillary;
        uniform float uDescentFade;
        varying vec2 vUv;
        void main() {
          float vis = smoothstep(0.15, 0.90, uArmillary) * uDescentFade;
          if (vis < 0.01) discard;
          vec2 p = vUv * 2.0 - 1.0;
          float d = length(p);
          float bloom = exp(-d * d * 2.2) * smoothstep(1.0, 0.18, d);
          vec3 col = mix(vec3(0.98, 0.90, 0.72), vec3(0.92, 0.96, 0.96), exp(-d * d * 3.5));
          gl_FragColor = vec4(col, bloom * vis * 0.035);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }));
    const oculusBloomDisc = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(rotundaOculusR * 3.4, rotundaOculusR * 3.4)),
      oculusBloomMat
    );
    oculusBloomDisc.rotation.x = Math.PI * 0.5;
    oculusBloomDisc.position.y = rotundaDomeTopY - 0.35;
    oculusBloomDisc.renderOrder = 2;
    rotundaGroup.add(oculusBloomDisc);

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

    // Intricate Double-Tier 3D Gothic Petal & Rose Tracery inside the Skylight Oculus (8964.jpg top-center focal point)
    const oculusSpokes = 16;
    for (let k = 0; k < oculusSpokes; k++) {
      const a0 = (k / oculusSpokes) * Math.PI * 2;
      const a1 = ((k + 1) / oculusSpokes) * Math.PI * 2;
      const aMid = (a0 + a1) * 0.5;
      // Outer pointed gothic petal arch
      const mullionCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(a0) * rotundaOculusR * 0.99, rotundaDomeTopY, Math.sin(a0) * rotundaOculusR * 0.99),
        new THREE.Vector3(Math.cos(a0 + 0.04) * rotundaOculusR * 0.78, rotundaDomeTopY + 0.45, Math.sin(a0 + 0.04) * rotundaOculusR * 0.78),
        new THREE.Vector3(Math.cos(aMid) * rotundaOculusR * 0.62, rotundaDomeTopY + 0.72, Math.sin(aMid) * rotundaOculusR * 0.62),
        new THREE.Vector3(Math.cos(a1 - 0.04) * rotundaOculusR * 0.78, rotundaDomeTopY + 0.45, Math.sin(a1 - 0.04) * rotundaOculusR * 0.78),
        new THREE.Vector3(Math.cos(a1) * rotundaOculusR * 0.99, rotundaDomeTopY, Math.sin(a1) * rotundaOculusR * 0.99),
      ]);
      rotundaGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(mullionCurve, 18, 0.34, 8, false)), rotundaStoneMat));

      // Radial Gothic rib bar from outer rim to inner rose ring
      const spokeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(a0) * rotundaOculusR * 0.99, rotundaDomeTopY, Math.sin(a0) * rotundaOculusR * 0.99),
        new THREE.Vector3(Math.cos(a0) * rotundaOculusR * 0.66, rotundaDomeTopY + 0.65, Math.sin(a0) * rotundaOculusR * 0.66),
        new THREE.Vector3(Math.cos(a0) * rotundaOculusR * 0.34, rotundaDomeTopY + 1.05, Math.sin(a0) * rotundaOculusR * 0.34),
      ]);
      rotundaGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(spokeCurve, 12, 0.24, 6, false)), rotundaStoneMat));

      // Carved stone trefoil ringlet tucked inside each petal spandrel
      const trefoil = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(rotundaOculusR * 0.085, 0.14, 6, 18)), rotundaStoneMat);
      trefoil.rotation.x = Math.PI * 0.5;
      trefoil.position.set(Math.cos(aMid) * rotundaOculusR * 0.80, rotundaDomeTopY + 0.35, Math.sin(aMid) * rotundaOculusR * 0.80);
      rotundaGroup.add(trefoil);
    }
    const oculusCoreRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(rotundaOculusR * 0.34, 0.28, 10, 48)), rotundaStoneMat);
    oculusCoreRing.rotation.x = Math.PI * 0.5;
    oculusCoreRing.position.y = rotundaDomeTopY + 1.05;
    rotundaGroup.add(oculusCoreRing);

    // 16 High-Precision 3D Engaged Gothic Pilaster & Double-Molded Lancet Arch Bays
    const bayCount = 12;
    const pilasterGeo = trackGeo(new THREE.CylinderGeometry(1.05, 1.28, rotundaWallH, 14));
    const plinthGeo = trackGeo(new THREE.CylinderGeometry(1.68, 1.95, 3.2, 14));
    const capGeo = trackGeo(new THREE.CylinderGeometry(1.85, 1.18, 2.6, 14));
    const archRad = rotundaFloorR - 0.28;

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
      // Thick sculpted outer sandstone archivolt + inner recessed molding (carved bas-relief depth)
      bayGrp.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(leftArcCurve, 24, 0.88, 10, false)), rotundaStoneMat));
      bayGrp.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(rightArcCurve, 24, 0.88, 10, false)), rotundaStoneMat));
      const innerArchRad = rotundaFloorR - 0.12;
      const aLi = bayAng + (bayNext - bayAng) * 0.21;
      const aRi = bayNext - (bayNext - bayAng) * 0.21;
      const innerLeft = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(aLi) * innerArchRad, basePlinthY + 0.1, Math.sin(aLi) * innerArchRad),
        new THREE.Vector3(Math.cos(aLi) * innerArchRad, lancetSpringY - 0.8, Math.sin(aLi) * innerArchRad),
        new THREE.Vector3(Math.cos(bayMid) * innerArchRad, lancetApexY - 3.6, Math.sin(bayMid) * innerArchRad),
      ]);
      const innerRight = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(aRi) * innerArchRad, basePlinthY + 0.1, Math.sin(aRi) * innerArchRad),
        new THREE.Vector3(Math.cos(aRi) * innerArchRad, lancetSpringY - 0.8, Math.sin(aRi) * innerArchRad),
        new THREE.Vector3(Math.cos(bayMid) * innerArchRad, lancetApexY - 3.6, Math.sin(bayMid) * innerArchRad),
      ]);
      bayGrp.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(innerLeft, 18, 0.44, 8, false)), rotundaStoneMat));
      bayGrp.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(innerRight, 18, 0.44, 8, false)), rotundaStoneMat));
      // 3D Upper Lancet Gothic Tracery: slender central stone mullion, twin crossing sub-arches & upper rose ringlet
      const traceryRad = rotundaFloorR - 0.18;
      const traceryBaseY = basePlinthY + rotundaWallH * 0.44;
      const traceryMidY = basePlinthY + rotundaWallH * 0.70;
      const mullionH = (lancetApexY - 4.2) - traceryBaseY;
      const centMullion = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.22, 0.24, mullionH, 6)),
        rotundaStoneMat
      );
      centMullion.position.set(Math.cos(bayMid) * traceryRad, traceryBaseY + mullionH * 0.5, Math.sin(bayMid) * traceryRad);
      bayGrp.add(centMullion);
      const roseRing = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(2.35, 0.22, 6, 18)),
        rotundaStoneMat
      );
      roseRing.position.set(Math.cos(bayMid) * traceryRad, traceryMidY + 1.4, Math.sin(bayMid) * traceryRad);
      roseRing.rotation.y = -bayMid + Math.PI * 0.5;
      bayGrp.add(roseRing);
      const subArcL = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(aLi) * traceryRad, traceryBaseY, Math.sin(aLi) * traceryRad),
        new THREE.Vector3(Math.cos((aLi + bayMid) * 0.5) * traceryRad, traceryMidY - 1.2, Math.sin((aLi + bayMid) * 0.5) * traceryRad),
        new THREE.Vector3(Math.cos(bayMid) * traceryRad, traceryBaseY + 2.2, Math.sin(bayMid) * traceryRad),
      ]);
      const subArcR = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(aRi) * traceryRad, traceryBaseY, Math.sin(aRi) * traceryRad),
        new THREE.Vector3(Math.cos((aRi + bayMid) * 0.5) * traceryRad, traceryMidY - 1.2, Math.sin((aRi + bayMid) * 0.5) * traceryRad),
        new THREE.Vector3(Math.cos(bayMid) * traceryRad, traceryBaseY + 2.2, Math.sin(bayMid) * traceryRad),
      ]);
      bayGrp.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(subArcL, 12, 0.20, 6, false)), rotundaStoneMat));
      bayGrp.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(subArcR, 12, 0.20, 6, false)), rotundaStoneMat));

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

    // 12 Real 3D Parallax-Occlusion-Mapped (POM) + Tangent-Normal Relit Carved Limestone Dome Medallions
    const medallionSpecs = [
      { key: "eye", color: "medallion_eye.webp", depth: "medallion_eye_depth.webp", normal: "medallion_eye_normal.webp" },
      { key: "steed", color: "medallion_steed.webp", depth: "medallion_steed_depth.webp", normal: "medallion_steed_normal.webp" },
      { key: "sun", color: "medallion_sun.webp", depth: "medallion_sun_depth.webp", normal: "medallion_sun_normal.webp" },
    ];
    const medallionMats = medallionSpecs.map((ms) => {
      const mUniforms = {
        uArmillary: sharedUniforms.uArmillary,
        uDescentFade: sharedUniforms.uDescentFade,
        uThemeDark: sharedUniforms.uThemeDark,
        uKeyLightDir: sharedUniforms.uKeyLightDir,
        uColorMap: { value: null },
        uDepthMap: { value: null },
        uNormalMap: { value: null },
        uReady: { value: 0.0 },
        uPomScale: { value: 0.052 },
      };
      let loadedParts = 0;
      const markReady = () => {
        loadedParts += 1;
        if (loadedParts >= 3) mUniforms.uReady.value = 1.0;
      };
      loadCathedralAssetTex(ms.color, { srgb: true, onLoad: (t) => { mUniforms.uColorMap.value = t; markReady(); } });
      loadCathedralAssetTex(ms.depth, { srgb: false, onLoad: (t) => { mUniforms.uDepthMap.value = t; markReady(); } });
      loadCathedralAssetTex(ms.normal, { srgb: false, onLoad: (t) => { mUniforms.uNormalMap.value = t; markReady(); } });

      const mat = trackMat(new THREE.ShaderMaterial({
        uniforms: mUniforms,
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec3 vNormalW;
          varying vec3 vTangentW;
          varying vec3 vBitangentW;
          void main() {
            vUv = uv;
            vec4 wPos = modelMatrix * vec4(position, 1.0);
            vWorldPos = wPos.xyz;
            mat3 m3 = mat3(modelMatrix);
            vNormalW = normalize(m3 * vec3(0.0, 0.0, 1.0));
            vTangentW = normalize(m3 * vec3(1.0, 0.0, 0.0));
            vBitangentW = normalize(m3 * vec3(0.0, 1.0, 0.0));
            gl_Position = projectionMatrix * viewMatrix * wPos;
          }
        `,
        fragmentShader: `
          uniform float uArmillary;
          uniform float uDescentFade;
          uniform float uThemeDark;
          uniform vec3 uKeyLightDir;
          uniform sampler2D uColorMap;
          uniform sampler2D uDepthMap;
          uniform sampler2D uNormalMap;
          uniform float uReady;
          uniform float uPomScale;
          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec3 vNormalW;
          varying vec3 vTangentW;
          varying vec3 vBitangentW;
          void main() {
            float vis = smoothstep(0.08, 0.90, uArmillary) * uDescentFade;
            if (vis < 0.01 || uReady < 0.5) discard;
            vec3 N = normalize(vNormalW);
            vec3 T = normalize(vTangentW);
            vec3 B = normalize(vBitangentW);
            vec3 V = normalize(cameraPosition - vWorldPos);
            // View direction in medallion tangent space for Parallax Occlusion Mapping (POM)
            vec3 vTS = vec3(dot(V, T), dot(V, B), max(0.22, abs(dot(V, N))));
            vec2 pDir = (vTS.xy / vTS.z) * uPomScale;

            // 8-layer POM raymarch into carved stone relief heightfield
            const float numLayers = 8.0;
            float layerDepth = 1.0 / numLayers;
            float currLayer = 0.0;
            vec2 currUV = vUv;
            vec2 dUV = pDir / numLayers;
            float currH = 1.0 - texture2D(uDepthMap, currUV).r;
            for (int stepIdx = 0; stepIdx < 8; stepIdx++) {
              if (currLayer >= currH) break;
              currUV -= dUV;
              currH = 1.0 - texture2D(uDepthMap, clamp(currUV, 0.002, 0.998)).r;
              currLayer += layerDepth;
            }
            // Linear interpolation with previous layer for smooth carved relief depth
            vec2 prevUV = currUV + dUV;
            float afterDepth = currH - currLayer;
            float beforeDepth = (1.0 - texture2D(uDepthMap, clamp(prevUV, 0.002, 0.998)).r) - (currLayer - layerDepth);
            float weight = clamp(afterDepth / max(0.0001, afterDepth - beforeDepth), 0.0, 1.0);
            vec2 pomUV = clamp(mix(currUV, prevUV, weight), 0.0, 1.0);

            vec4 texel = texture2D(uColorMap, pomUV);
            if (texel.a < 0.12) discard;

            float heightVal = texture2D(uDepthMap, pomUV).r;
            vec3 nTS = normalize(texture2D(uNormalMap, pomUV).rgb * 2.0 - 1.0);
            nTS.xy *= 1.35;
            nTS = normalize(nTS);
            vec3 Ndetail = normalize(T * nTS.x + B * nTS.y + N * nTS.z);

            // Real-time architectural relighting: cool oculus key + warm golden dome bounce + carved groove AO
            vec3 L_oculus = normalize(vec3(-0.20, 0.92, 0.34));
            vec3 L_warm = normalize(vec3(0.0, -0.78, 0.0) - normalize(vWorldPos) * 0.45);
            float diffOculus = clamp(dot(Ndetail, L_oculus) * 0.55 + 0.45, 0.0, 1.0);
            float diffWarm = clamp(dot(Ndetail, L_warm), 0.0, 1.0);
            float spec = pow(clamp(dot(Ndetail, normalize(L_oculus + V)), 0.0, 1.0), 28.0) * 0.22;
            float grooveAO = mix(0.56, 1.06, smoothstep(0.08, 0.85, heightVal));

            // Harmonize pale carved limestone & verdigris tint with the warm aged dome vault + carved recess rim shadow
            float edgeDist = length(pomUV - vec2(0.5));
            float rimRecess = mix(0.62, 1.0, smoothstep(0.49, 0.41, edgeDist));
            vec3 baseStone = texel.rgb * vec3(0.74, 0.76, 0.66);
            vec3 litCol = baseStone * (vec3(0.72, 0.80, 0.82) * diffOculus * 0.84 + vec3(0.96, 0.76, 0.46) * diffWarm * 0.36) * grooveAO * rimRecess;
            litCol += vec3(0.98, 0.88, 0.66) * spec * heightVal * 0.85;
            litCol *= mix(0.88, 0.68, uThemeDark);
            gl_FragColor = vec4(litCol, texel.a * vis);
          }
        `,
        transparent: true,
        depthWrite: true,
        side: THREE.FrontSide,
      }));
      rotundaMaterials.push(mat);
      return mat;
    });

    const medallionGeo = trackGeo(new THREE.PlaneGeometry(radius * 2.35, radius * 2.35));
    const medPhi = 0.42 * Math.PI * 0.5;
    const medR = rotundaOculusR + (rotundaFloorR - rotundaOculusR) * Math.cos(medPhi) - 0.82;
    const medY = rotundaCorniceY + (rotundaDomeTopY - rotundaCorniceY) * Math.sin(medPhi);
    // Exact inward dome tangent normal at medPhi
    const dRdPhi = -(rotundaFloorR - rotundaOculusR) * Math.sin(medPhi);
    const dYdPhi = (rotundaDomeTopY - rotundaCorniceY) * Math.cos(medPhi);
    for (let k = 0; k < bayCount; k++) {
      const bayAng = (k / bayCount) * Math.PI * 2;
      const bayNext = ((k + 1) / bayCount) * Math.PI * 2;
      const bayMid = (bayAng + bayNext) * 0.5;
      const cm = Math.cos(bayMid);
      const sm = Math.sin(bayMid);
      const medMesh = new THREE.Mesh(medallionGeo, medallionMats[k % medallionMats.length]);
      medMesh.position.set(cm * medR, medY, sm * medR);
      // Compute inward normal pointing into the cathedral interior & align up along meridian
      const inNorm = new THREE.Vector3(-cm * dYdPhi, dRdPhi, -sm * dYdPhi).normalize();
      const targetPt = medMesh.position.clone().add(inNorm);
      medMesh.up.set(-cm * Math.sin(medPhi), Math.cos(medPhi), -sm * Math.sin(medPhi)).normalize();
      medMesh.lookAt(targetPt);
      rotundaBays[k].group.add(medMesh);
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
          float edgeSoft = pow(clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0), 1.85);
          float vFade = smoothstep(0.0, 0.16, vUv.y) * smoothstep(0.95, 0.32, vUv.y);
          float upperWarm = 0.72 + 0.38 * smoothstep(0.15, 0.82, vUv.y);
          // Discrete warm amber-gold Tyndall shafts streaming through the gothic oculus tracery
          float s1 = 0.5 + 0.5 * sin(vUv.x * 18.84955 + uOceanTime * 0.06);
          float s2 = 0.5 + 0.5 * sin(vUv.x * 37.69911 - uOceanTime * 0.04);
          float streak = 0.24 + 0.52 * pow(s1, 2.8) + 0.24 * pow(s2, 3.2);
          vec3 topIvory = vec3(1.0, 0.90, 0.66);
          vec3 botAmber = vec3(0.86, 0.64, 0.32);
          vec3 goldShaft = mix(botAmber, topIvory, smoothstep(0.08, 0.88, vUv.y));
          float alpha = vis * edgeSoft * vFade * upperWarm * streak * mix(0.115, 0.132, uThemeDark);
          gl_FragColor = vec4(goldShaft * alpha, 1.0);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
    }));

    // Sleek discrete diagonal amber-gold Tyndall shafts positioned behind the center plane (zero milky wash over bronze arms!)
    const godRaySpecs = [
      { topR: radius * 0.42, botR: radius * 1.15, h: radius * 10.2, pos: [-radius * 3.05, radius * 0.82, -radius * 2.55], rot: [0.03, 0.06, -0.27] },
      { topR: radius * 0.48, botR: radius * 1.26, h: radius * 10.5, pos: [-radius * 1.10, radius * 0.94, -radius * 3.05], rot: [0.03, 0.02, -0.25] },
      { topR: radius * 0.46, botR: radius * 1.22, h: radius * 10.5, pos: [radius * 1.15, radius * 0.92, -radius * 3.00], rot: [0.03, -0.04, -0.23] },
      { topR: radius * 0.40, botR: radius * 1.10, h: radius * 10.1, pos: [radius * 3.15, radius * 0.76, -radius * 2.40], rot: [0.04, -0.08, -0.21] },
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
    // 1. True 2048x2048 Shadow-Casting Oculus SpotLight (dramatic chiaroscuro key casting real shadows onto floor & walls)
    oculusKeyLight = new THREE.SpotLight("#ffebd0", 4.4, radius * 32.0, Math.PI * 0.34, 0.64, 0.88);
    oculusKeyLight.position.set(-radius * 2.25, radius * 6.6, -radius * 0.85);
    oculusKeyLight.target.position.set(0, basePlinthY, 0);
    oculusKeyLight.castShadow = true;
    oculusKeyLight.shadow.mapSize.set(2048, 2048);
    oculusKeyLight.shadow.camera.near = radius * 1.2;
    oculusKeyLight.shadow.camera.far = radius * 18.0;
    oculusKeyLight.shadow.bias = -0.00045;
    oculusKeyLight.shadow.normalBias = 0.035;
    rotundaGroup.add(oculusKeyLight);
    rotundaGroup.add(oculusKeyLight.target);

    // 2. Restrained Warm Floor Bounce Light (kept low so cast shadows stay crisp and deep)
    warmFloorBounceLight = new THREE.PointLight("#f0c682", 0.52, radius * 22.0, 1.25);
    warmFloorBounceLight.position.set(-radius * 0.5, basePlinthY + radius * 1.1, radius * 1.2);
    rotundaGroup.add(warmFloorBounceLight);

    // 2b. 16-View Hemispherical Impostor Robed Astronomer Scholars (Spherical Billboard + Dual-Ring Interpolation + Normal Relighting + Real Mirror Reflections)
    const scholarShadowMat = trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uArmillary: sharedUniforms.uArmillary,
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
        uniform float uArmillary;
        uniform float uDescentFade;
        varying vec2 vUv;
        void main() {
          float vis = smoothstep(0.08, 0.90, uArmillary) * uDescentFade;
          vec2 p = (vUv - 0.5) * 2.0;
          float r2 = dot(p, p);
          if (r2 >= 1.0) discard;
          // Soft radial Gaussian ambient-occlusion contact shadow with zero hard disk edge
          float alpha = exp(-r2 * 4.4) * smoothstep(1.0, 0.18, r2) * 0.44 * vis;
          gl_FragColor = vec4(0.04, 0.06, 0.09, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    }));
    rotundaMaterials.push(scholarShadowMat);

    // Shared 16-view (4x4) RGBA + tangent-space normal atlas pairs loaded once per character archetype
    const scholarAtlasSets = {
      dark: {
        albedoFile: "scholar_dark_16view_atlas.webp",
        normalFile: "scholar_dark_16view_normal.webp",
        uAlbedo: { value: null },
        uNormal: { value: null },
        uReady: { value: 0.0 },
        uHasNormal: { value: 0.0 },
      },
      warm: {
        albedoFile: "scholar_warm_16view_atlas.webp",
        normalFile: "scholar_warm_16view_normal.webp",
        uAlbedo: { value: null },
        uNormal: { value: null },
        uReady: { value: 0.0 },
        uHasNormal: { value: 0.0 },
      },
    };

    for (const key of Object.keys(scholarAtlasSets)) {
      const s = scholarAtlasSets[key];
      loadCathedralAssetTex(s.albedoFile, {
        srgb: true,
        generateMipmaps: false,
        onLoad: (tex) => {
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          s.uAlbedo.value = tex;
          s.uReady.value = 1.0;
        },
      });
      loadCathedralAssetTex(s.normalFile, {
        srgb: false,
        generateMipmaps: false,
        onLoad: (tex) => {
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          s.uNormal.value = tex;
          s.uHasNormal.value = 1.0;
        },
      });
    }

    const createScholarImpostorMat = (atlasKey, facingYaw, quadSize, tintHex = "#e2d8cc", rimStrength = 0.55, distFade = 1.0) => {
      const s = scholarAtlasSets[atlasKey] || scholarAtlasSets.dark;
      const uObj = {
        uArmillary: sharedUniforms.uArmillary,
        uDescentFade: sharedUniforms.uDescentFade,
        uThemeDark: sharedUniforms.uThemeDark,
        uAtlas: s.uAlbedo,
        uNormalAtlas: s.uNormal,
        uReady: s.uReady,
        uHasNormal: s.uHasNormal,
        uFacingYaw: { value: facingYaw },
        uQuadSize: { value: quadSize },
        uTint: { value: new THREE.Color(tintHex) },
        uRimStrength: { value: rimStrength },
        uDistFade: { value: distFade },
      };

      const mat = trackMat(new THREE.ShaderMaterial({
        uniforms: uObj,
        vertexShader: `
          uniform float uQuadSize;
          varying vec2 vUv;
          varying vec3 vCenterW;
          varying vec3 vCamRightW;
          varying vec3 vCamUpW;
          varying vec3 vCamFwdW;
          void main() {
            vUv = uv;
            // World-space centroid of the scholar
            vec3 centerW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
            vCenterW = centerW;
            // Extract true camera right/up/forward vectors from viewMatrix:
            // automatically performs full Spherical Billboarding (Yaw + Pitch) in BOTH main camera and mirrorCam!
            vec3 camRight = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
            vec3 camUp    = normalize(vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]));
            vec3 camFwd   = normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]));
            vCamRightW = camRight;
            vCamUpW = camUp;
            vCamFwdW = camFwd;

            vec2 localOffset = (uv - 0.5) * uQuadSize;
            vec3 worldPos = centerW + camRight * localOffset.x + camUp * localOffset.y;
            gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uArmillary;
          uniform float uDescentFade;
          uniform float uThemeDark;
          uniform sampler2D uAtlas;
          uniform sampler2D uNormalAtlas;
          uniform float uReady;
          uniform float uHasNormal;
          uniform float uFacingYaw;
          uniform vec3 uTint;
          uniform float uRimStrength;
          uniform float uDistFade;

          varying vec2 vUv;
          varying vec3 vCenterW;
          varying vec3 vCamRightW;
          varying vec3 vCamUpW;
          varying vec3 vCamFwdW;

          const float PI = 3.14159265359;
          const float TAU = 6.28318530718;

          vec2 cellToAtlasUv(float cellIdx, vec2 localUv) {
            float col = mod(cellIdx, 4.0);
            float row = floor(cellIdx * 0.25);
            vec2 clamped = clamp(localUv, vec2(0.004), vec2(0.996));
            float u = (col + clamped.x) * 0.25;
            float v = 1.0 - (row + 1.0 - clamped.y) * 0.25;
            return vec2(u, v);
          }

          vec2 rotateUv(vec2 uv, float ang) {
            vec2 p = uv - 0.5;
            float c = cos(ang);
            float s = sin(ang);
            return vec2(p.x * c - p.y * s, p.x * s + p.y * c) + 0.5;
          }

          void sampleCell(float cellIdx, vec2 localUv, out vec4 rgba, out vec3 nrm) {
            vec2 auv = cellToAtlasUv(cellIdx, localUv);
            rgba = texture2D(uAtlas, auv);
            if (uHasNormal > 0.5) {
              nrm = texture2D(uNormalAtlas, auv).xyz * 2.0 - 1.0;
            } else {
              nrm = vec3(0.0, 0.0, 1.0);
            }
          }

          void sampleRing(float baseIdx, float count, float azNorm, vec2 localUv, out vec4 outRgba, out vec3 outNrm) {
            float f = azNorm * count;
            float i0 = mod(floor(f), count);
            float i1 = mod(i0 + 1.0, count);
            float t = smoothstep(0.36, 0.64, fract(f));
            vec4 c0, c1;
            vec3 n0, n1;
            sampleCell(baseIdx + i0, localUv, c0, n0);
            sampleCell(baseIdx + i1, localUv, c1, n1);
            // Premultiplied-alpha blend prevents dark/white fringe during view transitions
            float a = mix(c0.a, c1.a, t);
            vec3 rgb = mix(c0.rgb * c0.a, c1.rgb * c1.a, t) / max(a, 0.001);
            outRgba = vec4(rgb, a);
            outNrm = normalize(mix(n0, n1, t) + vec3(0.0, 0.0, 0.001));
          }

          void sampleTopRing(float azRad, vec2 localUv, out vec4 outRgba, out vec3 outNrm) {
            // Keep Ring 3 (78 deg high-angle) strictly upright along camera +Up so standing figures never tilt diagonally
            float cosAz = cos(azRad);
            float wFront = smoothstep(0.28, -0.28, cosAz);
            vec4 c0, c1;
            vec3 n0, n1;
            sampleCell(14.0, localUv, c0, n0);
            sampleCell(15.0, localUv, c1, n1);
            float a = mix(c0.a, c1.a, wFront);
            vec3 rgb = mix(c0.rgb * c0.a, c1.rgb * c1.a, wFront) / max(a, 0.001);
            outRgba = vec4(rgb, a);
            outNrm = normalize(mix(n0, n1, wFront) + vec3(0.0, 0.0, 0.001));
          }

          void main() {
            float vis = smoothstep(0.08, 0.90, uArmillary) * uDescentFade;
            if (vis < 0.01 || uReady < 0.5) discard;

            // Compute camera direction in scholar's local world-oriented frame
            vec3 toCam = normalize(cameraPosition - vCenterW);
            vec3 fwd = vec3(sin(uFacingYaw), 0.0, cos(uFacingYaw));
            vec3 rightVec = vec3(fwd.z, 0.0, -fwd.x); // cross(fwd, +Y)
            // az = 0 behind scholar (-fwd), +90 deg scholar's right (+rightVec), 180 deg front (+fwd), 270 deg left (-rightVec)
            float backDot = dot(toCam, -fwd);
            float rightDot = dot(toCam, rightVec);
            float azRad = atan(rightDot, backDot); // [-PI, PI]
            float azNorm = fract((azRad / TAU) + 1.0); // [0, 1)

            // Elevation angle: mirrorCam (below floor, toCam.y < 0) clamps to 0 deg -> crisp upright Ring 1 silhouette
            float elevDeg = degrees(asin(clamp(toCam.y, 0.0, 1.0)));

            vec4 finalRgba;
            vec3 finalNrm;

            if (elevDeg <= 5.0) {
              sampleRing(0.0, 8.0, azNorm, vUv, finalRgba, finalNrm);
            } else if (elevDeg < 42.0) {
              float w = smoothstep(18.0, 34.0, elevDeg);
              vec4 r1c, r2c; vec3 r1n, r2n;
              sampleRing(0.0, 8.0, azNorm, vUv, r1c, r1n);
              sampleRing(8.0, 6.0, azNorm, vUv, r2c, r2n);
              float a = mix(r1c.a, r2c.a, w);
              vec3 rgb = mix(r1c.rgb * r1c.a, r2c.rgb * r2c.a, w) / max(a, 0.001);
              finalRgba = vec4(rgb, a);
              finalNrm = normalize(mix(r1n, r2n, w) + vec3(0.0, 0.0, 0.001));
            } else if (elevDeg < 78.0) {
              float w = smoothstep(54.0, 66.0, elevDeg);
              vec4 r2c, r3c; vec3 r2n, r3n;
              sampleRing(8.0, 6.0, azNorm, vUv, r2c, r2n);
              sampleTopRing(azRad, vUv, r3c, r3n);
              float a = mix(r2c.a, r3c.a, w);
              vec3 rgb = mix(r2c.rgb * r2c.a, r3c.rgb * r3c.a, w) / max(a, 0.001);
              finalRgba = vec4(rgb, a);
              finalNrm = normalize(mix(r2n, r3n, w) + vec3(0.0, 0.0, 0.001));
            } else {
              sampleTopRing(azRad, vUv, finalRgba, finalNrm);
            }

            if (finalRgba.a < 0.16) discard;

            // Transform tangent-space normal into world space via billboard T, B, N
            vec3 worldN = normalize(
              vCamRightW * finalNrm.x +
              vCamUpW * finalNrm.y +
              vCamFwdW * max(finalNrm.z, 0.25)
            );

            // Cathedral real-time relighting: oculus cool skylight + warm golden central dome bounce + rim
            vec3 oculusDir = normalize(vec3(0.08, 0.96, 0.12));
            vec3 goldenHubDir = normalize(vec3(-vCenterW.x, 12.0, -vCenterW.z));
            float ndlSky = clamp(dot(worldN, oculusDir) * 0.5 + 0.5, 0.0, 1.0);
            float ndlGold = clamp(dot(worldN, goldenHubDir), 0.0, 1.0);
            float rim = pow(1.0 - clamp(dot(worldN, toCam), 0.0, 1.0), 2.4);

            float groundAO = mix(0.68, 1.0, smoothstep(0.03, 0.22, vUv.y));
            // Relax groundAO at steep top-down angles so robe hem stays evenly lit from above
            groundAO = mix(groundAO, 1.0, smoothstep(35.0, 68.0, elevDeg));

            vec3 lightEnv = vec3(0.56, 0.62, 0.68) * ndlSky
                          + vec3(0.54, 0.44, 0.26) * ndlGold
                          + vec3(0.24, 0.27, 0.30);
            vec3 col = finalRgba.rgb * uTint * lightEnv * groundAO * mix(0.92, 0.76, uThemeDark);
            col += vec3(1.00, 0.84, 0.50) * rim * uRimStrength * 0.34;
            col = mix(vec3(0.07, 0.10, 0.14), col, uDistFade);

            gl_FragColor = vec4(col, finalRgba.a * vis);
          }
        `,
        transparent: true,
        depthWrite: true,
        side: THREE.DoubleSide,
      }));
      rotundaMaterials.push(mat);
      return mat;
    };

    const addScholarImpostor = (vx, vz, h, atlasKey, opts = {}) => {
      const vg = new THREE.Group();
      vg.position.set(vx, basePlinthY, vz);
      // Default facing inward toward central orrery (0, 0), with optional yaw offset
      const baseFacing = Math.atan2(-vx, -vz);
      const facingYaw = (opts.facingYaw !== undefined && opts.facingYaw !== null)
        ? opts.facingYaw
        : (baseFacing + (opts.yawOffset ?? 0));

      // Ring 1 character height occupies 444/512 = 0.8672 of square cell; feet sit at v = 0.0508
      const quadSize = h * 1.153;
      const mat = createScholarImpostorMat(
        atlasKey,
        facingYaw,
        quadSize,
        opts.tint || "#e4dad0",
        opts.rim ?? 0.55,
        opts.distFade ?? 1.0
      );

      // Centroid anchored at y = h * 0.518 so feet touch floorY exactly at eye level and pivot smoothly at waist when viewed top-down
      const geo = trackGeo(new THREE.PlaneGeometry(1.0, 1.0));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, h * 0.518, 0);
      mesh.frustumCulled = false; // vertex shader expands quad in world space
      mesh.renderOrder = 1;
      vg.add(mesh);

      // Soft circular ground contact shadow anchored flush on marble floor
      const shGeo = trackGeo(new THREE.PlaneGeometry(h * 0.64, h * 0.64));
      const sh = new THREE.Mesh(shGeo, scholarShadowMat);
      sh.rotation.x = -Math.PI * 0.5;
      sh.position.set(0, 0.024, 0);
      vg.add(sh);

      rotundaGroup.add(vg);
      scholarStandees.push({ group: vg, mesh, facingYaw });
    };

    // Match 8964.jpg's iconic human scale anchors — every scholar is a full 16-View Hemispherical Impostor
    addScholarImpostor(radius * 1.48, radius * 3.85, radius * 0.96, "dark", { tint: "#c8bcb0", rim: 0.64, yawOffset: 0.08 });
    addScholarImpostor(radius * 2.95, radius * 3.25, radius * 0.82, "warm", { tint: "#e6d2b2", rim: 0.84, yawOffset: -0.14 });
    // Left foreground scholar pair standing together gazing upward at the central orrery
    addScholarImpostor(-radius * 2.86, radius * 3.82, radius * 0.84, "dark", { tint: "#bcc8d8", rim: 0.56, yawOffset: -0.12 });
    addScholarImpostor(-radius * 2.40, radius * 3.66, radius * 0.78, "warm", { tint: "#cfd6de", rim: 0.52, yawOffset: 0.16 });
    // Mid-ground left-center scholar
    addScholarImpostor(-radius * 1.48, radius * 2.15, radius * 0.58, "warm", { tint: "#c4b49c", rim: 0.44, distFade: 0.90, yawOffset: 0.10 });
    // Distant scholar pair near far-left colonnade emphasizing cavernous cathedral scale
    addScholarImpostor(-radius * 4.65, radius * 1.55, radius * 0.50, "dark", { tint: "#9aa4b0", rim: 0.24, distFade: 0.78 });
    addScholarImpostor(-radius * 4.10, radius * 1.25, radius * 0.46, "warm", { tint: "#a49c92", rim: 0.22, distFade: 0.76 });

    // 3. Cool Stone Perimeter Fill Light creating warm-gold vs. cool-bluestone depth contrast
    coolStoneFillLight = new THREE.PointLight("#9ab8cc", 0.72, radius * 16.0, 1.3);
    coolStoneFillLight.position.set(-radius * 3.2, radius * 0.6, -radius * 2.6);
    rotundaGroup.add(coolStoneFillLight);

    armillaryGroup.add(rotundaGroup);

    // 1a-0) Subtle Warm Golden Backlit Corona strictly BEHIND Central Planet (zero tint on natural 4K planet surface!)
    const centralBackHaloMat = trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uArmillary: sharedUniforms.uArmillary,
        uDescentFade: sharedUniforms.uDescentFade,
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
        uniform float uArmillary;
        uniform float uDescentFade;
        uniform float uThemeDark;
        varying vec2 vUv;
        void main() {
          float vis = smoothstep(0.12, 0.90, uArmillary) * uDescentFade;
          if (vis < 0.01) discard;
          vec2 p = vUv * 2.0 - 1.0;
          // Slightly shifted upward so the warm backlit aureole crowns the top rim of the central planet like 8964.jpg
          vec2 q = p - vec2(0.0, 0.12);
          float d = length(q);
          float crown = exp(-d * d * 4.2) * smoothstep(1.0, 0.15, d);
          float rimRing = exp(-pow((d - 0.38) / 0.14, 2.0)) * 0.55;
          vec3 goldHalo = mix(vec3(1.0, 0.78, 0.34), vec3(1.0, 0.94, 0.72), exp(-d * d * 5.0));
          float alpha = (crown * 0.42 + rimRing * 0.24) * vis * mix(0.58, 0.48, uThemeDark);
          gl_FragColor = vec4(goldHalo * alpha, 1.0);
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }));
    const centralBackHaloMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(radius * 4.4, radius * 4.4)),
      centralBackHaloMat
    );
    centralBackHaloMesh.name = "central_backlit_golden_halo";
    centralBackHaloMesh.renderOrder = 2;
    armillaryGroup.add(centralBackHaloMesh);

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

    // 1a-halo) Soft Warm Golden Backlit Halo behind Central World (8964.jpg luminous centerpiece aura)
    const haloMat = trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uArmillary: sharedUniforms.uArmillary,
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
        uniform float uArmillary;
        uniform float uDescentFade;
        varying vec2 vUv;
        void main() {
          float vis = smoothstep(0.15, 0.90, uArmillary) * uDescentFade;
          if (vis < 0.01) discard;
          vec2 p = vUv * 2.0 - 1.0;
          float d = length(p);
          float glow = exp(-d * d * 2.6) * smoothstep(1.0, 0.15, d);
          vec3 col = mix(vec3(1.0, 0.78, 0.36), vec3(1.0, 0.95, 0.74), exp(-d * d * 5.0));
          gl_FragColor = vec4(col, glow * vis * 0.20);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    const centralHalo = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(radius * 4.2, radius * 4.2)), haloMat);
    centralHalo.position.set(0, radius * 0.32, -radius * 1.15);
    centralHalo.renderOrder = 1;
    armillaryGroup.add(centralHalo);

    // 1b) Slender Stepped Architectural Dark-Bronze Central Spine (strict 8964.jpg silhouette)
    // Top cleanly terminates at -radius * 1.15 so r <= 1.12 * R is 100% open for live CDLOD planet!
    const colProfile = [
      new THREE.Vector2(0.01, basePlinthY),
      new THREE.Vector2(radius * 0.50, basePlinthY),
      new THREE.Vector2(radius * 0.42, basePlinthY + radius * 0.25),
      new THREE.Vector2(radius * 0.30, basePlinthY + radius * 0.55),
      new THREE.Vector2(radius * 0.22, -radius * 2.25),
      new THREE.Vector2(radius * 0.20, -radius * 1.75),
      new THREE.Vector2(radius * 0.30, -radius * 1.48),
      new THREE.Vector2(radius * 0.20, -radius * 1.32),
      new THREE.Vector2(radius * 0.24, -radius * 1.20),
      new THREE.Vector2(radius * 0.16, -radius * 1.15),
    ];
    const mainColumn = new THREE.Mesh(
      trackGeo(new THREE.LatheGeometry(colProfile, 36)),
      darkOxidizedBronzeMat
    );
    mainColumn.castShadow = true;
    mainColumn.receiveShadow = true;
    armillaryGroup.add(mainColumn);

    // 1c) Recessed Dark Mechanical Floor Pit + Giant Half-Sunk Spoked Cogwheel (Right) + Engine Towers (Left) + Gothic Buttress Arch
    const pitRim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(radius * 2.35, 0.20, 10, 72)),
      darkOxidizedBronzeMat
    );
    pitRim.rotation.x = Math.PI * 0.5;
    pitRim.position.y = basePlinthY + 0.12;
    armillaryGroup.add(pitRim);

    const pitWell = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(radius * 2.32, 64)),
      trackMat(new THREE.MeshBasicMaterial({ color: "#0b0a09", fog: false, transparent: true, opacity: 0.98 }))
    );
    pitWell.rotation.x = -Math.PI * 0.5;
    pitWell.position.y = basePlinthY + 0.03;
    armillaryGroup.add(pitWell);

    // Sweeping dark-bronze Gothic arch structural buttress framing the central machinery pit (matches 8964.jpg)
    const pitArchCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-radius * 1.55, basePlinthY, -radius * 0.10),
      new THREE.Vector3(-radius * 1.25, basePlinthY + radius * 1.10, -radius * 0.10),
      new THREE.Vector3(0, basePlinthY + radius * 1.72, -radius * 0.10),
      new THREE.Vector3(radius * 1.25, basePlinthY + radius * 1.10, -radius * 0.10),
      new THREE.Vector3(radius * 1.55, basePlinthY, -radius * 0.10),
    ]);
    armillaryGroup.add(new THREE.Mesh(
      buildTaperedGothicBeam(pitArchCurve, (u) => 0.18 + 0.08 * Math.sin(u * Math.PI), 40, 8),
      darkOxidizedBronzeMat
    ));

    // Giant half-sunk vertical spoked cogwheel emerging from the right side of the pit (icon of 8964.jpg!)
    const giantPitGear = new THREE.Group();
    const gpR = radius * 1.28;
    giantPitGear.position.set(radius * 1.02, basePlinthY + radius * 0.06, radius * 0.30);
    giantPitGear.rotation.y = -0.14;
    giantPitGear.add(new THREE.Mesh(trackGeo(new THREE.TorusGeometry(gpR, 0.24, 10, 56)), darkOxidizedBronzeMat));
    giantPitGear.add(new THREE.Mesh(trackGeo(new THREE.TorusGeometry(gpR * 0.74, 0.12, 8, 40)), patinatedBronzeMat));
    giantPitGear.add(new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(gpR * 0.22, gpR * 0.24, 0.52, 16)), darkOxidizedBronzeMat).rotateX(Math.PI * 0.5));
    for (let sp = 0; sp < 8; sp++) {
      const sa = (sp / 8) * Math.PI * 2;
      const spoke = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, gpR * 1.88, 0.28)), darkOxidizedBronzeMat);
      spoke.rotation.z = sa;
      giantPitGear.add(spoke);
    }
    for (let t = 0; t < 28; t++) {
      const ta = (t / 28) * Math.PI * 2;
      const tooth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.30, 0.40, 0.42)), patinatedBronzeMat);
      tooth.position.set(Math.cos(ta) * (gpR + 0.26), Math.sin(ta) * (gpR + 0.26), 0);
      tooth.rotation.z = ta - Math.PI * 0.5;
      giantPitGear.add(tooth);
    }
    armillaryGroup.add(giantPitGear);
    animatedGears.push({ obj: giantPitGear, axis: "z", speed: -0.032 });

    // Secondary smaller dark-bronze meshing gear tucked slightly behind the giant pit gear
    const subPitGear = new THREE.Mesh(
      buildSpokedGearGeometry(radius * 0.68, radius * 0.46, 18, 0.22, 0.32, 6),
      darkOxidizedBronzeMat
    );
    subPitGear.position.set(radius * 1.72, basePlinthY + radius * 0.28, -radius * 0.15);
    subPitGear.rotation.y = -0.22;
    armillaryGroup.add(subPitGear);
    animatedGears.push({ obj: subPitGear, axis: "z", speed: 0.062 });

    // Low, intricate stepped clockwork gearbox housings, domed pressure drums & horizontal linkage shafts (8964.jpg airy pit silhouette)
    const engineSpecs = [
      { x: -0.62, z: 0.22, r: 0.22, h: 0.82 },
      { x: -0.96, z: 0.12, r: 0.18, h: 0.62 },
      { x: -1.26, z: 0.24, r: 0.15, h: 0.44 },
      { x: -0.42, z: 0.52, r: 0.14, h: 0.56 },
      { x: -0.82, z: -0.32, r: 0.20, h: 0.72 },
      { x: 0.38, z: -0.40, r: 0.17, h: 0.58 },
    ];
    for (const es of engineSpecs) {
      const cyl = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(es.r * radius * 0.92, es.r * radius * 1.04, es.h * radius, 16)),
        darkOxidizedBronzeMat
      );
      cyl.position.set(es.x * radius, basePlinthY + es.h * radius * 0.5, es.z * radius);
      armillaryGroup.add(cyl);
      // Stepped flange ring + low hemispherical dome cap + slim vertical finial rod (no chunky pencil cones!)
      const collar = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(es.r * radius * 0.96, 0.055, 8, 20)),
        patinatedBronzeMat
      );
      collar.rotation.x = Math.PI * 0.5;
      collar.position.set(es.x * radius, basePlinthY + es.h * radius * 0.94, es.z * radius);
      armillaryGroup.add(collar);
      const domeCap = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(es.r * radius * 0.90, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)),
        patinatedBronzeMat
      );
      domeCap.position.set(es.x * radius, basePlinthY + es.h * radius, es.z * radius);
      armillaryGroup.add(domeCap);
      const pipe = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.025, 0.032, radius * 0.34, 6)),
        patinatedBronzeMat
      );
      pipe.position.set(es.x * radius, basePlinthY + es.h * radius + es.r * radius * 0.9 + radius * 0.15, es.z * radius);
      armillaryGroup.add(pipe);
    }
    // Small meshing vertical escapement wheel on the left pit side balancing the right giant cogwheel
    const leftPitWheel = new THREE.Mesh(
      buildSpokedGearGeometry(radius * 0.52, radius * 0.34, 16, 0.16, 0.24, 6),
      darkOxidizedBronzeMat
    );
    leftPitWheel.position.set(-radius * 0.92, basePlinthY + radius * 0.36, radius * 0.54);
    leftPitWheel.rotation.y = 0.24;
    armillaryGroup.add(leftPitWheel);
    animatedGears.push({ obj: leftPitWheel, axis: "z", speed: 0.075 });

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

    const galRailTop = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(galOuterR - 0.08, 0.072, 8, 112)), patinatedBronzeMat);
    galRailTop.rotation.x = Math.PI / 2;
    galRailTop.position.y = galleryY + 0.58;
    armillaryGroup.add(galRailTop);

    const galRailMid = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(galOuterR - 0.08, 0.048, 6, 112)), darkOxidizedBronzeMat);
    galRailMid.rotation.x = Math.PI / 2;
    galRailMid.position.y = galleryY + 0.30;
    armillaryGroup.add(galRailMid);

    const finePostGeo = trackGeo(new THREE.CylinderGeometry(0.046, 0.054, 0.58, 6));
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      const gp = new THREE.Mesh(finePostGeo, darkOxidizedBronzeMat);
      gp.position.set(Math.cos(a) * (galOuterR - 0.08), galleryY + 0.29, Math.sin(a) * (galOuterR - 0.08));
      armillaryGroup.add(gp);
    }

    const rampTurns = 0.58;
    const rampSegs = 96;
    const rampWidth = radius * 0.32;
    const rampStartAng = -0.38;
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
          trackGeo(new THREE.CylinderGeometry(0.12, 0.055, 0.22, 8)),
          patinatedBronzeMat
        );
        capCollar.position.set(c * rMid, yVal - 0.12, s * rMid);
        armillaryGroup.add(capCollar);
        // Pair of delicate curved Gothic arch spandrel brackets flaring from pillar top under the ramp
        const tX = -s;
        const tZ = c;
        for (const dir of [-1, 1]) {
          const spCurve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(c * rMid, yVal - radius * 0.42, s * rMid),
            new THREE.Vector3(c * rMid + tX * radius * 0.16 * dir, yVal - radius * 0.16, s * rMid + tZ * radius * 0.16 * dir),
            new THREE.Vector3(c * rMid + tX * radius * 0.38 * dir, yVal - 0.04, s * rMid + tZ * radius * 0.38 * dir),
          ]);
          armillaryGroup.add(new THREE.Mesh(
            trackGeo(new THREE.TubeGeometry(spCurve, 10, 0.036, 5, false)),
            darkOxidizedBronzeMat
          ));
        }
      }

      if (i % 2 === 0) {
        const postO = new THREE.Mesh(finePostGeo, darkOxidizedBronzeMat);
        postO.position.set(c * rOut, yVal + 0.29, s * rOut);
        armillaryGroup.add(postO);
      }
      if (i % 4 === 0) {
        const postI = new THREE.Mesh(finePostGeo, darkOxidizedBronzeMat);
        postI.position.set(c * rIn, yVal + 0.29, s * rIn);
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
    const rampMat = trackMat(new THREE.MeshStandardMaterial({
      color: new THREE.Color("#120f0b"),
      emissive: new THREE.Color("#040302"),
      emissiveIntensity: 0.03,
      bumpMap: brushedBronzeBump,
      bumpScale: 0.04,
      roughness: 0.46,
      metalness: 0.74,
      envMapIntensity: 0.08,
      fog: false,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1.0,
    }));
    attachBronzeSheenShader(rampMat, "ramp", 0.30, "#e8c87e");
    const rampMesh = new THREE.Mesh(trackGeo(rampGeo), rampMat);
    armillaryGroup.add(rampMesh);
    armillaryPlanetHardware.push({ obj: rampMesh, mat: rampMesh.material });

    const outerRailTopMesh = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPtsOuterTop), 96, 0.088, 8, false)),
      patinatedBronzeMat
    );
    armillaryGroup.add(outerRailTopMesh);

    const outerRailMidMesh = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPtsOuterMid), 96, 0.056, 6, false)),
      darkOxidizedBronzeMat
    );
    armillaryGroup.add(outerRailMidMesh);

    const innerRailMesh = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPtsInnerTop), 96, 0.072, 8, false)),
      darkOxidizedBronzeMat
    );
    armillaryGroup.add(innerRailMesh);

    // Bold dark-bronze outer ramp stringer fascia beam (eliminates thin paper edge & stabilizes silhouette)
    const fasciaPts = railPtsOuterTop.map((p) => new THREE.Vector3(p.x, p.y - 0.62, p.z));
    const outerFasciaMesh = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(fasciaPts), 96, 0.16, 6, false)),
      darkOxidizedBronzeMat
    );
    armillaryGroup.add(outerFasciaMesh);

    // Sculpted Double-Tier Dark-Bronze Gothic Crescent-Filigree Entrance Gate at the foot of the spiral ramp (8964.jpg)
    const footAng = rampStartAng + Math.PI * 2 * rampTurns;
    const footR = radius * (1.88 + 0.88);
    const footC = Math.cos(footAng);
    const footS = Math.sin(footAng);
    const archHalfW = rampWidth * 0.74;
    const outerArchCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(footC * (footR - archHalfW), basePlinthY, footS * (footR - archHalfW)),
      new THREE.Vector3(footC * (footR - archHalfW * 0.92), basePlinthY + radius * 0.54, footS * (footR - archHalfW * 0.92)),
      new THREE.Vector3(footC * footR, basePlinthY + radius * 0.92, footS * footR),
      new THREE.Vector3(footC * (footR + archHalfW * 0.92), basePlinthY + radius * 0.54, footS * (footR + archHalfW * 0.92)),
      new THREE.Vector3(footC * (footR + archHalfW), basePlinthY, footS * (footR + archHalfW)),
    ]);
    armillaryGroup.add(new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(outerArchCurve, 32, 0.068, 6, false)),
      darkOxidizedBronzeMat
    ));
    const innerArchCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(footC * (footR - archHalfW * 0.80), basePlinthY + radius * 0.14, footS * (footR - archHalfW * 0.80)),
      new THREE.Vector3(footC * (footR - archHalfW * 0.55), basePlinthY + radius * 0.62, footS * (footR - archHalfW * 0.55)),
      new THREE.Vector3(footC * footR, basePlinthY + radius * 0.76, footS * footR),
      new THREE.Vector3(footC * (footR + archHalfW * 0.55), basePlinthY + radius * 0.62, footS * (footR + archHalfW * 0.55)),
      new THREE.Vector3(footC * (footR + archHalfW * 0.80), basePlinthY + radius * 0.14, footS * (footR + archHalfW * 0.80)),
    ]);
    armillaryGroup.add(new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(innerArchCurve, 28, 0.044, 6, false)),
      patinatedBronzeMat
    ));

    // 1e) MONUMENTAL 2x-Span Gothic Knife-Blade Cantilever Arms with Openwork Truss Webs & Giant Gear Elbows
    for (let i = 0; i < planetArchSpecs.length; i++) {
      const sp = planetArchSpecs[i];
      if (!sp.hasArm) continue;

      const c = Math.cos(sp.az);
      const s = Math.sin(sp.az);
      const tx = -s;
      const tz = c;
      const sideSign = (i % 2 === 0) ? 1.0 : -1.0;

      const pTarget = new THREE.Vector3(c * sp.dist, sp.y - sp.pRad * 1.03, s * sp.dist);
      const pRoot = new THREE.Vector3(c * radius * 0.36, sp.armRootY, s * radius * 0.36);

      // Asymmetric sculpted crescent-scythe curve (no clumsy M-hump!):
      // Hero upper-right (i===0) sweeps in a bold muscular arch with flared gothic cusp elbow & upward spear tip;
      // Hero upper-left (i===1) sweeps in a graceful wider S-crescent arc; mid planets use low-slung scythe hooks.
      const isHeroRight = (i === 0);
      const isHeroLeft = (i === 1);
      const midDist = isHeroRight ? sp.dist * 0.58 : (isHeroLeft ? sp.dist * 0.68 : sp.dist * 0.60);
      const elbowY = isHeroRight
        ? (sp.y - sp.pRad * 0.82)
        : (isHeroLeft ? (sp.y - sp.pRad * 0.95) : (sp.y - sp.pRad * 1.18 + radius * sp.elbowLift * 0.25));
      const pShoulder = new THREE.Vector3(
        c * (isHeroRight ? radius * 1.28 : radius * 1.55) + tx * radius * (isHeroRight ? -0.18 : 0.26) * sideSign,
        isHeroRight ? (sp.armRootY + radius * 1.55) : (sp.armRootY + radius * 0.85),
        s * (isHeroRight ? radius * 1.28 : radius * 1.55) + tz * radius * (isHeroRight ? -0.18 : 0.26) * sideSign
      );
      const pElbow = new THREE.Vector3(
        c * midDist + tx * radius * (isHeroRight ? -0.22 : 0.30) * sideSign,
        elbowY,
        s * midDist + tz * radius * (isHeroRight ? -0.22 : 0.30) * sideSign
      );
      const pWrist = new THREE.Vector3(
        c * (sp.dist * 0.86) + tx * radius * 0.06 * sideSign,
        sp.y - sp.pRad * (isHeroRight ? 1.14 : 1.20),
        s * (sp.dist * 0.86) + tz * radius * 0.06 * sideSign
      );

      const armCurve = new THREE.CatmullRomCurve3([pRoot, pShoulder, pElbow, pWrist, pTarget]);
      const armScale = isHeroRight ? 1.38 : (isHeroLeft ? 1.12 : (sp.pRad > radius * 0.55 ? 1.02 : 0.88));

      const armPlaneSide = new THREE.Vector3(tx, 0, tz).normalize();
      const localW = sp.dist;
      const localH = (sp.y - sp.pRad * 1.02) - sp.armRootY;
      // Helper to convert radial-plane (x, y) coords to world space along azimuth sp.az
      const toArmWorld = (rx, ry, offSide = 0) => new THREE.Vector3(
        c * rx + tx * offSide,
        sp.armRootY + ry,
        s * rx + tz * offSide
      );

      if (isHeroRight || isHeroLeft) {
        // TRUE 3D SCULPTED BEVELED-RIDGE GOTHIC CANTILEVER TRUSS (Zero flat sheet-metal cutouts!)
        // 1. Primary muscular upper dorsal spine arch with pronounced diamond knife-ridge cross-section
        const upperSpinePts = isHeroRight
          ? [
              toArmWorld(radius * 0.28, -radius * 0.06),
              toArmWorld(localW * 0.28, localH * 0.56),
              toArmWorld(localW * 0.52, localH * 0.94),
              toArmWorld(localW * 0.72, localH * 0.98),
              toArmWorld(localW * 0.94, localH * 1.00),
              toArmWorld(localW * 1.12, localH * 1.24),
            ]
          : [
              toArmWorld(radius * 0.28, -radius * 0.04),
              toArmWorld(localW * 0.30, localH * 0.46),
              toArmWorld(localW * 0.56, localH * 0.88),
              toArmWorld(localW * 0.74, localH * 0.95),
              toArmWorld(localW * 0.96, localH * 1.00),
              toArmWorld(localW * 1.10, localH * 1.22),
            ];
        const upperSpineCurve = new THREE.CatmullRomCurve3(upperSpinePts);
        const upperBeam = new THREE.Mesh(
          buildSculptedRidgeBeam(
            upperSpineCurve,
            (u) => {
              const base = (isHeroRight ? 0.72 : 0.56) * (1.0 - u * 0.48);
              const elbowSwell = (isHeroRight ? 0.42 : 0.32) * Math.exp(-Math.pow((u - 0.58) / 0.18, 2.0));
              return Math.max(0.18, base + elbowSwell);
            },
            (u) => {
              const base = (isHeroRight ? 1.18 : 0.94) * (1.0 - u * 0.44);
              const elbowSwell = (isHeroRight ? 0.68 : 0.50) * Math.exp(-Math.pow((u - 0.54) / 0.18, 2.0));
              return Math.max(0.26, base + elbowSwell);
            },
            64,
            armPlaneSide
          ),
          darkOxidizedBronzeMat
        );
        upperBeam.castShadow = true;
        armillaryRotatingAssembly.add(upperBeam);

        // 2. Secondary sculpted lower gothic chord rib (creates true 3D pierced openwork truss gap!)
        const lowerRibPts = isHeroRight
          ? [
              toArmWorld(radius * 0.52, -radius * 0.18),
              toArmWorld(localW * 0.34, localH * 0.34),
              toArmWorld(localW * 0.54, localH * 0.68),
              toArmWorld(localW * 0.72, localH * 0.88),
              toArmWorld(localW * 0.92, localH * 0.96),
            ]
          : [
              toArmWorld(radius * 0.50, -radius * 0.16),
              toArmWorld(localW * 0.36, localH * 0.28),
              toArmWorld(localW * 0.58, localH * 0.66),
              toArmWorld(localW * 0.74, localH * 0.86),
              toArmWorld(localW * 0.94, localH * 0.96),
            ];
        const lowerRibCurve = new THREE.CatmullRomCurve3(lowerRibPts);
        const lowerBeam = new THREE.Mesh(
          buildSculptedRidgeBeam(
            lowerRibCurve,
            (u) => Math.max(0.12, (isHeroRight ? 0.36 : 0.28) * (1.0 - u * 0.42)),
            (u) => Math.max(0.18, (isHeroRight ? 0.48 : 0.38) * (1.0 - u * 0.35)),
            44,
            armPlaneSide
          ),
          patinatedBronzeMat
        );
        lowerBeam.castShadow = true;
        armillaryRotatingAssembly.add(lowerBeam);

        // 3. Forged 3D gothic truss cross-struts bridging upper spine & lower rib
        for (const frac of [0.24, 0.42, 0.62, 0.78]) {
          const pA = upperSpineCurve.getPointAt(frac);
          const pB = lowerRibCurve.getPointAt(Math.min(0.95, frac * 1.05));
          const strutCurve = new THREE.LineCurve3(pA, pB);
          const strut = new THREE.Mesh(
            buildSculptedRidgeBeam(strutCurve, () => 0.16 * armScale, () => 0.20 * armScale, 6, armPlaneSide),
            darkOxidizedBronzeMat
          );
          armillaryRotatingAssembly.add(strut);
        }

        // 4. Sculpted 3D Faceted Downward Gothic Cusp Bracket beneath elbow (iconic 8964.jpg silhouette barb)
        const cuspBase = toArmWorld(localW * (isHeroRight ? 0.56 : 0.58), localH * (isHeroRight ? 0.82 : 0.78));
        const cuspTip = toArmWorld(localW * (isHeroRight ? 0.51 : 0.53), localH * (isHeroRight ? 0.52 : 0.54));
        const cuspCurve = new THREE.LineCurve3(cuspBase, cuspTip);
        const cuspBlade = new THREE.Mesh(
          buildSculptedRidgeBeam(
            cuspCurve,
            (u) => (isHeroRight ? 0.62 : 0.48) * (1.0 - u * 0.86),
            (u) => (isHeroRight ? 0.92 : 0.70) * (1.0 - u * 0.88),
            12,
            armPlaneSide
          ),
          darkOxidizedBronzeMat
        );
        armillaryRotatingAssembly.add(cuspBlade);

        // 5. Heavy Double-Flanged Riveted Elbow Gear Hub protruding cleanly on both sides
        const jointR = (isHeroRight ? 1.24 : 1.00) * armScale;
        const jointPos = upperSpineCurve.getPointAt(0.58);

        const elbowGear = new THREE.Mesh(
          buildSpokedGearGeometry(jointR, jointR * 0.56, 22, 0.20, 0.84, 6),
          patinatedBronzeMat
        );
        elbowGear.position.copy(jointPos);
        elbowGear.rotation.y = -sp.az;
        armillaryRotatingAssembly.add(elbowGear);
        animatedGears.push({ obj: elbowGear, axis: "z", speed: isHeroRight ? 0.075 : -0.070 });

        const hubCylinder = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(jointR * 0.54, jointR * 0.58, 1.06, 20)),
          darkOxidizedBronzeMat
        );
        hubCylinder.position.copy(jointPos);
        hubCylinder.rotation.x = Math.PI * 0.5;
        hubCylinder.rotation.z = sp.az;
        armillaryRotatingAssembly.add(hubCylinder);

        for (const fSign of [-1, 1]) {
          const collarRing = new THREE.Mesh(
            trackGeo(new THREE.TorusGeometry(jointR * 0.50, 0.11 * armScale, 8, 24)),
            gildedBrassMat
          );
          collarRing.position.set(
            jointPos.x - s * 0.54 * fSign,
            jointPos.y,
            jointPos.z + c * 0.54 * fSign
          );
          collarRing.rotation.y = -sp.az;
          armillaryRotatingAssembly.add(collarRing);
        }

        const elbowBoss = new THREE.Mesh(
          trackGeo(new THREE.SphereGeometry(0.36 * armScale, 14, 10)),
          gildedBrassMat
        );
        elbowBoss.position.copy(jointPos);
        armillaryRotatingAssembly.add(elbowBoss);

        const rivetGeo = trackGeo(new THREE.SphereGeometry(0.075 * armScale, 8, 6));
        const rivetRingR = jointR * 0.38;
        for (let rv = 0; rv < 8; rv++) {
          const ra = (rv / 8) * Math.PI * 2;
          for (const fSign of [-1, 1]) {
            const rMesh = new THREE.Mesh(rivetGeo, gildedBrassMat);
            const localX = Math.cos(ra) * rivetRingR;
            const localY = Math.sin(ra) * rivetRingR;
            const localZ = 0.55 * fSign;
            rMesh.position.set(
              jointPos.x + c * localX - s * localZ,
              jointPos.y + localY,
              jointPos.z + s * localX + c * localZ
            );
            armillaryRotatingAssembly.add(rMesh);
          }
        }

        // Sculpted gothic finial pendant anchored cleanly below elbow hub
        const cwLen = radius * (isHeroRight ? 0.42 : 0.36);
        const cwRod = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.065, 0.085, cwLen, 6)),
          patinatedBronzeMat
        );
        cwRod.position.set(jointPos.x, jointPos.y - jointR * 0.78 - cwLen * 0.5, jointPos.z);
        armillaryRotatingAssembly.add(cwRod);
        const cwBob = new THREE.Mesh(
          trackGeo(new THREE.ConeGeometry(0.24 * armScale, 0.72 * armScale, 6)),
          darkOxidizedBronzeMat
        );
        cwBob.position.set(jointPos.x, jointPos.y - jointR * 0.78 - cwLen - 0.30 * armScale, jointPos.z);
        cwBob.rotation.x = Math.PI;
        armillaryRotatingAssembly.add(cwBob);
      } else if (i === 2 || i === 3) {
        // True 3D Sculpted Beveled-Ridge Sweeping Gothic Crescent Arms for Mid-Right & Mid-Left Planets
        const midUpperCurve = new THREE.CatmullRomCurve3([
          toArmWorld(radius * 0.30, -radius * 0.04),
          toArmWorld(localW * 0.34, localH * 1.05),
          toArmWorld(localW * 0.64, localH * 1.18),
          toArmWorld(localW * 0.88, localH * 1.02),
          toArmWorld(localW * 1.10, localH * 1.42),
        ]);
        const midUpperBeam = new THREE.Mesh(
          buildSculptedRidgeBeam(
            midUpperCurve,
            (u) => Math.max(0.12, 0.36 * (1.0 - u * 0.45) + 0.16 * Math.exp(-Math.pow((u - 0.56) / 0.18, 2.0))),
            (u) => Math.max(0.18, 0.56 * (1.0 - u * 0.42) + 0.24 * Math.exp(-Math.pow((u - 0.52) / 0.18, 2.0))),
            52,
            armPlaneSide
          ),
          darkOxidizedBronzeMat
        );
        midUpperBeam.castShadow = true;
        armillaryRotatingAssembly.add(midUpperBeam);

        const midLowerCurve = new THREE.CatmullRomCurve3([
          toArmWorld(radius * 0.48, -radius * 0.14),
          toArmWorld(localW * 0.40, localH * 0.68),
          toArmWorld(localW * 0.68, localH * 0.90),
          toArmWorld(localW * 0.92, localH * 0.98),
        ]);
        const midLowerBeam = new THREE.Mesh(
          buildSculptedRidgeBeam(
            midLowerCurve,
            (u) => Math.max(0.10, 0.24 * (1.0 - u * 0.38)),
            (u) => Math.max(0.14, 0.32 * (1.0 - u * 0.34)),
            36,
            armPlaneSide
          ),
          patinatedBronzeMat
        );
        armillaryRotatingAssembly.add(midLowerBeam);

        const mjPos = midUpperCurve.getPointAt(0.56);
        const mjGear = new THREE.Mesh(
          buildSpokedGearGeometry(0.68, 0.38, 16, 0.15, 0.56, 6),
          patinatedBronzeMat
        );
        mjGear.position.copy(mjPos);
        mjGear.rotation.y = -sp.az;
        armillaryRotatingAssembly.add(mjGear);
        animatedGears.push({ obj: mjGear, axis: "z", speed: i === 2 ? 0.085 : -0.085 });

        const mjBoss = new THREE.Mesh(
          trackGeo(new THREE.SphereGeometry(0.24, 12, 8)),
          gildedBrassMat
        );
        mjBoss.position.copy(mjPos);
        armillaryRotatingAssembly.add(mjBoss);

        const midCusp = new THREE.Mesh(
          trackGeo(new THREE.ConeGeometry(0.28, radius * 0.62, 4)),
          darkOxidizedBronzeMat
        );
        midCusp.position.set(mjPos.x, mjPos.y - radius * 0.34, mjPos.z);
        midCusp.rotation.x = Math.PI;
        midCusp.rotation.y = sp.az;
        armillaryRotatingAssembly.add(midCusp);
      } else {
        // Sculpted 3D Beveled-Ridge Sweeping Arms for Background Planets
        const armBeam = new THREE.Mesh(
          buildSculptedRidgeBeam(
            armCurve,
            (u) => Math.max(0.10, (0.28 * (1.0 - u * 0.52) + 0.14 * Math.exp(-Math.pow((u - 0.55) / 0.18, 2.0))) * armScale),
            (u) => Math.max(0.16, (0.42 * (1.0 - u * 0.50) + 0.22 * Math.exp(-Math.pow((u - 0.55) / 0.18, 2.0))) * armScale),
            48,
            armPlaneSide
          ),
          darkOxidizedBronzeMat
        );
        armBeam.castShadow = true;
        armillaryRotatingAssembly.add(armBeam);

        const elbowGearR = (0.68 + sp.pRad * 0.12) * armScale;
        const elbowGear = new THREE.Mesh(
          buildSpokedGearGeometry(elbowGearR, elbowGearR * 0.60, 16, 0.14, 0.34, 6),
          patinatedBronzeMat
        );
        elbowGear.position.copy(pElbow);
        elbowGear.rotation.y = -sp.az;
        armillaryRotatingAssembly.add(elbowGear);
        animatedGears.push({ obj: elbowGear, axis: "z", speed: (i % 2 === 0 ? 0.085 : -0.08) });

        const spurH = radius * 0.52 * armScale;
        const elbowSpur = new THREE.Mesh(
          trackGeo(new THREE.ConeGeometry(0.24 * armScale, spurH, 4)),
          darkOxidizedBronzeMat
        );
        elbowSpur.position.set(pElbow.x, pElbow.y - spurH * 0.46, pElbow.z);
        elbowSpur.rotation.x = Math.PI;
        elbowSpur.rotation.y = sp.az;
        armillaryRotatingAssembly.add(elbowSpur);
      }

      const cradleR = sp.pRad * 1.08;
      const cradlePts = [];
      const arcSteps = 22;
      const aStart = Math.PI * 1.04;
      const aSpan = Math.PI * 0.92;
      for (let k = 0; k <= arcSteps; k++) {
        const a = aStart + aSpan * (k / arcSteps);
        const lx = Math.cos(a) * cradleR;
        const ly = Math.sin(a) * cradleR;
        cradlePts.push(new THREE.Vector3(c * (sp.dist + lx), sp.y + ly, s * (sp.dist + lx)));
      }
      const cradleCurve = new THREE.CatmullRomCurve3(cradlePts);
      const cradleArc = new THREE.Mesh(
        buildSculptedRidgeBeam(
          cradleCurve,
          (u) => (0.14 + 0.14 * Math.sin(u * Math.PI)) * armScale,
          (u) => (0.18 + 0.22 * Math.sin(u * Math.PI)) * armScale,
          32,
          armPlaneSide
        ),
        darkOxidizedBronzeMat
      );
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
  // MODEL 4: `"unfiltered_planes"` — Unified v2.0 Non-Euclidean Cosmology Core
  //          (8 3D Hopf Fibration Bundles driven by live Q ∈ SO(4), 3D Gravity-Tension
  //          Funnel Wells, Dual-Atlas Conformal Inversion, Holonomy Light String,
  //          4-Layer Recursive Casson Handles, Deep Obsidian #020306 Void)
  // ---------------------------------------------------------------------------
  const unfilteredGroup = new THREE.Group();
  unfilteredGroup.name = "cosmology_model_unfiltered_planes";
  root.add(unfilteredGroup);

  // Lazy-mounted on first entry into unfiltered_planes mode to keep 14 heavy
  // non-Euclidean ShaderMaterials + Hopf/Casson geometry off the W=0 boot path.
  let nonEuclideanShell = null;
  let celestialConstellationField = null;
  const neShellScale = (radius / 9.2) * 1.48;
  function ensureNonEuclideanShell() {
    if (nonEuclideanShell || isDisposed) return nonEuclideanShell;
    nonEuclideanShell = createNonEuclideanCosmologyShell(THREE, {
      model: cosmologyModel,
      abstraction: 1.0,
      towerState: cosmologyModel.topology.towerState,
      inversionFactor: cosmologyModel.metric.inversionFactor,
      assetBaseUrl: "",
    });
    nonEuclideanShell.root.scale.setScalar(neShellScale);
    unfilteredGroup.add(nonEuclideanShell.root);
    if (!celestialConstellationField) {
      celestialConstellationField = createCelestialConstellationField(THREE, {
        sunDir: initialSunDir,
        inversionFactor: cosmologyModel.metric.inversionFactor,
        edgeOn: currentSideFactor,
        constellationVisibility: 0.85,
      });
      unfilteredGroup.add(celestialConstellationField.root);
    }
    return nonEuclideanShell;
  }

  // Non-invasive SO(4) 4D rotation interaction in unfiltered_planes mode:
  //   - Shift + Left-Drag rotates XW (horizontal) & YW (vertical) planes
  //   - Keys Q/E (XW), R/F (YW), T/G (ZW) rotate 4D planes cleanly without affecting 3D OrbitControls
  let _so4DragActive = false;
  let _so4LastX = 0;
  let _so4LastY = 0;
  const _onSO4PointerDown = (ev) => {
    if (isDisposed || weights.unfiltered_planes < 0.35) return;
    if (ev.shiftKey && ev.button === 0) {
      _so4DragActive = true;
      _so4LastX = ev.clientX;
      _so4LastY = ev.clientY;
    }
  };
  const _onSO4PointerMove = (ev) => {
    if (!_so4DragActive || isDisposed || weights.unfiltered_planes < 0.35) return;
    const dx = ev.clientX - _so4LastX;
    const dy = ev.clientY - _so4LastY;
    _so4LastX = ev.clientX;
    _so4LastY = ev.clientY;
    if (Math.abs(dx) > 0.1) rotateSO4(cosmologyModel, "XW", dx * 0.0085);
    if (Math.abs(dy) > 0.1) rotateSO4(cosmologyModel, "YW", dy * 0.0085);
  };
  const _onSO4PointerUp = () => {
    _so4DragActive = false;
  };
  const _onSO4KeyDown = (ev) => {
    if (isDisposed || weights.unfiltered_planes < 0.35) return;
    const tag = (ev.target && ev.target.tagName) ? ev.target.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const k = String(ev.key || "").toLowerCase();
    const step = 0.14;
    if (k === "q") rotateSO4(cosmologyModel, "XW", -step);
    else if (k === "e") rotateSO4(cosmologyModel, "XW", step);
    else if (k === "r") rotateSO4(cosmologyModel, "YW", step);
    else if (k === "f") rotateSO4(cosmologyModel, "YW", -step);
    else if (k === "t") rotateSO4(cosmologyModel, "ZW", step);
    else if (k === "g") rotateSO4(cosmologyModel, "ZW", -step);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pointerdown", _onSO4PointerDown, { passive: true });
    window.addEventListener("pointermove", _onSO4PointerMove, { passive: true });
    window.addEventListener("pointerup", _onSO4PointerUp, { passive: true });
    window.addEventListener("keydown", _onSO4KeyDown);
  }

  // ---------------------------------------------------------------------------
  // Perspective, Dual-Theme & Smooth Descent Fade Synchronization
  // ---------------------------------------------------------------------------
  let _calibratedCompositeMat = null;
  let _origCompositeFrag = null;
  function calibrateHallCompositeAir() {
    if (typeof window === "undefined") return;
    const eng = window.__worldSandboxApp?.engine || window.__worldSandboxApp?.sceneEngine;
    const mat = eng?._bloomCompositeMat;
    if (!mat || !mat.fragmentShader || mat._cathedralAirCalibrated) return;
    const fs0 = mat.fragmentShader;
    if (!fs0.includes("outerAir * bgVeil * 0.30")) return;
    _calibratedCompositeMat = mat;
    _origCompositeFrag = fs0;
    let fs = fs0
      .replace("outerAir * bgVeil * 0.30", "outerAir * bgVeil * 0.045")
      .replace("shaftPattern * 0.54;", "shaftPattern * 0.13;")
      .replace(
        "godRays *= (uGodRayWeight / 14.0) * rayTint;",
        "godRays *= (uGodRayWeight * mix(1.0, 0.34, uInHall) / 14.0) * rayTint;"
      );
    mat.fragmentShader = fs;
    mat._cathedralAirCalibrated = true;
    mat.needsUpdate = true;
  }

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
    calibrateHallCompositeAir();

    darkOxidizedBronzeMat.color.set(isDark ? "#100d09" : "#0d0a07");
    patinatedBronzeMat.color.set(isDark ? "#1a140e" : "#14100b");
    gildedBrassMat.color.set(isDark ? "#d4ae54" : "#b08836");
    galleryDeckMat.color.set(isDark ? "#090705" : "#070504");

    darkOxidizedBronzeMat.opacity = armOpacity;
    patinatedBronzeMat.opacity = armOpacity;
    gildedBrassMat.opacity = armOpacity;
    galleryDeckMat.opacity = armOpacity;

    const armDepthWrite = armOpacity > 0.85;
    const armNeedTrans = armOpacity < 0.992;
    for (const bm of [darkOxidizedBronzeMat, patinatedBronzeMat, gildedBrassMat, galleryDeckMat]) {
      bm.depthWrite = armDepthWrite;
      if (bm.transparent !== armNeedTrans) {
        bm.transparent = armNeedTrans;
      }
    }

    const armVisible = shellVisible && armOpacity > 0.015;
    if (showOrrery) {
      armillaryGroup.visible = armVisible;
    }
    for (const rm of rotundaMaterials) {
      const baseOp = rm.isMeshBasicMaterial ? 0.94 : 1.0;
      rm.opacity = armOpacity * baseOp;
      if (!rm.isMeshBasicMaterial && !rm.isShaderMaterial) {
        rm.depthWrite = armDepthWrite;
        if (rm.transparent !== armNeedTrans) {
          rm.transparent = armNeedTrans;
        }
      }
    }
    const lightFade = wArm * fade;
    if (oculusKeyLight) {
      oculusKeyLight.intensity = lightFade * (isDark ? 4.4 : 3.9);
    }
    if (warmFloorBounceLight) {
      warmFloorBounceLight.intensity = lightFade * (isDark ? 0.46 : 0.40);
    }
    if (coolStoneFillLight) {
      coolStoneFillLight.intensity = lightFade * (isDark ? 0.30 : 0.24);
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
    const satVisWeight = wLun;
    const satScale = 1.0 + wLun * 0.78;
    const satOpacity = THREE.MathUtils.smoothstep(satVisWeight, 0.04, 0.85) * fade;
    for (const sat of satelliteEntries) {
      sat.mesh.scale.setScalar(satScale);
      sat.mat.opacity = satOpacity;
      sat.mat.depthWrite = satOpacity > 0.85;
      sat.mesh.visible = shellVisible && satOpacity > 0.015;
    }

    // 3) Outer 8 Weathered Stone Planets: ONLY in Armillary (100% hidden in Unfiltered Planes)
    const planetVisWeight = wArm;
    const planetOpacity = THREE.MathUtils.smoothstep(planetVisWeight, 0.04, 0.85) * fade;
    for (const op of outerPlanetEntries) {
      op.mat.opacity = planetOpacity;
      op.mat.depthWrite = planetOpacity > 0.85;
      const pNeedTrans = planetOpacity < 0.992;
      if (op.mat.transparent !== pNeedTrans) {
        op.mat.transparent = pNeedTrans;
      }
      op.mesh.visible = shellVisible && planetOpacity > 0.015;
      op.veil.visible = false;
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
    const unfVisible = shellVisible && (wUnf * fade) > 0.015;
    if (unfVisible && !nonEuclideanShell) {
      ensureNonEuclideanShell();
    }
    unfilteredGroup.visible = unfVisible;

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

    const isImmediate = Boolean(meta && typeof meta === "object" && meta.immediate === true);
    setObserverMode(cosmologyModel, resolved, { immediate: isImmediate });
    sharedUniforms.uHysteresis.value = cosmologyModel.observer.hysteresis;

    if (isImmediate) {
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
      if (typeof centralBackHaloMesh !== "undefined" && centralBackHaloMesh) {
        // Place strictly behind central planet (distance = 1.24 * R away from camera) so planet occludes center cleanly
        centralBackHaloMesh.position.copy(_camLocalDir).multiplyScalar(-radius * 1.24);
        centralBackHaloMesh.lookAt(activeCam.position);
      }
      bridgePortalMesh.lookAt(activeCam.position);
      // 16-View Hemispherical Impostor scholars perform spherical billboarding & view-angle lookup in GPU shader for both main camera and mirrorCam.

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

    // Advance unified cosmology model (SO(4), Holonomy parallel transport, Perceptual Hysteresis)
    stepCosmologyModel(cosmologyModel, clampedDt, {
      camera: activeCam,
    });
    sharedUniforms.uHysteresis.value = cosmologyModel.observer.hysteresis;
    sharedUniforms.uHolonomyPhase.value = cosmologyModel.holonomy.accumulatedPhase;

    if (unfilteredGroup.visible && nonEuclideanShell) {
      updateNonEuclideanCosmologyShell(nonEuclideanShell, clampedDt, {
        camera: activeCam,
        syncFromModel: true,
      });
      if (celestialConstellationField) {
        const neState = nonEuclideanShell.state || {};
        celestialConstellationField.update(
          Number.isFinite(neState.time) ? neState.time : simTime,
          activeCam,
          {
            inversionFactor: neState.inversionFactor ?? cosmologyModel.metric.inversionFactor ?? 0.0,
            edgeOn: neState.edgeOnFactor ?? currentSideFactor ?? 0.0,
            constellationVisibility: 0.18 + 0.72 * weights.unfiltered_planes,
            opacity: Math.max(0.0, Math.min(1.0, weights.unfiltered_planes * descentFade)),
          }
        );
      }
    }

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

  function renderMirrorPass(renderer, scene, camera) {
    if (
      isDisposed ||
      !mirrorRT ||
      !rotundaFloorMesh ||
      !renderer ||
      !scene ||
      !camera ||
      !root.visible ||
      currentMode !== "armillary" ||
      descentFade < 0.08
    ) {
      mirrorUniforms.uMirrorStrength.value = 0.0;
      return;
    }
    rotundaFloorMesh.getWorldPosition(_mirrorWorldPos);
    const floorY = _mirrorWorldPos.y;
    if (camera.position.y <= floorY + 0.08) {
      mirrorUniforms.uMirrorStrength.value = 0.0;
      return;
    }

    _mirrorCamPos.copy(camera.position);
    _mirrorCamPos.y = 2.0 * floorY - _mirrorCamPos.y;
    _mirrorCamFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
    _mirrorCamFwd.y = -_mirrorCamFwd.y;
    _mirrorCamTarget.copy(_mirrorCamPos).add(_mirrorCamFwd);

    mirrorCam.fov = camera.fov || 58;
    mirrorCam.aspect = camera.aspect || 1.0;
    mirrorCam.near = Math.max(0.25, camera.near || 0.5);
    mirrorCam.far = camera.far || 4000;
    mirrorCam.position.copy(_mirrorCamPos);
    mirrorCam.up.set(0, 1, 0);
    mirrorCam.lookAt(_mirrorCamTarget);
    mirrorCam.updateProjectionMatrix();
    mirrorCam.updateMatrixWorld(true);

    mirrorMatrix.copy(_mirrorBiasMatrix);
    mirrorMatrix.multiply(mirrorCam.projectionMatrix);
    mirrorMatrix.multiply(mirrorCam.matrixWorldInverse);

    // Lengyel oblique near-plane clipping directly in mirrorCam.projectionMatrix:
    // clips geometry below (floorY - 0.04) in hardware clip-space WITHOUT setting
    // renderer.clippingPlanes, avoiding a full 2x NUM_CLIPPING_PLANES=1 shader
    // recompile of every PBR and custom material in the scene.
    if (!renderMirrorPass._clipVec4) renderMirrorPass._clipVec4 = new THREE.Vector4();
    if (!renderMirrorPass._qVec4) renderMirrorPass._qVec4 = new THREE.Vector4();
    if (!renderMirrorPass._upVec3) renderMirrorPass._upVec3 = new THREE.Vector3(0, 1, 0);
    _mirrorClipPlane.set(renderMirrorPass._upVec3, -(floorY - 0.04));
    _mirrorClipPlane.applyMatrix4(mirrorCam.matrixWorldInverse);
    const clipVec = renderMirrorPass._clipVec4.set(
      _mirrorClipPlane.normal.x,
      _mirrorClipPlane.normal.y,
      _mirrorClipPlane.normal.z,
      _mirrorClipPlane.constant
    );
    const pm = mirrorCam.projectionMatrix.elements;
    const qVec = renderMirrorPass._qVec4.set(
      (Math.sign(clipVec.x) + pm[8]) / pm[0],
      (Math.sign(clipVec.y) + pm[9]) / pm[5],
      -1.0,
      (1.0 + pm[10]) / pm[14]
    );
    const dotCQ = clipVec.dot(qVec);
    if (Math.abs(dotCQ) > 1e-6) {
      clipVec.multiplyScalar(2.0 / dotCQ);
      pm[2] = clipVec.x;
      pm[6] = clipVec.y;
      pm[10] = clipVec.z + 1.0;
      pm[14] = clipVec.w;
    }

    const prevTarget = renderer.getRenderTarget();
    const prevXrEnabled = renderer.xr ? renderer.xr.enabled : false;
    const prevShadowAuto = renderer.shadowMap ? renderer.shadowMap.autoUpdate : true;
    const prevFloorVisible = rotundaFloorMesh.visible;
    const prevBackground = scene.background;

    if (!renderMirrorPass._slateBg) renderMirrorPass._slateBg = new THREE.Color("#14222f");

    try {
      rotundaFloorMesh.visible = false;
      scene.background = renderMirrorPass._slateBg;
      if (renderer.xr) renderer.xr.enabled = false;
      if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(mirrorRT);
      renderer.clear();
      renderer.render(scene, mirrorCam);
      mirrorUniforms.uMirrorStrength.value = descentFade;
    } catch (_err) {
      mirrorUniforms.uMirrorStrength.value = 0.0;
    } finally {
      scene.background = prevBackground;
      rotundaFloorMesh.visible = prevFloorVisible;
      if (renderer.shadowMap) renderer.shadowMap.autoUpdate = prevShadowAuto;
      if (renderer.xr) renderer.xr.enabled = prevXrEnabled;
      renderer.setRenderTarget(prevTarget);
    }
  }

  function dispose() {
    isDisposed = true;
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerdown", _onSO4PointerDown);
      window.removeEventListener("pointermove", _onSO4PointerMove);
      window.removeEventListener("pointerup", _onSO4PointerUp);
      window.removeEventListener("keydown", _onSO4KeyDown);
      if (window.__cosmologyModel === cosmologyModel) {
        delete window.__cosmologyModel;
      }
    }
    if (nonEuclideanShell && typeof nonEuclideanShell.dispose === "function") {
      nonEuclideanShell.dispose();
    }
    if (celestialConstellationField && typeof celestialConstellationField.dispose === "function") {
      celestialConstellationField.dispose();
      celestialConstellationField = null;
    }
    if (_calibratedCompositeMat && _origCompositeFrag) {
      _calibratedCompositeMat.fragmentShader = _origCompositeFrag;
      _calibratedCompositeMat._cathedralAirCalibrated = false;
      _calibratedCompositeMat.needsUpdate = true;
      _calibratedCompositeMat = null;
      _origCompositeFrag = null;
    }
    if (mirrorRT) {
      mirrorRT.dispose();
    }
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
    renderMirrorPass,
    setObserverPerspective,
    getObserverPerspective,
    setDescentFade,
    getDescentFade,
    setTheme,
    setTimeFlow,
    getCosmologyModel: () => cosmologyModel,
    getNonEuclideanShell: () => ensureNonEuclideanShell(),
    dispose,
  };
}
