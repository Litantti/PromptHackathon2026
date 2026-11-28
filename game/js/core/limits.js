// core/limits.js: documented limits for effects that the scenario author did not write
// (generic templates and live-AI reactions). Shared by engine.js, templates.js and validate.js.
export const LIMITS = {
  reactionMaxDeltaPct: 0.10, // one reaction may move a meter by at most 10% of its min-max range
  genericStepPct: 0.04,      // a generic template "size 1" step is 4% of the range (size 2 = 8%)
  aiMaxEffectsPerCard: 2,
  aiMaxCards: 8,
  aiMaxQuoteChars: 140,
  aiMaxDetailChars: 700,
};
