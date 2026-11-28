// core/limits.js: documented limits for agent actions that the scenario author did not write
// (generic templates and live-AI actions). Shared by agents.js, engine.js and validate.js.
export const LIMITS = {
  genericSize2: 2,            // a generic template "size 2" action is this multiple of the lever's default effect
  maxEffectsPerAction: 3,     // an agent may touch at most three meters in one action
  maxHeadlineWords: 12,
  maxQuoteChars: 170,         // one sentence
  maxWhyChars: 240,           // one sentence
  maxOptions: 4,              // decision cards per round (2 to 4)
  minOptions: 2,
};
