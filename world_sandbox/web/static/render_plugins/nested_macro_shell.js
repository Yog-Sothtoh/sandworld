/**
 * Nested Brass Cosmos Testbed — Non-Euclidean Micro-to-Macro Portal Field
 *
 * Standalone ES Module render plugin for WebGL2 / Three.js.
 * Implements strict scale decoupling between:
 *   1. Micro Container Scale (~2.0-unit diameter closed dark-bronze & burnished-brass
 *      armillary vessel resting on an observation pedestal, with a narrow front aperture slit).
 *   2. Macro Interior Scale (100x+ larger colossal classical astronomical-mechanical
 *      brass dome, chasm-edge bronze spire city, multi-tier cross-chasm arched viaducts,
 *      concentric & vertical gear abyss, warm amber chasm mist, diagonal sky-ring sun-shafts,
 *      and precision celestial constellation lines).
 *
 * Uses an offscreen Portal FBO (WebGLRenderTarget with depth buffer) and screen-space
 * projection for zero-stencil-conflict host integration, plus nonlinear metric scale
 * transition when crossing the portal threshold.
 *
 * Strictly generic astronomical, mechanical, and topological terminology;
 * zero hardcoded fictional domain names.
 */

const DEFAULT_CONFIG = Object.freeze({
  vesselRadius: 0.96,
  pedestalHeight: 1.18,
  portalWidth: 0.38,
  portalHeight: 0.72,
  portalLocalZ: 0.93,
  macroScaleFactor: 100.0,
  parallaxCoupling: 6.5,
  fboScale: 1.0,
});

/**
 * Deterministic PRNG (Mulberry32) for reproducible megastructure placement.
 */
function createSeededRng(seed = 13379) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Procedural equirectangular warm gilded cathedral environment map (zero external assets, 0 draw calls).
 * Gives metallic bronze & brass PBR surfaces rich warm highlights instead of black reflections.
 */
function createWarmBrassEnvTexture(THREE) {
  const width = 128;
  const height = 64;
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const v = y / (height - 1); // 0 = top zenith, 1 = bottom abyss
    const theta = v * Math.PI;
    const elev = Math.cos(theta); // +1 zenith -> -1 nadir

    for (let x = 0; x < width; x++) {
      const u = x / width;
      const phi = u * Math.PI * 2.0;

      // Overhead artificial sun direction lobe
      const sunLobe = Math.pow(
        Math.max(0, Math.sin(theta) * Math.cos(phi - 1.1) * 0.45 + Math.max(0, elev) * 0.89),
        6.0
      );
      // Warm horizon haze band + warm chasm upward bounce
      const horizonBand = Math.exp(-Math.pow((elev - 0.06) * 2.8, 2.0));
      const chasmGlow = Math.exp(-Math.pow((elev + 0.55) * 2.2, 2.0)) * 0.65;

      let r = 0.16 + horizonBand * 0.54 + chasmGlow * 0.42 + sunLobe * 0.95;
      let g = 0.12 + horizonBand * 0.40 + chasmGlow * 0.25 + sunLobe * 0.78;
      let b = 0.08 + horizonBand * 0.21 + chasmGlow * 0.10 + sunLobe * 0.44;

      const idx = (y * width + x) * 4;
      data[idx] = Math.min(255, Math.floor(r * 255));
      data[idx + 1] = Math.min(255, Math.floor(g * 255));
      data[idx + 2] = Math.min(255, Math.floor(b * 255));
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural toothed brass gear geometry (extruded ring + involute-style teeth + spokes).
 */
function buildToothedGearGeometry(THREE, {
  outerRadius = 1.0,
  innerRadius = 0.72,
  hubRadius = 0.22,
  thickness = 0.08,
  toothCount = 32,
  toothDepth = 0.07,
  spokeCount = 6,
  spokeWidth = 0.08,
} = {}) {
  const shape = new THREE.Shape();
  const baseR = outerRadius - toothDepth;
  const step = (Math.PI * 2) / toothCount;

  for (let i = 0; i < toothCount; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.18;
    const a2 = a0 + step * 0.32;
    const a3 = a0 + step * 0.56;
    const a4 = a0 + step * 0.70;

    const p0x = Math.cos(a0) * baseR;
    const p0y = Math.sin(a0) * baseR;
    if (i === 0) shape.moveTo(p0x, p0y);
    else shape.lineTo(p0x, p0y);

    shape.lineTo(Math.cos(a1) * baseR, Math.sin(a1) * baseR);
    shape.lineTo(Math.cos(a2) * outerRadius, Math.sin(a2) * outerRadius);
    shape.lineTo(Math.cos(a3) * outerRadius, Math.sin(a3) * outerRadius);
    shape.lineTo(Math.cos(a4) * baseR, Math.sin(a4) * baseR);
  }
  shape.closePath();

  if (spokeCount > 0 && innerRadius > hubRadius + 0.05) {
    const spokeStep = (Math.PI * 2) / spokeCount;
    const halfSpokeAngle = Math.asin(Math.min(0.45, (spokeWidth * 0.5) / innerRadius));
    const hubHalfAngle = Math.asin(Math.min(0.45, (spokeWidth * 0.5) / (hubRadius + 0.03)));

    for (let s = 0; s < spokeCount; s++) {
      const aStart = s * spokeStep + halfSpokeAngle;
      const aEnd = (s + 1) * spokeStep - halfSpokeAngle;
      const hStart = s * spokeStep + hubHalfAngle;
      const hEnd = (s + 1) * spokeStep - hubHalfAngle;
      if (aEnd <= aStart || hEnd <= hStart) continue;

      const hole = new THREE.Path();
      const segs = 10;
      for (let k = 0; k <= segs; k++) {
        const a = aStart + (aEnd - aStart) * (k / segs);
        const x = Math.cos(a) * innerRadius;
        const y = Math.sin(a) * innerRadius;
        if (k === 0) hole.moveTo(x, y);
        else hole.lineTo(x, y);
      }
      for (let k = segs; k >= 0; k--) {
        const a = hStart + (hEnd - hStart) * (k / segs);
        hole.lineTo(Math.cos(a) * (hubRadius + 0.03), Math.sin(a) * (hubRadius + 0.03));
      }
      hole.closePath();
      shape.holes.push(hole);
    }
  } else if (innerRadius > 0.02) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, innerRadius, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }

  if (hubRadius > 0.04) {
    const bore = new THREE.Path();
    bore.absarc(0, 0, hubRadius * 0.42, 0, Math.PI * 2, true);
    shape.holes.push(bore);
  }

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelSegments: 1,
    steps: 1,
    bevelSize: Math.min(0.012, thickness * 0.14),
    bevelThickness: Math.min(0.012, thickness * 0.14),
    curveSegments: 24,
  });
  geom.translate(0, 0, -thickness * 0.5);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Procedural slotted spherical hull with a rectangular/arched front aperture cutout (+Z).
 */
