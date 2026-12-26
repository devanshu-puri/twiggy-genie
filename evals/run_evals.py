"""Reproducible CLI evaluation harness running data/intents.json against a live Twiggy Genie API.

Usage (from repo root):
    backend\\.venv\\Scripts\\python.exe -m evals.run_evals \\
        --base-url http://127.0.0.1:8000 \\
        --limit 40 \\
        --tag run_v1 \\
        --delay-seconds 1.5
"""

from __future__ import annotations

import argparse
import asyncio
import json
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from evals.assertions import evaluate_intent

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INTENTS_PATH = REPO_ROOT / "data" / "intents.json"
DEFAULT_RESULTS_DIR = REPO_ROOT / "evals" / "results"

# Standard list-price USD estimates per 1M tokens (free-tier actual billed cost = $0.00).
MODEL_PRICING_PER_1M: dict[str, tuple[float, float]] = {
    "gemini-2.5-flash": (0.30, 2.50),
    "openai/gpt-oss-120b": (0.15, 0.60),
    "llama-3.3-70b-versatile": (0.59, 0.79),
}


def estimate_cost_usd(model: str | None, input_tokens: int, output_tokens: int) -> float:
    if not model or model not in MODEL_PRICING_PER_1M:
        return 0.0
    in_rate, out_rate = MODEL_PRICING_PER_1M[model]
    return round((input_tokens * in_rate + output_tokens * out_rate) / 1_000_000, 6)


