# Improvement plan: Vireon simulation

Reviewed version: `0dca6cd` (Sat 28 Nov, 19:00). The fork's `dac540d` differs from it only in `game/server.py`. Method: the proposal path (SEA → 12% surcharge → hold course) was played in headless Chrome, and all 48 paths were run with the game's own engine in three variants. Atenos perspective: atenos.io and the OTA book's toolkit page (ota-book.com/toolkit).

Updated Sat 28 Nov, 20:40: added quarter history (4J) and the team's decisions (ⓘ stays, three rounds stay).

## 0. Status on the `version-2` branch

Implemented and tested (engine tests and UI smoke tests pass; every feature also checked in headless Chrome). One commit per group of items.

| Item | Status |
|---|---|
| J. Quarter history | Done |
| Fixes 1–3: source of every change, briefing for pre-game breaches | Done (what changed is split by source: your decision, earlier decisions, news, agents, knock-on) |
| Fix 4: December decisions | Done: round-1 card "SEA spearhead + December pay rewrite"; a mid-year rewrite costs one quarter of friction (rule `OFFCYCLE_FRICTION`) |
| Fix 5: Live AI memory | Done (`previousRounds`; outside agents do not see internal moves) |
| Fix 6: max-harm risk | Prompt now asks for deltas sized to the situation. Still to check against real Live AI runs |
| A. Compare and strengthen, two worlds | Done (scenario `worlds`: tariff deal in Q2 / no deal in 2027) |
| B. Tripwire audit | Done (instrument bands on the board and in the summary, better triggers) |
| C. Decision record export | Done (decisions.csv, assumptions.csv, instruments.csv, JSON). Rationale is template text, not AI-written |
| D. Opening briefing | Done |
| E. AI demo run, README, public link | README done. **Your part:** record a Live AI run on your machine (`game/cache/`), GitHub Pages |
| F. Call it first (calibration) | Done (single device; no multi-user mode) |
| G. Ask an agent | Done (`/api/ask`, answers cached for replay). Tested with a mock Claude; try it with your login |
| H. Euros | Done (summary, strongest path minus yours) |
| I. Lighter screen | Done (meter groups, hints, one agent in focus, summary order, "mood" shown as "position") |

What the new round-1 card changed: the strongest path in the model is now **SEA + December pay rewrite → surcharge → Brno temps: 58**, and that opening's weakest follow-up still scores 45 (28 without the pay rewrite). Without a tariff deal the US opening leads with 60. The tables in section 3 are from before the card was added.

Run the tests under Node: `node game/tests/node_shim.mjs game/tests/engine_test.mjs`.

## 1. Summary

- The engine, fact traceability, the setup wizard and the tests are done. The weaknesses are in the framing and in a few places in the model, not in the technology.
- Seen through a judge's eyes, there are three risks:
  1. "Best path" looks like the right answer, even though the top option changes with the assumptions.
  2. AI is optional and does nothing the rules don't already do.
  3. The screen is heavy, and some "What changed" explanations point to the wrong cause.
- A strength worth leading with: the game finds things in Vireon's data that the documents don't say outright (section 4B).

## 2. Findings to fix

| # | Finding | Where | Fix | Effort |
|---|---|---|---|---|
| 1 | Service renewals "rise" in Q3 from 76% to 80%, even though both Juniper Reach customers leave. The quarterly renewal event resets the meter (`set`), so earlier damage from agents disappears. | `vireon_scenario.py` (events `renewals_n`), `engine.js` `describeChanges` | Compute "What changed" from the state after the news, and show the reset in the news card. Add a cumulative "service value lost (€/yr)". | 1–2 h |
| 2 | In Q1, "What changed" and the domino chain show Team alignment −42 and Brno −50 as consequences of agent actions. Alignment −42 comes from the decision itself (`set`), and Brno's −42 from a data news item. "Biggest causes" mentions neither. | `engine.js` `describeChanges`, `buildChain`; `ui/domino.js` | Label the source of every change: decision, news, agent or knock-on effect. Include the decision and the news in "Biggest causes". | 1–2 h |
| 3 | Tripwires that were already broken before the game (margin 18% < 24.5%, renewals 84% < 90%) appear after round 1 as if the player caused them. | `engine.js` `checkAlerts` (`kind: 'already'`) | Show them in the opening briefing (4D). | 30 min |
| 4 | December decisions are played later. The data says the incentive plan changes only at the December review, and Brindlemoor renews on 4 December. In the game, the incentive plan can be rewritten in Q2 without delay, and the strongest path relies on exactly that. | `vireon_scenario.py` (`incentives`) | Add a round-1 card "SEA + rewrite the incentive plan in December". Give a later rewrite a one-quarter delay (`delay: 1`), which the card already promises ("one quarter of friction"). Run the tests and update the numbers in the README. | 1–2 h |
| 5 | Live AI agents see only this round's actions and the flags, not earlier rounds. Back-and-forth across rounds is the core of the challenge. | `agents.js` `agentContext` | Add `previousRounds`: the player's decisions and the agents' actions. Outside agents see only public moves, not internal ones by sales or employees. | 30–60 min |
| 6 | Risk: an agent that maximises its own mood easily picks the maximum harm on its lever, because the lever has no cost to the actor itself. | `server.py` (`SYSTEM`), lever ranges | Check saved runs. If it happens, the AI picks the lever and an intensity (small, medium, large), and the code computes the effect. | 15 min check |