function buildSlottedVesselHullGeometry(THREE, radius, apertureHalfAngleTheta, apertureHalfAnglePhi) {
  const segU = 72;
  const segV = 48;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const phi = v * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const theta = (u - 0.5) * Math.PI * 2.0;
      const x = radius * sinP * Math.sin(theta);
      const y = radius * cosP;
      const z = radius * sinP * Math.cos(theta);

      positions.push(x, y, z);
      normals.push(sinP * Math.sin(theta), cosP, sinP * Math.cos(theta));
      uvs.push(u, v);
    }
  }

  const stride = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    const phiMid = ((iv + 0.5) / segV) * Math.PI;
    const dPhi = Math.abs(phiMid - Math.PI * 0.5);

    for (let iu = 0; iu < segU; iu++) {
      const thetaMid = (((iu + 0.5) / segU) - 0.5) * Math.PI * 2.0;
      const dTheta = Math.abs(thetaMid);

      if (dTheta < apertureHalfAngleTheta && dPhi < apertureHalfAnglePhi) {
        continue;
      }

      const a = iv * stride + iu;
      const b = a + 1;
      const c = (iv + 1) * stride + iu;
      const d = c + 1;

      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

/**
 * Portal aperture screen-space shader material.
 */
function createPortalApertureMaterial(THREE, portalTexture) {
  return new THREE.ShaderMaterial({
    uniforms: {
      tPortal: { value: portalTexture },
      uResolution: { value: new THREE.Vector2(1280, 720) },
      uTime: { value: 0.0 },
      uRimTint: { value: new THREE.Color(0.92, 0.72, 0.36) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tPortal;
      uniform vec2 uResolution;
      uniform float uTime;
      uniform vec3 uRimTint;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
        vec3 portalCol = texture2D(tPortal, screenUv).rgb;

        vec2 dEdge = min(vUv, 1.0 - vUv);
        float edgeMask = smoothstep(0.0, 0.055, min(dEdge.x, dEdge.y));
        float rimGlow = (1.0 - edgeMask) * 0.45;

        vec3 V = normalize(vViewPos);
        float ndotv = clamp(abs(dot(normalize(vNormalView), V)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 3.5) * 0.18;

        vec3 finalCol = mix(uRimTint * 0.72, portalCol, edgeMask) + uRimTint * (rimGlow * 0.32 + fresnel);
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    side: THREE.FrontSide,
    depthTest: true,
    depthWrite: true,
  });
}

/**
 * Atmospheric interior vault sky dome shader (warm sunlit amber horizon -> gilded bronze zenith -> smoky umber abyss).
 */
function createInteriorAtmosphereMaterial(THREE, sunDir) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenithColor: { value: new THREE.Color(0x281e15) },
      uMidVaultColor: { value: new THREE.Color(0x5b4228) },
      uHorizonHazeColor: { value: new THREE.Color(0xc29352) },
      uAbyssColor: { value: new THREE.Color(0x472f19) },
      uSunGlowColor: { value: new THREE.Color(0xffe7ad) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidVaultColor;
      uniform vec3 uHorizonHazeColor;
      uniform vec3 uAbyssColor;
      uniform vec3 uSunGlowColor;
      varying vec3 vWorldDir;

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = d.y;

        // Rich sunlit golden-amber horizon transitioning to antique bronze vault & warm umber abyss
        vec3 col = mix(uAbyssColor, uHorizonHazeColor, smoothstep(-0.48, 0.08, h));
        col = mix(col, uMidVaultColor, smoothstep(0.08, 0.52, h));
        col = mix(col, uZenithColor, smoothstep(0.50, 0.94, h));

        // Broad warm solar atmospheric scatter around the overhead artificial star
        float sunDot = max(dot(d, uSunDir), 0.0);
        float wideScatter = pow(sunDot, 2.8) * 0.48;
        float tightHalo = pow(sunDot, 16.0) * 0.72;
        col += uSunGlowColor * (wideScatter + tightHalo);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

/**
 * Custom lightweight GLSL shader for warm chasm mist horizontal strata (amber-gold core -> antique bronze umber edges).
 */
function createWarmChasmMistMaterial(THREE, {
  layerIndex = 0,
  innerColor = 0xf5c26b,
  outerColor = 0x6b4520,
  opacity = 0.36,
  additive = false,
} = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uLayerSeed: { value: layerIndex * 1.73 + 0.5 },
      uInnerColor: { value: new THREE.Color(innerColor) },
      uOuterColor: { value: new THREE.Color(outerColor) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vViewPos;
      varying vec3 vNormalView;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uLayerSeed;
      uniform vec3 uInnerColor;
      uniform vec3 uOuterColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vViewPos;
      varying vec3 vNormalView;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.52;
        for (int i = 0; i < 3; i++) {
          v += amp * noise2D(p);
          p = p * 2.04 + vec2(17.1, 9.2);
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 centered = (vUv - 0.5) * 2.0;
        float r = length(centered);
        if (r > 1.0) discard;

        float t = uTime * 0.04;
        vec2 flowUv = centered * 2.6 + vec2(t * (0.7 + 0.15 * uLayerSeed), -t * 0.5 + uLayerSeed);
        float n1 = fbm(flowUv);
        float n2 = fbm(flowUv * 1.75 - vec2(t * 0.4, t * 0.35));
        float wispy = smoothstep(0.18, 0.86, n1 * 0.62 + n2 * 0.38);

        float radialFade = smoothstep(1.0, 0.16, r);
        vec3 V = normalize(vViewPos);
        // Gentle grazing attenuation so low-angle interior shots still see lush chasm mist
        float grazing = smoothstep(0.01, 0.16, abs(dot(normalize(vNormalView), V)));

        float coreWarmth = smoothstep(0.95, 0.08, r) * (0.65 + 0.35 * n1);
        vec3 col = mix(uOuterColor, uInnerColor, coreWarmth);

        float alpha = radialFade * grazing * (0.45 + 0.55 * wispy) * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

/**
 * Vertical atmospheric horizon haze cylinder for warm golden aerial perspective between foreground and background spires.
 */
function createHorizonMistVeilMaterial(THREE) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uTopColor: { value: new THREE.Color(0xd9a75b) },
      uBottomColor: { value: new THREE.Color(0x9e6a30) },
      uOpacity: { value: 0.24 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uTopColor;
      uniform vec3 uBottomColor;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        // Soft bell curve: densest in lower-mid chasm, smoothly dissolving top & bottom
        float lowerFade = smoothstep(0.0, 0.22, vUv.y);
        float upperFade = smoothstep(1.0, 0.35, vUv.y);
        float wave = 0.85 + 0.15 * sin(vUv.x * 25.1327 + uTime * 0.18);
        vec3 col = mix(uBottomColor, uTopColor, smoothstep(0.15, 0.8, vUv.y));
        float alpha = lowerFade * upperFade * wave * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.NormalBlending,
    fog: false,
  });
}

/**
 * Custom lightweight GLSL volumetric sun-shaft cone shader (additive, depthWrite: false, soft Fresnel edges).
 */
function createSunShaftMaterial(THREE) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uColorTop: { value: new THREE.Color(0xffefb8) },
      uColorBottom: { value: new THREE.Color(0xe6a84c) },
      uBaseOpacity: { value: 0.38 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING
          vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vec4 mvPos = viewMatrix * worldPos;
          // Extract rotation-only normal transform (avoid non-uniform cone length distortion)
          vec3 axisX = normalize(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
          vec3 axisY = normalize(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2]));
          vec3 axisZ = normalize(vec3(instanceMatrix[2][0], instanceMatrix[2][1], instanceMatrix[2][2]));
          vec3 worldNormal = normalize(axisX * normal.x + axisY * normal.y + axisZ * normal.z);
          vNormalView = normalize((viewMatrix * vec4(worldNormal, 0.0)).xyz);
        #else
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
        #endif
        vWorldPos = worldPos.xyz;
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorTop;
      uniform vec3 uColorBottom;
      uniform float uBaseOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);

        // Soft Fresnel silhouette falloff: luminous along beam center, 0 at cone silhouettes
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float softEdge = pow(ndotv, 1.55);

        // Smooth axial fade from sky-ring top (vUv.y = 1) down into chasm mist (vUv.y = 0)
        float topFade = smoothstep(1.0, 0.78, vUv.y);
        float bottomFade = smoothstep(0.0, 0.34, vUv.y);
        float axial = topFade * bottomFade;

        // Subtle volumetric ray striations & floating golden dust shimmer
        float angleWave = 0.74 + 0.26 * sin(vUv.x * 37.6991 + uTime * 0.25 + vWorldPos.x * 0.04);
        float dustWave = 0.84 + 0.16 * sin(vUv.y * 16.0 - uTime * 0.42 + vWorldPos.z * 0.05);

        vec3 col = mix(uColorBottom, uColorTop, smoothstep(0.15, 0.88, vUv.y));
        float alpha = softEdge * axial * angleWave * dustWave * uBaseOpacity;
        if (alpha < 0.002) discard;

        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
}

/**
 * Helper to create a tapered gothic octagonal pinnacle geometry.
 */
function buildGothicPinnacleGeometry(THREE) {
  return new THREE.ConeGeometry(1.0, 1.0, 8, 1);
}

/**
 * Helper to create a chamfered octagonal tower shaft geometry (richer facet highlights than a plain box).
 */
function buildGothicShaftGeometry(THREE) {
  return new THREE.CylinderGeometry(0.56, 0.66, 1.0, 8);
}

/**
 * Helper to create an arched viaduct span geometry (unit span along X from -0.5 to +0.5, arch curving below Y=0).
 */
function buildViaductArchGeometry(THREE) {
  const shape = new THREE.Shape();
  const halfL = 0.5;
  const deckY = 0.0;
  const archDrop = 0.38;
  const deckThick = 0.085;

  shape.moveTo(-halfL, deckY);
  shape.lineTo(halfL, deckY);
  shape.lineTo(halfL, deckY - archDrop);

  const segs = 18;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = halfL - t * (halfL * 2.0);
    const nx = x / halfL;
    const archY = (deckY - deckThick) - (archDrop - deckThick) * (nx * nx);
    shape.lineTo(x, archY);
  }
  shape.closePath();

  // Lightweight gothic spandrel arches on left and right shoulders
  for (const side of [-1, 1]) {
    const cx = side * 0.34;
    const hole = new THREE.Path();
    hole.absarc(cx, -0.145, 0.044, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 12,
  });
  geom.translate(0, 0, -0.5);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Populates instanced chasm-edge vertical bronze spires, cliff bastions, embedded facade gears,
 * warm window grids, and multi-tier cross-chasm arched viaduct bridges.
 */
function buildMegastructureSpireCityAndBridges(THREE, scene, materials) {
  const {
    burnishedBrass,
    antiqueBronze,
    weatheredBronze,
    forgedIron,
    slateStoneMat,
    warmWindowMat,
  } = materials;

  const rng = createSeededRng(202607);
  const centerX = 0;
  const centerZ = -18;

  const spireRecords = [];
  const cliffTransforms = [];
  const shaftTransforms = [];
  const buttressTransforms = [];
  const belfryTransforms = [];
  const pinnacleTransforms = [];
  const facadeGearTransforms = [];
  const windowTransforms = [];

  const dummy = new THREE.Object3D();

  const pushMatrix = (arr, px, py, pz, rx, ry, rz, sx, sy, sz) => {
    dummy.position.set(px, py, pz);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    arr.push(dummy.matrix.clone());
  };

  // Wide entrance amphitheater protection: keep the front observation corridor (z > 18, |x| < 26)
  // unobstructed so both the 2m portal look-in and interior wide-angle shots command a sweeping canyon vista.
  const isBlockedSightline = (x, z) => {
    if (z > 18.0 && Math.abs(x) < 27.0) return true;
    if (z > 34.0 && Math.abs(x) < 38.0) return true;
    return false;
  };

  // Ring definitions: inner chasm rim, mid terrace, outer cathedral wall
  const rings = [
    { count: 22, rMin: 42, rMax: 54, baseMin: -66, baseMax: -44, hMin: 44, hMax: 84, wMin: 5.0, wMax: 8.6, hasGears: true },
    { count: 28, rMin: 58, rMax: 76, baseMin: -72, baseMax: -40, hMin: 58, hMax: 108, wMin: 6.0, wMax: 10.4, hasGears: true },
    { count: 30, rMin: 80, rMax: 104, baseMin: -76, baseMax: -36, hMin: 70, hMax: 122, wMin: 7.2, wMax: 12.0, hasGears: false },
  ];

  // Hero flanking spires framing the entrance canyon & central vista (guaranteed cinematic silhouette)
  const heroSpecs = [
    // Foreground left & right canyon gatekeepers (cleanly framing both wide & look-in shots)
    { x: -30, z: 22,  baseY: -58, h: 82,  w: 8.6,  gear: true },
    { x:  32, z: 20,  baseY: -58, h: 86,  w: 8.8,  gear: true },
    { x: -38, z: 4,   baseY: -62, h: 98,  w: 9.8,  gear: true },
    { x:  38, z: 4,   baseY: -62, h: 94,  w: 9.6,  gear: true },
    // Midground cathedral spires flanking the central armillary core
    { x: -38, z: -18, baseY: -64, h: 108, w: 10.4, gear: true },
    { x:  38, z: -18, baseY: -64, h: 104, w: 10.0, gear: true },
    { x: -28, z: -44, baseY: -62, h: 102, w: 9.6,  gear: true },
    { x:  28, z: -44, baseY: -62, h: 108, w: 9.8,  gear: true },
    // Distant central-axis twin citadel towers framing the background vista
    { x: -16, z: -66, baseY: -64, h: 114, w: 9.6,  gear: true },
    { x:  16, z: -66, baseY: -64, h: 118, w: 10.0, gear: true },
    { x:   0, z: -86, baseY: -68, h: 128, w: 11.4, gear: true },
  ];

  const registerSpire = (x, z, baseY, h, w, allowGear, tierIdx) => {
    const yaw = Math.atan2(centerX - x, centerZ - z);
    const topY = baseY + h;

    spireRecords.push({ x, z, baseY, topY, h, w, yaw, tierIdx });

    // 1. Stepped cliff/bastion foundation plunging into the chasm mist
    const cliffH = 34 + rng() * 18;
    pushMatrix(cliffTransforms, x, baseY - cliffH * 0.32, z, 0, yaw + Math.PI * 0.25, 0, w * 1.55, cliffH, w * 1.55);

    // 2. Main vertical octagonal bronze-stone tower shaft
    pushMatrix(shaftTransforms, x, baseY + h * 0.5, z, 0, yaw, 0, w, h, w);

    // 3. Lower & mid stepped gothic buttress collars (layered horizontal cornices & setbacks)
    pushMatrix(buttressTransforms, x, baseY + h * 0.24, z, 0, yaw, 0, w * 1.24, h * 0.42, w * 1.24);
    pushMatrix(buttressTransforms, x, baseY + h * 0.58, z, 0, yaw + Math.PI * 0.25, 0, w * 1.08, h * 0.16, w * 1.08);
    pushMatrix(buttressTransforms, x, baseY + h * 0.86, z, 0, yaw, 0, w * 0.94, h * 0.08, w * 0.94);

    // 4. Upper burnished-brass belfry / lantern crown
    const belfryH = Math.max(7.0, h * 0.14);
    pushMatrix(belfryTransforms, x, topY + belfryH * 0.5, z, 0, yaw, 0, w * 0.72, belfryH, w * 0.72);

    // 5. Tall tapered gothic needle pinnacle
    const pinH = Math.max(12.0, h * (0.24 + rng() * 0.12));
    pushMatrix(pinnacleTransforms, x, topY + belfryH + pinH * 0.5, z, 0, yaw, 0, w * 0.52, pinH, w * 0.52);

    // 6. Embedded vertical facade gear on canyon-facing wall
    if (allowGear && rng() < 0.78) {
      const gearR = w * (0.52 + rng() * 0.26);
      const gearY = baseY + h * (0.34 + rng() * 0.30);
      const nx = Math.sin(yaw);
      const nz = Math.cos(yaw);
      const offset = w * 0.58;
      pushMatrix(
        facadeGearTransforms,
        x + nx * offset,
        gearY,
        z + nz * offset,
        0,
        yaw,
        rng() * Math.PI,
        gearR,
        gearR,
        0.95
      );
    }

    // 7. Delicate warm golden-amber lancet window dot-matrix on canyon-facing walls
    const rows = Math.min(9, Math.max(4, Math.floor(h / 10)));
    const cols = 3;
    const nx = Math.sin(yaw);
    const nz = Math.cos(yaw);
    const tx = Math.cos(yaw);
    const tz = -Math.sin(yaw);
    const faceDist = w * 0.58;

    for (let r = 0; r < rows; r++) {
      const wy = baseY + h * (0.16 + (r / Math.max(1, rows)) * 0.74);
      for (let c = 0; c < cols; c++) {
        if (rng() < 0.34) continue;
        const lateral = ((c - 1) * 0.19) * w;
        pushMatrix(
          windowTransforms,
          x + nx * faceDist + tx * lateral,
          wy,
          z + nz * faceDist + tz * lateral,
          0,
          yaw,
          0,
          Math.max(0.38, w * 0.055),
          Math.max(1.35, h * 0.026),
          0.16
        );
      }
    }
    // Belfry warm beacon slit
    pushMatrix(
      windowTransforms,
      x + nx * (w * 0.42),
      topY + belfryH * 0.5,
      z + nz * (w * 0.42),
      0,
      yaw,
      0,
      Math.max(0.75, w * 0.13),
      belfryH * 0.54,
      0.18
    );
  };

  for (const hs of heroSpecs) {
    registerSpire(hs.x, hs.z, hs.baseY, hs.h, hs.w, hs.gear, 0);
  }

  for (let rIdx = 0; rIdx < rings.length; rIdx++) {
    const ring = rings[rIdx];
    for (let i = 0; i < ring.count; i++) {
      const baseAngle = (i / ring.count) * Math.PI * 2.0 + rIdx * 0.19;
      const angle = baseAngle + (rng() - 0.5) * (Math.PI * 1.1 / ring.count);
      const radius = ring.rMin + rng() * (ring.rMax - ring.rMin);
      const x = centerX + Math.cos(angle) * radius;
      const z = centerZ + Math.sin(angle) * radius;

      if (isBlockedSightline(x, z)) continue;

      let tooClose = false;
      for (const rec of spireRecords) {
        const dx = rec.x - x;
        const dz = rec.z - z;
        if (dx * dx + dz * dz < 120) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const baseY = ring.baseMin + rng() * (ring.baseMax - ring.baseMin);
      const h = ring.hMin + rng() * (ring.hMax - ring.hMin);
      const w = ring.wMin + rng() * (ring.wMax - ring.wMin);
      registerSpire(x, z, baseY, h, w, ring.hasGears, rIdx + 1);
    }
  }

  const makeInstanced = (geom, mat, matrices, name) => {
    const inst = new THREE.InstancedMesh(geom, mat, matrices.length);
    inst.name = name;
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    scene.add(inst);
    return inst;
  };

  const cliffGeom = new THREE.CylinderGeometry(0.62, 1.08, 1.0, 6);
  const shaftGeom = buildGothicShaftGeometry(THREE);
  const buttressGeom = new THREE.BoxGeometry(1.0, 1.0, 1.0);
  const belfryGeom = new THREE.CylinderGeometry(0.56, 0.64, 1.0, 8);
  const pinnacleGeom = buildGothicPinnacleGeometry(THREE);
  const facadeGearGeom = buildToothedGearGeometry(THREE, {
    outerRadius: 1.0,
    innerRadius: 0.68,
    hubRadius: 0.24,
    thickness: 0.28,
    toothCount: 22,
    toothDepth: 0.09,
    spokeCount: 6,
    spokeWidth: 0.11,
  });
  const windowGeom = new THREE.BoxGeometry(1.0, 1.0, 1.0);

  makeInstanced(cliffGeom, slateStoneMat, cliffTransforms, 'chasm_cliff_bastions');
  makeInstanced(shaftGeom, weatheredBronze, shaftTransforms, 'chasm_spire_shafts');
  makeInstanced(buttressGeom, antiqueBronze, buttressTransforms, 'chasm_spire_buttresses');
  makeInstanced(belfryGeom, burnishedBrass, belfryTransforms, 'chasm_spire_belfries');
  makeInstanced(pinnacleGeom, antiqueBronze, pinnacleTransforms, 'chasm_spire_pinnacles');
  makeInstanced(facadeGearGeom, burnishedBrass, facadeGearTransforms, 'chasm_facade_gears');
  makeInstanced(windowGeom, warmWindowMat, windowTransforms, 'chasm_spire_windows');

  // --- Cross-Chasm Suspension Bridges & Multi-Tier Arched Viaducts ---
  const bridgeArchTransforms = [];
  const bridgeDeckTransforms = [];
  const bridgeRailTransforms = [];
  const bridgePierTransforms = [];

  const addViaductBridge = (p1, p2, y, width = 3.8, archDepth = 10.5) => {
    const dx = p2[0] - p1[0];
    const dz = p2[1] - p1[1];
    const dist = Math.hypot(dx, dz);
    if (dist < 8) return;

    const midX = (p1[0] + p2[0]) * 0.5;
    const midZ = (p1[1] + p2[1]) * 0.5;
    const yaw = -Math.atan2(dz, dx);

    pushMatrix(bridgeArchTransforms, midX, y, midZ, 0, yaw, 0, dist, archDepth, width * 0.72);
    pushMatrix(bridgeDeckTransforms, midX, y + 0.45, midZ, 0, yaw, 0, dist, 0.9, width);

    const nx = -Math.sin(yaw);
    const nz = Math.cos(yaw);
    for (const side of [-1, 1]) {
      const ox = nx * (width * 0.46) * side;
      const oz = nz * (width * 0.46) * side;
      pushMatrix(bridgeRailTransforms, midX + ox, y + 1.35, midZ + oz, 0, yaw, 0, dist, 0.44, 0.26);
    }

    const pierCount = Math.max(2, Math.floor(dist / 15));
    for (let k = 1; k < pierCount; k++) {
      const f = k / pierCount;
      const px = p1[0] + dx * f;
      const pz = p1[1] + dz * f;
      pushMatrix(bridgePierTransforms, px, y + 1.9, pz, 0, yaw, 0, 0.95, 2.2, width * 1.06);
    }
  };

  const bridgeSpecs = [
    // Dramatic front-to-mid canyon crossings visible from 2m portal look-in & interior wide shot
    { p1: [-30, 22],  p2: [32, 20],   y: -6.0,  w: 4.4, arch: 12.5 },
    { p1: [-38, 4],   p2: [38, 4],    y: -16.5, w: 4.6, arch: 14.5 },
    { p1: [-38, 4],   p2: [38, 4],    y: 26.5,  w: 3.6, arch: 11.5 },
    // Mid-depth diagonal & transverse spans behind the armillary core
    { p1: [-38, -18], p2: [-28, -44], y: 8.0,   w: 3.8, arch: 10.5 },
    { p1: [38, -18],  p2: [28, -44],  y: 10.5,  w: 3.8, arch: 10.5 },
    { p1: [-28, -44], p2: [28, -44],  y: 16.0,  w: 4.4, arch: 13.5 },
    { p1: [-28, -44], p2: [28, -44],  y: -12.0, w: 4.2, arch: 12.5 },
    { p1: [-16, -66], p2: [16, -66],  y: 28.0,  w: 3.8, arch: 11.0 },
    { p1: [-16, -66], p2: [16, -66],  y: -2.0,  w: 4.0, arch: 11.5 },
    // Lateral chasm-wall viaducts connecting canyon flank towers
    { p1: [-30, 22],  p2: [-38, 4],   y: 14.0,  w: 3.8, arch: 10.0 },
    { p1: [32, 20],   p2: [38, 4],    y: 14.0,  w: 3.8, arch: 10.0 },
    { p1: [-38, 4],   p2: [-38, -18], y: 4.0,   w: 3.8, arch: 10.5 },
    { p1: [38, 4],    p2: [38, -18],  y: 4.0,   w: 3.8, arch: 10.5 },
    // Deep chasm low-elevation bridges emerging from golden mist
    { p1: [-48, -2],  p2: [48, -32],  y: -28.0, w: 3.8, arch: 15.0 },
    { p1: [-44, -36], p2: [44, 0],    y: -32.0, w: 3.6, arch: 14.0 },
    // High perimeter aerial walkways linking outer citadel spires
    { p1: [-54, -18], p2: [-28, -44], y: 34.0,  w: 3.4, arch: 10.5 },
    { p1: [54, -18],  p2: [28, -44],  y: 34.0,  w: 3.4, arch: 10.5 },
    { p1: [-38, -18], p2: [-16, -66], y: 24.0,  w: 3.4, arch: 11.5 },
    { p1: [38, -18],  p2: [16, -66],  y: 24.0,  w: 3.4, arch: 11.5 },
  ];

  for (const bs of bridgeSpecs) {
    addViaductBridge(bs.p1, bs.p2, bs.y, bs.w, bs.arch);
  }

  const archGeom = buildViaductArchGeometry(THREE);
  const deckGeom = new THREE.BoxGeometry(1.0, 1.0, 1.0);
  const railGeom = new THREE.BoxGeometry(1.0, 1.0, 1.0);
  const pierGeom = new THREE.BoxGeometry(1.0, 1.0, 1.0);

  makeInstanced(archGeom, burnishedBrass, bridgeArchTransforms, 'chasm_bridge_arches');
  makeInstanced(deckGeom, forgedIron, bridgeDeckTransforms, 'chasm_bridge_decks');
  makeInstanced(railGeom, burnishedBrass, bridgeRailTransforms, 'chasm_bridge_rails');
  makeInstanced(pierGeom, burnishedBrass, bridgePierTransforms, 'chasm_bridge_piers');

  return {
    spireCount: spireRecords.length,
    windowCount: windowTransforms.length,
    bridgeCount: bridgeSpecs.length,
    totalInstances:
      cliffTransforms.length +
      shaftTransforms.length +
      buttressTransforms.length +
      belfryTransforms.length +
      pinnacleTransforms.length +
      facadeGearTransforms.length +
      windowTransforms.length +
      bridgeArchTransforms.length +
      bridgeDeckTransforms.length +
      bridgeRailTransforms.length +
      bridgePierTransforms.length,
  };
}

/**
 * Builds the overhead Sky-Ring Astrolabe, slanting volumetric sun-shaft cones (single InstancedMesh),
 * and precision golden celestial constellation & meridian lines on the upper dome vault.
 */
function buildSkyRingSunShaftsAndConstellations(THREE, scene, materials) {
  const { burnishedBrass, antiqueBronze } = materials;
  const animatedRings = [];

  // Overhead Sky-Ring Astrolabe Crown & Artificial Sun (positioned for cinematic diagonal beams)
  const skySunPos = new THREE.Vector3(18, 72, -32);
  const skyRingGroup = new THREE.Group();
  skyRingGroup.position.copy(skySunPos);

  const skySunCore = new THREE.Mesh(
    new THREE.SphereGeometry(5.6, 24, 18),
    new THREE.MeshBasicMaterial({ color: 0xfff5d4, fog: false })
  );
  skyRingGroup.add(skySunCore);

  // Soft additive solar corona disc around the overhead artificial sun
  const coronaMat = new THREE.ShaderMaterial({
    uniforms: {
      uColorInner: { value: new THREE.Color(0xfff4c9) },
      uColorOuter: { value: new THREE.Color(0xeba63e) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColorInner;
      uniform vec3 uColorOuter;
      varying vec2 vUv;
      void main() {
        float d = length((vUv - 0.5) * 2.0);
        if (d > 1.0) discard;
        float core = exp(-d * d * 6.5);
        float halo = pow(max(0.0, 1.0 - d), 2.3) * 0.65;
        vec3 col = mix(uColorOuter, uColorInner, core);
        float alpha = clamp(core + halo, 0.0, 1.0);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const coronaDisc = new THREE.Mesh(new THREE.PlaneGeometry(46, 46), coronaMat);
  coronaDisc.rotation.x = Math.PI * 0.5;
  skyRingGroup.add(coronaDisc);

  // Concentric sky-ring mechanical hoops framing the artificial sun
  const skyRingSpecs = [
    { r: 12.5, tube: 0.68, tilt: [Math.PI * 0.5, 0.14, 0.08], speed: [0.0, 0.08, 0.0], mat: burnishedBrass },
    { r: 21.5, tube: 0.88, tilt: [Math.PI * 0.5, -0.18, 0.12], speed: [0.0, -0.055, 0.0], mat: antiqueBronze },
    { r: 32.0, tube: 1.05, tilt: [Math.PI * 0.5, 0.08, -0.15], speed: [0.0, 0.035, 0.0], mat: burnishedBrass },
    { r: 43.0, tube: 0.92, tilt: [Math.PI * 0.5, -0.06, 0.05], speed: [0.0, -0.025, 0.0], mat: antiqueBronze },
  ];
  for (const s of skyRingSpecs) {
    const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(s.r, s.tube, 10, 72), s.mat);
    ringMesh.rotation.set(s.tilt[0], s.tilt[1], s.tilt[2]);
    skyRingGroup.add(ringMesh);
    animatedRings.push({ mesh: ringMesh, rx: s.speed[0], ry: s.speed[1], rz: s.speed[2] });
  }
  scene.add(skyRingGroup);

  // --- Diagonal Volumetric Sun-Shaft Cones (1 InstancedMesh draw call!) ---
  const shaftGeom = new THREE.CylinderGeometry(0.62, 2.55, 1.0, 24, 1, true);
  const sunShaftMat = createSunShaftMaterial(THREE);

  const shaftTargets = [
    // Prominent slanting golden beams slicing diagonally across the central chasm, spires, and bridges
    { from: [18, 72, -32],  to: [-16, -18, -6],  r: 5.4 },
    { from: [22, 71, -34],  to: [2, -24, -18],   r: 6.2 },
    { from: [14, 72, -28],  to: [-32, -12, 8],   r: 4.8 },
    { from: [24, 70, -30],  to: [24, -18, 6],    r: 4.8 },
    { from: [18, 73, -36],  to: [-22, -20, -44], r: 5.8 },
    { from: [15, 71, -34],  to: [14, -16, -50],  r: 5.2 },
    { from: [20, 72, -26],  to: [-8, -18, 22],   r: 4.6 },
    { from: [23, 70, -38],  to: [-36, -8, -22],  r: 5.2 },
    { from: [12, 71, -34],  to: [34, -10, -24],  r: 4.9 },
  ];

  const sunShaftInst = new THREE.InstancedMesh(shaftGeom, sunShaftMat, shaftTargets.length);
  sunShaftInst.name = 'sky_ring_sun_shafts';
  sunShaftInst.frustumCulled = false;
  sunShaftInst.renderOrder = 10;

  const upVec = new THREE.Vector3(0, 1, 0);
  const pFrom = new THREE.Vector3();
  const pTo = new THREE.Vector3();
  const dirVec = new THREE.Vector3();
  const midVec = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scaleVec = new THREE.Vector3();
  const mat4 = new THREE.Matrix4();

  for (let i = 0; i < shaftTargets.length; i++) {
    const st = shaftTargets[i];
    pFrom.set(st.from[0], st.from[1], st.from[2]);
    pTo.set(st.to[0], st.to[1], st.to[2]);
    dirVec.subVectors(pFrom, pTo);
    const len = dirVec.length();
    dirVec.normalize();
    midVec.addVectors(pFrom, pTo).multiplyScalar(0.5);
    quat.setFromUnitVectors(upVec, dirVec);
    scaleVec.set(st.r, len, st.r);
    mat4.compose(midVec, quat, scaleVec);
    sunShaftInst.setMatrixAt(i, mat4);
  }
  sunShaftInst.instanceMatrix.needsUpdate = true;
  scene.add(sunShaftInst);

  // --- Precision Golden Celestial Constellation & Astrolabe Etching Lines ---
  const vaultR = 120.0;
  const vaultCenterZ = -18;
  const linePositions = [];

  // 1. Fine ecliptic & astronomical declination circles with graduated degree ticks
  const declAngles = [0.20, 0.44, 0.70, 0.98];
  const segs = 96;
  for (const el of declAngles) {
    const y = Math.sin(el) * vaultR;
    const r = Math.cos(el) * vaultR;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      linePositions.push(
        Math.cos(a0) * r, y, Math.sin(a0) * r + vaultCenterZ,
        Math.cos(a1) * r, y, Math.sin(a1) * r + vaultCenterZ
      );
      if (i % 4 === 0) {
        const tickEl = el + (i % 8 === 0 ? 0.038 : 0.022);
        const ty = Math.sin(tickEl) * vaultR;
        const tr = Math.cos(tickEl) * vaultR;
        linePositions.push(
          Math.cos(a0) * r, y, Math.sin(a0) * r + vaultCenterZ,
          Math.cos(a0) * tr, ty, Math.sin(a0) * tr + vaultCenterZ
        );
      }
    }
  }

  // 2. Tilted ecliptic band great-circle arc across the upper vault
  const eclipticTilt = 0.41;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const y0 = Math.sin(a0) * Math.sin(eclipticTilt) * vaultR + 32;
    const y1 = Math.sin(a1) * Math.sin(eclipticTilt) * vaultR + 32;
    if (y0 > 8 && y1 > 8) {
      const x0 = Math.cos(a0) * vaultR * 0.96;
      const z0 = Math.sin(a0) * Math.cos(eclipticTilt) * vaultR * 0.96 + vaultCenterZ;
      const x1 = Math.cos(a1) * vaultR * 0.96;
      const z1 = Math.sin(a1) * Math.cos(eclipticTilt) * vaultR * 0.96 + vaultCenterZ;
      linePositions.push(x0, y0, z0, x1, y1, z1);
    }
  }

  // 3. Procedural geometric constellation star-charts etched across the upper vault
  const rng = createSeededRng(88421);
  const starPositions = [];
  const constellationCount = 20;
  for (let c = 0; c < constellationCount; c++) {
    const az0 = (c / constellationCount) * Math.PI * 2 + (rng() - 0.5) * 0.2;
    const el0 = 0.24 + rng() * 0.74;
    const nodes = [];
    const nodeCount = 4 + Math.floor(rng() * 4);
    for (let n = 0; n < nodeCount; n++) {
      const az = az0 + (rng() - 0.5) * 0.34;
      const el = Math.min(1.38, Math.max(0.16, el0 + (rng() - 0.5) * 0.26));
      const r = Math.cos(el) * (vaultR - 1.2);
      const sx = Math.cos(az) * r;
      const sy = Math.sin(el) * (vaultR - 1.2);
      const sz = Math.sin(az) * r + vaultCenterZ;
      nodes.push([sx, sy, sz]);
      starPositions.push(sx, sy, sz);
    }
    for (let n = 0; n < nodes.length - 1; n++) {
      linePositions.push(
        nodes[n][0], nodes[n][1], nodes[n][2],
        nodes[n + 1][0], nodes[n + 1][1], nodes[n + 1][2]
      );
    }
    if (nodes.length >= 4 && rng() < 0.65) {
      linePositions.push(
        nodes[0][0], nodes[0][1], nodes[0][2],
        nodes[nodes.length - 2][0], nodes[nodes.length - 2][1], nodes[nodes.length - 2][2]
      );
    }
  }

  const lineGeom = new THREE.BufferGeometry();
  lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
  const constellationLineMat = new THREE.LineBasicMaterial({
    color: 0xffe096,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const constellationLines = new THREE.LineSegments(lineGeom, constellationLineMat);
  constellationLines.name = 'celestial_constellation_lines';
  scene.add(constellationLines);

  const starGeom = new THREE.BufferGeometry();
  starGeom.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xf7d786,
    size: 1.05,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const constellationStars = new THREE.Points(starGeom, starMat);
  constellationStars.name = 'celestial_constellation_stars';
  scene.add(constellationStars);

  return {
    animatedRings,
    sunShaftMat,
    skySunPos,
    shaftCount: shaftTargets.length,
  };
}

/**
 * Builds the Macro Interior Scene (100x+ scale classical astronomical-mechanical brass megastructure).
 */
function buildMacroInteriorScene(THREE) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x281e15);
  scene.fog = new THREE.FogExp2(0x4f3a23, 0.0042);

  // Procedural warm golden-bronze environment map so all PBR metallic spires/gears reflect gilded light
  const envTex = createWarmBrassEnvTexture(THREE);
  scene.environment = envTex;

  // Warm atmospheric vault sky dome (1 draw call)
  const sunDir = new THREE.Vector3(0.24, 0.84, -0.48).normalize();
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(185, 32, 20),
    createInteriorAtmosphereMaterial(THREE, sunDir)
  );
  skyDome.position.set(0, 0, -18);
  skyDome.name = 'interior_atmosphere_dome';
  scene.add(skyDome);

  // Classical warm observatory / sunlit gilded cathedral lighting
  const hemi = new THREE.HemisphereLight(0xffe9ba, 0x5c3e20, 1.85);
  scene.add(hemi);

  const coreSun = new THREE.PointLight(0xffd788, 12.0, 380, 0.72);
  coreSun.position.set(0, 14, -18);
  scene.add(coreSun);

  const skySunLight = new THREE.DirectionalLight(0xffe6ad, 3.2);
  skySunLight.position.set(28, 96, -12);
  scene.add(skySunLight);

  const frontWarmFill = new THREE.DirectionalLight(0xf0c988, 1.35);
  frontWarmFill.position.set(-22, 32, 78);
  scene.add(frontWarmFill);

  const abyssUpLight = new THREE.PointLight(0xf0a642, 11.5, 280, 0.78);
  abyssUpLight.position.set(0, -44, -18);
  scene.add(abyssUpLight);

  // Shared PBR material palette (balanced metalness + warm envMap so shadows stay rich antique bronze)
  const burnishedBrass = new THREE.MeshStandardMaterial({
    color: 0xe2ba66,
    metalness: 0.74,
    roughness: 0.28,
    envMapIntensity: 1.35,
  });
  const antiqueBronze = new THREE.MeshStandardMaterial({
    color: 0x99744a,
    metalness: 0.60,
    roughness: 0.42,
    envMapIntensity: 1.25,
  });
  const weatheredBronze = new THREE.MeshStandardMaterial({
    color: 0x7d6143,
    metalness: 0.44,
    roughness: 0.54,
    envMapIntensity: 1.15,
  });
  const forgedIron = new THREE.MeshStandardMaterial({
    color: 0x4b4642,
    metalness: 0.52,
    roughness: 0.52,
    envMapIntensity: 1.05,
  });
  const warmGoldEmissive = new THREE.MeshStandardMaterial({
    color: 0xffe8ad,
    emissive: 0xee9f36,
    emissiveIntensity: 1.85,
    metalness: 0.28,
    roughness: 0.22,
  });
  const warmWindowMat = new THREE.MeshStandardMaterial({
    color: 0xffe5a3,
    emissive: 0xf4aa3d,
    emissiveIntensity: 2.3,
    metalness: 0.12,
    roughness: 0.28,
  });
  const slateStoneMat = new THREE.MeshStandardMaterial({
    color: 0x463d34,
    metalness: 0.20,
    roughness: 0.76,
    envMapIntensity: 0.9,
  });

  const animatedGears = [];
  const animatedRings = [];
  const mistMaterials = [];

  // 1. Towering Celestial Dome Ribbed Cage (radius = 128 units)
  const domeGroup = new THREE.Group();
  domeGroup.position.set(0, 0, -18);
  const domeRadius = 128;
  const ribCount = 14;
  const ribGeom = new THREE.TorusGeometry(domeRadius, 1.45, 10, 88);
  for (let i = 0; i < ribCount; i++) {
    const rib = new THREE.Mesh(ribGeom, i % 2 === 0 ? antiqueBronze : burnishedBrass);
    rib.rotation.y = (i / ribCount) * Math.PI;
    domeGroup.add(rib);
  }
  const latHeights = [-74, -42, -10, 24, 56, 86];
  for (let i = 0; i < latHeights.length; i++) {
    const y = latHeights[i];
    const r = Math.sqrt(Math.max(100, domeRadius * domeRadius - y * y));
    const latGeom = new THREE.TorusGeometry(r, 1.55, 10, 88);
    const latRing = new THREE.Mesh(latGeom, i % 2 === 0 ? burnishedBrass : antiqueBronze);
    latRing.rotation.x = Math.PI * 0.5;
    latRing.position.y = y;
    domeGroup.add(latRing);
  }
  scene.add(domeGroup);

  // 2. Concentric Horizontal Gear Abyss + Colossal Vertical Chasm Gears
  const gearTiers = [
    { y: -122, r: 98, ir: 72, t: 3.6, teeth: 64, spokes: 12, speed: 0.04, mat: antiqueBronze },
    { y: -94,  r: 84, ir: 58, t: 3.2, teeth: 56, spokes: 10, speed: -0.055, mat: burnishedBrass },
    { y: -66,  r: 70, ir: 46, t: 2.8, teeth: 48, spokes: 8,  speed: 0.075, mat: antiqueBronze },
    { y: -44,  r: 56, ir: 34, t: 2.4, teeth: 42, spokes: 8,  speed: -0.095, mat: burnishedBrass },
    { y: -24,  r: 42, ir: 24, t: 2.0, teeth: 36, spokes: 6,  speed: 0.12, mat: antiqueBronze },
    { y: -12,  r: 26, ir: 15, t: 1.7, teeth: 28, spokes: 6,  speed: -0.15, mat: burnishedBrass },
    { y: 68,   r: 48, ir: 30, t: 2.2, teeth: 40, spokes: 8,  speed: 0.065, mat: antiqueBronze },
    { y: 90,   r: 34, ir: 18, t: 1.9, teeth: 32, spokes: 6,  speed: -0.09, mat: burnishedBrass },
  ];

  for (const tier of gearTiers) {
    const geom = buildToothedGearGeometry(THREE, {
      outerRadius: tier.r,
      innerRadius: tier.ir,
      hubRadius: tier.ir * 0.34,
      thickness: tier.t,
      toothCount: tier.teeth,
      toothDepth: tier.r * 0.055,
      spokeCount: tier.spokes,
      spokeWidth: tier.r * 0.065,
    });
    const mesh = new THREE.Mesh(geom, tier.mat);
    mesh.rotation.x = Math.PI * 0.5;
    mesh.position.set(0, tier.y, -18);
    scene.add(mesh);
    animatedGears.push({ mesh, axis: 'z', speed: tier.speed });
  }

  // Colossal vertical chasm gears rising out of the lower golden mist
  const verticalGearGeom = buildToothedGearGeometry(THREE, {
    outerRadius: 1.0,
    innerRadius: 0.68,
    hubRadius: 0.24,
    thickness: 0.14,
    toothCount: 32,
    toothDepth: 0.08,
    spokeCount: 8,
    spokeWidth: 0.08,
  });
  const verticalGearSpecs = [
    { pos: [-16, -22, 14],  rotY: 0.25,  scale: 15.5, speed: 0.08,  mat: burnishedBrass },
    { pos: [17,  -24, 12],  rotY: -0.22, scale: 16.5, speed: -0.07, mat: antiqueBronze },
    { pos: [-22, -30, -8],  rotY: 0.55,  scale: 19.0, speed: -0.06, mat: antiqueBronze },
    { pos: [21,  -28, -14], rotY: -0.48, scale: 18.0, speed: 0.065, mat: burnishedBrass },
    { pos: [0,   -32, -34], rotY: 0.08,  scale: 21.0, speed: 0.05,  mat: burnishedBrass },
    { pos: [-14, -26, -52], rotY: 0.32,  scale: 17.5, speed: -0.075, mat: antiqueBronze },
  ];
  for (const vg of verticalGearSpecs) {
    const mesh = new THREE.Mesh(verticalGearGeom, vg.mat);
    mesh.position.set(vg.pos[0], vg.pos[1], vg.pos[2]);
    mesh.rotation.y = vg.rotY;
    mesh.scale.setScalar(vg.scale);
    scene.add(mesh);
    animatedGears.push({ mesh, axis: 'z', speed: vg.speed });
  }

  // 3. Central Monumental Armillary Core & Solar Mainspring
  const coreGroup = new THREE.Group();
  coreGroup.position.set(0, 14, -18);

  const solarCore = new THREE.Mesh(new THREE.SphereGeometry(4.8, 28, 22), warmGoldEmissive);
  coreGroup.add(solarCore);

  const coreCage = new THREE.Mesh(
    new THREE.IcosahedronGeometry(6.3, 1),
    new THREE.MeshStandardMaterial({
      color: 0xe3ba64,
      metalness: 0.85,
      roughness: 0.22,
      wireframe: true,
    })
  );
  coreGroup.add(coreCage);
  animatedRings.push({ mesh: coreCage, rx: 0.08, ry: 0.14, rz: 0.03 });

  const armillarySpecs = [
    { r: 11.4, tube: 0.45, tilt: [0.35, 0.2, 0.0], speed: [0.16, 0.22, 0.05], mat: burnishedBrass },
    { r: 16.4, tube: 0.52, tilt: [-0.52, 0.1, 0.4], speed: [-0.11, 0.18, -0.07], mat: antiqueBronze },
    { r: 21.8, tube: 0.58, tilt: [0.18, -0.4, 0.72], speed: [0.07, -0.14, 0.09], mat: burnishedBrass },
    { r: 27.6, tube: 0.64, tilt: [0.78, 0.35, -0.25], speed: [-0.05, 0.09, -0.06], mat: antiqueBronze },
  ];
  for (const spec of armillarySpecs) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(spec.r, spec.tube, 14, 84), spec.mat);
    ring.rotation.set(spec.tilt[0], spec.tilt[1], spec.tilt[2]);
    coreGroup.add(ring);
    animatedRings.push({ mesh: ring, rx: spec.speed[0], ry: spec.speed[1], rz: spec.speed[2] });
  }
  scene.add(coreGroup);

  // 4. Classical Fluted Observatory Columns (instanced: 4 draw calls instead of 48!)
  const pillarCount = 12;
  const pillarRadius = 64;
  const pillarGeom = new THREE.CylinderGeometry(1.4, 1.85, 114, 12);
  const capGeom = new THREE.CylinderGeometry(2.6, 1.7, 3.4, 12);
  const lanternGeom = new THREE.SphereGeometry(0.95, 12, 10);

  const pillarInst = new THREE.InstancedMesh(pillarGeom, slateStoneMat, pillarCount);
  const capInst = new THREE.InstancedMesh(capGeom, burnishedBrass, pillarCount);
  const baseInst = new THREE.InstancedMesh(capGeom, antiqueBronze, pillarCount);
  const lanternInst = new THREE.InstancedMesh(lanternGeom, warmGoldEmissive, pillarCount);
  const tmpObj = new THREE.Object3D();

  for (let i = 0; i < pillarCount; i++) {
    const a = (i / pillarCount) * Math.PI * 2 + Math.PI / 12;
    const px = Math.cos(a) * pillarRadius;
    const pz = Math.sin(a) * pillarRadius - 18;

    tmpObj.position.set(px, -10, pz);
    tmpObj.rotation.set(0, 0, 0);
    tmpObj.scale.set(1, 1, 1);
    tmpObj.updateMatrix();
    pillarInst.setMatrixAt(i, tmpObj.matrix);

    tmpObj.position.set(px, 46, pz);
    tmpObj.updateMatrix();
    capInst.setMatrixAt(i, tmpObj.matrix);

    tmpObj.position.set(px, -66, pz);
    tmpObj.updateMatrix();
    baseInst.setMatrixAt(i, tmpObj.matrix);

    tmpObj.position.set(px * 0.94, 9, (pz + 18) * 0.94 - 18);
    tmpObj.updateMatrix();
    lanternInst.setMatrixAt(i, tmpObj.matrix);
  }
  pillarInst.instanceMatrix.needsUpdate = true;
  capInst.instanceMatrix.needsUpdate = true;
  baseInst.instanceMatrix.needsUpdate = true;
  lanternInst.instanceMatrix.needsUpdate = true;
  scene.add(pillarInst, capInst, baseInst, lanternInst);

  // Circular Observation Gallery Ring at y = -26
  const galleryRing = new THREE.Mesh(
    new THREE.RingGeometry(55, 65, 64),
    slateStoneMat
  );
  galleryRing.rotation.x = -Math.PI * 0.5;
  galleryRing.position.set(0, -26, -18);
  scene.add(galleryRing);

  const galleryRail = new THREE.Mesh(
    new THREE.TorusGeometry(55, 0.42, 8, 96),
    burnishedBrass
  );
  galleryRail.rotation.x = Math.PI * 0.5;
  galleryRail.position.set(0, -24.2, -18);
  scene.add(galleryRail);

  // Entrance observation bridge
  const bridgeGroup = new THREE.Group();
  const deck = new THREE.Mesh(new THREE.BoxGeometry(15, 1.4, 42), slateStoneMat);
  deck.position.set(0, 2.5, 58);
  bridgeGroup.add(deck);
  for (const side of [-7.0, 7.0]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.25, 42), burnishedBrass);
    rail.position.set(side, 4.4, 58);
    bridgeGroup.add(rail);
  }
  scene.add(bridgeGroup);

  // 5. Split Central Brass Axis Spindle (leaves the Solar Core unobstructed)
  const lowerSpindle = new THREE.Mesh(
    new THREE.CylinderGeometry(1.15, 1.65, 130, 16),
    antiqueBronze
  );
  lowerSpindle.position.set(0, -76, -18);
  scene.add(lowerSpindle);

  const upperSpindle = new THREE.Mesh(
    new THREE.CylinderGeometry(1.3, 1.0, 96, 16),
    antiqueBronze
  );
  upperSpindle.position.set(0, 86, -18);
  scene.add(upperSpindle);

  // 6. Chasm-Edge Vertical Bronze Spires, Window Grids & Cross-Chasm Suspension Bridges (InstancedMesh)
  const cityStats = buildMegastructureSpireCityAndBridges(THREE, scene, {
    burnishedBrass,
    antiqueBronze,
    weatheredBronze,
    forgedIron,
    slateStoneMat,
    warmWindowMat,
  });

  // 7. Warm Chasm Mist Depth Layers + Atmospheric Horizon Haze Veil
  const mistLayerSpecs = [
    { y: -54, radius: 126, inner: 0xd98f36, outer: 0x4d2e14, opacity: 0.54, additive: false },
    { y: -40, radius: 120, inner: 0xe8a548, outer: 0x5c3818, opacity: 0.46, additive: false },
    { y: -28, radius: 112, inner: 0xf2ba5c, outer: 0x6e461f, opacity: 0.38, additive: false },
    { y: -17, radius: 102, inner: 0xf8cc74, outer: 0x7e5326, opacity: 0.28, additive: false },
    { y: -8,  radius: 90,  inner: 0xffdf94, outer: 0x946431, opacity: 0.18, additive: true  },
  ];
  const mistDiskGeom = new THREE.PlaneGeometry(2.0, 2.0, 1, 1);
  for (let i = 0; i < mistLayerSpecs.length; i++) {
    const ml = mistLayerSpecs[i];
    const mat = createWarmChasmMistMaterial(THREE, {
      layerIndex: i,
      innerColor: ml.inner,
      outerColor: ml.outer,
      opacity: ml.opacity,
      additive: ml.additive,
    });
    mistMaterials.push(mat);
    const mistMesh = new THREE.Mesh(mistDiskGeom, mat);
    mistMesh.rotation.x = -Math.PI * 0.5;
    mistMesh.position.set(0, ml.y, -18);
    mistMesh.scale.set(ml.radius, ml.radius, 1);
    mistMesh.renderOrder = 2 + i;
    mistMesh.name = `warm_chasm_mist_layer_${i}`;
    scene.add(mistMesh);
  }

  // Soft cylindrical horizon mist veil for warm aerial perspective across mid/far spires
  const horizonVeilMat = createHorizonMistVeilMaterial(THREE);
  mistMaterials.push(horizonVeilMat);
  const horizonVeil = new THREE.Mesh(
    new THREE.CylinderGeometry(74, 74, 86, 48, 1, true),
    horizonVeilMat
  );
  horizonVeil.position.set(0, -6, -18);
  horizonVeil.renderOrder = 8;
  horizonVeil.name = 'warm_chasm_horizon_veil';
  scene.add(horizonVeil);

  // 8. Sky-Ring Astrolabe, Diagonal Volumetric Sun-Shafts & Precision Celestial Constellation Lines
  const skyRig = buildSkyRingSunShaftsAndConstellations(THREE, scene, {
    burnishedBrass,
    antiqueBronze,
  });
  for (const r of skyRig.animatedRings) {
    animatedRings.push(r);
  }

  return {
    scene,
    envTex,
    animatedGears,
    animatedRings,
    coreSun,
    mistMaterials,
    sunShaftMat: skyRig.sunShaftMat,
    megastructureStats: {
      ...cityStats,
      mistLayers: mistLayerSpecs.length + 1,
      sunShafts: skyRig.shaftCount,
    },
  };
}

/**
 * Builds the Micro Container Exterior Group (2-unit closed bronze/brass astrolabe on pedestal).
 */
function buildMicroExteriorGroup(THREE, cfg, portalFBO) {
  const group = new THREE.Group();
  group.name = 'nested_brass_cosmos_exterior';

  const darkBronze = new THREE.MeshStandardMaterial({
    color: 0x453322,
    metalness: 0.78,
    roughness: 0.38,
  });
  const burnishedBrass = new THREE.MeshStandardMaterial({
    color: 0xd4aa55,
    metalness: 0.88,
    roughness: 0.24,
  });
  const basaltMat = new THREE.MeshStandardMaterial({
    color: 0x2f3544,
    metalness: 0.24,
    roughness: 0.62,
  });

  // 1. Stepped Observation Pedestal
  const pedestal = new THREE.Group();
  const plinthBase = new THREE.Mesh(new THREE.CylinderGeometry(1.52, 1.68, 0.22, 8), basaltMat);
  plinthBase.position.y = 0.11;
  pedestal.add(plinthBase);

  const plinthStep = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.28, 0.14, 8), basaltMat);
  plinthStep.position.y = 0.29;
  pedestal.add(plinthStep);

  const brassBezel = new THREE.Mesh(new THREE.TorusGeometry(1.38, 0.035, 10, 48), burnishedBrass);
  brassBezel.rotation.x = Math.PI * 0.5;
  brassBezel.position.y = 0.23;
  pedestal.add(brassBezel);

  // Cradle support ring & 4 brass struts holding the 2-unit sphere at y = 1.42
  const vesselCenterY = 1.42;
  const cradleRing = new THREE.Mesh(new THREE.TorusGeometry(0.70, 0.036, 10, 48), burnishedBrass);
  cradleRing.rotation.x = Math.PI * 0.5;
  cradleRing.position.y = 0.52;
  pedestal.add(cradleRing);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.048, 0.32, 8), darkBronze);
    strut.position.set(Math.cos(a) * 0.68, 0.42, Math.sin(a) * 0.68);
    strut.rotation.z = Math.cos(a) * 0.35;
    strut.rotation.x = -Math.sin(a) * 0.35;
    pedestal.add(strut);
  }
  group.add(pedestal);

  // 2. Micro Armillary Vessel (diameter ~ 2.0 units)
  const vesselGroup = new THREE.Group();
  vesselGroup.position.set(0, vesselCenterY, 0);

  const apertureHalfTheta = 0.21;
  const apertureHalfPhi = 0.38;

  const hullGeom = buildSlottedVesselHullGeometry(THREE, cfg.vesselRadius, apertureHalfTheta, apertureHalfPhi);
  const hullMesh = new THREE.Mesh(hullGeom, darkBronze);
  vesselGroup.add(hullMesh);

  const innerHullGeom = buildSlottedVesselHullGeometry(THREE, cfg.vesselRadius - 0.045, apertureHalfTheta, apertureHalfPhi);
  const innerHullMat = new THREE.MeshStandardMaterial({
    color: 0x221810,
    metalness: 0.72,
    roughness: 0.52,
    side: THREE.BackSide,
  });
  vesselGroup.add(new THREE.Mesh(innerHullGeom, innerHullMat));

  // Engraved Brass Meridian & Latitude Bands on the hull (avoiding front portal cutout)
  const latAngles = [-0.52, 0.52];
  for (const la of latAngles) {
    const r = Math.cos(la) * (cfg.vesselRadius + 0.008);
    const y = Math.sin(la) * cfg.vesselRadius;
    const band = new THREE.Mesh(new THREE.TorusGeometry(r, 0.016, 8, 64), burnishedBrass);
    band.rotation.x = Math.PI * 0.5;
    band.position.y = y;
    vesselGroup.add(band);
  }

  // Meridian ribs around the sides and back (strictly avoiding theta = 0 front slit)
  for (const deg of [28, 56, 124, 152]) {
    const theta = (deg * Math.PI) / 180;
    const rib = new THREE.Mesh(new THREE.TorusGeometry(cfg.vesselRadius + 0.006, 0.014, 8, 64), burnishedBrass);
    rib.rotation.y = theta;
    vesselGroup.add(rib);
  }

  // Stepped Brass Portal Embrasure Frame on +Z
  const frameZ = cfg.vesselRadius * 0.96;
  const jambH = cfg.portalHeight + 0.08;
  const jambW = cfg.portalWidth + 0.08;

  const leftJamb = new THREE.Mesh(new THREE.BoxGeometry(0.052, jambH, 0.09), burnishedBrass);
  leftJamb.position.set(-cfg.portalWidth * 0.5 - 0.02, 0, frameZ);
  vesselGroup.add(leftJamb);

  const rightJamb = new THREE.Mesh(new THREE.BoxGeometry(0.052, jambH, 0.09), burnishedBrass);
  rightJamb.position.set(cfg.portalWidth * 0.5 + 0.02, 0, frameZ);
  vesselGroup.add(rightJamb);

  const topLintel = new THREE.Mesh(new THREE.BoxGeometry(jambW + 0.05, 0.055, 0.10), burnishedBrass);
  topLintel.position.set(0, cfg.portalHeight * 0.5 + 0.02, frameZ);
  vesselGroup.add(topLintel);

  const botSill = new THREE.Mesh(new THREE.BoxGeometry(jambW + 0.05, 0.055, 0.10), burnishedBrass);
  botSill.position.set(0, -cfg.portalHeight * 0.5 - 0.02, frameZ);
  vesselGroup.add(botSill);

  // Flanking miniature brass escapement gears on the portal jambs
  const microGearGeom = buildToothedGearGeometry(THREE, {
    outerRadius: 0.085,
    innerRadius: 0.04,
    hubRadius: 0.02,
    thickness: 0.022,
    toothCount: 14,
    toothDepth: 0.012,
    spokeCount: 0,
  });
  for (const sx of [-1, 1]) {
    const mg = new THREE.Mesh(microGearGeom, burnishedBrass);
    mg.position.set(sx * (cfg.portalWidth * 0.5 + 0.065), 0.18, frameZ + 0.01);
    vesselGroup.add(mg);
  }

  // Portal Aperture Mesh (renders 100x macro interior via Portal FBO)
  const portalMat = createPortalApertureMaterial(THREE, portalFBO.texture);
  const portalMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(cfg.portalWidth + 0.01, cfg.portalHeight + 0.01),
    portalMat
  );
  portalMesh.position.set(0, 0, cfg.portalLocalZ);
  portalMesh.name = 'micro_macro_portal_aperture';
  vesselGroup.add(portalMesh);

  // External Gimbal Rings (framed cleanly around the XY/coronal plane so +Z portal slit stays 100% unobstructed)
  const outerRings = [];
  const ringConfigs = [
    { r: 1.05, tube: 0.022, rot: [0.0, 0.0, 0.0], speed: 0.22, axis: 'z', mat: burnishedBrass },
    { r: 1.13, tube: 0.018, rot: [0.16, 0.0, 0.24], speed: -0.15, axis: 'z', mat: darkBronze },
    { r: 1.20, tube: 0.016, rot: [-0.14, 0.0, -0.30], speed: 0.12, axis: 'z', mat: burnishedBrass },
  ];
  for (const rc of ringConfigs) {
    const rMesh = new THREE.Mesh(new THREE.TorusGeometry(rc.r, rc.tube, 10, 72), rc.mat);
    rMesh.rotation.set(rc.rot[0], rc.rot[1], rc.rot[2]);
    vesselGroup.add(rMesh);
    outerRings.push({ mesh: rMesh, speed: rc.speed, axis: rc.axis });
  }

  // Polar gear crowns
  const polarGearGeom = buildToothedGearGeometry(THREE, {
    outerRadius: 0.36,
    innerRadius: 0.20,
    hubRadius: 0.07,
    thickness: 0.036,
    toothCount: 20,
    toothDepth: 0.030,
    spokeCount: 5,
    spokeWidth: 0.032,
  });
  const topGear = new THREE.Mesh(polarGearGeom, burnishedBrass);
  topGear.rotation.x = Math.PI * 0.5;
  topGear.position.y = cfg.vesselRadius + 0.03;
  vesselGroup.add(topGear);

  const botGear = new THREE.Mesh(polarGearGeom, darkBronze);
  botGear.rotation.x = Math.PI * 0.5;
  botGear.position.y = -cfg.vesselRadius - 0.03;
  vesselGroup.add(botGear);

  group.add(vesselGroup);

  return {
    group,
    vesselGroup,
    vesselCenterY,
    portalMesh,
    portalMat,
    outerRings,
    topGear,
    botGear,
  };
}

