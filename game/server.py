#!/usr/bin/env python3
"""Game server for the six-agent Strategic Response Simulation (standard library only).

    python3 game/server.py            # http://localhost:8000
    python3 game/server.py 8080       # another port

It serves the static game and three AI features:

  * Live AI agents. Each of the six actors is its own LLM agent: its own persona and voice, its own private facts,
    and a memory of the earlier quarters as that actor saw them. The browser calls them one at a time
    (POST /api/agent); every reply is validated and clamped to the lever limits in the browser, and any failure falls
    back to that actor's rule table.
  * The Guide (POST /api/guide): an English overview of what happened and why after every quarter and at the end,
    plus follow-up questions. Streams its answer. Two models: Claude Opus 5.5, or Gemini 4 Neon with high reasoning.
  * A cache of live agent runs (POST /api/cache) that the browser can replay offline.

Where the models come from (set these in the environment, never in a file or in the browser):

    OPENROUTER_API_KEY   one key for everything: agents and both guide models (Opus 5.5 and Gemini 4 Neon)
    ANTHROPIC_API_KEY    direct Anthropic API: agents and the Opus guide (used for Opus when both keys are set)
    (neither)            agents fall back to the Claude Code CLI if `claude` is installed and logged in (local use);
                         the guide needs one of the two keys

Optional settings:

    AGENT_PROVIDER       auto (default) | openrouter | anthropic | claude-cli | off
    AGENT_MODEL          model for the six agents (default google/gemini-4-neon on OpenRouter,
                         claude-sonnet-5-5 on the Anthropic API, sonnet on the Claude Code CLI)
    AGENT_MODEL_<ID>     a different model for one actor, e.g. AGENT_MODEL_COMPETITORS=anthropic/claude-opus-5.5
    AGENT_EFFORT         reasoning effort for agent calls (default low)
    GUIDE_MODEL          opus (default) | gemini: the guide model the browser starts with
    GUIDE_OPUS_MODEL     default claude-opus-5-5 (Anthropic API) or anthropic/claude-opus-5.5 (OpenRouter)
    GUIDE_GEMINI_MODEL   default google/gemini-4-neon (OpenRouter)
    GUIDE_EFFORT         reasoning effort for the guide (default high)
    ACCESS_CODE          if set, AI calls need this code (open the game once with ?code=...); protects a public URL
    AI_CALLS_PER_MINUTE  per-visitor limit on AI calls (default 60; 0 = no limit)
    CACHE_DIR            where live runs are saved (default game/cache; the Docker image uses /data/cache)
    HOST, PORT           where to listen (default 127.0.0.1:8000; the Docker image listens on 0.0.0.0)
    LIVE_AI=0            turn the AI agents off (the guide stays available)
    OPENROUTER_BASE_URL, ANTHROPIC_BASE_URL, ANTHROPIC_VERSION   endpoints (the tests point these at mock servers)
    CLAUDE_BIN, CLAUDE_MODEL, CLAUDE_CODE_OAUTH_TOKEN             the Claude Code CLI fallback

Endpoints
  GET  /health       -> {"ok": true} (health check for hosting, e.g. Maritime)
  GET  /api/status   -> which AI features are on, and with which models
  POST /api/agent    -> one actor's action as JSON (or {"error": "..."} with status 502)
  POST /api/guide    -> {"model", "context", "messages"} -> NDJSON stream of {"t": "start"|"text"|"done"|"error", ...}
  POST /api/cache    -> {"scenario", "key": "optionA>optionB", "actions": {agentId: rawAction}} saves one live round
"""
import hmac
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_BODY = 400_000
AGENT_TIMEOUT_S = 65   # the browser gives up on an agent after 70 s
GUIDE_TIMEOUT_S = 150  # longest silence allowed while the guide streams (reasoning can take a while)


def env(name, default=""):
    value = os.environ.get(name, "")
    return value.strip() if value.strip() else default


