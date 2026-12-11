/**
 * WorldSandbox V3 — Step 3C Render Plugin: Regular Sphere Eversion & Fragmented Plates
 *
 * Strictly decouples three independent mathematical mechanisms:
 *   1. Regular Homotopy Sphere Eversion f_t: S^2 -> R^3 (S_4-symmetric Morin immersion,
 *      globally rank(Df_t) = 2 with verified ||df/du x df/dv|| > eps and real-geometry
 *      self-intersection double curves / triple points).
 *   2. 3D Reflection Matrix Geographic Mirroring M = I - 2 n n^T, P' = M P
 *      (3D direction reflection prior to equirectangular sampling; zero longitude crease).
 *   3. Independent Geological FragmentationField (tectonic stress-aligned macro plates,
 *      secondary fault-junction splinters, cliff scarps, local overturning, and inner
 *      dark void stratum).
 *
 * Driven by a 4-parameter state machine:
 *   { eversionT, mirrorWeight, fractureWeight, fragmentDrift }
 * corresponding to Stages A (adjacent) -> B (eversion halfway) -> C (inverted stable)
 * -> D (fractured remnant plates).
 *
 * Zero IP hardcoding. Pure WebGL2 (GLSL3).
 */

const MORIN_COEFFS = Object.freeze([
  1.397,  // k1: radial waist expansion
  2.190,  // k2: S_4 polar-twist coupling
  1.171,  // k3: 3-fold equatorial lobe harmonic
  -0.159, // k4: polar latitude tension
  2.341,  // k5: 2-fold saddle vertical amplitude
  -0.713, // k6: 2-fold skew saddle
  -0.034, // k7: asymmetric transition saddle
  0.978,  // k8: 4-fold equatorial undulation
  0.101,  // k9: transition twist phase
  -0.102, // k10: 4-fold cosine stabilizer
  -0.234, // k11: cubic polar-twist stabilizer
  0.173,  // k12: skew transition stabilizer
]);

/**
 * Evaluate the S_4-symmetric Morin regular homotopy f_t: S^2 -> R^3 at unit direction (ux, uy, uz).
 * Guarantees f_0(u) = u, f_1(u) = (ux, uy, -uz) (orientation-reversed sphere),
 * and f_{0.5}(u) = Morin halfway surface with real self-intersection double curves.
 */
export function evaluateRegularEversion(ux, uy, uz, t, out = [0, 0, 0]) {
  const tc = Math.max(0.0, Math.min(1.0, Number(t) || 0.0));
  const a = Math.cos(Math.PI * tc);
  const b = Math.sin(Math.PI * tc);
  const b2 = b * b;

  const [k1, k2, k3, k4, k5, k6, k7, k8, k9, k10, k11, k12] = MORIN_COEFFS;
  const u2Diff = ux * ux - uy * uy;
  const u2Xy = 2.0 * ux * uy;
  const re3 = ux * ux * ux - 3.0 * ux * uy * uy;
  const im3 = 3.0 * ux * ux * uy - uy * uy * uy;
  const im4 = 4.0 * ux * uy * u2Diff;
  const re4 = u2Diff * u2Diff - u2Xy * u2Xy;

  const x =
    (1.0 + k1 * b2) * ux +
    k2 * b * uz * uy +
    k3 * b2 * re3 +
    k4 * b * uz * uz * ux +
    k9 * b * a * uz * uy +
    k11 * b2 * uz * uz * uz * uy;

  const y =
    (1.0 + k1 * b2) * uy +
    k2 * b * uz * ux -
    k3 * b2 * im3 +
    k4 * b * uz * uz * uy -
    k9 * b * a * uz * ux +
    k11 * b2 * uz * uz * uz * ux;

  const z =
    a * uz +
    k5 * b * uz * u2Diff +
    k6 * b * uz * u2Xy +
    k7 * b * a * u2Diff +
    k8 * b * im4 +
    k10 * b * re4 +
    k12 * b * a * u2Xy;

  // Positive time-only scale normalization keeps bounding radius compact without altering rank(Df_t)
  const normScale = 1.0 / (1.0 + 0.52 * b2);
  out[0] = x * normScale;
  out[1] = y * normScale;
  out[2] = z * normScale;
  return out;
}

/**
 * Automated immersion verifier: checks ||df_t/du x df_t/dv|| > epsilon across
 * a Fibonacci sphere + exact poles for all t in [0, 1].
 */
export function verifyRegularImmersion(options = {}) {
  const numSphereSamples = Math.max(256, Number(options.numSphereSamples) || 4000);
  const numTimeSteps = Math.max(11, Number(options.numTimeSteps) || 51);
  const epsilon = Number(options.epsilon) || 1e-4;
  const h = 1e-5;

  const pts = [];
  pts.push([0, 0, 1], [0, 0, -1]);
  const goldenAngle = Math.PI * (1 + Math.sqrt(5));
  for (let i = 0; i < numSphereSamples; i++) {
    const idx = i + 0.5;
    const phi = Math.acos(1 - (2 * idx) / numSphereSamples);
    const theta = goldenAngle * idx;
    pts.push([
      Math.sin(phi) * Math.cos(theta),
      Math.sin(phi) * Math.sin(theta),
      Math.cos(phi),
    ]);
  }

  const p1 = [0, 0, 0];
  const m1 = [0, 0, 0];
  const p2 = [0, 0, 0];
  const m2 = [0, 0, 0];

  let minJacobian = Infinity;
  let worstSample = null;

  for (let ti = 0; ti < numTimeSteps; ti++) {
    const t = ti / (numTimeSteps - 1);
    for (let si = 0; si < pts.length; si++) {
      const [ux, uy, uz] = pts[si];
      // Orthonormal tangent basis (e1, e2) on S^2
      let rx = 0, ry = 0, rz = 1;
      if (Math.abs(uz) > 0.9) {
        rx = 1; ry = 0; rz = 0;
      }
      let e1x = ry * uz - rz * uy;
      let e1y = rz * ux - rx * uz;
      let e1z = rx * uy - ry * ux;
      const e1Len = Math.hypot(e1x, e1y, e1z) || 1;
      e1x /= e1Len; e1y /= e1Len; e1z /= e1Len;

      const e2x = uy * e1z - uz * e1y;
      const e2y = uz * e1x - ux * e1z;
      const e2z = ux * e1y - uy * e1x;

      const normU = (dx, dy, dz) => {
        const l = Math.hypot(dx, dy, dz) || 1;
        return [dx / l, dy / l, dz / l];
      };

      const uP1 = normU(ux + h * e1x, uy + h * e1y, uz + h * e1z);
      const uM1 = normU(ux - h * e1x, uy - h * e1y, uz - h * e1z);
      const uP2 = normU(ux + h * e2x, uy + h * e2y, uz + h * e2z);
      const uM2 = normU(ux - h * e2x, uy - h * e2y, uz - h * e2z);

      evaluateRegularEversion(uP1[0], uP1[1], uP1[2], t, p1);
      evaluateRegularEversion(uM1[0], uM1[1], uM1[2], t, m1);
      evaluateRegularEversion(uP2[0], uP2[1], uP2[2], t, p2);
      evaluateRegularEversion(uM2[0], uM2[1], uM2[2], t, m2);

      const d1x = (p1[0] - m1[0]) / (2 * h);
      const d1y = (p1[1] - m1[1]) / (2 * h);
      const d1z = (p1[2] - m1[2]) / (2 * h);

      const d2x = (p2[0] - m2[0]) / (2 * h);
      const d2y = (p2[1] - m2[1]) / (2 * h);
      const d2z = (p2[2] - m2[2]) / (2 * h);

      const cx = d1y * d2z - d1z * d2y;
      const cy = d1z * d2x - d1x * d2z;
      const cz = d1x * d2y - d1y * d2x;
      const jNorm = Math.hypot(cx, cy, cz);

      if (jNorm < minJacobian) {
        minJacobian = jNorm;
        worstSample = { t, u: [ux, uy, uz], jacobianNorm: jNorm };
      }
    }
  }

  return {
    passed: Number.isFinite(minJacobian) && minJacobian > epsilon,
    minJacobian,
    epsilon,
    totalSamples: pts.length * numTimeSteps,
    worstSample,
  };
}

