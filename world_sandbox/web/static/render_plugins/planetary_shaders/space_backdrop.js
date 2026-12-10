/** Deep space starfield & cosmic dust backdrop dome shaders. */

import * as THREE from "three";
import { GLSL_NOISE_LIB } from "./noise_lib.js";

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

