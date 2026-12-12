import { normalizeTemporalFieldConfig, resolveObserverFilterVec } from "../temporal_field_eval.js";
/**
 * Generic 6-Face Cube-Sphere Quadtree CDLOD Planetary Terrain Backdrop Plugin (Zero Hardcoding).
 *
 * Architecture:
 *  - 6-face spherified Cube-Sphere Quadtree adaptive LOD (configurable max depth 8-9, 24x24 grid
 *    per chunk) with 2:1 neighbor depth balancing and downward geometric skirts to eliminate cracks.
 *  - Chunk-relative floating-origin vertex offsets centered at each chunk's 64-bit world center
 *    for jitter-free sub-meter precision from orbit down to ground level.
 *  - Dynamic View-Dependent 4-Slot Region Scheduler (`selectActiveDetailRegions`) supporting 20+
 *    registered detail regions with lazy async loading, LRU GPU texture cache (cap 12), 0.35s
 *    smooth cross-fade weights, and guaranteed slot-3 priority for smallest nested sub-regions.
 *  - Dual 8-bit grayscale & 16-bit RG (`rg16`) heightmap ingestion with raw unpremultiplied RGBA
 *    extraction and Catmull-Rom bicubic sampling.
 *  - Seamless dynamic integration with `./planetary_shaders.js` (`createPlanetSurfaceMaterial`,
 *    `createAtmosphereShell`, `createCloudShell`, `createDeepSpaceBackdrop`, `updatePlanetShaderUniforms`),
 *    plus generic data-driven hooks (`splat_textures`, `border_mask_url`, `road_mask_regions`,
 *    `biome_splat_regions`, `spline_overlays`, `instanced_scatter`, `hero_terrain_patches`,
 *    `dynamic_effects`) and `setOverlayVisibility(layerKey, visible)`.
 *  - Optional `orrery_shell` integration (`./cathedral_orrery_shell.js`) with smooth descent fade.
 */

import * as THREE from "three";
import {
  CUBE_FACES,
  clamp,
  smoothstep,
  normalizeLonDeg,
  cubeFaceUVToSphere,
  latLonToUnitDir,
  unitDirToLatLon,
  sphereToEquirectUV,
  sampleHeightImage,
  sampleDetailRegions,
  evalProceduralDetail,
  evalFallbackPlanetHeight,
} from "./cdlod_math.js";
import {
  createImpostorForestLayer,
  updateImpostorForestUniforms,
} from "./forest_impostors.js";
import { createRadialMegacity } from "./megacity_builder.js";
import { evaluateAnchorBranchWeight } from "./cosmology_model.js";
import { mergeGeometries } from "three/addons/BufferGeometryUtils.js";
import { CartridgeAssetManifestClient } from "../render_plugin_registry.js";

/**
 * Collapse a GLTF template's sub-meshes into one geometry per material, keeping the visual
 * result identical while cutting the number of InstancedMesh objects (one draw call each)
 * that a scatter layer has to submit every frame. Sub-meshes are baked into template-root
 * space before merging; groups whose attributes or index state disagree fall back to the
 * original per-mesh path so a malformed asset can never break the layer.
 */
function mergeTemplatePartsByMaterial(tmpl) {
  const buckets = new Map();
  tmpl.traverse((ch) => {
    if (!ch || !ch.isMesh || !ch.geometry) return;
    if (ch.isSkinnedMesh || (ch.morphTargetInfluences && ch.morphTargetInfluences.length)) return;
    const mat = Array.isArray(ch.material) ? ch.material[0] : ch.material;
    if (!mat) return;
    const key = mat.uuid || ch.material.uuid;
    let bucket = buckets.get(key);
    if (!bucket) { bucket = { mat, meshes: [] }; buckets.set(key, bucket); }
    bucket.meshes.push(ch);
  });

  const rootInverse = new THREE.Matrix4().copy(tmpl.matrixWorld).invert();
  const localMat = new THREE.Matrix4();
  const parts = [];
  for (const { mat, meshes } of buckets.values()) {
    if (meshes.length === 1) {
      parts.push({ geo: meshes[0].geometry, mat, merged: false });
      continue;
    }
    const shared = new Set(Object.keys(meshes[0].geometry.attributes));
    for (const m of meshes) {
      for (const name of Array.from(shared)) {
        if (!m.geometry.attributes[name]) shared.delete(name);
      }
    }
    const indexed = meshes.every((m) => !!m.geometry.index);
    const prepared = [];
    for (const m of meshes) {
      localMat.multiplyMatrices(rootInverse, m.matrixWorld);
      let g = m.geometry.clone();
      for (const name of Object.keys(g.attributes)) {
        if (!shared.has(name)) g.deleteAttribute(name);
      }
      if (!indexed && g.index) {
        const flat = g.toNonIndexed();
        g.dispose();
        g = flat;
      }
      g.applyMatrix4(localMat);
      prepared.push(g);
    }
    let merged = null;
    if (prepared.length && shared.has("position")) {
      try { merged = mergeGeometries(prepared, false); } catch (err) { merged = null; }
    }
    for (const g of prepared) g.dispose();
    if (merged) {
      parts.push({ geo: merged, mat, merged: true });
    } else {
      for (const m of meshes) parts.push({ geo: m.geometry, mat, merged: false });
    }
  }
  return parts;
}

function _parseRegionBounds(reg) {
  if (!reg || typeof reg !== "object") return null;
  const latMin = Number(reg.lat_min !== undefined ? reg.lat_min : reg.lat_south);
  const latMax = Number(reg.lat_max !== undefined ? reg.lat_max : reg.lat_north);
  const lonMin = normalizeLonDeg(reg.lon_min !== undefined ? reg.lon_min : reg.lon_west);
  const lonMax = normalizeLonDeg(reg.lon_max !== undefined ? reg.lon_max : reg.lon_east);
  if (!Number.isFinite(latMin) || !Number.isFinite(latMax) || latMax <= latMin) return null;
  if (!Number.isFinite(lonMin) || !Number.isFinite(lonMax)) return null;
  const spanLat = Math.max(latMax - latMin, 1e-4);
  const spanLon = lonMax > lonMin
    ? Math.max(lonMax - lonMin, 1e-4)
    : Math.max((180.0 - lonMin) + (lonMax + 180.0), 1e-4);
  return {
    latMin,
    latMax,
    lonMin,
    lonMax,
    spanLat,
    spanLon,
    area: spanLat * spanLon,
    centerLat: (latMin + latMax) * 0.5,
    centerLon: lonMax > lonMin
      ? (lonMin + lonMax) * 0.5
      : normalizeLonDeg(lonMin + spanLon * 0.5),
  };
}

function _isPointInRegion(lat, normLon, b) {
  if (lat < b.latMin || lat > b.latMax) return false;
  if (b.lonMax > b.lonMin) {
    return normLon >= b.lonMin && normLon <= b.lonMax;
  }
  return normLon >= b.lonMin || normLon <= b.lonMax;
}

function _distToRegionDeg(lat, normLon, b) {
  const dLat = lat < b.latMin ? (b.latMin - lat) : (lat > b.latMax ? (lat - b.latMax) : 0.0);
  let dLon = 0.0;
  if (b.lonMax > b.lonMin) {
    if (normLon < b.lonMin) dLon = b.lonMin - normLon;
    else if (normLon > b.lonMax) dLon = normLon - b.lonMax;
  } else if (normLon < b.lonMin && normLon > b.lonMax) {
    dLon = Math.min(b.lonMin - normLon, normLon - b.lonMax);
  }
  return Math.hypot(dLat, dLon);
}

/**
 * Dynamic View-Dependent 4-Slot Region Scheduler.
 * Selects up to `maxSlots` (default 4) optimal detail regions for the current camera focus
 * `(focusLat, focusLon)` and altitude `camAlt`, preserving the broadest continental base tile
 * in slot 0 and guaranteeing the smallest/highest-priority containing nested region wins the
 * final slot (`uRegion3` in the shader).
 *
 * @param {number} focusLat Focus latitude in degrees
 * @param {number} focusLon Focus longitude in degrees
 * @param {number} camAlt Camera altitude above planet radius
 * @param {Array<object>} allRegions Registered region descriptors
 * @param {number} [maxSlots=4] Maximum GPU shader slots
 * @returns {Array<object>} Selected regions sorted from broadest (slot 0) to finest (slot N-1)
 */
export function selectActiveDetailRegions(focusLat, focusLon, camAlt, allRegions, maxSlots = 4) {
  if (!Array.isArray(allRegions) || allRegions.length === 0 || maxSlots <= 0) return [];

  const hasFocus = Number.isFinite(focusLat) && Number.isFinite(focusLon);
  const normFocusLon = hasFocus ? normalizeLonDeg(focusLon) : 0.0;
  const checkAlt = Number.isFinite(camAlt);

  const candidates = [];
  for (let i = 0; i < allRegions.length; i++) {
    const reg = allRegions[i];
    if (!reg) continue;
    if (checkAlt) {
      const hasMinAlt = reg.min_alt !== null && reg.min_alt !== undefined && reg.min_alt !== "";
      const hasMaxAlt = reg.max_alt !== null && reg.max_alt !== undefined && reg.max_alt !== "";
      const minAlt = hasMinAlt ? Number(reg.min_alt) : NaN;
      const maxAlt = hasMaxAlt ? Number(reg.max_alt) : NaN;
      if (Number.isFinite(minAlt) && camAlt < minAlt) continue;
      if (Number.isFinite(maxAlt) && camAlt > maxAlt) continue;
    }
    const parsed = reg._parsedBounds || _parseRegionBounds(reg);
    if (!parsed) continue;
    reg._parsedBounds = parsed;

    const prio = Number.isFinite(Number(reg.priority)) ? Number(reg.priority) : 0;
    const inside = hasFocus ? _isPointInRegion(focusLat, normFocusLon, parsed) : false;
    const dist = hasFocus ? (inside ? 0.0 : _distToRegionDeg(focusLat, normFocusLon, parsed)) : 0.0;

    candidates.push({
      reg,
      area: parsed.area,
      prio,
      inside,
      dist,
    });
  }

  if (candidates.length <= maxSlots) {
    candidates.sort((a, b) => (b.area - a.area) || (a.prio - b.prio));
    return candidates.map((c) => c.reg);
  }

  const picked = [];
  const pickedSet = new Set();
  const addPick = (c) => {
    if (!c || pickedSet.has(c)) return;
    pickedSet.add(c);
    picked.push(c);
  };

  // Containment is not a tie-break. Provincial windows overlap heavily, so several regions
  // (and a neighbouring province) can contain the same focus point; ranking the containing
  // set by raw area used to hand the provincial slot to a neighbour — e.g. a camera over
  // Skyrim loaded Morrowind's 4K albedo / biome mask, while Skyrim's own 4K layers never
  // entered the shader. Rank by centre distance normalised by the region's own span instead:
  // the region whose centre is nearest (relative to its size) is the one being looked at.
  const centerDist = (c) => {
    const b = c.reg._parsedBounds;
    if (!b) return Infinity;
    const cosLat = Math.cos((focusLat || 0) * Math.PI / 180);
    const dLat = focusLat - b.centerLat;
    let dLon = normFocusLon - b.centerLon;
    if (dLon > 180.0) dLon -= 360.0;
    if (dLon < -180.0) dLon += 360.0;
    dLon *= cosLat;
    const diag = Math.max(1e-3, Math.hypot(b.spanLat, b.spanLon * cosLat));
    return Math.hypot(dLat, dLon) / diag;
  };

  // 1. Reserve the containing region the camera is actually over (nearest centre), which wins
  //    the finest slot and therefore owns the provincial albedo / biome / road focus uniforms.
  const insideList = candidates.filter((c) => c.inside);
  if (insideList.length > 0) {
    insideList.sort((a, b) => (centerDist(a) - centerDist(b)) || (b.prio - a.prio) || (a.area - b.area));
    addPick(insideList[0]);
  }

  // 2. Preserve the broadest containing continental base (or broadest overall base) for slot 0
  if (picked.length < maxSlots) {
    const byAreaDesc = [...candidates].sort((a, b) => {
      if (a.inside !== b.inside) return a.inside ? -1 : 1;
      return b.area - a.area;
    });
    addPick(byAreaDesc[0]);
  }

  // 3. Fill remaining slots by containment > proximity > priority > finer area
  const ranked = candidates
    .filter((c) => !pickedSet.has(c))
    .sort((a, b) => {
      if (a.inside !== b.inside) return a.inside ? -1 : 1;
      if (a.inside && b.inside) {
        const dA = centerDist(a);
        const dB = centerDist(b);
        if (Math.abs(dA - dB) > 1e-4) return dA - dB;
        if (b.prio !== a.prio) return b.prio - a.prio;
        return a.area - b.area;
      }
      const scoreA = a.dist - a.prio * 0.45;
      const scoreB = b.dist - b.prio * 0.45;
      if (Math.abs(scoreA - scoreB) > 1e-4) return scoreA - scoreB;
      if (b.prio !== a.prio) return b.prio - a.prio;
      return a.area - b.area;
    });

  for (let i = 0; i < ranked.length && picked.length < maxSlots; i++) {
    addPick(ranked[i]);
  }

  // Sort broadest -> finest so smallest/highest-priority nested region lands in the last slot (uRegion3)
  picked.sort((a, b) => (b.area - a.area) || (a.prio - b.prio));
  return picked.map((c) => c.reg);
}

/**
 * Primary plugin entry point matching `scene_engine.js` (`createBackdrop(spec, ctx)`).
 */