/**
 * Compute 3x3 Householder reflection matrix M = I - 2 n n^T (row-major 9-element array).
 */
export function computeMirrorMatrix(normal = [1, 0, 0]) {
  const len = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  const nx = normal[0] / len;
  const ny = normal[1] / len;
  const nz = normal[2] / len;
  return [
    1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * nz,
    -2 * ny * nx, 1 - 2 * ny * ny, -2 * ny * nz,
    -2 * nz * nx, -2 * nz * ny, 1 - 2 * nz * nz,
  ];
}

/**
 * Apply 3D reflection P' = M P to a direction vector.
 */
export function applyMirrorReflection(dir, normal = [1, 0, 0]) {
  const m = computeMirrorMatrix(normal);
  const [x, y, z] = dir;
  return [
    m[0] * x + m[1] * y + m[2] * z,
    m[3] * x + m[4] * y + m[5] * z,
    m[6] * x + m[7] * y + m[8] * z,
  ];
}

/**
 * 4-stage state machine mapper:
 * Accepts either a stage key ('adjacent' | 'eversion_halfway' | 'inverted_stable' | 'fractured_plates')
 * or a normalized progress [0..1], or explicit parameter overrides.
 */
export function computeLygStageParams(stageOrProgress = "adjacent") {
  if (typeof stageOrProgress === "object" && stageOrProgress !== null) {
    return {
      eversionT: Math.max(0, Math.min(1, Number(stageOrProgress.eversionT ?? 0))),
      mirrorWeight: Math.max(0, Math.min(1, Number(stageOrProgress.mirrorWeight ?? 0))),
      fractureWeight: Math.max(0, Math.min(1, Number(stageOrProgress.fractureWeight ?? 0))),
      fragmentDrift: Math.max(0, Math.min(1, Number(stageOrProgress.fragmentDrift ?? 0))),
      adjacencyOpacity: Math.max(0, Math.min(1, Number(stageOrProgress.adjacencyOpacity ?? 1))),
    };
  }

  switch (stageOrProgress) {
    case "adjacent":
    case "A":
      return { eversionT: 0.00, mirrorWeight: 0.20, fractureWeight: 0.0, fragmentDrift: 0.0, adjacencyOpacity: 0.92 };
    case "eversion_halfway":
    case "B":
      return { eversionT: 0.50, mirrorWeight: 0.55, fractureWeight: 0.0, fragmentDrift: 0.0, adjacencyOpacity: 0.96 };
    case "inverted_stable":
    case "C":
      return { eversionT: 1.00, mirrorWeight: 1.00, fractureWeight: 0.0, fragmentDrift: 0.0, adjacencyOpacity: 1.0 };
    case "fractured_plates":
    case "D":
      return { eversionT: 1.00, mirrorWeight: 1.00, fractureWeight: 1.00, fragmentDrift: 0.65, adjacencyOpacity: 1.0 };
    default: {
      const p = Math.max(0, Math.min(1, Number(stageOrProgress) || 0));
      const smooth = (a, b, x) => {
        const u = Math.max(0, Math.min(1, (x - a) / Math.max(1e-5, b - a)));
        return u * u * (3 - 2 * u);
      };
      return {
        eversionT: smooth(0.0, 0.68, p),
        mirrorWeight: smooth(0.0, 0.65, p),
        // Stage C must be a clean mirrored sphere: the plates belong to stage D only. The old ramp
        // started at 0.66, so a mid-C camera already showed 9% fracture - ten near-black plates
        // floating over an intact world, reading as cardboard cut-outs rather than geology.
        fractureWeight: smooth(0.84, 1.0, p),
        fragmentDrift: smooth(0.88, 1.0, p) * 0.7,
        adjacencyOpacity: 0.84 + 0.16 * smooth(0.0, 0.35, p),
      };
    }
  }
}

function deterministicHash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Independent Geological FragmentationField:
 * Partitions S^2 into tectonic-stress & coastal-contour-aligned macro-plates
 * plus a small number of secondary fault-junction splinters (never uniform Voronoi pebbles).
 */
export class FragmentationField {
  constructor(options = {}) {
    this.macroPlateCount = options.macroPlateCount || 11;
    this.splinterCount = options.splinterCount || 6;
    this.plates = this._buildTectonicPlates();
  }

