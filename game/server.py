#!/usr/bin/env python3
"""Local server for the Strategic Response Simulation (standard library only).

    python3 game/server.py            # http://localhost:8000
    python3 game/server.py 8080       # another port

Serves the static game files and, when ANTHROPIC_API_KEY is set in the environment, proxies
"Live AI" reaction requests to the Anthropic Messages API. The key is read from the environment
only: it is never sent to the browser or written to disk.

Endpoints
  GET  /api/status     -> {"ai": true|false, "model": "..."}
  POST /api/reactions  -> {"reactions": [...]}  (or {"error": "..."} with status 502)
The browser validates every AI reaction against the scenario and clamps effects to the documented
limits (js/core/validate.js); on any error it falls back to the rule-based reactions.
"""
import json
import os
import sys
import urllib.error
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
API_URL = "https://api.anthropic.com/v1/messages"
MODEL = "claude-opus-5-5"
TIMEOUT_S = 120
MAX_BODY = 2_000_000

# Same shape as AI_REACTION_SCHEMA in js/core/validate.js (structured outputs keep the reply parseable).
REACTION_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["reactions"],
    "properties": {"reactions": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["actorId", "quote", "detail", "effects", "facts"],
        "properties": {
            "actorId": {"type": "string"}, "quote": {"type": "string"}, "detail": {"type": "string"},
            "effects": {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["meter", "delta", "reason"],
                                                   "properties": {"meter": {"type": "string"}, "delta": {"type": "number"}, "reason": {"type": "string"}}}},
            "facts": {"type": "array", "items": {"type": "string"}}}}}},
}

SYSTEM = (
    "You voice the outside and inside actors in a strategic response simulation for a leadership team. "
    "Given a company scenario, the current state and the moves just made, decide which actors react this turn "
    "and how, from each actor's own goals and levers. Be specific to this company and this turn; show second-order "
    "effects and interactions the team might miss. Rules: use only numbers that appear in the input; cite fact ids "
    "from the input in 'facts' (never invent ids); 'quote' is one short line in the actor's voice, at most 12 words; "
    "'detail' is at most 3 plain sentences explaining why; each effect moves one listed meter by at most the given "
    "maxDelta for that meter (positive = the meter's value goes up); prefer 0 to 2 effects per actor. "
    "Return 3 to 8 reactions, at most one per actor."
)


def build_prompt(p):
    scn = p.get("scenario", {})
    meters = [{"id": m["id"], "name": m["name"], "unit": m.get("unit", ""), "value": p.get("meters", {}).get(m["id"]),
               "red": m.get("red"), "amber": m.get("amber"), "higherIsBetter": m.get("higherIsBetter", True),
               "maxDelta": round(0.10 * (m["max"] - m["min"]), 3), "explanation": m.get("explanation", "")}
              for m in scn.get("meters", [])]
    actors = [{k: a.get(k) for k in ("id", "name", "type", "side", "goal", "cares", "levers")} for a in scn.get("actors", [])]
    moves = [{k: m.get(k) for k in ("id", "name", "category", "summary", "description")} for m in scn.get("moves", []) if m.get("id") in p.get("moves", [])]
    facts = [{k: f.get(k) for k in ("id", "label", "value", "unit")} for f in scn.get("facts", [])][:250]
    data = {
        "company": scn.get("company"), "decision": {k: scn.get("decision", {}).get(k) for k in ("question", "move", "context", "alternatives")},
        "turn": p.get("turn"), "turnLabel": p.get("turnLabel"), "chosenAlternative": p.get("alternative"), "movesThisTurn": moves,
        "meters": meters, "signals": p.get("signals"), "flags": p.get("flags"), "history": p.get("history", [])[-3:],
        "actors": actors, "ruleBasedBaseline": p.get("ruleCards", []), "facts": facts,
    }
    return "Simulate this turn's reactions. Input JSON:\n" + json.dumps(data, ensure_ascii=False)


def call_claude(payload):
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        raise RuntimeError("ANTHROPIC_API_KEY is not set")
    body = {
        "model": MODEL,
        "max_tokens": 16000,
        "system": SYSTEM,
        "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": REACTION_SCHEMA}},
        "fallbacks": "default",  # on a policy refusal, the API retries on a fallback model in the same call
        "messages": [{"role": "user", "content": build_prompt(payload)}],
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
        if not self.path.startswith("/api/reactions"):
            return self._json(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BODY:
            return self._json(400, {"error": "bad request size"})
        try:
            payload = json.loads(self.rfile.read(n).decode("utf-8"))
            return self._json(200, call_claude(payload))
        except Exception as e:  # the browser falls back to rule-based reactions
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