export async function createBackdrop(spec, ctx) {
  const T = ctx?.THREE || THREE;
  if (!T) {
    throw new Error("planetary_cdlod backdrop requires THREE");
  }

  const params = (spec && spec.params && typeof spec.params === "object") ? spec.params : {};

  // Core planetary physical & LOD parameters
  const radius = Number.isFinite(Number(params.radius)) && Number(params.radius) > 0
    ? Number(params.radius)
    : 12.0;
  const heightScale = Number.isFinite(Number(params.height_scale))
    ? Number(params.height_scale)
    : (Number.isFinite(Number(params.max_height)) ? Number(params.max_height) : radius * 0.048);
  const seaLevel = Number.isFinite(Number(params.sea_level))
    ? clamp(Number(params.sea_level), 0.0, 0.95)
    : 0.42;
  const detailAmp = Number.isFinite(Number(params.detail_amplitude))
    ? Number(params.detail_amplitude)
    : 0.14;
  const maxDepth = clamp(Math.floor(Number(params.max_depth) || 8), 2, 10);
  const minDepth = clamp(Math.floor(Number(params.min_depth ?? 1)), 0, Math.min(3, maxDepth));
  const chunkSegments = clamp(Math.floor(Number(params.chunk_segments) || 20), 8, 20);
  const splitFactor = Number.isFinite(Number(params.lod_split_factor)) && Number(params.lod_split_factor) > 0.5
    ? Number(params.lod_split_factor)
    : 2.05;
  const mergeHysteresis = 1.24;
  const frameBudgetMs = Number.isFinite(Number(params.frame_budget_ms)) && Number(params.frame_budget_ms) > 0.5
    ? Math.min(Number(params.frame_budget_ms), 6.0)
    : 5.5;
  const maxBuildsPerFrame = clamp(Math.floor(Number(params.max_builds_per_frame) || 4), 1, 6);
  const skirtRatio = Number.isFinite(Number(params.skirt_ratio)) && Number(params.skirt_ratio) > 0
    ? Number(params.skirt_ratio)
    : 0.065;
  const rotationSpeed = Number.isFinite(Number(params.rotation_speed))
    ? Number(params.rotation_speed)
    : 0.0;
  const normalScaleVal = Number.isFinite(Number(params.normal_scale))
    ? Number(params.normal_scale)
    : 1.15;
  const oceanEnabled = params.ocean !== false;
  const atmosphereEnabled = params.atmosphere !== false;
  const cloudsEnabled = params.clouds !== false;
  const orreryConfig = (params.orrery_shell && typeof params.orrery_shell === "object")
    ? params.orrery_shell
    : (params.orrery_shell === true ? { enabled: true } : null);
  const orreryEnabled = Boolean(orreryConfig && orreryConfig.enabled !== false);

  // ---------------------------------------------------------------------------
  // Cartridge Asset Manifest Gate
  //
  // Optional high-resolution "upgrade" texture packs (megacity PBR trim plates,
  // cathedral stone/atlas photography) are declared by convention only. Cartridges
  // that do not ship them used to fire a silent 404 storm on every mount. We resolve
  // the cartridge manifest once, then every optional texture request is gated by real
  // asset existence: shipped assets upgrade the procedural fallback, absent assets are
  // skipped without a network round-trip.
  // ---------------------------------------------------------------------------
  const cartridgeAssets = new CartridgeAssetManifestClient({});
  const cartridgeSandboxId = String(ctx?.sandboxId || spec?.sandbox_id || "").trim();
  const cartridgeAssetGate = cartridgeSandboxId
    ? cartridgeAssets.loadManifest(cartridgeSandboxId).catch(() => null)
    : Promise.resolve(null);

  function cartridgeAssetPath(url) {
    // Accepts both /assets/<sandbox>/<rel> and the escaped /%61ssets/... form.
    const m = String(url || "").match(/^\/(?:assets|%61ssets)\/([^/]+)\/(.+)$/i);
    return m ? { sandboxId: m[1], rel: m[2] } : null;
  }

  function hasCartridgeAsset(url) {
    const p = cartridgeAssetPath(url);
    if (!p) return true;
    try {
      return cartridgeAssets.hasAsset(p.sandboxId, p.rel);
    } catch (_err) {
      return true;
    }
  }

  // Adaptive anisotropy for software/integrated WebGL2 environments
  const rawMaxAniso = ctx?.renderer?.capabilities?.getMaxAnisotropy?.() || 8;
  let glRendererStr = "";
  try {
    const gl = ctx?.renderer?.getContext?.();
    if (gl) {
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      glRendererStr = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || "");
    }
  } catch {
    glRendererStr = "";
  }
  const isLowSpecGPU = rawMaxAniso <= 2 || /swiftshader|llvmpipe|software/i.test(glRendererStr);
  const maxAnisotropy = isLowSpecGPU ? 1 : Math.min(16, Math.max(1, rawMaxAniso));

  // Scene hierarchy
  const root = new T.Group();
  root.name = "backdrop_planetary_cdlod";

  const planetSpinGroup = new T.Group();
  planetSpinGroup.name = "planetary_cdlod_body";
  root.add(planetSpinGroup);

  const terrainGroup = new T.Group();
  terrainGroup.name = "planetary_cdlod_terrain";
  planetSpinGroup.add(terrainGroup);

  const surfaceModelGroup = new T.Group();
  surfaceModelGroup.name = "planetary_cdlod_surface_models";
  planetSpinGroup.add(surfaceModelGroup);

  const overlayRootGroup = new T.Group();
  overlayRootGroup.name = "planetary_cdlod_overlays";
  planetSpinGroup.add(overlayRootGroup);

  const overlayGroups = new Map();
  const overlayVisibility = {
    borders: true,
    roads: true,
    rivers: true,
    vegetation: true,
    dynamics: true,
    towers: true,
  };

  function getOrCreateOverlayGroup(layerKey) {
    const key = String(layerKey || "default").trim().toLowerCase() || "default";
    if (!overlayGroups.has(key)) {
      const g = new T.Group();
      g.name = `overlay_${key}`;
      g.visible = overlayVisibility[key] !== false;
      overlayRootGroup.add(g);
      overlayGroups.set(key, g);
    }
    return overlayGroups.get(key);
  }

  let isDisposed = false;
  const disposableGeos = new Set();
  const disposableMats = new Set();
  const disposableTexs = new Set();

  function trackGeo(g) { if (g) disposableGeos.add(g); return g; }
  function trackMat(m) { if (m) disposableMats.add(m); return m; }
  function trackTex(t) { if (t) disposableTexs.add(t); return t; }

  // Reactive state
  let currentMode = "armillary";
  const targetWeights = { armillary: 1.0, lunar_lattice: 0.0, cyclic_horizon: 0.0, unfiltered_planes: 0.0 };
  const weights = { armillary: 1.0, lunar_lattice: 0.0, cyclic_horizon: 0.0, unfiltered_planes: 0.0 };
  let currentWPhase = 0.0;
  let currentStratumPeel = 0.0;
  let timeFlowVelocity = 1.0;
  let lastExternalTime = null;
  let simTime = 0.0;
  let currentTheme = ctx?.theme === "dark" ? "dark" : "light";
  let lastAltitude = radius * 2.5;
  let lastOrreryFade = 1.0;

  const sunDir = new T.Vector3(0.55, 0.65, 0.52).normalize();
  if (Array.isArray(params.sun_direction) && params.sun_direction.length >= 3) {
    sunDir.set(
      Number(params.sun_direction[0]) || 0.55,
      Number(params.sun_direction[1]) || 0.65,
      Number(params.sun_direction[2]) || 0.52
    ).normalize();
  }
  const defaultSunDir = sunDir.clone();
  const fromSunDir = sunDir.clone();
  const targetSunDir = sunDir.clone();
  let sunTransitionStartMs = -1;
  const SUN_TRANSITION_MS = 850;
  const _sunTmp = new T.Vector3();

  const sharedUniforms = {
    uWPhase: { value: 0.0 },
    uStratumPeel: { value: 0.0 },
    uTime: { value: 0.0 },
    uTimeVelocity: { value: 1.0 },
    uThemeDark: { value: currentTheme === "dark" ? 1.0 : 0.0 },
    uPlanetRadius: { value: radius },
    uSeaLevel: { value: seaLevel },
    uHeightScale: { value: heightScale },
    uSunDir: { value: sunDir.clone() },
  };

  const roadOverlayUniforms = {
    uRoadWidthScale: { value: 0.76 },
    uRoadContrast: { value: 1.05 },
    uRoadAltAlpha: { value: 0.86 },
  };

  // ---------------------------------------------------------------------------
  // Heightmap & Regional High-Resolution Data Store (8-bit + 16-bit RG)
  // ---------------------------------------------------------------------------
  const heightSource = {
    rgba: null,
    width: 0,
    height: 0,
    encoding: params.heightmap_encoding || (params.heightmap_rg16 ? "rg16" : null),
    rg16: Boolean(params.heightmap_rg16 || String(params.heightmap_encoding || "").toLowerCase() === "rg16"),
    ready: false,
    version: 0,
  };
  const loadedDetailRegions = [];

  const _uvTmp = { u: 0, v: 0 };
  const _llTmp = { lat: 0, lon: 0 };

  /**
   * Sample normalized elevation [0, 1] along a unit sphere direction (nx, ny, nz).
   */
  function sampleNormalizedElevation(nx, ny, nz, lodDepth = 4, altOverride = null) {
    let macro;
    if (heightSource.ready && heightSource.rgba) {
      sphereToEquirectUV(nx, ny, nz, _uvTmp);
      macro = sampleHeightImage(
        heightSource.rgba,
        heightSource.width,
        heightSource.height,
        _uvTmp.u,
        _uvTmp.v,
        heightSource
      );
    } else {
      macro = evalFallbackPlanetHeight(nx, ny, nz, seaLevel);
    }

    let rg16Atten = 0.0;
    if (loadedDetailRegions.length > 0) {
      unitDirToLatLon(nx, ny, nz, _llTmp);
      const queryAlt = Number.isFinite(altOverride) ? altOverride : lastAltitude;
      const regHit = sampleDetailRegions(_llTmp.lat, _llTmp.lon, loadedDetailRegions, queryAlt);
      if (regHit && regHit.weight > 1e-5) {
        macro = macro * (1.0 - regHit.weight) + regHit.value * regHit.weight;
        rg16Atten = regHit.rg16Weight || 0.0;
      }
    }

    const detail = (macro <= seaLevel + 0.004) ? 0.0 : evalProceduralDetail(nx, ny, nz, macro, seaLevel, detailAmp, lodDepth, rg16Atten);
    return clamp(macro + detail, 0.0, 1.0);
  }

  /**
   * Convert normalized elevation [0, 1] into radial world distance from planet center.
   */
  let usingCustomShaderMaterial = false;

  function elevationToRadius(normElev) {
    const denom = Math.max(0.05, 1.0 - seaLevel);
    if (normElev <= seaLevel) {
      if (oceanEnabled && usingCustomShaderMaterial) {
        return radius;
      }
      const depthNorm = (seaLevel - normElev) / Math.max(0.05, seaLevel);
      return radius - depthNorm * heightScale * 0.42;
    }
    const landNorm = (normElev - seaLevel) / denom;
    return radius + Math.pow(landNorm, 1.05) * heightScale;
  }

  function sampleElevationAtDir(nx, ny, nz, lodDepth = maxDepth, altOverride = null) {
    const normElev = sampleNormalizedElevation(nx, ny, nz, lodDepth, altOverride);
    const r = elevationToRadius(normElev);
    return { normElev, radius: r, elevation: r - radius };
  }

  // ---------------------------------------------------------------------------
  // Async Image & Texture Loaders (Zero Premultiplied Alpha Contamination for RG16)
  // ---------------------------------------------------------------------------
  const texLoader = new T.TextureLoader();
  texLoader.setCrossOrigin("anonymous");

  // Decoding a 4096x2816 map and uploading it costs ~40-60 ms of main-thread time per map,
  // which stalls whole frames while the camera crosses detail-region boundaries. Cap the
  // decode size instead (browser-side resize, off the main thread) and throttle how many
  // texture fetches may be in flight so streaming never monopolises a frame.
  const TEXTURE_DECODE_MAX_DIM = 2048;
  // Measured on this cartridge: entering the low-altitude band decodes 14 region maps in one
  // burst. At 4096 px the albedo alone cost 521 ms of main thread (three of them 380-520 ms),
  // landing as a single 1.9 s freeze. 2048 keeps the same read on screen - province plates are
  // broad colour fields and the fine detail comes from the splat/biome channels - while cutting
  // decode + upload cost 4x. Normal/road/biome are low-frequency fields and stay at the cheap size.
  const ALBEDO_DECODE_MAX_DIM = 2048;
  // One in flight: the burst that lands on entering the low-altitude band decodes ~14 maps at
  // once. Each WebP decode blocks the main thread for 120-600 ms, and overlapping decodes merge
  // into a single multi-second task (measured 1.9 s). Serialising keeps every hitch isolated and
  // bounded by the largest single decode instead of the sum of the batch.
  const TEXTURE_FETCH_MAX_CONCURRENCY = 1;
  let textureFetchActive = 0;
  const textureFetchWaiters = [];

  function acquireTextureFetchSlot() {
    return new Promise((resolve) => {
      const grant = () => {
        textureFetchActive += 1;
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          textureFetchActive = Math.max(0, textureFetchActive - 1);
          const next = textureFetchWaiters.shift();
          if (next) next();
        });
      };
      if (textureFetchActive < TEXTURE_FETCH_MAX_CONCURRENCY) grant();
      else textureFetchWaiters.push(grant);
    });
  }

  async function loadTextureScaled(url, isSRGB, clampToEdge, trackInSet, maxDim) {
    const release = await acquireTextureFetchSlot();
    let bitmap = null;
    try {
      if (typeof fetch !== "function" || typeof createImageBitmap !== "function") return null;
      const resp = await fetch(url, { cache: "force-cache", credentials: "same-origin" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const decodeOpts = {
        imageOrientation: "flipY",
        premultiplyAlpha: "none",
        colorSpaceConversion: "none",
      };
      bitmap = await createImageBitmap(blob, decodeOpts);
      if (maxDim > 0 && bitmap.width > maxDim) {
        const scale = maxDim / bitmap.width;
        const resized = await createImageBitmap(bitmap, {
          resizeWidth: Math.max(2, Math.round(bitmap.width * scale)),
          resizeHeight: Math.max(2, Math.round(bitmap.height * scale)),
          resizeQuality: "medium",
          ...decodeOpts,
        });
        if (typeof bitmap.close === "function") bitmap.close();
        bitmap = resized;
      }
      if (isDisposed) {
        if (typeof bitmap.close === "function") bitmap.close();
        return null;
      }
      const tex = new T.Texture(bitmap);
      tex.flipY = false; // orientation baked in by createImageBitmap(imageOrientation: "flipY")
      tex.colorSpace = isSRGB ? T.SRGBColorSpace : T.NoColorSpace;
      tex.wrapS = clampToEdge ? T.ClampToEdgeWrapping : T.RepeatWrapping;
      tex.wrapT = T.ClampToEdgeWrapping;
      tex.anisotropy = maxAnisotropy;
      tex.needsUpdate = true;
      if (trackInSet) trackTex(tex);
      return tex;
    } catch {
      if (bitmap && typeof bitmap.close === "function") bitmap.close();
      return null;
    } finally {
      release();
    }
  }

  function loadTextureAsync(url, isSRGB, clampToEdge = false, trackInSet = true, options = null) {
    const maxDim = options && Number.isFinite(options.max_dim) ? Number(options.max_dim) : 0;
    if (maxDim > 0) {
      return loadTextureScaled(url, isSRGB, clampToEdge, trackInSet, maxDim).then((tex) => {
        if (tex) return tex;
        return loadTextureViaLoader(url, isSRGB, clampToEdge, trackInSet);
      });
    }
    return loadTextureViaLoader(url, isSRGB, clampToEdge, trackInSet);
  }

  function loadTextureViaLoader(url, isSRGB, clampToEdge = false, trackInSet = true) {
    return new Promise((resolve, reject) => {
      texLoader.load(
        url,
        (tex) => {
          if (isDisposed) {
            tex.dispose();
            resolve(null);
            return;
          }
          tex.colorSpace = isSRGB ? T.SRGBColorSpace : T.NoColorSpace;
          tex.wrapS = clampToEdge ? T.ClampToEdgeWrapping : T.RepeatWrapping;
          tex.wrapT = T.ClampToEdgeWrapping;
          tex.anisotropy = maxAnisotropy;
          tex.needsUpdate = true;
          if (trackInSet) trackTex(tex);
          resolve(tex);
        },
        undefined,
        reject
      );
    });
  }

  function loadImageRGBA(url, maxDim = 2048, options = null) {
    const isRG16 = Boolean(
      options && (options.rg16 === true || String(options.encoding || "").toLowerCase() === "rg16")
    );
    const effectiveMaxDim = isRG16 ? Math.min(Math.max(maxDim, 2048), 2048) : Math.min(maxDim, 1024);

    return new Promise((resolve, reject) => {
      if (typeof Image === "undefined" || typeof document === "undefined") {
        reject(new Error("DOM Image API unavailable"));
        return;
      }
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = async () => {
        if (isDisposed) {
          resolve(null);
          return;
        }
        try {
          const natW = Math.max(1, img.naturalWidth || img.width);
          const natH = Math.max(1, img.naturalHeight || img.height);
          const scale = Math.min(1.0, effectiveMaxDim / natW);
          const w = Math.max(2, Math.round(natW * scale));
          const h = Math.max(2, Math.round(natH * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const g = canvas.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
          if (isRG16 || scale === 1.0) {
            g.imageSmoothingEnabled = false;
          }
          // Prefer unpremultiplied bitmap decode when available to avoid alpha-channel RG16 distortion
          if (typeof createImageBitmap === "function") {
            try {
              const bmp = await createImageBitmap(img, {
                premultiplyAlpha: "none",
                colorSpaceConversion: "none",
              });
              g.drawImage(bmp, 0, 0, w, h);
              if (typeof bmp.close === "function") bmp.close();
            } catch {
              g.drawImage(img, 0, 0, w, h);
            }
          } else {
            g.drawImage(img, 0, 0, w, h);
          }
          const data = g.getImageData(0, 0, w, h).data;
          resolve({ rgba: data, width: w, height: h });
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  // ---------------------------------------------------------------------------
  // Dynamic Shader Module Integration (`./planetary_shaders.js`) + PBR Fallback
  // ---------------------------------------------------------------------------
  let shaderMod = null;
  try {
    shaderMod = await import("./planetary_shaders.js");
  } catch {
    shaderMod = null;
  }

  const splatCfg = params.splat_textures && typeof params.splat_textures === "object" ? params.splat_textures : {};
  const [
    albedoTex,
    normalTex,
    roughnessTex,
    cloudTex,
    biomeMaskTex,
    borderMaskTex,
    splatAlbedoAtlasTex,
    splatNormalAtlasTex,
    splatRoughHeightAtlasTex,
  ] = await Promise.all([
    params.albedo_url ? loadTextureAsync(params.albedo_url, true).catch(() => null) : Promise.resolve(null),
    params.normal_url ? loadTextureAsync(params.normal_url, false).catch(() => null) : Promise.resolve(null),
    params.roughness_url ? loadTextureAsync(params.roughness_url, false).catch(() => null) : Promise.resolve(null),
    params.cloud_url ? loadTextureAsync(params.cloud_url, true).catch(() => null) : Promise.resolve(null),
    params.biome_mask_url ? loadTextureAsync(params.biome_mask_url, false).catch(() => null) : Promise.resolve(null),
    params.border_mask_url ? loadTextureAsync(params.border_mask_url, false).catch(() => null) : Promise.resolve(null),
    splatCfg.albedo_atlas_url ? loadTextureAsync(splatCfg.albedo_atlas_url, true, true).catch(() => null) : Promise.resolve(null),
    splatCfg.normal_atlas_url ? loadTextureAsync(splatCfg.normal_atlas_url, false, true).catch(() => null) : Promise.resolve(null),
    splatCfg.rough_height_atlas_url ? loadTextureAsync(splatCfg.rough_height_atlas_url, false, true).catch(() => null) : Promise.resolve(null),
  ]);

  function buildFallbackTerrainMaterial() {
    const mat = new T.MeshStandardMaterial({
      color: new T.Color(0xffffff),
      vertexColors: !albedoTex,
      map: albedoTex || null,
      normalMap: normalTex || null,
      normalScale: normalTex ? new T.Vector2(normalScaleVal, normalScaleVal) : new T.Vector2(1, 1),
      roughnessMap: roughnessTex || null,
      roughness: roughnessTex ? 1.0 : 0.86,
      metalness: 0.04,
      side: T.FrontSide,
    });

    mat.customProgramCacheKey = () => "planetary_cdlod_fallback_pbr_v1";
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWPhase = sharedUniforms.uWPhase;
      shader.uniforms.uStratumPeel = sharedUniforms.uStratumPeel;
      shader.uniforms.uThemeDark = sharedUniforms.uThemeDark;
      shader.uniforms.uPlanetRadius = sharedUniforms.uPlanetRadius;

      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
varying vec3 vPlanetObjPos;`
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
vPlanetObjPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform float uWPhase;
uniform float uStratumPeel;
uniform float uThemeDark;
uniform float uPlanetRadius;
varying vec3 vPlanetObjPos;`
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
{
  vec3 uDir = normalize(vPlanetObjPos);
  float absW = abs(uWPhase);
  float wipeActive = smoothstep(0.001, 0.015, absW);
  if (wipeActive > 0.001) {
    float lonU = atan(uDir.x, uDir.z) / 6.28318530718 + 0.5;
    float signedD = (uWPhase >= 0.0) ? (absW - lonU) : (lonU - (1.0 - absW));
    float mask = wipeActive * smoothstep(-0.004, 0.004, signedD);
    float edge = wipeActive * exp(-pow(signedD / 0.008, 2.0));
    vec3 slateCol = mix(vec3(0.04, 0.048, 0.062), vec3(0.11, 0.125, 0.155), clamp(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)), 0.0, 1.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, slateCol, mask * 0.92);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.66, 0.36), edge * 0.85);
  }
  if (uStratumPeel > 0.01) {
    float rNorm = length(vPlanetObjPos) / max(0.001, uPlanetRadius);
    float contour = abs(fract((rNorm - 1.0) * 140.0) - 0.5);
    float line = 1.0 - smoothstep(0.02, 0.09, contour);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.58, 0.30), line * uStratumPeel * 0.55);
  }
}`
        );
    };
    return trackMat(mat);
  }

  let terrainMaterial = null;
  if (shaderMod && typeof shaderMod.createPlanetSurfaceMaterial === "function") {
    try {
      const shaderOpts = {
        THREE: T,
        planetRadius: radius,
        radius,
        seaLevel,
        maxElevation: heightScale,
        heightScale,
        albedoMap: albedoTex,
        normalMap: normalTex,
        roughnessMap: roughnessTex,
        biomeMaskMap: biomeMaskTex,
        borderMaskMap: borderMaskTex,
        splatAlbedoAtlas: splatAlbedoAtlasTex,
        splatNormalAtlas: splatNormalAtlasTex,
        splatRoughHeightAtlas: splatRoughHeightAtlasTex,
        splatTextures: params.splat_textures || null,
        roadMaskRegions: params.road_mask_regions || null,
        biomeSplatRegions: params.biome_splat_regions || null,
        normalScale: normalScaleVal,
        sunDir,
        sunDirection: sunDir,
        detailScale: Number.isFinite(Number(params.detail_scale)) ? Number(params.detail_scale) : 1.0,
        theme: currentTheme,
        params,
      };
      const candidate = shaderMod.createPlanetSurfaceMaterial(shaderOpts);
      if (candidate && candidate.isMaterial) {
        terrainMaterial = trackMat(candidate);
        usingCustomShaderMaterial = true;
        if (terrainMaterial.uniforms && terrainMaterial.uniforms.uUseElevAttr) {
          terrainMaterial.uniforms.uUseElevAttr.value = 1.0;
        }
      }
    } catch {
      terrainMaterial = null;
    }
  }
  if (!terrainMaterial) {
    terrainMaterial = buildFallbackTerrainMaterial();
  }

  // ---------------------------------------------------------------------------
  // Shared Static Chunk Index Buffer (24x24 core + 4 downward edge skirts)
  // ---------------------------------------------------------------------------
  const gridVertsPerRow = chunkSegments + 1;
  const coreVertCount = gridVertsPerRow * gridVertsPerRow;
  const skirtVertCount = gridVertsPerRow * 4;
  const totalVertCount = coreVertCount + skirtVertCount;

  const sharedIndexBuffer = (function buildSharedChunkIndexBuffer(N) {
    const row = N + 1;
    const coreTriIndices = N * N * 6;
    const skirtTriIndices = N * 4 * 6;
    const IndexArray = totalVertCount > 65535 ? Uint32Array : Uint16Array;
    const indices = new IndexArray(coreTriIndices + skirtTriIndices);
    let ptr = 0;

    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * row + i;
        const b = a + 1;
        const d = (j + 1) * row + i;
        const c = d + 1;
        indices[ptr++] = a;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = a;
        indices[ptr++] = c;
        indices[ptr++] = d;
      }
    }

    const skirtBottomOffset = coreVertCount;
    const skirtTopOffset = skirtBottomOffset + row;
    const skirtLeftOffset = skirtTopOffset + row;
    const skirtRightOffset = skirtLeftOffset + row;

    for (let i = 0; i < N; i++) {
      const a = i;
      const b = i + 1;
      const sa = skirtBottomOffset + i;
      const sb = skirtBottomOffset + i + 1;
      indices[ptr++] = a;
      indices[ptr++] = sa;
      indices[ptr++] = sb;
      indices[ptr++] = a;
      indices[ptr++] = sb;
      indices[ptr++] = b;
    }

    const topRowStart = N * row;
    for (let i = 0; i < N; i++) {
      const a = topRowStart + i;
      const b = topRowStart + i + 1;
      const sa = skirtTopOffset + i;
      const sb = skirtTopOffset + i + 1;
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = sb;
      indices[ptr++] = a;
      indices[ptr++] = sb;
      indices[ptr++] = sa;
    }

    for (let j = 0; j < N; j++) {
      const a = j * row;
      const d = (j + 1) * row;
      const sa = skirtLeftOffset + j;
      const sd = skirtLeftOffset + j + 1;
      indices[ptr++] = a;
      indices[ptr++] = d;
      indices[ptr++] = sd;
      indices[ptr++] = a;
      indices[ptr++] = sd;
      indices[ptr++] = sa;
    }

    for (let j = 0; j < N; j++) {
      const b = j * row + N;
      const c = (j + 1) * row + N;
      const sb = skirtRightOffset + j;
      const sc = skirtRightOffset + j + 1;
      indices[ptr++] = b;
      indices[ptr++] = sb;
      indices[ptr++] = sc;
      indices[ptr++] = b;
      indices[ptr++] = sc;
      indices[ptr++] = c;
    }

    return new T.BufferAttribute(indices, 1);
  })(chunkSegments);

  // Reusable scratch buffers & TypedArray pool for low-GC chunk building
  const _scratchDirs = new Float64Array((gridVertsPerRow + 2) * (gridVertsPerRow + 2) * 3);
  const _scratchWorld = new Float64Array((gridVertsPerRow + 2) * (gridVertsPerRow + 2) * 3);
  const _scratchElev = new Float32Array((gridVertsPerRow + 2) * (gridVertsPerRow + 2));
  const _dirTmp = { x: 0, y: 0, z: 0 };

  const _typedArrayPool = {
    vec3: [],
    vec2: [],
    scalar: [],
  };
  const MAX_POOL_PER_KIND = 48;

  function acquireFloat32(kind, len) {
    const bucket = _typedArrayPool[kind];
    if (bucket && bucket.length > 0) {
      const arr = bucket.pop();
      if (arr.length === len) return arr;
    }
    return new Float32Array(len);
  }

  function releaseChunkBuffers(geo) {
    if (!geo || !geo.attributes) return;
    if (geo.attributes.position?.array && _typedArrayPool.vec3.length < MAX_POOL_PER_KIND) {
      _typedArrayPool.vec3.push(geo.attributes.position.array);
    }
    if (geo.attributes.normal?.array && _typedArrayPool.vec3.length < MAX_POOL_PER_KIND) {
      _typedArrayPool.vec3.push(geo.attributes.normal.array);
    }
    if (geo.attributes.uv?.array && _typedArrayPool.vec2.length < MAX_POOL_PER_KIND) {
      _typedArrayPool.vec2.push(geo.attributes.uv.array);
    }
    if (geo.attributes.aElevation?.array && _typedArrayPool.scalar.length < MAX_POOL_PER_KIND) {
      _typedArrayPool.scalar.push(geo.attributes.aElevation.array);
    }
    if (geo.attributes.aSlope?.array && _typedArrayPool.scalar.length < MAX_POOL_PER_KIND) {
      _typedArrayPool.scalar.push(geo.attributes.aSlope.array);
    }
  }

  function computeHypsometricColor(normElev, slope, latAbs, outRGB) {
    const denom = Math.max(0.05, 1.0 - seaLevel);
    if (normElev <= seaLevel) {
      const depthT = clamp(normElev / Math.max(0.05, seaLevel), 0.0, 1.0);
      const shelf = depthT * depthT;
      outRGB[0] = 0.07 + shelf * 0.14;
      outRGB[1] = 0.16 + shelf * 0.22;
      outRGB[2] = 0.27 + shelf * 0.24;
      return;
    }
    const h = clamp((normElev - seaLevel) / denom, 0.0, 1.0);
    let r, g, b;
    if (h < 0.05) {
      const t = h / 0.05;
      r = 0.62 - t * 0.16; g = 0.56 - t * 0.09; b = 0.42 - t * 0.14;
    } else if (h < 0.34) {
      const t = (h - 0.05) / 0.29;
      r = 0.26 + t * 0.14; g = 0.40 - t * 0.04; b = 0.20 + t * 0.02;
    } else if (h < 0.68) {
      const t = (h - 0.34) / 0.34;
      r = 0.40 + t * 0.12; g = 0.36 + t * 0.08; b = 0.24 + t * 0.10;
    } else {
      const t = clamp((h - 0.68) / 0.28, 0.0, 1.0);
      r = 0.52 + t * 0.38; g = 0.48 + t * 0.42; b = 0.44 + t * 0.48;
    }
    const rockMix = smoothstep(0.28, 0.65, slope);
    r = r * (1.0 - rockMix) + 0.42 * rockMix;
    g = g * (1.0 - rockMix) + 0.39 * rockMix;
    b = b * (1.0 - rockMix) + 0.36 * rockMix;

    const snowMix = smoothstep(0.76, 0.92, latAbs + h * 0.18) * (1.0 - rockMix * 0.65);
    outRGB[0] = r * (1.0 - snowMix) + 0.90 * snowMix;
    outRGB[1] = g * (1.0 - snowMix) + 0.92 * snowMix;
    outRGB[2] = b * (1.0 - snowMix) + 0.95 * snowMix;
  }

  /**
   * Build a chunk BufferGeometry with 64-bit floating-origin center, 1-ring halo normals,
   * seam-safe equirectangular UVs, and slope-adaptive downward skirts.
   */
  let currentDebugMode = "normal";
  let debugChunkMaterial = null;
  function getDebugChunkMaterial() {
    if (debugChunkMaterial) return debugChunkMaterial;
    debugChunkMaterial = trackMat(new T.ShaderMaterial({
      uniforms: {
        uDebugMode: { value: 0.0 },
        uSeaLevel: { value: seaLevel },
      },
      vertexShader: /* glsl */`
        attribute float aElevation;
        varying float vElev;
        varying vec2 vLocalUv;
        void main() {
          vElev = aElevation;
          vLocalUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uDebugMode;
        uniform float uSeaLevel;
        varying float vElev;
        varying vec2 vLocalUv;
        void main() {
          if (uDebugMode < 1.5) {
            // 1: LOD + patch bounds (caller sets per-mesh or elevation bands)
            float gx = abs(fract(vLocalUv.x * 28.0) - 0.5);
            float gy = abs(fract(vLocalUv.y * 28.0) - 0.5);
            float grid = smoothstep(0.42, 0.49, max(gx, gy));
            vec3 landCol = mix(vec3(0.10, 0.28, 0.55), vec3(0.85, 0.52, 0.20), smoothstep(uSeaLevel - 0.04, uSeaLevel + 0.18, vElev));
            gl_FragColor = vec4(mix(landCol, vec3(0.95, 0.95, 0.25), grid * 0.65), 1.0);
          } else {
            // 2: Raw heightmap gray
            gl_FragColor = vec4(vec3(clamp(vElev, 0.0, 1.0)), 1.0);
          }
        }
      `,
    }));
    return debugChunkMaterial;
  }

  function _projectCubeDirToFaceUV(cx, cy, cz) {
    const ax = Math.abs(cx);
    const ay = Math.abs(cy);
    const az = Math.abs(cz);
    let f = 0, u = 0, v = 0;
    if (ax >= ay && ax >= az) {
      if (cx >= 0) { f = 0; u = -cz / ax; v = cy / ax; }
      else { f = 1; u = cz / ax; v = cy / ax; }
    } else if (ay >= ax && ay >= az) {
      if (cy >= 0) { f = 2; u = cx / ay; v = -cz / ay; }
      else { f = 3; u = cx / ay; v = cz / ay; }
    } else {
      if (cz >= 0) { f = 4; u = cx / az; v = cy / az; }
      else { f = 5; u = -cx / az; v = cy / az; }
    }
    return {
      face: f,
      u: clamp(u, -0.999999, 0.999999),
      v: clamp(v, -0.999999, 0.999999),
    };
  }

  function findNeighborLeaf(face, u, v) {
    if (u >= -1.0 && u <= 1.0 && v >= -1.0 && v <= 1.0) {
      return findLeafAtFaceUV(faceRoots[face], clamp(u, -0.999999, 0.999999), clamp(v, -0.999999, 0.999999));
    }
    const cf = CUBE_FACES[face];
    const cx = cf.normal[0] + u * cf.right[0] + v * cf.up[0];
    const cy = cf.normal[1] + u * cf.right[1] + v * cf.up[1];
    const cz = cf.normal[2] + u * cf.right[2] + v * cf.up[2];
    const mapped = _projectCubeDirToFaceUV(cx, cy, cz);
    return findLeafAtFaceUV(faceRoots[mapped.face], mapped.u, mapped.v);
  }

  function computeNodeEdgeCoarseMask(node) {
    const eps = 1e-4;
    const midU = node.uMin + node.size * 0.5;
    const midV = node.vMin + node.size * 0.5;
    const nL = findNeighborLeaf(node.face, node.uMin - eps, midV);
    const nR = findNeighborLeaf(node.face, node.uMin + node.size + eps, midV);
    const nD = findNeighborLeaf(node.face, midU, node.vMin - eps);
    const nU = findNeighborLeaf(node.face, midU, node.vMin + node.size + eps);
    let mask = 0;
    if (nL && nL.depth < node.depth) mask |= 1;
    if (nR && nR.depth < node.depth) mask |= 2;
    if (nD && nD.depth < node.depth) mask |= 4;
    if (nU && nU.depth < node.depth) mask |= 8;
    return mask;
  }

  function buildChunkMesh(node) {
    const N = chunkSegments;
    const row = N + 1;
    const extRow = N + 3;
    const u0 = node.uMin;
    const v0 = node.vMin;
    const span = node.size;
    const step = span / N;

    const centerU = u0 + span * 0.5;
    const centerV = v0 + span * 0.5;
    cubeFaceUVToSphere(node.face, centerU, centerV, _dirTmp);
    const centerNormElev = sampleNormalizedElevation(_dirTmp.x, _dirTmp.y, _dirTmp.z, node.depth);
    const centerR = elevationToRadius(centerNormElev);
    const cx = _dirTmp.x * centerR;
    const cy = _dirTmp.y * centerR;
    const cz = _dirTmp.z * centerR;

    node.centerDir.set(_dirTmp.x, _dirTmp.y, _dirTmp.z);
    node.centerWorld.set(cx, cy, cz);

    let maxDistSq = 0.0;
    for (let ej = 0; ej < extRow; ej++) {
      const v = v0 + (ej - 1) * step;
      for (let ei = 0; ei < extRow; ei++) {
        const u = u0 + (ei - 1) * step;
        cubeFaceUVToSphere(node.face, u, v, _dirTmp);
        const normElev = sampleNormalizedElevation(_dirTmp.x, _dirTmp.y, _dirTmp.z, node.depth);
        const r = elevationToRadius(normElev);
        const idx = ej * extRow + ei;
        const p3 = idx * 3;
        _scratchDirs[p3] = _dirTmp.x;
        _scratchDirs[p3 + 1] = _dirTmp.y;
        _scratchDirs[p3 + 2] = _dirTmp.z;
        const wx = _dirTmp.x * r;
        const wy = _dirTmp.y * r;
        const wz = _dirTmp.z * r;
        _scratchWorld[p3] = wx;
        _scratchWorld[p3 + 1] = wy;
        _scratchWorld[p3 + 2] = wz;
        _scratchElev[idx] = normElev;

        if (ei >= 1 && ei <= N + 1 && ej >= 1 && ej <= N + 1) {
          const dx = wx - cx;
          const dy = wy - cy;
          const dz = wz - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > maxDistSq) maxDistSq = d2;
        }
      }
    }

    const boundRadius = Math.max(radius * 0.0005, Math.sqrt(maxDistSq));
    node.boundingRadius = boundRadius;
    node.angularRadius = Math.min(Math.PI * 0.5, Math.asin(clamp(boundRadius / Math.max(0.001, radius), 0.0, 1.0)) + 0.04);

    const positions = node.geometry?.attributes?.position?.array || acquireFloat32("vec3", totalVertCount * 3);
    const normals = node.geometry?.attributes?.normal?.array || acquireFloat32("vec3", totalVertCount * 3);
    const uvs = node.geometry?.attributes?.uv?.array || acquireFloat32("vec2", totalVertCount * 2);
    const elevations = node.geometry?.attributes?.aElevation?.array || acquireFloat32("scalar", totalVertCount);
    const slopes = node.geometry?.attributes?.aSlope?.array || acquireFloat32("scalar", totalVertCount);
    const needColors = !albedoTex && !usingCustomShaderMaterial;
    const colors = needColors
      ? (node.geometry?.attributes?.color?.array || new Float32Array(totalVertCount * 3))
      : null;
    const rgbTmp = [0, 0, 0];

    sphereToEquirectUV(node.centerDir.x, node.centerDir.y, node.centerDir.z, _uvTmp);
    const refU = _uvTmp.u;
    let maxEdgeSlope = 0.0;

    for (let j = 0; j < row; j++) {
      const ej = j + 1;
      for (let i = 0; i < row; i++) {
        const ei = i + 1;
        const vIdx = j * row + i;
        const eIdx = ej * extRow + ei;
        const ep3 = eIdx * 3;
        const vp3 = vIdx * 3;
        const vp2 = vIdx * 2;

        positions[vp3] = _scratchWorld[ep3] - cx;
        positions[vp3 + 1] = _scratchWorld[ep3 + 1] - cy;
        positions[vp3 + 2] = _scratchWorld[ep3 + 2] - cz;

        const leftP3 = (ej * extRow + (ei - 1)) * 3;
        const rightP3 = (ej * extRow + (ei + 1)) * 3;
        const downP3 = ((ej - 1) * extRow + ei) * 3;
        const upP3 = ((ej + 1) * extRow + ei) * 3;

        const dux = _scratchWorld[rightP3] - _scratchWorld[leftP3];
        const duy = _scratchWorld[rightP3 + 1] - _scratchWorld[leftP3 + 1];
        const duz = _scratchWorld[rightP3 + 2] - _scratchWorld[leftP3 + 2];

        const dvx = _scratchWorld[upP3] - _scratchWorld[downP3];
        const dvy = _scratchWorld[upP3 + 1] - _scratchWorld[downP3 + 1];
        const dvz = _scratchWorld[upP3 + 2] - _scratchWorld[downP3 + 2];

        let nx = duy * dvz - duz * dvy;
        let ny = duz * dvx - dux * dvz;
        let nz = dux * dvy - duy * dvx;
        const nLen = Math.hypot(nx, ny, nz);
        const rx = _scratchDirs[ep3];
        const ry = _scratchDirs[ep3 + 1];
        const rz = _scratchDirs[ep3 + 2];
        if (nLen > 1e-12) {
          const invN = 1.0 / nLen;
          nx *= invN;
          ny *= invN;
          nz *= invN;
        } else {
          nx = rx;
          ny = ry;
          nz = rz;
        }
        normals[vp3] = nx;
        normals[vp3 + 1] = ny;
        normals[vp3 + 2] = nz;

        sphereToEquirectUV(rx, ry, rz, _uvTmp);
        let texU = _uvTmp.u;
        const du = texU - refU;
        if (du > 0.5) texU -= 1.0;
        else if (du < -0.5) texU += 1.0;
        uvs[vp2] = texU;
        uvs[vp2 + 1] = 1.0 - _uvTmp.v;

        const normElev = _scratchElev[eIdx];
        const slope = clamp(1.0 - clamp(nx * rx + ny * ry + nz * rz, -1.0, 1.0), 0.0, 1.0);
        elevations[vIdx] = normElev;
        slopes[vIdx] = slope;
        if ((i === 0 || i === N || j === 0 || j === N) && slope > maxEdgeSlope) {
          maxEdgeSlope = slope;
        }

        if (colors) {
          computeHypsometricColor(normElev, slope, Math.abs(ry), rgbTmp);
          colors[vp3] = rgbTmp[0];
          colors[vp3 + 1] = rgbTmp[1];
          colors[vp3 + 2] = rgbTmp[2];
        }
      }
    }

    // Snap odd boundary vertices along edges bordering coarser (depth - 1) neighbors to eliminate T-junction notches
    const edgeCoarseMask = computeNodeEdgeCoarseMask(node);
    node._edgeCoarseMask = edgeCoarseMask;
    function _snapOddVertex(dstIdx, aIdx, bIdx) {
      const d3 = dstIdx * 3, a3 = aIdx * 3, b3 = bIdx * 3;
      positions[d3] = 0.5 * (positions[a3] + positions[b3]);
      positions[d3 + 1] = 0.5 * (positions[a3 + 1] + positions[b3 + 1]);
      positions[d3 + 2] = 0.5 * (positions[a3 + 2] + positions[b3 + 2]);
      let nx = 0.5 * (normals[a3] + normals[b3]);
      let ny = 0.5 * (normals[a3 + 1] + normals[b3 + 1]);
      let nz = 0.5 * (normals[a3 + 2] + normals[b3 + 2]);
      const nl = Math.hypot(nx, ny, nz) || 1.0;
      normals[d3] = nx / nl;
      normals[d3 + 1] = ny / nl;
      normals[d3 + 2] = nz / nl;
      elevations[dstIdx] = 0.5 * (elevations[aIdx] + elevations[bIdx]);
      slopes[dstIdx] = 0.5 * (slopes[aIdx] + slopes[bIdx]);
      const d2 = dstIdx * 2, a2 = aIdx * 2, b2 = bIdx * 2;
      uvs[d2] = 0.5 * (uvs[a2] + uvs[b2]);
      uvs[d2 + 1] = 0.5 * (uvs[a2 + 1] + uvs[b2 + 1]);
      if (colors) {
        colors[d3] = 0.5 * (colors[a3] + colors[b3]);
        colors[d3 + 1] = 0.5 * (colors[a3 + 1] + colors[b3 + 1]);
        colors[d3 + 2] = 0.5 * (colors[a3 + 2] + colors[b3 + 2]);
      }
    }
    if (edgeCoarseMask & 1) {
      for (let j = 1; j < N; j += 2) _snapOddVertex(j * row, (j - 1) * row, (j + 1) * row);
    }
    if (edgeCoarseMask & 2) {
      for (let j = 1; j < N; j += 2) _snapOddVertex(j * row + N, (j - 1) * row + N, (j + 1) * row + N);
    }
    if (edgeCoarseMask & 4) {
      for (let i = 1; i < N; i += 2) _snapOddVertex(i, i - 1, i + 1);
    }
    if (edgeCoarseMask & 8) {
      const topOff = N * row;
      for (let i = 1; i < N; i += 2) _snapOddVertex(topOff + i, topOff + i - 1, topOff + i + 1);
    }

    // Tightly bounded skirt depth: seals 2:1 LOD seams with zero vertical horizon ribbon artifacts
    const chunkArc = radius * span * 0.86;
    const slopeScale = 1.0 + maxEdgeSlope * 0.35;
    const coarseCap = node.depth <= 1 ? heightScale * 0.008 : (node.depth === 2 ? heightScale * 0.024 : heightScale * 0.095);
    const depthReliefFloor = heightScale * 0.028 * Math.pow(0.62, Math.max(0, node.depth - 3));
    const baseSkirtDepth = clamp(
      Math.max(depthReliefFloor, chunkArc * skirtRatio * 0.38) * slopeScale,
      radius * 0.00022,
      coarseCap
    );
    const skirtBottomOffset = coreVertCount;
    const skirtTopOffset = skirtBottomOffset + row;
    const skirtLeftOffset = skirtTopOffset + row;
    const skirtRightOffset = skirtLeftOffset + row;

    function writeSkirtVertex(dstIdx, srcGridI, srcGridJ) {
      const srcVIdx = srcGridJ * row + srcGridI;
      const srcEIdx = (srcGridJ + 1) * extRow + (srcGridI + 1);
      const sp3 = srcVIdx * 3;
      const dp3 = dstIdx * 3;
      const ep3 = srcEIdx * 3;
      const rx = _scratchDirs[ep3];
      const ry = _scratchDirs[ep3 + 1];
      const rz = _scratchDirs[ep3 + 2];

      const srcElev = elevations[srcVIdx];
      const landFactor = smoothstep(seaLevel - 0.035, seaLevel + 0.055, srcElev);
      const sagitta = (chunkArc * chunkArc) / (8.0 * Math.max(0.001, radius));
      const oceanTuck = Math.max(sagitta * 2.1, baseSkirtDepth * 0.65, radius * 0.0032);
      const localSkirt = oceanTuck + (Math.max(baseSkirtDepth, oceanTuck) - oceanTuck) * landFactor;

      positions[dp3] = positions[sp3] - rx * localSkirt;
      positions[dp3 + 1] = positions[sp3 + 1] - ry * localSkirt;
      positions[dp3 + 2] = positions[sp3 + 2] - rz * localSkirt;

      // Preserve exact source surface normal, elevation, and slope so skirts blend seamlessly at oblique horizons
      normals[dp3] = normals[sp3];
      normals[dp3 + 1] = normals[sp3 + 1];
      normals[dp3 + 2] = normals[sp3 + 2];
      elevations[dstIdx] = srcElev;
      slopes[dstIdx] = slopes[srcVIdx];

      uvs[dstIdx * 2] = uvs[srcVIdx * 2];
      uvs[dstIdx * 2 + 1] = uvs[srcVIdx * 2 + 1];

      if (colors) {
        colors[dp3] = colors[sp3];
        colors[dp3 + 1] = colors[sp3 + 1];
        colors[dp3 + 2] = colors[sp3 + 2];
      }
    }

    for (let i = 0; i < row; i++) {
      writeSkirtVertex(skirtBottomOffset + i, i, 0);
      writeSkirtVertex(skirtTopOffset + i, i, N);
    }
    for (let j = 0; j < row; j++) {
      writeSkirtVertex(skirtLeftOffset + j, 0, j);
      writeSkirtVertex(skirtRightOffset + j, N, j);
    }

    let geo = node.geometry;
    if (!geo) {
      geo = new T.BufferGeometry();
      geo.setIndex(sharedIndexBuffer);
      geo.setAttribute("position", new T.BufferAttribute(positions, 3));
      geo.setAttribute("normal", new T.BufferAttribute(normals, 3));
      geo.setAttribute("uv", new T.BufferAttribute(uvs, 2));
      const elevAttr = new T.BufferAttribute(elevations, 1);
      geo.setAttribute("aElevation", elevAttr);
      geo.setAttribute("aElevNorm", elevAttr);
      geo.setAttribute("aSlope", new T.BufferAttribute(slopes, 1));
      if (colors) {
        geo.setAttribute("color", new T.BufferAttribute(colors, 3));
      }
      node.geometry = geo;
    } else {
      geo.attributes.position.needsUpdate = true;
      geo.attributes.normal.needsUpdate = true;
      geo.attributes.uv.needsUpdate = true;
      geo.attributes.aElevation.needsUpdate = true;
      geo.attributes.aSlope.needsUpdate = true;
      if (colors && geo.attributes.color) {
        geo.attributes.color.needsUpdate = true;
      }
    }
    geo.boundingSphere = new T.Sphere(new T.Vector3(0, 0, 0), boundRadius + baseSkirtDepth + heightScale * 1.5);

    if (!node.mesh) {
      const mesh = new T.Mesh(geo, currentDebugMode === "normal" ? terrainMaterial : getDebugChunkMaterial());
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.name = `cdlod_f${node.face}_d${node.depth}`;
      if (node.depth > minDepth) mesh.visible = false;
      node.mesh = mesh;
      terrainGroup.add(mesh);
    }
    node.mesh.position.copy(node.centerWorld);
    node.builtVersion = heightSource.version;
    node.dirty = false;
  }

  // ---------------------------------------------------------------------------
  // 6-Face Quadtree Node Structure & 2:1 Balanced Adaptive Split/Merge Scheduler
  // ---------------------------------------------------------------------------
  class QuadNode {
    constructor(face, depth, uMin, vMin, size) {
      this.face = face;
      this.depth = depth;
      this.uMin = uMin;
      this.vMin = vMin;
      this.size = size;
      this.children = null;
      this.geometry = null;
      this.mesh = null;
      this.centerDir = new T.Vector3();
      this.centerWorld = new T.Vector3();
      this.boundingRadius = radius * size * 0.72;
      this.angularRadius = Math.min(Math.PI * 0.5, size * 0.75);
      this.dirty = true;
      this.builtVersion = -1;

      const cu = uMin + size * 0.5;
      const cv = vMin + size * 0.5;
      cubeFaceUVToSphere(face, cu, cv, _dirTmp);
      this.centerDir.set(_dirTmp.x, _dirTmp.y, _dirTmp.z);
      this.centerWorld.set(_dirTmp.x * radius, _dirTmp.y * radius, _dirTmp.z * radius);
    }

    isLeaf() {
      return this.children === null;
    }

    disposeSubtree() {
      if (this.children) {
        for (let i = 0; i < 4; i++) {
          this.children[i].disposeSubtree();
        }
        this.children = null;
      }
      if (this.mesh) {
        terrainGroup.remove(this.mesh);
        this.mesh = null;
      }
      if (this.geometry) {
        releaseChunkBuffers(this.geometry);
        this.geometry.dispose();
        this.geometry = null;
      }
    }
  }

  const faceRoots = [];
  for (let f = 0; f < 6; f++) {
    faceRoots.push(new QuadNode(f, 0, -1.0, -1.0, 2.0));
  }

  function markAllNodesDirty(node) {
    node.dirty = true;
    if (node.children) {
      for (let i = 0; i < 4; i++) markAllNodesDirty(node.children[i]);
    }
  }

  function splitNode(node) {
    if (node.children) return;
    const half = node.size * 0.5;
    const d1 = node.depth + 1;
    node.children = [
      new QuadNode(node.face, d1, node.uMin, node.vMin, half),
      new QuadNode(node.face, d1, node.uMin + half, node.vMin, half),
      new QuadNode(node.face, d1, node.uMin, node.vMin + half, half),
      new QuadNode(node.face, d1, node.uMin + half, node.vMin + half, half),
    ];
  }

  function mergeNode(node) {
    if (!node.children) return;
    for (let i = 0; i < 4; i++) {
      node.children[i].disposeSubtree();
    }
    node.children = null;
  }

  function buildInitialTree(node) {
    if (node.depth < minDepth) {
      splitNode(node);
      for (let i = 0; i < 4; i++) buildInitialTree(node.children[i]);
    } else {
      buildChunkMesh(node);
      if (node.mesh) node.mesh.visible = true;
    }
  }
  for (let f = 0; f < 6; f++) {
    buildInitialTree(faceRoots[f]);
  }

  function findLeafAtFaceUV(rootNode, u, v) {
    let cur = rootNode;
    while (cur && cur.children) {
      const midU = cur.uMin + cur.size * 0.5;
      const midV = cur.vMin + cur.size * 0.5;
      const idx = (v >= midV ? 2 : 0) + (u >= midU ? 1 : 0);
      cur = cur.children[idx];
    }
    return cur;
  }

  // Reusable culling & camera transform objects
  const _invPlanetMat = new T.Matrix4();
  const _camLocalPos = new T.Vector3();
  const _camLocalDir = new T.Vector3();
  const _focusLocalPos = new T.Vector3();
  const _camLookDir = new T.Vector3();
  const _camRayTarget = new T.Vector3();
  const _frustum = new T.Frustum();
  const _projScreenMat = new T.Matrix4();
  const _worldSphere = new T.Sphere();
  const _chunkWorldPos = new T.Vector3();
  const _buildQueue = [];
  const _activeLeaves = [];
  const _depthHistogram = {};

  let activeLeafCount = 0;
  let activeMaxDepth = minDepth;
  let lastFrameBuilds = 0;
  let buildBudgetFrameEmaMs = 16.7;
  let buildBudgetLastUpdateMs = 0;
  let lastAltRegionSig = "";

  function updateQuadtree(camera, controls = null) {
    if (!camera || isDisposed) return;

    planetSpinGroup.updateWorldMatrix(true, false);
    _invPlanetMat.copy(planetSpinGroup.matrixWorld).invert();
    _camLocalPos.copy(camera.position).applyMatrix4(_invPlanetMat);

    const camDist = _camLocalPos.length();
    lastAltitude = Math.max(0.0, camDist - radius);
    if (loadedDetailRegions.length > 0) {
      let altSig = "";
      for (let ri = 0; ri < loadedDetailRegions.length; ri++) {
        const dr = loadedDetailRegions[ri];
        const mn = dr.min_alt != null ? Number(dr.min_alt) : NaN;
        const mx = dr.max_alt != null ? Number(dr.max_alt) : NaN;
        const ok = (!Number.isFinite(mn) || lastAltitude >= mn) && (!Number.isFinite(mx) || lastAltitude <= mx);
        if (ok) altSig += (dr.id || ri) + ",";
      }
      if (altSig !== lastAltRegionSig) {
        lastAltRegionSig = altSig;
        heightSource.version++;
        for (let f = 0; f < 6; f++) markAllNodesDirty(faceRoots[f]);
      }
    }
    if (camDist > 1e-6) {
      _camLocalDir.copy(_camLocalPos).divideScalar(camDist);
    } else {
      _camLocalDir.set(0, 1, 0);
    }

    // Resolve controls.target & camera view-ray intersection in planet-local space
    let hasFocusTarget = false;
    if (controls && controls.target && controls.target.lengthSq() > radius * radius * 0.25) {
      _focusLocalPos.copy(controls.target).applyMatrix4(_invPlanetMat);
      const focusR = _focusLocalPos.length();
      if (focusR > radius * 0.5 && focusR < radius * 2.2) {
        hasFocusTarget = true;
      }
    } else if (typeof camera.getWorldDirection === "function") {
      camera.getWorldDirection(_camLookDir);
      _camRayTarget.copy(camera.position).addScaledVector(_camLookDir, Math.max(lastAltitude, radius * 0.15));
      _focusLocalPos.copy(_camRayTarget).applyMatrix4(_invPlanetMat);
      if (_focusLocalPos.lengthSq() > 1e-4) {
        _focusLocalPos.normalize().multiplyScalar(radius);
        hasFocusTarget = true;
      }
    }
    const focusBoostActive = hasFocusTarget && lastAltitude < radius * 1.45;
    const focusLocalDirX = focusBoostActive ? _focusLocalPos.x / Math.max(1e-5, _focusLocalPos.length()) : 0;
    const focusLocalDirY = focusBoostActive ? _focusLocalPos.y / Math.max(1e-5, _focusLocalPos.length()) : 0;
    const focusLocalDirZ = focusBoostActive ? _focusLocalPos.z / Math.max(1e-5, _focusLocalPos.length()) : 0;
    const focusMaxDepth = Math.min(10, maxDepth + 1);
    const closeFocusConeActive = focusBoostActive && lastAltitude < radius * 0.45;

    const effectiveR = Math.max(0.001, radius - heightScale * 0.5);
    const horizonCos = camDist > effectiveR ? effectiveR / camDist : -1.0;
    const horizonAngle = Math.acos(clamp(horizonCos, -1.0, 1.0));

    _projScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreenMat);

    _buildQueue.length = 0;
    _activeLeaves.length = 0;
    for (const k of Object.keys(_depthHistogram)) delete _depthHistogram[k];
    activeLeafCount = 0;
    activeMaxDepth = 0;

    function computeFocusPriority(targetNode, siblingBonus = 0.0) {
      const camD = Math.max(0.001, _camLocalPos.distanceTo(targetNode.centerWorld) - targetNode.boundingRadius);
      const focusD = focusBoostActive
        ? Math.max(0.001, _focusLocalPos.distanceTo(targetNode.centerWorld) - targetNode.boundingRadius)
        : camD;
      const weightedDist = focusBoostActive ? Math.min(camD, focusD * 0.88 + camD * 0.18) : camD;
      return targetNode.depth * (radius * 0.38) + weightedDist - siblingBonus;
    }

    function recordVisibleLeaf(leafNode) {
      _activeLeaves.push(leafNode);
      activeLeafCount++;
      if (leafNode.depth > activeMaxDepth) activeMaxDepth = leafNode.depth;
      const dk = String(leafNode.depth);
      _depthHistogram[dk] = (_depthHistogram[dk] || 0) + 1;
    }

    function setSubtreeVisible(targetNode, vis) {
      if (!targetNode) return;
      if (targetNode.mesh) targetNode.mesh.visible = vis;
      if (targetNode.children) {
        for (let i = 0; i < 4; i++) {
          setSubtreeVisible(targetNode.children[i], vis);
        }
      }
    }

    function isSubtreeRenderReady(targetNode) {
      if (!targetNode) return false;
      if (targetNode.isLeaf()) return Boolean(targetNode.mesh);
      if (targetNode.mesh) return true;
      for (let i = 0; i < 4; i++) {
        if (!isSubtreeRenderReady(targetNode.children[i])) return false;
      }
      return true;
    }

    function queueMissingSubtreeLeaves(targetNode, siblingBonus) {
      if (!targetNode) return;
      if (targetNode.isLeaf()) {
        if (!targetNode.mesh) {
          _buildQueue.push({ node: targetNode, priority: computeFocusPriority(targetNode, siblingBonus) });
        }
      } else if (targetNode.children) {
        for (let i = 0; i < 4; i++) {
          queueMissingSubtreeLeaves(targetNode.children[i], siblingBonus);
        }
      }
    }

    function traverse(node, parentVisible) {
      const dotToCam = node.centerDir.dot(_camLocalDir);
      const angleToCam = Math.acos(clamp(dotToCam, -1.0, 1.0));
      // Conservative far-limb horizon margin so coarse limb chunks never pop or leave edge slivers
      const behindHorizon = camDist > radius * 1.02 && (angleToCam - node.angularRadius * 1.48 > horizonAngle + 0.62);

      // Frustum check with conservative bounding margin covering max heightScale peaks & oblique ocean chunks
      _chunkWorldPos.copy(node.centerWorld).applyMatrix4(planetSpinGroup.matrixWorld);
      _worldSphere.center.copy(_chunkWorldPos);
      _worldSphere.radius = node.boundingRadius * 2.15 + heightScale * 1.35;
      const inFrustum = !behindHorizon && _frustum.intersectsSphere(_worldSphere);

      const distToCenter = _camLocalPos.distanceTo(node.centerWorld);
      const distToEdge = Math.max(0.001, distToCenter - node.boundingRadius);
      let effectiveDist = distToEdge;
      if (focusBoostActive) {
        const focusEdge = Math.max(0.001, _focusLocalPos.distanceTo(node.centerWorld) - node.boundingRadius);
        const focusMetric = focusEdge * 1.08 + lastAltitude * 0.22;
        if (focusMetric < effectiveDist) effectiveDist = focusMetric;
      }
      const chunkArcSize = radius * node.size * 0.86;

      // Boost close-up focus cone by +1 LOD depth for 2x sharper island/cliff/ridge silhouettes
      let nodeMaxDepth = maxDepth;
      if (closeFocusConeActive) {
        const dotFocus =
          node.centerDir.x * focusLocalDirX +
          node.centerDir.y * focusLocalDirY +
          node.centerDir.z * focusLocalDirZ;
        if (dotFocus > 0.992) {
          nodeMaxDepth = focusMaxDepth;
        }
      }

      const wantSplit =
        node.depth < minDepth ||
        (inFrustum && node.depth < nodeMaxDepth && effectiveDist < chunkArcSize * splitFactor);

      const wantMerge =
        node.depth >= minDepth &&
        (!inFrustum || effectiveDist > chunkArcSize * splitFactor * mergeHysteresis);

      if (node.isLeaf()) {
        if (wantSplit && !node.mesh) {
          // Never split a leaf before its own fallback mesh exists (prevents mid-flight chunk holes)
          _buildQueue.push({ node, priority: computeFocusPriority(node, radius * 0.22) });
        } else if (wantSplit) {
          splitNode(node);
          if (node.mesh) node.mesh.visible = parentVisible && inFrustum;
          for (let i = 0; i < 4; i++) {
            const ch = node.children[i];
            _buildQueue.push({ node: ch, priority: computeFocusPriority(ch, 0.0) });
          }
          if (parentVisible && inFrustum) recordVisibleLeaf(node);
        } else {
          if (node.dirty || !node.mesh) {
            _buildQueue.push({ node, priority: computeFocusPriority(node, radius * 0.12) });
          }
          if (node.mesh) {
            node.mesh.visible = parentVisible && inFrustum;
          }
          if (parentVisible && inFrustum) {
            recordVisibleLeaf(node);
          }
        }
      } else {
        if (wantMerge) {
          if (!node.mesh || node.dirty) {
            _buildQueue.push({ node, priority: computeFocusPriority(node, radius * 0.08) });
            let mergeReady = 0;
            for (let i = 0; i < 4; i++) {
              if (isSubtreeRenderReady(node.children[i])) mergeReady++;
            }
            if (mergeReady === 4) {
              if (node.mesh) node.mesh.visible = false;
              for (let i = 0; i < 4; i++) {
                traverse(node.children[i], parentVisible);
              }
            } else if (node.mesh) {
              node.mesh.visible = parentVisible && inFrustum;
              for (let i = 0; i < 4; i++) setSubtreeVisible(node.children[i], false);
              if (parentVisible && inFrustum) recordVisibleLeaf(node);
            } else {
              for (let i = 0; i < 4; i++) {
                traverse(node.children[i], parentVisible);
              }
            }
          } else {
            mergeNode(node);
            node.mesh.visible = parentVisible && inFrustum;
            if (parentVisible && inFrustum) {
              recordVisibleLeaf(node);
            }
          }
        } else {
          let readyCount = 0;
          for (let i = 0; i < 4; i++) {
            if (isSubtreeRenderReady(node.children[i])) readyCount++;
          }
          if (readyCount === 4) {
            if (node.mesh) node.mesh.visible = false;
            for (let i = 0; i < 4; i++) {
              traverse(node.children[i], parentVisible);
            }
          } else {
            const siblingBonus = readyCount > 0 ? radius * (0.14 + readyCount * 0.06) : 0.0;
            for (let i = 0; i < 4; i++) {
              const ch = node.children[i];
              if (!isSubtreeRenderReady(ch)) {
                queueMissingSubtreeLeaves(ch, siblingBonus);
              }
            }
            // Keep parent strictly visible until all 4 child subtrees have built meshes
            if (node.mesh) node.mesh.visible = parentVisible && inFrustum;
            for (let i = 0; i < 4; i++) {
              setSubtreeVisible(node.children[i], false);
            }
            if (parentVisible && inFrustum) {
              recordVisibleLeaf(node);
            }
          }
        }
      }
    }

    for (let f = 0; f < 6; f++) {
      traverse(faceRoots[f], true);
    }

    // Multi-pass Cross-Face 2:1 Balanced Quadtree enforcement (covers lon=135 deg cube-face seam)
    if (_activeLeaves.length > 0) {
      const eps = 1e-4;
      for (let pass = 0; pass < 5; pass++) {
        let splitAny = false;
        const passLeaves = [];
        for (let i = 0; i < _activeLeaves.length; i++) {
          const lf = _activeLeaves[i];
          if (lf.isLeaf()) passLeaves.push(lf);
          else if (lf.children) {
            for (let c = 0; c < 4; c++) if (lf.children[c].isLeaf()) passLeaves.push(lf.children[c]);
          }
        }
        for (let i = 0; i < passLeaves.length; i++) {
          const leaf = passLeaves[i];
          if (!leaf.isLeaf() || !leaf.mesh || leaf.depth >= focusMaxDepth) continue;
          const midU = leaf.uMin + leaf.size * 0.5;
          const midV = leaf.vMin + leaf.size * 0.5;
          const nLeft = findNeighborLeaf(leaf.face, leaf.uMin - eps, midV);
          const nRight = findNeighborLeaf(leaf.face, leaf.uMin + leaf.size + eps, midV);
          const nDown = findNeighborLeaf(leaf.face, midU, leaf.vMin - eps);
          const nUp = findNeighborLeaf(leaf.face, midU, leaf.vMin + leaf.size + eps);
          const maxNeighborDepth = Math.max(
            nLeft ? nLeft.depth : 0,
            nRight ? nRight.depth : 0,
            nDown ? nDown.depth : 0,
            nUp ? nUp.depth : 0
          );
          if (maxNeighborDepth - leaf.depth > 1) {
            splitNode(leaf);
            splitAny = true;
            for (let c = 0; c < 4; c++) {
              const ch = leaf.children[c];
              _buildQueue.push({ node: ch, priority: computeFocusPriority(ch, radius * 0.25) });
            }
          }
        }
        if (!splitAny) break;
      }
      for (let i = 0; i < _activeLeaves.length; i++) {
        const leaf = _activeLeaves[i];
        if (!leaf.isLeaf() || !leaf.mesh) continue;
        const mask = computeNodeEdgeCoarseMask(leaf);
        if (leaf._edgeCoarseMask !== undefined && leaf._edgeCoarseMask !== mask) {
          leaf.dirty = true;
          _buildQueue.push({ node: leaf, priority: computeFocusPriority(leaf, radius * 0.15) });
        }
      }
    }

    // Frame-budgeted breadth-balanced chunk building.
    // Chunk builds are the single most expensive CPU job in this plugin (~2-3 ms each because
    // every vertex re-evaluates the depth-invariant procedural relief). Two failure modes were
    // measured on the continent/close-up views and are both fixed here:
    //  1. The aggressive path spent 12 ms/frame, which on a 60 Hz display leaves no room for the
    //     ~10 ms render pass, so every streaming frame missed vsync; the frame-interval EMA then
    //     climbed past the headroom threshold, the budget collapsed to 3.5 ms, and the two states
    //     oscillated - measured as 30% dropped frames with 230 ms p95 stalls.
    //  2. Base-level upgrades (`depth <= minDepth`) bypassed the budget entirely, so the first
    //     heightmap-driven rebuild of all base chunks landed as a single 1.6-1.9 s freeze.
    // The aggressive path is now capped at 6 ms (fits beside a 10 ms render inside 16.7 ms) and
    // base upgrades are time-sliced like any other chunk.
    lastFrameBuilds = 0;
    if (_buildQueue.length > 0) {
      _buildQueue.sort((a, b) => a.priority - b.priority);
      const hasHeadroom = buildBudgetFrameEmaMs < 17.6;
      const effectiveMaxBuilds = hasHeadroom
        ? Math.min(6, maxBuildsPerFrame + 2)
        : Math.max(1, maxBuildsPerFrame - 3);
      const effectiveBudgetMs = hasHeadroom
        ? Math.max(frameBudgetMs, 6.0)
        : Math.min(frameBudgetMs, 2.5);
      const tStart = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
      for (let i = 0; i < _buildQueue.length; i++) {
        const item = _buildQueue[i];
        if (!item.node.dirty && item.node.mesh) continue;
        buildChunkMesh(item.node);
        lastFrameBuilds++;
        if (lastFrameBuilds >= effectiveMaxBuilds) break;
        const now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
        if (now - tStart >= effectiveBudgetMs) break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Ocean, Atmosphere & Cloud Shells (Locked Clearances Above Highest Peaks)
  // ---------------------------------------------------------------------------
  let oceanMesh = null;
  let oceanMat = null;
  if (oceanEnabled && usingCustomShaderMaterial) {
    // Inner abyssal ocean backing sphere seals any transient oblique LOD transition against deep space
    const abyssGeo = trackGeo(new T.SphereGeometry(radius * 0.9965, 64, 48));
    const abyssMat = trackMat(new T.MeshBasicMaterial({
      color: new T.Color(params.ocean_color || "#103552"),
      depthWrite: true,
      side: T.FrontSide,
    }));
    const abyssMesh = new T.Mesh(abyssGeo, abyssMat);
    abyssMesh.name = "planetary_cdlod_ocean_backing";
    abyssMesh.renderOrder = -1;
    planetSpinGroup.add(abyssMesh);
  }
  if (oceanEnabled && !usingCustomShaderMaterial) {
    const oceanGeo = trackGeo(new T.SphereGeometry(radius * 1.0002, 72, 48));
    oceanMat = trackMat(new T.MeshPhysicalMaterial({
      color: new T.Color(params.ocean_color || "#1e4b68"),
      roughness: 0.22,
      metalness: 0.08,
      clearcoat: 0.65,
      clearcoatRoughness: 0.18,
      transparent: true,
      opacity: 0.88,
      depthWrite: true,
    }));
    oceanMesh = new T.Mesh(oceanGeo, oceanMat);
    oceanMesh.name = "planetary_cdlod_ocean";
    oceanMesh.receiveShadow = true;
    planetSpinGroup.add(oceanMesh);
  }

  const lockedAtmosphereRadius = Math.max(radius * 1.088, radius + heightScale * 2.20);
  const lockedCloudRadius = Math.max(radius * 1.046, radius + heightScale * 1.32);

  let atmosphereMesh = null;
  let atmosphereMat = null;
  if (atmosphereEnabled) {
    if (shaderMod && typeof shaderMod.createAtmosphereShell === "function") {
      try {
        const atmo = shaderMod.createAtmosphereShell({
          THREE: T,
          planetRadius: radius,
          radius,
          atmosphereRadius: lockedAtmosphereRadius,
          sunDir,
          sunDirection: sunDir,
          theme: currentTheme,
          params,
        });
        if (atmo) {
          atmosphereMesh = atmo;
          planetSpinGroup.add(atmosphereMesh);
        }
      } catch {
        atmosphereMesh = null;
      }
    }
    if (!atmosphereMesh) {
      const atmoGeo = trackGeo(new T.SphereGeometry(lockedAtmosphereRadius, 64, 48));
      atmosphereMat = trackMat(new T.ShaderMaterial({
        uniforms: {
          uSunDir: sharedUniforms.uSunDir,
          uThemeDark: sharedUniforms.uThemeDark,
          uStratumPeel: sharedUniforms.uStratumPeel,
          uColorDay: { value: new T.Color(params.atmosphere_color || "#6aa8e8") },
          uColorSunset: { value: new T.Color(params.sunset_color || "#d88d56") },
        },
        vertexShader: `
          varying vec3 vWorldNormal;
          varying vec3 vWorldPos;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          uniform float uThemeDark;
          uniform float uStratumPeel;
          uniform vec3 uColorDay;
          uniform vec3 uColorSunset;
          varying vec3 vWorldNormal;
          varying vec3 vWorldPos;
          void main() {
            vec3 N = normalize(vWorldNormal);
            vec3 V = normalize(cameraPosition - vWorldPos);
            float ndotv = abs(dot(N, V));
            float rim = pow(clamp(1.0 - ndotv, 0.0, 1.0), 3.1);
            float sunLit = smoothstep(-0.28, 0.45, dot(N, normalize(uSunDir)));
            float terminator = exp(-pow((dot(N, normalize(uSunDir)) + 0.05) * 3.8, 2.0));
            vec3 col = mix(uColorDay * 0.25, uColorDay, sunLit) + uColorSunset * terminator * 0.35;
            float alpha = rim * mix(0.42, 0.62, uThemeDark) * (1.0 - uStratumPeel * 0.85);
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
          }
        `,
        side: T.BackSide,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
      }));
      atmosphereMesh = new T.Mesh(atmoGeo, atmosphereMat);
      atmosphereMesh.name = "planetary_cdlod_atmosphere";
      planetSpinGroup.add(atmosphereMesh);
    }
  }

  let cloudMesh = null;
  let cloudMat = null;
  if (cloudsEnabled) {
    if (shaderMod && typeof shaderMod.createCloudShell === "function") {
      try {
        const clouds = shaderMod.createCloudShell({
          THREE: T,
          planetRadius: radius,
          radius,
          cloudRadius: lockedCloudRadius,
          cloudMap: cloudTex,
          sunDir,
          sunDirection: sunDir,
          params,
        });
        if (clouds) {
          cloudMesh = clouds;
          planetSpinGroup.add(cloudMesh);
        }
      } catch {
        cloudMesh = null;
      }
    }
    if (!cloudMesh && cloudTex) {
      const cloudGeo = trackGeo(new T.SphereGeometry(lockedCloudRadius, 64, 40));
      cloudMat = trackMat(new T.MeshStandardMaterial({
        map: cloudTex,
        alphaMap: cloudTex,
        transparent: true,
        opacity: 0.42,
        roughness: 0.92,
        metalness: 0.0,
        depthWrite: false,
      }));
      cloudMesh = new T.Mesh(cloudGeo, cloudMat);
      cloudMesh.name = "planetary_cdlod_clouds";
      planetSpinGroup.add(cloudMesh);
    }
  }

  // ---------------------------------------------------------------------------
  // Deep Space Starfield & Cosmic Dust Backdrop Dome (`./planetary_shaders.js`)
  // ---------------------------------------------------------------------------
  let spaceBackdrop = null;
  let lastSpaceOpacity = orreryEnabled ? 0.0 : 1.0;
  if (shaderMod && typeof shaderMod.createDeepSpaceBackdrop === "function") {
    try {
      spaceBackdrop = shaderMod.createDeepSpaceBackdrop({
        radius: radius * 42.0,
        starCount: isLowSpecGPU ? 1200 : 2400,
        opacity: lastSpaceOpacity,
      });
      if (spaceBackdrop) {
        spaceBackdrop.visible = lastSpaceOpacity > 0.005;
        root.add(spaceBackdrop);
        spaceBackdrop.traverse((obj) => {
          if (obj.geometry) trackGeo(obj.geometry);
          if (obj.material) trackMat(obj.material);
        });
      }
    } catch {
      spaceBackdrop = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Monumental Cathedral Rotunda & Four-Mode Orrery Shell (`./cathedral_orrery_shell.js`)
  // ---------------------------------------------------------------------------
  let cathedralShell = null;
  if (orreryEnabled) {
    try {
      await cartridgeAssetGate;
      const shellMod = await import("./cathedral_orrery_shell.js");
      if (shellMod && typeof shellMod.createCathedralOrreryShell === "function" && !isDisposed) {
        const shellParams = { ...params, ...(orreryConfig || {}) };
        cathedralShell = shellMod.createCathedralOrreryShell({
          THREE: T,
          planetRadius: radius,
          params: shellParams,
          theme: currentTheme,
          maxAnisotropy,
          sunDir,
          assetPackExists: hasCartridgeAsset,
        });
        if (cathedralShell && cathedralShell.group) {
          root.add(cathedralShell.group);
        }
      }
    } catch {
      cathedralShell = null;
    }
  }

  // ---------------------------------------------------------------------------
  // 0-Texture Dimensional Canopy Shell (Geodesic Bridges + Quasi-Tone Ripples)
  // and Wheel (O) -> Axial Pillar (I) Singularity Beam
  // ---------------------------------------------------------------------------
  let canopyMesh = null;
  let singularityMesh = null;
  const augurLensState = { dir: [0, 0, 1], radius: 0.25, strength: 0.0, targetStrength: 0.0 };
  const dimensionShiftState = {
    lensStrength: 0.0,
    shadowIntensity: 0.0,
    targetShadowIntensity: 0.0,
    mirrorBlend: 0.0,
    targetMirrorBlend: 0.0,
    towerCollapse: 0.0,
    targetTowerCollapse: 0.0,
  };
  const shadowParamsState = { sunAngleSeed: 0.0, shadowDriftPhase: 0.0, palimpsestDepth: 1.0 };

  function collectCanopyAnchorDirs() {
    const dirs = [];
    const models = Array.isArray(params.surface_models) ? params.surface_models : [];
    for (const m of models) {
      if (dirs.length >= 6) break;
      const lat = Number(m?.lat ?? m?.latitude);
      const lon = Number(m?.lon ?? m?.longitude);
      const cat = String(m?.category || m?.role || m?.layer || "").toLowerCase();
      if (Number.isFinite(lat) && Number.isFinite(lon) && (cat.includes("tower") || cat.includes("anchor") || cat.includes("hero") || cat.includes("monument"))) {
        const v = latLonToUnitDir(lat, lon);
        dirs.push([v.x, v.y, v.z]);
      }
    }
    if (dirs.length < 3 && activeTemporalField && Array.isArray(activeTemporalField.zones)) {
      for (const z of activeTemporalField.zones) {
        if (dirs.length >= 6) break;
        if (Array.isArray(z?.dir) && z.dir.length >= 3) {
          dirs.push([z.dir[0], z.dir[1], z.dir[2]]);
        }
      }
    }
    if (dirs.length < 3) {
      // Fallback: 5 evenly spaced geodesic anchor nodes if scenario provides none
      const fallbackCoords = [[10, -55], [73, -34], [15, -150], [-26, 121], [-64, -55]];
      for (const [la, lo] of fallbackCoords) {
        if (dirs.length >= 6) break;
        const v = latLonToUnitDir(la, lo);
        dirs.push([v.x, v.y, v.z]);
      }
    }
    return dirs;
  }

  if (shaderMod && typeof shaderMod.createDimensionalCanopyShell === "function") {
    try {
      canopyMesh = shaderMod.createDimensionalCanopyShell({
        THREE: T,
        planetRadius: radius,
        towerDirs: collectCanopyAnchorDirs(),
      });
      if (canopyMesh) {
        planetSpinGroup.add(canopyMesh);
        trackGeo(canopyMesh.geometry);
        trackMat(canopyMesh.material);
      }
    } catch {
      canopyMesh = null;
    }
  }
  if (shaderMod && typeof shaderMod.createWheelToTowerSingularity === "function") {
    try {
      singularityMesh = shaderMod.createWheelToTowerSingularity({
        THREE: T,
        planetRadius: radius,
      });
      if (singularityMesh) {
        root.add(singularityMesh);
        trackGeo(singularityMesh.geometry);
        trackMat(singularityMesh.material);
      }
    } catch {
      singularityMesh = null;
    }
  }

  function computeCathedralFade(altitude) {
    if (!orreryEnabled || !cathedralShell) return 0.0;
    const cfgInner = Number(orreryConfig?.fade_inner_altitude);
    const cfgOuter = Number(orreryConfig?.fade_outer_altitude);
    const isRotunda = Boolean(orreryConfig?.use_cathedral_rotunda) ||
      (Number(orreryConfig?.outer_ring_radius ?? params.outer_ring_radius) >= radius * 2.2);
    const minInner = isRotunda ? radius * 2.25 : radius * 0.65;
    const minOuter = isRotunda ? radius * 2.95 : radius * 1.60;
    const fadeInnerAlt = Number.isFinite(cfgInner) ? Math.max(cfgInner, minInner) : minInner;
    const fadeOuterAlt = Number.isFinite(cfgOuter)
      ? Math.max(cfgOuter, minOuter, fadeInnerAlt + radius * 0.45)
      : Math.max(minOuter, fadeInnerAlt + radius * 0.45);
    const rawFade = smoothstep(fadeInnerAlt, fadeOuterAlt, altitude);
    return clamp(rawFade * (1.0 - currentStratumPeel * 0.45), 0.0, 1.0);
  }

  function applyOrreryVisuals() {
    const cathedralFade = computeCathedralFade(lastAltitude);
    lastOrreryFade = cathedralFade;
    if (cathedralShell && typeof cathedralShell.setDescentFade === "function") {
      cathedralShell.setDescentFade(cathedralFade);
    }
    lastSpaceOpacity = (orreryEnabled && cathedralShell) ? (1.0 - cathedralFade) : 1.0;
    if (spaceBackdrop) {
      if (typeof spaceBackdrop.userData?.setOpacity === "function") {
        spaceBackdrop.userData.setOpacity(lastSpaceOpacity);
      } else if (spaceBackdrop.material?.uniforms?.uOpacity) {
        spaceBackdrop.material.uniforms.uOpacity.value = lastSpaceOpacity;
      }
      spaceBackdrop.visible = lastSpaceOpacity > 0.005;
    }
  }

  applyOrreryVisuals();

  // ---------------------------------------------------------------------------
  // Surface Coordinate Queries & Curved-Surface GLB Landmark Placement
  // ---------------------------------------------------------------------------
  const _upAxis = new T.Vector3(0, 1, 0);

  function getSurfacePointAtLatLon(latDeg, lonDeg) {
    const dir = latLonToUnitDir(latDeg, lonDeg);
    const { normElev, radius: r } = sampleElevationAtDir(dir.x, dir.y, dir.z, Math.min(10, maxDepth + 1), 0.05);
    const surfR = oceanEnabled ? Math.max(radius, r) : r;
    const normal = new T.Vector3(dir.x, dir.y, dir.z);
    const position = normal.clone().multiplyScalar(surfR);
    return {
      position,
      normal,
      radius: surfR,
      elevation: surfR - radius,
      normElevation: normElev,
      lat: Number(latDeg) || 0,
      lon: Number(lonDeg) || 0,
    };
  }

  function getSurfaceHeightAt(x, z) {
    const nx = Number(x) || 0;
    const nz = Number(z) || 0;
    const r2 = nx * nx + nz * nz;
    const R2 = radius * radius;
    if (r2 <= R2) {
      const ny = Math.sqrt(Math.max(0.0, R2 - r2));
      const invR = 1.0 / radius;
      const { radius: surfR } = sampleElevationAtDir(nx * invR, ny * invR, nz * invR, maxDepth);
      const effectiveR = oceanEnabled ? Math.max(radius, surfR) : surfR;
      return effectiveR * (ny * invR);
    }
    const len = Math.sqrt(r2);
    const { radius: surfR } = sampleElevationAtDir(nx / len, 0.0, nz / len, maxDepth);
    const effectiveR = oceanEnabled ? Math.max(radius, surfR) : surfR;
    return effectiveR - radius;
  }

  function sampleSurfaceHeightAtXZ(x, z) {
    return getSurfaceHeightAt(x, z);
  }

  // Shared GLTF loader helper
  let _sharedGltfLoaderPromise = null;
  function getGltfLoader() {
    if (ctx?.gltfLoader) return Promise.resolve(ctx.gltfLoader);
    if (!_sharedGltfLoaderPromise) {
      _sharedGltfLoaderPromise = import("three/addons/GLTFLoader.js")
        .then((mod) => (mod && typeof mod.GLTFLoader === "function" ? new mod.GLTFLoader() : null))
        .catch(() => null);
    }
    return _sharedGltfLoaderPromise;
  }

  const _gltfTemplateCache = new Map();
  function collectModelResources(obj, geos, mats, texs) {
    obj.traverse((child) => {
      if (!child || !child.isMesh) return;
      child.castShadow = false;
      child.receiveShadow = false;
      if (child.geometry) geos.add(child.geometry);
      const mList = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mList) {
        if (!m) continue;
        mats.add(m);
        for (const key of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap"]) {
          if (m[key]) texs.add(m[key]);
        }
      }
    });
  }

  async function loadGltfTemplate(url) {
    const key = String(url || "").trim();
    if (!key) return null;
    if (!_gltfTemplateCache.has(key)) {
      const p = (async () => {
        const loader = await getGltfLoader();
        if (!loader || isDisposed) return null;
        const gltf = typeof loader.loadAsync === "function"
          ? await loader.loadAsync(key)
          : await new Promise((resolve, reject) => loader.load(key, resolve, undefined, reject));
        if (!gltf || !gltf.scene || isDisposed) return null;
        collectModelResources(gltf.scene, disposableGeos, disposableMats, disposableTexs);
        return gltf.scene;
      })().catch(() => null);
      _gltfTemplateCache.set(key, p);
    }
    return _gltfTemplateCache.get(key);
  }

  const rawSurfaceModels = [
    ...(Array.isArray(params.surface_models)
      ? params.surface_models
      : (Array.isArray(params.landmark_models) ? params.landmark_models : [])),
    ...(Array.isArray(params.hero_terrain_patches) ? params.hero_terrain_patches : []),
    ...(Array.isArray(params.bridge_models) ? params.bridge_models : []),
    ...(Array.isArray(params.bridges_passes) ? params.bridges_passes : []),
  ];

  const placedSurfaceModels = [];

  function orientModelOnSurface(entry) {
    const pt = getSurfacePointAtLatLon(entry.lat, entry.lon);
    let anchorR = pt.radius;
    if (entry.footprintDeg > 0.0) {
      const fd = entry.footprintDeg;
      const samples = [
        getSurfacePointAtLatLon(entry.lat + fd, entry.lon),
        getSurfacePointAtLatLon(entry.lat - fd, entry.lon),
        getSurfacePointAtLatLon(entry.lat, entry.lon + fd),
        getSurfacePointAtLatLon(entry.lat, entry.lon - fd),
      ];
      for (let s = 0; s < samples.length; s++) {
        if (samples[s].radius > anchorR) anchorR = samples[s].radius;
      }
    }
    const totalR = anchorR + entry.altitudeOffset;
    entry.mesh.position.copy(pt.normal).multiplyScalar(totalR);
    if (entry.alignNormal) {
      const qAlign = new T.Quaternion().setFromUnitVectors(_upAxis, pt.normal);
      if (entry.rotationY !== 0) {
        const qYaw = new T.Quaternion().setFromAxisAngle(_upAxis, entry.rotationY);
        qAlign.multiply(qYaw);
      }
      entry.mesh.quaternion.copy(qAlign);
    } else {
      entry.mesh.rotation.set(0, entry.rotationY, 0);
    }
    entry.localAnchor.copy(entry.mesh.position);
  }

  // ---------------------------------------------------------------------------
  // Generic Data-Driven Overlays: Spline Ribbons, Instanced Scatter & Dynamic Effects
  // ---------------------------------------------------------------------------
  const placedSplineMeshes = [];
  const placedInstancedGroups = [];
  const placedImpostorForests = [];
  const placedRadialMegacities = [];
  const placedDynamicEffects = [];

  function buildSplineOverlayMesh(item) {
    const pts = Array.isArray(item.points_latlon) ? item.points_latlon : [];
    if (pts.length < 2) return null;

    const width = Number.isFinite(Number(item.width)) && Number(item.width) > 0
      ? Number(item.width)
      : radius * 0.004;
    const kind = String(item.kind || "road").toLowerCase();
    const layerKey = String(item.layer_key || (kind === "river" ? "rivers" : "roads")).toLowerCase();
    const radialOffset = kind === "river" ? radius * 0.00032 : radius * 0.00050;
    const isRoad = kind === "road";
    const roadSeaCutoff = seaLevel + 0.002;

    // Dense subdivision for smooth terrain-conforming curvature over rolling hills
    const samples = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (!Array.isArray(a) || !Array.isArray(b)) continue;
      const latA = Number(a[0]) || 0;
      const lonA = Number(a[1]) || 0;
      const latB = Number(b[0]) || 0;
      const lonB = Number(b[1]) || 0;
      const segLen = Math.hypot(latB - latA, lonB - lonA);
      const subSteps = isRoad
        ? clamp(Math.ceil(segLen * 8.0), 2, 64)
        : clamp(Math.ceil(segLen * 3.5), 1, 32);
      for (let s = 0; s < subSteps; s++) {
        const t = s / subSteps;
        samples.push([latA + (latB - latA) * t, lonA + (lonB - lonA) * t]);
      }
    }
    const last = pts[pts.length - 1];
    if (Array.isArray(last)) samples.push([Number(last[0]) || 0, Number(last[1]) || 0]);
    if (samples.length < 2) return null;

    const pCurr = new T.Vector3();
    const pNext = new T.Vector3();
    const tangent = new T.Vector3();
    const normalVec = new T.Vector3();
    const sideVec = new T.Vector3();

    const samplePts = samples.map(([lat, lon]) => {
      const d = latLonToUnitDir(lat, lon);
      const { normElev, radius: surfR } = sampleElevationAtDir(d.x, d.y, d.z, Math.min(10, maxDepth + 1));
      const r = (oceanEnabled ? Math.max(radius, surfR) : surfR) + radialOffset;
      const valid = !isRoad || !oceanEnabled || normElev >= roadSeaCutoff;
      return {
        lat,
        lon,
        normElev,
        valid,
        nx: d.x,
        ny: d.y,
        nz: d.z,
        x: d.x * r,
        y: d.y * r,
        z: d.z * r,
      };
    });

    // Determine valid segments (split roads cleanly whenever crossing ocean water)
    const segValid = new Uint8Array(samplePts.length - 1);
    let validSegCount = 0;
    for (let i = 0; i < samplePts.length - 1; i++) {
      const a = samplePts[i];
      const b = samplePts[i + 1];
      let ok = a.valid && b.valid;
      if (ok && isRoad && oceanEnabled) {
        const midDir = latLonToUnitDir((a.lat + b.lat) * 0.5, (a.lon + b.lon) * 0.5);
        const { normElev: midElev } = sampleElevationAtDir(midDir.x, midDir.y, midDir.z, Math.min(10, maxDepth + 1));
        if (midElev < roadSeaCutoff) ok = false;
      }
      if (ok) {
        segValid[i] = 1;
        validSegCount++;
      }
    }
    if (validSegCount === 0) return null;

    const vertCount = samplePts.length * 2;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const sideOffsets = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = vertCount > 65000
      ? new Uint32Array(validSegCount * 6)
      : new Uint16Array(validSegCount * 6);

    for (let i = 0; i < samplePts.length; i++) {
      const sp = samplePts[i];
      pCurr.set(sp.x, sp.y, sp.z);
      const hasNext = i < samplePts.length - 1 && segValid[i] === 1;
      const hasPrev = i > 0 && segValid[i - 1] === 1;
      if (hasNext && hasPrev) {
        const np = samplePts[i + 1];
        const pp = samplePts[i - 1];
        tangent.set(np.x - pp.x, np.y - pp.y, np.z - pp.z);
      } else if (hasNext) {
        const np = samplePts[i + 1];
        pNext.set(np.x, np.y, np.z);
        tangent.subVectors(pNext, pCurr);
      } else if (hasPrev) {
        const pp = samplePts[i - 1];
        pNext.set(pp.x, pp.y, pp.z);
        tangent.subVectors(pCurr, pNext);
      } else if (i < samplePts.length - 1) {
        const np = samplePts[i + 1];
        pNext.set(np.x, np.y, np.z);
        tangent.subVectors(pNext, pCurr);
      } else {
        const pp = samplePts[i - 1];
        pNext.set(pp.x, pp.y, pp.z);
        tangent.subVectors(pCurr, pNext);
      }
      normalVec.set(sp.nx, sp.ny, sp.nz).normalize();
      sideVec.crossVectors(tangent, normalVec);
      if (sideVec.lengthSq() > 1e-10) sideVec.normalize();
      else sideVec.set(1, 0, 0);
      const halfW = width * 0.5;

      const vLeft = i * 2;
      const vRight = vLeft + 1;
      const offX = sideVec.x * halfW;
      const offY = sideVec.y * halfW;
      const offZ = sideVec.z * halfW;
      positions[vLeft * 3] = sp.x - offX;
      positions[vLeft * 3 + 1] = sp.y - offY;
      positions[vLeft * 3 + 2] = sp.z - offZ;

      positions[vRight * 3] = sp.x + offX;
      positions[vRight * 3 + 1] = sp.y + offY;
      positions[vRight * 3 + 2] = sp.z + offZ;

      sideOffsets[vLeft * 3] = -offX;
      sideOffsets[vLeft * 3 + 1] = -offY;
      sideOffsets[vLeft * 3 + 2] = -offZ;

      sideOffsets[vRight * 3] = offX;
      sideOffsets[vRight * 3 + 1] = offY;
      sideOffsets[vRight * 3 + 2] = offZ;

      normals[vLeft * 3] = normalVec.x;
      normals[vLeft * 3 + 1] = normalVec.y;
      normals[vLeft * 3 + 2] = normalVec.z;
      normals[vRight * 3] = normalVec.x;
      normals[vRight * 3 + 1] = normalVec.y;
      normals[vRight * 3 + 2] = normalVec.z;

      uvs[vLeft * 2] = 0.0;
      uvs[vRight * 2] = 1.0;
    }

    // Arc-length parameterized V coordinate so cobblestones & curbs tile at crisp physical scale
    let cumArcLen = 0.0;
    const tileLen = Math.max(width * 2.25, 0.008);
    for (let i = 0; i < samplePts.length; i++) {
      if (i > 0 && segValid[i - 1] === 1) {
        const prev = samplePts[i - 1];
        const curr = samplePts[i];
        cumArcLen += Math.hypot(curr.x - prev.x, curr.y - prev.y, curr.z - prev.z);
      }
      const vCoord = cumArcLen / tileLen;
      uvs[i * 2 * 2 + 1] = vCoord;
      uvs[(i * 2 + 1) * 2 + 1] = vCoord;
    }

    let ptr = 0;
    for (let i = 0; i < samplePts.length - 1; i++) {
      if (segValid[i] !== 1) continue;
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }

    const geo = trackGeo(new T.BufferGeometry());
    geo.setAttribute("position", new T.BufferAttribute(positions, 3));
    geo.setAttribute("normal", new T.BufferAttribute(normals, 3));
    geo.setAttribute("aRoadSide", new T.BufferAttribute(sideOffsets, 3));
    geo.setAttribute("uv", new T.BufferAttribute(uvs, 2));
    geo.setIndex(new T.BufferAttribute(indices, 1));
    geo.boundingSphere = new T.Sphere(new T.Vector3(0, 0, 0), radius + heightScale * 2.0);

    let roadTexSet = null;
    if (kind !== "river" && typeof document !== "undefined") {
      if (!buildSplineOverlayMesh._roadTexSet) {
        const W = 256;
        const H = 512;
        const albedoCanvas = document.createElement("canvas");
        albedoCanvas.width = W;
        albedoCanvas.height = H;
        const ag = albedoCanvas.getContext("2d");
        const albedoImg = ag.createImageData(W, H);
        const aData = albedoImg.data;

        const normalCanvas = document.createElement("canvas");
        normalCanvas.width = W;
        normalCanvas.height = H;
        const ng = normalCanvas.getContext("2d");
        const normalImg = ng.createImageData(W, H);
        const nData = normalImg.data;

        const roughCanvas = document.createElement("canvas");
        roughCanvas.width = W;
        roughCanvas.height = H;
        const rg = roughCanvas.getContext("2d");
        const roughImg = rg.createImageData(W, H);
        const rData = roughImg.data;

        const heightField = new Float32Array(W * H);

        const hash2 = (x, y) => {
          const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
          return n - Math.floor(n);
        };
        const valueNoise = (x, y, periodY) => {
          const xi = Math.floor(x);
          const yi = Math.floor(y);
          const xf = x - xi;
          const yf = y - yi;
          const u = xf * xf * (3.0 - 2.0 * xf);
          const v = yf * yf * (3.0 - 2.0 * yf);
          const y0 = ((yi % periodY) + periodY) % periodY;
          const y1 = ((yi + 1) % periodY + periodY) % periodY;
          const a = hash2(xi, y0);
          const b = hash2(xi + 1, y0);
          const c = hash2(xi, y1);
          const d = hash2(xi + 1, y1);
          return (a + (b - a) * u) + ((c + (d - a) * u) - (a + (b - a) * u)) * v;
        };
        const fbmTileY = (x, y, basePeriodY) => {
          let sum = 0.0;
          let amp = 0.5;
          let freq = 1.0;
          for (let oct = 0; oct < 4; oct++) {
            sum += amp * valueNoise(x * freq, y * freq, basePeriodY * freq);
            freq *= 2.0;
            amp *= 0.5;
          }
          return sum;
        };

        // Procedural weathered cobblestone / flagstone carriageway + gravel verge synthesis
        const rows = 24;
        const cols = 5;
        const curbRows = 16;
        const roadU0 = 0.23;
        const roadU1 = 0.77;
        const roadSpan = roadU1 - roadU0;

        for (let py = 0; py < H; py++) {
          const v = py / H;
          for (let px = 0; px < W; px++) {
            const u = px / W;
            const idx = py * W + px;
            const p4 = idx * 4;

            const distCenter = Math.abs(u - 0.5) * 2.0; // 0 at centerline, 1 at outer edge
            const macroNoise = fbmTileY(u * 10.0, v * 20.0, 20);
            const microNoise = fbmTileY(u * 38.0 + 7.3, v * 76.0 + 3.1, 76);
            const pebbleNoise = hash2(Math.floor(px * 0.5), Math.floor(py * 0.5));

            // Organic noisy verge boundary so edges never look like straight tape
            const edgeWarp = (macroNoise - 0.5) * 0.14 + (microNoise - 0.5) * 0.05;
            const dEff = distCenter + edgeWarp;

            // Verge alpha: 0 at outer border, feathered gravel/soil transition inward
            const vergeAlpha = 1.0 - smoothstep(0.58, 0.96, dEff);
            if (vergeAlpha <= 0.005) {
              heightField[idx] = 0.0;
              aData[p4] = 88;
              aData[p4 + 1] = 82;
              aData[p4 + 2] = 66;
              aData[p4 + 3] = 0;
              rData[p4] = 242;
              rData[p4 + 1] = 242;
              rData[p4 + 2] = 242;
              rData[p4 + 3] = 255;
              continue;
            }

            // Base packed-earth & gravel shoulder palette
            let rCol = 96 + macroNoise * 24 + (microNoise - 0.5) * 16;
            let gCol = 89 + macroNoise * 21 + (microNoise - 0.5) * 14;
            let bCol = 71 + macroNoise * 16 + (microNoise - 0.5) * 12;
            let hVal = 0.16 + macroNoise * 0.14 + microNoise * 0.09;
            let roughVal = 0.92 - microNoise * 0.06;

            // Scattered verge gravel & mossy soil patches
            const inShoulder = dEff > 0.48 && dEff < 0.94;
            if (inShoulder) {
              if (pebbleNoise > 0.78) {
                const pBoost = (pebbleNoise - 0.78) / 0.22;
                rCol += pBoost * 24;
                gCol += pBoost * 21;
                bCol += pBoost * 16;
                hVal += pBoost * 0.22;
                roughVal -= pBoost * 0.08;
              } else if (macroNoise < 0.42) {
                // Subtle earthy moss/grass tint at outer shoulder
                const mW = smoothstep(0.58, 0.88, dEff) * (0.42 - macroNoise) * 1.6;
                rCol = rCol * (1.0 - mW * 0.35) + 66 * (mW * 0.35);
                gCol = gCol * (1.0 - mW * 0.35) + 78 * (mW * 0.35);
                bCol = bCol * (1.0 - mW * 0.35) + 50 * (mW * 0.35);
              }
            }

            // Cut-stone kerbs flanking the carriageway (u in 0.18..0.245 and 0.755..0.82)
            const inLeftKerb = u >= 0.175 && u <= 0.242;
            const inRightKerb = u >= 0.758 && u <= 0.825;
            if (inLeftKerb || inRightKerb) {
              const ku = inLeftKerb ? (u - 0.175) / 0.067 : (u - 0.758) / 0.067;
              const kvScaled = v * curbRows;
              const kRow = Math.floor(kvScaled) % curbRows;
              const kFracY = kvScaled - Math.floor(kvScaled);
              const kSeed = hash2(kRow + (inLeftKerb ? 13 : 41), 7);
              const edgeChip = (microNoise - 0.5) * 0.14;
              const distEdgeU = Math.min(ku, 1.0 - ku) + edgeChip;
              const distEdgeV = Math.min(kFracY, 1.0 - kFracY) + edgeChip * 0.7;
              const kerbMask = smoothstep(0.06, 0.20, distEdgeU) * smoothstep(0.05, 0.16, distEdgeV);
              // Dirt encroachment on outer half of kerb
              const dirtCover = smoothstep(0.58, 0.92, dEff) * 0.45;
              const stoneWeight = clamp(kerbMask * (1.0 - dirtCover), 0.0, 1.0);
              if (stoneWeight > 0.01) {
                const bevel = clamp(Math.min(distEdgeU, distEdgeV) * 3.8, 0.0, 1.0);
                const dome = 0.55 + 0.40 * Math.sqrt(bevel) + (microNoise - 0.5) * 0.12;
                const kTone = 122 + (kSeed - 0.5) * 28 + (microNoise - 0.5) * 14;
                const kR = kTone + 6;
                const kG = kTone + 1;
                const kB = kTone - 9;
                rCol = rCol * (1.0 - stoneWeight) + kR * stoneWeight;
                gCol = gCol * (1.0 - stoneWeight) + kG * stoneWeight;
                bCol = bCol * (1.0 - stoneWeight) + kB * stoneWeight;
                hVal = hVal * (1.0 - stoneWeight) + dome * stoneWeight;
                roughVal = roughVal * (1.0 - stoneWeight) + (0.76 - bevel * 0.10 + (microNoise - 0.5) * 0.08) * stoneWeight;
              }
            }

            // Staggered weathered flagstone / cobblestone courses across carriageway
            if (u >= roadU0 && u <= roadU1) {
              const ru = (u - roadU0) / roadSpan;
              const rvScaled = v * rows;
              const rIdx = Math.floor(rvScaled) % rows;
              const rFracY = rvScaled - Math.floor(rvScaled);
              const rowStagger = (rIdx % 2) * 0.48 + (hash2(rIdx, 91) - 0.5) * 0.14;
              const colScaled = ru * cols + rowStagger;
              const cIdx = Math.floor(colScaled);
              const cFracX = colScaled - cIdx;

              const cellSeedA = hash2(cIdx * 17 + rIdx * 31, rIdx * 11 + 5);
              const cellSeedB = hash2(cIdx * 23 + 9, rIdx * 19 + 3);

              // Organic jittered mortar joints
              const jWarpX = (microNoise - 0.5) * 0.13;
              const jWarpY = (macroNoise - 0.5) * 0.11;
              const dxJoint = Math.min(cFracX, 1.0 - cFracX) + jWarpX;
              const dyJoint = Math.min(rFracY, 1.0 - rFracY) + jWarpY;
              const jointDist = Math.min(dxJoint, dyJoint);

              // Smooth stone dome vs sunken dark mortar crevice
              const stoneMask = smoothstep(0.055, 0.155, jointDist);
              const stoneBevel = smoothstep(0.07, 0.34, jointDist);

              // Subtle dual carriage wheel-rut tracks at ru ~ 0.28 and ru ~ 0.72
              const rutL = Math.exp(-Math.pow((ru - 0.28) / 0.11, 2.0));
              const rutR = Math.exp(-Math.pow((ru - 0.72) / 0.11, 2.0));
              const rutFactor = clamp(rutL + rutR, 0.0, 1.0);
              const crownFactor = 1.0 - Math.abs(ru - 0.5) * 1.4;

              // Mortar bed color (dark earthy soil + crevice AO)
              const mR = 54 + macroNoise * 16;
              const mG = 50 + macroNoise * 14;
              const mB = 42 + macroNoise * 11;

              // Individual weathered flagstone albedo (muted warm limestone/fieldstone, never white tape)
              const baseStone = 114 + (cellSeedA - 0.5) * 34 + crownFactor * 8 - rutFactor * 12;
              const warmShift = (cellSeedB - 0.5) * 14;
              const grain = (microNoise - 0.5) * 18;
              const seamAO = 0.76 + 0.24 * stoneBevel;
              const sR = clamp((baseStone + 7 + warmShift + grain) * seamAO, 48, 178);
              const sG = clamp((baseStone + 2 + warmShift * 0.6 + grain * 0.9) * seamAO, 45, 168);
              const sB = clamp((baseStone - 10 - warmShift * 0.4 + grain * 0.8) * seamAO, 38, 152);

              rCol = mR + (sR - mR) * stoneMask;
              gCol = mG + (sG - mG) * stoneMask;
              bCol = mB + (sB - mB) * stoneMask;

              // Heightfield: mortar crevice ~0.12, domed stone ~0.62..0.95, wheel ruts slightly depressed
              const stoneH = 0.56 + 0.32 * stoneBevel + (cellSeedA - 0.5) * 0.10 + (microNoise - 0.5) * 0.08 - rutFactor * 0.08;
              hVal = 0.12 + (stoneH - 0.12) * stoneMask;

              // Roughness: worn stone tops smoother (0.58-0.74), wheel ruts polished slightly, mortar matte (0.95)
              const stoneRough = clamp(0.76 - stoneBevel * 0.12 - rutFactor * 0.08 + (microNoise - 0.5) * 0.09, 0.54, 0.88);
              roughVal = 0.95 + (stoneRough - 0.95) * stoneMask;
            }

            heightField[idx] = clamp(hVal, 0.0, 1.0);
            aData[p4] = clamp(Math.round(rCol), 0, 255);
            aData[p4 + 1] = clamp(Math.round(gCol), 0, 255);
            aData[p4 + 2] = clamp(Math.round(bCol), 0, 255);
            aData[p4 + 3] = clamp(Math.round(vergeAlpha * 255), 0, 255);

            const rByte = clamp(Math.round(roughVal * 255), 0, 255);
            rData[p4] = rByte;
            rData[p4 + 1] = rByte;
            rData[p4 + 2] = rByte;
            rData[p4 + 3] = 255;
          }
        }

        // Compute tangent-space normal map via 3x3 Sobel filter over heightField (wrapping Y seamlessly)
        const normalStrength = 4.2;
        const sampleH = (x, y) => {
          const cx = clamp(x, 0, W - 1);
          const cy = ((y % H) + H) % H;
          return heightField[cy * W + cx];
        };
        for (let py = 0; py < H; py++) {
          for (let px = 0; px < W; px++) {
            const tl = sampleH(px - 1, py - 1);
            const t  = sampleH(px,     py - 1);
            const tr = sampleH(px + 1, py - 1);
            const l  = sampleH(px - 1, py);
            const r  = sampleH(px + 1, py);
            const bl = sampleH(px - 1, py + 1);
            const b  = sampleH(px,     py + 1);
            const br = sampleH(px + 1, py + 1);

            const dX = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
            const dY = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);
            let nx = -dX * normalStrength;
            let ny = -dY * normalStrength;
            let nz = 1.0;
            const invLen = 1.0 / Math.hypot(nx, ny, nz);
            nx *= invLen;
            ny *= invLen;
            nz *= invLen;

            const p4 = (py * W + px) * 4;
            nData[p4] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
            nData[p4 + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
            nData[p4 + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
            nData[p4 + 3] = 255;
          }
        }

        ag.putImageData(albedoImg, 0, 0);
        ng.putImageData(normalImg, 0, 0);
        rg.putImageData(roughImg, 0, 0);

        const mkTex = (canvas, isSRGB) => {
          const tex = new T.CanvasTexture(canvas);
          tex.wrapS = T.ClampToEdgeWrapping;
          tex.wrapT = T.RepeatWrapping;
          tex.anisotropy = maxAnisotropy;
          tex.colorSpace = isSRGB ? T.SRGBColorSpace : T.NoColorSpace;
          tex.needsUpdate = true;
          return trackTex(tex);
        };

        buildSplineOverlayMesh._roadTexSet = {
          albedoMap: mkTex(albedoCanvas, true),
          normalMap: mkTex(normalCanvas, false),
          roughnessMap: mkTex(roughCanvas, false),
        };
      }
      roadTexSet = buildSplineOverlayMesh._roadTexSet;
    }

    const baseRoadTint = new T.Color(item.color || (kind === "river" ? "#2e6f95" : "#c7baa3"));
    if (kind !== "river" && item.color) {
      // Warm weathered stone alignment without washing out cobblestone relief to off-white
      baseRoadTint.lerp(new T.Color("#d2c6b0"), 0.32);
    }
    const mat = trackMat(new T.MeshStandardMaterial({
      color: baseRoadTint,
      map: roadTexSet ? roadTexSet.albedoMap : null,
      normalMap: roadTexSet ? roadTexSet.normalMap : null,
      normalScale: roadTexSet ? new T.Vector2(1.35, 1.35) : new T.Vector2(1, 1),
      roughnessMap: roadTexSet ? roadTexSet.roughnessMap : null,
      roughness: kind === "river" ? 0.18 : 1.0,
      metalness: kind === "river" ? 0.15 : 0.03,
      transparent: kind !== "river",
      depthWrite: kind === "river",
      alphaTest: kind !== "river" ? 0.02 : 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: T.DoubleSide,
    }));

    if (kind !== "river") {
      mat.customProgramCacheKey = () => "planetary_cdlod_road_pbr_v2";
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uRoadWidthScale = roadOverlayUniforms.uRoadWidthScale;
        shader.uniforms.uRoadContrast = roadOverlayUniforms.uRoadContrast;
        shader.uniforms.uRoadAltAlpha = roadOverlayUniforms.uRoadAltAlpha;

        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            `#include <common>
attribute vec3 aRoadSide;
uniform float uRoadWidthScale;`
          )
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
transformed += aRoadSide * (uRoadWidthScale - 1.0);`
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
uniform float uRoadContrast;
uniform float uRoadAltAlpha;`
          )
          .replace(
            "#include <map_fragment>",
            `#include <map_fragment>
{
  float luma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  diffuseColor.rgb = mix(vec3(luma), diffuseColor.rgb, uRoadContrast);
  diffuseColor.a *= uRoadAltAlpha;
}`
          );
      };
    }

    const mesh = new T.Mesh(geo, mat);
    mesh.name = `spline_${item.id || layerKey}`;
    mesh.receiveShadow = true;
    const grp = getOrCreateOverlayGroup(layerKey);
    grp.add(mesh);

    const entry = {
      item,
      mesh,
      layerKey,
      minAlt: Number.isFinite(Number(item.min_alt)) ? Number(item.min_alt) : 0.0,
      maxAlt: Number.isFinite(Number(item.max_alt)) ? Number(item.max_alt) : Infinity,
    };
    placedSplineMeshes.push(entry);
    return entry;
  }

  function rebuildSplineOverlays() {
    if (!Array.isArray(params.spline_overlays) || params.spline_overlays.length === 0) return;
    for (let i = 0; i < placedSplineMeshes.length; i++) {
      const m = placedSplineMeshes[i].mesh;
      if (m.parent) m.parent.remove(m);
      if (m.geometry) m.geometry.dispose();
      if (m.material) m.material.dispose();
    }
    placedSplineMeshes.length = 0;
    for (let i = 0; i < params.spline_overlays.length; i++) {
      buildSplineOverlayMesh(params.spline_overlays[i]);
    }
  }

  async function mountInstancedScatterAsync() {
    const items = Array.isArray(params.instanced_scatter) ? params.instanced_scatter : [];
    if (items.length === 0 || isDisposed) return;

    await Promise.allSettled(
      items.map(async (item) => {
        if (!item || !Array.isArray(item.instances) || item.instances.length === 0) return;
        const layerKey = String(item.layer_key || "vegetation").toLowerCase();
        let tmpl = item.model_url ? await loadGltfTemplate(item.model_url) : null;
        if (isDisposed) return;

        const meshesToInstance = [];
        if (tmpl) {
          tmpl.updateMatrixWorld(true);
          meshesToInstance.push(...mergeTemplatePartsByMaterial(tmpl));
        }
        if (meshesToInstance.length === 0) {
          // Graceful fallback geometry if no model_url or load failed
          if (item.model_url) return;
          const fallbackGeo = trackGeo(new T.ConeGeometry(radius * 0.0018, radius * 0.0055, 6));
          fallbackGeo.translate(0, radius * 0.00275, 0);
          const fallbackMat = trackMat(new T.MeshStandardMaterial({
            color: new T.Color(item.color || "#3a6b35"),
            roughness: 0.88,
          }));
          meshesToInstance.push({ geo: fallbackGeo, mat: fallbackMat });
        }

        const count = item.instances.length;
        const grp = getOrCreateOverlayGroup(layerKey);
        const minAlt = Number.isFinite(Number(item.min_alt)) ? Number(item.min_alt) : 0.0;
        const rawMaxAlt = Number.isFinite(Number(item.max_alt)) ? Number(item.max_alt) : radius * 0.75;
        const maxAlt = Math.min(rawMaxAlt, 2.1);

        const dummyMat = new T.Matrix4();
        const pos = new T.Vector3();
        const quat = new T.Quaternion();
        const qYaw = new T.Quaternion();
        const scl = new T.Vector3();
        const normal = new T.Vector3();

        for (let mIdx = 0; mIdx < meshesToInstance.length; mIdx++) {
          const part = meshesToInstance[mIdx];
          const geo = part.merged ? trackGeo(part.geo) : part.geo;
          const mat = part.mat;
          const instMat = trackMat(Array.isArray(mat) ? mat[0].clone() : mat.clone());
          const instMesh = new T.InstancedMesh(geo, instMat, count);
          instMesh.name = `instanced_${item.id || layerKey}_${mIdx}`;
          instMesh.castShadow = false;
          instMesh.receiveShadow = false;
          // Planet-wide bounding sphere prevents frustum culling from dropping instances prematurely
          instMesh.boundingSphere = new T.Sphere(new T.Vector3(0, 0, 0), radius + heightScale * 2.0);
          instMesh.frustumCulled = true;

          for (let i = 0; i < count; i++) {
            const inst = item.instances[i];
            const lat = Number(inst.lat) || 0;
            const lon = Number(inst.lon) || 0;
            const s = Number.isFinite(Number(inst.scale)) && Number(inst.scale) > 0 ? Number(inst.scale) : 1.0;
            const yaw = Number(inst.yaw) || 0.0;
            const dir = latLonToUnitDir(lat, lon);
            const { radius: surfR } = sampleElevationAtDir(dir.x, dir.y, dir.z, maxDepth);
            const r = oceanEnabled ? Math.max(radius, surfR) : surfR;

            normal.set(dir.x, dir.y, dir.z);
            pos.copy(normal).multiplyScalar(r);
            quat.setFromUnitVectors(_upAxis, normal);
            if (yaw !== 0.0) {
              qYaw.setFromAxisAngle(_upAxis, yaw);
              quat.multiply(qYaw);
            }
            if (layerKey === "vegetation") {
              const vegBoost = Number.isFinite(Number(params.vegetation_scale_boost)) && Number(params.vegetation_scale_boost) > 0
                ? Number(params.vegetation_scale_boost)
                : 1.45;
              scl.set(s * vegBoost, s * (vegBoost * 0.92), s * vegBoost);
            } else {
              scl.set(s, s, s);
            }
            dummyMat.compose(pos, quat, scl);
            instMesh.setMatrixAt(i, dummyMat);
          }
          instMesh.instanceMatrix.needsUpdate = true;
          grp.add(instMesh);
          placedInstancedGroups.push({
            instMesh,
            mat: instMat,
            origOpacity: Number.isFinite(instMat.opacity) ? instMat.opacity : 1.0,
            origTransparent: Boolean(instMat.transparent),
            origDepthWrite: instMat.depthWrite !== false,
            layerKey,
            minAlt,
            maxAlt,
            instances: item.instances,
          });
        }
      })
    );
  }

  function mountImpostorForests() {
    const layers = Array.isArray(params.impostor_forests) ? params.impostor_forests : [];
    if (layers.length === 0 || isDisposed) return;

    for (let li = 0; li < layers.length; li++) {
      const cfg = layers[li];
      if (!cfg || !Array.isArray(cfg.instances) || cfg.instances.length === 0) continue;
      if (!cfg.albedo_url || !cfg.normal_url) continue;

      const count = cfg.instances.length;
      const positions = new Float32Array(count * 3);
      const normals = new Float32Array(count * 3);
      const scales = new Float32Array(count);
      const coords = new Float32Array(count * 2);
      const elevOffset = Number.isFinite(Number(cfg.elevation_offset)) ? Number(cfg.elevation_offset) : -0.0005;
      const defaultScale = Number.isFinite(Number(cfg.default_scale)) ? Number(cfg.default_scale) : 0.012;

      for (let i = 0; i < count; i++) {
        const it = cfg.instances[i];
        const lat = Array.isArray(it) ? Number(it[0]) : Number(it.lat);
        const lon = Array.isArray(it) ? Number(it[1]) : Number(it.lon);
        const sc = Array.isArray(it)
          ? (it.length >= 3 && Number.isFinite(Number(it[2])) ? Number(it[2]) : defaultScale)
          : (Number.isFinite(Number(it.scale)) ? Number(it.scale) : defaultScale);

        coords[i * 2] = lat;
        coords[i * 2 + 1] = lon;
        scales[i] = sc;

        const dir = latLonToUnitDir(lat, lon);
        const { radius: surfR } = sampleElevationAtDir(dir.x, dir.y, dir.z, maxDepth);
        const r = (oceanEnabled ? Math.max(radius, surfR) : surfR) + elevOffset;
        positions[i * 3] = dir.x * r;
        positions[i * 3 + 1] = dir.y * r;
        positions[i * 3 + 2] = dir.z * r;
        normals[i * 3] = dir.x;
        normals[i * 3 + 1] = dir.y;
        normals[i * 3 + 2] = dir.z;
      }

      const layerKey = String(cfg.layer_key || "vegetation").toLowerCase();
      const layer = createImpostorForestLayer({
        archetype: String(cfg.archetype || `forest_${li}`),
        albedoUrl: cfg.albedo_url,
        normalUrl: cfg.normal_url,
        positions,
        normals,
        scales,
        gridSize: cfg.grid_size || 8,
        cellSize: cfg.cell_size || 128,
        pivotYRatio: Number.isFinite(Number(cfg.pivot_y_ratio)) ? Number(cfg.pivot_y_ratio) : 0.5,
        orthoExtent: Number.isFinite(Number(cfg.ortho_extent)) ? Number(cfg.ortho_extent) : 1.28,
        defaultScale,
        fadeStartAlt: Number.isFinite(Number(cfg.fade_start_alt)) ? Number(cfg.fade_start_alt) : 3.2,
        maxAlt: Number.isFinite(Number(cfg.max_alt)) ? Number(cfg.max_alt) : 6.2,
        distanceFadeStart: Number.isFinite(Number(cfg.distance_fade_start)) ? Number(cfg.distance_fade_start) : 0.0,
        distanceFadeEnd: Number.isFinite(Number(cfg.distance_fade_end)) ? Number(cfg.distance_fade_end) : 0.0,
        alphaTest: Number.isFinite(Number(cfg.alpha_test)) ? Number(cfg.alpha_test) : 0.34,
        sunDir,
        sunIntensity: Number.isFinite(Number(cfg.sun_intensity)) ? Number(cfg.sun_intensity) : 1.32,
        ambientIntensity: Number.isFinite(Number(cfg.ambient_intensity)) ? Number(cfg.ambient_intensity) : 0.56,
        windStrength: Number.isFinite(Number(cfg.wind_strength)) ? Number(cfg.wind_strength) : 0.008,
        name: cfg.id || `impostor_forest_${cfg.archetype || li}`,
      });

      const grp = getOrCreateOverlayGroup(layerKey);
      grp.add(layer.mesh);
      placedImpostorForests.push({
        layer,
        layerKey,
        coords,
        count,
        elevationOffset: elevOffset,
        fadeStartAlt: Number.isFinite(Number(cfg.fade_start_alt)) ? Number(cfg.fade_start_alt) : 3.2,
        maxAlt: Number.isFinite(Number(cfg.max_alt)) ? Number(cfg.max_alt) : 6.2,
      });
    }
  }

  let _impostorRefreshTimer = null;
  let _impostorRefreshCursor = null;

  // Re-seating the forest impostors after a regional heightmap lands means one full terrain
  // sample per tree - tens of thousands of multi-octave relief evaluations. Done in one go it
  // blocked the main thread for well over a second, so the work is now sliced across ticks with
  // a hard per-slice budget and each instanced layer only uploads once it has been fully seated.
  const IMPOSTOR_REFRESH_SLICE_MS = 5.0;
  const IMPOSTOR_REFRESH_CHUNK = 96;

  function _runImpostorForestElevationRefresh() {
    _impostorRefreshTimer = null;
    if (isDisposed || placedImpostorForests.length === 0) {
      _impostorRefreshCursor = null;
      return;
    }
    const hasClock = typeof performance !== "undefined" && typeof performance.now === "function";
    const sliceStart = hasClock ? performance.now() : Date.now();
    const nowMs = () => (hasClock ? performance.now() : Date.now());
    if (!_impostorRefreshCursor || _impostorRefreshCursor.layerTotal !== placedImpostorForests.length) {
      _impostorRefreshCursor = { li: 0, i: 0, layerTotal: placedImpostorForests.length, dirtyLayer: null };
    }
    const cursor = _impostorRefreshCursor;

    while (cursor.li < placedImpostorForests.length) {
      const entry = placedImpostorForests[cursor.li];
      const posAttr = entry.layer?.mesh?.geometry?.attributes?.aInstancePos;
      if (!posAttr) {
        cursor.li += 1;
        cursor.i = 0;
        continue;
      }
      const arr = posAttr.array;
      const coords = entry.coords;
      const elevOffset = entry.elevationOffset;
      let i = cursor.i;
      for (; i < entry.count; i += 1) {
        const dir = latLonToUnitDir(coords[i * 2], coords[i * 2 + 1]);
        const { radius: surfR } = sampleElevationAtDir(dir.x, dir.y, dir.z, 4);
        const r = (oceanEnabled ? Math.max(radius, surfR) : surfR) + elevOffset;
        arr[i * 3] = dir.x * r;
        arr[i * 3 + 1] = dir.y * r;
        arr[i * 3 + 2] = dir.z * r;
        if (i % IMPOSTOR_REFRESH_CHUNK === IMPOSTOR_REFRESH_CHUNK - 1 && nowMs() - sliceStart > IMPOSTOR_REFRESH_SLICE_MS) {
          i += 1;
          break;
        }
      }
      if (i < entry.count) {
        cursor.i = i;
        // Deliberately no needsUpdate here: the layer uploads once, when fully seated, so a
        // sliced refresh never re-uploads a half-updated instance buffer every few milliseconds.
        _impostorRefreshTimer = setTimeout(_runImpostorForestElevationRefresh, 0);
        return;
      }
      posAttr.needsUpdate = true;
      cursor.li += 1;
      cursor.i = 0;
      if (nowMs() - sliceStart > IMPOSTOR_REFRESH_SLICE_MS) {
        _impostorRefreshTimer = setTimeout(_runImpostorForestElevationRefresh, 0);
        return;
      }
    }
    _impostorRefreshCursor = null;
  }

  function refreshImpostorForestElevations() {
    if (isDisposed || placedImpostorForests.length === 0) return;
    if (_impostorRefreshTimer !== null) clearTimeout(_impostorRefreshTimer);
    _impostorRefreshTimer = setTimeout(_runImpostorForestElevationRefresh, 350);
  }

  function orientRadialMegacity(entry) {
    const dir = latLonToUnitDir(entry.lat, entry.lon);
    const { radius: surfR } = sampleElevationAtDir(dir.x, dir.y, dir.z, maxDepth);
    const baseR = entry.seatOnOcean
      ? (oceanEnabled ? radius : surfR)
      : (oceanEnabled ? Math.max(radius, surfR) : surfR);
    const r = baseR + entry.elevationOffset;
    const normal = new T.Vector3(dir.x, dir.y, dir.z);
    entry.anchor.position.copy(normal).multiplyScalar(r);
    entry.anchor.quaternion.setFromUnitVectors(_upAxis, normal);
    if (entry.yawRad !== 0) {
      const qYaw = new T.Quaternion().setFromAxisAngle(_upAxis, entry.yawRad);
      entry.anchor.quaternion.multiply(qYaw);
    }
    entry.anchor.scale.setScalar(entry.scale);
  }

  function refreshRadialMegacityElevations() {
    for (let i = 0; i < placedRadialMegacities.length; i++) {
      orientRadialMegacity(placedRadialMegacities[i]);
    }
  }

  async function mountRadialMegacitiesAsync() {
    const items = Array.isArray(params.radial_megacities) ? params.radial_megacities : [];
    if (items.length === 0 || isDisposed) return;
    await cartridgeAssetGate;

    await Promise.allSettled(
      items.map(async (item, idx) => {
        if (!item || !Number.isFinite(Number(item.lat)) || !Number.isFinite(Number(item.lon))) return;
        const layerKey = String(item.layer_key || "architecture").toLowerCase();
        const mcConfig = { ...(item.config || {}) };
        if (!mcConfig.trimTextureUrls && typeof item.hero_tower_url === "string") {
          const m = item.hero_tower_url.match(/^(\/assets\/[^/]+)\//);
          if (m && m[1]) {
            const texBase = `${m[1]}/megacity_textures`;
            // Only wire the PBR upgrade when the cartridge actually ships the plates;
            // otherwise the procedural stone material (with bump map) is the real look.
            if (hasCartridgeAsset(`${texBase}/trim_albedo.webp`)) {
              mcConfig.trimTextureUrls = {
                map: `${texBase}/trim_albedo.webp`,
                normalMap: `${texBase}/trim_normal.webp`,
                roughnessMap: `${texBase}/trim_roughness.webp`,
              };
            }
            if (!mcConfig.heroTowerTextureUrls && hasCartridgeAsset(`${texBase}/hero_tower_albedo.webp`)) {
              mcConfig.heroTowerTextureUrls = {
                map: `${texBase}/hero_tower_albedo.webp`,
                normalMap: `${texBase}/hero_tower_normal.webp`,
                roughnessMap: `${texBase}/hero_tower_roughness.webp`,
              };
            }
          }
        }
        const city = createRadialMegacity(mcConfig);
        if (!city || !city.group || isDisposed) return;

        const anchor = new T.Group();
        anchor.name = String(item.id || `radial_megacity_${idx}`);
        anchor.add(city.group);

        const entry = {
          id: anchor.name,
          city,
          anchor,
          layerKey,
          lat: Number(item.lat),
          lon: Number(item.lon),
          scale: Number.isFinite(Number(item.scale)) && Number(item.scale) > 0 ? Number(item.scale) : 0.00024,
          elevationOffset: Number.isFinite(Number(item.elevation_offset)) ? Number(item.elevation_offset) : 0.002,
          seatOnOcean: item.seat_on_ocean === true,
          yawRad: Number.isFinite(Number(item.yaw_deg)) ? (Number(item.yaw_deg) * Math.PI) / 180 : 0.0,
          minDist: Number.isFinite(Number(item.min_dist)) ? Number(item.min_dist) : 0.0,
          maxDist: Number.isFinite(Number(item.max_dist)) ? Number(item.max_dist) : 14.0,
          // Local-space footprint radius, used to derive on-screen angular size for LOD.
          radiusLocal: Number.isFinite(Number(mcConfig.outerRadius)) && Number(mcConfig.outerRadius) > 0
            ? Number(mcConfig.outerRadius)
            : 640,
          realityBranch: String(item.reality_branch || item.branch || "mortal_prime").toLowerCase(),
        };
        orientRadialMegacity(entry);

        const grp = getOrCreateOverlayGroup(layerKey);
        grp.add(anchor);
        placedRadialMegacities.push(entry);

        if (item.hero_tower_url) {
          try {
            const tmpl = await loadGltfTemplate(item.hero_tower_url);
            if (tmpl && !isDisposed && typeof city.mountHeroTower === "function") {
              const towerClone = tmpl.clone(true);
              city.mountHeroTower(towerClone, Number(item.hero_tower_height) || 248);
            }
          } catch {
            /* non-fatal hero tower mount guard */
          }
        }
      })
    );
  }

  const dynamicEffectRig = {
    ships: [],
    shipHullMesh: null,
    shipSailMesh: null,
    lighthouses: [],
    lhTowerMesh: null,
    lhBeamMesh: null,
    ashPlumes: [],
    snowSwirls: [],
    auroras: [],
    fallbacks: [],
  };

  function buildShipHullGeometry() {
    const geo = new T.BoxGeometry(0.76, 0.34, 2.5, 4, 2, 8);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      const z = pos.getZ(i);
      const t = Math.min(1.0, Math.abs(z) / 1.25);
      const beamScale = z >= 0.0
        ? Math.max(0.06, 1.0 - 0.94 * Math.pow(t, 1.55))
        : Math.max(0.28, 1.0 - 0.62 * Math.pow(t, 1.85));
      x *= beamScale;
      if (y < 0.0) {
        x *= 0.52;
      }
      y += 0.16 * Math.pow(t, 2.0);
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return trackGeo(geo);
  }

  function buildShipSailGeometry() {
    const segU = 4;
    const segV = 4;
    const positions = [];
    const normals = [];
    const indices = [];
    // Triangular billowing lateen/sloop sail: tack (bow), peak (mast top), clew (aft)
    const pTack = [0.0, 0.22, 0.72];
    const pPeak = [0.0, 1.92, -0.04];
    const pClew = [0.0, 0.28, -0.78];
    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV;
      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const w = 1.0 - v;
        const a = w * (1.0 - u);
        const b = v;
        const c = w * u;
        const belly = 0.18 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        const x = pTack[0] * a + pPeak[0] * b + pClew[0] * c + belly;
        const y = pTack[1] * a + pPeak[1] * b + pClew[1] * c;
        const z = pTack[2] * a + pPeak[2] * b + pClew[2] * c;
        positions.push(x, y, z);
        normals.push(1, 0, 0);
      }
    }
    const row = segU + 1;
    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const i0 = iv * row + iu;
        const i1 = i0 + 1;
        const i2 = i0 + row;
        const i3 = i2 + 1;
        indices.push(i0, i1, i2, i1, i3, i2);
      }
    }
    // Thin mast + pennant quad integrated into same geometry (1 draw call total)
    const baseIdx = positions.length / 3;
    positions.push(
      -0.025, 0.1, -0.05,
       0.025, 0.1, -0.05,
      -0.02,  2.05, -0.05,
       0.02,  2.05, -0.05,
       0.0,   2.04, -0.05,
       0.0,   1.88, -0.05,
       0.0,   1.96, -0.46
    );
    for (let k = 0; k < 7; k++) normals.push(1, 0, 0);
    indices.push(
      baseIdx, baseIdx + 1, baseIdx + 2,
      baseIdx + 1, baseIdx + 3, baseIdx + 2,
      baseIdx + 4, baseIdx + 5, baseIdx + 6
    );
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return trackGeo(geo);
  }

  function buildLighthouseTowerGeometry() {
    const geo = new T.CylinderGeometry(0.26, 0.48, 2.3, 8, 3);
    geo.translate(0, 1.15, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y > 2.2) {
        pos.setX(i, pos.getX(i) * 0.55);
        pos.setZ(i, pos.getZ(i) * 0.55);
      } else if (y > 1.75) {
        pos.setX(i, pos.getX(i) * 1.18);
        pos.setZ(i, pos.getZ(i) * 1.18);
      }
    }
    geo.computeVertexNormals();
    return trackGeo(geo);
  }

  function buildLighthouseBeamGeometry() {
    const len = 7.6;
    const geo = new T.ConeGeometry(1.45, len, 16, 1, true);
    geo.rotateX(-Math.PI * 0.5);
    geo.translate(0, 0, len * 0.5);
    return trackGeo(geo);
  }

  function makeTangentBasis(normal, forwardHint, outQuat) {
    const fwd = _dynTmpVecA.copy(forwardHint);
    fwd.addScaledVector(normal, -fwd.dot(normal));
    if (fwd.lengthSq() < 1e-8) {
      const ref = Math.abs(normal.y) < 0.9 ? _upAxis : _dynTmpVecB.set(1, 0, 0);
      fwd.crossVectors(ref, normal);
    }
    fwd.normalize();
    const right = _dynTmpVecC.crossVectors(normal, fwd).normalize();
    _dynTmpMat4.makeBasis(right, normal, fwd);
    outQuat.setFromRotationMatrix(_dynTmpMat4);
    return outQuat;
  }

  const _dynTmpVecA = new T.Vector3();
  const _dynTmpVecB = new T.Vector3();
  const _dynTmpVecC = new T.Vector3();
  const _dynTmpVecD = new T.Vector3();
  const _dynTmpQuatA = new T.Quaternion();
  const _dynTmpQuatB = new T.Quaternion();
  const _dynTmpScl = new T.Vector3();
  const _dynTmpMat4 = new T.Matrix4();

  function refreshDynamicEffects() {
    for (let i = 0; i < dynamicEffectRig.lighthouses.length; i++) {
      const lh = dynamicEffectRig.lighthouses[i];
      const pt = getSurfacePointAtLatLon(lh.lat, lh.lon);
      lh.normal.copy(pt.normal);
      lh.basePos.copy(pt.normal).multiplyScalar(pt.radius);
      lh.beamPos.copy(pt.normal).multiplyScalar(pt.radius + lh.size * 1.95);
    }
    for (let i = 0; i < dynamicEffectRig.ashPlumes.length; i++) {
      const ap = dynamicEffectRig.ashPlumes[i];
      const pt = getSurfacePointAtLatLon(ap.lat, ap.lon);
      ap.normal.copy(pt.normal);
      ap.basePos.copy(pt.normal).multiplyScalar(pt.radius + ap.size * 0.04);
      makeTangentBasis(ap.normal, _upAxis, ap.basisQuat);
      ap.east.set(1, 0, 0).applyQuaternion(ap.basisQuat);
      ap.north.set(0, 0, 1).applyQuaternion(ap.basisQuat);
      ap.emberMesh.position.copy(ap.basePos);
      ap.emberMesh.quaternion.copy(ap.basisQuat);
    }
    for (let i = 0; i < dynamicEffectRig.snowSwirls.length; i++) {
      const sw = dynamicEffectRig.snowSwirls[i];
      const pt = getSurfacePointAtLatLon(sw.lat, sw.lon);
      sw.normal.copy(pt.normal);
      sw.basePos.copy(pt.normal).multiplyScalar(pt.radius + sw.size * 0.45);
      makeTangentBasis(sw.normal, _upAxis, sw.basisQuat);
    }
    for (let i = 0; i < dynamicEffectRig.auroras.length; i++) {
      const au = dynamicEffectRig.auroras[i];
      const pt = getSurfacePointAtLatLon(au.lat, au.lon);
      au.normal.copy(pt.normal);
      au.basePos.copy(pt.normal).multiplyScalar(pt.radius + au.size * 2.35);
      makeTangentBasis(au.normal, _upAxis, au.basisQuat);
      au.mesh.position.copy(au.basePos);
      au.mesh.quaternion.copy(au.basisQuat);
    }
    for (let i = 0; i < dynamicEffectRig.fallbacks.length; i++) {
      const fb = dynamicEffectRig.fallbacks[i];
      const pt = getSurfacePointAtLatLon(fb.lat, fb.lon);
      fb.normal.copy(pt.normal);
      fb.basePos.copy(pt.normal).multiplyScalar(pt.radius + fb.size * 1.4);
      fb.mesh.position.copy(fb.basePos);
    }
  }

  function mountDynamicEffects() {
    const items = Array.isArray(params.dynamic_effects) ? params.dynamic_effects : [];
    if (items.length === 0) return;
    const grp = getOrCreateOverlayGroup("dynamics");

    const shipItems = [];
    const lhItems = [];
    const ashItems = [];
    const snowItems = [];
    const auroraItems = [];
    const fallbackItems = [];

    for (let i = 0; i < items.length; i++) {
      const eff = items[i];
      if (!eff || !Number.isFinite(Number(eff.lat)) || !Number.isFinite(Number(eff.lon))) continue;
      const kind = String(eff.kind || "").toLowerCase();
      if (kind === "ship") shipItems.push({ eff, idx: i });
      else if (kind === "lighthouse_beacon") lhItems.push({ eff, idx: i });
      else if (kind === "ash_plume") ashItems.push({ eff, idx: i });
      else if (kind === "snow_swirl") snowItems.push({ eff, idx: i });
      else if (kind === "aurora") auroraItems.push({ eff, idx: i });
      else fallbackItems.push({ eff, idx: i });
    }

    // 1. Ships: 2 InstancedMeshes total (hull + triangular sail)
    if (shipItems.length > 0) {
      const hullGeo = buildShipHullGeometry();
      const sailGeo = buildShipSailGeometry();
      const hullMat = trackMat(new T.MeshStandardMaterial({
        color: new T.Color("#7b5233"),
        roughness: 0.82,
        metalness: 0.06,
      }));
      const sailMat = trackMat(new T.MeshStandardMaterial({
        color: new T.Color("#f0e4cc"),
        roughness: 0.78,
        metalness: 0.02,
        side: T.DoubleSide,
      }));
      const hullMesh = new T.InstancedMesh(hullGeo, hullMat, shipItems.length);
      const sailMesh = new T.InstancedMesh(sailGeo, sailMat, shipItems.length);
      hullMesh.name = "dynamic_ships_hull";
      sailMesh.name = "dynamic_ships_sail";
      hullMesh.castShadow = false;
      hullMesh.receiveShadow = false;
      sailMesh.castShadow = false;
      sailMesh.receiveShadow = false;
      hullMesh.frustumCulled = false;
      sailMesh.frustumCulled = false;
      grp.add(hullMesh);
      grp.add(sailMesh);
      dynamicEffectRig.shipHullMesh = hullMesh;
      dynamicEffectRig.shipSailMesh = sailMesh;

      const tmpColor = new T.Color();
      for (let i = 0; i < shipItems.length; i++) {
        const { eff, idx } = shipItems[i];
        const size = Number.isFinite(Number(eff.scale)) ? Number(eff.scale) : radius * 0.004;
        const waypoints = Array.isArray(eff.waypoints) && eff.waypoints.length >= 2
          ? eff.waypoints.filter((w) => Array.isArray(w) && w.length >= 2)
          : null;
        if (eff.color) {
          tmpColor.set(eff.color);
          sailMesh.setColorAt(i, tmpColor);
        }
        dynamicEffectRig.ships.push({
          index: i,
          lat: Number(eff.lat),
          lon: Number(eff.lon),
          size: size * 1.85,
          phase: idx * 1.37,
          speed: 0.22 + (idx % 5) * 0.03,
          patrolDeg: 0.55,
          waypoints,
          layerKey: String(eff.layer_key || "dynamics").toLowerCase(),
        });
      }
      if (sailMesh.instanceColor) sailMesh.instanceColor.needsUpdate = true;
    }

    // 2. Lighthouse Beacons: 2 InstancedMeshes total (stone tower finial + rotating warm-gold cone)
    if (lhItems.length > 0) {
      const towerGeo = buildLighthouseTowerGeometry();
      const beamGeo = buildLighthouseBeamGeometry();
      const towerMat = trackMat(new T.MeshStandardMaterial({
        color: new T.Color("#dcd4c6"),
        roughness: 0.85,
        metalness: 0.05,
      }));
      const beamMat = trackMat(new T.MeshBasicMaterial({
        color: new T.Color("#ffaa33"),
        transparent: true,
        opacity: 0.44,
        blending: T.AdditiveBlending,
        depthWrite: false,
        side: T.DoubleSide,
      }));
      const towerMesh = new T.InstancedMesh(towerGeo, towerMat, lhItems.length);
      const beamMesh = new T.InstancedMesh(beamGeo, beamMat, lhItems.length);
      towerMesh.name = "dynamic_lighthouses_tower";
      beamMesh.name = "dynamic_lighthouses_beam";
      towerMesh.castShadow = false;
      towerMesh.receiveShadow = false;
      beamMesh.castShadow = false;
      beamMesh.receiveShadow = false;
      towerMesh.frustumCulled = false;
      beamMesh.frustumCulled = false;
      grp.add(towerMesh);
      grp.add(beamMesh);
      dynamicEffectRig.lhTowerMesh = towerMesh;
      dynamicEffectRig.lhBeamMesh = beamMesh;

      const tmpColor = new T.Color();
      for (let i = 0; i < lhItems.length; i++) {
        const { eff, idx } = lhItems[i];
        const size = (Number.isFinite(Number(eff.scale)) ? Number(eff.scale) : radius * 0.004) * 1.35;
        const lat = Number(eff.lat);
        const lon = Number(eff.lon);
        const pt = getSurfacePointAtLatLon(lat, lon);
        tmpColor.set(eff.color || "#ffd27d");
        beamMesh.setColorAt(i, tmpColor);
        dynamicEffectRig.lighthouses.push({
          index: i,
          lat,
          lon,
          size,
          phase: idx * 1.13,
          spinRate: 0.85 + (idx % 3) * 0.15,
          normal: pt.normal.clone(),
          basePos: pt.normal.clone().multiplyScalar(pt.radius),
          beamPos: pt.normal.clone().multiplyScalar(pt.radius + size * 1.95),
          layerKey: String(eff.layer_key || "dynamics").toLowerCase(),
        });
      }
      if (beamMesh.instanceColor) beamMesh.instanceColor.needsUpdate = true;
    }

    // 3. Ash Plume: multi-layered wispy dark-charcoal/volcanic-grey drifting smoke + subtle recessed crater ember
    if (ashItems.length > 0) {
      // Soft procedural multi-lobed smoke wisp texture (zero hard spherical edges)
      let smokeTex = null;
      let emberTex = null;
      if (typeof document !== "undefined") {
        const sc = document.createElement("canvas");
        sc.width = 128;
        sc.height = 128;
        const sg = sc.getContext("2d");
        sg.clearRect(0, 0, 128, 128);
        const lobes = [
          [64, 64, 54, 0.34],
          [48, 56, 36, 0.26],
          [78, 58, 34, 0.24],
          [60, 76, 38, 0.22],
          [72, 46, 28, 0.18],
        ];
        for (const [cx, cy, rad, alpha] of lobes) {
          const grad = sg.createRadialGradient(cx, cy, 2, cx, cy, rad);
          grad.addColorStop(0.0, `rgba(255,255,255,${alpha})`);
          grad.addColorStop(0.45, `rgba(240,238,236,${alpha * 0.52})`);
          grad.addColorStop(0.82, `rgba(220,218,216,${alpha * 0.12})`);
          grad.addColorStop(1.0, "rgba(220,218,216,0.0)");
          sg.fillStyle = grad;
          sg.fillRect(0, 0, 128, 128);
        }
        smokeTex = trackTex(new T.CanvasTexture(sc));
        smokeTex.colorSpace = T.SRGBColorSpace;

        const ec = document.createElement("canvas");
        ec.width = 64;
        ec.height = 64;
        const eg = ec.getContext("2d");
        const egrad = eg.createRadialGradient(32, 32, 1, 32, 32, 30);
        egrad.addColorStop(0.0, "rgba(255, 165, 70, 0.85)");
        egrad.addColorStop(0.35, "rgba(215, 75, 22, 0.45)");
        egrad.addColorStop(0.75, "rgba(110, 28, 10, 0.12)");
        egrad.addColorStop(1.0, "rgba(40, 10, 5, 0.0)");
        eg.fillStyle = egrad;
        eg.fillRect(0, 0, 64, 64);
        emberTex = trackTex(new T.CanvasTexture(ec));
        emberTex.colorSpace = T.SRGBColorSpace;
      }

      // Recessed flat crater ember disc lying tangent to caldera floor (no sphere!)
      const emberGeo = trackGeo(new T.CircleGeometry(0.48, 16));
      emberGeo.rotateX(-Math.PI * 0.5);

      for (let i = 0; i < ashItems.length; i++) {
        const { eff, idx } = ashItems[i];
        const lat = Number(eff.lat);
        const lon = Number(eff.lon);
        const size = Number.isFinite(Number(eff.scale)) ? Number(eff.scale) : radius * 0.006;
        const pt = getSurfacePointAtLatLon(lat, lon);
        const basisQuat = new T.Quaternion();
        makeTangentBasis(pt.normal, _upAxis, basisQuat);
        const east = new T.Vector3(1, 0, 0).applyQuaternion(basisQuat);
        const north = new T.Vector3(0, 0, 1).applyQuaternion(basisQuat);

        const emberMat = trackMat(new T.MeshBasicMaterial({
          color: new T.Color("#e86220"),
          map: emberTex,
          transparent: true,
          opacity: 0.28,
          blending: T.AdditiveBlending,
          depthWrite: false,
          side: T.DoubleSide,
        }));
        const emberMesh = new T.Mesh(emberGeo, emberMat);
        emberMesh.scale.setScalar(size * 0.95);
        emberMesh.position.copy(pt.normal).multiplyScalar(pt.radius + size * 0.04);
        emberMesh.quaternion.copy(basisQuat);
        emberMesh.castShadow = false;
        emberMesh.receiveShadow = false;
        emberMesh.name = `dynamic_ash_ember_${eff.id || idx}`;
        grp.add(emberMesh);

        const puffPalette = ["#2b2928", "#383533", "#464341", "#55524f", "#3f3c3a", "#5f5c59"];
        const puffCount = 12;
        const puffs = [];
        for (let k = 0; k < puffCount; k++) {
          const puffMat = trackMat(new T.SpriteMaterial({
            color: new T.Color(puffPalette[k % puffPalette.length]),
            map: smokeTex,
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
            rotation: (k * 1.13) % (Math.PI * 2),
          }));
          const puffMesh = new T.Sprite(puffMat);
          puffMesh.name = `dynamic_ash_puff_${eff.id || idx}_${k}`;
          grp.add(puffMesh);
          puffs.push({
            mesh: puffMesh,
            mat: puffMat,
            offset: k / puffCount,
            wobblePhase: k * 1.71 + idx * 0.63,
            baseRot: (k * 0.97) % (Math.PI * 2),
            scaleBias: 0.78 + ((k * 37) % 10) * 0.045,
          });
        }

        dynamicEffectRig.ashPlumes.push({
          lat,
          lon,
          size,
          phase: idx * 0.91,
          normal: pt.normal.clone(),
          basePos: emberMesh.position.clone(),
          basisQuat,
          east,
          north,
          emberMesh,
          emberMat,
          puffs,
          layerKey: String(eff.layer_key || "dynamics").toLowerCase(),
        });
      }
    }

    // 4. Snow Swirl: orbiting translucent ice-mist wisps (1 InstancedMesh)
    if (snowItems.length > 0) {
      const wispsPerSwirl = 16;
      const wispGeo = trackGeo(new T.SphereGeometry(0.68, 8, 6));
      wispGeo.scale(2.4, 0.28, 0.72);
      const wispMat = trackMat(new T.MeshBasicMaterial({
        color: new T.Color("#a8d8ff"),
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      }));
      const wispInst = new T.InstancedMesh(wispGeo, wispMat, snowItems.length * wispsPerSwirl);
      wispInst.name = "dynamic_snow_swirl_wisps";
      wispInst.castShadow = false;
      wispInst.receiveShadow = false;
      wispInst.frustumCulled = false;
      grp.add(wispInst);

      for (let i = 0; i < snowItems.length; i++) {
        const { eff, idx } = snowItems[i];
        const lat = Number(eff.lat);
        const lon = Number(eff.lon);
        const size = Number.isFinite(Number(eff.scale)) ? Number(eff.scale) : radius * 0.005;
        const pt = getSurfacePointAtLatLon(lat, lon);
        const basisQuat = new T.Quaternion();
        makeTangentBasis(pt.normal, _upAxis, basisQuat);
        dynamicEffectRig.snowSwirls.push({
          instMesh: wispInst,
          baseInstance: i * wispsPerSwirl,
          count: wispsPerSwirl,
          lat,
          lon,
          size,
          phase: idx * 1.17,
          normal: pt.normal.clone(),
          basePos: pt.normal.clone().multiplyScalar(pt.radius + size * 0.45),
          basisQuat,
          layerKey: String(eff.layer_key || "dynamics").toLowerCase(),
        });
      }
    }

    // 5. Aurora: graceful curved translucent ribbon with green-teal gradient
    for (let i = 0; i < auroraItems.length; i++) {
      const { eff, idx } = auroraItems[i];
      const lat = Number(eff.lat);
      const lon = Number(eff.lon);
      const size = Number.isFinite(Number(eff.scale)) ? Number(eff.scale) : radius * 0.01;
      const pt = getSurfacePointAtLatLon(lat, lon);
      const segX = 28;
      const segY = 4;
      const geo = trackGeo(new T.PlaneGeometry(1.0, 1.0, segX, segY));
      const posAttr = geo.attributes.position;
      const colors = new Float32Array(posAttr.count * 3);
      const cBottom = new T.Color("#52ffad");
      const cMid = new T.Color(eff.color || "#2ad4d9");
      const cTop = new T.Color("#3b5fe0");
      const tmpC = new T.Color();
      for (let vIdx = 0; vIdx < posAttr.count; vIdx++) {
        const uNorm = clamp(posAttr.getX(vIdx) + 0.5, 0.0, 1.0);
        const vNorm = clamp(posAttr.getY(vIdx) + 0.5, 0.0, 1.0);
        if (vNorm < 0.45) {
          tmpC.copy(cBottom).lerp(cMid, vNorm / 0.45);
        } else {
          tmpC.copy(cMid).lerp(cTop, (vNorm - 0.45) / 0.55);
        }
        const edgeFadeU = Math.sin(uNorm * Math.PI);
        const edgeFadeV = Math.pow(Math.sin(vNorm * Math.PI), 0.75);
        const fade = edgeFadeU * edgeFadeV;
        colors[vIdx * 3] = tmpC.r * fade;
        colors[vIdx * 3 + 1] = tmpC.g * fade;
        colors[vIdx * 3 + 2] = tmpC.b * fade;
      }
      geo.setAttribute("color", new T.BufferAttribute(colors, 3));
      const mat = trackMat(new T.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        blending: T.AdditiveBlending,
        depthWrite: false,
        side: T.DoubleSide,
      }));
      const mesh = new T.Mesh(geo, mat);
      const basisQuat = new T.Quaternion();
      makeTangentBasis(pt.normal, _upAxis, basisQuat);
      mesh.position.copy(pt.normal).multiplyScalar(pt.radius + size * 2.35);
      mesh.quaternion.copy(basisQuat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.name = `dynamic_aurora_${eff.id || idx}`;
      grp.add(mesh);

      dynamicEffectRig.auroras.push({
        mesh,
        geo,
        mat,
        segX,
        segY,
        lat,
        lon,
        size,
        phase: idx * 1.41,
        normal: pt.normal.clone(),
        basePos: mesh.position.clone(),
        basisQuat,
        layerKey: String(eff.layer_key || "dynamics").toLowerCase(),
      });
    }

    // 6. Any other unrecognized kind: lightweight fallback
    for (let i = 0; i < fallbackItems.length; i++) {
      const { eff, idx } = fallbackItems[i];
      const lat = Number(eff.lat);
      const lon = Number(eff.lon);
      const size = Number.isFinite(Number(eff.scale)) ? Number(eff.scale) : radius * 0.005;
      const pt = getSurfacePointAtLatLon(lat, lon);
      const geo = trackGeo(new T.SphereGeometry(size, 10, 8));
      const mat = trackMat(new T.MeshBasicMaterial({
        color: new T.Color(eff.color || "#ffd27d"),
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }));
      const mesh = new T.Mesh(geo, mat);
      mesh.position.copy(pt.normal).multiplyScalar(pt.radius + size * 1.4);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.name = `dynamic_effect_${eff.id || idx}`;
      grp.add(mesh);
      dynamicEffectRig.fallbacks.push({
        mesh,
        mat,
        lat,
        lon,
        size,
        basePos: mesh.position.clone(),
        normal: pt.normal.clone(),
        phase: idx * 1.37,
        amp: size * 0.6,
        layerKey: String(eff.layer_key || "dynamics").toLowerCase(),
      });
    }

    updateDynamicEffects(0.0, simTime);
  }

  function updateDynamicEffects(dt, elapsed) {
    const t = Number.isFinite(elapsed) ? elapsed : simTime;

    // 1. Update Ships
    if (dynamicEffectRig.ships.length > 0 && dynamicEffectRig.shipHullMesh && dynamicEffectRig.shipSailMesh) {
      const hullMesh = dynamicEffectRig.shipHullMesh;
      const sailMesh = dynamicEffectRig.shipSailMesh;
      for (let i = 0; i < dynamicEffectRig.ships.length; i++) {
        const s = dynamicEffectRig.ships[i];
        if (overlayVisibility[s.layerKey] === false) {
          _dynTmpScl.set(0, 0, 0);
          _dynTmpMat4.compose(_dynTmpVecA.set(0, 0, 0), _dynTmpQuatA.identity(), _dynTmpScl);
          hullMesh.setMatrixAt(s.index, _dynTmpMat4);
          sailMesh.setMatrixAt(s.index, _dynTmpMat4);
          continue;
        }
        let curLat = s.lat;
        let curLon = s.lon;
        let nextLat = s.lat;
        let nextLon = s.lon;
        const phaseT = t * s.speed + s.phase;
        if (s.waypoints && s.waypoints.length >= 2) {
          const n = s.waypoints.length;
          const u = ((phaseT * 0.25) % n + n) % n;
          const idx0 = Math.floor(u);
          const idx1 = (idx0 + 1) % n;
          const frac = u - idx0;
          const wp0 = s.waypoints[idx0];
          const wp1 = s.waypoints[idx1];
          curLat = (Number(wp0[0]) || 0) + ((Number(wp1[0]) || 0) - (Number(wp0[0]) || 0)) * frac;
          curLon = (Number(wp0[1]) || 0) + ((Number(wp1[1]) || 0) - (Number(wp0[1]) || 0)) * frac;
          const uNext = (u + 0.04) % n;
          const n0 = Math.floor(uNext);
          const n1 = (n0 + 1) % n;
          const fNext = uNext - n0;
          nextLat = (Number(s.waypoints[n0][0]) || 0) + ((Number(s.waypoints[n1][0]) || 0) - (Number(s.waypoints[n0][0]) || 0)) * fNext;
          nextLon = (Number(s.waypoints[n0][1]) || 0) + ((Number(s.waypoints[n1][1]) || 0) - (Number(s.waypoints[n0][1]) || 0)) * fNext;
        } else {
          curLat = s.lat + s.patrolDeg * Math.sin(phaseT);
          curLon = s.lon + s.patrolDeg * Math.sin(phaseT) * Math.cos(phaseT);
          const dtStep = 0.03;
          nextLat = s.lat + s.patrolDeg * Math.sin(phaseT + dtStep);
          nextLon = s.lon + s.patrolDeg * Math.sin(phaseT + dtStep) * Math.cos(phaseT + dtStep);
        }

        const pt = getSurfacePointAtLatLon(curLat, curLon);
        const dirNext = latLonToUnitDir(nextLat, nextLon);
        _dynTmpVecB.set(dirNext.x, dirNext.y, dirNext.z).sub(pt.normal);
        makeTangentBasis(pt.normal, _dynTmpVecB, _dynTmpQuatA);

        const roll = Math.sin(t * 2.1 + s.phase) * 0.06;
        const pitch = Math.cos(t * 1.6 + s.phase) * 0.035;
        _dynTmpQuatB.setFromEuler(new T.Euler(pitch, 0, roll));
        _dynTmpQuatA.multiply(_dynTmpQuatB);

        const waterR = oceanEnabled ? Math.max(radius, pt.radius) : pt.radius;
        const bob = Math.sin(t * 2.4 + s.phase) * s.size * 0.04;
        _dynTmpVecD.copy(pt.normal).multiplyScalar(waterR + s.size * 0.14 + bob);
        _dynTmpScl.setScalar(s.size);
        _dynTmpMat4.compose(_dynTmpVecD, _dynTmpQuatA, _dynTmpScl);
        hullMesh.setMatrixAt(s.index, _dynTmpMat4);
        sailMesh.setMatrixAt(s.index, _dynTmpMat4);
      }
      hullMesh.instanceMatrix.needsUpdate = true;
      sailMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Update Lighthouse Beacons
    if (dynamicEffectRig.lighthouses.length > 0 && dynamicEffectRig.lhTowerMesh && dynamicEffectRig.lhBeamMesh) {
      const towerMesh = dynamicEffectRig.lhTowerMesh;
      const beamMesh = dynamicEffectRig.lhBeamMesh;
      for (let i = 0; i < dynamicEffectRig.lighthouses.length; i++) {
        const lh = dynamicEffectRig.lighthouses[i];
        if (overlayVisibility[lh.layerKey] === false) {
          _dynTmpScl.set(0, 0, 0);
          _dynTmpMat4.compose(_dynTmpVecA.set(0, 0, 0), _dynTmpQuatA.identity(), _dynTmpScl);
          towerMesh.setMatrixAt(lh.index, _dynTmpMat4);
          beamMesh.setMatrixAt(lh.index, _dynTmpMat4);
          continue;
        }
        makeTangentBasis(lh.normal, _upAxis, _dynTmpQuatA);
        _dynTmpScl.setScalar(lh.size);
        _dynTmpMat4.compose(lh.basePos, _dynTmpQuatA, _dynTmpScl);
        towerMesh.setMatrixAt(lh.index, _dynTmpMat4);

        const sweepAngle = t * lh.spinRate + lh.phase;
        _dynTmpQuatB.setFromAxisAngle(_upAxis, sweepAngle);
        _dynTmpQuatA.multiply(_dynTmpQuatB);
        _dynTmpMat4.compose(lh.beamPos, _dynTmpQuatA, _dynTmpScl);
        beamMesh.setMatrixAt(lh.index, _dynTmpMat4);
      }
      towerMesh.instanceMatrix.needsUpdate = true;
      beamMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Update Ash Plumes (restrained, wispy dark-charcoal/volcanic-grey drifting smoke)
    for (let i = 0; i < dynamicEffectRig.ashPlumes.length; i++) {
      const ap = dynamicEffectRig.ashPlumes[i];
      const vis = overlayVisibility[ap.layerKey] !== false;
      ap.emberMesh.visible = vis;
      if (vis) {
        ap.emberMat.opacity = 0.20 + 0.09 * Math.sin(t * 2.4 + ap.phase);
      }
      for (let k = 0; k < ap.puffs.length; k++) {
        const pf = ap.puffs[k];
        pf.mesh.visible = vis;
        if (!vis) continue;
        const u = ((t * 0.12 + ap.phase * 0.2 + pf.offset) % 1.0 + 1.0) % 1.0;
        const rise = ap.size * (0.42 + Math.pow(u, 0.86) * 8.2);
        const driftE = Math.pow(u, 1.12) * ap.size * 5.2 + Math.sin(t * 0.65 + pf.wobblePhase) * ap.size * (0.32 + u * 0.72);
        const driftN = Math.pow(u, 1.12) * ap.size * 2.1 + Math.cos(t * 0.55 + pf.wobblePhase) * ap.size * (0.24 + u * 0.50);
        pf.mesh.position
          .copy(ap.basePos)
          .addScaledVector(ap.normal, rise)
          .addScaledVector(ap.east, driftE)
          .addScaledVector(ap.north, driftN);
        const puffScale = ap.size * pf.scaleBias * (0.85 + u * 2.25);
        pf.mesh.scale.set(puffScale * 1.28, puffScale * 0.94, 1.0);
        pf.mat.rotation = pf.baseRot + t * 0.14 * (k % 2 === 0 ? 1 : -1);
        const fadeIn = smoothstep(0.0, 0.16, u);
        const fadeOut = 1.0 - smoothstep(0.46, 1.0, u);
        pf.mat.opacity = fadeIn * fadeOut * 0.56;
      }
    }

    // 4. Update Snow Swirls
    if (dynamicEffectRig.snowSwirls.length > 0) {
      const updatedInsts = new Set();
      for (let i = 0; i < dynamicEffectRig.snowSwirls.length; i++) {
        const sw = dynamicEffectRig.snowSwirls[i];
        const vis = overlayVisibility[sw.layerKey] !== false;
        updatedInsts.add(sw.instMesh);
        for (let j = 0; j < sw.count; j++) {
          const idx = sw.baseInstance + j;
          if (!vis) {
            _dynTmpScl.set(0, 0, 0);
            _dynTmpMat4.compose(_dynTmpVecA.set(0, 0, 0), _dynTmpQuatA.identity(), _dynTmpScl);
            sw.instMesh.setMatrixAt(idx, _dynTmpMat4);
            continue;
          }
          const frac = j / sw.count;
          const angle = t * (1.1 + (j % 3) * 0.32) + frac * Math.PI * 2.0 + sw.phase;
          const orbitR = sw.size * (1.15 + 2.25 * frac);
          const heightOff = sw.size * (0.25 + 1.85 * ((j % 4) / 3)) + Math.sin(t * 1.8 + j) * sw.size * 0.22;
          const lx = Math.cos(angle) * orbitR;
          const lz = Math.sin(angle) * orbitR;
          _dynTmpVecA.set(lx, heightOff, lz).applyQuaternion(sw.basisQuat).add(sw.basePos);
          _dynTmpQuatA.copy(sw.basisQuat);
          _dynTmpQuatB.setFromAxisAngle(_upAxis, -angle);
          _dynTmpQuatA.multiply(_dynTmpQuatB);
          const wScale = sw.size * (0.8 + 0.5 * Math.sin(t * 2.0 + j));
          _dynTmpScl.setScalar(wScale);
          _dynTmpMat4.compose(_dynTmpVecA, _dynTmpQuatA, _dynTmpScl);
          sw.instMesh.setMatrixAt(idx, _dynTmpMat4);
        }
      }
      for (const inst of updatedInsts) {
        inst.instanceMatrix.needsUpdate = true;
      }
    }

    // 5. Update Auroras
    for (let i = 0; i < dynamicEffectRig.auroras.length; i++) {
      const au = dynamicEffectRig.auroras[i];
      const vis = overlayVisibility[au.layerKey] !== false;
      au.mesh.visible = vis;
      if (!vis) continue;
      const posAttr = au.geo.attributes.position;
      const row = au.segX + 1;
      const span = au.size * 9.5;
      const height = au.size * 2.3;
      for (let iy = 0; iy <= au.segY; iy++) {
        const v = iy / au.segY;
        const yOff = (v - 0.25) * height;
        for (let ix = 0; ix <= au.segX; ix++) {
          const u = ix / au.segX - 0.5;
          const arcX = u * span;
          const waveZ = (
            Math.sin(u * 5.2 + t * 0.75 + au.phase) * 0.55 +
            Math.cos(u * 3.1 - t * 0.45 + au.phase) * 0.35 +
            (u * u) * 1.2
          ) * au.size * 1.65;
          const swayX = Math.sin(v * Math.PI + t * 0.9 + u * 4.0) * au.size * 0.28;
          const idx = iy * row + ix;
          posAttr.setXYZ(idx, arcX + swayX, yOff, waveZ);
        }
      }
      posAttr.needsUpdate = true;
      au.mat.opacity = 0.76 + 0.16 * Math.sin(t * 1.1 + au.phase);
    }

    // 6. Update any fallbacks
    for (let i = 0; i < dynamicEffectRig.fallbacks.length; i++) {
      const fb = dynamicEffectRig.fallbacks[i];
      if (overlayVisibility[fb.layerKey] === false) {
        fb.mesh.visible = false;
        continue;
      }
      fb.mesh.visible = true;
      const bob = Math.sin(t * 2.2 + fb.phase) * fb.amp;
      fb.mesh.position.copy(fb.basePos).addScaledVector(fb.normal, bob);
    }
  }

  // ---------------------------------------------------------------------------
  // Ground Contact Shadow Discs (Single Shared InstancedMesh AO Decal Layer)
  // ---------------------------------------------------------------------------
  let contactShadowMesh = null;
  let contactShadowTex = null;
  const contactShadowEntries = [];
  const _csMat4 = new T.Matrix4();
  const _csPos = new T.Vector3();
  const _csQuat = new T.Quaternion();
  const _csScl = new T.Vector3();
  const _csBox = new T.Box3();
  const _csSize = new T.Vector3();

  function getContactShadowTexture() {
    if (contactShadowTex) return contactShadowTex;
    if (typeof document === "undefined") return null;
    const dim = 128;
    const c = document.createElement("canvas");
    c.width = dim;
    c.height = dim;
    const g = c.getContext("2d");
    const half = dim * 0.5;
    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.00, "rgba(10, 8, 6, 0.54)");
    grad.addColorStop(0.38, "rgba(10, 8, 6, 0.36)");
    grad.addColorStop(0.70, "rgba(12, 10, 8, 0.14)");
    grad.addColorStop(1.00, "rgba(12, 10, 8, 0.0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, dim, dim);
    const tex = new T.CanvasTexture(c);
    tex.colorSpace = T.SRGBColorSpace;
    tex.needsUpdate = true;
    contactShadowTex = trackTex(tex);
    return contactShadowTex;
  }

  function updateContactShadowTransforms() {
    if (!contactShadowMesh || contactShadowEntries.length === 0) return;
    for (let i = 0; i < contactShadowEntries.length; i++) {
      const cs = contactShadowEntries[i];
      const pt = getSurfacePointAtLatLon(cs.lat, cs.lon);
      const fade = cs.modelEntry
        ? ((cs.modelEntry.layerKey && overlayVisibility[cs.modelEntry.layerKey] === false) ? 0.0 : cs.modelEntry.currentFade)
        : (overlayVisibility.architecture === false ? 0.0 : 1.0);
      cs.lastFade = fade;
      if (fade <= 0.02 || pt.normElev <= seaLevel + 0.002) {
        _csScl.set(0, 0, 0);
        _csMat4.compose(_csPos.set(0, 0, 0), _csQuat.identity(), _csScl);
      } else {
        const r = pt.radius + 0.0011;
        _csPos.copy(pt.normal).multiplyScalar(r);
        _csQuat.setFromUnitVectors(_upAxis, pt.normal);
        const s = cs.radius * (0.72 + 0.28 * fade);
        _csScl.set(s, s, s);
        _csMat4.compose(_csPos, _csQuat, _csScl);
      }
      contactShadowMesh.setMatrixAt(i, _csMat4);
    }
    contactShadowMesh.instanceMatrix.needsUpdate = true;
  }

  function rebuildContactShadowMesh() {
    if (contactShadowMesh) {
      if (contactShadowMesh.parent) contactShadowMesh.parent.remove(contactShadowMesh);
      contactShadowMesh = null;
    }
    contactShadowEntries.length = 0;

    // 1. Contact shadows for placed land surface models (skip water/dynamics)
    for (let i = 0; i < placedSurfaceModels.length; i++) {
      const entry = placedSurfaceModels[i];
      if (!entry || entry.layerKey === "dynamics") continue;
      const pt = getSurfacePointAtLatLon(entry.lat, entry.lon);
      if (pt.normElev <= seaLevel + 0.002) continue;
      let footprint = 0.032;
      try {
        _csBox.setFromObject(entry.mesh);
        if (!_csBox.isEmpty()) {
          _csBox.getSize(_csSize);
          const diag = Math.hypot(_csSize.x, _csSize.z);
          if (Number.isFinite(diag) && diag > 0.001) {
            footprint = clamp(diag * 0.68, 0.014, 0.16);
          }
        }
      } catch {
        const s = entry.baseScale ? Math.max(entry.baseScale.x, entry.baseScale.z) : 0.04;
        footprint = clamp(s * 0.95, 0.014, 0.14);
      }
      contactShadowEntries.push({
        lat: entry.lat,
        lon: entry.lon,
        radius: footprint,
        modelEntry: entry,
        lastFade: -1,
      });
    }

    // 2. Contact shadow hubs for clustered architecture scatter groups (spatial cell ~0.35 deg)
    const archCells = new Map();
    const scatterItems = Array.isArray(params.instanced_scatter) ? params.instanced_scatter : [];
    for (let i = 0; i < scatterItems.length; i++) {
      const item = scatterItems[i];
      if (!item || String(item.layer_key || "").toLowerCase() !== "architecture") continue;
      const insts = Array.isArray(item.instances) ? item.instances : [];
      for (let j = 0; j < insts.length; j++) {
        const inst = insts[j];
        const lat = Number(inst.lat);
        const lon = Number(inst.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const cellKey = `${Math.round(lat / 0.35)}_${Math.round(lon / 0.35)}`;
        let acc = archCells.get(cellKey);
        if (!acc) {
          acc = { sumLat: 0, sumLon: 0, count: 0 };
          archCells.set(cellKey, acc);
        }
        acc.sumLat += lat;
        acc.sumLon += lon;
        acc.count += 1;
      }
    }
    for (const acc of archCells.values()) {
      if (acc.count < 2) continue;
      const cLat = acc.sumLat / acc.count;
      const cLon = acc.sumLon / acc.count;
      const pt = getSurfacePointAtLatLon(cLat, cLon);
      if (pt.normElev <= seaLevel + 0.002) continue;
      const hubRadius = clamp(0.022 + Math.sqrt(acc.count) * 0.011, 0.026, 0.11);
      contactShadowEntries.push({
        lat: cLat,
        lon: cLon,
        radius: hubRadius,
        modelEntry: null,
        lastFade: -1,
      });
    }

    if (contactShadowEntries.length === 0) return;
    const tex = getContactShadowTexture();
    if (!tex) return;

    const geo = trackGeo(new T.CircleGeometry(1.0, 20));
    geo.rotateX(-Math.PI * 0.5);
    const mat = trackMat(new T.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }));

    const mesh = new T.InstancedMesh(geo, mat, contactShadowEntries.length);
    mesh.name = "planetary_cdlod_contact_shadows";
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 2;
    mesh.boundingSphere = new T.Sphere(new T.Vector3(0, 0, 0), radius + heightScale * 2.0);
    mesh.frustumCulled = true;
    surfaceModelGroup.add(mesh);
    contactShadowMesh = mesh;
    updateContactShadowTransforms();
  }

  function refreshAllSurfaceModels() {
    for (let i = 0; i < placedSurfaceModels.length; i++) {
      orientModelOnSurface(placedSurfaceModels[i]);
    }
    updateContactShadowTransforms();
    rebuildSplineOverlays();
    refreshDynamicEffects();
    refreshImpostorForestElevations();
    refreshRadialMegacityElevations();
  }

  async function mountSurfaceModelsAsync() {
    if (rawSurfaceModels.length === 0 || isDisposed) return;

    const validItems = rawSurfaceModels.filter(
      (m) => m && typeof m.model_url === "string" && m.model_url.trim().length > 0 &&
        Number.isFinite(Number(m.lat)) && Number.isFinite(Number(m.lon))
    );

    await Promise.allSettled(
      validItems.map(async (item) => {
        try {
          const tmpl = await loadGltfTemplate(item.model_url);
          if (!tmpl || isDisposed) return;
          const model = tmpl.clone(true);

          if (Array.isArray(item.scale) && item.scale.length >= 3) {
            model.scale.set(
              Number(item.scale[0]) || 1,
              Number(item.scale[1]) || 1,
              Number(item.scale[2]) || 1
            );
          } else if (Number.isFinite(Number(item.scale)) && Number(item.scale) > 0) {
            const s = Number(item.scale);
            model.scale.set(s, s, s);
          }

          const rawMinDist = item.min_dist ?? item.min_altitude;
          const rawMaxDist = item.max_dist ?? item.max_altitude;
          const minDist = Number.isFinite(Number(rawMinDist)) && Number(rawMinDist) > 0
            ? Number(rawMinDist)
            : 0.0;
          const maxDist = Number.isFinite(Number(rawMaxDist)) && Number(rawMaxDist) > 0
            ? Number(rawMaxDist)
            : Infinity;
          const fadeShell = item.fade_shell === true;
          const hasLodRange = minDist > 0.0 || Number.isFinite(maxDist);
          let lodMaterials = null;

          if (fadeShell || hasLodRange) {
            lodMaterials = [];
            model.traverse((child) => {
              if (!child || !child.isMesh || !child.material) return;
              const cloneMat = (m) => {
                const c = trackMat(m.clone());
                lodMaterials.push({
                  mat: c,
                  origOpacity: Number.isFinite(c.opacity) ? c.opacity : 1.0,
                  origTransparent: Boolean(c.transparent),
                  origDepthWrite: c.depthWrite !== false,
                });
                return c;
              };
              child.material = Array.isArray(child.material)
                ? child.material.map((m) => (m ? cloneMat(m) : m))
                : cloneMat(child.material);
            });
          }

          const layerKey = item.layer_key ? String(item.layer_key).toLowerCase() : null;
          const entry = {
            mesh: model,
            baseScale: model.scale.clone(),
            lat: Number(item.lat),
            lon: Number(item.lon),
            altitudeOffset: Number.isFinite(Number(item.altitude_offset))
              ? Number(item.altitude_offset)
              : (Number.isFinite(Number(item.y_offset)) ? Number(item.y_offset) : 0.0),
            footprintDeg: Number.isFinite(Number(item.footprint_deg)) && Number(item.footprint_deg) > 0
              ? Number(item.footprint_deg)
              : 0.0,
            rotationY: Number.isFinite(Number(item.rotation_y)) ? Number(item.rotation_y) : 0.0,
            alignNormal: item.align_normal !== false,
            minDist,
            maxDist,
            fadeShell,
            lodMaterials,
            layerKey,
            currentFade: 1.0,
            lodInitialized: false,
            realityBranch: String(item.reality_branch || item.branch || "mortal_prime").toLowerCase(),
            localAnchor: new T.Vector3(),
          };

          orientModelOnSurface(entry);
          if (layerKey && overlayVisibility[layerKey] === false) {
            model.visible = false;
          }
          surfaceModelGroup.add(model);
          placedSurfaceModels.push(entry);
        } catch {
          /* non-fatal individual surface model load guard */
        }
      })
    );
    if (!isDisposed) {
      rebuildContactShadowMesh();
    }
  }

  const _modelWorldPos = new T.Vector3();

  function updateSurfaceModelLOD(dt, camera) {
    if (placedSurfaceModels.length === 0 || !camera) return;
    const blend = dt > 0 ? (1.0 - Math.exp(-dt * 7.5)) : 1.0;

    for (let i = 0; i < placedSurfaceModels.length; i++) {
      const m = placedSurfaceModels[i];
      if (m.layerKey && overlayVisibility[m.layerKey] === false) {
        m.mesh.visible = false;
        continue;
      }

      _modelWorldPos.copy(m.localAnchor).applyMatrix4(planetSpinGroup.matrixWorld);
      const dist = camera.position.distanceTo(_modelWorldPos);

      let target = 1.0;
      const isHeroTower = String(m.id || "").includes("tower") || String(m.id || "").includes("white_gold") || String(m.id || "").includes("throat") || String(m.id || "").includes("red_mountain") || String(m.id || "").includes("crystal") || String(m.id || "").includes("adamantia") || String(m.id || "").includes("greensap");
      const capDist = isHeroTower ? radius * 2.6 : 3.2;
      const effMaxDist = isHeroTower
        ? Math.max(Number.isFinite(m.maxDist) && m.maxDist > 0.0 ? m.maxDist : capDist, capDist)
        : Math.min(Number.isFinite(m.maxDist) && m.maxDist > 0.0 ? m.maxDist : capDist, capDist);
      const farFadeStart = effMaxDist * 0.72;
      target = Math.min(target, smoothstep(effMaxDist, farFadeStart, dist));
      if (m.minDist > 0.0) {
        const nearBand = Math.max(0.12, m.minDist * 0.25);
        target = Math.min(target, smoothstep(m.minDist - nearBand, m.minDist + nearBand, dist));
      }
      const anchorBranchW = evaluateAnchorBranchWeight(m, currentWPhase);
      target *= anchorBranchW;

      if (!m.lodInitialized) {
        m.currentFade = target;
        m.lodInitialized = true;
      } else {
        m.currentFade += (target - m.currentFade) * blend;
        if (Math.abs(target - m.currentFade) < 0.004) m.currentFade = target;
      }

      m.mesh.visible = m.currentFade > 0.01;
      if (m.mesh.visible) {
        const opaque = m.currentFade >= 0.995;
        if (!m.fadeShell && m.baseScale) {
          const emergeScale = opaque ? 1.0 : (0.76 + 0.24 * smoothstep(0.0, 1.0, m.currentFade));
          m.mesh.scale.copy(m.baseScale).multiplyScalar(emergeScale);
        }
        if (m.lodMaterials) {
          for (let j = 0; j < m.lodMaterials.length; j++) {
            const sm = m.lodMaterials[j];
            if (opaque) {
              sm.mat.transparent = sm.origTransparent;
              sm.mat.depthWrite = sm.origDepthWrite;
              sm.mat.opacity = sm.origOpacity;
            } else {
              sm.mat.transparent = true;
              sm.mat.depthWrite = false;
              sm.mat.opacity = sm.origOpacity * m.currentFade;
            }
          }
        }
      }
    }

    if (contactShadowMesh && contactShadowEntries.length > 0) {
      let dirty = false;
      for (let i = 0; i < contactShadowEntries.length; i++) {
        const cs = contactShadowEntries[i];
        const csBranchW = evaluateAnchorBranchWeight(cs.modelEntry || { realityBranch: "mortal_prime" }, currentWPhase);
        const fade = cs.modelEntry
          ? ((cs.modelEntry.layerKey && overlayVisibility[cs.modelEntry.layerKey] === false) ? 0.0 : cs.modelEntry.currentFade)
          : ((overlayVisibility.architecture === false ? 0.0 : 1.0) * csBranchW);
        if (Math.abs(fade - cs.lastFade) > 0.025) {
          dirty = true;
          break;
        }
      }
      if (dirty) {
        updateContactShadowTransforms();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Dynamic 4-Slot Region Texture Streaming, LRU Cache (cap 12) & 0.35s Fade
  // ---------------------------------------------------------------------------
  // Cached entries are 4x smaller now that decoding is capped at TEXTURE_DECODE_MAX_DIM,
  // so keeping more of them warm avoids the evict/reload thrash that used to re-upload
  // multi-megapixel maps while panning across region borders.
  const MAX_REGION_TEX_CACHE = 18;
  // Albedo plates are decoded at full 4096 width, so a plain entry-count cap can pin close to
  // 2 GB of texture memory (18 regions x 4 maps). Bound the cache by bytes as well, otherwise
  // a long flight across provinces evicts nothing and the GPU allocation keeps climbing.
  const REGION_TEX_BUDGET_MB = 640;
  const REGION_TEX_BUDGET_BYTES = REGION_TEX_BUDGET_MB * 1024 * 1024;
  const SLOT_FADE_DURATION = 0.35;
  const allShaderRegions = [];
  const regionTextureCache = new Map(); // key -> { key, albedoMap, normalMap, loading, failed, lastAccess }
  let regionAccessCounter = 0;
  let regionTexBytes = 0;
  let activeSlotEntries = []; // [{ key, reg, weight }]
  let activeShaderSlotSig = "";

  function estimateTextureBytes(tex) {
    if (!tex || !tex.image) return 0;
    const w = tex.image.width || 0;
    const h = tex.image.height || 0;
    if (!w || !h) return 0;
    return Math.round(w * h * 4 * 1.34); // RGBA8 plus the mip chain
  }

  function estimateEntryBytes(entry) {
    return (
      estimateTextureBytes(entry.albedoMap) +
      estimateTextureBytes(entry.normalMap) +
      estimateTextureBytes(entry.roadMap) +
      estimateTextureBytes(entry.biomeMap)
    );
  }

  function evictRegionCacheIfNeeded(protectedKeys) {
    if (regionTextureCache.size <= MAX_REGION_TEX_CACHE && regionTexBytes <= REGION_TEX_BUDGET_BYTES) return;
    const entries = [...regionTextureCache.values()].sort((a, b) => a.lastAccess - b.lastAccess);
    for (let i = 0; i < entries.length; i++) {
      if (regionTextureCache.size <= MAX_REGION_TEX_CACHE && regionTexBytes <= REGION_TEX_BUDGET_BYTES) break;
      const e = entries[i];
      if (e.loading || protectedKeys.has(e.key)) continue;
      if (e.albedoMap) {
        disposableTexs.delete(e.albedoMap);
        e.albedoMap.dispose();
      }
      if (e.normalMap) {
        disposableTexs.delete(e.normalMap);
        e.normalMap.dispose();
      }
      if (e.roadMap) {
        disposableTexs.delete(e.roadMap);
        e.roadMap.dispose();
      }
      if (e.biomeMap) {
        disposableTexs.delete(e.biomeMap);
        e.biomeMap.dispose();
      }
      regionTexBytes = Math.max(0, regionTexBytes - (e.bytes || 0));
      regionTextureCache.delete(e.key);
    }
  }

  function requestRegionTextures(reg, protectedKeys) {
    const key = reg.key;
    let cached = regionTextureCache.get(key);
    if (cached) {
      cached.lastAccess = ++regionAccessCounter;
      return cached;
    }
    cached = {
      key,
      albedoMap: null,
      normalMap: null,
      roadMap: null,
      biomeMap: null,
      loading: true,
      failed: false,
      lastAccess: ++regionAccessCounter,
    };
    regionTextureCache.set(key, cached);

    const regBiomeUrl = reg.biome_url || reg.biome_mask_url || null;
    const regionOpts = { max_dim: TEXTURE_DECODE_MAX_DIM };
    const albedoOpts = { max_dim: ALBEDO_DECODE_MAX_DIM };
    Promise.all([
      reg.albedo_url ? loadTextureAsync(reg.albedo_url, true, true, false, albedoOpts).catch(() => null) : Promise.resolve(null),
      reg.normal_url ? loadTextureAsync(reg.normal_url, false, true, false, regionOpts).catch(() => null) : Promise.resolve(null),
      reg.road_mask_url ? loadTextureAsync(reg.road_mask_url, false, true, false, regionOpts).catch(() => null) : Promise.resolve(null),
      regBiomeUrl ? loadTextureAsync(regBiomeUrl, false, true, false, regionOpts).catch(() => null) : Promise.resolve(null),
    ]).then(([regAlbedo, regNormal, regRoad, regBiome]) => {
      if (isDisposed) {
        if (regAlbedo) regAlbedo.dispose();
        if (regNormal) regNormal.dispose();
        if (regRoad) regRoad.dispose();
        if (regBiome) regBiome.dispose();
        return;
      }
      cached.loading = false;
      if (!regAlbedo && !regNormal && !regRoad && !regBiome) {
        cached.failed = true;
        return;
      }
      cached.albedoMap = regAlbedo;
      cached.normalMap = regNormal;
      cached.roadMap = regRoad;
      cached.biomeMap = regBiome;
      if (regAlbedo) trackTex(regAlbedo);
      if (regNormal) trackTex(regNormal);
      if (regRoad) trackTex(regRoad);
      if (regBiome) trackTex(regBiome);
      cached.bytes = estimateEntryBytes(cached);
      regionTexBytes += cached.bytes;
      evictRegionCacheIfNeeded(protectedKeys);
      activeShaderSlotSig = ""; // force shader uniform refresh
    });

    return cached;
  }

  const pendingRegionHeightmaps = new Map();
  let dirtyRefreshTimer = null;
  function scheduleDirtyRefresh() {
    if (dirtyRefreshTimer || isDisposed) return;
    dirtyRefreshTimer = setTimeout(() => {
      dirtyRefreshTimer = null;
      if (isDisposed) return;
      heightSource.version++;
      for (let f = 0; f < 6; f++) markAllNodesDirty(faceRoots[f]);
      refreshAllSurfaceModels();
    }, 280);
  }
  function requestRegionHeightmap(regId) {
    const meta = pendingRegionHeightmaps.get(regId);
    if (!meta || meta.requested || isDisposed) return;
    meta.requested = true;
    loadImageRGBA(meta.url, 2048, { rg16: meta.rg16, encoding: meta.encoding })
      .then((img) => {
        if (!img || isDisposed) return;
        loadedDetailRegions.push({
          ...meta,
          rgba: img.rgba,
          width: img.width,
          height: img.height,
        });
        scheduleDirtyRefresh();
      })
      .catch(() => { /* ignore failed region heightmap */ });
  }

  const allRoadMaskRegions = [];
  const allBiomeSplatRegions = [];
  const focusMaskTextureCache = new Map();
  const MAX_FOCUS_MASK_CACHE = 10;
  let focusMaskAccessCounter = 0;
  let activeRoadMaskSig = "";
  let activeBiomeSplatSig = "";
  let activeRoadMaskKey = null;
  let activeBiomeSplatKey = null;

  function parseMaskRegionList(rawList, targetList, defaultPrefix, urlFields) {
    if (!Array.isArray(rawList) || rawList.length === 0) return;
    for (let i = 0; i < rawList.length; i++) {
      const reg = rawList[i];
      if (!reg || typeof reg !== "object") continue;
      let maskUrl = null;
      for (let f = 0; f < urlFields.length; f++) {
        if (typeof reg[urlFields[f]] === "string" && reg[urlFields[f]].trim()) {
          maskUrl = reg[urlFields[f]].trim();
          break;
        }
      }
      if (!maskUrl) continue;
      const latMin = Number(reg.lat_min !== undefined ? reg.lat_min : reg.lat_south);
      const latMax = Number(reg.lat_max !== undefined ? reg.lat_max : reg.lat_north);
      const lonMin = Number(reg.lon_min !== undefined ? reg.lon_min : reg.lon_west);
      const lonMax = Number(reg.lon_max !== undefined ? reg.lon_max : reg.lon_east);
      if (!Number.isFinite(latMin) || !Number.isFinite(latMax) || !Number.isFinite(lonMin) || !Number.isFinite(lonMax)) {
        continue;
      }
      const loLat = Math.min(latMin, latMax);
      const hiLat = Math.max(latMin, latMax);
      let uvBounds = [loLat, hiLat, lonMin, lonMax];
      if (Array.isArray(reg.uv_bounds) && reg.uv_bounds.length >= 4) {
        const u0 = Number(reg.uv_bounds[0]);
        const u1 = Number(reg.uv_bounds[1]);
        const u2 = Number(reg.uv_bounds[2]);
        const u3 = Number(reg.uv_bounds[3]);
        if (Number.isFinite(u0) && Number.isFinite(u1) && Number.isFinite(u2) && Number.isFinite(u3)) {
          uvBounds = [Math.min(u0, u1), Math.max(u0, u1), u2, u3];
        }
      }
      const spanLat = Math.max(hiLat - loLat, 1e-4);
      const spanLon = Math.max(Math.abs(lonMax - lonMin), 1e-4);
      targetList.push({
        key: String(reg.id || `${defaultPrefix}_${i}`),
        url: maskUrl,
        lat_min: loLat,
        lat_max: hiLat,
        lon_min: lonMin,
        lon_max: lonMax,
        bounds: [loLat, hiLat, lonMin, lonMax],
        uv_bounds: uvBounds,
        feather: Number.isFinite(Number(reg.feather)) ? clamp(Number(reg.feather), 0.01, 0.45) : 0.12,
        priority: Number.isFinite(Number(reg.priority)) ? Number(reg.priority) : 15,
        area: spanLat * spanLon,
        min_alt: Number.isFinite(Number(reg.min_alt)) ? Number(reg.min_alt) : undefined,
        max_alt: Number.isFinite(Number(reg.max_alt)) ? Number(reg.max_alt) : undefined,
      });
    }
  }

  function evictFocusMaskCacheIfNeeded(protectedKey) {
    if (focusMaskTextureCache.size <= MAX_FOCUS_MASK_CACHE) return;
    const candidates = [];
    for (const entry of focusMaskTextureCache.values()) {
      if (entry.key !== protectedKey && !entry.loading) candidates.push(entry);
    }
    candidates.sort((a, b) => a.lastAccess - b.lastAccess);
    while (focusMaskTextureCache.size > MAX_FOCUS_MASK_CACHE && candidates.length > 0) {
      const e = candidates.shift();
      if (e.tex) {
        disposableTexs.delete(e.tex);
        e.tex.dispose();
      }
      focusMaskTextureCache.delete(e.key);
    }
  }

  function sanitizeGrayscaleRoadMaskTexture(tex) {
    if (!tex || !tex.image || typeof document === "undefined") return tex;
    const img = tex.image;
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (w < 2 || h < 2) return tex;
    try {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0, w, h);
      const idata = g.getImageData(0, 0, w, h);
      const d = idata.data;
      // Detect single-channel grayscale SDF masks (R == G == B) so G/B do not leak into river/border channels
      let isGray = true;
      const step = Math.max(4, Math.floor((d.length / 4) / 64) * 4);
      for (let i = 0; i < d.length; i += step) {
        if (Math.abs(d[i] - d[i + 1]) > 2 || Math.abs(d[i] - d[i + 2]) > 2) {
          isGray = false;
          break;
        }
      }
      if (!isGray) return tex;
      // Keep tight centerline road SDF in R channel (soft verge peak ~0.28 so terrain shader
      // clears canopy and adds subtle earthen verge without painting wide pale bands);
      // zero G (river) and B (border) channels.
      for (let i = 0; i < d.length; i += 4) {
        const raw = d[i];
        let roadVal = 0;
        if (raw > 126) {
          const t = clamp((raw - 126) / 30.0, 0.0, 1.0);
          roadVal = Math.round(t * t * (3.0 - 2.0 * t) * 76.0);
        }
        d[i] = roadVal;
        d[i + 1] = 0;
        d[i + 2] = 0;
        d[i + 3] = 255;
      }
      g.putImageData(idata, 0, 0);
      const cleanTex = new T.CanvasTexture(c);
      cleanTex.colorSpace = T.NoColorSpace;
      cleanTex.wrapS = T.ClampToEdgeWrapping;
      cleanTex.wrapT = T.ClampToEdgeWrapping;
      cleanTex.anisotropy = maxAnisotropy;
      cleanTex.needsUpdate = true;
      tex.dispose();
      return cleanTex;
    } catch {
      return tex;
    }
  }

  function requestFocusMaskTexture(reg, kind, onReadyReset) {
    const cacheKey = `${kind}|${reg.key}|${reg.url}`;
    let cached = focusMaskTextureCache.get(cacheKey);
    if (cached) {
      cached.lastAccess = ++focusMaskAccessCounter;
      return cached;
    }
    cached = {
      key: cacheKey,
      tex: null,
      loading: true,
      failed: false,
      lastAccess: ++focusMaskAccessCounter,
    };
    focusMaskTextureCache.set(cacheKey, cached);
    loadTextureAsync(reg.url, false, true, false, { max_dim: TEXTURE_DECODE_MAX_DIM })
      .then((rawTex) => {
        if (isDisposed) {
          if (rawTex) rawTex.dispose();
          return;
        }
        const tex = (kind === "road" && rawTex) ? sanitizeGrayscaleRoadMaskTexture(rawTex) : rawTex;
        cached.loading = false;
        if (!tex) {
          cached.failed = true;
          return;
        }
        cached.tex = tex;
        trackTex(tex);
        evictFocusMaskCacheIfNeeded(cacheKey);
        if (typeof onReadyReset === "function") onReadyReset();
      })
      .catch(() => {
        cached.loading = false;
        cached.failed = true;
      });
    return cached;
  }

  function syncFocusMaskChannel(camLat, camLon, regionList, kind, force = false) {
    if (!terrainMaterial || !terrainMaterial.uniforms || regionList.length === 0) return;
    const u = terrainMaterial.uniforms;
    const isRoad = kind === "road";
    const texU = isRoad ? u.uRoadMaskFocus : u.uBiomeMaskFocus;
    const hasU = isRoad ? u.uHasRoadMaskFocus : u.uHasBiomeMaskFocus;
    const boundsU = isRoad ? u.uRoadMaskBounds : u.uBiomeMaskBounds;
    const featherU = isRoad ? u.uRoadMaskFeather : u.uBiomeMaskFeather;
    if (!texU || !hasU || !boundsU || !featherU) return;

    const selected = selectActiveDetailRegions(camLat, camLon, lastAltitude, regionList, 1);
    const activeReg = selected.length > 0 ? selected[0] : null;
    if (!activeReg) {
      const prevSig = isRoad ? activeRoadMaskSig : activeBiomeSplatSig;
      if (!force && prevSig === "none") return;
      if (isRoad) { activeRoadMaskSig = "none"; activeRoadMaskKey = null; }
      else { activeBiomeSplatSig = "none"; activeBiomeSplatKey = null; }
      hasU.value = 0.0;
      return;
    }

    const cached = requestFocusMaskTexture(activeReg, kind, () => {
      if (isRoad) activeRoadMaskSig = "";
      else activeBiomeSplatSig = "";
    });
    const ready = Boolean(cached.tex);
    const sig = `${activeReg.key}:${ready ? 1 : 0}`;
    const prevSig = isRoad ? activeRoadMaskSig : activeBiomeSplatSig;
    if (!force && sig === prevSig) return;

    if (isRoad) {
      activeRoadMaskSig = sig;
      activeRoadMaskKey = ready ? activeReg.key : null;
    } else {
      activeBiomeSplatSig = sig;
      activeBiomeSplatKey = ready ? activeReg.key : null;
    }

    if (ready) {
      const b = activeReg.uv_bounds || activeReg.bounds;
      texU.value = cached.tex;
      hasU.value = 1.0;
      boundsU.value.set(b[0], b[1], b[2], b[3]);
      featherU.value = activeReg.feather;
    }
  }

  function syncShaderDetailRegions(camLat = NaN, camLon = NaN, dt = 0.0, force = false) {
    if (lastAltitude > 12.0) {
      if (activeSlotEntries.length > 0 || activeShaderSlotSig !== "") {
        activeSlotEntries = [];
        activeShaderSlotSig = "";
        activeRoadMaskSig = "";
        activeBiomeSplatSig = "";
        activeRoadMaskKey = null;
        activeBiomeSplatKey = null;
        if (terrainMaterial && typeof terrainMaterial.userData?.setDetailRegionTextures === "function") {
          terrainMaterial.userData.setDetailRegionTextures([]);
        }
      }
      return;
    }
    if (allShaderRegions.length === 0) return;
    if (!terrainMaterial || typeof terrainMaterial.userData?.setDetailRegionTextures !== "function") return;

    const selected = selectActiveDetailRegions(camLat, camLon, lastAltitude, allShaderRegions, 3);
    const protectedKeys = new Set(selected.map((r) => r.key));
    const prevWeightByKey = new Map();
    for (let i = 0; i < activeSlotEntries.length; i++) {
      prevWeightByKey.set(activeSlotEntries[i].key, activeSlotEntries[i].weight);
    }

    const fadeStep = dt > 0.0 ? (dt / SLOT_FADE_DURATION) : 1.0;
    const nextEntries = [];
    const shaderPayload = [];
    let sigParts = [];

    for (let i = 0; i < selected.length; i++) {
      const reg = selected[i];
      requestRegionHeightmap(reg.key);
      const cached = requestRegionTextures(reg, protectedKeys);
      const isReady = Boolean(cached.albedoMap || cached.normalMap);
      const prevW = prevWeightByKey.get(reg.key) || 0.0;
      const targetW = isReady ? 1.0 : 0.0;
      const nextW = dt > 0.0 ? Math.min(targetW, prevW + fadeStep) : targetW;
      nextEntries.push({ key: reg.key, reg, weight: nextW, ready: isReady });

      if (isReady) {
        shaderPayload.push({
          key: reg.key,
          albedoMap: cached.albedoMap,
          normalMap: cached.normalMap,
          roadMap: cached.roadMap,
          biomeMap: cached.biomeMap,
          bounds: reg.bounds,
          feather: reg.feather,
          priority: reg.priority,
          area: reg.area,
          weight: nextW,
        });
      }
      sigParts.push(`${reg.key}:${isReady ? 1 : 0}:${Math.round(nextW * 20)}`);
    }

    activeSlotEntries = nextEntries;
    const sig = sigParts.join("|");
    const slotsChanged = force || sig !== activeShaderSlotSig;
    if (slotsChanged) {
      activeShaderSlotSig = sig;
      terrainMaterial.userData.setDetailRegionTextures(shaderPayload);
    }
    syncFocusMaskChannel(camLat, camLon, allRoadMaskRegions, "road", force || slotsChanged);
    syncFocusMaskChannel(camLat, camLon, allBiomeSplatRegions, "biome", force || slotsChanged);
  }

  // Kick off async loading of global heightmap, regional high-res heightmaps, and surface GLB models
  const asyncTasks = [];

  if (params.heightmap_url) {
    asyncTasks.push(
      loadImageRGBA(params.heightmap_url, 2048, heightSource)
        .then((img) => {
          if (!img || isDisposed) return;
          heightSource.rgba = img.rgba;
          heightSource.width = img.width;
          heightSource.height = img.height;
          heightSource.ready = true;
          heightSource.version++;
          for (let f = 0; f < 6; f++) markAllNodesDirty(faceRoots[f]);
          refreshAllSurfaceModels();
        })
        .catch(() => { /* keep procedural fallback */ })
    );
  }

  if (Array.isArray(params.detail_regions) && params.detail_regions.length > 0) {
    for (let rIdx = 0; rIdx < params.detail_regions.length; rIdx++) {
      const reg = params.detail_regions[rIdx];
      if (!reg) continue;
      const latMin = Number(reg.lat_min !== undefined ? reg.lat_min : reg.lat_south);
      const latMax = Number(reg.lat_max !== undefined ? reg.lat_max : reg.lat_north);
      const lonMin = Number(reg.lon_min !== undefined ? reg.lon_min : reg.lon_west);
      const lonMax = Number(reg.lon_max !== undefined ? reg.lon_max : reg.lon_east);
      const featherVal = Number.isFinite(Number(reg.feather)) ? Number(reg.feather) : 0.10;
      const priorityVal = Number.isFinite(Number(reg.priority)) ? Number(reg.priority) : 10;
      const isRG16 = Boolean(reg.rg16 === true || String(reg.encoding || "").toLowerCase() === "rg16");

      if (reg.heightmap_url) {
        const regId = String(reg.id || `reg_${rIdx}`);
        const regMeta = {
          id: regId,
          url: reg.heightmap_url,
          encoding: reg.encoding || (isRG16 ? "rg16" : null),
          rg16: isRG16,
          lat_min: latMin,
          lat_max: latMax,
          lon_min: lonMin,
          lon_max: lonMax,
          feather: featherVal,
          priority: priorityVal,
          weight: Number.isFinite(Number(reg.weight)) ? Number(reg.weight) : 1.0,
          elevation_scale: Number.isFinite(Number(reg.elevation_scale)) ? Number(reg.elevation_scale) : 1.0,
          elevation_bias: Number.isFinite(Number(reg.elevation_bias)) ? Number(reg.elevation_bias) : 0.0,
          min_alt: Number.isFinite(Number(reg.min_alt)) ? Number(reg.min_alt) : undefined,
          max_alt: Number.isFinite(Number(reg.max_alt)) ? Number(reg.max_alt) : undefined,
          requested: false,
        };
        pendingRegionHeightmaps.set(regId, regMeta);
        // Eagerly load only the continent-scale plates: they shape terrain that is already on screen
        // at orbital altitude. Micro-region plates (11.5 MB RG16 PNGs, ~2.8 s of main-thread decode
        // each) are invisible until the camera dives in, so they are prefetched during idle instead
        // of blocking the first frames.
        if (priorityVal <= 5) {
          requestRegionHeightmap(regId);
        } else if (priorityVal >= 25) {
          const kick = () => requestRegionHeightmap(regId);
          if (typeof requestIdleCallback === "function") requestIdleCallback(kick, { timeout: 4000 });
          else setTimeout(kick, 1500);
        }
      }

      if ((reg.albedo_url || reg.normal_url || reg.road_mask_url) && Number.isFinite(latMin) && Number.isFinite(latMax) && Number.isFinite(lonMin) && Number.isFinite(lonMax)) {
        const spanLat = Math.max(Math.abs(latMax - latMin), 1e-4);
        const spanLon = Math.max(Math.abs(lonMax - lonMin), 1e-4);
        allShaderRegions.push({
          key: String(reg.id || `reg_${rIdx}`),
          albedo_url: reg.albedo_url || null,
          normal_url: reg.normal_url || null,
          road_mask_url: reg.road_mask_url || null,
          biome_url: reg.biome_url || reg.biome_mask_url || null,
          lat_min: Math.min(latMin, latMax),
          lat_max: Math.max(latMin, latMax),
          lon_min: lonMin,
          lon_max: lonMax,
          bounds: [Math.min(latMin, latMax), Math.max(latMin, latMax), lonMin, lonMax],
          feather: spanLat * spanLon < 250.0 ? Math.max(featherVal, 0.16) : featherVal,
          priority: priorityVal,
          area: spanLat * spanLon,
          min_alt: Number.isFinite(Number(reg.min_alt)) ? Number(reg.min_alt) : undefined,
          max_alt: Number.isFinite(Number(reg.max_alt)) ? Number(reg.max_alt) : undefined,
        });
      }
    }
  }

  parseMaskRegionList(params.road_mask_regions, allRoadMaskRegions, "road_mask", ["url", "road_mask_url", "mask_url"]);
  parseMaskRegionList(params.biome_splat_regions, allBiomeSplatRegions, "biome_splat", ["url", "biome_url", "biome_mask_url", "mask_url"]);

  // Initial shader slot warmup for prioritized regions & focus masks
  if (allShaderRegions.length > 0 || allRoadMaskRegions.length > 0 || allBiomeSplatRegions.length > 0) {
    syncShaderDetailRegions(0.0, 0.0, 1.0, true);
  }

  if (rawSurfaceModels.length > 0) {
    asyncTasks.push(mountSurfaceModelsAsync());
  }
  if (Array.isArray(params.spline_overlays) && params.spline_overlays.length > 0) {
    rebuildSplineOverlays();
  }
  if (Array.isArray(params.instanced_scatter) && params.instanced_scatter.length > 0) {
    asyncTasks.push(mountInstancedScatterAsync());
  }
  if (Array.isArray(params.dynamic_effects) && params.dynamic_effects.length > 0) {
    mountDynamicEffects();
  }
  if (Array.isArray(params.impostor_forests) && params.impostor_forests.length > 0) {
    mountImpostorForests();
  }
  if (Array.isArray(params.radial_megacities) && params.radial_megacities.length > 0) {
    asyncTasks.push(mountRadialMegacitiesAsync());
  }

  if (asyncTasks.length > 0 && params.await_assets === true) {
    await Promise.allSettled(asyncTasks);
  }

  // ---------------------------------------------------------------------------
  // Lifecycle Control & Overlay Visibility Methods
  // ---------------------------------------------------------------------------
  function setOverlayVisibility(layerKey, visible) {
    const key = String(layerKey || "").trim().toLowerCase();
    if (!key) return;
    const vis = Boolean(visible);
    overlayVisibility[key] = vis;

    if (overlayGroups.has(key)) {
      overlayGroups.get(key).visible = vis;
    }
    for (let i = 0; i < placedSurfaceModels.length; i++) {
      const m = placedSurfaceModels[i];
      if (m.layerKey === key) {
        m.mesh.visible = vis && m.currentFade > 0.01;
      }
    }
    if (terrainMaterial?.uniforms) {
      if (key === "borders" && terrainMaterial.uniforms.uShowBorders) {
        terrainMaterial.uniforms.uShowBorders.value = vis ? 1.0 : 0.0;
      }
      if (key === "roads" && terrainMaterial.uniforms.uShowRoads) {
        terrainMaterial.uniforms.uShowRoads.value = vis ? 1.0 : 0.0;
      }
    }
  }

  function normalizeMode(raw) {
    const norm = String(raw || "armillary").trim().toLowerCase();
    if (norm === "lunar_lattice" || norm === "lunar" || norm === "lattice") return "lunar_lattice";
    if (norm === "cyclic_horizon" || norm === "cyclic" || norm === "structural") return "cyclic_horizon";
    if (norm === "unfiltered_planes" || norm === "unfiltered" || norm === "transcendent" || norm === "omniscient") {
      return "unfiltered_planes";
    }
    return "armillary";
  }

  let activeTemporalField = normalizeTemporalFieldConfig(params.temporal_field || null, null);
  let targetObserverFilter = resolveObserverFilterVec("mortal");
  let currentObserverFilter = [...targetObserverFilter];
  let liveWorldTime = 0.0;

  function setTemporalField(projectionOverride) {
    activeTemporalField = normalizeTemporalFieldConfig(params.temporal_field || null, projectionOverride || null);
  }

  function setTemporalSimState({ worldTime = null } = {}) {
    if (worldTime !== null && Number.isFinite(Number(worldTime))) {
      liveWorldTime = Number(worldTime);
    }
  }

  function setObserverPerspective(mode, meta = null) {
    const resolved = normalizeMode(mode);
    targetObserverFilter = resolveObserverFilterVec(resolved);
    currentMode = resolved;
    targetWeights.armillary = resolved === "armillary" ? 1.0 : 0.0;
    targetWeights.lunar_lattice = resolved === "lunar_lattice" ? 1.0 : 0.0;
    targetWeights.cyclic_horizon = resolved === "cyclic_horizon" ? 1.0 : 0.0;
    targetWeights.unfiltered_planes = resolved === "unfiltered_planes" ? 1.0 : 0.0;

    if (cathedralShell && typeof cathedralShell.setObserverPerspective === "function") {
      cathedralShell.setObserverPerspective(resolved, meta);
    }

    if (meta && typeof meta === "object" && meta.immediate === true) {
      weights.armillary = targetWeights.armillary;
      weights.lunar_lattice = targetWeights.lunar_lattice;
      weights.cyclic_horizon = targetWeights.cyclic_horizon;
      weights.unfiltered_planes = targetWeights.unfiltered_planes;
      applyOrreryVisuals();
    }
  }

  function getObserverPerspective() {
    return {
      mode: currentMode,
      weights: { ...weights },
      targetWeights: { ...targetWeights },
      orreryFade: lastOrreryFade,
    };
  }

  function setStratumPeel(val) {
    const num = Number(val);
    currentStratumPeel = Number.isFinite(num) ? clamp(num, 0.0, 1.0) : 0.0;
    sharedUniforms.uStratumPeel.value = currentStratumPeel;
    if (oceanMat) {
      oceanMat.opacity = 0.88 * (1.0 - currentStratumPeel * 0.72);
      oceanMesh.visible = oceanMat.opacity > 0.04;
    }
    if (cloudMat) {
      cloudMat.opacity = 0.42 * (1.0 - currentStratumPeel * 0.9);
      cloudMesh.visible = cloudMat.opacity > 0.005;
    }
    applyOrreryVisuals();
  }

  let extendedSurfaceReady = false;
  function ensureExtendedTerrainMaterial() {
    if (extendedSurfaceReady) return terrainMaterial;
    if (!terrainMaterial || typeof terrainMaterial.userData?.ensureExtendedMaterial !== "function") {
      extendedSurfaceReady = true;
      return terrainMaterial;
    }
    const ext = terrainMaterial.userData.ensureExtendedMaterial();
    if (ext && ext !== terrainMaterial) {
      terrainMaterial = trackMat(ext);
      if (currentDebugMode === "normal") {
        function swapMat(n) {
          if (!n) return;
          if (n.mesh) n.mesh.material = terrainMaterial;
          if (n.children) {
            for (let i = 0; i < 4; i++) swapMat(n.children[i]);
          }
        }
        for (let f = 0; f < 6; f++) swapMat(faceRoots[f]);
      }
    }
    extendedSurfaceReady = true;
    return terrainMaterial;
  }

  function setWPhase(w) {
    const num = Number(w);
    currentWPhase = Number.isFinite(num) ? clamp(num, -1.0, 1.0) : 0.0;
    sharedUniforms.uWPhase.value = currentWPhase;
    if (Math.abs(currentWPhase) > 0.015) ensureExtendedTerrainMaterial();
  }

  function getWPhase() {
    return currentWPhase;
  }

  function setAugurLens(opts = {}) {
    if (!opts || typeof opts !== "object") return;
    if (Array.isArray(opts.dir) && opts.dir.length >= 3) {
      const len = Math.hypot(opts.dir[0], opts.dir[1], opts.dir[2]) || 1;
      augurLensState.dir = [opts.dir[0] / len, opts.dir[1] / len, opts.dir[2] / len];
    }
    if (Number.isFinite(Number(opts.radius))) {
      augurLensState.radius = clamp(Number(opts.radius), 0.08, 0.58);
    }
    if (Number.isFinite(Number(opts.strength))) {
      augurLensState.targetStrength = clamp(Number(opts.strength), 0.0, 1.0);
      if (opts.immediate) augurLensState.strength = augurLensState.targetStrength;
    }
    if (augurLensState.targetStrength > 0.01 || augurLensState.strength > 0.01) {
      ensureExtendedTerrainMaterial();
    }
  }

  function setDimensionShift(opts = {}) {
    if (!opts || typeof opts !== "object") return;
    if (Number.isFinite(Number(opts.shadowIntensity))) {
      dimensionShiftState.targetShadowIntensity = clamp(Number(opts.shadowIntensity), 0.0, 1.0);
      if (opts.immediate) dimensionShiftState.shadowIntensity = dimensionShiftState.targetShadowIntensity;
    }
    if (Number.isFinite(Number(opts.mirrorBlend))) {
      dimensionShiftState.targetMirrorBlend = clamp(Number(opts.mirrorBlend), 0.0, 1.0);
      if (opts.immediate) dimensionShiftState.mirrorBlend = dimensionShiftState.targetMirrorBlend;
    }
    if (Number.isFinite(Number(opts.towerCollapse))) {
      dimensionShiftState.targetTowerCollapse = clamp(Number(opts.towerCollapse), 0.0, 1.0);
      if (opts.immediate) dimensionShiftState.towerCollapse = dimensionShiftState.targetTowerCollapse;
    }
    if (
      dimensionShiftState.targetShadowIntensity > 0.01 ||
      dimensionShiftState.targetMirrorBlend > 0.01
    ) {
      ensureExtendedTerrainMaterial();
    }
  }

  function setTowerCollapse(val, immediate = false) {
    setDimensionShift({ towerCollapse: Number(val) || 0, immediate });
  }

  function setSunAngle(angleRad, elevRad = 0.24) {
    const a = Number(angleRad);
    if (!Number.isFinite(a)) return;
    const e = Number.isFinite(Number(elevRad)) ? clamp(Number(elevRad), -0.6, 0.9) : 0.24;
    const ce = Math.cos(e);
    shadowParamsState.sunAngleSeed = a;
    setSunDirection([ce * Math.sin(a), Math.sin(e), ce * Math.cos(a)], true);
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
      sharedUniforms.uTime.value = simTime;
    }
    if (cathedralShell && typeof cathedralShell.setTimeFlow === "function") {
      cathedralShell.setTimeFlow(velocity, currentTime);
    }
  }

  function setTheme(theme) {
    currentTheme = theme === "dark" ? "dark" : "light";
    sharedUniforms.uThemeDark.value = currentTheme === "dark" ? 1.0 : 0.0;
    if (cathedralShell && typeof cathedralShell.setTheme === "function") {
      cathedralShell.setTheme(currentTheme);
    }
    applyOrreryVisuals();
  }

  function setVisible(visible) {
    root.visible = Boolean(visible);
  }

  function setSunDirection(vec3, immediate = false) {    if (!vec3) {
      targetSunDir.copy(defaultSunDir);
    } else if (Array.isArray(vec3) && vec3.length >= 3) {
      const x = Number(vec3[0]);
      const y = Number(vec3[1]);
      const z = Number(vec3[2]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && Math.hypot(x, y, z) > 1e-5) {
        targetSunDir.set(x, y, z).normalize();
      }
    } else if (typeof vec3 === "object" && Number.isFinite(Number(vec3.x)) && Number.isFinite(Number(vec3.y)) && Number.isFinite(Number(vec3.z))) {
      const len = Math.hypot(Number(vec3.x), Number(vec3.y), Number(vec3.z));
      if (len > 1e-5) {
        targetSunDir.set(Number(vec3.x), Number(vec3.y), Number(vec3.z)).normalize();
      }
    }
    fromSunDir.copy(sunDir);
    if (immediate) {
      sunDir.copy(targetSunDir);
      sharedUniforms.uSunDir.value.copy(sunDir);
      sunTransitionStartMs = -1;
    } else {
      sunTransitionStartMs = typeof performance !== "undefined" ? performance.now() : 0;
    }
  }

  function resolveActiveCamera(passedCamera) {
    if (passedCamera && passedCamera.isCamera) return passedCamera;
    if (passedCamera && passedCamera.camera && passedCamera.camera.isCamera) return passedCamera.camera;
    if (ctx?.camera && ctx.camera.isCamera) return ctx.camera;
    return null;
  }

  const _focusLocalDir = new T.Vector3();

  function update(dt, elapsed, camera, controls) {
    if (isDisposed) return;
    const clampedDt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0.0, dt)) : 0.0;

    // Wall-clock interval between update calls drives the chunk-streaming budget. Using the
    // real interval (not the vsync-clamped dt) means the builder backs off exactly when the
    // machine is already missing frames, and can spend more when the frame is cheap.
    if (typeof performance !== "undefined") {
      const nowMs = performance.now();
      if (buildBudgetLastUpdateMs > 0) {
        const interval = Math.min(120.0, Math.max(1.0, nowMs - buildBudgetLastUpdateMs));
        buildBudgetFrameEmaMs += (interval - buildBudgetFrameEmaMs) * 0.12;
      }
      buildBudgetLastUpdateMs = nowMs;
    }

    if (clampedDt > 0.0) {
      simTime += clampedDt * timeFlowVelocity;
      sharedUniforms.uTime.value = simTime;
    }

    const lerpAlpha = clampedDt > 0.0 ? (1.0 - Math.exp(-clampedDt * 4.5)) : 1.0;
    for (const key of ["armillary", "lunar_lattice", "cyclic_horizon", "unfiltered_planes"]) {
      weights[key] += (targetWeights[key] - weights[key]) * lerpAlpha;
      if (Math.abs(targetWeights[key] - weights[key]) < 0.0005) {
        weights[key] = targetWeights[key];
      }
    }

    // Smoothly slerp/lerp planetary sun direction over wall-clock duration so transitions complete evenly at any framerate
    const sunDot = sunDir.dot(targetSunDir);
    if (sunDot < 0.99999) {
      let u = 1.0;
      if (sunTransitionStartMs >= 0 && typeof performance !== "undefined") {
        u = clamp((performance.now() - sunTransitionStartMs) / SUN_TRANSITION_MS, 0.0, 1.0);
        u = u * u * (3.0 - 2.0 * u);
      }
      if (u >= 0.999) {
        sunDir.copy(targetSunDir);
        sunTransitionStartMs = -1;
      } else if (fromSunDir.dot(targetSunDir) < -0.995) {
        _sunTmp.set(-fromSunDir.z, 0.25, fromSunDir.x).normalize();
        sunDir.copy(fromSunDir).lerp(_sunTmp, u * 0.5).lerp(targetSunDir, u).normalize();
      } else {
        sunDir.copy(fromSunDir).lerp(targetSunDir, u).normalize();
      }
      sharedUniforms.uSunDir.value.copy(sunDir);
    }

    if (clampedDt > 0.0 && rotationSpeed !== 0.0) {
      planetSpinGroup.rotation.y += clampedDt * rotationSpeed * timeFlowVelocity;
    }
    if (cloudMesh && clampedDt > 0.0) {
      cloudMesh.rotation.y += clampedDt * 0.008 * timeFlowVelocity;
    }

    const activeCam = resolveActiveCamera(camera);
    if (activeCam) {
      // Enforce terrain surface clearance so camera never clips below terrain or ocean
      planetSpinGroup.updateWorldMatrix(true, false);
      _invPlanetMat.copy(planetSpinGroup.matrixWorld).invert();
      _camLocalPos.copy(activeCam.position).applyMatrix4(_invPlanetMat);
      const preCamDist = _camLocalPos.length();
      if (preCamDist > radius * 0.5 && preCamDist < radius * 2.2) {
        _camLocalDir.copy(_camLocalPos).divideScalar(preCamDist);
        const { radius: surfR } = sampleElevationAtDir(_camLocalDir.x, _camLocalDir.y, _camLocalDir.z, maxDepth);
        const groundR = oceanEnabled ? Math.max(radius, surfR) : surfR;
        const minSurfaceClearance = Math.max(radius * 0.006, heightScale * 0.12);
        const minCamR = groundR + minSurfaceClearance;
        if (preCamDist < minCamR) {
          _camLocalPos.copy(_camLocalDir).multiplyScalar(minCamR);
          activeCam.position.copy(_camLocalPos).applyMatrix4(planetSpinGroup.matrixWorld);
          activeCam.updateMatrixWorld();
        }
      }

      updateQuadtree(activeCam, controls);
      updateSurfaceModelLOD(clampedDt, activeCam);

      // Smoothly fade & cull instanced scatter and spline overlays by altitude & layer visibility
      for (let i = 0; i < placedInstancedGroups.length; i++) {
        const ig = placedInstancedGroups[i];
        if (overlayVisibility[ig.layerKey] === false) {
          ig.instMesh.visible = false;
          continue;
        }
        const fadeOutStart = Math.max(ig.minAlt, ig.maxAlt * 0.72);
        const fadeOut = 1.0 - smoothstep(fadeOutStart, ig.maxAlt, lastAltitude);
        const fadeIn = ig.minAlt > 0.001
          ? smoothstep(ig.minAlt * 0.85, ig.minAlt * 1.15, lastAltitude)
          : 1.0;
        const alphaFade = clamp(fadeOut * fadeIn, 0.0, 1.0);
        if (alphaFade <= 0.01) {
          ig.instMesh.visible = false;
          continue;
        }
        ig.instMesh.visible = true;
        if (ig.mat) {
          if (alphaFade >= 0.995) {
            ig.mat.transparent = ig.origTransparent;
            ig.mat.depthWrite = ig.origDepthWrite;
            ig.mat.opacity = ig.origOpacity;
          } else {
            ig.mat.transparent = true;
            ig.mat.depthWrite = false;
            ig.mat.opacity = ig.origOpacity * alphaFade;
          }
        }
      }
      const roadCloseT = 1.0 - smoothstep(0.16, 1.35, lastAltitude);
      const roadOrbitFade = 1.0 - smoothstep(0.85, 3.85, lastAltitude);
      roadOverlayUniforms.uRoadWidthScale.value = 0.24 + 0.62 * (1.0 - smoothstep(0.14, 3.4, lastAltitude));
      roadOverlayUniforms.uRoadContrast.value = 0.78 + 0.30 * roadCloseT;
      roadOverlayUniforms.uRoadAltAlpha.value = clamp(0.86 * roadOrbitFade * (0.86 + 0.14 * roadCloseT), 0.0, 0.92);
      const roadNormStr = 0.55 + 0.85 * roadCloseT;
      for (let i = 0; i < placedSplineMeshes.length; i++) {
        const sp = placedSplineMeshes[i];
        const isRoadOverlay = sp.layerKey === "roads";
        const effectiveMaxAlt = isRoadOverlay ? Math.min(sp.maxAlt, 3.9) : sp.maxAlt;
        const vis = overlayVisibility[sp.layerKey] !== false &&
          lastAltitude >= sp.minAlt &&
          lastAltitude <= effectiveMaxAlt &&
          (!isRoadOverlay || roadOverlayUniforms.uRoadAltAlpha.value > 0.01);
        sp.mesh.visible = vis;
        if (vis && isRoadOverlay && sp.mesh.material) {
          sp.mesh.material.transparent = true;
          sp.mesh.material.opacity = 1.0;
          if (sp.mesh.material.normalScale) {
            sp.mesh.material.normalScale.set(roadNormStr, roadNormStr);
          }
        }
      }

      // Low-altitude cloud shell culling (keep drifting cumulus clouds clearly visible across continental & ridge altitudes)
      const cloudAltFade = smoothstep(radius * 0.008, radius * 0.085, lastAltitude);
      if (cloudMat) {
        cloudMat.opacity = 0.58 * cloudAltFade * (1.0 - currentStratumPeel * 0.9);
        cloudMesh.visible = cloudAltFade >= 0.005 && cloudMat.opacity > 0.005;
      } else if (cloudMesh) {
        cloudMesh.visible = cloudAltFade >= 0.005 && currentStratumPeel < 0.98;
      }
    }

    // Animate dynamic effects
    updateDynamicEffects(clampedDt, simTime);

    // Update octahedral impostor forest uniforms & visibility
    if (activeCam && placedImpostorForests.length > 0) {
      if (_impostorRefreshTimer !== null) { clearTimeout(_impostorRefreshTimer); _impostorRefreshTimer = null; }
    for (let i = 0; i < placedImpostorForests.length; i++) {
        const pf = placedImpostorForests[i];
        const vis = overlayVisibility[pf.layerKey] !== false && lastAltitude <= pf.maxAlt * 1.45;
        pf.layer.mesh.visible = vis;
        if (vis) {
          updateImpostorForestUniforms(pf.layer, {
            cameraPos: activeCam.position,
            sunDir,
            altitude: lastAltitude,
            time: simTime,
          });
        }
      }
    }

    // Distance-cull radial megacities smoothly
    if (activeCam && placedRadialMegacities.length > 0) {
      for (let i = 0; i < placedRadialMegacities.length; i++) {
        const mc = placedRadialMegacities[i];
        const dist = _camLocalPos.distanceTo(mc.anchor.position);
        const mcMaxDist = Math.max(mc.maxDist, radius * 2.8);
        const mcBranchW = evaluateAnchorBranchWeight(mc, currentWPhase);
        mc.anchor.visible =
          overlayVisibility[mc.layerKey] !== false &&
          dist >= mc.minDist &&
          dist <= mcMaxDist &&
          mcBranchW > 0.01;
        if (mc.anchor.visible) {
          const effScale = mc.scale * (0.25 + 0.75 * mcBranchW);
          mc.anchor.scale.setScalar(effScale);
          // On-screen angular size drives the instance budget: a 16k-tree carpet and 28k
          // building archetypes are sub-pixel once the island shrinks to a few dozen px,
          // yet still cost millions of triangles plus a full shadow pass. Distance alone
          // is a poor proxy (the island is only ~0.3 world units wide on a radius-10
          // planet), so normalise by the city's own footprint radius instead.
          if (typeof mc.city.setDetailLevel === "function") {
            const worldRadius = (mc.radiusLocal || 640) * effScale;
            const angRad = worldRadius / Math.max(1e-6, dist);
            const detailK = Math.min(1.0, Math.max(0.0, (angRad - 0.05) / 0.25));
            const detail = 0.08 + 0.92 * smoothstep(0.0, 1.0, detailK);
            mc.city.setDetailLevel(detail);
            const ud = mc.city.group.userData;
            ud.detailAngRad = angRad;
            ud.detailLevel = detail;
          }
        }
      }
    }

    // Dynamic 4-slot regional shader scheduler around camera focus
    if (activeCam && (allShaderRegions.length > 0 || allRoadMaskRegions.length > 0 || allBiomeSplatRegions.length > 0)) {
      let focusDir = _camLocalDir;
      if (controls && controls.target && controls.target.lengthSq() > radius * radius * 0.25) {
        _focusLocalDir.copy(controls.target).applyMatrix4(_invPlanetMat);
        if (_focusLocalDir.lengthSq() > 1e-6) {
          _focusLocalDir.normalize();
          focusDir = _focusLocalDir;
        }
      }
      unitDirToLatLon(focusDir.x, focusDir.y, focusDir.z, _llTmp);
      syncShaderDetailRegions(_llTmp.lat, _llTmp.lon, clampedDt, false);
    }

    applyOrreryVisuals();
    if (cathedralShell && typeof cathedralShell.update === "function") {
      cathedralShell.update(clampedDt, simTime, activeCam);
    }

    const obsAlpha = Math.min(1.0, clampedDt * 4.5);
    for (let oi = 0; oi < 4; oi++) {
      currentObserverFilter[oi] += (targetObserverFilter[oi] - currentObserverFilter[oi]) * obsAlpha;
    }
    const dimAlpha = clampedDt > 0.0 ? Math.min(1.0, clampedDt * 6.5) : 1.0;
    augurLensState.strength += (augurLensState.targetStrength - augurLensState.strength) * dimAlpha;
    dimensionShiftState.lensStrength = augurLensState.strength;
    dimensionShiftState.shadowIntensity += (dimensionShiftState.targetShadowIntensity - dimensionShiftState.shadowIntensity) * dimAlpha;
    dimensionShiftState.mirrorBlend += (dimensionShiftState.targetMirrorBlend - dimensionShiftState.mirrorBlend) * dimAlpha;
    dimensionShiftState.towerCollapse += (dimensionShiftState.targetTowerCollapse - dimensionShiftState.towerCollapse) * (clampedDt > 0.0 ? Math.min(1.0, clampedDt * 3.2) : 1.0);
    shadowParamsState.shadowDriftPhase = simTime * 0.18;

    // Wheel (O) -> Axial Pillar (I) edge-on 90-degree tilt on the orrery shell
    if (cathedralShell && cathedralShell.group) {
      cathedralShell.group.rotation.z = dimensionShiftState.towerCollapse * (Math.PI * 0.5);
    }
    if (canopyMesh) {
      const canopyActive = (currentObserverFilter[2] + currentObserverFilter[1] * 0.45 + dimensionShiftState.towerCollapse * 0.9) > 0.015;
      canopyMesh.visible = canopyActive && lastAltitude > radius * 0.25;
      if (canopyActive && canopyMesh.userData?.setTowerDirs && activeTemporalField?.zones?.length && canopyMesh.material.uniforms.uTowerCount.value === 0) {
        canopyMesh.userData.setTowerDirs(collectCanopyAnchorDirs());
      }
    }
    if (singularityMesh) {
      singularityMesh.visible = dimensionShiftState.towerCollapse > 0.02;
    }

    if (shaderMod && typeof shaderMod.updatePlanetShaderUniforms === "function") {
      try {
        shaderMod.updatePlanetShaderUniforms({
          surfaceMat: terrainMaterial,
          surfaceMaterial: terrainMaterial,
          atmoMesh: atmosphereMesh,
          atmosphereMesh,
          cloudMesh,
          spaceBackdrop,
          spaceOpacity: lastSpaceOpacity,
          camera: activeCam,
          elapsed: simTime,
          time: simTime,
          dt: clampedDt,
          altitude: lastAltitude,
          planetRadius: radius,
          radius,
          sunDir,
          sunDirection: sunDir,
          wPhase: currentWPhase,
          stratumPeel: currentStratumPeel,
          theme: currentTheme,
          timeVelocity: timeFlowVelocity,
          worldTime: liveWorldTime,
          temporalField: activeTemporalField,
          observerFilter: currentObserverFilter,
          augurLens: augurLensState,
          dimensionShift: dimensionShiftState,
          shadowParams: shadowParamsState,
          canopyMesh,
          singularityMesh,
        });
      } catch {
        /* non-fatal shader uniform hook guard */
      }
    }
  }

  function getStats() {
    return {
      activeLeaves: activeLeafCount,
      maxActiveDepth: activeMaxDepth,
      maxDepth,
      chunkSegments,
      lastFrameBuilds,
      altitude: lastAltitude,
      orreryFade: lastOrreryFade,
      heightmapReady: heightSource.ready,
      detailRegionsLoaded: loadedDetailRegions.length,
      detailRegionsTotal: allShaderRegions.length,
      detailRegionsCached: regionTextureCache.size,
      detailRegionsCacheMB: Number((regionTexBytes / (1024 * 1024)).toFixed(1)),
      activeSlots: activeSlotEntries.map((s) => s.key),
      slotWeights: activeSlotEntries.map((s) => Number(s.weight.toFixed(3))),
      surfaceModelsPlaced: placedSurfaceModels.length,
      splineOverlaysCount: placedSplineMeshes.length,
      instancedScatterCount: placedInstancedGroups.length,
    };
  }

  function getDebugStats() {
    return {
      ...getStats(),
      depthHistogram: { ..._depthHistogram },
      overlayVisibility: { ...overlayVisibility },
      heightmapEncoding: heightSource.rg16 ? "rg16" : "gray8",
      cloudRadius: lockedCloudRadius,
      atmosphereRadius: lockedAtmosphereRadius,
      roadMaskRegionsTotal: allRoadMaskRegions.length,
      biomeSplatRegionsTotal: allBiomeSplatRegions.length,
      activeRoadMaskKey,
      activeBiomeSplatKey,
      roadWidthScale: Number(roadOverlayUniforms.uRoadWidthScale.value.toFixed(3)),
      roadAltAlpha: Number(roadOverlayUniforms.uRoadAltAlpha.value.toFixed(3)),
      uHasRoadMaskFocus: terrainMaterial?.uniforms?.uHasRoadMaskFocus?.value ?? 0,
      uHasBiomeMaskFocus: terrainMaterial?.uniforms?.uHasBiomeMaskFocus?.value ?? 0,
    };
  }

  function dispose() {
    isDisposed = true;
    if (typeof window !== "undefined" && window.__CDLOD_DEBUG__ === debugHandle) {
      delete window.__CDLOD_DEBUG__;
    }
    if (cathedralShell && typeof cathedralShell.dispose === "function") {
      cathedralShell.dispose();
    }
    for (let f = 0; f < 6; f++) {
      faceRoots[f].disposeSubtree();
    }
    for (const entry of regionTextureCache.values()) {
      if (entry.albedoMap) {
        disposableTexs.delete(entry.albedoMap);
        entry.albedoMap.dispose();
      }
      if (entry.normalMap) {
        disposableTexs.delete(entry.normalMap);
        entry.normalMap.dispose();
      }
      if (entry.roadMap) {
        disposableTexs.delete(entry.roadMap);
        entry.roadMap.dispose();
      }
      if (entry.biomeMap) {
        disposableTexs.delete(entry.biomeMap);
        entry.biomeMap.dispose();
      }
    }
    regionTextureCache.clear();
    regionTexBytes = 0;
    for (const entry of focusMaskTextureCache.values()) {
      if (entry.tex) {
        disposableTexs.delete(entry.tex);
        entry.tex.dispose();
      }
    }
    focusMaskTextureCache.clear();
    buildSplineOverlayMesh._roadTexSet = null;
    _typedArrayPool.vec3.length = 0;
    _typedArrayPool.vec2.length = 0;
    _typedArrayPool.scalar.length = 0;

    for (let i = 0; i < placedImpostorForests.length; i++) {
      if (typeof placedImpostorForests[i].layer?.dispose === "function") {
        placedImpostorForests[i].layer.dispose();
      }
    }
    placedImpostorForests.length = 0;
    for (let i = 0; i < placedRadialMegacities.length; i++) {
      if (typeof placedRadialMegacities[i].city?.dispose === "function") {
        placedRadialMegacities[i].city.dispose();
      }
    }
    placedRadialMegacities.length = 0;

    for (const g of disposableGeos) g.dispose();
    for (const m of disposableMats) m.dispose();
    for (const t of disposableTexs) t.dispose();
    disposableGeos.clear();
    disposableMats.clear();
    disposableTexs.clear();
  }

  function setDebugMode(mode = "normal") {
    const m = String(mode || "normal").toLowerCase();
    currentDebugMode = (m === "lod" || m === "patch_bounds" || m === "height_raw") ? m : "normal";
    const dbgMat = currentDebugMode === "normal" ? terrainMaterial : getDebugChunkMaterial();
    if (dbgMat !== terrainMaterial) {
      dbgMat.uniforms.uDebugMode.value = currentDebugMode === "height_raw" ? 2.0 : 1.0;
    }
    function applyMat(n) {
      if (!n) return;
      if (n.mesh) {
        n.mesh.material = dbgMat;
      }
      if (n.children) {
        for (let i = 0; i < 4; i++) applyMat(n.children[i]);
      }
    }
    for (let f = 0; f < 6; f++) applyMat(faceRoots[f]);
    return currentDebugMode;
  }

  const debugHandle = {
    getDebugStats,
    getStats,
    setDebugMode,
    getDebugMode: () => currentDebugMode,
    setOverlayVisibility,
    setSunDirection,
    setSunAngle,
    setAugurLens,
    setDimensionShift,
    setTowerCollapse,
    getSunDirection: () => [sunDir.x, sunDir.y, sunDir.z],
    setKeyShadow: (texture, matrix, strength = 0.0, mapSize = 2048, worldPerTexel = 0.04, depthRange = 320.0) =>
      terrainMaterial?.userData?.setKeyShadow?.(texture, matrix, strength, mapSize, worldPerTexel, depthRange),
    selectActiveDetailRegions: (lat, lon, alt) =>
      selectActiveDetailRegions(lat, lon, alt, allShaderRegions, 4).map((r) => r.key),
  };
  if (typeof window !== "undefined") {
    window.__CDLOD_DEBUG__ = debugHandle;
  }

  function renderPrePass(renderer, scene, camera) {
    if (isDisposed || !orreryEnabled || !cathedralShell) return;
    if (typeof cathedralShell.renderMirrorPass === "function") {
      cathedralShell.renderMirrorPass(renderer, scene, camera);
    }
  }

  return {
    object3D: root,
    providesGroundSurface: true,
    update,
    renderPrePass,
    dispose,
    getSurfaceHeightAt,
    sampleSurfaceHeightAtXZ,
    getSurfacePointAtLatLon,
    sampleElevationAtDir,
    setOverlayVisibility,
    setObserverPerspective,
    getObserverPerspective,
    setTemporalField,
    setTemporalSimState,
    // Diagnostic: 1 = shelf/depth/liquid, 2 = memory/future/freeze, 3 = bathymetry heat.
    ensureExtendedTerrainMaterial,
    setDebugView: (mode = 0) => {
      const v = Number(mode) || 0;
      if (v > 0.5) ensureExtendedTerrainMaterial();
      const mats = [];
      if (typeof terrainMaterial !== "undefined" && terrainMaterial?.uniforms?.uDebugView) mats.push(terrainMaterial);
      if (typeof oceanMat !== "undefined" && oceanMat?.uniforms?.uDebugView) mats.push(oceanMat);
      for (const m of mats) m.uniforms.uDebugView.value = v;
      return v;
    },
    setStratumPeel,
    setWPhase,
    getWPhase,
    setAugurLens,
    setDimensionShift,
    setTowerCollapse,
    setSunAngle,
    getTowerCollapse: () => dimensionShiftState.towerCollapse,
    setTimeFlow,
    setTheme,
    setVisible,
    setSunDirection,
    getSunDirection: () => sunDir.clone(),
    setKeyShadow: (texture, matrix, strength = 0.0, mapSize = 2048, worldPerTexel = 0.04, depthRange = 320.0) =>
      terrainMaterial?.userData?.setKeyShadow?.(texture, matrix, strength, mapSize, worldPerTexel, depthRange),
    getCathedralFade: () => lastOrreryFade,
    getSpaceOpacity: () => lastSpaceOpacity,
    getStats,
    getDebugStats,
  };
}

/**
 * Alias entry point (`mountBackdrop(context)`) delegating to `createBackdrop(spec, ctx)`.
 */
export async function mountBackdrop(context) {
  const ctx = context && typeof context === "object" ? context : {};
  const spec = ctx.spec || ctx.backdropSpec || { params: ctx.params || {} };
  return createBackdrop(spec, ctx);
}