## 3. Model sensitivity

The game's own engine, Rule-based, all 48 paths (3 × 4 × 4). The proposal as written (SEA → surcharge → hold course) scores **34**.

| Opening | Worst follow-up | Strongest follow-up | Strongest without a tariff deal | Strongest with alignment weight 0 |
|---|---|---|---|---|
| SEA | 28 | 52: incentive plan → Brno | 51 | 51: Brno → surcharge |
| US | 38 | 56: Brno → renewal discounts | 60 | 54: Brno → surcharge |
| Split | 27 | 57: incentive plan → Brno | 53 | 53: incentive plan → Brno |

- The spread within an alternative (27–57) is larger than the spread between alternatives (52–57). The conditions for execution matter more than the choice of market.
- The top option changes: with a tariff deal Split scores 57, without one US scores 60. In the game the deal is always announced in Q2, although the prediction market gives it 27–31%.
- Brno temp fitters are in the strongest path of every alternative in every variant: a no-regret move.
- Of the gap between the proposal (34) and the strongest path (57), 11 points come directly from the Team alignment meter and 10 from Brno. Both are drivers, not outcomes. Alignment's consequences also show up in the sales actions, so it is partly counted twice. With alignment weight 0, SEA's strongest path no longer rewrites the incentive plan.
- Conclusion: do not present the "Best path" as the answer. Do not reweight the model at the last minute either. Show the score breakdown and state the limits out loud.

Strongest follow-up for one opening, using the game's own functions:

```js
import { createGame, currentDecision, playRound, isOver, score } from './js/core/engine.js';
function bestFrom(scn, first) {
  let best = null;
  const dfs = (s, path) => {
    if (isOver(scn, s)) { const sc = score(scn, s.meters).total; if (!best || sc > best.score) best = { score: sc, path }; return; }
    for (const o of currentDecision(scn, s).options) if (path.length || o.id === first) dfs(playRound(scn, s, o.id).state, [...path, o.id]);
  };
  dfs(createGame(scn), []);
  return best;
}
// "No tariff deal": in a copy of the scenario, legislation.rules without the rule 'l_announce'.
```

## 4. Improvements

### Tonight

**A. Board summary: "Compare and strengthen" (step 6 of the challenge)**
- For each opening: as written, strongest follow-up, worst follow-up, and which cards strengthen it.
- No-regret moves: cards that appear in the strongest paths of all alternatives.
- "What changes the top option": run the search in two worlds. Add `initialFlags.world` and the condition `{flag: 'world', is: 'deal'}` to the `l_announce` rule. Run the search on two copies of the scenario.
- Rename "Best path the search found" to "Strongest path in this model".
- Where: `js/core/summary.js` (`searchPaths` + restricting the first move), `js/ui/summary.js` (new section).

**B. Tripwire audit (the core of Atenos)**
- The duty instrument's own band is "not holding" below 6%. The proposal's tripwire requires below 5%, and the deal returns the duty to exactly 5%, so the tripwire never fires.
- Lost on price: the band is "not holding" below 25%, the tripwire below 20%. The probability stays at 66% (threshold 70%).
- Brno's "Armed" status rests on a 35-day-old reading (cadence 31 days). Weekly data: 368 h/week, against a need of 462.
- Three load-bearing SEA assumptions have no owner.
- Show the instruments' three bands for the signals (holding, weakened, not holding), not only FIRED or QUIET. Suggest a better tripwire, e.g. "deal announced" or "duty ≤ 6%".
- Where: `build_facts.py` (bands as facts), `vireon_scenario.py` (`signals[].bands`), `ui/board.js` `renderEvent`, `ui/summary.js`.

**C. Export to a decision ledger in Atenos's schema**
- An "Export decision record" button: rows with the mock data's columns (`decisions.csv`, `assumptions.csv`, `instruments.csv`).
- Contents: the chosen decision, owner, impact and reversibility, expected outcome, the load-bearing assumptions (including new ones the game found, e.g. "the incentive plan supports the chosen market" and "Brno gives 462 h/week until March"), and the instruments with their bands and owners.
- AI can write the rationale and the expected outcome from the game history in one call.

**D. Fixes 1–3 and an opening briefing**
- A 60-second briefing before round 1: the situation in four points, the proposal, and the current decisions with the status of their tripwires (`decisions.csv`: `tripwire_status_2026_11_23`).

**E. AI memory and a demo run**
- Fix 5, then a new Live AI run of the proposal path and of the strongest path. Commit `game/cache/`.
- Update the README to match the `claude -p` implementation.
- Public link: GitHub Pages works in Rule-based and replay mode without a server, because `cache/` is read statically. Maritime only if there is time.

### Tomorrow morning

