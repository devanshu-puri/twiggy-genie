"""Authentication, Argon2 password hashing, JWT sessions, and SHA-256 MCP tokens."""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta

import jwt
from pwdlib import PasswordHash
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import get_effective_jwt_secret
from app.domain.constants import (
    DEFAULT_BUDGET,
    DEFAULT_CITY,
    MAX_DELIVERY_DISTANCE_KM,
    get_city_centroid,
    normalize_city_name,
)
from app.domain.eta import haversine_km
from app.models import ApiToken, ChatSession, Confirmation, Profile, User
from app.schemas.auth import LoginRequest, ProfileUpdateRequest, SignupRequest

_password_hasher = PasswordHash.recommended()
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_HOURS = 24
MCP_TOKEN_PREFIX = "twg_"


class AuthError(Exception):
    """Domain error mapped cleanly to HTTP 401/409 responses."""

    def __init__(self, code: str, message: str, status_code: int = 401) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def hash_password(plain_password: str) -> str:
    """Hash a plaintext password with Argon2id."""
    return _password_hasher.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against an Argon2id hash."""
    return _password_hasher.verify(plain_password, password_hash)


def hash_api_token(raw_token: str) -> str:
    """Return SHA-256 hex digest for storing/looking up MCP Bearer tokens."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_access_token(user_id: str) -> str:
    """Issue a signed HS256 JWT session token scoped to ``user_id``."""
    now = datetime.now(UTC)
    payload = {
        "sub": user_id,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=JWT_EXPIRE_HOURS)).timestamp()),
    }
    return jwt.encode(payload, get_effective_jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> str:
    """Verify a JWT session token and return its ``sub`` user_id."""
    try:
        payload = jwt.decode(
            token,
            get_effective_jwt_secret(),
            algorithms=[JWT_ALGORITHM],
        )
    except jwt.PyJWTError as exc:
        raise AuthError("ERR_INVALID_TOKEN", "Invalid or expired session token.", 401) from exc

    user_id = payload.get("sub")
    if not isinstance(user_id, str) or not user_id:
        raise AuthError("ERR_INVALID_TOKEN", "Token is missing subject claim.", 401)
    return user_id


async def create_mcp_token(
    session: AsyncSession,
    user_id: str,
    label: str = "default",
    strict_elicitation: bool = False,
) -> tuple[ApiToken, str]:
    """Generate a high-entropy MCP token and persist ONLY its SHA-256 hash."""
    raw_token = f"{MCP_TOKEN_PREFIX}{secrets.token_urlsafe(32)}"
    token_row = ApiToken(
        user_id=user_id,
        token_hash=hash_api_token(raw_token),
        label=label,
        strict_elicitation=strict_elicitation,
    )
    session.add(token_row)
    await session.flush()
    return token_row, raw_token


async def signup_user(session: AsyncSession, payload: SignupRequest) -> tuple[User, str, str]:
    """Create a new user, profile anchored to city centroid, JWT, and initial MCP token."""
    existing = await session.scalar(select(User.id).where(User.email == payload.email))
    if existing is not None:
        raise AuthError("ERR_EMAIL_EXISTS", "An account with this email already exists.", 409)

    lat, lng = get_city_centroid(payload.city)
    default_address = payload.address.strip() if payload.address else f"{payload.city} City Center"

    user = User(
        email=payload.email,
        password_hash=hash_password(payload.password),
        name=payload.name.strip(),
        is_eval_user=False,
    )
    profile = Profile(
        user=user,
        diet=payload.diet,
        allergens=list(payload.allergens),
        city=payload.city,
        address=default_address,
        lat=lat,
        lng=lng,
        default_budget=payload.default_budget,
    )
    session.add(user)
    session.add(profile)
    await session.flush()

    _token_row, raw_mcp_token = await create_mcp_token(
        session=session,
        user_id=user.id,
        label="web-default",
    )
    await session.commit()
    loaded_user = await get_user_with_profile(session, user.id)
    assert loaded_user is not None
    access_token = create_access_token(loaded_user.id)
    return loaded_user, access_token, raw_mcp_token


async def create_isolated_eval_user(
    session: AsyncSession,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = DEFAULT_CITY,
    budget: int = DEFAULT_BUDGET,
) -> tuple[User, str]:
    """Create an isolated eval user anchored to city centroid and return its raw MCP token."""
    canonical_city = normalize_city_name(city)
    lat, lng = get_city_centroid(canonical_city)
    unique_suffix = secrets.token_hex(8)
    user = User(
        email=f"eval-{unique_suffix}@twiggy.local",
        password_hash=hash_password(secrets.token_urlsafe(24)),
        name=f"Eval User {unique_suffix[:6]}",
        is_eval_user=True,
    )
    profile = Profile(
        user=user,
        diet=diet,
        allergens=list(allergens or []),
        city=canonical_city,
        address=f"{canonical_city} City Center",
        lat=lat,
        lng=lng,
        default_budget=budget,
    )
    session.add(user)
    session.add(profile)
    await session.flush()

    _token_row, raw_mcp_token = await create_mcp_token(
        session=session,
        user_id=user.id,
        label="eval-harness",
    )
    await session.commit()
    loaded_user = await get_user_with_profile(session, user.id)
    assert loaded_user is not None
    return loaded_user, raw_mcp_token


async def authenticate_user(session: AsyncSession, payload: LoginRequest) -> tuple[User, str]:
    """Verify email/password credentials and return ``(user, jwt_access_token)``."""
    stmt = (
        select(User)
        .options(selectinload(User.profile))
        .where(User.email == payload.email)
    )
    user = await session.scalar(stmt)
    if user is None or not verify_password(payload.password, user.password_hash):
        raise AuthError("ERR_INVALID_CREDENTIALS", "Invalid email or password.", 401)
    return user, create_access_token(user.id)


async def get_user_with_profile(session: AsyncSession, user_id: str) -> User | None:
    """Load a user and profile strictly by ``user_id``."""
    stmt = select(User).options(selectinload(User.profile)).where(User.id == user_id)
    return await session.scalar(stmt)


async def resolve_user_by_mcp_token(session: AsyncSession, raw_token: str) -> User:
    """Resolve an active, unrevoked Bearer MCP token via SHA-256 hash lookup."""
    token_hash = hash_api_token(raw_token)
    stmt = (
        select(User)
        .join(ApiToken, ApiToken.user_id == User.id)
        .options(selectinload(User.profile))
        .where(
            ApiToken.token_hash == token_hash,
            ApiToken.revoked_at.is_(None),
        )
    )
    user = await session.scalar(stmt)
    if user is None:
        raise AuthError("ERR_INVALID_TOKEN", "Invalid or revoked MCP Bearer token.", 401)
    return user


async def resolve_user_by_bearer(session: AsyncSession, raw_token: str) -> User:
    """Resolve either an MCP Bearer token (``twg_...``) or a JWT session token."""
    cleaned = raw_token.strip()
    if not cleaned:
        raise AuthError("ERR_MISSING_TOKEN", "Authorization bearer token is required.", 401)
    if cleaned.startswith(MCP_TOKEN_PREFIX):
        return await resolve_user_by_mcp_token(session, cleaned)
    user_id = decode_access_token(cleaned)
    user = await get_user_with_profile(session, user_id)
    if user is None:
        raise AuthError("ERR_INVALID_TOKEN", "Account for token no longer exists.", 401)
    return user


async def update_user_profile(
    session: AsyncSession,
    user: User,
    payload: ProfileUpdateRequest,
) -> User:
    """Update authenticated user's profile; recompute centroid and void stale confirmations."""
    profile = user.profile
    old_diet = profile.diet
    old_allergens = list(profile.allergens or [])
    old_city = profile.city
    old_budget = profile.default_budget

    if payload.name is not None:
        user.name = payload.name.strip()
    if payload.diet is not None:
        profile.diet = payload.diet
    if payload.allergens is not None:
        profile.allergens = list(payload.allergens)
    if payload.city is not None:
        canonical_city = normalize_city_name(payload.city)
        lat, lng = get_city_centroid(canonical_city)
        profile.city = canonical_city
        profile.lat = lat
        profile.lng = lng
    else:
        # Heal legacy drifted coordinates if saved pin is far outside the profile's city.
        centroid_lat, centroid_lng = get_city_centroid(profile.city)
        if haversine_km(profile.lat, profile.lng, centroid_lat, centroid_lng) > MAX_DELIVERY_DISTANCE_KM:
            profile.lat = centroid_lat
            profile.lng = centroid_lng
    if payload.address is not None:
        profile.address = payload.address.strip()
    if payload.default_budget is not None:
        profile.default_budget = payload.default_budget

    policy_changed = (
        profile.diet != old_diet
        or list(profile.allergens or []) != old_allergens
        or profile.city != old_city
        or profile.default_budget != old_budget
    )
    if policy_changed:
        now = datetime.now(UTC)
        # Proactively expire any active sealed confirmations & clear pending chat previews.
        await session.execute(
            update(Confirmation)
            .where(
                Confirmation.user_id == user.id,
                Confirmation.used_at.is_(None),
                Confirmation.expires_at > now,
            )
            .values(expires_at=now)
        )
        await session.execute(
            update(ChatSession)
            .where(ChatSession.user_id == user.id)
            .values(pending_confirmation_id=None, pending_high_value_step=0)
        )

    await session.commit()
    reloaded = await get_user_with_profile(session, user.id)
    assert reloaded is not None
    return reloaded


async def list_user_tokens(session: AsyncSession, user_id: str) -> list[ApiToken]:
    """List token metadata (never hashes or raw tokens) owned by ``user_id``."""
    stmt = (
        select(ApiToken)
        .where(ApiToken.user_id == user_id)
        .order_by(ApiToken.created_at.desc())
    )
    return list((await session.scalars(stmt)).all())


async def revoke_user_token(session: AsyncSession, user_id: str, token_id: str) -> bool:
    """Revoke a token strictly owned by ``user_id``."""
    stmt = select(ApiToken).where(
        ApiToken.id == token_id,
        ApiToken.user_id == user_id,
        ApiToken.revoked_at.is_(None),
    )
    token_row = await session.scalar(stmt)
    if token_row is None:
        return False
    token_row.revoked_at = datetime.now(UTC)
    await session.commit()
    return True
