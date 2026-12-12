/** Planetary shader fallback textures, region-slot binders, and per-frame uniform updater. */

import * as THREE from "three";
import { TextureAtlasArray } from "../../core/texture_atlas_array.js";
import {
  resolveTemporalAnchor,
  computeAutoMirrorBlend,
} from "../../temporal_field_eval.js";

// ---------------------------------------------------------------------------
// Pre-allocated scratch vectors (zero per-frame GC allocations)
// ---------------------------------------------------------------------------
const _tmpCamPos = new THREE.Vector3();
const _tmpSunDir = new THREE.Vector3();
const _tmpCenter = new THREE.Vector3();

// Maximum virtual tile-relay slots supported in the fragment shader
export const MAX_REGION_SLOTS = 3;

// ---------------------------------------------------------------------------
// Shared 1x1 fallback textures (prevent unbound sampler warnings in WebGL2)
// ---------------------------------------------------------------------------
function _makeSolidTexture(r, g, b, a, colorSpace = THREE.NoColorSpace) {
  const data = new Uint8Array([r, g, b, a]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = colorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export const FALLBACK_ALBEDO_TEX = _makeSolidTexture(148, 138, 122, 255, THREE.SRGBColorSpace);
export const FALLBACK_NORMAL_TEX = _makeSolidTexture(128, 128, 255, 255, THREE.NoColorSpace);
export const FALLBACK_ROUGHNESS_TEX = _makeSolidTexture(200, 200, 200, 255, THREE.NoColorSpace);
export const FALLBACK_BIOME_TEX = _makeSolidTexture(90, 60, 0, 40, THREE.NoColorSpace);
export const FALLBACK_SPLAT_ALBEDO_TEX = _makeSolidTexture(128, 128, 128, 255, THREE.SRGBColorSpace);
export const FALLBACK_SPLAT_RH_TEX = _makeSolidTexture(200, 128, 255, 255, THREE.NoColorSpace);
// Fully-lit depth (unpackRGBAToDepth(1,1,1,1) == 1.0) so the key-shadow lookup is a
// no-op until a real shadow map is bound.
export const FALLBACK_SHADOW_TEX = _makeSolidTexture(255, 255, 255, 255, THREE.NoColorSpace);
export const FALLBACK_MASK_TEX = _makeSolidTexture(0, 0, 0, 0, THREE.NoColorSpace);

function _makeSolidArrayTexture(r, g, b, a, depth = MAX_REGION_SLOTS, colorSpace = THREE.NoColorSpace) {
  const w = 2;
  const h = 2;
  const data = new Uint8Array(w * h * 4 * depth);
  for (let i = 0; i < w * h * depth; i++) {
    const o = i * 4;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = a;
  }
  const tex = new THREE.DataArrayTexture(data, w, h, depth);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export const FALLBACK_REGION_ALBEDO_ARRAY_TEX = _makeSolidArrayTexture(148, 138, 122, 0, MAX_REGION_SLOTS, THREE.SRGBColorSpace);
export const FALLBACK_REGION_NORMAL_ARRAY_TEX = _makeSolidArrayTexture(128, 128, 255, 255, MAX_REGION_SLOTS, THREE.NoColorSpace);

const REGION_ARRAY_DIM = 1024;
const REGION_ARRAY_DEPTH = 6;

function _ensureRegionArrays(uniforms) {
  if (!uniforms._regionArrays) {
    const albedoArr = new TextureAtlasArray({
      width: REGION_ARRAY_DIM,
      height: REGION_ARRAY_DIM,
      depth: REGION_ARRAY_DEPTH,
      srgb: true,
      generateMipmaps: true,
    });
    const normalArr = new TextureAtlasArray({
      width: REGION_ARRAY_DIM,
      height: REGION_ARRAY_DIM,
      depth: REGION_ARRAY_DEPTH,
      srgb: false,
      generateMipmaps: true,
    });
    uniforms._regionArrays = { albedoArr, normalArr };
  }
  return uniforms._regionArrays;
}

export function disposeRegionArrays(uniforms) {
  if (!uniforms || !uniforms._regionArrays) return;
  uniforms._regionArrays.albedoArr.dispose();
  uniforms._regionArrays.normalArr.dispose();
  uniforms._regionArrays = null;
  if (uniforms.uRegionAlbedoArray) uniforms.uRegionAlbedoArray.value = FALLBACK_REGION_ALBEDO_ARRAY_TEX;
  if (uniforms.uRegionNormalArray) uniforms.uRegionNormalArray.value = FALLBACK_REGION_NORMAL_ARRAY_TEX;
}

/**
 * Factory for standard temporal-field & dimensional vec4 uniforms (zero extra samplers).
 * Downstream shader modules can spread these into their ShaderMaterial uniform maps.
 */
export function createTemporalUniforms() {
  return {
    uTemporalGlobal: { value: new THREE.Vector4(0.0, 0.0, 0.0, 0.45) },
    uTemporalPhaseW: { value: new THREE.Vector4(0.0, 0.0, 0.0, 0.0) },
    uObserverFilter: { value: new THREE.Vector4(1.0, 0.0, 0.0, 0.14) },
    uTemporalTuning: { value: new THREE.Vector4(1.0, 1.0, 12.0, 1.0) },
    uTemporalAnchor: { value: new THREE.Vector4(0.0, 0.0, 1.0, 0.0) },
    uTemporalFx2: { value: new THREE.Vector4(1.0, 1.0, 1.0, 1.0) },
    uTemporalCarrier: { value: new THREE.Vector4(36.0, 1.0, 0.0, 0.0) },
    // False-colour diagnostic for the coastal-shelf gate (0 = normal rendering).
    uDebugView: { value: 0.0 },
    uTZoneSphere: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 1, 0, -2)) },
    uTZoneCore: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 1, 0, 0.1)) },
    uTZoneFX: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0.65, 0)) },
    uTZoneCount: { value: 0 },
    uAugurLens: { value: new THREE.Vector4(0, 0, 1, 0.24) },
    uDimensionShift: { value: new THREE.Vector4(0, 0, 0, 0) },
    uShadowParams: { value: new THREE.Vector4(0, 0, 1, 1) },
  };
}