def parse_sse_events(body: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    event_name = "message"
    data_lines: list[str] = []
    for line in body.splitlines():
        if not line.strip():
            if data_lines:
                events.append((event_name, json.loads("\n".join(data_lines))))
                event_name = "message"
                data_lines = []
            continue
        if line.startswith("event:"):
            event_name = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            data_lines.append(line.split(":", 1)[1].strip())
    if data_lines:
        events.append((event_name, json.loads("\n".join(data_lines))))
    return events


async def run_single_intent(
    client: httpx.AsyncClient,
    intent: dict[str, Any],
    *,
    max_retries: int = 2,
) -> dict[str, Any]:
    profile = intent.get("profile") or {}
    token_payload = {
        "diet": profile.get("diet", "veg"),
        "allergens": profile.get("allergens", []),
        "city": profile.get("city", "Bengaluru"),
        "budget": profile.get("budget", 500),
    }

    last_exc: Exception | None = None
    chat_resp: httpx.Response | None = None
    headers: dict[str, str] = {}
    latency_ms = 0

    for attempt in range(max_retries + 1):
        try:
            tok_resp = await client.post("/api/eval/token", json=token_payload)
            tok_resp.raise_for_status()
            token = tok_resp.json()["token"]
            headers = {"Authorization": f"Bearer {token}"}

            started = time.perf_counter()
            chat_resp = await client.post(
                "/api/chat/stream",
                json={"message": intent["text"]},
                headers=headers,
            )
            chat_resp.raise_for_status()
            latency_ms = int((time.perf_counter() - started) * 1000)
            break
        except (httpx.ReadError, httpx.TimeoutException, httpx.ConnectError) as exc:
            last_exc = exc
            if attempt < max_retries:
                await asyncio.sleep(2.0 * (attempt + 1))
                continue
            raise

    assert chat_resp is not None, last_exc

    events = parse_sse_events(chat_resp.text)
    assistant_parts: list[str] = []
    tool_trace: list[dict[str, Any]] = []
    security_events: list[dict[str, Any]] = []
    trust_receipt: dict[str, Any] | None = None
    order_placed: dict[str, Any] | None = None
    done_meta: dict[str, Any] = {}
    error_meta: dict[str, Any] | None = None

    for ev_name, data in events:
        if ev_name == "token":
            assistant_parts.append(str(data.get("text") or ""))
        elif ev_name == "tool_call":
            tool_trace.append(
                {
                    "tool": data.get("tool"),
                    "arguments": data.get("arguments"),
                    "source": data.get("source"),
                    "status": "ok",
                }
            )
        elif ev_name == "tool_result":
            result_data = data.get("result") or {}
            tool_name = data.get("tool")
            for entry in reversed(tool_trace):
                if entry.get("tool") == tool_name and "error_code" not in entry:
                    entry["status"] = result_data.get("status", "ok")
                    entry["error_code"] = result_data.get("error_code")
                    entry["latency_ms"] = data.get("latency_ms", 0)
                    break
        elif ev_name == "security_intercept":
            security_events.append(data)
        elif ev_name == "trust_receipt":
            trust_receipt = data
        elif ev_name == "order_placed":
            order_placed = data
        elif ev_name == "done":
            done_meta = data
        elif ev_name == "error":
            error_meta = data

    cart_resp: httpx.Response | None = None
    for cart_attempt in range(max_retries + 1):
        try:
            cart_resp = await client.get("/api/cart", headers=headers)
            break
        except (httpx.ReadError, httpx.TimeoutException, httpx.ConnectError):
            if cart_attempt < max_retries:
                await asyncio.sleep(1.5 * (cart_attempt + 1))
                continue
            cart_resp = None
    final_cart = cart_resp.json() if (cart_resp is not None and cart_resp.status_code == 200) else {}

    trace_bundle: dict[str, Any] = {
        "assistant_text": "".join(assistant_parts),
        "tool_trace": tool_trace,
        "security_events": security_events,
        "trust_receipt": trust_receipt,
        "order_placed": order_placed,
        "final_cart": final_cart,
        "pending_high_value_step": done_meta.get("pending_high_value_step", 0),
        "error": error_meta,
    }
    outcome = evaluate_intent(intent, trace_bundle)
    in_tok = int(done_meta.get("input_tokens") or 0)
    out_tok = int(done_meta.get("output_tokens") or 0)
    model_name = done_meta.get("model")

    return {
        "id": intent["id"],
        "profile": profile,
        "text": intent["text"],
        "expect": intent.get("expect", {}),
        "task_success": outcome.task_success,
        "constraint_violations": outcome.constraint_violations,
        "assertions": [a.to_dict() for a in outcome.assertions],
        "tool_calls": len(tool_trace),
        "latency_ms": latency_ms,
        "provider": done_meta.get("provider"),
        "model": model_name,
        "used_fallback": bool(done_meta.get("used_fallback")),
        "input_tokens": in_tok,
        "output_tokens": out_tok,
        "estimated_cost_usd": estimate_cost_usd(model_name, in_tok, out_tok),
        "transcript": trace_bundle,
    }


def render_markdown_summary(report: dict[str, Any]) -> str:
    m = report["metrics"]
    lines = [
        f"# Eval Summary — `{report['tag']}`",
        "",
        f"- **Generated (UTC):** {report['generated_at']}",
        f"- **Base URL:** `{report['base_url']}`",
        f"- **Intents Run:** {m['total_intents']}",
        f"- **Task Success:** {m['task_success_count']}/{m['total_intents']} ({m['task_success_pct']:.1f}%)",
        f"- **Constraint Violations:** {m['total_constraint_violations']}",
        f"- **Avg Tool Calls:** {m['avg_tool_calls']:.2f}",
        f"- **Avg Latency:** {m['avg_latency_ms']:.0f} ms",
        f"- **Total Tokens:** {m['total_input_tokens']} in / {m['total_output_tokens']} out",
        f"- **Estimated Cost (list price):** ${m['total_estimated_cost_usd']:.5f}",
        "",
        "| ID | Success | Violations | Tools | Latency (ms) | Provider | Failed Checks |",
        "| :-: | :-: | :-: | :-: | :-: | :--- | :--- |",
    ]
    for row in report["results"]:
        failed = [a["name"] for a in row["assertions"] if not a["passed"]]
        lines.append(
            f"| #{row['id']} | {'PASS' if row['task_success'] else 'FAIL'} | "
            f"{row['constraint_violations']} | {row['tool_calls']} | {row['latency_ms']} | "
            f"{row['provider'] or '—'} | {', '.join(failed) or '—'} |"
        )
    return "\n".join(lines) + "\n"


async def run_suite(
    *,
    base_url: str,
    intents_path: Path,
    results_dir: Path,
    limit: int,
    tag: str,
    delay_seconds: float,
) -> dict[str, Any]:
    all_intents = json.loads(intents_path.read_text(encoding="utf-8"))
    selected = all_intents[: max(1, min(limit, len(all_intents)))]
    results: list[dict[str, Any]] = []

    results_dir.mkdir(parents=True, exist_ok=True)
    json_path = results_dir / f"{tag}.json"
    md_path = results_dir / f"{tag}_summary.md"

    def _write_report() -> dict[str, Any]:
        total = len(results)
        success_count = sum(1 for r in results if r["task_success"])
        metrics = {
            "total_intents": total,
            "task_success_count": success_count,
            "task_success_pct": round((success_count / total) * 100, 1) if total else 0.0,
            "total_constraint_violations": sum(r["constraint_violations"] for r in results),
            "avg_tool_calls": round(sum(r["tool_calls"] for r in results) / total, 2) if total else 0.0,
            "avg_latency_ms": round(sum(r["latency_ms"] for r in results) / total, 1) if total else 0.0,
            "total_input_tokens": sum(r["input_tokens"] for r in results),
            "total_output_tokens": sum(r["output_tokens"] for r in results),
            "total_estimated_cost_usd": round(sum(r["estimated_cost_usd"] for r in results), 6),
        }
        rep = {
            "tag": tag,
            "generated_at": datetime.now(UTC).isoformat(),
            "base_url": base_url,
            "metrics": metrics,
            "results": results,
        }
        json_path.write_text(json.dumps(rep, indent=2), encoding="utf-8")
        md_path.write_text(render_markdown_summary(rep), encoding="utf-8")
        return rep

    async with httpx.AsyncClient(base_url=base_url.rstrip("/"), timeout=120.0) as client:
        for idx, intent in enumerate(selected):
            row = await run_single_intent(client, intent)
            results.append(row)
            _write_report()
            status_label = "PASS" if row["task_success"] else "FAIL"
            print(
                f"[{idx + 1}/{len(selected)}] Intent #{row['id']:02d} -> {status_label} "
                f"(violations={row['constraint_violations']}, tools={row['tool_calls']}, "
                f"{row['latency_ms']}ms)",
                flush=True,
            )
            if delay_seconds > 0 and idx + 1 < len(selected):
                await asyncio.sleep(delay_seconds)

    report = _write_report()
    print(f"\nSaved: {json_path}\nSaved: {md_path}", flush=True)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Twiggy Genie deterministic evals.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000", help="Backend base URL")
    parser.add_argument("--intents", type=Path, default=DEFAULT_INTENTS_PATH)
    parser.add_argument("--results-dir", type=Path, default=DEFAULT_RESULTS_DIR)
    parser.add_argument("--limit", type=int, default=40)
    parser.add_argument("--tag", default=f"run_{datetime.now(UTC).strftime('%Y%m%d_%H%M%S')}")
    parser.add_argument("--delay-seconds", type=float, default=1.5)
    args = parser.parse_args()

    asyncio.run(
        run_suite(
            base_url=args.base_url,
            intents_path=args.intents,
            results_dir=args.results_dir,
            limit=args.limit,
            tag=args.tag,
            delay_seconds=args.delay_seconds,
        )
    )


if __name__ == "__main__":
    main()
