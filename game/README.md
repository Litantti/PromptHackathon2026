# Vireon · Strategic Response Simulation

A local, browser-based demo for the Atenos challenge *"See the response before you move"*.
The leadership team decides where Vireon's EUR 6M 2027 spearhead budget goes while the US tariff response is still open,
then plays three quarters of 2027. Each quarter, actors inside and outside the company react, five meters move, tripwire alerts fire,
and a scripted event lands. The game ends with a board summary: score, your path against an automatically simulated alternative,
what you didn't see coming, signals to watch, and decision points.

The aim is not to predict 2027. It is to expose the weaknesses and interactions the proposal does not show.

## Run it

```bash
python3 game/build_facts.py                 # reads vireon-data/*.csv, writes game/data/facts.json, prints a summary
python3 -m http.server -d game 8000         # any static server works
# open http://localhost:8000
```

No build step, no npm, no CDN: plain HTML, CSS and ES modules, so it works offline.

Shortcuts: `http://localhost:8000/?auto=proposal` or `?auto=strong` plays a whole path automatically (useful for rehearsing the demo).

## Files

```
game/
  build_facts.py        CSV → data/facts.json (standard library only; never writes outside game/data/)
  data/facts.json       ~175 facts {id, label, value, unit, source_file, note, group}
  data/reactions.json   reaction and event text keyed by actor + condition; numbers are {placeholders}
  index.html            one screen: top bar + meters, moves (left), reactions (right), event + timeline (bottom)
  css/style.css         dark navy / teal theme, large type for projectors
  js/rules.js           all game rules: meters, moves, turn resolution, events, score (pure functions)
  js/engine.js          getReactions(), playTurn(), simulatePath(), debrief, llmReactions() stub
  js/main.js            UI only: rendering, card flips, meter animation, fact drawer
  tests/run_paths.mjs   headless engine test: plays 6 paths, prints every card, alert and score
  tests/ui_smoke.mjs    headless UI test: tiny DOM shim, runs index.html + main.js through ?auto=…
```

Tests run on macOS without installing anything, using the built-in JavaScriptCore shell (from the repository root):

```bash
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
$JSC -m game/tests/run_paths.mjs            # add "-- -v" to print every quote
$JSC -m game/tests/ui_smoke.mjs -- proposal
$JSC -m game/tests/ui_smoke.mjs -- strong
```

## Where numbers come from

Every number on screen is either a fact (built from the CSVs by `build_facts.py`, shown with its source file in the fact drawer)
or a **game rule** constant in `js/rules.js` (object `R`, each one commented). Reaction text contains no numbers of its own;
`engine.js` fills `{placeholders}` from facts and the simulation. The UI does no arithmetic beyond formatting.

## Turn flow

1. **Pick moves.** Turn 1: exactly one budget card plus up to two others. Turns 2 and 3: up to two cards, or none (policies carry on).
2. **Actors react.** Cards flip in one at a time (600 ms apart); each shows a quote, what the actor does, meter effects and *Why* chips that open the fact and its source file.
3. **Meters update** as each card flips; **tripwire alerts** name the decision a crossed threshold invalidates and the assumption's owner (`people.csv`, `assumptions.csv`).
4. **Event card** (scripted): after Q1 the Brno fitter gap bites; after Q2 a US–EU tariff deal is announced; after Q3 a competitor move that fits your path (Harbor Ridge demands better terms if you are not investing in the US, otherwise Tallgrass cuts prices). The proposal's own tariff tripwires are shown each quarter.

Quarters: turn 1 = Q1 2027 (decisions in December 2026, covering Dec 2026 – Mar 2027), turn 2 = Q2, turn 3 = Q3.

## Meters

Bands: **amber** = the decision's own tripwire ("revisit when"), **red** = the instrument's "not holding" level, or a game rule where no instrument exists.

| Meter | Start | Amber below | Red below | How it moves |
|---|---|---|---|---|
| US margin (%) | 18.0, margin at 15% duty (`orders.margin_15`) | 24.5, margin at 10% duty, which the hold-prices forecast absorbs | 18.0, the brief's hold-prices figure | `(net − COGS − duty × dutiable share − partner fee) / net`, with `net = list × (1 − commission) × (1 + surcharge × surcharged share − price cut)`; COGS and commission ratios from the 11 open orders (reproduces 31.0% at 5% and 18.0% at 15%) |
| Service renewals (%) | 84.2, 2026-Q3 | 90 (tripwire) | 80 (not holding) | Contracts due in the turn's window (from `us_service_contract_renewals.csv`). Lapses = round(pool × rate) + explicit cases. Rate = 3/19 (Q3 2026 discount-and-lapse) at list price, 7/129 (pre-tariff) with discounts. A price-protection customer lapses at its renewal if its goodwill is below 40 |
| Brno capacity (h/wk) | 410, **what the decision record says**; turn 1 replaces it with the weekly actual 368 | 400 (tripwire) | 300 (not holding) | Q1: latest actual week. From Q2: fitters on US orders × 40 h − absence (current-week plan) = 360. Temp fitters add 2 × 40 h (after 4 weeks of onboarding); overtime adds 30 h in the quarter it is played. With a US partner, Brno keeps half the hours and the bands halve. White marker = hours needed (Q1: 462 from the order book; later 400 × demand uplift) |
| Growth budget (EUR M) | 6.0 | 5.2 (smallest plan line gone) | 4.0 (two smallest lines gone) | Draws: Brno fix 0.25/quarter, US partner set-up 0.5, renewal discounts 10% of the value due, Harbor Ridge rebate 3% × YoY volume growth (unless renegotiated) |
| Team alignment (/100) | set when the budget is committed | 60 | 40 | `round(50 + 50 × mean(component scores))` over six people-facing rows of `incentive_plan_2027.csv` (+1 pays for the chosen budget, 0 neutral, −1 pulls elsewhere). Rewriting the plan (turn 1 only: "changed only at the start of a fiscal year") sets five components to +1; the LTI needs the board. −15 if sales pivots to the US after the tariff deal while pay still points there |

