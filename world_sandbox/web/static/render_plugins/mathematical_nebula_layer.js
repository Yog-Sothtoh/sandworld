/**
 * Generic Multi-Layer Mathematical Equation Nebula Plugin (Zero IP Hardcoding).
 *
 * Four-layer astronomical & phase-space visualization system reusable for planetary
 * interior cavities, phase-out reality layers, or deep-space mathematical nebulae:
 *  - Layer 1: Phase-Space Attractor Dust Filaments (Hopf Fibration + Aizawa strange attractor)
 *  - Layer 2: Volumetric Complex-Potential Nebula (holomorphic Re/Im equipotentials & singularities)
 *  - Layer 3: Analytical fwidth-Antialiased Geodesic Astrolabe & Hyperbolic Arcs
 *  - Layer 4: Offscreen 1024x1024 Classical Math & Harmonic Sigil Atlas + Reality Decoding Wave
 *
 * Palette: Deep indigo void (#070b16), pale cold silver (#cfd9ea), burnished amber-gold (#d9a85c).
 */

import * as THREE from "three";

const DEFAULT_CONFIG = {
  innerRadius: 18,
  outerRadius: 88,
  particleCount: 26000,
  glyphCount: 900,
  opacity: 1.0,
  decodeWaveSpeed: 0.22,
  cutawayMode: 0,
  cutawayNormal: [0, 1, 0],
  cutawayOffset: 0.0,
};

function _mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a 1024x1024 offscreen Canvas atlas (8x8 grid of 128x128 tiles) containing
 * classical mathematical operators, polar degree arcs, and abstract harmonic geometry sigils.
 */
