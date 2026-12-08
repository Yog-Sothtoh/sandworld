/**
 * Generic Cube-Sphere Quadtree CDLOD Planetary Math & Procedural Detail Engine (Zero Hardcoding).
 *
 * Pure ES module with zero external dependencies:
 *  - Analytical spherified cube-to-sphere projection (`cubeToSphere`, `cubeFaceUVToSphere`,
 *    `cubeFaceUVToUnitDir`) for minimal area distortion and uniform vertex distribution across
 *    all 6 cube faces.
 *  - Mutually inverse spherical coordinate transforms (`latLonToUnitDir`, `unitDirToLatLon`,
 *    `sphereToEquirectUV`) aligned with standard equirectangular cartography.
 *  - Dual-mode 8-bit grayscale & 16-bit RG (`decodeHeightRG`) Catmull-Rom bicubic equirectangular
 *    heightmap sampler (`sampleHeightImage`) and regional high-resolution detail heightmap blender
 *    (`sampleDetailRegions`) supporting `{ lat_min, lat_max, lon_min, lon_max }` and
 *    `{ lat_south, lat_north, lon_west, lon_east }`, antimeridian ±180° wrapping, `min_alt`/`max_alt`
 *    windows, `elevation_scale`/`elevation_bias`, AABB fast rejection, and C2 quintic feathering.
 *  - Deterministic CPU 3D gradient noise, Ridged Multifractal FBM, and 3D Domain Warping
 *    (`evalProceduralDetail`) with soft attenuation inside high-priority 16-bit detail regions.
 */

export const DEG2RAD = Math.PI / 180.0;
export const RAD2DEG = 180.0 / Math.PI;
export const TWO_PI = Math.PI * 2.0;

/**
 * Six orthonormal cube-face frames oriented so `cross(right, up) === normal` (outward).
 * Face order: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z.
 */
export const CUBE_FACES = Object.freeze([
  Object.freeze({ id: 0, name: "+X", normal: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] }),
  Object.freeze({ id: 1, name: "-X", normal: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] }),
  Object.freeze({ id: 2, name: "+Y", normal: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] }),
  Object.freeze({ id: 3, name: "-Y", normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] }),
  Object.freeze({ id: 4, name: "+Z", normal: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] }),
  Object.freeze({ id: 5, name: "-Z", normal: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] }),
]);

export function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

