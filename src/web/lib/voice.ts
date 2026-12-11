import { FRAME_MS, FRAME_SAMPLES, Framer, OPUS_BITRATE, Playout, SAMPLE_RATE, VoiceGate, parseIncoming, sentBytes, volumeGain } from "./voiceCore.js";

/**
 * Room voice in the browser (R55 to R62). One session at a time, for the table whose pages are open. It lives
 * outside the pages, so it goes on when the private table's page moves to the table page (R60).
 *
 * Sending: microphone → audio worklet → frames of 60 ms → silence gate → Opus encoder (WebCodecs) → WebSocket
 * /voice. Receiving: WebSocket → one Opus decoder per speaker → audio buffers played back to back → the room's
 * volume → the speakers.
 */

export type VoiceStatus = "off" | "starting" | "on" | "denied" | "unsupported";

export interface VoiceSnapshot {
  tableId: string | null;
  status: VoiceStatus;
  muted: boolean;
  volume: number;
}

/** Counts for tests and for looking at a page's voice by hand: `window.__roomVoice`. */
export interface VoiceStats {
  joined: boolean;
  sentPackets: number;
  /** Everything sent for the voice: each packet with its WebSocket header and mask. */
  sentBytes: number;
  /** Frames the silence gate kept back. */
  silentFrames: number;
  /** Packets received from each seat. */
  received: number[];
  /** Samples played for each seat, and the loudest of them. */
  played: number[];
  peaks: number[];
  /** The loudest sample the room's voices reached the speakers with, after the room volume, since the last read. */
  outputPeak(): number;
}

const CAPTURE_WORKLET = `
class RoomVoiceCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("room-voice-capture", RoomVoiceCapture);
`;

const PREFS_KEY = "guandan.voice.";

/** Muting and the room volume are kept per table for this browser tab, so they carry over between pages (R60). */
function loadPrefs(tableId: string): { muted: boolean; volume: number } {
  try {
    const p = JSON.parse(sessionStorage.getItem(PREFS_KEY + tableId) ?? "null");
    if (p && typeof p.muted === "boolean" && typeof p.volume === "number") return p;
  } catch {
    // Unreadable prefs count as none.
  }
  return { muted: false, volume: 100 };
}

function savePrefs(tableId: string, p: { muted: boolean; volume: number }) {
  try {
    sessionStorage.setItem(PREFS_KEY + tableId, JSON.stringify(p));
  } catch {
    // The prefs then hold for this page only.
  }
}

function supported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof AudioContext !== "undefined" &&
    typeof AudioWorkletNode !== "undefined" &&
    typeof AudioEncoder !== "undefined" &&
    typeof AudioDecoder !== "undefined"
  );
}

/** The microphone and the sound, opened by a click (R55). */
interface Media {
  ctx: AudioContext;
  stream: MediaStream;
}

interface Speaker {
  decoder: AudioDecoder;
  playout: Playout;
  timestamp: number;
}

class Session {
  private ws: WebSocket | null = null;
  private stopped = false;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private encoder: AudioEncoder | null = null;
  private gate = new VoiceGate();
  private framer = new Framer();
  private sending = false;
  private timestamp = 0;
  private speakers = new Map<number, Speaker>();
  private master: GainNode;
  private analyser: AnalyserNode;
  private nodes: AudioNode[] = [];

  constructor(
    readonly tableId: string,
    readonly token: string,
    private media: Media,
    private owner: VoiceManager,
  ) {
    const { ctx } = media;
    this.master = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.master.connect(this.analyser);
    this.analyser.connect(ctx.destination);
  }

