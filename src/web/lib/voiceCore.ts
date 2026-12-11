/** Room voice's settings and the parts of it that need no browser (R56 to R58, R62). */

export const SAMPLE_RATE = 48_000;
/** Each voice packet holds 60 ms of speech: fewer, larger packets cost less in headers. */
export const FRAME_MS = 60;
export const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000;
/** Opus at a constant 20 kbit/s: 150 bytes a packet, under R62's 32 kbit/s with every header counted. */
export const OPUS_BITRATE = 20_000;

/** The bytes one packet costs on the WebSocket: the frame's header (2 or 4 bytes) and the client's mask (4). */
export function sentBytes(packetBytes: number): number {
  return packetBytes + (packetBytes > 125 ? 4 : 2) + 4;
}

/** The bits a second a page sends while its person speaks, for packets of this size. */
export function sendBitsPerSecond(packetBytes: number): number {
  return (sentBytes(packetBytes) * 8 * 1000) / FRAME_MS;
}

/** Joins the audio worklet's blocks of samples into frames of FRAME_SAMPLES. */
export class Framer {
  private buf: Float32Array<ArrayBuffer> = new Float32Array(FRAME_SAMPLES);
  private fill = 0;

  push(block: Float32Array): Float32Array<ArrayBuffer>[] {
    const out: Float32Array<ArrayBuffer>[] = [];
    let i = 0;
    while (i < block.length) {
      const n = Math.min(block.length - i, FRAME_SAMPLES - this.fill);
      this.buf.set(block.subarray(i, i + n), this.fill);
      this.fill += n;
      i += n;
      if (this.fill === FRAME_SAMPLES) {
        out.push(this.buf);
        this.buf = new Float32Array(FRAME_SAMPLES);
        this.fill = 0;
      }
    }
    return out;
  }
}

export function rms(frame: Float32Array): number {
  let sum = 0;
  for (const v of frame) sum += v * v;
  return frame.length ? Math.sqrt(sum / frame.length) : 0;
}

/**
 * Tells speech from silence, so a page sends nothing while its person is silent (R62). It opens on the first frame
 * louder than the threshold and stays open for a few frames after the last one, so the ends of words go too.
 */
export class VoiceGate {
  private left = 0;

  constructor(
    private threshold = 0.01,
    private hangoverFrames = 5,
  ) {}

  decide(frame: Float32Array): boolean {
    if (rms(frame) >= this.threshold) {
      this.left = this.hangoverFrames;
      return true;
    }
    if (this.left > 0) {
      this.left -= 1;
      return true;
    }
    return false;
  }
}

/** R58: the slider's value, 0 to 100, is the share of full volume. */
export function volumeGain(value: number): number {
  if (Number.isNaN(value)) return 1;
  return Math.min(100, Math.max(0, value)) / 100;
}

/** A packet from the server: the speaker's seat, then the Opus packet. */
export function parseIncoming(data: ArrayBuffer): { seat: number; payload: Uint8Array } | null {
  const bytes = new Uint8Array(data);
  if (bytes.length < 2 || bytes[0] > 3) return null;
  return { seat: bytes[0], payload: bytes.subarray(1) };
}

/** How far behind the clock a speaker's voice plays, so packets that come a little late still play in order. */
export const PLAYOUT_DELAY_S = 0.12;
/** When more than this is waiting to play, the backlog is dropped, so the voice stays live. */
const MAX_BACKLOG_S = 1;

/** Schedules one speaker's frames back to back on the audio clock. */
export class Playout {
  private at = 0;

  /** When the next frame, of this many seconds, should start, given the audio clock's time now. */
  next(now: number, duration: number): number {
    if (this.at < now + 0.02 || this.at > now + MAX_BACKLOG_S) this.at = now + PLAYOUT_DELAY_S;
    const start = this.at;
    this.at += duration;
    return start;
  }
}