export function _resolveVec3(input, fallbackX, fallbackY, fallbackZ, target = new THREE.Vector3()) {
  if (input && typeof input.isVector3 === "boolean" && input.isVector3) {
    target.copy(input);
  } else if (Array.isArray(input) && input.length >= 3) {
    target.set(Number(input[0]) || 0, Number(input[1]) || 0, Number(input[2]) || 0);
  } else if (input && typeof input === "object" && "x" in input) {
    target.set(Number(input.x) || 0, Number(input.y) || 0, Number(input.z) || 0);
  } else {
    target.set(fallbackX, fallbackY, fallbackZ);
  }
  if (target.lengthSq() < 1e-8) {
    target.set(fallbackX, fallbackY, fallbackZ);
  }
  return target;
}

// Normalize a detail region entry into { albedoMap, normalMap, bounds: [latMin, latMax, lonMin, lonMax], feather, area }
export function _normalizeDetailRegionEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  let latMin;
  let latMax;
  let lonMin;
  let lonMax;
  if (Array.isArray(entry.bounds) && entry.bounds.length >= 4) {
    latMin = Number(entry.bounds[0]);
    latMax = Number(entry.bounds[1]);
    lonMin = Number(entry.bounds[2]);
    lonMax = Number(entry.bounds[3]);
  } else if (entry.bounds && typeof entry.bounds === "object") {
    latMin = Number(entry.bounds.latMin ?? entry.bounds.lat_min ?? entry.bounds.lat_south);
    latMax = Number(entry.bounds.latMax ?? entry.bounds.lat_max ?? entry.bounds.lat_north);
    lonMin = Number(entry.bounds.lonMin ?? entry.bounds.lon_min ?? entry.bounds.lon_west);
    lonMax = Number(entry.bounds.lonMax ?? entry.bounds.lon_max ?? entry.bounds.lon_east);
  } else {
    latMin = Number(entry.latMin ?? entry.lat_min ?? entry.lat_south);
    latMax = Number(entry.latMax ?? entry.lat_max ?? entry.lat_north);
    lonMin = Number(entry.lonMin ?? entry.lon_min ?? entry.lon_west);
    lonMax = Number(entry.lonMax ?? entry.lon_max ?? entry.lon_east);
  }

  if (!Number.isFinite(latMin) || !Number.isFinite(latMax) || !Number.isFinite(lonMin) || !Number.isFinite(lonMax)) {
    return null;
  }
  if (latMax < latMin) {
    const tmp = latMin;
    latMin = latMax;
    latMax = tmp;
  }
  const latSpan = Math.max(latMax - latMin, 1e-4);
  const lonSpan = lonMax >= lonMin ? Math.max(lonMax - lonMin, 1e-4) : (180.0 - lonMin) + (lonMax + 180.0);
  const area = latSpan * lonSpan;

  const albedoMap = entry.albedoMap || entry.albedo || null;
  const normalMap = entry.normalMap || entry.normal || null;
  const roadMap = entry.roadMap || entry.roadMask || null;
  const biomeMap = entry.biomeMap || entry.biomeMask || null;
  if (!albedoMap && !normalMap && !roadMap && !biomeMap) return null;

  const featherRaw = Number(entry.feather);
  const feather = Number.isFinite(featherRaw) ? Math.min(Math.max(featherRaw, 0.01), 0.45) : 0.09;
  const weightRaw = Number(entry.weight);
  const weight = Number.isFinite(weightRaw) ? Math.min(Math.max(weightRaw, 0.0), 1.0) : 1.0;

  return {
    albedoMap,
    normalMap,
    roadMap,
    biomeMap,
    bounds: [latMin, latMax, lonMin, lonMax],
    feather,
    weight,
    area,
  };
}

