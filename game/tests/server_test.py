#!/usr/bin/env python3
"""Tests game/server.py against mock_llm.py (no network, no API keys). From the repository root:

    python3 game/tests/server_test.py
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "game", "tests"))
import mock_llm  # noqa: E402

failures = []


def check(ok, msg):
    print(("  ok    " if ok else "  FAIL  ") + msg)
    if not ok:
        failures.append(msg)


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def start_server(extra_env):
    port = free_port()
    env = {k: v for k, v in os.environ.items() if not k.startswith(("OPENROUTER_", "ANTHROPIC_", "AGENT_", "GUIDE_", "ACCESS_CODE", "LIVE_AI", "CLAUDE_"))}
    env.update({"HOST": "127.0.0.1", "PORT": str(port), "CLAUDE_BIN": "/nonexistent", "PYTHONUNBUFFERED": "1", "NO_PROXY": "127.0.0.1,localhost", "no_proxy": "127.0.0.1,localhost"})
    env.update(extra_env)
    proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "game", "server.py")], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    for _ in range(100):
        try:
            urllib.request.urlopen("http://127.0.0.1:%d/health" % port, timeout=1).read()
            return proc, "http://127.0.0.1:%d" % port
        except OSError:
            time.sleep(0.05)
    proc.kill()
    raise RuntimeError("server did not start: " + (proc.stdout.read() if proc.stdout else ""))


opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # never send test traffic through a proxy


def get(base, path):
    with opener.open(base + path, timeout=10) as r:
        return r.status, json.loads(r.read())


def post(base, path, body, headers=None):
    req = urllib.request.Request(base + path, data=json.dumps(body).encode(), method="POST", headers={"content-type": "application/json", **(headers or {})})
    try:
        with opener.open(req, timeout=30) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def stream_lines(base, body):
    """Reads the guide's NDJSON stream; returns the events and the seconds until the first text arrived."""
    req = urllib.request.Request(base + "/api/guide", data=json.dumps(body).encode(), method="POST", headers={"content-type": "application/json"})
    t0 = time.time()
    first = None
    events = []
    with opener.open(req, timeout=30) as r:
        for line in r:
            ev = json.loads(line)
            if ev["t"] == "text" and first is None:
                first = time.time() - t0
            events.append(ev)
    return events, first, time.time() - t0


def agent_ctx(agent_id="competitors", name="Tallgrass, Keelson & Bramwell"):
    return {
        "company": {"name": "Vireon"}, "round": 2, "roundLabel": "Q2 2027", "rounds": 3,
        "agent": {"id": agent_id, "category": agent_id, "name": name, "side": "outside", "objective": "Win US share.",
                  "cares": [{"meter": "winrate", "weight": 0.4, "wants": "down"}],
                  "levers": [{"id": "hold", "name": "Watch and wait", "effects": []}, {"id": "undercut", "name": "Undercut", "effects": [{"meter": "winrate", "min": -5, "max": 0}]}]},
        "private": {"notes": ["Tallgrass offers 8-week lead times."], "facts": [{"id": "evt.tallgrass_8wk", "label": "Lead time", "value": 8, "unit": "weeks"}]},
        "state": {"meters": [{"id": "winrate", "name": "US win rate", "unit": "%", "value": 40.6}], "signals": [], "flags": {}},
        "playerDecision": {"id": "budget_sea", "name": "SEA spearhead", "summary": "", "category": "growth"},
        "actionsSoFar": [], "canReactTo": ["player"],
        "memory": [{"round": "Q1 2027", "playerDecision": "SEA spearhead", "you": {"lever": "undercut", "headline": "Rivals quote the four customers"}, "othersSeen": [], "metersYouCareAbout": []}],
    }


