/**
 * WorldSandbox V3 — Cinema-Grade Planetary Surface, Atmosphere, Cloud & Deep Space Shaders
 *
 * Physically-based procedural + multi-region 4K virtual tile-relay shaders for
 * cube-sphere CDLOD terrain rendering in Three.js 0.170.0 (WebGL2).
 * Zero hardcoded IP, lore, or world-specific names.
 *
 * Exports:
 *   - createPlanetSurfaceMaterial(options)
 *   - createAtmosphereShell({ planetRadius, atmosphereRadius, sunDir })
 *   - createCloudShell({ planetRadius, cloudRadius, sunDir, cloudCoverage, cloudOpacity })
 *   - createDeepSpaceBackdrop({ radius, starCount, opacity })
 *   - updatePlanetShaderUniforms({ surfaceMat, atmoMesh, cloudMesh, spaceBackdrop, camera, sunDir, elapsed, planetRadius })
 */

import * as THREE from "three";

// ---------------------------------------------------------------------------
// Pre-allocated scratch vectors (zero per-frame GC allocations)
// ---------------------------------------------------------------------------
const _tmpCamPos = new THREE.Vector3();
const _tmpSunDir = new THREE.Vector3();
const _tmpCenter = new THREE.Vector3();

// Maximum virtual tile-relay slots supported in the fragment shader
const MAX_REGION_SLOTS = 3;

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

const FALLBACK_ALBEDO_TEX = _makeSolidTexture(148, 138, 122, 255, THREE.SRGBColorSpace);
const FALLBACK_NORMAL_TEX = _makeSolidTexture(128, 128, 255, 255, THREE.NoColorSpace);
const FALLBACK_ROUGHNESS_TEX = _makeSolidTexture(200, 200, 200, 255, THREE.NoColorSpace);
const FALLBACK_BIOME_TEX = _makeSolidTexture(90, 60, 0, 40, THREE.NoColorSpace);
const FALLBACK_SPLAT_ALBEDO_TEX = _makeSolidTexture(128, 128, 128, 255, THREE.SRGBColorSpace);
const FALLBACK_SPLAT_RH_TEX = _makeSolidTexture(200, 128, 255, 255, THREE.NoColorSpace);
const FALLBACK_MASK_TEX = _makeSolidTexture(0, 0, 0, 0, THREE.NoColorSpace);

