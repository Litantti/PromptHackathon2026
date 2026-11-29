# Vireon strategy simulation: the game server (game/server.py) with its AI features (six LLM agents and the guide).
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Optional: the Claude Code CLI, a fallback for the agents that is used only when CLAUDE_CODE_OAUTH_TOKEN is set.
RUN npm install -g @anthropic-ai/claude-code

WORKDIR /app
COPY game ./game

# Listen on all interfaces; the port comes from $PORT (Maritime sets it; the server defaults to 8000).
# The AI features switch on when OPENROUTER_API_KEY or ANTHROPIC_API_KEY is set as a secret on the host.
# Live runs are saved under /data, which Maritime keeps across restarts and redeploys.
ENV HOST=0.0.0.0 IN_CONTAINER=1 CACHE_DIR=/data/cache IS_SANDBOX=1 PYTHONUNBUFFERED=1
EXPOSE 8000

CMD ["python3", "game/server.py"]