/**
 * Create the Nested Brass Cosmos Testbed plugin instance.
 */
export function createNestedBrassCosmosTestbed(THREE, options = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...options };

  const fboW = Math.max(256, Math.floor((options.width || 1280) * cfg.fboScale));
  const fboH = Math.max(256, Math.floor((options.height || 720) * cfg.fboScale));

  const portalFBO = new THREE.WebGLRenderTarget(fboW, fboH, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const interior = buildMacroInteriorScene(THREE);
  const exterior = buildMicroExteriorGroup(THREE, cfg, portalFBO);

  const interiorCamera = new THREE.PerspectiveCamera(56, fboW / fboH, 0.25, 600);
  const portalWorldCenter = new THREE.Vector3(0, exterior.vesselCenterY, cfg.portalLocalZ);
  const macroEntranceAnchor = new THREE.Vector3(0, 15.0, 44.0);

  const state = {
    time: 0.0,
    mode: 'auto',
    immersed: false,
    metricTransition: 0.0,
    macroScaleFactor: cfg.macroScaleFactor,
    portalCrossings: 0,
    lastSignedDist: 1.0,
  };

  const instance = {
    THREE,
    cfg,
    group: exterior.group,
    exteriorGroup: exterior.group,
    vesselGroup: exterior.vesselGroup,
    portalMesh: exterior.portalMesh,
    portalMat: exterior.portalMat,
    portalFBO,
    interiorScene: interior.scene,
    interiorEnvTex: interior.envTex,
    interiorCamera,
    portalWorldCenter,
    macroEntranceAnchor,
    animatedGears: interior.animatedGears,
    animatedRings: interior.animatedRings,
    mistMaterials: interior.mistMaterials,
    sunShaftMat: interior.sunShaftMat,
    megastructureStats: interior.megastructureStats,
    outerRings: exterior.outerRings,
    topGear: exterior.topGear,
    botGear: exterior.botGear,
    coreSun: interior.coreSun,
    state,
    setSize(width, height, dpr = 1) {
      const pw = Math.max(256, Math.floor(width * dpr * cfg.fboScale));
      const ph = Math.max(256, Math.floor(height * dpr * cfg.fboScale));
      if (portalFBO.width !== pw || portalFBO.height !== ph) {
        portalFBO.setSize(pw, ph);
      }
      exterior.portalMat.uniforms.uResolution.value.set(width * dpr, height * dpr);
      interiorCamera.aspect = width / Math.max(1, height);
      interiorCamera.updateProjectionMatrix();
    },
    setMode(mode) {
      state.mode = mode;
      if (mode === 'immersed') {
        state.immersed = true;
        state.metricTransition = 1.0;
      } else if (mode === 'exterior' || mode === 'lookin') {
        state.immersed = false;
        state.metricTransition = 0.0;
      }
    },
    update(dt = 0.016, context = {}) {
      updateNestedBrassCosmosTestbed(instance, dt, context);
    },
    render(renderer, exteriorScene, exteriorCamera) {
      renderNestedBrassCosmosTestbed(instance, renderer, exteriorScene, exteriorCamera);
    },
    dispose() {
      disposeNestedBrassCosmosTestbed(instance);
    },
  };

  return instance;
}

