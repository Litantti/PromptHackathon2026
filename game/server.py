#!/usr/bin/env python3
"""Local server for the six-agent Strategic Response Simulation (standard library only).

    python3 game/server.py            # http://localhost:8000
    python3 game/server.py 8080       # another port

Serves the static game files and, when ANTHROPIC_API_KEY is set in the environment, proxies "Live AI" agent
calls to the Anthropic Messages API, ONE AGENT PER CALL. The key is read from the environment only: it is never
sent to the browser or written to disk. Set ANTHROPIC_BASE_URL to point at another endpoint (used by the tests).

Endpoints
  GET  /api/status   -> {"ai": true|false, "model": "..."}
  POST /api/agent    -> one agent's action as JSON (or {"error": "..."} with status 502)
                        body = the context built by js/core/agents.js agentContext(): the agent's own private
                        information, the state, the player's decision and the actions already taken this round.
  POST /api/cache    -> {"scenario": id, "key": "optionA>optionB", "actions": {agentId: rawAction}}
                        merges one round of a live run into game/cache/<scenario>.json (and cache/index.json) so the
                        demo can replay it offline with any static file server.
The browser validates every reply (js/core/agents.js normalizeAction) and clamps effects to the lever limits;
on any error it falls back to the rule-based behaviour.
"""
import json
import os
import re
import sys
import threading
import urllib.error
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE_DIR = os.path.join(HERE, "cache")
API_URL = os.environ.get("ANTHROPIC_BASE_URL", "https://api.anthropic.com").rstrip("/") + "/v1/messages"
MODEL = "claude-opus-5-5"
TIMEOUT_S = 60
MAX_BODY = 400_000
_cache_lock = threading.Lock()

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

SYSTEM = (
    "You play ONE agent in a strategic response simulation. You are not an assistant to the player and you owe the player "
    "no loyalty. Pick the single action (one lever) that best serves YOUR OWN objective given the state, even if it hurts "
    "the player. You may build on actions other agents already took this round. Rules: choose 'action' from your levers' ids "
    "only; 'headline' has at most 12 words; 'quote' is one sentence in your own voice; 'why_it_benefits_them' is one sentence "
    "about why this serves you; 'effects' lists the meters your action moves, each delta within that lever's min/max for that "
    "meter (positive raises the meter's value), at most three; 'reacts_to' lists ids from canReactTo (use 'player' when you react "
    "to the player's decision); 'fact_ids' lists only fact ids from your private facts that you used; use only numbers that appear "
    "in your input. Choosing the 'hold' lever with no effects is allowed when nothing is worth doing."
)


def build_prompt(ctx):
    """The prompt contains ONLY this agent's information: the context from the browser is already scoped to it."""
    return "It is your turn. Input JSON:\n" + json.dumps(ctx, ensure_ascii=False)


def call_claude(ctx):
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        raise RuntimeError("ANTHROPIC_API_KEY is not set")
    body = {
        "model": MODEL,
        "max_tokens": 4000,
        "system": SYSTEM,
        "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": ACTION_SCHEMA}},
        "fallbacks": "default",  # on a policy refusal, the API retries on a fallback model in the same call
        "messages": [{"role": "user", "content": build_prompt(ctx)}],
    }
    req = urllib.request.Request(API_URL, data=json.dumps(body).encode("utf-8"), method="POST", headers={
        "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21",
        "anthropic-beta": "server-side-fallback-2026-07-01"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
            msg = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:300]
        raise RuntimeError("Anthropic API returned %s: %s" % (e.code, detail))
    if msg.get("stop_reason") == "refusal":
        raise RuntimeError("The model declined this request")
    if msg.get("stop_reason") == "max_tokens":
        raise RuntimeError("Reply was cut off")
    text = "".join(b.get("text", "") for b in msg.get("content", []) if b.get("type") == "text")
    return json.loads(text)


# ------------------------------------------------------------------ cache of live runs (replayed offline)
SAFE_ID = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
SAFE_KEY = re.compile(r"^[A-Za-z0-9_.:>-]{1,600}$")


def save_round(scenario, key, actions):
    if not SAFE_ID.match(scenario or "") or not SAFE_KEY.match(key or "") or not isinstance(actions, dict):
        raise ValueError("bad cache entry")
    for agent_id, action in actions.items():
        if not SAFE_ID.match(agent_id) or not isinstance(action, dict):
            raise ValueError("bad action for " + str(agent_id)[:40])
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, scenario + ".json")
    with _cache_lock:
        data = {"version": 1, "scenario": scenario, "model": MODEL, "rounds": {}}
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
        data["rounds"][key] = {"actions": actions}
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1, ensure_ascii=False)
        index_path = os.path.join(CACHE_DIR, "index.json")
        index = {}
        if os.path.exists(index_path):
            with open(index_path, encoding="utf-8") as f:
                index = json.load(f)
        index[scenario] = {"rounds": len(data["rounds"]), "model": MODEL}
        with open(index_path, "w", encoding="utf-8") as f:
            json.dump(index, f, indent=1)
    return len(data["rounds"])


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else ""):
            sys.stderr.write("%s\n" % (fmt % args))

    def _json(self, code, obj):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith("/api/status"):
            return self._json(200, {"ai": bool(os.environ.get("ANTHROPIC_API_KEY")), "model": MODEL})
        return super().do_GET()

    def do_POST(self):
        if not (self.path.startswith("/api/agent") or self.path.startswith("/api/cache")):
            return self._json(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BODY:
            return self._json(400, {"error": "bad request size"})
        try:
            payload = json.loads(self.rfile.read(n).decode("utf-8"))
            if self.path.startswith("/api/cache"):
                return self._json(200, {"saved": save_round(payload.get("scenario"), payload.get("key"), payload.get("actions"))})
            return self._json(200, call_claude(payload))
        except Exception as e:  # the browser falls back to the rule-based behaviour
            return self._json(502, {"error": str(e)[:400]})


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    handler = partial(Handler, directory=HERE)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), handler)
    ai = "on (key found in ANTHROPIC_API_KEY)" if os.environ.get("ANTHROPIC_API_KEY") else "off (set ANTHROPIC_API_KEY to enable)"
    print("Serving %s at http://localhost:%d  ·  Live AI: %s" % (HERE, port, ai))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