  async start() {
    const { ctx, stream } = this.media;
    this.applyMute();
    this.applyVolume();
    const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: "application/javascript" }));
    await ctx.audioWorklet.addModule(url);
    if (this.stopped) return;
    const source = ctx.createMediaStreamSource(stream);
    const capture = new AudioWorkletNode(ctx, "room-voice-capture", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    // The worklet's output is silent; it is connected so the audio graph keeps it running.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    source.connect(capture).connect(sink).connect(ctx.destination);
    this.nodes.push(source, capture, sink);
    capture.port.onmessage = (ev: MessageEvent<Float32Array>) => {
      for (const frame of this.framer.push(ev.data)) this.frame(frame);
    };
    this.encoder = new AudioEncoder({
      output: (chunk) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        this.send(bytes);
      },
      error: () => {
        this.encoder = null;
      },
    });
    this.encoder.configure({
      codec: "opus",
      sampleRate: SAMPLE_RATE,
      numberOfChannels: 1,
      bitrate: OPUS_BITRATE,
      bitrateMode: "constant",
      opus: { frameDuration: FRAME_MS * 1000, application: "voip" },
    } as AudioEncoderConfig);
    this.connect();
  }

  /** One frame of the microphone: encoded and sent while the person speaks and isn't muted (R57, R62). */
  private frame(frame: Float32Array<ArrayBuffer>) {
    const speaking = !this.owner.muted && this.gate.decide(frame);
    if (!speaking || !this.encoder) {
      if (this.sending) void this.encoder?.flush().catch(() => undefined);
      this.sending = false;
      if (!this.owner.muted) this.owner.stats.silentFrames += 1;
      return;
    }
    this.sending = true;
    const data = new AudioData({
      format: "f32",
      sampleRate: SAMPLE_RATE,
      numberOfFrames: FRAME_SAMPLES,
      numberOfChannels: 1,
      timestamp: this.timestamp,
      data: frame,
    });
    this.timestamp += FRAME_MS * 1000;
    this.encoder.encode(data);
    data.close();
  }

  private send(bytes: Uint8Array) {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || !this.owner.stats.joined || this.owner.muted) return;
    ws.send(bytes);
    this.owner.stats.sentPackets += 1;
    this.owner.stats.sentBytes += sentBytes(bytes.length);
  }

  private connect() {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(scheme + "://" + location.host + "/voice?token=" + encodeURIComponent(this.token));
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onmessage = (ev: MessageEvent) => {
      if (typeof ev.data === "string") {
        if (JSON.parse(ev.data).type === "voice") {
          this.tries = 0;
          this.owner.stats.joined = true;
        }
        return;
      }
      const packet = parseIncoming(ev.data as ArrayBuffer);
      if (packet) this.hear(packet.seat, packet.payload);
    };
    ws.onclose = (ev: CloseEvent) => {
      this.owner.stats.joined = false;
      if (this.stopped || ev.code === 4003 || ev.code === 4004) return;
      // Reconnect after a growing, random wait, like the seat connection.
      this.tries += 1;
      this.timer = setTimeout(() => this.connect(), Math.min(10000, 500 * 2 ** this.tries) * (0.5 + Math.random() / 2));
    };
  }

  private hear(seat: number, payload: Uint8Array) {
    this.owner.stats.received[seat] += 1;
    let s = this.speakers.get(seat);
    if (!s) {
      const decoder = new AudioDecoder({ output: (data) => this.play(seat, data), error: () => this.speakers.delete(seat) });
      decoder.configure({ codec: "opus", sampleRate: SAMPLE_RATE, numberOfChannels: 1 });
      s = { decoder, playout: new Playout(), timestamp: 0 };
      this.speakers.set(seat, s);
    }
    s.decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: s.timestamp, data: payload }));
    s.timestamp += FRAME_MS * 1000;
  }

  private play(seat: number, data: AudioData) {
    const { ctx } = this.media;
    const s = this.speakers.get(seat);
    if (this.stopped || !s) return data.close();
    const buffer = ctx.createBuffer(1, data.numberOfFrames, data.sampleRate);
    const samples = new Float32Array(data.numberOfFrames);
    data.copyTo(samples, { planeIndex: 0, format: "f32-planar" });
    data.close();
    buffer.copyToChannel(samples, 0);
    let peak = 0;
    for (const v of samples) peak = Math.max(peak, Math.abs(v));
    const stats = this.owner.stats;
    stats.played[seat] += samples.length;
    stats.peaks[seat] = Math.max(stats.peaks[seat], peak);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.master);
    src.start(s.playout.next(ctx.currentTime, buffer.duration));
  }

  outputPeak(): number {
    const buf = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    return peak;
  }

  applyMute() {
    for (const track of this.media.stream.getAudioTracks()) track.enabled = !this.owner.muted;
  }

  applyVolume() {
    this.master.gain.value = volumeGain(this.owner.volume);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.ws?.close();
    if (this.encoder && this.encoder.state !== "closed") this.encoder.close();
    for (const s of this.speakers.values()) if (s.decoder.state !== "closed") s.decoder.close();
    for (const n of this.nodes) n.disconnect();
    for (const track of this.media.stream.getTracks()) track.stop();
    void this.media.ctx.close().catch(() => undefined);
  }
}

/** The page's one room voice. */
export class VoiceManager {
  private session: Session | null = null;
  /** Opened by a click, not yet given to a table. */
  private pending: Media | null = null;
  private listeners = new Set<() => void>();
  private snap: VoiceSnapshot = { tableId: null, status: "off", muted: false, volume: 100 };
  stats: VoiceStats = this.freshStats();

