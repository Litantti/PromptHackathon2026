# Strategic Response Simulation: six agents

A local, browser-based game for the Atenos challenge *"See the response before you move"*. A leadership team makes one big
decision per round and watches **six agents react, each in its own interest and each building on what the agents before it
just did**, so effects compound: a rival cuts price → the sales team discounts → margin falls → finance tightens approvals.
After three or four rounds a board summary compares the team's path with an automatically simulated alternative and names the
chain reaction that hurt most, the agent that gained most at the team's expense, what nobody saw coming, signals to watch with
thresholds, and decision points.

The app runs **one company: Vireon**. It opens straight into the Vireon simulation, built from `vireon-data/*.csv` by
`build_facts.py`: where the EUR 6M spearhead budget goes while a US tariff bites. Six agents are filled from the data, with
hand-written rule tables. There is no company selector.

The engine itself is still company-agnostic (everything about a company lives in a *scenario* JSON file), and the engine test
still exercises the two fictional example scenarios (`nordlys.json`, `harborpine.json`) and the wizard model, but the app no
longer offers them, the setup wizard or a file importer.

## Run it

Static, offline, no API key, no npm, no CDN:

```bash
python3 game/build_facts.py                 # rebuilds game/data/facts.json and game/scenarios/vireon.json from vireon-data/
python3 -m http.server -d game 8000         # then open http://localhost:8000
```

With the AI features: each of the six actors as its own LLM agent, and the **Guide** that explains every quarter in English
(standard library only; the key stays in your terminal):

```bash
export OPENROUTER_API_KEY=...               # one key: agents (Gemini 4 Neon) + guide (Claude Opus 5.5 or Gemini 4 Neon, high reasoning)
# or: export ANTHROPIC_API_KEY=...          # agents (Claude Sonnet 5.5) + guide (Claude Opus 5.5)
python3 game/server.py                      # http://localhost:8000
```

Live AI agents switch on by themselves when the server has a key (Settings can switch back to the rule tables). Without a key the
agents follow their rules and the guide says it is offline. See *Live AI agents and the guide* and *Deploy on Maritime* below.

Handy URLs for demos: `?auto=proposed` (plays the proposal as written), `?auto=best` (plays the best path the search finds),
`?auto=first` (always takes the first card).

## The loop (this is the whole game)

```
Round N
 1. DECISION      the player picks ONE card from 2–4 options
 2. REACTIONS     the six agents act in a fixed order. Each acts in its OWN interest, sees the world state plus the actions
                  already taken this round by earlier agents, and can build on them
 3. WORLD UPDATE  deterministic code applies the agents' effects to the meters (clamped to each lever's limits), then the
                  scenario's world rules (e.g. "finance tightens approvals"), tripwire alerts and end-of-round events
 4. NEW SITUATION a short "what changed" summary, tripwire alerts, the domino chain, then a NEW decision whose cards depend on
                  what the agents did: some appear, some disappear
```

| # | Agent (fixed slot) | Side | Goal | Levers |
|---|---|---|---|---|
| 1 | **Competitors** | outside | win share, protect own margin | match/undercut price, shorten lead times, poach key accounts, copy the move |
| 2 | **Legislation / regulators** | outside | protect local industry and the public interest | tariffs, local-content rules, approvals, investigations, delays |
| 3 | **Customers** | outside | lowest total cost and supply security | ask for price protection, demand discounts, switch supplier, follow a large customer, delay orders |
| 4 | **Employees** | inside | job security, pay, workload | resign, move teams, slow down, leak rumours, refuse relocation (key people take skills with them) |
| 5 | **Sales teams** | inside | maximise their own bonus under the CURRENT incentive plan | discount to hit volume, chase the best-paid market, ignore the one that doesn't pay, sandbag forecasts |
| 6 | **Operations** | inside | protect capacity, service quality, delivery promises | re-allocate hours and engineers, refuse new load, delay shipments, cut service coverage |

An agent never helps the player out of loyalty. Agents that act later can read the actions of earlier ones (customers see the
rival's price cut; sales see the customers' discount demand; operations see sales' discount and the employees' resignation).
Agents also read the **previous** round (`agentLast` conditions), but a `reactsTo` arrow only ever points at an agent that already
acted *this* round (or at the player).

## Using it