# ------------------------------------------------------------------ configuration
OPENROUTER_KEY = env("OPENROUTER_API_KEY")
OPENROUTER_URL = env("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
ANTHROPIC_KEY = env("ANTHROPIC_API_KEY")
ANTHROPIC_URL = env("ANTHROPIC_BASE_URL", "https://api.anthropic.com").rstrip("/")
ANTHROPIC_VERSION = env("ANTHROPIC_VERSION", "2023-06-01")
CLAUDE_BIN = shutil.which(env("CLAUDE_BIN", "claude")) or ""
ACCESS_CODE = env("ACCESS_CODE")
CALLS_PER_MINUTE = int(env("AI_CALLS_PER_MINUTE", "60") or 0)
DEFAULT_CACHE_DIR = os.path.join(HERE, "cache")
CACHE_DIR = os.path.abspath(env("CACHE_DIR", DEFAULT_CACHE_DIR))
CLI_WORK_DIR = os.path.join(tempfile.gettempdir(), "vireon-agent")  # empty folder: no project files for the CLI to read

PROVIDER_LABEL = {"openrouter": "OpenRouter", "anthropic": "Anthropic API", "claude-cli": "Claude Code CLI"}


def pick_agent_provider():
    choice = env("AGENT_PROVIDER", "auto").lower()
    if env("LIVE_AI") == "0" or choice in ("off", "rules", "none"):
        return "off"
    if choice == "openrouter":
        return "openrouter" if OPENROUTER_KEY else "off"
    if choice == "anthropic":
        return "anthropic" if ANTHROPIC_KEY else "off"
    if choice in ("claude-cli", "cli", "claude"):
        return "claude-cli" if CLAUDE_BIN else "off"
    if OPENROUTER_KEY:
        return "openrouter"
    if ANTHROPIC_KEY:
        return "anthropic"
    # The CLI is a local fallback: in a container it is used only when a token is given explicitly.
    if CLAUDE_BIN and (env("CLAUDE_CODE_OAUTH_TOKEN") or not env("IN_CONTAINER")):
        return "claude-cli"
    return "off"


AGENT_PROVIDER = pick_agent_provider()
_AGENT_DEFAULT = {"openrouter": "google/gemini-4-neon", "anthropic": "claude-sonnet-5-5", "claude-cli": env("CLAUDE_MODEL", "sonnet")}
AGENT_MODEL = env("AGENT_MODEL", _AGENT_DEFAULT.get(AGENT_PROVIDER, ""))
AGENT_EFFORT = env("AGENT_EFFORT", "low")
GUIDE_EFFORT = env("GUIDE_EFFORT", "high")


def agent_model_for(agent_id):
    return env("AGENT_MODEL_" + re.sub(r"[^A-Za-z0-9]", "_", str(agent_id)).upper(), AGENT_MODEL)


def agent_label():
    if AGENT_PROVIDER == "off":
        return ""
    return "%s via %s" % (AGENT_MODEL, PROVIDER_LABEL[AGENT_PROVIDER])


def guide_models():
    out = []
    if ANTHROPIC_KEY:
        out.append({"id": "opus", "label": "Claude Opus 5.5", "provider": "anthropic", "model": env("GUIDE_OPUS_MODEL", "claude-opus-5-5")})
    elif OPENROUTER_KEY:
        out.append({"id": "opus", "label": "Claude Opus 5.5", "provider": "openrouter", "model": env("GUIDE_OPUS_MODEL", "anthropic/claude-opus-5.5")})
    if OPENROUTER_KEY:
        out.append({"id": "gemini", "label": "Gemini 4 Neon (high)", "provider": "openrouter", "model": env("GUIDE_GEMINI_MODEL", "google/gemini-4-neon")})
    return out


GUIDE_MODELS = guide_models()
GUIDE_BY_ID = {m["id"]: m for m in GUIDE_MODELS}
GUIDE_DEFAULT = env("GUIDE_MODEL", "opus") if env("GUIDE_MODEL", "opus") in GUIDE_BY_ID else (GUIDE_MODELS[0]["id"] if GUIDE_MODELS else "")


# ------------------------------------------------------------------ HTTP to the model providers
class ProviderError(RuntimeError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def _error_text(raw):
    try:
        j = json.loads(raw)
        err = j.get("error")
        if isinstance(err, dict):
            return str(err.get("message") or err)[:300]
        if err:
            return str(err)[:300]
    except ValueError:
        pass
    return raw[:300]


def _open(url, body, headers, timeout):
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST",
                                 headers={"content-type": "application/json", **headers})
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as e:
        raise ProviderError(e.code, "%s returned %s: %s" % (urlparse(url).netloc, e.code, _error_text(e.read().decode("utf-8", "replace"))))
    except urllib.error.URLError as e:
        raise ProviderError(0, "could not reach %s: %s" % (urlparse(url).netloc, e.reason))
    except (socket.timeout, TimeoutError):
        raise ProviderError(0, "%s did not answer in time" % urlparse(url).netloc)


def _post_json(url, body, headers, timeout):
    resp = _open(url, body, headers, timeout)
    try:
        with resp:
            return json.loads(resp.read().decode("utf-8"))
    except (socket.timeout, TimeoutError):
        raise ProviderError(0, "%s did not answer in time" % urlparse(url).netloc)
    except ValueError:
        raise ProviderError(0, "%s sent a reply that is not JSON" % urlparse(url).netloc)


def _sse(resp):
    """Yields (event, data) pairs from a server-sent-events response as they arrive."""
    event, data = None, []
    for raw in resp:
        line = raw.decode("utf-8", "replace").rstrip("\r\n")
        if not line:
            if data:
                yield event, "\n".join(data)
            event, data = None, []
        elif line.startswith(":"):
            continue  # keep-alive comment, e.g. ": OPENROUTER PROCESSING"
        elif line.startswith("event:"):
            event = line[6:].strip()
        elif line.startswith("data:"):
            data.append(line[5:].lstrip())
    if data:
        yield event, "\n".join(data)


def _openrouter_headers():
    return {"authorization": "Bearer " + OPENROUTER_KEY, "x-title": "Vireon response simulation"}


def _anthropic_headers():
    return {"x-api-key": ANTHROPIC_KEY, "anthropic-version": ANTHROPIC_VERSION}


def _openrouter_body(model, system, messages, effort, max_tokens, schema=None, stream=False):
    body = {"model": model, "messages": [{"role": "system", "content": system}] + messages, "max_tokens": max_tokens}
    if effort:
        body["reasoning"] = {"effort": effort}
    if schema:
        body["response_format"] = {"type": "json_schema", "json_schema": {"name": "agent_action", "strict": True, "schema": schema}}
    if stream:
        body["stream"] = True
    return body


def _anthropic_body(model, system, messages, effort, max_tokens, schema=None, stream=False):
    body = {"model": model, "max_tokens": max_tokens, "system": system, "messages": messages}
    config = {}
    if effort:
        config["effort"] = effort
    if schema:
        config["format"] = {"type": "json_schema", "schema": schema}
    if config:
        body["output_config"] = config
    if stream:
        body["stream"] = True
    return body


def _plain(body):
    """The same request without the optional extras, for a provider or model that rejects them."""
    return {k: v for k, v in body.items() if k not in ("reasoning", "response_format", "output_config")}


def complete(provider, model, system, messages, effort="", schema=None, max_tokens=3000, timeout=AGENT_TIMEOUT_S):
    """One non-streaming completion. Returns the reply text."""
    if provider == "openrouter":
        url, headers, body = OPENROUTER_URL + "/chat/completions", _openrouter_headers(), _openrouter_body(model, system, messages, effort, max_tokens, schema)
    elif provider == "anthropic":
        url, headers, body = ANTHROPIC_URL + "/v1/messages", _anthropic_headers(), _anthropic_body(model, system, messages, effort, max_tokens, schema)
    else:
        raise ProviderError(0, "unknown provider " + provider)
    try:
        reply = _post_json(url, body, headers, timeout)
    except ProviderError as e:
        if e.status != 400 or _plain(body) == body:
            raise
        reply = _post_json(url, _plain(body), headers, timeout)  # retry once without structured output / effort
    if provider == "openrouter":
        if reply.get("error"):
            raise ProviderError(0, "OpenRouter: " + _error_text(json.dumps(reply)))
        choice = (reply.get("choices") or [{}])[0]
        text = (choice.get("message") or {}).get("content") or ""
        if isinstance(text, list):  # some providers return content parts
            text = "".join(p.get("text", "") for p in text if isinstance(p, dict))
    else:
        if reply.get("stop_reason") == "refusal":
            raise ProviderError(0, "the model declined this request")
        text = "".join(b.get("text", "") for b in reply.get("content", []) if b.get("type") == "text")
    if not text.strip():
        raise ProviderError(0, "the model returned an empty reply")
    return text


def stream(provider, model, system, messages, effort="", max_tokens=8000, timeout=GUIDE_TIMEOUT_S):
    """Opens a streaming completion. Raises ProviderError before anything is sent if the request is refused;
    otherwise returns a generator of text pieces."""
    if provider == "openrouter":
        url, headers, body = OPENROUTER_URL + "/chat/completions", _openrouter_headers(), _openrouter_body(model, system, messages, effort, max_tokens, stream=True)
    elif provider == "anthropic":
        url, headers, body = ANTHROPIC_URL + "/v1/messages", _anthropic_headers(), _anthropic_body(model, system, messages, effort, max_tokens, stream=True)
    else:
        raise ProviderError(0, "unknown provider " + provider)
    try:
        resp = _open(url, body, headers, timeout)
    except ProviderError as e:
        if e.status != 400 or _plain(body) == body:
            raise
        resp = _open(url, _plain(body), headers, timeout)

    def pieces():
        with resp:
            try:
                for event, data in _sse(resp):
                    if data == "[DONE]":
                        return
                    try:
                        j = json.loads(data)
                    except ValueError:
                        continue
                    if provider == "openrouter":
                        if j.get("error"):
                            raise ProviderError(0, "OpenRouter: " + _error_text(json.dumps(j)))
                        choice = (j.get("choices") or [{}])[0]
                        text = (choice.get("delta") or {}).get("content")
                        if text:
                            yield text
                        if choice.get("finish_reason") == "error":
                            raise ProviderError(0, "OpenRouter stopped with an error")
                    else:
                        kind = j.get("type") or event
                        if kind == "content_block_delta" and (j.get("delta") or {}).get("type") == "text_delta":
                            yield j["delta"].get("text", "")
                        elif kind == "error":
                            raise ProviderError(0, "Anthropic API: " + _error_text(json.dumps(j)))
                        elif kind == "message_delta" and (j.get("delta") or {}).get("stop_reason") == "refusal":
                            raise ProviderError(0, "the model declined this request")
                        elif kind == "message_stop":
                            return
            except (socket.timeout, TimeoutError):
                raise ProviderError(0, "the model went quiet for too long")
    return pieces()


# ------------------------------------------------------------------ the six agents
# Same shape as AI_ACTION_SCHEMA in js/core/agents.js (structured outputs keep the reply parseable).
ACTION_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["action", "headline", "quote", "why_it_benefits_them", "effects", "reacts_to", "fact_ids", "confidence"],
    "properties": {
        "action": {"type": "string"}, "headline": {"type": "string"}, "quote": {"type": "string"}, "why_it_benefits_them": {"type": "string"},
        "effects": {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["meter", "delta"],
                                               "properties": {"meter": {"type": "string"}, "delta": {"type": "number"}}}},
        "reacts_to": {"type": "array", "items": {"type": "string"}},
        "fact_ids": {"type": "array", "items": {"type": "string"}},
        "confidence": {"type": "number"},
    },
}

