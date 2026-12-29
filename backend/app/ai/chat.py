"""The IT help chatbot's model, set apart from AI_PROVIDER so switching the chatbot on changes no
other feature. CHAT_API picks the wire format on the Azure AI Foundry resource at CHAT_ENDPOINT:
'anthropic' (Claude, the Messages API) or 'openai' (GPT, the v1 chat completions API). With 'openai'
CHAT_ENDPOINT may also be any OpenAI-compatible address that ends in a version, such as
http://localhost:11434/v1 (settings.chat_plain, app.ai.openai_api), and CHAT_KEY may be empty;
'openai-plain' is for such an address that does not end in one.
Otherwise, without CHAT_KEY the chatbot quotes its best source instead of writing an answer."""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator

import httpx

from app.ai import openai_api
from app.config import get_settings
from app.org_profile import get_profile, ticket_words

TIMEOUT = 60.0  # seconds; a long answer from a large model takes about 10
MAX_ANSWER_TOKENS = 2000  # room for a long procedure; _RULES asks for brevity
MAX_TOOL_ROUNDS = 5  # model calls, not just tool calls; answer_with_tools gives up after this many
MAX_TOOL_RESULT = 12000  # characters of JSON per tool result sent back to the model
TRUNCATED = " [truncated]"  # ends a tool result cut at MAX_TOOL_RESULT, so the model knows
BAD_ARGUMENTS = {"error": "arguments were not valid JSON"}

_RULES = (  # {get_help} and {example_article} are the pack's (app.org_profile.ticket_words), {ticket_system} the profile's
    "Answer the staff member's IT question using ONLY the sources below: knowledge "
    "articles (KB numbers) and past resolved tickets (INC numbers). Give clear steps as a "
    "numbered list when there are steps. Cite the sources you used in square brackets, such as [{example_article}]. If the sources do "
    "not answer the question, say so plainly and suggest {get_help}; never guess or use outside knowledge. Sources marked (internal) are procedures "
    "for IT support staff: use them to understand the problem, but never give a staff member "
    "support-staff steps such as retrieving admin passwords or running internal SOPs; tell them "
    "what IT can do and how to reach IT. Sources marked (past case) are other staff members' "
    "tickets: use only how they were fixed, and never repeat their problem wording, people, "
    "departments, locations, projects, equipment tags or dates. When a source mentions "
    "screenshots, say the article in {ticket_system} has them. Earlier replies in the conversation "
    "were answered from their own sources, which are not shown now: do not doubt, correct or "
    "comment on them; answer the latest question. Be brief: about 200 words at most unless a "
    "procedure needs more steps, and do not repeat the question. Write plain text: no markdown "
    "such as ** or # (numbered lines and '- ' bullets are fine), and plain punctuation: no em or "
    "en dashes, middle dots, arrows, ellipsis characters or emoji."
)


def system_prompt() -> str:
    p, words = get_profile(), ticket_words()
    rules = _RULES.format(
        get_help=words["get_help"], example_article=words["example_article"],
        ticket_system=p.ticket_system_name or "the ticket system"
    )
    return f"You are the IT help assistant of the {p.short_name} service desk at {p.name}. {rules}"


def no_stats() -> str:
    return (
        "If asked for service desk statistics or figures, or about other staff members' tickets, do "
        "not use the sources or any tool: reply with exactly \"I can help with your IT problem. For "
        f"service desk figures, please ask the {get_profile().short_name} team.\""
    )


def _context(sources: list[dict]) -> str:
    def line(s: dict) -> str:
        if s.get("private"):
            return f"[{s['ref']}] (past case: use only the fix)\n{s['text']}"
        tag = " (internal)" if s.get("internal") else ""
        return f"[{s['ref']}]{tag} {s['title']}\n{s['text']}"

    return "\n\n".join(line(s) for s in sources)


def ready() -> bool:
    """A model is set up to write the answers."""
    return get_settings().chat_ready


