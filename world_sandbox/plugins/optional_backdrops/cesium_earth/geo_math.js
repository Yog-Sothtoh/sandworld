/**
 * WorldSandbox V3 — Cesium Earth Backdrop Geo Math Helpers
 * Pure geodesic, trajectory interpolation, zone radius evaluation, and LOD tier utilities.
 */

export const EARTH_MEAN_RADIUS_M = 6371008.8;
export const EARTH_MEAN_RADIUS_KM = 6371.0088;

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

/**
 * Great-circle Haversine distance in kilometers.
 */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const phi1 = Number(lat1) * DEG2RAD;
  const phi2 = Number(lat2) * DEG2RAD;
  const dPhi = (Number(lat2) - Number(lat1)) * DEG2RAD;
  const dLam = (Number(lon2) - Number(lon1)) * DEG2RAD;
  const sinDPhi = Math.sin(dPhi * 0.5);
  const sinDLam = Math.sin(dLam * 0.5);
  const a = sinDPhi * sinDPhi + Math.cos(phi1) * Math.cos(phi2) * sinDLam * sinDLam;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_MEAN_RADIUS_KM * c;
}

/**
 * Unit-sphere vector from geodetic (lat, lon) in degrees.
 */
export function latLonToUnitVec(latDeg, lonDeg) {
  const lat = Number(latDeg) * DEG2RAD;
  const lon = Number(lonDeg) * DEG2RAD;
  const cosLat = Math.cos(lat);
  return [cosLat * Math.cos(lon), cosLat * Math.sin(lon), Math.sin(lat)];
}

/**
 * Interpolate along the great circle between two (lat, lon) points with optional parabolic altitude arc.
 * Returns { lat, lon, alt_m }.
 */
export function slerpLatLonAlt(a, b, u, apexAltM = 0) {
  const t = clamp(Number(u) || 0, 0, 1);
  const va = latLonToUnitVec(a.lat, a.lon);
  const vb = latLonToUnitVec(b.lat, b.lon);
  let dot = clamp(va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2], -1, 1);
  const omega = Math.acos(dot);

  let x, y, z;
  if (omega < 1e-6) {
    x = va[0] + (vb[0] - va[0]) * t;
    y = va[1] + (vb[1] - va[1]) * t;
    z = va[2] + (vb[2] - va[2]) * t;
  } else {
    const sinO = Math.sin(omega);
    const w0 = Math.sin((1 - t) * omega) / sinO;
    const w1 = Math.sin(t * omega) / sinO;
    x = va[0] * w0 + vb[0] * w1;
    y = va[1] * w0 + vb[1] * w1;
    z = va[2] * w0 + vb[2] * w1;
  }

  const len = Math.hypot(x, y, z) || 1;
  x /= len;
  y /= len;
  z /= len;

  const lat = Math.asin(clamp(z, -1, 1)) * RAD2DEG;
  const lon = Math.atan2(y, x) * RAD2DEG;
  const baseAltA = Number(a.alt_m) || 0;
  const baseAltB = Number(b.alt_m) || 0;
  const linearAlt = baseAltA + (baseAltB - baseAltA) * t;
  const parabolicLift = apexAltM > 0 ? Math.sin(Math.PI * t) * apexAltM : 0;
  return { lat, lon, alt_m: Math.max(0, linearAlt + parabolicLift) };
}

/**
 * Compute parabolic arc apex height (meters) for long-haul geodesic segments.
 */
export function computeArcApexM(distKm) {
  const distMeters = Math.max(0, Number(distKm) || 0) * 1000;
  return clamp(Math.min(450000, distMeters * 0.045), 35000, 450000);
}

/**
 * Build a 48-point great-circle parabolic arc in Cesium Cartesian3 coordinates.
 */
export function buildGreatCircleArcPositions(Cesium, a, b, segments = 48) {
  const distKm = haversineKm(a.lat, a.lon, b.lat, b.lon);
  const apexM = computeArcApexM(distKm);
  const count = Math.max(4, Math.floor(segments));
  const pts = [];
  for (let i = 0; i <= count; i++) {
    const u = i / count;
    const p = slerpLatLonAlt(a, b, u, apexM);
    pts.push(Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.alt_m));
  }
  return pts;
}

/**
 * Build a surface-hugging polyline in Cesium Cartesian3 coordinates for regional/city segments.
 */
export function buildSurfacePolylinePositions(Cesium, a, b, segments = 12) {
  const count = Math.max(2, Math.floor(segments));
  const pts = [];
  for (let i = 0; i <= count; i++) {
    const u = i / count;
    const p = slerpLatLonAlt(a, b, u, 0);
    // Keep slightly above ellipsoid so polyline never z-fights with imagery
    pts.push(Cesium.Cartesian3.fromDegrees(p.lon, p.lat, Math.max(15, p.alt_m)));
  }
  return pts;
}

