"""Zone C pure-API example sandboxes for WorldSandbox V3.

Provides `EXAMPLE_BUILDERS`, `load_all_examples(sdk)`, and `bootstrap_examples(sdk)`
so callers or the HTTP server CLI (`--bootstrap examples:bootstrap_examples`) can
populate all 9 original non-infringing demo worlds without hardcoding any example
names inside Zone A.
"""

from __future__ import annotations

from typing import Any, Callable

from world_sandbox.api.sdk import WorldSandboxSDK

from examples.awakened_ontology import build_awakened_ontology
from examples.earth_cesium_crisis import build_earth_cesium_crisis
from examples.exotic_cosmology_stress import build_exotic_cosmology_stress
from examples.flatland_and_realms import build_flatland_and_realms
from examples.micro_to_cosmic import build_micro_to_cosmic
from examples.multiverse_timetravel import build_multiverse_timetravel
from examples.non_euclidean_4d import build_non_euclidean_4d
from examples.single_town_mystery import build_single_town_mystery
from examples.underground_cavern import build_underground_cavern

EXAMPLE_BUILDERS: dict[str, Callable[[WorldSandboxSDK], str]] = {
    "single_town_mystery": build_single_town_mystery,
    "earth_cesium_crisis": build_earth_cesium_crisis,
    "micro_to_cosmic": build_micro_to_cosmic,
    "underground_cavern": build_underground_cavern,
    "flatland_and_realms": build_flatland_and_realms,
    "non_euclidean_4d": build_non_euclidean_4d,
    "multiverse_timetravel": build_multiverse_timetravel,
    "awakened_ontology": build_awakened_ontology,
    "exotic_cosmology_stress": build_exotic_cosmology_stress,
}


def load_all_examples(sdk: WorldSandboxSDK) -> list[str]:
    """Build all 9 pure-API example sandboxes into the provided WorldSandboxSDK."""
    loaded: list[str] = []
    for sandbox_id, builder in EXAMPLE_BUILDERS.items():
        if sdk.store.get_sandbox(sandbox_id) is not None and sdk.store.get_facts(sandbox_id):
            loaded.append(sandbox_id)
            continue
        built_id = builder(sdk)
        loaded.append(built_id)
    return loaded


def bootstrap_examples(sdk: WorldSandboxSDK) -> dict[str, Any]:
    """Server `--bootstrap examples:bootstrap_examples` entrypoint."""
    loaded = load_all_examples(sdk)
    return {"loaded_sandboxes": loaded, "count": len(loaded)}


__all__ = [
    "EXAMPLE_BUILDERS",
    "bootstrap_examples",
    "load_all_examples",
]