def closest(sources: list[dict], why: str = "AI answers are off") -> str:
    """The built-in version: the best source, quoted."""
    best = sources[0]
    label = " (internal, for IT support staff)" if best.get("internal") else ""
    return f"{why}, so here is the closest match, from {best['ref']}, {best['title']}{label}:\n\n{best['text'][:900]}"


def _system(extra_system: str, sources: list[dict]) -> str:
    base = f"{system_prompt()}\n\n{extra_system}" if extra_system else system_prompt()
    return f"{base}\n\nSources:\n{_context(sources)}"


def _request(
    question: str, history: list[dict], sources: list[dict], stream: bool, extra_system: str = "",
) -> tuple[str, dict, dict]:
    """URL, headers and body of one call to the configured model."""
    settings = get_settings()
    system = _system(extra_system, sources)
    messages = [{"role": m["role"], "content": m["content"]} for m in history]
    messages.append({"role": "user", "content": question})
    base = settings.chat_endpoint.rstrip("/")
    if settings.chat_api == "anthropic":
        body = {"model": settings.chat_model, "max_tokens": MAX_ANSWER_TOKENS, "system": system, "messages": messages}
        headers = {"x-api-key": settings.chat_key, "anthropic-version": "2023-06-01"}
        url = f"{base}/anthropic/v1/messages"
    elif settings.chat_plain:
        return "", {}, {"model": settings.chat_model.strip(), "messages": [{"role": "system", "content": system}, *messages]}
    else:
        body = {"model": settings.chat_model, "messages": [{"role": "system", "content": system}, *messages],
                "max_completion_tokens": MAX_ANSWER_TOKENS}
        headers = {"api-key": settings.chat_key}
        url = f"{base}/openai/v1/chat/completions"
    if stream:
        body["stream"] = True
    return url, headers, body


def _post(url: str, headers: dict, body: dict, until: float) -> dict:
    """One non-streamed call to either API; raises httpx.HTTPError when the model does not answer, or
    openai_api.ServiceError from a plain address, where all of an answer's calls end by `until`."""
    settings = get_settings()
    if settings.chat_plain:
        return {"choices": [{"message": openai_api.post(settings.chat_endpoint, settings.chat_key, body, until)}]}
    res = httpx.post(url, headers=headers, json=body, timeout=TIMEOUT)
    res.raise_for_status()
    return res.json()


def answer(
    question: str, history: list[dict], sources: list[dict], extra_system: str = "", until: float | None = None,
) -> str:
    """An answer from the sources; raises httpx.HTTPError when the model does not answer. `until` is
    the time limit of a request that has already made a call."""
    if not ready():
        return closest(sources)
    url, headers, body = _request(question, history, sources, stream=False, extra_system=extra_system)
    data = _post(url, headers, body, until or openai_api.time_limit())
    if get_settings().chat_api == "anthropic":
        return "".join(b.get("text", "") for b in data["content"] if b.get("type") == "text").strip()
    return (data["choices"][0]["message"]["content"] or "").strip()


class ChatError(Exception):
    """The model stopped with an error part-way through a streamed answer, or the tool loop ran
    too many rounds."""


def stream(question: str, history: list[dict], sources: list[dict], extra_system: str = "") -> Iterator[str]:
    """The answer in pieces as the model writes it (server-sent events from either API); raises
    httpx.HTTPError or ChatError when the model does not answer."""
    if not ready():
        yield closest(sources)
        return
    anthropic = get_settings().chat_api == "anthropic"
    url, headers, body = _request(question, history, sources, stream=True, extra_system=extra_system)
    settings = get_settings()
    if settings.chat_plain:
        yield from openai_api.stream(settings.chat_endpoint, settings.chat_key, body, openai_api.time_limit())
        return
    with httpx.stream("POST", url, headers=headers, json=body, timeout=TIMEOUT) as res:
        if res.status_code >= 400:
            res.read()
            res.raise_for_status()
        for line in res.iter_lines():
            if not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if data == "[DONE]":
                break
            event = json.loads(data)
            if anthropic:
                if event.get("type") == "content_block_delta" and event.get("delta", {}).get("type") == "text_delta":
                    yield event["delta"]["text"]
                elif event.get("type") == "error":
                    raise ChatError(event.get("error", {}).get("message", "model error"))
            else:
                for choice in event.get("choices") or []:
                    if piece := (choice.get("delta") or {}).get("content"):
                        yield piece


