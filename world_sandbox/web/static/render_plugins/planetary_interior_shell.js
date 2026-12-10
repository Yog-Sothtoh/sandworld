/**
 * Generic Planetary Interior Clockwork Lattice & Fractured Crust Plugin (Zero IP Hardcoding).
 *
 * Multi-layer 3D volumetric cutaway planetary interior with true depthWrite occlusion,
 * parallax between concentric skeletal shells, dark-bronze mechanical gear ribs,
 * stepped 3D lithospheric fault wall, and deep internal light attenuation:
 *  - Layer 0: Fractured Cinder Outer Shell + Inner Mantle Wall + 3D Stepped Cutaway Fault Wall + Buttresses
 *  - Layer 1: Outer-Mid Astronomical Armillary & Dark-Bronze Toothed Gear Cage (0.64R - 0.85R, depthWrite: true)
 *  - Layer 2: Deep-Mid Precision Mechanical Skeleton, Gimbal Bearing Nodes & Radial Struts (0.42R - 0.60R, depthWrite: true)
 *  - Layer 3: Abyssal Cavernous Depth-Fog Backdrop (deep nocturnal void with faint receding lattice)
 *  - Layer 4: Deep Resonant Core, Perforated Gold Containment Cage & Inner Sanctum Rings (0.11R - 0.34R)
 */

import * as THREE from "three";

const DEFAULT_CONFIG = {
  archetype: "astral_clockwork_wheels",
  crustIntegrity: 1.0,
  cutawayMode: 0,
  cutawayNormal: [0.0, 1.0, 0.0],
  cutawayOffset: 0.0,
  wheelCount: 5,
  ocularNodeCount: 8,
};

/**
 * Ratchet Clicking Motion Curve ("clicking, not smoothly ticking"):
 *   theta(t) = stepAngle * (floor(f*t) + smoothstep(0.0, 0.22, fract(f*t)))
 *            + recoilAmp * sin(35 * fract(f*t)) * exp(-9 * fract(f*t))
 */
export function evalRatchetAngle(time, freq, stepAngle, recoilAmp = 0.032) {
  const u = time * freq;
  const step = Math.floor(u);
  const f = u - step;
  const tNorm = f < 0.22 ? f / 0.22 : 1.0;
  const smooth = tNorm * tNorm * (3.0 - 2.0 * tNorm);
  const recoil = recoilAmp * Math.sin(35.0 * f) * Math.exp(-9.0 * f);
  return stepAngle * (step + smooth) + recoil;
}

const CUTAWAY_GLSL = /* glsl */ `
uniform int uCutawayMode;
uniform vec3 uCutawayNormal;
uniform float uCutawayOffset;
uniform vec3 uOriginCenter;

bool isCutawayClipped(vec3 worldPos) {
  if (uCutawayMode == 0) return false;
  vec3 rel = worldPos - uOriginCenter;
  if (uCutawayMode == 1) {
    return dot(rel, uCutawayNormal) > uCutawayOffset;
  }
  return (rel.y > uCutawayOffset && rel.z > 0.0);
}
`;

/**
 * Procedurally constructs a sculpted 3D toothed gear wheel with outer teeth,
 * stepped inner rim, recessed channel, hub collar, and tapered radial spokes.
 */
