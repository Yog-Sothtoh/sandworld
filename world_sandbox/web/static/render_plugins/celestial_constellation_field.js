/**
 * 3D Volumetric Star-Aperture, Triad Nebulae & 13-Constellation WebGL2/Three.js Render Plugin.
 *
 * Renders a true 3D world-space celestial vault across radial depths r = 155..310:
 *  1. Lush 3D Volumetric Triad Nebulae (r = 215..295): multi-layered cosmic river clouds
 *     (96+ overlapping additive FBM clouds + 27 dark ink dust-lane wisps) behind Triad A
 *     (crimson-amber), Triad B (electric cobalt-sapphire), and Triad C (emerald-viridian).
 *  2. ~900 background + 115 fixed constellation stars as a 3D volumetric star-orb
 *     hierarchy with jewel-like ivory-white / ice-blue / warm-gold cores, soft volumetric
 *     halos, and razor-thin 4-point astronomical glints on primary constellation stars.
 *  3. 3 Dominion Planet Orbs (n0 of constellation_01, constellation_05, constellation_09):
 *     1.8x brighter/larger luminous planetary spheres with delicate tilted orbital halo rings.
 *  4. 12 fixed 3D constellations (constellation_01..12) using canonical (u, v, dz) node & edge
 *     topologies with gossamer antique-gold (guardian) and pale astral silver-blue (charge)
 *     connecting threads.
 *  5. 13th Wandering Constellation (wandering_unstar_13): exact 13-node coiled viper
 *     (u, v, dz) topology & 14-edge graph with gentle sinusoidal spine slither, pitch-black
 *     absorptive void-hole cores, irregular smoky dark-violet & bruised-emerald haze, and
 *     faint dark-violet filaments.
 *  6. 3D Primary Solar Aperture: luminous spherical tear with amber-ivory volumetric corona
 *     and tiny core-bound 4-point glint.
 *
 * All layers share identical 3D conformal spherical inversion (uInversionFactor) and
 * equatorial O -> I collapse (uEdgeOn) transforms so nebulae, stars, dominion orbs,
 * threads, unstars, and the solar aperture remain geometrically locked.
 */

import * as THREE from "three";

const TWO_PI = Math.PI * 2;