function _createGlyphAtlasTexture() {
  const size = 1024;
  const cells = 8;
  const cellSize = size / cells;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, size, size);

  const classicalSymbols = [
    "∑", "∮", "∇", "∂", "∞", "Δ", "Φ", "Ψ",
    "Ω", "∫", "∏", "λ", "θ", "π", "⊗", "⊕",
    "∀", "∃", "≈", "≡", "∝", "⊥", "∠", "∬",
    "σ", "τ", "ξ", "ζ", "η", "μ", "ν", "κ",
  ];

  // Top 4 rows: Classical engraved mathematical operators & Greek variables
  for (let i = 0; i < 32; i++) {
    const col = i % cells;
    const row = Math.floor(i / cells);
    const cx = col * cellSize + cellSize * 0.5;
    const cy = row * cellSize + cellSize * 0.54;
    const sym = classicalSymbols[i];

    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = 'italic 300 54px "Georgia", "Times New Roman", serif';

    // Soft silverplate outer halo
    ctx.shadowColor = "rgba(185, 206, 240, 0.75)";
    ctx.shadowBlur = 12;
    ctx.fillStyle = "rgba(210, 224, 246, 0.48)";
    ctx.fillText(sym, cx, cy);

    // Fine engraved core stroke
    ctx.shadowBlur = 2;
    ctx.fillStyle = "rgba(242, 246, 255, 0.92)";
    ctx.fillText(sym, cx, cy);

    // Subtle hairline astronomical reference brackets
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(210, 225, 248, 0.28)";
    ctx.lineWidth = 1.0;
    if (i % 3 === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy - 2, cellSize * 0.36, -0.55, 0.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy - 2, cellSize * 0.36, Math.PI - 0.55, Math.PI + 0.55);
      ctx.stroke();
    } else if (i % 3 === 1) {
      ctx.beginPath();
      ctx.moveTo(cx - 32, cy + 34);
      ctx.lineTo(cx + 32, cy + 34);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Rows 4-5: Polar coordinate arcs, degree ticks, and harmonic wave segments
  for (let i = 0; i < 16; i++) {
    const idx = 32 + i;
    const col = idx % cells;
    const row = Math.floor(idx / cells);
    const cx = col * cellSize + cellSize * 0.5;
    const cy = row * cellSize + cellSize * 0.5;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.shadowColor = "rgba(195, 214, 245, 0.65)";
    ctx.shadowBlur = 6;
    ctx.strokeStyle = "rgba(235, 242, 255, 0.85)";
    ctx.fillStyle = "rgba(235, 242, 255, 0.82)";

    if (i < 8) {
      const r = 34 + (i % 3) * 5;
      const startA = -1.05 + i * 0.25;
      const span = 1.95;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, r, startA, startA + span);
      ctx.stroke();

      ctx.lineWidth = 0.9;
      const ticks = 10 + (i % 4) * 2;
      for (let t = 0; t <= ticks; t++) {
        const a = startA + (span * t) / ticks;
        const inner = t % 3 === 0 ? r - 8 : r - 4.5;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(Math.cos(startA + span * 0.5) * (r + 5), Math.sin(startA + span * 0.5) * (r + 5), 2.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const freqA = 2 + (i % 3);
      const freqB = 3 + ((i + 1) % 3);
      const phase = (i * Math.PI) / 6;
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      for (let s = 0; s <= 90; s++) {
        const u = (s / 90) * Math.PI * 2;
        const x = Math.sin(freqA * u + phase) * 36;
        const y = Math.sin(freqB * u) * 30;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Rows 6-7: Abstract harmonic geometric sigils & delicate differential fragments
  const microFormulas = [
    "∇²Φ=0", "e^{iπ}", "ds²", "∮A·dl",
    "∂ψ/∂t", "ζ(s)", "ω₀t", "Rμν",
  ];
  for (let i = 0; i < 16; i++) {
    const idx = 48 + i;
    const col = idx % cells;
    const row = Math.floor(idx / cells);
    const cx = col * cellSize + cellSize * 0.5;
    const cy = row * cellSize + cellSize * 0.5;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.shadowColor = "rgba(218, 190, 130, 0.70)";
    ctx.shadowBlur = 7;
    ctx.strokeStyle = "rgba(242, 236, 222, 0.86)";
    ctx.fillStyle = "rgba(242, 236, 222, 0.88)";

    if (i < 8) {
      const sides = 3 + (i % 5);
      const r = 36;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, r * 0.52, 0, Math.PI * 2);
      ctx.stroke();

      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2 - Math.PI * 0.5 + i * 0.2;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.strokeStyle = "rgba(235, 228, 210, 0.35)";
      ctx.beginPath();
      ctx.moveTo(-44, 0);
      ctx.lineTo(44, 0);
      ctx.moveTo(0, -44);
      ctx.lineTo(0, 44);
      ctx.stroke();
    } else {
      const label = microFormulas[i - 8];
      ctx.font = 'italic 300 24px "Georgia", "Times New Roman", serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 0, 0);

      ctx.lineWidth = 0.9;
      ctx.strokeStyle = "rgba(225, 220, 210, 0.38)";
      ctx.beginPath();
      ctx.moveTo(-36, 19);
      ctx.lineTo(36, 19);
      ctx.stroke();
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates Hopf Fibration + Aizawa Strange Attractor particle coordinates & tangent frames.
 */
function _buildPhaseSpaceData(innerRadius, outerRadius, totalParticles, glyphCount) {
  const rng = _mulberry32(42197);
  const positions = new Float32Array(totalParticles * 3);
  const phases = new Float32Array(totalParticles);
  const sizes = new Float32Array(totalParticles);
  const colorMix = new Float32Array(totalParticles);

  const glyphPositions = new Float32Array(glyphCount * 3);
  const glyphTangents = new Float32Array(glyphCount * 3);
  const glyphTiles = new Float32Array(glyphCount);
  const glyphPhases = new Float32Array(glyphCount);
  const glyphScales = new Float32Array(glyphCount);

  const midR = (innerRadius + outerRadius) * 0.5;
  const spanR = outerRadius - innerRadius;

  // 68% Hopf Fibration linked torus fibers (S^3 -> S^2 stereographic projection)
  const hopfCount = Math.floor(totalParticles * 0.68);
  const numTori = 5;
  const fibersPerTorus = 32;
  const ptsPerFiber = Math.max(16, Math.floor(hopfCount / (numTori * fibersPerTorus)));
  let pIdx = 0;
  let gIdx = 0;

  for (let t = 0; t < numTori && pIdx < hopfCount; t++) {
    const eta = 0.32 + (t / (numTori - 1)) * 0.90;
    const sinEta = Math.sin(eta);
    const cosEta = Math.cos(eta);
    const torusScale = (innerRadius + spanR * (0.26 + 0.145 * t)) * 0.45;
    const tiltX = (t - 2) * 0.26;
    const tiltZ = ((t % 2) * 2 - 1) * 0.22;
    const cx = Math.cos(tiltX), sx = Math.sin(tiltX);
    const cz = Math.cos(tiltZ), sz = Math.sin(tiltZ);

    for (let f = 0; f < fibersPerTorus && pIdx < hopfCount; f++) {
      const phi = (f / fibersPerTorus) * Math.PI * 2.0 + t * 0.41;
      for (let k = 0; k < ptsPerFiber && pIdx < hopfCount; k++) {
        const u = (k / ptsPerFiber) * Math.PI * 2.0;
        const x1 = Math.cos(u) * sinEta;
        const x2 = Math.sin(u) * sinEta;
        const x3 = Math.cos(u + phi) * cosEta;
        const x4 = Math.sin(u + phi) * cosEta;
        const denom = Math.max(0.28, 1.0 - x4 * 0.72);
        let px = (x1 / denom) * torusScale;
        let py = (x2 / denom) * torusScale;
        let pz = (x3 / denom) * torusScale;

        const len = Math.hypot(px, py, pz) || 1.0;
        const targetLen = THREE.MathUtils.clamp(len, innerRadius * 0.96, outerRadius * 0.96);
        const sc = targetLen / len;
        px *= sc;
        py *= sc;
        pz *= sc;

        const y1 = py * cx - pz * sx;
        const z1 = py * sx + pz * cx;
        const x2r = px * cz - y1 * sz;
        const y2r = px * sz + y1 * cz;

        // Tighter filament coherence so Hopf torus ribbons read unmistakably
        const jitter = (rng() - 0.5) * spanR * 0.011;
        positions[pIdx * 3 + 0] = x2r + jitter;
        positions[pIdx * 3 + 1] = y2r + (rng() - 0.5) * spanR * 0.011;
        positions[pIdx * 3 + 2] = z1 + (rng() - 0.5) * spanR * 0.011;
        phases[pIdx] = u / (Math.PI * 2.0) + f * 0.07;
        sizes[pIdx] = 1.0 + rng() * 2.4;
        colorMix[pIdx] = (Math.abs(x4) > 0.66 || (f % 8 === 0 && k % 6 === 0)) ? 0.88 : rng() * 0.22;

        if (gIdx < Math.floor(glyphCount * 0.70) && k % 17 === 0 && f % 3 === 0) {
          glyphPositions[gIdx * 3 + 0] = x2r;
          glyphPositions[gIdx * 3 + 1] = y2r;
          glyphPositions[gIdx * 3 + 2] = z1;
          const du = 0.04;
          const tx1 = Math.cos(u + du) * sinEta;
          const tx2 = Math.sin(u + du) * sinEta;
          const tx3 = Math.cos(u + du + phi) * cosEta;
          const tx4 = Math.sin(u + du + phi) * cosEta;
          const td = Math.max(0.28, 1.0 - tx4 * 0.72);
          const tpx = (tx1 / td) * torusScale - px;
          const tpy = (tx2 / td) * torusScale - py;
          const tpz = (tx3 / td) * torusScale - pz;
          const tl = Math.hypot(tpx, tpy, tpz) || 1.0;
          glyphTangents[gIdx * 3 + 0] = tpx / tl;
          glyphTangents[gIdx * 3 + 1] = tpy / tl;
          glyphTangents[gIdx * 3 + 2] = tpz / tl;
          glyphTiles[gIdx] = Math.floor(rng() * 64);
          glyphPhases[gIdx] = rng() * 6.2831;
          glyphScales[gIdx] = 0.65 + rng() * 0.75;
          gIdx++;
        }
        pIdx++;
      }
    }
  }

  // Remaining 32%: Aizawa Strange Attractor integrated via RK4
  const a = 0.95, b = 0.7, c = 0.6, d = 3.5, e = 0.25, fCoeff = 0.1;
  const dt = 0.011;
  const aizawaScale = midR * 0.76;
  let ax = 0.1, ay = 0.0, az = 0.0;

  for (let i = 0; i < 400; i++) {
    const dx = (az - b) * ax - d * ay;
    const dy = d * ax + (az - b) * ay;
    const dz = c + a * az - (az * az * az) / 3.0 - (ax * ax + ay * ay) * (1.0 + e * az) + fCoeff * az * ax * ax * ax;
    ax += dx * dt;
    ay += dy * dt;
    az += dz * dt;
  }

  while (pIdx < totalParticles) {
    const dx = (az - b) * ax - d * ay;
    const dy = d * ax + (az - b) * ay;
    const dz = c + a * az - (az * az * az) / 3.0 - (ax * ax + ay * ay) * (1.0 + e * az) + fCoeff * az * ax * ax * ax;
    ax += dx * dt;
    ay += dy * dt;
    az += dz * dt;

    if (!Number.isFinite(ax) || Math.hypot(ax, ay, az) > 8.0) {
      ax = (rng() - 0.5) * 0.4;
      ay = (rng() - 0.5) * 0.4;
      az = (rng() - 0.5) * 0.4;
    }

    const px = ax * aizawaScale;
    const py = (az - 0.7) * aizawaScale;
    const pz = ay * aizawaScale;

    positions[pIdx * 3 + 0] = px + (rng() - 0.5) * spanR * 0.016;
    positions[pIdx * 3 + 1] = py + (rng() - 0.5) * spanR * 0.016;
    positions[pIdx * 3 + 2] = pz + (rng() - 0.5) * spanR * 0.016;
    phases[pIdx] = (pIdx % 256) / 256.0;
    sizes[pIdx] = 1.1 + rng() * 2.5;
    colorMix[pIdx] = Math.abs(az - 0.7) > 0.62 ? 0.9 : 0.14 + rng() * 0.24;

    if (gIdx < glyphCount && pIdx % 29 === 0) {
      const dl = Math.hypot(dx, dz, dy) || 1.0;
      glyphPositions[gIdx * 3 + 0] = px;
      glyphPositions[gIdx * 3 + 1] = py;
      glyphPositions[gIdx * 3 + 2] = pz;
      glyphTangents[gIdx * 3 + 0] = dx / dl;
      glyphTangents[gIdx * 3 + 1] = dz / dl;
      glyphTangents[gIdx * 3 + 2] = dy / dl;
      glyphTiles[gIdx] = Math.floor(rng() * 64);
      glyphPhases[gIdx] = rng() * 6.2831;
      glyphScales[gIdx] = 0.6 + rng() * 0.7;
      gIdx++;
    }
    pIdx++;
  }

  return {
    positions,
    phases,
    sizes,
    colorMix,
    glyphPositions,
    glyphTangents,
    glyphTiles,
    glyphPhases,
    glyphScales,
    actualGlyphCount: gIdx,
  };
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

export function createMathematicalNebulaLayer(options = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...(options.config || {}) };
  const innerRadius = Number.isFinite(options.innerRadius) ? options.innerRadius : cfg.innerRadius;
  const outerRadius = Number.isFinite(options.outerRadius) ? options.outerRadius : cfg.outerRadius;

  const root = new THREE.Group();
  root.name = "MathematicalNebulaLayer";

  const disposables = { geometries: [], materials: [], textures: [] };

  const sharedUniforms = {
    uTime: { value: 0.0 },
    uOpacity: { value: cfg.opacity },
    uDecodeWavePos: { value: 0.0 },
    uDecodeWaveDir: { value: new THREE.Vector3(0.76, 0.36, 0.54).normalize() },
    uDecodeWaveWidth: { value: outerRadius * 0.22 },
    uOuterRadius: { value: outerRadius },
    uInnerRadius: { value: innerRadius },
    uCutawayMode: { value: cfg.cutawayMode },
    uCutawayNormal: { value: new THREE.Vector3(...cfg.cutawayNormal).normalize() },
    uCutawayOffset: { value: cfg.cutawayOffset },
    uOriginCenter: { value: new THREE.Vector3(0, 0, 0) },
  };

  const phaseData = _buildPhaseSpaceData(innerRadius, outerRadius, cfg.particleCount, cfg.glyphCount);

  // =========================================================================
  // LAYER 1: Phase-Space Attractor Dust Filaments (Hopf Fibration + Aizawa)
  // =========================================================================
  const particleGeo = new THREE.BufferGeometry();
  particleGeo.setAttribute("position", new THREE.BufferAttribute(phaseData.positions, 3));
  particleGeo.setAttribute("aPhase", new THREE.BufferAttribute(phaseData.phases, 1));
  particleGeo.setAttribute("aSize", new THREE.BufferAttribute(phaseData.sizes, 1));
  particleGeo.setAttribute("aColorMix", new THREE.BufferAttribute(phaseData.colorMix, 1));
  disposables.geometries.push(particleGeo);

  const particleMat = new THREE.ShaderMaterial({
    uniforms: {
      ...sharedUniforms,
      uPixelRatio: { value: typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSize;
      attribute float aColorMix;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uDecodeWavePos;
      uniform vec3 uDecodeWaveDir;
      uniform float uDecodeWaveWidth;
      uniform float uOuterRadius;
      varying float vColorMix;
      varying float vWaveBoost;
      varying float vAlpha;
      varying vec3 vWorldPos;

      void main() {
        float ang = uTime * 0.045 + aPhase * 0.35;
        float ca = cos(ang * 0.25);
        float sa = sin(ang * 0.25);
        vec3 p = position;
        p.xz = mat2(ca, -sa, sa, ca) * p.xz;

        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;

        float proj = dot(p, uDecodeWaveDir);
        float distWave = abs(proj - uDecodeWavePos);
        vWaveBoost = exp(-(distWave * distWave) / max(1.0, (uDecodeWaveWidth * 1.25) * (uDecodeWaveWidth * 1.25)));

        float pulse = 0.74 + 0.26 * sin(uTime * 1.1 + aPhase * 12.566);
        vColorMix = clamp(aColorMix + vWaveBoost * 0.32, 0.0, 1.0);
        vAlpha = pulse * (0.58 + 0.42 * vWaveBoost);

        vec4 mvPos = viewMatrix * wp;
        float dist = max(8.0, -mvPos.z);
        gl_PointSize = clamp((aSize * (1.1 + 0.45 * vWaveBoost) * (uOuterRadius * 2.4) / dist) * uPixelRatio, 1.5, 18.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUTAWAY_GLSL}
      uniform float uOpacity;
      varying float vColorMix;
      varying float vWaveBoost;
      varying float vAlpha;
      varying vec3 vWorldPos;

      void main() {
        if (isCutawayClipped(vWorldPos)) discard;
        vec2 uv = gl_PointCoord - 0.5;
        float r2 = dot(uv, uv);
        if (r2 > 0.25) discard;

        float softGlow = exp(-r2 * 14.0);
        float core = exp(-r2 * 58.0);
        float shape = softGlow * 0.72 + core * 0.58;

        vec3 indigoBlue   = vec3(0.24, 0.42, 0.76);
        vec3 paleSilver   = vec3(0.79, 0.86, 0.96);
        vec3 amberGold    = vec3(0.89, 0.66, 0.32);

        vec3 col = mix(indigoBlue, paleSilver, 0.34 + 0.52 * core);
        col = mix(col, amberGold, vColorMix * 0.82);
        // Subtle restrained chromatic dispersion at decoding wave crest
        col.r += vWaveBoost * 0.09 * smoothstep(0.08, 0.22, r2);
        col.b += vWaveBoost * 0.13 * smoothstep(0.04, 0.18, r2);

        float alpha = shape * vAlpha * uOpacity * 0.74;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  disposables.materials.push(particleMat);

  const attractorPoints = new THREE.Points(particleGeo, particleMat);
  attractorPoints.name = "PhaseSpaceAttractorDust";
  attractorPoints.frustumCulled = false;
  root.add(attractorPoints);

  // =========================================================================
  // LAYER 2: Volumetric Complex-Potential Nebula (w = f(z) Re/Im Equipotentials)
  // =========================================================================
  const nebulaShellGeo = new THREE.SphereGeometry(outerRadius * 0.88, 64, 48);
  disposables.geometries.push(nebulaShellGeo);

  const complexNebulaMat = new THREE.ShaderMaterial({
    uniforms: { ...sharedUniforms },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUTAWAY_GLSL}
      uniform float uTime;
      uniform float uOpacity;
      uniform float uDecodeWavePos;
      uniform vec3 uDecodeWaveDir;
      uniform float uDecodeWaveWidth;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      vec2 cMul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
      vec2 cDiv(vec2 a, vec2 b) {
        float d = max(dot(b, b), 1e-4);
        return vec2(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y) / d;
      }
      vec2 cLog(vec2 z) { return vec2(0.5 * log(max(dot(z, z), 1e-4)), atan(z.y, z.x)); }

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
      float fbm(vec3 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p = p * 2.03 + vec3(1.7, 9.2, 4.1);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        if (isCutawayClipped(vWorldPos)) discard;
        vec3 dir = normalize(vLocalPos);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(normalize(vWorldNormal), V));

        float denom = max(0.24, 1.0 + dir.y * 0.85);
        vec2 z = vec2(dir.x, dir.z) / denom;
        float t = uTime * 0.08;

        vec2 z1 = vec2(0.75 * cos(t), 0.75 * sin(t));
        vec2 z2 = vec2(-0.65 * cos(t * 0.7), 0.65 * sin(t * 0.7));
        vec2 p1 = vec2(0.55 * cos(t * 1.1 + 2.1), 0.55 * sin(t * 1.1 + 2.1));
        vec2 p2 = vec2(-0.80 * cos(t * 0.5 + 1.0), -0.50 * sin(t * 0.5 + 1.0));

        vec2 num = cMul(z - z1, z - z2);
        vec2 den = cMul(z - p1, z - p2);
        vec2 w = cDiv(num, den) * 0.65 + 0.45 * (cLog(z - z1) - cLog(z - p2));

        // Damp holomorphic equipotential density smoothly near poles so lines stay crisp without white spiderweb blow-out
        float fieldMag = length(w);
        float lineDamp = 1.0 / (1.0 + fieldMag * fieldMag * 0.28);
        float freq = 2.6;
        float reVal = w.x * freq;
        float imVal = w.y * freq;
        float fwRe = fwidth(reVal);
        float fwIm = fwidth(imVal);
        float reDist = abs(fract(reVal - 0.5) - 0.5) / max(fwRe, 0.015);
        float imDist = abs(fract(imVal - 0.5) - 0.5) / max(fwIm, 0.015);
        float reLine = (1.0 - smoothstep(0.0, 1.75, reDist)) * lineDamp * smoothstep(0.55, 0.12, fwRe);
        float imLine = (1.0 - smoothstep(0.0, 1.75, imDist)) * lineDamp * smoothstep(0.55, 0.12, fwIm);

        // Volumetric indigo-slate complex potential cloud swirls
        float cloud = fbm(dir * 3.4 + vec3(w.x * 0.28, uTime * 0.04, w.y * 0.28));
        float cloud2 = fbm(dir * 6.8 - vec3(uTime * 0.03, w.y * 0.32, w.x * 0.32));
        float mist = smoothstep(0.22, 0.78, cloud * 0.68 + cloud2 * 0.38);

        float poleGlow = 0.55 * exp(-length(z - p1) * 4.8) + 0.55 * exp(-length(z - p2) * 4.8)
                       + 0.45 * exp(-length(z - z1) * 5.2) + 0.45 * exp(-length(z - z2) * 5.2);

        float proj = dot(vLocalPos, uDecodeWaveDir);
        float distW = abs(proj - uDecodeWavePos);
        float wave = exp(-(distW * distW) / max(1.0, (uDecodeWaveWidth * 1.4) * (uDecodeWaveWidth * 1.4)));

        vec3 deepIndigo = vec3(0.05, 0.11, 0.24);
        vec3 slateMist  = vec3(0.18, 0.32, 0.54);
        vec3 coldSilver = vec3(0.76, 0.84, 0.94);
        vec3 amberGold  = vec3(0.88, 0.66, 0.34);

        // Subtle luminous Decoding Wave crest shimmer sweeping across the complex potential field
        float waveCrest = exp(-pow(distW / max(1.0, uDecodeWaveWidth * 0.38), 2.0));
        float poleDamp = smoothstep(0.97, 0.72, abs(dir.y));

        vec3 col = mix(deepIndigo, slateMist, mist) * 1.28;
        col += coldSilver * (reLine * 0.50 + imLine * 0.32) * poleDamp * (0.45 + 0.70 * wave + 0.30 * mist);
        col += mix(coldSilver, amberGold, 0.35) * waveCrest * (0.22 + 0.35 * mist);
        col += amberGold * poleGlow * 0.65 * poleDamp;

        float limb = pow(1.0 - ndv, 1.15) * 0.52 + 0.48;
        float alpha = (mist * 0.46 + (reLine + imLine) * 0.30 * poleDamp + poleGlow * 0.36 * poleDamp + waveCrest * 0.22) * limb * uOpacity;
        alpha = clamp(alpha, 0.0, 0.84);
        if (alpha < 0.005) discard;

        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  disposables.materials.push(complexNebulaMat);

  const complexNebulaMesh = new THREE.Mesh(nebulaShellGeo, complexNebulaMat);
  complexNebulaMesh.name = "ComplexPotentialNebula";
  root.add(complexNebulaMesh);

  // =========================================================================
  // LAYER 3: Analytical fwidth Geodesic Astrolabe & Poincaré Hyperbolic Arcs
  // =========================================================================
  const geodesicGeo = new THREE.SphereGeometry(outerRadius * 0.74, 64, 48);
  disposables.geometries.push(geodesicGeo);

  const geodesicMat = new THREE.ShaderMaterial({
    uniforms: { ...sharedUniforms },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUTAWAY_GLSL}
      uniform float uTime;
      uniform float uOpacity;
      uniform float uDecodeWavePos;
      uniform vec3 uDecodeWaveDir;
      uniform float uDecodeWaveWidth;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float aaLine(float val, float widthPx) {
        float w = max(fwidth(val), 1e-4);
        return 1.0 - smoothstep(0.0, widthPx * w, abs(val));
      }

      void main() {
        if (isCutawayClipped(vWorldPos)) discard;
        vec3 p = normalize(vLocalPos);
        float t = uTime * 0.04;

        float lat = asin(clamp(p.y, -1.0, 1.0));
        float lon = atan(p.z, p.x);

        float poleFade = smoothstep(0.95, 0.68, abs(p.y));
        float merVal = fract((lon / 6.2831853 + 0.5) * 12.0 + t * 0.15) - 0.5;
        float parVal = fract((lat / 3.1415926 + 0.5) * 8.0) - 0.5;
        float meridian = aaLine(merVal, 1.05) * poleFade;
        float parallel = aaLine(parVal, 1.05) * smoothstep(0.98, 0.85, abs(p.y));

        vec3 n1 = normalize(vec3(0.45, 0.78, 0.42));
        vec3 n2 = normalize(vec3(-0.62, 0.52, 0.58));
        vec3 n3 = normalize(vec3(0.25, -0.45, 0.85));
        float g1 = aaLine(dot(p, n1), 1.5);
        float g2 = aaLine(dot(p, n2), 1.5);
        float g3 = aaLine(dot(p, n3), 1.35);

        vec2 st = vec2(p.x, p.z) / max(0.25, 1.0 + abs(p.y));
        float rSt = length(st);
        float apollonian = aaLine(sin(rSt * 9.4247 - t * 1.2), 1.25) * smoothstep(0.1, 0.9, rSt);
        float hyperbolic = aaLine(sin(atan(st.y, st.x) * 6.0 + rSt * 4.2), 1.1) * smoothstep(0.15, 0.85, rSt);

        float inter12 = exp(-abs(dot(p, n1)) * 22.0) * exp(-abs(dot(p, n2)) * 22.0);
        float inter23 = exp(-abs(dot(p, n2)) * 22.0) * exp(-abs(dot(p, n3)) * 22.0);
        float inter31 = exp(-abs(dot(p, n3)) * 22.0) * exp(-abs(dot(p, n1)) * 22.0);
        float nodes = clamp((inter12 + inter23 + inter31) * 1.45, 0.0, 1.25);

        float proj = dot(vLocalPos, uDecodeWaveDir);
        float distW = abs(proj - uDecodeWavePos);
        float wave = exp(-(distW * distW) / max(1.0, (uDecodeWaveWidth * 1.35) * (uDecodeWaveWidth * 1.35)));

        float fineGrid = max(meridian, parallel) * 0.24;
        float heroArcs = max(max(g1, g2), g3) * 0.78;
        float curves = max(apollonian * 0.40, hyperbolic * 0.28);

        float lineMask = clamp(fineGrid + heroArcs + curves, 0.0, 1.0);
        vec3 silver = vec3(0.81, 0.86, 0.94);
        vec3 amber  = vec3(0.89, 0.68, 0.36);

        vec3 col = silver * lineMask * (0.50 + 0.55 * wave) + amber * (nodes * 1.18 + heroArcs * 0.25 * wave);
        float alpha = clamp((lineMask * (0.30 + 0.44 * wave) + nodes * 0.88) * uOpacity, 0.0, 0.92);
        if (alpha < 0.008) discard;

        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  disposables.materials.push(geodesicMat);

  const geodesicMesh = new THREE.Mesh(geodesicGeo, geodesicMat);
  geodesicMesh.name = "GeodesicAstrolabeNet";
  root.add(geodesicMesh);

  // =========================================================================
  // LAYER 4: Procedural Classical Math & Harmonic Sigil Atlas + Decoding Wave
  // =========================================================================
  const atlasTex = _createGlyphAtlasTexture();
  disposables.textures.push(atlasTex);

  const baseQuad = new THREE.PlaneGeometry(1, 1);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = baseQuad.index;
  instGeo.attributes.position = baseQuad.attributes.position;
  instGeo.attributes.uv = baseQuad.attributes.uv;
  baseQuad.dispose();

  const count = phaseData.actualGlyphCount;
  instGeo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(phaseData.glyphPositions.subarray(0, count * 3), 3));
  instGeo.setAttribute("aTangent", new THREE.InstancedBufferAttribute(phaseData.glyphTangents.subarray(0, count * 3), 3));
  instGeo.setAttribute("aTile", new THREE.InstancedBufferAttribute(phaseData.glyphTiles.subarray(0, count), 1));
  instGeo.setAttribute("aPhase", new THREE.InstancedBufferAttribute(phaseData.glyphPhases.subarray(0, count), 1));
  instGeo.setAttribute("aScale", new THREE.InstancedBufferAttribute(phaseData.glyphScales.subarray(0, count), 1));
  instGeo.instanceCount = count;
  disposables.geometries.push(instGeo);

  const glyphMat = new THREE.ShaderMaterial({
    uniforms: {
      ...sharedUniforms,
      uAtlas: { value: atlasTex },
      // Refined delicate astronomical scale (half of Round 1 to eliminate white soup clutter)
      uGlyphBaseSize: { value: outerRadius * 0.036 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOffset;
      attribute vec3 aTangent;
      attribute float aTile;
      attribute float aPhase;
      attribute float aScale;
      uniform float uTime;
      uniform float uGlyphBaseSize;
      uniform float uDecodeWavePos;
      uniform vec3 uDecodeWaveDir;
      uniform float uDecodeWaveWidth;
      varying vec2 vUv;
      varying float vWave;
      varying float vTile;
      varying vec3 vWorldPos;

      void main() {
        float ang = uTime * 0.045 + aPhase * 0.02;
        float ca = cos(ang * 0.25);
        float sa = sin(ang * 0.25);
        vec3 center = aOffset;
        center.xz = mat2(ca, -sa, sa, ca) * center.xz;

        float proj = dot(center, uDecodeWaveDir);
        float distW = abs(proj - uDecodeWavePos);
        // Tight Reality Decoding Wave: glyphs crystallize only near the sweeping wave crest
        float crest = exp(-(distW * distW) / max(1.0, uDecodeWaveWidth * uDecodeWaveWidth));
        float ghostHint = 0.045 + 0.03 * sin(uTime * 0.7 + aPhase);
        vWave = clamp(crest * 1.05 + ghostHint, 0.0, 1.0);
        vTile = aTile;

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

        vec2 t2 = vec2(dot(aTangent, camRight), dot(aTangent, camUp));
        float tLen = length(t2);
        vec2 tDir = tLen > 0.05 ? (t2 / tLen) : vec2(1.0, 0.0);
        vec3 right = camRight * tDir.x + camUp * tDir.y;
        vec3 up    = -camRight * tDir.y + camUp * tDir.x;

        // Distance fade so glyphs right in front of the camera lens don't blow up huge
        vec4 centerWp = modelMatrix * vec4(center, 1.0);
        float camDist = length(cameraPosition - centerWp.xyz);
        float nearFade = smoothstep(8.0, 26.0, camDist);

        float sz = uGlyphBaseSize * aScale * (0.55 + 0.65 * vWave) * (0.4 + 0.6 * nearFade);
        vec3 worldP = centerWp.xyz + (right * position.x + up * position.y) * sz;
        vWorldPos = worldP;
        vWave *= nearFade;

        float col = mod(aTile, 8.0);
        float row = floor(aTile / 8.0);
        vUv = (uv + vec2(col, 7.0 - row)) / 8.0;

        gl_Position = projectionMatrix * viewMatrix * vec4(worldP, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${CUTAWAY_GLSL}
      uniform sampler2D uAtlas;
      uniform float uOpacity;
      varying vec2 vUv;
      varying float vWave;
      varying float vTile;
      varying vec3 vWorldPos;

      void main() {
        if (isCutawayClipped(vWorldPos)) discard;
        if (vWave < 0.03) discard;

        // Subtle chromatic dispersion along the decoding wave crest
        float disp = 0.0014 * vWave;
        float rCh = texture2D(uAtlas, vUv + vec2(disp, 0.0)).a;
        float gCh = texture2D(uAtlas, vUv).a;
        float bCh = texture2D(uAtlas, vUv - vec2(disp, 0.0)).a;

        // Outside crest: blurred stardust whisper; inside crest: crisp engraved classical symbol
        float softMask = smoothstep(0.10, 0.72, gCh);
        float sharpMask = smoothstep(0.28, 0.56, gCh);
        float mask = mix(softMask * 0.35, sharpMask, smoothstep(0.15, 0.85, vWave));
        if (mask < 0.015) discard;

        vec3 silverBase = vec3(0.74, 0.82, 0.93);
        vec3 amberAccent = vec3(0.87, 0.67, 0.36);
        float isAccent = step(48.0, vTile);
        vec3 baseCol = mix(silverBase, amberAccent, isAccent * 0.68 + vWave * 0.18);

        vec3 col = baseCol * vec3(
          mix(gCh, rCh, 0.40),
          gCh,
          mix(gCh, bCh, 0.40)
        ) * (0.85 + 0.48 * vWave);

        float alpha = mask * (0.05 + 0.76 * vWave) * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  disposables.materials.push(glyphMat);

  const glyphMesh = new THREE.Mesh(instGeo, glyphMat);
  glyphMesh.name = "EquationGlyphDecodingStream";
  glyphMesh.frustumCulled = false;
  root.add(glyphMesh);

  return {
    object3D: root,
    uniforms: sharedUniforms,
    config: cfg,
    innerRadius,
    outerRadius,
    _disposables: disposables,
  };
}

export function updateMathematicalNebulaLayer(layer, params = {}) {
  if (!layer || !layer.uniforms) return;
  const u = layer.uniforms;
  const t = Number.isFinite(params.time) ? params.time : u.uTime.value + (params.dt || 0.016);
  u.uTime.value = t;

  if (Number.isFinite(params.opacity)) {
    u.uOpacity.value = THREE.MathUtils.clamp(params.opacity, 0.0, 1.5);
  }

  const wavePhase = Number.isFinite(params.decodeWavePhase)
    ? params.decodeWavePhase
    : Math.sin(t * (layer.config?.decodeWaveSpeed || 0.22));
  u.uDecodeWavePos.value = wavePhase * layer.outerRadius * 0.82;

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
}

export function disposeMathematicalNebulaLayer(layer) {
  if (!layer || !layer._disposables) return;
  for (const g of layer._disposables.geometries) g.dispose();
  for (const m of layer._disposables.materials) m.dispose();
  for (const t of layer._disposables.textures) t.dispose();
  layer._disposables.geometries.length = 0;
  layer._disposables.materials.length = 0;
  layer._disposables.textures.length = 0;
}