  _buildTectonicPlates() {
    // Hand-curated anisotropic tectonic nuclei (continental/oceanic macro plates)
    const macroSeeds = [
      { dir: [0.78, 0.42, 0.46], scale: [1.0, 1.45, 0.85], elev: 0.08, tilt: 0.14, overturn: false },
      { dir: [-0.82, 0.31, 0.48], scale: [1.35, 0.9, 1.1], elev: -0.07, tilt: 0.11, overturn: false },
      { dir: [0.15, 0.88, -0.45], scale: [1.4, 0.75, 1.2], elev: -0.02, tilt: 0.22, overturn: true },
      { dir: [-0.22, -0.84, 0.49], scale: [1.2, 0.85, 1.3], elev: -0.09, tilt: 0.16, overturn: false },
      { dir: [0.64, -0.52, -0.56], scale: [0.95, 1.3, 1.05], elev: 0.08, tilt: 0.19, overturn: false },
      { dir: [-0.62, -0.48, -0.62], scale: [1.15, 1.1, 0.85], elev: 0.08, tilt: 0.26, overturn: true },
      { dir: [0.05, 0.18, 0.98], scale: [1.5, 1.1, 0.8], elev: 0.05, tilt: 0.09, overturn: false },
      { dir: [-0.12, -0.14, -0.98], scale: [1.3, 1.25, 0.85], elev: -0.05, tilt: 0.15, overturn: false },
      { dir: [0.92, -0.28, -0.26], scale: [0.85, 1.5, 0.95], elev: 0.09, tilt: 0.21, overturn: false },
      { dir: [-0.94, -0.18, -0.28], scale: [0.9, 1.35, 1.1], elev: -0.08, tilt: 0.13, overturn: false },
      { dir: [0.34, -0.86, 0.38], scale: [1.2, 0.8, 1.25], elev: 0.09, tilt: 0.18, overturn: false },
    ];

    const plates = macroSeeds.map((seed, idx) => {
      const len = Math.hypot(...seed.dir) || 1;
      const cx = seed.dir[0] / len;
      const cy = seed.dir[1] / len;
      const cz = seed.dir[2] / len;

      // Tangent drift & tilt axis
      let tx = -cz, ty = 0.25 * (idx % 2 ? 1 : -1), tz = cx;
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen; ty /= tLen; tz /= tLen;

      return {
        id: idx,
        isSplinter: false,
        centroid: [cx, cy, cz],
        anisoScale: seed.scale,
        elevation: seed.elev,
        tiltAxis: [tx, ty, tz],
        tiltAngle: seed.overturn ? Math.PI * 0.62 : seed.tilt,
        driftVec: [
          (deterministicHash(idx * 3.1 + 1) - 0.5) * 0.07,
          (deterministicHash(idx * 3.1 + 2) - 0.5) * 0.07,
          (deterministicHash(idx * 3.1 + 3) - 0.5) * 0.07,
        ],
      };
    });

    // Secondary fault-junction splinters (smaller, deeper/tilted fragments along major rifts)
    const splinterDirs = [
      [0.42, 0.62, 0.66],
      [-0.48, 0.58, -0.65],
      [0.52, -0.68, 0.51],
      [-0.55, -0.52, 0.65],
      [0.02, 0.72, -0.69],
      [-0.36, 0.08, 0.93],
    ];
    splinterDirs.forEach((d, sIdx) => {
      const len = Math.hypot(...d) || 1;
      const id = plates.length;
      plates.push({
        id,
        isSplinter: true,
        centroid: [d[0] / len, d[1] / len, d[2] / len],
        anisoScale: [1.8, 0.75, 1.1],
        elevation: -0.11 + (sIdx % 2) * 0.19,
        tiltAxis: [d[1] / len, -d[0] / len, 0.15],
        tiltAngle: 0.35 + (sIdx % 3) * 0.22,
        driftVec: [
          (deterministicHash(id * 5.7 + 1) - 0.5) * 0.11,
          (deterministicHash(id * 5.7 + 2) - 0.5) * 0.11,
          (deterministicHash(id * 5.7 + 3) - 0.5) * 0.11,
        ],
      });
    });

    return plates;
  }

  /**
   * Domain-warped tectonic stress coordinate to produce organic geological fault lines.
   */
  _warpedDir(x, y, z) {
    const w1 = 0.09 * Math.sin(2.4 * x + 1.7 * y - 1.3 * z);
    const w2 = 0.08 * Math.cos(2.1 * y - 2.7 * z + 1.4 * x);
    const w3 = 0.08 * Math.sin(2.6 * z + 1.5 * x - 1.9 * y);
    const wx = x + w1;
    const wy = y + w2;
    const wz = z + w3;
    const l = Math.hypot(wx, wy, wz) || 1;
    return [wx / l, wy / l, wz / l];
  }

  classifyPoint(ux, uy, uz) {
    const [wx, wy, wz] = this._warpedDir(ux, uy, uz);
    let bestId = 0;
    let bestScore = Infinity;

    for (let i = 0; i < this.plates.length; i++) {
      const p = this.plates[i];
      const dx = wx - p.centroid[0];
      const dy = wy - p.centroid[1];
      const dz = wz - p.centroid[2];
      // Anisotropic stress metric; splinters only capture narrow fault-junction zones
      const sx = dx * p.anisoScale[0];
      const sy = dy * p.anisoScale[1];
      const sz = dz * p.anisoScale[2];
      let d2 = sx * sx + sy * sy + sz * sz;
      if (p.isSplinter) {
        d2 = d2 * 2.75 + 0.18;
      }
      if (d2 < bestScore) {
        bestScore = d2;
        bestId = i;
      }
    }
    return bestId;
  }
}

const EVERSION_VERT_GLSL3 = /* glsl */ `
uniform float uRadius;
uniform float uTime;

attribute vec3 aSphereDir;
attribute float aSelfIntersect;

out vec3 vSphereDir;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out float vSelfIntersect;

void main() {
  vSphereDir = normalize(aSphereDir);
  vSelfIntersect = aSelfIntersect;

  vec3 pos = position * uRadius;
  vec4 worldPos = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const EVERSION_FRAG_GLSL3 = /* glsl */ `
precision highp float;

uniform sampler2D uAlbedoMap;
uniform sampler2D uHeightMap;
uniform float uHasTextures;
uniform mat3 uMirrorMatrix;
uniform float uMirrorWeight;
uniform float uEversionT;
uniform float uOpacity;
uniform float uFractureFade;
uniform vec3 uSunDir;

in vec3 vSphereDir;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in float vSelfIntersect;

out vec4 fragColor;

const float PI = 3.141592653589793;

vec2 dirToEquirect(vec3 d) {
  vec3 n = normalize(d);
  float u = atan(n.z, n.x) / (2.0 * PI) + 0.5;
  float v = asin(clamp(n.y, -1.0, 1.0)) / PI + 0.5;
  return vec2(u, v);
}

// Seam-free equirectangular sampling via analytical gradient clamping across atan wrap
vec4 sampleEquirectSeamFree(sampler2D tex, vec3 dir) {
  vec2 uv = dirToEquirect(dir);
  vec2 ddx = dFdx(uv);
  vec2 ddy = dFdy(uv);
  if (abs(ddx.x) > 0.5) ddx.x -= sign(ddx.x);
  if (abs(ddy.x) > 0.5) ddy.x -= sign(ddy.x);
  return textureGrad(tex, uv, ddx, ddy);
}

// Procedural fallback coastline field when no external 4K map is provided
float proceduralContinent(vec3 d) {
  float f = sin(d.x * 3.1 + cos(d.y * 2.7)) * 0.45
          + cos(d.z * 3.8 - sin(d.x * 2.2)) * 0.35
          + sin((d.x + d.y - d.z) * 5.2) * 0.20;
  return smoothstep(0.06, 0.22, f);
}

