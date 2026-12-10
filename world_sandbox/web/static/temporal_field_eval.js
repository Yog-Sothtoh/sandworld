/**
 * Domain-neutral analytic temporal phase-field evaluator & GPU uniform packer.
 * Mathematical twin of GLSL `evalTemporalField` in `planetary_shaders`.
 * Zero IP hardcoding; 100% driven by backend/scenario `temporal_field` specs.
 */

export const MAX_TEMPORAL_ZONES = 8;

export const PHASE_OPERATOR_TO_CODE = Object.freeze({
  linear_present: 0,
  retro_echo: 1,
  prograde_offset: 2,
  stasis_asymptote: 3,
  non_physical_frame_gated: 4,
});

export const CODE_TO_PHASE_OPERATOR = Object.freeze([
  "linear_present",
  "retro_echo",
  "prograde_offset",
  "stasis_asymptote",
  "non_physical_frame_gated",
]);

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function latLonToUnitDir(latDeg, lonDeg) {
  // Exact match to cdlod_math.js & planetary_shaders: lon=0 -> +Z, lon=+90 -> +X
  const lat = (Number(latDeg) || 0) * DEG2RAD;
  const lon = (Number(lonDeg) || 0) * DEG2RAD;
  const cLat = Math.cos(lat);
  return [cLat * Math.sin(lon), Math.sin(lat), cLat * Math.cos(lon)];
}

export function unitDirToLatLon(dir) {
  if (!dir || dir.length < 3) return { latDeg: 0, lonDeg: 0 };
  const x = Number(dir[0]) || 0;
  const y = Number(dir[1]) || 0;
  const z = Number(dir[2]) || 0;
  const len = Math.hypot(x, y, z) || 1;
  const nx = x / len;
  const ny = Math.max(-1, Math.min(1, y / len));
  const nz = z / len;
  return {
    latDeg: Math.asin(ny) * RAD2DEG,
    lonDeg: Math.atan2(nx, nz) * RAD2DEG,
  };
}

