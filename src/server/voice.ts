/** One page's voice connection, as the relay sees it. */
export interface VoiceConn {
  send(data: Buffer): void;
  close?(code: number, reason: string): void;
}

/** The largest voice packet the relay passes on: an Opus packet of 60 ms at 32 kbit/s is 240 bytes. */
export const MAX_VOICE_PACKET = 400;
/** R62: at most 32 kbit/s from one page. */
export const VOICE_BYTES_PER_SECOND = 4000;

interface Member {
  tableId: string;
  seat: number;
  /** Bytes the page may still send now; refills at VOICE_BYTES_PER_SECOND, up to one second's worth. */
  allowance: number;
  at: number;
}

/**
 * Room voice (R56, R62): passes each page's voice packets to the other pages seated at the same table, each with the
 * sender's seat in front. It never sends a page its own voice, and drops what is too large or too fast.
 */
export class VoiceRelay {
  private members = new Map<VoiceConn, Member>();
  private rooms = new Map<string, Set<VoiceConn>>();

  constructor(private now: () => number = Date.now) {}

  join(conn: VoiceConn, tableId: string, seat: number) {
    this.members.set(conn, { tableId, seat, allowance: VOICE_BYTES_PER_SECOND, at: this.now() });
    let room = this.rooms.get(tableId);
    if (!room) this.rooms.set(tableId, (room = new Set()));
    room.add(conn);
  }

  /** Closes every page's voice at a table, as the table moves to another copy. */
  closeRoom(tableId: string, code: number) {
    for (const conn of [...(this.rooms.get(tableId) ?? [])]) {
      this.leave(conn);
      conn.close?.(code, "the table moved");
    }
  }

  leave(conn: VoiceConn) {
    const m = this.members.get(conn);
    if (!m) return;
    this.members.delete(conn);
    const room = this.rooms.get(m.tableId)!;
    room.delete(conn);
    if (room.size === 0) this.rooms.delete(m.tableId);
  }

  /** A voice packet from a page. */
  relay(conn: VoiceConn, packet: Buffer) {
    const m = this.members.get(conn);
    if (!m || packet.length === 0 || packet.length > MAX_VOICE_PACKET) return;
    const now = this.now();
    m.allowance = Math.min(VOICE_BYTES_PER_SECOND, m.allowance + ((now - m.at) / 1000) * VOICE_BYTES_PER_SECOND);
    m.at = now;
    if (packet.length > m.allowance) return;
    m.allowance -= packet.length;
    const out = Buffer.concat([Buffer.from([m.seat]), packet]);
    for (const other of this.rooms.get(m.tableId)!) if (other !== conn) other.send(out);
  }
}
