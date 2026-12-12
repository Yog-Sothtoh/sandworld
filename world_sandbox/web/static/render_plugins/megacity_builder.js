/**
 * Generic Data-Driven Radial Megacity Engine (Zero Hardcoding).
 *
 * Generates a lore-scale weathered classical concentric island metropolis with:
 *  - Razor-thin weathered dark-stone outer curtain wall seated on a rugged
 *    battered rocky/earthen embankment descending to y = -18, plus thin middle
 *    and compact central sanctum ring walls with flat-topped bastion towers.
 *  - 6 narrow radial avenues and tight concentric ring streets dividing the city
 *    into hyper-dense urban wedges with dark shadowed street-canyon paving.
 *  - 28,000-32,000 classical low-pitched buildings across 8 InstancedMesh
 *    archetypes using weathered cool-warm gray limestone, dark granite trim,
 *    and muted slate-gray / blue-gray / mossy-charcoal / desaturated ochre
 *    roofs (zero bright white plastic, zero bright orange speckles, zero Gothic).
 *  - 7,000-9,000 lush deep-forest-green multi-lobe urban trees woven through
 *    every district, avenue, ring road, central court, embankment, and satellite.
 *  - Unmistakable colossal weathered-stone oval amphitheater and classical
 *    dark-patina domed rotunda temple.
 *  - Large circular walled satellite compounds (academy & fortified citadel)
 *    packed with classical halls, courtyards, and urban trees on rocky slopes.
 *  - Waterfront harbor island town enclosed by a giant sweeping natural-rock
 *    and stone-parapet crescent breakwater with twin harbor entrance towers,
 *    85+ sailboats, and a heavy rhythmic multi-pier stone bridge with mainland
 *    bridgehead gatehouse ramp.
 *  - Central hero tower socket (`heroTowerSocket`) supporting tall slender
 *    tower mounting cleanly inside the compact central sanctum.
 *
 * Total draw calls for the entire radial metropolis: <= 14.
 */

import * as THREE from "three";

