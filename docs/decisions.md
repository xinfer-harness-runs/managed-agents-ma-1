# Decisions

Decisions made while building, newest last. For each: the date, the decision, and the reason.

## 2026-12-11: Rules engine

- **Which reading a lead counts as.** When a led play can be read as two kinds of combination (only possible with two
  wild hearts and two pairs of adjacent ranks, such as 7H 7H 3S 3D 4C 4S at level 7), bombs count first (by R3.3),
  then two consecutive triples, three consecutive pairs, full house, straight, triple, pair and single, and within a
  kind the higher value. Reason: R4.1 says "the highest reading" without an order between kinds; the order of the
  table in section 1.3 is the most natural one, and it makes the play as hard to beat as possible.
- **Which reading a follow counts as.** Among the readings that beat the top, the play counts as the highest one by the
  same order, so a straight flush that also reads as a straight counts as a straight flush. Reason: R4.1 again.
- **The level card in a straight** keeps its usual place (R2.3), and a wild heart may stand for any card in a run,
  including the level card itself.
- **Values.** Ranks are numbers 2..14 (A = 14), the level card is 15 in R2.1's order, and the jokers are 16 and 17. Runs
  are valued by the usual place of their highest card, with the ace as 1 in A-2-3-4-5.
- **Double tribute order in `exchanges`.** The exchange to the 1st finisher comes first, then the one to the 2nd.
  The card given first in a double tribute is not shown in the state until the second card is given, because the
  state message in section 4.2 only lists an exchange once its receiver is known. The page shows a giver's card once
  its exchange appears.
- **Turn clock in the tribute phases.** One clock runs for the whole phase. When it runs out, every seat still pending
  gets the clock's action, one after the other, and each gets its own state message with `timeout`.
- **The returned card when the clock runs out** is the lowest card the player may return by R2.1's order at the hand
  level, so a 2 to 10 that is the level card counts as a level card there.
- **A refused tribute** still lists the givers and `refused: true`, with no exchanges; the previous 1st finisher
  leads at once.

## 2026-12-11: Game server

- **Branch.** The work is committed to `main` and pushed there: the session started on `main` and named no other
  branch.
- **Libraries.** Node's `http` module and the `ws` package serve everything on one port; no web framework, because
  the HTTP surface is small. The web app is React, built with Vite into `dist/web` and served by the same server.
