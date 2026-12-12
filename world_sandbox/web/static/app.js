/**
 * WorldSandbox V3 — Main Observatory Controller (Zone A)
 * Coordinates SandboxApiClient, SceneEngine, LensManager, WorkbenchUI, Timeline Dock, HUD & SSE.
 * ZERO hardcoded sandbox IDs, provider names, or domain markers.
 */

import { SandboxApiClient } from "./api_client.js";
import { SceneEngine } from "./scene_engine.js";
import {
  normalizeTemporalFieldConfig,
  evaluateTemporalPointJS,
  evaluateGeodesicVoyage,
  resolveObserverFilterVec,
  unitDirToLatLon,
} from "./temporal_field_eval.js";
import { LensManager } from "./lens_manager.js";
import { TonalAudioEngine } from "./tonal_audio.js";
import { WorkbenchUI, fmtNum } from "./ui_workbench.js";
import { getLang, toggleLang, t, tReceipt, tRegime, applyStaticTranslations } from "./i18n.js";

function stripParentheticalAlias(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";
  const cleaned = raw.replace(/\s*[（(][^）)]*[）)]\s*$/g, "").trim();
  return cleaned || raw;
}

function escHtml(val) {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtReadable(val) {
  if (val === null || val === undefined) return "—";
  if (typeof val === "boolean") return val ? "true" : "false";
  if (typeof val === "number") return Number.isInteger(val) ? String(val) : fmtNum(val);
  if (typeof val === "string") return val;
  if (Array.isArray(val)) return val.map(fmtReadable).join(", ");
  if (typeof val === "object") {
    return Object.entries(val)
      .map(([k, v]) => `${k}: ${fmtReadable(v)}`)
      .join(" · ");
  }
  return String(val);
}

const OBSERVER_PERSPECTIVE_MODES = new Set([
  "armillary",
  "lunar_lattice",
  "cyclic_horizon",
  "unfiltered_planes",
  "mortal",
  "structural",
  "transcendent",
]);

export function resolveObserverPerspectiveMode(observerObj) {
  if (!observerObj || typeof observerObj !== "object") {
    return "mortal";
  }
  const explicit =
    observerObj.perspective_mode ??
    observerObj.cosmology_model ??
    observerObj.metadata?.perspective_mode ??
    observerObj.metadata?.cosmology_model ??
    observerObj.attrs?.perspective_mode ??
    observerObj.attrs?.cosmology_model;
  if (typeof explicit === "string" && explicit.trim()) {
    return explicit.trim().toLowerCase();
  }

  const isOmniscientFlag =
    observerObj.omniscience === true ||
    observerObj.metadata?.omniscience === true ||
    observerObj.attrs?.omniscience === true;
  if (isOmniscientFlag) {
    return "transcendent";
  }

  const obsClass = String(observerObj.observer_class ?? "").trim().toLowerCase();
  if (OBSERVER_PERSPECTIVE_MODES.has(obsClass)) {
    return obsClass;
  }

  const semanticTokens = [
    observerObj.observer_id,
    observerObj.id,
    observerObj.observer_class,
  ]
    .filter((v) => typeof v === "string" && v.trim())
    .map((v) => v.trim().toLowerCase());

  for (const tok of semanticTokens) {
    if (tok.includes("unfiltered_planes") || tok.includes("unfiltered")) {
      return "unfiltered_planes";
    }
    if (tok.includes("lunar_lattice") || tok.includes("lunar")) {
      return "lunar_lattice";
    }
    if (tok.includes("cyclic_horizon") || tok.includes("cyclic")) {
      return "cyclic_horizon";
    }
    if (tok.includes("armillary") || tok.includes("orrery")) {
      return "armillary";
    }
    if (tok.includes("omniscient") || tok.includes("transcendent")) {
      return "transcendent";
    }
    if (tok.includes("structural")) {
      return "structural";
    }
    if (tok.includes("mortal")) {
      return "mortal";
    }
  }
  return "mortal";
}

export function resolveTimelineClockConfig(scene, sandboxMetadata = null, branchId = null) {
  const candidates = [
    scene?.backdrop_spec?.params?.timeline_clock,
    scene?.metadata?.timeline_clock,
    scene?.timeline_clock,
    sandboxMetadata?.timeline_clock,
  ];
  if (Array.isArray(scene?.nodes)) {
    for (const node of scene.nodes) {
      const tc = node?.attrs?.backdrop_spec?.params?.timeline_clock;
      if (tc && typeof tc === "object") {
        candidates.push(tc);
        break;
      }
    }
  }
  for (const cand of candidates) {
    if (cand && typeof cand === "object" && (cand.mode || Array.isArray(cand.anchors) || Array.isArray(cand.phases) || Array.isArray(cand.display_range))) {
      const overrides = branchId && cand.branch_overrides && typeof cand.branch_overrides === "object"
        ? cand.branch_overrides[branchId]
        : null;
      if (overrides && typeof overrides === "object") {
        return { ...cand, ...overrides };
      }
      return cand;
    }
  }
  return null;
}

export function formatStoryClock(tVal, clockConfig, lang = "zh") {
  if (!clockConfig || typeof clockConfig !== "object") return null;
  const numT = Number(tVal);
  if (!Number.isFinite(numT)) return null;

  const isEn = lang === "en";
  let matchedPhase = null;
  const phases = Array.isArray(clockConfig.phases) ? clockConfig.phases : [];
  for (let i = 0; i < phases.length; i++) {
    const p = phases[i];
    if (!p || typeof p !== "object") continue;
    const pStart = Number(p.t_start);
    const pEnd = Number(p.t_end);
    if (!Number.isFinite(pStart) || !Number.isFinite(pEnd)) continue;
    const isLast = i === phases.length - 1;
    if (numT >= pStart - 1e-6 && (numT < pEnd || (isLast && numT <= pEnd + 1e-6))) {
      matchedPhase = p;
      break;
    }
  }

  let mainText = `t = ${fmtNum(numT)}`;
  const rawAnchors = Array.isArray(clockConfig.anchors) ? clockConfig.anchors : [];
  const anchors = rawAnchors
    .map((a) => ({ t: Number(a?.t), ms: Date.parse(String(a?.iso || "")) }))
    .filter((a) => Number.isFinite(a.t) && Number.isFinite(a.ms))
    .sort((a, b) => a.t - b.t);

  if (clockConfig.mode === "piecewise_datetime" && anchors.length > 0) {
    let interpMs = anchors[0].ms;
    if (anchors.length === 1) {
      interpMs = anchors[0].ms;
    } else if (numT <= anchors[0].t) {
      const a0 = anchors[0];
      const a1 = anchors[1];
      const dt = a1.t - a0.t;
      interpMs = Math.abs(dt) > 1e-9 ? a0.ms + ((numT - a0.t) / dt) * (a1.ms - a0.ms) : a0.ms;
    } else if (numT >= anchors[anchors.length - 1].t) {
      const a0 = anchors[anchors.length - 2];
      const a1 = anchors[anchors.length - 1];
      const dt = a1.t - a0.t;
      interpMs = Math.abs(dt) > 1e-9 ? a1.ms + ((numT - a1.t) / dt) * (a1.ms - a0.ms) : a1.ms;
    } else {
      for (let i = 0; i < anchors.length - 1; i++) {
        const a0 = anchors[i];
        const a1 = anchors[i + 1];
        if (numT >= a0.t && numT <= a1.t) {
          const dt = a1.t - a0.t;
          interpMs = Math.abs(dt) > 1e-9 ? a0.ms + ((numT - a0.t) / dt) * (a1.ms - a0.ms) : a0.ms;
          break;
        }
      }
    }

    const offsetMin = Number.isFinite(Number(clockConfig.utc_offset_minutes))
      ? Number(clockConfig.utc_offset_minutes)
      : 0;
    const d = new Date(interpMs + offsetMin * 60000);
    if (Number.isFinite(d.getTime())) {
      const pad2 = (n) => String(n).padStart(2, "0");
      const yyyy = d.getUTCFullYear();
      const mm = pad2(d.getUTCMonth() + 1);
      const dd = pad2(d.getUTCDate());
      const hh = pad2(d.getUTCHours());
      const mi = pad2(d.getUTCMinutes());
      mainText = `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
    }
  }

  const tzLabel = typeof clockConfig.timezone_label === "string" && clockConfig.timezone_label.trim()
    ? clockConfig.timezone_label.trim()
    : "";
  const showRawT = clockConfig.show_raw_t !== false;
  const rawParts = [];
  if (showRawT) rawParts.push(`t = ${fmtNum(numT)}`);
  if (tzLabel) rawParts.push(tzLabel);

  const phaseLabel = matchedPhase
    ? (isEn ? matchedPhase.label_en || matchedPhase.label : matchedPhase.label || matchedPhase.label_en) || ""
    : "";

  return {
    mainText,
    rawSub: rawParts.join(" · "),
    phaseLabel,
    phaseTone: matchedPhase?.tone || "neutral",
    phaseId: matchedPhase?.id || null,
  };
}

class WorldSandboxApp {
  constructor() {
    this.api = new SandboxApiClient("");

    this.state = {
      sandboxes: [],
      sandboxId: null,
      lens: "containment", // containment (primary world) | multiverse (on-demand 3D topology)
      axisMode: "world_time", // world_time | sequence_order
      t: 0,
      prevT: 0,
      timeBounds: [0, 10],
      branchId: "main",
      branches: [],
      branchLoomOpen: false,
      branchShadowsEnabled: false,
      worldlineExtrusionEnabled: false,
      revisionId: null,
      compareRevisionId: null,
      revisions: [],
      observerId: "omniscient",
      rootId: null,
      wPhase: 0,
      eversionMode: "auto",
      nestedPortalMode: "off",
      wSlice: 0,
      sunAngleDeg: 42,
      augurLensEnabled: false,
      augurViewEnabled: false,
      wheelTowerEnabled: false,
      tonalAudioEnabled: false,
      lastTemporalRegime: "linear_present",
      stratumPeel: 0,
      xrayEnabled: false,
      autoZoomEnabled: true,
      showTrajectories: false,
      playing: false,
      playSpeed: 1,
      theme: "light",
      minimalHud: false,
      storyBeats: [],
      activeStoryBeatIndex: 0,
      storySidecarCollapsed: false,
      backdropImageryMode: "offline",
      theaters: [],
      swimlanesCollapsed: false,
      geoMapMode: "2d",
      tilesets3DVisible: true,
      _cityDivePreset: null,
      _swimlaneBounds: [0, 10],
      _storySidecarSandboxId: null,
      _basemapInitializedForSandbox: null,
      tacticalLayers: {},
      lastNonOmniscientObserverId: null,
      selectedEvent: null,
      _timelineEvents: [],
      cinemaMode: false,
      activePresetId: null,
      workbenchCollapsed: true,
      layersPopoverOpen: false,
      stratumRulerVisible: false,
      layers: {
        conceptual: false,
        unanchored: true,
        backdrop: true,
        envelopes: true,
        distanceRings: false,
        borders: true,
        roads: true,
        vegetation: true,
        dynamics: true,
        towers: true,
        labels: true,
      },
      snapshotEvents: [],
      activeGhostDiff: null,

      selectedEntityId: null,
      sceneData: null,
      multiverseData: null,
      sliceData: null,
      diffData: null,
      entityDetail: null,
      fractalResult: null,
      fractalDepth: 2,
      scaleFramesById: new Map(),
      entityAttrsById: new Map(),
      factions: [],
      plugins: { mounted: [], available: [] },
      registries: {},
      briefResult: null,
      feasibilityResult: null,
      writerBusy: false,
    };

    this._viewAbort = null;
    this._entityAbort = null;
    this._scrubTimer = null;
    this._scrubOriginT = null;
    this._playTimer = null;
    this._sseRefreshTimer = null;
    this._toastTimer = null;
    this._timeFlowResetTimer = null;
    this._lastTimeFlowTs = null;
    this._lastTimeFlowT = null;
    this._userToggledTheme = false;
    this._initialRootApplied = false;
    this._hasManuallyAscendedToRoot = false;

    // Bidirectional seamless scale-portal state machine (Globe <-> Terrain)
    this._portalState = "idle"; // idle | transitioning
    this._portalCooldownUntil = 0;
    this._presetSuppressUntil = 0;
    this._portalZoomInDwellStart = null;
    this._portalZoomOutDwellStart = null;
    this._portalHintVisible = false;
    this._portalHintMode = null;
    this._lastDrillParent = null; // { parentId, childId, anchorEntityId }

    this._cacheDom();
    this._initModules();
    this._bindControls();
    this.boot();
  }

  _cacheDom() {
    this.tonalAudio = new TonalAudioEngine();

    this.dom = {
      html: document.documentElement,
      workspaceShell: document.getElementById("workspace-shell"),
      viewportStage: document.getElementById("viewport-stage"),
      canvasMount: document.getElementById("canvas-mount"),
      sandboxSelect: document.getElementById("sandbox-select"),
      observerSelect: document.getElementById("observer-select"),
      btnRevCompare: document.getElementById("btn-revision-compare"),
      topologyReturnBar: document.getElementById("topology-return-bar"),
      btnExitTopology: document.getElementById("btn-exit-topology"),
      btnCinema: document.getElementById("btn-cinema"),
      btnExitCinema: document.getElementById("btn-exit-cinema"),
      cameraPresetsBar: document.getElementById("camera-presets-bar"),
      btnLang: document.getElementById("btn-lang"),
      btnTheme: document.getElementById("btn-theme"),
      btnToggleWorkbench: document.getElementById("btn-toggle-workbench"),
      iconSun: document.querySelector("#btn-theme .icon-sun"),
      iconMoon: document.querySelector("#btn-theme .icon-moon"),

      hudLeft: document.getElementById("hud-left"),
      breadcrumbBar: document.getElementById("breadcrumb-bar"),
      btnHudLayersPopover: document.getElementById("btn-hud-layers-popover"),
      hudLayersPopover: document.getElementById("hud-layers-popover"),
      hudTacticalLayersSection: document.getElementById("hud-tactical-layers-section"),
      tacticalLayersBar: document.getElementById("tactical-layers-bar"),
      hudBasemapSection: document.getElementById("hud-basemap-section"),
      basemapSegmented: document.getElementById("basemap-segmented"),
      basemapButtons: Array.from(document.querySelectorAll("#basemap-segmented .basemap-seg-btn")),
      hudDisplayLayersSection: document.getElementById("hud-display-layers-section"),
      hudNavToolsSection: document.getElementById("hud-nav-tools-section"),
      hudSceneStatusSection: document.getElementById("hud-scene-status-section"),
      storySidecar: document.getElementById("story-sidecar"),
      storySidecarCard: document.getElementById("story-sidecar-card"),
      btnStorySidecarExpand: document.getElementById("btn-story-sidecar-expand"),
      btnStorySidecarCollapse: document.getElementById("btn-story-sidecar-collapse"),
      storyChapterTag: document.getElementById("story-chapter-tag"),
      storyBeatCounter: document.getElementById("story-beat-counter"),
      storyPhaseKicker: document.getElementById("story-phase-kicker"),
      storyBeatTitle: document.getElementById("story-beat-title"),
      storyBeatBrief: document.getElementById("story-beat-brief"),
      storyEntityChips: document.getElementById("story-entity-chips"),
      btnStoryPrev: document.getElementById("btn-story-prev"),
      btnStoryNext: document.getElementById("btn-story-next"),
      storyBeatDots: document.getElementById("story-beat-dots"),
      topbarBranchSwitch: document.getElementById("topbar-branch-switch"),
      sceneStageBar: document.getElementById("scene-stage-bar"),
      sceneStageCard: document.getElementById("scene-stage-card"),
      sceneCardBadge: document.getElementById("scene-card-badge"),
      sceneCardTitle: document.getElementById("scene-card-title"),
      btnSceneExit: document.getElementById("btn-scene-exit"),
      sceneCardFloors: document.getElementById("scene-card-floors"),
      sceneBeatTime: document.getElementById("scene-beat-time"),
      sceneBeatStep: document.getElementById("scene-beat-step"),
      sceneBeatTitle: document.getElementById("scene-beat-title"),
      sceneBeatSummary: document.getElementById("scene-beat-summary"),
      scenePovBadge: document.getElementById("scene-pov-badge"),
      scenePovText: document.getElementById("scene-pov-text"),
      btnSceneBeatPrev: document.getElementById("btn-scene-beat-prev"),
      btnSceneBeatNext: document.getElementById("btn-scene-beat-next"),
      sceneBeatPills: document.getElementById("scene-beat-pills"),
      sceneCausalNav: document.getElementById("scene-causal-nav"),
      btnScenePrevCausal: document.getElementById("btn-scene-prev-causal"),
      btnSceneNextCausal: document.getElementById("btn-scene-next-causal"),
      scenePrevCausalDir: document.getElementById("scene-prev-causal-dir"),
      sceneNextCausalDir: document.getElementById("scene-next-causal-dir"),
      scenePrevCausalLabel: document.getElementById("scene-prev-causal-label"),
      sceneNextCausalLabel: document.getElementById("scene-next-causal-label"),
      topbarPhaseRail: document.getElementById("topbar-phase-rail"),
      geoMapModeSwitch: document.getElementById("geo-map-mode-switch"),
      geoModeButtons: Array.from(document.querySelectorAll("#geo-map-mode-switch .geo-mode-btn")),
      btnGeoModeCity: document.getElementById("btn-geo-mode-city"),
      hudTilesets3DSection: document.getElementById("hud-tilesets-3d-section"),
      chkTilesets3D: document.getElementById("chk-tilesets-3d"),
      timelineDock: document.getElementById("timeline-dock"),
      dockActiveEvent: document.getElementById("dock-active-event"),
      btnToggleSwimlanes: document.getElementById("btn-toggle-swimlanes"),
      swimlanePanel: document.getElementById("swimlane-panel"),
      swimlaneRows: document.getElementById("swimlane-rows"),
      swimlanePlayhead: document.getElementById("swimlane-playhead"),
      swimlaneTooltip: document.getElementById("swimlane-tooltip"),
      hudPovPill: document.getElementById("hud-pov-pill"),
      hudPovLabel: document.getElementById("hud-pov-label"),
      hudPovMetrics: document.getElementById("hud-pov-metrics"),
      btnPovCompareToggle: document.getElementById("btn-pov-compare-toggle"),
      btnToggleStratumRuler: document.getElementById("btn-toggle-stratum-ruler"),
      btnResetCamera: document.getElementById("btn-reset-camera"),
      btnFollowFocus: document.getElementById("btn-follow-focus"),
      btnAutoZoom: document.getElementById("btn-auto-zoom"),
      autoZoomLabel: document.getElementById("auto-zoom-label"),
      hudReceiptPill: document.getElementById("hud-receipt-pill"),
      hudReceiptText: document.getElementById("hud-receipt-text"),
      hudScalePill: document.getElementById("hud-scale-pill"),
      hudScaleText: document.getElementById("hud-scale-text"),
      hudRegimePill: document.getElementById("hud-regime-pill"),
      hudRegimeText: document.getElementById("hud-regime-text"),
      stratumRuler: document.getElementById("stratum-peel-ruler"),
      stratumRulerCap: document.querySelector("#stratum-peel-ruler .stratum-ruler-cap"),
      stratumPeelSlider: document.getElementById("stratum-peel-slider"),
      stratumTrackFill: document.getElementById("stratum-track-fill"),
      stratumPeelReadout: document.getElementById("stratum-peel-readout"),
      hudGhostPill: document.getElementById("hud-ghost-pill"),
      hudGhostText: document.getElementById("hud-ghost-text"),
      countPhysical: document.getElementById("count-physical"),
      countConceptual: document.getElementById("count-conceptual"),
      countUnanchored: document.getElementById("count-unanchored"),
      sseIndicator: document.getElementById("sse-indicator"),
      sseLabel: document.getElementById("sse-label"),
      toast: document.getElementById("viewport-toast"),
      layerButtons: Array.from(document.querySelectorAll("#layer-toggles-bar .layer-toggle-btn")),
      wbLandmarkSearch: document.getElementById("wb-landmark-search"),
      wbSearchClear: document.getElementById("wb-search-clear"),
      wbSearchResults: document.getElementById("wb-search-results"),
      layerConceptualState: document.getElementById("layer-conceptual-state"),
      ghostDiffCard: document.getElementById("ghost-diff-card"),
      timelineEventTicks: document.getElementById("timeline-event-ticks"),
      auditPanel: document.getElementById("panel-audit"),

      btnStepPrev: document.getElementById("btn-step-prev"),
      btnPlay: document.getElementById("btn-play"),
      btnStepNext: document.getElementById("btn-step-next"),
      btnPlaySpeed: document.getElementById("btn-play-speed"),
      iconPlay: document.querySelector("#btn-play .icon-play"),
      iconPause: document.querySelector("#btn-play .icon-pause"),
      axisButtons: Array.from(document.querySelectorAll("#axis-mode-toggle .axis-btn")),
      timelinePhaseRibbon: document.getElementById("timeline-phase-ribbon"),
      timeScrubber: document.getElementById("time-scrubber"),
      revisionMarkers: document.getElementById("revision-markers"),
      timeReadout: document.getElementById("time-readout"),
      timePhaseBadge: document.getElementById("time-phase-badge"),
      timeClockMain: document.getElementById("time-clock-main"),
      timeRawSub: document.getElementById("time-raw-sub"),
      btnWorldlineExtrusion: document.getElementById("btn-worldline-extrusion"),
      wPhaseGroup: document.getElementById("w-phase-group"),
      wPhaseSlider: document.getElementById("w-phase-slider"),
      wPhaseReadout: document.getElementById("w-phase-readout"),
      sunAngleGroup: document.getElementById("sun-angle-group"),
      sunAngleSlider: document.getElementById("sun-angle-slider"),
      btnAugurLens: document.getElementById("btn-augur-lens"),
      btnAugurView: document.getElementById("btn-augur-view"),
      btnWheelTower: document.getElementById("btn-wheel-tower"),
      btnTonalAudio: document.getElementById("btn-tonal-audio"),
      btnTrajectories: document.getElementById("btn-trajectories"),
      dockRevLabel: document.getElementById("dock-rev-label"),
      btnBranchLoom: document.getElementById("btn-branch-loom"),
      branchLoomBtnLabel: document.getElementById("branch-loom-btn-label"),
      branchLoomDrawer: document.getElementById("branch-loom-drawer"),
      loomMetaCount: document.getElementById("loom-meta-count"),
      btnBranchShadows: document.getElementById("btn-branch-shadows"),
      btnMultiverse3d: document.getElementById("btn-multiverse-3d"),
      btnCloseLoom: document.getElementById("btn-close-loom"),
      branchLoomSvg: document.getElementById("branch-loom-svg"),
    };
  }

  _initModules() {
    this._ensureScalePortalOverlay();
    this._ensureCognitiveHudOverlay();

    this.engine = new SceneEngine(this.dom.canvasMount, {
      onSelectEntity: (eid, nodeData, meta) => this.handleViewportSelect(eid, nodeData, meta),
      onSelectGhost: (eid, ghostData, meta) => this.showGhostDiffCard(eid, ghostData, meta),
      onDrillContainer: (eid) => this.drillIntoContainer(eid),
      onDrillTarget: (eid, targetId, nodeData) => this.triggerSeamlessDiveIn(eid, targetId, nodeData),
      onCameraTelemetry: (telemetry) => this._handleCameraTelemetry(telemetry),
      onAutoDrill: (eid) => this.handleAutoDrill(eid),
      onAutoAscend: () => this.handleAutoAscend(),
      onAutoFractalStep: (eid, genId) => this.handleAutoFractalStep(eid, genId),
      onObservationFailureTransition: (obsFailure) => this._handleObservationFailureTransition(obsFailure),
    });

    this._cognitiveHudTimer = setInterval(() => this._syncCognitiveHud(), 120);

    this.lensManager = new LensManager(this.engine, {
      onSelectEntity: (eid) => this.selectEntity(eid),
      onDrillContainer: (eid) => this.drillIntoContainer(eid),
    });

    this.workbench = new WorkbenchUI({
      onSelectEntity: (eid) => this.selectEntity(eid, { focus: true }),
      onFocusEntity: (eid) => this.engine.focusEntity(eid),
      onDrillContainer: (eid) => this.drillIntoContainer(eid),
      onUnfoldFractal: (eid, genId) => this.unfoldFractal(eid, genId),
      onSetEntityState: (eid, machineId, nextVal) => this.setEntityStateLive(eid, machineId, nextVal),
      onCollapseModalClaim: (claimId) => this.collapseModalClaimLive(claimId),
      onMountPlugin: (pid) => this.mountPlugin(pid),
      onUnmountPlugin: (pid) => this.unmountPlugin(pid),
      onCompileBrief: (payload) => this.compileBrief(payload),
      onCheckFeasibility: (payload) => this.checkFeasibility(payload),
      onCommitCommands: (cmds, msg) => this.commitCommands(cmds, msg),
      onUploadAsset: (file, bindEid) => this.uploadAsset(file, bindEid),
      onExportSandbox: () => this.exportSandbox(),
      onImportSandbox: (file) => this.importSandbox(file),
      onOpenAudit: () => {
        if (this.state.workbenchCollapsed) this.setWorkbenchCollapsed(false);
        this.workbench.setActiveTab("audit");
      },
      onSelectEvent: (ev) => {
        if (ev) this.selectEvent(ev);
      },
      onTabChange: (tab) => {
        if (tab === "audit") this.refreshAuditData();
      },
    });
  }

  _bindControls() {
    // Sandbox selector
    this.dom.sandboxSelect.addEventListener("change", () => {
      const id = this.dom.sandboxSelect.value;
      if (id && id !== this.state.sandboxId) {
        this.switchSandbox(id);
      }
    });

    // Observer Lens selector
    this.dom.observerSelect.addEventListener("change", () => {
      const nextObs = this.dom.observerSelect.value || "omniscient";
      this.state.observerId = nextObs;
      if (nextObs !== "omniscient") {
        this.state.lastNonOmniscientObserverId = nextObs;
      } else {
        this.state.lastNonOmniscientObserverId = null;
      }
      this.engine.setSimulationContext({ observerId: this.state.observerId });
      this.engine.setObserver?.(this.state.observerId);
      this._syncObserverPerspective({ showToast: true });
      this.refreshCurrentView({ fitCamera: false });
      if (this.state.selectedEntityId) this.loadEntityDetail(this.state.selectedEntityId);
    });

    // POV Omniscient Compare Round-Trip Toggle
    this.dom.btnPovCompareToggle?.addEventListener("click", () => {
      const cur = this.state.observerId || "omniscient";
      let targetObs = "omniscient";
      if (cur !== "omniscient") {
        this.state.lastNonOmniscientObserverId = cur;
        targetObs = "omniscient";
      } else if (this.state.lastNonOmniscientObserverId) {
        targetObs = this.state.lastNonOmniscientObserverId;
      } else {
        return;
      }
      this.state.observerId = targetObs;
      if (this.dom.observerSelect) {
        this.dom.observerSelect.value = targetObs;
      }
      this.engine.setSimulationContext({ observerId: targetObs });
      this.engine.setObserver?.(targetObs);
      this._syncObserverPerspective({ showToast: true });
      this.refreshCurrentView({ fitCamera: false });
      if (this.state.selectedEntityId) this.loadEntityDetail(this.state.selectedEntityId);
    });

    // Story Sidecar collapse/expand & beat navigation
    this.dom.btnStorySidecarCollapse?.addEventListener("click", () => {
      this.setStorySidecarCollapsed(true);
    });
    this.dom.btnStorySidecarExpand?.addEventListener("click", () => {
      this.setStorySidecarCollapsed(false);
    });
    this.dom.btnStoryPrev?.addEventListener("click", () => {
      if (this.state.activeStoryBeatIndex > 0) {
        this._activateStoryBeat(this.state.activeStoryBeatIndex - 1, { fly: true });
      }
    });
    this.dom.btnStoryNext?.addEventListener("click", () => {
      if (this.state.activeStoryBeatIndex < this.state.storyBeats.length - 1) {
        this._activateStoryBeat(this.state.activeStoryBeatIndex + 1, { fly: true });
      }
    });

    // Seamless in-world 3D scene stepper controls
    this.dom.btnSceneExit?.addEventListener("click", () => this.exitActiveScene());
    this.dom.btnSceneBeatPrev?.addEventListener("click", () => {
      if (this.state.activeSceneId && this.state.activeSceneBeatIndex > 0) {
        this.setActiveSceneBeat(this.state.activeSceneBeatIndex - 1);
      }
    });
    this.dom.btnSceneBeatNext?.addEventListener("click", () => {
      const sc = (this.state.scenes || []).find((s) => s.scene_id === this.state.activeSceneId);
      const total = Array.isArray(sc?.beats) ? sc.beats.length : 0;
      if (sc && this.state.activeSceneBeatIndex < total - 1) {
        this.setActiveSceneBeat(this.state.activeSceneBeatIndex + 1);
      }
    });
    this.dom.btnScenePrevCausal?.addEventListener("click", () => {
      const targetId = this.dom.btnScenePrevCausal?.dataset?.sceneId;
      if (targetId) this.enterSeamlessScene(targetId, { beatIndex: 0 });
    });
    this.dom.btnSceneNextCausal?.addEventListener("click", () => {
      const targetId = this.dom.btnSceneNextCausal?.dataset?.sceneId;
      if (targetId) this.enterSeamlessScene(targetId, { beatIndex: 0 });
    });
    this.dom.sceneStageBar?.addEventListener("wheel", (e) => {
      const bar = this.dom.sceneStageBar;
      if (!bar || bar.scrollWidth <= bar.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        bar.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });
    window.addEventListener("ws-select-scene", (evt) => {
      const sid = evt?.detail?.sceneId;
      if (sid) this.enterSeamlessScene(sid, { beatIndex: 0 });
    });

    // 2D / 3D / 3D City Geo Map Projection Mode switch
    for (const btn of this.dom.geoModeButtons || []) {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.mapMode;
        if (!mode) return;
        this.state.geoMapMode = mode;
        this._syncGeoMapModeButtonsUI();
        if (mode === "city") {
          const preset = this.state._cityDivePreset;
          if (preset && typeof preset === "object") {
            this.engine.flyToGeoPreset(preset);
          }
        } else {
          this.engine.setGeoMapMode?.(mode);
        }
      });
    }

    // Sync segmented map-mode pill whenever backdrop programmatically morphs between 2D / 3D / 3D City
    if (this._onGeoModeChanged) {
      window.removeEventListener("ws-geo-mode-changed", this._onGeoModeChanged);
    }
    this._onGeoModeChanged = (evt) => {
      const detail = evt?.detail || {};
      const rawMode = String(detail.mode || "").toLowerCase();
      const isCity = Boolean(detail.isCity);
      const hasCityPill = Boolean(
        this.dom.btnGeoModeCity &&
        (!this.dom.btnGeoModeCity.classList.contains("hidden") || this.state._cityDivePreset)
      );
      const nextMode = isCity && hasCityPill
        ? "city"
        : rawMode === "2d" || rawMode === "3d"
        ? rawMode
        : null;
      if (!nextMode) return;
      this.state.geoMapMode = nextMode;
      this._syncGeoMapModeButtonsUI();
    };
    window.addEventListener("ws-geo-mode-changed", this._onGeoModeChanged);

    // 3D Buildings (tilesets_3d) visibility checkbox inside unified Layers popover
    this.dom.chkTilesets3D?.addEventListener("change", () => {
      const checked = Boolean(this.dom.chkTilesets3D.checked);
      this.state.tilesets3DVisible = checked;
      this.engine.setTilesets3DVisible?.(checked);
    });

    // Multi-Theater Swimlane collapse/expand toggle
    this.dom.btnToggleSwimlanes?.addEventListener("click", () => {
      this.setSwimlanesCollapsed(!this.state.swimlanesCollapsed);
    });
    window.addEventListener("resize", () => {
      if (Array.isArray(this.state.theaters) && this.state.theaters.length > 0 && !this.state.swimlanesCollapsed) {
        this._updateSwimlanePlayhead();
      }
    });

    // Basemap segmented mode switch inside unified Layers popover
    for (const btn of this.dom.basemapButtons || []) {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.imageryMode;
        if (!mode) return;
        this.state.backdropImageryMode = mode;
        this._syncBasemapButtonsUI();
        this.engine.setBackdropImageryMode?.(mode);
      });
    }

    // Branch Loom expand/collapse & actions
    this.dom.btnBranchLoom?.addEventListener("click", () => {
      this.setBranchLoomOpen(!this.state.branchLoomOpen);
    });
    this.dom.btnCloseLoom?.addEventListener("click", () => {
      this.setBranchLoomOpen(false);
    });
    this.dom.btnBranchShadows?.addEventListener("click", () => {
      this.setBranchShadows(!this.state.branchShadowsEnabled);
    });
    this.dom.btnMultiverse3d?.addEventListener("click", () => {
      if (this.state.lens === "multiverse") {
        this.exitMultiverseTopology();
      } else {
        this.enterMultiverseTopology();
      }
    });
    this.dom.btnExitTopology?.addEventListener("click", () => {
      this.exitMultiverseTopology();
    });

    // Right-edge Architectural Stratum Peel Ruler
    this.dom.stratumPeelSlider?.addEventListener("input", () => {
      this.setStratumPeel(Number(this.dom.stratumPeelSlider.value));
    });
    this.dom.stratumPeelReadout?.addEventListener("click", () => {
      this.setStratumPeel(0);
    });
    this.dom.stratumRulerCap?.addEventListener("dblclick", () => {
      this.setStratumPeel(0);
    });

    // Revision Compare toggle
    this.dom.btnRevCompare.addEventListener("click", () => {
      if (this.state.compareRevisionId) {
        this.state.compareRevisionId = null;
        this.hideGhostDiffCard();
      } else {
        this.state.compareRevisionId = this._pickCompareRevision();
      }
      this._syncRevisionCompareUI();
      this.refreshCurrentView({ fitCamera: false });
    });

    // Viewport Quick Layer Toggles
    for (const btn of this.dom.layerButtons) {
      btn.addEventListener("click", () => {
        const key = btn.dataset.layer;
        if (!key || !(key in this.state.layers)) return;
        this.state.layers[key] = !this.state.layers[key];
        this._syncLayerTogglesUI();
        this._applyLayerVisibility();
      });
    }

    // Fallback click listener for CSS2D revision ghost labels
    this.dom.canvasMount?.addEventListener("click", (e) => {
      const ghostEl = e.target?.closest?.(".scene-label.is-ghost");
      if (!ghostEl) return;
      const ghosts = Array.isArray(this.state.sceneData?.ghost_nodes) ? this.state.sceneData.ghost_nodes : [];
      if (ghosts.length === 0) return;
      const explicitId = ghostEl.dataset?.entityId || null;
      const labelText = (ghostEl.textContent || "").trim();
      const matched =
        (explicitId ? ghosts.find((g) => g.id === explicitId) : null) ||
        ghosts.find((g) => labelText.startsWith(g.name || g.id));
      if (matched) {
        e.stopPropagation();
        this.showGhostDiffCard(matched.id, matched, { isGhost: true });
      }
    });

    // Cinema Mode toggle button + floating restore pill + H keyboard shortcut
    this.dom.btnCinema?.addEventListener("click", () => {
      this.setCinemaMode(!this.state.cinemaMode);
    });
    this.dom.btnExitCinema?.addEventListener("click", () => {
      this.setCinemaMode(false);
    });
    window.addEventListener("keydown", (e) => {
      const tag = (e.target?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "h" || e.key === "H") {
        e.preventDefault();
        this.setCinemaMode(!this.state.cinemaMode);
      } else if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        const cmp = this.engine?.recordHolonomyPath?.("A");
        this._syncCognitiveHud(true);
        if (cmp?.pathA) {
          this.showToast(`Holonomy 路径 A 已记录 (${cmp.pathA.phaseDeg.toFixed(1)}°)`, "info");
        }
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        const cmp = this.engine?.recordHolonomyPath?.("B");
        this._syncCognitiveHud(true);
        if (cmp?.pathB) {
          this.showToast(`Holonomy 路径 B 已记录 (${cmp.pathB.phaseDeg.toFixed(1)}° · 差值 ${cmp.deltaDeg.toFixed(1)}°)`, "info");
        }
      } else if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        const nextMode = !this.engine?._cognitiveState?.poleDragMode;
        this.engine?.setPoleDragMode?.(nextMode);
        this._syncCognitiveHud(true);
        this.showToast(nextMode ? "反演极点 P 拖拽模式已开启（拖动光纤交汇区）" : "反演极点 P 拖拽模式已关闭", "info");
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        this.engine.fitCameraToContent(false);
        this.showToast(t("toast.resetView"), "info");
      } else if (e.key >= "1" && e.key <= "9") {
        const presets = this._resolveCameraPresets(this.state.sceneData);
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < presets.length) {
          e.preventDefault();
          this.applyCameraPreset(presets[idx]);
        }
      } else if (e.key === "Escape") {
        if (this.state.cinemaMode) {
          e.preventDefault();
          this.setCinemaMode(false);
        } else if (this.state.lens === "multiverse") {
          e.preventDefault();
          this.exitMultiverseTopology();
        } else if (this.state.layersPopoverOpen) {
          e.preventDefault();
          this.setLayersPopoverOpen(false);
        } else if (this.state.branchLoomOpen) {
          e.preventDefault();
          this.setBranchLoomOpen(false);
        } else if (this.state.activeGhostDiff) {
          e.preventDefault();
          this.hideGhostDiffCard();
        } else if (this.dom.wbSearchResults && !this.dom.wbSearchResults.classList.contains("hidden")) {
          e.preventDefault();
          this.dom.wbSearchResults.classList.add("hidden");
        } else if (!this.state.workbenchCollapsed) {
          e.preventDefault();
          this.setWorkbenchCollapsed(true);
        }
      }
    });

    // Landmark Quick-Search inside Right Workbench Drawer
    this.dom.wbLandmarkSearch?.addEventListener("input", () => {
      this._renderLandmarkSearchResults(this.dom.wbLandmarkSearch.value);
    });
    this.dom.wbLandmarkSearch?.addEventListener("focus", () => {
      if ((this.dom.wbLandmarkSearch.value || "").trim()) {
        this._renderLandmarkSearchResults(this.dom.wbLandmarkSearch.value);
      }
    });
    this.dom.wbLandmarkSearch?.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        this.dom.wbLandmarkSearch.value = "";
        this._renderLandmarkSearchResults("");
        this.dom.wbLandmarkSearch.blur();
      } else if (e.key === "Enter") {
        const firstBtn = this.dom.wbSearchResults?.querySelector(".wb-search-item[data-entity-id]");
        if (firstBtn) {
          e.preventDefault();
          firstBtn.click();
        }
      }
    });
    this.dom.wbSearchClear?.addEventListener("click", () => {
      if (this.dom.wbLandmarkSearch) {
        this.dom.wbLandmarkSearch.value = "";
        this.dom.wbLandmarkSearch.focus();
      }
      this._renderLandmarkSearchResults("");
    });
    document.addEventListener("pointerdown", (e) => {
      const wrap = document.getElementById("wb-search-wrap");
      if (wrap && !wrap.contains(e.target)) {
        this.dom.wbSearchResults?.classList.add("hidden");
      }
    });

    // Language toggle (zh-CN / EN)
    this.dom.btnLang?.addEventListener("click", () => {
      toggleLang();
      this._applyLanguage();
      this.refreshCurrentView({ fitCamera: false });
    });

    // Theme toggle
    this.dom.btnTheme.addEventListener("click", () => {
      this._userToggledTheme = true;
      const next = this.state.theme === "light" ? "dark" : "light";
      this.setTheme(next);
    });

    // Workbench collapse toggle
    this.dom.btnToggleWorkbench.addEventListener("click", () => {
      this.setWorkbenchCollapsed(!this.state.workbenchCollapsed);
    });

    // HUD buttons
    this.dom.btnResetCamera.addEventListener("click", () => {
      this.engine.fitCameraToContent(false);
    });

    this.dom.cameraPresetsBar?.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        this.dom.cameraPresetsBar.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });

    this.dom.btnHudLayersPopover?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.setLayersPopoverOpen(!this.state.layersPopoverOpen);
    });

    this.dom.btnToggleStratumRuler?.addEventListener("click", () => {
      this.setStratumRulerVisible(!this.state.stratumRulerVisible);
    });

    document.addEventListener("pointerdown", (e) => {
      if (!this.state.layersPopoverOpen) return;
      if (this.dom.hudLeft && this.dom.hudLeft.contains(e.target)) return;
      this.setLayersPopoverOpen(false);
    });

    this.dom.btnFollowFocus.addEventListener("click", () => {
      this.followPrimaryEntity();
    });

    this.dom.btnAutoZoom?.addEventListener("click", () => {
      this.state.autoZoomEnabled = !this.state.autoZoomEnabled;
      this.engine.setAutoZoom(this.state.autoZoomEnabled);
      this._syncAutoZoomUI();
    this._syncLayerTogglesUI();
    if (this.state.activeGhostDiff) {
      this._renderGhostDiffCard();
    }
    });

    this.dom.hudReceiptPill.addEventListener("click", () => {
      if (this.state.workbenchCollapsed) this.setWorkbenchCollapsed(false);
      this.workbench.setActiveTab("audit");
    });

    // Timeline Dock controls
    this.dom.btnPlay.addEventListener("click", () => {
      this.setPlaying(!this.state.playing);
    });

    this.dom.btnStepPrev?.addEventListener("click", () => {
      this.stepEvent(-1);
    });

    this.dom.btnStepNext?.addEventListener("click", () => {
      this.stepEvent(1);
    });

    this.dom.btnPlaySpeed?.addEventListener("click", () => {
      const speeds = [0.5, 1, 2];
      const curIdx = speeds.indexOf(Number(this.state.playSpeed) || 1);
      const nextSpeed = speeds[(curIdx + 1) % speeds.length];
      this.state.playSpeed = nextSpeed;
      if (this.dom.btnPlaySpeed) {
        this.dom.btnPlaySpeed.textContent = `${nextSpeed}x`;
      }
      if (this.state.playing) {
        this.setPlaying(true);
      }
    });

    for (const btn of this.dom.axisButtons) {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.axisMode;
        if (!mode || mode === this.state.axisMode) return;
        this.state.axisMode = mode;
        this._syncAxisModeUI();
        this.refreshCurrentView({ fitCamera: false });
      });
    }

    this.dom.timeScrubber.addEventListener("input", () => {
      const nextT = Number(this.dom.timeScrubber.value);
      if (this._scrubOriginT === null) {
        this._scrubOriginT = this.state.t;
        this.state.prevT = this._scrubOriginT;
      }
      this.state.t = nextT;
      this._updateTimeReadout();
      this._emitTimeFlow(nextT);
      this._updateLoomPlayhead();
      this.engine.setSimulationContext({ t: nextT });
      this._scheduleScrubRefresh();
    });

    this.dom.btnWorldlineExtrusion?.addEventListener("click", () => {
      this.setWorldlineExtrusion(!this.state.worldlineExtrusionEnabled);
    });

    this.dom.wPhaseSlider?.addEventListener("input", () => {
      this.setWPhase(Number(this.dom.wPhaseSlider.value), { refresh: true });
    });

    this.dom.wPhaseReadout?.addEventListener("click", () => {
      this.setWPhase(0, { refresh: true });
    });

    window.addEventListener("keydown", (ev) => {
      if (!ev.altKey || ev.ctrlKey || ev.metaKey) return;
      const tag = (ev.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      const key = String(ev.key || "").toLowerCase();
      if (key === "p") {
        ev.preventDefault();
        const order = ["off", "exterior", "lookin", "immersed"];
        const idx = order.indexOf(this.state.nestedPortalMode || "off");
        const next = order[(idx + 1) % order.length];
        this.setNestedPortalMode(next);
      } else if (key === "e") {
        ev.preventDefault();
        const order = ["auto", "eversion_halfway", "inverted_stable", "fractured_plates"];
        const idx = order.indexOf(this.state.eversionMode || "auto");
        const next = order[(idx + 1) % order.length];
        this.setEversionMode(next);
      }
    });

    this.dom.sunAngleSlider?.addEventListener("input", () => {
      this.setSunAngleDeg(Number(this.dom.sunAngleSlider.value));
    });

    this.dom.btnAugurLens?.addEventListener("click", () => {
      this.setAugurLens(!this.state.augurLensEnabled);
    });

    this.dom.btnAugurView?.addEventListener("click", () => {
      this.setAugurView(!this.state.augurViewEnabled);
    });

    this.dom.btnWheelTower?.addEventListener("click", () => {
      this.setWheelToTower(!this.state.wheelTowerEnabled);
    });

    this.dom.btnTonalAudio?.addEventListener("click", () => {
      this.setTonalAudio(!this.state.tonalAudioEnabled);
    });

    this.dom.btnTrajectories.addEventListener("click", () => {
      this.state.showTrajectories = !this.state.showTrajectories;
      this.dom.btnTrajectories.classList.toggle("active", this.state.showTrajectories);
      this.dom.btnTrajectories.setAttribute("aria-pressed", this.state.showTrajectories ? "true" : "false");
      this.refreshCurrentView({ fitCamera: false });
    });
  }

  /* ==================== BOOT & SANDBOX SWITCH ==================== */

  async boot() {
    this.setWorkbenchCollapsed(true);
    this.setStratumRulerVisible(false);
    this._applyLanguage();
    this._syncLayerTogglesUI();
    this._applyLayerVisibility();
    try {
      const { sandboxes, active_id } = await this.api.listSandboxes();
      (window.__bootTimeline || (window.__bootTimeline = [])).push(["api:list", Math.round(performance.now())]);
      this.state.sandboxes = sandboxes;
      this._renderSandboxSelect();

      const _qs = new URLSearchParams(window.location.search); const urlSb = _qs.get("sandbox_id") || _qs.get("sandbox");
      const hasUrlSb = urlSb && sandboxes.some((s) => (s.id || s.sandbox_id) === urlSb);
      const chosenId = (hasUrlSb ? urlSb : null) || active_id || sandboxes[0]?.id || null;
      if (chosenId) {
        this.dom.sandboxSelect.value = chosenId;
        await this.switchSandbox(chosenId);
      } else {
        this.showToast(t("toast.noSandboxes"), "info");
        this.workbench.renderBuild({ sceneData: null, registries: {}, currentTime: 0 });
      }
    } catch (err) {
      this.showToast(t("toast.listFailed", { msg: err.message }), "error");
    }
  }

  _applyLanguage() {
    applyStaticTranslations(document);
    this._syncAutoZoomUI();
    this._syncRevisionCompareUI();
    this._syncBranchLoomUI();
    this._updateTimeReadout();
    const connected = !this.dom.sseIndicator?.classList.contains("disconnected");
    if (this.dom.sseLabel) {
      this.dom.sseLabel.textContent = connected ? t("hud.sse.live") : t("hud.sse.offline");
    }
    if (this.state.sceneData) {
      this._syncSceneHUD(this.state.sceneData);
    } else {
      this._updateReceiptPill(null);
    }
    this._renderAllPanels();
  }

  _syncAutoZoomUI() {
    if (!this.dom.btnAutoZoom) return;
    this.dom.btnAutoZoom.classList.toggle("active", this.state.autoZoomEnabled);
    this.dom.btnAutoZoom.setAttribute("aria-pressed", this.state.autoZoomEnabled ? "true" : "false");
    if (this.dom.autoZoomLabel) {
      this.dom.autoZoomLabel.textContent = this.state.autoZoomEnabled ? t("hud.autoZoomOn") : t("hud.autoZoomOff");
    }
  }

  async switchSandbox(sandboxId, options = {}) {
    const seamless = options?.seamlessTransition || null;
    this.setPlaying(false);
    this._abortPending();
    this._portalZoomInDwellStart = null;
    this._portalZoomOutDwellStart = null;
    if (!seamless) {
      this._hidePortalHint();
      this._portalCooldownUntil = performance.now() + 1800;
      if (this._lastDrillParent && this._lastDrillParent.childId !== sandboxId) {
        this._lastDrillParent = null;
      }
    }

    this.state.sandboxId = sandboxId;
    if (this.dom.sandboxSelect && this.dom.sandboxSelect.value !== sandboxId) {
      this.dom.sandboxSelect.value = sandboxId;
    }
    this.state.branchId = "main";
    this.state.branches = [];
    this.state.revisionId = null;
    this.state.compareRevisionId = null;
    this.state.revisions = [];
    this.state.observerId = "omniscient";
    this.state.lastNonOmniscientObserverId = null;
    this.state.minimalHud = false;
    this.state.storyBeats = [];
    this.state.activeStoryBeatIndex = 0;
    this.state.storySidecarCollapsed = false;
    this.state.backdropImageryMode = "offline";
    this.state._storySidecarSandboxId = null;
    this.state._basemapInitializedForSandbox = null;
    this.state.tacticalLayers = {};
    this.state.selectedEvent = null;
    this.state._timelineEvents = [];
    this.state.theaters = [];
    this.state.swimlanesCollapsed = false;
    this.state.geoMapMode = "2d";
    this.state.tilesets3DVisible = true;
    this.state._cityDivePreset = null;
    this.state._swimlaneBounds = [0, 10];
    this.dom.btnGeoModeCity?.classList.add("hidden");
    this.dom.hudTilesets3DSection?.classList.add("hidden");
    if (this.dom.chkTilesets3D) this.dom.chkTilesets3D.checked = true;
    delete document.documentElement.dataset.uiSkin;
    delete document.documentElement.dataset.minimalHud;
    delete document.documentElement.dataset.hasTheaters;
    this.dom.storySidecar?.classList.add("hidden");
    this.dom.topbarBranchSwitch?.classList.add("hidden");
    this.dom.sceneStageBar?.classList.add("hidden");
    this.dom.sceneStageCard?.classList.add("hidden");
    this.state.scenes = [];
    this.state.activeSceneId = null;
    this.state.activeSceneBeatIndex = 0;
    this.state.activeSceneMaxFloor = null;
    this.dom.topbarPhaseRail?.classList.add("hidden");
    this.dom.geoMapModeSwitch?.classList.add("hidden");
    this.dom.swimlanePanel?.classList.add("hidden");
    this.dom.dockActiveEvent?.classList.add("hidden");
    this.dom.btnToggleSwimlanes?.classList.add("hidden");
    this.dom.timelineDock?.classList.remove("is-swimlanes-collapsed");
    this.state.rootId = null;
    this.state.activePresetId = null;
    this._initialRootApplied = false;
    this._hasManuallyAscendedToRoot = false;
    this.state.selectedEntityId = null;
    this.state.entityDetail = null;
    this.state.fractalResult = null;
    this.state.fractalDepth = 2;
    this.state.scaleFramesById = new Map();
    this.state.entityAttrsById = new Map();
    this.state.sandboxMetadata = {};
    this.state.briefResult = null;
    this.state.feasibilityResult = null;
    this.state.lens = "containment";
    this.state.branchLoomOpen = false;
    this.state.branchShadowsEnabled = false;
    this.state.worldlineExtrusionEnabled = false;
    this.state.xrayEnabled = false;
    this.state.showTrajectories = false;
    this.state.wPhase = 0;
    this.state.wSlice = 0;
    this.state.stratumPeel = 0;
    this.state.t = 0;
    this.state.prevT = 0;
    this._scrubOriginT = null;
    this._lastTimeFlowTs = null;
    this._lastTimeFlowT = null;
    this.state.snapshotEvents = [];
    this.state.multiverseData = null;
    this.state.sliceData = null;
    this.hideGhostDiffCard();

    this.dom.btnTrajectories?.classList.remove("active");
    this.dom.btnTrajectories?.setAttribute("aria-pressed", "false");
    this.setWPhase(0, { refresh: false });
    this.setAugurLens(false);
    this.setAugurView(false);
    this.setWheelToTower(false);
    this.setStratumPeel(0);
    this._syncWorldlineExtrusionUI();
    this._syncTopologyUI();
    this._syncBranchLoomUI();
    this._syncRevisionCompareUI();
    this.lensManager.setWorldlineExtrusion?.(false, null);
    this.lensManager.setBranchShadows?.(false, null);
    this.engine.setBranchShadows?.(false, null);
    this.engine.setTimeFlow?.(0, 0);

    this.engine.setSimulationContext({
      sandboxId,
      t: 0,
      wSlice: 0,
      observerId: "omniscient",
      revisionId: "rev_0",
      xray: false,
    });
    this.engine.setSelectedEntity(null);
    this.lensManager.resetHistory();

    // Connect live SSE stream for this sandbox
    this.api.connectEvents(sandboxId, {
      onStatus: (connected) => {
        this.dom.sseIndicator.classList.toggle("disconnected", !connected);
        this.dom.sseLabel.textContent = connected ? t("hud.sse.live") : t("hud.sse.offline");
      },
      onEvent: (evt) => {
        if (evt.type === "heartbeat") return;
        this._scheduleSseRefresh(evt);
      },
    });

    // Fetch registries + snapshot metadata (scale_frames & generic entity attrs) before initial scene render
    const [registries] = await Promise.all([
      this.api.getRegistries(sandboxId),
      this._loadSnapshotIndex(sandboxId),
      this._loadSandboxBranches(sandboxId),
    ]);
    this.state.registries = registries || {};
    (window.__bootTimeline || (window.__bootTimeline = [])).push(["api:boot-parallel", Math.round(performance.now())]);

    const sandboxRec = Array.isArray(this.state.sandboxes)
      ? this.state.sandboxes.find((s) => (s.id || s.sandbox_id) === sandboxId)
      : null;
    const defaultObsId =
      this.state.sandboxMetadata?.default_observer_id ??
      sandboxRec?.metadata?.default_observer_id;
    if (typeof defaultObsId === "string" && defaultObsId.trim()) {
      this.state.observerId = defaultObsId.trim();
      if (this.state.observerId !== "omniscient") {
        this.state.lastNonOmniscientObserverId = this.state.observerId;
      }
      this.engine.setSimulationContext({ observerId: this.state.observerId });
    }

    await this.refreshCurrentView({ fitCamera: true, useDefaultTime: true });
    (window.__bootTimeline || (window.__bootTimeline = [])).push(["view:scene", Math.round(performance.now())]);
    if (seamless) {
      this._applySeamlessLandingCamera(seamless);
    }
    this._renderAllPanels();
    (window.__bootTimeline || (window.__bootTimeline = [])).push(["panels:first", Math.round(performance.now())]);
    // Audit chrome (faction/plugin lists) is non-blocking: it used to sit between the first
    // rendered frame and an interactive app, costing ~3 s of queued API time on the boot path.
    // Keep the panels, but fill them in after the user can already move the camera.
    const auditKick = () => {
      this.refreshAuditData()
        .then(() => {
          this._renderAllPanels();
          (window.__bootTimeline || (window.__bootTimeline = [])).push(["audit:done", Math.round(performance.now())]);
        })
        .catch(() => {});
    };
    if (typeof requestIdleCallback === "function") requestIdleCallback(auditKick, { timeout: 2500 });
    else setTimeout(auditKick, 400);
  }

  async _loadSnapshotIndex(sandboxId) {
    try {
      const snap = await this.api.getSnapshot(sandboxId);
      const frames = new Map();
      for (const sf of Array.isArray(snap?.scale_frames) ? snap.scale_frames : []) {
        const fid = sf.frame_id || sf.id;
        if (fid) frames.set(fid, sf);
      }
      const attrsMap = new Map();
      for (const ent of Array.isArray(snap?.entities) ? snap.entities : []) {
        const eid = ent.entity_id || ent.id;
        if (eid && ent.attrs && typeof ent.attrs === "object") {
          attrsMap.set(eid, ent.attrs);
        }
      }
      this.state.scaleFramesById = frames;
      this.state.entityAttrsById = attrsMap;
      this.state.snapshotEvents = Array.isArray(snap?.events) ? snap.events : [];
      this.state.sandboxMetadata =
        snap?.metadata && typeof snap.metadata === "object" ? snap.metadata : {};
    } catch {
      this.state.scaleFramesById = new Map();
      this.state.entityAttrsById = new Map();
      this.state.snapshotEvents = [];
      this.state.sandboxMetadata = {};
    }
  }

  async _loadSandboxBranches(sandboxId) {    try {
      const mv = await this.api.getMultiverseView(sandboxId, { observer_id: this.state.observerId });
      this.state.multiverseData = mv || null;
      const branches = Array.isArray(mv?.branches) ? mv.branches : [];
      this.state.branches = branches;
      this._syncBranchLoomUI();
    } catch {
      this.state.multiverseData = null;
      this.state.branches = [];
      this._syncBranchLoomUI();
    }
  }

  /* ==================== CORE VIEW REFRESH ==================== */

  async refreshCurrentView({ fitCamera = false, useDefaultTime = false } = {}) {
    if (!this.state.sandboxId) return;
    if (this._viewAbort) this._viewAbort.abort();
    const controller = new AbortController();
    this._viewAbort = controller;

    try {
      if (this.state.lens === "multiverse") {
        const mv = await this.api.getMultiverseView(
          this.state.sandboxId,
          { observer_id: this.state.observerId },
          controller.signal
        );
        this.state.multiverseData = mv;
        if (Array.isArray(mv.branches)) {
          this.state.branches = mv.branches;
          this._syncBranchLoomUI();
        }
        this._updateReceiptPill(mv.receipt);
        await this.lensManager.renderMultiverse(mv, { fitCamera });
      } else {
        // Containment lens (/view/scene + optional /view/diff)
        const query = {
          t: useDefaultTime ? null : this.state.t,
          axis_mode: this.state.axisMode,
          branch_id: this.state.branchId,
          revision_id: this.state.revisionId,
          compare_revision_id: this.state.compareRevisionId,
          observer_id: this.state.observerId,
          root_id: this.state.rootId,
          w_slice: this.state.wSlice,
        };

        const scene = await this.api.getSceneView(this.state.sandboxId, query, controller.signal);

        // Preserve warm-white architectural sandbox as default theme; user switches dark mode via theme button

        // Generic initial_root_id landing: auto-drill into declared starting container on initial sandbox load
        if (
          useDefaultTime &&
          !this.state.rootId &&
          !this._initialRootApplied &&
          !this._hasManuallyAscendedToRoot &&
          typeof scene?.initial_root_id === "string" &&
          scene.initial_root_id.trim()
        ) {
          this._initialRootApplied = true;
          this.state.rootId = scene.initial_root_id.trim();
          return await this.refreshCurrentView({ fitCamera: true, useDefaultTime: true });
        }

        if (Array.isArray(scene?.nodes)) {
          for (const n of scene.nodes) {
            const cachedAttrs = this.state.entityAttrsById.get(n.id);
            if (cachedAttrs && !n.attrs) {
              n.attrs = cachedAttrs;
            }
          }
        }
        this.state.sceneData = scene;

        // Sync returned query bounds, revisions, observers, conditional controls
        if (Array.isArray(scene.time_bounds) && scene.time_bounds.length === 2) {
          this.state.timeBounds = [Number(scene.time_bounds[0]) || 0, Number(scene.time_bounds[1]) || 10];
        }
        if (useDefaultTime && scene.query && scene.query.t !== undefined && scene.query.t !== null) {
          let initT = Number(scene.query.t) || 0;
          const _clockCfg = resolveTimelineClockConfig(scene, this.state.sandboxMetadata, this.state.branchId);
          if (_clockCfg && Number.isFinite(Number(_clockCfg.default_t))) {
            initT = Number(_clockCfg.default_t);
          } else if (_clockCfg && Array.isArray(_clockCfg.display_range) && _clockCfg.display_range.length === 2) {
            const [dMin, dMax] = _clockCfg.display_range.map(Number);
            if (Number.isFinite(dMin) && Number.isFinite(dMax) && dMax > dMin) {
              initT = Math.min(dMax, Math.max(dMin, initT));
            }
          }
          this.state.t = initT;
          this.state.prevT = initT;
        }
        if (scene.query?.revision_id && !this.state.revisionId) {
          this.state.revisionId = scene.query.revision_id;
        }
        if (Array.isArray(scene.revisions)) {
          this.state.revisions = scene.revisions;
        }

        this.engine.setSimulationContext({
          t: this.state.t,
          wSlice: this.state.wSlice,
          observerId: this.state.observerId,
          branchId: this.state.branchId || "main",
          revisionId: this.state.revisionId || "rev_0",
          effectiveTemporalRegimes: scene.effective_temporal_regimes || {},
          groundingSummary: scene.grounding_summary || null,
          contagionSummary: scene.contagion_summary || null,
        });

        // Fetch /view/diff if trajectories toggled or time changed
        let diffData = null;
        if (this.state.showTrajectories || Math.abs(this.state.t - this.state.prevT) > 0.01) {
          try {
            const tFrom = this.state.showTrajectories ? this.state.timeBounds[0] : Math.min(this.state.prevT, this.state.t);
            const tTo = this.state.showTrajectories ? this.state.timeBounds[1] : Math.max(this.state.prevT, this.state.t);
            diffData = await this.api.getDiffView(
              this.state.sandboxId,
              {
                t_from: tFrom,
                t_to: tTo,
                branch_id: this.state.branchId,
                revision_id: this.state.revisionId,
                observer_id: this.state.observerId,
              },
              controller.signal
            );
            this.state.diffData = diffData;
          } catch {
            diffData = null;
          }
        }

        this._syncSceneHUD(scene);
        await this.lensManager.renderContainment(scene, {
          diffData,
          showTrajectories: this.state.showTrajectories,
          fitCamera,
        });
        this.state.prevT = this.state.t;
        this._scrubOriginT = null;
        this._applyLayerVisibility();

        // Re-overlay fractal if still active on selected entity
        if (this.state.fractalResult && this.state.selectedEntityId) {
          this.lensManager.renderFractalOverlay(this.state.selectedEntityId, this.state.fractalResult);
        }

        // Keep in-place dimensional instruments synchronized with the primary world
        if (this.state.stratumPeel > 0) {
          this.engine.setStratumPeel?.(this.state.stratumPeel);
        }
        if (Math.abs(this.state.wPhase) > 0.001) {
          this.engine.setWPhase?.(this.state.wPhase);
        }
        if (this.state.branchShadowsEnabled) {
          this.lensManager.setBranchShadows?.(true, this.state.multiverseData);
          this.engine.setBranchShadows?.(true, this.state.multiverseData);
        }
        if (this.state.worldlineExtrusionEnabled) {
          await this._refreshWorldlineExtrusion(controller.signal);
        }
        this._syncBranchLoomUI();
      }

      this._renderAllPanels();
    } catch (err) {
      if (err?.name === "AbortError") return;
      this.showToast(t("toast.viewError", { msg: err.message }), "error");
    }
  }

  /* ==================== VIEWPORT LAYERS & GHOST REVISION DIFF ==================== */

  _syncLayerTogglesUI() {
    for (const btn of this.dom.layerButtons || []) {
      const key = btn.dataset.layer;
      if (!key || !(key in this.state.layers)) continue;
      const on = Boolean(this.state.layers[key]);
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    if (this.dom.layerConceptualState) {
      this.dom.layerConceptualState.textContent = this.state.layers.conceptual
        ? t("hud.layer.expanded")
        : t("hud.layer.folded");
    }
  }

  _applyLayerVisibility() {
    this.engine.setConceptualVisible?.(this.state.layers.conceptual);
    this.engine.setUnanchoredVisible?.(this.state.layers.unanchored);
    this.engine.setBackdropVisible?.(this.state.layers.backdrop);
    this.engine.setEnvelopesVisible?.(this.state.layers.envelopes);
    const backdrop = this.engine._backdropInstance;
    if (backdrop?.setDistanceRingsVisible) {
      backdrop.setDistanceRingsVisible(Boolean(this.state.layers.distanceRings));
    }
    if (backdrop?.setOverlayVisibility) {
      backdrop.setOverlayVisibility("borders", Boolean(this.state.layers.borders));
      backdrop.setOverlayVisibility("roads", Boolean(this.state.layers.roads));
      backdrop.setOverlayVisibility("rivers", Boolean(this.state.layers.roads));
      backdrop.setOverlayVisibility("vegetation", Boolean(this.state.layers.vegetation));
      backdrop.setOverlayVisibility("dynamics", Boolean(this.state.layers.dynamics));
      backdrop.setOverlayVisibility("towers", Boolean(this.state.layers.towers));
      for (const [tKey, tOn] of Object.entries(this.state.tacticalLayers || {})) {
        backdrop.setOverlayVisibility(tKey, Boolean(tOn));
      }
    }
    this.engine.setLabelsVisible?.(Boolean(this.state.layers.labels));
  }

  _renderLandmarkSearchResults(rawQuery) {
    const resultsEl = this.dom.wbSearchResults;
    const clearBtn = this.dom.wbSearchClear;
    if (!resultsEl) return;

    const q = String(rawQuery || "").trim().toLowerCase();
    if (clearBtn) clearBtn.classList.toggle("hidden", !q);
    if (!q) {
      resultsEl.innerHTML = "";
      resultsEl.classList.add("hidden");
      return;
    }

    const nodes = Array.isArray(this.state.sceneData?.nodes) ? this.state.sceneData.nodes : [];
    const nameById = new Map(nodes.map((n) => [n.id, n.observed_form?.label_override || n.name || n.id]));
    const matches = [];
    for (const n of nodes) {
      const displayName = String(n.observed_form?.label_override || n.name || n.id || "");
      const attrs = n.attrs || {};
      const haystacks = [
        displayName,
        n.id,
        attrs.short_label,
        attrs.name_en,
        attrs.name_zh,
        attrs.province,
        attrs.region,
        attrs.culture,
        n.type,
      ]
        .filter(Boolean)
        .map((s) => String(s).toLowerCase());

      let score = 0;
      if (displayName.toLowerCase() === q || String(n.id).toLowerCase() === q) score = 100;
      else if (displayName.toLowerCase().startsWith(q)) score = 70;
      else if (haystacks.some((h) => h.startsWith(q))) score = 50;
      else if (haystacks.some((h) => h.includes(q))) score = 25;
      if (score === 0) continue;

      const style = String(attrs.visual_style || attrs.style || "").toLowerCase();
      if (style === "landmark_anchor" || style === "cartographic_pin") score += 12;
      else if (style === "city_major") score += 8;
      else if (style === "region_label") score += 5;

      const parentName = n.parent_id ? nameById.get(n.parent_id) || "" : "";
      const metaParts = [attrs.province || attrs.region || parentName, attrs.culture || n.type].filter(Boolean);
      matches.push({ node: n, displayName, metaText: metaParts.join(" · "), score });
    }

    matches.sort((a, b) => b.score - a.score || a.displayName.localeCompare(b.displayName));
    const top = matches.slice(0, 24);
    resultsEl.innerHTML = "";

    if (top.length === 0) {
      const empty = document.createElement("div");
      empty.className = "wb-search-empty";
      empty.textContent = t("search.empty");
      resultsEl.appendChild(empty);
      resultsEl.classList.remove("hidden");
      return;
    }

    for (const item of top) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wb-search-item";
      btn.dataset.entityId = item.node.id;
      btn.setAttribute("role", "option");

      const main = document.createElement("span");
      main.className = "wb-search-item-main";
      const nameSpan = document.createElement("span");
      nameSpan.className = "wb-search-item-name";
      nameSpan.textContent = item.displayName;
      main.appendChild(nameSpan);
      if (item.metaText) {
        const metaSpan = document.createElement("span");
        metaSpan.className = "wb-search-item-meta";
        metaSpan.textContent = item.metaText;
        main.appendChild(metaSpan);
      }

      const flySpan = document.createElement("span");
      flySpan.className = "wb-search-item-fly";
      flySpan.textContent = t("search.flyTo");

      btn.appendChild(main);
      btn.appendChild(flySpan);
      btn.addEventListener("click", () => {
        resultsEl.classList.add("hidden");
        this.selectEntity(item.node.id);
        this.engine.focusEntity(item.node.id);
      });
      resultsEl.appendChild(btn);
    }
    resultsEl.classList.remove("hidden");
  }


  handleViewportSelect(entityId, nodeData = null, meta = null) {
    if (this.state.layersPopoverOpen) this.setLayersPopoverOpen(false);
    const isGhost = Boolean(
      meta?.isGhost === true ||
      meta?.userData?.isGhost === true ||
      nodeData?.isGhost === true ||
      nodeData?.userData?.isGhost === true ||
      (Array.isArray(nodeData?.badges) && nodeData.badges.includes("revision_ghost"))
    );
    if (isGhost) {
      this.showGhostDiffCard(entityId, nodeData, meta);
      return;
    }
    this.selectEntity(entityId);
  }

  showGhostDiffCard(entityId, ghostNodeData = null, meta = null) {
    const ghosts = Array.isArray(this.state.sceneData?.ghost_nodes) ? this.state.sceneData.ghost_nodes : [];
    const nodes = Array.isArray(this.state.sceneData?.nodes) ? this.state.sceneData.nodes : [];
    const resolvedId = entityId || ghostNodeData?.id || meta?.entityId || null;
    const ghostNode =
      (ghostNodeData && (ghostNodeData.id || ghostNodeData.name) ? ghostNodeData : null) ||
      (resolvedId ? ghosts.find((g) => g.id === resolvedId) : null);
    if (!ghostNode) return;
    const liveNode = resolvedId ? nodes.find((n) => n.id === resolvedId) || null : null;
    this.state.activeGhostDiff = {
      entityId: resolvedId || ghostNode.id,
      ghostNode,
      liveNode,
    };
    this._renderGhostDiffCard();
  }

  hideGhostDiffCard() {
    this.state.activeGhostDiff = null;
    if (this.dom.ghostDiffCard) {
      this.dom.ghostDiffCard.classList.add("hidden");
      this.dom.ghostDiffCard.innerHTML = "";
    }
  }

  _renderGhostDiffCard() {
    const card = this.dom.ghostDiffCard;
    const info = this.state.activeGhostDiff;
    if (!card || !info?.ghostNode) return;

    const { entityId, ghostNode, liveNode } = info;
    const nodes = Array.isArray(this.state.sceneData?.nodes) ? this.state.sceneData.nodes : [];
    const nameMap = new Map(nodes.map((n) => [n.id, n.name || n.id]));
    const oldRev = ghostNode.ghost_from_revision || this.state.compareRevisionId || t("scene.priorRev");
    const curRev = this.state.revisionId || "latest";

    const fmtCoords = (node) => {
      const c = node?.spatial_anchor?.coords;
      return Array.isArray(c) ? `[${c.map((v) => fmtNum(v)).join(", ")}]` : t("inspect.unanchored");
    };
    const fmtContainer = (node) => {
      const pid = node?.spatial_anchor?.container_id || node?.parent_id;
      return pid ? nameMap.get(pid) || pid : t("inspect.rootNone");
    };
    const fmtExistence = (node) => {
      if (!node) return t("ghostDiff.removedInCurrent");
      return node.in_world_exists === false ? t("inspect.nonExistent") : node.ontological_mode || "existent";
    };
    const fmtStates = (node) => {
      const st = node?.states;
      if (!st || typeof st !== "object" || Object.keys(st).length === 0) return "—";
      return Object.entries(st)
        .map(([k, v]) => `${k}=${fmtReadable(v)}`)
        .join(", ");
    };

    const rows = [
      {
        label: t("ghostDiff.field.name"),
        oldVal: ghostNode.name || entityId,
        curVal: liveNode ? liveNode.name || entityId : t("ghostDiff.removedInCurrent"),
      },
      {
        label: t("ghostDiff.field.container"),
        oldVal: fmtContainer(ghostNode),
        curVal: liveNode ? fmtContainer(liveNode) : "—",
      },
      {
        label: t("ghostDiff.field.coords"),
        oldVal: fmtCoords(ghostNode),
        curVal: liveNode ? fmtCoords(liveNode) : "—",
      },
      {
        label: t("ghostDiff.field.stratum"),
        oldVal: String(ghostNode.spatial_anchor?.stratum ?? 0),
        curVal: liveNode ? String(liveNode.spatial_anchor?.stratum ?? 0) : "—",
      },
      {
        label: t("ghostDiff.field.zone"),
        oldVal: ghostNode.zone || "—",
        curVal: liveNode ? liveNode.zone || "—" : "—",
      },
      {
        label: t("ghostDiff.field.existence"),
        oldVal: fmtExistence(ghostNode),
        curVal: fmtExistence(liveNode),
      },
      {
        label: t("ghostDiff.field.states"),
        oldVal: fmtStates(ghostNode),
        curVal: liveNode ? fmtStates(liveNode) : "—",
      },
    ];

    const changedRows = rows.filter((r) => r.oldVal !== r.curVal);
    const displayRows = changedRows.length > 0 ? changedRows : rows.slice(0, 3);

    card.innerHTML = `
      <div class="ghost-diff-head">
        <div class="ghost-diff-title-wrap">
          <span class="ghost-diff-kicker">${escHtml(t("ghostDiff.title"))} · ${escHtml(oldRev)} → ${escHtml(curRev)}</span>
          <h3 class="ghost-diff-name">${escHtml(ghostNode.name || entityId)}</h3>
        </div>
        <button type="button" class="ghost-diff-close" data-ghost-close="1" title="${escHtml(t("ghostDiff.close"))}" aria-label="${escHtml(t("ghostDiff.close"))}">×</button>
      </div>
      ${
        changedRows.length === 0
          ? `<div class="wb-muted">${escHtml(t("ghostDiff.noChanges"))}</div>`
          : ""
      }
      <div class="ghost-diff-table">
        ${displayRows
          .map((r) => {
            const changed = r.oldVal !== r.curVal;
            return `
              <div class="ghost-diff-row ${changed ? "is-changed" : ""}">
                <div class="ghost-diff-row-head">
                  <span class="ghost-diff-field">${escHtml(r.label)}</span>
                  <span class="chip ${changed ? "chip-violet" : ""}">${escHtml(changed ? t("ghostDiff.changed") : t("ghostDiff.unchanged"))}</span>
                </div>
                <div class="ghost-diff-cols">
                  <div class="ghost-diff-cell is-old">
                    <span class="ghost-diff-cell-label">${escHtml(t("ghostDiff.oldValue", { rev: oldRev }))}</span>
                    ${escHtml(r.oldVal)}
                  </div>
                  <div class="ghost-diff-cell">
                    <span class="ghost-diff-cell-label">${escHtml(t("ghostDiff.currentValue", { rev: curRev }))}</span>
                    ${escHtml(r.curVal)}
                  </div>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
      <div class="ghost-diff-footer">
        ${
          liveNode
            ? `<button type="button" class="wb-btn wb-btn-sm wb-btn-primary" data-ghost-inspect="${escHtml(entityId)}">${escHtml(t("ghostDiff.inspectCurrent"))}</button>`
            : ""
        }
        <button type="button" class="wb-btn wb-btn-sm" data-ghost-close="1">${escHtml(t("ghostDiff.close"))}</button>
      </div>
    `;

    card.classList.remove("hidden");
    card.querySelectorAll("[data-ghost-close]").forEach((btn) => {
      btn.addEventListener("click", () => this.hideGhostDiffCard());
    });
    card.querySelector("[data-ghost-inspect]")?.addEventListener("click", (e) => {
      const targetId = e.currentTarget.dataset.ghostInspect;
      if (targetId) this.selectEntity(targetId, { focus: true });
    });
  }

  /* ==================== ENTITY SELECTION, DRILL & FRACTAL ==================== */

  async selectEntity(entityId, { focus = false } = {}) {
    this.state.selectedEntityId = entityId || null;
    this.state.fractalResult = null;
    this.engine.setSelectedEntity(this.state.selectedEntityId);
    if (focus && entityId) {
      this.engine.focusEntity(entityId);
    }

    if (entityId) {
      if (this.state.layers.distanceRings) {
        const nodes = Array.isArray(this.state.sceneData?.nodes) ? this.state.sceneData.nodes : [];
        const node = nodes.find((n) => n.id === entityId) || null;
        const coords = node?.spatial_anchor?.coords;
        if (node?.zone !== "unanchored" && Array.isArray(coords) && coords.length >= 2) {
          const x = Number(coords[0]);
          const z = Number(coords.length >= 3 ? coords[2] : 0);
          if (Number.isFinite(x) && Number.isFinite(z)) {
            this.engine._backdropInstance?.setDistanceRingsCenter?.(x, z);
          }
        }
      }
      this._updateScaleIndicator(this.state.sceneData);
      this._updateRegimeIndicator(this.state.sceneData);
      if (this.state.workbenchCollapsed) this.setWorkbenchCollapsed(false);
      this.workbench.setActiveTab("inspect");
      await this.loadEntityDetail(entityId);
    } else {
      this.state.entityDetail = null;
      this._renderInspectPanel();
    }
  }

  async loadEntityDetail(entityId) {
    if (!this.state.sandboxId || !entityId) return;
    if (this._entityAbort) this._entityAbort.abort();
    const controller = new AbortController();
    this._entityAbort = controller;

    this._renderInspectPanel(true);
    try {
      const detail = await this.api.getEntityView(
        this.state.sandboxId,
        entityId,
        {
          t: this.state.t,
          branch_id: this.state.branchId,
          revision_id: this.state.revisionId,
          observer_id: this.state.observerId,
        },
        controller.signal
      );
      this.state.entityDetail = detail;
      this._renderInspectPanel(false);
    } catch (err) {
      if (err?.name === "AbortError") return;
      this.state.entityDetail = null;
      this._renderInspectPanel(false);
    }
  }

  drillIntoContainer(containerId) {
    const nextRoot = containerId || null;
    if (!nextRoot) {
      this._hasManuallyAscendedToRoot = true;
    }
    this.state.rootId = nextRoot;
    this.state.activePresetId = null;
    this.state.lens = "containment";
    this._syncTopologyUI();
    this.refreshCurrentView({ fitCamera: true });
  }

  _isContinuousManifoldWorld() {
    const arch = String(
      this.state.sandboxMetadata?.architecture ||
      this.state.sceneData?.metadata?.architecture ||
      ""
    ).toLowerCase();
    return arch === "single_continuous_manifold" || arch === "orrery_planetary_sandbox" || arch === "unified_planetary_cdlod_sandbox";
  }

  handleAutoDrill(containerId) {
    if (performance.now() < this._presetSuppressUntil) return;
    if (!containerId || containerId === this.state.rootId) return;
    // Never hijack smooth wheel zoom with a root reload + fitCamera bounce in continuous worlds
    if (this._isContinuousManifoldWorld()) return;
    const node = (this.state.sceneData?.nodes || []).find((n) => n.id === containerId);
    const label = node?.name || containerId;
    this.drillIntoContainer(containerId);
    this.showToast(t("toast.autoDrill", { name: label }), "info");
  }

  handleAutoAscend() {
    if (performance.now() < this._presetSuppressUntil) return;
    if (!this.state.rootId) return;
    const crumbs = Array.isArray(this.state.sceneData?.breadcrumbs) ? this.state.sceneData.breadcrumbs : [];
    const parentCrumb = crumbs.length >= 2 ? crumbs[crumbs.length - 2] : null;
    const nextRoot = parentCrumb?.id || null;
    this.drillIntoContainer(nextRoot);
    this.showToast(t("toast.autoAscend", { name: parentCrumb?.name || t("hud.root") }), "info");
  }

  handleAutoFractalStep(entityId, generatorId) {
    const nextDepth = Math.min(6, Math.max(2, (this.state.fractalDepth || 2) + 1));
    this.state.fractalDepth = nextDepth;
    this.state.selectedEntityId = entityId;
    this.unfoldFractal(entityId, generatorId, nextDepth);
  }

  followPrimaryEntity() {
    const nodes = this.state.sceneData?.nodes || [];
    const target =
      nodes.find((n) => n.focus_tier === "protagonist") ||
      nodes.find((n) => n.id === this.state.selectedEntityId) ||
      nodes.find((n) => n.focus_tier === "major") ||
      nodes[0];
    if (!target) {
      this.showToast(t("toast.noFocusEntity"), "info");
      return;
    }
    this.selectEntity(target.id, { focus: true });
  }

  async unfoldFractal(entityId, generatorId, depth = 3) {
    if (!this.state.sandboxId || !generatorId) return;
    const clampedDepth = Math.min(6, Math.max(1, Number(depth) || 3));
    this.state.fractalDepth = clampedDepth;
    try {
      const data = await this.api.unfoldFractal(this.state.sandboxId, {
        generator_id: generatorId,
        depth: clampedDepth,
        path: "",
        window_limit: 48,
      });
      this.state.fractalResult = data;
      this.lensManager.renderFractalOverlay(entityId, data);
      this._updateReceiptPill(data.receipt);
      this._renderInspectPanel(false);
      this.showToast(
        t("toast.fractalUnfolded", {
          depth: clampedDepth,
          count: data.nodes?.length || 0,
          status: tReceipt(data.receipt?.status || "coinductive_streaming"),
        }),
        "success"
      );
    } catch (err) {
      this.showToast(t("toast.fractalFailed", { msg: err.message }), "error");
    }
  }

  /* ==================== AUDIT, PLUGINS, WRITER, BUILDER ACTIONS ==================== */

  async refreshAuditData() {
    if (!this.state.sandboxId) return;
    const [factionData, pluginData] = await Promise.all([
      this.api
        .getFactionsView(this.state.sandboxId, {
          t: this.state.t,
          branch_id: this.state.branchId,
          revision_id: this.state.revisionId,
        })
        .catch(() => ({ groups: [] })),
      this.api.listPlugins(this.state.sandboxId).catch(() => ({ mounted: [], available: [] })),
    ]);
    this.state.factions = Array.isArray(factionData?.groups) ? factionData.groups : [];
    this.state.plugins = pluginData || { mounted: [], available: [] };
    this._renderAuditPanel();
  }

  async mountPlugin(pluginId) {
    if (!this.state.sandboxId) return;
    try {
      await this.api.mountPlugin(this.state.sandboxId, pluginId);
      this.showToast(t("toast.mounted", { id: pluginId }), "success");
      await this.refreshAuditData();
      await this._loadSnapshotIndex(this.state.sandboxId);
      await this.refreshCurrentView({ fitCamera: false });
    } catch (err) {
      this.showToast(t("toast.mountFailed", { msg: err.message }), "error");
    }
  }

  async unmountPlugin(pluginId) {
    if (!this.state.sandboxId) return;
    try {
      await this.api.unmountPlugin(this.state.sandboxId, pluginId);
      this.showToast(t("toast.unmounted", { id: pluginId }), "success");
      await this.refreshAuditData();
      await this._loadSnapshotIndex(this.state.sandboxId);
      await this.refreshCurrentView({ fitCamera: false });
    } catch (err) {
      this.showToast(t("toast.unmountFailed", { msg: err.message }), "error");
    }
  }

  async compileBrief(payload) {
    if (!this.state.sandboxId) return;
    this.state.writerBusy = true;
    this._renderWriterPanel();
    try {
      const res = await this.api.compileWritingBrief(this.state.sandboxId, {
        ...payload,
        branch_id: this.state.branchId,
        revision_id: this.state.revisionId,
      });
      this.state.briefResult = res;
      this.showToast(t("toast.briefCompiled"), "success");
    } catch (err) {
      this.showToast(t("toast.briefError", { msg: err.message }), "error");
    } finally {
      this.state.writerBusy = false;
      this._renderWriterPanel();
    }
  }

  async checkFeasibility(payload) {
    if (!this.state.sandboxId) return;
    this.state.writerBusy = true;
    this._renderWriterPanel();
    try {
      const res = await this.api.checkFeasibility(this.state.sandboxId, {
        ...payload,
        branch_id: this.state.branchId,
        revision_id: this.state.revisionId,
      });
      this.state.feasibilityResult = res;
      this.showToast(res.feasible || res.ok ? t("toast.feasibleOk") : t("toast.feasibleBlocked"), res.feasible || res.ok ? "success" : "error");
    } catch (err) {
      this.showToast(t("toast.feasibleError", { msg: err.message }), "error");
    } finally {
      this.state.writerBusy = false;
      this._renderWriterPanel();
    }
  }

  async commitCommands(commands, successMsg = null) {
    if (!this.state.sandboxId) return;
    try {
      await this.api.commitCommands(this.state.sandboxId, commands);
      this.showToast(successMsg || t("toast.committed"), "success");
      await this._loadSnapshotIndex(this.state.sandboxId);
      await this.refreshCurrentView({ fitCamera: false });
      await this.refreshAuditData();
      if (this.state.selectedEntityId) {
        await this.loadEntityDetail(this.state.selectedEntityId);
      }
    } catch (err) {
      this.showToast(t("toast.commitRejected", { msg: err.message }), "error");
    }
  }

  async setEntityStateLive(entityId, machineId, nextValue) {
    if (!this.state.sandboxId || !entityId || !machineId) return;
    const cmds = [
      {
        command_type: "set_state",
        payload: {
          state_id: `st_live_${entityId}_${machineId}_${Date.now()}`,
          entity_id: entityId,
          machine_id: machineId,
          value: nextValue,
          valid_from: this.state.t,
          branch_id: this.state.branchId,
          revision_id: this.state.revisionId || "rev_0",
        },
      },
    ];
    await this.commitCommands(cmds, t("toast.stateUpdated", { machine: machineId, value: nextValue }));
  }

  async collapseModalClaimLive(claimId) {
    if (!this.state.sandboxId || !claimId) return;
    const cmds = [
      {
        command_type: "collapse_modal_claim",
        payload: {
          claim_id: claimId,
          observer_id: this.state.observerId,
          at_time: this.state.t,
        },
      },
    ];
    await this.commitCommands(cmds, t("toast.claimCollapsed"));
  }

  async uploadAsset(file, bindEntityId) {
    if (!this.state.sandboxId) return;
    try {
      const res = await this.api.uploadAsset(this.state.sandboxId, file);
      const assetUrl = res?.url || res?.asset_ref || res?.path;
      if (bindEntityId && assetUrl) {
        const isMesh = /\.(glb|gltf)$/i.test(file.name);
        await this.api.commitCommands(this.state.sandboxId, [
          {
            command_type: "add_visual_binding",
            payload: {
              binding_id: `vb_asset_${Date.now()}`,
              entity_id: bindEntityId,
              visual_mode: isMesh ? "mesh_3d" : "map_2d",
              asset_ref: assetUrl,
            },
          },
        ]);
      }
      this.showToast(t("toast.uploaded", { name: file.name }), "success");
      await this._loadSnapshotIndex(this.state.sandboxId);
      await this.refreshCurrentView({ fitCamera: false });
    } catch (err) {
      this.showToast(t("toast.uploadFailed", { msg: err.message }), "error");
    }
  }

  async exportSandbox() {
    if (!this.state.sandboxId) return;
    try {
      const data = await this.api.exportSandbox(this.state.sandboxId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${this.state.sandboxId}_portable.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      this.showToast(t("toast.exported"), "success");
    } catch (err) {
      this.showToast(t("toast.exportFailed", { msg: err.message }), "error");
    }
  }

  async importSandbox(file) {
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      const res = await this.api.importSandbox(parsed);
      const { sandboxes } = await this.api.listSandboxes();
      this.state.sandboxes = sandboxes;
      this._renderSandboxSelect();

      const newId = res?.sandbox_id || parsed?.sandbox_id || sandboxes[sandboxes.length - 1]?.id;
      if (newId) {
        this.dom.sandboxSelect.value = newId;
        await this.switchSandbox(newId);
      }
      this.showToast(t("toast.imported"), "success");
    } catch (err) {
      this.showToast(t("toast.importFailed", { msg: err.message }), "error");
    }
  }

  /* ==================== UI SYNCHRONIZERS ==================== */

  setLens(lens) {
    this.state.lens = lens === "multiverse" ? "multiverse" : "containment";
    this._syncTopologyUI();
    this.refreshCurrentView({ fitCamera: true });
  }

  enterMultiverseTopology() {
    if (this.state.lens === "multiverse") return;
    this.state.lens = "multiverse";
    this._syncTopologyUI();
    this.refreshCurrentView({ fitCamera: true });
    this.showToast(t("toast.topologyEnter"), "info");
  }

  exitMultiverseTopology() {
    if (this.state.lens !== "multiverse") return;
    this.state.lens = "containment";
    this._syncTopologyUI();
    this.refreshCurrentView({ fitCamera: true });
    this.showToast(t("toast.topologyExit"), "info");
  }

  _syncTopologyUI() {
    const isTopo = this.state.lens === "multiverse";
    this.dom.topologyReturnBar?.classList.toggle("hidden", !isTopo);
    this.dom.btnMultiverse3d?.classList.toggle("active", isTopo);
    this.dom.btnMultiverse3d?.setAttribute("aria-pressed", isTopo ? "true" : "false");
    this.dom.stratumRuler?.classList.toggle("hidden", isTopo);
  }

  setBranchLoomOpen(open) {
    const next = Boolean(open);
    this.state.branchLoomOpen = next;
    this.dom.branchLoomDrawer?.classList.toggle("is-open", next);
    this.dom.branchLoomDrawer?.setAttribute("aria-hidden", next ? "false" : "true");
    this.dom.btnBranchLoom?.classList.toggle("is-open", next);
    this.dom.btnBranchLoom?.setAttribute("aria-expanded", next ? "true" : "false");
    if (next) {
      this._renderBranchLoomSvg();
    }
  }

  switchBranch(branchId) {
    const nextId = branchId || "main";
    if (nextId === this.state.branchId && this.state.lens === "containment") {
      this._syncBranchLoomUI();
      return;
    }
    if (this.state.playing) this.setPlaying(false);
    this.state.branchId = nextId;
    this.state.revisionId = null;
    this.state.compareRevisionId = null;
    const nextClock = resolveTimelineClockConfig(this.state.sceneData, this.state.sandboxMetadata, nextId);
    if (nextClock && Number.isFinite(Number(nextClock.default_t))) {
      this.state.prevT = this.state.t;
      this.state.t = Number(nextClock.default_t);
    } else if (nextClock && Array.isArray(nextClock.display_range) && nextClock.display_range.length === 2) {
      const [dMin, dMax] = nextClock.display_range.map(Number);
      if (Number.isFinite(dMin) && Number.isFinite(dMax) && dMax > dMin) {
        if (this.state.t < dMin || this.state.t > dMax) {
          this.state.prevT = this.state.t;
          this.state.t = Math.min(dMax, Math.max(dMin, this.state.t));
        }
      }
    }
    this.engine.setSimulationContext({ t: this.state.t, branchId: nextId, observerId: this.state.observerId || "omniscient" });
    this.engine.setObserver?.(this.state.observerId || "omniscient");
    const branchObj = (this.state.branches || []).find((b) => b.branch_id === nextId);
    const isEn = getLang() === "en";
    const labelCfg = nextClock?.branch_labels?.[nextId];
    const displayName = (typeof labelCfg === "string" ? labelCfg : (isEn ? labelCfg?.en || labelCfg?.zh : labelCfg?.zh || labelCfg?.en)) || branchObj?.label || nextId;
    this._syncBranchLoomUI();
    this._syncTopbarBranchSwitch(this.state.sceneData, nextClock);
    this._syncTopbarPhaseRail(this.state.sceneData, nextClock);
    this._loadSeamlessScenes();
    this.refreshCurrentView({ fitCamera: false });
    if (nextClock?.default_camera && typeof nextClock.default_camera === "object") {
      this.engine.flyToGeoPreset?.(nextClock.default_camera);
    }
    this.showToast(t("toast.branchSwitched", { name: displayName }), "info");
  }

  setBranchShadows(enabled) {
    const next = Boolean(enabled);
    this.state.branchShadowsEnabled = next;
    this.dom.btnBranchShadows?.classList.toggle("active", next);
    this.dom.btnBranchShadows?.setAttribute("aria-pressed", next ? "true" : "false");
    this.dom.btnBranchLoom?.classList.toggle("has-shadows", next);
    this.lensManager.setBranchShadows?.(next, this.state.multiverseData);
    this.engine.setBranchShadows?.(next, this.state.multiverseData);
    this.showToast(next ? t("toast.shadowsOn") : t("toast.shadowsOff"), "info");
  }

  async setWorldlineExtrusion(enabled) {
    const next = Boolean(enabled);
    this.state.worldlineExtrusionEnabled = next;
    this._syncWorldlineExtrusionUI();
    if (!next) {
      this.lensManager.setWorldlineExtrusion?.(false, null);
      this.showToast(t("toast.worldlineOff"), "info");
      return;
    }
    if (this.state.lens !== "containment") {
      this.state.lens = "containment";
      this._syncTopologyUI();
      await this.refreshCurrentView({ fitCamera: false });
    } else {
      await this._refreshWorldlineExtrusion();
    }
    this.showToast(t("toast.worldlineOn"), "info");
  }

  async _refreshWorldlineExtrusion(signal = undefined) {
    if (!this.state.sandboxId || !this.state.worldlineExtrusionEnabled) return;
    try {
      const sl = await this.api.getSliceView(
        this.state.sandboxId,
        {
          axis: "xyt",
          branch_id: this.state.branchId,
          revision_id: this.state.revisionId,
          observer_id: this.state.observerId,
          w_slice: this.state.wPhase,
        },
        signal
      );
      this.state.sliceData = sl;
      this.lensManager.setWorldlineExtrusion?.(true, sl);
    } catch (err) {
      if (err?.name === "AbortError") return;
      this.lensManager.setWorldlineExtrusion?.(true, this.state.sliceData || null);
    }
  }

  _syncWorldlineExtrusionUI() {
    const on = Boolean(this.state.worldlineExtrusionEnabled);
    this.dom.btnWorldlineExtrusion?.classList.toggle("active", on);
    this.dom.btnWorldlineExtrusion?.setAttribute("aria-pressed", on ? "true" : "false");
  }

  setWPhase(w, { refresh = true } = {}) {
    const clamped = Math.max(-1, Math.min(1, Number.isFinite(Number(w)) ? Number(w) : 0));
    const rounded = Math.abs(clamped) < 0.005 ? 0 : Number(clamped.toFixed(2));
    this.state.wPhase = rounded;
    this.state.wSlice = rounded;
    if (this.dom.wPhaseSlider) this.dom.wPhaseSlider.value = String(rounded);
    if (this.dom.wPhaseReadout) {
      const a = Math.abs(rounded);
      if (a < 0.04) this.dom.wPhaseReadout.textContent = "现实";
      else if (rounded < 0) this.dom.wPhaseReadout.textContent = `镜像 ${rounded.toFixed(2)}`;
      else this.dom.wPhaseReadout.textContent = `暗影 +${rounded.toFixed(2)}`;
    }
    this.dom.wPhaseGroup?.classList.toggle("is-active", Math.abs(rounded) > 0.005);

    this.engine.setWPhase?.(rounded);
    this.engine.setSimulationContext({ wSlice: rounded });
    this._syncTonalAudio();
    if (refresh && this.state.sceneData?.has_w_dimensions) {
      this._scheduleScrubRefresh();
    }
  }

  setEversionMode(stageOrProgress = "auto") {
    this.state.eversionMode = stageOrProgress ?? "auto";
    const st = this.engine?.setEversionMode?.(stageOrProgress);
    if (stageOrProgress && stageOrProgress !== "auto" && stageOrProgress !== "off") {
      this.showToast(`球面反转分支：${stageOrProgress}`, "info");
    }
    return st || null;
  }

  setNestedPortalMode(mode = "off") {
    const normalized = String(mode || "off").toLowerCase();
    this.state.nestedPortalMode = normalized;
    const st = this.engine?.setNestedPortalMode?.(normalized);
    const labels = {
      off: "已返回主星球宏观视角",
      exterior: "嵌套黄铜宇宙入口：外部器皿视角",
      lookin: "嵌套黄铜宇宙入口：狭缝窥视视角",
      immersed: "嵌套黄铜宇宙入口：宏大穹顶沉浸视角",
      auto: "嵌套黄铜宇宙入口：自动穿越模式",
    };
    if (labels[normalized]) {
      this.showToast(labels[normalized], "info");
    }
    return st || null;
  }

  setTemporalOceanConfig(opts = {}) {
    return this.engine?.setTemporalOceanConfig?.(opts) || null;
  }

  getWave2IntegrationState() {
    return this.engine?.getWave2IntegrationState?.() || null;
  }

  setSunAngleDeg(deg) {
    const val = Number.isFinite(Number(deg)) ? ((Number(deg) % 360) + 360) % 360 : 42;
    this.state.sunAngleDeg = val;
    if (this.dom.sunAngleSlider) this.dom.sunAngleSlider.value = String(Math.round(val));
    this.engine?.setSunAngle?.((val * Math.PI) / 180.0);
  }

  setAugurLens(enabled) {
    const on = Boolean(enabled);
    this.state.augurLensEnabled = on;
    this.dom.btnAugurLens?.classList.toggle("active", on);
    this.dom.btnAugurLens?.setAttribute("aria-pressed", on ? "true" : "false");
    this.engine?.setAugurLensEnabled?.(on);
  }

  setAugurView(enabled) {
    const on = Boolean(enabled);
    this.state.augurViewEnabled = on;
    this.dom.btnAugurView?.classList.toggle("active", on);
    this.dom.btnAugurView?.setAttribute("aria-pressed", on ? "true" : "false");
    this.engine?.setObserverPerspective?.(on ? "unfiltered" : "mortal");
    this._syncTonalAudio();
  }

  setWheelToTower(enabled) {
    const on = Boolean(enabled);
    this.state.wheelTowerEnabled = on;
    this.dom.btnWheelTower?.classList.toggle("active", on);
    this.dom.btnWheelTower?.setAttribute("aria-pressed", on ? "true" : "false");
    if (on && !this.state.augurViewEnabled) {
      this.setAugurView(true);
    }
    this.engine?.setTowerCollapse?.(on ? 1.0 : 0.0);
    this._syncTonalAudio();
  }

  setTonalAudio(enabled) {
    const on = Boolean(enabled);
    this.state.tonalAudioEnabled = on;
    this.dom.btnTonalAudio?.classList.toggle("active", on);
    this.dom.btnTonalAudio?.setAttribute("aria-pressed", on ? "true" : "false");
    this.tonalAudio?.setEnabled?.(on);
    this._syncTonalAudio();
  }

  _syncTonalAudio() {
    if (!this.state.tonalAudioEnabled) return;
    this.tonalAudio?.update?.({
      regime: this.state.lastTemporalRegime || "linear_present",
      wPhase: Math.abs(Number(this.state.wPhase) || 0),
      augurWeight: this.state.augurViewEnabled ? 1.0 : 0.0,
      towerCollapse: this.state.wheelTowerEnabled ? 1.0 : 0.0,
    });
  }

  setStratumPeel(val) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(Number(val)) ? Number(val) : 0));
    const rounded = clamped < 0.005 ? 0 : Number(clamped.toFixed(2));
    this.state.stratumPeel = rounded;
    this.state.xrayEnabled = rounded > 0.35;

    if (this.dom.stratumPeelSlider) this.dom.stratumPeelSlider.value = String(rounded);
    if (this.dom.stratumPeelReadout) this.dom.stratumPeelReadout.textContent = rounded.toFixed(2);
    if (this.dom.stratumTrackFill) {
      this.dom.stratumTrackFill.style.height = `${(rounded * 100).toFixed(1)}%`;
    }
    this.dom.stratumRuler?.classList.toggle("is-active", rounded > 0.005);
    if (rounded > 0.005 && !this.state.stratumRulerVisible) {
      this.setStratumRulerVisible(true);
    }

    this.engine.setStratumPeel?.(rounded);
    this.engine.setXRay?.(this.state.xrayEnabled);
  }

  _emitTimeFlow(nextT) {
    const now = performance.now();
    let vel = 0;
    if (this._lastTimeFlowTs !== null && this._lastTimeFlowT !== null) {
      const dtSec = Math.max(0.016, (now - this._lastTimeFlowTs) / 1000);
      vel = Math.max(-20, Math.min(20, (nextT - this._lastTimeFlowT) / dtSec));
    }
    this._lastTimeFlowTs = now;
    this._lastTimeFlowT = nextT;
    this.engine.setTimeFlow?.(vel, nextT);

    if (this._timeFlowResetTimer) clearTimeout(this._timeFlowResetTimer);
    this._timeFlowResetTimer = setTimeout(() => {
      this.engine.setTimeFlow?.(0, this.state.t);
      this._lastTimeFlowTs = null;
      this._lastTimeFlowT = null;
    }, 220);
  }

  setTheme(theme) {
    this.state.theme = theme === "dark" ? "dark" : "light";
    this.dom.html.setAttribute("data-theme", this.state.theme);
    this.dom.iconSun.classList.toggle("hidden", this.state.theme === "dark");
    this.dom.iconMoon.classList.toggle("hidden", this.state.theme === "light");
    this.engine.setTheme(this.state.theme);
    if (this.state.branchLoomOpen) {
      this._renderBranchLoomSvg();
    }
  }

  setCinemaMode(enabled) {
    const next = Boolean(enabled);
    if (next === this.state.cinemaMode) return;
    this.state.cinemaMode = next;
    document.body.classList.toggle("cinema-mode", next);
    this.dom.btnCinema?.classList.toggle("active", next);
    this.dom.btnCinema?.setAttribute("aria-pressed", next ? "true" : "false");
    this.dom.btnExitCinema?.classList.toggle("hidden", !next);
    this.engine.setCinemaMode(next);
    requestAnimationFrame(() => {
      this.engine.resize();
      this.engine.refreshLabelsNow();
    });
    this.showToast(next ? t("toast.cinemaOn") : t("toast.cinemaOff"), "info");
  }

  async applyCameraPreset(preset) {
    if (!preset) return;
    const suppressUntil = performance.now() + 2800;
    this._presetSuppressUntil = suppressUntil;
    this._portalCooldownUntil = Math.max(this._portalCooldownUntil, suppressUntil);
    if (this.state.layersPopoverOpen) this.setLayersPopoverOpen(false);
    this._portalZoomInDwellStart = null;
    this._portalZoomOutDwellStart = null;
    this._hidePortalHint();
    this.state.activePresetId = preset.id || preset.label || null;
    this._syncCameraPresetsUI(this.state.sceneData);

    const nextLens = preset.lens === "multiverse" ? "multiverse" : "containment";
    const hasRoot = preset.root_id !== undefined;
    const nextRoot = hasRoot ? preset.root_id || null : this.state.rootId;
    if (hasRoot && !nextRoot) {
      this._hasManuallyAscendedToRoot = true;
    }

    this.state.lens = nextLens;
    this.state.rootId = nextRoot;

    if (preset.observer_id) {
      this.state.observerId = String(preset.observer_id);
      if (this.state.observerId !== "omniscient") {
        this.state.lastNonOmniscientObserverId = this.state.observerId;
      }
      if (this.dom.observerSelect) {
        this.dom.observerSelect.value = this.state.observerId;
      }
    }
    if (preset.t !== undefined && preset.t !== null && Number.isFinite(Number(preset.t))) {
      this.state.prevT = this.state.t;
      this.state.t = Number(preset.t);
      if (this.dom.timeScrubber) this.dom.timeScrubber.value = String(this.state.t);
      this._updateTimeReadout();
    }
    if (preset.w_slice !== undefined && preset.w_slice !== null && Number.isFinite(Number(preset.w_slice))) {
      this.setWPhase(Number(preset.w_slice), { refresh: false });
    }
    if (preset.revision_id !== undefined) {
      this.state.revisionId = preset.revision_id ? String(preset.revision_id) : null;
    }
    if (preset.compare_revision_id !== undefined) {
      this.state.compareRevisionId = preset.compare_revision_id ? String(preset.compare_revision_id) : null;
    } else if (preset.revision_id !== undefined) {
      this.state.compareRevisionId = null;
    }

    this.engine.setSimulationContext({
      t: this.state.t,
      wSlice: this.state.wSlice,
      observerId: this.state.observerId,
      revisionId: this.state.revisionId || "rev_0",
    });

    this._syncTopologyUI();
    this._syncRevisionCompareUI();
    await this.refreshCurrentView({ fitCamera: false });

    const geoCamera =
      preset.geo_camera && typeof preset.geo_camera === "object"
        ? preset.geo_camera
        : Number.isFinite(Number(preset.lat)) && Number.isFinite(Number(preset.lon))
        ? {
            lat: Number(preset.lat),
            lon: Number(preset.lon),
            height_m: Number(preset.height_m ?? 25000),
            heading_deg: Number(preset.heading_deg ?? 0),
            pitch_deg: Number(preset.pitch_deg ?? -45),
            duration_s: Number(preset.duration_s ?? 1.2),
          }
        : null;

    if (geoCamera) {
      const duration = Number.isFinite(Number(geoCamera.duration_s)) ? Number(geoCamera.duration_s) : 1.15;
      if (typeof this.engine._backdropInstance?.flyToGeoPreset === "function") {
        this.engine._backdropInstance.flyToGeoPreset(geoCamera, duration);
      } else {
        this.engine.flyCameraTo(preset.position || null, preset.target || null, duration, "quintInOut", {
          geo_camera: geoCamera,
          preset,
        });
      }
    } else if (Array.isArray(preset.position) && Array.isArray(preset.target)) {
      this.engine.flyCameraTo(preset.position, preset.target, 1.05, "quintInOut");
    } else {
      this.engine.fitCameraToContent(false);
    }
  }

  _resolveSceneMetaParam(scene, key) {
    if (!key) return undefined;
    const direct = [
      scene?.backdrop_spec?.params?.[key],
      scene?.metadata?.[key],
      scene?.[key],
      this.state.sandboxMetadata?.[key],
    ];
    for (const v of direct) {
      if (v !== undefined && v !== null) return v;
    }
    const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
    if (this.state.rootId) {
      const rootNode = nodes.find((n) => n.id === this.state.rootId);
      const fromRoot = rootNode?.attrs?.backdrop_spec?.params?.[key] ?? this.state.entityAttrsById?.get(this.state.rootId)?.backdrop_spec?.params?.[key];
      if (fromRoot !== undefined && fromRoot !== null) return fromRoot;
    }
    for (const n of nodes) {
      const fromNode = n?.attrs?.backdrop_spec?.params?.[key];
      if (fromNode !== undefined && fromNode !== null) return fromNode;
    }
    return undefined;
  }

  _resolveCameraPresets(scene) {
    if (Array.isArray(scene?.backdrop_spec?.params?.camera_presets) && scene.backdrop_spec.params.camera_presets.length > 0) {
      return scene.backdrop_spec.params.camera_presets;
    }
    if (Array.isArray(scene?.camera_presets) && scene.camera_presets.length > 0) {
      return scene.camera_presets;
    }
    const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
    if (this.state.rootId) {
      const rootNode = nodes.find((n) => n.id === this.state.rootId);
      const rootPresets =
        rootNode?.attrs?.backdrop_spec?.params?.camera_presets ||
        this.state.entityAttrsById?.get(this.state.rootId)?.backdrop_spec?.params?.camera_presets;
      if (Array.isArray(rootPresets) && rootPresets.length > 0) return rootPresets;
    }
    for (const n of nodes) {
      const nodePresets = n?.attrs?.backdrop_spec?.params?.camera_presets;
      if (Array.isArray(nodePresets) && nodePresets.length > 0) return nodePresets;
    }
    if (Array.isArray(this.state.sandboxMetadata?.camera_presets) && this.state.sandboxMetadata.camera_presets.length > 0) {
      return this.state.sandboxMetadata.camera_presets;
    }
    return [];
  }

  _syncCameraPresetsUI(scene) {
    const bar = this.dom.cameraPresetsBar;
    if (!bar) return;
    if (Array.isArray(this.state.storyBeats) && this.state.storyBeats.length > 0) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      this.engine.setHasPresetsBar(false);
      return;
    }
    const presets = this._resolveCameraPresets(scene);
    const hasPresets = presets.length > 0;
    bar.classList.toggle("hidden", !hasPresets);
    this.engine.setHasPresetsBar(hasPresets);
    if (!hasPresets) {
      bar.innerHTML = "";
      return;
    }

    const lang = getLang();
    bar.innerHTML = "";
    const kicker = document.createElement("span");
    kicker.className = "preset-kicker";
    kicker.textContent = t("hud.viewpoints");
    bar.appendChild(kicker);

    presets.forEach((preset, idx) => {
      const pid = preset.id || preset.label || "";
      const label =
        lang === "en"
          ? preset.label_en || preset.label || pid
          : preset.label || preset.label_en || pid;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `preset-pill-btn ${this.state.activePresetId === pid ? "active" : ""}`;
      btn.dataset.presetId = pid;
      if (idx < 9) {
        const kbd = document.createElement("kbd");
        kbd.className = "preset-hotkey";
        kbd.textContent = String(idx + 1);
        btn.appendChild(kbd);
      }
      const lblSpan = document.createElement("span");
      lblSpan.className = "preset-label";
      lblSpan.textContent = label;
      btn.appendChild(lblSpan);
      btn.title = preset.description || label;
      btn.addEventListener("click", () => {
        this.applyCameraPreset(preset);
      });
      bar.appendChild(btn);
    });

    const activeBtn = bar.querySelector(".preset-pill-btn.active");
    if (activeBtn && typeof activeBtn.scrollIntoView === "function") {
      requestAnimationFrame(() => {
        try {
          activeBtn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
        } catch {
          activeBtn.scrollIntoView();
        }
      });
    }
  }

  setWorkbenchCollapsed(collapsed) {
    this.state.workbenchCollapsed = Boolean(collapsed);
    this.dom.workspaceShell.classList.toggle("workbench-collapsed", this.state.workbenchCollapsed);
    this.dom.btnToggleWorkbench.classList.toggle("active", !this.state.workbenchCollapsed);
    this.dom.btnToggleWorkbench.setAttribute("aria-expanded", this.state.workbenchCollapsed ? "false" : "true");
    requestAnimationFrame(() => this.engine.resize());
  }

  setLayersPopoverOpen(open) {
    this.state.layersPopoverOpen = Boolean(open);
    this.dom.hudLayersPopover?.classList.toggle("hidden", !this.state.layersPopoverOpen);
    this.dom.btnHudLayersPopover?.classList.toggle("active", this.state.layersPopoverOpen);
    this.dom.btnHudLayersPopover?.setAttribute("aria-expanded", this.state.layersPopoverOpen ? "true" : "false");
  }

  setStratumRulerVisible(visible) {
    this.state.stratumRulerVisible = Boolean(visible);
    this.dom.stratumRuler?.classList.toggle("is-tucked", !this.state.stratumRulerVisible);
    this.dom.btnToggleStratumRuler?.classList.toggle("active", this.state.stratumRulerVisible);
    this.dom.btnToggleStratumRuler?.setAttribute("aria-pressed", this.state.stratumRulerVisible ? "true" : "false");
  }

  setPlaying(playing) {
    this.state.playing = Boolean(playing);
    this.dom.iconPlay.classList.toggle("hidden", this.state.playing);
    this.dom.iconPause.classList.toggle("hidden", !this.state.playing);

    if (this._playTimer) {
      clearInterval(this._playTimer);
      this._playTimer = null;
    }

    if (this.state.playing) {
      const speed = Number(this.state.playSpeed) || 1;
      const intervalMs = Math.max(120, Math.round(420 / speed));
      this._playTimer = setInterval(() => {
        const [minT, maxT] = this._getEffectiveTimeBounds(this.state.sceneData);
        const span = Math.max(0.01, maxT - minT);
        const step = span / 40;
        let next = this.state.t + step;
        if (next > maxT + 0.0001) next = minT;
        this.state.prevT = this.state.t;
        this.state.t = Number(next.toFixed(3));
        this.dom.timeScrubber.value = String(this.state.t);
        this._updateTimeReadout();
        this.engine.setTimeFlow?.(step / (intervalMs / 1000), this.state.t);
        this._updateLoomPlayhead();
        this.refreshCurrentView({ fitCamera: false });
      }, intervalMs);
    } else {
      this.engine.setTimeFlow?.(0, this.state.t);
    }
  }

  _syncAxisModeUI() {
    for (const btn of this.dom.axisButtons) {
      btn.classList.toggle("active", btn.dataset.axisMode === this.state.axisMode);
    }
    this._updateTimeReadout();
  }

  _syncRevisionCompareUI() {
    const revs = this.state.revisions || [];
    const hasMulti = revs.length > 1;
    this.dom.btnRevCompare.classList.toggle("hidden", !hasMulti);
    const active = Boolean(this.state.compareRevisionId);
    this.dom.btnRevCompare.classList.toggle("active", active);
    this.dom.btnRevCompare.setAttribute("aria-pressed", active ? "true" : "false");

    this.dom.hudGhostPill.classList.toggle("hidden", !active);
    if (active) {
      this.dom.hudGhostText.textContent = t("hud.ghostActive", {
        from: this.state.compareRevisionId,
        to: this.state.revisionId || "latest",
      });
    }
  }

  _pickCompareRevision() {
    const revs = this.state.revisions || [];
    if (revs.length < 2) return null;
    const curIdx = revs.findIndex((r) => r.revision_id === this.state.revisionId);
    if (curIdx > 0) return revs[curIdx - 1].revision_id;
    return revs[0].revision_id !== this.state.revisionId ? revs[0].revision_id : revs[1]?.revision_id || null;
  }

  _syncSceneHUD(scene) {
    // 1. Breadcrumbs
    const crumbs = Array.isArray(scene.breadcrumbs) ? scene.breadcrumbs : [];
    const crumbParts = [`<button type="button" class="crumb-btn ${!this.state.rootId ? "active" : ""}" data-root="">${t("hud.root")}</button>`];
    crumbs.forEach((c, idx) => {
      const isLast = idx === crumbs.length - 1;
      crumbParts.push(`<span class="crumb-sep">/</span>`);
      crumbParts.push(
        `<button type="button" class="crumb-btn ${isLast ? "active" : ""}" data-root="${c.id}">${c.name || c.id}</button>`
      );
    });
    this.dom.breadcrumbBar.innerHTML = crumbParts.join("");
    this.dom.breadcrumbBar.classList.toggle("hidden", crumbs.length === 0);
    this.dom.breadcrumbBar.querySelectorAll(".crumb-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.drillIntoContainer(btn.dataset.root || null);
      });
    });

    // 2. Observer select
    const observers = Array.isArray(scene.observers) && scene.observers.length > 0
      ? scene.observers
      : [{ id: "omniscient", name: t("hud.pov.omniscientName") }];
    const currentObs = this.state.observerId;
    this.dom.observerSelect.innerHTML = observers
      .map((o) => `<option value="${escHtml(o.id)}">${escHtml(this._formatObserverLabel(o))}</option>`)
      .join("");
    if (observers.some((o) => o.id === currentObs)) {
      this.dom.observerSelect.value = currentObs;
    } else {
      this.state.observerId = observers[0].id;
      this.dom.observerSelect.value = this.state.observerId;
    }
    this._syncObserverPerspective({ showToast: false });

    // 3. Zone counts
    this.dom.countPhysical.textContent = String((scene.zones?.physical_ids || []).length);
    this.dom.countConceptual.textContent = String((scene.zones?.conceptual_ids || []).length);
    this.dom.countUnanchored.textContent = String((scene.zones?.unanchored_ids || []).length);

    // 4. Receipt pill, dynamic Scale Frame indicator & Live Temporal Regime indicator
    this._updateReceiptPill(scene.receipt);
    this._updateScaleIndicator(scene);
    this._updateRegimeIndicator(scene);

    // 5. Keep in-place Stratum Ruler & W-Phase always available in primary world
    this._syncTopologyUI();

    // 5b. Data-driven UI skin, dock capabilities, tactical layers & POV capsule
    this._syncUiSkin(scene);
    this._syncDockCapabilitiesUI(scene);
    this._syncTacticalLayersUI(scene);
    this._syncPovPillUI(scene);

    // 6. Scrubber bounds (honoring timeline_clock.display_range), phase ribbon & markers
    const clockConfig = resolveTimelineClockConfig(scene, this.state.sandboxMetadata, this.state.branchId);
    const [minT, maxT] = this._getEffectiveTimeBounds(scene);
    const effectiveMax = maxT > minT ? maxT : minT + 1;
    this.dom.timeScrubber.min = String(minT);
    this.dom.timeScrubber.max = String(effectiveMax);
    this.dom.timeScrubber.step = String(Math.max(0.01, (effectiveMax - minT) / 100));
    this.dom.timeScrubber.value = String(Math.min(effectiveMax, Math.max(minT, this.state.t)));
    this._renderPhaseRibbon(clockConfig, minT, effectiveMax);
    this._syncTopbarBranchSwitch(scene, clockConfig);
    this._syncTopbarPhaseRail(scene, clockConfig);
    this._syncGeoMapModeUI(scene);

    this._renderEventTicks(scene, minT, effectiveMax);
    this._syncSwimlanesUI(scene, minT, effectiveMax);
    this._updateTimeReadout();
    this._renderRevisionMarkers(minT, effectiveMax);
    this._syncRevisionCompareUI();
    this._syncStorySidecar(scene);
    this._syncCameraPresetsUI(scene);
    this._loadSeamlessScenes();
    this.dom.dockRevLabel.textContent = this.state.revisionId || "rev_0";
  }

  _getEffectiveTimeBounds(scene) {
    const fallback = Array.isArray(this.state.timeBounds) && this.state.timeBounds.length === 2
      ? [Number(this.state.timeBounds[0]) || 0, Number(this.state.timeBounds[1]) || 10]
      : [0, 10];
    if (this.state.axisMode !== "world_time") return fallback;
    const clockConfig = resolveTimelineClockConfig(scene, this.state.sandboxMetadata, this.state.branchId);
    const dr = clockConfig?.display_range;
    if (Array.isArray(dr) && dr.length === 2) {
      const dMin = Number(dr[0]);
      const dMax = Number(dr[1]);
      if (Number.isFinite(dMin) && Number.isFinite(dMax) && dMax > dMin) {
        return [dMin, dMax];
      }
    }
    return fallback;
  }

  _formatObserverLabel(obs) {
    if (!obs || typeof obs !== "object") return t("hud.pov.omniscientName");
    const oid = String(obs.id || obs.observer_id || "").trim();
    const rawName = String(obs.name || "").trim();
    if (oid === "omniscient" || rawName.toLowerCase() === "omniscient audit" || rawName.toLowerCase() === "omniscient") {
      return t("hud.pov.omniscientName");
    }
    return rawName || oid;
  }

  _syncUiSkin(scene) {
    const skin = this._resolveSceneMetaParam(scene, "ui_skin");
    const trimmedSkin = typeof skin === "string" ? skin.trim() : "";
    if (trimmedSkin) {
      document.documentElement.dataset.uiSkin = trimmedSkin;
    } else {
      delete document.documentElement.dataset.uiSkin;
    }
    const minimalParam = this._resolveSceneMetaParam(scene, "minimal_hud");
    const isMinimal = minimalParam === true || trimmedSkin === "tactical_crisis";
    this.state.minimalHud = isMinimal;
    if (isMinimal) {
      document.documentElement.dataset.minimalHud = "true";
      this.dom.cognitiveHud?.classList.add("hidden");
    } else {
      delete document.documentElement.dataset.minimalHud;
    }
  }

  _syncBasemapButtonsUI() {
    const mode = this.state.backdropImageryMode || "offline";
    for (const btn of this.dom.basemapButtons || []) {
      const isMatch = btn.dataset.imageryMode === mode;
      btn.classList.toggle("active", isMatch);
      btn.setAttribute("aria-pressed", isMatch ? "true" : "false");
    }
  }

  setStorySidecarCollapsed(collapsed) {
    this.state.storySidecarCollapsed = Boolean(collapsed);
    if (!this.dom.storySidecar) return;
    this.dom.storySidecar.classList.toggle("is-collapsed", this.state.storySidecarCollapsed);
    this.dom.btnStorySidecarExpand?.setAttribute("aria-expanded", this.state.storySidecarCollapsed ? "false" : "true");
    this.dom.btnStorySidecarCollapse?.setAttribute("aria-expanded", this.state.storySidecarCollapsed ? "false" : "true");
  }

  _syncStorySidecar(scene) {
    const sidecar = this.dom.storySidecar;
    if (!sidecar) return;
    const rawBeats = this._resolveSceneMetaParam(scene, "story_beats");
    const beats = Array.isArray(rawBeats) ? rawBeats.filter((b) => b && typeof b === "object") : [];
    this.state.storyBeats = beats;

    if (beats.length === 0) {
      sidecar.classList.add("hidden");
      return;
    }

    sidecar.classList.remove("hidden");
    sidecar.classList.toggle("is-collapsed", Boolean(this.state.storySidecarCollapsed));

    // On first load for this sandbox, collapse sidecar when multi-theater strategic mode is active
    // so 80%+ of the viewport is immediately dedicated to the unobstructed global map.
    if (this.state._storySidecarSandboxId !== this.state.sandboxId) {
      this.state._storySidecarSandboxId = this.state.sandboxId;
      const theaters = this._resolveSceneMetaParam(scene, "theaters");
      if (Array.isArray(theaters) && theaters.length > 0) {
        this.state.storySidecarCollapsed = true;
        sidecar.classList.add("is-collapsed");
        this.dom.btnStorySidecarExpand?.setAttribute("aria-expanded", "false");
        this.dom.btnStorySidecarCollapse?.setAttribute("aria-expanded", "false");
      }
      let bestIdx = 0;
      let bestDist = Infinity;
      const curT = Number(this.state.t) || 0;
      beats.forEach((b, idx) => {
        const bt = Number(b.t);
        if (Number.isFinite(bt)) {
          const d = Math.abs(bt - curT);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = idx;
          }
        }
      });
      this.state.activeStoryBeatIndex = bestIdx;
    } else {
      this.state.activeStoryBeatIndex = Math.max(0, Math.min(beats.length - 1, this.state.activeStoryBeatIndex || 0));
    }

    this._renderStorySidecarBeat(scene);
  }

  _renderStorySidecarBeat(scene) {
    const beats = this.state.storyBeats || [];
    if (beats.length === 0) return;
    const idx = Math.max(0, Math.min(beats.length - 1, this.state.activeStoryBeatIndex || 0));
    const beat = beats[idx];
    const isEn = getLang() === "en";

    const chapterText = (isEn ? beat.chapter_en || beat.chapter : beat.chapter || beat.chapter_en) || "";
    const clockConfig = resolveTimelineClockConfig(scene, this.state.sandboxMetadata, beat.branch_id || this.state.branchId);
    const beatT = Number(beat.t);
    const clockFmt = clockConfig && Number.isFinite(beatT)
      ? formatStoryClock(beatT, clockConfig, getLang())
      : null;
    const phaseText =
      clockFmt?.phaseLabel ||
      (isEn ? beat.phase_en || beat.phase : beat.phase_zh || beat.phase || beat.phase_en) ||
      "";
    const titleText = (isEn ? beat.title_en || beat.title : beat.title || beat.title_en) || beat.id || "";
    const briefText = (isEn ? beat.brief_en || beat.brief : beat.brief || beat.brief_en) || "";
    const counterText = beat.index_label ? `${beat.index_label} · ${idx + 1} / ${beats.length}` : `${idx + 1} / ${beats.length}`;

    if (this.dom.storyChapterTag) {
      this.dom.storyChapterTag.textContent = chapterText || t("story.title");
    }
    if (this.dom.storyBeatCounter) {
      this.dom.storyBeatCounter.textContent = counterText;
    }
    if (this.dom.storyPhaseKicker) {
      this.dom.storyPhaseKicker.textContent = phaseText;
      this.dom.storyPhaseKicker.classList.toggle("hidden", !phaseText);
    }
    if (this.dom.storyBeatTitle) {
      this.dom.storyBeatTitle.textContent = titleText;
    }
    if (this.dom.storyBeatBrief) {
      this.dom.storyBeatBrief.textContent = briefText;
    }

    // Focus entities / character chips
    const chipsWrap = this.dom.storyEntityChips;
    if (chipsWrap) {
      chipsWrap.innerHTML = "";
      const focusList = Array.isArray(beat.focus_entities) ? beat.focus_entities : [];
      const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
      const observers = Array.isArray(scene?.observers) ? scene.observers : [];
      const nodeById = new Map(nodes.map((n) => [String(n.id), n]));
      const obsById = new Map(observers.map((o) => [String(o.id || o.observer_id), o]));

      if (focusList.length === 0) {
        chipsWrap.classList.add("hidden");
      } else {
        chipsWrap.classList.remove("hidden");
        for (const item of focusList) {
          const eid = typeof item === "string" ? item : String(item?.id || item?.entity_id || "");
          if (!eid) continue;
          const obsRec = obsById.get(eid) || null;
          const nodeRec = nodeById.get(eid) || null;
          const fullLabel =
            (typeof item === "object" && (isEn ? item.label_en || item.label || item.name : item.label || item.name)) ||
            (obsRec ? this._formatObserverLabel(obsRec) : null) ||
            nodeRec?.observed_form?.label_override ||
            nodeRec?.name ||
            eid;
          const shortLabel = stripParentheticalAlias(fullLabel);

          const chip = document.createElement("button");
          chip.type = "button";
          const isObs = Boolean(obsRec);
          const isActive =
            (isObs && this.state.observerId === eid) ||
            (!isObs && this.state.selectedEntityId === eid);
          chip.className = `story-entity-chip ${isObs ? "is-pov-chip" : ""} ${isActive ? "active" : ""}`;
          chip.textContent = shortLabel;
          const actionHint = isObs ? t("story.switchPovHint") : t("story.focusEntityHint");
          chip.title = fullLabel && fullLabel !== shortLabel ? `${fullLabel} · ${actionHint}` : actionHint;
          chip.addEventListener("click", async () => {
            if (isObs) {
              this.state.observerId = eid;
              if (eid !== "omniscient") {
                this.state.lastNonOmniscientObserverId = eid;
              }
              if (this.dom.observerSelect) {
                this.dom.observerSelect.value = eid;
              }
              this.engine.setSimulationContext({ observerId: eid });
              this.engine.setObserver?.(eid);
              this._syncObserverPerspective({ showToast: true });
              await this.refreshCurrentView({ fitCamera: false });
              if (nodeRec) {
                this.engine.focusEntity(eid);
              }
            } else {
              await this.selectEntity(eid, { focus: true });
              this._renderStorySidecarBeat(this.state.sceneData);
            }
          });
          chipsWrap.appendChild(chip);
        }
      }
    }

    // Footer prev / next buttons
    if (this.dom.btnStoryPrev) {
      this.dom.btnStoryPrev.disabled = idx <= 0;
    }
    if (this.dom.btnStoryNext) {
      this.dom.btnStoryNext.disabled = idx >= beats.length - 1;
    }

    // Subtle clickable dot indicators
    const dotsWrap = this.dom.storyBeatDots;
    if (dotsWrap) {
      dotsWrap.innerHTML = "";
      beats.forEach((b, bIdx) => {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = `story-dot ${bIdx === idx ? "active" : ""}`;
        dot.setAttribute("role", "tab");
        dot.setAttribute("aria-selected", bIdx === idx ? "true" : "false");
        const dotTitle = (isEn ? b.title_en || b.title : b.title || b.title_en) || `${bIdx + 1}`;
        dot.title = `${bIdx + 1}. ${dotTitle}`;
        dot.setAttribute("aria-label", dot.title);
        dot.addEventListener("click", () => {
          this._activateStoryBeat(bIdx, { fly: true });
        });
        dotsWrap.appendChild(dot);
      });
    }
  }

  async _activateStoryBeat(index, { fly = true } = {}) {
    const beats = this.state.storyBeats || [];
    if (beats.length === 0) return;
    const idx = Math.max(0, Math.min(beats.length - 1, Number(index) || 0));
    const beat = beats[idx];
    if (!beat) return;

    if (this.state.playing) {
      this.setPlaying(false);
    }

    this.state.activeStoryBeatIndex = idx;
    const targetBranch = beat.branch_id ? String(beat.branch_id) : "main";
    if (targetBranch !== (this.state.branchId || "main")) {
      this.state.branchId = targetBranch;
      this.state.revisionId = null;
      this._syncBranchLoomUI();
    }
    this._renderStorySidecarBeat(this.state.sceneData);

    const nextT = Number(beat.t);
    if (Number.isFinite(nextT)) {
      this.state.prevT = this.state.t;
      this.state.t = nextT;
      const [minT, maxT] = this._getEffectiveTimeBounds(this.state.sceneData);
      if (this.dom.timeScrubber) {
        this.dom.timeScrubber.value = String(Math.min(maxT, Math.max(minT, nextT)));
      }
      this._updateTimeReadout();
      this._updateLoomPlayhead();
    }

    this.engine.setSimulationContext({
      t: this.state.t,
      wSlice: this.state.wSlice,
      observerId: this.state.observerId,
      branchId: this.state.branchId || "main",
      revisionId: this.state.revisionId || "rev_0",
    });

    await this.refreshCurrentView({ fitCamera: false });

    if (fly && beat.geo_camera && typeof beat.geo_camera === "object") {
      this.engine.flyToGeoPreset(beat.geo_camera);
    }
  }

  _syncGeoMapModeButtonsUI() {
    const mode = String(this.state.geoMapMode || "2d").toLowerCase();
    for (const btn of this.dom.geoModeButtons || []) {
      const isMatch = String(btn.dataset.mapMode || "").toLowerCase() === mode;
      btn.classList.toggle("active", isMatch);
      btn.setAttribute("aria-pressed", isMatch ? "true" : "false");
    }
  }

  _resolveCityDivePreset(scene, theaters) {
    const presets = this._resolveCameraPresets(scene);
    const matched = presets.find((p) => p && typeof p === "object" && p.prefer_3d === true);
    if (matched) {
      if (matched.geo_camera && typeof matched.geo_camera === "object") {
        return { ...matched.geo_camera, prefer_3d: true };
      }
      return matched;
    }
    const detailCam = Array.isArray(theaters) ? theaters[0]?.detail_camera : null;
    if (detailCam && typeof detailCam === "object") {
      return { ...detailCam, prefer_3d: true };
    }
    return null;
  }

  _syncGeoMapModeUI(scene) {
    const tilesets3d = this._resolveSceneMetaParam(scene, "tilesets_3d");
    const hasTilesets3D = Array.isArray(tilesets3d) && tilesets3d.length > 0;

    // 3D Buildings checkbox inside #hud-layers-popover (gated strictly on non-empty tilesets_3d)
    if (this.dom.hudTilesets3DSection) {
      this.dom.hudTilesets3DSection.classList.toggle("hidden", !hasTilesets3D);
    }
    if (this.dom.chkTilesets3D) {
      this.dom.chkTilesets3D.checked = Boolean(this.state.tilesets3DVisible);
    }

    const wrap = this.dom.geoMapModeSwitch;
    if (!wrap) return;
    const theaters = this._resolveSceneMetaParam(scene, "theaters");
    const hasTheaters = Array.isArray(theaters) && theaters.length > 0;
    const cityPreset = hasTilesets3D ? this._resolveCityDivePreset(scene, theaters) : null;
    this.state._cityDivePreset = cityPreset;

    if (this.dom.btnGeoModeCity) {
      this.dom.btnGeoModeCity.classList.toggle("hidden", !(hasTilesets3D && Boolean(cityPreset)));
    }

    const liveMode = this.engine.getGeoMapMode?.();
    const shouldShow = Boolean(this.state.minimalHud && (hasTheaters || liveMode || hasTilesets3D));
    wrap.classList.toggle("hidden", !shouldShow);
    if (!shouldShow) return;

    if (this.state.geoMapMode !== "city") {
      if (liveMode === "2d" || liveMode === "3d") {
        this.state.geoMapMode = liveMode;
      } else {
        const defMode = this._resolveSceneMetaParam(scene, "default_map_mode");
        if (defMode === "2d" || defMode === "3d") {
          this.state.geoMapMode = defMode;
        }
      }
    }
    this._syncGeoMapModeButtonsUI();
  }

  async _loadSeamlessScenes() {
    const sid = this.state.sandboxId;
    if (!sid) return;
    const obsId = this.state.observerId || "omniscient";
    const reqKey = `${sid}|${this.state.branchId || "main"}|${obsId}`;
    if (this._lastScenesReqKey === reqKey && Array.isArray(this.state.scenes)) {
      this.engine.setObserver?.(obsId);
      this._renderSceneStageBar();
      if (this.state.activeSceneId) this._renderActiveSceneCard();
      return;
    }
    this._lastScenesReqKey = reqKey;
    try {
      const res = await this.api.getScenes(sid, {
        branch_id: this.state.branchId || "main",
        observer_id: obsId,
      });
      const list = Array.isArray(res?.scenes) ? res.scenes : [];
      this.state.scenes = list;
      this.engine.setScenes?.(list);
      this.engine.setObserver?.(obsId);
      if (this.state.activeSceneId && !list.some((s) => s.scene_id === this.state.activeSceneId)) {
        this.state.activeSceneId = null;
        this.dom.sceneStageCard?.classList.add("hidden");
      }
      this._renderSceneStageBar();
      if (this.state.activeSceneId) this._renderActiveSceneCard();
    } catch {
      this.state.scenes = [];
      this._renderSceneStageBar();
    }
  }

  _renderSceneStageBar() {
    const bar = this.dom.sceneStageBar;
    if (!bar) return;
    const list = Array.isArray(this.state.scenes) ? this.state.scenes : [];
    const show = Boolean(this.state.minimalHud && list.length > 0);
    bar.classList.toggle("hidden", !show);
    if (!show) {
      bar.innerHTML = "";
      return;
    }
    const isEn = getLang() === "en";
    bar.innerHTML = "";
    let activeBtn = null;
    for (const sc of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isActive = sc.scene_id === this.state.activeSceneId;
      btn.className = `scene-stage-chip ${isActive ? "is-active" : ""}`;
      btn.dataset.sceneId = sc.scene_id;
      btn.dataset.tone = sc.tone || "neutral";
      const label = (isEn ? sc.label_en || sc.label : sc.label || sc.label_en) || sc.scene_id;
      btn.title = label;
      btn.innerHTML = `<span class="scene-chip-diamond" aria-hidden="true">◈</span><span>${escHtml(label)}</span>`;
      btn.addEventListener("click", () => this.enterSeamlessScene(sc.scene_id, { beatIndex: 0 }));
      bar.appendChild(btn);
      if (isActive) activeBtn = btn;
    }
    if (activeBtn && typeof activeBtn.scrollIntoView === "function") {
      activeBtn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  }

  _collectSceneEventIds(sc) {
    const ids = new Set();
    if (!sc || typeof sc !== "object") return ids;
    if (Array.isArray(sc.event_ids)) {
      for (const eid of sc.event_ids) {
        if (eid !== null && eid !== undefined && String(eid).trim()) ids.add(String(eid).trim());
      }
    }
    if (Array.isArray(sc.beats)) {
      for (const b of sc.beats) {
        if (b?.event_id !== null && b?.event_id !== undefined && String(b.event_id).trim()) {
          ids.add(String(b.event_id).trim());
        }
        if (Array.isArray(b?.event_ids)) {
          for (const eid of b.event_ids) {
            if (eid !== null && eid !== undefined && String(eid).trim()) ids.add(String(eid).trim());
          }
        }
      }
    }
    return ids;
  }

  _resolveAdjacentCausalScenes(currentScene) {
    const list = Array.isArray(this.state.scenes) ? this.state.scenes : [];
    if (!currentScene || list.length < 2) return { prev: null, next: null };

    const toTime = (val, fallback) => {
      const n = Number(val);
      return Number.isFinite(n) ? n : fallback;
    };
    const ordered = [...list].sort((a, b) => {
      const ta = toTime(a?.t_start, Number.POSITIVE_INFINITY);
      const tb = toTime(b?.t_start, Number.POSITIVE_INFINITY);
      if (ta !== tb) return ta - tb;
      const ea = toTime(a?.t_end, ta);
      const eb = toTime(b?.t_end, tb);
      if (ea !== eb) return ea - eb;
      return String(a?.scene_id || "").localeCompare(String(b?.scene_id || ""));
    });

    const curIdx = ordered.findIndex((s) => s.scene_id === currentScene.scene_id);
    if (curIdx < 0) return { prev: null, next: null };

    const curEvents = this._collectSceneEventIds(currentScene);
    const prevCauseIds = new Set();
    const nextEffectIds = new Set();

    // Build optional causal link lookup from sceneData events / causal edges if present
    const rawEvents = Array.isArray(this.state.sceneData?.events)
      ? this.state.sceneData.events
      : (Array.isArray(this.state.sceneData?.timeline_events) ? this.state.sceneData.timeline_events : []);
    if (curEvents.size > 0 && rawEvents.length > 0) {
      const eventOrder = rawEvents
        .map((ev) => String(ev?.event_id || ev?.id || "").trim())
        .filter(Boolean);
      const orderIdx = new Map();
      eventOrder.forEach((id, i) => orderIdx.set(id, i));

      for (const ev of rawEvents) {
        const eid = String(ev?.event_id || ev?.id || "").trim();
        if (!eid) continue;
        const causes = []
          .concat(ev?.caused_by || [])
          .concat(ev?.cause_ids || [])
          .concat(ev?.parent_event_ids || [])
          .map((x) => String(x || "").trim())
          .filter(Boolean);
        const effects = []
          .concat(ev?.causes || [])
          .concat(ev?.effect_ids || [])
          .map((x) => String(x || "").trim())
          .filter(Boolean);
        if (curEvents.has(eid)) {
          causes.forEach((c) => prevCauseIds.add(c));
          effects.forEach((e) => nextEffectIds.add(e));
        }
        if (causes.some((c) => curEvents.has(c))) {
          nextEffectIds.add(eid);
        }
        if (effects.some((e) => curEvents.has(e))) {
          prevCauseIds.add(eid);
        }
      }

      // Also treat immediately adjacent event_ids in timeline order as causal/temporal neighbors
      for (const eid of curEvents) {
        const idx = orderIdx.get(eid);
        if (idx === undefined) continue;
        if (idx > 0) prevCauseIds.add(eventOrder[idx - 1]);
        if (idx + 1 < eventOrder.length) nextEffectIds.add(eventOrder[idx + 1]);
      }
    }

    const matchesEventSet = (sc, targetSet) => {
      if (!targetSet || targetSet.size === 0) return false;
      const evs = this._collectSceneEventIds(sc);
      for (const id of evs) {
        if (targetSet.has(id)) return true;
      }
      return false;
    };

    // Prefer nearest causal / event-adjacent predecessor before curIdx; fallback to immediate t_start predecessor
    let prev = null;
    if (curIdx > 0) {
      for (let i = curIdx - 1; i >= 0; i--) {
        if (matchesEventSet(ordered[i], prevCauseIds) || matchesEventSet(ordered[i], curEvents)) {
          prev = ordered[i];
          break;
        }
      }
      if (!prev) prev = ordered[curIdx - 1];
    }

    // Prefer nearest causal / event-adjacent successor after curIdx; fallback to immediate t_start successor
    let next = null;
    if (curIdx < ordered.length - 1) {
      for (let i = curIdx + 1; i < ordered.length; i++) {
        if (matchesEventSet(ordered[i], nextEffectIds) || matchesEventSet(ordered[i], curEvents)) {
          next = ordered[i];
          break;
        }
      }
      if (!next) next = ordered[curIdx + 1];
    }

    return { prev, next };
  }

  _syncScenePovBadge() {
    const badge = this.dom.scenePovBadge;
    if (!badge) return;
    const obsId = this.state.observerId || "omniscient";
    const isOmniscient = !obsId || obsId === "omniscient";
    badge.classList.toggle("hidden", isOmniscient);
    if (isOmniscient) return;
    const isEn = getLang() === "en";
    const activeObs = this._resolveActiveObserverRecord();
    const obsName = activeObs?.name || activeObs?.label || obsId;
    if (this.dom.scenePovText) {
      this.dom.scenePovText.textContent = isEn
        ? "POV Mode · Known Intel Only"
        : "角色视角 · 仅见已知态势";
    }
    badge.title = isEn
      ? `Observer: ${obsName} — showing only knowledge visible to this character`
      : `当前视角：${obsName} — 3D 舞台已进入角色认知盲区模式`;
  }

  enterSeamlessScene(sceneId, { beatIndex = 0 } = {}) {
    const sc = (this.state.scenes || []).find((s) => s.scene_id === sceneId);
    if (!sc) return;
    if (this.state.playing) this.setPlaying(false);
    this.state.activeSceneId = sc.scene_id;
    this.state.activeSceneBeatIndex = Math.max(0, Number(beatIndex) || 0);
    this.state.activeSceneMaxFloor = null;
    const beats = Array.isArray(sc.beats) ? sc.beats : [];
    const activeBeat = beats[this.state.activeSceneBeatIndex] || null;
    const targetT = Number.isFinite(Number(activeBeat?.t)) ? Number(activeBeat.t) : Number(sc.t_start);
    if (Number.isFinite(targetT)) {
      this._jumpToTimelineT(targetT, { debounce: false });
    }
    this.state.geoMapMode = "city";
    this._syncGeoMapModeButtonsUI();
    this.engine.focusScene?.(sc.scene_id, { beatIndex: this.state.activeSceneBeatIndex, maxFloor: null, fly: true });
    this._renderSceneStageBar();
    this._renderActiveSceneCard();
  }

  setActiveSceneBeat(beatIndex) {
    const sc = (this.state.scenes || []).find((s) => s.scene_id === this.state.activeSceneId);
    if (!sc) return;
    const beats = Array.isArray(sc.beats) ? sc.beats : [];
    if (beats.length === 0) return;
    const idx = Math.max(0, Math.min(beats.length - 1, Number(beatIndex) || 0));
    this.state.activeSceneBeatIndex = idx;
    const beat = this.engine.setSceneBeat?.(sc.scene_id, idx, { fly: true }) || beats[idx];
    if (Number.isFinite(Number(beat?.t))) {
      this._jumpToTimelineT(Number(beat.t), { debounce: false });
    }
    this._renderActiveSceneCard();
  }

  exitActiveScene() {
    this.state.activeSceneId = null;
    this.state.activeSceneBeatIndex = 0;
    this.state.activeSceneMaxFloor = null;
    this.engine.focusScene?.(null, { fly: false });
    this.dom.sceneStageCard?.classList.add("hidden");
    this._renderSceneStageBar();
    const preset = this.state._cityDivePreset;
    if (preset) {
      this.engine.flyToGeoPreset?.(preset);
    }
  }

  _renderActiveSceneCard() {
    const card = this.dom.sceneStageCard;
    const sc = (this.state.scenes || []).find((s) => s.scene_id === this.state.activeSceneId);
    if (!card || !sc) {
      card?.classList.add("hidden");
      return;
    }
    card.classList.remove("hidden");
    const isEn = getLang() === "en";
    if (this.dom.sceneCardBadge) {
      this.dom.sceneCardBadge.textContent = isEn ? "3D LIVE STAGE" : "3D 实景舞台";
    }
    if (this.dom.btnSceneExit) {
      this.dom.btnSceneExit.textContent = isEn ? "Macro View" : "退回宏观";
      this.dom.btnSceneExit.title = isEn ? "Return to city / macro view" : "退回城市 / 全局视角";
    }
    if (this.dom.btnSceneBeatPrev) {
      this.dom.btnSceneBeatPrev.textContent = isEn ? "← Prev" : "← 上一拍";
    }
    if (this.dom.btnSceneBeatNext) {
      this.dom.btnSceneBeatNext.textContent = isEn ? "Next →" : "下一拍 →";
    }
    if (this.dom.sceneCardTitle) {
      this.dom.sceneCardTitle.textContent = (isEn ? sc.label_en || sc.label : sc.label || sc.label_en) || sc.scene_id;
    }
    this._syncScenePovBadge();
    // Floor cutaway controls for multi-story buildings
    const floors = Array.from(new Set((sc.structures || []).map((st) => st.floor).filter((f) => Number.isFinite(Number(f))).map(Number))).sort((a, b) => a - b);
    if (this.dom.sceneCardFloors) {
      if (floors.length > 1) {
        this.dom.sceneCardFloors.classList.remove("hidden");
        this.dom.sceneCardFloors.innerHTML = "";
        const addFloorBtn = (val, text) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = `scene-floor-btn ${this.state.activeSceneMaxFloor === val ? "is-active" : ""}`;
          b.textContent = text;
          b.addEventListener("click", () => {
            this.state.activeSceneMaxFloor = val;
            this.engine.setSceneMaxFloor?.(sc.scene_id, val);
            this._renderActiveSceneCard();
          });
          this.dom.sceneCardFloors.appendChild(b);
        };
        addFloorBtn(null, isEn ? "All Floors" : "全部楼层");
        floors.forEach((fl) => addFloorBtn(fl, `${fl}F`));
      } else {
        this.dom.sceneCardFloors.classList.add("hidden");
        this.dom.sceneCardFloors.innerHTML = "";
      }
    }
    const beats = Array.isArray(sc.beats) ? sc.beats : [];
    const idx = Math.max(0, Math.min(beats.length - 1, this.state.activeSceneBeatIndex || 0));
    const beat = beats[idx] || null;
    if (this.dom.sceneBeatTime) this.dom.sceneBeatTime.textContent = beat?.time_label || "";
    if (this.dom.sceneBeatStep) this.dom.sceneBeatStep.textContent = beats.length ? `${idx + 1} / ${beats.length}` : "";
    if (this.dom.sceneBeatTitle) this.dom.sceneBeatTitle.textContent = (isEn ? beat?.title_en || beat?.title : beat?.title) || "";
    if (this.dom.sceneBeatSummary) this.dom.sceneBeatSummary.textContent = (isEn ? beat?.summary_en || beat?.summary : beat?.summary) || "";
    if (this.dom.btnSceneBeatPrev) this.dom.btnSceneBeatPrev.disabled = idx <= 0;
    if (this.dom.btnSceneBeatNext) this.dom.btnSceneBeatNext.disabled = idx >= beats.length - 1;
    if (this.dom.sceneBeatPills) {
      this.dom.sceneBeatPills.innerHTML = "";
      beats.forEach((b, bIdx) => {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = `scene-beat-dot ${bIdx === idx ? "is-active" : ""}`;
        dot.title = b.title || `#${bIdx + 1}`;
        dot.addEventListener("click", () => this.setActiveSceneBeat(bIdx));
        this.dom.sceneBeatPills.appendChild(dot);
      });
    }
    // Causal / temporal adjacent scene jump bar
    const causalNav = this.dom.sceneCausalNav;
    if (causalNav) {
      const { prev, next } = this._resolveAdjacentCausalScenes(sc);
      const hasAny = Boolean(prev || next);
      causalNav.classList.toggle("hidden", !hasAny);
      const shortSceneTitle = (item) => {
        if (!item) return "—";
        const raw = (isEn ? item.label_en || item.label : item.label || item.label_en) || item.scene_id || "";
        return String(raw).trim() || "—";
      };
      if (this.dom.scenePrevCausalDir) {
        this.dom.scenePrevCausalDir.textContent = isEn ? "← Prev Scene" : "← 上一幕";
      }
      if (this.dom.sceneNextCausalDir) {
        this.dom.sceneNextCausalDir.textContent = isEn ? "Next Scene →" : "下一幕 →";
      }
      if (this.dom.btnScenePrevCausal) {
        this.dom.btnScenePrevCausal.disabled = !prev;
        this.dom.btnScenePrevCausal.dataset.sceneId = prev ? String(prev.scene_id) : "";
        const prevTitle = shortSceneTitle(prev);
        this.dom.btnScenePrevCausal.title = prev ? (isEn ? `Jump to ${prevTitle}` : `飞镜跳转至：${prevTitle}`) : "";
        if (this.dom.scenePrevCausalLabel) this.dom.scenePrevCausalLabel.textContent = prevTitle;
      }
      if (this.dom.btnSceneNextCausal) {
        this.dom.btnSceneNextCausal.disabled = !next;
        this.dom.btnSceneNextCausal.dataset.sceneId = next ? String(next.scene_id) : "";
        const nextTitle = shortSceneTitle(next);
        this.dom.btnSceneNextCausal.title = next ? (isEn ? `Jump to ${nextTitle}` : `飞镜跳转至：${nextTitle}`) : "";
        if (this.dom.sceneNextCausalLabel) this.dom.sceneNextCausalLabel.textContent = nextTitle;
      }
    }
  }

  _syncTopbarBranchSwitch(scene, clockConfig) {
    const wrap = this.dom.topbarBranchSwitch;
    if (!wrap) return;
    const branches = Array.isArray(this.state.branches) ? this.state.branches : [];
    const shouldShow = Boolean(this.state.minimalHud && branches.length > 1);
    wrap.classList.toggle("hidden", !shouldShow);
    if (!shouldShow) {
      wrap.innerHTML = "";
      return;
    }
    const ordered = [...branches].sort((a, b) => {
      if (a.branch_id === "main") return -1;
      if (b.branch_id === "main") return 1;
      return String(a.branch_id).localeCompare(String(b.branch_id));
    });
    const isEn = getLang() === "en";
    const labelsMap = clockConfig?.branch_labels && typeof clockConfig.branch_labels === "object"
      ? clockConfig.branch_labels
      : {};
    const curId = this.state.branchId || "main";
    wrap.innerHTML = "";
    for (const b of ordered) {
      const bid = String(b.branch_id || "");
      if (!bid) continue;
      const cfg = labelsMap[bid];
      const label = (typeof cfg === "string" ? cfg : (isEn ? cfg?.en || cfg?.zh : cfg?.zh || cfg?.en)) || b.label || bid;
      const tone = (typeof cfg === "object" && cfg?.tone) ? String(cfg.tone) : (bid === "main" ? "neutral" : "rose");
      const isActive = bid === curId;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `topbar-branch-btn ${isActive ? "is-active" : ""}`;
      btn.dataset.branchId = bid;
      btn.dataset.tone = tone;
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      btn.textContent = label;
      btn.title = label;
      btn.addEventListener("click", () => {
        this.switchBranch(bid);
      });
      wrap.appendChild(btn);
    }
  }

  _syncTopbarPhaseRail(scene, clockConfig) {
    const rail = this.dom.topbarPhaseRail;
    if (!rail) return;
    const phases = Array.isArray(clockConfig?.phases) ? clockConfig.phases : [];
    const shouldShow = Boolean(this.state.minimalHud && phases.length > 0);
    rail.classList.toggle("hidden", !shouldShow);
    if (!shouldShow) {
      rail.innerHTML = "";
      return;
    }

    const isEn = getLang() === "en";
    rail.innerHTML = "";
    phases.forEach((p, idx) => {
      const pStart = Number(p.t_start);
      const pEnd = Number(p.t_end);
      if (!Number.isFinite(pStart) || !Number.isFinite(pEnd)) return;
      const label = (isEn ? p.label_en || p.label : p.label || p.label_en) || p.id || `${idx + 1}`;
      const isLast = idx === phases.length - 1;
      const isActive =
        this.state.t >= pStart - 1e-6 && (this.state.t < pEnd || (isLast && this.state.t <= pEnd + 1e-6));

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `topbar-phase-btn ${isActive ? "is-active" : ""}`;
      btn.dataset.phaseId = String(p.id || idx);
      btn.dataset.tone = String(p.tone || "neutral");
      btn.textContent = label;
      btn.title = label;
      btn.addEventListener("click", () => {
        if (this.state.playing) this.setPlaying(false);
        const focusT = p.focus_t !== undefined && p.focus_t !== null ? Number(p.focus_t) : NaN;
        const targetT = Number.isFinite(focusT) ? focusT : pStart;
        this._jumpToTimelineT(targetT);
      });
      rail.appendChild(btn);
    });
  }

  _jumpToTimelineT(targetT, { debounce = false } = {}) {
    const [minT, maxT] = this._getEffectiveTimeBounds(this.state.sceneData);
    const clamped = Math.max(minT, Math.min(maxT, Number(targetT) || 0));
    if (this._scrubOriginT === null) {
      this._scrubOriginT = this.state.t;
      this.state.prevT = this._scrubOriginT;
    }
    this.state.t = Number(clamped.toFixed(3));
    if (this.dom.timeScrubber) {
      this.dom.timeScrubber.value = String(this.state.t);
    }
    this._updateTimeReadout();
    this._updateLoomPlayhead();
    this.engine.setSimulationContext({ t: this.state.t });

    if (debounce) {
      if (this._scrubTimer) clearTimeout(this._scrubTimer);
      this._scrubTimer = setTimeout(() => {
        this.refreshCurrentView({ fitCamera: false });
      }, 90);
    } else {
      if (this._scrubTimer) clearTimeout(this._scrubTimer);
      this.refreshCurrentView({ fitCamera: false });
    }
  }

  setSwimlanesCollapsed(collapsed) {
    this.state.swimlanesCollapsed = Boolean(collapsed);
    this.dom.timelineDock?.classList.toggle("is-swimlanes-collapsed", this.state.swimlanesCollapsed);
    if (this.dom.btnToggleSwimlanes) {
      this.dom.btnToggleSwimlanes.setAttribute("aria-expanded", this.state.swimlanesCollapsed ? "false" : "true");
      this.dom.btnToggleSwimlanes.textContent = this.state.swimlanesCollapsed
        ? t("dock.swimlane.expand")
        : t("dock.swimlane.collapse");
    }
    if (!this.state.swimlanesCollapsed) {
      requestAnimationFrame(() => this._updateSwimlanePlayhead());
    }
  }

  _extractGeoFromObj(obj) {
    if (!obj || typeof obj !== "object") return null;
    const g = obj.geo || obj.attrs?.geo || obj.metadata?.geo || obj;
    const lat = Number(g?.lat ?? g?.latitude ?? obj.geo_lat);
    const lon = Number(g?.lon ?? g?.lng ?? g?.longitude ?? obj.geo_lon);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return { lat, lon };
    }
    return null;
  }

  _resolveEventGeo(ev, scene) {
    const direct = this._extractGeoFromObj(ev) || this._extractGeoFromObj(ev?.attrs) || this._extractGeoFromObj(ev?.metadata);
    if (direct) return direct;
    const candidateIds = [];
    if (ev?.scope_entity_id) candidateIds.push(String(ev.scope_entity_id));
    if (Array.isArray(ev?.participants)) {
      for (const pid of ev.participants) {
        if (pid) candidateIds.push(String(pid));
      }
    }
    const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
    for (const eid of candidateIds) {
      const node = nodes.find((n) => String(n.id) === eid);
      const fromNode = this._extractGeoFromObj(node);
      if (fromNode) return fromNode;
      const fromAttrs = this._extractGeoFromObj(this.state.entityAttrsById?.get(eid));
      if (fromAttrs) return fromAttrs;
    }
    return null;
  }

  _parseTheaterBbox(th) {
    if (!th || typeof th !== "object") return null;
    // Primary declarative format: theater.bbox = [latMin, latMax, lonMin, lonMax]
    if (Array.isArray(th.bbox) && th.bbox.length >= 4) {
      const [latMin, latMax, lonMin, lonMax] = th.bbox.map(Number);
      if ([latMin, latMax, lonMin, lonMax].every(Number.isFinite)) {
        return { latMin, latMax, lonMin, lonMax };
      }
    }
    const mb = th.match_bbox ?? th.bbox;
    if (mb && typeof mb === "object" && !Array.isArray(mb)) {
      const latMin = Number(mb.min_lat ?? mb.south ?? mb.lat_min);
      const latMax = Number(mb.max_lat ?? mb.north ?? mb.lat_max);
      const lonMin = Number(mb.min_lon ?? mb.west ?? mb.lon_min);
      const lonMax = Number(mb.max_lon ?? mb.east ?? mb.lon_max);
      if ([latMin, latMax, lonMin, lonMax].every(Number.isFinite)) {
        return { latMin, latMax, lonMin, lonMax };
      }
    }
    if (Array.isArray(th.match_bbox) && th.match_bbox.length >= 4) {
      const [lonMin, latMin, lonMax, latMax] = th.match_bbox.map(Number);
      if ([latMin, latMax, lonMin, lonMax].every(Number.isFinite)) {
        return { latMin, latMax, lonMin, lonMax };
      }
    }
    return null;
  }

  _assignEventToTheater(ev, theaters, scene) {
    if (!Array.isArray(theaters) || theaters.length === 0) return null;

    // (a) Explicit theater_id
    if (ev?.theater_id || ev?.attrs?.theater_id) {
      const tid = String(ev.theater_id || ev.attrs?.theater_id);
      const exact = theaters.find((th) => String(th.id) === tid);
      if (exact) return exact;
    }

    // (b) Resolved geographic (lat, lon) -> smallest-area enclosing theater.bbox
    const geo = this._resolveEventGeo(ev, scene);
    if (geo) {
      let bestBboxTheater = null;
      let bestArea = Infinity;
      for (const th of theaters) {
        const box = this._parseTheaterBbox(th);
        if (!box) continue;
        if (geo.lat >= box.latMin && geo.lat <= box.latMax && geo.lon >= box.lonMin && geo.lon <= box.lonMax) {
          const area = Math.max(1e-6, (box.latMax - box.latMin) * (box.lonMax - box.lonMin));
          if (area < bestArea) {
            bestArea = area;
            bestBboxTheater = th;
          }
        }
      }
      if (bestBboxTheater) return bestBboxTheater;
    }

    // (c) Declarative theater.keywords / match_keywords against event text
    const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
    const scopeNode = ev?.scope_entity_id ? nodes.find((n) => String(n.id) === String(ev.scope_entity_id)) : null;
    const haystack = [
      ev?.label,
      ev?.summary,
      ev?.description,
      scopeNode?.name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    for (const th of theaters) {
      const kws = Array.isArray(th.keywords)
        ? th.keywords
        : Array.isArray(th.match_keywords)
        ? th.match_keywords
        : [];
      if (kws.some((kw) => kw && haystack.includes(String(kw).toLowerCase()))) {
        return th;
      }
    }

    // (d) Nearest theater.camera by (lat, lon) if coords exist, else theaters[0]
    if (geo) {
      let best = theaters[0];
      let bestDist = Infinity;
      for (const th of theaters) {
        const cam = th.camera || th.geo_camera;
        let cLat = Number(cam?.lat);
        let cLon = Number(cam?.lon);
        if (!Number.isFinite(cLat) || !Number.isFinite(cLon)) {
          const box = this._parseTheaterBbox(th);
          if (box) {
            cLat = (box.latMin + box.latMax) * 0.5;
            cLon = (box.lonMin + box.lonMax) * 0.5;
          }
        }
        if (Number.isFinite(cLat) && Number.isFinite(cLon)) {
          const d = Math.hypot(geo.lat - cLat, geo.lon - cLon);
          if (d < bestDist) {
            bestDist = d;
            best = th;
          }
        }
      }
      return best;
    }
    return theaters[0];
  }

  _syncSwimlanesUI(scene, minT, maxT) {
    const panel = this.dom.swimlanePanel;
    const rowsEl = this.dom.swimlaneRows;
    if (!panel || !rowsEl) return;

    const rawTheaters = this._resolveSceneMetaParam(scene, "theaters");
    const theaters = Array.isArray(rawTheaters) ? rawTheaters.filter((th) => th && typeof th === "object") : [];
    this.state.theaters = theaters;
    this.state._swimlaneBounds = [minT, maxT];

    const hasTheaters = theaters.length > 0;
    if (hasTheaters) {
      document.documentElement.dataset.hasTheaters = "true";
    } else {
      delete document.documentElement.dataset.hasTheaters;
    }

    panel.classList.toggle("hidden", !hasTheaters);
    this.dom.dockActiveEvent?.classList.toggle("hidden", !hasTheaters);
    this.dom.btnToggleSwimlanes?.classList.toggle("hidden", !hasTheaters);
    if (!hasTheaters) {
      rowsEl.innerHTML = "";
      this.dom.timelineDock?.classList.remove("is-swimlanes-collapsed");
      return;
    }

    this.dom.timelineDock?.classList.toggle("is-swimlanes-collapsed", Boolean(this.state.swimlanesCollapsed));
    if (this.dom.btnToggleSwimlanes) {
      this.dom.btnToggleSwimlanes.setAttribute("aria-expanded", this.state.swimlanesCollapsed ? "false" : "true");
      this.dom.btnToggleSwimlanes.textContent = this.state.swimlanesCollapsed
        ? t("dock.swimlane.expand")
        : t("dock.swimlane.collapse");
    }

    const events = Array.isArray(this.state._timelineEvents) ? this.state._timelineEvents : [];
    const span = Math.max(0.001, maxT - minT);
    const clockConfig = resolveTimelineClockConfig(scene, this.state.sandboxMetadata, this.state.branchId);
    const isEn = getLang() === "en";

    const byTheater = new Map(theaters.map((th) => [String(th.id || th.label), []]));
    for (const ev of events) {
      if (ev.t < minT - 0.001 || ev.t > maxT + 0.001) continue;
      const assigned = this._assignEventToTheater(ev, theaters, scene);
      const key = String(assigned?.id || assigned?.label || theaters[0].id || theaters[0].label);
      if (!byTheater.has(key)) byTheater.set(key, []);
      byTheater.get(key).push(ev);
    }

    rowsEl.innerHTML = "";
    const hideTooltip = () => {
      this.dom.swimlaneTooltip?.classList.add("hidden");
    };

    for (const th of theaters) {
      const thKey = String(th.id || th.label);
      const thLabel = (isEn ? th.label_en || th.label : th.label || th.label_en) || thKey;
      const thCamera = th.camera || th.geo_camera || null;

      const row = document.createElement("div");
      row.className = "swimlane-row";
      row.dataset.theaterId = thKey;

      const labelBtn = document.createElement("button");
      labelBtn.type = "button";
      labelBtn.className = "swimlane-label-btn";
      labelBtn.textContent = thLabel;
      labelBtn.title = `${thLabel} · ${t("dock.swimlane.flyTheater")}`;
      labelBtn.addEventListener("click", () => {
        if (thCamera && typeof thCamera === "object") {
          this.engine.flyToGeoPreset(thCamera);
        }
      });
      row.appendChild(labelBtn);

      const track = document.createElement("div");
      track.className = "swimlane-track";

      // Click / drag on track scrubs t smoothly across all theaters
      const scrubFromPointer = (clientX, debounce) => {
        const rect = track.getBoundingClientRect();
        if (rect.width <= 1) return;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const nextT = minT + ratio * span;
        this._jumpToTimelineT(nextT, { debounce });
      };

      track.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".swimlane-event-dot")) return;
        if (this.state.playing) this.setPlaying(false);
        e.preventDefault();
        track.setPointerCapture?.(e.pointerId);
        scrubFromPointer(e.clientX, true);
        const onMove = (me) => scrubFromPointer(me.clientX, true);
        const onUp = (ue) => {
          track.removeEventListener("pointermove", onMove);
          track.removeEventListener("pointerup", onUp);
          track.removeEventListener("pointercancel", onUp);
          scrubFromPointer(ue.clientX, false);
        };
        track.addEventListener("pointermove", onMove);
        track.addEventListener("pointerup", onUp);
        track.addEventListener("pointercancel", onUp);
      });

      const thEvents = byTheater.get(thKey) || [];
      for (const ev of thEvents) {
        const pct = Math.min(98.8, Math.max(1.2, ((ev.t - minT) / span) * 100));
        const clockFmt = clockConfig ? formatStoryClock(ev.t, clockConfig, getLang()) : null;
        const evTimeLabel = clockFmt ? clockFmt.mainText : `t = ${fmtNum(ev.t)}`;

        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = "swimlane-event-dot";
        dot.dataset.eventT = String(ev.t);
        dot.dataset.eventId = String(ev.id || "");
        if (clockFmt?.phaseTone) dot.dataset.tone = clockFmt.phaseTone;
        dot.style.left = `${pct}%`;
        dot.setAttribute("aria-label", `${evTimeLabel} ${ev.label}`);

        const showTooltip = () => {
          const tip = this.dom.swimlaneTooltip;
          if (!tip || !panel) return;
          tip.innerHTML = `<span class="swimlane-tip-time">${escHtml(evTimeLabel)}</span><span class="swimlane-tip-title">${escHtml(ev.label)}</span>`;
          tip.classList.remove("hidden");
          const panelRect = panel.getBoundingClientRect();
          const dotRect = dot.getBoundingClientRect();
          const tipRect = tip.getBoundingClientRect();
          let leftPx = dotRect.left + dotRect.width * 0.5 - panelRect.left;
          const halfW = tipRect.width * 0.5;
          leftPx = Math.max(halfW + 8, Math.min(panelRect.width - halfW - 8, leftPx));
          const topPx = dotRect.top - panelRect.top - tipRect.height - 8;
          tip.style.left = `${leftPx.toFixed(1)}px`;
          tip.style.top = `${topPx.toFixed(1)}px`;
        };

        dot.addEventListener("mouseenter", showTooltip);
        dot.addEventListener("focus", showTooltip);
        dot.addEventListener("mouseleave", hideTooltip);
        dot.addEventListener("blur", hideTooltip);

        dot.addEventListener("click", async (e) => {
          e.stopPropagation();
          hideTooltip();
          if (this.state.playing) this.setPlaying(false);
          this.state.selectedEvent = ev;
          this._jumpToTimelineT(ev.t, { debounce: false });
          if (ev.scope_entity_id) {
            this.engine.focusEntity(ev.scope_entity_id);
          } else if (thCamera && typeof thCamera === "object") {
            this.engine.flyToGeoPreset(thCamera);
          }
        });

        track.appendChild(dot);
      }

      row.appendChild(track);
      rowsEl.appendChild(row);
    }

    this._updateSwimlanePlayhead();
    requestAnimationFrame(() => this._updateSwimlanePlayhead());
  }

  _updateSwimlanePlayhead() {
    if (!Array.isArray(this.state.theaters) || this.state.theaters.length === 0) return;
    const [minT, maxT] = Array.isArray(this.state._swimlaneBounds) ? this.state._swimlaneBounds : [0, 10];
    const span = Math.max(0.001, maxT - minT);
    const ratio = Math.max(0, Math.min(1, ((Number(this.state.t) || 0) - minT) / span));

    const playhead = this.dom.swimlanePlayhead;
    const panel = this.dom.swimlanePanel;
    const firstTrack = this.dom.swimlaneRows?.querySelector(".swimlane-track");
    if (playhead && panel && firstTrack) {
      const panelRect = panel.getBoundingClientRect();
      const trackRect = firstTrack.getBoundingClientRect();
      if (trackRect.width > 1) {
        const x = trackRect.left - panelRect.left + ratio * trackRect.width;
        playhead.style.left = `${x.toFixed(1)}px`;
      } else {
        playhead.style.left = `calc(116px + (100% - 116px) * ${ratio.toFixed(6)})`;
      }
      playhead.classList.remove("hidden");
    }

    // Highlight dots near current t and find nearest event for live header readout
    const curT = Number(this.state.t) || 0;
    const nearTol = Math.max(0.18, span * 0.032);
    const events = Array.isArray(this.state._timelineEvents) ? this.state._timelineEvents : [];
    let nearest = null;
    let nearestDist = Infinity;
    for (const ev of events) {
      const d = Math.abs(ev.t - curT);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = ev;
      }
    }

    const selId = this.state.selectedEvent?.id ? String(this.state.selectedEvent.id) : null;
    this.dom.swimlaneRows?.querySelectorAll(".swimlane-event-dot").forEach((dot) => {
      const dt = Math.abs(Number(dot.dataset.eventT) - curT);
      const isSelected = Boolean(selId && dot.dataset.eventId === selId && dt <= nearTol * 1.5);
      dot.classList.toggle("is-near", dt <= nearTol);
      dot.classList.toggle("is-active", isSelected || (nearest && String(nearest.id) === dot.dataset.eventId && dt <= nearTol));
    });

    const readoutEl = this.dom.dockActiveEvent;
    if (readoutEl) {
      const activeEv = nearest && nearestDist <= Math.max(0.6, span * 0.12) ? nearest : nearest;
      if (activeEv) {
        readoutEl.textContent = activeEv.label;
        readoutEl.title = activeEv.label;
      } else {
        readoutEl.textContent = t("dock.swimlane.noEvent");
        readoutEl.title = "";
      }
    }
  }

  _syncDockCapabilitiesUI(scene) {
    const caps = this._resolveSceneMetaParam(scene, "dock_capabilities");
    const mapping = [
      ["w_phase", this.dom.wPhaseGroup],
      ["sun_angle", this.dom.sunAngleGroup],
      ["augur_lens", this.dom.btnAugurLens],
      ["augur_view", this.dom.btnAugurView],
      ["wheel_tower", this.dom.btnWheelTower],
      ["tonal_audio", this.dom.btnTonalAudio],
    ];
    const hasCaps = Boolean(caps && typeof caps === "object");
    for (const [key, el] of mapping) {
      if (!el) continue;
      const shouldHide = hasCaps && caps[key] === false;
      el.classList.toggle("hidden", shouldHide);
    }
  }

  _syncTacticalLayersUI(scene) {
    const isMinimal = Boolean(this.state.minimalHud);
    this.dom.hudDisplayLayersSection?.classList.toggle("hidden", isMinimal);
    this.dom.hudNavToolsSection?.classList.toggle("hidden", isMinimal);
    this.dom.hudSceneStatusSection?.classList.toggle("hidden", isMinimal);
    this.dom.hudBasemapSection?.classList.toggle("hidden", !isMinimal);
    if (isMinimal) {
      if (this.state._basemapInitializedForSandbox !== this.state.sandboxId) {
        this.state._basemapInitializedForSandbox = this.state.sandboxId;
        const defaultImagery = this._resolveSceneMetaParam(scene, "default_imagery");
        if (defaultImagery === "osm" || defaultImagery === "offline") {
          this.state.backdropImageryMode = defaultImagery;
        }
      }
      this._syncBasemapButtonsUI();
    }

    const hiddenDefaults = this._resolveSceneMetaParam(scene, "hidden_default_layers");
    const hiddenSet = new Set(
      Array.isArray(hiddenDefaults) ? hiddenDefaults.map((k) => String(k)) : []
    );
    for (const btn of this.dom.layerButtons || []) {
      const key = btn.dataset.layer;
      if (!key) continue;
      btn.classList.toggle("hidden", hiddenSet.has(key));
    }

    const section = this.dom.hudTacticalLayersSection;
    const bar = this.dom.tacticalLayersBar;
    if (!section || !bar) return;

    const tacticalLayers = this._resolveSceneMetaParam(scene, "tactical_layers");
    if (!Array.isArray(tacticalLayers) || tacticalLayers.length === 0) {
      section.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }

    section.classList.remove("hidden");
    const lang = getLang();
    bar.innerHTML = "";

    for (const layer of tacticalLayers) {
      if (!layer || !layer.id) continue;
      const key = String(layer.id);
      if (!(key in this.state.tacticalLayers)) {
        this.state.tacticalLayers[key] = layer.default_on !== false;
      }
      const isOn = Boolean(this.state.tacticalLayers[key]);
      const label =
        lang === "en"
          ? layer.label_en || layer.label || key
          : layer.label || layer.label_en || key;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `layer-toggle-btn tactical-layer-btn ${isOn ? "active" : ""}`;
      btn.dataset.tacticalLayer = key;
      btn.setAttribute("aria-pressed", isOn ? "true" : "false");
      btn.title = label;

      const dot = document.createElement("span");
      dot.className = "layer-dot";
      if (layer.color) dot.style.background = String(layer.color);
      btn.appendChild(dot);

      const lbl = document.createElement("span");
      lbl.className = "layer-btn-label";
      lbl.textContent = label;
      btn.appendChild(lbl);

      btn.addEventListener("click", () => {
        const nextOn = !this.state.tacticalLayers[key];
        this.state.tacticalLayers[key] = nextOn;
        btn.classList.toggle("active", nextOn);
        btn.setAttribute("aria-pressed", nextOn ? "true" : "false");
        this.engine._backdropInstance?.setOverlayVisibility?.(key, nextOn);
      });
      bar.appendChild(btn);
    }
  }

  _syncPovPillUI(scene) {
    const pill = this.dom.hudPovPill;
    if (!pill) return;
    const obsId = this.state.observerId || "omniscient";
    const isOmniscient = obsId === "omniscient";
    const observers = Array.isArray(scene?.observers) ? scene.observers : [];

    if (isOmniscient) {
      const prevId = this.state.lastNonOmniscientObserverId;
      const prevObs = prevId ? observers.find((o) => o && (o.id === prevId || o.observer_id === prevId)) : null;
      if (!prevId || !prevObs) {
        pill.classList.add("hidden");
        return;
      }
      pill.classList.remove("hidden");
      pill.classList.add("is-omniscient-compare");
      if (this.dom.hudPovLabel) {
        this.dom.hudPovLabel.textContent = t("hud.pov.omniscientActive");
      }
      if (this.dom.hudPovMetrics) {
        this.dom.hudPovMetrics.textContent = "";
        this.dom.hudPovMetrics.classList.add("hidden");
      }
      if (this.dom.btnPovCompareToggle) {
        this.dom.btnPovCompareToggle.textContent = t("hud.pov.returnToPov", {
          name: this._formatObserverLabel(prevObs),
        });
      }
      return;
    }

    this.state.lastNonOmniscientObserverId = obsId;
    pill.classList.remove("hidden", "is-omniscient-compare");
    const activeObs = this._resolveActiveObserverRecord();
    const obsName = activeObs ? this._formatObserverLabel(activeObs) : obsId;

    const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
    let redactedCount = 0;
    let distortedCount = 0;
    for (const n of nodes) {
      const of = n?.observed_form;
      if (of?.redacted || n?.redacted) {
        redactedCount += 1;
      } else if (
        of &&
        (of.label_override ||
          of.distorted ||
          of.applied_morphism_id ||
          (of.fidelity && of.fidelity !== "exact" && of.fidelity !== "full"))
      ) {
        distortedCount += 1;
      }
    }

    if (this.dom.hudPovLabel) {
      this.dom.hudPovLabel.textContent = obsName;
    }
    if (this.dom.hudPovMetrics) {
      const hasNonZeroMetrics = redactedCount > 0 || distortedCount > 0;
      if (this.state.minimalHud && !hasNonZeroMetrics) {
        this.dom.hudPovMetrics.textContent = "";
        this.dom.hudPovMetrics.classList.add("hidden");
      } else {
        this.dom.hudPovMetrics.textContent = t("hud.pov.metrics", {
          redacted: redactedCount,
          distorted: distortedCount,
        });
        this.dom.hudPovMetrics.classList.remove("hidden");
      }
    }
    if (this.dom.btnPovCompareToggle) {
      this.dom.btnPovCompareToggle.textContent = t("hud.pov.compareOmniscient");
    }
  }

  _renderPhaseRibbon(clockConfig, minT, maxT) {
    const ribbon = this.dom.timelinePhaseRibbon;
    if (!ribbon) return;
    const phases = Array.isArray(clockConfig?.phases) ? clockConfig.phases : [];
    if (phases.length === 0 || this.state.axisMode !== "world_time") {
      ribbon.classList.add("hidden");
      ribbon.innerHTML = "";
      return;
    }

    const span = Math.max(0.001, maxT - minT);
    const isEn = getLang() === "en";
    ribbon.classList.remove("hidden");
    ribbon.innerHTML = "";

    phases.forEach((p, idx) => {
      const pStart = Number(p.t_start);
      const pEnd = Number(p.t_end);
      if (!Number.isFinite(pStart) || !Number.isFinite(pEnd) || pEnd <= minT || pStart >= maxT) return;
      const clampedStart = Math.max(minT, pStart);
      const clampedEnd = Math.min(maxT, pEnd);
      const leftPct = ((clampedStart - minT) / span) * 100;
      const widthPct = Math.max(1.5, ((clampedEnd - clampedStart) / span) * 100);
      const label = (isEn ? p.label_en || p.label : p.label || p.label_en) || p.id || "";
      const isLast = idx === phases.length - 1;
      const isActive =
        this.state.t >= pStart - 1e-6 && (this.state.t < pEnd || (isLast && this.state.t <= pEnd + 1e-6));

      const seg = document.createElement("button");
      seg.type = "button";
      seg.className = `phase-segment ${isActive ? "is-active" : ""}`;
      seg.dataset.phaseId = String(p.id || idx);
      seg.dataset.tone = String(p.tone || "neutral");
      seg.style.left = `${leftPct}%`;
      seg.style.width = `${widthPct}%`;
      seg.title = `${label} (${fmtNum(pStart)} – ${fmtNum(pEnd)})`;
      seg.setAttribute("aria-label", seg.title);
      seg.addEventListener("click", () => {
        if (this._scrubOriginT === null) {
          this._scrubOriginT = this.state.t;
          this.state.prevT = this._scrubOriginT;
        }
        this.state.t = pStart;
        if (this.dom.timeScrubber) {
          this.dom.timeScrubber.value = String(Math.min(maxT, Math.max(minT, pStart)));
        }
        this._updateTimeReadout();
        this._updateLoomPlayhead();
        this.engine.setSimulationContext({ t: pStart });
        this.refreshCurrentView({ fitCamera: false });
      });
      ribbon.appendChild(seg);
    });
  }

  async selectEvent(ev) {
    if (!ev) return;
    const tVal = Number(ev.t ?? ev.occurred_at);
    if (!Number.isFinite(tVal)) return;

    this.state.selectedEvent = ev;
    if (this._scrubOriginT === null) {
      this._scrubOriginT = this.state.t;
      this.state.prevT = this._scrubOriginT;
    }
    this.state.t = tVal;
    const [minT, maxT] = this._getEffectiveTimeBounds(this.state.sceneData);
    if (this.dom.timeScrubber) {
      this.dom.timeScrubber.value = String(Math.min(maxT, Math.max(minT, tVal)));
    }
    this._updateTimeReadout();
    this._updateLoomPlayhead();
    this.engine.setSimulationContext({ t: tVal });

    if (this.state.workbenchCollapsed) {
      this.setWorkbenchCollapsed(false);
    }
    this.workbench.setActiveTab("inspect");

    await this.refreshCurrentView({ fitCamera: false });

    const matchedScene = (this.state.scenes || []).find((sc) =>
      Array.isArray(sc.event_ids) && sc.event_ids.includes(ev.event_id)
    );
    if (matchedScene) {
      this.enterSeamlessScene(matchedScene.scene_id, { beatIndex: 0 });
      return;
    }
    const scopeEid = ev.scope_entity_id || null;
    if (scopeEid) {
      await this.selectEntity(scopeEid, { focus: true });
    } else {
      this._renderInspectPanel(false);
    }
  }

  stepEvent(direction = 1) {
    const events = Array.isArray(this.state._timelineEvents) ? this.state._timelineEvents : [];
    if (events.length === 0) {
      this.showToast(t("toast.noAdjacentEvent"), "info");
      return;
    }
    const sorted = [...events].sort((a, b) => a.t - b.t);
    const curT = Number(this.state.t) || 0;
    const eps = 1e-4;
    let target = null;
    if (direction > 0) {
      target = sorted.find((ev) => ev.t > curT + eps) || null;
    } else {
      for (let i = sorted.length - 1; i >= 0; i--) {
        if (sorted[i].t < curT - eps) {
          target = sorted[i];
          break;
        }
      }
    }
    if (!target) {
      this.showToast(t("toast.noAdjacentEvent"), "info");
      return;
    }
    this.selectEvent(target);
  }

  _renderEventTicks(scene, minT, maxT) {
    const container = this.dom.timelineEventTicks;
    if (!container) return;
    container.innerHTML = "";

    const activeEvents = Array.isArray(scene?.active_events) ? scene.active_events : [];
    const snapEvents = Array.isArray(this.state.snapshotEvents) ? this.state.snapshotEvents : [];
    const activeIds = new Set(activeEvents.map((ev) => String(ev.event_id || ev.label || "")));

    const merged = [];
    const seen = new Set();
    const pushEvent = (ev) => {
      if (!ev || ev.occurred_at === null || ev.occurred_at === undefined) return;
      const tVal = Number(ev.occurred_at);
      if (!Number.isFinite(tVal)) return;
      const curBranch = this.state.branchId || "main";
      const evBranch = ev.branch_id || "main";
      if (evBranch !== curBranch) {
        if (evBranch !== "main") return;
        const curBranchObj = (this.state.branches || []).find((b) => b.branch_id === curBranch);
        const forkAt = curBranchObj && curBranchObj.fork_at_time !== null && curBranchObj.fork_at_time !== undefined
          ? Number(curBranchObj.fork_at_time)
          : NaN;
        if (Number.isFinite(forkAt) && tVal > forkAt + 1e-6) return;
      }
      const key = String(ev.event_id || `${ev.label || ""}@${tVal}`);
      if (seen.has(key)) return;
      seen.add(key);
      merged.push({
        id: key,
        event_id: ev.event_id || key,
        label: ev.label || ev.event_id || `t=${fmtNum(tVal)}`,
        t: tVal,
        occurred_at: tVal,
        scope_entity_id: ev.scope_entity_id || null,
        description: ev.description || ev.summary || "",
        chapter_refs: ev.chapter_refs || ev.attrs?.chapter_refs || ev.metadata?.chapter_refs || [],
        participants: ev.participants || ev.entity_ids || [],
        attrs: ev.attrs || null,
        metadata: ev.metadata || null,
        isActive: activeIds.has(String(ev.event_id || ev.label || "")) || Math.abs(tVal - this.state.t) <= 0.05,
      });
    };

    activeEvents.forEach(pushEvent);
    snapEvents.forEach(pushEvent);
    this.state._timelineEvents = merged;

    if (merged.length === 0) {
      container.classList.add("empty");
      return;
    }
    container.classList.remove("empty");

    const span = Math.max(0.001, maxT - minT);
    const clockConfig = resolveTimelineClockConfig(scene, this.state.sandboxMetadata, this.state.branchId);
    const lang = getLang();
    for (const ev of merged) {
      if (ev.t < minT - 0.001 || ev.t > maxT + 0.001) continue;
      const pct = Math.min(98, Math.max(2, ((ev.t - minT) / span) * 100));
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = `event-tick-dot ${ev.isActive ? "is-active" : ""}`;
      dot.style.left = `${pct}%`;
      const clockFmt = clockConfig ? formatStoryClock(ev.t, clockConfig, lang) : null;
      dot.title = clockFmt
        ? `${ev.label} (${clockFmt.mainText} · t = ${fmtNum(ev.t)})`
        : `${ev.label} (t = ${fmtNum(ev.t)})`;
      dot.setAttribute("aria-label", dot.title);
      dot.addEventListener("click", () => {
        this.selectEvent(ev);
      });
      container.appendChild(dot);
    }
  }

  _renderRevisionMarkers(minT, maxT) {
    const revs = this.state.revisions || [];
    const span = Math.max(0.001, maxT - minT);
    this.dom.revisionMarkers.innerHTML = "";
    if (revs.length <= 1) return;

    revs.forEach((rev, idx) => {
      const pct =
        rev.at_time !== null && rev.at_time !== undefined
          ? Math.min(98, Math.max(2, ((Number(rev.at_time) - minT) / span) * 100))
          : (idx / Math.max(1, revs.length - 1)) * 96 + 2;
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = `rev-marker-dot ${rev.revision_id === this.state.revisionId ? "active" : ""}`;
      dot.style.left = `${pct}%`;
      dot.title = `${rev.label || rev.revision_id} (${rev.revision_id}${rev.at_time != null ? ` @ t=${fmtNum(rev.at_time)}` : ""})`;
      dot.addEventListener("click", () => {
        this.state.revisionId = rev.revision_id;
        if (rev.at_time !== null && rev.at_time !== undefined) {
          this.state.prevT = this.state.t;
          this.state.t = Number(rev.at_time);
        }
        if (this.state.compareRevisionId === rev.revision_id) {
          this.state.compareRevisionId = this._pickCompareRevision();
        }
        this.engine.setSimulationContext({
          t: this.state.t,
          revisionId: this.state.revisionId || "rev_0",
        });
        this.refreshCurrentView({ fitCamera: false });
      });
      this.dom.revisionMarkers.appendChild(dot);
    });
  }

  _updateReceiptPill(receipt) {
    const status = receipt?.status || "verified";
    this.dom.hudReceiptText.textContent = tReceipt(status);
    this.dom.hudReceiptPill.className = `hud-chip receipt-pill status-${status}`;
  }

  _syncScalePillPlacement(isPlanetary) {
    const pill = this.dom.hudScalePill;
    if (!pill) return;
    const primaryRow = document.querySelector("#hud-left .hud-primary-row");
    const popoverStatus = document.querySelector("#hud-layers-popover .hud-popover-status");
    if (isPlanetary && primaryRow) {
      if (pill.parentElement !== primaryRow) {
        primaryRow.appendChild(pill);
      }
      pill.classList.add("is-live-planetary");
    } else if (popoverStatus) {
      if (pill.parentElement !== popoverStatus) {
        const receipt = this.dom.hudReceiptPill;
        if (receipt && receipt.parentElement === popoverStatus) {
          receipt.insertAdjacentElement("afterend", pill);
        } else {
          popoverStatus.appendChild(pill);
        }
      }
      pill.classList.remove("is-live-planetary");
    }
  }

  _formatPlanetaryAltitudeReadout(telemetry) {
    const planetR = Number(telemetry?.planetRadius) || Number(telemetry?.backdropParams?.radius) || 10.0;
    const originDist = Number(telemetry?.originDist) || (telemetry?.cameraPos ? telemetry.cameraPos.length() : planetR * 2);
    const spaceBlend = Number.isFinite(Number(telemetry?.spaceBlend)) ? Number(telemetry.spaceBlend) : 0;
    const rawAlt = Math.max(0, originDist - planetR);
    const altRatio = rawAlt / Math.max(1e-4, planetR);

    let altKm;
    if (altRatio >= 0.30) {
      altKm = altRatio * 1000;
    } else {
      const u = Math.max(0, Math.min(1, (altRatio - 0.024) / (0.30 - 0.024)));
      altKm = 0.32 + 299.68 * Math.pow(u, 2.2);
    }

    const isEn = getLang() === "en";
    let tier;
    if (altKm >= 2600) {
      tier = spaceBlend < 0.45
        ? (isEn ? "Orrery Dome" : "天穹浑天仪")
        : (isEn ? "Deep Orbit" : "深空轨道");
    } else if (altKm >= 900) {
      tier = isEn ? "Planetary Orbit" : "行星轨道";
    } else if (altKm >= 320) {
      tier = isEn ? "Continental View" : "大陆视野";
    } else if (altKm >= 75) {
      tier = isEn ? "Regional Ridges" : "行省山脊";
    } else if (altKm >= 4) {
      tier = isEn ? "Basin & City" : "湖城近景";
    } else {
      tier = isEn ? "Landmark Macro" : "地标微距";
    }

    let distText;
    if (altKm >= 10) {
      distText = `${Math.round(altKm).toLocaleString("en-US")} km`;
    } else if (altKm >= 1) {
      distText = `${altKm.toFixed(1)} km`;
    } else {
      const meters = Math.max(20, Math.round((altKm * 1000) / 10) * 10);
      distText = `${meters} m`;
    }

    return `${tier} · ${distText}`;
  }

  _getActiveTemporalFieldConfig() {
    const scene = this.state?.sceneData || this.state?.scene;
    const baseSpec = scene?.backdrop?.params?.temporal_field || scene?.backdrop_spec?.params?.temporal_field || null;
    const proj = scene?.temporal_field_projection || null;
    if (!baseSpec && !proj) return null;
    return normalizeTemporalFieldConfig(baseSpec, proj);
  }

  _formatLocalTemporalPill(sample) {
    if (!sample) return null;
    const opLabels = {
      linear_present: "线性当下",
      retro_echo: "过去残影",
      prograde_offset: "未来前推",
      stasis_asymptote: "冻结静止",
      non_physical_frame_gated: "时间之外",
    };
    const opText = opLabels[sample.phaseOperator] || "线性当下";
    const rateText = `${sample.localRate.toFixed(2)}×`;
    let tauText = "锁定";
    if (sample.phaseOperator === "non_physical_frame_gated") {
      tauText = sample.mirageVis >= 0.35 ? "海市蜃楼" : "未解析";
    } else if (sample.localTau != null) {
      const sign = sample.localTau >= 0 ? "+" : "";
      tauText = `τ ${sign}${sample.localTau.toFixed(1)}`;
    }
    const zonePrefix = sample.label ? `${sample.label} · ` : "";
    return `${zonePrefix}${opText} | ${tauText} | ${rateText}`;
  }

  previewGeodesicVoyage(startLatLon, endLatLon) {
    const cfg = this._getActiveTemporalFieldConfig();
    if (!cfg || !cfg.enabled) return null;
    const obsMode = this.engine?.getObserverPerspective?.()?.mode || "mortal";
    const obsFilter = resolveObserverFilterVec(obsMode);
    const res = evaluateGeodesicVoyage(
      cfg,
      startLatLon,
      endLatLon,
      Number(this.state?.t) || 0,
      Number(this.state?.wSlice) || 0,
      obsFilter
    );
    const dtVal = Number(res.deltaTau);
    const deltaLabel = Number.isFinite(dtVal) ? `Δτ ${dtVal >= 0 ? "+" : ""}${dtVal.toFixed(2)}` : "";
    this.engine?.setGeodesicVoyagePreview?.(res.points, res.directionKind, { deltaLabel });
    return res;
  }

  _updateLivePlanetaryHud(telemetry) {
    const isPlanetary = String(telemetry?.backdropProviderId || "").toLowerCase() === "planetary_cdlod";
    if (!isPlanetary) {
      if (document.body.dataset.backdropTone) {
        delete document.body.dataset.backdropTone;
      }
      this._syncScalePillPlacement(false);
      return;
    }

    const spaceBlend = Number.isFinite(Number(telemetry?.spaceBlend)) ? Number(telemetry.spaceBlend) : 0;
    const tone = spaceBlend > 0.42 ? "space" : "cathedral";
    if (document.body.dataset.backdropTone !== tone) {
      document.body.dataset.backdropTone = tone;
    }

    if (!this.dom.hudScalePill || !this.dom.hudScaleText) return;
    this._syncScalePillPlacement(true);
    const label = this._formatPlanetaryAltitudeReadout(telemetry);
    if (this._lastLiveScaleLabel !== label) {
      this._lastLiveScaleLabel = label;
      this.dom.hudScaleText.textContent = label;
    }
    this.dom.hudScalePill.classList.remove("hidden");

    const tfCfg = this._getActiveTemporalFieldConfig();
    if (tfCfg && tfCfg.enabled && telemetry?.focusSphereDir && this.dom.hudRegimePill) {
      const obsMode = this.engine?.getObserverPerspective?.()?.mode || "mortal";
      const obsFilter = resolveObserverFilterVec(obsMode);
      const sample = evaluateTemporalPointJS(
        tfCfg,
        telemetry.focusSphereDir,
        Number(this.state?.t) || 0,
        Number(this.state?.wSlice) || 0,
        obsFilter
      );
      const pillText = this._formatLocalTemporalPill(sample);
      if (pillText && this._lastLiveTemporalPill !== pillText) {
        this._lastLiveTemporalPill = pillText;
        if (this.dom.hudRegimeText) {
          this.dom.hudRegimeText.textContent = pillText;
        } else {
          this.dom.hudRegimePill.textContent = pillText;
        }
        this.dom.hudRegimePill.dataset.phaseOperator = sample.phaseOperator;
        this.state.lastTemporalRegime = sample.phaseOperator || "linear_present";
        this._syncTonalAudio();
        this.dom.hudRegimePill.classList.remove("hidden");
      }
      if (pillText && this.dom.hudScaleText && spaceBlend > 0.35) {
        const combined = `${label} · ${pillText}`;
        if (this._lastLiveScaleLabel !== combined) {
          this._lastLiveScaleLabel = combined;
          this.dom.hudScaleText.textContent = combined;
        }
      }
    }
  }

  _updateScaleIndicator(scene) {
    if (!this.dom.hudScalePill || !this.dom.hudScaleText) return;
    const provider = String(scene?.backdrop?.provider_id || "").toLowerCase();
    if (provider === "planetary_cdlod") {
      this._syncScalePillPlacement(true);
      const cam = this.engine?.getCameraState?.();
      if (cam) {
        const planetR = Number(scene?.backdrop?.params?.radius) || 10.0;
        const label = this._formatPlanetaryAltitudeReadout({
          planetRadius: planetR,
          originDist: cam.originDistance,
          spaceBlend: this.engine?._lastSpaceBgBlend ?? 0,
        });
        this._lastLiveScaleLabel = label;
        this.dom.hudScaleText.textContent = label;
        this.dom.hudScalePill.classList.remove("hidden");
      }
      return;
    }
    this._syncScalePillPlacement(false);
    const frames = this.state.scaleFramesById;
    const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];

    // Resolve active scale_frame_id dynamically from drilled root -> selected node -> top visible node
    const candidateNodes = [
      this.state.rootId ? nodes.find((n) => n.id === this.state.rootId) : null,
      this.state.selectedEntityId ? nodes.find((n) => n.id === this.state.selectedEntityId) : null,
      ...nodes.filter((n) => !n.outside_root && n.spatial_anchor?.scale_frame_id),
    ].filter(Boolean);

    let frameId = null;
    for (const cn of candidateNodes) {
      if (cn.spatial_anchor?.scale_frame_id) {
        frameId = cn.spatial_anchor.scale_frame_id;
        break;
      }
    }

    let frame = frameId ? frames.get(frameId) : null;
    if (!frame && frames.size > 0) {
      frame = Array.from(frames.values())[0];
    }

    if (frame) {
      const label = frame.label || frame.frame_id || frameId;
      const orderStr =
        frame.scale_order !== undefined && frame.scale_order !== null
          ? `10^${frame.scale_order}`
          : "";
      const unitStr = frame.unit_label && !label.includes(`(${frame.unit_label})`) ? ` (${frame.unit_label})` : "";
      const parts = [`${label}${unitStr}`];
      if (orderStr) parts.push(orderStr);
      this.dom.hudScaleText.textContent = parts.join(" · ");
      this.dom.hudScalePill.classList.remove("hidden");
    } else if (frameId) {
      this.dom.hudScaleText.textContent = String(frameId);
      this.dom.hudScalePill.classList.remove("hidden");
    } else {
      this.dom.hudScalePill.classList.add("hidden");
    }
  }

  _updateRegimeIndicator(scene) {
    if (!this.dom.hudRegimePill || !this.dom.hudRegimeText) return;
    const effMap =
      scene?.effective_temporal_regimes && typeof scene.effective_temporal_regimes === "object"
        ? scene.effective_temporal_regimes
        : {};
    const rawList = Array.isArray(scene?.temporal_regimes) ? scene.temporal_regimes : [];
    const fallbackMap = {};
    for (const tr of rawList) {
      if (tr?.domain_id) fallbackMap[tr.domain_id] = tr;
    }

    const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
    const candidates = [
      this.state.rootId ? nodes.find((n) => n.id === this.state.rootId) : null,
      this.state.selectedEntityId ? nodes.find((n) => n.id === this.state.selectedEntityId) : null,
      ...nodes.filter((n) => !n.outside_root),
    ].filter(Boolean);

    let chosenRegime = null;
    let chosenDomain = null;
    for (const cn of candidates) {
      const dom = cn.domain_id;
      if (dom && effMap[dom]) {
        chosenDomain = dom;
        chosenRegime = effMap[dom];
        break;
      }
      if (cn.effective_temporal_regime) {
        chosenDomain = dom || "default";
        chosenRegime = { regime: cn.effective_temporal_regime };
        break;
      }
      if (dom && fallbackMap[dom]) {
        chosenDomain = dom;
        chosenRegime = fallbackMap[dom];
        break;
      }
    }

    if (!chosenRegime) {
      const firstKey = Object.keys(effMap)[0] || Object.keys(fallbackMap)[0];
      if (firstKey) {
        chosenDomain = firstKey;
        chosenRegime = effMap[firstKey] || fallbackMap[firstKey];
      }
    }

    const regimeName =
      typeof chosenRegime === "string"
        ? chosenRegime
        : chosenRegime?.effective_regime || chosenRegime?.regime || null;

    if (regimeName) {
      const safeKey = String(regimeName).toLowerCase().replace(/[^a-z0-9_]/g, "");
      this.dom.hudRegimeText.textContent = tRegime(regimeName);
      this.dom.hudRegimePill.className = `hud-chip regime-pill regime-${safeKey}`;
      this.dom.hudRegimePill.title = `${t("hud.regimeTitle")}${chosenDomain ? ` (${chosenDomain})` : ""}`;
    } else {
      this.dom.hudRegimePill.classList.add("hidden");
    }
  }

  _updateTimeReadout() {
    const clockConfig =
      this.state.axisMode === "world_time"
        ? resolveTimelineClockConfig(this.state.sceneData, this.state.sandboxMetadata, this.state.branchId)
        : null;
    const formatted = clockConfig ? formatStoryClock(this.state.t, clockConfig, getLang()) : null;

    const mainEl = this.dom.timeClockMain || this.dom.timeReadout;
    const badgeEl = this.dom.timePhaseBadge;
    const subEl = this.dom.timeRawSub;

    if (formatted) {
      this.dom.timeReadout?.classList.add("has-story-clock");
      if (mainEl) mainEl.textContent = formatted.mainText;
      if (badgeEl) {
        if (formatted.phaseLabel) {
          badgeEl.textContent = formatted.phaseLabel;
          badgeEl.dataset.tone = formatted.phaseTone || "neutral";
          badgeEl.classList.remove("hidden");
        } else {
          badgeEl.textContent = "";
          badgeEl.classList.add("hidden");
        }
      }
      if (subEl) {
        if (formatted.rawSub && !this.state.minimalHud) {
          subEl.textContent = formatted.rawSub;
          subEl.classList.remove("hidden");
        } else {
          subEl.textContent = "";
          subEl.classList.add("hidden");
        }
      }
      if (this.dom.timelinePhaseRibbon) {
        this.dom.timelinePhaseRibbon.querySelectorAll(".phase-segment").forEach((seg) => {
          seg.classList.toggle("is-active", Boolean(formatted.phaseId && seg.dataset.phaseId === String(formatted.phaseId)));
        });
      }
      if (this.dom.topbarPhaseRail) {
        this.dom.topbarPhaseRail.querySelectorAll(".topbar-phase-btn").forEach((btn) => {
          btn.classList.toggle("is-active", Boolean(formatted.phaseId && btn.dataset.phaseId === String(formatted.phaseId)));
        });
      }
    } else {
      this.dom.timeReadout?.classList.remove("has-story-clock");
      const prefix =
        this.state.axisMode === "sequence_order"
          ? getLang() === "zh"
            ? "序 = "
            : "ord = "
          : "t = ";
      if (mainEl) mainEl.textContent = `${prefix}${fmtNum(this.state.t)}`;
      if (badgeEl) {
        badgeEl.textContent = "";
        badgeEl.classList.add("hidden");
      }
      if (subEl) {
        subEl.textContent = "";
        subEl.classList.add("hidden");
      }
    }
    this._updateSwimlanePlayhead();
  }

  _renderSandboxSelect() {
    if (this.state.sandboxes.length === 0) {
      this.dom.sandboxSelect.innerHTML = `<option value="">${t("nav.noSandboxes")}</option>`;
      return;
    }
    this.dom.sandboxSelect.innerHTML = this.state.sandboxes
      .map((s) => `<option value="${s.id}">${s.title || s.id}</option>`)
      .join("");
  }

  _getNormalizedBranches() {
    const raw = Array.isArray(this.state.branches) ? this.state.branches : [];
    if (raw.length > 0) return raw;
    const [minT, maxT] = this.state.timeBounds || [0, 10];
    return [
      {
        branch_id: this.state.branchId || "main",
        label: "Main",
        start_time: minT,
        end_time: maxT,
      },
    ];
  }

  _syncBranchLoomUI() {
    const branches = this._getNormalizedBranches();
    const active =
      branches.find((b) => b.branch_id === this.state.branchId) ||
      branches[0];
    const activeLabel = active?.label || active?.branch_id || "Main";
    const shortName = activeLabel.length > 14 ? `${activeLabel.slice(0, 13)}…` : activeLabel;

    if (this.dom.branchLoomBtnLabel) {
      this.dom.branchLoomBtnLabel.textContent = t("loom.btnLabel", {
        name: shortName,
        n: branches.length,
      });
    }
    if (this.dom.loomMetaCount) {
      this.dom.loomMetaCount.textContent = t("loom.branchCount", { n: branches.length });
    }
    this.dom.btnBranchShadows?.classList.toggle("active", Boolean(this.state.branchShadowsEnabled));
    this.dom.btnBranchShadows?.setAttribute("aria-pressed", this.state.branchShadowsEnabled ? "true" : "false");
    this.dom.btnBranchLoom?.classList.toggle("has-shadows", Boolean(this.state.branchShadowsEnabled));
    if (this.state.branchLoomOpen) {
      this._renderBranchLoomSvg();
    }
  }

  _computeLoomTimeRange(branches, mv) {
    const [bMin, bMax] = this.state.timeBounds || [0, 10];
    let tMin = Number.isFinite(Number(bMin)) ? Number(bMin) : 0;
    let tMax = Number.isFinite(Number(bMax)) ? Number(bMax) : 10;
    const consider = (v) => {
      if (v === null || v === undefined) return;
      const n = Number(v);
      if (!Number.isFinite(n)) return;
      if (n < tMin) tMin = n;
      if (n > tMax) tMax = n;
    };
    for (const b of branches) {
      consider(b.start_time);
      consider(b.end_time);
    }
    for (const f of Array.isArray(mv?.forks) ? mv.forks : []) consider(f.at_time);
    for (const m of Array.isArray(mv?.merges) ? mv.merges : []) consider(m.at_time);
    if (tMax <= tMin) tMax = tMin + 1;
    return [tMin, tMax];
  }

  _updateLoomPlayhead() {
    const svg = this.dom.branchLoomSvg;
    if (!svg || !this.state.branchLoomOpen) return;
    const playhead = svg.querySelector("#loom-playhead-group");
    if (!playhead) return;
    const tMin = Number(svg.dataset.tmin ?? 0);
    const tMax = Number(svg.dataset.tmax ?? 10);
    const xStart = Number(svg.dataset.xstart ?? 166);
    const xEnd = Number(svg.dataset.xend ?? 752);
    const u = Math.max(0, Math.min(1, (this.state.t - tMin) / Math.max(0.0001, tMax - tMin)));
    const x = xStart + u * (xEnd - xStart);
    playhead.setAttribute("transform", `translate(${x.toFixed(1)}, 0)`);
  }

  _renderBranchLoomSvg() {
    const svg = this.dom.branchLoomSvg;
    if (!svg) return;

    const mv = this.state.multiverseData || {};
    const branches = this._getNormalizedBranches();
    const forks = Array.isArray(mv.forks) ? mv.forks : [];
    const merges = Array.isArray(mv.merges) ? mv.merges : [];
    const bridges = Array.isArray(mv.cross_bridges) ? mv.cross_bridges : [];

    const isDark = this.state.theme === "dark";
    const lanePalette = isDark
      ? ["#C8A25E", "#6FA4AE", "#A58FB8", "#72A37E", "#C47F64"]
      : ["#7E6034", "#2E626D", "#68507A", "#48694C", "#8F523B"];
    const brassStroke = isDark ? "#D8B46E" : "#7E6034";
    const gridStroke = isDark ? "rgba(200,162,94,0.14)" : "rgba(74,59,38,0.14)";
    const braidSecondary = isDark ? "#A58FB8" : "#68507A";

    const [tMin, tMax] = this._computeLoomTimeRange(branches, mv);
    const W = 776;
    const X_START = 166;
    const X_END = 758;
    const TOP_PAD = 17;
    const LANE_H = 25;
    const BOT_PAD = branches.length <= 1 ? 24 : 9;
    const H = TOP_PAD + branches.length * LANE_H + BOT_PAD;

    const timeToX = (val) => {
      const n = Number(val);
      const u = Number.isFinite(n) ? (n - tMin) / Math.max(0.0001, tMax - tMin) : 0;
      return X_START + Math.max(0, Math.min(1, u)) * (X_END - X_START);
    };

    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.dataset.tmin = String(tMin);
    svg.dataset.tmax = String(tMax);
    svg.dataset.xstart = String(X_START);
    svg.dataset.xend = String(X_END);

    const laneMeta = new Map();
    branches.forEach((b, idx) => {
      const y = TOP_PAD + idx * LANE_H + LANE_H * 0.5;
      const sx = timeToX(b.start_time ?? tMin);
      const ex = timeToX(b.end_time ?? tMax);
      const color = lanePalette[idx % lanePalette.length];
      laneMeta.set(b.branch_id, {
        y,
        sx,
        ex: Math.max(sx + 24, ex),
        color,
        branch: b,
      });
    });

    const parts = [];

    // 1. Subtle architectural epoch gridlines + axis labels
    const tickCount = 5;
    for (let i = 0; i < tickCount; i++) {
      const frac = i / (tickCount - 1);
      const tx = X_START + frac * (X_END - X_START);
      const tv = tMin + frac * (tMax - tMin);
      parts.push(
        `<line x1="${tx.toFixed(1)}" y1="${TOP_PAD - 4}" x2="${tx.toFixed(1)}" y2="${H - BOT_PAD + 4}" stroke="${gridStroke}" stroke-width="1" stroke-dasharray="2 3" />`
      );
      parts.push(
        `<text x="${tx.toFixed(1)}" y="10" text-anchor="middle" class="loom-axis-tick-text">t=${fmtNum(tv)}</text>`
      );
    }

    // 2. Cross-branch portal bridges (dashed vertical arcs)
    bridges.forEach((br, idx) => {
      const src = laneMeta.get(br.source_branch);
      const dst = laneMeta.get(br.target_branch);
      if (!src || !dst) return;
      const bx = X_START + (0.2 + ((idx % 5) / 5) * 0.6) * (X_END - X_START);
      const cx = bx + (src.y < dst.y ? 16 : -16);
      const cy = (src.y + dst.y) * 0.5;
      parts.push(
        `<path d="M ${bx.toFixed(1)} ${src.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${dst.y.toFixed(1)}" fill="none" stroke="${brassStroke}" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.72"><title>${escHtml(t("loom.bridgeTag"))}: ${escHtml(br.source_branch)} ↔ ${escHtml(br.target_branch)}</title></path>`
      );
    });

    // 3. Forks (cubic bezier arcs + junction eyelets)
    for (const f of forks) {
      const src = laneMeta.get(f.from_branch);
      const dst = laneMeta.get(f.to_branch);
      if (!src || !dst) continue;
      const x0 = timeToX(f.at_time ?? tMin);
      const x1 = Math.min(X_END, Math.max(x0 + 26, dst.sx));
      const mx = (x0 + x1) * 0.5;
      parts.push(
        `<path d="M ${x0.toFixed(1)} ${src.y.toFixed(1)} C ${mx.toFixed(1)} ${src.y.toFixed(1)}, ${mx.toFixed(1)} ${dst.y.toFixed(1)}, ${x1.toFixed(1)} ${dst.y.toFixed(1)}" fill="none" stroke="${brassStroke}" stroke-width="1.6" opacity="0.9"><title>${escHtml(t("loom.forkTag"))} @ t=${fmtNum(f.at_time ?? tMin)}</title></path>`
      );
      parts.push(
        `<circle cx="${x0.toFixed(1)}" cy="${src.y.toFixed(1)}" r="3.2" fill="${isDark ? "#151921" : "#F4EFE4"}" stroke="${brassStroke}" stroke-width="1.5" />`
      );
    }

    // 4. Merges & Confluence Braids (double-helix weave when paraconsistent_union / braided_layers)
    for (const m of merges) {
      const src = laneMeta.get(m.from_branch);
      const dst = laneMeta.get(m.to_branch);
      if (!src || !dst) continue;
      const x1 = timeToX(m.at_time ?? tMax);
      const x0 = Math.max(X_START, Math.min(x1 - 28, src.ex));
      const mx = (x0 + x1) * 0.5;
      const isBraided = m.policy === "paraconsistent_union" || m.policy === "braided_layers";
      if (isBraided) {
        const ptsA = [];
        const ptsB = [];
        const steps = 18;
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const inv = 1 - u;
          const bx = inv * inv * inv * x0 + 3 * inv * inv * u * mx + 3 * inv * u * u * mx + u * u * u * x1;
          const by = inv * inv * inv * src.y + 3 * inv * inv * u * src.y + 3 * inv * u * u * dst.y + u * u * u * dst.y;
          const wave = Math.sin(u * Math.PI * 5) * 3.4 * Math.sin(u * Math.PI);
          ptsA.push(`${i === 0 ? "M" : "L"} ${bx.toFixed(1)} ${(by + wave).toFixed(1)}`);
          ptsB.push(`${i === 0 ? "M" : "L"} ${bx.toFixed(1)} ${(by - wave).toFixed(1)}`);
        }
        parts.push(
          `<path d="${ptsA.join(" ")}" fill="none" stroke="${brassStroke}" stroke-width="1.5" opacity="0.95"><title>${escHtml(t("loom.braidTag"))} @ t=${fmtNum(m.at_time ?? tMax)}</title></path>`
        );
        parts.push(
          `<path d="${ptsB.join(" ")}" fill="none" stroke="${braidSecondary}" stroke-width="1.4" opacity="0.92"><title>${escHtml(t("loom.braidTag"))} @ t=${fmtNum(m.at_time ?? tMax)}</title></path>`
        );
        parts.push(
          `<polygon points="${x1.toFixed(1)},${(dst.y - 4.2).toFixed(1)} ${(x1 + 4.2).toFixed(1)},${dst.y.toFixed(1)} ${x1.toFixed(1)},${(dst.y + 4.2).toFixed(1)} ${(x1 - 4.2).toFixed(1)},${dst.y.toFixed(1)}" fill="${brassStroke}" stroke="${isDark ? "#151921" : "#F4EFE4"}" stroke-width="1" />`
        );
      } else {
        parts.push(
          `<path d="M ${x0.toFixed(1)} ${src.y.toFixed(1)} C ${mx.toFixed(1)} ${src.y.toFixed(1)}, ${mx.toFixed(1)} ${dst.y.toFixed(1)}, ${x1.toFixed(1)} ${dst.y.toFixed(1)}" fill="none" stroke="${src.color}" stroke-width="1.5" stroke-dasharray="4 2" opacity="0.88"><title>${escHtml(t("loom.mergeTag"))} @ t=${fmtNum(m.at_time ?? tMax)}</title></path>`
        );
        parts.push(
          `<circle cx="${x1.toFixed(1)}" cy="${dst.y.toFixed(1)}" r="3.2" fill="${src.color}" stroke="${isDark ? "#151921" : "#F4EFE4"}" stroke-width="1.2" />`
        );
      }
    }

    // 5. Branch lanes (clickable rows)
    branches.forEach((b) => {
      const info = laneMeta.get(b.branch_id);
      if (!info) return;
      const isActive = b.branch_id === this.state.branchId;
      const rawName = b.label || b.branch_id || "Main";
      const displayName = rawName.length > 20 ? `${rawName.slice(0, 19)}…` : rawName;
      const rowTop = info.y - LANE_H * 0.5 + 1;
      parts.push(`
        <g class="loom-lane-group ${isActive ? "is-active" : ""}" data-branch-id="${escHtml(b.branch_id)}" role="button" tabindex="0">
          <rect class="loom-lane-bg" x="2" y="${rowTop.toFixed(1)}" width="${W - 4}" height="${LANE_H - 2}" rx="2" />
          <rect class="loom-lane-hit" x="2" y="${rowTop.toFixed(1)}" width="${W - 4}" height="${LANE_H - 2}" />
          <circle cx="14" cy="${info.y.toFixed(1)}" r="${isActive ? 3.5 : 2.6}" fill="${isActive ? info.color : "transparent"}" stroke="${info.color}" stroke-width="1.4" />
          <text x="24" y="${(info.y + 3.5).toFixed(1)}" class="loom-lane-label"><title>${escHtml(rawName)}</title>${escHtml(displayName)}</text>
          <line x1="${info.sx.toFixed(1)}" y1="${info.y.toFixed(1)}" x2="${info.ex.toFixed(1)}" y2="${info.y.toFixed(1)}" stroke="${info.color}" stroke-width="${isActive ? 2.6 : 1.7}" stroke-linecap="round" opacity="${isActive ? 1 : 0.72}" />
          <circle cx="${info.sx.toFixed(1)}" cy="${info.y.toFixed(1)}" r="${isActive ? 3.2 : 2.4}" fill="${info.color}" />
          <circle cx="${info.ex.toFixed(1)}" cy="${info.y.toFixed(1)}" r="${isActive ? 3.2 : 2.4}" fill="${isActive ? brassStroke : info.color}" stroke="${isDark ? "#151921" : "#F4EFE4"}" stroke-width="1" />
        </g>
      `);
    });

    // 6. Single-branch quiet archival hint
    if (branches.length <= 1) {
      parts.push(
        `<text x="${X_START}" y="${(H - 6).toFixed(1)}" class="loom-single-hint">${escHtml(t("loom.singleBranchHint"))}</text>`
      );
    }

    // 7. Live vertical time playhead cursor
    const playX = timeToX(this.state.t);
    parts.push(`
      <g id="loom-playhead-group" transform="translate(${playX.toFixed(1)}, 0)" pointer-events="none">
        <line x1="0" y1="${TOP_PAD - 5}" x2="0" y2="${H - BOT_PAD + 5}" stroke="${brassStroke}" stroke-width="1.4" />
        <polygon points="-3.5,${TOP_PAD - 6} 3.5,${TOP_PAD - 6} 0,${TOP_PAD - 1}" fill="${brassStroke}" />
      </g>
    `);

    svg.innerHTML = parts.join("");
    svg.querySelectorAll(".loom-lane-group").forEach((g) => {
      const bid = g.dataset.branchId;
      g.addEventListener("click", () => {
        if (bid) this.switchBranch(bid);
      });
      g.addEventListener("keydown", (e) => {
        if ((e.key === "Enter" || e.key === " ") && bid) {
          e.preventDefault();
          this.switchBranch(bid);
        }
      });
    });
  }

  _renderAllPanels() {
    this._renderInspectPanel(false);
    this._renderAuditPanel();
    this._renderWriterPanel();
    this.workbench.renderBuild({
      sceneData: this.state.sceneData,
      registries: this.state.registries,
      currentTime: this.state.t,
    });
  }

  _renderInspectPanel(loading = false) {
    const nodes = this.state.sceneData?.nodes || [];
    const selectedNode = this.state.selectedEntityId
      ? nodes.find((n) => n.id === this.state.selectedEntityId) || null
      : null;
    this.workbench.renderInspect({
      sceneData: this.state.sceneData,
      selectedNode,
      entityDetail: this.state.entityDetail,
      fractalResult: this.state.fractalResult,
      registries: this.state.registries,
      loading,
      selectedEvent: this.state.selectedEvent,
      snapshotEvents: this.state.snapshotEvents,
    });
  }

  _renderAuditPanel() {
    const activeReceipt =
      this.state.lens === "multiverse"
        ? this.state.multiverseData?.receipt
        : this.state.lens === "slice"
        ? this.state.sliceData?.receipt
        : this.state.sceneData?.receipt;
    this.workbench.renderAudit({
      receipt: activeReceipt,
      activeLaws: this.state.sceneData?.active_laws || [],
      factions: this.state.factions,
      plugins: this.state.plugins,
    });
    this._appendExtendedAuditSections();
  }

  _appendExtendedAuditSections() {
    const panel = this.dom.auditPanel;
    const scene = this.state.sceneData;
    if (!panel || !scene) return;

    const nodes = Array.isArray(scene.nodes) ? scene.nodes : [];
    const nameMap = new Map(nodes.map((n) => [n.id, n.name || n.id]));
    const chipForEntity = (eid) => {
      const idStr = String(eid || "");
      const label = nameMap.get(idStr) || idStr;
      if (nameMap.has(idStr)) {
        return `<button type="button" class="chip chip-clickable" data-audit-select-entity="${escHtml(idStr)}">${escHtml(label)}</button>`;
      }
      return `<span class="chip">${escHtml(label)}</span>`;
    };

    const htmlParts = [];

    // 1. Law Cascade Trace
    const cascadeTrace = Array.isArray(scene.law_cascade_trace) ? scene.law_cascade_trace : [];
    if (cascadeTrace.length > 0) {
      htmlParts.push(`
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${escHtml(t("audit.cascadeTitle"))}</h3>
            <span class="chip chip-teal">${cascadeTrace.length}</span>
          </div>
          <div class="wb-list">
            ${cascadeTrace
              .map((entry) => {
                const isActive = Boolean(entry.active);
                return `
                  <div class="wb-list-item ${isActive ? "is-ok" : "is-warning"}">
                    <div class="wb-item-top">
                      <span class="wb-item-title">${escHtml(entry.rule_profile_id || entry.law_binding_id || "law")}</span>
                      <div class="chip-row">
                        <span class="chip ${isActive ? "chip-sage" : "chip-amber"}">${escHtml(
                          isActive ? t("audit.cascadeActive") : t("audit.cascadeInactive")
                        )}</span>
                        <span class="chip">P${escHtml(entry.priority ?? 100)}</span>
                      </div>
                    </div>
                    <div class="wb-item-meta">
                      ${escHtml(t("audit.lawMeta", { scope: entry.scope_ref || "global", source: entry.source_handle_id || "root" }))}
                      ${entry.conflict_policy ? ` · ${escHtml(entry.conflict_policy)}` : ""}
                    </div>
                    ${entry.reason ? `<div class="wb-item-meta">${escHtml(entry.reason)}</div>` : ""}
                    ${
                      entry.grounding_cascade_involved
                        ? `<div class="chip-row"><span class="chip chip-crimson">${escHtml(t("audit.cascadeGroundingInvolved"))}</span></div>`
                        : ""
                    }
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      `);
    }

    // 2. Active Domain Effects
    const domainEffects =
      scene.active_domain_effects && typeof scene.active_domain_effects === "object"
        ? Object.entries(scene.active_domain_effects)
        : [];
    if (domainEffects.length > 0) {
      htmlParts.push(`
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${escHtml(t("audit.domainEffectsTitle"))}</h3>
            <span class="chip chip-violet">${domainEffects.length}</span>
          </div>
          <div class="wb-list">
            ${domainEffects
              .map(([scopeKey, eff]) => {
                const enabled = Array.isArray(eff?.enabled_rules) ? eff.enabled_rules : [];
                const disabled = Array.isArray(eff?.disabled_rules) ? eff.disabled_rules : [];
                const invariants = Array.isArray(eff?.enforced_invariants) ? eff.enforced_invariants : [];
                const modifiers =
                  eff?.domain_modifiers && typeof eff.domain_modifiers === "object"
                    ? Object.entries(eff.domain_modifiers)
                    : [];
                const conflicts = Array.isArray(eff?.conflicts) ? eff.conflicts : [];
                const tempOverride = eff?.temporal_regime_override;
                return `
                  <div class="wb-list-item ${conflicts.length > 0 ? "is-error" : ""}">
                    <div class="wb-item-top">
                      <span class="wb-item-title">${escHtml(eff?.scope_ref || scopeKey)}</span>
                      <span class="chip chip-teal">${(eff?.active_law_ids || []).length}</span>
                    </div>
                    ${
                      tempOverride
                        ? `<div class="wb-item-meta"><strong>${escHtml(t("audit.temporalOverride"))}:</strong> ${escHtml(fmtReadable(tempOverride))}</div>`
                        : ""
                    }
                    ${
                      enabled.length > 0
                        ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.enabledRules"))}</div><div class="chip-row">${enabled
                            .map((r) => `<span class="chip chip-sage">${escHtml(r)}</span>`)
                            .join("")}</div></div>`
                        : ""
                    }
                    ${
                      disabled.length > 0
                        ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.disabledRules"))}</div><div class="chip-row">${disabled
                            .map((r) => `<span class="chip chip-amber">${escHtml(r)}</span>`)
                            .join("")}</div></div>`
                        : ""
                    }
                    ${
                      invariants.length > 0
                        ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.enforcedInvariants"))}</div><div class="chip-row">${invariants
                            .map((inv) => `<span class="chip chip-teal">${escHtml(inv)}</span>`)
                            .join("")}</div></div>`
                        : ""
                    }
                    ${
                      modifiers.length > 0
                        ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.domainModifiers"))}</div><div class="kv-grid">${modifiers
                            .map(([mk, mv]) => `<span class="kv-key">${escHtml(mk)}</span><span class="kv-val">${escHtml(fmtReadable(mv))}</span>`)
                            .join("")}</div></div>`
                        : ""
                    }
                    ${
                      conflicts.length > 0
                        ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.conflicts"))}</div><ul class="brief-bullets">${conflicts
                            .map((c) => `<li>${escHtml(fmtReadable(c))}</li>`)
                            .join("")}</ul></div>`
                        : ""
                    }
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      `);
    }

    // 3. Grounding Summary
    const gSum = scene.grounding_summary && typeof scene.grounding_summary === "object" ? scene.grounding_summary : null;
    if (gSum) {
      const ungroundedIds = Array.isArray(gSum.ungrounded_ids) ? gSum.ungrounded_ids : [];
      const brokenEntries =
        gSum.broken_dependencies && typeof gSum.broken_dependencies === "object"
          ? Object.entries(gSum.broken_dependencies).filter(([, deps]) => Array.isArray(deps) && deps.length > 0)
          : [];
      const overrideEntries =
        gSum.effective_states_override && typeof gSum.effective_states_override === "object"
          ? Object.entries(gSum.effective_states_override).filter(([, ov]) => ov && Object.keys(ov).length > 0)
          : [];
      const hasGroundingData =
        Number(gSum.ungrounded_count || 0) > 0 ||
        ungroundedIds.length > 0 ||
        brokenEntries.length > 0 ||
        overrideEntries.length > 0;

      if (hasGroundingData) {
        htmlParts.push(`
          <div class="wb-card">
            <div class="wb-card-header">
              <h3 class="wb-card-title">${escHtml(t("audit.groundingTitle"))}</h3>
              <span class="chip chip-crimson">${escHtml(gSum.ungrounded_count ?? ungroundedIds.length)}</span>
            </div>
            ${
              ungroundedIds.length > 0
                ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.ungroundedEntities"))}</div><div class="chip-row">${ungroundedIds
                    .map((eid) => chipForEntity(eid))
                    .join("")}</div></div>`
                : ""
            }
            ${
              brokenEntries.length > 0
                ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.brokenDependencies"))}</div><div class="wb-list">${brokenEntries
                    .map(
                      ([eid, deps]) => `
                    <div class="wb-list-item is-error">
                      <div class="wb-item-top">${chipForEntity(eid)}<span class="chip chip-crimson">${deps.length}</span></div>
                      ${deps
                        .map(
                          (d) =>
                            `<div class="wb-item-meta">${escHtml(d.source_id || "?")} · ${escHtml(d.contract_id || "grounding")}${d.reason ? ` — ${escHtml(d.reason)}` : ""}</div>`
                        )
                        .join("")}
                    </div>
                  `
                    )
                    .join("")}</div></div>`
                : ""
            }
            ${
              overrideEntries.length > 0
                ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.stateOverrides"))}</div><div class="wb-list">${overrideEntries
                    .map(
                      ([eid, ov]) => `
                    <div class="wb-list-item is-warning">
                      <div class="wb-item-top">${chipForEntity(eid)}</div>
                      <div class="wb-item-meta">${escHtml(fmtReadable(ov))}</div>
                    </div>
                  `
                    )
                    .join("")}</div></div>`
                : ""
            }
          </div>
        `);
      }
    }

    // 4. Contagion Summary
    const cSum = scene.contagion_summary && typeof scene.contagion_summary === "object" ? scene.contagion_summary : null;
    if (cSum) {
      const targetIds = Array.isArray(cSum.contagion_target_ids) ? cSum.contagion_target_ids : [];
      const sources = Array.isArray(cSum.active_contagion_sources) ? cSum.active_contagion_sources : [];
      const effectEntries =
        cSum.contagion_effects && typeof cSum.contagion_effects === "object"
          ? Object.entries(cSum.contagion_effects).filter(([, list]) => Array.isArray(list) && list.length > 0)
          : [];
      const hasContagionData =
        Number(cSum.contagion_target_count || 0) > 0 ||
        targetIds.length > 0 ||
        sources.length > 0 ||
        effectEntries.length > 0;

      if (hasContagionData) {
        htmlParts.push(`
          <div class="wb-card">
            <div class="wb-card-header">
              <h3 class="wb-card-title">${escHtml(t("audit.contagionTitle"))}</h3>
              <span class="chip chip-violet">${escHtml(cSum.contagion_target_count ?? targetIds.length)}</span>
            </div>
            ${
              sources.length > 0
                ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.contagionSources"))}</div><div class="chip-row">${sources
                    .map((sid) => chipForEntity(sid))
                    .join("")}</div></div>`
                : ""
            }
            ${
              targetIds.length > 0
                ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.contagionTargets"))}</div><div class="chip-row">${targetIds
                    .map((tid) => chipForEntity(tid))
                    .join("")}</div></div>`
                : ""
            }
            ${
              effectEntries.length > 0
                ? `<div class="brief-section"><div class="brief-section-title">${escHtml(t("audit.contagionEffects"))}</div><div class="wb-list">${effectEntries
                    .map(
                      ([tid, effs]) => `
                    <div class="wb-list-item is-warning">
                      <div class="wb-item-top">${chipForEntity(tid)}<span class="chip chip-violet">${effs.length}</span></div>
                      ${effs
                        .map(
                          (ce) =>
                            `<div class="wb-item-meta">${escHtml(ce.source_id || ce.via_id || "?")} · ${escHtml(ce.effect_kind || ce.contract_id || "contagion")}${ce.summary ? ` — ${escHtml(ce.summary)}` : ce.propagated_state ? ` — ${escHtml(fmtReadable(ce.propagated_state))}` : ""}</div>`
                        )
                        .join("")}
                    </div>
                  `
                    )
                    .join("")}</div></div>`
                : ""
            }
          </div>
        `);
      }
    }

    if (htmlParts.length > 0) {
      const wrapper = document.createElement("div");
      wrapper.className = "wb-list";
      wrapper.innerHTML = htmlParts.join("");
      wrapper.querySelectorAll("[data-audit-select-entity]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const eid = btn.dataset.auditSelectEntity;
          if (eid) this.selectEntity(eid, { focus: true });
        });
      });
      panel.appendChild(wrapper);
    }
  }

  _renderWriterPanel() {
    this.workbench.renderWriter({
      sceneData: this.state.sceneData,
      currentTime: this.state.t,
      briefResult: this.state.briefResult,
      feasibilityResult: this.state.feasibilityResult,
      busy: this.state.writerBusy,
    });
  }

  /* ==================== HELPERS ==================== */

  _scheduleScrubRefresh() {
    if (this._scrubTimer) clearTimeout(this._scrubTimer);
    this._scrubTimer = setTimeout(() => {
      this.refreshCurrentView({ fitCamera: false });
    }, 65);
  }

  _scheduleSseRefresh(evt) {
    if (this._sseRefreshTimer) clearTimeout(this._sseRefreshTimer);
    this._sseRefreshTimer = setTimeout(async () => {
      if (evt.type === "sandbox_created") {
        const { sandboxes } = await this.api.listSandboxes().catch(() => ({ sandboxes: this.state.sandboxes }));
        this.state.sandboxes = sandboxes;
        this._renderSandboxSelect();
        if (this.state.sandboxId) this.dom.sandboxSelect.value = this.state.sandboxId;
      }
      await this._loadSnapshotIndex(this.state.sandboxId);
      await this.refreshCurrentView({ fitCamera: false });
      await this.refreshAuditData();
      if (this.state.selectedEntityId) {
        await this.loadEntityDetail(this.state.selectedEntityId);
      }
    }, 140);
  }

  _abortPending() {
    if (this._viewAbort) this._viewAbort.abort();
    if (this._entityAbort) this._entityAbort.abort();
    if (this._scrubTimer) clearTimeout(this._scrubTimer);
    if (this._sseRefreshTimer) clearTimeout(this._sseRefreshTimer);
  }

  _resolveActiveObserverRecord() {
    const obsId = this.state.observerId || "omniscient";
    const observers = Array.isArray(this.state.sceneData?.observers)
      ? this.state.sceneData.observers
      : [];
    const matched = observers.find((o) => o && (o.id === obsId || o.observer_id === obsId));
    const cachedAttrs = this.state.entityAttrsById?.get(obsId);
    if (matched) {
      if (cachedAttrs && !matched.attrs) {
        return { ...matched, attrs: cachedAttrs };
      }
      return matched;
    }
    return cachedAttrs ? { id: obsId, attrs: cachedAttrs } : { id: obsId };
  }

  _syncObserverPerspective({ showToast = false } = {}) {
    const obsId = this.state.observerId || "omniscient";
    const activeObserver = this._resolveActiveObserverRecord();
    const mode = resolveObserverPerspectiveMode(activeObserver);
    this.engine.setObserver?.(obsId);
    this.engine.setObserverPerspective?.(mode, activeObserver);
    this._syncScenePovBadge();
    if (showToast) {
      const obsLabel = activeObserver?.name || activeObserver?.id || this.state.observerId || "omniscient";
      const isEn = getLang() === "en";
      const modeLabels = isEn
        ? {
            armillary: "Armillary Sphere",
            lunar_lattice: "Lunar Lattice",
            cyclic_horizon: "Cyclic Horizon",
            unfiltered_planes: "Unfiltered Planes",
            mortal: "Mortal",
            structural: "Structural",
            transcendent: "Transcendent",
          }
        : {
            armillary: "星象浑天仪",
            lunar_lattice: "双月织格",
            cyclic_horizon: "轮回星桥",
            unfiltered_planes: "无滤镜位面",
            mortal: "凡人视角",
            structural: "结构解析",
            transcendent: "全知超验",
          };
      const modeLabel = modeLabels[mode] || mode;
      const msg = isEn
        ? `Observer perspective: ${obsLabel} (${modeLabel})`
        : `已切换观察者视角：${obsLabel}（${modeLabel}）`;
      this.showToast(msg, "info");
    }
    return mode;
  }


  /* ==================== SEAMLESS SCALE PORTAL (GLOBE <-> TERRAIN) ==================== */

  _ensureScalePortalOverlay() {
    const stage = this.dom.viewportStage;
    if (!stage || this.dom.portalVeil) return;

    const veil = document.createElement("div");
    veil.id = "scale-portal-veil";
    veil.className = "scale-portal-veil";
    veil.setAttribute("aria-hidden", "true");
    stage.appendChild(veil);

    const hint = document.createElement("div");
    hint.id = "scale-portal-hint";
    hint.className = "scale-portal-hint";
    hint.setAttribute("role", "status");
    hint.setAttribute("aria-live", "polite");
    hint.innerHTML =
      '<span class="scale-portal-hint-dot"></span>' +
      '<span class="scale-portal-hint-text"></span>' +
      '<span class="scale-portal-hint-bar"><span class="scale-portal-hint-fill"></span></span>';
    stage.appendChild(hint);

    this.dom.portalVeil = veil;
    this.dom.portalHint = hint;
    this.dom.portalHintText = hint.querySelector(".scale-portal-hint-text");
    this.dom.portalHintFill = hint.querySelector(".scale-portal-hint-fill");
  }

  _hasSandboxId(sandboxId) {
    if (!sandboxId || !Array.isArray(this.state.sandboxes)) return false;
    return this.state.sandboxes.some((s) => (s.id || s.sandbox_id) === sandboxId);
  }

  _isGlobeBackdrop(telemetry) {
    const pid = String(telemetry?.backdropProviderId || "").toLowerCase();
    const url = String(telemetry?.backdropRendererUrl || "").toLowerCase();
    return pid === "textured_globe" || url.includes("textured_globe");
  }

  _resolveZoomOutTarget() {
    const meta = this.state.sandboxMetadata || {};
    const sceneMeta = this.state.sceneData?.metadata || {};
    const explicitTarget =
      meta.zoom_out_target ||
      meta.parent_sandbox_id ||
      sceneMeta.zoom_out_target ||
      sceneMeta.parent_sandbox_id ||
      null;
    if (typeof explicitTarget === "string" && explicitTarget.trim()) {
      const targetId = explicitTarget.trim();
      if (targetId !== this.state.sandboxId && this._hasSandboxId(targetId)) {
        return targetId;
      }
    }
    if (
      this._lastDrillParent &&
      this._lastDrillParent.childId === this.state.sandboxId &&
      this._lastDrillParent.parentId &&
      this._hasSandboxId(this._lastDrillParent.parentId)
    ) {
      return this._lastDrillParent.parentId;
    }
    return null;
  }

  _findDrillableAnchors() {
    const nodes = Array.isArray(this.state.sceneData?.nodes) ? this.state.sceneData.nodes : [];
    const anchors = [];
    for (const n of nodes) {
      const cachedAttrs = this.state.entityAttrsById?.get(n.id);
      const rawTarget =
        n?.attrs?.drill_target ||
        n?.metadata?.drill_target ||
        cachedAttrs?.drill_target ||
        null;
      if (typeof rawTarget !== "string" || !rawTarget.trim()) continue;
      const targetId = rawTarget.trim();
      if (targetId === this.state.sandboxId || !this._hasSandboxId(targetId)) continue;
      const worldPos = this.engine.getEntityWorldPosition(n.id);
      if (!worldPos) continue;
      anchors.push({
        entityId: n.id,
        name: n.name || n.id,
        targetSandboxId: targetId,
        worldPos,
        nodeData: n,
      });
    }
    return anchors;
  }

  _showPortalHint(mode, text, progress = 0) {
    if (!this.dom.portalHint) return;
    this._portalHintVisible = true;
    this._portalHintMode = mode;
    this.dom.portalHint.dataset.mode = mode || "info";
    if (this.dom.portalHintText) {
      this.dom.portalHintText.textContent = text;
    }
    if (this.dom.portalHintFill) {
      const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
      this.dom.portalHintFill.style.transform = `scaleX(${clamped.toFixed(3)})`;
    }
    this.dom.portalHint.classList.add("visible");
  }

  _hidePortalHint() {
    if (!this._portalHintVisible || !this.dom.portalHint) return;
    this._portalHintVisible = false;
    this._portalHintMode = null;
    this.dom.portalHint.classList.remove("visible");
    if (this.dom.portalHintFill) {
      this.dom.portalHintFill.style.transform = "scaleX(0)";
    }
  }

  _setPortalVeilVisible(visible, mode = "dive") {
    if (!this.dom.portalVeil) return;
    this.dom.portalVeil.dataset.mode = mode;
    this.dom.portalVeil.classList.toggle("active", Boolean(visible));
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  _handleCameraTelemetry(telemetry) {
    if (!telemetry) return;
    this._updateLivePlanetaryHud(telemetry);
    if (this._portalState !== "idle") return;
    if (this.state.lens !== "containment") {
      this._portalZoomInDwellStart = null;
      this._portalZoomOutDwellStart = null;
      this._hidePortalHint();
      return;
    }
    if (!this.state.autoZoomEnabled || telemetry.isCameraAnimating || telemetry.inputLocked) {
      this._portalZoomInDwellStart = null;
      this._portalZoomOutDwellStart = null;
      if (telemetry.isCameraAnimating) this._hidePortalHint();
      return;
    }

    const now = telemetry.now || performance.now();
    if (now < this._portalCooldownUntil || now < this._presetSuppressUntil) {
      this._portalZoomInDwellStart = null;
      this._portalZoomOutDwellStart = null;
      this._hidePortalHint();
      return;
    }

    const wheelRecent = now - (telemetry.lastWheelTs || 0) < 680;
    const zoomVel = Number(telemetry.zoomVelocity) || 0;
    const isEn = getLang() === "en";

    // ---------- 1. Globe -> Terrain (continuous zoom-in toward drill_target anchor) ----------
    if (this._isGlobeBackdrop(telemetry)) {
      this._portalZoomOutDwellStart = null;
      const anchors = this._findDrillableAnchors();
      if (anchors.length === 0) {
        this._portalZoomInDwellStart = null;
        this._hidePortalHint();
        return;
      }

      const globeRadius = Math.max(
        2,
        Number(telemetry.backdropParams?.radius) || 9.2
      );
      const camPos = telemetry.cameraPos;
      const camFwd = telemetry.cameraForward;
      const camOriginDist = telemetry.originDist || camPos.length();
      const surfaceAltitude = Math.max(0, camOriginDist - globeRadius);
      const camRadialLen = Math.max(1e-5, camPos.length());

      let best = null;
      let bestScore = Infinity;

      for (const anchor of anchors) {
        const ax = anchor.worldPos.x;
        const ay = anchor.worldPos.y;
        const az = anchor.worldPos.z;
        const dx = ax - camPos.x;
        const dy = ay - camPos.y;
        const dz = az - camPos.z;
        const distToAnchor = Math.hypot(dx, dy, dz);
        const invDist = 1 / Math.max(1e-5, distToAnchor);
        const facingDot = (dx * camFwd.x + dy * camFwd.y + dz * camFwd.z) * invDist;

        const aLen = Math.max(1e-5, Math.hypot(ax, ay, az));
        const radialDot =
          (camPos.x * ax + camPos.y * ay + camPos.z * az) / (camRadialLen * aLen);

        // Require camera to be on the anchor's hemisphere or actively looking toward it
        if (facingDot < 0.35 && radialDot < 0.45) continue;

        const score = distToAnchor - Math.max(0, facingDot) * globeRadius * 0.25;
        if (score < bestScore) {
          bestScore = score;
          best = { anchor, distToAnchor, facingDot, radialDot };
        }
      }

      if (!best) {
        this._portalZoomInDwellStart = null;
        this._hidePortalHint();
        return;
      }

      const hintDist = globeRadius * 1.55;
      const hideDist = globeRadius * 1.78;
      const triggerAnchorDist = globeRadius * 0.96;
      const triggerSurfaceAlt = globeRadius * 0.52;
      const inTriggerZone =
        (best.distToAnchor <= triggerAnchorDist || surfaceAltitude <= triggerSurfaceAlt) &&
        (best.facingDot >= 0.40 || best.radialDot >= 0.52);
      const zoomingIn = (wheelRecent && telemetry.lastWheelDir < 0) || zoomVel < -0.10;

      if (inTriggerZone && zoomingIn) {
        if (!this._portalZoomInDwellStart) {
          this._portalZoomInDwellStart = now;
        }
        const dwellMs = now - this._portalZoomInDwellStart;
        const progress = Math.min(1, 0.35 + (dwellMs / 180) * 0.65);
        const label = isEn
          ? `Atmospheric Entry · ${best.anchor.name}`
          : `正在穿入大气层 · ${best.anchor.name}`;
        this._showPortalHint("dive", label, progress);

        if (dwellMs >= 180 && (telemetry.scrollIntentAccum || 0) >= 65) {
          this._portalZoomInDwellStart = null;
          this.triggerSeamlessDiveIn(
            best.anchor.entityId,
            best.anchor.targetSandboxId,
            best.anchor.nodeData
          );
          return;
        }
      } else if (best.distToAnchor <= hintDist && zoomingIn) {
        this._portalZoomInDwellStart = null;
        const approachProgress = Math.max(
          0.08,
          Math.min(0.45, (hintDist - best.distToAnchor) / Math.max(0.5, hintDist - triggerAnchorDist) * 0.45)
        );
        const label = isEn
          ? `Keep zooming to descend · ${best.anchor.name}`
          : `继续拉近下钻大陆 · ${best.anchor.name}`;
        this._showPortalHint("dive", label, approachProgress);
      } else if (best.distToAnchor > hideDist || !zoomingIn) {
        this._portalZoomInDwellStart = null;
        this._hidePortalHint();
      }
      return;
    }

    // ---------- 2. Terrain -> Globe (continuous zoom-out above atmosphere threshold) ----------
    this._portalZoomInDwellStart = null;
    const zoomOutTarget = this._resolveZoomOutTarget();
    if (!zoomOutTarget) {
      this._portalZoomOutDwellStart = null;
      this._hidePortalHint();
      return;
    }

    const contentRadius = Math.max(4, telemetry.contentRadius || 10);
    const camDist = telemetry.cameraDist || 0;
    const triggerDist = contentRadius * 2.45;
    const hintDist = contentRadius * 1.95;
    const hideDist = contentRadius * 1.75;
    const zoomingOut = (wheelRecent && telemetry.lastWheelDir > 0) || zoomVel > 0.10;

    if (camDist > triggerDist && zoomingOut) {
      if (!this._portalZoomOutDwellStart) {
        this._portalZoomOutDwellStart = now;
      }
      const dwellMs = now - this._portalZoomOutDwellStart;
      const progress = Math.min(1, 0.35 + (dwellMs / 220) * 0.65);
      const altRatio = (camDist / contentRadius).toFixed(2);
      const label = isEn
        ? `Upper Atmosphere (${altRatio}×) · Ascending to Orbit`
        : `大气层高度 (${altRatio}×) · 即将退回星球轨道`;
      this._showPortalHint("ascend", label, progress);

      if (dwellMs >= 220) {
        this._portalZoomOutDwellStart = null;
        this.triggerSeamlessAscendOut(zoomOutTarget);
      }
    } else if (camDist > hintDist && zoomingOut) {
      this._portalZoomOutDwellStart = null;
      const approach = Math.max(
        0.08,
        Math.min(0.42, ((camDist - hintDist) / Math.max(0.5, triggerDist - hintDist)) * 0.42)
      );
      const label = isEn
        ? "Atmosphere Boundary · Keep zooming out for planetary view"
        : "接近大气层边界 · 继续拉远退回星球全景";
      this._showPortalHint("ascend", label, approach);
    } else if (camDist < hideDist || !zoomingOut) {
      this._portalZoomOutDwellStart = null;
      this._hidePortalHint();
    }
  }

  async triggerSeamlessDiveIn(anchorEntityId, targetSandboxId, nodeData = null) {
    if (this._portalState !== "idle") return;
    if (!targetSandboxId || targetSandboxId === this.state.sandboxId) return;
    if (!this._hasSandboxId(targetSandboxId)) return;

    this._portalState = "transitioning";
    this._portalZoomInDwellStart = null;
    this._portalZoomOutDwellStart = null;
    const sourceSandboxId = this.state.sandboxId;
    this._lastDrillParent = {
      parentId: sourceSandboxId,
      childId: targetSandboxId,
      anchorEntityId: anchorEntityId || null,
    };

    const isEn = getLang() === "en";
    const anchorLabel = nodeData?.name || anchorEntityId || "";
    this._showPortalHint(
      "dive",
      isEn
        ? `Descending through atmosphere${anchorLabel ? " · " + anchorLabel : ""}`
        : `穿过大气层下钻${anchorLabel ? " · " + anchorLabel : ""}`,
      1
    );

    try {
      this.engine.setInputLocked(true);
      this.engine.stopCameraMotion();

      const anchorPos = anchorEntityId ? this.engine.getEntityWorldPosition(anchorEntityId) : null;
      const camState = this.engine.getCameraState();
      const backdropParams = this.engine.getActiveBackdropSpec()?.params || null;
      const globeRadius = Math.max(2, Number(backdropParams?.radius) || 9.2);

      if (anchorPos) {
        const normal = anchorPos.clone().normalize();
        const diveGoalPos = anchorPos.clone().addScaledVector(normal, globeRadius * 0.14);
        this.engine.flyCameraTo(diveGoalPos, anchorPos, 0.46, "cubicIn");
      } else {
        const toward = camState.position.clone().lerp(camState.target, 0.65);
        this.engine.flyCameraTo(toward, camState.target, 0.44, "cubicIn");
      }

      await this._sleep(160);
      this._setPortalVeilVisible(true, "dive");
      await this._sleep(260);

      await this.switchSandbox(targetSandboxId, {
        seamlessTransition: {
          direction: "dive_in",
          sourceSandboxId,
          anchorEntityId,
        },
      });

      await this._sleep(60);
      this._setPortalVeilVisible(false, "dive");
      await this._sleep(260);
    } catch (err) {
      this._setPortalVeilVisible(false, "dive");
      console.warn("[WorldSandbox] Seamless dive-in failed:", err);
    } finally {
      this.engine.setInputLocked(false);
      this._portalCooldownUntil = performance.now() + 1800;
      this._portalState = "idle";
      this._hidePortalHint();
    }
  }

  async triggerSeamlessAscendOut(targetSandboxId) {
    if (this._portalState !== "idle") return;
    if (!targetSandboxId || targetSandboxId === this.state.sandboxId) return;
    if (!this._hasSandboxId(targetSandboxId)) return;

    this._portalState = "transitioning";
    this._portalZoomInDwellStart = null;
    this._portalZoomOutDwellStart = null;
    const sourceSandboxId = this.state.sandboxId;
    const isEn = getLang() === "en";

    this._showPortalHint(
      "ascend",
      isEn ? "Ascending to planetary orbit" : "突破大气层 · 返回星球轨道",
      1
    );

    try {
      this.engine.setInputLocked(true);
      this.engine.stopCameraMotion();

      const camState = this.engine.getCameraState();
      const contentRadius = this.engine.getContentRadius();
      const offset = camState.position.clone().sub(camState.target);
      const ascendGoalPos = camState.target
        .clone()
        .addScaledVector(offset, 1.52)
        .add({ x: 0, y: contentRadius * 0.45, z: 0 });
      this.engine.flyCameraTo(ascendGoalPos, camState.target, 0.44, "cubicIn");

      await this._sleep(150);
      this._setPortalVeilVisible(true, "ascend");
      await this._sleep(260);

      await this.switchSandbox(targetSandboxId, {
        seamlessTransition: {
          direction: "ascend_out",
          sourceSandboxId,
        },
      });

      await this._sleep(60);
      this._setPortalVeilVisible(false, "ascend");
      await this._sleep(260);
    } catch (err) {
      this._setPortalVeilVisible(false, "ascend");
      console.warn("[WorldSandbox] Seamless ascend-out failed:", err);
    } finally {
      this.engine.setInputLocked(false);
      this._portalCooldownUntil = performance.now() + 1800;
      this._portalState = "idle";
      this._hidePortalHint();
    }
  }

  _applySeamlessLandingCamera(seamless) {
    const presets = this._resolveCameraPresets(this.state.sceneData);
    const primaryPreset = presets.find(
      (p) => Array.isArray(p?.position) && p.position.length >= 3 && Array.isArray(p?.target) && p.target.length >= 3
    );
    const currentCam = this.engine.getCameraState();
    const landingPos = primaryPreset
      ? [Number(primaryPreset.position[0]) || 0, Number(primaryPreset.position[1]) || 0, Number(primaryPreset.position[2]) || 0]
      : [currentCam.position.x, currentCam.position.y, currentCam.position.z];
    const landingTarget = primaryPreset
      ? [Number(primaryPreset.target[0]) || 0, Number(primaryPreset.target[1]) || 0, Number(primaryPreset.target[2]) || 0]
      : [currentCam.target.x, currentCam.target.y, currentCam.target.z];

    const dx = landingPos[0] - landingTarget[0];
    const dy = landingPos[1] - landingTarget[1];
    const dz = landingPos[2] - landingTarget[2];
    const contentRadius = this.engine.getContentRadius();

    if (seamless.direction === "dive_in") {
      // High-altitude atmospheric entry -> silky decelerating dive to continental panorama
      const highEntryPos = [
        landingTarget[0] + dx * 1.56,
        landingTarget[1] + dy * 1.56 + contentRadius * 0.28,
        landingTarget[2] + dz * 1.56,
      ];
      this.engine.flyCameraTo(highEntryPos, landingTarget, 0);
      this.engine.flyCameraTo(landingPos, landingTarget, 1.05, "quintOut");
    } else if (seamless.direction === "ascend_out") {
      // Close orbital emergence -> smooth pull-back to full planetary orrery framing
      const emergePos = [
        landingTarget[0] + dx * 0.58,
        landingTarget[1] + dy * 0.58,
        landingTarget[2] + dz * 0.58,
      ];
      this.engine.flyCameraTo(emergePos, landingTarget, 0);
      this.engine.flyCameraTo(landingPos, landingTarget, 1.05, "quintOut");
    }
  }


  /* ==================== STEP 3D: COGNITIVE HUD & HOLONOMY DUAL-PATH ==================== */

  _ensureCognitiveHudOverlay() {
    const stage = this.dom.viewportStage;
    if (!stage || this.dom.cognitiveHud) return;

    if (!document.getElementById("cognitive-step3d-styles")) {
      const style = document.createElement("style");
      style.id = "cognitive-step3d-styles";
      style.textContent = `
        .cognitive-step3d-hud {
          position: absolute;
          right: 16px;
          bottom: 120px;
          z-index: 18;
          width: 222px;
          padding: 8px 10px;
          border-radius: 12px;
          background: rgba(12, 17, 27, 0.72);
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
          border: 1px solid rgba(154, 198, 245, 0.24);
          color: #e2ecf7;
          font-size: 11px;
          line-height: 1.4;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.34);
          pointer-events: auto;
          transition: opacity 0.25s ease, transform 0.25s ease;
        }
        .cognitive-step3d-hud.hidden {
          opacity: 0;
          pointer-events: none;
          transform: translateY(6px);
        }
        .cog-hud-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 6px;
          font-weight: 600;
          letter-spacing: 0.03em;
          color: #b9d7f5;
        }
        .cog-hud-badge {
          padding: 1px 6px;
          border-radius: 999px;
          background: rgba(125, 211, 252, 0.14);
          border: 1px solid rgba(125, 211, 252, 0.28);
          color: #93d5ff;
          font-size: 10px;
        }
        .cog-hud-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin: 4px 0;
          color: #cbd5e1;
        }
        .cog-hud-bar {
          height: 4px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.12);
          overflow: hidden;
          margin: 3px 0 6px;
        }
        .cog-hud-bar-fill {
          height: 100%;
          width: 0%;
          background: linear-gradient(90deg, #60a5fa, #f59e0b);
          transition: width 0.12s linear;
        }
        .cog-holonomy-wrap {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-top: 6px;
          padding-top: 6px;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
        }
        .cog-holonomy-svg {
          width: 48px;
          height: 48px;
          flex-shrink: 0;
        }
        .cog-holonomy-meta {
          flex: 1;
          min-width: 0;
          font-size: 10.5px;
        }
        .cog-hud-actions {
          display: flex;
          gap: 4px;
          margin-top: 7px;
        }
        .cog-mini-btn {
          flex: 1;
          padding: 3px 5px;
          border-radius: 6px;
          border: 1px solid rgba(148, 163, 184, 0.28);
          background: rgba(30, 41, 59, 0.65);
          color: #e2e8f0;
          font-size: 10px;
          cursor: pointer;
          transition: background 0.15s ease, border-color 0.15s ease;
        }
        .cog-mini-btn:hover {
          background: rgba(51, 65, 85, 0.85);
          border-color: rgba(147, 197, 253, 0.5);
        }
        .cog-mini-btn.active {
          background: rgba(245, 158, 11, 0.22);
          border-color: rgba(251, 191, 36, 0.65);
          color: #fde68a;
        }
      `;
      document.head.appendChild(style);
    }

    const hud = document.createElement("aside");
    hud.id = "cognitive-step3d-hud";
    hud.className = "cognitive-step3d-hud hidden";
    hud.setAttribute("aria-label", "Cognitive Transition & Holonomy HUD");
    hud.innerHTML = `
      <div class="cog-hud-header">
        <span>高维认知与几何相位</span>
        <span class="cog-hud-badge" id="cog-focus-badge">中央行星</span>
      </div>
      <div class="cog-hud-row">
        <span id="cog-obs-label">观测失谐</span>
        <strong id="cog-obs-val">0%</strong>
      </div>
      <div class="cog-hud-bar"><div class="cog-hud-bar-fill" id="cog-obs-fill"></div></div>
      <div class="cog-hud-row">
        <span>反演极点 P</span>
        <span id="cog-pole-val">(0.0, 0.0)</span>
      </div>
      <div class="cog-holonomy-wrap">
        <svg class="cog-holonomy-svg" viewBox="-26 -26 52 52" id="cog-holonomy-svg">
          <circle cx="0" cy="0" r="21" fill="rgba(15,23,42,0.5)" stroke="rgba(148,163,184,0.32)" stroke-width="1"/>
          <circle cx="0" cy="0" r="11" fill="none" stroke="rgba(148,163,184,0.16)" stroke-width="0.7" stroke-dasharray="2 2"/>
          <path id="cog-hol-arc" d="" fill="rgba(167, 139, 250, 0.26)" stroke="rgba(196, 181, 253, 0.72)" stroke-width="1"/>
          <line id="cog-hol-vec-a" x1="0" y1="0" x2="18" y2="0" stroke="#7dd3fc" stroke-width="1.8" stroke-linecap="round"/>
          <line id="cog-hol-vec-b" x1="0" y1="0" x2="18" y2="0" stroke="#fbbf24" stroke-width="1.8" stroke-linecap="round"/>
          <circle cx="0" cy="0" r="2.2" fill="#f8fafc"/>
        </svg>
        <div class="cog-holonomy-meta">
          <div style="color:#7dd3fc">路径 A: <strong id="cog-hol-a">—</strong></div>
          <div style="color:#fbbf24">路径 B: <strong id="cog-hol-b">—</strong></div>
          <div style="color:#ddd6fe">相位差 Δθ: <strong id="cog-hol-delta">—</strong></div>
        </div>
      </div>
      <div class="cog-hud-actions">
        <button type="button" class="cog-mini-btn" id="cog-btn-rec-a" title="记录路径 A (J)">记 A</button>
        <button type="button" class="cog-mini-btn" id="cog-btn-rec-b" title="记录路径 B (K)">记 B</button>
        <button type="button" class="cog-mini-btn" id="cog-btn-pole" title="拖拽互换极点 P (P / Alt+拖)">极点 P</button>
        <button type="button" class="cog-mini-btn" id="cog-btn-reset-hol" title="重置双路径对比">重置</button>
      </div>
    `;
    stage.appendChild(hud);

    this.dom.cognitiveHud = hud;
    this.dom.cogFocusBadge = hud.querySelector("#cog-focus-badge");
    this.dom.cogObsLabel = hud.querySelector("#cog-obs-label");
    this.dom.cogObsVal = hud.querySelector("#cog-obs-val");
    this.dom.cogObsFill = hud.querySelector("#cog-obs-fill");
    this.dom.cogPoleVal = hud.querySelector("#cog-pole-val");
    this.dom.cogHolVecA = hud.querySelector("#cog-hol-vec-a");
    this.dom.cogHolVecB = hud.querySelector("#cog-hol-vec-b");
    this.dom.cogHolArc = hud.querySelector("#cog-hol-arc");
    this.dom.cogHolA = hud.querySelector("#cog-hol-a");
    this.dom.cogHolB = hud.querySelector("#cog-hol-b");
    this.dom.cogHolDelta = hud.querySelector("#cog-hol-delta");
    this.dom.cogBtnPole = hud.querySelector("#cog-btn-pole");

    hud.querySelector("#cog-btn-rec-a")?.addEventListener("click", () => {
      this.engine?.recordHolonomyPath?.("A");
      this._syncCognitiveHud(true);
    });
    hud.querySelector("#cog-btn-rec-b")?.addEventListener("click", () => {
      this.engine?.recordHolonomyPath?.("B");
      this._syncCognitiveHud(true);
    });
    this.dom.cogBtnPole?.addEventListener("click", () => {
      const nextMode = !this.engine?._cognitiveState?.poleDragMode;
      this.engine?.setPoleDragMode?.(nextMode);
      this._syncCognitiveHud(true);
    });
    hud.querySelector("#cog-btn-reset-hol")?.addEventListener("click", () => {
      this.engine?.resetHolonomyComparison?.();
      this._syncCognitiveHud(true);
    });
  }

  _handleObservationFailureTransition(obsFailure) {
    if (!this.state.augurViewEnabled) {
      this.setAugurView(true);
      this.showToast("观测失谐达到阈值，已平滑切入高维无滤镜观测", "info");
    }
  }

  _syncCognitiveHud(forceShow = false) {
    if (!this.dom.cognitiveHud || !this.engine?.getCognitiveState) return;
    if (this.state.minimalHud) {
      this.dom.cognitiveHud.classList.add("hidden");
      return;
    }
    const st = this.engine.getCognitiveState();
    const unfW = this.engine._backdropInstance?.getUnfilteredWeight?.() || 0;
    const memEnergy = st.opticalMemory?.memoryEnergy || 0;
    const hasHol = Boolean(st.holonomy?.pathA || st.holonomy?.pathB);
    const shouldShow =
      forceShow ||
      this.state.augurViewEnabled ||
      unfW > 0.18 ||
      st.obsFailure >= 0.08 ||
      memEnergy > 0.08 ||
      st.poleDragMode ||
      hasHol;

    this.dom.cognitiveHud.classList.toggle("hidden", !shouldShow);
    if (!shouldShow) return;

    const layerNames = ["中央行星", "石质巨星", "星间空隙", "光弦交汇"];
    if (this.dom.cogFocusBadge) {
      this.dom.cogFocusBadge.textContent = layerNames[st.focusLayer] || "中央行星";
    }

    const showInversion = st.poleDragMode && memEnergy < 0.05 && st.obsFailure < 0.05;
    const activeMetric = showInversion ? (st.inversionFactor || 0) : (memEnergy > st.obsFailure ? memEnergy : st.obsFailure);
    if (this.dom.cogObsLabel) {
      this.dom.cogObsLabel.textContent = showInversion ? "空间反演度" : (memEnergy > st.obsFailure ? "光学记忆收束" : "观测失谐");
    }
    if (this.dom.cogObsVal) {
      this.dom.cogObsVal.textContent = `${Math.round(activeMetric * 100)}%`;
    }
    if (this.dom.cogObsFill) {
      this.dom.cogObsFill.style.width = `${Math.round(activeMetric * 100)}%`;
    }

    if (this.dom.cogPoleVal && Array.isArray(st.projectionPole)) {
      this.dom.cogPoleVal.textContent = `(${Number(st.projectionPole[0]).toFixed(1)}, ${Number(st.projectionPole[2]).toFixed(1)})`;
    }
    if (this.dom.cogBtnPole) {
      this.dom.cogBtnPole.classList.toggle("active", Boolean(st.poleDragMode));
    }

    const a = st.holonomy?.pathA;
    const b = st.holonomy?.pathB;
    const radA = a ? a.phaseRad : 0;
    const radB = b ? b.phaseRad : 0;
    const r = 18;
    if (this.dom.cogHolVecA) {
      this.dom.cogHolVecA.setAttribute("x2", (Math.cos(radA) * r).toFixed(2));
      this.dom.cogHolVecA.setAttribute("y2", (Math.sin(radA) * r).toFixed(2));
    }
    if (this.dom.cogHolVecB) {
      this.dom.cogHolVecB.setAttribute("x2", (Math.cos(radB) * r).toFixed(2));
      this.dom.cogHolVecB.setAttribute("y2", (Math.sin(radB) * r).toFixed(2));
    }
    if (this.dom.cogHolArc) {
      if (a && b && Math.abs(radB - radA) > 0.02) {
        const x1 = Math.cos(radA) * 14;
        const y1 = Math.sin(radA) * 14;
        const x2 = Math.cos(radB) * 14;
        const y2 = Math.sin(radB) * 14;
        const diff = ((radB - radA) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        const largeArc = diff > Math.PI ? 1 : 0;
        this.dom.cogHolArc.setAttribute("d", `M 0 0 L ${x1.toFixed(2)} ${y1.toFixed(2)} A 14 14 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`);
      } else {
        this.dom.cogHolArc.setAttribute("d", "");
      }
    }
    if (this.dom.cogHolA) this.dom.cogHolA.textContent = a ? `${a.phaseDeg.toFixed(1)}°` : "—";
    if (this.dom.cogHolB) this.dom.cogHolB.textContent = b ? `${b.phaseDeg.toFixed(1)}°` : "—";
    if (this.dom.cogHolDelta) {
      this.dom.cogHolDelta.textContent = (a && b) ? `${st.holonomy.deltaDeg.toFixed(1)}°` : "—";
    }
  }

  showToast(message, kind = "info") {
    if (!this.dom.toast) return;
    this.dom.toast.textContent = message;
    this.dom.toast.className = `viewport-toast ${kind === "error" ? "toast-error" : kind === "success" ? "toast-success" : ""}`;
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.dom.toast.classList.add("hidden");
    }, 3400);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  window.__worldSandboxApp = new WorldSandboxApp();
});