function _resolveVec3(input, fallbackX, fallbackY, fallbackZ, target = new THREE.Vector3()) {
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
function _normalizeDetailRegionEntry(entry) {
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
  if (!albedoMap && !normalMap && !roadMap) return null;

  const featherRaw = Number(entry.feather);
  const feather = Number.isFinite(featherRaw) ? Math.min(Math.max(featherRaw, 0.01), 0.45) : 0.09;
  const weightRaw = Number(entry.weight);
  const weight = Number.isFinite(weightRaw) ? Math.min(Math.max(weightRaw, 0.0), 1.0) : 1.0;

  return {
    albedoMap,
    normalMap,
    roadMap,
    bounds: [latMin, latMax, lonMin, lonMax],
    feather,
    weight,
    area,
  };
}

// Sort largest/coarsest first so smaller/finer regional 4K tiles composite ON TOP
function _prepareRegionSlots(detailRegionTextures) {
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

function _applyRegionSlotsToUniforms(uniforms, detailRegionTextures) {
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

  for (let i = 0; i < MAX_REGION_SLOTS; i++) {
    const slot = slots[i] || null;
    uniforms[`uRegionAlbedo${i}`].value = slot && slot.albedoMap ? slot.albedoMap : FALLBACK_ALBEDO_TEX;
    uniforms[`uRegionNormal${i}`].value = slot && slot.normalMap ? slot.normalMap : FALLBACK_NORMAL_TEX;
    uniforms[`uRegionHasAlbedo${i}`].value = slot && slot.albedoMap ? 1.0 : 0.0;
    uniforms[`uRegionHasNormal${i}`].value = slot && slot.normalMap ? 1.0 : 0.0;

    if (slot) {
      uniforms[`uRegionBounds${i}`].value.set(
        slot.bounds[0],
        slot.bounds[1],
        slot.bounds[2],
        slot.bounds[3]
      );
      uniforms[`uRegionFeather${i}`].value = slot.feather;
      if (uniforms[`uRegionWeight${i}`]) {
        uniforms[`uRegionWeight${i}`].value = Number.isFinite(Number(slot.weight)) ? Number(slot.weight) : 1.0;
      }
    } else {
      uniforms[`uRegionBounds${i}`].value.set(0, 0, 0, 0);
      uniforms[`uRegionFeather${i}`].value = 0.08;
      if (uniforms[`uRegionWeight${i}`]) uniforms[`uRegionWeight${i}`].value = 0.0;
    }
  }
}

// ---------------------------------------------------------------------------
// Shared GLSL Library: Analytic-Derivative 3D Noise, FBM & Atmospheric Helpers
// ---------------------------------------------------------------------------
const GLSL_NOISE_LIB = /* glsl */ `
float psHash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

// 3D value noise with exact analytic derivatives: returns vec4(value, dNdx, dNdy, dNdz)
vec4 psNoise3DGrad(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);

  // Quintic Hermite interpolation and its derivative
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

  float a = psHash13(i + vec3(0.0, 0.0, 0.0));
  float b = psHash13(i + vec3(1.0, 0.0, 0.0));
  float c = psHash13(i + vec3(0.0, 1.0, 0.0));
  float d = psHash13(i + vec3(1.0, 1.0, 0.0));
  float e = psHash13(i + vec3(0.0, 0.0, 1.0));
  float f1 = psHash13(i + vec3(1.0, 0.0, 1.0));
  float g = psHash13(i + vec3(0.0, 1.0, 1.0));
  float h = psHash13(i + vec3(1.0, 1.0, 1.0));

  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = e - a;
  float k4 = a - b - c + d;
  float k5 = a - c - e + g;
  float k6 = a - b - e + f1;
  float k7 = -a + b + c - d + e - f1 - g + h;

  float val = k0 + k1 * u.x + k2 * u.y + k3 * u.z +
              k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x +
              k7 * u.x * u.y * u.z;

  vec3 grad = du * vec3(
    k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
    k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
    k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y
  );

  return vec4(val, grad);
}

// Fast scalar 3D noise (no derivatives)
float psNoise3D(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  vec3 u = f * f * (3.0 - 2.0 * f);

  float a = psHash13(i + vec3(0.0, 0.0, 0.0));
  float b = psHash13(i + vec3(1.0, 0.0, 0.0));
  float c = psHash13(i + vec3(0.0, 1.0, 0.0));
  float d = psHash13(i + vec3(1.0, 1.0, 0.0));
  float e = psHash13(i + vec3(0.0, 0.0, 1.0));
  float f1 = psHash13(i + vec3(1.0, 0.0, 1.0));
  float g = psHash13(i + vec3(0.0, 1.0, 1.0));
  float h = psHash13(i + vec3(1.0, 1.0, 1.0));

  float x0 = mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  float x1 = mix(mix(e, f1, u.x), mix(g, h, u.x), u.y);
  return mix(x0, x1, u.z);
}

// Orthonormal rotation matrix to break octave axis alignment
const mat3 PS_OCTAVE_MAT = mat3(
   0.00,  0.80,  0.60,
  -0.80,  0.36, -0.48,
  -0.60, -0.48,  0.64
);

const mat3 PS_OCTAVE_MAT_T = mat3(
   0.00, -0.80, -0.60,
   0.80,  0.36, -0.48,
   0.60, -0.48,  0.64
);

// 4-octave 3D FBM returning vec4(value, grad.xyz) in world-space derivatives
vec4 psFbm3DGrad(vec3 p) {
  float value = 0.0;
  vec3 grad = vec3(0.0);
  float amp = 0.5;
  float freq = 1.0;
  mat3 m = mat3(1.0);

  for (int i = 0; i < 4; i++) {
    vec4 n = psNoise3DGrad(p);
    value += amp * n.x;
    grad += amp * freq * (m * n.yzw);
    p = PS_OCTAVE_MAT * p * 2.04 + vec3(13.7, 29.1, 7.3);
    m = m * PS_OCTAVE_MAT_T;
    freq *= 2.04;
    amp *= 0.5;
  }
  return vec4(value, grad);
}

// 3-octave ridged FBM with analytic derivatives for crisp fractured cliff relief
vec4 psRidgedFbm3DGrad(vec3 p) {
  float value = 0.0;
  vec3 grad = vec3(0.0);
  float amp = 0.55;
  float freq = 1.0;
  float weight = 1.0;
  mat3 m = mat3(1.0);

  for (int i = 0; i < 3; i++) {
    vec4 n = psNoise3DGrad(p);
    float centered = n.x * 2.0 - 1.0;
    float s = sign(centered);
    float ridge = 1.0 - abs(centered);
    float ridgeSq = ridge * ridge;
    vec3 ridgeGrad = -4.0 * ridge * s * n.yzw;

    value += amp * ridgeSq * weight;
    grad += amp * freq * weight * (m * ridgeGrad);
    weight = clamp(ridgeSq * 1.45, 0.2, 1.0);

    p = PS_OCTAVE_MAT * p * 2.13 + vec3(5.2, 17.4, 23.9);
    m = m * PS_OCTAVE_MAT_T;
    freq *= 2.13;
    amp *= 0.48;
  }
  return vec4(value, grad);
}

// Fast scalar 3-octave ridged FBM (for directional sun-side ridge self-shadowing)
float psRidgedFbm3D(vec3 p) {
  float value = 0.0;
  float amp = 0.55;
  float weight = 1.0;
  for (int i = 0; i < 3; i++) {
    float n = psNoise3D(p) * 2.0 - 1.0;
    float ridge = 1.0 - abs(n);
    float ridgeSq = ridge * ridge;
    value += amp * ridgeSq * weight;
    weight = clamp(ridgeSq * 1.45, 0.2, 1.0);
    p = PS_OCTAVE_MAT * p * 2.13 + vec3(5.2, 17.4, 23.9);
    amp *= 0.48;
  }
  return value;
}

// 2D value noise with analytic derivatives for triplanar detail planes
vec3 psNoise2DGrad(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

  float a = psHash13(vec3(i + vec2(0.0, 0.0), 1.7));
  float b = psHash13(vec3(i + vec2(1.0, 0.0), 1.7));
  float c = psHash13(vec3(i + vec2(0.0, 1.0), 1.7));
  float d = psHash13(vec3(i + vec2(1.0, 1.0), 1.7));

  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = a - b - c + d;

  float val = k0 + k1 * u.x + k2 * u.y + k3 * u.x * u.y;
  vec2 grad = du * vec2(k1 + k3 * u.y, k2 + k3 * u.x);
  return vec3(val, grad);
}

// Ray-sphere intersection: returns vec2(tNear, tFar); tNear > tFar means miss
vec2 psRaySphere(vec3 ro, vec3 rd, vec3 center, float radius) {
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) {
    return vec2(1e20, -1e20);
  }
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

// Rayleigh & Henyey-Greenstein Mie phase functions
float psRayleighPhase(float cosTheta) {
  return 0.05968310365 * (1.0 + cosTheta * cosTheta);
}

float psMiePhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return 0.07957747154 * ((1.0 - g2) / pow(denom, 1.5));
}

// Lightweight projected cloud-deck shadow density aligned with the volumetric cloud layer
float psSampleCloudShadow(vec3 dir, float t, float coverage) {
  float lat = dir.y;
  float zonalShear = sin(lat * 4.71239) * 0.22;
  float driftAngle = t * (0.008 + 0.0055 * cos(lat * 3.14159)) + zonalShear;
  float cs = cos(driftAngle);
  float sn = sin(driftAngle);
  vec3 p = vec3(dir.x * cs - dir.z * sn, dir.y, dir.x * sn + dir.z * cs);

  // Single-octave synoptic swirl warp (matches cloudFbm fundamental frequency at 1/5th cost)
  vec3 warp = vec3(
    psNoise3D(p * 2.5 + vec3(1.4, 2.8, 0.7)),
    psNoise3D(p * 2.5 + vec3(6.1, 0.9, 4.3)),
    psNoise3D(p * 2.5 + vec3(3.2, 5.4, 8.1))
  ) - 0.5;

  vec3 windStretch = vec3(p.x * 1.15, p.y * 1.55, p.z * 1.15);
  vec3 warped = windStretch * 3.1 + warp * 1.05;

  // Soft 2-octave shadow density (naturally blurs penumbra like real atmospheric cloud shadows)
  float n0 = psNoise3D(warped);
  float n1 = psNoise3D(PS_OCTAVE_MAT * warped * 2.08 + vec3(9.2, 13.7, 5.1));
  float beltMod = 0.94 + 0.12 * cos(lat * 5.2) + 0.07 * sin(lat * 9.4);
  float raw = (n0 * 0.67 + n1 * 0.33) * beltMod;

  float threshold = 0.72 - clamp(coverage, 0.15, 0.85) * 0.44;
  return smoothstep(threshold - 0.095, threshold + 0.155, raw);
}
`;

// ---------------------------------------------------------------------------
// 1. Planetary Surface Material (4K Multi-Region Tile Relay + Cinema PBR)
// ---------------------------------------------------------------------------
const SURFACE_VERTEX_SHADER = /* glsl */ `
attribute float aElevNorm;

uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uMaxElevation;
uniform float uUseElevAttr;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSphereDir;
varying float vElevNorm;
varying vec2 vUv;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);

  vec3 relPos = worldPosition.xyz - uPlanetCenter;
  float radialDist = length(relPos);
  vSphereDir = radialDist > 1e-5 ? (relPos / radialDist) : vec3(0.0, 1.0, 0.0);

  float radialElev = clamp((radialDist - uPlanetRadius) / max(uMaxElevation, 1e-4), 0.0, 1.0);
  vElevNorm = mix(radialElev, aElevNorm, uUseElevAttr);
  vUv = uv;

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;


const GLSL_TEMPORAL_FIELD_LIB = /* glsl */ `
uniform vec4 uTemporalGlobal;   // (enabled, worldTime, timeVelocity, lonPhaseSlope)
uniform vec4 uTemporalPhaseW;   // (wPhase, fractureIntensity, lawModeCode, lawStrength)
uniform vec4 uObserverFilter;   // (mortalWeight, liminalWeight, unfilteredWeight, memoryReveal)
uniform vec4 uTemporalTuning;   // (oceanMemoryGain, mirageGain, freezeEpoch, prismGain)
uniform vec4 uAugurLens;        // (dirX, dirY, dirZ, angularRadiusRad)
uniform vec4 uDimensionShift;   // (lensStrength, shadowIntensity, mirrorBlend, towerCollapse)
uniform vec4 uShadowParams;     // (sunAngleSeed, shadowDriftPhase, palimpsestDepth, reserved)
uniform vec4 uTZoneSphere[8];   // (dir.x, dir.y, dir.z, cosInner)
uniform vec4 uTZoneCore[8];     // (phaseOffset, rateScale, regimeCode, featherCosSpan)
uniform vec4 uTZoneFX[8];       // (echoDepth, prismAmp, mirageWCenter, instabilityAmp)
uniform int uTZoneCount;

struct TemporalFieldSample {
  float localRate;
  float phaseOffset;
  float regimeCode;
  float zoneWeight;
  float echoDepth;
  float prismAmp;
  float mirageVis;
  float instability;
  float freezeWeight;
  float effectiveTime;
};

TemporalFieldSample evalTemporalField(vec3 dir, float baseTime) {
  TemporalFieldSample s;
  s.localRate = 1.0;
  s.phaseOffset = 0.0;
  s.regimeCode = 0.0;
  s.zoneWeight = 0.0;
  s.echoDepth = 0.0;
  s.prismAmp = 0.0;
  s.mirageVis = 0.0;
  s.instability = 0.0;
  s.freezeWeight = 0.0;
  s.effectiveTime = baseTime;

  if (uTemporalGlobal.x < 0.5) {
    return s;
  }

  float lonRad = atan(dir.z, dir.x);
  s.phaseOffset = (lonRad / 3.14159265) * uTemporalGlobal.w;

  float domW = 0.0;
  vec4 domCore = vec4(0.0, 1.0, 0.0, 0.1);
  vec4 domFX = vec4(0.0);

  for (int i = 0; i < 8; i++) {
    if (i >= uTZoneCount) break;
    vec4 sp = uTZoneSphere[i];
    vec4 co = uTZoneCore[i];
    vec4 fx = uTZoneFX[i];
    float d = dot(dir, sp.xyz);
    float w = smoothstep(sp.w - max(co.w, 0.005), sp.w, d);
    if (w > domW) {
      domW = w;
      domCore = co;
      domFX = fx;
    }
  }

  if (domW > 0.005) {
    s.zoneWeight = domW;
    s.localRate = mix(1.0, domCore.y, domW);
    s.phaseOffset += domCore.x * domW;
    s.regimeCode = domCore.z;
    s.echoDepth = domFX.x * domW;
    s.prismAmp = domFX.y * domW;
    s.instability = domFX.w * domW;

    if (abs(domCore.z - 3.0) < 0.4) {
      s.freezeWeight = domW;
    }
    if (abs(domCore.z - 4.0) < 0.4) {
      float dw = (uTemporalPhaseW.x - domFX.z) / 0.28;
      float wAlign = exp(-(dw * dw));
      float obsRev = clamp(0.85 * uObserverFilter.z + 0.35 * uObserverFilter.y, 0.0, 1.0);
      s.mirageVis = max(wAlign, obsRev) * domW * max(uTemporalTuning.y, 0.0);
    }
  }

  float tEff = mix(baseTime * s.localRate, uTemporalTuning.z, s.freezeWeight);
  // Quantized law override (mechanical tick cadence)
  if (uTemporalPhaseW.z > 0.5 && uTemporalPhaseW.w > 0.01) {
    float hz = max(uTemporalPhaseW.z, 0.5);
    float qTime = floor(tEff * hz) / hz;
    tEff = mix(tEff, qTime, clamp(uTemporalPhaseW.w, 0.0, 1.0));
  }
  s.effectiveTime = tEff;
  return s;
}
`;

const SURFACE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uAlbedoMap;
uniform sampler2D uNormalMap;
uniform sampler2D uRoughnessMap;
uniform sampler2D uBiomeMaskMap;

uniform float uHasAlbedoMap;
uniform float uHasNormalMap;
uniform float uHasRoughnessMap;
uniform float uHasBiomeMaskMap;

// Multi-Region 4K Albedo & Normal Virtual Tile Relay (4 priority-sorted slots)
uniform sampler2D uRegionAlbedo0;
uniform sampler2D uRegionAlbedo1;
uniform sampler2D uRegionAlbedo2;

uniform sampler2D uRegionNormal0;
uniform sampler2D uRegionNormal1;
uniform sampler2D uRegionNormal2;

uniform vec4 uRegionBounds0; // vec4(latMin, latMax, lonMin, lonMax) in degrees
uniform vec4 uRegionBounds1;
uniform vec4 uRegionBounds2;
uniform vec4 uRegionBounds3;

uniform float uRegionFeather0;
uniform float uRegionFeather1;
uniform float uRegionFeather2;
uniform float uRegionFeather3;

uniform float uRegionWeight0;
uniform float uRegionWeight1;
uniform float uRegionWeight2;

uniform float uRegionHasAlbedo0;
uniform float uRegionHasAlbedo1;
uniform float uRegionHasAlbedo2;
uniform float uRegionHasAlbedo3;

uniform float uRegionHasNormal0;
uniform float uRegionHasNormal1;
uniform float uRegionHasNormal2;
uniform float uRegionHasNormal3;

uniform float uRegionCount;

uniform vec3 uSunDir;
uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uAtmosphereRadius;
uniform float uSeaLevel;
uniform float uMaxElevation;
uniform float uDetailScale;
uniform float uTime;
uniform vec3 uCameraPos;
uniform float uCameraAlt;
uniform float uAerialHazeStrength;
uniform float uCloudRadius;
uniform float uCloudCoverage;
uniform float uCloudOpacity;

// 4x4 Seamless PBR Splat Atlas + Border & Road Masks + Layer Toggles
uniform sampler2D uSplatAlbedoAtlas;
uniform sampler2D uSplatNormalAtlas;
uniform sampler2D uSplatRoughHeightAtlas;
uniform float uHasSplatAtlas;

uniform sampler2D uBorderMaskMap;
uniform float uHasBorderMask;
uniform float uShowBorders;
uniform float uShowRoads;
uniform float uShowClouds;

uniform sampler2D uRoadMaskFocus;
uniform float uHasRoadMaskFocus;
uniform vec4 uRoadMaskBounds;
uniform float uRoadMaskFeather;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSphereDir;
varying float vElevNorm;
varying vec2 vUv;

${GLSL_NOISE_LIB}
${GLSL_TEMPORAL_FIELD_LIB}

// Evaluate regional UV & C2 quintic Hermite feather weight for a bounding box (latMin, latMax, lonMin, lonMax)
// Enforces a generous border feather (>= 0.24) so nested detail tiles blend invisibly into base terrain.
// Returns vec3(u, v, weight); weight == 0.0 when outside bounds.
vec3 evalRegionUVWeight(float latDeg, float lonDeg, vec3 sphereDir, vec4 bounds, float feather) {
  float latMin = bounds.x;
  float latMax = bounds.y;
  float lonMin = bounds.z;
  float lonMax = bounds.w;
  if (latMax <= latMin + 1e-4) {
    return vec3(0.0);
  }
  if (latDeg < latMin || latDeg > latMax) {
    return vec3(0.0);
  }

  float ru = 0.0;
  if (lonMax > lonMin) {
    if (lonDeg < lonMin || lonDeg > lonMax) {
      return vec3(0.0);
    }
    ru = (lonDeg - lonMin) / (lonMax - lonMin);
  } else {
    float span = (180.0 - lonMin) + (lonMax + 180.0);
    if (span <= 1e-4) return vec3(0.0);
    if (lonDeg >= lonMin) {
      ru = (lonDeg - lonMin) / span;
    } else if (lonDeg <= lonMax) {
      ru = ((180.0 - lonMin) + (lonDeg + 180.0)) / span;
    } else {
      return vec3(0.0);
    }
  }

  // Three.js flipY=true: v=1.0 is North (latMax), v=0.0 is South (latMin)
  float rv = (latDeg - latMin) / (latMax - latMin);

  float polarBoost = smoothstep(55.0, 78.0, abs(latDeg)) * 0.14;
  float f = clamp(max(feather, 0.28) + polarBoost, 0.28, 0.49);
  float dx = min(ru, 1.0 - ru);
  float dy = min(rv, 1.0 - rv);
  // Inward-only noise modulation guarantees strictly 0.0 at ru/rv == 0 or 1 (zero step seam)
  float edgeNoise = psNoise3D(sphereDir * 16.0 + vec3(3.1, 7.4, 2.2)) * 0.06;
  float wx = clamp(max(0.0, dx - edgeNoise * smoothstep(0.0, 0.08, dx)) / f, 0.0, 1.0);
  float wy = clamp(max(0.0, dy - edgeNoise * smoothstep(0.0, 0.08, dy)) / f, 0.0, 1.0);
  float qx = wx * wx * wx * (wx * (wx * 6.0 - 15.0) + 10.0);
  float qy = wy * wy * wy * (wy * (wy * 6.0 - 15.0) + 10.0);
  float rawW = qx * qy;

  // Perturb regional blend edge with multi-frequency 3D noise to eliminate circular/oval feather rings
  float edgeBand = smoothstep(0.08, 0.34, rawW) * (1.0 - smoothstep(0.68, 0.96, rawW));
  float nLow = psNoise3D(sphereDir * 28.0 + vec3(3.1, 7.4, 1.9)) - 0.5;
  float nMid = psNoise3D(sphereDir * 78.0 + vec3(11.3, 2.8, 6.5)) - 0.5;
  float nHigh = psNoise3D(sphereDir * 190.0 + vec3(5.7, 14.2, 9.1)) - 0.5;
  float edgeJitter = (nLow * 0.55 + nMid * 0.30 + nHigh * 0.15) * 0.45 * edgeBand;
  float w = clamp(rawW + edgeJitter, 0.0, 1.0);
  w = w * w * (3.0 - 2.0 * w);

  return vec3(clamp(ru, 0.0005, 0.9995), clamp(rv, 0.0005, 0.9995), w);
}

// Soft luminance & chroma harmonization near regional tile borders to eliminate any tonal seam
vec3 blendRegionAlbedo(vec3 baseCol, vec3 tileCol, float w) {
  float baseLuma = dot(baseCol, vec3(0.2126, 0.7152, 0.0722));
  float tileLuma = dot(tileCol, vec3(0.2126, 0.7152, 0.0722));
  float lumaRatio = clamp((baseLuma + 0.025) / (tileLuma + 0.025), 0.52, 1.55);
  float edgeZone = 1.0 - smoothstep(0.06, 0.96, w);
  float lumaMatchStrength = mix(0.32, 0.94, edgeZone);
  vec3 tileLumaMatched = tileCol * mix(1.0, lumaRatio, lumaMatchStrength);
  // Subtle chroma pull in the outermost border band so hue transitions stay imperceptible
  vec3 tileHarmonized = mix(tileLumaMatched, baseCol * clamp(tileLuma / max(baseLuma, 0.025), 0.78, 1.25), edgeZone * 0.42);
  return mix(baseCol, tileHarmonized, w);
}

// Seamless C2-feathered tangent-space normal harmonization across L1/L2/L3 4K tile borders
vec3 blendRegionNormal(vec3 baseN, vec3 tileN, float w) {
  float sw = w * w * (3.0 - 2.0 * w);
  // Gently damp XY tilt difference in the outermost feather rim to prevent any specular seam
  float rimSoft = smoothstep(0.0, 0.45, sw);
  vec3 dampedTile = normalize(vec3(tileN.xy * mix(0.65, 1.0, rimSoft), max(tileN.z, 0.12)));
  return normalize(mix(baseN, dampedTile, sw));
}

// Close-up 4-tap rotated-grid smooth filter with sub-texel organic micro-warp to eliminate blocky pixelation
vec3 sampleSmoothTextureRGB(sampler2D tex, vec2 uv, vec3 sphereDir, float closeFactor, float texelRadius) {
  if (closeFactor <= 0.02) {
    return texture2D(tex, uv).rgb;
  }
  vec2 warp = vec2(
    psNoise3D(sphereDir * 240.0 + vec3(3.1, 7.4, 2.2)) - 0.5,
    psNoise3D(sphereDir * 240.0 + vec3(8.7, 1.9, 5.6)) - 0.5
  ) * (texelRadius * 0.85 * closeFactor);
  vec2 cUv = clamp(uv + warp, vec2(0.0005), vec2(0.9995));
  float r = texelRadius * closeFactor;
  // Rotated-grid 4-tap offsets break axis-aligned bilinear staircases along diagonal coastlines & ridges
  vec3 s0 = texture2D(tex, clamp(cUv + vec2( r * 0.72,  r * 0.28), vec2(0.0005), vec2(0.9995))).rgb;
  vec3 s1 = texture2D(tex, clamp(cUv + vec2(-r * 0.28,  r * 0.72), vec2(0.0005), vec2(0.9995))).rgb;
  vec3 s2 = texture2D(tex, clamp(cUv + vec2(-r * 0.72, -r * 0.28), vec2(0.0005), vec2(0.9995))).rgb;
  vec3 s3 = texture2D(tex, clamp(cUv + vec2( r * 0.28, -r * 0.72), vec2(0.0005), vec2(0.9995))).rgb;
  vec3 smoothCol = (s0 + s1 + s2 + s3) * 0.25;
  vec3 centerCol = texture2D(tex, cUv).rgb;
  return mix(centerCol, smoothCol, closeFactor * 0.82);
}

// Smooth 4-tap rotated-grid normal sampler with subtle high-frequency unsharp clarity
vec3 sampleSmoothNormalTS(sampler2D tex, vec2 uv, vec3 sphereDir, float closeFactor, float texelRadius) {
  vec3 centerN = texture2D(tex, uv).xyz * 2.0 - 1.0;
  if (closeFactor <= 0.02) {
    return centerN;
  }
  float r = texelRadius * closeFactor;
  vec3 n0 = texture2D(tex, clamp(uv + vec2( r * 0.72,  r * 0.28), vec2(0.0005), vec2(0.9995))).xyz * 2.0 - 1.0;
  vec3 n1 = texture2D(tex, clamp(uv + vec2(-r * 0.28,  r * 0.72), vec2(0.0005), vec2(0.9995))).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(tex, clamp(uv + vec2(-r * 0.72, -r * 0.28), vec2(0.0005), vec2(0.9995))).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(tex, clamp(uv + vec2( r * 0.28, -r * 0.72), vec2(0.0005), vec2(0.9995))).xyz * 2.0 - 1.0;
  vec3 avgN = (n0 + n1 + n2 + n3) * 0.25;
  // Blend smoothed base with subtle micro-contrast sharpening to keep ridges crisp without texel stair-stepping
  vec3 blended = mix(centerN, avgN, closeFactor * 0.65);
  vec3 detailDelta = (centerN - avgN) * (0.28 * closeFactor);
  return normalize(vec3(blended.xy + detailDelta.xy, max(blended.z, 0.12)));
}

// Triplanar strata & micro-grain sampler returning vec4(height, gradWorld.xyz)
vec4 sampleTriplanarMicroDetail(vec3 p, vec3 nAbs, float freq, float strataFreq) {
  vec3 nW = pow(max(nAbs, vec3(1e-4)), vec3(4.0));
  nW /= (nW.x + nW.y + nW.z);

  vec2 uvX = p.zy * freq;
  vec2 uvY = p.xz * freq;
  vec2 uvZ = p.xy * freq;

  vec3 nx = psNoise2DGrad(uvX);
  vec3 ny = psNoise2DGrad(uvY);
  vec3 nz = psNoise2DGrad(uvZ);

  // Second finer octave for crisp mineral/foliage grain
  vec3 nx2 = psNoise2DGrad(uvX * 2.71 + vec2(4.1, 9.3));
  vec3 ny2 = psNoise2DGrad(uvY * 2.71 + vec2(7.8, 2.5));
  vec3 nz2 = psNoise2DGrad(uvZ * 2.71 + vec2(1.9, 6.4));

  float hx = nx.x * 0.68 + nx2.x * 0.32;
  float hy = ny.x * 0.68 + ny2.x * 0.32;
  float hz = nz.x * 0.68 + nz2.x * 0.32;

  vec2 gx = (nx.yz * 0.68 + nx2.yz * 0.32 * 2.71) * freq;
  vec2 gy = (ny.yz * 0.68 + ny2.yz * 0.32 * 2.71) * freq;
  vec2 gz = (nz.yz * 0.68 + nz2.yz * 0.32 * 2.71) * freq;

  // Map 2D plane derivatives back to 3D world axes
  vec3 gradWorld =
      nW.x * vec3(0.0, gx.y, gx.x) +
      nW.y * vec3(gy.x, 0.0, gy.y) +
      nW.z * vec3(gz.x, gz.y, 0.0);

  float h = hx * nW.x + hy * nW.y + hz * nW.z;

  // Horizontal sedimentary strata (modulated by caller via cliff/non-snow mask)
  float strataPhase = (vElevNorm * strataFreq) + h * 2.25;
  float strataWave = sin(strataPhase * 6.2831853);
  float strata = strataWave * 0.5 + 0.5;
  float strataWeight = clamp(strataFreq > 1.0 ? 0.24 : 0.0, 0.0, 0.28);
  gradWorld += vSphereDir * (cos(strataPhase * 6.2831853) * strataWeight * 0.85);

  return vec4(mix(h, strata, strataWeight), gradWorld);
}

// Compute physically tinted sunlight color (crisp warm daylight -> golden-amber near terminator)
vec3 computeSunColor(float sunElev) {
  float horizonFactor = smoothstep(-0.06, 0.34, sunElev);
  vec3 noonSun = vec3(1.12, 1.03, 0.92);
  vec3 goldenSun = vec3(1.18, 0.64, 0.28);
  vec3 twilightSun = vec3(0.48, 0.20, 0.14);
  vec3 lowCol = mix(twilightSun, goldenSun, smoothstep(-0.10, 0.08, sunElev));
  return mix(lowCol, noonSun, horizonFactor);
}

// GGX Microfacet specular BRDF
float ggxDistribution(float NdotH, float roughness) {
  float a = max(roughness * roughness, 0.002);
  float a2 = a * a;
  float d = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d + 1e-6);
}

float smithGeometry(float NdotV, float NdotL, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) * 0.125;
  float gv = NdotV / (NdotV * (1.0 - k) + k + 1e-5);
  float gl = NdotL / (NdotL * (1.0 - k) + k + 1e-5);
  return gv * gl;
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// ---------------------------------------------------------------------------
// 4x4 Seamless PBR Splat Atlas Sampler (16px Gutter + Manual dFdx/dFdy Grad)
// ---------------------------------------------------------------------------
void sampleSplatAtlas(
  vec2 uv,
  float tileIdx,
  out vec3 outAlbedo,
  out vec3 outNormalTS,
  out vec3 outRoughHeightAo
) {
  float idx = clamp(floor(tileIdx + 0.5), 0.0, 11.0);
  float col = mod(idx, 4.0);
  float row = floor(idx * 0.25);
  // Three.js flipY=true: row 0 is at top (v in [0.75, 1.0])
  vec2 cellOrigin = vec2(col * 0.25, 1.0 - (row + 1.0) * 0.25);
  vec2 tiled = fract(uv);
  // 16px gutter / 2048 = 0.0078125; 480px inner / 2048 = 0.234375
  vec2 atlasUv = cellOrigin + 0.0078125 + tiled * 0.234375;
  vec2 dx = dFdx(uv) * 0.234375;
  vec2 dy = dFdy(uv) * 0.234375;
  outAlbedo = textureGrad(uSplatAlbedoAtlas, atlasUv, dx, dy).rgb;
  outNormalTS = textureGrad(uSplatNormalAtlas, atlasUv, dx, dy).xyz * 2.0 - 1.0;
  outRoughHeightAo = textureGrad(uSplatRoughHeightAtlas, atlasUv, dx, dy).rgb;
}

// Explicit-derivative 4x4 PBR Splat Atlas sampler (zero mipmap seams under rotation/warp)
void sampleSplatAtlasGrad(
  vec2 uv,
  vec2 dx,
  vec2 dy,
  float tileIdx,
  out vec3 outAlbedo,
  out vec3 outNormalTS,
  out vec3 outRoughHeightAo
) {
  float idx = clamp(floor(tileIdx + 0.5), 0.0, 11.0);
  float col = mod(idx, 4.0);
  float row = floor(idx * 0.25);
  vec2 cellOrigin = vec2(col * 0.25, 1.0 - (row + 1.0) * 0.25);
  vec2 tiled = fract(uv);
  vec2 atlasUv = cellOrigin + 0.0078125 + tiled * 0.234375;
  // Slight negative mip bias (0.155 vs 0.234375) prevents over-blurring on grazing slopes
  vec2 gDx = dx * 0.155;
  vec2 gDy = dy * 0.155;
  outAlbedo = textureGrad(uSplatAlbedoAtlas, atlasUv, gDx, gDy).rgb;
  outNormalTS = textureGrad(uSplatNormalAtlas, atlasUv, gDx, gDy).xyz * 2.0 - 1.0;
  outRoughHeightAo = textureGrad(uSplatRoughHeightAtlas, atlasUv, gDx, gDy).rgb;
}

// 4 logarithmic tiling octaves: 64x -> 256x -> 1024x -> 3200x
float getSplatOctaveScale(float octIdx) {
  if (octIdx < 0.5) return 64.0;
  if (octIdx < 1.5) return 256.0;
  if (octIdx < 2.5) return 1024.0;
  return 3200.0;
}

// Per-octave golden-angle rotation to eliminate visible grid alignment across scales
mat2 getSplatOctaveRot(float octIdx) {
  if (octIdx < 0.5) return mat2(1.0, 0.0, 0.0, 1.0);            // 0 deg
  if (octIdx < 1.5) return mat2(0.7986, 0.6018, -0.6018, 0.7986); // 37 deg
  if (octIdx < 2.5) return mat2(0.2756, 0.9613, -0.9613, 0.2756); // 74 deg
  return mat2(-0.3584, 0.9336, -0.9336, -0.3584);                 // 111 deg
}

// Lightweight rotated + domain-warped stochastic octave sampler with tangent-normal un-rotation
void sampleSplatOctave(
  vec2 baseUv,
  vec2 baseDx,
  vec2 baseDy,
  vec2 organicWarp,
  float octIdx,
  float tileIdx,
  float roadFactor,
  out vec3 outAlbedo,
  out vec3 outNormalTS,
  out vec3 outRoughHeightAo
) {
  float scale = getSplatOctaveScale(octIdx);
  mat2 rot = getSplatOctaveRot(octIdx);
  // Per-octave stochastic phase offset + multi-scale curl domain warp (zero visible tiling grid)
  vec2 phaseOffset = vec2(octIdx * 0.371 + 0.13, octIdx * octIdx * 0.219 + 0.47);
  float warpAmp = (0.52 + octIdx * 0.34) * (1.0 - roadFactor * 0.90);
  vec2 curlWarp = vec2(
    sin(baseUv.y * (17.0 + octIdx * 9.0) + organicWarp.x * 5.2),
    cos(baseUv.x * (17.0 + octIdx * 9.0) - organicWarp.y * 5.2)
  ) * (0.22 * (1.0 - roadFactor * 0.90));
  vec2 rotUv = rot * baseUv * scale + phaseOffset + organicWarp * warpAmp + curlWarp;
  vec2 rotDx = rot * baseDx * scale;
  vec2 rotDy = rot * baseDy * scale;
  vec3 norRot;
  sampleSplatAtlasGrad(rotUv, rotDx, rotDy, tileIdx, outAlbedo, norRot, outRoughHeightAo);
  // Rotate tangent-space normal XY back into unrotated frame so lighting stays consistent
  vec2 unrotXY = vec2(
    rot[0][0] * norRot.x + rot[0][1] * norRot.y,
    rot[1][0] * norRot.x + rot[1][1] * norRot.y
  );
  outNormalTS = normalize(vec3(unrotXY, max(norRot.z, 0.15)));
}

// Dual-scale rotated stochastic blend to eliminate grid repetition
void sampleSplatStochastic(
  vec2 uv,
  float tileIdx,
  float seedOffset,
  out vec3 outAlbedo,
  out vec3 outNormalTS,
  out vec3 outRoughHeightAo
) {
  vec3 albA, norA, rhA;
  vec3 albB, norB, rhB;
  sampleSplatAtlas(uv, tileIdx, albA, norA, rhA);
  // Rotate by ~37 deg and scale by 0.57 to break periodic alignment
  vec2 uvB = vec2(uv.x * 0.7986 - uv.y * 0.6018, uv.x * 0.6018 + uv.y * 0.7986) * 0.57 + vec2(0.37, 0.71) + seedOffset;
  sampleSplatAtlas(uvB, tileIdx, albB, norB, rhB);
  float blend = smoothstep(0.24, 0.76, psNoise2DGrad(uv * 0.17 + seedOffset * 3.1).x);
  outAlbedo = mix(albA, albB, blend);
  outNormalTS = normalize(mix(norA, norB, blend));
  outRoughHeightAo = mix(rhA, rhB, blend);
}

// Adaptive triplanar stochastic sampler (skips negligible axes for 60fps performance)
void sampleSplatTriplanar(
  vec3 p,
  vec3 nAbs,
  float tileIdx,
  float seedOffset,
  out vec3 outAlbedo,
  out vec3 outNormalTS,
  out vec3 outRoughHeightAo
) {
  vec3 w = pow(max(nAbs, vec3(1e-4)), vec3(4.0));
  w /= (w.x + w.y + w.z);

  vec3 albAcc = vec3(0.0);
  vec3 norAcc = vec3(0.0);
  vec3 rhAcc = vec3(0.0);
  float wSum = 0.0;

  if (w.x > 0.08) {
    vec3 a, n, rh;
    sampleSplatStochastic(p.zy, tileIdx, seedOffset + 0.13, a, n, rh);
    albAcc += a * w.x;
    norAcc += n * w.x;
    rhAcc += rh * w.x;
    wSum += w.x;
  }
  if (w.y > 0.08) {
    vec3 a, n, rh;
    sampleSplatStochastic(p.xz, tileIdx, seedOffset + 0.41, a, n, rh);
    albAcc += a * w.y;
    norAcc += n * w.y;
    rhAcc += rh * w.y;
    wSum += w.y;
  }
  if (w.z > 0.08) {
    vec3 a, n, rh;
    sampleSplatStochastic(p.xy, tileIdx, seedOffset + 0.79, a, n, rh);
    albAcc += a * w.z;
    norAcc += n * w.z;
    rhAcc += rh * w.z;
    wSum += w.z;
  }

  float invW = 1.0 / max(wSum, 1e-4);
  outAlbedo = albAcc * invW;
  outNormalTS = normalize(norAcc * invW);
  outRoughHeightAo = rhAcc * invW;
}

// Height-based material interlocking blend (sharp crevices & rocky protrusions)
vec4 heightBlend4(vec4 weights, vec4 heights, float depth) {
  vec4 wh = weights + heights;
  float ma = max(max(wh.x, wh.y), max(wh.z, wh.w)) - depth;
  vec4 b = max(wh - ma, vec4(0.0));
  return b / max(b.x + b.y + b.z + b.w, 1e-5);
}

void main() {
  vec3 sphereDir = normalize(vSphereDir);
  vec3 geomNormal = normalize(vWorldNormal);
  vec3 sunDir = normalize(uSunDir);
  vec3 toCam = uCameraPos - vWorldPos;
  float viewDist = length(toCam);
  vec3 V = viewDist > 1e-5 ? (toCam / viewDist) : sphereDir;

  float sunElev = dot(sphereDir, sunDir);
  float latAbs = abs(sphereDir.y);

  // Geographic spherical coordinates matching cdlod_math.js unitDirToLatLon
  float latDeg = asin(clamp(sphereDir.y, -1.0, 1.0)) * 57.29577951;
  float lonDeg = atan(sphereDir.x, sphereDir.z) * 57.29577951;

  // Normalized land elevation above sea level [0..1]
  float landDenom = max(1.0 - uSeaLevel, 0.05);
  float landElev = clamp((vElevNorm - uSeaLevel) / landDenom, 0.0, 1.0);
  float slope = clamp(1.0 - dot(geomNormal, sphereDir), 0.0, 1.0);

  // Camera altitude & view-distance adaptive micro-detail blend
  float altRatio = uCameraAlt / max(uPlanetRadius, 1.0);
  float distRatio = viewDist / max(uPlanetRadius, 1.0);
  float mesoFade = 1.0 - smoothstep(0.16, 1.55, distRatio);
  float microFade = 1.0 - smoothstep(0.025, 0.38, distRatio);
  float altBoost = 1.0 - smoothstep(0.04, 0.78, altRatio);
  float detailWeight = clamp(mesoFade * 0.62 + microFade * 0.38 + altBoost * 0.14, 0.0, 1.0);
  float closeDetailFade = 1.0 - smoothstep(0.18, 3.50, uCameraAlt);

  // Smooth anti-aliased shoreline contour with organic multi-frequency micro-noise (eliminates staircase edges)
  vec3 shoreCoord = sphereDir * (uPlanetRadius * max(uDetailScale, 0.1));
  float shoreNoiseA = psNoise3D(shoreCoord * 34.0 + vec3(2.4, 5.1, 1.3)) - 0.5;
  float shoreNoiseB = psNoise3D(shoreCoord * 96.0 + vec3(7.2, 1.8, 4.9)) - 0.5;
  float shoreMicroJitter = (shoreNoiseA * 0.0036 + shoreNoiseB * 0.0017) * mix(0.45, 1.0, closeDetailFade);
  float shoreElev = vElevNorm + shoreMicroJitter;
  float shoreAA = max(0.0032, fwidth(shoreElev) * 1.45);
  float oceanMask = 1.0 - smoothstep(uSeaLevel - shoreAA, uSeaLevel + shoreAA, shoreElev);

  // -------------------------------------------------------------------------
  // 1) Macro Global 4K + Multi-Region 4K Virtual Tile Pyramid Relay
  // -------------------------------------------------------------------------
  // Wrap-safe spherical equirectangular UV (eliminates antimeridian lon=+-180 deg triangle interpolation stretch)
  vec2 safeEqUv = vec2(fract(lonDeg / 360.0 + 0.5), clamp(latDeg / 180.0 + 0.5, 0.0005, 0.9995));
  vec3 macroAlbedo = sampleSmoothTextureRGB(uAlbedoMap, safeEqUv, sphereDir, closeDetailFade, 0.00032);
  if (uHasAlbedoMap < 0.5) {
    float climateNoise = psNoise3D(sphereDir * 4.5);
    vec3 lowland = vec3(0.16, 0.24, 0.13);
    vec3 drySteppe = vec3(0.40, 0.34, 0.23);
    vec3 highland = vec3(0.30, 0.27, 0.23);
    vec3 peakSnow = vec3(0.78, 0.80, 0.83);
    vec3 baseLand = mix(lowland, drySteppe, smoothstep(0.35, 0.72, climateNoise));
    baseLand = mix(baseLand, highland, smoothstep(0.28, 0.62, landElev));
    baseLand = mix(baseLand, peakSnow, smoothstep(0.66, 0.84, landElev + latAbs * 0.28));
    macroAlbedo = baseLand;
  }

  vec3 macroNormalTS = vec3(0.0, 0.0, 1.0);
  float macroNormalActive = 0.0;
  if (uHasNormalMap > 0.5) {
    macroNormalTS = texture2D(uNormalMap, safeEqUv).xyz * 2.0 - 1.0;
    macroNormalActive = 1.0;
  }

  float regionAlbedoBlend = 0.0;
  float regionNormalBlend = 0.0;
  float roadMask = 0.0;

  // Composite priority-sorted 4K regional tiles (0 = broadest, 3 = finest detail)
  if (uRegionCount > 0.5) {
    vec3 r0 = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uRegionBounds0, uRegionFeather0); r0.z *= uRegionWeight0;
    if (r0.z > 0.001) {
      if (uRegionHasAlbedo0 > 0.5) {
        vec3 ra0 = sampleSmoothTextureRGB(uRegionAlbedo0, r0.xy, sphereDir, closeDetailFade, 0.00028);
        macroAlbedo = blendRegionAlbedo(macroAlbedo, ra0, r0.z);
        regionAlbedoBlend = max(regionAlbedoBlend, r0.z);
      }
      if (uRegionHasNormal0 > 0.5) {
        vec3 rn = sampleSmoothNormalTS(uRegionNormal0, r0.xy, sphereDir, closeDetailFade, 0.00028);
        macroNormalTS = blendRegionNormal(macroNormalTS, rn, r0.z);
        macroNormalActive = max(macroNormalActive, r0.z);
        regionNormalBlend = max(regionNormalBlend, r0.z);
      }
    }
  }
  if (uRegionCount > 1.5) {
    vec3 r1 = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uRegionBounds1, uRegionFeather1); r1.z *= uRegionWeight1;
    if (r1.z > 0.001) {
      if (uRegionHasAlbedo1 > 0.5) {
        vec3 ra1 = sampleSmoothTextureRGB(uRegionAlbedo1, r1.xy, sphereDir, closeDetailFade, 0.00026);
        macroAlbedo = blendRegionAlbedo(macroAlbedo, ra1, r1.z);
        regionAlbedoBlend = max(regionAlbedoBlend, r1.z);
      }
      if (uRegionHasNormal1 > 0.5) {
        vec3 rn = sampleSmoothNormalTS(uRegionNormal1, r1.xy, sphereDir, closeDetailFade, 0.00026);
        macroNormalTS = blendRegionNormal(macroNormalTS, rn, r1.z);
        macroNormalActive = max(macroNormalActive, r1.z);
        regionNormalBlend = max(regionNormalBlend, r1.z);
      }
    }
  }
  if (uRegionCount > 2.5) {
    vec3 r2 = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uRegionBounds2, uRegionFeather2); r2.z *= uRegionWeight2;
    if (r2.z > 0.001) {
      if (uRegionHasAlbedo2 > 0.5) {
        vec3 ra2 = sampleSmoothTextureRGB(uRegionAlbedo2, r2.xy, sphereDir, closeDetailFade, 0.00024);
        macroAlbedo = blendRegionAlbedo(macroAlbedo, ra2, r2.z);
        regionAlbedoBlend = max(regionAlbedoBlend, r2.z);
      }
      if (uRegionHasNormal2 > 0.5) {
        vec3 rn = sampleSmoothNormalTS(uRegionNormal2, r2.xy, sphereDir, closeDetailFade, 0.00024);
        macroNormalTS = blendRegionNormal(macroNormalTS, rn, r2.z);
        macroNormalActive = max(macroNormalActive, r2.z);
        regionNormalBlend = max(regionNormalBlend, r2.z);
      }
    }
  }
  if (uShowRoads > 0.5 && uHasRoadMaskFocus > 0.5) {
    vec3 rf = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uRoadMaskBounds, uRoadMaskFeather);
    if (rf.z > 0.001) {
      roadMask = texture2D(uRoadMaskFocus, rf.xy).r * rf.z;
    }
  }

  vec4 biomeMask = texture2D(uBiomeMaskMap, safeEqUv);
  float climateVar = psNoise3D(sphereDir * 6.0 + vec3(2.3, 1.1, 4.7));
  float forestWeight = uHasBiomeMaskMap > 0.5
      ? biomeMask.r
      : (1.0 - smoothstep(0.08, 0.56, landElev)) * (1.0 - smoothstep(0.14, 0.34, slope)) * smoothstep(0.25, 0.68, climateVar);
  float aridWeight = uHasBiomeMaskMap > 0.5
      ? biomeMask.g
      : smoothstep(0.55, 0.82, 1.0 - climateVar) * (1.0 - smoothstep(0.10, 0.55, landElev));
  float snowWeight = uHasBiomeMaskMap > 0.5
      ? biomeMask.b
      : smoothstep(0.60, 0.82, landElev + latAbs * 0.34 - slope * 0.44);
  float alluvialWeight = uHasBiomeMaskMap > 0.5
      ? biomeMask.a
      : (1.0 - smoothstep(0.02, 0.16, landElev)) * (1.0 - smoothstep(0.05, 0.18, slope));

  // -------------------------------------------------------------------------
  // 2) Triplanar Procedural Micro-Detail & Analytic Normal Perturbation
  // -------------------------------------------------------------------------
  vec3 worldScaled = sphereDir * (uPlanetRadius * max(uDetailScale, 0.1));
  float lowAltSharp = 1.0 - smoothstep(0.15, 3.6, uCameraAlt);
  float ultraCloseSharp = 1.0 - smoothstep(0.04, 1.15, uCameraAlt);
  float triFreq = mix(12.5, 22.0, lowAltSharp) + ultraCloseSharp * 24.0;
  float strataBaseFreq = mix(76.0, 132.0, lowAltSharp) + ultraCloseSharp * 58.0;
  float rockStrataFreq = mix(0.0, strataBaseFreq, smoothstep(0.09, 0.28, slope) * (1.0 - smoothstep(0.45, 0.72, snowWeight)));
  vec4 triDetail = sampleTriplanarMicroDetail(worldScaled, abs(geomNormal), triFreq, rockStrataFreq);
  vec4 fbmMeso = psFbm3DGrad(worldScaled * 4.6);
  vec4 ridgedCliff = psRidgedFbm3DGrad(worldScaled * 13.5);

  // Biome material weights with crisp cliff exposure & natural wind-drifted alpine snowline
  float cliffMask = smoothstep(0.08, 0.28, slope);
  float coastMask = (1.0 - smoothstep(0.0, 0.052, landElev)) * (1.0 - oceanMask);
  float snowlineNoise = (fbmMeso.x - 0.5) * 0.16 + (triDetail.x - 0.5) * 0.11;
  float altSnow = smoothstep(0.50, 0.78, landElev + latAbs * 0.32 + snowlineNoise);
  float combinedSnow = max(snowWeight + snowlineNoise * 0.85, altSnow * 0.92);
  float snowMask = clamp(
    smoothstep(0.40, 0.72, combinedSnow) * (1.0 - smoothstep(0.14, 0.33, slope)) * (1.0 - smoothstep(0.35, 0.72, aridWeight)),
    0.0,
    1.0
  );
  float forestMask = clamp(forestWeight * (1.0 - cliffMask) * (1.0 - snowMask) * (1.0 - coastMask), 0.0, 1.0);
  float siltMask = clamp(alluvialWeight * (1.0 - cliffMask) * (1.0 - snowMask), 0.0, 1.0);

  // Detect baked inland lakes & rivers in high-res albedo tiles (including narrow lowland channels)
  float waterHueSignal = (macroAlbedo.b - macroAlbedo.r) * 0.72 + (macroAlbedo.g - macroAlbedo.r) * 0.28;
  float inlandLakeMask = 0.0;
  float riverBankHalo = 0.0;
  float riverEdgeRim = 0.0;
  if (uHasAlbedoMap > 0.5) {
    float lakeEdgeAA = max(0.014, fwidth(waterHueSignal) * 1.35);
    float lakeHueJittered = waterHueSignal + shoreMicroJitter * 2.2;
    float blueDominance = smoothstep(0.010, 0.040, macroAlbedo.b - macroAlbedo.r);
    float waterCore = smoothstep(0.030 - lakeEdgeAA, 0.036 + lakeEdgeAA, lakeHueJittered) * blueDominance;
    float waterSlopeOk = 1.0 - smoothstep(0.070, 0.185, slope);
    float waterElevOk = 1.0 - smoothstep(0.34, 0.65, landElev);
    inlandLakeMask = waterCore * waterSlopeOk * waterElevOk * (1.0 - snowMask);
    // Organic riverbank/lakeshore wet-soil transition band (wider & softer to kill pasted-stripe edges)
    float bankNoise = 0.72 + 0.28 * fbmMeso.x;
    float haloOuter = smoothstep(-0.002, 0.022, waterHueSignal) * (1.0 - smoothstep(0.022, 0.056, waterHueSignal));
    float gradEdge = clamp(length(vec2(dFdx(inlandLakeMask), dFdy(inlandLakeMask))) * 2.8, 0.0, 1.0);
    riverBankHalo = clamp(max(haloOuter * 0.92, gradEdge * 1.15) * bankNoise * waterElevOk * (1.0 - snowMask), 0.0, 1.0);
    riverEdgeRim = clamp(inlandLakeMask * (1.0 - inlandLakeMask) * 4.0, 0.0, 1.0);
    oceanMask = max(oceanMask, inlandLakeMask);
  }

  // Regional climate & physical surface cues (purely latitude, elevation, slope, and albedo-hue driven)
  float borealLat = smoothstep(0.42, 0.58, latAbs);
  float warmSandCue = smoothstep(-0.018, 0.022, macroAlbedo.r - macroAlbedo.g) * smoothstep(0.04, 0.13, macroAlbedo.r - macroAlbedo.b);
  float lushGreenCue = smoothstep(0.010, 0.045, macroAlbedo.g - macroAlbedo.r);
  float subtropicalBelt = (1.0 - smoothstep(0.44, 0.56, latAbs));
  float southernTropics = smoothstep(0.05, -0.08, sphereDir.y) * (1.0 - smoothstep(0.32, 0.48, latAbs));

  // Allow arid deserts/badlands on BOTH hemispheres whenever albedo + biome mask signal warm dry terrain
  float warmPlateauMask = subtropicalBelt * warmSandCue;
  // Suppress false low/mid-elevation snow patches on hot subtropical arid mesas
  snowMask *= (1.0 - warmPlateauMask * 0.92 * (1.0 - smoothstep(0.70, 0.88, landElev)));
  float aridRegion = clamp(max(aridWeight * (0.55 + 0.45 * warmSandCue), warmPlateauMask * 0.85) * (1.0 - borealLat) * (1.0 - snowMask), 0.0, 1.0);

  // Only apply tropical rainforest canopy where the surface albedo/forest mask is genuinely green (never green-wash southern deserts)
  float rainforestZone = clamp(southernTropics * max(lushGreenCue, forestWeight * 0.85) * (1.0 - snowMask) * (1.0 - aridRegion), 0.0, 1.0);
  float wetlandZone = clamp(rainforestZone * smoothstep(0.12, 0.46, alluvialWeight + siltMask * 0.55 + (1.0 - smoothstep(0.0, 0.075, landElev)) * 0.45) * (1.0 - cliffMask), 0.0, 1.0);
  float ashlandBelt = clamp(
    smoothstep(0.28, 0.36, latAbs) * (1.0 - smoothstep(0.44, 0.52, latAbs)) *
    smoothstep(0.14, 0.28, sphereDir.y) * (1.0 - warmSandCue * 0.72) *
    smoothstep(0.16, 0.42, aridWeight) * (1.0 - snowMask),
    0.0,
    1.0
  );

  // Natural cinema-grade micro-albedo palette with distinct regional character
  vec3 strataRockCol = mix(vec3(0.10, 0.10, 0.12), vec3(0.41, 0.34, 0.25), triDetail.x);
  vec3 borealSlateCliff = mix(vec3(0.038, 0.048, 0.068), vec3(0.17, 0.20, 0.25), ridgedCliff.x * 0.68 + triDetail.x * 0.32);
  vec3 cliffFractureCol = mix(
    mix(vec3(0.075, 0.085, 0.108), vec3(0.31, 0.27, 0.23), ridgedCliff.x * 0.65 + triDetail.x * 0.35),
    borealSlateCliff,
    borealLat
  );

  // Wind-scoured alpine & sub-arctic snowdrifts (crisp blue-ice shadow troughs vs clean white crests)
  float windDrift = psNoise3D(worldScaled * vec3(5.5, 12.0, 20.0) + vec3(fbmMeso.x * 1.6));
  float snowDriftCrest = smoothstep(0.22, 0.78, windDrift * 0.56 + ridgedCliff.x * 0.28 + triDetail.x * 0.16);
  vec3 alpineSnowCol = mix(vec3(0.58, 0.71, 0.89), vec3(0.97, 0.98, 1.00), snowDriftCrest);

  vec3 canopyCol = mix(vec3(0.048, 0.135, 0.046), vec3(0.185, 0.310, 0.092), fbmMeso.x * 0.62 + triDetail.x * 0.38);
  vec3 alluvialCol = mix(vec3(0.25, 0.21, 0.14), vec3(0.41, 0.34, 0.22), fbmMeso.x);
  vec3 coastSandCol = mix(vec3(0.40, 0.34, 0.23), vec3(0.60, 0.51, 0.36), triDetail.x);
  vec3 ashBasaltCol = mix(vec3(0.055, 0.055, 0.062), vec3(0.33, 0.30, 0.28), ridgedCliff.x * 0.55 + triDetail.x * 0.45);
  vec3 desertSandCol = mix(vec3(0.68, 0.42, 0.18), vec3(0.86, 0.62, 0.33), smoothstep(0.22, 0.78, triDetail.x * 0.58 + fbmMeso.x * 0.42));
  vec3 aridStoneCol = mix(desertSandCol, ashBasaltCol, ashlandBelt);

  // Preserve crispness of 4K regional albedo while enriching close-up & low/mid-altitude biome character
  float closeUpMask = 1.0 - smoothstep(0.30, 4.15, uCameraAlt);
  float provincialAltMask = 1.0 - smoothstep(1.8, 4.35, uCameraAlt);
  float procTintStrength = detailWeight * mix(1.0, mix(0.75, 0.90, closeUpMask), regionAlbedoBlend);
  // Altitude-invariant macro biome albedo: 590km orbital, 119km ridge & 101km close-up share identical ground color
  float orbitalBiomeStrength = 1.0;
  vec3 landAlbedo = macroAlbedo;
  landAlbedo = mix(landAlbedo, mix(landAlbedo, aridStoneCol, 0.74), max(aridRegion, ashlandBelt) * orbitalBiomeStrength);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, canopyCol, 0.76), forestMask * orbitalBiomeStrength);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, alluvialCol, 0.44), siltMask * procTintStrength);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, coastSandCol, 0.54), coastMask * procTintStrength * (1.0 - borealLat * 0.85));
  landAlbedo = mix(landAlbedo, mix(landAlbedo, strataRockCol, 0.56), smoothstep(0.035, 0.18, slope) * detailWeight * (1.0 - borealLat * 0.5));
  landAlbedo = mix(landAlbedo, mix(landAlbedo, cliffFractureCol, 0.84), cliffMask * detailWeight);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, alpineSnowCol, 0.82), snowMask * detailWeight);

  // Close-up & mid-altitude provincial biome contrast (uCameraAlt < 4.2)
  float nonSnow = 1.0 - snowMask;
  // Strict real-slope gate: keeps flat islands, riverplains & meadows clean and luminous
  float reliefSlopeGate = smoothstep(0.055, 0.22, slope);

  // Procedural stratified cliff rock bands + crisp fracture micro-normal grain on steep slopes
  float cliffNonSnow = cliffMask * nonSnow;
  float cliffStrataBand = 0.5;
  vec3 cliffMicroGrad = vec3(0.0);
  if (cliffNonSnow > 0.01) {
    float strataWarp = fbmMeso.x * 3.4 + ridgedCliff.x * 1.85;
    float bedMajor = sin((vElevNorm * mix(130.0, 260.0, lowAltSharp) + strataWarp) * 6.2831853);
    float bedMinor = sin((vElevNorm * mix(320.0, 610.0, lowAltSharp) + strataWarp * 1.48) * 6.2831853);
    cliffStrataBand = smoothstep(-0.30, 0.52, bedMajor * 0.62 + bedMinor * 0.38);
    float cliffMicroFreq = mix(72.0, 240.0, lowAltSharp) + ultraCloseSharp * 240.0;
    vec4 rockGrain = psNoise3DGrad(worldScaled * cliffMicroFreq + vec3(4.3, 9.1, 2.7));
    cliffMicroGrad = (rockGrain.yzw * 0.68 + sphereDir * (bedMajor * 0.72 + bedMinor * 0.38)) * cliffNonSnow;
  }

  // Enrich mossy/emerald valleys, carved cliff strata & rock crevices (strictly slope-gated)
  vec3 deepEmeraldMoss = vec3(0.065, 0.185, 0.058);
  vec3 sunlitGladeMoss = vec3(0.185, 0.295, 0.095);
  vec3 darkSlateCrevice = mix(vec3(0.064, 0.074, 0.094), vec3(0.034, 0.044, 0.066), borealLat);
  vec3 warmOchreStone = vec3(0.54, 0.41, 0.25);
  float creviceSharp = pow(clamp(1.0 - ridgedCliff.x, 0.0, 1.0), 1.32) * reliefSlopeGate * (0.35 + 0.65 * cliffMask) * nonSnow;
  float strataBandDark = clamp(
    smoothstep(0.54, 0.88, 1.0 - triDetail.x) * 0.60 + (1.0 - cliffStrataBand) * 0.55,
    0.0,
    1.0
  ) * cliffMask * nonSnow * lowAltSharp;
  float valleyGreenMask = clamp((1.0 - cliffMask) * (1.0 - coastMask) * (1.0 - aridRegion * 0.95) * (1.0 - borealLat * 0.90) * nonSnow * (0.50 + 0.50 * forestMask), 0.0, 1.0);
  float sunlitFacet = smoothstep(0.50, 0.85, ridgedCliff.x * 0.55 + triDetail.x * 0.45) * reliefSlopeGate * (0.35 + 0.65 * cliffMask) * nonSnow;

  vec3 emeraldShade = mix(deepEmeraldMoss, sunlitGladeMoss, smoothstep(0.32, 0.72, fbmMeso.x));
  landAlbedo = mix(landAlbedo, mix(landAlbedo, emeraldShade, 0.56), valleyGreenMask * 0.82);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, darkSlateCrevice, 0.70), clamp(creviceSharp + strataBandDark * 0.62, 0.0, 1.0) * max(closeUpMask * 0.84, lowAltSharp * 0.92));
  landAlbedo = mix(landAlbedo, mix(landAlbedo, warmOchreStone, 0.36), sunlitFacet * max(closeUpMask * 0.66, lowAltSharp * 0.76) * (1.0 - borealLat * 0.90));
  // Subtle mineral bedding contrast on steep exposed cliffs
  landAlbedo *= mix(1.0, mix(0.76, 1.18, cliffStrataBand), cliffNonSnow * lowAltSharp * 0.80);

  // 1) Northern frozen highlands & fjords: crisp dark-slate glacial cliffs & pine-slate tundra vs clean wind-scoured snowdrifts
  vec3 fjordTundraCol = mix(vec3(0.048, 0.095, 0.076), vec3(0.15, 0.17, 0.21), smoothstep(0.28, 0.74, ridgedCliff.x * 0.55 + fbmMeso.x * 0.45));
  vec3 fjordCliffCol = mix(fjordTundraCol, borealSlateCliff, smoothstep(0.04, 0.18, slope));
  landAlbedo = mix(landAlbedo, fjordCliffCol, borealLat * nonSnow * (1.0 - oceanMask) * 0.82);
  landAlbedo = mix(landAlbedo, alpineSnowCol, borealLat * snowMask * 0.74);

  // 2) Western/southwestern arid dunes & mesas: crisp wind-rippled sand dunes, terracotta sandstone strata & oasis valleys
  float sandstoneStrata = sin(vElevNorm * 185.0 + fbmMeso.x * 4.6 + triDetail.x * 2.4) * 0.5 + 0.5;
  float duneAxis = dot(worldScaled, vec3(0.76, 0.22, 0.61));
  float duneRipplePhase = duneAxis * mix(68.0, 145.0, lowAltSharp) + fbmMeso.x * 6.8 + triDetail.x * 2.4;
  float duneRipple = sin(duneRipplePhase) * 0.5 + 0.5;
  float duneRippleCos = cos(duneRipplePhase);
  vec3 terracottaStrataCol = mix(vec3(0.44, 0.16, 0.075), vec3(0.84, 0.49, 0.22), sandstoneStrata);
  vec3 duneRippleCol = mix(
    vec3(0.69, 0.42, 0.175),
    vec3(0.90, 0.68, 0.37),
    smoothstep(0.20, 0.80, triDetail.x * 0.46 + windDrift * 0.30 + duneRipple * 0.24)
  );
  vec3 aridBiomeCol = mix(duneRippleCol, terracottaStrataCol, smoothstep(0.05, 0.22, slope) * 0.92);
  float aridOasisMask = aridRegion * clamp(siltMask * 1.45 + coastMask * 0.85 + (1.0 - smoothstep(0.012, 0.075, landElev)) * 0.90, 0.0, 1.0) * (1.0 - cliffMask) * nonSnow;
  vec3 oasisGreenCol = mix(vec3(0.065, 0.255, 0.068), vec3(0.165, 0.365, 0.095), fbmMeso.x);
  landAlbedo = mix(landAlbedo, aridBiomeCol, aridRegion * (1.0 - aridOasisMask) * (1.0 - oceanMask) * 0.82);
  landAlbedo = mix(landAlbedo, oasisGreenCol, aridOasisMask * (1.0 - oceanMask) * 0.84);

  // 3) Southern rainforests & wetlands: layered emerald/jade canopy variation & humid peat/riverbank transitions
  float canopyCrown = psNoise3D(worldScaled * 15.0 + vec3(3.2, 7.1, 1.8));
  vec3 rainforestCanopy = mix(
    vec3(0.022, 0.115, 0.058),
    mix(vec3(0.072, 0.265, 0.095), vec3(0.155, 0.355, 0.118), smoothstep(0.42, 0.82, canopyCrown * 0.65 + triDetail.x * 0.35)),
    smoothstep(0.20, 0.74, fbmMeso.x * 0.65 + canopyCrown * 0.35)
  );
  vec3 wetlandPeatCol = mix(vec3(0.055, 0.098, 0.058), vec3(0.065, 0.205, 0.118), smoothstep(0.26, 0.74, triDetail.x));
  landAlbedo = mix(landAlbedo, rainforestCanopy, rainforestZone * (1.0 - cliffMask * 0.78) * (1.0 - oceanMask) * 0.80);
  landAlbedo = mix(landAlbedo, wetlandPeatCol, wetlandZone * (1.0 - oceanMask) * 0.76);

  // 4) Volcanic ashlands: dark basalt ridges, warm ash-grey slopes & subtle warm mineral variation
  float mineralStreak = smoothstep(0.56, 0.86, triDetail.x * 0.6 + ridgedCliff.x * 0.4);
  vec3 ashSlopeCol = mix(vec3(0.22, 0.20, 0.19), vec3(0.35, 0.31, 0.28), fbmMeso.x);
  ashSlopeCol = mix(ashSlopeCol, vec3(0.44, 0.25, 0.14), mineralStreak * 0.42);
  vec3 volcanicCol = mix(ashSlopeCol, vec3(0.052, 0.052, 0.060), smoothstep(0.35, 0.78, ridgedCliff.x * 0.6 + cliffMask * 0.4));
  landAlbedo = mix(landAlbedo, volcanicCol, ashlandBelt * (1.0 - oceanMask) * 0.78);

  // Tactile meso-scale geological variation & cultivated countryside/meadows on low-slope temperate plains
  float nonProvincialMask = (1.0 - borealLat * 0.88) * (1.0 - aridRegion * 0.94) * (1.0 - rainforestZone * 0.85) * (1.0 - ashlandBelt * 0.85);
  float hillMeso = smoothstep(0.24, 0.76, mix(fbmMeso.x, fbmMeso.x * 0.58 + ridgedCliff.x * 0.42, reliefSlopeGate));
  vec3 warmGrassEarth = mix(vec3(0.115, 0.210, 0.072), vec3(0.285, 0.285, 0.138), hillMeso);
  float gentleHillMask = (1.0 - cliffMask) * (1.0 - coastMask) * nonProvincialMask * nonSnow * (1.0 - oceanMask);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, warmGrassEarth, 0.42), gentleHillMask * 0.78);

  // Clean, luminous pasture/meadow micro-texture & crisp fine grass grain on flat temperate lowlands
  float lowlandTemperate = gentleHillMask * (1.0 - smoothstep(0.20, 0.56, landElev)) * (1.0 - forestMask * 0.55);
  float meadowPatch = psNoise3D(worldScaled * 13.0 + vec3(4.1, 2.7, 8.3));
  float pastureDetail = psNoise3D(worldScaled * 46.0 + vec3(9.4, 1.3, 5.8));
  vec4 grassMicroGrad = psNoise3DGrad(worldScaled * mix(95.0, 210.0, lowAltSharp) + vec3(2.2, 6.9, 3.4));
  float grassMicro = grassMicroGrad.x;
  float hedgerowBand = 1.0 - smoothstep(0.010, 0.062, abs(meadowPatch - 0.5));
  vec3 lushPasture = mix(vec3(0.155, 0.295, 0.088), vec3(0.325, 0.368, 0.142), smoothstep(0.20, 0.80, pastureDetail * 0.50 + grassMicro * 0.50));
  vec3 hedgerowDark = vec3(0.098, 0.205, 0.068);
  vec3 countrysideCol = mix(lushPasture, hedgerowDark, hedgerowBand * 0.24);
  landAlbedo = mix(landAlbedo, countrysideCol, lowlandTemperate * 0.58);

  // Gently compress over-bright pale non-snow land pixels (> 0.74) without muddying midtones
  float landLuma = dot(landAlbedo, vec3(0.2126, 0.7152, 0.0722));
  float paleCloseUp = smoothstep(0.46, 0.80, landLuma) * nonSnow * closeUpMask;
  float overBrightExcess = max(landLuma - 0.74, 0.0) * nonSnow;
  float compressedLuma = (landLuma - overBrightExcess * 0.58) * mix(1.0, 0.88, paleCloseUp);
  float lumaScale = landLuma > 1e-4 ? clamp(compressedLuma / landLuma, 0.72, 1.0) : 1.0;
  landAlbedo *= lumaScale;

  // Slope-calibrated micro-contrast (luminous on flat lowlands, rich contrast on real hills & cliffs)
  float flatContrast = 0.93 + 0.14 * (triDetail.x * 0.70 + fbmMeso.x * 0.30);
  float slopeContrast = mix(0.86, 0.76, closeUpMask) + mix(0.28, 0.44, closeUpMask) * (triDetail.x * 0.65 + fbmMeso.x * 0.35);
  float microContrast = mix(1.0, mix(flatContrast, slopeContrast, reliefSlopeGate), detailWeight * mix(0.70, 0.90, closeUpMask) * mix(1.0, 0.28, snowMask));
  landAlbedo *= microContrast;
  // Domain-warped multi-octave close-up rock/meadow/soil micro-detail (breaks up source-texture pixelation below alt 3.5)
  vec3 closeMicroGrad = vec3(0.0);
  float closePebbleGrain = 0.5;
  if (closeDetailFade > 0.008 && oceanMask < 0.995) {
    vec3 warpedClose = worldScaled + fbmMeso.yzw * 0.026 + triDetail.yzw * 0.011;
    vec4 closeMicA = psNoise3DGrad(warpedClose * mix(62.0, 175.0, ultraCloseSharp) + vec3(4.7, 1.9, 6.3));
    vec4 closeMicB = psNoise3DGrad(warpedClose * mix(155.0, 410.0, ultraCloseSharp) + vec3(8.1, 5.4, 2.6));
    closePebbleGrain = closeMicA.x * 0.58 + closeMicB.x * 0.42;
    float microBreakup = mix(0.84, 1.16, smoothstep(0.14, 0.86, closePebbleGrain));
    // Biome-aware micro-albedo grain: crisp mineral flecks on cliffs/soil, organic blades on meadows, damped on snow
    vec3 microSoilTint = mix(vec3(0.95, 0.94, 0.90), vec3(1.04, 1.02, 0.96), smoothstep(0.25, 0.78, closeMicB.x));
    landAlbedo *= mix(vec3(1.0), microSoilTint * microBreakup, closeDetailFade * (1.0 - snowMask * 0.72) * 0.78);
    closeMicroGrad = (closeMicA.yzw * 0.52 + closeMicB.yzw * 0.68) * closeDetailFade * (1.0 - snowMask * 0.65) * (1.0 - oceanMask);
  }

  // Smooth anti-aliased wet-sand / pebble shoreline transition band right around seaLevel
  float shoreRelElev = shoreElev - uSeaLevel;
  float pebbleBeachBand = (1.0 - smoothstep(0.002, 0.028, shoreRelElev)) * smoothstep(-0.005, 0.004, shoreRelElev) * (1.0 - oceanMask) * (1.0 - cliffMask * 0.75);
  float coastWetShore = (1.0 - smoothstep(-0.002, 0.014, shoreRelElev)) * (1.0 - oceanMask);
  float wetShore = clamp(max(coastWetShore, riverBankHalo * (1.0 - oceanMask)), 0.0, 1.0);
  vec3 dryPebbleSand = mix(vec3(0.36, 0.32, 0.24), vec3(0.58, 0.51, 0.39), smoothstep(0.22, 0.82, closePebbleGrain * 0.65 + triDetail.x * 0.35));
  vec3 wetPebbleSand = dryPebbleSand * vec3(0.56, 0.54, 0.50);
  vec3 shoreTransitionCol = mix(dryPebbleSand, wetPebbleSand, clamp(coastWetShore * 1.25, 0.0, 1.0));
  landAlbedo = mix(landAlbedo, shoreTransitionCol, pebbleBeachBand * mix(0.45, 0.78, closeDetailFade) * (1.0 - snowMask * 0.85));
  // Damp darkened wet-soil & mossy-pebble bank transition so rivers/lakes sit recessed inside the landscape
  vec3 dampBankTint = mix(vec3(0.52, 0.47, 0.38), vec3(0.32, 0.42, 0.26), clamp(forestMask + rainforestZone, 0.0, 1.0));
  landAlbedo = mix(landAlbedo, landAlbedo * dampBankTint, wetShore * mix(0.42, 0.64, closeUpMask));

  // Continuous velvety forest canopy relief: multi-frequency crown-cluster bump normal + dappled inter-crown AO
  // Detected purely from existing albedo greenness/saturation + biome mask + moderate slope & elevation (zero extra samplers)
  float albMax = max(macroAlbedo.r, max(macroAlbedo.g, macroAlbedo.b));
  float albMin = min(macroAlbedo.r, min(macroAlbedo.g, macroAlbedo.b));
  float albSat = (albMax - albMin) / max(albMax, 0.04);
  float macroLuma = dot(macroAlbedo, vec3(0.2126, 0.7152, 0.0722));
  float greenExcess = macroAlbedo.g - max(macroAlbedo.r * 0.94, macroAlbedo.b * 1.02);
  float albedoForestCue =
    smoothstep(0.008, 0.052, greenExcess) *
    smoothstep(0.15, 0.36, albSat) *
    (1.0 - smoothstep(0.42, 0.66, macroLuma));
  float rawWoodland = clamp(max(max(forestMask, rainforestZone * 0.92), albedoForestCue * 0.88), 0.0, 1.0);
  // Strict exclusion of deserts, snowfields, alpine cliffs, ashlands, roads, and water (zero canopy noise on non-forest)
  float canopyExclusion =
    (1.0 - smoothstep(0.06, 0.24, slope)) *
    (1.0 - smoothstep(0.56, 0.76, landElev)) *
    (1.0 - smoothstep(0.04, 0.30, snowMask)) *
    (1.0 - smoothstep(0.04, 0.24, aridRegion)) *
    (1.0 - smoothstep(0.04, 0.24, ashlandBelt)) *
    (1.0 - smoothstep(0.0, 0.06, oceanMask)) *
    (1.0 - coastMask * 0.88) *
    (1.0 - wetShore * 0.82) *
    (1.0 - clamp(roadMask * uShowRoads * 1.45, 0.0, 1.0));
  float canopyDensity = clamp(rawWoodland * canopyExclusion, 0.0, 1.0);
  // Full rolling canopy carpet from provincial to low altitudes (alt 0.15 to 6.0)
  float canopyAltEnvelope = mix(0.65, 1.0, smoothstep(0.04, 0.16, uCameraAlt)) * (1.0 - smoothstep(4.2, 6.2, uCameraAlt));
  float canopyAltWeight = canopyAltEnvelope * canopyDensity;
  vec3 canopyGradWorld = vec3(0.0);
  float canopyCrownAO = 1.0;
  if (canopyAltWeight > 0.008) {
    float wMacro = mix(0.28, 0.52, smoothstep(0.6, 3.2, uCameraAlt));
    float wMeso = 0.44;
    float wFine = mix(0.36, 0.10, smoothstep(0.5, 2.8, uCameraAlt));

    // 3-frequency rounded crown-cluster hierarchy: woodland stands, overlapping crown pillows, fine foliage tufts
    vec4 cMacro = psNoise3DGrad(worldScaled * 28.0 + vec3(1.7, 4.3, 8.9));
    vec4 cMeso = psNoise3DGrad(worldScaled * 76.0 + vec3(3.2, 7.1, 1.8));
    vec4 cFine = psNoise3DGrad(worldScaled * 188.0 + vec3(9.4, 2.3, 5.1));

    float domeMacro = 1.0 - (1.0 - cMacro.x) * (1.0 - cMacro.x);
    float domeMeso = 1.0 - (1.0 - cMeso.x) * (1.0 - cMeso.x);
    float domeFine = 1.0 - (1.0 - cFine.x) * (1.0 - cFine.x);
    float crownH = (domeMacro * wMacro + domeMeso * wMeso + domeFine * wFine) / (wMacro + wMeso + wFine);

    // Analytic dome derivatives create sunlit crown tops and crisp dark inter-crown crevices
    vec3 gMacro = (2.0 * (1.0 - cMacro.x)) * cMacro.yzw * wMacro;
    vec3 gMeso = (2.0 * (1.0 - cMeso.x)) * cMeso.yzw * wMeso;
    vec3 gFine = (2.0 * (1.0 - cFine.x)) * cFine.yzw * wFine;
    canopyGradWorld = (gMacro * 0.95 + gMeso * 1.35 + gFine * 1.15) * canopyAltWeight;

    float crownCrevice = smoothstep(0.18, 0.84, crownH);
    canopyCrownAO = mix(1.0, mix(0.62, 1.12, crownCrevice), canopyAltWeight * 0.86);

    // Hue-preserving sunlit crown highlight vs deep shaded inter-crown crevice modulation
    vec3 shadeTint = mix(vec3(0.58, 0.68, 0.62), vec3(0.48, 0.62, 0.56), rainforestZone);
    vec3 sunlitTint = mix(vec3(1.14, 1.16, 0.96), vec3(1.10, 1.22, 0.94), rainforestZone);
    landAlbedo *= mix(vec3(1.0), mix(shadeTint, sunlitTint, crownCrevice), canopyAltWeight * 0.55);

    vec3 deepCanopyCol = mix(vec3(0.036, 0.132, 0.044), vec3(0.026, 0.122, 0.056), rainforestZone);
    vec3 sunlitCrownCol = mix(vec3(0.118, 0.268, 0.072), vec3(0.142, 0.320, 0.092), rainforestZone);
    vec3 crownPalette = mix(deepCanopyCol, sunlitCrownCol, crownCrevice);
    landAlbedo = mix(landAlbedo, crownPalette, canopyAltWeight * max(forestMask * 0.24, rainforestZone * 0.38));
  }

  // Micro-roughness fusion
  float baseRough = uHasRoughnessMap > 0.5 ? texture2D(uRoughnessMap, safeEqUv).r : 0.80;
  float procRough = 0.78;
  procRough = mix(procRough, 0.94, max(forestMask, canopyDensity));
  procRough = mix(procRough, 0.83, cliffMask);
  procRough = mix(procRough, 0.48, snowMask);
  procRough = mix(procRough, 0.22, wetShore);
  float landRoughness = mix(baseRough, procRough, clamp(detailWeight * 0.65 + (1.0 - uHasRoughnessMap), 0.0, 1.0));

  // Build world-space tangent frame aligned with East (+lon) and North (+lat)
  vec3 refUp = abs(sphereDir.y) < 0.98 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(refUp, geomNormal));
  vec3 B = cross(geomNormal, T);

  // Analytic procedural gradient: slope-gated meso/ridge relief + crisp cliff micro-grain + dune ripples + fine grass bump
  vec3 flatGrassGrad = grassMicroGrad.yzw * (lowlandTemperate * lowAltSharp * 0.44);
  vec3 duneRippleGrad = vec3(0.76, 0.22, 0.61) * (duneRippleCos * aridRegion * (1.0 - cliffMask) * lowAltSharp * 0.36);
  vec3 procGrad =
      fbmMeso.yzw * mix(0.24, 0.12, snowMask) * reliefSlopeGate +
      ridgedCliff.yzw * (0.30 + 0.92 * cliffMask) * reliefSlopeGate +
      triDetail.yzw * (0.05 + 0.16 * reliefSlopeGate + 0.38 * cliffMask + 0.16 * forestMask) +
      cliffMicroGrad +
      flatGrassGrad +
      duneRippleGrad;

  // Combine global + regional 4K tangent-space normal map with strong, crisp authority
  vec3 macroNormalPerturb = vec3(0.0);
  if (macroNormalActive > 0.001) {
    float normalGain = mix(1.08, 1.76, regionNormalBlend) * mix(1.0, 1.15, closeUpMask) * macroNormalActive;
    macroNormalPerturb = (T * macroNormalTS.x + B * macroNormalTS.y) * normalGain;
  }

  vec3 landTangGrad = procGrad - geomNormal * dot(procGrad, geomNormal);
  vec3 canopyTangGrad = canopyGradWorld - geomNormal * dot(canopyGradWorld, geomNormal);
  vec3 closeMicroTang = closeMicroGrad - geomNormal * dot(closeMicroGrad, geomNormal);
  float closeBumpBoost = 1.0 - smoothstep(0.35, 3.2, uCameraAlt);
  float bumpStrength = mix(0.055, mix(0.24, 0.38, closeBumpBoost), detailWeight) * (mix(0.45, 0.95, reliefSlopeGate) + 1.35 * cliffMask) * (1.0 - 0.42 * snowMask);
  float canopyBumpGain = mix(0.28, 0.48, 1.0 - smoothstep(0.4, 3.8, uCameraAlt));
  float closeMicroBump = mix(0.10, 0.24, ultraCloseSharp) * (1.0 - canopyAltWeight * 0.45);
  vec3 landNormal = normalize(geomNormal + macroNormalPerturb - landTangGrad * bumpStrength - canopyTangGrad * canopyBumpGain - closeMicroTang * closeMicroBump);

  // -------------------------------------------------------------------------
  // 2b) Slope-Gated Multi-Scale Relief Self-Shadowing & Deep Valley Cavity AO
  // -------------------------------------------------------------------------
  vec3 sunTangent = sunDir - sphereDir * dot(sunDir, sphereDir);
  float sunTanLen = length(sunTangent);
  vec3 sunStepDir = sunTanLen > 1e-4 ? (sunTangent / sunTanLen) : T;

  // Strictly slope-gated relief self-shadowing: flat lowlands stay clean & luminous, mountains carve deep shadows
  float reliefMask = reliefSlopeGate;
  float ridgeHere = ridgedCliff.x;
  float ridgeTowardSun = clamp(ridgedCliff.x + dot(ridgedCliff.yzw, sunStepDir) * 0.78, 0.0, 1.0);
  float ridgeSlopeShadow = clamp((ridgeTowardSun - ridgeHere) * (1.90 + 2.50 * cliffMask) * (1.0 - 0.40 * snowMask), 0.0, 1.0) * reliefMask;
  float mesoSlopeShadow = clamp(dot(fbmMeso.yzw, sunStepDir) * (0.95 + 1.45 * cliffMask), 0.0, 1.0) * reliefMask;

  // Crisp macro-normal directional self-shadowing (damped on flat lowlands, deep on leeward mountain faces)
  float macroShadowGain = mix(0.82, 1.62, reliefMask);
  float macroSunDot = dot(normalize(geomNormal + macroNormalPerturb * macroShadowGain), sunDir);
  float geomSunDot = dot(geomNormal, sunDir);
  float macroSelfShadow = smoothstep(-0.04, 0.26, macroSunDot) * smoothstep(-0.08, 0.20, geomSunDot);

  // Combine directional ridge + meso shadow with grazing-angle sun factor (zero floor on flat terrain)
  float lowSunBoost = mix(1.90, 1.08, smoothstep(0.06, 0.68, sunElev));
  float combinedReliefShadow = clamp(ridgeSlopeShadow * 0.94 + mesoSlopeShadow * 0.58, 0.0, 1.0);
  float ridgeShadow = 1.0 - clamp(combinedReliefShadow * lowSunBoost * mix(0.38, 0.82, detailWeight) * max(cliffMask, reliefMask), 0.0, 0.88);
  float canopySunShadow = clamp(dot(canopyTangGrad, sunStepDir) * 0.95, 0.0, 0.52) * canopyAltWeight;
  float terrainSelfShadow = clamp(ridgeShadow * mix(0.12, 1.0, macroSelfShadow) * (1.0 - canopySunShadow), 0.04, 1.0);

  // Deep valley & cliff-fracture cavity AO (strictly slope-gated so flat lowlands never get dark blotches)
  float valleyDepthFactor = (1.0 - smoothstep(0.05, 0.48, landElev)) * reliefMask;
  float rawCavity = clamp(
    mix(0.62, 0.34, max(closeUpMask, lowAltSharp)) + 0.40 * ridgeHere + 0.16 * triDetail.x + 0.12 * fbmMeso.x - valleyDepthFactor * 0.24 - wetShore * 0.14,
    0.22,
    1.0
  );
  float cavityAO = mix(
    1.0,
    rawCavity,
    mix(0.45, 1.0, detailWeight) * max(cliffMask, reliefMask)
  ) * canopyCrownAO * mix(1.0, 0.84, wetShore * 0.65);

  // -------------------------------------------------------------------------
  // 2c) Continuous Distance-Adaptive 4-Octave PBR Splatting (64x -> 256x -> 1024x -> 3200x)
  // -------------------------------------------------------------------------
  vec3 nAbs = abs(geomNormal);
  vec2 baseDomUv = (nAbs.y >= nAbs.x && nAbs.y >= nAbs.z)
    ? worldScaled.xz
    : ((nAbs.x >= nAbs.z) ? worldScaled.zy : worldScaled.xy);
  // Precompute continuous screen-space derivatives outside non-uniform branches
  vec2 baseDomDx = dFdx(baseDomUv);
  vec2 baseDomDy = dFdy(baseDomUv);

  float splatAltFade = 1.0 - smoothstep(4.5, 14.0, uCameraAlt);
  float splatMicroBlend = 1.0 - smoothstep(0.35, 4.20, uCameraAlt);
  if (uHasSplatAtlas > 0.5 && splatAltFade > 0.005 && oceanMask < 0.995) {
    // Choose dominant ground, rock, and snow/shore tiles for this fragment
    float groundTile = 3.0; // temperate_meadow
    if (aridRegion > 0.42) {
      groundTile = 6.0; // desert_dunes
    } else if (ashlandBelt > 0.35) {
      groundTile = 5.0; // ashland_gravel
    } else if (wetlandZone > 0.38 || (siltMask > 0.58 && fbmMeso.x < 0.46)) {
      groundTile = 8.0; // marsh_peat
    } else if (rainforestZone > 0.38 || forestMask > 0.38 || borealLat > 0.45) {
      groundTile = 2.0; // boreal_taiga / deep canopy
    }

    float rockTile = 0.0; // granite_cliff
    if (ashlandBelt > 0.35) {
      rockTile = 4.0; // volcanic_basalt
    } else if ((coastMask > 0.25 || landElev < 0.22) && borealLat < 0.45) {
      rockTile = 7.0; // karst_limestone / sandstone
    }

    float accentTile = coastMask > 0.35 && snowMask < 0.25 ? 9.0 : 1.0; // river_pebble vs alpine_snow
    float accentW = coastMask > 0.35 && snowMask < 0.25 ? coastMask : snowMask;
    float roadW = clamp(roadMask * uShowRoads * (1.0 - cliffMask * 0.85) * 0.28 * closeDetailFade, 0.0, 0.28);
    float groundW = max(1.0 - cliffMask - accentW - roadW, 0.05);

    // Continuous logarithmic octave index from uCameraAlt, guarded by screen-space pixel footprint
    // so 480px splat tiles stay razor-sharp (Mip 1-4) at every altitude & horizon angle without collapsing to flat mips
    float octAlt = clamp(log2(max(8.0 / max(uCameraAlt, 0.04), 1.0)), 0.0, 3.0);
    float pxFoot = max(length(baseDomDx), length(baseDomDy));
    float idealScale = clamp(0.14 / max(pxFoot, 1e-6), 64.0, 3200.0);
    float octFoot = clamp(log2(idealScale / 64.0) * 0.5, 0.0, 3.0);
    float oct = min(octAlt, octFoot);
    float octBase = floor(min(oct, 2.999));
    float octIdx0 = octBase;
    float octIdx1 = min(octBase + 1.0, 3.0);
    float octFrac = smoothstep(0.06, 0.94, oct - octBase);
    // At ultra-low altitude (oct >= 2.99), keep 82% finest 3200x octave + 18% 1024x meso richness
    if (oct >= 2.999) {
      octFrac = 0.82;
    }

    // Smooth organic UV domain warp to break periodic grid repetition across all 4 octaves
    vec2 organicWarp = (fbmMeso.yz * 0.26 + triDetail.yz * 0.11) * (1.0 - roadW * 0.90);

    float secTile = rockTile;
    float secW = cliffMask;
    if (roadW > 0.12) {
      secTile = 10.0;
      secW = roadW * 1.35;
    } else if (accentW > cliffMask && accentW > 0.15) {
      secTile = accentTile;
      secW = accentW;
    }

    vec3 splatAlbedo;
    vec3 splatNorTS;
    vec3 splatRH;

    if (secW > 0.08 && groundW > 0.08) {
      // Mixed ground + cliff/road/accent: continuous 2-octave cross-fade for both layers + height-blend
      vec3 gAlb0, gNor0, gRh0, gAlb1, gNor1, gRh1;
      sampleSplatOctave(baseDomUv, baseDomDx, baseDomDy, organicWarp, octIdx0, groundTile, 0.0, gAlb0, gNor0, gRh0);
      sampleSplatOctave(baseDomUv, baseDomDx, baseDomDy, organicWarp, octIdx1, groundTile, 0.0, gAlb1, gNor1, gRh1);
      vec3 alb0 = mix(gAlb0, gAlb1, octFrac);
      vec3 nor0 = normalize(mix(gNor0, gNor1, octFrac));
      vec3 rh0 = mix(gRh0, gRh1, octFrac);

      vec3 sAlb0, sNor0, sRh0, sAlb1, sNor1, sRh1;
      sampleSplatOctave(baseDomUv, baseDomDx, baseDomDy, organicWarp, octIdx0, secTile, roadW, sAlb0, sNor0, sRh0);
      sampleSplatOctave(baseDomUv, baseDomDx, baseDomDy, organicWarp, octIdx1, secTile, roadW, sAlb1, sNor1, sRh1);
      vec3 alb1 = mix(sAlb0, sAlb1, octFrac);
      vec3 nor1 = normalize(mix(sNor0, sNor1, octFrac));
      vec3 rh1 = mix(sRh0, sRh1, octFrac);

      float hA = groundW + rh0.g;
      float hB = secW + rh1.g;
      float hMax = max(hA, hB) - 0.16;
      float wA = max(hA - hMax, 0.0);
      float wB = max(hB - hMax, 0.0);
      float wInv = 1.0 / max(wA + wB, 1e-4);
      float bA = wA * wInv;
      float bB = wB * wInv;

      splatAlbedo = alb0 * bA + alb1 * bB;
      splatNorTS = normalize(nor0 * bA + nor1 * bB);
      splatRH = rh0 * bA + rh1 * bB;
    } else {
      // Single dominant material: strictly 2 adjacent octave samples (constant 6 texture reads)
      float domTile = (secW >= groundW) ? secTile : groundTile;
      float domRoad = (secW >= groundW) ? roadW : 0.0;
      vec3 alb0, nor0, rh0;
      vec3 alb1, nor1, rh1;
      sampleSplatOctave(baseDomUv, baseDomDx, baseDomDy, organicWarp, octIdx0, domTile, domRoad, alb0, nor0, rh0);
      sampleSplatOctave(baseDomUv, baseDomDx, baseDomDy, organicWarp, octIdx1, domTile, domRoad, alb1, nor1, rh1);

      // Cross-fade adjacent octaves with subtle high-frequency detail crispness preservation
      float microLumaMod = clamp(dot(alb1, vec3(0.333)) * 1.95, 0.68, 1.32);
      vec3 detailRich0 = alb0 * mix(1.0, microLumaMod, 0.35);
      splatAlbedo = mix(detailRich0, alb1, octFrac);
      splatNorTS = normalize(mix(nor0, nor1, clamp(octFrac * 0.85 + 0.15, 0.0, 1.0)));
      splatRH = mix(rh0, rh1, octFrac);
    }

    // Preserve macro biome hue/luminance while injecting razor-sharp PBR micro-detail
    float greenDominance = smoothstep(0.015, 0.065, macroAlbedo.g - max(macroAlbedo.r, macroAlbedo.b));
    float splatAlbedoStrength = mix(0.30, 0.92, splatMicroBlend) * splatAltFade;
    float splatLumaMod = clamp(dot(splatAlbedo, vec3(0.333)) * 2.18, 0.62, 1.40);
    float hueKeep = mix(0.54, 0.86, greenDominance) * (1.0 - roadW);
    vec3 harmonizedSplat = mix(splatAlbedo, landAlbedo * splatLumaMod, hueKeep);
    // Keep lush deep emerald forest carpet vibrant on wooded island lowlands
    vec3 emeraldBoost = vec3(landAlbedo.r * 0.84, landAlbedo.g * 1.18, landAlbedo.b * 0.86) * splatLumaMod;
    harmonizedSplat = mix(harmonizedSplat, emeraldBoost, greenDominance * (1.0 - cliffMask) * (1.0 - roadW) * 0.55);
    harmonizedSplat = mix(harmonizedSplat, max(harmonizedSplat, landAlbedo * 0.92), snowMask * 0.72);
    landAlbedo = mix(landAlbedo, harmonizedSplat, splatAlbedoStrength);
    landAlbedo *= mix(1.0, 0.78, wetShore * 0.35 * (1.0 - greenDominance * 0.65) * splatAltFade);

    float splatRough = clamp(mix(splatRH.r, 0.24, wetShore), 0.18, 0.98);
    landRoughness = mix(landRoughness, splatRough, splatAltFade * 0.78);

    float splatNormalGain = mix(1.08, 2.10, lowAltSharp) * splatAltFade * mix(0.88, 1.36, max(cliffMask, reliefMask));
    landNormal = normalize(landNormal + (T * splatNorTS.x + B * splatNorTS.y) * splatNormalGain);
    cavityAO = mix(cavityAO, min(cavityAO, splatRH.b), splatAltFade * mix(0.18, 0.74, max(cliffMask, reliefMask)));
  }

  // High-altitude 2D border mask (smoothly fades out below uCameraAlt < 1.8)
  if (uHasBorderMask > 0.5 && uShowBorders > 0.5) {
    float borderAltFade = 0.0;
    if (borderAltFade > 0.005) {
      vec4 borderSample = texture2D(uBorderMaskMap, safeEqUv);
      landAlbedo = mix(landAlbedo, borderSample.rgb, borderSample.a * borderAltFade * 0.78);
    }
  }

  // -------------------------------------------------------------------------
  // 2.9) Google Earth Satellite Spectral Calibration & Fractal Hydraulic Erosion
  // -------------------------------------------------------------------------
  {
    // Multi-frequency dendritic gully & scree micro-relief (gives instant orbital planet scale)
    float scaleG = max(uPlanetRadius, 1.0);
    float g1 = 1.0 - abs(psNoise3D(sphereDir * (scaleG * 48.0) + vec3(2.3, 5.1, 1.7)) * 2.0 - 1.0);
    float g2 = 1.0 - abs(psNoise3D(sphereDir * (scaleG * 135.0) + vec3(-4.1, 1.9, 6.2)) * 2.0 - 1.0);
    float g3 = psNoise3D(sphereDir * (scaleG * 310.0) + vec3(7.4, -3.2, 2.8));
    float gullyRidge = pow(clamp(g1 * 0.58 + g2 * 0.42, 0.0, 1.0), 2.1);
    float microGrain = (g3 - 0.5) * mix(0.14, 0.22, detailWeight);

    // Eliminate cartoon pastel greens & parchment yellows -> consistent Earth-observation reflectance at ALL altitudes
    float satLuma = dot(landAlbedo, vec3(0.2126, 0.7152, 0.0722));
    float greenExcess = clamp((landAlbedo.g - max(landAlbedo.r, landAlbedo.b)) * 3.8, 0.0, 1.0);
    // Combine RGB greenness with true biome forestMask so orbital views match close-up deep emerald forests
    // Temperate humid lowlands (non-arid, non-snow) stay rich olive-emerald even at oblique horizon views
    float temperateHumid = (1.0 - smoothstep(0.18, 0.46, aridWeight)) * (1.0 - aridRegion) * (1.0 - snowMask) * (1.0 - cliffMask * 0.7);
    float trueForestMix = clamp(max(greenExcess, max(forestMask * 0.92 + rainforestZone * 0.85, temperateHumid * 0.52)), 0.0, 1.0) * (1.0 - snowMask) * (1.0 - aridRegion * 0.82);
    vec3 realForestCol = mix(vec3(0.032, 0.098, 0.036), vec3(0.105, 0.185, 0.062), clamp(g1 * 0.65 + g3 * 0.35, 0.0, 1.0));
    landAlbedo = mix(landAlbedo, realForestCol, trueForestMix * 0.72);

    // Only true arid/semi-arid steppes get weathered ochre soil — never wash temperate greens yellow
    float palePlain = smoothstep(0.28, 0.62, satLuma) * (1.0 - snowMask) * (1.0 - trueForestMix * 0.95) * smoothstep(0.18, 0.48, aridWeight + aridRegion);
    vec3 weatheredSoil = mix(vec3(0.18, 0.155, 0.115), vec3(0.24, 0.20, 0.145), clamp(g2 * 0.6 + g3 * 0.4, 0.0, 1.0));
    landAlbedo = mix(landAlbedo, weatheredSoil, palePlain * 0.38);

    // Preserve natural satellite vegetation chroma across all altitudes without muddying greens
    float newLuma = dot(landAlbedo, vec3(0.2126, 0.7152, 0.0722));
    landAlbedo = mix(vec3(newLuma), landAlbedo, 0.92);

    // Carve dark erosion gullies & rocky talus streaks into slopes and foothills
    float erosionDarken = mix(1.0, 0.66 + 0.42 * gullyRidge, clamp(slope * 2.4 + reliefMask * 0.55, 0.0, 0.92) * (1.0 - snowMask * 0.65));
    landAlbedo *= erosionDarken * (1.0 + microGrain);

    // Crisp alpine snow clinging inside jagged mountain couloirs & ridges
    float alpineCreviceSnow = smoothstep(0.32, 0.78, gullyRidge) * smoothstep(0.32, 0.60, landElev) * (1.0 - smoothstep(0.48, 0.88, slope));
    landAlbedo = mix(landAlbedo, vec3(0.78, 0.82, 0.87), alpineCreviceSnow * 0.44 * (1.0 - oceanMask));
    // Cinematic cool-teal Rayleigh valley mist for monumental alpine mountain depth
    float viewNdotV = max(dot(sphereDir, V), 0.001);
    float valleyHaze = (1.0 - smoothstep(0.04, 0.52, landElev)) * pow(1.0 - viewNdotV, 1.35) * (1.0 - oceanMask);
    landAlbedo = mix(landAlbedo, vec3(0.19, 0.35, 0.46), clamp(valleyHaze * 0.34, 0.0, 0.28));
  }

  // -------------------------------------------------------------------------
  // 3) Ocean & Inland Lake Bathymetry, Animated Waves, Fresnel Reflection & Surf Foam
  // -------------------------------------------------------------------------
  vec3 oceanBase = vec3(0.02, 0.08, 0.16);
  vec3 oceanNormal = sphereDir;
  float foamMask = 0.0;
  float shallowScatter = 0.0;
  float waveDetailX = 0.5;
  if (oceanMask > 0.005) {
  float depthNorm = clamp((uSeaLevel - vElevNorm) / max(uSeaLevel, 0.05), 0.0, 1.0);
  float lakeDepth = inlandLakeMask * (0.022 + 0.068 * smoothstep(0.035, 0.095, waterHueSignal) + 0.018 * fbmMeso.x);
  depthNorm = max(depthNorm, lakeDepth);
  // Organic continental shelf undulation so shallow turquoise reefs breathe naturally
  float shelfVar = (fbmMeso.x - 0.5) * 0.022;
  float bathyDepth = clamp(depthNorm + shelfVar * smoothstep(0.0, 0.14, depthNorm), 0.0, 1.0);

  // 4-stop physical water column: natural mineral-teal shallows -> deep sapphire shelf -> pelagic blue -> abyssal navy
  float steepShoreDamp = 1.0 - smoothstep(0.020, 0.095, slope);
  float lakeClarityBoost = mix(1.0, 0.86, inlandLakeMask);
  vec3 reefTurquoise = mix(vec3(0.016, 0.072, 0.092), vec3(0.032, 0.115, 0.128), steepShoreDamp) * lakeClarityBoost;
  vec3 shelfTeal = vec3(0.012, 0.052, 0.082) * lakeClarityBoost;
  vec3 midSapphire = vec3(0.005, 0.022, 0.048) * mix(1.0, 1.05, closeUpMask);
  vec3 abyssNavy = vec3(0.002, 0.007, 0.022);

  oceanBase = mix(reefTurquoise, shelfTeal, smoothstep(0.0, 0.095, bathyDepth));
  oceanBase = mix(oceanBase, midSapphire, smoothstep(0.060, 0.24, bathyDepth));
  oceanBase = mix(oceanBase, abyssNavy, smoothstep(0.18, 0.52, bathyDepth));
  // Authentic satellite inland lakes/rivers: deep dark mineral slate-navy absorbing light
  vec3 riverDeepCol = mix(vec3(0.007, 0.024, 0.036), vec3(0.012, 0.038, 0.056), smoothstep(0.02, 0.08, lakeDepth));
  oceanBase = mix(oceanBase, riverDeepCol, inlandLakeMask * mix(0.76, 0.88, smoothstep(0.25, 0.75, altRatio)));
  oceanBase *= mix(1.0, 0.68, riverEdgeRim * 0.75);
  // Smooth sunlit subsurface scattering in gentle shallows (damped at steep/jagged island corners)
  float shallowEdgeRamp = smoothstep(0.004, 0.028, bathyDepth) * (1.0 - smoothstep(0.028, 0.145, bathyDepth));
  shallowScatter = shallowEdgeRamp * steepShoreDamp * smoothstep(-0.02, 0.45, sunElev) * (1.0 - inlandLakeMask * 0.75);
  oceanBase += vec3(0.012, 0.056, 0.062) * shallowScatter * (0.65 + 0.35 * fbmMeso.x);

  if (uHasSplatAtlas > 0.5 && splatAltFade > 0.005 && bathyDepth < 0.12 && oceanMask > 0.01) {
    vec3 bedAlb, bedNor, bedRH;
    sampleSplatAtlas(worldScaled.xz * 2.2, 11.0, bedAlb, bedNor, bedRH);
    float bedVis = (1.0 - smoothstep(0.0, 0.050, bathyDepth)) * splatAltFade * mix(0.12, 0.24, inlandLakeMask);
    oceanBase = mix(oceanBase, bedAlb * vec3(0.42, 0.65, 0.62), bedVis);
  }

  TemporalFieldSample tfWater = evalTemporalField(sphereDir, uTime);
  float wTime = tfWater.effectiveTime;
  // Fine multi-scale animated 3D wave normal perturbation: crisp ripples without blobby white patches
  float scaleFactor = uPlanetRadius * max(uDetailScale, 0.2);
  float closeWaveFreqBoost = mix(1.0, 1.85, ultraCloseSharp);
  vec3 waveCoordA = sphereDir * (scaleFactor * 42.0 * closeWaveFreqBoost) + vec3(wTime * 0.22, wTime * 0.09, -wTime * 0.18);
  vec3 waveCoordB = sphereDir * (scaleFactor * 115.0 * closeWaveFreqBoost) + vec3(-wTime * 0.34, wTime * 0.20, wTime * 0.27);
  vec3 waveCoordC = sphereDir * (scaleFactor * 270.0 * closeWaveFreqBoost) + vec3(wTime * 0.48, -wTime * 0.28, wTime * 0.36);
  vec4 waveA = psNoise3DGrad(waveCoordA);
  vec4 waveB = psNoise3DGrad(waveCoordB);
  vec4 waveC = psNoise3DGrad(waveCoordC);
  vec3 waveGrad = waveA.yzw * 0.38 + waveB.yzw * 0.36 + waveC.yzw * (0.26 + 0.14 * inlandLakeMask);
  vec3 waveTang = waveGrad - sphereDir * dot(waveGrad, sphereDir);
  float freezeWaveBoost = mix(1.0, 1.58, tfWater.freezeWeight);
  float waveAmp = mix(0.014, 0.068, detailWeight) * mix(1.0, 0.80, shallowScatter * 0.40) * mix(1.0, 0.68, inlandLakeMask) * freezeWaveBoost;
  oceanNormal = normalize(sphereDir - waveTang * waveAmp);
  waveDetailX = waveB.x * 0.50 + waveC.x * 0.50;

  // Frozen stasis ocean: glass-ice specular frost on sculpted frozen crests
  if (tfWater.freezeWeight > 0.02) {
    float frostCrest = smoothstep(0.42, 0.82, waveDetailX);
    oceanBase = mix(oceanBase, vec3(0.46, 0.66, 0.82), tfWater.freezeWeight * (0.28 + 0.34 * frostCrest));
  }
  // Retro-echo submerged continental shelf & ancient geometric ruins silhouette (zero extra samplers)
  if (tfWater.echoDepth > 0.02 && bathyDepth < 0.42) {
    float shelfMask = (1.0 - smoothstep(0.05, 0.40, bathyDepth)) * (1.0 - inlandLakeMask);
    float echoRidges = psRidgedFbm3D(sphereDir * (uPlanetRadius * 18.0));
    float echoGeom = abs(sin(sphereDir.x * 260.0)) * abs(sin(sphereDir.z * 260.0));
    float ruinSilhouette = smoothstep(0.46, 0.84, echoRidges * 0.72 + echoGeom * 0.42);
    float revealGain = mix(0.32, 0.95, uObserverFilter.w);
    oceanBase = mix(oceanBase, vec3(0.24, 0.21, 0.16), shelfMask * ruinSilhouette * tfWater.echoDepth * revealGain * 0.42);
  }

  // Crisp sunlit whitewater shoreline foam (organic broken surf lace, zero uniform chalky outline)
  float foamPatch = psNoise3D(sphereDir * (uPlanetRadius * 28.0) + vec3(2.1, -1.4, 3.7));
  float foamNoise = psNoise3D(sphereDir * (uPlanetRadius * 72.0) + vec3(wTime * 0.32, 0.0, -wTime * 0.26));
  float shoreWidth = mix(0.009, 0.024, foamPatch);
  float shoreBand = 1.0 - smoothstep(0.0, shoreWidth, depthNorm);
  float innerLace = 1.0 - smoothstep(0.0, shoreWidth * 0.38, depthNorm);
  float waveBreak = sin(depthNorm * 380.0 - wTime * 2.2 + foamNoise * 5.8) * 0.5 + 0.5;
  float foamBreakup = smoothstep(0.38, 0.76, waveBreak * 0.48 + foamNoise * 0.44 + foamPatch * 0.28);
  float foamEdgeSoft = smoothstep(0.001, 0.006, depthNorm);
  foamMask = clamp((shoreBand * foamBreakup + innerLace * smoothstep(0.40, 0.82, foamNoise) * 0.12) * mix(0.28, 0.64, detailWeight) * mix(0.20, 1.0, steepShoreDamp) * foamEdgeSoft, 0.0, 0.48);
  }
  vec3 foamColor = vec3(0.92, 0.96, 0.98);

  // -------------------------------------------------------------------------
  // 4) Cinema-Grade Direct Sunlight, Cool-Indigo Shadow Bounce & Terminator
  // -------------------------------------------------------------------------
  // Grazing Fresnel sky/mountain reflection on physical water surface (zero extra samplers)
  if (oceanMask > 0.005) {
    float waterNdotV = max(dot(oceanNormal, V), 0.001);
    float waterFresnel = pow(1.0 - waterNdotV, 3.8) * (1.0 - foamMask * 0.85);
    vec3 skyReflectCol = mix(vec3(0.14, 0.28, 0.38), vec3(0.28, 0.44, 0.54), smoothstep(-0.05, 0.45, sunElev));
    oceanBase = mix(oceanBase, skyReflectCol, clamp(waterFresnel * 0.58, 0.0, 0.52));
  }
  vec3 N = normalize(mix(landNormal, oceanNormal, oceanMask));
  float waterRough = mix(0.065, 0.145, inlandLakeMask);
  float roughness = mix(landRoughness, mix(waterRough, 0.38, foamMask), oceanMask);
  vec3 baseColor = mix(landAlbedo, mix(oceanBase, foamColor, foamMask), oceanMask);
  vec3 F0 = mix(vec3(0.035), vec3(0.022), oceanMask);

  vec3 sunColor = computeSunColor(sunElev);
  float dayMask = smoothstep(-0.10, 0.12, sunElev);
  // Subtle drifting cinematic cloud-shadow dapple across mountains, forests, and lakes at low altitude
  float cloudDappleNoise = psNoise3D(sphereDir * (uPlanetRadius * 5.2) + vec3(uTime * 0.012, 0.0, -uTime * 0.009));
  float cloudDapple = mix(1.0, mix(0.74, 1.06, smoothstep(0.28, 0.72, cloudDappleNoise)), closeUpMask * dayMask * 0.78);
  float NdotL = max(dot(N, sunDir), 0.0) * cloudDapple;
  float NdotV = max(dot(N, V), 0.001);
  vec3 H = normalize(sunDir + V);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);

  // Cook-Torrance specular (soft-capped on narrow inland channels to prevent harsh white blowout)
  float D = ggxDistribution(NdotH, roughness);
  float G = smithGeometry(NdotV, NdotL, roughness);
  vec3 F = fresnelSchlick(HdotV, F0);
  vec3 specBRDF = min((D * G * F) / (4.0 * NdotV * NdotL + 0.001), vec3(mix(3.2, 1.65, inlandLakeMask)));

  // Physical dual-scale water wave glints (crisp solar sparkle + shallow-water emerald refraction sheen)
  float capillarySparkle = min(ggxDistribution(NdotH, 0.042) * 0.095, 1.85) * (0.40 + 0.60 * smoothstep(0.32, 0.82, waveDetailX));
  float broadWaveSheen = min(ggxDistribution(NdotH, 0.22) * 0.20, 0.58);
  float waterFresnelGlint = fresnelSchlick(NdotV, vec3(0.032)).r;
  float riverGlintDamp = mix(1.0, 0.84, inlandLakeMask);
  float oceanGlint = oceanMask * (1.0 - foamMask) * (broadWaveSheen + capillarySparkle) * waterFresnelGlint * riverGlintDamp;
  // Natural satellite mineral-teal shallow coastal shelf (zero cartoon neon outline)
  baseColor = mix(baseColor, mix(baseColor, vec3(0.012, 0.048, 0.058), clamp(coastMask * 0.32 + wetShore * 0.16, 0.0, 0.26)), oceanMask * (1.0 - foamMask));
  vec3 kD = (vec3(1.0) - F);

  // Sun-shifted volumetric cloud-to-surface shadows across ALL continental, provincial & lakeside scales
  float cloudDeckAlt = max(uCloudRadius - uPlanetRadius, uPlanetRadius * 0.022);
  float cloudShadowAltFade = smoothstep(0.06, 0.45, uCameraAlt) * mix(0.76, 1.0, smoothstep(0.6, 3.2, uCameraAlt));
  float cloudShadowFactor = 1.0;
  if (cloudShadowAltFade > 0.004 && dayMask > 0.004) {
    float sinSunElev = max(sunElev, 0.16);
    float cloudProjStep = clamp((cloudDeckAlt / max(uPlanetRadius, 1.0)) / sinSunElev, 0.012, 0.090);
    vec3 cloudShadowDir = normalize(sphereDir + sunStepDir * cloudProjStep);
    float effCloudOp = max(uCloudOpacity, 0.58);
    float cloudShadowDens = psSampleCloudShadow(cloudShadowDir, uTime, max(uCloudCoverage, 0.48));
    float shadowStrength = clamp(cloudShadowDens * effCloudOp * cloudShadowAltFade * smoothstep(-0.04, 0.22, sunElev), 0.0, 1.0);
    // Dramatic dappled cloud shadows breaking up flat sunlit terrain & lakes
    float maxDarken = mix(0.56, 0.64, oceanMask);
    cloudShadowFactor = 1.0 - shadowStrength * maxDarken;
  }

  float directShadow = mix(terrainSelfShadow, 1.0, oceanMask) * cloudShadowFactor;
  vec3 directLight = (kD * baseColor / 3.14159265 + specBRDF + vec3(oceanGlint)) * sunColor * (NdotL * 3.10 * dayMask * directShadow);

  // Cinema contrast: deep cool-indigo sky bounce in shadowed valleys vs warm sunlit ridge crests
  vec3 shadowIndigo = mix(vec3(0.012, 0.028, 0.074), vec3(0.095, 0.24, 0.62), smoothstep(-0.14, 0.42, sunElev));
  vec3 horizonBounce = mix(vec3(0.036, 0.024, 0.046), vec3(0.44, 0.34, 0.24), smoothstep(-0.14, 0.28, sunElev));
  float skyUp = dot(N, sphereDir) * 0.5 + 0.5;
  vec3 hemiAmbient = mix(horizonBounce * 0.20, shadowIndigo * 0.62, skyUp);

  // Atmospheric cool-indigo fill tucked into deep shadowed mountain faces & leeward valleys (never flat mud)
  float valleyShadowMask = (1.0 - smoothstep(0.02, 0.42, NdotL * directShadow)) * (1.0 - oceanMask);
  vec3 valleySapphireBounce = vec3(0.052, 0.165, 0.48) * valleyShadowMask * (0.40 + 0.60 * skyUp) * mix(0.20, 0.60, dayMask) * (0.48 + 0.52 * (1.0 - cavityAO));

  // Warm-golden sunlit ridge crest rim/bounce on elevated sun-facing slopes
  float ridgeCrestMask = smoothstep(0.38, 0.82, ridgeHere) * smoothstep(0.14, 0.56, landElev + slope * 0.62) * (1.0 - oceanMask);
  float sunlitCrestFace = smoothstep(0.22, 0.70, NdotL) * directShadow * dayMask;
  float grazingRim = pow(1.0 - NdotV, 2.0) * 0.58 + 0.42;
  vec3 sunlitRidgeGold = vec3(0.24, 0.20, 0.12) * ridgeCrestMask * sunlitCrestFace * grazingRim * mix(0.35, 0.85, closeUpMask);

  // Twilight terminator golden-amber raking light on sunlit alpine peaks & gentle horizon alpenglow
  float terminatorBand = exp(-pow((sunElev + 0.01) * 6.8, 2.0));
  vec3 twilightBounce = vec3(0.60, 0.26, 0.11) * terminatorBand * (0.28 + 0.72 * skyUp) * 0.30;
  float rakingZone = exp(-pow((sunElev - 0.045) * 5.0, 2.0));
  float alpinePeakMask = smoothstep(0.26, 0.74, landElev + slope * 0.40) * (1.0 - oceanMask);
  float rakingSunFace = smoothstep(0.02, 0.44, NdotL) * terrainSelfShadow * cloudShadowFactor;
  vec3 alpineRakingGold = vec3(1.36, 0.66, 0.23) * alpinePeakMask * rakingZone * rakingSunFace * (0.42 + 0.58 * snowMask) * 0.54;

  // Deep shadow contrast: keep shadowed slopes crisp and atmospheric rather than washed-out
  float ambientDayScale = mix(0.12, 0.38, dayMask);
  vec3 cloudShadowSkyTint = mix(vec3(0.84, 0.92, 1.08), vec3(1.0), cloudShadowFactor);
  vec3 ambientLight = baseColor * (hemiAmbient * ambientDayScale * cloudShadowSkyTint + twilightBounce + valleySapphireBounce) * mix(cavityAO, 1.0, oceanMask)
                    + baseColor * (alpineRakingGold + sunlitRidgeGold);

  // Subtle warm-amber micro-speckle settlement glow on twilight/night lowlands (ndotl < 0.02, realistic satellite feel)
  float twilightNightMask = smoothstep(0.02, -0.14, min(sunElev, dot(geomNormal, sunDir))) * (1.0 - oceanMask);
  vec3 nocturnalGlow = vec3(0.0);
  if (twilightNightMask > 0.002) {
    float habitableMask = (1.0 - smoothstep(0.04, 0.28, landElev)) * (1.0 - smoothstep(0.04, 0.14, slope)) * (1.0 - snowMask) * (1.0 - aridRegion * 0.65);
    float valleyCoastAffinity = 0.55 + 0.55 * clamp(coastMask + siltMask + riverBankHalo * 0.85, 0.0, 1.0);
    float macroCluster = smoothstep(0.52, 0.78, psNoise3D(sphereDir * 19.5 + vec3(4.2, 1.7, 8.9)));
    float townNodes = pow(smoothstep(0.64, 0.93, psNoise3D(sphereDir * 124.0 + vec3(12.4, 3.1, 7.6))), 1.75);
    float finePinpoints = pow(smoothstep(0.72, 0.95, psNoise3D(sphereDir * 295.0 + vec3(3.7, 8.2, 1.9))), 2.1);
    float nightAltAtten = smoothstep(0.25, 1.4, uCameraAlt);
    float citySignal = habitableMask * valleyCoastAffinity * macroCluster * (townNodes * 0.58 + finePinpoints * 0.62) * nightAltAtten;
    nocturnalGlow = vec3(1.0, 0.66, 0.28) * citySignal * twilightNightMask * 0.34;
  }

  // Ocean, lake & river Fresnel sky reflection (natural sapphire zenith, soft horizon & controlled sun shimmer)
  vec3 R = reflect(-V, oceanNormal);
  float reflUp = clamp(dot(R, sphereDir), 0.0, 1.0);
  float reflSun = pow(max(dot(R, sunDir), 0.0), 54.0) * dayMask * cloudShadowFactor * mix(1.0, 0.42, inlandLakeMask);
  vec3 lakeSkyZenith = shadowIndigo * vec3(1.22, 1.54, 1.96);
  vec3 clearSkyHorizon = mix(vec3(0.22, 0.54, 0.76), horizonBounce * vec3(0.72, 0.88, 1.10), 0.22);
  vec3 lakeSkyHorizon = mix(clearSkyHorizon, vec3(0.16, 0.52, 0.70), 0.44);
  vec3 skyReflCol = mix(lakeSkyHorizon, lakeSkyZenith, pow(reflUp, 0.46)) * mix(0.14, 1.08, dayMask);
  skyReflCol += sunColor * reflSun * 0.42;
  vec3 oceanFresnel = fresnelSchlick(NdotV, vec3(0.030));
  float waterReflGain = mix(1.04, 1.18, closeUpMask) * mix(1.0, 0.82, inlandLakeMask * smoothstep(0.22, 0.65, altRatio));
  vec3 surfaceColor = directLight + ambientLight + nocturnalGlow + oceanMask * (1.0 - foamMask) * skyReflCol * oceanFresnel * waterReflGain;

  // -------------------------------------------------------------------------
  // 5) Real-Time Rayleigh + Mie Aerial Perspective & Low-Altitude Valley Mist
  // -------------------------------------------------------------------------
  float atmoThickness = max(uAtmosphereRadius - uPlanetRadius, uPlanetRadius * 0.045);
  float fragAlt = max(length(vWorldPos - uPlanetCenter) - uPlanetRadius, 0.0);
  float avgAlt = 0.5 * (uCameraAlt + fragAlt);
  float densityFactor = exp(-avgAlt / (atmoThickness * 0.40));

  float hazeOpticalDepth = (viewDist / max(atmoThickness * 4.4, 0.5)) * densityFactor * uAerialHazeStrength;
  float baseHaze = 1.0 - exp(-hazeOpticalDepth * 0.96);

  // Distance-driven provincial & close-up aerial perspective (uCameraAlt < 5.5)
  // Shifts distant mountain ridges softly toward cool sky-blue/horizon haze while keeping foreground/midground rich
  float provAerialMask = 1.0 - smoothstep(2.9, 5.5, uCameraAlt);
  float distExcess = max(viewDist - max(uCameraAlt * 1.35, 0.85), 0.0);
  float obliqueView = pow(clamp(1.0 - abs(dot(V, sphereDir)), 0.0, 1.0), 1.65);
  float provDistHaze = (1.0 - exp(-distExcess * mix(0.045, 0.14, obliqueView) * uAerialHazeStrength)) * provAerialMask;
  float hazeAmount = max(baseHaze * 0.55, provDistHaze * 0.32);

  // Crisp satellite clarity at both orbital and oblique provincial horizons (never wash out lush greens)
  float orbitalAtten = mix(1.0, 0.18, smoothstep(0.28, 1.35, altRatio));
  hazeAmount = clamp(hazeAmount * orbitalAtten, 0.0, 0.42);

  float cosTheta = dot(-V, sunDir);
  float rPhase = psRayleighPhase(cosTheta);
  float mPhase = psMiePhase(cosTheta, 0.74);

  vec3 rayleighHaze = vec3(0.30, 0.58, 0.96) * (0.72 + 0.68 * rPhase);
  vec3 mieHaze = vec3(0.76, 0.78, 0.84) * (0.14 * mPhase);
  vec3 twilightHaze = vec3(0.30, 0.20, 0.24);
  vec3 hazeColor = mix(twilightHaze, rayleighHaze + mieHaze, smoothstep(-0.14, 0.26, sunElev));
  hazeColor *= mix(0.08, 0.92, dayMask);

  // Keep immediate foreground tack-sharp while preserving rich oblique aerial haze on distant ridges
  float nearClear = smoothstep(max(uCameraAlt * 0.65, 0.18), max(uCameraAlt * 1.45, 1.25), viewDist);
  float effectiveHaze = hazeAmount * mix(1.0, nearClear, provAerialMask * 0.82);

  // Gentle low-elevation valley & coastal mist that settles in sheltered basins without washing out foreground
  float mistAltFade = 1.0 - smoothstep(2.7, 5.5, uCameraAlt);
  float valleyMist = 0.0;
  if (mistAltFade > 0.005) {
    float basinElev = (1.0 - smoothstep(0.02, 0.24, landElev)) * (1.0 - oceanMask * 0.75);
    float valleyTrough = clamp((1.0 - ridgedCliff.x * 0.72) * (0.45 + 0.55 * (1.0 - cavityAO)), 0.0, 1.0);
    float humidBias = mix(0.45, 1.10, clamp(forestMask * 0.75 + rainforestZone * 0.85 + coastMask * 0.85 + riverBankHalo, 0.0, 1.0)) * (1.0 - aridRegion * 0.78);
    float mistWisp = psNoise3D(worldScaled * 4.2 + vec3(uTime * 0.03, 0.0, -uTime * 0.025));
    float mistFine = psNoise3D(worldScaled * 11.5 + vec3(-uTime * 0.02, 1.7, uTime * 0.02));
    float mistPatch = smoothstep(0.42, 0.82, mistWisp * 0.62 + mistFine * 0.38);
    float mistDistFade = smoothstep(max(uCameraAlt * 0.82, 0.35), max(uCameraAlt * 1.65, 1.65), viewDist);
    valleyMist = clamp(basinElev * valleyTrough * humidBias * mistPatch * mistAltFade * (0.20 + 0.80 * mistDistFade) * 0.36, 0.0, 0.32);
  }
  vec3 mistCol = mix(vec3(0.42, 0.52, 0.66), vec3(0.68, 0.79, 0.90), dayMask) * mix(vec3(1.0), vec3(1.12, 0.94, 0.82), terminatorBand * 0.6);

  // Wavelength-dependent transmittance extinction on distant ridges + soft valley mist veil
  vec3 transmittance = exp(-vec3(0.20, 0.34, 0.58) * effectiveHaze * 0.92);
  vec3 finalColor = surfaceColor * transmittance + hazeColor * effectiveHaze;
  finalColor = mix(finalColor, mistCol * mix(0.22, 0.95, dayMask), valleyMist);

  // -------------------------------------------------------------------------
  // 5b) Analytic Temporal Phase-Field, Oceanic Memory Tone & Cascade FX
  // Strictly identity fast-path on linear_present land with zero anomalies!
  // -------------------------------------------------------------------------
  if (uTemporalGlobal.x > 0.5) {
    TemporalFieldSample tfSurf = evalTemporalField(sphereDir, uTime);
    float isLinearLand = (1.0 - oceanMask) * step(abs(tfSurf.regimeCode), 0.25) * step(tfSurf.instability, 0.005)
      * step(uTemporalPhaseW.y, 0.005) * step(uTemporalPhaseW.w, 0.005);

    if (isLinearLand < 0.5) {
      float obsReveal = clamp(uObserverFilter.w, 0.0, 1.0);
      float fresnelEdge = pow(1.0 - NdotV, 3.6);
      float lonRad = atan(sphereDir.x, sphereDir.z);
      float latRad = asin(clamp(sphereDir.y, -1.0, 1.0));

      // A) Oceanic memory-tone standing-wave interference (blue ocean stays blue!)
      if (oceanMask > 0.05 && inlandLakeMask < 0.5) {
        float openSea = oceanMask * (1.0 - foamMask) * (1.0 - inlandLakeMask);
        float carrier = max(uTemporalTuning.x, 0.0);
        float waveA = sin(lonRad * 26.0 + uTemporalPhaseW.x * 4.5 + fbmMeso.x * 2.4);
        float waveB = sin(latRad * 20.0 - tfSurf.effectiveTime * 0.24 + fbmMeso.y * 2.0);
        float standing = pow(max(0.0, waveA * waveB * 0.5 + 0.5), 2.6);
        float memGain = carrier * mix(0.07, 0.26, obsReveal) * openSea * (0.38 + 0.62 * dayMask);
        vec3 memTint = mix(vec3(0.48, 0.76, 0.96), vec3(0.82, 0.88, 1.0), uObserverFilter.z);
        finalColor += memTint * standing * memGain;

        float westBias = smoothstep(-0.2, -2.2, lonRad);
        float eastBias = smoothstep(0.2, 2.2, lonRad);
        vec3 iridCol = westBias * vec3(0.68, 0.44, 0.18) + eastBias * vec3(0.22, 0.62, 0.76);
        finalColor += iridCol * fresnelEdge * openSea * mix(0.08, 0.28, obsReveal) * (0.35 + 0.65 * dayMask);
      }

      // B) Past-echo (retro_echo, regimeCode == 1): warm bronze parchment patina + submerged concentric rings
      if (abs(tfSurf.regimeCode - 1.0) < 0.4 && tfSurf.zoneWeight > 0.01) {
        float wPast = tfSurf.zoneWeight;
        float lumP = dot(finalColor, vec3(0.2126, 0.7152, 0.0722));
        finalColor = mix(finalColor, vec3(lumP) * vec3(1.12, 0.98, 0.80), wPast * (1.0 - oceanMask * 0.45) * 0.34);
        float shelfRing = smoothstep(0.68, 0.94, sin(psNoise3D(sphereDir * 24.0) * 16.0 + tfSurf.effectiveTime * 0.35));
        finalColor += vec3(0.76, 0.54, 0.26) * shelfRing * wPast * oceanMask * (0.14 + 0.22 * obsReveal);
      }

      // C) Future-flux (prograde_offset, regimeCode == 2): crisp pearl-cyan & gold prism rim on ridges & coast
      if (abs(tfSurf.regimeCode - 2.0) < 0.4 && tfSurf.prismAmp > 0.01) {
        float ridgeEdge = smoothstep(0.48, 0.86, ridgedCliff.x) * (1.0 - oceanMask) + fresnelEdge * (0.45 + 0.55 * oceanMask);
        float prismWave = 0.5 + 0.5 * sin(lonRad * 30.0 - tfSurf.effectiveTime * 1.4);
        vec3 prismCol = mix(vec3(0.28, 0.82, 0.94), vec3(0.86, 0.72, 0.44), prismWave);
        finalColor += prismCol * ridgeEdge * tfSurf.prismAmp * uTemporalTuning.w * (0.20 + 0.34 * obsReveal) * (0.42 + 0.58 * dayMask);
      }

      // D) Frozen stasis (stasis_asymptote, regimeCode == 3): glacial crystalline rim & frosted specular sheen
      if (tfSurf.freezeWeight > 0.01) {
        vec3 glacialCol = vec3(0.72, 0.88, 1.0);
        float frostFacets = smoothstep(0.52, 0.88, psRidgedFbm3D(sphereDir * 32.0));
        finalColor = mix(finalColor, finalColor * vec3(0.88, 0.97, 1.12) + glacialCol * (fresnelEdge * 0.34 + frostFacets * 0.14), tfSurf.freezeWeight * 0.58);
      }

      // E) Non-physical mirage (non_physical_frame_gated, regimeCode == 4): mist at W=0, alabaster spires when revealed
      if (abs(tfSurf.regimeCode - 4.0) < 0.4 && tfSurf.zoneWeight > 0.01) {
        float mistVeil = tfSurf.zoneWeight * (1.0 - tfSurf.mirageVis) * 0.46;
        finalColor = mix(finalColor, vec3(0.78, 0.83, 0.88) * (0.45 + 0.55 * dayMask), mistVeil);
        if (tfSurf.mirageVis > 0.03) {
          float spireRidges = smoothstep(0.42, 0.84, psRidgedFbm3D(sphereDir * 38.0 + vec3(0.0, uTemporalPhaseW.x * 2.0, 0.0)));
          vec3 alabasterCol = mix(vec3(0.92, 0.88, 0.78), vec3(0.98, 0.86, 0.58), spireRidges);
          finalColor = mix(finalColor, alabasterCol * (0.62 + 0.52 * spireRidges), tfSurf.mirageVis * 0.68);
        }
      }

      // F) Cascade FX: Anchor decay instability ripples
      if (tfSurf.instability > 0.01) {
        float ring = 0.5 + 0.5 * sin(psNoise3D(sphereDir * 22.0) * 18.0 - uTime * 2.4);
        finalColor += vec3(0.85, 0.52, 0.18) * ring * tfSurf.instability * 0.16;
      }

      // G) Cascade FX: Dragon Break / temporal fracture patches
      if (uTemporalPhaseW.y > 0.01) {
        float fPatch = psNoise3D(sphereDir * 9.5 + vec3(uTime * 0.08));
        float seam = smoothstep(0.46, 0.50, fPatch) * (1.0 - smoothstep(0.50, 0.54, fPatch));
        finalColor += vec3(0.78, 0.48, 0.98) * seam * uTemporalPhaseW.y * 0.55;
      }

      // H) Cascade FX: Quantized law override (mechanical brass concentric resonance)
      if (uTemporalPhaseW.z > 0.5 && uTemporalPhaseW.w > 0.01) {
        float gearWave = 0.5 + 0.5 * sin(lonRad * 48.0) * sin(latRad * 48.0);
        finalColor += vec3(0.72, 0.56, 0.24) * gearWave * fresnelEdge * uTemporalPhaseW.w * 0.22;
      }
    }
  }

  // -------------------------------------------------------------------------
  // 5c) Infinite-Possibility Shadow Reality, Lateral Copperplate Mirror & Interactive Lens
  // Zero overhead when W==0 and lens inactive (keeps default primary land 100% untouched).
  // -------------------------------------------------------------------------
  {
    float absW = abs(uTemporalPhaseW.x);
    float lensStr = clamp(uDimensionShift.x, 0.0, 1.0);
    float shadowDrive = clamp(uDimensionShift.y, 0.0, 1.0);
    float mirrorDrive = clamp(uDimensionShift.z, 0.0, 1.0);

    float lensMask = 0.0;
    float lensRim = 0.0;
    float lensRefract = 0.0;
    if (lensStr > 0.005) {
      vec3 lensCenter = normalize(uAugurLens.xyz);
      float lensRad = max(0.05, uAugurLens.w);
      float ang = acos(clamp(dot(sphereDir, lensCenter), -1.0, 1.0));
      float aa = max(0.004, fwidth(ang) * 1.8);
      lensMask = (1.0 - smoothstep(lensRad - aa * 2.2, lensRad + aa * 0.8, ang)) * lensStr;
      float ringDist = abs(ang - lensRad);
      lensRim = (1.0 - smoothstep(0.0022, 0.0068 + aa, ringDist)) * lensStr;
      float innerRing = (1.0 - smoothstep(0.0014, 0.0042 + aa, abs(ang - lensRad * 0.86))) * lensStr * 0.42;
      lensRim = max(lensRim, innerRing);
      lensRefract = exp(-pow(ringDist / 0.022, 2.0)) * lensStr;
    }

    float effShadow = max(shadowDrive, max(smoothstep(0.04, 0.48, absW), lensMask * 0.88));
    float effMirrorGlobal = max(mirrorDrive, smoothstep(0.48, 0.96, absW));
    float effMirror = max(effMirrorGlobal, lensMask * smoothstep(0.25, 0.95, absW + 0.55));

    // A) Infinite Colliding Possibilities inside Shadowed Regions (night side, mountain self-shadow, cloud shadow)
    if (effShadow > 0.005) {
      float nightShadow = 1.0 - smoothstep(-0.16, 0.24, sunElev);
      float slopeShadow = clamp((1.0 - terrainSelfShadow) * 1.45, 0.0, 1.0);
      float cloudShad = clamp((1.0 - cloudShadowFactor) * 1.65, 0.0, 1.0);
      float termZone = terminatorBand * 0.72;
      float inShadow = clamp(max(nightShadow, max(slopeShadow * 0.85, max(cloudShad * 0.9, termZone))), 0.0, 1.0);
      inShadow = max(inShadow, lensMask * (0.45 + 0.55 * (1.0 - smoothstep(-0.1, 0.65, sunElev))));

      if (inShadow > 0.015) {
        // Solar angle acts as a continuous 360-deg seed flipping through infinite parallel histories!
        float sunSeed = atan(sunDir.x, sunDir.z) * 2.15 + sunDir.y * 5.2 + uShadowParams.x * 1.3;
        float breathDrift = uTime * 0.22 + uShadowParams.y;

        vec3 rawTan = sphereDir * dot(sphereDir, sunDir) - sunDir;
        vec3 shadowTan = (length(rawTan) > 1e-4) ? normalize(rawTan) : normalize(cross(sphereDir, vec3(0.0, 1.0, 0.0)));
        vec3 shadowBitan = normalize(cross(sphereDir, shadowTan));

        // 5-layer cascading palimpsest echoes: conflicting coastlines & ridges receding into the shadow
        float palimpsestLines = 0.0;
        float altTerrainAccum = 0.0;
        float weightSum = 0.0;
        for (int k = 1; k <= 5; k++) {
          float fk = float(k);
          float wLayer = exp(-fk * 0.42);
          float shiftMag = fk * (0.018 + 0.012 * effShadow);
          vec3 echoDir = normalize(
            sphereDir
            + shadowTan * shiftMag
            + shadowBitan * (sin(sunSeed + fk * 1.7) * shiftMag * 0.45)
          );
          vec3 seedOffset = vec3(cos(sunSeed + fk * 1.31) * 4.2, sin(sunSeed * 0.7 + fk * 2.1) * 3.1, breathDrift * 0.35 + fk * 1.9);
          float altField = psRidgedFbm3D(echoDir * 11.5 + seedOffset);
          float altCoast = abs(altField - (0.46 + 0.08 * sin(sunSeed * 1.4 + fk + breathDrift * 0.6)));
          float contour = 1.0 - smoothstep(0.008, 0.036, altCoast);
          palimpsestLines += contour * wLayer;
          altTerrainAccum += altField * wLayer;
          weightSum += wLayer;
        }
        palimpsestLines /= max(weightSum, 0.001);
        altTerrainAccum /= max(weightSum, 0.001);

        vec3 inkBase = mix(vec3(0.055, 0.072, 0.115), vec3(0.18, 0.22, 0.29), altTerrainAccum);
        vec3 parchmentEcho = vec3(0.76, 0.80, 0.86);
        vec3 shadowRealityCol = mix(inkBase, parchmentEcho, clamp(palimpsestLines * 0.82, 0.0, 0.85));

        // Kintsugi molten-gold friction seams where two shadow regimes collide
        float collisionA = slopeShadow * cloudShad * 2.6;
        float collisionB = termZone * (0.45 + 0.55 * palimpsestLines);
        float collisionMask = clamp(max(collisionA, collisionB), 0.0, 1.0);
        float crackNoise = psRidgedFbm3D(sphereDir * 28.0 + vec3(sunSeed, breathDrift * 0.25, -sunSeed * 0.5));
        float kintsugiVein = smoothstep(0.74, 0.92, crackNoise) * collisionMask;
        shadowRealityCol += vec3(0.98, 0.76, 0.32) * kintsugiVein * 0.95;

        float blendShad = inShadow * effShadow * 0.84;
        finalColor = mix(finalColor, shadowRealityCol, blendShad);
      }
    }

    // B) Lateral Reality Shift -> Dark-Silver Copperplate Etching Mirror
    if (effMirror > 0.005) {
      float sweepMask = 1.0;
      float wavefrontRim = 0.0;
      if (lensMask < effMirrorGlobal && effMirrorGlobal < 0.98) {
        float lonNorm = atan(sphereDir.x, sphereDir.z) / 6.28318530718 + 0.5;
        float signedWave = effMirrorGlobal - lonNorm;
        sweepMask = smoothstep(-0.045, 0.045, signedWave);
        wavefrontRim = exp(-pow(signedWave / 0.024, 2.0)) * smoothstep(0.02, 0.15, effMirrorGlobal);
      }
      float mMix = max(effMirrorGlobal * sweepMask, lensMask * effMirror);

      if (mMix > 0.005) {
        float lumM = dot(finalColor, vec3(0.2126, 0.7152, 0.0722));
        float invElev = 1.0 - clamp(vElevNorm, 0.0, 1.0);
        float etchLines = 0.5 + 0.5 * sin((sphereDir.y * 190.0 + psNoise3D(sphereDir * 18.0) * 14.0));
        float crossHatch = smoothstep(0.45, 0.88, etchLines) * (0.28 + 0.72 * (1.0 - lumM));
        vec3 obsidianSea = vec3(0.038, 0.052, 0.074);
        vec3 silverLand = vec3(0.48, 0.54, 0.62) * (0.45 + 0.55 * invElev);
        vec3 copperHighlight = vec3(0.84, 0.72, 0.46);
        vec3 mirrorCol = mix(obsidianSea, silverLand, oceanMask * 0.82 + (1.0 - oceanMask) * 0.22);
        float contourLine = 1.0 - smoothstep(0.015, 0.055, abs(fract(invElev * 14.0) - 0.5));
        mirrorCol = mix(mirrorCol, vec3(0.76, 0.82, 0.89), contourLine * 0.36);
        mirrorCol *= (0.78 + 0.28 * crossHatch);
        mirrorCol += copperHighlight * pow(1.0 - NdotV, 3.0) * 0.38;

        finalColor = mix(finalColor, mirrorCol, mMix * 0.92);
      }
      if (wavefrontRim > 0.005) {
        finalColor += vec3(0.95, 0.84, 0.56) * wavefrontRim * 0.72;
      }
    }

    // C) Etched Brass Optical Ring & Refraction Halo for the Interactive Cursor Lens
    if (lensRim > 0.002 || lensRefract > 0.002) {
      vec3 brassCol = vec3(0.88, 0.71, 0.38);
      vec3 pearlRefract = mix(vec3(0.78, 0.88, 0.98), vec3(0.96, 0.82, 0.54), 0.5 + 0.5 * sin(uTime * 1.4));
      finalColor += pearlRefract * lensRefract * 0.22;
      finalColor = mix(finalColor, brassCol, clamp(lensRim * 0.92, 0.0, 0.95));
    }
  }

  // Filmic cinema color-grading: clean shadow toe, subtle cool-shadow/warm-highlight split & natural vibrance
  float luma = dot(finalColor, vec3(0.2126, 0.7152, 0.0722));
  float shadowMask = 1.0 - smoothstep(0.03, 0.28, luma);
  float highlightMask = smoothstep(0.35, 0.95, luma);
  // Subtle filmic shadow deepening (never muddy) & crisp highlight warmth (never neon)
  finalColor *= mix(1.0, 0.94, shadowMask * mix(0.45, 0.85, closeUpMask));
  finalColor += vec3(-0.002, 0.001, 0.005) * shadowMask * dayMask;
  finalColor *= mix(vec3(1.0), vec3(1.022, 1.004, 0.988), highlightMask);
  float satBoost = mix(1.07, 1.10, closeUpMask);
  finalColor = mix(vec3(dot(finalColor, vec3(0.2126, 0.7152, 0.0722))), finalColor, satBoost);

  gl_FragColor = vec4(max(finalColor, vec3(0.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createPlanetSurfaceMaterial(options = {}) {
  const {
    albedoMap = null,
    normalMap = null,
    roughnessMap = null,
    biomeMaskMap = null,
    detailRegionTextures = null,
    splatAlbedoAtlas = null,
    splatNormalAtlas = null,
    splatRoughHeightAtlas = null,
    borderMaskMap = null,
    showBorders = 1.0,
    showRoads = 1.0,
    showClouds = 1.0,
    sunDir = null,
    sunDirection = null,
    planetRadius = 10.0,
    radius = null,
    seaLevel = 0.44,
    maxElevation = 0.45,
    heightScale = null,
    detailScale = 1.0,
    atmosphereRadius = null,
    cloudRadius = null,
    cloudCoverage = 0.46,
    cloudOpacity = 0.78,
  } = options;

  const rInput = Number.isFinite(Number(planetRadius)) && Number(planetRadius) > 0
    ? Number(planetRadius)
    : Number(radius);
  const r = Number.isFinite(rInput) && rInput > 0 ? rInput : 10.0;
  const atmoR =
    Number.isFinite(Number(atmosphereRadius)) && Number(atmosphereRadius) > r
      ? Number(atmosphereRadius)
      : r * 1.065;
  const maxElev = Number.isFinite(Number(maxElevation))
    ? Number(maxElevation)
    : (Number.isFinite(Number(heightScale)) ? Number(heightScale) : 0.45);
  const resolvedSun = _resolveVec3(sunDir || sunDirection, 0.66, 0.48, 0.58).normalize();

  const uniforms = {
    uAlbedoMap: { value: albedoMap || FALLBACK_ALBEDO_TEX },
    uNormalMap: { value: normalMap || FALLBACK_NORMAL_TEX },
    uRoughnessMap: { value: roughnessMap || FALLBACK_ROUGHNESS_TEX },
    uBiomeMaskMap: { value: biomeMaskMap || FALLBACK_BIOME_TEX },

    uHasAlbedoMap: { value: albedoMap ? 1.0 : 0.0 },
    uHasNormalMap: { value: normalMap ? 1.0 : 0.0 },
    uHasRoughnessMap: { value: roughnessMap ? 1.0 : 0.0 },
    uHasBiomeMaskMap: { value: biomeMaskMap ? 1.0 : 0.0 },

    // Multi-region 4K virtual tile-relay uniforms
    uRegionAlbedo0: { value: FALLBACK_ALBEDO_TEX },
    uRegionAlbedo1: { value: FALLBACK_ALBEDO_TEX },
    uRegionAlbedo2: { value: FALLBACK_ALBEDO_TEX },

    uRegionNormal0: { value: FALLBACK_NORMAL_TEX },
    uRegionNormal1: { value: FALLBACK_NORMAL_TEX },
    uRegionNormal2: { value: FALLBACK_NORMAL_TEX },

    uRegionBounds0: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRegionBounds1: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRegionBounds2: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRegionBounds3: { value: new THREE.Vector4(0, 0, 0, 0) },

    uRegionFeather0: { value: 0.08 },
    uRegionFeather1: { value: 0.08 },
    uRegionFeather2: { value: 0.08 },
    uRegionFeather3: { value: 0.08 },

    uRegionWeight0: { value: 1.0 },
    uRegionWeight1: { value: 1.0 },
    uRegionWeight2: { value: 1.0 },

    uRegionHasAlbedo0: { value: 0.0 },
    uRegionHasAlbedo1: { value: 0.0 },
    uRegionHasAlbedo2: { value: 0.0 },
    uRegionHasAlbedo3: { value: 0.0 },

    uRegionHasNormal0: { value: 0.0 },
    uRegionHasNormal1: { value: 0.0 },
    uRegionHasNormal2: { value: 0.0 },
    uRegionHasNormal3: { value: 0.0 },

    uRegionCount: { value: 0.0 },

    uSunDir: { value: resolvedSun },
    uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
    uPlanetRadius: { value: r },
    uAtmosphereRadius: { value: atmoR },
    uSeaLevel: { value: Number.isFinite(Number(seaLevel)) ? Number(seaLevel) : 0.44 },
    uMaxElevation: { value: maxElev },
    uDetailScale: { value: Number.isFinite(Number(detailScale)) ? Number(detailScale) : 1.0 },
    uTime: { value: 0.0 },
    uCameraPos: { value: new THREE.Vector3(0, 0, r * 3.0) },
    uCameraAlt: { value: r * 2.0 },
    uUseElevAttr: { value: 0.0 },
    uAerialHazeStrength: { value: 1.0 },
    uCloudRadius: {
      value: Number.isFinite(Number(cloudRadius)) && Number(cloudRadius) > r ? Number(cloudRadius) : r * 1.018,
    },
    uCloudCoverage: { value: Number.isFinite(Number(cloudCoverage)) ? Number(cloudCoverage) : 0.34 },
    uCloudOpacity: { value: Number.isFinite(Number(cloudOpacity)) ? Number(cloudOpacity) : 0.46 },

    uSplatAlbedoAtlas: { value: splatAlbedoAtlas || FALLBACK_SPLAT_ALBEDO_TEX },
    uSplatNormalAtlas: { value: splatNormalAtlas || FALLBACK_NORMAL_TEX },
    uSplatRoughHeightAtlas: { value: splatRoughHeightAtlas || FALLBACK_SPLAT_RH_TEX },
    uHasSplatAtlas: { value: (splatAlbedoAtlas && splatNormalAtlas && splatRoughHeightAtlas) ? 1.0 : 0.0 },

    uBorderMaskMap: { value: borderMaskMap || FALLBACK_MASK_TEX },
    uHasBorderMask: { value: borderMaskMap ? 1.0 : 0.0 },
    uShowBorders: { value: Number.isFinite(Number(showBorders)) ? Number(showBorders) : 1.0 },
    uShowRoads: { value: Number.isFinite(Number(showRoads)) ? Number(showRoads) : 1.0 },
    uShowClouds: { value: Number.isFinite(Number(showClouds)) ? Number(showClouds) : 1.0 },

    uRoadMaskFocus: { value: FALLBACK_MASK_TEX },
    uHasRoadMaskFocus: { value: 0.0 },
    uRoadMaskBounds: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRoadMaskFeather: { value: 0.1 },
    uTemporalGlobal: { value: new THREE.Vector4(0.0, 0.0, 0.0, 0.45) },
    uTemporalPhaseW: { value: new THREE.Vector4(0.0, 0.0, 0.0, 0.0) },
    uObserverFilter: { value: new THREE.Vector4(1.0, 0.0, 0.0, 0.14) },
    uTemporalTuning: { value: new THREE.Vector4(1.0, 1.0, 12.0, 1.0) },
    uTZoneSphere: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 1, 0, -2)) },
    uTZoneCore: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 1, 0, 0.1)) },
    uTZoneFX: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0.65, 0)) },
    uTZoneCount: { value: 0 },
    uAugurLens: { value: new THREE.Vector4(0, 0, 1, 0.24) },
    uDimensionShift: { value: new THREE.Vector4(0, 0, 0, 0) },
    uShadowParams: { value: new THREE.Vector4(0, 0, 1, 0) },
  };

  if (Array.isArray(detailRegionTextures) && detailRegionTextures.length > 0) {
    _applyRegionSlotsToUniforms(uniforms, detailRegionTextures);
  }

  const material = new THREE.ShaderMaterial({
    name: "PlanetarySurfaceMaterial",
    uniforms,
    vertexShader: SURFACE_VERTEX_SHADER,
    fragmentShader: SURFACE_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    depthWrite: true,
    depthTest: true,
    toneMapped: true,
  });

  material.userData.isPlanetarySurfaceMaterial = true;
  material.userData.setDetailRegionTextures = (regions) => {
    _applyRegionSlotsToUniforms(material.uniforms, regions);
  };
  material.userData.setSplatAtlas = ({ albedoAtlas, normalAtlas, roughHeightAtlas } = {}) => {
    if (albedoAtlas) material.uniforms.uSplatAlbedoAtlas.value = albedoAtlas;
    if (normalAtlas) material.uniforms.uSplatNormalAtlas.value = normalAtlas;
    if (roughHeightAtlas) material.uniforms.uSplatRoughHeightAtlas.value = roughHeightAtlas;
    material.uniforms.uHasSplatAtlas.value = (
      material.uniforms.uSplatAlbedoAtlas.value !== FALLBACK_SPLAT_ALBEDO_TEX &&
      material.uniforms.uSplatNormalAtlas.value !== FALLBACK_NORMAL_TEX &&
      material.uniforms.uSplatRoughHeightAtlas.value !== FALLBACK_SPLAT_RH_TEX
    ) ? 1.0 : 0.0;
  };
  return material;
}

// ---------------------------------------------------------------------------
// 2. Physical Rayleigh + Mie Atmospheric Scattering Shell (BackSide + FrontSide)
// ---------------------------------------------------------------------------
const ATMO_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

// Primary BackSide ray-marched Rayleigh + Mie physical scattering dome
// Renders rich deep-blue orbital limb glow + golden terminator scatter,
// smoothly transitioning into a horizon sky dome when near the surface.
const ATMO_BACKSIDE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uAtmosphereRadius;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uCameraAlt;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;

${GLSL_NOISE_LIB}

const int VIEW_STEPS = 8;
const int LIGHT_STEPS = 4;

void main() {
  vec3 ro = uCameraPos;
  vec3 rd = normalize(vWorldPos - ro);
  vec3 sunDir = normalize(uSunDir);

  float Rplanet = uPlanetRadius;
  float Ratmo = max(uAtmosphereRadius, Rplanet * 1.02);
  float H_atmo = Ratmo - Rplanet;

  vec2 atmoHit = psRaySphere(ro, rd, uPlanetCenter, Ratmo);
  if (atmoHit.x > atmoHit.y || atmoHit.y < 0.0) {
    discard;
  }

  float tStart = max(atmoHit.x, 0.0);
  float tEnd = atmoHit.y;

  vec2 planetHit = psRaySphere(ro, rd, uPlanetCenter, Rplanet * 0.998);
  bool hitsPlanet = (planetHit.x < planetHit.y && planetHit.x > 0.0);
  if (hitsPlanet) {
    tEnd = min(tEnd, planetHit.x);
  }

  float segLen = max(tEnd - tStart, 0.0);
  if (segLen <= 1e-4) {
    discard;
  }

  // Scale heights normalized to the shell thickness for scale-invariant planetary radii
  float H_R = H_atmo * 0.21;
  float H_M = H_atmo * 0.10;

  // Vivid deep-sapphire Rayleigh + restrained golden-tinted Mie coefficients
  float invScale = 1.0 / max(H_atmo, 1e-3);
  vec3 betaR = vec3(0.15, 0.58, 2.15) * invScale;
  vec3 betaM = vec3(0.28, 0.29, 0.31) * invScale;

  float stepSize = segLen / float(VIEW_STEPS);
  float optDepthR = 0.0;
  float optDepthM = 0.0;
  vec3 sumR = vec3(0.0);
  vec3 sumM = vec3(0.0);
  float avgSunDot = 0.0;

  for (int i = 0; i < VIEW_STEPS; i++) {
    float t = tStart + (float(i) + 0.5) * stepSize;
    vec3 samplePos = ro + rd * t;
    float h = max(length(samplePos - uPlanetCenter) - Rplanet, 0.0);

    float densR = exp(-h / H_R) * stepSize;
    float densM = exp(-h / H_M) * stepSize;
    optDepthR += densR;
    optDepthM += densM;

    vec2 sunHit = psRaySphere(samplePos, sunDir, uPlanetCenter, Ratmo);
    float sunLen = max(sunHit.y, 0.0);
    float sunStep = sunLen / float(LIGHT_STEPS);
    float sunOptR = 0.0;
    float sunOptM = 0.0;

    for (int j = 0; j < LIGHT_STEPS; j++) {
      vec3 sp = samplePos + sunDir * ((float(j) + 0.5) * sunStep);
      float sh = max(length(sp - uPlanetCenter) - Rplanet, 0.0);
      sunOptR += exp(-sh / H_R) * sunStep;
      sunOptM += exp(-sh / H_M) * sunStep;
    }

    vec3 sampleDir = normalize(samplePos - uPlanetCenter);
    float sunDot = dot(sampleDir, sunDir);
    avgSunDot += sunDot;
    float terminatorFade = smoothstep(-0.22, 0.14, sunDot);

    vec3 tau = betaR * (optDepthR + sunOptR) + betaM * 1.15 * (optDepthM + sunOptM);
    vec3 attenuation = exp(-tau) * terminatorFade;

    sumR += densR * attenuation;
    sumM += densM * attenuation;
  }
  avgSunDot /= float(VIEW_STEPS);

  float cosTheta = dot(rd, sunDir);
  float phaseR = psRayleighPhase(cosTheta);
  float phaseM = psMiePhase(cosTheta, 0.78);

  vec3 sunIntensity = vec3(23.5, 21.5, 20.5);
  vec3 scatter = (sumR * betaR * phaseR + sumM * betaM * phaseM) * sunIntensity;

  // Golden-amber horizon terminator scatter enhancement
  float terminatorBand = exp(-pow((avgSunDot + 0.01) * 5.8, 2.0));
  vec3 amberScatter = vec3(1.44, 0.58, 0.18) * terminatorBand * (0.38 + 0.52 * phaseM);
  scatter += amberScatter * clamp(optDepthR * 0.52, 0.0, 0.65);

  // Smooth transition from orbital limb halo to surface horizon sky dome
  float insideFactor = 1.0 - smoothstep(H_atmo * 0.25, H_atmo * 2.4, uCameraAlt);
  float limbBoost = hitsPlanet ? mix(0.42, 0.96, insideFactor) : 1.32;
  scatter *= limbBoost;

  float peakScatter = max(scatter.r, max(scatter.g, scatter.b));
  float alpha = 1.0 - exp(-peakScatter * mix(1.55, 2.05, insideFactor));

  // Keep planet disk crisp from orbit while filling the horizon sky dome near the ground
  if (hitsPlanet) {
    float camInsideFade = smoothstep(0.0, H_atmo * 1.4, uCameraAlt);
    alpha *= mix(0.74, 0.42, camInsideFade);
  }

  float outerFeather = smoothstep(0.0, H_atmo * 0.42, segLen);
  alpha = clamp(alpha * outerFeather, 0.0, 0.95);

  gl_FragColor = vec4(scatter, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Companion FrontSide orbital Fresnel limb-feather shell (fades out cleanly before entry)
const ATMO_FRONTSIDE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uAtmosphereRadius;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uCameraAlt;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  float H_atmo = max(uAtmosphereRadius - uPlanetRadius, uPlanetRadius * 0.02);
  float orbitalFade = smoothstep(H_atmo * 0.65, H_atmo * 2.6, uCameraAlt);
  if (orbitalFade <= 0.002) {
    discard;
  }

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 sunDir = normalize(uSunDir);

  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float rim = pow(1.0 - ndotv, 3.0) * smoothstep(0.0, 0.26, ndotv);

  float sunDot = dot(N, sunDir);
  float daySide = smoothstep(-0.20, 0.26, sunDot);
  float terminatorBand = exp(-pow((sunDot + 0.01) * 5.6, 2.0));

  vec3 rayleighBlue = vec3(0.14, 0.52, 1.12);
  vec3 amberLimb = vec3(1.24, 0.56, 0.18);
  vec3 col = mix(rayleighBlue, amberLimb, terminatorBand * 0.78) * (0.14 + 1.02 * daySide);

  float alpha = clamp(rim * 0.64 * orbitalFade * (0.12 + 0.88 * daySide), 0.0, 0.52);

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createAtmosphereShell({
  planetRadius = 10.0,
  atmosphereRadius = null,
  sunDir = null,
} = {}) {
  const r = Number.isFinite(Number(planetRadius)) && Number(planetRadius) > 0 ? Number(planetRadius) : 10.0;
  const atmoR =
    Number.isFinite(Number(atmosphereRadius)) && Number(atmosphereRadius) > r
      ? Number(atmosphereRadius)
      : r * 1.065;
  const resolvedSun = _resolveVec3(sunDir, 0.66, 0.48, 0.58).normalize();

  const sharedUniforms = {
    uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
    uPlanetRadius: { value: r },
    uAtmosphereRadius: { value: atmoR },
    uSunDir: { value: resolvedSun },
    uCameraPos: { value: new THREE.Vector3(0, 0, r * 3.0) },
    uCameraAlt: { value: r * 2.0 },
    uTime: { value: 0.0 },
  };

  const backGeo = new THREE.SphereGeometry(atmoR, 96, 64);
  const backMat = new THREE.ShaderMaterial({
    name: "PlanetaryAtmosphereBackSideMaterial",
    uniforms: sharedUniforms,
    vertexShader: ATMO_VERTEX_SHADER,
    fragmentShader: ATMO_BACKSIDE_FRAGMENT_SHADER,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    toneMapped: true,
  });

  const atmoMesh = new THREE.Mesh(backGeo, backMat);
  atmoMesh.name = "PlanetaryAtmosphereShell";
  atmoMesh.renderOrder = 20;
  atmoMesh.frustumCulled = false;

  const frontGeo = new THREE.SphereGeometry(atmoR * 0.996, 72, 48);
  const frontMat = new THREE.ShaderMaterial({
    name: "PlanetaryAtmosphereFrontSideMaterial",
    uniforms: sharedUniforms,
    vertexShader: ATMO_VERTEX_SHADER,
    fragmentShader: ATMO_FRONTSIDE_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    toneMapped: true,
  });

  const frontMesh = new THREE.Mesh(frontGeo, frontMat);
  frontMesh.name = "PlanetaryAtmosphereLimbFront";
  frontMesh.renderOrder = 21;
  frontMesh.frustumCulled = false;
  atmoMesh.add(frontMesh);

  atmoMesh.userData.isPlanetaryAtmosphereShell = true;
  atmoMesh.userData.planetRadius = r;
  atmoMesh.userData.atmosphereRadius = atmoR;
  return atmoMesh;
}

// ---------------------------------------------------------------------------
// 3. Volumetric Cyclonic Cloud Deck with Drop-Shadow Hint & Altitude Fade
// ---------------------------------------------------------------------------
const CLOUD_VERTEX_SHADER = /* glsl */ `
uniform vec3 uPlanetCenter;

varying vec3 vWorldPos;
varying vec3 vSphereDir;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vec3 rel = worldPosition.xyz - uPlanetCenter;
  vSphereDir = normalize(rel);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uCloudRadius;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uCameraAlt;
uniform float uTime;
uniform float uCloudCoverage;
uniform float uCloudOpacity;
uniform float uShowClouds;

varying vec3 vWorldPos;
varying vec3 vSphereDir;

${GLSL_NOISE_LIB}
${GLSL_TEMPORAL_FIELD_LIB}

float cloudFbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 5; i++) {
    sum += amp * psNoise3D(p);
    p = PS_OCTAVE_MAT * p * 2.08 + vec3(9.2, 13.7, 5.1);
    amp *= 0.49;
  }
  return sum;
}

