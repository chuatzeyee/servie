"""Outbound event webhook for Microsoft Power Automate.

POSTs a small JSON event to WEBHOOK_URL (a Power Automate "When an HTTP
request is received" trigger). The flow fans out to Teams / WhatsApp /
whatever else. Fire-and-forget: a dead webhook must never break the app,
so failures are swallowed after a short timeout and sends run on a thread.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor

import httpx

from app.config import get_settings

log = logging.getLogger(__name__)

TIMEOUT = 5.0
# one small pool for all outbound posts: bounded even if a sweep bursts many
_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="webhook")


def post_event(event: str, text: str, data: dict | None = None) -> None:
    """Send {event, text, data} to the configured webhook, if any."""
    url = get_settings().webhook_url
    if not url:
        return

    payload = {"event": event, "text": text, "data": data or {}}

    def _send() -> None:
        try:
            resp = httpx.post(url, json=payload, timeout=TIMEOUT)
            if resp.status_code >= 400:
                log.warning(
                    "webhook rejected event %s: HTTP %s — check WEBHOOK_URL "
                    "(Power Automate signatures expire when the flow is edited)",
                    event,
                    resp.status_code,
                )
        except Exception:  # noqa: BLE001 - never let notifications break the app
            log.warning("webhook post failed for event %s", event)

    _executor.submit(_send)
