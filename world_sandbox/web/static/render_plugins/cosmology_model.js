/**
 * Unified Cosmology Geometry Data Model (v2.0)
 *
 * Strictly decouples underlying cosmological state from mortal / higher-dimensional
 * observation and projection rules. Pure generic mathematical & topological model;
 * zero hardcoded domain/IP terms.
 *
 * Three Orthogonal Underlying Tables:
 *   1. Topology  — Branched covering π: E -> M (sheet index), active/collapsed
 *                  branch points (towers), dense-adjacency permeability condition.
 *   2. Metric    — Local tension T(x), curvature κ(x), permeability P(x), analytical
 *                  refractive-index gradient, and Dual-Atlas Conformal Inversion
 *                  parameterized by (R, P, Q ∈ SO(4)).
 *   3. Ontology  — Independent real-valued reality-grade field φ(x) ∈ ℝ, strictly
 *                  decoupled from the 4th spatial coordinate w.
 *
 * Three Higher-Dimensional Interactive State Machines:
 *   1. Independent Q ∈ SO(4) 4×4 orthogonal rotation matrix (6 planes: XY, XZ, YZ, XW, YW, ZW).
 *   2. Parallel Transport & Geometric Phase (Holonomy, ∇_γ̇ V = 0) along curved-space camera paths.
 *   3. Perceptual Hysteresis (6.5 s smooth decay when returning from high-dim to mortal state).
 */

export const DEFAULT_BRANCH_POINTS = Object.freeze([
  { id: 'prime_axis', x: 0.0, z: 0.0, height: 31.0, funnelDepth: 4.5, funnelWidth: 2.45, isPrime: true },
  { id: 'branch_nw', x: -7.4, z: -3.2, height: 18.5, funnelDepth: 2.7, funnelWidth: 1.90, isPrime: false },
  { id: 'branch_ne', x: 7.0, z: -4.4, height: 17.6, funnelDepth: 2.5, funnelWidth: 1.82, isPrime: false },
  { id: 'branch_sw', x: -4.8, z: 6.8, height: 17.2, funnelDepth: 2.6, funnelWidth: 1.82, isPrime: false },
  { id: 'branch_se', x: 6.4, z: 5.6, height: 18.0, funnelDepth: 2.6, funnelWidth: 1.85, isPrime: false },
]);

const SO4_PLANE_AXES = Object.freeze({
  XY: [0, 1],
  XZ: [0, 2],
  YZ: [1, 2],
  XW: [0, 3],
  YW: [1, 3],
  ZW: [2, 3],
});

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3.0 - 2.0 * t);
}

function createIdentityMat4() {
  const m = new Float32Array(16);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
  return m;
}

/**
 * Column-major 4x4 Gram-Schmidt re-orthonormalization to keep Q ∈ SO(4) exact.
 */
function orthonormalizeSO4(m) {
  // Columns c0, c1, c2, c3 (column j occupies indices 4*j .. 4*j+3)
  for (let col = 0; col < 4; col++) {
    const o = col * 4;
    for (let prev = 0; prev < col; prev++) {
      const p = prev * 4;
      const dot = m[o] * m[p] + m[o + 1] * m[p + 1] + m[o + 2] * m[p + 2] + m[o + 3] * m[p + 3];
      m[o] -= dot * m[p];
      m[o + 1] -= dot * m[p + 1];
      m[o + 2] -= dot * m[p + 2];
      m[o + 3] -= dot * m[p + 3];
    }
    const len = Math.hypot(m[o], m[o + 1], m[o + 2], m[o + 3]);
    if (len > 1e-8) {
      const inv = 1.0 / len;
      m[o] *= inv;
      m[o + 1] *= inv;
      m[o + 2] *= inv;
      m[o + 3] *= inv;
    } else {
      m[o] = col === 0 ? 1 : 0;
      m[o + 1] = col === 1 ? 1 : 0;
      m[o + 2] = col === 2 ? 1 : 0;
      m[o + 3] = col === 3 ? 1 : 0;
    }
  }
}

/**
 * Apply an elementary Givens rotation in one of the 6 planes of ℝ⁴:
 * Q <- G_plane(angleRad) * Q  (column-major Float32Array(16))
 */
export function rotateSO4(model, plane, angleRad) {
  if (!model || !model.so4Matrix) return model?.so4Matrix || null;
  const key = String(plane || 'XW').trim().toUpperCase();
  const axes = SO4_PLANE_AXES[key];
  const ang = Number(angleRad);
  if (!axes || !Number.isFinite(ang) || Math.abs(ang) < 1e-9) {
    return model.so4Matrix;
  }

  const [a, b] = axes;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const m = model.so4Matrix;

  // Left-multiply Q by Givens rotation on rows a and b across all 4 columns
  for (let col = 0; col < 4; col++) {
    const idxA = col * 4 + a;
    const idxB = col * 4 + b;
    const va = m[idxA];
    const vb = m[idxB];
    m[idxA] = c * va - s * vb;
    m[idxB] = s * va + c * vb;
  }

  model.so4Angles[key] = (model.so4Angles[key] || 0) + ang;
  model._so4Ops = (model._so4Ops || 0) + 1;
  if (model._so4Ops % 24 === 0) {
    orthonormalizeSO4(m);
  }
  return m;
}

