import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LoadMeter, isBusy } from "../../src/server/load.js";

function fakeRoot(files: Record<string, string>): { root: string; write: (f: string, text: string) => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "load-"));
  const write = (f: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  };
  for (const [f, text] of Object.entries(files)) write(f, text);
  return { root, write };
}

describe("a copy's load (R63, R64)", () => {
  it("in a container with cgroup v2: the share of its CPU limit over the last 5 seconds, and memory over its limit", () => {
    let now = 0;
    const { root, write } = fakeRoot({
      "sys/fs/cgroup/cpu.stat": "usage_usec 1000000\nuser_usec 1\n",
      "sys/fs/cgroup/cpu.max": "200000 100000\n",
      "sys/fs/cgroup/memory.current": "600\n",
      "sys/fs/cgroup/memory.max": "1000\n",
      "sys/fs/cgroup/memory.stat": "anon 400\ninactive_file 100\n",
    });
    const meter = new LoadMeter({ root, now: () => now, cpus: 8, totalMemory: 10_000 });
    expect(meter.cpu()).toBe(0);
    // Two CPUs' limit: 1.5 s of CPU in 1 s is 0.75.
    for (let i = 1; i <= 10; i++) {
      now = i * 1000;
      write("sys/fs/cgroup/cpu.stat", "usage_usec " + (1_000_000 + i * 1_500_000) + "\n");
      meter.sample();
    }
    expect(meter.cpu()).toBeCloseTo(0.75, 5);
    // Then idle: after 5 seconds the window holds no busy time.
    for (let i = 11; i <= 16; i++) {
      now = i * 1000;
      meter.sample();
    }
    expect(meter.cpu()).toBe(0);
    expect(meter.memory()).toBeCloseTo(0.5, 5);
    write("sys/fs/cgroup/memory.max", "max\n");
    expect(meter.memory()).toBeCloseTo(500 / 10_000, 5);
  });

  it("with no CPU limit, counts against the machine's CPUs", () => {
    let now = 0;
    const { root, write } = fakeRoot({
      "sys/fs/cgroup/cpu.stat": "usage_usec 0\n",
      "sys/fs/cgroup/cpu.max": "max 100000\n",
      "sys/fs/cgroup/memory.current": "1\n",
      "sys/fs/cgroup/memory.max": "max\n",
    });
    const meter = new LoadMeter({ root, now: () => now, cpus: 4, totalMemory: 100 });
    meter.sample();
    now = 1000;
    write("sys/fs/cgroup/cpu.stat", "usage_usec 2000000\n");
    meter.sample();
    expect(meter.cpu()).toBeCloseTo(0.5, 5);
  });

  it("in a container with cgroup v1", () => {
    let now = 0;
    const { root, write } = fakeRoot({
      "sys/fs/cgroup/cpuacct/cpuacct.usage": "0\n",
      "sys/fs/cgroup/cpu/cpu.cfs_quota_us": "50000\n",
      "sys/fs/cgroup/cpu/cpu.cfs_period_us": "100000\n",
      "sys/fs/cgroup/memory/memory.usage_in_bytes": "300\n",
      "sys/fs/cgroup/memory/memory.limit_in_bytes": "1000\n",
      "sys/fs/cgroup/memory/memory.stat": "total_inactive_file 100\n",
    });
    const meter = new LoadMeter({ root, now: () => now, cpus: 4, totalMemory: 100_000 });
    meter.sample();
    now = 2000;
    write("sys/fs/cgroup/cpuacct/cpuacct.usage", String(500_000_000));
    meter.sample();
    expect(meter.cpu()).toBeCloseTo(0.5, 5);
    expect(meter.memory()).toBeCloseTo(0.2, 5);
  });

  it("outside a container: the machine's, from /proc", () => {
    let now = 0;
    const { root, write } = fakeRoot({
      "proc/stat": "cpu  100 0 100 800 0 0 0 0 0 0\ncpu0 1 1 1 1\n",
      "proc/meminfo": "MemTotal:       1000 kB\nMemFree:         100 kB\nMemAvailable:    250 kB\n",
    });
    const meter = new LoadMeter({ root, now: () => now, cpus: 4, totalMemory: 1 });
    meter.sample();
    now = 1000;
    // 300 busy of 400 ticks.
    write("proc/stat", "cpu  250 0 250 900 0 0 0 0 0 0\n");
    meter.sample();
    expect(meter.cpu()).toBeCloseTo(0.75, 5);
    expect(meter.memory()).toBeCloseTo(0.75, 5);
  });

  it("can be set by hand, for tests, and a copy above 0.8 is busy", () => {
    const meter = new LoadMeter({ root: "/nonexistent" });
    meter.override({ cpu: 0.95, memory: 0.1 });
    expect(meter.cpu()).toBe(0.95);
    expect(isBusy({ cpu: meter.cpu(), memory: meter.memory() })).toBe(true);
    expect(isBusy({ cpu: 0.8, memory: 0.8 })).toBe(false);
    expect(isBusy({ cpu: 0.1, memory: 0.81 })).toBe(true);
    meter.override(null);
    expect(meter.cpu()).toBe(0);
  });

  it("reads the real machine without failing", () => {
    const meter = new LoadMeter();
    meter.sample();
    expect(meter.memory()).toBeGreaterThan(0);
    expect(meter.memory()).toBeLessThanOrEqual(1);
    expect(meter.cpu()).toBeGreaterThanOrEqual(0);
  });
});
