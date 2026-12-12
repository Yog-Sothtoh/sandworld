"""Self-describing command & schema catalog for external AI agents (MCP / REST / OpenAPI).

Derives supported command names directly from ``world_sandbox.runtime.command_bus`` so
agent-facing documentation never drifts from actual runtime behavior.
"""

from __future__ import annotations

import difflib
from typing import Any

from world_sandbox.runtime.command_bus import (
    _REGISTER_ALIASES,
    _SIMPLE_KIND_COMMANDS,
)

# Canonical command specifications with required/optional fields and minimal examples.
_CORE_COMMAND_SPECS: dict[str, dict[str, Any]] = {
    "add_entity": {
        "category": "entities",
        "summary": "Create or update an entity (character, place, item, faction, concept, etc.).",
        "required_fields": ["entity_id", "name"],
        "optional_fields": [
            "entity_type",
            "domain_id",
            "plane_id",
            "observer_id",
            "observer_class",
            "ontological_mode",
            "attrs",
            "valid_from",
            "valid_to",
            "provenance",
            "source_span",
        ],
        "example": {
            "command_type": "add_entity",
            "payload": {
                "entity_id": "char_alice",
                "name": "Alice",
                "entity_type": "character",
                "domain_id": "default",
            },
        },
    },
    "set_anchor": {
        "category": "entities",
        "summary": "Place an entity inside a container or at spatial coordinates (x, y, z, w).",
        "required_fields": ["entity_id"],
        "optional_fields": [
            "anchor_id",
            "container_id",
            "coords",
            "domain_id",
            "scale_frame_id",
            "valid_from",
            "valid_to",
        ],
        "example": {
            "command_type": "set_anchor",
            "payload": {
                "entity_id": "char_alice",
                "container_id": "loc_citadel",
                "coords": {"x": 10.0, "y": 0.0, "z": 5.0},
                "valid_from": 1.0,
            },
        },
    },
    "set_state": {
        "category": "entities",
        "summary": "Set a state-machine value on an entity (e.g. vitality=alive/dead, status=sealed).",
        "required_fields": ["entity_id", "machine_id", "value"],
        "optional_fields": ["state_id", "modality", "valid_from", "valid_to", "provenance"],
        "example": {
            "command_type": "set_state",
            "payload": {
                "entity_id": "char_alice",
                "machine_id": "vitality",
                "value": "alive",
                "valid_from": 1.0,
            },
        },
    },
    "add_capability": {
        "category": "entities",
        "summary": "Attach a structural capability (Agency, Container, Conceptual, Omnipresent, etc.) to an entity.",
        "required_fields": ["entity_id", "capability_type"],
        "optional_fields": ["capability_id", "params", "valid_from", "valid_to"],
        "example": {
            "command_type": "add_capability",
            "payload": {"entity_id": "char_alice", "capability_type": "Agency"},
        },
    },
    "add_edge": {
        "category": "relations",
        "summary": "Add a directed relation edge between two entities or events. Use 'contract_id' (or 'relation') for the relation type.",
        "required_fields": ["source_id", "target_id", "contract_id"],
        "optional_fields": ["edge_id", "relation", "attrs", "valid_from", "valid_to", "provenance"],
        "example": {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "ed_1",
                "contract_id": "causes",
                "source_id": "ev_1",
                "target_id": "ev_2",
            },
        },
    },
    "delete_edge": {
        "category": "relations",
        "summary": "Retire (tombstone) an existing edge by edge_id.",
        "required_fields": ["edge_id"],
        "optional_fields": ["reason"],
        "example": {
            "command_type": "delete_edge",
            "payload": {"edge_id": "ed_1", "reason": "bond broken"},
        },
    },
    "add_hyperedge": {
        "category": "relations",
        "summary": "Add an N-ary hyperedge binding multiple role->entity_ids (treaties, rituals, councils).",
        "required_fields": ["relation_type", "role_bindings"],
        "optional_fields": ["hyperedge_id", "valid_from", "valid_to", "attrs"],
        "example": {
            "command_type": "add_hyperedge",
            "payload": {
                "hyperedge_id": "he_pact",
                "relation_type": "alliance",
                "role_bindings": {"signatories": ["char_alice", "char_bob"]},
            },
        },
    },
    "add_event": {
        "category": "events",
        "summary": "Record a world event at a time point or interval with participants and scope.",
        "required_fields": ["event_id", "label"],
        "optional_fields": [
            "description",
            "occurred_at",
            "valid_from",
            "valid_to",
            "scope_entity_id",
            "participant_ids",
            "modality",
            "plane_id",
            "observer_id",
            "provenance",
            "source_span",
        ],
        "example": {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_council",
                "label": "Council of Dawn",
                "occurred_at": 10.0,
                "participant_ids": ["char_alice", "char_bob"],
            },
        },
    },
    "add_claim": {
        "category": "epistemics",
        "summary": "Record an indexed epistemic claim (rumor, testimony, belief, prophecy) with optional delayed delivery.",
        "required_fields": ["subject_id", "predicate", "value", "source_id"],
        "optional_fields": [
            "claim_id",
            "truth_value",
            "modality",
            "claim_kind",
            "reliability",
            "occurred_at",
            "received_at_by_observer",
            "plane_id",
            "observer_id",
            "provenance",
            "source_span",
        ],
        "example": {
            "command_type": "add_claim",
            "payload": {
                "claim_id": "cl_1",
                "subject_id": "char_alice",
                "predicate": "allegiance",
                "value": "rebel",
                "source_id": "char_bob",
                "modality": "rumor",
            },
        },
    },
    "collapse_modal_claim": {
        "category": "epistemics",
        "summary": "Collapse an uncollapsed modal claim (rumor/prophecy/possible) to actual or negated.",
        "required_fields": ["claim_id", "new_modality"],
        "optional_fields": ["truth_value", "reason"],
        "example": {
            "command_type": "collapse_modal_claim",
            "payload": {"claim_id": "cl_1", "new_modality": "actual", "truth_value": "true"},
        },
    },
    "add_stance": {
        "category": "epistemics",
        "summary": "Record an observer's epistemic stance (accept, reject, doubt, suspend) toward a target.",
        "required_fields": ["observer_id", "target_id", "stance"],
        "optional_fields": ["stance_id", "valid_from", "valid_to"],
        "example": {
            "command_type": "add_stance",
            "payload": {"observer_id": "char_bob", "target_id": "cl_1", "stance": "doubt"},
        },
    },
    "add_read_event": {
        "category": "epistemics",
        "summary": "Log that an observer learned or perceived a target at a specific time (anti-spoiler delivery).",
        "required_fields": ["observer_id", "target_id", "at_time"],
        "optional_fields": ["read_id", "channel"],
        "example": {
            "command_type": "add_read_event",
            "payload": {"observer_id": "char_bob", "target_id": "cl_1", "at_time": 12.0},
        },
    },
    "add_redaction": {
        "category": "epistemics",
        "summary": "Conceal target_ids from non-exempt observers (full_redact / negation_only / apophatic).",
        "required_fields": ["mask_id", "target_ids", "mode"],
        "optional_fields": ["exempt_observer_ids", "exempt_observer_classes", "valid_from", "valid_to"],
        "example": {
            "command_type": "add_redaction",
            "payload": {
                "mask_id": "mask_secret",
                "target_ids": ["item_key"],
                "mode": "full_redact",
                "exempt_observer_ids": ["char_alice"],
            },
        },
    },
    "downgrade_to_plane": {
        "category": "planes_and_history",
        "summary": "Demote an objective record to a non-objective plane (e.g. hallucination/dream) isolated to an observer.",
        "required_fields": ["target_id", "target_plane_id"],
        "optional_fields": ["target_kind", "observer_id", "cascade_related", "related_record_ids", "reason"],
        "example": {
            "command_type": "downgrade_to_plane",
            "payload": {
                "target_id": "ev_vision",
                "target_plane_id": "hallucination",
                "target_kind": "event",
                "observer_id": "char_alice",
            },
        },
    },
    "fork_branch": {
        "category": "planes_and_history",
        "summary": "Fork a new timeline branch from a parent branch at fork_time.",
        "required_fields": ["branch_id", "parent_branch_id", "fork_time"],
        "optional_fields": ["label", "description"],
        "example": {
            "command_type": "fork_branch",
            "payload": {"branch_id": "what_if_1", "parent_branch_id": "main", "fork_time": 10.0},
        },
    },
    "merge_branch": {
        "category": "planes_and_history",
        "summary": "Merge a source branch into a target branch with a conflict policy.",
        "required_fields": ["source_branch_id", "target_branch_id"],
        "optional_fields": ["merge_policy", "merge_at_time"],
        "example": {
            "command_type": "merge_branch",
            "payload": {"source_branch_id": "what_if_1", "target_branch_id": "main", "merge_policy": "union"},
        },
    },
    "create_revision": {
        "category": "planes_and_history",
        "summary": "Create a retcon revision layer (rev_1, rev_2...) preserving prior revisions.",
        "required_fields": ["revision_id"],
        "optional_fields": ["parent_revision_id", "reason"],
        "example": {
            "command_type": "create_revision",
            "payload": {"revision_id": "rev_1", "parent_revision_id": "rev_0", "reason": "timeline rewrite"},
        },
    },
    "set_temporal_regime": {
        "category": "spacetime_and_laws",
        "summary": "Configure a domain's time regime (linear_scalar, frozen, cyclic_loop, partial_order_pool, discrete_atomic, etc.).",
        "required_fields": ["domain_id", "regime"],
        "optional_fields": ["time_scale", "params", "valid_from", "valid_to"],
        "example": {
            "command_type": "set_temporal_regime",
            "payload": {"domain_id": "dream_realm", "regime": "partial_order_pool"},
        },
    },
    "add_law_binding": {
        "category": "spacetime_and_laws",
        "summary": "Bind a rule_profile_id to a scope (global, domain:<id>, entity:<id>) with priority and conflict policy.",
        "required_fields": ["law_binding_id", "scope_ref", "rule_profile_id"],
        "optional_fields": ["priority", "conflict_policy", "parameters", "valid_from", "valid_to"],
        "example": {
            "command_type": "add_law_binding",
            "payload": {
                "law_binding_id": "law_1",
                "scope_ref": "global",
                "rule_profile_id": "max_one_crown",
                "priority": 100,
            },
        },
    },
    "add_morphism": {
        "category": "spacetime_and_laws",
        "summary": "Define an observer lens / perceptual compression / backdrop_override morphism.",
        "required_fields": ["morphism_id", "kind"],
        "optional_fields": ["source_id", "target_id", "target_observer_class", "fidelity", "payload"],
        "example": {
            "command_type": "add_morphism",
            "payload": {
                "morphism_id": "morph_lens",
                "kind": "backdrop_lens",
                "target_id": "char_alice",
                "payload": {"backdrop_override": {"mode": "night_sky"}},
            },
        },
    },
    "upsert_chapter": {
        "category": "narrative",
        "summary": "Create or update a manuscript chapter bound to world_time, entities, and events.",
        "required_fields": ["chapter_id"],
        "optional_fields": ["title", "summary", "order_key", "world_time", "entity_ids", "event_ids", "content"],
        "example": {
            "command_type": "upsert_chapter",
            "payload": {"chapter_id": "ch_01", "title": "Chapter 1", "order_key": 1, "world_time": 1.0},
        },
    },
    "upsert_narrative_arc": {
        "category": "narrative",
        "summary": "Create or update a narrative arc (volume/act) grouping chapters and pacing status.",
        "required_fields": ["arc_id", "title"],
        "optional_fields": ["order_key", "status", "summary", "chapter_ids", "metadata"],
        "example": {
            "command_type": "upsert_narrative_arc",
            "payload": {"arc_id": "arc_1", "title": "Act I", "order_key": 1, "status": "active"},
        },
    },
    "add_scene_transition": {
        "category": "narrative",
        "summary": "Declare continuity or arc-boundary transition between two scenes.",
        "required_fields": ["transition_id", "from_scene_id", "to_scene_id", "transition_kind"],
        "optional_fields": ["from_role", "to_role", "notes", "metadata"],
        "enums": {
            "transition_kind": ["seamless_next", "cut", "time_skip", "flashback", "parallel"],
            "from_role": ["arc_opening", "body", "arc_terminus"],
            "to_role": ["arc_opening", "body", "arc_terminus"],
        },
        "example": {
            "command_type": "add_scene_transition",
            "payload": {
                "transition_id": "tr_1",
                "from_scene_id": "sc_1",
                "to_scene_id": "sc_2",
                "transition_kind": "seamless_next",
                "from_role": "body",
                "to_role": "body",
            },
        },
    },
    "retire_record": {
        "category": "lifecycle",
        "summary": "Append a tombstone to retire any canonical record without destructive deletion.",
        "required_fields": ["kind", "record_id"],
        "optional_fields": ["reason"],
        "example": {
            "command_type": "retire_record",
            "payload": {"kind": "entity", "record_id": "char_temp", "reason": "merged duplicate"},
        },
    },
    "batch": {
        "category": "lifecycle",
        "summary": "Group nested commands into a single atomic batch.",
        "required_fields": ["commands"],
        "optional_fields": [],
        "example": {
            "command_type": "batch",
            "payload": {"commands": []},
        },
    },
}

