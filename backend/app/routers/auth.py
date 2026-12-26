"""Auth, profile, and SHA-256 MCP token management REST endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import User
from app.schemas.auth import (
    AuthResponse,
    LoginRequest,
    ProfileResponse,
    ProfileUpdateRequest,
    SignupRequest,
    TokenCreatedResponse,
    TokenCreateRequest,
    TokenInfoResponse,
    UserResponse,
)
from app.services.auth_service import (
    AuthError,
    authenticate_user,
    create_access_token,
    create_isolated_eval_user,
    create_mcp_token,
    list_user_tokens,
    resolve_user_by_bearer,
    revoke_user_token,
    signup_user,
    update_user_profile,
)

router = APIRouter(prefix="/api", tags=["auth"])
_bearer_scheme = HTTPBearer(auto_error=False)


def _user_to_response(user: User) -> UserResponse:
    return UserResponse(
        id=user.id,
        email=user.email,
        name=user.name,
        is_eval_user=user.is_eval_user,
        profile=ProfileResponse.model_validate(user.profile),
    )


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Resolve authenticated user strictly from ``Authorization: Bearer <token>``."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "ERR_MISSING_TOKEN", "message": "Bearer token is required."},
        )
    try:
        return await resolve_user_by_bearer(db, credentials.credentials)
    except AuthError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.post("/auth/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def signup(payload: SignupRequest, db: AsyncSession = Depends(get_db)) -> AuthResponse:
    try:
        user, access_token, raw_mcp_token = await signup_user(db, payload)
    except AuthError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc
    return AuthResponse(
        access_token=access_token,
        mcp_token=raw_mcp_token,
        user=_user_to_response(user),
    )


@router.post("/auth/login", response_model=AuthResponse)
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)) -> AuthResponse:
    try:
        user, access_token = await authenticate_user(db, payload)
    except AuthError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc
    return AuthResponse(
        access_token=access_token,
        mcp_token=None,
        user=_user_to_response(user),
    )


@router.post("/auth/guest", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def guest_login(db: AsyncSession = Depends(get_db)) -> AuthResponse:
    """Provision an isolated throwaway Bengaluru veg (no-peanut, INR 500) guest session."""
    user, raw_mcp_token = await create_isolated_eval_user(
        db,
        diet="veg",
        allergens=["peanut"],
        city="Bengaluru",
        budget=500,
    )
    return AuthResponse(
        access_token=create_access_token(user.id),
        mcp_token=raw_mcp_token,
        user=_user_to_response(user),
    )


@router.get("/profile", response_model=UserResponse)
async def read_profile(current_user: User = Depends(get_current_user)) -> UserResponse:
    return _user_to_response(current_user)


@router.put("/profile", response_model=UserResponse)
async def edit_profile(
    payload: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserResponse:
    updated = await update_user_profile(db, current_user, payload)
    return _user_to_response(updated)


@router.post("/auth/tokens", response_model=TokenCreatedResponse, status_code=status.HTTP_201_CREATED)
async def create_token(
    payload: TokenCreateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> TokenCreatedResponse:
    token_row, raw_token = await create_mcp_token(
        db,
        user_id=current_user.id,
        label=payload.label,
        strict_elicitation=payload.strict_elicitation,
    )
    await db.commit()
    return TokenCreatedResponse(
        id=token_row.id,
        label=token_row.label,
        token=raw_token,
        strict_elicitation=token_row.strict_elicitation,
        created_at=token_row.created_at,
    )


@router.get("/auth/tokens", response_model=list[TokenInfoResponse])
async def list_tokens(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[TokenInfoResponse]:
    tokens = await list_user_tokens(db, current_user.id)
    return [TokenInfoResponse.model_validate(t) for t in tokens]


@router.delete("/auth/tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_token(
    token_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    revoked = await revoke_user_token(db, current_user.id, token_id)
    if not revoked:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ERR_TOKEN_NOT_FOUND", "message": "Token not found."},
        )