function createSeededRng(seed) {
  let s = (seed >>> 0) || 13097;
  return function nextRandom() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sphericalToCartesian(ra, dec, radius) {
  const cosDec = Math.cos(dec);
  return [
    radius * cosDec * Math.cos(ra),
    radius * Math.sin(dec),
    radius * cosDec * Math.sin(ra),
  ];
}

// Local tangent basis around a unit celestial direction for sculpting 3D asterism relief
function buildTangentBasis(ra, dec) {
  const cosDec = Math.cos(dec);
  const sinDec = Math.sin(dec);
  const cosRa = Math.cos(ra);
  const sinRa = Math.sin(ra);
  const radial = [cosDec * cosRa, sinDec, cosDec * sinRa];
  const east = [-sinRa, 0.0, cosRa];
  const north = [-sinDec * cosRa, cosDec, -sinDec * sinRa];
  return { radial, east, north };
}

function projectTangentNode(basis, u, v, dz, angularScale, baseRadius, minR, maxR) {
  const eOff = u * angularScale;
  const nOff = v * angularScale;
  let dx = basis.radial[0] + basis.east[0] * eOff + basis.north[0] * nOff;
  let dy = basis.radial[1] + basis.east[1] * eOff + basis.north[1] * nOff;
  let dzDir = basis.radial[2] + basis.east[2] * eOff + basis.north[2] * nOff;
  const dLen = Math.hypot(dx, dy, dzDir) || 1.0;
  dx /= dLen;
  dy /= dLen;
  dzDir /= dLen;
  const starR = THREE.MathUtils.clamp(baseRadius * (1.0 + dz), minR, maxR);
  return [dx * starR, dy * starR, dzDir * starR];
}

// Canonical 12 Fixed 3D Constellation Topologies (constellation_01..constellation_12)
// Each node is [u, v, dz] in normalized local tangent frame: u, v in [-1, 1], dz in [-0.08, +0.08]
const FIXED_CONSTELLATION_BLUEPRINTS = [
  // --- Triad A (ra ~ 0.0..1.6): Crimson-Amber Sector ---
  {
    id: "constellation_01",
    triad: "triad_a",
    role: "guardian",
    dominionNode: 0,
    dominionTint: [1.0, 0.84, 0.46], // Warm gold
    ra: 0.48,
    dec: 0.36,
    scale: 0.32,
    baseRadius: 218,
    spectralTemp: 0.82,
    nodes: [
      [0.00, 0.72, 0.05],
      [-0.28, 0.42, 0.01],
      [0.26, 0.44, 0.02],
      [0.00, 0.02, -0.02],
      [0.52, 0.56, 0.04],
      [0.74, 0.84, 0.06],
      [0.62, 0.34, 0.01],
      [-0.56, 0.24, 0.03],
      [-0.48, -0.14, 0.02],
      [-0.26, -0.68, -0.04],
      [0.30, -0.66, -0.03],
    ],
    edges: [[0, 1], [0, 2], [1, 2], [1, 3], [2, 3], [2, 4], [4, 5], [4, 6], [1, 7], [7, 8], [8, 3], [3, 9], [3, 10]],
  },
  {
    id: "constellation_02",
    triad: "triad_a",
    role: "charge",
    ra: 1.18,
    dec: 0.56,
    scale: 0.28,
    baseRadius: 248,
    spectralTemp: 0.68,
    nodes: [
      [0.00, 0.80, 0.04],
      [-0.22, 0.46, 0.01],
      [0.22, 0.46, 0.02],
      [-0.56, 0.62, 0.05],
      [0.56, 0.62, 0.05],
      [0.00, 0.14, -0.01],
      [-0.34, -0.58, -0.04],
      [0.34, -0.58, -0.03],
      [0.00, -0.74, -0.02],
    ],
    edges: [[0, 1], [0, 2], [1, 3], [2, 4], [1, 5], [2, 5], [5, 6], [5, 7], [6, 8], [7, 8]],
  },
  {
    id: "constellation_03",
    triad: "triad_a",
    role: "charge",
    ra: 0.32,
    dec: -0.32,
    scale: 0.29,
    baseRadius: 202,
    spectralTemp: 0.56,
    nodes: [
      [0.72, 0.62, 0.05],
      [0.50, 0.78, 0.04],
      [0.32, 0.42, 0.02],
      [0.34, 0.08, 0.01],
      [-0.18, 0.22, -0.02],
      [-0.52, 0.08, -0.03],
      [0.68, -0.06, 0.04],
      [0.48, -0.44, 0.02],
      [-0.62, -0.62, -0.05],
      [-0.84, 0.28, -0.04],
    ],
    edges: [[0, 1], [1, 2], [2, 3], [2, 4], [3, 4], [4, 5], [3, 6], [6, 7], [5, 8], [5, 9]],
  },
  {
    id: "constellation_04",
    triad: "triad_a",
    role: "charge",
    ra: 1.24,
    dec: -0.22,
    scale: 0.28,
    baseRadius: 266,
    spectralTemp: 0.74,
    nodes: [
      [0.00, 0.84, 0.05],
      [0.00, 0.58, 0.03],
      [-0.42, 0.46, 0.02],
      [0.42, 0.46, 0.02],
      [0.00, 0.12, 0.00],
      [0.56, 0.14, 0.04],
      [0.60, 0.68, 0.06],
      [0.54, -0.46, 0.01],
      [-0.36, -0.68, -0.04],
      [0.24, -0.70, -0.03],
    ],
    edges: [[0, 1], [1, 2], [1, 3], [2, 4], [3, 4], [3, 5], [5, 6], [5, 7], [2, 8], [4, 8], [4, 9], [8, 9]],
  },

  // --- Triad B (ra ~ 2.1..3.7): Electric Cobalt-Sapphire Sector ---
  {
    id: "constellation_05",
    triad: "triad_b",
    role: "guardian",
    dominionNode: 0,
    dominionTint: [0.48, 0.84, 1.0], // Sapphire-cyan
    ra: 2.52,
    dec: 0.40,
    scale: 0.32,
    baseRadius: 212,
    spectralTemp: 0.24,
    nodes: [
      [0.04, 0.72, 0.05],
      [-0.20, 0.42, 0.01],
      [0.26, 0.42, 0.02],
      [0.02, -0.04, -0.02],
      [-0.46, 0.24, 0.02],
      [-0.56, 0.80, 0.06],
      [-0.72, 0.62, 0.05],
      [-0.44, 0.60, 0.05],
      [-0.42, -0.70, -0.04],
      [0.58, 0.48, 0.04],
      [0.76, 0.64, 0.06],
      [0.28, -0.72, -0.04],
    ],
    edges: [[0, 1], [0, 2], [1, 3], [2, 3], [1, 4], [4, 7], [5, 6], [6, 7], [7, 5], [4, 8], [2, 9], [9, 10], [3, 8], [3, 11], [8, 11]],
  },
  {
    id: "constellation_06",
    triad: "triad_b",
    role: "charge",
    ra: 3.28,
    dec: 0.54,
    scale: 0.28,
    baseRadius: 254,
    spectralTemp: 0.28,
    nodes: [
      [-0.14, 0.68, 0.04],
      [-0.24, 0.34, 0.01],
      [-0.10, -0.08, -0.01],
      [0.26, 0.38, 0.04],
      [0.58, 0.66, 0.06],
      [0.48, 0.14, 0.03],
      [-0.46, -0.58, -0.04],
      [0.22, -0.62, -0.03],
    ],
    edges: [[0, 1], [1, 2], [1, 3], [3, 4], [4, 5], [2, 5], [2, 6], [2, 7]],
  },
  {
    id: "constellation_07",
    triad: "triad_b",
    role: "charge",
    ra: 2.38,
    dec: -0.28,
    scale: 0.29,
    baseRadius: 236,
    spectralTemp: 0.36,
    nodes: [
      [0.00, 0.78, 0.05],
      [-0.46, 0.52, 0.03],
      [0.46, 0.52, 0.03],
      [-0.70, 0.14, 0.04],
      [0.70, 0.14, 0.04],
      [0.00, 0.26, 0.02],
      [0.00, -0.14, -0.01],
      [-0.34, -0.68, -0.04],
      [0.34, -0.68, -0.04],
      [0.00, -0.46, -0.02],
    ],
    edges: [[0, 1], [0, 2], [1, 2], [1, 3], [2, 4], [1, 5], [2, 5], [5, 6], [6, 9], [9, 7], [9, 8]],
  },
  {
    id: "constellation_08",
    triad: "triad_b",
    role: "charge",
    ra: 3.30,
    dec: -0.24,
    scale: 0.28,
    baseRadius: 276,
    spectralTemp: 0.32,
    nodes: [
      [-0.54, 0.70, 0.04],
      [0.00, 0.86, 0.06],
      [0.54, 0.70, 0.04],
      [0.00, 0.36, 0.02],
      [-0.44, 0.28, 0.03],
      [0.44, 0.28, 0.03],
      [0.00, -0.08, -0.01],
      [-0.38, -0.64, -0.04],
      [0.38, -0.64, -0.04],
    ],
    edges: [[0, 1], [1, 2], [3, 4], [3, 5], [3, 6], [4, 6], [5, 6], [6, 7], [6, 8], [7, 8]],
  },

  // --- Triad C (ra ~ 4.2..5.8): Lush Emerald-Viridian Sector ---
  {
    id: "constellation_09",
    triad: "triad_c",
    role: "guardian",
    dominionNode: 0,
    dominionTint: [0.56, 0.96, 0.76], // Emerald-ivory
    ra: 4.62,
    dec: -0.22,
    scale: 0.32,
    baseRadius: 206,
    spectralTemp: 0.58,
    nodes: [
      [0.18, 0.66, 0.05],
      [-0.10, 0.42, 0.02],
      [0.34, 0.38, 0.03],
      [0.64, 0.46, 0.05],
      [0.82, 0.60, 0.06],
      [-0.42, 0.14, 0.01],
      [-0.68, 0.04, 0.02],
      [-0.62, 0.56, -0.03],
      [0.00, -0.02, -0.01],
      [0.44, -0.58, -0.03],
      [-0.46, -0.66, -0.05],
    ],
    edges: [[0, 1], [0, 2], [1, 2], [2, 3], [3, 4], [1, 5], [5, 6], [1, 7], [1, 8], [2, 8], [8, 9], [8, 10]],
  },
  {
    id: "constellation_10",
    triad: "triad_c",
    role: "charge",
    ra: 5.38,
    dec: 0.44,
    scale: 0.28,
    baseRadius: 260,
    spectralTemp: 0.64,
    nodes: [
      [-0.22, 0.68, 0.04],
      [0.22, 0.68, 0.04],
      [-0.42, 0.34, 0.02],
      [0.42, 0.34, 0.02],
      [0.00, 0.24, 0.05],
      [-0.26, -0.10, -0.01],
      [0.26, -0.10, -0.01],
      [-0.46, -0.66, -0.04],
      [0.46, -0.66, -0.04],
      [0.00, -0.42, -0.02],
    ],
    edges: [[0, 1], [0, 2], [1, 3], [0, 4], [1, 4], [2, 5], [3, 6], [4, 5], [4, 6], [5, 9], [6, 9], [5, 7], [6, 8]],
  },
  {
    id: "constellation_11",
    triad: "triad_c",
    role: "charge",
    ra: 4.54,
    dec: 0.48,
    scale: 0.28,
    baseRadius: 230,
    spectralTemp: 0.48,
    nodes: [
      [-0.08, 0.76, 0.04],
      [-0.34, 0.44, 0.02],
      [0.24, 0.48, 0.03],
      [-0.56, -0.02, -0.01],
      [0.04, 0.06, 0.01],
      [0.46, -0.10, 0.02],
      [-0.38, -0.66, -0.05],
      [0.18, -0.70, -0.04],
    ],
    edges: [[0, 1], [0, 2], [1, 3], [1, 4], [2, 4], [4, 5], [3, 6], [4, 6], [4, 7], [6, 7]],
  },
  {
    id: "constellation_12",
    triad: "triad_c",
    role: "charge",
    ra: 5.46,
    dec: -0.34,
    scale: 0.29,
    baseRadius: 244,
    spectralTemp: 0.54,
    nodes: [
      [0.00, 0.88, 0.06],
      [-0.24, 0.56, 0.03],
      [0.24, 0.56, 0.03],
      [-0.18, 0.14, 0.01],
      [0.18, 0.14, 0.01],
      [-0.24, -0.32, -0.02],
      [0.24, -0.32, -0.02],
      [-0.48, -0.76, -0.04],
      [0.48, -0.76, -0.04],
    ],
    edges: [[0, 1], [0, 2], [1, 2], [1, 3], [2, 4], [3, 4], [3, 5], [4, 6], [5, 6], [5, 7], [6, 8], [7, 8]],
  },
];

// Canonical 13th Wandering Constellation (wandering_unstar_13): 13-node coiled viper & 14 edges
const WANDERING_UNSTAR_REST_NODES = [
  [0.62, 0.72, 0.07],
  [0.38, 0.82, 0.06],
  [0.44, 0.54, 0.05],
  [0.12, 0.62, 0.04],
  [-0.24, 0.74, 0.03],
  [-0.56, 0.50, 0.01],
  [-0.34, 0.16, 0.02],
  [0.14, 0.08, 0.04],
  [0.52, -0.18, 0.02],
  [0.24, -0.48, -0.01],
  [-0.22, -0.46, -0.03],
  [-0.60, -0.66, -0.05],
  [-0.86, -0.82, -0.06],
];

const WANDERING_UNSTAR_EDGES = [
  [0, 1], [0, 2], [1, 2], [1, 3], [2, 3], [3, 4], [4, 5],
  [5, 6], [6, 7], [7, 8], [8, 9], [9, 10], [10, 11], [11, 12],
];

// Precompute unit spine normals in (u, v) for sinusoidal spine slither
const WANDERING_SPINE_NORMALS = WANDERING_UNSTAR_REST_NODES.map((pt, idx, arr) => {
  const prev = arr[Math.max(0, idx - 1)];
  const next = arr[Math.min(arr.length - 1, idx + 1)];
  const tu = next[0] - prev[0];
  const tv = next[1] - prev[1];
  const len = Math.hypot(tu, tv) || 1.0;
  return [-tv / len, tu / len];
});

// Shared GLSL conformal spherical inversion + equatorial O -> I collapse transform
const GLSL_WARP_CHUNK = /* glsl */ `
vec3 warpCelestialPos(vec3 basePos, float invFactor, float edgeOn, float invRadius) {
  vec3 p = basePos;
  float invT = smoothstep(0.0, 1.0, invFactor);
  if (invT > 0.001) {
    float r2 = max(dot(p, p), 1.0);
    float r = sqrt(r2);
    float R = max(60.0, invRadius);
    vec3 invP = p * ((R * R) / r2);
    float twist = invT * 0.48 * clamp((r / R) - 1.0, -0.65, 0.65);
    float ct = cos(twist);
    float st = sin(twist);
    invP.xz = mat2(ct, -st, st, ct) * invP.xz;
    invP.y = mix(invP.y, -invP.y * 0.78, 0.35);
    p = mix(p, invP, invT);
  }
  float eT = smoothstep(0.0, 1.0, edgeOn);
  p.y *= mix(1.0, 0.024, eT);
  return p;
}
`;

// Shared 2D procedural FBM noise chunk for volumetric nebulae and void-hole distortion haze
const GLSL_NOISE_CHUNK = /* glsl */ `
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm4(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    sum += amp * valueNoise2(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return sum;
}
`;

// ---------------------------------------------------------------------------
// 0. 3D Volumetric Triad Nebula Shader (Additive Cosmic River Clouds + Dark Dust Lanes)
// ---------------------------------------------------------------------------
const NEBULA_CLOUD_VERT = /* glsl */ `
uniform float uTime;
uniform float uInversionFactor;
uniform float uEdgeOn;
uniform float uInversionRadius;

attribute vec2 aCorner;
attribute float aRadius;
attribute vec3 aColorA;
attribute vec3 aColorB;
attribute float aAlpha;
attribute float aSeed;
attribute float aRot;

varying vec2 vUv;
varying vec3 vColorA;
varying vec3 vColorB;
varying float vAlpha;
varying float vSeed;
varying float vRot;

${GLSL_WARP_CHUNK}

void main() {
  vec3 p = warpCelestialPos(position, uInversionFactor, uEdgeOn, uInversionRadius);
  vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
  float breathe = 1.0 + 0.03 * sin(uTime * 0.24 + aSeed * 6.2831853);
  mvPos.xy += aCorner * aRadius * breathe;

  vUv = aCorner;
  vColorA = aColorA;
  vColorB = aColorB;
  vAlpha = aAlpha;
  vSeed = aSeed;
  vRot = aRot;
  gl_Position = projectionMatrix * mvPos;
}
`;

const NEBULA_CLOUD_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uEdgeOn;

varying vec2 vUv;
varying vec3 vColorA;
varying vec3 vColorB;
varying float vAlpha;
varying float vSeed;
varying float vRot;

${GLSL_NOISE_CHUNK}

void main() {
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);

  float cr = cos(vRot);
  float sr = sin(vRot);
  vec2 p = mat2(cr, -sr, sr, cr) * vUv;

  // Elongate slightly along local axis to form sweeping cosmic river filaments
  vec2 flowUv = vec2(p.x * 1.45, p.y * 2.35);
  vec2 drift = vec2(uTime * 0.009, -uTime * 0.007);
  vec2 baseCoord = flowUv + vec2(vSeed * 21.7, vSeed * 43.1) + drift;

  float warpX = fbm4(baseCoord + vec2(3.1, 7.4));
  float warpY = fbm4(baseCoord + vec2(11.7, 2.9));
  float n1 = fbm4(baseCoord + vec2(warpX, warpY) * 1.35);
  float n2 = fbm4(baseCoord * 1.85 - vec2(warpY, warpX) * 0.95);

  float wisps = smoothstep(0.22, 0.84, n1 * 0.64 + n2 * 0.36);
  float ridge = pow(wisps, 1.65);
  float coreGlow = exp(-r2 * 2.8) * (0.45 + 0.55 * wisps);
  float radialMask = pow(max(0.0, 1.0 - smoothstep(0.0, 0.96, r)), 2.5);

  vec3 col = mix(vColorA, vColorB, smoothstep(0.24, 0.82, n1 * 0.65 + coreGlow * 0.35));
  col *= mix(0.85, 1.38, ridge);

  float edgeAtten = mix(1.0, 0.45, smoothstep(0.25, 0.95, uEdgeOn));
  float alpha = radialMask * (0.20 + 0.80 * wisps) * vAlpha * 1.15 * uOpacity * edgeAtten;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const NEBULA_DUST_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uEdgeOn;

varying vec2 vUv;
varying vec3 vColorA;
varying vec3 vColorB;
varying float vAlpha;
varying float vSeed;
varying float vRot;

${GLSL_NOISE_CHUNK}

void main() {
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);

  float cr = cos(vRot);
  float sr = sin(vRot);
  vec2 p = mat2(cr, -sr, sr, cr) * vUv;

  // Sharp, sinuous dark ink dust-lane filaments
  vec2 flowUv = vec2(p.x * 1.35, p.y * 2.75);
  vec2 drift = vec2(uTime * 0.006, -uTime * 0.005);
  vec2 baseCoord = flowUv + vec2(vSeed * 17.3, vSeed * 29.9) + drift;

  float warp = fbm4(baseCoord + vec2(5.2, 8.7));
  float ridge = 1.0 - abs(fbm4(baseCoord * 1.65 + vec2(warp * 1.2)) * 2.0 - 1.0);
  float lane = smoothstep(0.42, 0.88, ridge);
  float radialMask = pow(max(0.0, 1.0 - smoothstep(0.05, 1.0, r)), 1.55);

  vec3 inkCol = mix(vColorA, vColorB, warp);
  float edgeAtten = mix(1.0, 0.40, smoothstep(0.25, 0.95, uEdgeOn));
  float alpha = radialMask * lane * vAlpha * uOpacity * edgeAtten;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(inkCol, alpha);
}
`;

// ---------------------------------------------------------------------------
// 1. Volumetric Star-Orb Hierarchy Shader (Jewel Orbs + 4-Point Glint)
// ---------------------------------------------------------------------------
const STAR_APERTURE_VERT = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
uniform float uInversionFactor;
uniform float uEdgeOn;
uniform float uInversionRadius;
uniform float uConstellationVisibility;

attribute float aSize;
attribute float aTemp;
attribute float aPhase;
attribute float aTier;

varying float vTemp;
varying float vTier;
varying float vTwinkle;
varying float vDepthNorm;

${GLSL_WARP_CHUNK}

void main() {
  vec3 p = warpCelestialPos(position, uInversionFactor, uEdgeOn, uInversionRadius);
  vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
  float dist = max(-mvPos.z, 1.0);

  float shimmer = 0.89 + 0.11 * sin(uTime * (1.1 + aTier * 0.45) + aPhase * 6.2831853);
  float tierBoost = mix(1.0, 1.32 + 0.30 * uConstellationVisibility, aTier);
  float pointSz = aSize * tierBoost * shimmer * uPixelRatio * (360.0 / dist);
  gl_PointSize = clamp(pointSz, 1.5 * uPixelRatio, 54.0 * uPixelRatio);

  vTemp = aTemp;
  vTier = aTier;
  vTwinkle = shimmer;
  vDepthNorm = clamp((length(p) - 150.0) / 170.0, 0.0, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const STAR_APERTURE_FRAG = /* glsl */ `
