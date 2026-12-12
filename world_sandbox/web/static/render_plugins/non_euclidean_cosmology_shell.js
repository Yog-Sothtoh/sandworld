/**
 * Non-Euclidean Cosmology Shell (v2.0 — Unified Cosmology Geometry Simulator)
 * Bound to cosmology_model.js: live SO(4) 4D rotation on Hopf fibrations, Dual-Atlas Conformal
 * Inversion, Parallel-Transport Holonomy reference light string, 4-layer recursive self-intersecting
 * Casson handles + directional-field singularities, and analytical geodesic caustics.
 * Standalone ES Module render plugin for WebGL2 / Three.js.
 *
 * Core Architectural Pillars:
 *  1. Eight 3D Stereographic Hopf Fibration Bundles (S³ ⊂ ℂ² → ℝ³) rendered as hairline
 *     watch-hairspring platinum/champagne-gold optical filaments with unbounded gravitational
 *     photon-ring halos (zero hard circular discs, zero figurative architecture).
 *  2. Central 3D Porous Copperplate Tension Membrane with real 3D gravity-tension funnel wells,
 *     liquid-mercury caustic interference & chromatic micro-shear, Conformal Spherical Inversion
 *     (p -> R² p / |p|²) with central obsidian photon-ring singularity, and smooth Gaussian
 *     Ink-Wash Rack Focus for mortal 360° vista development (zero Voronoi cracks).
 *  3. Hairline Platinum Diffraction Tower Strings with pinpoint optical cross-diffraction
 *     at each 3D funnel throat (zero diamonds/octahedra/crystals), plus Collapsed-State
 *     4D Exotic Smoothness / Casson-Handle topological knot micro-creases.
 *
 * Strictly generic topological & optical terminology; zero hardcoded domain names.
 */

import {
  createCosmologyModel,
  stepCosmologyModel,
} from './cosmology_model.js';

export const DEFAULT_PORTAL_METADATA = Object.freeze({
  archetypal_lens: {
    portal_skybox_360: '/assets/non_euclidean_portals/archetypal_lens_sky360.webp',
    parallax_portal_layers: ['/assets/non_euclidean_portals/archetypal_lens_fg1.webp'],
    relight_maps: {
      depth: '/assets/non_euclidean_portals/archetypal_lens_fg1_depth.webp',
      normal: '/assets/non_euclidean_portals/archetypal_lens_fg1_normal.webp',
    },
    parallaxStrength: 2.8,
  },
  liminal_twilight: {
    portal_skybox_360: '/assets/non_euclidean_portals/liminal_twilight_sky360.webp',
    parallax_portal_layers: ['/assets/non_euclidean_portals/liminal_twilight_fg1.webp'],
    relight_maps: {
      depth: '/assets/non_euclidean_portals/liminal_twilight_fg1_depth.webp',
      normal: '/assets/non_euclidean_portals/liminal_twilight_fg1_normal.webp',
    },
    parallaxStrength: 3.2,
  },
  recursive_archive: {
    portal_skybox_360: '/assets/non_euclidean_portals/recursive_archive_sky360.webp',
    parallax_portal_layers: ['/assets/non_euclidean_portals/recursive_archive_fg1.webp'],
    relight_maps: {
      depth: '/assets/non_euclidean_portals/recursive_archive_fg1_depth.webp',
      normal: '/assets/non_euclidean_portals/recursive_archive_fg1_normal.webp',
    },
    parallaxStrength: 3.4,
  },
  abstract_hyperbolic_manuscript: {
    portal_skybox_360: '/assets/non_euclidean_portals/abstract_hyperbolic_manuscript_sky360.webp',
    parallax_portal_layers: [],
    relight_maps: {},
  },
});

// 8 distinct 3D Hopf Fibration celestial manifolds (varied tilt, 4D phase, scale, precious-metal hue)
const HOPF_BUNDLE_LAYOUT = [
  { pos: [-22.5, 11.4, -9.5], scale: 4.13, rot: [0.58, 0.35, 0.22], phase4D: 0.22, speed4D: 0.14, twist: 1.0, coreTint: [0.96, 0.94, 0.88], outerTint: [0.82, 0.70, 0.48], yaw: 0.35, pitch: 0.12 },
  { pos: [22.0, 12.2, -10.5], scale: 3.94, rot: [-0.46, -0.62, 0.48], phase4D: 1.15, speed4D: -0.12, twist: 1.0, coreTint: [0.92, 0.95, 0.99], outerTint: [0.74, 0.80, 0.90], yaw: -0.65, pitch: -0.08 },
  { pos: [-27.8, -2.8, 5.2], scale: 3.70, rot: [0.86, 0.28, -0.52], phase4D: 2.15, speed4D: 0.16, twist: 1.0, coreTint: [0.96, 0.91, 0.82], outerTint: [0.80, 0.65, 0.42], yaw: 1.25, pitch: 0.18 },
  { pos: [27.2, -3.4, 5.8], scale: 3.77, rot: [-0.72, 0.74, 0.32], phase4D: 3.05, speed4D: -0.15, twist: 1.0, coreTint: [0.94, 0.93, 0.89], outerTint: [0.78, 0.72, 0.58], yaw: -1.45, pitch: -0.14 },
  { pos: [-11.5, 17.5, -20.0], scale: 3.62, rot: [0.34, -0.82, 0.64], phase4D: 3.90, speed4D: 0.11, twist: 1.0, coreTint: [0.90, 0.93, 0.98], outerTint: [0.70, 0.78, 0.88], yaw: 2.15, pitch: 0.10 },
  { pos: [12.5, 16.8, -19.5], scale: 3.70, rot: [-0.55, 0.48, -0.35], phase4D: 4.85, speed4D: -0.13, twist: 1.0, coreTint: [0.96, 0.92, 0.83], outerTint: [0.84, 0.68, 0.44], yaw: -2.35, pitch: 0.05 },
  { pos: [-17.2, -10.8, -13.5], scale: 3.45, rot: [0.70, -0.40, 0.72], phase4D: 5.50, speed4D: 0.15, twist: 1.0, coreTint: [0.95, 0.92, 0.86], outerTint: [0.78, 0.68, 0.52], yaw: 0.85, pitch: -0.20 },
  { pos: [17.6, -10.2, -13.0], scale: 3.51, rot: [-0.32, -0.66, -0.58], phase4D: 0.75, speed4D: -0.14, twist: 1.0, coreTint: [0.92, 0.95, 0.98], outerTint: [0.74, 0.80, 0.90], yaw: -0.95, pitch: 0.16 },
];

// 5 Reality-Tension Tower Diffraction Strings (piercing coordinates & funnel depth)
const TOWER_STRING_LAYOUT = [
  { x: 0.0, z: 0.0, height: 31.0, funnelDepth: 4.5, funnelWidth: 2.45, isPrime: true },
  { x: -7.4, z: -3.2, height: 18.5, funnelDepth: 2.7, funnelWidth: 1.90, isPrime: false },
  { x: 7.0, z: -4.4, height: 17.6, funnelDepth: 2.5, funnelWidth: 1.82, isPrime: false },
  { x: -4.8, z: 6.8, height: 17.2, funnelDepth: 2.6, funnelWidth: 1.82, isPrime: false },
  { x: 6.4, z: 5.6, height: 18.0, funnelDepth: 2.6, funnelWidth: 1.85, isPrime: false },
];

function resolveAssetUrl(baseUrl, path) {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  const cleanBase = (baseUrl || '').replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
}