_SPECIAL_COMMANDS = {
    "add_read_event",
    "batch",
    "collapse_modal_claim",
    "create_revision",
    "delete_edge",
    "downgrade_to_plane",
    "fork_branch",
    "merge_branch",
    "mount_plugin",
    "unmount_plugin",
    "upsert_chapter",
    "retire_record",
}


def all_supported_command_types() -> list[str]:
    """Return sorted list of every command_type accepted by CommandBus."""
    names = set(_SIMPLE_KIND_COMMANDS.keys()) | set(_REGISTER_ALIASES.keys()) | set(_SPECIAL_COMMANDS)
    return sorted(names)


def suggest_command_types(bad_name: str, *, limit: int = 5) -> list[str]:
    """Return closest valid command_type names for self-correcting error messages."""
    return difflib.get_close_matches(str(bad_name or ""), all_supported_command_types(), n=limit, cutoff=0.45)


def describe_commands(
    *,
    command_type: str | None = None,
    category: str | None = None,
) -> dict[str, Any]:
    """Return self-describing command schemas, examples, and tool routing guidance for agents."""
    all_names = all_supported_command_types()
    catalog: dict[str, dict[str, Any]] = {}

    for cname in all_names:
        if cname in _CORE_COMMAND_SPECS:
            entry = dict(_CORE_COMMAND_SPECS[cname])
            entry["command_type"] = cname
        elif cname in _SIMPLE_KIND_COMMANDS:
            kind, id_field = _SIMPLE_KIND_COMMANDS[cname]
            entry = {
                "command_type": cname,
                "category": "records",
                "summary": f"Upsert a canonical '{kind}' record (primary key: '{id_field}').",
                "required_fields": [id_field],
                "optional_fields": ["valid_from", "valid_to", "plane_id", "provenance", "metadata"],
                "example": {"command_type": cname, "payload": {id_field: f"{kind}_1"}},
            }
        elif cname in _REGISTER_ALIASES:
            reg_name = _REGISTER_ALIASES[cname]
            entry = {
                "command_type": cname,
                "category": "plugins_and_registries",
                "summary": f"Register entries into sandbox registry '{reg_name}'.",
                "required_fields": ["entries"],
                "optional_fields": [],
                "example": {"command_type": cname, "payload": {"entries": {}}},
            }
        else:
            entry = {
                "command_type": cname,
                "category": "plugins_and_registries" if "plugin" in cname else "lifecycle",
                "summary": f"Execute '{cname}' command.",
                "required_fields": [],
                "optional_fields": [],
                "example": {"command_type": cname, "payload": {}},
            }
        catalog[cname] = entry

    if command_type:
        key = str(command_type).strip()
        if key in catalog:
            return {
                "command_type": key,
                "spec": catalog[key],
                "envelope_format": {"command_type": "<command_type>", "payload": {"...": "..."}},
            }
        return {
            "command_type": key,
            "found": False,
            "suggestions": suggest_command_types(key),
            "available_categories": sorted({v["category"] for v in catalog.values()}),
        }

    filtered = [
        spec
        for _, spec in sorted(catalog.items())
        if not category or spec.get("category") == str(category).strip()
    ]
    return {
        "envelope_format": {"command_type": "<command_type>", "payload": {"...": "..."}},
        "tool_routing_guide": {
            "preview_without_saving": "sandbox_rehearse_commands",
            "high_risk_or_uncertain_extraction": "sandbox_stage_commands -> sandbox_approve_staging / sandbox_reject_staging",
            "direct_canonical_write": "sandbox_commit_commands",
            "chapter_delta_proposal": "sandbox_propose_chapter_delta",
            "entity_lineage_and_custody": "sandbox_view_provenance",
            "search_by_chapter_or_citation": "sandbox_query_provenance",
            "keyword_search": "sandbox_search",
            "semantic_vector_search": "sandbox_search_vectors",
            "pov_anti_spoiler_writing_context": "sandbox_compile_writing_brief",
        },
        "categories": sorted({v["category"] for v in catalog.values()}),
        "total_commands": len(filtered),
        "commands": filtered,
    }
