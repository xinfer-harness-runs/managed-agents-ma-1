import type http from "node:http";
import { HttpError, badRequest } from "./http.js";
import { normalEmail } from "./accounts.js";
import { invitationEmail, type Mailer } from "./mail.js";
import { checkTurnstile, type TurnstileSettings } from "./turnstile.js";
import type { TableService } from "./tables.js";
import { hasRoomVoice, type SeatRecord, type Store, type TableRecord, type User } from "./store.js";

export interface LobbyOptions {
  mailer: Mailer | null;
  turnstile: TurnstileSettings | null;
  clock: () => number;
  /** The address the product is served at, for links in emails; else taken from the request. */
  publicUrl?: string;
}

const notFound = () => new HttpError(404, "notFound", "No such table.");
const notCreator = () => new HttpError(403, "notCreator", "Only the table's creator can do this.");

/** A seat as the private table's page shows it. */
function seatView(s: SeatRecord) {
  const kind = s.kind === "open" ? "user" : s.kind;
  return { kind, userId: s.userId ?? null, name: s.kind === "user" || s.kind === "open" ? s.name : null };
}

/** Private tables: creating, inviting, joining, filling seats and starting the match (R31, R32, R39, R44). */
export class Lobby {
  constructor(
    private tables: TableService,
    private store: Store,
    private opts: LobbyOptions,
  ) {}

  async create(user: User, body: Record<string, unknown>) {
    if (body.roomVoice !== undefined && typeof body.roomVoice !== "boolean") throw badRequest("roomVoice is true or false.");
    const created = await this.tables.create({
      seats: [
        { kind: "user", userId: user.id, name: user.displayName },
        { kind: "empty" },
        { kind: "empty" },
        { kind: "empty" },
      ],
      lobby: { private: body.private !== false, creatorId: user.id, started: false, invited: [], roomVoice: body.roomVoice !== false },
    });
    return { tableId: created.tableId, seat: 0, seatToken: created.seatTokens[0]! };
  }

  private async lobbyTable(id: string): Promise<TableRecord & { lobby: NonNullable<TableRecord["lobby"]> }> {
    const rec = await this.tables.record(id);
    if (!rec || !rec.lobby) throw notFound();
    return rec as TableRecord & { lobby: NonNullable<TableRecord["lobby"]> };
  }

  /** Runs a change on a lobby table; the change checks and throws before it changes anything. */
  private async change<T>(id: string, fn: (rec: TableRecord & { lobby: NonNullable<TableRecord["lobby"]> }) => T): Promise<T> {
    const out = await this.tables.update(id, (rec) => {
      if (!rec.lobby) throw notFound();
      return fn(rec as TableRecord & { lobby: NonNullable<TableRecord["lobby"]> });
    });
    if (!out) throw notFound();
    return out.value;
  }

  async invite(user: User, id: string, body: Record<string, unknown>, req: http.IncomingMessage) {
    if (this.opts.mailer && this.opts.turnstile) await checkTurnstile(this.opts.turnstile, body.turnstileToken);
    const rec = await this.lobbyTable(id);
    if (rec.lobby.creatorId !== user.id) throw notCreator();
    const guest = await this.store.userByEmail(normalEmail(body.email));
    if (!guest) throw new HttpError(404, "noAccount", "No account has this email.");
    if (rec.lobby.started) throw new HttpError(409, "started", "The match has started.");
    if (this.opts.mailer && !(await this.store.takeInviteEmail(user.id, this.opts.clock()))) {
      throw new HttpError(429, "tooManyInvitations", "You have sent 16 invitations in the last hour. Try again later.");
    }
    await this.change(id, (r) => {
      if (!r.lobby.invited.includes(guest.id)) r.lobby.invited.push(guest.id);
    });
    await this.store.addInvitation(id, guest.id, user.id, this.opts.clock());
    if (this.opts.mailer) {
      const base = this.opts.publicUrl ?? "http://" + (req.headers.host ?? "localhost");
      const url = base.replace(/\/+$/, "") + "/tables/" + encodeURIComponent(id);
      await this.opts.mailer.send(invitationEmail(guest.email, user.displayName, url));
    }
  }

  async join(user: User, id: string) {
    return this.change(id, (rec) => {
      const mine = rec.seats.findIndex((s) => s.kind === "user" && s.userId === user.id);
      if (mine >= 0) return { seat: mine, seatToken: rec.seats[mine].token! };
      if (rec.lobby.private && !rec.lobby.invited.includes(user.id)) {
        throw new HttpError(403, "notInvited", "Only invited players can join this table.");
      }
      const free = rec.seats.findIndex((s) => s.kind === "empty");
      if (free < 0 || rec.lobby.started) throw new HttpError(409, "full", "The table is full.");
      rec.seats[free] = { kind: "user", userId: user.id, name: user.displayName, token: this.tables.newSeatToken() };
      return { seat: free, seatToken: rec.seats[free].token! };
    });
  }

  async fillSeat(user: User, id: string, seatText: string, body: Record<string, unknown>) {
    const seat = Number(seatText);
    if (!Number.isInteger(seat) || seat < 0 || seat > 3) throw badRequest("A seat is 0 to 3.");
    if (body.kind !== "bot" && body.kind !== "model") throw badRequest('kind is "bot" or "model".');
    const kind = body.kind;
    await this.change(id, (rec) => {
      if (rec.lobby.creatorId !== user.id) throw notCreator();
      if (rec.seats[seat].kind !== "empty" || rec.lobby.started) throw new HttpError(409, "taken", "The seat is taken.");
      rec.seats[seat] = { kind, token: null, name: null };
    });
  }

  async start(user: User, id: string) {
    return this.change(id, (rec) => {
      if (rec.lobby.creatorId !== user.id) throw notCreator();
      if (rec.lobby.started) throw new HttpError(409, "started", "The match has started.");
      if (rec.seats.some((s) => s.kind === "empty")) throw new HttpError(409, "notFull", "Fill all four seats first.");
      rec.lobby.started = true;
      return { matchId: rec.matchId };
    });
  }

  /** The table as its page shows it before the match starts. */
  async view(user: User, id: string) {
    const rec = await this.lobbyTable(id);
    const seat = rec.seats.findIndex((s) => s.kind === "user" && s.userId === user.id);
    const invited = rec.lobby.invited.includes(user.id);
    const creator = rec.lobby.creatorId === user.id;
    if (rec.lobby.private && seat < 0 && !invited) throw new HttpError(403, "notInvited", "You aren't invited to this table.");
    return {
      tableId: rec.id,
      matchId: rec.matchId,
      private: rec.lobby.private,
      creatorId: rec.lobby.creatorId,
      started: rec.lobby.started,
      roomVoice: hasRoomVoice(rec),
      seats: rec.seats.map(seatView),
      you: { seat: seat >= 0 ? seat : null, seatToken: seat >= 0 ? rec.seats[seat].token : null, creator, invited },
    };
  }

  invitations(user: User) {
    return this.store.invitationsFor(user.id);
  }
}