/**
 * Build segment geometry metadata for a trajectory definition.
 */
export function buildTrajectorySegments(Cesium, traj) {
  const anchors = Array.isArray(traj?.anchors) ? traj.anchors : [];
  const thresholdKm = Number.isFinite(Number(traj?.arc_threshold_km))
    ? Number(traj.arc_threshold_km)
    : 800;
  const segments = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (
      !Number.isFinite(Number(a?.lat)) ||
      !Number.isFinite(Number(a?.lon)) ||
      !Number.isFinite(Number(b?.lat)) ||
      !Number.isFinite(Number(b?.lon))
    ) {
      continue;
    }
    const distKm = haversineKm(a.lat, a.lon, b.lat, b.lon);
    const isArc = distKm > thresholdKm;
    const positions = isArc
      ? buildGreatCircleArcPositions(Cesium, a, b, 48)
      : buildSurfacePolylinePositions(Cesium, a, b, 12);
    segments.push({
      index: i,
      a,
      b,
      distKm,
      isArc,
      apexM: isArc ? computeArcApexM(distKm) : 0,
      tStart: Number(a.t_start) || 0,
      tTransition: Number.isFinite(Number(a.t_end)) ? Number(a.t_end) : Number(b.t_start) || 0,
      tEnd: Number.isFinite(Number(b.t_end)) ? Number(b.t_end) : Number(b.t_start) || 0,
      positions,
    });
  }
  return segments;
}

/**
 * Sample a trajectory's live 3D position and active segment state at simulation time t.
 * Anchors describe stays [t_start, t_end]; during the tail window of anchor i (or gap between
 * anchor i and i+1), the beacon smoothly transits along the corresponding arc or surface segment.
 */
export function sampleTrajectoryAtTime(Cesium, traj, segments, t) {
  const anchors = Array.isArray(traj?.anchors) ? traj.anchors : [];
  if (anchors.length === 0) return null;

  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  const tFirst = Number(first.t_start) || 0;
  const tLast = Number.isFinite(Number(last.t_end)) ? Number(last.t_end) : Number(last.t_start) || 0;

  if (t <= tFirst) {
    return {
      active: t >= tFirst - 1e-6,
      lat: Number(first.lat),
      lon: Number(first.lon),
      alt_m: Math.max(25, Number(first.alt_m) || 0),
      position: Cesium.Cartesian3.fromDegrees(Number(first.lon), Number(first.lat), Math.max(25, Number(first.alt_m) || 0)),
      activeSegmentIndex: -1,
      anchorIndex: 0,
      label: first.label || traj.name || traj.entity_id,
      container_id: first.container_id || null,
    };
  }

  if (t >= tLast) {
    return {
      active: true,
      lat: Number(last.lat),
      lon: Number(last.lon),
      alt_m: Math.max(25, Number(last.alt_m) || 0),
      position: Cesium.Cartesian3.fromDegrees(Number(last.lon), Number(last.lat), Math.max(25, Number(last.alt_m) || 0)),
      activeSegmentIndex: segments.length - 1,
      anchorIndex: anchors.length - 1,
      label: last.label || traj.name || traj.entity_id,
      container_id: last.container_id || null,
    };
  }

  for (let i = 0; i < anchors.length; i++) {
    const curr = anchors[i];
    const next = anchors[i + 1];
    const cStart = Number(curr.t_start) || 0;
    const cEnd = Number.isFinite(Number(curr.t_end)) ? Number(curr.t_end) : cStart;

    if (t >= cStart && t <= cEnd) {
      if (next) {
        const seg = segments.find((s) => s.index === i);
        const span = Math.max(1e-4, cEnd - cStart);
        // Smoothly glide from curr to next across the final 35% of the anchor window
        // so moving beacons visibly traverse long-haul arcs and regional corridors.
        const transitRatio = seg?.isArc ? 0.55 : 0.35;
        const transitStart = cEnd - span * transitRatio;
        if (t >= transitStart && seg) {
          const u = clamp((t - transitStart) / Math.max(1e-4, cEnd - transitStart), 0, 1);
          const p = slerpLatLonAlt(curr, next, u, seg.apexM);
          const alt = Math.max(25, p.alt_m);
          return {
            active: true,
            lat: p.lat,
            lon: p.lon,
            alt_m: alt,
            position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, alt),
            activeSegmentIndex: i,
            anchorIndex: i,
            label: next.label || curr.label || traj.name || traj.entity_id,
            container_id: next.container_id || curr.container_id || null,
          };
        }
      }
      const alt = Math.max(25, Number(curr.alt_m) || 0);
      return {
        active: true,
        lat: Number(curr.lat),
        lon: Number(curr.lon),
        alt_m: alt,
        position: Cesium.Cartesian3.fromDegrees(Number(curr.lon), Number(curr.lat), alt),
        activeSegmentIndex: i > 0 ? i - 1 : 0,
        anchorIndex: i,
        label: curr.label || traj.name || traj.entity_id,
        container_id: curr.container_id || null,
      };
    }

    // Gap between curr.t_end and next.t_start
    if (next) {
      const nStart = Number(next.t_start) || cEnd;
      if (t > cEnd && t < nStart) {
        const seg = segments.find((s) => s.index === i);
        const u = clamp((t - cEnd) / Math.max(1e-4, nStart - cEnd), 0, 1);
        const p = slerpLatLonAlt(curr, next, u, seg?.apexM || 0);
        const alt = Math.max(25, p.alt_m);
        return {
          active: true,
          lat: p.lat,
          lon: p.lon,
          alt_m: alt,
          position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, alt),
          activeSegmentIndex: i,
          anchorIndex: i,
          label: next.label || curr.label || traj.name || traj.entity_id,
          container_id: next.container_id || curr.container_id || null,
        };
      }
    }
  }

  return {
    active: true,
    lat: Number(first.lat),
    lon: Number(first.lon),
    alt_m: Math.max(25, Number(first.alt_m) || 0),
    position: Cesium.Cartesian3.fromDegrees(Number(first.lon), Number(first.lat), Math.max(25, Number(first.alt_m) || 0)),
    activeSegmentIndex: 0,
    anchorIndex: 0,
    label: first.label || traj.name || traj.entity_id,
    container_id: first.container_id || null,
  };
}

