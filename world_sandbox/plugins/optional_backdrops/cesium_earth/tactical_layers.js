/**
 * WorldSandbox V3 — Cesium Earth Tactical Layers Controller
 * Manages three isolated CustomDataSources (sitesDS, trajDS, zonesDS),
 * altitude-tiered landmark LOD + clustering + screen-space label declutter,
 * ScreenSpaceEventHandler picking, 3D geodesic trajectories with glow trails & moving beacons,
 * and crisis zones + pole-safe spherical angular-distance ecological wave shader.
 */

import {
  EARTH_MEAN_RADIUS_M,
  clamp,
  buildTrajectorySegments,
  sampleTrajectoryAtTime,
  evalZoneRadius,
  resolveLandmarkTier,
} from "./geo_math.js";

const DEFAULT_LOD_TIERS = {
  "1": { max_height_m: 40000000, min_height_m: 0, pixel_size: 7 },
  "2": { max_height_m: 2400000, min_height_m: 0, pixel_size: 5.5 },
  "3": { max_height_m: 160000, min_height_m: 0, pixel_size: 4.5 },
};

const GLOBAL_WAVE_THRESHOLD_M = 3500000; // 3,500 km seamless handoff to spherical angular-distance shell
const ORBITAL_BEACON_MERGE_HEIGHT_M = 3500000; // 3,500 km threshold for beacon overlap suppression
const CITY_SCALE_HIDE_HEIGHT_M = 35000;       // Suppress ALL trajectories & huge zones (>30km) below 35km in 3D
const CITY_SCALE_RESTORE_HEIGHT_M = 40000;    // Restore threshold >= 40km in 3D or anytime in 2D
const HUGE_ZONE_RADIUS_M = 30000;
const LABEL_COLLISION_PAD_PX = 8; // Strict >= 8px screen-space padding between any two labels

// Museum-grade dark editorial cartography palette (NYT Graphics / Bloomberg / Mapbox Monochrome Dark)
const EDITORIAL_LABEL_BG = "rgba(14, 15, 18, 0.86)";
const EDITORIAL_LABEL_OUTLINE = "rgba(14, 15, 18, 0.94)";
const EDITORIAL_TEXT_PRIMARY = "#ECEEF0";
const EDITORIAL_TEXT_BEACON = "#E5DFD3";

const EDITORIAL_TRAJ_PALETTE = [
  "#D8D0C0", // warm bone
  "#C86D82", // dusty rose
  "#C95443", // muted vermilion
  "#7C9BB5", // muted slate-blue
  "#C29B61", // dusty ochre
  "#A8B0BA", // warm silver
  "#8FA39A", // muted sage-slate
  "#8D9BAA", // cool pewter
  "#9B9488", // warm stone
];

const EDITORIAL_ZONE_STYLES = {
  blockade: { fill: "#6E8CA8", edge: "#9BB3C9", fillAlpha: 0.14, edgeAlpha: 0.55 },
  blackout: { fill: "#B88B4A", edge: "#D4B07A", fillAlpha: 0.16, edgeAlpha: 0.58 },
  search_grid: { fill: "#B85648", edge: "#D17D70", fillAlpha: 0.12, edgeAlpha: 0.52 },
  chlorine_plume: { fill: "#8A9E5B", edge: "#AEBE86", fillAlpha: 0.20, edgeAlpha: 0.62 },
  ecological_wave: { fill: "#C86D82", edge: "#E091A3", fillAlpha: 0.26, edgeAlpha: 0.60 },
};

function toEditorialPinColor(Cesium, rawCss, tier) {
  try {
    const c = Cesium.Color.fromCssColorString(rawCss || "#A8B0BA");
    // Desaturate vivid neon colors toward neutral editorial slate/bone
    const luma = 0.299 * c.red + 0.587 * c.green + 0.114 * c.blue;
    const desatFactor = tier === "1" ? 0.42 : 0.34;
    const r = luma + (c.red - luma) * desatFactor;
    const g = luma + (c.green - luma) * desatFactor;
    const b = luma + (c.blue - luma) * desatFactor;
    const target = tier === "1" ? { r: 0.85, g: 0.82, b: 0.76 } : { r: 0.68, g: 0.72, b: 0.76 };
    const mix = tier === "1" ? 0.55 : 0.45;
    return new Cesium.Color(
      r * (1 - mix) + target.r * mix,
      g * (1 - mix) + target.g * mix,
      b * (1 - mix) + target.b * mix,
      1.0
    );
  } catch {
    return Cesium.Color.fromCssColorString(tier === "1" ? "#D8D0C0" : "#A8B0BA");
  }
}

/**
 * Produce a crisp, human-grade cartographic map label from raw database entity names.
 * Strips parenthetical aliases (...) / （...） and trims verbose administrative/descriptive suffixes
 * while preserving the full raw name on entity metadata for dossier inspection.
 */
export function formatShortMapLabel(rawName, tier = "3") {
  const original = String(rawName || "").trim();
  if (!original) return "";

  // 1. Strip all full-width and ASCII parenthetical aliases iteratively
  let s = original;
  let prev = "";
  while (s !== prev) {
    prev = s;
    s = s.replace(/（[^（）]*）/g, "").replace(/\([^()]*\)/g, "");
  }
  s = s.replace(/\s+/g, " ").trim();

  // 2. Handle middle-dot qualified names (keep primary hub name for Tier 1, facility name otherwise)
  if (s.includes("·")) {
    const parts = s.split("·").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      if (String(tier) === "1") {
        s = parts[0];
      } else if (/^[一-鿿]{2,3}$/.test(parts[0])) {
        s = parts[1];
      }
    }
  }

  // 3. Trim verbose administrative & geographic suffixes generically
  s = s
    .replace(/《[^》]+》线/g, "")
    .replace(/市[一-鿿]{1,3}区$/, "")
    .replace(/特区$/, "")
    .replace(/无人区$/, "")
    .replace(/州[一-鿿]{1,6}农场$/, "")
    .replace(/水体隔离区$/, "")
    .replace(/工业园区路边人行天桥$/, "人行天桥")
    .replace(/省际高速公路及[一-鿿]+封锁线$/, "封锁线")
    .replace(/北面贫民窟$/, "贫民窟")
    .replace(/特大垃圾填埋场$/, "垃圾填埋场")
    .replace(/航母战斗群驻地$/, "航母群")
    .replace(/国际机场$/, "机场")
    .replace(/美军基地$/, "基地")
    .replace(/空军基地$/, "基地")
    .replace(/\s*军事基地$/, "")
    .replace(/([一-鿿]{2,})市$/, "$1")
    .replace(/^([一-鿿]{2,3})区$/, "$1")
    .replace(/驻([一-鿿]{2,3})领事馆$/, "驻$1领馆")
    .replace(/([0-9]+号)民居$/, "$1")
    .replace(/贫民窟高压氯气封锁区$/, "氯气封锁区")
    .replace(/生态扩散波$/, "生态波")
    .replace(/\s*\d[\d,]*\s*km²\s*/g, "")
    .trim();

  return s || original;
}

