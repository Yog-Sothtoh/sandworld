/**
 * WorldSandbox V3 — Zone B Optional Backdrop Plugin: Real CesiumJS 1.148.1 Earth Globe
 * Uses local offline CesiumJS 1.148.1 + built-in NASA NaturalEarthII offline tiles
 * + token-free OpenStreetMap street layer + Sync Orbit / Free GIS Zoom + isolated
 * CustomDataSource layers (sitesDS, trajDS, zonesDS) + LOD/clustering/label declutter
 * + 3D geodesic trajectories + crisis zones & pole-safe spherical ecological wave
 * + X-Ray globe translucency + graceful procedural Three.js cutaway fallback.
 * Strictly isolated in Zone B and loaded solely via generic Backdrop SPI.
 */

import { createTacticalLayersController } from "./tactical_layers.js";
import { createSceneStageLayer } from "./scene_stage_layer.js";

const CESIUM_BASE = "/optional_backdrops/cesium_earth/vendor/cesium/";
let _cesiumLoadPromise = null;

function loadLocalCesium() {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("No browser DOM available"));
  }
  if (window.Cesium && window.Cesium.Viewer) {
    return Promise.resolve(window.Cesium);
  }
  if (_cesiumLoadPromise) return _cesiumLoadPromise;

  _cesiumLoadPromise = new Promise((resolve, reject) => {
    window.CESIUM_BASE_URL = CESIUM_BASE;

    // Inject Cesium widgets CSS once
    if (!document.querySelector('link[data-cesium-widgets="1"]')) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = `${CESIUM_BASE}Widgets/widgets.css`;
      link.dataset.cesiumWidgets = "1";
      document.head.appendChild(link);
    }

    // Load local Cesium.js once
    const existingScript = document.querySelector('script[data-cesium-lib="1"]');
    if (existingScript) {
      existingScript.addEventListener("load", () => {
        if (window.Cesium?.Viewer) resolve(window.Cesium);
        else reject(new Error("Cesium global missing after load"));
      });
      existingScript.addEventListener("error", () => reject(new Error("Cesium script load failed")));
      return;
    }

    const script = document.createElement("script");
    script.src = `${CESIUM_BASE}Cesium.js`;
    script.async = true;
    script.dataset.cesiumLib = "1";
    script.onload = () => {
      if (window.Cesium?.Viewer) resolve(window.Cesium);
      else reject(new Error("Cesium global missing after load"));
    };
    script.onerror = () => {
      _cesiumLoadPromise = null;
      reject(new Error("Failed to load local CesiumJS bundle"));
    };
    document.head.appendChild(script);
  });

  return _cesiumLoadPromise;
}

function createEditorialBuildingShader(Cesium) {
  if (!Cesium?.CustomShader || !Cesium?.LightingModel || !Cesium?.UniformType) return null;
  try {
    return new Cesium.CustomShader({
      lightingModel: Cesium.LightingModel.UNLIT,
      uniforms: {
        uCutoutCenterWC: {
          type: Cesium.UniformType.VEC3,
          value: new Cesium.Cartesian3(0, 0, 0),
        },
        uCutoutRadiusM: {
          type: Cesium.UniformType.FLOAT,
          value: 0.0,
        },
        uCutoutSoftBandM: {
          type: Cesium.UniformType.FLOAT,
          value: 10.0,
        },
      },
      fragmentShaderText: `
        void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
          float cutoutEdgeBlend = 1.0;
          if (uCutoutRadiusM > 0.5) {
            vec3 deltaWC = fsInput.attributes.positionWC - uCutoutCenterWC;
            vec3 upWC = normalize(uCutoutCenterWC + vec3(0.0, 0.0, 1e-4));
            float vertDelta = dot(deltaWC, upWC);
            vec3 horizDelta = deltaWC - upWC * vertDelta;
            float horizDist = length(horizDelta);
            if (horizDist < uCutoutRadiusM) {
              discard;
            }
            float softBand = max(uCutoutSoftBandM, 1.0);
            if (horizDist < uCutoutRadiusM + softBand) {
              float edgeT = clamp((horizDist - uCutoutRadiusM) / softBand, 0.0, 1.0);
              cutoutEdgeBlend = smoothstep(0.0, 1.0, edgeT);
              // Taper tall partial wall slivers cleanly across the 10m perimeter band
              float maxAllowedH = mix(2.0, 120.0, cutoutEdgeBlend * cutoutEdgeBlend);
              if (vertDelta > maxAllowedH) {
                discard;
              }
            }
          }

          vec2 uv = fsInput.attributes.texCoord_0;
          vec3 nEC = normalize(fsInput.attributes.normalEC);
          vec3 viewDirEC = normalize(-fsInput.attributes.positionEC);

          #ifdef HAS_COLOR_0
            vec3 meta = fsInput.attributes.color_0.rgb;
          #else
            vec3 meta = vec3(0.50, 0.55, clamp(uv.y / 60.0, 0.0, 1.0));
          #endif

          float typology = meta.r;     // <0.32 low-rise, 0.32..0.72 mid-rise slab, >0.72 glass tower
          float shadeVar = clamp(meta.g, 0.15, 0.95);
          float normH    = clamp(meta.b, 0.0, 1.0);

          // Sculpted SW directional key sun + cool-blue skylight counter-fill for architectural model separation
          vec3 keyDir = normalize(vec3(0.65, -0.55, 0.52));
          vec3 rimDir = normalize(vec3(-0.58, 0.46, 0.67));
          float nDotL = clamp(dot(nEC, keyDir), 0.0, 1.0);
          float nDotR = clamp(dot(nEC, rimDir), 0.0, 1.0);
          float hemi  = 0.5 + 0.5 * clamp(nEC.y, -1.0, 1.0);
          float fresnel = pow(1.0 - clamp(abs(dot(nEC, viewDirEC)), 0.0, 1.0), 2.8);

          vec3 keyLight  = vec3(0.97, 0.91, 0.83) * (0.20 + 0.80 * pow(nDotL, 1.08));
          vec3 skyFill   = mix(vec3(0.10, 0.15, 0.22), vec3(0.22, 0.28, 0.36), hemi);
          vec3 rimFill   = vec3(0.32, 0.44, 0.58) * (nDotR * 0.18 + fresnel * 0.10);
          vec3 litFactor = keyLight + skyFill * (1.0 - 0.52 * nDotL) + rimFill;

          // Subtle warm-gold (sunlit) / cool-blue (skylight) roof-edge highlight palette
          vec3 edgeSkyTint = mix(vec3(0.52, 0.72, 0.92), vec3(0.95, 0.84, 0.64), smoothstep(0.18, 0.82, nDotL));
          float edgeAtten  = mix(0.45, 1.0, cutoutEdgeBlend);

          // Building roofs use uv.x < 0.0 convention
          bool isRoof = (uv.x < 0.0);
          if (isRoof) {
            vec2 ruv = abs(uv);
            vec3 roofBase;
            if (typology > 0.72) {
              roofBase = vec3(0.14, 0.17, 0.22);
            } else if (typology >= 0.32) {
              roofBase = mix(vec3(0.15, 0.16, 0.19), vec3(0.23, 0.22, 0.21), shadeVar);
            } else {
              roofBase = mix(vec3(0.11, 0.13, 0.16), vec3(0.18, 0.19, 0.21), shadeVar);
            }
            // Subtle mechanical roof-unit detail & sunlit/skylight parapet rim
            vec2 rGrid = fract(ruv * 0.08);
            float mechBox = step(0.34, rGrid.x) * step(rGrid.x, 0.62) * step(0.34, rGrid.y) * step(rGrid.y, 0.62);
            float roofShade = mix(1.0, 0.83, mechBox * 0.48);
            float crownRim = ((typology > 0.72) ? 0.11 : 0.065) * (0.45 + 0.55 * fresnel);
            vec3 roofCol = (roofBase * roofShade * litFactor + edgeSkyTint * crownRim) * edgeAtten;
            material.diffuse = roofCol;
            material.emissive = edgeSkyTint * (crownRim * 0.22 * cutoutEdgeBlend);
            return;
          }

          // Vertical facade height gradient: soft street-level AO + architectural elevation lift
          float streetAO = mix(0.42, 1.0, smoothstep(0.0, 18.0, uv.y));
          float massAO   = mix(0.84, 1.0, smoothstep(0.0, 0.26, normH));
          float baseAO   = streetAO * massAO;
          float elevGrad = mix(0.86, 1.15, smoothstep(0.06, 0.94, normH));
          float roofRim  = smoothstep(0.89, 0.995, normH);

          vec3 albedo = vec3(0.22, 0.24, 0.27);
          vec3 emissiveCol = vec3(0.0);

          if (typology > 0.72) {
            // === Glass Curtain-Wall Towers ===
            float floorH = 3.8;
            float bayW   = 2.6;
            vec2 cell = fract(vec2(uv.x / bayW, uv.y / floorH));
            vec2 cid  = floor(vec2(uv.x / bayW, uv.y / floorH));

            float spandrel = 1.0 - smoothstep(0.08, 0.17, cell.y) * (1.0 - smoothstep(0.85, 0.94, cell.y));
            float mullion  = 1.0 - smoothstep(0.04, 0.10, cell.x) * (1.0 - smoothstep(0.90, 0.96, cell.x));
            float isGlass  = clamp((1.0 - spandrel) * (1.0 - mullion), 0.0, 1.0);

            // Subtle vertical bay rhythm so glass panes catch alternating sky tones
            float bayRhythm = mix(0.88, 1.12, fract(sin(cid.x * 12.9898 + shadeVar * 43.0) * 43758.5453));
            vec3 glassTint  = mix(vec3(0.11, 0.16, 0.22), vec3(0.23, 0.30, 0.38), shadeVar) * bayRhythm;
            vec3 frameCol   = vec3(0.15, 0.18, 0.22);
            vec3 skyRefl    = mix(vec3(0.24, 0.33, 0.44), vec3(0.46, 0.58, 0.72), normH) * (0.14 + 0.46 * fresnel);

            // Coherent horizontal office floor glow strips
            float floorHash = fract(sin(dot(vec2(cid.y, floor(shadeVar * 37.0)), vec2(127.1, 311.7))) * 43758.5453);
            float bayHash   = fract(sin(dot(cid, vec2(41.3, 289.1))) * 19134.2317);
            float officeLit = isGlass * step(0.68, floorHash) * step(0.32, bayHash) * smoothstep(4.0, 16.0, uv.y);
            vec3 officeCol  = mix(vec3(0.85, 0.81, 0.74), vec3(0.78, 0.64, 0.48), step(0.55, bayHash));

            // Crisp sunlit/skylight crown parapet rim near tower top
            float crownBand = roofRim * smoothstep(18.0, 38.0, uv.y);

            albedo = mix(frameCol, glassTint, isGlass);
            albedo = albedo * litFactor * baseAO * elevGrad + skyRefl * isGlass * baseAO + edgeSkyTint * (roofRim * (0.08 + 0.12 * fresnel));
            emissiveCol = officeCol * (officeLit * 0.32) + edgeSkyTint * (crownBand * 0.18);
          } else if (typology >= 0.32) {
            // === Mid-Rise Concrete / Residential / Commercial Slabs ===
            float floorH = 3.2;
            float bayW   = 3.4;
            vec2 cell = fract(vec2(uv.x / bayW, uv.y / floorH));
            vec2 cid  = floor(vec2(uv.x / bayW, uv.y / floorH));

            float slabLine = 1.0 - smoothstep(0.0, 0.12, cell.y) * (1.0 - smoothstep(0.88, 1.0, cell.y));
            float pilaster = 1.0 - smoothstep(0.0, 0.08, cell.x) * (1.0 - smoothstep(0.92, 1.0, cell.x));
            float winMask  = smoothstep(0.16, 0.24, cell.x) * (1.0 - smoothstep(0.76, 0.84, cell.x))
                           * smoothstep(0.24, 0.34, cell.y) * (1.0 - smoothstep(0.78, 0.86, cell.y));

            float bayMod   = mix(0.92, 1.06, mod(cid.x, 2.0));
            vec3 wallBase  = mix(vec3(0.19, 0.20, 0.22), vec3(0.30, 0.29, 0.27), shadeVar) * bayMod;
            vec3 slabDark  = wallBase * 0.70;
            vec3 recessCol = mix(vec3(0.09, 0.12, 0.16), vec3(0.16, 0.21, 0.27), fresnel * 0.65);

            // Realistic sparse warm-amber/bone apartment lights (~11% lit, coherent per room bay)
            float aptHash = fract(sin(dot(cid + vec2(shadeVar * 19.0), vec2(127.1, 311.7))) * 43758.5453);
            float aptTone = fract(sin(dot(cid, vec2(269.5, 183.3))) * 19134.2317);
            float aptLit  = winMask * step(0.89, aptHash) * smoothstep(3.0, 10.0, uv.y);
            vec3 aptCol   = mix(vec3(0.85, 0.81, 0.75), vec3(0.79, 0.63, 0.44), step(0.45, aptTone));

            // Roof parapet shadow + subtle sky-lit upper cornice edge
            float parapet = smoothstep(0.92, 0.985, normH);
            vec3 surface  = mix(wallBase, slabDark, max(slabLine * 0.68, pilaster * 0.28));
            surface = mix(surface, recessCol, winMask * (1.0 - aptLit) * 0.86);
            surface = mix(surface, vec3(0.14, 0.15, 0.18), parapet * 0.48);

            albedo = surface * litFactor * baseAO * elevGrad + edgeSkyTint * (roofRim * (0.065 + 0.09 * fresnel));
            emissiveCol = aptCol * (aptLit * 0.40) + edgeSkyTint * (roofRim * 0.045);
          } else {
            // === Low-Rise / Industrial ===
            float floorH = 3.6;
            vec2 cell = fract(vec2(uv.x / 5.0, uv.y / floorH));
            float ribbonWin = smoothstep(0.42, 0.52, cell.y) * (1.0 - smoothstep(0.70, 0.80, cell.y))
                            * smoothstep(0.08, 0.16, cell.x) * (1.0 - smoothstep(0.84, 0.92, cell.x));
            vec3 indWall = mix(vec3(0.13, 0.15, 0.18), vec3(0.20, 0.21, 0.24), shadeVar);
            vec3 surface = mix(indWall, indWall * 0.66, ribbonWin * 0.68);
            albedo = surface * litFactor * baseAO * elevGrad + edgeSkyTint * (roofRim * (0.045 + 0.06 * fresnel));
            emissiveCol = vec3(0.0);
          }

          material.diffuse = albedo * edgeAtten;
          material.emissive = emissiveCol * cutoutEdgeBlend;
        }
      `,
    });
  } catch (err) {
    console.warn("[cesium_earth] CustomShader unavailable, using default 3D Tiles shading:", err?.message || err);
    return null;
  }
}