// Domain-warped cyclonic & trade-wind cloud bands on unit sphere direction
float sampleCloudDensity(vec3 dir, float t) {
  float lat = dir.y;
  // Latitude-banded trade-wind zonal shear
  float zonalShear = sin(lat * 4.71239) * 0.22;
  float driftAngle = t * (0.008 + 0.0055 * cos(lat * 3.14159)) + zonalShear;
  float cs = cos(driftAngle);
  float sn = sin(driftAngle);
  vec3 p = vec3(dir.x * cs - dir.z * sn, dir.y, dir.x * sn + dir.z * cs);

  // Macro synoptic cyclone swirl warp
  vec3 warp = vec3(
    cloudFbm(p * 2.5 + vec3(1.4, 2.8, 0.7)),
    cloudFbm(p * 2.5 + vec3(6.1, 0.9, 4.3)),
    cloudFbm(p * 2.5 + vec3(3.2, 5.4, 8.1))
  ) - 0.5;

  // Crisp synoptic cyclone swirl + fine convective cumulus & cirrus filaments
  vec3 windStretch = vec3(p.x * 1.10, p.y * 1.68, p.z * 1.10);
  vec3 warped = windStretch * 3.6 + warp * 1.48;

  float baseShape = cloudFbm(warped);
  float cumulusDetail = cloudFbm(warped * 3.2 - warp * 0.72 + vec3(t * 0.014, 0.0, -t * 0.011));
  float fineCirrus = psNoise3D(warped * 7.8 + warp * 1.25);

  // Mid-latitude storm tracks with wide clear orbital windows so terrain stays crisp & readable
  float beltMod = 0.90 + 0.16 * cos(lat * 5.2) + 0.09 * sin(lat * 9.4);
  float raw = (baseShape * 0.54 + cumulusDetail * 0.34 + fineCirrus * 0.12) * beltMod;

  float threshold = 0.79 - clamp(uCloudCoverage, 0.15, 0.85) * 0.36;
  return smoothstep(threshold - 0.016, threshold + 0.078, raw);
}

