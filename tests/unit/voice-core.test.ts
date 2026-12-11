import { describe, it, expect } from "vitest";
import {
  FRAME_SAMPLES,
  FRAME_MS,
  OPUS_BITRATE,
  Framer,
  VoiceGate,
  Playout,
  rms,
  sentBytes,
  volumeGain,
  parseIncoming,
  sendBitsPerSecond,
} from "../../src/web/lib/voiceCore.js";

const tone = (amp: number, n = FRAME_SAMPLES) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(i / 7));
const silence = (n = FRAME_SAMPLES) => new Float32Array(n);

describe("the frames of room voice", () => {
  it("are 60 ms at 48 kHz", () => {
    expect(FRAME_MS).toBe(60);
    expect(FRAME_SAMPLES).toBe(2880);
  });

  it("the framer joins the audio worklet's blocks of 128 samples into whole frames", () => {
    const f = new Framer();
    const out: Float32Array[] = [];
    for (let i = 0; i < 45; i++) out.push(...f.push(Float32Array.from({ length: 128 }, (_, j) => i * 128 + j)));
    // 45 × 128 = 5760 samples: two frames.
    expect(out).toHaveLength(2);
    expect(out[0][0]).toBe(0);
    expect(out[0][2879]).toBe(2879);
    expect(out[1][0]).toBe(2880);
    expect(out[1][2879]).toBe(5759);
    // A block that spans frames is split.
    expect(f.push(new Float32Array(3000))).toHaveLength(1);
  });

  it("rms measures a frame's loudness", () => {
    expect(rms(silence())).toBe(0);
    expect(rms(Float32Array.from([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
  });
});

describe("the gate sends no voice while the person is silent (R62)", () => {
  it("stays shut in silence and in faint noise", () => {
    const g = new VoiceGate();
    for (let i = 0; i < 50; i++) expect(g.decide(silence())).toBe(false);
    for (let i = 0; i < 50; i++) expect(g.decide(tone(0.003))).toBe(false);
  });

  it("opens at once on speech, and shuts after a short pause between words", () => {
    const g = new VoiceGate();
    expect(g.decide(tone(0.2))).toBe(true);
    expect(g.decide(tone(0.2))).toBe(true);
    // The hangover keeps the ends of words: 5 frames (300 ms) after the last loud frame.
    const after = Array.from({ length: 8 }, () => g.decide(silence()));
    expect(after).toEqual([true, true, true, true, true, false, false, false]);
    expect(g.decide(tone(0.2))).toBe(true);
  });
});

describe("what a page sends for its voice (R62)", () => {
  it("counts each packet with its WebSocket frame's header and mask", () => {
    expect(sentBytes(100)).toBe(106);
    expect(sentBytes(150)).toBe(158);
  });

  it("stays under 32 kbit/s while the person speaks, even counting TCP, IP and TLS", () => {
    // Opus at 20 kbit/s in 60 ms frames: 150 bytes a packet.
    const packet = (OPUS_BITRATE / 8) * (FRAME_MS / 1000);
    expect(packet).toBe(150);
    expect(sendBitsPerSecond(packet)).toBeLessThanOrEqual(22_000);
    // 40 bytes of TCP and IP headers and about 29 of TLS records on each packet still fit.
    expect(((sentBytes(packet) + 69) * 8 * 1000) / FRAME_MS).toBeLessThanOrEqual(32_000);
  });
});

describe("playing the room's voice", () => {
  it("volume is the share of full volume, 0 to 100 (R58)", () => {
    expect(volumeGain(100)).toBe(1);
    expect(volumeGain(50)).toBe(0.5);
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(140)).toBe(1);
    expect(volumeGain(-3)).toBe(0);
    expect(volumeGain(Number.NaN)).toBe(1);
  });

  it("reads the speaker's seat in front of each packet", () => {
    const buf = Uint8Array.from([2, 10, 11, 12]).buffer;
    const p = parseIncoming(buf)!;
    expect(p.seat).toBe(2);
    expect([...p.payload]).toEqual([10, 11, 12]);
    expect(parseIncoming(new Uint8Array([1]).buffer)).toBeNull();
    expect(parseIncoming(new Uint8Array([7, 1]).buffer)).toBeNull();
  });

  it("plays frames back to back, a little behind, and catches up when it falls far behind", () => {
    const p = new Playout();
    const first = p.next(10, 0.06);
    expect(first).toBeCloseTo(10.12);
    expect(p.next(10.01, 0.06)).toBeCloseTo(10.18);
    expect(p.next(10.02, 0.06)).toBeCloseTo(10.24);
    // After a pause, it starts again a little behind the clock.
    expect(p.next(20, 0.06)).toBeCloseTo(20.12);
    // When frames pile up more than a second ahead, it drops the backlog.
    const starts = Array.from({ length: 30 }, () => p.next(20, 0.06));
    expect(Math.max(...starts)).toBeLessThanOrEqual(21);
    expect(starts.filter((s) => Math.abs(s - 20.12) < 1e-9).length).toBeGreaterThan(0);
  });
});
