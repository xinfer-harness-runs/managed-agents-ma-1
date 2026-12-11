// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { VoiceManager } from "../../src/web/lib/voice.js";
import { installFakeVoice, removeFakeVoice, env } from "./fake-voice.js";

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

let v: VoiceManager;
beforeEach(() => {
  sessionStorage.clear();
  v = new VoiceManager();
});
afterEach(() => {
  v.stop();
  removeFakeVoice();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function seated(tableId = "t1", token = "s1") {
  expect(await v.prepare()).toBe("ok");
  await v.attach(tableId, token, { fresh: true });
  const ws = env.sockets[env.sockets.length - 1];
  ws.join(0);
  return { ws, worklet: env.worklets[env.worklets.length - 1], encoder: env.encoders[env.encoders.length - 1] };
}

describe("opening the microphone (R55)", () => {
  it("a refusal gives no microphone and closes the sound", async () => {
    installFakeVoice({ deny: true });
    expect(await v.prepare()).toBe("denied");
    expect(env.contexts[0].state).toBe("closed");
    await v.attach("t1", "s1");
    expect(env.sockets).toHaveLength(0);
    expect(v.snapshot().status).toBe("off");
  });

  it("a browser without the Opus encoder can't send voice", async () => {
    installFakeVoice({ noEncoder: true });
    expect(await v.prepare()).toBe("unsupported");
    expect(env.getUserMedia).not.toHaveBeenCalled();
  });

  it("the click starts the room's sound before it waits for the microphone, and a microphone not used is given up", async () => {
    installFakeVoice();
    const asked = v.prepare();
    expect(env.contexts[0].state).toBe("running");
    expect(await asked).toBe("ok");
    v.release();
    expect(env.streams[0].tracks[0].stopped).toBe(true);
    expect(env.contexts[0].state).toBe("closed");
  });
});

describe("sending voice (R56, R57, R62)", () => {
  it("joins the table's voice on /voice with the seat token, and sends Opus packets while the person speaks", async () => {
    installFakeVoice();
    const { ws, worklet, encoder } = await seated("t1", "tok en");
    expect(ws.url).toBe("ws://" + location.host + "/voice?token=tok%20en");
    expect(ws.binaryType).toBe("arraybuffer");
    expect(encoder.config).toMatchObject({ codec: "opus", sampleRate: 48000, numberOfChannels: 1, bitrate: 20000, bitrateMode: "constant" });
    expect(v.snapshot()).toMatchObject({ tableId: "t1", status: "on", muted: false, volume: 100 });

    worklet.feed(0.3, 2880 * 3);
    expect(encoder.encoded).toHaveLength(3);
    expect(encoder.encoded.map((d) => d.numberOfFrames)).toEqual([2880, 2880, 2880]);
    expect(encoder.encoded.map((d) => d.timestamp)).toEqual([0, 60000, 120000]);
    expect(ws.sent).toHaveLength(3);
    expect(v.stats.sentPackets).toBe(3);
    expect(v.stats.sentBytes).toBe(3 * 158);
  });

  it("sends nothing while the person is silent, after the ends of their words", async () => {
    installFakeVoice();
    const { ws, worklet, encoder } = await seated();
    worklet.feed(0, 2880 * 10);
    expect(ws.sent).toHaveLength(0);
    expect(v.stats.silentFrames).toBe(10);
    worklet.feed(0.3, 2880);
    worklet.feed(0, 2880 * 10);
    // One loud frame, then the hangover of 5 frames; then nothing, and the encoder hands over its last packet.
    expect(ws.sent).toHaveLength(6);
    expect(encoder.flushes).toBe(1);
  });

  it("sends nothing before the server takes the page in", async () => {
    installFakeVoice();
    expect(await v.prepare()).toBe("ok");
    await v.attach("t1", "s1", { fresh: true });
    env.worklets[0].feed(0.3, 2880 * 2);
    expect(env.sockets[0].sent).toHaveLength(0);
  });

  it("Mute turns the microphone off and on again", async () => {
    installFakeVoice();
    const { ws, worklet } = await seated();
    v.setMuted(true);
    expect(env.streams[0].tracks[0].enabled).toBe(false);
    worklet.feed(0.3, 2880 * 4);
    expect(ws.sent).toHaveLength(0);
    expect(v.snapshot().muted).toBe(true);
    v.setMuted(false);
    expect(env.streams[0].tracks[0].enabled).toBe(true);
    worklet.feed(0.3, 2880 * 2);
    expect(ws.sent).toHaveLength(2);
  });
});

describe("hearing the room (R56, R58)", () => {
  it("decodes each speaker's packets and plays them back to back through the room volume", async () => {
    installFakeVoice();
    const { ws } = await seated();
    ws.packet(1, [7, 7, 7]);
    ws.packet(1, [8, 8]);
    ws.packet(3, [9]);
    expect(env.decoders).toHaveLength(2);
    expect([...env.decoders[0].chunks[1].data]).toEqual([8, 8]);
    expect(v.stats.received).toEqual([0, 2, 0, 1]);
    expect(v.stats.played).toEqual([0, 5760, 0, 2880]);
    expect(v.stats.peaks[1]).toBe(0.25);
    const ctx = env.contexts[0];
    expect(ctx.started.map((s) => s.at)).toEqual([5.12, 5.18, 5.12]);
    // Packets that don't name a seat are ignored.
    ws.onmessage!({ data: Uint8Array.from([9, 1]).buffer });
    expect(v.stats.received).toEqual([0, 2, 0, 1]);
  });

  it("the room volume is the share of full volume, for this person only", async () => {
    installFakeVoice();
    await seated();
    const master = env.contexts[0].gains[0];
    expect(master.gain.value).toBe(1);
    v.setVolume(50);
    expect(master.gain.value).toBe(0.5);
    v.setVolume(0);
    expect(master.gain.value).toBe(0);
    v.setVolume(250);
    expect(v.snapshot().volume).toBe(100);
    env.contexts[0].level = 0.4;
    expect(v.stats.outputPeak()).toBeCloseTo(0.4);
  });
});

describe("one session for the table's pages (R56, R60)", () => {
  it("muting and the volume carry over to the next page of the same table", async () => {
    installFakeVoice();
    await seated("t1", "s1");
    v.setMuted(true);
    v.setVolume(30);
    // The table page keeps the session it has.
    await v.ensure("t1", "s1");
    expect(env.getUserMedia).toHaveBeenCalledTimes(1);
    // After a reload, a new manager opens the microphone again with the same choices.
    v.stop();
    const again = new VoiceManager();
    await again.ensure("t1", "s1");
    expect(env.getUserMedia).toHaveBeenCalledTimes(2);
    expect(again.snapshot()).toMatchObject({ status: "on", muted: true, volume: 30 });
    expect(env.streams[1].tracks[0].enabled).toBe(false);
    expect(env.contexts[1].gains[0].gain.value).toBeCloseTo(0.3);
    again.stop();
  });

  it("a new seat starts with the microphone on and full volume", async () => {
    installFakeVoice();
    await seated("t1", "s1");
    v.setMuted(true);
    v.setVolume(10);
    await seated("t1", "s1");
    expect(v.snapshot()).toMatchObject({ muted: false, volume: 100 });
  });

  it("leaving stops the microphone, the connection and the sound", async () => {
    installFakeVoice();
    const { ws } = await seated();
    v.stop();
    expect(env.streams[0].tracks[0].stopped).toBe(true);
    expect(ws.readyState).toBe(3);
    expect(env.contexts[0].state).toBe("closed");
    expect(env.encoders[0].state).toBe("closed");
    expect(v.snapshot()).toMatchObject({ status: "off", tableId: null });
    expect(env.sockets).toHaveLength(1);
  });

  it("a refused microphone after a reload says so, and trying again from a click starts the voice", async () => {
    installFakeVoice({ deny: true });
    await v.ensure("t1", "s1");
    expect(v.snapshot()).toMatchObject({ status: "denied", tableId: "t1" });
    env.deny = false;
    await v.retry("t1", "s1");
    expect(v.snapshot().status).toBe("on");
    env.deny = true;
    v.stop();
    await v.retry("t1", "s1");
    expect(v.snapshot().status).toBe("denied");
  });

  it("starts the sound at the next click when the page opened without one", async () => {
    installFakeVoice({ allowResume: false });
    await v.ensure("t1", "s1");
    const ctx = env.contexts[0];
    expect(ctx.state).toBe("suspended");
    env.allowResume = true;
    document.dispatchEvent(new Event("pointerdown"));
    expect(ctx.state).toBe("running");
  });

  it("reconnects after the connection drops, but not when the server refuses the table", async () => {
    vi.useFakeTimers();
    installFakeVoice();
    const { ws } = await seated();
    ws.close(1012);
    expect(v.stats.joined).toBe(false);
    await vi.advanceTimersByTimeAsync(1100);
    expect(env.sockets).toHaveLength(2);
    env.sockets[1].close(4003);
    await vi.advanceTimersByTimeAsync(20000);
    expect(env.sockets).toHaveLength(2);
  });

  it("an audio graph that can't start counts as a browser that can't send voice", async () => {
    installFakeVoice();
    expect(await v.prepare()).toBe("ok");
    env.contexts[0].audioWorklet.addModule.mockRejectedValueOnce(new Error("no worklet"));
    await v.attach("t1", "s1", { fresh: true });
    await settle();
    expect(v.snapshot().status).toBe("unsupported");
  });
});
