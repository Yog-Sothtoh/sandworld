/**
 * Generic Sculpted Cartographic 3D Relief Terrain Backdrop Plugin (Zero Hardcoding).
 * Museum / Tabletop Diorama aesthetic:
 *  - Full 4K PBR texture pipeline (`albedo_url`, `normal_url`, `roughness_url`, `normal_scale`)
 *    with automatic fallback to procedural 2048px hillshaded cartographic CanvasTexture
 *    from `heightmap_url` + optional `rivers_url`.
 *  - Translucent clearcoat lacquer sea surface with gentle animated ripples over pre-baked
 *    bathymetry, or opaque antique celadon-slate water in procedural fallback mode.
 *  - Double-stepped beveled walnut wood tabletop plinth with antique matte bronze inlay rails,
 *    corner brackets, and optional vintage bronze compass rose decal.
 *  - Seamless in-place high-precision terrain detail patches (`detail_patches`) with smooth cosine
 *    edge feathering, polygonOffset + alpha-feather blending, distance-gated visibility, and unified
 *    elevation sampling via `getSurfaceHeightAt(x, z)`.
 *  - Generic 3D miniature `.glb` landmark mounting (`landmark_models`) with URL template caching,
 *    `clone(true)` instancing snapped to terrain elevation, and continuous distance-driven LOD
 *    (`min_dist`, `max_dist`, `fade_shell`), plus antique-bronze surveyor pins (`anchor_pillars`),
 *    dashed nautical rhumb arcs (`horizon_arcs`), and toggleable concentric cartographic distance
 *    rings (`distance_rings`).
 */

