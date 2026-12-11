import { vi } from "vitest";

/* Stand-ins for the browser's microphone, Web Audio, WebCodecs and WebSocket, for room voice in jsdom. */

class FakeNode {
  connected: unknown[] = [];
  connect<T>(n: T): T {
    this.connected.push(n);
    return n;
  }
  disconnect() {
    this.connected = [];
  }
}

export class FakeTrack {
  enabled = true;
  stopped = false;
  stop() {
    this.stopped = true;
  }
}

export class FakeStream {
  tracks = [new FakeTrack()];
  getAudioTracks() {
    return this.tracks;
  }
  getTracks() {
    return this.tracks;
  }
}

export class FakeAudioContext {
  state = "suspended";
  currentTime = 5;
  destination = new FakeNode();
  gains: (FakeNode & { gain: { value: number } })[] = [];
  started: { at: number; source: unknown }[] = [];
  level = 0;
  audioWorklet = { addModule: vi.fn(async () => {}) };
  constructor(public opts: unknown) {
    env.contexts.push(this);
  }
  resume() {
    if (this.state !== "closed" && env.allowResume) this.state = "running";
    return Promise.resolve();
  }
  close() {
    this.state = "closed";
    return Promise.resolve();
  }
  createGain() {
    const g = Object.assign(new FakeNode(), { gain: { value: 1 } });
    this.gains.push(g);
    return g;
  }
  createAnalyser() {
    return Object.assign(new FakeNode(), {
      fftSize: 2048,
      getFloatTimeDomainData: (buf: Float32Array) => buf.fill(this.level),
    });
  }
  createMediaStreamSource() {
    return new FakeNode();
  }
  createBuffer(_channels: number, n: number, rate: number) {
    return { duration: n / rate, copyToChannel: vi.fn() };
  }
  createBufferSource() {
    const src = Object.assign(new FakeNode(), {
      buffer: null as unknown,
      start: (at: number) => this.started.push({ at, source: src }),
    });
    return src;
  }
}

export class FakeWorkletNode extends FakeNode {
  port: { onmessage: ((ev: { data: Float32Array }) => void) | null } = { onmessage: null };
  constructor(
    public ctx: unknown,
    public name: string,
  ) {
    super();
    env.worklets.push(this);
  }
  /** The microphone's samples, in blocks of 128 as an audio worklet posts them. */
  feed(amplitude: number, samples: number) {
    for (let i = 0; i < samples; i += 128) {
      this.port.onmessage?.({ data: Float32Array.from({ length: Math.min(128, samples - i) }, (_, j) => amplitude * Math.sin((i + j) / 5)) });
    }
  }
}

export class FakeAudioData {
  numberOfFrames = 0;
  sampleRate = 48000;
  timestamp = 0;
  closed = false;
  constructor(init: Record<string, unknown>) {
    Object.assign(this, init);
  }
  copyTo(dest: Float32Array) {
    dest.fill(0.25);
  }
  close() {
    this.closed = true;
  }
}

export class FakeEncoder {
  state = "unconfigured";
  config: unknown = null;
  encoded: FakeAudioData[] = [];
  flushes = 0;
  constructor(public init: { output: (chunk: unknown) => void; error: (e: unknown) => void }) {
    env.encoders.push(this);
  }
  configure(c: unknown) {
    this.config = c;
    this.state = "configured";
  }
  encode(d: FakeAudioData) {
    this.encoded.push(d);
    this.init.output({ byteLength: 150, copyTo: (b: Uint8Array) => b.fill(1) });
  }
  flush() {
    this.flushes += 1;
    return Promise.resolve();
  }
  close() {
    this.state = "closed";
  }
}

export class FakeDecoder {
  state = "unconfigured";
  chunks: { timestamp: number; data: Uint8Array }[] = [];
  constructor(public init: { output: (d: FakeAudioData) => void; error: (e: unknown) => void }) {
    env.decoders.push(this);
  }
  configure() {
    this.state = "configured";
  }
  decode(chunk: { timestamp: number; data: Uint8Array }) {
    this.chunks.push(chunk);
    this.init.output(new FakeAudioData({ numberOfFrames: 2880, sampleRate: 48000 }));
  }
  close() {
    this.state = "closed";
  }
}

export class FakeChunk {
  constructor(init: Record<string, unknown>) {
    Object.assign(this, init);
  }
}

export class FakeSocket {
  static OPEN = 1;
  readyState = 0;
  binaryType = "blob";
  sent: unknown[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onopen: (() => void) | null = null;
  constructor(public url: string) {
    env.sockets.push(this);
  }
  send(d: unknown) {
    this.sent.push(d);
  }
  close(code = 1000) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code });
  }
  /** The server takes the page into the room's voice. */
  join(seat: number) {
    this.readyState = 1;
    this.onopen?.();
    this.onmessage?.({ data: JSON.stringify({ type: "voice", seat }) });
  }
  /** A voice packet from the server: the speaker's seat, then the Opus packet. */
  packet(seat: number, bytes: number[]) {
    this.onmessage?.({ data: Uint8Array.from([seat, ...bytes]).buffer });
  }
}

export const env = {
  contexts: [] as FakeAudioContext[],
  worklets: [] as FakeWorkletNode[],
  encoders: [] as FakeEncoder[],
  decoders: [] as FakeDecoder[],
  sockets: [] as FakeSocket[],
  streams: [] as FakeStream[],
  allowResume: true,
  deny: false,
  getUserMedia: vi.fn(),
};

/** Puts the stand-ins in place. With `deny`, the person refuses the microphone. */
export function installFakeVoice(opts: { deny?: boolean; allowResume?: boolean; noEncoder?: boolean } = {}) {
  env.contexts = [];
  env.worklets = [];
  env.encoders = [];
  env.decoders = [];
  env.sockets = [];
  env.streams = [];
  env.deny = opts.deny ?? false;
  env.allowResume = opts.allowResume ?? true;
  env.getUserMedia = vi.fn(async () => {
    if (env.deny) throw new DOMException("Permission denied", "NotAllowedError");
    const s = new FakeStream();
    env.streams.push(s);
    return s;
  });
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: env.getUserMedia }, configurable: true });
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("AudioWorkletNode", FakeWorkletNode);
  vi.stubGlobal("AudioEncoder", opts.noEncoder ? undefined : FakeEncoder);
  vi.stubGlobal("AudioDecoder", FakeDecoder);
  vi.stubGlobal("AudioData", FakeAudioData);
  vi.stubGlobal("EncodedAudioChunk", FakeChunk);
  vi.stubGlobal("WebSocket", FakeSocket);
  URL.createObjectURL = vi.fn(() => "blob:worklet");
  return env;
}

export function removeFakeVoice() {
  Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
}