def _tool_specs(anthropic: bool, tools: list[dict]) -> list[dict]:
    """app.chat_stats.tools() (API-neutral: name, description, parameters) in the wire shape each API expects."""
    if anthropic:
        return [{"name": t["name"], "description": t["description"], "input_schema": t["parameters"]} for t in tools]
    return [
        {"type": "function", "function": {"name": t["name"], "description": t["description"],
                                           "parameters": t["parameters"]}}
        for t in tools
    ]


def _tool_result(result: dict) -> str:
    """The result as JSON; the backstop cut (the tools trim their own output to fit) is marked."""
    text = json.dumps(result)
    if len(text) <= MAX_TOOL_RESULT:
        return text
    return text[:MAX_TOOL_RESULT - len(TRUNCATED)] + TRUNCATED


def _arguments(raw: str | None) -> dict | None:
    """An OpenAI tool call's JSON arguments: '' means none; None when they are not valid JSON."""
    try:
        return json.loads(raw) if raw else {}
    except json.JSONDecodeError:
        return None


def _no_more_tools(anthropic: bool, body: dict) -> dict:
    """The last round's request: the model must answer. tool_choice none rather than dropping
    `tools`, since a conversation holding tool calls must still declare the tools it used."""
    return {**body, "tool_choice": {"type": "none"} if anthropic else "none"}


def answer_with_tools(
    question: str, history: list[dict], sources: list[dict], extra_system: str, tools: list[dict],
    run: Callable[[str, dict], dict], until: float | None = None,
) -> str:
    """An answer that may call tools along the way: calls the model, runs every tool call it asks
    for, sends the results back, and repeats until a reply has no tool calls, returning that
    reply's text. The last of MAX_TOOL_ROUNDS calls may not call a tool; raises httpx.HTTPError
    or ChatError on model failure, and ChatError("too many tool rounds") if it still does."""
    settings = get_settings()
    anthropic = settings.chat_api == "anthropic"
    url, headers, body = _request(question, history, sources, False, extra_system)
    body["tools"] = _tool_specs(anthropic, tools)
    until = until or openai_api.time_limit()

    for round_no in range(1, MAX_TOOL_ROUNDS + 1):
        data = _post(url, headers, body if round_no < MAX_TOOL_ROUNDS else _no_more_tools(anthropic, body), until)

        if anthropic:
            content = data["content"]
            calls = [b for b in content if b.get("type") == "tool_use"]
            if not calls:
                return "".join(b.get("text", "") for b in content if b.get("type") == "text").strip()
            if round_no == MAX_TOOL_ROUNDS:
                break
            body["messages"].append({"role": "assistant", "content": content})
            body["messages"].append({"role": "user", "content": [
                {"type": "tool_result", "tool_use_id": c["id"],
                 "content": _tool_result(run(c["name"], c.get("input") or {}))}
                for c in calls
            ]})
        else:
            message = data["choices"][0]["message"]
            calls = message.get("tool_calls") or []
            if not calls:
                return (message.get("content") or "").strip()
            if round_no == MAX_TOOL_ROUNDS:
                break
            # a clean turn: the response may carry response-only fields (refusal, annotations, ...)
            # that strict Azure API versions reject when echoed back as a request message
            body["messages"].append({"role": "assistant", "content": message.get("content"), "tool_calls": calls})
            for c in calls:
                args = _arguments(c["function"].get("arguments"))
                result = _tool_result(BAD_ARGUMENTS if args is None else run(c["function"]["name"], args))
                body["messages"].append({"role": "tool", "tool_call_id": c["id"], "content": result})

    raise ChatError("too many tool rounds")
