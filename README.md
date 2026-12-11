# The Guandan platform

People and AI players play Guandan (掼蛋) online, four to a table, in two teams.

- `docs/roadmap.md`: the three groups of work and what each adds.
- `docs/spec.md`: what the product does, the rules, and the fixed interfaces.
- `docs/goal.md`: the current goal, the non-goals and the test bars.
- `docs/phases.md`: a suggested route through the work.
- `docs/decisions.md`: the decisions made while building, and why.

To run it: `pnpm install`, `pnpm build`, then `PORT=3000 DATABASE_URL=postgresql://... pnpm start`, and open
`http://localhost:3000`. The server sets up the database itself. Without `DATABASE_URL` it keeps everything in memory,
which is only good for trying it out.

Settings, all read from the environment:

| Variable | Meaning |
|---|---|
| `PORT` | The one port of the web app, the seat protocol and the HTTP interfaces |
| `DATABASE_URL` | The Postgres 16 database of accounts, tables, matches and ratings |
| `TEST_MODE` | `1` turns on the test setup interface under `/test/` |
| `EMAIL_PROVIDER` | `smtp` (with `SMTP_URL` and `EMAIL_FROM`) or `test`; unset, there are no email codes or invitation emails |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile's keys; both set turn on the check that a visitor is a person |
| `AI_MODEL` | The model of AI players: `fake` (the default), `fake-illegal`, or a model of Anthropic's Messages API |
| `ANTHROPIC_API_KEY` | The key for Anthropic's Messages API |
| `PUBLIC_URL` | The address the product is served at, for links in invitation emails |

Room voice (live voice at private tables) travels through the server on the same port, as a WebSocket at `/voice`,
so it works behind any proxy that passes WebSocket traffic, with no other setting. It needs a browser with WebCodecs'
Opus encoder, such as a recent Chrome, Edge, Firefox or Safari, and a secure page (`https://`, or `localhost`)
for the microphone.

To test it: `DATABASE_URL=postgresql://... pnpm test:all` (`pnpm test:unit` for the unit tests only, which need no
database). The integration and browser tests each make their own new schema in that database. The browser tests need
Playwright's Chromium (`pnpm exec playwright install chromium`); they use its full build, with fake microphones.

## Code

- `src/rules/`: the rules engine, with no network or storage code: cards and the deal, rank order, combinations and
  wild hearts, comparing plays, a hand's flow, tribute, levels and the match (`game.ts`), and the bots' and Hint's
  search (`strategy.ts`).
- `src/server/`: the game server: HTTP, the seat protocol over WebSocket, pings, stopping on SIGTERM and the test
  setup interface (`app.ts`); tables, the turn clock, the next deal and taking tables up after a restart
  (`tables.ts`); built-in bots (`bot.ts`); AI players, the model interface, the fake models and the adapter for
  Anthropic's Messages API (`ai.ts`); the state message (`view.ts`); the store interface with its in-memory store
  (`store.ts`) and its Postgres store (`pgstore.ts`, migrations in `db.ts`); accounts and email codes
  (`accounts.ts`, `passwords.ts`, `mail.ts`, `turnstile.ts`); private tables and invitations (`lobby.ts`);
  ratings (`ratings.ts`); and the room voice relay (`voice.ts`).
- `src/web/`: the web app: the home page, sign-up, sign-in and password reset pages, the private table's page, the
  table page and the About page, in English and Chinese; room voice in the browser (`lib/voice.ts`,
  `lib/voiceCore.ts`, `VoiceControls.tsx`).
- `tests/unit`, `tests/integration`, `tests/e2e`: the product's tests.