uniform float uOpacity;
uniform float uConstellationVisibility;
uniform float uEdgeOn;

varying float vTemp;
varying float vTier;
varying float vTwinkle;
varying float vDepthNorm;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(uv, uv);
  if (d2 > 1.0) discard;
  float d = sqrt(d2);

  float outerFade = 1.0 - smoothstep(0.68, 1.0, d);

  // Crisp pinpoint jewel core (tight 2-4px blazing center) + colored gem body + delicate aura
  float hotCore = exp(-d2 * mix(210.0, 125.0, vTier));
  float jewelBody = exp(-d2 * mix(46.0, 28.0, vTier)) * mix(0.45, 0.72, vTier);
  float innerCorona = exp(-d * mix(8.5, 5.8, vTier)) * (0.24 + 0.28 * vTier);
  float outerCorona = exp(-d * 3.4) * (0.06 + 0.14 * vTier) * outerFade;

  // Razor-thin, crystalline 4-point astronomical glint on primary constellation stars (aTier > 0.7)
  float heroMask = smoothstep(0.68, 0.90, vTier);
  float ax = abs(uv.x);
  float ay = abs(uv.y);
  float spikeFadeX = 1.0 - smoothstep(0.32, 0.92, ax);
  float spikeFadeY = 1.0 - smoothstep(0.32, 0.92, ay);
  float crossSpike = (exp(-ax * 56.0) * exp(-ay * 4.4) * spikeFadeY
                    + exp(-ay * 56.0) * exp(-ax * 4.4) * spikeFadeX)
                    * heroMask * (0.42 + 0.34 * uConstellationVisibility);

  // Spectral palette: sapphire-ice (0.0) -> incandescent ivory (0.5) -> rich warm gold (1.0)
  vec3 iceBlue = vec3(0.48, 0.78, 1.0);
  vec3 ivory = vec3(0.99, 0.98, 0.96);
  vec3 warmGold = vec3(1.0, 0.78, 0.42);
  vec3 tint = vTemp < 0.5
    ? mix(iceBlue, ivory, vTemp * 2.0)
    : mix(ivory, warmGold, (vTemp - 0.5) * 2.0);

  vec3 coreCol = mix(tint, vec3(1.0, 0.99, 0.97), 0.85);
  vec3 coronaCol = mix(tint, vTemp < 0.5 ? iceBlue : warmGold, 0.65);

  float depthAtten = mix(1.08, 0.72, vDepthNorm);
  float edgeAtten = mix(1.0, 0.72, smoothstep(0.25, 0.95, uEdgeOn));
  vec3 col = (coreCol * (hotCore * 1.65 + crossSpike * 1.15)
            + tint * (jewelBody * 0.95)
            + coronaCol * (innerCorona + outerCorona)) * vTwinkle * depthAtten;

  float alpha = clamp((hotCore + jewelBody * 0.85 + innerCorona * 0.80 + outerCorona * 0.60 + crossSpike * 0.90)
                      * outerFade * uOpacity * edgeAtten, 0.0, 1.0);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// 1b. Dominion Planet Orbs Shader (1.8x Larger/Brighter + Tilted Orbital Halo Ring)