/**
 * Reset Q ∈ SO(4) back to the 4×4 identity matrix.
 */
export function resetSO4(model) {
  if (!model || !model.so4Matrix) return;
  const m = model.so4Matrix;
  m.fill(0);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
  for (const k of Object.keys(SO4_PLANE_AXES)) {
    model.so4Angles[k] = 0;
  }
  model._so4Ops = 0;
}

/**
 * Sample the three orthogonal metric fields at 3D coordinate (x, y, z):
 *   - tension T(x)      ∈ [0, 1+]
 *   - curvature κ(x)    ∈ [0, 1+]
 *   - permeability P(x) ∈ [0, 1]
 * plus analytical refractive-index n(x) and its spatial gradient ∇n(x).
 */
export function sampleMetricFields(model, x, y, z) {
  const px = Number(x) || 0;
  const py = Number(y) || 0;
  const pz = Number(z) || 0;

  const branchPoints = model?.topology?.branchPoints || DEFAULT_BRANCH_POINTS;
  const globalCollapse = clamp01(model?.topology?.collapseFactor ?? 0.0);
  const densePerm = clamp01(model?.topology?.denseAdjacencyPermeability ?? 0.18);
  const invFactor = clamp01(model?.metric?.inversionFactor ?? 0.0);

  let tension = 0.0;
  let curvature = 0.0;
  let gradX = 0.0;
  let gradY = 0.0;
  let gradZ = 0.0;

  for (let i = 0; i < branchPoints.length; i++) {
    const bp = branchPoints[i];
    const dx = px - bp.x;
    const dz = pz - bp.z;
    const r2 = dx * dx + dz * dz;
    const r = Math.sqrt(r2);
    const w = Math.max(0.5, bp.funnelWidth || 2.0);
    const w2 = w * w;
    const bpCollapse = bp.active === false ? 1.0 : globalCollapse;
    const activeTensionScale = 1.0 - bpCollapse * 0.62;

    // Funnel tension potential and Gaussian curvature of the gravity-tension well
    const denom = Math.sqrt(r2 * 0.48 + 0.55);
    const env = Math.exp(-r2 / (w2 * 3.8));
    const localT = ((bp.funnelDepth || 2.5) / denom) * env * activeTensionScale;
    tension += localT;

    // Curvature peaks near active funnel throats and diffuses outward when collapsed
    const spreadW2 = w2 * (1.0 + bpCollapse * 2.2);
    const localK = Math.exp(-r2 / (spreadW2 * 1.6)) * (0.45 + 0.55 * (bp.isPrime ? 1.35 : 0.85));
    curvature += localK * (1.0 - bpCollapse * 0.25) + bpCollapse * 0.35 * Math.exp(-r2 / (spreadW2 * 3.2));

    // Analytical gradient of refractive index n(x) = 1 + α * T(x)
    const dFactor = -localT * (0.48 / (r2 * 0.48 + 0.55) + 2.0 / (w2 * 3.8));
    if (r > 1e-5) {
      gradX += dFactor * dx;
      gradZ += dFactor * dz;
    }
  }

  // Vertical attenuation away from the central porous membrane plane
  const vertAtten = Math.exp(-(py * py) * 0.015);
  tension *= vertAtten;
  curvature *= vertAtten;
  gradY = -2.0 * 0.015 * py * tension;

  // High active tension suppresses permeability; collapse & conformal inversion raise permeability
  const permeability = clamp01(
    densePerm + (1.0 - Math.min(1.0, tension * 0.24)) * 0.28 + globalCollapse * 0.38 + invFactor * 0.25
  );

  const gradScale = model?.metric?.refractionGradientScale ?? 0.22;
  const refractiveIndex = 1.0 + gradScale * tension;

  return {
    tension,
    curvature,
    permeability,
    refractiveIndex,
    gradN: [gradX * gradScale, gradY * gradScale, gradZ * gradScale],
  };
}

/**
 * Dual-Atlas Conformal Spherical Inversion:
 *   I_R(p) = (R² / |p|²) * p
 * Parameterized jointly by inversion radius R, projection pole P, and 4D rotation Q ∈ SO(4).
 * Uses two overlapping coordinate charts (U+ near origin, U- inverted exterior) blended via a
 * smooth C² partition of unity so the origin singularity never tears the mesh.
 */