# Each actor speaks in its own voice.
VOICE = {
    "competitors": "the commercial director of the rival group: terse, opportunistic, counts accounts won and lost",
    "legislation": "a senior trade and regulatory official: formal, procedural, never in a hurry",
    "customers": "the head of procurement speaking for the customers: cost-focused, wants every promise in writing",
    "employees": "a shop steward speaking for the staff: direct, protective of workload, pay and job security",
    "sales": "a sales director: bonus-driven and upbeat, talks in bookings, quotas and accelerators",
    "operations": "a plant and service manager: practical, talks in hours, backlogs and service levels",
}

AGENT_RULES = (
    "How you decide: pick the single action (one lever) that best serves YOUR OWN objective in this state, even if it "
    "hurts the player. You owe the player no loyalty. You may build on actions other actors already took this round. "
    "Rules: choose 'action' from your levers' ids only; 'headline' has at most 12 words; 'quote' is one sentence in your "
    "own voice; 'why_it_benefits_them' is one sentence on why this serves you; 'effects' lists the meters your action "
    "moves, each delta within that lever's min/max for that meter (positive raises the meter's value), at most three; "
    "'reacts_to' lists ids from canReactTo (use 'player' when you react to the player's decision); 'fact_ids' lists only "
    "fact ids from your private facts that you used; use only numbers that appear in your input; 'confidence' is 0 to 1. "
    "Choosing the 'hold' lever with no effects is allowed when nothing is worth doing. "
    "'memory' lists the earlier quarters as you saw them: your own moves, the moves of others you could see, and how the "
    "meters you care about moved. Stay consistent with what you did before; change course only when the situation gives "
    "you a reason."
)
JSON_RULE = "Reply with ONLY one JSON object (no prose, no code fences) that matches this JSON Schema: " + json.dumps(ACTION_SCHEMA)


