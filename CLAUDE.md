# Brainrot Chess: notes for Claude

## Project journal (always keep it updated)

`docs/project-journal.md` is the owner's record for recruiters and interviews. Update it **in the same turn**
as any milestone (a feature, a deploy, an experiment result, a notable bug and its fix, a design decision),
without being asked. Keep its structure:

1. **Timeline**: one row per milestone, `| YYYY-MM-DD | what happened |`, oldest first.
2. **Key decisions and why**: the decision in bold, then the reason. Decisions the owner made say so.
3. **Results (all measured)**: only numbers from real runs in this repo. Win rates and scores always with
   their 95% confidence interval and sample size. Never round a non-significant result into a win.
4. **Problems and fixes**: table `| Problem | What happened | Fix |`.
5. **Interview stories (STAR)**: add one when a result or fix makes a good story.
6. **Honest limitations**: add what is not done or did not work; remove items only when fixed.
7. **How it was built**: keep it truthful: Claude Code implements; the owner directs, decides, runs the
   cloud steps (Neon, Vercel, Kaggle) and reads the results.

Write the journal in English. ML details also go in `ml/README.md` (its "Results (honest log)" section).

## Working conventions

- Reply to the owner in Vietnamese; player-facing text and docs in English.
- The rules engine (`packages/engine`) is the single source of truth for chess rules: the server, the web app
  and the ML scripts all use it. Python (`ml/train`) only trains; it must not reimplement rules.
- The Daily Challenge server replays games with `pickBotMove`; changing that bot's behaviour breaks replay
  of existing games. Engine speed-ups must keep the parity tests in `packages/engine/src/ai.test.ts` passing.
- AI evaluation: held-out rulesets (`isHeldOut`) are never used for tuning or training. Ship a model or weights
  only when the arena (`npm run ml:arena`) shows a significant gain.
- Never commit secrets (`.env*`, `.neon`, `.vercel`), training data (`ml/data`), or runs (`ml/runs`).
- Commit only when the owner asks.
