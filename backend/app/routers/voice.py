"""Optional ElevenLabs TTS proxy keeping ELEVENLABS_API_KEY strictly server-side."""

from __future__ import annotations

import re

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.config import get_settings
from app.models import User
from app.routers.auth import get_current_user

router = APIRouter(prefix="/api/voice", tags=["voice"])

ELEVENLABS_TTS_BASE = "https://api.elevenlabs.io/v1/text-to-speech"
ELEVENLABS_MODEL_ID = "eleven_multilingual_v2"


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=800)


def _clean_text_for_tts(text: str) -> str:
    cleaned = re.sub(r"[*`#]+", "", text)
    cleaned = re.sub(r"INR\s+", "rupees ", cleaned, flags=re.IGNORECASE)
    cleaned = cleaned.replace("₹", "rupees ")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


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

    voice_id = settings.elevenlabs_voice_id.strip() or "EXAVITQu4vr4xnSDxMaL"
    url = f"{ELEVENLABS_TTS_BASE}/{voice_id}"
    headers = {
        "xi-api-key": api_key,
        "Content-Type": "application/json",
        "Accept": "audio/mpeg",
    }
    body = {
        "text": cleaned_text,
        "model_id": ELEVENLABS_MODEL_ID,
        "voice_settings": {"stability": 0.45, "similarity_boost": 0.75},
    }

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(url, headers=headers, json=body)
        if resp.status_code != 200:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "code": "ERR_TTS_UPSTREAM",
                    "message": f"ElevenLabs returned HTTP {resp.status_code}; falling back.",
                },
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ERR_TTS_UNAVAILABLE",
                "message": f"Voice synthesis unavailable ({type(exc).__name__}).",
            },
        ) from exc

    return Response(content=resp.content, media_type="audio/mpeg")
