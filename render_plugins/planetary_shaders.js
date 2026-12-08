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

  return {
    albedoMap,
    normalMap,
    roadMap,
    bounds: [latMin, latMax, lonMin, lonMax],
    feather,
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
    } else {
      uniforms[`uRegionBounds${i}`].value.set(0, 0, 0, 0);
      uniforms[`uRegionFeather${i}`].value = 0.08;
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

  float f = clamp(max(feather, 0.26), 0.26, 0.48);
  float wx = clamp(min(ru, 1.0 - ru) / f, 0.0, 1.0);
  float wy = clamp(min(rv, 1.0 - rv) / f, 0.0, 1.0);
  float qx = wx * wx * wx * (wx * (wx * 6.0 - 15.0) + 10.0);
  float qy = wy * wy * wy * (wy * (wy * 6.0 - 15.0) + 10.0);
  float rawW = qx * qy;

  // Perturb regional blend edge with multi-frequency 3D noise to eliminate circular/oval feather rings
  float edgeBand = smoothstep(0.0, 0.28, rawW) * (1.0 - smoothstep(0.66, 1.0, rawW));
  float nLow = psNoise3D(sphereDir * 28.0 + vec3(3.1, 7.4, 1.9)) - 0.5;
  float nMid = psNoise3D(sphereDir * 78.0 + vec3(11.3, 2.8, 6.5)) - 0.5;
  float nHigh = psNoise3D(sphereDir * 190.0 + vec3(5.7, 14.2, 9.1)) - 0.5;
  float edgeJitter = (nLow * 0.55 + nMid * 0.30 + nHigh * 0.15) * 1.15 * edgeBand;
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

  // Smooth ocean mask with anti-aliased shoreline transition
  float oceanMask = 1.0 - smoothstep(uSeaLevel - 0.0022, uSeaLevel + 0.0022, vElevNorm);

  // Camera altitude & view-distance adaptive micro-detail blend
  float altRatio = uCameraAlt / max(uPlanetRadius, 1.0);
  float distRatio = viewDist / max(uPlanetRadius, 1.0);
  float mesoFade = 1.0 - smoothstep(0.16, 1.55, distRatio);
  float microFade = 1.0 - smoothstep(0.025, 0.38, distRatio);
  float altBoost = 1.0 - smoothstep(0.04, 0.78, altRatio);
  float detailWeight = clamp(mesoFade * 0.62 + microFade * 0.38 + altBoost * 0.14, 0.0, 1.0);

  // -------------------------------------------------------------------------
  // 1) Macro Global 4K + Multi-Region 4K Virtual Tile Pyramid Relay
  // -------------------------------------------------------------------------
  vec3 macroAlbedo = texture2D(uAlbedoMap, vUv).rgb;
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
    macroNormalTS = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
    macroNormalActive = 1.0;
  }

  float regionAlbedoBlend = 0.0;
  float regionNormalBlend = 0.0;
  float roadMask = 0.0;

  // Composite priority-sorted 4K regional tiles (0 = broadest, 3 = finest detail)
  if (uRegionCount > 0.5) {
    vec3 r0 = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uRegionBounds0, uRegionFeather0);
    if (r0.z > 0.001) {
      if (uRegionHasAlbedo0 > 0.5) {
        macroAlbedo = blendRegionAlbedo(macroAlbedo, texture2D(uRegionAlbedo0, r0.xy).rgb, r0.z);
        regionAlbedoBlend = max(regionAlbedoBlend, r0.z);
      }
      if (uRegionHasNormal0 > 0.5) {
        vec3 rn = texture2D(uRegionNormal0, r0.xy).xyz * 2.0 - 1.0;
        macroNormalTS = blendRegionNormal(macroNormalTS, rn, r0.z);
        macroNormalActive = max(macroNormalActive, r0.z);
        regionNormalBlend = max(regionNormalBlend, r0.z);
      }
    }
  }
  if (uRegionCount > 1.5) {
    vec3 r1 = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uRegionBounds1, uRegionFeather1);
    if (r1.z > 0.001) {
      if (uRegionHasAlbedo1 > 0.5) {
        macroAlbedo = blendRegionAlbedo(macroAlbedo, texture2D(uRegionAlbedo1, r1.xy).rgb, r1.z);
        regionAlbedoBlend = max(regionAlbedoBlend, r1.z);
      }
      if (uRegionHasNormal1 > 0.5) {
        vec3 rn = texture2D(uRegionNormal1, r1.xy).xyz * 2.0 - 1.0;
        macroNormalTS = blendRegionNormal(macroNormalTS, rn, r1.z);
        macroNormalActive = max(macroNormalActive, r1.z);
        regionNormalBlend = max(regionNormalBlend, r1.z);
      }
    }
  }
  if (uRegionCount > 2.5) {
    vec3 r2 = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uRegionBounds2, uRegionFeather2);
    if (r2.z > 0.001) {
      if (uRegionHasAlbedo2 > 0.5) {
        macroAlbedo = blendRegionAlbedo(macroAlbedo, texture2D(uRegionAlbedo2, r2.xy).rgb, r2.z);
        regionAlbedoBlend = max(regionAlbedoBlend, r2.z);
      }
      if (uRegionHasNormal2 > 0.5) {
        vec3 rn = texture2D(uRegionNormal2, r2.xy).xyz * 2.0 - 1.0;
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

  vec4 biomeMask = texture2D(uBiomeMaskMap, vUv);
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

  // Detect baked inland lakes/rivers in high-res albedo tiles where elevation sits at or slightly above uSeaLevel
  float waterHueSignal = (macroAlbedo.b - macroAlbedo.r) * 0.72 + (macroAlbedo.g - macroAlbedo.r) * 0.28;
  float inlandLakeMask = 0.0;
  if (uHasAlbedoMap > 0.5) {
    inlandLakeMask = smoothstep(0.026, 0.064, waterHueSignal)
                   * smoothstep(0.018, 0.048, macroAlbedo.b - macroAlbedo.r)
                   * (1.0 - smoothstep(0.045, 0.135, slope))
                   * (1.0 - smoothstep(0.28, 0.55, landElev))
                   * (1.0 - snowMask);
    oceanMask = max(oceanMask, inlandLakeMask);
  }

  // Natural cinema-grade micro-albedo palette (vibrant geological strata, emerald moss, warm sand & volcanic basalt)
  vec3 strataRockCol = mix(vec3(0.10, 0.10, 0.12), vec3(0.41, 0.34, 0.25), triDetail.x);
  vec3 cliffFractureCol = mix(vec3(0.075, 0.085, 0.108), vec3(0.31, 0.27, 0.23), ridgedCliff.x * 0.65 + triDetail.x * 0.35);
  vec3 alpineSnowCol = mix(vec3(0.80, 0.86, 0.94), vec3(0.96, 0.97, 0.99), fbmMeso.x * 0.55 + triDetail.x * 0.45);
  vec3 canopyCol = mix(vec3(0.048, 0.135, 0.046), vec3(0.185, 0.310, 0.092), fbmMeso.x * 0.62 + triDetail.x * 0.38);
  vec3 alluvialCol = mix(vec3(0.25, 0.21, 0.14), vec3(0.41, 0.34, 0.22), fbmMeso.x);
  vec3 coastSandCol = mix(vec3(0.40, 0.34, 0.23), vec3(0.60, 0.51, 0.36), triDetail.x);
  vec3 ashBasaltCol = mix(vec3(0.095, 0.088, 0.098), vec3(0.36, 0.24, 0.18), ridgedCliff.x * 0.50 + triDetail.x * 0.50);
  vec3 desertSandCol = mix(vec3(0.56, 0.40, 0.22), vec3(0.72, 0.55, 0.32), triDetail.x);
  vec3 aridStoneCol = mix(desertSandCol, ashBasaltCol, smoothstep(0.22, 0.42, latAbs));

  // Preserve crispness of 4K regional albedo while enriching close-up micro-texture
  float closeUpMask = 1.0 - smoothstep(0.25, 3.65, uCameraAlt);
  float procTintStrength = detailWeight * mix(1.0, mix(0.75, 0.88, closeUpMask), regionAlbedoBlend);
  vec3 landAlbedo = macroAlbedo;
  landAlbedo = mix(landAlbedo, mix(landAlbedo, aridStoneCol, 0.54), aridWeight * procTintStrength);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, canopyCol, 0.56), forestMask * procTintStrength);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, alluvialCol, 0.44), siltMask * procTintStrength);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, coastSandCol, 0.54), coastMask * procTintStrength);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, strataRockCol, 0.56), smoothstep(0.035, 0.18, slope) * detailWeight);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, cliffFractureCol, 0.70), cliffMask * detailWeight);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, alpineSnowCol, 0.58), snowMask * detailWeight);

  // Close-up ground micro-contrast deepening & gentle highlight control (uCameraAlt < 3.65)
  float nonSnow = 1.0 - snowMask;

  // Enrich mossy/emerald valleys, carved cliff strata, volcanic ash streaks & rock crevices at low altitude
  vec3 deepEmeraldMoss = vec3(0.065, 0.185, 0.058);
  vec3 sunlitGladeMoss = vec3(0.185, 0.295, 0.095);
  vec3 darkSlateCrevice = vec3(0.064, 0.074, 0.094);
  vec3 warmOchreStone = vec3(0.54, 0.41, 0.25);
  float creviceSharp = pow(clamp(1.0 - ridgedCliff.x, 0.0, 1.0), 1.20) * (0.44 + 0.56 * cliffMask) * nonSnow;
  float strataBandDark = smoothstep(0.54, 0.88, 1.0 - triDetail.x) * (0.25 + 0.75 * cliffMask) * nonSnow * lowAltSharp;
  float valleyGreenMask = clamp((1.0 - cliffMask) * (1.0 - coastMask) * (1.0 - aridWeight * 0.88) * nonSnow * (0.50 + 0.50 * forestMask), 0.0, 1.0);
  float sunlitFacet = smoothstep(0.50, 0.85, ridgedCliff.x * 0.55 + triDetail.x * 0.45) * (0.42 + 0.58 * cliffMask) * nonSnow;

  vec3 emeraldShade = mix(deepEmeraldMoss, sunlitGladeMoss, smoothstep(0.32, 0.72, fbmMeso.x));
  landAlbedo = mix(landAlbedo, mix(landAlbedo, emeraldShade, 0.48), valleyGreenMask * closeUpMask * 0.76);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, darkSlateCrevice, 0.64), clamp(creviceSharp + strataBandDark * 0.54, 0.0, 1.0) * max(closeUpMask * 0.82, lowAltSharp * 0.90));
  landAlbedo = mix(landAlbedo, mix(landAlbedo, warmOchreStone, 0.36), sunlitFacet * max(closeUpMask * 0.66, lowAltSharp * 0.76));

  // Volcanic ashland & desert meso-contrast on low-slope arid plateaus & caldera flanks
  float aridPlateau = clamp((aridWeight + 0.25 * smoothstep(0.18, 0.45, landElev)) * (1.0 - cliffMask * 0.4) * nonSnow, 0.0, 1.0);
  float ashStreak = smoothstep(0.36, 0.76, ridgedCliff.x * 0.55 + fbmMeso.x * 0.45);
  float basalticAsh = smoothstep(0.18, 0.36, latAbs) * aridPlateau;
  landAlbedo = mix(landAlbedo, mix(landAlbedo, ashBasaltCol, 0.56), ashStreak * closeUpMask * basalticAsh);

  // Tactile meso-scale geological variation & cultivated countryside/meadows on low-slope temperate plains
  float hillMeso = smoothstep(0.24, 0.76, fbmMeso.x * 0.58 + ridgedCliff.x * 0.42);
  vec3 warmGrassEarth = mix(vec3(0.095, 0.185, 0.062), vec3(0.27, 0.265, 0.13), hillMeso);
  float gentleHillMask = (1.0 - cliffMask) * (1.0 - coastMask) * (1.0 - aridWeight * 0.80) * nonSnow * (1.0 - oceanMask);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, warmGrassEarth, 0.42), gentleHillMask * closeUpMask * 0.82);

  // Subtle organic pasture/meadow patchwork & rustic hedgerow mottling around inland lakes and lowlands
  float lowlandTemperate = gentleHillMask * (1.0 - smoothstep(0.20, 0.56, landElev)) * (1.0 - forestMask * 0.55);
  float meadowPatch = psNoise3D(worldScaled * 9.5 + vec3(4.1, 2.7, 8.3));
  float pastureDetail = psNoise3D(worldScaled * 26.0 + vec3(9.4, 1.3, 5.8));
  float grassMicro = psNoise3D(worldScaled * 68.0 + vec3(2.2, 6.9, 3.4));
  float hedgerowBand = 1.0 - smoothstep(0.015, 0.10, abs(meadowPatch - 0.5));
  vec3 lushPasture = mix(vec3(0.125, 0.265, 0.078), vec3(0.295, 0.335, 0.128), smoothstep(0.22, 0.78, pastureDetail * 0.70 + grassMicro * 0.30));
  vec3 hedgerowDark = vec3(0.065, 0.150, 0.048);
  vec3 countrysideCol = mix(lushPasture, hedgerowDark, hedgerowBand * 0.54);
  landAlbedo = mix(landAlbedo, countrysideCol, lowlandTemperate * closeUpMask * 0.68);

  // Gently compress over-bright pale non-snow land pixels (> 0.74) without muddying midtones
  float landLuma = dot(landAlbedo, vec3(0.2126, 0.7152, 0.0722));
  float paleCloseUp = smoothstep(0.42, 0.78, landLuma) * nonSnow * closeUpMask;
  float overBrightExcess = max(landLuma - 0.74, 0.0) * nonSnow;
  float compressedLuma = (landLuma - overBrightExcess * 0.58) * mix(1.0, 0.84, paleCloseUp);
  float lumaScale = landLuma > 1e-4 ? clamp(compressedLuma / landLuma, 0.68, 1.0) : 1.0;
  landAlbedo *= lumaScale;

  // Fine tonal micro-contrast & wet shoreline darkening
  float microContrast = mix(1.0, mix(0.84, 0.72, closeUpMask) + mix(0.32, 0.52, closeUpMask) * (triDetail.x * 0.65 + fbmMeso.x * 0.35), detailWeight * mix(0.76, 0.96, closeUpMask));
  landAlbedo *= microContrast;
  float wetShore = (1.0 - smoothstep(0.0, 0.014, landElev)) * (1.0 - oceanMask);
  landAlbedo *= mix(1.0, 0.78, wetShore);

  // Micro-roughness fusion
  float baseRough = uHasRoughnessMap > 0.5 ? texture2D(uRoughnessMap, vUv).r : 0.80;
  float procRough = 0.78;
  procRough = mix(procRough, 0.90, forestMask);
  procRough = mix(procRough, 0.83, cliffMask);
  procRough = mix(procRough, 0.48, snowMask);
  procRough = mix(procRough, 0.26, wetShore);
  float landRoughness = mix(baseRough, procRough, clamp(detailWeight * 0.65 + (1.0 - uHasRoughnessMap), 0.0, 1.0));

  // Build world-space tangent frame aligned with East (+lon) and North (+lat)
  vec3 refUp = abs(sphereDir.y) < 0.98 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(refUp, geomNormal));
  vec3 B = cross(geomNormal, T);

  // Analytic procedural gradient
  vec3 procGrad =
      fbmMeso.yzw * mix(0.24, 0.12, snowMask) +
      ridgedCliff.yzw * (0.24 + 0.66 * cliffMask) +
      triDetail.yzw * (0.16 + 0.28 * cliffMask + 0.12 * forestMask);

  // Combine global + regional 4K tangent-space normal map with strong, crisp authority
  vec3 macroNormalPerturb = vec3(0.0);
  if (macroNormalActive > 0.001) {
    float normalGain = mix(0.85, 1.42, regionNormalBlend) * macroNormalActive;
    macroNormalPerturb = (T * macroNormalTS.x + B * macroNormalTS.y) * normalGain;
  }

  vec3 landTangGrad = procGrad - geomNormal * dot(procGrad, geomNormal);
  float closeBumpBoost = 1.0 - smoothstep(0.35, 2.5, uCameraAlt);
  float bumpStrength = mix(0.045, mix(0.21, 0.30, closeBumpBoost), detailWeight) * (mix(0.58, 0.95, closeUpMask) + 1.15 * cliffMask) * (1.0 - 0.50 * snowMask);
  vec3 landNormal = normalize(geomNormal + macroNormalPerturb - landTangGrad * bumpStrength);

  // -------------------------------------------------------------------------
  // 2b) Directional Ridge Self-Shadowing & Deep Cavity AO
  // -------------------------------------------------------------------------
  vec3 sunTangent = sunDir - sphereDir * dot(sunDir, sphereDir);
  float sunTanLen = length(sunTangent);
  vec3 sunStepDir = sunTanLen > 1e-4 ? (sunTangent / sunTanLen) : T;

  // Sample high-frequency ridged relief shifted toward the sun to carve razor-sharp ridge shadows
  float ridgeHere = ridgedCliff.x;
  float ridgeTowardSun = clamp(ridgedCliff.x + dot(ridgedCliff.yzw, sunStepDir) * 0.648, 0.0, 1.0);
  float ridgeSlopeShadow = clamp((ridgeTowardSun - ridgeHere) * (1.55 + 1.85 * cliffMask) * (1.0 - 0.55 * snowMask), 0.0, 1.0);

  // Also derive micro-shadowing from macro normal map tilt away from the sun
  float macroSunDot = dot(normalize(geomNormal + macroNormalPerturb * 1.35), sunDir);
  float geomSunDot = dot(geomNormal, sunDir);
  float macroSelfShadow = smoothstep(-0.08, 0.22, macroSunDot) * smoothstep(-0.12, 0.18, geomSunDot);

  // Combine directional ridge shadow with grazing-angle sun factor (stronger at low sun!)
  float lowSunBoost = mix(1.38, 0.62, smoothstep(0.05, 0.65, sunElev));
  float ridgeShadow = 1.0 - clamp(ridgeSlopeShadow * lowSunBoost * mix(0.12, 0.34, detailWeight) * (0.22 + 0.78 * cliffMask), 0.0, 0.45);
  float terrainSelfShadow = clamp(ridgeShadow * mix(0.40, 1.0, macroSelfShadow), 0.20, 1.0);

  // Cavity AO deepens crevices, volcanic basalt fissures & sedimentary ledges at low altitude
  float cavityAO = mix(
    1.0,
    clamp(mix(0.60, 0.36, max(closeUpMask, lowAltSharp)) + 0.38 * ridgeHere + 0.16 * triDetail.x + 0.10 * fbmMeso.x, 0.30, 1.0),
    mix(0.40, 1.0, detailWeight) * (0.56 + 0.44 * cliffMask)
  );

  // -------------------------------------------------------------------------
  // 2c) Low-Altitude 4x4 PBR Splatting + Height-Blend + Border Fade
  // -------------------------------------------------------------------------
  float splatAltFade = 1.0 - smoothstep(1.8, 3.8, uCameraAlt);
  float splatMicroBlend = 1.0 - smoothstep(0.45, 2.85, uCameraAlt);
  if (uHasSplatAtlas > 0.5 && splatAltFade > 0.005 && oceanMask < 0.995) {
    vec3 nAbs = abs(geomNormal);

    // Choose dominant ground, rock, and snow/shore tiles for this fragment
    float groundTile = 3.0; // temperate_meadow
    if (aridWeight > 0.45) {
      groundTile = landElev > 0.32 ? 5.0 : 6.0; // ashland_gravel vs desert_dunes
    } else if (siltMask > 0.58 && fbmMeso.x < 0.46) {
      groundTile = 8.0; // marsh_peat only in true bog pockets
    } else if (forestMask > 0.38 || latAbs > 0.48) {
      groundTile = 2.0; // boreal_taiga
    }

    float rockTile = 0.0; // granite_cliff
    if (aridWeight > 0.42 && landElev > 0.38) {
      rockTile = 4.0; // volcanic_basalt
    } else if (coastMask > 0.25 || landElev < 0.22) {
      rockTile = 7.0; // karst_limestone
    }

    float accentTile = coastMask > 0.35 && snowMask < 0.25 ? 9.0 : 1.0; // river_pebble vs alpine_snow
    float accentW = coastMask > 0.35 && snowMask < 0.25 ? coastMask : snowMask;
    float roadW = clamp(roadMask * uShowRoads * (1.0 - cliffMask * 0.8), 0.0, 1.0);
    float groundW = max(1.0 - cliffMask - accentW - roadW, 0.05);

    // Fast dominant-axis UV projection (strict 6-read sampleSplatAtlas path)
    vec2 baseDomUv = (nAbs.y >= nAbs.x && nAbs.y >= nAbs.z)
      ? worldScaled.xz
      : ((nAbs.x >= nAbs.z) ? worldScaled.zy : worldScaled.xy);
    // Strong organic UV domain warp breaks periodic grid repetition across meso & micro scales
    vec2 organicWarp = (fbmMeso.yz * 0.24 + triDetail.yz * 0.09) * (1.0 - roadW);
    vec2 uvMeso = baseDomUv * 32.0 + organicWarp * 1.65;
    vec2 uvMicro = vec2(
      baseDomUv.x * 0.7986 - baseDomUv.y * 0.6018,
      baseDomUv.x * 0.6018 + baseDomUv.y * 0.7986
    ) * 145.0 + vec2(0.37, 0.71) + organicWarp * 3.8;

    float secTile = rockTile;
    float secW = cliffMask;
    if (roadW > 0.12) {
      secTile = 10.0;
      secW = roadW * 1.35;
    } else if (accentW > cliffMask && accentW > 0.15) {
      secTile = accentTile;
      secW = accentW;
    }

    vec3 alb0, nor0, rh0;
    vec3 alb1, nor1, rh1;
    vec3 splatAlbedo;
    vec3 splatNorTS;
    vec3 splatRH;

    if (secW > 0.08 && groundW > 0.08) {
      // Mixed ground + cliff/road/accent: sample primary at meso-to-mid and secondary at micro-scale
      sampleSplatAtlas(mix(uvMeso, uvMicro, splatMicroBlend * 0.35), groundTile, alb0, nor0, rh0);
      sampleSplatAtlas(mix(uvMeso * 1.18 + vec2(0.17, 0.31), uvMicro, splatMicroBlend * 0.85), secTile, alb1, nor1, rh1);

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
      // Single dominant material: 2-scale meso (32x) + rotated micro (145x) blended by uCameraAlt
      float domTile = (secW >= groundW) ? secTile : groundTile;
      sampleSplatAtlas(uvMeso, domTile, alb0, nor0, rh0);
      sampleSplatAtlas(uvMicro, domTile, alb1, nor1, rh1);

      splatAlbedo = mix(alb0, alb0 * clamp(dot(alb1, vec3(0.333)) * 2.15, 0.52, 1.50), splatMicroBlend * 0.65);
      splatNorTS = normalize(mix(nor0, nor1, splatMicroBlend * 0.72));
      splatRH = mix(rh0, rh1, splatMicroBlend * 0.60);
    }

    // Preserve macro biome hue/luminance while injecting crisp PBR micro-detail; soften albedo tiling above low altitude
    float splatAlbedoStrength = mix(0.45, 0.92, splatMicroBlend) * splatAltFade;
    vec3 harmonizedSplat = mix(splatAlbedo, landAlbedo * clamp(dot(splatAlbedo, vec3(0.333)) * 2.38, 0.52, 1.48), 0.54 * (1.0 - roadW));
    landAlbedo = mix(landAlbedo, harmonizedSplat, splatAlbedoStrength);
    landAlbedo *= mix(1.0, 0.62, wetShore * 0.5 * splatAltFade);

    float splatRough = clamp(mix(splatRH.r, 0.24, wetShore), 0.18, 0.98);
    landRoughness = mix(landRoughness, splatRough, splatAltFade * 0.78);

    float splatNormalGain = mix(0.85, 1.65, lowAltSharp) * splatAltFade;
    landNormal = normalize(landNormal + (T * splatNorTS.x + B * splatNorTS.y) * splatNormalGain);
    cavityAO = mix(cavityAO, min(cavityAO, splatRH.b), splatAltFade * 0.74);
  }

  // High-altitude 2D border mask (smoothly fades out below uCameraAlt < 1.8)
  if (uHasBorderMask > 0.5 && uShowBorders > 0.5) {
    float borderAltFade = smoothstep(1.2, 2.8, uCameraAlt);
    if (borderAltFade > 0.005) {
      vec4 borderSample = texture2D(uBorderMaskMap, vUv);
      landAlbedo = mix(landAlbedo, borderSample.rgb, borderSample.a * borderAltFade * 0.78);
    }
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

  // 4-stop physical water column: crystal-clear turquoise shallows -> jewel sapphire shelf -> pelagic blue -> abyssal navy
  float lakeClarityBoost = mix(1.0, 1.15, closeUpMask);
  vec3 reefTurquoise = vec3(0.062, 0.385, 0.430) * lakeClarityBoost;
  vec3 shelfTeal = vec3(0.022, 0.225, 0.345) * lakeClarityBoost;
  vec3 midSapphire = vec3(0.009, 0.082, 0.215) * mix(1.0, 1.22, closeUpMask);
  vec3 abyssNavy = vec3(0.003, 0.014, 0.050);

  oceanBase = mix(reefTurquoise, shelfTeal, smoothstep(0.0, 0.055, bathyDepth));
  oceanBase = mix(oceanBase, midSapphire, smoothstep(0.042, 0.18, bathyDepth));
  oceanBase = mix(oceanBase, abyssNavy, smoothstep(0.16, 0.50, bathyDepth));
  // Sunlit subsurface scattering glow in clear coastal shallows & inland lake margins
  shallowScatter = (1.0 - smoothstep(0.0, 0.105, bathyDepth)) * smoothstep(-0.02, 0.45, sunElev);
  oceanBase += vec3(0.024, 0.105, 0.125) * shallowScatter * (0.65 + 0.35 * fbmMeso.x);

  if (uHasAlbedoMap > 0.5) {
    // Preserve luminous bathymetry while letting subtle baked coastal/lake color cues shine through
    float mapWaterMix = 0.015;
    oceanBase = mix(oceanBase, macroAlbedo * 0.25 + oceanBase * 0.75, mapWaterMix);
  }
  if (uHasSplatAtlas > 0.5 && splatAltFade > 0.005 && bathyDepth < 0.12 && oceanMask > 0.01) {
    vec3 bedAlb, bedNor, bedRH;
    sampleSplatAtlas(worldScaled.xz * 2.2, 11.0, bedAlb, bedNor, bedRH);
    float bedVis = (1.0 - smoothstep(0.0, 0.045, bathyDepth)) * splatAltFade * 0.11;
    oceanBase = mix(oceanBase, bedAlb * vec3(0.58, 0.92, 0.92), bedVis);
  }

  // Dual-scale animated 3D wave normal perturbation: ocean swell + crisp capillary lake/sea ripples
  vec3 waveCoordA = sphereDir * (uPlanetRadius * 17.5 * max(uDetailScale, 0.2)) + vec3(uTime * 0.18, uTime * 0.07, -uTime * 0.14);
  vec3 waveCoordB = sphereDir * (uPlanetRadius * 48.0 * max(uDetailScale, 0.2)) + vec3(-uTime * 0.26, uTime * 0.16, uTime * 0.21);
  vec4 waveA = psNoise3DGrad(waveCoordA);
  vec4 waveB = psNoise3DGrad(waveCoordB);
  vec3 waveGrad = waveA.yzw * 0.58 + waveB.yzw * 0.42;
  vec3 waveTang = waveGrad - sphereDir * dot(waveGrad, sphereDir);
  float waveAmp = mix(0.018, 0.105, detailWeight) * mix(1.0, 0.78, shallowScatter * 0.45);
  oceanNormal = normalize(sphereDir - waveTang * waveAmp);
  waveDetailX = waveB.x;

  // Crisp sunlit whitewater shoreline foam (organic broken surf lace, zero uniform chalky outline)
  float foamPatch = psNoise3D(sphereDir * (uPlanetRadius * 28.0) + vec3(2.1, -1.4, 3.7));
  float foamNoise = psNoise3D(sphereDir * (uPlanetRadius * 72.0) + vec3(uTime * 0.32, 0.0, -uTime * 0.26));
  float shoreWidth = mix(0.009, 0.024, foamPatch);
  float shoreBand = 1.0 - smoothstep(0.0, shoreWidth, depthNorm);
  float innerLace = 1.0 - smoothstep(0.0, shoreWidth * 0.38, depthNorm);
  float waveBreak = sin(depthNorm * 380.0 - uTime * 2.2 + foamNoise * 5.8) * 0.5 + 0.5;
  float foamBreakup = smoothstep(0.38, 0.76, waveBreak * 0.48 + foamNoise * 0.44 + foamPatch * 0.28);
  foamMask = clamp((shoreBand * foamBreakup + innerLace * smoothstep(0.32, 0.78, foamNoise) * 0.42) * mix(0.36, 0.88, detailWeight), 0.0, 0.90);
  }
  vec3 foamColor = vec3(0.92, 0.96, 0.98);

  // -------------------------------------------------------------------------
  // 4) Cinema-Grade Direct Sunlight, Cool-Indigo Shadow Bounce & Terminator
  // -------------------------------------------------------------------------
  vec3 N = normalize(mix(landNormal, oceanNormal, oceanMask));
  float roughness = mix(landRoughness, mix(0.075, 0.42, foamMask), oceanMask);
  vec3 baseColor = mix(landAlbedo, mix(oceanBase, foamColor, foamMask), oceanMask);
  vec3 F0 = mix(vec3(0.035), vec3(0.02), oceanMask);

  vec3 sunColor = computeSunColor(sunElev);
  float dayMask = smoothstep(-0.10, 0.12, sunElev);
  float NdotL = max(dot(N, sunDir), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  vec3 H = normalize(sunDir + V);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);

  // Cook-Torrance specular
  float D = ggxDistribution(NdotH, roughness);
  float G = smithGeometry(NdotV, NdotL, roughness);
  vec3 F = fresnelSchlick(HdotV, F0);
  vec3 specBRDF = (D * G * F) / (4.0 * NdotV * NdotL + 0.001);

  // Delicate dual-scale specular wave glints: soft broad sheen + crisp capillary sparkle on ocean & lake waves
  float capillarySparkle = ggxDistribution(NdotH, 0.042) * 0.095 * (0.45 + 0.55 * smoothstep(0.35, 0.82, waveDetailX));
  float broadWaveSheen = ggxDistribution(NdotH, 0.21) * 0.28;
  float waterFresnelGlint = fresnelSchlick(NdotV, vec3(0.026)).r;
  float oceanGlint = oceanMask * (1.0 - foamMask) * (broadWaveSheen + capillarySparkle) * waterFresnelGlint;
  vec3 kD = (vec3(1.0) - F);

  // Sun-shifted cloud-to-surface soft shadows (fade out smoothly below the cloud deck)
  float cloudDeckAlt = max(uCloudRadius - uPlanetRadius, uPlanetRadius * 0.018);
  float cloudShadowAltFade = smoothstep(4.2, 9.5, uCameraAlt) * uShowClouds;
  float cloudShadowFactor = 1.0;
  if (cloudShadowAltFade > 0.004 && dayMask > 0.004 && uCloudOpacity > 0.01) {
    float sinSunElev = max(sunElev, 0.16);
    float cloudProjStep = clamp((cloudDeckAlt / max(uPlanetRadius, 1.0)) / sinSunElev, 0.010, 0.085);
    vec3 cloudShadowDir = normalize(sphereDir + sunStepDir * cloudProjStep);
    float cloudShadowDens = psSampleCloudShadow(cloudShadowDir, uTime, uCloudCoverage);
    float shadowStrength = clamp(cloudShadowDens * uCloudOpacity * cloudShadowAltFade * smoothstep(-0.04, 0.22, sunElev), 0.0, 1.0);
    // Slightly softer over bright land/snow, crisp readable dappled shadows across oceans & valleys
    float maxDarken = mix(0.42, 0.52, oceanMask);
    cloudShadowFactor = 1.0 - shadowStrength * maxDarken;
  }

  float directShadow = mix(terrainSelfShadow, 1.0, oceanMask) * cloudShadowFactor;
  vec3 directLight = (kD * baseColor / 3.14159265 + specBRDF + vec3(oceanGlint)) * sunColor * (NdotL * 2.95 * dayMask * directShadow);

  // Cinema contrast: cool atmospheric sapphire sky bounce in shadowed valleys vs warm sunlit alpine ridges
  vec3 shadowIndigo = mix(vec3(0.011, 0.024, 0.062), vec3(0.11, 0.26, 0.62), smoothstep(-0.14, 0.42, sunElev));
  vec3 horizonBounce = mix(vec3(0.036, 0.024, 0.046), vec3(0.46, 0.35, 0.26), smoothstep(-0.14, 0.28, sunElev));
  float skyUp = dot(N, sphereDir) * 0.5 + 0.5;
  vec3 hemiAmbient = mix(horizonBounce * 0.23, shadowIndigo * 0.66, skyUp);

  // Cool atmospheric sapphire bounce tucked into deep shadowed mountain valleys & leeward slopes
  float valleyShadowMask = (1.0 - smoothstep(0.0, 0.34, NdotL * directShadow)) * (1.0 - oceanMask);
  vec3 valleySapphireBounce = vec3(0.055, 0.165, 0.44) * valleyShadowMask * (0.35 + 0.65 * skyUp) * mix(0.20, 0.52, dayMask) * (0.45 + 0.55 * (1.0 - cavityAO));

  // Twilight terminator golden-amber raking light on sunlit alpine peaks & gentle horizon alpenglow
  float terminatorBand = exp(-pow((sunElev + 0.01) * 6.8, 2.0));
  vec3 twilightBounce = vec3(0.60, 0.26, 0.11) * terminatorBand * (0.28 + 0.72 * skyUp) * 0.30;
  float rakingZone = exp(-pow((sunElev - 0.045) * 5.0, 2.0));
  float alpinePeakMask = smoothstep(0.26, 0.74, landElev + slope * 0.40) * (1.0 - oceanMask);
  float rakingSunFace = smoothstep(0.02, 0.44, NdotL) * terrainSelfShadow * cloudShadowFactor;
  vec3 alpineRakingGold = vec3(1.36, 0.66, 0.23) * alpinePeakMask * rakingZone * rakingSunFace * (0.42 + 0.58 * snowMask) * 0.54;

  // Deep shadow contrast: keep night side rich dark sapphire-indigo and give cloud shadows cool sky fill
  float ambientDayScale = mix(0.13, 0.44, dayMask);
  vec3 cloudShadowSkyTint = mix(vec3(0.86, 0.93, 1.08), vec3(1.0), cloudShadowFactor);
  vec3 ambientLight = baseColor * (hemiAmbient * ambientDayScale * cloudShadowSkyTint + twilightBounce + valleySapphireBounce) * mix(cavityAO, 1.0, oceanMask)
                    + baseColor * alpineRakingGold;

  // Faint, tasteful warm-amber settlement pinpoints on low-altitude habitable night biomes (never neon, never blocky)
  float nightMask = smoothstep(-0.04, -0.20, sunElev) * (1.0 - oceanMask);
  vec3 nocturnalGlow = vec3(0.0);
  if (nightMask > 0.002) {
    float habitableMask = (1.0 - smoothstep(0.03, 0.26, landElev)) * (1.0 - smoothstep(0.05, 0.15, slope)) * (1.0 - snowMask);
    float valleyCoastAffinity = 0.65 + 0.45 * clamp(coastMask + siltMask, 0.0, 1.0);
    float macroCluster = smoothstep(0.55, 0.80, psNoise3D(sphereDir * 18.5 + vec3(4.2, 1.7, 8.9)));
    float townNodes = pow(smoothstep(0.66, 0.94, psNoise3D(sphereDir * 118.0 + vec3(12.4, 3.1, 7.6))), 1.65);
    float finePinpoints = pow(smoothstep(0.74, 0.96, psNoise3D(sphereDir * 285.0 + vec3(3.7, 8.2, 1.9))), 2.0);
    float nightAltAtten = smoothstep(0.35, 1.8, uCameraAlt);
    float citySignal = habitableMask * valleyCoastAffinity * macroCluster * (townNodes * 0.64 + finePinpoints * 0.58) * nightAltAtten;
    nocturnalGlow = vec3(1.0, 0.67, 0.30) * citySignal * nightMask * 0.30;
  }

  // Ocean & inland lake Fresnel sky reflection (rich sapphire zenith, luminous azure-teal horizon & crisp sun shimmer)
  vec3 R = reflect(-V, oceanNormal);
  float reflUp = clamp(dot(R, sphereDir), 0.0, 1.0);
  float reflSun = pow(max(dot(R, sunDir), 0.0), 28.0) * dayMask * cloudShadowFactor;
  vec3 lakeSkyZenith = shadowIndigo * vec3(1.25, 1.56, 1.98);
  vec3 clearSkyHorizon = mix(vec3(0.24, 0.58, 0.80), horizonBounce * vec3(0.75, 0.92, 1.15), 0.22);
  vec3 lakeSkyHorizon = mix(clearSkyHorizon, vec3(0.18, 0.60, 0.78), 0.46);
  vec3 skyReflCol = mix(lakeSkyHorizon, lakeSkyZenith, pow(reflUp, 0.46)) * mix(0.14, 1.18, dayMask);
  skyReflCol += sunColor * reflSun * 0.64;
  vec3 oceanFresnel = fresnelSchlick(NdotV, vec3(0.032));
  vec3 surfaceColor = directLight + ambientLight + nocturnalGlow + oceanMask * (1.0 - foamMask) * skyReflCol * oceanFresnel * mix(1.04, 1.26, closeUpMask);

  // -------------------------------------------------------------------------
  // 5) Real-Time Rayleigh + Mie Aerial Perspective Haze
  // -------------------------------------------------------------------------
  float atmoThickness = max(uAtmosphereRadius - uPlanetRadius, uPlanetRadius * 0.045);
  float fragAlt = max(length(vWorldPos - uPlanetCenter) - uPlanetRadius, 0.0);
  float avgAlt = 0.5 * (uCameraAlt + fragAlt);
  float densityFactor = exp(-avgAlt / (atmoThickness * 0.40));

  float hazeOpticalDepth = (viewDist / max(atmoThickness * 4.4, 0.5)) * densityFactor * uAerialHazeStrength;
  float hazeAmount = 1.0 - exp(-hazeOpticalDepth * 0.96);
  // Crisp orbital views; strong atmospheric depth layering across distant mountain ranges near surface
  float orbitalAtten = mix(1.0, 0.22, smoothstep(0.18, 1.30, altRatio));
  hazeAmount = clamp(hazeAmount * orbitalAtten, 0.0, 0.80);

  float cosTheta = dot(-V, sunDir);
  float rPhase = psRayleighPhase(cosTheta);
  float mPhase = psMiePhase(cosTheta, 0.74);

  vec3 rayleighHaze = vec3(0.25, 0.54, 0.96) * (0.64 + 0.72 * rPhase);
  vec3 mieHaze = vec3(1.06, 0.75, 0.44) * (0.32 * mPhase);
  vec3 twilightHaze = vec3(0.36, 0.17, 0.17);
  vec3 hazeColor = mix(twilightHaze, rayleighHaze + mieHaze, smoothstep(-0.14, 0.26, sunElev));
  hazeColor *= mix(0.08, 0.94, dayMask);

  // Keep immediate close-up foreground crisp while preserving rich oblique aerial haze on distant ridges
  float nearClear = smoothstep(0.08, 0.65, viewDist);
  float effectiveHaze = hazeAmount * mix(1.0, nearClear, closeUpMask * 0.75);

  // Wavelength-dependent transmittance extinction on distant ridges
  vec3 transmittance = exp(-vec3(0.20, 0.36, 0.62) * effectiveHaze * 0.94);
  vec3 finalColor = surfaceColor * transmittance + hazeColor * effectiveHaze;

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
    uCloudCoverage: { value: Number.isFinite(Number(cloudCoverage)) ? Number(cloudCoverage) : 0.46 },
    uCloudOpacity: { value: Number.isFinite(Number(cloudOpacity)) ? Number(cloudOpacity) : 0.78 },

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

  // Stretch slightly along longitude for crisp trade-wind streaks
  vec3 windStretch = vec3(p.x * 1.15, p.y * 1.55, p.z * 1.15);
  vec3 warped = windStretch * 3.1 + warp * 1.12;

  float baseShape = cloudFbm(warped);
  float wispyStreaks = cloudFbm(warped * 2.75 - warp * 0.58 + vec3(t * 0.014, 0.0, -t * 0.011));

  // Mid-latitude cyclonic storm tracks + equatorial convergence with clear windows
  float beltMod = 0.94 + 0.12 * cos(lat * 5.2) + 0.07 * sin(lat * 9.4);
  float raw = (baseShape * 0.62 + wispyStreaks * 0.38) * beltMod;

  float threshold = 0.74 - clamp(uCloudCoverage, 0.15, 0.85) * 0.44;
  return smoothstep(threshold - 0.030, threshold + 0.160, raw);
}

