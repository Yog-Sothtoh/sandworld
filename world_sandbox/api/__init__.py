"""WorldSandbox V3 API Layer (Zone A).

Exposes the high-level fluent Python SDK, stdlib ThreadingHTTPServer REST/SSE server,
and JSON-RPC 2.0 MCP stdio adapter.
"""

from world_sandbox.api.sdk import WorldSandboxSDK

__all__ = [
    "WorldSandboxSDK",
]