void main() {
  vec3 dirOrig = normalize(vSphereDir);
  // 3D reflection matrix M = I - 2 n n^T applied strictly in 3D space before UV lookup
  vec3 dirMirrored = normalize(uMirrorMatrix * dirOrig);

  vec4 albOrig;
  vec4 albMirr;
  float hOrig;
  float hMirr;

  if (uHasTextures > 0.5) {
    albOrig = sampleEquirectSeamFree(uAlbedoMap, dirOrig);
    albMirr = sampleEquirectSeamFree(uAlbedoMap, dirMirrored);
    hOrig = sampleEquirectSeamFree(uHeightMap, dirOrig).r;
    hMirr = sampleEquirectSeamFree(uHeightMap, dirMirrored).r;
  } else {
    float c0 = proceduralContinent(dirOrig);
    float c1 = proceduralContinent(dirMirrored);
    albOrig = vec4(mix(vec3(0.05, 0.08, 0.14), vec3(0.32, 0.36, 0.42), c0), 1.0);
    albMirr = vec4(mix(vec3(0.05, 0.08, 0.14), vec3(0.32, 0.36, 0.42), c1), 1.0);
    hOrig = c0 * 0.65 + 0.2;
    hMirr = c1 * 0.65 + 0.2;
  }

  vec3 rawAlbedo = mix(albOrig.rgb, albMirr.rgb, uMirrorWeight);
  float heightVal = mix(hOrig, hMirr, uMirrorWeight);

  // Coastline / land-vs-ocean contrast detection for crisp mirrored geography
  float lum = dot(rawAlbedo, vec3(0.299, 0.587, 0.114));
  float blueExcess = rawAlbedo.b - 0.5 * (rawAlbedo.r + rawAlbedo.g);
  float isLand = max(smoothstep(0.47, 0.52, heightVal), smoothstep(0.03, -0.04, blueExcess) * smoothstep(0.12, 0.30, lum));

  // Cold obsidian, ash basalt, and dried ink-wash palette (zero muddy yellow/brown)
  vec3 obsidianAbyss = vec3(0.035, 0.048, 0.075);
  vec3 deepInkSea = vec3(0.072, 0.095, 0.138);
  vec3 ashBasalt = vec3(0.215, 0.240, 0.278);
  vec3 paleSlate = vec3(0.440, 0.480, 0.530);
  vec3 driedInkShore = vec3(0.660, 0.700, 0.755);

  vec3 oceanCol = mix(obsidianAbyss, deepInkSea, smoothstep(0.10, 0.48, heightVal));
  vec3 landCol = mix(ashBasalt, paleSlate, smoothstep(0.48, 0.88, heightVal * 0.85 + lum * 0.35));
  float shoreEdge = smoothstep(0.20, 0.50, isLand) * (1.0 - smoothstep(0.50, 0.85, isLand));
  vec3 surfaceCol = mix(oceanCol, landCol, isLand);
  surfaceCol = mix(surfaceCol, driedInkShore, shoreEdge * 0.82);

  // Keep the real 4K plate readable through the ink-wash grade. Sampling the albedo purely for a
  // luminance/coast mask turned the whole world into flat grey plaster: the continent silhouettes
  // survived but every desert, forest and basalt field collapsed to the same value. The grade now
  // re-tints the actual albedo (desaturate toward cold slate, lift blue) and blends it over the
  // palette, so the mirrored coastlines stay identifiable while the cold Lyg key is preserved.
  vec3 coldGrade = mix(vec3(lum), rawAlbedo, 0.78) * vec3(0.88, 0.94, 1.06);
  surfaceCol = mix(surfaceCol, coldGrade, 0.72 * uHasTextures);

  // Subtle lighting with front/back orientation cue during eversion
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);

  float ndotl = max(dot(N, L), 0.0);
  float fillLight = 0.22 + 0.16 * max(dot(N, normalize(vec3(-0.6, 0.4, -0.5))), 0.0);
  float spec = pow(max(dot(N, H), 0.0), mix(38.0, 14.0, isLand)) * mix(0.28, 0.08, isLand);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);

  // Inner face during eversion gets a cool deep-indigo / slate undertone
  vec3 faceTint = gl_FrontFacing ? vec3(1.0) : vec3(0.76, 0.82, 0.94);
  vec3 lit = surfaceCol * faceTint * (fillLight + 0.95 * ndotl) + vec3(0.55, 0.64, 0.78) * spec;

  // Cold obsidian rim glow
  lit += vec3(0.24, 0.30, 0.42) * fresnel * 0.42;

  // Real-geometry self-intersection optical shimmer (restrained dark-gold / crimson)
  float eversionActivity = sin(clamp(uEversionT, 0.0, 1.0) * PI);
  float intersectGlow = smoothstep(0.20, 0.95, vSelfIntersect) * eversionActivity;
  vec3 darkGold = vec3(0.68, 0.44, 0.16);
  vec3 deepCrimson = vec3(0.52, 0.14, 0.16);
  vec3 intersectCol = mix(deepCrimson, darkGold, smoothstep(0.45, 0.95, vSelfIntersect));
  lit += intersectCol * intersectGlow * 0.76;

  float alpha = uOpacity * (1.0 - uFractureFade);
  if (alpha < 0.005) discard;
  fragColor = vec4(lit, alpha);
}
`;

const PLATE_VERT_GLSL3 = /* glsl */ `
attribute vec3 aSphereDir;
attribute float aIsCliff;

out vec3 vSphereDir;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out float vIsCliff;

