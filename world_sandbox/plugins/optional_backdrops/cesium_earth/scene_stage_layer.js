/**
 * WorldSandbox V3 — Seamless In-World 3D Scene Stage Layer (CesiumJS ENU).
 *
 * Renders declarative micro-scenes (architectural cutaway slabs, walls, cover,
 * props, volumetric hazard/ecology fields, choreographed actors, and tactical
 * vectors) directly inside the live WGS-84 CesiumJS Earth coordinate space
 * via East-North-Up (ENU) local tangent frames.
 *
 * Zero IP / city / franchise hardcoding (Zone A pure).
 */

const DEFAULT_LOD_RADIUS_M = 2400;
const BEACON_MAX_HEIGHT_M = 35000;
const FONT_FAMILY = '"Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function parseColor(Cesium, css, alpha = 1.0, fallback = "#9FB2C6") {
  try {
    const c = Cesium.Color.fromCssColorString(css || fallback);
    return c.withAlpha(alpha);
  } catch {
    return Cesium.Color.fromCssColorString(fallback).withAlpha(alpha);
  }
}

function normalizeObserverId(observerId) {
  const raw = observerId === null || observerId === undefined ? "" : String(observerId).trim();
  if (!raw) return "omniscient";
  const low = raw.toLowerCase();
  if (low === "omniscient" || low === "all") return "omniscient";
  return raw;
}

function isVisibleForObserver(item, observerId = "omniscient") {
  const obs = normalizeObserverId(observerId);
  if (obs === "omniscient") return true;
  if (!item || typeof item !== "object") return true;

  const hidden = item.hidden_from_observers;
  if (Array.isArray(hidden) && hidden.length > 0) {
    if (hidden.some((id) => String(id).trim() === obs)) return false;
  }

  const visibleTo = item.visible_to_observers;
  if (Array.isArray(visibleTo) && visibleTo.length > 0) {
    if (!visibleTo.some((id) => String(id).trim() === obs)) return false;
  }

  return true;
}

