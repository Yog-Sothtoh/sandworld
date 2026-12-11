/**
 * WorldSandbox V3 — Core 3D Scene Engine (Zone A)
 * 100% offline Three.js 0.170.0 via importmap, generic Backdrop & Entity Visual Plugin SPI.
 * ZERO hardcoded provider names, sandbox IDs, or genre terms.
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/CSS2DRenderer.js";
import { GLTFLoader } from "three/addons/GLTFLoader.js";
import { OpticalMemoryPass } from "./render_plugins/optical_memory_pass.js";
import {
  createLygEversionShell as createRegularEversionShell,
  updateLygEversionShell as updateRegularEversionShell,
  computeLygStageParams as computeEversionStageParams,
} from "./render_plugins/lyg_eversion_shell.js";
import { TemporalOceanPass } from "./render_plugins/ocean_strata_pass.js";
import {
  createNestedBrassCosmosTestbed,
  updateNestedBrassCosmosTestbed,
  disposeNestedBrassCosmosTestbed,
} from "./render_plugins/nested_macro_shell.js";
import {
  createMathematicalNebulaLayer,
  updateMathematicalNebulaLayer,
  disposeMathematicalNebulaLayer,
} from "./render_plugins/mathematical_nebula_layer.js";
import {
  createPlanetaryInteriorShell,
  updatePlanetaryInteriorShell,
  disposePlanetaryInteriorShell,
  evalRatchetAngle,
} from "./render_plugins/planetary_interior_shell.js";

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
    this._cameraPresets = [];
    this._defaultSunDirection = null;
    // Sun elevation (degrees above the local horizon) enforced while the camera is at surface
    // altitude. Set to null to keep the raw orbital sun. See _updatePlanetarySurfaceLighting.
    this.surfaceSunElevationDeg = 15;
    this._fromSunDirection = null;
    this._targetSunDirection = null;
    this._currentSunDirection = null;
    this._sunTransitionStartMs = -1;
    this._sunTmpVec = new THREE.Vector3();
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

    // Step 3D: Optical Memory & Cognitive Transition state
    this._opticalMemoryPass = null;
    this._poincareShellGroup = null;
    this._poincareShellMats = [];
    this._cachedOuterPlanets = null;
    this._cachedOuterPlanetsBackdrop = null;
    this._cognitiveScratch = {
      fwd: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      worldPos: new THREE.Vector3(),
      ndcVec: new THREE.Vector3(),
      screenPos: new THREE.Vector2(0.5, 0.5),
      dragPlane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
      dragRay: new THREE.Raycaster(),
      dragHit: new THREE.Vector3(),
      ndc2: new THREE.Vector2(),
    };
    this._cognitiveState = {
      obsFailure: 0.0,
      gazeTimer: 0.0,
      obsTransitionTriggered: false,
      obsAutoTransitionEnabled: true,
      focusLayer: 0, // 0: central_planet, 1: stone_giant, 2: interstellar_void, 3: light_string_nexus
      focusTargetName: "central_planet",
      focusDepth: 32.0,
      focusStrength: 0.0,
      poincareWeight: 0.0,
      holonomyPathA: null,
      holonomyPathB: null,
      poleDragMode: false,
      poleDragging: false,
      poleDragActive: 0.0,
      poleSwapProgress: 0.0,
      poleOrigin: [0, 0, 0, 1],
    };

    // Wave 2 Core Integration: Regular Sphere Eversion Shell (lazy, zero overhead at W=0)
    this._eversionShell = null;
    this._eversionOverride = null; // null = auto from negative wPhase, or stage string / number / params
    this._eversionActive = false;
    this._eversionSuppressedMeshes = [];

    // Wave 2 Core Integration: Temporal Ocean Strata Pass (linked to sunDir, cameraDist, wPhase)
    this._temporalOceanPass = new TemporalOceanPass({
      enabled: true,
      oceanMemoryGain: 1.15,
      mirageGain: 1.2,
      prismGain: 1.15,
    });
    this._temporalOceanBaseGains = {
      oceanMemoryGain: 1.15,
      mirageGain: 1.2,
      prismGain: 1.15,
    };
    this._temporalOceanMaterials = null;
    this._temporalOceanBackdropRef = null;
    this._temporalOceanState = {
      enabled: true,
      oceanMemoryGain: 1.15,
      mirageGain: 1.2,
      prismGain: 1.15,
      materialCount: 0,
      sunCoupling: 1.0,
      altitudeCoupling: 1.0,
      wCoupling: 1.0,
    };

    // Wave 2 Core Integration: Nested Brass Cosmos Portal (lazy, off by default)
    this._nestedPortal = null;
    this._nestedPortalRoot = null;
    this._nestedPortalMode = "off"; // 'off' | 'exterior' | 'lookin' | 'immersed' | 'auto'
    this._nestedPortalSavedState = null;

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
    // three.js parses the shader/program info logs after every link when this is on, which
    // forces the driver to finish linking synchronously before the call returns. That is the
    // single biggest contributor to the cold boot: 93% of a 103 s first load sat inside the
    // first render doing exactly this for 144 programs. The logs are only useful while editing
    // shaders, so they are opt-in via ?shaderDebug=1 or localStorage.setItem("ws.shaderDebug","1").
    const shaderDebugWanted = (() => {
      try {
        if (typeof location !== "undefined" && /[?&]shaderDebug=1\b/.test(location.search)) return true;
        return typeof localStorage !== "undefined" && localStorage.getItem("ws.shaderDebug") === "1";
      } catch {
        return false;
      }
    })();
    this.renderer.debug.checkShaderErrors = shaderDebugWanted;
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

    // Runtime half of the fragment sampler budget contract (see
    // tests/test_frontend_architecture_gate.py::test_glsl_fragment_sampler_budget).
    // The surface shader declares 16 sampler2D bindings, which is exactly the WebGL2
    // guaranteed minimum for the fragment stage; anything lower would fail to link.
    this.surfaceFragmentSamplerDemand = 16;
    {
      const gl = this.renderer.getContext();
      const fragmentUnits = gl?.getParameter?.(gl.MAX_TEXTURE_IMAGE_UNITS) ?? 0;
      this.surfaceFragmentSamplerUnits = fragmentUnits;
      if (fragmentUnits && fragmentUnits < this.surfaceFragmentSamplerDemand) {
        console.warn(
          `[scene_engine] GPU reports MAX_TEXTURE_IMAGE_UNITS=${fragmentUnits}, below the ` +
            `${this.surfaceFragmentSamplerDemand} sampler2D bindings the planetary surface shader ` +
            "declares; terrain shading will be reduced.",
        );
      }
    }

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
    // Left drag orbits. Panning is handled by this engine (see _beginCameraPan) so that on a
    // curved planet the whole view slides tangent to the surface instead of letting the orbit
    // pivot drift away from the shell — right / middle drag and Ctrl+drag (Shift is reserved
    // for the optical lens) all pan. OrbitControls keeps panning for two-finger touch only.
    this.controls.enablePan = true;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: null, RIGHT: null };
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.PAN };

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
    this.scene.add(this.keyLight.target);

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

    if (!this._panScratch) {
      this._panScratch = {
        right: new THREE.Vector3(),
        up: new THREE.Vector3(),
        delta: new THREE.Vector3(),
        normal: new THREE.Vector3(),
        fix: new THREE.Vector3(),
        camDir: new THREE.Vector3(),
        prev: new THREE.Vector3(),
      };
    }

    this._isPanGesture = (e) =>
      e.button === 2 || e.button === 1 || (e.button === 0 && (e.ctrlKey || e.metaKey));

    this._beginCameraPan = (e) => {
      const pan = this._panScratch;
      this._cameraAnim = null;
      this._zoomVelocity = 0;
      this._panState = {
        pointerId: e.pointerId,
        lastX: e.clientX,
        lastY: e.clientY,
        targetRadius: this.controls.target.length(),
        moved: 0,
      };
      pan.prev.copy(this.controls.target);
      try { dom.setPointerCapture?.(e.pointerId); } catch (err) { /* ignore */ }
      dom.style.cursor = "grabbing";
    };

    this._moveCameraPan = (e) => {
      const st = this._panState;
      if (!st) return;
      const pan = this._panScratch;
      const dx = e.clientX - st.lastX;
      const dy = e.clientY - st.lastY;
      if (dx === 0 && dy === 0) return;
      st.lastX = e.clientX;
      st.lastY = e.clientY;
      st.moved += Math.abs(dx) + Math.abs(dy);

      const height = dom.clientHeight || 1;
      const distToTarget = Math.max(1e-4, this.camera.position.distanceTo(this.controls.target));
      const wpp = (2 * Math.tan(((this.camera.fov || 50) * Math.PI) / 360) * distToTarget) / height;

      this.camera.updateMatrixWorld();
      pan.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
      pan.up.setFromMatrixColumn(this.camera.matrixWorld, 1);
      pan.delta.set(0, 0, 0)
        .addScaledVector(pan.right, -dx * wpp)
        .addScaledVector(pan.up, dy * wpp);

      const planetR = this._isPlanetaryCdlodActive() ? this._getPlanetaryRadius() : 0;
      const onShell = planetR > 0 && st.targetRadius > planetR * 0.9;

      if (onShell) {
        // Slide along the local tangent plane so the orbit pivot never leaves the planet shell.
        pan.normal.copy(this.controls.target).normalize();
        pan.delta.addScaledVector(pan.normal, -pan.delta.dot(pan.normal));
      }

      this.controls.target.add(pan.delta);
      this.camera.position.add(pan.delta);

      if (onShell) {
        // Re-pin the pivot to its original altitude: a long tangential slide otherwise lifts it.
        pan.prev.copy(this.controls.target).setLength(st.targetRadius);
        pan.fix.copy(pan.prev).sub(this.controls.target);
        this.controls.target.copy(pan.prev);
        this.camera.position.add(pan.fix);
      }

      this._clampCameraAboveSurface();
    };

    this._endCameraPan = (e) => {
      const st = this._panState;
      if (!st) return;
      this._panState = null;
      try { dom.releasePointerCapture?.(st.pointerId ?? e?.pointerId); } catch (err) { /* ignore */ }
      dom.style.cursor = "";
      if (this.controls) this.controls.enabled = !this._inputLocked;
      if (st.moved > 2) this._labelsDirty = true;
    };

    this._onPanPointerDown = (e) => {
      if (this._inputLocked || !this.controls) return;
      if (e.pointerType !== "mouse" || !this._isPanGesture(e)) return;
      // Registering on window in the capture phase lets us switch OrbitControls off before its
      // own handler (bound on the canvas) can start an orbit for the same press.
      this.controls.enabled = false;
      e.preventDefault();
      this._beginCameraPan(e);
    };

    this._onPanPointerMove = (e) => {
      if (!this._panState || e.pointerId !== this._panState.pointerId) return;
      e.preventDefault();
      this._moveCameraPan(e);
    };

    this._onPanPointerUp = (e) => {
      if (!this._panState || e.pointerId !== this._panState.pointerId) return;
      e.preventDefault();
      this._endCameraPan(e);
    };

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      if (this._cognitiveState.poleDragMode || (e.altKey && (this._backdropInstance?.getUnfilteredWeight?.() || 0) > 0.25)) {
        this._cognitiveState.poleDragging = true;
        this.controls.enabled = false;
        this._dragInversionPoleFromClient(e.clientX, e.clientY);
        return;
      }
      this._pointerDown = { x: e.clientX, y: e.clientY, time: performance.now() };
    };

    this._onPointerUp = (e) => {
      if (this._cognitiveState.poleDragging) {
        this._cognitiveState.poleDragging = false;
        this.controls.enabled = true;
        return;
      }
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

    this._augurLensEnabled = false;
    this._augurLensRadius = 0.25;
    this._augurLensRay = new THREE.Raycaster();
    this._augurLensNdc = new THREE.Vector2();
    this._augurLensSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 10.0);
    this._augurLensHit = new THREE.Vector3();

    this._updateAugurLensFromPointer = (clientX, clientY) => {
      if (!this._isPlanetaryCdlodActive() || !this._backdropInstance?.setAugurLens) return;
      const rect = this.renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      this._augurLensNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      this._augurLensNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      this._augurLensRay.setFromCamera(this._augurLensNdc, this.camera);
      this._augurLensSphere.radius = this._getPlanetaryRadius();
      const hit = this._augurLensRay.ray.intersectSphere(this._augurLensSphere, this._augurLensHit);
      if (hit) {
        hit.normalize();
        this._backdropInstance.setAugurLens({
          dir: [hit.x, hit.y, hit.z],
          radius: this._augurLensRadius,
          strength: 1.0,
        });
      } else {
        this._backdropInstance.setAugurLens({ strength: 0.0 });
      }
    };

    this._onPointerMove = (e) => {
      if (this._cognitiveState.poleDragging) {
        this._dragInversionPoleFromClient(e.clientX, e.clientY);
        return;
      }
      if (this._augurLensEnabled || e.shiftKey) {
        this._updateAugurLensFromPointer(e.clientX, e.clientY);
      } else if (this._backdropInstance?.setAugurLens) {
        this._backdropInstance.setAugurLens({ strength: 0.0 });
      }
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

    // Window-capture pan listeners: must pre-empt OrbitControls' canvas handlers so that a
    // Ctrl+left or right-button drag pans instead of orbiting.
    window.addEventListener("pointerdown", this._onPanPointerDown, true);
    window.addEventListener("pointermove", this._onPanPointerMove, true);
    window.addEventListener("pointerup", this._onPanPointerUp, true);
    window.addEventListener("pointercancel", this._onPanPointerUp, true);
    this._onContextMenu = (e) => e.preventDefault();
    dom.addEventListener("contextmenu", this._onContextMenu);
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

      // Bake Indoor HDR Exhibition Hall Environment (bright cyan zenith oculus + warm sandstone vault + cool marble floor)
      const indoorScene = new THREE.Scene();
      indoorScene.background = new THREE.Color(isDark ? 0x161412 : 0x6b604e);
      const inDome = new THREE.Mesh(
        new THREE.SphereGeometry(28, 24, 16),
        new THREE.MeshBasicMaterial({ color: isDark ? 0x26201a : 0x9b8a70, side: THREE.BackSide })
      );
      indoorScene.add(inDome);
      const oculusDisc = new THREE.Mesh(
        new THREE.CircleGeometry(11, 24),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 2.2, 2.7), side: THREE.DoubleSide })
      );
      oculusDisc.position.set(0, 16, 0);
      oculusDisc.rotation.x = Math.PI / 2;
      indoorScene.add(oculusDisc);
      const warmVaultRing = new THREE.Mesh(
        new THREE.RingGeometry(11.5, 22, 24),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.32, 0.84), side: THREE.DoubleSide })
      );
      warmVaultRing.position.set(0, 11, 0);
      warmVaultRing.rotation.x = Math.PI / 2;
      indoorScene.add(warmVaultRing);
      const coolMarbleBounce = new THREE.Mesh(
        new THREE.CircleGeometry(24, 24),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(0.22, 0.34, 0.46), side: THREE.DoubleSide })
      );
      coolMarbleBounce.position.set(0, -12, 0);
      coolMarbleBounce.rotation.x = -Math.PI / 2;
      indoorScene.add(coolMarbleBounce);

      // Bake Outdoor Atmospheric Sky HDR Environment (azure sky dome + HDR solar disc + warm horizon + ocean/ground bounce)
      const outdoorScene = new THREE.Scene();
      outdoorScene.background = new THREE.Color(isDark ? 0x142236 : 0x5c8ab8);
      const outSky = new THREE.Mesh(
        new THREE.SphereGeometry(28, 24, 16),
        new THREE.MeshBasicMaterial({ color: isDark ? 0x243a58 : 0x7caad6, side: THREE.BackSide })
      );
      outdoorScene.add(outSky);
      const sunDisc = new THREE.Mesh(
        new THREE.CircleGeometry(5.5, 24),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.7, 1.9), side: THREE.DoubleSide })
      );
      sunDisc.position.set(14, 13, 10);
      sunDisc.lookAt(0, 0, 0);
      outdoorScene.add(sunDisc);
      const horizonBand = new THREE.Mesh(
        new THREE.CylinderGeometry(24, 24, 8, 24, 1, true),
        new THREE.MeshBasicMaterial({ color: isDark ? 0x3b4e66 : 0xcde0ec, side: THREE.BackSide })
      );
      horizonBand.position.y = 1.0;
      outdoorScene.add(horizonBand);
      const earthBounce = new THREE.Mesh(
        new THREE.CircleGeometry(26, 24),
        new THREE.MeshBasicMaterial({ color: isDark ? 0x121d24 : 0x2d434e, side: THREE.DoubleSide })
      );
      earthBounce.position.set(0, -10, 0);
      earthBounce.rotation.x = -Math.PI / 2;
      outdoorScene.add(earthBounce);

      const nextIndoorRT = pmrem.fromScene(indoorScene, 0.035);
      const nextOutdoorRT = pmrem.fromScene(outdoorScene, 0.035);
      if (this._envRenderTarget) this._envRenderTarget.dispose();
      if (this._envIndoorRT) this._envIndoorRT.dispose();
      if (this._envOutdoorRT) this._envOutdoorRT.dispose();
      this._envIndoorRT = nextIndoorRT;
      this._envOutdoorRT = nextOutdoorRT;
      this._envRenderTarget = nextOutdoorRT;
      this.scene.environment = nextOutdoorRT.texture;
      this._activeEnvMode = "outdoor";
      if ("environmentIntensity" in this.scene) {
        this.scene.environmentIntensity = isDark ? 0.85 : 1.05;
      }

      disposeObject3D(envScene);
      disposeObject3D(indoorScene);
      disposeObject3D(outdoorScene);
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
    this._opticalMemoryPass?.resize(width, height);
    if (this._nestedPortal) {
      const dpr = Math.min(this.renderer?.getPixelRatio() || 1, 2);
      this._nestedPortal.setSize(width, height, dpr);
    }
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

  /**
   * Keep the camera above the local ground after a lateral slide. Panning translates the rig
   * rigidly, so sliding across a slope can otherwise bury the camera inside a mountain.
   */
  _clampCameraAboveSurface() {
    if (!this.camera || !this._isPlanetaryCdlodActive()) return;
    const planetR = this._getPlanetaryRadius();
    if (!Number.isFinite(planetR) || planetR <= 0) return;
    const camPos = this.camera.position;
    const camLen = camPos.length();
    if (camLen < 1e-6) return;
    const dir = this._panScratch
      ? this._panScratch.camDir.copy(camPos).normalize()
      : camPos.clone().normalize();

    let floor = planetR + 0.0015;
    const bd = this._backdropInstance;
    if (bd && typeof bd.sampleElevationAtDir === "function") {
      try {
        const hit = bd.sampleElevationAtDir(dir.x, dir.y, dir.z);
        const r = Number(hit && hit.radius !== undefined ? hit.radius : hit);
        if (Number.isFinite(r) && r > 0) floor = Math.max(floor, r + 0.0015);
      } catch (err) {
        /* terrain probe is best-effort; the base-radius floor still applies */
      }
    }
    if (camLen >= floor) return;
    camPos.addScaledVector(dir, floor - camLen);
    this._labelsDirty = true;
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
    temporalFieldProjection,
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
    if (temporalFieldProjection !== undefined && this._backdropInstance?.setTemporalField) {
      this._backdropInstance.setTemporalField(temporalFieldProjection);
    }
    if (this._backdropInstance?.setTemporalSimState) {
      this._backdropInstance.setTemporalSimState({ worldTime: this.currentTime });
    }
  }

  setAugurLensEnabled(enabled, radius = null) {
    this._augurLensEnabled = Boolean(enabled);
    if (Number.isFinite(Number(radius))) {
      this._augurLensRadius = Math.max(0.08, Math.min(0.55, Number(radius)));
    }
    if (this._backdropInstance?.setAugurLens) {
      if (this._augurLensEnabled) {
        // Default lens center to current camera focus direction until pointer sweeps
        const tgt = this.controls?.target;
        const srcVec = (tgt && tgt.lengthSq() > 1e-4) ? tgt : this.camera?.position;
        if (srcVec && srcVec.lengthSq() > 1e-4) {
          const n = srcVec.clone().normalize();
          this._backdropInstance.setAugurLens({
            dir: [n.x, n.y, n.z],
            radius: this._augurLensRadius,
            strength: 1.0,
          });
        }
      } else {
        this._backdropInstance.setAugurLens({ strength: 0.0 });
      }
    }
  }

  setDimensionShift(opts = {}) {
    if (this._backdropInstance?.setDimensionShift) {
      this._backdropInstance.setDimensionShift(opts);
    }
  }

  setTowerCollapse(val, immediate = false) {
    if (this._backdropInstance?.setTowerCollapse) {
      this._backdropInstance.setTowerCollapse(val, immediate);
    }
  }

  setSunAngle(angleRad, elevRad = 0.24) {
    if (this._backdropInstance?.setSunAngle) {
      this._backdropInstance.setSunAngle(angleRad, elevRad);
    }
  }

  clearGeodesicVoyagePreview() {
    if (this._voyageArcLine) {
      this.scene.remove(this._voyageArcLine);
      this._voyageArcLine.traverse?.((obj) => {
        obj.geometry?.dispose?.();
        if (obj.material) {
          obj.material.map?.dispose?.();
          obj.material.dispose?.();
        }
      });
      this._voyageArcLine = null;
    }
  }

  setGeodesicVoyagePreview(points, directionKind = "meridional", deltaLabel = "") {
    this.clearGeodesicVoyagePreview();
    if (!Array.isArray(points) || points.length < 2) return;
    const radius = this._isPlanetaryCdlodActive() ? this._getPlanetaryRadius() : 10.0;
    const group = new THREE.Group();
    group.name = "GeodesicTemporalCable";
    group.renderOrder = 25;

    const cWest = new THREE.Color(0xe69b42);
    const cEast = new THREE.Color(0x52d1ec);
    const cMid = new THREE.Color(0xf0deb4);
    const mainCol = directionKind === "west_past" ? cWest : (directionKind === "east_future" ? cEast : cMid);

    const corePts = [];
    const strandAPts = [];
    const strandBPts = [];
    const upRef = new THREE.Vector3(0, 1, 0);
    const tmpDir = new THREE.Vector3();
    const tmpTan = new THREE.Vector3();
    const tmpSide = new THREE.Vector3();

    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      const d = pt.dir || [0, 1, 0];
      tmpDir.set(d[0], d[1], d[2]).normalize();
      const arcU = Number(pt.arcProgress ?? (i / Math.max(1, points.length - 1)));
      const sinArch = Math.sin(arcU * Math.PI);
      const lift = sinArch * (radius * 0.055) + radius * 0.014;
      const r = radius + lift;
      const basePos = tmpDir.clone().multiplyScalar(r);
      corePts.push(basePos);

      // Build braided helix strands that gently fray in the mid-ocean memory zone
      const nextPt = points[Math.min(points.length - 1, i + 1)].dir || d;
      tmpTan.set(nextPt[0] - d[0], nextPt[1] - d[1], nextPt[2] - d[2]);
      if (tmpTan.lengthSq() < 1e-8) tmpTan.copy(upRef);
      tmpSide.crossVectors(tmpDir, tmpTan).normalize();
      const frayAmp = radius * (0.004 + 0.011 * sinArch);
      const twist = arcU * Math.PI * 6.0;
      const offA = tmpSide.clone().multiplyScalar(Math.cos(twist) * frayAmp)
        .addScaledVector(tmpDir, Math.sin(twist) * frayAmp * 0.55);
      strandAPts.push(basePos.clone().add(offA));
      strandBPts.push(basePos.clone().sub(offA));
    }

    const buildStrand = (pts, tubeRadius, opacity, col) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      const geo = new THREE.TubeGeometry(curve, Math.max(24, pts.length * 2), tubeRadius, 8, false);
      const mat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 25;
      return mesh;
    };

    group.add(buildStrand(corePts, radius * 0.0055, 0.92, mainCol));
    group.add(buildStrand(strandAPts, radius * 0.0024, 0.58, cMid));
    group.add(buildStrand(strandBPts, radius * 0.0024, 0.48, mainCol));

    // Optional midpoint floating temporal delta badge
    if (deltaLabel && typeof document !== "undefined") {
      const midPos = corePts[Math.floor(corePts.length / 2)];
      if (midPos) {
        const cvs = document.createElement("canvas");
        cvs.width = 256;
        cvs.height = 64;
        const c2d = cvs.getContext("2d");
        if (c2d) {
          c2d.fillStyle = "rgba(10, 14, 22, 0.86)";
          c2d.strokeStyle = "rgba(214, 174, 102, 0.85)";
          c2d.lineWidth = 3;
          c2d.beginPath();
          c2d.roundRect(8, 10, 240, 44, 22);
          c2d.fill();
          c2d.stroke();
          c2d.fillStyle = "#f2e5c6";
          c2d.font = "600 22px system-ui, sans-serif";
          c2d.textAlign = "center";
          c2d.textBaseline = "middle";
          c2d.fillText(String(deltaLabel).slice(0, 22), 128, 33);
          const tex = new THREE.CanvasTexture(cvs);
          const sMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
          const sprite = new THREE.Sprite(sMat);
          sprite.position.copy(midPos).multiplyScalar(1.035);
          sprite.scale.set(radius * 0.34, radius * 0.085, 1);
          sprite.renderOrder = 27;
          group.add(sprite);
        }
      }
    }

    this._voyageArcLine = group;
    this.scene.add(group);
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
    const prevW = Number(this.wPhase) || 0;
    const deltaW = clamped - prevW;
    this.wPhase = clamped;
    this.wSlice = clamped;
    try {
      this._backdropInstance?.setWPhase?.(clamped);
    } catch {
      /* non-fatal plugin guard */
    }
    const crossedZero = (prevW < -0.01 && clamped >= 0) || (prevW > 0.01 && clamped <= 0) || (Math.abs(prevW) <= 0.01 && Math.abs(clamped) >= 0.08);
    if (this._opticalMemoryPass && (Math.abs(deltaW) >= 0.08 || (crossedZero && Math.abs(deltaW) >= 0.04))) {
      this._opticalMemoryPass._latchHistoryNextFrame = true;
      this._opticalMemoryPass.triggerOpticalMemory(deltaW >= 0 ? 1.0 : -1.0, 0.18, 1.05);
    }
    this._lastActiveRenderTs = performance.now();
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
    this._lastEffectiveLabelsVisible = null;
    if (this.labelRenderer?.domElement) {
      const showNow = this._labelsVisible && !Boolean(this._inOrreryHall);
      this.labelRenderer.domElement.style.display = showNow ? "" : "none";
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
    const rawSun = backdropSpec?.params?.sun_direction;
    if (Array.isArray(rawSun) && rawSun.length >= 3) {
      const sv = new THREE.Vector3(Number(rawSun[0]) || 0, Number(rawSun[1]) || 0, Number(rawSun[2]) || 0);
      if (sv.lengthSq() > 1e-6) {
        sv.normalize();
        this._defaultSunDirection = sv;
        this._currentSunDirection = sv.clone();
        this._targetSunDirection = sv.clone();
        this._applySunDirectionToLights(this._currentSunDirection);
      }
    }
    this._cameraPresets = Array.isArray(backdropSpec?.params?.camera_presets)
      ? backdropSpec.params.camera_presets
      : [];
    this._configureBloomFromBackdrop(backdropSpec);
    this._refreshPlanetaryProxySuppression();
    this._labelsDirty = true;
    if (!backdropSpec || !backdropSpec.renderer_url) {
      // No 3D backdrop to wait for: the boot gate must come down or it covers the UI forever.
      this._liftBootGate();
      return;
    }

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
      if (typeof window !== "undefined") {
        (window.__bootTimeline || (window.__bootTimeline = [])).push(
          ["backdrop:start", Math.round(performance.now())]);
      }
      const instance = await mod.createBackdrop(backdropSpec, ctx);
      if (typeof window !== "undefined") {
        (window.__bootTimeline || (window.__bootTimeline = [])).push(
          ["backdrop:done", Math.round(performance.now())]);
      }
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
        if (this._targetSunDirection && typeof instance.setSunDirection === "function") {
          try {
            instance.setSunDirection(
              [this._targetSunDirection.x, this._targetSunDirection.y, this._targetSunDirection.z],
              false
            );
          } catch {
            /* non-fatal plugin guard */
          }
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
        // The scene graph is complete here, so this is the last chance to raise the boot gate
        // before the first real frame pays the shader-linking cost.
        this._armBootGate();
      }
    } catch (err) {
      console.warn("[SceneEngine] Backdrop plugin failed to load:", backdropSpec.renderer_url, err);
      // Never leave the boot gate covering a failed/absent backdrop.
      this._bootGateArmed = false;
      if (typeof window !== "undefined") window.__bootReady = true;
      if (typeof document !== "undefined") {
        const overlay = document.getElementById("boot-overlay");
        if (overlay) overlay.style.display = "none";
      }
    }
  }

  /**
   * Hold the boot gate over the canvas until the engine has drawn its first frames.
   *
   * Measured on an RTX 2070 / ANGLE D3D11 cold profile: 93% of a 103 s first load is spent
   * inside `WebGLRenderer.render` linking 144 shader programs, one per newly seen material.
   * That work is unavoidable on the first frame, and it blocks the main thread, so a progress
   * bar cannot animate *through* it - but it can cover it, which turns a blank frozen tab into
   * an honest "compiling shaders" state. `renderer.debug.checkShaderErrors` is disabled
   * separately (see the renderer setup) because it forces each link to complete synchronously
   * just to fetch the info log.
   *
   * `compileAsync` is deliberately NOT used here: with ANGLE/D3D11 the exposed
   * `KHR_parallel_shader_compile` never reports completion, so its promise never resolves and
   * gating the render loop on it hangs the boot outright (verified: `__bootReady` stayed false
   * for 400 s).
   */
  _armBootGate() {
    if (this._bootGateArmed) return;
    this._bootGateArmed = true;
    // Hard ceiling: whatever happens below, the gate must never outlive this. A cold shader
    // compile can legitimately take a minute on integrated GPUs, but it must not be unbounded.
    this._bootGateWatchdog = setTimeout(() => this._liftBootGate(), 240000);

    const overlay = typeof document !== "undefined" ? document.getElementById("boot-overlay") : null;
    const overlaySub = typeof document !== "undefined" ? document.getElementById("boot-sub") : null;
    const overlayFill = typeof document !== "undefined" ? document.getElementById("boot-bar-fill") : null;
    const started = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    let lastPrograms = 0;
    let stableTicks = 0;

    const finish = () => {
      this._liftBootGate(started);
    };

    const tick = () => {
      if (!this._bootGateArmed) return;
      const programs = (this.renderer?.info?.programs?.length) || 0;
      if (programs !== lastPrograms) {
        lastPrograms = programs;
        stableTicks = 0;
      } else {
        stableTicks++;
      }
      if (overlaySub) overlaySub.textContent = `正在编译着色器… ${programs} 个程序`;
      if (overlayFill) {
        // Programs are created in bursts; the bar tracks "no new program for a while" rather
        // than a fake percentage, so it never sits at 99% while real work continues.
        const ratio = Math.min(0.94, 0.04 + programs / Math.max(64, programs + 24));
        overlayFill.style.width = `${(ratio * 100).toFixed(1)}%`;
      }
      const rendered = (this._framesRendered || 0) >= 2;
      if (rendered && stableTicks >= 3) {
        this._bootGateArmed = false;
        finish();
        return;
      }
      this._bootGateTimer = setTimeout(tick, 200);
    };
    this._bootGateTimer = setTimeout(tick, 200);
  }

  /** Idempotently take the boot gate down and publish the readiness signal. */
  _liftBootGate(startedAt) {
    if (this._bootGateLifted) return;
    this._bootGateLifted = true;
    this._bootGateArmed = false;
    if (this._bootGateTimer) { clearTimeout(this._bootGateTimer); this._bootGateTimer = 0; }
    if (this._bootGateWatchdog) { clearTimeout(this._bootGateWatchdog); this._bootGateWatchdog = 0; }

    const now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    const ms = Math.round(now - (Number.isFinite(startedAt) ? startedAt : now));
    const programs = (this.renderer?.info?.programs?.length) || 0;
    this._bootCompileMs = ms;
    if (typeof window !== "undefined") {
      (window.__bootTimeline || (window.__bootTimeline = [])).push(["boot:gate-lifted", Math.round(now)]);
      window.__bootShaderStats = { programs, ms, checkShaderErrors: Boolean(this.renderer?.debug?.checkShaderErrors) };
      window.__bootReady = true;
    }
    if (typeof document === "undefined") return;
    const overlay = document.getElementById("boot-overlay");
    if (!overlay) return;
    const sub = document.getElementById("boot-sub");
    const fill = document.getElementById("boot-bar-fill");
    if (sub) sub.textContent = "场景就绪";
    if (fill) fill.style.width = "100%";
    overlay.classList.add("is-done");
    setTimeout(() => { overlay.style.display = "none"; }, 240);
  }

  _configureBloomFromBackdrop(backdropSpec) {
    const params = backdropSpec?.params || null;
    if (params && params.bloom_strength !== undefined && params.bloom_strength !== null) {
      this._bloomStrength = Math.max(0, Math.min(2.5, Number(params.bloom_strength) || 0));
    } else if (params && params.bloom === true) {
      this._bloomStrength = 0.45;
    } else {
      this._bloomStrength = 0.24;
    }
    this._bloomThreshold =
      params && params.bloom_threshold !== undefined && Number.isFinite(Number(params.bloom_threshold))
        ? Math.max(0.05, Math.min(2.5, Number(params.bloom_threshold)))
        : 0.82;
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

      const depthTex = isWebGL2
        ? new THREE.DepthTexture(fullW, fullH, THREE.UnsignedIntType)
        : null;
      if (depthTex) {
        depthTex.format = THREE.DepthFormat;
        depthTex.minFilter = THREE.NearestFilter;
        depthTex.magFilter = THREE.NearestFilter;
      }
      this._bloomDepthTex = depthTex;
      this._bloomSceneRT = new THREE.WebGLRenderTarget(fullW, fullH, {
        type: texType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        depthTexture: depthTex,
        stencilBuffer: false,
        samples: 0,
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

      // Pass 4: Next-Gen Cinematic HDR Composite (Real Bloom + Occlusion-Aware Screen-Space God-Rays + Local AO Micro-Contrast + ACES + Subtle Vignette & Film Grain)
      this._bloomCompositeMat = new THREE.ShaderMaterial({
        uniforms: {
          tScene: { value: null },
          uLensCenter: { value: new THREE.Vector2(0.5, 0.5) },
          uLensRadius: { value: 0.0 },
          uLensStrength: { value: 0.0 },
          uLensAspect: { value: 16 / 9 },
          uInvCenter: { value: new THREE.Vector2(0.5, 0.5) },
          uInvRadius: { value: 0.0 },
          uInvAmount: { value: 0.0 },
          uInvAspect: { value: 16 / 9 },
          uCompactAmount: { value: 0.0 },
          uCamMatrix: { value: new THREE.Matrix4() },
          uTanHalf: { value: 0.4142 },
          uCamPos: { value: new THREE.Vector3() },
          uInfColorA: { value: new THREE.Vector3(0.52, 0.35, 0.13) },
          uInfColorB: { value: new THREE.Vector3(0.045, 0.062, 0.105) },
          uInfAmount: { value: 0.0 },
          uInfCell: { value: 3.2 },
          uTwistMode: { value: 0.0 },
          uTwistK: { value: 0.0 },
          uLeafCount: { value: 1.0 },
          uLeafPhase: { value: 0.0 },
          uFieldTKP: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
          uInfLightPos: { value: new THREE.Vector3(0, 0, -55) },
          uHypAmount: { value: 0.0 },
          uPhiStrength: { value: 0.0 },
          uPhiRange: { value: 60.0 },
          uHypCell: { value: 0.16 },
          uHypRadius: { value: 0.050 },
          uApoAmount: { value: 0.0 },
          uApoScale: { value: 1.15 },
          uKleinianAmount: { value: 0.0 },
          uChartObstruction: { value: new THREE.Vector3() },
          tBloom: { value: null },
          tDepth: { value: depthTex },
          uHasDepth: { value: depthTex ? 1.0 : 0.0 },
          uCameraNear: { value: 0.5 },
          uCameraFar: { value: 4000.0 },
          uInHall: { value: 0.0 },
          uAoStrength: { value: 0.82 },
          uStrength: { value: this._bloomStrength },
          uExposure: { value: this.renderer.toneMappingExposure || 1.05 },
          uTexelSize: { value: new THREE.Vector2(1.0 / fullW, 1.0 / fullH) },
          uSunScreenPos: { value: new THREE.Vector2(0.5, 0.92) },
          uGodRayWeight: { value: 0.14 },
          uLocalContrast: { value: 0.16 },
          uVignette: { value: 0.26 },
          uGrain: { value: 0.013 },
          uCinematic: { value: 0.0 },
          uTime: { value: 0.0 },
        },
        vertexShader: fullScreenVert,
        fragmentShader: `
          uniform sampler2D tScene;
          uniform vec2 uLensCenter;   // screen-space uv of the gravitating mass
          uniform float uLensRadius;  // Einstein radius in uv units
          uniform float uLensStrength;
          uniform float uLensAspect;
          uniform vec2 uInvCenter;    // centre of the conformal inversion
          uniform float uInvRadius;   // inversion sphere radius in uv units
          uniform float uInvAmount;   // 0 = identity, 1 = fully inverted
          uniform float uInvAspect;
          uniform float uCompactAmount;   // 0 = infinite plane, 1 = infinity folded into the frame
          uniform mat4 uCamMatrix;    // camera world matrix (ray reconstruction)
          uniform float uTanHalf;     // tan(fov/2)
          uniform vec3 uInfColorA;
          uniform vec3 uInfColorB;
          uniform float uInfAmount;
          uniform float uInfCell;
          uniform float uTwistMode;   // 0 euclidean, 1 Nil, 2 Sol
          uniform float uTwistK;
          uniform float uLeafCount;   // k-fold branched covering around the tower axis
          uniform float uLeafPhase;   // accumulated azimuth, in turns
          uniform vec3 uFieldTKP;     // tower fields: tension, curvature, permeability
          uniform vec3 uCamPos;
          uniform vec3 uInfLightPos;
          uniform float uHypAmount;
          uniform float uPhiStrength;
          uniform float uPhiRange;
          uniform float uHypCell;
          uniform float uHypRadius;
          uniform float uApoAmount;
          uniform float uApoScale;
          uniform float uKleinianAmount;
          uniform vec3 uChartObstruction;
          uniform sampler2D tBloom;
          uniform sampler2D tDepth;
          uniform float uHasDepth;
          uniform float uCameraNear;
          uniform float uCameraFar;
          uniform float uInHall;
          uniform float uAoStrength;
          uniform float uStrength;
          uniform float uExposure;
          uniform vec2 uTexelSize;
          uniform vec2 uSunScreenPos;
          uniform float uGodRayWeight;
          uniform float uLocalContrast;
          uniform float uVignette;
          uniform float uGrain;
          uniform float uCinematic;
          uniform float uTime;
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

          float hash12(vec2 p) {
            vec3 p3 = fract(vec3(p.xyx) * 0.1031);
            p3 += dot(p3, p3.yzx + 33.33);
            return fract((p3.x + p3.y) * p3.z);
          }

          float linearizeDepth(float d) {
            float zNdc = d * 2.0 - 1.0;
            return (2.0 * uCameraNear * uCameraFar) / max(0.0001, (uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear)));
          }

          vec3 sampleFxaa(vec2 uv) {
            vec3 cM  = texture2D(tScene, uv).rgb;
            vec3 cNW = texture2D(tScene, uv + vec2(-uTexelSize.x,  uTexelSize.y)).rgb;
            vec3 cNE = texture2D(tScene, uv + vec2( uTexelSize.x,  uTexelSize.y)).rgb;
            vec3 cSW = texture2D(tScene, uv + vec2(-uTexelSize.x, -uTexelSize.y)).rgb;
            vec3 cSE = texture2D(tScene, uv + vec2( uTexelSize.x, -uTexelSize.y)).rgb;
            vec3 lumaW = vec3(0.299, 0.587, 0.114);
            float lM  = dot(cM,  lumaW);
            float lNW = dot(cNW, lumaW);
            float lNE = dot(cNE, lumaW);
            float lSW = dot(cSW, lumaW);
            float lSE = dot(cSE, lumaW);
            float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
            float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
            if ((lMax - lMin) < max(0.035, lMax * 0.12)) return cM;
            vec2 dir;
            dir.x = -((lNW + lNE) - (lSW + lSE));
            dir.y =  ((lNW + lSW) - (lNE + lSE));
            float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
            float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
            dir = clamp(dir * rcpDirMin, vec2(-4.0), vec2(4.0)) * uTexelSize;
            vec3 rgbA = 0.5 * (
              texture2D(tScene, uv + dir * (1.0 / 3.0 - 0.5)).rgb +
              texture2D(tScene, uv + dir * (2.0 / 3.0 - 0.5)).rgb
            );
            vec3 rgbB = rgbA * 0.5 + 0.25 * (
              texture2D(tScene, uv + dir * -0.5).rgb +
              texture2D(tScene, uv + dir *  0.5).rgb
            );
            float lB = dot(rgbB, lumaW);
            return (lB < lMin || lB > lMax) ? rgbA : rgbB;
          }

          // Gravitational lensing: the deflection of a light ray grazing a mass is
          // alpha = 4GM/(c^2 b) = 2*rs/b, so the sampled position is pushed radially outwards
          // by rs^2/r. Clamped to r*0.92 so the mapping never folds through the centre.
          vec2 lensWarp(vec2 uv) {
            if (uLensStrength < 0.001) return uv;
            vec2 d = uv - uLensCenter;
            d.x *= uLensAspect;
            float r = length(d);
            if (r < 1e-5) return uv;
            float bend = (uLensRadius * uLensRadius) / max(r, uLensRadius * 0.30);
            bend = min(bend, r * 0.60) * uLensStrength;
            vec2 dir = d / r;
            vec2 warped = d - dir * bend;
            warped.x /= uLensAspect;
            return uLensCenter + warped;
          }

          // Conformal inversion through a sphere: I(p) = c + R^2 (p - c) / |p - c|^2.
          // This is a genuine bijection that swaps the inside of the sphere with the outside -
          // the plane(t) turns inside out and the surrounding void is pulled into the centre.
          // The magnitude is clamped so the singular point degrades into a bounded disc instead
          // of tearing the framebuffer, and uInvAmount cross-fades back to identity.
          vec2 invertUv(vec2 uv) {
            if (uInvAmount < 0.001) return uv;
            vec2 d = (uv - uInvCenter) * vec2(uInvAspect, 1.0);
            float r2 = max(dot(d, d), 1e-5);
            float rr = sqrt(r2);
            float R2 = uInvRadius * uInvRadius;
            // Dual-chart partition of unity: w+ = sigma(ln(r/R)), w- = 1 - w+. The forward chart
            // is the identity and is well behaved outside the inversion sphere; the inverted
            // chart is well behaved inside it. Blending them means neither chart is ever the
            // sole authority near its own singular point.
            float wPlus = 1.0 / (1.0 + exp(-3.0 * log(rr / max(uInvRadius, 1e-4))));
            vec2 chartMinus = d * (R2 / r2);
            // Smooth saturation instead of min(): a hard clamp leaves a C0 kink that shows up
            // as a visible ring once the camera moves.
            float m = length(chartMinus);
            chartMinus *= (4.0 * tanh(m * 0.25)) / max(m, 1e-5);
            vec2 chartPlus = d;
            vec2 pos = mix(chartMinus, chartPlus, wPlus * (1.0 - uInvAmount));
            pos.x /= uInvAspect;
            return mix(uv, uInvCenter + pos, uInvAmount);
          }

          float sdBox3(vec3 p, vec3 b) {
            vec3 q = abs(p) - b;
            return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
          }

          // Infinite manifold via domain folding.
          // 1) Large-scale repetition q - cell*round(q/cell) removes any boundary: the space
          //    repeats forever, so flying outward never reaches an edge.
          // 2) Inside each cell a kaleidoscopic IFS (abs-fold + rotate + scale) makes the
          //    structure self-similar at every magnification - the "infinite abyss gear sea".
          // Arcade motif: a tall rounded pier with a cylindrical bore punched through it.
          // Boxes alone read as rubble; a bored pier repeats into an endless colonnade, which
          // is what an "infinite cathedral of gears" actually needs.
          float sdMotif(vec3 q) {
            float pier = sdBox3(q, vec3(0.155, 1.15, 0.155));
            float bore = length(q.xz) - 0.095;
            float shaft = max(pier, -bore);
            // Gear flanges biting into the shaft: three thin discs per column. This is what
            // turns a colonnade into the "endless gear sea" the brief asks for.
            float rings = 1e9;
            for (int k = 0; k < 3; k++) {
              float ry = -0.62 + float(k) * 0.62;
              vec2 dd = vec2(length(q.xz) - 0.238, abs(q.y - ry) - 0.030);
              rings = min(rings, max(dd.x, dd.y));
            }
            return min(shaft, rings) - uFieldTKP.z * 0.012;
          }

          float mapInf(vec3 p, out float iterScale) {
            vec3 q = p;

            // Branched covering around the tower axis (r = 0).
            // The azimuth, in turns, is split into k leaves. Each leaf carries a different
            // domain shift, so orbiting the tower slides the observer into another sheet. The
            // shift is multiplied by sin(2*pi*frac), which is zero on the branch cut, so the two
            // sheets meet continuously and no seam appears at the cut.
            if (uLeafCount > 1.5) {
              float turns = atan(p.z, p.x) / 6.2831853 + uLeafPhase;
              float leafIdx = mod(floor(turns), uLeafCount);
              float frac = turns - floor(turns);
              float warp = sin(frac * 6.2831853);
              vec3 leafShift = vec3(0.37, 0.61, 0.29) * leafIdx;
              q += leafShift * warp * uFieldTKP.z;
            }

            // Tower fields. Tension pinches the lattice toward the axis, curvature feeds the
            // twist rate, permeability opens the cells. Three independent scalars, not one.
            float towerR = length(q.xz);
            q.xz *= 1.0 - uFieldTKP.x * 0.22 * exp(-towerR * 0.35);
            // Thurston geometries as domain transforms. The colonnade, its gears and its
            // furnace are all reused; only the coordinate map changes, which is exactly how
            // these geometries differ from Euclid.
            if (uTwistMode > 0.5 && uTwistMode < 1.5) {
              // Nil (Heisenberg): ds^2 = dx^2 + dy^2 + (dz - x dy)^2. The shear rotates the
              // cross-section with height, so a straight corridor spirals like wrung cloth.
              float a = uTwistK * (1.0 + uFieldTKP.y * 0.6) * q.y;
              float c = cos(a);
              float sn = sin(a);
              q.xz = mat2(c, -sn, sn, c) * q.xz;
            } else if (uTwistMode > 1.5) {
              // Sol: exponential stretch along one axis. Distances blow up in +y and collapse
              // in -y, which is what makes Sol space feel like it is being pulled apart.
              q.y *= exp(clamp(q.y * uTwistK, -2.5, 2.5));
            }
            q = q - uInfCell * round(q / uInfCell);

            // Chart obstruction. The base space is covered by overlapping chart blocks; the
            // transition between neighbouring blocks carries a residual that does not close
            // around a loop, so alternate blocks drift relative to each other. Locally every
            // block is still perfectly Euclidean - the inconsistency only shows globally.
            if (dot(uChartObstruction, uChartObstruction) > 1e-8) {
              float parity = mod(floor((p.x + p.z) / uInfCell), 2.0);
              q += uChartObstruction * parity;
            }
            float s = 1.0;
            // Three folds, not five: at five the motif collapses below a pixel and the whole
            // field aliases into grey noise.
            for (int i = 0; i < 2; i++) {
              q = abs(q) - vec3(0.22, 0.30, 0.22);
              float a = 0.30 + float(i) * 0.21;
              float c = cos(a);
              float sn = sin(a);
              q.xz = mat2(c, -sn, sn, c) * q.xz;
              q *= 1.12;
              s *= 1.12;
            }
            iterScale = s;
            return sdMotif(q) / s;
          }

          vec3 infNormal(vec3 p) {
            float e = 0.004;
            float dummy;
            vec2 h = vec2(e, 0.0);
            return normalize(vec3(
              mapInf(p + h.xyy, dummy) - mapInf(p - h.xyy, dummy),
              mapInf(p + h.yxy, dummy) - mapInf(p - h.yxy, dummy),
              mapInf(p + h.yyx, dummy) - mapInf(p - h.yyx, dummy)
            ));
          }

          vec4 renderInfiniteManifold(vec3 ro, vec3 rd) {
            float t = 1.6;
            float dummy;
            float hitScale = 1.0;
            for (int i = 0; i < 56; i++) {
              vec3 p = ro + rd * t;
              float d = mapInf(p, dummy);
              if (d < 0.0016 * t) {
                vec3 n = infNormal(p);
                float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 3.2);
                float keyLit = clamp(dot(n, normalize(vec3(-0.38, 0.72, 0.30))) * 0.5 + 0.5, 0.0, 1.0);

                // Near cells are warm brass and readable; distance extinguishes them into the
                // deep indigo void. Exponential, not linear: linear leaves the far field a flat
                // grey wall.
                float ext = exp(-t * 0.030);
                vec3 col = mix(uInfColorB, uInfColorA, ext);

                // Furnace at the end of the hall. Pinned to the camera's forward axis so it is
                // always the vanishing point no matter where you look - that is what gives the
                // corridor a focal depth instead of a flat repeat.
                vec3 toL = uInfLightPos - p;
                float dl2 = dot(toL, toL);
                float furnace = 1.0 / (1.0 + dl2 * 0.0022);
                float rimL = clamp(dot(n, normalize(toL)), 0.0, 1.0);
                col += vec3(1.0, 0.70, 0.32) * (furnace * (0.55 + 1.35 * rimL * rimL));
                // Edge-lit: mostly the silhouette and the ridges catch light, the faces stay
                // near-black. This is what separates "etched metal" from "beige rubble".
                // Polished metal: a face turned towards the key light still only reaches ~0.2,
                // otherwise every slab becomes a flat beige panel. Brightness lives on the
                // silhouette and on a tight specular band.
                float spec = pow(clamp(dot(n, normalize(normalize(vec3(-0.38, 0.72, 0.30)) - rd)), 0.0, 1.0), 26.0);
                col *= 0.02 + 0.16 * keyLit * keyLit * keyLit * keyLit + 0.50 * pow(fres, 1.5) * ext;
                col += vec3(1.0, 0.90, 0.68) * spec * 0.55 * ext;
                col += vec3(0.50, 0.66, 0.90) * pow(fres, 2.2) * 0.14 * ext;
                float alpha = clamp(ext * 1.15, 0.0, 1.0) * smoothstep(1.2, 7.0, t);
                return vec4(col, alpha);
              }
              // Sheared / stretched fields are no longer Lipschitz-1; shorten the step or the
              // march tunnels straight through the geometry.
              t += max(d * (uTwistMode > 0.5 ? 0.52 : 0.86), 0.010);
              if (t > 240.0) break;
            }
            return vec4(0.0);
          }

          // ---- Hyperbolic space, H^3 in the Poincare ball -------------------------------
          // The metric is ds^2 = 4|dp|^2 / (1-|p|^2)^2, so a hyperbolic step of length L is a
          // Euclidean step of L*(1-r^2)/2. Geodesics through the centre are straight Euclidean
          // radii, which is why placing the eye at the ball centre lets this march stay exact
          // while remaining a simple straight-line loop.
          //
          // Near |p| = 1 the factor collapses, steps shrink geometrically, and the structure
          // compresses without bound: the hyperbolic horizon. That exponential compression is
          // the visual signature no Euclidean scene can produce.
          // Rings, not balls. In H^3 a lattice of rings reads as an endless arcade of hoops
          // receding to the horizon; spheres just read as polka dots.
          float sdTorusY(vec3 q, float R, float r) {
            vec2 d = vec2(length(q.xz) - R, q.y);
            return length(d) - r;
          }

          float mapBall(vec3 p) {
            // Centre the cells on half-cell offsets so the ball origin (the eye) sits at a cell
            // corner and therefore in empty space. With round() the eye lands inside the first
            // solid and the march terminates at t=0 with zero coverage.
            vec3 q = p - uHypCell * (floor(p / uHypCell) + 0.5);
            return sdTorusY(q, uHypRadius, uHypRadius * 0.26);
          }

          vec3 nBall(vec3 p) {
            float e = uHypRadius * 0.10;
            return normalize(vec3(
              mapBall(p + vec3(e, 0.0, 0.0)) - mapBall(p - vec3(e, 0.0, 0.0)),
              mapBall(p + vec3(0.0, e, 0.0)) - mapBall(p - vec3(0.0, e, 0.0)),
              mapBall(p + vec3(0.0, 0.0, e)) - mapBall(p - vec3(0.0, 0.0, e))
            ));
          }

          vec4 renderHyperbolic(vec3 rd) {
            float t = 0.0;
            float glow = 0.0;
            for (int i = 0; i < 200; i++) {
              vec3 p = rd * t;
              float r2 = dot(p, p);
              if (r2 > 0.9975) break;
              float conf = max(0.5 * (1.0 - r2), 1e-4);
              float d = mapBall(p);
              // Euclidean radius of the local cell tells us how dense the tiling is here.
              float dens = clamp(1.0 - r2, 0.0, 1.0);
              glow += 0.0013 * exp(-d * 30.0) / max(conf, 0.06);
              if (d > 0.0 && d < conf * 0.006) {
                vec3 n = nBall(p);
                float keyLit = clamp(dot(n, normalize(vec3(-0.38, 0.72, 0.30))) * 0.5 + 0.5, 0.0, 1.0);
                float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 2.6);
                float spec = pow(clamp(dot(n, normalize(normalize(vec3(-0.38, 0.72, 0.30)) - rd)), 0.0, 1.0), 30.0);
                // depth: 1 at the eye, 0 at the horizon. Metal warms as it approaches you and
                // dissolves into indigo as it compresses away.
                float depth = 1.0 - r2;
                vec3 col = mix(vec3(0.030, 0.045, 0.080), vec3(0.56, 0.38, 0.15), pow(depth, 1.5));
                col *= 0.04 + 0.20 * pow(keyLit, 4.0) + 0.55 * pow(fres, 1.5);
                col += vec3(1.0, 0.90, 0.68) * spec * 0.60;
                col += vec3(0.50, 0.66, 0.92) * pow(fres, 2.2) * 0.16;
                return vec4(col, smoothstep(0.0, 0.25, depth));
              }
              t += max(d * conf, 0.00035);
            }
            // Missed geometry: return the accumulated hyperbolic haze so the horizon glows.
            // Only a faint rim glow; 200 accumulated taps saturate fast and a grey haze would
            // wash the entire frame instead of reading as distance.
            return vec4(vec3(0.30, 0.38, 0.56) * min(glow, 0.30), min(glow, 0.26));
          }

          // Infinite <-> finite fusion.
          // The world is infinite, the frame is finite. Sampling the scene at a radius
          // r_world = r / (1 - a*r) fits an unbounded span into the frame: as a approaches 1 the
          // screen rim IS infinity and the far field piles up against it. This is the radial law
          // of a stereographic compactification, applied as a continuous cross-fade, so the
          // finite shell and the infinite plane are the same picture at different a.
          vec2 compactUv(vec2 uv) {
            if (uCompactAmount < 0.001) return uv;
            vec2 d = (uv - 0.5) * vec2(uLensAspect, 1.0);
            float r = length(d);
            if (r < 1e-5) return uv;
            float a = clamp(uCompactAmount, 0.0, 0.995) * 0.985;
            float rw = r / max(1.0 - a * r, 1e-3);
            vec2 dir = d / r;
            vec2 o = dir * rw;
            o.x /= uLensAspect;
            return 0.5 + o;
          }

          // Ontological reality as an independent scalar on the base space.
          // Deliberately NOT derived from the w-phase coordinate: the architecture forbids
          // using w as a stand-in for ontology. phi(x) is a function of world position only, so
          // two different strata can sit on the same spatial point - which is exactly what a
          // fibre over a base point means.
          float phiField(vec3 p) {
            float radial = length(p.xz);
            return 1.0 - clamp(radial / max(uPhiRange, 1e-3), 0.0, 1.0);
          }

          // ---- Apollonian sphere packing ------------------------------------------------
          // Sphere inversion iterated with a cube fold. Each iteration maps the current cell to
          // its insphere, so the packing is self-similar at every magnification: bubbles inside
          // bubbles, realm inside realm. Seven folds is the usual quality/throughput balance and
          // is what makes the outer boundary read as a chaotic foam instead of a wall.
          float mapApollonian(vec3 p) {
            float scale = 1.0;
            float d = 1e10;
            vec3 q = p;
            for (int i = 0; i < 7; i++) {
              q = -1.0 + 2.0 * fract(0.5 * q + 0.5);
              float r2 = max(dot(q, q), 1e-6);
              float k = uApoScale / r2;
              q *= k;
              scale *= k;
              d = min(d, abs(length(q) - 1.0) / scale);
            }
            return d;
          }

          vec4 renderApollonian(vec3 ro, vec3 rd) {
            float t = 0.6;
            for (int i = 0; i < 88; i++) {
              vec3 p = ro + rd * t;
              float d = mapApollonian(p);
              if (d < 0.0018 * t) {
                float e = 0.0025;
                vec3 n = normalize(vec3(
                  mapApollonian(p + vec3(e, 0.0, 0.0)) - mapApollonian(p - vec3(e, 0.0, 0.0)),
                  mapApollonian(p + vec3(0.0, e, 0.0)) - mapApollonian(p - vec3(0.0, e, 0.0)),
                  mapApollonian(p + vec3(0.0, 0.0, e)) - mapApollonian(p - vec3(0.0, 0.0, e))
                ));
                float keyLit = clamp(dot(n, normalize(vec3(-0.38, 0.72, 0.30))) * 0.5 + 0.5, 0.0, 1.0);
                float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 2.4);
                float ext = exp(-t * 0.028);
                vec3 col = mix(vec3(0.030, 0.042, 0.075), vec3(0.50, 0.34, 0.14), ext);
                col *= 0.03 + 0.18 * pow(keyLit, 4.0) + 0.55 * pow(fres, 1.4) * ext;
                col += vec3(0.55, 0.70, 0.92) * pow(fres, 2.2) * 0.16 * ext;
                return vec4(col, clamp(ext * 1.2, 0.0, 1.0) * smoothstep(0.8, 5.0, t));
              }
              t += max(d * 0.82, 0.006);
              if (t > 190.0) break;
            }
            return vec4(0.0);
          }

          // ---- Kleinian limit set -------------------------------------------------------
          // Absolute-value folding alternated with sphere inversion is the distance estimator
          // for a Schottky-type group. The accumulation set of such a group is a fractal dust
          // with no interior - the limit set - which is why this reads as scattered points and
          // thin bubbles rather than as solid foam.
          float mapKleinian(vec3 p) {
            float scale = 1.0;
            float d = 1e10;
            vec3 q = p;
            for (int i = 0; i < 9; i++) {
              q = abs(q) - vec3(0.55, 0.35, 0.55);
              float r2 = max(dot(q, q), 1e-5);
              float k = 0.85 / r2;
              q *= k;
              scale *= k;
              d = min(d, (length(q) - 0.62) / scale);
            }
            return d;
          }

          vec4 renderKleinian(vec3 ro, vec3 rd) {
            float t = 0.7;
            for (int i = 0; i < 96; i++) {
              vec3 p = ro + rd * t;
              float d = mapKleinian(p);
              if (d < 0.0016 * t) {
                float e = 0.0022;
                vec3 n = normalize(vec3(
                  mapKleinian(p + vec3(e, 0.0, 0.0)) - mapKleinian(p - vec3(e, 0.0, 0.0)),
                  mapKleinian(p + vec3(0.0, e, 0.0)) - mapKleinian(p - vec3(0.0, e, 0.0)),
                  mapKleinian(p + vec3(0.0, 0.0, e)) - mapKleinian(p - vec3(0.0, 0.0, e))
                ));
                float keyLit = clamp(dot(n, normalize(vec3(-0.38, 0.72, 0.30))) * 0.5 + 0.5, 0.0, 1.0);
                float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 2.8);
                float ext = exp(-t * 0.030);
                vec3 col = mix(vec3(0.028, 0.040, 0.072), vec3(0.46, 0.31, 0.13), ext);
                col *= 0.03 + 0.16 * pow(keyLit, 4.0) + 0.62 * pow(fres, 1.3) * ext;
                col += vec3(0.55, 0.70, 0.92) * pow(fres, 2.4) * 0.18 * ext;
                return vec4(col, clamp(ext * 1.25, 0.0, 1.0) * smoothstep(0.8, 5.0, t));
              }
              t += max(d * 0.80, 0.006);
              if (t > 200.0) break;
            }
            return vec4(0.0);
          }

          void main() {
            vec2 lensUv = compactUv(invertUv(lensWarp(vUv)));
            vec3 baseCol = sampleFxaa(lensUv);

            // Infinite manifold fills the empty void only: it is masked by scene depth so it
            // never draws over the planet or the instrument, and it recedes with distance so
            // the eye reads unbounded space instead of a wall.
            // The stratum is chosen per pixel from phi(x), not from a global switch: the same
            // screen point can belong to a different ontological layer depending on where it
            // sits on the base space.
            float phiSel = 1.0;
            if (uPhiStrength > 0.001) {
              vec3 rdPhi = normalize(mat3(uCamMatrix) *
                vec3((vUv.x * 2.0 - 1.0) * uTanHalf * uLensAspect,
                     (vUv.y * 2.0 - 1.0) * uTanHalf, -1.0));
              phiSel = smoothstep(0.34, 0.66, mix(0.5, phiField(uCamPos + rdPhi * 34.0), uPhiStrength));
            }
            float hypWeight = uHypAmount * phiSel;
            float infWeight = uInfAmount * (1.0 - phiSel);

            if (uKleinianAmount > 0.001 && uHasDepth > 0.5) {
              vec3 rdK = normalize(mat3(uCamMatrix) *
                vec3((vUv.x * 2.0 - 1.0) * uTanHalf * uLensAspect,
                     (vUv.y * 2.0 - 1.0) * uTanHalf, -1.0));
              float skyK = smoothstep(uCameraFar * 0.42, uCameraFar * 0.86,
                                      linearizeDepth(texture2D(tDepth, vUv).r));
              if (skyK > 0.001) {
                vec4 kl = renderKleinian(uCamPos, rdK);
                baseCol = mix(baseCol, kl.rgb, clamp(kl.a * uKleinianAmount * skyK, 0.0, 1.0) * 0.62);
              }
            } else if (uApoAmount > 0.001 && uHasDepth > 0.5) {
              vec3 rdA = normalize(mat3(uCamMatrix) *
                vec3((vUv.x * 2.0 - 1.0) * uTanHalf * uLensAspect,
                     (vUv.y * 2.0 - 1.0) * uTanHalf, -1.0));
              float skyA = smoothstep(uCameraFar * 0.42, uCameraFar * 0.86,
                                      linearizeDepth(texture2D(tDepth, vUv).r));
              if (skyA > 0.001) {
                vec4 apo = renderApollonian(uCamPos, rdA);
                baseCol = mix(baseCol, apo.rgb, clamp(apo.a * uApoAmount * skyA, 0.0, 1.0) * 0.62);
              }
            } else if (hypWeight > 0.001) {
              // Ray from the ball centre through this pixel. Straight Euclidean radius == the
              // geodesic from the centre, so no curvature correction is needed here.
              vec3 rdH = normalize(mat3(uCamMatrix) *
                vec3((vUv.x * 2.0 - 1.0) * uTanHalf * uLensAspect,
                     (vUv.y * 2.0 - 1.0) * uTanHalf,
                     -1.0));
              vec4 hyp = renderHyperbolic(rdH);
              float skyH = 1.0;
              if (uHasDepth > 0.5) {
                float dzH = linearizeDepth(texture2D(tDepth, vUv).r);
                skyH = smoothstep(uCameraFar * 0.42, uCameraFar * 0.86, dzH);
              }
              baseCol = mix(baseCol, hyp.rgb, clamp(hyp.a * hypWeight * skyH, 0.0, 1.0));
            } else if (infWeight > 0.001 && uHasDepth > 0.5) {
              float dz = linearizeDepth(texture2D(tDepth, vUv).r);
              float skyMask = smoothstep(uCameraFar * 0.42, uCameraFar * 0.86, dz);
              if (skyMask > 0.001) {
                vec3 rd = normalize(mat3(uCamMatrix) *
                  vec3((vUv.x * 2.0 - 1.0) * uTanHalf * uLensAspect,
                       (vUv.y * 2.0 - 1.0) * uTanHalf,
                       -1.0));
                vec4 inf = renderInfiniteManifold(uCamPos, rd);
                baseCol = mix(baseCol, inf.rgb, clamp(inf.a * infWeight * skyMask, 0.0, 1.0) * 0.44);
              }
            }

            // 1. True WebGL2 Depth-Buffer GTAO (8-direction horizon occlusion)
            float aoFactor = 1.0;
            float rawDepth = 1.0;
            float linZ = uCameraFar;
            if (uHasDepth > 0.5 && uAoStrength > 0.005) {
              rawDepth = texture2D(tDepth, vUv).r;
              if (rawDepth < 0.99985) {
                linZ = linearizeDepth(rawDepth);
                float rot = hash12(gl_FragCoord.xy) * 6.2831853;
                float radiusPx = mix(5.5, 9.5, uInHall);
                float rangeZ = max(linZ * mix(0.055, 0.095, uInHall), 0.12);
                float occ = 0.0;
                for (int i = 0; i < 8; i++) {
                  float ang = rot + float(i) * 0.78539816;
                  vec2 dVec = vec2(cos(ang), sin(ang)) * uTexelSize;
                  // Near + far ring samples per direction
                  float d1 = texture2D(tDepth, clamp(vUv + dVec * (radiusPx * 0.48), vec2(0.001), vec2(0.999))).r;
                  float d2 = texture2D(tDepth, clamp(vUv + dVec * radiusPx, vec2(0.001), vec2(0.999))).r;
                  float z1 = linearizeDepth(d1);
                  float z2 = linearizeDepth(d2);
                  float diff1 = linZ - z1;
                  float diff2 = linZ - z2;
                  float w1 = smoothstep(rangeZ, 0.0, abs(diff1)) * smoothstep(linZ * 0.0025, rangeZ * 0.32, diff1);
                  float w2 = smoothstep(rangeZ * 1.4, 0.0, abs(diff2)) * smoothstep(linZ * 0.0035, rangeZ * 0.45, diff2);
                  occ += max(w1, w2 * 0.78);
                }
                aoFactor = clamp(1.0 - (occ / 8.0) * uAoStrength * 0.72, 0.44, 1.0);
                // Cool-indigo crevice tint in occluded pockets instead of dead grey
                vec3 aoTint = mix(vec3(0.84, 0.89, 1.0), vec3(1.0), aoFactor);
                baseCol *= aoFactor * aoTint;
              }
            }

            // 2. Subtle screen-space micro-contrast sharpening on silhouettes & stonework
            if (uLocalContrast > 0.001) {
              vec2 off = uTexelSize * 1.35;
              vec3 avgN = (
                texture2D(tScene, vUv + vec2(off.x, 0.0)).rgb +
                texture2D(tScene, vUv - vec2(off.x, 0.0)).rgb +
                texture2D(tScene, vUv + vec2(0.0, off.y)).rgb +
                texture2D(tScene, vUv - vec2(0.0, off.y)).rgb
              ) * 0.25;
              vec3 detail = baseCol - avgN;
              float lumaDiff = dot(detail, vec3(0.299, 0.587, 0.114));
              float creviceBoost = lumaDiff < 0.0 ? 1.25 : 0.70;
              baseCol = max(vec3(0.0), baseCol + detail * uLocalContrast * creviceBoost);
            }

            // 3. Real HDR Optical Bloom
            vec3 bloomCol = texture2D(tBloom, lensUv).rgb;

            // 4. Occlusion-Aware Screen-Space Radial Volumetric God-Rays & Warm Sunlit Air Scattering (Indoors)
            vec3 godRays = vec3(0.0);
            if (uGodRayWeight > 0.001) {
              vec2 delta = (vUv - uSunScreenPos) * (1.0 / 14.0) * mix(0.74, 0.86, uInHall);
              vec2 sampleUv = vUv - delta * hash12(vUv * 512.0 + fract(uTime));
              float decay = 1.0;
              for (int i = 0; i < 14; i++) {
                sampleUv -= delta;
                vec2 clampedUv = clamp(sampleUv, vec2(0.002), vec2(0.998));
                godRays += texture2D(tBloom, clampedUv).rgb * decay;
                decay *= mix(0.86, 0.90, uInHall);
              }
              vec3 rayTint = mix(vec3(1.0), vec3(1.06, 0.98, 0.80), uInHall);
              godRays *= (uGodRayWeight / 14.0) * rayTint;
            }

            // 4b. Depth-weighted creamy champagne-gold sunlit air refraction (8964.jpg: low-saturation warm light veil in center, crisp misty silver-grey at outer colonnade)
            vec3 warmAirScatter = vec3(0.0);
            if (uInHall > 0.5 && uHasDepth > 0.5 && rawDepth < 0.99985) {
              float bgVeil = smoothstep(46.0, 145.0, linZ);
              float midAir = smoothstep(20.0, 115.0, linZ);
              float slantX = vUv.x - (uSunScreenPos.x + (1.0 - vUv.y) * 0.18);
              float beamEnvelope = exp(-pow(slantX / 0.48, 2.0));
              float shaftA = 0.5 + 0.5 * sin(slantX * 24.0 + 0.6);
              float shaftB = 0.5 + 0.5 * sin(slantX * 42.0 - 1.1);
              float shaftPattern = 0.52 + 0.34 * pow(shaftA, 1.7) + 0.18 * pow(shaftB, 2.0);
              float vProfile = smoothstep(0.02, 0.30, vUv.y) * smoothstep(1.02, 0.48, vUv.y);
              vec3 outerAir = vec3(0.24, 0.28, 0.33);
              vec3 innerGoldAir = vec3(0.96, 0.82, 0.54);
              vec3 sunlitGoldAir = mix(outerAir, innerGoldAir, beamEnvelope);
              warmAirScatter = outerAir * bgVeil * 0.30
                             + sunlitGoldAir * midAir * beamEnvelope * vProfile * shaftPattern * 0.54;
            }

            vec3 hallBloomTint = mix(vec3(1.0), vec3(1.06, 0.98, 0.84), uInHall);
            vec3 hdr = baseCol + bloomCol * uStrength * hallBloomTint + godRays + warmAirScatter;
            vec3 mapped = acesFilmic(hdr * uExposure * (1.0 + 0.24 * uCinematic));

            // 5. Cinema S-Curve shadow toe & subtle cool-shadow / warm-highlight split toning
            float lumaM = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
            float toe = smoothstep(0.0, 0.24, lumaM);
            mapped *= mix(0.86, 1.02, toe);
            vec3 splitMild = mix(mapped * vec3(0.94, 0.98, 1.06), mapped * vec3(1.03, 1.00, 0.96), smoothstep(0.18, 0.72, lumaM));
            // Surface-altitude grade: deeper teal shadows, warmer gold highlights, lifted mids.
            vec3 splitCine = mix(mapped * vec3(0.88, 0.97, 1.12), mapped * vec3(1.12, 1.02, 0.86), smoothstep(0.12, 0.62, lumaM));
            mapped = mix(splitMild, splitCine, uCinematic);

            // 6. Cinematic edge vignette & ultra-fine film grain
            vec2 vigUv = (vUv - 0.5) * vec2(1.22, 1.10);
            float vigFactor = smoothstep(0.34, 0.92, length(vigUv)) * uVignette;
            vec3 vigTint = mix(vec3(1.0), mix(vec3(0.96, 0.97, 1.0), vec3(0.92, 0.85, 0.76), uInHall), vigFactor);
            mapped *= (1.0 - vigFactor) * vigTint;

            float grain = (hash12(gl_FragCoord.xy + fract(uTime * 0.37) * 97.0) - 0.5) * uGrain;
            vec3 srgb = clamp(linearToSrgb(max(mapped, vec3(0.0))) + grain, 0.0, 1.0);
            gl_FragColor = vec4(srgb, 1.0);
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
      if (!this._opticalMemoryPass) {
        this._opticalMemoryPass = new OpticalMemoryPass(THREE, this.renderer, fullW, fullH);
      }
    } catch (err) {
      console.warn("[SceneEngine] Bloom pipeline unavailable, falling back to direct render:", err);
      this._bloomFailed = true;
      this._disposeBloomPipeline();
    if (this._opticalMemoryPass) {
      this._opticalMemoryPass.dispose();
      this._opticalMemoryPass = null;
    }
    if (this._poincareShellGroup) {
      this.scene?.remove(this._poincareShellGroup);
      disposeObject3D(this._poincareShellGroup);
      this._poincareShellGroup = null;
      this._poincareShellMats = [];
    }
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


  /**
   * Screen-space gravitational lensing around the planet.
   *
   * The deflection of a ray grazing a mass of Schwarzschild radius rs at impact parameter b is
   * alpha = 2*rs/b, which integrates to a radial pull of rs^2/r on the sampled position - the
   * classic Einstein-ring profile. Doing it in the composite pass means it bends everything
   * already rendered (star field, rings, the planet's own limb) rather than painting a halo on
   * top, which is what the old photon-ring billboard did.
   *
   * Strength ramps in as the camera closes on the planet so the classical orbital view stays
   * untouched, and it never runs when the mass is behind the camera.
   */
  _updateGravitationalLensing() {
    const mat = this._bloomCompositeMat;
    if (!mat || !this.camera) return;
    const u = mat.uniforms;
    const R = (typeof this._getPlanetaryRadius === "function" ? this._getPlanetaryRadius() : 0) || 10.0;
    const camPos = this.camera.position;
    const dist = camPos.length();
    if (!Number.isFinite(dist) || dist <= R * 1.02) {
      u.uLensStrength.value = 0;
      return;
    }

    // Planet centre is the world origin in every planetary backdrop.
    this._lensScratchVec = this._lensScratchVec || new THREE.Vector3();
    const ndc = this._lensScratchVec.set(0, 0, 0).project(this.camera);
    const behind = ndc.z > 1.0;
    const uvx = ndc.x * 0.5 + 0.5;
    const uvy = ndc.y * 0.5 + 0.5;
    if (behind || uvx < -0.6 || uvx > 1.6 || uvy < -0.6 || uvy > 1.6) {
      u.uLensStrength.value = 0;
      return;
    }

    const tanHalf = Math.tan((this.camera.fov * Math.PI) / 360);
    // Apparent angular radius -> uv units (uv spans 1.0 over the full frame height).
    const apparent = (R / dist) / tanHalf * 0.5;
    // Einstein radius sits just outside the limb, where the ring actually forms.
    const einstein = Math.min(0.20, apparent * 0.50);
    // Active band only: hugging the surface has no background left to bend (the warp would
    // just smear the planet's own albedo), and far out the effect is sub-pixel. Between ~2.2R
    // and ~5R is where a real Einstein ring is both visible and readable.
    const distR = dist / R;
    const prox = THREE.MathUtils.smoothstep(distR, 1.45, 2.25) * (1.0 - THREE.MathUtils.smoothstep(distR, 4.6, 7.5));

    u.uLensCenter.value.set(uvx, uvy);
    u.uLensRadius.value = einstein;
    u.uLensAspect.value = Math.max(0.2, this.camera.aspect || 16 / 9);
    u.uLensStrength.value = 0.85 * prox;
  }


  /**
   * Conformal inversion of the whole frame through a sphere centred on the planet.
   *
   * I(p) = c + R^2 (p - c) / |p - c|^2 is a genuine bijection that swaps interior and exterior,
   * so the plane(t) turns inside out and the void around it is dragged into the centre. The old
   * implementation of "topological inversion" only multiplied material alpha by
   * (1 - factor * 0.4), which just faded things out - there was no inversion at all.
   *
   * Driven by the cosmology model's inversionFactor, which the pole-drag UI already writes.
   */
  _updateTopologicalInversion() {
    const mat = this._bloomCompositeMat;
    if (!mat || !this.camera) return;
    const u = mat.uniforms;
    const model = (typeof window !== "undefined" ? window.__cosmologyModel : null) ||
      this._backdropInstance?.getCosmologyModel?.() || null;
    const factor = Math.max(0, Math.min(1, Number(model?.metric?.inversionFactor) || 0));
    if (factor < 0.001) {
      u.uInvAmount.value = 0;
      return;
    }
    const R = (typeof this._getPlanetaryRadius === "function" ? this._getPlanetaryRadius() : 0) || 10.0;
    const dist = this.camera.position.length();
    if (!Number.isFinite(dist) || dist <= R * 1.02) {
      u.uInvAmount.value = 0;
      return;
    }
    this._invScratchVec = this._invScratchVec || new THREE.Vector3();
    const ndc = this._invScratchVec.set(0, 0, 0).project(this.camera);
    if (ndc.z > 1.0) {
      u.uInvAmount.value = 0;
      return;
    }
    const tanHalf = Math.tan((this.camera.fov * Math.PI) / 360);
    const apparent = (R / dist) / tanHalf * 0.5;
    u.uInvCenter.value.set(ndc.x * 0.5 + 0.5, ndc.y * 0.5 + 0.5);
    // Radius tracks the limb so the planet's own disc is what gets swapped outward.
    u.uInvRadius.value = Math.max(0.02, Math.min(0.75, apparent * 1.02));
    u.uInvAspect.value = Math.max(0.2, this.camera.aspect || 16 / 9);
    u.uInvAmount.value = 0.96 * factor;
  }


  /**
   * Infinite manifold: a domain-folded SDF raymarched into the empty void.
   *
   * The previous "infinite" content was a finite 36x36 plane, so the space had an edge. Here
   * the space itself is unbounded: q - cell*round(q/cell) repeats forever (no boundary to fly
   * to) and a 5-fold kaleidoscopic IFS inside each cell keeps the structure self-similar at
   * every magnification. It is depth-masked so it only occupies the sky, never the instrument.
   *
   * Gated on the unfiltered weight: the classical orbital view stays untouched.
   */
  _updateInfiniteManifold(unfilteredWeight) {
    const mat = this._bloomCompositeMat;
    if (!mat || !this.camera) return;
    const u = mat.uniforms;
    let amount = Math.max(0, Math.min(1, Number(unfilteredWeight) || 0));
    if (amount < 0.02) {
      // The unfiltered shell is driven by its own w-phase weight, which is not the same value
      // getUnfilteredWeight() reports. Follow the shell's actual visibility instead.
      const unf = this.scene?.getObjectByName?.("cosmology_model_unfiltered_planes");
      amount = unf && unf.visible ? 1 : 0;
    }
    this._unfilteredShellActive = amount > 0.02;
    u.uInfAmount.value = amount > 0.02 ? Math.min(1, (amount - 0.02) / 0.5) : 0;
    if (u.uInfAmount.value <= 0) return;
    this.camera.updateMatrixWorld();
    u.uCamMatrix.value.copy(this.camera.matrixWorld);
    u.uCamPos.value.copy(this.camera.position);
    u.uTanHalf.value = Math.tan((this.camera.fov * Math.PI) / 360);
    u.uLensAspect.value = Math.max(0.2, this.camera.aspect || 16 / 9);
    // Cell size scales with the local scene scale so the structure never looks like wallpaper.
    const R = (typeof this._getPlanetaryRadius === "function" ? this._getPlanetaryRadius() : 0) || 10.0;
    u.uInfCell.value = Math.max(0.9, R * 0.24);
    u.uTwistMode.value = this._twistMode || 0;
    u.uTwistK.value = this._twistK || 0;

    // Branched covering: accumulate the camera's azimuth so orbiting the tower advances the
    // leaf index. k is configurable; the branch cut stays seam-free by construction.
    this._leafPhase = (this._leafPhase || 0) + (this._lastFrameDt || 0.016) * 0.06;
    u.uLeafPhase.value = this._leafPhase;
    u.uLeafCount.value = Number(this._leafCount) || 3;

    // Cech obstruction: accumulate a residual every time the camera completes a turn around
    // the tower axis. Because it is never subtracted back, the world does not return to its
    // starting configuration - that residual IS the non-trivial cohomology class.
    const camAz = Math.atan2(this.camera.position.z, this.camera.position.x);
    if (this._lastAzimuth === null) {
      this._lastAzimuth = camAz;
    } else {
      let dAz = camAz - this._lastAzimuth;
      if (dAz > Math.PI) dAz -= Math.PI * 2;
      if (dAz < -Math.PI) dAz += Math.PI * 2;
      this._lastAzimuth = camAz;
      if (this._chartResidual) {
        this._chartAccum += dAz * this._chartResidual / (Math.PI * 2);
      }
    }
    u.uChartObstruction.value.set(this._chartAccum * 0.5, 0.0, this._chartAccum * 0.5);

    // Tower three fields. Derived from the collapse state so a failing tower genuinely pinches
    // space (tension up), bends it (curvature up) and opens its pores (permeability up).
    const collapse = Math.max(0, Math.min(1, Number(this._backdropInstance?.getTowerCollapse?.()) || 0));
    const tkp = u.uFieldTKP.value;
    tkp.x = 0.35 + 0.65 * collapse;          // tension
    tkp.y = 0.20 + 0.80 * collapse;          // curvature
    tkp.z = 0.25 + 0.75 * collapse;          // permeability
    // Furnace sits down the view axis, so the colonnade always recedes towards light.
    this._infFwd = this._infFwd || new THREE.Vector3();
    this.camera.getWorldDirection(this._infFwd);
    u.uInfLightPos.value.copy(this.camera.position).addScaledVector(this._infFwd, 55);
  }


  /**
   * Weight of the hyperbolic (H^3 Poincare ball) void renderer, 0..1.
   *
   * Exposed so the unfiltered / cognitive UI can cross-fade into curved space instead of
   * switching modes. The march itself lives in the composite shader; this only feeds uniforms.
   */
  setHyperbolicWeight(weight) {
    this._hyperbolicWeight = Math.max(0, Math.min(1, Number(weight) || 0));
    return this._hyperbolicWeight;
  }

  getHyperbolicWeight() {
    return this._hyperbolicWeight || 0;
  }

  _updateHyperbolic() {
    const mat = this._bloomCompositeMat;
    if (!mat || !this.camera) return;
    const u = mat.uniforms;
    const w = this._hyperbolicWeight || 0;
    u.uHypAmount.value = w > 0.001 ? w : 0;
    if (u.uHypAmount.value <= 0) return;
    this.camera.updateMatrixWorld();
    u.uCamMatrix.value.copy(this.camera.matrixWorld);
    u.uTanHalf.value = Math.tan((this.camera.fov * Math.PI) / 360);
    u.uLensAspect.value = Math.max(0.2, this.camera.aspect || 16 / 9);
  }


  /**
   * Select the Thurston geometry of the infinite manifold.
   *   0 = Euclidean colonnade, 1 = Nil (helical shear), 2 = Sol (exponential stretch).
   * `k` scales the twist/stretch rate.
   */
  setManifoldTwist(mode, k = 0.35) {
    this._twistMode = Math.max(0, Math.min(2, Number(mode) || 0));
    this._twistK = Math.max(-1.5, Math.min(1.5, Number(k) || 0));
    return { mode: this._twistMode, k: this._twistK };
  }


  /**
   * Infinite <-> finite fusion, 0..1.
   *
   * 0 keeps the ordinary perspective view. As it rises, the composite samples the scene at
   * r/(1 - a*r), which packs an unbounded span of world into the frame: the far field piles up
   * against the rim until the rim itself is infinity. The finite shell and the infinite plane
   * are then the same image, just at different values of the compaction factor.
   */
  setCompactification(amount) {
    this._compactAmount = Math.max(0, Math.min(1, Number(amount) || 0));
    return this._compactAmount;
  }

  getCompactification() {
    return this._compactAmount || 0;
  }


  /**
   * Equation nebula + planetary interior (ghost gears, ocular nodes, ratchet stepping).
   *
   * Both modules were written but never referenced, so the spec's equation-nebula, ratchet
   * curve and cutaway-interior state did not exist on screen. They are created lazily and stay
   * invisible unless the unfiltered state is active, which keeps the W=0 classical view at zero
   * extra draw calls.
   */
  _ensureUnfilteredExtras() {
    if (this._unfilteredExtras || !this.scene) return this._unfilteredExtras;
    try {
      const R = (typeof this._getPlanetaryRadius === "function" ? this._getPlanetaryRadius() : 0) || 10.0;
      const nebula = createMathematicalNebulaLayer({
        innerRadius: R * 1.15,
        outerRadius: R * 4.2,
      });
      const interior = createPlanetaryInteriorShell({ radius: R * 1.04 });
      nebula.object3D.visible = false;
      interior.object3D.visible = false;
      nebula.object3D.name = "equation_nebula_layer";
      interior.object3D.name = "planetary_interior_shell";
      this.scene.add(nebula.object3D);
      this.scene.add(interior.object3D);
      this._unfilteredExtras = { nebula, interior, time: 0 };
    } catch (err) {
      console.warn("unfiltered extras unavailable", err);
      this._unfilteredExtras = { failed: true };
    }
    return this._unfilteredExtras;
  }

  _updateUnfilteredExtras(dt, unfilteredWeight) {
    const x = this._ensureUnfilteredExtras();
    if (!x || x.failed) return;
    const active = unfilteredWeight > 0.02;
    // The interior shell is a penetration / cutaway state, not general unfiltered furniture.
    // Left visible at all times it becomes a large translucent sphere that swallows the void
    // layers behind it, which is exactly what was hiding the new strata.
    const R = (typeof this._getPlanetaryRadius === "function" ? this._getPlanetaryRadius() : 0) || 10.0;
    const dist = this.camera ? this.camera.position.length() : R * 99;
    const penetrating = dist < R * 3.4 || Boolean(this._interiorCutaway);
    x.nebula.object3D.visible = active;
    x.interior.object3D.visible = active && penetrating;
    if (!active) return;
    x.time += Math.max(0, Math.min(0.1, dt || 0.016));
    const fade = Math.min(1, (unfilteredWeight - 0.02) / 0.4);
    updateMathematicalNebulaLayer(x.nebula, {
      time: x.time,
      // Cap well below 1: at full opacity this shell reads as one smooth blue bubble that
      // hides every void layer behind it. As a thin veil the strata show through.
      opacity: fade * 0.32,
      // Decoding wave sweeps slowly across the shell, condensing the complex-potential cloud.
      decodeWavePhase: Math.sin(x.time * 0.22),
    });
    // Ratchet stepping: the wheels advance in discrete clicks with a decaying recoil, never
    // continuously - this is the "clicking, not ticking" motion the spec calls for.
    const ratchet = evalRatchetAngle(x.time, 1.6, 0.35, 0.032);
    if (x.interior.object3D.visible) {
      updatePlanetaryInteriorShell(x.interior, {
        time: x.time,
        crustIntegrity: 1.0 - 0.85 * fade,
        cutawayMode: fade > 0.5 ? 1 : 0,
      });
    }
    x.lastRatchet = ratchet;
  }


  /** Branched-covering leaf count around the tower axis. 1 disables the effect. */
  setLeafCount(k) {
    this._leafCount = Math.max(1, Math.min(8, Math.round(Number(k) || 1)));
    return this._leafCount;
  }


  /**
   * Apollonian sphere-packing void renderer, 0..1.
   *
   * Self-similar under sphere inversion, so the boundary is chaotic foam at every scale rather
   * than a noise-textured wall. Takes precedence over the hyperbolic and manifold strata.
   */
  setApollonianWeight(weight) {
    this._apoAmount = Math.max(0, Math.min(1, Number(weight) || 0));
    return this._apoAmount;
  }

  getApollonianWeight() {
    return this._apoAmount || 0;
  }


  /**
   * Kleinian limit-set void renderer, 0..1.
   *
   * Distance estimate for a Schottky-type group: fold, invert, repeat. The accumulation set is
   * a dust with empty interior, so it reads as scattered thin bubbles rather than solid foam.
   */
  setKleinianWeight(weight) {
    this._kleinianAmount = Math.max(0, Math.min(1, Number(weight) || 0));
    return this._kleinianAmount;
  }

  getKleinianWeight() {
    return this._kleinianAmount || 0;
  }

  /**
   * Cech cohomology obstruction: a transition between overlapping charts that does NOT close
   * when the observer walks a loop. The residual is a non-trivial class in H^1 of the base
   * space, and the visible consequence is that local geometry is always plausible while the
   * global arrangement can never be reassembled.
   *
   * `residual` is added per full turn of the camera around the tower axis and is never
   * subtracted back, so the world drifts relative to itself with every orbit.
   */
  setChartObstruction(residual) {
    this._chartResidual = Number(residual) || 0;
    return this._chartResidual;
  }


  /** Force the interior cutaway state on, independent of camera distance. */
  setInteriorCutaway(enabled) {
    this._interiorCutaway = Boolean(enabled);
    return this._interiorCutaway;
  }

  _renderFrame() {
    const useBloom =
      this._bloomReady &&
      !this._bloomFailed &&
      !this._transparentCanvas &&
      this._bloomStrength > 0.001;

    const nestedPortalActive = Boolean(this._nestedPortal && this._nestedPortalMode !== "off");
    if (!useBloom) {
      if (nestedPortalActive) {
        if (!this._nestedPortal.state.immersed) {
          this.renderer.setRenderTarget(this._nestedPortal.portalFBO);
          this.renderer.clear(true, true, false);
          this.renderer.render(this._nestedPortal.interiorScene, this._nestedPortal.interiorCamera);
          this.renderer.setRenderTarget(null);
          this.renderer.render(this.scene, this.camera);
        } else {
          this.renderer.setRenderTarget(null);
          this.renderer.render(this._nestedPortal.interiorScene, this._nestedPortal.interiorCamera);
        }
        return;
      }
      this.renderer.render(this.scene, this.camera);
      return;
    }

    try {
      const halfW = Math.max(1, this._bloomPingRT.width);
      const halfH = Math.max(1, this._bloomPingRT.height);

      // 0. Optional plugin mirror/reflection pre-pass & Nested Brass Cosmos portal FBO pass
      if (nestedPortalActive && !this._nestedPortal.state.immersed) {
        this.renderer.setRenderTarget(this._nestedPortal.portalFBO);
        this.renderer.clear(true, true, false);
        this.renderer.render(this._nestedPortal.interiorScene, this._nestedPortal.interiorCamera);
      } else if (!nestedPortalActive && this._backdropInstance && typeof this._backdropInstance.renderPrePass === "function") {
        this._backdropInstance.renderPrePass(this.renderer, this.scene, this.camera);
      }

      // 1. Render main 3D scene (or immersed nested macro interior) into linear HDR RT
      this.renderer.setRenderTarget(this._bloomSceneRT);
      this.renderer.clear();
      if (nestedPortalActive && this._nestedPortal.state.immersed) {
        this.renderer.render(this._nestedPortal.interiorScene, this._nestedPortal.interiorCamera);
      } else {
        const _tcSqueeze = this._backdropInstance?.getTowerCollapse?.() || 0.0;
        const _origProj0 = this.camera.projectionMatrix.elements[0];
        if (_tcSqueeze > 0.005) {
          this.camera.projectionMatrix.elements[0] = _origProj0 * (1.0 + 0.16 * _tcSqueeze);
        }
        this.renderer.render(this.scene, this.camera);
        if (_tcSqueeze > 0.005) {
          this.camera.projectionMatrix.elements[0] = _origProj0;
        }
      }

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
      this._bloomCompositeMat.uniforms.tDepth.value = this._bloomSceneRT.depthTexture || null;
      this._bloomCompositeMat.uniforms.uHasDepth.value = this._bloomSceneRT.depthTexture ? 1.0 : 0.0;
      this._bloomCompositeMat.uniforms.uCameraNear.value = this.camera ? this.camera.near : 0.5;
      this._bloomCompositeMat.uniforms.uCameraFar.value = this.camera ? this.camera.far : 4000.0;
      const unfW = this._backdropInstance?.getUnfilteredWeight?.() || 0.0;
      const isHall = Boolean(this._inOrreryHall) && unfW < 0.35;
      const effectiveLabelsVisible = Boolean(this._labelsVisible) && !isHall && unfW < 0.35;
      if (this.labelRenderer?.domElement && this._lastEffectiveLabelsVisible !== effectiveLabelsVisible) {
        this._lastEffectiveLabelsVisible = effectiveLabelsVisible;
        this.labelRenderer.domElement.style.display = effectiveLabelsVisible ? "" : "none";
      }
      const inUnfMode = unfW > 0.35;
      if (this._lastUnfLayerSuppress !== inUnfMode) {
        this._lastUnfLayerSuppress = inUnfMode;
        if (this.contentGroup) this.contentGroup.visible = !inUnfMode;
        if (this.overlayGroup) this.overlayGroup.visible = !inUnfMode;
        if (this.conceptualGroup) this.conceptualGroup.visible = inUnfMode ? false : Boolean(this._conceptualVisible);
        if (this.unanchoredGroup) this.unanchoredGroup.visible = inUnfMode ? false : Boolean(this._unanchoredVisible);
        if (this.selectionRing && inUnfMode) this.selectionRing.visible = false;
      }
      this._updateGravitationalLensing();
      this._updateTopologicalInversion();
      this._updateInfiniteManifold(unfW);
      this._updateUnfilteredExtras(this._lastFrameDt || 0.016, Math.max(unfW, this._unfilteredShellActive ? 1 : 0));
      this._updateHyperbolic();
      if (this._bloomCompositeMat) {
        this._bloomCompositeMat.uniforms.uCompactAmount.value = this._compactAmount || 0;
        this._bloomCompositeMat.uniforms.uApoAmount.value = this._apoAmount || 0;
        this._bloomCompositeMat.uniforms.uKleinianAmount.value = this._kleinianAmount || 0;
      }
      this._bloomCompositeMat.uniforms.uInHall.value = isHall ? 1.0 : 0.0;
      this._bloomCompositeMat.uniforms.uAoStrength.value = isHall ? 0.92 : 0.78;
      this._bloomCompositeMat.uniforms.uStrength.value = isHall ? 0.50 : Math.max(0.18, this._bloomStrength * 0.82);
      this._bloomCompositeMat.uniforms.uExposure.value = isHall ? 1.08 : (this.renderer.toneMappingExposure || 1.08);
      this._bloomCompositeMat.uniforms.uTexelSize.value.set(1.0 / Math.max(1, this._bloomSceneRT.width), 1.0 / Math.max(1, this._bloomSceneRT.height));
      this._bloomCompositeMat.uniforms.uLocalContrast.value = isHall ? 0.12 : 0.20;
      const tcSing = this._backdropInstance?.getTowerCollapse?.() || 0.0;
      this._bloomCompositeMat.uniforms.uGodRayWeight.value = unfW > 0.35 ? 0.04 : ((isHall ? 1.15 : 0.12) + tcSing * 0.95);
      this._bloomCompositeMat.uniforms.uStrength.value = unfW > 0.35 ? 0.22 : ((isHall ? 0.50 : Math.max(0.18, this._bloomStrength * 0.82)) + tcSing * 0.28);
      this._bloomCompositeMat.uniforms.uVignette.value = unfW > 0.35 ? 0.12 : ((isHall ? 0.42 : 0.18) + tcSing * 0.16);
      this._bloomCompositeMat.uniforms.uGrain.value = isHall ? 0.015 : 0.011;
      this._bloomCompositeMat.uniforms.uCinematic.value = isHall ? 0.0 : (this._surfaceCloseFactor || 0.0);
      this._bloomCompositeMat.uniforms.uTime.value = this._elapsed || 0.0;
      if (tcSing > 0.05) {
        this._bloomCompositeMat.uniforms.uSunScreenPos.value.set(0.5, 0.52);
      } else if (isHall) {
        this._bloomCompositeMat.uniforms.uSunScreenPos.value.set(0.42, 0.95);
      } else if (this.keyLight) {
        const sunW = this.keyLight.position.clone().normalize().multiplyScalar(1000.0);
        sunW.project(this.camera);
        const sx = Math.max(-0.2, Math.min(1.2, sunW.x * 0.5 + 0.5));
        const sy = Math.max(0.1, Math.min(1.2, sunW.y * 0.5 + 0.5));
        this._bloomCompositeMat.uniforms.uSunScreenPos.value.set(sx, sy);
      }
      this._bloomQuadMesh.material = this._bloomCompositeMat;
      const useOpticalPass = Boolean(this._opticalMemoryPass && this._opticalMemoryPass.isActive());
      if (useOpticalPass) {
        this.renderer.setRenderTarget(this._opticalMemoryPass.getInputRenderTarget());
        this.renderer.render(this._bloomQuadScene, this._bloomQuadCam);
        this._opticalMemoryPass.renderComposite(
          this.renderer,
          this._bloomSceneRT.texture,
          this._bloomSceneRT.depthTexture || null,
          this.camera,
          this._elapsed || 0.0
        );
      } else {
        this.renderer.setRenderTarget(null);
        this.renderer.render(this._bloomQuadScene, this._bloomQuadCam);
        if (this._opticalMemoryPass && (Math.floor((this._elapsed || 0) * 60) % 3 === 0)) {
          this._opticalMemoryPass.renderComposite(
            this.renderer,
            this._bloomSceneRT.texture,
            this._bloomSceneRT.depthTexture || null,
            this.camera,
            this._elapsed || 0.0
          );
        }
      }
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

  setCameraPresets(presets) {
    this._cameraPresets = Array.isArray(presets) ? presets : [];
  }

  _applySunDirectionToLights(dirVec) {
    if (!dirVec || !this.keyLight) return;
    const dist = Math.max(36, (Number(this._contentRadius) || 12) * 2.2);
    this.keyLight.position.copy(dirVec).multiplyScalar(dist);
    if (this.fillLight) {
      this.fillLight.position.set(
        -dirVec.x * dist * 0.72,
        Math.max(0.25, -dirVec.y * 0.45 + 0.35) * dist * 0.72,
        -dirVec.z * dist * 0.72
      );
    }
  }

  setSunDirection(vec3, immediate = false) {
    let nextVec = null;
    if (!vec3) {
      if (this._defaultSunDirection) nextVec = this._defaultSunDirection.clone();
    } else if (vec3.isVector3 && vec3.lengthSq() > 1e-6) {
      nextVec = vec3.clone().normalize();
    } else if (Array.isArray(vec3) && vec3.length >= 3) {
      const v = new THREE.Vector3(Number(vec3[0]) || 0, Number(vec3[1]) || 0, Number(vec3[2]) || 0);
      if (v.lengthSq() > 1e-6) nextVec = v.normalize();
    }
    if (!nextVec) return;

    this._targetSunDirection = nextVec;
    if (!this._currentSunDirection || immediate) {
      this._currentSunDirection = nextVec.clone();
      this._fromSunDirection = nextVec.clone();
      this._sunTransitionStartMs = -1;
      this._applySunDirectionToLights(this._currentSunDirection);
    } else {
      this._fromSunDirection = this._currentSunDirection.clone();
      this._sunTransitionStartMs = performance.now();
    }
    if (this._backdropInstance && typeof this._backdropInstance.setSunDirection === "function") {
      try {
        this._backdropInstance.setSunDirection([nextVec.x, nextVec.y, nextVec.z], Boolean(immediate));
      } catch {
        /* non-fatal backdrop sun direction guard */
      }
    }
  }

  _resolvePresetSunDirection(goalPos, goalTarget) {
    if (!Array.isArray(this._cameraPresets) || this._cameraPresets.length === 0) return undefined;
    for (let i = 0; i < this._cameraPresets.length; i++) {
      const pr = this._cameraPresets[i];
      if (!pr || !Array.isArray(pr.position) || !Array.isArray(pr.target)) continue;
      const dp = Math.hypot(
        goalPos.x - (Number(pr.position[0]) || 0),
        goalPos.y - (Number(pr.position[1]) || 0),
        goalPos.z - (Number(pr.position[2]) || 0)
      );
      const dt = Math.hypot(
        goalTarget.x - (Number(pr.target[0]) || 0),
        goalTarget.y - (Number(pr.target[1]) || 0),
        goalTarget.z - (Number(pr.target[2]) || 0)
      );
      if (dp < 0.08 && dt < 0.08) {
        if (Array.isArray(pr.sun_direction) && pr.sun_direction.length >= 3) {
          return pr.sun_direction;
        }
        return this._defaultSunDirection ? [this._defaultSunDirection.x, this._defaultSunDirection.y, this._defaultSunDirection.z] : null;
      }
    }
    return undefined;
  }

  _updateDynamicSunLighting() {
    if (!this._targetSunDirection || !this._currentSunDirection) return;
    const dot = this._currentSunDirection.dot(this._targetSunDirection);
    if (dot >= 0.99998) return;
    let u = 1.0;
    if (this._sunTransitionStartMs >= 0) {
      u = Math.max(0, Math.min(1, (performance.now() - this._sunTransitionStartMs) / 850));
      u = u * u * (3 - 2 * u);
    }
    const base = this._fromSunDirection || this._currentSunDirection;
    if (u >= 0.999) {
      this._currentSunDirection.copy(this._targetSunDirection);
      this._sunTransitionStartMs = -1;
    } else if (base.dot(this._targetSunDirection) < -0.995) {
      this._sunTmpVec.set(-base.z, 0.25, base.x).normalize();
      this._currentSunDirection.copy(base).lerp(this._sunTmpVec, u * 0.5).lerp(this._targetSunDirection, u).normalize();
    } else {
      this._currentSunDirection.copy(base).lerp(this._targetSunDirection, u).normalize();
    }
    this._applySunDirectionToLights(this._currentSunDirection);
  }

  flyCameraTo(position, target, duration = 0.95, easing = "quintInOut", options = null) {
    if (Number(duration) <= 0.01) {
      this._opticalMemoryPass?.resetCameraTracking?.();
    }
    const toVec = (v, fallback) => {
      if (v && v.isVector3) return v.clone();
      if (Array.isArray(v) && v.length >= 3) {
        return new THREE.Vector3(Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0);
      }
      return fallback.clone();
    };
    const goalPos = toVec(position, this.camera.position);
    const goalTarget = toVec(target, this.controls.target);
    const explicitSun = options?.sun_direction ?? options?.sunDirection;
    const resolvedSun = explicitSun !== undefined ? explicitSun : this._resolvePresetSunDirection(goalPos, goalTarget);
    if (resolvedSun !== undefined) {
      this.setSunDirection(resolvedSun, duration <= 0);
    }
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
      this.camera.updateMatrixWorld();
      this._cameraAnim = null;
      this._labelsDirty = true;
      this._updateLabelLOD(true);
      this.labelRenderer.render(this.scene, this.camera);
      return;
    }
    this._labelsDirty = true;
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

    // Branch isolation: the adjacent-reality branch shares the same world space but none of its
    // landmarks exist there. Any prime-branch place name still floating over the everted sphere is
    // a straight-up leak, so labels are suppressed wholesale while the eversion shell is active.
    if (this._eversionActive) {
      for (const entry of this._labelEntries) {
        if (!entry.obj || !entry.element) continue;
        entry.element.classList.add("is-lod-hidden");
        entry.element.style.display = "none";
        entry.wasVisible = false;
      }
      return;
    }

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
    this.camera.updateMatrixWorld();
    const worldPos = new THREE.Vector3();
    const projected = new THREE.Vector3();
    const camForward = new THREE.Vector3();
    const toLabel = new THREE.Vector3();
    this.camera.getWorldDirection(camForward);

    // Generic ray-sphere & planetary horizon label occlusion (driven purely by backdrop_spec.params)
    const isPlanetary = this._isPlanetaryCdlodActive();
    const planetR = isPlanetary ? this._getPlanetaryRadius() : 0;
    const camLen = isPlanetary ? camPos.length() : 0;
    const camAlt = isPlanetary ? camLen - planetR : Infinity;
    const invCamLen = isPlanetary && camLen > 1e-5 ? 1 / camLen : 0;
    const camDirX = camPos.x * invCamLen;
    const camDirY = camPos.y * invCamLen;
    const camDirZ = camPos.z * invCamLen;
    const exactHorizonCos = isPlanetary ? planetR / Math.max(camLen, planetR * 1.001) : -2.0;
    const horizonCos = isPlanetary
      ? Math.min(0.992, exactHorizonCos + (camAlt > planetR * 0.12 ? 0.018 : 0.006))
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
      entry.element.style.display = "none";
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

      // Strict behind-camera hemisphere rejection prior to perspective divide
      toLabel.subVectors(worldPos, camPos);
      if (toLabel.dot(camForward) <= 0.001) {
        hideEntry(entry);
        continue;
      }

      projected.copy(worldPos).project(this.camera);

      // Behind camera or outside frustum
      if (
        !Number.isFinite(projected.x) ||
        !Number.isFinite(projected.y) ||
        !Number.isFinite(projected.z) ||
        projected.z > 1.0 ||
        projected.z < -1.0 ||
        Math.abs(projected.x) > 1.0 ||
        Math.abs(projected.y) > 1.0
      ) {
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
        el.style.display = "";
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
      spaceBlend = this._eversionActive ? 1.0 : (1.0 - THREE.MathUtils.smoothstep(cathedralFade, 0.0, 0.7));
    }

    const unfBgWeight = this._backdropInstance?.getUnfilteredWeight?.() || 0.0;
    if (
      Math.abs(spaceBlend - this._lastSpaceBgBlend) < 0.002 &&
      Math.abs(unfBgWeight - (this._lastUnfilteredBgWeight || 0.0)) < 0.002
    ) return;
    this._lastSpaceBgBlend = spaceBlend;
    this._lastUnfilteredBgWeight = unfBgWeight;
    if (this.keyLight) {
      const isPlanetary = this._isPlanetaryCdlodActive();
      const camAlt = isPlanetary ? Math.max(0, this.camera.position.length() - this._getPlanetaryRadius()) : 999;
      const wantShadow = (isPlanetary && camAlt < 7.5) || spaceBlend < 0.65;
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
    if (unfBgWeight > 0.002) {
      if (!this._bgObsidianColor) this._bgObsidianColor = new THREE.Color(0x020306);
      this._bgBlendColor.lerp(this._bgObsidianColor, unfBgWeight);
    }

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
      this.scene.fog.density = normalDensity * (1.0 - spaceBlend * 0.94) * (1.0 - unfBgWeight);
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
    this._perfFrameEmaMs = 16.7;
    this._perfLastTs = 0;
    this._perfLastDprAdjustTs = 0;
    this._perfMaxDpr = Math.min(window.devicePixelRatio || 1, 1.35);
    this._perfMinDpr = 0.75;
    this._perfCurrentDpr = Math.min(window.devicePixelRatio || 1, 1.2);
    this._framesRendered = 0;
    this._bootGateArmed = false;
    this._bootGateLifted = false;
    this._hyperbolicWeight = 0;
    this._compactAmount = 0;
    this._apoAmount = 0;
    this._kleinianAmount = 0;
    this._chartResidual = 0;
    this._chartAccum = 0;
    this._lastAzimuth = null;
    if (this.renderer) {
      this.renderer.setPixelRatio(this._perfCurrentDpr);
    }

    const tick = (now) => {
      this._rafId = requestAnimationFrame(tick);
      if (this._perfLastTs > 0) {
        const dt = Math.min(Math.max(now - this._perfLastTs, 4), 120);
        this._perfFrameEmaMs = this._perfFrameEmaMs * 0.9 + dt * 0.1;
        if (this.renderer && now - this._perfLastDprAdjustTs > 900) {
          if (this._perfFrameEmaMs > 30 && this._perfCurrentDpr > this._perfMinDpr) {
            this._perfCurrentDpr = Math.max(this._perfMinDpr, +(this._perfCurrentDpr - 0.15).toFixed(2));
            this.renderer.setPixelRatio(this._perfCurrentDpr);
            this._perfLastDprAdjustTs = now;
          } else if (this._perfFrameEmaMs < 18 && this._perfCurrentDpr < this._perfMaxDpr) {
            this._perfCurrentDpr = Math.min(this._perfMaxDpr, +(this._perfCurrentDpr + 0.1).toFixed(2));
            this.renderer.setPixelRatio(this._perfCurrentDpr);
            this._perfLastDprAdjustTs = now;
          }
        }
      }
      this._perfLastTs = now;
      this._animate(now);
    };

    this._rafId = requestAnimationFrame(tick);
  }


  _updatePlanetarySurfaceLighting() {
    if (!this._isPlanetaryCdlodActive() || !this.keyLight || !this.controls) return;
    const planetR = this._getPlanetaryRadius();
    if (!Number.isFinite(planetR) || planetR <= 0) return;
    const camAlt = Math.max(0.05, this.camera.position.length() - planetR);
    const closeFactor = 1.0 - THREE.MathUtils.smoothstep(camAlt, 0.75, 5.6);

    if (!this._surfLightScratch) {
      this._surfLightScratch = {
        sunDir: new THREE.Vector3(),
        localUp: new THREE.Vector3(),
        sunTan: new THREE.Vector3(),
        pinnedSun: new THREE.Vector3(),
        lightRight: new THREE.Vector3(),
        lightUp: new THREE.Vector3(),
        upRef: new THREE.Vector3(0, 1, 0),
        snappedTgt: new THREE.Vector3(),
        warmSun: new THREE.Color(0xffcf99),
        baseSun: new THREE.Color(),
        skyTint: new THREE.Color(0x7c9fcb),
        groundTint: new THREE.Color(0x1e2a30),
        aerialCol: new THREE.Color(0x34596f),
        lastShadowTgt: new THREE.Vector3(1e9, 1e9, 1e9),
        lastShadowSun: new THREE.Vector3(1e9, 1e9, 1e9),
        lastShadowHalfExt: -1,
      };
    }
    const scScratch = this._surfLightScratch;
    const rawSun = this._currentSunDirection || this._defaultSunDirection;
    if (rawSun) {
      scScratch.sunDir.copy(rawSun).normalize();
    } else {
      scScratch.sunDir.set(0.66, 0.48, 0.58).normalize();
    }
    const sunDir = scScratch.sunDir;

    // Cinematic golden-hour sun: at surface altitude the sun's elevation above the local
    // horizon is pinned to a low raking angle so long shadows and warm relief are always
    // present. Azimuth is untouched, and the pin fades out toward the terminator so the
    // night side stays dark.
    let surfaceSunPinned = false;
    if (closeFactor > 0.005 && Number.isFinite(this.surfaceSunElevationDeg)) {
      const tgtUp = scScratch.localUp.copy(this.controls.target).normalize();
      const sinRaw = THREE.MathUtils.clamp(sunDir.dot(tgtUp), -1, 1);
      const rawElev = Math.asin(sinRaw);
      const pin = THREE.MathUtils.smoothstep(rawElev, 0.05, 0.2) * closeFactor;
      if (pin > 0.001) {
        const want = THREE.MathUtils.degToRad(this.surfaceSunElevationDeg);
        scScratch.sunTan.copy(sunDir).addScaledVector(tgtUp, -sinRaw);
        if (scScratch.sunTan.lengthSq() < 1e-8) {
          scScratch.sunTan.set(1, 0, 0).addScaledVector(tgtUp, -tgtUp.x);
        }
        scScratch.sunTan.normalize();
        scScratch.pinnedSun
          .copy(scScratch.sunTan)
          .multiplyScalar(Math.cos(want))
          .addScaledVector(tgtUp, Math.sin(want))
          .normalize();
        sunDir.lerp(scScratch.pinnedSun, pin).normalize();
        surfaceSunPinned = true;
      }
    }
    if (surfaceSunPinned || this._surfaceSunOverridden) {
      this._backdropInstance?.setSunDirection?.([sunDir.x, sunDir.y, sunDir.z], true);
      this._surfaceSunOverridden = surfaceSunPinned;
    }

    const pal = this.getThemePalette();

    if (closeFactor > 0.005) {
      // 1. Quantized discrete shadow frustum tiers (prevents frustum rescaling shimmer while zooming)
      // Surface tiers are sized against the real district, not the ground under the camera:
      // every shadow caster in the ring city sits within ~38 world units of the target, so
      // a 0.24 half-extent used to cover <1% of it and no tower shadow ever reached the ground.
      const halfExt =
        camAlt < 0.45 ? 40.0 :
        camAlt < 1.05 ? 58.0 :
        camAlt < 2.20 ? 84.0 : 120.0;
      const shadowDist = Math.max(2.4, halfExt * 3.8);
      const mapSize = this.keyLight.shadow.mapSize?.width || 2048;
      const texelWorldSize = (halfExt * 2.0) / mapSize;
      // Coarser tiers get a lighter shadow so distant mush never reads as a grey smear.
      this._surfaceShadowStrengthScale =
        camAlt < 0.45 ? 1.0 :
        camAlt < 1.05 ? 0.82 :
        camAlt < 2.20 ? 0.62 : 0.45;

      // 2. Texel-grid snapping in light space (eliminates shadow swimming/sliding when dragging camera!)
      if (Math.abs(sunDir.y) > 0.98) {
        scScratch.upRef.set(1, 0, 0);
      } else {
        scScratch.upRef.set(0, 1, 0);
      }
      scScratch.lightRight.crossVectors(scScratch.upRef, sunDir).normalize();
      scScratch.lightUp.crossVectors(sunDir, scScratch.lightRight).normalize();

      const tgt = this.controls.target;
      const projX = tgt.dot(scScratch.lightRight);
      const projY = tgt.dot(scScratch.lightUp);
      const projZ = tgt.dot(sunDir);
      const snapX = Math.round(projX / texelWorldSize) * texelWorldSize;
      const snapY = Math.round(projY / texelWorldSize) * texelWorldSize;
      const snapZ = Math.round(projZ / texelWorldSize) * texelWorldSize;

      scScratch.snappedTgt
        .set(0, 0, 0)
        .addScaledVector(scScratch.lightRight, snapX)
        .addScaledVector(scScratch.lightUp, snapY)
        .addScaledVector(sunDir, snapZ);

      const tgtMoved = scScratch.lastShadowTgt.distanceToSquared(scScratch.snappedTgt) > 1e-10;
      const sunMoved = scScratch.lastShadowSun.distanceToSquared(sunDir) > 1e-6;
      const extMoved = Math.abs(scScratch.lastShadowHalfExt - halfExt) > 1e-4;

      if (tgtMoved || sunMoved || extMoved) {
        this.keyLight.target.position.copy(scScratch.snappedTgt);
        this.keyLight.position.copy(scScratch.snappedTgt).addScaledVector(sunDir, shadowDist);
        this.keyLight.target.updateMatrixWorld();

        const sc = this.keyLight.shadow.camera;
        if (extMoved || Math.abs(sc.far - shadowDist * 2.2) > 0.05) {
          sc.left = -halfExt;
          sc.right = halfExt;
          sc.top = halfExt;
          sc.bottom = -halfExt;
          sc.near = 0.1;
          sc.far = shadowDist * 2.2;
          sc.updateProjectionMatrix();
        }
        this.keyLight.shadow.bias = -0.00012;
        this.keyLight.shadow.normalBias = THREE.MathUtils.clamp(texelWorldSize * 1.4, 0.00025, 0.0035);
        this.keyLight.shadow.radius = 2.2;
        if (this.renderer?.shadowMap) {
          // A one-shot needsUpdate proved fragile: if the single shadow pass happens before
          // the city casters are attached (or the frustum grows afterwards) the map stays
          // blank forever and every terrain shadow silently vanishes. There are only 42
          // casters at 2048^2, so keep the map live while we are down at surface altitude.
          this.renderer.shadowMap.autoUpdate = true;
          this.renderer.shadowMap.needsUpdate = true;
        }
        scScratch.lastShadowTgt.copy(scScratch.snappedTgt);
        scScratch.lastShadowSun.copy(sunDir);
        scScratch.lastShadowHalfExt = halfExt;
      }
      this.keyLight.castShadow = true;
      this._surfaceShadowTexelWorld = texelWorldSize;
      this._surfaceShadowDepthRange = Math.max(1, this.keyLight.shadow.camera.far - this.keyLight.shadow.camera.near);

      // Cinematic raking sunlight vs deep cool-indigo sky bounce (zero per-frame GC)
      scScratch.baseSun.set(pal.keyColor ?? 0xfff6e5);
      this.keyLight.color.copy(scScratch.baseSun).lerp(scScratch.warmSun, closeFactor * 0.85);
      this.keyLight.intensity = THREE.MathUtils.lerp(pal.keyIntensity ?? 1.25, 2.95, closeFactor);

      if (this.hemiLight) {
        this.hemiLight.color.setHex(pal.hemiSky ?? 0xc8daf0).lerp(scScratch.skyTint, closeFactor * 0.82);
        this.hemiLight.groundColor.setHex(pal.hemiGround ?? 0x3a3a3a).lerp(scScratch.groundTint, closeFactor * 0.88);
        this.hemiLight.intensity = THREE.MathUtils.lerp(pal.hemiIntensity ?? 0.65, 0.74, closeFactor);
      }
      if (this.fillLight) {
        this.fillLight.intensity = THREE.MathUtils.lerp(pal.fillIntensity ?? 0.35, 0.14, closeFactor);
      }
      if (this.ambientLight) {
        this.ambientLight.intensity = THREE.MathUtils.lerp(0.22, 0.09, closeFactor);
      }

      // Balanced outdoor IBL at surface altitude: deep cool shadows while marble landmarks & stone facades gleam
      if ("environmentIntensity" in this.scene) {
        this.scene.environmentIntensity = THREE.MathUtils.lerp(1.05, 0.44, closeFactor);
      }
      // Lift sky background from deep space toward luminous misty alpine horizon when inside atmosphere
      const skyHorizonFactor = THREE.MathUtils.clamp(closeFactor * 1.15, 0.0, 1.0);
      if (skyHorizonFactor > 0.01 && this.scene.background && this.scene.background.isColor) {
        this.scene.background.copy(this._bgBlendColor).lerp(scScratch.aerialCol, skyHorizonFactor * 0.78);
        this.renderer.setClearColor(this.scene.background, 1);
      }
      // Clean single-layer cool-teal Rayleigh aerial perspective fog (sharp foreground, misty distant mountains)
      if (this.scene.fog && this.scene.fog.isFogExp2) {
        this.scene.fog.color.lerp(scScratch.aerialCol, closeFactor * 0.92);
        const targetFog = THREE.MathUtils.clamp(0.062 / Math.max(camAlt, 0.55), 0.010, 0.095);
        this.scene.fog.density = THREE.MathUtils.lerp(this.scene.fog.density, targetFog, closeFactor * 0.82);
      }
      // Cine-telephoto focal compression (30 deg FOV) at surface/city altitude so distant mountains tower behind the city
      const teleFactor = 1.0 - THREE.MathUtils.smoothstep(camAlt, 1.4, 3.8);
      const desiredFov = THREE.MathUtils.lerp(45, 30, teleFactor);
      if (Math.abs(this.camera.fov - desiredFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, desiredFov, 0.22);
        this.camera.updateProjectionMatrix();
      }
    } else {
      const catFade = this._backdropInstance?.getCathedralFade?.() ?? 0.0;
      const inOrreryHall =
        catFade > 0.25 ||
        (this.camera.position.y < -planetR * 1.2 &&
          this.camera.position.length() > planetR * 3.2 &&
          this.camera.position.length() < planetR * 12.5);
      this._inOrreryHall = inOrreryHall;

      if (this._wasClosePlanetaryLighting || inOrreryHall !== this._wasInOrreryHall) {
        this.keyLight.target.position.set(0, 0, 0);
        this.keyLight.target.updateMatrixWorld();
        this._applySunDirectionToLights(sunDir);
      }

      if (this.scene.fog && this.scene.fog.isFogExp2) {
        if (inOrreryHall) {
          this.scene.fog.density = 0.0004;
        } else if (this._wasInOrreryHall) {
          this.scene.fog.density = 0.0035;
        }
      }
      if (inOrreryHall) {
        // 8964.jpg cathedral chiaroscuro: crisp cool-blue shadow ambient vs warm sunlit oculus spotlight
        this.keyLight.color.setHex(0xffe6b8);
        this.keyLight.intensity = 0.36;
        if (this.hemiLight) {
          this.hemiLight.color.setHex(0x98c4dc);
          this.hemiLight.groundColor.setHex(0x1a2634);
          this.hemiLight.intensity = 0.26;
        }
        if (this.fillLight) this.fillLight.intensity = 0.08;
        if (this.ambientLight) this.ambientLight.intensity = 0.06;
      } else if (this._wasClosePlanetaryLighting || this._wasInOrreryHall) {
        // Restore orbital lighting when pulling back to space
        this.keyLight.color.setHex(pal.keyColor ?? 0xfff6e5);
        this.keyLight.intensity = pal.keyIntensity ?? 1.25;
        if (this.hemiLight) {
          this.hemiLight.color.setHex(pal.hemiSky ?? 0xc8daf0);
          this.hemiLight.groundColor.setHex(pal.hemiGround ?? 0x3a3a3a);
          this.hemiLight.intensity = pal.hemiIntensity ?? 0.65;
        }
        if (this.fillLight) this.fillLight.intensity = pal.fillIntensity ?? 0.35;
        if (this.ambientLight) this.ambientLight.intensity = 0.22;
      }

      const orbitalFov = inOrreryHall ? 58 : 45;
      if (Math.abs(this.camera.fov - orbitalFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, orbitalFov, 0.25);
        this.camera.updateProjectionMatrix();
      }
      const desiredEnvMode = inOrreryHall ? "indoor" : "outdoor";
      if (this._activeEnvMode !== desiredEnvMode && this._envIndoorRT && this._envOutdoorRT) {
        this._activeEnvMode = desiredEnvMode;
        this.scene.environment = inOrreryHall ? this._envIndoorRT.texture : this._envOutdoorRT.texture;
        if ("environmentIntensity" in this.scene) {
          this.scene.environmentIntensity = inOrreryHall ? 0.50 : 1.05;
        }
      }
      this._wasInOrreryHall = inOrreryHall;
    }
    if (closeFactor > 0.05) {
      this._inOrreryHall = false;
      if (this._activeEnvMode !== "outdoor" && this._envOutdoorRT) {
        this._activeEnvMode = "outdoor";
        this.scene.environment = this._envOutdoorRT.texture;
        if ("environmentIntensity" in this.scene) this.scene.environmentIntensity = 1.05;
      }
    }
    // Hand the key light's shadow map to the terrain shader so city walls and towers
    // fall onto the ground they stand on (terrain is a lights:false ShaderMaterial).
    const bdShadow = this._backdropInstance;
    if (bdShadow?.setKeyShadow) {
      const sh = this.keyLight.shadow;
      const shadowTex = sh?.map?.texture || null;
      if (closeFactor > 0.02 && shadowTex) {
        this.keyLight.updateMatrixWorld();
        sh.updateMatrices?.(this.keyLight);
        bdShadow.setKeyShadow(
          shadowTex,
          sh.matrix,
          0.88 * closeFactor * (this._surfaceShadowStrengthScale || 1.0),
          sh.mapSize?.width || 2048,
          this._surfaceShadowTexelWorld || 0.04,
          this._surfaceShadowDepthRange || 320.0,
        );
      } else if (this._wasClosePlanetaryLighting) {
        bdShadow.setKeyShadow(null, null, 0.0);
        if (this.renderer?.shadowMap) this.renderer.shadowMap.autoUpdate = false;
      }
    }

    this._wasClosePlanetaryLighting = closeFactor > 0.005;
    this._surfaceCloseFactor = closeFactor;
  }

  _animate(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastFrameTs) / 1000));
    this._lastFrameTs = now;
    this._elapsed += dt;
    const elapsed = this._elapsed;
    this._updatePlanetarySurfaceLighting();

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

      this._labelsDirty = true;
      if (u >= 1) {
        this.camera.position.copy(anim.goalPos);
        this.controls.target.copy(anim.goalTarget);
        this._cameraAnim = null;
        this._labelsDirty = true;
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

    // Smoothly align directional scene lights with active planetary sun direction
    this._updateDynamicSunLighting(dt);

    // Backdrop plugin update: pass live camera & controls for continuous distance LOD & local detail patches
    if (this._backdropInstance && typeof this._backdropInstance.update === "function") {
      try {
        this._backdropInstance.update(dt, elapsed, this.camera, this.controls, env);
      } catch {
        /* isolate backdrop update error */
      }
    }

    // Wave 2 Core Integration: Temporal Ocean Strata, Regular Sphere Eversion, Nested Brass Cosmos Portal
    this._updateTemporalOceanPass(dt, elapsed);
    this._updateEversionShell(dt, elapsed);
    this._updateNestedPortal(dt);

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
        focusSphereDir: (() => {
          const tgt = this.controls?.target;
          if (tgt && tgt.lengthSq() > 1e-6) {
            const len = tgt.length();
            return [tgt.x / len, tgt.y / len, tgt.z / len];
          }
          const cam = this.camera?.position;
          if (cam && cam.lengthSq() > 1e-6) {
            const len = cam.length();
            return [cam.x / len, cam.y / len, cam.z / len];
          }
          return [0, 0, 1];
        })(),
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
    this._labelCullAccum += dt;
    if (this._labelsDirty || camMoved || this._labelCullAccum >= 0.08) {
      this._labelCullAccum = 0;
      this._updateLabelLOD(this._labelsDirty);
    }

    this._updateCognitiveState(dt, elapsed);
    const cognitiveActive = Boolean(this._opticalMemoryPass?.isActive()) || this._cognitiveState.obsFailure > 0.005 || this._eversionActive || this._nestedPortalMode !== "off";
    const isIdle = !cognitiveActive && (now - (this._lastActiveRenderTs || 0)) > 450;
    if (!isIdle || (now - (this._lastIdleDrawTs || 0)) >= 110) {
      this._lastIdleDrawTs = now;
      this._renderFrame();
      this._framesRendered = (this._framesRendered || 0) + 1;
      const showLabelsTick = Boolean(this._labelsVisible) && !Boolean(this._inOrreryHall);
      if (this.labelRenderer?.domElement) {
        this.labelRenderer.domElement.style.display = showLabelsTick ? "" : "none";
      }
      if (showLabelsTick) {
        // CSS2DRenderer walks every label, projects it and writes DOM transforms: ~2-3 ms per
        // frame with a few hundred place labels. Place labels never need to move faster than the
        // eye can follow a pan, so project them at ~30 Hz and immediately whenever the visible
        // label set itself changed.
        const labelElapsed = now - (this._lastLabelProjectTs || 0);
        if (this._labelsDirty || labelElapsed >= 33) {
          this._lastLabelProjectTs = now;
          this.labelRenderer.render(this.scene, this.camera);
        }
      }
    }
  }


  /* ==================== STEP 3D: COGNITIVE TRANSITIONS & OPTICAL MEMORY ==================== */

  /**
   * Build a luminous tube along a polyline.
   *
   * `THREE.Line`/`LineBasicMaterial` is one device pixel wide no matter what `linewidth` says
   * (ANGLE/D3D11 ignores it), so the Poincare boundary arcs were rendering as hairlines - the
   * "oscilloscope wireframe" the visual brief forbids. A tube is real geometry, so it scales
   * with perspective like every other instrument edge in the scene.
   */
  _buildArcTube(points, radius, colorHex, closed = false) {
    if (!points || points.length < 2) return null;
    const curve = new THREE.CatmullRomCurve3(points, closed, "catmullrom", 0.12);
    const tubular = Math.max(24, points.length * 2);
    const geo = new THREE.TubeGeometry(curve, tubular, radius, 6, closed);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return { mesh, mat };
  }

  _ensurePoincareShell() {
    if (this._poincareShellGroup || !this.scene) return;
    const grp = new THREE.Group();
    grp.name = "poincare_ball_auxiliary_shell";
    grp.visible = false;
    grp.renderOrder = 22;

    const R = 19.5;
    const mats = [];

    // Outer conformal hyperbolic boundary equator & meridian rings
    const ringGeo = new THREE.RingGeometry(R * 0.992, R * 1.006, 96);
    ringGeo.rotateX(-Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x7cb0e8,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    mats.push(ringMat);
    const eqRing = new THREE.Mesh(ringGeo, ringMat);
    grp.add(eqRing);

    // 8 hyperbolic geodesic meridian arcs spanning the outer 8-spirit plane region
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const pts = [];
      for (let s = 0; s <= 40; s++) {
        const u = (s / 40) * Math.PI - Math.PI * 0.5;
        // Hyperbolic geodesic pinch: compressed near R
        const rLocal = R * Math.cos(u) * (1.0 - 0.14 * Math.cos(2.0 * u));
        const yLocal = R * 0.42 * Math.sin(u);
        pts.push(new THREE.Vector3(Math.cos(ang) * rLocal, yLocal, Math.sin(ang) * rLocal));
      }
      const arcTube = this._buildArcTube(pts, 0.14, 0x90bff5, false);
      if (arcTube) {
        mats.push(arcTube.mat);
        grp.add(arcTube.mesh);
      }
    }

    // Inner hyperbolic foliation circle (conformal compression ring at r = R * tanh(0.8))
    const innerR = R * 0.66;
    const innerPts = [];
    for (let s = 0; s <= 72; s++) {
      const a = (s / 72) * Math.PI * 2;
      innerPts.push(new THREE.Vector3(Math.cos(a) * innerR, 0, Math.sin(a) * innerR));
    }
    const innerTube = this._buildArcTube(innerPts, 0.11, 0xb6d4f8, true);
    if (innerTube) {
      mats.push(innerTube.mat);
      grp.add(innerTube.mesh);
    }

    this._poincareShellGroup = grp;
    this._poincareShellMats = mats;
    this.scene.add(grp);
  }

  _collectOuterPlanetMeshes() {
    if (this._cachedOuterPlanetsBackdrop === this._backdropInstance && this._cachedOuterPlanets) {
      return this._cachedOuterPlanets;
    }
    const list = [];
    if (this.backdropGroup) {
      const outerGrp = this.backdropGroup.getObjectByName("outer_planetary_bodies");
      if (outerGrp) {
        for (const child of outerGrp.children) {
          list.push(child);
        }
      }
    }
    this._cachedOuterPlanets = list;
    this._cachedOuterPlanetsBackdrop = this._backdropInstance;
    return list;
  }

  _updateCognitiveState(dt, elapsed) {
    const cs = this._cognitiveState;
    const scr = this._cognitiveScratch;
    const isPlanetary = this._isPlanetaryCdlodActive();
    const unfWPre = this._backdropInstance?.getUnfilteredWeight?.() || 0.0;
    const isSurfaceDive = isPlanetary && (this.camera.position.length() - this._getPlanetaryRadius()) < 5.6 && unfWPre < 0.1;

    if (isSurfaceDive) {
      cs.obsFailure = Math.max(0, cs.obsFailure - dt * 1.5);
      cs.poincareWeight = Math.max(0, cs.poincareWeight - dt * 1.5);
      cs.focusStrength = Math.max(0, cs.focusStrength - dt * 1.5);
      if (this._poincareShellGroup) this._poincareShellGroup.visible = false;
      this._opticalMemoryPass?.step(dt, this.camera, {
        obsFailure: cs.obsFailure,
        focusLayer: cs.focusLayer,
        focusDepth: cs.focusDepth,
        focusStrength: cs.focusStrength,
        poincareWeight: cs.poincareWeight,
        poleDragActive: 0.0,
      });
      return;
    }

    const model = (typeof window !== "undefined" ? window.__cosmologyModel : null) ||
      this._backdropInstance?.getCosmologyModel?.() || null;
    const unfW = this._backdropInstance?.getUnfilteredWeight?.() || 0.0;

    this.camera.getWorldDirection(scr.fwd);
    const camPos = this.camera.position;

    // 1. Focus Target Detection (0: central_planet, 1: stone_giant, 2: interstellar_void, 3: light_string_nexus)
    let bestLayer = 0;
    let bestName = "central_planet";
    let bestDepth = Math.max(4.0, camPos.length());
    let giantDot = -1.0;
    let giantDist = bestDepth;

    // Central planet alignment
    scr.dir.copy(camPos).multiplyScalar(-1).normalize();
    const centralDot = scr.fwd.dot(scr.dir);

    // Outer stone giants alignment
    const outerPlanets = this._collectOuterPlanetMeshes();
    for (let i = 0; i < outerPlanets.length; i++) {
      outerPlanets[i].getWorldPosition(scr.worldPos);
      scr.dir.copy(scr.worldPos).sub(camPos);
      const d = scr.dir.length();
      if (d > 0.1) {
        scr.dir.multiplyScalar(1.0 / d);
        const dot = scr.fwd.dot(scr.dir);
        if (dot > giantDot) {
          giantDot = dot;
          giantDist = d;
        }
      }
    }

    // Light-string nexus alignment (branch points in high-dim state)
    let nexusDot = -1.0;
    let nexusDist = bestDepth;
    const branchPts = model?.topology?.branchPoints || [];
    if (unfW > 0.2 && branchPts.length > 0) {
      for (let i = 0; i < branchPts.length; i++) {
        const bp = branchPts[i];
        scr.worldPos.set(bp.x || 0, 0, bp.z || 0);
        scr.dir.copy(scr.worldPos).sub(camPos);
        const d = scr.dir.length();
        if (d > 0.1) {
          scr.dir.multiplyScalar(1.0 / d);
          const dot = scr.fwd.dot(scr.dir);
          if (dot > nexusDot) {
            nexusDot = dot;
            nexusDist = d;
          }
        }
      }
    }

    if (unfW > 0.35 && nexusDot > 0.93 && nexusDot >= giantDot) {
      bestLayer = 3;
      bestName = "light_string_nexus";
      bestDepth = nexusDist;
    } else if (giantDot > 0.92 && giantDot > centralDot + 0.02) {
      bestLayer = 1;
      bestName = "stone_giant";
      bestDepth = giantDist;
    } else if (centralDot < 0.78 && giantDot < 0.86) {
      bestLayer = 2;
      bestName = "interstellar_void";
      bestDepth = Math.max(46.0, camPos.length() * 1.45);
    } else {
      bestLayer = 0;
      bestName = "central_planet";
      bestDepth = Math.max(4.0, camPos.length());
    }

    if (cs._manualFocusLayer !== undefined && cs._manualFocusLayer !== null) {
      bestLayer = cs._manualFocusLayer;
      bestName = ["central_planet", "stone_giant", "interstellar_void", "light_string_nexus"][bestLayer] || "central_planet";
    }

    cs.focusLayer = bestLayer;
    cs.focusTargetName = bestName;
    cs.focusDepth += (bestDepth - cs.focusDepth) * Math.min(1.0, dt * 4.5);
    const targetFocusStrength = (bestLayer === 0 && unfW < 0.25 && cs.obsFailure < 0.1) ? 0.0 : (0.26 + unfW * 0.18);
    cs.focusStrength += (targetFocusStrength - cs.focusStrength) * Math.min(1.0, dt * 3.5);

    // 2. Failure of Observation progressive transition
    const gazingAtOuterGiant = giantDot > 0.925 && Math.abs(this._zoomVelocity || 0) < 0.12;
    const gazingAtHighDimFocus = (bestLayer === 1 || bestLayer === 3) && unfW > 0.25;
    if (!cs._manualObsFailureLock) {
      if (gazingAtOuterGiant || gazingAtHighDimFocus) {
        cs.gazeTimer = Math.min(1.0, cs.gazeTimer + dt * 0.42);
      } else {
        cs.gazeTimer = Math.max(0.0, cs.gazeTimer - dt * 0.55);
      }
      const rawObs = THREE.MathUtils.smoothstep(cs.gazeTimer, 0.12, 1.0);
      cs.obsFailure += (rawObs - cs.obsFailure) * Math.min(1.0, dt * 4.0);
    }

    if (cs.obsAutoTransitionEnabled && cs.obsFailure > 0.88 && unfW < 0.45 && !cs.obsTransitionTriggered) {
      cs.obsTransitionTriggered = true;
      this.callbacks.onObservationFailureTransition?.(cs.obsFailure);
    } else if (cs.obsFailure < 0.25) {
      cs.obsTransitionTriggered = false;
    }

    // 3. Poincare Ball local negative-curvature auxiliary layer
    const targetPoincare = Math.max(unfW * 0.82, cs.obsFailure * 0.62, bestLayer === 1 ? 0.36 : 0.0);
    cs.poincareWeight += (targetPoincare - cs.poincareWeight) * Math.min(1.0, dt * 3.5);
    if (cs.poincareWeight > 0.015) {
      this._ensurePoincareShell();
      if (this._poincareShellGroup) {
        this._poincareShellGroup.visible = true;
        this._poincareShellGroup.rotation.y = elapsed * 0.025;
        const baseOp = Math.min(0.42, cs.poincareWeight * 0.38);
        for (let i = 0; i < this._poincareShellMats.length; i++) {
          this._poincareShellMats[i].opacity = i === 0 ? baseOp * 0.85 : baseOp * 0.65;
        }
      }
    } else if (this._poincareShellGroup) {
      this._poincareShellGroup.visible = false;
    }

    // 4. Inversion pole P screen projection
    let poleActive = cs.poleDragging ? 1.0 : (cs.poleDragMode ? 0.75 : 0.0);
    if (model && model.metric && Array.isArray(model.metric.projectionPole)) {
      const pole = model.metric.projectionPole;
      const poleDist = Math.hypot(pole[0] || 0, pole[1] || 0, pole[2] || 0);
      if (poleDist > 0.2 && unfW > 0.25) {
        poleActive = Math.max(poleActive, 0.45);
      }
      scr.ndcVec.set(pole[0] || 0, pole[1] || 0, pole[2] || 0).project(this.camera);
      scr.screenPos.set(
        THREE.MathUtils.clamp(scr.ndcVec.x * 0.5 + 0.5, 0.05, 0.95),
        THREE.MathUtils.clamp(scr.ndcVec.y * 0.5 + 0.5, 0.05, 0.95)
      );
    }
    cs.poleDragActive = poleActive;

    // Mirror cognitive state onto cosmologyModel for unified inspection
    if (model) {
      model.cognitive = {
        focusLayer: cs.focusLayer,
        focusTargetName: cs.focusTargetName,
        obsFailure: Number(cs.obsFailure.toFixed(4)),
        poincareWeight: Number(cs.poincareWeight.toFixed(4)),
        poleSwapProgress: Number(cs.poleSwapProgress.toFixed(4)),
      };
    }

    // 5. Step OpticalMemoryPass
    this._opticalMemoryPass?.step(dt, this.camera, {
      obsFailure: cs.obsFailure,
      focusLayer: cs.focusLayer,
      focusDepth: cs.focusDepth,
      focusStrength: cs.focusStrength,
      poincareWeight: cs.poincareWeight,
      poleDragActive: cs.poleDragActive,
      poleScreenPos: scr.screenPos,
    });
  }

  _dragInversionPoleFromClient(clientX, clientY) {
    const rect = this.renderer?.domElement?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    return this.dragInversionPoleToNdc(ndcX, ndcY);
  }

  dragInversionPoleToNdc(ndcX, ndcY) {
    const model = (typeof window !== "undefined" ? window.__cosmologyModel : null) ||
      this._backdropInstance?.getCosmologyModel?.() || null;
    if (!model || !model.metric) return null;
    const scr = this._cognitiveScratch;
    scr.ndc2.set(ndcX, ndcY);
    scr.dragRay.setFromCamera(scr.ndc2, this.camera);
    const hit = scr.dragRay.ray.intersectPlane(scr.dragPlane, scr.dragHit);
    if (!hit) return null;

    const R = Math.max(4.0, Number(model.metric.inversionRadius) || 14.0);
    const len = Math.hypot(hit.x, hit.z);
    if (len > R * 1.4) {
      hit.multiplyScalar((R * 1.4) / len);
    }
    const normDist = Math.min(1.0, Math.hypot(hit.x, hit.z) / R);
    model.metric.projectionPole = [
      Number(hit.x.toFixed(3)),
      Number(hit.y.toFixed(3)),
      Number(hit.z.toFixed(3)),
      Number((1.0 - 2.0 * normDist).toFixed(3)),
    ];
    model.setInversionFactor?.(Math.max(model.metric.inversionFactor || 0, 0.35 + 0.65 * normDist));
    this._cognitiveState.poleSwapProgress = normDist;
    this._lastActiveRenderTs = performance.now();
    return { pole: [...model.metric.projectionPole], inversionFactor: model.metric.inversionFactor };
  }

  swapInversionPole(targetX = -11.0, targetZ = 8.5, factor = 0.92) {
    const model = (typeof window !== "undefined" ? window.__cosmologyModel : null) ||
      this._backdropInstance?.getCosmologyModel?.() || null;
    if (!model || !model.metric) return null;
    model.metric.projectionPole = [Number(targetX) || 0, 0, Number(targetZ) || 0, -1.0];
    model.setInversionFactor?.(Math.max(0, Math.min(1, Number(factor) || 0.92)));
    this._cognitiveState.poleSwapProgress = 1.0;
    this._cognitiveState.poleDragActive = 1.0;
    if (this._opticalMemoryPass) {
      this._opticalMemoryPass._latchHistoryNextFrame = true;
      this._opticalMemoryPass.triggerOpticalMemory(targetX >= 0 ? 1.0 : -1.0, 0.22, 1.15);
    }
    this._lastActiveRenderTs = performance.now();
    return { pole: [...model.metric.projectionPole], inversionFactor: model.metric.inversionFactor };
  }

  setPoleDragMode(enabled) {
    this._cognitiveState.poleDragMode = Boolean(enabled);
    if (this.renderer?.domElement) {
      this.renderer.domElement.style.cursor = enabled ? "crosshair" : "";
    }
    return this._cognitiveState.poleDragMode;
  }

  triggerOpticalMemoryImpulse(turnDx = 1.0, turnDy = 0.25, duration = 1.15) {
    if (this._opticalMemoryPass) {
      this._opticalMemoryPass._latchHistoryNextFrame = true;
      this._opticalMemoryPass.triggerOpticalMemory(turnDx, turnDy, duration);
    }
    this._lastActiveRenderTs = performance.now();
    return this._opticalMemoryPass?.getState() || null;
  }

  setObservationFailureState(val, lock = true) {
    const clamped = Math.max(0, Math.min(1, Number(val) || 0));
    this._cognitiveState.obsFailure = clamped;
    this._cognitiveState.gazeTimer = clamped;
    this._cognitiveState._manualObsFailureLock = Boolean(lock);
    this._lastActiveRenderTs = performance.now();
    return clamped;
  }

  setFocusLayerOverride(layerIndex = null) {
    this._cognitiveState._manualFocusLayer = layerIndex === null ? null : Math.max(0, Math.min(3, Number(layerIndex) || 0));
    if (layerIndex !== null) {
      this._cognitiveState.focusLayer = this._cognitiveState._manualFocusLayer;
      this._cognitiveState.focusTargetName = ["central_planet", "stone_giant", "interstellar_void", "light_string_nexus"][this._cognitiveState.focusLayer];
      this._cognitiveState.focusStrength = 0.36;
    }
    this._lastActiveRenderTs = performance.now();
  }

  recordHolonomyPath(slot = "A") {
    const model = (typeof window !== "undefined" ? window.__cosmologyModel : null) ||
      this._backdropInstance?.getCosmologyModel?.() || null;
    const phaseRad = Number(model?.holonomy?.accumulatedPhase || 0);
    const entry = {
      slot: slot === "B" ? "B" : "A",
      phaseRad,
      phaseDeg: (phaseRad * 180) / Math.PI,
      pathLength: Number(model?.holonomy?.pathLength || 0),
      windings: Number(model?.holonomy?.loopWindings || 0),
      sheetIndex: Number(model?.topology?.sheetIndex || 0),
      timestamp: Date.now(),
    };
    if (entry.slot === "A") {
      this._cognitiveState.holonomyPathA = entry;
    } else {
      this._cognitiveState.holonomyPathB = entry;
    }
    return this.getHolonomyComparison();
  }

  resetHolonomyComparison() {
    this._cognitiveState.holonomyPathA = null;
    this._cognitiveState.holonomyPathB = null;
    return this.getHolonomyComparison();
  }

  getHolonomyComparison() {
    const a = this._cognitiveState.holonomyPathA;
    const b = this._cognitiveState.holonomyPathB;
    const deltaRad = (a && b) ? (b.phaseRad - a.phaseRad) : 0;
    const deltaDeg = (deltaRad * 180) / Math.PI;
    return {
      pathA: a,
      pathB: b,
      deltaRad: Number(deltaRad.toFixed(4)),
      deltaDeg: Number(deltaDeg.toFixed(2)),
    };
  }

  getCognitiveState() {
    const cs = this._cognitiveState;
    const model = (typeof window !== "undefined" ? window.__cosmologyModel : null) ||
      this._backdropInstance?.getCosmologyModel?.() || null;
    return {
      obsFailure: Number(cs.obsFailure.toFixed(4)),
      focusLayer: cs.focusLayer,
      focusTargetName: cs.focusTargetName,
      focusDepth: Number(cs.focusDepth.toFixed(2)),
      focusStrength: Number(cs.focusStrength.toFixed(4)),
      poincareWeight: Number(cs.poincareWeight.toFixed(4)),
      poleDragMode: cs.poleDragMode,
      poleSwapProgress: Number(cs.poleSwapProgress.toFixed(4)),
      projectionPole: model?.metric?.projectionPole ? [...model.metric.projectionPole] : [0, 0, 0, 1],
      inversionFactor: Number((model?.metric?.inversionFactor || 0).toFixed(4)),
      holonomy: this.getHolonomyComparison(),
      opticalMemory: this._opticalMemoryPass?.getState() || null,
    };
  }

  /* ==================== WAVE 2 CORE INTEGRATION: EVERSION, TEMPORAL OCEAN, NESTED PORTAL ==================== */

  _collectTemporalOceanMaterials() {
    if (this._temporalOceanBackdropRef === this._backdropInstance && Array.isArray(this._temporalOceanMaterials)) {
      return this._temporalOceanMaterials;
    }
    this._temporalOceanBackdropRef = this._backdropInstance;
    const found = [];
    const seen = new Set();
    const rootObj = this._backdropInstance?.object3D;
    if (rootObj && typeof rootObj.traverse === "function") {
      rootObj.traverse((obj) => {
        const mat = obj?.material;
        if (!mat || seen.has(mat)) return;
        if (mat.uniforms && mat.uniforms.uTemporalGlobal && mat.uniforms.uTemporalTuning) {
          seen.add(mat);
          found.push(mat);
        }
      });
    }
    this._temporalOceanMaterials = found;
    this._temporalOceanState.materialCount = found.length;
    return found;
  }

  _updateTemporalOceanPass(dt, elapsed) {
    if (!this._temporalOceanPass || !this._backdropInstance) return;
    const mats = this._collectTemporalOceanMaterials();
    if (!mats.length) return;

    const planetR = this._isPlanetaryCdlodActive() ? (this._getPlanetaryRadius() || 10.0) : 10.0;
    const camDist = this.camera ? this.camera.position.length() : planetR * 2.4;
    const altRatio = THREE.MathUtils.clamp((camDist - planetR) / Math.max(1.0, planetR * 2.4), 0.0, 1.0);
    const altitudeCoupling = 1.08 - altRatio * 0.32;

    let sunVec = this._currentSunDirection;
    if (!sunVec && typeof this._backdropInstance.getSunDirection === "function") {
      sunVec = this._backdropInstance.getSunDirection();
    }
    if (!sunVec && this.keyLight) {
      sunVec = this.keyLight.position;
    }
    let sunCoupling = 1.0;
    if (sunVec && this.camera && this.camera.position.lengthSq() > 1e-6) {
      const sDir = this._sunTmpVec.copy(sunVec).normalize();
      const cDir = this._camForwardScratch.copy(this.camera.position).normalize();
      const sunDot = THREE.MathUtils.clamp(cDir.dot(sDir), -1.0, 1.0);
      // Peak subtle prism/memory enhancement near grazing solar angles (terminator & littoral glint)
      sunCoupling = 0.90 + 0.24 * (1.0 - Math.min(1.0, Math.abs(sunDot - 0.35)));
    }

    const wAbs = Math.abs(Number(this.wPhase) || 0);
    const wCoupling = 1.0 + wAbs * 0.55;
    const base = this._temporalOceanBaseGains;

    this._temporalOceanPass.oceanMemoryGain = Number((base.oceanMemoryGain * altitudeCoupling * wCoupling).toFixed(4));
    this._temporalOceanPass.mirageGain = Number((base.mirageGain * sunCoupling * wCoupling).toFixed(4));
    this._temporalOceanPass.prismGain = Number((base.prismGain * sunCoupling * altitudeCoupling * wCoupling).toFixed(4));

    const flowVel = Math.abs(this.timeFlowVelocity || 0) > 1e-4 ? this.timeFlowVelocity : 0.35;
    const liveWorldTime = (Number(this.currentTime) || 0) + (Number(elapsed) || 0) * flowVel;

    for (let i = 0; i < mats.length; i++) {
      this._temporalOceanPass.applyToMaterial(mats[i], {
        worldTime: liveWorldTime,
        observerFilter: null,
      });
    }

    this._temporalOceanState.enabled = Boolean(this._temporalOceanPass.enabled);
    this._temporalOceanState.oceanMemoryGain = this._temporalOceanPass.oceanMemoryGain;
    this._temporalOceanState.mirageGain = this._temporalOceanPass.mirageGain;
    this._temporalOceanState.prismGain = this._temporalOceanPass.prismGain;
    this._temporalOceanState.sunCoupling = Number(sunCoupling.toFixed(4));
    this._temporalOceanState.altitudeCoupling = Number(altitudeCoupling.toFixed(4));
    this._temporalOceanState.wCoupling = Number(wCoupling.toFixed(4));
  }

  setTemporalOceanConfig(opts = {}) {
    if (!this._temporalOceanPass) return this.getTemporalOceanState();
    if (opts.enabled !== undefined) this._temporalOceanPass.enabled = Boolean(opts.enabled);
    if (Number.isFinite(Number(opts.oceanMemoryGain))) {
      this._temporalOceanBaseGains.oceanMemoryGain = Math.max(0, Number(opts.oceanMemoryGain));
    }
    if (Number.isFinite(Number(opts.mirageGain))) {
      this._temporalOceanBaseGains.mirageGain = Math.max(0, Number(opts.mirageGain));
    }
    if (Number.isFinite(Number(opts.prismGain))) {
      this._temporalOceanBaseGains.prismGain = Math.max(0, Number(opts.prismGain));
    }
    this._lastActiveRenderTs = performance.now();
    return this.getTemporalOceanState();
  }

  getTemporalOceanState() {
    return { ...this._temporalOceanState };
  }

  _setPlanetSurfaceSuppressedForEversion(suppress) {
    const mats = this._collectTemporalOceanMaterials();
    if (!suppress) {
      for (let i = 0; i < mats.length; i++) {
        if (mats[i] && mats[i].visible === false) mats[i].visible = true;
      }
      if (this._eversionSuppressedMeshes.length) {
        for (const item of this._eversionSuppressedMeshes) {
          if (item.obj) item.obj.visible = item.prevVisible;
        }
        this._eversionSuppressedMeshes = [];
      }
      return;
    }
    for (let i = 0; i < mats.length; i++) {
      if (mats[i] && mats[i].visible !== false) mats[i].visible = false;
    }
    if (this._eversionSuppressedMeshes.length) return;
    const rootObj = this._backdropInstance?.object3D;
    if (!rootObj || typeof rootObj.traverse !== "function") return;
    rootObj.traverse((obj) => {
      if (!obj || !obj.isMesh || !obj.visible) return;
      const mat = obj.material;
      const u = mat?.uniforms;
      const nm = String(obj.name || "").toLowerCase();
      const isPlanetShell = Boolean(
        u?.uTemporalGlobal ||
        u?.uCloudMap ||
        u?.uRayleighColor ||
        u?.uAtmoColor ||
        u?.uAtmoStrength ||
        u?.uPlanetRadius ||
        nm.includes("atmosphere") ||
        nm.includes("cloud") ||
        nm.includes("cdlod") ||
        nm.includes("terrain")
      );
      if (isPlanetShell && !nm.includes("space") && !nm.includes("star")) {
        this._eversionSuppressedMeshes.push({ obj, prevVisible: obj.visible });
        obj.visible = false;
      }
    });
  }

  _ensureEversionShell() {
    if (this._eversionShell) return this._eversionShell;
    const radius = this._isPlanetaryCdlodActive() ? (this._getPlanetaryRadius() || 10.0) : 10.0;
    const sunVec = this._currentSunDirection || this.keyLight?.position || new THREE.Vector3(0.75, 0.55, 0.85);
    const sunArr = [sunVec.x, sunVec.y, sunVec.z];

    let albedoTex = null;
    const mats = this._collectTemporalOceanMaterials();
    if (mats.length && mats[0]?.uniforms?.uAlbedoMap?.value) {
      albedoTex = mats[0].uniforms.uAlbedoMap.value;
    }

    const shell = createRegularEversionShell(
      { THREE },
      {
        radius,
        sunDir: sunArr,
        albedoTexture: albedoTex,
        initialStage: "adjacent",
      }
    );
    shell.group.visible = false;
    shell.group.renderOrder = 18;
    this.scene.add(shell.group);
    this._eversionShell = shell;
    return shell;
  }

  _updateEversionShell(dt, elapsed) {
    const hasOverride = this._eversionOverride !== null && this._eversionOverride !== undefined;
    const negativeW = Number(this.wPhase) || 0;
    const shouldShow = (hasOverride || negativeW < -0.02) && this._nestedPortalMode === "off";

    if (!shouldShow) {
      if (this._eversionActive) this._labelsDirty = true;
      this._eversionActive = false;
      if (this._eversionShell && this._eversionShell.group.visible) {
        this._eversionShell.group.visible = false;
      }
      this._setPlanetSurfaceSuppressedForEversion(false);
      return;
    }

    const shell = this._ensureEversionShell();
    shell.group.visible = true;
    if (!this._eversionActive) this._labelsDirty = true;
    this._eversionActive = true;

    // Sync planet albedo texture if it loaded asynchronously after shell creation
    const mats = this._collectTemporalOceanMaterials();
    if (mats.length && mats[0]?.uniforms?.uAlbedoMap?.value) {
      shell.setTextures(mats[0].uniforms.uAlbedoMap.value, null);
    }

    // Sync live sun direction
    const sunVec = this._currentSunDirection || this.keyLight?.position;
    if (sunVec && shell.group.children[0]?.material?.uniforms?.uSunDir?.value) {
      shell.group.children[0].material.uniforms.uSunDir.value.copy(sunVec).normalize();
    }

    let targetParams;
    if (hasOverride) {
      targetParams = this._eversionOverride;
    } else {
      // Smoothly map negative W phase (-0.02 .. -1.0) across the 4-stage Morin eversion sequence
      const progress = THREE.MathUtils.clamp((-negativeW - 0.02) / 0.98, 0.0, 1.0);
      targetParams = progress;
    }

    const st = updateRegularEversionShell(shell, dt, targetParams);
    const evT = st ? Number(st.eversionT || 0) : 0;
    const fracW = st ? Number(st.fractureWeight || 0) : 0;
    // Suppress overlapping solid planet sphere once eversion immersion is underway to prevent z-fighting
    this._setPlanetSurfaceSuppressedForEversion(evT > 0.06 || fracW > 0.02 || hasOverride);
  }

  setEversionMode(stageOrProgress = null) {
    if (stageOrProgress === null || stageOrProgress === "off" || stageOrProgress === "auto") {
      this._eversionOverride = null;
    } else {
      this._eversionOverride = stageOrProgress;
    }
    this._updateEversionShell(0, this._elapsed || 0);
    this._lastActiveRenderTs = performance.now();
    return this.getEversionState();
  }

  getEversionState() {
    return {
      active: Boolean(this._eversionActive),
      override: this._eversionOverride,
      wPhase: Number((this.wPhase || 0).toFixed(3)),
      shellState: this._eversionShell ? this._eversionShell.getState() : null,
    };
  }

  _ensureNestedPortal() {
    if (this._nestedPortal) return this._nestedPortal;
    const width = Math.max(256, this.mountEl?.clientWidth || 1280);
    const height = Math.max(256, this.mountEl?.clientHeight || 720);
    const dpr = Math.min(this.renderer?.getPixelRatio() || 1, 2);

    const inst = createNestedBrassCosmosTestbed(THREE, {
      width,
      height,
      fboScale: 1.0,
    });
    inst.setSize(width, height, dpr);

    const holder = new THREE.Group();
    holder.name = "nested_brass_cosmos_holder";
    holder.visible = false;
    holder.add(inst.group);

    // Sculptural warm-cool studio rig scoped strictly to the micro-portal holder
    const key = new THREE.DirectionalLight(0xffdfb0, 2.2);
    key.position.set(4.5, 6.0, 5.5);
    const rim = new THREE.DirectionalLight(0x8bb6e8, 1.15);
    rim.position.set(-5.0, 3.2, -4.0);
    const fill = new THREE.PointLight(0xffb868, 2.4, 14.0);
    fill.position.set(0.0, 2.1, 2.2);
    holder.add(key, rim, fill);

    this.scene.add(holder);
    this._nestedPortal = inst;
    this._nestedPortalRoot = holder;
    return inst;
  }

  _updateNestedPortal(dt) {
    if (!this._nestedPortal || this._nestedPortalMode === "off") return;
    updateNestedBrassCosmosTestbed(this._nestedPortal, dt, { camera: this.camera });
  }

  setNestedPortalMode(mode = "off") {
    const normalized = String(mode || "off").toLowerCase();
    const valid = ["off", "exterior", "lookin", "immersed", "auto"].includes(normalized) ? normalized : "off";
    const prevMode = this._nestedPortalMode;
    this._nestedPortalMode = valid;

    if (valid === "off") {
      if (this._nestedPortalRoot) this._nestedPortalRoot.visible = false;
      if (this._nestedPortalSavedState) {
        const s = this._nestedPortalSavedState;
        if (this.backdropGroup) this.backdropGroup.visible = s.backdropVisible;
        if (this.contentGroup) this.contentGroup.visible = s.contentVisible;
        if (this.overlayGroup) this.overlayGroup.visible = s.overlayVisible;
        if (this.camera && s.camPos) {
          this.camera.position.copy(s.camPos);
          this.controls.target.copy(s.targetPos);
          this.controls.update();
        }
        this._nestedPortalSavedState = null;
      }
      this._lastActiveRenderTs = performance.now();
      return this.getNestedPortalState();
    }

    const inst = this._ensureNestedPortal();
    if (prevMode === "off" && !this._nestedPortalSavedState) {
      this._nestedPortalSavedState = {
        backdropVisible: this.backdropGroup ? this.backdropGroup.visible : true,
        contentVisible: this.contentGroup ? this.contentGroup.visible : true,
        overlayVisible: this.overlayGroup ? this.overlayGroup.visible : true,
        camPos: this.camera ? this.camera.position.clone() : null,
        targetPos: this.controls?.target ? this.controls.target.clone() : null,
      };
    }

    if (this.backdropGroup) this.backdropGroup.visible = false;
    if (this.contentGroup) this.contentGroup.visible = false;
    if (this.overlayGroup) this.overlayGroup.visible = false;
    this._setPlanetSurfaceSuppressedForEversion(false);
    if (this._eversionShell) this._eversionShell.group.visible = false;
    this._eversionActive = false;

    this._nestedPortalRoot.visible = true;
    inst.setMode(valid);

    if (this.camera && this.controls) {
      if (valid === "exterior" || valid === "auto") {
        this.camera.position.set(0.0, 1.55, 4.5);
        this.controls.target.set(0.0, 1.45, 0.0);
      } else if (valid === "lookin") {
        this.camera.position.set(0.0, 1.52, 1.72);
        this.controls.target.set(0.0, 1.48, 0.0);
      } else if (valid === "immersed") {
        this.camera.position.set(0.0, 1.55, -0.25);
        this.controls.target.set(0.0, 1.55, -10.0);
      }
      this.controls.update();
    }
    updateNestedBrassCosmosTestbed(inst, 0.016, { camera: this.camera });
    this._lastActiveRenderTs = performance.now();
    return this.getNestedPortalState();
  }

  getNestedPortalState() {
    return {
      mode: this._nestedPortalMode,
      active: this._nestedPortalMode !== "off",
      immersed: Boolean(this._nestedPortal?.state?.immersed),
      metricTransition: Number((this._nestedPortal?.state?.metricTransition || 0).toFixed(4)),
      macroScaleFactor: this._nestedPortal?.state?.macroScaleFactor || 100.0,
      portalCrossings: this._nestedPortal?.state?.portalCrossings || 0,
    };
  }

  getWave2IntegrationState() {
    return {
      wPhase: Number((this.wPhase || 0).toFixed(3)),
      eversion: this.getEversionState(),
      temporalOcean: this.getTemporalOceanState(),
      nestedPortal: this.getNestedPortalState(),
      opticalMemory: this._opticalMemoryPass?.getState() || null,
    };
  }

  dispose() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._resizeObserver?.disconnect();
    const dom = this.renderer?.domElement;
    window.removeEventListener("pointerdown", this._onPanPointerDown, true);
    window.removeEventListener("pointermove", this._onPanPointerMove, true);
    window.removeEventListener("pointerup", this._onPanPointerUp, true);
    window.removeEventListener("pointercancel", this._onPanPointerUp, true);
    if (dom) {
      if (this._onContextMenu) dom.removeEventListener("contextmenu", this._onContextMenu);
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
    if (this._eversionShell) {
      this.scene?.remove(this._eversionShell.group);
      this._eversionShell.dispose?.();
      this._eversionShell = null;
    }
    if (this._nestedPortal) {
      if (this._nestedPortalRoot) this.scene?.remove(this._nestedPortalRoot);
      disposeNestedBrassCosmosTestbed(this._nestedPortal);
      this._nestedPortal = null;
      this._nestedPortalRoot = null;
    }
    if (this._opticalMemoryPass) {
      this._opticalMemoryPass.dispose();
      this._opticalMemoryPass = null;
    }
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