// Sort largest/coarsest first so smaller/finer regional 4K tiles composite ON TOP
export function _prepareRegionSlots(detailRegionTextures) {
  const normalized = [];
  if (Array.isArray(detailRegionTextures)) {
    for (let i = 0; i < detailRegionTextures.length; i++) {
      const item = _normalizeDetailRegionEntry(detailRegionTextures[i]);
      if (item) normalized.push(item);
    }
  }
  // Larger angular area first; smaller/finer tiles last (highest priority)
  normalized.sort((a, b) => b.area - a.area);
  // If more than MAX_REGION_SLOTS, keep the coarsest base + finest detail slots
  if (normalized.length > MAX_REGION_SLOTS) {
    return normalized.slice(normalized.length - MAX_REGION_SLOTS);
  }
  return normalized;
}

export function _applyRegionSlotsToUniforms(uniforms, detailRegionTextures) {
  if (!uniforms) return;
  const slots = _prepareRegionSlots(detailRegionTextures);
  uniforms.uRegionCount.value = slots.length;
  let focusRoadSlot = null;
  for (let i = slots.length - 1; i >= 0; i--) {
    if (slots[i] && slots[i].roadMap) {
      focusRoadSlot = slots[i];
      break;
    }
  }
  if (uniforms.uRoadMaskFocus) {
    uniforms.uRoadMaskFocus.value = focusRoadSlot ? focusRoadSlot.roadMap : FALLBACK_MASK_TEX;
  }
  if (uniforms.uHasRoadMaskFocus) {
    uniforms.uHasRoadMaskFocus.value = focusRoadSlot ? 1.0 : 0.0;
  }
  if (uniforms.uRoadMaskBounds && focusRoadSlot) {
    uniforms.uRoadMaskBounds.value.set(
      focusRoadSlot.bounds[0], focusRoadSlot.bounds[1],
      focusRoadSlot.bounds[2], focusRoadSlot.bounds[3]
    );
  }
  if (uniforms.uRoadMaskFeather && focusRoadSlot) {
    uniforms.uRoadMaskFeather.value = focusRoadSlot.feather;
  }

  let focusBiomeSlot = null;
  for (let i = slots.length - 1; i >= 0; i--) {
    if (slots[i] && slots[i].biomeMap) {
      focusBiomeSlot = slots[i];
      break;
    }
  }
  if (uniforms.uBiomeMaskFocus) {
    uniforms.uBiomeMaskFocus.value = focusBiomeSlot ? focusBiomeSlot.biomeMap : FALLBACK_MASK_TEX;
  }
  if (uniforms.uHasBiomeMaskFocus) {
    uniforms.uHasBiomeMaskFocus.value = focusBiomeSlot ? 1.0 : 0.0;
  }
  if (uniforms.uBiomeMaskBounds && focusBiomeSlot) {
    uniforms.uBiomeMaskBounds.value.set(
      focusBiomeSlot.bounds[0], focusBiomeSlot.bounds[1],
      focusBiomeSlot.bounds[2], focusBiomeSlot.bounds[3]
    );
  }
  if (uniforms.uBiomeMaskFeather && focusBiomeSlot) {
    uniforms.uBiomeMaskFeather.value = focusBiomeSlot.feather;
  }

  const hasAnyRegionTex = slots.some((s) => s && (s.albedoMap || s.normalMap));
  const arrays = hasAnyRegionTex ? _ensureRegionArrays(uniforms) : uniforms._regionArrays;
  if (uniforms.uRegionAlbedoArray) {
    uniforms.uRegionAlbedoArray.value = arrays ? arrays.albedoArr.texture : FALLBACK_REGION_ALBEDO_ARRAY_TEX;
  }
  if (uniforms.uRegionNormalArray) {
    uniforms.uRegionNormalArray.value = arrays ? arrays.normalArr.texture : FALLBACK_REGION_NORMAL_ARRAY_TEX;
  }

  const boundsArr = uniforms.uRegionBounds?.value;
  const metaArr = uniforms.uRegionMeta?.value;
  for (let i = 0; i < MAX_REGION_SLOTS; i++) {
    const slot = slots[i] || null;
    let albedoLayer = -1.0;
    let normalLayer = -1.0;
    if (slot && arrays) {
      if (slot.albedoMap) {
        const aKey = slot.albedoMap.uuid || `albedo_${i}_${slot.bounds.join(",")}`;
        let idx = arrays.albedoArr.getSlot(aKey);
        if (idx < 0) idx = arrays.albedoArr.uploadLayer(aKey, slot.albedoMap);
        albedoLayer = idx;
      }
      if (slot.normalMap) {
        const nKey = slot.normalMap.uuid || `normal_${i}_${slot.bounds.join(",")}`;
        let idx = arrays.normalArr.getSlot(nKey);
        if (idx < 0) idx = arrays.normalArr.uploadLayer(nKey, slot.normalMap);
        normalLayer = idx;
      }
    }

    if (slot) {
      if (boundsArr && boundsArr[i]) {
        boundsArr[i].set(slot.bounds[0], slot.bounds[1], slot.bounds[2], slot.bounds[3]);
      }
      if (metaArr && metaArr[i]) {
        const wVal = Number.isFinite(Number(slot.weight)) ? Number(slot.weight) : 1.0;
        metaArr[i].set(slot.feather, wVal, albedoLayer, normalLayer);
      }
    } else {
      if (boundsArr && boundsArr[i]) boundsArr[i].set(0, 0, 0, 0);
      if (metaArr && metaArr[i]) metaArr[i].set(0.08, 0.0, -1.0, -1.0);
    }
  }
}