export function projectDualAtlasInversion(model, p, out = null) {
  const target = out || { x: 0, y: 0, z: 0, chartWeight: 0, chart: 'U+' };
  const px = Number(p?.x ?? p?.[0] ?? 0);
  const py = Number(p?.y ?? p?.[1] ?? 0);
  const pz = Number(p?.z ?? p?.[2] ?? 0);

  const metric = model?.metric || {};
  const invFactor = clamp01(metric.inversionFactor ?? 0.0);
  const R = Math.max(1.0, Number(metric.inversionRadius) || 14.0);
  const pole = metric.projectionPole || [0, 0, 0, 1];
  const m = model?.so4Matrix;

  if (invFactor <= 1e-5) {
    target.x = px;
    target.y = py;
    target.z = pz;
    target.chartWeight = 0.0;
    target.chart = 'U+';
    return target;
  }

  // Lift to ℝ⁴ with pole offset, apply Q ∈ SO(4), then separate into dual charts
  const qx = px - (pole[0] || 0);
  const qy = py - (pole[1] || 0);
  const qz = pz - (pole[2] || 0);
  const qw = (pole[3] ?? 1.0) * 0.25;

  let rx = qx, ry = qy, rz = qz;
  if (m && m.length === 16) {
    rx = m[0] * qx + m[4] * qy + m[8] * qz + m[12] * qw;
    ry = m[1] * qx + m[5] * qy + m[9] * qz + m[13] * qw;
    rz = m[2] * qx + m[6] * qy + m[10] * qz + m[14] * qw;
  }

  const r2 = rx * rx + ry * ry + rz * rz;
  const r = Math.sqrt(r2);
  const normR = r / Math.max(1.0, R);

  // Smooth C² overlap band between Chart U+ (regularized core) and Chart U- (conformal inverse)
  const bandMin = metric.atlasOverlapBand?.[0] ?? 0.18;
  const bandMax = metric.atlasOverlapBand?.[1] ?? 0.65;
  const chartMinusWeight = smoothstep(bandMin, bandMax, normR);

  // Chart U+ (regularized near-origin stereographic cap, prevents blow-up at r -> 0)
  const eps2 = (R * 0.22) * (R * 0.22);
  const regScale = (R * R) / (r2 + eps2);
  const uPlusX = rx * Math.min(regScale, 3.2) * 0.35;
  const uPlusY = -R * 0.42 + ry * 0.45;
  const uPlusZ = rz * Math.min(regScale, 3.2) * 0.35;

  // Chart U- (exact conformal spherical inversion I_R(p) = (R² / |p|²) p)
  const invScale = (R * R) / Math.max(r2, eps2 * 0.25);
  const uMinusX = rx * invScale;
  const uMinusY = ry * invScale;
  const uMinusZ = rz * invScale;

  // Blend dual charts smoothly in overlap annulus, then interpolate by invFactor
  const atlasX = uPlusX * (1.0 - chartMinusWeight) + uMinusX * chartMinusWeight;
  const atlasY = uPlusY * (1.0 - chartMinusWeight) + uMinusY * chartMinusWeight;
  const atlasZ = uPlusZ * (1.0 - chartMinusWeight) + uMinusZ * chartMinusWeight;

  const t = smoothstep(0.0, 1.0, invFactor);
  target.x = px + (atlasX - px) * t;
  target.y = py + (atlasY - py) * t;
  target.z = pz + (atlasZ - pz) * t;
  target.chartWeight = chartMinusWeight;
  target.chart = chartMinusWeight > 0.5 ? 'U-' : 'U+';
  return target;
}

/**
 * Parallel Transport & Holonomy (∇_γ̇ V = 0):
 * Tracks camera displacement along a path γ(t) in the curved metric, integrating the
 * Levi-Civita connection form so traversing a closed loop around curvature wells
 * accumulates a real path-dependent geometric phase Δθ_holonomy.
 */
