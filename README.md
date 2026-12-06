# Brainrot Chess ♞

Chess, but you decide how every piece moves. Pawns that jump like knights. A king that slides like a queen. Pick a cursed ruleset, send the link to a friend, and suffer.

## Features
- **Custom movement per piece**: any piece can use any other piece's movement. Check, checkmate, stalemate and promotion all follow the custom rules.
- **Presets** (Horse Pawns, Everyone is a Queen, Upside Down, …) and a 🎲 full-random button.
- **Chaos mode**: the rules re-roll every 3 moves (never leaving the player who just moved in check).
- **Share links**: the ruleset is encoded in the URL hash (`#r-nnbrqk-chaos`).
- **Pass & play** or **vs Bot** (a greedy bot that values pieces by how they *move*, not what they're called).

## Stack
React + TypeScript + Vite. The rules engine (`src/engine/`) is framework-free and unit-tested with Vitest.

```bash
npm install
npm run dev     # local dev server
npm test        # engine tests
npm run build   # static build in dist/
```

## Design notes
- A piece keeps its **identity** (king, pawn, …) but moves with the **movement** the ruleset gives that identity. Checkmate is about the piece that *is* the king; promotion applies to pieces that *are* pawns.
- Legal moves = pseudo-legal moves filtered by "does this leave my king attacked under the current rules".
- No castling or en passant on purpose: they don't mean much once movement is remixed.