// ---------------------------------------------------------------------------
const DOMINION_ORB_VERT = /* glsl */ `
uniform float uTime;
uniform float uInversionFactor;
uniform float uEdgeOn;
uniform float uInversionRadius;
uniform float uConstellationVisibility;

attribute vec2 aCorner;
attribute float aRadius;
attribute vec3 aTint;
attribute float aPhase;

varying vec2 vUv;
varying vec3 vTint;
varying float vPhase;

${GLSL_WARP_CHUNK}

void main() {
  vec3 p = warpCelestialPos(position, uInversionFactor, uEdgeOn, uInversionRadius);
  vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
  float visScale = 1.0 + 0.16 * uConstellationVisibility;
  float breathe = 1.0 + 0.04 * sin(uTime * 0.9 + aPhase * 6.2831853);
  mvPos.xy += aCorner * aRadius * visScale * breathe;

  vUv = aCorner;
  vTint = aTint;
  vPhase = aPhase;
  gl_Position = projectionMatrix * mvPos;
}
`;

const DOMINION_ORB_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uConstellationVisibility;
uniform float uEdgeOn;

varying vec2 vUv;
varying vec3 vTint;
varying float vPhase;

float aPhaseTilt(float p) {
  return (p - 0.5) * 0.55;
}

void main() {
  float d2 = dot(vUv, vUv);
  if (d2 > 1.0) discard;
  float d = sqrt(d2);

  // Inner 3D shaded planetary sphere (radius ~ 0.30 in quad UV)
  vec2 bp = vUv / 0.30;
  float bodyR = length(bp);
  float bodyMask = 1.0 - smoothstep(0.92, 1.03, bodyR);
  float zSphere = sqrt(max(0.0, 1.0 - clamp(bodyR, 0.0, 1.0) * clamp(bodyR, 0.0, 1.0)));
  vec3 nrm = normalize(vec3(bp, zSphere + 0.001));
  vec3 lightDir = normalize(vec3(0.55, 0.50, 0.66));
  float ndl = max(0.0, dot(nrm, lightDir));
  float fresnel = pow(1.0 - zSphere, 2.5);
  float spec = pow(max(0.0, dot(reflect(-lightDir, nrm), vec3(0.0, 0.0, 1.0))), 18.0);
  float swirl = 0.88 + 0.12 * sin(bp.y * 9.0 + bp.x * 3.5 + vPhase * 6.2831853 + uTime * 0.2);

  // Soft outer atmospheric corona
  float outerFade = 1.0 - smoothstep(0.65, 1.0, d);
  float corona = exp(-d * 3.8) * 0.52 * outerFade;

  // Ethereal tilted orbital halo ring around the planetary orb
  float tiltAngle = 0.38 + aPhaseTilt(vPhase);
  float ca = cos(tiltAngle);
  float sa = sin(tiltAngle);
  vec2 rp = mat2(ca, -sa, sa, ca) * vUv;
  float ringDist = length(vec2(rp.x, rp.y * 2.85));
  float ringCore = exp(-pow((ringDist - 0.56) / 0.020, 2.0));
  float ringGlow = exp(-pow((ringDist - 0.56) / 0.055, 2.0)) * 0.45;
  float behindMask = (rp.y > 0.0 && bodyR < 0.98) ? 0.12 : 1.0;
  float ringShimmer = 0.82 + 0.18 * sin(atan(rp.y * 2.85, rp.x) * 2.0 + uTime * 0.7 + vPhase * 6.2831853);
  float orbitalRing = (ringCore + ringGlow) * behindMask * ringShimmer * (0.45 + 0.35 * uConstellationVisibility);

  // Compact 4-point star glint centered on the sunlit specular highlight
  vec2 gp = vUv - vec2(0.08, 0.08);
  float ax = abs(gp.x);
  float ay = abs(gp.y);
  float glint = (exp(-ax * 52.0) * exp(-ay * 5.2) + exp(-ay * 52.0) * exp(-ax * 5.2))
              * (1.0 - smoothstep(0.32, 0.85, max(ax, ay))) * 0.48;

  vec3 ivoryWhite = vec3(1.0, 0.99, 0.95);
  vec3 deepCore = vTint * 0.24;
  vec3 litCol = mix(vTint * 0.85, ivoryWhite, 0.25);
  vec3 sphereCol = mix(deepCore, litCol, 0.18 + 0.82 * ndl) * swirl
                 + mix(vTint, ivoryWhite, 0.40) * fresnel * 0.95
                 + ivoryWhite * spec * 0.85;
  vec3 ringCol = mix(vTint, ivoryWhite, 0.38);

  vec3 col = sphereCol * bodyMask
           + vTint * corona
           + ringCol * orbitalRing
           + ivoryWhite * glint;

  float edgeAtten = mix(1.0, 0.72, smoothstep(0.25, 0.95, uEdgeOn));
  float alpha = clamp((bodyMask * 0.98 + corona * 0.72 + orbitalRing * 0.82 + glint * 0.75)
                      * outerFade * uOpacity * edgeAtten, 0.0, 1.0);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}

`;

// ---------------------------------------------------------------------------
// 2. Fixed 12-Constellation Gossamer Astronomical Thread Shader
// ---------------------------------------------------------------------------
const CONSTELLATION_LINE_VERT = /* glsl */ `
uniform float uInversionFactor;
uniform float uEdgeOn;
uniform float uInversionRadius;

attribute float aLineT;
attribute float aRole;

varying float vLineT;
varying float vRole;

${GLSL_WARP_CHUNK}

