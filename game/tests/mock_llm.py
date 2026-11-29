#!/usr/bin/env python3
"""A stand-in for OpenRouter and the Anthropic API, for tests and offline demos of the AI features (standard library only).

    python3 game/tests/mock_llm.py 9001
    OPENROUTER_API_KEY=mock OPENROUTER_BASE_URL=http://127.0.0.1:9001/api/v1 \
    ANTHROPIC_API_KEY=mock ANTHROPIC_BASE_URL=http://127.0.0.1:9001 python3 game/server.py

Agents get a valid action for the actor's first lever that moves a meter; the guide gets a short canned overview,
streamed in small pieces with pauses (so streaming can be seen and tested). Every request is kept in REQUESTS.
Model "reject-extras" answers 400 when the request carries structured output or a reasoning effort.
"""
import json
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REQUESTS = []
PAUSE_S = 0.15


def agent_reply(prompt):
    m = re.search(r"Input JSON:\n(.*)$", prompt, re.S)
    ctx = json.loads(m.group(1)) if m else {}
    agent = ctx.get("agent") or {}
    levers = agent.get("levers") or [{"id": "hold", "effects": []}]
    lever = next((l for l in levers if l.get("effects")), levers[0])
    effects = []
    for e in (lever.get("effects") or [])[:1]:
        lo, hi = e.get("min", 0) or 0, e.get("max", 0) or 0
        effects.append({"meter": e["meter"], "delta": lo / 2 if abs(lo) >= abs(hi) else hi / 2})
    memory = ctx.get("memory") or []
    facts = (ctx.get("private") or {}).get("facts") or []
    return {
        "action": lever["id"], "headline": "%s moves (mock AI)" % agent.get("name", "Agent").split(",")[0],
        "quote": "We act in our own interest, and we remember %d earlier quarter%s." % (len(memory), "" if len(memory) == 1 else "s"),
        "why_it_benefits_them": "It serves our objective.", "effects": effects,
        "reacts_to": ["player"], "fact_ids": [facts[0]["id"]] if facts else [], "confidence": 0.7,
    }


def guide_text(messages):
    last = (messages[-1].get("content") if messages else "") or ""
    if last.startswith("ROUND OVERVIEW"):
        rnd = last.split(":", 1)[1].strip() if ":" in last else "This quarter"
        return ("**%s: the rivals read your move faster than your plant could.**\n"
                "- You chose the card on the table; the outside actors moved first.\n"
                "- **Tallgrass** quoted the protected customers, because winning US share is its objective.\n"
                "- Operations re-allocated hours, so **Brno capacity** held while renewals slipped.\n"
                "**Why it went this way:** each actor followed its own incentive, and later actors built on earlier moves.\n"
                "**Watch next:**\n- The renewal tripwire and who owns it.") % rnd
    if last.startswith("FINAL OVERVIEW"):
        return ("**The game in one line:** a mock run that shows the guide's final format.\n"
                "- Your path, the chain that hurt most and the winner come from the record.\n"
                "**If you played again:**\n- Fix the tripwires without an owner first.")
    return "This is the mock guide answering: \"%s\". The record does not say more." % last[:80]


def sse(handler, events):
    handler.send_response(200)
    handler.send_header("Content-Type", "text/event-stream")
    handler.send_header("Cache-Control", "no-cache")
    handler.end_headers()
    for ev in events:
        handler.wfile.write(ev.encode("utf-8"))
        handler.wfile.flush()
        time.sleep(PAUSE_S)


def pieces(text, n=24):
    return [text[i:i + n] for i in range(0, len(text), n)]


class Mock(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        REQUESTS.append({"path": self.path, "headers": dict(self.headers), "body": body})
        extras = any(k in body for k in ("response_format", "reasoning", "output_config"))
        if body.get("model") == "reject-extras" and extras:
            return self._json(400, {"error": {"message": "this model does not take structured output or effort"}})
        if self.path.endswith("/chat/completions"):  # OpenRouter
            if not (self.headers.get("Authorization") or "").startswith("Bearer "):
                return self._json(401, {"error": {"message": "No auth credentials found"}})
            msgs = [m for m in body.get("messages", []) if m.get("role") != "system"]
            if body.get("stream"):
                text = guide_text(msgs)
                events = [": OPENROUTER PROCESSING\n\n",
                          "data: %s\n\n" % json.dumps({"choices": [{"delta": {"role": "assistant", "content": "", "reasoning": "Thinking about the record."}}]})]
                events += ["data: %s\n\n" % json.dumps({"choices": [{"delta": {"content": p}}]}) for p in pieces(text)]
                events += ["data: %s\n\n" % json.dumps({"choices": [{"delta": {}, "finish_reason": "stop"}]}), "data: [DONE]\n\n"]
                return sse(self, events)
            reply = agent_reply(msgs[-1]["content"])
            return self._json(200, {"id": "gen-mock", "choices": [{"message": {"role": "assistant", "content": json.dumps(reply)}, "finish_reason": "stop"}]})
        if self.path.endswith("/v1/messages"):  # Anthropic
            if not self.headers.get("x-api-key"):
                return self._json(401, {"type": "error", "error": {"type": "authentication_error", "message": "x-api-key header is required"}})
            msgs = body.get("messages", [])
            if body.get("stream"):
                text = guide_text(msgs)
                ev = lambda name, obj: "event: %s\ndata: %s\n\n" % (name, json.dumps(obj))
                events = [ev("message_start", {"type": "message_start", "message": {"id": "msg_mock", "content": []}}),
                          ev("content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
                          ev("content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "Let me think."}}),
                          ev("content_block_stop", {"type": "content_block_stop", "index": 0}),
                          ev("ping", {"type": "ping"}),
                          ev("content_block_start", {"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}})]
                events += [ev("content_block_delta", {"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": p}}) for p in pieces(text)]
                events += [ev("content_block_stop", {"type": "content_block_stop", "index": 1}),
                           ev("message_delta", {"type": "message_delta", "delta": {"stop_reason": "end_turn"}}),
                           ev("message_stop", {"type": "message_stop"})]
                return sse(self, events)
            reply = agent_reply(msgs[-1]["content"])
            return self._json(200, {"id": "msg_mock", "type": "message", "role": "assistant", "stop_reason": "end_turn",
                                    "content": [{"type": "text", "text": json.dumps(reply)}]})
        return self._json(404, {"error": {"message": "not found"}})


def start(port=0):
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Mock)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 9001
    print("Mock OpenRouter + Anthropic API on http://127.0.0.1:%d" % port, flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Mock).serve_forever()
