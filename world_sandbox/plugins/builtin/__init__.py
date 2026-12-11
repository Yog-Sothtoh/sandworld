"""Opt-in Zone A builtin domain-neutral rule plugins.

All five builtin plugins collaborate strictly via the Trait protocol and never
reference one another by plugin name.
"""

from __future__ import annotations

from typing import Callable

from world_sandbox.plugins.builtin import (
    conservation,
    epistemic_hygiene,
    identity_policies,
    spatial_continuity,
    state_machines,
)
from world_sandbox.runtime.plugin_loader import PluginBundle

_BUILTIN_FACTORIES: dict[str, Callable[[], PluginBundle]] = {
    spatial_continuity.PLUGIN_ID: spatial_continuity.create_plugin_bundle,
    state_machines.PLUGIN_ID: state_machines.create_plugin_bundle,
    identity_policies.PLUGIN_ID: identity_policies.create_plugin_bundle,
    epistemic_hygiene.PLUGIN_ID: epistemic_hygiene.create_plugin_bundle,
    conservation.PLUGIN_ID: conservation.create_plugin_bundle,
}

BUILTIN_PLUGIN_IDS: tuple[str, ...] = tuple(_BUILTIN_FACTORIES.keys())


def get_builtin_plugins() -> list[PluginBundle]:
    """Return fresh PluginBundle instances for all five opt-in Zone A builtin plugins."""
    return [factory() for factory in _BUILTIN_FACTORIES.values()]


def get_builtin_plugin(plugin_id: str) -> PluginBundle:
    """Return a fresh PluginBundle for the named builtin plugin."""
    pid = str(plugin_id).strip()
    factory = _BUILTIN_FACTORIES.get(pid)
    if factory is None:
        raise KeyError(
            f"Unknown builtin plugin '{pid}'; available: {sorted(_BUILTIN_FACTORIES.keys())}"
        )
    return factory()


__all__ = [
    "BUILTIN_PLUGIN_IDS",
    "conservation",
    "epistemic_hygiene",
    "get_builtin_plugin",
    "get_builtin_plugins",
    "identity_policies",
    "spatial_continuity",
    "state_machines",
]
