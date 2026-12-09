"""Dynamic law bindings, rule diagnostics/proposals, plugin envelopes, and trait arbitration."""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any, Iterable

from world_sandbox.kernel.receipt import EvaluationReceipt

PLUGIN_SLOTS: tuple[str, ...] = (
    "schema",
    "operators",
    "rules",
    "projections",
    "brief_adapter",
    "visuals",
    "composition",
)

MUTUALLY_EXCLUSIVE_TRAIT_KEYS: tuple[str, ...] = (
    "co_occupancy",
    "separability",
    "truth_algebra",
    "time_model",
    "identity_policy",
    "law_authority",
)


class TraitConflictError(ValueError):
    """Raised when mounted plugins declare incompatible traits without arbitration."""

    def __init__(self, message: str, conflicts: list[dict[str, Any]] | None = None) -> None:
        super().__init__(message)
        self.conflicts = list(conflicts or [])


@dataclass
class LawScopeBinding:
    """Dynamic scoped activation of a rule profile bound to a handle and validity window."""

    law_binding_id: str
    source_handle_id: str | None = None
    scope_ref: str = "global"
    rule_profile_id: str = "default"
    activation_condition: Any = None
    priority: int = 100
    conflict_policy: str = "priority_layered"
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    active: bool = True
    parameters: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "law_binding_id": self.law_binding_id,
            "source_handle_id": self.source_handle_id,
            "scope_ref": self.scope_ref,
            "rule_profile_id": self.rule_profile_id,
            "activation_condition": copy.deepcopy(self.activation_condition),
            "priority": self.priority,
            "conflict_policy": self.conflict_policy,
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "active": self.active,
            "parameters": copy.deepcopy(self.parameters),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> LawScopeBinding:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        return cls(
            law_binding_id=str(data.get("law_binding_id", "")),
            source_handle_id=(
                str(data["source_handle_id"]) if data.get("source_handle_id") is not None else None
            ),
            scope_ref=str(data.get("scope_ref", "global")),
            rule_profile_id=str(data.get("rule_profile_id", "default")),
            activation_condition=copy.deepcopy(data.get("activation_condition")),
            priority=int(data.get("priority", 100)),
            conflict_policy=str(data.get("conflict_policy", "priority_layered")),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            active=bool(data.get("active", True)),
            parameters=copy.deepcopy(dict(data.get("parameters") or {})),
        )


@dataclass
class RuleDiagnostic:
    """Structured diagnostic emitted by a pure-snapshot rule evaluator."""

    code: str
    severity: str = "error"
    message: str = ""
    entity_ids: list[str] = field(default_factory=list)
    rule_id: str = ""
    receipt_status: str = "verified"
    exempted: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "severity": self.severity,
            "message": self.message,
            "entity_ids": list(self.entity_ids),
            "rule_id": self.rule_id,
            "receipt_status": self.receipt_status,
            "exempted": self.exempted,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RuleDiagnostic:
        return cls(
            code=str(data.get("code", "")),
            severity=str(data.get("severity", "error")),
            message=str(data.get("message", "")),
            entity_ids=[str(x) for x in (data.get("entity_ids") or [])],
            rule_id=str(data.get("rule_id", "")),
            receipt_status=str(data.get("receipt_status", "verified")),
            exempted=bool(data.get("exempted", False)),
        )


@dataclass
class RuleProposal:
    """Proposed state transition emitted by a rule evaluator for CommandBus review."""

    proposal_id: str
    command_type: str
    payload: dict[str, Any] = field(default_factory=dict)
    reason: str = ""
    source_rule_id: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "proposal_id": self.proposal_id,
            "command_type": self.command_type,
            "payload": copy.deepcopy(self.payload),
            "reason": self.reason,
            "source_rule_id": self.source_rule_id,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RuleProposal:
        return cls(
            proposal_id=str(data.get("proposal_id", "")),
            command_type=str(data.get("command_type", "")),
            payload=copy.deepcopy(dict(data.get("payload") or {})),
            reason=str(data.get("reason", "")),
            source_rule_id=str(data.get("source_rule_id", "")),
        )


