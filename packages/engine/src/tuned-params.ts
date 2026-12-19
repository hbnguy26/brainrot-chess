import type { EvalParams } from './search';

// Level 2: written by `npm run ml:tune` (self-play on random training rulesets).
// Re-run it to retune; until then these equal the hand-picked level-1 values.
export const TUNED_PARAMS: EvalParams = { valueExp: 1, mobility: 0.05, pawnAdvance: 0.1, kingPressure: 0.2 };