/**
 * Step animations, non-Euclidean camera mapping, and metric scale transition.
 */
export function updateNestedBrassCosmosTestbed(instance, dt = 0.016, context = {}) {
  const { state, cfg, portalWorldCenter, macroEntranceAnchor, interiorCamera } = instance;
  state.time += dt;

  for (const g of instance.animatedGears) {
    g.mesh.rotation.z += g.speed * dt;
  }
  for (const r of instance.animatedRings) {
    r.mesh.rotation.x += r.rx * dt;
    r.mesh.rotation.y += r.ry * dt;
    r.mesh.rotation.z += r.rz * dt;
  }
  if (instance.coreSun) {
    instance.coreSun.intensity = 11.6 + Math.sin(state.time * 1.4) * 0.6;
  }
  if (instance.mistMaterials) {
    for (const m of instance.mistMaterials) {
      m.uniforms.uTime.value = state.time;
    }
  }
  if (instance.sunShaftMat) {
    instance.sunShaftMat.uniforms.uTime.value = state.time;
  }

  for (const oring of instance.outerRings) {
    if (oring.speed !== 0) {
      oring.mesh.rotation[oring.axis] += oring.speed * dt;
    }
  }
  if (instance.topGear) instance.topGear.rotation.z += 0.32 * dt;
  if (instance.botGear) instance.botGear.rotation.z -= 0.26 * dt;

  instance.portalMat.uniforms.uTime.value = state.time;

  const extCam = context.camera || context.exteriorCamera;
  if (!extCam) return;

  instance.portalMesh.getWorldPosition(portalWorldCenter);

  const dx = extCam.position.x - portalWorldCenter.x;
  const dy = extCam.position.y - portalWorldCenter.y;
  const dz = extCam.position.z - portalWorldCenter.z;

  if (state.mode === 'auto') {
    const insideAperture = Math.abs(dx) < cfg.portalWidth * 0.6 && Math.abs(dy) < cfg.portalHeight * 0.6;
    if (insideAperture && state.lastSignedDist > 0 && dz <= 0) {
      state.immersed = true;
      state.portalCrossings += 1;
    } else if (state.immersed && dz > 0.15 && insideAperture) {
      state.immersed = false;
    }
    state.lastSignedDist = dz;
  }

  const targetMetric = state.immersed ? 1.0 : 0.0;
  state.metricTransition += (targetMetric - state.metricTransition) * Math.min(1.0, dt * 10.0);

  if (!state.immersed) {
    interiorCamera.position.set(
      macroEntranceAnchor.x + dx * cfg.parallaxCoupling,
      macroEntranceAnchor.y + dy * cfg.parallaxCoupling,
      macroEntranceAnchor.z + dz * cfg.parallaxCoupling
    );
    interiorCamera.quaternion.copy(extCam.quaternion);
    interiorCamera.fov = extCam.fov || 56;
    interiorCamera.updateProjectionMatrix();
  } else if (context.interiorCameraOverride) {
    interiorCamera.position.copy(context.interiorCameraOverride.position);
    interiorCamera.quaternion.copy(context.interiorCameraOverride.quaternion);
    interiorCamera.fov = context.interiorCameraOverride.fov || 64;
    interiorCamera.updateProjectionMatrix();
  } else {
    const macroJump = cfg.macroScaleFactor;
    interiorCamera.position.set(
      macroEntranceAnchor.x + dx * macroJump * 0.35,
      macroEntranceAnchor.y + dy * macroJump * 0.35,
      Math.min(macroEntranceAnchor.z - 6.0, macroEntranceAnchor.z + dz * macroJump * 0.45)
    );
    interiorCamera.quaternion.copy(extCam.quaternion);
    interiorCamera.fov = 64;
    interiorCamera.updateProjectionMatrix();
  }
}

