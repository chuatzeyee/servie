from email_validator import validate_email
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.access import access_payload
from app.app_settings import get_setting, get_settings_payload
from app.audit import log_action
from app.config import get_settings
from app.db import get_db
from app.envelope import ok
from app.first_start import require_set_up
from app.limiter import limiter, refuse_guessing, wrong_password
from app.models import AccessProfile, User, UserStatus
from app.org_profile import page_words, ticket_system
from app.schemas import LoginIn, RegisterIn, UserOut
from app.security import (
    DEVICE_DAYS,
    create_access_token,
    create_device_token,
    device_id,
    dummy_verify,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

DEVICE_COOKIE = "svcland_device"


def _either(domains: list[str]) -> str:
    """"@a.com", "@a.com or @b.com", "@a.com, @b.com or @c.com"."""
    *rest, last = (f"@{d}" for d in domains)
    return f"{', '.join(rest)} or {last}" if rest else last


def _ascii_domain(email: str) -> str:
    """The domain as the settings hold it: an international one in its xn-- form."""
    return validate_email(email, check_deliverability=False).ascii_domain.lower()


def signed_in(db: Session, user: User) -> dict:
    """What the app keeps when `user` signs in: the token and the account."""
    token = create_access_token(user.id, user.role.value, get_setting(db, "session_hours"), user.token_version)
    user_out = UserOut.model_validate(user).model_dump()
    user_out["ticket_system"] = ticket_system()
    user_out["access"] = access_payload(db, user)
    user_out["words"] = page_words()
    return {"access_token": token, "user": user_out}


@router.post("/register", status_code=status.HTTP_201_CREATED)
@limiter.limit("10/minute")
def register(request: Request, body: RegisterIn, db: Session = Depends(get_db)):
    require_set_up(db)  # the first account is made there, with the code
    # from the database, not the loaded profile: a domain just removed must not let anyone in
    settings = get_settings_payload(db)
    domains = settings["email_domains"]
    email = body.email.lower().strip()
    if domains and _ascii_domain(email) not in domains:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"Registration is restricted to {_either(domains)} addresses",
        )
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
    user = User(
        email=email,
        password_hash=hash_password(body.password),
        full_name=body.full_name.strip(),
        title=body.title.strip(),
    )
    # with no domains anyone can register, so someone must approve whatever the setting says; and the
    # payload always asks for approval where the pack does (APPROVAL_OPTIONAL)
    if domains and not settings["approval_required"]:
        user.status = UserStatus.active
        default_profile_id = settings["default_profile_id"]
        if default_profile_id is not None and db.get(AccessProfile, default_profile_id):
            user.profile_id = default_profile_id
    db.add(user)
    db.flush()
    log_action(db, user.id, "register", "user", user.id)
    db.commit()
    return ok(UserOut.model_validate(user).model_dump())


@router.post("/login")
@limiter.limit("20/minute")
def login(request: Request, response: Response, body: LoginIn, db: Session = Depends(get_db)):
    """A browser the person has signed in from before has its own count of wrong passwords, so a
    stranger who guesses at the account does not keep them out of it."""
    email = body.email.lower().strip()
    user = db.scalar(select(User).where(User.email == email))
    device = device_id(request.cookies.get(DEVICE_COOKIE), user.id) if user else ""
    account = ("sign-in", email, device)
    refuse_guessing(*account)
    if user is None:
        require_set_up(db)
        dummy_verify()  # constant-time: don't leak account existence via timing
        wrong_password(*account)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
    if not verify_password(body.password, user.password_hash):
        wrong_password(*account)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
    if user.status == UserStatus.pending:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Account pending admin approval")
    if user.status == UserStatus.disabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Account disabled")
    if not device:
        response.set_cookie(
            DEVICE_COOKIE, create_device_token(user.id), max_age=DEVICE_DAYS * 24 * 60 * 60,
            path=request.url.path, httponly=True, samesite="strict",
            secure=request.url.scheme == "https" or get_settings().environment != "dev",
        )
    return ok(signed_in(db, user))
