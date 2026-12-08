/**
 * WorldSandbox V3 — Core 3D Scene Engine (Zone A)
 * 100% offline Three.js 0.170.0 via importmap, generic Backdrop & Entity Visual Plugin SPI.
 * ZERO hardcoded provider names, sandbox IDs, or genre terms.
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/CSS2DRenderer.js";
import { GLTFLoader } from "three/addons/GLTFLoader.js";

const THEME_PALETTES = {
  light: {
    canvasHex: 0xf4f2ec,
    fogHex: 0xf4f2ec,
    fogDensity: 0.0042,
    hemiSky: 0xfffdf8,
    hemiGround: 0xd6d0c4,
    hemiIntensity: 1.05,
    keyColor: 0xfff8ee,
    keyIntensity: 1.15,
    fillColor: 0xcbe2ea,
    fillIntensity: 0.52,
    gridPrimary: 0xc7c0b2,
    gridSecondary: 0xdfd9cc,
    plateColor: 0xeae6dc,
    plateBorder: 0xc4bdb0,
  },
  dark: {
    canvasHex: 0x0e1117,
    fogHex: 0x0e1117,
    fogDensity: 0.0048,
    hemiSky: 0x9fc2d8,
    hemiGround: 0x151b24,
    hemiIntensity: 0.9,
    keyColor: 0xeef6ff,
    keyIntensity: 1.2,
    fillColor: 0x4b748a,
    fillIntensity: 0.55,
    gridPrimary: 0x2c3a4b,
    gridSecondary: 0x1d2734,
    plateColor: 0x161c26,
    plateBorder: 0x303e50,
  },
};

export function disposeObject3D(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.isCSS2DObject && obj.element && obj.element.parentNode) {
      obj.element.parentNode.removeChild(obj.element);
    }
    if (obj.geometry && typeof obj.geometry.dispose === "function") {
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        for (const key of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "alphaMap"]) {
          if (mat[key] && typeof mat[key].dispose === "function") {
            mat[key].dispose();
          }
        }
        if (typeof mat.dispose === "function") mat.dispose();
      }
    }
  });
}

export class SceneEngine {
  constructor(mountEl, callbacks = {}) {
    this.mountEl = mountEl;
    this.callbacks = callbacks;
    this.theme = "light";
    this.sandboxId = null;
    this.xrayEnabled = false;
    this.stratumPeel = 0;
    this.currentTime = 0;
    this.timeFlowVelocity = 0;
    this.wSlice = 0;
    this.wPhase = 0;
    this.observerId = "omniscient";
    this.revisionId = "rev_0";
    this.effectiveTemporalRegimes = {};
    this.groundingSummary = null;
    this.contagionSummary = null;
    this.selectedEntityId = null;
    this.hoveredEntityId = null;
    this.cinemaMode = false;
    this._hasPresetsBar = false;
    this.autoZoomEnabled = true;
    this.activeLens = "containment";
    this.activeRootId = null;
    this._transparentCanvas = false;
    this._sceneNodes = [];

    this._elapsed = 0;
    this._rafId = null;
    this._lastFrameTs = performance.now();
    this._lastHoverCheckTs = 0;
    this._labelCullAccum = 0;
    this._labelsDirty = true;
    this._lastLodCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
    this._lastLodCamQuat = new THREE.Quaternion();
    this._labelSeq = 0;

    this._zoomVelocity = 0;
    this._zoomCursorNdc = new THREE.Vector2(0, 0);
    this._hasZoomCursor = false;
    this._zoomPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._zoomRayHit = new THREE.Vector3();
    this._zoomPullDelta = new THREE.Vector3();
    this._zoomVec = new THREE.Vector3();
    this._scrollIntentAccum = 0;
    this._lastWheelTs = 0;
    this._lastWheelDir = 0;
    this._lastAutoZoomActionTs = 0;
    this._contentRadius = 10;
    this._inputLocked = false;
    this._lastTelemetryTs = 0;
    this._camForwardScratch = new THREE.Vector3();
    this._entityPosScratch = new THREE.Vector3();
    this._bgBaseColor = new THREE.Color();
    this._bgSpaceColor = new THREE.Color(0x04070f);
    this._bgBlendColor = new THREE.Color();
    this._lastSpaceBgBlend = -1;

    this._pluginModuleCache = new Map();
    this._activeEntityPlugins = new Map(); // entityId -> { url, visualSig, instance, nodeRef, holder }
    this._backdropKey = null;
    this._activeBackdropSpec = null;
    this._backdropInstance = null;
    this._backdropToken = 0;
    this._observerPerspective = null;
    this._observerPerspectiveMeta = null;
    this._conceptualVisible = true;
    this._unanchoredVisible = true;
    this._backdropVisible = true;
    this._envelopesVisible = true;
    this._labelsVisible = true;
    this._envRenderTarget = null;

    // Generic offline Multi-Pass HDR Optical Bloom state (allocated lazily only when requested)
    this._bloomStrength = 0;
    this._bloomThreshold = 0.76;
    this._bloomRadius = 1.15;
    this._bloomReady = false;
    this._bloomFailed = false;
    this._bloomSceneRT = null;
    this._bloomPingRT = null;
    this._bloomPongRT = null;
    this._bloomQuadScene = null;
    this._bloomQuadCam = null;
    this._bloomQuadMesh = null;
    this._bloomExtractMat = null;
    this._bloomBlurMat = null;
    this._bloomCompositeMat = null;

    this._pickables = [];
    this._overlayPickables = []; // { object3D, onClick, branchId, entityId }
    this._themeListeners = new Set(); // (theme) => void
    this._entityGroups = new Map(); // entityId -> Object3D
    this._entityWorldPos = new Map(); // entityId -> THREE.Vector3
    this._labelEntries = []; // { obj, element, priority, entityId, worldPos }
    this._stratumMaterials = []; // { material, baseOpacity, stratum }
    this._stratumMaterialSet = new WeakSet();
    this._cutawayRoofs = []; // { mesh, material, center, radius, baseOpacity, isDrilled, stratum }
    this._zoomTargets = []; // { entityId, center, radius, hasChildren, fractalGeneratorId }
    this._animations = []; // active transition animations
    this._cameraAnim = null;
    this._pulseUpdaters = []; // (dt, elapsed) => void

    this._pointerDown = null;
    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();
    this._gltfLoader = new GLTFLoader();
    this._textureLoader = new THREE.TextureLoader();

    this._initScene();
    this._bindEvents();
    this._startLoop();
  }

  _initScene() {
    const pal = THEME_PALETTES[this.theme];
    const width = Math.max(this.mountEl.clientWidth || 800, 1);
    const height = Math.max(this.mountEl.clientHeight || 600, 1);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(pal.canvasHex);
    this.scene.fog = new THREE.FogExp2(pal.fogHex, pal.fogDensity);

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    this.camera.position.set(16, 13, 18);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(pal.canvasHex, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.style.position = "relative";
    this.renderer.domElement.style.zIndex = "1";
    this.mountEl.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.setSize(width, height);
    this.labelRenderer.domElement.style.position = "absolute";
    this.labelRenderer.domElement.style.top = "0";
    this.labelRenderer.domElement.style.left = "0";
    this.labelRenderer.domElement.style.zIndex = "2";
    this.labelRenderer.domElement.style.pointerEvents = "none";
    this.mountEl.appendChild(this.labelRenderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enableZoom = false;
    this.controls.maxPolarAngle = Math.PI * 0.96;

    // Studio architectural lighting with soft shadows
    this.hemiLight = new THREE.HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(pal.keyColor, pal.keyIntensity);
    this.keyLight.position.set(18, 28, 16);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.025;
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 160;
    this.keyLight.shadow.camera.left = -36;
    this.keyLight.shadow.camera.right = 36;
    this.keyLight.shadow.camera.top = 36;
    this.keyLight.shadow.camera.bottom = -36;
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight(pal.fillColor, pal.fillIntensity);
    this.fillLight.position.set(-16, 10, -14);
    this.scene.add(this.fillLight);

    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.22);
    this.scene.add(this.ambientLight);

    // Procedural studio PMREM environment for glass enclosures, metals, and external glTF assets
    this._rebuildStudioEnvironment(this.theme);

    // Structured scene roots
    this.backdropGroup = new THREE.Group();
    this.backdropGroup.name = "backdrop_root";
    this.scene.add(this.backdropGroup);

    this.contentGroup = new THREE.Group();
    this.contentGroup.name = "content_root";
    this.scene.add(this.contentGroup);

    this.conceptualGroup = new THREE.Group();
    this.conceptualGroup.name = "conceptual_root";
    this.scene.add(this.conceptualGroup);

    this.unanchoredGroup = new THREE.Group();
    this.unanchoredGroup.name = "unanchored_root";
    this.scene.add(this.unanchoredGroup);

    this.overlayGroup = new THREE.Group();
    this.overlayGroup.name = "overlay_root";
    this.scene.add(this.overlayGroup);

    this._updateCameraScaleLimits(this._contentRadius);

    // Selection ring (reusable)
    const selGeo = new THREE.RingGeometry(0.96, 1.0, 64);
    selGeo.rotateX(-Math.PI / 2);
    const selMat = new THREE.MeshBasicMaterial({
      color: 0x7e6034,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.42,
      depthTest: true,
      depthWrite: false,
    });
    this.selectionRing = new THREE.Mesh(selGeo, selMat);
    this.selectionRing.visible = false;
    this.selectionRing.renderOrder = 50;
    this.scene.add(this.selectionRing);
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      this._pointerDown = { x: e.clientX, y: e.clientY, time: performance.now() };
    };

    this._onPointerUp = (e) => {
      if (e.button !== 0 || !this._pointerDown) return;
      const dx = e.clientX - this._pointerDown.x;
      const dy = e.clientY - this._pointerDown.y;
      this._pointerDown = null;
      if (Math.hypot(dx, dy) > 5) return;

      const overlayHit = this._pickOverlayAt(e.clientX, e.clientY);
      if (overlayHit) {
        overlayHit.onClick?.(overlayHit);
        return;
      }
      const hit = this._pickEntityAt(e.clientX, e.clientY);
      if (hit) {
        this.callbacks.onSelectEntity?.(hit.entityId, hit.nodeData);
      }
    };

    this._onDblClick = (e) => {
      if (this._inputLocked) return;
      const hit = this._pickEntityAt(e.clientX, e.clientY);
      const drillTarget =
        hit?.nodeData?.attrs?.drill_target ||
        hit?.nodeData?.metadata?.drill_target ||
        null;
      if (hit && typeof drillTarget === "string" && drillTarget.trim() && this.callbacks.onDrillTarget) {
        this.callbacks.onDrillTarget(hit.entityId, drillTarget.trim(), hit.nodeData);
        return;
      }
      if (
        hit &&
        hit.isContainer &&
        this.callbacks.onDrillContainer &&
        !hit.nodeData?.attrs?.continuous_focus &&
        !hit.nodeData?.attrs?.continuous_zoom
      ) {
        this.callbacks.onDrillContainer(hit.entityId, hit.nodeData);
      } else if (hit) {
        this.focusEntity(hit.entityId);
      }
    };

    this._onWheel = (e) => {
      e.preventDefault();
      if (this._inputLocked) return;
      let delta = Number(e.deltaY) || 0;
      if (Math.abs(delta) < 0.01) return;

      // Normalize deltaY across pixel / line / page modes & clamp trackpad/wheel spikes
      if (e.deltaMode === 1) delta *= 28;
      else if (e.deltaMode === 2) delta *= 320;
      delta = Math.max(-180, Math.min(180, delta));

      // Cancel active camera glide so user wheel always wins effortlessly
      this._cameraAnim = null;

      const impulse = delta / 115;
      this._zoomVelocity = Math.max(-4.2, Math.min(4.2, this._zoomVelocity + impulse));

      const rect = dom.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this._zoomCursorNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this._zoomCursorNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        this._hasZoomCursor = true;
      }

      const dir = delta < 0 ? -1 : 1;
      const now = performance.now();
      if (dir !== this._lastWheelDir || now - this._lastWheelTs > 500) {
        this._scrollIntentAccum = Math.abs(delta);
      } else {
        this._scrollIntentAccum += Math.abs(delta);
      }
      this._lastWheelDir = dir;
      this._lastWheelTs = now;
    };

    this._onPointerMove = (e) => {
      if (e.buttons !== 0) return;
      const now = performance.now();
      if (now - this._lastHoverCheckTs < 65) return;
      this._lastHoverCheckTs = now;
      const overlayHit = this._pickOverlayAt(e.clientX, e.clientY);
      if (overlayHit) {
        dom.style.cursor = "pointer";
        if (this.hoveredEntityId !== null) {
          this.hoveredEntityId = null;
          this._labelsDirty = true;
        }
        return;
      }
      const hit = this._pickEntityAt(e.clientX, e.clientY);
      dom.style.cursor = hit ? "pointer" : "";
      const nextId = hit?.entityId || null;
      if (nextId !== this.hoveredEntityId) {
        this.hoveredEntityId = nextId;
        this._labelsDirty = true;
      }
    };

    dom.addEventListener("pointerdown", this._onPointerDown);
    dom.addEventListener("pointerup", this._onPointerUp);
    dom.addEventListener("pointermove", this._onPointerMove);
    dom.addEventListener("dblclick", this._onDblClick);
    dom.addEventListener("wheel", this._onWheel, { passive: false });

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(this.mountEl);
  }

  _rebuildStudioEnvironment(theme) {
    if (!this.renderer || !this.scene) return;
    try {
      const isDark = theme === "dark";
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(isDark ? 0x111722 : 0xebe8df);

      // Soft studio enclosure shell
      const domeGeo = new THREE.SphereGeometry(28, 24, 16);
      const domeMat = new THREE.MeshBasicMaterial({
        color: isDark ? 0x182130 : 0xf4f1e8,
        side: THREE.BackSide,
      });
      envScene.add(new THREE.Mesh(domeGeo, domeMat));

      // Overhead softbox diffuser
      const topPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(24, 24),
        new THREE.MeshBasicMaterial({
          color: isDark ? 0xcadcf2 : 0xfffcf5,
          side: THREE.DoubleSide,
        })
      );
      topPanel.position.set(0, 14, 0);
      topPanel.rotation.x = Math.PI / 2;
      envScene.add(topPanel);

      // Warm key softbox
      const keyPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(14, 10),
        new THREE.MeshBasicMaterial({
          color: isDark ? 0xffe8c8 : 0xfff6e3,
          side: THREE.DoubleSide,
        })
      );
      keyPanel.position.set(13, 8, 11);
      keyPanel.lookAt(0, 0, 0);
      envScene.add(keyPanel);

      // Cool architectural fill panel
      const fillPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(16, 10),
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x5c89b5 : 0xd4e8f2,
          side: THREE.DoubleSide,
        })
      );
      fillPanel.position.set(-14, 6, -10);
      fillPanel.lookAt(0, 0, 0);
      envScene.add(fillPanel);

      // Subtle rim panel
      const rimPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(12, 8),
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x7da4c8 : 0xf8f3e8,
          side: THREE.DoubleSide,
        })
      );
      rimPanel.position.set(-6, 10, 14);
      rimPanel.lookAt(0, 0, 0);
      envScene.add(rimPanel);

      // Ground bounce card
      const floorBounce = new THREE.Mesh(
        new THREE.PlaneGeometry(36, 36),
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x141b26 : 0xdcd6c8,
          side: THREE.DoubleSide,
        })
      );
      floorBounce.position.set(0, -10, 0);
      floorBounce.rotation.x = -Math.PI / 2;
      envScene.add(floorBounce);

      const nextRT = pmrem.fromScene(envScene, 0.04);
      if (this._envRenderTarget) {
        this._envRenderTarget.dispose();
      }
      this._envRenderTarget = nextRT;
      this.scene.environment = nextRT.texture;
      if ("environmentIntensity" in this.scene) {
        this.scene.environmentIntensity = isDark ? 0.72 : 0.85;
      }

      disposeObject3D(envScene);
      pmrem.dispose();
    } catch (err) {
      console.warn("[SceneEngine] Procedural PMREM environment unavailable:", err);
    }
  }

  _updateDynamicClipPlanes(force = false) {
    if (!this.camera || !this.controls) return;
    const camDist = this.camera.position.distanceTo(this.controls.target);
    if (!Number.isFinite(camDist)) return;

    // Continuously adapt near plane across macro-to-micro scales (0.002..0.05 close-up, 0.15..0.5 far)
    const targetNear = THREE.MathUtils.clamp(camDist * 0.025, 0.002, 0.5);
    const macroFar = Math.max(1200, (this.controls.maxDistance || 400) * 2.6);
    const targetFar =
      camDist < 2.0 ? Math.min(macroFar, Math.max(600, this._contentRadius * 12)) : macroFar;

    const curNear = Math.max(1e-6, this.camera.near);
    const curFar = Math.max(1, this.camera.far);
    const nearRelDiff = Math.abs(targetNear - curNear) / curNear;
    const farRelDiff = Math.abs(targetFar - curFar) / curFar;

    if (force || nearRelDiff > 0.15 || farRelDiff > 0.15) {
      this.camera.near = targetNear;
      this.camera.far = targetFar;
      this.camera.updateProjectionMatrix();
    }
  }

  _updateCameraScaleLimits(radius, focusSpan = null) {
    if (!this.controls || !this.camera) return;
    const safeRadius = Math.max(0.05, Number(radius) || 10);
    const microFloor = 0.008;
    const minFromFocus =
      focusSpan !== null && Number.isFinite(Number(focusSpan)) && Number(focusSpan) > 0
        ? THREE.MathUtils.clamp(Number(focusSpan) * 0.08, 0.004, microFloor)
        : microFloor;

    this.controls.minDistance = Math.min(microFloor, minFromFocus);
    this.controls.maxDistance = THREE.MathUtils.clamp(safeRadius * 16.0, 60.0, 2400.0);

    this._updateDynamicClipPlanes(true);

    if (this.keyLight?.shadow?.camera) {
      const bound = THREE.MathUtils.clamp(safeRadius * 2.1, 24, 150);
      const sc = this.keyLight.shadow.camera;
      sc.left = -bound;
      sc.right = bound;
      sc.top = bound;
      sc.bottom = -bound;
      sc.far = Math.max(140, safeRadius * 6.5);
      sc.updateProjectionMatrix();
    }

    if (this.scene?.fog && this.scene.fog.isFogExp2) {
      const pal = this.getThemePalette();
      const baseDensity = pal.fogDensity ?? 0.0042;
      const adaptiveCap = 0.45 / Math.max(safeRadius * 3.5, 45);
      this.scene.fog.density = Math.min(baseDensity, adaptiveCap);
      this._lastSpaceBgBlend = -1;
    }
  }

  _isObjectVisibleInHierarchy(obj) {
    let cur = obj;
    while (cur) {
      if (cur.visible === false) return false;
      cur = cur.parent;
    }
    return true;
  }

  _pickEntityAt(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this._pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this._raycaster.setFromCamera(this._pointerNdc, this.camera);
    const hits = this._raycaster.intersectObjects(this._pickables, true);
    let glassFallback = null;
    for (const h of hits) {
      if (!this._isObjectVisibleInHierarchy(h.object)) continue;
      let cur = h.object;
      const isGlass = Boolean(h.object?.userData?.isGlassWall);
      while (cur) {
        if (cur.userData && cur.userData.entityId) {
          const result = {
            entityId: cur.userData.entityId,
            isContainer: Boolean(cur.userData.isContainer),
            nodeData: cur.userData.nodeData || null,
          };
          if (!isGlass) return result;
          if (!glassFallback) glassFallback = result;
          break;
        }
        cur = cur.parent;
      }
    }
    return glassFallback;
  }

  _pickOverlayAt(clientX, clientY) {
    if (!this._overlayPickables || this._overlayPickables.length === 0) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this._pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this._raycaster.setFromCamera(this._pointerNdc, this.camera);
    const roots = [];
    const metaByRoot = new Map();
    for (const entry of this._overlayPickables) {
      if (!entry?.object3D || !this._isObjectVisibleInHierarchy(entry.object3D)) continue;
      roots.push(entry.object3D);
      metaByRoot.set(entry.object3D, entry);
    }
    if (roots.length === 0) return null;

    const hits = this._raycaster.intersectObjects(roots, true);
    for (const h of hits) {
      if (!this._isObjectVisibleInHierarchy(h.object)) continue;
      let cur = h.object;
      while (cur) {
        const meta = metaByRoot.get(cur);
        if (meta) return meta;
        cur = cur.parent;
      }
    }
    return null;
  }

  resize() {
    if (!this.mountEl) return;
    const width = Math.max(this.mountEl.clientWidth || 1, 1);
    const height = Math.max(this.mountEl.clientHeight || 1, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.labelRenderer.setSize(width, height);
    this._resizeBloomTargets(width, height);
    this._labelsDirty = true;
  }

  getThemePalette() {
    return THEME_PALETTES[this.theme] || THEME_PALETTES.light;
  }

  setTheme(theme) {
    this.theme = theme === "dark" ? "dark" : "light";
    const pal = this.getThemePalette();
    if (this._transparentCanvas) {
      this.scene.background = null;
      this.scene.fog = null;
      this.renderer.setClearAlpha(0);
    } else {
      this.scene.background = new THREE.Color(pal.canvasHex);
      if (this.scene.fog && this.scene.fog.isFogExp2) {
        this.scene.fog.color.setHex(pal.fogHex);
        this.scene.fog.density = pal.fogDensity ?? 0.0042;
      } else {
        this.scene.fog = new THREE.FogExp2(pal.fogHex, pal.fogDensity ?? 0.0042);
      }
      this.renderer.setClearColor(pal.canvasHex, 1);
    }
    this.hemiLight.color.setHex(pal.hemiSky);
    this.hemiLight.groundColor.setHex(pal.hemiGround);
    this.hemiLight.intensity = pal.hemiIntensity;
    this.keyLight.color.setHex(pal.keyColor);
    this.keyLight.intensity = pal.keyIntensity;
    this.fillLight.color.setHex(pal.fillColor);
    this.fillLight.intensity = pal.fillIntensity;
    this._lastSpaceBgBlend = -1;
    this._rebuildStudioEnvironment(this.theme);
    this._updateCameraScaleLimits(this._contentRadius);
    if (this.selectionRing?.material) {
      this.selectionRing.material.color.setHex(this.theme === "dark" ? 0xc8a25e : 0x7e6034);
    }
    if (this._backdropInstance && typeof this._backdropInstance.setTheme === "function") {
      try {
        this._backdropInstance.setTheme(this.theme);
      } catch {
        /* non-fatal backdrop theme guard */
      }
    }
    for (const fn of this._themeListeners) {
      try {
        fn(this.theme);
      } catch {
        /* non-fatal theme listener guard */
      }
    }
  }

  onThemeChange(fn) {
    if (typeof fn === "function") this._themeListeners.add(fn);
    return () => this._themeListeners.delete(fn);
  }

  setCinemaMode(enabled) {
    this.cinemaMode = Boolean(enabled);
    this._labelsDirty = true;
    this._updateLabelLOD(true);
  }

  setHasPresetsBar(enabled) {
    this._hasPresetsBar = Boolean(enabled);
    this._labelsDirty = true;
    this._updateLabelLOD(true);
  }

  setTransparentCanvas(enabled) {
    this._transparentCanvas = Boolean(enabled);
    const pal = this.getThemePalette();
    if (this._transparentCanvas) {
      this.scene.background = null;
      this.scene.fog = null;
      this.renderer.setClearAlpha(0);
    } else {
      this.scene.background = new THREE.Color(pal.canvasHex);
      this.scene.fog = new THREE.FogExp2(pal.fogHex, pal.fogDensity ?? 0.0042);
      this._updateCameraScaleLimits(this._contentRadius);
      this.renderer.setClearColor(pal.canvasHex, 1);
    }
  }

  setSceneNodes(nodes) {
    this._sceneNodes = Array.isArray(nodes) ? nodes : [];
  }

  getSceneNodes() {
    return this._sceneNodes;
  }

  setAutoZoom(enabled) {
    this.autoZoomEnabled = Boolean(enabled);
  }

  setViewContext({ lens, rootId } = {}) {
    if (lens !== undefined) this.activeLens = lens;
    if (rootId !== undefined) this.activeRootId = rootId || null;
  }

  _isPlanetaryCdlodActive() {
    return String(this._activeBackdropSpec?.provider_id || "").toLowerCase() === "planetary_cdlod";
  }

  _getPlanetaryRadius() {
    const r = Number(this._activeBackdropSpec?.params?.radius);
    return Number.isFinite(r) && r > 0 ? r : 10.0;
  }

  _applyPlanetaryProxySuppression(group, { nodeData = null, worldPos = null } = {}) {
    if (!this._isPlanetaryCdlodActive() || !group) return;
    const planetR = this._getPlanetaryRadius();
    const pos = worldPos || group.position;
    const radialDist = pos ? Math.hypot(pos.x, pos.y, pos.z) : 0;
    // Only suppress entities on or inside the planet; keep outer-cosmos markers intact
    if (radialDist >= planetR * 1.45) return;

    const vb = nodeData?.visual_binding || {};
    const visualMode = String(vb.visual_mode || "parametric").toLowerCase();
    const isMeshOrPlugin = visualMode === "mesh_3d" || visualMode === "procedural_plugin";

    group.traverse((obj) => {
      if (!obj || obj === group || obj.isCSS2DObject || obj.userData?.isPlanetaryHitPin) return;
      if (isMeshOrPlugin) {
        if (
          obj.userData?.isGlassWall ||
          obj.userData?.isEnvelope ||
          obj.userData?.isEnvelopeFrame ||
          obj.userData?.isCutawayRoof ||
          obj.isLineSegments ||
          obj.isLine
        ) {
          obj.visible = false;
        }
      } else if (obj.isMesh || obj.isLineSegments || obj.isLine || obj.isSprite) {
        obj.visible = false;
      }
    });

    // Keep entity click/selection raycasting active via a tiny invisible hit pin
    if (!isMeshOrPlugin && !group.userData._hasPlanetaryHitPin) {
      if (!this._planetaryHitPinGeo) {
        this._planetaryHitPinGeo = new THREE.SphereGeometry(0.045, 8, 6);
        this._planetaryHitPinMat = new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0.0,
          depthWrite: false,
          colorWrite: false,
        });
      }
      const pin = new THREE.Mesh(this._planetaryHitPinGeo, this._planetaryHitPinMat);
      pin.userData.isPlanetaryHitPin = true;
      pin.userData.entityId = group.userData.entityId;
      group.add(pin);
      group.userData._hasPlanetaryHitPin = true;
    }
  }

  _refreshPlanetaryProxySuppression() {
    if (!this._isPlanetaryCdlodActive()) return;
    const planetR = this._getPlanetaryRadius();
    const maxR = planetR * 1.45;
    for (const [eid, group] of this._entityGroups.entries()) {
      this._applyPlanetaryProxySuppression(group, {
        nodeData: group.userData?.nodeData || null,
        worldPos: this._entityWorldPos.get(eid) || group.position,
      });
    }
    // Also suppress on-planet non-entity proxy lines/beads/halos added directly to contentGroup
    if (this.contentGroup) {
      const tmpBox = new THREE.Box3();
      const tmpCenter = new THREE.Vector3();
      for (const child of this.contentGroup.children) {
        if (!child || child.userData?.entityId || child.isCSS2DObject) continue;
        tmpBox.setFromObject(child);
        if (!tmpBox.isEmpty()) {
          tmpBox.getCenter(tmpCenter);
          if (tmpCenter.length() < maxR) {
            child.visible = false;
          }
        }
      }
      this._lastPlanetaryContentCount = this.contentGroup.children.length;
    }
    for (const entry of this._cutawayRoofs) {
      if (entry.mesh && entry.center && entry.center.length() < maxR) {
        entry.mesh.visible = false;
      }
    }
  }

  registerCutawayRoof(roofMesh, center, radius, baseOpacity = 0.24, { isDrilled = false, stratum = 0 } = {}) {
    if (!roofMesh || !roofMesh.material) return;
    const entry = {
      mesh: roofMesh,
      material: roofMesh.material,
      center: center.clone(),
      radius: Math.max(0.8, Number(radius) || 1.5),
      baseOpacity: Number(baseOpacity) || 0.24,
      isDrilled: Boolean(isDrilled),
      stratum: Number(stratum) || 0,
    };
    if (this._isPlanetaryCdlodActive() && entry.center.length() < this._getPlanetaryRadius() * 1.45) {
      roofMesh.visible = false;
    }
    this._cutawayRoofs.push(entry);
  }

  registerZoomTarget(entityId, { center, radius, hasChildren = false, fractalGeneratorId = null } = {}) {
    if (!entityId || !center) return;
    this._zoomTargets.push({
      entityId,
      center: center.clone(),
      radius: Math.max(0.75, Number(radius) || 1.2),
      hasChildren: Boolean(hasChildren),
      fractalGeneratorId: fractalGeneratorId || null,
    });
  }

  setSimulationContext({
    sandboxId,
    t,
    timeFlowVelocity,
    wSlice,
    wPhase,
    observerId,
    revisionId,
    xray,
    stratumPeel,
    effectiveTemporalRegimes,
    groundingSummary,
    contagionSummary,
  } = {}) {
    if (sandboxId !== undefined) this.sandboxId = sandboxId;
    if (t !== undefined && t !== null && Number.isFinite(Number(t))) this.currentTime = Number(t);
    if (timeFlowVelocity !== undefined && timeFlowVelocity !== null && Number.isFinite(Number(timeFlowVelocity))) {
      this.setTimeFlow(Number(timeFlowVelocity), this.currentTime);
    }
    if (wPhase !== undefined && wPhase !== null && Number.isFinite(Number(wPhase))) {
      this.setWPhase(Number(wPhase));
    } else if (wSlice !== undefined && wSlice !== null && Number.isFinite(Number(wSlice))) {
      this.wSlice = Number(wSlice);
      this.wPhase = THREE.MathUtils.clamp(Number(wSlice), -1, 1);
    }
    if (observerId !== undefined && observerId !== null) this.observerId = String(observerId) || "omniscient";
    if (revisionId !== undefined) this.revisionId = revisionId ? String(revisionId) : "rev_0";
    if (stratumPeel !== undefined && stratumPeel !== null && Number.isFinite(Number(stratumPeel))) {
      this.setStratumPeel(Number(stratumPeel));
    } else if (xray !== undefined) {
      this.setXRay(Boolean(xray));
    }
    if (effectiveTemporalRegimes !== undefined) {
      this.effectiveTemporalRegimes =
        effectiveTemporalRegimes && typeof effectiveTemporalRegimes === "object"
          ? effectiveTemporalRegimes
          : {};
    }
    if (groundingSummary !== undefined) this.groundingSummary = groundingSummary || null;
    if (contagionSummary !== undefined) this.contagionSummary = contagionSummary || null;
  }

  getSimulationContext() {
    return {
      t: this.currentTime,
      timeFlowVelocity: this.timeFlowVelocity,
      wSlice: this.wSlice,
      wPhase: this.wPhase,
      observerId: this.observerId,
      revisionId: this.revisionId,
      xray: this.xrayEnabled,
      stratumPeel: this.stratumPeel,
      theme: this.theme,
      elapsed: this._elapsed,
      nodes: this._sceneNodes,
      sceneNodes: this._sceneNodes,
      camera: this.camera,
      controls: this.controls,
      effectiveTemporalRegimes: this.effectiveTemporalRegimes,
      groundingSummary: this.groundingSummary,
      contagionSummary: this.contagionSummary,
    };
  }

  setEnvState(ctx = {}) {
    this.setSimulationContext(ctx);
  }

  _applyStratumPeelToEntry(entry, peel) {
    const mat = entry?.material;
    if (!mat || !("opacity" in mat)) return;
    const baseOpacity = entry.baseOpacity;
    const baseTransparent = Boolean(entry.baseTransparent);
    const baseDepthWrite = entry.baseDepthWrite !== undefined ? Boolean(entry.baseDepthWrite) : baseOpacity >= 0.85;

    if (peel <= 0.001) {
      mat.opacity = baseOpacity;
      mat.transparent = baseTransparent || baseOpacity < 0.98;
      mat.depthWrite = baseDepthWrite;
    } else if (entry.stratum >= 0) {
      // Smooth ease-out surface peel: fade upper/ground strata in-situ to reveal negative strata below
      const eased = 1 - Math.pow(1 - peel, 1.45);
      const minFloor = entry.stratum > 0 ? Math.min(baseOpacity, 0.12) : Math.min(baseOpacity, 0.16);
      const nextOpacity = THREE.MathUtils.lerp(baseOpacity, minFloor, eased);
      mat.opacity = nextOpacity;
      mat.transparent = true;
      mat.depthWrite = nextOpacity >= 0.85 && baseDepthWrite;
    } else {
      // Underground negative strata become crisper as upper strata peel away
      const boostOpacity = THREE.MathUtils.lerp(baseOpacity, Math.max(baseOpacity, 0.94), peel);
      mat.opacity = boostOpacity;
      mat.transparent = boostOpacity < 0.96;
      mat.depthWrite = boostOpacity >= 0.85;
    }
    mat.needsUpdate = true;
  }

  setStratumPeel(value) {
    const numeric = Number(value);
    const peel = Number.isFinite(numeric) ? THREE.MathUtils.clamp(numeric, 0, 1) : 0;
    this.stratumPeel = peel;
    this.xrayEnabled = peel >= 0.5;

    for (const entry of this._stratumMaterials) {
      this._applyStratumPeelToEntry(entry, peel);
    }

    if (this._backdropInstance) {
      try {
        if (typeof this._backdropInstance.setStratumPeel === "function") {
          this._backdropInstance.setStratumPeel(peel);
        } else if (typeof this._backdropInstance.setXRay === "function") {
          this._backdropInstance.setXRay(this.xrayEnabled);
        }
      } catch {
        /* non-fatal plugin guard */
      }
    }
  }

  setXRay(enabled) {
    const flag = Boolean(enabled);
    this.setStratumPeel(flag ? 1.0 : 0.0);
  }

  setXrayMode(enabled) {
    this.setXRay(enabled);
  }

  setWPhase(w) {
    const numeric = Number(w);
    const clamped = Number.isFinite(numeric) ? THREE.MathUtils.clamp(numeric, -1.0, 1.0) : 0;
    this.wPhase = clamped;
    this.wSlice = clamped;
    try {
      this._backdropInstance?.setWPhase?.(clamped);
    } catch {
      /* non-fatal plugin guard */
    }
  }

  setTimeFlow(velocity, currentTime) {
    const velNum = Number(velocity);
    this.timeFlowVelocity = Number.isFinite(velNum) ? velNum : 0;
    if (currentTime !== undefined && currentTime !== null && Number.isFinite(Number(currentTime))) {
      this.currentTime = Number(currentTime);
    }
    try {
      this._backdropInstance?.setTimeFlow?.(this.timeFlowVelocity, this.currentTime);
    } catch {
      /* non-fatal plugin guard */
    }
  }

  setObserverPerspective(mode, meta = null) {
    const nextMode = typeof mode === "string" && mode.trim() ? mode.trim() : null;
    this._observerPerspective = nextMode;
    this._observerPerspectiveMeta = meta ?? null;
    try {
      this._backdropInstance?.setObserverPerspective?.(this._observerPerspective, this._observerPerspectiveMeta);
    } catch {
      /* non-fatal plugin guard */
    }
  }

  registerStratumMaterial(material, stratum = 0) {
    if (!material || this._stratumMaterialSet.has(material)) return;
    this._stratumMaterialSet.add(material);
    const baseOpacity = material.opacity !== undefined ? Number(material.opacity) : 1.0;
    const entry = {
      material,
      baseOpacity: Number.isFinite(baseOpacity) ? baseOpacity : 1.0,
      baseTransparent: Boolean(material.transparent),
      baseDepthWrite: material.depthWrite !== undefined ? Boolean(material.depthWrite) : baseOpacity >= 0.85,
      stratum: Number(stratum) || 0,
    };
    this._stratumMaterials.push(entry);
    if (this.stratumPeel > 0.001) {
      this._applyStratumPeelToEntry(entry, this.stratumPeel);
    }
  }

  /* ==================== LAYER & BACKDROP VISIBILITY API ==================== */

  setConceptualVisible(visible) {
    this._conceptualVisible = Boolean(visible);
    if (this.conceptualGroup) {
      this.conceptualGroup.visible = this._conceptualVisible;
    }
    this._labelsDirty = true;
    this._updateLabelLOD(true);
  }

  isConceptualVisible() {
    return Boolean(this._conceptualVisible);
  }

  setUnanchoredVisible(visible) {
    this._unanchoredVisible = Boolean(visible);
    if (this.unanchoredGroup) {
      this.unanchoredGroup.visible = this._unanchoredVisible;
    }
    this._labelsDirty = true;
    this._updateLabelLOD(true);
  }

  isUnanchoredVisible() {
    return Boolean(this._unanchoredVisible);
  }

  setBackdropVisible(visible) {
    this._backdropVisible = Boolean(visible);
    if (this.backdropGroup) {
      this.backdropGroup.visible = this._backdropVisible;
    }
    if (this._backdropInstance && typeof this._backdropInstance.setVisible === "function") {
      try {
        this._backdropInstance.setVisible(this._backdropVisible);
      } catch {
        /* non-fatal backdrop visibility guard */
      }
    }
    this._labelsDirty = true;
    this._updateLabelLOD(true);
  }

  isBackdropVisible() {
    return Boolean(this._backdropVisible);
  }

  setEnvelopesVisible(visible) {
    this._envelopesVisible = Boolean(visible);
    const applyToGroup = (root) => {
      if (!root) return;
      root.traverse((obj) => {
        if (
          obj.userData &&
          (obj.userData.isEnvelope ||
            obj.userData.isGlassWall ||
            obj.userData.isEnvelopeFrame ||
            obj.userData.isCutawayRoof)
        ) {
          obj.visible = this._envelopesVisible;
        }
      });
    };
    applyToGroup(this.contentGroup);
    applyToGroup(this.conceptualGroup);
    applyToGroup(this.unanchoredGroup);
    const isPlanetary = this._isPlanetaryCdlodActive();
    const planetR = isPlanetary ? this._getPlanetaryRadius() : 0;
    for (const entry of this._cutawayRoofs) {
      if (entry.mesh) {
        const suppressed = isPlanetary && entry.center && entry.center.length() < planetR * 1.45;
        entry.mesh.visible = !suppressed && this._envelopesVisible && entry.material?.opacity > 0.015;
      }
    }
    if (isPlanetary) {
      this._refreshPlanetaryProxySuppression();
    }
    this._labelsDirty = true;
  }

  isEnvelopesVisible() {
    return Boolean(this._envelopesVisible);
  }

  setLabelsVisible(visible) {
    this._labelsVisible = Boolean(visible);
    if (this.labelRenderer?.domElement) {
      this.labelRenderer.domElement.style.display = this._labelsVisible ? "" : "none";
    }
    this._labelsDirty = true;
    if (this._labelsVisible) {
      this._updateLabelLOD(true);
    }
  }

  isLabelsVisible() {
    return Boolean(this._labelsVisible);
  }

  getBackdropSurfaceHeight(x, z) {
    if (!this._backdropVisible || !this._backdropInstance) return null;
    if (typeof this._backdropInstance.getSurfaceHeightAt !== "function") return null;
    try {
      const h = this._backdropInstance.getSurfaceHeightAt(Number(x) || 0, Number(z) || 0);
      return Number.isFinite(h) ? h : null;
    } catch {
      return null;
    }
  }

  hasBackdropGroundSurface() {
    return Boolean(
      this._backdropVisible &&
        this._backdropInstance &&
        this._backdropInstance.providesGroundSurface === true
    );
  }

  /* ==================== GENERIC BACKDROP SPI ==================== */

  hasActiveBackdrop() {
    return Boolean(this._backdropInstance && (this._backdropInstance.object3D || this._backdropKey));
  }

  async setBackdrop(backdropSpec) {
    return this.syncBackdrop(backdropSpec);
  }

  async syncBackdrop(backdropSpec) {
    const key = backdropSpec && backdropSpec.renderer_url ? JSON.stringify(backdropSpec) : null;
    if (key === this._backdropKey) return;
    this._backdropKey = key;
    const token = ++this._backdropToken;

    this._disposeBackdrop();
    this._activeBackdropSpec = backdropSpec || null;
    this._configureBloomFromBackdrop(backdropSpec);
    this._refreshPlanetaryProxySuppression();
    this._labelsDirty = true;
    if (!backdropSpec || !backdropSpec.renderer_url) return;

    try {
      const mod = await this._importPluginModule(backdropSpec.renderer_url);
      if (token !== this._backdropToken) return;
      if (!mod || typeof mod.createBackdrop !== "function") return;

      const ctx = {
        THREE,
        scene: this.scene,
        camera: this.camera,
        controls: this.controls,
        renderer: this.renderer,
        mountEl: this.mountEl,
        sandboxId: this.sandboxId,
        theme: this.theme,
        getElapsed: () => this._elapsed,
        getSimulationContext: () => this.getSimulationContext(),
        setTransparentCanvas: (enabled) => this.setTransparentCanvas(enabled),
        getSceneNodes: () => this.getSceneNodes(),
      };
      const instance = await mod.createBackdrop(backdropSpec, ctx);
      if (token !== this._backdropToken) {
        instance?.dispose?.();
        return;
      }
      if (instance && instance.object3D) {
        this._backdropInstance = instance;
        this.backdropGroup.add(instance.object3D);
        this.backdropGroup.visible = this._backdropVisible;
        if (typeof instance.setVisible === "function") {
          instance.setVisible(this._backdropVisible);
        }
        if (typeof instance.setStratumPeel === "function") {
          instance.setStratumPeel(this.stratumPeel);
        } else if (typeof instance.setXRay === "function") {
          instance.setXRay(this.xrayEnabled);
        }
        if (typeof instance.setWPhase === "function") {
          instance.setWPhase(this.wPhase);
        }
        if (typeof instance.setTimeFlow === "function") {
          instance.setTimeFlow(this.timeFlowVelocity, this.currentTime);
        }
        if (typeof instance.setTheme === "function") {
          instance.setTheme(this.theme);
        }
        if (this._observerPerspective && typeof instance.setObserverPerspective === "function") {
          try {
            instance.setObserverPerspective(this._observerPerspective, this._observerPerspectiveMeta);
          } catch {
            /* non-fatal plugin guard */
          }
        }
        const bBox = new THREE.Box3().setFromObject(instance.object3D);
        if (!bBox.isEmpty()) {
          const bSphere = new THREE.Sphere();
          bBox.getBoundingSphere(bSphere);
          if (Number.isFinite(bSphere.radius) && bSphere.radius > this._contentRadius) {
            this._updateCameraScaleLimits(bSphere.radius);
          }
        }
      }
    } catch (err) {
      console.warn("[SceneEngine] Backdrop plugin failed to load:", backdropSpec.renderer_url, err);
    }
  }

  _configureBloomFromBackdrop(backdropSpec) {
    const params = backdropSpec?.params || null;
    if (params && params.bloom_strength !== undefined && params.bloom_strength !== null) {
      this._bloomStrength = Math.max(0, Math.min(2.5, Number(params.bloom_strength) || 0));
    } else if (params && params.bloom === true) {
      this._bloomStrength = 0.45;
    } else {
      this._bloomStrength = 0;
    }
    this._bloomThreshold =
      params && params.bloom_threshold !== undefined && Number.isFinite(Number(params.bloom_threshold))
        ? Math.max(0.05, Math.min(2.5, Number(params.bloom_threshold)))
        : 0.76;
    this._bloomRadius =
      params && params.bloom_radius !== undefined && Number.isFinite(Number(params.bloom_radius))
        ? Math.max(0.25, Math.min(3.0, Number(params.bloom_radius)))
        : 1.15;

    if (this._bloomStrength > 0.001 && !this._bloomFailed) {
      this._ensureBloomPipeline();
    }
  }

  _disposeBackdrop() {
    this._activeBackdropSpec = null;
    this._bloomStrength = 0;
    if (this._backdropInstance) {
      try {
        this._backdropInstance.dispose?.();
      } catch {
        /* ignore plugin dispose error */
      }
      this._backdropInstance = null;
    }
    while (this.backdropGroup.children.length > 0) {
      const child = this.backdropGroup.children[0];
      this.backdropGroup.remove(child);
      disposeObject3D(child);
    }
    this.setTransparentCanvas(false);
    if (this.renderer?.domElement) {
      this.renderer.domElement.style.pointerEvents = "";
    }
  }

  /* ==================== OFFLINE MULTI-PASS HDR OPTICAL BLOOM ==================== */

  _ensureBloomPipeline() {
    if (this._bloomReady || this._bloomFailed || !this.renderer) return;
    try {
      const isWebGL2 = Boolean(this.renderer.capabilities?.isWebGL2);
      const texType = isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
      const width = Math.max(this.mountEl?.clientWidth || 800, 1);
      const height = Math.max(this.mountEl?.clientHeight || 600, 1);
      const dpr = Math.min(this.renderer.getPixelRatio() || 1, 2);
      const fullW = Math.max(1, Math.floor(width * dpr));
      const fullH = Math.max(1, Math.floor(height * dpr));
      const halfW = Math.max(1, Math.floor(fullW * 0.5));
      const halfH = Math.max(1, Math.floor(fullH * 0.5));

      this._bloomSceneRT = new THREE.WebGLRenderTarget(fullW, fullH, {
        type: texType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
        samples: isWebGL2 ? 4 : 0,
      });

      const halfOpts = {
        type: texType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
      };
      this._bloomPingRT = new THREE.WebGLRenderTarget(halfW, halfH, halfOpts);
      this._bloomPongRT = new THREE.WebGLRenderTarget(halfW, halfH, halfOpts);

      const fullScreenVert = `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `;

      // Pass 1: Soft-knee bright pixel extraction
      this._bloomExtractMat = new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: null },
          uThreshold: { value: this._bloomThreshold },
        },
        vertexShader: fullScreenVert,
        fragmentShader: `
          uniform sampler2D tDiffuse;
          uniform float uThreshold;
          varying vec2 vUv;
          void main() {
            vec3 col = texture2D(tDiffuse, vUv).rgb;
            float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
            float knee = 0.25;
            float soft = clamp((luma - uThreshold + knee) / (2.0 * knee), 0.0, 1.0);
            float contrib = max(luma - uThreshold, 0.0) + soft * soft * knee * 0.5;
            float scale = contrib / max(luma, 0.0001);
            gl_FragColor = vec4(col * clamp(scale, 0.0, 4.0), 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });

      // Pass 2 & 3: Separable 9-tap Gaussian blur (H & V)
      this._bloomBlurMat = new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: null },
          uDirection: { value: new THREE.Vector2(1.0 / halfW, 0.0) },
        },
        vertexShader: fullScreenVert,
        fragmentShader: `
          uniform sampler2D tDiffuse;
          uniform vec2 uDirection;
          varying vec2 vUv;
          void main() {
            vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.2270270270;
            sum += texture2D(tDiffuse, vUv + uDirection * 1.3846153846).rgb * 0.3162162162;
            sum += texture2D(tDiffuse, vUv - uDirection * 1.3846153846).rgb * 0.3162162162;
            sum += texture2D(tDiffuse, vUv + uDirection * 3.2307692308).rgb * 0.0702702703;
            sum += texture2D(tDiffuse, vUv - uDirection * 3.2307692308).rgb * 0.0702702703;
            gl_FragColor = vec4(sum, 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });

      // Pass 4: Additive ACES Filmic tone-mapped composite + sRGB output transfer
      this._bloomCompositeMat = new THREE.ShaderMaterial({
        uniforms: {
          tScene: { value: null },
          tBloom: { value: null },
          uStrength: { value: this._bloomStrength },
          uExposure: { value: this.renderer.toneMappingExposure || 1.08 },
        },
        vertexShader: fullScreenVert,
        fragmentShader: `
          uniform sampler2D tScene;
          uniform sampler2D tBloom;
          uniform float uStrength;
          uniform float uExposure;
          varying vec2 vUv;

          vec3 acesFilmic(vec3 x) {
            const float a = 2.51;
            const float b = 0.03;
            const float c = 2.43;
            const float d = 0.59;
            const float e = 0.14;
            return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
          }

          vec3 linearToSrgb(vec3 c) {
            vec3 lo = c * 12.92;
            vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
            return mix(lo, hi, step(vec3(0.0031308), c));
          }

          void main() {
            vec4 sceneSample = texture2D(tScene, vUv);
            vec3 bloomCol = texture2D(tBloom, vUv).rgb;
            vec3 hdr = sceneSample.rgb + bloomCol * uStrength;
            vec3 mapped = acesFilmic(hdr * uExposure);
            gl_FragColor = vec4(linearToSrgb(mapped), 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });

      this._bloomQuadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this._bloomQuadScene = new THREE.Scene();
      this._bloomQuadMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._bloomCompositeMat);
      this._bloomQuadMesh.frustumCulled = false;
      this._bloomQuadScene.add(this._bloomQuadMesh);
      this._bloomReady = true;
    } catch (err) {
      console.warn("[SceneEngine] Bloom pipeline unavailable, falling back to direct render:", err);
      this._bloomFailed = true;
      this._disposeBloomPipeline();
    }
  }

  _resizeBloomTargets(width, height) {
    if (!this._bloomReady || !this.renderer) return;
    const dpr = Math.min(this.renderer.getPixelRatio() || 1, 2);
    const fullW = Math.max(1, Math.floor(width * dpr));
    const fullH = Math.max(1, Math.floor(height * dpr));
    const halfW = Math.max(1, Math.floor(fullW * 0.5));
    const halfH = Math.max(1, Math.floor(fullH * 0.5));
    this._bloomSceneRT?.setSize(fullW, fullH);
    this._bloomPingRT?.setSize(halfW, halfH);
    this._bloomPongRT?.setSize(halfW, halfH);
  }

  _renderFrame() {
    const useBloom =
      this._bloomReady &&
      !this._bloomFailed &&
      !this._transparentCanvas &&
      this._bloomStrength > 0.001;

    if (!useBloom) {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    try {
      const halfW = Math.max(1, this._bloomPingRT.width);
      const halfH = Math.max(1, this._bloomPingRT.height);

      // 1. Render main 3D scene into linear HDR RT
      this.renderer.setRenderTarget(this._bloomSceneRT);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);

      // 2. Bright-pass extraction -> Ping RT (half-res)
      this._bloomExtractMat.uniforms.tDiffuse.value = this._bloomSceneRT.texture;
      this._bloomExtractMat.uniforms.uThreshold.value = this._bloomThreshold;
      this._bloomQuadMesh.material = this._bloomExtractMat;
      this.renderer.setRenderTarget(this._bloomPingRT);
      this.renderer.render(this._bloomQuadScene, this._bloomQuadCam);

      // 3. Separable 9-tap Gaussian blur (2 H+V ping-pong passes for silky optical glow)
      this._bloomQuadMesh.material = this._bloomBlurMat;
      for (let pass = 0; pass < 2; pass++) {
        const spread = this._bloomRadius * (pass === 0 ? 1.0 : 1.75);
        this._bloomBlurMat.uniforms.tDiffuse.value = this._bloomPingRT.texture;
        this._bloomBlurMat.uniforms.uDirection.value.set(spread / halfW, 0.0);
        this.renderer.setRenderTarget(this._bloomPongRT);
        this.renderer.render(this._bloomQuadScene, this._bloomQuadCam);

        this._bloomBlurMat.uniforms.tDiffuse.value = this._bloomPongRT.texture;
        this._bloomBlurMat.uniforms.uDirection.value.set(0.0, spread / halfH);
        this.renderer.setRenderTarget(this._bloomPingRT);
        this.renderer.render(this._bloomQuadScene, this._bloomQuadCam);
      }

      // 4. Composite HDR scene + optical bloom with ACES Filmic tone-mapping onto screen
      this._bloomCompositeMat.uniforms.tScene.value = this._bloomSceneRT.texture;
      this._bloomCompositeMat.uniforms.tBloom.value = this._bloomPingRT.texture;
      this._bloomCompositeMat.uniforms.uStrength.value = this._bloomStrength;
      this._bloomCompositeMat.uniforms.uExposure.value = this.renderer.toneMappingExposure || 1.08;
      this._bloomQuadMesh.material = this._bloomCompositeMat;
      this.renderer.setRenderTarget(null);
      this.renderer.render(this._bloomQuadScene, this._bloomQuadCam);
    } catch (err) {
      console.warn("[SceneEngine] Bloom pass error, reverting to direct render:", err);
      this._bloomFailed = true;
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
    }
  }

  _disposeBloomPipeline() {
    this._bloomSceneRT?.dispose();
    this._bloomPingRT?.dispose();
    this._bloomPongRT?.dispose();
    this._bloomExtractMat?.dispose();
    this._bloomBlurMat?.dispose();
    this._bloomCompositeMat?.dispose();
    this._bloomQuadMesh?.geometry?.dispose();
    this._bloomSceneRT = null;
    this._bloomPingRT = null;
    this._bloomPongRT = null;
    this._bloomExtractMat = null;
    this._bloomBlurMat = null;
    this._bloomCompositeMat = null;
    this._bloomQuadMesh = null;
    this._bloomQuadScene = null;
    this._bloomQuadCam = null;
    this._bloomReady = false;
  }

  /* ==================== GENERIC ENTITY PLUGIN SPI ==================== */

  async _importPluginModule(url) {
    if (this._pluginModuleCache.has(url)) {
      return this._pluginModuleCache.get(url);
    }
    const mod = await import(url);
    this._pluginModuleCache.set(url, mod);
    return mod;
  }

  async mountEntityPlugin(node, holderGroup, stratum = 0) {
    const vb = this.resolveEffectiveVisual(node);
    const url = vb.plugin_url;
    if (!url) return false;

    node._effectiveVisual = vb;
    const visualSig = JSON.stringify(vb);

    const existing = this._activeEntityPlugins.get(node.id);
    if (existing && existing.url === url && existing.instance?.object3D) {
      if (existing.visualSig === visualSig) {
        existing.nodeRef = node;
        holderGroup.add(existing.instance.object3D);
        existing.holder = holderGroup;
        return true;
      }
      if (typeof existing.instance.onVisualChange === "function") {
        try {
          existing.instance.onVisualChange(vb, node);
          existing.visualSig = visualSig;
          existing.nodeRef = node;
          existing.instance.object3D.userData.entityId = node.id;
          existing.instance.object3D.traverse((child) => {
            if (child.isMesh && child.material) {
              const mats = Array.isArray(child.material) ? child.material : [child.material];
              for (const m of mats) this.registerStratumMaterial(m, stratum);
            }
          });
          holderGroup.add(existing.instance.object3D);
          existing.holder = holderGroup;
          return true;
        } catch (err) {
          console.warn("[SceneEngine] Plugin onVisualChange failed, remounting:", url, err);
        }
      }
    }

    if (existing) {
      try {
        existing.instance?.dispose?.();
      } catch {
        /* ignore */
      }
      this._activeEntityPlugins.delete(node.id);
    }

    try {
      const mod = await this._importPluginModule(url);
      if (!mod || typeof mod.createEntityVisual !== "function") return false;
      const ctx = {
        THREE,
        scene: this.scene,
        sandboxId: this.sandboxId,
        theme: this.theme,
        getElapsed: () => this._elapsed,
        getSimulationContext: () => this.getSimulationContext(),
      };
      const instance = await mod.createEntityVisual(node, ctx);
      if (!instance || !instance.object3D) return false;

      instance.object3D.userData.entityId = node.id;
      instance.object3D.traverse((child) => {
        if (child.isMesh && child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) this.registerStratumMaterial(m, stratum);
        }
      });

      holderGroup.add(instance.object3D);
      this._activeEntityPlugins.set(node.id, {
        url,
        visualSig,
        instance,
        nodeRef: node,
        holder: holderGroup,
      });
      return true;
    } catch (err) {
      console.warn("[SceneEngine] Entity visual plugin failed:", url, err);
      return false;
    }
  }

  pruneUnusedEntityPlugins(activeIdsSet) {
    for (const [eid, entry] of this._activeEntityPlugins.entries()) {
      if (!activeIdsSet.has(eid)) {
        try {
          entry.instance?.dispose?.();
        } catch {
          /* ignore */
        }
        this._activeEntityPlugins.delete(eid);
      }
    }
  }

  clearAllEntityPlugins() {
    for (const entry of this._activeEntityPlugins.values()) {
      try {
        entry.instance?.dispose?.();
      } catch {
        /* ignore */
      }
    }
    this._activeEntityPlugins.clear();
  }

  /* ==================== VISUAL MODE BUILDERS ==================== */

  resolveEffectiveVisual(node) {
    const base = node.visual_binding || {};
    const over = node.observed_form?.visual_override || null;
    if (!over || typeof over !== "object") {
      return {
        visual_mode: base.visual_mode || "parametric",
        shape: base.shape || "box",
        color: base.color || "#4a7c9b",
        opacity: base.opacity !== undefined ? Number(base.opacity) : 0.88,
        scale: Array.isArray(base.scale) && base.scale.length === 3 ? base.scale : [1, 1, 1],
        asset_ref: base.asset_ref || null,
        plugin_url: base.plugin_url || null,
        state_params: base.state_params || {},
      };
    }
    return {
      visual_mode: over.visual_mode || base.visual_mode || "parametric",
      shape: over.shape || base.shape || "box",
      color: over.color || base.color || "#4a7c9b",
      opacity: over.opacity !== undefined ? Number(over.opacity) : base.opacity !== undefined ? Number(base.opacity) : 0.88,
      scale: Array.isArray(over.scale) && over.scale.length === 3 ? over.scale : Array.isArray(base.scale) ? base.scale : [1, 1, 1],
      asset_ref: over.asset_ref || base.asset_ref || null,
      plugin_url: over.plugin_url || base.plugin_url || null,
      state_params: { ...(base.state_params || {}), ...(over.state_params || {}) },
    };
  }

  createParametricGeometry(shape, sizeVec) {
    const sx = Math.max(0.25, sizeVec[0]);
    const sy = Math.max(0.12, sizeVec[1]);
    const sz = Math.max(0.25, sizeVec[2]);
    const radius = Math.max(sx, sz) * 0.5;

    switch (shape) {
      case "sphere":
        return new THREE.SphereGeometry(Math.max(sx, sy, sz) * 0.5, 28, 20);
      case "cylinder":
        return new THREE.CylinderGeometry(radius, radius, sy, 28);
      case "prism":
        return new THREE.CylinderGeometry(radius, radius, sy, 3);
      case "plate":
        return new THREE.BoxGeometry(sx * 1.45, Math.max(0.08, sy * 0.14), sz * 1.45);
      case "ring": {
        const g = new THREE.TorusGeometry(radius, Math.max(0.08, radius * 0.16), 14, 40);
        g.rotateX(Math.PI / 2);
        return g;
      }
      case "octahedron":
        return new THREE.OctahedronGeometry(Math.max(sx, sy, sz) * 0.52, 0);
      case "torus":
        return new THREE.TorusGeometry(radius, Math.max(0.12, radius * 0.28), 16, 36);
      case "plane": {
        const g = new THREE.PlaneGeometry(sx * 1.6, sz * 1.6);
        g.rotateX(-Math.PI / 2);
        return g;
      }
      case "box":
      default:
        return new THREE.BoxGeometry(sx, sy, sz);
    }
  }

  buildMap2DMesh(vb, sizeVec, stratum) {
    const w = Math.max(1.2, sizeVec[0] * 1.6);
    const d = Math.max(1.2, sizeVec[2] * 1.6);
    const geo = new THREE.PlaneGeometry(w, d);
    geo.rotateX(-Math.PI / 2);

    const fallbackTex = this._createGridTexture(vb.color || "#4a7c9b");
    const mat = new THREE.MeshStandardMaterial({
      map: fallbackTex,
      roughness: 0.72,
      metalness: 0.05,
      side: THREE.DoubleSide,
      transparent: vb.opacity < 0.99,
      opacity: vb.opacity,
    });

    if (vb.asset_ref) {
      this._textureLoader.load(
        vb.asset_ref,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          mat.map = tex;
          mat.needsUpdate = true;
        },
        undefined,
        () => {
          /* keep fallback grid texture cleanly */
        }
      );
    }

    this.registerStratumMaterial(mat, stratum);
    const mesh = new THREE.Mesh(geo, mat);

    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: new THREE.Color(vb.color || "#1e6e7a"), transparent: true, opacity: 0.75 })
    );
    mesh.add(border);
    return mesh;
  }

  buildMesh3DHolder(vb, sizeVec, node, stratum) {
    const holder = new THREE.Group();
    const targetSpan = Math.max(sizeVec[0], sizeVec[1], sizeVec[2], 0.8);

    // Lightweight placeholder while glb loads
    const phGeo = new THREE.OctahedronGeometry(targetSpan * 0.38, 0);
    const phMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(vb.color || "#4a7c9b"),
      wireframe: true,
      transparent: true,
      opacity: 0.65,
    });
    const placeholder = new THREE.Mesh(phGeo, phMat);
    holder.add(placeholder);

    if (vb.asset_ref) {
      this._gltfLoader.load(
        vb.asset_ref,
        (gltf) => {
          if (!holder.parent) return;
          holder.remove(placeholder);
          disposeObject3D(placeholder);

          const model = gltf.scene;
          model.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(model);
          const dim = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(dim);
          box.getCenter(center);
          const maxDim = Math.max(dim.x, dim.y, dim.z, 0.001);
          const scaleFactor = targetSpan / maxDim;
          model.scale.setScalar(scaleFactor);

          const shape = String(vb.shape || "").toLowerCase();
          const anchorKind = String(node?.anchor_kind || node?.spatial_anchor?.kind || "").toLowerCase();
          const isSphericalOrOrbital =
            shape === "sphere" ||
            shape === "ring" ||
            shape === "torus" ||
            anchorKind === "orbital" ||
            anchorKind === "celestial" ||
            Boolean(vb.state_params?.center_y || vb.state_params?.orbital);

          if (isSphericalOrOrbital) {
            model.position.set(
              -center.x * scaleFactor,
              -center.y * scaleFactor,
              -center.z * scaleFactor
            );
          } else {
            // Horizontally centered with base resting cleanly on local y = 0
            model.position.set(
              -center.x * scaleFactor,
              -box.min.y * scaleFactor,
              -center.z * scaleFactor
            );
          }
          model.userData.entityId = node.id;

          model.traverse((child) => {
            if (child.isMesh) {
              child.castShadow = true;
              child.receiveShadow = true;
              if (child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                for (const m of mats) this.registerStratumMaterial(m, stratum);
              }
            }
          });
          holder.add(model);
        },
        undefined,
        () => {
          /* keep subtle wireframe placeholder if asset unavailable */
        }
      );
    }

    return holder;
  }

  _createGridTexture(accentHex) {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = this.theme === "dark" ? "#1a2430" : "#f0ede4";
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = accentHex || "#4a7c9b";
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 256; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, 252, 252);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /* ==================== CONTENT & OVERLAY MANAGEMENT ==================== */

  clearContent({ preservePlugins = false } = {}) {
    if (!preservePlugins) {
      this.clearAllEntityPlugins();
    } else {
      // Detach active plugin object3Ds before disposing contentGroup so they survive intact
      for (const entry of this._activeEntityPlugins.values()) {
        if (entry.instance?.object3D?.parent) {
          entry.instance.object3D.parent.remove(entry.instance.object3D);
        }
      }
    }

    for (const rootGroup of [this.contentGroup, this.conceptualGroup, this.unanchoredGroup]) {
      if (!rootGroup) continue;
      while (rootGroup.children.length > 0) {
        const child = rootGroup.children[0];
        rootGroup.remove(child);
        disposeObject3D(child);
      }
    }

    this._pickables = [];
    this._entityGroups.clear();
    this._entityWorldPos.clear();
    this._labelEntries = [];
    this._labelsDirty = true;
    this._stratumMaterials = [];
    this._stratumMaterialSet = new WeakSet();
    this._cutawayRoofs = [];
    this._zoomTargets = [];
    this._pulseUpdaters = [];
  }

  clearOverlay() {
    while (this.overlayGroup.children.length > 0) {
      const child = this.overlayGroup.children[0];
      this.removeLabelsForObject(child);
      this.unregisterOverlayPickablesIn(child);
      this.overlayGroup.remove(child);
      disposeObject3D(child);
    }
    this._overlayPickables = [];
    this._labelsDirty = true;
  }

  registerOverlayPickable(object3D, meta = {}) {
    if (!object3D) return;
    this._overlayPickables = this._overlayPickables.filter((e) => e.object3D !== object3D);
    this._overlayPickables.push({ object3D, ...meta });
  }

  unregisterOverlayPickable(object3D) {
    if (!object3D) return;
    this._overlayPickables = this._overlayPickables.filter((e) => e.object3D !== object3D);
  }

  unregisterOverlayPickablesIn(rootObj) {
    if (!rootObj || this._overlayPickables.length === 0) return;
    const nodes = new Set();
    rootObj.traverse((o) => nodes.add(o));
    this._overlayPickables = this._overlayPickables.filter((e) => !nodes.has(e.object3D));
  }

  removeLabelsForObject(rootObj) {
    if (!rootObj || this._labelEntries.length === 0) return;
    const labelObjs = new Set();
    rootObj.traverse((o) => {
      if (o.isCSS2DObject) labelObjs.add(o);
    });
    if (labelObjs.size === 0) return;
    this._labelEntries = this._labelEntries.filter((entry) => {
      if (labelObjs.has(entry.obj)) {
        if (entry.element && entry.element.parentNode) {
          entry.element.parentNode.removeChild(entry.element);
        }
        return false;
      }
      return true;
    });
    this._labelsDirty = true;
  }

  registerEntityGroup(entityId, group, { isContainer = false, nodeData = null, worldPos = null } = {}) {
    group.userData.entityId = entityId;
    group.userData.isContainer = isContainer;
    group.userData.nodeData = nodeData;
    this._entityGroups.set(entityId, group);
    this._pickables.push(group);
    if (worldPos) {
      this._entityWorldPos.set(entityId, worldPos.clone());
    } else {
      this._entityWorldPos.set(entityId, group.position.clone());
    }
    this._applyPlanetaryProxySuppression(group, {
      nodeData,
      worldPos: this._entityWorldPos.get(entityId) || group.position,
    });
  }

  getEntityPosition(entityId) {
    return this._entityWorldPos.get(entityId) || null;
  }

  addPulseUpdater(fn) {
    if (typeof fn !== "function") return null;
    this._pulseUpdaters.push(fn);
    return fn;
  }

  removePulseUpdater(fn) {
    if (!fn) return;
    this._pulseUpdaters = this._pulseUpdaters.filter((f) => f !== fn);
  }

  addLabel(
    parentObj,
    text,
    {
      subText = "",
      title = "",
      priority = 10,
      entityId = null,
      labelTier = "standard",
      cssClasses = [],
      offsetY = 0.85,
      onClick = null,
      onDblClick = null,
    } = {}
  ) {
    const el = document.createElement("div");
    const tierClass = labelTier ? `tier-${labelTier}` : "tier-standard";
    el.className = ["scene-label", tierClass, ...cssClasses].join(" ");
    if (entityId && entityId === this.selectedEntityId) {
      el.classList.add("is-selected");
    }
    if (title) {
      el.title = title;
    }
    el.textContent = text;
    if (subText) {
      const span = document.createElement("span");
      span.className = "label-sub";
      span.textContent = subText;
      el.appendChild(span);
    }

    const labelObj = new CSS2DObject(el);
    labelObj.position.set(0, offsetY, 0);
    parentObj.add(labelObj);

    const entry = {
      obj: labelObj,
      element: el,
      priority,
      entityId,
      labelTier: labelTier || "standard",
      isHovered: false,
      isGhost: cssClasses.includes("is-ghost"),
      measuredW: 0,
      measuredH: 0,
      wasVisible: false,
      lastDy: 0,
      sortKey: `${entityId || text}#${++this._labelSeq}`,
    };

    // Hover ONLY raises visual z-index & highlight — NEVER changes layout slot or triggers reflow!
    el.addEventListener("mouseenter", () => {
      entry.isHovered = true;
      el.classList.add("is-hovered");
      el.style.zIndex = "150";
    });
    el.addEventListener("mouseleave", () => {
      entry.isHovered = false;
      el.classList.remove("is-hovered");
      el.style.zIndex = "";
    });

    if (onClick) {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick();
      });
    }
    if (onDblClick) {
      el.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        onDblClick();
      });
    }

    this._labelEntries.push(entry);
    this._labelsDirty = true;
    return labelObj;
  }

  setSelectedEntity(entityId) {
    this.selectedEntityId = entityId || null;
    for (const entry of this._labelEntries) {
      if (!entry.element) continue;
      entry.element.classList.toggle("is-selected", Boolean(entityId && entry.entityId === entityId));
    }

    const group = entityId ? this._entityGroups.get(entityId) : null;
    if (group) {
      const box = new THREE.Box3().setFromObject(group);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const footprint = Math.hypot(size.x, size.z);
      const radius = Math.min(1.6, Math.max(0.02, footprint > 0.001 ? footprint * 0.48 : 0.45));
      const ringLift = Math.min(0.03, Math.max(0.0015, size.y * 0.03));
      this.selectionRing.position.set(center.x, box.min.y + ringLift, center.z);
      this.selectionRing.scale.set(radius, 1, radius);
      this.selectionRing.visible = true;
    } else {
      this.selectionRing.visible = false;
    }
    this._labelsDirty = true;
    this._updateLabelLOD(true);
  }

  /* ==================== TRANSITION ANIMATIONS ==================== */

  queueTransitionAnimation({ entityId, kind, fromPos, toPos, duration = 0.55 }) {
    const group = this._entityGroups.get(entityId);
    if (!group) return;
    const start = fromPos.clone();
    const end = toPos.clone();

    if (kind === "ENTER") {
      group.scale.setScalar(0.18);
    } else if (kind === "SLIDE" || kind === "JUMP") {
      group.position.copy(start);
    }

    this._animations.push({
      entityId,
      group,
      kind,
      start,
      end,
      elapsed: 0,
      duration,
    });
  }

  /* ==================== CAMERA FRAMING ==================== */

  fitCameraToContent(immediate = false) {
    const box = new THREE.Box3();
    let hasBounds = false;

    const expandIfVisible = (grp) => {
      if (!grp || !grp.visible || grp.children.length === 0) return;
      const tmp = new THREE.Box3().setFromObject(grp);
      if (!tmp.isEmpty()) {
        box.union(tmp);
        hasBounds = true;
      }
    };
    expandIfVisible(this.contentGroup);
    if (!hasBounds) {
      expandIfVisible(this.conceptualGroup);
      expandIfVisible(this.unanchoredGroup);
    }
    if (!hasBounds) {
      expandIfVisible(this.backdropGroup);
    }

    const center = new THREE.Vector3(0, 1, 0);
    let radius = 10;
    if (hasBounds) {
      const sphere = new THREE.Sphere();
      box.getBoundingSphere(sphere);
      if (Number.isFinite(sphere.radius) && sphere.radius > 0.2) {
        center.copy(sphere.center);
        radius = Math.min(Math.max(sphere.radius, 3.2), 140);
      }
    }
    this._contentRadius = radius;
    this._updateCameraScaleLimits(radius);

    const dist = radius * 2.15;
    const goalPos = new THREE.Vector3(
      center.x + dist * 0.62,
      center.y + dist * 0.52,
      center.z + dist * 0.72
    );

    if (immediate) {
      this.camera.position.copy(goalPos);
      this.controls.target.copy(center);
      this.controls.update();
      this._updateDynamicClipPlanes(true);
      this._cameraAnim = null;
    } else {
      this._animateCamera(goalPos, center, 0.55);
    }
  }

  focusEntity(entityId) {
    const group = this._entityGroups.get(entityId);
    if (!group) return false;
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    if (!box.isEmpty()) {
      box.getCenter(center);
      box.getSize(size);
    } else {
      const fallbackPos = this._entityWorldPos.get(entityId) || group.position;
      center.copy(fallbackPos);
      size.set(0, 0, 0);
    }

    const nodeData = group.userData?.nodeData || null;
    const rawScaleSpan = nodeData?.attrs?.scale_span ?? nodeData?.attributes?.scale_span ?? nodeData?.scale_span;
    const attrSpan =
      rawScaleSpan !== undefined && rawScaleSpan !== null && Number.isFinite(Number(rawScaleSpan)) && Number(rawScaleSpan) > 0
        ? Number(rawScaleSpan)
        : null;
    const boxSpan = size.length();
    const effectiveSpan =
      attrSpan !== null
        ? THREE.MathUtils.clamp(attrSpan, 0.015, Math.max(this._contentRadius * 2, 120))
        : boxSpan > 0.001
        ? boxSpan
        : 1.0;

    this._updateCameraScaleLimits(Math.max(this._contentRadius, effectiveSpan), effectiveSpan);

    const minFocusDist = Math.max(this.controls.minDistance * 1.6, 0.02);
    const maxFocusDist = Math.max(36, this._contentRadius * 2.4);
    const targetDist = THREE.MathUtils.clamp(effectiveSpan * 2.3, minFocusDist, maxFocusDist);

    const isPlanetary = this._isPlanetaryCdlodActive();
    const planetR = isPlanetary ? this._getPlanetaryRadius() : 0;
    const offset = this.camera.position.clone().sub(this.controls.target);
    if (offset.lengthSq() < 1e-6) offset.set(0.65, 0.55, 0.72);
    offset.normalize();

    if (isPlanetary && center.length() > planetR * 0.72) {
      // Gentle local-horizon framing: keep camera gracefully above the curved surface tangent
      const localUp = center.clone().normalize();
      const tangent = offset.clone().addScaledVector(localUp, -offset.dot(localUp));
      if (tangent.lengthSq() < 1e-5) {
        const refAxis = Math.abs(localUp.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        tangent.crossVectors(refAxis, localUp);
      }
      tangent.normalize();
      // Tilt ~34-44 deg above local horizon so the planetary limb stays in view
      const tiltAlpha = THREE.MathUtils.clamp(0.56 + (targetDist < planetR * 0.2 ? 0.08 : 0.0), 0.52, 0.68);
      const horizAlpha = Math.sqrt(Math.max(0.01, 1 - tiltAlpha * tiltAlpha));
      offset.copy(localUp).multiplyScalar(tiltAlpha).addScaledVector(tangent, horizAlpha).normalize();
    } else if (offset.y < 0.22 && targetDist < 2.5) {
      offset.y = 0.38;
      offset.normalize();
    }
    offset.multiplyScalar(targetDist);

    const goalPos = center.clone().add(offset);
    if (isPlanetary && goalPos.length() < planetR + Math.max(planetR * 0.024, 0.22)) {
      goalPos.normalize().multiplyScalar(planetR + Math.max(planetR * 0.024, 0.22));
    }

    const curDist = this.camera.position.distanceTo(center);
    const logJump = Math.abs(Math.log10(Math.max(curDist, 0.01) / Math.max(targetDist, 0.01)));
    const duration = THREE.MathUtils.clamp(0.62 + logJump * 0.24, 0.62, 1.25);

    this._zoomVelocity = 0;
    this._animateCamera(goalPos, center, duration, "quintInOut");
    return true;
  }

  setInputLocked(locked) {
    this._inputLocked = Boolean(locked);
    if (this.controls) {
      this.controls.enabled = !this._inputLocked;
    }
    if (this._inputLocked) {
      this._zoomVelocity = 0;
      this._scrollIntentAccum = 0;
      this._lastWheelDir = 0;
    }
  }

  stopCameraMotion() {
    this._zoomVelocity = 0;
    this._scrollIntentAccum = 0;
    this._lastWheelDir = 0;
    this._cameraAnim = null;
  }

  getActiveBackdropSpec() {
    return this._activeBackdropSpec || null;
  }

  getContentRadius() {
    return Number.isFinite(this._contentRadius) && this._contentRadius > 0 ? this._contentRadius : 10;
  }

  getCameraState() {
    const forward = new THREE.Vector3();
    if (this.camera) this.camera.getWorldDirection(forward);
    return {
      position: this.camera.position.clone(),
      target: this.controls.target.clone(),
      distance: this.camera.position.distanceTo(this.controls.target),
      originDistance: this.camera.position.length(),
      forward,
    };
  }

  getEntityWorldPosition(entityId) {
    const grp = this._entityGroups.get(entityId);
    if (grp) {
      grp.updateMatrixWorld(true);
      return grp.getWorldPosition(new THREE.Vector3());
    }
    const cached = this._entityWorldPos.get(entityId);
    return cached ? cached.clone() : null;
  }

  _evalCameraEase(u, easing = "quintInOut") {
    const t = Math.max(0, Math.min(1, u));
    if (easing === "quintInOut") return t * t * t * (t * (t * 6 - 15) + 10);
    if (easing === "cubicIn") return t * t * t;
    if (easing === "quadIn") return t * t;
    if (easing === "quintOut") return 1 - Math.pow(1 - t, 5);
    if (easing === "expoOut") return t >= 1 ? 1 : 1 - Math.pow(2, -9 * t);
    if (easing === "cubicInOut") return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    return 1 - Math.pow(1 - t, 3);
  }

  _getPlanetaryHeightScale() {
    const p = this._activeBackdropSpec?.params;
    const raw = Number(p?.displacement_scale ?? p?.height_scale ?? p?.max_height ?? 0.35);
    const planetR = this._getPlanetaryRadius();
    return Number.isFinite(raw) && raw > 0 ? THREE.MathUtils.clamp(raw, 0.04, planetR * 0.16) : planetR * 0.035;
  }

  flyCameraTo(position, target, duration = 0.95, easing = "quintInOut") {
    const toVec = (v, fallback) => {
      if (v && v.isVector3) return v.clone();
      if (Array.isArray(v) && v.length >= 3) {
        return new THREE.Vector3(Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0);
      }
      return fallback.clone();
    };
    const goalPos = toVec(position, this.camera.position);
    const goalTarget = toVec(target, this.controls.target);
    const flightDist = goalPos.distanceTo(goalTarget);
    if (Number.isFinite(flightDist) && flightDist > 0.001) {
      this._updateCameraScaleLimits(Math.max(this._contentRadius, flightDist * 0.5), flightDist * 0.35);
    }
    this._zoomVelocity = 0;
    if (duration <= 0) {
      this.camera.position.copy(goalPos);
      this.controls.target.copy(goalTarget);
      this.controls.update();
      this._updateDynamicClipPlanes(true);
      this._cameraAnim = null;
      this._labelsDirty = true;
      return;
    }
    this._animateCamera(goalPos, goalTarget, duration, easing);
  }

  _animateCamera(goalPos, goalTarget, duration = 0.72, easing = "quintInOut") {
    const startPos = this.camera.position.clone();
    const startTarget = this.controls.target.clone();
    let planetaryArc = null;

    if (this._isPlanetaryCdlodActive()) {
      const planetR = this._getPlanetaryRadius();
      const heightScale = this._getPlanetaryHeightScale();
      const minClearRadius = planetR + Math.max(heightScale * 0.95, planetR * 0.022);
      const startR = startPos.length();
      const goalR = goalPos.length();

      if (startR > planetR * 0.75 && goalR > planetR * 0.75) {
        const startDir = startPos.clone().divideScalar(Math.max(1e-5, startR));
        const goalDir = goalPos.clone().divideScalar(Math.max(1e-5, goalR));
        const cosAngle = THREE.MathUtils.clamp(startDir.dot(goalDir), -1, 1);
        const arcAngle = Math.acos(cosAngle);

        // Build spherical rotation axis for smooth great-circle flight over distant regions
        let rotAxis = new THREE.Vector3().crossVectors(startDir, goalDir);
        if (rotAxis.lengthSq() < 1e-8) {
          const ref = Math.abs(startDir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
          rotAxis.crossVectors(startDir, ref);
        }
        rotAxis.normalize();

        // Subtle altitude lift scales with angular distance so cross-continent arcs clear the crust gracefully
        const rawLift = arcAngle > 0.10 ? Math.sin(Math.min(Math.PI, arcAngle) * 0.5) * planetR * 0.42 : 0;
        const arcLift = THREE.MathUtils.clamp(rawLift, 0, planetR * 0.92);

        // Optional spherical glide for surface targets far apart on the sphere
        let targetArc = null;
        const stR = startTarget.length();
        const gtR = goalTarget.length();
        if (stR > planetR * 0.65 && gtR > planetR * 0.65 && stR < planetR * 1.45 && gtR < planetR * 1.45) {
          const stDir = startTarget.clone().divideScalar(stR);
          const gtDir = goalTarget.clone().divideScalar(gtR);
          const tAngle = Math.acos(THREE.MathUtils.clamp(stDir.dot(gtDir), -1, 1));
          if (tAngle > 0.16) {
            let tAxis = new THREE.Vector3().crossVectors(stDir, gtDir);
            if (tAxis.lengthSq() < 1e-8) tAxis.copy(rotAxis);
            tAxis.normalize();
            targetArc = { stDir, stR, gtR, tAngle, tAxis };
          }
        }

        planetaryArc = {
          useSpherical: arcAngle > 0.10,
          startDir,
          startR,
          goalR,
          arcAngle,
          rotAxis,
          arcLift,
          minClearRadius,
          targetArc,
        };
      }
    }

    this._cameraAnim = {
      startPos,
      goalPos: goalPos.clone(),
      startTarget,
      goalTarget: goalTarget.clone(),
      startTs: performance.now(),
      elapsed: 0,
      duration,
      easing,
      planetaryArc,
    };
  }

  /* ==================== ANTI-OVERLAP CSS2D LOD LABELS ==================== */

  refreshLabelsNow() {
    this._labelsDirty = true;
    this.labelRenderer.render(this.scene, this.camera);
    this._updateLabelLOD(true);
  }

  _isOccludedBySphere(camPos, targetPos, sphereCenter, sphereRadius) {
    const dx = targetPos.x - camPos.x;
    const dy = targetPos.y - camPos.y;
    const dz = targetPos.z - camPos.z;
    const segLen = Math.hypot(dx, dy, dz);
    if (segLen < 0.001) return false;

    const invLen = 1 / segLen;
    const dirX = dx * invLen;
    const dirY = dy * invLen;
    const dirZ = dz * invLen;

    const ocX = camPos.x - sphereCenter.x;
    const ocY = camPos.y - sphereCenter.y;
    const ocZ = camPos.z - sphereCenter.z;

    const effR = sphereRadius * 0.995;
    const b = ocX * dirX + ocY * dirY + ocZ * dirZ;
    const c = ocX * ocX + ocY * ocY + ocZ * ocZ - effR * effR;
    const disc = b * b - c;
    if (disc <= 0) return false;

    const tHit = -b - Math.sqrt(disc);
    return tHit > 0.05 && tHit < segLen - 0.05;
  }

  _updateLabelLOD(force = false) {
    if (!this._labelsVisible || this._labelEntries.length === 0) return;

    const camPos = this.camera.position;
    const curTargetDist = this.controls ? camPos.distanceTo(this.controls.target) : 1.0;
    const posEps = Math.min(0.004, Math.max(0.0004, curTargetDist * 0.015));
    const camMoved =
      camPos.distanceTo(this._lastLodCamPos) > posEps ||
      this.camera.quaternion.angleTo(this._lastLodCamQuat) > 0.004;

    if (!force && !this._labelsDirty && !camMoved) {
      return;
    }
    this._lastLodCamPos.copy(camPos);
    this._lastLodCamQuat.copy(this.camera.quaternion);
    this._labelsDirty = false;

    const width = this.mountEl.clientWidth || 1;
    const height = this.mountEl.clientHeight || 1;
    const safeTop = this.cinemaMode ? 24 : 112;
    const safeBottom = this.cinemaMode ? 24 : this._hasPresetsBar ? 128 : 84;
    const safeEdge = 16;
    const worldPos = new THREE.Vector3();
    const projected = new THREE.Vector3();

    // Generic ray-sphere & planetary horizon label occlusion (driven purely by backdrop_spec.params)
    const isPlanetary = this._isPlanetaryCdlodActive();
    const planetR = isPlanetary ? this._getPlanetaryRadius() : 0;
    const camLen = isPlanetary ? camPos.length() : 0;
    const camAlt = isPlanetary ? camLen - planetR : Infinity;
    const invCamLen = isPlanetary && camLen > 1e-5 ? 1 / camLen : 0;
    const camDirX = camPos.x * invCamLen;
    const camDirY = camPos.y * invCamLen;
    const camDirZ = camPos.z * invCamLen;
    const exactHorizonCos = isPlanetary ? planetR / Math.max(camLen, planetR * 1.002) : -2.0;
    const horizonCos = isPlanetary
      ? Math.min(0.985, exactHorizonCos + (camAlt > planetR * 0.12 ? 0.015 : -0.005))
      : -2.0;

    const explicitOccludeR = Number(this._activeBackdropSpec?.params?.occlude_sphere_radius) || 0;
    const occludeR = explicitOccludeR > 0 ? explicitOccludeR : isPlanetary ? planetR : 0;
    const rawCenter = this._activeBackdropSpec?.params?.occlude_sphere_center;
    const occludeCenter =
      occludeR > 0
        ? Array.isArray(rawCenter) && rawCenter.length >= 3
          ? new THREE.Vector3(Number(rawCenter[0]) || 0, Number(rawCenter[1]) || 0, Number(rawCenter[2]) || 0)
          : new THREE.Vector3(0, 0, 0)
        : null;

    const hideEntry = (entry) => {
      entry.obj.visible = false;
      entry.element.classList.add("is-lod-hidden");
      entry.wasVisible = false;
    };

    const candidates = [];
    for (const entry of this._labelEntries) {
      if (!entry.obj || !entry.element) continue;
      const el = entry.element;
      if (!this._isObjectVisibleInHierarchy(entry.obj.parent || entry.obj)) {
        hideEntry(entry);
        continue;
      }

      // Measure & cache rendered DOM box once while mounted (never shrink back to an estimate)
      if (entry.measuredW <= 0 && el.offsetWidth > 0) {
        entry.measuredW = el.offsetWidth;
        entry.measuredH = el.offsetHeight || 22;
      }

      entry.obj.getWorldPosition(worldPos);

      if (isPlanetary) {
        const pLen = worldPos.length();
        // Hide planet-core labels and far outer-cosmos labels when diving close to the planet
        if (camAlt < planetR * 0.9 && (pLen < planetR * 0.85 || pLen > planetR * 1.45)) {
          hideEntry(entry);
          continue;
        }
        // Spherical horizon occlusion test for near-surface labels on the far side of the planet
        if (pLen >= planetR * 0.85 && pLen < planetR * 1.45) {
          const dotNorm = (worldPos.x * camDirX + worldPos.y * camDirY + worldPos.z * camDirZ) / pLen;
          if (dotNorm < horizonCos) {
            hideEntry(entry);
            continue;
          }
        }
      }

      // Hide labels sitting behind an opaque planetary globe sphere
      if (occludeCenter && this._isOccludedBySphere(camPos, worldPos, occludeCenter, occludeR)) {
        hideEntry(entry);
        continue;
      }

      projected.copy(worldPos).project(this.camera);

      // Behind camera or outside frustum
      if (projected.z > 1 || projected.z < -1 || Math.abs(projected.x) > 1.02 || Math.abs(projected.y) > 1.02) {
        hideEntry(entry);
        continue;
      }

      const sx = (projected.x * 0.5 + 0.5) * width;
      const sy = (-projected.y * 0.5 + 0.5) * height;
      const dist = camPos.distanceTo(worldPos);
      const isSelected = Boolean(this.selectedEntityId && entry.entityId === this.selectedEntityId);
      const isHovered = Boolean(entry.isHovered || (this.hoveredEntityId && entry.entityId === this.hoveredEntityId));
      const tier = entry.labelTier || "standard";

      // Low-altitude distance culling: keep close-up shots focused on nearby landmarks only
      if (isPlanetary && camAlt < planetR * 0.35 && !isSelected && !isHovered) {
        const maxLowAltDist = Math.max(0.35, camAlt * 4.2);
        if (dist > maxLowAltDist) {
          hideEntry(entry);
          continue;
        }
      }

      // Strict HUD safe-zone margin: ZERO collisions with top HUD, bottom timeline, or viewport edges
      if (sx < safeEdge || sx > width - safeEdge || sy < safeTop || sy > height - safeBottom) {
        hideEntry(entry);
        continue;
      }

      // Altitude-tiered label gating + typographic distance gating
      if (!isSelected && !isHovered) {
        if (isPlanetary) {
          const isRegion = el.classList.contains("label-region");
          const isLandmark = el.classList.contains("label-landmark");
          const isCityMajor = el.classList.contains("label-city-major");
          const isCityMinor = el.classList.contains("label-city-minor");
          if (camAlt >= planetR * 0.65) {
            // High orbit: only cosmic/major/continent/landmark anchors
            if (
              tier !== "cosmic" &&
              tier !== "major" &&
              !isRegion &&
              !isLandmark
            ) {
              hideEntry(entry);
              continue;
            }
          } else if (camAlt >= planetR * 0.14) {
            // Mid-altitude: provinces, landmarks, major cities/capitals
            if (tier === "minor" || tier === "fractal" || isCityMinor) {
              hideEntry(entry);
              continue;
            }
          }
          // Low-altitude (< 0.14 * R): towns & districts allowed within maxLowAltDist
          if (isCityMajor && dist > planetR * 4.4) {
            hideEntry(entry);
            continue;
          }
          if (isCityMinor && dist > planetR * 2.5) {
            hideEntry(entry);
            continue;
          }
        }
        if (tier === "fractal" && dist > 8.5) {
          hideEntry(entry);
          continue;
        }
        if (tier === "minor" && dist > 15.0) {
          hideEntry(entry);
          continue;
        }
        if (tier === "constellation" && dist > 64.0) {
          hideEntry(entry);
          continue;
        }
      }

      let tierBoost = 0;
      if (tier === "cosmic") tierBoost = 620;
      else if (tier === "major") tierBoost = 280;
      else if (tier === "constellation") tierBoost = 40;
      else if (tier === "minor") tierBoost = -40;
      else if (tier === "fractal") tierBoost = -80;

      const priorityBoost =
        isSelected
          ? 2400
          : isHovered
          ? 1800
          : entry.isGhost
          ? entry.priority * 6
          : entry.priority * 12 + tierBoost;
      const hysteresis = entry.wasVisible ? 18 : 0;
      const score = priorityBoost + hysteresis - dist * 0.25;

      candidates.push({ entry, sx, sy, dist, isSelected, isHovered, tier, score });
    }

    // Deterministic tie-breaker prevents equal-priority labels from swapping order
    candidates.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 0.01) return b.score - a.score;
      return a.entry.sortKey.localeCompare(b.entry.sortKey);
    });

    const occupied = [];
    const maxLabels = 18;
    const maxFractalLabels = 6;
    const padX = 10;
    const padY = 6;
    const baseOffsets = [0, -26, 26, -52, 52];
    const ghostOffsets = [0, -26, 26];
    let shown = 0;
    let shownFractal = 0;

    for (const c of candidates) {
      const el = c.entry.element;
      const textLen = el.textContent?.length || 6;
      const estW = c.entry.measuredW > 0 ? c.entry.measuredW : Math.max(58, textLen * 7.8 + 24);
      const estH = c.entry.measuredH > 0 ? c.entry.measuredH : 24;

      if (!c.isSelected && !c.isHovered) {
        const distCap = c.tier === "cosmic" ? 220 : c.tier === "major" ? 140 : 88;
        if (shown >= maxLabels || (c.dist > distCap && c.entry.priority < 18)) {
          hideEntry(c.entry);
          continue;
        }
        if (c.tier === "fractal" && shownFractal >= maxFractalLabels) {
          hideEntry(c.entry);
          continue;
        }
      }

      const pool = c.isSelected || c.isHovered ? [0] : c.entry.isGhost ? ghostOffsets : baseOffsets;
      // Keep previously visible label in its existing vertical slot first (zero hop!)
      const allowedOffsets =
        c.entry.wasVisible && pool.includes(c.entry.lastDy)
          ? [c.entry.lastDy, ...pool.filter((d) => d !== c.entry.lastDy)]
          : pool;

      let chosenBox = null;
      let chosenDy = 0;

      for (const dy of allowedOffsets) {
        const cy = c.sy + dy;
        const candidateBox = {
          x1: c.sx - estW * 0.5 - padX,
          y1: cy - estH * 0.5 - padY,
          x2: c.sx + estW * 0.5 + padX,
          y2: cy + estH * 0.5 + padY,
        };
        if (
          candidateBox.y1 < safeTop - 4 ||
          candidateBox.y2 > height - safeBottom + 4 ||
          candidateBox.x1 < safeEdge - 4 ||
          candidateBox.x2 > width - safeEdge + 4
        ) {
          continue;
        }
        const hits =
          !c.isSelected &&
          !c.isHovered &&
          occupied.some(
            (o) =>
              !(
                candidateBox.x2 < o.x1 ||
                candidateBox.x1 > o.x2 ||
                candidateBox.y2 < o.y1 ||
                candidateBox.y1 > o.y2
              )
          );
        if (!hits) {
          chosenBox = candidateBox;
          chosenDy = dy;
          break;
        }
      }

      if (!chosenBox) {
        hideEntry(c.entry);
      } else {
        c.entry.obj.visible = true;
        el.classList.remove("is-lod-hidden");
        if (c.entry.lastDy !== chosenDy || !c.entry.wasVisible) {
          el.style.marginTop = chosenDy !== 0 ? `${chosenDy}px` : "0px";
        }
        el.style.opacity = c.isSelected || c.isHovered ? "1" : c.dist > 55 ? "0.78" : "0.96";
        c.entry.wasVisible = true;
        c.entry.lastDy = chosenDy;
        occupied.push(chosenBox);
        shown += 1;
        if (c.tier === "fractal") shownFractal += 1;
      }
    }
  }

  _applySmoothZoom(dt) {
    if (Math.abs(this._zoomVelocity) < 0.0005) {
      this._zoomVelocity = 0;
      return;
    }

    this._zoomVec.copy(this.camera.position).sub(this.controls.target);
    const curDist = this._zoomVec.length();
    if (curDist < 0.0005) {
      this._zoomVelocity = 0;
      return;
    }

    // Scale-adaptive zoom gain & damping: brisk across macro spans, silky & precise at micro close-ups
    const scaleAlpha = THREE.MathUtils.clamp((Math.log10(Math.max(curDist, 0.005)) + 2.0) / 3.2, 0, 1);
    const zoomGain = THREE.MathUtils.lerp(0.95, 1.38, scaleAlpha);
    const dampingRate = THREE.MathUtils.lerp(13.0, 10.2, scaleAlpha);

    const factor = Math.exp(this._zoomVelocity * dt * zoomGain);
    let minAllowed = this.controls.minDistance;
    const activeProvider = String(this._activeBackdropSpec?.provider_id || "").toLowerCase();
    if (activeProvider === "textured_globe" && this.controls.target.lengthSq() < 4.0) {
      const globeR = Number(this._activeBackdropSpec?.params?.radius);
      if (Number.isFinite(globeR) && globeR > 1.0) {
        minAllowed = Math.max(minAllowed, globeR * 1.08);
      }
    } else if (activeProvider === "planetary_cdlod") {
      if (this.controls.target.lengthSq() < 4.0) {
        const planetR = Number(this._activeBackdropSpec?.params?.radius);
        if (Number.isFinite(planetR) && planetR > 1.0) {
          minAllowed = Math.max(minAllowed, planetR + 0.08);
        }
      } else {
        minAllowed = Math.min(minAllowed, 0.08);
      }
    }
    const nextDist = THREE.MathUtils.clamp(curDist * factor, minAllowed, this.controls.maxDistance);

    this._zoomVec.multiplyScalar(nextDist / curDist);
    if (
      factor < 0.999 &&
      activeProvider === "planetary_cdlod" &&
      this.controls.target.lengthSq() >= 4.0
    ) {
      const planetR = this._getPlanetaryRadius();
      if (nextDist < planetR * 0.22 && nextDist > minAllowed * 1.05) {
        const localUp = this._entityPosScratch.copy(this.controls.target).normalize();
        const dir = this._zoomVec.clone().normalize();
        const upDot = dir.dot(localUp);
        if (upDot > 0.80) {
          const tangent = dir.clone().addScaledVector(localUp, -upDot);
          if (tangent.lengthSq() > 1e-5) {
            tangent.normalize();
            const tiltBlend = Math.min(0.06, (1 - factor) * 0.28);
            const targetDot = THREE.MathUtils.lerp(upDot, 0.72, tiltBlend);
            const horiz = Math.sqrt(Math.max(0.01, 1 - targetDot * targetDot));
            dir.copy(localUp).multiplyScalar(targetDot).addScaledVector(tangent, horiz).normalize();
            this._zoomVec.copy(dir).multiplyScalar(nextDist);
          }
        }
      }
    }
    this.camera.position.copy(this.controls.target).add(this._zoomVec);

    // Subtle zoom-toward-cursor pull along the target plane (local radial tangent on curved planets)
    if (factor < 0.999 && nextDist > minAllowed * 1.15 && this._hasZoomCursor) {
      if (activeProvider === "planetary_cdlod" && this.controls.target.lengthSq() >= 4.0) {
        const normal = this._entityPosScratch.copy(this.controls.target).normalize();
        this._zoomPlane.setFromNormalAndCoplanarPoint(normal, this.controls.target);
      } else {
        this._zoomPlane.set(new THREE.Vector3(0, 1, 0), -this.controls.target.y);
      }
      this._raycaster.setFromCamera(this._zoomCursorNdc, this.camera);
      if (this._raycaster.ray.intersectPlane(this._zoomPlane, this._zoomRayHit)) {
        const pullDist = this._zoomRayHit.distanceTo(this.controls.target);
        const minPull = Math.max(0.001, curDist * 0.01);
        if (Number.isFinite(pullDist) && pullDist > minPull && pullDist < curDist * 2.4) {
          const pullStrength = Math.min(0.14, (1 - factor) * 0.22);
          this._zoomPullDelta.copy(this._zoomRayHit).sub(this.controls.target).multiplyScalar(pullStrength);
          this.controls.target.add(this._zoomPullDelta);
          this.camera.position.add(this._zoomPullDelta);
        }
      }
    }

    // Exponential velocity damping (snappier at micro scale to prevent overshoot)
    this._zoomVelocity *= Math.exp(-dampingRate * dt);
    if (Math.abs(this._zoomVelocity) < 0.0005) {
      this._zoomVelocity = 0;
    }
  }

  _updatePlanetarySpaceBackground() {
    if (this._transparentCanvas || !this.scene || !this.renderer) return;
    const activeProvider = String(this._activeBackdropSpec?.provider_id || "").toLowerCase();
    if (
      activeProvider === "planetary_cdlod" &&
      this.contentGroup &&
      this.contentGroup.children.length !== this._lastPlanetaryContentCount
    ) {
      this._refreshPlanetaryProxySuppression();
    }
    let spaceBlend = 0.0;
    if (activeProvider === "planetary_cdlod" && this._backdropInstance) {
      let cathedralFade = 1.0;
      if (typeof this._backdropInstance.getCathedralFade === "function") {
        cathedralFade = Number(this._backdropInstance.getCathedralFade());
      } else if (typeof this._backdropInstance.getObserverPerspective === "function") {
        const obs = this._backdropInstance.getObserverPerspective();
        if (obs && Number.isFinite(Number(obs.orreryFade))) {
          cathedralFade = Number(obs.orreryFade);
        }
      }
      if (!Number.isFinite(cathedralFade)) cathedralFade = 1.0;
      spaceBlend = 1.0 - THREE.MathUtils.smoothstep(cathedralFade, 0.0, 0.7);
    }

    if (Math.abs(spaceBlend - this._lastSpaceBgBlend) < 0.002) return;
    this._lastSpaceBgBlend = spaceBlend;
    if (this.keyLight) {
      const wantShadow = spaceBlend < 0.65;
      if (this.keyLight.castShadow !== wantShadow) {
        this.keyLight.castShadow = wantShadow;
        if (this.renderer && this.renderer.shadowMap) {
          this.renderer.shadowMap.autoUpdate = wantShadow;
        }
      }
    }

    const pal = this.getThemePalette();
    this._bgBaseColor.setHex(pal.canvasHex);
    this._bgBlendColor.copy(this._bgBaseColor).lerp(this._bgSpaceColor, spaceBlend);

    if (this.scene.background && this.scene.background.isColor) {
      this.scene.background.copy(this._bgBlendColor);
    } else {
      this.scene.background = this._bgBlendColor.clone();
    }
    this.renderer.setClearColor(this._bgBlendColor, 1);

    if (this.scene.fog && this.scene.fog.isFogExp2) {
      this._bgBaseColor.setHex(pal.fogHex);
      this.scene.fog.color.copy(this._bgBaseColor).lerp(this._bgSpaceColor, spaceBlend);
      const baseDensity = pal.fogDensity ?? 0.0042;
      const adaptiveCap = 0.45 / Math.max(this._contentRadius * 3.5, 45);
      const normalDensity = Math.min(baseDensity, adaptiveCap);
      this.scene.fog.density = normalDensity * (1.0 - spaceBlend * 0.94);
    }
  }

  _updateCutawayRoofs(dt) {
    if (this._cutawayRoofs.length === 0) return;
    const camPos = this.camera.position;
    const lerpAlpha = Math.min(1, dt * 8.0);

    const isPlanetary = this._isPlanetaryCdlodActive();
    const planetR = isPlanetary ? this._getPlanetaryRadius() : 0;
    for (const entry of this._cutawayRoofs) {
      if (!entry.material) continue;
      if (!this._envelopesVisible || (isPlanetary && entry.center && entry.center.length() < planetR * 1.45)) {
        entry.mesh.visible = false;
        continue;
      }
      let targetOpacity = entry.baseOpacity;
      if (entry.isDrilled) {
        targetOpacity = 0.03;
      } else {
        const dist = camPos.distanceTo(entry.center);
        const fadeStart = entry.radius * 2.6;
        const fadeEnd = entry.radius * 1.15;
        if (dist < fadeStart) {
          const factor = Math.max(0, Math.min(1, (dist - fadeEnd) / Math.max(0.1, fadeStart - fadeEnd)));
          targetOpacity = 0.03 + (entry.baseOpacity - 0.03) * factor;
        }
        if (this.stratumPeel > 0.001 && entry.stratum >= 0) {
          const peelOpacity = THREE.MathUtils.lerp(entry.baseOpacity, 0.03, this.stratumPeel);
          targetOpacity = Math.min(targetOpacity, peelOpacity);
        }
      }
      entry.material.opacity += (targetOpacity - entry.material.opacity) * lerpAlpha;
      entry.material.depthWrite = entry.material.opacity > 0.4;
      entry.mesh.visible = entry.material.opacity > 0.015;
    }
  }

  _evaluateWheelAutoZoom(now) {
    if (this._inputLocked || !this.autoZoomEnabled || this.activeLens !== "containment" || this._cameraAnim) return;
    if (now - this._lastWheelTs > 420) return;
    if (now - this._lastAutoZoomActionTs < 1400) return;
    // Require intentional continuous scroll so a single tiny wheel tick never jolts the user
    if (this._scrollIntentAccum < 110) return;

    const camPos = this.camera.position;
    const camDistToTarget = camPos.distanceTo(this.controls.target);

    if (this._lastWheelDir < 0 && this._zoomTargets.length > 0) {
      let bestDrill = null;
      let bestDrillScore = Infinity;
      let bestFractal = null;
      let bestFractalScore = Infinity;

      for (const zt of this._zoomTargets) {
        const dCam = camPos.distanceTo(zt.center);
        const dFocus = this.controls.target.distanceTo(zt.center);
        const proximity = dCam + dFocus * 0.4;

        if (zt.hasChildren && zt.entityId !== this.activeRootId && dCam < zt.radius * 1.15) {
          if (proximity < bestDrillScore) {
            bestDrillScore = proximity;
            bestDrill = zt;
          }
        } else if (zt.fractalGeneratorId && dCam < Math.max(zt.radius * 1.35, 3.2)) {
          if (proximity < bestFractalScore) {
            bestFractalScore = proximity;
            bestFractal = zt;
          }
        }
      }

      if (bestDrill) {
        this._lastAutoZoomActionTs = now;
        this._lastWheelDir = 0;
        this._scrollIntentAccum = 0;
        this._zoomVelocity *= 0.2;
        this.callbacks.onAutoDrill?.(bestDrill.entityId);
        return;
      }
      if (bestFractal) {
        this._lastAutoZoomActionTs = now;
        this._lastWheelDir = 0;
        this._scrollIntentAccum = 0;
        this._zoomVelocity *= 0.2;
        this.callbacks.onAutoFractalStep?.(bestFractal.entityId, bestFractal.fractalGeneratorId);
        return;
      }
    } else if (this._lastWheelDir > 0 && this.activeRootId) {
      const ascendThreshold = Math.max(this._contentRadius * 3.2, 16);
      if (camDistToTarget > ascendThreshold) {
        this._lastAutoZoomActionTs = now;
        this._lastWheelDir = 0;
        this._scrollIntentAccum = 0;
        this._zoomVelocity *= 0.2;
        this.callbacks.onAutoAscend?.();
      }
    }
  }

  /* ==================== ANIMATION LOOP ==================== */

  _startLoop() {
    const tick = (now) => {
      this._rafId = requestAnimationFrame(tick);
      this._animate(now);
    };

    this._rafId = requestAnimationFrame(tick);
  }

  _animate(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastFrameTs) / 1000));
    this._lastFrameTs = now;
    this._elapsed += dt;
    const elapsed = this._elapsed;

    // Camera smooth glide (quintic ease-in-out + spherical arc clearance on planetary_cdlod)
    if (this._cameraAnim) {
      const anim = this._cameraAnim;
      anim.elapsed = Math.max(anim.elapsed + dt, (now - (anim.startTs || now)) / 1000);
      const u = Math.min(1, anim.elapsed / Math.max(0.001, anim.duration));
      const ease = this._evalCameraEase(u, anim.easing || "quintInOut");
      const arc = anim.planetaryArc;

      if (arc && arc.useSpherical) {
        const dir = arc.startDir.clone().applyAxisAngle(arc.rotAxis, arc.arcAngle * ease).normalize();
        const baseR = THREE.MathUtils.lerp(arc.startR, arc.goalR, ease);
        const lift = arc.arcLift * Math.sin(Math.PI * ease);
        const safeR = Math.max(baseR + lift, arc.minClearRadius);
        this.camera.position.copy(dir).multiplyScalar(safeR);

        if (arc.targetArc) {
          const ta = arc.targetArc;
          const tDir = ta.stDir.clone().applyAxisAngle(ta.tAxis, ta.tAngle * ease).normalize();
          const tR = THREE.MathUtils.lerp(ta.stR, ta.gtR, ease);
          this.controls.target.copy(tDir).multiplyScalar(tR);
        } else {
          this.controls.target.lerpVectors(anim.startTarget, anim.goalTarget, ease);
        }
      } else {
        this.camera.position.lerpVectors(anim.startPos, anim.goalPos, ease);
        this.controls.target.lerpVectors(anim.startTarget, anim.goalTarget, ease);
        if (arc && this.camera.position.length() < arc.minClearRadius && anim.goalPos.length() >= arc.minClearRadius) {
          this.camera.position.normalize().multiplyScalar(arc.minClearRadius);
        }
      }

      if (u >= 1) {
        this.camera.position.copy(anim.goalPos);
        this.controls.target.copy(anim.goalTarget);
        this._cameraAnim = null;
      }
    }

    // Smooth logarithmic wheel zoom damping & controls update before LOD/clip evaluation
    this._applySmoothZoom(dt);
    this.controls.update();
    this._updateDynamicClipPlanes(false);

    // Node transition animations (SLIDE / JUMP / ENTER / MORPH)
    if (this._animations.length > 0) {
      const remaining = [];
      for (const anim of this._animations) {
        anim.elapsed += dt;
        const u = Math.min(1, anim.elapsed / anim.duration);
        const ease = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;

        if (anim.kind === "SLIDE") {
          anim.group.position.lerpVectors(anim.start, anim.end, ease);
        } else if (anim.kind === "JUMP") {
          anim.group.position.lerpVectors(anim.start, anim.end, ease);
          const arc = Math.sin(u * Math.PI) * Math.max(1.8, anim.start.distanceTo(anim.end) * 0.35);
          anim.group.position.y += arc;
        } else if (anim.kind === "ENTER") {
          const s = 0.18 + 0.82 * ease;
          anim.group.scale.setScalar(s);
        }

        if (u < 1) remaining.push(anim);
      }
      this._animations = remaining;
    }

    // Live simulation environment propagated to BOTH entity plugins & backdrop shaders at 60fps
    const env = {
      t: this.currentTime,
      timeFlowVelocity: this.timeFlowVelocity,
      wSlice: this.wSlice,
      wPhase: this.wPhase,
      observerId: this.observerId,
      revisionId: this.revisionId,
      xray: this.xrayEnabled,
      stratumPeel: this.stratumPeel,
      theme: this.theme,
      elapsed,
      nodes: this._sceneNodes,
      sceneNodes: this._sceneNodes,
      camera: this.camera,
      controls: this.controls,
      effectiveTemporalRegimes: this.effectiveTemporalRegimes,
      groundingSummary: this.groundingSummary,
      contagionSummary: this.contagionSummary,
    };
    for (const entry of this._activeEntityPlugins.values()) {
      if (entry.instance && typeof entry.instance.update === "function") {
        try {
          env.node = entry.nodeRef;
          entry.instance.update(dt, entry.nodeRef, env);
        } catch {
          /* isolate plugin runtime error */
        }
      }
    }

    // Backdrop plugin update: pass live camera & controls for continuous distance LOD & local detail patches
    if (this._backdropInstance && typeof this._backdropInstance.update === "function") {
      try {
        this._backdropInstance.update(dt, elapsed, this.camera, this.controls, env);
      } catch {
        /* isolate backdrop update error */
      }
    }

    // Subtle scene background & fog darkening during planetary orbital/surface dive so deep-space
    // starfield and atmospheric limb glow retain full cinema contrast even in light UI theme.
    this._updatePlanetarySpaceBackground();

    // Dynamic camera-distance roof cutaway fade
    this._updateCutawayRoofs(dt);

    // Pulse updaters (scars, transit markers, retrograde pulses)
    for (const fn of this._pulseUpdaters) {
      try {
        fn(dt, elapsed);
      } catch {
        /* ignore */
      }
    }

    // Selection ring gentle pulse
    if (this.selectionRing.visible) {
      this.selectionRing.rotation.y = elapsed * 0.25;
    }

    this._evaluateWheelAutoZoom(now);

    if (this.callbacks.onCameraTelemetry && (now - this._lastTelemetryTs >= 32 || Math.abs(this._zoomVelocity) > 0.01)) {
      this._lastTelemetryTs = now;
      this.camera.getWorldDirection(this._camForwardScratch);
      this.callbacks.onCameraTelemetry({
        cameraPos: this.camera.position,
        targetPos: this.controls.target,
        cameraForward: this._camForwardScratch,
        cameraDist: this.camera.position.distanceTo(this.controls.target),
        originDist: this.camera.position.length(),
        contentRadius: this.getContentRadius(),
        backdropProviderId: this._activeBackdropSpec?.provider_id || null,
        backdropRendererUrl: this._activeBackdropSpec?.renderer_url || null,
        backdropParams: this._activeBackdropSpec?.params || null,
        planetRadius: this._isPlanetaryCdlodActive() ? this._getPlanetaryRadius() : null,
        planetHeightScale: this._isPlanetaryCdlodActive() ? this._getPlanetaryHeightScale() : null,
        spaceBlend: Number.isFinite(this._lastSpaceBgBlend) ? this._lastSpaceBgBlend : 0,
        theme: this.theme,
        isCameraAnimating: Boolean(this._cameraAnim),
        inputLocked: this._inputLocked,
        lastWheelDir: this._lastWheelDir,
        lastWheelTs: this._lastWheelTs,
        scrollIntentAccum: this._scrollIntentAccum,
        zoomVelocity: this._zoomVelocity,
        now,
      });
    }

    const camMoved = (
      Math.abs((this._lastIdleCamX ?? 1e9) - this.camera.position.x) > 1e-4 ||
      Math.abs((this._lastIdleCamY ?? 1e9) - this.camera.position.y) > 1e-4 ||
      Math.abs((this._lastIdleCamZ ?? 1e9) - this.camera.position.z) > 1e-4 ||
      Math.abs((this._lastIdleTgtX ?? 1e9) - this.controls.target.x) > 1e-4 ||
      Math.abs((this._lastIdleTgtY ?? 1e9) - this.controls.target.y) > 1e-4 ||
      Math.abs((this._lastIdleTgtZ ?? 1e9) - this.controls.target.z) > 1e-4
    );
    if (camMoved || this._cameraAnim || Math.abs(this._zoomVelocity || 0) > 0.005 || this._isPointerDown) {
      this._lastActiveRenderTs = now;
      this._lastIdleCamX = this.camera.position.x;
      this._lastIdleCamY = this.camera.position.y;
      this._lastIdleCamZ = this.camera.position.z;
      this._lastIdleTgtX = this.controls.target.x;
      this._lastIdleTgtY = this.controls.target.y;
      this._lastIdleTgtZ = this.controls.target.z;
    }
    const isIdle = (now - (this._lastActiveRenderTs || 0)) > 450;
    if (!isIdle || (now - (this._lastIdleDrawTs || 0)) >= 110) {
      this._lastIdleDrawTs = now;
      this._renderFrame();
      this.labelRenderer.render(this.scene, this.camera);
    }

    this._labelCullAccum += dt;
    if (this._labelCullAccum >= 0.08) {
      this._labelCullAccum = 0;
      this._updateLabelLOD(false);
    }
  }

  dispose() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._resizeObserver?.disconnect();
    const dom = this.renderer?.domElement;
    if (dom) {
      dom.removeEventListener("pointerdown", this._onPointerDown);
      dom.removeEventListener("pointerup", this._onPointerUp);
      dom.removeEventListener("pointermove", this._onPointerMove);
      dom.removeEventListener("dblclick", this._onDblClick);
      dom.removeEventListener("wheel", this._onWheel);
    }
    this._themeListeners.clear();
    this.clearContent({ preservePlugins: false });
    this.clearOverlay();
    this._disposeBackdrop();
    this._disposeBloomPipeline();
    if (this._envRenderTarget) {
      this._envRenderTarget.dispose();
      this._envRenderTarget = null;
    }
    if (this.scene) {
      this.scene.environment = null;
    }
    this.controls?.dispose();
    this.renderer?.dispose();
  }
}
