"""Pure timestamp-driven order lifecycle calculator (zero background workers)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal

OrderStatus = Literal[
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
]

# Ordered stage thresholds in seconds since placed_at.
LIFECYCLE_STAGES: tuple[tuple[OrderStatus, int], ...] = (
    ("PLACED", 0),
    ("ACCEPTED", 20),
    ("PREPARING", 45),
    ("OUT_FOR_DELIVERY", 90),
    ("DELIVERED", 150),
)

CANCELLABLE_STATUSES: frozenset[OrderStatus] = frozenset({"PLACED", "ACCEPTED"})


@dataclass(frozen=True)
class LifecycleEvent:
    """Single timeline entry for order tracking UI and MCP responses."""

    status: OrderStatus
    timestamp: datetime
    state: Literal["completed", "current", "upcoming"]


@dataclass(frozen=True)
class OrderLifecycle:
    """Computed order state derived solely from ``placed_at``, ``cancelled_at``, and ``now``."""

    status: OrderStatus
    can_cancel: bool
    elapsed_seconds: int
    timeline: list[LifecycleEvent]


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def compute_order_lifecycle(
    placed_at: datetime,
    cancelled_at: datetime | None = None,
    now: datetime | None = None,
) -> OrderLifecycle:
    """Compute current status, cancel eligibility, and full timeline from timestamps."""
    placed_utc = _ensure_utc(placed_at)
    now_utc = _ensure_utc(now) if now is not None else datetime.now(UTC)
    elapsed = max(0, int((now_utc - placed_utc).total_seconds()))

    if cancelled_at is not None:
        cancelled_utc = _ensure_utc(cancelled_at)
        cancelled_elapsed = max(0, int((cancelled_utc - placed_utc).total_seconds()))
        timeline: list[LifecycleEvent] = [
            LifecycleEvent(
                status=stage,
                timestamp=placed_utc + timedelta(seconds=offset),
                state="completed",
            )
            for stage, offset in LIFECYCLE_STAGES
            if offset <= cancelled_elapsed and stage in CANCELLABLE_STATUSES
        ]
        timeline.append(
            LifecycleEvent(status="CANCELLED", timestamp=cancelled_utc, state="current")
        )
        return OrderLifecycle(
            status="CANCELLED",
            can_cancel=False,
            elapsed_seconds=elapsed,
            timeline=timeline,
        )

    current_index = 0
    for idx, (_stage, offset) in enumerate(LIFECYCLE_STAGES):
        if elapsed >= offset:
            current_index = idx

    current_status = LIFECYCLE_STAGES[current_index][0]
    timeline = []
    for idx, (stage, offset) in enumerate(LIFECYCLE_STAGES):
        if idx < current_index:
            state: Literal["completed", "current", "upcoming"] = "completed"
        elif idx == current_index:
            state = "current"
        else:
            state = "upcoming"
        timeline.append(
            LifecycleEvent(
                status=stage,
                timestamp=placed_utc + timedelta(seconds=offset),
                state=state,
            )
        )

    return OrderLifecycle(
        status=current_status,
        can_cancel=current_status in CANCELLABLE_STATUSES,
        elapsed_seconds=elapsed,
        timeline=timeline,
    )
