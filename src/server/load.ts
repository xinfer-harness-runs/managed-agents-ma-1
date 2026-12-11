import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** R64: a copy is busy when its CPU or its memory is above this share of its limit. */
export const BUSY = 0.8;
/** R63: the CPU share is measured over the last 5 seconds. */
const WINDOW_MS = 5000;

export const isBusy = (load: { cpu: number; memory: number }) => load.cpu > BUSY || load.memory > BUSY;

interface Sample {
  t: number;
  /** CPU used so far, and the CPU the limit allowed so far, in the same unit. */
  used: number;
  total: number;
}

export interface LoadMeterOptions {
  /** Where the files of /sys and /proc are; tests use a folder of fake ones. */
  root?: string;
  now?: () => number;
  cpus?: number;
  totalMemory?: number;
}

/**
 * The load of R63. In a container, the container's, from its cgroup files (v2, or v1), so every process in it
 * counts: CPU used over the CPU limit (or the machine's CPUs, without one), and memory in use (less the page cache
 * Linux can drop at once) over the memory limit. Outside a container, the machine's, from /proc.
 */
export class LoadMeter {
  private samples: Sample[] = [];
  private fixed: { cpu: number; memory: number } | null = null;
  private root: string;
  private now: () => number;
  private cpus: number;
  private totalMemory: number;

  constructor(opts: LoadMeterOptions = {}) {
    this.root = opts.root ?? "/";
    this.now = opts.now ?? Date.now;
    this.cpus = opts.cpus ?? os.availableParallelism();
    this.totalMemory = opts.totalMemory ?? os.totalmem();
  }

  private read(file: string): string | null {
    try {
      return fs.readFileSync(path.join(this.root, file), "utf8");
    } catch {
      return null;
    }
  }

  private num(file: string): number | null {
    const text = this.read(file);
    const n = text === null ? NaN : Number(text.trim());
    return Number.isFinite(n) ? n : null;
  }

  private stat(file: string, key: string): number {
    const m = new RegExp("^" + key + " (\\d+)$", "m").exec(this.read(file) ?? "");
    return m ? Number(m[1]) : 0;
  }

  private get mode(): "v2" | "v1" | "host" {
    if (this.read("sys/fs/cgroup/cpu.stat") !== null && this.read("sys/fs/cgroup/memory.max") !== null) return "v2";
    if (this.read("sys/fs/cgroup/cpuacct/cpuacct.usage") !== null) return "v1";
    return "host";
  }

  /** The CPU limit, in CPUs. */
  private cpuLimit(): number {
    if (this.mode === "v2") {
      const [quota, period] = (this.read("sys/fs/cgroup/cpu.max") ?? "max").trim().split(/\s+/);
      if (quota !== "max" && Number(quota) > 0 && Number(period) > 0) return Number(quota) / Number(period);
    } else {
      const quota = this.num("sys/fs/cgroup/cpu/cpu.cfs_quota_us") ?? -1;
      const period = this.num("sys/fs/cgroup/cpu/cpu.cfs_period_us") ?? 0;
      if (quota > 0 && period > 0) return quota / period;
    }
    return this.cpus;
  }

  /** Takes one reading of the CPU; a copy does this every second. */
  sample() {
    const t = this.now();
    let s: Sample;
    if (this.mode === "host") {
      const fields = (/^cpu\s+(.*)$/m.exec(this.read("proc/stat") ?? "")?.[1] ?? "").trim().split(/\s+/).map(Number);
      const total = fields.slice(0, 8).reduce((a, b) => a + (b || 0), 0);
      const idle = (fields[3] || 0) + (fields[4] || 0);
      s = { t, used: total - idle, total };
    } else {
      const seconds =
        this.mode === "v2"
          ? this.stat("sys/fs/cgroup/cpu.stat", "usage_usec") / 1e6
          : (this.num("sys/fs/cgroup/cpuacct/cpuacct.usage") ?? 0) / 1e9;
      s = { t, used: seconds, total: (t / 1000) * this.cpuLimit() };
    }
    this.samples.push(s);
    // Keep one reading from before the window, to measure from.
    while (this.samples.length > 2 && this.samples[1].t <= t - WINDOW_MS) this.samples.shift();
  }

  cpu(): number {
    if (this.fixed) return this.fixed.cpu;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (!first || first === last || last.total <= first.total) return 0;
    return Math.min(1, Math.max(0, (last.used - first.used) / (last.total - first.total)));
  }

  memory(): number {
    if (this.fixed) return this.fixed.memory;
    let used: number;
    let limit: number;
    if (this.mode === "v2") {
      used = (this.num("sys/fs/cgroup/memory.current") ?? 0) - this.stat("sys/fs/cgroup/memory.stat", "inactive_file");
      limit = this.num("sys/fs/cgroup/memory.max") ?? this.totalMemory;
    } else if (this.mode === "v1") {
      used =
        (this.num("sys/fs/cgroup/memory/memory.usage_in_bytes") ?? 0) -
        this.stat("sys/fs/cgroup/memory/memory.stat", "total_inactive_file");
      limit = Math.min(this.num("sys/fs/cgroup/memory/memory.limit_in_bytes") ?? Infinity, this.totalMemory);
    } else {
      const info = this.read("proc/meminfo") ?? "";
      const kb = (key: string) => Number(new RegExp("^" + key + ":\\s+(\\d+)", "m").exec(info)?.[1] ?? NaN) * 1024;
      const total = kb("MemTotal");
      const available = kb("MemAvailable");
      if (Number.isFinite(total) && Number.isFinite(available) && total > 0) return (total - available) / total;
      used = os.totalmem() - os.freemem();
      limit = os.totalmem();
    }
    return limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 0;
  }

  /** Sets the load by hand (the test setup's `POST /test/load`); null measures again. */
  override(load: { cpu: number; memory: number } | null) {
    this.fixed = load;
  }
}
