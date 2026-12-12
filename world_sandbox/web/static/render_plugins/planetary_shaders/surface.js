/** Planetary CDLOD surface PBR + 12-biome splat + water Fresnel + cloud-shadow dapple shaders. */

import * as THREE from "three";
import { GLSL_NOISE_LIB } from "./noise_lib.js";
import { GLSL_OCEAN_TIME_LIB } from "./ocean_time_lib.js";
import { GLSL_SHADOW_MIRROR_LIB } from "./shadow_mirror_lib.js";
import {
  FALLBACK_ALBEDO_TEX,
  FALLBACK_BIOME_TEX,
  FALLBACK_MASK_TEX,
  FALLBACK_NORMAL_TEX,
  FALLBACK_ROUGHNESS_TEX,
  FALLBACK_SHADOW_TEX,
  FALLBACK_SPLAT_ALBEDO_TEX,
  FALLBACK_SPLAT_RH_TEX,
  FALLBACK_REGION_ALBEDO_ARRAY_TEX,
  FALLBACK_REGION_NORMAL_ARRAY_TEX,
  MAX_REGION_SLOTS,
  disposeRegionArrays,
  _applyRegionSlotsToUniforms,
  _prepareRegionSlots,
  _resolveVec3,
  createTemporalUniforms,
} from "./uniforms.js";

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


export const GLSL_TEMPORAL_FIELD_LIB = /* glsl */ `
uniform vec4 uTemporalGlobal;   // (enabled, worldTime, timeVelocity, lonPhaseSlope)
uniform vec4 uTemporalPhaseW;   // (wPhase, fractureIntensity, lawModeCode, lawStrength)
uniform vec4 uObserverFilter;   // (mortalWeight, liminalWeight, unfilteredWeight, memoryReveal)
uniform vec4 uTemporalTuning;   // (oceanMemoryGain, mirageGain, freezeEpoch, prismGain)
uniform vec4 uTemporalAnchor;   // (anchorDir.x, anchorDir.y, anchorDir.z, anchorLonRad)
uniform vec4 uTemporalFx2;      // (foldSeed, abyssGain, oceanParallaxGain, shadowClarity)
uniform vec4 uTemporalCarrier;  // (oceanMemoryCarrierFreq, mirrorNegativeW, anchorLatRad, stasisFrozenTime)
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

function buildSurfaceFragmentShader({ enableTemporalOcean = true, enableShadowMirror = true } = {}) {
  const oceanTimeLibBlock = enableTemporalOcean ? GLSL_OCEAN_TIME_LIB : "";
  const shadowMirrorLibBlock = enableShadowMirror ? GLSL_SHADOW_MIRROR_LIB : "";
  const waveTimeBlock = enableTemporalOcean
    ? `  TemporalFieldSample tfWave = evalTemporalField(sphereDir, uTime);
  vec2 waveMod = evalOceanWaveTimeMod(sphereDir, tfWave, uTemporalAnchor);
  float wTime = tfWave.effectiveTime * waveMod.x;`
    : `  vec2 waveMod = vec2(1.0, 1.0);
  float wTime = uTime;`;
  const oceanCompositeBlock = enableTemporalOcean
    ? `  if (uTemporalGlobal.x > 0.5) {
    TemporalFieldSample tfSurf = evalTemporalField(sphereDir, uTime);
    finalColor = evalOceanTimeComposite(
      finalColor,
      sphereDir,
      V,
      oceanNormal,
      NdotV,
      dayMask,
      oceanMask,
      inlandLakeMask,
      foamMask,
      fbmMeso,
      ridgedCliff,
      tfSurf,
      uTemporalAnchor,
      uTime,
      uCameraAlt
    );
  }`
    : "";
  const shadowMirrorBlock = enableShadowMirror
    ? `  finalColor = evalShadowAndMirrorWorld(
    finalColor,
    sphereDir,
    sunDir,
    V,
    NdotV,
    sunElev,
    terrainSelfShadow,
    cloudShadowFactor,
    terminatorBand,
    oceanMask,
    vElevNorm,
    slope,
    fbmMeso,
    ridgedCliff,
    T,
    B
  );`
    : "";

  return /* glsl */ `
precision highp float;
precision highp sampler2DArray;

#include <packing>

uniform sampler2D uAlbedoMap;
uniform sampler2D uNormalMap;
uniform sampler2D uRoughnessMap;
uniform sampler2D uBiomeMaskMap;

uniform float uHasAlbedoMap;
uniform float uHasNormalMap;
uniform float uHasRoughnessMap;
uniform float uHasBiomeMaskMap;

// Multi-Region 4K Albedo & Normal Virtual Tile Relay (4 priority-sorted slots)
// Packed WebGL2 DataArrayTexture regional layers (collapses 6 sampler2D -> 2 sampler2DArray,
// freeing 4 hardware texture units under the 16-sampler WebGL2 floor)
uniform sampler2DArray uRegionAlbedoArray;
uniform sampler2DArray uRegionNormalArray;
uniform vec4 uRegionBounds[3]; // vec4(latMin, latMax, lonMin, lonMax) in degrees
uniform vec4 uRegionMeta[3];   // vec4(feather, weight, albedoLayer, normalLayer)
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

// Key-light shadow map: lets city walls / towers cast onto the terrain itself.
uniform sampler2D uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowStrength;
uniform vec2 uShadowTexel;
// x = world units per shadow texel, y = shadow camera depth range (far - near)
uniform vec4 uKeyShadowParams;

// 4x4 Seamless PBR Splat Atlas + Border & Road Masks + Layer Toggles
uniform sampler2D uSplatAlbedoAtlas;
uniform sampler2D uSplatNormalAtlas;
uniform sampler2D uSplatRoughHeightAtlas;
uniform float uHasSplatAtlas;

uniform sampler2D uBiomeMaskFocus;
uniform float uHasBiomeMaskFocus;
uniform vec4 uBiomeMaskBounds;
uniform float uBiomeMaskFeather;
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
${oceanTimeLibBlock}
${shadowMirrorLibBlock}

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
  float f = clamp(max(feather, 0.16) + polarBoost, 0.16, 0.49);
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

// Painted regional plates carry an alpha channel that marks where the plate is authoritative.
// Water bodies and their painted shallows are suppressed in the asset (their coastline never
// matches the real mesh), so alpha doubles as the "do not paint here" mask.
float plateCoverageArray(sampler2DArray texArr, vec2 uv, float layer) {
  return clamp(texture(texArr, vec3(uv, layer)).a, 0.0, 1.0);
}

