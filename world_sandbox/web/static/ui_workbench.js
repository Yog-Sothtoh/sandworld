/**
 * WorldSandbox V3 — Four-Tab Collapsible Workbench UI (Zone A)
 * Tabs: Inspect | Audit | Writer | Build (full zh-CN / EN i18n)
 * 100% self-describing from REST API payloads, zero hardcoded types or raw JSON dumps.
 */

import { t, tReceipt, tTruth, tPrecision, tRegime } from "./i18n.js";

function esc(val) {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function fmtNum(v, digits = 2) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(digits) : "0.00";
}

function receiptTone(status) {
  switch (status) {
    case "verified":
    case "coinductive_streaming":
      return "sage";
    case "assumed_by_axiom":
    case "schematic":
    case "approximate":
    case "bounded":
      return "amber";
    case "counterexample":
    case "cyclic_fixedpoint":
    case "budget_exceeded":
    case "unsupported":
      return "crimson";
    default:
      return "neutral";
  }
}

function truthTone(val) {
  const v = String(val || "unknown").toLowerCase();
  if (v === "true") return "sage";
  if (v === "false") return "crimson";
  if (v === "both" || v === "paraconsistent_both") return "amber";
  return "neutral";
}

function formatReadableValue(val) {
  if (val === null || val === undefined) return "—";
  if (typeof val === "boolean") return val ? "true" : "false";
  if (typeof val === "number") return Number.isInteger(val) ? String(val) : fmtNum(val);
  if (typeof val === "string") return val;
  if (Array.isArray(val)) return val.map(formatReadableValue).join(", ");
  if (typeof val === "object") {
    return Object.entries(val)
      .map(([k, v]) => `${k}: ${formatReadableValue(v)}`)
      .join(" · ");
  }
  return String(val);
}

export class WorkbenchUI {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.activeTab = "inspect";
    this._writerUserT = null;
    this._lastWriterSandboxId = null;

    this.panels = {
      inspect: document.getElementById("panel-inspect"),
      audit: document.getElementById("panel-audit"),
      writer: document.getElementById("panel-writer"),
      build: document.getElementById("panel-build"),
    };
    this.tabButtons = Array.from(document.querySelectorAll("#workbench-tabs .wb-tab"));