void main() {
  vec3 p = warpCelestialPos(position, uInversionFactor, uEdgeOn, uInversionRadius);
  vLineT = aLineT;
  vRole = aRole;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const CONSTELLATION_LINE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uConstellationVisibility;
uniform float uEdgeOn;

varying float vLineT;
varying float vRole;

void main() {
  // Smoothly taper toward star-orb endpoints and thin delicately across the span
  float endClear = smoothstep(0.0, 0.08, vLineT) * smoothstep(1.0, 0.92, vLineT);
  float midSpan = abs(vLineT * 2.0 - 1.0);
  float gossamerTaper = mix(0.45, 1.0, pow(midSpan, 1.2));
  float pulse = 0.92 + 0.08 * sin(uTime * 0.55 + vLineT * 3.1415926);

  // Warm antique gold for Guardians (vRole=1), pale astral silver-blue for Charges (vRole=0)
  vec3 chargeCol = vec3(0.74, 0.82, 0.94);
  vec3 guardianCol = vec3(0.94, 0.79, 0.46);
  vec3 col = mix(chargeCol, guardianCol, vRole);

  float vis = clamp(uConstellationVisibility, 0.0, 1.0);
  float maxAlpha = mix(0.28, 0.42, vRole);
  float baseAlpha = mix(0.06, maxAlpha, vis);
  float edgeFade = mix(1.0, 0.30, smoothstep(0.3, 0.95, uEdgeOn));
  float alpha = endClear * gossamerTaper * pulse * baseAlpha * uOpacity * edgeFade;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// 3. 13th Wandering Unstar Void-Hole Shader (Pitch-Black Core + Smoky Haze)
// ---------------------------------------------------------------------------
const UNSTAR_VOID_VERT = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
uniform float uInversionFactor;
uniform float uEdgeOn;
uniform float uInversionRadius;

attribute float aSize;
attribute float aPhase;

varying float vPhase;

${GLSL_WARP_CHUNK}

void main() {
  vec3 p = warpCelestialPos(position, uInversionFactor, uEdgeOn, uInversionRadius);
  vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
  float dist = max(-mvPos.z, 1.0);
  float breathe = 0.94 + 0.06 * sin(uTime * 1.15 + aPhase * 6.2831853);
  gl_PointSize = clamp(aSize * breathe * uPixelRatio * (420.0 / dist), 8.0 * uPixelRatio, 58.0 * uPixelRatio);
  vPhase = aPhase;
  gl_Position = projectionMatrix * mvPos;
}
`;

const UNSTAR_VOID_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uConstellationVisibility;
uniform float uEdgeOn;

varying float vPhase;

${GLSL_NOISE_CHUNK}

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(uv, uv);
  if (d2 > 1.0) discard;
  float d = sqrt(d2);

  // Irregular smoky gravitational turbulence (no bright circular O-ring)
  float swirlA = fbm4(uv * 3.1 + vec2(uTime * 0.15, -uTime * 0.12) + vec2(vPhase * 13.7, vPhase * 5.3));
  float swirlB = fbm4(uv * 4.9 - vec2(uTime * 0.10, uTime * 0.18) + vec2(vPhase * 7.1, vPhase * 19.9));
  float smoke = swirlA * 0.62 + swirlB * 0.38;

  // Pitch-black absorptive void-hole core (occludes background stars & nebulae)
  float coreEdge = 0.28 + (smoke - 0.5) * 0.08;
  float voidCore = 1.0 - smoothstep(coreEdge - 0.08, coreEdge + 0.09, d);
  float voidRim = exp(-pow((d - (coreEdge + 0.05)) / 0.085, 2.0)) * (0.65 + 0.35 * smoke);

  // Monotonic outward smoky dark-violet & bruised-emerald distortion haze
  float hazeDist = max(0.0, d - 0.14 + (smoke - 0.5) * 0.22);
  float outerFade = 1.0 - smoothstep(0.55, 1.0, d);
  float smokyHaze = exp(-hazeDist * 3.2) * outerFade * (0.45 + 0.85 * smoke);

  vec3 voidBlack = vec3(0.001, 0.001, 0.003);
  vec3 darkViolet = vec3(0.28, 0.09, 0.44);
  vec3 bruisedEmerald = vec3(0.08, 0.25, 0.18);
  vec3 hazeCol = mix(darkViolet, bruisedEmerald, smoothstep(0.32, 0.72, swirlB));

  float hazeStrength = 0.75 + 0.42 * uConstellationVisibility;
  vec3 col = mix((hazeCol * smokyHaze + darkViolet * voidRim * 0.85) * hazeStrength, voidBlack, voidCore);

  float edgeAtten = mix(1.0, 0.55, smoothstep(0.3, 0.95, uEdgeOn));
  float alpha = clamp(max(voidCore * 0.99, smokyHaze * 0.72) * uOpacity * edgeAtten, 0.0, 1.0);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// Faint dark-violet filament connecting the 14 edges of wandering_unstar_13
const UNSTAR_FILAMENT_VERT = /* glsl */ `
uniform float uInversionFactor;
uniform float uEdgeOn;
uniform float uInversionRadius;

attribute float aChainT;
varying float vChainT;

${GLSL_WARP_CHUNK}

void main() {
  vec3 p = warpCelestialPos(position, uInversionFactor, uEdgeOn, uInversionRadius);
  vChainT = aChainT;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const UNSTAR_FILAMENT_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uConstellationVisibility;
uniform float uEdgeOn;

varying float vChainT;

void main() {
  float endFade = smoothstep(0.0, 0.09, vChainT) * smoothstep(1.0, 0.91, vChainT);
  float wave = 0.5 + 0.5 * sin(vChainT * 9.42477 - uTime * 0.85);
  vec3 col = mix(vec3(0.22, 0.08, 0.38), vec3(0.34, 0.12, 0.46), wave);
  float vis = mix(0.12, 0.34, clamp(uConstellationVisibility, 0.0, 1.0));
  float edgeFade = mix(1.0, 0.30, smoothstep(0.3, 0.95, uEdgeOn));
  float alpha = endFade * vis * uOpacity * edgeFade;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// 4. 3D Primary Solar Aperture Shader (Spherical Tear + Tiny Core Glint)
// ---------------------------------------------------------------------------
const SOLAR_APERTURE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SOLAR_APERTURE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uInversionFactor;
uniform float uEdgeOn;

varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);

  float coreNorm = clamp(r / 0.21, 0.0, 1.0);
  float sphereBody = pow(sqrt(max(0.0, 1.0 - coreNorm * coreNorm)), 1.65);
  float coreGlow = exp(-r2 * 40.0);

  float ang = atan(p.y, p.x);
  float organicRipple = 1.0
    + 0.045 * sin(ang * 5.0 + uTime * 0.55)
    + 0.035 * cos(ang * 3.0 - uTime * 0.42);
  float innerCorona = exp(-r * 4.5) * 0.88 * organicRipple;
  float midCorona = exp(-r * 2.6) * 0.38 * organicRipple;
  float outerVeil = exp(-r * 1.65) * 0.16;

  float ax = abs(p.x);
  float ay = abs(p.y);
  float tinyGlint = (exp(-ay * 92.0) * exp(-ax * 18.0)
                   + exp(-ax * 92.0) * exp(-ay * 18.0)) * 0.22;

  vec3 ivoryCore = vec3(1.0, 0.99, 0.93);
  vec3 amberGold = vec3(1.0, 0.83, 0.48);
  vec3 deepAmber = vec3(0.95, 0.66, 0.30);
  vec3 invertTint = vec3(0.84, 0.91, 1.0);

  vec3 innerHue = mix(amberGold, invertTint, uInversionFactor * 0.32);
  vec3 outerHue = mix(deepAmber, invertTint, uInversionFactor * 0.40);

  vec3 col = ivoryCore * (sphereBody * 1.48 + coreGlow * 1.32 + tinyGlint)
           + innerHue * innerCorona
           + outerHue * (midCorona + outerVeil);

  float softEdge = 1.0 - smoothstep(0.64, 1.0, r);
  float edgeAtten = mix(1.0, 0.65, smoothstep(0.35, 0.95, uEdgeOn));
  float alpha = clamp((sphereBody + coreGlow + innerCorona + midCorona * 0.72 + outerVeil * 0.48 + tinyGlint * 0.6)
                      * softEdge * uOpacity * edgeAtten, 0.0, 1.0);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

function computeWarpedSolarPosition(T, basePos, inversionFactor, edgeOn, invRadius, outVec) {
  let x = basePos.x;
  let y = basePos.y;
  let z = basePos.z;

  const invT = T.MathUtils.smoothstep(inversionFactor, 0.0, 1.0);
  if (invT > 0.001) {
    const r2 = Math.max(x * x + y * y + z * z, 1.0);
    const r = Math.sqrt(r2);
    const R = Math.max(60.0, invRadius);
    const scale = (R * R) / r2;
    let ix = x * scale;
    let iy = y * scale;
    let iz = z * scale;

    const twist = invT * 0.48 * T.MathUtils.clamp((r / R) - 1.0, -0.65, 0.65);
    const ct = Math.cos(twist);
    const st = Math.sin(twist);
    const rx = ct * ix - st * iz;
    const rz = st * ix + ct * iz;
    ix = rx;
    iz = rz;
    iy = iy * (1.0 - 0.35) + (-iy * 0.78) * 0.35;

    x = x + (ix - x) * invT;
    y = y + (iy - y) * invT;
    z = z + (iz - z) * invT;
  }

  const eT = T.MathUtils.smoothstep(edgeOn, 0.0, 1.0);
  y *= 1.0 + (0.024 - 1.0) * eT;
  return outVec.set(x, y, z);
}

function buildQuadCloudBufferGeometry(T, specs) {
  const count = specs.length;
  const positions = new Float32Array(count * 4 * 3);
  const corners = new Float32Array(count * 4 * 2);
  const radii = new Float32Array(count * 4);
  const colorAs = new Float32Array(count * 4 * 3);
  const colorBs = new Float32Array(count * 4 * 3);
  const alphas = new Float32Array(count * 4);
  const seeds = new Float32Array(count * 4);
  const rots = new Float32Array(count * 4);
  const indices = [];

  const quadCorners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];

  for (let i = 0; i < count; i++) {
    const sp = specs[i];
    const baseV = i * 4;
    for (let c = 0; c < 4; c++) {
      const vIdx = baseV + c;
      positions[vIdx * 3] = sp.x;
      positions[vIdx * 3 + 1] = sp.y;
      positions[vIdx * 3 + 2] = sp.z;

      corners[vIdx * 2] = quadCorners[c][0];
      corners[vIdx * 2 + 1] = quadCorners[c][1];

      radii[vIdx] = sp.radius;
      colorAs[vIdx * 3] = sp.colA[0];
      colorAs[vIdx * 3 + 1] = sp.colA[1];
      colorAs[vIdx * 3 + 2] = sp.colA[2];

      colorBs[vIdx * 3] = sp.colB[0];
      colorBs[vIdx * 3 + 1] = sp.colB[1];
      colorBs[vIdx * 3 + 2] = sp.colB[2];

      alphas[vIdx] = sp.alpha;
      seeds[vIdx] = sp.seed;
      rots[vIdx] = sp.rot;
    }
    indices.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.BufferAttribute(positions, 3));
  geo.setAttribute("aCorner", new T.BufferAttribute(corners, 2));
  geo.setAttribute("aRadius", new T.BufferAttribute(radii, 1));
  geo.setAttribute("aColorA", new T.BufferAttribute(colorAs, 3));
  geo.setAttribute("aColorB", new T.BufferAttribute(colorBs, 3));
  geo.setAttribute("aAlpha", new T.BufferAttribute(alphas, 1));
  geo.setAttribute("aSeed", new T.BufferAttribute(seeds, 1));
  geo.setAttribute("aRot", new T.BufferAttribute(rots, 1));
  geo.setIndex(indices);
  return geo;
}

export function createCelestialConstellationField(threeLib = THREE, options = {}) {
  const T = threeLib || THREE;
  const rng = createSeededRng(options.seed ?? 13097);

  const minRadius = Number.isFinite(Number(options.minRadius)) ? Number(options.minRadius) : 155;
  const maxRadius = Number.isFinite(Number(options.maxRadius)) ? Number(options.maxRadius) : 310;
  const inversionRadius = Number.isFinite(Number(options.inversionRadius))
    ? Number(options.inversionRadius)
    : 222;
  const backgroundStarCount = Math.max(
    100,
    Math.floor(Number(options.backgroundStarCount) || 900)
  );
  const wanderingNodeCount = WANDERING_UNSTAR_REST_NODES.length;

  const root = new T.Group();
  root.name = "celestial_constellation_field";

  const disposableGeos = [];
  const disposableMats = [];
  let isDisposed = false;

  const initialPixelRatio =
    typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio)
      ? Math.min(window.devicePixelRatio, 2.0)
      : 1.0;

  // Shared reactive uniforms across all celestial layers
  const uTime = { value: 0.0 };
  const uPixelRatio = { value: initialPixelRatio };
  const uInversionFactor = { value: Number(options.inversionFactor) || 0.0 };
  const uEdgeOn = { value: Number(options.edgeOn) || 0.0 };
  const uInversionRadius = { value: inversionRadius };
  const uConstellationVisibility = {
    value: Number.isFinite(Number(options.constellationVisibility))
      ? Number(options.constellationVisibility)
      : 0.78,
  };
  const uOpacity = { value: 1.0 };

  // -------------------------------------------------------------------------
  // Layer 0: Lush Multi-Layered 3D Volumetric Triad Nebulae + Dark Dust Lanes
  // -------------------------------------------------------------------------
  const triadNebulaConfigs = {
    triad_a: {
      // Rich crimson-amber (#D94A2B / #E89242)
      colA: [0.851, 0.290, 0.169],
      colB: [0.910, 0.573, 0.259],
      centerRa: 0.80,
      centerDec: 0.12,
    },
    triad_b: {
      // Electric cobalt-sapphire (#2E7BE6 / #4CC4F0)
      colA: [0.180, 0.482, 0.902],
      colB: [0.298, 0.769, 0.941],
      centerRa: 2.88,
      centerDec: 0.12,
    },
    triad_c: {
      // Lush emerald-viridian (#24A868 / #52D69A)
      colA: [0.141, 0.659, 0.408],
      colB: [0.322, 0.839, 0.604],
      centerRa: 5.00,
      centerDec: 0.08,
    },
  };

  const nebulaSpecs = [];
  const dustLaneSpecs = [];

  // Anchor bright glowing nebula cores + sweeping river clouds directly behind each constellation
  for (let cIdx = 0; cIdx < FIXED_CONSTELLATION_BLUEPRINTS.length; cIdx++) {
    const bp = FIXED_CONSTELLATION_BLUEPRINTS[cIdx];
    const cfg = triadNebulaConfigs[bp.triad];

    // 3 glowing core clouds behind each constellation (36 clouds total)
    for (let k = 0; k < 3; k++) {
      const ra = bp.ra + (rng() - 0.5) * 0.24;
      const dec = T.MathUtils.clamp(bp.dec + (rng() - 0.5) * 0.22, -1.15, 1.15);
      const r = 248.0 + rng() * 44.0;
      const [x, y, z] = sphericalToCartesian(ra, dec, r);
      nebulaSpecs.push({
        x,
        y,
        z,
        radius: 38.0 + rng() * 28.0,
        colA: cfg.colA,
        colB: cfg.colB,
        alpha: 0.36 + rng() * 0.19, // bright glowing nebula cores (0.36..0.55)
        seed: rng(),
        rot: rng() * TWO_PI,
      });
    }

    // 4 broader sweeping cosmic river clouds spanning between constellation & triad core (48 clouds total)
    for (let k = 0; k < 4; k++) {
      const tBlend = 0.25 + rng() * 0.55;
      const ra = THREE.MathUtils.lerp(bp.ra, cfg.centerRa, tBlend) + (rng() - 0.5) * 0.32;
      const dec = T.MathUtils.clamp(
        THREE.MathUtils.lerp(bp.dec, cfg.centerDec, tBlend) + (rng() - 0.5) * 0.30,
        -1.15,
        1.15
      );
      const r = 228.0 + rng() * 64.0;
      const [x, y, z] = sphericalToCartesian(ra, dec, r);
      nebulaSpecs.push({
        x,
        y,
        z,
        radius: 56.0 + rng() * 42.0,
        colA: cfg.colA,
        colB: cfg.colB,
        alpha: 0.22 + rng() * 0.16,
        seed: rng(),
        rot: rng() * TWO_PI,
      });
    }
  }

  // Additional 18 sweeping river wisps + 27 dark ink dust-lane wisps across the 3 Triad sectors
  const triadKeys = Object.keys(triadNebulaConfigs);
  for (let tIdx = 0; tIdx < triadKeys.length; tIdx++) {
    const cfg = triadNebulaConfigs[triadKeys[tIdx]];
    for (let i = 0; i < 6; i++) {
      const ra = cfg.centerRa + (rng() - 0.5) * 1.15;
      const dec = T.MathUtils.clamp(cfg.centerDec + (rng() - 0.5) * 0.85, -1.15, 1.15);
      const r = 235.0 + rng() * 58.0;
      const [x, y, z] = sphericalToCartesian(ra, dec, r);
      nebulaSpecs.push({
        x,
        y,
        z,
        radius: 64.0 + rng() * 44.0,
        colA: cfg.colA,
        colB: cfg.colB,
        alpha: 0.18 + rng() * 0.14,
        seed: rng(),
        rot: rng() * TWO_PI,
      });
    }

    // 9 dark ink dust-lane wisps per triad (27 total) for dramatic chiaroscuro depth
    for (let i = 0; i < 9; i++) {
      const ra = cfg.centerRa + (rng() - 0.5) * 1.05;
      const dec = T.MathUtils.clamp(cfg.centerDec + (rng() - 0.5) * 0.78, -1.15, 1.15);
      const r = 224.0 + rng() * 56.0;
      const [x, y, z] = sphericalToCartesian(ra, dec, r);
      dustLaneSpecs.push({
        x,
        y,
        z,
        radius: 44.0 + rng() * 38.0,
        colA: [0.012, 0.010, 0.024],
        colB: [0.025, 0.018, 0.042],
        alpha: 0.42 + rng() * 0.24,
        seed: rng(),
        rot: rng() * TWO_PI,
      });
    }
  }

  // Subtle equatorial stardust bridge connecting sectors (12 clouds -> 114 total additive clouds)
  for (let i = 0; i < 12; i++) {
    const ra = (i / 12) * TWO_PI + (rng() - 0.5) * 0.22;
    const dec = 0.16 * Math.sin(ra + 0.35) + (rng() - 0.5) * 0.24;
    const r = 240.0 + rng() * 54.0;
    const [x, y, z] = sphericalToCartesian(ra, dec, r);
    nebulaSpecs.push({
      x,
      y,
      z,
      radius: 52.0 + rng() * 36.0,
      colA: [0.22, 0.24, 0.38],
      colB: [0.32, 0.28, 0.42],
      alpha: 0.12 + rng() * 0.08,
      seed: rng(),
      rot: rng() * TWO_PI,
    });
  }

  const nebulaGeo = buildQuadCloudBufferGeometry(T, nebulaSpecs);
  disposableGeos.push(nebulaGeo);

  const nebulaMat = new T.ShaderMaterial({
    uniforms: {
      uTime,
      uInversionFactor,
      uEdgeOn,
      uInversionRadius,
      uOpacity,
    },
    vertexShader: NEBULA_CLOUD_VERT,
    fragmentShader: NEBULA_CLOUD_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    fog: false,
  });
  disposableMats.push(nebulaMat);

  const nebulaMesh = new T.Mesh(nebulaGeo, nebulaMat);
  nebulaMesh.name = "volumetric_triad_nebulae";
  nebulaMesh.frustumCulled = false;
  nebulaMesh.renderOrder = 0;
  root.add(nebulaMesh);

  const dustGeo = buildQuadCloudBufferGeometry(T, dustLaneSpecs);
  disposableGeos.push(dustGeo);

  const dustMat = new T.ShaderMaterial({
    uniforms: {
      uTime,
      uInversionFactor,
      uEdgeOn,
      uInversionRadius,
      uOpacity,
    },
    vertexShader: NEBULA_CLOUD_VERT,
    fragmentShader: NEBULA_DUST_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: T.DoubleSide,
    blending: T.NormalBlending,
    fog: false,
  });
  disposableMats.push(dustMat);

  const dustMesh = new T.Mesh(dustGeo, dustMat);
  dustMesh.name = "volumetric_nebula_dust_lanes";
  dustMesh.frustumCulled = false;
  dustMesh.renderOrder = 0;
  root.add(dustMesh);

  // -------------------------------------------------------------------------
  // Layer 1 & 2: ~900 Background Stars + 12 Canonical Constellations + 3 Dominion Orbs
  // -------------------------------------------------------------------------
  const starPositions = [];
  const starSizes = [];
  const starTemps = [];
  const starPhases = [];
  const starTiers = [];

  const linePositions = [];
  const lineTs = [];
  const lineRoles = [];

  const dominionOrbs = [];

  for (let i = 0; i < backgroundStarCount; i++) {
    const u = rng();
    const v = rng();
    const ra = u * TWO_PI;
    const rawSinDec = 2.0 * v - 1.0;
    const dec = Math.asin(rng() < 0.38 ? rawSinDec * 0.42 : rawSinDec);
    const r = minRadius + Math.pow(rng(), 0.85) * (maxRadius - minRadius);
    const [x, y, z] = sphericalToCartesian(ra, dec, r);

    starPositions.push(x, y, z);
    const roll = rng();
    if (roll > 0.91) {
      starSizes.push(4.2 + rng() * 2.5);
      starTiers.push(0.30 + rng() * 0.16);
    } else {
      starSizes.push(1.4 + Math.pow(rng(), 1.8) * 2.0);
      starTiers.push(0.0);
    }
    starTemps.push(rng());
    starPhases.push(rng());
  }

  let constellationStarCount = 0;
  for (let cIdx = 0; cIdx < FIXED_CONSTELLATION_BLUEPRINTS.length; cIdx++) {
    const bp = FIXED_CONSTELLATION_BLUEPRINTS[cIdx];
    const isGuardian = bp.role === "guardian";
    const basis = buildTangentBasis(bp.ra, bp.dec);
    const resolvedCoords = [];

    for (let sIdx = 0; sIdx < bp.nodes.length; sIdx++) {
      const [u, v, dz] = bp.nodes[sIdx];
      const [sx, sy, sz] = projectTangentNode(
        basis,
        u,
        v,
        dz,
        bp.scale,
        bp.baseRadius,
        minRadius + 3,
        maxRadius - 4
      );
      resolvedCoords.push([sx, sy, sz]);
      constellationStarCount += 1;

      if (bp.dominionNode === sIdx) {
        // Render Guardian n0 as a dedicated Dominion Planet orb (1.8x larger/brighter + orbital ring)
        dominionOrbs.push({
          x: sx,
          y: sy,
          z: sz,
          radius: 13.8,
          tint: bp.dominionTint || [1.0, 0.85, 0.50],
          phase: rng(),
        });
        continue;
      }

      // Determine primary anchor tier for crisp 4-point glint (> 0.7)
      const isPrimaryAnchor = sIdx <= 3 || (isGuardian && sIdx <= 7);
      const mag = isPrimaryAnchor ? 0.94 : 0.76;
      const baseSz = isGuardian ? (isPrimaryAnchor ? 9.6 : 7.0) : (isPrimaryAnchor ? 8.2 : 6.0);

      starPositions.push(sx, sy, sz);
      starSizes.push(baseSz + mag * (isGuardian ? 5.6 : 4.4));
      starTemps.push(T.MathUtils.clamp(bp.spectralTemp + (rng() - 0.5) * 0.22, 0.05, 0.98));
      starPhases.push(rng());
      starTiers.push(isGuardian ? (isPrimaryAnchor ? 1.0 : 0.84) : (isPrimaryAnchor ? 0.88 : 0.74));
    }

    const roleVal = isGuardian ? 1.0 : 0.0;
    for (let eIdx = 0; eIdx < bp.edges.length; eIdx++) {
      const [a, b] = bp.edges[eIdx];
      const pa = resolvedCoords[a];
      const pb = resolvedCoords[b];
      if (!pa || !pb) continue;
      linePositions.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2]);
      lineTs.push(0.0, 1.0);
      lineRoles.push(roleVal, roleVal);
    }
  }

  const starGeo = new T.BufferGeometry();
  starGeo.setAttribute("position", new T.Float32BufferAttribute(starPositions, 3));
  starGeo.setAttribute("aSize", new T.Float32BufferAttribute(starSizes, 1));
  starGeo.setAttribute("aTemp", new T.Float32BufferAttribute(starTemps, 1));
  starGeo.setAttribute("aPhase", new T.Float32BufferAttribute(starPhases, 1));
  starGeo.setAttribute("aTier", new T.Float32BufferAttribute(starTiers, 1));
  disposableGeos.push(starGeo);

  const starMat = new T.ShaderMaterial({
    uniforms: {
      uTime,
      uPixelRatio,
      uInversionFactor,
      uEdgeOn,
      uInversionRadius,
      uConstellationVisibility,
      uOpacity,
    },
    vertexShader: STAR_APERTURE_VERT,
    fragmentShader: STAR_APERTURE_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: T.AdditiveBlending,
    fog: false,
  });
  disposableMats.push(starMat);

  const starPoints = new T.Points(starGeo, starMat);
  starPoints.name = "volumetric_star_apertures";
  starPoints.frustumCulled = false;
  starPoints.renderOrder = 1;
  root.add(starPoints);

  const lineGeo = new T.BufferGeometry();
  lineGeo.setAttribute("position", new T.Float32BufferAttribute(linePositions, 3));
  lineGeo.setAttribute("aLineT", new T.Float32BufferAttribute(lineTs, 1));
  lineGeo.setAttribute("aRole", new T.Float32BufferAttribute(lineRoles, 1));
  disposableGeos.push(lineGeo);

  const lineMat = new T.ShaderMaterial({
    uniforms: {
      uTime,
      uInversionFactor,
      uEdgeOn,
      uInversionRadius,
      uConstellationVisibility,
      uOpacity,
    },
    vertexShader: CONSTELLATION_LINE_VERT,
    fragmentShader: CONSTELLATION_LINE_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: T.AdditiveBlending,
    fog: false,
  });
  disposableMats.push(lineMat);

  const constellationLines = new T.LineSegments(lineGeo, lineMat);
  constellationLines.name = "fixed_constellation_filaments";
  constellationLines.frustumCulled = false;
  constellationLines.renderOrder = 1;
  root.add(constellationLines);

  // Dominion Planet Orbs Mesh (3 Guardians' n0)
  const domCount = dominionOrbs.length;
  const domPositions = new Float32Array(domCount * 4 * 3);
  const domCorners = new Float32Array(domCount * 4 * 2);
  const domRadii = new Float32Array(domCount * 4);
  const domTints = new Float32Array(domCount * 4 * 3);
  const domPhases = new Float32Array(domCount * 4);
  const domIndices = [];
  const quadCorners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

  for (let i = 0; i < domCount; i++) {
    const orb = dominionOrbs[i];
    const baseV = i * 4;
    for (let c = 0; c < 4; c++) {
      const vIdx = baseV + c;
      domPositions[vIdx * 3] = orb.x;
      domPositions[vIdx * 3 + 1] = orb.y;
      domPositions[vIdx * 3 + 2] = orb.z;
      domCorners[vIdx * 2] = quadCorners[c][0];
      domCorners[vIdx * 2 + 1] = quadCorners[c][1];
      domRadii[vIdx] = orb.radius;
      domTints[vIdx * 3] = orb.tint[0];
      domTints[vIdx * 3 + 1] = orb.tint[1];
      domTints[vIdx * 3 + 2] = orb.tint[2];
      domPhases[vIdx] = orb.phase;
    }
    domIndices.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
  }

  const domGeo = new T.BufferGeometry();
  domGeo.setAttribute("position", new T.BufferAttribute(domPositions, 3));
  domGeo.setAttribute("aCorner", new T.BufferAttribute(domCorners, 2));
  domGeo.setAttribute("aRadius", new T.BufferAttribute(domRadii, 1));
  domGeo.setAttribute("aTint", new T.BufferAttribute(domTints, 3));
  domGeo.setAttribute("aPhase", new T.BufferAttribute(domPhases, 1));
  domGeo.setIndex(domIndices);
  disposableGeos.push(domGeo);

  const domMat = new T.ShaderMaterial({
    uniforms: {
      uTime,
      uInversionFactor,
      uEdgeOn,
      uInversionRadius,
      uConstellationVisibility,
      uOpacity,
    },
    vertexShader: DOMINION_ORB_VERT,
    fragmentShader: DOMINION_ORB_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    fog: false,
  });
  disposableMats.push(domMat);

  const dominionOrbMesh = new T.Mesh(domGeo, domMat);
  dominionOrbMesh.name = "dominion_orb";
  dominionOrbMesh.frustumCulled = false;
  dominionOrbMesh.renderOrder = 2;
  root.add(dominionOrbMesh);

  // -------------------------------------------------------------------------
  // Layer 3: 13th Wandering Constellation (wandering_unstar_13) — Exact Viper Topology
  // -------------------------------------------------------------------------
  const unstarPositionsArr = new Float32Array(wanderingNodeCount * 3);
  const unstarSizesArr = new Float32Array(wanderingNodeCount);
  const unstarPhasesArr = new Float32Array(wanderingNodeCount);

  const unstarEdgeCount = WANDERING_UNSTAR_EDGES.length;
  const unstarLinePositionsArr = new Float32Array(unstarEdgeCount * 2 * 3);
  const unstarLineTs = new Float32Array(unstarEdgeCount * 2);

  for (let i = 0; i < wanderingNodeCount; i++) {
    const t = i / (wanderingNodeCount - 1);
    const envelope = 0.78 + 0.36 * Math.sin(t * Math.PI) + (i === 0 ? 0.25 : 0.0);
    unstarSizesArr[i] = 8.8 * envelope;
    unstarPhasesArr[i] = rng();
  }

  for (let e = 0; e < unstarEdgeCount; e++) {
    unstarLineTs[e * 2] = 0.0;
    unstarLineTs[e * 2 + 1] = 1.0;
  }

  const WANDERING_BASE_RA = 1.88;
  const WANDERING_BASE_RADIUS = 198.0;
  const WANDERING_ANGULAR_SCALE = 0.31;

  function updateWanderingUnstarChain(timeSec) {
    // Slow great-circle drift across the celestial sphere + sinusoidal spine slither
    const centerRa = WANDERING_BASE_RA + timeSec * 0.008;
    const centerDec = 0.06 + 0.22 * Math.sin(centerRa * 1.15 + 0.3);
    const basis = buildTangentBasis(centerRa, centerDec);

    const resolved = [];
    for (let k = 0; k < wanderingNodeCount; k++) {
      const [u0, v0, dz0] = WANDERING_UNSTAR_REST_NODES[k];
      const [nu, nv] = WANDERING_SPINE_NORMALS[k];
      const phaseArg = timeSec * 1.35 - k * 0.65;
      const slither = 0.055 * Math.sin(phaseArg);
      const zSlither = 0.022 * Math.cos(timeSec * 0.95 - k * 0.65);

      const pt = projectTangentNode(
        basis,
        u0 + nu * slither,
        v0 + nv * slither,
        dz0 + zSlither,
        WANDERING_ANGULAR_SCALE,
        WANDERING_BASE_RADIUS,
        minRadius + 3,
        maxRadius - 4
      );
      resolved.push(pt);
      const idx = k * 3;
      unstarPositionsArr[idx] = pt[0];
      unstarPositionsArr[idx + 1] = pt[1];
      unstarPositionsArr[idx + 2] = pt[2];
    }

    for (let e = 0; e < unstarEdgeCount; e++) {
      const [a, b] = WANDERING_UNSTAR_EDGES[e];
      const pa = resolved[a];
      const pb = resolved[b];
      const base = e * 6;
      unstarLinePositionsArr[base] = pa[0];
      unstarLinePositionsArr[base + 1] = pa[1];
      unstarLinePositionsArr[base + 2] = pa[2];
      unstarLinePositionsArr[base + 3] = pb[0];
      unstarLinePositionsArr[base + 4] = pb[1];
      unstarLinePositionsArr[base + 5] = pb[2];
    }
  }

  updateWanderingUnstarChain(0.0);

  const unstarPosAttr = new T.BufferAttribute(unstarPositionsArr, 3);
  unstarPosAttr.setUsage(T.DynamicDrawUsage);

  const unstarGeo = new T.BufferGeometry();
  unstarGeo.setAttribute("position", unstarPosAttr);
  unstarGeo.setAttribute("aSize", new T.BufferAttribute(unstarSizesArr, 1));
  unstarGeo.setAttribute("aPhase", new T.BufferAttribute(unstarPhasesArr, 1));
  disposableGeos.push(unstarGeo);

  const unstarMat = new T.ShaderMaterial({
    uniforms: {
      uTime,
      uPixelRatio,
      uInversionFactor,
      uEdgeOn,
      uInversionRadius,
      uConstellationVisibility,
      uOpacity,
    },
    vertexShader: UNSTAR_VOID_VERT,
    fragmentShader: UNSTAR_VOID_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: T.NormalBlending,
    fog: false,
  });
  disposableMats.push(unstarMat);

  const unstarPoints = new T.Points(unstarGeo, unstarMat);
  unstarPoints.name = "wandering_unstar_13";
  unstarPoints.frustumCulled = false;
  unstarPoints.renderOrder = 4;
  root.add(unstarPoints);

  const unstarLinePosAttr = new T.BufferAttribute(unstarLinePositionsArr, 3);
  unstarLinePosAttr.setUsage(T.DynamicDrawUsage);

  const unstarFilamentGeo = new T.BufferGeometry();
  unstarFilamentGeo.setAttribute("position", unstarLinePosAttr);
  unstarFilamentGeo.setAttribute("aChainT", new T.BufferAttribute(unstarLineTs, 1));
  disposableGeos.push(unstarFilamentGeo);

  const unstarFilamentMat = new T.ShaderMaterial({
    uniforms: {
      uTime,
      uInversionFactor,
      uEdgeOn,
      uInversionRadius,
      uConstellationVisibility,
      uOpacity,
    },
    vertexShader: UNSTAR_FILAMENT_VERT,
    fragmentShader: UNSTAR_FILAMENT_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: T.NormalBlending,
    fog: false,
  });
  disposableMats.push(unstarFilamentMat);

  const unstarFilament = new T.LineSegments(unstarFilamentGeo, unstarFilamentMat);
  unstarFilament.name = "wandering_unstar_13_filaments";
  unstarFilament.frustumCulled = false;
  unstarFilament.renderOrder = 3;
  root.add(unstarFilament);

  // -------------------------------------------------------------------------
  // Layer 4: 3D Primary Solar Aperture (Spherical Luminous Tear + Tiny Core Glint)
  // -------------------------------------------------------------------------
  const solarRadius = T.MathUtils.clamp(
    Number(options.solarDistance) || 286,
    minRadius + 20,
    maxRadius
  );
  const solarDir = (options.sunDir && options.sunDir.isVector3)
    ? options.sunDir.clone().normalize()
    : new T.Vector3(0.42, 0.82, 0.38).normalize();
  const solarBasePos = solarDir.clone().multiplyScalar(solarRadius);
  const _solarWarpedPos = new T.Vector3();

  const solarGeo = new T.PlaneGeometry(68, 68, 1, 1);
  disposableGeos.push(solarGeo);

  const solarMat = new T.ShaderMaterial({
    uniforms: {
      uTime,
      uOpacity,
      uInversionFactor,
      uEdgeOn,
    },
    vertexShader: SOLAR_APERTURE_VERT,
    fragmentShader: SOLAR_APERTURE_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    fog: false,
  });
  disposableMats.push(solarMat);

  const solarApertureMesh = new T.Mesh(solarGeo, solarMat);
  solarApertureMesh.name = "solar_aperture_primary";
  solarApertureMesh.position.copy(solarBasePos);
  solarApertureMesh.frustumCulled = false;
  solarApertureMesh.renderOrder = 2;
  root.add(solarApertureMesh);

  // -------------------------------------------------------------------------
  // Per-Frame Update & Clean Disposal
  // -------------------------------------------------------------------------
  function update(time = 0, camera = null, state = {}) {
    if (isDisposed) return;

    const safeTime = Number.isFinite(Number(time)) ? Number(time) : 0.0;
    uTime.value = safeTime;

    if (state && typeof state === "object") {
      if (state.inversionFactor !== undefined) {
        uInversionFactor.value = T.MathUtils.clamp(Number(state.inversionFactor) || 0, 0, 1);
      }
      if (state.edgeOn !== undefined) {
        uEdgeOn.value = T.MathUtils.clamp(Number(state.edgeOn) || 0, 0, 1);
      }
      if (state.constellationVisibility !== undefined) {
        uConstellationVisibility.value = T.MathUtils.clamp(
          Number(state.constellationVisibility) || 0,
          0,
          1
        );
      }
      if (state.opacity !== undefined) {
        uOpacity.value = T.MathUtils.clamp(Number(state.opacity) || 0, 0, 1);
      }
      if (state.pixelRatio !== undefined && Number.isFinite(Number(state.pixelRatio))) {
        uPixelRatio.value = Math.max(0.5, Math.min(2.5, Number(state.pixelRatio)));
      }
      if (state.sunDir && state.sunDir.isVector3 && state.sunDir.lengthSq() > 1e-6) {
        solarDir.copy(state.sunDir).normalize();
        solarBasePos.copy(solarDir).multiplyScalar(solarRadius);
      }
    }

    updateWanderingUnstarChain(safeTime);
    unstarPosAttr.needsUpdate = true;
    unstarLinePosAttr.needsUpdate = true;

    computeWarpedSolarPosition(
      T,
      solarBasePos,
      uInversionFactor.value,
      uEdgeOn.value,
      uInversionRadius.value,
      _solarWarpedPos
    );
    solarApertureMesh.position.copy(_solarWarpedPos);
    if (camera && camera.isCamera) {
      solarApertureMesh.quaternion.copy(camera.quaternion);
    }
  }

  function dispose() {
    if (isDisposed) return;
    isDisposed = true;
    for (let i = 0; i < disposableGeos.length; i++) {
      disposableGeos[i].dispose();
    }
    for (let i = 0; i < disposableMats.length; i++) {
      disposableMats[i].dispose();
    }
    disposableGeos.length = 0;
    disposableMats.length = 0;
  }

  return {
    root,
    update,
    dispose,
    stats: {
      nebulaClouds: nebulaSpecs.length,
      dustLanes: dustLaneSpecs.length,
      backgroundStars: backgroundStarCount,
      constellationStars: constellationStarCount,
      dominionOrbs: domCount,
      fixedConstellations: FIXED_CONSTELLATION_BLUEPRINTS.length,
      wanderingUnstars: wanderingNodeCount,
    },
  };
}