export function stepHolonomyTransport(model, cameraPos) {
  if (!model || !model.holonomy || !cameraPos) return model?.holonomy?.accumulatedPhase ?? 0.0;

  const cx = Number(cameraPos.x ?? cameraPos[0] ?? 0);
  const cy = Number(cameraPos.y ?? cameraPos[1] ?? 0);
  const cz = Number(cameraPos.z ?? cameraPos[2] ?? 0);
  const hol = model.holonomy;

  if (!hol._initialized) {
    hol.lastCameraPos[0] = cx;
    hol.lastCameraPos[1] = cy;
    hol.lastCameraPos[2] = cz;
    hol._initialized = true;
    return hol.accumulatedPhase;
  }

  const dx = cx - hol.lastCameraPos[0];
  const dy = cy - hol.lastCameraPos[1];
  const dz = cz - hol.lastCameraPos[2];
  const stepLen = Math.hypot(dx, dy, dz);

  if (stepLen > 1e-4 && stepLen < 250.0) {
    // Midpoint position for symmetric integration
    const mx = hol.lastCameraPos[0] + dx * 0.5;
    const my = hol.lastCameraPos[1] + dy * 0.5;
    const mz = hol.lastCameraPos[2] + dz * 0.5;

    // Azimuthal angular sweep around origin (signed area element in XZ plane)
    const rPrev = Math.hypot(hol.lastCameraPos[0], hol.lastCameraPos[2]);
    const rCurr = Math.hypot(cx, cz);
    const crossY = hol.lastCameraPos[2] * cx - hol.lastCameraPos[0] * cz;
    const denom = Math.max(1e-4, rPrev * rCurr);
    const dAzimuth = Math.asin(Math.max(-1.0, Math.min(1.0, crossY / denom)));

    // Elevation cosine contributes solid-angle Gauss-Bonnet holonomy: Δθ = ∬ K dA
    const r3D = Math.max(1e-4, Math.hypot(mx, my, mz));
    const sinElev = Math.abs(my) / r3D;
    const solidAngleDeficit = (1.0 - sinElev);

    // Sample local curvature from the metric table (scaled into the membrane radius)
    const sampleScale = Math.min(1.0, 18.0 / Math.max(18.0, r3D));
    const fields = sampleMetricFields(model, mx * sampleScale, my * sampleScale * 0.25, mz * sampleScale);

    // Effective connection 1-form coupling (curvature + 4D SO(4) twist + collapse perturbation)
    const so4Twist = 1.0 + 0.28 * Math.abs(Math.sin(
      (model.so4Angles.XW || 0) + (model.so4Angles.YW || 0) * 0.7 + (model.so4Angles.ZW || 0) * 0.5
    ));
    const collapseFactor = model.topology?.collapseFactor ?? 0.0;
    const connectionCoeff = (0.32 + fields.curvature * 0.58 + collapseFactor * 0.24) * so4Twist;

    const dPhase = dAzimuth * (0.24 + 0.76 * solidAngleDeficit) * connectionCoeff;
    hol.accumulatedPhase += dPhase;
    hol.pathLength += stepLen;
    hol.loopWindings += dAzimuth / (Math.PI * 2.0);

    // Update transported unit reference vector V(t) in the horizontal tangent plane
    const cosP = Math.cos(hol.accumulatedPhase);
    const sinP = Math.sin(hol.accumulatedPhase);
    const vx0 = hol.initialVec[0];
    const vz0 = hol.initialVec[2];
    hol.referenceVec[0] = vx0 * cosP - vz0 * sinP;
    hol.referenceVec[1] = 0.0;
    hol.referenceVec[2] = vx0 * sinP + vz0 * cosP;

    // Update branched-covering sheet index when winding crosses full 2π around prime branch axis
    if (model.topology) {
      model.topology.windingAngle = (model.topology.windingAngle || 0) + dAzimuth;
      model.topology.sheetIndex = Math.round(model.topology.windingAngle / (Math.PI * 2.0));
    }
  }

  hol.lastCameraPos[0] = cx;
  hol.lastCameraPos[1] = cy;
  hol.lastCameraPos[2] = cz;
  return hol.accumulatedPhase;
}

/**
 * Normalize observer mode string into canonical model perspective ID.
 */
function normalizeObserverMode(mode) {
  const norm = String(mode || 'armillary').trim().toLowerCase();
  if (norm === 'unfiltered_planes' || norm === 'unfiltered' || norm === 'planes' || norm === 'transcendent' || norm === 'omniscient' || norm === 'enlightened') {
    return 'unfiltered_planes';
  }
  if (norm === 'lunar_lattice' || norm === 'lunar' || norm === 'lattice') {
    return 'lunar_lattice';
  }
  if (norm === 'cyclic_horizon' || norm === 'cyclic' || norm === 'horizon' || norm === 'structural' || norm === 'analytical' || norm === 'schematic') {
    return 'cyclic_horizon';
  }
  return 'armillary';
}

/**
 * Switch observer mode & handle perceptual hysteresis trigger when returning
 * from higher-dimensional state (abstraction > 0.6) to mortal state (abstraction < 0.3).
 */
export function setObserverMode(model, mode, options = {}) {
  if (!model || !model.observer) return 'armillary';
  const resolved = normalizeObserverMode(mode);
  const obs = model.observer;
  const prevAbstraction = obs.abstraction;

  if (prevAbstraction > 0.6 || obs.mode === 'unfiltered_planes') {
    obs.wasHighDim = true;
  }

  obs.mode = resolved;
  obs.targetAbstraction = resolved === 'unfiltered_planes' ? 1.0 : 0.0;

  if (options && options.immediate === true) {
    obs.abstraction = obs.targetAbstraction;
    if (obs.wasHighDim && obs.abstraction < 0.3) {
      obs.hysteresis = 1.0;
      obs.hysteresisElapsed = 0.0;
      obs.wasHighDim = false;
    } else if (obs.abstraction > 0.6) {
      obs.wasHighDim = true;
      obs.hysteresis = 0.0;
      obs.hysteresisElapsed = obs.hysteresisDuration;
    }
  }

  return resolved;
}

