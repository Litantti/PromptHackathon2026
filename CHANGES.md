# Version 2: what changed

This is a proposal for the team. It lives on the `version-2` branch of Litantti/PromptHackathon2026, and nothing in it is merged until we agree.

It builds on the Maritime pull request (Dockerfile, `/health` endpoint, Live AI through the Claude subscription instead of an API key). Merge that one first. The reasoning behind every item is in `IMPROVEMENTS.md` at the repository root.

## Why

The Atenos challenge is "See the response before you move": decisions with owners, the assumptions behind them, and tripwires that warn in time. Version 1 already played the Vireon case well. Three things would have weakened it in front of the judges:

1. "Best path" looked like the right answer, even though the top option changes with the assumptions.
2. Some "What changed" explanations pointed to the wrong cause, and the screen was heavy.
3. AI did nothing that the rules did not already do.

Version 2 targets these three.

## For the player

### Before the first decision

- **Opening briefing.** Shows the situation in four points, the proposal, and the decisions already in force with their tripwire status. It also lists tripwires that were breached before the game started. These are no longer shown as if round 1 caused them.

### During the game

- **Every change shows its source.** Each meter's change is split into your decision, earlier decisions, news, agents and knock-on effects, and the parts add up. This fixes two wrong explanations. In Q1, alignment −42 and Brno −50 were read as agent damage. In Q3, renewals seemed to rise after both Juniper Reach customers left, because the quarter's new base came from the news.
- **December pay card.** Round 1 has a new option: "SEA spearhead + December pay rewrite". The December review is the only regular window for 2027 pay, and a mid-year rewrite costs one quarter of friction.
- **Quarter history.** Click a played quarter to look back at it. The board shows:
  - each meter at the end of the quarter, where it started and the change;
  - the decision and the agents' reactions;
  - the domino chain and the news.

  Decision cards are locked while you look back. Esc or "Back to now" returns.
- **Call it first (optional).** Before the agents act, the team calls which agent will cost them most and which meter takes the biggest hit, with a confidence of 50, 70 or 90%. The call is scored after the reveal.
- **Ask an agent.** Every seat has an Ask button. The agent answers in character, from its own information only. New questions need Live AI; saved answers replay in any mode.
- **Agents remember earlier quarters (Live AI).** Outside agents (competitors, regulators, customers) see only outside moves and their own. Inside agents (employees, sales, operations) also see the company's internal moves.
- **Tripwire bands.** Each tripwire shows its instrument's own band from `instruments.csv`: holding, weakened or not holding.
- **Lighter screen.**
  - Meters sit in three groups: Money, Market, and Capacity & people.
  - Index meters get plain-language hints.
  - One agent is in focus at a time while the agents act.
  - "Mood" is shown as "position".
  - The info buttons are a single circle.

### Board summary at the end

- **Before you commit.** Shows the strongest version of the chosen market, the moves that help in every case, and the tripwires to fix first.
- **Compare and strengthen.** Every opening is played with every follow-up, in two worlds: a tariff deal in Q2, or no deal in 2027. The summary shows:
  - the strongest and the weakest follow-up;
  - the proposal as written;
  - whether the top option changes with the world.

  "Best path" is now called "Strongest path in this model".
- **Where the points come from.** The score difference to the strongest path, meter by meter, and as rough annual euros from the case data.
- **Tripwire audit.** For each tripwire, the audit shows:
  - whether it warned in time, and a better trigger where it did not;
  - records that said "Armed" while the data was already past the line;
  - tripwires without an owner.
- **Your calls.** Hits, average confidence, Brier score, and whether the team was over- or underconfident.
- **Decision record export.** `decisions.csv`, `assumptions.csv` and `instruments.csv` use the same columns as the Vireon case data, with a dated tripwire-status column. Everything is also available as one JSON file. Each decision carries:
  - owner, impact and reversibility;
  - rationale and expected outcome;
  - the alternative and the better tripwires.

## What the model now says about Vireon

| Path | Score |
|---|---|
| The proposal as written: SEA spearhead → 12% tariff surcharge → hold course | 34/100 |
| Strongest path: SEA spearhead + December pay rewrite → 12% tariff surcharge → Brno temp fitters + overtime | 58/100 |

- With the pay rewrite, even the weakest follow-up to the SEA opening scores 45. Without the rewrite, the weakest follow-up scores 28.
- Brno temp fitters + overtime is in the strongest path of every opening, in both worlds. It is a move to make in every case.
- Without a tariff deal, the US opening leads with 60. The ranking depends on the world, which is why the summary shows both.

## Under the hood

- `js/core/engine.js`:
  - splits each change by source (`describeChanges`);
  - instrument bands (`bandStatus`);
  - breaches that existed before the game (`breachedAtStart`).
- `js/core/summary.js`: path search across both worlds, no-regret moves, tripwire audit, euros and calibration.
- `js/core/ledger.js` (new): the decision record and the CSV export.
- `js/core/agents.js`: `previousRounds` in each agent's context.
- `game/server.py`:
  - `POST /api/ask` runs on the same `claude -p` pipeline, and answers are cached in `game/cache/`.
  - Every missing file used to crash the reply instead of returning 404. This bug is also in main.
- Scenario: new fields `briefing`, `worlds`, `money` and `ledger`, signal bands, assumption `better`, meter `hint`, and decision `owner`, `impact` and `reversibility`.
- `build_facts.py` now produces 193 facts.
- Tests: new engine checks. `node game/tests/node_shim.mjs game/tests/engine_test.mjs` runs the tests under Node, so macOS is not needed.

## Try it

```
git fetch https://github.com/Litantti/PromptHackathon2026 version-2:v2
git checkout v2
python3 game/server.py        # http://localhost:8000
```

Rule-based play needs nothing else. Live AI and Ask need Claude Code installed and logged in (`claude`). The generated `vireon.json` and `facts.json` are committed, so `build_facts.py` is only needed after a change to the data or the rules.

## Still open

- Record a real Live AI run into `game/cache/`, so the demo can replay it offline.
- Test Ask an agent with a real Claude login. So far it has been tested with a mock.
- Check in real Live AI runs:
  - whether the legislation agent announces the tariff deal (`deal_live`) too early;
  - whether agents still reach for the maximum effect.
- The rationale in the decision record is template text. It could be written by AI.