def agent_system(ctx):
    """The actor's own system prompt, built from its slot in the scenario: persona, objective, interests, private notes."""
    a = ctx.get("agent") if isinstance(ctx.get("agent"), dict) else {}
    company = (ctx.get("company") or {}).get("name") or "the company"
    meters = {m.get("id"): m.get("name") for m in (ctx.get("state") or {}).get("meters", []) if isinstance(m, dict)}
    cares = "; ".join("%s (you want it %s, weight %s)" % (meters.get(c.get("meter"), c.get("meter")), c.get("wants", "up"), c.get("weight"))
                      for c in a.get("cares", []) if isinstance(c, dict))
    notes = " ".join(str(n) for n in ((ctx.get("private") or {}).get("notes") or []))
    voice = VOICE.get(a.get("category"), "a hard-nosed stakeholder")
    name = str(a.get("name") or "an actor")
    if name.startswith("The "):
        name = "the " + name[4:]
    return (
        "You are %s, one of six independent actors in a strategy rehearsal about %s. You sit %s the company. "
        "You are not an assistant to the player.\n"
        "Your objective: %s\n"
        "You judge how the game is going for you by: %s.\n"
        "What only you know: %s Your private facts are in the input.\n"
        "You speak as %s.\n\n%s\n\n%s"
    ) % (name, company, "inside" if a.get("side") == "inside" else "outside",
         a.get("objective", "serve your own interest"), cares or "your own interest", notes or "nothing beyond your facts.",
         voice, AGENT_RULES, JSON_RULE)