Starting alignment by budget: SEA 8, split 42, US 83; after a rewrite: SEA 83, split 92, US 100.

## Score

```
score = 20 × Σ clamp((end value − red line) / (healthy value − red line), 0, 1)
healthy values: margin 31.0 (5% duty), renewals 95.0 (best recent quarter), Brno 480 (fully staffed), budget 6.0, alignment 100
```

Reference runs (from `tests/run_paths.mjs`): the proposal as written scores **48**, the same SEA budget with incentives rewritten, Brno fixed in turn 1,
protection for the four and renewal discounts in turn 2, and the Harbor Ridge rebate moved in turn 3 scores **65**. Split + strengthened scores 70.

## What "the proposal as written" reveals

1. **Incentives:** alignment 8/100 (red) on commit. The sales director is paid 60% on US bookings, the 1.5x accelerator is North America only, SEA new hires earn no commission for six months, and the LTI ignores SEA. After the tariff deal, sales pivots to the US (alignment 0).
2. **Brno:** the meter starts at the record's 410; turn 1 shows the weekly data (368, below 400 for 2 weeks, instrument unread for 35 days) and fires a "tripwire crossed, record not updated" alert. Three orders (EUR 1.83M) slip.
3. **Price protection:** the surcharge lands on the four customers who asked for protection; Brindlemoor (4 Dec) and Rushholt (20 Dec) let their service contracts lapse (EUR 291,000 a year), then Juniper Reach Poultry (June) and Juniper Reach Wastewater (September).
4. **Tariff tripwires:** the deal is announced after Q2 (probability 27% → 62%), duty returns to 5% from 1 August; at the end of Q3 the indicators read 5.0% (not *below* 5%), 66% (not above 70%), and 39.7% lost on price (not below 20%). None fires.

## Plugging in live AI

`getReactions(state, moves, turn)` in `js/engine.js` is the only function that produces reaction text. The commented
`llmReactions()` stub below it shows the intended design: the rules engine still decides *which* actors react and *all* numbers and
meter effects; Claude (`claude-opus-5-5` via the Messages API) only voices the quote and action for each card, given the card skeletons
and the facts they cite, and the code falls back to the rule text on any failure. To wire it up:

1. Uncomment `llmReactions()`, and in `main.js` `commit()` call it instead of using `res.cards` when the toggle is on.
2. Enable the "Live AI — coming next" checkbox in `index.html`.
3. Do not put an API key in a page others can open; route the call through a small local proxy that adds the key.

## Data assumptions

- Case date is 2026-11-23 (`vireon-data/README.md`). The latest *actual* Brno week is 2026-11-16 (368 h); 2026-11-23 is a plan row (376 h).
- Hours needed (462 h/week) treats all planned hours of the 11 open orders as still ahead: an upper bound, since 4 orders are already in assembly. The lower bound (only the 7 scheduled orders) is 286 h/week; both are in the fact drawer.
- The Q1 slip calculation compares hours Brno can deliver by the last ship date (26 Mar 2027) with the order book and slips the latest orders first.
- Renewal windows: turn 1 = the 10 open 2026-Q4 contracts + the 15 Q1 contracts that renewed in 2026; turn 2 = the 17 Q2 renewals; turn 3 = the 16 Q3 renewals. Lapsed value for non-named contracts uses the window's average contract value.
- The "Service renewals" meter counts contracts kept (at list or at a discount when you offer one), against the 90% tripwire.
- Harbor Ridge rebate = 3% of YoY growth in quarterly US volume at constant prices (verified against the recorded 2025-Q2 rebate).
- The tariff deal timing follows the game brief (after turn 2). `vireon-data/README.md` notes that Vireon's own demo scripts a deal in January 2027; that series is not in the data.
- SEA and US revenue are hidden state that start from the last 12 months of actuals and move by game rules; the debrief shows them as directions, not forecasts.