export function smoothstep(edge0, edge1, x) {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-12) return x < edge0 ? 0.0 : 1.0;
  const t = clamp((x - edge0) / denom, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

export function quinticSmoothstep(t) {
  const x = clamp(t, 0.0, 1.0);
  return x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}

/**
 * Normalize longitude in degrees to [-180, 180].
 */
export function normalizeLonDeg(lonDeg) {
  let lon = Number(lonDeg);
  if (!Number.isFinite(lon)) return 0.0;
  lon = ((lon + 180.0) % 360.0 + 360.0) % 360.0 - 180.0;
  if (lon === -180.0 && Number(lonDeg) > 0.0) return 180.0;
  return lon;
}

/**
 * Decode 16-bit height packed across Red (high byte) and Green (low byte) channels.
 * Preserves 65536 discrete levels while remaining 100% compatible with 8-bit grayscale when G=0.
 *
 * @param {number} r Red channel [0..255]
 * @param {number} g Green channel [0..255]
 * @returns {number} Normalized height in [0, 1]
 */
export function decodeHeightRG(r, g) {
  const hi = Number(r) || 0;
  const lo = Number(g) || 0;
  return clamp(hi / 255.0 + lo / 65535.0, 0.0, 1.0);
}

/**
 * Analytical spherified cube mapping (Nowell / McGuire) mapping a point on the unit cube
 * [-1, 1]^3 onto the unit sphere with minimal corner distortion and exact unit length.
 *
 * @param {number} x Cube X coordinate in [-1, 1]
 * @param {number} y Cube Y coordinate in [-1, 1]
 * @param {number} z Cube Z coordinate in [-1, 1]
 * @param {{x:number, y:number, z:number}|null} [out] Optional target object to avoid allocation
 * @returns {{x:number, y:number, z:number}} Unit vector on sphere
 */
export function cubeToSphere(x, y, z, out = null) {
  const x2 = x * x;
  const y2 = y * y;
  const z2 = z * z;
  let sx = x * Math.sqrt(Math.max(0.0, 1.0 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3.0));
  let sy = y * Math.sqrt(Math.max(0.0, 1.0 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3.0));
  let sz = z * Math.sqrt(Math.max(0.0, 1.0 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3.0));
  const len = Math.hypot(sx, sy, sz);
  if (len > 1e-12) {
    const inv = 1.0 / len;
    sx *= inv;
    sy *= inv;
    sz *= inv;
  } else {
    sx = 0.0;
    sy = 1.0;
    sz = 0.0;
  }
  if (out) {
    out.x = sx;
    out.y = sy;
    out.z = sz;
    return out;
  }
  return { x: sx, y: sy, z: sz };
}

/**
 * Map a 2D face-local coordinate (u, v) in [-1, 1]^2 on one of the 6 cube faces onto the unit sphere.
 *
 * @param {number} faceIndex Integer in [0..5]
 * @param {number} u Face local right coordinate in [-1, 1]
 * @param {number} v Face local up coordinate in [-1, 1]
 * @param {{x:number, y:number, z:number}|null} [out]
 * @returns {{x:number, y:number, z:number}}
 */
export function cubeFaceUVToSphere(faceIndex, u, v, out = null) {
  const f = CUBE_FACES[faceIndex] || CUBE_FACES[0];
  const n = f.normal;
  const r = f.right;
  const up = f.up;
  const cx = n[0] + u * r[0] + v * up[0];
  const cy = n[1] + u * r[1] + v * up[1];
  const cz = n[2] + u * r[2] + v * up[2];
  return cubeToSphere(cx, cy, cz, out);
}

/**
 * Alias for `cubeFaceUVToSphere`.
 */
export const cubeFaceUVToUnitDir = cubeFaceUVToSphere;

/**
 * Convert geographic latitude / longitude (degrees) to a unit sphere direction.
 * Convention: +Y = North Pole (+90°), +Z = Prime Meridian (0° lat, 0° lon), +X = +90°E.
 *
 * @param {number} latDeg Latitude in degrees [-90, 90]
 * @param {number} lonDeg Longitude in degrees [-180, 180]
 * @param {{x:number, y:number, z:number}|null} [out]
 * @returns {{x:number, y:number, z:number}}
 */
export function latLonToUnitDir(latDeg, lonDeg, out = null) {
  const lat = clamp(Number(latDeg) || 0, -90.0, 90.0) * DEG2RAD;
  const lon = (Number(lonDeg) || 0) * DEG2RAD;
  const cosLat = Math.cos(lat);
  const x = cosLat * Math.sin(lon);
  const y = Math.sin(lat);
  const z = cosLat * Math.cos(lon);
  if (out) {
    out.x = x;
    out.y = y;
    out.z = z;
    return out;
  }
  return { x, y, z };
}

/**
 * Convert a unit sphere direction (nx, ny, nz) to geographic latitude / longitude in degrees.
 * Exact inverse of `latLonToUnitDir`.
 *
 * @param {number} nx
 * @param {number} ny
 * @param {number} nz
 * @param {{lat:number, lon:number}|null} [out]
 * @returns {{lat:number, lon:number}}
 */
export function unitDirToLatLon(nx, ny, nz, out = null) {
  const len = Math.hypot(nx, ny, nz);
  const inv = len > 1e-12 ? 1.0 / len : 1.0;
  const ux = nx * inv;
  const uy = clamp(ny * inv, -1.0, 1.0);
  const uz = nz * inv;
  const lat = Math.asin(uy) * RAD2DEG;
  const lon = Math.atan2(ux, uz) * RAD2DEG;
  if (out) {
    out.lat = lat;
    out.lon = lon;
    return out;
  }
  return { lat, lon };
}

/**
 * Convert a unit sphere direction (nx, ny, nz) to equirectangular UV coordinates.
 * `u` wraps periodically in [0, 1) with lon = 0° at u = 0.5.
 * `v` is image-space top-down in [0, 1] (0 = North Pole +90°, 1 = South Pole -90°).
 *
 * @param {number} nx
 * @param {number} ny
 * @param {number} nz
 * @param {{u:number, v:number}|null} [out]
 * @returns {{u:number, v:number}}
 */
export function sphereToEquirectUV(nx, ny, nz, out = null) {
  const len = Math.hypot(nx, ny, nz);
  const inv = len > 1e-12 ? 1.0 / len : 1.0;
  const ux = nx * inv;
  const uy = clamp(ny * inv, -1.0, 1.0);
  const uz = nz * inv;
  let u = Math.atan2(ux, uz) / TWO_PI + 0.5;
  u = u - Math.floor(u);
  const v = clamp(0.5 - Math.asin(uy) / Math.PI, 0.0, 1.0);
  if (out) {
    out.u = u;
    out.v = v;
    return out;
  }
  return { u, v };
}

function catmullRom1D(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    2.0 * p1 +
    (-p0 + p2) * t +
    (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
    (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
  );
}

function isRG16Descriptor(options) {
  if (options === true) return true;
  if (!options || typeof options !== "object") return false;
  return options.rg16 === true || String(options.encoding || "").toLowerCase() === "rg16";
}

/**
 * Fast equirectangular 2D Catmull-Rom bicubic heightmap sampler.
 * Supports:
 *  - RGBA Uint8Array/Uint8ClampedArray (length >= w*h*4) in 8-bit grayscale or 16-bit RG (`rg16`)
 *  - Single-channel Float32Array (length >= w*h)
 * Horizontally wraps seamlessly across the antimeridian (u mod 1) and clamps vertically at the poles.
 *
 * @param {Uint8ClampedArray|Uint8Array|Float32Array} rgba Image pixel buffer
 * @param {number} w Image width in pixels
 * @param {number} h Image height in pixels
 * @param {number} u Horizontal coordinate in [0, 1] (periodic)
 * @param {number} v Vertical image-space coordinate in [0, 1] (0 = top/North, 1 = bottom/South)
 * @param {boolean|{encoding?:string, rg16?:boolean}|null} [options=null] Optional RG16 descriptor
 * @returns {number} Normalized height in [0, 1]
 */
export function sampleHeightImage(rgba, w, h, u, v, options = null) {
  if (!rgba || w <= 0 || h <= 0) return 0.5;
  const uu = Number.isFinite(u) ? (u - Math.floor(u)) : 0.5;
  const vv = Number.isFinite(v) ? clamp(v, 0.0, 1.0) : 0.5;

  const fx = uu * w - 0.5;
  const fy = vv * (h - 1);

  let x0 = Math.floor(fx);
  const tx = fx - x0;
  x0 = ((x0 % w) + w) % w;
  const x1 = (x0 + 1) % w;

  const y0 = clamp(Math.floor(fy), 0, h - 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const ty = clamp(fy - y0, 0.0, 1.0);

  const isSingleChannel = rgba.length < w * h * 4;
  const useRG16 = !isSingleChannel && isRG16Descriptor(options);

  const readPx = (px, py) => {
    const wx = ((px % w) + w) % w;
    const cy = py < 0 ? 0 : py >= h ? h - 1 : py;
    if (isSingleChannel) return Number(rgba[cy * w + wx]) || 0.0;
    const base = (cy * w + wx) * 4;
    if (useRG16) {
      return decodeHeightRG(rgba[base], rgba[base + 1]);
    }
    return (rgba[base] || 0) * (1.0 / 255.0);
  };

  const xm1 = x0 - 1;
  const xp2 = x0 + 2;
  const ym1 = y0 - 1;
  const yp2 = y0 + 2;

  const r0 = catmullRom1D(readPx(xm1, ym1), readPx(x0, ym1), readPx(x1, ym1), readPx(xp2, ym1), tx);
  const r1 = catmullRom1D(readPx(xm1, y0),  readPx(x0, y0),  readPx(x1, y0),  readPx(xp2, y0),  tx);
  const r2 = catmullRom1D(readPx(xm1, y1),  readPx(x0, y1),  readPx(x1, y1),  readPx(xp2, y1),  tx);
  const r3 = catmullRom1D(readPx(xm1, yp2), readPx(x0, yp2), readPx(x1, yp2), readPx(xp2, yp2), tx);
  const out = catmullRom1D(r0, r1, r2, r3, ty);
  return Number.isFinite(out) ? clamp(out, 0.0, 1.0) : 0.5;
}

/**
 * Sample a non-wrapping regional patch buffer using Catmull-Rom bicubic interpolation
 * with clamped U/V edges and automatic 8-bit / 16-bit RG decoding.
 */
function sampleClampedRegionBuffer(rgba, rw, rh, u, v, useRG16) {
  const isSingle = rgba.length < rw * rh * 4;
  const fx = clamp(u, 0.0, 1.0) * (rw - 1);
  const fy = clamp(v, 0.0, 1.0) * (rh - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;

  const readPx = (px, py) => {
    const cx = px < 0 ? 0 : px >= rw ? rw - 1 : px;
    const cy = py < 0 ? 0 : py >= rh ? rh - 1 : py;
    if (isSingle) return Number(rgba[cy * rw + cx]) || 0.0;
    const base = (cy * rw + cx) * 4;
    if (useRG16) {
      return decodeHeightRG(rgba[base], rgba[base + 1]);
    }
    return (rgba[base] || 0) * (1.0 / 255.0);
  };

  const xm1 = x0 - 1;
  const x1 = x0 + 1;
  const xp2 = x0 + 2;
  const ym1 = y0 - 1;
  const y1 = y0 + 1;
  const yp2 = y0 + 2;

  const r0 = catmullRom1D(readPx(xm1, ym1), readPx(x0, ym1), readPx(x1, ym1), readPx(xp2, ym1), tx);
  const r1 = catmullRom1D(readPx(xm1, y0),  readPx(x0, y0),  readPx(x1, y0),  readPx(xp2, y0),  tx);
  const r2 = catmullRom1D(readPx(xm1, y1),  readPx(x0, y1),  readPx(x1, y1),  readPx(xp2, y1),  tx);
  const r3 = catmullRom1D(readPx(xm1, yp2), readPx(x0, yp2), readPx(x1, yp2), readPx(xp2, yp2), tx);
  const out = catmullRom1D(r0, r1, r2, r3, ty);
  return Number.isFinite(out) ? clamp(out, 0.0, 1.0) : 0.5;
}

/**
 * Smooth C2-continuous Quintic border feather weight in [0, 1] for a normalized [0, 1]^2 regional patch.
 * Eliminates normal-derivative creases along regional patch seams.
 *
 * @param {number} u Normalized X in [0, 1]
 * @param {number} v Normalized Y in [0, 1]
 * @param {number} [feather=0.14] Border feather fraction in (0, 0.5)
 * @returns {number} Feather weight in [0, 1]
 */
export function computeCosineFeather(u, v, feather = 0.14) {
  const f = clamp(Number(feather) || 0.14, 0.005, 0.49);
  const dx = Math.min(u, 1.0 - u);
  const dy = Math.min(v, 1.0 - v);
  if (dx <= 0.0 || dy <= 0.0) return 0.0;
  const wx = dx >= f ? 1.0 : quinticSmoothstep(dx / f);
  const wy = dy >= f ? 1.0 : quinticSmoothstep(dy / f);
  return wx * wy;
}

/**
 * Sample optional regional high-resolution heightmaps covering specific lat/lon windows
 * with C2 quintic border feathering, fast AABB pre-rejection, antimeridian ±180° wrapping,
 * optional altitude visibility windows (`min_alt` / `max_alt`), 16-bit RG decoding, and
 * priority-layered compositing.
 *
 * Each region entry seamlessly supports BOTH boundary key conventions:
 *   - `{ lat_min, lat_max, lon_min, lon_max }`
 *   - `{ lat_south, lat_north, lon_west, lon_east }`
 * along with `{ rgba, width, height, feather?: 0.14, weight?: 1.0, priority?: 0,
 *               elevation_scale?: 1.0, elevation_bias?: 0.0, encoding?: "rg16", rg16?: boolean,
 *               min_alt?: number, max_alt?: number }`.
 *
 * @param {number} lat Latitude in degrees [-90, 90]
 * @param {number} lon Longitude in degrees [-180, 180]
 * @param {Array<object>} regions Loaded regional heightmap descriptors
 * @param {number} [camAlt=Infinity] Optional camera altitude for min_alt/max_alt culling
 * @returns {{value:number, weight:number, rg16Weight:number}|null} Blended height, feather weight, and RG16 weight
 */
export function sampleDetailRegions(lat, lon, regions, camAlt = Infinity) {
  if (!Array.isArray(regions) || regions.length === 0) return null;

  const normLon = normalizeLonDeg(lon);
  const checkAlt = Number.isFinite(camAlt);

  let accumVal = 0.0;
  let accumWeight = 0.0;
  let maxBlend = 0.0;
  let maxRg16Weight = 0.0;
  let hasPrioritySpread = false;
  let firstPriority = null;

  let hits = null;

  for (let i = 0; i < regions.length; i++) {
    const reg = regions[i];
    if (!reg || !reg.rgba || !reg.width || !reg.height) continue;

    // Fast altitude window reject
    if (checkAlt) {
      const minAlt = Number(reg.min_alt);
      const maxAlt = Number(reg.max_alt);
      if (Number.isFinite(minAlt) && camAlt < minAlt) continue;
      if (Number.isFinite(maxAlt) && camAlt > maxAlt) continue;
    }

    // Fast AABB latitude reject
    const latMin = Number(reg.lat_min !== undefined ? reg.lat_min : reg.lat_south);
    const latMax = Number(reg.lat_max !== undefined ? reg.lat_max : reg.lat_north);
    if (!Number.isFinite(latMin) || !Number.isFinite(latMax) || latMax <= latMin) continue;
    if (lat < latMin || lat > latMax) continue;

    // Fast AABB longitude reject with antimeridian ±180° wrap support
    const lonMin = normalizeLonDeg(reg.lon_min !== undefined ? reg.lon_min : reg.lon_west);
    const lonMax = normalizeLonDeg(reg.lon_max !== undefined ? reg.lon_max : reg.lon_east);
    if (!Number.isFinite(lonMin) || !Number.isFinite(lonMax)) continue;

    let u;
    if (lonMax > lonMin) {
      if (normLon < lonMin || normLon > lonMax) continue;
      u = (normLon - lonMin) / (lonMax - lonMin);
    } else {
      // Antimeridian-wrapping region (e.g. lon_min = 160, lon_max = -150)
      const span = (180.0 - lonMin) + (lonMax + 180.0);
      if (span <= 1e-6) continue;
      if (normLon >= lonMin) {
        u = (normLon - lonMin) / span;
      } else if (normLon <= lonMax) {
        u = ((180.0 - lonMin) + (normLon + 180.0)) / span;
      } else {
        continue;
      }
    }

    // Image v=0 is North (latMax), v=1 is South (latMin)
    const v = (latMax - lat) / (latMax - latMin);
    const feather = Number.isFinite(Number(reg.feather)) ? Number(reg.feather) : 0.14;
    const regWeight = Number.isFinite(Number(reg.weight)) ? clamp(Number(reg.weight), 0.0, 1.0) : 1.0;
    const w = computeCosineFeather(u, v, feather) * regWeight;
    if (w <= 1e-5) continue;

    const useRG16 = isRG16Descriptor(reg);
    const rawSample = sampleClampedRegionBuffer(reg.rgba, reg.width, reg.height, u, v, useRG16);

    const scale = Number.isFinite(Number(reg.elevation_scale)) ? Number(reg.elevation_scale) : 1.0;
    const bias = Number.isFinite(Number(reg.elevation_bias)) ? Number(reg.elevation_bias) : 0.0;
    const val = clamp(rawSample * scale + bias, 0.0, 1.0);
    const prio = Number.isFinite(Number(reg.priority)) ? Number(reg.priority) : 0;

    if (useRG16 && w > maxRg16Weight) {
      maxRg16Weight = w;
    }

    if (firstPriority === null) {
      firstPriority = prio;
    } else if (prio !== firstPriority) {
      hasPrioritySpread = true;
    }

    accumVal += val * w;
    accumWeight += w;
    if (w > maxBlend) maxBlend = w;

    if (hits === null) {
      hits = [{ val, w, prio }];
    } else {
      hits.push({ val, w, prio });
    }
  }

  if (accumWeight <= 1e-6 || hits === null) return null;

  if (hits.length === 1) {
    return {
      value: hits[0].val,
      weight: clamp(hits[0].w, 0.0, 1.0),
      rg16Weight: clamp(maxRg16Weight, 0.0, 1.0),
    };
  }

  if (hasPrioritySpread) {
    hits.sort((a, b) => a.prio - b.prio);
    let compVal = hits[0].val;
    let compWeight = hits[0].w;
    for (let i = 1; i < hits.length; i++) {
      const h = hits[i];
      compVal = compVal * (1.0 - h.w) + h.val * h.w;
      compWeight = Math.max(compWeight, h.w);
    }
    return {
      value: clamp(compVal, 0.0, 1.0),
      weight: clamp(compWeight, 0.0, 1.0),
      rg16Weight: clamp(maxRg16Weight, 0.0, 1.0),
    };
  }

  return {
    value: accumVal / accumWeight,
    weight: clamp(maxBlend, 0.0, 1.0),
    rg16Weight: clamp(maxRg16Weight, 0.0, 1.0),
  };
}

// -----------------------------------------------------------------------------
// Deterministic 3D Gradient Noise, Ridged Multifractal FBM & Domain Warping
// -----------------------------------------------------------------------------

const PERM = new Uint8Array(512);
const GRAD3 = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

(function initDeterministicPermTable() {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  // Deterministic Mulberry32 shuffle (fixed seed for cross-session reproducibility)
  let s = 0x5f3759df;
  for (let i = 255; i > 0; i--) {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const r = ((t ^ (t >>> 14)) >>> 0) % (i + 1);
    const tmp = p[i];
    p[i] = p[r];
    p[r] = tmp;
  }
  for (let i = 0; i < 512; i++) {
    PERM[i] = p[i & 255];
  }
})();

function fade(t) {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

function gradDot3(hash, x, y, z) {
  const g = GRAD3[hash % 12];
  return g[0] * x + g[1] * y + g[2] * z;
}

/**
 * Deterministic 3D Perlin-style gradient noise in approximately [-1, 1].
 * Seamlessly continuous across all directions on the sphere with zero pole distortion.
 */
export function noise3D(x, y, z) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);

  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;

  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);

  const X = xi & 255;
  const Y = yi & 255;
  const Z = zi & 255;

  const A = PERM[X] + Y;
  const AA = PERM[A] + Z;
  const AB = PERM[A + 1] + Z;
  const B = PERM[X + 1] + Y;
  const BA = PERM[B] + Z;
  const BB = PERM[B + 1] + Z;

  const x00 = gradDot3(PERM[AA], xf, yf, zf);
  const x10 = gradDot3(PERM[BA], xf - 1, yf, zf);
  const x01 = gradDot3(PERM[AB], xf, yf - 1, zf);
  const x11 = gradDot3(PERM[BB], xf - 1, yf - 1, zf);

  const y00 = gradDot3(PERM[AA + 1], xf, yf, zf - 1);
  const y10 = gradDot3(PERM[BA + 1], xf - 1, yf, zf - 1);
  const y01 = gradDot3(PERM[AB + 1], xf, yf - 1, zf - 1);
  const y11 = gradDot3(PERM[BB + 1], xf - 1, yf - 1, zf - 1);

  const nx00 = x00 + u * (x10 - x00);
  const nx10 = x01 + u * (x11 - x01);
  const nx01 = y00 + u * (y10 - y00);
  const nx11 = y01 + u * (y11 - y01);

  const nxy0 = nx00 + v * (nx10 - nx00);
  const nxy1 = nx01 + v * (nx11 - nx01);

  return nxy0 + w * (nxy1 - nxy0);
}

/**
 * Standard 3D Fractional Brownian Motion (FBM) in roughly [-1, 1].
 */
export function fbm3D(x, y, z, octaves = 4, lacunarity = 2.04, gain = 0.5) {
  let sum = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0.0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3D(x * freq, y * freq, z * freq);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0.0 ? sum / norm : 0.0;
}

/**
 * Musgrave Ridged Multifractal FBM in [0, 1].
 * Produces sharp alpine crests, tectonic spines, and incised drainage valleys.
 */
export function ridgedMultifractal3D(x, y, z, octaves = 5, lacunarity = 2.12, gain = 0.52, offset = 1.0) {
  let sum = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  let weight = 1.0;
  let norm = 0.0;
  for (let i = 0; i < octaves; i++) {
    let signal = offset - Math.abs(noise3D(x * freq, y * freq, z * freq));
    signal = signal < 0.0 ? 0.0 : signal;
    signal *= signal;
    signal *= weight;
    weight = clamp(signal * 1.85, 0.0, 1.0);
    sum += signal * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0.0 ? clamp(sum / norm, 0.0, 1.0) : 0.0;
}

/**
 * Domain-warped Ridged Multifractal FBM in [0, 1].
 * Displaces sample coordinates by an orthogonal 3D FBM vector to synthesize
 * curved mountain chains, tectonic folds, and sinuous river canyons.
 */
export function domainWarpedRidged3D(x, y, z, octaves = 4, warpStrength = 0.34) {
  const wx = fbm3D(x + 3.17, y + 1.43, z + 5.71, 2, 2.05, 0.5);
  const wy = fbm3D(x + 8.29, y - 4.11, z + 2.63, 2, 2.05, 0.5);
  const wz = fbm3D(x - 2.41, y + 6.83, z - 3.97, 2, 2.05, 0.5);
  return ridgedMultifractal3D(
    x + wx * warpStrength,
    y + wy * warpStrength,
    z + wz * warpStrength,
    octaves,
    2.14,
    0.50,
    1.0
  );
}

/**
 * Evaluate deterministic CPU procedural tectonic ridge, eroded foothill, and canyon incision
 * detail displacement on the unit sphere (nx, ny, nz).
 *
 * Modulates detail cleanly by macro elevation relative to sea level:
 *  - Oceans & sea basins (`macroElev <= seaLevel`): strictly dead-flat (`0.0`) to preserve
 *    razor-sharp coastlines and zero water artifacts.
 *  - Coastlines & lowlands: smooth shore ramp preserving exact coastal cartography and no overshoot.
 *  - Inside high-priority 16-bit detail regions (`detailRegionAtten > 0`): softly attenuates
 *    macro procedural uplift & canyon carving so carved erosion valleys aren't overwritten by
 *    synthetic noise, while preserving fine high-frequency micro-crag detail.
 *
 * @param {number} nx Unit sphere X
 * @param {number} ny Unit sphere Y
 * @param {number} nz Unit sphere Z
 * @param {number} macroElev Macro normalized elevation in [0, 1]
 * @param {number} seaLevel Normalized sea level in [0, 1]
 * @param {number} detailAmp Amplitude multiplier for procedural detail (in normalized height units)
 * @param {number} [lodDepth=4] Optional quadtree chunk depth [0..10] for octave & silhouette scaling
 * @param {number} [detailRegionAtten=0.0] Attenuation [0..1] inside high-priority 16-bit detail regions
 * @returns {number} Signed procedural detail offset to add to macro elevation
 */
export function evalProceduralDetail(
  nx,
  ny,
  nz,
  macroElev,
  seaLevel,
  detailAmp,
  lodDepth = 4,
  detailRegionAtten = 0.0
) {
  if (!Number.isFinite(detailAmp) || Math.abs(detailAmp) < 1e-7) return 0.0;

  // Keep oceans and sea basins strictly dead-flat
  if (macroElev <= seaLevel) return 0.0;

  const denom = Math.max(0.05, 1.0 - seaLevel);
  const relLand = (macroElev - seaLevel) / denom;
  if (relLand <= 0.002) return 0.0;

  // Smooth shore ramp keeps beaches, harbors, and coastlines faithful to the heightmap without overshoot
  const shoreMask = smoothstep(0.022, 0.14, relLand);
  const foothillMask = smoothstep(0.06, 0.32, relLand);
  const alpineMask = smoothstep(0.18, 0.64, relLand);

  const macroDepthFactor = 0.72 + smoothstep(0.0, 4.0, lodDepth) * 0.38;
  const microDepthBlend = smoothstep(3.2, 6.8, lodDepth);
  const ridgeOctaves = lodDepth >= 3 ? 4 : 3;
  const fineOctaves = lodDepth >= 4 ? 3 : 2;

  // 1. Primary tectonic mountain spines
  const rawTectonic = domainWarpedRidged3D(nx * 14.5, ny * 14.5, nz * 14.5, ridgeOctaves, 0.42);
  const sharpTectonic = Math.pow(rawTectonic, 1.32);

  // 2. Eroded foothills & flanking spurs
  const foothillRidge = domainWarpedRidged3D(nx * 30.0 + 4.1, ny * 30.0 - 2.7, nz * 30.0 + 6.3, 3, 0.28);

  // 3. High-frequency alpine arêtes, crags & scree gullies
  const microRidge = ridgedMultifractal3D(
    nx * 62.0 + 7.3,
    ny * 62.0 - 4.1,
    nz * 62.0 + 2.9,
    fineOctaves,
    2.18,
    0.50,
    1.0
  );

  // 4. Deep V-shaped canyon incisions
  const canyonField = Math.abs(fbm3D(nx * 23.0 - 5.2, ny * 23.0 + 3.8, nz * 23.0 - 1.7, 3, 2.08, 0.5));
  const canyonDepthGain = 0.78 + smoothstep(1.5, 3.6, lodDepth) * 0.37;
  const canyonCarve = Math.pow(1.0 - smoothstep(0.0, 0.16, canyonField), 1.55)
    * (0.32 + 0.68 * alpineMask)
    * canyonDepthGain;

  const regionAtten = clamp(Number(detailRegionAtten) || 0.0, 0.0, 1.0);
  const macroRegionScale = 1.0 - 0.78 * regionAtten;
  const microRegionScale = 1.0 - 0.38 * regionAtten;

  const macroSignal = (
    (sharpTectonic - 0.34) * (0.72 + 1.38 * alpineMask) +
    (foothillRidge - 0.42) * (0.34 * foothillMask + 0.26 * alpineMask) -
    canyonCarve * 0.46
  ) * macroRegionScale;

  const microSignal =
    (microRidge - 0.44) * (0.20 * foothillMask + 0.50 * alpineMask) *
    (0.55 + 0.45 * microDepthBlend) * microRegionScale;

  let offset = (macroSignal + microSignal) * detailAmp * shoreMask * macroDepthFactor;

  // Preserve exact landmark & summit headroom, and prevent coastal/cliff overshoot below sea level
  if (offset > 0.0) {
    const peakHeadroom = smoothstep(0.995, 0.80, macroElev);
    offset *= (0.35 + 0.65 * peakHeadroom);
    if (macroElev + offset > 1.0) offset = 1.0 - macroElev;
  } else {
    const minAllowed = (seaLevel + 0.002) - macroElev;
    if (offset < minAllowed) offset = minAllowed;
  }

  return offset;
}

/**
 * Procedural spherical continent fallback height in [0, 1] when no `heightmap_url` is supplied.
 */
export function evalFallbackPlanetHeight(nx, ny, nz, seaLevel = 0.42) {
  const macro = fbm3D(nx * 2.1 + 1.7, ny * 2.1 - 0.9, nz * 2.1 + 2.3, 4, 2.04, 0.5);
  const ridge = domainWarpedRidged3D(nx * 4.8, ny * 4.8, nz * 4.8, 4, 0.32);
  const polarCap = Math.pow(Math.abs(ny), 5.0) * 0.14;
  const base = 0.48 + macro * 0.34 + (ridge - 0.45) * 0.22 + polarCap;
  return clamp(base, 0.0, 1.0);
}