def main():
    mock = mock_llm.start()
    mock_url = "http://127.0.0.1:%d" % mock.server_address[1]
    cache_dir = tempfile.mkdtemp(prefix="vireon-cache-")
    both = {"OPENROUTER_API_KEY": "or-test", "OPENROUTER_BASE_URL": mock_url + "/api/v1", "ANTHROPIC_API_KEY": "sk-test", "ANTHROPIC_BASE_URL": mock_url,
            "CACHE_DIR": cache_dir, "AGENT_MODEL_LEGISLATION": "reject-extras"}
    proc, base = start_server(both)
    try:
        print("status and health")
        code, st = get(base, "/api/status")
        check(code == 200 and st["ai"] and st["agentProvider"] == "openrouter" and st["agentModel"] == "google/gemini-4-neon", "agents use OpenRouter with Gemini 4 Neon by default")
        check([m["id"] for m in st["guide"]["models"]] == ["opus", "gemini"] and st["guide"]["default"] == "opus", "guide offers Opus and Gemini, Opus first")
        check(get(base, "/health") == (200, {"ok": True}), "/health answers")

        print("agents")
        mock_llm.REQUESTS.clear()
        code, text = post(base, "/api/agent", agent_ctx())
        reply = json.loads(text)
        req = mock_llm.REQUESTS[-1]
        system = req["body"]["messages"][0]["content"]
        check(code == 200 and reply["action"] == "undercut" and reply["effects"][0]["meter"] == "winrate", "an agent call returns a valid action")
        check("You are Tallgrass, Keelson & Bramwell" in system and "rival group" in system and "8-week lead times" in system, "the actor gets its own persona, voice and private notes")
        check(req["body"]["model"] == "google/gemini-4-neon" and req["body"]["reasoning"] == {"effort": "low"} and req["body"]["response_format"]["type"] == "json_schema", "OpenRouter request: model, low effort, JSON schema")
        check("remember 1 earlier quarter" in reply["quote"], "the actor's memory of earlier quarters reaches the model")
        mock_llm.REQUESTS.clear()
        code, text = post(base, "/api/agent", agent_ctx("legislation", "US trade policy"))
        check(code == 200 and len(mock_llm.REQUESTS) == 2 and "response_format" not in mock_llm.REQUESTS[1]["body"], "a 400 for structured output is retried once without it (per-actor model override)")

        print("guide")
        for model, path, label in (("gemini", "/chat/completions", "Gemini 4 Neon (high)"), ("opus", "/v1/messages", "Claude Opus 5.5")):
            mock_llm.REQUESTS.clear()
            body = {"model": model, "context": {"company": {"name": "Vireon"}, "rounds": []}, "messages": [{"role": "user", "content": "ROUND OVERVIEW: Q1 2027"}]}
            events, first, total = stream_lines(base, body)
            text = "".join(e["v"] for e in events if e["t"] == "text")
            req = mock_llm.REQUESTS[-1]
            check(events[0] == {"t": "start", "model": label} and events[-1] == {"t": "done"}, "%s: stream starts and ends cleanly" % model)
            check(text.startswith("**Q1 2027:") and "Watch next" in text and "Thinking" not in text and "Let me think" not in text, "%s: the overview arrives without the reasoning" % model)
            check(first is not None and first < total - 1.0, "%s: text streams in pieces (first after %.2f s of %.2f s)" % (model, first or -1, total))
            check(req["path"].endswith(path) and "GAME RECORD (JSON)" in json.dumps(req["body"]), "%s: the game record goes to the model" % model)
            if model == "gemini":
                check(req["body"]["model"] == "google/gemini-4-neon" and req["body"]["reasoning"] == {"effort": "high"} and req["body"]["stream"], "Gemini 4 Neon is asked for high reasoning")
            else:
                check(req["body"]["model"] == "claude-opus-5-5" and {k.lower(): v for k, v in req["headers"].items()}.get("x-api-key") == "sk-test", "Opus goes to the Anthropic API when its key is set")
        code, text = post(base, "/api/guide", {"model": "gemini", "messages": [{"role": "assistant", "content": "hi"}]})
        check(code == 400, "a guide request must end with a user message")
        mock_llm.REQUESTS.clear()
        msgs = [{"role": "user", "content": "ROUND OVERVIEW: Q1 2027"}, {"role": "assistant", "content": "Overview."}, {"role": "user", "content": "Why did Brno fall?"}]
        events, _, _ = stream_lines(base, {"model": "nonsense", "context": {}, "messages": msgs})
        sent = mock_llm.REQUESTS[-1]["body"]["messages"]
        check(len(sent) == 3 and sent[-1]["content"] == "Why did Brno fall?" and "mock guide answering" in "".join(e.get("v", "") for e in events), "follow-up questions keep the conversation; an unknown model id uses the default")

        print("cache")
        code, _ = post(base, "/api/cache", {"scenario": "vireon", "key": "budget_sea", "actions": {"competitors": {"action": "undercut"}}})
        check(code == 200 and os.path.exists(os.path.join(cache_dir, "vireon.json")), "a live round is saved to CACHE_DIR")
        code, data = get(base, "/cache/vireon.json")
        check(code == 200 and "budget_sea" in data["rounds"], "saved runs are served from CACHE_DIR")
    finally:
        proc.kill()

    print("OpenRouter only: Opus through OpenRouter")
    proc, base = start_server({"OPENROUTER_API_KEY": "or-test", "OPENROUTER_BASE_URL": mock_url + "/api/v1", "GUIDE_MODEL": "gemini"})
    try:
        _, st = get(base, "/api/status")
        check(st["guide"]["default"] == "gemini", "GUIDE_MODEL picks the starting model")
        mock_llm.REQUESTS.clear()
        stream_lines(base, {"model": "opus", "context": {}, "messages": [{"role": "user", "content": "FINAL OVERVIEW"}]})
        check(mock_llm.REQUESTS[-1]["body"]["model"] == "anthropic/claude-opus-5.5", "Opus uses anthropic/claude-opus-5.5 on OpenRouter")
    finally:
        proc.kill()

    print("access code and no keys")
    proc, base = start_server({"OPENROUTER_API_KEY": "or-test", "OPENROUTER_BASE_URL": mock_url + "/api/v1", "ACCESS_CODE": "letmein", "AI_CALLS_PER_MINUTE": "3"})
    try:
        check(get(base, "/api/status")[1]["needsCode"], "status says a code is needed")
        check(post(base, "/api/agent", agent_ctx())[0] == 401, "no code: 401")
        check(post(base, "/api/agent", agent_ctx(), {"X-Access-Code": "letmein"})[0] == 200, "right code: 200")
        codes = [post(base, "/api/agent", agent_ctx(), {"X-Access-Code": "letmein"})[0] for _ in range(3)]
        check(codes[-1] == 429, "the per-minute limit answers 429 (%s)" % codes)
    finally:
        proc.kill()
    proc, base = start_server({})
    try:
        _, st = get(base, "/api/status")
        check(not st["ai"] and not st["guide"]["available"], "without keys or the CLI, AI is off")
        check(post(base, "/api/guide", {"messages": [{"role": "user", "content": "hi"}]})[0] == 503, "the guide answers 503 without a key")
    finally:
        proc.kill()

    mock.shutdown()
    if failures:
        print("\n%d server test(s) failed" % len(failures))
        sys.exit(1)
    print("\nAll server tests passed.")


if __name__ == "__main__":
    main()