function createFallbackTexture(THREE, r, g, b, a = 255) {
  const data = new Uint8Array([r, g, b, a]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function loadPortalPackTextures(THREE, loader, packMeta, assetBaseUrl) {
  const skyFallback = createFallbackTexture(THREE, 4, 6, 10, 255);
  const fgFallback = createFallbackTexture(THREE, 0, 0, 0, 0);
  const depthFallback = createFallbackTexture(THREE, 128, 128, 128, 255);
  const normalFallback = createFallbackTexture(THREE, 128, 128, 255, 255);

  const pack = {
    sky: skyFallback,
    fg: fgFallback,
    depth: depthFallback,
    normal: normalFallback,
    loaded: { sky: false, fg: false, depth: false, normal: false },
    promises: [],
  };

  const loadOne = (key, url, opts = {}) => {
    if (!url) return;
    const fullUrl = resolveAssetUrl(assetBaseUrl, url);
    const p = new Promise((resolve) => {
      loader.load(
        fullUrl,
        (tex) => {
          tex.wrapS = opts.wrapS ?? THREE.ClampToEdgeWrapping;
          tex.wrapT = opts.wrapT ?? THREE.ClampToEdgeWrapping;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.generateMipmaps = true;
          tex.needsUpdate = true;
          pack[key] = tex;
          pack.loaded[key] = true;
          resolve(tex);
        },
        undefined,
        () => resolve(null)
      );
    });
    pack.promises.push(p);
  };

  loadOne('sky', packMeta.portal_skybox_360, {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  const fgUrl = Array.isArray(packMeta.parallax_portal_layers)
    ? packMeta.parallax_portal_layers[0]
    : packMeta.parallax_portal_layers;
  if (fgUrl) loadOne('fg', fgUrl);
  if (packMeta.relight_maps?.depth) loadOne('depth', packMeta.relight_maps.depth);
  if (packMeta.relight_maps?.normal) loadOne('normal', packMeta.relight_maps.normal);

  return pack;
}

/* ============================================================================
 * 1. Deep Obsidian Abyssal Backdrop (#020306, 75–80%+ pure negative space)
 * ============================================================================ */

const ABYSS_BACKDROP_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ABYSS_BACKDROP_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vDir;
  uniform sampler2D uManuscriptTex;
  uniform float uTime;
  uniform float uAbstraction;
  uniform float uInversionFactor;
  uniform float uEdgeOn;
  uniform vec3 uPrimaryLightDir;

  const float PI = 3.14159265359;
  const float TAU = 6.28318530718;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float starLayer(vec3 dir, float scale, float threshold) {
    vec3 g = floor(dir * scale);
    vec3 f = fract(dir * scale) - 0.5;
    float rnd = hash31(g);
    if (rnd < threshold) return 0.0;
    vec3 jitter = vec3(hash31(g + 1.7), hash31(g + 3.1), hash31(g + 5.9)) - 0.5;
    float d = length(f - jitter * 0.56);
    float twinkle = 0.85 + 0.15 * sin(uTime * (0.9 + rnd * 1.8) + rnd * 40.0);
    float core = exp(-d * d * 155.0);
    float halo = exp(-d * 20.0) * 0.08;
    return (core + halo) * twinkle * smoothstep(threshold, 1.0, rnd);
  }

  vec2 dirToEquirect(vec3 d) {
    vec3 n = normalize(d);
    return vec2(atan(n.z, n.x) / TAU + 0.5, asin(clamp(n.y, -1.0, 1.0)) / PI + 0.5);
  }

  void main() {
    vec3 d = normalize(vDir);

    // Pure deep obsidian void (#020306 to #05070d)
    float elev = abs(d.y);
    vec3 abyss = mix(vec3(0.008, 0.010, 0.017), vec3(0.003, 0.004, 0.008), smoothstep(0.0, 0.82, elev));

    // Pinpoint astronomical starlight
    float s1 = starLayer(d, 82.0, 0.974);
    float s2 = starLayer(d, 164.0, 0.989) * 0.55;
    float s3 = starLayer(d, 44.0, 0.992) * 1.15;
    vec3 starColor = vec3(0.95, 0.93, 0.88) * s1 + vec3(0.84, 0.89, 0.96) * s2 + vec3(0.90, 0.81, 0.64) * s3;

    // Restrained primary astronomical star
    float sunDot = max(dot(d, normalize(uPrimaryLightDir)), 0.0);
    float sunCore = pow(sunDot, 2600.0) * 1.9;
    float sunCorona = pow(sunDot, 180.0) * 0.18;
    vec3 sunCol = vec3(0.98, 0.95, 0.88) * sunCore + vec3(0.82, 0.72, 0.52) * sunCorona;

    // Ultra-subtle museum star-chart engraving stratum (keeps 80% pure obsidian void)
    vec2 eqUv = dirToEquirect(d);
    vec3 msSample = texture2D(uManuscriptTex, eqUv).rgb;
    float msLum = dot(msSample, vec3(0.299, 0.587, 0.114));
    float msWeight = (0.048 * uAbstraction + 0.068 * uInversionFactor) * (1.0 - uEdgeOn * 0.95);
    vec3 msColor = mix(vec3(0.84, 0.82, 0.77), vec3(0.76, 0.65, 0.45), 0.32) * smoothstep(0.08, 0.68, msLum) * msWeight;

    float starVis = mix(1.0, 0.42, uEdgeOn);
    vec3 col = abyss + (starColor + sunCol) * starVis + msColor;

    gl_FragColor = vec4(col, 1.0);
  }
`;

/* ============================================================================
 * 2. True 3D Stereographic Hopf Fibration (S³ ⊂ ℂ² → ℝ³) Hairline Silk Filaments
 * ============================================================================ */

const HOPF_FIBER_VERT = /* glsl */ `
  attribute float aW;
  attribute vec3 aFiberMeta; // (etaNorm, phiNorm, xiNorm)
  attribute float aLinkRole; // 0 = normal, 1 = Link A (gold), 2 = Link B (platinum-cyan)

  uniform float uTime;
  uniform float uPhase4D;
  uniform float uSpeed4D;
  uniform float uAbstraction;
  uniform float uEdgeOn;
  uniform mat4 uSO4;

  varying float vEtaNorm;
  varying float vXiNorm;
  varying float vDepthCue;
  varying float vEdgeFade;
  varying float vLinkRole;

  void main() {
    vEtaNorm = aFiberMeta.x;
    vXiNorm = aFiberMeta.z;
    vLinkRole = aLinkRole;

    // Intrinsic 4D iso-rotation in (y, w) plane of S³, then live Q ∈ SO(4) rotation on S³ ⊂ ℝ⁴
    float ang = uPhase4D + uTime * uSpeed4D;
    float c = cos(ang);
    float s = sin(ang);

    vec4 q = vec4(position.x, position.y, position.z, aW);
    vec4 qIso = vec4(
      q.x,
      q.y * c - q.w * s,
      q.z,
      q.y * s + q.w * c
    );
    vec4 r4 = uSO4 * qIso;
    r4 = normalize(r4);

    // True stereographic projection S³ -> ℝ³ allowing wide sweeping outer Villarceau arcs
    float denom = max(1.08 - 0.88 * r4.w, 0.25);
    vec3 p3 = r4.xyz / denom;

    // Graceful outer attenuation so extreme stereographic arcs dissolve like spun platinum silk
    float rad3 = length(p3);
    vEdgeFade = exp(-rad3 * rad3 * 0.14);
    p3 *= 0.78;

    // Edge-on collapse
    p3.y *= mix(1.0, 0.04, uEdgeOn);

    vec4 worldPos = modelMatrix * vec4(p3, 1.0);
    vec4 mvPos = viewMatrix * worldPos;
    vDepthCue = clamp(1.0 - (-mvPos.z - 6.0) / 56.0, 0.28, 1.0);

    gl_Position = projectionMatrix * mvPos;
  }
`;

const HOPF_FIBER_FRAG = /* glsl */ `
  precision highp float;
  varying float vEtaNorm;
  varying float vXiNorm;
  varying float vDepthCue;
  varying float vEdgeFade;
  varying float vLinkRole;

  uniform float uTime;
  uniform float uAbstraction;
  uniform float uInversionFactor;
  uniform float uEdgeOn;
  uniform vec3 uCoreTint;
  uniform vec3 uOuterTint;

  void main() {
    if (uEdgeOn > 0.95) discard;

    // Travelling anisotropic metallic sheen + specular glint along each closed S^1 Hopf fiber
    float phaseWave = vXiNorm * 6.2831853 * 2.0 - uTime * 1.15 + vEtaNorm * 4.5;
    float travel = 0.58 + 0.42 * sin(phaseWave);
    float specGlint = pow(0.5 + 0.5 * sin(phaseWave * 1.5 + 0.8), 5.0);

    // 3-stop high-dimensional astrolabe metallic gradient: burnished champagne-gold -> electrum-ivory -> sterling platinum-blue
    vec3 warmGold = mix(uCoreTint, vec3(0.96, 0.81, 0.50), 0.52);
    vec3 electrumIvory = vec3(0.93, 0.91, 0.85);
    vec3 sterlingBlue = mix(uOuterTint, vec3(0.60, 0.78, 0.96), 0.55);
    vec3 midMetal = mix(warmGold, electrumIvory, smoothstep(0.0, 0.48, vEtaNorm));
    vec3 fiberCol = mix(midMetal, sterlingBlue, smoothstep(0.42, 1.0, vEtaNorm));

    // Luminous core thickness sensation + smooth perspective atmospheric softening
    float coreGlow = exp(-vEtaNorm * 2.3) * 0.34;
    float depthSoft = pow(clamp(vDepthCue, 0.0, 1.0), 1.32) * smoothstep(0.04, 0.68, vEdgeFade);
    float innerAir = mix(0.84, 0.44, vEtaNorm);
    float lum = (0.44 + 0.50 * travel + specGlint * 0.42 + coreGlow) * depthSoft * innerAir;
    float alpha = lum * mix(0.30, 0.78, smoothstep(0.15, 0.90, uAbstraction));
    alpha *= (1.0 - uInversionFactor * 0.40);
    alpha *= smoothstep(0.92, 0.12, uEdgeOn);

    // Highlight two topologically interlocked S^1 Hopf Links as jeweled brass & celestial platinum rings
    if (vLinkRole > 0.5) {
      vec3 linkA = mix(vec3(0.96, 0.76, 0.38), vec3(1.0, 0.92, 0.68), specGlint);
      vec3 linkB = mix(vec3(0.62, 0.86, 0.98), vec3(0.88, 0.97, 1.0), specGlint);
      fiberCol = vLinkRole < 1.5 ? linkA : linkB;
      float linkPulse = 0.80 + 0.20 * sin(vXiNorm * 6.2831853 * 3.0 - uTime * 2.2);
      alpha = max(alpha, 0.88 * depthSoft * linkPulse * smoothstep(0.92, 0.12, uEdgeOn));
      travel = 1.18 + specGlint * 0.35;
    } else {
      fiberCol += vec3(1.0, 0.95, 0.84) * (specGlint * 0.24 + coreGlow * 0.18);
    }

    if (alpha < 0.008) discard;
    gl_FragColor = vec4(fiberCol * (0.94 + 0.34 * travel), clamp(alpha, 0.0, 0.95));
  }
`;

/**
 * Builds a genuine 3D Stereographic Hopf Fibration BufferGeometry (60 interlocking rings, 72 segs each)
 */
function buildHopfFibrationGeometry(THREE, twistScale = 1.0) {
  const torusLevels = [
    { eta: 0.18, count: 8 },
    { eta: 0.42, count: 12 },
    { eta: 0.68, count: 14 },
    { eta: 0.98, count: 14 },
    { eta: 1.28, count: 12 },
  ];
  const segs = 72;
  let totalVerts = 0;
  for (const lv of torusLevels) totalVerts += lv.count * segs * 2;

  const positions = new Float32Array(totalVerts * 3);
  const wArr = new Float32Array(totalVerts);
  const metaArr = new Float32Array(totalVerts * 3);
  const linkRoleArr = new Float32Array(totalVerts);

  let vi = 0;
  for (let li = 0; li < torusLevels.length; li++) {
    const { eta, count } = torusLevels[li];
    const etaNorm = li / (torusLevels.length - 1);
    const cosE = Math.cos(eta);
    const sinE = Math.sin(eta);

    for (let fi = 0; fi < count; fi++) {
      const phi = (fi / count) * Math.PI * 2.0 + li * 0.27;
      const phiNorm = fi / count;

      for (let si = 0; si < segs; si++) {
        for (let end = 0; end < 2; end++) {
          const xiNorm = ((si + end) % segs) / segs;
          const xi = xiNorm * Math.PI * 2.0;

          // Exact Hopf map preimage on S³ ⊂ ℂ²:
          // z1 = cos(eta) * exp(i * (xi + phi * 0.5))
          // z2 = sin(eta) * exp(i * (xi - phi * 0.5))
          const a1 = xi + phi * 0.5 * twistScale;
          const a2 = xi - phi * 0.5 * twistScale;

          const x1 = cosE * Math.cos(a1);
          const x2 = cosE * Math.sin(a1);
          const x3 = sinE * Math.cos(a2);
          const x4 = sinE * Math.sin(a2);

          positions[vi * 3 + 0] = x1;
          positions[vi * 3 + 1] = x2;
          positions[vi * 3 + 2] = x3;
          wArr[vi] = x4;

          metaArr[vi * 3 + 0] = etaNorm;
          metaArr[vi * 3 + 1] = phiNorm;
          metaArr[vi * 3 + 2] = xiNorm;
          linkRoleArr[vi] = (li === 1 && fi === 0) ? 1.0 : ((li === 3 && fi === 7) ? 2.0 : 0.0);
          vi++;
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aW', new THREE.BufferAttribute(wArr, 1));
  geo.setAttribute('aFiberMeta', new THREE.BufferAttribute(metaArr, 3));
  geo.setAttribute('aLinkRole', new THREE.BufferAttribute(linkRoleArr, 1));
  return geo;
}

/* ============================================================================
 * 1b. Camera-facing ribbon geometry for the same fibers.
 *
 * `THREE.LineSegments` is always one device pixel wide on WebGL (lineWidth is ignored by
 * ANGLE/D3D11), so the whole fibration rendered as 1px hairlines - exactly the "oscilloscope
 * trace" look the visual brief forbids. The ribbon emits two triangles per fiber segment and
 * carries the neighbouring curve points, so the vertex shader can expand it perpendicular to
 * the screen-space tangent and give every fiber real, perspective-correct width.
 * ========================================================================== */

const HOPF_TORUS_LEVELS = [
  { eta: 0.18, count: 8 },
  { eta: 0.42, count: 12 },
  { eta: 0.68, count: 14 },
  { eta: 0.98, count: 14 },
  { eta: 1.28, count: 12 },
];

function hopfFiberPoint(li, fi, si, segs, twistScale) {
  const { eta, count } = HOPF_TORUS_LEVELS[li];
  const etaNorm = li / (HOPF_TORUS_LEVELS.length - 1);
  const cosE = Math.cos(eta);
  const sinE = Math.sin(eta);
  const phi = (fi / count) * Math.PI * 2.0 + li * 0.27;
  const xiNorm = (((si % segs) + segs) % segs) / segs;
  const xi = xiNorm * Math.PI * 2.0;
  const a1 = xi + phi * 0.5 * twistScale;
  const a2 = xi - phi * 0.5 * twistScale;
  return {
    x: cosE * Math.cos(a1),
    y: cosE * Math.sin(a1),
    z: sinE * Math.cos(a2),
    w: sinE * Math.sin(a2),
    etaNorm,
    phiNorm: fi / count,
    xiNorm,
    linkRole: (li === 1 && fi === 0) ? 1.0 : ((li === 3 && fi === 7) ? 2.0 : 0.0),
  };
}

function buildHopfRibbonGeometry(THREE, twistScale = 1.0) {
  const segs = 72;
  let fiberCount = 0;
  for (const lv of HOPF_TORUS_LEVELS) fiberCount += lv.count;

  const vertCount = fiberCount * segs * 4;
  const indexCount = fiberCount * segs * 6;
  const positions = new Float32Array(vertCount * 3);
  const wArr = new Float32Array(vertCount);
  const metaArr = new Float32Array(vertCount * 3);
  const linkRoleArr = new Float32Array(vertCount);
  const prevArr = new Float32Array(vertCount * 3);
  const prevWArr = new Float32Array(vertCount);
  const nextArr = new Float32Array(vertCount * 3);
  const nextWArr = new Float32Array(vertCount);
  const sideArr = new Float32Array(vertCount);
  const indices = vertCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);

  let vi = 0;
  let ii = 0;
  const ring = new Array(segs);

  const pushVert = (p, prev, next, side) => {
    positions[vi * 3] = p.x;
    positions[vi * 3 + 1] = p.y;
    positions[vi * 3 + 2] = p.z;
    wArr[vi] = p.w;
    metaArr[vi * 3] = p.etaNorm;
    metaArr[vi * 3 + 1] = p.phiNorm;
    metaArr[vi * 3 + 2] = p.xiNorm;
    linkRoleArr[vi] = p.linkRole;
    prevArr[vi * 3] = prev.x;
    prevArr[vi * 3 + 1] = prev.y;
    prevArr[vi * 3 + 2] = prev.z;
    prevWArr[vi] = prev.w;
    nextArr[vi * 3] = next.x;
    nextArr[vi * 3 + 1] = next.y;
    nextArr[vi * 3 + 2] = next.z;
    nextWArr[vi] = next.w;
    sideArr[vi] = side;
    vi++;
  };

  for (let li = 0; li < HOPF_TORUS_LEVELS.length; li++) {
    const { count } = HOPF_TORUS_LEVELS[li];
    for (let fi = 0; fi < count; fi++) {
      for (let si = 0; si < segs; si++) ring[si] = hopfFiberPoint(li, fi, si, segs, twistScale);
      for (let si = 0; si < segs; si++) {
        const p0 = ring[si];
        const p1 = ring[(si + 1) % segs];
        const prev0 = ring[(si - 1 + segs) % segs];
        const next0 = ring[(si + 1) % segs];
        const prev1 = ring[si];
        const next1 = ring[(si + 2) % segs];
        const base = vi;
        pushVert(p0, prev0, next0, -1.0);
        pushVert(p0, prev0, next0, 1.0);
        pushVert(p1, prev1, next1, -1.0);
        pushVert(p1, prev1, next1, 1.0);
        indices[ii++] = base;
        indices[ii++] = base + 1;
        indices[ii++] = base + 2;
        indices[ii++] = base + 1;
        indices[ii++] = base + 3;
        indices[ii++] = base + 2;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aW', new THREE.BufferAttribute(wArr, 1));
  geo.setAttribute('aFiberMeta', new THREE.BufferAttribute(metaArr, 3));
  geo.setAttribute('aLinkRole', new THREE.BufferAttribute(linkRoleArr, 1));
  geo.setAttribute('aPrev', new THREE.BufferAttribute(prevArr, 3));
  geo.setAttribute('aPrevW', new THREE.BufferAttribute(prevWArr, 1));
  geo.setAttribute('aNext', new THREE.BufferAttribute(nextArr, 3));
  geo.setAttribute('aNextW', new THREE.BufferAttribute(nextWArr, 1));
  geo.setAttribute('aSide', new THREE.BufferAttribute(sideArr, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/* ============================================================================
 * 1c. Ribbon shaders: same 4D -> ℝ³ pipeline as the 1px path, expanded to real width.
 * ========================================================================== */

const HOPF_RIBBON_VERT = /* glsl */ `
  attribute float aW;
  attribute vec3 aFiberMeta;
  attribute float aLinkRole;
  attribute vec3 aPrev;
  attribute float aPrevW;
  attribute vec3 aNext;
  attribute float aNextW;
  attribute float aSide;

  uniform float uTime;
  uniform float uPhase4D;
  uniform float uSpeed4D;
  uniform float uAbstraction;
  uniform float uEdgeOn;
  uniform mat4 uSO4;
  uniform float uAspect;
  uniform float uWidthWorld;
  uniform float uMinHalfWidthNdc;

  varying float vEtaNorm;
  varying float vXiNorm;
  varying float vDepthCue;
  varying float vEdgeFade;
  varying float vLinkRole;
  varying float vSide;
  varying float vHalfWidthNdc;

  // Identical S³ -> ℝ³ pipeline to HOPF_FIBER_VERT; shared by the point and its neighbours so
  // the screen-space tangent is computed after the 4D rotation, not before it.
  vec3 fiberToP3(vec3 p, float w, out float edgeFade) {
    float ang = uPhase4D + uTime * uSpeed4D;
    float c = cos(ang);
    float s = sin(ang);
    vec4 q = vec4(p, w);
    vec4 qIso = vec4(q.x, q.y * c - q.w * s, q.z, q.y * s + q.w * c);
    vec4 r4 = normalize(uSO4 * qIso);
    float denom = max(1.08 - 0.88 * r4.w, 0.25);
    vec3 p3 = r4.xyz / denom;
    float rad3 = length(p3);
    edgeFade = exp(-rad3 * rad3 * 0.14);
    p3 *= 0.78;
    p3.y *= mix(1.0, 0.04, uEdgeOn);
    return p3;
  }

  vec4 toClip(vec3 p3) {
    return projectionMatrix * viewMatrix * (modelMatrix * vec4(p3, 1.0));
  }

  void main() {
    vEtaNorm = aFiberMeta.x;
    vXiNorm = aFiberMeta.z;
    vLinkRole = aLinkRole;
    vSide = aSide;

    float fade0, fadePrev, fadeNext;
    vec3 p3 = fiberToP3(position, aW, fade0);
    vec3 pPrev = fiberToP3(aPrev, aPrevW, fadePrev);
    vec3 pNext = fiberToP3(aNext, aNextW, fadeNext);
    vEdgeFade = fade0;

    vec4 clip = toClip(p3);
    vec4 clipPrev = toClip(pPrev);
    vec4 clipNext = toClip(pNext);

    vec4 mvPos = viewMatrix * (modelMatrix * vec4(p3, 1.0));
    vDepthCue = clamp(1.0 - (-mvPos.z - 6.0) / 56.0, 0.28, 1.0);

    // Tangent in an isotropic (square-pixel) frame, then offset perpendicular to it.
    vec2 ndcPrev = clipPrev.xy / max(clipPrev.w, 1e-4);
    vec2 ndcNext = clipNext.xy / max(clipNext.w, 1e-4);
    vec2 dir = vec2((ndcNext.x - ndcPrev.x) * uAspect, ndcNext.y - ndcPrev.y);
    float len = length(dir);
    dir = len > 1e-6 ? dir / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);

    // Perspective-correct world width with a floor, so distant fibers stay a continuous line
    // instead of dissolving into sub-pixel dashes.
    float halfW = max(uWidthWorld * projectionMatrix[1][1] / max(clip.w, 1e-4), uMinHalfWidthNdc);
    vHalfWidthNdc = halfW;

    clip.xy += vec2(nrm.x / uAspect, nrm.y) * (halfW * aSide) * clip.w;
    gl_Position = clip;
  }
`;

const HOPF_RIBBON_FRAG = /* glsl */ `
  precision highp float;

  varying float vEtaNorm;
  varying float vXiNorm;
  varying float vDepthCue;
  varying float vEdgeFade;
  varying float vLinkRole;
  varying float vSide;
  varying float vHalfWidthNdc;

  uniform float uTime;
  uniform float uAbstraction;
  uniform float uInversionFactor;
  uniform float uEdgeOn;
  uniform vec3 uCoreTint;
  uniform vec3 uOuterTint;

  // The ribbon is 3x the visible core so there is room for the optical halation skirt.
  const float CORE_FRACTION = 0.34;

  void main() {
    if (uEdgeOn > 0.95) discard;

    float phaseWave = vXiNorm * 6.2831853 * 2.0 - uTime * 1.15 + vEtaNorm * 4.5;
    float travel = 0.58 + 0.42 * sin(phaseWave);
    float specGlint = pow(0.5 + 0.5 * sin(phaseWave * 1.5 + 0.8), 5.0);

    // 3-stop astrolabe metal: burnished champagne gold -> electrum ivory -> sterling platinum-blue
    // Genuinely saturated stops. The previous pair sat at 0.8-0.96 luminance, and repeated
    // alpha compositing converges to the source colour, so every bundle resolved to cream.
    vec3 warmGold = mix(uCoreTint * 0.55, vec3(0.86, 0.58, 0.24), 0.72);
    vec3 electrumIvory = vec3(0.70, 0.56, 0.34);
    vec3 sterlingBlue = mix(uOuterTint * 0.7, vec3(0.44, 0.60, 0.84), 0.62);
    vec3 midMetal = mix(warmGold, electrumIvory, smoothstep(0.0, 0.48, vEtaNorm));
    vec3 fiberCol = mix(midMetal, sterlingBlue, smoothstep(0.42, 1.0, vEtaNorm));

    float coreGlow = exp(-vEtaNorm * 2.3) * 0.34;
    float depthSoft = pow(clamp(vDepthCue, 0.0, 1.0), 0.85) * smoothstep(0.01, 0.22, vEdgeFade);
    float innerAir = mix(0.92, 0.62, vEtaNorm);
    float lum = (0.58 + 0.50 * travel + specGlint * 0.42 + coreGlow) * depthSoft * innerAir;
    float alpha = lum * mix(0.30, 0.44, smoothstep(0.15, 0.90, uAbstraction));
    alpha *= (1.0 - uInversionFactor * 0.40);
    alpha *= smoothstep(0.92, 0.12, uEdgeOn);

    if (vLinkRole > 0.5) {
      vec3 linkA = mix(vec3(0.96, 0.76, 0.38), vec3(1.0, 0.92, 0.68), specGlint);
      vec3 linkB = mix(vec3(0.62, 0.86, 0.98), vec3(0.88, 0.97, 1.0), specGlint);
      fiberCol = vLinkRole < 1.5 ? linkA : linkB;
      float linkPulse = 0.80 + 0.20 * sin(vXiNorm * 6.2831853 * 3.0 - uTime * 2.2);
      alpha = max(alpha, 0.58 * depthSoft * linkPulse * smoothstep(0.92, 0.12, uEdgeOn));
      travel = 1.18 + specGlint * 0.35;
    } else {
      fiberCol += vec3(1.0, 0.95, 0.84) * (specGlint * 0.24 + coreGlow * 0.18);
    }

    // ---- cross-section: this is what a 1px line could never carry -----------------------
    // Treat the core as a polished rod seen side-on: a cylinder normal gives a real specular
    // band, and the outer skirt becomes the optical halation the brief asks for.
    float d = abs(vSide);
    float t = clamp(d / CORE_FRACTION, 0.0, 1.0);
    float nz = sqrt(max(0.0, 1.0 - t * t));
    vec2 N2 = normalize(vec2(sign(vSide) * t, max(nz, 1e-4)));
    vec2 L2 = normalize(vec2(-0.42, 0.66));
    vec2 H2 = normalize(L2 + vec2(0.0, 1.0));
    float diff = clamp(dot(N2, L2) * 0.5 + 0.5, 0.0, 1.0);
    float spec = pow(clamp(dot(N2, H2), 0.0, 1.0), 46.0);

    vec3 metal = fiberCol * (0.94 + 0.34 * travel) * (0.17 + 0.42 * diff) + vec3(1.0, 0.90, 0.70) * spec * 0.13;
    float coreMask = 1.0 - smoothstep(0.86, 1.0, t);

    // Halation skirt: soft, tinted, and much wider than the core, so the rod reads as a lit
    // object with an optical bloom rather than as a drawn line. Kept faint on purpose: 60
    // fibers overlap inside one bundle, and additive halation stacks into a white haze fast.
    float skirt = smoothstep(0.0, 1.0, (d - CORE_FRACTION) / (1.0 - CORE_FRACTION));
    float halo = exp(-skirt * 4.6) * (1.0 - coreMask);

    float depthLayer = mix(0.32, 1.0, clamp(vDepthCue, 0.0, 1.0));
    vec3 col = mix(fiberCol * (0.94 + 0.34 * travel) * 0.40, metal, coreMask) * depthLayer;
    float outAlpha = max(alpha * coreMask * 0.82, alpha * halo * 0.24);

    if (outAlpha < 0.008) discard;
    gl_FragColor = vec4(col, clamp(outAlpha, 0.0, 0.94));
  }
`;

/* ============================================================================
 * 2b. Unbounded Interstellar Photon-Ring Gravitational Halo (Zero Hard Disc!)
 * ============================================================================ */

const PHOTON_HALO_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vPortalRight;
  varying vec3 vPortalUp;
  varying vec3 vPortalNormal;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vPortalRight = normalize((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    vPortalUp = normalize((modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vPortalNormal = normalize((modelMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const PHOTON_HALO_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vPortalRight;
  varying vec3 vPortalUp;
  varying vec3 vPortalNormal;

  uniform sampler2D uMortalSkyTex;
  uniform float uTime;
  uniform float uAbstraction;
  uniform float uInversionFactor;
  uniform float uEdgeOn;
  uniform float uYawOffset;
  uniform float uPitchOffset;
  uniform vec3 uCoreTint;
  uniform vec3 uOuterTint;

  const float PI = 3.14159265359;
  const float TAU = 6.28318530718;

  vec2 dirToEquirect(vec3 d) {
    vec3 n = normalize(d);
    return vec2(atan(n.z, n.x) / TAU + 0.5, asin(clamp(n.y, -1.0, 1.0)) / PI + 0.5);
  }

  mat3 rotY(float a) {
    float c = cos(a), s = sin(a);
    return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
  }

  mat3 rotX(float a) {
    float c = cos(a), s = sin(a);
    return mat3(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c);
  }

  void main() {
    if (uEdgeOn > 0.95) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float angle = atan(p.y, p.x);

    // Smooth exponential unbounded envelope — ZERO circular sticker edge
    float softEnv = exp(-r * r * 4.4) * smoothstep(1.0, 0.45, r);

    // Interstellar gravitational shadow core + asymmetric Doppler-boosted photon ring whisper
    float shadowNull = exp(-r * r * 38.0);
    float doppler = 0.22 + 0.78 * pow(0.5 + 0.5 * cos(angle - 0.65 - uTime * 0.08), 2.2);
    float photonRing = exp(-pow((r - 0.27) / 0.012, 2.0)) * doppler * 0.82;
    float outerCaustic = exp(-pow((r - 0.44) / 0.026, 2.0)) * (0.15 + 0.85 * pow(0.5 + 0.5 * sin(angle * 2.0 + uYawOffset), 3.0)) * 0.32;

    // Subtle bent starlight Einstein arcs curving tangentially around the Hopf manifold
    float einsteinStreak = exp(-pow((r - 0.56) / 0.009, 2.0)) * pow(max(0.0, cos(angle * 2.0 + uYawOffset * 1.8)), 7.0) * 0.44;

    // Soft diffused gravitational halo dissolving exponentially into #020306 obsidian void
    vec3 abstractCol = uCoreTint * (photonRing + einsteinStreak)
                     + uOuterTint * (outerCaustic + softEnv * 0.18);
    abstractCol *= (1.0 - shadowNull * 0.88);

    // Mortal rack-focus optical wash (only visible when abstraction < 0.85)
    vec3 mortalCol = vec3(0.0);
    float mortalWeight = smoothstep(0.85, 0.0, uAbstraction);
    if (mortalWeight > 0.005) {
      vec3 viewDir = normalize(vWorldPos - cameraPosition);
      vec3 localRay = normalize(vec3(
        dot(viewDir, vPortalRight) * 1.4,
        dot(viewDir, vPortalUp) * 1.4,
        dot(viewDir, vPortalNormal)
      ));
      vec3 bentRay = rotY(uYawOffset + uTime * 0.02) * rotX(uPitchOffset) * localRay;
      vec2 eqUv = dirToEquirect(bentRay);
      // Soft 5-tap optical bokeh rack-focus blur
      float blur = 0.014 * uAbstraction;
      vec3 s = texture2D(uMortalSkyTex, eqUv).rgb * 0.40
             + texture2D(uMortalSkyTex, eqUv + vec2(blur, 0.0)).rgb * 0.15
             + texture2D(uMortalSkyTex, eqUv - vec2(blur, 0.0)).rgb * 0.15
             + texture2D(uMortalSkyTex, eqUv + vec2(0.0, blur)).rgb * 0.15
             + texture2D(uMortalSkyTex, eqUv - vec2(0.0, blur)).rgb * 0.15;
      mortalCol = s * uOuterTint * 1.15 * softEnv * mortalWeight;
    }

    vec3 finalCol = mix(mortalCol + abstractCol * 0.55, abstractCol, smoothstep(0.1, 0.9, uAbstraction));
    float alpha = clamp(photonRing * 0.72 + outerCaustic * 0.45 + einsteinStreak * 0.55 + softEnv * mix(0.68, 0.22, uAbstraction), 0.0, 0.90);
    alpha *= (1.0 - uInversionFactor * 0.46) * smoothstep(0.92, 0.12, uEdgeOn);

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

/* ============================================================================
 * 3. Central 3D Porous Copperplate Membrane:
 *    - Active: True 3D Gravity-Tension Funnel Wells at all 5 tower strings
 *    - Collapsed: 4D Exotic Smoothness / Casson-Handle Topological Knots
 *    - Conformal Inversion: Unfurls cleanly into enveloping outer vault
 *    - Liquid-Mercury Shadow Caustics & Chromatic Micro-Shear
 * ============================================================================ */

const POROUS_MEMBRANE_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uInversionFactor;
  uniform float uCollapse;
  uniform float uEdgeOn;
  uniform float uInversionRadius;
  uniform mat4 uSO4;
  uniform vec4 uTowerSpecs[5]; // (x, z, funnelDepth, funnelWidth)

  varying vec2 vLocalXZ;
  varying vec3 vWorldPos;
  varying float vRadial;
  varying float vFunnelStress;
  varying float vMinTowerDist;
  varying float vKnotIntensity;

  void main() {
    vec3 p = position;
    vLocalXZ = p.xz;
    float r = length(p.xz);
    vRadial = r;

    // 1. Real 3D Gravity-Tension Funnel Wells (active state) + Exotic Knot Buckling (collapsed state)
    float funnelDrop = 0.0;
    float minD = 999.0;
    float knotField = 0.0;

    for (int i = 0; i < 5; i++) {
      vec2 delta = p.xz - uTowerSpecs[i].xy;
      float d = length(delta);
      minD = min(minD, d);

      float depth = uTowerSpecs[i].z;
      float w = uTowerSpecs[i].w;

      // Graceful 3D gravity-well trumpet curve smoothly tapered to 0
      float taper = smoothstep(w * 3.6, 0.0, d);
      float well = (depth / sqrt(d * d * 0.48 + 0.55)) * taper * taper;
      funnelDrop += well;

      // Collapsed 4D Exotic Smoothness micro-crease buckling around fractured piercing points
      float knotZone = exp(-d * d / (w * w * 2.2));
      float ang = atan(delta.y, delta.x);
      float exoticBuckle = sin(ang * 5.0 + d * 3.6 - uTime * 0.9) * cos(d * 4.2 - ang * 3.0) * 0.55 * knotZone;
      knotField += knotZone;
      p.y += exoticBuckle * uCollapse;
    }

    vMinTowerDist = minD;
    vFunnelStress = clamp(funnelDrop * 0.28, 0.0, 1.0);
    vKnotIntensity = clamp(knotField, 0.0, 1.0);

    // Active smooth tension funnel vs. collapsed irregular exotic warp
    float activePull = -funnelDrop * (1.0 - uCollapse * 0.52);
    float microWave = sin(r * 0.75 - uTime * 0.55) * 0.04 * (1.0 - vFunnelStress * 0.85);
    p.y += activePull + microWave;

    // 2. Dual-Atlas Conformal Spherical Inversion: p -> (R² / |p|²) * p with Q ∈ SO(4)
    //    Chart U+ (regularized origin cap) smoothly blended with Chart U- (conformal outer vault)
    //    over the overlap annulus [0.18, 0.65] so the origin never tears!
    float invT = smoothstep(0.0, 1.0, uInversionFactor);
    if (invT > 0.001) {
      float R = max(6.0, uInversionRadius);
      vec4 lift4 = vec4(p.x, p.y * 0.35, p.z, R * 0.22);
      vec4 rot4 = uSO4 * lift4;
      vec2 dirXZ = (r > 0.001) ? (p.xz / r) : vec2(1.0, 0.0);
      // Blend gentle SO(4) 4D shear into the radial chart orientation without breaking symmetry
      vec2 rotDirXZ = length(rot4.xz) > 0.01 ? normalize(mix(dirXZ, normalize(rot4.xz), 0.32)) : dirXZ;
      float normR = clamp(r / 18.0, 0.0, 1.0);
      float atlasBlend = smoothstep(0.18, 0.65, normR);

      // Chart U+ (regularized inner cap near origin)
      float thetaPlus = normR * 1.45;
      float radPlus = mix(13.5, 22.0, 1.0 - normR);
      vec3 chartPlus = vec3(
        rotDirXZ.x * sin(thetaPlus) * radPlus,
        -cos(thetaPlus) * radPlus * 0.52 + 4.8 + p.y * 0.32 + rot4.w * 0.14,
        rotDirXZ.y * sin(thetaPlus) * radPlus
      );

      // Chart U- (exact conformal spherical inversion outer vault)
      float thetaMinus = normR * 2.66;
      float radMinus = mix(11.5, 42.0, pow(1.0 - normR, 0.72)) * (R / 14.0);
      vec3 chartMinus = vec3(
        rotDirXZ.x * sin(thetaMinus) * radMinus,
        -cos(thetaMinus) * radMinus * 0.68 + 6.2 + p.y * 0.35 + rot4.y * 0.12,
        rotDirXZ.y * sin(thetaMinus) * radMinus
      );

      vec3 invP = mix(chartPlus, chartMinus, atlasBlend);
      p = mix(p, invP, invT);
    }

    p.y *= mix(1.0, 0.010, uEdgeOn);

    vec4 worldPos = modelMatrix * vec4(p, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const POROUS_MEMBRANE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vLocalXZ;
  varying vec3 vWorldPos;
  varying float vRadial;
  varying float vFunnelStress;
  varying float vMinTowerDist;
  varying float vKnotIntensity;

  uniform float uTime;
  uniform float uAbstraction;
  uniform float uCollapse;
  uniform float uShadowCoupling;
  uniform float uEdgeOn;
  uniform float uInversionFactor;
  uniform float uAtlasBlend;
  uniform vec4 uTowerSpecs[5];

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  // 4D Exotic Smoothness / Casson-Handle non-flattenable coordinate entanglement
  vec2 applyExoticKnotWarp(vec2 xz, float collapseAmount) {
    if (collapseAmount < 0.005) return xz;
    vec2 q = xz;
    for (int i = 0; i < 5; i++) {
      vec2 d = q - uTowerSpecs[i].xy;
      float r = length(d);
      float w = uTowerSpecs[i].w * 1.45;
      float env = exp(-r * r / (w * w * 2.4)) * collapseAmount;
      if (env > 0.004) {
        // Recursive counter-twisting Casson-handle vortex that cannot be combed flat
        float swirl = env * (3.8 * sin(r * 1.85 - uTime * 0.45) + 4.6 / (r + 0.55));
        float cs = cos(swirl), sn = sin(swirl);
        vec2 rotD = mat2(cs, -sn, sn, cs) * d;
        // Micro-crease pinch fold
        float crease = sin(atan(rotD.y, rotD.x) * 4.0 + r * 3.2) * 0.42 * env;
        q = uTowerSpecs[i].xy + rotD * (1.0 + crease);
      }
    }
    return q;
  }

  void main() {
    float maxR = 17.8;
    float edgeFade = smoothstep(maxR, maxR * 0.48, vRadial);
    if (edgeFade < 0.006 && uInversionFactor < 0.05) discard;

    float camDist = length(vWorldPos - cameraPosition);
    float nearRefine = smoothstep(8.0, 24.0, camDist);
    float extremeNearFade = smoothstep(5.8, 12.5, camDist);

    // Apply 4D exotic smoothness knot warp to copperplate coordinate space when collapsed
    vec2 kXZ = applyExoticKnotWarp(vLocalXZ, uCollapse);
    float kR = length(kXZ);
    float kAng = atan(kXZ.y, kXZ.x);

    // Swiss copperplate hairline precision with WebGL2 fwidth() anti-aliasing (zero dotted aliasing even under extreme exotic knot curl!)
    float lineW = mix(0.011, 0.018, nearRefine) * mix(1.0, 0.70, uInversionFactor);
    float polarFade = mix(1.0, smoothstep(1.8, 3.8, vRadial), uInversionFactor);

    // Chart 0: Polar/Radial copperplate coordinate atlas
    float cPhase = kR * 0.56;
    float cDist = abs(fract(cPhase) - 0.5);
    float cFw = clamp(fwidth(cPhase) * 1.45, 0.006, 0.42);
    float concentric0 = (1.0 - smoothstep(lineW * 0.42, lineW + cFw, cDist)) * polarFade * (1.0 - smoothstep(0.11, 0.25, cFw));

    float rPhase = (kAng / 6.2831853) * 32.0;
    float rDist = abs(fract(rPhase) - 0.5);
    float rFw = clamp(fwidth(rPhase) * 1.45, 0.006, 0.42);
    float radialWeb0 = (1.0 - smoothstep(lineW * 0.38, lineW * 0.88 + rFw, rDist)) * smoothstep(1.0, 3.6, kR) * (1.0 - smoothstep(0.11, 0.25, rFw));

    // Chart 1: Overlapping curved hyperbolic lat/lon coordinate atlas (stationary underlying objects)
    float hypScale = 1.0 / (1.0 + 0.012 * dot(kXZ, kXZ));
    vec2 hP = kXZ * hypScale;
    float hU = (hP.x * 0.48 + 0.16 * sin(hP.y * 0.32) + 0.014 * (hP.x * hP.x - hP.y * hP.y));
    float hV = (hP.y * 0.48 - 0.16 * sin(hP.x * 0.32) + 0.022 * hP.x * hP.y);
    float huDist = abs(fract(hU) - 0.5);
    float hvDist = abs(fract(hV) - 0.5);
    float huFw = clamp(fwidth(hU) * 1.45, 0.006, 0.42);
    float hvFw = clamp(fwidth(hV) * 1.45, 0.006, 0.42);
    float hypLat = (1.0 - smoothstep(lineW * 0.46, lineW * 1.05 + huFw, huDist)) * (1.0 - smoothstep(0.11, 0.25, huFw));
    float hypLon = (1.0 - smoothstep(lineW * 0.46, lineW * 1.05 + hvFw, hvDist)) * (1.0 - smoothstep(0.11, 0.25, hvFw));

    float atlasT = smoothstep(0.0, 1.0, uAtlasBlend);
    float concentric = mix(concentric0, hypLat, atlasT);
    float radialWeb = mix(radialWeb0, hypLon, atlasT);

    float sPhase = kR * 1.68;
    float sDist = abs(fract(sPhase) - 0.5);
    float sFw = clamp(fwidth(sPhase) * 1.45, 0.006, 0.42);
    float subConc = (1.0 - smoothstep(0.005, 0.014 + sFw, sDist)) * 0.20 * max(uInversionFactor, uCollapse * 0.72) * polarFade * (1.0 - smoothstep(0.10, 0.22, sFw));

    // Active 3D gravity-tension funnel concentric interference rings around each piercing throat
    float fPhase = vMinTowerDist * 2.1 - uTime * 0.12;
    float fDist = abs(fract(fPhase) - 0.5);
    float fFw = clamp(fwidth(fPhase) * 1.25, 0.006, 0.25);
    float funnelRipples = (1.0 - smoothstep(0.012, 0.032 + fFw, fDist))
                        * exp(-vMinTowerDist * 0.48) * (1.0 - uCollapse * 0.7) * (1.0 - uInversionFactor * 0.85);

    // Collapsed exotic knot micro-crease ridges (self-entangling silk creases)
    float knotCrease = 0.0;
    if (uCollapse > 0.01) {
      float nK1 = noise2(kXZ * 1.6 + vec2(uTime * 0.08, -uTime * 0.06));
      float nK2 = noise2(kXZ * 3.8 - vec2(nK1 * 2.2));
      float ridge = 1.0 - abs(nK2 * 2.0 - 1.0);
      knotCrease = pow(clamp(ridge, 0.0, 1.0), 6.0) * vKnotIntensity * uCollapse * 1.15;
    }

    // Liquid-mercury shadow caustic interference ripples + chromatic micro-shear
    float c1 = noise2(vLocalXZ * 0.45 + vec2(uTime * 0.09, -uTime * 0.07));
    float c2 = noise2(vLocalXZ * 0.92 - vec2(c1 * 1.4, uTime * 0.06));
    float causticRidge = pow(1.0 - abs(c2 * 2.0 - 1.0), 8.0) * (0.25 + 0.75 * uShadowCoupling + 0.65 * uCollapse);
    // Chromatic micro-dispersion along liquid-mercury caustic crest
    float c2Shift = noise2(vLocalXZ * 0.92 + vec2(0.025, -0.018) - vec2(c1 * 1.4, uTime * 0.06));
    float causticShift = pow(1.0 - abs(c2Shift * 2.0 - 1.0), 8.0) * (0.22 + 0.55 * uShadowCoupling + 0.5 * uCollapse);

    // Porous transparency modulation (keeps deep obsidian void breathing through)
    float poreNoise = noise2(vLocalXZ * 0.72 + vec2(uTime * 0.03, -uTime * 0.02));
    float poreOpen = smoothstep(0.18, 0.36, poreNoise + vFunnelStress * 0.45 + uInversionFactor * 0.35 + vKnotIntensity * uCollapse * 0.4);

    // Soft gilded optical halo around engraved atlas lines (gives instrument core thickness, never flat 1px wireframe)
    float glowW = lineW * 4.4;
    float concHalo = mix(
      (1.0 - smoothstep(lineW, glowW + cFw * 1.4, cDist)) * polarFade * (1.0 - smoothstep(0.14, 0.32, cFw)),
      (1.0 - smoothstep(lineW, glowW + huFw * 1.4, huDist)) * (1.0 - smoothstep(0.14, 0.32, huFw)),
      atlasT
    );
    float radHalo = mix(
      (1.0 - smoothstep(lineW, glowW + rFw * 1.4, rDist)) * smoothstep(1.0, 3.6, kR) * (1.0 - smoothstep(0.14, 0.32, rFw)),
      (1.0 - smoothstep(lineW, glowW + hvFw * 1.4, hvDist)) * (1.0 - smoothstep(0.14, 0.32, hvFw)),
      atlasT
    );
    float softGlow = max(concHalo, radHalo) * 0.24;

    // View-angle grazing attenuation so oblique angles dissolve silkily into deep space
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float ndv = abs(viewDir.y);
    float grazingSoft = mix(0.42, 1.0, smoothstep(0.04, 0.34, ndv));

    float lattice = max(max(concentric * 0.88, radialWeb * 0.68), max(subConc, funnelRipples * 0.88));
    float radialNorm = clamp(vRadial / maxR, 0.0, 1.0);

    vec3 burnishedGold = vec3(0.92, 0.76, 0.46);
    vec3 champagneIvory = vec3(0.95, 0.91, 0.82);
    vec3 antiqueGold = vec3(0.82, 0.68, 0.44);
    vec3 astralSilver = vec3(0.66, 0.79, 0.95);
    vec3 darkMercury = vec3(0.024, 0.032, 0.056);

    // Warm-gold inner curvature wells -> champagne mid-chart -> cool astral silver outer rings
    vec3 radialMetal = mix(
      mix(burnishedGold, champagneIvory, smoothstep(0.08, 0.52, radialNorm)),
      astralSilver,
      smoothstep(0.48, 0.94, radialNorm)
    );
    float sheen = 0.88 + 0.18 * sin(kAng * 2.0 - radialNorm * 3.8 + uTime * 0.25);
    vec3 lineColor = mix(radialMetal, burnishedGold, clamp(vFunnelStress * 0.55, 0.0, 0.65)) * sheen;
    vec3 haloColor = mix(antiqueGold, astralSilver, smoothstep(0.25, 0.85, radialNorm)) * 0.78;
    vec3 col = mix(darkMercury, haloColor, clamp(softGlow * 1.35, 0.0, 0.65));
    col = mix(col, lineColor, clamp(lattice + knotCrease * 0.75, 0.0, 1.0));

    // Analytical geodesic refractive-index gradient caustics around curvature wells (60fps, restrained)
    float geodesicCaustic = 0.0;
    float disclinationField = 0.0;
    for (int i = 0; i < 5; i++) {
      vec2 td = vLocalXZ - uTowerSpecs[i].xy;
      float tr = length(td);
      float tw = uTowerSpecs[i].w;
      float tAng = atan(td.y, td.x);
      // Refractive gradient focusing: Jacobian compression ring where ∇²n(x) transitions sign
      float focusRing = exp(-pow((tr - tw * 1.18) / (tw * 0.34), 2.0));
      float rayWave = pow(0.5 + 0.5 * cos(tAng * 6.0 - tr * 1.4 + uTime * 0.28 + float(i) * 1.2), 4.0);
      geodesicCaustic += focusRing * (0.28 + 0.72 * rayWave) * (1.0 - uCollapse * 0.45);

      // Collapsed layer-4+ convergence: directional-field topological singularity (index ±1/2 disclination)
      if (uCollapse > 0.01) {
        float singEnv = exp(-tr * tr / (tw * tw * 2.6)) * smoothstep(0.18, 0.85, tr);
        float dirPhase = 1.5 * tAng + tr * 2.1 - uTime * 0.35;
        float streamLine = exp(-abs(sin(dirPhase)) * 18.0) * singEnv * uCollapse;
        disclinationField += streamLine;
      }
    }
    geodesicCaustic = clamp(geodesicCaustic, 0.0, 1.0) * (0.35 + 0.65 * uAbstraction);
    disclinationField = clamp(disclinationField, 0.0, 1.0);

    // Chromatic micro-shear + analytical geodesic caustic highlight (keeps 75-80% obsidian void)
    col += vec3(0.68, 0.74, 0.88) * causticRidge * 0.22 + vec3(0.86, 0.72, 0.54) * causticShift * 0.15;
    col += mix(vec3(0.82, 0.86, 0.94), vec3(0.92, 0.84, 0.68), vFunnelStress) * geodesicCaustic * 0.22;
    col += vec3(0.88, 0.91, 0.97) * disclinationField * 0.42;

    // Negative-refraction dark ink bleed right inside collapsed exotic knots
    float inkBleed = vKnotIntensity * uCollapse * (1.0 - knotCrease * 0.6) * 0.55;
    col = mix(col, vec3(0.005, 0.007, 0.014), inkBleed);

    // Graduated outer astrolabe bezel filigree (warm brass main ring + cool silver inner vernier)
    float rimBand = exp(-pow((vRadial - 14.8) / 0.75, 2.0)) * (1.0 - uInversionFactor * 0.6);
    float innerRim = exp(-pow((vRadial - 13.6) / 0.35, 2.0)) * (1.0 - uInversionFactor * 0.6);
    float bezelTicks = pow(0.5 + 0.5 * cos(kAng * 48.0), 10.0) * rimBand;
    col += burnishedGold * (rimBand * 0.34 + bezelTicks * 0.28) + astralSilver * innerRim * 0.22;

    float invBoost = 1.0 + uInversionFactor * (0.26 - 0.14 * uCollapse);
    float alpha = (0.022 + (lattice * 0.66 + softGlow * 0.42) * invBoost + knotCrease * 0.44 + causticRidge * 0.20 + geodesicCaustic * 0.16 + disclinationField * 0.32 + (rimBand + innerRim * 0.6) * 0.22 + vFunnelStress * 0.16)
                * mix(poreOpen, 1.0, uInversionFactor * 0.42) * grazingSoft;
    alpha *= mix(1.0, mix(0.32, 1.0, nearRefine) * extremeNearFade, uInversionFactor);
    alpha *= mix(edgeFade, smoothstep(18.0, 1.4, vRadial) * 0.90, uInversionFactor);
    alpha = mix(alpha, max(alpha * 0.18, 0.03 * edgeFade), uEdgeOn);

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
  }
`;

/* ============================================================================
 * 4. Conformal Inversion Condensed Obsidian Singularity + Interstellar Photon Ring
 * ============================================================================ */

const INVERTED_ABYSS_CORE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const INVERTED_ABYSS_CORE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;
  uniform float uInversionFactor;
  uniform float uCollapse;
  uniform float uEdgeOn;

  void main() {
    if (uInversionFactor < 0.05 || uEdgeOn > 0.92) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float angle = atan(p.y, p.x);

    // Pitch-black obsidian negative-space singularity (exterior infinite abyss condensed inward)
    float coreRadius = 0.31;
    float blackCore = smoothstep(coreRadius + 0.025, coreRadius - 0.025, r);

    // Interstellar-grade asymmetric Doppler photon ring
    float doppler = 0.52 + 0.48 * cos(angle - 0.75 - uTime * 0.15);
    float photonRing = exp(-pow((r - coreRadius) / 0.0085, 2.0)) * (0.95 + 0.55 * doppler);
    float secondaryPhoton = exp(-pow((r - coreRadius - 0.024) / 0.004, 2.0)) * (0.28 + 0.72 * pow(doppler, 2.0)) * 0.75;
    float innerGhost = exp(-pow((r - 0.24) / 0.005, 2.0)) * 0.18;

    // Astronomical dial graduations & radial conformal rays
    float outerRing = exp(-pow((r - 0.56) / 0.005, 2.0)) * 0.38;
    float dashedMid = exp(-pow((r - 0.43) / 0.004, 2.0))
                    * smoothstep(0.15, 0.55, sin(angle * 28.0 - uTime * 0.25)) * 0.52;
    float radialRays = smoothstep(0.972, 0.999, abs(sin(angle * 16.0 + uTime * 0.10)))
                     * smoothstep(coreRadius, 0.44, r) * smoothstep(0.96, 0.46, r) * 0.58;
    float fineTicks = smoothstep(0.95, 0.998, abs(sin(angle * 64.0 - uTime * 0.06)))
                    * smoothstep(coreRadius, 0.36, r) * smoothstep(0.50, 0.39, r) * 0.34;

    // Collapsed exotic knot spiral distortion around the singularity horizon
    float knotSpiral = smoothstep(0.96, 0.999, abs(sin(angle * 5.0 + log(max(r, 0.05)) * 9.0 - uTime * 0.6)))
                     * smoothstep(coreRadius, 0.38, r) * smoothstep(0.92, 0.45, r) * uCollapse * 0.48;

    vec3 ivory = vec3(0.96, 0.94, 0.89);
    vec3 champagneGold = vec3(0.82, 0.70, 0.48);
    vec3 col = vec3(0.002, 0.003, 0.006) * blackCore
             + ivory * (photonRing * 1.45 + radialRays + fineTicks + secondaryPhoton)
             + champagneGold * (outerRing + innerGhost + dashedMid + knotSpiral);

    float alpha = clamp(blackCore * 0.98 + photonRing * 0.96 + secondaryPhoton + outerRing + dashedMid + radialRays + fineTicks + knotSpiral, 0.0, 1.0);
    alpha *= smoothstep(0.08, 0.62, uInversionFactor) * (1.0 - uEdgeOn);

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

/* ============================================================================
 * 5. Gaussian Ink-Wash Rack Focus for Mortal 360° Vista Development
 *    - ZERO hard borders, ZERO Voronoi cracks, ZERO Escher stairs!
 *    - 100% invisible at abstraction = 1.0
 *    - Gently develops mortal 360° vistas out of dark-water optical defocus as abstraction -> 0.0
 * ============================================================================ */

const MORTAL_RACK_FOCUS_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vPortalCenter;
  varying vec3 vPortalRight;
  varying vec3 vPortalUp;
  varying vec3 vPortalNormal;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vPortalCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vPortalRight = normalize((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    vPortalUp = normalize((modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vPortalNormal = normalize((modelMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const MORTAL_RACK_FOCUS_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vPortalCenter;
  varying vec3 vPortalRight;
  varying vec3 vPortalUp;
  varying vec3 vPortalNormal;

  uniform sampler2D uMortalSkyTex;
  uniform sampler2D uMortalFgTex;
  uniform sampler2D uMortalDepthTex;
  uniform sampler2D uMortalNormalTex;

  uniform float uTime;
  uniform float uAbstraction;
  uniform float uInversionFactor;
  uniform float uParallaxStrength;
  uniform float uFgScale;
  uniform float uEdgeOn;
  uniform float uSeed;
  uniform float uSkyYaw;
  uniform float uSkyPitch;
  uniform vec3 uHostLightDir;

  const float PI = 3.14159265359;
  const float TAU = 6.28318530718;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = rot * p * 2.05 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  mat3 rotY(float a) {
    float c = cos(a), s = sin(a);
    return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
  }

  mat3 rotX(float a) {
    float c = cos(a), s = sin(a);
    return mat3(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c);
  }

  vec2 dirToEquirect(vec3 d) {
    vec3 n = normalize(d);
    return vec2(atan(n.z, n.x) / TAU + 0.5, asin(clamp(n.y, -1.0, 1.0)) / PI + 0.5);
  }

  void main() {
    // 100% absent in pure higher-dimensional abstract truth
    float mortalPresence = smoothstep(0.92, 0.04, uAbstraction);
    if (mortalPresence < 0.004 || uEdgeOn > 0.92) discard;

    vec2 p = vUv * 2.0 - 1.0;

    // Organic Gaussian Ink-Wash envelope — zero hard border, zero oval frame!
    float ink1 = fbm(p * 2.2 + vec2(uSeed, -uTime * 0.04));
    float ink2 = fbm(p * 4.6 - vec2(ink1 * 1.4, uSeed));
    vec2 warpedP = p + vec2(ink1 - 0.5, ink2 - 0.5) * (0.28 + 0.36 * uAbstraction);
    float anisoR = length(vec2(warpedP.x * 0.95, warpedP.y * 1.08));

    // Smooth optical ink-wash vignette that gently spreads outward as abstraction -> 0.0
    float washRadius = mix(0.76, 0.52, uAbstraction);
    float inkMask = exp(-pow(anisoR / max(washRadius, 0.1), 2.3)) * smoothstep(1.0, 0.35, length(p));
    // Soft ink-cloud modulation so edges bleed like watercolor in obsidian dark water
    inkMask *= smoothstep(0.18, 0.72, ink1 * 0.65 + ink2 * 0.35 + (1.0 - anisoR) * 0.45);
    if (inkMask < 0.005) discard;

    // 3D view ray -> 360° equirectangular sampling with optical Rack-Focus bokeh blur
    vec3 viewDir = normalize(vWorldPos - cameraPosition);
    vec3 localDir = normalize(vec3(
      dot(viewDir, vPortalRight) * 1.55,
      dot(viewDir, vPortalUp) * 1.55,
      dot(viewDir, vPortalNormal)
    ));
    vec3 mortalDir = rotY(uSkyYaw) * rotX(uSkyPitch) * localDir;
    vec2 eqUv = dirToEquirect(mortalDir);

    // Optical defocus kernel: sharper at abstraction=0.0, dreamy bokeh rack-focus at abstraction=0.35–0.70
    float defocus = uAbstraction * 0.023 * (0.65 + 0.75 * anisoR);
    vec3 skyCol = texture2D(uMortalSkyTex, eqUv).rgb * 0.28;
    skyCol += texture2D(uMortalSkyTex, eqUv + vec2(defocus, 0.0)).rgb * 0.12;
    skyCol += texture2D(uMortalSkyTex, eqUv - vec2(defocus, 0.0)).rgb * 0.12;
    skyCol += texture2D(uMortalSkyTex, eqUv + vec2(0.0, defocus)).rgb * 0.12;
    skyCol += texture2D(uMortalSkyTex, eqUv - vec2(0.0, defocus)).rgb * 0.12;
    skyCol += texture2D(uMortalSkyTex, eqUv + vec2(defocus * 0.7, defocus * 0.7)).rgb * 0.06;
    skyCol += texture2D(uMortalSkyTex, eqUv + vec2(-defocus * 0.7, defocus * 0.7)).rgb * 0.06;
    skyCol += texture2D(uMortalSkyTex, eqUv + vec2(defocus * 0.7, -defocus * 0.7)).rgb * 0.06;
    skyCol += texture2D(uMortalSkyTex, eqUv + vec2(-defocus * 0.7, -defocus * 0.7)).rgb * 0.06;

    // Layer B RGBA parallax foreground softly rack-focusing into view
    vec3 camToPortal = normalize(vPortalCenter - cameraPosition);
    vec2 oblique = vec2(dot(camToPortal, vPortalRight), dot(camToPortal, vPortalUp));
    vec2 baseUv = (vUv - 0.5) * uFgScale + 0.5;
    float d0 = texture2D(uMortalDepthTex, clamp(baseUv, 0.0, 1.0)).r;
    vec2 fgUv = baseUv - oblique * (0.058 * uParallaxStrength) * (0.35 + 0.78 * d0);
    float uvFeather = smoothstep(0.02, 0.10, fgUv.x) * smoothstep(0.98, 0.90, fgUv.x)
                    * smoothstep(0.02, 0.10, fgUv.y) * smoothstep(0.98, 0.90, fgUv.y);
    vec4 fgSample = vec4(0.0);
    if (uvFeather > 0.001) {
      fgSample = texture2D(uMortalFgTex, clamp(fgUv, 0.0, 1.0));
      fgSample.a *= uvFeather * (1.0 - uAbstraction * 0.56);
    }
    vec3 nMap = texture2D(uMortalNormalTex, clamp(fgUv, 0.0, 1.0)).xyz * 2.0 - 1.0;
    vec3 worldN = normalize(vPortalRight * nMap.x + vPortalUp * nMap.y + vPortalNormal * max(nMap.z, 0.18));
    float diff = max(dot(worldN, normalize(uHostLightDir)), 0.0);
    vec3 fgLit = fgSample.rgb * (0.48 + 0.85 * diff);

    vec3 mortalCol = mix(skyCol * 1.12, fgLit, fgSample.a);

    // Subtle filmic silver-gold desaturation as cognition approaches abstract truth
    float mLum = dot(mortalCol, vec3(0.299, 0.587, 0.114));
    mortalCol = mix(mortalCol, vec3(mLum) * vec3(0.94, 0.88, 0.78), uAbstraction * 0.42);

    // Delicate bent optical light-filaments weaving across the developing ink-wash
    float filament = exp(-abs(sin(warpedP.y * 14.0 + ink1 * 5.0 - uTime * 0.3)) * 28.0) * uAbstraction * 0.22;
    mortalCol += vec3(0.92, 0.88, 0.78) * filament;

    float alpha = clamp(inkMask * mortalPresence * 0.94, 0.0, 0.94);
    alpha *= (1.0 - uInversionFactor * 0.72) * smoothstep(0.90, 0.12, uEdgeOn);

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(mortalCol, alpha);
  }
`;

/* ============================================================================
 * 6. Hairline Platinum Diffraction Tower Strings + Pinpoint Cross-Diffraction
 *    (ZERO diamonds, ZERO octahedra, ZERO thick cylinders!)
 * ============================================================================ */

const TOWER_STRING_VERT = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uCollapse;
  void main() {
    vUv = uv;
    vec3 p = position;
    // Subtle micro-tremor along the fractured string when collapsed
    p.x += sin(uv.y * 42.0 - uTime * 4.5) * 0.04 * uCollapse;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const TOWER_STRING_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;
  uniform float uCollapse;
  uniform float uEdgeOn;
  uniform float uIsPrime;
  uniform vec3 uCoreColor;
  uniform vec3 uAuraColor;

  void main() {
    float x = vUv.x * 2.0 - 1.0;

    // Razor-thin watch-hairspring platinum light string
    float sharpness = mix(108.0, 82.0, uIsPrime);
    float core = exp(-abs(x) * sharpness);
    float mid = exp(-abs(x) * 24.0) * 0.48;
    float aura = exp(-abs(x) * 7.5) * 0.12;

    float vFade = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.84, vUv.y);

    // Collapsed state: delicate optical fracture gaps near the midpoint
    float gap = 1.0;
    if (uCollapse > 0.01) {
      float midDist = abs(vUv.y - 0.5);
      float microBreak = smoothstep(0.015, 0.055, midDist);
      float flicker = 0.55 + 0.45 * sin(vUv.y * 75.0 - uTime * 3.2);
      gap = mix(1.0, microBreak * flicker, uCollapse * 0.85);
    }

    float harmonic = 0.90 + 0.10 * sin(vUv.y * 28.0 - uTime * 1.6);
    vec3 col = uCoreColor * core * 2.05 + uAuraColor * (mid * 1.15 + aura);
    float alpha = (core + mid + aura) * vFade * harmonic * gap;

    if (uIsPrime < 0.5) {
      alpha *= smoothstep(0.85, 0.12, uEdgeOn);
    } else {
      alpha *= mix(1.0, 0.25, uEdgeOn);
    }

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

const PIERCING_DIFFRACTION_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const PIERCING_DIFFRACTION_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;
  uniform float uCollapse;
  uniform float uInversionFactor;
  uniform float uEdgeOn;
  uniform float uIsPrime;

  void main() {
    if (uEdgeOn > 0.90 || uInversionFactor > 0.78) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Pure optical pinpoint + 4-point diffraction cross-starburst (ZERO geometric polygon/diamond!)
    float pinpoint = exp(-r * r * 125.0) * 1.65;
    float hSpike = exp(-abs(p.y) * 88.0) * exp(-abs(p.x) * 3.4) * 1.15;
    float vSpike = exp(-abs(p.x) * 88.0) * exp(-abs(p.y) * 3.4) * 0.88;
    float airyRing = exp(-pow((r - 0.16) / 0.012, 2.0)) * 0.22;

    float pulse = 0.92 + 0.08 * sin(uTime * 2.0 + uIsPrime * 2.0);
    float intensity = (pinpoint + hSpike + vSpike + airyRing) * pulse;
    intensity *= (1.0 - uCollapse * 0.65) * (1.0 - uInversionFactor * 1.2) * (1.0 - uEdgeOn);

    vec3 col = mix(vec3(0.92, 0.94, 0.98), vec3(0.98, 0.94, 0.84), uIsPrime * 0.65) * intensity;
    float alpha = clamp(intensity, 0.0, 1.0);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

/* ============================================================================
 * 7. Orthogonal Liquid Shadow Sheets & Ceremonial Edge-On 'I' Axis
 * ============================================================================ */

const SHADOW_SHEET_VERT = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uCollapse;
  uniform float uEdgeOn;

  void main() {
    vUv = uv;
    vec3 p = position;
    p.x += sin(p.y * 0.30 + uTime * 0.6) * (0.35 + 0.75 * uCollapse);
    p.z += cos(p.y * 0.24 - uTime * 0.55) * (0.35 + 0.75 * uCollapse);
    p.xz *= mix(1.0, 0.03, uEdgeOn);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const SHADOW_SHEET_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uEdgeOn;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 19.19);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  void main() {
    if (uEdgeOn > 0.92) discard;
    float n1 = noise2(vec2(vUv.x * 16.0, vUv.y * 1.4 - uTime * 0.18));
    float n2 = noise2(vec2(vUv.x * 34.0 + n1 * 0.45, vUv.y * 2.2 - uTime * 0.26));
    // Subtle vertical liquid-mercury silk curtain (zero busy squiggly doodles)
    float ridge = smoothstep(0.55, 0.94, n1 * 0.55 + n2 * 0.45);
    float vFade = smoothstep(0.0, 0.30, vUv.y) * smoothstep(1.0, 0.68, vUv.y);
    float hFade = smoothstep(0.0, 0.24, vUv.x) * smoothstep(1.0, 0.76, vUv.x);

    vec3 col = mix(vec3(0.14, 0.17, 0.24), vec3(0.74, 0.70, 0.62), ridge * 0.7);
    float alpha = ridge * vFade * hFade * uOpacity * 0.48 * smoothstep(0.90, 0.15, uEdgeOn);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

const EDGE_ON_AXIS_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const EDGE_ON_AXIS_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;
  uniform float uEdgeOn;

  void main() {
    if (uEdgeOn < 0.01) discard;
    vec2 p = vUv * 2.0 - 1.0;

    float core = exp(-abs(p.x) * 165.0);
    float innerGlow = exp(-abs(p.x) * 36.0) * 0.45;
    float outerAura = exp(-abs(p.x) * 9.0) * 0.10;
    float vertMask = smoothstep(0.98, 0.74, abs(p.y));

    float serifTop = exp(-pow((p.y - 0.78) * 72.0, 2.0)) * exp(-abs(p.x) * 7.0) * 0.95;
    float serifBot = exp(-pow((p.y + 0.78) * 72.0, 2.0)) * exp(-abs(p.x) * 7.0) * 0.95;
    float waistLine = exp(-pow(p.y * 135.0, 2.0)) * exp(-abs(p.x) * 1.4) * 0.65;
    float centerNode = exp(-length(vec2(p.x * 16.0, p.y * 16.0)) * 2.8) * 1.05;
    float spineTicks = smoothstep(0.96, 0.999, abs(sin(p.y * 28.0))) * exp(-abs(p.x) * 26.0) * vertMask * 0.22;
    float ghostCircle = exp(-pow((length(vec2(p.x * 0.95, p.y * 1.25)) - 0.62) / 0.006, 2.0)) * 0.10;

    float shimmer = 0.94 + 0.06 * sin(p.y * 16.0 - uTime * 1.4);
    float intensity = ((core * 1.9 + innerGlow + outerAura) * vertMask + serifTop + serifBot + waistLine + centerNode + spineTicks + ghostCircle) * shimmer;

    vec3 col = mix(vec3(0.86, 0.90, 0.96), vec3(0.98, 0.95, 0.86), clamp(core + centerNode * 0.7, 0.0, 1.0)) * intensity;
    float alpha = clamp(intensity * uEdgeOn, 0.0, 1.0);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

/* ============================================================================
 * Helper: Build Hairline Platinum Tower Strings + Pinpoint Diffraction Starbursts
 * ============================================================================ */

function buildTowerStrings(THREE) {
  const group = new THREE.Group();
  group.name = 'tower_diffraction_strings';
  const strings = [];

  for (let i = 0; i < TOWER_STRING_LAYOUT.length; i++) {
    const spec = TOWER_STRING_LAYOUT[i];
    const unitGroup = new THREE.Group();
    unitGroup.position.set(spec.x, 0, spec.z);

    // Hairline vertical platinum diffraction plane (billboarded around Y axis to camera)
    const stringWidth = spec.isPrime ? 1.85 : 1.25;
    const stringGeo = new THREE.PlaneGeometry(stringWidth, spec.height, 1, 24);
    const stringMat = new THREE.ShaderMaterial({
      vertexShader: TOWER_STRING_VERT,
      fragmentShader: TOWER_STRING_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uCollapse: { value: 0 },
        uEdgeOn: { value: 0 },
        uIsPrime: { value: spec.isPrime ? 1.0 : 0.0 },
        uCoreColor: { value: new THREE.Vector3(...(spec.isPrime ? [0.98, 0.96, 0.91] : [0.90, 0.93, 0.98])) },
        uAuraColor: { value: new THREE.Vector3(...(spec.isPrime ? [0.80, 0.70, 0.50] : [0.64, 0.70, 0.82])) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const stringMesh = new THREE.Mesh(stringGeo, stringMat);
    unitGroup.add(stringMesh);

    // Pinpoint optical cross-diffraction starburst at exact funnel piercing throat
    const flareSize = spec.isPrime ? 3.2 : 2.1;
    const flareGeo = new THREE.PlaneGeometry(flareSize, flareSize, 1, 1);
    const flareMat = new THREE.ShaderMaterial({
      vertexShader: PIERCING_DIFFRACTION_VERT,
      fragmentShader: PIERCING_DIFFRACTION_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uCollapse: { value: 0 },
        uInversionFactor: { value: 0 },
        uEdgeOn: { value: 0 },
        uIsPrime: { value: spec.isPrime ? 1.0 : 0.0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const flareMesh = new THREE.Mesh(flareGeo, flareMat);
    // Exact throat depth matching vertex shader formula: -depth / sqrt(0.55)
    const throatY = -spec.funnelDepth / Math.sqrt(0.55);
    flareMesh.position.y = throatY;
    unitGroup.add(flareMesh);

    group.add(unitGroup);
    strings.push({
      spec,
      throatY,
      group: unitGroup,
      stringMesh,
      stringMat,
      flareMesh,
      flareMat,
    });
  }

  return { group, strings };
}

/* ============================================================================
 * 8. Parallel-Transport Holonomy Reference Light String (∇_γ̇ V = 0)
 *    Displays initial baseline tick (θ = 0), transported platinum light string
 *    at Δθ_holonomy, and delicate swept geometric-phase arc whisper.
 * ============================================================================ */

const HOLONOMY_GAUGE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const HOLONOMY_GAUGE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;
  uniform float uHolonomyPhase;
  uniform float uEdgeOn;
  uniform float uInversionFactor;
  uniform float uCollapse;

  const float PI = 3.14159265359;
  const float TAU = 6.28318530718;

  void main() {
    if (uEdgeOn > 0.88) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0 || r < 0.04) discard;

    float ang = atan(p.y, p.x); // [-PI, PI]
    float ringR = 0.62;

    // Ultra-fine engraved reference compass ring & watchmaker degree ticks
    float ringLine = exp(-pow((r - ringR) / 0.0042, 2.0)) * 0.34;
    float majorTicks = smoothstep(0.986, 0.9995, abs(cos(ang * 6.0)))
                     * smoothstep(ringR - 0.042, ringR - 0.010, r)
                     * smoothstep(ringR + 0.042, ringR + 0.010, r) * 0.48;
    float minorTicks = smoothstep(0.975, 0.999, abs(cos(ang * 36.0)))
                     * smoothstep(ringR - 0.020, ringR - 0.004, r)
                     * smoothstep(ringR + 0.020, ringR + 0.004, r) * 0.24;

    // Fixed initial baseline hairline (θ_0 = 0, +X axis) in muted antique champagne-gold
    float baseDist = abs(p.y);
    float baseMask = step(0.08, p.x) * smoothstep(ringR + 0.06, ringR - 0.02, p.x);
    float baseString = exp(-baseDist * 175.0) * baseMask * 0.78;
    float baseTick = exp(-length(p - vec2(ringR, 0.0)) * 34.0) * 0.95;

    // Live parallel-transported platinum reference light string rotated by Δθ_holonomy
    float cH = cos(uHolonomyPhase);
    float sH = sin(uHolonomyPhase);
    vec2 dirH = vec2(cH, sH);
    vec2 perpH = vec2(-sH, cH);
    float alongH = dot(p, dirH);
    float acrossH = abs(dot(p, perpH));
    float curMask = smoothstep(0.05, 0.12, alongH) * smoothstep(ringR + 0.10, ringR - 0.01, alongH);
    float curCore = exp(-acrossH * 195.0) * curMask * 1.85;
    float curAura = exp(-acrossH * 36.0) * curMask * 0.44;
    float curTip = exp(-length(p - dirH * ringR) * 28.0) * 1.50;
    float curTipCross = (exp(-acrossH * 135.0) * exp(-abs(alongH - ringR) * 14.0)
                       + exp(-abs(alongH - ringR) * 135.0) * exp(-acrossH * 14.0)) * 0.85;

    // Delicate swept phase arc between 0 and Δθ_holonomy (wrapped into [-PI, PI])
    float wrappedPhase = mod(uHolonomyPhase + PI, TAU) - PI;
    float arcMask = 0.0;
    if (abs(wrappedPhase) > 0.015) {
      float lo = min(0.0, wrappedPhase);
      float hi = max(0.0, wrappedPhase);
      float inSpan = step(lo, ang) * step(ang, hi);
      float arcBand = exp(-pow((r - (ringR - 0.032)) / 0.014, 2.0));
      arcMask = inSpan * arcBand * 0.82;
    }

    vec3 champagne = vec3(0.84, 0.72, 0.50);
    vec3 platinum = vec3(0.95, 0.96, 0.99);
    vec3 silverArc = vec3(0.76, 0.84, 0.96);

    float pulse = 0.94 + 0.06 * sin(uTime * 1.5);
    vec3 col = champagne * (ringLine * 0.75 + majorTicks + minorTicks + baseString + baseTick)
             + platinum * (curCore + curAura + curTip + curTipCross) * pulse
             + silverArc * arcMask;

    float alpha = clamp(
      ringLine + majorTicks + minorTicks + baseString + baseTick
      + curCore + curAura + curTip + curTipCross + arcMask,
      0.0, 0.96
    );
    alpha *= smoothstep(0.86, 0.14, uEdgeOn) * smoothstep(0.62, 0.12, uInversionFactor) * (1.0 - uCollapse * 0.78);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

/* ============================================================================
 * 9. 4-Layer Recursive Self-Intersecting Casson Handles (Collapsed Tower State)
 *    T_{n+1} = Attach(T_n, K_n), depths 0..3 with plumbing double-point clasps;
 *    converges into directional-field singularities on the membrane (zero diamonds/stairs).
 * ============================================================================ */

const CASSON_HANDLE_VERT = /* glsl */ `
  attribute vec3 aHandleMeta; // (depthNorm 0..1, tParam 0..1, claspWeight 0..1)
  attribute vec3 aAnchorPos;  // fractured tower base (x, y, z)

  uniform float uTime;
  uniform float uCollapse;
  uniform float uEdgeOn;
  uniform float uInversionFactor;
  uniform mat4 uSO4;

  varying float vDepthNorm;
  varying float vTParam;
  varying float vClasp;
  varying float vGrowVis;
  varying float vAnchorDist;
  varying float vCamDepth;

  void main() {
    vDepthNorm = aHandleMeta.x;
    vTParam = aHandleMeta.y;
    vClasp = aHandleMeta.z;

    // Progressive recursive unfolding: layer 0 blooms first, layers 1..3 cascade outward
    float layerStart = vDepthNorm * 0.42;
    float grow = smoothstep(layerStart, min(1.0, layerStart + 0.48), uCollapse);
    vGrowVis = grow;
    vAnchorDist = length(position - aAnchorPos);

    vec3 local = position - aAnchorPos;
    // Gentle 4D SO(4) topological twist coupling on the higher recursive branches
    vec4 q4 = vec4(local.x, local.y, local.z, 0.35 * (1.0 + vDepthNorm));
    vec4 rq = uSO4 * q4;
    local = mix(local, rq.xyz, 0.18 * (0.35 + vDepthNorm));

    // Subtle organic topological tremor along the fractured handle loops
    float wave = sin(vTParam * 18.8495 - uTime * (1.1 + vDepthNorm * 0.9) + aAnchorPos.x);
    local += normalize(local + vec3(0.001, 0.01, 0.001)) * (0.045 * wave * (0.4 + vDepthNorm));

    // Scale out from fractured tower anchor as uCollapse rises
    vec3 p = aAnchorPos + local * grow;
    // Edge-on and inversion attenuation
    p.y *= mix(1.0, 0.05, uEdgeOn);

    vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
    vCamDepth = clamp(1.0 - (-mvPos.z - 5.0) / 54.0, 0.26, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CASSON_HANDLE_FRAG = /* glsl */ `
  precision highp float;
  varying float vDepthNorm;
  varying float vTParam;
  varying float vClasp;
  varying float vGrowVis;
  varying float vAnchorDist;
  varying float vCamDepth;

  uniform float uTime;
  uniform float uCollapse;
  uniform float uEdgeOn;
  uniform float uInversionFactor;

  void main() {
    if (uCollapse < 0.01 || vGrowVis < 0.01 || uEdgeOn > 0.88) discard;

    float wavePhase = vTParam * 12.56637 - uTime * 1.5 + vDepthNorm * 5.0;
    float travel = 0.62 + 0.38 * sin(wavePhase);
    float specBead = pow(0.5 + 0.5 * sin(wavePhase * 1.5 + 0.6), 5.0);

    // 3-stop forged-astrolabe metallic progression: warm gold-ivory spine -> champagne platinum -> cool sterling indigo
    vec3 spineGold = vec3(0.98, 0.85, 0.58);
    vec3 champagnePlatinum = vec3(0.91, 0.92, 0.96);
    vec3 sterlingIndigo = vec3(0.58, 0.74, 0.95);
    vec3 claspRoseGold = vec3(1.0, 0.84, 0.50);

    vec3 midMetal = mix(spineGold, champagnePlatinum, smoothstep(0.0, 0.45, vDepthNorm));
    vec3 baseCol = mix(midMetal, sterlingIndigo, smoothstep(0.40, 1.0, vDepthNorm));
    float spineCore = exp(-vDepthNorm * 2.2) * 0.28;
    vec3 col = mix(baseCol, claspRoseGold, clamp(vClasp * 0.95, 0.0, 1.0));
    col = col * (0.82 + 0.30 * travel + vClasp * 0.68 + spineCore) + vec3(1.0, 0.95, 0.86) * specBead * 0.28;

    float coreClear = mix(0.36, 1.0, smoothstep(0.28, 1.45, vAnchorDist));
    float depthWeight = mix(0.42, 0.16, smoothstep(0.0, 1.0, vDepthNorm));
    float alpha = vGrowVis * depthWeight * coreClear * pow(vCamDepth, 1.18) * (0.50 + 0.34 * travel + vClasp * 0.42 + specBead * 0.18);
    alpha *= smoothstep(0.86, 0.14, uEdgeOn) * (1.0 - uInversionFactor * 0.46);

    if (alpha < 0.005) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
  }
`;

/**
 * Procedurally constructs 4 recursive layers (depths 0..3) of self-intersecting
 * Whitehead / Casson handle curves (T_{n+1} = Attach(T_n, K_n)) around each
 * fractured tower axis. Strictly hairline 3D curves — zero polygons/diamonds/stairs.
 */
function buildCassonHandleGeometry(THREE) {
  const segPos = [];
  const segMeta = [];
  const segAnchor = [];

  const maxDepth = 3; // 4 recursive layers: 0, 1, 2, 3

  function emitCassonBranch(anchor, origin, dir, normal, binormal, radius, depth, signTwist) {
    const segs = depth === 0 ? 48 : (depth === 1 ? 36 : (depth === 2 ? 26 : 18));
    const depthNorm = depth / maxDepth;

    // Parametric Whitehead-style kinked double-loop with a true 3D self-intersection clasp at t=0.25 & t=0.75
    const evalPt = (t) => {
      const a = t * Math.PI * 2.0;
      const lobe = Math.sin(a);
      const fig8 = Math.sin(2.0 * a) * 0.52;
      const claspPinch = Math.cos(a);
      // Forward reach along dir, lateral figure-8 self-crossing along binormal, slight twist along normal
      const u = (1.0 - claspPinch) * 0.58 * radius + Math.sin(3.0 * a) * 0.09 * radius;
      const v = (lobe * 0.64 + fig8 * signTwist * 0.42) * radius;
      const w = (Math.sin(2.0 * a) * 0.28 + Math.cos(3.0 * a) * 0.12) * radius * signTwist;
      return [
        origin[0] + dir[0] * u + binormal[0] * v + normal[0] * w,
        origin[1] + dir[1] * u + binormal[1] * v + normal[1] * w,
        origin[2] + dir[2] * u + binormal[2] * v + normal[2] * w,
      ];
    };

    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const p0 = evalPt(t0);
      const p1 = evalPt(t1);
      // Clasp weight peaks near the self-intersection double points (t ≈ 0.25, 0.50, 0.75)
      const c0 = Math.exp(-Math.pow((t0 - 0.5) * 9.5, 2.0)) + 0.65 * Math.exp(-Math.pow((t0 - 0.25) * 11.0, 2.0));
      const c1 = Math.exp(-Math.pow((t1 - 0.5) * 9.5, 2.0)) + 0.65 * Math.exp(-Math.pow((t1 - 0.25) * 11.0, 2.0));

      segPos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
      segMeta.push(depthNorm, t0, Math.min(1.0, c0), depthNorm, t1, Math.min(1.0, c1));
      segAnchor.push(anchor[0], anchor[1], anchor[2], anchor[0], anchor[1], anchor[2]);
    }

    // Recursively attach child kinks K_n at the two plumbing double-point clasps
    if (depth < maxDepth) {
      const attachTs = depth === 0 ? [0.35, 0.68] : [0.38, 0.66];
      for (let k = 0; k < attachTs.length; k++) {
        const at = attachTs[k];
        const childOrigin = evalPt(at);
        const childSign = (k % 2 === 0 ? 1 : -1) * -signTwist;
        // Orthogonalized child frame rotated out of the parent loop plane
        const mixA = 0.62;
        const mixB = 0.78 * childSign;
        const cdRaw = [
          dir[0] * mixA + binormal[0] * mixB + normal[0] * 0.28,
          dir[1] * mixA + binormal[1] * mixB + normal[1] * 0.28 + 0.14 * (depth === 0 ? 1 : -0.4),
          dir[2] * mixA + binormal[2] * mixB + normal[2] * 0.28,
        ];
        const cdLen = Math.hypot(cdRaw[0], cdRaw[1], cdRaw[2]) || 1;
        const cDir = [cdRaw[0] / cdLen, cdRaw[1] / cdLen, cdRaw[2] / cdLen];
        // Cross product for new normal & binormal
        const cnRaw = [
          cDir[1] * dir[2] - cDir[2] * dir[1],
          cDir[2] * dir[0] - cDir[0] * dir[2],
          cDir[0] * dir[1] - cDir[1] * dir[0],
        ];
        const cnLen = Math.hypot(cnRaw[0], cnRaw[1], cnRaw[2]) || 1;
        const cNorm = [cnRaw[0] / cnLen, cnRaw[1] / cnLen, cnRaw[2] / cnLen];
        const cBin = [
          cDir[1] * cNorm[2] - cDir[2] * cNorm[1],
          cDir[2] * cNorm[0] - cDir[0] * cNorm[2],
          cDir[0] * cNorm[1] - cDir[1] * cNorm[0],
        ];
        emitCassonBranch(anchor, childOrigin, cDir, cNorm, cBin, radius * 0.64, depth + 1, childSign);
      }
    }
  }

  for (let i = 0; i < TOWER_STRING_LAYOUT.length; i++) {
    const spec = TOWER_STRING_LAYOUT[i];
    const throatY = -spec.funnelDepth / Math.sqrt(0.55) * 0.48;
    const anchor = [spec.x, throatY, spec.z];
    const primaryCount = spec.isPrime ? 3 : 2;
    const baseRad = spec.isPrime ? 3.85 : 2.35;

    for (let b = 0; b < primaryCount; b++) {
      const az = (b / primaryCount) * Math.PI * 2.0 + i * 0.65;
      const elev = spec.isPrime ? (b % 2 === 0 ? 0.34 : -0.22) : 0.18;
      const dir = [Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)];
      const binormal = [-Math.sin(az), 0.12 * (b % 2 === 0 ? 1 : -1), Math.cos(az)];
      const bLen = Math.hypot(binormal[0], binormal[1], binormal[2]) || 1;
      binormal[0] /= bLen; binormal[1] /= bLen; binormal[2] /= bLen;
      const normal = [
        dir[1] * binormal[2] - dir[2] * binormal[1],
        dir[2] * binormal[0] - dir[0] * binormal[2],
        dir[0] * binormal[1] - dir[1] * binormal[0],
      ];
      emitCassonBranch(anchor, anchor, dir, normal, binormal, baseRad, 0, b % 2 === 0 ? 1 : -1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(segPos, 3));
  geo.setAttribute('aHandleMeta', new THREE.Float32BufferAttribute(segMeta, 3));
  geo.setAttribute('aAnchorPos', new THREE.Float32BufferAttribute(segAnchor, 3));
  return geo;
}


/* ============================================================================
 * 8. Collapsed-Tower Vector Field Defects & Jacobi Geodesic Deviation Ruler
 * ============================================================================ */

const DEFECT_FIELD_VERT = /* glsl */ `
  attribute vec3 aAnchorPos;
  attribute float aTickSign;
  attribute float aTickKind; // 0 = e1 tangent, 1 = e2 orthogonal
  varying float vKind;
  varying float vCollapse;

  uniform float uTime;
  uniform float uCollapse;
  uniform float uCamAzimuth;
  uniform float uHolonomyPhase;
  uniform float uEdgeOn;

  void main() {
    vKind = aTickKind;
    vCollapse = uCollapse;
    vec2 rel = position.xz - aAnchorPos.xz;
    float baseAng = atan(rel.y, rel.x);
    // Non-removable topological winding defect rearrangement as player orbits
    float defectAngle = baseAng * (1.0 + 0.5 * uCollapse) + uCamAzimuth * 0.72 * uCollapse + uHolonomyPhase * 0.85 + aTickKind * 1.5707963;
    float tickLen = (0.34 + 0.14 * sin(uTime * 1.2 + baseAng)) * aTickSign;
    vec3 p = position + vec3(cos(defectAngle) * tickLen, 0.0, sin(defectAngle) * tickLen);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const DEFECT_FIELD_FRAG = /* glsl */ `
  precision highp float;
  varying float vKind;
  varying float vCollapse;
  uniform float uEdgeOn;

  void main() {
    if (vCollapse < 0.02 || uEdgeOn > 0.88) discard;
    vec3 col = vKind < 0.5 ? vec3(0.84, 0.90, 0.98) : vec3(0.95, 0.82, 0.56);
    float alpha = smoothstep(0.02, 0.35, vCollapse) * 0.74 * smoothstep(0.88, 0.15, uEdgeOn);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

function buildTowerDefectFieldGeometry(THREE) {
  const pos = [];
  const anchor = [];
  const sign = [];
  const kind = [];

  for (let i = 0; i < TOWER_STRING_LAYOUT.length; i++) {
    const spec = TOWER_STRING_LAYOUT[i];
    const throatY = -spec.funnelDepth / Math.sqrt(0.55) * 0.36;
    const rings = [1.45, 2.55];
    const count = 8;
    for (let rIdx = 0; rIdx < rings.length; rIdx++) {
      const rr = rings[rIdx] * (spec.isPrime ? 1.25 : 0.92);
      for (let k = 0; k < count; k++) {
        const ang = (k / count) * Math.PI * 2.0 + rIdx * 0.39;
        const cx = spec.x + Math.cos(ang) * rr;
        const cz = spec.z + Math.sin(ang) * rr;
        const cy = throatY + rIdx * 0.35;
        for (let tk = 0; tk < 2; tk++) {
          for (const sgn of [-1.0, 1.0]) {
            pos.push(cx, cy, cz);
            anchor.push(spec.x, throatY, spec.z);
            sign.push(sgn);
            kind.push(tk);
          }
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aAnchorPos', new THREE.Float32BufferAttribute(anchor, 3));
  geo.setAttribute('aTickSign', new THREE.Float32BufferAttribute(sign, 1));
  geo.setAttribute('aTickKind', new THREE.Float32BufferAttribute(kind, 1));
  return geo;
}

const JACOBI_RULER_VERT = /* glsl */ `
  attribute float aRole; // 1.0 = gilded geodesic rail, 0.0 = burnished-silver deviation rung
  attribute float aSParam;
  attribute float aSide;
  varying float vRole;
  varying float vSParam;
  varying float vViewCue;

  uniform float uTime;
  uniform float uInversionFactor;
  uniform float uCollapse;

  void main() {
    vRole = aRole;
    vSParam = aSParam;
    // Dynamic Jacobi compression / stretching modulation along geodesic arc
    float dynBreath = 1.0 + 0.18 * sin(uTime * 0.85 - aSParam * 6.2831853) + uCollapse * 0.14 * cos(aSParam * 9.42);
    vec3 p = position;
    p.z += aSide * 0.22 * (dynBreath - 1.0);
    p.y += uInversionFactor * 0.65 * sin(aSParam * 3.14159265);
    vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
    vViewCue = clamp(1.0 - (-mvPos.z - 6.0) / 56.0, 0.30, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const JACOBI_RULER_FRAG = /* glsl */ `
  precision highp float;
  varying float vRole;
  varying float vSParam;
  varying float vViewCue;
  uniform float uTime;
  uniform float uAbstraction;
  uniform float uEdgeOn;
  uniform float uRevelation;

  void main() {
    if (uEdgeOn > 0.90) discard;
    float arcBell = sin(clamp(vSParam, 0.0, 1.0) * 3.14159265);
    float edgeFade = smoothstep(0.0, 0.24, arcBell);
    float vernierGlint = pow(0.5 + 0.5 * sin(vSParam * 12.56637 - uTime * 1.1), 4.0);

    // Warm champagne-gold center graduating to cool platinum-ivory rails; antique silver-blue vernier rungs
    vec3 railGold = vec3(0.97, 0.84, 0.56);
    vec3 railPlatinum = vec3(0.86, 0.91, 0.97);
    vec3 rungSilver = vec3(0.54, 0.66, 0.82);
    vec3 rungBrass = vec3(0.82, 0.72, 0.52);

    vec3 railCol = mix(railPlatinum, railGold, arcBell * 0.78) + vec3(1.0, 0.96, 0.88) * vernierGlint * 0.22;
    vec3 rungCol = mix(rungSilver, rungBrass, arcBell * 0.42);
    vec3 col = vRole > 0.5 ? railCol : rungCol;

    float baseAlpha = vRole > 0.5 ? (0.80 + 0.14 * vernierGlint) : (0.38 + 0.14 * arcBell);
    float obsGain = mix(0.45, 1.0, clamp(uRevelation, 0.0, 1.0));
    float alpha = baseAlpha * edgeFade * pow(vViewCue, 1.15) * obsGain * smoothstep(0.12, 0.72, uAbstraction) * smoothstep(0.90, 0.15, uEdgeOn);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
  }
`;

function buildJacobiDeviationRulerGeometry(THREE) {
  const segPos = [];
  const segRole = [];
  const segS = [];
  const segSide = [];

  const steps = 64;
  const evalPair = (s) => {
    const x = -11.5 + s * 23.0;
    const zCenter = 5.4 + Math.sin(s * Math.PI * 1.35) * 1.4;
    // Jacobi deviation width xi(s): pinches near curvature well (s ~ 0.48) and flares outside
    const pinch = 1.0 - 0.58 * Math.exp(-Math.pow((s - 0.48) * 4.4, 2.0));
    const halfW = 0.82 * pinch + 0.18 * Math.cos(s * Math.PI * 2.0);
    const y = -0.35 + 0.45 * Math.sin(s * Math.PI);
    return {
      pA: [x, y, zCenter - halfW],
      pB: [x, y, zCenter + halfW],
    };
  };

  for (let i = 0; i < steps; i++) {
    const s0 = i / steps;
    const s1 = (i + 1) / steps;
    const e0 = evalPair(s0);
    const e1 = evalPair(s1);
    // Two ultra-thin ivory-white geodesics
    segPos.push(...e0.pA, ...e1.pA);
    segRole.push(1.0, 1.0);
    segS.push(s0, s1);
    segSide.push(-1.0, -1.0);

    segPos.push(...e0.pB, ...e1.pB);
    segRole.push(1.0, 1.0);
    segS.push(s0, s1);
    segSide.push(1.0, 1.0);

    // Faint dark-silver dynamic deviation rungs every 2 steps
    if (i % 2 === 0 && i > 1 && i < steps - 1) {
      segPos.push(...e0.pA, ...e0.pB);
      segRole.push(0.0, 0.0);
      segS.push(s0, s0);
      segSide.push(-1.0, 1.0);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(segPos, 3));
  geo.setAttribute('aRole', new THREE.Float32BufferAttribute(segRole, 1));
  geo.setAttribute('aSParam', new THREE.Float32BufferAttribute(segS, 1));
  geo.setAttribute('aSide', new THREE.Float32BufferAttribute(segSide, 1));
  return geo;
}

/* ============================================================================
 * Public Factory & Update API
 * ============================================================================ */

export function createNonEuclideanCosmologyShell(THREE, options = {}) {
  const cosmologyModel = options.model || createCosmologyModel({
    mode: 'unfiltered_planes',
    abstraction: options.abstraction ?? 1.0,
    towerState: options.towerState ?? 'active',
    inversionFactor: options.inversionFactor ?? 0.0,
  });
  const sharedSO4Matrix = new THREE.Matrix4();
  sharedSO4Matrix.fromArray(cosmologyModel.so4Matrix);
  const assetBaseUrl = options.assetBaseUrl ?? '';
  const portalMetadata = {
    archetypal_lens: { ...DEFAULT_PORTAL_METADATA.archetypal_lens, ...(options.portalMetadata?.archetypal_lens || {}) },
    liminal_twilight: { ...DEFAULT_PORTAL_METADATA.liminal_twilight, ...(options.portalMetadata?.liminal_twilight || {}) },
    recursive_archive: { ...DEFAULT_PORTAL_METADATA.recursive_archive, ...(options.portalMetadata?.recursive_archive || {}) },
    abstract_hyperbolic_manuscript: { ...DEFAULT_PORTAL_METADATA.abstract_hyperbolic_manuscript, ...(options.portalMetadata?.abstract_hyperbolic_manuscript || {}) },
  };

  const root = new THREE.Group();
  root.name = 'non_euclidean_cosmology_shell';

  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');

  const textures = {
    archetypal_lens: loadPortalPackTextures(THREE, loader, portalMetadata.archetypal_lens, assetBaseUrl),
    liminal_twilight: loadPortalPackTextures(THREE, loader, portalMetadata.liminal_twilight, assetBaseUrl),
    recursive_archive: loadPortalPackTextures(THREE, loader, portalMetadata.recursive_archive, assetBaseUrl),
    abstract_hyperbolic_manuscript: loadPortalPackTextures(THREE, loader, portalMetadata.abstract_hyperbolic_manuscript, assetBaseUrl),
  };

  const primaryLightDir = new THREE.Vector3(0.42, 0.78, -0.46).normalize();

  // 1. Deep Obsidian Abyssal Backdrop
  const abyssUniforms = {
    uManuscriptTex: { value: textures.abstract_hyperbolic_manuscript.sky },
    uTime: { value: 0 },
    uAbstraction: { value: options.abstraction ?? 1.0 },
    uInversionFactor: { value: options.inversionFactor ?? 0.0 },
    uEdgeOn: { value: 0 },
    uPrimaryLightDir: { value: primaryLightDir.clone() },
  };
  const abyssMesh = new THREE.Mesh(
    new THREE.SphereGeometry(140, 48, 32),
    new THREE.ShaderMaterial({
      vertexShader: ABYSS_BACKDROP_VERT,
      fragmentShader: ABYSS_BACKDROP_FRAG,
      uniforms: abyssUniforms,
      side: THREE.BackSide,
      depthWrite: false,
    })
  );
  abyssMesh.renderOrder = -10;
  root.add(abyssMesh);

  // 2. Central 3D Porous Copperplate Tension Membrane + Gravity Funnel Wells + Exotic Knots
  const towerSpecVecs = TOWER_STRING_LAYOUT.map(
    (t) => new THREE.Vector4(t.x, t.z, t.funnelDepth, t.funnelWidth)
  );
  const membraneUniforms = {
    uTime: { value: 0 },
    uAbstraction: { value: options.abstraction ?? 1.0 },
    uInversionFactor: { value: options.inversionFactor ?? 0.0 },
    uCollapse: { value: options.towerState === 'collapsed' ? 1.0 : 0.0 },
    uShadowCoupling: { value: options.shadowCoupling ?? 0.16 },
    uEdgeOn: { value: 0 },
    uInversionRadius: { value: cosmologyModel.metric.inversionRadius },
    uAtlasBlend: { value: 0.0 },
    uSO4: { value: sharedSO4Matrix },
    uTowerSpecs: { value: towerSpecVecs },
  };
  const membraneGeo = new THREE.PlaneGeometry(36, 36, 160, 160);
  membraneGeo.rotateX(-Math.PI * 0.5);
  const membraneMesh = new THREE.Mesh(
    membraneGeo,
    new THREE.ShaderMaterial({
      vertexShader: POROUS_MEMBRANE_VERT,
      fragmentShader: POROUS_MEMBRANE_FRAG,
      uniforms: membraneUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  membraneMesh.renderOrder = 2;
  root.add(membraneMesh);

  // 2b. Condensed Exterior Abyssal Singularity Core (Conformal Inversion)
  const abyssCoreUniforms = {
    uTime: { value: 0 },
    uInversionFactor: { value: options.inversionFactor ?? 0.0 },
    uCollapse: { value: options.towerState === 'collapsed' ? 1.0 : 0.0 },
    uEdgeOn: { value: 0 },
  };
  const abyssCoreMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(15.5, 15.5, 1, 1),
    new THREE.ShaderMaterial({
      vertexShader: INVERTED_ABYSS_CORE_VERT,
      fragmentShader: INVERTED_ABYSS_CORE_FRAG,
      uniforms: abyssCoreUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  abyssCoreMesh.position.set(0, 1.8, 0);
  abyssCoreMesh.renderOrder = 8;
  root.add(abyssCoreMesh);

  // 3. Orthogonal Liquid Shadow Sheets
  const shadowGroup = new THREE.Group();
  shadowGroup.name = 'orthogonal_shadow_sheets';
  const shadowUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0.10 },
    uCollapse: { value: 0.0 },
    uEdgeOn: { value: 0.0 },
  };
  const shadowMat = new THREE.ShaderMaterial({
    vertexShader: SHADOW_SHEET_VERT,
    fragmentShader: SHADOW_SHEET_FRAG,
    uniforms: shadowUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  for (let i = 0; i < 3; i++) {
    const sheetGeo = new THREE.PlaneGeometry(24, 14, 24, 24);
    const sheet = new THREE.Mesh(sheetGeo, shadowMat);
    sheet.rotation.y = (i * Math.PI) / 3 + 0.35;
    sheet.position.y = 1.0;
    sheet.renderOrder = 3;
    shadowGroup.add(sheet);
  }
  root.add(shadowGroup);

  // 4. Eight 3D Stereographic Hopf Fibration Bundles + Interstellar Photon-Ring Halos
  const hopfGroup = new THREE.Group();
  hopfGroup.name = 'hopf_fibration_manifolds';
  const hopfBundles = [];
  const haloPlaneGeo = new THREE.PlaneGeometry(2, 2, 1, 1);

  for (let i = 0; i < HOPF_BUNDLE_LAYOUT.length; i++) {
    const cfg = HOPF_BUNDLE_LAYOUT[i];
    const bundleGroup = new THREE.Group();
    bundleGroup.position.set(...cfg.pos);

    // 4a. Unbounded gravitational photon-ring halo billboard
    const haloUniforms = {
      uMortalSkyTex: { value: textures.archetypal_lens.sky },
      uTime: { value: 0 },
      uAbstraction: { value: options.abstraction ?? 1.0 },
      uInversionFactor: { value: options.inversionFactor ?? 0.0 },
      uEdgeOn: { value: 0 },
      uYawOffset: { value: cfg.yaw },
      uPitchOffset: { value: cfg.pitch },
      uCoreTint: { value: new THREE.Vector3(...cfg.coreTint) },
      uOuterTint: { value: new THREE.Vector3(...cfg.outerTint) },
    };
    const haloMat = new THREE.ShaderMaterial({
      vertexShader: PHOTON_HALO_VERT,
      fragmentShader: PHOTON_HALO_FRAG,
      uniforms: haloUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const haloMesh = new THREE.Mesh(haloPlaneGeo, haloMat);
    haloMesh.scale.set(cfg.scale * 3.1, cfg.scale * 3.1, 1);
    haloMesh.renderOrder = 4;
    bundleGroup.add(haloMesh);

    // 4b. True 3D Stereographic Hopf Fibration (60 interlocking S¹ fibers)
    const fiberGeo = buildHopfRibbonGeometry(THREE, cfg.twist);
    const fiberUniforms = {
      uTime: { value: 0 },
      uPhase4D: { value: cfg.phase4D },
      uSpeed4D: { value: cfg.speed4D },
      uAbstraction: { value: options.abstraction ?? 1.0 },
      uInversionFactor: { value: options.inversionFactor ?? 0.0 },
      uEdgeOn: { value: 0 },
      uSO4: { value: sharedSO4Matrix },
      uCoreTint: { value: new THREE.Vector3(...cfg.coreTint) },
      uOuterTint: { value: new THREE.Vector3(...cfg.outerTint) },
      uAspect: { value: 16 / 9 },
      // World-space rod radius. The bundle is ~1 unit across, so 0.0085 reads as a fine
      // instrument wire up close and never balloons into a neon pipe.
      uWidthWorld: { value: 0.0085 },
      // ~1.4 px half-width floor at 900p. Most fibers in a bundle sit beyond the distance where
      // the world-space width falls under a pixel, so this floor is what keeps the fibration
      // readable as wire instead of dissolving into dotted hairlines.
      uMinHalfWidthNdc: { value: 0.0032 },
    };
    const fiberMat = new THREE.ShaderMaterial({
      vertexShader: HOPF_RIBBON_VERT,
      fragmentShader: HOPF_RIBBON_FRAG,
      uniforms: fiberUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    const fiberLines = new THREE.Mesh(fiberGeo, fiberMat);
    fiberLines.frustumCulled = false;
    fiberLines.scale.setScalar(cfg.scale);
    fiberLines.rotation.set(...cfg.rot);
    fiberLines.renderOrder = 5;
    bundleGroup.add(fiberLines);

    hopfGroup.add(bundleGroup);
    hopfBundles.push({
      cfg,
      group: bundleGroup,
      haloMesh,
      haloUniforms,
      fiberLines,
      fiberUniforms,
      basePos: new THREE.Vector3(...cfg.pos),
    });
  }
  root.add(hopfGroup);

  // 5. Two Gaussian Ink-Wash Rack-Focus Mortal Vistas (100% hidden when abstraction = 1.0)
  const mortalWashGroup = new THREE.Group();
  mortalWashGroup.name = 'mortal_rack_focus_washes';
  const mortalWashes = [];

  const washSpecs = [
    {
      id: 'liminal_twilight',
      meta: portalMetadata.liminal_twilight,
      texPack: textures.liminal_twilight,
      pos: [-9.2, 4.2, 4.0],
      rotY: 0.36,
      scale: [14.5, 13.5],
      fgScale: 1.18,
      seed: 1.37,
      skyYaw: Math.PI * 0.5,
      skyPitch: -0.06,
    },
    {
      id: 'recursive_archive',
      meta: portalMetadata.recursive_archive,
      texPack: textures.recursive_archive,
      pos: [9.8, 3.2, -2.5],
      rotY: -0.42,
      scale: [14.0, 13.2],
      fgScale: 1.25,
      seed: 4.91,
      skyYaw: Math.PI * 0.5,
      skyPitch: -0.34,
    },
  ];

  const washGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
  for (const spec of washSpecs) {
    const uniforms = {
      uMortalSkyTex: { value: spec.texPack.sky },
      uMortalFgTex: { value: spec.texPack.fg },
      uMortalDepthTex: { value: spec.texPack.depth },
      uMortalNormalTex: { value: spec.texPack.normal },
      uTime: { value: 0 },
      uAbstraction: { value: options.abstraction ?? 1.0 },
      uInversionFactor: { value: options.inversionFactor ?? 0.0 },
      uParallaxStrength: { value: spec.meta.parallaxStrength },
      uFgScale: { value: spec.fgScale },
      uEdgeOn: { value: 0 },
      uSeed: { value: spec.seed },
      uSkyYaw: { value: spec.skyYaw },
      uSkyPitch: { value: spec.skyPitch },
      uHostLightDir: { value: primaryLightDir.clone() },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: MORTAL_RACK_FOCUS_VERT,
      fragmentShader: MORTAL_RACK_FOCUS_FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(washGeo, mat);
    mesh.position.set(...spec.pos);
    mesh.rotation.y = spec.rotY;
    mesh.scale.set(spec.scale[0], spec.scale[1], 1);
    mesh.renderOrder = 6;
    mortalWashGroup.add(mesh);
    mortalWashes.push({ spec, mesh, uniforms, basePos: new THREE.Vector3(...spec.pos) });
  }
  root.add(mortalWashGroup);

  // 6. Hairline Platinum Diffraction Tower Strings (ZERO diamonds/octahedra)
  const { group: towersGroup, strings: towerStrings } = buildTowerStrings(THREE);
  towersGroup.renderOrder = 7;
  root.add(towersGroup);

  // 7. Ceremonial Edge-On Vertical Axis 'I'
  const edgeOnUniforms = {
    uTime: { value: 0 },
    uEdgeOn: { value: 0 },
  };
  const edgeOnAxisMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 32, 1, 1),
    new THREE.ShaderMaterial({
      vertexShader: EDGE_ON_AXIS_VERT,
      fragmentShader: EDGE_ON_AXIS_FRAG,
      uniforms: edgeOnUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  edgeOnAxisMesh.renderOrder = 10;
  root.add(edgeOnAxisMesh);

  // 8. Parallel-Transport Holonomy Reference Light String near central membrane
  const holonomyUniforms = {
    uTime: { value: 0 },
    uHolonomyPhase: { value: cosmologyModel.holonomy.accumulatedPhase || 0 },
    uEdgeOn: { value: 0 },
    uInversionFactor: { value: options.inversionFactor ?? 0.0 },
    uCollapse: { value: options.towerState === 'collapsed' ? 1.0 : 0.0 },
  };
  const holonomyGeo = new THREE.PlaneGeometry(19.6, 19.6, 1, 1);
  holonomyGeo.rotateX(-Math.PI * 0.5);
  const holonomyMesh = new THREE.Mesh(
    holonomyGeo,
    new THREE.ShaderMaterial({
      vertexShader: HOLONOMY_GAUGE_VERT,
      fragmentShader: HOLONOMY_GAUGE_FRAG,
      uniforms: holonomyUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  holonomyMesh.position.y = 1.65;
  holonomyMesh.renderOrder = 9;
  root.add(holonomyMesh);

  // 9. 4-Layer Recursive Self-Intersecting Casson Handles (Collapsed State)
  const cassonUniforms = {
    uTime: { value: 0 },
    uCollapse: { value: options.towerState === 'collapsed' ? 1.0 : 0.0 },
    uEdgeOn: { value: 0 },
    uInversionFactor: { value: options.inversionFactor ?? 0.0 },
    uSO4: { value: sharedSO4Matrix },
  };
  const cassonGeo = buildCassonHandleGeometry(THREE);
  const cassonLines = new THREE.LineSegments(
    cassonGeo,
    new THREE.ShaderMaterial({
      vertexShader: CASSON_HANDLE_VERT,
      fragmentShader: CASSON_HANDLE_FRAG,
      uniforms: cassonUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  cassonLines.renderOrder = 8;
  root.add(cassonLines);

  // Collapsed-Tower Vector Field Defects
  const defectGeo = buildTowerDefectFieldGeometry(THREE);
  const defectUniforms = {
    uTime: { value: 0.0 },
    uCollapse: { value: 0.0 },
    uCamAzimuth: { value: 0.0 },
    uHolonomyPhase: { value: 0.0 },
    uEdgeOn: { value: 0.0 },
  };
  const defectMat = new THREE.ShaderMaterial({
    uniforms: defectUniforms,
    vertexShader: DEFECT_FIELD_VERT,
    fragmentShader: DEFECT_FIELD_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const defectLines = new THREE.LineSegments(defectGeo, defectMat);
  defectLines.name = 'collapsedTowerVectorDefects';
  defectLines.visible = false;
  defectLines.renderOrder = 16;
  root.add(defectLines);

  // Jacobi Geodesic Deviation Ruler
  const jacobiGeo = buildJacobiDeviationRulerGeometry(THREE);
  const jacobiUniforms = {
    uTime: { value: 0.0 },
    uInversionFactor: { value: 0.0 },
    uCollapse: { value: 0.0 },
    uAbstraction: { value: 0.0 },
    uEdgeOn: { value: 0.0 },
    uRevelation: { value: 0.5 },
  };
  const jacobiMat = new THREE.ShaderMaterial({
    uniforms: jacobiUniforms,
    vertexShader: JACOBI_RULER_VERT,
    fragmentShader: JACOBI_RULER_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const jacobiLines = new THREE.LineSegments(jacobiGeo, jacobiMat);
  jacobiLines.name = 'jacobiDeviationRuler';
  jacobiLines.renderOrder = 15;
  root.add(jacobiLines);

  const bindPackTextures = () => {
    abyssUniforms.uManuscriptTex.value = textures.abstract_hyperbolic_manuscript.sky;
    for (const bundle of hopfBundles) {
      bundle.haloUniforms.uMortalSkyTex.value = textures.archetypal_lens.sky;
    }
    for (const w of mortalWashes) {
      w.uniforms.uMortalSkyTex.value = w.spec.texPack.sky;
      w.uniforms.uMortalFgTex.value = w.spec.texPack.fg;
      w.uniforms.uMortalDepthTex.value = w.spec.texPack.depth;
      w.uniforms.uMortalNormalTex.value = w.spec.texPack.normal;
    }
  };

  const allPromises = [
    ...textures.archetypal_lens.promises,
    ...textures.liminal_twilight.promises,
    ...textures.recursive_archive.promises,
    ...textures.abstract_hyperbolic_manuscript.promises,
  ];
  const readyPromise = Promise.all(allPromises).then(() => {
    bindPackTextures();
    return true;
  });

  const state = {
    time: 0,
    abstraction: options.abstraction ?? 1.0,
    towerState: options.towerState ?? 'active',
    collapseFactor: options.towerState === 'collapsed' ? 1.0 : 0.0,
    inversionFactor: options.inversionFactor ?? 0.0,
    shadowCoupling: options.shadowCoupling ?? 0.16,
    edgeOnMode: Boolean(options.edgeOnMode),
    edgeOnFactor: options.edgeOnMode ? 1.0 : 0.0,
    focalRiftsActive: options.focalRiftsActive ?? true,
    prevCamDir: new THREE.Vector3(0, 0, -1),
    smoothedAngularVel: 0,
  };

  return {
    root,
    model: cosmologyModel,
    sharedSO4Matrix,
    state,
    textures,
    portalMetadata,
    readyPromise,
    uniforms: {
      abyss: abyssUniforms,
      membrane: membraneUniforms,
      abyssCore: abyssCoreUniforms,
      shadow: shadowUniforms,
      edgeOn: edgeOnUniforms,
      holonomy: holonomyUniforms,
      casson: cassonUniforms,
      defect: defectUniforms,
      jacobi: jacobiUniforms,
    },
    holonomyMesh,
    cassonLines,
    defectLines,
    jacobiLines,
    hopfBundles,
    mortalWashes,
    towerStrings,
    abyssCoreMesh,
    edgeOnAxisMesh,
    primaryLightDir,
    setState(patch = {}) {
      if (patch.abstraction !== undefined) {
        state.abstraction = Math.max(0, Math.min(1, patch.abstraction));
        cosmologyModel.observer.targetAbstraction = state.abstraction;
        if (patch.immediate) cosmologyModel.observer.abstraction = state.abstraction;
      }
      if (patch.towerState !== undefined) {
        state.towerState = patch.towerState;
        cosmologyModel.setTowerState(patch.towerState, Boolean(patch.immediate));
      }
      if (patch.inversionFactor !== undefined) {
        state.inversionFactor = Math.max(0, Math.min(1, patch.inversionFactor));
        cosmologyModel.setInversionFactor(state.inversionFactor);
      }
      if (patch.shadowCoupling !== undefined) state.shadowCoupling = Math.max(0, Math.min(1, patch.shadowCoupling));
      if (patch.edgeOnMode !== undefined) state.edgeOnMode = Boolean(patch.edgeOnMode);
      if (patch.focalRiftsActive !== undefined) state.focalRiftsActive = Boolean(patch.focalRiftsActive);
      if (patch.coordinateAtlas !== undefined) cosmologyModel.setCoordinateAtlas(patch.coordinateAtlas, Boolean(patch.immediate));
      if (patch.immediate) {
        state.collapseFactor = state.towerState === 'collapsed' ? 1.0 : 0.0;
        state.edgeOnFactor = state.edgeOnMode ? 1.0 : 0.0;
      }
    },
    dispose() {
      root.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      for (const pack of Object.values(textures)) {
        ['sky', 'fg', 'depth', 'normal'].forEach((k) => {
          if (pack[k] && pack[k].dispose) pack[k].dispose();
        });
      }
    },
  };
}

export function updateNonEuclideanCosmologyShell(shell, dt = 0.016, context = {}) {
  if (!shell) return;
  const safeDt = Math.min(Math.max(dt || 0.016, 0.0), 0.1);
  const { state, hopfBundles, mortalWashes, towerStrings, abyssCoreMesh, edgeOnAxisMesh } = shell;
  state.time += safeDt;

  const model = shell.model;
  if (model) {
    if (context.syncFromModel !== false) {
      if (context.towerState !== undefined) model.setTowerState(context.towerState, Boolean(context.immediate));
      if (context.inversionFactor !== undefined) model.setInversionFactor(context.inversionFactor);
      if (context.stepModel) {
        stepCosmologyModel(model, safeDt, {
          camera: context.camera,
          immediate: context.immediate,
        });
      }
      state.towerState = model.topology.towerState;
      state.inversionFactor = model.metric.inversionFactor;
      if (context.abstraction !== undefined) {
        state.abstraction = Math.max(0, Math.min(1, context.abstraction));
      }
    }
    if (shell.sharedSO4Matrix && model.so4Matrix) {
      shell.sharedSO4Matrix.fromArray(model.so4Matrix);
    }
  } else {
    if (context.abstraction !== undefined) state.abstraction = Math.max(0, Math.min(1, context.abstraction));
    if (context.towerState !== undefined) state.towerState = context.towerState;
    if (context.inversionFactor !== undefined) state.inversionFactor = Math.max(0, Math.min(1, context.inversionFactor));
  }
  if (context.shadowCoupling !== undefined) state.shadowCoupling = context.shadowCoupling;
  if (context.edgeOnMode !== undefined) state.edgeOnMode = Boolean(context.edgeOnMode);
  if (context.focalRiftsActive !== undefined) state.focalRiftsActive = Boolean(context.focalRiftsActive);

  const targetCollapse = state.towerState === 'collapsed' ? 1.0 : 0.0;
  const lerpRate = context.immediate ? 1.0 : Math.min(1.0, safeDt * 4.0);
  if (model && context.syncFromModel !== false) {
    state.collapseFactor = model.topology.collapseFactor;
  } else {
    state.collapseFactor += (targetCollapse - state.collapseFactor) * lerpRate;
  }

  const camera = context.camera;
  let camEdgeOn = 0.0;
  if (camera) {
    const camPos = camera.position;
    const camLen = Math.max(camPos.length(), 1e-4);
    const absY = Math.abs(camPos.y / camLen);
    if (absY < 0.14) {
      const t = Math.max(0, Math.min(1, (0.14 - absY) / (0.14 - 0.03)));
      camEdgeOn = t * t * (3.0 - 2.0 * t);
    }

    const curDir = camPos.clone().normalize();
    const dotVal = Math.max(-1, Math.min(1, curDir.dot(state.prevCamDir)));
    const angDelta = Math.acos(dotVal) / Math.max(safeDt, 0.008);
    state.smoothedAngularVel += (Math.min(angDelta, 4.0) - state.smoothedAngularVel) * Math.min(1.0, safeDt * 6.0);
    state.prevCamDir.copy(curDir);
  }

  const targetEdgeOn = state.edgeOnMode ? 1.0 : camEdgeOn;
  state.edgeOnFactor += (targetEdgeOn - state.edgeOnFactor) * (context.immediate ? 1.0 : Math.min(1.0, safeDt * 5.0));

  const a = state.abstraction;
  const inv = state.inversionFactor;
  const c = state.collapseFactor;
  const e = state.edgeOnFactor;

  shell.uniforms.abyss.uTime.value = state.time;
  shell.uniforms.abyss.uAbstraction.value = a;
  shell.uniforms.abyss.uInversionFactor.value = inv;
  shell.uniforms.abyss.uEdgeOn.value = e;

  shell.uniforms.membrane.uTime.value = state.time;
  shell.uniforms.membrane.uAbstraction.value = a;
  shell.uniforms.membrane.uInversionFactor.value = inv;
  shell.uniforms.membrane.uCollapse.value = c;
  shell.uniforms.membrane.uShadowCoupling.value = Math.min(1.0, state.shadowCoupling + state.smoothedAngularVel * 0.25 + c * 0.45);
  shell.uniforms.membrane.uEdgeOn.value = e;
  shell.uniforms.membrane.uAtlasBlend.value = context.atlasBlend !== undefined
    ? Number(context.atlasBlend)
    : (model?.metric?.coordinateAtlas?.blend ?? 0.0);

  shell.uniforms.abyssCore.uTime.value = state.time;
  shell.uniforms.abyssCore.uInversionFactor.value = inv;
  shell.uniforms.abyssCore.uCollapse.value = c;
  shell.uniforms.abyssCore.uEdgeOn.value = e;
  abyssCoreMesh.visible = inv > 0.05 && e < 0.92;
  if (camera && abyssCoreMesh.visible) {
    abyssCoreMesh.lookAt(camera.position);
  }

  shell.uniforms.shadow.uTime.value = state.time;
  shell.uniforms.shadow.uCollapse.value = c;
  shell.uniforms.shadow.uEdgeOn.value = e;
  shell.uniforms.shadow.uOpacity.value = Math.min(
    0.48,
    state.shadowCoupling * 0.30 + state.smoothedAngularVel * 0.16 + c * 0.32
  );

  // Update 8 3D Hopf Fibration Bundles
  for (let i = 0; i < hopfBundles.length; i++) {
    const b = hopfBundles[i];
    b.haloUniforms.uTime.value = state.time;
    b.haloUniforms.uAbstraction.value = a;
    b.haloUniforms.uInversionFactor.value = inv;
    b.haloUniforms.uEdgeOn.value = e;

    b.fiberUniforms.uTime.value = state.time;
    b.fiberUniforms.uAbstraction.value = a;
    b.fiberUniforms.uInversionFactor.value = inv;
    b.fiberUniforms.uEdgeOn.value = e;
    if (context.camera && Number.isFinite(context.camera.aspect) && context.camera.aspect > 0) {
      b.fiberUniforms.uAspect.value = context.camera.aspect;
    }

    b.group.visible = e < 0.95;
    const drift = Math.sin(state.time * 0.28 + i * 1.15) * 0.22;
    const invExpand = 1.0 + inv * 0.26;
    b.group.position.set(
      b.basePos.x * invExpand * (1.0 - e * 0.78),
      b.basePos.y * invExpand * (1.0 - e * 0.95) + drift * (1.0 - e),
      b.basePos.z * invExpand * (1.0 - e * 0.78)
    );
    b.fiberLines.rotation.y = b.cfg.rot[1] + state.time * 0.04 * (i % 2 === 0 ? 1 : -1);
    if (camera) {
      b.haloMesh.lookAt(camera.position);
    }
  }

  // Update Gaussian Ink-Wash Mortal Vistas (strictly hidden when abstraction >= 0.92)
  for (let i = 0; i < mortalWashes.length; i++) {
    const w = mortalWashes[i];
    w.uniforms.uTime.value = state.time;
    w.uniforms.uAbstraction.value = a;
    w.uniforms.uInversionFactor.value = inv;
    w.uniforms.uEdgeOn.value = e;
    w.mesh.visible = state.focalRiftsActive && a < 0.92 && e < 0.92;
  }

  // Update Hairline Platinum Diffraction Tower Strings (billboarded around Y)
  for (let i = 0; i < towerStrings.length; i++) {
    const t = towerStrings[i];
    const spec = t.spec;

    const converge = 1.0 - e * (spec.isPrime ? 0.0 : 0.98);
    const invSplay = spec.isPrime ? 1.0 : (1.0 + inv * 1.38);
    t.group.position.set(spec.x * converge * invSplay, 0, spec.z * converge * invSplay);

    t.stringMat.uniforms.uTime.value = state.time;
    t.stringMat.uniforms.uCollapse.value = c;
    t.stringMat.uniforms.uEdgeOn.value = e;

    t.flareMat.uniforms.uTime.value = state.time;
    t.flareMat.uniforms.uCollapse.value = c;
    t.flareMat.uniforms.uInversionFactor.value = inv;
    t.flareMat.uniforms.uEdgeOn.value = e;
    t.flareMesh.position.y = t.throatY * (1.0 - c * 0.52) * (1.0 - inv) * (1.0 - e);
    t.flareMesh.visible = e < 0.90 && inv < 0.78;

    if (camera) {
      const dx = camera.position.x - t.group.position.x;
      const dz = camera.position.z - t.group.position.z;
      t.stringMesh.rotation.y = Math.atan2(dx, dz);
      t.flareMesh.lookAt(camera.position);
    }
  }

  if (model) {
    shell.uniforms.membrane.uInversionRadius.value = model.metric.inversionRadius || 14.0;
  }

  if (shell.uniforms.holonomy && shell.holonomyMesh) {
    shell.uniforms.holonomy.uTime.value = state.time;
    shell.uniforms.holonomy.uHolonomyPhase.value = model ? (model.holonomy.accumulatedPhase || 0) : 0;
    shell.uniforms.holonomy.uEdgeOn.value = e;
    shell.uniforms.holonomy.uInversionFactor.value = inv;
    shell.uniforms.holonomy.uCollapse.value = c;
    shell.holonomyMesh.visible = e < 0.88;
  }

  if (shell.uniforms.casson && shell.cassonLines) {
    shell.uniforms.casson.uTime.value = state.time;
    shell.uniforms.casson.uCollapse.value = c;
    shell.uniforms.casson.uEdgeOn.value = e;
    shell.uniforms.casson.uInversionFactor.value = inv;
    shell.cassonLines.visible = c > 0.01 && e < 0.88;
  }

  if (shell.uniforms.defect && shell.defectLines) {
    shell.uniforms.defect.uTime.value = state.time;
    shell.uniforms.defect.uCollapse.value = c;
    shell.uniforms.defect.uCamAzimuth.value = camera ? Math.atan2(camera.position.x, camera.position.z) : 0.0;
    shell.uniforms.defect.uHolonomyPhase.value = model ? (model.holonomy.accumulatedPhase || 0) : 0;
    shell.uniforms.defect.uEdgeOn.value = e;
    shell.defectLines.visible = c > 0.02 && e < 0.88;
  }

  if (shell.uniforms.jacobi && shell.jacobiLines) {
    shell.uniforms.jacobi.uTime.value = state.time;
    shell.uniforms.jacobi.uInversionFactor.value = inv;
    shell.uniforms.jacobi.uCollapse.value = c;
    shell.uniforms.jacobi.uAbstraction.value = a;
    shell.uniforms.jacobi.uEdgeOn.value = e;
    shell.uniforms.jacobi.uRevelation.value = model?.observation?.revelation ?? 0.65;
    shell.jacobiLines.visible = a > 0.12 && e < 0.90;
  }

  shell.uniforms.edgeOn.uTime.value = state.time;
  shell.uniforms.edgeOn.uEdgeOn.value = e;
  edgeOnAxisMesh.visible = e > 0.01;
  if (camera && edgeOnAxisMesh.visible) {
    const yaw = Math.atan2(camera.position.x, camera.position.z);
    edgeOnAxisMesh.rotation.set(0, yaw, 0);
  }
}