// ---------------------------------------------------------------------------
// Deterministic PRNG (Mulberry32)
// ---------------------------------------------------------------------------
function createRng(seed = 1337) {
  let s = (seed >>> 0) || 1;
  return function rand() {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Deterministic spatial shuffle for instance ordering.
// Instanced draws are truncated from the tail when the camera pulls back, so the
// instance array must be spatially interleaved: truncation then thins the whole
// district evenly instead of deleting one contiguous block of the city.
// Uses its own LCG so it never perturbs the shared world-building PRNG stream.
// ---------------------------------------------------------------------------
function deterministicShuffle(items, seed = 0x9e3779b9) {
  const out = items.slice();
  let s = (seed >>> 0) || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Geometry Merging & Primitive Builders (Zero External Dependencies)
// ---------------------------------------------------------------------------
function ensureNonIndexedWithColor(geom, rgb) {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  const pos = g.attributes.position;
  const count = pos.count;
  if (!g.attributes.uv) {
    const uvs = new Float32Array(count * 2);
    g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  }
  const colors = new Float32Array(count * 3);
  const r = rgb[0], gr = rgb[1], b = rgb[2];
  for (let i = 0; i < count; i++) {
    colors[i * 3] = r;
    colors[i * 3 + 1] = gr;
    colors[i * 3 + 2] = b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

function remapUVBand(geom, vMin, vMax, uScale = 1.0, vScale = 1.0) {
  const uv = geom.attributes.uv;
  if (!uv) return geom;
  const span = vMax - vMin;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i) * uScale;
    let v = (uv.getY(i) * vScale) % 1.0001;
    if (v < 0) v += 1.0;
    v = Math.min(1.0, Math.max(0.0, v));
    uv.setXY(i, u, vMin + v * span);
  }
  uv.needsUpdate = true;
  return geom;
}

function mergeBufferGeometries(geos) {
  const valid = geos.filter((g) => g && g.attributes && g.attributes.position && g.attributes.position.count > 0);
  if (valid.length === 0) {
    return new THREE.BufferGeometry();
  }
  let totalVerts = 0;
  for (const g of valid) {
    totalVerts += g.attributes.position.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (const g of valid) {
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const u = g.attributes.uv.array;
    const c = g.attributes.color.array;
    const vCount = g.attributes.position.count;
    positions.set(p, offset * 3);
    normals.set(n, offset * 3);
    uvs.set(u, offset * 2);
    colors.set(c, offset * 3);
    offset += vCount;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  out.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

function makeBox(w, h, d, cx, cy, cz, rgb, vMin, vMax, uTile = 1.0) {
  const raw = new THREE.BoxGeometry(w, h, d);
  raw.translate(cx, cy, cz);
  const g = ensureNonIndexedWithColor(raw, rgb);
  raw.dispose();
  remapUVBand(g, vMin, vMax, uTile, 1.0);
  return g;
}

function makeCyl(rt, rb, h, segs, cx, cy, cz, rgb, vMin, vMax, uTile = 2.0) {
  const raw = new THREE.CylinderGeometry(rt, rb, h, segs, 1, false);
  raw.translate(cx, cy, cz);
  const g = ensureNonIndexedWithColor(raw, rgb);
  raw.dispose();
  remapUVBand(g, vMin, vMax, uTile, 1.0);
  return g;
}

function makeCone(r, h, segs, cx, cy, cz, rgb, vMin, vMax, uTile = 2.0) {
  const raw = new THREE.ConeGeometry(r, h, segs, 1, false);
  raw.translate(cx, cy, cz);
  const g = ensureNonIndexedWithColor(raw, rgb);
  raw.dispose();
  remapUVBand(g, vMin, vMax, uTile, 1.0);
  return g;
}

function makeDome(r, hScale, wSegs, hSegs, cx, cy, cz, rgb, vMin, vMax, uTile = 3.0) {
  const raw = new THREE.SphereGeometry(r, wSegs, hSegs, 0, Math.PI * 2, 0, Math.PI * 0.52);
  raw.scale(1, hScale, 1);
  raw.translate(cx, cy, cz);
  const g = ensureNonIndexedWithColor(raw, rgb);
  raw.dispose();
  remapUVBand(g, vMin, vMax, uTile, 1.0);
  return g;
}

function makeEllipsoid(rx, ry, rz, wSegs, hSegs, cx, cy, cz, rgb, vMin = 0.0, vMax = 0.1, uTile = 1.0) {
  const raw = new THREE.SphereGeometry(1.0, wSegs, hSegs);
  raw.scale(rx, ry, rz);
  raw.translate(cx, cy, cz);
  const g = ensureNonIndexedWithColor(raw, rgb);
  raw.dispose();
  remapUVBand(g, vMin, vMax, uTile, 1.0);
  return g;
}

/**
 * Builds a rugged battered rocky/earthen embankment slope descending from
 * (topRadius, topY) down to (bottomRadius, bottomY) with organic craggy relief
 * and mossy-earth upper shoulder blending into dark stone slope.
 */
function makeRockyEmbankment(cx, cz, topRadius, bottomRadius, topY, bottomY, radialSegs = 72, starLobes = 0, starAmp = 0.0, seed = 101) {
  const rng = createRng(seed);
  const rings = 4;
  const positions = [];
  const uvs = [];
  const colors = [];

  const sampleR = (a, t) => {
    const lobe = starLobes > 0 ? Math.cos(a * starLobes) * starAmp * (0.35 + 0.65 * t) : 0;
    const crag = (Math.sin(a * 11 + seed) * 0.45 + Math.cos(a * 19 - seed * 0.7) * 0.35 + Math.sin(a * 31 + t * 4) * 0.20) * (bottomRadius - topRadius) * 0.18 * t;
    return topRadius + (bottomRadius - topRadius) * Math.pow(t, 0.85) + lobe + crag;
  };

  const ringPts = [];
  for (let ri = 0; ri <= rings; ri++) {
    const t = ri / rings;
    const y = topY + (bottomY - topY) * Math.pow(t, 1.15);
    const pts = [];
    for (let si = 0; si < radialSegs; si++) {
      const a = (si / radialSegs) * Math.PI * 2;
      const r = sampleR(a, t);
      const yJit = ri === 0 || ri === rings ? 0 : (rng() - 0.5) * 1.4;
      pts.push([cx + Math.cos(a) * r, y + yJit, cz + Math.sin(a) * r]);
    }
    ringPts.push(pts);
  }

  const pushTri = (a, b, c, ca, cb, cc, ua, ub, uc) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    colors.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  };

  const colForRing = (ri, si) => {
    const n = 0.90 + 0.20 * Math.sin(si * 2.7 + ri * 1.9 + seed);
    if (ri === 0) {
      // Mossy dark earthen lip beneath outer wall
      return [0.24 * n, 0.31 * n, 0.21 * n];
    }
    if (ri === 1) {
      // Weathered rocky-moss upper slope
      return [0.29 * n, 0.32 * n, 0.27 * n];
    }
    // Craggy dark basalt/granite riprap slope down into water
    return [0.31 * n, 0.33 * n, 0.32 * n];
  };

  for (let ri = 0; ri < rings; ri++) {
    const u0 = ri / rings;
    const u1 = (ri + 1) / rings;
    for (let si = 0; si < radialSegs; si++) {
      const sn = (si + 1) % radialSegs;
      const p00 = ringPts[ri][si];
      const p01 = ringPts[ri][sn];
      const p10 = ringPts[ri + 1][si];
      const p11 = ringPts[ri + 1][sn];
      const c00 = colForRing(ri, si);
      const c01 = colForRing(ri, sn);
      const c10 = colForRing(ri + 1, si);
      const c11 = colForRing(ri + 1, sn);
      const v0 = (si / radialSegs) * 24.0;
      const v1 = ((si + 1) / radialSegs) * 24.0;
      pushTri(p00, p11, p10, c00, c11, c10, [v0, u0], [v1, u1], [v0, u1]);
      pushTri(p00, p01, p11, c00, c01, c11, [v0, u0], [v1, u0], [v1, u1]);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * Adds a flat-topped crenellated cylindrical bastion tower (weathered classical
 * masonry shaft, projecting dark granite cornice, and flat parapet with merlons).
 */
function pushCrenellatedRoundTower(stoneGeos, cx, baseY, cz, radius, height, stoneCol, trimCol, S_MIN, S_MAX, merlonCount = 8) {
  stoneGeos.push(makeCyl(radius * 0.96, radius * 1.05, height, 10, cx, baseY + height * 0.5, cz, stoneCol, S_MIN, S_MAX, 2.0));
  stoneGeos.push(makeCyl(radius * 1.12, radius * 0.98, 1.5, 10, cx, baseY + height + 0.75, cz, trimCol, S_MIN, 0.18, 2.0));
  stoneGeos.push(makeCyl(radius * 1.08, radius * 1.08, 0.8, 10, cx, baseY + height + 1.9, cz, stoneCol, S_MIN, 0.14, 2.0));
  const mR = radius * 0.96;
  const mW = Math.max(1.0, (2 * Math.PI * mR) / (merlonCount * 2.1));
  for (let m = 0; m < merlonCount; m++) {
    const ma = (m / merlonCount) * Math.PI * 2;
    const merlon = makeBox(mW, 1.6, 0.95, 0, 0.8, 0, trimCol, S_MIN, 0.16, 0.4);
    merlon.rotateY(-ma + Math.PI * 0.5);
    merlon.translate(cx + Math.cos(ma) * mR, baseY + height + 2.2, cz + Math.sin(ma) * mR);
    stoneGeos.push(merlon);
  }
}

/**
 * Creates a low-pitched classical gable roof prism (gentle ~20 deg pitch).
 */
function makeGableRoof(w, h, d, cx, baseY, cz, roofRgb, wallRgb, roofVMin = 0.53, roofVMax = 0.97, wallVMin = 0.04, wallVMax = 0.46, rotY = 0) {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const eave = 0.06;
  const hwE = hw + eave;
  const hdE = hd + eave;

  const positions = [];
  const uvs = [];
  const colors = [];

  const pushTri = (a, b, c, uva, uvb, uvc, col) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    uvs.push(uva[0], uva[1], uvb[0], uvb[1], uvc[0], uvc[1]);
    colors.push(col[0], col[1], col[2], col[0], col[1], col[2], col[0], col[1], col[2]);
  };

  const uRep = Math.max(1.0, w * 0.85);
  const fBL = [-hwE, 0, hdE];
  const fBR = [hwE, 0, hdE];
  const rL = [-hwE, h, 0];
  const rR = [hwE, h, 0];
  pushTri(fBL, fBR, rR, [0, roofVMin], [uRep, roofVMin], [uRep, roofVMax], roofRgb);
  pushTri(fBL, rR, rL, [0, roofVMin], [uRep, roofVMax], [0, roofVMax], roofRgb);

  const bBL = [-hwE, 0, -hdE];
  const bBR = [hwE, 0, -hdE];
  pushTri(bBR, bBL, rL, [0, roofVMin], [uRep, roofVMin], [uRep, roofVMax], roofRgb);
  pushTri(bBR, rL, rR, [0, roofVMin], [uRep, roofVMax], [0, roofVMax], roofRgb);

  pushTri([hw, 0, hd], [hw, 0, -hd], [hw, h, 0], [0, wallVMin], [1, wallVMin], [0.5, wallVMax], wallRgb);
  pushTri([-hw, 0, -hd], [-hw, 0, hd], [-hw, h, 0], [0, wallVMin], [1, wallVMin], [0.5, wallVMax], wallRgb);

  const eaveCol = [roofRgb[0] * 0.58, roofRgb[1] * 0.58, roofRgb[2] * 0.58];
  pushTri(fBL, bBL, bBR, [0, roofVMin], [0, roofVMin + 0.04], [uRep, roofVMin + 0.04], eaveCol);
  pushTri(fBL, bBR, fBR, [0, roofVMin], [uRep, roofVMin + 0.04], [uRep, roofVMin], eaveCol);

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  if (rotY !== 0) g.rotateY(rotY);
  g.translate(cx, baseY, cz);
  g.computeVertexNormals();
  return g;
}

/**
 * Creates a low-pitched classical hipped roof (4 gently sloped slate/stone-tile faces).
 */
function makeHippedRoof(w, h, d, cx, baseY, cz, roofRgb, roofVMin = 0.53, roofVMax = 0.97) {
  const hw = w * 0.5 + 0.06;
  const hd = d * 0.5 + 0.06;
  const rw = Math.max(0.05, hw - hd * 0.55);

  const positions = [];
  const uvs = [];
  const colors = [];
  const pushTri = (a, b, c, uva, uvb, uvc) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    uvs.push(uva[0], uva[1], uvb[0], uvb[1], uvc[0], uvc[1]);
    colors.push(roofRgb[0], roofRgb[1], roofRgb[2], roofRgb[0], roofRgb[1], roofRgb[2], roofRgb[0], roofRgb[1], roofRgb[2]);
  };

  const p0 = [-hw, 0, hd];
  const p1 = [hw, 0, hd];
  const p2 = [hw, 0, -hd];
  const p3 = [-hw, 0, -hd];
  const r0 = [-rw, h, 0];
  const r1 = [rw, h, 0];
  const uRep = Math.max(1.0, w * 0.85);

  pushTri(p0, p1, r1, [0, roofVMin], [uRep, roofVMin], [uRep * 0.85, roofVMax]);
  pushTri(p0, r1, r0, [0, roofVMin], [uRep * 0.85, roofVMax], [uRep * 0.15, roofVMax]);
  pushTri(p2, p3, r0, [0, roofVMin], [uRep, roofVMin], [uRep * 0.85, roofVMax]);
  pushTri(p2, r0, r1, [0, roofVMin], [uRep * 0.85, roofVMax], [uRep * 0.15, roofVMax]);
  pushTri(p1, p2, r1, [0, roofVMin], [1, roofVMin], [0.5, roofVMax]);
  pushTri(p3, p0, r0, [0, roofVMin], [1, roofVMin], [0.5, roofVMax]);

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.translate(cx, baseY, cz);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// Procedural 1024x1024 Weathered Limestone & Slate PBR Texture Atlases
// ---------------------------------------------------------------------------
function makeCanvas(w, h) {
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }
  return null;
}

function finalizeTexture(canvas, isSRGB, repeatS = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = repeatS ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 16;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBuildingAtlasTextures() {
  const size = 1024;
  const cAlb = makeCanvas(size, size);
  const cBmp = makeCanvas(size, size);
  const cRgh = makeCanvas(size, size);
  if (!cAlb) return { map: null, bumpMap: null, roughnessMap: null };

  const alb = cAlb.getContext("2d");
  const bmp = cBmp.getContext("2d");
  const rgh = cRgh.getContext("2d");
  const rng = createRng(4099);

  // TOP HALF (y = 0..512): WEATHERED SLATE & MUTED STONE-TILE ROOFING
  alb.fillStyle = "#8d918e";
  alb.fillRect(0, 0, size, 512);
  bmp.fillStyle = "#808080";
  bmp.fillRect(0, 0, size, 512);
  rgh.fillStyle = "#d8d8d8";
  rgh.fillRect(0, 0, size, 512);

  const tileRows = 18;
  const tileCols = 32;
  const rowH = 512 / tileRows;
  const colW = size / tileCols;

  for (let r = 0; r < tileRows; r++) {
    const y0 = r * rowH;
    for (let c = 0; c < tileCols; c++) {
      const x0 = c * colW;
      const shade = 172 + Math.floor((rng() - 0.5) * 34);
      const drift = Math.floor((rng() - 0.5) * 10);
      alb.fillStyle = `rgb(${shade + drift}, ${shade + 1}, ${shade - drift + 2})`;
      alb.fillRect(x0 + 1, y0 + 1, colW - 2, rowH - 2.5);

      const grad = alb.createLinearGradient(x0, y0, x0 + colW, y0);
      grad.addColorStop(0.0, "rgba(10,14,14,0.34)");
      grad.addColorStop(0.42, "rgba(220,224,220,0.14)");
      grad.addColorStop(1.0, "rgba(10,14,14,0.38)");
      alb.fillStyle = grad;
      alb.fillRect(x0, y0, colW, rowH);

      alb.fillStyle = "rgba(18, 20, 18, 0.44)";
      alb.fillRect(x0, y0 + rowH - 3.0, colW, 3.0);

      const bGrad = bmp.createLinearGradient(x0, y0, x0 + colW, y0);
      bGrad.addColorStop(0.0, "#343434");
      bGrad.addColorStop(0.5, "#e0e0e0");
      bGrad.addColorStop(1.0, "#303030");
      bmp.fillStyle = bGrad;
      bmp.fillRect(x0, y0, colW, rowH - 3);
      bmp.fillStyle = "#181818";
      bmp.fillRect(x0, y0 + rowH - 3.0, colW, 3.0);

      const rv = 205 + Math.floor(rng() * 40);
      rgh.fillStyle = `rgb(${rv},${rv},${rv})`;
      rgh.fillRect(x0, y0, colW, rowH);
    }
  }

  // Subtle dark moss/weathering mottling across roof courses
  for (let m = 0; m < 450; m++) {
    const mx = rng() * size;
    const my = rng() * 512;
    alb.fillStyle = `rgba(38, 46, 36, ${0.08 + rng() * 0.14})`;
    alb.fillRect(mx, my, 10 + rng() * 26, 6 + rng() * 14);
  }

  // BOTTOM HALF (y = 512..1024): 4-STORY WEATHERED GRAY LIMESTONE FACADE
  alb.fillStyle = "#9b9d97";
  alb.fillRect(0, 512, size, 512);
  bmp.fillStyle = "#8c8c8c";
  bmp.fillRect(0, 512, size, 512);
  rgh.fillStyle = "#e0e0e0";
  rgh.fillRect(0, 512, size, 512);

  const stoneRows = 32;
  const sRowH = 512 / stoneRows;
  for (let sr = 0; sr < stoneRows; sr++) {
    const sy = 512 + sr * sRowH;
    const blocks = 16;
    const bw = size / blocks;
    const off = (sr % 2) * (bw * 0.5);
    for (let sb = -1; sb <= blocks; sb++) {
      const sx = sb * bw + off;
      const v = 176 + Math.floor((rng() - 0.5) * 24);
      alb.fillStyle = `rgb(${v + 2}, ${v + 1}, ${v - 3})`;
      alb.fillRect(sx + 1, sy + 1, bw - 2, sRowH - 2);
      bmp.fillStyle = `rgb(${150 + Math.floor((rng() - 0.5) * 26)},${150},${150})`;
      bmp.fillRect(sx + 1, sy + 1, bw - 2, sRowH - 2);
    }
    alb.fillStyle = "rgba(44, 46, 44, 0.34)";
    alb.fillRect(0, sy, size, 1.5);
    bmp.fillStyle = "#484848";
    bmp.fillRect(0, sy, size, 1.5);
  }

  // Dark weathered ground-floor ambient occlusion & rusticated plinth
  const aoGrad = alb.createLinearGradient(0, 820, 0, 1024);
  aoGrad.addColorStop(0.0, "rgba(28, 32, 30, 0.0)");
  aoGrad.addColorStop(0.55, "rgba(28, 32, 30, 0.28)");
  aoGrad.addColorStop(1.0, "rgba(20, 24, 22, 0.54)");
  alb.fillStyle = aoGrad;
  alb.fillRect(0, 820, size, 204);

  // Weathered granite stringcourses & cornices between floors
  const floorYs = [516, 642, 768, 892, 1016];
  for (const fy of floorYs) {
    alb.fillStyle = "#aeb0a8";
    alb.fillRect(0, fy - 4, size, 7);
    alb.fillStyle = "rgba(30, 32, 30, 0.48)";
    alb.fillRect(0, fy + 3, size, 4);
    bmp.fillStyle = "#ececec";
    bmp.fillRect(0, fy - 4, size, 7);
    bmp.fillStyle = "#2c2c2c";
    bmp.fillRect(0, fy + 3, size, 4);
  }

  // Classical stone pilasters framing every bay
  const bays = 8;
  const bayW = size / bays;
  for (let b = 0; b < bays; b++) {
    const px = b * bayW;
    alb.fillStyle = "rgba(176, 178, 170, 0.55)";
    alb.fillRect(px - 6, 512, 12, 512);
    bmp.fillStyle = "#d8d8d8";
    bmp.fillRect(px - 6, 512, 12, 512);
  }

  // Semicircular classical arched windows across 4 stories
  for (let floor = 0; floor < 4; floor++) {
    const fTop = 512 + floor * 128;
    const isGround = floor === 3;
    for (let b = 0; b < bays; b++) {
      const cx = b * bayW + bayW * 0.5;
      const winW = isGround ? bayW * 0.58 : bayW * 0.46;
      const winH = isGround ? 86 : 64;
      const wx = cx - winW * 0.5;
      const wy = fTop + 32;
      const archR = winW * 0.5;

      // Weathered stone arch surround
      alb.fillStyle = "#a8aaa2";
      alb.beginPath();
      alb.arc(cx, wy + archR, archR + 6, Math.PI, 0);
      alb.lineTo(wx + winW + 6, wy + winH + 5);
      alb.lineTo(wx - 6, wy + winH + 5);
      alb.closePath();
      alb.fill();
      bmp.fillStyle = "#dcdcdc";
      bmp.fillRect(wx - 6, wy - 4, winW + 12, winH + 9);

      const isLit = !isGround && rng() < 0.14;
      const fillCol = isGround ? "#1e2020" : isLit ? "#8c7448" : "#22282d";

      alb.fillStyle = fillCol;
      alb.beginPath();
      alb.arc(cx, wy + archR, archR, Math.PI, 0);
      alb.lineTo(wx + winW, wy + winH);
      alb.lineTo(wx, wy + winH);
      alb.closePath();
      alb.fill();

      bmp.fillStyle = "#181818";
      bmp.fillRect(wx, wy + 8, winW, winH - 8);
      rgh.fillStyle = isGround ? "#b0b0b0" : "#565656";
      rgh.fillRect(wx, wy, winW, winH);

      if (!isGround) {
        alb.fillStyle = "#8a8d86";
        alb.fillRect(cx - 2, wy + archR * 0.4, 4, winH - archR * 0.4);
        alb.fillRect(wx, wy + winH * 0.52, winW, 4);
        alb.fillStyle = "#b0b2aa";
        alb.fillRect(wx - 9, wy + winH, winW + 18, 6);
        alb.fillStyle = "rgba(22, 24, 24, 0.46)";
        alb.fillRect(wx - 9, wy + winH + 6, winW + 18, 4);
        bmp.fillStyle = "#f4f4f4";
        bmp.fillRect(wx - 9, wy + winH, winW + 18, 6);
      }
    }
  }

  return {
    map: finalizeTexture(cAlb, true, true),
    bumpMap: finalizeTexture(cBmp, false, true),
    roughnessMap: finalizeTexture(cRgh, false, true),
  };
}

function createStoneworkAtlasTextures() {
  const size = 1024;
  const cAlb = makeCanvas(size, size);
  const cBmp = makeCanvas(size, size);
  if (!cAlb) return { map: null, bumpMap: null };

  const alb = cAlb.getContext("2d");
  const bmp = cBmp.getContext("2d");
  const rng = createRng(9127);

  // Band 2 (y = 0..256): Weathered ribbed dome stonework / aged bronze patina
  alb.fillStyle = "#8c928e";
  alb.fillRect(0, 0, size, 256);
  bmp.fillStyle = "#8a8a8a";
  bmp.fillRect(0, 0, size, 256);
  const ribs = 32;
  const rw = size / ribs;
  for (let i = 0; i < ribs; i++) {
    const x = i * rw;
    alb.fillStyle = "#a2a8a2";
    alb.fillRect(x + 2, 0, 5, 256);
    alb.fillStyle = "rgba(28, 34, 32, 0.34)";
    alb.fillRect(x + 7, 0, 3, 256);
    bmp.fillStyle = "#e4e4e4";
    bmp.fillRect(x + 2, 0, 5, 256);
    bmp.fillStyle = "#323232";
    bmp.fillRect(x + 7, 0, 3, 256);
  }
  for (let y = 0; y < 256; y += 32) {
    alb.fillStyle = "rgba(32, 36, 34, 0.26)";
    alb.fillRect(0, y, size, 2);
  }

  // Band 1 (y = 256..512): Weathered classical colonnade & shadowed semicircular arcade
  alb.fillStyle = "#8e918c";
  alb.fillRect(0, 256, size, 256);
  bmp.fillStyle = "#949494";
  bmp.fillRect(0, 256, size, 256);
  alb.fillStyle = "#a0a29b";
  alb.fillRect(0, 256, size, 32);
  alb.fillRect(0, 480, size, 32);
  alb.fillStyle = "rgba(26, 28, 28, 0.45)";
  alb.fillRect(0, 288, size, 6);
  const arches = 4;
  const aw = size / arches;
  for (let i = 0; i < arches; i++) {
    const cx = i * aw + aw * 0.5;
    const rad = aw * 0.32;
    alb.fillStyle = "#2b3032";
    alb.beginPath();
    alb.arc(cx, 358, rad, Math.PI, 0);
    alb.lineTo(cx + rad, 480);
    alb.lineTo(cx - rad, 480);
    alb.closePath();
    alb.fill();
    bmp.fillStyle = "#202020";
    bmp.fillRect(cx - rad, 324, rad * 2, 156);
    const px = i * aw;
    alb.fillStyle = "#9b9d96";
    alb.fillRect(px - 20, 294, 40, 186);
    bmp.fillStyle = "#dedede";
    bmp.fillRect(px - 20, 294, 40, 186);
  }

  // Band 0 (y = 512..1024): Weathered cool-warm gray limestone & granite ashlar
  alb.fillStyle = "#7e827f";
  alb.fillRect(0, 512, size, 512);
  bmp.fillStyle = "#808080";
  bmp.fillRect(0, 512, size, 512);

  const rows = 20;
  const rh = 512 / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = 512 + r * rh;
    const cols = 12;
    const cw = size / cols;
    const off = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x0 = c * cw + off;
      const base = 154 + Math.floor((rng() - 0.5) * 32);
      const wOff = Math.floor((rng() - 0.5) * 8);
      alb.fillStyle = `rgb(${base + wOff}, ${base + 2}, ${base - wOff})`;
      alb.fillRect(x0 + 2, y0 + 2, cw - 4, rh - 4);
      const bv = 132 + Math.floor((rng() - 0.5) * 48);
      bmp.fillStyle = `rgb(${bv},${bv},${bv})`;
      bmp.fillRect(x0 + 2, y0 + 2, cw - 4, rh - 4);
    }
    alb.fillStyle = "rgba(32, 35, 34, 0.48)";
    alb.fillRect(0, y0, size, 2.5);
    bmp.fillStyle = "#2c2c2c";
    bmp.fillRect(0, y0, size, 2.5);
  }
  // Weathering rain streaks & mossy base darkening
  for (let s = 0; s < 160; s++) {
    const sx = rng() * size;
    const sy = 512 + rng() * 380;
    alb.fillStyle = `rgba(34, 40, 34, ${0.08 + rng() * 0.14})`;
    alb.fillRect(sx, sy, 4 + rng() * 14, 30 + rng() * 110);
  }
  alb.fillStyle = "#959892";
  alb.fillRect(0, 524, size, 14);
  alb.fillStyle = "rgba(22, 25, 24, 0.48)";
  alb.fillRect(0, 538, size, 8);
  bmp.fillStyle = "#e8e8e8";
  bmp.fillRect(0, 524, size, 14);

  return {
    map: finalizeTexture(cAlb, true, true),
    bumpMap: finalizeTexture(cBmp, false, true),
  };
}

function createGroundAtlasTextures() {
  const size = 1024;
  const cAlb = makeCanvas(size, size);
  const cBmp = makeCanvas(size, size);
  if (!cAlb) return { map: null, bumpMap: null };

  const alb = cAlb.getContext("2d");
  const bmp = cBmp.getContext("2d");
  const rng = createRng(7711);

  // Band 2 (y = 0..341): Deep lush forest parkland & mossy earth
  alb.fillStyle = "#2f472a";
  alb.fillRect(0, 0, size, 342);
  bmp.fillStyle = "#808080";
  bmp.fillRect(0, 0, size, 342);
  for (let i = 0; i < 4500; i++) {
    const x = rng() * size;
    const y = rng() * 340;
    const g = 52 + Math.floor(rng() * 36);
    alb.fillStyle = `rgb(${Math.floor(g * 0.68)}, ${g}, ${Math.floor(g * 0.56)})`;
    alb.fillRect(x, y, 6 + rng() * 12, 4 + rng() * 9);
    const bv = 95 + Math.floor(rng() * 65);
    bmp.fillStyle = `rgb(${bv},${bv},${bv})`;
    bmp.fillRect(x, y, 5, 5);
  }

  // Band 1 (y = 342..682): Weathered dark-gray limestone flagstone avenues & court
  alb.fillStyle = "#5f6461";
  alb.fillRect(0, 342, size, 341);
  bmp.fillStyle = "#888888";
  bmp.fillRect(0, 342, size, 341);
  const tStep = 64;
  for (let y = 342; y < 682; y += tStep) {
    for (let x = 0; x < size; x += tStep) {
      const v = 96 + Math.floor((rng() - 0.5) * 18);
      alb.fillStyle = `rgb(${v + 1}, ${v + 3}, ${v})`;
      alb.fillRect(x + 2, y + 2, tStep - 4, tStep - 4);
      alb.strokeStyle = "rgba(30, 34, 33, 0.52)";
      alb.lineWidth = 2.5;
      alb.strokeRect(x + 1, y + 1, tStep - 2, tStep - 2);
      bmp.fillStyle = "#b0b0b0";
      bmp.fillRect(x + 2, y + 2, tStep - 4, tStep - 4);
    }
  }

  // Band 0 (y = 683..1024): Dark shadowed street-canyon stone cobble (#3e4442)
  alb.fillStyle = "#3e4442";
  alb.fillRect(0, 683, size, 341);
  bmp.fillStyle = "#707070";
  bmp.fillRect(0, 683, size, 341);
  const cRows = 24;
  const cCols = 42;
  const crh = 341 / cRows;
  const ccw = size / cCols;
  for (let r = 0; r < cRows; r++) {
    const y0 = 683 + r * crh;
    const off = (r % 2) * (ccw * 0.5);
    for (let c = -1; c <= cCols; c++) {
      const x0 = c * ccw + off;
      const v = 64 + Math.floor((rng() - 0.5) * 20);
      alb.fillStyle = `rgb(${v - 1}, ${v + 3}, ${v + 1})`;
      alb.fillRect(x0 + 1.5, y0 + 1.5, ccw - 3, crh - 3);
      const bv = 128 + Math.floor((rng() - 0.5) * 56);
      bmp.fillStyle = `rgb(${bv},${bv},${bv})`;
      bmp.fillRect(x0 + 1.5, y0 + 1.5, ccw - 3, crh - 3);
    }
  }

  return {
    map: finalizeTexture(cAlb, true, true),
    bumpMap: finalizeTexture(cBmp, false, true),
  };
}

// ---------------------------------------------------------------------------
// 8 Weathered Classical Building Archetypes (Slate / Muted Stone — ZERO Gothic!)
// ---------------------------------------------------------------------------
function buildBuildingArchetypes() {
  // Weathered cool-warm gray limestone & dark granite trim (NO bright white plastic!)
  const WALL_STONE = [0.84, 0.84, 0.80];
  const WALL_LIGHT = [0.89, 0.88, 0.84];
  const WALL_DARK = [0.72, 0.73, 0.71];
  const TRIM_GRANITE = [0.62, 0.64, 0.64];

  // Authentic classical metropolis roof variation: slate-blue, weathered terracotta, warm ochre, moss-charcoal
  const ROOF_SLATE = [0.50, 0.56, 0.62];
  const ROOF_BLUEGRAY = [0.44, 0.53, 0.61];
  const ROOF_CHARCOAL = [0.40, 0.44, 0.46];
  const ROOF_MOSS = [0.45, 0.51, 0.43];
  const ROOF_OCHRE = [0.78, 0.56, 0.40];
  const ROOF_TAUPE = [0.70, 0.58, 0.48];
  const DOME_PATINA = [0.42, 0.52, 0.48];
  const DOME_LEAD = [0.54, 0.58, 0.60];

  const F_MIN = 0.02, F_MAX = 0.48;
  const R_MIN = 0.53, R_MAX = 0.97;

  // 0: Low-Pitched Weathered Slate Insula Townhouse
  const arch0 = mergeBufferGeometries([
    makeBox(1.04, 0.16, 0.84, 0, 0.08, 0, WALL_DARK, F_MIN, 0.14, 1.0),
    makeBox(0.98, 0.88, 0.78, 0, 0.60, 0, WALL_STONE, F_MIN, F_MAX, 1.0),
    makeBox(1.04, 0.06, 0.84, 0, 1.06, 0, TRIM_GRANITE, F_MIN, 0.10, 1.0),
    makeHippedRoof(1.00, 0.16, 0.80, 0, 1.09, 0, ROOF_SLATE, R_MIN, R_MAX),
  ]);

  // 1: Low-Pitched Blue-Gray Slate Classical Domus
  const arch1 = mergeBufferGeometries([
    makeBox(0.98, 0.18, 0.84, 0, 0.09, 0, WALL_DARK, F_MIN, 0.14, 1.0),
    makeBox(0.92, 0.96, 0.78, 0, 0.66, 0, WALL_LIGHT, F_MIN, F_MAX, 1.0),
    makeBox(0.98, 0.07, 0.84, 0, 1.16, 0, TRIM_GRANITE, F_MIN, 0.10, 1.0),
    makeGableRoof(0.94, 0.15, 0.80, 0, 1.19, 0, ROOF_BLUEGRAY, WALL_LIGHT, R_MIN, R_MAX, F_MIN, F_MAX),
  ]);

  // 2: Peristyle Courtyard Villa (4 low-pitched mossy/taupe wings around atrium)
  const arch2 = mergeBufferGeometries([
    makeBox(1.40, 0.14, 1.28, 0, 0.07, 0, WALL_DARK, F_MIN, 0.12, 1.5),
    makeBox(1.36, 0.68, 0.36, 0, 0.48, 0.44, WALL_STONE, F_MIN, F_MAX, 1.5),
    makeHippedRoof(1.36, 0.16, 0.36, 0, 0.82, 0.44, ROOF_TAUPE, R_MIN, R_MAX),
    makeBox(1.36, 0.68, 0.36, 0, 0.48, -0.44, WALL_STONE, F_MIN, F_MAX, 1.5),
    makeHippedRoof(1.36, 0.16, 0.36, 0, 0.82, -0.44, ROOF_TAUPE, R_MIN, R_MAX),
    makeBox(0.34, 0.64, 0.58, 0.51, 0.46, 0, WALL_LIGHT, F_MIN, F_MAX, 0.75),
    makeHippedRoof(0.34, 0.15, 0.58, 0.51, 0.78, 0, ROOF_SLATE, R_MIN, R_MAX),
    makeBox(0.34, 0.64, 0.58, -0.51, 0.46, 0, WALL_LIGHT, F_MIN, F_MAX, 0.75),
    makeHippedRoof(0.34, 0.15, 0.58, -0.51, 0.78, 0, ROOF_SLATE, R_MIN, R_MAX),
  ]);

  // 3: Domed Classical Civic Basilica / Rotunda (dark-patina bronze dome)
  const arch3 = mergeBufferGeometries([
    makeBox(1.18, 0.16, 1.08, 0, 0.08, 0, WALL_DARK, F_MIN, 0.12, 1.25),
    makeBox(1.10, 0.88, 0.80, 0, 0.60, 0, WALL_LIGHT, F_MIN, F_MAX, 1.25),
    makeBox(0.74, 0.84, 1.04, 0, 0.58, 0, WALL_LIGHT, F_MIN, F_MAX, 1.0),
    makeGableRoof(1.10, 0.16, 0.80, 0, 1.04, 0, ROOF_CHARCOAL, WALL_LIGHT, R_MIN, R_MAX, F_MIN, F_MAX),
    makeCyl(0.34, 0.36, 0.32, 10, 0, 1.26, 0, WALL_STONE, F_MIN, F_MAX, 2.0),
    makeDome(0.35, 0.76, 10, 7, 0, 1.41, 0, DOME_PATINA, R_MIN, R_MAX, 2.0),
    makeDome(0.08, 0.85, 8, 5, 0, 1.67, 0, DOME_LEAD, R_MIN, R_MAX, 1.0),
  ]);

  // 4: Flat-Topped Crenellated Square Classical Watchtower / Campanile
  const arch4 = mergeBufferGeometries([
    makeBox(0.70, 0.22, 0.70, 0, 0.11, 0, WALL_DARK, F_MIN, 0.16, 1.0),
    makeBox(0.62, 1.42, 0.62, 0, 0.93, 0, WALL_STONE, F_MIN, F_MAX, 1.0),
    makeBox(0.72, 0.12, 0.72, 0, 1.68, 0, TRIM_GRANITE, F_MIN, 0.14, 1.0),
    makeBox(0.16, 0.15, 0.16, -0.25, 1.81, -0.25, WALL_DARK, F_MIN, 0.14, 0.4),
    makeBox(0.16, 0.15, 0.16, 0.25, 1.81, -0.25, WALL_DARK, F_MIN, 0.14, 0.4),
    makeBox(0.16, 0.15, 0.16, -0.25, 1.81, 0.25, WALL_DARK, F_MIN, 0.14, 0.4),
    makeBox(0.16, 0.15, 0.16, 0.25, 1.81, 0.25, WALL_DARK, F_MIN, 0.14, 0.4),
    makeHippedRoof(0.58, 0.11, 0.58, 0, 1.74, 0, ROOF_CHARCOAL, R_MIN, R_MAX),
  ]);

  // 5: Colonnaded Market Arcade / Warehouse Hall (desaturated sandstone-ochre roof)
  const arch5 = mergeBufferGeometries([
    makeBox(1.56, 0.34, 0.92, 0, 0.17, 0, WALL_DARK, F_MIN, 0.24, 2.0),
    makeBox(1.46, 0.60, 0.76, 0, 0.64, 0, WALL_STONE, F_MIN, F_MAX, 2.0),
    makeBox(1.52, 0.06, 0.82, 0, 0.96, 0, TRIM_GRANITE, F_MIN, 0.10, 2.0),
    makeHippedRoof(1.50, 0.20, 0.80, 0, 0.99, 0, ROOF_OCHRE, R_MIN, R_MAX),
    makeBox(0.86, 0.16, 0.38, 0, 1.14, 0, WALL_LIGHT, F_MIN, 0.22, 1.0),
    makeHippedRoof(0.88, 0.12, 0.40, 0, 1.22, 0, ROOF_SLATE, R_MIN, R_MAX),
  ]);

  // 6: L-Shaped Patrician Villa with Weathered Slate & Mossy Roofs
  const arch6 = mergeBufferGeometries([
    makeBox(1.28, 0.90, 0.66, 0, 0.45, -0.22, WALL_LIGHT, F_MIN, F_MAX, 1.5),
    makeHippedRoof(1.28, 0.18, 0.66, 0, 0.90, -0.22, ROOF_MOSS, R_MIN, R_MAX),
    makeBox(0.60, 0.84, 0.76, -0.34, 0.42, 0.28, WALL_STONE, F_MIN, F_MAX, 1.0),
    makeHippedRoof(0.60, 0.16, 0.76, -0.34, 0.84, 0.28, ROOF_BLUEGRAY, R_MIN, R_MAX),
    makeBox(0.38, 1.16, 0.38, 0.40, 0.58, 0.22, WALL_STONE, F_MIN, F_MAX, 1.0),
    makeBox(0.44, 0.08, 0.44, 0.40, 1.19, 0.22, TRIM_GRANITE, F_MIN, 0.12, 1.0),
    makeDome(0.18, 0.72, 8, 5, 0.40, 1.22, 0.22, DOME_LEAD, R_MIN, R_MAX, 1.5),
  ]);

  // 7: Flat-Parapet Colonnaded Civic Hall / Terraced Classical Insula
  const arch7 = mergeBufferGeometries([
    makeBox(0.92, 0.36, 0.94, 0, 0.18, 0, WALL_DARK, F_MIN, 0.24, 1.0),
    makeBox(0.88, 0.92, 0.90, 0, 0.82, 0, WALL_STONE, F_MIN, F_MAX, 1.0),
    makeBox(0.96, 0.08, 0.98, 0, 1.32, 0, TRIM_GRANITE, F_MIN, 0.12, 1.0),
    makeBox(0.88, 0.08, 0.92, 0, 1.40, 0, WALL_DARK, F_MIN, 0.12, 1.0),
    makeBox(0.48, 0.12, 0.52, 0, 1.46, 0, WALL_LIGHT, F_MIN, 0.16, 0.6),
    makeHippedRoof(0.50, 0.10, 0.54, 0, 1.52, 0, ROOF_CHARCOAL, R_MIN, R_MAX),
  ]);

  return [arch0, arch1, arch2, arch3, arch4, arch5, arch6, arch7];
}

// ---------------------------------------------------------------------------
// Razor-Thin Weathered Dark-Stone Ring Walls, Bastion Towers & Gates
// ---------------------------------------------------------------------------
function addFortifiedRingWall(stoneGeos, {
  cx = 0,
  cz = 0,
  radius,
  baseY,
  height,
  thickness,
  segments = 96,
  towerCount = 24,
  avenueAngles = [],
  gateHalfAngle = 0.04,
  merlonEvery = 2,
  stoneColor = [0.64, 0.66, 0.65],
  trimColor = [0.52, 0.55, 0.56],
}) {
  const S_MIN = 0.02, S_MAX = 0.48;
  const segAngle = (Math.PI * 2) / segments;
  const chordLen = 2 * radius * Math.sin(segAngle * 0.5) * 1.03;

  const isNearGate = (ang) => {
    for (const ga of avenueAngles) {
      const diff = Math.abs(((ang - ga + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (diff < gateHalfAngle) return true;
    }
    return false;
  };

  for (let i = 0; i < segments; i++) {
    const a = (i + 0.5) * segAngle;
    if (isNearGate(a)) continue;

    const wx = cx + Math.cos(a) * radius;
    const wz = cz + Math.sin(a) * radius;

    const wall = makeBox(chordLen, height, thickness, 0, height * 0.5, 0, stoneColor, S_MIN, S_MAX, Math.max(1, chordLen / 16));
    wall.rotateY(-a + Math.PI * 0.5);
    wall.translate(wx, baseY, wz);
    stoneGeos.push(wall);

    const parapetH = 1.5;
    const merlonW = Math.min(2.0, chordLen * 0.34);
    const outerR = radius + thickness * 0.42;
    const innerR = radius - thickness * 0.42;

    if (i % merlonEvery === 0) {
      for (const sideR of [outerR, innerR]) {
        const mx = cx + Math.cos(a) * sideR;
        const mz = cz + Math.sin(a) * sideR;
        const merlon = makeBox(merlonW, parapetH, 0.85, 0, parapetH * 0.5, 0, trimColor, S_MIN, 0.18, 0.4);
        merlon.rotateY(-a + Math.PI * 0.5);
        merlon.translate(mx, baseY + height, mz);
        stoneGeos.push(merlon);
      }
    }
  }

  for (let t = 0; t < towerCount; t++) {
    const a = (t / towerCount) * Math.PI * 2;
    if (isNearGate(a)) continue;
    const tx = cx + Math.cos(a) * (radius + thickness * 0.15);
    const tz = cz + Math.sin(a) * (radius + thickness * 0.15);
    const tr = Math.max(3.4, thickness * 0.95);
    const th = height + 4.5;
    pushCrenellatedRoundTower(stoneGeos, tx, baseY, tz, tr, th, stoneColor, trimColor, S_MIN, S_MAX, 8);
  }

  for (const ga of avenueAngles) {
    const gx = cx + Math.cos(ga) * radius;
    const gz = cz + Math.sin(ga) * radius;
    const gateW = Math.max(16, radius * gateHalfAngle * 2.0);
    const gateH = height + 7.0;
    const pierR = Math.max(4.0, thickness * 1.18);
    const clearW = Math.max(10, gateW - pierR * 2.2);

    const parts = [];
    pushCrenellatedRoundTower(parts, -gateW * 0.48, 0, 0, pierR, gateH + 3.2, stoneColor, trimColor, S_MIN, S_MAX, 8);
    pushCrenellatedRoundTower(parts, gateW * 0.48, 0, 0, pierR, gateH + 3.2, stoneColor, trimColor, S_MIN, S_MAX, 8);

    const archClearH = Math.min(height * 0.62, 12.0);
    const upperH = gateH - archClearH;
    parts.push(makeBox(clearW + pierR * 0.85, upperH, thickness * 1.45, 0, archClearH + upperH * 0.5, 0, trimColor, S_MIN, S_MAX, 2.0));
    parts.push(makeBox(clearW + pierR * 1.05, 1.3, thickness * 1.65, 0, gateH + 0.65, 0, trimColor, S_MIN, 0.16, 2.0));
    for (let m = -2; m <= 2; m++) {
      parts.push(makeBox(2.0, 2.0, thickness * 1.35, m * (clearW * 0.22), gateH + 2.1, 0, trimColor, S_MIN, 0.16, 0.5));
    }

    const mergedGate = mergeBufferGeometries(parts);
    mergedGate.rotateY(-ga + Math.PI * 0.5);
    mergedGate.translate(gx, baseY, gz);
    stoneGeos.push(mergedGate);
  }
}

/**
 * Unmistakable colossal weathered dark-stone oval Colosseum amphitheater
 * with 3 classical semicircular arcaded tiers and inner seating bowl.
 */
function addAmphitheaterLandmark(stoneGeos, cx, baseY, cz, rx = 56, rz = 46, height = 28, rotY = 0) {
  const C_MIN = 0.52, C_MAX = 0.74;
  const S_MIN = 0.02, S_MAX = 0.48;
  const segs = 36;
  const colOuter = [0.68, 0.69, 0.66];
  const colTrim = [0.54, 0.57, 0.57];
  const colSeat = [0.58, 0.59, 0.56];
  const sandCol = [0.56, 0.52, 0.44];

  const parts = [];
  const tiers = [
    { s: 1.00, h: height * 0.35, y: height * 0.175 },
    { s: 0.97, h: height * 0.34, y: height * 0.52 },
    { s: 0.94, h: height * 0.31, y: height * 0.845 },
  ];

  for (const t of tiers) {
    const aRx = rx * t.s;
    const aRz = rz * t.s;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const x0 = Math.cos(a0) * aRx, z0 = Math.sin(a0) * aRz;
      const x1 = Math.cos(a1) * aRx, z1 = Math.sin(a1) * aRz;
      const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
      const chord = Math.hypot(x1 - x0, z1 - z0) * 1.05;
      const ang = Math.atan2(z1 - z0, x1 - x0);
      const b = makeBox(chord, t.h, 4.4, 0, 0, 0, colOuter, C_MIN, C_MAX, 0.5);
      b.rotateY(-ang);
      b.translate(mx, t.y, mz);
      parts.push(b);
    }
  }

  // Attic cornice rim ring
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const x0 = Math.cos(a0) * rx * 0.94, z0 = Math.sin(a0) * rz * 0.94;
    const x1 = Math.cos(a1) * rx * 0.94, z1 = Math.sin(a1) * rz * 0.94;
    const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
    const chord = Math.hypot(x1 - x0, z1 - z0) * 1.06;
    const ang = Math.atan2(z1 - z0, x1 - x0);
    const rim = makeBox(chord, 2.0, 5.4, 0, 0, 0, colTrim, S_MIN, 0.16, 0.5);
    rim.rotateY(-ang);
    rim.translate(mx, height + 1.0, mz);
    parts.push(rim);
  }

  // Tiered interior stone seating bowl
  for (let step = 0; step < 4; step++) {
    const frac = 0.58 + (step + 0.5) * 0.085;
    const srX = rx * frac;
    const srZ = rz * frac;
    const sh = 3.6 + step * 4.6;
    const thick = (rx * 0.34) / 3.8;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const x0 = Math.cos(a0) * srX, z0 = Math.sin(a0) * srZ;
      const x1 = Math.cos(a1) * srX, z1 = Math.sin(a1) * srZ;
      const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
      const chord = Math.hypot(x1 - x0, z1 - z0) * 1.06;
      const ang = Math.atan2(z1 - z0, x1 - x0);
      const b = makeBox(chord, sh, thick, 0, 0, 0, colSeat, S_MIN, 0.25, 0.8);
      b.rotateY(-ang);
      b.translate(mx, sh * 0.5, mz);
      parts.push(b);
    }
  }

  // Elliptical arena floor
  const floor = makeCyl(1.0, 1.0, 1.6, 28, 0, 0.8, 0, sandCol, S_MIN, 0.12, 2.0);
  floor.scale(rx * 0.58, 1.0, rz * 0.58);
  parts.push(floor);

  const merged = mergeBufferGeometries(parts);
  if (rotY !== 0) merged.rotateY(rotY);
  merged.translate(cx, baseY, cz);
  stoneGeos.push(merged);
}

/**
 * Classical weathered limestone domed rotunda temple with prominent
 * dark-patina bronze/slate hemispherical dome.
 */
function addTempleRotundaLandmark(stoneGeos, cx, baseY, cz, radius = 44, height = 56) {
  const S_MIN = 0.02, S_MAX = 0.48;
  const C_MIN = 0.52, C_MAX = 0.74;
  const D_MIN = 0.77, D_MAX = 0.98;
  const stone = [0.74, 0.75, 0.72];
  const trim = [0.58, 0.60, 0.59];
  const domePatina = [0.34, 0.43, 0.40];
  const domeTrim = [0.46, 0.52, 0.48];

  stoneGeos.push(makeCyl(radius * 1.12, radius * 1.16, 2.4, 24, cx, baseY + 1.2, cz, trim, S_MIN, 0.14, 4.0));
  stoneGeos.push(makeCyl(radius * 1.05, radius * 1.08, 2.4, 24, cx, baseY + 3.6, cz, stone, S_MIN, 0.14, 4.0));
  stoneGeos.push(makeCyl(radius * 0.88, radius * 0.90, height * 0.42, 24, cx, baseY + 4.8 + height * 0.21, cz, stone, C_MIN, C_MAX, 3.0));
  stoneGeos.push(makeCyl(radius * 0.74, radius * 0.76, height * 0.18, 20, cx, baseY + 4.8 + height * 0.51, cz, trim, C_MIN, C_MAX, 2.5));
  stoneGeos.push(makeDome(radius * 0.75, 0.84, 24, 12, cx, baseY + 4.8 + height * 0.59, cz, domePatina, D_MIN, D_MAX, 4.0));

  const cupolaY = baseY + 4.8 + height * 0.59 + radius * 0.61;
  stoneGeos.push(makeCyl(radius * 0.15, radius * 0.17, height * 0.12, 12, cx, cupolaY, cz, stone, C_MIN, C_MAX, 1.0));
  stoneGeos.push(makeDome(radius * 0.16, 0.78, 12, 8, cx, cupolaY + height * 0.06, cz, domeTrim, D_MIN, D_MAX, 1.0));

  const colCount = 20;
  for (let i = 0; i < colCount; i++) {
    const a = (i / colCount) * Math.PI * 2;
    stoneGeos.push(makeCyl(1.3, 1.5, height * 0.40, 8, cx + Math.cos(a) * (radius * 0.97), baseY + 4.8 + height * 0.20, cz + Math.sin(a) * (radius * 0.97), stone, S_MIN, 0.30, 1.0));
  }
}

/**
 * Compact weathered limestone central sanctum colonnade cleanly framing the
 * slender Hero Tower inside innerRadius = 118.
 */
function addCentralColonnade(stoneGeos, baseY, daisR = 68, colR = 102, avenueAngles = []) {
  const S_MIN = 0.02, S_MAX = 0.48;
  const C_MIN = 0.52, C_MAX = 0.74;
  const stone = [0.74, 0.75, 0.72];
  const trim = [0.56, 0.59, 0.59];

  stoneGeos.push(makeCyl(daisR * 1.06, daisR * 1.09, 1.2, 48, 0, baseY + 0.6, 0, trim, S_MIN, 0.12, 10.0));
  stoneGeos.push(makeCyl(daisR * 0.99, daisR * 1.02, 1.2, 48, 0, baseY + 1.8, 0, stone, S_MIN, 0.12, 10.0));

  const segs = 48;
  const segA = (Math.PI * 2) / segs;
  const chord = 2 * colR * Math.sin(segA * 0.5) * 1.04;
  for (let i = 0; i < segs; i++) {
    const a = (i + 0.5) * segA;
    let blocked = false;
    for (const ga of avenueAngles) {
      const diff = Math.abs(((a - ga + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (diff < 0.13) blocked = true;
    }
    if (blocked) continue;
    const px = Math.cos(a) * colR;
    const pz = Math.sin(a) * colR;
    const colWall = makeBox(chord, 11.5, 3.8, 0, 5.75, 0, stone, C_MIN, C_MAX, 0.5);
    colWall.rotateY(-a + Math.PI * 0.5);
    colWall.translate(px, baseY, pz);
    stoneGeos.push(colWall);

    const cap = makeBox(chord * 1.02, 1.6, 4.6, 0, 12.3, 0, trim, S_MIN, 0.14, 0.6);
    cap.rotateY(-a + Math.PI * 0.5);
    cap.translate(px, baseY, pz);
    stoneGeos.push(cap);
  }
}

/**
 * Heavy monumental weathered dark-stone multi-pier bridge with rhythmic deep
 * semicircular arches, projecting cutwater piers, and dark cobbled roadway.
 */
function addMultiArchBridge(stoneGeos, groundGeos, x0, z0, x1, z1, width = 18, deckY = 14.5, pierSpacing = 38) {
  const S_MIN = 0.02, S_MAX = 0.48;
  const G_COB_MIN = 0.02, G_COB_MAX = 0.31;
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 10) return;
  const yaw = Math.atan2(dx, dz);
  const effSpacing = len > 1100 ? Math.max(pierSpacing, 48) : pierSpacing;
  const spans = Math.max(2, Math.round(len / effSpacing));
  const spanLen = len / spans;
  const stoneCol = [0.64, 0.66, 0.65];
  const trimCol = [0.54, 0.57, 0.57];
  const vaultCol = [0.46, 0.49, 0.49];

  const bridgeParts = [];
  bridgeParts.push(makeBox(width, 3.2, len, 0, deckY - 1.6, len * 0.5, stoneCol, S_MIN, 0.22, len / 18));
  bridgeParts.push(makeBox(1.5, 2.2, len, -width * 0.5 + 0.75, deckY + 1.1, len * 0.5, trimCol, S_MIN, 0.16, len / 18));
  bridgeParts.push(makeBox(1.5, 2.2, len, width * 0.5 - 0.75, deckY + 1.1, len * 0.5, trimCol, S_MIN, 0.16, len / 18));

  const pierW = Math.min(7.4, spanLen * 0.22);
  const archClearSpan = spanLen - pierW;
  const archR = Math.min(archClearSpan * 0.5, deckY - 3.2);
  const springY = deckY - 3.0 - archR;

  for (let i = 0; i <= spans; i++) {
    const z = i * spanLen;
    const pierH = deckY + 16.0;
    bridgeParts.push(makeBox(width + 3.4, pierH, pierW, 0, pierH * 0.5 - 18.0, z, stoneCol, S_MIN, S_MAX, 1.0));
    bridgeParts.push(makeCyl(2.8, 4.2, deckY + 14.0, 6, -width * 0.5 - 2.0, (deckY - 16.0) * 0.5, z, trimCol, S_MIN, S_MAX, 1.0));
    bridgeParts.push(makeCyl(2.8, 4.2, deckY + 14.0, 6, width * 0.5 + 2.0, (deckY - 16.0) * 0.5, z, trimCol, S_MIN, S_MAX, 1.0));
    bridgeParts.push(makeBox(2.4, 3.6, 3.0, -width * 0.5 + 0.6, deckY + 1.8, z, trimCol, S_MIN, 0.18, 0.4));
    bridgeParts.push(makeBox(2.4, 3.6, 3.0, width * 0.5 - 0.6, deckY + 1.8, z, trimCol, S_MIN, 0.18, 0.4));

    if (i < spans) {
      const zCenter = z + spanLen * 0.5;
      const archSegs = 8;
      for (let k = 0; k < archSegs; k++) {
        const a0 = (k / archSegs) * Math.PI;
        const a1 = ((k + 1) / archSegs) * Math.PI;
        const aMid = (a0 + a1) * 0.5;
        const zA = zCenter - Math.cos(aMid) * (archClearSpan * 0.5);
        const yArch = springY + Math.sin(aMid) * archR;
        const spandrelH = Math.max(0.9, (deckY - 2.8) - yArch);
        const segZ = (archClearSpan / archSegs) * 1.14;
        bridgeParts.push(makeBox(width - 0.6, spandrelH, segZ, 0, yArch + spandrelH * 0.5, zA, vaultCol, S_MIN, 0.28, 0.5));
      }
    }
  }

  const mergedBridge = mergeBufferGeometries(bridgeParts);
  mergedBridge.rotateY(yaw);
  mergedBridge.translate(x0, 0, z0);
  stoneGeos.push(mergedBridge);

  const road = makeBox(width - 3.0, 0.4, len, 0, deckY + 0.15, len * 0.5, [0.76, 0.78, 0.77], G_COB_MIN, G_COB_MAX, len / 16);
  road.rotateY(yaw);
  road.translate(x0, 0, z0);
  groundGeos.push(road);
}

/**
 * Weathered stone mainland bridgehead abutment, sloped cobbled approach ramp,
 * and crenellated twin gatehouse bastion towers.
 */
function addMainlandBridgeheadAbutment(stoneGeos, groundGeos, bx1, bz1, bridgeAngle, width = 20, deckY = 15.5) {
  const S_MIN = 0.02, S_MAX = 0.48;
  const G_COB_MIN = 0.02, G_COB_MAX = 0.31;
  const stoneCol = [0.64, 0.66, 0.65];
  const trimCol = [0.54, 0.57, 0.57];

  const dirX = Math.cos(bridgeAngle);
  const dirZ = Math.sin(bridgeAngle);
  const yaw = Math.atan2(dirX, dirZ);

  const stoneParts = [];
  const roadParts = [];

  const abutH = deckY + 18.0;
  stoneParts.push(makeBox(width + 12.0, abutH, 34.0, 0, abutH * 0.5 - 18.0, 12.0, stoneCol, S_MIN, S_MAX, 2.0));
  stoneParts.push(makeBox(10.0, abutH * 0.80, 44.0, -(width * 0.5 + 8.0), abutH * 0.40 - 18.0, 26.0, stoneCol, S_MIN, S_MAX, 2.0));
  stoneParts.push(makeBox(10.0, abutH * 0.80, 44.0, (width * 0.5 + 8.0), abutH * 0.40 - 18.0, 26.0, stoneCol, S_MIN, S_MAX, 2.0));

  const rampSteps = 6;
  const rampLen = 78.0;
  const stepLen = rampLen / rampSteps;
  for (let s = 0; s < rampSteps; s++) {
    const t = (s + 0.5) / rampSteps;
    const topY = deckY * (1.0 - t * 0.72);
    const zPos = 24.0 + (s + 0.5) * stepLen;
    const segH = topY + 18.0;
    stoneParts.push(makeBox(width + 2.0, segH, stepLen * 1.06, 0, segH * 0.5 - 18.0, zPos, stoneCol, S_MIN, S_MAX, 1.5));
    stoneParts.push(makeBox(1.3, 1.8, stepLen * 1.06, -width * 0.5 - 0.2, topY + 0.9, zPos, trimCol, S_MIN, 0.16, 0.8));
    stoneParts.push(makeBox(1.3, 1.8, stepLen * 1.06, width * 0.5 + 0.2, topY + 0.9, zPos, trimCol, S_MIN, 0.16, 0.8));
    roadParts.push(makeBox(width - 2.0, 0.4, stepLen * 1.08, 0, topY + 0.15, zPos, [0.76, 0.78, 0.77], G_COB_MIN, G_COB_MAX, 1.5));
  }

  pushCrenellatedRoundTower(stoneParts, -(width * 0.5 + 4.5), 0, 10.0, 7.6, deckY + 15.0, stoneCol, trimCol, S_MIN, S_MAX, 8);
  pushCrenellatedRoundTower(stoneParts, (width * 0.5 + 4.5), 0, 10.0, 7.6, deckY + 15.0, stoneCol, trimCol, S_MIN, S_MAX, 8);
  stoneParts.push(makeBox(width + 6.0, 5.8, 6.2, 0, deckY + 12.2, 10.0, trimCol, S_MIN, S_MAX, 2.0));
  stoneParts.push(makeBox(width + 8.0, 1.4, 7.2, 0, deckY + 15.6, 10.0, trimCol, S_MIN, 0.16, 2.0));

  const mergedStone = mergeBufferGeometries(stoneParts);
  mergedStone.rotateY(yaw);
  mergedStone.translate(bx1, 0, bz1);
  stoneGeos.push(mergedStone);

  const mergedRoad = mergeBufferGeometries(roadParts);
  mergedRoad.rotateY(yaw);
  mergedRoad.translate(bx1, 0, bz1);
  groundGeos.push(mergedRoad);
}

/**
 * Large circular weathered-stone satellite compound (academy or fortified citadel)
 * seated on a rocky embankment, packed with classical halls, instanced courtyard
 * buildings, and abundant dark-green trees, linked by a stone viaduct bridge.
 */
function addSatelliteIsland(stoneGeos, groundGeos, rockGeos, archetypeBuckets, treePositions, islandCfg, outerRadius, rng) {
  const S_MIN = 0.02, S_MAX = 0.48;
  const C_MIN = 0.52, C_MAX = 0.74;
  const D_MIN = 0.77, D_MAX = 0.98;
  const G_COB_MIN = 0.02, G_COB_MAX = 0.31;
  const G_GRS_MIN = 0.68, G_GRS_MAX = 0.98;

  const angleRad = ((islandCfg.angleDeg || 45) * Math.PI) / 180;
  const dist = islandCfg.distanceFromCenter || 950;
  const r = islandCfg.radius || 180;
  const cx = Math.cos(angleRad) * dist;
  const cz = Math.sin(angleRad) * dist;
  const topY = islandCfg.elevation || 8.0;

  const stone = [0.70, 0.72, 0.70];
  const trim = [0.55, 0.58, 0.58];
  const domePatina = [0.36, 0.45, 0.42];
  const slateRoof = [0.46, 0.50, 0.54];

  // Battered rocky/earthen slope beneath satellite compound
  rockGeos.push(makeRockyEmbankment(cx, cz, r + 1.0, r + 32.0, topY - 0.3, -18.0, 48, 0, 0, Math.round(dist * 13)));
  // Dark shadowed courtyard ground (parkland turf for academy, dark cobble for citadel)
  if (islandCfg.style === "academy") {
    groundGeos.push(makeCyl(r + 0.5, r + 0.5, 0.8, 48, cx, topY - 0.2, cz, [0.84, 0.92, 0.80], G_GRS_MIN, G_GRS_MAX, 8.0));
    groundGeos.push(makeCyl(r * 0.46, r * 0.46, 0.9, 36, cx, topY - 0.1, cz, [0.78, 0.80, 0.78], G_COB_MIN, G_COB_MAX, 6.0));
  } else {
    groundGeos.push(makeCyl(r + 0.5, r + 0.5, 0.8, 44, cx, topY - 0.2, cz, [0.80, 0.82, 0.81], G_COB_MIN, G_COB_MAX, 8.0));
  }

  const gateAngle = angleRad + Math.PI;
  addFortifiedRingWall(stoneGeos, {
    cx,
    cz,
    radius: r - 1.5,
    baseY: topY,
    height: islandCfg.style === "academy" ? 16 : 18,
    thickness: islandCfg.style === "academy" ? 3.8 : 4.2,
    segments: 52,
    towerCount: islandCfg.style === "academy" ? 14 : 12,
    avenueAngles: [gateAngle],
    gateHalfAngle: 0.10,
    merlonEvery: 2,
    stoneColor: [0.64, 0.66, 0.65],
    trimColor: [0.52, 0.55, 0.56],
  });

  if (islandCfg.style === "academy") {
    // Central tall classical academy rotunda & slender domed spire
    stoneGeos.push(makeCyl(28, 32, 14, 18, cx, topY + 7, cz, stone, C_MIN, C_MAX, 2.5));
    stoneGeos.push(makeCyl(17, 21, 88, 16, cx, topY + 58, cz, stone, S_MIN, S_MAX, 3.0));
    stoneGeos.push(makeCyl(19.5, 18, 10, 16, cx, topY + 107, cz, trim, C_MIN, C_MAX, 2.0));
    stoneGeos.push(makeDome(19.0, 0.88, 18, 10, cx, topY + 111, cz, domePatina, D_MIN, D_MAX, 3.0));
    stoneGeos.push(makeCyl(4.6, 5.2, 10, 10, cx, topY + 130, cz, stone, C_MIN, C_MAX, 1.0));
    stoneGeos.push(makeDome(5.0, 0.82, 10, 6, cx, topY + 135, cz, domePatina, D_MIN, D_MAX, 1.0));

    // Ring of 8 classical academy pavilions & colonnaded halls
    const ringCount = 8;
    const subR = r * 0.54;
    for (let i = 0; i < ringCount; i++) {
      const a = gateAngle + (i + 0.5) * ((Math.PI * 2) / ringCount);
      const tx = cx + Math.cos(a) * subR;
      const tz = cz + Math.sin(a) * subR;
      stoneGeos.push(makeCyl(11.5, 13.0, 38, 12, tx, topY + 19, tz, stone, S_MIN, S_MAX, 2.0));
      stoneGeos.push(makeCyl(13.0, 12.2, 4.0, 12, tx, topY + 40, tz, trim, C_MIN, C_MAX, 2.0));
      stoneGeos.push(makeDome(12.6, 0.74, 12, 8, tx, topY + 41.5, tz, domePatina, D_MIN, D_MAX, 2.0));

      const midA = a + Math.PI / ringCount;
      const hx = cx + Math.cos(midA) * (subR * 0.94);
      const hz = cz + Math.sin(midA) * (subR * 0.94);
      const hall = makeBox(38, 16, 16, 0, 8.0, 0, stone, C_MIN, C_MAX, 1.2);
      hall.rotateY(-midA + Math.PI * 0.5);
      hall.translate(hx, topY, hz);
      stoneGeos.push(hall);
      const hRoof = makeGableRoof(38, 4.4, 16, 0, 16, 0, slateRoof, stone, D_MIN, D_MAX, S_MIN, S_MAX);
      hRoof.rotateY(-midA + Math.PI * 0.5);
      hRoof.translate(hx, topY, hz);
      stoneGeos.push(hRoof);
    }

    // Outer courtyard classical campus blocks + abundant dark-green campus trees
    for (let ringR = r * 0.70; ringR <= r - 14; ringR += 13.5) {
      const slots = Math.floor((2 * Math.PI * ringR) / 13.0);
      for (let s = 0; s < slots; s++) {
        const a = (s / slots) * Math.PI * 2 + rng() * 0.04;
        const diffGate = Math.abs(((a - gateAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (diffGate < 0.14) continue;
        const bx = cx + Math.cos(a) * ringR;
        const bz = cz + Math.sin(a) * ringR;
        if (rng() < 0.56) {
          const archIdx = rng() < 0.35 ? 2 : rng() < 0.70 ? 6 : 3;
          const bw = 7.2 + rng() * 3.2;
          const tint = 0.86 + rng() * 0.18;
          archetypeBuckets[archIdx].push({
            x: bx, y: topY - 0.1, z: bz,
            sx: bw, sy: 10.5 + rng() * 5.0, sz: bw * (0.85 + rng() * 0.25),
            rotY: -a + Math.PI * 0.5,
            color: new THREE.Color(tint, tint, tint * 0.98),
          });
        } else {
          treePositions.push({ x: bx, y: topY, z: bz, s: 2.8 + rng() * 2.4 });
        }
      }
    }

    // Lush inner & outer campus groves matching the heavily forested academy compound
    for (let t = 0; t < 620; t++) {
      const a = rng() * Math.PI * 2;
      const diffGate = Math.abs(((a - gateAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (diffGate < 0.11) continue;
      const isSlope = t >= 420;
      const tr = isSlope ? r + 4 + rng() * 20 : 36 + rng() * (r - 46);
      const ty = isSlope ? topY - 1.5 - ((tr - r) / 24) * 7.5 : topY;
      treePositions.push({ x: cx + Math.cos(a) * tr, y: ty, z: cz + Math.sin(a) * tr, s: 2.5 + rng() * 2.5 });
    }
  } else {
    // Fortified weathered-stone citadel compound with central keep, barracks & dense trees
    stoneGeos.push(makeBox(54, 34, 54, cx, topY + 17, cz, stone, S_MIN, S_MAX, 3.0));
    stoneGeos.push(makeBox(58, 2.4, 58, cx, topY + 35.2, cz, trim, S_MIN, 0.16, 3.0));
    stoneGeos.push(makeCyl(16, 19, 56, 12, cx, topY + 28, cz, stone, S_MIN, S_MAX, 2.0));
    stoneGeos.push(makeCyl(18, 17, 3.6, 12, cx, topY + 57.8, cz, trim, C_MIN, C_MAX, 2.0));
    stoneGeos.push(makeDome(17.2, 0.68, 14, 8, cx, topY + 59.0, cz, domePatina, D_MIN, D_MAX, 2.0));
    for (const sx of [-27, 27]) {
      for (const sz of [-27, 27]) {
        pushCrenellatedRoundTower(stoneGeos, cx + sx, topY, cz + sz, 8.5, 44, stone, trim, S_MIN, S_MAX, 8);
      }
    }

    // Inner garrison courtyard blocks
    for (let ringR = 66; ringR <= r - 14; ringR += 14.0) {
      const slots = Math.floor((2 * Math.PI * ringR) / 13.5);
      for (let s = 0; s < slots; s++) {
        const a = (s / slots) * Math.PI * 2;
        const diffGate = Math.abs(((a - gateAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (diffGate < 0.16) continue;
        const bx = cx + Math.cos(a) * ringR;
        const bz = cz + Math.sin(a) * ringR;
        if (rng() < 0.62) {
          const archIdx = rng() < 0.45 ? 7 : rng() < 0.78 ? 0 : 4;
          const bw = 7.4 + rng() * 3.0;
          const tint = 0.80 + rng() * 0.18;
          archetypeBuckets[archIdx].push({
            x: bx, y: topY - 0.1, z: bz,
            sx: bw, sy: 9.5 + rng() * 5.2, sz: bw * (0.85 + rng() * 0.25),
            rotY: -a + Math.PI * 0.5,
            color: new THREE.Color(tint, tint, tint),
          });
        } else {
          treePositions.push({ x: bx, y: topY, z: bz, s: 2.4 + rng() * 2.1 });
        }
      }
    }

    for (let t = 0; t < 340; t++) {
      const a = rng() * Math.PI * 2;
      const isSlope = t >= 190;
      const tr = isSlope ? r + 4 + rng() * 18 : 54 + rng() * (r - 64);
      const ty = isSlope ? topY - 1.5 - ((tr - r) / 22) * 7.0 : topY;
      treePositions.push({ x: cx + Math.cos(a) * tr, y: ty, z: cz + Math.sin(a) * tr, s: 2.3 + rng() * 2.2 });
    }
  }

  // Monumental stone viaduct bridge linking satellite to main outer wall
  const startX = Math.cos(angleRad) * (outerRadius - 4);
  const startZ = Math.sin(angleRad) * (outerRadius - 4);
  const endX = Math.cos(angleRad) * (dist - r + 4);
  const endZ = Math.sin(angleRad) * (dist - r + 4);
  addMultiArchBridge(stoneGeos, groundGeos, startX, startZ, endX, endZ, 16, topY + 2.5, 34);
}

/**
 * Waterfront harbor island town (r <= 130), GIANT sweeping ~235 deg natural-rock
 * + stone-parapet crescent breakwater (basinRadius: 340) with twin harbor entrance
 * towers, straight multi-pier causeway to main city, and heavy multi-pier mainland bridge.
 */
function addWaterfrontHarborAndBridge(stoneGeos, groundGeos, rockGeos, archetypeBuckets, treePositions, harborCfg, outerRadius, rng) {
  const S_MIN = 0.02, S_MAX = 0.48;
  const D_MIN = 0.77, D_MAX = 0.98;
  const G_COB_MIN = 0.02, G_COB_MAX = 0.31;

  const angleRad = ((harborCfg.angleDeg ?? 176) * Math.PI) / 180;
  const harborDist = harborCfg.distanceFromCenter ?? 1060;
  const townR = harborCfg.islandTownRadius ?? 130;
  const basinR = harborCfg.basinRadius ?? 340;
  const sweepDeg = harborCfg.breakwaterSweepDeg ?? 235;
  const cx = Math.cos(angleRad) * harborDist;
  const cz = Math.sin(angleRad) * harborDist;
  const islandTopY = 5.0;

  const stoneCol = [0.64, 0.66, 0.65];
  const trimCol = [0.52, 0.55, 0.56];
  const domePatina = [0.36, 0.45, 0.42];

  // 1. Star-shaped / rocky Waterfront harbor island (r <= 130)
  rockGeos.push(makeRockyEmbankment(cx, cz, townR - 2, townR + 26, islandTopY - 0.3, -18.0, 56, 5, 14.0, 881));
  groundGeos.push(makeCyl(townR - 1, townR - 1, 0.8, 44, cx, islandTopY - 0.2, cz, [0.76, 0.78, 0.76], G_COB_MIN, G_COB_MAX, 8.0));

  // Low weathered harbor quay rim wall around the waterfront island
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    const chord = 2 * townR * Math.sin(Math.PI / 40) * 1.05;
    const qw = makeBox(chord, 7.5, 3.2, 0, 0, 0, stoneCol, S_MIN, 0.34, 1.0);
    qw.rotateY(-a + Math.PI * 0.5);
    qw.translate(cx + Math.cos(a) * (townR - 1.5), islandTopY - 2.6, cz + Math.sin(a) * (townR - 1.5));
    stoneGeos.push(qw);
  }

  // Dense low-rise weathered harbor town (warehouses, dockside houses, trees)
  for (let r = 14; r <= townR - 12; r += 9.5) {
    const slots = Math.floor((2 * Math.PI * r) / 9.2);
    for (let s = 0; s < slots; s++) {
      const a = (s / slots) * Math.PI * 2 + rng() * 0.08;
      const bx = cx + Math.cos(a) * r;
      const bz = cz + Math.sin(a) * r;
      if (rng() < 0.76) {
        const u = rng();
        const archIdx = u < 0.42 ? 5 : u < 0.78 ? 0 : u < 0.92 ? 7 : 1;
        const bw = 5.4 + rng() * 2.6;
        const tint = 0.78 + rng() * 0.20;
        archetypeBuckets[archIdx].push({
          x: bx, y: islandTopY - 0.1, z: bz,
          sx: bw, sy: 6.2 + rng() * 4.0, sz: bw * (0.80 + rng() * 0.32),
          rotY: -a + Math.PI * 0.5 + (rng() - 0.5) * 0.2,
          color: new THREE.Color(tint, tint, tint * 0.97),
        });
      } else {
        treePositions.push({ x: bx, y: islandTopY, z: bz, s: 2.0 + rng() * 1.8 });
      }
    }
  }
  for (let t = 0; t < 180; t++) {
    const a = rng() * Math.PI * 2;
    const tr = 12 + rng() * (townR - 16);
    treePositions.push({ x: cx + Math.cos(a) * tr, y: islandTopY, z: cz + Math.sin(a) * tr, s: 2.0 + rng() * 1.9 });
  }

  // 8 Dockside timber/stone piers radiating from Waterfront island into the sheltered basin
  const pierCount = 8;
  for (let p = 0; p < pierCount; p++) {
    const pa = (p / pierCount) * Math.PI * 2 + 0.32;
    // Skip causeway direction (pointing back toward city center = angleRad + PI)
    const diffCauseway = Math.abs(((pa - (angleRad + Math.PI) + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (diffCauseway < 0.32) continue;
    const pLen = 46 + (p % 2) * 16;
    const px = cx + Math.cos(pa) * (townR + pLen * 0.48);
    const pz = cz + Math.sin(pa) * (townR + pLen * 0.48);
    const pier = makeBox(8.5, 8.5, pLen, 0, -0.8, 0, [0.54, 0.52, 0.47], S_MIN, 0.24, 2.0);
    pier.rotateY(-pa + Math.PI * 0.5);
    pier.translate(px, 0, pz);
    stoneGeos.push(pier);
    const pierDeck = makeBox(7.6, 0.4, pLen - 1, 0, 3.6, 0, [0.66, 0.62, 0.55], G_COB_MIN, G_COB_MAX, 2.0);
    pierDeck.rotateY(-pa + Math.PI * 0.5);
    pierDeck.translate(px, 0, pz);
    groundGeos.push(pierDeck);
  }

  // 2. Straight multi-pier stone causeway linking Waterfront island to main city outer wall
  const cwX0 = Math.cos(angleRad) * (outerRadius - 4);
  const cwZ0 = Math.sin(angleRad) * (outerRadius - 4);
  const cwX1 = cx - Math.cos(angleRad) * (townR - 6);
  const cwZ1 = cz - Math.sin(angleRad) * (townR - 6);
  addMultiArchBridge(stoneGeos, groundGeos, cwX0, cwZ0, cwX1, cwZ1, 14, 9.5, 36);

  // 3. GIANT Sweeping Natural-Rock + Stone-Parapet Crescent Breakwater (basinRadius: 340, ~235 deg)
  // Wraps SW/W/NW/S around Waterfront island, leaving wide open harbor mouth on E/SE
  const centerWrapRad = angleRad + 0.16; // centered slightly SW/W (~185 deg)
  const halfSweepRad = ((sweepDeg * 0.5) * Math.PI) / 180;
  const startA = centerWrapRad - halfSweepRad;
  const endA = centerWrapRad + halfSweepRad;
  const bwSegs = 64;

  // Sculpted continuous natural-rock breakwater ridge (battered craggy slopes down to y = -18)
  {
    const bwPos = [];
    const bwCol = [];
    const bwUv = [];
    const profile = [
      { dr: -24.0, y: -18.0, c: [0.18, 0.21, 0.20] },
      { dr: -13.0, y: 1.5, c: [0.24, 0.27, 0.25] },
      { dr: -6.5, y: 5.2, c: [0.27, 0.31, 0.26] },
      { dr: 6.5, y: 5.2, c: [0.26, 0.30, 0.25] },
      { dr: 16.0, y: 2.2, c: [0.23, 0.26, 0.24] },
      { dr: 30.0, y: -18.0, c: [0.17, 0.20, 0.19] },
    ];
    const rows = [];
    for (let i = 0; i <= bwSegs; i++) {
      const t = i / bwSegs;
      const a = startA + (endA - startA) * t;
      const taper = 0.72 + 0.32 * Math.sin(t * Math.PI);
      const localR = basinR + Math.sin(t * Math.PI * 5.0) * 9.0 + Math.cos(t * Math.PI * 11.0) * 3.5;
      const row = [];
      for (let pi = 0; pi < profile.length; pi++) {
        const pf = profile[pi];
        const cragR = (Math.sin(i * 2.3 + pi * 1.7) * 2.4 + Math.cos(i * 4.1 - pi) * 1.6) * (pi === 2 || pi === 3 ? 0.35 : 1.0);
        const cragY = (pi === 0 || pi === profile.length - 1) ? 0 : Math.sin(i * 3.1 + pi * 2.1) * 0.9;
        const rr = localR + pf.dr * taper + cragR;
        const shade = 0.88 + 0.22 * Math.sin(i * 1.9 + pi * 1.3);
        row.push({
          p: [cx + Math.cos(a) * rr, pf.y + cragY, cz + Math.sin(a) * rr],
          c: [pf.c[0] * shade, pf.c[1] * shade, pf.c[2] * shade],
        });
      }
      rows.push(row);
    }
    const pushBwTri = (a, b, c, u0, u1, u2) => {
      bwPos.push(a.p[0], a.p[1], a.p[2], b.p[0], b.p[1], b.p[2], c.p[0], c.p[1], c.p[2]);
      bwCol.push(a.c[0], a.c[1], a.c[2], b.c[0], b.c[1], b.c[2], c.c[0], c.c[1], c.c[2]);
      bwUv.push(u0[0], u0[1], u1[0], u1[1], u2[0], u2[1]);
    };
    for (let i = 0; i < bwSegs; i++) {
      for (let pi = 0; pi < profile.length - 1; pi++) {
        const a00 = rows[i][pi], a01 = rows[i][pi + 1];
        const a10 = rows[i + 1][pi], a11 = rows[i + 1][pi + 1];
        pushBwTri(a00, a10, a11, [i * 0.5, pi * 0.2], [(i + 1) * 0.5, pi * 0.2], [(i + 1) * 0.5, (pi + 1) * 0.2]);
        pushBwTri(a00, a11, a01, [i * 0.5, pi * 0.2], [(i + 1) * 0.5, (pi + 1) * 0.2], [i * 0.5, (pi + 1) * 0.2]);
      }
    }
    const bwGeo = new THREE.BufferGeometry();
    bwGeo.setAttribute("position", new THREE.Float32BufferAttribute(bwPos, 3));
    bwGeo.setAttribute("color", new THREE.Float32BufferAttribute(bwCol, 3));
    bwGeo.setAttribute("uv", new THREE.Float32BufferAttribute(bwUv, 2));
    bwGeo.computeVertexNormals();
    rockGeos.push(bwGeo);
  }

  // Fortified weathered stone walkway deck & seaward parapet wall atop the rocky breakwater crest
  for (let i = 0; i < bwSegs; i++) {
    const tMid = (i + 0.5) / bwSegs;
    const aMid = startA + (endA - startA) * tMid;
    const endTaper = 0.72 + 0.32 * Math.sin(tMid * Math.PI);
    const localR = basinR + Math.sin(tMid * Math.PI * 5.0) * 9.0 + Math.cos(tMid * Math.PI * 11.0) * 3.5;
    const segLen = ((endA - startA) / bwSegs) * localR * 1.12;
    const wx = cx + Math.cos(aMid) * localR;
    const wz = cz + Math.sin(aMid) * localR;

    const mole = makeBox(segLen, 4.2, 9.6 * endTaper, 0, 5.2, 0, stoneCol, S_MIN, S_MAX, 1.2);
    mole.rotateY(-aMid + Math.PI * 0.5);
    mole.translate(wx, 0, wz);
    stoneGeos.push(mole);

    const parapet = makeBox(segLen, 3.2, 2.2, 0, 8.8, 3.6 * endTaper, trimCol, S_MIN, 0.22, 1.0);
    parapet.rotateY(-aMid + Math.PI * 0.5);
    parapet.translate(wx, 0, wz);
    stoneGeos.push(parapet);
  }

  // Twin harbor entrance watchtowers / classical lighthouse at the two crescent tips
  for (const [idx, tipA] of [[0, startA], [1, endA]]) {
    const tx = cx + Math.cos(tipA) * basinR;
    const tz = cz + Math.sin(tipA) * basinR;
    rockGeos.push(makeRockyEmbankment(tx, tz, 14, 28, 4.0, -18.0, 16, 0, 0, 910 + idx));
    if (idx === 1) {
      // Classical weathered-stone harbor lighthouse with dark-patina dome
      stoneGeos.push(makeCyl(10.5, 13.0, 15, 12, tx, 2.5, tz, stoneCol, S_MIN, S_MAX, 2.0));
      stoneGeos.push(makeCyl(7.0, 9.2, 38, 12, tx, 29, tz, trimCol, S_MIN, S_MAX, 2.0));
      stoneGeos.push(makeCyl(8.4, 7.6, 3.2, 12, tx, 49.6, tz, trimCol, S_MIN, 0.16, 2.0));
      stoneGeos.push(makeCyl(5.0, 5.0, 6.8, 10, tx, 54.6, tz, [0.92, 0.78, 0.46], D_MIN, D_MAX, 1.0));
      stoneGeos.push(makeDome(5.8, 0.80, 12, 8, tx, 58.0, tz, domePatina, D_MIN, D_MAX, 1.5));
    } else {
      // Fortified weathered-stone harbor watch bastion
      pushCrenellatedRoundTower(stoneGeos, tx, -1.0, tz, 10.0, 28, stoneCol, trimCol, S_MIN, S_MAX, 8);
    }
  }

  // 4. Heavy Multi-Pier Mainland Bridge (spanning from outer wall to shore abutment)
  let bridgeAngle = ((harborCfg.bridgeAngleDeg ?? 216) * Math.PI) / 180;
  let bx1, bz1;
  if (Array.isArray(harborCfg.bridgeEndLocal) && harborCfg.bridgeEndLocal.length >= 2) {
    bx1 = Number(harborCfg.bridgeEndLocal[0]);
    bz1 = Number(harborCfg.bridgeEndLocal[1]);
    bridgeAngle = Math.atan2(bz1, bx1);
  } else {
    const endR = harborCfg.bridgeEndRadius ?? (outerRadius - 5 + (harborCfg.bridgeLength ?? 685));
    bx1 = Math.cos(bridgeAngle) * endR;
    bz1 = Math.sin(bridgeAngle) * endR;
  }
  const bx0 = Math.cos(bridgeAngle) * (outerRadius - 5);
  const bz0 = Math.sin(bridgeAngle) * (outerRadius - 5);
  const bridgeDeckY = 15.5;
  addMultiArchBridge(stoneGeos, groundGeos, bx0, bz0, bx1, bz1, 20, bridgeDeckY, 38);
  addMainlandBridgeheadAbutment(stoneGeos, groundGeos, bx1, bz1, bridgeAngle, 20, bridgeDeckY);

  return { harborCenter: [cx, cz], townR, basinR, angleRad, bridgeAngle };
}

// ---------------------------------------------------------------------------
// Instanced Lush Deep-Forest-Green Multi-Lobe Tree & Sculpted Sailboat
// ---------------------------------------------------------------------------
function buildTreeGeometry() {
  const trunk = makeCyl(0.16, 0.26, 1.50, 5, 0, 0.75, 0, [0.30, 0.22, 0.15], 0.0, 0.1, 1.0);
  // Deep lush forest cypress/oak green (#253d28 - #355433)
  const l0 = makeEllipsoid(1.08, 0.84, 1.04, 7, 5, 0.0, 2.25, 0.0, [0.17, 0.31, 0.18]);
  const l1 = makeEllipsoid(0.80, 0.66, 0.78, 6, 4, 0.50, 2.05, 0.32, [0.22, 0.38, 0.21]);
  const l2 = makeEllipsoid(0.76, 0.64, 0.80, 6, 4, -0.48, 2.10, 0.26, [0.15, 0.28, 0.16]);
  const l3 = makeEllipsoid(0.78, 0.66, 0.74, 6, 4, 0.10, 2.12, -0.50, [0.19, 0.34, 0.19]);
  const l4 = makeEllipsoid(0.72, 0.70, 0.70, 6, 4, -0.06, 2.85, 0.05, [0.25, 0.42, 0.23]);
  return mergeBufferGeometries([trunk, l0, l1, l2, l3, l4]);
}

function makeTriSail(p0, p1, p2, col) {
  const positions = [
    p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2],
    p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p1[0], p1[1], p1[2],
  ];
  const uvs = [0, 0, 1, 0, 0.5, 1, 0, 0, 0.5, 1, 1, 0];
  const colors = [];
  for (let i = 0; i < 6; i++) colors.push(col[0], col[1], col[2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

function buildSailboatGeometry() {
  const hullCol = [0.38, 0.25, 0.16];
  const deckCol = [0.58, 0.46, 0.32];
  const sailCol = [0.88, 0.85, 0.77];
  const mastCol = [0.34, 0.22, 0.14];

  const bow = makeCone(1.6, 4.2, 4, 0, 0, 0, hullCol, 0.0, 0.1, 1.0);
  bow.rotateX(Math.PI * 0.5);
  bow.translate(0, 0.55, 6.8);

  const stern = makeCone(1.4, 2.4, 4, 0, 0, 0, hullCol, 0.0, 0.1, 1.0);
  stern.rotateX(-Math.PI * 0.5);
  stern.translate(0, 0.65, -5.8);

  const parts = [
    makeBox(2.8, 1.5, 9.6, 0, 0.45, 0, hullCol, 0.0, 0.1, 1.0),
    bow,
    stern,
    makeBox(2.4, 0.3, 9.0, 0, 1.35, 0, deckCol, 0.0, 0.1, 1.0),
    makeCyl(0.13, 0.18, 11.4, 6, 0, 6.6, 0.3, mastCol, 0.0, 0.1, 1.0),
    makeTriSail([0, 2.3, 0.2], [0.8, 2.5, -4.8], [0, 11.8, 0.1], sailCol),
    makeTriSail([0, 2.3, 0.7], [-0.5, 2.4, 6.6], [0, 9.8, 0.5], [0.84, 0.80, 0.72]),
    // Subtle sunlit V-wake foam trail on water behind stern
    makeTriSail([0, 0.08, -4.5], [-2.6, 0.08, -16.5], [2.6, 0.08, -16.5], [0.76, 0.88, 0.92]),
  ];
  return mergeBufferGeometries(parts);
}

// ---------------------------------------------------------------------------
// Main Public API: createRadialMegacity(config)
// ---------------------------------------------------------------------------
export function createRadialMegacity(config = {}) {
  const seed = config.seed ?? 20261209;
  const rng = createRng(seed);

  const outerRadius = config.outerRadius ?? 640;
  const middleRadius = config.middleRadius ?? 385;
  const innerRadius = config.innerRadius ?? 118;
  const outerWallThickness = config.outerWallThickness ?? 4.2;
  const middleWallThickness = config.middleWallThickness ?? 3.5;
  const innerWallThickness = config.innerWallThickness ?? 3.2;
  const avenueCount = config.avenueCount ?? 6;
  const avenueOffsetRad = ((config.avenueAngleOffsetDeg ?? 36) * Math.PI) / 180;
  const avenueWidth = config.avenueWidth ?? 15;
  const targetBuildings = config.targetBuildingCount ?? 30000;
  const heroTowerMaxBaseRadius = config.heroTowerMaxBaseRadius ?? 62;

  const yOuter = config.outerElevation ?? 6.5;
  const yMiddle = config.middleElevation ?? 9.5;
  const yPlaza = config.plazaElevation ?? 12.5;
  const yTowerSocket = yPlaza + 2.4;

  const avenueAngles = [];
  for (let i = 0; i < avenueCount; i++) {
    avenueAngles.push(avenueOffsetRad + (i * Math.PI * 2) / avenueCount);
  }

  const root = new THREE.Group();
  root.name = config.name || "radial_megacity";

  const bldgTex = createBuildingAtlasTextures();
  const stoneTex = createStoneworkAtlasTextures();
  const groundTex = createGroundAtlasTextures();

  function applyCinemaCityShader(mat, { aoFloor = 0.56, aoTop = 26.0, hazeStrength = 0.58 } = {}) {
    if (!mat) return mat;
    const megaUniforms = {
      uMegaAoFloor: { value: aoFloor },
      uMegaAoTop: { value: aoTop },
      uMegaHazeScale: { value: hazeStrength * 0.38 },
    };
    mat.userData.megaCinemaUniforms = megaUniforms;
    mat.customProgramCacheKey = () => "megacity_cinema_pbr_v2";
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uMegaAoFloor = megaUniforms.uMegaAoFloor;
      shader.uniforms.uMegaAoTop = megaUniforms.uMegaAoTop;
      shader.uniforms.uMegaHazeScale = megaUniforms.uMegaHazeScale;
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
varying float vMegaLocalY;
varying float vMegaMeshY;
varying float vMegaViewDist;
varying vec2 vMegaLocalXZ;`
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
vMegaMeshY = transformed.y;
#ifdef USE_INSTANCING
  vec4 megaLocalPos = instanceMatrix * vec4(transformed, 1.0);
  vMegaLocalY = megaLocalPos.y;
  vMegaLocalXZ = megaLocalPos.xz;
#else
  vMegaLocalY = transformed.y;
  vMegaLocalXZ = transformed.xz;
#endif`
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
vMegaViewDist = -mvPosition.z;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform float uMegaAoFloor;
uniform float uMegaAoTop;
uniform float uMegaHazeScale;
varying float vMegaLocalY;
varying float vMegaMeshY;
varying float vMegaViewDist;
varying vec2 vMegaLocalXZ;`
        )
        .replace(
          "#include <dithering_fragment>",
          `// Per-building ground contact AO + street-canyon multi-bounce AO + golden-hour roof sunlight lift
float groundContactAo = mix(0.44, 1.0, smoothstep(-0.02, 0.36, vMegaMeshY));
float canyonAo = mix(uMegaAoFloor, 1.0, smoothstep(-3.0, uMegaAoTop, vMegaLocalY)) * groundContactAo;
float roofSunLift = smoothstep(uMegaAoTop * 0.48, uMegaAoTop * 1.35, vMegaLocalY);
float cityCloudBand = sin(vMegaLocalXZ.x * 0.0042 + vMegaLocalXZ.y * 0.0031) * 0.5 + cos(vMegaLocalXZ.x * 0.0021 - vMegaLocalXZ.y * 0.0053) * 0.5;
float cityCloudDapple = mix(0.76, 1.14, smoothstep(-0.65, 0.65, cityCloudBand));
vec3 aoTint = mix(vec3(0.58, 0.76, 0.96), vec3(1.12, 1.05, 0.94), canyonAo);
gl_FragColor.rgb *= canyonAo * aoTint * mix(vec3(1.0), vec3(1.05, 1.02, 0.95), roofSunLift) * (1.0 + roofSunLift * 0.42) * cityCloudDapple;
// Lightweight horizon unify haze (kept subtle so scene.fog handles primary Rayleigh depth without double-fogging)
float megaHaze = clamp(1.0 - exp(-max(vMegaViewDist - 0.90, 0.0) * 0.14), 0.0, 0.36) * uMegaHazeScale;
vec3 megaHazeCol = vec3(0.15, 0.30, 0.39);
gl_FragColor.rgb = mix(gl_FragColor.rgb, megaHazeCol, megaHaze);
#include <dithering_fragment>`
        );
    };
    mat.needsUpdate = true;
    return mat;
  }

  const buildingMat = new THREE.MeshStandardMaterial({
    color: 0xd8deda,
    map: bldgTex.map,
    bumpMap: bldgTex.bumpMap,
    bumpScale: 0.48,
    roughnessMap: bldgTex.roughnessMap,
    roughness: 0.86,
    metalness: 0.05,
    vertexColors: true,
  });

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0xc8ceca,
    map: stoneTex.map,
    bumpMap: stoneTex.bumpMap,
    bumpScale: 0.52,
    roughness: 0.86,
    metalness: 0.05,
    vertexColors: true,
  });

  // Optional PBR architectural trim-sheet upgrade (albedo + normal + roughness)
  const trimUrls = config.trimTextureUrls;
  const loadedTrimTextures = [];
  if (trimUrls && typeof trimUrls === "object") {
    const texLoader = new THREE.TextureLoader();
    const configureTrim = (tex, isSRGB) => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 8;
      if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      loadedTrimTextures.push(tex);
      return tex;
    };
    if (trimUrls.map) {
      texLoader.load(
        trimUrls.map,
        (tex) => {
          configureTrim(tex, true);
          buildingMat.map = tex;
          buildingMat.needsUpdate = true;
        },
        undefined,
        () => {}
      );
    }
    if (trimUrls.normalMap) {
      texLoader.load(
        trimUrls.normalMap,
        (tex) => {
          configureTrim(tex, false);
          buildingMat.normalMap = tex;
          buildingMat.normalScale = new THREE.Vector2(0.85, 0.85);
          buildingMat.bumpMap = null;
          buildingMat.needsUpdate = true;
          stoneMat.normalMap = tex;
          stoneMat.normalScale = new THREE.Vector2(0.70, 0.70);
          stoneMat.bumpMap = null;
          stoneMat.needsUpdate = true;
        },
        undefined,
        () => {}
      );
    }
    if (trimUrls.roughnessMap) {
      texLoader.load(
        trimUrls.roughnessMap,
        (tex) => {
          configureTrim(tex, false);
          buildingMat.roughnessMap = tex;
          buildingMat.needsUpdate = true;
          stoneMat.roughnessMap = tex;
          stoneMat.needsUpdate = true;
        },
        undefined,
        () => {}
      );
    }
  }

  const groundMat = new THREE.MeshStandardMaterial({
    color: 0xb6bcb8,
    map: groundTex.map,
    bumpMap: groundTex.bumpMap,
    bumpScale: 0.30,
    roughness: 0.96,
    metalness: 0.0,
    vertexColors: true,
  });

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xb4a288,
    bumpMap: stoneTex.bumpMap,
    bumpScale: 0.60,
    roughness: 0.94,
    metalness: 0.0,
    vertexColors: true,
    side: THREE.DoubleSide,
  });

  const foliageMat = new THREE.MeshStandardMaterial({
    roughness: 0.92,
    metalness: 0.0,
    vertexColors: true,
  });

  const boatMat = new THREE.MeshStandardMaterial({
    roughness: 0.78,
    metalness: 0.02,
    vertexColors: true,
  });

  applyCinemaCityShader(buildingMat, { aoFloor: 0.52, aoTop: 22.0, hazeStrength: 0.62 });
  applyCinemaCityShader(stoneMat, { aoFloor: 0.62, aoTop: 28.0, hazeStrength: 0.60 });
  applyCinemaCityShader(groundMat, { aoFloor: 0.72, aoTop: 10.0, hazeStrength: 0.62 });
  applyCinemaCityShader(rockMat, { aoFloor: 0.66, aoTop: 18.0, hazeStrength: 0.58 });
  applyCinemaCityShader(foliageMat, { aoFloor: 0.60, aoTop: 16.0, hazeStrength: 0.56 });
  applyCinemaCityShader(boatMat, { aoFloor: 0.85, aoTop: 8.0, hazeStrength: 0.50 });

  const groundGeos = [];
  const stoneGeos = [];
  const rockGeos = [];

  const archetypeGeos = buildBuildingArchetypes();
  const archetypeBuckets = Array.from({ length: archetypeGeos.length }, () => []);
  const treePositions = [];

  const G_COB_MIN = 0.02, G_COB_MAX = 0.31;
  const G_PLZ_MIN = 0.35, G_PLZ_MAX = 0.64;
  const G_GRS_MIN = 0.68, G_GRS_MAX = 0.98;
  const S_MIN = 0.02, S_MAX = 0.48;

  // Rugged battered rocky/earthen embankment descending from right beneath the thin outer wall to y = -18
  rockGeos.push(makeRockyEmbankment(0, 0, outerRadius + 1.8, outerRadius + 38.0, yOuter - 0.3, -18.0, 96, 0, 0, 505));

  // Dark shadowed street-canyon ground discs inside the concentric walls (NO bright white slabs!)
  groundGeos.push(makeCyl(outerRadius + 1.5, outerRadius + 1.5, 1.0, 84, 0, yOuter - 0.5, 0, [0.92, 0.94, 0.93], G_COB_MIN, G_COB_MAX, 30.0));
  stoneGeos.push(makeCyl(middleRadius + 1.5, middleRadius + 3.2, yMiddle - yOuter + 1.0, 72, 0, (yMiddle + yOuter) * 0.5 - 0.5, 0, [0.62, 0.64, 0.63], S_MIN, 0.24, 36.0));
  groundGeos.push(makeCyl(middleRadius + 0.8, middleRadius + 0.8, 0.8, 72, 0, yMiddle - 0.4, 0, [0.92, 0.94, 0.93], G_COB_MIN, G_COB_MAX, 22.0));
  stoneGeos.push(makeCyl(innerRadius + 1.4, innerRadius + 3.0, yPlaza - yMiddle + 1.0, 64, 0, (yPlaza + yMiddle) * 0.5 - 0.5, 0, [0.64, 0.66, 0.65], S_MIN, 0.24, 24.0));
  groundGeos.push(makeCyl(innerRadius + 0.6, innerRadius + 0.6, 0.8, 64, 0, yPlaza - 0.4, 0, [0.88, 0.90, 0.88], G_PLZ_MIN, G_PLZ_MAX, 10.0));

  // Deep forest-green park wedge ground patch
  const parkWedgeIndex = config.parkWedgeIndex ?? 2;
  const parkAngleStart = avenueAngles[parkWedgeIndex] + 0.04;
  const parkAngleEnd = avenueAngles[parkWedgeIndex] + (Math.PI * 2) / avenueCount - 0.04;
  const parkGeo = new THREE.CylinderGeometry(middleRadius - 5, middleRadius - 5, 0.5, 16, 1, false, Math.PI * 0.5 - parkAngleEnd, parkAngleEnd - parkAngleStart);
  const parkNonIdx = ensureNonIndexedWithColor(parkGeo, [0.88, 0.94, 0.82]);
  parkGeo.dispose();
  remapUVBand(parkNonIdx, G_GRS_MIN, G_GRS_MAX, 6.0, 1.0);
  parkNonIdx.translate(0, yMiddle + 0.05, 0);
  groundGeos.push(parkNonIdx);

  // 6 narrow crisp weathered flagstone radial avenues
  for (const ga of avenueAngles) {
    const avInLen = middleRadius - 66;
    const avIn = makeBox(avenueWidth, 0.32, avInLen, 0, yMiddle + 0.14, 66 + avInLen * 0.5, [0.88, 0.90, 0.88], G_PLZ_MIN, G_PLZ_MAX, avInLen / 16);
    avIn.rotateY(-ga + Math.PI * 0.5);
    groundGeos.push(avIn);

    const avOutLen = outerRadius - middleRadius + 2;
    const avOut = makeBox(avenueWidth, 0.32, avOutLen, 0, yOuter + 0.14, middleRadius + avOutLen * 0.5, [0.84, 0.86, 0.85], G_PLZ_MIN, G_PLZ_MAX, avOutLen / 16);
    avOut.rotateY(-ga + Math.PI * 0.5);
    groundGeos.push(avOut);
  }

  // Razor-thin weathered dark-stone concentric ring walls
  addFortifiedRingWall(stoneGeos, {
    radius: innerRadius,
    baseY: yMiddle,
    height: 14,
    thickness: innerWallThickness,
    segments: 56,
    towerCount: 12,
    avenueAngles,
    gateHalfAngle: 0.085,
    merlonEvery: 2,
    stoneColor: [0.64, 0.66, 0.65],
    trimColor: [0.52, 0.55, 0.56],
  });
  addFortifiedRingWall(stoneGeos, {
    radius: middleRadius,
    baseY: yOuter,
    height: 16,
    thickness: middleWallThickness,
    segments: 84,
    towerCount: 24,
    avenueAngles,
    gateHalfAngle: 0.036,
    merlonEvery: 2,
    stoneColor: [0.62, 0.64, 0.63],
    trimColor: [0.50, 0.53, 0.54],
  });
  addFortifiedRingWall(stoneGeos, {
    radius: outerRadius,
    baseY: yOuter,
    height: 20,
    thickness: outerWallThickness,
    segments: 108,
    towerCount: 36,
    avenueAngles,
    gateHalfAngle: 0.026,
    merlonEvery: 2,
    stoneColor: [0.60, 0.62, 0.61],
    trimColor: [0.48, 0.51, 0.52],
  });

  // Compact weathered central colonnade framing the slender Hero Tower inside innerRadius = 118
  addCentralColonnade(stoneGeos, yPlaza, heroTowerMaxBaseRadius + 4, innerRadius - 14, avenueAngles);

  const exclusions = [];

  // Colossal weathered-stone oval Colosseum amphitheater (wedge 1)
  const amphWedge = config.amphitheaterWedgeIndex ?? 1;
  const amphAngle = avenueAngles[amphWedge] + Math.PI / avenueCount;
  const amphR = (innerRadius + middleRadius) * 0.52;
  const amphX = Math.cos(amphAngle) * amphR;
  const amphZ = Math.sin(amphAngle) * amphR;
  addAmphitheaterLandmark(stoneGeos, amphX, yMiddle, amphZ, 56, 46, 28, -amphAngle + Math.PI * 0.5);
  exclusions.push({ x: amphX, z: amphZ, r: 60 });

  // Classical weathered-stone domed rotunda temple (wedge 4)
  const templeWedge = config.templeWedgeIndex ?? 4;
  const templeAngle = avenueAngles[templeWedge] + Math.PI / avenueCount;
  const templeR = (innerRadius + middleRadius) * 0.52;
  const templeX = Math.cos(templeAngle) * templeR;
  const templeZ = Math.sin(templeAngle) * templeR;
  addTempleRotundaLandmark(stoneGeos, templeX, yMiddle, templeZ, 44, 56);
  exclusions.push({ x: templeX, z: templeZ, r: 52 });

  // Compact weathered victory columns in remaining inner district plazas
  for (let w = 0; w < avenueCount; w++) {
    if (w === amphWedge || w === templeWedge || w === parkWedgeIndex) continue;
    const pAngle = avenueAngles[w] + Math.PI / avenueCount;
    const pR = (innerRadius + middleRadius) * 0.50;
    const px = Math.cos(pAngle) * pR;
    const pz = Math.sin(pAngle) * pR;
    stoneGeos.push(makeCyl(13, 15, 1.4, 14, px, yMiddle + 0.7, pz, [0.68, 0.70, 0.68], S_MIN, 0.12, 2.0));
    stoneGeos.push(makeCyl(2.2, 2.9, 20, 10, px, yMiddle + 11, pz, [0.74, 0.75, 0.72], S_MIN, S_MAX, 1.0));
    stoneGeos.push(makeBox(5.4, 1.6, 5.4, px, yMiddle + 21.6, pz, [0.60, 0.62, 0.61], S_MIN, 0.14, 1.0));
    stoneGeos.push(makeEllipsoid(2.0, 2.0, 2.0, 8, 6, px, yMiddle + 24.0, pz, [0.42, 0.50, 0.46], 0.77, 0.98, 1.0));
    exclusions.push({ x: px, z: pz, r: 17 });
  }

  // Satellites (large circular academy & citadel compounds packed with buildings & trees)
  const satelliteConfigs = config.satelliteIslands || [
    { name: "academy_island", style: "academy", angleDeg: 108, distanceFromCenter: 960, radius: 195, elevation: 8.0 },
    { name: "citadel_island", style: "citadel", angleDeg: 332, distanceFromCenter: 940, radius: 170, elevation: 8.0 },
  ];
  for (const sat of satelliteConfigs) {
    addSatelliteIsland(stoneGeos, groundGeos, rockGeos, archetypeBuckets, treePositions, sat, outerRadius, rng);
  }

  // Waterfront island town + GIANT sweeping natural-rock crescent breakwater + heavy multi-pier bridge
  const harborCfg = config.harbor || {
    angleDeg: 176,
    distanceFromCenter: 1060,
    islandTownRadius: 130,
    basinRadius: 340,
    breakwaterSweepDeg: 235,
    bridgeAngleDeg: 216,
    bridgeLength: 685,
    bridgeEndRadius: 1320,
  };
  const harborInfo = addWaterfrontHarborAndBridge(stoneGeos, groundGeos, rockGeos, archetypeBuckets, treePositions, harborCfg, outerRadius, rng);

  // Merge static city meshes (3 draw calls: stone, ground, rock)
  const stoneMesh = new THREE.Mesh(mergeBufferGeometries(stoneGeos), stoneMat);
  stoneMesh.name = "megacity_stonework_and_monuments";
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;
  root.add(stoneMesh);

  const groundMesh = new THREE.Mesh(mergeBufferGeometries(groundGeos), groundMat);
  groundMesh.name = "megacity_island_and_roads";
  groundMesh.receiveShadow = true;
  root.add(groundMesh);

  const rockMesh = new THREE.Mesh(mergeBufferGeometries(rockGeos), rockMat);
  rockMesh.name = "megacity_rocky_embankments_and_breakwater";
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;
  root.add(rockMesh);

  // -------------------------------------------------------------------------
  // Hyper-Dense Classical Urban Fabric (28,000-32,000 buildings) + Woven Trees
  // -------------------------------------------------------------------------
  const ringStreets = [184, 250, 316, 446, 510, 574];
  const ringStreetHalfW = 2.0;

  const isOnRingStreet = (r) => {
    for (const rs of ringStreets) {
      if (Math.abs(r - rs) < ringStreetHalfW) return true;
    }
    return false;
  };

  const isOnAvenue = (r, a) => {
    const halfW = avenueWidth * 0.5 + 1.8;
    for (const ga of avenueAngles) {
      const diff = Math.abs(((a - ga + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (diff * r < halfW) return true;
    }
    return false;
  };

  const isExcluded = (x, z) => {
    for (const ex of exclusions) {
      const dx = x - ex.x;
      const dz = z - ex.z;
      if (dx * dx + dz * dz < ex.r * ex.r) return true;
    }
    return false;
  };

  const radialBands = [
    { rStart: innerRadius + 4.5, rEnd: middleRadius - 4.5, rStep: 5.4, baseY: yMiddle, zone: "inner" },
    { rStart: middleRadius + 4.5, rEnd: outerRadius - 4.5, rStep: 5.8, baseY: yOuter, zone: "outer" },
  ];

  const pickArchetype = (wedge, zone) => {
    const u = rng();
    if (zone === "inner") {
      if (wedge === templeWedge) {
        if (u < 0.24) return 3;
        if (u < 0.50) return 1;
        if (u < 0.74) return 2;
        if (u < 0.90) return 6;
        return 7;
      }
      if (wedge === parkWedgeIndex) {
        if (u < 0.48) return 2;
        if (u < 0.82) return 6;
        return 3;
      }
      if (u < 0.24) return 0;
      if (u < 0.44) return 1;
      if (u < 0.62) return 2;
      if (u < 0.74) return 6;
      if (u < 0.84) return 5;
      if (u < 0.92) return 7;
      if (u < 0.988) return 3;
      return 4;
    }
    if (u < 0.34) return 0;
    if (u < 0.56) return 1;
    if (u < 0.72) return 7;
    if (u < 0.82) return 5;
    if (u < 0.90) return 2;
    if (u < 0.96) return 6;
    if (u < 0.996) return 3;
    return 4;
  };

  let totalBuildingCount = archetypeBuckets.reduce((acc, b) => acc + b.length, 0);

  for (const band of radialBands) {
    for (let r = band.rStart; r <= band.rEnd; r += band.rStep) {
      if (isOnRingStreet(r)) {
        if (band.zone === "inner") {
          const treeSlots = Math.floor((2 * Math.PI * r) / 28.0);
          for (let ts = 0; ts < treeSlots; ts++) {
            const ta = (ts / treeSlots) * Math.PI * 2 + rng() * 0.02;
            if (isOnAvenue(r, ta)) continue;
            const tx = Math.cos(ta) * (r + (rng() - 0.5) * 1.6);
            const tz = Math.sin(ta) * (r + (rng() - 0.5) * 1.6);
            if (isExcluded(tx, tz)) continue;
            if (rng() < 0.16) {
              treePositions.push({ x: tx, y: band.baseY, z: tz, s: 0.95 + rng() * 0.65 });
            }
          }
        }
        continue;
      }

      const circumference = 2 * Math.PI * r;
      const baseSpacing = band.zone === "outer" ? 6.0 : 6.1;
      const slots = Math.floor(circumference / baseSpacing);
      const dAngle = (Math.PI * 2) / slots;
      const ringPhase = rng() * dAngle;

      for (let s = 0; s < slots; s++) {
        if (totalBuildingCount >= targetBuildings) break;
        const a = (s * dAngle + ringPhase) % (Math.PI * 2);

        const relA = (a - avenueOffsetRad + Math.PI * 4) % (Math.PI * 2);
        const wedge = Math.floor((relA / (Math.PI * 2)) * avenueCount) % avenueCount;

        if (isOnAvenue(r, a)) continue;

        const rJitter = r + (rng() - 0.5) * 1.1;
        const x = Math.cos(a) * rJitter;
        const z = Math.sin(a) * rJitter;

        if (isExcluded(x, z)) continue;

        // Park wedge: refined classical garden district with subtle small trees among stone villas
        if (band.zone === "inner" && wedge === parkWedgeIndex) {
          if (r > innerRadius + 16 && r < middleRadius - 16) {
            if (rng() < 0.22) {
              treePositions.push({ x, y: band.baseY, z, s: 1.05 + rng() * 0.75 });
              continue;
            }
          }
        }

        // Subtle pocket courtyard trees (stone-dominated city matching 9014/9018; outer ring nearly pure stone)
        const urbanTreeProb = band.zone === "inner" ? 0.035 : 0.012;
        if (rng() < urbanTreeProb) {
          treePositions.push({ x, y: band.baseY, z, s: 0.90 + rng() * 0.65 });
          continue;
        }

        const archIdx = pickArchetype(wedge, band.zone);
        const nearCivic =
          Math.abs(r - innerRadius) < 38 ||
          Math.abs(r - middleRadius) < 28 ||
          Math.abs(r - outerRadius) < 24;

        const baseW = band.zone === "inner" ? (5.2 + rng() * 2.6) : (4.4 + rng() * 2.2);
        const baseD = baseW * (0.82 + rng() * 0.28);
        const civicBoost = nearCivic ? 2.4 : 0.0;
        const baseH =
          archIdx === 4
            ? 10.5 + rng() * 3.8
            : band.zone === "inner"
              ? 10.2 + civicBoost + rng() * 5.8
              : 7.4 + civicBoost * 0.7 + rng() * 4.8;

        const rotY = -a + Math.PI * 0.5 + (rng() < 0.16 ? Math.PI : 0) + (rng() - 0.5) * 0.08;

        // Subtle cool-warm weathered stone variation (never glowing white)
        const tintV = 0.78 + rng() * 0.22;
        const tintShift = (rng() - 0.5) * 0.06;
        const color = new THREE.Color(
          Math.min(1.0, tintV + tintShift),
          Math.min(1.0, tintV),
          Math.min(1.0, tintV - tintShift * 0.6)
        );

        archetypeBuckets[archIdx].push({
          x,
          y: band.baseY - 0.15,
          z,
          sx: baseW,
          sy: baseH,
          sz: baseD,
          rotY,
          color,
        });
        totalBuildingCount++;
      }
    }
  }

  // Sparse small trees along inner radial boulevards only
  for (const ga of avenueAngles) {
    for (let r = innerRadius + 16; r <= middleRadius - 14; r += 26.0) {
      for (const side of [-1, 1]) {
        if (rng() > 0.42) continue;
        const offAng = ga + (side * (avenueWidth * 0.5 + 1.0)) / r;
        const tx = Math.cos(offAng) * r;
        const tz = Math.sin(offAng) * r;
        if (isExcluded(tx, tz)) continue;
        treePositions.push({ x: tx, y: yMiddle, z: tz, s: 0.90 + rng() * 0.55 });
      }
    }
  }

  // Restrained palace sanctum garden trees (r = 76..104)
  for (let i = 0; i < 72; i++) {
    const a = rng() * Math.PI * 2;
    const r = 76 + rng() * 28;
    if (isOnAvenue(r, a)) continue;
    treePositions.push({
      x: Math.cos(a) * r,
      y: yPlaza,
      z: Math.sin(a) * r,
      s: 0.95 + rng() * 0.65,
    });
  }

  // Instantiate the 8 classical building archetype InstancedMeshes
  const dummy = new THREE.Object3D();
  const buildingMeshes = [];
  for (let i = 0; i < archetypeGeos.length; i++) {
    const items = deterministicShuffle(archetypeBuckets[i], 0x51ed270b + i * 2654435761);
    if (items.length === 0) continue;
    const inst = new THREE.InstancedMesh(archetypeGeos[i], buildingMat, items.length);
    inst.name = `megacity_buildings_arch_${i}`;
    inst.castShadow = true;
    inst.receiveShadow = true;
    for (let j = 0; j < items.length; j++) {
      const it = items[j];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.rotY, 0);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      inst.setMatrixAt(j, dummy.matrix);
      inst.setColorAt(j, it.color);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    root.add(inst);
    buildingMeshes.push(inst);
  }

  // Scatter lush deep-emerald forest trees OUTSIDE the rocky embankment across the multi-lobed island apron
  const outerForestCount = Math.max(config.outerForestTreeCount ?? 7500, 14000);
  const bridgeAngRad = ((harborCfg.bridgeAngleDeg ?? 216.0) * Math.PI) / 180;
  const wfAngRad = harborInfo.angleRad;
  for (let i = 0; i < outerForestCount; i++) {
    const ang = rng() * Math.PI * 2;
    // Organic multi-lobed coastline envelope matching the sculpted island lobes
    const lobeFactor =
      1.0 +
      0.28 * Math.cos(ang * 3.0 - 0.6) +
      0.18 * Math.sin(ang * 5.0 + 1.1) +
      0.12 * Math.cos(ang * 7.0 - 2.0);
    const maxApron = outerRadius + 24 + 10 * Math.max(0.20, lobeFactor);
    const minApron = outerRadius + 8;
    // Bias denser along the dry embankment & shoreline forest apron (stays 100% on land)
    const u = Math.pow(rng(), 0.68);
    const r = minApron + u * (maxApron - minApron);
    const tx = Math.cos(ang) * r;
    const tz = Math.sin(ang) * r;

    // Keep bridge & harbor causeway corridors clear
    let dBridge = Math.abs(Math.atan2(Math.sin(ang - bridgeAngRad), Math.cos(ang - bridgeAngRad)));
    if (dBridge < 0.085) continue;
    let dWf = Math.abs(Math.atan2(Math.sin(ang - wfAngRad), Math.cos(ang - wfAngRad)));
    if (dWf < 0.14 && r > outerRadius + 60) continue;

    // Exclude satellite ring footprints (academy & citadel)
    let insideSat = false;
    for (const sat of satelliteConfigs) {
      const satAng = ((sat.angleDeg ?? 0) * Math.PI) / 180;
      const sDist = sat.distanceFromCenter ?? sat.dist ?? 0;
      const sx = Math.cos(satAng) * sDist;
      const sz = Math.sin(satAng) * sDist;
      const sr = (sat.radius ?? 140) + 22;
      if ((tx - sx) * (tx - sx) + (tz - sz) * (tz - sz) < sr * sr) {
        insideSat = true;
        break;
      }
    }
    if (insideSat) continue;

    // Gently slope tree base height from embankment base down toward water edge
    const apronT = Math.min(1.0, Math.max(0.0, (r - minApron) / Math.max(1.0, maxApron - minApron)));
    const ty = 0.55 - apronT * 0.45;
    treePositions.push({ x: tx, y: ty, z: tz, s: 1.55 + rng() * 1.15, isOuterForest: true });
  }

  // Instantiate all urban + outer-island deep-pine trees in 1 InstancedMesh draw call
  const treeGeo = buildTreeGeometry();
  const treeInst = new THREE.InstancedMesh(treeGeo, foliageMat, Math.max(1, treePositions.length));
  treeInst.name = "megacity_trees";
  treeInst.castShadow = false;
  treeInst.receiveShadow = true;
  const tmpCol = new THREE.Color();
  for (let i = 0; i < treePositions.length; i++) {
    const t = treePositions[i];
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(t.s, t.s * (0.95 + rng() * 0.42), t.s);
    dummy.updateMatrix();
    treeInst.setMatrixAt(i, dummy.matrix);
    if (t.isOuterForest) {
      // Rich deep-emerald & misty pine forest carpet (zero neon grass green)
      const v = 0.30 + rng() * 0.28;
      tmpCol.setRGB(v * 0.48, v * 0.78, v * 0.50);
    } else {
      // Deep emerald-olive urban courtyard trees
      const v = 0.26 + rng() * 0.24;
      tmpCol.setRGB(v * 0.50, v * 0.76, v * 0.52);
    }
    treeInst.setColorAt(i, tmpCol);
  }
  treeInst.instanceMatrix.needsUpdate = true;
  if (treeInst.instanceColor) treeInst.instanceColor.needsUpdate = true;
  root.add(treeInst);

  // Instantiate 220+ tiny sunlit sailboats across the crescent harbor basin & surrounding ring lake
  const boatCount = Math.max(config.sailboatCount ?? 96, 220);
  const boatGeo = buildSailboatGeometry();
  const boatInst = new THREE.InstancedMesh(boatGeo, boatMat, boatCount);
  boatInst.name = "megacity_sailboats";
  boatInst.castShadow = false;
  boatInst.receiveShadow = true;

  for (let i = 0; i < boatCount; i++) {
    let bx, bz, heading;
    if (i < Math.floor(boatCount * 0.68)) {
      // Inside the wide sheltered crescent breakwater basin (between townR+22 and basinR-32)
      const r = (harborInfo.townR + 26) + rng() * (harborInfo.basinR - harborInfo.townR - 64);
      const a = rng() * Math.PI * 2;
      bx = harborInfo.harborCenter[0] + Math.cos(a) * r;
      bz = harborInfo.harborCenter[1] + Math.sin(a) * r;
      heading = rng() * Math.PI * 2;
    } else {
      // Approaching harbor mouth & cruising surrounding waters
      const a = harborInfo.angleRad + (rng() - 0.5) * 1.9;
      const r = outerRadius + 360 + rng() * 520;
      bx = Math.cos(a) * r;
      bz = Math.sin(a) * r;
      heading = a + Math.PI * 0.5 + (rng() - 0.5) * 0.9;
    }
    const sc = 0.68 + rng() * 0.58;
    dummy.position.set(bx, 0.15, bz);
    dummy.rotation.set(0, heading, (rng() - 0.5) * 0.06);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    boatInst.setMatrixAt(i, dummy.matrix);
    const tint = 0.94 + rng() * 0.20;
    tmpCol.setRGB(tint, tint * 0.98, tint * 0.93);
    boatInst.setColorAt(i, tmpCol);
  }
  boatInst.instanceMatrix.needsUpdate = true;
  if (boatInst.instanceColor) boatInst.instanceColor.needsUpdate = true;
  root.add(boatInst);

  // ---------------------------------------------------------------------------
  // Camera-distance detail budget.
  // Once the island shrinks to a few dozen pixels, the 16k-tree forest carpet and
  // the 28k-building archetypes are sub-pixel yet still cost millions of triangles
  // every frame (and in the shadow pass). Instanced draw counts are trimmed
  // continuously so the silhouette survives while GPU load collapses with distance.
  // `falloff` > 1 sheds a layer early (foliage speckle), < 1 keeps it late (city mass).
  // ---------------------------------------------------------------------------
  const detailLayers = [
    { mesh: treeInst, total: treePositions.length, falloff: 1.8 },
    { mesh: boatInst, total: boatCount, falloff: 1.3 },
    ...buildingMeshes.map((m) => ({ mesh: m, total: m.count, falloff: 0.85 })),
  ];
  let detailLevel = 1.0;
  function setDetailLevel(level) {
    const raw = Number(level);
    const t = Number.isFinite(raw) ? Math.max(0.0, Math.min(1.0, raw)) : 1.0;
    if (Math.abs(t - detailLevel) < 0.02) return detailLevel;
    detailLevel = t;
    for (let i = 0; i < detailLayers.length; i++) {
      const layer = detailLayers[i];
      const n = t >= 0.999
        ? layer.total
        : Math.min(layer.total, Math.round(layer.total * Math.pow(t, layer.falloff)));
      if (layer.mesh.count !== n) layer.mesh.count = n;
      layer.mesh.visible = n > 0;
    }
    return detailLevel;
  }

  // Translucent shoreline whitewater surf ring hugging the central island & satellite embankments
  const foamGeos = [];
  const foamRingMain = new THREE.RingGeometry(outerRadius + 34, outerRadius + 54, 96);
  foamRingMain.rotateX(-Math.PI * 0.5);
  foamRingMain.translate(0, 0.14, 0);
  foamGeos.push(foamRingMain);
  for (const sat of satelliteConfigs) {
    const satAng = ((sat.angleDeg ?? 0) * Math.PI) / 180;
    const sDist = sat.distanceFromCenter ?? sat.dist ?? 0;
    const sr = sat.radius ?? 140;
    const fr = new THREE.RingGeometry(sr + 10, sr + 24, 48);
    fr.rotateX(-Math.PI * 0.5);
    fr.translate(Math.cos(satAng) * sDist, 0.14, Math.sin(satAng) * sDist);
    foamGeos.push(fr);
  }
  const foamMat = new THREE.MeshBasicMaterial({
    color: 0xc2e2e8,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const foamGroup = new THREE.Group();
  foamGroup.name = "megacity_shoreline_foam";
  for (const fg of foamGeos) {
    foamGroup.add(new THREE.Mesh(fg, foamMat));
  }
  root.add(foamGroup);

  // Central Hero Tower socket (mounts slender towering needle cleanly inside compact sanctum)
  const heroTowerSocket = new THREE.Group();
  heroTowerSocket.name = "hero_tower_socket";
  heroTowerSocket.position.set(0, yTowerSocket, 0);
  root.add(heroTowerSocket);

  function mountHeroTower(glbScene, targetHeight = config.heroTowerTargetHeight ?? 340, maxBaseRadius = heroTowerMaxBaseRadius) {
    while (heroTowerSocket.children.length > 0) {
      heroTowerSocket.remove(heroTowerSocket.children[0]);
    }
    glbScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(glbScene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const scaleY = size.y > 1e-4 ? targetHeight / size.y : 1.0;
    const rawHoriz = Math.max(size.x, size.z, 1e-4);
    const scaleXZ = maxBaseRadius > 0 ? Math.min(scaleY, (maxBaseRadius * 2.0) / rawHoriz) : scaleY;

    glbScene.scale.set(scaleXZ, scaleY, scaleXZ);
    glbScene.position.set(-center.x * scaleXZ, -box.min.y * scaleY, -center.z * scaleXZ);
    const htMats = [];
    glbScene.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && m.color) {
            m.color.lerp(new THREE.Color(0xfff8ea), 0.68);
            if ("emissive" in m && m.emissive) {
              m.emissive.setHex(0x2a251d);
              m.emissiveIntensity = 0.24;
            }
            if (typeof m.roughness === "number") m.roughness = Math.min(Math.max(m.roughness, 0.50), 0.64);
            applyCinemaCityShader(m, { aoFloor: 0.78, aoTop: 90.0, hazeStrength: 0.44 });
            htMats.push(m);
          }
        }
      }
    });
    const htUrls = config.heroTowerTextureUrls;
    if (htUrls && htMats.length > 0) {
      const htLoader = new THREE.TextureLoader();
      const cfgHt = (tex, isSRGB) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(3, 6);
        tex.anisotropy = 8;
        if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        loadedTrimTextures.push(tex);
        return tex;
      };
      if (htUrls.map) {
        htLoader.load(htUrls.map, (t) => {
          cfgHt(t, true);
          htMats.forEach((m) => { m.map = t; m.needsUpdate = true; });
        }, undefined, () => {});
      }
      if (htUrls.normalMap) {
        htLoader.load(htUrls.normalMap, (t) => {
          cfgHt(t, false);
          htMats.forEach((m) => { m.normalMap = t; m.normalScale = new THREE.Vector2(0.95, 0.95); m.needsUpdate = true; });
        }, undefined, () => {});
      }
      if (htUrls.roughnessMap) {
        htLoader.load(htUrls.roughnessMap, (t) => {
          cfgHt(t, false);
          htMats.forEach((m) => { m.roughnessMap = t; m.metalness = 0.05; m.needsUpdate = true; });
        }, undefined, () => {});
      }
    }
    heroTowerSocket.add(glbScene);
    return { scaleY, scaleXZ, targetHeight, originalSize: [size.x, size.y, size.z] };
  }

  const stats = {
    buildingCount: totalBuildingCount,
    buildingArchetypeDrawCalls: buildingMeshes.length,
    treeCount: treePositions.length,
    sailboatCount: boatCount,
    totalMegacityDrawCalls: buildingMeshes.length + 5,
    archetypeBreakdown: archetypeBuckets.map((b) => b.length),
    heroTowerSocketY: yTowerSocket,
  };

  function dispose() {
    root.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
    });
    buildingMat.dispose();
    stoneMat.dispose();
    groundMat.dispose();
    rockMat.dispose();
    foliageMat.dispose();
    boatMat.dispose();
      foamMat.dispose();
      foamGeos.forEach((g) => g.dispose());
    for (const t of [bldgTex.map, bldgTex.bumpMap, bldgTex.roughnessMap, stoneTex.map, stoneTex.bumpMap, groundTex.map, groundTex.bumpMap]) {
      if (t) t.dispose();
    }
  }

  return {
    group: root,
    heroTowerSocket,
    mountHeroTower,
    setDetailLevel,
    getDetailLevel: () => detailLevel,
    stats,
    dispose,
  };
}