function formatCompact3dLabel(text, maxLen = 18) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const limit = Math.max(4, toNum(maxLen, 18));
  if (raw.length <= limit) return raw;

  // Prefer stripping parenthetical annotations first to keep the core entity name intact
  const withoutParens = raw
    .replace(/\s*[（(][^）)]*[）)]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (withoutParens && withoutParens.length <= limit) {
    return withoutParens;
  }

  const base = withoutParens || raw;
  const leading = base.split(/\s*[·—–\-/:：|]\s*/)[0]?.trim() || "";
  if (leading.length >= 3 && leading.length <= limit) {
    return leading;
  }

  if (base.length <= limit) return base;
  return `${base.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
}

export function createSceneStageLayer(Cesium, viewer, params = {}, ctx = {}) {
  const ds = new Cesium.CustomDataSource("ws_scene_stages");
  viewer.dataSources.add(ds);

  let disposed = false;
  let scenes = [];
  let activeSceneId = null;
  let activeObserverId = "omniscient";
  let activeBeatByScene = new Map(); // sceneId -> beatIndex
  let maxFloorByScene = new Map();   // sceneId -> number | null (null = all floors)
  let resolvedElevByScene = new Map(); // sceneId -> sampled DEM elevation (m)
  let sceneRecords = [];
  let lodTimer = null;
  const postFlyTimers = new Set();
  let lastCutoutKey = "none";

  function resolveTargetElevation(baseElev, sampledH) {
    if (Number.isFinite(sampledH) && sampledH > -100 && (Math.abs(sampledH) > 0.05 || baseElev <= 2)) {
      return baseElev >= 60 ? Math.max(baseElev, sampledH + 0.15) : sampledH + 0.15;
    }
    return baseElev;
  }

  function nudgeRender() {
    if (disposed || !viewer || viewer.isDestroyed()) return;
    viewer.scene?.requestRender?.();
    const tid = setTimeout(() => {
      postFlyTimers.delete(tid);
      if (!disposed && viewer && !viewer.isDestroyed()) {
        viewer.scene?.requestRender?.();
      }
    }, 250);
    postFlyTimers.add(tid);
  }

  function sampleLiveGroundElev(lat, lon, baseElev) {
    try {
      const gH = viewer?.scene?.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(lon, lat));
      return resolveTargetElevation(baseElev, gH);
    } catch {}
    return baseElev;
  }

  function computeSceneCutoutRadius(sc) {
    const baseElev = toNum(sc?.anchor_geo?.elevation_m, 12);
    if (baseElev >= 60) return 26;
    const width = toNum(sc?.bounds_m?.width, 60);
    const depth = toNum(sc?.bounds_m?.depth, 60);
    return Math.max(24, Math.min(90, Math.hypot(width, depth) * 0.52));
  }

  function readBaseColor(prop) {
    if (!prop) return null;
    try {
      const val = typeof prop.getValue === "function" ? prop.getValue(Cesium.JulianDate.now()) : prop;
      if (val && typeof val.red === "number" && typeof val.alpha === "number") {
        return val.clone();
      }
    } catch {}
    return null;
  }

  function captureEntityBaseColors(entity) {
    if (!entity) return [];
    if (entity._wsColorTargets) return entity._wsColorTargets;
    const targets = [];
    const tryAdd = (obj, key) => {
      if (!obj || !obj[key]) return;
      const prop = obj[key];
      const owner = (key === "material" && prop.color) ? prop : obj;
      const targetKey = (key === "material" && prop.color) ? "color" : key;
      const base = readBaseColor(owner[targetKey]);
      if (base) targets.push({ owner, key: targetKey, base });
    };
    // Only fade dynamic billboard/point/label primitives; keep 3D solid geometry materials
    // static so Cesium GeometryVisualizer never drops fills during LOD transitions.
    if (entity.point) {
      tryAdd(entity.point, "color");
      tryAdd(entity.point, "outlineColor");
    }
    if (entity.label) {
      tryAdd(entity.label, "fillColor");
      tryAdd(entity.label, "outlineColor");
      tryAdd(entity.label, "backgroundColor");
    }
    entity._wsColorTargets = targets;
    entity._wsLastAlphaFactor = 1.0;
    return targets;
  }

  function applyEntityAlphaFactor(entity, factor) {
    if (!entity) return;
    const f = clamp01(factor);
    const targets = captureEntityBaseColors(entity);
    if (Math.abs((entity._wsLastAlphaFactor ?? 1.0) - f) < 0.005) return;
    entity._wsLastAlphaFactor = f;
    for (const t of targets) {
      const scaled = t.base.withAlpha(t.base.alpha * f);
      const cur = t.owner[t.key];
      if (cur && typeof cur.setValue === "function") {
        cur.setValue(scaled);
      } else {
        t.owner[t.key] = scaled;
      }
    }
  }

  function makeEnuHelper(anchorGeo, sceneId = "") {
    const lat = toNum(anchorGeo?.lat, 0);
    const lon = toNum(anchorGeo?.lon, 0);
    const baseElev = toNum(anchorGeo?.elevation_m, 12);
    const elev = (sceneId && resolvedElevByScene.has(sceneId))
      ? resolvedElevByScene.get(sceneId)
      : sampleLiveGroundElev(lat, lon, baseElev);
    const headingDeg = toNum(anchorGeo?.heading_deg, 0);
    const headingRad = Cesium.Math.toRadians(headingDeg);
    const cosH = Math.cos(-headingRad);
    const sinH = Math.sin(-headingRad);

    const origin = Cesium.Cartesian3.fromDegrees(lon, lat, elev);
    const enuMat = Cesium.Transforms.eastNorthUpToFixedFrame(origin);

    function enuToCart(enu) {
      const e0 = toNum(enu?.[0], 0);
      const n0 = toNum(enu?.[1], 0);
      const u0 = toNum(enu?.[2], 0);
      const e = e0 * cosH - n0 * sinH;
      const n = e0 * sinH + n0 * cosH;
      return Cesium.Matrix4.multiplyByPoint(
        enuMat,
        new Cesium.Cartesian3(e, n, u0),
        new Cesium.Cartesian3()
      );
    }

    function orientationAt(posCart, localHeadingDeg = 0) {
      const totalH = Cesium.Math.toRadians(headingDeg + toNum(localHeadingDeg, 0));
      return Cesium.Transforms.headingPitchRollQuaternion(
        posCart,
        new Cesium.HeadingPitchRoll(totalH, 0, 0)
      );
    }

    return { lat, lon, elev, headingDeg, origin, enuToCart, orientationAt };
  }

  function offsetLocalEnu(baseEnu, localHeadingDeg, dx, dy, dz) {
    const rad = Cesium.Math.toRadians(toNum(localHeadingDeg, 0));
    const c = Math.cos(-rad);
    const s = Math.sin(-rad);
    return [
      baseEnu[0] + dx * c - dy * s,
      baseEnu[1] + dx * s + dy * c,
      baseEnu[2] + dz,
    ];
  }

  function longAxisOffset(baseEnu, localHeadingDeg, sx, sy, along, across, dz) {
    if (sx >= sy) {
      return offsetLocalEnu(baseEnu, localHeadingDeg, along, across, dz);
    }
    return offsetLocalEnu(baseEnu, localHeadingDeg, across, along, dz);
  }

  function longAxisDims(sx, sy, alongLen, acrossLen, height) {
    return sx >= sy
      ? new Cesium.Cartesian3(alongLen, acrossLen, height)
      : new Cesium.Cartesian3(acrossLen, alongLen, height);
  }

  function makeActorLabel(text) {
    const compact = formatCompact3dLabel(text, 18);
    if (!compact) return undefined;
    return {
      text: compact,
      font: `700 12px ${FONT_FAMILY}`,
      fillColor: parseColor(Cesium, "#F4F6F8", 0.98),
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      outlineColor: parseColor(Cesium, "#0C1016", 0.96),
      outlineWidth: 2,
      showBackground: true,
      backgroundColor: parseColor(Cesium, "#0E131B", 0.88),
      backgroundPadding: new Cesium.Cartesian2(6, 3),
      pixelOffset: new Cesium.Cartesian2(0, -24),
      scaleByDistance: new Cesium.NearFarScalar(50, 1.0, 520, 0.72),
      translucencyByDistance: new Cesium.NearFarScalar(220, 1.0, 620, 0.58),
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    };
  }

  function makePropLabel(text) {
    const compact = formatCompact3dLabel(text, 16);
    if (!compact) return undefined;
    return {
      text: compact,
      font: `500 10.5px ${FONT_FAMILY}`,
      fillColor: parseColor(Cesium, "#E8ECF0", 0.94),
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      outlineColor: parseColor(Cesium, "#0C1016", 0.92),
      outlineWidth: 2,
      showBackground: true,
      backgroundColor: parseColor(Cesium, "#121821", 0.74),
      backgroundPadding: new Cesium.Cartesian2(5, 2),
      pixelOffset: new Cesium.Cartesian2(0, -14),
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 340),
      scaleByDistance: new Cesium.NearFarScalar(55, 0.96, 340, 0.68),
      translucencyByDistance: new Cesium.NearFarScalar(140, 0.96, 340, 0.24),
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    };
  }

  function makeStructureLabel(text) {
    const compact = formatCompact3dLabel(text, 14);
    if (!compact) return undefined;
    return {
      text: compact,
      font: `500 9.5px ${FONT_FAMILY}`,
      fillColor: parseColor(Cesium, "#D8DEE6", 0.88),
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      outlineColor: parseColor(Cesium, "#0C1016", 0.86),
      outlineWidth: 2,
      showBackground: true,
      backgroundColor: parseColor(Cesium, "#10151D", 0.52),
      backgroundPadding: new Cesium.Cartesian2(4, 2),
      pixelOffset: new Cesium.Cartesian2(0, 6),
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 255),
      scaleByDistance: new Cesium.NearFarScalar(45, 0.92, 255, 0.66),
      translucencyByDistance: new Cesium.NearFarScalar(95, 0.90, 255, 0.14),
      verticalOrigin: Cesium.VerticalOrigin.TOP,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    };
  }

  function addMechEntities({
    enu,
    baseEnu,
    localHeadingDeg,
    totalH,
    widthD,
    colCss,
    primaryId,
    name,
    show,
    labelCfg,
    collect,
  }) {
    const legH = Math.max(0.5, totalH * 0.46);
    const torsoH = Math.max(0.5, totalH * 0.38);
    const headH = Math.max(0.25, totalH * 0.16);
    const legOff = Math.max(0.28, widthD * 0.24);
    const legTopR = Math.max(0.16, widthD * 0.15);
    const legBotR = Math.max(0.20, widthD * 0.20);

    // Lower bipedal armored leg columns
    const leftLegPos = enu.enuToCart(offsetLocalEnu(baseEnu, localHeadingDeg, -legOff, 0, legH * 0.5));
    const leftLeg = ds.entities.add({
      id: `${primaryId}_leg_l`,
      position: leftLegPos,
      show,
      cylinder: {
        length: legH,
        topRadius: legTopR,
        bottomRadius: legBotR,
        material: parseColor(Cesium, colCss, 0.88),
        outline: true,
        outlineColor: parseColor(Cesium, "#9AAAB9", 0.48),
        outlineWidth: 1,
      },
    });
    collect(leftLeg);

    const rightLegPos = enu.enuToCart(offsetLocalEnu(baseEnu, localHeadingDeg, legOff, 0, legH * 0.5));
    const rightLeg = ds.entities.add({
      id: `${primaryId}_leg_r`,
      position: rightLegPos,
      show,
      cylinder: {
        length: legH,
        topRadius: legTopR,
        bottomRadius: legBotR,
        material: parseColor(Cesium, colCss, 0.88),
        outline: true,
        outlineColor: parseColor(Cesium, "#9AAAB9", 0.48),
        outlineWidth: 1,
      },
    });
    collect(rightLeg);

    // Upper armored torso box (primary entity)
    const torsoPos = enu.enuToCart(offsetLocalEnu(baseEnu, localHeadingDeg, 0, 0, legH + torsoH * 0.5));
    const torsoEnt = ds.entities.add({
      id: primaryId,
      name,
      position: torsoPos,
      orientation: enu.orientationAt(torsoPos, localHeadingDeg),
      show,
      box: {
        dimensions: new Cesium.Cartesian3(
          Math.max(0.7, widthD * 0.96),
          Math.max(0.55, widthD * 0.72),
          torsoH
        ),
        material: parseColor(Cesium, colCss, 0.92),
        outline: true,
        outlineColor: parseColor(Cesium, "#B2C0CE", 0.54),
        outlineWidth: 1,
      },
      label: labelCfg,
    });
    collect(torsoEnt);

    // Top high-luminance sensor head
    const headPos = enu.enuToCart(offsetLocalEnu(baseEnu, localHeadingDeg, 0, 0, legH + torsoH + headH * 0.5));
    const headEnt = ds.entities.add({
      id: `${primaryId}_sensor`,
      position: headPos,
      show,
      cylinder: {
        length: headH,
        topRadius: Math.max(0.18, widthD * 0.20),
        bottomRadius: Math.max(0.22, widthD * 0.26),
        material: parseColor(Cesium, "#8EEBFF", 0.94),
        outline: true,
        outlineColor: parseColor(Cesium, "#C7DCEB", 0.58),
        outlineWidth: 1,
      },
    });
    collect(headEnt);

    return torsoEnt;
  }

  function addTowerEntities({
    enu,
    baseEnu,
    sx,
    sy,
    sz,
    colCss,
    edgeCss,
    alpha,
    primaryId,
    name,
    show,
    labelCfg,
    collect,
  }) {
    const baseR = Math.max(0.45, Math.min(sx, sy) * 0.5);
    const baseH = Math.max(0.45, sz * 0.14);
    const shaftH = Math.max(0.6, sz - baseH);
    const coreAlpha = Math.max(0.86, Math.min(0.92, toNum(alpha, 0.86)));
    const softEdgeCss = edgeCss || "#8F9EAE";

    // Pedestal base
    const basePos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + baseH * 0.5]);
    const baseEnt = ds.entities.add({
      id: `${primaryId}_base`,
      position: basePos,
      show,
      cylinder: {
        length: baseH,
        topRadius: baseR * 1.04,
        bottomRadius: baseR * 1.24,
        material: parseColor(Cesium, colCss, Math.min(0.94, coreAlpha + 0.04)),
        outline: true,
        outlineColor: parseColor(Cesium, softEdgeCss, 0.50),
        outlineWidth: 1,
      },
    });
    collect(baseEnt);

    // Tapered conical spire shaft (primary entity)
    const shaftTopR = Math.max(0.14, baseR * 0.16);
    const shaftPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + baseH + shaftH * 0.5]);
    const shaftEnt = ds.entities.add({
      id: primaryId,
      name,
      position: shaftPos,
      show,
      cylinder: {
        length: shaftH,
        topRadius: shaftTopR,
        bottomRadius: baseR * 0.88,
        material: parseColor(Cesium, colCss, coreAlpha),
        outline: true,
        outlineColor: parseColor(Cesium, softEdgeCss, 0.48),
        outlineWidth: 1,
      },
      label: labelCfg,
    });
    collect(shaftEnt);

    // Top warm/theme beacon collar ring
    const ringH = Math.max(0.18, Math.min(0.9, sz * 0.045));
    const ringR = Math.max(shaftTopR * 1.65, Math.min(baseR * 0.48, 1.4));
    const ringPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz - ringH * 0.55]);
    const ringEnt = ds.entities.add({
      id: `${primaryId}_ring`,
      position: ringPos,
      show,
      cylinder: {
        length: ringH,
        topRadius: ringR,
        bottomRadius: ringR * 0.92,
        material: parseColor(Cesium, "#F4CF82", 0.90),
        outline: true,
        outlineColor: parseColor(Cesium, colCss, 0.56),
        outlineWidth: 1,
      },
    });
    collect(ringEnt);

    // Top luminous crown point
    const crownPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz + 0.28]);
    const crownEnt = ds.entities.add({
      id: `${primaryId}_crown`,
      position: crownPos,
      show,
      point: {
        pixelSize: 9,
        color: parseColor(Cesium, "#FFF2B2", 0.98),
        outlineColor: parseColor(Cesium, colCss, 0.92),
        outlineWidth: 2,
      },
    });
    collect(crownEnt);

    return shaftEnt;
  }

  function addTreeEntities({
    enu,
    baseEnu,
    sx,
    sy,
    sz,
    colCss,
    edgeCss,
    alpha,
    primaryId,
    name,
    show,
    labelCfg,
    collect,
  }) {
    const baseR = Math.max(0.45, Math.min(sx, sy) * 0.5);
    const trunkH = Math.max(0.45, sz * 0.16);
    const canopyH = Math.max(0.8, sz - trunkH);
    const coreAlpha = Math.max(0.84, Math.min(0.90, toNum(alpha, 0.86)));
    const softEdgeCss = edgeCss || "#8F9EAE";

    // Pedestal / trunk base
    const trunkPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + trunkH * 0.5]);
    const trunkEnt = ds.entities.add({
      id: `${primaryId}_base`,
      position: trunkPos,
      show,
      cylinder: {
        length: trunkH,
        topRadius: Math.max(0.16, baseR * 0.28),
        bottomRadius: Math.max(0.22, baseR * 0.42),
        material: parseColor(Cesium, "#5A4A3C", 0.90),
        outline: true,
        outlineColor: parseColor(Cesium, softEdgeCss, 0.46),
        outlineWidth: 1,
      },
    });
    collect(trunkEnt);

    // Three layered overlapping conical crown tiers
    const tiers = [
      { key: "t1", z0: 0.0, hFrac: 0.48, botR: baseR * 1.0, topR: baseR * 0.42, a: coreAlpha },
      { key: "t2", z0: 0.30, hFrac: 0.44, botR: baseR * 0.78, topR: baseR * 0.24, a: Math.min(0.92, coreAlpha + 0.02), primary: true },
      { key: "t3", z0: 0.58, hFrac: 0.42, botR: baseR * 0.52, topR: Math.max(0.06, baseR * 0.06), a: Math.min(0.94, coreAlpha + 0.04) },
    ];

    let primaryEnt = null;
    for (const tier of tiers) {
      const th = Math.max(0.35, canopyH * tier.hFrac);
      const tz = baseEnu[2] + trunkH + canopyH * tier.z0 + th * 0.5;
      const ent = ds.entities.add({
        id: tier.primary ? primaryId : `${primaryId}_${tier.key}`,
        name: tier.primary ? name : undefined,
        position: enu.enuToCart([baseEnu[0], baseEnu[1], tz]),
        show,
        cylinder: {
          length: th,
          topRadius: tier.topR,
          bottomRadius: tier.botR,
          material: parseColor(Cesium, colCss, tier.a),
          outline: true,
          outlineColor: parseColor(Cesium, softEdgeCss, 0.46),
          outlineWidth: 1,
        },
        label: tier.primary ? labelCfg : undefined,
      });
      collect(ent);
      if (tier.primary) primaryEnt = ent;
    }

    // Top starlight point
    const starPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz + 0.26]);
    const starEnt = ds.entities.add({
      id: `${primaryId}_star`,
      position: starPos,
      show,
      point: {
        pixelSize: 9,
        color: parseColor(Cesium, "#FFF3BD", 0.98),
        outlineColor: parseColor(Cesium, colCss, 0.90),
        outlineWidth: 2,
      },
    });
    collect(starEnt);

    return primaryEnt;
  }

  function clearEntities() {
    ds.entities.removeAll();
    sceneRecords = [];
  }

  function buildBeatVisuals(rec) {
    // Remove previous dynamic beat entities for this scene
    for (const ent of rec.beatEntities) {
      ds.entities.remove(ent);
    }
    rec.beatEntities = [];

    const beats = Array.isArray(rec.scene.beats) ? rec.scene.beats : [];
    const beatIdx = Math.max(0, Math.min(beats.length - 1, activeBeatByScene.get(rec.id) || 0));
    const beat = beats[beatIdx] || null;
    if (!beat) return;

    const { enuToCart } = rec.enu;
    const showDetail = rec.detailVisible;

    // 1. Actors (ground tactical ring + vertical figure/mech silhouette + leader line + heading wedge + editorial label)
    const actors = Array.isArray(beat.actors) ? beat.actors : [];
    for (let i = 0; i < actors.length; i++) {
      const act = actors[i];
      if (!act || !Array.isArray(act.enu)) continue;
      if (!isVisibleForObserver(act, activeObserverId)) continue;
      const baseEnu = [toNum(act.enu[0]), toNum(act.enu[1]), toNum(act.enu[2])];
      const basePos = enuToCart(baseEnu);
      const actShape = String(act.shape || "").toLowerCase();
      const isMech = actShape === "mech" || act.role === "mech";
      const bodyHeight = toNum(act.height_m, isMech ? 4.2 : 2.1);
      const bodyRadius = toNum(act.radius_m, isMech ? 1.45 : 0.72);
      const centerPos = enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + bodyHeight * 0.5]);
      const colCss = act.color || (act.role === "threat" ? "#C94A38" : act.role === "target" ? "#E2B15B" : "#7CB7D9");
      const actorName = act.label || act.entity_id || `actor_${i}`;
      const labelCfg = makeActorLabel(act.label || act.entity_id || "");

      let actorEnt;
      if (isMech) {
        actorEnt = addMechEntities({
          enu: rec.enu,
          baseEnu,
          localHeadingDeg: toNum(act.heading_deg, 0),
          totalH: bodyHeight,
          widthD: bodyRadius * 2.0,
          colCss,
          primaryId: `sc_${rec.id}_act_${i}`,
          name: actorName,
          show: showDetail,
          labelCfg,
          collect: (ent) => rec.beatEntities.push(ent),
        });
      } else {
        // Standard actor column
        actorEnt = ds.entities.add({
          id: `sc_${rec.id}_act_${i}`,
          name: actorName,
          position: centerPos,
          show: showDetail,
          cylinder: {
            length: bodyHeight,
            topRadius: bodyRadius * 0.72,
            bottomRadius: bodyRadius,
            material: parseColor(Cesium, colCss, 0.90),
            outline: true,
            outlineColor: parseColor(Cesium, "#F4F6F8", 0.85),
            outlineWidth: 1,
          },
          label: labelCfg,
        });
        rec.beatEntities.push(actorEnt);
      }
      actorEnt._wsSceneActor = { sceneId: rec.id, entityId: act.entity_id || null };

      // Short vertical leader line connecting actor head toward elevated label
      if (act.label || act.entity_id) {
        const leaderEnt = ds.entities.add({
          id: `sc_${rec.id}_act_ldr_${i}`,
          show: showDetail,
          polyline: {
            positions: [
              enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + bodyHeight]),
              enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + bodyHeight + 1.0]),
            ],
            width: 1.4,
            material: parseColor(Cesium, "#E8EEF5", 0.72),
          },
        });
        rec.beatEntities.push(leaderEnt);
      }

      // Ground halo ring
      const ringEnt = ds.entities.add({
        id: `sc_${rec.id}_act_ring_${i}`,
        position: basePos,
        show: showDetail,
        ellipse: {
          semiMajorAxis: bodyRadius * 2.1,
          semiMinorAxis: bodyRadius * 2.1,
          height: rec.enu.elev + baseEnu[2] + 0.12,
          material: parseColor(Cesium, colCss, 0.22),
          outline: true,
          outlineColor: parseColor(Cesium, colCss, 0.85),
          outlineWidth: 1.5,
        },
      });
      rec.beatEntities.push(ringEnt);

      // Facing heading indicator line
      if (act.heading_deg !== undefined && act.heading_deg !== null) {
        const hRad = Cesium.Math.toRadians(toNum(act.heading_deg, 0));
        const reach = toNum(act.sight_m, bodyRadius * 4.5);
        const tipPos = enuToCart([
          baseEnu[0] + Math.sin(hRad) * reach,
          baseEnu[1] + Math.cos(hRad) * reach,
          baseEnu[2] + bodyHeight * 0.65,
        ]);
        const headEnt = ds.entities.add({
          id: `sc_${rec.id}_act_hdg_${i}`,
          show: showDetail,
          polyline: {
            positions: [enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + bodyHeight * 0.65]), tipPos],
            width: 2.2,
            material: new Cesium.PolylineArrowMaterialProperty(parseColor(Cesium, colCss, 0.85)),
          },
        });
        rec.beatEntities.push(headEnt);
      }
    }

    // 2. Tactical vectors (sightlines, movement arcs, trajectories, comms links)
    const vectors = Array.isArray(beat.vectors) ? beat.vectors : [];
    for (let i = 0; i < vectors.length; i++) {
      const vec = vectors[i];
      if (!Array.isArray(vec?.from_enu) || !Array.isArray(vec?.to_enu)) continue;
      if (!isVisibleForObserver(vec, activeObserverId)) continue;
      const p0 = enuToCart(vec.from_enu);
      const p1 = enuToCart(vec.to_enu);
      const colCss = vec.color || (vec.kind === "movement" ? "#7CB7D9" : vec.kind === "comms" ? "#D4A15F" : "#D17D70");
      const isDashed = vec.kind === "sightline" || vec.kind === "comms";
      const mat = isDashed
        ? new Cesium.PolylineDashMaterialProperty({
            color: parseColor(Cesium, colCss, 0.88),
            dashLength: 10,
          })
        : new Cesium.PolylineArrowMaterialProperty(parseColor(Cesium, colCss, 0.92));

      const vecEnt = ds.entities.add({
        id: `sc_${rec.id}_vec_${i}`,
        show: showDetail,
        polyline: {
          positions: [p0, p1],
          width: isDashed ? 2.4 : 3.2,
          material: mat,
        },
      });
      rec.beatEntities.push(vecEnt);

      const compactVecLbl = formatCompact3dLabel(vec.label, 16);
      if (compactVecLbl) {
        const midEnu = [
          (toNum(vec.from_enu[0]) + toNum(vec.to_enu[0])) * 0.5,
          (toNum(vec.from_enu[1]) + toNum(vec.to_enu[1])) * 0.5,
          (toNum(vec.from_enu[2]) + toNum(vec.to_enu[2])) * 0.5 + 1.4,
        ];
        const lblEnt = ds.entities.add({
          id: `sc_${rec.id}_veclbl_${i}`,
          position: enuToCart(midEnu),
          show: showDetail,
          label: {
            text: compactVecLbl,
            font: `500 10.5px ${FONT_FAMILY}`,
            fillColor: parseColor(Cesium, colCss, 0.96),
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            outlineColor: parseColor(Cesium, "#0C1016", 0.92),
            outlineWidth: 2,
            showBackground: true,
            backgroundColor: parseColor(Cesium, "#0E131B", 0.72),
            backgroundPadding: new Cesium.Cartesian2(5, 2),
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 360),
            scaleByDistance: new Cesium.NearFarScalar(55, 0.96, 360, 0.68),
            translucencyByDistance: new Cesium.NearFarScalar(150, 0.96, 360, 0.24),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
        rec.beatEntities.push(lblEnt);
      }
    }

    // 3. Field visibility override per beat (if beat.active_fields is specified)
    const activeFieldSet = Array.isArray(beat.active_fields) ? new Set(beat.active_fields.map(String)) : null;
    for (const fItem of rec.fieldItems) {
      const enabledInBeat = !activeFieldSet || activeFieldSet.has(fItem.id);
      fItem.enabledInBeat = enabledInBeat;
      const obsOk = isVisibleForObserver(fItem.source, activeObserverId);
      fItem.entity.show = showDetail && enabledInBeat && obsOk;
    }
  }

  function applyVisibilityForRecord(rec) {
    const maxFloor = maxFloorByScene.has(rec.id) ? maxFloorByScene.get(rec.id) : null;
    const showDetail = rec.detailVisible;
    const lodFactor = clamp01(rec.lodFactor ?? (showDetail ? 1.0 : 0.0));

    for (const st of rec.structureItems) {
      const floorOk = maxFloor === null || st.floor === null || st.floor <= maxFloor;
      const obsOk = isVisibleForObserver(st.source, activeObserverId);
      const vis = showDetail && floorOk && obsOk;
      st.entity.show = vis;
      if (vis) applyEntityAlphaFactor(st.entity, lodFactor);
    }
    for (const pr of rec.propItems) {
      const floorOk = maxFloor === null || pr.floor === null || pr.floor <= maxFloor;
      const obsOk = isVisibleForObserver(pr.source, activeObserverId);
      const vis = showDetail && floorOk && obsOk;
      pr.entity.show = vis;
      if (vis) applyEntityAlphaFactor(pr.entity, lodFactor);
    }
    for (const fItem of rec.fieldItems) {
      const obsOk = isVisibleForObserver(fItem.source, activeObserverId);
      const vis = showDetail && fItem.enabledInBeat && obsOk;
      fItem.entity.show = vis;
      if (vis) applyEntityAlphaFactor(fItem.entity, lodFactor);
    }
    for (const bEnt of rec.beatEntities) {
      bEnt.show = showDetail;
      if (showDetail) applyEntityAlphaFactor(bEnt, lodFactor);
    }
    if (rec.beaconEntity) {
      rec.beaconEntity.show = rec.beaconVisible;
      if (rec.beaconVisible) {
        const beaconFade = clamp01(1 - lodFactor / 0.85);
        applyEntityAlphaFactor(rec.beaconEntity, beaconFade);
      }
    }
  }

  function buildAllScenes() {
    clearEntities();
    for (const sc of scenes) {
      if (!sc?.scene_id || !sc?.anchor_geo) continue;
      const id = String(sc.scene_id);
      const enu = makeEnuHelper(sc.anchor_geo, id);
      const lodRadiusM = toNum(sc.lod_radius_m, DEFAULT_LOD_RADIUS_M);

      const rec = {
        id,
        scene: sc,
        enu,
        lodRadiusM,
        lodFactor: activeSceneId === id ? 1.0 : 0.0,
        detailVisible: activeSceneId === id,
        beaconVisible: false,
        beaconEntity: null,
        structureItems: [],
        propItems: [],
        fieldItems: [],
        beatEntities: [],
      };

      // World-space beacon visible at city altitude so users can spot & click modeled scenes
      const beaconPos = enu.enuToCart([0, 0, toNum(sc.beacon_height_m, 26)]);
      const toneColor = sc.tone === "rose" ? "#E091A3" : sc.tone === "crimson" ? "#D17D70" : "#8FB8D8";
      const beaconEnt = ds.entities.add({
        id: `sc_beacon_${id}`,
        name: sc.label || id,
        position: beaconPos,
        show: false,
        point: {
          pixelSize: 10,
          color: parseColor(Cesium, toneColor, 0.95),
          outlineColor: parseColor(Cesium, "#0E131B", 0.95),
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `◈ ${sc.label || id}`,
          font: `600 11.5px ${FONT_FAMILY}`,
          fillColor: parseColor(Cesium, "#F4F6F8", 0.98),
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineColor: parseColor(Cesium, "#0B0F15", 0.96),
          outlineWidth: 2,
          showBackground: true,
          backgroundColor: parseColor(Cesium, "#141A24", 0.86),
          backgroundPadding: new Cesium.Cartesian2(7, 4),
          pixelOffset: new Cesium.Cartesian2(0, -14),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      beaconEnt._wsSceneBeaconId = id;
      rec.beaconEntity = beaconEnt;

      // 1. Architectural structures (floor slabs, walls, bays, perimeter cordons, towers)
      const structures = Array.isArray(sc.structures) ? sc.structures : [];
      for (let i = 0; i < structures.length; i++) {
        const st = structures[i];
        if (!st || !Array.isArray(st.enu) || !Array.isArray(st.size)) continue;
        const baseEnu = [toNum(st.enu[0], 0), toNum(st.enu[1], 0), toNum(st.enu[2], 0)];
        const sx = Math.max(0.2, toNum(st.size[0], 4));
        const sy = Math.max(0.2, toNum(st.size[1], 4));
        const stHdg = toNum(st.heading_deg, 0);
        const stKind = String(st.kind || "").toLowerCase();
        const stShape = String(st.shape || "").toLowerCase();
        const isPad = stKind === "pad";
        const isPerimeter = stKind === "perimeter";
        const sz = isPad
          ? Math.min(0.08, Math.max(0.02, toNum(st.size[2], 0.06)))
          : Math.max(0.15, toNum(st.size[2], 3));
        const rawAlpha = toNum(st.alpha, isPerimeter ? 0.14 : isPad ? 0.24 : 0.84);
        const alpha = isPad
          ? Math.min(rawAlpha, 0.28)
          : isPerimeter
            ? rawAlpha
            : stShape === "tower"
              ? Math.max(0.86, Math.min(0.92, rawAlpha))
              : Math.max(0.80, Math.min(0.88, rawAlpha));
        const edgeAlpha = isPad ? 0.44 : isPerimeter ? 0.56 : 0.48;
        const colCss = st.color || "#3B4452";
        const edgeCss = st.edge_color || "#8F9EAE";
        const fillCol = parseColor(Cesium, colCss, alpha);
        const edgeCol = parseColor(Cesium, edgeCss, edgeAlpha);
        const floorVal = st.floor !== undefined && st.floor !== null ? Number(st.floor) : null;
        const stItemId = st.id || String(i);
        const primaryId = `sc_${id}_st_${stItemId}`;
        const stName = st.label || st.id || `structure_${i}`;
        const labelCfg = makeStructureLabel(st.label);

        const pushStructure = (entity) => {
          rec.structureItems.push({ id: stItemId, floor: floorVal, entity, source: st });
        };

        if (stShape === "tree" || stShape === "cone") {
          addTreeEntities({
            enu,
            baseEnu,
            sx,
            sy,
            sz,
            colCss,
            edgeCss,
            alpha,
            primaryId,
            name: stName,
            show: rec.detailVisible,
            labelCfg,
            collect: pushStructure,
          });
        } else if (stShape === "tower") {
          addTowerEntities({
            enu,
            baseEnu,
            sx,
            sy,
            sz,
            colCss,
            edgeCss,
            alpha,
            primaryId,
            name: stName,
            show: rec.detailVisible,
            labelCfg,
            collect: pushStructure,
          });
        } else {
          const centerPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz * 0.5]);
          const ent = ds.entities.add({
            id: primaryId,
            name: stName,
            position: centerPos,
            orientation: enu.orientationAt(centerPos, stHdg),
            show: rec.detailVisible,
            box: {
              dimensions: new Cesium.Cartesian3(sx, sy, sz),
              material: fillCol,
              outline: true,
              outlineColor: edgeCol,
              outlineWidth: 1,
            },
            label: labelCfg,
          });
          pushStructure(ent);

          // Slender perimeter cordon: add luminous top & mid-height laser-style beams
          if (stKind === "perimeter" && (sx > sy * 8 || sy > sx * 8)) {
            const halfSpan = Math.max(sx, sy) * 0.5;
            const beamCss = st.edge_color || st.color || "#FF5A5F";
            const beamMat = new Cesium.PolylineGlowMaterialProperty({
              glowPower: 0.28,
              color: parseColor(Cesium, beamCss, 0.95),
            });
            const beamHeights = [
              { key: "top", dz: sz },
              { key: "mid", dz: sz * 0.5 },
            ];
            for (const bh of beamHeights) {
              const pA = enu.enuToCart(longAxisOffset(baseEnu, stHdg, sx, sy, -halfSpan, 0, bh.dz));
              const pB = enu.enuToCart(longAxisOffset(baseEnu, stHdg, sx, sy, halfSpan, 0, bh.dz));
              const beamEnt = ds.entities.add({
                id: `${primaryId}_beam_${bh.key}`,
                show: rec.detailVisible,
                polyline: {
                  positions: [pA, pB],
                  width: 4,
                  material: beamMat,
                },
              });
              pushStructure(beamEnt);
            }
          }
        }
      }

      // 2. Props (procedural multi-part vehicles, mechs, capsules, towers, crates, equipment)
      const props = Array.isArray(sc.props) ? sc.props : [];
      for (let i = 0; i < props.length; i++) {
        const pr = props[i];
        if (!pr || !Array.isArray(pr.enu)) continue;
        const baseEnu = [toNum(pr.enu[0], 0), toNum(pr.enu[1], 0), toNum(pr.enu[2], 0)];
        const sx = Math.max(0.4, toNum(pr.size?.[0], 2.2));
        const sy = Math.max(0.4, toNum(pr.size?.[1], 1.8));
        const sz = Math.max(0.4, toNum(pr.size?.[2], 1.6));
        const prHdg = toNum(pr.heading_deg, 0);
        const colCss = pr.color || "#B48B57";
        const floorVal = pr.floor !== undefined && pr.floor !== null ? Number(pr.floor) : null;
        const prItemId = pr.id || String(i);
        const primaryId = `sc_${id}_pr_${prItemId}`;
        const prName = pr.label || pr.id || `prop_${i}`;
        const labelCfg = makePropLabel(pr.label);
        const prShape = String(pr.shape || "").toLowerCase();
        const prKind = String(pr.kind || "").toLowerCase();
        const L = Math.max(sx, sy);
        const W = Math.min(sx, sy);

        const pushProp = (entity) => {
          rec.propItems.push({ id: prItemId, floor: floorVal, entity, source: pr });
        };

        const isHelicopter = prShape === "helicopter" || (prKind === "vehicle" && baseEnu[2] >= 5);

        if (isHelicopter) {
          // Main fuselage
          const bodyPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz * 0.5]);
          const bodyEnt = ds.entities.add({
            id: primaryId,
            name: prName,
            position: bodyPos,
            orientation: enu.orientationAt(bodyPos, prHdg),
            show: rec.detailVisible,
            box: {
              dimensions: new Cesium.Cartesian3(sx, sy, sz),
              material: parseColor(Cesium, colCss, 0.90),
              outline: true,
              outlineColor: parseColor(Cesium, "#A5B3C2", 0.52),
              outlineWidth: 1,
            },
            label: labelCfg,
          });
          pushProp(bodyEnt);

          // Rotor mast
          const mastH = Math.max(0.35, sz * 0.22);
          const mastPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz + mastH * 0.5]);
          const mastEnt = ds.entities.add({
            id: `${primaryId}_mast`,
            position: mastPos,
            show: rec.detailVisible,
            cylinder: {
              length: mastH,
              topRadius: Math.min(0.24, W * 0.12),
              bottomRadius: Math.min(0.32, W * 0.16),
              material: parseColor(Cesium, "#4B5563", 0.94),
              outline: true,
              outlineColor: parseColor(Cesium, "#98A6B6", 0.48),
              outlineWidth: 1,
            },
          });
          pushProp(mastEnt);

          // Cross main rotor blades in top rotational plane
          const rotorSpan = Math.max(L * 1.4, W * 2.4, 6.5);
          const bladeW = Math.max(0.22, W * 0.11);
          const rotorPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz + mastH + 0.05]);
          for (const [bKey, angleOff] of [["a", 45], ["b", 135]]) {
            const bladeEnt = ds.entities.add({
              id: `${primaryId}_rotor_${bKey}`,
              position: rotorPos,
              orientation: enu.orientationAt(rotorPos, prHdg + angleOff),
              show: rec.detailVisible,
              box: {
                dimensions: new Cesium.Cartesian3(rotorSpan, bladeW, 0.09),
                material: parseColor(Cesium, "#D6DFE8", 0.88),
                outline: true,
                outlineColor: parseColor(Cesium, "#1C2430", 0.75),
                outlineWidth: 1,
              },
            });
            pushProp(bladeEnt);
          }

          // Slender tail boom + tail fin
          const tailLen = Math.max(L * 0.65, 2.8);
          const tailW = Math.max(0.30, W * 0.24);
          const tailH = Math.max(0.36, sz * 0.30);
          const tailPos = enu.enuToCart(
            longAxisOffset(baseEnu, prHdg, sx, sy, -(L * 0.5 + tailLen * 0.44), 0, sz * 0.62)
          );
          const tailEnt = ds.entities.add({
            id: `${primaryId}_tail`,
            position: tailPos,
            orientation: enu.orientationAt(tailPos, prHdg),
            show: rec.detailVisible,
            box: {
              dimensions: longAxisDims(sx, sy, tailLen, tailW, tailH),
              material: parseColor(Cesium, colCss, 0.88),
              outline: true,
              outlineColor: parseColor(Cesium, "#A5B3C2", 0.48),
              outlineWidth: 1,
            },
          });
          pushProp(tailEnt);

          const finLen = Math.max(0.55, tailLen * 0.22);
          const finW = Math.max(0.14, tailW * 0.42);
          const finH = Math.max(0.65, sz * 0.52);
          const finPos = enu.enuToCart(
            longAxisOffset(baseEnu, prHdg, sx, sy, -(L * 0.5 + tailLen * 0.86), 0, sz * 0.62 + finH * 0.42)
          );
          const finEnt = ds.entities.add({
            id: `${primaryId}_fin`,
            position: finPos,
            orientation: enu.orientationAt(finPos, prHdg),
            show: rec.detailVisible,
            box: {
              dimensions: longAxisDims(sx, sy, finLen, finW, finH),
              material: parseColor(Cesium, colCss, 0.92),
              outline: true,
              outlineColor: parseColor(Cesium, "#A5B3C2", 0.50),
              outlineWidth: 1,
            },
          });
          pushProp(finEnt);

          // Vertical dashed altitude drop line + ground projection ring down to z = 0
          if (baseEnu[2] > 0.3) {
            const dropEnt = ds.entities.add({
              id: `${primaryId}_drop`,
              show: rec.detailVisible,
              polyline: {
                positions: [
                  enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2]]),
                  enu.enuToCart([baseEnu[0], baseEnu[1], 0.12]),
                ],
                width: 2.0,
                material: new Cesium.PolylineDashMaterialProperty({
                  color: parseColor(Cesium, colCss, 0.82),
                  dashLength: 12,
                }),
              },
            });
            pushProp(dropEnt);

            const ringR = Math.max(L, W) * 0.68;
            const groundRing = ds.entities.add({
              id: `${primaryId}_ground_ring`,
              position: enu.enuToCart([baseEnu[0], baseEnu[1], 0]),
              show: rec.detailVisible,
              ellipse: {
                semiMajorAxis: ringR,
                semiMinorAxis: ringR,
                height: enu.elev + 0.15,
                material: parseColor(Cesium, colCss, 0.16),
                outline: true,
                outlineColor: parseColor(Cesium, colCss, 0.85),
                outlineWidth: 1.5,
              },
            });
            pushProp(groundRing);
          }
        } else if (prShape === "truck") {
          // Two-section truck: rear cargo box + shorter, slightly lower front cab
          const cargoLen = L * 0.68;
          const cargoPos = enu.enuToCart(longAxisOffset(baseEnu, prHdg, sx, sy, -L * 0.16, 0, sz * 0.5));
          const cargoEnt = ds.entities.add({
            id: primaryId,
            name: prName,
            position: cargoPos,
            orientation: enu.orientationAt(cargoPos, prHdg),
            show: rec.detailVisible,
            box: {
              dimensions: longAxisDims(sx, sy, cargoLen, W, sz),
              material: parseColor(Cesium, colCss, 0.88),
              outline: true,
              outlineColor: parseColor(Cesium, "#A5B3C2", 0.48),
              outlineWidth: 1,
            },
            label: labelCfg,
          });
          pushProp(cargoEnt);

          const cabLen = L * 0.28;
          const cabH = sz * 0.76;
          const cabPos = enu.enuToCart(longAxisOffset(baseEnu, prHdg, sx, sy, L * 0.35, 0, cabH * 0.5));
          const cabEnt = ds.entities.add({
            id: `${primaryId}_cab`,
            position: cabPos,
            orientation: enu.orientationAt(cabPos, prHdg),
            show: rec.detailVisible,
            box: {
              dimensions: longAxisDims(sx, sy, cabLen, W * 0.92, cabH),
              material: parseColor(Cesium, colCss, 0.92),
              outline: true,
              outlineColor: parseColor(Cesium, "#B2C0CE", 0.54),
              outlineWidth: 1,
            },
          });
          pushProp(cabEnt);
        } else if (prShape === "car") {
          // Two-tier car silhouette: lower chassis + upper cabin
          const baseH = sz * 0.54;
          const basePos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + baseH * 0.5]);
          const baseEnt = ds.entities.add({
            id: primaryId,
            name: prName,
            position: basePos,
            orientation: enu.orientationAt(basePos, prHdg),
            show: rec.detailVisible,
            box: {
              dimensions: new Cesium.Cartesian3(sx, sy, baseH),
              material: parseColor(Cesium, colCss, 0.90),
              outline: true,
              outlineColor: parseColor(Cesium, "#A5B3C2", 0.50),
              outlineWidth: 1,
            },
            label: labelCfg,
          });
          pushProp(baseEnt);

          const cabinH = sz * 0.46;
          const cabinPos = enu.enuToCart(
            longAxisOffset(baseEnu, prHdg, sx, sy, -L * 0.04, 0, baseH + cabinH * 0.5)
          );
          const cabinEnt = ds.entities.add({
            id: `${primaryId}_cabin`,
            position: cabinPos,
            orientation: enu.orientationAt(cabinPos, prHdg),
            show: rec.detailVisible,
            box: {
              dimensions: longAxisDims(sx, sy, L * 0.52, W * 0.84, cabinH),
              material: parseColor(Cesium, "#1C2634", 0.88),
              outline: true,
              outlineColor: parseColor(Cesium, "#A8B8C8", 0.54),
              outlineWidth: 1,
            },
          });
          pushProp(cabinEnt);
        } else if (prShape === "mech") {
          addMechEntities({
            enu,
            baseEnu,
            localHeadingDeg: prHdg,
            totalH: sz,
            widthD: Math.max(sx, sy),
            colCss,
            primaryId,
            name: prName,
            show: rec.detailVisible,
            labelCfg,
            collect: pushProp,
          });
        } else if (prShape === "capsule") {
          // Luminous cylindrical chamber + metallic cap rings at both ends
          const capR = Math.max(0.35, W * 0.48);
          const capH = Math.max(0.14, sz * 0.14);
          const bodyH = Math.max(0.3, sz - capH * 2);

          const corePos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz * 0.5]);
          const coreEnt = ds.entities.add({
            id: primaryId,
            name: prName,
            position: corePos,
            show: rec.detailVisible,
            cylinder: {
              length: bodyH,
              topRadius: capR,
              bottomRadius: capR,
              material: parseColor(Cesium, colCss, 0.78),
              outline: true,
              outlineColor: parseColor(Cesium, colCss, 0.98),
              outlineWidth: 1.5,
            },
            label: labelCfg,
          });
          pushProp(coreEnt);

          const botCapPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + capH * 0.5]);
          const botCap = ds.entities.add({
            id: `${primaryId}_cap_bot`,
            position: botCapPos,
            show: rec.detailVisible,
            cylinder: {
              length: capH,
              topRadius: capR * 1.10,
              bottomRadius: capR * 1.16,
              material: parseColor(Cesium, "#6E7B8B", 0.95),
              outline: true,
              outlineColor: parseColor(Cesium, "#DCE4EE", 0.85),
              outlineWidth: 1,
            },
          });
          pushProp(botCap);

          const topCapPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz - capH * 0.5]);
          const topCap = ds.entities.add({
            id: `${primaryId}_cap_top`,
            position: topCapPos,
            show: rec.detailVisible,
            cylinder: {
              length: capH,
              topRadius: capR * 1.16,
              bottomRadius: capR * 1.10,
              material: parseColor(Cesium, "#6E7B8B", 0.95),
              outline: true,
              outlineColor: parseColor(Cesium, "#DCE4EE", 0.85),
              outlineWidth: 1,
            },
          });
          pushProp(topCap);
        } else if (prShape === "tree" || prShape === "cone") {
          addTreeEntities({
            enu,
            baseEnu,
            sx,
            sy,
            sz,
            colCss,
            edgeCss: "#8F9EAE",
            alpha: 0.86,
            primaryId,
            name: prName,
            show: rec.detailVisible,
            labelCfg,
            collect: pushProp,
          });
        } else if (prShape === "tower") {
          addTowerEntities({
            enu,
            baseEnu,
            sx,
            sy,
            sz,
            colCss,
            edgeCss: "#8F9EAE",
            alpha: 0.86,
            primaryId,
            name: prName,
            show: rec.detailVisible,
            labelCfg,
            collect: pushProp,
          });
        } else {
          const centerPos = enu.enuToCart([baseEnu[0], baseEnu[1], baseEnu[2] + sz * 0.5]);
          const ent = ds.entities.add({
            id: primaryId,
            name: prName,
            position: centerPos,
            orientation: enu.orientationAt(centerPos, prHdg),
            show: rec.detailVisible,
            box: {
              dimensions: new Cesium.Cartesian3(sx, sy, sz),
              material: parseColor(Cesium, colCss, 0.86),
              outline: true,
              outlineColor: parseColor(Cesium, "#A5B3C2", 0.48),
              outlineWidth: 1,
            },
            label: labelCfg,
          });
          pushProp(ent);
        }
      }

      // 3. Volumetric / environmental fields (gas plumes, bio-blooms, perimeter rings)
      const fields = Array.isArray(sc.fields) ? sc.fields : [];
      for (let i = 0; i < fields.length; i++) {
        const fld = fields[i];
        if (!fld || !Array.isArray(fld.enu)) continue;
        const rM = Math.max(1.0, toNum(fld.radius_m, 16));
        const hM = Math.max(0.5, toNum(fld.height_m, 8));
        const fldEnu = [toNum(fld.enu[0], 0), toNum(fld.enu[1], 0), toNum(fld.enu[2], 0)];
        const centerPos = enu.enuToCart([fldEnu[0], fldEnu[1], fldEnu[2] + hM * 0.5]);
        const colCss = fld.color || (fld.kind === "bio_bloom" ? "#C86D82" : "#8FA858");
        const alpha = toNum(fld.alpha, 0.24);
        const fldId = String(fld.id || i);

        const ent = ds.entities.add({
          id: `sc_${id}_fld_${fldId}`,
          name: fld.label || fld.id || `field_${i}`,
          position: centerPos,
          show: rec.detailVisible,
          cylinder: {
            length: hM,
            topRadius: rM,
            bottomRadius: rM * 1.06,
            material: parseColor(Cesium, colCss, alpha),
            outline: true,
            outlineColor: parseColor(Cesium, colCss, Math.min(1, alpha + 0.42)),
            outlineWidth: 1.5,
          },
        });
        rec.fieldItems.push({ id: fldId, entity: ent, enabledInBeat: true, source: fld });

        // Place field label at the top rim edge rather than center to avoid obscuring central actors
        const compactFldLbl = formatCompact3dLabel(fld.label, 16);
        if (compactFldLbl) {
          const rimPos = enu.enuToCart([
            fldEnu[0] + rM * 0.78,
            fldEnu[1] + rM * 0.45,
            fldEnu[2] + hM + 0.35,
          ]);
          const rimLbl = ds.entities.add({
            id: `sc_${id}_fld_${fldId}_lbl`,
            position: rimPos,
            show: rec.detailVisible,
            label: {
              text: compactFldLbl,
              font: `600 10.5px ${FONT_FAMILY}`,
              fillColor: parseColor(Cesium, colCss, 0.96),
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              outlineColor: parseColor(Cesium, "#0C1016", 0.94),
              outlineWidth: 2,
              showBackground: true,
              backgroundColor: parseColor(Cesium, "#10151D", 0.72),
              backgroundPadding: new Cesium.Cartesian2(5, 2),
              pixelOffset: new Cesium.Cartesian2(0, -8),
              distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 380),
              scaleByDistance: new Cesium.NearFarScalar(70, 0.96, 380, 0.68),
              translucencyByDistance: new Cesium.NearFarScalar(160, 0.96, 380, 0.24),
              verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          });
          rec.fieldItems.push({ id: fldId, entity: rimLbl, enabledInBeat: true, source: fld });
        }
      }

      buildBeatVisuals(rec);
      sceneRecords.push(rec);
    }

    updateLod(true);
    nudgeRender();
  }

  function updateLod(force = false) {
    if (disposed || !viewer || viewer.isDestroyed()) return;
    const in3D = viewer.scene.mode !== Cesium.SceneMode.SCENE2D;
    const camPos = viewer.camera?.positionWC;
    const camCarto = viewer.camera?.positionCartographic;
    const camHeight = camCarto ? camCarto.height : 1e7;

    let changed = false;
    let cutoutRec = null;
    let bestCutoutLod = 0.55;

    for (const rec of sceneRecords) {
      const dist = camPos ? Cesium.Cartesian3.distance(camPos, rec.enu.origin) : 1e9;
      const isFocused = activeSceneId === rec.id;
      const nextLod = isFocused
        ? 1.0
        : clamp01((rec.lodRadiusM * 1.15 - dist) / (rec.lodRadiusM * 0.55));
      const nextDetail = in3D && nextLod > 0.02;
      const nextBeacon = in3D && nextLod < 0.85 && camHeight <= BEACON_MAX_HEIGHT_M;
      const lodChanged =
        Math.abs(nextLod - rec.lodFactor) > 0.06 ||
        (nextLod === 1.0 && rec.lodFactor !== 1.0) ||
        (nextLod === 0.0 && rec.lodFactor !== 0.0);

      if (force || lodChanged || nextDetail !== rec.detailVisible || nextBeacon !== rec.beaconVisible) {
        rec.lodFactor = nextLod;
        rec.detailVisible = nextDetail;
        rec.beaconVisible = nextBeacon;
        applyVisibilityForRecord(rec);
        changed = true;
      }

      if (in3D) {
        if (isFocused) {
          cutoutRec = rec;
          bestCutoutLod = 2.0;
        } else if (nextLod > bestCutoutLod) {
          cutoutRec = rec;
          bestCutoutLod = nextLod;
        }
      }
    }

    if (typeof ctx.onSceneCutout === "function") {
      if (cutoutRec) {
        const cutoutR = computeSceneCutoutRadius(cutoutRec.scene);
        const o = cutoutRec.enu.origin;
        const nextKey = `${cutoutRec.id}:${Math.round(o.x)}:${Math.round(o.y)}:${Math.round(o.z)}:${cutoutR.toFixed(1)}`;
        if (force || nextKey !== lastCutoutKey) {
          lastCutoutKey = nextKey;
          ctx.onSceneCutout(o, cutoutR);
        }
      } else if (force || lastCutoutKey !== "none") {
        lastCutoutKey = "none";
        ctx.onSceneCutout(null, 0);
      }
    }

    if (changed) {
      viewer.scene?.requestRender?.();
    }
  }

  const removeCamListener = viewer.camera?.changed?.addEventListener?.(() => {
    if (lodTimer) return;
    lodTimer = setTimeout(() => {
      lodTimer = null;
      updateLod(false);
    }, 80);
  });

  // Left-click on a scene beacon in 3D world flies seamlessly into that scene
  const clickHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
  clickHandler.setInputAction((movement) => {
    if (disposed || !viewer || viewer.isDestroyed()) return;
    const picked = viewer.scene.pick(movement.position);
    const ent = picked?.id;
    if (ent && ent._wsSceneBeaconId) {
      const sid = ent._wsSceneBeaconId;
      ctx.onSelectScene?.(sid);
    } else if (ent && ent._wsSceneActor?.entityId) {
      ctx.onSelectEntity?.(ent._wsSceneActor.entityId, { id: ent._wsSceneActor.entityId, name: ent.name });
    }
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  async function sampleTerrainForScenes(list) {
    if (disposed || !viewer || viewer.isDestroyed() || !Array.isArray(list) || !list.length) return;
    let changed = false;
    // Immediate globe.getHeight check (works even with custom Terrarium terrain tiles once loaded)
    for (const sc of list) {
      const id = String(sc?.scene_id || "");
      if (!id || !sc?.anchor_geo) continue;
      const lat = toNum(sc.anchor_geo.lat, 0);
      const lon = toNum(sc.anchor_geo.lon, 0);
      const baseElev = toNum(sc.anchor_geo.elevation_m, 12);
      const liveH = sampleLiveGroundElev(lat, lon, baseElev);
      const prev = resolvedElevByScene.get(id);
      if (prev === undefined || Math.abs(prev - liveH) > 3.0) {
        resolvedElevByScene.set(id, liveH);
        changed = true;
      }
    }
    // Also try Cesium.sampleTerrainMostDetailed when supported by provider
    try {
      if (viewer.terrainProvider && typeof Cesium.sampleTerrainMostDetailed === "function") {
        const coords = list.map((sc) =>
          Cesium.Cartographic.fromDegrees(toNum(sc.anchor_geo?.lon, 0), toNum(sc.anchor_geo?.lat, 0))
        );
        const updated = await Cesium.sampleTerrainMostDetailed(viewer.terrainProvider, coords);
        if (!disposed && Array.isArray(updated)) {
          for (let i = 0; i < list.length && i < updated.length; i++) {
            const sc = list[i];
            const id = String(sc?.scene_id || "");
            const h = updated[i]?.height;
            if (id && Number.isFinite(h) && h > -100) {
              const baseElev = toNum(sc.anchor_geo?.elevation_m, 12);
              const target = resolveTargetElevation(baseElev, h);
              const prev = resolvedElevByScene.get(id);
              if (prev === undefined || Math.abs(prev - target) > 3.0) {
                resolvedElevByScene.set(id, target);
                changed = true;
              }
            }
          }
        }
      }
    } catch {
      // Ellipsoid or non-quantized terrain provider fallback already handled above
    }
    if (changed && !disposed) {
      buildAllScenes();
      viewer.scene?.requestRender?.();
    }
  }

  function setScenes(nextScenes) {
    scenes = Array.isArray(nextScenes) ? nextScenes : [];
    const validIds = new Set(scenes.map((s) => String(s?.scene_id || "")));
    if (activeSceneId && !validIds.has(activeSceneId)) {
      activeSceneId = null;
    }
    buildAllScenes();
    sampleTerrainForScenes(scenes);
  }

  function setActiveScene(sceneId, { beatIndex = 0, maxFloor = null } = {}) {
    activeSceneId = sceneId ? String(sceneId) : null;
    if (activeSceneId) {
      activeBeatByScene.set(activeSceneId, Math.max(0, Number(beatIndex) || 0));
      maxFloorByScene.set(activeSceneId, maxFloor);
      const rec = sceneRecords.find((r) => r.id === activeSceneId);
      if (rec) {
        rec.lodFactor = 1.0;
        rec.detailVisible = true;
        buildBeatVisuals(rec);
        applyVisibilityForRecord(rec);
      }
    }
    updateLod(true);
    viewer.scene?.requestRender?.();
  }

  function setSceneBeat(sceneId, beatIndex) {
    const id = String(sceneId || activeSceneId || "");
    if (!id) return null;
    const rec = sceneRecords.find((r) => r.id === id);
    if (!rec) return null;
    const beats = Array.isArray(rec.scene.beats) ? rec.scene.beats : [];
    const clamped = Math.max(0, Math.min(beats.length - 1, Number(beatIndex) || 0));
    activeBeatByScene.set(id, clamped);
    buildBeatVisuals(rec);
    applyVisibilityForRecord(rec);
    viewer.scene?.requestRender?.();
    return beats[clamped] || null;
  }

  function setSceneMaxFloor(sceneId, floor) {
    const id = String(sceneId || activeSceneId || "");
    if (!id) return;
    maxFloorByScene.set(id, floor === null || floor === undefined ? null : Number(floor));
    const rec = sceneRecords.find((r) => r.id === id);
    if (rec) {
      applyVisibilityForRecord(rec);
      viewer.scene?.requestRender?.();
    }
  }

  function setObserver(observerId) {
    activeObserverId = normalizeObserverId(observerId);
    for (const rec of sceneRecords) {
      buildBeatVisuals(rec);
      applyVisibilityForRecord(rec);
    }
    viewer.scene?.requestRender?.();
    return activeObserverId;
  }

  function flyToScene(sceneId, beatIndex = null) {
    const rec = sceneRecords.find((r) => r.id === String(sceneId || ""));
    if (!rec || !viewer || viewer.isDestroyed()) return false;
    const beats = Array.isArray(rec.scene.beats) ? rec.scene.beats : [];
    const cam = (beatIndex !== null && beats[beatIndex]?.camera) || rec.scene.camera_preset || {};
    const headingRad = Cesium.Math.toRadians(toNum(cam.heading_deg, 22));
    const pitchRad = Cesium.Math.toRadians(toNum(cam.pitch_deg, -34));
    const rangeM = Math.max(85, toNum(cam.height_m, 145) * 0.95);

    // Compute exact world-space camera destination looking at rec.enu.origin along (heading, pitch)
    // Heading = clockwise from North; Pitch = negative looking down.
    const horizDist = Math.cos(Math.abs(pitchRad)) * rangeM;
    const vertDist = Math.sin(Math.abs(pitchRad)) * rangeM;
    const camEast = -Math.sin(headingRad) * horizDist;
    const camNorth = -Math.cos(headingRad) * horizDist;
    const destCart = rec.enu.enuToCart([camEast, camNorth, vertDist + 8.0]);

    try {
      viewer.camera.cancelFlight?.();
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    } catch {}
    viewer.camera.flyTo({
      destination: destCart,
      orientation: {
        heading: headingRad,
        pitch: pitchRad,
        roll: 0,
      },
      duration: toNum(cam.duration_s, 1.05),
      complete: () => {
        if (disposed) return;
        updateLod(true);
        viewer.scene?.requestRender?.();
      },
    });
    viewer.scene?.requestRender?.();
    return true;
  }

  function getSceneCamera(sceneId, beatIndex = null) {
    const rec = sceneRecords.find((r) => r.id === String(sceneId || ""));
    if (!rec) return null;
    const beats = Array.isArray(rec.scene.beats) ? rec.scene.beats : [];
    if (beatIndex !== null && beats[beatIndex]?.camera) {
      return { ...beats[beatIndex].camera, prefer_3d: true };
    }
    if (rec.scene.camera_preset) {
      return { ...rec.scene.camera_preset, prefer_3d: true };
    }
    return {
      lat: rec.enu.lat - 0.0012,
      lon: rec.enu.lon - 0.0005,
      height_m: 185,
      heading_deg: 20,
      pitch_deg: -32,
      duration_s: 1.3,
      prefer_3d: true,
    };
  }

  function dispose() {
    disposed = true;
    if (lodTimer) {
      clearTimeout(lodTimer);
      lodTimer = null;
    }
    for (const tId of postFlyTimers) {
      clearTimeout(tId);
    }
    postFlyTimers.clear();
    if (lastCutoutKey !== "none" && typeof ctx.onSceneCutout === "function") {
      lastCutoutKey = "none";
      try {
        ctx.onSceneCutout(null, 0);
      } catch {
        /* ignore */
      }
    }
    try {
      removeCamListener?.();
    } catch {
      /* ignore */
    }
    try {
      if (!clickHandler.isDestroyed()) clickHandler.destroy();
    } catch {
      /* ignore */
    }
    if (viewer && !viewer.isDestroyed()) {
      try {
        viewer.dataSources.remove(ds, true);
      } catch {
        /* ignore */
      }
    }
    sceneRecords = [];
  }

  return {
    setScenes,
    setActiveScene,
    setSceneBeat,
    setSceneMaxFloor,
    setObserver,
    flyToScene,
    getSceneCamera,
    updateLod,
    dispose,
  };
}
