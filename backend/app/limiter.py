from ipaddress import ip_address

from fastapi import HTTPException, status
from limits import parse
from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request

from app.config import get_settings


def _address(text: str) -> str:
    """One visitor's address: without the port some proxies add, and an IPv6 one as its /64, since
    one visitor has all of those. Anything else is returned as it is."""
    host = text.strip()
    if host.startswith("["):  # [2001:db8::1]:443
        host = host[1:].partition("]")[0]
    elif host.count(":") == 1:  # 192.0.2.1:443
        host = host.partition(":")[0]
    try:
        ip = ip_address(host)
    except ValueError:
        return text.strip()
    if ip.version == 4:
        return str(ip)
    if ip.ipv4_mapped:
        return str(ip.ipv4_mapped)
    return f"{ip_address(int(ip) >> 64 << 64)}/64"


def client_ip(request: Request) -> str:
    """Rate-limit key.

    The left-most X-Forwarded-For hop is attacker-controlled: the platform's
    proxy APPENDS the real peer to the RIGHT, so a spoofed left value lets a caller
    land in a fresh bucket every request. We therefore trust XFF only in prod
    (behind the platform proxy) and read the RIGHT-most hop, of the last line where
    there are several (a proxy may add its own line instead of appending); in dev we
    key on the direct peer. This assumes exactly one trusted proxy; revisit if a second is added.
    """
    if get_settings().environment == "prod":
        last = ",".join(request.headers.getlist("x-forwarded-for")).rpartition(",")[2]
        if last.strip():
            return _address(last)
    return _address(get_remote_address(request))


limiter = Limiter(key_func=client_ip)

# Wrong passwords for one account, from any number of addresses.
WRONG_PASSWORDS = parse("10 per 5 minutes")


def refuse_guessing(*account: str) -> None:
    """429 once `account` has had WRONG_PASSWORDS. Ask before checking a password, so that a right
    one is not told apart. Tries refused here do not count, so each wait ends within five minutes.
    Counted in each server process, like every limit here, and tries that are checked at
    the same moment may go a few over."""
    if limiter.enabled and not limiter.limiter.test(WRONG_PASSWORDS, *account):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "Too many wrong passwords. Wait five minutes, then try again"
        )


def wrong_password(*account: str) -> None:
    if limiter.enabled:
        limiter.limiter.hit(WRONG_PASSWORDS, *account)