void main() {
  float cloudAlt = max(uCloudRadius - uPlanetRadius, uPlanetRadius * 0.01);

  // Smooth altitude fade as camera dives through the cloud deck
  float altFade = smoothstep(2.6, 5.2, uCameraAlt);
  float viewDist = length(uCameraPos - vWorldPos);
  float nearFade = smoothstep(cloudAlt * 2.4, cloudAlt * 6.0, viewDist);
  float visibility = altFade * nearFade * uShowClouds;
  if (visibility <= 0.003) {
    discard;
  }

  vec3 dir = normalize(vSphereDir);
  vec3 sunDir = normalize(uSunDir);
  vec3 V = normalize(uCameraPos - vWorldPos);

  TemporalFieldSample tfCloud = evalTemporalField(dir, uTime);
  float cTime = tfCloud.effectiveTime;
  float density = sampleCloudDensity(dir, cTime);

  // Tangent direction toward the sun for both self-shadowing and subtle drop-shadow hint
  vec3 sunTangent = sunDir - dir * dot(sunDir, dir);
  float sunTanLen = length(sunTangent);
  vec3 shadowStepDir = sunTanLen > 1e-4 ? (sunTangent / sunTanLen) : vec3(0.0, 1.0, 0.0);

  // Subtle drop-shadow hint cast slightly anti-sunward beneath cloud edges
  float sunElev = dot(dir, sunDir);
  float dayMask = smoothstep(-0.12, 0.16, sunElev);
  float shadowOffsetDensity = sampleCloudDensity(normalize(dir + shadowStepDir * 0.013), cTime);
  float dropShadowHint = clamp(shadowOffsetDensity - density * 0.85, 0.0, 1.0) * dayMask * 0.34;

  if (density <= 0.005 && dropShadowHint <= 0.004) {
    discard;
  }

  // Directional volumetric self-shadowing along cloud tops
  float sunSample = sampleCloudDensity(normalize(dir + shadowStepDir * 0.018), cTime);
  float selfShadow = clamp(1.0 - max(sunSample - density * 0.70, 0.0) * 2.05, 0.34, 1.0);

  float sunsetBand = exp(-pow((sunElev - 0.01) * 6.8, 2.0));

  vec3 litTopCol = vec3(1.06, 1.04, 1.01);
  vec3 sunsetCol = vec3(1.16, 0.60, 0.28);
  vec3 shadowBaseCol = vec3(0.14, 0.22, 0.36);
  vec3 nightCol = vec3(0.025, 0.035, 0.055);
  vec3 dropShadowCol = vec3(0.02, 0.035, 0.065);

  vec3 directTop = mix(litTopCol, sunsetCol, sunsetBand * 0.78);
  vec3 cloudLit = mix(shadowBaseCol, directTop, selfShadow * (0.24 + 0.76 * smoothstep(0.0, 0.62, density)));

  // Subtle forward-scattering silver lining near the sun
  float cosTheta = dot(-V, sunDir);
  float silverLining = psMiePhase(cosTheta, 0.70) * (1.0 - density * 0.62) * 0.24 * dayMask;
  vec3 cloudColor = mix(nightCol, cloudLit, dayMask) + directTop * silverLining;

  float ndotv = abs(dot(dir, V));
  float limbSoft = smoothstep(0.02, 0.25, ndotv);

  float cloudAlpha = clamp(density * uCloudOpacity * visibility * limbSoft, 0.0, 0.88);
  float shadowAlpha = clamp(dropShadowHint * uCloudOpacity * visibility * limbSoft, 0.0, 0.30);

  // Composite cloud over its subtle drop-shadow hint
  float totalAlpha = clamp(cloudAlpha + shadowAlpha * (1.0 - cloudAlpha), 0.0, 0.90);
  vec3 finalCol = (cloudColor * cloudAlpha + dropShadowCol * shadowAlpha * (1.0 - cloudAlpha)) / max(totalAlpha, 1e-4);

  gl_FragColor = vec4(finalCol, totalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createCloudShell({
  planetRadius = 10.0,
  cloudRadius = null,
  sunDir = null,
  cloudCoverage = 0.48,
  cloudOpacity = 0.82,
} = {}) {
  const r = Number.isFinite(Number(planetRadius)) && Number(planetRadius) > 0 ? Number(planetRadius) : 10.0;
  const cR =
    Number.isFinite(Number(cloudRadius)) && Number(cloudRadius) > r
      ? Number(cloudRadius)
      : r * 1.018;
  const resolvedSun = _resolveVec3(sunDir, 0.66, 0.48, 0.58).normalize();

  const geo = new THREE.SphereGeometry(cR, 96, 64);
  const mat = new THREE.ShaderMaterial({
    name: "PlanetaryCloudShellMaterial",
    uniforms: {
      uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
      uPlanetRadius: { value: r },
      uCloudRadius: { value: cR },
      uSunDir: { value: resolvedSun },
      uCameraPos: { value: new THREE.Vector3(0, 0, r * 3.0) },
      uCameraAlt: { value: r * 2.0 },
      uTime: { value: 0.0 },
      uCloudCoverage: { value: Number.isFinite(Number(cloudCoverage)) ? Number(cloudCoverage) : 0.46 },
      uCloudOpacity: { value: Number.isFinite(Number(cloudOpacity)) ? Number(cloudOpacity) : 0.78 },
      uShowClouds: { value: 1.0 },
      uTemporalGlobal: { value: new THREE.Vector4(0.0, 0.0, 0.0, 0.45) },
      uTemporalPhaseW: { value: new THREE.Vector4(0.0, 0.0, 0.0, 0.0) },
      uObserverFilter: { value: new THREE.Vector4(1.0, 0.0, 0.0, 0.14) },
      uTemporalTuning: { value: new THREE.Vector4(1.0, 1.0, 12.0, 1.0) },
      uTZoneSphere: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 1, 0, -2)) },
      uTZoneCore: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 1, 0, 0.1)) },
      uTZoneFX: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0.65, 0)) },
      uTZoneCount: { value: 0 },
    },
    vertexShader: CLOUD_VERTEX_SHADER,
    fragmentShader: CLOUD_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    toneMapped: true,
  });

  const cloudMesh = new THREE.Mesh(geo, mat);
  cloudMesh.name = "PlanetaryCloudShell";
  cloudMesh.renderOrder = 15;
  cloudMesh.frustumCulled = false;

  cloudMesh.userData.isPlanetaryCloudShell = true;
  cloudMesh.userData.planetRadius = r;
  cloudMesh.userData.cloudRadius = cR;
  return cloudMesh;
}

