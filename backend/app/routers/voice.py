"""Optional ElevenLabs TTS proxy keeping ELEVENLABS_API_KEY strictly server-side."""

from __future__ import annotations

import re
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.config import get_settings
from app.models import User
from app.routers.auth import get_current_user

router = APIRouter(prefix="/api/voice", tags=["voice"])

ELEVENLABS_TTS_BASE = "https://api.elevenlabs.io/v1/text-to-speech"
ELEVENLABS_MODELS = ("eleven_multilingual_v2", "eleven_flash_v2_5")
DEFAULT_VOICE_IDS = ("EXAVITQu4vr4xnSDxMaL", "JBFqnCBsd6RMkjVDRZzb", "21m00Tcm4TlvDq8ikWAM")


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=800)


def _clean_text_for_tts(text: str) -> str:
    cleaned = re.sub(r"[*`#]+", "", text)
    cleaned = re.sub(r"INR\s+", "rupees ", cleaned, flags=re.IGNORECASE)
    cleaned = cleaned.replace("₹", "rupees ")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _extract_upstream_reason(resp: httpx.Response) -> str:
    try:
        payload: Any = resp.json()
        detail = payload.get("detail") if isinstance(payload, dict) else None
        if isinstance(detail, dict):
            code = detail.get("status") or detail.get("code") or ""
            msg = detail.get("message") or ""
            return f"{code}: {msg}".strip(": ")[:180]
        if isinstance(detail, str):
            return detail[:180]
    except ValueError:
        pass
    return f"HTTP {resp.status_code}"


@router.post("/tts")
async def text_to_speech(
    payload: TtsRequest,
    _current_user: User = Depends(get_current_user),
) -> Response:
    """Synthesize natural English/Hinglish speech via ElevenLabs; UI falls back on 503."""
    settings = get_settings()
    api_key = settings.elevenlabs_api_key.strip()
    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ERR_TTS_UNCONFIGURED",
                "message": "ELEVENLABS_API_KEY is not configured; using browser speech fallback.",
            },
        )

    cleaned_text = _clean_text_for_tts(payload.text)
    if not cleaned_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "ERR_EMPTY_TEXT", "message": "Text is empty after formatting."},
        )

    configured_voice = settings.elevenlabs_voice_id.strip()
    voice_candidates = [configured_voice] if configured_voice else []
    for fallback_id in DEFAULT_VOICE_IDS:
        if fallback_id not in voice_candidates:
            voice_candidates.append(fallback_id)

    headers = {
        "xi-api-key": api_key,
        "Content-Type": "application/json",
        "Accept": "audio/mpeg",
    }

    last_reason = "unknown upstream error"
    last_status = 503
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            for voice_id in voice_candidates:
                for model_id in ELEVENLABS_MODELS:
                    url = f"{ELEVENLABS_TTS_BASE}/{voice_id}"
                    body = {
                        "text": cleaned_text,
                        "model_id": model_id,
                        "voice_settings": {"stability": 0.45, "similarity_boost": 0.75},
                    }
                    resp = await client.post(url, headers=headers, json=body)
                    if resp.status_code == 200:
                        return Response(content=resp.content, media_type="audio/mpeg")
                    last_status = resp.status_code
                    last_reason = _extract_upstream_reason(resp)
                    # Auth/quota errors won't be solved by trying another voice/model.
                    if resp.status_code in (401, 403, 429):
                        break
                if last_status in (401, 403, 429):
                    break
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ERR_TTS_UNAVAILABLE",
                "message": f"Voice synthesis unavailable ({type(exc).__name__}).",
            },
        ) from exc

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail={
            "code": "ERR_TTS_UPSTREAM",
            "message": f"ElevenLabs HTTP {last_status} ({last_reason}); falling back.",
        },
    )
