"""WorldSandbox V3 plugins package (ASP runner, Backdrop SPI, Builtin & Mechanics)."""

from world_sandbox.plugins.asp_runner import (
    evaluate_asp_plugin,
    parse_asp_diagnostics,
    run_asp_program,
    snapshot_to_asp_facts,
    validate_asp_rules_static,
)
from world_sandbox.plugins.backdrops import (
    DEFAULT_BACKDROP_SPEC,
    VALID_BACKDROP_MODES,
    BackdropRegistry,
    BackdropSpec,
)
from world_sandbox.plugins.builtin import (
    BUILTIN_PLUGIN_IDS,
    get_builtin_plugin,
    get_builtin_plugins,
)
from world_sandbox.plugins.mechanics import (
    MECHANICS_PLUGIN_IDS,
    get_mechanics_plugin,
    get_mechanics_plugins,
)

__all__ = [
    "BUILTIN_PLUGIN_IDS",
    "BackdropRegistry",
    "BackdropSpec",
    "DEFAULT_BACKDROP_SPEC",
    "MECHANICS_PLUGIN_IDS",
    "VALID_BACKDROP_MODES",
    "evaluate_asp_plugin",
    "get_builtin_plugin",
    "get_builtin_plugins",
    "get_mechanics_plugin",
    "get_mechanics_plugins",
    "parse_asp_diagnostics",
    "run_asp_program",
    "snapshot_to_asp_facts",
    "validate_asp_rules_static",
]
