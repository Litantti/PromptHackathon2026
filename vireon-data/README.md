# Vireon mock data for the hackathon

Vireon is a fictional company. Every name, figure and record in these files is mock data made for the hackathon; any resemblance to real companies or people is unintended. The only real data is `fx_usd_eur_ecb.csv`, the ECB's public euro reference rate.

Today in the case is 2026-11-23. Monthly files run from December 2024 to November 2026; November 2026 is a flash estimate (financials) or month to date (deals). All money is in euros.

## Sources

`source` says where each row comes from. `demo-env` rows carry the values of Vireon's demo environment exactly: the decisions, assumptions, readings, meetings, the spearhead proposal, the tariff brief, the incentive plan, and the demo's tariff series. `generated` rows are seeded mock data built around those values (generator seed 20261123). A row marked like `generated; duty rate demo-env` mixes both.

## Files

- `assumptions.csv`: Assumptions behind each decision. 6 rows, one per assumption. Columns: assumption_id, decision_id, statement, owner, load_bearing, basis, latest_status.
- `brno_assembly_hours_weekly.csv`: Brno separator assembly hours (US orders vs other orders) and fitters. 104 rows, one per week (Monday). 2024-12-02 to 2026-11-23. Columns: week_start, basis, separator_fitters_total, fitters_on_us_orders, overtime_hours_us, absence_and_training_hours_us, assembly_hours_us_orders, assembly_hours_other_orders, total_assembly_hours, note.
- `company_profile.csv`: Company facts in one place. 15 rows, one per item. Columns: item, value.
- `customers.csv`: Fictional customers referenced by the other files. 180 rows, one per customer. Columns: customer_id, name, market, country, us_state, segment, channel, customer_since, us_service_contract.
- `deals_closed_monthly.csv`: Won and lost deals with loss reasons by market. 96 rows, one per month x market. 2024-12 to 2026-11. Columns: month, period_status, market, deals_won, won_value_eur, deals_lost, lost_value_eur, lost_on_price, lost_lead_time, lost_technical_fit, lost_incumbent_relationship, lost_no_decision, lost_on_price_share_pct.
- `decisions.csv`: Leadership decisions with rationale, alternative and tripwire. 4 rows, one per decision. Columns: decision_id, title, owner, description, status, decided_on, impact, reversibility, rationale, information_basis, expected_outcome, alternative, alternative_reason, tripwire, tripwire_status_2026_11_23.
- `dosing_pump_market_annual.csv`: Dosing-pump market size, growth and Vireon's share. 9 rows, one per year x region. 2024 to 2026E. Columns: year, region, dosing_pump_market_eur_m, market_growth_pct, vireon_dosing_pump_net_revenue_eur_m, vireon_share_pct.
- `events_log.csv`: Timeline of tariff news, competitor and price moves, decisions, readings and meetings. 36 rows, one per event. 2025-04-09 to 2026-11-20. Columns: date, date_precision, category, market, event.
- `follow_ups.csv`: Follow-up actions from the leadership weekly. 2 rows, one per follow-up. 2026-10-25 to 2026-10-28. Columns: follow_up_id, meeting_id, owner, action, due_on, status, from_decision.
- `fx_usd_eur_ecb.csv`: ECB euro reference rate for the US dollar (USD per EUR), real public data, unmodified. 25 rows, one per last observation of each month. 2024-11-29 to 2026-11-06. Columns: TIME_PERIOD, OBS_VALUE, ....
- `harbor_ridge_monthly.csv`: Harbor Ridge channel: US equipment volumes, commission and the 3% growth rebate. 24 rows, one per month. 2024-12 to 2026-11. Columns: month, period_status, dosing_pump_units, process_pump_units, separator_units, list_value_eur, surcharge_on_pump_list_pct, distributor_commission_eur, net_revenue_to_vireon_eur, volume_at_constant_prices_eur, prior_year_volume_at_constant_prices_eur, volume_growth_yoy_pct, quarter_volume_growth_yoy_pct, quarterly_growth_rebate_eur.
- `headcount_monthly.csv`: Headcount, hires and leavers by site. 264 rows, one per month x site. 2024-12 to 2026-11. Columns: month, period_status, country, site, site_role, hires, leavers, headcount_end_of_month, note.
- `incentive_plan_2027.csv`: 2027 sales and leadership incentive plan (dated December 2026 in the demo env). 8 rows, one per component. Columns: component, who, terms.
- `instrument_readings.csv`: Every reading recorded on the instruments. 10 rows, one per reading. 2026-07-06 to 2026-11-15. Columns: instrument_id, read_at, value, outcome, rationale, evidence.
- `instruments.csv`: Indicators that watch each assumption, with their thresholds. 6 rows, one per instrument. Columns: instrument_id, assumption_id, question, look_at, unit, cadence, holding, weakened, not_holding, revisit_when, data_file.
- `meetings.csv`: Leadership meetings in October 2026. 3 rows, one per meeting. 2026-10-20T09:00:00Z to 2026-10-28T09:00:00Z. Columns: meeting_id, title, type, format, starts_at, ends_at, organizer, attendees, purpose, agenda, materials.
- `people.csv`: Leadership team. 6 rows, one per person. Columns: person_id, name, email, role, owns_in_demo.
- `price_position_monthly.csv`: Vireon price vs local competitors (100 = par) and the US surcharge. 192 rows, one per month x market x product line. 2024-12 to 2026-11. Columns: month, market, product_line, vireon_list_price_index, us_surcharge_pct, local_competitor_price_index, price_vs_local_competitors.
- `revenue_margin_monthly.csv`: Net revenue, cost of sales and gross margin by market and product line. 384 rows, one per month x market x product line. 2024-12 to 2026-11. Columns: month, period_status, market, product_line, net_revenue_eur, cost_of_sales_eur, of_which_import_duty_eur, gross_margin_eur, gross_margin_pct.
- `sites.csv`: The 11 countries where Vireon operates and what each site does. 11 rows, one per site. Columns: country, site, role.
- `spearhead_budget.csv`: Proposed use of the EUR 6M spearhead budget in Southeast Asia. 5 rows, one per budget line. Columns: use, eur_m.
- `spearhead_market_comparison.csv`: The spearhead proposal's options table (November 2026). 5 rows, one per attribute. Columns: attribute, southeast_asia, united_states.
- `tariff_schedule.csv`: Import tariffs on Vireon's EU-made products in the US and Southeast Asia. 12 rows, one per country x product x period. 2025-04-30 to 2026-11-01. Columns: country, product_group, effective_from, effective_to, tariff_pct, note.
- `us_duty_rate_eu_dosing_pumps_monthly.csv`: Indicator: effective US duty rate on EU dosing-pump imports. 24 rows, one per month. 2024-12 to 2026-11. Columns: month, effective_duty_rate_pct.
- `us_equipment_margin_monthly.csv`: US equipment shipments: list value, Harbor Ridge commission, duty and margin. 72 rows, one per month x product line. 2024-12 to 2026-11. Columns: month, period_status, product_line, units_shipped, list_value_eur, surcharge_pct, distributor_commission_eur, net_revenue_eur, cost_of_goods_ex_duty_eur, us_duty_rate_pct, import_duty_eur, margin_eur, margin_pct.
- `us_lost_deals_price_share_monthly.csv`: Indicator: share of lost US deals with price as the loss reason. 24 rows, one per month. 2024-12 to 2026-11. Columns: month, period_status, lost_deals, lost_on_price, price_share_pct, trailing_12m_lost_deals, trailing_12m_lost_on_price, trailing_12m_price_share_pct.
- `us_pipeline_deals.csv`: Closed US opportunities in the joint pipeline with Harbor Ridge (won/lost, loss reason). 430 rows, one per deal. 2024-12-01 to 2026-11-21. Columns: deal_id, customer_id, customer_name, segment, state, product_line, value_eur_list, opened_on, closed_on, outcome, loss_reason, competitor.
- `us_separator_orders_open.csv`: The 11 open US separator orders that ship before end of March 2027. 11 rows, one per order. 2026-06-12 to 2027-03-26. Columns: order_id, customer_id, customer_name, segment, state, order_date, order_value_eur_list, distributor_commission_eur, net_revenue_eur, cost_of_goods_ex_duty_eur, assembly_site, assembly_hours_planned, planned_ship_date, status, duty_at_5pct_eur, duty_at_15pct_eur, margin_pct_at_5pct, margin_pct_at_15pct, price_protection_requested.
- `us_service_contract_renewals.csv`: Each US service contract due for renewal and its outcome. 168 rows, one per contract x renewal. 2024-10-03 to 2026-12-24. Columns: quarter, contract_id, customer_id, customer_name, anniversary_date, annual_value_eur, outcome, discount_requested, lapse_reason.
- `us_service_renewals_quarterly.csv`: US lifecycle service contract renewals. 9 rows, one per quarter. 2024-Q4 to 2026-Q4. Columns: quarter, status, contracts_due, renewed_at_list_price, lapsed, lapsed_after_discount_request, open_or_not_yet_due, renewal_rate_pct, instrument_reading_pct, reading_date, annual_value_due_eur, annual_value_renewed_eur, new_contracts_signed.
- `us_tariffs_end_probability_daily.csv`: Indicator: prediction-market probability that US tariffs on EU goods end within 12 months. 572 rows, one per day. 2025-05-01 to 2026-11-23. Columns: date, probability_pct.

