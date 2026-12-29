# Publishing on CrazyGames

The game also ships as an HTML5 build for [CrazyGames](https://www.crazygames.com). This page is the checklist
and the text for the submission form.

## What is different in the CrazyGames build

| | Main site (Vercel) | CrazyGames build |
|---|---|---|
| Build | `npm run build` | `npm run build:crazygames` → `apps/web/brainrot-chess-crazygames.zip` |
| API | same origin, Vercel proxies `/api` | calls the Neon API URL directly (`VITE_API_URL`) |
| CORS | not needed | API allows `https://crazygames.com` and `https://*.crazygames.com` (`CORS_ORIGIN` in `neon.ts`) |
| Share links | "Send these rules to a friend", URL in the Daily result | hidden: a link to the iframe would not open for a friend, and the portal does not allow links to other sites |
| Text selection | normal | off (`user-select: none`), except in text fields |
| Ads, SDK, login | none | none (Basic Launch: the SDK is optional and there is no monetization) |

The flag is `VITE_TARGET=crazygames` (`apps/web/src/target.ts`). Leaderboard and Daily Challenge are the same
database as the main site, so players on both sites share one leaderboard.

## Checked against the CrazyGames requirements (read 2026-12-23)

- Total size 17 MB in 9 files (limit without the SDK: 50 MB, and 20 MB to appear on the mobile homepage; 1,500 files).
- Only relative paths (`base: './'` in Vite). Tested inside a cross-origin iframe at 1080×607: the page loads,
  AI Level 1 loads its model and replies (7.6 s on the laptop), no share buttons.
- English only, no external login, no ads, no links out.
- Covers: 1920×1080, 800×1200, 800×800, title text only, no border.
- Preview videos: 18 s, no sound, no mouse cursor, 1920×1080 and 1080×1620.

Risk: the game is laid out like a web page and scrolls inside the iframe at small sizes. QA may ask for a
layout that fits the frame.

## Make the files

```bash
npm run build:crazygames        # apps/web/brainrot-chess-crazygames.zip
```

Covers and videos: `scripts/crazygames/` (Playwright). Serve `apps/web/dist-crazygames` on port 5191 and
`scripts/crazygames` (with `board.png` from `board.mjs`) on port 5192, then run `board.mjs`, `covers.mjs`, and
`video.mjs landscape 1920 1080` / `video.mjs portrait 1080 1620`. Headless Chrome adds an 88 px grey band at the
bottom of the recording, so the script records 88 px taller and the ffmpeg step crops it off:

```bash
ffmpeg -ss 0.8 -i in.webm -t 18 -an -vf "crop=1280:720:0:0,scale=1920:1080:flags=lanczos" \
  -c:v libx264 -pix_fmt yuv420p -crf 18 -r 30 -movflags +faststart preview-landscape-1920x1080.mp4
```

The finished files are kept in `crazygames-upload/` (not in git).

## Submission form text

**Title:** Brainrot Chess

**Short description:** Chess, but you decide how every piece moves.

**Description:**
Brainrot Chess is chess with remixed rules. Pick how each of the six pieces moves (pawns that jump like
knights, a board full of queens, kings that slide like rooks) and play. There are 46,656 possible rulesets.

- Play a bot (Easy, Medium, Hard, Expert) or AI Level 1, a neural network trained on 591,230 positions
  across thousands of rulesets.
- Daily Challenge: one cursed ruleset per day, the same for everyone, with a leaderboard.
- Pass & play on one device.
- Chaos mode: the rules re-roll every 3 moves.

**Controls:** Click or tap a piece, then click or tap one of the highlighted squares. The small badge on a piece
shows how it moves under the current rules.

**Category:** Board / Chess. **Tags:** chess, board, strategy, puzzle, 2 player.

## Work permission note

The owner is on an F-1 visa. Basic Launch has no monetization. Do not turn on revenue share (Full Launch) until
the owner has work authorization that covers it and has checked with the school's international office.