function _buildToothedWheelGeometry(outerR, innerR, thickness, toothCount, spokeCount) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  let vOffset = 0;

  function pushBox(x0, y0, z0, x1, y1, z1, angleZ = 0, radialOffset = 0) {
    const ca = Math.cos(angleZ);
    const sa = Math.sin(angleZ);
    const corners = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ].map(([x, y, z]) => {
      const rx = x + radialOffset;
      return [rx * ca - y * sa, rx * sa + y * ca, z];
    });

    const faces = [
      { idx: [0, 1, 2, 3], n: [0, 0, -1] },
      { idx: [4, 7, 6, 5], n: [0, 0, 1] },
      { idx: [0, 4, 5, 1], n: [0, -1, 0] },
      { idx: [2, 6, 7, 3], n: [0, 1, 0] },
      { idx: [1, 5, 6, 2], n: [1, 0, 0] },
      { idx: [3, 7, 4, 0], n: [-1, 0, 0] },
    ];

    for (const f of faces) {
      const rn = [
        f.n[0] * ca - f.n[1] * sa,
        f.n[0] * sa + f.n[1] * ca,
        f.n[2],
      ];
      for (let k = 0; k < 4; k++) {
        const c = corners[f.idx[k]];
        positions.push(c[0], c[1], c[2]);
        normals.push(rn[0], rn[1], rn[2]);
        uvs.push(k === 1 || k === 2 ? 1 : 0, k >= 2 ? 1 : 0);
      }
      indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
      vOffset += 4;
    }
  }

  function pushAnnulus(rIn, rOut, halfZ, segs) {
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2.0;
      const ca = Math.cos(a), sa = Math.sin(a);
      const u = i / segs;
      positions.push(rIn * ca, rIn * sa, halfZ, rOut * ca, rOut * sa, halfZ);
      normals.push(0, 0, 1, 0, 0, 1);
      uvs.push(u, 0, u, 1);
    }
    const frontStart = vOffset;
    for (let i = 0; i < segs; i++) {
      const b = frontStart + i * 2;
      indices.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
    vOffset += (segs + 1) * 2;

    const backStart = vOffset;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2.0;
      const ca = Math.cos(a), sa = Math.sin(a);
      const u = i / segs;
      positions.push(rIn * ca, rIn * sa, -halfZ, rOut * ca, rOut * sa, -halfZ);
      normals.push(0, 0, -1, 0, 0, -1);
      uvs.push(u, 0, u, 1);
    }
    for (let i = 0; i < segs; i++) {
      const b = backStart + i * 2;
      indices.push(b, b + 3, b + 1, b, b + 2, b + 3);
    }
    vOffset += (segs + 1) * 2;

    const outStart = vOffset;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2.0;
      const ca = Math.cos(a), sa = Math.sin(a);
      const u = i / segs;
      positions.push(rOut * ca, rOut * sa, -halfZ, rOut * ca, rOut * sa, halfZ);
      normals.push(ca, sa, 0, ca, sa, 0);
      uvs.push(u, 0, u, 1);
    }
    for (let i = 0; i < segs; i++) {
      const b = outStart + i * 2;
      indices.push(b, b + 2, b + 3, b, b + 3, b + 1);
    }
    vOffset += (segs + 1) * 2;

    const inStart = vOffset;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2.0;
      const ca = Math.cos(a), sa = Math.sin(a);
      const u = i / segs;
      positions.push(rIn * ca, rIn * sa, -halfZ, rIn * ca, rIn * sa, halfZ);
      normals.push(-ca, -sa, 0, -ca, -sa, 0);
      uvs.push(u, 0, u, 1);
    }
    for (let i = 0; i < segs; i++) {
      const b = inStart + i * 2;
      indices.push(b, b + 3, b + 2, b, b + 1, b + 3);
    }
    vOffset += (segs + 1) * 2;
  }

  const segs = Math.max(48, toothCount * 2);
  const span = outerR - innerR;
  const rimWidth = span * 0.24;
  const hubOuter = innerR + span * 0.19;
  const halfZ = thickness * 0.5;

  // Heavy stepped outer rim + inner channel flange + hub collar
  pushAnnulus(outerR - rimWidth, outerR, halfZ, segs);
  pushAnnulus(outerR - rimWidth * 1.48, outerR - rimWidth * 0.96, halfZ * 0.58, segs);
  pushAnnulus(innerR, hubOuter, halfZ * 1.22, Math.max(32, spokeCount * 4));

  // Beveled/stepped gear teeth
  const toothHeight = Math.max(outerR * 0.052, rimWidth * 0.44);
  const toothArc = (Math.PI * 2.0 * outerR) / toothCount;
  const toothHalfW = toothArc * 0.25;
  for (let i = 0; i < toothCount; i++) {
    const a = (i / toothCount) * Math.PI * 2.0;
    pushBox(
      -toothHeight * 0.15, -toothHalfW, -halfZ * 0.86,
      toothHeight, toothHalfW, halfZ * 0.86,
      a, outerR
    );
  }

  // Structural radial spokes with mid-rib gusset collars
  const spokeLen = (outerR - rimWidth) - hubOuter;
  const spokeHalfW = Math.max(outerR * 0.018, thickness * 0.36);
  for (let i = 0; i < spokeCount; i++) {
    const a = (i / spokeCount) * Math.PI * 2.0;
    pushBox(
      0, -spokeHalfW, -halfZ * 0.68,
      spokeLen + rimWidth * 0.25, spokeHalfW, halfZ * 0.68,
      a, hubOuter - rimWidth * 0.08
    );
    const mid = hubOuter + spokeLen * 0.52;
    pushBox(
      -spokeHalfW * 1.2, -spokeHalfW * 2.15, -halfZ * 0.48,
      spokeHalfW * 1.2, spokeHalfW * 2.15, halfZ * 0.48,
      a, mid
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a 3D stepped & beveled cutaway cross-section ring using LatheGeometry
 * so the planetary slice has genuine 3D lithospheric thickness, strata ledges,
 * and bronze collar relief at any viewing angle.
 */
function _buildSteppedCutawayWallGeometry(radius) {
  // Profile in (r, z) plane, rotated around Y then oriented to Z-up
  const pts = [
    new THREE.Vector2(radius * 1.003,  radius * 0.002),
    new THREE.Vector2(radius * 0.992,  radius * 0.005),
    new THREE.Vector2(radius * 0.976, -radius * 0.004),
    new THREE.Vector2(radius * 0.962, -radius * 0.004),
    new THREE.Vector2(radius * 0.950, -radius * 0.015),
    new THREE.Vector2(radius * 0.928, -radius * 0.015),
    new THREE.Vector2(radius * 0.918, -radius * 0.026),
    new THREE.Vector2(radius * 0.892, -radius * 0.026),
    new THREE.Vector2(radius * 0.884, -radius * 0.038),
    new THREE.Vector2(radius * 0.880, -radius * 0.048),
  ];
  const geo = new THREE.LatheGeometry(pts, 128);
  // LatheGeometry revolves around +Y; rotate +90deg around X so it lies in XY with depth along Z
  geo.rotateX(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an opaque, chamfered 3D armillary rib ring (rectangular I-beam-like cross-section)
 * for true 3D silhouette & specular edge catch.
 */
function _buildArmillaryBandGeometry(ringRadius, radialThick, axialWidth, segs = 96) {
  const hr = radialThick * 0.5;
  const hz = axialWidth * 0.5;
  const ch = Math.min(hr, hz) * 0.28;
  // 8-point chamfered octagon profile in XY, swept around Y axis
  const shape = new THREE.Shape();
  shape.moveTo(ringRadius - hr + ch, -hz);
  shape.lineTo(ringRadius + hr - ch, -hz);
  shape.lineTo(ringRadius + hr, -hz + ch);
  shape.lineTo(ringRadius + hr, hz - ch);
  shape.lineTo(ringRadius + hr - ch, hz);
  shape.lineTo(ringRadius - hr + ch, hz);
  shape.lineTo(ringRadius - hr, hz - ch);
  shape.lineTo(ringRadius - hr, -hz + ch);
  shape.closePath();

  const pts = shape.getPoints();
  const geo = new THREE.LatheGeometry(pts, segs);
  geo.rotateX(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Solid Opaque Mechanical Bronze / Gunmetal / Aged Brass Material with:
 *  - True depthWrite: true occlusion
 *  - Radial depth attenuation from planetary interior & core bounce light
 *  - Engraved astronomical tick marks & oxidized patina
 */
function _createBronzeMechanicalMaterial(sharedUniforms, baseTint = 0x7c5e38, highlightTint = 0xc8a464, roughness = 0.36) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...sharedUniforms,
      uBaseTint: { value: new THREE.Color(baseTint) },
      uHighlightTint: { value: new THREE.Color(highlightTint) },
      uRoughness: { value: roughness },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 localPos = vec4(position, 1.0);
        vec3 localNormal = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNormal = mat3(instanceMatrix) * localNormal;
        #endif
        vLocalPos = localPos.xyz;
        vec4 wp = modelMatrix * localPos;
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUTAWAY_GLSL}
      uniform float uTime;
      uniform float uRadius;
      uniform vec3 uSunDir;
      uniform vec3 uBaseTint;
      uniform vec3 uHighlightTint;
      uniform float uRoughness;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float vnoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z
        );
      }

      void main() {
        if (isCutawayClipped(vWorldPos)) discard;

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        if (!gl_FrontFacing) N = -N;

        vec3 rel = vWorldPos - uOriginCenter;
        float distFromCenter = length(rel);
        float rNorm = distFromCenter / max(0.001, uRadius);

        // Subtle engraved degree ticks confined to outer ring faces + cast-metal patina
        float ang = atan(vLocalPos.y, vLocalPos.x);
        float localR = length(vLocalPos.xy) / max(0.001, uRadius);
        float tickMask = smoothstep(0.02, 0.06, abs(fract(localR * 6.0) - 0.5));
        float ticks = smoothstep(0.91, 0.995, abs(sin(ang * 72.0))) * (1.0 - tickMask) * 0.45;
        float patina = vnoise(vLocalPos * (14.0 / max(0.001, uRadius)) + 2.7);
        float fineBrush = vnoise(vec3(ang * 12.0, localR * 48.0, vLocalPos.z * 8.0));

        // Key sunlight + deep internal core point-light attenuation
        vec3 L_sun = normalize(uSunDir);
        vec3 L_core = normalize(-rel + vec3(1e-5));

        float ndlSun = max(0.0, dot(N, L_sun));
        float ndlCore = max(0.0, dot(N, L_core));
        float coreAtten = 1.0 / (1.0 + 3.2 * rNorm * rNorm);

        // Cavity depth attenuation: deeper shells get darker ambient, stronger core warmth
        float cavityAmbient = mix(0.09, 0.28, smoothstep(0.25, 0.95, rNorm));
        // Surfaces facing away from cutaway opening receive darker shadow
        float rimView = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.4);

        vec3 H_sun = normalize(L_sun + V);
        vec3 H_core = normalize(L_core + V);
        float shininess = mix(64.0, 14.0, clamp(uRoughness, 0.0, 1.0));
        float specSun = pow(max(0.0, dot(N, H_sun)), shininess);
        float specCore = pow(max(0.0, dot(N, H_core)), shininess * 0.65);

        vec3 darkUmber = uBaseTint * vec3(0.32, 0.28, 0.25);
        vec3 metalAlbedo = mix(darkUmber, uBaseTint, 0.40 + 0.45 * patina + 0.15 * fineBrush);
        metalAlbedo = mix(metalAlbedo, uHighlightTint, ticks * 0.28 + rimView * 0.22);

        vec3 lit = metalAlbedo * (cavityAmbient + 0.85 * ndlSun);
        // Warm amber-gold illumination radiating from the deep resonant core
        vec3 coreLightCol = vec3(0.95, 0.66, 0.28);
        lit += metalAlbedo * coreLightCol * ndlCore * coreAtten * 1.15;
        lit += uHighlightTint * specSun * 0.72;
        lit += coreLightCol * specCore * coreAtten * 0.65;
        // Cool astronomical steel-silver edge rim on outer silhouette
        lit += vec3(0.55, 0.64, 0.78) * rimView * 0.18 * smoothstep(0.35, 0.92, rNorm);

        gl_FragColor = vec4(lit, 1.0);
      }
    `,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
}

/**
 * Layer 3 Material: Deep Abyssal Cavernous Depth-Fog Backdrop (BackSide sphere).
 * Provides bottomless nocturnal depth behind all opaque 3D ribs without washing out occlusion.
 */
function _createAbyssalLatticeMaterial(sharedUniforms, coreRadius) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...sharedUniforms,
      uCoreRadius: { value: coreRadius },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUTAWAY_GLSL}
      uniform float uTime;
      uniform float uCoreRadius;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      mat2 rot2(float a) {
        float c = cos(a), s = sin(a);
        return mat2(c, -s, s, c);
      }

      vec2 mapAbyssalLattice(vec3 p) {
        float cell = uCoreRadius * 0.44;
        vec3 id = floor(p / cell + 0.5);
        vec3 q = p - cell * id;
        float h = hash31(id);
        q.yz = rot2(h * 3.14159) * q.yz;
        q.xz = rot2(h * 6.28318 + uTime * 0.04) * q.xz;

        float R = cell * 0.36;
        float rTube = cell * 0.028;
        vec2 tVec = vec2(length(q.xy) - R, q.z);
        float dRing = length(tVec) - rTube;
        float dPillar = length(q.xz - vec2(cell * 0.45)) - cell * 0.015;
        return vec2(min(dRing, dPillar), h);
      }

      void main() {
        if (isCutawayClipped(vWorldPos)) discard;

        vec3 ro = cameraPosition - uOriginCenter;
        vec3 rd = normalize(vWorldPos - cameraPosition);

        float b = dot(ro, rd);
        float c = dot(ro, ro) - uCoreRadius * uCoreRadius;
        float disc = b * b - c;
        if (disc < 0.0) discard;
        float sq = sqrt(disc);
        float tNear = max(0.0, -b - sq);
        float tFar  = -b + sq;
        if (tFar <= tNear) discard;

        float t = tNear + uCoreRadius * 0.02;
        vec3 accumCol = vec3(0.015, 0.020, 0.036);
        float stepLimit = min(tFar, tNear + uCoreRadius * 1.85);

        for (int i = 0; i < 10; i++) {
          vec3 pos = ro + rd * t;
          float rFromCenter = length(pos);
          if (rFromCenter < uCoreRadius * 0.30) {
            t += uCoreRadius * 0.08;
            continue;
          }
          vec2 res = mapAbyssalLattice(pos);
          float d = res.x;
          float h = res.y;
          float depthFog = exp(-(t - tNear) / (uCoreRadius * 0.72));
          float glow = (0.009 * uCoreRadius) / (abs(d) + 0.018 * uCoreRadius);
          vec3 cellCol = mix(vec3(0.06, 0.08, 0.14), vec3(0.24, 0.16, 0.08), smoothstep(0.55, 0.95, h));
          accumCol += cellCol * glow * 0.025 * depthFog;
          if (d < 0.005 * uCoreRadius) {
            accumCol += cellCol * 0.16 * depthFog;
            break;
          }
          t += max(d * 0.95, uCoreRadius * 0.085);
          if (t > stepLimit) break;
        }

        gl_FragColor = vec4(accumCol, 1.0);
      }
    `,
    transparent: false,
    depthWrite: true,
    side: THREE.BackSide,
  });
}