    this._bindTabEvents();
  }

  _bindTabEvents() {
    for (const btn of this.tabButtons) {
      btn.addEventListener("click", () => {
        this.setActiveTab(btn.dataset.tab);
      });
    }
  }

  setActiveTab(tabName) {
    if (!this.panels[tabName]) return;
    this.activeTab = tabName;
    for (const btn of this.tabButtons) {
      const isAct = btn.dataset.tab === tabName;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
    }
    for (const [key, panel] of Object.entries(this.panels)) {
      panel.classList.toggle("active", key === tabName);
    }
    this.handlers.onTabChange?.(tabName);
  }

  /* ==========================================================================
   * TAB 1: INSPECT (4-in-1 Entity Lens)
   * ========================================================================== */

  renderInspect({
    sceneData,
    selectedNode,
    entityDetail,
    fractalResult,
    registries = {},
    loading = false,
    selectedEvent = null,
    snapshotEvents = [],
  }) {
    const el = this.panels.inspect;
    if (!el) return;

    const nodes = Array.isArray(sceneData?.nodes) ? sceneData.nodes : [];
    const nameLookup = new Map(nodes.map((n) => [n.id, n.name || n.id]));

    const buildInlineAuditCard = (extraLawCount = 0) => {
      const receipt = sceneData?.receipt || null;
      const status = receipt?.status || "verified";
      const tone = receiptTone(status);
      const activeLawsCount = Array.isArray(sceneData?.active_laws)
        ? sceneData.active_laws.length
        : extraLawCount;
      const assumptionsCount = Array.isArray(receipt?.assumptions) ? receipt.assumptions.length : 0;
      const omissionsCount = Array.isArray(receipt?.omissions) ? receipt.omissions.length : 0;
      return `
        <div class="wb-card wb-audit-inline-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.aspAuditTitle"))}</h3>
            <span class="chip chip-${tone}">${esc(tReceipt(status))}</span>
          </div>
          <div class="chip-row">
            <span class="chip">${esc(t("inspect.auditLawsCount", { n: activeLawsCount }))}</span>
            <span class="chip">${esc(t("inspect.auditAssumptionsCount", { n: assumptionsCount }))}</span>
            ${
              omissionsCount > 0
                ? `<span class="chip chip-amber">${esc(t("inspect.auditOmissionsCount", { n: omissionsCount }))}</span>`
                : ""
            }
          </div>
          <div class="wb-btn-row">
            <button type="button" class="wb-btn wb-btn-sm" data-open-audit="true">${esc(t("inspect.viewFullAudit"))}</button>
          </div>
        </div>
      `;
    };

    const normalizeChapterEntry = (ref) => {
      if (!ref) return null;
      if (typeof ref === "string") {
        const s = ref.trim();
        return s ? { title: s, excerpt: "" } : null;
      }
      if (typeof ref === "object") {
        const title = String(ref.title || ref.label || ref.chapter_title || ref.chapter_id || ref.id || "").trim();
        const excerpt = String(ref.excerpt || ref.text || ref.summary || ref.content || "").trim();
        if (!title && !excerpt) return null;
        return { title: title || "—", excerpt };
      }
      return null;
    };

    const collectRelatedEvents = (targetEntityId) => {
      const pool = [];
      const seen = new Set();
      const push = (ev) => {
        if (!ev || typeof ev !== "object") return;
        const tVal = Number(ev.occurred_at ?? ev.t);
        const key = String(ev.event_id || ev.id || `${ev.label || ""}@${Number.isFinite(tVal) ? tVal : ""}`);
        if (seen.has(key)) return;
        const matchesEntity =
          targetEntityId &&
          (ev.scope_entity_id === targetEntityId ||
            (Array.isArray(ev.participants) && ev.participants.includes(targetEntityId)) ||
            (Array.isArray(ev.entity_ids) && ev.entity_ids.includes(targetEntityId)));
        const isSelected =
          selectedEvent &&
          (String(selectedEvent.id || selectedEvent.event_id || "") === key ||
            (Number.isFinite(tVal) && Number.isFinite(Number(selectedEvent.t ?? selectedEvent.occurred_at)) &&
              Math.abs(tVal - Number(selectedEvent.t ?? selectedEvent.occurred_at)) < 1e-4 &&
              (ev.label || "") === (selectedEvent.label || "")));
        if (!matchesEntity && !isSelected) return;
        seen.add(key);
        pool.push({
          id: key,
          label: ev.label || ev.event_id || (Number.isFinite(tVal) ? `t=${fmtNum(tVal)}` : "Event"),
          t: Number.isFinite(tVal) ? tVal : null,
          description: ev.description || ev.summary || ev.attrs?.excerpt || ev.attrs?.chapter_text || ev.metadata?.chapter_text || "",
          chapter_refs: ev.chapter_refs || ev.attrs?.chapter_refs || ev.metadata?.chapter_refs || [],
          scope_entity_id: ev.scope_entity_id || null,
          isSelected: Boolean(isSelected),
        });
      };
      if (selectedEvent) push(selectedEvent);
      (Array.isArray(sceneData?.active_events) ? sceneData.active_events : []).forEach(push);
      (Array.isArray(snapshotEvents) ? snapshotEvents : []).forEach(push);
      pool.sort((a, b) => (a.isSelected === b.isSelected ? (a.t ?? 0) - (b.t ?? 0) : a.isSelected ? -1 : 1));
      return pool;
    };

    const buildChapterAndEventsCard = (rawEntityAttrs, entityObj, targetEntityId) => {
      const chapters = [];
      const seenCh = new Set();
      const addCh = (rawList) => {
        const arr = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
        for (const item of arr) {
          const norm = normalizeChapterEntry(item);
          if (!norm) continue;
          const k = `${norm.title}::${norm.excerpt.slice(0, 48)}`;
          if (seenCh.has(k)) continue;
          seenCh.add(k);
          chapters.push(norm);
        }
      };
      addCh(rawEntityAttrs?.chapter_refs);
      addCh(entityObj?.chapter_refs);
      addCh(entityDetail?.chapter_refs);
      if (rawEntityAttrs?.chapter_text || rawEntityAttrs?.excerpt) {
        addCh({
          title: rawEntityAttrs.chapter_title || rawEntityAttrs.chapter_id || entityObj?.name || targetEntityId || "",
          excerpt: rawEntityAttrs.chapter_text || rawEntityAttrs.excerpt,
        });
      }
      const relEvents = collectRelatedEvents(targetEntityId);
      for (const ev of relEvents) {
        addCh(ev.chapter_refs);
      }

      if (chapters.length === 0 && relEvents.length === 0) return "";

      return `
        <div class="wb-card wb-chapter-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.chapterCardTitle"))}</h3>
            <span class="chip chip-teal">${chapters.length + relEvents.length}</span>
          </div>
          ${
            chapters.length > 0
              ? `
                <div class="wb-list">
                  ${chapters
                    .map(
                      (ch) => `
                        <div class="wb-list-item wb-chapter-item">
                          <div class="wb-item-top">
                            <span class="wb-item-title">${esc(ch.title)}</span>
                          </div>
                          ${
                            ch.excerpt
                              ? `<div class="wb-chapter-excerpt">${esc(ch.excerpt)}</div>`
                              : ""
                          }
                        </div>
                      `
                    )
                    .join("")}
                </div>
              `
              : ""
          }
          ${
            relEvents.length > 0
              ? `
                <div class="wb-sub-heading">${esc(t("inspect.relatedEventsTitle"))}</div>
                <div class="wb-list">
                  ${relEvents
                    .slice(0, 8)
                    .map(
                      (ev) => `
                        <div class="wb-list-item wb-event-ref-item ${ev.isSelected ? "is-selected-event" : ""}">
                          <div class="wb-item-top">
                            <span class="wb-item-title">${esc(ev.label)}</span>
                            ${
                              ev.t !== null
                                ? `<button type="button" class="chip chip-clickable" data-jump-event-id="${esc(ev.id)}" data-jump-event-t="${esc(ev.t)}">t=${fmtNum(ev.t)}</button>`
                                : ""
                            }
                          </div>
                          ${
                            ev.description
                              ? `<div class="wb-chapter-excerpt">${esc(ev.description)}</div>`
                              : `<div class="wb-item-meta">${esc(t("inspect.noExcerpt"))}</div>`
                          }
                        </div>
                      `
                    )
                    .join("")}
                </div>
              `
              : ""
          }
        </div>
      `;
    };

    if (!selectedNode && !entityDetail) {
      const protagonists = nodes.filter((n) => n.focus_tier === "protagonist" || n.focus_tier === "major");
      const containers = nodes.filter((n) => (n.capabilities || []).some((c) => c.capability_type === "Container"));
      const others = nodes.filter((n) => !protagonists.includes(n) && !containers.includes(n));

      const renderQuickGroup = (title, list) => {
        if (list.length === 0) return "";
        return `
          <div class="wb-card">
            <div class="wb-card-header">
              <h3 class="wb-card-title">${esc(title)}</h3>
              <span class="chip">${list.length}</span>
            </div>
            <div class="chip-row">
              ${list
                .slice(0, 24)
                .map(
                  (n) =>
                    `<button type="button" class="chip chip-clickable" data-select-entity="${esc(n.id)}">${esc(
                      n.observed_form?.label_override || n.name || n.id
                    )}</button>`
                )
                .join("")}
            </div>
          </div>
        `;
      };

      const eventCardHtml = selectedEvent ? buildChapterAndEventsCard({}, {}, null) : "";
      const auditCardHtml = sceneData?.receipt ? buildInlineAuditCard(0) : "";
      el.innerHTML = `
        ${eventCardHtml}
        ${auditCardHtml}
        <div class="wb-empty">${esc(t("inspect.emptyHint"))}</div>
        ${renderQuickGroup(t("inspect.focusEntities"), protagonists)}
        ${renderQuickGroup(t("inspect.containers"), containers)}
        ${renderQuickGroup(t("inspect.entities"), others)}
      `;
      this._wireEntityLinks(el);
      el.querySelectorAll("[data-open-audit]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (this.handlers.onOpenAudit) this.handlers.onOpenAudit();
          else this.setActiveTab("audit");
        });
      });
      return;
    }

    if (loading && !entityDetail && !selectedNode) {
      el.innerHTML = `<div class="wb-empty">${esc(t("inspect.loading"))}</div>`;
      return;
    }

    const entity = entityDetail?.entity || selectedNode || {};
    const entityId = entity.entity_id || entity.id || selectedNode?.id || "";
    const displayName =
      selectedNode?.observed_form?.label_override ||
      (selectedNode?.observed_form?.redacted ? t("scene.redactedLabel") : entity.name || entityId);
    const anchor = entityDetail?.spatial_anchor || selectedNode?.spatial_anchor || null;
    const capabilities = Array.isArray(entityDetail?.capabilities)
      ? entityDetail.capabilities
      : Array.isArray(selectedNode?.capabilities)
      ? selectedNode.capabilities
      : [];
    const states = entityDetail?.states || selectedNode?.states || {};
    const inventory = Array.isArray(entityDetail?.inventory)
      ? entityDetail.inventory
      : (selectedNode?.children || []).map((cid) => ({ entity_id: cid, name: nameLookup.get(cid) || cid }));
    const claims = Array.isArray(entityDetail?.claims) ? entityDetail.claims : [];
    const stances = Array.isArray(entityDetail?.stances) ? entityDetail.stances : [];
    const scars = Array.isArray(entityDetail?.scars) ? entityDetail.scars : [];
    const properTime = Array.isArray(entityDetail?.proper_time) ? entityDetail.proper_time : [];
    const provenance = entityDetail?.provenance || null;
    const derivedDomains = Array.isArray(entityDetail?.derived_domains) ? entityDetail.derived_domains : [];
    const temporalRegime =
      entityDetail?.temporal_regime && typeof entityDetail.temporal_regime === "object"
        ? entityDetail.temporal_regime
        : null;
    const lawBindings = Array.isArray(entityDetail?.law_bindings) ? entityDetail.law_bindings : [];
    const relatedEdges = Array.isArray(entityDetail?.related_edges) ? entityDetail.related_edges : [];
    const nestedChildren = Array.isArray(entityDetail?.nested_children) ? entityDetail.nested_children : [];

    // Real executable kernel evaluations from #128/#131 (with defensive fallback to node-level fields)
    const effectiveTemporalState =
      entityDetail?.effective_temporal_state && typeof entityDetail.effective_temporal_state === "object"
        ? entityDetail.effective_temporal_state
        : selectedNode &&
          (selectedNode.effective_local_time !== undefined || selectedNode.effective_temporal_regime)
        ? {
            effective_regime: selectedNode.effective_temporal_regime,
            effective_local_time: selectedNode.effective_local_time,
            time_rate: selectedNode.time_rate,
            temporal_shift: selectedNode.temporal_shift,
            ordering_enforced: selectedNode.ordering_enforced,
          }
        : null;

    const groundingStatus =
      entityDetail?.grounding_status || selectedNode?.grounding_status || null;
    const brokenDeps = Array.isArray(entityDetail?.broken_dependencies)
      ? entityDetail.broken_dependencies
      : Array.isArray(selectedNode?.broken_dependencies)
      ? selectedNode.broken_dependencies
      : [];
    const lawCascadeEffects =
      entityDetail?.law_cascade_effects && typeof entityDetail.law_cascade_effects === "object"
        ? entityDetail.law_cascade_effects
        : null;
    const contagionEffects = Array.isArray(entityDetail?.contagion_effects)
      ? entityDetail.contagion_effects
      : Array.isArray(selectedNode?.contagion_effects)
      ? selectedNode.contagion_effects
      : [];
    const omnipresentSync = entityDetail?.omnipresent_sync || null;
    const derivedMemberships = Array.isArray(entityDetail?.derived_memberships)
      ? entityDetail.derived_memberships
      : Array.isArray(selectedNode?.derived_memberships)
      ? selectedNode.derived_memberships
      : [];
    const cardinalRank = entityDetail?.cardinal_rank || null;

    const stateMachinesReg = {
      ...(registries?.state_machines || {}),
      ...(entityDetail?.state_machine_definitions && typeof entityDetail.state_machine_definitions === "object"
        ? entityDetail.state_machine_definitions
        : {}),
    };
    const extractMachineStates = (machineId) => {
      const entry = stateMachinesReg?.[machineId];
      if (!entry) return [];
      if (Array.isArray(entry.states)) return entry.states;
      if (Array.isArray(entry.spec?.states)) return entry.spec.states;
      return [];
    };

    const syncAnchors = (() => {
      if (!omnipresentSync) return [];
      if (Array.isArray(omnipresentSync)) return omnipresentSync;
      if (Array.isArray(omnipresentSync.anchors) && omnipresentSync.anchors.length > 0) {
        return omnipresentSync.anchors;
      }
      const list = [];
      if (Array.isArray(omnipresentSync.as_source)) list.push(...omnipresentSync.as_source);
      if (Array.isArray(omnipresentSync.as_target)) list.push(...omnipresentSync.as_target);
      if (list.length === 0 && Array.isArray(omnipresentSync.synced_targets) && omnipresentSync.synced_targets.length > 0) {
        list.push(omnipresentSync);
      }
      return list;
    })();

    const groundingTone = (gs) => {
      const v = String(gs || "").toLowerCase();
      if (v === "ungrounded_cascade") return "crimson";
      if (v === "source_inactive") return "amber";
      return "sage";
    };
    const rawAttrs =
      entityDetail?.attrs && typeof entityDetail.attrs === "object"
        ? entityDetail.attrs
        : entity?.attrs && typeof entity.attrs === "object"
        ? entity.attrs
        : selectedNode?.attrs && typeof selectedNode.attrs === "object"
        ? selectedNode.attrs
        : {};
    const hasDedicatedBackdrop = Boolean(rawAttrs?.backdrop_spec && typeof rawAttrs.backdrop_spec === "object");
    const ignoredAttrKeys = new Set([
      "__dormant_opaque__",
      "backdrop_spec",
      "short_label",
      "label_tier",
      "explicit_origin",
      "fractal_generator_id",
    ]);
    const displayAttrEntries = Object.entries(rawAttrs).filter(
      ([k, v]) => !ignoredAttrKeys.has(k) && v !== null && v !== undefined && v !== ""
    );
    const obsForm = selectedNode?.observed_form || null;
    const isContainer = capabilities.some((c) => c.capability_type === "Container");
    const fractalGenId = selectedNode?.fractal_generator_id || rawAttrs?.fractal_generator_id || null;

    const renderEntityChip = (refId, fallbackLabel = null) => {
      const idStr = String(refId || "");
      const label = fallbackLabel || nameLookup.get(idStr) || idStr;
      if (nameLookup.has(idStr)) {
        return `<button type="button" class="chip chip-clickable" data-select-entity="${esc(idStr)}">${esc(label)}</button>`;
      }
      return `<span class="chip">${esc(label)}</span>`;
    };

    const opSymbol = (op) => {
      const k = String(op || "").toLowerCase();
      if (k === "intersection") return "∩";
      if (k === "union") return "∪";
      if (k === "complement" || k === "difference") return "\\";
      if (k === "recursive_chain") return "∘";
      return "·";
    };

    const regimeTone = (reg) => {
      const r = String(reg || "").toLowerCase();
      if (r === "atemporal") return "violet";
      if (r === "partial_order_pool" || r === "cyclic_or_multi_axis") return "amber";
      if (r === "coupled_spacetime") return "teal";
      return "sage";
    };

    const coordsText = anchor?.coords
      ? `[${anchor.coords.map((v) => fmtNum(v)).join(", ")}]`
      : t("inspect.unanchored");
    const wCoordsText =
      Array.isArray(anchor?.w_coords) && anchor.w_coords.length > 0
        ? `[${anchor.w_coords.map((v) => fmtNum(v)).join(", ")}]`
        : null;
    const parentId = anchor?.container_id || selectedNode?.parent_id || null;
    const stateEntries = Object.entries(states || {});

    const physHist = Array.isArray(provenance?.physical_history)
      ? provenance.physical_history
      : Array.isArray(provenance?.containment)
      ? provenance.containment
      : [];
    const ownHist = Array.isArray(provenance?.ownership_history)
      ? provenance.ownership_history
      : Array.isArray(provenance?.ownership)
      ? provenance.ownership
      : [];

    el.innerHTML = `
      <!-- Header Card -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h2 class="wb-entity-title">${esc(displayName)}</h2>
          <span class="chip chip-teal">${esc(entity.entity_type || "generic")}</span>
        </div>
        <div class="chip-row">
          <span class="chip">${esc(entity.domain_id || "default")}</span>
          <span class="chip">${esc(entity.plane_id || "objective")}</span>
          ${
            entity.in_world_exists === false
              ? `<span class="chip chip-crimson">${esc(t("inspect.nonExistent"))}</span>`
              : `<span class="chip chip-sage">${esc(entity.ontological_mode || "existent")}</span>`
          }
          ${
            entity.predication_policy && entity.predication_policy !== "normal"
              ? `<span class="chip chip-violet">${esc(entity.predication_policy)}</span>`
              : ""
          }
          ${
            obsForm?.redacted
              ? `<span class="chip chip-crimson">${esc(t("inspect.redacted", { mode: obsForm.redaction_mode || "mask" }))}</span>`
              : ""
          }
          ${
            obsForm?.applied_morphism_id
              ? `<span class="chip chip-amber">${esc(t("inspect.morphism", { fidelity: obsForm.fidelity || "lossy" }))}</span>`
              : ""
          }
          ${
            cardinalRank
              ? `<span class="chip chip-violet">${esc(t("inspect.cardinalRank"))}: ${esc(formatReadableValue(cardinalRank))}</span>`
              : ""
          }
        </div>
        <div class="wb-btn-row">
          <button type="button" class="wb-btn wb-btn-sm" data-focus-entity="${esc(entityId)}">${esc(t("inspect.focus3d"))}</button>
          ${
            isContainer
              ? `<button type="button" class="wb-btn wb-btn-sm wb-btn-primary" data-drill-entity="${esc(entityId)}">${esc(t("inspect.drillDown"))}</button>`
              : ""
          }
          ${
            fractalGenId
              ? `<button type="button" class="wb-btn wb-btn-sm wb-btn-primary" data-unfold-fractal="${esc(fractalGenId)}" data-entity-id="${esc(entityId)}">${esc(t("inspect.unfoldFractal"))}</button>`
              : ""
          }
        </div>
        ${
          fractalResult && fractalResult.generator_id === fractalGenId
            ? `
              <div class="wb-list-item is-ok">
                <div class="wb-item-top">
                  <span class="wb-item-title">${esc(t("inspect.fractalStream", { n: fractalResult.nodes?.length || 0 }))}</span>
                  <span class="chip chip-${receiptTone(fractalResult.receipt?.status)}">${esc(tReceipt(fractalResult.receipt?.status || "coinductive_streaming"))}</span>
                </div>
                <div class="wb-item-meta">
                  ${esc(t("inspect.fractalMeta", { depth: fractalResult.depth, overrides: (fractalResult.overrides_applied || []).length }))}
                </div>
              </div>
            `
            : ""
        }
      </div>

      <!-- Inline ASP Audit Status Card -->
      ${buildInlineAuditCard(lawBindings.length)}

      <!-- Chapter References & Related Events Card -->
      ${buildChapterAndEventsCard(rawAttrs, entity, entityId)}

      <!-- Location / Stratum / Precision -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("inspect.locationTitle"))}</h3>
          <span class="chip ${anchor?.precision === "exact" ? "chip-teal" : "chip-amber"}">${esc(tPrecision(anchor?.precision || "unknown"))}</span>
        </div>
        <div class="kv-grid">
          <span class="kv-key">${esc(t("inspect.container"))}</span>
          <span class="kv-val">
            ${
              parentId
                ? `<button type="button" class="chip chip-clickable" data-select-entity="${esc(parentId)}">${esc(nameLookup.get(parentId) || parentId)}</button>`
                : esc(t("inspect.rootNone"))
            }
          </span>
          <span class="kv-key">${esc(t("inspect.coords"))}</span>
          <span class="kv-val">${esc(coordsText)}</span>
          ${wCoordsText ? `<span class="kv-key">${esc(t("inspect.wCoords"))}</span><span class="kv-val">${esc(wCoordsText)}</span>` : ""}
          <span class="kv-key">${esc(t("inspect.stratum"))}</span>
          <span class="kv-val">${esc(anchor?.stratum ?? 0)}</span>
          ${
            anchor?.precision === "coarse" && anchor?.coarse_radius
              ? `<span class="kv-key">${esc(t("inspect.radius"))}</span><span class="kv-val">${fmtNum(anchor.coarse_radius)}</span>`
              : ""
          }
          ${
            anchor?.precision === "transit"
              ? `<span class="kv-key">${esc(t("inspect.transit"))}</span><span class="kv-val">${esc(anchor.transit_from || "?")} -> ${esc(anchor.transit_to || "?")} (${fmtNum((anchor.transit_progress || 0) * 100, 0)}%)</span>`
              : ""
          }
        </div>
      </div>

      <!-- Capabilities & Interactive State Machines -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("inspect.capStatesTitle"))}</h3>
        </div>
        <div class="chip-row">
          ${
            capabilities.length > 0
              ? capabilities
                  .map((c) => {
                    const extra = [];
                    if (c.config?.polarity) extra.push(c.config.polarity);
                    if (c.config?.interior_scale_ratio && Number(c.config.interior_scale_ratio) !== 1) {
                      extra.push(`x${fmtNum(c.config.interior_scale_ratio, 1)}`);
                    }
                    const suffix = extra.length ? ` (${extra.join(", ")})` : "";
                    return `<span class="chip chip-teal">${esc(c.capability_type)}${esc(suffix)}</span>`;
                  })
                  .join("")
              : `<span class="wb-muted">${esc(t("inspect.noCaps"))}</span>`
          }
        </div>
        ${
          stateEntries.length > 0
            ? `<div class="wb-list">${stateEntries
                .map(([k, v]) => {
                  const allowed = extractMachineStates(k);
                  if (allowed.length > 0) {
                    return `
                      <div class="state-machine-row">
                        <div class="state-machine-head">
                          <span class="state-machine-name">${esc(k)}</span>
                          <span class="chip chip-teal">${esc(formatReadableValue(v))}</span>
                        </div>
                        <div class="state-pills">
                          ${allowed
                            .map(
                              (stOpt) =>
                                `<button type="button" class="state-pill-btn ${
                                  String(v) === String(stOpt) ? "active" : ""
                                }" data-set-state-entity="${esc(entityId)}" data-set-state-machine="${esc(
                                  k
                                )}" data-set-state-value="${esc(stOpt)}">${esc(stOpt)}</button>`
                            )
                            .join("")}
                        </div>
                      </div>
                    `;
                  }
                  return `
                    <div class="kv-grid">
                      <span class="kv-key">${esc(k)}</span>
                      <span class="kv-val">${esc(formatReadableValue(v))}</span>
                    </div>
                  `;
                })
                .join("")}</div>
                ${
                  stateEntries.some(([k]) => extractMachineStates(k).length > 0)
                    ? `<div class="wb-muted">${esc(t("inspect.stateInteractiveHint"))}</div>`
                    : ""
                }`
            : `<span class="wb-muted">${esc(t("inspect.noStates"))}</span>`
        }
      </div>

      <!-- Computed Effective Local Time & Spacetime Coupling -->
      ${
        effectiveTemporalState
          ? `
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.computedTimeTitle"))}</h3>
            <span class="chip chip-${regimeTone(effectiveTemporalState.effective_regime)}">${esc(
              tRegime(effectiveTemporalState.effective_regime || "linear")
            )}</span>
          </div>
          <div class="kv-grid">
            <span class="kv-key">${esc(t("inspect.localTime"))}</span>
            <span class="kv-val">${
              effectiveTemporalState.effective_local_time !== null &&
              effectiveTemporalState.effective_local_time !== undefined
                ? fmtNum(effectiveTemporalState.effective_local_time)
                : "∞ / Δt=0"
            }</span>
            ${
              effectiveTemporalState.time_rate !== undefined && effectiveTemporalState.time_rate !== null
                ? `<span class="kv-key">${esc(t("inspect.timeRate"))}</span><span class="kv-val">${fmtNum(
                    effectiveTemporalState.time_rate
                  )}x</span>`
                : ""
            }
            ${
              effectiveTemporalState.temporal_shift
                ? `<span class="kv-key">${esc(t("inspect.temporalShift"))}</span><span class="kv-val">${esc(
                    effectiveTemporalState.temporal_shift
                  )}</span>`
                : ""
            }
            ${
              effectiveTemporalState.ordering_enforced !== undefined
                ? `<span class="kv-key">${esc(t("inspect.orderingEnforced"))}</span><span class="kv-val">${esc(
                    effectiveTemporalState.ordering_enforced ? "true" : "false"
                  )}</span>`
                : ""
            }
          </div>
          ${
            effectiveTemporalState.derivation_note
              ? `<div class="wb-item-meta">${esc(effectiveTemporalState.derivation_note)}</div>`
              : ""
          }
        </div>
      `
          : ""
      }

      <!-- Grounding Chain & Law Cascade -->
      ${
        groundingStatus || brokenDeps.length > 0 || lawCascadeEffects
          ? `
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.groundingCascadeTitle"))}</h3>
            ${
              groundingStatus
                ? `<span class="chip chip-${groundingTone(groundingStatus)}">${esc(groundingStatus)}</span>`
                : ""
            }
          </div>
          ${
            brokenDeps.length > 0
              ? `
            <div class="brief-section">
              <div class="brief-section-title">${esc(t("inspect.brokenDeps"))}</div>
              <div class="wb-list">
                ${brokenDeps
                  .map(
                    (dep) => `
                  <div class="wb-list-item is-error">
                    <div class="edge-row">
                      ${renderEntityChip(dep.source_id || "?")}
                      <span class="chip chip-crimson">${esc(dep.contract_id || "grounding")}</span>
                    </div>
                    ${dep.reason ? `<div class="wb-item-meta">${esc(dep.reason)}</div>` : ""}
                  </div>
                `
                  )
                  .join("")}
              </div>
            </div>
          `
              : ""
          }
          ${
            lawCascadeEffects
              ? `
            <div class="brief-section">
              <div class="brief-section-title">${esc(t("inspect.lawEffects"))}</div>
              <div class="kv-grid">
                ${Object.entries(lawCascadeEffects)
                  .filter(([, val]) => val !== null && val !== undefined && (!Array.isArray(val) || val.length > 0))
                  .map(
                    ([k, val]) =>
                      `<span class="kv-key">${esc(k)}</span><span class="kv-val">${esc(formatReadableValue(val))}</span>`
                  )
                  .join("")}
              </div>
            </div>
          `
              : ""
          }
        </div>
      `
          : ""
      }

      <!-- Contagion Back-Propagation, Omnipresent Sync & Derived Memberships -->
      ${
        contagionEffects.length > 0 || syncAnchors.length > 0 || derivedMemberships.length > 0
          ? `
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.contagionSyncTitle"))}</h3>
            <span class="chip chip-violet">${contagionEffects.length + syncAnchors.length + derivedMemberships.length}</span>
          </div>
          ${
            contagionEffects.length > 0
              ? `
            <div class="brief-section">
              <div class="brief-section-title">${esc(t("inspect.contagionEffects"))}</div>
              <div class="wb-list">
                ${contagionEffects
                  .map(
                    (ce) => `
                  <div class="wb-list-item is-warning">
                    <div class="edge-row">
                      ${renderEntityChip(ce.source_id || ce.via_id || "?")}
                      <span class="chip chip-violet">${esc(ce.effect_kind || ce.contract_id || "contagion")}</span>
                      ${
                        ce.intensity !== undefined && ce.intensity !== null
                          ? `<span class="chip chip-amber">${fmtNum(ce.intensity)}</span>`
                          : ""
                      }
                    </div>
                    ${
                      ce.summary || ce.propagated_state
                        ? `<div class="wb-item-meta">${esc(
                            ce.summary || formatReadableValue(ce.propagated_state)
                          )}</div>`
                        : ""
                    }
                  </div>
                `
                  )
                  .join("")}
              </div>
            </div>
          `
              : ""
          }
          ${
            syncAnchors.length > 0
              ? `
              <div class="brief-section">
                <div class="brief-section-title">${esc(t("inspect.omnipresentSync"))}</div>
                <div class="wb-list">
                  ${syncAnchors
                    .map(
                      (anc) => `
                    <div class="wb-list-item">
                      <div class="wb-item-top">
                        <span class="wb-item-title">${esc(anc.propagation || anc.morphism_id || anc.source_id || "sync")}</span>
                        <span class="chip chip-teal">${esc(anc.effective_status || "synced")}</span>
                      </div>
                      <div class="chip-row">
                        ${(anc.synced_targets || (anc.source_id ? [anc.source_id] : [])).map((tid) => renderEntityChip(tid)).join("")}
                      </div>
                    </div>
                  `
                    )
                    .join("")}
                </div>
              </div>
            `
              : ""
          }
          ${
            derivedMemberships.length > 0
              ? `
            <div class="brief-section">
              <div class="brief-section-title">${esc(t("inspect.derivedMemberships"))}</div>
              <div class="chip-row">
                ${derivedMemberships
                  .map(
                    (dm) =>
                      `<span class="chip chip-${dm.role === "excluded" ? "crimson" : "teal"}">${esc(
                        dm.domain_id
                      )} (${esc(dm.role || dm.op || "member")})</span>`
                  )
                  .join("")}
              </div>
            </div>
          `
              : ""
          }
        </div>
      `
          : ""
      }

      <!-- Nested Children (from enriched entity lens) -->
      ${
        nestedChildren.length > 0
          ? `
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.nestedChildrenTitle"))}</h3>
            <span class="chip chip-teal">${nestedChildren.length}</span>
          </div>
          <div class="chip-row">
            ${nestedChildren
              .map(
                (ch) =>
                  `<button type="button" class="chip chip-clickable" data-select-entity="${esc(ch.id)}">${esc(
                    ch.name || ch.id
                  )}${ch.entity_type ? ` <span class="wb-muted">· ${esc(ch.entity_type)}</span>` : ""}</button>`
              )
              .join("")}
          </div>
        </div>
      `
          : ""
      }

      <!-- Derived Domain Formulas -->
      ${
        derivedDomains.length > 0
          ? `
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.derivedDomainsTitle"))}</h3>
            <span class="chip chip-violet">${derivedDomains.length}</span>
          </div>
          <div class="wb-list">
            ${derivedDomains
              .map((dd) => {
                const ops = Array.isArray(dd.operands) ? dd.operands : [];
                const minus = Array.isArray(dd.minus_refs) ? dd.minus_refs : [];
                const sym = opSymbol(dd.op);
                const formulaParts = [];
                if (dd.host_ref) {
                  formulaParts.push(renderEntityChip(dd.host_ref));
                }
                if (ops.length > 0) {
                  if (dd.host_ref) formulaParts.push(`<span class="formula-op">${esc(sym)}</span>`);
                  formulaParts.push(
                    ops.map((opId) => renderEntityChip(opId)).join(`<span class="formula-op">${esc(sym)}</span>`)
                  );
                }
                if (minus.length > 0) {
                  formulaParts.push(`<span class="formula-op">\\</span>`);
                  formulaParts.push(
                    minus.map((mId) => renderEntityChip(mId)).join(`<span class="formula-op">∪</span>`)
                  );
                }
                return `
                  <div class="wb-list-item">
                    <div class="wb-item-top">
                      <span class="wb-item-title">${esc(dd.domain_id || "domain")}</span>
                      <span class="chip chip-violet">${esc(dd.op || "derived")}</span>
                    </div>
                    ${formulaParts.length > 0 ? `<div class="formula-row">${formulaParts.join("")}</div>` : ""}
                    ${dd.metadata?.description ? `<div class="wb-item-meta">${esc(dd.metadata.description)}</div>` : ""}
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      `
          : ""
      }

      <!-- Temporal Regime & Coupling Rules -->
      ${
        temporalRegime
          ? `
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.temporalRegimeTitle"))}</h3>
            <span class="chip chip-${regimeTone(temporalRegime.regime)}">${esc(temporalRegime.regime || "linear")}</span>
          </div>
          <div class="kv-grid">
            <span class="kv-key">${esc(t("inspect.regimeKind"))}</span>
            <span class="kv-val">${esc(temporalRegime.domain_id || entity.domain_id || "default")}</span>
            <span class="kv-key">${esc(t("inspect.dilationRate"))}</span>
            <span class="kv-val">${fmtNum(temporalRegime.time_dilation_rate ?? 1.0)}x</span>
            ${Object.entries(temporalRegime.coupling_rule || {})
              .map(
                ([k, v]) =>
                  `<span class="kv-key">${esc(k)}</span><span class="kv-val">${esc(formatReadableValue(v))}</span>`
              )
              .join("")}
          </div>
          ${temporalRegime.metadata?.description ? `<div class="wb-item-meta">${esc(temporalRegime.metadata.description)}</div>` : ""}
        </div>
      `
          : ""
      }

      <!-- Scoped Law Bindings -->
      ${
        lawBindings.length > 0
          ? `
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.lawBindingsTitle"))}</h3>
            <span class="chip chip-amber">${lawBindings.length}</span>
          </div>
          <div class="wb-list">
            ${lawBindings
              .map(
                (lb) => `
              <div class="wb-list-item">
                <div class="wb-item-top">
                  <span class="wb-item-title">${esc(lb.rule_profile_id || lb.law_binding_id || "law")}</span>
                  <span class="chip chip-teal">P${esc(lb.priority ?? 100)}</span>
                </div>
                <div class="formula-row">
                  <span class="wb-item-meta">${esc(t("inspect.lawMeta", { scope: lb.scope_ref || "global", source: lb.source_handle_id || "root" }))}</span>
                  ${lb.source_handle_id && nameLookup.has(lb.source_handle_id) ? renderEntityChip(lb.source_handle_id) : ""}
                </div>
              </div>
            `
              )
              .join("")}
          </div>
        </div>
      `
          : ""
      }

      <!-- Related Links (Incoming & Outgoing) -->
      ${
        relatedEdges.length > 0
          ? `
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.relatedEdgesTitle"))}</h3>
            <span class="chip">${relatedEdges.length}</span>
          </div>
          <div class="wb-list">
            ${relatedEdges
              .slice(0, 24)
              .map((edge) => {
                const isOut = edge.direction !== "incoming";
                const peerId = isOut ? edge.target : edge.source;
                const peerName = isOut ? edge.target_name || peerId : edge.source_name || peerId;
                const relLabel = edge.contract_id || edge.projection || "relation";
                const statusBadge =
                  edge.status && edge.status !== "open" && edge.status !== "active"
                    ? `<span class="chip chip-amber">${esc(edge.status)}</span>`
                    : "";
                return `
                  <div class="wb-list-item">
                    <div class="edge-row">
                      <span class="edge-dir">${isOut ? "→" : "←"}</span>
                      ${renderEntityChip(peerId, peerName)}
                      <span class="chip chip-teal">${esc(relLabel)}</span>
                      ${statusBadge}
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      `
          : ""
      }

      <!-- Key Attributes Summary -->
      ${
        displayAttrEntries.length > 0 || hasDedicatedBackdrop
          ? `
        <div class="wb-card">
          <div class="wb-card-header">
            <h3 class="wb-card-title">${esc(t("inspect.attrsTitle"))}</h3>
            ${hasDedicatedBackdrop ? `<span class="chip chip-teal">${esc(t("inspect.dedicatedBackdrop"))}</span>` : `<span class="chip">${displayAttrEntries.length}</span>`}
          </div>
          ${
            displayAttrEntries.length > 0
              ? `<div class="kv-grid">${displayAttrEntries
                  .slice(0, 18)
                  .map(
                    ([k, v]) =>
                      `<span class="kv-key">${esc(k)}</span><span class="kv-val">${esc(formatReadableValue(v))}</span>`
                  )
                  .join("")}</div>`
              : ""
          }
        </div>
      `
          : ""
      }

      <!-- Inventory / Children -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("inspect.inventoryTitle"))}</h3>
          <span class="chip">${inventory.length}</span>
        </div>
        <div class="chip-row">
          ${
            inventory.length > 0
              ? inventory
                  .map((item) => {
                    const cid = typeof item === "string" ? item : item.entity_id || item.id;
                    const cname = typeof item === "string" ? nameLookup.get(cid) || cid : item.name || cid;
                    return `<button type="button" class="chip chip-clickable" data-select-entity="${esc(cid)}">${esc(cname)}</button>`;
                  })
                  .join("")
              : `<span class="wb-muted">${esc(t("inspect.empty"))}</span>`
          }
        </div>
      </div>

      <!-- Claims vs Evaluated State -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("inspect.claimsTitle"))}</h3>
          <span class="chip">${claims.length}</span>
        </div>
        <div class="wb-list">
          ${
            claims.length > 0
              ? claims
                  .map(
                    (cl) => {
                      const isSuperposed =
                        String(cl.modality || "").toLowerCase() === "superposed" && Boolean(cl.claim_id);
                      return `
                <div class="wb-list-item">
                  <div class="wb-item-top">
                    <span class="wb-item-title">${esc(cl.predicate)} = ${esc(formatReadableValue(cl.value))}</span>
                    <div class="wb-btn-row">
                      <span class="chip chip-${truthTone(cl.truth_value)}">${esc(tTruth(cl.truth_value))}</span>
                      ${
                        isSuperposed
                          ? `<button type="button" class="collapse-claim-btn" data-collapse-claim="${esc(
                              cl.claim_id
                            )}" title="${esc(t("inspect.collapseClaimTitle"))}">${esc(
                              t("inspect.collapseClaim")
                            )}</button>`
                          : ""
                      }
                    </div>
                  </div>
                  <div class="wb-item-meta">
                    ${esc(cl.modality || "actual")} · ${esc(cl.claim_kind || "literal")} · ${esc(cl.source_id || "?")} (${fmtNum((cl.reliability ?? 1) * 100, 0)}%)
                  </div>
                </div>
              `;
                    }
                  )
                  .join("")
              : `<span class="wb-muted">${esc(t("inspect.noClaims"))}</span>`
          }
        </div>
      </div>

      <!-- Epistemic Stances & Residual Scars -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("inspect.stancesScarsTitle"))}</h3>
          <span class="chip">${stances.length + scars.length}</span>
        </div>
        <div class="wb-list">
          ${stances
            .map(
              (st) => `
              <div class="wb-list-item">
                <div class="wb-item-top">
                  <span class="wb-item-title">${esc(st.observer_id || "observer")} -> ${esc(st.target_id || entityId)}</span>
                  <span class="chip chip-violet">${esc(st.stance)}</span>
                </div>
                ${st.summary ? `<div class="wb-item-meta">${esc(st.summary)}</div>` : ""}
              </div>
            `
            )
            .join("")}
          ${scars
            .map(
              (sc) => `
              <div class="wb-list-item is-scar">
                <div class="wb-item-top">
                  <span class="wb-item-title">${esc(t("inspect.residualScar", { from: sc.from_revision_id, to: sc.to_revision_id || t("inspect.currentRev") }))}</span>
                  <span class="chip chip-amber">${esc(sc.decay_mode || "gradual")}</span>
                </div>
                <div class="wb-item-meta">${esc(sc.summary || t("inspect.scarFallback"))}</div>
              </div>
            `
            )
            .join("")}
          ${stances.length === 0 && scars.length === 0 ? `<span class="wb-muted">${esc(t("inspect.noStancesScars"))}</span>` : ""}
        </div>
      </div>

      <!-- Provenance (Physical vs Ownership) & Proper Time -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("inspect.provenanceTitle"))}</h3>
        </div>
        <div class="provenance-cols">
          <div class="provenance-col">
            <div class="provenance-col-title">${esc(t("inspect.physicalPath"))}</div>
            ${
              physHist.length > 0
                ? physHist
                    .map(
                      (h) =>
                        `<div class="wb-item-meta">t=${fmtNum(h.valid_from ?? h.t ?? 0)}: ${esc(h.container_id || h.location || h.target_id || "root")}</div>`
                    )
                    .join("")
                : `<div class="wb-muted">${esc(t("inspect.noTransfers"))}</div>`
            }
          </div>
          <div class="provenance-col">
            <div class="provenance-col-title">${esc(t("inspect.ownershipPath"))}</div>
            ${
              ownHist.length > 0
                ? ownHist
                    .map(
                      (h) =>
                        `<div class="wb-item-meta">t=${fmtNum(h.valid_from ?? h.t ?? 0)}: ${esc(h.owner_id || h.source_id || h.holder || t("inspect.unowned"))}</div>`
                    )
                    .join("")
                : `<div class="wb-muted">${esc(t("inspect.noCustody"))}</div>`
            }
          </div>
        </div>
        ${
          properTime.length > 0
            ? `
              <div class="chip-row">
                ${properTime
                  .map(
                    (pt) =>
                      `<span class="chip chip-teal">τ=${fmtNum(pt.tau, 1)} @ t=${fmtNum(pt.world_time, 1)} (${esc(pt.branch_id || "main")})</span>`
                  )
                  .join("")}
              </div>
            `
            : ""
        }
      </div>
    `;

    this._wireEntityLinks(el);

    el.querySelector("[data-focus-entity]")?.addEventListener("click", (e) => {
      this.handlers.onFocusEntity?.(e.currentTarget.dataset.focusEntity);
    });
    el.querySelector("[data-drill-entity]")?.addEventListener("click", (e) => {
      this.handlers.onDrillContainer?.(e.currentTarget.dataset.drillEntity);
    });
    el.querySelector("[data-unfold-fractal]")?.addEventListener("click", (e) => {
      const genId = e.currentTarget.dataset.unfoldFractal;
      const eid = e.currentTarget.dataset.entityId;
      this.handlers.onUnfoldFractal?.(eid, genId);
    });
    el.querySelectorAll("[data-set-state-entity]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const eid = btn.dataset.setStateEntity;
        const machineId = btn.dataset.setStateMachine;
        const nextVal = btn.dataset.setStateValue;
        if (eid && machineId && nextVal !== undefined) {
          this.handlers.onSetEntityState?.(eid, machineId, nextVal);
        }
      });
    });
    el.querySelectorAll("[data-collapse-claim]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const claimId = btn.dataset.collapseClaim;
        if (claimId) {
          this.handlers.onCollapseModalClaim?.(claimId);
        }
      });
    });
    el.querySelectorAll("[data-open-audit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (this.handlers.onOpenAudit) this.handlers.onOpenAudit();
        else this.setActiveTab("audit");
      });
    });
    el.querySelectorAll("[data-jump-event-t]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tVal = Number(btn.dataset.jumpEventT);
        const evId = btn.dataset.jumpEventId || "";
        if (Number.isFinite(tVal)) {
          this.handlers.onSelectEvent?.({ id: evId, t: tVal });
        }
      });
    });
  }

  /* ==========================================================================
   * TAB 2: AUDIT (EvaluationReceipt, Laws, Factions, Mounted Plugins)
   * ========================================================================== */

  renderAudit({ receipt, activeLaws = [], factions = [], plugins = { mounted: [], available: [] } }) {
    const el = this.panels.audit;
    if (!el) return;

    const r = receipt || { status: "verified", assumptions: [], lossy_omissions: [], absent_plugins: [], witness: [], details: {} };
    const tone = receiptTone(r.status);
    const assumptions = Array.isArray(r.assumptions) ? r.assumptions : [];
    const omissions = Array.isArray(r.lossy_omissions) ? r.lossy_omissions : [];
    const absent = Array.isArray(r.absent_plugins) ? r.absent_plugins : [];
    const witness = Array.isArray(r.witness) ? r.witness : [];
    const mounted = Array.isArray(plugins?.mounted) ? plugins.mounted : [];
    const available = Array.isArray(plugins?.available) ? plugins.available : [];

    el.innerHTML = `
      <!-- Graded EvaluationReceipt -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("audit.receiptTitle"))}</h3>
          <span class="chip chip-${tone}">${esc(tReceipt(r.status || "verified"))}</span>
        </div>
        ${
          assumptions.length > 0
            ? `<div class="brief-section"><div class="brief-section-title">${esc(t("audit.assumptions"))}</div><ul class="brief-bullets">${assumptions
                .map((a) => `<li>${esc(a)}</li>`)
                .join("")}</ul></div>`
            : `<div class="wb-muted">${esc(t("audit.noAssumptions"))}</div>`
        }
        ${
          omissions.length > 0
            ? `<div class="brief-section"><div class="brief-section-title">${esc(t("audit.omissions"))}</div><ul class="brief-bullets">${omissions
                .map((o) => `<li>${esc(o)}</li>`)
                .join("")}</ul></div>`
            : ""
        }
        ${
          absent.length > 0
            ? `<div class="brief-section"><div class="brief-section-title">${esc(t("audit.absentPlugins"))}</div><div class="chip-row">${absent
                .map((p) => `<span class="chip chip-amber">${esc(p)}</span>`)
                .join("")}</div></div>`
            : ""
        }
        ${
          witness.length > 0
            ? `<div class="brief-section"><div class="brief-section-title">${esc(t("audit.witnesses"))}</div><ul class="brief-bullets">${witness
                .slice(0, 8)
                .map((w) => `<li>${esc(formatReadableValue(w))}</li>`)
                .join("")}</ul></div>`
            : ""
        }
      </div>

      <!-- Active LawScopeBindings -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("audit.lawsTitle"))}</h3>
          <span class="chip">${activeLaws.length}</span>
        </div>
        <div class="wb-list">
          ${
            activeLaws.length > 0
              ? activeLaws
                  .map(
                    (law) => `
                  <div class="wb-list-item">
                    <div class="wb-item-top">
                      <span class="wb-item-title">${esc(law.rule_profile_id || law.law_binding_id)}</span>
                      <span class="chip chip-teal">P${esc(law.priority ?? 100)}</span>
                    </div>
                    <div class="wb-item-meta">${esc(t("audit.lawMeta", { scope: law.scope_ref || "global", source: law.source_handle_id || "root" }))}</div>
                  </div>
                `
                  )
                  .join("")
              : `<span class="wb-muted">${esc(t("audit.noLaws"))}</span>`
          }
        </div>
      </div>

      <!-- Distributed Factions -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("audit.factionsTitle"))}</h3>
          <span class="chip">${factions.length}</span>
        </div>
        <div class="wb-list">
          ${
            factions.length > 0
              ? factions
                  .map(
                    (g) => `
                  <div class="wb-list-item">
                    <div class="wb-item-top">
                      <span class="wb-item-title">
                        <i class="dot" style="background:${esc(g.color || "#1e6e7a")};margin-right:5px;"></i>
                        ${esc(g.name || g.entity_id)}
                      </span>
                      <span class="chip">${esc(t("audit.spacesCount", { n: (g.controlled_spaces || []).length }))}</span>
                    </div>
                    <div class="chip-row">
                      ${(g.controlled_spaces || [])
                        .map((sp) => {
                          const sid = typeof sp === "string" ? sp : sp.entity_id || sp.id;
                          const sname = typeof sp === "string" ? sp : sp.name || sid;
                          return `<button type="button" class="chip chip-clickable" data-select-entity="${esc(sid)}">${esc(sname)}</button>`;
                        })
                        .join("")}
                    </div>
                  </div>
                `
                  )
                  .join("")
              : `<span class="wb-muted">${esc(t("audit.noFactions"))}</span>`
          }
        </div>
      </div>

      <!-- Mounted Plugins -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("audit.pluginsTitle"))}</h3>
          <span class="chip">${mounted.length}</span>
        </div>
        <div class="wb-list">
          ${
            mounted.length > 0
              ? mounted
                  .map((p) => {
                    const pid = typeof p === "string" ? p : p.plugin_id || p.id;
                    const ver = typeof p === "object" && p.plugin_semver ? `@${p.plugin_semver}` : "";
                    const status = typeof p === "object" && p.status ? p.status : "active";
                    return `
                      <div class="wb-list-item">
                        <div class="wb-item-top">
                          <span class="wb-item-title">${esc(pid)}${esc(ver)}</span>
                          <div class="wb-btn-row">
                            <span class="chip ${status === "active" ? "chip-sage" : "chip-amber"}">${esc(status)}</span>
                            <button type="button" class="wb-btn wb-btn-sm wb-btn-danger" data-unmount-plugin="${esc(pid)}">${esc(t("audit.unmount"))}</button>
                          </div>
                        </div>
                      </div>
                    `;
                  })
                  .join("")
              : `<span class="wb-muted">${esc(t("audit.noPlugins"))}</span>`
          }
        </div>
        <form class="wb-form" id="form-mount-plugin">
          <div class="wb-field">
            <label class="wb-label">${esc(t("audit.availablePlugin"))}</label>
            ${
              available.length > 0
                ? `<select class="wb-select" name="plugin_id">${available
                    .map((a) => {
                      const id = typeof a === "string" ? a : a.plugin_id || a.id;
                      return `<option value="${esc(id)}">${esc(id)}</option>`;
                    })
                    .join("")}</select>`
                : `<input class="wb-input" name="plugin_id" placeholder="${esc(t("audit.mountPlaceholder"))}" required />`
            }
          </div>
          <button type="submit" class="wb-btn wb-btn-primary">${esc(t("audit.mountBtn"))}</button>
        </form>
      </div>
    `;

    this._wireEntityLinks(el);

    el.querySelectorAll("[data-unmount-plugin]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.handlers.onUnmountPlugin?.(btn.dataset.unmountPlugin);
      });
    });

    el.querySelector("#form-mount-plugin")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const pid = String(fd.get("plugin_id") || "").trim();
      if (pid) this.handlers.onMountPlugin?.(pid);
    });
  }

  /* ==========================================================================
   * TAB 3: WRITER (Anti-Spoiler Brief & Feasibility Checker)
   * ========================================================================== */

  renderWriter({ sceneData, currentTime, briefResult = null, feasibilityResult = null, busy = false }) {
    const el = this.panels.writer;
    if (!el) return;

    const observers = Array.isArray(sceneData?.observers) && sceneData.observers.length > 0
      ? sceneData.observers
      : [{ id: "omniscient", name: "Omniscient Audit" }];
    const nodes = Array.isArray(sceneData?.nodes) ? sceneData.nodes : [];
    const containers = nodes.filter((n) => (n.capabilities || []).some((c) => c.capability_type === "Container"));

    const curSandboxId = sceneData?.sandbox_id || null;
    if (curSandboxId !== this._lastWriterSandboxId) {
      this._lastWriterSandboxId = curSandboxId;
      this._writerUserT = null;
    }

    const prevPov = el.querySelector("[name='pov_observer_id']")?.value || observers[0]?.id || "omniscient";
    const prevChapter = el.querySelector("[name='chapter_id']")?.value || "";
    const prevAction = el.querySelector("[name='proposed_action']")?.value || "";
    const prevTarget = el.querySelector("[name='target_container_id']")?.value || "";
    const timeVal = this._writerUserT !== null ? this._writerUserT : fmtNum(currentTime);

    el.innerHTML = `
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("writer.contextTitle"))}</h3>
        </div>
        <form class="wb-form" id="form-writer-controls">
          <div class="wb-field-row">
            <div class="wb-field">
              <label class="wb-label">${esc(t("writer.povObserver"))}</label>
              <select class="wb-select" name="pov_observer_id">
                ${observers
                  .map(
                    (o) =>
                      `<option value="${esc(o.id)}" ${o.id === prevPov ? "selected" : ""}>${esc(o.name || o.id)}</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="wb-field">
              <label class="wb-label">${esc(t("writer.targetTime"))}</label>
              <input class="wb-input" type="number" step="0.1" name="t" value="${esc(timeVal)}" />
            </div>
          </div>

          <div class="wb-field-row">
            <div class="wb-field">
              <label class="wb-label">${esc(t("writer.chapterId"))}</label>
              <input class="wb-input" name="chapter_id" placeholder="${esc(t("writer.optional"))}" value="${esc(prevChapter)}" />
            </div>
            <div class="wb-field">
              <label class="wb-label">${esc(t("writer.targetContainer"))}</label>
              <select class="wb-select" name="target_container_id">
                <option value="">${esc(t("writer.anyAuto"))}</option>
                ${containers
                  .map(
                    (c) =>
                      `<option value="${esc(c.id)}" ${c.id === prevTarget ? "selected" : ""}>${esc(c.name || c.id)}</option>`
                  )
                  .join("")}
              </select>
            </div>
          </div>

          <div class="wb-field">
            <label class="wb-label">${esc(t("writer.proposedAction"))}</label>
            <input class="wb-input" name="proposed_action" placeholder="${esc(t("writer.actionPlaceholder"))}" value="${esc(prevAction)}" />
          </div>

          <div class="wb-btn-row">
            <button type="button" id="btn-compile-brief" class="wb-btn wb-btn-primary" ${busy ? "disabled" : ""}>${esc(t("writer.compileBrief"))}</button>
            <button type="button" id="btn-check-feasibility" class="wb-btn" ${busy ? "disabled" : ""}>${esc(t("writer.checkFeasibility"))}</button>
          </div>
        </form>
      </div>

      ${briefResult ? this._renderBriefCard(briefResult) : ""}
      ${feasibilityResult ? this._renderFeasibilityCard(feasibilityResult) : ""}
    `;

    const collectPayload = () => {
      const form = el.querySelector("#form-writer-controls");
      const fd = new FormData(form);
      return {
        pov_observer_id: String(fd.get("pov_observer_id") || "omniscient"),
        t: Number(fd.get("t")),
        chapter_id: String(fd.get("chapter_id") || "").trim() || null,
        target_container_id: String(fd.get("target_container_id") || "").trim() || null,
        proposed_action: String(fd.get("proposed_action") || "").trim() || null,
      };
    };

    el.querySelector("[name='t']")?.addEventListener("input", (e) => {
      this._writerUserT = e.currentTarget.value;
    });
    el.querySelector("#btn-compile-brief")?.addEventListener("click", () => {
      this.handlers.onCompileBrief?.(collectPayload());
    });
    el.querySelector("#btn-check-feasibility")?.addEventListener("click", () => {
      this.handlers.onCheckFeasibility?.(collectPayload());
    });
  }

  _renderBriefCard(brief) {
    const receipt = brief.receipt || { status: "verified" };
    const knownFacts = brief.known_facts || brief.verified_facts || brief.facts || [];
    const guards =
      brief.anti_spoiler_guards ||
      brief.forbidden_leaks ||
      brief.spoiler_guards ||
      brief.redacted_guards ||
      brief.epistemic_constraints ||
      [];
    const constraints = brief.constraints || brief.active_constraints || [];
    const participants = brief.participants || brief.entities || brief.codex_entries || [];
    const pluginNotes = brief.plugin_summaries || brief.plugin_briefs || [];
    const scars = brief.residual_scars || brief.scars || [];
    const summaryText = brief.summary || brief.headline || "";

    const renderListBlock = (title, items) => {
      if (!Array.isArray(items) || items.length === 0) return "";
      return `
        <div class="brief-section">
          <div class="brief-section-title">${esc(title)}</div>
          <ul class="brief-bullets">
            ${items
              .slice(0, 16)
              .map((it) => `<li>${esc(typeof it === "string" ? it : it.summary || it.message || it.label || formatReadableValue(it))}</li>`)
              .join("")}
          </ul>
        </div>
      `;
    };

    return `
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("writer.briefTitle"))}</h3>
          <span class="chip chip-${receiptTone(receipt.status)}">${esc(tReceipt(receipt.status || "verified"))}</span>
        </div>
        ${
          brief.pov_observer_id || brief.observer_id
            ? `<div class="chip-row">
                <span class="chip chip-teal">POV: ${esc(brief.pov_observer_id || brief.observer_id)}</span>
                ${brief.t !== undefined && brief.t !== null ? `<span class="chip">t = ${fmtNum(brief.t)}</span>` : ""}
              </div>`
            : ""
        }
        ${summaryText ? `<div class="wb-item-meta">${esc(summaryText)}</div>` : ""}
        ${renderListBlock(t("writer.knownFacts"), knownFacts)}
        ${renderListBlock(t("writer.antiSpoiler"), guards)}
        ${renderListBlock(t("writer.worldConstraints"), constraints)}
        ${renderListBlock(t("writer.participants"), participants)}
        ${renderListBlock(t("writer.residualScars"), scars)}
        ${renderListBlock(t("writer.pluginAdapters"), pluginNotes)}
        ${
          !summaryText &&
          knownFacts.length === 0 &&
          guards.length === 0 &&
          constraints.length === 0 &&
          participants.length === 0
            ? `<div class="wb-muted">${esc(t("writer.briefClean"))}</div>`
            : ""
        }
      </div>
    `;
  }

  _renderFeasibilityCard(res) {
    const feasible = res.feasible !== undefined ? Boolean(res.feasible) : Boolean(res.ok);
    const receipt = res.receipt || { status: feasible ? "verified" : "counterexample" };
    const diags = Array.isArray(res.diagnostics) ? res.diagnostics : [];
    const proposals = Array.isArray(res.proposals) ? res.proposals : [];

    return `
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("writer.verdictTitle"))}</h3>
          <span class="chip chip-${feasible ? "sage" : "crimson"}">${esc(feasible ? t("writer.feasible") : t("writer.blocked"))}</span>
        </div>
        <div class="chip-row">
          <span class="chip chip-${receiptTone(receipt.status)}">${esc(t("writer.receiptPrefix", { status: tReceipt(receipt.status || "verified") }))}</span>
          <span class="chip">${esc(t("writer.diagCount", { n: diags.length }))}</span>
        </div>
        <div class="wb-list">
          ${
            diags.length > 0
              ? diags
                  .map(
                    (d) => `
                  <div class="wb-list-item ${d.severity === "error" ? "is-error" : d.severity === "warning" ? "is-warning" : "is-ok"}">
                    <div class="wb-item-top">
                      <span class="wb-item-title">${esc(d.code || d.rule_id || "rule")}</span>
                      <span class="chip chip-${d.severity === "error" ? "crimson" : d.severity === "warning" ? "amber" : "teal"}">${esc(d.severity || "info")}</span>
                    </div>
                    <div class="wb-item-meta">${esc(d.message || "")}</div>
                  </div>
                `
                  )
                  .join("")
              : `<div class="wb-muted">${esc(t("writer.noViolations"))}</div>`
          }
          ${proposals
            .map(
              (pr) => `
              <div class="wb-list-item">
                <div class="wb-item-top">
                  <span class="wb-item-title">${esc(t("writer.proposalPrefix", { cmd: pr.command_type || pr.proposal_id }))}</span>
                </div>
                <div class="wb-item-meta">${esc(pr.reason || "")}</div>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `;
  }

  /* ==========================================================================
   * TAB 4: BUILD (Pure-API Sandbox Builder + Asset Upload + Export/Import)
   * ========================================================================== */

  renderBuild({ sceneData, registries = {}, currentTime = 0 }) {
    const el = this.panels.build;
    if (!el) return;

    const nodes = Array.isArray(sceneData?.nodes) ? sceneData.nodes : [];
    const revisions = Array.isArray(sceneData?.revisions) ? sceneData.revisions : [{ revision_id: "rev_0" }];

    const regEntityTypes = this._extractRegistryKeys(registries.entity_types, ["generic", "space", "actor", "artifact"]);
    const regContracts = this._extractRegistryKeys(registries.relation_contracts, [
      "containment",
      "traversal",
      "causal",
      "ownership",
      "grounding",
      "emanation",
      "participates_in",
      "imprints_upon",
      "mixture",
      "sympathetic_resonance",
    ]);
    const nodeOptions = nodes
      .map((n) => `<option value="${esc(n.id)}">${esc(n.name || n.id)}</option>`)
      .join("");

    el.innerHTML = `
      <!-- 1. Add Entity -->
      <details class="wb-accordion" open>
        <summary>${esc(t("build.addEntity"))}</summary>
        <div class="wb-accordion-body">
          <form class="wb-form" id="form-add-entity">
            <div class="wb-field-row">
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.entityId"))}</label>
                <input class="wb-input" name="entity_id" placeholder="ent_01" required />
              </div>
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.name"))}</label>
                <input class="wb-input" name="name" placeholder="${esc(t("build.namePlaceholder"))}" required />
              </div>
            </div>
            <div class="wb-field-row">
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.typeRegistry"))}</label>
                <select class="wb-select" name="entity_type">
                  ${regEntityTypes.map((tp) => `<option value="${esc(tp)}">${esc(tp)}</option>`).join("")}
                </select>
              </div>
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.focusTier"))}</label>
                <select class="wb-select" name="focus_tier">
                  <option value="standard">standard</option>
                  <option value="major">major</option>
                  <option value="protagonist">protagonist</option>
                  <option value="background">background</option>
                </select>
              </div>
            </div>
            <div class="wb-field-row">
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.ontologicalMode"))}</label>
                <select class="wb-select" name="ontological_mode">
                  <option value="existent">${esc(t("build.mode.existent"))}</option>
                  <option value="subsistent">${esc(t("build.mode.subsistent"))}</option>
                  <option value="privation">${esc(t("build.mode.privation"))}</option>
                  <option value="beyond_being">${esc(t("build.mode.beyond_being"))}</option>
                  <option value="eternal_archetype">${esc(t("build.mode.eternal_archetype"))}</option>
                  <option value="receptacle_neutral">${esc(t("build.mode.receptacle_neutral"))}</option>
                  <option value="non_existent_active">${esc(t("build.mode.non_existent_active"))}</option>
                </select>
              </div>
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.predicationPolicy"))}</label>
                <select class="wb-select" name="predication_policy">
                  <option value="normal">${esc(t("build.pred.normal"))}</option>
                  <option value="apophatic_only">${esc(t("build.pred.apophatic"))}</option>
                  <option value="analogical">${esc(t("build.pred.analogical"))}</option>
                  <option value="univocal">${esc(t("build.pred.univocal"))}</option>
                </select>
              </div>
            </div>
            <div class="wb-field-row">
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.visualShape"))}</label>
                <select class="wb-select" name="shape">
                  <option value="box">box</option>
                  <option value="sphere">sphere</option>
                  <option value="cylinder">cylinder</option>
                  <option value="prism">prism</option>
                  <option value="plate">plate</option>
                  <option value="ring">ring</option>
                  <option value="octahedron">octahedron</option>
                  <option value="torus">torus</option>
                  <option value="plane">plane</option>
                </select>
              </div>
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.color"))}</label>
                <input class="wb-input" type="color" name="color" value="#3d7a8a" />
              </div>
            </div>
            <label class="wb-check-row">
              <input type="checkbox" name="is_container" />
              ${esc(t("build.bindContainer"))}
            </label>
            <button type="submit" class="wb-btn wb-btn-primary">${esc(t("build.commitEntity"))}</button>
          </form>
        </div>
      </details>

      <!-- 2. Set Spatial Anchor -->
      <details class="wb-accordion">
        <summary>${esc(t("build.setAnchor"))}</summary>
        <div class="wb-accordion-body">
          <form class="wb-form" id="form-set-anchor">
            <div class="wb-field-row">
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.entity"))}</label>
                <select class="wb-select" name="entity_id" required>${nodeOptions}</select>
              </div>
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.container"))}</label>
                <select class="wb-select" name="container_id">
                  <option value="">${esc(t("build.rootNone"))}</option>
                  ${nodeOptions}
                </select>
              </div>
            </div>
            <div class="wb-field-row-3">
              <div class="wb-field"><label class="wb-label">X</label><input class="wb-input" type="number" step="0.5" name="x" value="0" /></div>
              <div class="wb-field"><label class="wb-label">Y</label><input class="wb-input" type="number" step="0.5" name="y" value="0" /></div>
              <div class="wb-field"><label class="wb-label">Z</label><input class="wb-input" type="number" step="0.5" name="z" value="0" /></div>
            </div>
            <div class="wb-field-row">
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.stratum"))}</label>
                <input class="wb-input" type="number" step="1" name="stratum" value="0" />
              </div>
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.precision"))}</label>
                <select class="wb-select" name="precision">
                  <option value="exact">${esc(tPrecision("exact"))}</option>
                  <option value="coarse">${esc(tPrecision("coarse"))}</option>
                  <option value="transit">${esc(tPrecision("transit"))}</option>
                  <option value="unknown">${esc(tPrecision("unknown"))}</option>
                </select>
              </div>
            </div>
            <button type="submit" class="wb-btn wb-btn-primary">${esc(t("build.commitAnchor"))}</button>
          </form>
        </div>
      </details>

      <!-- 3. Add Relation / Edge -->
      <details class="wb-accordion">
        <summary>${esc(t("build.addEdge"))}</summary>
        <div class="wb-accordion-body">
          <form class="wb-form" id="form-add-edge">
            <div class="wb-field-row">
              <div class="wb-field"><label class="wb-label">${esc(t("build.source"))}</label><select class="wb-select" name="source_id" required>${nodeOptions}</select></div>
              <div class="wb-field"><label class="wb-label">${esc(t("build.target"))}</label><select class="wb-select" name="target_id" required>${nodeOptions}</select></div>
            </div>
            <div class="wb-field-row">
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.projection"))}</label>
                <select class="wb-select" name="projection">
                  <option value="traversal">traversal</option>
                  <option value="containment">containment</option>
                  <option value="causal">causal</option>
                  <option value="ownership">ownership</option>
                  <option value="controls">controls</option>
                  <option value="grounding">grounding</option>
                  <option value="emanation">emanation</option>
                  <option value="conceptual">conceptual</option>
                  <option value="relation">relation</option>
                </select>
              </div>
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.status"))}</label>
                <select class="wb-select" name="status">
                  <option value="open">open</option>
                  <option value="active">active</option>
                  <option value="collapsed">collapsed</option>
                  <option value="sealed">sealed</option>
                  <option value="flooded">flooded</option>
                </select>
              </div>
            </div>
            <div class="wb-field">
              <label class="wb-label">${esc(t("build.contractId"))}</label>
              <select class="wb-select" name="contract_id">
                ${regContracts.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}
              </select>
            </div>
            <button type="submit" class="wb-btn wb-btn-primary">${esc(t("build.commitEdge"))}</button>
          </form>
        </div>
      </details>

      <!-- 4. Add Temporal Event -->
      <details class="wb-accordion">
        <summary>${esc(t("build.addEvent"))}</summary>
        <div class="wb-accordion-body">
          <form class="wb-form" id="form-add-event">
            <div class="wb-field">
              <label class="wb-label">${esc(t("build.eventLabel"))}</label>
              <input class="wb-input" name="label" placeholder="${esc(t("build.eventPlaceholder"))}" required />
            </div>
            <div class="wb-field-row">
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.occurredAt"))}</label>
                <input class="wb-input" type="number" step="0.1" name="occurred_at" value="${fmtNum(currentTime)}" />
              </div>
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.scopeEntity"))}</label>
                <select class="wb-select" name="scope_entity_id">
                  <option value="">${esc(t("build.global"))}</option>
                  ${nodeOptions}
                </select>
              </div>
            </div>
            <div class="wb-field">
              <label class="wb-label">${esc(t("build.description"))}</label>
              <textarea class="wb-textarea" name="description" placeholder="${esc(t("build.descPlaceholder"))}"></textarea>
            </div>
            <button type="submit" class="wb-btn wb-btn-primary">${esc(t("build.commitEvent"))}</button>
          </form>
        </div>
      </details>

      <!-- 5. Create WorldRevision -->
      <details class="wb-accordion">
        <summary>${esc(t("build.createRevision"))}</summary>
        <div class="wb-accordion-body">
          <form class="wb-form" id="form-add-revision">
            <div class="wb-field-row">
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.revisionId"))}</label>
                <input class="wb-input" name="revision_id" placeholder="rev_${revisions.length}" required />
              </div>
              <div class="wb-field">
                <label class="wb-label">${esc(t("build.atTime"))}</label>
                <input class="wb-input" type="number" step="0.1" name="at_time" value="${fmtNum(currentTime)}" />
              </div>
            </div>
            <div class="wb-field">
              <label class="wb-label">${esc(t("build.revisionLabel"))}</label>
              <input class="wb-input" name="label" placeholder="${esc(t("build.revisionPlaceholder"))}" required />
            </div>
            <button type="submit" class="wb-btn wb-btn-primary">${esc(t("build.commitRevision"))}</button>
          </form>
        </div>
      </details>

      <!-- 6. Upload Local Asset (.glb / .gltf / image) -->
      <details class="wb-accordion">
        <summary>${esc(t("build.uploadAsset"))}</summary>
        <div class="wb-accordion-body">
          <form class="wb-form" id="form-upload-asset">
            <div class="wb-field">
              <label class="wb-label">${esc(t("build.assetFile"))}</label>
              <input class="wb-input" type="file" name="file" accept=".glb,.gltf,.png,.jpg,.jpeg,.webp,.svg" required />
            </div>
            <div class="wb-field">
              <label class="wb-label">${esc(t("build.bindEntity"))}</label>
              <select class="wb-select" name="bind_entity_id">
                <option value="">${esc(t("build.uploadOnly"))}</option>
                ${nodeOptions}
              </select>
            </div>
            <button type="submit" class="wb-btn wb-btn-primary">${esc(t("build.uploadBtn"))}</button>
          </form>
        </div>
      </details>

      <!-- 7. Portable JSON Export / Import -->
      <div class="wb-card">
        <div class="wb-card-header">
          <h3 class="wb-card-title">${esc(t("build.portableIo"))}</h3>
        </div>
        <div class="wb-btn-row">
          <button type="button" id="btn-export-json" class="wb-btn">${esc(t("build.exportJson"))}</button>
          <label class="wb-btn" for="input-import-json">${esc(t("build.importJson"))}</label>
          <input type="file" id="input-import-json" accept=".json,application/json" class="sr-only" />
        </div>
      </div>
    `;

    this._wireBuildForms(el);
  }

  _extractRegistryKeys(regBucket, fallback) {
    if (Array.isArray(regBucket) && regBucket.length > 0) {
      return regBucket.map((item) => (typeof item === "string" ? item : item.id || item.contract_id || item.name)).filter(Boolean);
    }
    if (regBucket && typeof regBucket === "object") {
      const keys = Object.keys(regBucket);
      if (keys.length > 0) return keys;
    }
    return fallback;
  }

  _wireBuildForms(el) {
    el.querySelector("#form-add-entity")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const eid = String(fd.get("entity_id") || "").trim();
      const name = String(fd.get("name") || "").trim();
      if (!eid || !name) return;
      const cmds = [
        {
          command_type: "upsert_entity",
          payload: {
            entity_id: eid,
            name,
            entity_type: String(fd.get("entity_type") || "generic"),
            focus_tier: String(fd.get("focus_tier") || "standard"),
            ontological_mode: String(fd.get("ontological_mode") || "existent"),
            predication_policy: String(fd.get("predication_policy") || "normal"),
          },
        },
        {
          command_type: "add_visual_binding",
          payload: {
            binding_id: `vb_${eid}_${Date.now()}`,
            entity_id: eid,
            visual_mode: "parametric",
            shape: String(fd.get("shape") || "box"),
            color: String(fd.get("color") || "#3d7a8a"),
            opacity: fd.get("is_container") ? 0.25 : 0.9,
          },
        },
      ];
      if (fd.get("is_container")) {
        cmds.push({
          command_type: "add_capability",
          payload: {
            capability_id: `cap_${eid}_container`,
            entity_id: eid,
            capability_type: "Container",
          },
        });
      }
      this.handlers.onCommitCommands?.(cmds, t("toast.addedEntity", { name }));
    });

    el.querySelector("#form-set-anchor")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const eid = String(fd.get("entity_id") || "");
      if (!eid) return;
      const cmds = [
        {
          command_type: "set_anchor",
          payload: {
            anchor_id: `anc_${eid}_${Date.now()}`,
            entity_id: eid,
            container_id: String(fd.get("container_id") || "") || null,
            coords: [Number(fd.get("x")) || 0, Number(fd.get("y")) || 0, Number(fd.get("z")) || 0],
            stratum: Number(fd.get("stratum")) || 0,
            precision: String(fd.get("precision") || "exact"),
          },
        },
      ];
      this.handlers.onCommitCommands?.(cmds, t("toast.updatedAnchor", { id: eid }));
    });

    el.querySelector("#form-add-edge")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const src = String(fd.get("source_id") || "");
      const dst = String(fd.get("target_id") || "");
      if (!src || !dst) return;
      const cmds = [
        {
          command_type: "add_edge",
          payload: {
            edge_id: `edge_${Date.now()}`,
            contract_id: String(fd.get("contract_id") || "relation"),
            source_id: src,
            target_id: dst,
            projection: String(fd.get("projection") || "relation"),
            status: String(fd.get("status") || "open"),
          },
        },
      ];
      this.handlers.onCommitCommands?.(cmds, t("toast.addedEdge", { src, dst }));
    });

    el.querySelector("#form-add-event")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const label = String(fd.get("label") || "").trim();
      if (!label) return;
      const cmds = [
        {
          command_type: "add_event",
          payload: {
            event_id: `evt_${Date.now()}`,
            label,
            occurred_at: Number(fd.get("occurred_at")) || 0,
            scope_entity_id: String(fd.get("scope_entity_id") || "") || null,
            description: String(fd.get("description") || ""),
          },
        },
      ];
      this.handlers.onCommitCommands?.(cmds, t("toast.addedEvent", { label }));
    });

    el.querySelector("#form-add-revision")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const revId = String(fd.get("revision_id") || "").trim();
      const label = String(fd.get("label") || "").trim();
      if (!revId) return;
      const cmds = [
        {
          command_type: "create_revision",
          payload: {
            revision_id: revId,
            label: label || revId,
            at_time: Number(fd.get("at_time")),
          },
        },
      ];
      this.handlers.onCommitCommands?.(cmds, t("toast.createdRevision", { id: revId }));
    });

    el.querySelector("#form-upload-asset")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const fileInput = form.querySelector("input[name='file']");
      const file = fileInput?.files?.[0];
      const bindEntityId = String(form.querySelector("select[name='bind_entity_id']")?.value || "") || null;
      if (file) {
        this.handlers.onUploadAsset?.(file, bindEntityId);
      }
    });

    el.querySelector("#btn-export-json")?.addEventListener("click", () => {
      this.handlers.onExportSandbox?.();
    });

    el.querySelector("#input-import-json")?.addEventListener("change", (e) => {
      const file = e.currentTarget.files?.[0];
      if (file) {
        this.handlers.onImportSandbox?.(file);
        e.currentTarget.value = "";
      }
    });
  }

  _wireEntityLinks(root) {
    root.querySelectorAll("[data-select-entity]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.handlers.onSelectEntity?.(btn.dataset.selectEntity);
      });
    });
  }
}