def agent_prompt(ctx):
    """Only this actor's information: the browser already scoped the context to it."""
    return "It is your turn in %s. Input JSON:\n%s" % (ctx.get("roundLabel", "this quarter"), json.dumps(ctx, ensure_ascii=False))


def parse_json(text):
    text = (text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", text)
    a, b = text.find("{"), text.rfind("}")
    if a < 0 or b <= a:
        raise ProviderError(0, "no JSON in the reply")
    try:
        return json.loads(text[a:b + 1])
    except ValueError:
        raise ProviderError(0, "the reply is not valid JSON")


def _cli_env():
    clean = dict(os.environ)
    for k in list(clean):
        if k.startswith("ANTHROPIC_"):  # the CLI uses the logged-in subscription, never an API account
            del clean[k]
    return clean


def call_cli(model, system, prompt):
    os.makedirs(CLI_WORK_DIR, exist_ok=True)
    cmd = [CLAUDE_BIN, "-p", "--output-format", "json", "--model", model, "--system-prompt", system,
           "--strict-mcp-config", "--no-session-persistence", "--tools", ""]
    try:
        proc = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=AGENT_TIMEOUT_S, cwd=CLI_WORK_DIR, env=_cli_env())
    except subprocess.TimeoutExpired:
        raise ProviderError(0, "Claude did not answer within %d s" % AGENT_TIMEOUT_S)
    try:
        out = json.loads(proc.stdout)
    except ValueError:
        raise ProviderError(0, "claude -p failed: " + (proc.stderr or proc.stdout or "no output").strip()[:300])
    if isinstance(out, list):  # some versions print a list of messages; the last one is the result
        out = next((m for m in reversed(out) if isinstance(m, dict) and m.get("type") == "result"), {})
    if out.get("is_error") or proc.returncode != 0:
        raise ProviderError(0, "claude -p: " + str(out.get("result") or out.get("subtype") or proc.stderr)[:300])
    if isinstance(out.get("structured_output"), dict):
        return out["structured_output"]
    return parse_json(out.get("result"))