function createClusterBadgeDataUrl(count) {
  const size = count >= 20 ? 32 : count >= 10 ? 28 : 24;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 2;

  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = "rgba(14, 15, 18, 0.88)";
  g.fill();
  g.lineWidth = 1.0;
  g.strokeStyle = "rgba(216, 208, 192, 0.52)";
  g.stroke();

  g.fillStyle = "#ECEEF0";
  g.font = `600 ${count >= 100 ? 10 : 11}px "Inter", "Noto Sans SC", "Segoe UI", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(String(count), cx, cy + 0.5);
  return canvas.toDataURL();
}

function createSphericalWaveMaterial(Cesium, fillCss, edgeCss) {
  const fillCol = Cesium.Color.fromCssColorString(fillCss || "#C86D82");
  const edgeCol = Cesium.Color.fromCssColorString(edgeCss || "#E091A3");

  return new Cesium.Material({
    fabric: {
      type: "SphericalEcologicalWave",
      uniforms: {
        u_epicenterDir: new Cesium.Cartesian3(0, 0, 1),
        u_waveAngle: 0.55,
        u_time: 0.0,
        u_fillColor: fillCol.withAlpha(0.24),
        u_edgeColor: edgeCol.withAlpha(0.55),
        u_opacity: 1.0,
      },
      source: `
        uniform vec3 u_epicenterDir;
        uniform float u_waveAngle;
        uniform float u_time;
        uniform vec4 u_fillColor;
        uniform vec4 u_edgeColor;
        uniform float u_opacity;

        czm_material czm_getMaterial(czm_materialInput materialInput) {
          czm_material material = czm_getDefaultMaterial(materialInput);
          vec3 worldPos = (czm_inverseView * vec4(-materialInput.positionToEyeEC, 1.0)).xyz;
          vec3 unitDir = normalize(worldPos);
          float cosA = clamp(dot(unitDir, normalize(u_epicenterDir)), -1.0, 1.0);
          float angDist = acos(cosA);

          float maxA = clamp(u_waveAngle, 0.0, 3.14159265);
          float edgeWidth = max(0.022, min(0.085, maxA * 0.06));
          float inside = 1.0 - smoothstep(maxA - edgeWidth * 0.5, maxA + edgeWidth * 0.5, angDist);

          // Luminous expanding front band (fades softly when fully global near PI)
          float frontFade = 1.0 - smoothstep(2.98, 3.14159265, maxA);
          float frontBand = exp(-pow((angDist - maxA) / (edgeWidth * 0.48), 2.0)) * frontFade;

          // Subtle concentric organic pulse rings behind the wavefront
          float ripple = 0.5 + 0.5 * sin(angDist * 28.0 - u_time * 2.2);
          float interiorFill = inside * (0.78 + 0.22 * ripple);

          vec3 col = mix(u_fillColor.rgb, u_edgeColor.rgb, clamp(frontBand * 0.95, 0.0, 1.0));
          float alpha = clamp((interiorFill * u_fillColor.a + frontBand * u_edgeColor.a * 0.82) * u_opacity, 0.0, 0.56);

          material.diffuse = col;
          material.emission = col * (0.16 + frontBand * 0.42);
          material.alpha = alpha;
          return material;
        }
      `,
    },
    translucent: true,
  });
}

export function createTacticalLayersController(Cesium, viewer, params, ctx) {
  const lodCfg = params?.landmark_lod || {};
  const lodTiers = {
    "1": { ...DEFAULT_LOD_TIERS["1"], ...(lodCfg.tiers?.["1"] || {}) },
    "2": { ...DEFAULT_LOD_TIERS["2"], ...(lodCfg.tiers?.["2"] || {}) },
    "3": { ...DEFAULT_LOD_TIERS["3"], ...(lodCfg.tiers?.["3"] || {}) },
  };
  const clusterDisableBelowM = Number.isFinite(Number(lodCfg.cluster_disable_below_m))
    ? Number(lodCfg.cluster_disable_below_m)
    : 38000;
  const clusterPixelRange = Number.isFinite(Number(lodCfg.cluster_pixel_range))
    ? Number(lodCfg.cluster_pixel_range)
    : 42;
  const labelDeclutterEnabled = lodCfg.label_declutter !== false;

  const defaultLayers = params?.tactical_hud?.default_layers || {};
  const layerVisibility = {
    landmarks: defaultLayers.landmarks !== false,
    trajectories: defaultLayers.trajectories !== false,
    security: defaultLayers.security !== false,
    hazard: defaultLayers.hazard !== false,
    ecology: defaultLayers.ecology !== false,
    buildings3d: defaultLayers.buildings3d !== false,
  };

  let labelsVisible = true;
  let currentT = 0;
  let currentBranchId = "main";
  let currentElapsed = 0;
  let selectedEntityId = null;
  let isCityScale3D = false;
  let disposed = false;

  // 3 isolated CustomDataSources
  const sitesDS = new Cesium.CustomDataSource("cesium_sites");
  const trajDS = new Cesium.CustomDataSource("cesium_trajectories");
  const zonesDS = new Cesium.CustomDataSource("cesium_tactical_zones");

  sitesDS.show = layerVisibility.landmarks;
  trajDS.show = layerVisibility.trajectories;
  zonesDS.show = true;

  viewer.dataSources.add(sitesDS);
  viewer.dataSources.add(trajDS);
  viewer.dataSources.add(zonesDS);

  // Clustering setup on sitesDS
  const clusterBadgeCache = new Map();
  sitesDS.clustering.enabled = true;
  sitesDS.clustering.pixelRange = clusterPixelRange;
  sitesDS.clustering.minimumClusterSize = 2;
  sitesDS.clustering.clusterPoints = true;
  sitesDS.clustering.clusterLabels = false;
  sitesDS.clustering.clusterBillboards = true;

  const removeClusterListener = sitesDS.clustering.clusterEvent.addEventListener(
    (clusteredEntities, cluster) => {
      const count = clusteredEntities.length;
      let badge = clusterBadgeCache.get(count);
      if (!badge) {
        badge = createClusterBadgeDataUrl(count);
        clusterBadgeCache.set(count, badge);
      }
      cluster.label.show = false;
      cluster.point.show = false;
      cluster.billboard.show = true;
      cluster.billboard.id = cluster.label.id;
      cluster.billboard.verticalOrigin = Cesium.VerticalOrigin.CENTER;
      cluster.billboard.horizontalOrigin = Cesium.HorizontalOrigin.CENTER;
      cluster.billboard.image = badge;
      cluster.billboard.disableDepthTestDistance = Number.POSITIVE_INFINITY;
    }
  );

  // Lookup registries
  const siteMetaByEntityId = new Map(); // entityId -> { entityId, node, site, tier, tierCfg, entity, position }
  const siteMetaByCesiumId = new Map(); // cesiumEntityId -> meta
  const trajRecords = []; // { traj, segments, segmentEntities, glowEntity, beaconEntity, anchorEntities, entityId }
  const trajMetaByCesiumId = new Map(); // cesiumEntityId -> { entityId, traj, anchor? }
  const zoneRecords = []; // { zone, group, entity, innerEntity, labelEntity, waveShell }

  // Throttled camera change handler for clustering threshold + screen-space greedy label declutter
  let declutterTimer = null;
  let lastDeclutterTs = 0;
  let lastCameraHeightM = Infinity;

  function getCameraHeightM() {
    try {
      const carto = viewer.camera?.positionCartographic;
      return carto && Number.isFinite(carto.height) ? carto.height : 17500000;
    } catch {
      return 17500000;
    }
  }

  function estimateLabelBox(x, y, textStr, vOrigin = "BOTTOM", offsetY = -12, fontSize = 11.5) {
    const str = String(textStr || "");
    let approxW = 14;
    for (let i = 0; i < str.length; i++) {
      approxW += str.charCodeAt(i) > 255 ? fontSize * 1.04 : fontSize * 0.64;
    }
    approxW = clamp(approxW, 38, 220);
    const approxH = Math.round(fontSize + 9);
    const left = x - approxW * 0.5;
    const right = x + approxW * 0.5;
    if (vOrigin === "TOP") {
      const top = y + offsetY;
      return { left, right, top, bottom: top + approxH };
    }
    const bottom = y + offsetY;
    return { left, right, top: bottom - approxH, bottom };
  }

  function runLabelDeclutterAndLod(force = false) {
    if (disposed || !viewer || viewer.isDestroyed()) return;
    const now = performance.now();
    if (!force && now - lastDeclutterTs < 85) {
      if (!declutterTimer) {
        declutterTimer = setTimeout(() => {
          declutterTimer = null;
          runLabelDeclutterAndLod(true);
        }, 90);
      }
      return;
    }
    lastDeclutterTs = now;

    const camHeight = getCameraHeightM();
    lastCameraHeightM = camHeight;

    // Hysteresis city-scale suppression: in 3D below 35 km suppress ALL trajectory polylines/trails
    // & huge regional zones (>30 km) so ZERO lines slash through 3D buildings; restore immediately in 2D or >= 40 km.
    const in3D = viewer.scene.mode === Cesium.SceneMode.SCENE3D;
    const prevCityScale = isCityScale3D;
    if (!in3D) {
      isCityScale3D = false;
    } else if (camHeight < CITY_SCALE_HIDE_HEIGHT_M) {
      isCityScale3D = true;
    } else if (camHeight >= CITY_SCALE_RESTORE_HEIGHT_M) {
      isCityScale3D = false;
    }
    trajDS.show = Boolean(layerVisibility.trajectories) && !isCityScale3D;
    if (isCityScale3D !== prevCityScale) {
      for (const rec of trajRecords) {
        rec.applyCityScaleFilter?.(isCityScale3D);
        rec.updateAtTime(currentT);
      }
      for (const rec of zoneRecords) {
        rec.updateAtTime(currentT, currentElapsed);
      }
      viewer.scene?.requestRender?.();
    }

    // Auto-disable clustering below cluster_disable_below_m so all city landmarks expand cleanly
    const shouldCluster = camHeight > clusterDisableBelowM;
    if (sitesDS.clustering.enabled !== shouldCluster) {
      sitesDS.clustering.enabled = shouldCluster;
    }

    if (!labelsVisible) {
      for (const rec of zoneRecords) {
        if (rec.labelEntity?.label) rec.labelEntity.label.show = false;
      }
      for (const rec of trajRecords) {
        if (rec.beaconEntity?.label) rec.beaconEntity.label.show = false;
        if (rec.beaconEntity) rec.beaconEntity.show = Boolean(rec.getLiveSample?.()?.active) && layerVisibility.trajectories;
      }
      for (const meta of siteMetaByEntityId.values()) {
        if (meta.entity?.label) meta.entity.label.show = false;
      }
      return;
    }

    if (!labelDeclutterEnabled) {
      for (const rec of zoneRecords) {
        if (rec.labelEntity?.label) {
          const isGlobalWave = rec.group === "ecology" || Number(rec.zone?.radius_km || 0) >= 3500;
          const showAtZoom = isGlobalWave ? true : camHeight < 4500000;
          rec.labelEntity.label.show = Boolean(rec.isActive) && showAtZoom;
        }
      }
      for (const rec of trajRecords) {
        const active = Boolean(rec.getLiveSample?.()?.active) && layerVisibility.trajectories;
        if (rec.beaconEntity) rec.beaconEntity.show = active;
        if (rec.beaconEntity?.label) rec.beaconEntity.label.show = active;
      }
      for (const meta of siteMetaByEntityId.values()) {
        const inRange =
          layerVisibility.landmarks &&
          camHeight >= meta.tierCfg.min_height_m &&
          camHeight <= meta.tierCfg.max_height_m;
        if (meta.entity?.label) meta.entity.label.show = inRange;
      }
      return;
    }

    const canvas = viewer.scene?.canvas;
    const vw = canvas?.clientWidth || canvas?.width || 1280;
    const vh = canvas?.clientHeight || canvas?.height || 720;
    const cx = vw * 0.5;
    const cy = vh * 0.5;

    // Occluder for far side of globe (3D only; in 2D flat map all points are front-facing)
    const is2DScene = viewer.scene.mode === Cesium.SceneMode.SCENE2D;
    const occluder = is2DScene
      ? null
      : new Cesium.EllipsoidalOccluder(Cesium.Ellipsoid.WGS84, viewer.camera.positionWC);

    const projectVisible = (worldPos) => {
      if (!worldPos) return null;
      if (occluder && !occluder.isPointVisible(worldPos)) return null;
      const winPos = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, worldPos);
      if (
        !winPos ||
        !Number.isFinite(winPos.x) ||
        !Number.isFinite(winPos.y) ||
        winPos.x < -80 ||
        winPos.x > vw + 80 ||
        winPos.y < -40 ||
        winPos.y > vh + 40
      ) {
        return null;
      }
      return winPos;
    };

    // Unified candidate list across ALL 3 label classes:
    // Priority order:
    //   0. Selected entity label (highest priority)
    //   1. Active global/local zone label (at active currentT & appropriate zoom)
    //   2. Active trajectory head beacons (deduped at orbital zoom > 3,500 km)
    //   3. Site labels (major hubs Tier 1 first, then Tier 2, then Tier 3)
    const candidates = [];

    // --- Class 1: Active Zones ---
    for (let idx = 0; idx < zoneRecords.length; idx++) {
      const rec = zoneRecords[idx];
      if (!rec.labelEntity?.label) continue;
      const isGlobalWave =
        rec.group === "ecology" ||
        rec.kind === "ecological_wave" ||
        Number(rec.zone?.radius_km || 0) >= 3500;
      const showAtZoom = isGlobalWave ? true : camHeight < 8500000;
      if (!rec.isActive || !showAtZoom) {
        rec.labelEntity.label.show = false;
        continue;
      }
      const winPos = projectVisible(rec.labelPosition);
      if (!winPos) {
        rec.labelEntity.label.show = false;
        continue;
      }
      const isSelected = Boolean(selectedEntityId && rec.zone?.id === selectedEntityId);
      // Prioritize global wave, then acute hazard (e.g. chlorine plume), then most recently started zone
      const zoneKindRank = isGlobalWave ? 0 : rec.kind === "chlorine_plume" ? 1 : rec.kind === "blackout" ? 2 : 3;
      candidates.push({
        kind: "zone",
        isSelected,
        classPriority: isSelected ? 0 : 1,
        subPriority: zoneKindRank * 100 + idx,
        distToCenter: Math.hypot(winPos.x - cx, winPos.y - cy),
        x: winPos.x,
        y: winPos.y,
        box: estimateLabelBox(winPos.x, winPos.y, rec.labelText, "TOP", 12, 11.5),
        applyVisibility(visible) {
          rec.labelEntity.label.show = visible;
        },
      });
    }

    // --- Class 2: Active Trajectory Head Beacons ---
    const isOrbitalZoom = camHeight > ORBITAL_BEACON_MERGE_HEIGHT_M;
    for (let idx = 0; idx < trajRecords.length; idx++) {
      const rec = trajRecords[idx];
      if (!rec.beaconEntity?.label) continue;
      const sample = rec.getLiveSample?.();
      const active = Boolean(sample?.active) && layerVisibility.trajectories;
      if (!active) {
        rec.beaconEntity.show = false;
        rec.beaconEntity.label.show = false;
        continue;
      }
      const winPos = projectVisible(sample.position);
      if (!winPos) {
        rec.beaconEntity.show = true;
        rec.beaconEntity.label.show = false;
        continue;
      }
      const isSelected = Boolean(
        selectedEntityId && (rec.entityId === selectedEntityId || rec.traj?.id === selectedEntityId)
      );
      candidates.push({
        kind: "beacon",
        isSelected,
        classPriority: isSelected ? 0 : 2,
        subPriority: idx,
        distToCenter: Math.hypot(winPos.x - cx, winPos.y - cy),
        x: winPos.x,
        y: winPos.y,
        box: estimateLabelBox(winPos.x, winPos.y, rec.labelText, "BOTTOM", -14, 11.5),
        applyVisibility(visible, suppressPointAtOrbit = false) {
          rec.beaconEntity.label.show = visible;
          rec.beaconEntity.show = suppressPointAtOrbit ? false : true;
        },
      });
    }

    // --- Class 3: Site / Landmark Labels ---
    if (!layerVisibility.landmarks) {
      for (const meta of siteMetaByEntityId.values()) {
        if (meta.entity?.label) meta.entity.label.show = false;
      }
    } else {
      for (const meta of siteMetaByEntityId.values()) {
        const entity = meta.entity;
        if (!entity?.label) continue;

        const inRange =
          camHeight >= meta.tierCfg.min_height_m && camHeight <= meta.tierCfg.max_height_m;
        if (!inRange) {
          entity.label.show = false;
          continue;
        }
        const winPos = projectVisible(meta.position);
        if (!winPos) {
          entity.label.show = false;
          continue;
        }
        const isSelected = Boolean(selectedEntityId && meta.entityId === selectedEntityId);
        const tierNum = Number(meta.tier) || 3;
        const fontSize = tierNum === 1 ? 12 : 11.5;
        candidates.push({
          kind: "site",
          isSelected,
          classPriority: isSelected ? 0 : 3,
          subPriority: tierNum,
          distToCenter: Math.hypot(winPos.x - cx, winPos.y - cy),
          x: winPos.x,
          y: winPos.y,
          box: estimateLabelBox(winPos.x, winPos.y, meta.labelText, "BOTTOM", -12, fontSize),
          applyVisibility(visible) {
            entity.label.show = visible;
          },
        });
      }
    }

    // Sort in strict unified priority order
    candidates.sort((a, b) => {
      if (a.classPriority !== b.classPriority) return a.classPriority - b.classPriority;
      if (a.subPriority !== b.subPriority) return a.subPriority - b.subPriority;
      return a.distToCenter - b.distToCenter;
    });

    const occupied = [];
    const placedBeacons = [];
    const pad = LABEL_COLLISION_PAD_PX;

    for (const c of candidates) {
      const testLeft = c.box.left - pad;
      const testRight = c.box.right + pad;
      const testTop = c.box.top - pad;
      const testBottom = c.box.bottom + pad;

      let overlaps = false;
      let orbitalBeaconTooClose = false;

      if (!c.isSelected) {
        for (let i = 0; i < occupied.length; i++) {
          const b = occupied[i];
          if (!(testRight < b.left || testLeft > b.right || testBottom < b.top || testTop > b.bottom)) {
            overlaps = true;
            break;
          }
        }
        if (c.kind === "beacon" && isOrbitalZoom) {
          for (let i = 0; i < placedBeacons.length; i++) {
            const pb = placedBeacons[i];
            if (Math.hypot(c.x - pb.x, c.y - pb.y) < 26) {
              orbitalBeaconTooClose = true;
              break;
            }
          }
        }
      }

      if (!overlaps && !orbitalBeaconTooClose) {
        c.applyVisibility(true, false);
        occupied.push(c.box);
        if (c.kind === "beacon") {
          placedBeacons.push({ x: c.x, y: c.y });
        }
      } else {
        // At orbital zoom > 3,500 km, hide stacked lower-priority beacon dots too so markers never pile up
        const suppressPoint = c.kind === "beacon" && isOrbitalZoom && orbitalBeaconTooClose;
        c.applyVisibility(false, suppressPoint);
      }
    }
  }

  viewer.camera.percentageChanged = 0.02;
  const removeCameraListener = viewer.camera.changed.addEventListener(() => {
    runLabelDeclutterAndLod(false);
  });

  // ==================== 1. Sites / Landmarks (sitesDS) ====================
  function syncSites(sites, nodeById) {
    if (disposed || !viewer || viewer.isDestroyed()) return;
    sitesDS.entities.removeAll();
    siteMetaByEntityId.clear();
    siteMetaByCesiumId.clear();

    for (const s of sites) {
      const node = nodeById?.get(s.id) || null;
      const tier = resolveLandmarkTier(node, s.geo || s);
      const tierCfg = lodTiers[tier] || DEFAULT_LOD_TIERS["3"];
      const pinColor = toEditorialPinColor(Cesium, s.color, tier);
      const displayAlt = s.alt > 0 ? s.alt : 0;
      const pos = Cesium.Cartesian3.fromDegrees(s.lon, s.lat, displayAlt);
      const cesiumId = `geo_pin_${s.id}`;
      const shortName = formatShortMapLabel(s.name, tier);
      const labelText = s.alt < 0 ? `${shortName} (${(s.alt / 1000).toFixed(1)}km)` : shortName;
      const dotSize = tier === "1" ? 6.5 : tier === "2" ? 5 : 4;
      const ddc = new Cesium.DistanceDisplayCondition(
        Number(tierCfg.min_height_m) || 0,
        Number(tierCfg.max_height_m) || 40000000
      );

      const entitySpec = {
        id: cesiumId,
        name: s.name,
        position: pos,
        point: {
          pixelSize: dotSize,
          color: pinColor,
          outlineColor: Cesium.Color.fromCssColorString("rgba(14, 15, 18, 0.9)"),
          outlineWidth: tier === "1" ? 1.4 : 1.0,
          distanceDisplayCondition: ddc,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: labelText,
          font:
            tier === "1"
              ? '600 12px "Inter", "Noto Sans SC", "Segoe UI", sans-serif'
              : '500 11.5px "Inter", "Noto Sans SC", "Segoe UI", sans-serif',
          fillColor: Cesium.Color.fromCssColorString(EDITORIAL_TEXT_PRIMARY),
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString(EDITORIAL_LABEL_OUTLINE),
          outlineWidth: 1,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString(EDITORIAL_LABEL_BG),
          backgroundPadding: new Cesium.Cartesian2(6, 3),
          pixelOffset: new Cesium.Cartesian2(0, -12),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
          distanceDisplayCondition: ddc,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          show: labelsVisible,
        },
      };

      if (displayAlt > 5000) {
        entitySpec.polyline = {
          positions: [Cesium.Cartesian3.fromDegrees(s.lon, s.lat, 0), pos],
          width: 2,
          material: pinColor.withAlpha(0.75),
          distanceDisplayCondition: ddc,
        };
      }

      const entity = sitesDS.entities.add(entitySpec);
      const meta = {
        entityId: s.id,
        cesiumId,
        node,
        site: s,
        tier,
        tierCfg,
        entity,
        position: pos,
        labelText,
      };
      siteMetaByEntityId.set(s.id, meta);
      siteMetaByCesiumId.set(cesiumId, meta);
    }

    runLabelDeclutterAndLod(true);
  }

  // ==================== 2. 3D Multi-Line Trajectories (trajDS) ====================
  function initTrajectories() {
    const trajectories = Array.isArray(params?.trajectories) ? params.trajectories : [];
    trajDS.entities.removeAll();
    trajRecords.length = 0;
    trajMetaByCesiumId.clear();

    for (let trajIdx = 0; trajIdx < trajectories.length; trajIdx++) {
      const traj = trajectories[trajIdx];
      if (!traj || !Array.isArray(traj.anchors) || traj.anchors.length === 0) continue;
      const editorialHex = EDITORIAL_TRAJ_PALETTE[trajIdx % EDITORIAL_TRAJ_PALETTE.length];
      const baseColor = Cesium.Color.fromCssColorString(editorialHex);
      const width = 1.6;
      const segments = buildTrajectorySegments(Cesium, traj);
      const entityId = traj.entity_id || traj.id;

      const isCurrently2D = viewer.scene.mode === Cesium.SceneMode.SCENE2D;
      const segmentEntities = [];
      for (const seg of segments) {
        const segId = `traj_seg_${traj.id}_${seg.index}`;
        const positions2D = [
          Cesium.Cartesian3.fromDegrees(Number(seg.a.lon), Number(seg.a.lat), 0),
          Cesium.Cartesian3.fromDegrees(Number(seg.b.lon), Number(seg.b.lat), 0),
        ];
        const segEnt = trajDS.entities.add({
          id: segId,
          name: `${traj.name || entityId} #${seg.index + 1}`,
          polyline: {
            positions: isCurrently2D ? positions2D : seg.positions,
            width,
            material: baseColor.withAlpha(0.32),
            arcType: isCurrently2D ? Cesium.ArcType.GEODESIC : Cesium.ArcType.NONE,
          },
        });
        segmentEntities.push({ seg, positions2D, entity: segEnt });
        trajMetaByCesiumId.set(segId, { entityId, traj, segment: seg });
      }

      // Subtle active segment highlight polyline (restrained editorial vector look)
      const glowId = `traj_glow_${traj.id}`;
      let activeSegIdx = segments.length > 0 ? 0 : -1;
      const getActiveTrailPositions = () => {
        if (activeSegIdx < 0 || activeSegIdx >= segmentEntities.length) return [];
        const in2D = viewer.scene.mode === Cesium.SceneMode.SCENE2D;
        const se = segmentEntities[activeSegIdx];
        return in2D ? se.positions2D : se.seg.positions;
      };
      const glowEntity = trajDS.entities.add({
        id: glowId,
        name: `${traj.name || entityId} (active trail)`,
        show: segments.length > 0,
        polyline: {
          positions: new Cesium.CallbackProperty(getActiveTrailPositions, false),
          width: 2.4,
          material: new Cesium.PolylineGlowMaterialProperty({
            glowPower: 0.16,
            taperPower: 0.7,
            color: baseColor.withAlpha(0.95),
          }),
          arcType: isCurrently2D ? Cesium.ArcType.GEODESIC : Cesium.ArcType.NONE,
        },
      });
      trajMetaByCesiumId.set(glowId, { entityId, traj });

      // Moving interpolated beacon using CallbackProperty
      const beaconId = `traj_beacon_${traj.id}`;
      let liveSample = sampleTrajectoryAtTime(Cesium, traj, segments, currentT);
      const beaconEntity = trajDS.entities.add({
        id: beaconId,
        name: traj.name || entityId,
        position: new Cesium.CallbackProperty(
          () => liveSample?.position || Cesium.Cartesian3.fromDegrees(0, 0, 0),
          false
        ),
        point: {
          pixelSize: 6.5,
          color: baseColor,
          outlineColor: Cesium.Color.fromCssColorString("rgba(14, 15, 18, 0.92)"),
          outlineWidth: 1.4,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: formatShortMapLabel(traj.name || entityId, "2"),
          font: '600 11.5px "Inter", "Noto Sans SC", "Segoe UI", sans-serif',
          fillColor: Cesium.Color.fromCssColorString(EDITORIAL_TEXT_BEACON),
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString(EDITORIAL_LABEL_OUTLINE),
          outlineWidth: 1,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString(EDITORIAL_LABEL_BG),
          backgroundPadding: new Cesium.Cartesian2(6, 3),
          pixelOffset: new Cesium.Cartesian2(0, -13),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          show: labelsVisible && layerVisibility.trajectories,
        },
      });
      trajMetaByCesiumId.set(beaconId, { entityId, traj });

      const rec = {
        traj,
        entityId,
        labelText: formatShortMapLabel(traj.name || entityId, "2"),
        baseColor,
        width,
        segments,
        segmentEntities,
        glowEntity,
        beaconEntity,
        getLiveSample: () => liveSample,
        updateAtTime(t) {
          liveSample = sampleTrajectoryAtTime(Cesium, traj, segments, t);
          const activeIdx = liveSample ? liveSample.activeSegmentIndex : -1;

          for (const se of segmentEntities) {
            const isPast = t >= se.seg.tTransition;
            const isActive = se.seg.index === activeIdx;
            se.entity.polyline.material = baseColor.withAlpha(
              isActive ? 0.95 : isPast ? 0.65 : 0.22
            );
          }

          if (activeIdx >= 0 && activeIdx < segments.length) {
            activeSegIdx = activeIdx;
            glowEntity.show = !isCityScale3D;
          } else {
            activeSegIdx = -1;
            glowEntity.show = false;
          }
          for (const se of segmentEntities) {
            se.entity.show = !isCityScale3D;
          }
          beaconEntity.show = Boolean(liveSample?.active) && !isCityScale3D;
        },
        applyCityScaleFilter(suppressed) {
          for (const se of segmentEntities) {
            se.entity.show = !suppressed;
          }
          glowEntity.show = !suppressed && activeSegIdx >= 0 && activeSegIdx < segments.length;
          beaconEntity.show = !suppressed && Boolean(liveSample?.active);
        },
        syncSceneMode(in2D) {
          const nextArc = in2D ? Cesium.ArcType.GEODESIC : Cesium.ArcType.NONE;
          for (const se of segmentEntities) {
            se.entity.polyline.arcType = nextArc;
            se.entity.polyline.positions = in2D ? se.positions2D : se.seg.positions;
          }
          glowEntity.polyline.arcType = nextArc;
        },
      };
      rec.updateAtTime(currentT);
      trajRecords.push(rec);
    }
  }

  // ==================== 3. Tactical Crisis Zones & Global Ecological Wave (zonesDS) ====================
  function initTacticalZones() {
    const zones = Array.isArray(params?.tactical_zones) ? params.tactical_zones : [];
    zonesDS.entities.removeAll();
    zoneRecords.length = 0;

    for (const zone of zones) {
      if (!zone?.center || !Number.isFinite(Number(zone.center.lat)) || !Number.isFinite(Number(zone.center.lon))) {
        continue;
      }
      const lat = Number(zone.center.lat);
      const lon = Number(zone.center.lon);
      const group = zone.layer_group || "hazard";
      const kind = zone.kind || "blockade";
      const zStyle = EDITORIAL_ZONE_STYLES[kind] || {
        fill: zone.color || "#B85648",
        edge: zone.edge_color || zone.color || "#ECEEF0",
        fillAlpha: 0.18,
        edgeAlpha: 0.55,
      };
      const baseColor = Cesium.Color.fromCssColorString(zStyle.fill);
      const edgeColor = Cesium.Color.fromCssColorString(zStyle.edge);
      const tStart = Number.isFinite(Number(zone.t_start)) ? Number(zone.t_start) : -Infinity;
      const tEnd = Number.isFinite(Number(zone.t_end)) ? Number(zone.t_end) : Infinity;
      const zoneBranch = zone.branch_id ? String(zone.branch_id) : null;

      let liveRadiusM = evalZoneRadius(zone, currentT);
      const radiusCallback = new Cesium.CallbackProperty(() => {
        const in2D = viewer.scene.mode === Cesium.SceneMode.SCENE2D;
        const r = Math.max(10, liveRadiusM);
        // In 2D flat map, cap ellipse radius at 5,200 km to cover East Asia & Pacific cleanly without polar distortion
        return in2D && kind === "ecological_wave" ? Math.min(r, 5200000) : r;
      }, false);
      const fillAlpha = zStyle.fillAlpha;
      const edgeAlpha = zStyle.edgeAlpha;

      const ellipseEntity = zonesDS.entities.add({
        id: `zone_${zone.id}`,
        name: zone.label || zone.id,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, 0),
        show: false,
        ellipse: {
          semiMajorAxis: radiusCallback,
          semiMinorAxis: radiusCallback,
          height: kind === "ecological_wave" ? 800 : 120,
          material: new Cesium.ColorMaterialProperty(
            new Cesium.CallbackProperty(() => {
              const pulse =
                kind === "blackout" || kind === "chlorine_plume"
                  ? 0.88 + 0.12 * Math.sin(currentElapsed * 2.2)
                  : 1.0;
              return baseColor.withAlpha(fillAlpha * pulse);
            }, false)
          ),
          outline: true,
          outlineColor: edgeColor.withAlpha(edgeAlpha),
          outlineWidth: kind === "ecological_wave" ? 1.6 : 1.4,
        },
      });

      // Secondary concentric scan ring for search_grid / blockade
      let innerEntity = null;
      if (kind === "search_grid" || kind === "blockade") {
        innerEntity = zonesDS.entities.add({
          id: `zone_inner_${zone.id}`,
          position: Cesium.Cartesian3.fromDegrees(lon, lat, 0),
          show: false,
          ellipse: {
            semiMajorAxis: new Cesium.CallbackProperty(() => Math.max(10, liveRadiusM * 0.52), false),
            semiMinorAxis: new Cesium.CallbackProperty(() => Math.max(10, liveRadiusM * 0.52), false),
            height: 140,
            fill: false,
            outline: true,
            outlineColor: edgeColor.withAlpha(0.5),
            outlineWidth: 1.2,
          },
        });
      }

      // Zone label at epicenter
      const zoneLabelPos = Cesium.Cartesian3.fromDegrees(lon, lat, 200);
      const zoneLabelText = formatShortMapLabel(zone.label || zone.id, "2");
      const labelEntity = zonesDS.entities.add({
        id: `zone_lbl_${zone.id}`,
        position: zoneLabelPos,
        show: false,
        label: {
          text: zoneLabelText,
          font: '600 11.5px "Inter", "Noto Sans SC", "Segoe UI", sans-serif',
          fillColor: Cesium.Color.fromCssColorString(
            kind === "ecological_wave" ? "#E091A3" : EDITORIAL_TEXT_PRIMARY
          ),
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: Cesium.Color.fromCssColorString(EDITORIAL_LABEL_OUTLINE),
          outlineWidth: 1,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString(EDITORIAL_LABEL_BG),
          backgroundPadding: new Cesium.Cartesian2(6, 3),
          pixelOffset: new Cesium.Cartesian2(0, 12),
          verticalOrigin: Cesium.VerticalOrigin.TOP,
          horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          show: false,
        },
      });

      // Pole-safe spherical angular-distance shell Primitive for ecological_wave (> 3,500 km)
      let waveShell = null;
      if (kind === "ecological_wave") {
        try {
          const shellMaterial = createSphericalWaveMaterial(Cesium, zStyle.fill, zStyle.edge);
          const epicenterCart = Cesium.Cartesian3.fromDegrees(lon, lat, 0);
          const epicenterDir = Cesium.Cartesian3.normalize(epicenterCart, new Cesium.Cartesian3());
          shellMaterial.uniforms.u_epicenterDir = epicenterDir;

          const shellGeo = new Cesium.EllipsoidGeometry({
            radii: new Cesium.Cartesian3(6378137.0 + 14000.0, 6378137.0 + 14000.0, 6356752.314245 + 14000.0),
            stackPartitions: 96,
            slicePartitions: 128,
            vertexFormat: Cesium.MaterialAppearance.MaterialSupport.BASIC.vertexFormat,
          });
          const primitive = new Cesium.Primitive({
            geometryInstances: new Cesium.GeometryInstance({
              geometry: shellGeo,
              id: `zone_global_wave_${zone.id}`,
            }),
            appearance: new Cesium.MaterialAppearance({
              material: shellMaterial,
              translucent: true,
              flat: true,
              faceForward: false,
            }),
            asynchronous: false,
            show: false,
          });
          viewer.scene.primitives.add(primitive);
          waveShell = { primitive, material: shellMaterial };
        } catch (err) {
          console.warn("[cesium_earth] Spherical wave shell fallback:", err?.message || err);
          waveShell = null;
        }
      }

      const rec = {
        zone,
        group,
        kind,
        tStart,
        tEnd,
        ellipseEntity,
        innerEntity,
        labelEntity,
        labelPosition: zoneLabelPos,
        labelText: zoneLabelText,
        waveShell,
        isActive: false,
        updateAtTime(t, elapsed) {
          const groupEnabled = layerVisibility[group] !== false;
          const inWindow = t >= tStart && t <= tEnd;
          const branchMatch = !zoneBranch || zoneBranch === currentBranchId;
          const active = groupEnabled && inWindow && branchMatch;
          rec.isActive = active;

          if (!active) {
            ellipseEntity.show = false;
            if (innerEntity) innerEntity.show = false;
            labelEntity.show = false;
            if (waveShell?.primitive) waveShell.primitive.show = false;
            return;
          }

          liveRadiusM = evalZoneRadius(zone, t);
          if (isCityScale3D && liveRadiusM > HUGE_ZONE_RADIUS_M) {
            rec.isActive = false;
            ellipseEntity.show = false;
            if (innerEntity) innerEntity.show = false;
            labelEntity.show = false;
            if (labelEntity.label) labelEntity.label.show = false;
            if (waveShell?.primitive) waveShell.primitive.show = false;
            return;
          }
          labelEntity.show = true;
          // Note: labelEntity.label.show is exclusively controlled by runLabelDeclutterAndLod()

          if (kind === "ecological_wave" && waveShell?.primitive) {
            const in2D = viewer.scene.mode === Cesium.SceneMode.SCENE2D;
            const useGlobalShell = !in2D && liveRadiusM > GLOBAL_WAVE_THRESHOLD_M;
            ellipseEntity.show = !useGlobalShell;
            waveShell.primitive.show = useGlobalShell;
            if (useGlobalShell) {
              const angRad = clamp(liveRadiusM / EARTH_MEAN_RADIUS_M, 0.0, Math.PI);
              waveShell.material.uniforms.u_waveAngle = angRad;
              waveShell.material.uniforms.u_time = elapsed;
            }
          } else {
            ellipseEntity.show = true;
            if (innerEntity) innerEntity.show = true;
          }
        },
      };
      rec.updateAtTime(currentT, currentElapsed);
      zoneRecords.push(rec);
    }
  }

  // ==================== 4. Left-Click Entity Picking ====================
  const clickHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
  clickHandler.setInputAction((movement) => {
    if (disposed || !viewer || viewer.isDestroyed()) return;
    const picked = viewer.scene.pick(movement.position);
    if (!picked) return;

    // Clicking a cluster billboard zooms in to expand the cluster
    if (Array.isArray(picked.id) && picked.id.length > 0) {
      const firstEnt = picked.id[0];
      const pos = firstEnt?.position?.getValue?.(Cesium.JulianDate.now());
      if (pos) {
        const carto = Cesium.Cartographic.fromCartesian(pos);
        const targetH = Math.max(clusterDisableBelowM * 0.65, getCameraHeightM() * 0.35);
        const in2D = viewer.scene.mode === Cesium.SceneMode.SCENE2D;
        const clusterFly = {
          destination: Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, targetH),
          duration: 0.9,
        };
        if (!in2D) {
          clusterFly.orientation = {
            heading: viewer.camera.heading,
            pitch: Cesium.Math.toRadians(-62),
            roll: 0,
          };
        }
        viewer.camera.flyTo(clusterFly);
      }
      return;
    }

    const cesiumEntity = picked.id;
    const cid = typeof cesiumEntity === "string" ? cesiumEntity : cesiumEntity?.id;
    if (!cid) return;

    const siteMeta = siteMetaByCesiumId.get(cid);
    if (siteMeta) {
      selectedEntityId = siteMeta.entityId;
      runLabelDeclutterAndLod(true);
      ctx.onSelectEntity?.(siteMeta.entityId, siteMeta.node || { id: siteMeta.entityId, name: siteMeta.site.name });
      return;
    }

    const trajMeta = trajMetaByCesiumId.get(cid);
    if (trajMeta) {
      selectedEntityId = trajMeta.entityId;
      runLabelDeclutterAndLod(true);
      const nodes = ctx.getSceneNodes?.() || [];
      const matchedNode = nodes.find((n) => n.id === trajMeta.entityId) || {
        id: trajMeta.entityId,
        name: trajMeta.traj?.name || trajMeta.entityId,
      };
      ctx.onSelectEntity?.(trajMeta.entityId, matchedNode);
    }
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  // Initialize static/dynamic trajectory & zone layers
  initTrajectories();
  initTacticalZones();
  runLabelDeclutterAndLod(true);

  // ==================== 5. Public Controller API ====================
  function setBranchId(branchId) {
    const nextBranch = String(branchId || "main");
    if (nextBranch === currentBranchId) return;
    currentBranchId = nextBranch;
    for (const rec of zoneRecords) {
      rec.updateAtTime(currentT, currentElapsed);
    }
    runLabelDeclutterAndLod(true);
    viewer.scene?.requestRender?.();
  }

  function updateTime(t, elapsed) {
    if (disposed) return;
    const tChanged = Math.abs(t - currentT) > 1e-6;
    currentT = t;
    currentElapsed = elapsed;

    if (tChanged) {
      for (const rec of trajRecords) {
        rec.updateAtTime(currentT);
      }
    }
    let zoneActiveChanged = false;
    for (const rec of zoneRecords) {
      const wasActive = rec.isActive;
      rec.updateAtTime(currentT, currentElapsed);
      if (rec.isActive !== wasActive) zoneActiveChanged = true;
    }
    if (tChanged || zoneActiveChanged) {
      runLabelDeclutterAndLod(true);
    }
  }

  function setLabelsVisible(visible) {
    labelsVisible = Boolean(visible);
    runLabelDeclutterAndLod(true);
  }

  function setOverlayVisibility(layerKey, visible) {
    const show = Boolean(visible);
    if (layerKey === "buildings3d") {
      layerVisibility.buildings3d = show;
      return true;
    }
    if (layerKey === "landmarks" || layerKey === "sites") {
      layerVisibility.landmarks = show;
      sitesDS.show = show;
      runLabelDeclutterAndLod(true);
      return true;
    }
    if (layerKey === "trajectories") {
      layerVisibility.trajectories = show;
      trajDS.show = show && !isCityScale3D;
      runLabelDeclutterAndLod(true);
      viewer.scene?.requestRender?.();
      return true;
    }
    if (layerKey === "security" || layerKey === "hazard" || layerKey === "ecology") {
      layerVisibility[layerKey] = show;
      for (const rec of zoneRecords) {
        rec.updateAtTime(currentT, currentElapsed);
      }
      runLabelDeclutterAndLod(true);
      return true;
    }
    if (layerKey === "zones") {
      layerVisibility.security = show;
      layerVisibility.hazard = show;
      layerVisibility.ecology = show;
      zonesDS.show = show;
      for (const rec of zoneRecords) {
        rec.updateAtTime(currentT, currentElapsed);
      }
      runLabelDeclutterAndLod(true);
      return true;
    }
    return false;
  }

  function getLayerVisibility() {
    return { ...layerVisibility };
  }

  function findGeoFocusTarget(entityId) {
    const siteMeta = siteMetaByEntityId.get(entityId);
    if (siteMeta) {
      const heightByTier = { "1": 42000, "2": 22000, "3": 8500 };
      return {
        lat: siteMeta.site.lat,
        lon: siteMeta.site.lon,
        height_m: heightByTier[siteMeta.tier] || 18000,
        pitch_deg: -55,
      };
    }
    const trajRec = trajRecords.find((r) => r.entityId === entityId || r.traj?.id === entityId);
    if (trajRec) {
      const sample = trajRec.getLiveSample();
      if (sample && Number.isFinite(sample.lat) && Number.isFinite(sample.lon)) {
        return {
          lat: sample.lat,
          lon: sample.lon,
          height_m: Math.max(24000, (sample.alt_m || 0) * 1.8),
          pitch_deg: -58,
        };
      }
    }
    return null;
  }

  function onSceneModeChanged(mode) {
    if (disposed || !viewer || viewer.isDestroyed()) return;
    const in2D = mode === "2d" || viewer.scene.mode === Cesium.SceneMode.SCENE2D;
    if (in2D) {
      isCityScale3D = false;
    } else {
      const camHeight = getCameraHeightM();
      isCityScale3D = camHeight < CITY_SCALE_HIDE_HEIGHT_M;
    }
    trajDS.show = Boolean(layerVisibility.trajectories) && !isCityScale3D;
    for (const rec of trajRecords) {
      rec.syncSceneMode?.(in2D);
      rec.applyCityScaleFilter?.(isCityScale3D);
      rec.updateAtTime(currentT);
    }
    for (const rec of zoneRecords) {
      rec.updateAtTime(currentT, currentElapsed);
    }
    runLabelDeclutterAndLod(true);
    viewer.scene?.requestRender?.();
  }

  const removeMorphListener = viewer.scene?.morphComplete?.addEventListener?.(() => {
    onSceneModeChanged(viewer.scene.mode === Cesium.SceneMode.SCENE2D ? "2d" : "3d");
  });

  function setSelectedEntity(entityId) {
    selectedEntityId = entityId || null;
    runLabelDeclutterAndLod(true);
  }

  function dispose() {
    disposed = true;
    if (declutterTimer) {
      clearTimeout(declutterTimer);
      declutterTimer = null;
    }
    try {
      removeClusterListener?.();
    } catch {
      /* ignore */
    }
    try {
      removeCameraListener?.();
    } catch {
      /* ignore */
    }
    try {
      removeMorphListener?.();
    } catch {
      /* ignore */
    }
    try {
      if (!clickHandler.isDestroyed()) clickHandler.destroy();
    } catch {
      /* ignore */
    }
    for (const rec of zoneRecords) {
      if (rec.waveShell?.primitive && viewer && !viewer.isDestroyed()) {
        try {
          viewer.scene.primitives.remove(rec.waveShell.primitive);
        } catch {
          /* ignore */
        }
      }
    }
    if (viewer && !viewer.isDestroyed()) {
      try {
        viewer.dataSources.remove(sitesDS, true);
        viewer.dataSources.remove(trajDS, true);
        viewer.dataSources.remove(zonesDS, true);
      } catch {
        /* ignore */
      }
    }
    siteMetaByEntityId.clear();
    siteMetaByCesiumId.clear();
    trajMetaByCesiumId.clear();
    trajRecords.length = 0;
    zoneRecords.length = 0;
    clusterBadgeCache.clear();
  }

  return {
    sitesDS,
    trajDS,
    zonesDS,
    syncSites,
    updateTime,
    setBranchId,
    setLabelsVisible,
    setOverlayVisibility,
    setLayerVisibility: setOverlayVisibility,
    getLayerVisibility,
    findGeoFocusTarget,
    setSelectedEntity,
    onSceneModeChanged,
    runLabelDeclutterAndLod,
    dispose,
  };
}
