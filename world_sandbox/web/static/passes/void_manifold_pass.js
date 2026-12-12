/**
 * passes/void_manifold_pass.js
 *
 * Lazy-compiled, half-resolution (0.5x) non-Euclidean void raymarching pass.
 * Renders the deep, pitch-obsidian outer abyssal manifold with monumental,
 * rim-lit non-Euclidean geometry (curved hyperbolic vaults, folded infinite
 * colonnades, Apollonian foam, Kleinian fractal dust) and subtle 16-sector
 * dark currents, leaving razor-sharp 1.0x optical pinpoints and gravitational
 * lensing rings to the full-resolution composite pass.
 *
 * Runs at 0.5x width x 0.5x height (75% fewer fragment invocations) and compiles
 * lazily only when an unfiltered or curved-space layer actually becomes active.
 */

import * as THREE from "three";

const VOID_FULLSCREEN_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const VOID_MANIFOLD_FRAGMENT_SHADER = `
  uniform sampler2D tDepth;
  uniform float uHasDepth;
  uniform float uCameraNear;
  uniform float uCameraFar;
  uniform mat4 uCamMatrix;
  uniform float uTanHalf;
  uniform float uAspect;
  uniform vec3 uCamPos;
  uniform float uTime;
  uniform vec3 uInfColorA;
  uniform vec3 uInfColorB;
  uniform float uInfAmount;
  uniform float uInfCell;
  uniform float uTwistMode;
  uniform float uTwistK;
  uniform float uLeafCount;
  uniform float uLeafPhase;
  uniform vec3 uFieldTKP;
  uniform vec3 uInfLightPos;
  uniform float uHypAmount;
  uniform float uPhiStrength;
  uniform float uPhiRange;
  uniform float uHypCell;
  uniform float uHypRadius;
  uniform float uApoAmount;
  uniform float uApoScale;
  uniform float uKleinianAmount;
  uniform vec3 uChartObstruction;
  varying vec2 vUv;

  float linearizeDepth(float d) {
    float zNdc = d * 2.0 - 1.0;
    return (2.0 * uCameraNear * uCameraFar) /
      max(0.0001, (uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear)));
  }

  float sdBox3(vec3 p, vec3 b) {
    vec3 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
  }

  float sdTorusAxis(vec2 ab, float c, float R, float r) {
    vec2 d = vec2(length(ab) - R, c);
    return length(d) - r;
  }

  // Monumental Piranesi-scale obsidian monolith & carved ring motif
  float sdMotif(vec3 q) {
    float pier = sdBox3(q, vec3(0.14, 1.45, 0.14));
    float bore = length(q.xz) - 0.088;
    float shaft = max(pier, -bore);
    float arch = sdTorusAxis(q.xy, q.z, 0.34, 0.022);
    return min(shaft, arch) - uFieldTKP.z * 0.008;
  }

  float mapInf(vec3 p, out float iterScale) {
    vec3 q = p;

    if (uLeafCount > 1.5) {
      float turns = atan(p.z, p.x) / 6.2831853 + uLeafPhase;
      float leafIdx = mod(floor(turns), uLeafCount);
      float frac = turns - floor(turns);
      float warp = sin(frac * 6.2831853);
      vec3 leafShift = vec3(0.45, 0.72, 0.35) * leafIdx;
      q += leafShift * warp * uFieldTKP.z;
    }

    float towerR = length(q.xz);
    q.xz *= 1.0 - uFieldTKP.x * 0.20 * exp(-towerR * 0.30);

    if (uTwistMode > 0.5 && uTwistMode < 1.5) {
      float a = uTwistK * (1.0 + uFieldTKP.y * 0.55) * q.y;
      float c = cos(a);
      float sn = sin(a);
      q.xz = mat2(c, -sn, sn, c) * q.xz;
    } else if (uTwistMode > 1.5) {
      q.y *= exp(clamp(q.y * uTwistK, -2.2, 2.2));
    }

    q = q - uInfCell * round(q / uInfCell);

    if (dot(uChartObstruction, uChartObstruction) > 1e-8) {
      float parity = mod(floor((p.x + p.z) / uInfCell), 2.0);
      q += uChartObstruction * parity;
    }

    float s = 1.0;
    for (int i = 0; i < 2; i++) {
      q = abs(q) - vec3(0.28, 0.38, 0.28);
      float a = 0.26 + float(i) * 0.19;
      float c = cos(a);
      float sn = sin(a);
      q.xz = mat2(c, -sn, sn, c) * q.xz;
      q *= 1.10;
      s *= 1.10;
    }
    iterScale = s;
    return sdMotif(q) / s;
  }

  vec3 infNormal(vec3 p, float t) {
    float e = max(0.004, 0.0005 * t);
    float dummy;
    vec2 h = vec2(e, 0.0);
    return normalize(vec3(
      mapInf(p + h.xyy, dummy) - mapInf(p - h.xyy, dummy),
      mapInf(p + h.yxy, dummy) - mapInf(p - h.yxy, dummy),
      mapInf(p + h.yyx, dummy) - mapInf(p - h.yyx, dummy)
    ));
  }

  // Rim-lit obsidian megaliths emerging out of pitch-black negative space
  vec4 renderInfiniteManifold(vec3 ro, vec3 rd) {
    float t = 14.0;
    float dummy;
    float mist = 0.0;
    for (int i = 0; i < 52; i++) {
      vec3 p = ro + rd * t;
      float d = mapInf(p, dummy);
      mist += 0.0014 * exp(-max(d, 0.0) * 5.0) * exp(-t * 0.022);
      float eps = max(0.004, 0.0020 * t);
      if (d < eps) {
        vec3 n = infNormal(p, t);
        float ao = exp(-float(i) * 0.036);
        // Back-lit strictly by the central hub (Mundus light casting ghostly silver/gold rims on obsidian spires)
        vec3 toHub = normalize(-p);
        float hubRim = pow(clamp(dot(n, toHub), 0.0, 1.0), 2.2);
        float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 3.0);
        float ext = exp(-t * 0.024) * smoothstep(220.0, 38.0, t);

        vec3 obsidian = vec3(0.012, 0.016, 0.034);
        vec3 coldEdge = vec3(0.28, 0.42, 0.78) * fres * (0.45 + 0.55 * ao);
        vec3 warmBacklight = vec3(0.76, 0.56, 0.28) * hubRim * fres * 0.55;
        vec3 col = (obsidian + coldEdge * 0.58 + warmBacklight) * ext;
        col += vec3(0.10, 0.14, 0.30) * min(mist, 0.18);
        float alpha = clamp(ext * 0.92, 0.0, 1.0) * smoothstep(12.0, 26.0, t);
        return vec4(col, alpha);
      }
      t += max(d * (uTwistMode > 0.5 ? 0.52 : 0.85), 0.022);
      if (t > 225.0) break;
    }
    vec3 haze = vec3(0.06, 0.09, 0.22) * min(mist, 0.20);
    return vec4(haze, min(mist, 0.14));
  }

  // Deep hyperbolic Poincare vault: sparse razor-fine obsidian-silver arcs near the distant horizon
  float mapBall(vec3 p) {
    float cell = max(uHypCell, 0.20);
    vec3 id = floor((p + 0.5 * cell) / cell);
    vec3 cellCenter = id * cell;
    // Wide cleared core so hyperbolic curvature looms strictly in the deep outer abyss
    if (dot(cellCenter, cellCenter) < cell * cell * 6.0) {
      return 0.44 * cell;
    }
    vec3 q = p - cellCenter;
    float R = min(uHypRadius, cell * 0.40);
    float tube = R * 0.032;
    float tx = sdTorusAxis(q.yz, q.x, R, tube);
    float ty = sdTorusAxis(q.xz, q.y, R, tube);
    float tz = sdTorusAxis(q.xy, q.z, R, tube);
    return min(tx, min(ty, tz));
  }

  vec3 nBall(vec3 p, float conf) {
    float e = max(uHypRadius * 0.025, conf * 0.0025);
    return normalize(vec3(
      mapBall(p + vec3(e, 0.0, 0.0)) - mapBall(p - vec3(e, 0.0, 0.0)),
      mapBall(p + vec3(0.0, e, 0.0)) - mapBall(p - vec3(0.0, e, 0.0)),
      mapBall(p + vec3(0.0, 0.0, e)) - mapBall(p - vec3(0.0, 0.0, e))
    ));
  }

  vec4 renderHyperbolic(vec3 rd) {
    float t = 0.24;
    float glow = 0.0;
    float a = uTime * 0.024;
    float ca = cos(a);
    float sa = sin(a);
    mat2 rotXZ = mat2(ca, -sa, sa, ca);

    for (int i = 0; i < 120; i++) {
      vec3 p = rd * t;
      p.xz = rotXZ * p.xz;
      float r2 = dot(p, p);
      if (r2 > 0.986) break;
      float conf = max(0.5 * (1.0 - r2), 0.003);
      float d = mapBall(p);
      float nyquistFade = smoothstep(0.984, 0.72, r2);
      glow += 0.0010 * exp(-max(d, 0.0) * 65.0) * nyquistFade;

      if (d < conf * 0.006) {
        vec3 n = nBall(p, conf);
        float ao = exp(-float(i) * 0.016);
        float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 2.4);
        float depth = clamp(1.0 - r2, 0.0, 1.0);
        vec3 col = mix(vec3(0.05, 0.08, 0.22), vec3(0.24, 0.36, 0.68), pow(depth, 1.3));
        col *= (0.10 + 0.95 * fres) * (0.45 + 0.55 * ao);
        col += vec3(0.45, 0.58, 0.95) * pow(fres, 2.2) * 0.32;
        float nearFade = smoothstep(0.50, 0.74, t);
        float alpha = smoothstep(0.02, 0.28, depth) * nyquistFade * nearFade * 0.65;
        return vec4(col, alpha);
      }
      t += max(d * conf * 0.90, 0.0020);
    }
    return vec4(vec3(0.10, 0.16, 0.38) * min(glow, 0.24), min(glow, 0.18));
  }

  float phiField(vec3 p) {
    float radial = length(p.xz);
    float angular = 0.08 * sin(atan(p.z, p.x) * 3.0 + uTime * 0.12);
    return clamp(1.0 - radial / max(uPhiRange, 1e-3) + angular, 0.0, 1.0);
  }

  float mapApollonian(vec3 p) {
    float scale = 1.0;
    float d = 1e10;
    vec3 q = p;
    for (int i = 0; i < 7; i++) {
      q = -1.0 + 2.0 * fract(0.5 * q + 0.5);
      float r2 = max(dot(q, q), 1e-6);
      float k = uApoScale / r2;
      q *= k;
      scale *= k;
      d = min(d, abs(length(q) - 1.0) / scale);
    }
    return d;
  }

  vec4 renderApollonian(vec3 ro, vec3 rd) {
    float t = 4.0;
    float glow = 0.0;
    for (int i = 0; i < 64; i++) {
      vec3 p = ro + rd * t;
      float d = mapApollonian(p);
      glow += 0.0016 * exp(-max(d, 0.0) * 14.0) * exp(-t * 0.032);
      if (d < max(0.0028, 0.0022 * t)) {
        float e = max(0.0032, 0.00055 * t);
        vec3 n = normalize(vec3(
          mapApollonian(p + vec3(e, 0.0, 0.0)) - mapApollonian(p - vec3(e, 0.0, 0.0)),
          mapApollonian(p + vec3(0.0, e, 0.0)) - mapApollonian(p - vec3(0.0, e, 0.0)),
          mapApollonian(p + vec3(0.0, 0.0, e)) - mapApollonian(p - vec3(0.0, 0.0, e))
        ));
        float ao = exp(-float(i) * 0.028);
        float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 2.4);
        float ext = exp(-t * 0.030) * smoothstep(165.0, 28.0, t);
        vec3 col = mix(vec3(0.04, 0.06, 0.18), vec3(0.24, 0.30, 0.62), ext);
        col *= (0.10 + 1.05 * pow(fres, 1.4) * ext) * (0.45 + 0.55 * ao);
        col += vec3(0.46, 0.56, 0.92) * pow(fres, 2.0) * 0.32 * ext;
        return vec4(col, clamp(ext * 0.90, 0.0, 1.0) * smoothstep(3.5, 11.0, t));
      }
      t += max(d * 0.85, 0.015);
      if (t > 168.0) break;
    }
    return vec4(vec3(0.08, 0.12, 0.28) * min(glow, 0.20), min(glow, 0.14));
  }

  float mapKleinian(vec3 p) {
    float scale = 1.0;
    float d = 1e10;
    vec3 q = p;
    for (int i = 0; i < 9; i++) {
      q = abs(q) - vec3(0.55, 0.35, 0.55);
      float r2 = max(dot(q, q), 1e-5);
      float k = 0.85 / r2;
      q *= k;
      scale *= k;
      d = min(d, (length(q) - 0.62) / scale);
    }
    return d;
  }

  vec4 renderKleinian(vec3 ro, vec3 rd) {
    float t = 4.0;
    float glow = 0.0;
    for (int i = 0; i < 70; i++) {
      vec3 p = ro + rd * t;
      float d = mapKleinian(p);
      glow += 0.0016 * exp(-max(d, 0.0) * 14.0) * exp(-t * 0.032);
      if (d < max(0.0028, 0.0020 * t)) {
        float e = max(0.0028, 0.0005 * t);
        vec3 n = normalize(vec3(
          mapKleinian(p + vec3(e, 0.0, 0.0)) - mapKleinian(p - vec3(e, 0.0, 0.0)),
          mapKleinian(p + vec3(0.0, e, 0.0)) - mapKleinian(p - vec3(0.0, e, 0.0)),
          mapKleinian(p + vec3(0.0, 0.0, e)) - mapKleinian(p - vec3(0.0, 0.0, e))
        ));
        float ao = exp(-float(i) * 0.026);
        float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 2.5);
        float ext = exp(-t * 0.032) * smoothstep(180.0, 30.0, t);
        vec3 col = mix(vec3(0.05, 0.06, 0.19), vec3(0.28, 0.28, 0.60), ext);
        col *= (0.10 + 1.10 * pow(fres, 1.35) * ext) * (0.45 + 0.55 * ao);
        col += vec3(0.50, 0.56, 0.92) * pow(fres, 2.0) * 0.34 * ext;
        return vec4(col, clamp(ext * 0.92, 0.0, 1.0) * smoothstep(3.5, 11.0, t));
      }
      t += max(d * 0.84, 0.015);
      if (t > 182.0) break;
    }
    return vec4(vec3(0.08, 0.11, 0.26) * min(glow, 0.20), min(glow, 0.14));
  }

  // Pure velvety pitch-obsidian void (zero diagonal wallpaper noise; negative space carries the awe)
  vec3 renderDeepAbyss(vec3 rd) {
    float el = asin(clamp(rd.y, -1.0, 1.0));
    float eqSoft = exp(-pow(el * 2.4, 2.0));
    vec3 pitchVoid = vec3(0.0010, 0.0014, 0.0038);
    vec3 deepSlate = vec3(0.0055, 0.0085, 0.0220);
    return mix(pitchVoid, deepSlate, eqSoft * 0.55);
  }

  void main() {
    float skyMask = 1.0;
    if (uHasDepth > 0.5) {
      float dz = linearizeDepth(texture2D(tDepth, vUv).r);
      skyMask = smoothstep(uCameraFar * 0.38, uCameraFar * 0.84, dz);
    }
    if (skyMask <= 0.001) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 rd = normalize(mat3(uCamMatrix) * vec3(
      (vUv.x * 2.0 - 1.0) * uTanHalf * uAspect,
      (vUv.y * 2.0 - 1.0) * uTanHalf,
      -1.0
    ));

    vec3 accRgb = renderDeepAbyss(rd);
    float accAlpha = 0.92;

    // Continuous ontology field phi(x) blending across non-Euclidean raymarched strata
    float phiRaw = 0.5;
    if (uPhiStrength > 0.001) {
      phiRaw = mix(0.5, phiField(uCamPos + rd * 36.0), uPhiStrength);
    }
    float phiSel = smoothstep(0.24, 0.76, phiRaw);

    float wInf = uInfAmount * (uPhiStrength > 0.001 ? (1.0 - phiSel) : 1.0);
    float wHyp = uHypAmount * (uPhiStrength > 0.001 ? phiSel : 1.0);
    float wApo = uApoAmount;
    float wKl = uKleinianAmount;

    if (wInf > 0.005) {
      vec4 inf = renderInfiniteManifold(uCamPos, rd);
      float a = clamp(inf.a * wInf, 0.0, 1.0) * 0.24;
      accRgb = accRgb + inf.rgb * a;
      accAlpha = max(accAlpha, a);
    }
    if (wHyp > 0.005) {
      vec4 hyp = renderHyperbolic(rd);
      float a = clamp(hyp.a * wHyp, 0.0, 1.0) * 0.58;
      accRgb = accRgb + hyp.rgb * a;
      accAlpha = max(accAlpha, a);
    }
    if (wApo > 0.005) {
      vec4 apo = renderApollonian(uCamPos, rd);
      float a = clamp(apo.a * wApo, 0.0, 1.0) * 0.48;
      accRgb = accRgb + apo.rgb * a;
      accAlpha = max(accAlpha, a);
    }
    if (wKl > 0.005) {
      vec4 kl = renderKleinian(uCamPos, rd);
      float a = clamp(kl.a * wKl, 0.0, 1.0) * 0.48;
      accRgb = accRgb + kl.rgb * a;
      accAlpha = max(accAlpha, a);
    }

    gl_FragColor = vec4(accRgb, clamp(accAlpha * skyMask, 0.0, 1.0));
  }
`;