def call_agent(ctx):
    if AGENT_PROVIDER == "off":
        raise ProviderError(503, "Live AI is off on this server")
    agent_id = (ctx.get("agent") or {}).get("id", "?") if isinstance(ctx.get("agent"), dict) else "?"
    model = agent_model_for(agent_id)
    system, prompt = agent_system(ctx), agent_prompt(ctx)
    t0 = time.time()
    if AGENT_PROVIDER == "claude-cli":
        reply = call_cli(model, system, prompt)
    else:
        messages = [{"role": "user", "content": prompt}]
        text = complete(AGENT_PROVIDER, model, system, messages, AGENT_EFFORT, ACTION_SCHEMA)
        try:
            reply = parse_json(text)
        except ProviderError:  # an unparseable reply: ask once more
            reply = parse_json(complete(AGENT_PROVIDER, model, system, messages, AGENT_EFFORT, ACTION_SCHEMA))
    sys.stderr.write("agent %s: %s (%s) %.1f s\n" % (agent_id, model, AGENT_PROVIDER, time.time() - t0))
    if not isinstance(reply, dict):
        raise ProviderError(0, "the reply is not a JSON object")
    reply["model"] = model
    return reply


# ------------------------------------------------------------------ the guide
GUIDE_SYSTEM = """You are the Guide in a strategy rehearsal called "See the response before you move". The player is a strategy team. Each quarter they pick one decision card; then six self-interested actors react one after another (outside the company: competitors, regulators, customers; inside: employees, sales teams, operations). Each actor acts in its OWN interest and later actors see earlier moves, so effects compound. Deterministic code then applies the effects to the meters and fires world rules, news and tripwires.

Your job: explain in plain English what happened and why, and answer the player's follow-up questions.

Ground rules
- Use only the game record below. Quote numbers exactly as they appear, with units. Never invent actors, facts or numbers.
- Explain cause and effect: the decision, who reacted, why that served the actor (its objective or incentive), what it did to the meters, and the knock-on effects and tripwires.
- Name actors by their short names and call the player "you".
- Keep fact and interpretation apart; mark interpretation with words such as "likely" or "this suggests".
- You do not know the simulation's hidden rules or the future. Never promise what a card will do; you may discuss trade-offs and risks from the record.
- Be concise and concrete: no preamble, no closing summary, no generic advice.
- Write in English, even when the question is in another language.
- Format: short paragraphs, "- " bullets and **bold** for key numbers. No tables. No headings.

Task formats
- ROUND OVERVIEW: the first line is "**<round>: <one-line verdict>**". Then 3 to 5 bullets in the order things happened, each tying an actor's move to its reason and its effect on the meters. Then a line that starts "**Why it went this way:**" with one or two sentences. Then "**Watch next:**" with one or two bullets (tripwires, signals, or the decision now on the table). At most 220 words.
- FINAL OVERVIEW: the first line starts "**The game in one line:**". Then 4 to 6 bullets: the path you took, the chain reaction that hurt most, who gained at your expense, how your path compares with the alternative, and the signals to watch. Then "**If you played again:**" with one or two bullets grounded in the record. At most 300 words.
- FOLLOW-UP: answer the question directly in two to six sentences or a few bullets. If the record does not contain the answer, say so plainly."""

MAX_MESSAGES = 24
MAX_MESSAGE_CHARS = 6000