/**
 * Advance the unified cosmology state machines by dt seconds.
 */
/**
 * Switch local Coordinate Atlas chart index (0 = orthogonal chart, 1 = curved hyperbolic chart)
 * without moving any underlying topological or physical objects.
 */
export function setCoordinateAtlas(model, index, immediate = false) {
  if (!model || !model.metric) return 0;
  const idx = Number(index) >= 0.5 ? 1 : 0;
  if (!model.metric.coordinateAtlas) {
    model.metric.coordinateAtlas = { activeIndex: idx, targetIndex: idx, blend: idx };
  }
  model.metric.coordinateAtlas.targetIndex = idx;
  model.metric.coordinateAtlas.activeIndex = idx;
  if (immediate) {
    model.metric.coordinateAtlas.blend = idx;
  }
  return idx;
}

/**
 * Evaluate visibility weight [0, 1] for a 3D surface anchor A = (lambda, phi, h)
 * based on its reality-branch affiliation and current W phase / realityMode.
 * Generic: zero hardcoded IP names.
 */
export function evaluateAnchorBranchWeight(anchor, wPhase = 0.0, realityMode = 'mortal') {
  const branch = String(anchor?.realityBranch || anchor?.reality_branch || anchor?.branch || 'mortal_prime').toLowerCase();
  if (branch === 'universal' || branch === 'shared' || branch === 'cosmological') {
    return 1.0;
  }
  const w = Number.isFinite(Number(wPhase)) ? Number(wPhase) : 0.0;
  if (branch === 'adjacent' || branch === 'mirror' || branch === 'inverted') {
    return w < -0.05 ? smoothstep(-0.05, -0.22, w) : 0.0;
  }
  // Default mortal_prime surface structures fade out cleanly when W < -0.05
  if (realityMode === 'adjacent' || realityMode === 'inverted') {
    return 0.0;
  }
  if (w < -0.05) {
    // smoothstep(-0.22, -0.05, w): 1.0 at w=-0.05, 0.0 at w<=-0.22
    return smoothstep(-0.22, -0.05, w);
  }
  return 1.0;
}