- **Toolbar (editor style):** the company name sits at the top left. In the centre are **Play ▶**, **Pause ⏸** and **Step ⏭**: pick a card, press Play and the round runs; Pause freezes the round between agents; Step lets one more agent act (pressed before Play, it starts the round paused). While a round runs the bar tints and a rust line runs along its top. At the end, Play opens the board summary. On the right: rounds, mode, facts, settings.
- **Layout:** on a desktop screen the page never scrolls. The **left sidebar** holds the simulation options (this round's decision cards) and the rounds so far; the **right side** holds the meters, the agents' table and a *What changed* column (tripwire alerts, domino chain, meter changes, news, signals). Long content scrolls inside its own panel. Below 1000 px wide (or 600 px tall) the page stacks and scrolls normally.
- **Main screen:** the six agents sit at a table, three **outside** the company and three **inside**. Each seat has an icon, a name, a **mood meter** (the agent's score: how well the game is going for it) and a speech bubble. After you decide, the agents flip one at a time; a thin arrow and a "reacting to …" line show who they react to. Each bubble holds a headline, one quote and meter chips. ⓘ on a bubble shows *why it benefits them*, its objective, the lever and its limits, the source (rule, template, AI) and the facts used.
- **Domino chain:** a strip in the *What changed* column summarises the round as a short sequence of icons (rival cuts price → sales discount → finance tightens approvals → win rate −5).
- **Case brief:** a modal opens on start with Vireon's backstory (eight key case facts with icons, a short description of the situation, and your role). *Start the simulation* closes it; the company name at the top left reopens it. The text lives in `company.brief` in the scenario, generated from the facts by `vireon_scenario.py`.
- **Decision cards (left sidebar):** two to four cards. Each shows a radio mark, the name, what it does, then labelled rows: **Cost**, **Moves** (the meters it pushes directly, with ↑/↓ in green when good for you and red when bad; direction only, never the amount) and **Pushback** (the agents likely to resist). ⓘ adds the details and sources. Cards that appeared because of what the agents did carry a rust **new** badge.
- **What changed:** meters that moved, the agent actions that cost most, news, tripwire alerts and watched signals.
- **Every number has an ⓘ.** Click (or hover) for the plain-language meaning, why it matters, the formula and the source facts. **Facts** opens the scenario's fact list with sources.
- **Live AI agents:** with a key on the server, every seat carries an **AI** tag: each actor is its own LLM agent with its own persona and voice, its private facts and a memory of the earlier quarters as it saw them. ⓘ on a bubble names the model.
- **Guide** (under the table): after every quarter it opens and streams an English overview of what happened and why (who reacted, what it served for them, what it did to your numbers, what to watch next). Ask follow-up questions in its text box or click a suggested one. Pick **Claude Opus 5.5** or **Gemini 4 Neon (high)** in its header; drag its top edge to resize it. Pressing Play folds it away so the table is in full view. On the board summary it writes the overview of the whole game.
- **Board summary** (end screen): score; your path vs the simulated alternative (and where the paths part ways); **the chain reaction that hurt you most**; **who gained most at your expense** (all six moods); things you didn't see coming; signals to watch with thresholds; decision points. **Export summary** prints only the summary (use *Save as PDF*).

## Files

```
game/
  index.html, css/style.css       one-page app (game · summary), print styles
  js/main.js                      app shell: boots into Vireon, play controls, routing, settings (3 modes), facts drawer, autoplay helpers
  js/core/base.js                 lookups and the condition language (shared)
  js/core/engine.js               the round engine: state, decisions and menus, begin → act → finish, alerts, domino chain, score
  js/core/agents.js               the six slots, generic rule-based behaviour, action validation and clamping, agent score, AI context
  js/core/summary.js              board summary: exhaustive path search, chain, winner, surprises, signals, decision points
  js/core/validate.js             scenario normalization + friendly errors
  js/core/limits.js               documented limits
  js/wizard/model.js              wizard templates and draft → scenario builder (used by the engine test only; not in the app)
  js/core/guide_context.js        the game record the guide reads (public information only) and suggested questions
  js/ui/{board,domino,summary,wizard,info,icons,dom}.js   UI modules; info.js is the reusable ⓘ popover (wizard.js is no longer loaded)
  js/ui/guide.js                  the guide panel: streaming overview, follow-up questions, model picker
  schema/scenario.schema.json     the scenario schema (JSON Schema, schema v2)
  scenarios/index.json            example list read by the engine test (the app loads vireon.json directly)
  scenarios/vireon.json           generated by build_facts.py (do not edit by hand)
  scenarios/nordlys.json, harborpine.json   fictional example drafts, engine test only
  build_facts.py, vireon_scenario.py   vireon-data/*.csv → data/facts.json + scenarios/vireon.json
  server.py                       game server: AI agents (one actor per call), the guide (streaming), run cache (standard library)
  cache/                          saved live-AI runs (created by server.py), replayed offline
  tests/engine_test.mjs, ui_smoke.mjs   headless tests (see Tests); node_runner.mjs runs them under Node
  tests/server_test.py, mock_llm.py     server tests against a mock OpenRouter + Anthropic API (also usable for offline demos)
```

## The scenario schema (v2)

Full definition: [`schema/scenario.schema.json`](schema/scenario.schema.json). `js/core/validate.js` fills defaults and explains
problems in plain language (the wizard's review step and the file importer show them). Files in the old format (moves and actors)
are refused with a message.

| Section | What it holds |
|---|---|
| `company` | `name` (required), `industry`, `size`, `markets`, `description` |
| `decision` | the frame: `move` being tested, `horizon`, `rounds` (3–4 work best), `roundLabels`, `roundNotes` |
| `meters` (3–7) | `id`, `name`, `icon`, `unit`, `start`, `min`, `max`, `red`, optional `amber` and `good`, `higherIsBetter`, `role`, `explanation`, `why`, `formula`, `facts` |
| `signals` | watched indicators that are not scored; tripwires, levers and events can set them |
| **`agents`** | **exactly six**, one per category, in the fixed order (see below) |
| **`decisions`** | the opening decision (`round: 1`, two to four `options`) and the later menus (see below) |
| `worldRules` | deterministic knock-ons after all agents acted: `when`, `label`, `text`, `effects`, `reactsTo` |
| `assumptions` | the tripwires: `statement`, `owner`, `meter` or `signal`, `threshold`, `direction`, `decision`, `recordedStatus` |
| `events` | news at the start of a round (`phase: "start"`) or a surprise after the world update; `round` is a number or `"random"` |
| `facts` | `id`, `label`, `value`, `unit`, `source`: everything the ⓘ popovers and the agents' private information cite |
| `scoring.weights`, `proposedPath` (one option id per round), `insights`, `decisionPoints`, `initialFlags`, `rules` | as before |

### An agent

```jsonc
{
  "category": "sales",                       // fixed slot; the id is the category
  "name": "Sales teams & Harbor Ridge",      // the scenario's name for it; optional "short" for the seat
  "objective": "Maximise their own bonus under the 2027 plan: 60% on US bookings, a 1.5x accelerator in North America only.",
  "cares": [ {"meter": "winrate", "weight": 0.5, "wants": "up"}, {"meter": "alignment", "weight": 0.25} ],   // the mood
  "private": { "facts": ["inc.sales_bonus", "inc.accelerator"], "notes": ["Plan changes only in the December review."] },
  "levers": [
    { "id": "discount", "kind": "discount", "name": "Discount to hit volume", "summary": "…",
      "effects": [ {"meter": "margin", "min": -4, "max": 0}, {"meter": "winrate", "min": 0, "max": 4} ],   // limits enforced in code
      "headline": "…", "quote": "…", "why": "…", "chain": "sales discount",                              // optional wording
      "sets": {"flag": true}, "signals": [{"signal": "prob", "set": 62}] }                                 // optional fixed side effects
  ],
  "rules": [ /* rule table, see "How to add an agent behaviour" */ ]
}
```

- **Mood (agent score)** = 100 × Σ weightᵢ·nᵢ ÷ Σ weightᵢ, where nᵢ is how good the meter is *for the player* (0 at the red line, 1 at the healthy value), mirrored when the agent `wants` it `down`. A rival is happy when your win rate is low.
- **Levers** list the meters they may touch with `min`/`max`. Every action, whether from a rule, a template or live AI, is clamped to these limits and limited to these meters.
- Each agent also gets an implicit `hold` lever ("watch and wait").

### An agent action (what every mode produces)

```json
{ "agent": "sales", "action": "discount", "headline": "Sales discount to meet the rival's price",
  "quote": "Keelson is cheaper. I need room to close.", "why_it_benefits_them": "Losing on price costs bonus; a discount protects it.",
  "effects": [ {"meter": "margin", "delta": -2.5}, {"meter": "winrate", "delta": 2} ],
  "reacts_to": ["competitors"], "fact_ids": ["price.us_vs_local"], "confidence": 0.9 }
```

`headline` ≤ 12 words, `quote` and `why` one sentence each. `normalizeAction()` in `js/core/agents.js` is the single gate:
unknown levers are rejected, foreign meters dropped, deltas clamped, `reacts_to` limited to agents that already acted this round, fact ids filtered.

### Decisions and options

`decisions[]` holds the opening decision (`round: 1`) and later *menus*. The engine offers the open decision with the highest
`priority`; within it only options whose `requires` holds exist, ordered by urgency (`priority` + every `boost` whose condition
holds), at most four, and an option marked `fallback` (hold course) keeps its seat. So the cards depend on what the agents did:

```jsonc
{ "id": "brno_fix", "name": "Add Brno temp fitters + overtime", "category": "operations", "cost": "EUR 0.25M a quarter",
  "summary": "2 temp fitters + 30 h/week overtime.", "effects": [ {"meter": "brno", "delta": 85.4}, {"meter": "budget", "delta": -0.25} ],
  "ongoing": [ {"meter": "budget", "delta": -0.25} ],                       // applied at the start of every later round
  "requires": {"meter": "brno", "below": 440}, "priority": 50,
  "boost": [ {"when": {"agentLast": "operations", "lever": "delay_shipments"}, "add": 60} ],   // urgent because operations delayed shipments
  "pushback": ["employees"], "pushbackWhy": {"employees": "Fitters may resent temps."} }
```

**Conditions** (options, rules, events, insights): `{all:[…]}` `{any:[…]}` `{not:c}` · `{flag:k}` `{flag:k, is:v}` · `{played:id}`
`{playedNow:id}` `{playedBefore:id}` `{notPlayed:id}` · `{round:n}` `{roundAtLeast:n}` `{roundAtMost:n}` · `{meter:id, below:x}`
`{meter:id, above:x}` (same for `signal`; meters include this round's effects so far) · `{alternative:id}` `{event:id}` `{alerted:assumptionId}` ·
**`{agent:id, lever?, hurt?}`** (this agent already acted this round) · **`{agentLast:id, …}`** (previous round) · **`{agentEver:id, …}`**.
`lever` matches a lever id or kind (string or list); `hurt: true` only counts actions that cost the player.

### Score

`score = 100 × Σ(weightᵢ × nᵢ) ÷ Σ weightᵢ`, where `nᵢ = clamp((end − red) ÷ (good − red), 0, 1)` (mirrored for lower-is-better meters).
The summary's alternative is the best of **every path through the option menus** (a few hundred rule-based simulations); if your
path is already the best it compares with the proposal as written, or with holding course.

## How to add an agent behaviour

1. **Add a lever** to the agent in the scenario: an `id`, a `kind` from the vocabulary in the schema, and the meters it may touch with `min`/`max`.
2. **Add a rule** to the agent's `rules`. The first rule whose `when` holds is the agent's action, so order rules from specific to general and end with a catch-all `hold`:

   ```json
   { "id": "s_disc_comp", "lever": "discount",
     "when": { "all": [ { "agent": "competitors", "lever": ["undercut", "match"] }, { "not": { "played": "incentives" } } ] },
     "headline": "Sales discount to meet the rival's price", "quote": "Keelson is cheaper. I need room to close.",
     "why": "Losing on price costs bonus; a discount protects it.",
     "effects": [ { "meter": "margin", "delta": -2.5 }, { "meter": "winrate", "delta": 2 } ],
     "reactsTo": ["competitors"], "facts": ["price.us_vs_local"], "chain": "sales discount" }
   ```

   `when` can read the state (`meter`, `flag`, `round`, the player's choices) **and the earlier agents' actions this round** (`agent`), which is what makes effects compound in rule-based mode too. Keep each effect inside the lever's limits (the validator warns when it is not).
3. **Optionally add a world rule** for a knock-on that no single agent owns (`worldRules`): `{ "when": {"agent": "sales", "lever": "discount"}, "label": "Finance tightens approvals", "effects": [ {"meter": "winrate", "delta": -2} ] }`.
4. **Without a rule**, a generic template for the category acts (`GENERIC` in `js/core/agents.js`), picking a lever by `kind` from the state and the earlier actions and using the lever's `delta` defaults (or half of its limit). This is what every wizard company runs on; levers can carry their own `headline`/`quote`/`why`/`chain` wording, and `KIND_TEXT` in `agents.js` is the default wording per kind.
5. Run `tests/engine_test.mjs`: it plays every preset, asserts no rule or template action was clamped, and checks the chains.

The wizard's step 4 (**Fill the six agents**) does the same without JSON: name, objective, cares-about weights, what the agent can see, and levers (with editable effects) from a template per category. Step 5 (**Later cards**) holds the later decision cards, each tagged with the agent it answers (it moves up the menu when that agent just hurt you). Presets can be stored as wizard drafts (`scenarios/nordlys.json`): partial agents are completed from the templates and `overrides` patch levers by kind.

## Live AI agents and the guide

**Six LLM agents.** The browser calls the six actors one by one in the fixed order (`POST /api/agent`, one actor per call). Each
actor is its own agent: `server.py` builds its system prompt from its slot (name, objective, the meters it cares about, its private
notes and a voice of its own: the rivals' commercial director, a trade official, the customers' procurement head, a shop steward, a
sales director, a plant manager). Its input holds **only its own private facts** (never the rule tables or other actors' facts), the
world state, your decision, the actions already taken this round and its **memory**: the earlier quarters as it saw them. Outside
actors see your decisions, the outside moves and their own; inside actors also see the inside moves. The reply is a JSON action
(structured outputs), validated and clamped to the lever limits in the browser. If one call fails, that actor follows its rules for
the round and the bubble's ⓘ says why; after two failures in a round the rest of the round uses the rules.

**The guide.** `POST /api/guide` gets the game record from `js/core/guide_context.js` (decisions, every actor's move with its stated
reason, meters, news, tripwires and, at the end, the board summary; no rule tables, no private facts) and the conversation so far, and
streams the answer back as NDJSON. The system prompt asks for plain English, cause and effect, exact numbers from the record and no
invented facts, in three formats: a quarter overview, a whole-game overview and follow-up answers.

**Models and keys** (environment variables of `server.py`; never put a key in a file or the browser):

| Variable | Effect |
|---|---|
| `OPENROUTER_API_KEY` | Agents on `google/gemini-4-neon` (low reasoning); guide on `anthropic/claude-opus-5.5` or `google/gemini-4-neon` (both high reasoning) |
| `ANTHROPIC_API_KEY` | Agents on `claude-sonnet-5-5`; guide on `claude-opus-5-5`. With both keys, Opus goes to Anthropic and the agents to OpenRouter |
| neither | Agents fall back to the Claude Code CLI if `claude` is installed and logged in (local use only); the guide is off |
| `AGENT_PROVIDER` | `auto` (default), `openrouter`, `anthropic`, `claude-cli` or `off` |
| `AGENT_MODEL`, `AGENT_MODEL_<ID>`, `AGENT_EFFORT` | The agents' model, a different model for one actor (e.g. `AGENT_MODEL_COMPETITORS=anthropic/claude-opus-5.5`), reasoning effort (default `low`) |
| `GUIDE_MODEL`, `GUIDE_EFFORT` | The guide model the browser starts with (`opus` or `gemini`), reasoning effort (default `high`) |
| `ACCESS_CODE` | AI calls need this code: share the link as `https://…/?code=…` (protects your key on a public URL) |
| `AI_CALLS_PER_MINUTE` | Per-visitor limit on AI calls (default 60) |
| `CACHE_DIR` | Where live runs are saved (default `game/cache`; the Docker image uses `/data/cache`) |
| `LIVE_AI=0` | Agents follow their rules even with a key (the guide stays on) |

To try the AI features without a key, run the mock provider: `python3 game/tests/mock_llm.py 9001` and start the server with
`OPENROUTER_API_KEY=mock OPENROUTER_BASE_URL=http://127.0.0.1:9001/api/v1`.

**Cache and replay.** Every round of a live run is saved by `server.py` to `game/cache/<scenario>.json` (keyed by the path of option ids,
e.g. `budget_sea>us_surcharge`) and listed in `game/cache/index.json`. In **Settings → Replay a saved AI run**, the same decisions replay the saved
agent actions offline with any static file server (`python3 -m http.server -d game`); a round the cache does not know uses the rules.
Commit the `cache/` folder to ship a demo run with the repository.

## Deploy on Maritime

The repository has a `Dockerfile` at its root. The server listens on `0.0.0.0:$PORT` (Maritime sets `PORT`), answers `GET /health`,
and saves live runs under `/data`, the folder Maritime keeps across restarts.

```bash
npm install -g maritime-cli
maritime login
maritime create vireon-game --repo https://github.com/Litantti/PromptHackathon2026 --public
maritime env set vireon-game OPENROUTER_API_KEY=sk-or-... --secret
maritime env set vireon-game ACCESS_CODE=pick-a-code --secret   # recommended on a public URL
maritime status vireon-game                                      # the URL is https://<agent-id>.mtm.sh/
```

Open the URL once with `?code=pick-a-code`; the browser remembers the code. Run it locally the same way with
`docker build -t vireon . && docker run -p 8000:8000 -e OPENROUTER_API_KEY=... vireon`.

## Another company

The app only runs Vireon (`SCENARIO_FILE` in `js/main.js`). To try another company, write its scenario against the schema and
point `SCENARIO_FILE` at it; add it to `game/scenarios/index.json` so the engine test plays it and checks the summary.

To generate a preset from data (as Vireon is), write a script like `vireon_scenario.py` that turns facts into the scenario and call it from
your build script, so every number traces back to a source file.

## The Vireon preset

`build_facts.py` reads every CSV with the standard library and writes ~177 facts (`data/facts.json`); `vireon_scenario.py` turns them
into `scenarios/vireon.json`. Seven meters (US margin, service renewals, Brno capacity, growth budget, team alignment, US win rate, SEA
traction), six agents filled from the data, 13 option cards, 48 agent rules, two world rules. Modelling constants (and which are game
assumptions, not data) are listed in the scenario's `rules`.

1. **Competitors:** Tallgrass (8-week lead times), Keelson, Bramwell. They quote the four price-protection customers, undercut where the 12% surcharge opens a gap, sell speed when Brno ships late, and Tallgrass cuts list prices 3% as the duty falls.
2. **Legislation:** US trade policy (15% tariff; a deal is announced in Q2 and the duty falls from 1 August) and Southeast Asian regulators (local-content rules in Indonesia and Thailand).
3. **Customers:** the four price-protection customers (Brindlemoor, Rushholt, two Juniper Reach contracts) and the service accounts renewing in December.
4. **Employees:** the Brno separator fitters (two already left) and the 27-person Singapore team.
5. **Sales teams:** `incentive_plan_2027.csv` (60% US bookings bonus, US-only 1.5x accelerator, flat SEA quotas, no commission for new SEA hires for six months), plus Harbor Ridge's rebate and its demand for more commission.
6. **Operations:** Brno hours (368/week vs 462 needed for the 8,120 hours of open orders), Tampere assembly and US service coverage under the hiring freeze.

Round 1 is the budget decision. Later menus draw on 10 cards (Brno temp fitters, rewrite the incentive plan, price protection, the tariff
surcharge, drop it, US final assembly, renewal discounts, Harbor Ridge rebate, move EUR 2M to the US after the tariff deal, hold course); the four most urgent
cards for the situation are offered.

**Proposal as written** (SEA budget, then the surcharge, then hold course) scores **34/100** and shows: sales chasing the US (alignment 8, then 0 after the deal); Brno at 360 h/week
against 462 needed with orders slipping and the Brno tripwire firing while the record says "Armed"; customers cascading (Juniper Reach lapse in Q2 and Q3 after the surcharge, rivals undercut, sales discount, operations refuse the volume, finance tightens approvals).
The search's best path (split the budget, rewrite the incentive plan, add Brno temps) scores **57**; SEA + rewritten incentives + Brno fix scores 52; US budget + Brno fix + renewal discounts 56.

## Tests

From the repository root on macOS (no installs; uses the built-in JavaScriptCore shell):

```bash
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
$JSC -m game/tests/engine_test.mjs                                   # all presets, chains, menus, AI-action validation, wizard scenario
$JSC -m game/tests/ui_smoke.mjs -- "auto=proposed"                   # full UI run (also: auto=best, auto=first)
$JSC -m game/tests/ui_smoke.mjs -- start                             # opens on Vireon, brief, popovers, settings, no selector, Play/Step
$JSC -m game/tests/ui_smoke.mjs -- "scenario=vireon&auto=first&ai=1" # live AI agents and the guide with a mocked server (outage fallback, memory, cache, follow-ups)
$JSC -m game/tests/ui_smoke.mjs -- "scenario=vireon&replay=1"        # replay of a saved AI run
```

On Linux or Windows, run the same files with Node: `node game/tests/node_runner.mjs game/tests/engine_test.mjs` (and likewise
`ui_smoke.mjs -- "auto=proposed"`). The server has its own test, against a mock OpenRouter and Anthropic API (no key, no network):

```bash
python3 game/tests/server_test.py          # agents, guide streaming for both models, retries, access code, rate limit, cache
```

The UI test uses a small DOM shim: it catches runtime errors, unbalanced HTML and `undefined`/`NaN` in rendered text, but not layout.