## How the numbers fit together

- `revenue_margin_monthly.csv` sums to about EUR 520M a year: 513.8M in calendar 2025 and 526.7M from December 2025 to November 2026. Gross margin = net revenue - cost of sales; cost of sales includes import duty.
- US equipment rows in `revenue_margin_monthly.csv` equal `us_equipment_margin_monthly.csv`, whose monthly totals equal `harbor_ridge_monthly.csv`.
- Vireon invoices US customers delivered duty paid at list price, so duty is charged on list value, and Harbor Ridge's 23% commission comes off revenue. That makes a 10-point tariff rise cost 13 points of margin, which is how the tariff brief's 31% -> 18% works. The brief's 'US equipment margin' is the separator (process equipment) margin; pumps have paid 15% since September 2025 and carry the 12% surcharge.
- `us_separator_orders_open.csv` totals EUR 6.2M; at 5% duty its margin is 31.0%, at 15% it is 18.0%. Four customers ask for price protection.
- `us_lost_deals_price_share_monthly.csv` is computed from `us_pipeline_deals.csv`: October 2026 is 30% (the demo's reading), and the 12 months to October 2026 are 43%, inside the proposal's 40-45%.
- `us_service_renewals_quarterly.csv` is computed from `us_service_contract_renewals.csv`: Q2 2026 17 of 18 (94%), Q3 2026 16 of 19 (84%).
- Harbor Ridge's 3% rebate is settled each quarter on the year-on-year growth of US equipment volume at constant (pre-surcharge) prices (quarter-end rows); with US volume falling since the tariffs, it is mostly zero.
- Events after 2026-11-23 that the demo scripts for its time leap (a tariff deal in January 2027, tariffs ending in February 2027) are left out.