vec3 sampleSmoothTextureArrayRGB(sampler2DArray texArr, vec2 uv, float layer, vec3 sphereDir, float closeFactor, float texelRadius) {
  if (closeFactor <= 0.02) {
    return texture(texArr, vec3(uv, layer)).rgb;
  }
  vec2 warp = vec2(
    psNoise3D(sphereDir * 240.0 + vec3(3.1, 7.4, 2.2)) - 0.5,
    psNoise3D(sphereDir * 240.0 + vec3(8.7, 1.9, 5.6)) - 0.5
  ) * (texelRadius * 0.85 * closeFactor);
  vec2 cUv = clamp(uv + warp, vec2(0.0005), vec2(0.9995));
  float r = texelRadius * closeFactor;
  vec3 s0 = texture(texArr, vec3(clamp(cUv + vec2( r * 0.72,  r * 0.28), vec2(0.0005), vec2(0.9995)), layer)).rgb;
  vec3 s1 = texture(texArr, vec3(clamp(cUv + vec2(-r * 0.28,  r * 0.72), vec2(0.0005), vec2(0.9995)), layer)).rgb;
  vec3 s2 = texture(texArr, vec3(clamp(cUv + vec2(-r * 0.72, -r * 0.28), vec2(0.0005), vec2(0.9995)), layer)).rgb;
  vec3 s3 = texture(texArr, vec3(clamp(cUv + vec2( r * 0.28, -r * 0.72), vec2(0.0005), vec2(0.9995)), layer)).rgb;
  vec3 smoothCol = (s0 + s1 + s2 + s3) * 0.25;
  vec3 centerCol = texture(texArr, vec3(cUv, layer)).rgb;
  return mix(centerCol, smoothCol, closeFactor * 0.16);
}

vec3 sampleSmoothNormalArrayTS(sampler2DArray texArr, vec2 uv, float layer, vec3 sphereDir, float closeFactor, float texelRadius) {
  vec3 centerN = texture(texArr, vec3(uv, layer)).xyz * 2.0 - 1.0;
  if (closeFactor <= 0.02) {
    return centerN;
  }
  float r = texelRadius * closeFactor;
  vec3 n0 = texture(texArr, vec3(clamp(uv + vec2( r * 0.72,  r * 0.28), vec2(0.0005), vec2(0.9995)), layer)).xyz * 2.0 - 1.0;
  vec3 n1 = texture(texArr, vec3(clamp(uv + vec2(-r * 0.28,  r * 0.72), vec2(0.0005), vec2(0.9995)), layer)).xyz * 2.0 - 1.0;
  vec3 n2 = texture(texArr, vec3(clamp(uv + vec2(-r * 0.72, -r * 0.28), vec2(0.0005), vec2(0.9995)), layer)).xyz * 2.0 - 1.0;
  vec3 n3 = texture(texArr, vec3(clamp(uv + vec2( r * 0.28, -r * 0.72), vec2(0.0005), vec2(0.9995)), layer)).xyz * 2.0 - 1.0;
  vec3 avgN = (n0 + n1 + n2 + n3) * 0.25;
  vec3 blended = mix(centerN, avgN, closeFactor * 0.18);
  vec3 detailDelta = (centerN - avgN) * (0.42 * closeFactor);
  return normalize(vec3(blended.xy + detailDelta.xy, max(blended.z, 0.12)));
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
  return mix(centerCol, smoothCol, closeFactor * 0.16);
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
  vec3 blended = mix(centerN, avgN, closeFactor * 0.18);
  vec3 detailDelta = (centerN - avgN) * (0.42 * closeFactor);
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
  float horizonFactor = smoothstep(-0.06, 0.62, sunElev);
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
  vec2 gDx = dx * 0.105;
  vec2 gDy = dy * 0.105;
  outAlbedo = textureGrad(uSplatAlbedoAtlas, atlasUv, gDx, gDy).rgb;
  outNormalTS = textureGrad(uSplatNormalAtlas, atlasUv, gDx, gDy).xyz * 2.0 - 1.0;
  outRoughHeightAo = textureGrad(uSplatRoughHeightAtlas, atlasUv, gDx, gDy).rgb;
}