/**
 * Evaluate a tactical zone's radius (meters) at time t.
 * Supports keyframes piecewise linear interpolation, radius_start_m -> radius_end_m, or static radius_m.
 */
export function evalZoneRadius(zone, t) {
  if (!zone) return 0;
  const keyframes = Array.isArray(zone.keyframes) ? zone.keyframes : null;
  if (keyframes && keyframes.length > 0) {
    const sorted = keyframes
      .filter((k) => Number.isFinite(Number(k?.t)) && Number.isFinite(Number(k?.radius_m)))
      .sort((a, b) => Number(a.t) - Number(b.t));
    if (sorted.length > 0) {
      if (t <= Number(sorted[0].t)) return Math.max(10, Number(sorted[0].radius_m));
      const last = sorted[sorted.length - 1];
      if (t >= Number(last.t)) return Math.max(10, Number(last.radius_m));
      for (let i = 0; i < sorted.length - 1; i++) {
        const k0 = sorted[i];
        const k1 = sorted[i + 1];
        const t0 = Number(k0.t);
        const t1 = Number(k1.t);
        if (t >= t0 && t <= t1) {
          const u = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
          const r0 = Number(k0.radius_m);
          const r1 = Number(k1.radius_m);
          return Math.max(10, r0 + (r1 - r0) * clamp(u, 0, 1));
        }
      }
    }
  }

  const rStart = Number(zone.radius_start_m);
  const rEnd = Number(zone.radius_end_m);
  if (Number.isFinite(rStart) && Number.isFinite(rEnd)) {
    const t0 = Number(zone.t_start) || 0;
    const t1 = Number.isFinite(Number(zone.t_end)) ? Number(zone.t_end) : t0 + 1;
    const u = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 1;
    return Math.max(10, rStart + (rEnd - rStart) * u);
  }

  return Math.max(10, Number(zone.radius_m) || 1000);
}

/**
 * Resolve landmark LOD tier ("1" | "2" | "3") generically from explicit attributes or entity type.
 */
export function resolveLandmarkTier(node, geo) {
  const explicit =
    node?.attrs?.lod_tier ??
    node?.attrs?.tier ??
    geo?.lod_tier ??
    geo?.tier ??
    node?.lod_tier ??
    node?.visual_binding?.state_params?.lod_tier;

  if (explicit !== undefined && explicit !== null) {
    const num = Number(explicit);
    if (num === 1 || num === 2 || num === 3) return String(num);
  }

  const type = String(node?.entity_type || node?.type || "").toLowerCase();
  if (
    type === "city" ||
    type === "capital" ||
    type === "region" ||
    type === "continent" ||
    type === "nation" ||
    type === "megacity"
  ) {
    return "1";
  }
  if (
    type === "military_base" ||
    type === "base" ||
    type === "airport" ||
    type === "port" ||
    type === "district" ||
    type === "hub" ||
    type === "station" ||
    type === "zone"
  ) {
    return "2";
  }
  if (node?.is_container || Number(node?.children_count) > 0) {
    return "2";
  }
  return "3";
}
