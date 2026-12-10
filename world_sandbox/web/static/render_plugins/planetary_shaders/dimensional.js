/** 0-texture dimensional canopy shell & wheel-to-tower singularity shaders. */

import * as THREE from "three";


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