def guide_messages(raw):
    """Alternating user/assistant messages that start and end with the user."""
    out = []
    for m in raw if isinstance(raw, list) else []:
        if not isinstance(m, dict) or m.get("role") not in ("user", "assistant"):
            continue
        text = str(m.get("content") or "").strip()[:MAX_MESSAGE_CHARS]
        if not text:
            continue
        if out and out[-1]["role"] == m["role"]:
            out[-1]["content"] += "\n\n" + text
        else:
            out.append({"role": m["role"], "content": text})
    while out and out[0]["role"] != "user":
        out.pop(0)
    out = out[-MAX_MESSAGES:]
    while out and out[0]["role"] != "user":
        out.pop(0)
    if not out or out[-1]["role"] != "user":
        raise ProviderError(400, "the last message must come from the user")
    return out


# ------------------------------------------------------------------ access code and rate limit
_hits = {}
_hits_lock = threading.Lock()


def over_limit(client):
    if CALLS_PER_MINUTE <= 0:
        return False
    now = time.time()
    with _hits_lock:
        recent = [t for t in _hits.get(client, []) if now - t < 60]
        if len(recent) >= CALLS_PER_MINUTE:
            _hits[client] = recent
            return True
        recent.append(now)
        _hits[client] = recent
        if len(_hits) > 5000:  # forget idle visitors
            for k in [k for k, v in _hits.items() if not v or now - v[-1] > 60]:
                del _hits[k]
    return False


# ------------------------------------------------------------------ cache of live runs (replayed offline)
SAFE_ID = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
SAFE_KEY = re.compile(r"^[A-Za-z0-9_.:>-]{1,600}$")
SAFE_FILE = re.compile(r"^[A-Za-z0-9_.-]{1,80}\.json$")
_cache_lock = threading.Lock()


def _read_json(name):
    """A cache file from CACHE_DIR, else the copy committed in game/cache."""
    for folder in (CACHE_DIR, DEFAULT_CACHE_DIR):
        path = os.path.join(folder, name)
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                return json.load(f)
    return None