async function loadLocalTerrariumTerrain(Cesium, demCfg) {
  const boundsArr = Array.isArray(demCfg?.bounds) ? demCfg.bounds : demCfg?.rectangle;
  if (!demCfg?.url || !Array.isArray(boundsArr) || boundsArr.length !== 4) return null;
  if (!Cesium?.CustomHeightmapTerrainProvider) return null;
  const [west, south, east, north] = boundsArr.map(Number);
  if (![west, south, east, north].every(Number.isFinite) || east <= west || north <= south) return null;

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`Failed to load local DEM PNG: ${demCfg.url}`));
    el.src = demCfg.url;
  });

  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  if (!imgW || !imgH) return null;

  const canvas = document.createElement("canvas");
  canvas.width = imgW;
  canvas.height = imgH;
  const ctx2d = canvas.getContext("2d", { willReadFrequently: true });
  ctx2d.drawImage(img, 0, 0, imgW, imgH);
  const rgba = ctx2d.getImageData(0, 0, imgW, imgH).data;

  const grid = new Float32Array(imgW * imgH);
  const isTerrarium = (demCfg.encoding || "terrarium").toLowerCase() === "terrarium";
  for (let i = 0, p = 0; i < grid.length; i++, p += 4) {
    const elev = isTerrarium
      ? rgba[p] * 256.0 + rgba[p + 1] + rgba[p + 2] / 256.0 - 32768.0
      : rgba[p] * 4.0;
    grid[i] = Number.isFinite(elev) && elev > -500 && elev < 9000 ? elev : 0.0;
  }

  const sampleBilinear = (lonDeg, latDeg) => {
    if (lonDeg < west || lonDeg > east || latDeg < south || latDeg > north) return 0.0;
    const fx = ((lonDeg - west) / (east - west)) * (imgW - 1);
    const fy = ((north - latDeg) / (north - south)) * (imgH - 1);
    const x0 = Math.max(0, Math.min(imgW - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(imgH - 1, Math.floor(fy)));
    const x1 = Math.min(imgW - 1, x0 + 1);
    const y1 = Math.min(imgH - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const h00 = grid[y0 * imgW + x0];
    const h10 = grid[y0 * imgW + x1];
    const h01 = grid[y1 * imgW + x0];
    const h11 = grid[y1 * imgW + x1];
    const top = h00 + (h10 - h00) * tx;
    const bot = h01 + (h11 - h01) * tx;
    return top + (bot - top) * ty;
  };

  const tileW = 33;
  const tileH = 33;
  const tilingScheme = new Cesium.GeographicTilingScheme();
  const radToDeg = 180.0 / Math.PI;

  return new Cesium.CustomHeightmapTerrainProvider({
    width: tileW,
    height: tileH,
    tilingScheme,
    callback(x, y, level) {
      const buf = new Float32Array(tileW * tileH);
      const rect = tilingScheme.tileXYToRectangle(x, y, level);
      const tW = rect.west * radToDeg;
      const tE = rect.east * radToDeg;
      const tS = rect.south * radToDeg;
      const tN = rect.north * radToDeg;
      if (tE < west || tW > east || tN < south || tS > north) {
        return buf;
      }
      for (let row = 0; row < tileH; row++) {
        const latDeg = tN - (row / (tileH - 1)) * (tN - tS);
        for (let col = 0; col < tileW; col++) {
          const lonDeg = tW + (col / (tileW - 1)) * (tE - tW);
          buf[row * tileW + col] = sampleBilinear(lonDeg, latDeg);
        }
      }
      return buf;
    },
  });
}

function paintProceduralEarthTexture(theme) {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");

  const isDark = theme === "dark";
  const oceanGrad = g.createLinearGradient(0, 0, 0, height);
  if (isDark) {
    oceanGrad.addColorStop(0.0, "#1d3549");
    oceanGrad.addColorStop(0.5, "#122638");
    oceanGrad.addColorStop(1.0, "#243b4d");
  } else {
    oceanGrad.addColorStop(0.0, "#b8d0dc");
    oceanGrad.addColorStop(0.5, "#4c809c");
    oceanGrad.addColorStop(1.0, "#c8dae2");
  }
  g.fillStyle = oceanGrad;
  g.fillRect(0, 0, width, height);

  const toXY = (lon, lat) => [((lon + 180) / 360) * width, ((90 - lat) / 180) * height];
  const continents = [
    [[-168, 66], [-145, 70], [-115, 72], [-80, 63], [-60, 52], [-66, 44], [-76, 35], [-82, 25], [-97, 26], [-96, 18], [-84, 10], [-78, 8], [-87, 13], [-105, 20], [-117, 32], [-125, 48], [-138, 58], [-162, 60]],
    [[-52, 60], [-42, 65], [-22, 74], [-20, 82], [-50, 82], [-66, 76], [-56, 68]],
    [[-78, 9], [-62, 10], [-50, 0], [-35, -6], [-39, -18], [-53, -34], [-65, -45], [-68, -55], [-74, -50], [-71, -30], [-72, -16], [-81, -5]],
    [[-10, 36], [-9, 43], [-2, 48], [6, 54], [12, 58], [5, 62], [18, 69], [42, 68], [68, 72], [105, 76], [142, 72], [178, 66], [162, 56], [142, 52], [135, 36], [122, 31], [114, 22], [104, 10], [98, 16], [88, 22], [78, 8], [68, 24], [56, 26], [44, 13], [35, 30], [26, 37], [15, 38], [3, 42]],
    [[-17, 15], [-6, 35], [10, 37], [25, 32], [33, 30], [43, 12], [51, 11], [41, -4], [35, -24], [20, -35], [15, -26], [11, -6], [2, 6], [-13, 8]],
    [[114, -22], [129, -14], [142, -11], [153, -27], [148, -38], [136, -35], [115, -34]],
  ];

  const landFill = isDark ? "#334d52" : "#c7bfa8";
  const landStroke = isDark ? "#4f7a82" : "#8f8872";
  for (const poly of continents) {
    g.beginPath();
    poly.forEach(([lon, lat], idx) => {
      const [x, y] = toXY(lon, lat);
      if (idx === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.closePath();
    g.fillStyle = landFill;
    g.fill();
    g.strokeStyle = landStroke;
    g.lineWidth = 1.6;
    g.stroke();
  }

  g.fillStyle = isDark ? "#4a5f70" : "#e8eae6";
  g.fillRect(0, height * 0.9, width, height * 0.1);

  g.strokeStyle = isDark ? "rgba(120, 195, 215, 0.24)" : "rgba(35, 65, 82, 0.20)";
  g.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 15) {
    const [x] = toXY(lon, 0);
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, height);
    g.stroke();
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const [, y] = toXY(0, lat);
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(width, y);
    g.stroke();
  }

  return canvas;
}

function injectControlStyles() {
  if (document.querySelector('style[data-cesium-pill-css="1"]')) return;
  const style = document.createElement("style");
  style.dataset.cesiumPillCss = "1";
  style.textContent = `
    .cesium-backdrop-layer {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      z-index: 0;
      overflow: hidden;
      pointer-events: none;
    }
    .cesium-backdrop-layer.free-gis {
      pointer-events: auto;
    }
    .cesium-backdrop-layer .cesium-widget,
    .cesium-backdrop-layer .cesium-widget canvas {
      width: 100%;
      height: 100%;
      display: block;
    }
    [data-ui-skin="tactical_crisis"] .cesium-globe-pill,
    [data-theme="dark"] .cesium-globe-pill {
      background: rgba(8, 15, 26, 0.86);
      border-color: rgba(56, 189, 248, 0.30);
      color: #e2ecf8;
      box-shadow: 0 10px 28px rgba(2, 8, 18, 0.56);
    }
    [data-ui-skin="tactical_crisis"] .cesium-pill-title,
    [data-theme="dark"] .cesium-pill-title {
      color: #7dd3fc;
    }
    [data-ui-skin="tactical_crisis"] .cesium-pill-badge,
    [data-theme="dark"] .cesium-pill-badge {
      background: rgba(56, 189, 248, 0.16);
      color: #7dd3fc;
    }
    [data-ui-skin="tactical_crisis"] .cesium-seg,
    [data-theme="dark"] .cesium-seg {
      background: rgba(14, 25, 42, 0.82);
      border-color: rgba(56, 189, 248, 0.22);
    }
    [data-ui-skin="tactical_crisis"] .cesium-seg-btn,
    [data-theme="dark"] .cesium-seg-btn {
      color: #93adc9;
    }
    [data-ui-skin="tactical_crisis"] .cesium-seg-btn.active,
    [data-theme="dark"] .cesium-seg-btn.active {
      background: rgba(56, 189, 248, 0.24);
      color: #e0f2fe;
    }
    [data-ui-skin="tactical_crisis"] .cesium-layer-chip,
    [data-theme="dark"] .cesium-layer-chip {
      background: rgba(14, 25, 42, 0.78);
      border-color: rgba(56, 189, 248, 0.24);
      color: #93adc9;
    }
    [data-ui-skin="tactical_crisis"] .cesium-layer-chip.active,
    [data-theme="dark"] .cesium-layer-chip.active {
      background: rgba(56, 189, 248, 0.22);
      border-color: rgba(56, 189, 248, 0.62);
      color: #e0f2fe;
    }
    [data-ui-skin="tactical_crisis"] .cesium-site-select,
    [data-theme="dark"] .cesium-site-select {
      background: rgba(14, 25, 42, 0.86);
      border-color: rgba(56, 189, 248, 0.28);
      color: #e2ecf8;
    }
    .cesium-globe-pill {
      position: absolute;
      right: 14px;
      bottom: 98px;
      z-index: 26;
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px 10px;
      border-radius: var(--radius-md, 9px);
      background: var(--bg-glass, rgba(250, 248, 244, 0.92));
      border: 1px solid var(--border-hairline, #D8D3C8);
      box-shadow: var(--shadow-float, 0 6px 20px rgba(0, 0, 0, 0.12));
      backdrop-filter: blur(10px);
      font-family: var(--font-sans, sans-serif);
      font-size: 11.5px;
      color: var(--ink-primary, #1E242B);
      max-width: 264px;
      pointer-events: auto;
    }
    .cesium-pill-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .cesium-pill-title {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--accent-teal, #1E6E7A);
    }
    .cesium-pill-badge {
      font-family: var(--font-mono, monospace);
      font-size: 10px;
      padding: 1px 5px;
      border-radius: 4px;
      background: var(--accent-teal-soft, rgba(30, 110, 122, 0.12));
      color: var(--accent-teal, #1E6E7A);
    }
    .cesium-pill-row {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .cesium-seg {
      display: inline-flex;
      flex: 1 1 auto;
      padding: 2px;
      border-radius: 6px;
      background: var(--bg-surface-2, #EFECE4);
      border: 1px solid var(--border-hairline, #D8D3C8);
      gap: 2px;
    }
    .cesium-seg-btn {
      flex: 1 1 0;
      border: none;
      background: transparent;
      color: var(--ink-secondary, #4D5866);
      font-family: inherit;
      font-size: 10.5px;
      font-weight: 600;
      padding: 3px 6px;
      border-radius: 4px;
      cursor: pointer;
      white-space: nowrap;
    }
    .cesium-seg-btn:hover {
      color: var(--ink-primary, #1E242B);
    }
    .cesium-seg-btn.active {
      background: var(--bg-surface, #FAF8F4);
      color: var(--accent-teal, #1E6E7A);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }
    .cesium-layer-chip {
      border: 1px solid var(--border-hairline, #D8D3C8);
      background: transparent;
      color: var(--ink-secondary, #4D5866);
      font-family: inherit;
      font-size: 10px;
      font-weight: 600;
      padding: 2px 6px;
      border-radius: 999px;
      cursor: pointer;
      white-space: nowrap;
      opacity: 0.62;
    }
    .cesium-layer-chip.active {
      background: var(--accent-teal-soft, rgba(30, 110, 122, 0.14));
      border-color: var(--accent-teal, #1E6E7A);
      color: var(--accent-teal, #1E6E7A);
      opacity: 1;
    }
    .cesium-site-select {
      width: 100%;
      height: 28px !important;
      font-size: 11.5px !important;
    }
  `;
  document.head.appendChild(style);
}

export function createBackdrop(spec, ctx) {
  const { THREE } = ctx;
  const params = spec?.params || {};
  const radius = Math.max(4.5, Number(params.radius) || 9.0);
  const centerY = params.center_y !== undefined ? Number(params.center_y) : -radius - 0.8;
  const isMinimalHud = params.minimal_hud === true || params.ui_skin === "tactical_crisis";
  const defaultMapMode = params.default_map_mode === "2d" ? "2d" : "3d";
  let mapMode = defaultMapMode;
  const def2d = params.default_2d_view || {};
  const init2dLat = Number.isFinite(Number(def2d.lat)) ? Number(def2d.lat) : 26.0;
  const init2dLon = Number.isFinite(Number(def2d.lon)) ? Number(def2d.lon) : 165.0;
  const init2dHeight = Number.isFinite(Number(def2d.height_m)) ? Number(def2d.height_m) : 19500000;
  const initCam = params.initial_camera || {};
  const initLat = Number.isFinite(Number(initCam.lat))
    ? Number(initCam.lat)
    : Number.isFinite(Number(params.initial_lat))
    ? Number(params.initial_lat)
    : 24.0;
  const initLon = Number.isFinite(Number(initCam.lon))
    ? Number(initCam.lon)
    : Number.isFinite(Number(params.initial_lon))
    ? Number(params.initial_lon)
    : 18.0;
  const initHeight = Number.isFinite(Number(initCam.height_m))
    ? Number(initCam.height_m)
    : Number.isFinite(Number(params.initial_height_m))
    ? Number(params.initial_height_m)
    : 17500000;

  let currentTheme = ctx.theme || "light";
  let isXRay = false;
  let disposed = false;
  let cesiumReady = false;
  let labelsVisible = true;
  let currentT = Number(ctx.getSimulationContext?.()?.t) || 0;
  let currentElapsed = 0;

  let imageryMode = params.default_imagery === "offline"
    ? "offline"
    : params.default_imagery === "procedural"
    ? "procedural"
    : "osm";
  let freeGisMode = params.default_free_gis === true;

  let viewer = null;
  let CesiumNS = null;
  let offlineLayer = null;
  let osmLayer = null;
  const localOverlayEntries = []; // { id, label, url, rect: [w, s, e, n], layer }
  const tilesets3DEntries = [];   // { id, label, url, bounds, tileset, loaded, error }
  let tilesets3DVisible = true;
  let sharedBuildingShader = null;
  let cityCutoutState = { center: null, radiusM: 0 };
  let cancelPendingFocusMorph = null;
  let cesiumContainer = null;
  let controlPill = null;
  let siteSelectEl = null;
  let tacticalLayers = null;
  let sceneStageLayer = null;
  let pendingScenes = [];
  let pendingSceneFocus = null;
  let pendingObserverId = null;
  let activeSceneId = null;
  let activeScenePeakHeightM = 0;
  let maxScenePeakHeightM = 0;
  let orbitalEffectsDS = null;
  let pendingHighAltitudeArcs = Array.isArray(params.high_altitude_arcs) ? params.high_altitude_arcs : null;
  let pendingAtmosphericBeams = Array.isArray(params.atmospheric_beams) ? params.atmospheric_beams : null;
  let currentBranchId = "main";
  let pendingGeoFly = null;

  let geoPinsKey = "";
  let geoSitesList = [];
  let activeLang = "zh";
  try {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("ws_v3_lang") : null;
    if (saved === "en" || saved === "zh") activeLang = saved;
  } catch {
    /* ignore */
  }

  const defaultLayers = params.tactical_hud?.default_layers || {};
  const overlayState = {
    landmarks: defaultLayers.landmarks !== false,
    trajectories: defaultLayers.trajectories !== false,
    security: defaultLayers.security !== false,
    hazard: defaultLayers.hazard !== false,
    ecology: defaultLayers.ecology !== false,
    buildings3d: defaultLayers.buildings3d !== false,
  };
  tilesets3DVisible = overlayState.buildings3d;

  function globeCopy() {
    if (activeLang === "en") {
      return {
        title: "Globe Backdrop",
        osm: "OSM",
        osmTitle: "OpenStreetMap Street Tiles",
        offline: "Offline",
        offlineTitle: "Offline Built-In NASA NaturalEarthII",
        cutaway: "Cutaway",
        cutawayTitle: "Procedural Cutaway Globe",
        sync: "Sync Orbit",
        syncTitle: "Orbit 3D scene and globe in lockstep",
        free: "Free GIS",
        freeTitle: "Zoom directly into streets on Cesium globe",
        flyTo: (n) => `Fly To Site (${n})...`,
        overview: "Orbital Overview",
        layers: {
          landmarks: "Sites",
          trajectories: "Routes",
          security: "Security",
          hazard: "Hazard",
          ecology: "Ecology",
        },
      };
    }
    return {
      title: "地球底图",
      osm: "街道图",
      osmTitle: "OpenStreetMap 街道级瓦片",
      offline: "离线卫星",
      offlineTitle: "内置离线 NASA NaturalEarthII 卫星图",
      cutaway: "剖面球",
      cutawayTitle: "程序化透视剖面地球",
      sync: "同步轨道",
      syncTitle: "与 3D 场景视角同步旋转缩放",
      free: "自由漫游",
      freeTitle: "自由缩放地球直达街道层级",
      flyTo: (n) => `飞往站点 (${n})...`,
      overview: "轨道全景",
      layers: {
        landmarks: "地标",
        trajectories: "轨迹",
        security: "封锁",
        hazard: "危区",
        ecology: "生态",
      },
    };
  }

  function renderSiteOptions() {
    if (!siteSelectEl) return;
    if (geoSitesList.length === 0) {
      siteSelectEl.style.display = "none";
      return;
    }
    const c = globeCopy();
    const prevVal = siteSelectEl.value || "";
    siteSelectEl.style.display = "";
    siteSelectEl.innerHTML = [
      `<option value="">${c.flyTo(geoSitesList.length)}</option>`,
      `<option value="__overview__">${c.overview}</option>`,
      ...geoSitesList.map(
        (s) => `<option value="${s.id}">${s.name} (${s.lat.toFixed(1)}, ${s.lon.toFixed(1)})</option>`
      ),
    ].join("");
    if (prevVal) siteSelectEl.value = prevVal;
  }

  function applyPillLanguage() {
    if (!controlPill) return;
    const c = globeCopy();
    const titleEl = controlPill.querySelector(".cesium-pill-title");
    if (titleEl) titleEl.textContent = c.title;
    const btnOsm = controlPill.querySelector('[data-imagery="osm"]');
    if (btnOsm) {
      btnOsm.textContent = c.osm;
      btnOsm.title = c.osmTitle;
    }
    const btnOff = controlPill.querySelector('[data-imagery="offline"]');
    if (btnOff) {
      btnOff.textContent = c.offline;
      btnOff.title = c.offlineTitle;
    }
    const btnCut = controlPill.querySelector('[data-imagery="procedural"]');
    if (btnCut) {
      btnCut.textContent = c.cutaway;
      btnCut.title = c.cutawayTitle;
    }
    const btnSync = controlPill.querySelector('[data-nav-mode="sync"]');
    if (btnSync) {
      btnSync.textContent = c.sync;
      btnSync.title = c.syncTitle;
    }
    const btnFree = controlPill.querySelector('[data-nav-mode="free"]');
    if (btnFree) {
      btnFree.textContent = c.free;
      btnFree.title = c.freeTitle;
    }
    controlPill.querySelectorAll("[data-overlay-layer]").forEach((btn) => {
      const k = btn.dataset.overlayLayer;
      if (k && c.layers[k]) btn.textContent = c.layers[k];
    });
    renderSiteOptions();
  }

  const onLangChange = (evt) => {
    const next = evt?.detail?.lang;
    activeLang = next === "en" ? "en" : "zh";
    applyPillLanguage();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("ws:lang-change", onLangChange);
  }

  // Reference spherical snapshot from Three.js OrbitControls for smooth 1:1 camera lockstep
  let baseSphericalCaptured = false;
  let baseTheta = 0;
  let basePhi = Math.PI * 0.35;
  let baseRadius = 22;
  const _tmpOffset = new THREE.Vector3();
  const _tmpSpherical = new THREE.Spherical();

  // ================= 1. Procedural Three.js Cutaway / Fallback Globe =================
  const root = new THREE.Group();
  root.name = "backdrop_cesium_earth";
  root.position.set(0, centerY, 0);

  let earthTex = new THREE.CanvasTexture(paintProceduralEarthTexture(currentTheme));
  earthTex.colorSpace = THREE.SRGBColorSpace;
  earthTex.wrapS = THREE.RepeatWrapping;

  const crustGeo = new THREE.SphereGeometry(radius, 64, 48);
  const crustMat = new THREE.MeshStandardMaterial({
    map: earthTex,
    roughness: 0.72,
    metalness: 0.06,
    transparent: false,
    opacity: 1.0,
    depthWrite: true,
  });
  const crustMesh = new THREE.Mesh(crustGeo, crustMat);
  root.add(crustMesh);

  const graticuleGeo = new THREE.SphereGeometry(radius * 1.004, 24, 12);
  const graticuleMat = new THREE.MeshBasicMaterial({
    color: currentTheme === "dark" ? 0x4dbbd0 : 0x266575,
    wireframe: true,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
  });
  const graticuleMesh = new THREE.Mesh(graticuleGeo, graticuleMat);
  root.add(graticuleMesh);

  const atmoMat = new THREE.ShaderMaterial({
    uniforms: {
      uGlowColor: { value: new THREE.Color(currentTheme === "dark" ? "#3eb4c4" : "#6bb0c8") },
      uIntensity: { value: currentTheme === "dark" ? 0.65 : 0.45 },
    },
    vertexShader: `
      varying vec3 vNormal;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uGlowColor;
      uniform float uIntensity;
      varying vec3 vNormal;
      void main() {
        float rim = pow(0.65 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 2.8);
        gl_FragColor = vec4(uGlowColor, clamp(rim * uIntensity, 0.0, 0.72));
      }
    `,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const atmoGeo = new THREE.SphereGeometry(radius * 1.09, 48, 32);
  const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
  root.add(atmoMesh);

  // Inner mantle & core wireframe (shown during X-Ray on both Cesium & Procedural modes!)
  const mantleGeo = new THREE.IcosahedronGeometry(radius * 0.76, 2);
  const mantleMat = new THREE.MeshBasicMaterial({
    color: 0xd98a36,
    wireframe: true,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const mantleMesh = new THREE.Mesh(mantleGeo, mantleMat);
  root.add(mantleMesh);

  const coreGeo = new THREE.SphereGeometry(radius * 0.36, 24, 18);
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0xe66a2e,
    emissive: 0xd95826,
    emissiveIntensity: 0.75,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  root.add(coreMesh);

  function syncVisualModes() {
    const useCesium = cesiumReady && viewer && !viewer.isDestroyed() && imageryMode !== "procedural";
    if (cesiumContainer) {
      cesiumContainer.style.display = useCesium ? "block" : "none";
      cesiumContainer.classList.toggle("free-gis", useCesium && freeGisMode);
    }
    const hideThreeOverlay = Boolean(useCesium && freeGisMode);
    if (ctx.renderer?.domElement) {
      ctx.renderer.domElement.style.pointerEvents = hideThreeOverlay ? "none" : "auto";
      ctx.renderer.domElement.style.opacity = hideThreeOverlay ? "0" : "1";
    }
    if (ctx.mountEl) {
      for (const child of ctx.mountEl.children) {
        if (child === cesiumContainer || child === controlPill || child === ctx.renderer?.domElement) continue;
        if (child.style && child.style.zIndex === "2") {
          child.style.visibility = hideThreeOverlay ? "hidden" : "visible";
        }
      }
    }
    ctx.setTransparentCanvas?.(useCesium);

    // Show Three.js procedural outer shell ONLY in procedural/fallback mode
    crustMesh.visible = !useCesium;
    graticuleMesh.visible = !useCesium;
    atmoMesh.visible = !useCesium;

    if (useCesium && osmLayer) {
      osmLayer.show = imageryMode === "osm";
    }
    if (useCesium && offlineLayer) {
      offlineLayer.show = true;
    }

    applyXRayState();
    updatePillButtons();
  }

  function applyXRayState() {
    const useCesium = cesiumReady && viewer && !viewer.isDestroyed() && imageryMode !== "procedural";
    if (useCesium && viewer.scene?.globe) {
      const globe = viewer.scene.globe;
      globe.translucency.enabled = isXRay;
      globe.translucency.frontFaceAlpha = isXRay ? 0.35 : 1.0;
      globe.translucency.backFaceAlpha = isXRay ? 0.25 : 1.0;
      globe.depthTestAgainstTerrain = false;
    }

    if (isXRay) {
      crustMat.transparent = true;
      crustMat.opacity = 0.22;
      crustMat.depthWrite = false;
      graticuleMat.opacity = 0.34;
      mantleMat.opacity = useCesium ? 0.28 : 0.34;
      coreMat.opacity = useCesium ? 0.52 : 0.75;
    } else {
      crustMat.transparent = false;
      crustMat.opacity = 1.0;
      crustMat.depthWrite = true;
      graticuleMat.opacity = 0.14;
      mantleMat.opacity = 0.0;
      coreMat.opacity = 0.0;
    }
    crustMat.needsUpdate = true;
  }

  function dispatchGeoModeChanged(mode, isCity = false) {
    if (typeof window === "undefined") return;
    try {
      window.dispatchEvent(
        new CustomEvent("ws-geo-mode-changed", {
          detail: { mode, isCity: Boolean(isCity) },
        })
      );
    } catch {
      /* ignore */
    }
  }

  function computeScenePeakHeightM(sc) {
    if (!sc || typeof sc !== "object") return 0;
    const anchorElev = Number(sc?.anchor_geo?.elevation_m);
    const boundsH = Number(sc?.bounds_m?.height);
    let peak = Math.max(
      Number.isFinite(anchorElev) ? anchorElev : 0,
      Number.isFinite(boundsH) ? boundsH : 0
    );
    if (Array.isArray(sc.structures)) {
      for (const st of sc.structures) {
        const z0 = Number(st?.pos_enu?.[2]) || 0;
        const h = Number(st?.size_m?.[2]) || 0;
        if (z0 + h > peak) peak = z0 + h;
      }
    }
    return peak;
  }

  function resolveIsTacticalSkin() {
    return Boolean(
      isMinimalHud ||
      params.ui_skin === "tactical_crisis" ||
      document.documentElement?.dataset?.uiSkin === "tactical_crisis" ||
      document.body?.dataset?.uiSkin === "tactical_crisis"
    );
  }

  function applyAdaptiveAtmosphere(isTacticalOverride) {
    if (!viewer || viewer.isDestroyed() || !CesiumNS) return;
    const isTacticalSkin =
      typeof isTacticalOverride === "boolean" ? isTacticalOverride : resolveIsTacticalSkin();
    const effectivePeakM = Math.max(activeScenePeakHeightM, maxScenePeakHeightM >= 200 ? 200 : 0);

    if (viewer.scene.fog) {
      viewer.scene.fog.enabled = true;
      const baseDensity = isTacticalSkin ? 0.00018 : 0.00012;
      const baseMinBright = isTacticalSkin ? 0.08 : 0.15;
      if (effectivePeakM >= 200) {
        // Reduce atmospheric fog density when high-altitude landmarks (>=200m) are present
        // so tall distant structures retain crisp silhouette contrast without white-out haze.
        const t = Math.max(0, Math.min(1, (effectivePeakM - 200) / 600));
        const highDensity = isTacticalSkin
          ? 0.000068 + (0.000030 - 0.000068) * t
          : 0.000055 + (0.000024 - 0.000055) * t;
        viewer.scene.fog.density = Math.min(baseDensity, highDensity);
        viewer.scene.fog.minimumBrightness = isTacticalSkin ? 0.05 : 0.09;
      } else {
        viewer.scene.fog.density = baseDensity;
        viewer.scene.fog.minimumBrightness = baseMinBright;
      }
    }
    if (viewer.scene.skyAtmosphere) {
      const in2D = mapMode === "2d" || viewer.scene.mode === CesiumNS.SceneMode.SCENE2D;
      viewer.scene.skyAtmosphere.show = !in2D;
      if (effectivePeakM >= 200) {
        viewer.scene.skyAtmosphere.brightnessShift = isTacticalSkin ? -0.32 : (currentTheme === "dark" ? -0.14 : 0.02);
      }
    }
  }

  function applyCesiumTheme() {
    if (!viewer || viewer.isDestroyed() || !CesiumNS) return;
    const isTacticalSkin =
      isMinimalHud ||
      params.ui_skin === "tactical_crisis" ||
      document.documentElement?.dataset?.uiSkin === "tactical_crisis" ||
      document.body?.dataset?.uiSkin === "tactical_crisis";
    const bgHex = (currentTheme === "dark" || isTacticalSkin) ? "#11161F" : "#c8d7e2";
    viewer.scene.backgroundColor = CesiumNS.Color.fromCssColorString(bgHex);
    if (viewer.scene.globe) {
      viewer.scene.globe.baseColor = CesiumNS.Color.fromCssColorString(
        isTacticalSkin ? "#11161F" : currentTheme === "dark" ? "#10161e" : "#b8ccd8"
      );
    }
    applyAdaptiveAtmosphere(isTacticalSkin);
    if (offlineLayer) {
      if (isTacticalSkin) {
        offlineLayer.saturation = 0.36;
        offlineLayer.brightness = 0.68;
        offlineLayer.contrast = 1.18;
        offlineLayer.gamma = 0.92;
      } else {
        offlineLayer.saturation = 1.0;
        offlineLayer.brightness = 1.0;
        offlineLayer.contrast = 1.0;
        offlineLayer.gamma = 1.0;
      }
    }
    for (const ov of localOverlayEntries) {
      if (!ov.layer) continue;
      if (isTacticalSkin) {
        ov.layer.saturation = ov.grade.saturation;
        ov.layer.brightness = ov.grade.brightness;
        ov.layer.contrast = ov.grade.contrast;
        ov.layer.gamma = ov.grade.gamma;
      } else {
        ov.layer.saturation = 1.0;
        ov.layer.brightness = 1.0;
        ov.layer.contrast = 1.0;
        ov.layer.gamma = 1.0;
      }
    }
    if (osmLayer) {
      if (isTacticalSkin) {
        osmLayer.saturation = 0.42;
        osmLayer.brightness = 0.72;
        osmLayer.contrast = 1.12;
        osmLayer.gamma = 0.94;
      } else {
        osmLayer.saturation = 1.0;
        osmLayer.brightness = 1.0;
        osmLayer.contrast = 1.0;
        osmLayer.gamma = 1.0;
      }
    }
    if (viewer.scene.skyAtmosphere) {
      const in2D = mapMode === "2d" || viewer.scene.mode === CesiumNS.SceneMode.SCENE2D;
      viewer.scene.skyAtmosphere.show = !in2D;
      if (isTacticalSkin) {
        viewer.scene.skyAtmosphere.hueShift = -0.04;
        viewer.scene.skyAtmosphere.saturationShift = -0.45;
        viewer.scene.skyAtmosphere.brightnessShift = -0.28;
      } else {
        viewer.scene.skyAtmosphere.hueShift = 0.0;
        viewer.scene.skyAtmosphere.saturationShift = 0.0;
        viewer.scene.skyAtmosphere.brightnessShift = currentTheme === "dark" ? -0.1 : 0.12;
      }
    }
  }

  function syncGeoPins(nodes) {
    if (!viewer || viewer.isDestroyed() || !CesiumNS || !tacticalLayers) return;
    const list = Array.isArray(nodes) ? nodes : ctx.getSceneNodes?.() || [];
    const seenIds = new Set();
    const nodeById = new Map();
    const sites = [];

    for (const n of list) {
      const geo = n?.attrs?.geo || n?.visual_binding?.state_params?.geo;
      if (geo && Number.isFinite(Number(geo.lat)) && Number.isFinite(Number(geo.lon))) {
        seenIds.add(n.id);
        nodeById.set(n.id, n);
        sites.push({
          id: n.id,
          name: n.name || n.id,
          lat: Number(geo.lat),
          lon: Number(geo.lon),
          alt: Number(geo.alt_m) || 0,
          color: n.visual_binding?.color || "#2ec4b6",
          geo,
        });
      }
    }

    // Also include any static sites passed in backdrop_spec.params.sites not already in nodes
    if (Array.isArray(params.sites)) {
      for (const s of params.sites) {
        const sid = s?.id || s?.entity_id || s?.name;
        if (!sid || seenIds.has(sid)) continue;
        if (Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lon))) {
          seenIds.add(sid);
          sites.push({
            id: sid,
            name: s.name || sid,
            lat: Number(s.lat),
            lon: Number(s.lon),
            alt: Number(s.alt_m) || 0,
            color: s.color || "#2ec4b6",
            geo: s,
          });
        }
      }
    }

    const key = sites.map((s) => `${s.id}:${s.lat},${s.lon},${s.alt}`).join("|");
    if (key === geoPinsKey) return;
    geoPinsKey = key;
    geoSitesList = sites;

    tacticalLayers.syncSites(sites, nodeById);
    renderSiteOptions();
  }

  function isCoveredByLocalOverlay(lon, lat) {
    for (const ov of localOverlayEntries) {
      if (!ov.rect || ov.rect.length !== 4) continue;
      const [w, s, e, n] = ov.rect;
      if (lon >= w && lon <= e && lat >= s && lat <= n) {
        return true;
      }
    }
    return false;
  }

  function flyToGeoPreset(geoCam, durationOverride) {
    if (!geoCam || !Number.isFinite(Number(geoCam.lat)) || !Number.isFinite(Number(geoCam.lon))) {
      return false;
    }
    const lat = Number(geoCam.lat);
    const lon = Number(geoCam.lon);
    const heightM = Number.isFinite(Number(geoCam.height_m)) ? Number(geoCam.height_m) : 120000;
    const headingDeg = Number.isFinite(Number(geoCam.heading_deg)) ? Number(geoCam.heading_deg) : 0;
    const hasExplicitPitch = Number.isFinite(Number(geoCam.pitch_deg));
    const pitchDeg = hasExplicitPitch ? Number(geoCam.pitch_deg) : -65;
    const prefer3D = Boolean(geoCam.prefer_3d === true || (heightM < 25000 && hasExplicitPitch));
    const duration = Number.isFinite(Number(durationOverride))
      ? Number(durationOverride)
      : Number.isFinite(Number(geoCam.duration_s))
      ? Number(geoCam.duration_s)
      : 1.4;

    if (!cesiumReady || !viewer || viewer.isDestroyed() || !CesiumNS) {
      pendingGeoFly = {
        geoCam: {
          lat,
          lon,
          height_m: heightM,
          heading_deg: headingDeg,
          pitch_deg: pitchDeg,
          prefer_3d: prefer3D,
          duration_s: duration,
        },
        duration,
      };
      return true;
    }

    if (imageryMode === "procedural") {
      imageryMode = params.default_imagery === "offline" ? "offline" : "osm";
    }
    freeGisMode = true;
    syncVisualModes();

    // Auto-morph cleanly to 3D when a preset requests 3D or low-altitude pitched city framing
    const isCityTarget = Boolean(prefer3D || heightM < 35000);
    if (prefer3D && viewer.scene.mode !== CesiumNS.SceneMode.SCENE3D) {
      mapMode = "3d";
      viewer.scene.morphTo3D(0);
      if (viewer.scene.skyAtmosphere) {
        viewer.scene.skyAtmosphere.show = true;
      }
      tacticalLayers?.onSceneModeChanged?.("3d");
    }
    if (prefer3D || viewer.scene.mode === CesiumNS.SceneMode.SCENE3D) {
      dispatchGeoModeChanged(isCityTarget ? "city" : "3d", isCityTarget);
    } else {
      dispatchGeoModeChanged("2d", false);
    }

    viewer.camera.lookAtTransform(CesiumNS.Matrix4.IDENTITY);
    const in2D = viewer.scene.mode === CesiumNS.SceneMode.SCENE2D;
    let effectiveHeightM = heightM;
    if (in2D && imageryMode === "offline") {
      if (isCoveredByLocalOverlay(lon, lat)) {
        effectiveHeightM = Math.max(1500, heightM);
      } else {
        effectiveHeightM = Math.max(4500000, heightM);
      }
    }
    const flyOpts = {
      destination: CesiumNS.Cartesian3.fromDegrees(lon, lat, effectiveHeightM),
      duration: Math.max(0, duration),
      easingFunction: CesiumNS.EasingFunction?.CUBIC_IN_OUT,
      complete: () => {
        tacticalLayers?.runLabelDeclutterAndLod?.(true);
      },
    };
    if (!in2D) {
      flyOpts.orientation = {
        heading: CesiumNS.Math.toRadians(headingDeg),
        pitch: CesiumNS.Math.toRadians(pitchDeg),
        roll: 0,
      };
    }
    viewer.camera.flyTo(flyOpts);
    return true;
  }

  function focusGeoEntity(entityId) {
    if (!entityId || !cesiumReady || !viewer || viewer.isDestroyed() || !CesiumNS) return false;
    if (imageryMode === "procedural") return false;

    const target = tacticalLayers?.findGeoFocusTarget?.(entityId);
    if (!target) {
      const site = geoSitesList.find((s) => s.id === entityId);
      if (!site) return false;
      tacticalLayers?.setSelectedEntity?.(entityId);
      return flyToGeoPreset({ lat: site.lat, lon: site.lon, height_m: 32000, heading_deg: 0, pitch_deg: -55 }, 1.4);
    }

    tacticalLayers?.setSelectedEntity?.(entityId);
    return flyToGeoPreset(target, 1.4);
  }

  function flyToSite(siteId) {
    if (!viewer || viewer.isDestroyed() || !CesiumNS) return;
    viewer.camera.lookAtTransform(CesiumNS.Matrix4.IDENTITY);

    if (siteId === "__overview__") {
      freeGisMode = false;
      syncVisualModes();
      viewer.camera.flyTo({
        destination: CesiumNS.Cartesian3.fromDegrees(initLon, initLat, initHeight),
        orientation: { heading: 0, pitch: -CesiumNS.Math.PI_OVER_TWO, roll: 0 },
        duration: 1.2,
      });
      return;
    }

    focusGeoEntity(siteId);
  }

  function setLabelsVisible(visible) {
    labelsVisible = Boolean(visible);
    tacticalLayers?.setLabelsVisible?.(labelsVisible);
  }

  function setTilesets3DVisible(visible) {
    tilesets3DVisible = Boolean(visible);
    overlayState.buildings3d = tilesets3DVisible;
    for (const entry of tilesets3DEntries) {
      if (entry.tileset && !entry.tileset.isDestroyed?.()) {
        entry.tileset.show = tilesets3DVisible;
      }
    }
    updatePillButtons();
    return tilesets3DVisible;
  }

  function getTilesets3DInfo() {
    const loadedCount = tilesets3DEntries.filter((e) => e.loaded).length;
    return {
      visible: tilesets3DVisible,
      count: tilesets3DEntries.length,
      tilesetsLoadedCount: loadedCount,
      items: tilesets3DEntries.map((e) => ({
        id: e.id,
        label: e.label,
        url: e.url,
        bounds: e.bounds || null,
        loaded: Boolean(e.loaded),
        error: e.error || null,
      })),
    };
  }

  function setOverlayVisibility(layerKey, visible) {
    const show = Boolean(visible);
    if (layerKey === "buildings3d") {
      setTilesets3DVisible(show);
      tacticalLayers?.setOverlayVisibility?.("buildings3d", show);
      return true;
    }
    if (layerKey in overlayState) {
      overlayState[layerKey] = show;
    } else if (layerKey === "sites") {
      overlayState.landmarks = show;
    } else if (layerKey === "zones") {
      overlayState.security = show;
      overlayState.hazard = show;
      overlayState.ecology = show;
    }
    const ok = tacticalLayers?.setOverlayVisibility?.(layerKey, show) ?? false;
    updatePillButtons();
    return ok;
  }

  function setImageryMode(mode) {
    if (mode !== "offline" && mode !== "osm" && mode !== "procedural") {
      return false;
    }
    imageryMode = mode;
    if (imageryMode === "procedural") {
      freeGisMode = false;
    }
    syncVisualModes();
    return true;
  }

  function getImageryMode() {
    return imageryMode;
  }

  function setFreeGisMode(enabled) {
    const wantFree = Boolean(enabled);
    if (wantFree && imageryMode === "procedural" && cesiumReady) {
      imageryMode = params.default_imagery === "offline" ? "offline" : "osm";
    }
    freeGisMode = wantFree;
    if (!freeGisMode && viewer && !viewer.isDestroyed() && CesiumNS) {
      viewer.camera.lookAtTransform(CesiumNS.Matrix4.IDENTITY);
    }
    syncVisualModes();
    return freeGisMode;
  }

  function setMapMode(mode, opts = {}) {
    if (mode !== "2d" && mode !== "3d") return false;
    mapMode = mode;
    if (!cesiumReady || !viewer || viewer.isDestroyed() || !CesiumNS) {
      return true;
    }
    if (imageryMode === "procedural") {
      imageryMode = params.default_imagery === "offline" ? "offline" : "osm";
    }
    freeGisMode = true;
    syncVisualModes();

    viewer.camera.lookAtTransform(CesiumNS.Matrix4.IDENTITY);
    if (mode === "2d") {
      if (viewer.scene.mode !== CesiumNS.SceneMode.SCENE2D) {
        viewer.scene.morphTo2D(0);
      }
      if (viewer.scene.skyAtmosphere) {
        viewer.scene.skyAtmosphere.show = false;
      }
      viewer.camera.setView({
        destination: CesiumNS.Cartesian3.fromDegrees(init2dLon, init2dLat, init2dHeight),
      });
    } else {
      if (viewer.scene.mode !== CesiumNS.SceneMode.SCENE3D) {
        viewer.scene.morphTo3D(0);
      }
      if (viewer.scene.skyAtmosphere) {
        viewer.scene.skyAtmosphere.show = true;
      }
      if (opts?.animate !== false) {
        viewer.camera.flyTo({
          destination: CesiumNS.Cartesian3.fromDegrees(initLon, initLat, initHeight),
          orientation: {
            heading: 0,
            pitch: -CesiumNS.Math.PI_OVER_TWO,
            roll: 0,
          },
          duration: 0.9,
          easingFunction: CesiumNS.EasingFunction?.CUBIC_IN_OUT,
          complete: () => {
            tacticalLayers?.runLabelDeclutterAndLod?.(true);
          },
        });
      }
    }
    tacticalLayers?.onSceneModeChanged?.(mode);
    tacticalLayers?.runLabelDeclutterAndLod?.(true);
    applyAdaptiveAtmosphere();
    viewer.scene?.requestRender?.();
    if (opts?.dispatchMode !== false) {
      const isCity = mode === "3d" && opts?.isCity === true;
      dispatchGeoModeChanged(isCity ? "city" : mode, isCity);
    }
    return true;
  }

  function getMapMode() {
    return mapMode;
  }

  function updatePillButtons() {
    if (!controlPill) return;
    controlPill.querySelectorAll("[data-imagery]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.imagery === imageryMode);
    });
    controlPill.querySelectorAll("[data-nav-mode]").forEach((btn) => {
      const wantFree = btn.dataset.navMode === "free";
      btn.classList.toggle("active", wantFree === freeGisMode);
    });
    controlPill.querySelectorAll("[data-overlay-layer]").forEach((btn) => {
      const k = btn.dataset.overlayLayer;
      if (k in overlayState) {
        btn.classList.toggle("active", Boolean(overlayState[k]));
      }
    });
  }

  function buildControlPill() {
    if (isMinimalHud || !ctx.mountEl) return;
    injectControlStyles();
    controlPill = document.createElement("div");
    controlPill.className = "cesium-globe-pill";
    const showLayerBar = params.tactical_hud?.enabled === true;
    const layerBarHtml = showLayerBar
      ? `
      <div class="cesium-pill-row" role="group" aria-label="Tactical Overlays">
        <button type="button" class="cesium-layer-chip" data-overlay-layer="landmarks">Sites</button>
        <button type="button" class="cesium-layer-chip" data-overlay-layer="trajectories">Routes</button>
        <button type="button" class="cesium-layer-chip" data-overlay-layer="security">Security</button>
        <button type="button" class="cesium-layer-chip" data-overlay-layer="hazard">Hazard</button>
        <button type="button" class="cesium-layer-chip" data-overlay-layer="ecology">Ecology</button>
      </div>`
      : "";

    controlPill.innerHTML = `
      <div class="cesium-pill-header">
        <span class="cesium-pill-title">Globe Backdrop</span>
        <span class="cesium-pill-badge">Cesium 1.148</span>
      </div>
      <div class="cesium-pill-row">
        <div class="cesium-seg" role="group" aria-label="Globe Imagery">
          <button type="button" class="cesium-seg-btn" data-imagery="osm" title="OpenStreetMap Street Tiles">OSM</button>
          <button type="button" class="cesium-seg-btn" data-imagery="offline" title="Offline Built-In NASA NaturalEarthII">Offline</button>
          <button type="button" class="cesium-seg-btn" data-imagery="procedural" title="Procedural Cutaway Globe">Cutaway</button>
        </div>
      </div>
      <div class="cesium-pill-row">
        <div class="cesium-seg" role="group" aria-label="Globe Camera Mode">
          <button type="button" class="cesium-seg-btn" data-nav-mode="sync" title="Orbit 3D scene and globe in lockstep">Sync Orbit</button>
          <button type="button" class="cesium-seg-btn" data-nav-mode="free" title="Zoom directly into streets on Cesium globe">Free GIS</button>
        </div>
      </div>
      ${layerBarHtml}
      <select class="select-control cesium-site-select" data-globe-sites style="display:none" aria-label="Fly To Site"></select>
    `;

    siteSelectEl = controlPill.querySelector("[data-globe-sites]");
    controlPill.querySelectorAll("[data-imagery]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setImageryMode(btn.dataset.imagery);
      });
    });

    controlPill.querySelectorAll("[data-nav-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setFreeGisMode(btn.dataset.navMode === "free");
      });
    });

    controlPill.querySelectorAll("[data-overlay-layer]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.overlayLayer;
        if (key && key in overlayState) {
          setOverlayVisibility(key, !overlayState[key]);
        }
      });
    });

    siteSelectEl?.addEventListener("change", () => {
      const val = siteSelectEl.value;
      if (val) flyToSite(val);
    });

    ctx.mountEl.appendChild(controlPill);
    applyPillLanguage();
    updatePillButtons();
  }

  // ================= 2. Async Real CesiumJS 1.148.1 Initialization =================
  async function initCesiumViewer() {
    if (params.enable_cesium_js === false || !ctx.mountEl) return;

    try {
      const Cesium = await loadLocalCesium();
      if (disposed) return;
      CesiumNS = Cesium;

      if (typeof params.ion_token === "string" && params.ion_token.trim()) {
        Cesium.Ion.defaultAccessToken = params.ion_token.trim();
      } else {
        Cesium.Ion.defaultAccessToken = "";
      }

      injectControlStyles();
      cesiumContainer = document.createElement("div");
      cesiumContainer.className = "cesium-backdrop-layer";
      ctx.mountEl.insertBefore(cesiumContainer, ctx.mountEl.firstChild);

      const hiddenCredits = document.createElement("div");
      hiddenCredits.style.display = "none";

      viewer = new Cesium.Viewer(cesiumContainer, {
        baseLayer: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        infoBox: false,
        sceneModePicker: false,
        selectionIndicator: false,
        timeline: false,
        animation: false,
        navigationHelpButton: false,
        fullscreenButton: false,
        creditContainer: hiddenCredits,
        skyBox: false,
        skyAtmosphere: new Cesium.SkyAtmosphere(),
        mapMode2D: Cesium.MapMode2D.INFINITE_SCROLL,
        sceneMode: mapMode === "2d" ? Cesium.SceneMode.SCENE2D : Cesium.SceneMode.SCENE3D,
        contextOptions: {
          webgl: { alpha: false, antialias: true },
        },
      });

      if (disposed) {
        viewer.destroy();
        viewer = null;
        return;
      }

      // Layer 1: Guaranteed 100%-offline built-in NASA NaturalEarthII
      const neProvider = await Cesium.TileMapServiceImageryProvider.fromUrl(
        `${CESIUM_BASE}Assets/Textures/NaturalEarthII`
      );
      if (disposed || viewer.isDestroyed()) return;
      offlineLayer = viewer.imageryLayers.addImageryProvider(neProvider);

      // Layer 1b: Declarative local high-res satellite imagery overlays (XYZ pyramid or single-tile)
      const localOverlays = Array.isArray(params.local_imagery_overlays)
        ? params.local_imagery_overlays
        : [];
      for (const entry of localOverlays) {
        const rectArr = Array.isArray(entry?.rectangle) ? entry.rectangle : entry?.bounds;
        if (!entry?.url || !Array.isArray(rectArr) || rectArr.length !== 4) {
          continue;
        }
        const [w, s, e, n] = rectArr.map(Number);
        if (![w, s, e, n].every(Number.isFinite)) continue;
        try {
          const rect = Cesium.Rectangle.fromDegrees(w, s, e, n);
          let provider;
          if (entry.type === "xyz_tiles") {
            provider = new Cesium.UrlTemplateImageryProvider({
              url: entry.url,
              rectangle: rect,
              minimumLevel: Number.isFinite(Number(entry.minimum_level)) ? Number(entry.minimum_level) : 13,
              maximumLevel: Number.isFinite(Number(entry.maximum_level)) ? Number(entry.maximum_level) : 16,
              tilingScheme: new Cesium.WebMercatorTilingScheme(),
            });
          } else {
            provider =
              typeof Cesium.SingleTileImageryProvider.fromUrl === "function"
                ? await Cesium.SingleTileImageryProvider.fromUrl(entry.url, { rectangle: rect })
                : new Cesium.SingleTileImageryProvider({ url: entry.url, rectangle: rect });
          }
          if (disposed || viewer.isDestroyed()) return;
          const ovLayer = viewer.imageryLayers.addImageryProvider(provider);
          ovLayer.show = true;
          localOverlayEntries.push({
            id: entry.id || entry.url,
            label: entry.label || entry.id || "Local Overlay",
            type: entry.type || "single_tile",
            url: entry.url,
            rect: [w, s, e, n],
            grade: {
              saturation: Number.isFinite(Number(entry.saturation)) ? Number(entry.saturation) : 0.72,
              brightness: Number.isFinite(Number(entry.brightness)) ? Number(entry.brightness) : 0.88,
              contrast: Number.isFinite(Number(entry.contrast)) ? Number(entry.contrast) : 1.12,
              gamma: Number.isFinite(Number(entry.gamma)) ? Number(entry.gamma) : 0.98,
            },
            layer: ovLayer,
          });
        } catch (ovErr) {
          console.warn("[cesium_earth] Failed to load local imagery overlay:", entry.url, ovErr?.message || ovErr);
        }
      }

      // Optional Local Terrarium DEM 3D Terrain Provider (non-blocking, graceful Ellipsoid fallback)
      if (params.local_terrain_dem?.url) {
        loadLocalTerrariumTerrain(Cesium, params.local_terrain_dem)
          .then((terrainProvider) => {
            if (!terrainProvider || disposed || !viewer || viewer.isDestroyed()) return;
            viewer.terrainProvider = terrainProvider;
          })
          .catch((demErr) => {
            console.warn("[cesium_earth] Local DEM fallback to EllipsoidTerrainProvider:", demErr?.message || demErr);
          });
      }

      // Layer 2: Token-free OpenStreetMap street layer (errors silenced cleanly for offline use)
      try {
        const osmProvider = new Cesium.OpenStreetMapImageryProvider({
          url: "https://tile.openstreetmap.org/",
        });
        osmProvider.errorEvent.addEventListener(() => {
          /* keep silent in offline environments; NaturalEarthII remains underneath */
        });
        osmLayer = viewer.imageryLayers.addImageryProvider(osmProvider);
        osmLayer.show = imageryMode === "osm";
      } catch {
        osmLayer = null;
      }

      if (mapMode === "2d") {
        viewer.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(init2dLon, init2dLat, init2dHeight),
        });
      } else {
        viewer.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(initLon, initLat, initHeight),
          orientation: { heading: 0, pitch: -Cesium.Math.PI_OVER_TWO, roll: 0 },
        });
      }

      // Initialize isolated CustomDataSource layers (sitesDS, trajDS, zonesDS)
      tacticalLayers = createTacticalLayersController(Cesium, viewer, params, ctx);
      tacticalLayers.setLabelsVisible(labelsVisible);
      tacticalLayers.setBranchId?.(currentBranchId);
      for (const [k, v] of Object.entries(overlayState)) {
        tacticalLayers.setOverlayVisibility(k, v);
      }
      tacticalLayers.updateTime(currentT, currentElapsed);

      // Seamless in-world ENU 3D scene stages (anchored directly in WGS-84 world space)
      sceneStageLayer = createSceneStageLayer(Cesium, viewer, params, {
        ...ctx,
        onSelectScene: (sceneId) => {
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("ws-select-scene", { detail: { sceneId } }));
          }
        },
        onSceneCutout: (centerCart3, radiusM) => setCityCutout(centerCart3, radiusM),
      });
      if (pendingObserverId !== null) {
        sceneStageLayer.setObserver?.(pendingObserverId);
        tacticalLayers?.setObserver?.(pendingObserverId);
      }
      if (pendingScenes.length > 0) {
        sceneStageLayer.setScenes(pendingScenes);
      }
      if (pendingSceneFocus) {
        const pf = pendingSceneFocus;
        pendingSceneFocus = null;
        focusScene(pf.sceneId, pf.opts);
      }

      // Generic high-altitude spherical arc & atmospheric light-column overlay container
      orbitalEffectsDS = new Cesium.CustomDataSource("ws_orbital_effects");
      viewer.dataSources.add(orbitalEffectsDS);
      if (Array.isArray(pendingHighAltitudeArcs) && pendingHighAltitudeArcs.length > 0) {
        renderHighAltitudeArcs(pendingHighAltitudeArcs);
      }
      if (Array.isArray(pendingAtmosphericBeams) && pendingAtmosphericBeams.length > 0) {
        renderAtmosphericBeams(pendingAtmosphericBeams);
      }

      // Declarative 3D City Tilesets (loaded non-blocking with editorial graphite facade shader)
      const tilesetSpecs = Array.isArray(params.tilesets_3d) ? params.tilesets_3d : [];
      if (tilesetSpecs.length > 0 && Cesium.Cesium3DTileset?.fromUrl) {
        sharedBuildingShader = createEditorialBuildingShader(Cesium);
        if (sharedBuildingShader) {
          applyCutoutToShader(sharedBuildingShader);
        }
        for (const specItem of tilesetSpecs) {
          if (!specItem?.url) continue;
          const record = {
            id: specItem.id || specItem.url,
            label: specItem.label || specItem.id || "3D Tileset",
            url: specItem.url,
            bounds: specItem.bounds || null,
            tileset: null,
            loaded: false,
            error: null,
          };
          tilesets3DEntries.push(record);
          Cesium.Cesium3DTileset.fromUrl(specItem.url, {
            maximumScreenSpaceError: 4,
            skipLevelOfDetail: false,
          })
            .then((tileset) => {
              if (disposed || !viewer || viewer.isDestroyed()) {
                try {
                  tileset.destroy?.();
                } catch {
                  /* ignore */
                }
                return;
              }
              if (sharedBuildingShader) {
                try {
                  tileset.customShader = sharedBuildingShader;
                  applyCutoutToShader(tileset.customShader);
                } catch (shErr) {
                  console.warn("[cesium_earth] Failed to apply building CustomShader:", shErr?.message || shErr);
                }
              }
              tileset.show = tilesets3DVisible && specItem.enabled !== false;
              viewer.scene.primitives.add(tileset);
              record.tileset = tileset;
              record.loaded = true;
              viewer.scene?.requestRender?.();
            })
            .catch((tsErr) => {
              record.error = tsErr?.message || String(tsErr);
              console.warn("[cesium_earth] Failed to load 3D tileset:", specItem.url, record.error);
            });
        }
      }

      cesiumReady = true;
      applyCesiumTheme();
      if (!isMinimalHud) {
        buildControlPill();
      }
      syncGeoPins(ctx.getSceneNodes?.());
      syncVisualModes();

      if (pendingGeoFly) {
        const queued = pendingGeoFly;
        pendingGeoFly = null;
        flyToGeoPreset(queued.geoCam, queued.duration);
      }
    } catch (err) {
      // Graceful fallback to procedural Three.js globe with zero uncaught errors
      console.warn("[cesium_earth] Falling back to procedural Three.js globe:", err?.message || err);
      cesiumReady = false;
      ctx.setTransparentCanvas?.(false);
      crustMesh.visible = true;
      graticuleMesh.visible = true;
      atmoMesh.visible = true;
    }
  }

  initCesiumViewer();

  // ================= 3. Lifecycle SPI: setXRay / update / dispose =================
  function setXRay(enabled) {
    isXRay = Boolean(enabled);
    applyXRayState();
  }

  function update(dt, elapsedOrState, camera, controls, env) {
    if (disposed) return;

    // Correctly unpack env from scene_engine.update(dt, elapsed, camera, controls, env)
    // while keeping backwards compatibility if a caller passes (dt, state)
    const state =
      env && typeof env === "object"
        ? env
        : elapsedOrState && typeof elapsedOrState === "object"
        ? elapsedOrState
        : {};
    const liveCamera = camera || state.camera || ctx.camera;
    const liveControls = controls || state.controls || ctx.controls;
    const liveNodes = state.nodes || state.sceneNodes || null;
    const liveTheme = state.theme || null;
    const liveElapsed = Number.isFinite(Number(elapsedOrState))
      ? Number(elapsedOrState)
      : Number.isFinite(Number(state.elapsed))
      ? Number(state.elapsed)
      : currentElapsed + (Number(dt) || 0);
    const liveT = Number.isFinite(Number(state.t)) ? Number(state.t) : currentT;

    currentElapsed = liveElapsed;
    currentT = liveT;

    // Sync geo pins whenever nodes change
    if (cesiumReady && liveNodes) {
      syncGeoPins(liveNodes);
    }

    // Update time-driven trajectories and tactical crisis/ecology zones
    if (cesiumReady && tacticalLayers) {
      tacticalLayers.updateTime(currentT, currentElapsed);
    }

    // Lockstep camera sync in Sync Orbit mode
    const useCesium = cesiumReady && viewer && !viewer.isDestroyed() && imageryMode !== "procedural";
    if (useCesium && !freeGisMode && viewer.scene.mode === CesiumNS.SceneMode.SCENE3D && liveCamera && liveControls && CesiumNS) {
      _tmpOffset.copy(liveCamera.position).sub(liveControls.target);
      if (_tmpOffset.lengthSq() > 0.001) {
        _tmpSpherical.setFromVector3(_tmpOffset);
        if (!baseSphericalCaptured) {
          baseTheta = _tmpSpherical.theta;
          basePhi = _tmpSpherical.phi;
          baseRadius = Math.max(2.0, _tmpSpherical.radius);
          baseSphericalCaptured = true;
        }
        const dLon = THREE.MathUtils.radToDeg(_tmpSpherical.theta - baseTheta);
        const dLat = THREE.MathUtils.radToDeg(basePhi - _tmpSpherical.phi);
        const lon = ((initLon + dLon + 180) % 360 + 360) % 360 - 180;
        const lat = THREE.MathUtils.clamp(initLat + dLat, -82, 82);
        const height = THREE.MathUtils.clamp(initHeight * (_tmpSpherical.radius / baseRadius), 1800, 38000000);

        viewer.camera.setView({
          destination: CesiumNS.Cartesian3.fromDegrees(lon, lat, height),
          orientation: {
            heading: 0,
            pitch: -CesiumNS.Math.PI_OVER_TWO,
            roll: 0,
          },
        });
      }
    }

    // Procedural fallback gentle rotation & mantle motion
    if (!useCesium && params.auto_rotate !== false) {
      root.rotation.y += dt * 0.025;
    }
    if (isXRay) {
      mantleMesh.rotation.y -= dt * 0.08;
    }

    // Theme adaptation
    if (liveTheme && liveTheme !== currentTheme) {
      currentTheme = liveTheme;
      applyCesiumTheme();
      const nextTex = new THREE.CanvasTexture(paintProceduralEarthTexture(currentTheme));
      nextTex.colorSpace = THREE.SRGBColorSpace;
      nextTex.wrapS = THREE.RepeatWrapping;
      earthTex.dispose();
      earthTex = nextTex;
      crustMat.map = earthTex;
      crustMat.needsUpdate = true;
      graticuleMat.color.setHex(currentTheme === "dark" ? 0x4dbbd0 : 0x266575);
      atmoMat.uniforms.uGlowColor.value.set(currentTheme === "dark" ? "#3eb4c4" : "#6bb0c8");
      atmoMat.uniforms.uIntensity.value = currentTheme === "dark" ? 0.65 : 0.45;
    }
  }

  function dispose() {
    disposed = true;
    cesiumReady = false;
    pendingGeoFly = null;
    if (cancelPendingFocusMorph) {
      cancelPendingFocusMorph();
      cancelPendingFocusMorph = null;
    }
    sharedBuildingShader = null;
    cityCutoutState = { center: null, radiusM: 0 };
    pendingObserverId = null;
    activeSceneId = null;
    activeScenePeakHeightM = 0;
    maxScenePeakHeightM = 0;
    pendingHighAltitudeArcs = null;
    pendingAtmosphericBeams = null;
    if (typeof window !== "undefined") {
      window.removeEventListener("ws:lang-change", onLangChange);
    }

    if (sceneStageLayer) {
      try {
        sceneStageLayer.dispose();
      } catch {
        /* ignore scene stage layer dispose errors */
      }
      sceneStageLayer = null;
    }
    if (orbitalEffectsDS && viewer && !viewer.isDestroyed()) {
      try {
        viewer.dataSources.remove(orbitalEffectsDS, true);
      } catch {
        /* ignore orbital effects dispose errors */
      }
    }
    orbitalEffectsDS = null;
    if (tacticalLayers) {
      try {
        tacticalLayers.dispose();
      } catch {
        /* ignore tactical layer dispose errors */
      }
      tacticalLayers = null;
    }

    if (typeof window !== "undefined" && window.__cesiumBackdrop === backdropHandle) {
      try {
        delete window.__cesiumBackdrop;
      } catch {
        window.__cesiumBackdrop = null;
      }
    }
    tilesets3DEntries.length = 0;
    localOverlayEntries.length = 0;

    if (viewer) {
      try {
        if (!viewer.isDestroyed()) viewer.destroy();
      } catch {
        /* ignore viewer destroy errors */
      }
      viewer = null;
    }
    if (cesiumContainer && cesiumContainer.parentNode) {
      cesiumContainer.parentNode.removeChild(cesiumContainer);
      cesiumContainer = null;
    }
    if (controlPill && controlPill.parentNode) {
      controlPill.parentNode.removeChild(controlPill);
      controlPill = null;
    }
    if (ctx.renderer?.domElement) {
      ctx.renderer.domElement.style.pointerEvents = "";
    }
    ctx.setTransparentCanvas?.(false);

    crustGeo.dispose();
    crustMat.dispose();
    earthTex.dispose();
    graticuleGeo.dispose();
    graticuleMat.dispose();
    atmoGeo.dispose();
    atmoMat.dispose();
    mantleGeo.dispose();
    mantleMat.dispose();
    coreGeo.dispose();
    coreMat.dispose();
  }

  function setBranchId(branchId) {
    currentBranchId = String(branchId || "main");
    tacticalLayers?.setBranchId?.(currentBranchId);
    viewer?.scene?.requestRender?.();
  }

  function setScenes(scenesList) {
    pendingScenes = Array.isArray(scenesList) ? scenesList : [];
    let nextMaxPeak = 0;
    let nextActivePeak = 0;
    for (const sc of pendingScenes) {
      const peak = computeScenePeakHeightM(sc);
      if (peak > nextMaxPeak) nextMaxPeak = peak;
      if (activeSceneId && String(sc?.scene_id || "") === String(activeSceneId)) {
        nextActivePeak = peak;
      }
    }
    maxScenePeakHeightM = nextMaxPeak;
    if (activeSceneId) {
      activeScenePeakHeightM = nextActivePeak;
    }
    sceneStageLayer?.setScenes?.(pendingScenes);
    applyAdaptiveAtmosphere();
  }

  function setObserver(observerId) {
    const normalized =
      observerId === undefined || observerId === null
        ? null
        : String(observerId).trim() || null;
    pendingObserverId = normalized;
    sceneStageLayer?.setObserver?.(normalized);
    tacticalLayers?.setObserver?.(normalized);
    viewer?.scene?.requestRender?.();
  }

  function setObserverPerspective(mode, meta = null) {
    const resolvedId =
      (meta && typeof meta === "object" && (meta.id || meta.observer_id)) ||
      (typeof mode === "string" && mode.trim() ? mode.trim() : null);
    setObserver(resolvedId);
  }

  function parseEffectColor(css, alpha = 0.85, fallback = "#7DD3FC") {
    if (!CesiumNS) return null;
    try {
      return CesiumNS.Color.fromCssColorString(css || fallback).withAlpha(alpha);
    } catch {
      return CesiumNS.Color.fromCssColorString(fallback).withAlpha(alpha);
    }
  }

  function removeOrbitalEntitiesByPrefix(prefix) {
    if (!orbitalEffectsDS) return;
    const toRemove = [];
    for (const ent of orbitalEffectsDS.entities.values) {
      if (String(ent?.id || "").startsWith(prefix)) {
        toRemove.push(ent);
      }
    }
    for (const ent of toRemove) {
      orbitalEffectsDS.entities.remove(ent);
    }
  }

  function renderHighAltitudeArcs(arcs) {
    if (!orbitalEffectsDS || !CesiumNS) return;
    removeOrbitalEntitiesByPrefix("ws_high_arc_");
    const list = Array.isArray(arcs) ? arcs : [];
    list.forEach((arc, idx) => {
      const fromLat = Number(arc?.from?.lat);
      const fromLon = Number(arc?.from?.lon);
      const toLat = Number(arc?.to?.lat);
      const toLon = Number(arc?.to?.lon);
      if (![fromLat, fromLon, toLat, toLon].every(Number.isFinite)) return;
      const fromAlt = Number.isFinite(Number(arc?.from?.alt_m)) ? Number(arc.from.alt_m) : 0;
      const toAlt = Number.isFinite(Number(arc?.to?.alt_m)) ? Number(arc.to.alt_m) : 0;
      const apexM = Number.isFinite(Number(arc?.apex_m)) ? Math.max(200, Number(arc.apex_m)) : 180000;
      const steps = Math.max(12, Math.min(96, Number(arc?.segments) || 40));

      const startCarto = CesiumNS.Cartographic.fromDegrees(fromLon, fromLat);
      const endCarto = CesiumNS.Cartographic.fromDegrees(toLon, toLat);
      const geodesic = new CesiumNS.EllipsoidGeodesic(startCarto, endCarto);
      const positions = [];
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const pt = geodesic.interpolateUsingFraction(u);
        const baseAlt = fromAlt + (toAlt - fromAlt) * u;
        const loft = 4 * u * (1 - u) * apexM;
        positions.push(CesiumNS.Cartesian3.fromRadians(pt.longitude, pt.latitude, baseAlt + loft));
      }
      const arcId = `ws_high_arc_${arc?.id || idx}`;
      const col = parseEffectColor(arc?.color, Number.isFinite(Number(arc?.alpha)) ? Number(arc.alpha) : 0.88, "#7DD3FC");
      const width = Number.isFinite(Number(arc?.width)) ? Number(arc.width) : 3.2;
      const glowPower = Number.isFinite(Number(arc?.glow_power)) ? Number(arc.glow_power) : 0.24;
      orbitalEffectsDS.entities.add({
        id: arcId,
        name: arc?.label || arc?.id || `High-Altitude Arc ${idx + 1}`,
        polyline: {
          positions,
          width,
          material: new CesiumNS.PolylineGlowMaterialProperty({
            glowPower,
            color: col,
          }),
          arcType: CesiumNS.ArcType.NONE,
        },
      });
    });
    viewer?.scene?.requestRender?.();
  }

  function renderAtmosphericBeams(beams) {
    if (!orbitalEffectsDS || !CesiumNS) return;
    removeOrbitalEntitiesByPrefix("ws_atmo_beam_");
    const list = Array.isArray(beams) ? beams : [];
    list.forEach((beam, idx) => {
      const lat = Number(beam?.lat);
      const lon = Number(beam?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      const baseAlt = Number.isFinite(Number(beam?.base_alt_m)) ? Number(beam.base_alt_m) : 0;
      const topAlt = Number.isFinite(Number(beam?.top_alt_m)) ? Math.max(baseAlt + 50, Number(beam.top_alt_m)) : baseAlt + 12000;
      const lengthM = Math.max(50, topAlt - baseAlt);
      const radiusM = Number.isFinite(Number(beam?.radius_m)) ? Math.max(4, Number(beam.radius_m)) : 120;
      const alpha = Number.isFinite(Number(beam?.alpha)) ? Math.max(0.05, Math.min(0.95, Number(beam.alpha))) : 0.36;
      const col = parseEffectColor(beam?.color, alpha, "#C084FC");
      const coreCol = parseEffectColor(beam?.core_color || beam?.color, Math.min(0.92, alpha + 0.35), "#F5D0FE");
      const beamId = `ws_atmo_beam_${beam?.id || idx}`;
      const centerPos = CesiumNS.Cartesian3.fromDegrees(lon, lat, baseAlt + lengthM * 0.5);

      orbitalEffectsDS.entities.add({
        id: beamId,
        name: beam?.label || beam?.id || `Atmospheric Beam ${idx + 1}`,
        position: centerPos,
        cylinder: {
          length: lengthM,
          topRadius: radiusM * 0.65,
          bottomRadius: radiusM,
          material: col,
          outline: false,
        },
      });
      orbitalEffectsDS.entities.add({
        id: `${beamId}_core`,
        position: centerPos,
        cylinder: {
          length: lengthM,
          topRadius: Math.max(1.5, radiusM * 0.22),
          bottomRadius: Math.max(2.0, radiusM * 0.30),
          material: coreCol,
          outline: false,
        },
      });
    });
    viewer?.scene?.requestRender?.();
  }

  function setHighAltitudeArcs(arcs) {
    pendingHighAltitudeArcs = Array.isArray(arcs) ? arcs : [];
    if (orbitalEffectsDS && CesiumNS) {
      renderHighAltitudeArcs(pendingHighAltitudeArcs);
    }
    return pendingHighAltitudeArcs.length;
  }

  function setAtmosphericBeams(beams) {
    pendingAtmosphericBeams = Array.isArray(beams) ? beams : [];
    if (orbitalEffectsDS && CesiumNS) {
      renderAtmosphericBeams(pendingAtmosphericBeams);
    }
    return pendingAtmosphericBeams.length;
  }

  function clearHighAltitudeEffects() {
    pendingHighAltitudeArcs = [];
    pendingAtmosphericBeams = [];
    if (orbitalEffectsDS) {
      orbitalEffectsDS.entities.removeAll();
      viewer?.scene?.requestRender?.();
    }
  }

  function applyCutoutToShader(shader) {
    if (!shader || typeof shader.setUniform !== "function" || !CesiumNS) return;
    const r = Number(cityCutoutState.radiusM) || 0;
    const c = cityCutoutState.center;
    try {
      if (c && r > 0.5) {
        shader.setUniform(
          "uCutoutCenterWC",
          new CesiumNS.Cartesian3(Number(c.x) || 0, Number(c.y) || 0, Number(c.z) || 0)
        );
        shader.setUniform("uCutoutRadiusM", r);
      } else {
        shader.setUniform("uCutoutCenterWC", new CesiumNS.Cartesian3(0, 0, 0));
        shader.setUniform("uCutoutRadiusM", 0.0);
      }
    } catch {
      /* ignore cutout uniform update errors */
    }
  }

  function setCityCutout(centerCart3, radiusM = 0) {
    const r = Number.isFinite(Number(radiusM)) ? Math.max(0, Number(radiusM)) : 0;
    const hasCenter =
      centerCart3 &&
      Number.isFinite(Number(centerCart3.x)) &&
      Number.isFinite(Number(centerCart3.y)) &&
      Number.isFinite(Number(centerCart3.z));
    cityCutoutState =
      hasCenter && r > 0.5
        ? {
            center: CesiumNS
              ? new CesiumNS.Cartesian3(Number(centerCart3.x), Number(centerCart3.y), Number(centerCart3.z))
              : { x: Number(centerCart3.x), y: Number(centerCart3.y), z: Number(centerCart3.z) },
            radiusM: r,
          }
        : { center: null, radiusM: 0 };

    const visited = new Set();
    if (sharedBuildingShader) {
      applyCutoutToShader(sharedBuildingShader);
      visited.add(sharedBuildingShader);
    }
    for (const entry of tilesets3DEntries) {
      const sh = entry.tileset?.customShader;
      if (sh && !visited.has(sh)) {
        applyCutoutToShader(sh);
        visited.add(sh);
      }
    }
    viewer?.scene?.requestRender?.();
  }

  function focusScene(sceneId, opts = {}) {
    if (!sceneStageLayer) {
      pendingSceneFocus = { sceneId, opts };
      return false;
    }
    if (cancelPendingFocusMorph) {
      cancelPendingFocusMorph();
      cancelPendingFocusMorph = null;
    }

    const beatIndex = Number.isFinite(Number(opts.beatIndex)) ? Number(opts.beatIndex) : 0;
    const maxFloor = opts.maxFloor !== undefined ? opts.maxFloor : null;

    if (!sceneId) {
      activeSceneId = null;
      activeScenePeakHeightM = 0;
      sceneStageLayer.setActiveScene(null, { beatIndex: 0, maxFloor: null });
      setCityCutout(null, 0);
      applyAdaptiveAtmosphere();
      viewer?.scene?.requestRender?.();
      return true;
    }

    activeSceneId = String(sceneId);
    const matchedScene = pendingScenes.find((s) => String(s?.scene_id || "") === activeSceneId) || null;
    activeScenePeakHeightM = computeScenePeakHeightM(matchedScene);
    applyAdaptiveAtmosphere();

    const runSceneFocus = () => {
      if (disposed || !sceneStageLayer || !viewer || viewer.isDestroyed()) return;
      sceneStageLayer.setActiveScene(sceneId, { beatIndex, maxFloor });
      if (opts.fly !== false) {
        sceneStageLayer.flyToScene(sceneId, opts.beatIndex ?? null);
      }
      dispatchGeoModeChanged("city", true);
      applyAdaptiveAtmosphere();
      viewer.scene?.requestRender?.();
    };

    const in2D =
      mapMode === "2d" ||
      Boolean(viewer && !viewer.isDestroyed() && CesiumNS && viewer.scene.mode === CesiumNS.SceneMode.SCENE2D);

    if (in2D && viewer && !viewer.isDestroyed()) {
      let settled = false;
      let fallbackTimer = null;
      let removeMorphListener = null;
      let rafId = null;

      const cleanup = () => {
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        if (rafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (typeof removeMorphListener === "function") {
          try {
            removeMorphListener();
          } catch {
            /* ignore */
          }
          removeMorphListener = null;
        }
      };

      const finishMorph = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (cancelPendingFocusMorph === cancelThis) {
          cancelPendingFocusMorph = null;
        }
        runSceneFocus();
      };

      const cancelThis = () => {
        settled = true;
        cleanup();
      };
      cancelPendingFocusMorph = cancelThis;

      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        finishMorph();
      }, 180);

      setMapMode("3d", { animate: false, isCity: true });
      viewer.scene?.requestRender?.();
      return true;
    }

    runSceneFocus();
    return true;
  }

  function setSceneBeat(sceneId, beatIndex, { fly = true } = {}) {
    if (!sceneStageLayer) return null;
    const beat = sceneStageLayer.setSceneBeat(sceneId, beatIndex);
    if (fly && beat) {
      sceneStageLayer.flyToScene(sceneId, beatIndex);
    }
    return beat;
  }

  function setSceneMaxFloor(sceneId, floor) {
    sceneStageLayer?.setSceneMaxFloor?.(sceneId, floor);
  }

  const backdropHandle = {
    object3D: root,
    update,
    setXRay,
    setBranchId,
    setObserver,
    setObserverPerspective,
    setScenes,
    focusScene,
    setSceneBeat,
    setSceneMaxFloor,
    setHighAltitudeArcs,
    setAtmosphericBeams,
    clearHighAltitudeEffects,
    setLabelsVisible,
    setOverlayVisibility,
    setLayerVisibility: setOverlayVisibility,
    setImageryMode,
    getImageryMode,
    setFreeGisMode,
    setMapMode,
    getMapMode,
    setTilesets3DVisible,
    getTilesets3DInfo,
    get tilesetsLoadedCount() {
      return tilesets3DEntries.filter((e) => e.loaded).length;
    },
    flyToGeoPreset,
    focusGeoEntity,
    dispose,
  };

  if (typeof window !== "undefined") {
    window.__cesiumBackdrop = backdropHandle;
  }

  return backdropHandle;
}