function smoothstep(edge0, edge1, x) {
  if (Math.abs(edge1 - edge0) <= 1e-9) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function wrapAngleDeg(deg) {
  let d = Number(deg) || 0;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

/**
 * Resolve the primary `linear_present` longitude/direction anchor from either
 * a normalized temporal field config or a raw backend `temporal_field` spec.
 * Falls back to (lat=0, lon=0) -> dir=[0, 0, 1], lonRad=0 when absent.
 */
export function resolveTemporalAnchor(temporalField) {
  if (temporalField && temporalField.anchor && Array.isArray(temporalField.anchor.dir) && temporalField.anchor.dir.length >= 3) {
    const a = temporalField.anchor;
    const len = Math.hypot(Number(a.dir[0]) || 0, Number(a.dir[1]) || 0, Number(a.dir[2]) || 0) || 1;
    const latDeg = Number.isFinite(Number(a.latDeg)) ? Number(a.latDeg) : 0;
    const lonDeg = Number.isFinite(Number(a.lonDeg)) ? Number(a.lonDeg) : 0;
    return {
      dir: [(Number(a.dir[0]) || 0) / len, (Number(a.dir[1]) || 0) / len, (Number(a.dir[2]) || 0) / len],
      latDeg,
      lonDeg,
      latRad: Number.isFinite(Number(a.latRad)) ? Number(a.latRad) : latDeg * DEG2RAD,
      lonRad: Number.isFinite(Number(a.lonRad)) ? Number(a.lonRad) : lonDeg * DEG2RAD,
    };
  }

  const zones = Array.isArray(temporalField?.zones) ? temporalField.zones : [];
  let primary = null;
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (!z || typeof z !== "object") continue;
    const op = String(z.phase_operator || z.regime || "").trim().toLowerCase();
    if (op === "linear_present" || (op === "" && Number(z.regimeCode) === 0)) {
      primary = z;
      break;
    }
  }

  if (!primary) {
    return {
      dir: [0, 0, 1],
      latDeg: 0,
      lonDeg: 0,
      latRad: 0,
      lonRad: 0,
    };
  }

  const latDeg = Number.isFinite(Number(primary.center_lat)) ? Number(primary.center_lat) : 0;
  const lonDeg = Number.isFinite(Number(primary.center_lon)) ? Number(primary.center_lon) : 0;
  let dir;
  if (Array.isArray(primary.dir) && primary.dir.length >= 3) {
    const x = Number(primary.dir[0]) || 0;
    const y = Number(primary.dir[1]) || 0;
    const z = Number(primary.dir[2]) || 0;
    const len = Math.hypot(x, y, z) || 1;
    dir = [x / len, y / len, z / len];
  } else {
    dir = latLonToUnitDir(latDeg, lonDeg);
  }
  return {
    dir,
    latDeg,
    lonDeg,
    latRad: latDeg * DEG2RAD,
    lonRad: lonDeg * DEG2RAD,
  };
}

/**
 * Compute smooth automatic mirror-world blend [0, 1] from signed W-phase when
 * `mirror_negative_w` is enabled (wPhase < 0 -> smooth ramp 0..1; wPhase >= 0 -> 0).
 */
export function computeAutoMirrorBlend(wPhase, mirrorNegativeW = true) {
  if (!mirrorNegativeW) return 0.0;
  const wp = Number(wPhase);
  if (!Number.isFinite(wp) || wp >= 0.0) return 0.0;
  return smoothstep(0.0, 1.0, Math.min(1.0, -wp));
}

export function normalizeTemporalFieldConfig(baseSpec, projectionOverride = null) {
  const base = (baseSpec && typeof baseSpec === "object") ? baseSpec : {};
  const proj = (projectionOverride && typeof projectionOverride === "object") ? projectionOverride : {};

  const rawZones = (Array.isArray(proj.zones) && proj.zones.length > 0)
    ? proj.zones
    : (Array.isArray(base.zones) ? base.zones : []);

  const anomalies = Array.isArray(proj.anomalies)
    ? proj.anomalies
    : (Array.isArray(base.anomalies) ? base.anomalies : []);

  let stasisFrozenTime = null;

  const zones = rawZones.slice(0, MAX_TEMPORAL_ZONES).map((z, idx) => {
    const op = String(z.phase_operator || z.regime || "linear_present").trim().toLowerCase();
    const code = (op in PHASE_OPERATOR_TO_CODE) ? PHASE_OPERATOR_TO_CODE[op] : 0;
    const centerLat = Number(z.center_lat ?? 0);
    const centerLon = Number(z.center_lon ?? 0);
    const radiusDeg = Math.max(2, Number(z.radius_deg ?? 22));
    const featherDeg = Math.max(2, Number(z.feather_deg ?? 10));
    const dir = latLonToUnitDir(centerLat, centerLon);
    const cosInner = Math.cos(radiusDeg * DEG2RAD);
    const cosOuter = Math.cos(Math.min(179, radiusDeg + featherDeg) * DEG2RAD);
    const params = (z.params && typeof z.params === "object") ? z.params : {};
    let instability = Number(params.instability_amp ?? z.instability_amp ?? 0);
    // Boost instability if any active anomaly overlaps this zone
    for (const an of anomalies) {
      if (an && Array.isArray(an.lat_lon) && an.lat_lon.length >= 2) {
        const ad = latLonToUnitDir(an.lat_lon[0], an.lat_lon[1]);
        const dot = Math.max(-1, Math.min(1, dir[0] * ad[0] + dir[1] * ad[1] + dir[2] * ad[2]));
        const angDeg = Math.acos(dot) * RAD2DEG;
        if (angDeg <= radiusDeg + Number(an.radius_deg ?? 14)) {
          instability = Math.max(instability, Number(an.severity ?? 0.5));
        }
      }
    }
    const rawFrozen = z.frozen_time !== undefined && z.frozen_time !== null
      ? Number(z.frozen_time)
      : (params.frozen_time !== undefined && params.frozen_time !== null ? Number(params.frozen_time) : null);
    const frozenTime = Number.isFinite(rawFrozen) ? rawFrozen : null;
    if (code === 3 && frozenTime !== null && stasisFrozenTime === null) {
      stasisFrozenTime = frozenTime;
    }

    const rawEcho = params.echo_depth ?? z.echo_depth;
    const rawPrism = params.prism_amp ?? z.prism_amp;
    const rawMirage = params.mirage_w ?? z.mirage_w;

    return {
      zone_id: String(z.zone_id || `zone_${idx}`),
      label: String(z.label || z.zone_id || `Zone ${idx + 1}`),
      phase_operator: op,
      regimeCode: code,
      center_lat: centerLat,
      center_lon: centerLon,
      radius_deg: radiusDeg,
      feather_deg: featherDeg,
      dir,
      cosInner,
      featherCosSpan: Math.max(0.005, cosInner - cosOuter),
      phaseOffset: Number(z.phase_offset ?? 0),
      rateScale: Number(z.rate_scale ?? (code === 3 || code === 4 ? 0 : 1)),
      echoDepth: Number(rawEcho ?? (code === 1 ? 0.75 : 0)),
      prismAmp: Number(rawPrism ?? (code === 2 ? 0.65 : 0)),
      mirageWCenter: Number(rawMirage ?? (code === 4 ? 0.65 : 0)),
      instabilityAmp: Math.max(0, Math.min(1, instability)),
      frozenTime,
    };
  });

  const lawOv = (proj.law_override && typeof proj.law_override === "object" && proj.law_override.mode !== "none")
    ? proj.law_override
    : ((base.law_override && typeof base.law_override === "object") ? base.law_override : { mode: "none", quantize_hz: 0, strength: 0 });

  const enabled = Boolean(
    proj.enabled !== undefined ? proj.enabled : (base.enabled !== undefined ? base.enabled : zones.length > 0)
  );

  const mirrorNegativeW = Boolean(
    proj.mirror_negative_w !== undefined
      ? proj.mirror_negative_w
      : (base.mirror_negative_w !== undefined ? base.mirror_negative_w : true)
  );

  const anchor = resolveTemporalAnchor({ zones });

  const freezeEpoch = stasisFrozenTime !== null
    ? stasisFrozenTime
    : Number(proj.freeze_epoch ?? base.freeze_epoch ?? 12.0);

  const tuning = {
    oceanMemoryGain: Number(proj.ocean_memory_gain ?? base.ocean_memory_gain ?? 1.0),
    mirageGain: Number(proj.mirage_gain ?? base.mirage_gain ?? 1.0),
    freezeEpoch: Number.isFinite(freezeEpoch) ? freezeEpoch : 12.0,
    prismGain: Number(proj.prism_gain ?? base.prism_gain ?? 1.0),
  };

  const fx2 = {
    foldSeed: Number(proj.fold_seed ?? base.fold_seed ?? 1.0),
    abyssGain: Number(proj.abyss_gain ?? base.abyss_gain ?? 1.0),
    oceanParallaxGain: Number(proj.ocean_parallax_gain ?? base.ocean_parallax_gain ?? 1.0),
    shadowClarity: Number(proj.shadow_clarity ?? base.shadow_clarity ?? 1.0),
  };

  return {
    enabled,
    lonPhaseSlope: Number(proj.lon_phase_slope ?? base.lon_phase_slope ?? 0.45),
    oceanMemoryCarrierFreq: Number(proj.ocean_memory_carrier_freq ?? base.ocean_memory_carrier_freq ?? 36.0),
    mirrorNegativeW,
    anchor,
    stasisFrozenTime,
    tuning,
    fx2,
    zones,
    anomalies,
    fractureIntensity: Math.max(0, Math.min(1, Number(proj.fracture_intensity ?? base.fracture_intensity ?? 0))),
    lawOverride: {
      mode: String(lawOv.mode || "none"),
      quantizeHz: Number(lawOv.quantize_hz ?? 0),
      strength: Math.max(0, Math.min(1, Number(lawOv.strength ?? 0))),
    },
  };
}

export function resolveObserverFilterVec(mode) {
  const m = String(mode || "mortal").trim().toLowerCase();
  if (m === "unfiltered_planes" || m === "transcendent" || m === "unfiltered") {
    return [0.0, 0.45, 1.0, 1.0];
  }
  if (m === "armillary" || m === "lunar_lattice" || m === "cyclic_horizon" || m === "liminal") {
    return [0.25, 0.85, 0.25, 0.65];
  }
  return [1.0, 0.0, 0.0, 0.14];
}

export function evaluateTemporalPointJS(cfg, dir, worldTime = 0, wPhase = 0, observerFilter = [1, 0, 0, 0.14]) {
  const fallback = {
    zoneId: null,
    label: "",
    phaseOperator: "linear_present",
    regimeCode: 0,
    localRate: 1.0,
    phaseOffset: 0.0,
    localTau: Number(worldTime) || 0,
    mirageVis: 0.0,
    instability: 0.0,
    weight: 0.0,
  };
  if (!cfg || !cfg.enabled || !dir || dir.length < 3) return fallback;

  const { lonDeg } = unitDirToLatLon(dir);
  const anchorLonDeg = Number(cfg.anchor?.lonDeg ?? resolveTemporalAnchor(cfg).lonDeg ?? 0);
  const relLonDeg = wrapAngleDeg(lonDeg - anchorLonDeg);

  let domZone = null;
  let domWeight = 0;

  for (const z of cfg.zones) {
    const dot = dir[0] * z.dir[0] + dir[1] * z.dir[1] + dir[2] * z.dir[2];
    const w = smoothstep(z.cosInner - z.featherCosSpan, z.cosInner, dot);
    if (w > domWeight) {
      domWeight = w;
      domZone = z;
    }
  }

  let localRate = 1.0;
  let phaseOffset = (relLonDeg / 180.0) * cfg.lonPhaseSlope;
  let regimeCode = 0;
  let phaseOperator = "linear_present";
  let mirageVis = 0.0;
  let instability = 0.0;
  let label = "";
  let zoneId = null;

  if (domZone && domWeight > 0.02) {
    localRate = 1.0 * (1.0 - domWeight) + domZone.rateScale * domWeight;
    phaseOffset += domZone.phaseOffset * domWeight;
    instability = domZone.instabilityAmp * domWeight;
    if (domWeight >= 0.35) {
      regimeCode = domZone.regimeCode;
      phaseOperator = domZone.phase_operator;
      label = domZone.label;
      zoneId = domZone.zone_id;
    }
    if (domZone.regimeCode === 4) {
      const dw = (Number(wPhase) - domZone.mirageWCenter) / 0.28;
      const wAlign = Math.exp(-(dw * dw));
      const obsReveal = Math.min(1, 0.85 * (observerFilter[2] || 0) + 0.35 * (observerFilter[1] || 0));
      const mirageGain = Math.max(0, Number(cfg.tuning?.mirageGain ?? 1.0));
      mirageVis = Math.max(wAlign, obsReveal) * domWeight * mirageGain;
    }
  }

  const wt = Number(worldTime) || 0;
  let localTau = wt * localRate + phaseOffset;
  if (regimeCode === 3 && domZone && domZone.frozenTime != null) {
    localTau = domZone.frozenTime;
  } else if (regimeCode === 4 && mirageVis < 0.25) {
    localTau = null;
  }

  return {
    zoneId,
    label,
    phaseOperator,
    regimeCode,
    localRate,
    phaseOffset,
    localTau,
    mirageVis,
    instability,
    weight: domWeight,
  };
}

export function evaluateGeodesicVoyage(cfg, startLatLon, endLatLon, worldTime = 0, wPhase = 0, observerFilter = [1, 0, 0, 0.14], steps = 28) {
  const d0 = latLonToUnitDir(startLatLon.latDeg, startLatLon.lonDeg);
  const d1 = latLonToUnitDir(endLatLon.latDeg, endLatLon.lonDeg);
  const dot = Math.max(-1, Math.min(1, d0[0] * d1[0] + d0[1] * d1[1] + d0[2] * d1[2]));
  const omega = Math.acos(dot);
  const sinOmega = Math.sin(omega);

  const points = [];
  const warnings = new Set();
  let prevLon = startLatLon.lonDeg;
  let rateSum = 0;

  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    let dir;
    if (sinOmega < 1e-4) {
      dir = [
        d0[0] * (1 - f) + d1[0] * f,
        d0[1] * (1 - f) + d1[1] * f,
        d0[2] * (1 - f) + d1[2] * f,
      ];
    } else {
      const a = Math.sin((1 - f) * omega) / sinOmega;
      const b = Math.sin(f * omega) / sinOmega;
      dir = [a * d0[0] + b * d1[0], a * d0[1] + b * d1[1], a * d0[2] + b * d1[2]];
    }
    const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    dir = [dir[0] / len, dir[1] / len, dir[2] / len];
    const ll = unitDirToLatLon(dir);
    let dLon = ll.lonDeg - prevLon;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;
    const lonHeading = Math.max(-1, Math.min(1, dLon / 6.0));
    prevLon = ll.lonDeg;

    const sample = evaluateTemporalPointJS(cfg, dir, worldTime, wPhase, observerFilter);
    rateSum += sample.localRate;
    if (sample.regimeCode === 3) warnings.add("stasis_zone");
    if (sample.regimeCode === 4 && sample.mirageVis < 0.35) warnings.add("frame_locked_mirage");
    if (sample.regimeCode === 1) warnings.add("retro_echo_zone");
    if (sample.regimeCode === 2) warnings.add("prograde_zone");

    points.push({
      dir,
      latDeg: ll.latDeg,
      lonDeg: ll.lonDeg,
      arcProgress: f,
      lonHeading,
      sample,
    });
  }

  const startSample = points[0].sample;
  const endSample = points[points.length - 1].sample;
  const deltaTau = (startSample.localTau != null && endSample.localTau != null)
    ? (endSample.localTau - startSample.localTau)
    : null;
  const avgRate = rateSum / Math.max(1, points.length);
  const netLonDelta = wrapAngleDeg(endLatLon.lonDeg - startLatLon.lonDeg);

  return {
    points,
    startSample,
    endSample,
    deltaTau,
    avgRate,
    angularDistanceDeg: omega * RAD2DEG,
    directionKind: netLonDelta < -8 ? "west_past" : (netLonDelta > 8 ? "east_future" : "meridional"),
    warnings: Array.from(warnings),
  };
}