// ---------------------------------------------------------------------------
// Per-Frame Uniform Updater (Zero-Allocation, Backward-Compatible)
// ---------------------------------------------------------------------------
function _syncUniformSet(uniforms, { camPos, camAlt, sunVec, hasSun, timeVal, hasTime, center, radius }) {
  if (!uniforms) return;
  if (uniforms.uCameraPos && uniforms.uCameraPos.value) {
    uniforms.uCameraPos.value.copy(camPos);
  }
  if (uniforms.uCameraAlt) {
    uniforms.uCameraAlt.value = camAlt;
  }
  if (hasSun && uniforms.uSunDir && uniforms.uSunDir.value) {
    uniforms.uSunDir.value.copy(sunVec);
  }
  if (hasTime && uniforms.uTime) {
    uniforms.uTime.value = timeVal;
  }
  if (uniforms.uPlanetCenter && uniforms.uPlanetCenter.value) {
    uniforms.uPlanetCenter.value.copy(center);
  }
  if (Number.isFinite(radius) && radius > 0 && uniforms.uPlanetRadius) {
    uniforms.uPlanetRadius.value = radius;
  }
}

function _clamp01(v) {
  return v < 0.0 ? 0.0 : (v > 1.0 ? 1.0 : v);
}

export function updatePlanetShaderUniforms({
  surfaceMat = null,
  surfaceMaterial = null,
  atmoMesh = null,
  atmosphereMesh = null,
  cloudMesh = null,
  spaceBackdrop = null,
  deepSpaceMesh = null,
  spaceOpacity = null,
  detailRegionTextures = null,
  camera = null,
  sunDir = null,
  sunDirection = null,
  elapsed = null,
  time = null,
  planetRadius = null,
  radius = null,
  temporalField = null,
  temporalFx2 = null,
  observerFilter = null,
  wPhase = null,
  worldTime = null,
  timeVelocity = null,
  augurLens = null,
  dimensionShift = null,
  shadowParams = null,
  canopyMesh = null,
  singularityMesh = null,
} = {}) {
  const sMat = surfaceMat || surfaceMaterial;
  const aMesh = atmoMesh || atmosphereMesh;
  const spMesh = spaceBackdrop || deepSpaceMesh;

  // Resolve planet world-space center
  if (aMesh && typeof aMesh.getWorldPosition === "function") {
    aMesh.getWorldPosition(_tmpCenter);
  } else if (cloudMesh && typeof cloudMesh.getWorldPosition === "function") {
    cloudMesh.getWorldPosition(_tmpCenter);
  } else if (sMat && sMat.uniforms && sMat.uniforms.uPlanetCenter) {
    _tmpCenter.copy(sMat.uniforms.uPlanetCenter.value);
  } else {
    _tmpCenter.set(0, 0, 0);
  }

  // Resolve planet radius
  let r = Number(planetRadius ?? radius);
  if (!Number.isFinite(r) || r <= 0) {
    if (sMat && sMat.uniforms && sMat.uniforms.uPlanetRadius) {
      r = Number(sMat.uniforms.uPlanetRadius.value);
    } else if (aMesh && aMesh.userData && Number.isFinite(aMesh.userData.planetRadius)) {
      r = aMesh.userData.planetRadius;
    } else if (cloudMesh && cloudMesh.userData && Number.isFinite(cloudMesh.userData.planetRadius)) {
      r = cloudMesh.userData.planetRadius;
    } else {
      r = 10.0;
    }
  }

  // Resolve camera world position & radial altitude above planet surface
  if (camera && typeof camera.getWorldPosition === "function") {
    camera.getWorldPosition(_tmpCamPos);
  } else if (camera && camera.position) {
    _tmpCamPos.copy(camera.position);
  } else {
    _tmpCamPos.set(0, 0, r * 3.0);
  }
  const camAlt = Math.max(0.0, _tmpCamPos.distanceTo(_tmpCenter) - r);

  // Resolve optional sun direction
  let hasSun = false;
  const rawSun = sunDir || sunDirection;
  if (rawSun) {
    _resolveVec3(rawSun, 0.66, 0.48, 0.58, _tmpSunDir).normalize();
    hasSun = true;
  }

  const rawTime = elapsed !== null && elapsed !== undefined ? elapsed : time;
  const hasTime = rawTime !== null && rawTime !== undefined && Number.isFinite(Number(rawTime));
  const timeVal = hasTime ? Number(rawTime) : 0.0;

  const payload = {
    camPos: _tmpCamPos,
    camAlt,
    sunVec: _tmpSunDir,
    hasSun,
    timeVal,
    hasTime,
    center: _tmpCenter,
    radius: r,
  };

  if (sMat && sMat.uniforms) {
    _syncUniformSet(sMat.uniforms, payload);
    if (Array.isArray(detailRegionTextures)) {
      _applyRegionSlotsToUniforms(sMat.uniforms, detailRegionTextures);
    }
  }

  if (aMesh) {
    if (aMesh.material && aMesh.material.uniforms) {
      _syncUniformSet(aMesh.material.uniforms, payload);
    }
    if (Array.isArray(aMesh.children)) {
      for (let i = 0; i < aMesh.children.length; i++) {
        const child = aMesh.children[i];
        if (child && child.material && child.material.uniforms && child.material.uniforms !== aMesh.material?.uniforms) {
          _syncUniformSet(child.material.uniforms, payload);
        }
      }
    }
  }

  if (cloudMesh && cloudMesh.material && cloudMesh.material.uniforms) {
    _syncUniformSet(cloudMesh.material.uniforms, payload);
    if (sMat && sMat.uniforms) {
      const cU = cloudMesh.material.uniforms;
      if (cU.uCloudRadius && sMat.uniforms.uCloudRadius) {
        sMat.uniforms.uCloudRadius.value = cU.uCloudRadius.value;
      }
      if (cU.uCloudCoverage && sMat.uniforms.uCloudCoverage) {
        sMat.uniforms.uCloudCoverage.value = cU.uCloudCoverage.value;
      }
      if (cU.uCloudOpacity && sMat.uniforms.uCloudOpacity) {
        sMat.uniforms.uCloudOpacity.value = cloudMesh.visible === false ? 0.0 : cU.uCloudOpacity.value;
      }
    }
  }

  // Pre-resolve temporal anchor, mirror_negative_w flag, carrier freq, tuning & fx2 once per frame
  const hasTemporalField = Boolean(temporalField && typeof temporalField === "object");
  const resolvedAnchor = hasTemporalField ? resolveTemporalAnchor(temporalField) : null;
  const mirrorNegativeW = hasTemporalField
    ? (temporalField.mirrorNegativeW !== undefined
      ? Boolean(temporalField.mirrorNegativeW)
      : (temporalField.mirror_negative_w !== undefined ? Boolean(temporalField.mirror_negative_w) : true))
    : true;
  const carrierFreqRaw = hasTemporalField
    ? Number(temporalField.oceanMemoryCarrierFreq ?? temporalField.ocean_memory_carrier_freq ?? 36.0)
    : 36.0;
  const carrierFreq = Number.isFinite(carrierFreqRaw) ? carrierFreqRaw : 36.0;

  const fx2Src = (temporalFx2 && typeof temporalFx2 === "object")
    ? temporalFx2
    : ((hasTemporalField && temporalField.fx2 && typeof temporalField.fx2 === "object") ? temporalField.fx2 : null);
  const foldSeed = Number.isFinite(Number(fx2Src?.foldSeed ?? fx2Src?.fold_seed ?? temporalField?.fold_seed))
    ? Number(fx2Src?.foldSeed ?? fx2Src?.fold_seed ?? temporalField?.fold_seed)
    : 1.0;
  const abyssGain = Number.isFinite(Number(fx2Src?.abyssGain ?? fx2Src?.abyss_gain ?? temporalField?.abyss_gain))
    ? Number(fx2Src?.abyssGain ?? fx2Src?.abyss_gain ?? temporalField?.abyss_gain)
    : 1.0;
  const oceanParallaxGain = Number.isFinite(Number(fx2Src?.oceanParallaxGain ?? fx2Src?.ocean_parallax_gain ?? temporalField?.ocean_parallax_gain))
    ? Number(fx2Src?.oceanParallaxGain ?? fx2Src?.ocean_parallax_gain ?? temporalField?.ocean_parallax_gain)
    : 1.0;
  const shadowClarity = Number.isFinite(Number(fx2Src?.shadowClarity ?? fx2Src?.shadow_clarity ?? temporalField?.shadow_clarity))
    ? Number(fx2Src?.shadowClarity ?? fx2Src?.shadow_clarity ?? temporalField?.shadow_clarity)
    : 1.0;

  const hasWPhase = wPhase !== null && wPhase !== undefined && Number.isFinite(Number(wPhase));
  const signedWPhase = hasWPhase ? Number(wPhase) : null;

  const _applyTemporalToUniforms = (u) => {
    if (!u || !u.uTemporalGlobal) return;
    if (hasTemporalField) {
      const enabled = temporalField.enabled ? 1.0 : 0.0;
      const wt = (worldTime !== null && worldTime !== undefined && Number.isFinite(Number(worldTime)))
        ? Number(worldTime)
        : u.uTemporalGlobal.value.y;
      const tv = (timeVelocity !== null && timeVelocity !== undefined && Number.isFinite(Number(timeVelocity)))
        ? Number(timeVelocity)
        : 0.0;
      const slopeRaw = Number(temporalField.lonPhaseSlope ?? temporalField.lon_phase_slope ?? 0.45);
      const slope = Number.isFinite(slopeRaw) ? slopeRaw : 0.45;
      u.uTemporalGlobal.value.set(enabled, wt, tv, slope);

      const wp = signedWPhase !== null ? signedWPhase : u.uTemporalPhaseW.value.x;
      const fracRaw = Number(temporalField.fractureIntensity ?? temporalField.fracture_intensity ?? 0.0);
      const frac = Number.isFinite(fracRaw) ? fracRaw : 0.0;
      const lawOv = temporalField.lawOverride || temporalField.law_override || {};
      const lawMode = (lawOv.mode && lawOv.mode !== "none")
        ? Math.max(0.5, Number(lawOv.quantizeHz ?? lawOv.quantize_hz) || 2.0)
        : 0.0;
      const lawStr = (lawOv.mode && lawOv.mode !== "none") ? (Number(lawOv.strength) || 0.0) : 0.0;
      u.uTemporalPhaseW.value.set(wp, frac, lawMode, lawStr);

      const zones = Array.isArray(temporalField.zones) ? temporalField.zones : [];
      const count = Math.min(8, zones.length);
      if (u.uTZoneCount) u.uTZoneCount.value = count;
      let stasisFrozen = Number.isFinite(Number(temporalField.stasisFrozenTime))
        ? Number(temporalField.stasisFrozenTime)
        : null;

      for (let i = 0; i < count; i++) {
        const z = zones[i];
        const d = z.dir || [0, 1, 0];
        const regCode = Number(z.regimeCode ?? 0);
        if (stasisFrozen === null && regCode === 3 && z.frozenTime !== null && z.frozenTime !== undefined && Number.isFinite(Number(z.frozenTime))) {
          stasisFrozen = Number(z.frozenTime);
        }
        if (u.uTZoneSphere && u.uTZoneSphere.value[i]) {
          u.uTZoneSphere.value[i].set(d[0], d[1], d[2], Number(z.cosInner ?? -2));
        }
        if (u.uTZoneCore && u.uTZoneCore.value[i]) {
          u.uTZoneCore.value[i].set(
            Number(z.phaseOffset ?? z.phase_offset ?? 0),
            Number(z.rateScale ?? z.rate_scale ?? 1),
            regCode,
            Number(z.featherCosSpan ?? 0.1)
          );
        }
        if (u.uTZoneFX && u.uTZoneFX.value[i]) {
          u.uTZoneFX.value[i].set(
            Number(z.echoDepth ?? z.params?.echo_depth ?? 0),
            Number(z.prismAmp ?? z.params?.prism_amp ?? 0),
            Number(z.mirageWCenter ?? z.params?.mirage_w ?? (regCode === 4 ? 0.65 : 0)),
            Number(z.instabilityAmp ?? z.params?.instability_amp ?? 0)
          );
        }
      }
      for (let i = count; i < 8; i++) {
        if (u.uTZoneSphere && u.uTZoneSphere.value[i]) u.uTZoneSphere.value[i].set(0, 1, 0, -2);
        if (u.uTZoneCore && u.uTZoneCore.value[i]) u.uTZoneCore.value[i].set(0, 1, 0, 0.1);
        if (u.uTZoneFX && u.uTZoneFX.value[i]) u.uTZoneFX.value[i].set(0, 0, 0.65, 0);
      }

      if (u.uTemporalTuning && u.uTemporalTuning.value) {
        const t = temporalField.tuning || {};
        const oceanGain = Number.isFinite(Number(t.oceanMemoryGain ?? temporalField.ocean_memory_gain))
          ? Number(t.oceanMemoryGain ?? temporalField.ocean_memory_gain)
          : 1.0;
        const mirageGain = Number.isFinite(Number(t.mirageGain ?? temporalField.mirage_gain))
          ? Number(t.mirageGain ?? temporalField.mirage_gain)
          : 1.0;
        const freezeEpoch = stasisFrozen !== null
          ? stasisFrozen
          : (Number.isFinite(Number(t.freezeEpoch ?? temporalField.freeze_epoch))
            ? Number(t.freezeEpoch ?? temporalField.freeze_epoch)
            : 12.0);
        const prismGain = Number.isFinite(Number(t.prismGain ?? temporalField.prism_gain))
          ? Number(t.prismGain ?? temporalField.prism_gain)
          : 1.0;
        u.uTemporalTuning.value.set(oceanGain, mirageGain, freezeEpoch, prismGain);
      }

      if (u.uTemporalAnchor && u.uTemporalAnchor.value && resolvedAnchor) {
        u.uTemporalAnchor.value.set(
          resolvedAnchor.dir[0],
          resolvedAnchor.dir[1],
          resolvedAnchor.dir[2],
          resolvedAnchor.lonRad
        );
      }

      if (u.uTemporalCarrier && u.uTemporalCarrier.value) {
        u.uTemporalCarrier.value.set(
          carrierFreq,
          mirrorNegativeW ? 1.0 : 0.0,
          resolvedAnchor ? resolvedAnchor.latRad : 0.0,
          stasisFrozen !== null ? stasisFrozen : 0.0
        );
      }
    } else if (signedWPhase !== null || (worldTime !== null && worldTime !== undefined && Number.isFinite(Number(worldTime)))) {
      if (worldTime !== null && worldTime !== undefined && Number.isFinite(Number(worldTime))) {
        u.uTemporalGlobal.value.y = Number(worldTime);
      }
      if (timeVelocity !== null && timeVelocity !== undefined && Number.isFinite(Number(timeVelocity))) {
        u.uTemporalGlobal.value.z = Number(timeVelocity);
      }
      if (signedWPhase !== null && u.uTemporalPhaseW) {
        u.uTemporalPhaseW.value.x = signedWPhase;
      }
    }

    if (u.uTemporalFx2 && u.uTemporalFx2.value) {
      u.uTemporalFx2.value.set(foldSeed, abyssGain, oceanParallaxGain, shadowClarity);
    }

    if (Array.isArray(observerFilter) && observerFilter.length >= 4 && u.uObserverFilter) {
      u.uObserverFilter.value.set(
        Number(observerFilter[0]) || 0,
        Number(observerFilter[1]) || 0,
        Number(observerFilter[2]) || 0,
        Number(observerFilter[3]) || 0
      );
    }
  };

  const _applyDimensionShift = (u) => {
    if (!u || !u.uDimensionShift || !u.uDimensionShift.value) return;
    const wpEff = signedWPhase !== null
      ? signedWPhase
      : (u.uTemporalPhaseW && u.uTemporalPhaseW.value ? u.uTemporalPhaseW.value.x : 0.0);
    const autoMirror = computeAutoMirrorBlend(wpEff, mirrorNegativeW);
    if (dimensionShift && typeof dimensionShift === "object") {
      const hasMirrorVal = dimensionShift.mirrorBlend !== null &&
        dimensionShift.mirrorBlend !== undefined &&
        Number.isFinite(Number(dimensionShift.mirrorBlend));
      const mirrorOut = hasMirrorVal ? _clamp01(Number(dimensionShift.mirrorBlend)) : autoMirror;
      u.uDimensionShift.value.set(
        _clamp01(Number(dimensionShift.lensStrength) || 0),
        _clamp01(Number(dimensionShift.shadowIntensity) || 0),
        mirrorOut,
        _clamp01(Number(dimensionShift.towerCollapse) || 0)
      );
    } else if (signedWPhase !== null) {
      u.uDimensionShift.value.z = autoMirror;
    }
  };

  if (sMat && sMat.uniforms) {
    _applyTemporalToUniforms(sMat.uniforms);
    if (augurLens && sMat.uniforms.uAugurLens) {
      const d = augurLens.dir || [0, 0, 1];
      sMat.uniforms.uAugurLens.value.set(
        Number(d[0]) || 0,
        Number(d[1]) || 0,
        Number(d[2]) || 1,
        Number.isFinite(Number(augurLens.radius)) ? Number(augurLens.radius) : 0.24
      );
    }
    _applyDimensionShift(sMat.uniforms);
    if (shadowParams && sMat.uniforms.uShadowParams) {
      const clarityW = Number.isFinite(Number(shadowParams.shadowClarity))
        ? Number(shadowParams.shadowClarity)
        : shadowClarity;
      sMat.uniforms.uShadowParams.value.set(
        Number(shadowParams.sunAngleSeed) || 0,
        Number(shadowParams.shadowDriftPhase) || 0,
        Number(shadowParams.palimpsestDepth) || 1,
        clarityW
      );
    }
  }
  if (aMesh) {
    if (aMesh.material && aMesh.material.uniforms) {
      _applyTemporalToUniforms(aMesh.material.uniforms);
      _applyDimensionShift(aMesh.material.uniforms);
    }
    if (Array.isArray(aMesh.children)) {
      for (let i = 0; i < aMesh.children.length; i++) {
        const child = aMesh.children[i];
        if (child && child.material && child.material.uniforms && child.material.uniforms !== aMesh.material?.uniforms) {
          _applyTemporalToUniforms(child.material.uniforms);
          _applyDimensionShift(child.material.uniforms);
        }
      }
    }
  }
  if (cloudMesh && cloudMesh.material && cloudMesh.material.uniforms) {
    _applyTemporalToUniforms(cloudMesh.material.uniforms);
    _applyDimensionShift(cloudMesh.material.uniforms);
  }
  if (canopyMesh && canopyMesh.material && canopyMesh.material.uniforms) {
    const cu = canopyMesh.material.uniforms;
    _applyTemporalToUniforms(cu);
    if (hasTime && cu.uTime) cu.uTime.value = timeVal;
    if (cu.uCameraPos) cu.uCameraPos.value.copy(_tmpCamPos);
    if (cu.uCameraAlt) cu.uCameraAlt.value = camAlt;
    _applyDimensionShift(cu);
  }
  if (singularityMesh && singularityMesh.material && singularityMesh.material.uniforms) {
    const su = singularityMesh.material.uniforms;
    if (hasTime && su.uTime) su.uTime.value = timeVal;
    if (dimensionShift && su.uTowerCollapse) {
      su.uTowerCollapse.value = Number(dimensionShift.towerCollapse) || 0;
    }
  }

  if (spMesh && spMesh.material && spMesh.material.uniforms) {
    if (hasTime && spMesh.material.uniforms.uTime) {
      spMesh.material.uniforms.uTime.value = timeVal;
    }
    if (spaceOpacity !== null && spaceOpacity !== undefined && Number.isFinite(Number(spaceOpacity)) && spMesh.material.uniforms.uOpacity) {
      spMesh.material.uniforms.uOpacity.value = Math.min(Math.max(Number(spaceOpacity), 0.0), 1.0);
    }
  }
}