export async function createBackdrop(spec, ctx) {
  const THREE = ctx?.THREE;
  if (!THREE) {
    throw new Error("heightmap_terrain backdrop requires ctx.THREE");
  }

  const params = (spec && spec.params && typeof spec.params === "object") ? spec.params : {};
  const width = Number.isFinite(Number(params.width)) ? Number(params.width) : 48;
  const depth = Number.isFinite(Number(params.depth)) ? Number(params.depth) : 33;
  const maxHeight = Number.isFinite(Number(params.max_height)) ? Number(params.max_height) : 1.45;
  const reqSegments = Math.floor(Number(params.segments) || 256);
  const segments = Math.max(48, Math.min(512, Math.max(reqSegments, Math.round(reqSegments * 1.5))));
  const seaLevelNorm = Number.isFinite(Number(params.sea_level)) ? Number(params.sea_level) : 0.37;
  const smoothPasses = Number.isFinite(Number(params.smooth_passes))
    ? Math.max(0, Math.min(4, Math.floor(Number(params.smooth_passes))))
    : 1;
  const normalScaleVal = Number.isFinite(Number(params.normal_scale)) ? Number(params.normal_scale) : 1.15;

  const enableMirrorUnderside =
    params.mirror_underside !== undefined
      ? params.mirror_underside !== false
      : (spec?.mirror_underside !== false);

  const rawDirFlow =
    (params.directional_time_flow && typeof params.directional_time_flow === "object")
      ? params.directional_time_flow
      : ((spec?.directional_time_flow && typeof spec.directional_time_flow === "object")
          ? spec.directional_time_flow
          : {});
  const dirTimeFlow = {
    north: Number.isFinite(Number(rawDirFlow.north)) ? Number(rawDirFlow.north) : 0.0,
    west: Number.isFinite(Number(rawDirFlow.west)) ? Number(rawDirFlow.west) : -1.0,
    east: Number.isFinite(Number(rawDirFlow.east)) ? Number(rawDirFlow.east) : 2.2,
    south: Number.isFinite(Number(rawDirFlow.south)) ? Number(rawDirFlow.south) : 1.0,
  };

  let currentWPhase = 0.0;
  let timeFlowVelocity = 1.0;
  let lastExternalTime = null;
  let waterPhaseTime = 0.0;

  const terrainWipeUniforms = {
    uWPhase: { value: 0.0 },
    uMapWidth: { value: width },
    uMapDepth: { value: depth },
    uMaxHeight: { value: maxHeight },
    uSeaLevelY: { value: 0.03 },
    uThemeDark: { value: 0.0 },
  };

  function attachWAxisWipeShader(material, cacheKeySuffix) {
    if (!material) return;
    material.customProgramCacheKey = () => `heightmap_w_wipe_v1_${cacheKeySuffix}`;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWPhase = terrainWipeUniforms.uWPhase;
      shader.uniforms.uMapWidth = terrainWipeUniforms.uMapWidth;
      shader.uniforms.uMapDepth = terrainWipeUniforms.uMapDepth;
      shader.uniforms.uMaxHeight = terrainWipeUniforms.uMaxHeight;
      shader.uniforms.uSeaLevelY = terrainWipeUniforms.uSeaLevelY;
      shader.uniforms.uThemeDark = terrainWipeUniforms.uThemeDark;

      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
varying vec3 vWipeWorldPos;
varying float vWipeLocalY;`
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
vec4 wipeWorldPos4 = modelMatrix * vec4(transformed, 1.0);
vWipeWorldPos = wipeWorldPos4.xyz;
vWipeLocalY = transformed.y;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform float uWPhase;
uniform float uMapWidth;
uniform float uMapDepth;
uniform float uMaxHeight;
uniform float uSeaLevelY;
uniform float uThemeDark;
varying vec3 vWipeWorldPos;
varying float vWipeLocalY;

float wipeHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}`
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
float wipeMaskVal = 0.0;
float wipeFoilMask = 0.0;
float wipeCoreLine = 0.0;
float wipeBrush = 1.0;
{
  float absW = abs(uWPhase);
  float wipeActive = smoothstep(0.001, 0.012, absW);
  if (wipeActive > 0.0005) {
    float uX = clamp((vWipeWorldPos.x + uMapWidth * 0.5) / max(0.001, uMapWidth), 0.0, 1.0);
    float signedDist = (uWPhase >= 0.0) ? (absW - uX) : (uX - (1.0 - absW));
    float aaW = max(fwidth(uX) * 1.4, 0.0018);
    wipeMaskVal = wipeActive * smoothstep(-aaW, aaW, signedDist);

    float edgePresence = smoothstep(0.002, 0.024, absW) * (1.0 - smoothstep(0.976, 0.998, absW));
    float dWorld = abs(signedDist) * uMapWidth;
    wipeBrush = 0.84 + 0.16 * sin(vWipeWorldPos.z * 34.0 + vWipeWorldPos.y * 22.0);
    wipeCoreLine = edgePresence * exp(-pow(dWorld / 0.044, 2.0));
    float bezelSheen = edgePresence * exp(-pow(dWorld / 0.14, 2.0)) * 0.22;
    float grooveDark = edgePresence * smoothstep(0.032, 0.072, dWorld) * (1.0 - smoothstep(0.072, 0.17, dWorld)) * 0.44;

    if (wipeMaskVal > 0.001) {
      float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
      float invLum = 1.0 - clamp(lum, 0.0, 1.0);
      float elevNorm = clamp((vWipeLocalY - uSeaLevelY) / max(0.12, uMaxHeight), 0.0, 1.0);
      float landMask = smoothstep(0.015, 0.065, elevNorm);

      float cMaj = elevNorm * 9.0;
      float fMaj = abs(fract(cMaj - 0.5) - 0.5) / max(fwidth(cMaj), 0.014);
      float lineMajor = (1.0 - smoothstep(0.0, 1.30, fMaj)) * landMask;

      float cMin = elevNorm * 27.0;
      float fMin = abs(fract(cMin - 0.5) - 0.5) / max(fwidth(cMin), 0.024);
      float lineMinor = (1.0 - smoothstep(0.0, 1.40, fMin)) * 0.40 * landMask;

      float hatch = sin((vWipeWorldPos.x * 16.0 + vWipeWorldPos.z * 16.0)) * 0.5 + 0.5;
      float microGrain = wipeHash21(floor(vWipeWorldPos.xz * 20.0));
      float etchTex = mix(0.90, 1.08, hatch * 0.58 + microGrain * 0.42);

      vec3 obsidianDeep = mix(vec3(0.022, 0.024, 0.030), vec3(0.016, 0.018, 0.024), uThemeDark);
      vec3 obsidianSlate = mix(vec3(0.068, 0.072, 0.084), vec3(0.052, 0.056, 0.068), uThemeDark);
      vec3 obsidianCol = mix(obsidianDeep, obsidianSlate, invLum * 0.62 + elevNorm * 0.38) * etchTex;

      vec3 bronzeFoil = vec3(0.54, 0.39, 0.19) * (0.88 + 0.12 * wipeBrush);
      vec3 bronzeRidge = vec3(0.74, 0.57, 0.31);
      float ridgeAccent = pow(elevNorm, 1.65) * 0.30 * landMask;
      float invRelief = smoothstep(0.56, 0.90, invLum) * 0.16 * landMask;
      wipeFoilMask = clamp(lineMajor * 0.85 + lineMinor * 0.36 + ridgeAccent + invRelief, 0.0, 1.0);

      vec3 mirrorCol = mix(obsidianCol, mix(bronzeFoil, bronzeRidge, elevNorm * 0.58), wipeFoilMask);
      diffuseColor.rgb = mix(diffuseColor.rgb, mirrorCol, wipeMaskVal);
    }

    diffuseColor.rgb *= (1.0 - grooveDark);
    vec3 scanBronze = vec3(0.84, 0.66, 0.34) * wipeBrush;
    diffuseColor.rgb = mix(diffuseColor.rgb, scanBronze, clamp(wipeCoreLine * 0.96 + bezelSheen * 0.38, 0.0, 1.0));
  }
}`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
if (wipeMaskVal > 0.001) {
  roughnessFactor = mix(roughnessFactor, mix(0.64, 0.28, wipeFoilMask), wipeMaskVal);
}
if (wipeCoreLine > 0.001) {
  roughnessFactor = mix(roughnessFactor, 0.22, wipeCoreLine);
}`
        )
        .replace(
          "#include <metalnessmap_fragment>",
          `#include <metalnessmap_fragment>
if (wipeMaskVal > 0.001) {
  metalnessFactor = mix(metalnessFactor, mix(0.16, 0.84, wipeFoilMask), wipeMaskVal);
}
if (wipeCoreLine > 0.001) {
  metalnessFactor = mix(metalnessFactor, 0.92, wipeCoreLine);
}`
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
if (wipeCoreLine > 0.001) {
  totalEmissiveRadiance += vec3(0.46, 0.34, 0.15) * wipeCoreLine * wipeBrush * mix(0.62, 0.92, uThemeDark);
}`
        );
    };
  }

  const maxAnisotropy = Math.min(
    16,
    Math.max(1, ctx?.renderer?.capabilities?.getMaxAnisotropy?.() || 16)
  );

  const segX = segments;
  const segZ = Math.max(32, Math.round((segments * depth) / width));

  const root = new THREE.Group();
  root.name = "backdrop_heightmap_terrain";

  let isDisposed = false;
  const disposableGeos = new Set();
  const disposableMats = new Set();
  const disposableTexs = new Set();

  function trackGeo(g) { if (g) disposableGeos.add(g); return g; }
  function trackMat(m) { if (m) disposableMats.add(m); return m; }
  function trackTex(t) { if (t) disposableTexs.add(t); return t; }

  const gridCols = segX + 1;
  const gridRows = segZ + 1;
  const heightGrid = new Float32Array(gridCols * gridRows);
  const baseMeshYGrid = new Float32Array(gridCols * gridRows);

  function hash2(ix, iz) {
    const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  }
  function valueNoise(x, z) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
    const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
    return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
  }
  function fbm(x, z) {
    let v = 0, amp = 0.5, freq = 1.0;
    for (let o = 0; o < 5; o++) {
      v += amp * valueNoise(x * freq, z * freq);
      freq *= 2.05;
      amp *= 0.5;
    }
    return v;
  }

  // Classify a pixel from an optional rivers/water mask (color-keyed magenta-water + white-land + blue-river convention)
  function classifyMaskPixel(r, g, b, a) {
    if (a < 20) return 0; // transparent -> ignore
    if (r > 200 && g < 60 && b > 80) return 1; // water (ocean / inland lake)
    if (r > 210 && g > 210 && b > 210) return 2; // land
    if ((b > 75 && r < 90) || (g > 180 && r < 80 && b < 80) || (r > 180 && g < 60 && b < 60)) return 3; // river
    return 2;
  }

  // Gentle land-only Gaussian smoothing that strictly preserves lakes, bays, and coastlines
  function smoothLandSamples(src, isWaterMask, passes, cols = gridCols, rows = gridRows, seaNorm = seaLevelNorm) {
    let cur = new Float32Array(src);
    let nxt = new Float32Array(src.length);
    for (let p = 0; p < passes; p++) {
      for (let iz = 0; iz < rows; iz++) {
        for (let ix = 0; ix < cols; ix++) {
          const idx = iz * cols + ix;
          if ((isWaterMask && isWaterMask[idx]) || cur[idx] <= seaNorm) {
            nxt[idx] = cur[idx];
            continue;
          }
          let sum = 0;
          let wSum = 0;
          for (let dz = -1; dz <= 1; dz++) {
            const nz = iz + dz;
            if (nz < 0 || nz >= rows) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const nx = ix + dx;
              if (nx < 0 || nx >= cols) continue;
              const nIdx = nz * cols + nx;
              if ((isWaterMask && isWaterMask[nIdx]) || cur[nIdx] <= seaNorm) continue;
              const w = (dx === 0 && dz === 0) ? 4 : ((dx === 0 || dz === 0) ? 2 : 1);
              sum += cur[nIdx] * w;
              wSum += w;
            }
          }
          nxt[idx] = wSum > 0 ? sum / wSum : cur[idx];
        }
      }
      const tmp = cur;
      cur = nxt;
      nxt = tmp;
    }
    return cur;
  }

  let refreshWaterDepthTexture = null;
  let refreshUndersideRelief = null;

  const terrainGeo = trackGeo(new THREE.PlaneGeometry(width, depth, segX, segZ));
  terrainGeo.rotateX(-Math.PI / 2);

  // Smooth shoreline height ramp to eliminate abrupt vertical cliffs at water boundaries
  function evalTerrainElevation(sampleVal, seaNorm, maxH, seabedY, forcedWater) {
    const shoreHalf = 0.024;
    const waterSurfaceApprox = 0.03;
    const shoreTop = 0.072;
    const denom = Math.max(0.05, 1.0 - seaNorm);
    if (forcedWater) {
      return { surfH: 0.0, meshY: seabedY };
    }
    if (sampleVal <= seaNorm - shoreHalf) {
      return { surfH: 0.0, meshY: seabedY };
    }
    if (sampleVal < seaNorm + shoreHalf) {
      const t = (sampleVal - (seaNorm - shoreHalf)) / (2.0 * shoreHalf);
      const s = t * t * (3.0 - 2.0 * t);
      const meshY = seabedY + (shoreTop - seabedY) * s;
      const surfH = sampleVal <= seaNorm ? 0.0 : Math.max(waterSurfaceApprox, meshY);
      return { surfH, meshY };
    }
    const normAbove = Math.max(0.0, (sampleVal - seaNorm) / denom);
    const h = shoreTop + Math.pow(normAbove, 0.92) * maxH;
    return { surfH: h, meshY: h };
  }

  function applyMeshHeights(rawSamples, waterMask, shallowSeabed) {
    const smoothed = smoothPasses > 0 ? smoothLandSamples(rawSamples, waterMask, smoothPasses) : rawSamples;
    const posAttr = terrainGeo.attributes.position;
    const seabedY = shallowSeabed ? -0.06 : -0.58;

    for (let iz = 0; iz < gridRows; iz++) {
      for (let ix = 0; ix < gridCols; ix++) {
        const idx = iz * gridCols + ix;
        const forcedWater = waterMask ? waterMask[idx] === 1 : false;
        const ev = evalTerrainElevation(smoothed[idx], seaLevelNorm, maxHeight, seabedY, forcedWater);
        heightGrid[idx] = ev.surfH;
        baseMeshYGrid[idx] = ev.meshY;
        posAttr.setY(idx, ev.meshY);
      }
    }
    posAttr.needsUpdate = true;
    terrainGeo.computeVertexNormals();
    if (typeof refreshWaterDepthTexture === "function") {
      refreshWaterDepthTexture(smoothed, waterMask);
    }
    if (typeof refreshUndersideRelief === "function") {
      refreshUndersideRelief();
    }
  }

  // Build crisp 2048px cartographic relief + coastline + rivers CanvasTexture (client-side fallback)
  function buildHighResCartographicTexture(hmData, hmW, hmH, rvData, seaNorm = seaLevelNorm) {
    const canvas = document.createElement("canvas");
    canvas.width = hmW;
    canvas.height = hmH;
    const ctx2d = canvas.getContext("2d");
    const out = ctx2d.createImageData(hmW, hmH);
    const d = out.data;
    const denom = Math.max(0.05, 1.0 - seaNorm);

    const elevArr = new Float32Array(hmW * hmH);
    const kindArr = new Uint8Array(hmW * hmH); // 1=water, 2=land, 3=river

    for (let i = 0; i < hmW * hmH; i++) {
      const e = hmData[i * 4] / 255.0;
      elevArr[i] = e;
      if (rvData) {
        const k = classifyMaskPixel(rvData[i * 4], rvData[i * 4 + 1], rvData[i * 4 + 2], rvData[i * 4 + 3]);
        kindArr[i] = k !== 0 ? k : (e <= seaNorm ? 1 : 2);
      } else {
        kindArr[i] = e <= seaNorm ? 1 : 2;
      }
    }

    // Light direction for classic NW cartographic hillshading
    const lx = -0.62, ly = 0.58, lz = -0.52;

    for (let y = 0; y < hmH; y++) {
      const ym = Math.max(0, y - 1);
      const yp = Math.min(hmH - 1, y + 1);
      for (let x = 0; x < hmW; x++) {
        const idx = y * hmW + x;
        const p = idx * 4;
        const kind = kindArr[idx];

        if (kind === 1) {
          // Ocean / Inland Lake: muted antique celadon-slate
          d[p] = 104;
          d[p + 1] = 126;
          d[p + 2] = 135;
          d[p + 3] = 255;
          continue;
        }

        if (kind === 3) {
          // Engraved river channel: deep antique slate-blue ink
          d[p] = 74;
          d[p + 1] = 104;
          d[p + 2] = 122;
          d[p + 3] = 255;
          continue;
        }

        const xm = Math.max(0, x - 1);
        const xp = Math.min(hmW - 1, x + 1);

        // Check coastline or river-bank adjacency for crisp hand-drawn sepia ink edge
        const isCoast =
          kindArr[y * hmW + xm] === 1 || kindArr[y * hmW + xp] === 1 ||
          kindArr[ym * hmW + x] === 1 || kindArr[yp * hmW + x] === 1;
        const nearRiver =
          kindArr[y * hmW + xm] === 3 || kindArr[y * hmW + xp] === 3 ||
          kindArr[ym * hmW + x] === 3 || kindArr[yp * hmW + x] === 3;

        // Per-pixel Sobel hillshade
        const gx = (elevArr[y * hmW + xp] - elevArr[y * hmW + xm]) * 18.0;
        const gz = (elevArr[yp * hmW + x] - elevArr[ym * hmW + x]) * 18.0;
        const invLen = 1.0 / Math.sqrt(gx * gx + 1.0 + gz * gz);
        const nx = -gx * invLen;
        const ny = invLen;
        const nz = -gz * invLen;
        const ndotl = Math.max(0.0, nx * lx + ny * ly + nz * lz);
        const hillshade = 0.68 + ndotl * 0.48;

        const normAbove = Math.max(0, Math.min(1, (elevArr[idx] - seaNorm) / denom));

        // Rich aged-parchment & carved stone topographic ramp
        let r, g, b;
        if (normAbove < 0.18) {
          const t = normAbove / 0.18;
          r = 212 - t * 18;
          g = 198 - t * 14;
          b = 166 - t * 20;
        } else if (normAbove < 0.48) {
          const t = (normAbove - 0.18) / 0.30;
          r = 194 - t * 34;
          g = 184 - t * 38;
          b = 146 - t * 34;
        } else if (normAbove < 0.78) {
          const t = (normAbove - 0.48) / 0.30;
          r = 160 - t * 22;
          g = 146 - t * 22;
          b = 112 - t * 16;
        } else {
          const t = Math.min(1, (normAbove - 0.78) / 0.20);
          r = 138 + t * 92;
          g = 124 + t * 100;
          b = 96 + t * 116;
        }

        if (isCoast) {
          r *= 0.66;
          g *= 0.62;
          b *= 0.56;
        } else if (nearRiver) {
          r = r * 0.55 + 78 * 0.45;
          g = g * 0.55 + 106 * 0.45;
          b = b * 0.55 + 122 * 0.45;
        }

        d[p] = Math.max(0, Math.min(255, Math.round(r * hillshade)));
        d[p + 1] = Math.max(0, Math.min(255, Math.round(g * hillshade)));
        d[p + 2] = Math.max(0, Math.min(255, Math.round(b * hillshade)));
        d[p + 3] = 255;
      }
    }

    ctx2d.putImageData(out, 0, 0);
    const tex = trackTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAnisotropy;
    return tex;
  }

  // Procedural seamless tileable water ripple normal map for subtle museum skylight shimmer
  function buildWaterRippleNormalTexture() {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx2d = canvas.getContext("2d");
    const img = ctx2d.createImageData(size, size);
    const d = img.data;
    const twoPi = Math.PI * 2;

    const heights = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      const v = (y / size) * twoPi;
      for (let x = 0; x < size; x++) {
        const u = (x / size) * twoPi;
        const w1 = Math.sin(u * 2 + v * 1) * 0.35;
        const w2 = Math.cos(u * 3 - v * 2 + 0.8) * 0.25;
        const w3 = Math.sin(u * 5 + v * 4 + 1.9) * 0.16;
        const w4 = Math.cos(u * 1 + v * 6 - 0.5) * 0.14;
        const w5 = Math.sin(u * 7 - v * 5 + 2.4) * 0.10;
        heights[y * size + x] = w1 + w2 + w3 + w4 + w5;
      }
    }

    const strength = 2.4;
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
        const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
        const inv = 1.0 / Math.sqrt(dx * dx + dy * dy + 1.0);
        const nx = -dx * inv;
        const ny = -dy * inv;
        const nz = inv;
        const p = (y * size + x) * 4;
        d[p] = Math.round((nx * 0.5 + 0.5) * 255);
        d[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        d[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        d[p + 3] = 255;
      }
    }

    ctx2d.putImageData(img, 0, 0);
    const tex = trackTex(new THREE.CanvasTexture(canvas));
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(Math.max(4, Math.round(width / 5)), Math.max(3, Math.round(depth / 5)));
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  // Vintage engraved antique-bronze compass rose CanvasTexture
  function buildCompassRoseTexture() {
    const size = 512;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext("2d");
    const cx = size / 2;
    const cy = size / 2;

    c.clearRect(0, 0, size, size);

    const bronzeLight = "#c9aa6e";
    const bronzeMid = "#9a7a43";
    const bronzeDark = "#4a3820";

    // Outer engraved degree rings
    c.strokeStyle = "rgba(182, 148, 90, 0.72)";
    c.lineWidth = 3;
    c.beginPath();
    c.arc(cx, cy, 198, 0, Math.PI * 2);
    c.stroke();

    c.strokeStyle = "rgba(154, 122, 67, 0.55)";
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(cx, cy, 186, 0, Math.PI * 2);
    c.stroke();

    c.beginPath();
    c.arc(cx, cy, 126, 0, Math.PI * 2);
    c.stroke();

    // 32 delicate nautical degree ticks
    for (let i = 0; i < 32; i++) {
      const ang = (i / 32) * Math.PI * 2;
      const isMajor = i % 4 === 0;
      const r0 = isMajor ? 176 : 186;
      const r1 = 198;
      c.strokeStyle = isMajor ? "rgba(198, 166, 108, 0.85)" : "rgba(154, 122, 67, 0.55)";
      c.lineWidth = isMajor ? 2.2 : 1.1;
      c.beginPath();
      c.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      c.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      c.stroke();
    }

    // Subtle rhumb hairline crosshairs extending to outer ring
    c.strokeStyle = "rgba(154, 122, 67, 0.38)";
    c.lineWidth = 1.2;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(cx + Math.cos(ang) * 196, cy + Math.sin(ang) * 196);
      c.stroke();
    }

    // Helper to draw faceted two-tone compass star points
    function drawStarPoints(count, outerR, innerR, offsetAngle) {
      for (let i = 0; i < count; i++) {
        const ang = offsetAngle + (i / count) * Math.PI * 2;
        const leftAng = ang - Math.PI / count;
        const rightAng = ang + Math.PI / count;
        const tipX = cx + Math.cos(ang) * outerR;
        const tipY = cy + Math.sin(ang) * outerR;
        const lx = cx + Math.cos(leftAng) * innerR;
        const ly = cy + Math.sin(leftAng) * innerR;
        const rx = cx + Math.cos(rightAng) * innerR;
        const ry = cy + Math.sin(rightAng) * innerR;

        // Lit half
        c.fillStyle = bronzeLight;
        c.beginPath();
        c.moveTo(cx, cy);
        c.lineTo(tipX, tipY);
        c.lineTo(lx, ly);
        c.closePath();
        c.fill();

        // Shaded half
        c.fillStyle = bronzeDark;
        c.beginPath();
        c.moveTo(cx, cy);
        c.lineTo(tipX, tipY);
        c.lineTo(rx, ry);
        c.closePath();
        c.fill();

        // Crisp engraved outline
        c.strokeStyle = bronzeMid;
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(cx, cy);
        c.lineTo(tipX, tipY);
        c.lineTo(lx, ly);
        c.closePath();
        c.stroke();
      }
    }

    // 8 minor intermediate points, 4 intercardinal points, 4 cardinal points
    drawStarPoints(8, 108, 22, Math.PI / 8);
    drawStarPoints(4, 146, 26, Math.PI / 4);
    drawStarPoints(4, 184, 30, -Math.PI / 2);

    // Center antique bronze boss
    c.fillStyle = bronzeLight;
    c.beginPath();
    c.arc(cx, cy, 14, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = bronzeDark;
    c.lineWidth = 2.5;
    c.stroke();

    c.fillStyle = bronzeDark;
    c.beginPath();
    c.arc(cx, cy, 5, 0, Math.PI * 2);
    c.fill();

    // Cardinal labels (N, E, S, W)
    c.fillStyle = "rgba(212, 180, 120, 0.92)";
    c.font = "600 32px Georgia, 'Times New Roman', serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("N", cx, cy - 224);
    c.fillText("S", cx, cy + 226);
    c.fillText("E", cx + 224, cy + 2);
    c.fillText("W", cx - 224, cy + 2);

    const tex = trackTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  // Procedural fallback heights
  const defaultSamples = new Float32Array(gridCols * gridRows);
  for (let iz = 0; iz < gridRows; iz++) {
    for (let ix = 0; ix < gridCols; ix++) {
      const nx = (ix / segX) * 2 - 1;
      const nz = (iz / segZ) * 2 - 1;
      const radial = Math.max(0, 1 - Math.sqrt(nx * nx * 0.9 + nz * nz * 1.15));
      defaultSamples[iz * gridCols + ix] = Math.min(1, fbm(ix * 0.045, iz * 0.045) * 0.78 + radial * 0.42);
    }
  }
  applyMeshHeights(defaultSamples, null, Boolean(params.albedo_url));

  const terrainMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#d4c5a3"),
    roughness: 0.88,
    metalness: 0.03,
  }));
  attachWAxisWipeShader(terrainMat, "main_terrain");
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = true;
  terrainMesh.name = "heightmap_terrain_mesh";
  root.add(terrainMesh);

  const textureLoader = new THREE.TextureLoader();
  textureLoader.setCrossOrigin("anonymous");

  function loadTextureAsync(url, isSRGB) {
    return new Promise((resolve, reject) => {
      textureLoader.load(
        url,
        (tex) => {
          if (isDisposed) {
            tex.dispose();
            resolve(null);
            return;
          }
          tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.anisotropy = maxAnisotropy;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.needsUpdate = true;
          trackTex(tex);
          resolve(tex);
        },
        undefined,
        reject
      );
    });
  }

  async function loadImageRGBA(url, w, h) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const g = c.getContext("2d");
        g.imageSmoothingEnabled = w >= 1024;
        g.drawImage(img, 0, 0, w, h);
        resolve(g.getImageData(0, 0, w, h).data);
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  // 1. Load pre-baked 4K PBR textures (albedo_url, normal_url, roughness_url) in parallel
  let hasPrebakedAlbedo = false;
  const [albedoTex, normalTex, roughnessTex] = await Promise.all([
    params.albedo_url ? loadTextureAsync(params.albedo_url, true).catch(() => null) : Promise.resolve(null),
    params.normal_url ? loadTextureAsync(params.normal_url, false).catch(() => null) : Promise.resolve(null),
    params.roughness_url ? loadTextureAsync(params.roughness_url, false).catch(() => null) : Promise.resolve(null),
  ]);

  if (albedoTex) {
    hasPrebakedAlbedo = true;
    terrainMat.color.setHex(0xffffff);
    terrainMat.map = albedoTex;
  }
  if (normalTex) {
    terrainMat.normalMap = normalTex;
    terrainMat.normalScale = new THREE.Vector2(normalScaleVal, normalScaleVal);
  }
  if (roughnessTex) {
    terrainMat.roughnessMap = roughnessTex;
    terrainMat.roughness = 1.0;
    terrainMat.metalness = 0.04;
  }
  if (albedoTex || normalTex || roughnessTex) {
    terrainMat.needsUpdate = true;
  }

  // 2. Load heightmap (+ optional rivers mask) for 3D mesh displacement and procedural fallback texture
  if (params.heightmap_url) {
    try {
      const needClientTexture = !hasPrebakedAlbedo;
      const texW = 2048;
      const texH = Math.round((2048 * depth) / width);

      const [hmMeshRGBA, rvMeshRGBA, hmTexRGBA, rvTexRGBA] = await Promise.all([
        loadImageRGBA(params.heightmap_url, gridCols, gridRows),
        params.rivers_url ? loadImageRGBA(params.rivers_url, gridCols, gridRows).catch(() => null) : Promise.resolve(null),
        needClientTexture ? loadImageRGBA(params.heightmap_url, texW, texH) : Promise.resolve(null),
        (needClientTexture && params.rivers_url)
          ? loadImageRGBA(params.rivers_url, texW, texH).catch(() => null)
          : Promise.resolve(null),
      ]);

      const meshSamples = new Float32Array(gridCols * gridRows);
      let meshWaterMask = null;
      if (rvMeshRGBA) {
        meshWaterMask = new Uint8Array(gridCols * gridRows);
      }
      for (let i = 0; i < meshSamples.length; i++) {
        meshSamples[i] = hmMeshRGBA[i * 4] / 255.0;
        if (rvMeshRGBA) {
          const k = classifyMaskPixel(
            rvMeshRGBA[i * 4],
            rvMeshRGBA[i * 4 + 1],
            rvMeshRGBA[i * 4 + 2],
            rvMeshRGBA[i * 4 + 3]
          );
          meshWaterMask[i] = k === 1 ? 1 : 0;
        }
      }
      applyMeshHeights(meshSamples, meshWaterMask, hasPrebakedAlbedo);

      if (needClientTexture && hmTexRGBA) {
        const cartoTex = buildHighResCartographicTexture(hmTexRGBA, texW, texH, rvTexRGBA);
        terrainMat.color.setHex(0xffffff);
        terrainMat.map = cartoTex;
        terrainMat.needsUpdate = true;
      }
    } catch {
      // Keep fallback heights/material
    }
  }

  // 3. Sea Surface: Water of Memory Parallax + Multi-Directional Relativistic Ocean Time ShaderMaterial
  const seaLevelY = hasPrebakedAlbedo ? 0.03 : 0.02;
  terrainWipeUniforms.uSeaLevelY.value = seaLevelY;
  const waterGeo = trackGeo(new THREE.PlaneGeometry(width - 0.06, depth - 0.06, 96, 64));
  waterGeo.rotateX(-Math.PI / 2);

  // Build smooth shoreline proximity & bathymetry DataTexture from heightGrid for Fresnel coast blending
  const depthTexW = 256;
  const depthTexH = Math.max(128, Math.round((256 * depth) / width));
  const depthTexData = new Uint8Array(depthTexW * depthTexH * 4);
  const waterDepthTex = trackTex(
    new THREE.DataTexture(depthTexData, depthTexW, depthTexH, THREE.RGBAFormat, THREE.UnsignedByteType)
  );
  waterDepthTex.wrapS = THREE.ClampToEdgeWrapping;
  waterDepthTex.wrapT = THREE.ClampToEdgeWrapping;
  waterDepthTex.magFilter = THREE.LinearFilter;
  waterDepthTex.minFilter = THREE.LinearFilter;
  waterDepthTex.flipY = false;

  refreshWaterDepthTexture = function (samplesArr, waterMaskArr) {
    const mask = new Float32Array(depthTexW * depthTexH);
    const elev = new Float32Array(depthTexW * depthTexH);
    const maxDistCells = 18.0;
    const dist = new Float32Array(depthTexW * depthTexH);

    for (let y = 0; y < depthTexH; y++) {
      const v = y / (depthTexH - 1);
      const gz = Math.min(gridRows - 1, Math.max(0, Math.round(v * (gridRows - 1))));
      for (let x = 0; x < depthTexW; x++) {
        const u = x / (depthTexW - 1);
        const gx = Math.min(gridCols - 1, Math.max(0, Math.round(u * (gridCols - 1))));
        const gIdx = gz * gridCols + gx;
        const idx = y * depthTexW + x;
        const sVal = samplesArr ? samplesArr[gIdx] : (heightGrid[gIdx] > 0.001 ? seaLevelNorm + 0.1 : 0.0);
        const isWater = waterMaskArr ? waterMaskArr[gIdx] === 1 : sVal <= seaLevelNorm;
        mask[idx] = isWater ? 1.0 : 0.0;
        elev[idx] = Math.max(0, Math.min(1, sVal));
        dist[idx] = isWater ? maxDistCells : 0.0;
      }
    }

    // Fast two-pass Chamfer distance transform for silky-smooth coastal depth gradient
    for (let y = 0; y < depthTexH; y++) {
      for (let x = 0; x < depthTexW; x++) {
        const idx = y * depthTexW + x;
        let d = dist[idx];
        if (d <= 0.0) continue;
        if (x > 0) d = Math.min(d, dist[idx - 1] + 1.0);
        if (y > 0) d = Math.min(d, dist[idx - depthTexW] + 1.0);
        if (x > 0 && y > 0) d = Math.min(d, dist[idx - depthTexW - 1] + 1.414);
        if (x + 1 < depthTexW && y > 0) d = Math.min(d, dist[idx - depthTexW + 1] + 1.414);
        dist[idx] = d;
      }
    }
    for (let y = depthTexH - 1; y >= 0; y--) {
      for (let x = depthTexW - 1; x >= 0; x--) {
        const idx = y * depthTexW + x;
        let d = dist[idx];
        if (d <= 0.0) continue;
        if (x + 1 < depthTexW) d = Math.min(d, dist[idx + 1] + 1.0);
        if (y + 1 < depthTexH) d = Math.min(d, dist[idx + depthTexW] + 1.0);
        if (x + 1 < depthTexW && y + 1 < depthTexH) d = Math.min(d, dist[idx + depthTexW + 1] + 1.414);
        if (x > 0 && y + 1 < depthTexH) d = Math.min(d, dist[idx + depthTexW - 1] + 1.414);
        dist[idx] = d;
      }
    }

    for (let i = 0; i < depthTexW * depthTexH; i++) {
      const p = i * 4;
      const normD = Math.max(0, Math.min(1, dist[i] / maxDistCells));
      depthTexData[p] = Math.round(normD * 255);
      depthTexData[p + 1] = Math.round(elev[i] * 255);
      depthTexData[p + 2] = Math.round(mask[i] * 255);
      depthTexData[p + 3] = 255;
    }
    waterDepthTex.needsUpdate = true;
  };
  // Populate immediately from current heightGrid
  refreshWaterDepthTexture(null, null);

  const waterUniforms = {
    uTime: { value: 0.0 },
    uTimeVelocity: { value: 1.0 },
    uDirTimeFlow: {
      value: new THREE.Vector4(
        dirTimeFlow.north,
        dirTimeFlow.west,
        dirTimeFlow.east,
        dirTimeFlow.south
      ),
    },
    uMapSize: { value: new THREE.Vector2(width, depth) },
    uDepthTex: { value: waterDepthTex },
    uHasPrebaked: { value: hasPrebakedAlbedo ? 1.0 : 0.0 },
    uWPhase: terrainWipeUniforms.uWPhase,
    uThemeDark: terrainWipeUniforms.uThemeDark,
  };

  const waterVertShader = `
uniform vec2 uMapSize;
varying vec3 vWorldPos;
varying vec2 vMapUv;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vMapUv = vec2(
    (wp.x + uMapSize.x * 0.5) / max(0.001, uMapSize.x),
    (wp.z + uMapSize.y * 0.5) / max(0.001, uMapSize.y)
  );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

  const waterFragShader = `
uniform float uTime;
uniform float uTimeVelocity;
uniform vec4 uDirTimeFlow;
uniform vec2 uMapSize;
uniform sampler2D uDepthTex;
uniform float uHasPrebaked;
uniform float uWPhase;
uniform float uThemeDark;

varying vec3 vWorldPos;
varying vec2 vMapUv;

float wHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float wNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x),
    mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float wFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * wNoise(p);
    p = rot * p * 2.04;
    a *= 0.5;
  }
  return v;
}

// Analytical multi-octave ocean wave gradient (returns vec3(dh/dx, dh/dz, height))
vec3 evalOceanWaves(vec2 pos, float t, float speedAmp) {
  vec2 grad = vec2(0.0);
  float h = 0.0;

  vec2 d1 = normalize(vec2( 0.84,  0.54));
  vec2 d2 = normalize(vec2(-0.62,  0.78));
  vec2 d3 = normalize(vec2( 0.31, -0.95));
  vec2 d4 = normalize(vec2(-0.92, -0.39));
  vec2 d5 = normalize(vec2( 0.56, -0.83));

  float p1 = dot(pos, d1) * 1.95 + t * 0.92;
  float a1 = 0.018 * speedAmp;
  h += sin(p1) * a1;
  grad += d1 * cos(p1) * (1.95 * a1);

  float p2 = dot(pos, d2) * 3.15 - t * 1.15 + 1.2;
  float a2 = 0.013 * speedAmp;
  h += sin(p2) * a2;
  grad += d2 * cos(p2) * (3.15 * a2);

  float p3 = dot(pos, d3) * 4.85 + t * 1.58 + 2.4;
  float a3 = 0.0085 * speedAmp;
  h += sin(p3) * a3;
  grad += d3 * cos(p3) * (4.85 * a3);

  float p4 = dot(pos, d4) * 7.60 + t * 2.10 + 0.7;
  float a4 = 0.0052 * speedAmp;
  h += sin(p4) * a4;
  grad += d4 * cos(p4) * (7.60 * a4);

  float p5 = dot(pos, d5) * 11.40 - t * 2.65 + 3.1;
  float a5 = 0.0032 * speedAmp;
  h += sin(p5) * a5;
  grad += d5 * cos(p5) * (11.40 * a5);

  return vec3(grad, h);
}

void main() {
  vec4 depthSample = texture2D(uDepthTex, clamp(vMapUv, 0.001, 0.999));
  float waterDepth = depthSample.r;

  // Normalized map coordinates: x in [-1,1] (West->East), y in [-1,1] (North->South)
  vec2 mapCoord = vec2(
    vWorldPos.x / max(0.001, uMapSize.x * 0.5),
    vWorldPos.z / max(0.001, uMapSize.y * 0.5)
  );

  // Multi-directional relativistic time rate field
  float wN = smoothstep(-0.08, -0.84, mapCoord.y);
  float wS = smoothstep( 0.08,  0.84, mapCoord.y);
  float wW = smoothstep(-0.08, -0.84, mapCoord.x);
  float wE = smoothstep( 0.08,  0.84, mapCoord.x);
  float wCenter = 0.26;
  float wSum = wN + wS + wW + wE + wCenter;
  float baseRate = (
    wN * uDirTimeFlow.x +
    wW * uDirTimeFlow.y +
    wE * uDirTimeFlow.z +
    wS * uDirTimeFlow.w +
    wCenter * uDirTimeFlow.w
  ) / wSum;
  float fieldWarp = sin(mapCoord.x * 2.3 + mapCoord.y * 1.8) * 0.075
                  + cos(mapCoord.y * 2.9 - mapCoord.x * 1.6) * 0.050;
  float localRate = baseRate + fieldWarp;
  float localTime = uTime * localRate;

  // Frozen glass-ice regime where |localRate| -> 0 (e.g. North)
  float iceFactor = smoothstep(0.32, 0.04, abs(localRate));
  // Accelerated capillary boost where |localRate| > 1.2 (e.g. East)
  float fastBoost = 1.0 + 0.36 * smoothstep(1.15, 2.25, abs(localRate));
  float reverseHint = smoothstep(-0.15, -0.85, localRate);

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec2 wavePos = vWorldPos.xz;
  vec3 waveEval = evalOceanWaves(wavePos, localTime, mix(fastBoost, 0.26, iceFactor));

  // Fine organic capillary micro-ripple perturbation to break up synthetic wave regularity
  vec2 microUv = wavePos * 1.45 + vec2(localTime * 0.14, -localTime * 0.11);
  vec2 microGrad = vec2(
    wNoise(microUv + vec2(0.06, 0.0)) - wNoise(microUv - vec2(0.06, 0.0)),
    wNoise(microUv + vec2(0.0, 0.06)) - wNoise(microUv - vec2(0.0, 0.06))
  ) * 0.22 * mix(fastBoost, 0.25, iceFactor);

  // Crystalline glass-ice micro-facets & fracture hairlines in frozen northern waters
  float iceFacetA = wNoise(wavePos * 2.4);
  float iceFacetB = wNoise(wavePos * 5.8 + vec2(3.7, -2.1));
  float iceCrack = (1.0 - smoothstep(0.0, 0.042, abs(iceFacetA - 0.50))) * 0.72
                 + (1.0 - smoothstep(0.0, 0.035, abs(iceFacetB - 0.48))) * 0.38;
  vec2 iceGrad = vec2(
    wNoise(wavePos * 3.4 + vec2(0.07, 0.0)) - wNoise(wavePos * 3.4 - vec2(0.07, 0.0)),
    wNoise(wavePos * 3.4 + vec2(0.0, 0.07)) - wNoise(wavePos * 3.4 - vec2(0.0, 0.07))
  ) * 0.30 * iceFactor;

  vec2 totalGrad = waveEval.xy + microGrad + iceGrad;
  vec3 N = normalize(vec3(-totalGrad.x, 1.0, -totalGrad.y));

  // Underwater Memory Parallax: delicate pale-ink etched contours & whispered historical echoes
  vec2 pRay = V.xz / max(abs(V.y), 0.32);
  vec2 memPos1 = wavePos - pRay * 0.24;
  vec2 memPos2 = wavePos - pRay * 0.46;

  float memField = wFbm(memPos1 * 0.28 + vec2(localTime * 0.012, -localTime * 0.010));
  float memIso = memField * 9.0;
  float memLine = 1.0 - smoothstep(0.0, 1.25, abs(fract(memIso - 0.5) - 0.5) / max(fwidth(memIso), 0.024));

  // Whispered historical concentric ripple echoes (smoothly reverse when uTimeVelocity < 0 or localRate < 0)
  float echoMask = smoothstep(0.32, 0.74, wNoise(memPos2 * 0.14 + vec2(1.7, -2.3)));
  float r1 = length(memPos2 * 0.25 + vec2(1.4, -0.8));
  float r2 = length(memPos2 * 0.22 + vec2(-2.1, 1.3));
  float echoW1 = pow(smoothstep(0.91, 0.996, sin(r1 * 9.0 - localTime * 0.85)), 1.6);
  float echoW2 = pow(smoothstep(0.92, 0.996, sin(r2 * 7.6 - localTime * 0.68 + 1.5)), 1.6);
  float echoRing = (echoW1 + echoW2) * 0.55 * echoMask;

  float steepView = smoothstep(0.16, 0.70, abs(V.y));
  float memoryVis = smoothstep(0.08, 0.40, waterDepth) * steepView * (1.0 - iceFactor * 0.50);

  // Ultra-fine antique bronze isochrone shimmer (contours of relativistic time rate)
  float isoCoord = localRate * 2.0;
  float isoDist = abs(fract(isoCoord - 0.5) - 0.5) / max(fwidth(isoCoord), 0.008);
  float isochroneLine = (1.0 - smoothstep(0.0, 1.15, isoDist)) * smoothstep(0.08, 0.34, waterDepth);

  // Museum optical lighting (NW skylight + soft SE bounce)
  vec3 Lkey = normalize(vec3(-0.52, 0.80, -0.34));
  vec3 Lfill = normalize(vec3(0.45, 0.55, 0.60));
  vec3 Hkey = normalize(Lkey + V);
  float ndotl = max(dot(N, Lkey), 0.0);
  float ndotf = max(dot(N, Lfill), 0.0);
  float specPow = mix(64.0, 130.0, iceFactor);
  float spec = pow(max(dot(N, Hkey), 0.0), specPow) * mix(0.30, 0.56, iceFactor);
  float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.4);

  // Dual-theme museum slate-indigo & parchment-lacquer palette
  vec3 deepLight = vec3(0.092, 0.162, 0.212);
  vec3 shallowLight = vec3(0.225, 0.320, 0.355);
  vec3 skyLight = vec3(0.66, 0.62, 0.54);

  vec3 deepDark = vec3(0.022, 0.048, 0.078);
  vec3 shallowDark = vec3(0.062, 0.118, 0.156);
  vec3 skyDark = vec3(0.14, 0.20, 0.26);

  vec3 deepCol = mix(deepLight, deepDark, uThemeDark);
  vec3 shallowCol = mix(shallowLight, shallowDark, uThemeDark);
  vec3 skyRefl = mix(skyLight, skyDark, uThemeDark);

  // Regional optical inflection: cool deep-indigo West, frosted silver-slate North
  vec3 waterBody = mix(shallowCol, deepCol, smoothstep(0.03, 0.62, waterDepth));
  waterBody = mix(waterBody, waterBody * vec3(0.91, 0.96, 1.07), reverseHint * 0.30);
  waterBody = mix(waterBody, mix(vec3(0.34, 0.42, 0.46), vec3(0.13, 0.19, 0.24), uThemeDark), iceFactor * 0.44);

  // Diffuse & Fresnel parchment skylight reflection
  vec3 col = waterBody * (0.72 + 0.34 * ndotl + 0.12 * ndotf);
  col = mix(col, skyRefl, fresnel * mix(0.42, 0.52, iceFactor));

  // Subtle submerged pale-ink etched bathymetry & historical echoes
  vec3 memInk = mix(vec3(0.14, 0.21, 0.25), vec3(0.10, 0.17, 0.23), uThemeDark);
  vec3 echoTint = mix(vec3(0.42, 0.46, 0.47), vec3(0.18, 0.26, 0.32), uThemeDark);
  col = mix(col, memInk, memLine * memoryVis * mix(0.22, 0.34, uThemeDark));
  col = mix(col, echoTint, echoRing * memoryVis * mix(0.18, 0.24, uThemeDark));

  // Frozen north crystalline fracture micro-sheen
  col += mix(vec3(0.24, 0.29, 0.32), vec3(0.13, 0.19, 0.25), uThemeDark) * iceCrack * iceFactor * 0.28;

  // Antique bronze isochrone hairline shimmer
  vec3 bronzeIso = mix(vec3(0.56, 0.42, 0.20), vec3(0.66, 0.50, 0.24), uThemeDark);
  float isoGlint = 0.54 + 0.46 * (fresnel + spec);
  col = mix(col, bronzeIso, isochroneLine * mix(0.28, 0.34, uThemeDark) * isoGlint);

  // Crisp Fresnel shoreline shoal & delicate coastal parchment meniscus (zero dark halo)
  float coastalShoal = 1.0 - smoothstep(0.0, 0.18, waterDepth);
  float shoreMeniscus = (1.0 - smoothstep(0.0, 0.065, waterDepth)) * (0.55 + 0.45 * fresnel);
  vec3 shoalTint = mix(vec3(0.29, 0.39, 0.41), vec3(0.09, 0.16, 0.20), uThemeDark);
  vec3 meniscusTint = mix(vec3(0.62, 0.58, 0.50), vec3(0.26, 0.32, 0.35), uThemeDark);
  col = mix(col, shoalTint, coastalShoal * 0.42);
  col = mix(col, meniscusTint, shoreMeniscus * 0.32);

  // Restrained warm parchment-ivory specular glint
  vec3 specTint = mix(vec3(0.84, 0.78, 0.68), vec3(0.54, 0.60, 0.66), uThemeDark);
  col += specTint * spec;

  // Synchronized 4D W-axis lateral optical wipe on water surface
  float absW = abs(uWPhase);
  float wipeActive = smoothstep(0.001, 0.012, absW);
  if (wipeActive > 0.0005) {
    float uX = clamp(vMapUv.x, 0.0, 1.0);
    float signedDist = (uWPhase >= 0.0) ? (absW - uX) : (uX - (1.0 - absW));
    float aaW = max(fwidth(uX) * 1.4, 0.0018);
    float wMask = wipeActive * smoothstep(-aaW, aaW, signedDist);

    vec3 obsWater = mix(vec3(0.016, 0.020, 0.026), vec3(0.044, 0.052, 0.064), fresnel * 0.78 + waterDepth * 0.22);
    obsWater += bronzeIso * (memLine * memoryVis * 0.28 + isochroneLine * 0.40 + spec * 0.36 + shoreMeniscus * 0.18);
    col = mix(col, obsWater, wMask);

    float edgePresence = smoothstep(0.002, 0.024, absW) * (1.0 - smoothstep(0.976, 0.998, absW));
    float dWorld = abs(signedDist) * uMapSize.x;
    float brush = 0.84 + 0.16 * sin(vWorldPos.z * 34.0);
    float coreLine = edgePresence * exp(-pow(dWorld / 0.044, 2.0));
    float grooveDark = edgePresence * smoothstep(0.032, 0.072, dWorld) * (1.0 - smoothstep(0.072, 0.17, dWorld)) * 0.40;
    col *= (1.0 - grooveDark);
    col = mix(col, vec3(0.84, 0.66, 0.34) * brush, coreLine * 0.95);
  }

  // Keep water solid right up to terrain intersection in procedural mode; smooth translucent lacquer in prebaked mode
  float prebakedFade = mix(1.0, smoothstep(0.005, 0.10, waterDepth), uHasPrebaked);
  float baseAlpha = mix(0.95, 0.56, uHasPrebaked);
  float alpha = clamp((baseAlpha + fresnel * 0.24 + isochroneLine * 0.12 + iceFactor * 0.10) * prebakedFade, 0.0, 0.97);

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

  const waterMat = trackMat(new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    vertexShader: waterVertShader,
    fragmentShader: waterFragShader,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  }));

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = seaLevelY;
  waterMesh.receiveShadow = true;
  waterMesh.renderOrder = 10;
  waterMesh.name = "terrain_ocean_surface";
  root.add(waterMesh);

  // Subtle nautical latitude/longitude hairline grid etched on the sea surface
  const gridPts = [];
  const step = 4.0;
  for (let x = -width / 2 + step; x < width / 2; x += step) {
    gridPts.push(
      new THREE.Vector3(x, seaLevelY + 0.006, -depth / 2 + 0.2),
      new THREE.Vector3(x, seaLevelY + 0.006, depth / 2 - 0.2)
    );
  }
  for (let z = -depth / 2 + step; z < depth / 2; z += step) {
    gridPts.push(
      new THREE.Vector3(-width / 2 + 0.2, seaLevelY + 0.006, z),
      new THREE.Vector3(width / 2 - 0.2, seaLevelY + 0.006, z)
    );
  }
  const seaGridMat = trackMat(new THREE.LineBasicMaterial({
    color: new THREE.Color("#4a5c63"),
    transparent: true,
    opacity: hasPrebakedAlbedo ? 0.12 : 0.20,
  }));
  root.add(new THREE.LineSegments(trackGeo(new THREE.BufferGeometry().setFromPoints(gridPts)), seaGridMat));

  // 4. Double-Stepped Beveled Walnut Tabletop Plinth + Matte Antique Bronze Inlay Rails & Corner Brackets
  const plinthGroup = new THREE.Group();
  plinthGroup.name = "walnut_bronze_plinth";
  root.add(plinthGroup);

  const walnutMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#3a2e23"),
    roughness: 0.72,
    metalness: 0.08,
  }));
  const walnutBevelMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#493a2c"),
    roughness: 0.64,
    metalness: 0.10,
  }));
  const bronzeTrimMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#9c7e4c"),
    roughness: 0.36,
    metalness: 0.76,
  }));
  const brassLineMat = trackMat(new THREE.LineBasicMaterial({
    color: new THREE.Color("#b3935c"),
    transparent: true,
    opacity: 0.72,
  }));

  // Inner solid walnut under-deck backing
  const deckH = 0.88;
  const deckMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(width + 0.24, deckH, depth + 0.24)),
    walnutMat
  );
  deckMesh.position.y = -deckH / 2 - 0.05;
  deckMesh.receiveShadow = true;
  deckMesh.castShadow = true;
  plinthGroup.add(deckMesh);

  // Helper to construct a 4-rail rectangular picture frame around the map perimeter
  function addFrameRails(innerW, innerD, railThick, railHeight, centerY, mat) {
    const outerW = innerW + railThick * 2;
    const north = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(outerW, railHeight, railThick)), mat);
    north.position.set(0, centerY, -(innerD + railThick) / 2);
    const south = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(outerW, railHeight, railThick)), mat);
    south.position.set(0, centerY, (innerD + railThick) / 2);
    const west = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(railThick, railHeight, innerD)), mat);
    west.position.set(-(innerW + railThick) / 2, centerY, 0);
    const east = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(railThick, railHeight, innerD)), mat);
    east.position.set((innerW + railThick) / 2, centerY, 0);
    for (const m of [north, south, west, east]) {
      m.castShadow = true;
      m.receiveShadow = true;
      plinthGroup.add(m);
    }
  }

  // Step 1 (Upper walnut molding + chamfered inner lip)
  const upperRimThick = 0.72;
  const upperRimH = 0.56;
  const upperRimY = -0.14; // top at +0.14, gently framing the diorama surface
  addFrameRails(width - 0.04, depth - 0.04, upperRimThick, upperRimH, upperRimY, walnutMat);

  // Subtle stepped inner bevel lip sitting cleanly along the map border
  addFrameRails(width - 0.06, depth - 0.06, 0.22, 0.14, 0.12, walnutBevelMat);

  // Matte antique bronze inlay strip recessed along the upper frame crown
  addFrameRails(width + 0.28, depth + 0.28, 0.09, 0.05, 0.155, bronzeTrimMat);

  // Step 2 (Lower wider stepped walnut pedestal base)
  const lowerW = width + 2.35;
  const lowerD = depth + 2.35;
  const lowerH = 0.82;
  const lowerGeo = trackGeo(new THREE.BoxGeometry(lowerW, lowerH, lowerD));
  const lowerPlinth = new THREE.Mesh(lowerGeo, walnutMat);
  lowerPlinth.position.y = -0.42 - lowerH / 2;
  lowerPlinth.receiveShadow = true;
  lowerPlinth.castShadow = true;
  plinthGroup.add(lowerPlinth);

  // Middle chamfer step bridging upper frame to lower pedestal
  const midStepW = width + 1.82;
  const midStepD = depth + 1.82;
  const midStepH = 0.18;
  const midStepMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(midStepW, midStepH, midStepD)),
    walnutBevelMat
  );
  midStepMesh.position.y = -0.42 + midStepH / 2 - 0.08;
  midStepMesh.receiveShadow = true;
  midStepMesh.castShadow = true;
  plinthGroup.add(midStepMesh);

  // Lower bronze accent hairline edges
  const lowerBrassEdges = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(lowerGeo)), brassLineMat);
  lowerBrassEdges.position.copy(lowerPlinth.position);
  plinthGroup.add(lowerBrassEdges);

  // Four corner antique bronze brackets (L-plates + decorative rivets)
  const cornerArmLen = 1.65;
  const cornerArmW = 0.34;
  const cornerArmH = 0.11;
  const outerHalfW = width / 2 + upperRimThick;
  const outerHalfD = depth / 2 + upperRimThick;
  const rivetGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 12));

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cornerGroup = new THREE.Group();
      const cx = sx * outerHalfW;
      const cz = sz * outerHalfD;
      const topY = 0.16;

      // X-aligned bronze bracket arm
      const armX = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(cornerArmLen, cornerArmH, cornerArmW)),
        bronzeTrimMat
      );
      armX.position.set(cx - sx * (cornerArmLen / 2 - 0.04), topY, cz - sz * (cornerArmW / 2 - 0.04));
      armX.castShadow = true;
      armX.receiveShadow = true;
      cornerGroup.add(armX);

      // Z-aligned bronze bracket arm
      const armZ = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(cornerArmW, cornerArmH, cornerArmLen)),
        bronzeTrimMat
      );
      armZ.position.set(cx - sx * (cornerArmW / 2 - 0.04), topY, cz - sz * (cornerArmLen / 2 - 0.04));
      armZ.castShadow = true;
      armZ.receiveShadow = true;
      cornerGroup.add(armZ);

      // Vertical corner wrap cap along the walnut rim edge
      const cap = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(cornerArmW * 0.92, upperRimH + 0.04, cornerArmW * 0.92)),
        bronzeTrimMat
      );
      cap.position.set(cx - sx * (cornerArmW * 0.42), upperRimY + 0.02, cz - sz * (cornerArmW * 0.42));
      cap.castShadow = true;
      cap.receiveShadow = true;
      cornerGroup.add(cap);

      // Three subtle bronze rivets per corner bracket
      const rivetOffsets = [
        [cx - sx * 0.22, cz - sz * 0.22],
        [cx - sx * (cornerArmLen - 0.26), cz - sz * 0.18],
        [cx - sx * 0.18, cz - sz * (cornerArmLen - 0.26)],
      ];
      for (const [rx, rz] of rivetOffsets) {
        const rivet = new THREE.Mesh(rivetGeo, bronzeTrimMat);
        rivet.position.set(rx, topY + cornerArmH / 2 + 0.012, rz);
        cornerGroup.add(rivet);
      }

      plinthGroup.add(cornerGroup);
    }
  }

  // 4b. Double-Sided Mirrored Tabletop Underside (Etched Obsidian & Brushed Antique Bronze Relief)
  let undersideMirrorGroup = null;
  if (enableMirrorUnderside) {
    undersideMirrorGroup = new THREE.Group();
    undersideMirrorGroup.name = "mirrored_underside_relief";
    const undersideDatumY = -1.246;
    undersideMirrorGroup.position.y = undersideDatumY;
    plinthGroup.add(undersideMirrorGroup);

    // Recessed antique bronze underside bezel frame
    const bezelThick = 0.34;
    const bezelH = 0.08;
    const uInnerW = width - 0.12;
    const uInnerD = depth - 0.12;
    const uOuterW = uInnerW + bezelThick * 2;
    const bNorth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(uOuterW, bezelH, bezelThick)), bronzeTrimMat);
    bNorth.position.set(0, -bezelH * 0.5, -(uInnerD + bezelThick) * 0.5);
    const bSouth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(uOuterW, bezelH, bezelThick)), bronzeTrimMat);
    bSouth.position.set(0, -bezelH * 0.5, (uInnerD + bezelThick) * 0.5);
    const bWest = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(bezelThick, bezelH, uInnerD)), bronzeTrimMat);
    bWest.position.set(-(uInnerW + bezelThick) * 0.5, -bezelH * 0.5, 0);
    const bEast = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(bezelThick, bezelH, uInnerD)), bronzeTrimMat);
    bEast.position.set((uInnerW + bezelThick) * 0.5, -bezelH * 0.5, 0);
    undersideMirrorGroup.add(bNorth, bSouth, bWest, bEast);

    const uSegX = Math.min(segX, 160);
    const uSegZ = Math.min(segZ, 112);
    const undersideGeo = trackGeo(new THREE.PlaneGeometry(uInnerW, uInnerD, uSegX, uSegZ));
    undersideGeo.rotateX(Math.PI / 2); // FrontSide faces -Y (downward)

    const undersideMat = trackMat(new THREE.MeshStandardMaterial({
      color: new THREE.Color("#1a1d23"),
      roughness: 0.56,
      metalness: 0.36,
      side: THREE.FrontSide,
    }));
    undersideMat.customProgramCacheKey = () => "heightmap_underside_mirror_v1";
    undersideMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWPhase = terrainWipeUniforms.uWPhase;
      shader.uniforms.uMapWidth = terrainWipeUniforms.uMapWidth;
      shader.uniforms.uMaxHeight = terrainWipeUniforms.uMaxHeight;
      shader.uniforms.uThemeDark = terrainWipeUniforms.uThemeDark;

      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
varying vec3 vUnderLocalPos;`
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
vUnderLocalPos = transformed;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform float uWPhase;
uniform float uMapWidth;
uniform float uMaxHeight;
uniform float uThemeDark;
varying vec3 vUnderLocalPos;`
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
float underFoil = 0.0;
{
  float reliefDepth = clamp(-vUnderLocalPos.y / max(0.08, uMaxHeight * 0.52), 0.0, 1.0);
  float landMask = smoothstep(0.02, 0.08, reliefDepth);

  float cMaj = reliefDepth * 8.0;
  float lineMaj = (1.0 - smoothstep(0.0, 1.35, abs(fract(cMaj - 0.5) - 0.5) / max(fwidth(cMaj), 0.015))) * landMask;

  float cMin = reliefDepth * 24.0;
  float lineMin = (1.0 - smoothstep(0.0, 1.45, abs(fract(cMin - 0.5) - 0.5) / max(fwidth(cMin), 0.025))) * 0.38 * landMask;

  // Fine meridian engraving grid across obsidian ocean floor
  float gx = abs(fract(vUnderLocalPos.x * 0.25 - 0.5) - 0.5) / max(fwidth(vUnderLocalPos.x * 0.25), 0.008);
  float gz = abs(fract(vUnderLocalPos.z * 0.25 - 0.5) - 0.5) / max(fwidth(vUnderLocalPos.z * 0.25), 0.008);
  float gridLine = (1.0 - smoothstep(0.0, 1.25, min(gx, gz))) * (1.0 - landMask * 0.7) * 0.26;

  float hatch = 0.91 + 0.09 * sin(vUnderLocalPos.x * 18.0 - vUnderLocalPos.z * 18.0);
  vec3 obsBase = mix(vec3(0.032, 0.036, 0.045), vec3(0.095, 0.102, 0.118), reliefDepth * 0.78) * hatch;
  vec3 bronzeCol = vec3(0.70, 0.53, 0.27);
  vec3 bronzePeak = vec3(0.88, 0.70, 0.40);

  underFoil = clamp(lineMaj * 0.92 + lineMin * 0.42 + gridLine * 1.15 + pow(reliefDepth, 1.45) * 0.42 * landMask, 0.0, 1.0);
  diffuseColor.rgb = mix(obsBase, mix(bronzeCol, bronzePeak, reliefDepth), underFoil);

  // Subtle W-phase scanning hairline echo on the mirrored underside
  float absW = abs(uWPhase);
  float edgePresence = smoothstep(0.002, 0.024, absW) * (1.0 - smoothstep(0.976, 0.998, absW));
  if (edgePresence > 0.001) {
    float uX = clamp((vUnderLocalPos.x + uMapWidth * 0.5) / max(0.001, uMapWidth), 0.0, 1.0);
    float edgePos = (uWPhase >= 0.0) ? absW : (1.0 - absW);
    float dWorld = abs(uX - edgePos) * uMapWidth;
    float scanEcho = edgePresence * exp(-pow(dWorld / 0.06, 2.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, bronzePeak, scanEcho * 0.85);
  }
}`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
roughnessFactor = mix(0.62, 0.26, underFoil);`
        )
        .replace(
          "#include <metalnessmap_fragment>",
          `#include <metalnessmap_fragment>
metalnessFactor = mix(0.18, 0.84, underFoil);`
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
{
  // Soft museum under-table ambient reflection so inverted bronze intaglio remains crisp without harsh under-lights
  float underRelief = clamp(-vUnderLocalPos.y / max(0.08, uMaxHeight * 0.52), 0.0, 1.0);
  vec3 underEmissiveObs = vec3(0.016, 0.019, 0.025) * (0.6 + 0.8 * underRelief);
  vec3 underEmissiveBronze = vec3(0.28, 0.20, 0.09) * (0.75 + 0.45 * underRelief);
  totalEmissiveRadiance += mix(underEmissiveObs, underEmissiveBronze, underFoil) * mix(0.85, 1.05, uThemeDark);
}`
        );
    };

    const undersideMesh = new THREE.Mesh(undersideGeo, undersideMat);
    undersideMesh.name = "underside_obsidian_bronze_relief";
    undersideMirrorGroup.add(undersideMesh);

    refreshUndersideRelief = function () {
      const posAttr = undersideGeo.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vz = posAttr.getZ(i);
        const u = (vx + width * 0.5) / width;
        const v = (vz + depth * 0.5) / depth;
        const h = sampleGridBilinear(heightGrid, gridCols, gridRows, u, v);
        posAttr.setY(i, -h * 0.52);
      }
      posAttr.needsUpdate = true;
      undersideGeo.computeVertexNormals();
    };
    refreshUndersideRelief();
  }

  // 5. Optional Vintage Antique-Bronze Compass Rose Decal in an Ocean Corner
  let compassMat = null;
  if (params.compass_rose !== false) {
    const roseSize = Number.isFinite(Number(params.compass_rose_size))
      ? Number(params.compass_rose_size)
      : Math.max(3.2, Math.min(5.6, Math.min(width, depth) * 0.145));
    const marginX = roseSize * 0.72 + 1.1;
    const marginZ = roseSize * 0.72 + 1.0;

    let rx = -width / 2 + marginX;
    let rz = depth / 2 - marginZ;
    const posSpec = params.compass_rose_position;
    if (posSpec && typeof posSpec === "object" && Number.isFinite(Number(posSpec.x)) && Number.isFinite(Number(posSpec.z))) {
      rx = Number(posSpec.x);
      rz = Number(posSpec.z);
    } else if (posSpec === "bottom-right") {
      rx = width / 2 - marginX;
      rz = depth / 2 - marginZ;
    } else if (posSpec === "top-left") {
      rx = -width / 2 + marginX;
      rz = -depth / 2 + marginZ;
    } else if (posSpec === "top-right") {
      rx = width / 2 - marginX;
      rz = -depth / 2 + marginZ;
    }

    const roseTex = buildCompassRoseTexture();
    const roseGeo = trackGeo(new THREE.PlaneGeometry(roseSize, roseSize));
    roseGeo.rotateX(-Math.PI / 2);
    compassMat = trackMat(new THREE.MeshStandardMaterial({
      map: roseTex,
      transparent: true,
      opacity: 0.86,
      roughness: 0.42,
      metalness: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }));
    const roseMesh = new THREE.Mesh(roseGeo, compassMat);
    roseMesh.position.set(rx, seaLevelY + 0.014, rz);
    roseMesh.name = "cartographic_compass_rose";
    root.add(roseMesh);
  }

  function sampleGridBilinear(grid, cols, rows, u, v) {
    const cu = Math.min(1, Math.max(0, u));
    const cv = Math.min(1, Math.max(0, v));
    const gx = cu * (cols - 1);
    const gz = cv * (rows - 1);
    const x0 = Math.min(cols - 1, Math.max(0, Math.floor(gx)));
    const z0 = Math.min(rows - 1, Math.max(0, Math.floor(gz)));
    const x1 = Math.min(cols - 1, x0 + 1);
    const z1 = Math.min(rows - 1, z0 + 1);
    const tx = gx - x0;
    const tz = gz - z0;
    const h00 = grid[z0 * cols + x0];
    const h10 = grid[z0 * cols + x1];
    const h01 = grid[z1 * cols + x0];
    const h11 = grid[z1 * cols + x1];
    const h0 = h00 + (h10 - h00) * tx;
    const h1 = h01 + (h11 - h01) * tx;
    return h0 + (h1 - h0) * tz;
  }

  function getBaseSurfaceHeightRaw(x, z) {
    const u = (x + width / 2) / width;
    const v = (z + depth / 2) / depth;
    if (u < 0 || u > 1 || v < 0 || v > 1) return 0.0;
    return sampleGridBilinear(heightGrid, gridCols, gridRows, u, v);
  }

  function getBaseMeshYAt(x, z) {
    const u = (x + width / 2) / width;
    const v = (z + depth / 2) / depth;
    if (u < 0 || u > 1 || v < 0 || v > 1) return hasPrebakedAlbedo ? -0.06 : -0.58;
    return sampleGridBilinear(baseMeshYGrid, gridCols, gridRows, u, v);
  }

  // Smooth C1 cosine edge feathering weight: 0 at outer boundary, 1 inside interior beyond `feather`
  function computeFeatherWeight(u, v, feather) {
    if (feather <= 1e-6) return 1.0;
    const dxEdge = Math.min(u, 1.0 - u);
    const dzEdge = Math.min(v, 1.0 - v);
    if (dxEdge <= 0 || dzEdge <= 0) return 0.0;
    const tx = Math.min(1.0, dxEdge / feather);
    const tz = Math.min(1.0, dzEdge / feather);
    const wx = 0.5 - 0.5 * Math.cos(Math.PI * tx);
    const wz = 0.5 - 0.5 * Math.cos(Math.PI * tz);
    return wx * wz;
  }

  const featherAlphaCache = new Map();
  function getFeatherAlphaTexture(feather) {
    const key = feather.toFixed(4);
    if (featherAlphaCache.has(key)) return featherAlphaCache.get(key);
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx2d = canvas.getContext("2d");
    const img = ctx2d.createImageData(size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      const v = y / (size - 1);
      for (let x = 0; x < size; x++) {
        const u = x / (size - 1);
        const w = computeFeatherWeight(u, v, feather);
        const val = Math.max(0, Math.min(255, Math.round(w * 255)));
        const p = (y * size + x) * 4;
        d[p] = val;
        d[p + 1] = val;
        d[p + 2] = val;
        d[p + 3] = 255;
      }
    }
    ctx2d.putImageData(img, 0, 0);
    const tex = trackTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    featherAlphaCache.set(key, tex);
    return tex;
  }

  // 5b. Seamless In-Place High-Precision Terrain Detail Patches (`detail_patches`)
  const rawDetailPatches = Array.isArray(params.detail_patches) ? params.detail_patches : [];
  const detailPatchGroup = new THREE.Group();
  detailPatchGroup.name = "terrain_detail_patches";
  root.add(detailPatchGroup);

  const loadedDetailPatches = [];

  if (rawDetailPatches.length > 0 && !isDisposed) {
    await Promise.allSettled(
      rawDetailPatches.map(async (patchSpec, idx) => {
        if (!patchSpec || typeof patchSpec !== "object") return;
        let cx = NaN;
        let cz = NaN;
        if (Array.isArray(patchSpec.center) && patchSpec.center.length >= 2) {
          cx = Number(patchSpec.center[0]);
          cz = Number(patchSpec.center[1]);
        } else if (patchSpec.center && typeof patchSpec.center === "object") {
          cx = Number(patchSpec.center.x);
          cz = Number(patchSpec.center.z);
        }
        const pw = Number(patchSpec.width);
        const pd = Number(patchSpec.depth);
        if (!Number.isFinite(cx) || !Number.isFinite(cz) || !Number.isFinite(pw) || pw <= 0 || !Number.isFinite(pd) || pd <= 0) {
          return;
        }

        const pMaxHeight = Number.isFinite(Number(patchSpec.max_height)) ? Number(patchSpec.max_height) : maxHeight;
        const pSeaLevel = Number.isFinite(Number(patchSpec.sea_level)) ? Number(patchSpec.sea_level) : seaLevelNorm;
        const reqPSeg = Math.floor(Number(patchSpec.segments) || 192);
        const pSegments = Math.max(32, Math.min(512, Math.max(reqPSeg, Math.round(reqPSeg * 1.65))));
        const pSegX = pSegments;
        const pSegZ = Math.max(24, Math.round((pSegments * pd) / pw));
        const pCols = pSegX + 1;
        const pRows = pSegZ + 1;
        const pSmoothPasses = Number.isFinite(Number(patchSpec.smooth_passes))
          ? Math.max(0, Math.min(4, Math.floor(Number(patchSpec.smooth_passes))))
          : smoothPasses;
        const pNormalScale = Number.isFinite(Number(patchSpec.normal_scale))
          ? Number(patchSpec.normal_scale)
          : normalScaleVal;
        const pFeather = Number.isFinite(Number(patchSpec.feather))
          ? Math.max(0, Math.min(0.49, Number(patchSpec.feather)))
          : 0.12;
        const pMinDist = (Number.isFinite(Number(patchSpec.min_dist)) && Number(patchSpec.min_dist) > 0)
          ? Number(patchSpec.min_dist)
          : 0;
        const pMaxDist = (Number.isFinite(Number(patchSpec.max_dist)) && Number(patchSpec.max_dist) > 0)
          ? Number(patchSpec.max_dist)
          : Infinity;

        const hasHeightUrl = typeof patchSpec.heightmap_url === "string" && patchSpec.heightmap_url.trim().length > 0;
        const hasAlbedoUrl = typeof patchSpec.albedo_url === "string" && patchSpec.albedo_url.trim().length > 0;
        const hasNormalUrl = typeof patchSpec.normal_url === "string" && patchSpec.normal_url.trim().length > 0;
        const hasRoughUrl = typeof patchSpec.roughness_url === "string" && patchSpec.roughness_url.trim().length > 0;

        const [pAlbedoTex, pNormalTex, pRoughTex, pHmRGBA] = await Promise.all([
          hasAlbedoUrl ? loadTextureAsync(patchSpec.albedo_url.trim(), true).catch(() => null) : Promise.resolve(null),
          hasNormalUrl ? loadTextureAsync(patchSpec.normal_url.trim(), false).catch(() => null) : Promise.resolve(null),
          hasRoughUrl ? loadTextureAsync(patchSpec.roughness_url.trim(), false).catch(() => null) : Promise.resolve(null),
          hasHeightUrl ? loadImageRGBA(patchSpec.heightmap_url.trim(), pCols, pRows).catch(() => null) : Promise.resolve(null),
        ]);

        if (isDisposed) return;

        let resolvedAlbedo = pAlbedoTex;
        if (!resolvedAlbedo && hasHeightUrl) {
          try {
            const pTexW = 1024;
            const pTexH = Math.max(256, Math.round((pTexW * pd) / pw));
            const pHmTexRGBA = await loadImageRGBA(patchSpec.heightmap_url.trim(), pTexW, pTexH);
            if (isDisposed) return;
            if (pHmTexRGBA) {
              resolvedAlbedo = buildHighResCartographicTexture(pHmTexRGBA, pTexW, pTexH, null, pSeaLevel);
            }
          } catch {
            // Keep default material color
          }
        }

        const patchGeo = trackGeo(new THREE.PlaneGeometry(pw, pd, pSegX, pSegZ));
        patchGeo.rotateX(-Math.PI / 2);

        const patchRawSurfGrid = new Float32Array(pCols * pRows);
        let smoothedPatch = null;
        if (pHmRGBA) {
          const rawSamples = new Float32Array(pCols * pRows);
          for (let i = 0; i < rawSamples.length; i++) {
            rawSamples[i] = pHmRGBA[i * 4] / 255.0;
          }
          const landSmoothed = pSmoothPasses > 0
            ? smoothLandSamples(rawSamples, null, pSmoothPasses, pCols, pRows, pSeaLevel)
            : rawSamples;
          // One gentle full-grid Gaussian pass softens abrupt 1-pixel shoreline steps into natural sloped banks
          const shoreSmoothed = new Float32Array(landSmoothed.length);
          for (let iz = 0; iz < pRows; iz++) {
            for (let ix = 0; ix < pCols; ix++) {
              let sum = 0;
              let wSum = 0;
              for (let dz = -1; dz <= 1; dz++) {
                const nz = iz + dz;
                if (nz < 0 || nz >= pRows) continue;
                for (let dx = -1; dx <= 1; dx++) {
                  const nx = ix + dx;
                  if (nx < 0 || nx >= pCols) continue;
                  const wt = (dx === 0 && dz === 0) ? 4 : ((dx === 0 || dz === 0) ? 2 : 1);
                  sum += landSmoothed[nz * pCols + nx] * wt;
                  wSum += wt;
                }
              }
              shoreSmoothed[iz * pCols + ix] = wSum > 0 ? sum / wSum : landSmoothed[iz * pCols + ix];
            }
          }
          smoothedPatch = shoreSmoothed;
        }

        const pSeabedY = (resolvedAlbedo || hasPrebakedAlbedo) ? -0.06 : -0.58;
        const posAttr = patchGeo.attributes.position;
        const patchRawMeshYGrid = new Float32Array(pCols * pRows);

        for (let iz = 0; iz < pRows; iz++) {
          const v = iz / pSegZ;
          const wz = cz + (v - 0.5) * pd;
          for (let ix = 0; ix < pCols; ix++) {
            const u = ix / pSegX;
            const wx = cx + (u - 0.5) * pw;
            const vIdx = iz * pCols + ix;
            const w = computeFeatherWeight(u, v, pFeather);
            const baseMeshY = getBaseMeshYAt(wx, wz);
            const baseSurfH = getBaseSurfaceHeightRaw(wx, wz);

            let patchMeshY = baseMeshY;
            let patchSurfH = baseSurfH;
            if (smoothedPatch) {
              const ev = evalTerrainElevation(smoothedPatch[vIdx], pSeaLevel, pMaxHeight, pSeabedY, false);
              patchSurfH = ev.surfH;
              patchMeshY = ev.meshY;
            }

            patchRawSurfGrid[vIdx] = patchSurfH;
            patchRawMeshYGrid[vIdx] = patchMeshY;
            const blendedMeshY = baseMeshY * (1.0 - w) + patchMeshY * w;
            posAttr.setY(vIdx, blendedMeshY);
          }
        }
        posAttr.needsUpdate = true;
        patchGeo.computeVertexNormals();

        const pPriority = Number.isFinite(Number(patchSpec.priority)) ? Number(patchSpec.priority) : 0;
        const alphaTex = pFeather > 1e-6 ? getFeatherAlphaTexture(pFeather) : null;
        const needsDistanceFade = pMinDist > 0 || Number.isFinite(pMaxDist);
        const patchMat = trackMat(new THREE.MeshStandardMaterial({
          color: resolvedAlbedo ? new THREE.Color(0xffffff) : new THREE.Color("#d4c5a3"),
          map: resolvedAlbedo || null,
          normalMap: pNormalTex || null,
          normalScale: pNormalTex ? new THREE.Vector2(pNormalScale, pNormalScale) : new THREE.Vector2(1, 1),
          roughnessMap: pRoughTex || null,
          roughness: pRoughTex ? 1.0 : 0.88,
          metalness: pRoughTex ? 0.04 : 0.03,
          alphaMap: alphaTex,
          transparent: Boolean(alphaTex) || needsDistanceFade,
          opacity: 1.0,
          depthWrite: true,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }));

        attachWAxisWipeShader(patchMat, `detail_patch_${idx}`);
        const patchMesh = new THREE.Mesh(patchGeo, patchMat);
        patchMesh.position.set(cx, 0, cz);
        patchMesh.receiveShadow = true;
        patchMesh.castShadow = true;
        patchMesh.renderOrder = 1;
        patchMesh.name = typeof patchSpec.id === "string" && patchSpec.id.trim()
          ? `detail_patch_${patchSpec.id.trim()}`
          : `detail_patch_${idx}`;
        detailPatchGroup.add(patchMesh);

        const centerSurfY = sampleGridBilinear(patchRawSurfGrid, pCols, pRows, 0.5, 0.5);
        const cellSize = Math.min(pw / pSegX, pd / pSegZ);
        loadedDetailPatches.push({
          id: patchSpec.id || `patch_${idx}`,
          priority: pPriority,
          cx,
          cz,
          pw,
          pd,
          halfW: pw * 0.5,
          halfD: pd * 0.5,
          cols: pCols,
          rows: pRows,
          segX: pSegX,
          segZ: pSegZ,
          feather: pFeather,
          rawSurfGrid: patchRawSurfGrid,
          rawMeshYGrid: patchRawMeshYGrid,
          geo: patchGeo,
          cellSize,
          minDist: pMinDist,
          maxDist: pMaxDist,
          hasDistanceConstraint: needsDistanceFade,
          centerVec: new THREE.Vector3(cx, Math.max(seaLevelY, centerSurfY), cz),
          mesh: patchMesh,
          material: patchMat,
          currentOpacity: 1.0,
        });
      })
    );

    // Order patches coarse-to-fine (ascending priority, then descending cellSize) for hierarchical
    // elevation conformance, renderOrder, and polygonOffset anti-Z-fighting.
    const coarseToFine = loadedDetailPatches.slice().sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.cellSize - a.cellSize;
    });

    const basePosAttr = terrainGeo.attributes.position;
    let baseModified = false;

    for (let rank = 0; rank < coarseToFine.length; rank++) {
      const fine = coarseToFine[rank];
      // Strictly separated renderOrder & polygonOffset so overlapping patches never Z-fight
      fine.mesh.renderOrder = 1 + rank;
      fine.material.polygonOffsetFactor = -(2 + rank * 2);
      fine.material.polygonOffsetUnits = -(2 + rank * 2);

      // Re-blend this patch's own feathered perimeter against the already-conformed underlying terrain
      const fPos = fine.geo.attributes.position;
      for (let iz = 0; iz < fine.rows; iz++) {
        const v = iz / fine.segZ;
        const wz = fine.cz + (v - 0.5) * fine.pd;
        for (let ix = 0; ix < fine.cols; ix++) {
          const u = ix / fine.segX;
          const wx = fine.cx + (u - 0.5) * fine.pw;
          const vIdx = iz * fine.cols + ix;
          const w = computeFeatherWeight(u, v, fine.feather);
          const underY = getBaseMeshYAt(wx, wz);
          const targetY = fine.rawMeshYGrid[vIdx];
          fPos.setY(vIdx, underY * (1.0 - w) + targetY * w);
        }
      }
      fPos.needsUpdate = true;
      fine.geo.computeVertexNormals();

      // Conform base terrain vertices inside this patch so coarse land triangles never poke through finer basins
      for (let iz = 0; iz < gridRows; iz++) {
        const wz = (iz / segZ - 0.5) * depth;
        const dz = wz - fine.cz;
        if (Math.abs(dz) > fine.halfD) continue;
        const pv = (dz + fine.halfD) / fine.pd;
        for (let ix = 0; ix < gridCols; ix++) {
          const wx = (ix / segX - 0.5) * width;
          const dx = wx - fine.cx;
          if (Math.abs(dx) > fine.halfW) continue;
          const pu = (dx + fine.halfW) / fine.pw;
          const w = computeFeatherWeight(pu, pv, fine.feather);
          if (w <= 1e-4) continue;
          const bIdx = iz * gridCols + ix;
          const pMeshY = sampleGridBilinear(fine.rawMeshYGrid, fine.cols, fine.rows, pu, pv);
          const pSurfH = sampleGridBilinear(fine.rawSurfGrid, fine.cols, fine.rows, pu, pv);
          const nextMeshY = baseMeshYGrid[bIdx] * (1.0 - w) + pMeshY * w;
          const nextSurfH = heightGrid[bIdx] * (1.0 - w) + pSurfH * w;
          baseMeshYGrid[bIdx] = nextMeshY;
          heightGrid[bIdx] = nextSurfH;
          basePosAttr.setY(bIdx, nextMeshY);
          baseModified = true;
        }
      }

      // Conform any already-processed coarser patches overlapping this finer patch
      for (let prev = 0; prev < rank; prev++) {
        const coarse = coarseToFine[prev];
        const cPos = coarse.geo.attributes.position;
        let cMod = false;
        for (let iz = 0; iz < coarse.rows; iz++) {
          const wz = coarse.cz + (iz / coarse.segZ - 0.5) * coarse.pd;
          const dz = wz - fine.cz;
          if (Math.abs(dz) > fine.halfD) continue;
          const pv = (dz + fine.halfD) / fine.pd;
          for (let ix = 0; ix < coarse.cols; ix++) {
            const wx = coarse.cx + (ix / coarse.segX - 0.5) * coarse.pw;
            const dx = wx - fine.cx;
            if (Math.abs(dx) > fine.halfW) continue;
            const pu = (dx + fine.halfW) / fine.pw;
            const w = computeFeatherWeight(pu, pv, fine.feather);
            if (w <= 1e-4) continue;
            const cIdx = iz * coarse.cols + ix;
            const pMeshY = sampleGridBilinear(fine.rawMeshYGrid, fine.cols, fine.rows, pu, pv);
            const curY = cPos.getY(cIdx);
            cPos.setY(cIdx, curY * (1.0 - w) + pMeshY * w);
            cMod = true;
          }
        }
        if (cMod) {
          cPos.needsUpdate = true;
          coarse.geo.computeVertexNormals();
        }
      }
    }

    if (baseModified) {
      basePosAttr.needsUpdate = true;
      terrainGeo.computeVertexNormals();
      if (typeof refreshWaterDepthTexture === "function") {
        refreshWaterDepthTexture(null, null);
      }
      if (typeof refreshUndersideRelief === "function") {
        refreshUndersideRelief();
      }
    }

    // Sort highest-priority / finest-cell patches first for elevation queries
    loadedDetailPatches.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.cellSize - b.cellSize;
    });
  }

  function getSurfaceHeightAt(x, z) {
    const uBase = (x + width / 2) / width;
    const vBase = (z + depth / 2) / depth;
    if (uBase < 0 || uBase > 1 || vBase < 0 || vBase > 1) return seaLevelY;

    const baseH = sampleGridBilinear(heightGrid, gridCols, gridRows, uBase, vBase);

    for (let i = 0; i < loadedDetailPatches.length; i++) {
      const p = loadedDetailPatches[i];
      const dx = x - p.cx;
      const dz = z - p.cz;
      if (Math.abs(dx) <= p.halfW && Math.abs(dz) <= p.halfD) {
        const u = (dx + p.halfW) / p.pw;
        const v = (dz + p.halfD) / p.pd;
        const w = computeFeatherWeight(u, v, p.feather);
        const patchH = sampleGridBilinear(p.rawSurfGrid, p.cols, p.rows, u, v);
        return Math.max(seaLevelY, baseH * (1.0 - w) + patchH * w);
      }
    }

    return Math.max(seaLevelY, baseH);
  }

  // 6. Generic 3D Miniature `.glb` Landmark Models (`landmark_models`) with template caching, clone(true) & continuous distance LOD
  const rawLandmarks = Array.isArray(params.landmark_models) ? params.landmark_models : [];
  const landmarkGroup = new THREE.Group();
  landmarkGroup.name = "terrain_landmark_models";
  root.add(landmarkGroup);
  const lodLandmarks = [];

  function collectModelResources(obj, geos, mats, texs) {
    obj.traverse((child) => {
      if (!child || !child.isMesh) return;
      child.castShadow = true;
      child.receiveShadow = true;
      if (child.geometry) geos.add(child.geometry);
      const mList = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mList) {
        if (!m) continue;
        if (!mats.has(m)) {
          mats.add(m);
          if (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial) {
            if (typeof m.envMapIntensity === "number") {
              m.envMapIntensity = Math.min(m.envMapIntensity, 0.24);
            }
            if (!m.map && m.color) {
              const lum = 0.2126 * m.color.r + 0.7152 * m.color.g + 0.0722 * m.color.b;
              if (lum > 0.28) {
                const targetLum = 0.28 + (lum - 0.28) * 0.24;
                m.color.multiplyScalar(targetLum / lum);
              }
            }
            if ((m.metalness ?? 0) < 0.3 && typeof m.roughness === "number") {
              m.roughness = Math.max(m.roughness, 0.74);
            }
            m.needsUpdate = true;
          }
        }
        for (const key of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap"]) {
          if (m[key]) texs.add(m[key]);
        }
      }
    });
  }

  function trackModelResources(obj) {
    collectModelResources(obj, disposableGeos, disposableMats, disposableTexs);
  }

  if (rawLandmarks.length > 0) {
    let gltfLoader = ctx?.gltfLoader || null;
    if (!gltfLoader) {
      try {
        const mod = await import("three/addons/GLTFLoader.js");
        if (mod && typeof mod.GLTFLoader === "function") {
          gltfLoader = new mod.GLTFLoader();
        }
      } catch {
        gltfLoader = null;
      }
    }

    if (gltfLoader && !isDisposed) {
      const loadGltfRaw = (url) => {
        if (typeof gltfLoader.loadAsync === "function") {
          return gltfLoader.loadAsync(url);
        }
        return new Promise((resolve, reject) => {
          gltfLoader.load(url, resolve, undefined, reject);
        });
      };

      // Cache one load Promise per unique model_url so shared templates reuse GPU BufferGeometry & Material
      const gltfTemplateCache = new Map();
      const loadGltfTemplate = (rawUrl) => {
        const key = rawUrl.trim();
        if (!gltfTemplateCache.has(key)) {
          const templatePromise = loadGltfRaw(key).then((gltf) => {
            if (!gltf || !gltf.scene) return null;
            if (isDisposed) {
              const geos = new Set();
              const mats = new Set();
              const texs = new Set();
              collectModelResources(gltf.scene, geos, mats, texs);
              for (const g of geos) g.dispose();
              for (const m of mats) m.dispose();
              for (const t of texs) t.dispose();
              return null;
            }
            trackModelResources(gltf.scene);
            return gltf.scene;
          });
          gltfTemplateCache.set(key, templatePromise);
        }
        return gltfTemplateCache.get(key);
      };

      const validLandmarks = rawLandmarks.filter(
        (lm) => lm && typeof lm.model_url === "string" && lm.model_url.trim().length > 0 &&
          Number.isFinite(Number(lm.x)) && Number.isFinite(Number(lm.z))
      );

      await Promise.allSettled(
        validLandmarks.map(async (lm) => {
          try {
            const templateScene = await loadGltfTemplate(lm.model_url);
            if (isDisposed || !templateScene) return;
            const model = templateScene.clone(true);
            const lx = Number(lm.x);
            const lz = Number(lm.z);
            const yOffset = Number.isFinite(Number(lm.y_offset)) ? Number(lm.y_offset) : 0;
            const rotY = Number.isFinite(Number(lm.rotation_y)) ? Number(lm.rotation_y) : 0;
            let refX = lx;
            let refZ = lz;
            if (Array.isArray(lm.ground_ref) && lm.ground_ref.length >= 2 &&
                Number.isFinite(Number(lm.ground_ref[0])) && Number.isFinite(Number(lm.ground_ref[1]))) {
              refX = Number(lm.ground_ref[0]);
              refZ = Number(lm.ground_ref[1]);
            }
            const surfaceY = getSurfaceHeightAt(refX, refZ);

            if (Array.isArray(lm.scale) && lm.scale.length >= 3) {
              model.scale.set(
                Number(lm.scale[0]) || 1,
                Number(lm.scale[1]) || 1,
                Number(lm.scale[2]) || 1
              );
            } else if (Number.isFinite(Number(lm.scale)) && Number(lm.scale) > 0) {
              const s = Number(lm.scale);
              model.scale.set(s, s, s);
            }

            model.rotation.y = rotY;
            model.position.set(lx, surfaceY + yOffset, lz);
            landmarkGroup.add(model);

            const lmMinDist = (Number.isFinite(Number(lm.min_dist)) && Number(lm.min_dist) > 0)
              ? Number(lm.min_dist)
              : 0;
            const lmMaxDist = (Number.isFinite(Number(lm.max_dist)) && Number(lm.max_dist) > 0)
              ? Number(lm.max_dist)
              : Infinity;
            const fadeShell = lm.fade_shell === true;
            if (lmMinDist > 0 || Number.isFinite(lmMaxDist) || fadeShell) {
              let shellMaterials = null;
              if (fadeShell) {
                shellMaterials = [];
                model.traverse((child) => {
                  if (!child || !child.isMesh || !child.material) return;
                  if (Array.isArray(child.material)) {
                    child.material = child.material.map((m) => {
                      if (!m) return m;
                      const cloned = trackMat(m.clone());
                      shellMaterials.push({
                        mat: cloned,
                        origOpacity: Number.isFinite(cloned.opacity) ? cloned.opacity : 1.0,
                        origTransparent: Boolean(cloned.transparent),
                        origDepthWrite: cloned.depthWrite !== false,
                      });
                      return cloned;
                    });
                  } else {
                    const cloned = trackMat(child.material.clone());
                    child.material = cloned;
                    shellMaterials.push({
                      mat: cloned,
                      origOpacity: Number.isFinite(cloned.opacity) ? cloned.opacity : 1.0,
                      origTransparent: Boolean(cloned.transparent),
                      origDepthWrite: cloned.depthWrite !== false,
                    });
                  }
                });
              }

              model.updateMatrixWorld(true);
              const centerVec = new THREE.Vector3(refX, surfaceY, refZ);

              lodLandmarks.push({
                mesh: model,
                centerVec,
                minDist: lmMinDist,
                maxDist: lmMaxDist,
                fadeShell,
                shellMaterials,
                currentFade: 1.0,
              });
            }
          } catch {
            // Gracefully skip unavailable landmark model
          }
        })
      );
    }
  }

  // 7. Refined Antique-Bronze Cartographer Pins (`anchor_pillars`)
  const rawPillars = Array.isArray(params.anchor_pillars) ? params.anchor_pillars : [];
  const bronzePinMat = trackMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color("#9e7d45"),
    roughness: 0.34,
    metalness: 0.78,
  }));
  for (const p of rawPillars) {
    if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.z))) continue;
    const px = Number(p.x);
    const pz = Number(p.z);
    const py = getSurfaceHeightAt(px, pz);
    const pinH = Number.isFinite(Number(p.height)) ? Math.min(2.4, Math.max(1.1, Number(p.height) * 0.25)) : 1.75;

    const pinGroup = new THREE.Group();
    pinGroup.position.set(px, py, pz);

    const baseRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.38, 0.028, 8, 36)), bronzePinMat);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.04;
    pinGroup.add(baseRing);

    const stem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.022, 0.048, pinH, 10)), bronzePinMat);
    stem.position.y = pinH / 2;
    stem.castShadow = true;
    pinGroup.add(stem);

    const finial = new THREE.Mesh(
      trackGeo(new THREE.OctahedronGeometry(0.15, 0)),
      trackMat(new THREE.MeshStandardMaterial({
        color: new THREE.Color(p.color || "#c7a76c").lerp(new THREE.Color("#8b7355"), 0.35),
        roughness: 0.32,
        metalness: 0.45,
      }))
    );
    finial.position.y = pinH + 0.13;
    finial.castShadow = true;
    pinGroup.add(finial);
    root.add(pinGroup);
  }

  // 8. Delicate Sepia-Bronze Nautical Rhumb Arcs (`horizon_arcs`)
  const rawArcs = Array.isArray(params.horizon_arcs) ? params.horizon_arcs : [];
  const rhumbMat = trackMat(new THREE.LineDashedMaterial({
    color: new THREE.Color("#7d6237"),
    dashSize: 0.55,
    gapSize: 0.32,
    transparent: true,
    opacity: 0.65,
  }));
  for (const arc of rawArcs) {
    if (!arc || !Array.isArray(arc.from) || !Array.isArray(arc.to)) continue;
    const [fx, fz] = arc.from;
    const [tx, tz] = arc.to;
    const arcH = Number.isFinite(Number(arc.arc_height)) ? Math.min(2.2, Number(arc.arc_height) * 0.45) : 1.5;
    const p0 = new THREE.Vector3(fx, getSurfaceHeightAt(fx, fz) + 0.12, fz);
    const p2 = new THREE.Vector3(tx, getSurfaceHeightAt(tx, tz) + 0.12, tz);
    const mid = p0.clone().lerp(p2, 0.5);
    mid.y += arcH;
    const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
    const line = new THREE.Line(trackGeo(new THREE.BufferGeometry().setFromPoints(curve.getPoints(48))), rhumbMat);
    line.computeLineDistances();
    root.add(line);
  }

  // 9. Generic Concentric Cartographic Distance Rings Overlay (`distance_rings`)
  const ringSpec = (params.distance_rings && typeof params.distance_rings === "object")
    ? params.distance_rings
    : {};
  const defaultRingRadii = [5, 10, 15, 20];
  const parsedRingRadii = Array.isArray(ringSpec.radii)
    ? ringSpec.radii.map(Number).filter((r) => Number.isFinite(r) && r > 0)
    : [];
  const ringRadii = parsedRingRadii.length > 0 ? parsedRingRadii : defaultRingRadii;
  const kmPerUnit = (Number.isFinite(Number(ringSpec.km_per_unit)) && Number(ringSpec.km_per_unit) > 0)
    ? Number(ringSpec.km_per_unit)
    : 100;
  const ringUnitLabel = typeof ringSpec.unit_label === "string"
    ? ringSpec.unit_label.trim()
    : "km";

  let ringCenterX = 0;
  let ringCenterZ = 0;
  if (Array.isArray(ringSpec.center) && ringSpec.center.length >= 2) {
    if (Number.isFinite(Number(ringSpec.center[0]))) ringCenterX = Number(ringSpec.center[0]);
    if (Number.isFinite(Number(ringSpec.center[1]))) ringCenterZ = Number(ringSpec.center[1]);
  } else if (ringSpec.center && typeof ringSpec.center === "object") {
    if (Number.isFinite(Number(ringSpec.center.x))) ringCenterX = Number(ringSpec.center.x);
    if (Number.isFinite(Number(ringSpec.center.z))) ringCenterZ = Number(ringSpec.center.z);
  }

  const distanceRingsY = seaLevelY + 0.14;
  const distanceRingsGroup = new THREE.Group();
  distanceRingsGroup.name = "cartographic_distance_rings";
  distanceRingsGroup.position.set(ringCenterX, distanceRingsY, ringCenterZ);
  distanceRingsGroup.visible = ringSpec.enabled === true;
  root.add(distanceRingsGroup);

  function buildDistanceLabelTexture(text) {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 64;
    const c = canvas.getContext("2d");
    c.clearRect(0, 0, canvas.width, canvas.height);

    // Subtle translucent dark-parchment cartographic pill with hairline antique bronze border
    const padX = 14;
    const padY = 10;
    const w = canvas.width - padX * 2;
    const h = canvas.height - padY * 2;
    const r = h / 2;

    c.beginPath();
    c.moveTo(padX + r, padY);
    c.lineTo(padX + w - r, padY);
    c.arcTo(padX + w, padY, padX + w, padY + r, r);
    c.arcTo(padX + w, padY + h, padX + w - r, padY + h, r);
    c.lineTo(padX + r, padY + h);
    c.arcTo(padX, padY + h, padX, padY + r, r);
    c.arcTo(padX, padY, padX + r, padY, r);
    c.closePath();

    c.fillStyle = "rgba(30, 23, 16, 0.62)";
    c.fill();
    c.strokeStyle = "rgba(196, 162, 102, 0.72)";
    c.lineWidth = 1.6;
    c.stroke();

    c.fillStyle = "rgba(232, 208, 158, 0.94)";
    c.font = "600 25px Georgia, 'Times New Roman', serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

    const tex = trackTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  function buildEightPointStarTexture() {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext("2d");
    const cx = size / 2;
    const cy = size / 2;
    c.clearRect(0, 0, size, size);

    const bronzeLight = "#d6b87c";
    const bronzeMid = "#a58246";
    const bronzeDark = "#4f3b21";

    // Delicate outer hairline ring around the star
    c.strokeStyle = "rgba(188, 154, 96, 0.68)";
    c.lineWidth = 2;
    c.beginPath();
    c.arc(cx, cy, 98, 0, Math.PI * 2);
    c.stroke();

    function drawFacetedStar(count, outerR, innerR, offsetAngle) {
      for (let i = 0; i < count; i++) {
        const ang = offsetAngle + (i / count) * Math.PI * 2;
        const leftAng = ang - Math.PI / count;
        const rightAng = ang + Math.PI / count;
        const tipX = cx + Math.cos(ang) * outerR;
        const tipY = cy + Math.sin(ang) * outerR;
        const lx = cx + Math.cos(leftAng) * innerR;
        const ly = cy + Math.sin(leftAng) * innerR;
        const rx = cx + Math.cos(rightAng) * innerR;
        const ry = cy + Math.sin(rightAng) * innerR;

        c.fillStyle = bronzeLight;
        c.beginPath();
        c.moveTo(cx, cy);
        c.lineTo(tipX, tipY);
        c.lineTo(lx, ly);
        c.closePath();
        c.fill();

        c.fillStyle = bronzeDark;
        c.beginPath();
        c.moveTo(cx, cy);
        c.lineTo(tipX, tipY);
        c.lineTo(rx, ry);
        c.closePath();
        c.fill();

        c.strokeStyle = bronzeMid;
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(cx, cy);
        c.lineTo(tipX, tipY);
        c.lineTo(lx, ly);
        c.closePath();
        c.stroke();
      }
    }

    // 4 intercardinal minor points + 4 cardinal major points = refined 8-pointed bronze star
    drawFacetedStar(4, 78, 18, Math.PI / 4);
    drawFacetedStar(4, 112, 22, -Math.PI / 2);

    // Center antique bronze boss
    c.fillStyle = bronzeLight;
    c.beginPath();
    c.arc(cx, cy, 11, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = bronzeDark;
    c.lineWidth = 2;
    c.stroke();

    c.fillStyle = bronzeDark;
    c.beginPath();
    c.arc(cx, cy, 4, 0, Math.PI * 2);
    c.fill();

    const tex = trackTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  }

  const distanceRingLineMat = trackMat(new THREE.LineDashedMaterial({
    color: new THREE.Color("#a8864b"),
    dashSize: 0.36,
    gapSize: 0.24,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  }));

  const labelPlaneGeo = trackGeo(new THREE.PlaneGeometry(1.92, 0.48));
  labelPlaneGeo.rotateX(-Math.PI / 2);

  const ringCircleSegments = 128;
  for (const radius of ringRadii) {
    const pts = [];
    for (let i = 0; i <= ringCircleSegments; i++) {
      const ang = (i / ringCircleSegments) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(ang) * radius, 0, Math.sin(ang) * radius));
    }
    const ringGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(pts));
    const ringLine = new THREE.Line(ringGeo, distanceRingLineMat);
    ringLine.computeLineDistances();
    ringLine.renderOrder = 5;
    distanceRingsGroup.add(ringLine);

    // Format distance label (e.g., "500 km", "1,000 km")
    const distVal = radius * kmPerUnit;
    const formattedNum = Math.abs(distVal - Math.round(distVal)) < 1e-6
      ? Math.round(distVal).toLocaleString("en-US")
      : Number(distVal.toFixed(1)).toLocaleString("en-US");
    const labelText = ringUnitLabel ? `${formattedNum} ${ringUnitLabel}` : formattedNum;

    const labelTex = buildDistanceLabelTexture(labelText);
    const labelMat = trackMat(new THREE.MeshBasicMaterial({
      map: labelTex,
      transparent: true,
      opacity: 0.90,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));

    // North (-Z) mileage badge
    const northBadge = new THREE.Mesh(labelPlaneGeo, labelMat);
    northBadge.position.set(0, 0.015, -radius);
    northBadge.renderOrder = 6;
    distanceRingsGroup.add(northBadge);

    // East (+X) mileage badge
    const eastBadge = new THREE.Mesh(labelPlaneGeo, labelMat);
    eastBadge.position.set(radius, 0.015, 0);
    eastBadge.renderOrder = 6;
    distanceRingsGroup.add(eastBadge);
  }

  // Center 8-pointed antique bronze star marker
  const centerStarTex = buildEightPointStarTexture();
  const centerStarGeo = trackGeo(new THREE.PlaneGeometry(1.2, 1.2));
  centerStarGeo.rotateX(-Math.PI / 2);
  const centerStarMat = trackMat(new THREE.MeshBasicMaterial({
    map: centerStarTex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  const centerStarMesh = new THREE.Mesh(centerStarGeo, centerStarMat);
  centerStarMesh.position.set(0, 0.02, 0);
  centerStarMesh.renderOrder = 7;
  centerStarMesh.name = "distance_rings_center_star";
  distanceRingsGroup.add(centerStarMesh);

  function setDistanceRingsVisible(visible) {
    distanceRingsGroup.visible = Boolean(visible);
  }

  function isDistanceRingsVisible() {
    return Boolean(distanceRingsGroup.visible);
  }

  function setDistanceRingsCenter(x, z) {
    const nx = Number(x);
    const nz = Number(z);
    if (!Number.isFinite(nx) || !Number.isFinite(nz)) return;
    distanceRingsGroup.position.set(nx, distanceRingsY, nz);
  }

  function setTheme(theme) {
    const isDark = theme === "dark";
    terrainWipeUniforms.uThemeDark.value = isDark ? 1.0 : 0.0;
    seaGridMat.color.setHex(isDark ? 0x3b4d5c : 0x4a5c63);
    walnutMat.color.setHex(isDark ? 0x221b15 : 0x3a2e23);
    walnutBevelMat.color.setHex(isDark ? 0x2e251d : 0x493a2c);
    bronzeTrimMat.color.setHex(isDark ? 0xb09058 : 0x9c7e4c);
    brassLineMat.color.setHex(isDark ? 0xc2a167 : 0xb3935c);
    distanceRingLineMat.color.setHex(isDark ? 0xc8a464 : 0xa8864b);
    distanceRingLineMat.opacity = isDark ? 0.74 : 0.68;
    if (compassMat) {
      compassMat.opacity = isDark ? 0.90 : 0.86;
    }
  }

  function resolveActiveCamera(cameraOrEnv) {
    if (cameraOrEnv && cameraOrEnv.position && typeof cameraOrEnv.position.distanceTo === "function") {
      return cameraOrEnv;
    }
    if (cameraOrEnv && cameraOrEnv.camera && cameraOrEnv.camera.position) {
      return cameraOrEnv.camera;
    }
    if (ctx && ctx.camera && ctx.camera.position) {
      return ctx.camera;
    }
    return null;
  }

  function applyShellFade(entry, fadeVal) {
    if (!entry.shellMaterials) return;
    const clamped = Math.min(1, Math.max(0, fadeVal));
    if (clamped <= 0.01) {
      entry.mesh.visible = false;
      return;
    }
    entry.mesh.visible = true;
    const fullyOpaque = clamped >= 0.995;
    for (let i = 0; i < entry.shellMaterials.length; i++) {
      const sm = entry.shellMaterials[i];
      if (fullyOpaque) {
        if (sm.mat.transparent !== sm.origTransparent) {
          sm.mat.transparent = sm.origTransparent;
          sm.mat.needsUpdate = true;
        }
        sm.mat.depthWrite = sm.origDepthWrite;
        sm.mat.opacity = sm.origOpacity;
      } else {
        if (!sm.mat.transparent) {
          sm.mat.transparent = true;
          sm.mat.needsUpdate = true;
        }
        sm.mat.depthWrite = false;
        sm.mat.opacity = sm.origOpacity * clamped;
      }
    }
  }

  function updateDistanceLOD(clampedDt, activeCamera, immediate) {
    if (!activeCamera || !activeCamera.position) return;
    const camPos = activeCamera.position;
    const patchBlend = immediate ? 1.0 : (1.0 - Math.exp(-Math.max(0.001, clampedDt) * 8.0));
    const shellBlend = immediate ? 1.0 : (1.0 - Math.exp(-Math.max(0.001, clampedDt) * 7.5));

    function smoothRangeWeight(dist, minD, maxD) {
      let w = 1.0;
      if (minD > 0) {
        const band = Math.max(0.25, minD * 0.25);
        const t = Math.min(1.0, Math.max(0.0, (dist - (minD - band)) / (2.0 * band)));
        w *= t * t * (3.0 - 2.0 * t);
      }
      if (Number.isFinite(maxD)) {
        const band = Math.max(0.8, maxD * 0.16);
        const t = Math.min(1.0, Math.max(0.0, ((maxD + band) - dist) / (2.0 * band)));
        w *= t * t * (3.0 - 2.0 * t);
      }
      return w;
    }

    for (let i = 0; i < loadedDetailPatches.length; i++) {
      const p = loadedDetailPatches[i];
      if (!p.hasDistanceConstraint) continue;
      const dist = camPos.distanceTo(p.centerVec);
      const targetOpacity = smoothRangeWeight(dist, p.minDist, p.maxDist);
      p.currentOpacity += (targetOpacity - p.currentOpacity) * patchBlend;
      if (Math.abs(targetOpacity - p.currentOpacity) < 0.005) {
        p.currentOpacity = targetOpacity;
      }
      p.material.opacity = p.currentOpacity;
      p.mesh.visible = p.currentOpacity > 0.005;
    }

    for (let i = 0; i < lodLandmarks.length; i++) {
      const lm = lodLandmarks[i];
      const dist = camPos.distanceTo(lm.centerVec);
      if (lm.fadeShell && lm.minDist > 0) {
        if (dist > lm.maxDist) {
          lm.currentFade = 0.0;
          lm.mesh.visible = false;
          continue;
        }
        const band = Math.max(0.25, lm.minDist * 0.22);
        const t = Math.min(1.0, Math.max(0.0, (dist - (lm.minDist - band)) / (2.0 * band)));
        const targetFade = t * t * (3.0 - 2.0 * t);
        lm.currentFade += (targetFade - lm.currentFade) * shellBlend;
        if (Math.abs(targetFade - lm.currentFade) < 0.005) {
          lm.currentFade = targetFade;
        }
        applyShellFade(lm, lm.currentFade);
      } else {
        const visible = dist >= lm.minDist && dist <= lm.maxDist;
        if (lm.mesh.visible !== visible) {
          lm.mesh.visible = visible;
        }
      }
    }
  }

  // Initialize LOD visibility immediately if camera is already available
  const initialCam = resolveActiveCamera(null);
  if (initialCam) {
    updateDistanceLOD(0, initialCam, true);
  }

  function setWPhase(w) {
    const num = Number(w);
    const clamped = Number.isFinite(num) ? Math.max(-1.0, Math.min(1.0, num)) : 0.0;
    currentWPhase = clamped;
    terrainWipeUniforms.uWPhase.value = clamped;
  }

  function getWPhase() {
    return currentWPhase;
  }

  function setTimeFlow(velocity, currentTime) {
    if (Number.isFinite(Number(velocity))) {
      timeFlowVelocity = Number(velocity);
      waterUniforms.uTimeVelocity.value = timeFlowVelocity;
    }
    if (Number.isFinite(Number(currentTime))) {
      const nextT = Number(currentTime);
      if (lastExternalTime === null) {
        waterPhaseTime = nextT;
      } else {
        const delta = nextT - lastExternalTime;
        if (Math.abs(delta) > 1e-6) {
          waterPhaseTime += delta;
        }
      }
      lastExternalTime = nextT;
      waterUniforms.uTime.value = waterPhaseTime;
    }
  }

  function update(dt, elapsed, camera) {
    const clampedDt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
    if (clampedDt > 0) {
      waterPhaseTime += clampedDt * timeFlowVelocity;
      waterUniforms.uTime.value = waterPhaseTime;
    }
    if (loadedDetailPatches.length > 0 || lodLandmarks.length > 0) {
      const activeCamera = resolveActiveCamera(camera);
      if (activeCamera) {
        updateDistanceLOD(clampedDt, activeCamera, false);
      }
    }
  }

  function dispose() {
    isDisposed = true;
    for (const g of disposableGeos) g.dispose();
    for (const m of disposableMats) m.dispose();
    for (const t of disposableTexs) t.dispose();
    disposableGeos.clear();
    disposableMats.clear();
    disposableTexs.clear();
  }

  return {
    object3D: root,
    providesGroundSurface: true,
    getSurfaceHeightAt,
    setDistanceRingsVisible,
    isDistanceRingsVisible,
    setDistanceRingsCenter,
    setWPhase,
    getWPhase,
    setTimeFlow,
    setTheme,
    update,
    dispose,
  };
}
