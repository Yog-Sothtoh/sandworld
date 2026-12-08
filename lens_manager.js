/**
 * WorldSandbox V3 — Orthogonal Three-Lens Manager (Zone A)
 * Renders Containment, Multiverse, and Slice lenses + Fractal Unfold + Diff Trajectories.
 * Pure API-driven, ZERO domain/IP/provider hardcoding.
 */

import * as THREE from "three";
import { t } from "./i18n.js";
import { disposeObject3D } from "./scene_engine.js";

const STRATUM_STEP = 3.2;

function hasCapability(node, capType) {
  return Array.isArray(node.capabilities) && node.capabilities.some((c) => c.capability_type === capType);
}

function getCapability(node, capType) {
  if (!Array.isArray(node.capabilities)) return null;
  return node.capabilities.find((c) => c.capability_type === capType) || null;
}

function resolveCartographicVisualMode(node, vb = null) {
  const rawStyle = String(
    node?.observed_form?.visual_override?.style ||
      node?.visual?.style ||
      node?.visual_binding?.style ||
      vb?.state_params?.style ||
      node?.attrs?.visual_style ||
      node?.attrs?.style ||
      ""
  )
    .trim()
    .toLowerCase();

  if (rawStyle === "region_label" || node?.attrs?.map_label_only === true) {
    return "region_label";
  }
  if (rawStyle === "city_major") {
    return "city_major";
  }
  if (rawStyle === "city_minor") {
    return "city_minor";
  }
  if (
    rawStyle === "landmark_anchor" ||
    rawStyle === "cartographic_pin" ||
    node?.attrs?.hide_placeholder_mesh === true
  ) {
    return rawStyle === "cartographic_pin" ? "cartographic_pin" : "landmark_anchor";
  }
  return null;
}

function safeVec3(arr) {
  if (!Array.isArray(arr) || arr.length < 2) return new THREE.Vector3(0, 0, 0);
  return new THREE.Vector3(Number(arr[0]) || 0, Number(arr[1]) || 0, Number(arr[2]) || 0);
}

function createCurvedTube(points, radius, colorHex, opacity = 0.85) {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, 28, radius, 8, false);
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: colorHex,
    emissiveIntensity: 0.25,
    roughness: 0.4,
    metalness: 0.1,
    transparent: opacity < 0.99,
    opacity,
  });
  return { mesh: new THREE.Mesh(geo, mat), curve, material: mat };
}

