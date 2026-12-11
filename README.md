# The Guandan platform

People and AI players play Guandan (掼蛋) online, four to a table, in two teams.

- `docs/roadmap.md`: the three groups of work and what each adds.
- `docs/spec.md`: what the product does, the rules, and the fixed interfaces.
- `docs/goal.md`: the current goal, the non-goals and the test bars.
- `docs/phases.md`: a suggested route through the work.
- `docs/decisions.md`: the decisions made while building, and why.

To run it: `pnpm install`, `pnpm build`, then `PORT=3000 pnpm start`, and open `http://localhost:3000`. Add
`TEST_MODE=1` for the test setup interface. To test it: `pnpm test:all` (`pnpm test:unit` for the unit tests only).
The browser tests need Playwright's Chromium (`pnpm exec playwright install chromium`).

## Code

- `src/rules/`: the rules engine, with no network or storage code: cards and the deal, rank order, combinations and
  wild hearts, comparing plays, a hand's flow, tribute, levels and the match (`game.ts`), and the bots' and Hint's
  search (`strategy.ts`).
- `src/server/`: the game server: HTTP, the seat protocol over WebSocket, the test setup interface (`app.ts`), tables,
  the turn clock and the next deal (`tables.ts`), built-in bots (`bot.ts`), the state message (`view.ts`) and the
  store interface with its in-memory store (`store.ts`).
- `src/web/`: the web app: the home page, the table page and the About page, in English and Chinese.
- `tests/unit`, `tests/integration`, `tests/e2e`: the product's tests.