/**
 * Layer 0 Material: Domain-Warped Tectonic Fractured Cinder Outer Crust Shell & Inner Mantle Wall.
 */
function _createFracturedCrustMaterial(sharedUniforms, isInnerWall = false) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...sharedUniforms,
      uIsInnerWall: { value: isInnerWall ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uCrustIntegrity;
      uniform float uRadius;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        vec3 nDir = normalize(position);
        float fractureAmt = 1.0 - clamp(uCrustIntegrity, 0.0, 1.0);
        float plateH = hash3(floor(nDir * 3.0));
        float lift = fractureAmt * plateH * uRadius * 0.018;
        vec3 displaced = position + nDir * lift;

        vLocalPos = displaced;
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUTAWAY_GLSL}
      uniform float uCrustIntegrity;
      uniform float uIsInnerWall;
      uniform vec3 uSunDir;
      uniform float uRadius;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      vec3 hash33(vec3 p) {
        p = vec3(
          dot(p, vec3(127.1, 311.7, 74.7)),
          dot(p, vec3(269.5, 183.3, 246.1)),
          dot(p, vec3(113.5, 271.9, 124.6))
        );
        return fract(sin(p) * 43758.5453123);
      }

      float vnoise(vec3 p) {
        vec3 fl = floor(p);
        vec3 fr = fract(p);
        fr = fr * fr * (3.0 - 2.0 * fr);
        float n000 = hash33(fl).x;
        float n100 = hash33(fl + vec3(1,0,0)).x;
        float n010 = hash33(fl + vec3(0,1,0)).x;
        float n110 = hash33(fl + vec3(1,1,0)).x;
        float n001 = hash33(fl + vec3(0,0,1)).x;
        float n101 = hash33(fl + vec3(1,0,1)).x;
        float n011 = hash33(fl + vec3(0,1,1)).x;
        float n111 = hash33(fl + vec3(1,1,1)).x;
        return mix(
          mix(mix(n000, n100, fr.x), mix(n010, n110, fr.x), fr.y),
          mix(mix(n001, n101, fr.x), mix(n011, n111, fr.x), fr.y),
          fr.z
        );
      }

      float fbm3(vec3 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p = p * 2.07 + vec3(3.1, 1.7, 5.3);
          a *= 0.5;
        }
        return v;
      }

      vec3 voronoi3D(vec3 x) {
        vec3 n = floor(x);
        vec3 f = fract(x);
        float md = 8.0;
        vec3 mr = vec3(0.0);
        vec3 mg = vec3(0.0);
        for (int k = -1; k <= 1; k++) {
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec3 g = vec3(float(i), float(j), float(k));
              vec3 o = hash33(n + g);
              vec3 r = g + o - f;
              float d = dot(r, r);
              if (d < md) {
                md = d;
                mr = r;
                mg = g;
              }
            }
          }
        }
        float edgeD = 8.0;
        for (int k = -1; k <= 1; k++) {
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec3 g = mg + vec3(float(i), float(j), float(k));
              vec3 o = hash33(n + g);
              vec3 r = g + o - f;
              if (dot(mr - r, mr - r) > 0.0001) {
                edgeD = min(edgeD, dot(0.5 * (mr + r), normalize(r - mr)));
              }
            }
          }
        }
        float cellId = hash33(n + mg).x;
        return vec3(edgeD, cellId, sqrt(md));
      }

      void main() {
        if (isCutawayClipped(vWorldPos)) discard;

        vec3 dir = normalize(vLocalPos);
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        if (!gl_FrontFacing) N = -N;

        float fineNoise = fbm3(dir * 16.0);
        float macroNoise = fbm3(dir * 4.5);
        float microGrain = vnoise(dir * 34.0);
        vec3 sunD = normalize(uSunDir);
        float h0 = macroNoise * 0.62 + fineNoise * 0.38;
        float slopeLight = 0.0;
        if (uIsInnerWall < 0.5) {
          float eps = 0.018;
          float hSun = fbm3((dir + sunD * eps) * 4.5) * 0.62 + vnoise((dir + sunD * eps) * 16.0) * 0.38;
          slopeLight = clamp((h0 - hSun) * 6.5, -0.35, 0.35);
        }

        float shatter = 1.0 - clamp(uCrustIntegrity, 0.0, 1.0);
        float edgeDist = 1.0;
        float breakLip = 0.0;
        if (uCutawayMode == 0 && shatter > 0.005) {
          float warpX = fbm3(dir * 5.2 + vec3(1.1, 4.3, 2.7)) - 0.5;
          float warpY = fbm3(dir * 5.2 + vec3(7.4, 2.1, 6.2)) - 0.5;
          float warpZ = fbm3(dir * 5.2 + vec3(3.9, 8.5, 1.4)) - 0.5;
          vec3 warpedDir = dir * 3.1 + vec3(warpX, warpY, warpZ) * 0.55;
          vec3 vor = voronoi3D(warpedDir);
          edgeDist = vor.x;
          float cellHash = vor.y;
          float frontBias = smoothstep(-0.10, 0.85, dir.z * 0.82 + dir.x * 0.18 + (macroNoise - 0.5) * 0.55);
          float jagged = (fineNoise - 0.5) * 0.20 + (microGrain - 0.5) * 0.08;
          float plateSurvival = cellHash * 0.46 + (1.0 - frontBias) * 0.64 + jagged;
          float threshold = shatter * 0.88;
          float fissureW = shatter * (0.055 + 0.045 * fineNoise);

          if (plateSurvival < threshold || edgeDist < fissureW) {
            discard;
          }
          float nearBreak = smoothstep(threshold + 0.048, threshold, plateSurvival);
          float nearFissure = smoothstep(fissureW + 0.028, fissureW, edgeDist);
          breakLip = max(nearBreak, nearFissure);
        }

        float ndl = dot(N, sunD);
        float diffuse = smoothstep(-0.18, 0.88, ndl + slopeLight);
        float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.7);

        vec3 boneAsh    = vec3(0.75, 0.73, 0.69);
        vec3 ashSlate   = vec3(0.41, 0.42, 0.45);
        vec3 charBasalt = vec3(0.16, 0.17, 0.21);

        vec3 outerBase = mix(charBasalt, ashSlate, smoothstep(0.28, 0.64, macroNoise));
        outerBase = mix(outerBase, boneAsh, smoothstep(0.48, 0.82, h0 + (microGrain - 0.5) * 0.18));
        outerBase *= (0.86 + 0.28 * microGrain);

        float stressCrack = 1.0 - smoothstep(0.012, 0.055, edgeDist);
        outerBase *= (1.0 - stressCrack * 0.65);

        // Inner mantle wall: dark volcanic basalt + recessed bronze-gold geological strata ribs
        float strataBands = 0.5 + 0.5 * sin(dir.y * 42.0 + macroNoise * 6.0);
        vec3 innerBasalt = mix(vec3(0.04, 0.05, 0.08), vec3(0.16, 0.14, 0.13), fineNoise);
        vec3 innerBronzeVein = vec3(0.36, 0.26, 0.14) * smoothstep(0.75, 0.96, strataBands) * (1.0 - stressCrack);
        vec3 innerWallCol = innerBasalt + innerBronzeVein * 0.55;

        // Warm bounce from central core onto the concave inner mantle wall
        vec3 rel = vWorldPos - uOriginCenter;
        float coreFacing = max(0.0, dot(N, normalize(-rel + vec3(1e-5))));
        innerWallCol += vec3(0.45, 0.28, 0.11) * coreFacing * 0.22;

        vec3 albedo = mix(outerBase, innerWallCol, uIsInnerWall);

        vec3 lit = albedo * (vec3(0.11, 0.13, 0.18) + vec3(0.96, 0.93, 0.88) * diffuse * (1.0 - uIsInnerWall * 0.55));
        lit += vec3(0.62, 0.72, 0.88) * rim * 0.28 * (1.0 - uIsInnerWall * 0.65);
        vec3 lipCol = mix(vec3(0.78, 0.76, 0.72), vec3(0.84, 0.52, 0.26), 0.45 * fineNoise);
        lit += lipCol * breakLip * 0.42;
        lit += vec3(0.55, 0.44, 0.28) * stressCrack * shatter * 0.24 * (1.0 - uIsInnerWall);

        if (uCutawayMode > 0) {
          float cutDist = uCutawayMode == 1
            ? abs(dot(rel, uCutawayNormal) - uCutawayOffset)
            : min(abs(rel.y - uCutawayOffset), abs(rel.z));
          float cutRim = 1.0 - smoothstep(0.0, uRadius * 0.018, cutDist);
          lit = mix(lit, vec3(0.76, 0.66, 0.48), cutRim * 0.68);
        }

        gl_FragColor = vec4(lit, 1.0);
      }
    `,
    side: isInnerWall ? THREE.BackSide : THREE.FrontSide,
  });
}

function _createCutawayCapRing(radius, sharedUniforms) {
  const geo = _buildSteppedCutawayWallGeometry(radius);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...sharedUniforms },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 localPos = vec4(position, 1.0);
        vec3 localNormal = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNormal = mat3(instanceMatrix) * localNormal;
        #endif
        vLocalPos = localPos.xyz;
        vec4 wp = modelMatrix * localPos;
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uRadius;
      uniform vec3 uSunDir;
      uniform vec3 uOriginCenter;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        if (!gl_FrontFacing) N = -N;

        float r = length(vLocalPos.xy) / max(0.001, uRadius);
        float t = clamp((r - 0.880) / (1.003 - 0.880), 0.0, 1.0);
        float ang = atan(vLocalPos.y, vLocalPos.x);

        // Tectonic strata + riveted bronze fault-wall bands
        float strata = sin(t * 36.0) * 0.5 + 0.5;
        float ticks = smoothstep(0.88, 0.99, abs(sin(ang * 48.0)));
        float grain = hash21(floor(vec2(ang * 40.0, t * 50.0)));

        vec3 deepBasalt  = vec3(0.06, 0.065, 0.085);
        vec3 bronzeBand  = vec3(0.36, 0.25, 0.12);
        vec3 stoneStrata = vec3(0.20, 0.19, 0.18);
        vec3 outerStone  = vec3(0.34, 0.32, 0.29);

        vec3 albedo = mix(deepBasalt, bronzeBand, smoothstep(0.08, 0.38, t));
        albedo = mix(albedo, stoneStrata, smoothstep(0.42, 0.76, t));
        albedo = mix(albedo, outerStone, smoothstep(0.84, 1.0, t));
        albedo *= (0.72 + 0.28 * strata + 0.12 * grain);
        albedo += vec3(0.28, 0.20, 0.09) * ticks * smoothstep(0.10, 0.42, t) * (1.0 - smoothstep(0.55, 0.78, t));

        float ndl = max(0.0, dot(N, normalize(uSunDir)));
        vec3 rel = vWorldPos - uOriginCenter;
        float coreDot = max(0.0, dot(N, normalize(-rel + vec3(1e-5))));
        vec3 H = normalize(normalize(uSunDir) + V);
        float spec = pow(max(0.0, dot(N, H)), 36.0);

        float stepShadow = mix(0.52, 1.0, smoothstep(0.0, 0.28, t));
        vec3 lit = albedo * stepShadow * (0.22 + 0.72 * ndl)
                 + vec3(0.82, 0.54, 0.22) * coreDot * 0.22
                 + vec3(0.76, 0.62, 0.38) * spec * 0.28;

        gl_FragColor = vec4(lit, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "CrustCutawayThicknessRing";
  mesh.visible = false;
  return { mesh, geo, mat };
}

export function createPlanetaryInteriorShell(options = {}) {
  const radius = Number.isFinite(options.radius) ? options.radius : 100.0;
  const cfg = { ...DEFAULT_CONFIG, ...(options.config || {}) };

  const root = new THREE.Group();
  root.name = "PlanetaryInteriorShell";

  const disposables = { geometries: [], materials: [] };

  const sharedUniforms = {
    uTime: { value: 0.0 },
    uRadius: { value: radius },
    uCrustIntegrity: { value: cfg.crustIntegrity },
    uCutawayMode: { value: cfg.cutawayMode },
    uCutawayNormal: { value: new THREE.Vector3(...cfg.cutawayNormal).normalize() },
    uCutawayOffset: { value: cfg.cutawayOffset },
    uOriginCenter: { value: new THREE.Vector3(0, 0, 0) },
    uSunDir: { value: new THREE.Vector3(0.65, 0.48, 0.58).normalize() },
  };

  // Shared solid metallic materials for true 3D occlusion & parallax
  const darkBronzeMat = _createBronzeMechanicalMaterial(sharedUniforms, 0x5c4428, 0xb89254, 0.34);
  const agedBrassMat  = _createBronzeMechanicalMaterial(sharedUniforms, 0x826539, 0xd4b270, 0.28);
  const gunmetalMat   = _createBronzeMechanicalMaterial(sharedUniforms, 0x3a3e48, 0x8690a0, 0.38);
  const copperRibMat  = _createBronzeMechanicalMaterial(sharedUniforms, 0x563826, 0xb8804e, 0.28);
  disposables.materials.push(darkBronzeMat, agedBrassMat, gunmetalMat, copperRibMat);

  // =========================================================================
  // LAYER 0: Fractured Cinder Outer Shell + Inner Mantle + 3D Stepped Fault Wall
  // =========================================================================
  const crustGroup = new THREE.Group();
  crustGroup.name = "FracturedCrustAssembly";

  const outerCrustGeo = new THREE.SphereGeometry(radius * 1.003, 96, 64);
  const outerCrustMat = _createFracturedCrustMaterial(sharedUniforms, false);
  const outerCrustMesh = new THREE.Mesh(outerCrustGeo, outerCrustMat);
  outerCrustMesh.name = "FracturedOuterCrust";
  crustGroup.add(outerCrustMesh);
  disposables.geometries.push(outerCrustGeo);
  disposables.materials.push(outerCrustMat);

  const innerCrustGeo = new THREE.SphereGeometry(radius * 0.885, 80, 56);
  const innerCrustMat = _createFracturedCrustMaterial(sharedUniforms, true);
  const innerCrustMesh = new THREE.Mesh(innerCrustGeo, innerCrustMat);
  innerCrustMesh.name = "FracturedInnerCrustWall";
  crustGroup.add(innerCrustMesh);
  disposables.geometries.push(innerCrustGeo);
  disposables.materials.push(innerCrustMat);

  const cutawayCap = _createCutawayCapRing(radius, sharedUniforms);
  crustGroup.add(cutawayCap.mesh);
  disposables.geometries.push(cutawayCap.geo);
  disposables.materials.push(cutawayCap.mat);

  // Detached tectonic crust flakes for fracture mode
  const shardShape = new THREE.Shape();
  const flakePts = [
    [-1.0, -0.35], [-0.62, -0.92], [0.18, -0.78], [0.95, -0.42],
    [1.12, 0.22], [0.48, 0.88], [-0.28, 0.72], [-0.88, 0.36],
  ];
  shardShape.moveTo(flakePts[0][0] * radius * 0.042, flakePts[0][1] * radius * 0.042);
  for (let i = 1; i < flakePts.length; i++) {
    shardShape.lineTo(flakePts[i][0] * radius * 0.042, flakePts[i][1] * radius * 0.042);
  }
  shardShape.closePath();
  const shardGeo = new THREE.ExtrudeGeometry(shardShape, {
    depth: radius * 0.0085,
    bevelEnabled: true,
    bevelThickness: radius * 0.0025,
    bevelSize: radius * 0.004,
    bevelSegments: 1,
  });
  shardGeo.center();
  const shardMat = new THREE.ShaderMaterial({
    uniforms: { ...sharedUniforms },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = smoothstep(-0.2, 0.88, dot(N, normalize(uSunDir)));
        float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.5);
        vec3 ashCol = mix(vec3(0.20, 0.21, 0.25), vec3(0.68, 0.67, 0.64), ndl);
        vec3 col = ashCol + vec3(0.58, 0.68, 0.84) * rim * 0.32;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const shardCount = 34;
  const shardsMesh = new THREE.InstancedMesh(shardGeo, shardMat, shardCount);
  shardsMesh.name = "DetachedCrustShards";
  const shardMeta = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < shardCount; i++) {
    const phi = Math.acos(1.0 - (2.0 * (i + 0.5)) / shardCount);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const dir = new THREE.Vector3(
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta)
    );
    const baseDist = radius * (1.035 + (i % 6) * 0.024);
    const sc = 0.45 + (i % 5) * 0.24;
    shardMeta.push({ dir, baseDist, sc, phase: i * 1.13 });
    dummy.position.copy(dir).multiplyScalar(baseDist);
    dummy.lookAt(0, 0, 0);
    dummy.rotateZ(i * 0.7);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    shardsMesh.setMatrixAt(i, dummy.matrix);
  }
  shardsMesh.instanceMatrix.needsUpdate = true;
  crustGroup.add(shardsMesh);
  disposables.geometries.push(shardGeo);
  disposables.materials.push(shardMat);

  root.add(crustGroup);

  // =========================================================================
  // LAYER 1: Outer-Mid Astronomical Armillary & Dark-Bronze Gear Rib Cage (0.64R - 0.86R)
  // =========================================================================
  const outerMechGroup = new THREE.Group();
  outerMechGroup.name = "OuterArmillaryAndGearCage";

  // 3 heavy orthogonal & ecliptic 3D armillary meridian bands with real thickness
  const armillaryBandSpecs = [
    { r: 0.845, rThick: 0.026, zWidth: 0.046, euler: [0.0, 0.0, 0.0], mat: darkBronzeMat },
    { r: 0.815, rThick: 0.022, zWidth: 0.040, euler: [Math.PI * 0.5, 0.0, 0.0], mat: agedBrassMat },
    { r: 0.785, rThick: 0.022, zWidth: 0.038, euler: [0.38, Math.PI * 0.5, 0.22], mat: gunmetalMat },
  ];
  for (let i = 0; i < armillaryBandSpecs.length; i++) {
    const sp = armillaryBandSpecs[i];
    const bGeo = _buildArmillaryBandGeometry(radius * sp.r, radius * sp.rThick, radius * sp.zWidth, 96);
    const bMesh = new THREE.Mesh(bGeo, sp.mat);
    bMesh.rotation.set(sp.euler[0], sp.euler[1], sp.euler[2]);
    bMesh.name = `OuterArmillaryBand_${i}`;
    outerMechGroup.add(bMesh);
    disposables.geometries.push(bGeo);
  }

  // Radial lithospheric buttress struts anchoring the outer armillary cage to the inner mantle wall
  const buttressGeo = new THREE.BoxGeometry(radius * 0.024, radius * 0.085, radius * 0.024);
  const buttressDirs = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    [0.707, 0.707, 0], [-0.707, 0.707, 0], [0.707, -0.707, 0], [-0.707, -0.707, 0],
    [0, 0.707, 0.707], [0, -0.707, 0.707], [0, 0.707, -0.707], [0, -0.707, -0.707],
  ];
  const _yAxis = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < buttressDirs.length; i++) {
    const d = new THREE.Vector3(...buttressDirs[i]).normalize();
    const bm = new THREE.Mesh(buttressGeo, gunmetalMat);
    bm.position.copy(d).multiplyScalar(radius * 0.855);
    bm.quaternion.setFromUnitVectors(_yAxis, d);
    outerMechGroup.add(bm);
  }
  disposables.geometries.push(buttressGeo);

  // 5 heavy opaque 3D toothed gear wheels with ratchet clicking motion
  const wheelSpecs = [
    { outerR: 0.835, innerR: 0.62, thick: 0.036, teeth: 48, spokes: 8,  euler: [Math.PI * 0.46, 0.0, 0.14], freq: 0.48, step: Math.PI / 24, dir: 1,  mat: darkBronzeMat },
    { outerR: 0.755, innerR: 0.52, thick: 0.032, teeth: 40, spokes: 10, euler: [0.24, 0.48, 0.68],          freq: 0.62, step: Math.PI / 20, dir: -1, mat: agedBrassMat },
    { outerR: 0.680, innerR: 0.44, thick: 0.030, teeth: 36, spokes: 8,  euler: [-0.74, 0.62, -0.32],        freq: 0.76, step: Math.PI / 18, dir: 1,  mat: copperRibMat },
    { outerR: 0.595, innerR: 0.37, thick: 0.028, teeth: 30, spokes: 6,  euler: [1.14, -0.44, 0.52],         freq: 0.90, step: Math.PI / 15, dir: -1, mat: gunmetalMat },
    { outerR: 0.505, innerR: 0.30, thick: 0.026, teeth: 24, spokes: 6,  euler: [0.35, 1.15, -0.82],         freq: 1.08, step: Math.PI / 12, dir: 1,  mat: agedBrassMat },
  ];

  const animatedWheels = [];
  for (let i = 0; i < wheelSpecs.length; i++) {
    const sp = wheelSpecs[i];
    const pivot = new THREE.Group();
    pivot.rotation.set(sp.euler[0], sp.euler[1], sp.euler[2]);

    const geo = _buildToothedWheelGeometry(
      radius * sp.outerR,
      radius * sp.innerR,
      radius * sp.thick,
      sp.teeth,
      sp.spokes
    );
    const mesh = new THREE.Mesh(geo, sp.mat);
    mesh.name = `ClockworkGearWheel_${i}`;
    pivot.add(mesh);

    outerMechGroup.add(pivot);
    animatedWheels.push({ mesh, freq: sp.freq, step: sp.step, dir: sp.dir });
    disposables.geometries.push(geo);
  }

  // Heavy structural drive spindles spanning the interior
  const spindleGeo = new THREE.CylinderGeometry(radius * 0.011, radius * 0.011, radius * 1.68, 14, 1, false);
  const spindleAxes = [
    [0, 0, 0],
    [0, 0, Math.PI * 0.5],
    [Math.PI * 0.5, 0, 0],
  ];
  for (let i = 0; i < spindleAxes.length; i++) {
    const m = new THREE.Mesh(spindleGeo, gunmetalMat);
    m.rotation.set(...spindleAxes[i]);
    outerMechGroup.add(m);
  }
  disposables.geometries.push(spindleGeo);

  root.add(outerMechGroup);

  // =========================================================================
  // LAYER 2: Deep-Mid Precision Mechanical Meridian Skeleton & Gimbal Nodes (0.38R - 0.58R)
  // =========================================================================
  const midSkeletonGroup = new THREE.Group();
  midSkeletonGroup.name = "DeepMidMechanicalSkeleton";

  // 4 meridian ribs + 2 latitude ribs forming a genuine 3D spherical rib cage around the deep core
  const cageRadius = radius * 0.54;
  for (let i = 0; i < 4; i++) {
    const ribGeo = _buildArmillaryBandGeometry(cageRadius, radius * 0.016, radius * 0.028, 72);
    const ribMesh = new THREE.Mesh(ribGeo, i % 2 === 0 ? copperRibMat : darkBronzeMat);
    ribMesh.rotation.y = (i / 4) * Math.PI;
    ribMesh.name = `MidMeridianRib_${i}`;
    midSkeletonGroup.add(ribMesh);
    disposables.geometries.push(ribGeo);
  }

  const latOffsets = [0.24, -0.24];
  for (let i = 0; i < latOffsets.length; i++) {
    const yOff = latOffsets[i] * radius;
    const latR = Math.sqrt(Math.max(0.01, cageRadius * cageRadius - yOff * yOff));
    const latGeo = _buildArmillaryBandGeometry(latR, radius * 0.014, radius * 0.024, 72);
    const latMesh = new THREE.Mesh(latGeo, agedBrassMat);
    latMesh.rotation.x = Math.PI * 0.5;
    latMesh.position.y = yOff;
    latMesh.name = `MidLatitudeRib_${i}`;
    midSkeletonGroup.add(latMesh);
    disposables.geometries.push(latGeo);
  }

  // 8 3D Astrolabe Gimbal Bearing Nodes mounted on the mid-skeleton intersections (replaces 2D eye stickers)
  const gimbalBezelGeo = _buildToothedWheelGeometry(1.18, 0.86, 0.24, 18, 4);
  const gimbalCoreGeo = new THREE.SphereGeometry(0.46, 20, 16);
  const gimbalRingGeo = _buildArmillaryBandGeometry(0.68, 0.09, 0.14, 36);
  disposables.geometries.push(gimbalBezelGeo, gimbalCoreGeo, gimbalRingGeo);

  const gimbalPlacements = [
    [0.54, 0.0, 0.0], [-0.54, 0.0, 0.0],
    [0.0, 0.0, 0.54], [0.0, 0.0, -0.54],
    [0.36, 0.24, 0.32], [-0.36, 0.24, 0.32],
    [0.36, -0.24, -0.32], [-0.36, -0.24, -0.32],
  ];
  const ocularBezels = [];
  for (let i = 0; i < gimbalPlacements.length; i++) {
    const p = gimbalPlacements[i];
    const node = new THREE.Group();
    node.position.set(p[0] * radius, p[1] * radius, p[2] * radius);
    node.lookAt(node.position.clone().multiplyScalar(2.0));
    node.scale.setScalar(0.068 * radius);

    const bezelMesh = new THREE.Mesh(gimbalBezelGeo, agedBrassMat);
    const innerRing = new THREE.Mesh(gimbalRingGeo, copperRibMat);
    innerRing.rotation.x = 0.5;
    const jewelCore = new THREE.Mesh(gimbalCoreGeo, gunmetalMat);
    node.add(bezelMesh, innerRing, jewelCore);

    midSkeletonGroup.add(node);
    ocularBezels.push({ bezelMesh, freq: 0.65 + (i % 3) * 0.22, dir: i % 2 === 0 ? 1 : -1 });
  }

  root.add(midSkeletonGroup);

  // =========================================================================
  // LAYER 3: Abyssal Cavernous Depth-Fog Backdrop (0.87R BackSide)
  // =========================================================================
  const abyssalRadius = radius * 0.87;
  const abyssalGeo = new THREE.SphereGeometry(abyssalRadius, 48, 36);
  const abyssalMat = _createAbyssalLatticeMaterial(sharedUniforms, abyssalRadius);
  const abyssalMesh = new THREE.Mesh(abyssalGeo, abyssalMat);
  abyssalMesh.name = "AbyssalInfiniteWheelSea";
  root.add(abyssalMesh);
  disposables.geometries.push(abyssalGeo);
  disposables.materials.push(abyssalMat);

  // =========================================================================
  // LAYER 4: Deep Resonant Core, Perforated Gold Cage & Inner Sanctum Rings (0.11R - 0.34R)
  // =========================================================================
  const coreGroup = new THREE.Group();
  coreGroup.name = "CoreSingularityAndQuiescentRings";

  const coreGeo = new THREE.SphereGeometry(radius * 0.115, 40, 32);
  const coreMat = new THREE.ShaderMaterial({
    uniforms: { ...sharedUniforms },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uRadius;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 2.2);
        float pulse = 0.88 + 0.12 * sin(uTime * 2.2);

        float ang = atan(vLocalPos.z, vLocalPos.x);
        float band = 0.5 + 0.5 * sin(ang * 10.0 + (vLocalPos.y / max(0.001, uRadius)) * 18.0 - uTime * 1.6);

        float latBand = 0.5 + 0.5 * sin((vLocalPos.y / max(0.001, uRadius)) * 45.0 + ang * 4.0);
        vec3 hotCenter = vec3(0.98, 0.78, 0.38);
        vec3 amberCore = vec3(0.58, 0.28, 0.07);
        vec3 rimBronze = vec3(0.78, 0.52, 0.20);

        vec3 col = mix(amberCore, hotCenter, pow(ndv, 1.8) * pulse);
        col *= (0.82 + 0.26 * band * latBand);
        col = mix(col, rimBronze, fresnel * 0.55);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreGroup.add(coreMesh);
  disposables.geometries.push(coreGeo);
  disposables.materials.push(coreMat);

  // Perforated 3D icosahedral bronze containment cage around the glowing core
  const cageIcoGeo = new THREE.IcosahedronGeometry(radius * 0.148, 1);
  const cageWireGeo = new THREE.EdgesGeometry(cageIcoGeo, 1);
  // Build thick 3D struts along the icosahedral edges so it has real 3D volume
  const edgePos = cageWireGeo.attributes.position;
  const strutGeo = new THREE.CylinderGeometry(radius * 0.0072, radius * 0.0072, 1.0, 8, 1);
  const edgeCount = edgePos.count / 2;
  const coreCageMesh = new THREE.InstancedMesh(strutGeo, darkBronzeMat, edgeCount);
  coreCageMesh.name = "CoreContainmentCage";
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const dirV = new THREE.Vector3();
  const upV = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < edgeCount; i++) {
    pA.fromBufferAttribute(edgePos, i * 2);
    pB.fromBufferAttribute(edgePos, i * 2 + 1);
    mid.addVectors(pA, pB).multiplyScalar(0.5);
    dirV.subVectors(pB, pA);
    const len = dirV.length();
    dirV.normalize();
    dummy.position.copy(mid);
    dummy.quaternion.setFromUnitVectors(upV, dirV);
    dummy.scale.set(1, len, 1);
    dummy.updateMatrix();
    coreCageMesh.setMatrixAt(i, dummy.matrix);
  }
  coreCageMesh.instanceMatrix.needsUpdate = true;
  coreGroup.add(coreCageMesh);
  disposables.geometries.push(cageIcoGeo, cageWireGeo, strutGeo);

  // Restrained warm amber atmospheric halo
  const haloGeo = new THREE.SphereGeometry(radius * 0.195, 36, 28);
  const haloMat = new THREE.ShaderMaterial({
    uniforms: { ...sharedUniforms },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float centerGlow = pow(max(0.0, dot(N, V)), 3.6);
        float pulse = 0.85 + 0.15 * sin(uTime * 1.9);
        vec3 col = mix(vec3(0.72, 0.42, 0.14), vec3(0.96, 0.74, 0.36), centerGlow);
        float alpha = centerGlow * 0.42 * pulse;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  coreGroup.add(haloMesh);
  disposables.geometries.push(haloGeo);
  disposables.materials.push(haloMat);

  // Thick 3D concentric gold-bronze armillary sanctum rings around core
  const sanctumRings = [];
  const ringRadii = [0.22, 0.28, 0.34];
  for (let i = 0; i < ringRadii.length; i++) {
    const r = radius * ringRadii[i];
    const tGeo = _buildArmillaryBandGeometry(r, radius * 0.0085, radius * 0.016, 84);
    const tMesh = new THREE.Mesh(tGeo, i === 1 ? copperRibMat : agedBrassMat);
    tMesh.rotation.set(Math.PI * 0.5 + (i - 1) * 0.35, i * 0.48, 0);
    coreGroup.add(tMesh);
    sanctumRings.push({ mesh: tMesh, speed: (i % 2 === 0 ? 1 : -1) * (0.14 + i * 0.06) });
    disposables.geometries.push(tGeo);
  }

  // Soft circular Gaussian warm-gold sanctuary lantern motes
  const lanternCount = 96;
  const lanternPos = new Float32Array(lanternCount * 3);
  const lanternPhase = new Float32Array(lanternCount);
  for (let i = 0; i < lanternCount; i++) {
    const ringIdx = i % 3;
    const r = radius * ringRadii[ringIdx];
    const a = (i / lanternCount) * Math.PI * 2.0 * 3.0;
    const tilt = (ringIdx - 1) * 0.35;
    lanternPos[i * 3 + 0] = Math.cos(a) * r;
    lanternPos[i * 3 + 1] = Math.sin(a) * r * Math.sin(tilt);
    lanternPos[i * 3 + 2] = Math.sin(a) * r * Math.cos(tilt);
    lanternPhase[i] = i * 0.73;
  }
  const lanternGeo = new THREE.BufferGeometry();
  lanternGeo.setAttribute("position", new THREE.BufferAttribute(lanternPos, 3));
  lanternGeo.setAttribute("aPhase", new THREE.BufferAttribute(lanternPhase, 1));

  const lanternMat = new THREE.ShaderMaterial({
    uniforms: {
      ...sharedUniforms,
      uPointScale: { value: radius * 3.4 },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      uniform float uTime;
      uniform float uPointScale;
      varying float vTwinkle;
      void main() {
        vTwinkle = 0.65 + 0.35 * sin(uTime * 2.2 + aPhase);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(uPointScale / max(1.0, -mvPos.z), 2.0, 9.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vTwinkle;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float r2 = dot(uv, uv);
        if (r2 > 0.25) discard;
        float glow = exp(-r2 * 24.0) * 0.7 + exp(-r2 * 75.0) * 0.8;
        vec3 col = mix(vec3(0.92, 0.65, 0.28), vec3(1.0, 0.92, 0.74), exp(-r2 * 60.0));
        gl_FragColor = vec4(col * vTwinkle, glow * 0.78 * vTwinkle);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const lanternPts = new THREE.Points(lanternGeo, lanternMat);
  coreGroup.add(lanternPts);
  disposables.geometries.push(lanternGeo);
  disposables.materials.push(lanternMat);

  // Precision radial bridge struts linking sanctum rings to the mid-skeleton
  const bridgeGeo = new THREE.BoxGeometry(radius * 0.085, radius * 0.005, radius * 0.008);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2.0;
    const bMesh = new THREE.Mesh(bridgeGeo, darkBronzeMat);
    bMesh.position.set(Math.cos(a) * radius * 0.28, 0, Math.sin(a) * radius * 0.28);
    bMesh.rotation.y = -a;
    coreGroup.add(bMesh);
  }
  disposables.geometries.push(bridgeGeo);

  root.add(coreGroup);

  const _upVec = new THREE.Vector3(0, 0, 1);
  const _tmpQuat = new THREE.Quaternion();

  function _syncCutawayCap() {
    const mode = sharedUniforms.uCutawayMode.value;
    cutawayCap.mesh.visible = mode === 1;
    if (mode === 1) {
      const n = sharedUniforms.uCutawayNormal.value;
      _tmpQuat.setFromUnitVectors(_upVec, n);
      cutawayCap.mesh.quaternion.copy(_tmpQuat);
      cutawayCap.mesh.position.copy(n).multiplyScalar(sharedUniforms.uCutawayOffset.value);
    }
  }
  _syncCutawayCap();

  return {
    object3D: root,
    uniforms: sharedUniforms,
    radius,
    config: cfg,
    _animatedWheels: animatedWheels,
    _ocularBezels: ocularBezels,
    _sanctumRings: sanctumRings,
    _coreCageMesh: coreCageMesh,
    _crustGroup: crustGroup,
    _shardsMesh: shardsMesh,
    _shardMeta: shardMeta,
    _syncCutawayCap,
    _disposables: disposables,
  };
}

export function updatePlanetaryInteriorShell(shell, params = {}) {
  if (!shell || !shell.uniforms) return;
  const u = shell.uniforms;
  const t = Number.isFinite(params.time) ? params.time : u.uTime.value + (params.dt || 0.016);
  u.uTime.value = t;

  if (Number.isFinite(params.crustIntegrity)) {
    u.uCrustIntegrity.value = THREE.MathUtils.clamp(params.crustIntegrity, 0.0, 1.0);
  }
  if (params.cutawayMode !== undefined) {
    u.uCutawayMode.value = params.cutawayMode | 0;
  }
  if (params.cutawayNormal) {
    u.uCutawayNormal.value.set(
      params.cutawayNormal.x ?? params.cutawayNormal[0] ?? 0,
      params.cutawayNormal.y ?? params.cutawayNormal[1] ?? 1,
      params.cutawayNormal.z ?? params.cutawayNormal[2] ?? 0
    ).normalize();
  }
  if (Number.isFinite(params.cutawayOffset)) {
    u.uCutawayOffset.value = params.cutawayOffset;
  }
  if (params.originCenter) {
    u.uOriginCenter.value.copy(params.originCenter);
  }
  if (params.sunDir) {
    u.uSunDir.value.copy(params.sunDir).normalize();
  }

  const integrity = u.uCrustIntegrity.value;
  const cutaway = u.uCutawayMode.value;
  const active = integrity < 0.999 || cutaway > 0 || params.forceVisible === true;
  shell.object3D.visible = active;
  if (!active) return;

  shell._crustGroup.visible = params.showCrust !== false;
  shell._syncCutawayCap();

  const shatter = 1.0 - integrity;
  shell._shardsMesh.visible = cutaway === 0 && shatter > 0.12 && params.showCrust !== false;
  if (shell._shardsMesh.visible) {
    const dummy = new THREE.Object3D();
    for (let i = 0; i < shell._shardMeta.length; i++) {
      const m = shell._shardMeta[i];
      const drift = m.baseDist + shatter * shell.radius * 0.055 * (0.6 + 0.4 * Math.sin(t * 0.35 + m.phase));
      dummy.position.copy(m.dir).multiplyScalar(drift);
      dummy.lookAt(0, 0, 0);
      dummy.rotateZ(m.phase + t * 0.04);
      dummy.scale.setScalar(m.sc * THREE.MathUtils.clamp(shatter * 1.35, 0.25, 1.05));
      dummy.updateMatrix();
      shell._shardsMesh.setMatrixAt(i, dummy.matrix);
    }
    shell._shardsMesh.instanceMatrix.needsUpdate = true;
  }

  for (let i = 0; i < shell._animatedWheels.length; i++) {
    const w = shell._animatedWheels[i];
    w.mesh.rotation.z = evalRatchetAngle(t, w.freq, w.step) * w.dir;
  }

  for (let i = 0; i < shell._ocularBezels.length; i++) {
    const b = shell._ocularBezels[i];
    b.bezelMesh.rotation.z = evalRatchetAngle(t, b.freq, Math.PI / 18, 0.025) * b.dir;
  }

  for (let i = 0; i < shell._sanctumRings.length; i++) {
    const r = shell._sanctumRings[i];
    r.mesh.rotation.z = t * r.speed;
  }

  if (shell._coreCageMesh) {
    shell._coreCageMesh.rotation.y = t * 0.16;
    shell._coreCageMesh.rotation.x = Math.sin(t * 0.11) * 0.15;
  }
}

export function disposePlanetaryInteriorShell(shell) {
  if (!shell || !shell._disposables) return;
  for (const g of shell._disposables.geometries) g.dispose();
  for (const m of shell._disposables.materials) m.dispose();
  shell._disposables.geometries.length = 0;
  shell._disposables.materials.length = 0;
}