void main() {
  vSphereDir = normalize(aSphereDir);
  vIsCliff = aIsCliff;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const PLATE_FRAG_GLSL3 = /* glsl */ `
precision highp float;

uniform sampler2D uAlbedoMap;
uniform sampler2D uHeightMap;
uniform float uHasTextures;
uniform mat3 uMirrorMatrix;
uniform float uMirrorWeight;
uniform float uOpacity;
uniform vec3 uSunDir;

in vec3 vSphereDir;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in float vIsCliff;

out vec4 fragColor;

const float PI = 3.141592653589793;

vec2 dirToEquirect(vec3 d) {
  vec3 n = normalize(d);
  float u = atan(n.z, n.x) / (2.0 * PI) + 0.5;
  float v = asin(clamp(n.y, -1.0, 1.0)) / PI + 0.5;
  return vec2(u, v);
}

vec4 sampleEquirectSeamFree(sampler2D tex, vec3 dir) {
  vec2 uv = dirToEquirect(dir);
  vec2 ddx = dFdx(uv);
  vec2 ddy = dFdy(uv);
  if (abs(ddx.x) > 0.5) ddx.x -= sign(ddx.x);
  if (abs(ddy.x) > 0.5) ddy.x -= sign(ddy.x);
  return textureGrad(tex, uv, ddx, ddy);
}

void main() {
  vec3 dirOrig = normalize(vSphereDir);
  vec3 dirMirrored = normalize(uMirrorMatrix * dirOrig);

  vec4 alb = uHasTextures > 0.5
    ? mix(sampleEquirectSeamFree(uAlbedoMap, dirOrig), sampleEquirectSeamFree(uAlbedoMap, dirMirrored), uMirrorWeight)
    : vec4(0.18, 0.21, 0.25, 1.0);
  float h = uHasTextures > 0.5
    ? mix(sampleEquirectSeamFree(uHeightMap, dirOrig).r, sampleEquirectSeamFree(uHeightMap, dirMirrored).r, uMirrorWeight)
    : 0.45;

  float lum = dot(alb.rgb, vec3(0.299, 0.587, 0.114));
  float blueExcess = alb.b - 0.5 * (alb.r + alb.g);
  float isLand = max(smoothstep(0.47, 0.52, h), smoothstep(0.03, -0.04, blueExcess) * smoothstep(0.12, 0.30, lum));

  vec3 obsidianAbyss = vec3(0.035, 0.048, 0.075);
  vec3 ashBasalt = vec3(0.215, 0.240, 0.278);
  vec3 paleSlate = vec3(0.440, 0.480, 0.530);
  vec3 driedInk = vec3(0.660, 0.700, 0.755);

  float shoreEdge = smoothstep(0.20, 0.50, isLand) * (1.0 - smoothstep(0.50, 0.85, isLand));
  vec3 topCol = mix(obsidianAbyss, mix(ashBasalt, paleSlate, smoothstep(0.48, 0.88, h)), isLand);
  topCol = mix(topCol, driedInk, shoreEdge * 0.82);

  // Same treatment as the eversion shell: keep the cold Lyg grade but let the real 4K plate show
  // through, otherwise every broken continent reads as flat grey cardboard regardless of what
  // terrain it was cut from.
  vec3 coldGrade = mix(vec3(lum), alb.rgb, 0.78) * vec3(0.88, 0.94, 1.06);
  topCol = mix(topCol, coldGrade, 0.72 * uHasTextures);

  // Fault cliff walls expose dark stratified obsidian-basalt crust with subtle edge catchlight
  vec3 cliffCol = vec3(0.105, 0.118, 0.145);
  vec3 baseCol = mix(topCol, cliffCol, vIsCliff);

  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);

  float ndotl = max(dot(N, L), 0.0);
  float fill = 0.20 + 0.15 * max(dot(N, normalize(vec3(-0.6, 0.4, -0.5))), 0.0);
  float spec = pow(max(dot(N, H), 0.0), 22.0) * mix(0.20, 0.06, vIsCliff);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);

  vec3 lit = baseCol * (fill + 0.95 * ndotl) + vec3(0.45, 0.52, 0.64) * spec;
  lit += vec3(0.18, 0.22, 0.32) * fresnel * (0.28 + 0.25 * vIsCliff);

  fragColor = vec4(lit, uOpacity);
}
`;

const VOID_CORE_VERT_GLSL3 = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const VOID_CORE_FRAG_GLSL3 = /* glsl */ `
precision highp float;
uniform float uOpacity;
in vec3 vWorldPos;
in vec3 vWorldNormal;
out vec4 fragColor;
void main() {
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 N = normalize(vWorldNormal);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  vec3 col = mix(vec3(0.008, 0.010, 0.018), vec3(0.045, 0.055, 0.085), rim * 0.65);
  fragColor = vec4(col, uOpacity);
}
`;

/**
 * Compute real-geometry self-intersection proximity across distinct sheets of S^2
 * using a fast 3D spatial hash grid.
 */
function updateSelfIntersectionAttribute(posArray, sphereDirs, outAttr, vertexCount, eversionT) {
  const act = Math.sin(Math.max(0, Math.min(1, eversionT)) * Math.PI);
  if (act < 0.05) {
    outAttr.fill(0);
    return;
  }

  const cellSize = 0.18;
  const invCell = 1.0 / cellSize;
  const buckets = new Map();

  for (let i = 0; i < vertexCount; i++) {
    const x = posArray[i * 3];
    const y = posArray[i * 3 + 1];
    const z = posArray[i * 3 + 2];
    const ix = Math.floor(x * invCell);
    const iy = Math.floor(y * invCell);
    const iz = Math.floor(z * invCell);
    const key = ((ix & 1023) << 20) | ((iy & 1023) << 10) | (iz & 1023);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(i);
  }

  const threshDist2 = 0.165 * 0.165;
  for (let i = 0; i < vertexCount; i++) {
    const x = posArray[i * 3];
    const y = posArray[i * 3 + 1];
    const z = posArray[i * 3 + 2];
    const ux = sphereDirs[i * 3];
    const uy = sphereDirs[i * 3 + 1];
    const uz = sphereDirs[i * 3 + 2];

    const ix = Math.floor(x * invCell);
    const iy = Math.floor(y * invCell);
    const iz = Math.floor(z * invCell);

    let minDist2 = threshDist2;
    let found = false;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const key = (((ix + dx) & 1023) << 20) | (((iy + dy) & 1023) << 10) | ((iz + dz) & 1023);
          const list = buckets.get(key);
          if (!list) continue;
          for (let k = 0; k < list.length; k++) {
            const j = list[k];
            if (j === i) continue;
            // Require distinct sheets on S^2 (geodesic separation > ~28 deg)
            const dotU = ux * sphereDirs[j * 3] + uy * sphereDirs[j * 3 + 1] + uz * sphereDirs[j * 3 + 2];
            if (dotU > 0.88) continue;

            const ddx = x - posArray[j * 3];
            const ddy = y - posArray[j * 3 + 1];
            const ddz = z - posArray[j * 3 + 2];
            const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
            if (d2 < minDist2) {
              minDist2 = d2;
              found = true;
            }
          }
        }
      }
    }

    outAttr[i] = found ? Math.max(0, 1.0 - Math.sqrt(minDist2) / 0.165) : 0.0;
  }
}