export function stepCosmologyModel(model, dt = 0.016, context = {}) {
  if (!model) return model;
  const safeDt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0.0, dt)) : 0.016;
  model.time += safeDt;

  // 1. Topology: smooth collapse factor toward target towerState
  const topo = model.topology;
  if (context.towerState !== undefined) {
    topo.towerState = context.towerState === 'collapsed' ? 'collapsed' : 'active';
  }
  const targetCollapse = topo.towerState === 'collapsed' ? 1.0 : 0.0;
  const collapseRate = context.immediate ? 1.0 : Math.min(1.0, safeDt * 4.0);
  topo.collapseFactor += (targetCollapse - topo.collapseFactor) * collapseRate;
  for (let i = 0; i < topo.branchPoints.length; i++) {
    topo.branchPoints[i].active = topo.towerState !== 'collapsed';
    topo.branchPoints[i].collapseFactor = topo.collapseFactor;
  }

  // 2. Metric: optional context overrides
  if (context.inversionFactor !== undefined) {
    model.metric.inversionFactor = clamp01(Number(context.inversionFactor));
  }
  if (context.inversionRadius !== undefined) {
    model.metric.inversionRadius = Math.max(2.0, Number(context.inversionRadius) || 14.0);
  }

  // 3. Observer abstraction & Perceptual Hysteresis (~6.5s smooth decay on return to mortal)
  const obs = model.observer;
  if (context.abstraction !== undefined) {
    obs.targetAbstraction = clamp01(Number(context.abstraction));
  }
  const absLerp = context.immediate ? 1.0 : (safeDt > 0 ? (1.0 - Math.exp(-safeDt * 4.2)) : 1.0);
  obs.abstraction += (obs.targetAbstraction - obs.abstraction) * absLerp;
  if (Math.abs(obs.targetAbstraction - obs.abstraction) < 0.0005) {
    obs.abstraction = obs.targetAbstraction;
  }

  if (obs.abstraction > 0.6) {
    obs.wasHighDim = true;
    obs.hysteresis = 0.0;
    obs.hysteresisElapsed = obs.hysteresisDuration;
  } else if (obs.wasHighDim && obs.abstraction < 0.3) {
    // Trigger perceptual hysteresis upon returning to mortal cognition
    obs.hysteresis = 1.0;
    obs.hysteresisElapsed = 0.0;
    obs.wasHighDim = false;
  }

  if (obs.hysteresis > 0.0 && safeDt > 0) {
    obs.hysteresisElapsed += safeDt;
    const duration = Math.max(1.0, obs.hysteresisDuration || 6.5);
    const u = clamp01(obs.hysteresisElapsed / duration);
    // Smooth perceptual decay curve (gentle lingering afterimage, zero abrupt cut)
    const smoothDrop = 1.0 - (u * u * (3.0 - 2.0 * u));
    obs.hysteresis = u >= 1.0 ? 0.0 : smoothDrop * Math.exp(-u * 0.45);
    if (obs.hysteresis < 0.002) {
      obs.hysteresis = 0.0;
    }
  }

  // 4. Holonomy parallel transport along camera trajectory
  if (context.camera && context.camera.position) {
    stepHolonomyTransport(model, context.camera.position);
  } else if (context.cameraPos) {
    stepHolonomyTransport(model, context.cameraPos);
  }

  // 5. Smooth Coordinate Atlas index transition (underlying objects remain stationary)
  if (model.metric && model.metric.coordinateAtlas) {
    const atlas = model.metric.coordinateAtlas;
    if (context.atlasIndex !== undefined) {
      atlas.targetIndex = Number(context.atlasIndex) >= 0.5 ? 1 : 0;
      atlas.activeIndex = atlas.targetIndex;
    }
    const atlasLerp = context.immediate ? 1.0 : (safeDt > 0 ? (1.0 - Math.exp(-safeDt * 4.8)) : 1.0);
    atlas.blend += (atlas.targetIndex - atlas.blend) * atlasLerp;
    if (Math.abs(atlas.targetIndex - atlas.blend) < 0.001) {
      atlas.blend = atlas.targetIndex;
    }
  }

  // 6. Observation-Driven Revelation state (restrained in distant orbit; reveals on approach/focus/orbit)
  if (model.observation) {
    const ob = model.observation;
    const camPos = context.camera?.position || context.cameraPos;
    if (context.focusPosition) {
      ob.focusPosition[0] = Number(context.focusPosition.x ?? context.focusPosition[0] ?? 0);
      ob.focusPosition[1] = Number(context.focusPosition.y ?? context.focusPosition[1] ?? 0);
      ob.focusPosition[2] = Number(context.focusPosition.z ?? context.focusPosition[2] ?? 0);
    } else if (context.controls?.target) {
      ob.focusPosition[0] = Number(context.controls.target.x ?? 0);
      ob.focusPosition[1] = Number(context.controls.target.y ?? 0);
      ob.focusPosition[2] = Number(context.controls.target.z ?? 0);
    }
    if (context.viewDirection) {
      ob.viewDirection[0] = Number(context.viewDirection.x ?? context.viewDirection[0] ?? 0);
      ob.viewDirection[1] = Number(context.viewDirection.y ?? context.viewDirection[1] ?? 0);
      ob.viewDirection[2] = Number(context.viewDirection.z ?? context.viewDirection[2] ?? -1);
    } else if (camPos) {
      const dx = ob.focusPosition[0] - Number(camPos.x ?? camPos[0] ?? 0);
      const dy = ob.focusPosition[1] - Number(camPos.y ?? camPos[1] ?? 0);
      const dz = ob.focusPosition[2] - Number(camPos.z ?? camPos[2] ?? 0);
      const dLen = Math.hypot(dx, dy, dz) || 1.0;
      ob.viewDirection[0] = dx / dLen;
      ob.viewDirection[1] = dy / dLen;
      ob.viewDirection[2] = dz / dLen;
    }

    let proxTarget = 0.22;
    if (camPos) {
      const dist = Math.hypot(
        Number(camPos.x ?? camPos[0] ?? 0) - ob.focusPosition[0],
        Number(camPos.y ?? camPos[1] ?? 0) - ob.focusPosition[1],
        Number(camPos.z ?? camPos[2] ?? 0) - ob.focusPosition[2]
      );
      proxTarget = clamp01(1.0 - smoothstep(14.0, 56.0, dist));
    }
    const orbitTarget = clamp01(Math.abs(model.holonomy?.accumulatedPhase || 0) * 0.38 + (model.holonomy?.pathLength || 0) * 0.012);
    const rate = context.immediate ? 1.0 : (safeDt > 0 ? (1.0 - Math.exp(-safeDt * 3.5)) : 1.0);
    ob.proximityWeight += (proxTarget - ob.proximityWeight) * rate;
    ob.orbitExcitation += (orbitTarget - ob.orbitExcitation) * rate;

    const targetOptDepth = context.opticalDepth !== undefined
      ? clamp01(Number(context.opticalDepth))
      : clamp01(0.18 + ob.proximityWeight * 0.62 + obs.abstraction * 0.20);
    const targetPhaseMem = context.phaseMemory !== undefined
      ? clamp01(Number(context.phaseMemory))
      : clamp01(ob.orbitExcitation * 0.72 + obs.hysteresis * 0.45);
    const targetTempAcc = context.temporalAccess !== undefined
      ? clamp01(Number(context.temporalAccess))
      : clamp01(Math.max(obs.abstraction * 0.85, ob.proximityWeight * 0.65 + ob.orbitExcitation * 0.35));

    ob.opticalDepth += (targetOptDepth - ob.opticalDepth) * rate;
    ob.phaseMemory += (targetPhaseMem - ob.phaseMemory) * rate;
    ob.temporalAccess += (targetTempAcc - ob.temporalAccess) * rate;
    ob.revelation = clamp01(0.16 + 0.52 * ob.opticalDepth + 0.32 * ob.phaseMemory + 0.28 * obs.abstraction);

    if (context.realityMode !== undefined) {
      ob.realityMode = String(context.realityMode);
    } else if (context.wPhase !== undefined && Number(context.wPhase) < -0.05) {
      ob.realityMode = 'adjacent';
    } else if (obs.abstraction > 0.6) {
      ob.realityMode = 'high_dim';
    } else if (obs.mode === 'lunar_lattice' || obs.mode === 'cyclic_horizon') {
      ob.realityMode = 'liminal';
    } else {
      ob.realityMode = 'mortal';
    }
  }

  return model;
}