**F. Prediction before reveal (cognitive science)**
- Before the agents react: "Which agent will hurt you most?", "Will US margin rise or fall?" and a confidence of 50–100%. After the reveal, hit or miss; at the end, a Brier score.
- In leadership-team mode, everyone answers alone first, and then the spread is shown. This counters anchoring and groupthink, which Atenos names. The OTA book's toolkit has the same idea under the name Calibration Tracker.

**G. Ask an agent (the most visible AI value)**
- A question field on the agent's seat: "Tallgrass, what would stop you from cutting prices?" The agent answers in character, only from its own facts, in at most three sentences.
- A new `/api/ask` on the same `claude -p` pipeline. Answers are cached for the demo.

**H. In euros**
- Euro translations from the data in the board summary:
  - 1 percentage point of US separator margin ≈ €0.14M a year (net revenue €13.7M over the last 12 months).
  - 1 percentage point of US win rate ≈ 2.2 deals ≈ €0.39M of list value a year (217 closed deals, average €182k).
  - Service contracts of the four customers who asked for price protection: €0.54M a year. Renewal windows: €3.2M, €2.2M and €1.7M a year.

**I. A lighter screen**
- During the reactions, focus on one agent at a time, with the others dimmed.
- Meters in three groups: money, market, and capacity and people.
- A plain-language anchor for the index meters: alignment "5 of the 6 parts of the incentive plan pull away from SEA"; "mood" → "Their position".
- Board summary order: first "3 things before you commit" and the insights, then the tripwires and decision points, with the score and paths at the end.

**J. Quarter history (decided 28 Nov)**
- The quarters in the top bar (`#turns`) and the "Rounds so far" rows at the bottom are buttons (`<button>`). A click, Enter or Space opens a played quarter. Both work the same way.
- View mode shows the selected quarter:
  - the meters at the end of the quarter and the change from the previous quarter
  - the decision made, the agents' reactions, the domino chain, the news and the alerts
- The states are distinct: the current quarter is filled, the viewed quarter is outlined, and unplayed quarters are grey and cannot be clicked.
- Next to the quarters, a message "Viewing Q2 · Back to now", where the back link is clickable. Clicking the current quarter or pressing Esc also returns.
- While viewing, the decision cards are locked, and the meter header reads "End of Q2 2027".
- For screen readers: `aria-pressed` on the viewed quarter, `aria-current` on the current one.
- No new data is needed: each round's `record` (`G.s.history`) already contains `metersStart`, `metersEnd`, `actions`, `agentScores`, `chain`, `situation`, `events`, `alerts` and `signals`.
- Where: `ui/board.js`:
  - `renderTurns`: buttons and the three states (`turnpill` `active`/`done`)
  - `addTimeline`: rows into buttons
  - a new `viewRound(r)`: draws the view from the saved record (`snap`, `renderDomino`, `renderSituation`, `renderEvent`, `showAction`, `setMood`)
  - the message in the `#turnSub` field
- Effort: about 2 h.

### Not now

- Maritime B, splitting the competitors into three agents, a real-time multi-user mode, AI-generated scenarios from free text, reweighting the model.
- Decided 28 Nov: the ⓘ symbol is not changed to ?, because the ? in the top bar is already the glossary. A fourth round is not added, because the organisers' data covers service renewals from December to September.

## 5. Work split (proposal)

| Who | Evening | Morning |
|---|---|---|
| Cognitive science | Texts for the briefing and the board summary (D, I), pitch outline | Questions and feedback for F, demo rehearsal, write-up |
| CS 1 | A | H, J |
| CS 2 | B, C | G |
| CS 3 | Fixes 1–3, E | UI for F, I |

## 6. Pitch (3 min)

1. Problem (20 s): the leadership team is about to approve the SEA proposal with €6M.
2. Demo (90 s, saved AI run): the decision, the agents' reactions and the domino chain. One live question to an agent.
3. What the rehearsal revealed (40 s): 5 of the 6 parts of the incentive plan pull away from SEA, Brno is "Armed" on an old reading, the tripwires don't fire even when the tariff ends, and three assumptions have no owner.
4. Outcome (30 s): a strengthened decision (SEA + rewriting the incentive plan in December + Brno temp fitters), tripwires that actually fire, and an export to the decision ledger.
- State the limits out loud: this is not a forecast, the effect sizes are documented model assumptions, and the AI proposes while the code sets the limits.

## 7. Likely questions

- **Where do the numbers come from?** ⓘ and Facts: 193 facts from the CSV files, with the model constants listed under `rules`.
- **What does the AI do that the rules don't?** It speaks in character from its own facts, answers questions, writes the decision record and reacts to situations that have no rule (within the lever limits).
- **Why 34/100?** Show the score breakdown. The better question is which conditions take 34 to 58: the same market, with 2027 pay rewritten in December, the surcharge and the Brno temps.
- **Why only three quarters?** We play from December to September, because the organisers' data covers service renewals for this period and all four customers who asked for price protection renew within it.
- **How does a leadership team use this?** A 60-minute meeting: the briefing; three rounds of prediction → decision → reveal → discussion; the board summary; and the export to the decision ledger.
