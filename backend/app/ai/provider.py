from __future__ import annotations

import re

from app import clock
from app.ai import openai_api
from app.config import get_settings
from app.org_profile import get_profile


class LocalProvider:
    """No-Azure fallback: deterministic minutes formatting and heuristic topic picking.

    Transcription happens client-side (browser Web Speech API) with this provider,
    so the server only ever receives text.
    """

    name = "local"

    def clean_minutes(self, transcript: str, context: str = "") -> str:
        lines = [ln.strip() for ln in transcript.splitlines() if ln.strip()]
        bullets = []
        for ln in lines:
            m = re.match(r"^([A-Za-z .'-]{2,40}):\s*(.+)$", ln)
            if m:
                bullets.append(f"- **{m.group(1).strip()}**: {m.group(2).strip()}")
            else:
                bullets.append(f"- {ln}")
        header = f"# Huddle Minutes, {clock.today().isoformat()}\n"
        if context:
            header += f"\n_{context}_\n"
        return header + "\n" + "\n".join(bullets) + "\n"

    def classify_tickets(self, tickets: list[dict], topics: list[str]) -> list[dict]:
        # No LLM available: return no reclassifications.
        return []

    def analyse_tickets(self, summary: str, source: str = "") -> str:
        # No LLM: the deterministic short summary of the period as it is
        # (routes/ticket_insight.local_summary), never the full digest. The card
        # already names the built-in analyser, so no heading or note is added.
        return summary

    def extract_action_items(self, transcript: str) -> list[str]:
        pattern = re.compile(
            r"\b(?:action|to do|follow up|will|by \w+ \d{1,2})\b", re.IGNORECASE
        )
        items = []
        for ln in transcript.splitlines():
            ln = ln.strip()
            if ln and pattern.search(ln):
                items.append(ln[:500])
        return items[:20]


class AzureProvider:
    """Azure AI Foundry (Azure OpenAI) minutes cleanup. Lazy import so the
    dependency is only needed when configured."""

    name = "azure"

    def __init__(self) -> None:
        settings = get_settings()
        from openai import AzureOpenAI  # noqa: PLC0415

        self._client = AzureOpenAI(
            azure_endpoint=settings.azure_openai_endpoint,
            api_key=settings.azure_openai_key,
            api_version="2024-06-01",
        )
        self._deployment = settings.azure_openai_deployment

    def _ask(self, prompt: str, temperature: float, may_be_empty: bool = False) -> str:
        """The model's reply to one prompt; how it is sent is all that differs between services."""
        resp = self._client.chat.completions.create(
            model=self._deployment,
            messages=[{"role": "user", "content": prompt}],
            temperature=temperature,
        )
        return resp.choices[0].message.content or ""

    def _unreadable_labels(self) -> list[dict]:
        return []

    def clean_minutes(self, transcript: str, context: str = "") -> str:
        org = get_profile()
        prompt = (
            f"You are the minutes-taker for the {org.short_name} team huddle (IT services team, "
            f"{org.name}). Clean this raw speech transcript into "
            "structured markdown minutes: a summary, per-member updates, decisions, "
            "and action items with owners and dates where stated. Keep names and "
            "dates exactly as spoken. Do not invent content. Use plain punctuation: "
            "no em or en dashes, middle dots, arrows, ellipsis characters or emoji.\n"
            f"Context: {context}\n\nTranscript:\n{transcript}"
        )
        return self._ask(prompt, 0.2)

    def classify_tickets(self, tickets: list[dict], topics: list[str]) -> list[dict]:
        """Classify tickets the regex rules could not. Batched; returns
        [{id, kind, topic, application}] for rows the model could improve."""
        import json

        topic_list = "\n".join(f"- {t}" for t in topics)
        payload = json.dumps(
            [{"id": t["id"], "description": t["description"][:900]} for t in tickets],
            ensure_ascii=False,
        )
        prompt = (
            f"You classify IT service desk tickets for {get_profile().name}. "
            "For each ticket below, decide:\n"
            '1. "kind": "Issue" (something is broken/blocked/not working) or '
            '"Enquiry" (a question or request for information).\n'
            '2. "topic": pick the BEST match from this list, or propose a concise '
            "new topic (max 5 words) only if none fits:\n"
            f"{topic_list}\n"
            '3. "application": if the topic is "Software or Application Issue", '
            'name the software product mentioned, else "".\n'
            "Return ONLY a JSON array of objects {id, kind, topic, application}. "
            "Skip tickets you cannot classify.\n\n"
            f"Tickets:\n{payload}"
        )
        text = self._ask(prompt, 0.0).strip()
        # tolerate code fences
        if text.startswith("```"):
            text = text.strip("`")
            text = text[text.find("[") :]
        try:
            items = json.loads(text[text.find("[") : text.rfind("]") + 1])
        except (ValueError, IndexError):
            return self._unreadable_labels()
        valid_ids = {t["id"] for t in tickets}
        out = []
        for it in items:
            if not isinstance(it, dict) or it.get("id") not in valid_ids:
                continue
            if it.get("kind") not in ("Issue", "Enquiry"):
                continue
            topic = str(it.get("topic", "")).strip()[:160]
            if not topic:
                continue
            out.append(
                {
                    "id": it["id"],
                    "kind": it["kind"],
                    "topic": topic,
                    "application": str(it.get("application", "")).strip()[:160],
                }
            )
        return out

    def analyse_tickets(self, digest: str, source: str = "ServiceNow ticket exports") -> str:
        org = get_profile()
        prompt = (
            f"You are an IT service delivery analyst for the {org.short_name} team at {org.name}. "
            f"Below is a statistical digest of classified tickets from {source}. "
            "Write a concise management-ready analysis in markdown: "
            "key findings, notable trends or spikes, problem hotspots, and 3-5 "
            "recommended actions. Use plain language and plain punctuation (no em or "
            "en dashes, middle dots, arrows, ellipsis characters or emoji), cite the numbers "
            "from the digest. Do not invent data.\n\n" + digest
        )
        return self._ask(prompt, 0.3)

    def extract_action_items(self, transcript: str) -> list[str]:
        prompt = (
            "Extract the action items from this meeting transcript, one per line, "
            "no numbering, each mentioning owner and deadline if stated. "
            "Output nothing else.\n\n" + transcript
        )
        text = self._ask(prompt, 0.0, may_be_empty=True)  # a meeting may have none
        return [ln.strip("- ").strip() for ln in text.splitlines() if ln.strip()][:20]


class OpenAIProvider(AzureProvider):
    """The same prompts to any service with an OpenAI-compatible address. A failed, empty or
    unreadable reply raises openai_api.ServiceError, and the caller uses the built-in version. Made
    anew for each request, so the time limit covers all the calls that request makes."""

    name = "openai"

    def __init__(self) -> None:
        self._until = openai_api.time_limit()

    def _ask(self, prompt: str, temperature: float, may_be_empty: bool = False) -> str:
        settings = get_settings()
        # no temperature: some models refuse any but their own
        body = {"model": settings.ai_model.strip(), "messages": [{"role": "user", "content": prompt}]}
        message = openai_api.post(settings.ai_base_url, settings.ai_api_key, body, self._until, may_be_empty)
        return message.get("content") or ""

    def _unreadable_labels(self) -> list[dict]:
        raise openai_api.UnreadableReply


def get_provider() -> LocalProvider | AzureProvider:
    settings = get_settings()
    if settings.ai_provider == "azure" and settings.azure_openai_key:
        return AzureProvider()
    if settings.ai_service_ready:
        return OpenAIProvider()
    return LocalProvider()
