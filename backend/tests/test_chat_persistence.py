"""Tests for per-user chat session persistence, metadata_json, and tenant isolation."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.database import get_db
from app.main import create_app
from app.models import Base, ChatMessage, ChatSession, User
from app.services.auth_service import create_access_token


@pytest.mark.asyncio
async def test_chat_persistence_metadata_and_tenant_isolation(tmp_path: Path) -> None:
    db_file = tmp_path / "chat_persist.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    app = create_app()

    async def override_get_db():
        async with session_factory() as db:
            yield db

    app.dependency_overrides[get_db] = override_get_db

    # Create User A and User B directly via eval token or ORM
    async with session_factory() as db:
        user_a = User(email="alice@example.com", password_hash="x", name="Alice", is_eval_user=False)
        user_b = User(email="bob@example.com", password_hash="x", name="Bob", is_eval_user=False)
        db.add_all([user_a, user_b])
        await db.flush()

        chat_sess = ChatSession(
            user_id=user_a.id,
            title="Light Jain lunch under ₹350",
            pending_confirmation_id=None,
            pending_high_value_step=0,
        )
        db.add(chat_sess)
        await db.flush()

        sample_meta = {
            "tool_calls": [{"tool": "search_restaurants", "latency_ms": 210}],
            "dish_cards": [{"restaurant_id": "R001", "dish_id": "D0001", "dish_name": "Idli Sambar", "price": 120}],
            "follow_ups": ["Make it two", "Preview order"],
            "trust_receipt": None,
            "security_notices": [],
            "confirmation_id": None,
        }
        db.add_all(
            [
                ChatMessage(
                    session_id=chat_sess.id,
                    role="user",
                    content="Light Jain lunch under ₹350",
                ),
                ChatMessage(
                    session_id=chat_sess.id,
                    role="assistant",
                    content="Found 3 open Jain dishes under ₹350.",
                    tool_trace=sample_meta["tool_calls"],
                    metadata_json=sample_meta,
                ),
            ]
        )
        await db.commit()
        token_a = create_access_token(user_a.id)
        token_b = create_access_token(user_b.id)
        session_id = chat_sess.id

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        # (a) User A lists sessions with message_count
        list_resp = await client.get(
            "/api/chat/sessions", headers={"Authorization": f"Bearer {token_a}"}
        )
        assert list_resp.status_code == 200
        sessions = list_resp.json()
        assert len(sessions) == 1
        assert sessions[0]["id"] == session_id
        assert sessions[0]["title"] == "Light Jain lunch under ₹350"
        assert sessions[0]["message_count"] == 2

        # (b) User A fetches full session with metadata_json intact
        detail_resp = await client.get(
            f"/api/chat/sessions/{session_id}",
            headers={"Authorization": f"Bearer {token_a}"},
        )
        assert detail_resp.status_code == 200
        detail = detail_resp.json()
        assert detail["id"] == session_id
        assert len(detail["messages"]) == 2
        assistant_msg = detail["messages"][1]
        assert assistant_msg["role"] == "assistant"
        assert assistant_msg["metadata_json"]["dish_cards"][0]["dish_name"] == "Idli Sambar"
        assert assistant_msg["metadata_json"]["follow_ups"] == ["Make it two", "Preview order"]
        assert assistant_msg["metadata_json"]["tool_calls"][0]["tool"] == "search_restaurants"

        # (c) Tenant isolation: User B gets 404 on read and delete
        b_list = await client.get(
            "/api/chat/sessions", headers={"Authorization": f"Bearer {token_b}"}
        )
        assert b_list.status_code == 200
        assert b_list.json() == []

        b_read = await client.get(
            f"/api/chat/sessions/{session_id}",
            headers={"Authorization": f"Bearer {token_b}"},
        )
        assert b_read.status_code == 404

        b_delete = await client.delete(
            f"/api/chat/sessions/{session_id}",
            headers={"Authorization": f"Bearer {token_b}"},
        )
        assert b_delete.status_code == 404

        # User A deletes own session cleanly
        a_delete = await client.delete(
            f"/api/chat/sessions/{session_id}",
            headers={"Authorization": f"Bearer {token_a}"},
        )
        assert a_delete.status_code == 204

    async with session_factory() as db:
        remaining = await db.scalar(select(ChatSession).where(ChatSession.id == session_id))
        assert remaining is None

    await engine.dispose()