export function createVoidManifoldPass(options = {}) {
  const resolutionScale = options.resolutionScale ?? 0.5;
  const shaderId = 'void_manifold_raymarch_v4';

  let quadScene = null;
  let quadCam = null;
  let quadMesh = null;
  let material = null;

  function buildMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: null },
        uHasDepth: { value: 0.0 },
        uCameraNear: { value: 0.5 },
        uCameraFar: { value: 4000.0 },
        uCamMatrix: { value: new THREE.Matrix4() },
        uTanHalf: { value: 0.4142 },
        uAspect: { value: 16 / 9 },
        uCamPos: { value: new THREE.Vector3() },
        uTime: { value: 0.0 },
        uInfColorA: { value: new THREE.Vector3(0.24, 0.34, 0.62) },
        uInfColorB: { value: new THREE.Vector3(0.015, 0.022, 0.055) },
        uInfAmount: { value: 0.0 },
        uInfCell: { value: 4.8 },
        uTwistMode: { value: 0.0 },
        uTwistK: { value: 0.0 },
        uLeafCount: { value: 1.0 },
        uLeafPhase: { value: 0.0 },
        uFieldTKP: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uInfLightPos: { value: new THREE.Vector3(0, 0, -55) },
        uHypAmount: { value: 0.0 },
        uPhiStrength: { value: 0.0 },
        uPhiRange: { value: 60.0 },
        uHypCell: { value: 0.20 },
        uHypRadius: { value: 0.064 },
        uApoAmount: { value: 0.0 },
        uApoScale: { value: 1.15 },
        uKleinianAmount: { value: 0.0 },
        uChartObstruction: { value: new THREE.Vector3() },
      },
      vertexShader: VOID_FULLSCREEN_VERT,
      fragmentShader: VOID_MANIFOLD_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
  }

  return {
    id: 'void_manifold',
    order: 50,
    resolutionScale,

    isActive(obsState, ctx) {
      const p = ctx?.voidParams;
      if (p) {
        return (
          (p.infAmount || 0) > 0.001 ||
          (p.hypAmount || 0) > 0.001 ||
          (p.apoAmount || 0) > 0.001 ||
          (p.kleinianAmount || 0) > 0.001
        );
      }
      return Boolean(obsState?.hasActiveVoidManifold?.());
    },

    init(ctx) {
      if (ctx.shaderRegistry) {
        if (!ctx.shaderRegistry.has(shaderId)) {
          ctx.shaderRegistry.register(shaderId, buildMaterial, { tier: 'lazy-halfres' });
        }
        material = ctx.shaderRegistry.acquire(shaderId);
      } else {
        material = buildMaterial();
      }
      quadScene = new THREE.Scene();
      quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      quadMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
      quadScene.add(quadMesh);
    },

    execute(ctx) {
      if (!material || !ctx.renderer || !ctx.graph) return;
      const rt = ctx.graph.acquireTarget('void_manifold_half', {
        resolutionScale,
        depthBuffer: false,
        type: THREE.HalfFloatType,
      });

      const u = material.uniforms;
      const p = ctx.voidParams || {};
      u.tDepth.value = ctx.depthTexture || null;
      u.uHasDepth.value = ctx.depthTexture ? 1.0 : 0.0;
      u.uCameraNear.value = ctx.camera ? ctx.camera.near : 0.5;
      u.uCameraFar.value = ctx.camera ? ctx.camera.far : 4000.0;
      u.uTime.value = Number.isFinite(p.time) ? p.time : (Number.isFinite(ctx.time) ? ctx.time : 0.0);

      if (ctx.camera) {
        ctx.camera.updateMatrixWorld();
        u.uCamMatrix.value.copy(ctx.camera.matrixWorld);
        u.uCamPos.value.copy(ctx.camera.position);
        u.uTanHalf.value = Math.tan((ctx.camera.fov * Math.PI) / 360);
        u.uAspect.value = Math.max(0.2, ctx.camera.aspect || 16 / 9);
      }

      u.uInfAmount.value = p.infAmount || 0.0;
      u.uInfCell.value = p.infCell || 4.8;
      u.uTwistMode.value = p.twistMode || 0.0;
      u.uTwistK.value = p.twistK || 0.0;
      u.uLeafCount.value = p.leafCount || 1.0;
      u.uLeafPhase.value = p.leafPhase || 0.0;
      if (p.fieldTKP) u.uFieldTKP.value.copy(p.fieldTKP);
      if (p.infLightPos) u.uInfLightPos.value.copy(p.infLightPos);
      u.uHypAmount.value = p.hypAmount || 0.0;
      u.uPhiStrength.value = p.phiStrength || 0.0;
      u.uPhiRange.value = p.phiRange || 60.0;
      u.uHypCell.value = p.hypCell || 0.20;
      u.uHypRadius.value = p.hypRadius || 0.064;
      u.uApoAmount.value = p.apoAmount || 0.0;
      u.uApoScale.value = p.apoScale || 1.15;
      u.uKleinianAmount.value = p.kleinianAmount || 0.0;
      if (p.chartObstruction) u.uChartObstruction.value.copy(p.chartObstruction);

      const prevRT = ctx.renderer.getRenderTarget();
      ctx.renderer.setRenderTarget(rt);
      ctx.renderer.render(quadScene, quadCam);
      ctx.renderer.setRenderTarget(prevRT);

      ctx.outputs.voidManifoldTexture = rt.texture;
      ctx.outputs.voidManifoldActive = true;
    },

    dispose() {
      if (quadMesh && quadMesh.geometry) quadMesh.geometry.dispose();
      quadMesh = null;
      quadScene = null;
      quadCam = null;
      material = null;
    },
  };
}