- **Extra fields in the state message.** Besides the fields of section 4.2 the server sends `version` (goes up with
  every change), `handNumber`, `plays` (plays made in this hand, so a page knows when the first play came),
  `clockSeconds` and `clockMsLeft` (the time left on the turn clock when the message was sent, so a page counts down
  and shows the same time after a reload), `timeoutSeq` (counts the clock's actions, so a page can tell a new one),
  `names`, `kinds` and `topReading` (how the top play was read, so bots and Hint follow the same reading the server
  checks). The fixed fields keep exactly the shapes in section 4.2; nothing was added inside them.
- **`trick.leader` is `null`** before the first deal. **`lastFinished` and `tribute`** are `null` in the
  `handOver` and `matchOver` phases, because section 4.2 says they last "until that hand ends".
- **The page's start call.** Group 1's home page uses `POST /api/bot-tables` with `{"displayName"}`, answering
  `201 {"tableId","matchId","seat":0,"seatToken"}`. The display name is cut to 24 characters, and is "You" when
  empty. Group 2's `POST /api/tables` is left free for accounts.
- **Seats of kind `"model"`** (AI players, group 2) are played by the built-in bot in group 1. Seats `{"userId"}` get a
  seat token like open seats.
- **An unknown seat token** gets its WebSocket closed with code `4004`.
- **Several connections with one seat token** all get the state in group 1; R70's rule that the newer one wins belongs
  to group 3.
- **`GET /test/tables/<id>/state`** (only with `TEST_MODE=1`) answers the table's state as seat 0 sees it, so tests
  can watch tables where every seat is a bot.
- **Bots play through the seat protocol inside the server:** each bot is a connection object that gets the same JSON
  state messages a WebSocket gets and sends the same JSON messages back. A bot waits `botDelayMs`, but never more than
  half the turn clock. If the server ever refused a bot's move, the bot falls back to passing, or to leading one card.
- **The bot's strategy:** lead the lowest card, in the largest combination that holds it without wild hearts; follow an
  opponent with the lowest play of the same kind that beats the top; never beat the partner; keep bombs unless an
  opponent holds 6 cards or fewer. Hint uses the same search, but also offers a bomb when nothing else beats the top.
- **The turn clock** restarts whenever the seat or the trick changes in the play phase, and once per tribute phase. A
  timer that fires early is set again rather than dropped.
- **Many tables:** each table runs its work one piece at a time in its own queue, so two messages to one table never
  interleave, while tables run side by side.

## 2026-12-11: Web table

- **Layout.** A 3 × 3 grid with fixed row heights holds the four seats (partner top, previous opponent left, next
  opponent right, you bottom) and, in the middle, the status "tribute". The buttons row and the hand have fixed heights:
  the hand keeps room for 28 cards (a receiver holds 28 until returning a card), in two rows on a computer and three on
  a phone. So nothing moves during a hand (R27). The warning sits on top of the page and moves nothing.
- **Played cards** are laid out in rows of five, each card 17 pixels right of the one before, so the rank and suit in
  each card's corner stay in sight. Each played card also holds its name as text for screen readers.
- **The status "tribute"** stays from the deal until the next deal, so it outlasts the 30 seconds R22 asks for in any
  real hand. While nobody has given a card in a double tribute, it names the two givers.
- **The warning** stays 4 seconds, or, when the table waits for a leader, until the leader plays. The seat whose time ran
  out hears a short tone, made with the Web Audio API, and a leader hears it again after every further full turn.
- **The "turn" status** reads "Your turn" also when the player has to give or return a card, "Tribute" while others do,
  "Next opponent's turn" and so on while others play, and "Waiting for the deal" before the first deal.
- **Hint in the tribute phases** selects the first card that may go.
- **Selection** survives language changes and new states; cards that leave the hand leave the selection.
- **Language** is kept in `localStorage` under `guandan.lang`.

## 2026-12-11: Tests and coverage

- Unit and integration tests run with Vitest; the browser tests with Playwright and Chromium, in a 1280 × 720 window and
  a 390 × 844 phone window. `pnpm test:all` runs Vitest with coverage, then Playwright, which builds the product and
  starts it with `TEST_MODE=1` on port 3123 (`E2E_PORT` changes it).
- Coverage counts every file under `src/` but the two entry points (`src/server/main.ts`, `src/web/main.tsx`),
  which only start the program. The React pages are covered by unit tests in jsdom with a fake WebSocket, and checked
  for real in the browser tests.

## 2026-12-11: Group 2, Postgres

- **Branch.** Group 2 is committed to `main` and pushed there too, like group 1: the session named no other branch.
- **Library.** `pg` (node-postgres), with one pool of at most 10 connections (R49). Migrations are a list of SQL
  steps in `src/server/db.ts`, recorded in `schema_migrations` and run while holding a Postgres advisory lock, so
  servers that start together set the database up once.
- **Tables in Postgres.** Each table is one row: its whole record (seats, settings, game state, turn clock) as
  `jsonb`, its seat tokens in a `text[]` column with a GIN index, and a `live` flag that is false once the match is
  over. The row is written after every accepted change and before any seat hears of it, so nothing a seat saw is lost.
- **Without `DATABASE_URL`** the server keeps everything in memory, behind the same store interface. That keeps
  `pnpm start` usable on a machine without Postgres; `pnpm test:all` and every real deployment set it.
- **Tests and Postgres.** Each integration test server gets its own new schema in the database at `DATABASE_URL`
  (through the connection's `search_path`), so tests don't see each other's tables and start from an empty database.

## 2026-12-11: Group 2, accounts

- **Passwords** are kept as salted scrypt hashes (Node's `crypto.scrypt`, N = 16384), which run on libuv's thread
  pool, so 20 sign-ups at once finish well inside R45's 10 seconds without blocking the tables.
- **Sign-in tokens** are random 32-byte strings. The server keeps only their SHA-256 hash, in Postgres, so they work
  after a restart (R46), and a password reset deletes the account's tokens (R37). Tokens don't expire otherwise.
- **Emails** are compared after trimming and lower-casing. A sign-up needs an address of the form `a@b.c` and a display
  name; the display name is trimmed and cut to 24 characters, like group 1's. Both answer `400` when missing.
- **No visitor play.** From group 2, `POST /api/bot-tables` needs a sign-in token (R30), and the seat takes the
  account's display name; its `displayName` field is gone. Group 1's tests of that call and of the home page now sign
  up first: R30 replaces group 1's visitor start, and visitor play is a non-goal.
- **Unknown `/api/` addresses** answer `404` even without a sign-in token; `401` is for the calls section 4.4 lists.
- **Email codes** are kept as a SHA-256 hash, one per email and purpose (sign-up or reset); a new code replaces the
  old one and starts its count of wrong tries again. Checking a code is one SQL statement, so two tries at the same
  moment can't both use it or both escape the count. A reset checks the new password's length before the code, so a
  short password doesn't use up the code. A reset also confirms an unconfirmed account: the code reached its email.
- **Password reset for any account.** `/api/password/forgot` sends a code to any account with the email, confirmed
  or not.
- **SMTP** goes through `nodemailer`, with `SMTP_URL` as its connection URL. Without `EMAIL_FROM` the sender is
  `Guandan <no-reply@localhost>`. Emails are in English and Chinese in one text; the code appears once.
- **Turnstile in tests.** `TURNSTILE_VERIFY_URL` (not in the spec) replaces Cloudflare's siteverify address, so tests
  can stand in for Cloudflare without network calls. A siteverify call that fails or times out (10 seconds) counts as a
  refusal: `403`.
- **`GET /api/config`** (no sign-in) tells the pages whether an email provider is set and Turnstile's site key, so the
  pages can show the code steps, the "Forgot password?" link and the widget.
- **The clock** of the accounts (code expiry, the invitation emails' hour) can be replaced in `startServer`, so tests
  can move time forward.

## 2026-12-11: Group 2, private tables

- **Tables that aren't private.** `POST /api/tables` makes a private table unless the body says `"private": false`;
  anyone signed in may join a table that isn't private. Section 4.4's `403` for "private and not invited" implies such
  tables, and they cost nothing more.
- **Before the match starts** the table exists with phase `waiting`; the creator sits in seat 0 and the other seats
  are `"empty"`. Seat tokens connect at once and get the waiting state. `POST .../start` deals the first hand, and the
  table then runs like any other (the next deal after 5 seconds, R15).
- **Invitations** may be sent only before the match starts (`409` after), and only to an existing account (`404`). The
  checks run in this order: sign-in token, Turnstile (with an email provider), the table (`404`), the creator
  (`403`), the invited email (`404`), the match not started (`409`), the hourly limit (`429`). A refused invitation
  counts nothing and invites no one. Inviting the same person again sends another email and counts toward the limit.
- **The limit's count** is kept in Postgres, one row per invitation email; one account's invitations take turns under
  an advisory lock, so two at the same moment can't both pass the 16th.
- **Links in emails** use `PUBLIC_URL` when it is set, otherwise `http://` and the request's `Host` header.
- **`GET /api/tables/<id>`** (not in the spec) gives a private table's page its seats, whether the match started, and
  the caller's seat and seat token. Creators, invited people and seated players may read it; others get `403`.
- **The pages poll.** The private table's page asks for the table every 2 seconds, and the home page asks for the
  invitations every 5 seconds (R44 allows 10), instead of a second live channel next to the seat protocol.

## 2026-12-11: Group 2, matches and ratings

- **Every table records its match** in Postgres: test tables and tables with three bots when they are made, private
  tables when their match starts. So `GET /api/matches/<id>` also answers for test tables.
- **Rated** means four seats of four different accounts that exist. Test tables' `"open"` seats count as
  `{"kind":"user","userId":null}`, so such a match is unrated.
- **Once and only once (R47).** Saving a table whose match is over finishes its match in the same transaction: the
  match row is locked, and only a match still `"playing"` gets its winner and rating changes. Saving again, or a
  restart, changes nothing more.
- **`ratingChanges`** is `[]` until a rated match finishes, and stays `[]` for an unrated one. `winner` is `null`
  while the match plays.
- **Table and match ids** are random (`t` or `m` and 12 hex digits) instead of group 1's counter, so a restarted
  server can't make an id that already exists.

## 2026-12-11: Group 2, AI players

- **One interface.** A model player has one method, `decide(state, signal)`, which answers with a message of the seat
  protocol. An AI player is a seat connection inside the server, like a built-in bot: it reads the same state messages
  and sends the same messages back (R11). Each model name gets one model player per server.
- **`AI_MODEL` unset** means `fake`, so a table with AI players works on a machine without a model.
- **`fake`** answers with Hint's play (pass when following and Hint finds nothing), and in the tribute phases the first
  card that may go. **`fake-illegal`** answers with two cards that make no combination (or no cards, when every pair
  of cards makes one), and in the tribute phases a card that may not go when there is one.
- **Late and illegal answers (R42).** An AI player gives its model 80% of the time left on the turn clock, less 200 ms.
  When the answer is late or isn't a message, or when the server refuses it, the AI player sends the fallback at once:
  a pass when following, its lowest single card by R2.1 when leading, the card R7.3 picks, or the lowest card R7.5
  allows. So the server's turn clock never has to act for an AI player, and the table never waits for one. Like a
  bot, an AI player waits `botDelayMs` (at most half the turn clock) before it acts.
- **The adapter for Anthropic's Messages API** posts to `/v1/messages` with `x-api-key` and
  `anthropic-version: 2023-06-01`. The system prompt explains the rules in short; the user message gives the hand,
  the trick, the cards left and, in the play phase, up to 40 legal answers as JSON. The first JSON object with a
  `type` in the answer's text is the move. Without `ANTHROPIC_API_KEY` each call fails, so the fallback plays.

## 2026-12-11: Group 2, restarts and connections

- **Starting again.** Before it listens, the server takes up every live table from Postgres: bots and AI players sit
  down again and act on the state, and every table with a seat to wait on gets a full turn from that moment, also a
  table that was waiting for a leader whose time had run out (its `timeout` is cleared, and the clock runs out again
  after a full turn). `/health` answers `200` only after that, so every table goes on at once (R46).
- **SIGTERM** (and SIGINT): `/health` answers `503` from that moment, new seat connections are refused, open ones are
  closed with code `1012` ("service restart") so pages reconnect, the work under way on each table finishes and is
  saved, and after one more second of `503` the server stops listening, closes its Postgres pool and exits with 0. A
  timer ends the process after 9 seconds whatever happens.
- **Pings (R48).** A ping on every seat connection every 15 seconds; a connection from which nothing (no pong, no
  message) was heard for 60 seconds is ended. A connection with more than 4 MB waiting to be sent is ended too. Sends
  never wait for a connection, so a seat that stops reading holds up nothing.
- **Restart tests** run the server in its own process from the TypeScript sources through `tsx` (a dev dependency),
  and kill it with SIGKILL or stop it with SIGTERM.

## 2026-12-11: Group 2, web pages

- **The sign-in** is kept in `localStorage` under `guandan.auth` (token and user id). A call that answers `401`
  forgets it, so a page signed out by a password reset shows the signed-out home page.
- **Password boxes** are `<input type="password">` with `role="textbox"`, so section 4.5's "text box Password" is
  found by its role and name while the password stays hidden.
- **After sign-up**, with no email provider the page signs in at once and goes home; with one, it asks for the code
  and signs in once the code is confirmed. With Turnstile set, signing in needs a new check, so the page says the
  account is ready and the person signs in on `/signin`.
- **`/signin?next=/tables/<id>`**: the private table's page sends a signed-out visitor to sign in and back, so the
  link in an invitation email works. Only local paths are followed.
- **Home page, signed in**: the account's display name and rating, "Sign out", the buttons "Start a table with three
  bots" and "Create private table", and the list "Invitations", whose items read "Invited by: <creator's name>".
- **The private table's page** lists the seats in a list named "seats"; the caller's own seat reads "<name> (you)".
  Besides section 4.5's buttons the creator also has "Add bot", for a built-in bot in the lowest empty seat.
- **The table page** shows a person's display name, "bot" or "AI player" next to each other seat's role.
- **Browser tests** run the server with `EMAIL_PROVIDER=test` and `AI_MODEL=fake`, in a new schema of the database at
  `DATABASE_URL` (made by `scripts/create-schema.mjs`), so each run starts from an empty database.
- **Group 1's browser and page tests** of the home page now sign up first, and the check that the display name box
  reads "昵称" moved to `/signup`, where the box now is.

## 2026-12-11: Room voice, the setting

- **Branch.** Room voice is committed to `main` and pushed there, like groups 1 and 2: the session named no other
  branch.
- **The spec.** R54 to R62 are added to `docs/spec.md` as section 2.5; scaling and deployment move to 2.6.
- **`roomVoice`** is kept in the table's lobby record (inside the table's `jsonb`), so it needs no migration and
  survives a restart. A record made before this has no field and counts as no room voice. `POST /api/tables` answers
  `400` when `roomVoice` is there but isn't `true` or `false`. There is no call that changes it (R59).
- **Who has it.** Only tables made with `POST /api/tables` (private or not) can have room voice. Tables with three
  bots and test tables (section 4.3) never do, so the test setup interface keeps its behaviour.
- **The pages learn it** from `roomVoice` in `GET /api/tables/<id>` and from an extra field `roomVoice` in the state
  message, next to the other extra fields; the fields of section 4.2 are unchanged.

## 2026-12-11: Room voice, the relay

- **How voice travels.** Each page at a table with room voice opens a second WebSocket on the server's one port,
  `/voice?token=<seatToken>`, next to the seat protocol's `/ws`, which stays exactly as section 4.2 says. A
  WebSocket passes any proxy that passes WebSocket traffic, and works between any two networks, because both pages
  only talk to the server. Peer-to-peer WebRTC was not chosen: it needs STUN and TURN servers and UDP to cross
  networks, which a proxy for HTTPS and WebSocket only doesn't carry.
- **The relay** (`src/server/voice.ts`) passes each binary message from a page to every other page seated at the same
  table, with one byte in front: the sender's seat. It never sends a page its own voice. It keeps nothing: no voice
  is recorded or stored (a non-goal), and a restart only makes the pages reconnect.
- **Who joins.** Only a seat token of a person's seat (`kind: "user"`) at a table with room voice. The connection is
  closed with `4004` for an unknown token, as on `/ws`, and `4003` for a table without room voice. Bots and AI
  players have no seat token; an outside program connects to `/ws` only, so it never hears or speaks (R61). Once a
  page has joined, the server sends it the text message `{"type":"voice","seat":<seat>}`, so it knows it is heard.
- **Limits.** The relay drops a message larger than 400 bytes (an Opus packet of 60 ms at 32 kbit/s is 240), and
  whatever a page sends beyond 32 kbit/s (a bucket of 4000 bytes that refills at 4000 bytes a second). Voice to a page
  that reads too slowly (64 KB waiting) is dropped, not queued: it is live.
- **Pings and stopping.** Voice connections are pinged and ended like seat connections (R48), and closed with
  `1012` on SIGTERM, so pages reconnect.

## 2026-12-11: Room voice, the pages

- **Sending.** The page takes the microphone with echo cancellation, noise suppression and automatic gain, and
  reads it through an audio worklet at 48 kHz. Frames of 60 ms go through a silence gate: a frame whose RMS level is
  at least 0.01 (about −40 dBFS) opens it, and it stays open 5 frames (300 ms) after the last loud one, so the ends of
  words go too. Only frames while the gate is open and the person isn't muted are encoded, with WebCodecs'
  `AudioEncoder`: Opus, mono, a constant 20 kbit/s, 60 ms frames, which makes packets of 150 bytes. Each is sent as
  one binary WebSocket message, nothing more. With the WebSocket's header and mask that is 158 bytes every 60 ms, about
  21 kbit/s; even with TCP, IP and TLS headers on each packet it stays under 30 kbit/s, inside R62's 32 kbit/s.
  Long frames were chosen over Opus's usual 20 ms because each packet's headers cost the same, and three times fewer
  packets keep the total under the limit.
- **Hearing.** One `AudioDecoder` per speaker; each decoded frame is played as an audio buffer, back to back, 120 ms
  behind the audio clock, through a gain node set to the room volume divided by 100 (R58), to the speakers. When more
  than a second piles up, the backlog is dropped, so the voice stays live. The server never sends a page its own
  voice, so a page can't play it back (R56).
- **Browsers.** Room voice needs `getUserMedia`, an audio worklet and WebCodecs' Opus encoder and decoder. A browser
  without them gets the same alert as a refusal, which says the browser can't send voice: R55 gives no seat without
  the microphone, and such a browser couldn't send its voice anyway.
- **One session for the table's pages.** The voice lives outside the pages, in one object for the browser tab. Pages
  now move with `history.pushState` instead of loading again, so the microphone, the connection and the sound that
  the click started go on from the private table's page to the table page (R56, R60); the browser's back and forward
  buttons work as before. When the person goes to a page that isn't one of that table's, the voice stops: the
  microphone is released and the connection closed.
- **Muting and the volume** are kept per table in `sessionStorage` (`guandan.voice.<tableId>`), so they carry over to
  the table page and also hold after a reload in that tab (R60). A new seat (Create or Join) starts with the
  microphone on and the volume at 100 (R56, R58). Mute disables the microphone's track and sends nothing.
- **After a reload** a seated person's page opens the microphone again by itself. The browser usually doesn't ask
  again for a site it allowed; the sound starts at the person's next click or key, because browsers don't play sound
  before one. When the microphone is refused then, the page shows the alert of R55 with a button "Try again"; the
  person keeps the seat they already have.
- **The server can't check a microphone.** R55 is kept by the pages: "Create private table" and "Join" ask for the
  microphone first and make no call when it is refused. The interface of section 4.4 stays as it was, so outside
  programs and tests can still join through it (R61).
- **Where the controls sit.** On the private table's page under the seats and buttons; on the table page in a row
  below the region "your hand", so no part that R25 and R27 place moves.
- **A group 2 page test changed.** The test of the home page's "Create private table" expected the body
  `{"private":true}`; with R54 the box is checked at first, so the test now unchecks "Room voice" and expects
  `{"private":true,"roomVoice":false}`.

## 2026-12-11: Room voice, the browser tests

- **Chromium's full build.** The browser tests now run Playwright's `chromium` channel (Chromium's full build in its
  new headless mode) instead of the headless shell, because the headless shell has no `getUserMedia`. Every group 1
  and group 2 browser test passes on it unchanged.
- **Fake microphones.** Chromium starts with `--use-fake-device-for-media-stream` and
  `--use-file-for-fake-audio-capture`, reading a sound file that `playwright.config.ts` writes to the temporary
  folder: 1.5 seconds of a voice-like buzz, then 1.5 seconds of silence, looped. So each page both speaks and is
  silent, and the test sees the silence gate at work. Every browser context may use the microphone
  (`permissions: ["microphone"]`), so group 2's test of a private table, now with room voice on at first, runs as
  before; the test of a refusal makes a context without that leave.
- **What the test checks.** The page counts its voice in `window.__roomVoice`: packets and bytes sent, frames the
  gate kept back, and per seat the packets received, the samples played and their loudest sample; `outputPeak()` reads
  the loudest sample at the speakers after the room volume. The browser test seats two people on the private table's
  page, and checks that each one's voice is received, decoded and played at the other's page and never at their own,
  that a page sends at most 32 kbit/s and nothing in the silences, that Mute stops a person's voice at the other page
  while they still hear, that unmuting brings it back, that volume 0 sends nothing to the speakers, and that muting
  and the volume carry over to the table page, where the voice goes on.

## 2026-12-11: Group 3, copies on one database

- **Branch.** Group 3 is committed to `main` and pushed there, like the groups before: the session named no other
  branch, and the kit's CI runs on pushes to `main`.
- **One owner per table.** Each table's row has an `owner` (a copy's name) and an `epoch`. The owner runs the table from
  memory, as one server did in group 2: it checks moves, runs the clock, deals and moves the bots and AI players. It
  writes the table only with `WHERE owner = me AND epoch = mine`; when that writes nothing, another copy has taken the
  table, and this copy drops it at once: no timers, no bots, no more messages, and its connections close with `1012`
  so the pages reconnect (R68, R72). Each move is still saved as the whole table record (group 2's design), which
  keeps one code path for one copy and for many.
- **Heartbeats are leases.** Each copy writes a row in `copies` every second: name, address, `cpu`, `memory`, tables
  and whether it is stopping. A copy whose heartbeat is older than 6 seconds (by the database's clock, so the copies'
  clocks don't matter) has lost its tables: every second each copy takes up to 50 tables that have no owner or a lost
  one, with a new epoch, and any copy takes such a table at once when a request or a connection for it arrives. The
  seat whose turn it was gets a full turn from that moment, as after a restart in group 2. 6 seconds leaves room for
  pages to come back within R67's 15 seconds, and is long enough that a copy under load doesn't lose its tables by a
  late beat; a copy that does is safe anyway, because of the epoch.
- **Each beat also checks** the epochs of the tables the copy runs, so a copy that wakes from a freeze drops the
  tables other copies took before it acts on them (R72).
- **Any copy answers any request (R50).** Requests about one table (`/api/tables/<id>/...`, `/test/tables/<id>/deck`,
  `start` and `state`) are passed on over HTTP to the copy that runs the table, with the header `x-guandan-hop` so they
  aren't passed on again. A seat's connection (`/ws`) and a page's voice (`/voice`) are passed on byte for byte: the
  copy opens a TCP connection to the owner, sends it the upgrade request, and joins the two sockets. So the seat
  protocol is exactly section 4.2's, every move goes out from one copy, close codes such as `4001` reach the client
  unchanged, and the voice of one table meets in one relay. The `moved` message of section 4.2 is not used, but the
  proxy honours `copy=` anyway.
- **When the owner can't be reached** (killed, frozen, or its network gone), the copy holds the request or the
  connection, and tries again every half second, for up to 15 seconds: until the owner answers, or its lease runs out
  and this copy takes the table. So a page that reconnects early doesn't fail; it gets the table as soon as it goes on.
  A copy closes the connections it passed on to a copy whose heartbeat is lost.
- **Placement (R64).** A new table (`POST /api/tables`, `/api/bot-tables`, `/test/tables`) goes to the copy, among those
  with a recent heartbeat that aren't stopping and aren't busy, with the fewest live tables as the database counts
  them (a placed table is counted from the moment it is written), plus the tables this copy sent there in the last 3
  seconds that may not be written yet. Ties stay on the copy that got the request. The request is passed on to that
  copy, which makes the table. When every copy is busy: `503 {"error":"busy","message":"Every server is busy. Try
  again shortly."}`.
- **A copy's name** is `COPY_NAME`, or the host name (in Docker, the container's). Its address for the other copies is
  `COPY_ADDRESS`, or `http://<its first non-loopback IPv4 address>:<PORT>`, which in Compose is the container's address
  on the network.
- **R70.** All connections to a seat end at the table's copy, so it closes the older one with `4001` when a newer one
  arrives, and sends it nothing more. Group 1 allowed several; one test that used two connections with one seat token
  now uses another seat for its watcher.
- **SIGTERM (R67).** The copy answers `503` at `/health` and to every other request (with `x-guandan-stopping: 1`, so
  the proxy tries another copy) and to new WebSocket upgrades, marks itself stopping in its heartbeat, finishes the
  work under way, gives up its tables (owner none, epoch + 1), then closes its connections with `1012`. The pages
  reconnect through the proxy, and the copy that gets them takes the tables at once.
- **Startup.** A copy listens first and answers `503` until it has written its heartbeat and taken back the tables
  that a copy of its name ran (a restart, as in R46); then `/health` answers `200`.
- **Test emails (R71).** With `EMAIL_PROVIDER=test` and a database, each email is kept in a table `test_emails`, so
  `GET /test/emails` on any copy answers what every copy sent. Without a database they stay in memory, as before.
- **The load (R63).** In a container with cgroup v2, `cpu` is `usage_usec` of `cpu.stat` over the last 5 seconds,
  divided by the limit in `cpu.max` (or the machine's CPUs when it says `max`), and `memory` is `memory.current` less
  `inactive_file` (page cache Linux drops at once, as `docker stats` counts it) over `memory.max` (or the machine's
  memory). Cgroup v1's files are read the same way. Outside a container, the machine's: `/proc/stat` and
  `MemAvailable` in `/proc/meminfo`. The copy reads the CPU once a second.
- **Tests and the load.** Tests run many servers and browsers on one machine at once, which would make every copy
  busy. So the test servers report a fixed load: `fixedLoad` in `startServer`, or `GUANDAN_FIXED_LOAD=<cpu>,<memory>`
  for a process (not in the spec; a real deployment never sets it). With `TEST_MODE=1`, `POST /test/load` with
  `{"cpu","memory"}` sets a copy's load by hand, and `{}` measures again; the tests of R64 and R65 use it.
- **The proxy** is the product's own, in `src/proxy/`, built into the same image and started with
  `node dist/proxy/main.js`. It needs nothing but Node, finds copies that `--scale` adds or removes by asking Docker's
  DNS for every address of the service name each second (`UPSTREAMS=dns:server:3000`; `pnpm start:cluster` gives it a
  list of `host:port`), knows each copy's name from its `/health`, and passes WebSocket connections on as bytes after
  the copy's `101`. A request goes to the ready copies in turn; a copy that can't be reached, or answers `503` with
  `x-guandan-stopping` (or `503` to an upgrade), is skipped and the next one tried, so the proxy carries a copy's
  SIGTERM with no failed request. A copy that misses two checks in a row (1 second each) is lost: the proxy closes the
  connections it carries to it, so pages reconnect to a live copy, also when the copy is frozen rather than dead (R72).
  `copy=<name>` sends a connection to the named copy when it is ready.
- **`pnpm start:cluster`** (`scripts/cluster.mjs`) starts `CLUSTER_COPIES` copies (2) on free ports, named
  `<host name>-1`, `<host name>-2`, since two processes on one machine share a host name, and the proxy on `PORT`. It runs
  the built `dist/`; with `CLUSTER_SOURCE=1` it runs the TypeScript sources through `tsx`, which the integration tests
  use so they need no build. It prints `copy <name> pid <pid> port <port>` for each copy, so a test can stop, kill or
  freeze (SIGSTOP) one, and stops them all on SIGTERM.
- **Pages reconnect sooner.** The table page and the voice wait 250 ms × 2^tries, with a random half, but at most 5
  seconds (group 2 allowed 10), so a page is back soon after its table goes on through another copy (R67).
- **Pings a page can see.** Browsers answer WebSocket pings but don't show them to the page, so the page sends
  `{"type":"ping"}` every 15 seconds and the server answers that connection alone with `{"type":"pong"}` (an addition to
  section 4.2's messages, which change nothing for programs that never send it). A page that hears nothing at all for
  40 seconds closes the connection and opens a new one.
- **A seat taken by a newer connection** (`4001`, R70): the page doesn't reconnect, so two windows don't take the seat
  from each other forever; it says "This seat is open in another window." (这个座位已在另一个窗口打开。).

## 2026-12-11: Group 3, Docker and deployment

- **The image.** `node:22-bookworm-slim`, in stages: one installs every dependency and builds `dist/` (server, proxy and
  web table), one installs only the production dependencies, and the last copies both and runs as the user `node`.
  pnpm is installed with npm at the version the repository uses, rather than through corepack, whose signing keys
  have broken builds before. `.dockerignore` keeps `node_modules`, `dist` and test output out of the build context.
- **`compose.yaml`.** `db` is `postgres:16` with a named volume and a `pg_isready` health check; `server` is built from
  the `Dockerfile`, with two replicas, every setting of section 4.1 from the environment with a default, a health
  check on `/health`, and `stop_grace_period: 15s` (a copy stops within 10 seconds of SIGTERM); `proxy` is built from
  the same `Dockerfile` (a built service may not name an image) and runs `node dist/proxy/main.js` on port 8080. The
  database's user and name are `guandan`, its password `${POSTGRES_PASSWORD:-guandan}`.
- **No restart policy on `server`.** A copy that Docker brings back at once under the same host name would take its
  own tables back before another copy could, which hides R67's hand-over; `db` and `proxy` restart. `DEPLOY.md` adds
  `restart: unless-stopped` for the copies in an override file on a real server.
- **`DEPLOY.md`** covers one Linux server at any provider: the machine, Docker and Caddy, the settings in `.env`, the
  bundled database or a managed one, backups with `pg_dump`, HTTPS through Caddy (the microphone needs `https://`),
  scaling with `--scale`, and moving to a new version with `git pull`, `build` and `up -d`, with a short pause since
  old and new versions don't run side by side (a non-goal).