// 4 logarithmic tiling octaves: 48x -> 128x -> 384x -> 1152x (fine natural Banana3 PBR from 15km down to 300m)
float getSplatOctaveScale(float octIdx) {
  if (octIdx < 0.5) return 48.0;
  if (octIdx < 1.5) return 128.0;
  if (octIdx < 2.5) return 384.0;
  return 1152.0;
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

// Key-light shadow lookup. Terrain used to be shadow-blind (lights:false), so city
// walls and towers cast nothing onto the ground they stand on. 4-tap PCF over the
// directional light's shadow map; returns 1.0 outside the shadow frustum.
float sampleKeyShadow(vec3 worldPos, float ndotl) {
  if (uShadowStrength <= 0.001) return 1.0;
  vec4 sc = uShadowMatrix * vec4(worldPos, 1.0);
  if (sc.w <= 1e-5) return 1.0;
  vec3 p = sc.xyz / sc.w;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  // Slope-scaled depth bias in light space. The shadow camera now spans a whole city
  // district, so the bias has to follow the texel footprint instead of a fixed number:
  // a grazing surface misses its own depth by roughly one texel times tan(theta).
  float cosT = max(ndotl, 0.06);
  float tanT = sqrt(max(1.0 - cosT * cosT, 0.0)) / cosT;
  float worldPerTexel = max(uKeyShadowParams.x, 1e-6);
  float depthRange = max(uKeyShadowParams.y, 1.0);
  float slack = worldPerTexel * (1.0 + tanT);
  float bias = clamp(slack / depthRange, 0.00004, 0.004);
  vec2 o = uShadowTexel * 1.25;
  float lit = 0.0;
  lit += step(p.z - bias, unpackRGBAToDepth(texture2D(uShadowMap, p.xy + vec2(-o.x, -o.y))));
  lit += step(p.z - bias, unpackRGBAToDepth(texture2D(uShadowMap, p.xy + vec2( o.x, -o.y))));
  lit += step(p.z - bias, unpackRGBAToDepth(texture2D(uShadowMap, p.xy + vec2(-o.x,  o.y))));
  lit += step(p.z - bias, unpackRGBAToDepth(texture2D(uShadowMap, p.xy + vec2( o.x,  o.y))));
  lit = smoothstep(0.06, 0.70, lit * 0.25);
  return mix(1.0 - uShadowStrength, 1.0, lit);
}

void main() {
  vec3 sphereDir = normalize(vSphereDir);
  vec3 geomNormal = normalize(vWorldNormal);
  vec3 sunDir = normalize(uSunDir);
  vec3 toCam = uCameraPos - vWorldPos;
  float viewDist = length(toCam);
  vec3 V = viewDist > 1e-5 ? (toCam / viewDist) : sphereDir;

  float sunElev = dot(sphereDir, sunDir);
  // 1.0 in the golden-hour band, fading to 0 for a high sun. Drives warm haze / sky reflection.
  float lowSun = 1.0 - smoothstep(0.16, 0.58, sunElev);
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
  // The fine 96x shoreline octave only exists to break up sub-pixel stair-stepping at close range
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

  // Composite priority-sorted regional tiles via packed DataArrayTexture layers
  for (int ri = 0; ri < 3; ri++) {
    if (float(ri) >= uRegionCount - 0.5) break;
    vec4 rMeta = uRegionMeta[ri];
    vec3 rUvW = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uRegionBounds[ri], rMeta.x);
    rUvW.z *= rMeta.y;
    if (rUvW.z > 0.001) {
      float rRad = 0.00028 - float(ri) * 0.00002;
      if (rMeta.z >= 0.0) {
        vec3 ra = sampleSmoothTextureArrayRGB(uRegionAlbedoArray, rUvW.xy, rMeta.z, sphereDir, closeDetailFade, rRad);
        float cov = rUvW.z * plateCoverageArray(uRegionAlbedoArray, rUvW.xy, rMeta.z);
        macroAlbedo = blendRegionAlbedo(macroAlbedo, ra, cov);
        regionAlbedoBlend = max(regionAlbedoBlend, cov);
      }
      if (rMeta.w >= 0.0) {
        vec3 rn = sampleSmoothNormalArrayTS(uRegionNormalArray, rUvW.xy, rMeta.w, sphereDir, closeDetailFade, rRad);
        macroNormalTS = blendRegionNormal(macroNormalTS, rn, rUvW.z);
        macroNormalActive = max(macroNormalActive, rUvW.z);
        regionNormalBlend = max(regionNormalBlend, rUvW.z);
      }
    }
  }
  float riverFocusMask = 0.0;
  float borderFocusMask = 0.0;
  if (uHasRoadMaskFocus > 0.5) {
    vec3 rf = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uRoadMaskBounds, uRoadMaskFeather);
    if (rf.z > 0.001) {
      vec4 focusSample = texture2D(uRoadMaskFocus, rf.xy);
      roadMask = focusSample.r * rf.z * uShowRoads;
      riverFocusMask = focusSample.g * rf.z;
      borderFocusMask = focusSample.b * rf.z;
    }
  }
  // Crisp SDF road core (paved stone carriageway) & compacted verge clearing
  float roadCore = smoothstep(0.16, 0.48, roadMask) * uShowRoads * (1.0 - oceanMask);
  float roadVerge = smoothstep(0.05, 0.24, roadMask) * (1.0 - roadCore) * uShowRoads * (1.0 - oceanMask);

  vec4 biomeMask = texture2D(uBiomeMaskMap, safeEqUv);
  if (uHasBiomeMaskFocus > 0.5) {
    vec3 bf = evalRegionUVWeight(latDeg, lonDeg, sphereDir, uBiomeMaskBounds, uBiomeMaskFeather);
    if (bf.z > 0.001) {
      vec4 focusBiome = texture2D(uBiomeMaskFocus, bf.xy);
      // Provincial biome plates only carry reliable vegetation (R) and aridity (G) fields;
      // their snow (B) and alluvial (A) channels are either empty or a land/water mask, so
      // snowline and valley silt keep coming from the global plate. Mixing all four channels
      // wholesale used to paint dry silt over every province and stripped provincial snow.
      biomeMask.rg = mix(biomeMask.rg, focusBiome.rg, bf.z);
    }
  }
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
  float coastMask = (1.0 - smoothstep(0.0, 0.015, landElev)) * (1.0 - oceanMask);
  // Clean physical slope-driven alpine snowline (zero ridged-cell cow-spotting):
  // gentle slopes & plateaus hold continuous wind-swept snow, steep cliffs cleanly shed snow to dark granite
  float snowClimateDrift = (fbmMeso.x - 0.5) * 0.055;
  float slopeSnowHold = 1.0 - smoothstep(0.10, 0.23, slope);
  float altSnow = smoothstep(0.42, 0.62, landElev + latAbs * 0.30 + snowClimateDrift);
  float combinedSnow = max(snowWeight + snowClimateDrift * 0.30, altSnow * 0.96);
  float snowMask = clamp(
    smoothstep(0.44, 0.62, combinedSnow) * slopeSnowHold * (1.0 - smoothstep(0.35, 0.72, aridWeight)),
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
    // Real water absorbs light; the painted shallow rims and pale-teal washes around a lake are
    // bright. Without a darkness gate the hue test mistakes those washes for water and lays a
    // cyan "fog" sheet over the shore.
    float waterLuma = dot(macroAlbedo, vec3(0.2126, 0.7152, 0.0722));
    float waterDarkOk = 1.0 - smoothstep(0.36, 0.56, waterLuma);
    float waterCore = smoothstep(0.030 - lakeEdgeAA, 0.036 + lakeEdgeAA, lakeHueJittered) * blueDominance * waterDarkOk;
    float waterSlopeOk = 1.0 - smoothstep(0.070, 0.185, slope);
    float waterElevOk = 1.0 - smoothstep(0.34, 0.65, landElev);
    float riverCore = smoothstep(0.28, 0.62, riverFocusMask);
    inlandLakeMask = max(waterCore, riverCore) * waterSlopeOk * waterElevOk * (1.0 - snowMask);
    // Organic riverbank/lakeshore wet-soil transition band (wider & softer to kill pasted-stripe edges)
    float bankNoise = 0.72 + 0.28 * fbmMeso.x;
    float haloOuter = max(
      smoothstep(-0.002, 0.022, waterHueSignal) * (1.0 - smoothstep(0.022, 0.056, waterHueSignal)) * waterDarkOk,
      smoothstep(0.06, 0.30, riverFocusMask) * (1.0 - riverCore)
    );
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
  vec3 coastSandCol = mix(vec3(0.24, 0.22, 0.16), vec3(0.38, 0.33, 0.23), triDetail.x);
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
  landAlbedo = mix(landAlbedo, mix(landAlbedo, strataRockCol, 0.56), smoothstep(0.055, 0.20, slope) * smoothstep(0.08, 0.20, landElev) * detailWeight * (1.0 - borealLat * 0.5));
  landAlbedo = mix(landAlbedo, mix(landAlbedo, cliffFractureCol, 0.84), cliffMask * detailWeight);
  landAlbedo = mix(landAlbedo, mix(landAlbedo, alpineSnowCol, 0.82), snowMask * detailWeight);

  // Near-field albedo grain. The normals already carry procedural micro-relief (procGrad,
  // cliffMicroGrad), but every existing relief noise runs at a wavelength of ~1.4-1.7 world
  // units, i.e. hundreds of km, so at 100-500 m the surface is a single flat colour sample.
  // That mismatch is what made smooth slopes read as painted plastic sheets. Two band-limited
  // octaves at cell sizes of ~0.03 / ~0.013 world units restore the stone/soil break-up the
  // lighting already implies, and the whole term fades out with altitude so orbit stays clean.
  float albGrainMask = closeUpMask * (1.0 - snowMask) * smoothstep(0.06, 0.24, slope);
  if (albGrainMask > 0.004) {
    float grainCoarse = psNoise3D(sphereDir * 320.0 + vec3(2.7, 5.1, 1.3));
    float grainFine = psNoise3D(sphereDir * 780.0 + vec3(11.3, 3.9, 7.7));
    float grain = (grainCoarse - 0.5) * 0.62 + (grainFine - 0.5) * 0.38;
    landAlbedo *= 1.0 + grain * 0.30 * albGrainMask;
    // Warm the lit grain and cool the shaded grain so it reads as mineral structure rather
    // than as neutral brightness noise.
    landAlbedo = mix(landAlbedo, landAlbedo * vec3(1.045, 1.005, 0.955), max(grain, 0.0) * 0.55 * albGrainMask);
    landAlbedo = mix(landAlbedo, landAlbedo * vec3(0.955, 0.995, 1.045), max(-grain, 0.0) * 0.45 * albGrainMask);
  }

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

  // Clean, luminous pasture/meadow micro-texture & crisp fine grass grain on flat temperate lowlands (branch-gated)
  float lowlandTemperate = gentleHillMask * (1.0 - smoothstep(0.20, 0.56, landElev)) * (1.0 - forestMask * 0.55);
  vec4 grassMicroGrad = vec4(0.5, 0.0, 0.0, 0.0);
  if (lowlandTemperate > 0.005) {
    float meadowPatch = psNoise3D(worldScaled * 13.0 + vec3(4.1, 2.7, 8.3));
    float pastureDetail = psNoise3D(worldScaled * 46.0 + vec3(9.4, 1.3, 5.8));
    float grassMicro = pastureDetail;
    if (lowAltSharp > 0.01) {
      grassMicroGrad = psNoise3DGrad(worldScaled * mix(95.0, 210.0, lowAltSharp) + vec3(2.2, 6.9, 3.4));
      grassMicro = grassMicroGrad.x;
    }
    float hedgerowBand = 1.0 - smoothstep(0.010, 0.062, abs(meadowPatch - 0.5));
    vec3 lushPasture = mix(vec3(0.155, 0.295, 0.088), vec3(0.325, 0.368, 0.142), smoothstep(0.20, 0.80, pastureDetail * 0.50 + grassMicro * 0.50));
    vec3 hedgerowDark = vec3(0.098, 0.205, 0.068);
    vec3 countrysideCol = mix(lushPasture, hedgerowDark, hedgerowBand * 0.24);
    landAlbedo = mix(landAlbedo, countrysideCol, lowlandTemperate * 0.58);
  }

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
      ridgedCliff.yzw * (0.48 + 1.28 * cliffMask) * reliefSlopeGate +
      triDetail.yzw * (0.05 + 0.16 * reliefSlopeGate + 0.38 * cliffMask + 0.16 * forestMask) +
      cliffMicroGrad +
      flatGrassGrad +
      duneRippleGrad;

  // Combine global + regional 4K tangent-space normal map with strong, crisp authority
  vec3 macroNormalPerturb = vec3(0.0);
  if (macroNormalActive > 0.001) {
    float mtnReliefBoost = 1.0 + 0.30 * smoothstep(0.18, 0.52, landElev);
    float normalGain = mix(1.12, 1.88, regionNormalBlend) * mix(1.0, 1.18, closeUpMask) * mtnReliefBoost * macroNormalActive;
    macroNormalPerturb = (T * macroNormalTS.x + B * macroNormalTS.y) * normalGain;
  }

  vec3 landTangGrad = procGrad - geomNormal * dot(procGrad, geomNormal);
  vec3 canopyTangGrad = canopyGradWorld - geomNormal * dot(canopyGradWorld, geomNormal);
  vec3 closeMicroTang = closeMicroGrad - geomNormal * dot(closeMicroGrad, geomNormal);
  float closeBumpBoost = 1.0 - smoothstep(0.35, 3.2, uCameraAlt);
  float bumpStrength = mix(0.068, mix(0.28, 0.44, closeBumpBoost), detailWeight) * (mix(0.50, 1.05, reliefSlopeGate) + 1.50 * cliffMask) * (1.0 - 0.16 * snowMask);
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
  float ridgeSlopeShadow = clamp((ridgeTowardSun - ridgeHere) * (2.15 + 2.80 * cliffMask) * (1.0 - 0.15 * snowMask), 0.0, 1.0) * reliefMask;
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
    float greenDominancePre = smoothstep(0.01, 0.05, macroAlbedo.g - max(macroAlbedo.r, macroAlbedo.b));
    float groundTile = 3.0; // temperate_meadow
    if (landElev > 0.28 && slope > 0.07) {
      groundTile = 0.0; // high alpine granite rock
    } else if (aridRegion > 0.48 && landElev < 0.26) {
      groundTile = 6.0; // desert_dunes
    } else if (ashlandBelt > 0.35) {
      groundTile = 5.0; // ashland_gravel
    } else if (wetlandZone > 0.38 || (siltMask > 0.58 && fbmMeso.x < 0.46)) {
      groundTile = 8.0; // marsh_peat
    } else if (rainforestZone > 0.35 || forestMask > 0.06 || borealLat > 0.30 || greenDominancePre > 0.01) {
      groundTile = 2.0; // boreal_taiga / deep canopy (smoothly modulated below, zero hard meadow seam)
    }

    float rockTile = 0.0; // granite_cliff
    if (ashlandBelt > 0.35) {
      rockTile = 4.0; // volcanic_basalt
    } else if ((coastMask > 0.35 && landElev < 0.12) && borealLat < 0.40) {
      rockTile = 7.0; // karst_limestone / sandstone
    }

    float accentTile = coastMask > 0.35 && snowMask < 0.25 ? 9.0 : 1.0; // river_pebble vs alpine_snow
    float accentW = coastMask > 0.35 && snowMask < 0.25 ? coastMask : snowMask;
    float roadW = clamp(roadCore * (1.0 - cliffMask * 0.62) * mix(0.72, 0.88, closeDetailFade), 0.0, 0.88);
    float groundW = max(1.0 - cliffMask - accentW - roadW, 0.05);

    // Continuous logarithmic octave index from uCameraAlt, guarded by screen-space pixel footprint
    // so 480px splat tiles stay razor-sharp (Mip 1-4) at every altitude & horizon angle without collapsing to flat mips
    float octAlt = clamp(log2(max(8.0 / max(uCameraAlt, 0.04), 1.0)), 0.0, 3.0);
    float pxFoot = max(length(baseDomDx), length(baseDomDy));
    float idealScale = clamp(0.18 / max(pxFoot, 1e-6), 48.0, 1152.0);
    float octFoot = clamp(log2(idealScale / 48.0) * 0.62, 0.0, 3.0);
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
    if (roadW > 0.08) {
      secTile = 10.0;
      secW = clamp(roadW * 1.45, 0.0, 1.0);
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
      float hMax = max(hA, hB) - 0.52;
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

    // Liberate true 4K PBR splat albedo, micro-relief normals, and specular roughness separation at low altitude
    float greenDominance = smoothstep(0.015, 0.065, macroAlbedo.g - max(macroAlbedo.r, macroAlbedo.b));
    float splatAlbedoStrength = mix(0.48, 0.88, splatMicroBlend) * splatAltFade;
    float splatLumaMod = clamp(dot(splatAlbedo, vec3(0.333)) * 2.15, 0.58, 1.44);
    float hueKeep = mix(0.28, 0.54, greenDominance) * mix(1.0, 0.55, splatMicroBlend) * (1.0 - roadW);
    vec3 harmonizedSplat = mix(splatAlbedo, landAlbedo * splatLumaMod, hueKeep);
    float forestLush = smoothstep(0.08, 0.55, forestMask);
    vec3 meadowGreen = splatAlbedo * vec3(1.20, 1.46, 0.68);
    vec3 deepForestGreen = splatAlbedo * vec3(0.62, 1.06, 0.48);
    vec3 vegTone = mix(meadowGreen, deepForestGreen, forestLush);
    vec3 emeraldBoost = mix(vegTone, landAlbedo * splatLumaMod * vec3(0.92, 1.14, 0.76), 0.34);
    harmonizedSplat = mix(harmonizedSplat, emeraldBoost, max(greenDominance, forestMask * 0.82) * (1.0 - cliffMask) * (1.0 - snowMask) * (1.0 - roadW) * 0.76);
    // Crisp dark alpine slate-granite above timberline for bold contrast against sunlit snow ridges
    float alpineRockZone = smoothstep(0.20, 0.38, landElev) * (1.0 - snowMask * 0.88);
    float rockLuma = dot(harmonizedSplat, vec3(0.299, 0.587, 0.114));
    harmonizedSplat = mix(harmonizedSplat, vec3(rockLuma * 0.56, rockLuma * 0.60, rockLuma * 0.68), alpineRockZone * 0.78);
    harmonizedSplat = mix(harmonizedSplat, max(harmonizedSplat, landAlbedo * 0.94), snowMask * 0.72);
    // Compacted earth road verges & warm stone carriageway (imperial_cobble tile 10)
    harmonizedSplat = mix(harmonizedSplat, vec3(0.16, 0.14, 0.10), roadVerge * 0.56);
    vec3 cobbleStoneTone = mix(splatAlbedo * vec3(1.18, 1.14, 1.06), vec3(0.46, 0.43, 0.37), 0.34);
    harmonizedSplat = mix(harmonizedSplat, cobbleStoneTone, roadW * 0.86);
    landAlbedo = mix(landAlbedo, harmonizedSplat, max(splatAlbedoStrength, roadW * 0.85));
    landAlbedo *= mix(1.0, 0.74, wetShore * 0.42 * (1.0 - greenDominance * 0.65) * splatAltFade);

    float splatRough = clamp(mix(splatRH.r, 0.16, wetShore), 0.14, 0.96);
    landRoughness = mix(landRoughness, splatRough, splatAltFade * 0.88);

    float splatNormalGain = mix(1.75, 3.35, lowAltSharp) * splatAltFade * mix(1.0, 1.62, max(cliffMask, reliefMask));
    landNormal = normalize(landNormal + (T * splatNorTS.x + B * splatNorTS.y) * splatNormalGain);
    cavityAO = mix(cavityAO, min(cavityAO, splatRH.b), splatAltFade * mix(0.32, 0.86, max(cliffMask, reliefMask)));
  }

  // High-altitude provincial border overlay from packed focus mask B-channel (fades out cleanly below 3.5 alt)
  if (uShowBorders > 0.5 && borderFocusMask > 0.02) {
    float borderAltFade = smoothstep(3.2, 7.5, uCameraAlt);
    if (borderAltFade > 0.005) {
      landAlbedo = mix(landAlbedo, vec3(0.86, 0.76, 0.48), clamp(borderFocusMask * borderAltFade * 0.62, 0.0, 0.65));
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
    float trueForestMix = clamp(max(greenExcess, max(forestMask * 0.92 + rainforestZone * 0.85, temperateHumid * 0.52)), 0.0, 1.0) * (1.0 - snowMask) * (1.0 - aridRegion * 0.82) * (1.0 - max(roadCore, roadVerge * 0.85));
    // Fade orbital spectral calibration OUT at low altitude so it NEVER overwrites close-up 4K PBR splat textures!
    float orbitalCalibGate = clamp(1.0 - (1.0 - smoothstep(1.2, 6.5, uCameraAlt)) * (uHasSplatAtlas > 0.5 ? 0.90 : 0.25), 0.10, 1.0);
    vec3 realForestCol = mix(vec3(0.032, 0.098, 0.036), vec3(0.105, 0.185, 0.062), clamp(g1 * 0.65 + g3 * 0.35, 0.0, 1.0));
    landAlbedo = mix(landAlbedo, realForestCol, trueForestMix * 0.72 * orbitalCalibGate);

    // Only true arid/semi-arid steppes get weathered ochre soil — never wash temperate greens yellow or stomp close PBR
    float palePlain = smoothstep(0.28, 0.62, satLuma) * (1.0 - snowMask) * (1.0 - trueForestMix * 0.95) * smoothstep(0.18, 0.48, aridWeight + aridRegion);
    vec3 weatheredSoil = mix(vec3(0.18, 0.155, 0.115), vec3(0.24, 0.20, 0.145), clamp(g2 * 0.6 + g3 * 0.4, 0.0, 1.0));
    landAlbedo = mix(landAlbedo, weatheredSoil, palePlain * 0.38 * orbitalCalibGate);

    // Preserve natural satellite vegetation chroma across all altitudes without muddying greens
    float newLuma = dot(landAlbedo, vec3(0.2126, 0.7152, 0.0722));
    landAlbedo = mix(vec3(newLuma), landAlbedo, 0.92);

    // Carve dark erosion gullies & rocky talus streaks into slopes and foothills
    float erosionDarken = mix(1.0, 0.66 + 0.42 * gullyRidge, clamp(slope * 2.4 + reliefMask * 0.55, 0.0, 0.92) * (1.0 - snowMask * 0.65));
    landAlbedo *= erosionDarken * (1.0 + microGrain);

    // Subtle high-altitude snow dusting only on gentle upper ledges (never cellular blobs on steep cliffs)
    float alpineLedgeDust = smoothstep(0.46, 0.74, landElev) * (1.0 - smoothstep(0.08, 0.19, slope)) * (1.0 - snowMask);
    landAlbedo = mix(landAlbedo, vec3(0.82, 0.86, 0.91), alpineLedgeDust * 0.28 * (1.0 - oceanMask));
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
  // Rich depth-graded inland lake palette: turquoise-emerald shallows -> deep Prussian sapphire center
  vec3 lakeShoalCol = vec3(0.010, 0.042, 0.056);
  vec3 lakeMidTeal = vec3(0.005, 0.022, 0.048);
  vec3 lakeDeepIndigo = vec3(0.002, 0.009, 0.028);
  float effLakeDepth = max(bathyDepth, lakeDepth * 0.85);
  vec3 riverDeepCol = mix(lakeShoalCol, lakeMidTeal, smoothstep(0.015, 0.125, effLakeDepth));
  riverDeepCol = mix(riverDeepCol, lakeDeepIndigo, smoothstep(0.105, 0.305, effLakeDepth));
  oceanBase = mix(oceanBase, riverDeepCol, max(inlandLakeMask, closeUpMask * 0.85) * mix(0.86, 0.96, smoothstep(0.20, 0.70, altRatio)));
  // Close range: pull the water column toward a dark slate so it stops reading as saturated plastic blue.
  float oceanLuma = dot(oceanBase, vec3(0.2126, 0.7152, 0.0722));
  oceanBase = mix(oceanBase, oceanLuma * vec3(0.82, 1.0, 1.14), 0.55 * closeUpMask);
  oceanBase *= mix(1.0, 0.80, riverEdgeRim * 0.55);
  // Smooth sunlit subsurface scattering in gentle shallows (active on both ocean & inland lakes!)
  float shallowEdgeRamp = smoothstep(0.001, 0.022, bathyDepth) * (1.0 - smoothstep(0.022, 0.135, bathyDepth));
  shallowScatter = shallowEdgeRamp * steepShoreDamp * smoothstep(-0.02, 0.45, sunElev) * (1.0 - inlandLakeMask * 0.12);
  oceanBase += vec3(0.006, 0.024, 0.028) * shallowScatter * (0.68 + 0.32 * fbmMeso.x);

  if (uHasSplatAtlas > 0.5 && splatAltFade > 0.005 && bathyDepth < 0.12 && oceanMask > 0.01) {
    vec3 bedAlb, bedNor, bedRH;
    sampleSplatAtlas(worldScaled.xz * 2.2, 11.0, bedAlb, bedNor, bedRH);
    float bedVis = (1.0 - smoothstep(0.0, 0.032, bathyDepth)) * splatAltFade * mix(0.04, 0.08, inlandLakeMask);
    oceanBase = mix(oceanBase, bedAlb * vec3(0.14, 0.34, 0.38), bedVis);
  }

${waveTimeBlock}
  // Fine multi-scale animated 3D wave normal perturbation: crisp ripples without blobby white patches
  float scaleFactor = uPlanetRadius * max(uDetailScale, 0.2);
  float closeWaveFreqBoost = mix(1.0, 1.85, ultraCloseSharp);
  vec3 waveCoordA = sphereDir * (scaleFactor * 42.0 * closeWaveFreqBoost) + vec3(wTime * 0.22, wTime * 0.09, -wTime * 0.18);
  vec3 waveCoordB = sphereDir * (scaleFactor * 115.0 * closeWaveFreqBoost) + vec3(-wTime * 0.34, wTime * 0.20, wTime * 0.27);
  waveCoordB *= mix(1.0, 4.2, closeUpMask);
  vec3 waveCoordC = sphereDir * (scaleFactor * mix(270.0, 1350.0, closeUpMask) * closeWaveFreqBoost) + vec3(wTime * 0.48, -wTime * 0.28, wTime * 0.36);
  vec4 waveA = psNoise3DGrad(waveCoordA);
  vec4 waveB = psNoise3DGrad(waveCoordB);
  vec4 waveC = psNoise3DGrad(waveCoordC);
  // Band-limit every wave octave by its own screen-space footprint. Without this the close-range
  // octaves (1350x * 1.85 boost) fall to ~2 px per period and alias into the salt-and-pepper grain
  // that reads as cheap procedural noise across the whole sea. Each octave fades out exactly when it
  // drops below Nyquist, so near water keeps crisp ripples while distant/grazing water stays clean.
  float fpA = max(max(fwidth(waveCoordA.x), fwidth(waveCoordA.y)), fwidth(waveCoordA.z));
  float fpB = max(max(fwidth(waveCoordB.x), fwidth(waveCoordB.y)), fwidth(waveCoordB.z));
  float fpC = max(max(fwidth(waveCoordC.x), fwidth(waveCoordC.y)), fwidth(waveCoordC.z));
  float lodA = 1.0 - smoothstep(0.22, 0.90, fpA);
  float lodB = 1.0 - smoothstep(0.22, 0.90, fpB);
  float lodC = 1.0 - smoothstep(0.22, 0.90, fpC);
  vec3 waveGrad = waveA.yzw * (0.30 * lodA) + waveB.yzw * (0.38 * lodB) + waveC.yzw * ((0.32 + 0.22 * closeUpMask) * lodC);
  vec3 waveTang = waveGrad - sphereDir * dot(waveGrad, sphereDir);
  float waveAmp = mix(0.024, 0.220, max(detailWeight, closeUpMask)) * mix(1.0, 0.90, shallowScatter * 0.20) * mix(1.0, 1.35, inlandLakeMask) * waveMod.y;
  oceanNormal = normalize(sphereDir - waveTang * waveAmp);
  waveDetailX = waveB.x * (0.45 * lodB) + waveC.x * (0.55 * lodC);

  // Crisp sunlit whitewater shoreline foam (organic broken surf lace, zero uniform chalky outline)
  float foamPatch = psNoise3D(sphereDir * (uPlanetRadius * 28.0) + vec3(2.1, -1.4, 3.7));
  float foamNoise = psNoise3D(sphereDir * (uPlanetRadius * mix(72.0, 620.0, closeUpMask)) + vec3(wTime * 0.32, 0.0, -wTime * 0.26));
  float shoreWidth = mix(0.005, 0.014, foamPatch);
  float shoreBand = 1.0 - smoothstep(0.0, shoreWidth, depthNorm);
  float innerLace = 1.0 - smoothstep(0.0, shoreWidth * 0.38, depthNorm);
  float waveBreak = sin(depthNorm * 380.0 - wTime * 2.2 + foamNoise * 5.8) * 0.5 + 0.5;
  float foamBreakup = smoothstep(0.38, 0.76, waveBreak * 0.48 + foamNoise * 0.44 + foamPatch * 0.28);
  float foamEdgeSoft = smoothstep(0.001, 0.006, depthNorm);
  foamMask = clamp((shoreBand * foamBreakup + innerLace * smoothstep(0.36, 0.78, foamNoise) * 0.18) * mix(0.34, 0.76, detailWeight) * mix(0.28, 1.0, steepShoreDamp) * foamEdgeSoft, 0.0, 0.58);
  }
  vec3 foamColor = vec3(0.92, 0.96, 0.98);

  // -------------------------------------------------------------------------
  // 4) Cinema-Grade Direct Sunlight, Cool-Indigo Shadow Bounce & Terminator
  // -------------------------------------------------------------------------
  // Physical sunlit water-column depth sheen + wave-crest ripple variation (single Fresnel pass below)
  if (oceanMask > 0.005) {
    float dNormW = clamp((uSeaLevel - vElevNorm) / max(uSeaLevel, 0.05), 0.0, 1.0);
    float shoreTint = 1.0 - smoothstep(0.0, 0.055, dNormW);
    oceanBase = mix(oceanBase, vec3(0.018, 0.068, 0.074), shoreTint * 0.38 * (1.0 - foamMask));
    oceanBase *= (0.88 + 0.24 * waveDetailX);
  }
  vec3 N = normalize(mix(landNormal, oceanNormal, oceanMask));
  float waterRough = mix(0.038, 0.054, inlandLakeMask);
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
  float capillarySparkle = min(ggxDistribution(NdotH, 0.042) * 0.095, 1.15) * (0.40 + 0.60 * smoothstep(0.32, 0.82, waveDetailX));
  float broadWaveSheen = min(ggxDistribution(NdotH, 0.22) * 0.20, 0.42);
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

  float directShadow = mix(terrainSelfShadow, 1.0, oceanMask) * cloudShadowFactor * sampleKeyShadow(vWorldPos, NdotL);
  vec3 directLight = (kD * baseColor / 3.14159265 + specBRDF + vec3(oceanGlint)) * sunColor * (NdotL * 3.85 * (1.0 + 0.65 * lowSun) * dayMask * directShadow);

  // Cinema contrast: deep cool-indigo sky bounce in shadowed valleys vs warm sunlit ridge crests
  vec3 shadowIndigo = mix(vec3(0.012, 0.024, 0.058), vec3(0.085, 0.175, 0.34), smoothstep(-0.14, 0.42, sunElev));
  // Low sun: sky fill loses its deep-indigo cast, otherwise every shaded slope goes navy.
  shadowIndigo = mix(shadowIndigo, vec3(0.20, 0.21, 0.25), lowSun * 0.55);
  vec3 horizonBounce = mix(vec3(0.036, 0.024, 0.046), vec3(0.44, 0.34, 0.24), smoothstep(-0.14, 0.28, sunElev));
  float skyUp = dot(N, sphereDir) * 0.5 + 0.5;
  vec3 hemiAmbient = mix(horizonBounce * 0.20, shadowIndigo * 0.62, skyUp);

  // Atmospheric cool-indigo fill tucked into deep shadowed mountain faces & leeward valleys (never flat mud)
  float valleyShadowMask = (1.0 - smoothstep(0.02, 0.42, NdotL * directShadow)) * (1.0 - oceanMask);
  vec3 valleySapphireBounce = vec3(0.042, 0.105, 0.24) * valleyShadowMask * (0.40 + 0.60 * skyUp) * mix(0.18, 0.46, dayMask) * (0.48 + 0.52 * (1.0 - cavityAO));

  // Warm-golden sunlit ridge crest rim/bounce on elevated sun-facing slopes
  float ridgeCrestMask = smoothstep(0.38, 0.82, ridgeHere) * smoothstep(0.14, 0.56, landElev + slope * 0.62) * (1.0 - oceanMask);
  float sunlitCrestFace = smoothstep(0.22, 0.70, NdotL) * directShadow * dayMask;
  float grazingRim = pow(1.0 - NdotV, 2.0) * 0.58 + 0.42;
  vec3 sunlitRidgeGold = vec3(0.36, 0.28, 0.15) * ridgeCrestMask * sunlitCrestFace * grazingRim * mix(0.42, 0.95, closeUpMask)
                       + vec3(0.14, 0.11, 0.06) * snowMask * sunlitCrestFace * smoothstep(0.25, 0.65, landElev) * closeUpMask;

  // Twilight terminator golden-amber raking light on sunlit alpine peaks & gentle horizon alpenglow
  float terminatorBand = exp(-pow((sunElev + 0.01) * 6.8, 2.0));
  vec3 twilightBounce = vec3(0.60, 0.26, 0.11) * terminatorBand * (0.28 + 0.72 * skyUp) * 0.30;
  float rakingZone = exp(-pow((sunElev - 0.045) * 5.0, 2.0));
  float alpinePeakMask = smoothstep(0.26, 0.74, landElev + slope * 0.40) * (1.0 - oceanMask);
  float rakingSunFace = smoothstep(0.02, 0.44, NdotL) * terrainSelfShadow * cloudShadowFactor;
  vec3 alpineRakingGold = vec3(0.95, 0.62, 0.34) * alpinePeakMask * rakingZone * rakingSunFace * (0.35 + 0.65 * snowMask) * 0.24;

  // Deep shadow contrast: keep shadowed slopes crisp and atmospheric rather than washed-out
  float ambientDayScale = mix(0.10, 0.23, dayMask) * (1.0 + 1.5 * lowSun);
  // Golden hour: warm bounce off sunlit ground fills the shadows so they never go navy-black.
  vec3 goldenBounce = vec3(0.30, 0.20, 0.12) * lowSun * skyUp * 0.35;
  vec3 cloudShadowSkyTint = mix(vec3(0.84, 0.92, 1.08), vec3(1.0), cloudShadowFactor);
  vec3 ambientLight = baseColor * (hemiAmbient * ambientDayScale * cloudShadowSkyTint + goldenBounce + twilightBounce + valleySapphireBounce) * mix(cavityAO, 1.0, oceanMask)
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
  vec3 lakeSkyZenith = shadowIndigo * vec3(1.0, 1.16, 1.34);
  // Golden hour: the whole sky dome desaturates and warms. Without this the lake mirrors a
  // saturated zenith blue and reads as flat plastic instead of a low-sun sky.
  lakeSkyZenith = mix(lakeSkyZenith, vec3(0.33, 0.30, 0.29) * dayMask, lowSun * 0.62);
  vec3 clearSkyHorizon = mix(vec3(0.12, 0.34, 0.50), horizonBounce * vec3(0.62, 0.78, 0.96), 0.22);
  vec3 lakeSkyHorizon = mix(clearSkyHorizon, vec3(0.08, 0.30, 0.44), 0.52);
  // Golden hour: the low sky band turns peach-gold, so grazing reflections warm up while the
  // zenith stays a muted slate blue. Keeps water from reading as flat saturated plastic blue.
  lakeSkyHorizon = mix(lakeSkyHorizon, vec3(0.66, 0.47, 0.30) * dayMask, lowSun * 0.58);
  vec3 skyReflCol = mix(lakeSkyHorizon, lakeSkyZenith, pow(reflUp, 0.52)) * mix(0.10, 0.76, dayMask);
  skyReflCol += sunColor * reflSun * 1.15;
  float waterEdgeFresnel = 0.018 + 0.38 * pow(1.0 - max(dot(oceanNormal, V), 0.001), 4.8);
  float waterReflGain = mix(0.62, 0.78, closeUpMask) * mix(1.0, 0.88, inlandLakeMask);
  // Physical sunlit subsurface scattering in shallow turquoise shoals vs deep Prussian indigo water column
  float dWaterCol = clamp((uSeaLevel - vElevNorm) / max(uSeaLevel, 0.05), 0.0, 1.0);
  float shoalBand = (1.0 - smoothstep(0.002, 0.075, dWaterCol)) * oceanMask * (1.0 - foamMask);
  float midTealBand = smoothstep(0.04, 0.13, dWaterCol) * (1.0 - smoothstep(0.13, 0.24, dWaterCol)) * oceanMask * (1.0 - foamMask);
  float deepBand = smoothstep(0.15, 0.28, dWaterCol) * oceanMask * (1.0 - foamMask);
  vec3 waterSubsurface = (vec3(0.007, 0.036, 0.038) * shoalBand + vec3(0.004, 0.018, 0.028) * midTealBand + vec3(0.001, 0.005, 0.015) * deepBand) * dayMask * (0.68 + 0.64 * waveDetailX) * cloudShadowFactor;
  // Subtle sunlit capillary ripple sparkle across lake & coastal water
  vec3 rippleSparkle = vec3(0.038, 0.058, 0.068) * pow(clamp(waveDetailX, 0.0, 1.0), 3.2) * oceanMask * (1.0 - foamMask) * dayMask * closeUpMask * cloudShadowFactor;
  // Deepen open-lake center & damp flat sky reflection over clear shallow bays
  float deepDamp = mix(1.0, 0.62, deepBand * closeUpMask);
  float shoalReflDamp = 1.0 - shoalBand * 0.34;
  // Subtle natural shoreline whitewater foam lace
  vec3 shoreFoamGlow = vec3(0.18, 0.22, 0.24) * foamMask * oceanMask * dayMask * (0.60 + 0.40 * NdotL);
  vec3 surfaceColor = (directLight + ambientLight) * deepDamp + nocturnalGlow + waterSubsurface + rippleSparkle + shoreFoamGlow + oceanMask * (1.0 - foamMask) * skyReflCol * waterEdgeFresnel * waterReflGain * shoalReflDamp * mix(1.0, 0.74, deepBand * closeUpMask);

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
  float distExcess = max(viewDist - max(uCameraAlt * 2.85, 2.20), 0.0);
  float obliqueView = pow(clamp(1.0 - abs(dot(V, sphereDir)), 0.0, 1.0), 2.10);
  float provDistHaze = (1.0 - exp(-distExcess * mix(0.032, 0.12, obliqueView) * uAerialHazeStrength)) * provAerialMask;
  float hazeAmount = max(baseHaze * 0.30, provDistHaze * 0.50);

  // Crisp satellite clarity at orbital altitude, rich cool-teal aerial depth across distant mountain horizons
  float orbitalAtten = mix(1.0, 0.18, smoothstep(0.28, 1.35, altRatio));
  hazeAmount = clamp(hazeAmount * orbitalAtten, 0.0, 0.74);

  float cosTheta = dot(-V, sunDir);
  float rPhase = psRayleighPhase(cosTheta);
  float mPhase = psMiePhase(cosTheta, 0.74);

  vec3 rayleighHaze = vec3(0.30, 0.58, 0.96) * (0.72 + 0.68 * rPhase);
  // Golden hour: forward-scattered sunlight turns the haze toward the sun warm amber.
  vec3 mieHaze = mix(vec3(0.76, 0.78, 0.84), vec3(1.05, 0.72, 0.42), lowSun) * ((0.14 + 0.62 * lowSun) * mPhase);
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
  // 5b) Transliminal Ocean of Time, Temporal Phase-Field & Cascade FX
  // Strictly identity fast-path on linear_present land with zero anomalies!
  // -------------------------------------------------------------------------
${oceanCompositeBlock}

${shadowMirrorBlock}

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
}

export const SURFACE_BASE_FRAGMENT_SHADER = buildSurfaceFragmentShader({
  enableTemporalOcean: false,
  enableShadowMirror: false,
});
export const SURFACE_FRAGMENT_SHADER = buildSurfaceFragmentShader({
  enableTemporalOcean: true,
  enableShadowMirror: true,
});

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
    uRegionAlbedoArray: { value: FALLBACK_REGION_ALBEDO_ARRAY_TEX },
    uRegionNormalArray: { value: FALLBACK_REGION_NORMAL_ARRAY_TEX },
    uRegionBounds: { value: Array.from({ length: MAX_REGION_SLOTS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uRegionMeta: { value: Array.from({ length: MAX_REGION_SLOTS }, () => new THREE.Vector4(0.08, 0.0, -1.0, -1.0)) },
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

    uShadowMap: { value: FALLBACK_SHADOW_TEX },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowStrength: { value: 0.0 },
    uShadowTexel: { value: new THREE.Vector2(1 / 2048, 1 / 2048) },
    uKeyShadowParams: { value: new THREE.Vector4(0.04, 320.0, 0.0, 0.0) },

    uSplatAlbedoAtlas: { value: splatAlbedoAtlas || FALLBACK_SPLAT_ALBEDO_TEX },
    uSplatNormalAtlas: { value: splatNormalAtlas || FALLBACK_NORMAL_TEX },
    uSplatRoughHeightAtlas: { value: splatRoughHeightAtlas || FALLBACK_SPLAT_RH_TEX },
    uHasSplatAtlas: { value: (splatAlbedoAtlas && splatNormalAtlas && splatRoughHeightAtlas) ? 1.0 : 0.0 },

    uBiomeMaskFocus: { value: FALLBACK_MASK_TEX },
    uHasBiomeMaskFocus: { value: 0.0 },
    uBiomeMaskBounds: { value: new THREE.Vector4(0, 0, 0, 0) },
    uBiomeMaskFeather: { value: 0.1 },
    uShowBorders: { value: Number.isFinite(Number(showBorders)) ? Number(showBorders) : 1.0 },
    uShowRoads: { value: Number.isFinite(Number(showRoads)) ? Number(showRoads) : 1.0 },
    uShowClouds: { value: Number.isFinite(Number(showClouds)) ? Number(showClouds) : 1.0 },

    uRoadMaskFocus: { value: FALLBACK_MASK_TEX },
    uHasRoadMaskFocus: { value: 0.0 },
    uRoadMaskBounds: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRoadMaskFeather: { value: 0.1 },
    ...createTemporalUniforms(),
  };

  if (Array.isArray(detailRegionTextures) && detailRegionTextures.length > 0) {
    _applyRegionSlotsToUniforms(uniforms, detailRegionTextures);
  }

  const startExtended = options.lazySurreal === false;
  const material = new THREE.ShaderMaterial({
    name: startExtended ? "PlanetarySurfaceMaterialExtended" : "PlanetarySurfaceMaterialBase",
    uniforms,
    vertexShader: SURFACE_VERTEX_SHADER,
    fragmentShader: startExtended ? SURFACE_FRAGMENT_SHADER : SURFACE_BASE_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    depthWrite: true,
    depthTest: true,
    toneMapped: true,
  });
  material.customProgramCacheKey = () =>
    startExtended ? "planetary_surface_extended_v5" : "planetary_surface_base_v5";

  let extendedMaterial = startExtended ? material : null;
  material.userData.isPlanetarySurfaceMaterial = true;
  material.userData.isBaseSurfaceVariant = !startExtended;
  material.userData.ensureExtendedMaterial = () => {
    if (extendedMaterial) return extendedMaterial;
    extendedMaterial = new THREE.ShaderMaterial({
      name: "PlanetarySurfaceMaterialExtended",
      uniforms, // Shared uniform references: zero copy, zero re-upload
      vertexShader: SURFACE_VERTEX_SHADER,
      fragmentShader: SURFACE_FRAGMENT_SHADER,
      side: THREE.FrontSide,
      depthWrite: true,
      depthTest: true,
      toneMapped: true,
    });
    extendedMaterial.customProgramCacheKey = () => "planetary_surface_extended_v5";
    extendedMaterial.userData = {
      ...material.userData,
      isBaseSurfaceVariant: false,
      ensureExtendedMaterial: () => extendedMaterial,
    };
    return extendedMaterial;
  };
  material.userData.setKeyShadow = (texture, matrix, strength = 0.0, mapSize = 2048, worldPerTexel = 0.04, depthRange = 320.0) => {
    const u = material.uniforms;
    if (texture && matrix) {
      u.uShadowMap.value = texture;
      if (typeof matrix.copy === "function") u.uShadowMatrix.value.copy(matrix);
      const size = Math.max(1, Number(mapSize) || 2048);
      u.uShadowTexel.value.set(1 / size, 1 / size);
      u.uKeyShadowParams.value.set(
        Math.max(1e-6, Number(worldPerTexel) || 0.04),
        Math.max(1.0, Number(depthRange) || 320.0),
        0,
        0,
      );
      u.uShadowStrength.value = Math.min(1, Math.max(0, Number(strength) || 0));
    } else {
      u.uShadowMap.value = FALLBACK_SHADOW_TEX;
      u.uShadowStrength.value = 0.0;
    }
  };
  material.userData.setDetailRegionTextures = (regions) => {
    _applyRegionSlotsToUniforms(material.uniforms, regions);
  };
  material.userData.disposeRegionArrays = () => {
    disposeRegionArrays(material.uniforms);
  };
  material.userData.getRegionArrayStats = () => {
    const arrs = material.uniforms._regionArrays;
    if (!arrs) return { allocated: false, albedo: null, normal: null };
    return { allocated: true, albedo: arrs.albedoArr.getStats(), normal: arrs.normalArr.getStats() };
  };
  const _origDispose = material.dispose.bind(material);
  material.dispose = () => {
    disposeRegionArrays(material.uniforms);
    _origDispose();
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