@dataclass
class PluginManifest:
    """Seven-slot plugin descriptor with version metadata and trait declarations."""

    plugin_id: str
    plugin_semver: str = "1.0.0"
    schema_version: str = "1"
    kind: str = "declarative"
    title: str = ""
    description: str = ""
    slots: list[str] = field(default_factory=list)
    traits: dict[str, Any] = field(default_factory=dict)
    requires_trust: bool = False
    entry_point: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "plugin_id": self.plugin_id,
            "plugin_semver": self.plugin_semver,
            "schema_version": self.schema_version,
            "kind": self.kind,
            "title": self.title,
            "description": self.description,
            "slots": list(self.slots),
            "traits": copy.deepcopy(self.traits),
            "requires_trust": self.requires_trust,
            "entry_point": self.entry_point,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PluginManifest:
        return cls(
            plugin_id=str(data.get("plugin_id", "")),
            plugin_semver=str(data.get("plugin_semver", "1.0.0")),
            schema_version=str(data.get("schema_version", "1")),
            kind=str(data.get("kind", "declarative")),
            title=str(data.get("title", "")),
            description=str(data.get("description", "")),
            slots=[str(s) for s in (data.get("slots") or [])],
            traits=copy.deepcopy(dict(data.get("traits") or {})),
            requires_trust=bool(data.get("requires_trust", False)),
            entry_point=str(data["entry_point"]) if data.get("entry_point") is not None else None,
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class ExtensionEnvelope:
    """Versioned persistence envelope guaranteeing lossless unmount degradation."""

    plugin_id: str
    plugin_semver: str = "1.0.0"
    schema_version: str = "1"
    status: str = "active"
    payload: dict[str, Any] = field(default_factory=dict)
    origin_domain: str | None = None

    def mark_absent(self) -> ExtensionEnvelope:
        return ExtensionEnvelope(
            plugin_id=self.plugin_id,
            plugin_semver=self.plugin_semver,
            schema_version=self.schema_version,
            status="plugin_absent_opaque",
            payload=copy.deepcopy(self.payload),
            origin_domain=self.origin_domain,
        )

    def mark_dormant(self, origin_domain: str | None = None) -> ExtensionEnvelope:
        return ExtensionEnvelope(
            plugin_id=self.plugin_id,
            plugin_semver=self.plugin_semver,
            schema_version=self.schema_version,
            status="preserve_opaque_dormant",
            payload=copy.deepcopy(self.payload),
            origin_domain=origin_domain if origin_domain is not None else self.origin_domain,
        )

    def reactivate(self) -> ExtensionEnvelope:
        return ExtensionEnvelope(
            plugin_id=self.plugin_id,
            plugin_semver=self.plugin_semver,
            schema_version=self.schema_version,
            status="active",
            payload=copy.deepcopy(self.payload),
            origin_domain=self.origin_domain,
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "plugin_id": self.plugin_id,
            "plugin_semver": self.plugin_semver,
            "schema_version": self.schema_version,
            "status": self.status,
            "payload": copy.deepcopy(self.payload),
            "origin_domain": self.origin_domain,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ExtensionEnvelope:
        return cls(
            plugin_id=str(data.get("plugin_id", "")),
            plugin_semver=str(data.get("plugin_semver", "1.0.0")),
            schema_version=str(data.get("schema_version", "1")),
            status=str(data.get("status", "active")),
            payload=copy.deepcopy(dict(data.get("payload") or {})),
            origin_domain=(
                str(data["origin_domain"]) if data.get("origin_domain") is not None else None
            ),
        )


def _scopes_overlap(scope_a: str, scope_b: str) -> bool:
    if scope_a == "global" or scope_b == "global":
        return True
    return scope_a == scope_b


def detect_trait_conflicts(
    manifests: list[PluginManifest],
    law_bindings: list[LawScopeBinding] | None = None,
) -> list[dict[str, Any]]:
    """Detect unarbitrated trait incompatibilities among mounted plugins."""
    bindings = list(law_bindings or [])
    prioritized_profiles: dict[tuple[str, str], int] = {}
    for binding in bindings:
        if binding.active:
            prioritized_profiles[(binding.scope_ref, binding.rule_profile_id)] = binding.priority

    def _has_priority_arbitration(a: PluginManifest, b: PluginManifest, scope: str) -> bool:
        pa = prioritized_profiles.get((scope, a.plugin_id))
        pb = prioritized_profiles.get((scope, b.plugin_id))
        if pa is None:
            pa = prioritized_profiles.get(("global", a.plugin_id))
        if pb is None:
            pb = prioritized_profiles.get(("global", b.plugin_id))
        return pa is not None and pb is not None and pa != pb

    conflicts: list[dict[str, Any]] = []
    for i in range(len(manifests)):
        ma = manifests[i]
        scope_a = str(ma.traits.get("scope", "global"))
        for j in range(i + 1, len(manifests)):
            mb = manifests[j]
            scope_b = str(mb.traits.get("scope", "global"))
            if not _scopes_overlap(scope_a, scope_b):
                continue
            shared_scope = scope_a if scope_a == scope_b else "global"
            if _has_priority_arbitration(ma, mb, shared_scope):
                continue

            # Explicit incompatibility declaration
            incompat_a = set(ma.traits.get("incompatible_traits") or [])
            incompat_b = set(mb.traits.get("incompatible_traits") or [])
            declared_a = set(ma.traits.get("provides_traits") or [])
            declared_b = set(mb.traits.get("provides_traits") or [])
            if (incompat_a & declared_b) or (incompat_b & declared_a):
                conflicts.append(
                    {
                        "plugin_a": ma.plugin_id,
                        "plugin_b": mb.plugin_id,
                        "scope": shared_scope,
                        "trait": "incompatible_traits",
                        "values": sorted((incompat_a & declared_b) | (incompat_b & declared_a)),
                    }
                )
                continue

            # Exclusive group conflict
            grp_a = ma.traits.get("exclusive_group")
            grp_b = mb.traits.get("exclusive_group")
            if grp_a and grp_b and grp_a == grp_b:
                conflicts.append(
                    {
                        "plugin_a": ma.plugin_id,
                        "plugin_b": mb.plugin_id,
                        "scope": shared_scope,
                        "trait": "exclusive_group",
                        "values": [str(grp_a)],
                    }
                )
                continue

            # Mutually exclusive scalar trait keys
            for key in MUTUALLY_EXCLUSIVE_TRAIT_KEYS:
                if key in ma.traits and key in mb.traits and ma.traits[key] != mb.traits[key]:
                    conflicts.append(
                        {
                            "plugin_a": ma.plugin_id,
                            "plugin_b": mb.plugin_id,
                            "scope": shared_scope,
                            "trait": key,
                            "values": [ma.traits[key], mb.traits[key]],
                        }
                    )
    return conflicts


def arbitrate_diagnostics(
    entries: list[tuple[int, str, list[RuleDiagnostic]]],
    policy: str = "priority_layered",
) -> tuple[list[RuleDiagnostic], EvaluationReceipt]:
    """Arbitrate diagnostics produced by concurrent scoped rule evaluators.

    Each entry is (priority, rule_profile_id, diagnostics).
    Higher priority integer wins in priority_layered mode.
    """
    if not entries:
        return [], EvaluationReceipt(status="verified")

    ordered = sorted(entries, key=lambda item: item[0], reverse=True)
    receipt = EvaluationReceipt(status="verified", details={"conflict_policy": policy})

    if policy == "strict_veto":
        all_diags: list[RuleDiagnostic] = []
        for _, _, diags in ordered:
            all_diags.extend(diags)
        if any(d.severity == "error" and not d.exempted for d in all_diags):
            receipt.elevate_status("counterexample")
        return all_diags, receipt

    if policy == "branch_or_paraconsistent":
        combined: list[RuleDiagnostic] = []
        for _, profile_id, diags in ordered:
            for d in diags:
                cloned = RuleDiagnostic.from_dict(d.to_dict())
                if cloned.severity == "error" and not cloned.exempted:
                    cloned.severity = "warning"
                    cloned.message = f"[paraconsistent:{profile_id}] {cloned.message}"
                combined.append(cloned)
        if combined:
            receipt.elevate_status("assumed_by_axiom")
            receipt.add_assumption("concurrent_rule_conflict_retained_paraconsistently")
        return combined, receipt

    # Default: priority_layered (highest priority diagnostic per (code, sorted entity_ids) wins)
    winner_map: dict[tuple[str, tuple[str, ...]], RuleDiagnostic] = {}
    superseded: list[str] = []
    for priority, profile_id, diags in ordered:
        for d in diags:
            key = (d.code, tuple(sorted(d.entity_ids)))
            if key not in winner_map:
                winner_map[key] = d
            else:
                superseded.append(f"{profile_id}:{d.code}@p={priority}")
    if superseded:
        receipt.details["superseded_diagnostics"] = superseded
    result = list(winner_map.values())
    if any(d.severity == "error" and not d.exempted for d in result):
        receipt.elevate_status("counterexample")
    return result, receipt


# ======================================================================
# Executable LawScopeBinding Cascade Solver
# ======================================================================


def _normalize_law_states(states_by_entity: Any) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    if isinstance(states_by_entity, dict):
        for eid_raw, val in states_by_entity.items():
            eid = str(eid_raw)
            if isinstance(val, dict):
                out[eid] = {str(mk): str(mv) for mk, mv in val.items() if mv is not None}
            elif isinstance(val, list):
                m_map: dict[str, str] = {}
                for rec in val:
                    if isinstance(rec, dict):
                        mk = str(rec.get("machine_id") or "state")
                        mv = rec.get("value")
                        if mv is not None:
                            m_map[mk] = str(mv)
                out[eid] = m_map
            elif val is not None:
                out[eid] = {"status": str(val)}
    elif isinstance(states_by_entity, list):
        for rec in states_by_entity:
            if not isinstance(rec, dict):
                continue
            eid = str(rec.get("entity_id") or "")
            if not eid:
                continue
            mk = str(rec.get("machine_id") or "state")
            mv = rec.get("value")
            if mv is not None:
                out.setdefault(eid, {})[mk] = str(mv)
    return out


def _normalize_rule_profiles(rule_profiles: Any) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    if isinstance(rule_profiles, dict):
        for key, raw in rule_profiles.items():
            if not isinstance(raw, dict):
                continue
            spec = raw.get("spec") if isinstance(raw.get("spec"), dict) else raw
            out[str(key)] = copy.deepcopy(spec)
    elif isinstance(rule_profiles, (list, tuple)):
        for raw in rule_profiles:
            if not isinstance(raw, dict):
                continue
            key = str(raw.get("key") or raw.get("rule_profile_id") or raw.get("id") or "")
            if not key:
                continue
            spec = raw.get("spec") if isinstance(raw.get("spec"), dict) else raw
            out[key] = copy.deepcopy(spec)
    return out


def _normalize_base_temporal_regimes(base_temporal_regimes: Any) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    if isinstance(base_temporal_regimes, dict):
        for k, v in base_temporal_regimes.items():
            if hasattr(v, "to_dict"):
                d = v.to_dict()
            elif isinstance(v, dict):
                d = copy.deepcopy(v)
            else:
                continue
            did = str(d.get("domain_id") or k)
            d["domain_id"] = did
            out[did] = d
    elif isinstance(base_temporal_regimes, (list, tuple)):
        for v in base_temporal_regimes:
            if hasattr(v, "to_dict"):
                d = v.to_dict()
            elif isinstance(v, dict):
                d = copy.deepcopy(v)
            else:
                continue
            did = str(d.get("domain_id") or "")
            if did:
                out[did] = d
    return out


def _eval_state_predicate(
    pred: dict[str, Any],
    *,
    default_entity_id: str | None,
    effective_states: dict[str, dict[str, str]],
    overridden_entities: set[str],
) -> tuple[bool, str]:
    eid = str(pred.get("entity_id") or default_entity_id or "")
    mid = pred.get("machine_id")
    ent_states = effective_states.get(eid, {})
    override_tag = " (grounding_override)" if eid in overridden_entities else ""

    if mid is not None:
        actual = ent_states.get(str(mid))
        target_label = f"{eid}.{mid}"
    else:
        actual = next(iter(ent_states.values()), None)
        target_label = f"{eid}.*"

    if "equals" in pred:
        expected = str(pred["equals"])
        ok = actual is not None and str(actual) == expected
        return ok, f"state_{'match' if ok else 'mismatch'}:{target_label}={actual}=={expected}{override_tag}"
    if "not_equals" in pred:
        forbidden = str(pred["not_equals"])
        ok = actual is None or str(actual) != forbidden
        return ok, f"state_{'match' if ok else 'mismatch'}:{target_label}={actual}!={forbidden}{override_tag}"
    if "in" in pred and isinstance(pred["in"], (list, tuple, set)):
        allowed = [str(x) for x in pred["in"]]
        ok = actual is not None and str(actual) in allowed
        return ok, f"state_{'match' if ok else 'mismatch'}:{target_label}={actual} in {allowed}{override_tag}"
    if "not_in" in pred and isinstance(pred["not_in"], (list, tuple, set)):
        disallowed = [str(x) for x in pred["not_in"]]
        ok = actual is None or str(actual) not in disallowed
        return ok, f"state_{'match' if ok else 'mismatch'}:{target_label}={actual} not in {disallowed}{override_tag}"

    # Fallback: truthy presence check
    ok = actual is not None
    return ok, f"state_{'present' if ok else 'absent'}:{target_label}{override_tag}"


def _eval_activation_condition(
    cond: Any,
    *,
    source_handle_id: str | None,
    entities_by_id: dict[str, dict[str, Any]],
    effective_states: dict[str, dict[str, str]],
    caps_by_entity: dict[str, list[dict[str, Any]]],
    grounding_status: dict[str, str],
    overridden_entities: set[str],
) -> tuple[bool, str]:
    if cond is None or cond == {}:
        return True, "unconditional"
    if isinstance(cond, bool):
        return cond, f"literal_bool:{cond}"
    if not isinstance(cond, dict):
        return bool(cond), "truthy_condition"

    if "all" in cond and isinstance(cond["all"], list):
        reasons: list[str] = []
        for sub in cond["all"]:
            ok, r = _eval_activation_condition(
                sub,
                source_handle_id=source_handle_id,
                entities_by_id=entities_by_id,
                effective_states=effective_states,
                caps_by_entity=caps_by_entity,
                grounding_status=grounding_status,
                overridden_entities=overridden_entities,
            )
            reasons.append(r)
            if not ok:
                return False, f"all_failed({r})"
        return True, f"all_passed({'; '.join(reasons)})"

    if "any" in cond and isinstance(cond["any"], list):
        reasons = []
        for sub in cond["any"]:
            ok, r = _eval_activation_condition(
                sub,
                source_handle_id=source_handle_id,
                entities_by_id=entities_by_id,
                effective_states=effective_states,
                caps_by_entity=caps_by_entity,
                grounding_status=grounding_status,
                overridden_entities=overridden_entities,
            )
            reasons.append(r)
            if ok:
                return True, f"any_passed({r})"
        return False, f"any_failed({'; '.join(reasons)})"

    if "not" in cond:
        ok, r = _eval_activation_condition(
            cond["not"],
            source_handle_id=source_handle_id,
            entities_by_id=entities_by_id,
            effective_states=effective_states,
            caps_by_entity=caps_by_entity,
            grounding_status=grounding_status,
            overridden_entities=overridden_entities,
        )
        return (not ok), f"not({r})"

    if "state" in cond and isinstance(cond["state"], dict):
        return _eval_state_predicate(
            cond["state"],
            default_entity_id=source_handle_id,
            effective_states=effective_states,
            overridden_entities=overridden_entities,
        )

    if "exists" in cond or "in_world_exists" in cond:
        target = str(cond.get("exists") or cond.get("in_world_exists") or source_handle_id or "")
        ent = entities_by_id.get(target)
        ok = isinstance(ent, dict) and ent.get("in_world_exists", True) is True
        return ok, f"in_world_exists:{target}={ok}"

    if "grounded" in cond:
        target = str(cond.get("grounded") or source_handle_id or "")
        st = grounding_status.get(target, "grounded")
        ok = st == "grounded"
        return ok, f"grounding_status:{target}={st}"

    if "has_capability" in cond or "capability" in cond:
        cap_spec = cond.get("has_capability") or cond.get("capability")
        if isinstance(cap_spec, dict):
            eid = str(cap_spec.get("entity_id") or source_handle_id or "")
            ctype = str(cap_spec.get("capability_type") or cap_spec.get("type") or "")
        else:
            eid = str(source_handle_id or "")
            ctype = str(cap_spec or "")
        caps = caps_by_entity.get(eid, [])
        ok = any(
            isinstance(c, dict) and str(c.get("capability_type") or "") == ctype
            for c in caps
        )
        return ok, f"has_capability:{eid}:{ctype}={ok}"

    if "attr" in cond and isinstance(cond["attr"], dict):
        ap = cond["attr"]
        eid = str(ap.get("entity_id") or source_handle_id or "")
        key = str(ap.get("key") or "")
        attrs = (entities_by_id.get(eid) or {}).get("attrs") or {}
        actual = attrs.get(key) if isinstance(attrs, dict) else None
        if "equals" in ap:
            ok = actual == ap["equals"]
            return ok, f"attr:{eid}.{key}={actual}=={ap['equals']}"
        ok = bool(actual)
        return ok, f"attr:{eid}.{key}={ok}"

    # Shorthand flat state predicate
    if any(k in cond for k in ("machine_id", "equals", "not_equals", "in", "not_in")):
        return _eval_state_predicate(
            cond,
            default_entity_id=source_handle_id,
            effective_states=effective_states,
            overridden_entities=overridden_entities,
        )

    return True, "unrecognized_condition_passthrough"


def evaluate_law_cascade(
    *,
    law_bindings: Iterable[LawScopeBinding | dict[str, Any]],
    rule_profiles: dict[str, Any] | list[dict[str, Any]],
    entities_by_id: dict[str, dict[str, Any]],
    states_by_entity: dict[str, Any] | list[dict[str, Any]],
    caps_by_entity: dict[str, list[dict[str, Any]]] | None,
    grounding_result: dict[str, Any] | None = None,
    base_temporal_regimes: dict[str, Any] | list[Any] | None = None,
) -> dict[str, Any]:
    """Evaluate dynamic LawScopeBindings with post-grounding states and priority-ordered effects.

    Returns active/inactive laws, effective per-domain temporal regimes (reverting automatically
    to base regimes when overriding laws deactivate), active domain rule effects, and cascade_trace.
    """
    norm_states = _normalize_law_states(states_by_entity)
    profiles_map = _normalize_rule_profiles(rule_profiles)
    caps_map: dict[str, list[dict[str, Any]]] = dict(caps_by_entity or {})
    base_regimes_map = _normalize_base_temporal_regimes(base_temporal_regimes)

    # Apply post-grounding effective state overrides
    grounding_status: dict[str, str] = {}
    broken_deps: dict[str, list[dict[str, Any]]] = {}
    overridden_entities: set[str] = set()
    effective_states: dict[str, dict[str, str]] = {
        eid: dict(m_map) for eid, m_map in norm_states.items()
    }

    if isinstance(grounding_result, dict):
        raw_gs = grounding_result.get("grounding_status")
        if isinstance(raw_gs, dict):
            grounding_status = {str(k): str(v) for k, v in raw_gs.items()}
        raw_bd = grounding_result.get("broken_dependencies")
        if isinstance(raw_bd, dict):
            broken_deps = {str(k): copy.deepcopy(list(v)) for k, v in raw_bd.items()}
        raw_overrides = grounding_result.get("effective_states_override")
        if isinstance(raw_overrides, dict):
            for eid_raw, m_overrides in raw_overrides.items():
                eid = str(eid_raw)
                if isinstance(m_overrides, dict) and m_overrides:
                    overridden_entities.add(eid)
                    effective_states.setdefault(eid, {}).update(
                        {str(mk): str(mv) for mk, mv in m_overrides.items()}
                    )

    bindings_norm: list[LawScopeBinding] = []
    for raw_b in law_bindings or []:
        if isinstance(raw_b, LawScopeBinding):
            bindings_norm.append(raw_b)
        elif isinstance(raw_b, dict):
            bindings_norm.append(LawScopeBinding.from_dict(raw_b))

    # Deterministic priority descending, tie-break by law_binding_id
    bindings_sorted = sorted(bindings_norm, key=lambda b: (-b.priority, b.law_binding_id))

    def _resolve_conflict_policy(p1: str, p2: str) -> str:
        norm = {
            str(p1 or "priority_layered").strip().lower(),
            str(p2 or "priority_layered").strip().lower(),
        }
        if "strict_veto" in norm:
            return "strict_veto"
        if "branch_or_paraconsistent" in norm:
            return "branch_or_paraconsistent"
        return "priority_layered"

    active_laws: list[dict[str, Any]] = []
    inactive_laws: list[dict[str, Any]] = []
    cascade_trace: list[dict[str, Any]] = []
    law_conflicts: list[dict[str, Any]] = []
    effective_temporal_regimes: dict[str, dict[str, Any]] = copy.deepcopy(base_regimes_map)
    temporal_override_winner: dict[str, str] = {}
    rigidity_active_sum: dict[str, float] = {}
    rigidity_total_sum: dict[str, float] = {}
    temporal_anomalies: list[dict[str, Any]] = []
    fracture_by_scope: dict[str, float] = {}
    active_law_override: dict[str, Any] = {"mode": "none", "quantize_hz": 0.0, "strength": 0.0}
    temporal_override_policy: dict[str, str] = {}
    temporal_override_value: dict[str, Any] = {}
    rule_toggle_owner: dict[str, dict[str, tuple[str, str, str]]] = {}
    modifier_owner: dict[str, dict[str, tuple[str, str, Any]]] = {}
    active_domain_effects: dict[str, dict[str, Any]] = {}
    has_strict_veto_conflict = False
    has_paraconsistent_conflict = False

    for binding in bindings_sorted:
        src_id = binding.source_handle_id
        src_gs = grounding_status.get(src_id) if src_id is not None else None
        src_broken = broken_deps.get(src_id, []) if src_id is not None else []
        src_ent = entities_by_id.get(src_id) if src_id is not None else None
        src_mode = str((src_ent or {}).get("ontological_mode") or "").strip().lower()
        allow_non_existent = bool(
            (isinstance(binding.activation_condition, dict) and binding.activation_condition.get("allow_non_existent"))
            or (isinstance(binding.parameters, dict) and binding.parameters.get("allow_non_existent"))
        )

        is_active = True
        reason = "active"

        if not binding.active:
            is_active = False
            reason = "binding_flag_inactive"
        elif (
            src_id is not None
            and src_ent is not None
            and src_ent.get("in_world_exists") is False
            and not allow_non_existent
            and src_mode != "non_existent_active"
        ):
            is_active = False
            reason = f"source_handle_non_existent:{src_id}"
        else:
            cond_ok, cond_reason = _eval_activation_condition(
                binding.activation_condition,
                source_handle_id=src_id,
                entities_by_id=entities_by_id,
                effective_states=effective_states,
                caps_by_entity=caps_map,
                grounding_status=grounding_status,
                overridden_entities=overridden_entities,
            )
            if not cond_ok:
                is_active = False
                reason = cond_reason
            elif src_id is not None and src_gs == "ungrounded_cascade":
                is_active = False
                reason = f"source_handle_ungrounded_cascade:{src_id}"
            else:
                reason = cond_reason

        applied_effects: dict[str, Any] = {}
        entry_summary = {
            "law_binding_id": binding.law_binding_id,
            "source_handle_id": src_id,
            "scope_ref": binding.scope_ref,
            "rule_profile_id": binding.rule_profile_id,
            "priority": binding.priority,
            "conflict_policy": binding.conflict_policy,
            "active": is_active,
            "reason": reason,
            "grounding_cascade_involved": bool(src_gs == "ungrounded_cascade" or (src_id in overridden_entities)),
        }

        if is_active:
            profile_spec = profiles_map.get(binding.rule_profile_id, {})
            effects: dict[str, Any] = {}
            if isinstance(profile_spec.get("effects"), dict):
                effects.update(copy.deepcopy(profile_spec["effects"]))
            if isinstance(binding.parameters.get("effects"), dict):
                effects.update(copy.deepcopy(binding.parameters["effects"]))

            scope = binding.scope_ref
            dom_eff = active_domain_effects.setdefault(
                scope,
                {
                    "scope_ref": scope,
                    "active_law_ids": [],
                    "enabled_rules": [],
                    "disabled_rules": [],
                    "enforced_invariants": [],
                    "domain_modifiers": {},
                    "temporal_regime_override": None,
                    "conflicts": [],
                },
            )
            dom_eff["active_law_ids"].append(binding.law_binding_id)
            scope_rule_owners = rule_toggle_owner.setdefault(scope, {})
            scope_mod_owners = modifier_owner.setdefault(scope, {})

            for inv in profile_spec.get("enforces") or []:
                inv_s = str(inv)
                if inv_s not in dom_eff["enforced_invariants"]:
                    dom_eff["enforced_invariants"].append(inv_s)

            # Policy-aware rule enable/disable arbitration
            for rid in effects.get("enable_rules") or []:
                rid_s = str(rid)
                if rid_s in dom_eff["disabled_rules"]:
                    win_id, win_pol, _ = scope_rule_owners.get(rid_s, ("", "priority_layered", "disabled"))
                    eff_pol = _resolve_conflict_policy(win_pol, binding.conflict_policy)
                    if eff_pol == "strict_veto":
                        has_strict_veto_conflict = True
                        conflict_rec = {
                            "scope_ref": scope,
                            "kind": "rule_toggle",
                            "key": rid_s,
                            "policy": "strict_veto",
                            "winning_law_id": win_id,
                            "conflicting_law_id": binding.law_binding_id,
                            "winning_value": "disabled",
                            "conflicting_value": "enabled",
                            "resolution": "vetoed",
                        }
                        law_conflicts.append(conflict_rec)
                        dom_eff["conflicts"].append(conflict_rec)
                        dom_eff.setdefault("vetoed_rules", [])
                        if rid_s not in dom_eff["vetoed_rules"]:
                            dom_eff["vetoed_rules"].append(rid_s)
                        applied_effects.setdefault("conflict_vetoed", []).append(f"rule:{rid_s}")
                    elif eff_pol == "branch_or_paraconsistent":
                        has_paraconsistent_conflict = True
                        if rid_s not in dom_eff["enabled_rules"]:
                            dom_eff["enabled_rules"].append(rid_s)
                            applied_effects.setdefault("enabled_rules", []).append(rid_s)
                        conflict_rec = {
                            "scope_ref": scope,
                            "kind": "rule_toggle",
                            "key": rid_s,
                            "policy": "branch_or_paraconsistent",
                            "winning_law_id": win_id,
                            "conflicting_law_id": binding.law_binding_id,
                            "winning_value": "disabled",
                            "conflicting_value": "enabled",
                            "resolution": "retained_paraconsistently",
                        }
                        law_conflicts.append(conflict_rec)
                        dom_eff["conflicts"].append(conflict_rec)
                        applied_effects.setdefault("paraconsistent_conflicts", []).append(f"rule:{rid_s}")
                elif rid_s not in dom_eff["enabled_rules"]:
                    dom_eff["enabled_rules"].append(rid_s)
                    applied_effects.setdefault("enabled_rules", []).append(rid_s)
                    scope_rule_owners[rid_s] = (binding.law_binding_id, binding.conflict_policy, "enabled")

            for rid in effects.get("disable_rules") or []:
                rid_s = str(rid)
                if rid_s in dom_eff["enabled_rules"]:
                    win_id, win_pol, _ = scope_rule_owners.get(rid_s, ("", "priority_layered", "enabled"))
                    eff_pol = _resolve_conflict_policy(win_pol, binding.conflict_policy)
                    if eff_pol == "strict_veto":
                        has_strict_veto_conflict = True
                        dom_eff["enabled_rules"].remove(rid_s)
                        if rid_s not in dom_eff["disabled_rules"]:
                            dom_eff["disabled_rules"].append(rid_s)
                        dom_eff.setdefault("vetoed_rules", [])
                        if rid_s not in dom_eff["vetoed_rules"]:
                            dom_eff["vetoed_rules"].append(rid_s)
                        conflict_rec = {
                            "scope_ref": scope,
                            "kind": "rule_toggle",
                            "key": rid_s,
                            "policy": "strict_veto",
                            "winning_law_id": win_id,
                            "conflicting_law_id": binding.law_binding_id,
                            "winning_value": "enabled",
                            "conflicting_value": "disabled",
                            "resolution": "vetoed",
                        }
                        law_conflicts.append(conflict_rec)
                        dom_eff["conflicts"].append(conflict_rec)
                        applied_effects.setdefault("conflict_vetoed", []).append(f"rule:{rid_s}")
                    elif eff_pol == "branch_or_paraconsistent":
                        has_paraconsistent_conflict = True
                        if rid_s not in dom_eff["disabled_rules"]:
                            dom_eff["disabled_rules"].append(rid_s)
                            applied_effects.setdefault("disabled_rules", []).append(rid_s)
                        conflict_rec = {
                            "scope_ref": scope,
                            "kind": "rule_toggle",
                            "key": rid_s,
                            "policy": "branch_or_paraconsistent",
                            "winning_law_id": win_id,
                            "conflicting_law_id": binding.law_binding_id,
                            "winning_value": "enabled",
                            "conflicting_value": "disabled",
                            "resolution": "retained_paraconsistently",
                        }
                        law_conflicts.append(conflict_rec)
                        dom_eff["conflicts"].append(conflict_rec)
                        applied_effects.setdefault("paraconsistent_conflicts", []).append(f"rule:{rid_s}")
                elif rid_s not in dom_eff["disabled_rules"]:
                    dom_eff["disabled_rules"].append(rid_s)
                    applied_effects.setdefault("disabled_rules", []).append(rid_s)
                    scope_rule_owners[rid_s] = (binding.law_binding_id, binding.conflict_policy, "disabled")

            # Policy-aware domain modifiers arbitration
            raw_mods = effects.get("domain_modifiers")
            if isinstance(raw_mods, dict):
                for mk, mv in raw_mods.items():
                    mk_s = str(mk)
                    if mk_s not in dom_eff["domain_modifiers"]:
                        dom_eff["domain_modifiers"][mk_s] = copy.deepcopy(mv)
                        applied_effects.setdefault("domain_modifiers", {})[mk_s] = copy.deepcopy(mv)
                        scope_mod_owners[mk_s] = (binding.law_binding_id, binding.conflict_policy, copy.deepcopy(mv))
                    else:
                        win_id, win_pol, win_val = scope_mod_owners[mk_s]
                        if win_val != mv:
                            eff_pol = _resolve_conflict_policy(win_pol, binding.conflict_policy)
                            if eff_pol == "strict_veto":
                                has_strict_veto_conflict = True
                                conflict_rec = {
                                    "scope_ref": scope,
                                    "kind": "domain_modifier",
                                    "key": mk_s,
                                    "policy": "strict_veto",
                                    "winning_law_id": win_id,
                                    "conflicting_law_id": binding.law_binding_id,
                                    "winning_value": copy.deepcopy(win_val),
                                    "conflicting_value": copy.deepcopy(mv),
                                    "resolution": "vetoed",
                                }
                                law_conflicts.append(conflict_rec)
                                dom_eff["conflicts"].append(conflict_rec)
                                applied_effects.setdefault("conflict_vetoed", []).append(f"modifier:{mk_s}")
                            elif eff_pol == "branch_or_paraconsistent":
                                has_paraconsistent_conflict = True
                                para_mods = dom_eff.setdefault("paraconsistent_modifiers", {})
                                entries = para_mods.setdefault(
                                    mk_s,
                                    [{"law_binding_id": win_id, "value": copy.deepcopy(win_val)}],
                                )
                                entries.append({"law_binding_id": binding.law_binding_id, "value": copy.deepcopy(mv)})
                                conflict_rec = {
                                    "scope_ref": scope,
                                    "kind": "domain_modifier",
                                    "key": mk_s,
                                    "policy": "branch_or_paraconsistent",
                                    "winning_law_id": win_id,
                                    "conflicting_law_id": binding.law_binding_id,
                                    "winning_value": copy.deepcopy(win_val),
                                    "conflicting_value": copy.deepcopy(mv),
                                    "resolution": "retained_paraconsistently",
                                }
                                law_conflicts.append(conflict_rec)
                                dom_eff["conflicts"].append(conflict_rec)
                                applied_effects.setdefault("paraconsistent_conflicts", []).append(f"modifier:{mk_s}")

            # Policy-aware temporal_regime_override
            raw_tr_override = effects.get("temporal_regime_override")
            if raw_tr_override is not None:
                if scope not in temporal_override_winner:
                    temporal_override_winner[scope] = binding.law_binding_id
                    temporal_override_policy[scope] = binding.conflict_policy
                    base_copy = copy.deepcopy(
                        base_regimes_map.get(
                            scope,
                            {
                                "domain_id": scope,
                                "regime": "linear",
                                "time_dilation_rate": 1.0,
                                "coupling_rule": {},
                                "metadata": {},
                            },
                        )
                    )
                    base_regime_name = str(base_copy.get("regime", "linear"))
                    if isinstance(raw_tr_override, dict):
                        new_regime = str(raw_tr_override.get("regime") or base_regime_name)
                        base_copy["regime"] = new_regime
                        if raw_tr_override.get("time_dilation_rate") is not None:
                            base_copy["time_dilation_rate"] = float(raw_tr_override["time_dilation_rate"])
                        if isinstance(raw_tr_override.get("coupling_rule"), dict):
                            merged_cr = dict(base_copy.get("coupling_rule") or {})
                            merged_cr.update(copy.deepcopy(raw_tr_override["coupling_rule"]))
                            base_copy["coupling_rule"] = merged_cr
                        if isinstance(raw_tr_override.get("metadata"), dict):
                            merged_md = dict(base_copy.get("metadata") or {})
                            merged_md.update(copy.deepcopy(raw_tr_override["metadata"]))
                            base_copy["metadata"] = merged_md
                    else:
                        new_regime = str(raw_tr_override)
                        base_copy["regime"] = new_regime

                    if effects.get("time_dilation_rate") is not None:
                        base_copy["time_dilation_rate"] = float(effects["time_dilation_rate"])
                    if isinstance(effects.get("coupling_rule"), dict):
                        merged_cr = dict(base_copy.get("coupling_rule") or {})
                        merged_cr.update(copy.deepcopy(effects["coupling_rule"]))
                        base_copy["coupling_rule"] = merged_cr
                    if isinstance(effects.get("temporal_metadata"), dict):
                        merged_md = dict(base_copy.get("metadata") or {})
                        merged_md.update(copy.deepcopy(effects["temporal_metadata"]))
                        base_copy["metadata"] = merged_md

                    base_copy["domain_id"] = scope
                    base_copy["overridden_by_law_id"] = binding.law_binding_id
                    base_copy["base_regime"] = base_regime_name
                    effective_temporal_regimes[scope] = base_copy
                    temporal_override_value[scope] = new_regime
                    dom_eff["temporal_regime_override"] = new_regime
                    applied_effects["temporal_regime_override"] = new_regime
                else:
                    win_id = temporal_override_winner[scope]
                    win_pol = temporal_override_policy[scope]
                    win_regime = temporal_override_value[scope]
                    cand_regime = (
                        str(raw_tr_override.get("regime") or "")
                        if isinstance(raw_tr_override, dict)
                        else str(raw_tr_override)
                    )
                    eff_pol = _resolve_conflict_policy(win_pol, binding.conflict_policy)
                    if eff_pol == "strict_veto" and cand_regime != win_regime:
                        has_strict_veto_conflict = True
                        conflict_rec = {
                            "scope_ref": scope,
                            "kind": "temporal_regime_override",
                            "key": scope,
                            "policy": "strict_veto",
                            "winning_law_id": win_id,
                            "conflicting_law_id": binding.law_binding_id,
                            "winning_value": win_regime,
                            "conflicting_value": cand_regime,
                            "resolution": "vetoed",
                        }
                        law_conflicts.append(conflict_rec)
                        dom_eff["conflicts"].append(conflict_rec)
                        applied_effects.setdefault("conflict_vetoed", []).append(f"temporal_regime_override:{scope}")
                    elif eff_pol == "branch_or_paraconsistent" and cand_regime != win_regime:
                        has_paraconsistent_conflict = True
                        alts = dom_eff.setdefault(
                            "paraconsistent_temporal_overrides",
                            [{"law_binding_id": win_id, "regime": win_regime}],
                        )
                        alts.append({"law_binding_id": binding.law_binding_id, "regime": cand_regime})
                        effective_temporal_regimes[scope].setdefault(
                            "paraconsistent_alternatives",
                            [{"law_binding_id": win_id, "regime": win_regime}],
                        ).append({"law_binding_id": binding.law_binding_id, "regime": cand_regime})
                        conflict_rec = {
                            "scope_ref": scope,
                            "kind": "temporal_regime_override",
                            "key": scope,
                            "policy": "branch_or_paraconsistent",
                            "winning_law_id": win_id,
                            "conflicting_law_id": binding.law_binding_id,
                            "winning_value": win_regime,
                            "conflicting_value": cand_regime,
                            "resolution": "retained_paraconsistently",
                        }
                        law_conflicts.append(conflict_rec)
                        dom_eff["conflicts"].append(conflict_rec)
                        applied_effects.setdefault("paraconsistent_conflicts", []).append(f"temporal_regime_override:{scope}")
                    else:
                        applied_effects["temporal_regime_override_superseded_by"] = win_id

            # Anchor rigidity aggregation & temporal law override extraction
            rig_w = binding.parameters.get("rigidity_contribution")
            if rig_w is None and isinstance(effects, dict):
                rig_w = effects.get("rigidity_contribution")
            if rig_w is not None:
                rw_f = max(0.0, float(rig_w))
                rigidity_total_sum[scope] = rigidity_total_sum.get(scope, 0.0) + rw_f
                rigidity_active_sum[scope] = rigidity_active_sum.get(scope, 0.0) + rw_f

            raw_law_ov = effects.get("temporal_law_override") if isinstance(effects, dict) else None
            if not isinstance(raw_law_ov, dict):
                raw_law_ov = binding.parameters.get("temporal_law_override")
            if isinstance(raw_law_ov, dict) and active_law_override.get("mode") == "none":
                active_law_override = {
                    "mode": str(raw_law_ov.get("mode") or "quantized"),
                    "quantize_hz": float(raw_law_ov.get("quantize_hz", 2.0)),
                    "strength": max(0.0, min(1.0, float(raw_law_ov.get("strength", 1.0)))),
                    "source_law_id": binding.law_binding_id,
                }

            active_laws.append(entry_summary)
        else:
            scope = binding.scope_ref
            prof_inactive = profiles_map.get(binding.rule_profile_id) or {}
            eff_inactive = prof_inactive.get("effects") if isinstance(prof_inactive, dict) else None
            rig_w = binding.parameters.get("rigidity_contribution")
            if rig_w is None and isinstance(eff_inactive, dict):
                rig_w = eff_inactive.get("rigidity_contribution")
            if rig_w is not None:
                rw_f = max(0.0, float(rig_w))
                rigidity_total_sum[scope] = rigidity_total_sum.get(scope, 0.0) + rw_f
                rigidity_active_sum.setdefault(scope, 0.0)
                anchor_lat_lon = binding.parameters.get("anchor_lat_lon")
                temporal_anomalies.append(
                    {
                        "law_binding_id": binding.law_binding_id,
                        "source_handle_id": src_id,
                        "scope_ref": scope,
                        "type": "anchor_decay",
                        "severity": round(min(1.0, rw_f), 4),
                        "radius_deg": float(binding.parameters.get("decay_radius_deg", 14.0)),
                        "lat_lon": list(anchor_lat_lon) if isinstance(anchor_lat_lon, (list, tuple)) else None,
                        "reason": reason,
                    }
                )
            inactive_laws.append(entry_summary)

        cascade_trace.append(
            {
                "law_binding_id": binding.law_binding_id,
                "source_handle_id": src_id,
                "scope_ref": binding.scope_ref,
                "rule_profile_id": binding.rule_profile_id,
                "priority": binding.priority,
                "conflict_policy": binding.conflict_policy,
                "status": "active" if is_active else "inactive",
                "reason": reason,
                "grounding_status": src_gs,
                "broken_dependencies": src_broken,
                "applied_effects": applied_effects,
            }
        )

    rigidity_map: dict[str, float] = {}
    for sc, tot in rigidity_total_sum.items():
        if tot > 1e-9:
            rigidity_map[sc] = round(max(0.0, min(1.0, rigidity_active_sum.get(sc, 0.0) / tot)), 6)
        else:
            rigidity_map[sc] = 1.0

    # Derive superposition / fracture intensity from rigidity collapse or paraconsistent/pool regimes
    global_fracture = 0.0
    for sc, rspec in effective_temporal_regimes.items():
        sig = rigidity_map.get(sc, 1.0)
        sc_frac = 0.0
        if str(rspec.get("regime") or "").strip().lower() == "partial_order_pool":
            sc_frac = max(sc_frac, 0.85)
        if rspec.get("paraconsistent_alternatives"):
            sc_frac = max(sc_frac, 0.7)
        if sig < 0.5:
            sc_frac = max(sc_frac, round(min(1.0, (0.5 - sig) * 2.0), 6))
        if sc_frac > 0.0:
            fracture_by_scope[sc] = sc_frac
            rspec["superposition_active"] = True
            rspec["fracture_intensity"] = sc_frac
            global_fracture = max(global_fracture, sc_frac)
        if sc in rigidity_map:
            rspec["law_rigidity"] = rigidity_map[sc]

    receipt = EvaluationReceipt(
        status="verified",
        details={
            "active_law_count": len(active_laws),
            "inactive_law_count": len(inactive_laws),
            "overridden_temporal_domains": sorted(temporal_override_winner.keys()),
            "conflict_count": len(law_conflicts),
            "rigidity_scopes": sorted(rigidity_map.keys()),
            "temporal_anomaly_count": len(temporal_anomalies),
        },
    )
    if has_strict_veto_conflict:
        receipt.elevate_status("counterexample")
    elif has_paraconsistent_conflict:
        receipt.elevate_status("assumed_by_axiom")
        receipt.add_assumption("concurrent_law_conflict_retained_paraconsistently")
    return {
        "active_laws": active_laws,
        "inactive_laws": inactive_laws,
        "effective_temporal_regimes": effective_temporal_regimes,
        "active_domain_effects": active_domain_effects,
        "cascade_trace": cascade_trace,
        "conflicts": law_conflicts,
        "rigidity_map": rigidity_map,
        "temporal_anomalies": temporal_anomalies,
        "fracture_intensity": round(global_fracture, 6),
        "fracture_by_scope": fracture_by_scope,
        "law_override": active_law_override,
        "receipt": receipt.to_dict(),
    }