  get muted() {
    return this.snap.muted;
  }

  get volume() {
    return this.snap.volume;
  }

  private freshStats(): VoiceStats {
    return {
      joined: false,
      sentPackets: 0,
      sentBytes: 0,
      silentFrames: 0,
      received: [0, 0, 0, 0],
      played: [0, 0, 0, 0],
      peaks: [0, 0, 0, 0],
      outputPeak: () => this.session?.outputPeak() ?? 0,
    };
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  snapshot = () => this.snap;

  private set(change: Partial<VoiceSnapshot>) {
    this.snap = { ...this.snap, ...change };
    if (this.snap.tableId) savePrefs(this.snap.tableId, { muted: this.snap.muted, volume: this.snap.volume });
    for (const fn of this.listeners) fn();
  }

  /**
   * Opens the microphone and the room's sound. Call it from the click that seats the person (R55): the audio
   * context is made and started before anything waits, while the click still counts.
   */
  async prepare(): Promise<"ok" | "denied" | "unsupported"> {
    if (!supported()) return "unsupported";
    this.release();
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" });
    void ctx.resume().catch(() => undefined);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      this.pending = { ctx, stream };
      return "ok";
    } catch {
      void ctx.close().catch(() => undefined);
      return "denied";
    }
  }

  /** Gives up a microphone opened by prepare() but not given to a table. */
  release() {
    if (!this.pending) return;
    for (const track of this.pending.stream.getTracks()) track.stop();
    void this.pending.ctx.close().catch(() => undefined);
    this.pending = null;
  }

  /** Starts the room's voice for a seat that has just sat down, with the microphone on and full volume (R56, R58). */
  async attach(tableId: string, token: string, opts: { fresh?: boolean } = {}) {
    const media = this.pending;
    if (!media) return;
    this.pending = null;
    this.stop();
    if (opts.fresh) savePrefs(tableId, { muted: false, volume: 100 });
    this.stats = this.freshStats();
    if (typeof window !== "undefined") (window as unknown as { __roomVoice: VoiceStats }).__roomVoice = this.stats;
    this.session = new Session(tableId, token, media, this);
    this.set({ tableId, status: "starting", ...loadPrefs(tableId) });
    const session = this.session;
    try {
      await session.start();
      if (this.session === session) this.set({ status: "on" });
    } catch {
      if (this.session === session) {
        this.stop();
        this.set({ status: "unsupported" });
      }
    }
    this.resumeOnGesture(media.ctx);
  }

  /**
   * Makes sure a seat's page has the room's voice: keeps the session it has, or opens the microphone again, as after
   * a reload. When the browser asks no question (the microphone was allowed before), it starts at once; the sound
   * then starts at the next click on the page.
   */
  async ensure(tableId: string, token: string) {
    if (this.session && this.session.tableId === tableId && this.session.token === token) return;
    if (this.snap.status === "starting" && this.snap.tableId === tableId) return;
    this.set({ tableId, status: "starting", ...loadPrefs(tableId) });
    const r = await this.prepare();
    if (r === "ok") await this.attach(tableId, token);
    else this.set({ status: r });
  }

  /** Tries again after a refusal, from a click. */
  async retry(tableId: string, token: string) {
    const r = await this.prepare();
    if (r === "ok") await this.attach(tableId, token);
    else this.set({ tableId, status: r });
  }

  private resumeOnGesture(ctx: AudioContext) {
    if (ctx.state === "running" || typeof document === "undefined") return;
    const resume = () => {
      void ctx.resume().catch(() => undefined);
      document.removeEventListener("pointerdown", resume);
      document.removeEventListener("keydown", resume);
    };
    document.addEventListener("pointerdown", resume);
    document.addEventListener("keydown", resume);
  }

  setMuted(muted: boolean) {
    this.set({ muted });
    this.session?.applyMute();
  }

  setVolume(volume: number) {
    this.set({ volume: Math.round(Math.min(100, Math.max(0, volume))) });
    this.session?.applyVolume();
  }

  /** Leaves the room's voice: the person left the table's pages. */
  stop() {
    this.release();
    if (this.session) {
      this.session.stop();
      this.session = null;
    }
    if (this.snap.status !== "off" || this.snap.tableId !== null) this.set({ status: "off", tableId: null });
  }

  /** The table the voice belongs to, or null. */
  get tableId() {
    return this.snap.tableId;
  }
}

export const voice = new VoiceManager();
