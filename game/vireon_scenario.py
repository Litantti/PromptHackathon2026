"""Turn the Vireon facts (built from vireon-data/*.csv) into a generic game scenario.

Called by build_facts.py. Every number in the scenario is either a fact value or computed here from
facts with the game rules in RULES below (documented, and shipped inside the scenario as "rules").
The generic engine (js/core/engine.js) then only adds, sets and compares numbers.
"""
from datetime import date

# Game rules: modelling choices, not data. Shipped in the scenario so the UI can show them.
RULES = {
    "SURCHARGE_FROM": ("us.pump_surcharge_pct", "Separator surcharge = the surcharge already on the US pump list"),
    "PARTNER_DUTIABLE_SHARE": (0.5, "With a US partner doing final assembly, only EU modules (half of list value) pay duty"),
    "PARTNER_FEE_SHARE": (0.03, "US partner assembly fee, share of list value"),
    "PARTNER_SETUP_EURM": (0.5, "One-off partner set-up, EUR M, paid from the growth budget"),
    "PARTNER_BRNO_SHARE": (0.5, "Brno keeps half the US hours (modules); shown as equivalent extra capacity"),
    "TEMP_FITTERS": (2, "Temp fitters hired by the Brno fix"),
    "ONBOARD_WEEKS": (4, "Weeks before a temp fitter is productive"),
    "FIX_OVERTIME_H": (30, "Overtime hours a week in the quarter the Brno fix is played"),
    "BRNO_FIX_COST_EURM": (0.25, "Temp fitters + overtime, EUR M per quarter, from the growth budget"),
    "WEEKS_PER_QUARTER": (13, "Weeks in a quarter"),
    "RENEWAL_DISCOUNT_PCT": (10, "Discount on every renewal due when discounts are offered; paid from the growth budget"),
    "HR_RENEG_COMMISSION_PTS": (1, "Harbor Ridge's price for moving the rebate off the growth budget (waived if the US gets budget)"),
    "HR_DEMAND_COMMISSION_PTS": (2, "Turn-3 event: Harbor Ridge asks for more commission if the US gets no budget"),
    "TALLGRASS_CUT_PCT": (3, "Turn-3 event: Vireon matches a US list-price cut"),
    "DEAL_PROB_ANNOUNCED": (62, "Prediction market after the deal is announced (ratification pending)"),
    "DEAL_PROB_Q3": (66, "Prediction market at end of Q3 (still pending)"),
    "DEAL_EFFECTIVE": ("2027-08-01", "Duty returns to the pre-November separator rate from this date"),
    "SALES_PIVOT_PENALTY": (15, "Alignment lost when sales chases the reopening US while pay still points there"),
    "ALIGN_AMBER": (60, "Team alignment amber line"),
    "ALIGN_RED": (40, "Team alignment red line"),
}
R = {k: v[0] for k, v in RULES.items()}