// ---------------------------------------------------------------------------
// 4. Deep Space Starfield & Faint Cosmic Dust Backdrop Dome
// ---------------------------------------------------------------------------
const SPACE_DOME_VERTEX_SHADER = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SPACE_DOME_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uOpacity;
uniform float uTime;

varying vec3 vDir;

${GLSL_NOISE_LIB}

void main() {
  if (uOpacity <= 0.002) {
    discard;
  }

  vec3 d = normalize(vDir);

  // Tilted galactic plane coordinate for subtle cosmic dust band
  vec3 galacticUp = normalize(vec3(0.28, 0.88, -0.38));
  float planeDist = abs(dot(d, galacticUp));
  float bandMask = exp(-planeDist * planeDist * 14.0);

  // Subtle multi-scale cosmic nebula & dark dust rifts
  float n1 = psNoise3D(d * 3.8 + vec3(1.2, 4.7, 2.9));
  float n2 = psNoise3D(d * 8.6 + vec3(6.3, 1.9, 5.1));
  float dustRift = smoothstep(0.42, 0.74, psNoise3D(d * 6.4 + vec3(9.1, 3.3, 1.7)));
  float cosmicGlow = bandMask * (n1 * 0.65 + n2 * 0.35) * (1.0 - dustRift * 0.55);

  vec3 voidBase = vec3(0.006, 0.009, 0.018);
  vec3 dustCool = vec3(0.028, 0.042, 0.082);
  vec3 dustWarm = vec3(0.055, 0.045, 0.068);
  vec3 dustColor = mix(dustCool, dustWarm, n2);

  vec3 col = voidBase + dustColor * cosmicGlow * 0.82;

  gl_FragColor = vec4(col, clamp(uOpacity, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const STARFIELD_VERTEX_SHADER = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;

uniform float uOpacity;
uniform float uTime;
uniform float uPixelRatio;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float twinkle = 0.86 + 0.14 * sin(uTime * 1.4 + aPhase * 6.2831853);
  vColor = aColor;
  vAlpha = uOpacity * twinkle;
  gl_PointSize = clamp(aSize * uPixelRatio, 1.0, 3.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const STARFIELD_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.002) {
    discard;
  }
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  if (r2 > 0.25) {
    discard;
  }
  float core = exp(-r2 * 42.0);
  float halo = exp(-r2 * 12.0) * 0.28;
  float alpha = clamp((core + halo) * vAlpha, 0.0, 1.0);
  gl_FragColor = vec4(vColor * (0.95 + core * 0.55), alpha);
}
`;

// Deterministic PRNG for reproducible starfield distribution
function _mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createDeepSpaceBackdrop({
  radius = 220.0,
  starCount = 2400,
  opacity = 1.0,
} = {}) {
  const r = Number.isFinite(Number(radius)) && Number(radius) > 1.0 ? Number(radius) : 220.0;
  const count = Math.max(200, Math.min(8000, Math.floor(Number(starCount) || 2400)));
  const initOpacity = Number.isFinite(Number(opacity)) ? Math.min(Math.max(Number(opacity), 0.0), 1.0) : 1.0;

  const sharedUniforms = {
    uOpacity: { value: initOpacity },
    uTime: { value: 0.0 },
    uPixelRatio: { value: typeof window !== "undefined" && window.devicePixelRatio ? Math.min(window.devicePixelRatio, 2.0) : 1.0 },
  };

  // 1) Cosmic dust & deep void dome
  const domeGeo = new THREE.SphereGeometry(r, 48, 32);
  const domeMat = new THREE.ShaderMaterial({
    name: "DeepSpaceCosmicDomeMaterial",
    uniforms: sharedUniforms,
    vertexShader: SPACE_DOME_VERTEX_SHADER,
    fragmentShader: SPACE_DOME_FRAGMENT_SHADER,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    toneMapped: true,
  });

  const spaceDome = new THREE.Mesh(domeGeo, domeMat);
  spaceDome.name = "DeepSpaceBackdrop";
  spaceDome.renderOrder = -20;
  spaceDome.frustumCulled = false;

  // 2) Crisp multi-magnitude starfield points inside the dome
  const rand = _mulberry32(0x5a7e11a9);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);

  const starPalette = [
    [0.74, 0.84, 1.00], // blue-white
    [0.92, 0.95, 1.00], // crisp white
    [1.00, 0.96, 0.88], // warm white
    [1.00, 0.88, 0.68], // pale gold
    [0.98, 0.78, 0.56], // soft amber
  ];

  const starR = r * 0.97;
  for (let i = 0; i < count; i++) {
    // Uniform spherical distribution with gentle concentration along galactic plane
    const u = rand() * 2.0 - 1.0;
    const phi = rand() * Math.PI * 2.0;
    const sqrtOneMinusU2 = Math.sqrt(Math.max(0.0, 1.0 - u * u));
    const sx = sqrtOneMinusU2 * Math.cos(phi);
    const sy = u;
    const sz = sqrtOneMinusU2 * Math.sin(phi);

    positions[i * 3] = sx * starR;
    positions[i * 3 + 1] = sy * starR;
    positions[i * 3 + 2] = sz * starR;

    const pal = starPalette[Math.floor(rand() * starPalette.length)];
    const brightness = 0.42 + Math.pow(rand(), 2.2) * 0.58;
    colors[i * 3] = pal[0] * brightness;
    colors[i * 3 + 1] = pal[1] * brightness;
    colors[i * 3 + 2] = pal[2] * brightness;

    sizes[i] = 1.0 + Math.pow(rand(), 3.8) * 1.9;
    phases[i] = rand();
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  starGeo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  starGeo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));

  const starMat = new THREE.ShaderMaterial({
    name: "DeepSpaceStarfieldMaterial",
    uniforms: sharedUniforms,
    vertexShader: STARFIELD_VERTEX_SHADER,
    fragmentShader: STARFIELD_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });

  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.name = "DeepSpaceStarfieldPoints";
  starPoints.renderOrder = -19;
  starPoints.frustumCulled = false;
  spaceDome.add(starPoints);

  spaceDome.userData.isDeepSpaceBackdrop = true;
  spaceDome.userData.radius = r;
  spaceDome.userData.uOpacity = sharedUniforms.uOpacity;
  spaceDome.userData.setOpacity = (val) => {
    const clamped = Number.isFinite(Number(val)) ? Math.min(Math.max(Number(val), 0.0), 1.0) : 1.0;
    sharedUniforms.uOpacity.value = clamped;
  };
  return spaceDome;
}

// ---------------------------------------------------------------------------
// 5. Per-Frame Uniform Updater (Zero-Allocation, Backward-Compatible)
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

  const _applyTemporalToUniforms = (u) => {
    if (!u || !u.uTemporalGlobal) return;
    if (temporalField && typeof temporalField === "object") {
      const enabled = temporalField.enabled ? 1.0 : 0.0;
      const wt = Number.isFinite(Number(worldTime)) ? Number(worldTime) : u.uTemporalGlobal.value.y;
      const tv = Number.isFinite(Number(timeVelocity)) ? Number(timeVelocity) : 0.0;
      const slope = Number.isFinite(Number(temporalField.lonPhaseSlope)) ? Number(temporalField.lonPhaseSlope) : 0.45;
      u.uTemporalGlobal.value.set(enabled, wt, tv, slope);

      const wp = Number.isFinite(Number(wPhase)) ? Number(wPhase) : u.uTemporalPhaseW.value.x;
      const frac = Number.isFinite(Number(temporalField.fractureIntensity)) ? Number(temporalField.fractureIntensity) : 0.0;
      const lawOv = temporalField.lawOverride || {};
      const lawMode = (lawOv.mode && lawOv.mode !== "none") ? Math.max(0.5, Number(lawOv.quantizeHz) || 2.0) : 0.0;
      const lawStr = (lawOv.mode && lawOv.mode !== "none") ? Number(lawOv.strength || 0.0) : 0.0;
      u.uTemporalPhaseW.value.set(wp, frac, lawMode, lawStr);

      const zones = Array.isArray(temporalField.zones) ? temporalField.zones : [];
      const count = Math.min(8, zones.length);
      u.uTZoneCount.value = count;
      for (let i = 0; i < count; i++) {
        const z = zones[i];
        const d = z.dir || [0, 1, 0];
        u.uTZoneSphere.value[i].set(d[0], d[1], d[2], Number(z.cosInner ?? -2));
        u.uTZoneCore.value[i].set(
          Number(z.phaseOffset ?? 0),
          Number(z.rateScale ?? 1),
          Number(z.regimeCode ?? 0),
          Number(z.featherCosSpan ?? 0.1)
        );
        u.uTZoneFX.value[i].set(
          Number(z.echoDepth ?? 0),
          Number(z.prismAmp ?? 0),
          Number(z.mirageWCenter ?? 0.65),
          Number(z.instabilityAmp ?? 0)
        );
      }
    } else if (Number.isFinite(Number(wPhase)) || Number.isFinite(Number(worldTime))) {
      if (Number.isFinite(Number(worldTime))) u.uTemporalGlobal.value.y = Number(worldTime);
      if (Number.isFinite(Number(timeVelocity))) u.uTemporalGlobal.value.z = Number(timeVelocity);
      if (Number.isFinite(Number(wPhase))) u.uTemporalPhaseW.value.x = Number(wPhase);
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
    if (dimensionShift && sMat.uniforms.uDimensionShift) {
      sMat.uniforms.uDimensionShift.value.set(
        Number(dimensionShift.lensStrength) || 0,
        Number(dimensionShift.shadowIntensity) || 0,
        Number(dimensionShift.mirrorBlend) || 0,
        Number(dimensionShift.towerCollapse) || 0
      );
    }
    if (shadowParams && sMat.uniforms.uShadowParams) {
      sMat.uniforms.uShadowParams.value.set(
        Number(shadowParams.sunAngleSeed) || 0,
        Number(shadowParams.shadowDriftPhase) || 0,
        Number(shadowParams.palimpsestDepth) || 1,
        0
      );
    }
  }
  if (cloudMesh && cloudMesh.material && cloudMesh.material.uniforms) _applyTemporalToUniforms(cloudMesh.material.uniforms);
  if (canopyMesh && canopyMesh.material && canopyMesh.material.uniforms) {
    const cu = canopyMesh.material.uniforms;
    _applyTemporalToUniforms(cu);
    if (hasTime && cu.uTime) cu.uTime.value = timeVal;
    if (cu.uCameraPos) cu.uCameraPos.value.copy(_tmpCamPos);
    if (cu.uCameraAlt) cu.uCameraAlt.value = camAlt;
    if (dimensionShift && cu.uDimensionShift) {
      cu.uDimensionShift.value.set(
        Number(dimensionShift.lensStrength) || 0,
        Number(dimensionShift.shadowIntensity) || 0,
        Number(dimensionShift.mirrorBlend) || 0,
        Number(dimensionShift.towerCollapse) || 0
      );
    }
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


// ============================================================================
// 5) 0-Texture Dimensional Canopy Shell (Geodesic Anchor Bridges + Quasi-Tone Ripples)
// ============================================================================

const CANOPY_VERTEX_SHADER = /* glsl */ `
precision highp float;
varying vec3 vSphereDir;
varying vec3 vWorldPos;
void main() {
  vSphereDir = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CANOPY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uPlanetRadius;
uniform float uCameraAlt;
uniform vec3 uCameraPos;
uniform vec4 uTemporalGlobal;
uniform vec4 uTemporalPhaseW;
uniform vec4 uObserverFilter;
uniform vec4 uDimensionShift;
uniform vec4 uTZoneSphere[8];
uniform vec4 uTZoneCore[8];
uniform vec4 uTZoneFX[8];
uniform int uTZoneCount;
uniform vec3 uTowerDirs[6];
uniform int uTowerCount;

varying vec3 vSphereDir;
varying vec3 vWorldPos;

void main() {
  vec3 dir = normalize(vSphereDir);
  float augurWeight = clamp(uObserverFilter.z + uObserverFilter.y * 0.45 + uDimensionShift.w * 0.9, 0.0, 1.0);
  if (augurWeight < 0.01) discard;

  float altFade = smoothstep(0.28, 1.45, uCameraAlt / max(uPlanetRadius, 1.0));
  if (altFade < 0.01) discard;

  vec3 V = normalize(uCameraPos - vWorldPos);
  float NdotV = clamp(abs(dot(dir, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - NdotV, 2.4);

  // 1) Anti-aliased Golden Great-Circle Geodesic Bridges (zero 1px aliasing!)
  float bridgeGlow = 0.0;
  float nodeHalo = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= uTowerCount) break;
    vec3 a = normalize(uTowerDirs[i]);
    float dNode = acos(clamp(dot(dir, a), -1.0, 1.0));
    float ringA = exp(-pow((dNode - 0.055) / 0.012, 2.0));
    float coreA = exp(-pow(dNode / 0.022, 2.0));
    nodeHalo = max(nodeHalo, ringA * 0.85 + coreA * 0.95);

    for (int j = 0; j < 6; j++) {
      if (j <= i || j >= uTowerCount) continue;
      vec3 b = normalize(uTowerDirs[j]);
      vec3 n = cross(a, b);
      float nLen = length(n);
      if (nLen < 1e-4) continue;
      n /= nLen;
      float gcDist = abs(dot(dir, n));
      float fw = max(0.0022, fwidth(gcDist) * 1.45);
      float abDot = dot(a, b);
      float onArc = smoothstep(abDot - 0.12, abDot + 0.06, min(dot(dir, a), dot(dir, b)));
      float line = (1.0 - smoothstep(0.0018, 0.0048 + fw, gcDist)) * onArc;
      float pulse = 0.72 + 0.28 * sin(dot(dir, normalize(b - a)) * 18.0 - uTime * 1.6);
      bridgeGlow = max(bridgeGlow, line * pulse);
    }
  }

  // 2) Quasi-Tone Chladni / Schlieren translucent wave ripples (6 icosahedral golden-ratio wavevectors)
  float phi = 1.61803399;
  vec3 k0 = normalize(vec3(1.0, phi, 0.0));
  vec3 k1 = normalize(vec3(-1.0, phi, 0.0));
  vec3 k2 = normalize(vec3(0.0, 1.0, phi));
  vec3 k3 = normalize(vec3(0.0, -1.0, phi));
  vec3 k4 = normalize(vec3(phi, 0.0, 1.0));
  vec3 k5 = normalize(vec3(phi, 0.0, -1.0));
  float freq = 26.0;
  float wOff = uTemporalPhaseW.x * 5.0 + uTime * 0.45;
  float qField = (
    cos(dot(dir, k0) * freq + wOff)
    + cos(dot(dir, k1) * freq - wOff * 0.8)
    + cos(dot(dir, k2) * freq + wOff * 1.1)
    + cos(dot(dir, k3) * freq - wOff * 0.7)
    + cos(dot(dir, k4) * freq + wOff * 0.9)
    + cos(dot(dir, k5) * freq - wOff * 1.2)
  ) / 6.0;
  float qContour = 1.0 - smoothstep(0.02, 0.11, abs(qField));

  float zoneBoost = 0.0;
  for (int z = 0; z < 8; z++) {
    if (z >= uTZoneCount) break;
    vec4 zs = uTZoneSphere[z];
    vec4 zc = uTZoneCore[z];
    if (abs(zc.z) < 0.3) continue;
    float d = dot(dir, zs.xyz);
    float w = smoothstep(zs.w - max(zc.w, 0.02), zs.w, d);
    zoneBoost = max(zoneBoost, w);
  }
  float rippleMask = qContour * (fresnel * 0.42 + zoneBoost * 0.58);

  vec3 goldBridge = vec3(0.95, 0.78, 0.42);
  vec3 pearlIrid = mix(vec3(0.76, 0.84, 0.94), vec3(0.92, 0.80, 0.58), 0.5 + 0.5 * sin(NdotV * 7.0 + uTemporalPhaseW.x * 4.0));

  vec3 col = goldBridge * (bridgeGlow * 1.35 + nodeHalo * 1.55) + pearlIrid * rippleMask * 0.82;
  float alpha = clamp((bridgeGlow * 0.90 + nodeHalo * 0.92 + rippleMask * 0.48), 0.0, 0.96) * augurWeight * altFade;
  if (alpha < 0.008) discard;

  gl_FragColor = vec4(col, alpha);
}
`;

export function createDimensionalCanopyShell({ THREE, planetRadius = 12.0, towerDirs = [] } = {}) {
  const geo = new THREE.SphereGeometry(planetRadius * 1.046, 64, 48);
  const packedDirs = Array.from({ length: 6 }, (_, i) => {
    const d = towerDirs[i];
    if (Array.isArray(d) && d.length >= 3) return new THREE.Vector3(d[0], d[1], d[2]).normalize();
    return new THREE.Vector3(0, 1, 0);
  });
  const mat = new THREE.ShaderMaterial({
    name: "DimensionalCanopyMaterial",
    uniforms: {
      uTime: { value: 0.0 },
      uPlanetRadius: { value: planetRadius },
      uCameraAlt: { value: planetRadius * 2.0 },
      uCameraPos: { value: new THREE.Vector3(0, 0, planetRadius * 3.0) },
      uTemporalGlobal: { value: new THREE.Vector4(0, 0, 0, 0.45) },
      uTemporalPhaseW: { value: new THREE.Vector4(0, 0, 0, 0) },
      uObserverFilter: { value: new THREE.Vector4(1, 0, 0, 0.14) },
      uDimensionShift: { value: new THREE.Vector4(0, 0, 0, 0) },
      uTZoneSphere: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 1, 0, -2)) },
      uTZoneCore: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 1, 0, 0.1)) },
      uTZoneFX: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0.65, 0)) },
      uTZoneCount: { value: 0 },
      uTowerDirs: { value: packedDirs },
      uTowerCount: { value: Math.min(6, towerDirs.length) },
    },
    vertexShader: CANOPY_VERTEX_SHADER,
    fragmentShader: CANOPY_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "DimensionalCanopyShell";
  mesh.renderOrder = 22;
  mesh.visible = false;
  mesh.userData.setTowerDirs = (dirs = []) => {
    const count = Math.min(6, dirs.length);
    mat.uniforms.uTowerCount.value = count;
    for (let i = 0; i < count; i++) {
      const d = dirs[i];
      if (Array.isArray(d) && d.length >= 3) {
        mat.uniforms.uTowerDirs.value[i].set(d[0], d[1], d[2]).normalize();
      }
    }
  };
  return mesh;
}

// ============================================================================
// 6) Wheel (O) -> Axial Pillar (I) Singularity Beam (0-Texture High-HDR Beam)
// ============================================================================

const SINGULARITY_VERTEX_SHADER = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

const SINGULARITY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uTowerCollapse;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
void main() {
  float c = smoothstep(0.02, 0.95, uTowerCollapse);
  if (c < 0.005) discard;
  float edge = pow(clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0), 1.6);
  float vFade = smoothstep(0.0, 0.16, vUv.y) * (1.0 - smoothstep(0.84, 1.0, vUv.y));
  float harmonic = 0.85 + 0.15 * sin(vUv.y * 42.0 - uTime * 2.2);
  vec3 coreCol = mix(vec3(1.15, 0.82, 0.34), vec3(2.15, 1.92, 1.38), pow(edge, 2.2));
  float alpha = edge * vFade * harmonic * c * 0.92;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(coreCol, alpha);
}
`;

export function createWheelToTowerSingularity({ THREE, planetRadius = 12.0 } = {}) {
  const height = planetRadius * 7.8;
  const radiusTop = planetRadius * 0.055;
  const radiusBot = planetRadius * 0.055;
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBot, height, 24, 1, true);
  const mat = new THREE.ShaderMaterial({
    name: "WheelToTowerSingularityMaterial",
    uniforms: {
      uTime: { value: 0.0 },
      uTowerCollapse: { value: 0.0 },
    },
    vertexShader: SINGULARITY_VERTEX_SHADER,
    fragmentShader: SINGULARITY_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "WheelToTowerSingularity";
  mesh.renderOrder = 26;
  mesh.visible = false;
  return mesh;
}
