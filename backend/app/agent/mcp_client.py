"""Official MCP Streamable HTTP client used by Genie to call /mcp (zero shortcuts)."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from typing import Any

import httpx
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client

# Human-approval boundary (Trap T4): place_order is intentionally withheld from the LLM.
AGENT_ALLOWED_TOOLS: frozenset[str] = frozenset(
    {
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "track_order",
        "cancel_order",
    }
)


@dataclass(frozen=True)
class MCPToolSpec:
    """Minimal tool specification converted into LangChain/OpenAI function schemas."""

    name: str
    description: str
    input_schema: dict[str, Any]


@dataclass(frozen=True)
class MCPCallResult:
    """Parsed JSON result plus latency metric for the MCP Wiretap HUD."""

    tool_name: str
    arguments: dict[str, Any]
    data: dict[str, Any]
    latency_ms: int


def _parse_call_result(result: Any) -> dict[str, Any]:
    if getattr(result, "structuredContent", None) is not None:
        return dict(result.structuredContent)
    content = getattr(result, "content", None) or []
    if not content:
        return {"status": "error", "message": "Empty MCP tool response."}
    raw_text = getattr(content[0], "text", "")
    try:
        parsed = json.loads(raw_text)
        return parsed if isinstance(parsed, dict) else {"status": "ok", "result": parsed}
    except json.JSONDecodeError:
        return {"status": "error", "message": raw_text or "Non-JSON MCP tool response."}


class TwiggyMCPClient:
    """Stateless Streamable HTTP client authenticating every call with the user's Bearer token."""

    def __init__(self, mcp_url: str, bearer_token: str, timeout_seconds: float = 30.0) -> None:
        self._mcp_url = mcp_url.rstrip("/")
        if not self._mcp_url.endswith("/mcp"):
            self._mcp_url = f"{self._mcp_url}/mcp"
        self._bearer_token = bearer_token
        self._timeout_seconds = timeout_seconds

    @property
    def mcp_url(self) -> str:
        return self._mcp_url

    def _http_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            headers={"Authorization": f"Bearer {self._bearer_token}"},
            timeout=httpx.Timeout(self._timeout_seconds),
        )

    async def list_all_tools(self) -> list[MCPToolSpec]:
        """List all tools registered on /mcp (for live connection probes; never bound to LLM)."""
        async with (
            self._http_client() as http_client,
            streamable_http_client(self._mcp_url, http_client=http_client) as (read, write, _),
            ClientSession(read, write) as session,
        ):
            await session.initialize()
            listed = await session.list_tools()

        return [
            MCPToolSpec(
                name=tool.name,
                description=tool.description or "",
                input_schema=dict(tool.inputSchema or {"type": "object", "properties": {}}),
            )
            for tool in listed.tools
        ]

    async def list_llm_tools(self) -> list[MCPToolSpec]:
        """List tools from /mcp and strictly exclude ``place_order`` before binding to the LLM."""
        async with (
            self._http_client() as http_client,
            streamable_http_client(self._mcp_url, http_client=http_client) as (read, write, _),
            ClientSession(read, write) as session,
        ):
            await session.initialize()
            listed = await session.list_tools()

        return [
            MCPToolSpec(
                name=tool.name,
                description=tool.description or "",
                input_schema=dict(tool.inputSchema or {"type": "object", "properties": {}}),
            )
            for tool in listed.tools
            if tool.name in AGENT_ALLOWED_TOOLS
        ]

    async def call_tool(self, tool_name: str, arguments: dict[str, Any] | None = None) -> MCPCallResult:
        """Invoke any MCP tool over Streamable HTTP and return parsed JSON + latency."""
        args = dict(arguments or {})
        started = time.perf_counter()
        async with (
            self._http_client() as http_client,
            streamable_http_client(self._mcp_url, http_client=http_client) as (read, write, _),
            ClientSession(read, write) as session,
        ):
            await session.initialize()
            raw_result = await session.call_tool(tool_name, args)
        latency_ms = max(0, int((time.perf_counter() - started) * 1000))
        return MCPCallResult(
            tool_name=tool_name,
            arguments=args,
            data=_parse_call_result(raw_result),
            latency_ms=latency_ms,
        )

    async def call_llm_tool(
        self,
        tool_name: str,
        arguments: dict[str, Any] | None = None,
    ) -> MCPCallResult:
        """Defense-in-depth wrapper guaranteeing LLM tool loops can never invoke ``place_order``."""
        if tool_name not in AGENT_ALLOWED_TOOLS:
            raise PermissionError(
                f"Tool '{tool_name}' is withheld from the Genie LLM. "
                "Orders can only be placed by app code after explicit human approval."
            )
        return await self.call_tool(tool_name, arguments)

    async def place_order_approved(
        self,
        *,
        confirmation_id: str,
        high_value_confirmed: bool = False,
    ) -> MCPCallResult:
        """Invoke ``place_order`` over /mcp strictly from deterministic human-approval code."""
        return await self.call_tool(
            "place_order",
            {
                "confirmation_id": confirmation_id,
                "high_value_confirmed": high_value_confirmed,
            },
        )