/**
 * Dual-pass Non-Euclidean render.
 */
export function renderNestedBrassCosmosTestbed(instance, renderer, exteriorScene, exteriorCamera) {
  if (!renderer || !exteriorCamera) return;

  const prevTarget = renderer.getRenderTarget();

  if (!instance.state.immersed) {
    renderer.setRenderTarget(instance.portalFBO);
    renderer.clear(true, true, false);
    renderer.render(instance.interiorScene, instance.interiorCamera);

    renderer.setRenderTarget(prevTarget);
    renderer.clear(true, true, false);
    if (exteriorScene) {
      renderer.render(exteriorScene, exteriorCamera);
    }
  } else {
    renderer.setRenderTarget(prevTarget);
    renderer.clear(true, true, false);
    renderer.render(instance.interiorScene, instance.interiorCamera);
  }
}

/**
 * Cleanly dispose GPU geometries, materials, textures, and render targets.
 */
export function disposeNestedBrassCosmosTestbed(instance) {
  if (!instance) return;
  if (instance.portalFBO) {
    instance.portalFBO.dispose();
  }
  if (instance.interiorEnvTex) {
    instance.interiorEnvTex.dispose();
  }
  const disposedGeoms = new Set();
  const disposedMats = new Set();
  const disposeScene = (root) => {
    if (!root) return;
    root.traverse((obj) => {
      if (obj.geometry && !disposedGeoms.has(obj.geometry)) {
        disposedGeoms.add(obj.geometry);
        obj.geometry.dispose();
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
  };
  disposeScene(instance.exteriorGroup);
  disposeScene(instance.interiorScene);
}