def build(facts):
    F = {x["id"]: x["value"] for x in facts}
    fx = {x["id"]: x for x in facts}

    def eur(v):
        return "EUR {:,.0f}".format(v)

    def nice_date(s):
        y, m, d = (int(p) for p in s.split("-"))
        return date(y, m, d).strftime("%-d %b %Y")

    # ---------------------------------------------------------------- margin model (from the 11 open orders)
    k = F["orders.cogs_ratio"]
    c0 = F["co.hr_commission_pct"] / 100
    sur = F[R["SURCHARGE_FROM"]] / 100
    pp_share = F["orders.pp_share"]
    d15, d5 = F["tariff.sep_current"], F["tariff.sep_previous"]
    d_q3 = (d15 + 2 * d5) / 3  # deal from 1 Aug: July at 15%, Aug + Sep at 5%

    def margin(duty, share=0.0, partner=False, comm=c0, cut=0.0):
        net = (1 - comm) * (1 + sur * share - cut)
        dutiable = R["PARTNER_DUTIABLE_SHARE"] if partner else 1
        fee = R["PARTNER_FEE_SHARE"] if partner else 0
        return (net - k - duty / 100 * dutiable - fee) / net * 100

    r2 = lambda v: round(v, 2)
    SHARES = {"hold": 0.0, "pp": 1 - pp_share, "all": 1.0}
    m15 = margin(d15)
    sur_all = r2(margin(d15, 1) - m15)
    sur_pp = r2(margin(d15, 1 - pp_share) - m15)
    pp_under_sur = r2(margin(d15, 1 - pp_share) - margin(d15, 1))

    # ---------------------------------------------------------------- alignment (incentive plan components)
    comps = [  # (fact, scores by budget, rewritable)
        ("inc.sales_bonus", {"sea": -1, "split": 0, "us": 1}, True),
        ("inc.us_entry_bonus", {"sea": -1, "split": 0, "us": 1}, True),
        ("inc.accelerator", {"sea": -1, "split": 0, "us": 1}, True),
        ("inc.sea_quotas", {"sea": 0, "split": 0, "us": 0}, True),
        ("inc.sea_new_hires", {"sea": -1, "split": -1, "us": 0}, True),
        ("inc.lti", {"sea": -1, "split": 0, "us": 1}, False),  # needs the board
    ]

    def align(budget, rewritten):
        sc = [1 if (rewritten and rw) else s[budget] for _, s, rw in comps]
        return int(round(50 + 50 * sum(sc) / len(sc) + 1e-9))

    # ---------------------------------------------------------------- Brno
    hpf = F["brno.hours_per_fitter"]
    wq = R["WEEKS_PER_QUARTER"]
    temps_fresh = R["TEMP_FITTERS"] * hpf * (wq - R["ONBOARD_WEEKS"]) / wq
    temps_full = R["TEMP_FITTERS"] * hpf
    fix_now = r2(temps_fresh + R["FIX_OVERTIME_H"])
    steady = F["brno.plan_fitters_us"] * hpf - F["brno.plan_absence"]
    actual = F["brno.latest_actual_hours"]
    partner_equiv = F["brno.threshold"] * R["PARTNER_BRNO_SHARE"]
    rows = sorted(fx["orders.count"]["rows"], key=lambda o: o["ship"], reverse=True)

    def slips(cap):
        short = max(0, F["brno.hours_needed_total"] - cap * F["brno.weeks_to_last_ship"])
        out, cov = [], 0
        for o in rows:
            if cov >= short:
                break
            out.append(o)
            cov += o["hours"]
        return out, short

    slip_nofix, _ = slips(actual)
    slip_fix, _ = slips(actual + fix_now)

    def slip_text(sl):
        return "%d order%s (%s list) ship late: %s." % (len(sl), "s" if len(sl) != 1 else "", eur(sum(o["value"] for o in sl)),
                                                       ", ".join("%s %s" % (o["order_id"], o["customer"]) for o in sl))

    # ---------------------------------------------------------------- renewals per turn
    rate_list, rate_disc = F["ren.discount_lapse_rate"], F["ren.pre_tariff_lapse_rate"]
    ren = {}
    for t in (1, 2, 3):
        N = F["ren.window%d_due" % t]
        V = F["ren.window%d_value" % t]
        pp_due = [x for x in F["ren.window%d_pp" % t].split(",") if x]
        neg = [x for x in F["ren.window%d_negotiating" % t].split(",") if x]
        pool = N - len(pp_due) - len(neg)
        lap_l = int(round(pool * rate_list)) + len(neg)
        lap_d = int(round(pool * rate_disc))
        ren[t] = dict(N=N, V=V, pp=pp_due, set_list=r2((N - lap_l) / N * 100), set_disc=r2((N - lap_d) / N * 100),
                      lap_l=lap_l, lap_d=lap_d, pp_delta=r2(-len(pp_due) / N * 100),
                      cost=r2(V * R["RENEWAL_DISCOUNT_PCT"] / 100 / 1e6))
    ppname = lambda cid: fx["pp." + cid]["label"]
    ppval = lambda cid: fx["pp." + cid]["service_value"]

    # ---------------------------------------------------------------- lost-on-price trailing 12 months at end of Q3
    series = [(m, lost, price) for m, lost, price in fx["lop.monthly_lost_avg"]["series"]]
    per = int(round(F["lop.monthly_lost_avg"]))
    months = ["2026-11", "2026-12"] + ["2027-%02d" % i for i in range(1, 10)]
    for mo in months:
        share = F["lop.pre_tariff_share"] if mo >= R["DEAL_EFFECTIVE"][:7] else F["lop.t12_latest"]
        series.append((mo, per, int(round(per * share / 100))))
    last = series[-12:]
    lop_q3 = round(sum(x[2] for x in last) / sum(x[1] for x in last) * 100, 1)

    # ---------------------------------------------------------------- conditions
    C = {
        "hold": {"flag": "pricing", "is": "hold"},
        "sur": {"flag": "pricing", "is": "surcharge"},
        "sur_pp": {"all": [{"flag": "pricing", "is": "surcharge"}, {"flag": "pp"}]},
        "sur_all": {"all": [{"flag": "pricing", "is": "surcharge"}, {"not": {"flag": "pp"}}]},
        "partner_live": {"all": [{"played": "us_assembly"}, {"not": {"playedNow": "us_assembly"}}]},
        "pp_angry": {"all": [{"played": "us_surcharge"}, {"notPlayed": "pp_grant"}, {"not": {"flag": "renewals", "is": "discount"}}]},
    }
    def T(n): return {"turn": n}
    def ALL(*xs): return {"all": list(xs)}
    def NOT(x): return {"not": x}

    owner = lambda pid: "%s (%s)" % (fx["person." + pid]["label"], fx["person." + pid]["value"].split(",")[0])

    # ---------------------------------------------------------------- scenario
    sc = {
        "schemaVersion": 1,
        "id": "vireon",
        "preset": True,
        "company": {
            "name": "Vireon",
            "industry": "Industrial pumping, dosing equipment and separators",
            "size": "%s; %s employees" % (F["co.revenue"], "{:,}".format(2120)),
            "markets": ["Finland", "Czechia", "Singapore", "United States", "7 European sales offices"],
            "description": "Makes dosing pumps and separators for water utilities and food processors. Strategy: grow internationally.",
        },
        "decision": {
            "question": "Where should the EUR %gM 2027 spearhead budget go?" % F["budget.total"],
            "move": "Make Southeast Asia the 2027 spearhead market (sales director's proposal)",
            "context": "The US tariff response (hold prices, surcharge, or US final assembly) is still open.",
            "alternatives": [
                {"id": "sea", "name": "Southeast Asia", "summary": "The proposal: all EUR %gM to SEA." % F["budget.total"], "moveId": "budget_sea"},
                {"id": "us", "name": "United States", "summary": "Back the bigger market despite the tariff.", "moveId": "budget_us"},
                {"id": "split", "name": "Split 3M / 3M", "summary": "Half each; tests 'one market grows faster'.", "moveId": "budget_split"},
            ],
            "horizon": "Q1–Q3 2027",
            "turns": 3,
            "turnLabels": ["Q1 2027", "Q2 2027", "Q3 2027"],
            "turnNotes": ["Decisions in Dec 2026; covers Dec 2026 – Mar 2027", "Apr – Jun 2027", "Jul – Sep 2027"],
            "movesPerTurn": 2,
            "chooseInTurn": 1,
        },
        "settings": {"genericReactions": False},
        "initialFlags": {"pricing": "hold", "renewals": "list"},
        "rules": [{"id": k, "value": v[0], "note": v[1]} for k, v in RULES.items()],
    }

    sc["meters"] = [
        {"id": "margin", "name": "US margin", "icon": "percent", "role": "finance", "unit": "%", "decimals": 1,
         "start": F["orders.margin_15"], "min": 0, "max": 40, "red": F["orders.margin_15"], "amber": F["orders.margin_10"], "good": F["orders.margin_5"],
         "higherIsBetter": True,
         "explanation": "Margin on US separator shipments this quarter.",
         "why": "The US tariff decides whether the US is worth the spearhead money; margin is where it shows first.",
         "formula": "(net − cost of goods − duty) ÷ net; net = list × (1 − %g%% commission) × (1 + surcharge). Reproduces %g%% at 5%% duty and %g%% at 15%%." % (F["co.hr_commission_pct"], F["orders.margin_5"], F["orders.margin_15"]),
         "facts": ["orders.margin_5", "orders.margin_10", "orders.margin_15", "orders.cogs_ratio"]},
        {"id": "renewals", "name": "Service renewals", "icon": "heart", "role": "customer", "unit": "%", "decimals": 0,
         "start": F["ren.latest_rate"], "min": 50, "max": 100, "red": F["ren.red_line"], "amber": F["ren.threshold"], "good": F["ren.best_recent"],
         "higherIsBetter": True,
         "explanation": "Share of US service contracts due this quarter that renew.",
         "why": "Service is the recurring US revenue the price decisions put at risk.",
         "formula": "Renewed ÷ due in the quarter. Lapses = round(contracts × lapse rate) + named cases; rate %.1f%% at list price, %.1f%% with discounts." % (rate_list * 100, rate_disc * 100),
         "facts": ["ren.latest_rate", "ren.threshold", "ren.discount_lapse_rate", "ren.pre_tariff_lapse_rate"]},
        {"id": "brno", "name": "Brno capacity", "icon": "gear", "role": "operations", "unit": "h/wk", "decimals": 0,
         "start": F["brno.recorded_reading"], "min": 200, "max": 520, "red": F["brno.red_line"], "amber": F["brno.threshold"], "good": F["brno.full_staffed_hours"],
         "higherIsBetter": True,
         "explanation": "Assembly hours a week Brno gives to US orders. Starts at the decision record's 410.",
         "why": "The open US orders need %d h/week to ship on time; late orders go to Tallgrass." % F["brno.required_per_week"],
         "formula": "Fitters on US orders × %g h − absence (+ temps, + overtime). Q1 uses the latest actual week." % hpf,
         "facts": ["brno.recorded_reading", "brno.latest_actual_hours", "brno.required_per_week", "brno.hours_per_fitter"]},
        {"id": "budget", "name": "Growth budget", "icon": "wallet", "role": "cash", "unit": "EUR M", "decimals": 2,
         "start": F["budget.total"], "min": 0, "max": F["budget.total"], "red": F["budget.total"] - F["budget.two_smallest_lines"],
         "amber": F["budget.total"] - F["budget.smallest_line"], "good": F["budget.total"], "higherIsBetter": True,
         "explanation": "EUR M of the spearhead budget still free after unplanned draws.",
         "why": "Unbudgeted fixes come out of the same pot as the spearhead plan.",
         "formula": "%g − draws (Brno fix, partner set-up, renewal discounts). Amber when the smallest plan line (%g) is gone; red when the two smallest (%g) are." % (F["budget.total"], F["budget.smallest_line"], F["budget.two_smallest_lines"]),
         "facts": ["budget.total", "budget.smallest_line", "budget.two_smallest_lines"]},
        {"id": "alignment", "name": "Team alignment", "icon": "people", "role": "people", "unit": "/100", "decimals": 0,
         "start": 50, "min": 0, "max": 100, "red": R["ALIGN_RED"], "amber": R["ALIGN_AMBER"], "good": 100, "higherIsBetter": True,
         "explanation": "How well the 2027 incentive plan pays people for the chosen strategy. 50 until the budget is chosen.",
         "why": "People follow their pay. A plan nobody is paid to execute stalls.",
         "formula": "round(50 + 50 × average component score) over 6 incentive-plan rows (+1 pays for it, 0 neutral, −1 pulls elsewhere). SEA %d, split %d, US %d; after a rewrite %d / %d / %d." % (
             align("sea", False), align("split", False), align("us", False), align("sea", True), align("split", True), align("us", True)),
         "facts": ["inc.sales_bonus", "inc.accelerator", "inc.sea_new_hires", "inc.lti", "inc.review"]},
    ]
    sc["signals"] = [
        {"id": "duty", "name": "US duty rate on EU pumps", "unit": "%", "decimals": 1, "start": F["duty.latest"], "explanation": "Effective US duty rate on EU dosing-pump imports (USITC, monthly).", "facts": ["duty.latest", "duty.threshold"]},
        {"id": "prob", "name": "Tariff-end probability", "unit": "%", "decimals": 0, "start": F["prob.latest"], "explanation": "Prediction market: US tariffs on EU goods end within 12 months.", "facts": ["prob.latest", "prob.threshold"]},
        {"id": "lop", "name": "Lost on price (12 mo)", "unit": "%", "decimals": 1, "start": F["lop.t12_latest"], "explanation": "Share of lost US deals with price as the reason, trailing 12 months.", "facts": ["lop.t12_latest", "lop.month_latest", "lop.threshold"]},
    ]

    # ---------------------------------------------------------------- moves
    def budget_move(alt, mid, name, summary, desc, cost, facts_):
        return {"id": mid, "name": name, "category": "decision", "icon": "flag", "alternative": alt, "turns": [1],
                "cost": cost, "summary": summary, "description": desc, "facts": facts_,
                "effects": [
                    {"meter": "alignment", "set": align(alt, False), "when": NOT({"playedNow": "incentives"}), "actor": "sales_director", "label": "Incentive plan vs this budget"},
                    {"meter": "alignment", "set": align(alt, True), "when": {"playedNow": "incentives"}, "actor": "sales_director", "label": "Rewritten plan vs this budget"},
                ]}

    tb = F["budget.total"]
    sc["moves"] = [
        budget_move("sea", "budget_sea", "SEA spearhead (EUR %gM)" % tb, "Fund the sales director's Southeast Asia plan.",
                    "Sales expansion in Singapore, Jakarta and Ho Chi Minh City; distributors; fairs; application engineering. Southeast Asia grows %g%% a year." % F["mkt.sea_growth_pct"],
                    "EUR %gM to Southeast Asia" % tb, ["budget.line1", "budget.line2", "mkt.sea_growth_pct", "mkt.sea_abs_growth"]),
        budget_move("us", "budget_us", "US spearhead (EUR %gM)" % tb, "Back the market that adds %gx more euros a year." % F["mkt.abs_growth_ratio"],
                    "The US dosing-pump market adds EUR %.1fM a year vs %.1fM in Southeast Asia, but a %g%% tariff applies." % (F["mkt.us_abs_growth"], F["mkt.sea_abs_growth"], d15),
                    "EUR %gM to the US" % tb, ["mkt.abs_growth_ratio", "mkt.us_share_trend", "tariff.sep_current"]),
        budget_move("split", "budget_split", "Split %gM / %gM" % (tb / 2, tb / 2), "Half to each market.",
                    "Tests the proposal's third assumption: one market grows revenue faster than two.", "EUR %gM each" % (tb / 2), ["asm.one-market-focus"]),
        {"id": "us_hold", "name": "Hold US list prices", "category": "pricing", "icon": "lock", "excludes": ["us_surcharge"], "sets": {"pricing": "hold"},
         "cost": "Margin absorbs the duty", "summary": "Keep list price; absorb the %g%% duty." % d15,
         "description": "The July 2026 decision. At %g%% duty the separator margin is %g%%." % (d15, F["orders.margin_15"]),
         "facts": ["dec.hold-us-prices", "orders.margin_15"],
         "effects": [{"meter": "margin", "delta": -sur_all, "when": C["sur_all"], "actor": "harbor_ridge", "label": "Surcharge removed"},
                     {"meter": "margin", "delta": -sur_pp, "when": C["sur_pp"], "actor": "harbor_ridge", "label": "Surcharge removed"}]},
        {"id": "us_surcharge", "name": "Add tariff surcharge", "category": "pricing", "icon": "tag", "excludes": ["us_hold"], "sets": {"pricing": "surcharge"},
         "cost": "%g%% on separator invoices" % F[R["SURCHARGE_FROM"]], "summary": "Pass the tariff on with a %g%% surcharge." % F[R["SURCHARGE_FROM"]],
         "description": "Same surcharge the pump list already carries. Restores margin; %d customers asked for price protection." % F["orders.pp_count"],
         "facts": ["us.pump_surcharge_pct", "orders.pp_count", "evt.pp_request"],
         "effects": [{"meter": "margin", "delta": sur_all, "when": ALL(NOT(C["sur"]), NOT({"flag": "pp"})), "actor": "harbor_ridge", "label": "Surcharge on all separator invoices"},
                     {"meter": "margin", "delta": sur_pp, "when": ALL(NOT(C["sur"]), {"flag": "pp"}), "actor": "harbor_ridge", "label": "Surcharge except the protected four"}]},
        {"id": "pp_grant", "name": "Grant price protection to the %d" % F["orders.pp_count"], "category": "service", "icon": "shield", "once": True, "sets": {"pp": True},
         "cost": "No surcharge on EUR %.2fM of orders" % (F["orders.pp_value"] / 1e6), "summary": "The %d who asked keep list price." % F["orders.pp_count"],
         "description": "The four customers who asked keep list price even if others pay a surcharge. Their service renewals come up in Dec, Jun and Sep.",
         "facts": ["orders.pp_value", "pp.service_value_total"],
         "effects": [{"meter": "margin", "delta": pp_under_sur, "when": C["sur"], "actor": "pp_customers", "label": "Surcharge waived for the four"}]},
        {"id": "brno_fix", "name": "Brno overtime + temp fitters", "category": "operations", "icon": "wrench",
         "cost": "EUR %gM a quarter" % R["BRNO_FIX_COST_EURM"], "summary": "%d temp fitters + %d h/week overtime." % (R["TEMP_FITTERS"], R["FIX_OVERTIME_H"]),
         "description": "%d temp fitters (productive after %d weeks) and %d h/week overtime this quarter. Paid from the growth budget." % (R["TEMP_FITTERS"], R["ONBOARD_WEEKS"], R["FIX_OVERTIME_H"]),
         "facts": ["brno.hours_per_fitter", "brno.max_overtime", "brno.required_per_week"],
         "effects": [
             {"meter": "brno", "delta": fix_now, "when": NOT({"playedBefore": "brno_fix"}), "actor": "coo_brno", "label": "Temps (part quarter) + overtime"},
             {"meter": "brno", "delta": R["FIX_OVERTIME_H"], "when": {"playedBefore": "brno_fix"}, "actor": "coo_brno", "label": "Overtime this quarter"},
             {"meter": "brno", "delta": r2(temps_full - temps_fresh - R["FIX_OVERTIME_H"]), "delay": 1, "when": {"turnAtLeast": 3}, "actor": "coo_brno", "label": "Temps fully productive; overtime ends"},
             {"meter": "budget", "delta": -R["BRNO_FIX_COST_EURM"], "when": NOT({"playedBefore": "brno_fix"}), "actor": "cfo", "label": "Brno fix from the growth budget"}],
         "ongoing": [{"meter": "budget", "delta": -R["BRNO_FIX_COST_EURM"], "actor": "cfo", "label": "Temp fitters kept on"}]},
        {"id": "us_assembly", "name": "Bring US final assembly forward", "category": "operations", "icon": "factory", "once": True,
         "cost": "EUR %gM set-up + %g%% fee" % (R["PARTNER_SETUP_EURM"], R["PARTNER_FEE_SHARE"] * 100), "summary": "US partner assembles from next quarter.",
         "description": "Live next quarter. Only EU modules (%g%% of value) pay duty; Brno keeps half the US hours." % (R["PARTNER_DUTIABLE_SHARE"] * 100),
         "facts": ["tariff.sep_current", "brno.threshold"],
         "effects": [{"meter": "budget", "delta": -R["PARTNER_SETUP_EURM"], "actor": "cfo", "label": "Partner set-up"}]
                    + [{"meter": "margin", "delta": r2(margin(d15, sh, True) - margin(d15, sh)), "delay": 1, "when": cond, "actor": "coo_brno", "label": "Partner assembly live: less duty, partner fee"}
                       for sh, cond in ((0.0, C["hold"]), (1 - pp_share, C["sur_pp"]), (1.0, C["sur_all"]))]
                    + [{"meter": "brno", "delta": partner_equiv, "delay": 1, "actor": "coo_brno", "label": "Brno only builds modules (equivalent hours freed)"}]},
        {"id": "ren_discount", "name": "Offer renewal discounts", "category": "service", "icon": "percent", "excludes": ["ren_list"], "sets": {"renewals": "discount"},
         "cost": "%d%% off renewals due" % R["RENEWAL_DISCOUNT_PCT"], "summary": "Trade margin for retention.",
         "description": "The alternative the June decision rejected. Cost comes from the growth budget.", "facts": ["dec.renew-service-contracts", "ren.pre_tariff_lapse_rate"], "effects": []},
        {"id": "ren_list", "name": "Hold list price on renewals", "category": "service", "icon": "lock", "excludes": ["ren_discount"], "sets": {"renewals": "list"},
         "cost": "No discount", "summary": "Keep the June decision.", "description": "Q3 renewals were %g%% against a 90%% tripwire." % F["ren.latest_rate"],
         "facts": ["ren.latest_rate", "dec.renew-service-contracts"], "effects": []},
        {"id": "incentives", "name": "Rewrite the 2027 incentive plan", "category": "people", "icon": "pen", "turns": [1], "once": True,
         "cost": "Only in the December review", "summary": "Point pay at the chosen spearhead.",
         "description": "Bonus, accelerator, quotas and new-hire commission follow the chosen market. The executive LTI needs the board.",
         "facts": ["inc.review", "inc.sales_bonus", "inc.lti"], "effects": []},
        {"id": "hr_reneg", "name": "Renegotiate Harbor Ridge rebate", "category": "partner", "icon": "handshake", "once": True, "sets": {"hrReneg": True},
         "cost": "+%d pt commission unless the US gets budget" % R["HR_RENEG_COMMISSION_PTS"], "summary": "Move the %g%% rebate off the growth budget." % F["hr.rebate_pct"],
         "description": "The distributor rebate is paid from the international growth budget. Harbor Ridge wants something back.",
         "facts": ["inc.hr_rebate", "hr.rebate_pct", "co.hr_commission_pct"],
         "effects": [{"meter": "margin", "delta": r2(margin(d15, 0, comm=c0 + R["HR_RENEG_COMMISSION_PTS"] / 100) - m15), "when": {"alternative": "sea"}, "actor": "harbor_ridge", "label": "+%d pt commission" % R["HR_RENEG_COMMISSION_PTS"]}]},
    ]
    sc["proposedPath"] = [["budget_sea", "us_surcharge", "ren_list"], [], []]

    # ---------------------------------------------------------------- actors and their reaction rules
    def rule(when, quote, detail, facts_, effects=None):
        return {"when": when, "quote": quote, "detail": detail, "facts": facts_, "effects": effects or []}

    deal_rules = []
    for pname, sh, pc in (("hold", 0.0, C["hold"]), ("pp", 1 - pp_share, C["sur_pp"]), ("all", 1.0, C["sur_all"])):
        for live in (True, False):
            cond = ALL(T(3), pc, C["partner_live"] if live else NOT(C["partner_live"]))
            delta = r2(margin(d_q3, sh, live) - margin(d15, sh, live))
            deal_rules.append(rule(cond, "Deal live %s: duty back to %g%%." % (nice_date(R["DEAL_EFFECTIVE"]), d5),
                                   "Duty returns to %g%% from %s (July still at %g%%). Indicators at end of Q3: duty %.1f%% (tripwire: below %g%%), probability %d%% (above %g%%), lost on price %.1f%% (below %g%%). None of the proposal's tripwires fires." % (
                                       d5, nice_date(R["DEAL_EFFECTIVE"]), d15, d5, F["duty.threshold"], R["DEAL_PROB_Q3"], F["prob.threshold"], lop_q3, F["lop.threshold"]),
                                   ["tariff.sep_previous", "duty.threshold", "prob.threshold", "lop.threshold"],
                                   [{"meter": "margin", "delta": delta, "label": "Duty falls from 1 August"},
                                    {"signal": "duty", "set": d5}, {"signal": "prob", "set": R["DEAL_PROB_Q3"]}, {"signal": "lop", "set": lop_q3}]))

    pp_rules = []
    for t in (1, 2, 3):
        rr = ren[t]
        names = " and ".join(ppname(c) for c in rr["pp"])
        val = sum(ppval(c) for c in rr["pp"])
        pp_rules.append(rule(ALL(T(t), C["pp_angry"]), "We asked for protection. We'll go elsewhere.",
                             "%s let their service contracts lapse (%s a year). They had asked for price protection; the surcharge landed anyway." % (names, eur(val)),
                             ["pp." + c for c in rr["pp"]] + ["evt.pp_request"], [{"meter": "renewals", "delta": rr["pp_delta"], "label": "%s lapse" % names}]))
    life_rules = []
    for t in (1, 2, 3):
        rr = ren[t]
        life_rules.append(rule(ALL(T(t), {"flag": "renewals", "is": "discount"}), "A %d%% discount keeps them." % R["RENEWAL_DISCOUNT_PCT"],
                               "%d of %d contracts renew with the discount. It costs EUR %.2fM, the alternative the June decision rejected." % (rr["N"] - rr["lap_d"], rr["N"], rr["cost"]),
                               ["ren.pre_tariff_lapse_rate", "dec.renew-service-contracts"],
                               [{"meter": "renewals", "set": rr["set_disc"], "label": "This quarter's renewals"}, {"meter": "budget", "delta": -rr["cost"], "label": "Discount cost"}]))
        life_rules.append(rule(T(t), "List price: those who ask for a discount walk.",
                               "%d of %d contracts due lapse at list price (%s of %s asked for a discount and lapsed last quarter)." % (rr["lap_l"], rr["N"], *fx["ren.discount_lapse_rate"]["note"].rstrip(".").split(" of ")),
                               ["ren.discount_lapse_rate", "ren.latest_rate", "ren.q4_status"], [{"meter": "renewals", "set": rr["set_list"], "label": "This quarter's renewals"}]))

    sc["actors"] = [
        {"id": "us_trade", "name": "US trade policy", "type": "regulator", "side": "outside", "goal": "Use tariffs as leverage in US–EU talks",
         "cares": "Trade balance, domestic manufacturing", "levers": ["Tariff rates", "Trade deals"],
         "reactions": [rule(T(1), "%g%% tariff stays. Market sees %d%% chance it ends." % (d15, F["prob.latest"]),
                            "No change this quarter. The proposal's tripwires (duty below %g%%, probability above %g%%) stay quiet." % (F["duty.threshold"], F["prob.threshold"]),
                            ["tariff.sep_current", "prob.latest", "duty.latest"]),
                       rule(T(2), "Still %g%%. Talks, nothing signed." % d15, "Duty unchanged; the prediction market is flat.", ["tariff.sep_current", "prob.latest"])] + deal_rules},
        {"id": "harbor_ridge", "name": "Harbor Ridge", "type": "partner", "side": "outside", "goal": "Grow US volume and its commission",
         "cares": "Commission on list value, its %g%% growth rebate, customer relationships" % F["hr.rebate_pct"], "levers": ["Which products it pushes", "Terms", "Carrying a competitor's line"],
         "reactions": [
             rule(ALL({"playedNow": "hr_reneg"}, {"alternative": "sea"}), "Moving the rebate costs you +%d pt commission." % R["HR_RENEG_COMMISSION_PTS"], "You are not investing in our market this year, so we want something back.", ["inc.hr_rebate", "co.hr_commission_pct"]),
             rule({"playedNow": "hr_reneg"}, "Budget behind the US? Then the rebate moves free.", "The rebate can sit in the US plan instead of the growth budget.", ["inc.hr_rebate"]),
             rule(ALL({"playedNow": "us_surcharge"}, NOT({"flag": "pp"})), "Surcharge on every invoice. %d already asked for protection." % F["orders.pp_count"], "We take the customer calls. %d of the %d open-order customers asked for price protection." % (F["orders.pp_count"], F["orders.count"]), ["us.pump_surcharge_pct", "orders.pp_count", "evt.pp_request"]),
             rule({"playedNow": "us_surcharge"}, "Surcharge on the rest, list price for the four. Sellable.", "The surcharge applies only to customers who did not ask for protection.", ["orders.pp_share", "orders.pp_value"]),
             rule(ALL(T(1), {"alternative": "sea"}), "Growth money goes to Asia; our rebate comes from it.", "Harbor Ridge keeps selling at list. Its %g%% growth rebate is paid from the international growth budget." % F["hr.rebate_pct"], ["inc.hr_rebate", "hr.latest_q_growth"]),
             rule(T(1), "Holding list keeps deals alive. The margin hit is yours.", "Its %g%% commission is on list value, so holding prices costs Harbor Ridge nothing." % F["co.hr_commission_pct"], ["co.hr_commission_pct", "orders.margin_15"]),
         ]},
        {"id": "pp_customers", "name": "The %d price-protection customers" % F["orders.pp_count"], "type": "customer", "side": "outside",
         "goal": "Keep the price they ordered at", "cares": "Price on open orders, service contracts", "levers": ["Renewing or lapsing service contracts"],
         "reactions": pp_rules + [
             rule({"playedNow": "pp_grant"}, "Thank you. We'll remember at renewal.", "Their renewals: %s." % "; ".join("%s %s" % (ppname(c), nice_date(F["pp." + c])) for c in ("C0006", "C0017", "C0045", "C0059")), ["orders.pp_value", "pp.service_value_total"]),
             rule(ALL(T(1), C["hold"]), "List price held. We'd like it in writing.", "Orders proceed. December renewals: %s (%s a year together)." % (" and ".join(ppname(c) for c in ren[1]["pp"]), eur(F["pp.december_value"])), ["pp.C0006", "pp.C0017", "pp.december_value"]),
             rule(T(2), "Our contract renews this quarter.", "%s renews on %s." % (ppname("C0045"), nice_date(F["pp.C0045"])), ["pp.C0045"]),
             rule(T(3), "Our contract renews this quarter.", "%s renews on %s." % (ppname("C0059"), nice_date(F["pp.C0059"])), ["pp.C0059"]),
         ]},
        {"id": "us_competitors", "name": "Tallgrass & Keelson", "type": "competitor", "side": "outside", "goal": "Take US share while Vireon is expensive",
         "cares": "Price gap, lead times", "levers": ["Local production", "Price", "Lead time"],
         "reactions": [
             rule(ALL(T(2), {"flag": "slipped"}), "Tallgrass: %s weeks, built in the US." % fx["evt.tallgrass_8wk"]["label"].split("-week")[0].split()[-1], "Late Vireon separators give Tallgrass an opening. %d US deals were lost on lead time since its 8-week offer." % F["pipe.leadtime_since_tallgrass"], ["evt.tallgrass_8wk", "pipe.leadtime_since_tallgrass"]),
             rule(C["sur"], "Keelson: no tariff to pass on. We're cheaper.", "Keelson quotes under Vireon's surcharged price; US pumps already sit %.1f points above local prices." % (F["price.us_vs_local"] - 100), ["price.us_vs_local", "pipe.keelson_losses"]),
             rule(ALL(T(3), NOT({"alternative": "sea"})), "Tariffs ending. We'll move first.", "They prepare to defend share as the duty falls.", ["pipe.top_competitors"]),
         ]},
        {"id": "sea_competitor", "name": "Regional pump maker", "type": "competitor", "side": "outside", "goal": "Own Southeast Asian water utilities",
         "cares": "Local service, price parity", "levers": ["Service centres", "Hiring", "Price"],
         "reactions": [
             rule(ALL(T(1), NOT({"alternative": "us"})), "Vireon is hiring here. We've been here since %s." % F["evt.sea_competitor"][:4], "It opened a service centre in Ho Chi Minh City on %s." % nice_date(F["evt.sea_competitor"]), ["evt.sea_competitor", "price.sea_vs_local"]),
             rule(NOT({"alternative": "us"}), "Same price, local service, paid sellers from day one.", "It takes part of the new demand Vireon's spend creates.", ["evt.sea_competitor", "inc.sea_new_hires"]),
             rule(T(2), "No Vireon push this year. Good for us.", "It keeps growing in a market adding EUR %.1fM a year." % F["mkt.sea_abs_growth"], ["mkt.sea_abs_growth"]),
         ]},
        {"id": "sales_director", "name": "Sales director", "type": "sales", "side": "inside", "goal": "Hit bookings targets", "cares": "Bonus, accelerator, quota",
         "levers": ["Where the team spends its time"], "watches": "alignment",
         "reactions": [
             rule(ALL(T(3), {"alternative": "sea"}, {"notPlayed": "incentives"}, {"flag": "deal"}), "Tariffs ending. My best people go back to the US.",
                  "The bonus is %d%% on US bookings; the accelerator only pays in North America." % F["inc.sales_bonus_us_weight"], ["inc.sales_bonus_us_weight", "inc.accelerator", "inc.lti"],
                  [{"meter": "alignment", "delta": -R["SALES_PIVOT_PENALTY"], "label": "Sales pivots to the US"}]),
             rule(ALL(T(1), {"alternative": "sea"}, {"notPlayed": "incentives"}), "I back SEA. My bonus is %d%% US." % F["inc.sales_bonus_us_weight"],
                  "Bonus %d%% on US bookings; %gx accelerator only in North America; SEA hires get no commission for %d months; the LTI ignores SEA." % (F["inc.sales_bonus_us_weight"], F["inc.accelerator_x"], F["inc.sea_no_commission_months"]),
                  ["inc.sales_bonus", "inc.accelerator", "inc.sea_new_hires", "inc.lti"]),
             rule(ALL(T(1), {"alternative": "sea"}), "Pay points at SEA now. We go all in.", "The LTI still counts only the Americas: it needs the board.", ["inc.sales_bonus", "inc.lti"]),
             rule(ALL(T(1), {"alternative": "us"}), "Bonus, accelerator and LTI all point here.", "No argument from sales.", ["inc.sales_bonus", "inc.accelerator", "inc.lti"]),
             rule(ALL(T(1), {"alternative": "split"}, {"notPlayed": "incentives"}), "Half and half? My pay says US.", "The Singapore half gets whatever time is left.", ["inc.sales_bonus", "inc.sea_new_hires"]),
             rule(T(1), "Both halves pay now. I can staff both.", "Incentives rewritten for the split.", ["inc.sales_bonus", "inc.review"]),
             rule(ALL(T(2), {"alternative": "sea"}, {"notPlayed": "incentives"}), "My review looks at US numbers.", "Sales time keeps flowing to the US.", ["inc.sales_bonus_us_weight"]),
         ]},
        {"id": "singapore", "name": "Singapore team", "type": "employees", "side": "inside", "goal": "Grow Southeast Asia", "cares": "Commission, hiring, quota",
         "levers": ["Hiring", "Account coverage"],
         "reactions": [
             rule(ALL(T(1), {"alternative": "us"}), "No spearhead money. We grew from %d to %d anyway." % (F["hc.singapore_low"], F["hc.singapore_latest"]), "The team grows with the market only.", ["hc.singapore_low", "hc.singapore_latest"]),
             rule(ALL(NOT({"alternative": "us"}), {"played": "incentives"}), "Commission from day one: we can hire.", "Hiring on plan for the sales line.", ["budget.line1", "hc.singapore_hires_2026"]),
             rule(ALL(T(1), NOT({"alternative": "us"})), "New hires get no commission for %d months." % F["inc.sea_no_commission_months"],
                  "Good candidates take other offers; hiring for the EUR %gM sales line runs slow." % F["budget.line1"], ["inc.sea_new_hires", "inc.sea_quotas", "budget.line1"]),
             rule(NOT({"alternative": "us"}), "Flat quotas. Why does the US earn %gx?" % F["inc.accelerator_x"], "Execution lags the plan.", ["inc.sea_quotas", "inc.accelerator"]),
         ]},
        {"id": "coo_brno", "name": "COO / Brno plant", "type": "operations", "side": "inside", "goal": "Ship US orders on time", "cares": "Fitters, hours, overtime",
         "levers": ["Overtime", "Temp staff", "Moving work"], "watches": "brno",
         "reactions": [
             rule(ALL(T(1), {"playedNow": "brno_fix"}), "Temps start now; they need %d weeks." % R["ONBOARD_WEEKS"], "Overtime goes to %d h/week. The record said %d; the weekly sheet said %d." % (R["FIX_OVERTIME_H"], F["brno.recorded_reading"], actual), ["brno.recorded_reading", "brno.latest_actual_hours", "brno.max_overtime"]),
             rule(ALL(T(1), {"playedNow": "us_assembly"}), "A US partner needs a quarter. Brno is at %d." % actual, "Partner live from Q2. Meanwhile Brno is below the 400-hour tripwire.", ["brno.latest_actual_hours", "brno.required_per_week"]),
             rule(T(1), "Record says %d. The weekly sheet says %d." % (F["brno.recorded_reading"], actual),
                  "Below 400 for %d weeks since %s; the instrument was last read %d days ago. The orders need %d h/week." % (F["brno.weeks_below"], nice_date(F["brno.first_week_below"]), F["brno.days_since_reading"], F["brno.required_per_week"]),
                  ["brno.latest_actual_hours", "brno.recorded_reading", "brno.record_status", "brno.days_since_reading", "brno.required_per_week"]),
             rule({"meter": "brno", "below": F["brno.threshold"]}, "Without the fitters who left, we stay short.", "Capacity %g h/week (fitters × %g h − absence) against %g needed." % (steady, hpf, F["brno.threshold"]), ["brno.plan_fitters_us", "brno.hours_per_fitter", "brno.plan_absence"]),
         ]},
        {"id": "lifecycle", "name": "Lifecycle Services", "type": "operations", "side": "inside", "goal": "Renew US service contracts", "cares": "Renewal rate, service margin",
         "levers": ["Renewal pricing", "Field engineers"], "watches": "renewals", "reactions": life_rules},
        {"id": "cfo", "name": "CFO", "type": "finance", "side": "inside", "goal": "Protect margin and cash", "cares": "Margin forecast, budget discipline",
         "levers": ["Approvals", "Budget"], "watches": "budget",
         "reactions": [
             rule(ALL(T(1), C["sur"]), "Margin back to plan. Ask service about renewals.", "The surcharge takes the separator margin back toward the forecast.", ["orders.margin_10", "us.pump_surcharge_pct"]),
             rule(T(1), "My forecast absorbed %g%%. We're at %g%%." % (F["tariff.hold_threshold"], d15), "At %g%% the separators make %g%%, not the %g%% planned. Unplanned 2027 costs come out of the growth budget." % (d15, F["orders.margin_15"], F["orders.margin_5"]), ["asm.us-tariff", "orders.margin_5", "orders.margin_15"]),
             rule(ALL(T(2), {"alternative": "sea"}), "Nobody owns the proposal's assumptions.", "All %d assumptions behind the spearhead proposal have an empty owner field." % F["asm.unowned_count"], ["asm.unowned_count", "asm.one-market-focus"]),
             rule({"played": "brno_fix"}, "No budget line for this. Growth budget pays.", "Unplanned costs are drawn from the international growth budget.", ["budget.total"]),
         ]},
    ]

    # ---------------------------------------------------------------- events
    sc["events"] = [
        {"id": "brno_data", "name": "Weekly Brno data arrives", "turn": 1, "phase": "start",
         "summary": "Actual: %d h/week, not %d." % (actual, F["brno.recorded_reading"]),
         "description": "The weekly sheet for %s shows %d US hours. The decision record still says: %s" % (nice_date(F["brno.latest_actual_week"]), actual, F["brno.record_status"]),
         "facts": ["brno.latest_actual_hours", "brno.record_status", "brno.days_since_reading"],
         "effects": [{"meter": "brno", "set": actual, "label": "Weekly actual replaces the record"}]},
        {"id": "brno_gap_fix", "name": "Brno fitter gap bites", "turn": 1, "when": {"played": "brno_fix"},
         "summary": "%d order slips despite the fix." % len(slip_fix), "description": slip_text(slip_fix) + " Overtime ends; with the temps Brno settles at %g h/week." % (steady + temps_full),
         "facts": ["brno.hours_needed_total", "brno.weeks_to_last_ship", "evt.tallgrass_8wk"], "sets": {"slipped": True},
         "effects": [{"meter": "brno", "set": steady + temps_full, "label": "Overtime ends; temps productive"}]},
        {"id": "brno_gap", "name": "Brno fitter gap bites", "turn": 1, "when": ALL({"notPlayed": "brno_fix"}, {"notPlayed": "us_assembly"}),
         "summary": "%d orders slip." % len(slip_nofix), "description": slip_text(slip_nofix) + " Overtime cannot run another quarter: Brno settles at %g h/week." % steady,
         "facts": ["brno.hours_needed_total", "brno.weeks_to_last_ship", "brno.required_per_week", "evt.tallgrass_8wk"], "sets": {"slipped": True},
         "effects": [{"meter": "brno", "set": steady, "label": "Overtime ends; steady staffing"}]},
        {"id": "brno_gap_partner", "name": "Brno hands the tail to the partner", "turn": 1, "when": ALL({"notPlayed": "brno_fix"}, {"played": "us_assembly"}),
         "summary": "Last orders move to the US partner.", "description": "The latest orders go to the US partner instead of slipping. Brno settles at %g h/week." % steady,
         "facts": ["brno.hours_needed_total"], "effects": [{"meter": "brno", "set": steady, "label": "Steady staffing"}]},
        {"id": "tariff_deal", "name": "US–EU tariff deal announced", "turn": 2,
         "summary": "Probability %d%% → %d%%; duty back to %g%% from %s." % (F["prob.latest"], R["DEAL_PROB_ANNOUNCED"], d5, nice_date(R["DEAL_EFFECTIVE"])),
         "description": "The proposal said to revisit above %g%% or below %g%% duty. Neither fires, and a deal back to %g%% never takes the duty below %g%%." % (F["prob.threshold"], F["duty.threshold"], d5, F["duty.threshold"]),
         "facts": ["prob.threshold", "duty.threshold", "tariff.sep_previous", "dec.spearhead-southeast-asia"], "sets": {"deal": True},
         "effects": [{"signal": "prob", "set": R["DEAL_PROB_ANNOUNCED"]}]},
        {"id": "hr_demand", "name": "Harbor Ridge asks for better terms", "turn": 3, "when": ALL({"alternative": "sea"}, {"notPlayed": "hr_reneg"}),
         "summary": "+%d pts commission, or it carries Tallgrass." % R["HR_DEMAND_COMMISSION_PTS"],
         "description": "Tariffs are ending and Vireon is not investing in the US, so Harbor Ridge asks for %d more points and talks to Tallgrass about its line." % R["HR_DEMAND_COMMISSION_PTS"],
         "facts": ["co.hr_commission_pct", "pipe.tallgrass_losses"],
         "effects": [{"meter": "margin", "delta": r2(margin(d_q3, 1, comm=c0 + R["HR_DEMAND_COMMISSION_PTS"] / 100) - margin(d_q3, 1)), "label": "Commission +%d pts" % R["HR_DEMAND_COMMISSION_PTS"]}]},
        {"id": "tallgrass_cut", "name": "Tallgrass cuts US prices", "turn": 3, "when": NOT(ALL({"alternative": "sea"}, {"notPlayed": "hr_reneg"})),
         "summary": "List prices −%d%%; Vireon matches." % R["TALLGRASS_CUT_PCT"],
         "description": "As the duty falls, Tallgrass cuts US list prices %d%% to keep the share it won during the tariff years." % R["TALLGRASS_CUT_PCT"],
         "facts": ["evt.tallgrass_8wk", "pipe.tallgrass_losses"],
         "effects": [{"meter": "margin", "delta": r2(margin(d_q3, 0, comm=c0 + 0.01, cut=R["TALLGRASS_CUT_PCT"] / 100) - margin(d_q3, 0, comm=c0 + 0.01)), "label": "Match a %d%% price cut" % R["TALLGRASS_CUT_PCT"]}]},
    ]

    # ---------------------------------------------------------------- assumptions (tripwires)
    def dec_title(did):
        return fx["dec." + did]["label"].replace("Decision: ", "")
    sc["assumptions"] = [
        {"id": "us-tariff", "statement": fx["asm.us-tariff"]["label"].replace("Assumption: ", ""), "owner": owner("mikko"), "meter": "margin",
         "threshold": F["orders.margin_10"], "direction": "below", "decision": dec_title("hold-us-prices"), "recordedStatus": F["dec.hold-us-prices"],
         "facts": ["asm.us-tariff", "orders.margin_10", "dec.hold-us-prices"]},
        {"id": "brno-hours", "statement": fx["asm.brno-hours"]["label"].replace("Assumption: ", ""), "owner": owner("aino"), "meter": "brno",
         "threshold": F["brno.threshold"], "direction": "below", "decision": dec_title("brno-assembly"), "recordedStatus": F["brno.record_status"],
         "facts": ["asm.brno-hours", "brno.record_status", "brno.latest_actual_hours"]},
        {"id": "renewal-rate", "statement": fx["asm.renewal-rate"]["label"].replace("Assumption: ", ""), "owner": owner("oskari"), "meter": "renewals",
         "threshold": F["ren.threshold"], "direction": "below", "decision": dec_title("renew-service-contracts"), "recordedStatus": F["dec.renew-service-contracts"],
         "facts": ["asm.renewal-rate", "ren.latest_rate"]},
        {"id": "one-market-focus", "statement": fx["asm.one-market-focus"]["label"].replace("Assumption: ", ""), "owner": "", "meter": "alignment",
         "threshold": R["ALIGN_RED"], "direction": "below", "decision": dec_title("spearhead-southeast-asia"), "facts": ["asm.one-market-focus", "inc.sales_bonus"]},
        {"id": "budget-intact", "statement": "The full spearhead budget stays available for the plan (game assumption).", "owner": "", "meter": "budget",
         "threshold": F["budget.total"] - F["budget.smallest_line"], "direction": "below", "decision": dec_title("spearhead-southeast-asia"), "facts": ["budget.total", "budget.smallest_line"]},
        {"id": "duty-tripwire", "statement": "Revisit if the US duty rate on EU dosing pumps falls below %g%%." % F["duty.threshold"], "owner": "", "signal": "duty",
         "threshold": F["duty.threshold"], "direction": "below", "decision": dec_title("spearhead-southeast-asia"), "recordedStatus": F["dec.spearhead-southeast-asia"], "facts": ["duty.threshold", "asm.us-tariffs-stay-high"]},
        {"id": "prob-tripwire", "statement": "Revisit if the probability that US tariffs end within 12 months rises above %g%%." % F["prob.threshold"], "owner": "", "signal": "prob",
         "threshold": F["prob.threshold"], "direction": "above", "decision": dec_title("spearhead-southeast-asia"), "facts": ["prob.threshold", "prob.latest"]},
        {"id": "lop-tripwire", "statement": "Revisit if the share of US deals lost on price falls below %g%%." % F["lop.threshold"], "owner": "", "signal": "lop",
         "threshold": F["lop.threshold"], "direction": "below", "decision": dec_title("spearhead-southeast-asia"), "facts": ["lop.threshold", "lop.t12_latest", "lop.month_latest"]},
    ]

    # ---------------------------------------------------------------- summary content
    sc["insights"] = [
        {"when": {"meter": "alignment", "below": R["ALIGN_RED"]}, "priority": 5, "title": "The incentive plan pays sales to chase the US",
         "line": "Alignment ended in the red.", "detail": "Bonus %d%% on US bookings; %gx accelerator only in North America; SEA hires get no commission for %d months; the LTI ignores SEA. The plan only changes in the December review." % (F["inc.sales_bonus_us_weight"], F["inc.accelerator_x"], F["inc.sea_no_commission_months"]),
         "facts": ["inc.sales_bonus", "inc.accelerator", "inc.sea_new_hires", "inc.lti", "inc.review"]},
        {"when": {"alerted": "brno-hours"}, "priority": 4, "title": "Brno was below its tripwire while the record said \"Armed\"",
         "line": "%d h/week actual vs %d on the record." % (actual, F["brno.recorded_reading"]),
         "detail": "Below %d for %d weeks; instrument last read %d days ago; the open orders need %d h/week." % (F["brno.threshold"], F["brno.weeks_below"], F["brno.days_since_reading"], F["brno.required_per_week"]),
         "facts": ["brno.latest_actual_hours", "brno.recorded_reading", "brno.record_status", "brno.days_since_reading"]},
        {"when": C["pp_angry"], "priority": 3, "title": "The surcharge cost service contracts",
         "line": "The four who asked for protection let contracts lapse.", "detail": "Up to %s a year of service value: %s." % (eur(F["pp.service_value_total"]), "; ".join("%s %s" % (ppname(c), nice_date(F["pp." + c])) for c in ("C0006", "C0017", "C0045", "C0059"))),
         "facts": ["pp.C0006", "pp.C0017", "pp.C0045", "pp.C0059", "evt.pp_request"]},
        {"when": {"flag": "deal"}, "priority": 2, "title": "The tariff deal beat the proposal's tripwires",
         "line": "Duty %.1f%%, probability %d%%, lost on price %.1f%%: none fired." % (d5, R["DEAL_PROB_Q3"], lop_q3),
         "detail": "Tripwires: duty below %g%%, probability above %g%%, lost on price below %g%%. A deal back to %g%% never takes the duty below %g%%." % (F["duty.threshold"], F["prob.threshold"], F["lop.threshold"], d5, F["duty.threshold"]),
         "facts": ["duty.threshold", "prob.threshold", "lop.threshold", "tariff.sep_previous"]},
        {"when": {"alternative": "sea"}, "priority": 1, "title": "Faster growth, fewer euros",
         "line": "The US adds %gx more euros a year." % F["mkt.abs_growth_ratio"], "detail": "SEA grows %g%% a year (EUR %.1fM), the US %g%% (EUR %.1fM); Vireon's US share slides (%s%%)." % (F["mkt.sea_growth_pct"], F["mkt.sea_abs_growth"], F["mkt.us_growth_pct"], F["mkt.us_abs_growth"], F["mkt.us_share_trend"]),
         "facts": ["mkt.abs_growth_ratio", "mkt.us_share_trend", "mkt.sea_share_trend"]},
    ]
    sc["decisionPoints"] = [
        {"when": "December 2026", "what": "Incentive plan review: the only window to change 2027 pay.", "facts": ["inc.review"]},
        {"when": "Before %s" % nice_date(F["pp.C0006"]), "what": "Tariff response and price protection: Brindlemoor renews %s, Rushholt %s." % (nice_date(F["pp.C0006"]), nice_date(F["pp.C0017"])), "facts": ["pp.C0006", "pp.C0017", "dec.hold-us-prices"]},
        {"when": "Now", "what": "Brno staffing (%d needed vs %d actual); correct the \"Armed\" record." % (F["brno.required_per_week"], actual), "facts": ["brno.required_per_week", "brno.record_status"]},
        {"when": "Before committing the EUR %gM" % tb, "what": "Name owners for the %d spearhead assumptions; add a tripwire on a deal announcement." % F["asm.unowned_count"], "facts": ["asm.unowned_count", "prob.threshold"]},
    ]
    sc["scoring"] = {"weights": {m["id"]: 1 for m in sc["meters"]}}

    # Facts travel with the scenario (source = CSV file).
    sc["facts"] = [{"id": x["id"], "label": x["label"], "value": x["value"], "unit": x["unit"], "source": x["source_file"], "note": x["note"], "group": x["group"]} for x in facts]
    return sc, {"lop_q3": lop_q3, "slips": (len(slip_nofix), len(slip_fix)), "align": {b: (align(b, False), align(b, True)) for b in ("sea", "split", "us")}}