void main() {
  float cloudAlt = max(uCloudRadius - uPlanetRadius, uPlanetRadius * 0.01);

  // Smooth altitude fade as camera dives through the cloud deck
  float altFade = smoothstep(3.8, 8.5, uCameraAlt);
  float viewDist = length(uCameraPos - vWorldPos);
  float nearFade = smoothstep(cloudAlt * 0.80, cloudAlt * 2.2, viewDist);
  float visibility = altFade * nearFade * uShowClouds;
  if (visibility <= 0.003) {
    discard;
  }

  vec3 dir = normalize(vSphereDir);
  vec3 sunDir = normalize(uSunDir);
  vec3 V = normalize(uCameraPos - vWorldPos);

  float density = sampleCloudDensity(dir, uTime);

  // Tangent direction toward the sun for both self-shadowing and subtle drop-shadow hint
  vec3 sunTangent = sunDir - dir * dot(sunDir, dir);
  float sunTanLen = length(sunTangent);
  vec3 shadowStepDir = sunTanLen > 1e-4 ? (sunTangent / sunTanLen) : vec3(0.0, 1.0, 0.0);

  // Subtle drop-shadow hint cast slightly anti-sunward beneath cloud edges
  float sunElev = dot(dir, sunDir);
  float dayMask = smoothstep(-0.12, 0.16, sunElev);
  float shadowOffsetDensity = sampleCloudDensity(normalize(dir + shadowStepDir * 0.013), uTime);
  float dropShadowHint = clamp(shadowOffsetDensity - density * 0.85, 0.0, 1.0) * dayMask * 0.34;

  if (density <= 0.005 && dropShadowHint <= 0.004) {
    discard;
  }

  // Directional volumetric self-shadowing along cloud tops
  float sunSample = sampleCloudDensity(normalize(dir + shadowStepDir * 0.018), uTime);
  float selfShadow = clamp(1.0 - max(sunSample - density * 0.70, 0.0) * 2.05, 0.34, 1.0);

  float sunsetBand = exp(-pow((sunElev - 0.01) * 6.8, 2.0));

  vec3 litTopCol = vec3(1.01, 0.99, 0.97);
  vec3 sunsetCol = vec3(1.14, 0.60, 0.28);
  vec3 shadowBaseCol = vec3(0.18, 0.26, 0.40);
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
  cloudCoverage = 0.46,
  cloudOpacity = 0.78,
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

  if (spMesh && spMesh.material && spMesh.material.uniforms) {
    if (hasTime && spMesh.material.uniforms.uTime) {
      spMesh.material.uniforms.uTime.value = timeVal;
    }
    if (spaceOpacity !== null && spaceOpacity !== undefined && Number.isFinite(Number(spaceOpacity)) && spMesh.material.uniforms.uOpacity) {
      spMesh.material.uniforms.uOpacity.value = Math.min(Math.max(Number(spaceOpacity), 0.0), 1.0);
    }
  }
}
