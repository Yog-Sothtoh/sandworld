/**
 * Generic Hemispherical Octahedral Impostor Forest Layer (Three.js ES Module).
 *
 * Renders tens of thousands of real-scale trees in a single draw call per
 * archetype using a camera-facing instanced quad oriented around each
 * instance's local surface normal, 3-tap barycentric hemispherical octahedral
 * atlas blending, dynamic sun + hemisphere lighting from baked view-tangent
 * normal maps, per-instance hue/brightness/scale variation, and smooth
 * altitude/distance dissolution.
 */

import * as THREE from "three";

const DEFAULT_GRID_SIZE = 8;
const DEFAULT_CELL_SIZE = 128;
const DEFAULT_PIVOT_Y_RATIO = 0.5;
const DEFAULT_ORTHO_EXTENT = 1.28;

const IMPOSTOR_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aInstancePos;
  attribute vec3 aInstanceUp;
  attribute vec4 aInstanceMeta; // x: heightScale, y: yawRad, z: hueShift, w: brightScale

  uniform vec3 uCameraPos;
  uniform float uGridSize;
  uniform float uPivotYRatio;
  uniform float uOrthoExtent;
  uniform float uAltitude;
  uniform float uFadeStartAlt;
  uniform float uMaxAlt;
  uniform float uDistFadeStart;
  uniform float uDistFadeEnd;
  uniform float uTime;
  uniform float uWindStrength;

  varying vec2 vLocalUV;
  varying vec2 vOctUV;
  varying vec3 vRight;
  varying vec3 vCamUp;
  varying vec3 vForward;
  varying vec3 vTreeUp;
  varying vec2 vColorJitter; // x: hueShift, y: brightScale
  varying float vFade;

  void main() {
    float heightScale = aInstanceMeta.x;
    float yaw = aInstanceMeta.y;

    vec3 localUp = normalize(aInstanceUp);
    vec3 worldUp = normalize(mat3(modelMatrix) * localUp);
    vec3 worldBase = (modelMatrix * vec4(aInstancePos, 1.0)).xyz;
    vec3 worldCenter = worldBase + worldUp * (heightScale * uPivotYRatio);

    vec3 toCam = uCameraPos - worldCenter;
    float camDist = length(toCam);
    vec3 viewDir = toCam / max(camDist, 1e-5);

    // Smooth altitude and distance fade-out
    float altFade = 1.0 - smoothstep(uFadeStartAlt, max(uMaxAlt, uFadeStartAlt + 1e-3), uAltitude);
    float distFade = 1.0;
    if (uDistFadeEnd > uDistFadeStart) {
      distFade = 1.0 - smoothstep(uDistFadeStart, uDistFadeEnd, camDist);
    }
    float totalFade = altFade * distFade;
    vFade = totalFade;

    // Cull completely dissolved instances outside clip space
    if (totalFade <= 0.004 || heightScale <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vLocalUV = vec2(0.0);
      vOctUV = vec2(0.5);
      vRight = vec3(1.0, 0.0, 0.0);
      vCamUp = vec3(0.0, 1.0, 0.0);
      vForward = vec3(0.0, 0.0, 1.0);
      vTreeUp = worldUp;
      vColorJitter = vec2(0.0, 1.0);
      return;
    }

    // Billboard basis matching the hemispherical octahedral baker
    vec3 upRef = worldUp;
    if (abs(dot(viewDir, upRef)) > 0.9992) {
      upRef = abs(worldUp.z) < 0.9 ? vec3(0.0, 0.0, -1.0) : vec3(1.0, 0.0, 0.0);
    }
    vec3 right = normalize(cross(upRef, viewDir));
    vec3 camUp = normalize(cross(viewDir, right));

    // Per-instance yaw-rotated tangent basis on the curved surface
    vec3 refAxis = abs(worldUp.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 baseEast = normalize(cross(refAxis, worldUp));
    vec3 baseNorth = cross(worldUp, baseEast);
    float cy = cos(yaw);
    float sy = sin(yaw);
    vec3 treeRight = baseEast * cy + baseNorth * sy;
    vec3 treeFwd = -baseEast * sy + baseNorth * cy;

    // Project view direction into tree-local upper hemisphere -> octahedral [0,1]^2
    vec3 localView = vec3(
      dot(viewDir, treeRight),
      max(dot(viewDir, worldUp), 0.0),
      dot(viewDir, treeFwd)
    );
    float l1 = abs(localView.x) + abs(localView.y) + abs(localView.z);
    vec3 oct = localView / max(l1, 1e-5);
    vec2 octUV = vec2(oct.x + oct.z, oct.x - oct.z) * 0.5 + 0.5;

    // Subtle organic wind sway on upper half of the quad
    float sway = 0.0;
    if (uWindStrength > 0.0) {
      float phase = dot(aInstancePos, vec3(0.37, 0.19, 0.53)) + uTime * 1.65;
      sway = sin(phase) * uWindStrength * heightScale * max(0.0, position.y + 0.5);
    }

    float quadSize = heightScale * uOrthoExtent;
    vec3 worldPos = worldCenter
      + right * (position.x * quadSize + sway)
      + camUp * (position.y * quadSize);

    vLocalUV = uv;
    vOctUV = clamp(octUV, 0.0, 1.0);
    vRight = right;
    vCamUp = camUp;
    vForward = viewDir;
    vTreeUp = worldUp;
    vColorJitter = aInstanceMeta.zw;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const IMPOSTOR_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uAlbedoMap;
  uniform sampler2D uNormalMap;
  uniform float uGridSize;
  uniform float uCellSize;
  uniform float uAlphaTest;
  uniform float uBlendCells;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform float uSunIntensity;
  uniform float uAmbientIntensity;

  varying vec2 vLocalUV;
  varying vec2 vOctUV;
  varying vec3 vRight;
  varying vec3 vCamUp;
  varying vec3 vForward;
  varying vec3 vTreeUp;
  varying vec2 vColorJitter;
  varying float vFade;

  // Compute safe half-texel-clamped atlas UV for integer cell (ix, iy)
  vec2 cellAtlasUV(vec2 cellIdx, vec2 localUV) {
    float pad = 0.5 / max(uCellSize, 16.0);
    vec2 safeLocal = clamp(localUV, vec2(pad), vec2(1.0 - pad));
    return (cellIdx + safeLocal) / uGridSize;
  }

  // Fast 4x4 Bayer ordered dither threshold in [0, 1) for artifact-free altitude fade
  float bayer4x4(vec2 fragCoord) {
    vec2 p = mod(floor(fragCoord), 4.0);
    int idx = int(p.x) + int(p.y) * 4;
    if (idx == 0) return 0.0 / 16.0;
    if (idx == 1) return 8.0 / 16.0;
    if (idx == 2) return 2.0 / 16.0;
    if (idx == 3) return 10.0 / 16.0;
    if (idx == 4) return 12.0 / 16.0;
    if (idx == 5) return 4.0 / 16.0;
    if (idx == 6) return 14.0 / 16.0;
    if (idx == 7) return 6.0 / 16.0;
    if (idx == 8) return 3.0 / 16.0;
    if (idx == 9) return 11.0 / 16.0;
    if (idx == 10) return 1.0 / 16.0;
    if (idx == 11) return 9.0 / 16.0;
    if (idx == 12) return 15.0 / 16.0;
    if (idx == 13) return 7.0 / 16.0;
    if (idx == 14) return 13.0 / 16.0;
    return 5.0 / 16.0;
  }

  // Subtle Rodrigues hue rotation in linear RGB around (1,1,1)
  vec3 shiftHue(vec3 col, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    vec3 k = vec3(0.57735027);
    return max(vec3(0.0), col * c + cross(k, col) * s + k * dot(k, col) * (1.0 - c));
  }

  void main() {
    if (vFade <= 0.004) discard;
    if (vFade < 0.995 && bayer4x4(gl_FragCoord.xy) > vFade) discard;

    float maxIdx = uGridSize - 1.0;
    vec2 gridPos = vOctUV * maxIdx;

    vec3 albedo;
    vec3 nrmSample;
    float alpha;

    if (uBlendCells > 0.5) {
      // 3-tap barycentric triangle blend across the octahedral grid
      vec2 baseCell = floor(gridPos);
      vec2 frac = fract(gridPos);

      vec2 cA = min(baseCell, vec2(maxIdx));
      vec2 cB = min(baseCell + (frac.x > frac.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0)), vec2(maxIdx));
      vec2 cC = min(baseCell + vec2(1.0, 1.0), vec2(maxIdx));

      float wA = 1.0 - max(frac.x, frac.y);
      float wB = abs(frac.x - frac.y);
      float wC = min(frac.x, frac.y);

      vec4 aA = vec4(0.0);
      vec3 nA = vec3(0.5, 0.5, 1.0);
      if (wA > 0.01) {
        vec2 uvA = cellAtlasUV(cA, vLocalUV);
        aA = texture2D(uAlbedoMap, uvA);
        nA = texture2D(uNormalMap, uvA).xyz;
      }

      vec4 aB = vec4(0.0);
      vec3 nB = vec3(0.5, 0.5, 1.0);
      if (wB > 0.01) {
        vec2 uvB = cellAtlasUV(cB, vLocalUV);
        aB = texture2D(uAlbedoMap, uvB);
        nB = texture2D(uNormalMap, uvB).xyz;
      }

      vec4 aC = vec4(0.0);
      vec3 nC = vec3(0.5, 0.5, 1.0);
      if (wC > 0.01) {
        vec2 uvC = cellAtlasUV(cC, vLocalUV);
        aC = texture2D(uAlbedoMap, uvC);
        nC = texture2D(uNormalMap, uvC).xyz;
      }

      alpha = aA.a * wA + aB.a * wB + aC.a * wC;
      if (alpha < uAlphaTest) discard;

      float wSum = max(aA.a * wA + aB.a * wB + aC.a * wC, 1e-4);
      albedo = (aA.rgb * (aA.a * wA) + aB.rgb * (aB.a * wB) + aC.rgb * (aC.a * wC)) / wSum;
      nrmSample = (nA * (aA.a * wA) + nB * (aB.a * wB) + nC * (aC.a * wC)) / wSum;
    } else {
      vec2 nearestCell = clamp(floor(gridPos + 0.5), vec2(0.0), vec2(maxIdx));
      vec2 uvN = cellAtlasUV(nearestCell, vLocalUV);
      vec4 aN = texture2D(uAlbedoMap, uvN);
      alpha = aN.a;
      if (alpha < uAlphaTest) discard;
      albedo = aN.rgb;
      nrmSample = texture2D(uNormalMap, uvN).xyz;
    }

    // Per-instance natural hue & brightness variation
    albedo = shiftHue(albedo, vColorJitter.x) * vColorJitter.y;

    // Reconstruct world-space normal from baked view-tangent normal atlas
    vec3 nTS = normalize(nrmSample * 2.0 - 1.0);
    vec3 worldNormal = normalize(
      normalize(vRight) * nTS.x +
      normalize(vCamUp) * nTS.y +
      normalize(vForward) * nTS.z
    );

    vec3 sunDir = normalize(uSunDir);
    float ndl = dot(worldNormal, sunDir);
    // Soft wrap diffuse for volumetric foliage canopy feel
    float wrapDiff = clamp((ndl + 0.38) / 1.38, 0.0, 1.0);
    // Subtle backlit canopy translucency
    float backTrans = pow(clamp(dot(-normalize(vForward), sunDir), 0.0, 1.0), 3.0) * 0.22;

    // Hemisphere ambient lighting aligned to local surface normal
    float hemi = dot(worldNormal, normalize(vTreeUp)) * 0.5 + 0.5;
    vec3 ambient = mix(uGroundColor, uSkyColor, hemi) * uAmbientIntensity;

    vec3 litColor = albedo * (ambient + uSunColor * (wrapDiff * uSunIntensity + backTrans));

    gl_FragColor = vec4(litColor, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function _hashFloat(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453123;
  return x - Math.floor(x);
}

function _configureAtlasTexture(tex, isColor) {
  if (!tex) return null;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = true;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  } else {
    tex.colorSpace = THREE.NoColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function _buildInstanceBuffers(opts) {
  const instances = opts.instances;
  const defaultScale = Number.isFinite(opts.defaultScale) ? opts.defaultScale : 1.0;
  const scaleJitter = Number.isFinite(opts.scaleJitter) ? opts.scaleJitter : 0.28;
  const hueJitterRange = Number.isFinite(opts.hueJitterRange) ? opts.hueJitterRange : 0.14;
  const brightJitterRange = Number.isFinite(opts.brightJitterRange) ? opts.brightJitterRange : 0.16;
  const sphericalNormals = Boolean(opts.sphericalNormals);

  let count = 0;
  let posArr;
  let upArr;
  let metaArr;

  if (Array.isArray(instances)) {
    count = instances.length;
    posArr = new Float32Array(count * 3);
    upArr = new Float32Array(count * 3);
    metaArr = new Float32Array(count * 4);

    for (let i = 0; i < count; i++) {
      const it = instances[i];
      const x = Number(it.x) || 0;
      const y = Number(it.y) || 0;
      const z = Number(it.z) || 0;
      posArr[i * 3] = x;
      posArr[i * 3 + 1] = y;
      posArr[i * 3 + 2] = z;

      let nx = it.nx;
      let ny = it.ny;
      let nz = it.nz;
      if (nx === undefined || ny === undefined || nz === undefined) {
        if (sphericalNormals) {
          const len = Math.hypot(x, y, z) || 1;
          nx = x / len;
          ny = y / len;
          nz = z / len;
        } else {
          nx = 0;
          ny = 1;
          nz = 0;
        }
      }
      upArr[i * 3] = nx;
      upArr[i * 3 + 1] = ny;
      upArr[i * 3 + 2] = nz;

      const r1 = _hashFloat(i + 1.17);
      const r2 = _hashFloat(i * 1.73 + 19.3);
      const r3 = _hashFloat(i * 2.41 + 47.9);
      const r4 = _hashFloat(i * 3.13 + 83.1);

      const sc = Number.isFinite(it.scale)
        ? it.scale
        : defaultScale * (1.0 + (r1 * 2.0 - 1.0) * scaleJitter);
      const yaw = Number.isFinite(it.yaw) ? it.yaw : r2 * Math.PI * 2.0;
      const hue = Number.isFinite(it.hue) ? it.hue : (r3 * 2.0 - 1.0) * hueJitterRange;
      const bright = Number.isFinite(it.brightness)
        ? it.brightness
        : 1.0 + (r4 * 2.0 - 1.0) * brightJitterRange;

      metaArr[i * 4] = sc;
      metaArr[i * 4 + 1] = yaw;
      metaArr[i * 4 + 2] = hue;
      metaArr[i * 4 + 3] = bright;
    }
  } else if (opts.positions instanceof Float32Array) {
    posArr = opts.positions;
    count = Math.floor(posArr.length / 3);
    if (opts.normals instanceof Float32Array && opts.normals.length >= count * 3) {
      upArr = opts.normals;
    } else {
      upArr = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        if (sphericalNormals) {
          const x = posArr[i * 3];
          const y = posArr[i * 3 + 1];
          const z = posArr[i * 3 + 2];
          const len = Math.hypot(x, y, z) || 1;
          upArr[i * 3] = x / len;
          upArr[i * 3 + 1] = y / len;
          upArr[i * 3 + 2] = z / len;
        } else {
          upArr[i * 3 + 1] = 1;
        }
      }
    }

    metaArr = new Float32Array(count * 4);
    const scales = opts.scales instanceof Float32Array ? opts.scales : null;
    const yaws = opts.yaws instanceof Float32Array ? opts.yaws : null;
    const colorJitter = opts.colorJitter instanceof Float32Array ? opts.colorJitter : null;

    for (let i = 0; i < count; i++) {
      const r1 = _hashFloat(i + 1.17);
      const r2 = _hashFloat(i * 1.73 + 19.3);
      const r3 = _hashFloat(i * 2.41 + 47.9);
      const r4 = _hashFloat(i * 3.13 + 83.1);

      metaArr[i * 4] = scales ? scales[i] : defaultScale * (1.0 + (r1 * 2.0 - 1.0) * scaleJitter);
      metaArr[i * 4 + 1] = yaws ? yaws[i] : r2 * Math.PI * 2.0;
      metaArr[i * 4 + 2] = colorJitter ? colorJitter[i * 2] : (r3 * 2.0 - 1.0) * hueJitterRange;
      metaArr[i * 4 + 3] = colorJitter
        ? colorJitter[i * 2 + 1]
        : 1.0 + (r4 * 2.0 - 1.0) * brightJitterRange;
    }
  } else {
    count = 0;
    posArr = new Float32Array(0);
    upArr = new Float32Array(0);
    metaArr = new Float32Array(0);
  }

  return { count, posArr, upArr, metaArr };
}

/**
 * Create a single-draw-call hemispherical octahedral impostor forest layer.
 *
 * @param {object} opts Configuration options.
 * @returns {{ mesh: THREE.InstancedMesh, material: THREE.ShaderMaterial, uniforms: object, count: number, archetype: string, dispose: Function }}
 */
export function createImpostorForestLayer(opts = {}) {
  const loader = opts.textureLoader || new THREE.TextureLoader();

  let albedoTexture = opts.albedoTexture || null;
  let ownedAlbedo = false;
  if (!albedoTexture && opts.albedoUrl) {
    albedoTexture = loader.load(opts.albedoUrl);
    ownedAlbedo = true;
  }
  _configureAtlasTexture(albedoTexture, true);

  let normalTexture = opts.normalTexture || null;
  let ownedNormal = false;
  if (!normalTexture && opts.normalUrl) {
    normalTexture = loader.load(opts.normalUrl);
    ownedNormal = true;
  }
  _configureAtlasTexture(normalTexture, false);

  const { count, posArr, upArr, metaArr } = _buildInstanceBuffers(opts);

  const baseQuad = new THREE.PlaneGeometry(1, 1, 1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = baseQuad.index;
  geometry.attributes.position = baseQuad.attributes.position;
  geometry.attributes.uv = baseQuad.attributes.uv;
  baseQuad.dispose();

  geometry.setAttribute("aInstancePos", new THREE.InstancedBufferAttribute(posArr, 3));
  geometry.setAttribute("aInstanceUp", new THREE.InstancedBufferAttribute(upArr, 3));
  geometry.setAttribute("aInstanceMeta", new THREE.InstancedBufferAttribute(metaArr, 4));
  geometry.instanceCount = count;

  // Compute generous bounding sphere covering all instances
  if (count > 0) {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < count; i++) {
      const x = posArr[i * 3];
      const y = posArr[i * 3 + 1];
      const z = posArr[i * 3 + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    const cx = 0.5 * (minX + maxX);
    const cy = 0.5 * (minY + maxY);
    const cz = 0.5 * (minZ + maxZ);
    const r = Math.hypot(maxX - cx, maxY - cy, maxZ - cz) + (opts.defaultScale || 1.0) * 4.0;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), Math.max(r, 1.0));
  } else {
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.0);
  }

  const sunDir = opts.sunDir
    ? new THREE.Vector3(opts.sunDir.x, opts.sunDir.y, opts.sunDir.z).normalize()
    : new THREE.Vector3(0.55, 0.72, 0.42).normalize();

  const uniforms = {
    uAlbedoMap: { value: albedoTexture },
    uNormalMap: { value: normalTexture },
    uCameraPos: { value: new THREE.Vector3(0, 10, 10) },
    uGridSize: { value: Number(opts.gridSize) || DEFAULT_GRID_SIZE },
    uCellSize: { value: Number(opts.cellSize) || DEFAULT_CELL_SIZE },
    uPivotYRatio: { value: Number.isFinite(opts.pivotYRatio) ? opts.pivotYRatio : DEFAULT_PIVOT_Y_RATIO },
    uOrthoExtent: { value: Number.isFinite(opts.orthoExtent) ? opts.orthoExtent : DEFAULT_ORTHO_EXTENT },
    uAlphaTest: { value: Number.isFinite(opts.alphaTest) ? opts.alphaTest : 0.36 },
    uBlendCells: { value: opts.blendOctahedralCells === false ? 0.0 : 1.0 },
    uAltitude: { value: Number.isFinite(opts.altitude) ? opts.altitude : 0.0 },
    uFadeStartAlt: { value: Number.isFinite(opts.fadeStartAlt) ? opts.fadeStartAlt : 120.0 },
    uMaxAlt: { value: Number.isFinite(opts.maxAlt) ? opts.maxAlt : 260.0 },
    uDistFadeStart: { value: Number.isFinite(opts.distanceFadeStart) ? opts.distanceFadeStart : 0.0 },
    uDistFadeEnd: { value: Number.isFinite(opts.distanceFadeEnd) ? opts.distanceFadeEnd : 0.0 },
    uTime: { value: 0.0 },
    uWindStrength: { value: Number.isFinite(opts.windStrength) ? opts.windStrength : 0.012 },
    uSunDir: { value: sunDir },
    uSunColor: { value: new THREE.Color(opts.sunColor || 0xfff3db) },
    uSkyColor: { value: new THREE.Color(opts.skyColor || 0x82a9d6) },
    uGroundColor: { value: new THREE.Color(opts.groundColor || 0x3b472d) },
    uSunIntensity: { value: Number.isFinite(opts.sunIntensity) ? opts.sunIntensity : 1.35 },
    uAmbientIntensity: { value: Number.isFinite(opts.ambientIntensity) ? opts.ambientIntensity : 0.52 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: IMPOSTOR_VERTEX_SHADER,
    fragmentShader: IMPOSTOR_FRAGMENT_SHADER,
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
    depthTest: true,
  });

  // Use THREE.InstancedMesh with count=1 identity matrix wrapper around our
  // custom InstancedBufferGeometry, or standard InstancedMesh with count.
  // InstancedMesh sets gl.drawElementsInstanced(..., mesh.count), so we pass
  // `count` directly and disable frustum culling on the mesh (custom boundingSphere
  // already accounts for all instances).
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(count, 1));
  mesh.count = count;
  mesh.frustumCulled = opts.frustumCulled === true;
  mesh.name = opts.name || `impostor_forest_${opts.archetype || "generic"}`;

  const layer = {
    mesh,
    material,
    uniforms,
    count,
    archetype: String(opts.archetype || "generic"),
    dispose() {
      geometry.dispose();
      material.dispose();
      if (ownedAlbedo && albedoTexture) albedoTexture.dispose();
      if (ownedNormal && normalTexture) normalTexture.dispose();
    },
  };

  mesh.userData.impostorLayer = layer;
  mesh.userData.impostorUniforms = uniforms;
  return layer;
}

/**
 * Update per-frame camera, lighting, altitude fade, and optional wind time uniforms.
 * Accepts either the layer object returned by `createImpostorForestLayer` or its `.mesh`.
 *
 * @param {object} layer Impostor forest layer or mesh.
 * @param {{ cameraPos?: THREE.Vector3|number[], sunDir?: THREE.Vector3|number[], altitude?: number, time?: number }} params
 */
export function updateImpostorForestUniforms(layer, params = {}) {
  if (!layer) return;
  const uniforms = layer.uniforms || (layer.userData && layer.userData.impostorUniforms);
  if (!uniforms) return;

  const { cameraPos, sunDir, altitude, time } = params;

  if (cameraPos) {
    if (Array.isArray(cameraPos)) {
      uniforms.uCameraPos.value.set(cameraPos[0], cameraPos[1], cameraPos[2]);
    } else if (cameraPos.isVector3 || typeof cameraPos.x === "number") {
      uniforms.uCameraPos.value.set(cameraPos.x, cameraPos.y, cameraPos.z);
    }
  }

  if (sunDir) {
    if (Array.isArray(sunDir)) {
      uniforms.uSunDir.value.set(sunDir[0], sunDir[1], sunDir[2]).normalize();
    } else if (sunDir.isVector3 || typeof sunDir.x === "number") {
      uniforms.uSunDir.value.set(sunDir.x, sunDir.y, sunDir.z).normalize();
    }
  }

  if (Number.isFinite(altitude)) {
    uniforms.uAltitude.value = altitude;
  }

  if (Number.isFinite(time)) {
    uniforms.uTime.value = time;
  }
}
