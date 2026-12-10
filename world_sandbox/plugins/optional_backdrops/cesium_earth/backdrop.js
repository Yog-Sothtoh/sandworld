/**
 * WorldSandbox V3 — Zone B Optional Backdrop Plugin: Real CesiumJS 1.148.1 Earth Globe
 * Uses local offline CesiumJS 1.148.1 + built-in NASA NaturalEarthII offline tiles
 * + token-free OpenStreetMap street layer + Sync Orbit / Free GIS Zoom + attrs.geo pins
 * + X-Ray globe translucency + graceful procedural Three.js cutaway fallback.
 * Strictly isolated in Zone B and loaded solely via generic Backdrop SPI.
 */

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
  const initCam = params.initial_camera || {};
  const initLat = Number.isFinite(Number(initCam.lat)) ? Number(initCam.lat) : 24.0;
  const initLon = Number.isFinite(Number(initCam.lon)) ? Number(initCam.lon) : 18.0;
  const initHeight = Number.isFinite(Number(initCam.height_m)) ? Number(initCam.height_m) : 17500000;

  let currentTheme = ctx.theme || "light";
  let isXRay = false;
  let disposed = false;
  let cesiumReady = false;
  let imageryMode = params.default_imagery === "offline"
    ? "offline"
    : params.default_imagery === "procedural"
    ? "procedural"
    : "osm";
  let freeGisMode = false;

  let viewer = null;
  let CesiumNS = null;
  let offlineLayer = null;
  let osmLayer = null;
  let cesiumContainer = null;
  let controlPill = null;
  let siteSelectEl = null;
  let geoPinsKey = "";
  let geoSitesList = [];
  let activeLang = "zh";
  try {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("ws_v3_lang") : null;
    if (saved === "en" || saved === "zh") activeLang = saved;
  } catch {
    /* ignore */
  }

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
    if (ctx.renderer?.domElement) {
      ctx.renderer.domElement.style.pointerEvents = useCesium && freeGisMode ? "none" : "auto";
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

  function applyCesiumTheme() {
    if (!viewer || viewer.isDestroyed() || !CesiumNS) return;
    const bgHex = currentTheme === "dark" ? "#0d1620" : "#c8d7e2";
    viewer.scene.backgroundColor = CesiumNS.Color.fromCssColorString(bgHex);
    if (viewer.scene.skyAtmosphere) {
      viewer.scene.skyAtmosphere.brightnessShift = currentTheme === "dark" ? -0.1 : 0.12;
    }
  }

  function syncGeoPins(nodes) {
    if (!viewer || viewer.isDestroyed() || !CesiumNS) return;
    const list = Array.isArray(nodes) ? nodes : ctx.getSceneNodes?.() || [];
    const seenIds = new Set();
    const sites = [];

    for (const n of list) {
      const geo = n?.attrs?.geo || n?.visual_binding?.state_params?.geo;
      if (geo && Number.isFinite(Number(geo.lat)) && Number.isFinite(Number(geo.lon))) {
        seenIds.add(n.id);
        sites.push({
          id: n.id,
          name: n.name || n.id,
          lat: Number(geo.lat),
          lon: Number(geo.lon),
          alt: Number(geo.alt_m) || 0,
          color: n.visual_binding?.color || "#2ec4b6",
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
          });
        }
      }
    }

    const key = sites.map((s) => `${s.id}:${s.lat},${s.lon},${s.alt}`).join("|");
    if (key === geoPinsKey) return;
    geoPinsKey = key;
    geoSitesList = sites;

    viewer.entities.removeAll();
    for (const s of sites) {
      const pinColor = CesiumNS.Color.fromCssColorString(s.color || "#2ec4b6");
      const displayAlt = s.alt > 0 ? s.alt : 0;
      const pos = CesiumNS.Cartesian3.fromDegrees(s.lon, s.lat, displayAlt);

      const entitySpec = {
        id: `geo_pin_${s.id}`,
        name: s.name,
        position: pos,
        point: {
          pixelSize: 11,
          color: pinColor,
          outlineColor: CesiumNS.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: s.alt < 0 ? `${s.name} (${(s.alt / 1000).toFixed(1)}km)` : s.name,
          font: "600 12px Inter, Segoe UI, sans-serif",
          fillColor: CesiumNS.Color.WHITE,
          showBackground: true,
          backgroundColor: CesiumNS.Color.fromCssColorString("#151c24").withAlpha(0.84),
          backgroundPadding: new CesiumNS.Cartesian2(7, 4),
          pixelOffset: new CesiumNS.Cartesian2(0, -18),
          verticalOrigin: CesiumNS.VerticalOrigin.BOTTOM,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      };

      if (displayAlt > 5000) {
        entitySpec.polyline = {
          positions: [
            CesiumNS.Cartesian3.fromDegrees(s.lon, s.lat, 0),
            pos,
          ],
          width: 2,
          material: pinColor.withAlpha(0.75),
        };
      }

      viewer.entities.add(entitySpec);
    }

    renderSiteOptions();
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

    const site = geoSitesList.find((s) => s.id === siteId);
    if (!site) return;

    // Switch to Free GIS Zoom automatically so user can inspect streets / terrain interactively
    if (imageryMode === "procedural") imageryMode = "osm";
    freeGisMode = true;
    syncVisualModes();

    viewer.camera.flyTo({
      destination: CesiumNS.Cartesian3.fromDegrees(site.lon, site.lat, 38000),
      orientation: {
        heading: CesiumNS.Math.toRadians(0),
        pitch: CesiumNS.Math.toRadians(-55),
        roll: 0,
      },
      duration: 1.4,
    });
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
  }

  function buildControlPill() {
    if (!ctx.mountEl) return;
    injectControlStyles();
    controlPill = document.createElement("div");
    controlPill.className = "cesium-globe-pill";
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
      <select class="select-control cesium-site-select" data-globe-sites style="display:none" aria-label="Fly To Site"></select>
    `;

    siteSelectEl = controlPill.querySelector("[data-globe-sites]");
    controlPill.querySelectorAll("[data-imagery]").forEach((btn) => {
      btn.addEventListener("click", () => {
        imageryMode = btn.dataset.imagery;
        if (imageryMode === "procedural") freeGisMode = false;
        syncVisualModes();
      });
    });

    controlPill.querySelectorAll("[data-nav-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const wantFree = btn.dataset.navMode === "free";
        if (wantFree && imageryMode === "procedural" && cesiumReady) {
          imageryMode = "osm";
        }
        freeGisMode = wantFree;
        if (!freeGisMode && viewer && !viewer.isDestroyed() && CesiumNS) {
          viewer.camera.lookAtTransform(CesiumNS.Matrix4.IDENTITY);
        }
        syncVisualModes();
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

      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(initLon, initLat, initHeight),
        orientation: { heading: 0, pitch: -Cesium.Math.PI_OVER_TWO, roll: 0 },
      });

      cesiumReady = true;
      applyCesiumTheme();
      buildControlPill();
      syncGeoPins(ctx.getSceneNodes?.());
      syncVisualModes();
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

  function update(dt, state) {
    if (disposed) return;

    // Sync geo pins whenever nodes change
    if (cesiumReady && state?.nodes) {
      syncGeoPins(state.nodes);
    }

    // Lockstep camera sync in Sync Orbit mode
    const useCesium = cesiumReady && viewer && !viewer.isDestroyed() && imageryMode !== "procedural";
    if (useCesium && !freeGisMode && ctx.camera && ctx.controls && CesiumNS) {
      _tmpOffset.copy(ctx.camera.position).sub(ctx.controls.target);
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
        let lon = ((initLon + dLon + 180) % 360 + 360) % 360 - 180;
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
    if (state?.theme && state.theme !== currentTheme) {
      currentTheme = state.theme;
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
    if (typeof window !== "undefined") {
      window.removeEventListener("ws:lang-change", onLangChange);
    }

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

  return { object3D: root, update, setXRay, dispose };
}