def save_round(scenario, key, actions):
    if not SAFE_ID.match(scenario or "") or not SAFE_KEY.match(key or "") or not isinstance(actions, dict):
        raise ValueError("bad cache entry")
    for agent_id, action in actions.items():
        if not SAFE_ID.match(agent_id) or not isinstance(action, dict):
            raise ValueError("bad action for " + str(agent_id)[:40])
    os.makedirs(CACHE_DIR, exist_ok=True)
    with _cache_lock:
        data = _read_json(scenario + ".json") or {"version": 1, "scenario": scenario, "model": agent_label(), "rounds": {}}
        data["rounds"][key] = {"actions": actions}
        with open(os.path.join(CACHE_DIR, scenario + ".json"), "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1, ensure_ascii=False)
        index = _read_json("index.json") or {}
        index[scenario] = {"rounds": len(data["rounds"]), "model": agent_label()}
        with open(os.path.join(CACHE_DIR, "index.json"), "w", encoding="utf-8") as f:
            json.dump(index, f, indent=1)
    return len(data["rounds"])


# ------------------------------------------------------------------ HTTP handler
def status():
    return {
        "ai": AGENT_PROVIDER != "off", "model": agent_label(), "agentProvider": AGENT_PROVIDER, "agentModel": AGENT_MODEL,
        "guide": {"available": bool(GUIDE_MODELS), "models": [{"id": m["id"], "label": m["label"]} for m in GUIDE_MODELS], "default": GUIDE_DEFAULT},
        "needsCode": bool(ACCESS_CODE),
    }


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        if "/api/" in str(args[0] if args else ""):
            sys.stderr.write("%s\n" % (fmt % args))

    def _json(self, code, obj):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _client(self):
        fwd = self.headers.get("X-Forwarded-For", "")
        return fwd.split(",")[0].strip() or self.client_address[0]

    def _code_ok(self):
        if not ACCESS_CODE:
            return True
        given = self.headers.get("X-Access-Code") or (parse_qs(urlparse(self.path).query).get("code") or [""])[0]
        return hmac.compare_digest(given.encode("utf-8"), ACCESS_CODE.encode("utf-8"))

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/health":
            return self._json(200, {"ok": True})
        if path == "/api/status":
            return self._json(200, status())
        if path.startswith("/cache/") and CACHE_DIR != os.path.abspath(DEFAULT_CACHE_DIR):
            name = path[len("/cache/"):]
            data = _read_json(name) if SAFE_FILE.match(name) else None
            return self._json(200, data) if data is not None else self._json(404, {"error": "not found"})
        return super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path not in ("/api/agent", "/api/guide", "/api/cache"):
            return self._json(404, {"error": "not found"})
        if not self._code_ok():
            return self._json(401, {"error": "This server needs an access code: open the game with ?code=..."})
        if path == "/api/agent" and AGENT_PROVIDER == "off":
            return self._json(503, {"error": "Live AI is off on this server"})
        if path == "/api/guide" and not GUIDE_MODELS:
            return self._json(503, {"error": "The guide needs OPENROUTER_API_KEY or ANTHROPIC_API_KEY on the server"})
        if path != "/api/cache" and over_limit(self._client()):
            return self._json(429, {"error": "Too many AI calls in a minute: wait a moment"})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BODY:
            return self._json(400, {"error": "bad request size"})
        try:
            payload = json.loads(self.rfile.read(n).decode("utf-8"))
            if not isinstance(payload, dict):
                raise ValueError("the request body must be a JSON object")
        except ValueError as e:
            return self._json(400, {"error": str(e)[:200]})
        try:
            if path == "/api/cache":
                return self._json(200, {"saved": save_round(payload.get("scenario"), payload.get("key"), payload.get("actions"))})
            if path == "/api/guide":
                return self._guide(payload)
            return self._json(200, call_agent(payload))
        except ProviderError as e:  # the browser falls back to the rule-based behaviour
            sys.stderr.write("%s failed: %s\n" % (path, e))
            return self._json(e.status if e.status in (400, 503) else 502, {"error": str(e)[:400]})
        except Exception as e:
            sys.stderr.write("%s failed: %r\n" % (path, e))
            return self._json(502, {"error": str(e)[:400]})

    def _guide(self, payload):
        model = GUIDE_BY_ID.get(payload.get("model")) or GUIDE_BY_ID[GUIDE_DEFAULT]
        context = payload.get("context") if isinstance(payload.get("context"), dict) else {}
        system = GUIDE_SYSTEM + "\n\nGAME RECORD (JSON):\n" + json.dumps(context, ensure_ascii=False)
        messages = guide_messages(payload.get("messages"))
        t0 = time.time()
        pieces = stream(model["provider"], model["model"], system, messages, GUIDE_EFFORT)  # raises before any byte is sent
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

        def send(obj):
            self.wfile.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
            self.wfile.flush()

        chars = 0
        try:
            send({"t": "start", "model": model["label"]})
            for piece in pieces:
                chars += len(piece)
                send({"t": "text", "v": piece})
            send({"t": "done"})
        except (BrokenPipeError, ConnectionResetError):
            pieces.close()  # the player pressed Stop or left
        except ProviderError as e:
            try:
                send({"t": "error", "v": str(e)[:300]})
            except (BrokenPipeError, ConnectionResetError):
                pass
        sys.stderr.write("guide: %s (%s) %d chars in %.1f s\n" % (model["model"], model["provider"], chars, time.time() - t0))


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(env("PORT", "8000"))
    host = env("HOST", "127.0.0.1")
    handler = partial(Handler, directory=HERE)
    httpd = ThreadingHTTPServer((host, port), handler)
    # Maritime: the public web URL goes to the exposed port (--port), health checks to $PORT. Serve both.
    exposed = int(env("__MARITIME_EXPOSED_PORT", "0") or 0)
    if exposed and exposed != port:
        web = ThreadingHTTPServer((host, exposed), handler)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        print("Also serving on http://%s:%d (public web port)" % (host, exposed), flush=True)
    agents = "on: %s" % agent_label() if AGENT_PROVIDER != "off" else "off (set OPENROUTER_API_KEY or ANTHROPIC_API_KEY)"
    guide = "on: " + ", ".join("%s (%s)" % (m["label"], m["model"]) for m in GUIDE_MODELS) if GUIDE_MODELS else "off (set OPENROUTER_API_KEY or ANTHROPIC_API_KEY)"
    print("Serving %s at http://%s:%d\n  AI agents: %s\n  Guide: %s%s" % (HERE, host, port, agents, guide, "\n  Access code required for AI calls" if ACCESS_CODE else ""), flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