function createCelestialSpline(points, colorHex, opacity = 0.52, { dashed = false, glowBead = false } = {}) {
  const curve = new THREE.CatmullRomCurve3(points);
  const sampled = curve.getPoints(44);
  const geo = new THREE.BufferGeometry().setFromPoints(sampled);
  const mat = dashed
    ? new THREE.LineDashedMaterial({
        color: colorHex,
        dashSize: 0.26,
        gapSize: 0.18,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    : new THREE.LineBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
  const line = new THREE.Line(geo, mat);
  if (dashed) line.computeLineDistances();

  const group = new THREE.Group();
  group.add(line);

  if (glowBead) {
    const endPt = curve.getPoint(0.86);
    const bead = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 10, 8),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: Math.min(0.9, opacity + 0.22),
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    bead.position.copy(endPt);
    group.add(bead);
  }
  return { group, line, curve, material: mat };
}

function createFresnelRimMesh(geo, color, intensity = 0.55) {
  const rimMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: color.clone() },
      uIntensity: { value: intensity },
    },
    vertexShader: `
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      void main() {
        float ndotv = clamp(abs(dot(normalize(vNormalDir), normalize(vViewDir))), 0.0, 1.0);
        float rim = pow(1.0 - ndotv, 2.6) * uIntensity;
        gl_FragColor = vec4(uColor, rim);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geo, rimMat);
  mesh.scale.setScalar(1.045);
  return mesh;
}

function hasExplicitCoords(node) {
  const c = node?.spatial_anchor?.coords;
  if (!Array.isArray(c) || c.length < 2) return false;
  const x = Number(c[0]) || 0;
  const y = Number(c[1]) || 0;
  const z = Number(c[2]) || 0;
  return Math.abs(x) > 0.001 || Math.abs(y) > 0.001 || Math.abs(z) > 0.001;
}

function createDashedCurve(points, colorHex, dashSize = 0.26, gapSize = 0.16, opacity = 0.88) {
  const curve = new THREE.CatmullRomCurve3(points);
  const sampled = curve.getPoints(36);
  const geo = new THREE.BufferGeometry().setFromPoints(sampled);
  const mat = new THREE.LineDashedMaterial({
    color: colorHex,
    dashSize,
    gapSize,
    transparent: opacity < 0.99,
    opacity,
  });
  const line = new THREE.Line(geo, mat);
  line.computeLineDistances();
  return { line, curve, material: mat };
}

function addArrowCone(parent, tipPos, dirVec, colorHex, scale = 0.24) {
  const coneGeo = new THREE.ConeGeometry(scale * 0.55, scale * 1.45, 10);
  const coneMat = new THREE.MeshBasicMaterial({ color: colorHex });
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.position.copy(tipPos);
  const dir = dirVec.clone().normalize();
  if (dir.lengthSq() > 0.0001) {
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  }
  parent.add(cone);
  return cone;
}

export class LensManager {
  constructor(engine, callbacks = {}) {
    this.engine = engine;
    this.callbacks = callbacks;
    this._prevNodePositions = new Map();
    this._lastLens = null;
    this._lastSandboxId = null;
    this._labelCoordBuckets = new Map();
    this._managedLabels = [];
    this._labelLodAccum = 0;

    // In-situ dimensional overlay state (worldline extrusion + branch possibility shadows)
    this._worldlineOverlayGroup = null;
    this._worldlinePulseUpdaters = [];
    this._worldlineExtrusionEnabled = false;
    this._lastWorldlineSliceData = null;

    this._branchShadowGroup = null;
    this._branchShadowPulseUpdaters = [];
    this._branchShadowsEnabled = false;
    this._lastBranchShadowEntries = null;

    this._fractalOverlayGroup = null;
    this._unsubscribeTheme = this.engine.onThemeChange?.(() => {
      this._refreshInSituOverlaysForTheme();
    });
  }

  resetHistory() {
    this._prevNodePositions.clear();
  }

  _getZoneParent(zone) {
    if (zone === "conceptual") {
      return this.engine.conceptualGroup || this.engine.contentGroup;
    }
    if (zone === "unanchored") {
      return this.engine.unanchoredGroup || this.engine.contentGroup;
    }
    return this.engine.contentGroup;
  }

  _sampleSurfaceHeight(x, z) {
    const h = this.engine.getBackdropSurfaceHeight?.(x, z);
    return typeof h === "number" && Number.isFinite(h) ? h : null;
  }

  _isEnvelopesVisible() {
    return this.engine.isEnvelopesVisible?.() !== false;
  }

  _computeLabelStagger(pos) {
    const key = `${Math.round((pos.x || 0) * 1.2)},${Math.round((pos.z || 0) * 1.2)}`;
    const idx = this._labelCoordBuckets.get(key) || 0;
    this._labelCoordBuckets.set(key, idx + 1);
    if (idx === 0) return { dx: 0, dy: 0, dz: 0 };
    const angle = idx * 2.399963229728653; // golden-angle fan
    const radial = Math.min(0.85, 0.24 + idx * 0.14);
    return {
      dx: Math.cos(angle) * radial,
      dy: idx * 0.44,
      dz: Math.sin(angle) * radial,
    };
  }

  _registerManagedLabel(labelObj, meta) {
    if (!labelObj || !labelObj.element) return;
    this._managedLabels.push({
      obj: labelObj,
      element: labelObj.element,
      entityId: meta.entityId || null,
      nestDepth: Number(meta.nestDepth) || 0,
      labelTier: meta.labelTier || "standard",
      hasEvent: Boolean(meta.hasEvent),
      isGhost: Boolean(meta.isGhost),
      zone: meta.zone || "physical",
      cartographicMode: meta.cartographicMode || null,
    });
  }

  _installLabelLodUpdater() {
    if (this._managedLabels.length === 0 || !this.engine.camera) return;
    this._labelLodAccum = 0.1;
    const tmpPos = new THREE.Vector3();
    this.engine.addPulseUpdater((dt) => {
      this._labelLodAccum += dt;
      if (this._labelLodAccum < 0.1) return;
      this._labelLodAccum = 0;

      const camPos = this.engine.camera?.position;
      if (!camPos) return;
      const selectedId = this.engine.selectedEntityId;
      const hoveredId = this.engine.hoveredEntityId;

      for (const item of this._managedLabels) {
        const el = item.element;
        if (!el || !item.obj) continue;
        if (el.classList.contains("is-lod-hidden")) continue;

        const isCityTier =
          item.cartographicMode === "city_major" || item.cartographicMode === "city_minor";
        const isPriority =
          (item.entityId && (item.entityId === selectedId || item.entityId === hoveredId)) ||
          item.hasEvent ||
          item.labelTier === "cosmic" ||
          (item.labelTier === "major" && !isCityTier);

        if (isPriority) {
          el.style.opacity = "1";
          el.style.pointerEvents = "auto";
          continue;
        }

        item.obj.getWorldPosition(tmpPos);
        const dist = camPos.distanceTo(tmpPos);
        const depthPenalty = Math.max(0, item.nestDepth) * 6.5;
        const effDist = dist + depthPenalty;

        let alpha = 0.94;
        let pointerEvents = "";
        if (item.cartographicMode === "region_label") {
          alpha = dist < 6 ? 0.78 : 0.96;
          pointerEvents = "auto";
        } else if (
          item.cartographicMode === "landmark_anchor" ||
          item.cartographicMode === "cartographic_pin"
        ) {
          alpha = dist > 86 ? 0.84 : 0.98;
          pointerEvents = "auto";
        } else if (item.cartographicMode === "city_major") {
          if (dist < 44) {
            alpha = dist < 38 ? 0.95 : Number((0.78 + ((44 - dist) / 6) * 0.17).toFixed(3));
            pointerEvents = "auto";
          } else if (dist < 56) {
            alpha = Number((((56 - dist) / 12) * 0.78).toFixed(3));
            pointerEvents = alpha > 0.18 ? "auto" : "none";
          } else {
            alpha = 0;
            pointerEvents = "none";
          }
        } else if (item.cartographicMode === "city_minor") {
          if (dist >= 25) {
            alpha = 0;
            pointerEvents = "none";
          } else if (dist > 18) {
            alpha = Number((((25 - dist) / 7) * 0.92).toFixed(3));
            pointerEvents = alpha > 0.18 ? "auto" : "none";
          } else {
            alpha = 0.92;
            pointerEvents = "auto";
          }
        } else if (item.labelTier === "minor" || item.nestDepth >= 2) {
          if (effDist > 42) alpha = 0.22;
          else if (effDist > 26) alpha = 0.48;
          else if (effDist > 16) alpha = 0.72;
        } else if (item.isGhost) {
          alpha = effDist > 36 ? 0.36 : 0.72;
        } else {
          if (effDist > 68) alpha = 0.42;
          else if (effDist > 44) alpha = 0.68;
        }
        el.style.opacity = String(alpha);
        el.style.pointerEvents = pointerEvents;
      }
    });
  }

  /* ==========================================================================
   * LENS 1: CONTAINMENT LENS (/view/scene)
   * ========================================================================== */

  async renderContainment(sceneData, { diffData = null, showTrajectories = false, fitCamera = false } = {}) {
    if (!sceneData) return;

    const sandboxChanged = this._lastSandboxId !== sceneData.sandbox_id;
    const lensChanged = this._lastLens !== "containment";
    this._lastSandboxId = sceneData.sandbox_id;
    this._lastLens = "containment";

    if (sandboxChanged) {
      this._prevNodePositions.clear();
    }

    this.engine.setViewContext({ lens: "containment", rootId: sceneData.query?.root_id || null });

    // Sync generic Backdrop SPI first (make sure scene nodes are available to backdrop!)
    const nodes = Array.isArray(sceneData.nodes) ? sceneData.nodes : [];
    this.engine.setSceneNodes(nodes);
    const activeBackdropSpec = sceneData.backdrop_spec || sceneData.backdrop || null;
    await this.engine.setBackdrop(activeBackdropSpec);

    // Preserve active entity plugin instances if staying in same sandbox & lens (smooth fracture scrubbing!)
    const preservePlugins = !sandboxChanged && !lensChanged;
    const keepWorldlines = preservePlugins && this._worldlineExtrusionEnabled && this._lastWorldlineSliceData;
    const savedWorldlineData = keepWorldlines ? this._lastWorldlineSliceData : null;
    const keepBranchShadows = preservePlugins && this._branchShadowsEnabled && this._lastBranchShadowEntries;
    const savedBranchShadowData = keepBranchShadows ? this._lastBranchShadowEntries : null;

    this._disposeWorldlineOverlay();
    this._disposeBranchShadowOverlay();
    this._disposeFractalOverlay();
    if (sandboxChanged) {
      this._worldlineExtrusionEnabled = false;
      this._lastWorldlineSliceData = null;
      this._branchShadowsEnabled = false;
      this._lastBranchShadowEntries = null;
    }

    this.engine.clearContent({ preservePlugins });
    this.engine.clearOverlay();
    this._labelCoordBuckets.clear();
    this._managedLabels = [];

    const layout = this._computeContainmentLayout(sceneData);
    const activeIds = new Set(layout.placements.keys());
    if (layout.suppressedRootId) {
      activeIds.delete(layout.suppressedRootId);
    }
    if (preservePlugins) {
      this.engine.pruneUnusedEntityPlugins(activeIds);
    }
    const pal = this.engine.getThemePalette();

    // Architectural reference ground plane (hidden ONLY when the active backdrop provides its own ground surface)
    if (!this.engine.hasBackdropGroundSurface?.()) {
      this._buildPhysicalGroundPlate(layout.physicalBounds, pal);
    }

    // Zone 2: Subtle Ethereal Halo ONLY for *unanchored* conceptual entities (never trap anchored ones!)
    if (layout.floatingConceptualNodes.length > 0) {
      this._buildEtherealHalo(
        layout.conceptualCenter,
        layout.conceptualRadius,
        t("scene.conceptualZone"),
        0x7f63ba
      );
    }

    // Zone 3: Side Unanchored Parking Dock (only when unanchored nodes exist)
    if (layout.unanchoredNodes.length > 0) {
      this._buildZonePlate(
        layout.unanchoredCenter,
        layout.unanchoredSize,
        t("scene.unanchoredDock"),
        0xb26e22,
        true
      );
    }

    // Build all active visible nodes (excluding inner-frame isolated descendants and suppressed root hull)
    const activeRootId = sceneData.query?.root_id || null;
    const pluginPromises = [];
    for (const node of nodes) {
      const placement = layout.placements.get(node.id);
      if (!placement) continue;
      if (node.id === layout.suppressedRootId) continue;
      pluginPromises.push(this._buildEntityNode(node, placement, layout.placements, activeRootId));
    }
    await Promise.all(pluginPromises);

    // Render WorldRevision Ghost Nodes (22% lavender translucency + dashed diff link)
    const ghostNodes = Array.isArray(sceneData.ghost_nodes) ? sceneData.ghost_nodes : [];
    if (ghostNodes.length > 0) {
      this._renderGhostNodes(ghostNodes, layout.placements);
    }

    // Render Residual Scars (golden pulsing aura + cross-revision dashed arcs)
    const activeScars = Array.isArray(sceneData.active_scars) ? sceneData.active_scars : [];
    if (activeScars.length > 0) {
      this._renderResidualScars(activeScars, layout.placements);
    }

    // Render Containment Edges (skip edges attached to suppressed inner-frame backdrop root)
    const cEdges = Array.isArray(sceneData.containment_edges) ? sceneData.containment_edges : [];
    this._renderContainmentEdges(cEdges, layout.placements, layout.suppressedRootId);

    // Render Active Relations (semantic styles by status/projection)
    const rels = Array.isArray(sceneData.active_relations) ? sceneData.active_relations : [];
    this._renderActiveRelations(rels, layout.placements);

    // Render Cycle Links (non-well-founded containment loops)
    const cycles = Array.isArray(sceneData.cycle_links) ? sceneData.cycle_links : [];
    this._renderCycleLinks(cycles, layout.placements);

    // Render Distributed Faction Territory Footprints
    const footprints = Array.isArray(sceneData.distributed_footprints) ? sceneData.distributed_footprints : [];
    this._renderDistributedFootprints(footprints, layout.placements);

    // Render Active Multi-Entity Hyperedges (translucent star hub + energy spokes)
    const hyperedges = Array.isArray(sceneData.active_hyperedges) ? sceneData.active_hyperedges : [];
    if (hyperedges.length > 0) {
      this._renderHyperedges(hyperedges, layout.placements);
    }

    // Render Omnipresent Synchronization Filaments
    if (sceneData.omnipresent_sync) {
      this._renderOmnipresentSync(sceneData.omnipresent_sync, layout.placements);
    }

    // Render Coupled Spacetime Travel Arcs (Δt / temporal shift deltas)
    this._renderCoupledTravelDeltas(diffData, sceneData, layout.placements);

    // Render Diff Transitions (SLIDE / JUMP / ENTER / EXIT / MORPH) & Historical Trajectories
    this._applyTemporalTransitions(diffData, layout.placements);
    if (showTrajectories && diffData && Array.isArray(diffData.trajectories)) {
      this._renderTrajectories(diffData.trajectories);
    }

    // Install lightweight depth & camera-distance label LOD opacity updater
    this._installLabelLodUpdater();

    // Snapshot positions for next scrub
    this._prevNodePositions.clear();
    for (const [id, pl] of layout.placements.entries()) {
      this._prevNodePositions.set(id, pl.pos.clone());
    }

    if (typeof this.engine.setStratumPeel === "function") {
      this.engine.setStratumPeel(this.engine.stratumPeel ?? (this.engine.xrayEnabled ? 1.0 : 0.0));
    } else {
      this.engine.setXRay(this.engine.xrayEnabled);
    }
    this.engine.setSelectedEntity(this.engine.selectedEntityId);

    if (keepWorldlines) {
      this.setWorldlineExtrusion(true, savedWorldlineData);
    }
    if (keepBranchShadows) {
      this.setBranchShadows(true, savedBranchShadowData);
    }

    if (fitCamera || sandboxChanged || lensChanged) {
      this.engine.fitCameraToContent(sandboxChanged);
    }
    this.engine.refreshLabelsNow();
  }

  _computeContainmentLayout(sceneData) {
    const nodes = Array.isArray(sceneData.nodes) ? sceneData.nodes : [];
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const activeRootId = sceneData.query?.root_id || null;
    const hasBackdrop = this.engine.hasActiveBackdrop();

    // Dedicated Inner-Frame Isolation: containers declaring attrs.backdrop_spec own a private coordinate frame
    const parentOf = new Map();
    for (const n of nodes) {
      if (n.parent_id && n.parent_id !== n.id) {
        parentOf.set(n.id, n.parent_id);
      }
    }
    for (const ce of Array.isArray(sceneData.containment_edges) ? sceneData.containment_edges : []) {
      if (!ce.is_cycle && ce.parent && ce.child && ce.parent !== ce.child && !parentOf.has(ce.child)) {
        parentOf.set(ce.child, ce.parent);
      }
    }

    const innerFrameContainers = new Set();
    for (const n of nodes) {
      const bspec = n.attrs?.backdrop_spec;
      if (bspec && typeof bspec === "object" && bspec.renderer_url) {
        innerFrameContainers.add(n.id);
      }
    }

    const isInsideSubtree = (nodeId, ancestorId) => {
      if (!nodeId || !ancestorId) return false;
      let cur = nodeId;
      const seen = new Set();
      while (cur && !seen.has(cur)) {
        if (cur === ancestorId) return true;
        seen.add(cur);
        cur = parentOf.get(cur) || null;
      }
      return false;
    };

    const findStrictInnerFrameAncestor = (nodeId) => {
      let cur = parentOf.get(nodeId) || null;
      const seen = new Set([nodeId]);
      while (cur && !seen.has(cur)) {
        if (innerFrameContainers.has(cur)) return cur;
        seen.add(cur);
        cur = parentOf.get(cur) || null;
      }
      return null;
    };

    const suppressedRootId =
      activeRootId && innerFrameContainers.has(activeRootId) ? activeRootId : null;

    const conceptualSet = new Set(sceneData.zones?.conceptual_ids || []);
    const unanchoredSet = new Set(sceneData.zones?.unanchored_ids || []);

    const physicalNodes = [];
    const anchoredConceptualNodes = [];
    const floatingConceptualNodes = [];
    const unanchoredNodes = [];

    for (const n of nodes) {
      if (n.outside_root) continue;

      // Hide descendants of any dedicated inner-frame container P whenever activeRootId is outside P's subtree
      const innerAnc = findStrictInnerFrameAncestor(n.id);
      if (innerAnc && (!activeRootId || !isInsideSubtree(activeRootId, innerAnc))) {
        continue;
      }

      if (unanchoredSet.has(n.id) || n.zone === "unanchored") {
        unanchoredNodes.push(n);
      } else if (conceptualSet.has(n.id) || n.zone === "conceptual") {
        const hasAnchorCoords =
          Array.isArray(n.spatial_anchor?.coords) &&
          n.spatial_anchor.coords.length >= 2 &&
          (hasExplicitCoords(n) ||
            (hasBackdrop && n.spatial_anchor?.precision !== "unknown") ||
            n.attrs?.explicit_origin === true);
        if (hasAnchorCoords) {
          anchoredConceptualNodes.push(n);
        } else {
          floatingConceptualNodes.push(n);
        }
      } else {
        physicalNodes.push(n);
      }
    }

    const placements = new Map();

    // Track cycle-participating nodes so auto-envelopes never wrap cyclic containers
    const cycleNodeIds = new Set();
    for (const cyc of Array.isArray(sceneData.cycle_links) ? sceneData.cycle_links : []) {
      if (cyc.source) cycleNodeIds.add(cyc.source);
      if (cyc.target) cycleNodeIds.add(cyc.target);
    }
    for (const ce of Array.isArray(sceneData.containment_edges) ? sceneData.containment_edges : []) {
      if (ce.is_cycle) {
        if (ce.parent) cycleNodeIds.add(ce.parent);
        if (ce.child) cycleNodeIds.add(ce.child);
      }
    }

    // Detect if physical or anchored-conceptual nodes have explicit distinct non-zero spatial coordinates
    const hasExplicitSpread = (() => {
      const seen = new Set();
      let nonZero = 0;
      for (const n of [...physicalNodes, ...anchoredConceptualNodes]) {
        const c = n.spatial_anchor?.coords;
        if (Array.isArray(c) && c.length >= 2) {
          const x = Number(c[0]) || 0;
          const y = Number(c[1]) || 0;
          const z = Number(c[2]) || 0;
          if (Math.abs(x) > 0.01 || Math.abs(y) > 0.01 || Math.abs(z) > 0.01) nonZero++;
          seen.add(`${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`);
        }
      }
      return nonZero > 0 && seen.size > 1;
    })();

    // Helper: compute cycle-safe tree layout for a zone
    const layoutZoneNodes = (zoneNodes, origin, { respectCoords = true, baseRadius = 1.6 } = {}) => {
      const zoneIds = new Set(zoneNodes.map((n) => n.id));
      const childrenMap = new Map();
      const roots = [];

      for (const n of zoneNodes) {
        childrenMap.set(n.id, []);
      }
      for (const n of zoneNodes) {
        if (n.parent_id && zoneIds.has(n.parent_id) && n.parent_id !== n.id) {
          childrenMap.get(n.parent_id).push(n);
        } else {
          roots.push(n);
        }
      }
      // Catch pure-cycle disconnected components so every node is placed
      const reached = new Set();
      const mark = (id) => {
        if (reached.has(id)) return;
        reached.add(id);
        for (const ch of childrenMap.get(id) || []) mark(ch.id);
      };
      for (const r of roots) mark(r.id);
      for (const n of zoneNodes) {
        if (!reached.has(n.id)) {
          roots.push(n);
          mark(n.id);
        }
      }

      // Post-order box sizing so containers nicely wrap children
      const sizeMap = new Map();
      const visiting = new Set();
      const calcSize = (node) => {
        if (sizeMap.has(node.id)) return sizeMap.get(node.id);
        if (visiting.has(node.id)) return new THREE.Vector3(1.6, 1.2, 1.6);
        visiting.add(node.id);

        const vb = this.engine.resolveEffectiveVisual(node);
        const sc = vb.scale || [1, 1, 1];
        const isContainer = hasCapability(node, "Container");
        const ch = (childrenMap.get(node.id) || []).filter((c) => !visiting.has(c.id));

        let sx = Math.max(0.75, (Number(sc[0]) || 1) * (isContainer ? 2.4 : 0.9));
        let sy = Math.max(0.55, (Number(sc[1]) || 1) * (isContainer ? 1.8 : 0.9));
        let sz = Math.max(0.75, (Number(sc[2]) || 1) * (isContainer ? 2.4 : 0.9));

        if (isContainer && ch.length > 0 && !respectCoords) {
          const childSizes = ch.map((c) => calcSize(c));
          const cols = Math.ceil(Math.sqrt(ch.length));
          const rows = Math.ceil(ch.length / cols);
          let maxW = 1.0;
          let maxD = 1.0;
          let maxH = 0.9;
          for (const cs of childSizes) {
            maxW = Math.max(maxW, cs.x);
            maxD = Math.max(maxD, cs.z);
            maxH = Math.max(maxH, cs.y);
          }
          sx = Math.max(sx, cols * (maxW + 0.8) + 1.0);
          sz = Math.max(sz, rows * (maxD + 0.8) + 1.0);
          sy = Math.max(sy, maxH + 1.0);
        } else {
          for (const c of ch) calcSize(c);
        }

        visiting.delete(node.id);
        const res = new THREE.Vector3(sx, sy, sz);
        sizeMap.set(node.id, res);
        return res;
      };

      for (const r of roots) calcSize(r);

      // Place roots and recurse
      const placed = new Set();
      const placeSubtree = (node, fallbackPos) => {
        if (placed.has(node.id)) return;
        placed.add(node.id);

        const size = sizeMap.get(node.id) || new THREE.Vector3(1.2, 1.0, 1.2);
        const stratum = Number(node.spatial_anchor?.stratum) || 0;
        const rawCoords = node.spatial_anchor?.coords;
        const hasNonZero =
          Array.isArray(rawCoords) &&
          rawCoords.length >= 2 &&
          (Math.abs(Number(rawCoords[0]) || 0) > 0.001 ||
            Math.abs(Number(rawCoords[1]) || 0) > 0.001 ||
            Math.abs(Number(rawCoords[2]) || 0) > 0.001);

        const zoneName = node.zone || "physical";
        let pos;
        let explicitY = 0;
        if (respectCoords && hasExplicitSpread && (hasNonZero || !node.parent_id || hasBackdrop)) {
          const rx = Number(rawCoords?.[0]) || 0;
          const ry = Number(rawCoords?.[1]) || 0;
          const rz = Number(rawCoords?.[2]) || 0;
          explicitY = ry;
          const yCoord =
            hasBackdrop || Math.abs(ry) > 0.05
              ? ry + (Math.abs(ry) <= 0.05 ? stratum * STRATUM_STEP : 0)
              : stratum * STRATUM_STEP + (stratum >= 0 ? size.y * 0.5 : -size.y * 0.5);
          pos = new THREE.Vector3(origin.x + rx, origin.y + yCoord, origin.z + rz);
        } else {
          pos = fallbackPos.clone();
          if (stratum !== 0) {
            pos.y = origin.y + stratum * STRATUM_STEP;
          }
        }

        // Snap physical ground-stratum entities cleanly onto backdrop terrain surface when available.
        // CRITICAL: On spherical planetary backdrops, never apply planar Y-snapping (surfaceY + explicitY)!
        const isPlanetaryNode = Boolean(
          node.attrs?.spherical_coords ||
          (this.engine?._isPlanetaryCdlodActive?.() && pos.length() > 4.0)
        );
        if (isPlanetaryNode) {
          const sc = node.attrs?.spherical_coords;
          const bInst = this.engine?._backdropInstance;
          if (sc && Number.isFinite(Number(sc.lat_deg)) && Number.isFinite(Number(sc.lon_deg)) && typeof bInst?.getSurfacePointAtLatLon === "function") {
            const pt = bInst.getSurfacePointAtLatLon(Number(sc.lat_deg), Number(sc.lon_deg));
            if (pt && pt.position && pt.normal) {
              const lift = Number.isFinite(Number(node.attrs?.altitude)) ? Math.min(Math.max(Number(node.attrs.altitude), 0.004), 0.04) : 0.012;
              pos.copy(pt.position).addScaledVector(pt.normal, lift);
            }
          }
        } else if (zoneName === "physical" && stratum === 0) {
          const surfaceY = this._sampleSurfaceHeight(pos.x, pos.z);
          if (surfaceY !== null) {
            if (Math.abs(explicitY) <= 0.05) {
              pos.y = surfaceY + size.y * 0.5 + 0.02;
            } else {
              pos.y = surfaceY + explicitY;
            }
          }
        }

        placements.set(node.id, {
          pos,
          size,
          stratum,
          isContainer: hasCapability(node, "Container"),
          zone: zoneName,
          hasEnclosedChildren: false,
          visibleChildCount: 0,
          nestLevel: 0,
          depth: Math.max(0, Number(node.depth) || 0),
        });

        // Arrange children
        const ch = (childrenMap.get(node.id) || []).filter((c) => !placed.has(c.id));
        if (ch.length === 0) return;

        const cols = Math.ceil(Math.sqrt(ch.length));
        const rows = Math.ceil(ch.length / cols);
        const cellW = Math.max(1.4, (size.x - 0.8) / Math.max(cols, 1));
        const cellD = Math.max(1.4, (size.z - 0.8) / Math.max(rows, 1));

        ch.forEach((child, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const ox = (col - (cols - 1) / 2) * cellW;
          const oz = (row - (rows - 1) / 2) * cellD;
          const childSize = sizeMap.get(child.id) || new THREE.Vector3(0.9, 0.9, 0.9);
          const childFallback = new THREE.Vector3(
            pos.x + ox,
            pos.y - size.y * 0.5 + childSize.y * 0.5 + 0.14,
            pos.z + oz
          );
          placeSubtree(child, childFallback);
        });
      };

      const rCols = Math.max(1, Math.ceil(Math.sqrt(roots.length)));
      const rRows = Math.max(1, Math.ceil(roots.length / rCols));
      let stepX = baseRadius * 2.2;
      let stepZ = baseRadius * 2.2;
      for (const r of roots) {
        const s = sizeMap.get(r.id);
        if (s) {
          stepX = Math.max(stepX, s.x + 1.8);
          stepZ = Math.max(stepZ, s.z + 1.8);
        }
      }

      roots.forEach((r, idx) => {
        const col = idx % rCols;
        const row = Math.floor(idx / rCols);
        const s = sizeMap.get(r.id) || new THREE.Vector3(1.5, 1.2, 1.5);
        const fx = origin.x + (col - (rCols - 1) / 2) * stepX;
        const fz = origin.z + (row - (rRows - 1) / 2) * stepZ;
        const fy = origin.y + s.y * 0.5;
        placeSubtree(r, new THREE.Vector3(fx, fy, fz));
      });

      // Bottom-up (post-order) THREE.Box3 auto-envelope for nested physical Containers
      // Runs EVEN when explicit coordinates are spread so nested rooms/actors sit cleanly inside glass hulls
      const enveloped = new Set();
      const computeEnvelope = (node) => {
        if (enveloped.has(node.id)) {
          return placements.get(node.id)?.nestLevel || 0;
        }
        enveloped.add(node.id);

        const directChildren = (childrenMap.get(node.id) || []).filter((c) => placements.has(c.id));
        let maxChildLevel = 0;
        for (const ch of directChildren) {
          maxChildLevel = Math.max(maxChildLevel, computeEnvelope(ch));
        }

        const pl = placements.get(node.id);
        if (!pl) return 0;

        const containerCap = getCapability(node, "Container");
        const isNegativeVoid = containerCap?.config?.polarity === "negative_void";
        const isDedicatedFrame = innerFrameContainers.has(node.id);
        const inCycle = cycleNodeIds.has(node.id);
        const envelopesVisible = this._isEnvelopesVisible();
        const isCartographicNode = resolveCartographicVisualMode(node) !== null;

        if (
          envelopesVisible &&
          pl.isContainer &&
          directChildren.length > 0 &&
          !isNegativeVoid &&
          !isDedicatedFrame &&
          !inCycle &&
          !isCartographicNode
        ) {
          const childBox = new THREE.Box3();
          for (const ch of directChildren) {
            const cpl = placements.get(ch.id);
            if (!cpl) continue;
            const half = cpl.size.clone().multiplyScalar(0.5);
            childBox.expandByPoint(cpl.pos.clone().add(half));
            childBox.expandByPoint(cpl.pos.clone().sub(half));
          }

          if (!childBox.isEmpty()) {
            const childSpan = new THREE.Vector3();
            childBox.getSize(childSpan);
            if (childSpan.x <= 80 && childSpan.y <= 48 && childSpan.z <= 80) {
              const nestLevel = maxChildLevel + 1;
              const depthFactor = Math.max(0, Number(node.depth) || 0);
              const padXZ = 0.65 + 0.42 * Math.min(4, Math.max(nestLevel - 1, depthFactor));
              const padY = 0.42 + 0.24 * Math.min(4, nestLevel - 1);

              const envW = Math.max(pl.size.x, childSpan.x + padXZ * 2);
              const envD = Math.max(pl.size.z, childSpan.z + padXZ * 2);
              const envH = Math.max(pl.size.y, childSpan.y + padY * 2);

              const envCenter = new THREE.Vector3();
              childBox.getCenter(envCenter);
              // Ground floor plate flush right underneath enclosed children (skip planar recenter on spherical planet)
              if (!this.engine?._isPlanetaryCdlodActive?.()) {
                let floorY = childBox.min.y - 0.14;
                if (pl.zone === "physical" && pl.stratum === 0) {
                  const surfY = this._sampleSurfaceHeight(envCenter.x, envCenter.z);
                  if (surfY !== null) {
                    floorY = Math.min(floorY, surfY + 0.01);
                  }
                }
                envCenter.y = floorY + envH * 0.5;
                pl.pos.copy(envCenter);
              }
              pl.size.set(envW, envH, envD);
              pl.hasEnclosedChildren = true;
              pl.visibleChildCount = directChildren.length;
              pl.nestLevel = nestLevel;
              return nestLevel;
            }
          }
        }

        pl.visibleChildCount = directChildren.length;
        return maxChildLevel;
      };

      for (const r of roots) computeEnvelope(r);
    };

    // 1. Place physical zone
    layoutZoneNodes(physicalNodes, new THREE.Vector3(0, 0, 0), {
      respectCoords: hasExplicitSpread,
      baseRadius: 1.8,
    });

    // 1b. Place explicitly anchored conceptual entities directly at their exact 3D coordinates!
    for (const n of anchoredConceptualNodes) {
      const vb = this.engine.resolveEffectiveVisual(n);
      const sc = vb.scale || [1, 1, 1];
      const isContainer = hasCapability(n, "Container");
      const size = new THREE.Vector3(
        Math.max(0.75, (Number(sc[0]) || 1) * (isContainer ? 2.0 : 0.95)),
        Math.max(0.55, (Number(sc[1]) || 1) * (isContainer ? 1.6 : 0.95)),
        Math.max(0.75, (Number(sc[2]) || 1) * (isContainer ? 2.0 : 0.95))
      );
      const rawCoords = n.spatial_anchor?.coords || [0, 0, 0];
      const stratum = Number(n.spatial_anchor?.stratum) || 0;
      const rx = Number(rawCoords[0]) || 0;
      const ry = Number(rawCoords[1]) || 0;
      const rz = Number(rawCoords[2]) || 0;
      const yCoord = Math.abs(ry) > 0.05 ? ry : ry + stratum * STRATUM_STEP;
      placements.set(n.id, {
        pos: new THREE.Vector3(rx, yCoord, rz),
        size,
        stratum,
        isContainer,
        zone: "conceptual",
        hasEnclosedChildren: false,
        visibleChildCount: 0,
        nestLevel: 0,
      });
    }

    // Compute spatial bounds across physical + anchored conceptual nodes
    const physBounds = new THREE.Box3();
    for (const n of [...physicalNodes, ...anchoredConceptualNodes]) {
      const pl = placements.get(n.id);
      if (!pl) continue;
      const half = pl.size.clone().multiplyScalar(0.5);
      physBounds.expandByPoint(pl.pos.clone().add(half));
      physBounds.expandByPoint(pl.pos.clone().sub(half));
    }
    if (physBounds.isEmpty()) {
      physBounds.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5));
    }

    // 2. Place *unanchored* conceptual entities on an outer floating ethereal ring (NO central purple slab!)
    const physSpan = new THREE.Vector3();
    physBounds.getSize(physSpan);
    const conceptualCenter = new THREE.Vector3(
      (physBounds.min.x + physBounds.max.x) * 0.5,
      Math.max(physBounds.max.y + 4.6, 5.8),
      (physBounds.min.z + physBounds.max.z) * 0.5
    );
    const conceptualRadius = Math.max(
      4.5,
      Math.min(18, Math.max(physSpan.x, physSpan.z) * 0.42 + 2.8)
    );
    if (floatingConceptualNodes.length > 0) {
      const count = floatingConceptualNodes.length;
      const ringR = count === 1 ? 0 : Math.max(conceptualRadius * 0.72, count * 0.85);
      floatingConceptualNodes.forEach((n, idx) => {
        const vb = this.engine.resolveEffectiveVisual(n);
        const sc = vb.scale || [1, 1, 1];
        const isContainer = hasCapability(n, "Container");
        const size = new THREE.Vector3(
          Math.max(0.75, (Number(sc[0]) || 1) * (isContainer ? 1.8 : 0.9)),
          Math.max(0.55, (Number(sc[1]) || 1) * (isContainer ? 1.4 : 0.9)),
          Math.max(0.75, (Number(sc[2]) || 1) * (isContainer ? 1.8 : 0.9))
        );
        const ang = (idx / Math.max(1, count)) * Math.PI * 2;
        const px = conceptualCenter.x + Math.cos(ang) * ringR;
        const pz = conceptualCenter.z + Math.sin(ang) * ringR;
        const py = conceptualCenter.y + 0.55 + Math.sin(idx * 1.3) * 0.35;
        placements.set(n.id, {
          pos: new THREE.Vector3(px, py, pz),
          size,
          stratum: Number(n.spatial_anchor?.stratum) || 0,
          isContainer,
          zone: "conceptual",
          hasEnclosedChildren: false,
          visibleChildCount: 0,
          nestLevel: 0,
        });
      });
    }

    // 3. Place Unanchored Parking Dock on a neat floating tray to the right of physical bounds
    const unanchoredTrayY = Math.max(0.45, physBounds.min.y + 0.45);
    const unanchoredOrigin = new THREE.Vector3(
      physBounds.max.x + 6.8,
      unanchoredTrayY,
      (physBounds.min.z + physBounds.max.z) * 0.5
    );
    if (unanchoredNodes.length > 0) {
      layoutZoneNodes(unanchoredNodes, unanchoredOrigin, { respectCoords: false, baseRadius: 1.15 });
    }
    const uBounds = new THREE.Box3();
    for (const n of unanchoredNodes) {
      const pl = placements.get(n.id);
      if (!pl) continue;
      pl.zone = "unanchored";
      const half = pl.size.clone().multiplyScalar(0.5);
      uBounds.expandByPoint(pl.pos.clone().add(half));
      uBounds.expandByPoint(pl.pos.clone().sub(half));
    }
    const unanchoredSize = new THREE.Vector3();
    const unanchoredCenter = unanchoredOrigin.clone();
    if (!uBounds.isEmpty()) {
      uBounds.getSize(unanchoredSize);
      unanchoredSize.add(new THREE.Vector3(2.4, 0, 2.4));
      uBounds.getCenter(unanchoredCenter);
      unanchoredCenter.y = unanchoredTrayY - 0.08;
    } else {
      unanchoredSize.set(4.5, 0.2, 4.5);
      unanchoredCenter.y = unanchoredTrayY - 0.08;
    }

    return {
      placements,
      physicalNodes,
      anchoredConceptualNodes,
      floatingConceptualNodes,
      unanchoredNodes,
      physicalBounds: physBounds,
      conceptualCenter,
      conceptualRadius,
      unanchoredCenter,
      unanchoredSize,
      suppressedRootId,
      byId,
    };
  }

  _getMuseumInstrumentPalette() {
    const isDark = this.engine.theme === "dark";
    return {
      isDark,
      brass: isDark ? 0xc8a25e : 0x7e6034,
      brassLight: isDark ? 0xe0be7d : 0xa38049,
      brassDark: isDark ? 0x6f5730 : 0x4e3b1f,
      walnut: isDark ? 0x252d38 : 0x4d3a27,
      plateBase: isDark ? 0x161d26 : 0xefe8d8,
      plateAlt: isDark ? 0x1c2530 : 0xe4dac6,
      gridMajor: isDark ? 0x3b4858 : 0x9c896a,
      gridMinor: isDark ? 0x26313e : 0xc8bba3,
      ink: isDark ? 0xd9cfb9 : 0x3b2f21,
      crimson: isDark ? 0xd85c5c : 0xa63232,
      lanes: isDark
        ? [0x5a94a6, 0xc8a25e, 0x9c7bc4, 0x5da382, 0xc97b5d, 0xc96363]
        : [0x2f4858, 0x7e6034, 0x5a466e, 0x2e5b4d, 0x8c5630, 0x7a3838],
      ribbons: isDark
        ? [0xe0ad55, 0x67b89c, 0xb292e0, 0xd86c6c]
        : [0x9a6220, 0x286655, 0x634882, 0x9c3636],
    };
  }

  _buildBrassMaterial(colorHex, { roughness = 0.34, metalness = 0.74, opacity = 0.94 } = {}) {
    return new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness,
      metalness,
      transparent: opacity < 0.99,
      opacity,
    });
  }

  _buildPhysicalGroundPlate(bounds, pal) {
    const mp = this._getMuseumInstrumentPalette();
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    bounds.getSize(size);
    bounds.getCenter(center);

    const span = Math.max(size.x, size.z, 12) + 8;
    const half = span * 0.5;
    const group = new THREE.Group();
    group.position.set(center.x, -0.025, center.z);

    // Subtle matte archival drafting mat
    const matGeo = new THREE.BoxGeometry(span, 0.03, span);
    const matMesh = new THREE.Mesh(
      matGeo,
      new THREE.MeshStandardMaterial({
        color: mp.plateBase,
        roughness: 0.88,
        metalness: 0.02,
        transparent: true,
        opacity: mp.isDark ? 0.42 : 0.56,
        depthWrite: false,
      })
    );
    this.engine.registerStratumMaterial(matMesh.material, 0);
    group.add(matMesh);

    // Engraved major/minor drafting lines
    const divs = Math.min(36, Math.max(10, Math.round(span / 1.5)));
    const minorPts = [];
    const majorPts = [];
    for (let i = 0; i <= divs; i++) {
      const t = -half + (i / divs) * span;
      const target = i === 0 || i === divs || i % 4 === 0 ? majorPts : minorPts;
      target.push(new THREE.Vector3(t, 0.018, -half), new THREE.Vector3(t, 0.018, half));
      target.push(new THREE.Vector3(-half, 0.018, t), new THREE.Vector3(half, 0.018, t));
    }
    if (minorPts.length > 0) {
      const mMat = new THREE.LineBasicMaterial({ color: mp.gridMinor, transparent: true, opacity: 0.28, depthWrite: false });
      this.engine.registerStratumMaterial(mMat, 0);
      group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(minorPts), mMat));
    }
    if (majorPts.length > 0) {
      const majMat = new THREE.LineBasicMaterial({ color: mp.gridMajor, transparent: true, opacity: 0.46, depthWrite: false });
      this.engine.registerStratumMaterial(majMat, 0);
      group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(majorPts), majMat));
    }

    // Antique-bronze perimeter trim
    const rimEdge = new THREE.LineSegments(
      new THREE.EdgesGeometry(matGeo),
      new THREE.LineBasicMaterial({ color: mp.brass, transparent: true, opacity: 0.65, depthWrite: false })
    );
    this.engine.registerStratumMaterial(rimEdge.material, 0);
    group.add(rimEdge);

    this.engine.contentGroup.add(group);
  }

  _buildEtherealHalo(center, radius, title, accentHex) {
    const mp = this._getMuseumInstrumentPalette();
    const group = new THREE.Group();
    group.position.copy(center);

    const r = Math.max(3.6, radius || 5.0);
    const ringColor = mp.brass;

    // Engraved outer & inner concentric bronze astrolabe rings
    const outerRingGeo = new THREE.RingGeometry(r * 0.985, r * 1.0, 96);
    outerRingGeo.rotateX(-Math.PI / 2);
    group.add(
      new THREE.Mesh(
        outerRingGeo,
        new THREE.MeshBasicMaterial({
          color: ringColor,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.52,
          depthWrite: false,
        })
      )
    );

    const innerPts = [];
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      innerPts.push(new THREE.Vector3(Math.cos(a) * r * 0.92, 0.005, Math.sin(a) * r * 0.92));
    }
    const dashedInner = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(innerPts),
      new THREE.LineDashedMaterial({
        color: accentHex || ringColor,
        dashSize: 0.34,
        gapSize: 0.24,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      })
    );
    dashedInner.computeLineDistances();
    group.add(dashedInner);

    // 36 graduated astrolabe degree ticks
    const tickPts = [];
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const isCardinal = i % 9 === 0;
      const r0 = r * (isCardinal ? 0.91 : 0.955);
      const r1 = r * (isCardinal ? 1.03 : 1.0);
      tickPts.push(
        new THREE.Vector3(Math.cos(a) * r0, 0.008, Math.sin(a) * r0),
        new THREE.Vector3(Math.cos(a) * r1, 0.008, Math.sin(a) * r1)
      );
    }
    group.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(tickPts),
        new THREE.LineBasicMaterial({ color: ringColor, transparent: true, opacity: 0.62, depthWrite: false })
      )
    );

    this.engine.addLabel(group, title, {
      priority: 10,
      labelTier: "constellation",
      offsetY: 0.42,
      cssClasses: ["is-container"],
    });

    group.userData.layerZone = "conceptual";
    this._getZoneParent("conceptual").add(group);
  }

  _buildZonePlate(center, size, title, accentHex, dashed = false) {
    const mp = this._getMuseumInstrumentPalette();
    const group = new THREE.Group();
    group.position.copy(center);

    const w = Math.max(4.6, size.x);
    const d = Math.max(4.6, size.z);
    const geo = new THREE.BoxGeometry(w, 0.07, d);
    const mat = new THREE.MeshStandardMaterial({
      color: mp.plateAlt,
      roughness: 0.78,
      metalness: 0.04,
      transparent: true,
      opacity: mp.isDark ? 0.55 : 0.72,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(geo, mat));

    // Subtle engraved alignment hairlines
    const gridPts = [];
    const divX = Math.max(2, Math.min(8, Math.round(w / 1.8)));
    const divZ = Math.max(2, Math.min(8, Math.round(d / 1.8)));
    for (let i = 1; i < divX; i++) {
      const gx = -w * 0.5 + (i / divX) * w;
      gridPts.push(new THREE.Vector3(gx, 0.04, -d * 0.48), new THREE.Vector3(gx, 0.04, d * 0.48));
    }
    for (let j = 1; j < divZ; j++) {
      const gz = -d * 0.5 + (j / divZ) * d;
      gridPts.push(new THREE.Vector3(-w * 0.48, 0.04, gz), new THREE.Vector3(w * 0.48, 0.04, gz));
    }
    if (gridPts.length > 0) {
      group.add(
        new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(gridPts),
          new THREE.LineBasicMaterial({ color: mp.gridMajor, transparent: true, opacity: 0.22, depthWrite: false })
        )
      );
    }

    const edgeGeo = new THREE.EdgesGeometry(geo);
    const edgeMat = dashed
      ? new THREE.LineDashedMaterial({ color: mp.brass, dashSize: 0.32, gapSize: 0.2, transparent: true, opacity: 0.72 })
      : new THREE.LineBasicMaterial({ color: mp.brass, transparent: true, opacity: 0.68 });
    const wire = new THREE.LineSegments(edgeGeo, edgeMat);
    if (dashed) wire.computeLineDistances();
    group.add(wire);

    this.engine.addLabel(group, title, {
      priority: 12,
      offsetY: 0.4,
      cssClasses: ["is-container"],
    });

    group.userData.layerZone = "unanchored";
    this._getZoneParent("unanchored").add(group);
  }

  _buildArchitecturalGlassBox(group, node, placement, accentColor, activeRootId, { isOverlayEnvelope = false } = {}) {
    const mp = this._getMuseumInstrumentPalette();
    const sx = placement.size.x;
    const sy = placement.size.y;
    const sz = placement.size.z;
    const nestDepth = placement.nestLevel || 1;
    const isBiggerInside = Number(getCapability(node, "Container")?.config?.interior_scale_ratio || 1) > 1.05;

    const envelopeGroup = new THREE.Group();
    envelopeGroup.userData.isEnvelope = true;
    envelopeGroup.userData.isGlassWall = true;
    envelopeGroup.userData.nestDepth = nestDepth;

    // Desaturate accent color slightly toward archival brass/slate so nested vitrines never look like neon plastic
    const brassTint = new THREE.Color(mp.brass);
    const frameColor = accentColor.clone().lerp(brassTint, 0.58);
    const glassTint = accentColor.clone().lerp(new THREE.Color(mp.plateBase), 0.72);

    // 1. Ultra-clean museum vitrine optical glass walls (open top cutaway, minimal tint)
    const boxGeo = new THREE.BoxGeometry(sx, sy, sz);
    const baseWallOpacity = isOverlayEnvelope
      ? Math.max(0.032, 0.062 - nestDepth * 0.008)
      : placement.hasEnclosedChildren
      ? 0.052
      : 0.075;
    const wallMat = new THREE.MeshPhysicalMaterial({
      color: glassTint,
      roughness: 0.14,
      metalness: 0.04,
      reflectivity: 0.45,
      transparent: true,
      opacity: baseWallOpacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.engine.registerStratumMaterial(wallMat, placement.stratum);

    const hiddenCapMat = new THREE.MeshBasicMaterial({ visible: false });
    const wallsMesh = new THREE.Mesh(boxGeo, [
      wallMat,
      wallMat,
      hiddenCapMat, // OPEN TOP cutaway
      hiddenCapMat, // BOTTOM handled by beveled museum plinth
      wallMat,
      wallMat,
    ]);
    wallsMesh.userData.isGlassWall = true;
    wallsMesh.userData.isEnvelope = true;
    wallsMesh.userData.nestDepth = nestDepth;
    envelopeGroup.add(wallsMesh);

    // 2. Slim beveled museum drafting plinth + engraved hairline inset frame
    const plinthH = Math.max(0.024, Math.min(0.048, sy * 0.022));
    const floorGeo = new THREE.BoxGeometry(sx * 0.996, plinthH, sz * 0.996);
    const floorMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(mp.plateBase).lerp(accentColor, 0.12),
      roughness: 0.78,
      metalness: 0.06,
      transparent: true,
      opacity: isOverlayEnvelope ? 0.14 : placement.hasEnclosedChildren ? 0.24 : 0.32,
      depthWrite: false,
    });
    this.engine.registerStratumMaterial(floorMat, placement.stratum);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.y = -sy * 0.5 + plinthH * 0.5;
    floorMesh.userData.isGlassWall = true;
    floorMesh.userData.isEnvelope = true;
    floorMesh.userData.nestDepth = nestDepth;
    envelopeGroup.add(floorMesh);

    // Delicate architectural inset border & center crosshair ticks on the floor plinth (replaces heavy grid clutter)
    const insetY = -sy * 0.5 + plinthH + 0.004;
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const ix = hx * 0.92;
    const iz = hz * 0.92;
    const crossLen = Math.min(0.32, Math.min(sx, sz) * 0.12);
    const floorHairPts = [
      // Inset hairline rectangle
      new THREE.Vector3(-ix, insetY, -iz), new THREE.Vector3(ix, insetY, -iz),
      new THREE.Vector3(ix, insetY, -iz), new THREE.Vector3(ix, insetY, iz),
      new THREE.Vector3(ix, insetY, iz), new THREE.Vector3(-ix, insetY, iz),
      new THREE.Vector3(-ix, insetY, iz), new THREE.Vector3(-ix, insetY, -iz),
      // Subtle center fiducial crosshair
      new THREE.Vector3(-crossLen, insetY, 0), new THREE.Vector3(crossLen, insetY, 0),
      new THREE.Vector3(0, insetY, -crossLen), new THREE.Vector3(0, insetY, crossLen),
    ];
    const floorHairMat = new THREE.LineBasicMaterial({
      color: frameColor,
      transparent: true,
      opacity: isOverlayEnvelope ? 0.24 : 0.36,
      depthWrite: false,
    });
    this.engine.registerStratumMaterial(floorHairMat, placement.stratum);
    envelopeGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(floorHairPts), floorHairMat));

    // 3. Slender brushed-bronze corner stanchions + micro finial caps + precision drafting L-brackets
    const postRadius = Math.max(0.012, Math.min(0.032, Math.min(sx, sz) * 0.009));
    const postGeo = new THREE.CylinderGeometry(postRadius, postRadius * 1.15, sy, 8);
    const finialGeo = new THREE.BoxGeometry(postRadius * 3.1, postRadius * 1.6, postRadius * 3.1);
    const postMat = this._buildBrassMaterial(frameColor.getHex(), {
      roughness: 0.32,
      metalness: 0.72,
      opacity: isOverlayEnvelope ? 0.62 : 0.86,
    });
    this.engine.registerStratumMaterial(postMat, placement.stratum);

    const cornerSigns = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    const bracketLen = Math.min(0.52, Math.min(sx, sz) * 0.2);
    const bracketPts = [];

    for (const [cx, cz] of cornerSigns) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(cx * hx, 0, cz * hz);
      post.userData.isGlassWall = true;
      post.userData.isEnvelope = true;
      envelopeGroup.add(post);

      for (const cy of [-1, 1]) {
        const cap = new THREE.Mesh(finialGeo, postMat);
        cap.position.set(cx * hx, cy * hy, cz * hz);
        envelopeGroup.add(cap);

        const by = cy * hy;
        bracketPts.push(
          new THREE.Vector3(cx * hx, by, cz * hz),
          new THREE.Vector3(cx * (hx - bracketLen), by, cz * hz),
          new THREE.Vector3(cx * hx, by, cz * hz),
          new THREE.Vector3(cx * hx, by, cz * (hz - bracketLen))
        );
      }
    }

    const bracketMat = new THREE.LineBasicMaterial({
      color: mp.brassLight,
      transparent: true,
      opacity: isOverlayEnvelope ? 0.72 : 0.9,
      depthWrite: false,
    });
    this.engine.registerStratumMaterial(bracketMat, placement.stratum);
    envelopeGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(bracketPts), bracketMat));

    // 4. Fine hairline museum vitrine perimeter edges
    const edgeGeo = new THREE.EdgesGeometry(boxGeo);
    const edgeMat = new THREE.LineBasicMaterial({
      color: frameColor,
      transparent: true,
      opacity: isOverlayEnvelope ? 0.34 : placement.hasEnclosedChildren ? 0.52 : 0.46,
      depthWrite: false,
    });
    this.engine.registerStratumMaterial(edgeMat, placement.stratum);
    envelopeGroup.add(new THREE.LineSegments(edgeGeo, edgeMat));

    // 5. Dimensional fold indicator (bigger-on-the-inside): engraved dual-ring bronze astrolabe
    if (isBiggerInside) {
      const rOuter = Math.max(sx, sz) * 0.34;
      const astrolabeGroup = new THREE.Group();
      astrolabeGroup.position.y = -hy + plinthH + 0.04;
      const outerTorus = new THREE.Mesh(
        new THREE.TorusGeometry(rOuter, 0.018, 10, 48),
        this._buildBrassMaterial(mp.brassLight, { roughness: 0.28, metalness: 0.8, opacity: 0.88 })
      );
      outerTorus.rotation.x = Math.PI / 2;
      const innerTorus = new THREE.Mesh(
        new THREE.TorusGeometry(rOuter * 0.74, 0.012, 8, 40),
        this._buildBrassMaterial(mp.brass, { roughness: 0.34, metalness: 0.72, opacity: 0.74 })
      );
      innerTorus.rotation.x = Math.PI / 2;
      astrolabeGroup.add(outerTorus, innerTorus);
      envelopeGroup.add(astrolabeGroup);
    }

    group.add(envelopeGroup);
    return envelopeGroup;
  }

  _buildCartographicLandmarkAnchor(group, placement, cartographicMode = "landmark_anchor") {
    const spanXZ = Math.max(placement.size.x, placement.size.z);
    const isMajorCity = cartographicMode === "city_major";
    const isMinorCity = cartographicMode === "city_minor";
    const hitRadius = isMinorCity
      ? Math.max(0.26, Math.min(0.48, spanXZ * 0.24))
      : isMajorCity
      ? Math.max(0.34, Math.min(0.64, spanXZ * 0.28))
      : Math.max(0.42, Math.min(0.92, spanXZ * 0.34));

    // Ultra-lightweight invisible raycast collision sphere (zero visual obstruction)
    const hitGeo = new THREE.SphereGeometry(hitRadius, 12, 10);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    const hitSphere = new THREE.Mesh(hitGeo, hitMat);
    hitSphere.userData.isCartographicHitSphere = true;
    group.add(hitSphere);

    // Fine antique-bronze locator marker seated flush on the terrain surface
    const surfaceY = this._sampleSurfaceHeight(placement.pos.x, placement.pos.z);
    const groundLocalY =
      surfaceY !== null
        ? surfaceY - placement.pos.y + 0.035
        : -placement.size.y * 0.5 + 0.035;

    if (isMajorCity || isMinorCity) {
      const dotR = isMinorCity ? 0.095 : 0.145;
      const dotGeo = new THREE.CircleGeometry(dotR, 20);
      dotGeo.rotateX(-Math.PI / 2);
      const dotMat = new THREE.MeshBasicMaterial({
        color: isMinorCity ? 0x8a6a38 : 0xa58044,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: isMinorCity ? 0.62 : 0.78,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      this.engine.registerStratumMaterial(dotMat, placement.stratum);
      const dotMesh = new THREE.Mesh(dotGeo, dotMat);
      dotMesh.position.y = groundLocalY;
      group.add(dotMesh);

      const ringOuter = isMinorCity ? 0.175 : 0.28;
      const ringInner = ringOuter - (isMinorCity ? 0.022 : 0.028);
      const ringGeo = new THREE.RingGeometry(ringInner, ringOuter, 32);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xb69154,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: isMinorCity ? 0.44 : 0.62,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      this.engine.registerStratumMaterial(ringMat, placement.stratum);
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.y = groundLocalY + 0.004;
      group.add(ringMesh);
      return;
    }

    const ringOuter = Math.max(0.46, Math.min(1.05, spanXZ * 0.42));
    const ringInner = Math.max(0.28, ringOuter - 0.038);
    const ringGeo = new THREE.RingGeometry(ringInner, ringOuter, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x9c7a44,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.74,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.engine.registerStratumMaterial(ringMat, placement.stratum);
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = groundLocalY;
    group.add(ringMesh);

    // Delicate inner bronze hairline circle
    const hairPts = [];
    const hairR = ringInner * 0.84;
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      hairPts.push(new THREE.Vector3(Math.cos(a) * hairR, groundLocalY + 0.005, Math.sin(a) * hairR));
    }
    const hairMat = new THREE.LineBasicMaterial({
      color: 0xc2a166,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    this.engine.registerStratumMaterial(hairMat, placement.stratum);
    group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(hairPts), hairMat));
  }

  async _buildEntityNode(node, placement, allPlacements, activeRootId = null) {
    const group = new THREE.Group();
    group.position.copy(placement.pos);

    const vb = this.engine.resolveEffectiveVisual(node);
    const isContainer = placement.isContainer;
    const containerCap = getCapability(node, "Container");
    const isNegativeVoid = containerCap?.config?.polarity === "negative_void";
    const isBiggerInside = Number(containerCap?.config?.interior_scale_ratio || 1) > 1.05;
    const isApophatic = node.predication_policy === "apophatic_only";
    const redactedFlag = Boolean(node.observed_form?.redacted);
    const isNonExistent = node.in_world_exists === false || (node.ontological_mode && node.ontological_mode !== "existent");
    const precision = node.spatial_anchor?.precision || "exact";

    const cartographicMode = redactedFlag ? null : resolveCartographicVisualMode(node, vb);
    const accentColor = new THREE.Color(redactedFlag ? "#23272e" : vb.color || "#4a7c9b");
    const sizeArr = [placement.size.x, placement.size.y, placement.size.z];

    let pluginMounted = false;
    if (vb.visual_mode === "procedural_plugin" && vb.plugin_url && !redactedFlag) {
      pluginMounted = await this.engine.mountEntityPlugin(node, group, placement.stratum);
    }

    if (!pluginMounted) {
      if (cartographicMode === "region_label") {
        // Pure floating relief cartographic typography — zero placeholder mesh or box
      } else if (
        cartographicMode === "landmark_anchor" ||
        cartographicMode === "cartographic_pin" ||
        cartographicMode === "city_major" ||
        cartographicMode === "city_minor"
      ) {
        if (vb.visual_mode === "mesh_3d" && vb.asset_ref && !redactedFlag) {
          const holder = this.engine.buildMesh3DHolder(vb, sizeArr, node, placement.stratum);
          group.add(holder);
        }
        this._buildCartographicLandmarkAnchor(group, placement, cartographicMode);
      } else if (isApophatic && !redactedFlag && vb.visual_mode !== "mesh_3d" && vb.visual_mode !== "map_2d") {
        // Built-in apophatic_only radiant non-solid source (no solid material boundary)
        const baseR = Math.max(0.55, Math.min(1.5, Math.max(...sizeArr) * 0.45));
        const haloColor = new THREE.Color(vb.color || "#d4a84f");

        const coreGeo = new THREE.SphereGeometry(baseR * 0.34, 24, 18);
        const coreMat = new THREE.MeshBasicMaterial({
          color: haloColor.clone().offsetHSL(0, 0.08, 0.16),
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        });
        this.engine.registerStratumMaterial(coreMat, placement.stratum);
        const coreMesh = new THREE.Mesh(coreGeo, coreMat);
        group.add(coreMesh);

        const outerGlowGeo = new THREE.SphereGeometry(baseR * 0.82, 24, 18);
        const outerGlowMat = new THREE.MeshBasicMaterial({
          color: haloColor,
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
        });
        this.engine.registerStratumMaterial(outerGlowMat, placement.stratum);
        const outerGlow = new THREE.Mesh(outerGlowGeo, outerGlowMat);
        group.add(outerGlow);

        const makeRing = (rad, tiltX, tiltZ, colHex) => {
          const pts = [];
          for (let i = 0; i <= 48; i++) {
            const ang = (i / 48) * Math.PI * 2;
            pts.push(new THREE.Vector3(Math.cos(ang) * rad, 0, Math.sin(ang) * rad));
          }
          const rg = new THREE.BufferGeometry().setFromPoints(pts);
          const rm = new THREE.LineDashedMaterial({
            color: colHex,
            dashSize: 0.22,
            gapSize: 0.14,
            transparent: true,
            opacity: 0.84,
          });
          const ring = new THREE.Line(rg, rm);
          ring.computeLineDistances();
          ring.rotation.set(tiltX, 0, tiltZ);
          group.add(ring);
          return ring;
        };

        const ringA = makeRing(baseR * 1.15, 0.32, 0.18, haloColor.getHex());
        const ringB = makeRing(baseR * 1.48, -0.45, 0.28, 0x9b7bd4);
        this.engine.addPulseUpdater((dt, elapsed) => {
          ringA.rotation.y += dt * 0.35;
          ringB.rotation.y -= dt * 0.24;
          const pulse = 1.0 + Math.sin(elapsed * 2.1) * 0.08;
          outerGlow.scale.setScalar(pulse);
        });
      } else if (vb.visual_mode === "map_2d" && !redactedFlag) {
        const plane = this.engine.buildMap2DMesh(vb, sizeArr, placement.stratum);
        group.add(plane);
      } else if (vb.visual_mode === "mesh_3d" && vb.asset_ref && !redactedFlag) {
        const holder = this.engine.buildMesh3DHolder(vb, sizeArr, node, placement.stratum);
        group.add(holder);
      } else if (
        isContainer &&
        !isNegativeVoid &&
        !redactedFlag &&
        !isNonExistent &&
        (!vb.shape || vb.shape === "box")
      ) {
        if (this._isEnvelopesVisible()) {
          this._buildArchitecturalGlassBox(group, node, placement, accentColor, activeRootId, {
            isOverlayEnvelope: false,
          });
        }
      } else {
        // Parametric architectural solid / sculpted orb / non-box container hull
        const shapeName = vb.shape || "box";
        const geo = this.engine.createParametricGeometry(shapeName, sizeArr);

        let opacity = vb.opacity;
        if (isContainer) opacity = Math.min(opacity, isNegativeVoid ? 0.14 : 0.24);
        if (isNonExistent) opacity = Math.min(opacity, 0.28);
        if (redactedFlag) opacity = 0.94;

        const isOrb = shapeName === "sphere" || shapeName === "octahedron" || shapeName === "torus";
        const mat = new THREE.MeshStandardMaterial({
          color: accentColor,
          emissive: isOrb && !redactedFlag ? accentColor : new THREE.Color(0x000000),
          emissiveIntensity: isOrb && !redactedFlag ? (isContainer ? 0.16 : 0.22) : 0,
          roughness: isOrb ? 0.26 : isContainer ? 0.32 : 0.45,
          metalness: isOrb ? 0.22 : isContainer ? 0.08 : 0.14,
          transparent: opacity < 0.98,
          opacity,
          depthWrite: opacity >= 0.78,
          side: isContainer ? THREE.DoubleSide : THREE.FrontSide,
        });
        this.engine.registerStratumMaterial(mat, placement.stratum);

        const mesh = new THREE.Mesh(geo, mat);
        if (isContainer) mesh.userData.isGlassWall = true;
        group.add(mesh);

        // Subtle Fresnel rim glow on spheres / sculpted orbs so non-plugin entities never look flat plastic
        if (isOrb && !redactedFlag) {
          const rimColor = accentColor.clone().offsetHSL(0, 0.08, 0.2);
          const rimMesh = createFresnelRimMesh(geo, rimColor, isContainer ? 0.46 : 0.58);
          if (isContainer) rimMesh.userData.isGlassWall = true;
          group.add(rimMesh);
        }

        // Crisp architectural edges for non-sphere containers, negative voids, or redacted nodes
        if ((isContainer && !isOrb) || isNegativeVoid || isNonExistent || redactedFlag) {
          const edgeGeo = new THREE.EdgesGeometry(geo);
          const edgeColor = redactedFlag
            ? 0xb53b3b
            : isNegativeVoid
            ? 0x8a56c4
            : accentColor.getHex();
          const useDash = isNegativeVoid || isNonExistent;
          const edgeMat = useDash
            ? new THREE.LineDashedMaterial({ color: edgeColor, dashSize: 0.25, gapSize: 0.16, transparent: true, opacity: 0.88 })
            : new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: isContainer ? 0.72 : 0.9 });
          this.engine.registerStratumMaterial(edgeMat, placement.stratum);
          const edges = new THREE.LineSegments(edgeGeo, edgeMat);
          if (useDash) edges.computeLineDistances();
          group.add(edges);
        }

        // Bigger-on-the-inside concentric inner ring accent
        if (isBiggerInside) {
          const ringGeo = new THREE.TorusGeometry(Math.max(placement.size.x, placement.size.z) * 0.36, 0.045, 10, 32);
          ringGeo.rotateX(Math.PI / 2);
          const ringMat = new THREE.MeshBasicMaterial({ color: 0x3eb4c4, transparent: true, opacity: 0.78 });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.position.y = -placement.size.y * 0.44;
          group.add(ring);
        }
      }
    }

    // Coexist transparent architectural cutaway glass envelope around non-box / plugin / mesh containers with children
    const renderedPrimaryGlassBox =
      !pluginMounted &&
      !(isApophatic && !redactedFlag && vb.visual_mode !== "mesh_3d" && vb.visual_mode !== "map_2d") &&
      !(vb.visual_mode === "map_2d" && !redactedFlag) &&
      !(vb.visual_mode === "mesh_3d" && vb.asset_ref && !redactedFlag) &&
      isContainer &&
      !isNegativeVoid &&
      !redactedFlag &&
      !isNonExistent &&
      (!vb.shape || vb.shape === "box");

    if (
      !renderedPrimaryGlassBox &&
      !cartographicMode &&
      isContainer &&
      placement.hasEnclosedChildren &&
      !isNegativeVoid &&
      !redactedFlag &&
      !isNonExistent &&
      this._isEnvelopesVisible()
    ) {
      this._buildArchitecturalGlassBox(group, node, placement, accentColor, activeRootId, {
        isOverlayEnvelope: true,
      });
    }

    // Precision: coarse uncertainty translucent sphere (skip for cartographic pins/labels)
    if (precision === "coarse" && !cartographicMode) {
      const r = Math.max(Number(node.spatial_anchor?.coarse_radius) || 1.35, placement.size.length() * 0.65);
      const haloGeo = new THREE.SphereGeometry(r, 22, 16);
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0xb26e22,
        transparent: true,
        opacity: 0.14,
        wireframe: false,
        depthWrite: false,
      });
      const haloWire = new THREE.Mesh(
        new THREE.SphereGeometry(r, 14, 10),
        new THREE.MeshBasicMaterial({ color: 0xb26e22, wireframe: true, transparent: true, opacity: 0.32 })
      );
      group.add(new THREE.Mesh(haloGeo, haloMat));
      group.add(haloWire);
    }

    // Precision: transit animated arc between transit_from and transit_to
    if (precision === "transit") {
      const fromPl = allPlacements.get(node.spatial_anchor?.transit_from);
      const toPl = allPlacements.get(node.spatial_anchor?.transit_to);
      if (fromPl && toPl) {
        const mid = fromPl.pos.clone().lerp(toPl.pos, 0.5);
        mid.y += Math.max(2.0, fromPl.pos.distanceTo(toPl.pos) * 0.32);
        const { line, curve } = createDashedCurve([fromPl.pos, mid, toPl.pos], 0x1e8f9e, 0.3, 0.18, 0.9);
        this.engine.contentGroup.add(line);

        const prog = Number(node.spatial_anchor?.transit_progress);
        const u = Number.isFinite(prog) ? Math.min(1, Math.max(0, prog)) : 0.5;
        const transitPoint = curve.getPoint(u);
        group.position.copy(transitPoint);
        placement.pos.copy(transitPoint);

        // Moving directional bead along transit path
        const bead = new THREE.Mesh(
          new THREE.SphereGeometry(0.11, 10, 8),
          new THREE.MeshBasicMaterial({ color: 0x3eb4c4 })
        );
        this.engine.contentGroup.add(bead);
        this.engine.addPulseUpdater((_dt, elapsed) => {
          const p = (u + elapsed * 0.18) % 1;
          bead.position.copy(curve.getPoint(p));
        });
      }
    }

    // Subterranean vertical depth guide shaft when stratum < 0
    if (placement.stratum < 0) {
      const shaftGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(placement.pos.x, 0, placement.pos.z),
        new THREE.Vector3(placement.pos.x, placement.pos.y + placement.size.y * 0.5, placement.pos.z),
      ]);
      const shaftMat = new THREE.LineDashedMaterial({
        color: 0x5c7388,
        dashSize: 0.18,
        gapSize: 0.14,
        transparent: true,
        opacity: 0.45,
      });
      const shaft = new THREE.Line(shaftGeo, shaftMat);
      shaft.computeLineDistances();
      this.engine.contentGroup.add(shaft);
    }

    // Residual Scar golden pulsing aura ring on node
    if (node.has_residual_scar) {
      const auraR = Math.max(placement.size.x, placement.size.z) * 0.68 + 0.3;
      const auraGeo = new THREE.RingGeometry(auraR * 0.86, auraR, 36);
      auraGeo.rotateX(-Math.PI / 2);
      const auraMat = new THREE.MeshBasicMaterial({
        color: 0xd99b26,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
      });
      const aura = new THREE.Mesh(auraGeo, auraMat);
      aura.position.y = -placement.size.y * 0.45;
      group.add(aura);

      this.engine.addPulseUpdater((_dt, elapsed) => {
        const s = 1 + Math.sin(elapsed * 3.1) * 0.08;
        aura.scale.set(s, s, 1);
        auraMat.opacity = 0.45 + 0.35 * (0.5 + 0.5 * Math.sin(elapsed * 3.1));
      });
    }

    // Native Multi-W-Layer Dimensional Slice Halo (generic for any W != 0 entity)
    const rawWCoords = node.spatial_anchor?.w_coords;
    const hasNonZeroW =
      Array.isArray(rawWCoords) &&
      rawWCoords.length > 0 &&
      Math.abs(Number(rawWCoords[0]) || 0) > 0.05;
    if (hasNonZeroW) {
      const entityW = Number(rawWCoords[0]) || 0;
      const activeW = Number(this.engine.wSlice) || 0;
      const wDist = Math.abs(entityW - activeW);
      const isNegativeSlice = entityW < 0;
      const sliceHex = isNegativeSlice ? 0xa482f0 : 0x56d4e2;
      if (Math.abs(activeW) > 0.25 && wDist <= 1.8) {
        const proximity = Math.max(0.25, 1.0 - wDist / 1.8);
        const haloR = Math.max(placement.size.x, placement.size.z) * 0.72 + 0.42;

        // Ethereal tilted dimensional slice ring
        const sliceRingGeo = new THREE.TorusGeometry(haloR, 0.032, 10, 48);
        sliceRingGeo.rotateX(Math.PI / 2);
        const sliceRingMat = new THREE.MeshBasicMaterial({
          color: sliceHex,
          transparent: true,
          opacity: 0.75 * proximity,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const sliceRing = new THREE.Mesh(sliceRingGeo, sliceRingMat);
        sliceRing.rotation.z = isNegativeSlice ? -0.18 : 0.18;
        group.add(sliceRing);

        // Offset translucent dimensional projection disc
        const discGeo = new THREE.CircleGeometry(haloR * 0.92, 36);
        discGeo.rotateX(-Math.PI / 2);
        const discMat = new THREE.MeshBasicMaterial({
          color: sliceHex,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.14 * proximity,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const disc = new THREE.Mesh(discGeo, discMat);
        disc.position.y = isNegativeSlice ? -placement.size.y * 0.55 - 0.12 : placement.size.y * 0.55 + 0.12;
        group.add(disc);

        this.engine.addPulseUpdater((dt, elapsed) => {
          sliceRing.rotation.y += dt * (isNegativeSlice ? -0.65 : 0.55);
          const pulse = 1.0 + Math.sin(elapsed * 2.8 + entityW) * 0.06;
          sliceRing.scale.setScalar(pulse);
        });
      }
    }

    // Live Causal Cascade Auras: Contagion Back-Propagation & Ungrounded Cascade
    const hasContagion = Array.isArray(node.contagion_effects) && node.contagion_effects.length > 0;
    const isUngrounded =
      node.grounding_status === "ungrounded_cascade" || node.grounding_status === "source_inactive";

    if (hasContagion) {
      const cR = Math.max(placement.size.x, placement.size.z) * 0.76 + 0.34;
      const cRingGeo = new THREE.TorusGeometry(cR, 0.038, 10, 40);
      cRingGeo.rotateX(Math.PI / 2);
      const cRingMat = new THREE.MeshBasicMaterial({
        color: 0xd966e8,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const cRing = new THREE.Mesh(cRingGeo, cRingMat);
      cRing.position.y = 0.06;
      group.add(cRing);

      this.engine.addPulseUpdater((dt, elapsed) => {
        cRing.rotation.z += dt * 0.9;
        const s = 1.0 + Math.sin(elapsed * 4.2) * 0.11;
        cRing.scale.setScalar(s);
        cRingMat.opacity = 0.45 + 0.42 * (0.5 + 0.5 * Math.sin(elapsed * 4.2));
      });
    }

    if (isUngrounded) {
      const uR = Math.max(placement.size.x, placement.size.z) * 0.8 + 0.38;
      const uPts = [];
      for (let i = 0; i <= 40; i++) {
        const ang = (i / 40) * Math.PI * 2;
        uPts.push(new THREE.Vector3(Math.cos(ang) * uR, 0, Math.sin(ang) * uR));
      }
      const uMat = new THREE.LineDashedMaterial({
        color: 0xe65245,
        dashSize: 0.24,
        gapSize: 0.14,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const uLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(uPts), uMat);
      uLine.computeLineDistances();
      uLine.position.y = -placement.size.y * 0.36;
      group.add(uLine);

      this.engine.addPulseUpdater((dt, elapsed) => {
        uLine.rotation.y -= dt * 0.75;
        uMat.opacity = 0.48 + 0.48 * (0.5 + 0.5 * Math.sin(elapsed * 5.0));
      });
    }

    // Active event visual pulse: breathing container border highlight + corner rings (or entity ripple rings)
    const hasActiveEvents = Array.isArray(node.active_events) && node.active_events.length > 0;
    if (hasActiveEvents) {
      const eventHex = 0xf59e0b;
      if (isContainer && !cartographicMode) {
        const pulseBoxGeo = new THREE.BoxGeometry(
          placement.size.x * 1.028,
          placement.size.y * 1.028,
          placement.size.z * 1.028
        );
        const pulseEdgeMat = new THREE.LineBasicMaterial({
          color: eventHex,
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const pulseEdges = new THREE.LineSegments(new THREE.EdgesGeometry(pulseBoxGeo), pulseEdgeMat);
        group.add(pulseEdges);

        // Corner highlight rings at top 4 corners of active-event container
        const cornerRings = [];
        const cRingGeo = new THREE.TorusGeometry(0.14, 0.025, 8, 20);
        cRingGeo.rotateX(Math.PI / 2);
        const cRingMat = new THREE.MeshBasicMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        for (const [cx, cz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const cr = new THREE.Mesh(cRingGeo, cRingMat);
          cr.position.set(cx * placement.size.x * 0.5, placement.size.y * 0.5 + 0.06, cz * placement.size.z * 0.5);
          group.add(cr);
          cornerRings.push(cr);
        }

        // Expanding perimeter highlight ring around top rim
        const rimR = Math.hypot(placement.size.x, placement.size.z) * 0.52;
        const rimGeo = new THREE.RingGeometry(rimR * 0.92, rimR, 40);
        rimGeo.rotateX(-Math.PI / 2);
        const rimMat = new THREE.MeshBasicMaterial({
          color: eventHex,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.36,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const rimMesh = new THREE.Mesh(rimGeo, rimMat);
        rimMesh.position.y = -placement.size.y * 0.46;
        group.add(rimMesh);

        this.engine.addPulseUpdater((_dt, elapsed) => {
          const wave = 0.5 + 0.5 * Math.sin(elapsed * 3.6);
          pulseEdgeMat.opacity = 0.38 + 0.58 * wave;
          const rimScale = 1.0 + 0.06 * wave;
          rimMesh.scale.set(rimScale, rimScale, 1);
          rimMat.opacity = 0.16 + 0.32 * wave;
          cRingMat.opacity = 0.5 + 0.48 * wave;
          for (const cr of cornerRings) {
            cr.scale.setScalar(0.9 + 0.25 * wave);
          }
        });
      } else {
        const ringR = Math.max(placement.size.x, placement.size.z) * 0.68 + 0.24;
        const innerTorus = new THREE.Mesh(
          new THREE.TorusGeometry(ringR, 0.036, 10, 36),
          new THREE.MeshBasicMaterial({
            color: eventHex,
            transparent: true,
            opacity: 0.88,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
        );
        innerTorus.rotation.x = Math.PI / 2;
        innerTorus.position.y = -placement.size.y * 0.42;
        group.add(innerTorus);

        const rippleMat = new THREE.MeshBasicMaterial({
          color: 0xfbbf24,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const rippleGeo = new THREE.RingGeometry(ringR * 0.9, ringR * 1.12, 36);
        rippleGeo.rotateX(-Math.PI / 2);
        const ripple = new THREE.Mesh(rippleGeo, rippleMat);
        ripple.position.y = -placement.size.y * 0.42;
        group.add(ripple);

        this.engine.addPulseUpdater((_dt, elapsed) => {
          const cycle = (elapsed * 0.85) % 1;
          const wave = 0.5 + 0.5 * Math.sin(elapsed * 3.8);
          innerTorus.material.opacity = 0.45 + 0.5 * wave;
          ripple.scale.setScalar(1.0 + cycle * 0.65);
          rippleMat.opacity = (1.0 - cycle) * 0.62;
        });
      }
    }

    // Concise 3D label + full name tooltip + typographic label_tier hierarchy + anti-overlap stagger
    const fullTitle = redactedFlag ? t("scene.redactedLabel") : node.name || node.id;
    const rawDisplayName =
      node.observed_form?.label_override ||
      (redactedFlag ? t("scene.redactedLabel") : node.attrs?.short_label || node.name || node.id);
    const displayName =
      rawDisplayName.length > 24 ? `${rawDisplayName.slice(0, 22)}…` : rawDisplayName;

    const nestDepth = Math.max(0, Number(node.depth) || placement.depth || 0);
    const rawTier = String(node.attrs?.label_tier || "").toLowerCase();
    const labelTier =
      rawTier === "cosmic" ||
      rawTier === "major" ||
      rawTier === "constellation" ||
      rawTier === "minor" ||
      rawTier === "fractal"
        ? rawTier
        : node.focus_tier === "protagonist"
        ? "major"
        : !isContainer && nestDepth >= 2 && !hasActiveEvents
        ? "minor"
        : "standard";

    const subParts = [];
    const minimalSub =
      labelTier === "cosmic" ||
      labelTier === "constellation" ||
      cartographicMode === "region_label" ||
      cartographicMode === "city_major" ||
      cartographicMode === "city_minor";
    if (!minimalSub) {
      if (placement.stratum !== 0) subParts.push(`S${placement.stratum}`);
      if (node.fractal_generator_id) subParts.push(t("scene.fractalTag"));
    }
    if (node.observed_form?.fidelity && node.observed_form.fidelity !== "exact") {
      subParts.push(node.observed_form.fidelity);
    }

    const cssClasses = [];
    if (isContainer) cssClasses.push("is-container");
    if (cartographicMode === "region_label") cssClasses.push("label-region");
    else if (cartographicMode === "landmark_anchor" || cartographicMode === "cartographic_pin") {
      cssClasses.push("label-landmark");
    } else if (cartographicMode === "city_major") {
      cssClasses.push("label-city-major");
    } else if (cartographicMode === "city_minor") {
      cssClasses.push("label-city-minor");
    }
    if (node.has_residual_scar) cssClasses.push("is-scarred");
    if (hasContagion) cssClasses.push("is-contagion");
    if (isUngrounded) cssClasses.push("is-ungrounded");
    if (redactedFlag) cssClasses.push("is-redacted");

    let priority = 12;
    if (labelTier === "cosmic") priority = 40;
    else if (labelTier === "major") priority = 28;
    else if (labelTier === "constellation") priority = 15;
    else if (labelTier === "minor") priority = 7;
    else if (labelTier === "fractal") priority = 5;
    else if (node.focus_tier === "protagonist") priority = 34;
    else if (node.focus_tier === "major") priority = 26;
    else if (isContainer) priority = Math.max(13, 20 - nestDepth * 2);
    else priority = Math.max(6, 12 - nestDepth * 2);
    if (cartographicMode === "region_label") priority = Math.max(priority, 32);
    else if (cartographicMode === "landmark_anchor" || cartographicMode === "cartographic_pin") {
      priority = Math.max(priority, 24);
    } else if (cartographicMode === "city_major") {
      priority = Math.max(priority, 16);
    } else if (cartographicMode === "city_minor") {
      priority = Math.min(priority, 9);
    }
    if (hasActiveEvents) priority += 6;

    const stagger = this._computeLabelStagger(placement.pos);
    let labelOffsetY = placement.size.y * 0.5 + 0.35 + stagger.dy;
    if (cartographicMode === "region_label") {
      const surfY = this._sampleSurfaceHeight(placement.pos.x, placement.pos.z);
      labelOffsetY = surfY !== null ? surfY - placement.pos.y + 0.55 : 0.45;
    } else if (cartographicMode === "landmark_anchor" || cartographicMode === "cartographic_pin") {
      labelOffsetY = Math.max(0.72, placement.size.y * 0.5 + 0.45) + stagger.dy;
    } else if (cartographicMode === "city_major") {
      labelOffsetY = Math.max(0.56, placement.size.y * 0.45 + 0.34) + stagger.dy;
    } else if (cartographicMode === "city_minor") {
      labelOffsetY = Math.max(0.42, placement.size.y * 0.38 + 0.24) + stagger.dy;
    }

    const isSphericalEntity = Boolean(
      node.attrs?.spherical_coords ||
      (this.engine?._isPlanetaryCdlodActive?.() && placement.pos.length() > 4.0)
    );
    const labelObj = this.engine.addLabel(group, displayName, {
      subText: subParts.join(" · "),
      title: fullTitle,
      priority,
      entityId: node.id,
      labelTier,
      cssClasses,
      offsetY: isSphericalEntity ? 0 : labelOffsetY,
      onClick: () => this.callbacks.onSelectEntity?.(node.id, node),
      onDblClick: () => {
        const isPlanetary = Boolean(this.engine?._isPlanetaryCdlodActive?.());
        if (isContainer && (!isPlanetary || node.attrs?.backdrop_spec)) {
          this.callbacks.onDrillContainer?.(node.id, node);
        } else {
          this.callbacks.onSelectEntity?.(node.id, node);
          this.engine.focusEntity(node.id);
        }
      },
    });
    if (labelObj) {
      if (isSphericalEntity) {
        const radialDir = placement.pos.clone();
        if (radialDir.lengthSq() > 1e-6) {
          radialDir.normalize();
          const planetR = Number(this.engine?._getPlanetaryRadius?.()) || 10.0;
          const rScale = Math.max(0.5, planetR / 10.0);
          const radialOffset =
            (cartographicMode === "region_label"
              ? 0.06
              : cartographicMode === "landmark_anchor" || cartographicMode === "cartographic_pin"
              ? 0.045
              : cartographicMode === "city_major"
              ? 0.032
              : 0.022) * rScale;
          labelObj.position.copy(radialDir.multiplyScalar(radialOffset));
        }
      } else if (cartographicMode !== "region_label" && (stagger.dx !== 0 || stagger.dz !== 0)) {
        labelObj.position.x += stagger.dx;
        labelObj.position.z += stagger.dz;
      }
    }
    this._registerManagedLabel(labelObj, {
      entityId: node.id,
      nestDepth,
      labelTier,
      hasEvent: hasActiveEvents,
      zone: placement.zone,
      cartographicMode,
    });

    group.userData.layerZone = placement.zone || "physical";
    this.engine.registerEntityGroup(node.id, group, {
      isContainer,
      nodeData: node,
      worldPos: placement.pos,
    });

    const hasChildren = (Array.isArray(node.children) && node.children.length > 0) || (placement.visibleChildCount || 0) > 0;
    if ((isContainer && hasChildren) || node.fractal_generator_id) {
      this.engine.registerZoomTarget(node.id, {
        center: placement.pos,
        radius: Math.max(placement.size.x, placement.size.y, placement.size.z) * 0.55,
        hasChildren: Boolean(isContainer && hasChildren),
        fractalGeneratorId: node.fractal_generator_id || null,
      });
    }
    this._getZoneParent(placement.zone).add(group);
  }

  _renderGhostNodes(ghostNodes, placements) {
    const placedGhosts = [];
    let unanchoredGhostIdx = 0;

    for (const gNode of ghostNodes) {
      const livePl = placements.get(gNode.id);
      const parentPl = gNode.parent_id ? placements.get(gNode.parent_id) : null;
      const raw = gNode.spatial_anchor?.coords;
      const hasValidCoords =
        Array.isArray(raw) &&
        raw.length >= 2 &&
        (hasExplicitCoords(gNode) || gNode.spatial_anchor?.precision !== "unknown");

      const vb = this.engine.resolveEffectiveVisual(gNode);
      const sc = vb.scale || [1, 1, 1];
      const sz = livePl
        ? [livePl.size.x * 0.94, livePl.size.y * 0.94, livePl.size.z * 0.94]
        : [
            Math.max(0.75, (Number(sc[0]) || 1) * 0.95),
            Math.max(0.55, (Number(sc[1]) || 1) * 0.95),
            Math.max(0.75, (Number(sc[2]) || 1) * 0.95),
          ];

      let pos;
      if (hasValidCoords) {
        const rx = Number(raw[0]) || 0;
        const ry = Number(raw[1]) || 0;
        const rz = Number(raw[2]) || 0;
        const st = Number(gNode.spatial_anchor?.stratum) || 0;
        let yCoord =
          Math.abs(ry) > 0.05
            ? ry
            : st * STRATUM_STEP + (st >= 0 ? sz[1] * 0.5 : -sz[1] * 0.5);
        if ((gNode.zone || "physical") === "physical" && st === 0) {
          const surfY = this._sampleSurfaceHeight(rx, rz);
          if (surfY !== null) {
            yCoord = Math.abs(ry) <= 0.05 ? surfY + sz[1] * 0.5 + 0.02 : surfY + ry;
          }
        }
        pos = new THREE.Vector3(rx, yCoord, rz);
      } else if (parentPl) {
        const ang = placedGhosts.length * 1.45;
        pos = parentPl.pos.clone().add(new THREE.Vector3(Math.cos(ang) * 0.95, 0.15, Math.sin(ang) * 0.95));
      } else if (livePl) {
        pos = livePl.pos.clone();
      } else {
        // Fan out unanchored removed ghosts cleanly instead of stacking at a single point
        const col = unanchoredGhostIdx % 4;
        const row = Math.floor(unanchoredGhostIdx / 4);
        unanchoredGhostIdx += 1;
        pos = new THREE.Vector3(-4.5 - col * 1.85, 0.9, -4.5 - row * 1.85);
      }

      // Apply only a subtle offset when overlapping the live counterpart
      if (livePl && pos.distanceTo(livePl.pos) < 0.28) {
        pos.add(new THREE.Vector3(0.58, 0.26, -0.58));
      }
      // Prevent exact ghost-to-ghost overlap
      for (const prevPos of placedGhosts) {
        if (pos.distanceTo(prevPos) < 0.4) {
          pos.add(new THREE.Vector3(0.45, 0.22, 0.45));
        }
      }
      placedGhosts.push(pos.clone());

      const geo = this.engine.createParametricGeometry(vb.shape || "box", sz);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xb197fc,
        emissive: 0x7c5cbf,
        emissiveIntensity: 0.22,
        roughness: 0.35,
        metalness: 0.08,
        transparent: true,
        opacity: 0.15,
        depthWrite: false,
      });

      const ghostGroup = new THREE.Group();
      ghostGroup.position.copy(pos);
      ghostGroup.userData.entityId = gNode.id;
      ghostGroup.userData.isGhost = true;
      ghostGroup.userData.ghostData = gNode;
      ghostGroup.userData.nodeData = gNode;
      ghostGroup.userData.layerZone = gNode.zone || "physical";

      const ghostMesh = new THREE.Mesh(geo, mat);
      ghostMesh.userData.entityId = gNode.id;
      ghostMesh.userData.isGhost = true;
      ghostMesh.userData.ghostData = gNode;
      ghostGroup.add(ghostMesh);

      const wire = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineDashedMaterial({ color: 0xb197fc, dashSize: 0.22, gapSize: 0.14, transparent: true, opacity: 0.68 })
      );
      wire.computeLineDistances();
      ghostGroup.add(wire);

      const onGhostClick = () => {
        if (typeof this.callbacks.onSelectGhost === "function") {
          this.callbacks.onSelectGhost(gNode.id, gNode);
        } else {
          this.callbacks.onSelectEntity?.(gNode.id, gNode);
        }
      };

      const stagger = this._computeLabelStagger(pos);
      const labelObj = this.engine.addLabel(ghostGroup, `${gNode.name || gNode.id} (${t("scene.ghostSuffix")})`, {
        subText: gNode.ghost_from_revision || t("scene.priorRev"),
        priority: 6,
        entityId: gNode.id,
        labelTier: "minor",
        cssClasses: ["is-ghost"],
        offsetY: sz[1] * 0.5 + 0.3 + stagger.dy,
        onClick: onGhostClick,
      });
      this._registerManagedLabel(labelObj, {
        entityId: gNode.id,
        nestDepth: 1,
        labelTier: "minor",
        isGhost: true,
        zone: gNode.zone || "physical",
      });

      // Make ghost clickable via raycaster without overwriting live entity group lookup
      if (Array.isArray(this.engine._pickables)) {
        this.engine._pickables.push(ghostGroup);
      }

      const targetParent = this._getZoneParent(gNode.zone);
      targetParent.add(ghostGroup);

      // Dashed cross-revision diff connector to live counterpart
      if (livePl) {
        const mid = pos.clone().lerp(livePl.pos, 0.5);
        mid.y += Math.max(0.8, pos.distanceTo(livePl.pos) * 0.24);
        const { line } = createDashedCurve([pos, mid, livePl.pos], 0xb197fc, 0.22, 0.16, 0.72);
        targetParent.add(line);
      }
    }
  }

  _renderResidualScars(activeScars, placements) {
    for (const scar of activeScars) {
      const obsPl = placements.get(scar.observer_id);
      const targets = Array.isArray(scar.target_ids) ? scar.target_ids : [];
      for (const tid of targets) {
        const tPl = placements.get(tid);
        if (!tPl) continue;
        if (obsPl && obsPl !== tPl) {
          const mid = obsPl.pos.clone().lerp(tPl.pos, 0.5);
          mid.y += Math.max(1.8, obsPl.pos.distanceTo(tPl.pos) * 0.28);
          const { line } = createDashedCurve([obsPl.pos, mid, tPl.pos], 0xd99b26, 0.28, 0.15, 0.92);
          this.engine.contentGroup.add(line);
        }
      }
    }
  }

  _renderContainmentEdges(edges, placements, suppressedRootId = null) {
    const subtleBackdrop = this.engine.hasActiveBackdrop();
    for (const e of edges) {
      if (suppressedRootId && (e.parent === suppressedRootId || e.child === suppressedRootId)) {
        continue;
      }
      const pPl = placements.get(e.parent);
      const cPl = placements.get(e.child);
      if (!pPl || !cPl || e.parent === e.child) continue;
      if (pPl.pos.distanceTo(cPl.pos) < 0.35) continue;

      const geo = new THREE.BufferGeometry().setFromPoints([pPl.pos, cPl.pos]);
      const mat = new THREE.LineBasicMaterial({
        color: e.is_cycle ? 0xc84b78 : subtleBackdrop ? 0x62809c : 0x7b8896,
        transparent: true,
        opacity: e.is_cycle ? 0.75 : subtleBackdrop ? 0.16 : 0.28,
        depthWrite: false,
      });
      this.engine.contentGroup.add(new THREE.Line(geo, mat));
    }
  }

  _renderActiveRelations(relations, placements) {
    for (const rel of relations) {
      const sPl = placements.get(rel.source);
      const tPl = placements.get(rel.target);
      if (!sPl || !tPl || rel.source === rel.target) continue;

      const dist = sPl.pos.distanceTo(tPl.pos);
      const mid = sPl.pos.clone().lerp(tPl.pos, 0.5);
      mid.y += Math.min(3.5, Math.max(0.65, dist * 0.18));

      const status = String(rel.status || "open").toLowerCase();
      const proj = String(rel.projection || "relation").toLowerCase();
      const cid = String(rel.contract_id || "").toLowerCase();
      const role = String(rel.explanatory_role || "").toLowerCase();
      const relTraits = Array.isArray(rel.metadata?.traits)
        ? rel.metadata.traits.map((tr) => String(tr).toLowerCase())
        : [];
      const isContagionEdge =
        cid === "shadow_contagion" ||
        cid === "contagion_backprop" ||
        cid === "trans_branch_coalesce" ||
        cid === "sympathetic_resonance" ||
        proj === "contagion" ||
        role === "sympathetic_resonance" ||
        relTraits.some(
          (tr) =>
            tr.includes("contagion") ||
            tr.includes("sympathetic") ||
            tr.includes("coalesce")
        );

      if (status === "collapsed" || status === "sealed" || status === "blocked") {
        const { line, curve } = createDashedCurve([sPl.pos, mid, tPl.pos], 0xc94040, 0.28, 0.16, 0.92);
        this.engine.contentGroup.add(line);
        // Crimson X marker at midpoint
        const marker = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.16, 0),
          new THREE.MeshBasicMaterial({ color: 0xc94040 })
        );
        marker.position.copy(curve.getPoint(0.5));
        this.engine.contentGroup.add(marker);
      } else if (status === "flooded") {
        const { line } = createDashedCurve([sPl.pos, mid, tPl.pos], 0x3b7ea1, 0.22, 0.14, 0.88);
        this.engine.contentGroup.add(line);
      } else if (isContagionEdge) {
        // Vivid animated contagion / sympathetic reflection feedback pulse beam
        const beamHex = cid === "sympathetic_resonance" ? 0x5cc4e8 : 0xd668ef;
        const { group, curve, material } = createCelestialSpline([sPl.pos, mid, tPl.pos], beamHex, 0.72, {
          dashed: true,
          glowBead: false,
        });
        this.engine.contentGroup.add(group);

        const pulseGeo = new THREE.SphereGeometry(0.11, 10, 8);
        const pulseMat = new THREE.MeshBasicMaterial({
          color: beamHex,
          transparent: true,
          opacity: 0.92,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const beadA = new THREE.Mesh(pulseGeo, pulseMat);
        const beadB = new THREE.Mesh(pulseGeo, pulseMat);
        this.engine.contentGroup.add(beadA);
        this.engine.contentGroup.add(beadB);

        this.engine.addPulseUpdater((_dt, elapsed) => {
          const u1 = (elapsed * 0.42) % 1;
          const u2 = (elapsed * 0.42 + 0.5) % 1;
          beadA.position.copy(curve.getPoint(u1));
          beadB.position.copy(curve.getPoint(u2));
          material.opacity = 0.48 + 0.35 * (0.5 + 0.5 * Math.sin(elapsed * 3.4));
        });
      } else if (proj === "traversal" || proj === "passage") {
        const { mesh, curve } = createCurvedTube([sPl.pos, mid, tPl.pos], 0.055, 0x1e9eae, 0.86);
        this.engine.contentGroup.add(mesh);
        addArrowCone(this.engine.contentGroup, curve.getPoint(0.84), curve.getTangent(0.84), 0x1e9eae, 0.22);
      } else if (proj === "ownership" || proj === "custody" || proj === "controls") {
        const { line, curve } = createDashedCurve([sPl.pos, mid, tPl.pos], 0xc58b2a, 0.2, 0.15, 0.82);
        this.engine.contentGroup.add(line);
        addArrowCone(this.engine.contentGroup, curve.getPoint(0.82), curve.getTangent(0.82), 0xc58b2a, 0.19);
      } else if (proj === "constellation" || cid === "constellation" || cid === "astral_link") {
        // Delicate gold celestial star-filigree filament
        const { group } = createCelestialSpline([sPl.pos, mid, tPl.pos], 0xe6c87a, 0.44, { glowBead: false });
        this.engine.contentGroup.add(group);
      } else if (proj === "emanation" || role === "emanation" || cid === "emanation") {
        // Radiant golden-amber emanation spline filament
        const { group } = createCelestialSpline([sPl.pos, mid, tPl.pos], 0xe4b856, 0.54, { glowBead: true });
        this.engine.contentGroup.add(group);
      } else if (proj === "powered_by" || cid === "powered_by") {
        // Soft ethereal cyan sustaining power filament
        const { group } = createCelestialSpline([sPl.pos, mid, tPl.pos], 0x5cc4d8, 0.52, {
          dashed: false,
          glowBead: true,
        });
        this.engine.contentGroup.add(group);
      } else if (
        proj === "nested_hierarchy" ||
        proj === "dominion_planet" ||
        cid === "nested_hierarchy" ||
        cid === "dominion_planet" ||
        cid === "orbital"
      ) {
        // Restrained silver-celestial orbital / hierarchical filament
        const { group } = createCelestialSpline([sPl.pos, mid, tPl.pos], 0x82b2d8, 0.42, { glowBead: false });
        this.engine.contentGroup.add(group);
      } else if (proj === "grounding" || proj === "conceptual" || cid === "participates_in") {
        // Soft amethyst-indigo conceptual grounding filament
        const { group } = createCelestialSpline([sPl.pos, mid, tPl.pos], 0x9b82dc, 0.48, { glowBead: true });
        this.engine.contentGroup.add(group);
      } else {
        const retroFlag = role === "retrocausal";
        const colorHex = retroFlag ? 0xd04a5a : 0x5d90b2;
        if (this.engine.hasActiveBackdrop()) {
          const { group } = createCelestialSpline([sPl.pos, mid, tPl.pos], colorHex, 0.46, { glowBead: true });
          this.engine.contentGroup.add(group);
        } else {
          const { mesh, curve } = createCurvedTube([sPl.pos, mid, tPl.pos], 0.04, colorHex, 0.72);
          this.engine.contentGroup.add(mesh);
          addArrowCone(this.engine.contentGroup, curve.getPoint(0.82), curve.getTangent(0.82), colorHex, 0.19);
        }
      }
    }
  }

  _renderCycleLinks(cycles, placements) {
    for (const cyc of cycles) {
      const sPl = placements.get(cyc.source);
      const tPl = placements.get(cyc.target);
      if (!sPl || !tPl) continue;

      if (cyc.source === cyc.target) {
        const r = Math.max(sPl.size.x, sPl.size.z) * 0.65;
        const loop = new THREE.Mesh(
          new THREE.TorusGeometry(r, 0.055, 10, 32),
          new THREE.MeshBasicMaterial({ color: 0xd04b7a, transparent: true, opacity: 0.85 })
        );
        loop.position.copy(sPl.pos).add(new THREE.Vector3(0, sPl.size.y * 0.4, 0));
        loop.rotation.x = Math.PI * 0.35;
        this.engine.contentGroup.add(loop);
      } else {
        const mid = sPl.pos.clone().lerp(tPl.pos, 0.5);
        mid.y += Math.max(2.4, sPl.pos.distanceTo(tPl.pos) * 0.42);
        const { mesh, curve } = createCurvedTube([sPl.pos, mid, tPl.pos], 0.06, 0xd04b7a, 0.88);
        this.engine.contentGroup.add(mesh);
        addArrowCone(this.engine.contentGroup, curve.getPoint(0.78), curve.getTangent(0.78), 0xd04b7a, 0.25);
      }
    }
  }

  _renderDistributedFootprints(footprints, placements) {
    for (const fp of footprints) {
      const ids = Array.isArray(fp.space_ids) ? fp.space_ids : [];
      const pts = [];
      for (const sid of ids) {
        const pl = placements.get(sid);
        if (pl) pts.push(pl.pos.clone());
      }
      if (pts.length === 0) continue;

      const color = new THREE.Color(fp.color || "#3a8c7e");

      // Ground halo ring under each controlled space
      for (const sid of ids) {
        const pl = placements.get(sid);
        if (!pl) continue;
        const r = Math.max(pl.size.x, pl.size.z) * 0.62 + 0.35;
        const ringGeo = new THREE.RingGeometry(r * 0.82, r, 32);
        ringGeo.rotateX(-Math.PI / 2);
        const ringMat = new THREE.MeshBasicMaterial({
          color,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(pl.pos.x, pl.pos.y - pl.size.y * 0.48, pl.pos.z);
        this.engine.contentGroup.add(ring);
      }

      // Connect all controlled spaces in a translucent territory loop
      if (pts.length >= 2) {
        const loopPts = pts.map((p) => new THREE.Vector3(p.x, p.y + 0.08, p.z));
        if (pts.length >= 3) {
          // Sort around centroid in XZ to form clean non-intersecting perimeter loop
          const cx = loopPts.reduce((a, p) => a + p.x, 0) / loopPts.length;
          const cz = loopPts.reduce((a, p) => a + p.z, 0) / loopPts.length;
          loopPts.sort((a, b) => Math.atan2(a.z - cz, a.x - cx) - Math.atan2(b.z - cz, b.x - cx));
          const closedCurve = new THREE.CatmullRomCurve3(loopPts, true);
          const tube = new THREE.Mesh(
            new THREE.TubeGeometry(closedCurve, 48, 0.065, 8, true),
            new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.58 })
          );
          this.engine.contentGroup.add(tube);
        } else {
          const { mesh } = createCurvedTube([loopPts[0], loopPts[0].clone().lerp(loopPts[1], 0.5).add(new THREE.Vector3(0, 0.5, 0)), loopPts[1]], 0.06, color.getHex(), 0.62);
          this.engine.contentGroup.add(mesh);
        }
      }
    }
  }

  _renderHyperedges(hyperedges, placements) {
    const hePalette = [0x38bdf8, 0xa78bfa, 0x34d399, 0xfbbf24, 0xf472b6];
    hyperedges.forEach((he, idx) => {
      const roles = he.role_bindings && typeof he.role_bindings === "object" ? he.role_bindings : {};
      const participantIds = [];
      const seen = new Set();
      for (const members of Object.values(roles)) {
        const list = Array.isArray(members) ? members : typeof members === "string" ? [members] : [];
        for (const eid of list) {
          if (eid && !seen.has(eid) && placements.has(eid)) {
            seen.add(eid);
            participantIds.push(eid);
          }
        }
      }
      if (participantIds.length < 2) return;

      const colorHex = hePalette[idx % hePalette.length];
      const centroid = new THREE.Vector3();
      for (const eid of participantIds) {
        centroid.add(placements.get(eid).pos);
      }
      centroid.divideScalar(participantIds.length);
      centroid.y += participantIds.length >= 3 ? 1.05 : 0.7;

      const hubGroup = new THREE.Group();
      hubGroup.position.copy(centroid);

      const hubCore = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.16, 0),
        new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      hubGroup.add(hubCore);

      const hubRingGeo = new THREE.RingGeometry(0.22, 0.3, 24);
      hubRingGeo.rotateX(-Math.PI / 2);
      const hubRingMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      hubGroup.add(new THREE.Mesh(hubRingGeo, hubRingMat));
      this.engine.contentGroup.add(hubGroup);

      // Semi-transparent star spokes to every participant
      for (const eid of participantIds) {
        const targetPos = placements.get(eid).pos;
        const mid = centroid.clone().lerp(targetPos, 0.5);
        mid.y += 0.35;
        const { group } = createCelestialSpline([centroid, mid, targetPos], colorHex, 0.42, {
          dashed: false,
          glowBead: true,
        });
        this.engine.contentGroup.add(group);
      }

      const heLabel = he.label || he.contract_id;
      if (heLabel) {
        const labelObj = this.engine.addLabel(hubGroup, heLabel, {
          priority: 8,
          labelTier: "minor",
          offsetY: 0.34,
        });
        this._registerManagedLabel(labelObj, {
          nestDepth: 2,
          labelTier: "minor",
        });
      }

      this.engine.addPulseUpdater((dt, elapsed) => {
        hubCore.rotation.y += dt * 0.9;
        hubRingMat.opacity = 0.28 + 0.26 * (0.5 + 0.5 * Math.sin(elapsed * 2.4 + idx));
      });
    });
  }

  _renderOmnipresentSync(omnipresentSync, placements) {
    const anchors = Array.isArray(omnipresentSync?.anchors) ? omnipresentSync.anchors : [];
    for (const anchor of anchors) {
      const srcPl = placements.get(anchor.source_id);
      if (!srcPl) continue;
      const targets = Array.isArray(anchor.synced_targets) ? anchor.synced_targets : [];
      const isActive = anchor.source_exists !== false && anchor.effective_status !== "inactive" && anchor.effective_status !== "deactivated";
      const syncHex = isActive ? 0x7dd3fc : 0x94a3b8;

      for (const tid of targets) {
        if (!tid || tid === anchor.source_id) continue;
        const tgtPl = placements.get(tid);
        if (!tgtPl) continue;
        const dist = srcPl.pos.distanceTo(tgtPl.pos);
        if (dist < 0.25) continue;

        const mid = srcPl.pos.clone().lerp(tgtPl.pos, 0.5);
        mid.y += Math.min(3.8, Math.max(0.85, dist * 0.22));
        const { group, curve, material } = createCelestialSpline([srcPl.pos, mid, tgtPl.pos], syncHex, 0.32, {
          dashed: true,
          glowBead: false,
        });
        this.engine.contentGroup.add(group);

        if (isActive) {
          const dot = new THREE.Mesh(
            new THREE.SphereGeometry(0.065, 8, 6),
            new THREE.MeshBasicMaterial({
              color: syncHex,
              transparent: true,
              opacity: 0.75,
              depthWrite: false,
              blending: THREE.AdditiveBlending,
            })
          );
          this.engine.contentGroup.add(dot);
          this.engine.addPulseUpdater((_dt, elapsed) => {
            const u = (elapsed * 0.28) % 1;
            dot.position.copy(curve.getPoint(u));
            material.opacity = 0.22 + 0.18 * (0.5 + 0.5 * Math.sin(elapsed * 2.2));
          });
        }
      }
    }
  }

  _renderCoupledTravelDeltas(diffData, sceneData, placements) {
    const rawDeltas = [];
    if (Array.isArray(diffData?.coupled_travel_deltas)) {
      rawDeltas.push(...diffData.coupled_travel_deltas);
    }
    if (Array.isArray(sceneData?.coupled_travel_deltas)) {
      rawDeltas.push(...sceneData.coupled_travel_deltas);
    }
    if (rawDeltas.length === 0) return;

    const trByEntity = new Map();
    if (Array.isArray(diffData?.transitions)) {
      for (const tr of diffData.transitions) {
        if (tr.entity_id) trByEntity.set(tr.entity_id, tr);
      }
    }

    const seenKeys = new Set();
    for (const d of rawDeltas) {
      const dedupeKey = `${d.entity_id || ""}|${d.from_container || ""}|${d.to_container || ""}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const tr = trByEntity.get(d.entity_id);
      const fromPos =
        (d.from_container && placements.get(d.from_container)?.pos?.clone()) ||
        this._prevNodePositions.get(d.entity_id)?.clone() ||
        (Array.isArray(tr?.from_coords) ? safeVec3(tr.from_coords) : null);
      const toPos =
        (d.to_container && placements.get(d.to_container)?.pos?.clone()) ||
        placements.get(d.entity_id)?.pos?.clone() ||
        (Array.isArray(tr?.to_coords) ? safeVec3(tr.to_coords) : null);

      if (!fromPos || !toPos || fromPos.distanceTo(toPos) < 0.2) continue;

      const anomaly = String(d.temporal_anomaly || "none").toLowerCase();
      const shiftNum =
        d.induced_time_shift !== null && d.induced_time_shift !== undefined && Number.isFinite(Number(d.induced_time_shift))
          ? Number(d.induced_time_shift)
          : null;

      let arcHex = 0x22d3ee;
      let deltaTag = "Δt";
      if (anomaly === "backward_past") {
        arcHex = 0xc084fc;
        deltaTag = shiftNum !== null ? `Δt ${shiftNum.toFixed(1)} · 过去` : "Δt · 过去";
      } else if (anomaly === "forward_future") {
        arcHex = 0x38bdf8;
        deltaTag = shiftNum !== null ? `Δt +${Math.abs(shiftNum).toFixed(1)} · 未来` : "Δt · 未来";
      } else if (anomaly === "frozen_stasis") {
        arcHex = 0x94a3b8;
        deltaTag = "Δt 0 · 静止";
      } else if (anomaly === "atemporal_exit") {
        arcHex = 0xfbbf24;
        deltaTag = "Δt ∞ · 非时域";
      } else if (shiftNum !== null) {
        const sign = shiftNum > 0 ? "+" : "";
        deltaTag = `Δt ${sign}${shiftNum.toFixed(1)}`;
      }

      const dist = fromPos.distanceTo(toPos);
      const mid = fromPos.clone().lerp(toPos, 0.5);
      mid.y += Math.max(1.8, Math.min(6.5, dist * 0.34));

      // Luminous core 3D arc + additive glow halo + directional arrow
      const { mesh, curve } = createCurvedTube([fromPos, mid, toPos], 0.058, arcHex, 0.88);
      this.engine.overlayGroup.add(mesh);

      const { group: glowSpline } = createCelestialSpline([fromPos, mid, toPos], arcHex, 0.65, {
        dashed: false,
        glowBead: false,
      });
      this.engine.overlayGroup.add(glowSpline);

      addArrowCone(this.engine.overlayGroup, curve.getPoint(0.78), curve.getTangent(0.78), arcHex, 0.28);

      // Animated luminous pulse gliding along the coupled travel arc
      const bead = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 10, 8),
        new THREE.MeshBasicMaterial({
          color: arcHex,
          transparent: true,
          opacity: 0.94,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      this.engine.overlayGroup.add(bead);
      this.engine.addPulseUpdater((_dt, elapsed) => {
        bead.position.copy(curve.getPoint((elapsed * 0.35) % 1));
      });

      // Midpoint concise temporal/dimensional delta badge
      const midAnchor = new THREE.Group();
      midAnchor.position.copy(curve.getPoint(0.5));
      this.engine.overlayGroup.add(midAnchor);
      this.engine.addLabel(midAnchor, deltaTag, {
        subText: d.name || d.entity_id || "",
        priority: 22,
        labelTier: "major",
        offsetY: 0.28,
      });
    }
  }

  _spawnExitTransitionEffect(exitPos) {
    if (!exitPos) return;
    const fxGroup = new THREE.Group();
    fxGroup.position.copy(exitPos);

    const ringGeo = new THREE.TorusGeometry(0.92, 0.048, 10, 36);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe879f9,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    fxGroup.add(ring);

    const shellMat = new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const shell = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), shellMat);
    fxGroup.add(shell);

    this.engine.overlayGroup.add(fxGroup);

    let elapsed = 0;
    const duration = 0.65;
    let done = false;
    this.engine.addPulseUpdater((dt) => {
      if (done) return;
      elapsed += dt;
      const u = Math.min(1, elapsed / duration);
      const ease = 1 - Math.pow(1 - u, 2);
      const scale = Math.max(0.04, 1.2 - 1.16 * ease);
      fxGroup.scale.setScalar(scale);
      ring.rotation.z += dt * 3.0;
      ringMat.opacity = 0.88 * (1 - u);
      shellMat.opacity = 0.55 * (1 - u);
      if (u >= 1) {
        done = true;
        fxGroup.visible = false;
      }
    });
  }

  _spawnMorphTransitionEffect(entityId, placement) {
    if (!placement) return;
    const fxGroup = new THREE.Group();
    fxGroup.position.copy(placement.pos);

    const baseR = Math.max(placement.size.x, placement.size.z) * 0.62 + 0.28;
    const ringGeo = new THREE.TorusGeometry(baseR, 0.042, 10, 40);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    fxGroup.add(ring);

    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const glow = new THREE.Mesh(new THREE.SphereGeometry(baseR * 0.72, 20, 14), glowMat);
    fxGroup.add(glow);

    this.engine.overlayGroup.add(fxGroup);

    const liveGroup = this.engine._entityGroups?.get(entityId) || null;
    let elapsed = 0;
    const duration = 0.75;
    let done = false;
    this.engine.addPulseUpdater((dt) => {
      if (done) return;
      elapsed += dt;
      const u = Math.min(1, elapsed / duration);
      const pulse = Math.sin(u * Math.PI);
      const haloScale = 0.85 + 0.65 * u;
      fxGroup.scale.setScalar(haloScale);
      ring.rotation.y += dt * 2.6;
      ringMat.opacity = 0.85 * pulse;
      glowMat.opacity = 0.34 * pulse;
      if (liveGroup) {
        liveGroup.scale.setScalar(1.0 + 0.12 * pulse);
      }
      if (u >= 1) {
        done = true;
        fxGroup.visible = false;
        if (liveGroup) liveGroup.scale.setScalar(1.0);
      }
    });
  }

  _applyTemporalTransitions(diffData, placements) {
    const handled = new Set();
    if (diffData && Array.isArray(diffData.transitions)) {
      for (const tr of diffData.transitions) {
        const kind = String(tr.kind || "").toUpperCase();
        if (kind === "EXIT") {
          const prev = this._prevNodePositions.get(tr.entity_id);
          const exitPos = prev || (Array.isArray(tr.from_coords) ? safeVec3(tr.from_coords) : null);
          if (exitPos) {
            this._spawnExitTransitionEffect(exitPos);
            handled.add(tr.entity_id);
          }
          continue;
        }

        const pl = placements.get(tr.entity_id);
        if (!pl) continue;
        const prev = this._prevNodePositions.get(tr.entity_id);
        const fromPos = prev || safeVec3(tr.from_coords);
        if (kind === "SLIDE" || kind === "MOVE" || kind === "JUMP") {
          if (fromPos.distanceTo(pl.pos) > 0.05) {
            this.engine.queueTransitionAnimation({
              entityId: tr.entity_id,
              kind: kind === "JUMP" ? "JUMP" : "SLIDE",
              fromPos,
              toPos: pl.pos,
              duration: kind === "JUMP" ? 0.65 : 0.45,
            });
            handled.add(tr.entity_id);
          }
        } else if (kind === "ENTER") {
          this.engine.queueTransitionAnimation({
            entityId: tr.entity_id,
            kind: "ENTER",
            fromPos: pl.pos,
            toPos: pl.pos,
            duration: 0.42,
          });
          handled.add(tr.entity_id);
        } else if (kind === "MORPH") {
          this._spawnMorphTransitionEffect(tr.entity_id, pl);
          handled.add(tr.entity_id);
        }
      }
    }

    // Smooth fallback slide for any moved node even if /view/diff wasn't needed
    for (const [id, pl] of placements.entries()) {
      if (handled.has(id)) continue;
      const prev = this._prevNodePositions.get(id);
      if (prev && prev.distanceTo(pl.pos) > 0.06 && prev.distanceTo(pl.pos) < 50) {
        this.engine.queueTransitionAnimation({
          entityId: id,
          kind: "SLIDE",
          fromPos: prev,
          toPos: pl.pos,
          duration: 0.36,
        });
      }
    }
  }

  _renderTrajectories(trajectories) {
    const palette = [0x1e6e7a, 0xb26e22, 0x6b4c9a, 0x2c7a52, 0xb53b3b];
    trajectories.forEach((traj, idx) => {
      const pts = (traj.points || []).map((pt) => {
        const c = safeVec3(pt.coords);
        const st = Number(pt.stratum) || 0;
        return new THREE.Vector3(c.x, Math.abs(c.y) > 0.05 ? c.y : st * STRATUM_STEP + 0.55, c.z);
      });
      if (pts.length < 2) return;

      const colorHex = palette[idx % palette.length];
      const { mesh } = createCurvedTube(pts, 0.05, colorHex, 0.78);
      this.engine.overlayGroup.add(mesh);

      for (const p of pts) {
        const tick = new THREE.Mesh(
          new THREE.SphereGeometry(0.1, 10, 8),
          new THREE.MeshBasicMaterial({ color: colorHex })
        );
        tick.position.copy(p);
        this.engine.overlayGroup.add(tick);
      }
    });
  }

  /* ==========================================================================
   * LENS 2: MULTIVERSE LENS (/view/multiverse)
   * ========================================================================== */

  async renderMultiverse(mvData, { fitCamera = false } = {}) {
    if (!mvData) return;
    const lensChanged = this._lastLens !== "multiverse";
    this._lastLens = "multiverse";
    this.engine.setViewContext({ lens: "multiverse", rootId: null });

    this._disposeWorldlineOverlay();
    this._disposeBranchShadowOverlay();
    this._disposeFractalOverlay();
    this._worldlineExtrusionEnabled = false;
    this._branchShadowsEnabled = false;

    await this.engine.syncBackdrop(null);
    this.engine.clearContent({ preservePlugins: false });
    this.engine.clearOverlay();

    const mp = this._getMuseumInstrumentPalette();
    const branches = Array.isArray(mvData.branches) ? mvData.branches : [];
    const forks = Array.isArray(mvData.forks) ? mvData.forks : [];
    const merges = Array.isArray(mvData.merges) ? mvData.merges : [];
    const bridges = Array.isArray(mvData.cross_bridges) ? mvData.cross_bridges : [];
    const ribbons = Array.isArray(mvData.proper_time_ribbons) ? mvData.proper_time_ribbons : [];

    // Compute global time span
    let tMin = Infinity;
    let tMax = -Infinity;
    for (const b of branches) {
      if (Array.isArray(b.time_bounds) && b.time_bounds.length === 2) {
        tMin = Math.min(tMin, Number(b.time_bounds[0]) || 0);
        tMax = Math.max(tMax, Number(b.time_bounds[1]) || 10);
      }
    }
    if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax <= tMin) {
      tMin = 0;
      tMax = 10;
    }
    const span = Math.max(0.01, tMax - tMin);
    const LANE_LEN = 19;
    const LANE_GAP = 4.4;
    const timeToX = (tVal) => ((Number(tVal) - tMin) / span - 0.5) * LANE_LEN;

    // 1. Unified Archival Chronology Table Baseplate + Engraved Time Ruler
    const laneSpanZ = Math.max(6.4, (Math.max(1, branches.length) - 1) * LANE_GAP + 5.2);
    const baseW = LANE_LEN + 3.4;
    const baseD = laneSpanZ + 2.4;

    const tableGroup = new THREE.Group();
    tableGroup.position.set(0, -0.26, 0);

    const plinthGeo = new THREE.BoxGeometry(baseW, 0.14, baseD);
    const plinthMesh = new THREE.Mesh(
      plinthGeo,
      new THREE.MeshStandardMaterial({
        color: mp.plateBase,
        roughness: 0.86,
        metalness: 0.04,
        transparent: true,
        opacity: mp.isDark ? 0.72 : 0.88,
      })
    );
    tableGroup.add(plinthMesh);

    // Beveled walnut & brass outer rim
    const outerRim = new THREE.LineSegments(
      new THREE.EdgesGeometry(plinthGeo),
      new THREE.LineBasicMaterial({ color: mp.brass, transparent: true, opacity: 0.76 })
    );
    tableGroup.add(outerRim);

    // Cross-lane epoch hairlines & brass chronological ruler ticks along front edge
    const majorTicks = 6;
    const minorTicks = 24;
    const epochPts = [];
    const tickPts = [];
    const frontZ = baseD * 0.5 - 0.42;
    const backZ = -baseD * 0.5 + 0.42;

    // Horizontal ruler spine along front & back
    tickPts.push(
      new THREE.Vector3(-LANE_LEN * 0.5, 0.08, frontZ),
      new THREE.Vector3(LANE_LEN * 0.5, 0.08, frontZ),
      new THREE.Vector3(-LANE_LEN * 0.5, 0.08, backZ),
      new THREE.Vector3(LANE_LEN * 0.5, 0.08, backZ)
    );

    for (let i = 0; i <= minorTicks; i++) {
      const u = i / minorTicks;
      const x = (u - 0.5) * LANE_LEN;
      const isMajor = i % (minorTicks / majorTicks) === 0;
      const tickLen = isMajor ? 0.34 : 0.16;
      tickPts.push(
        new THREE.Vector3(x, 0.082, frontZ - tickLen * 0.5),
        new THREE.Vector3(x, 0.082, frontZ + tickLen * 0.5)
      );
      if (isMajor) {
        epochPts.push(new THREE.Vector3(x, 0.078, backZ), new THREE.Vector3(x, 0.078, frontZ));
        const tTickVal = tMin + u * span;
        const tickAnchor = new THREE.Group();
        tickAnchor.position.set(x, 0.14, frontZ + 0.42);
        this.engine.addLabel(tickAnchor, `t = ${tTickVal.toFixed(1)}`, {
          priority: 9,
          labelTier: "minor",
          offsetY: 0.06,
        });
        tableGroup.add(tickAnchor);
      }
    }

    tableGroup.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(epochPts),
        new THREE.LineBasicMaterial({ color: mp.gridMajor, transparent: true, opacity: 0.28, depthWrite: false })
      )
    );
    tableGroup.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(tickPts),
        new THREE.LineBasicMaterial({ color: mp.brass, transparent: true, opacity: 0.72, depthWrite: false })
      )
    );
    this.engine.contentGroup.add(tableGroup);

    // 2. Archival Worldline Folio Decks (replaces thick rainbow plastic blocks)
    const branchPosMap = new Map();
    const laneColors = mp.lanes;
    const brassRailMat = this._buildBrassMaterial(mp.brass, { roughness: 0.32, metalness: 0.76, opacity: 0.94 });
    const brassLightMat = this._buildBrassMaterial(mp.brassLight, { roughness: 0.26, metalness: 0.82, opacity: 0.96 });

    branches.forEach((b, idx) => {
      const laneIdx = Number.isFinite(Number(b.lane_index)) ? Number(b.lane_index) : idx;
      const z = (laneIdx - (branches.length - 1) * 0.5) * LANE_GAP;
      const colorHex = laneColors[idx % laneColors.length];
      const bStart = Array.isArray(b.time_bounds) ? timeToX(b.time_bounds[0]) : -LANE_LEN * 0.5;
      const bEnd = Array.isArray(b.time_bounds) ? timeToX(b.time_bounds[1]) : LANE_LEN * 0.5;
      const len = Math.max(2.6, bEnd - bStart);
      const midX = (bStart + bEnd) * 0.5;
      const deckW = 2.15;

      branchPosMap.set(b.branch_id, { z, colorHex, startX: bStart, endX: bEnd, branch: b });

      const laneGroup = new THREE.Group();
      laneGroup.position.set(midX, 0, z);

      // Thin frosted glass-vellum folio deck
      const deckGeo = new THREE.BoxGeometry(len, 0.055, deckW);
      const deckMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(mp.plateAlt).lerp(new THREE.Color(colorHex), 0.24),
        roughness: 0.42,
        metalness: 0.05,
        transparent: true,
        opacity: mp.isDark ? 0.52 : 0.74,
      });
      laneGroup.add(new THREE.Mesh(deckGeo, deckMat));

      // Slender metallic side rails along both edges of the worldline deck
      const sideRailGeo = new THREE.BoxGeometry(len, 0.075, 0.045);
      for (const sgn of [-1, 1]) {
        const rail = new THREE.Mesh(sideRailGeo, brassRailMat);
        rail.position.set(0, 0.015, sgn * (deckW * 0.5 - 0.02));
        laneGroup.add(rail);
      }

      // Central brushed-enamel chronicle rail + machined brass end finials
      const spineMat = this._buildBrassMaterial(colorHex, { roughness: 0.34, metalness: 0.56, opacity: 0.96 });
      const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, len, 12), spineMat);
      spine.rotation.z = Math.PI / 2;
      spine.position.y = 0.065;
      laneGroup.add(spine);

      // Start medallion & end cap
      const startRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.024, 10, 28), brassLightMat);
      startRing.rotation.x = Math.PI / 2;
      startRing.position.set(-len * 0.5, 0.07, 0);
      laneGroup.add(startRing);

      const endCap = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.08, 12), brassLightMat);
      endCap.position.set(len * 0.5, 0.065, 0);
      laneGroup.add(endCap);

      // Subtle hairline perimeter
      laneGroup.add(
        new THREE.LineSegments(
          new THREE.EdgesGeometry(deckGeo),
          new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.56 })
        )
      );

      const policyTag = b.merge_policy ? ` · ${b.merge_policy}` : "";
      this.engine.addLabel(laneGroup, b.label || b.branch_id, {
        subText: `${t("scene.entsCount", { n: b.entity_count ?? 0 })}${policyTag}`,
        priority: 22,
        cssClasses: ["is-container"],
        offsetY: 0.55,
      });

      this.engine.contentGroup.add(laneGroup);
    });

    // Helper for slender metallic archival curves
    const addArchivalCurve = (points, radius, colorHex, opacity = 0.94) => {
      const curve = new THREE.CatmullRomCurve3(points);
      const geo = new THREE.TubeGeometry(curve, 36, radius, 10, false);
      const mat = this._buildBrassMaterial(colorHex, { roughness: 0.34, metalness: 0.62, opacity });
      const mesh = new THREE.Mesh(geo, mat);
      this.engine.contentGroup.add(mesh);
      return { mesh, curve };
    };

    const addJunctionEyelet = (pos, colorHex) => {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.14, 0.022, 8, 24),
        this._buildBrassMaterial(colorHex, { roughness: 0.28, metalness: 0.78, opacity: 0.92 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.copy(pos);
      this.engine.contentGroup.add(ring);
    };

    // 3. Forks (calligraphic brushed-bronze arcs + eyelet junctions)
    for (const f of forks) {
      const src = branchPosMap.get(f.from_branch);
      const dst = branchPosMap.get(f.to_branch);
      if (!src || !dst) continue;
      const x = timeToX(f.at_time ?? tMin);
      const p0 = new THREE.Vector3(x, 0.1, src.z);
      const p2 = new THREE.Vector3(Math.max(x + 1.4, dst.startX), 0.1, dst.z);
      const p1 = p0.clone().lerp(p2, 0.5).add(new THREE.Vector3(0, 1.15, 0));
      const { curve } = addArchivalCurve([p0, p1, p2], 0.036, mp.brassLight, 0.94);
      addJunctionEyelet(p0, mp.brassLight);
      addArrowCone(this.engine.contentGroup, curve.getPoint(0.86), curve.getTangent(0.86), mp.brassLight, 0.18);
    }

    // 4. Merges (refined brass/copper arc, or burnished-gold & archival-plum double-helix braid for Dragon Break!)
    for (const m of merges) {
      const src = branchPosMap.get(m.from_branch);
      const dst = branchPosMap.get(m.to_branch);
      if (!src || !dst) continue;
      const x = timeToX(m.at_time ?? tMax);
      const p0 = new THREE.Vector3(Math.min(x - 1.4, src.endX), 0.1, src.z);
      const p2 = new THREE.Vector3(x, 0.1, dst.z);
      const p1 = p0.clone().lerp(p2, 0.5).add(new THREE.Vector3(0, 1.25, 0));

      const isBraided = m.policy === "paraconsistent_union" || m.policy === "braided_layers";
      if (isBraided) {
        const baseCurve = new THREE.CatmullRomCurve3([p0, p1, p2]);
        const strandA = [];
        const strandB = [];
        const steps = 42;
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const pt = baseCurve.getPoint(u);
          const angle = u * Math.PI * 6;
          const amp = 0.18 * Math.sin(u * Math.PI);
          strandA.push(new THREE.Vector3(pt.x, pt.y + Math.sin(angle) * amp, pt.z + Math.cos(angle) * amp));
          strandB.push(new THREE.Vector3(pt.x, pt.y - Math.sin(angle) * amp, pt.z - Math.cos(angle) * amp));
        }
        addArchivalCurve(strandA, 0.032, mp.brassLight, 0.96);
        addArchivalCurve(strandB, 0.032, mp.lanes[2], 0.96);
        addJunctionEyelet(p2, mp.brassLight);
      } else {
        const { curve } = addArchivalCurve([p0, p1, p2], 0.036, mp.lanes[4], 0.92);
        addJunctionEyelet(p2, mp.lanes[4]);
        addArrowCone(this.engine.contentGroup, curve.getPoint(0.86), curve.getTangent(0.86), mp.lanes[4], 0.18);
      }
    }

    // 5. Cross-Branch Portal Bridges (upright dual-ring bronze astrolabe arches + dashed ley filament)
    bridges.forEach((br, idx) => {
      const src = branchPosMap.get(br.source_branch);
      const dst = branchPosMap.get(br.target_branch);
      if (!src || !dst) return;
      const bx = -LANE_LEN * 0.28 + ((idx % 5) / 5) * LANE_LEN * 0.56;
      const p0 = new THREE.Vector3(bx, 0.18, src.z);
      const p2 = new THREE.Vector3(bx, 0.18, dst.z);
      const p1 = new THREE.Vector3(bx, 2.35 + (idx % 3) * 0.45, (src.z + dst.z) * 0.5);

      const { line } = createDashedCurve([p0, p1, p2], mp.brassLight, 0.22, 0.14, 0.85);
      this.engine.contentGroup.add(line);

      for (const endPt of [p0, p2]) {
        const gate = new THREE.Group();
        gate.position.copy(endPt).add(new THREE.Vector3(0, 0.18, 0));
        const outerArch = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.022, 10, 32), brassLightMat);
        const innerArch = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.012, 8, 28), brassRailMat);
        gate.add(outerArch, innerArch);
        this.engine.contentGroup.add(gate);
      }
    });

    // 6. Proper-Time Ribbons (tau): slender satin filaments + faceted octahedral markers + deck plumb-lines
    const ribbonColors = mp.ribbons;
    ribbons.forEach((rib, idx) => {
      const steps = Array.isArray(rib.steps) ? rib.steps : [];
      if (steps.length === 0) return;

      const colorHex = ribbonColors[idx % ribbonColors.length];
      const pts = steps.map((st, sIdx) => {
        const bInfo = branchPosMap.get(st.branch_id) || { z: 0 };
        const x = timeToX(st.world_time ?? 0);
        const y = 1.05 + idx * 0.55 + (Number(st.tau) || sIdx) * 0.24;
        return new THREE.Vector3(x, y, bInfo.z);
      });

      if (pts.length >= 2) {
        const { curve } = addArchivalCurve(pts, 0.034, colorHex, 0.94);
        addArrowCone(this.engine.contentGroup, curve.getPoint(0.92), curve.getTangent(0.92), colorHex, 0.17);
      }

      const dropPts = [];
      steps.forEach((st, sIdx) => {
        const pt = pts[sIdx];
        const markerGroup = new THREE.Group();
        markerGroup.position.copy(pt);

        const jewel = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.14, 0),
          this._buildBrassMaterial(colorHex, { roughness: 0.28, metalness: 0.45, opacity: 0.98 })
        );
        const collar = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.014, 8, 24), brassLightMat);
        collar.rotation.x = Math.PI / 2;
        markerGroup.add(jewel, collar);

        this.engine.contentGroup.add(markerGroup);
        this.engine.registerEntityGroup(`${rib.entity_id}_tau_${sIdx}`, markerGroup, {
          nodeData: { id: rib.entity_id, name: rib.name },
          worldPos: pt,
        });
        markerGroup.userData.entityId = rib.entity_id;

        // Vertical plumb-line dropping to worldline deck
        dropPts.push(new THREE.Vector3(pt.x, pt.y - 0.14, pt.z), new THREE.Vector3(pt.x, 0.08, pt.z));

        const tauVal = Number(st.tau ?? sIdx).toFixed(1);
        const isEndpoint = sIdx === 0 || sIdx === steps.length - 1;
        const isSelectedRibbon = Boolean(this.engine.selectedEntityId && this.engine.selectedEntityId === rib.entity_id);
        const fullName = rib.name || rib.entity_id;
        const tooltip = `${fullName} · τ=${tauVal} (t=${Number(st.world_time ?? 0).toFixed(2)}, ${st.branch_id || "main"})`;

        if (isEndpoint || isSelectedRibbon) {
          this.engine.addLabel(markerGroup, fullName, {
            subText: `τ=${tauVal}`,
            title: tooltip,
            priority: sIdx === 0 ? 22 : 19,
            entityId: rib.entity_id,
            offsetY: 0.34,
            onClick: () => this.callbacks.onSelectEntity?.(rib.entity_id),
          });
        } else {
          this.engine.addLabel(markerGroup, `τ=${tauVal}`, {
            title: tooltip,
            priority: 11,
            entityId: rib.entity_id,
            offsetY: 0.3,
            onClick: () => this.callbacks.onSelectEntity?.(rib.entity_id),
          });
        }
      });

      if (dropPts.length > 0) {
        const dropLine = new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(dropPts),
          new THREE.LineDashedMaterial({
            color: mp.brass,
            dashSize: 0.14,
            gapSize: 0.12,
            transparent: true,
            opacity: 0.48,
            depthWrite: false,
          })
        );
        dropLine.computeLineDistances();
        this.engine.contentGroup.add(dropLine);
      }
    });

    if (fitCamera || lensChanged) {
      this.engine.fitCameraToContent(false);
    }
    this.engine.refreshLabelsNow();
  }

  /* ==========================================================================
   * LENS 3: SLICE LENS (/view/slice — X-Y-T | Stratum | W-Axis)
   * ========================================================================== */

  async renderSlice(sliceData, { fitCamera = false } = {}) {
    if (!sliceData) return;
    const axis = sliceData.axis || "xyt";
    const lensKey = `slice:${axis}`;
    const lensChanged = this._lastLens !== lensKey;
    this._lastLens = lensKey;
    this.engine.setViewContext({ lens: "slice", rootId: null });

    this._disposeWorldlineOverlay();
    this._disposeBranchShadowOverlay();
    this._disposeFractalOverlay();
    this._worldlineExtrusionEnabled = false;
    this._branchShadowsEnabled = false;

    await this.engine.syncBackdrop(null);
    this.engine.clearContent({ preservePlugins: false });
    this.engine.clearOverlay();

    if (axis === "stratum") {
      this._renderSliceStratum(sliceData);
    } else if (axis === "w") {
      this._renderSliceWAxis(sliceData);
    } else {
      this._renderSliceXYT(sliceData);
    }

    if (fitCamera || lensChanged) {
      this.engine.fitCameraToContent(false);
    }
    this.engine.refreshLabelsNow();
  }

  _renderSliceXYT(sliceData) {
    const mp = this._getMuseumInstrumentPalette();
    const points = Array.isArray(sliceData.points) ? sliceData.points : [];
    const segments = Array.isArray(sliceData.segments) ? sliceData.segments : [];

    // Unified X-Y-T coordinate mapping: X -> horizontal X, T -> vertical Y, spatial Z (fallback Y) -> horizontal Z
    const mapSlicePos = (x, y, z, tVal) => {
      const nx = Number(x) || 0;
      const ny = Number(y) || 0;
      const nz = Number(z) || 0;
      const nt = Number(tVal) || 0;
      const depth = Math.abs(nz) > 1e-4 ? nz : ny;
      return new THREE.Vector3(nx, nt, depth);
    };

    // Determine spatial & temporal bounds dynamically so vitrine always frames the dataset cleanly
    let maxSpan = 9;
    let maxT = 10;
    for (const pt of points) {
      const p = mapSlicePos(pt.x, pt.y, pt.z, pt.t);
      maxSpan = Math.max(maxSpan, Math.abs(p.x) + 2.5, Math.abs(p.z) + 2.5);
      maxT = Math.max(maxT, p.y + 1.5);
    }
    const half = Math.min(28, Math.ceil(maxSpan));
    const span = half * 2;
    const pillarH = Math.max(10, Math.min(24, Math.ceil(maxT)));

    // 1. Astronomer's 3D Chronology Vitrine Base Plate + Engraved Grid
    const baseGeo = new THREE.BoxGeometry(span, 0.14, span);
    const baseMesh = new THREE.Mesh(
      baseGeo,
      new THREE.MeshStandardMaterial({
        color: mp.plateBase,
        roughness: 0.86,
        metalness: 0.04,
        transparent: true,
        opacity: mp.isDark ? 0.72 : 0.88,
      })
    );
    baseMesh.position.y = -0.07;
    this.engine.contentGroup.add(baseMesh);
    this.engine.contentGroup.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(baseGeo),
        new THREE.LineBasicMaterial({ color: mp.brass, transparent: true, opacity: 0.78 })
      )
    );

    const gridDivs = 12;
    const gridPts = [];
    for (let i = 1; i < gridDivs; i++) {
      const d = -half + (i / gridDivs) * span;
      gridPts.push(new THREE.Vector3(d, 0.01, -half), new THREE.Vector3(d, 0.01, half));
      gridPts.push(new THREE.Vector3(-half, 0.01, d), new THREE.Vector3(half, 0.01, d));
    }
    this.engine.contentGroup.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(gridPts),
        new THREE.LineBasicMaterial({ color: mp.gridMajor, transparent: true, opacity: 0.28, depthWrite: false })
      )
    );

    // 2. Four Slender Brushed-Bronze Corner Elevation Pillars + Graduated T-Axis Ticks + Translucent Epoch Glass Planes
    const brassMat = this._buildBrassMaterial(mp.brass, { roughness: 0.3, metalness: 0.78, opacity: 0.92 });
    const pillarGeo = new THREE.CylinderGeometry(0.036, 0.042, pillarH, 8);
    const corners = [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ];
    for (const [cx, cz] of corners) {
      const pillar = new THREE.Mesh(pillarGeo, brassMat);
      pillar.position.set(cx, pillarH * 0.5, cz);
      this.engine.contentGroup.add(pillar);
    }

    // Top vitrine brass rim + horizontal faint epoch glass slices
    const topRimPts = [
      new THREE.Vector3(-half, pillarH, -half), new THREE.Vector3(half, pillarH, -half),
      new THREE.Vector3(half, pillarH, -half), new THREE.Vector3(half, pillarH, half),
      new THREE.Vector3(half, pillarH, half), new THREE.Vector3(-half, pillarH, half),
      new THREE.Vector3(-half, pillarH, half), new THREE.Vector3(-half, pillarH, -half),
    ];
    this.engine.contentGroup.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(topRimPts),
        new THREE.LineBasicMaterial({ color: mp.brass, transparent: true, opacity: 0.45 })
      )
    );

    const epochSteps = 4;
    const tickPts = [];
    for (let i = 1; i < epochSteps; i++) {
      const ty = (i / epochSteps) * pillarH;
      const epochPlate = new THREE.Mesh(
        new THREE.PlaneGeometry(span * 0.99, span * 0.99),
        new THREE.MeshBasicMaterial({
          color: mp.plateAlt,
          transparent: true,
          opacity: mp.isDark ? 0.04 : 0.06,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      epochPlate.rotation.x = -Math.PI / 2;
      epochPlate.position.y = ty;
      this.engine.contentGroup.add(epochPlate);

      tickPts.push(
        new THREE.Vector3(-half, ty, -half), new THREE.Vector3(-half + 0.45, ty, -half),
        new THREE.Vector3(-half, ty, -half), new THREE.Vector3(-half, ty, -half + 0.45)
      );
    }
    this.engine.contentGroup.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(tickPts),
        new THREE.LineBasicMaterial({ color: mp.brassLight, transparent: true, opacity: 0.85 })
      )
    );

    const tAnchor = new THREE.Group();
    tAnchor.position.set(-half, pillarH + 0.35, -half);
    this.engine.addLabel(tAnchor, t("scene.timeAxis"), { priority: 24, cssClasses: ["is-container"], offsetY: 0.15 });
    this.engine.contentGroup.add(tAnchor);

    // 3. Worldline Segments: refined metallic archival curves vs engraved vermilion retrograde paths
    for (const seg of segments) {
      const a = safeVec3(seg.from);
      const b = safeVec3(seg.to);
      const p0 = mapSlicePos(a.x, a.y, seg.from_z ?? seg.z, a.z);
      const p1 = mapSlicePos(b.x, b.y, seg.to_z ?? seg.z, b.z);
      const mid = p0.clone().lerp(p1, 0.5);

      if (seg.retrograde) {
        const { line, curve, material } = createDashedCurve([p0, mid, p1], mp.crimson, 0.26, 0.14, 0.96);
        this.engine.contentGroup.add(line);
        addArrowCone(this.engine.contentGroup, curve.getPoint(0.76), curve.getTangent(0.76), mp.crimson, 0.22);
        this.engine.addPulseUpdater((_dt, elapsed) => {
          material.opacity = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(elapsed * 4.0));
        });
      } else {
        const colorHex = new THREE.Color(seg.color || "#2f4858").lerp(new THREE.Color(mp.brass), 0.25).getHex();
        const curve = new THREE.CatmullRomCurve3([p0, mid, p1]);
        const mesh = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 28, 0.04, 10, false),
          this._buildBrassMaterial(colorHex, { roughness: 0.34, metalness: 0.55, opacity: 0.92 })
        );
        this.engine.contentGroup.add(mesh);
        addArrowCone(this.engine.contentGroup, curve.getPoint(0.8), curve.getTangent(0.8), colorHex, 0.18);
      }
    }

    // 4. Precision Brass-Collared Chronometer Nodes + Vertical Plumb-Lines to Base Plate
    const plumbPts = [];
    const brassRingMat = this._buildBrassMaterial(mp.brassLight, { roughness: 0.28, metalness: 0.8, opacity: 0.92 });
    for (const pt of points) {
      const pos = mapSlicePos(pt.x, pt.y, pt.z, pt.t);
      const baseColor = pt.retrograde ? new THREE.Color(mp.crimson) : new THREE.Color(pt.color || "#2f4858");

      const nodeGroup = new THREE.Group();
      nodeGroup.position.copy(pos);

      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.19, 0),
        this._buildBrassMaterial(baseColor.getHex(), { roughness: 0.3, metalness: 0.45, opacity: 0.98 })
      );
      const gimbal = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.016, 8, 28), brassRingMat);
      gimbal.rotation.x = Math.PI / 2;
      nodeGroup.add(core, gimbal);

      this.engine.registerEntityGroup(pt.entity_id, nodeGroup, { nodeData: pt, worldPos: pos });
      this.engine.contentGroup.add(nodeGroup);

      // Plumb-line + engraved footprint ring on base cartography plate
      if (pos.y > 0.12) {
        plumbPts.push(new THREE.Vector3(pos.x, pos.y - 0.18, pos.z), new THREE.Vector3(pos.x, 0.02, pos.z));
        const foot = new THREE.Mesh(
          new THREE.RingGeometry(0.14, 0.19, 20),
          new THREE.MeshBasicMaterial({ color: mp.brass, side: THREE.DoubleSide, transparent: true, opacity: 0.52 })
        );
        foot.rotation.x = -Math.PI / 2;
        foot.position.set(pos.x, 0.02, pos.z);
        this.engine.contentGroup.add(foot);
      }

      this.engine.addLabel(nodeGroup, pt.name || pt.entity_id, {
        subText: `t=${Number(pt.t ?? 0).toFixed(1)}${pt.retrograde ? " retro" : ""}`,
        priority: pt.retrograde ? 22 : 14,
        entityId: pt.entity_id,
        offsetY: 0.36,
        onClick: () => this.callbacks.onSelectEntity?.(pt.entity_id),
      });
    }

    if (plumbPts.length > 0) {
      const pl = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(plumbPts),
        new THREE.LineDashedMaterial({
          color: mp.brass,
          dashSize: 0.18,
          gapSize: 0.14,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
        })
      );
      pl.computeLineDistances();
      this.engine.contentGroup.add(pl);
    }
  }

  _renderSliceStratum(sliceData) {
    const mp = this._getMuseumInstrumentPalette();
    const strata = Array.isArray(sliceData.strata) ? sliceData.strata : [];
    const points = Array.isArray(sliceData.points) ? sliceData.points : [];
    const pointsById = new Map(points.map((p) => [p.entity_id, p]));

    const sortedStrata = [...strata].sort((a, b) => Number(a.stratum) - Number(b.stratum));
    if (sortedStrata.length === 0) return;

    const PLATE_SPAN = 15.6;
    const HALF = PLATE_SPAN * 0.5;
    const minY = (Number(sortedStrata[0].stratum) || 0) * STRATUM_STEP - 0.6;
    const maxY = (Number(sortedStrata[sortedStrata.length - 1].stratum) || 0) * STRATUM_STEP + 0.9;
    const rackH = Math.max(2.4, maxY - minY);
    const rackMidY = (minY + maxY) * 0.5;

    // 1. Four Vertical Brushed-Bronze Specimen Cabinet Rack Columns
    const rackMat = this._buildBrassMaterial(mp.brass, { roughness: 0.3, metalness: 0.78, opacity: 0.92 });
    const collarMat = this._buildBrassMaterial(mp.brassLight, { roughness: 0.24, metalness: 0.84, opacity: 0.96 });
    const colGeo = new THREE.CylinderGeometry(0.052, 0.052, rackH, 10);
    const cornerSigns = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (const [sx, sz] of cornerSigns) {
      const col = new THREE.Mesh(colGeo, rackMat);
      col.position.set(sx * (HALF - 0.15), rackMidY, sz * (HALF - 0.15));
      this.engine.contentGroup.add(col);
    }

    // 2. Layered Archival Geological Plates + Octagonal Specimen Pedestals
    for (const st of sortedStrata) {
      const lvl = Number(st.stratum) || 0;
      const y = lvl * STRATUM_STEP;
      const plateTint =
        lvl < 0
          ? mp.isDark ? 0x22303e : 0x606b76
          : lvl === 0
          ? mp.plateBase
          : mp.isDark ? 0x2c283c : 0xe9e3d5;
      const rimHex = lvl < 0 ? mp.lanes[0] : lvl === 0 ? mp.brass : mp.lanes[2];

      const slabGroup = new THREE.Group();
      slabGroup.position.set(0, y, 0);

      const slabGeo = new THREE.BoxGeometry(PLATE_SPAN, 0.085, PLATE_SPAN);
      const slabMat = new THREE.MeshPhysicalMaterial({
        color: plateTint,
        transparent: true,
        opacity: lvl < 0 ? 0.34 : lvl === 0 ? 0.56 : 0.26,
        roughness: lvl === 0 ? 0.72 : 0.35,
        metalness: 0.05,
        depthWrite: false,
      });
      this.engine.registerStratumMaterial(slabMat, lvl);
      slabGroup.add(new THREE.Mesh(slabGeo, slabMat));

      // Brass mounting collars at the four rack corners
      for (const [sx, sz] of cornerSigns) {
        const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.14, 12), collarMat);
        collar.position.set(sx * (HALF - 0.15), 0, sz * (HALF - 0.15));
        slabGroup.add(collar);
      }

      // Etched central crosshairs & perimeter hairline
      const crossPts = [
        new THREE.Vector3(-HALF * 0.94, 0.05, 0), new THREE.Vector3(HALF * 0.94, 0.05, 0),
        new THREE.Vector3(0, 0.05, -HALF * 0.94), new THREE.Vector3(0, 0.05, HALF * 0.94),
      ];
      slabGroup.add(
        new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(crossPts),
          new THREE.LineBasicMaterial({ color: rimHex, transparent: true, opacity: 0.26, depthWrite: false })
        )
      );
      slabGroup.add(
        new THREE.LineSegments(
          new THREE.EdgesGeometry(slabGeo),
          new THREE.LineBasicMaterial({ color: rimHex, transparent: true, opacity: 0.72 })
        )
      );

      // Brass elevation index tab on the left edge
      const tab = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.1, 1.3), rackMat);
      tab.position.set(-HALF - 0.26, 0, 0);
      slabGroup.add(tab);

      const tagAnchor = new THREE.Group();
      tagAnchor.position.set(-HALF - 0.55, 0.18, 0);
      this.engine.addLabel(tagAnchor, st.label || t("scene.stratumLabel", { lvl }), {
        subText: t("scene.nodesCount", { n: (st.entity_ids || []).length }),
        priority: 22,
        cssClasses: ["is-container"],
        offsetY: 0.18,
      });
      slabGroup.add(tagAnchor);
      this.engine.contentGroup.add(slabGroup);

      const eids = Array.isArray(st.entity_ids) ? st.entity_ids : [];
      const cols = Math.max(1, Math.ceil(Math.sqrt(eids.length)));
      eids.forEach((eid, idx) => {
        const p = pointsById.get(eid);
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = p && Math.abs(Number(p.x) || 0) > 0.01 ? Number(p.x) : (col - (cols - 1) * 0.5) * 2.4;
        const z = p && Math.abs(Number(p.z) || 0) > 0.01 ? Number(p.z) : (row - Math.floor((eids.length - 1) / cols) * 0.5) * 2.4;

        // Chamfered octagonal architectural specimen plinth (replaces clunky 0.8 cube)
        const pedGroup = new THREE.Group();
        pedGroup.position.set(x, y + 0.045, z);

        const accentHex = new THREE.Color(p?.color || (lvl < 0 ? "#2f4858" : "#7e6034")).getHex();
        const baseCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.42, 0.08, 8), rackMat);
        baseCollar.position.y = 0.04;
        const shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.26, 0.32, 0.54, 8),
          new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.42, metalness: 0.18 })
        );
        shaft.position.y = 0.35;
        const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0), collarMat);
        finial.position.y = 0.72;
        pedGroup.add(baseCollar, shaft, finial);

        this.engine.registerEntityGroup(eid, pedGroup, { nodeData: p || { id: eid }, worldPos: pedGroup.position });
        this.engine.contentGroup.add(pedGroup);

        this.engine.addLabel(pedGroup, p?.name || eid, {
          priority: 16,
          entityId: eid,
          offsetY: 0.96,
          onClick: () => this.callbacks.onSelectEntity?.(eid),
        });
      });
    }
  }

  _renderSliceWAxis(sliceData) {
    const mp = this._getMuseumInstrumentPalette();
    const wVal = Number(sliceData.w_slice ?? 0);
    const sections = Array.isArray(sliceData.w_sections) ? sliceData.w_sections : [];

    // 1. 4D Brass Interferometer / Optical Hyperplane Stage
    const STAGE = 14.6;
    const HALF = STAGE * 0.5;
    const stageGroup = new THREE.Group();

    const frameGeo = new THREE.BoxGeometry(STAGE, 0.075, STAGE);
    const frameMat = new THREE.MeshPhysicalMaterial({
      color: mp.plateBase,
      roughness: 0.25,
      metalness: 0.05,
      transparent: true,
      opacity: mp.isDark ? 0.34 : 0.54,
      depthWrite: false,
    });
    stageGroup.add(new THREE.Mesh(frameGeo, frameMat));
    stageGroup.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(frameGeo),
        new THREE.LineBasicMaterial({ color: mp.brass, transparent: true, opacity: 0.78 })
      )
    );

    // Graduated 360-degree inlaid brass astrolabe circle + orthogonal crosshairs
    const astroR = HALF * 0.86;
    const astroRing = new THREE.Mesh(
      new THREE.RingGeometry(astroR - 0.07, astroR, 96),
      new THREE.MeshBasicMaterial({ color: mp.brass, side: THREE.DoubleSide, transparent: true, opacity: 0.62, depthWrite: false })
    );
    astroRing.rotation.x = -Math.PI / 2;
    astroRing.position.y = 0.042;
    stageGroup.add(astroRing);

    const dialPts = [
      new THREE.Vector3(-astroR, 0.044, 0), new THREE.Vector3(astroR, 0.044, 0),
      new THREE.Vector3(0, 0.044, -astroR), new THREE.Vector3(0, 0.044, astroR),
    ];
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const r0 = astroR * (i % 9 === 0 ? 0.91 : 0.96);
      dialPts.push(
        new THREE.Vector3(Math.cos(a) * r0, 0.044, Math.sin(a) * r0),
        new THREE.Vector3(Math.cos(a) * astroR, 0.044, Math.sin(a) * astroR)
      );
    }
    stageGroup.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(dialPts),
        new THREE.LineBasicMaterial({ color: mp.brass, transparent: true, opacity: 0.52, depthWrite: false })
      )
    );

    this.engine.contentGroup.add(stageGroup);

    const wTag = new THREE.Group();
    wTag.position.set(-HALF + 0.5, 0.25, -HALF + 0.5);
    this.engine.addLabel(wTag, t("scene.wSlicePlane"), {
      subText: `w = ${wVal.toFixed(2)}`,
      priority: 26,
      cssClasses: ["is-container"],
      offsetY: 0.2,
    });
    this.engine.contentGroup.add(wTag);

    // 2. Optical-Glass Fresnel Hypersphere Cross-Sections + Dual Brass Meridian Gimbals
    const brassRingMat = this._buildBrassMaterial(mp.brassLight, { roughness: 0.26, metalness: 0.82, opacity: 0.94 });
    sections.forEach((sec, idx) => {
      const center = safeVec3(sec.center);
      const pos =
        center.lengthSq() > 0.01
          ? center
          : new THREE.Vector3((idx - (sections.length - 1) * 0.5) * 3.4, 1.2, 0);
      const radius = Math.max(0.05, Number(sec.radius_at_w) || 0);
      const visible = sec.visible !== false && radius > 0.08;
      const color = new THREE.Color(sec.color || "#5a466e").lerp(new THREE.Color(mp.brass), 0.22);

      const group = new THREE.Group();
      group.position.copy(pos);

      if (visible) {
        const sphereGeo = new THREE.SphereGeometry(radius, 36, 26);
        const sphere = new THREE.Mesh(
          sphereGeo,
          new THREE.MeshPhysicalMaterial({
            color,
            roughness: 0.16,
            metalness: 0.08,
            reflectivity: 0.65,
            transparent: true,
            opacity: 0.36,
            depthWrite: false,
          })
        );
        group.add(sphere);

        // Subtle optical rim sheen
        group.add(createFresnelRimMesh(sphereGeo, color, 0.38));

        // Dual orthogonal brass meridian gimbal rings
        const eqRing = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.022, 10, 48), brassRingMat);
        eqRing.rotation.x = Math.PI / 2;
        const merRing = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.015, 8, 44), brassRingMat);
        group.add(eqRing, merRing);

        // Footprint ring projected onto the hyperplane plate
        const foot = new THREE.Mesh(
          new THREE.RingGeometry(radius * 0.94, radius, 40),
          new THREE.MeshBasicMaterial({ color: mp.brass, side: THREE.DoubleSide, transparent: true, opacity: 0.38, depthWrite: false })
        );
        foot.rotation.x = -Math.PI / 2;
        foot.position.y = -pos.y + 0.048;
        group.add(foot);
      } else {
        // Etched compass reticle when entity lies outside current W-slice
        const ghostRing = new THREE.Mesh(
          new THREE.RingGeometry(0.36, 0.4, 32),
          new THREE.MeshBasicMaterial({ color: mp.gridMajor, side: THREE.DoubleSide, transparent: true, opacity: 0.42, depthWrite: false })
        );
        ghostRing.rotation.x = -Math.PI / 2;
        group.add(ghostRing);

        const retPts = [
          new THREE.Vector3(-0.52, 0.005, 0), new THREE.Vector3(-0.28, 0.005, 0),
          new THREE.Vector3(0.28, 0.005, 0), new THREE.Vector3(0.52, 0.005, 0),
          new THREE.Vector3(0, 0.005, -0.52), new THREE.Vector3(0, 0.005, -0.28),
          new THREE.Vector3(0, 0.005, 0.28), new THREE.Vector3(0, 0.005, 0.52),
        ];
        group.add(
          new THREE.LineSegments(
            new THREE.BufferGeometry().setFromPoints(retPts),
            new THREE.LineBasicMaterial({ color: mp.gridMajor, transparent: true, opacity: 0.48, depthWrite: false })
          )
        );
      }

      this.engine.registerEntityGroup(sec.entity_id, group, { nodeData: sec, worldPos: pos });
      this.engine.contentGroup.add(group);

      this.engine.addLabel(group, sec.name || sec.entity_id, {
        subText: visible ? `r=${radius.toFixed(2)}` : t("scene.outsideSlice"),
        priority: visible ? 20 : 10,
        entityId: sec.entity_id,
        offsetY: (visible ? radius : 0.55) + 0.34,
        onClick: () => this.callbacks.onSelectEntity?.(sec.entity_id),
      });
    });
  }

  /* ==========================================================================
   * FRACTAL STREAM OVERLAY (/view/fractal/unfold)
   * ========================================================================== */

  _disposeFractalOverlay() {
    if (this._fractalOverlayGroup) {
      this.engine.removeLabelsForObject?.(this._fractalOverlayGroup);
      this.engine.unregisterOverlayPickablesIn?.(this._fractalOverlayGroup);
      if (this._fractalOverlayGroup.parent) {
        this._fractalOverlayGroup.parent.remove(this._fractalOverlayGroup);
      }
      disposeObject3D(this._fractalOverlayGroup);
      this._fractalOverlayGroup = null;
    }
  }

  renderFractalOverlay(parentEntityId, fractalData) {
    this._disposeFractalOverlay();
    if (!fractalData || !Array.isArray(fractalData.nodes)) {
      this.engine.refreshLabelsNow?.();
      return;
    }

    const anchor = this.engine.getEntityPosition(parentEntityId) || new THREE.Vector3(0, 1.5, 0);
    const rootGroup = new THREE.Group();
    rootGroup.name = "fractal_stream_overlay";
    rootGroup.position.copy(anchor).add(new THREE.Vector3(0, 2.0, 0));

    const posMap = new Map();
    const depthRadii = new Map();

    for (const fn of fractalData.nodes) {
      const c = safeVec3(fn.coords);
      const depth = Math.max(1, String(fn.node_path || "0").split("/").filter(Boolean).length);
      const p = new THREE.Vector3(c.x * 2.1, depth * 0.88 + c.y * 0.65, c.z * 2.1);
      posMap.set(fn.node_path, p);

      const radial = Math.hypot(p.x, p.z);
      depthRadii.set(depth, Math.max(depthRadii.get(depth) || 0.75, radial));

      const r = Math.max(0.08, Math.min(0.18, (Number(fn.scale) || 0.45) * 0.24));
      const isOverride = Boolean(fn.overridden);
      const accentHex = isOverride ? 0xe8a838 : 0x62d4e4;
      const mat = new THREE.MeshStandardMaterial({
        color: accentHex,
        emissive: accentHex,
        emissiveIntensity: isOverride ? 0.65 : 0.42,
        roughness: 0.22,
        metalness: 0.18,
      });
      const orb = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat);
      orb.position.copy(p);
      rootGroup.add(orb);

      // Delicate concentric micro-ring halo around each fractal node
      const microRingGeo = new THREE.TorusGeometry(r * 1.95, 0.012, 8, 28);
      microRingGeo.rotateX(Math.PI / 2);
      const microRingMat = new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: isOverride ? 0.68 : 0.36,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const microRing = new THREE.Mesh(microRingGeo, microRingMat);
      orb.add(microRing);

      this.engine.addLabel(orb, fn.label || fn.node_path, {
        subText: isOverride ? t("scene.overrideTag") : `s=${Number(fn.scale ?? 0.5).toFixed(2)}`,
        title: `${fn.label || fn.node_path} (${fn.node_path})`,
        priority: isOverride ? 18 : 6,
        labelTier: "fractal",
        offsetY: r + 0.22,
      });
    }

    // Concentric telescopic glowing rings per fractal depth tier
    for (const [depth, ringR] of depthRadii.entries()) {
      const tierY = depth * 0.88;
      const ringGeo = new THREE.TorusGeometry(Math.max(0.65, ringR + 0.25), 0.014, 10, 64);
      ringGeo.rotateX(Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: depth % 2 === 0 ? 0x8f7ce6 : 0x52c8dc,
        transparent: true,
        opacity: Math.max(0.16, 0.42 - depth * 0.05),
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const tierRing = new THREE.Mesh(ringGeo, ringMat);
      tierRing.position.y = tierY;
      rootGroup.add(tierRing);
    }

    // Delicate additive connecting filaments
    for (const edge of fractalData.edges || []) {
      const a = posMap.get(edge.parent);
      const b = posMap.get(edge.child);
      if (!a || !b) continue;
      const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({
          color: 0x58cce0,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      rootGroup.add(line);
    }

    // Tether filament to parent entity
    const tether = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -2.0, 0), new THREE.Vector3(0, 0.88, 0)]),
      new THREE.LineDashedMaterial({
        color: 0x58cce0,
        dashSize: 0.18,
        gapSize: 0.14,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    tether.computeLineDistances();
    rootGroup.add(tether);

    this._fractalOverlayGroup = rootGroup;
    this.engine.overlayGroup.add(rootGroup);
    this.engine.refreshLabelsNow();
  }

  /* ==========================================================================
   * IN-SITU OVERLAYS ON CONTINUOUS 3D WORLD (Worldline Extrusion & Branch Shadows)
   * ========================================================================== */

  dispose() {
    this._disposeWorldlineOverlay();
    this._disposeBranchShadowOverlay();
    this._disposeFractalOverlay();
    if (typeof this._unsubscribeTheme === "function") {
      this._unsubscribeTheme();
      this._unsubscribeTheme = null;
    }
  }

  _refreshInSituOverlaysForTheme() {
    if (this._lastLens === "multiverse" || String(this._lastLens || "").startsWith("slice:")) return;
    if (this._worldlineExtrusionEnabled && this._lastWorldlineSliceData) {
      this.setWorldlineExtrusion(true, this._lastWorldlineSliceData);
    }
    if (this._branchShadowsEnabled && this._lastBranchShadowEntries) {
      this.setBranchShadows(true, this._lastBranchShadowEntries);
    }
  }

  _disposeWorldlineOverlay() {
    for (const fn of this._worldlinePulseUpdaters) {
      this.engine.removePulseUpdater?.(fn);
    }
    this._worldlinePulseUpdaters = [];

    if (this._worldlineOverlayGroup) {
      this.engine.removeLabelsForObject?.(this._worldlineOverlayGroup);
      this.engine.unregisterOverlayPickablesIn?.(this._worldlineOverlayGroup);
      if (this._worldlineOverlayGroup.parent) {
        this._worldlineOverlayGroup.parent.remove(this._worldlineOverlayGroup);
      }
      disposeObject3D(this._worldlineOverlayGroup);
      this._worldlineOverlayGroup = null;
    }
  }

  _disposeBranchShadowOverlay() {
    for (const fn of this._branchShadowPulseUpdaters) {
      this.engine.removePulseUpdater?.(fn);
    }
    this._branchShadowPulseUpdaters = [];

    if (this._branchShadowGroup) {
      this.engine.removeLabelsForObject?.(this._branchShadowGroup);
      this.engine.unregisterOverlayPickablesIn?.(this._branchShadowGroup);
      if (this._branchShadowGroup.parent) {
        this._branchShadowGroup.parent.remove(this._branchShadowGroup);
      }
      disposeObject3D(this._branchShadowGroup);
      this._branchShadowGroup = null;
    }
  }

  setWorldlineExtrusion(enabled, sliceData = null) {
    this._disposeWorldlineOverlay();

    if (!enabled) {
      this._worldlineExtrusionEnabled = false;
      this._lastWorldlineSliceData = null;
      this.engine.refreshLabelsNow?.();
      return;
    }

    this._worldlineExtrusionEnabled = true;
    this._lastWorldlineSliceData = sliceData;

    const points = Array.isArray(sliceData?.points) ? sliceData.points : [];
    const segments = Array.isArray(sliceData?.segments) ? sliceData.segments : [];
    if (points.length === 0 && segments.length === 0) {
      this.engine.refreshLabelsNow?.();
      return;
    }

    const mp = this._getMuseumInstrumentPalette();
    const overlayRoot = new THREE.Group();
    overlayRoot.name = "worldline_extrusion_overlay";

    // Compute adaptive vertical time scaling anchored to real terrain surface at t = 0
    let tMin = Infinity;
    let tMax = -Infinity;
    const recordT = (val) => {
      const n = Number(val);
      if (Number.isFinite(n)) {
        tMin = Math.min(tMin, n);
        tMax = Math.max(tMax, n);
      }
    };
    for (const pt of points) recordT(pt?.t);
    for (const seg of segments) {
      if (Array.isArray(seg?.from) && seg.from.length >= 3) recordT(seg.from[2]);
      if (Array.isArray(seg?.to) && seg.to.length >= 3) recordT(seg.to[2]);
    }
    if (!Number.isFinite(tMin) || !Number.isFinite(tMax)) {
      tMin = 0;
      tMax = 10;
    }

    const tSpanRaw = Math.max(0.001, tMax - tMin);
    const tBase = tMin >= 0 && tMax <= 80 ? 0 : tMin;
    const contentR = Number(this.engine._contentRadius) || 12;
    const targetRise = THREE.MathUtils.clamp(contentR * 0.46, 5.5, 16.0);
    const maxOffset = Math.max(1.0, Math.abs(tMax - tBase), Math.abs(tMin - tBase), tSpanRaw);
    const tScale = THREE.MathUtils.clamp(targetRise / maxOffset, 0.25, 1.35);

    const resolveSurfaceAnchoredPos = (rawX, rawY, rawZ, rawT, entityId = null) => {
      let hx = Number(rawX);
      let hy = Number(rawY);
      let hz = rawZ !== undefined && rawZ !== null ? Number(rawZ) : NaN;
      hx = Number.isFinite(hx) ? hx : 0;
      hy = Number.isFinite(hy) ? hy : 0;
      if (!Number.isFinite(hz)) {
        hz = hy;
      }

      // If coordinates are zeroed, fall back to the entity's rendered main-world footprint
      if (Math.hypot(hx, hz) < 1e-4 && entityId) {
        const rendered = this.engine.getEntityPosition?.(entityId);
        if (rendered) {
          hx = rendered.x;
          hz = rendered.z;
        }
      }

      const nt = Number.isFinite(Number(rawT)) ? Number(rawT) : tBase;
      const sampled = this._sampleSurfaceHeight(hx, hz);
      const groundY = sampled !== null ? sampled : 0;
      const elevation = (nt - tBase) * tScale;
      return {
        pos: new THREE.Vector3(hx, groundY + elevation + 0.08, hz),
        groundY,
        tVal: nt,
      };
    };

    // 1. Worldline Ribbons (brushed bronze / archival metallic tubes) & Retrograde Vermilion Pulses
    const unitScale = THREE.MathUtils.clamp(contentR / 18, 0.78, 1.45);
    const ribbonRadius = 0.032 * unitScale;

    const extractSegEndpoint = (ep, fallbackZ) => {
      if (Array.isArray(ep)) {
        return { x: ep[0], y: ep[1], z: fallbackZ, t: ep[2] };
      }
      if (ep && typeof ep === "object") {
        return {
          x: ep.x ?? ep[0],
          y: ep.y ?? ep[1],
          z: ep.z !== undefined ? ep.z : fallbackZ,
          t: ep.t ?? ep[2],
        };
      }
      return null;
    };

    for (const seg of segments) {
      if (!seg) continue;
      const fromZ = seg.from_z !== undefined ? seg.from_z : seg.z;
      const toZ = seg.to_z !== undefined ? seg.to_z : seg.z;
      const epA = extractSegEndpoint(seg.from, fromZ);
      const epB = extractSegEndpoint(seg.to, toZ);
      if (!epA || !epB) continue;
      const a = resolveSurfaceAnchoredPos(epA.x, epA.y, epA.z, epA.t, seg.entity_id);
      const b = resolveSurfaceAnchoredPos(epB.x, epB.y, epB.z, epB.t, seg.entity_id);
      if (a.pos.distanceTo(b.pos) < 0.005) continue;

      const mid = a.pos.clone().lerp(b.pos, 0.5);
      // Subtle arch when horizontal displacement is large so ribbon reads cleanly above ridges
      const horizDist = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
      if (horizDist > 0.6) {
        const midGround = this._sampleSurfaceHeight(mid.x, mid.z);
        if (midGround !== null && mid.y < midGround + 0.28) {
          mid.y = midGround + 0.28;
        }
      }

      if (seg.retrograde) {
        const { line, curve, material } = createDashedCurve(
          [a.pos, mid, b.pos],
          mp.crimson,
          0.22 * unitScale,
          0.13 * unitScale,
          0.94
        );
        material.depthWrite = false;
        overlayRoot.add(line);
        addArrowCone(overlayRoot, curve.getPoint(0.78), curve.getTangent(0.78), mp.crimson, 0.16 * unitScale);
        const updater = (_dt, elapsed) => {
          material.opacity = 0.52 + 0.44 * (0.5 + 0.5 * Math.sin(elapsed * 4.0));
        };
        const registered = this.engine.addPulseUpdater?.(updater);
        if (registered) this._worldlinePulseUpdaters.push(registered);
      } else {
        const baseTint = new THREE.Color(seg.color || "#6f5838").lerp(new THREE.Color(mp.brass), 0.52).getHex();
        const curve = new THREE.CatmullRomCurve3([a.pos, mid, b.pos]);
        const ribbonGeo = new THREE.TubeGeometry(curve, 28, ribbonRadius, 8, false);
        const ribbonMat = this._buildBrassMaterial(baseTint, {
          roughness: 0.32,
          metalness: 0.68,
          opacity: 0.9,
        });
        const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
        overlayRoot.add(ribbonMesh);
        addArrowCone(overlayRoot, curve.getPoint(0.82), curve.getTangent(0.82), mp.brassLight, 0.135 * unitScale);
      }
    }

    // 2. Octahedral Brass Markers + Ultra-fine Dashed Plumb-lines Back to Real Terrain Surface
    const plumbPts = [];
    const footprintOffsets = [];
    const markerGroups = [];
    const markerRadius = 0.13 * unitScale;
    const collarMat = this._buildBrassMaterial(mp.brassLight, {
      roughness: 0.28,
      metalness: 0.82,
      opacity: 0.94,
    });
    const octGeo = new THREE.OctahedronGeometry(markerRadius, 0);
    const collarGeo = new THREE.TorusGeometry(markerRadius * 1.38, 0.014 * unitScale, 8, 24);
    collarGeo.rotateX(Math.PI / 2);

    // Track per-entity endpoints so labels stay crisp and uncluttered
    const entityPointCounts = new Map();
    for (const pt of points) {
      if (!pt) continue;
      const eid = pt.entity_id || "";
      entityPointCounts.set(eid, (entityPointCounts.get(eid) || 0) + 1);
    }
    const entitySeenIndex = new Map();

    for (const pt of points) {
      if (!pt) continue;
      const eid = pt.entity_id || null;
      const seenIdx = entitySeenIndex.get(eid || "") || 0;
      entitySeenIndex.set(eid || "", seenIdx + 1);
      const totalForEnt = entityPointCounts.get(eid || "") || 1;
      const isEndpoint = seenIdx === 0 || seenIdx === totalForEnt - 1;

      const { pos, groundY, tVal } = resolveSurfaceAnchoredPos(pt.x, pt.y, pt.z, pt.t, eid);
      const markerColor = pt.retrograde
        ? mp.crimson
        : new THREE.Color(pt.color || "#8b6d3c").lerp(new THREE.Color(mp.brassLight), 0.42).getHex();

      const markerGroup = new THREE.Group();
      markerGroup.position.copy(pos);

      const coreMat = this._buildBrassMaterial(markerColor, {
        roughness: 0.3,
        metalness: 0.62,
        opacity: 0.96,
      });
      const coreMesh = new THREE.Mesh(octGeo.clone(), coreMat);
      const collarMesh = new THREE.Mesh(collarGeo.clone(), collarMat.clone());
      markerGroup.add(coreMesh, collarMesh);
      overlayRoot.add(markerGroup);
      markerGroups.push(markerGroup);

      if (eid) {
        this.engine.registerOverlayPickable?.(markerGroup, {
          entityId: eid,
          onClick: () => this.callbacks.onSelectEntity?.(eid),
        });
      }

      // Drop ultra-fine dashed plumb-line to real terrain surface
      const dropStartY = pos.y - markerRadius * 1.05;
      const dropEndY = groundY + 0.04;
      if (Math.abs(dropStartY - dropEndY) > 0.12) {
        plumbPts.push(new THREE.Vector3(pos.x, dropStartY, pos.z), new THREE.Vector3(pos.x, dropEndY, pos.z));
        footprintOffsets.push({ x: pos.x, y: groundY + 0.045, z: pos.z, retro: Boolean(pt.retrograde) });
      }

      if (isEndpoint || pt.retrograde || (eid && eid === this.engine.selectedEntityId)) {
        const displayName = pt.name || eid || `t=${tVal.toFixed(1)}`;
        this.engine.addLabel(markerGroup, displayName, {
          subText: `t=${tVal.toFixed(1)}${pt.retrograde ? " · retro" : ""}`,
          title: `${displayName} (t=${tVal.toFixed(2)})`,
          priority: pt.retrograde ? 20 : isEndpoint ? 14 : 10,
          labelTier: isEndpoint || pt.retrograde ? "standard" : "minor",
          entityId: eid,
          offsetY: markerRadius * 2.1,
          onClick: eid ? () => this.callbacks.onSelectEntity?.(eid) : null,
        });
      }
    }

    octGeo.dispose();
    collarGeo.dispose();
    collarMat.dispose();

    if (plumbPts.length > 0) {
      const plumbGeo = new THREE.BufferGeometry().setFromPoints(plumbPts);
      const plumbMat = new THREE.LineDashedMaterial({
        color: mp.brass,
        dashSize: 0.11 * unitScale,
        gapSize: 0.13 * unitScale,
        transparent: true,
        opacity: mp.isDark ? 0.30 : 0.36,
        depthWrite: false,
      });
      const plumbLines = new THREE.LineSegments(plumbGeo, plumbMat);
      plumbLines.computeLineDistances();
      overlayRoot.add(plumbLines);
    }

    // Subtle engraved brass footprint rings + pin beads on real terrain surface (z-fight guarded)
    const footSeen = new Set();
    for (const fp of footprintOffsets) {
      const fKey = `${Math.round(fp.x * 5)},${Math.round(fp.z * 5)}`;
      if (footSeen.has(fKey)) continue;
      footSeen.add(fKey);
      const ringGeo = new THREE.RingGeometry(0.095 * unitScale, 0.135 * unitScale, 20);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: fp.retro ? mp.crimson : mp.brass,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: mp.isDark ? 0.34 : 0.42,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.set(fp.x, fp.y + 0.01, fp.z);
      ringMesh.renderOrder = 12;
      overlayRoot.add(ringMesh);

      const pinGeo = new THREE.CircleGeometry(0.032 * unitScale, 12);
      pinGeo.rotateX(-Math.PI / 2);
      const pinMat = new THREE.MeshBasicMaterial({
        color: fp.retro ? mp.crimson : mp.brassLight,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: mp.isDark ? 0.52 : 0.6,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const pinMesh = new THREE.Mesh(pinGeo, pinMat);
      pinMesh.position.set(fp.x, fp.y + 0.014, fp.z);
      pinMesh.renderOrder = 13;
      overlayRoot.add(pinMesh);
    }

    // Gentle camera-distance readability scaling for octahedral markers
    if (markerGroups.length > 0) {
      const refDist = Math.max(12, contentR * 1.85);
      const lodUpdater = () => {
        const camPos = this.engine.camera?.position;
        if (!camPos) return;
        for (const mg of markerGroups) {
          const dist = camPos.distanceTo(mg.position);
          const s = THREE.MathUtils.clamp(Math.pow(dist / refDist, 0.32), 0.84, 1.38);
          mg.scale.setScalar(s);
        }
      };
      const registered = this.engine.addPulseUpdater?.(lodUpdater);
      if (registered) this._worldlinePulseUpdaters.push(registered);
    }

    this._worldlineOverlayGroup = overlayRoot;
    this.engine.overlayGroup.add(overlayRoot);
    this.engine.refreshLabelsNow?.();
  }

  _normalizeBranchShadowEntries(shadowEntries) {
    if (!shadowEntries) return [];

    let rawList = [];
    if (Array.isArray(shadowEntries)) {
      rawList = shadowEntries;
    } else if (typeof shadowEntries === "object") {
      if (Array.isArray(shadowEntries.shadows)) rawList = shadowEntries.shadows;
      else if (Array.isArray(shadowEntries.entries)) rawList = shadowEntries.entries;
      else if (Array.isArray(shadowEntries.branches)) rawList = shadowEntries.branches;
    }

    const normalized = [];
    const pushItem = (item, parentBranch = null) => {
      if (!item || typeof item !== "object") return;
      const branchId = String(
        item.branch_id ?? item.branchId ?? parentBranch?.branch_id ?? parentBranch?.branchId ?? item.id ?? ""
      ).trim();
      if (!branchId) return;

      const branchLabel = String(
        item.branch_label ??
          item.branchLabel ??
          parentBranch?.label ??
          parentBranch?.name ??
          item.label ??
          branchId
      ).trim();

      const entityId = item.entity_id ?? item.entityId ?? null;
      const entityName = String(item.entity_name ?? item.entityName ?? item.name ?? "").trim();

      const finiteOr = (v, fb = 0) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : fb;
      };
      let coords = null;
      let is2DCoords = false;
      if (Array.isArray(item.coords) && item.coords.length >= 2) {
        is2DCoords = item.coords.length === 2;
        coords = [finiteOr(item.coords[0]), finiteOr(item.coords[1]), is2DCoords ? finiteOr(item.coords[1]) : finiteOr(item.coords[2])];
      } else if (Array.isArray(item.position) && item.position.length >= 2) {
        is2DCoords = item.position.length === 2;
        coords = [finiteOr(item.position[0]), finiteOr(item.position[1]), is2DCoords ? finiteOr(item.position[1]) : finiteOr(item.position[2])];
      } else if (item.x !== undefined || item.z !== undefined) {
        coords = [finiteOr(item.x), finiteOr(item.y), item.z !== undefined ? finiteOr(item.z) : finiteOr(item.y)];
      } else if (Array.isArray(item.spatial_anchor?.coords) && item.spatial_anchor.coords.length >= 2) {
        const sc = item.spatial_anchor.coords;
        is2DCoords = sc.length === 2;
        coords = [finiteOr(sc[0]), finiteOr(sc[1]), is2DCoords ? finiteOr(sc[1]) : finiteOr(sc[2])];
      }

      normalized.push({
        branchId,
        branchLabel,
        entityId: entityId ? String(entityId) : null,
        entityName: entityName && entityName !== branchLabel ? entityName : "",
        coords,
        summary: String(item.summary ?? item.note ?? parentBranch?.summary ?? "").trim(),
      });
    };

    for (const entry of rawList) {
      if (!entry || typeof entry !== "object") continue;
      const nested = Array.isArray(entry.entities)
        ? entry.entities
        : Array.isArray(entry.nodes)
        ? entry.nodes
        : Array.isArray(entry.landmarks)
        ? entry.landmarks
        : null;
      if (nested && nested.length > 0) {
        for (const sub of nested) pushItem(sub, entry);
      } else {
        pushItem(entry, null);
      }
    }

    // Cap to at most 5 well-distributed shadows, prioritizing distinct branches first
    const MAX_SHADOWS = 5;
    if (normalized.length <= MAX_SHADOWS) return normalized;

    const selected = [];
    const seenBranches = new Set();
    for (const item of normalized) {
      if (selected.length >= MAX_SHADOWS) break;
      if (!seenBranches.has(item.branchId)) {
        seenBranches.add(item.branchId);
        selected.push(item);
      }
    }
    for (const item of normalized) {
      if (selected.length >= MAX_SHADOWS) break;
      if (!selected.includes(item)) selected.push(item);
    }
    return selected;
  }

  setBranchShadows(enabled, shadowEntries = null) {
    this._disposeBranchShadowOverlay();

    if (!enabled) {
      this._branchShadowsEnabled = false;
      this._lastBranchShadowEntries = null;
      this.engine.refreshLabelsNow?.();
      return;
    }

    this._branchShadowsEnabled = true;
    this._lastBranchShadowEntries = shadowEntries;

    const entries = this._normalizeBranchShadowEntries(shadowEntries);
    if (entries.length === 0) {
      this.engine.refreshLabelsNow?.();
      return;
    }

    const isDark = this.engine.theme === "dark";
    // Museum charred-ink & silverpoint low-saturation palette (strictly NO neon / NO additive glow)
    const inkPalette = isDark
      ? {
          inkBody: 0x3f4852,
          inkCore: 0x525d69,
          silverEdge: 0xb6bfc9,
          washHalo: 0x7c8794,
          tether: 0x9aa4b0,
        }
      : {
          inkBody: 0x2d2924,
          inkCore: 0x45403a,
          silverEdge: 0x7d848b,
          washHalo: 0x3b352e,
          tether: 0x6b665e,
        };

    const overlayRoot = new THREE.Group();
    overlayRoot.name = "branch_shadows_overlay";

    const contentR = Number(this.engine._contentRadius) || 12;
    const unitScale = THREE.MathUtils.clamp(contentR / 16, 0.82, 1.55);
    const occupiedSpots = [];
    const shadowAnimEntries = [];

    entries.forEach((entry, idx) => {
      const mainEntityPos = entry.entityId ? this.engine.getEntityPosition?.(entry.entityId) : null;

      let sx = 0;
      let sz = 0;
      if (entry.coords) {
        sx = entry.coords[0];
        sz = entry.coords[2];
      } else if (mainEntityPos) {
        const angle = idx * 2.399963229728653 + 0.65;
        const offsetDist = 1.65 * unitScale;
        sx = mainEntityPos.x + Math.cos(angle) * offsetDist;
        sz = mainEntityPos.z + Math.sin(angle) * offsetDist;
      } else {
        const angle = (idx / Math.max(1, entries.length)) * Math.PI * 2 + 0.45;
        const ringR = Math.min(contentR * 0.55, 8.5);
        sx = Math.cos(angle) * ringR;
        sz = Math.sin(angle) * ringR;
      }

      // Gentle de-overlap nudge if two branch shadows land on identical coordinates
      for (const prev of occupiedSpots) {
        if (Math.hypot(sx - prev.x, sz - prev.z) < 0.9 * unitScale) {
          const nudgeAngle = idx * 2.399963229728653;
          sx += Math.cos(nudgeAngle) * 1.15 * unitScale;
          sz += Math.sin(nudgeAngle) * 1.15 * unitScale;
        }
      }
      occupiedSpots.push({ x: sx, z: sz });

      const sampledY = this._sampleSurfaceHeight(sx, sz);
      const groundY = sampledY !== null ? sampledY : 0;

      const shadowGroup = new THREE.Group();
      shadowGroup.position.set(sx, groundY, sz);
      shadowGroup.userData.branchId = entry.branchId;

      // 1. Two-tier sumi-e ink ground wash (soft outer mist + deeper inner pool) + fine silverpoint perimeter ring
      const outerWashGeo = new THREE.CircleGeometry(0.86 * unitScale, 32);
      outerWashGeo.rotateX(-Math.PI / 2);
      const outerWashMat = new THREE.MeshBasicMaterial({
        color: inkPalette.washHalo,
        transparent: true,
        opacity: isDark ? 0.08 : 0.10,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const outerWashMesh = new THREE.Mesh(outerWashGeo, outerWashMat);
      outerWashMesh.position.y = 0.045;
      outerWashMesh.renderOrder = 9;
      shadowGroup.add(outerWashMesh);

      const washGeo = new THREE.CircleGeometry(0.56 * unitScale, 28);
      washGeo.rotateX(-Math.PI / 2);
      const washMat = new THREE.MeshBasicMaterial({
        color: inkPalette.washHalo,
        transparent: true,
        opacity: isDark ? 0.16 : 0.20,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const washMesh = new THREE.Mesh(washGeo, washMat);
      washMesh.position.y = 0.05;
      washMesh.renderOrder = 10;
      shadowGroup.add(washMesh);

      const haloRingGeo = new THREE.RingGeometry(0.60 * unitScale, 0.645 * unitScale, 32);
      haloRingGeo.rotateX(-Math.PI / 2);
      const haloRingMat = new THREE.MeshBasicMaterial({
        color: inkPalette.silverEdge,
        transparent: true,
        opacity: isDark ? 0.36 : 0.42,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const haloRing = new THREE.Mesh(haloRingGeo, haloRingMat);
      haloRing.position.y = 0.056;
      haloRing.renderOrder = 11;
      shadowGroup.add(haloRing);

      // 2. Stepped archival plinth + translucent charred-ink spire silhouette
      const plinthH = 0.12 * unitScale;
      const plinthGeo = new THREE.CylinderGeometry(0.38 * unitScale, 0.44 * unitScale, plinthH, 6);
      const plinthMat = new THREE.MeshStandardMaterial({
        color: inkPalette.inkBody,
        roughness: 0.95,
        metalness: 0.04,
        transparent: true,
        opacity: isDark ? 0.24 : 0.22,
        depthWrite: false,
      });
      const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
      plinthMesh.position.y = plinthH * 0.5 + 0.055;
      shadowGroup.add(plinthMesh);

      const spireH = 1.38 * unitScale;
      const spireGeo = new THREE.CylinderGeometry(0.095 * unitScale, 0.33 * unitScale, spireH, 6);
      const spireMat = new THREE.MeshStandardMaterial({
        color: inkPalette.inkBody,
        roughness: 0.94,
        metalness: 0.05,
        transparent: true,
        opacity: isDark ? 0.26 : 0.23,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const spireMesh = new THREE.Mesh(spireGeo, spireMat);
      spireMesh.position.y = plinthH + spireH * 0.5 + 0.055;
      shadowGroup.add(spireMesh);

      // Inner ink core for layered sumi-e depth
      const coreBaseY = plinthH + spireH * 0.56 + 0.055;
      const coreGeo = new THREE.OctahedronGeometry(0.20 * unitScale, 0);
      const coreMat = new THREE.MeshStandardMaterial({
        color: inkPalette.inkCore,
        roughness: 0.88,
        metalness: 0.08,
        transparent: true,
        opacity: isDark ? 0.35 : 0.31,
        depthWrite: false,
      });
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      coreMesh.position.y = coreBaseY;
      shadowGroup.add(coreMesh);

      // 3. Silverpoint fine outlines (crisp EdgesGeometry contours + waist compass hairline)
      const spireOutlineMat = new THREE.LineBasicMaterial({
        color: inkPalette.silverEdge,
        transparent: true,
        opacity: isDark ? 0.54 : 0.50,
        depthWrite: false,
      });
      const spireOutline = new THREE.LineSegments(new THREE.EdgesGeometry(spireGeo), spireOutlineMat);
      spireOutline.position.copy(spireMesh.position);
      shadowGroup.add(spireOutline);

      const coreOutline = new THREE.LineSegments(
        new THREE.EdgesGeometry(coreGeo),
        new THREE.LineBasicMaterial({
          color: inkPalette.silverEdge,
          transparent: true,
          opacity: isDark ? 0.44 : 0.40,
          depthWrite: false,
        })
      );
      coreOutline.position.copy(coreMesh.position);
      shadowGroup.add(coreOutline);

      const waistGeo = new THREE.TorusGeometry(0.32 * unitScale, 0.008 * unitScale, 6, 32);
      waistGeo.rotateX(Math.PI / 2);
      const waistRing = new THREE.Mesh(
        waistGeo,
        new THREE.MeshBasicMaterial({
          color: inkPalette.silverEdge,
          transparent: true,
          opacity: isDark ? 0.36 : 0.34,
          depthWrite: false,
        })
      );
      waistRing.position.y = coreBaseY;
      shadowGroup.add(waistRing);

      shadowAnimEntries.push({
        group: shadowGroup,
        coreMesh,
        coreOutline,
        coreBaseY,
        spireOutlineMat,
        phase: idx * 1.15,
      });

      // 4. Ultra-faint vertical drop-shadow axis line
      const axisGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.05, 0),
        new THREE.Vector3(0, spireH + 0.32 * unitScale, 0),
      ]);
      const axisLine = new THREE.Line(
        axisGeo,
        new THREE.LineDashedMaterial({
          color: inkPalette.tether,
          dashSize: 0.12 * unitScale,
          gapSize: 0.12 * unitScale,
          transparent: true,
          opacity: isDark ? 0.3 : 0.34,
          depthWrite: false,
        })
      );
      axisLine.computeLineDistances();
      shadowGroup.add(axisLine);

      // 5. Optional faint silverpoint echo curve connecting to the main-world counterpart entity
      if (mainEntityPos && Math.hypot(mainEntityPos.x - sx, mainEntityPos.z - sz) > 0.35) {
        const p0 = new THREE.Vector3(mainEntityPos.x, mainEntityPos.y + 0.2, mainEntityPos.z);
        const p2 = new THREE.Vector3(sx, groundY + spireH * 0.62, sz);
        const mid = p0.clone().lerp(p2, 0.5);
        mid.y = Math.max(p0.y, p2.y) + Math.min(2.2, p0.distanceTo(p2) * 0.18 + 0.35);
        const echoCurve = new THREE.CatmullRomCurve3([p0, mid, p2]);
        const echoLine = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(echoCurve.getPoints(28)),
          new THREE.LineDashedMaterial({
            color: inkPalette.tether,
            dashSize: 0.18 * unitScale,
            gapSize: 0.16 * unitScale,
            transparent: true,
            opacity: isDark ? 0.28 : 0.32,
            depthWrite: false,
          })
        );
        echoLine.computeLineDistances();
        overlayRoot.add(echoLine);
      }

      overlayRoot.add(shadowGroup);

      // Clickable 3D pickable + clickable archival CSS2D label -> onSelectBranch(branchId)
      const onSelectBranch = () => {
        this.callbacks.onSelectBranch?.(entry.branchId, entry);
      };
      this.engine.registerOverlayPickable?.(shadowGroup, {
        branchId: entry.branchId,
        entityId: entry.entityId,
        onClick: onSelectBranch,
      });

      const subText = entry.entityName || entry.summary || "";
      this.engine.addLabel(shadowGroup, entry.branchLabel, {
        subText,
        title: `${entry.branchLabel}${subText ? ` · ${subText}` : ""}`,
        priority: 16,
        labelTier: "standard",
        cssClasses: ["is-ghost"],
        offsetY: spireH + 0.36 * unitScale,
        onClick: onSelectBranch,
      });
    });

    // Dignified slow ink-breath & camera-distance silverpoint readability (zero neon flash)
    if (shadowAnimEntries.length > 0) {
      const refDist = Math.max(12, contentR * 1.75);
      const baseOutlineOpacity = isDark ? 0.54 : 0.50;
      const breathAmp = 0.024 * unitScale;
      const shadowUpdater = (_dt, elapsed) => {
        const camPos = this.engine.camera?.position;
        for (const item of shadowAnimEntries) {
          const dy = Math.sin(elapsed * 1.25 + item.phase) * breathAmp;
          item.coreMesh.position.y = item.coreBaseY + dy;
          item.coreOutline.position.y = item.coreBaseY + dy;
          if (camPos) {
            const dist = camPos.distanceTo(item.group.position);
            const scaleFactor = THREE.MathUtils.clamp(Math.pow(dist / refDist, 0.24), 0.9, 1.28);
            item.group.scale.setScalar(scaleFactor);
            item.spireOutlineMat.opacity = THREE.MathUtils.clamp(
              baseOutlineOpacity * (0.92 + 0.18 * (dist / refDist)),
              0.38,
              0.72
            );
          }
        }
      };
      const registered = this.engine.addPulseUpdater?.(shadowUpdater);
      if (registered) this._branchShadowPulseUpdaters.push(registered);
    }

    this._branchShadowGroup = overlayRoot;
    this.engine.overlayGroup.add(overlayRoot);
    this.engine.refreshLabelsNow?.();
  }
}
