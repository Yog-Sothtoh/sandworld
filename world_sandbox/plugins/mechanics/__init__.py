"""Zone B Layer 2 universal domain-neutral mechanism plugins.

Provides three full 7-slot mechanism plugins with zero IP or philosophical proper nouns:
- `dynamic_law_field`
- `antimemetic_and_revision`
- `modal_and_braided_history`
"""

from __future__ import annotations

from typing import Callable

from world_sandbox.plugins.mechanics import (
    antimemetic_and_revision,
    dynamic_law_field,
    modal_and_braided_history,
)
from world_sandbox.runtime.plugin_loader import PluginBundle

_MECHANICS_FACTORIES: dict[str, Callable[[], PluginBundle]] = {
    dynamic_law_field.PLUGIN_ID: dynamic_law_field.create_plugin_bundle,
    antimemetic_and_revision.PLUGIN_ID: antimemetic_and_revision.create_plugin_bundle,
    modal_and_braided_history.PLUGIN_ID: modal_and_braided_history.create_plugin_bundle,
}

MECHANICS_PLUGIN_IDS: tuple[str, ...] = tuple(_MECHANICS_FACTORIES.keys())


def get_mechanics_plugins() -> list[PluginBundle]:
    """Return fresh PluginBundle instances for all three Layer 2 universal mechanism plugins."""
    return [factory() for factory in _MECHANICS_FACTORIES.values()]


def get_mechanics_plugin(plugin_id: str) -> PluginBundle:
    """Return a fresh PluginBundle for a named Layer 2 mechanism plugin."""
    pid = str(plugin_id).strip()
    factory = _MECHANICS_FACTORIES.get(pid)
    if factory is None:
        raise KeyError(
            f"Unknown mechanics plugin '{pid}'; available: {sorted(_MECHANICS_FACTORIES.keys())}"
        )
    return factory()


__all__ = [
    "MECHANICS_PLUGIN_IDS",
    "antimemetic_and_revision",
    "dynamic_law_field",
    "get_mechanics_plugin",
    "get_mechanics_plugins",
    "modal_and_braided_history",
]