function buildPlateGeometries(THREE, fragField, radius) {
  const baseGeo = new THREE.IcosahedronGeometry(1.0, 5);
  const nonIdx = baseGeo.toNonIndexed();
  const posAttr = nonIdx.getAttribute("position");
  const triCount = Math.floor(posAttr.count / 3);

  // Classify each triangle by its centroid on S^2
  const plateTris = Array.from({ length: fragField.plates.length }, () => []);
  const triPlateId = new Int32Array(triCount);

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const cx = (posAttr.getX(i0) + posAttr.getX(i0 + 1) + posAttr.getX(i0 + 2)) / 3;
    const cy = (posAttr.getY(i0) + posAttr.getY(i0 + 1) + posAttr.getY(i0 + 2)) / 3;
    const cz = (posAttr.getZ(i0) + posAttr.getZ(i0 + 1) + posAttr.getZ(i0 + 2)) / 3;
    const len = Math.hypot(cx, cy, cz) || 1;
    const pid = fragField.classifyPoint(cx / len, cy / len, cz / len);
    triPlateId[t] = pid;
    plateTris[pid].push(t);
  }

  // Build spatial edge map to detect plate boundary edges for 3D cliff walls
  const quantKey = (x, y, z) =>
    `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`;
  const edgeMap = new Map();

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const verts = [
      [posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0)],
      [posAttr.getX(i0 + 1), posAttr.getY(i0 + 1), posAttr.getZ(i0 + 1)],
      [posAttr.getX(i0 + 2), posAttr.getY(i0 + 2), posAttr.getZ(i0 + 2)],
    ];
    for (let e = 0; e < 3; e++) {
      const a = verts[e];
      const b = verts[(e + 1) % 3];
      const ka = quantKey(a[0], a[1], a[2]);
      const kb = quantKey(b[0], b[1], b[2]);
      const eKey = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      let arr = edgeMap.get(eKey);
      if (!arr) {
        arr = [];
        edgeMap.set(eKey, arr);
      }
      arr.push({ t, a, b, pid: triPlateId[t] });
    }
  }

  // Smooth boundary vertices along each plate's perimeter to eliminate triangle sawtooth
  const boundaryVerts = new Map();
  for (const entries of edgeMap.values()) {
    if (entries.length === 2 && entries[0].pid !== entries[1].pid) {
      for (const side of entries) {
        const ka = quantKey(side.a[0], side.a[1], side.a[2]);
        const kb = quantKey(side.b[0], side.b[1], side.b[2]);
        if (!boundaryVerts.has(ka)) boundaryVerts.set(ka, { pos: side.a, neighbors: [] });
        if (!boundaryVerts.has(kb)) boundaryVerts.set(kb, { pos: side.b, neighbors: [] });
        boundaryVerts.get(ka).neighbors.push(side.b);
        boundaryVerts.get(kb).neighbors.push(side.a);
      }
    }
  }
  const smoothedPos = new Map();
  for (const [k, info] of boundaryVerts.entries()) {
    if (info.neighbors.length >= 2) {
      let sx = info.pos[0] * 0.4, sy = info.pos[1] * 0.4, sz = info.pos[2] * 0.4;
      const w = 0.6 / info.neighbors.length;
      for (const nb of info.neighbors) {
        sx += nb[0] * w; sy += nb[1] * w; sz += nb[2] * w;
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      smoothedPos.set(k, [sx / l, sy / l, sz / l]);
    }
  }
  const snapPos = (arr) => smoothedPos.get(quantKey(arr[0], arr[1], arr[2])) || arr;

  // Apply smoothed positions back to posAttr before building top faces & cliff walls
  for (let i = 0; i < posAttr.count; i++) {
    const p = snapPos([posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)]);
    posAttr.setXYZ(i, p[0], p[1], p[2]);
  }

  const plateBoundaryEdges = Array.from({ length: fragField.plates.length }, () => []);
  for (const entries of edgeMap.values()) {
    if (entries.length === 2 && entries[0].pid !== entries[1].pid) {
      plateBoundaryEdges[entries[0].pid].push([snapPos(entries[0].a), snapPos(entries[0].b)]);
      plateBoundaryEdges[entries[1].pid].push([snapPos(entries[1].a), snapPos(entries[1].b)]);
    }
  }

  const plateEntries = [];
  const cliffDepth = 0.16;

  for (let pid = 0; pid < fragField.plates.length; pid++) {
    const tris = plateTris[pid];
    if (tris.length === 0) continue;
    const bEdges = plateBoundaryEdges[pid];

    // Each base crust triangle is subdivided on the sphere before it becomes geometry. The raw
    // classification mesh gave every plate ~100 triangles, which renders as flat cardboard slabs
    // no matter how good the shading is: 4^2 sub-triangles per face keeps the plate reading as a
    // curved crust with real fault relief while staying well under 30k triangles total.
    const PLATE_SUBDIV = 2;
    const subPerTri = (1 << (PLATE_SUBDIV * 2));
    const vertCount = tris.length * subPerTri * 3 + bEdges.length * 6;
    const positions = new Float32Array(vertCount * 3);
    const sphereDirs = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const isCliff = new Float32Array(vertCount);

    let ptr = 0;
    const plate = fragField.plates[pid];
    const [cx, cy, cz] = plate.centroid;

    // Inverted sphere mapping at t=1: (ux, uy, -uz)
    const cxInv = cx, cyInv = cy, czInv = -cz;

    const pushVert = (px, py, pz, ux, uy, uz, nx, ny, nz, cliffFlag) => {
      positions[ptr * 3] = px;
      positions[ptr * 3 + 1] = py;
      positions[ptr * 3 + 2] = pz;
      sphereDirs[ptr * 3] = ux;
      sphereDirs[ptr * 3 + 1] = uy;
      sphereDirs[ptr * 3 + 2] = uz;
      normals[ptr * 3] = nx;
      normals[ptr * 3 + 1] = ny;
      normals[ptr * 3 + 2] = nz;
      isCliff[ptr] = cliffFlag;
      ptr++;
    };

    // Top crust triangles (evaluated at t=1 inverted state, centered around plate centroid)
    const norm3 = (x, y, z) => {
      const l = Math.hypot(x, y, z) || 1;
      return [x / l, y / l, z / l];
    };
    const midDir = (a, b) => norm3(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
    const emitTri = (a, b, c) => {
      const dirs = [a, b, c];
      for (let v = 0; v < 3; v++) {
        const [ux, uy, uz] = dirs[v];
        // At t=1, f_1(u) = (ux, uy, -uz), local coords relative to plate centroid
        const px = (ux - cxInv) * radius;
        const py = (uy - cyInv) * radius;
        const pz = (-uz - czInv) * radius;
        pushVert(px, py, pz, ux, uy, uz, ux, uy, -uz, 0.0);
      }
    };
    const subdivide = (a, b, c, level) => {
      if (level <= 0) {
        emitTri(a, b, c);
        return;
      }
      const ab = midDir(a, b);
      const bc = midDir(b, c);
      const ca = midDir(c, a);
      subdivide(a, ab, ca, level - 1);
      subdivide(ab, b, bc, level - 1);
      subdivide(ca, bc, c, level - 1);
      subdivide(ab, bc, ca, level - 1);
    };
    for (let k = 0; k < tris.length; k++) {
      const t = tris[k];
      const i0 = t * 3;
      const a = [posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0)];
      const b = [posAttr.getX(i0 + 1), posAttr.getY(i0 + 1), posAttr.getZ(i0 + 1)];
      const c = [posAttr.getX(i0 + 2), posAttr.getY(i0 + 2), posAttr.getZ(i0 + 2)];
      subdivide(a, b, c, PLATE_SUBDIV);
    }

    // Extruded fault cliff walls along plate perimeter
    for (let e = 0; e < bEdges.length; e++) {
      const [a, b] = bEdges[e];
      const ax = a[0], ay = a[1], az = a[2];
      const bx = b[0], by = b[1], bz = b[2];

      const aTop = [(ax - cxInv) * radius, (ay - cyInv) * radius, (-az - czInv) * radius];
      const bTop = [(bx - cxInv) * radius, (by - cyInv) * radius, (-bz - czInv) * radius];
      const rIn = radius * (1.0 - cliffDepth);
      const aBot = [ax * rIn - cxInv * radius, ay * rIn - cyInv * radius, -az * rIn - czInv * radius];
      const bBot = [bx * rIn - cxInv * radius, by * rIn - cyInv * radius, -bz * rIn - czInv * radius];

      // Cliff normal
      const ex = bTop[0] - aTop[0], ey = bTop[1] - aTop[1], ez = bTop[2] - aTop[2];
      const dx = aBot[0] - aTop[0], dy = aBot[1] - aTop[1], dz = aBot[2] - aTop[2];
      let nx = ey * dz - ez * dy;
      let ny = ez * dx - ex * dz;
      let nz = ex * dy - ey * dx;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen; ny /= nLen; nz /= nLen;

      pushVert(...aTop, ax, ay, az, nx, ny, nz, 1.0);
      pushVert(...bTop, bx, by, bz, nx, ny, nz, 1.0);
      pushVert(...bBot, bx, by, bz, nx, ny, nz, 1.0);

      pushVert(...aTop, ax, ay, az, nx, ny, nz, 1.0);
      pushVert(...bBot, bx, by, bz, nx, ny, nz, 1.0);
      pushVert(...aBot, ax, ay, az, nx, ny, nz, 1.0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("aSphereDir", new THREE.BufferAttribute(sphereDirs, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    geo.setAttribute("aIsCliff", new THREE.BufferAttribute(isCliff, 1));

    plateEntries.push({
      plate,
      geometry: geo,
      anchorInverted: new THREE.Vector3(cxInv * radius, cyInv * radius, czInv * radius),
      tiltAxisVec: new THREE.Vector3(...plate.tiltAxis).normalize(),
      driftVec: new THREE.Vector3(...plate.driftVec),
    });
  }

  baseGeo.dispose();
  nonIdx.dispose();
  return plateEntries;
}

/**
 * Create the Lyg Eversion & Fragmentation Shell plugin instance.
 */
export function createLygEversionShell(ctx, options = {}) {
  const { THREE } = ctx;
  const radius = Number(options.radius) || 2.0;
  const mirrorNormal = Array.isArray(options.mirrorNormal) ? options.mirrorNormal : [1, 0, 0];
  const sunDir = Array.isArray(options.sunDir) ? options.sunDir : [0.75, 0.55, 0.85];

  const root = new THREE.Group();
  root.name = "lyg_eversion_shell";

  const mirrorArr = computeMirrorMatrix(mirrorNormal);
  const mirrorMat3 = new THREE.Matrix3().fromArray(mirrorArr);

  // 1. Regular Eversion Mesh (high-res indexed icosphere -> zero pole distortion)
  const eversionGeo = new THREE.IcosahedronGeometry(1.0, 6);
  const posAttr = eversionGeo.getAttribute("position");
  const vertCount = posAttr.count;
  const sphereDirs = new Float32Array(posAttr.array);
  const selfIntersectArr = new Float32Array(vertCount);

  eversionGeo.setAttribute("aSphereDir", new THREE.BufferAttribute(sphereDirs, 3));
  eversionGeo.setAttribute("aSelfIntersect", new THREE.BufferAttribute(selfIntersectArr, 1));

  const sharedUniforms = {
    uAlbedoMap: { value: options.albedoTexture || null },
    uHeightMap: { value: options.heightTexture || null },
    uHasTextures: { value: options.albedoTexture ? 1.0 : 0.0 },
    uMirrorMatrix: { value: mirrorMat3 },
    uMirrorWeight: { value: 0.0 },
    uEversionT: { value: 0.0 },
    uOpacity: { value: 1.0 },
    uFractureFade: { value: 0.0 },
    uRadius: { value: radius },
    uTime: { value: 0.0 },
    uSunDir: { value: new THREE.Vector3(...sunDir).normalize() },
  };

  const eversionMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: sharedUniforms,
    vertexShader: EVERSION_VERT_GLSL3,
    fragmentShader: EVERSION_FRAG_GLSL3,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
  });

  const eversionMesh = new THREE.Mesh(eversionGeo, eversionMat);
  eversionMesh.name = "regular_eversion_surface";
  root.add(eversionMesh);

  // 2. Inner Dark Void Stratum Core (revealed in deep fault chasms during Stage D)
  const voidGeo = new THREE.IcosahedronGeometry(radius * 0.78, 3);
  const voidMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uOpacity: { value: 0.0 } },
    vertexShader: VOID_CORE_VERT_GLSL3,
    fragmentShader: VOID_CORE_FRAG_GLSL3,
    transparent: true,
    depthWrite: true,
  });
  const voidCoreMesh = new THREE.Mesh(voidGeo, voidMat);
  voidCoreMesh.name = "void_stratum_core";
  voidCoreMesh.visible = false;
  root.add(voidCoreMesh);

  // 3. Independent FragmentationField + Tectonic Plate Meshes
  const fragField = new FragmentationField(options.fragmentation || {});
  const plateEntries = buildPlateGeometries(THREE, fragField, radius);
  const plateMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uAlbedoMap: sharedUniforms.uAlbedoMap,
      uHeightMap: sharedUniforms.uHeightMap,
      uHasTextures: sharedUniforms.uHasTextures,
      uMirrorMatrix: sharedUniforms.uMirrorMatrix,
      uMirrorWeight: sharedUniforms.uMirrorWeight,
      uOpacity: { value: 1.0 },
      uSunDir: sharedUniforms.uSunDir,
    },
    vertexShader: PLATE_VERT_GLSL3,
    fragmentShader: PLATE_FRAG_GLSL3,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
  });

  const platesGroup = new THREE.Group();
  platesGroup.name = "fragmentation_plates_group";
  platesGroup.visible = false;
  root.add(platesGroup);

  const plateMeshes = plateEntries.map((entry, idx) => {
    const mesh = new THREE.Mesh(entry.geometry, plateMat);
    mesh.name = `tectonic_plate_${idx}`;
    mesh.position.copy(entry.anchorInverted);
    platesGroup.add(mesh);
    return { mesh, entry };
  });

  // Current state
  const state = computeLygStageParams(options.initialStage || "adjacent");
  let lastEversionT = -1;
  let elapsed = 0;

  const evalPos = [0, 0, 0];
  const pOut1 = [0, 0, 0], mOut1 = [0, 0, 0];
  const pOut2 = [0, 0, 0], mOut2 = [0, 0, 0];

  function updateEversionGeometry(t) {
    const posAttrLive = eversionGeo.getAttribute("position");
    const normAttrLive = eversionGeo.getAttribute("normal");
    const siAttrLive = eversionGeo.getAttribute("aSelfIntersect");
    const posArr = posAttrLive.array;
    const normArr = normAttrLive.array;
    const h = 1e-4;

    for (let i = 0; i < vertCount; i++) {
      const ux = sphereDirs[i * 3];
      const uy = sphereDirs[i * 3 + 1];
      const uz = sphereDirs[i * 3 + 2];

      evaluateRegularEversion(ux, uy, uz, t, evalPos);
      posArr[i * 3] = evalPos[0];
      posArr[i * 3 + 1] = evalPos[1];
      posArr[i * 3 + 2] = evalPos[2];

      // Smooth analytical tangent normal on S^2 (singularity-free at poles)
      let rx = 0, ry = 0, rz = 1;
      if (Math.abs(uz) > 0.9) { rx = 1; ry = 0; rz = 0; }
      let e1x = ry * uz - rz * uy;
      let e1y = rz * ux - rx * uz;
      let e1z = rx * uy - ry * ux;
      const e1L = Math.hypot(e1x, e1y, e1z) || 1;
      e1x /= e1L; e1y /= e1L; e1z /= e1L;

      const e2x = uy * e1z - uz * e1y;
      const e2y = uz * e1x - ux * e1z;
      const e2z = ux * e1y - uy * e1x;

      const nrm = (a, b, c) => {
        const l = Math.hypot(a, b, c) || 1;
        return [a / l, b / l, c / l];
      };
      const uP1 = nrm(ux + h * e1x, uy + h * e1y, uz + h * e1z);
      const uM1 = nrm(ux - h * e1x, uy - h * e1y, uz - h * e1z);
      const uP2 = nrm(ux + h * e2x, uy + h * e2y, uz + h * e2z);
      const uM2 = nrm(ux - h * e2x, uy - h * e2y, uz - h * e2z);

      evaluateRegularEversion(uP1[0], uP1[1], uP1[2], t, pOut1);
      evaluateRegularEversion(uM1[0], uM1[1], uM1[2], t, mOut1);
      evaluateRegularEversion(uP2[0], uP2[1], uP2[2], t, pOut2);
      evaluateRegularEversion(uM2[0], uM2[1], uM2[2], t, mOut2);

      const d1x = pOut1[0] - mOut1[0], d1y = pOut1[1] - mOut1[1], d1z = pOut1[2] - mOut1[2];
      const d2x = pOut2[0] - mOut2[0], d2y = pOut2[1] - mOut2[1], d2z = pOut2[2] - mOut2[2];

      let nx = d1y * d2z - d1z * d2y;
      let ny = d1z * d2x - d1x * d2z;
      let nz = d1x * d2y - d1y * d2x;
      const nL = Math.hypot(nx, ny, nz) || 1;
      normArr[i * 3] = nx / nL;
      normArr[i * 3 + 1] = ny / nL;
      normArr[i * 3 + 2] = nz / nL;
    }

    updateSelfIntersectionAttribute(posArr, sphereDirs, siAttrLive.array, vertCount, t);

    posAttrLive.needsUpdate = true;
    normAttrLive.needsUpdate = true;
    siAttrLive.needsUpdate = true;
    eversionGeo.computeBoundingSphere();
  }

  function applyState(nextParams, dt = 0) {
    elapsed += dt;
    if (nextParams !== undefined) {
      const resolved = computeLygStageParams(nextParams);
      state.eversionT = resolved.eversionT;
      state.mirrorWeight = resolved.mirrorWeight;
      state.fractureWeight = resolved.fractureWeight;
      state.fragmentDrift = resolved.fragmentDrift;
      state.adjacencyOpacity = resolved.adjacencyOpacity;
    }

    if (Math.abs(state.eversionT - lastEversionT) > 1e-4) {
      updateEversionGeometry(state.eversionT);
      lastEversionT = state.eversionT;
    }

    sharedUniforms.uEversionT.value = state.eversionT;
    sharedUniforms.uMirrorWeight.value = state.mirrorWeight;
    sharedUniforms.uOpacity.value = state.adjacencyOpacity;
    sharedUniforms.uTime.value = elapsed;

    const fw = state.fractureWeight;
    const fd = state.fragmentDrift;

    // Crossfade cleanly from smooth inverted sphere to fragmented plates when fw > 0
    const fadeOutSmooth = Math.min(1.0, fw * 3.0);
    sharedUniforms.uFractureFade.value = fadeOutSmooth;
    eversionMesh.visible = fadeOutSmooth < 0.995;

    const showPlates = fw > 0.005;
    platesGroup.visible = showPlates;
    voidCoreMesh.visible = showPlates;

    if (showPlates) {
      voidMat.uniforms.uOpacity.value = Math.min(1.0, fw * 1.4);
      const plateOpacity = Math.min(1.0, fw * 1.8) * state.adjacencyOpacity;
      plateMat.uniforms.uOpacity.value = plateOpacity;
      // While the plates are still crossfading in they must not write depth: a 16%-opaque plate
      // that owns the depth buffer erases the intact world behind it and reads as black cardboard.
      plateMat.depthWrite = plateOpacity > 0.92;

      // Near-static ancient cataclysmic drift (extremely slow micro-oscillation)
      const microBreath = Math.sin(elapsed * 0.25) * 0.008 * fd;

      for (let i = 0; i < plateMeshes.length; i++) {
        const { mesh, entry } = plateMeshes[i];
        const p = entry.plate;

        // Radial step + fault separation
        const radialOffset = (p.elevation * 0.72 * fw + (p.isSplinter ? -0.03 : 0.035) * fd + microBreath) * radius;
        const dir = entry.anchorInverted.clone().normalize();

        mesh.position
          .copy(entry.anchorInverted)
          .addScaledVector(dir, radialOffset)
          .addScaledVector(entry.driftVec, fd * radius * 0.45);

        mesh.quaternion.setFromAxisAngle(entry.tiltAxisVec, p.tiltAngle * fw * (0.65 + 0.35 * fd));
      }
    }
  }

  function setTextures(albedoTexture, heightTexture) {
    sharedUniforms.uAlbedoMap.value = albedoTexture || null;
    sharedUniforms.uHeightMap.value = heightTexture || null;
    sharedUniforms.uHasTextures.value = albedoTexture ? 1.0 : 0.0;
  }

  function dispose() {
    eversionGeo.dispose();
    eversionMat.dispose();
    voidGeo.dispose();
    voidMat.dispose();
    plateMat.dispose();
    plateMeshes.forEach(({ entry }) => entry.geometry.dispose());
  }

  // Initial evaluation
  applyState(state, 0);

  return {
    group: root,
    fragField,
    setState: (params) => applyState(params, 0),
    update: (dt, params) => applyState(params, dt),
    setTextures,
    getState: () => ({ ...state }),
    verifyImmersion: verifyRegularImmersion,
    dispose,
  };
}

/**
 * Convenience update helper matching Wave-2 integration conventions.
 */
export function updateLygEversionShell(shell, dt = 0, params = undefined) {
  if (!shell || typeof shell.update !== "function") return null;
  shell.update(dt, params);
  return shell.getState();
}