/**
 * Factory creating a self-contained Unified Cosmology Model instance.
 */
export function createCosmologyModel(options = {}) {
  const branchPoints = (Array.isArray(options.branchPoints) && options.branchPoints.length > 0
    ? options.branchPoints
    : DEFAULT_BRANCH_POINTS
  ).map((bp) => ({
    ...bp,
    active: options.towerState !== 'collapsed',
    collapseFactor: options.towerState === 'collapsed' ? 1.0 : 0.0,
    cassonDepth: 4,
  }));

  const initialMode = normalizeObserverMode(options.mode || 'armillary');
  const initialAbstraction = options.abstraction !== undefined
    ? clamp01(Number(options.abstraction))
    : (initialMode === 'unfiltered_planes' ? 1.0 : 0.0);

  const model = {
    version: '2.0',
    time: 0.0,

    // Table 1: Topology (Branched Covering π: E -> M, Branch Points, Dense Adjacency)
    topology: {
      sheetIndex: 0,
      windingAngle: 0.0,
      towerState: options.towerState === 'collapsed' ? 'collapsed' : 'active',
      collapseFactor: options.towerState === 'collapsed' ? 1.0 : 0.0,
      denseAdjacencyPermeability: clamp01(options.denseAdjacencyPermeability ?? 0.18),
      branchPoints,
    },

    // Table 2: Metric (T(x), κ(x), P(x), Dual-Atlas Conformal Inversion (R, P, Q))
    metric: {
      inversionRadius: Number(options.inversionRadius) || 14.0,
      inversionFactor: clamp01(options.inversionFactor ?? 0.0),
      projectionPole: [0.0, 0.0, 0.0, 1.0],
      atlasOverlapBand: [0.18, 0.65],
      refractionGradientScale: 0.22,
      coordinateAtlas: {
        activeIndex: Number(options.atlasIndex) >= 0.5 ? 1 : 0,
        targetIndex: Number(options.atlasIndex) >= 0.5 ? 1 : 0,
        blend: Number(options.atlasIndex) >= 0.5 ? 1.0 : 0.0,
      },
    },

    // Table 3: Ontology (Independent real scalar reality-grade field φ(x) ∈ ℝ, decoupled from w)
    ontology: {
      strictlyDecoupledFromW: true,
      baseLevel: 1.0,
      archetypalHorizon: 4.0,
      voidFloor: -1.0,
      sampleLevel(x, y, z) {
        const r = Math.hypot(Number(x) || 0, Number(y) || 0, Number(z) || 0);
        // Independent scalar ontological gradient: finite world core -> void boundary -> archetypal exterior
        const coreWeight = Math.exp(-(r * r) / (18.0 * 18.0));
        const horizonLift = smoothstep(26.0, 95.0, r);
        return this.voidFloor * (1.0 - coreWeight) * (1.0 - horizonLift)
             + this.baseLevel * coreWeight
             + this.archetypalHorizon * horizonLift;
      },
    },

    // State Machine 1: Independent Q ∈ SO(4) 4D Rotation
    so4Matrix: createIdentityMat4(),
    so4Angles: { XY: 0, XZ: 0, YZ: 0, XW: 0, YW: 0, ZW: 0 },
    _so4Ops: 0,

    // State Machine 2: Parallel Transport & Geometric Phase (Holonomy, ∇_γ̇ V = 0)
    holonomy: {
      initialVec: [1.0, 0.0, 0.0],
      referenceVec: [1.0, 0.0, 0.0],
      accumulatedPhase: Number(options.initialHolonomyPhase) || 0.0,
      pathLength: 0.0,
      loopWindings: 0.0,
      lastCameraPos: [0.0, 0.0, 0.0],
      _initialized: false,
    },

    // State Machine 3b: Observation-Driven Revelation (proximity, focus, orbit)
    observation: {
      focusPosition: [0.0, 0.0, 0.0],
      viewDirection: [0.0, 0.0, -1.0],
      opticalDepth: initialAbstraction > 0.5 ? 0.65 : 0.18,
      phaseMemory: 0.0,
      temporalAccess: initialAbstraction > 0.5 ? 0.85 : 0.15,
      realityMode: initialMode === 'unfiltered_planes' ? 'high_dim' : 'mortal',
      proximityWeight: 0.20,
      orbitExcitation: 0.0,
      revelation: initialAbstraction > 0.5 ? 0.88 : 0.22,
    },

    // State Machine 3: Observer & Perceptual Hysteresis (~6.5s decay)
    observer: {
      mode: initialMode,
      abstraction: initialAbstraction,
      targetAbstraction: initialAbstraction,
      wasHighDim: initialAbstraction > 0.6,
      hysteresis: 0.0,
      hysteresisDuration: Number(options.hysteresisDuration) || 6.5,
      hysteresisElapsed: Number(options.hysteresisDuration) || 6.5,
    },

    // Convenience methods bound directly on the model for clean inspection & control
    rotateSO4(plane, angleRad) {
      return rotateSO4(model, plane, angleRad);
    },
    resetSO4() {
      resetSO4(model);
    },
    sampleMetricFields(x, y, z) {
      return sampleMetricFields(model, x, y, z);
    },
    projectDualAtlasInversion(p, out) {
      return projectDualAtlasInversion(model, p, out);
    },
    setObserverMode(mode, opts) {
      return setObserverMode(model, mode, opts);
    },
    setCoordinateAtlas(index, immediate = false) {
      return setCoordinateAtlas(model, index, immediate);
    },
    filterGeographicAnchor(anchor, wPhase = 0.0) {
      return evaluateAnchorBranchWeight(anchor, wPhase, model.observation?.realityMode);
    },
    setTowerState(towerState, immediate = false) {
      model.topology.towerState = towerState === 'collapsed' ? 'collapsed' : 'active';
      if (immediate) {
        model.topology.collapseFactor = model.topology.towerState === 'collapsed' ? 1.0 : 0.0;
        for (let i = 0; i < model.topology.branchPoints.length; i++) {
          model.topology.branchPoints[i].active = model.topology.towerState !== 'collapsed';
          model.topology.branchPoints[i].collapseFactor = model.topology.collapseFactor;
        }
      }
    },
    setInversionFactor(val) {
      model.metric.inversionFactor = clamp01(Number(val));
    },
    setHysteresis(val) {
      const clamped = clamp01(Number(val));
      model.observer.hysteresis = clamped;
      const dur = Math.max(1.0, model.observer.hysteresisDuration || 6.5);
      if (clamped <= 0.002) {
        model.observer.hysteresisElapsed = dur;
        return;
      }
      if (clamped >= 0.998) {
        model.observer.hysteresisElapsed = 0.0;
        return;
      }
      // Binary-search exact u in [0, 1] such that (1 - smoothstep(u)) * exp(-0.45*u) == clamped
      let lo = 0.0, hi = 1.0;
      for (let i = 0; i < 16; i++) {
        const mid = 0.5 * (lo + hi);
        const f = (1.0 - mid * mid * (3.0 - 2.0 * mid)) * Math.exp(-mid * 0.45);
        if (f > clamped) lo = mid;
        else hi = mid;
      }
      model.observer.hysteresisElapsed = 0.5 * (lo + hi) * dur;
    },
    setHolonomyPhase(rad) {
      const a = Number(rad) || 0.0;
      model.holonomy.accumulatedPhase = a;
      model.holonomy.referenceVec[0] = Math.cos(a);
      model.holonomy.referenceVec[1] = 0.0;
      model.holonomy.referenceVec[2] = Math.sin(a);
    },
    getState() {
      return {
        version: model.version,
        time: model.time,
        mode: model.observer.mode,
        abstraction: model.observer.abstraction,
        hysteresis: model.observer.hysteresis,
        towerState: model.topology.towerState,
        collapseFactor: model.topology.collapseFactor,
        sheetIndex: model.topology.sheetIndex,
        inversionFactor: model.metric.inversionFactor,
        inversionRadius: model.metric.inversionRadius,
        so4Angles: { ...model.so4Angles },
        holonomyPhase: model.holonomy.accumulatedPhase,
        holonomyReferenceVec: [...model.holonomy.referenceVec],
        coordinateAtlasIndex: model.metric.coordinateAtlas?.activeIndex ?? 0,
        coordinateAtlasBlend: model.metric.coordinateAtlas?.blend ?? 0.0,
        observation: {
          ...model.observation,
          focusPosition: [...model.observation.focusPosition],
          viewDirection: [...model.observation.viewDirection],
        },
      };
    },
  };

  return model;
}
