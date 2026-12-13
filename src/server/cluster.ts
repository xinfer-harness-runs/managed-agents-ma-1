import type { Store, CopyBeat } from "./store.js";
import type { TableService } from "./tables.js";
import { isBusy, type LoadMeter } from "./load.js";

export interface ClusterOptions {
  /** This copy's name (R63). */
  name: string;
  /** Where the other copies reach this one. */
  address: string;
  leaseMs: number;
  /** How often the copy writes its heartbeat and looks for tables without a live owner. */
  beatMs?: number;
  /** The most tables a copy takes from a lost copy in one beat. */
  claimBatch?: number;
}

export const BEAT_MS = 1000;

/**
 * One copy among several on one database (R50, R63 to R68). Each beat writes the copy's heartbeat (its name,
 * address, load and number of tables), which is also its lease on its tables; lets go of the tables another copy
 * took; and takes a share of the tables whose copy has missed its heartbeats for a lease.
 */
export class Cluster {
  stopping = false;
  /** False until the copy serves requests: until then its heartbeat says it takes no new tables. */
  ready = false;
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<void> | null = null;
  /** Tables this copy sent to each copy that its heartbeat may not count yet (R64). */
  private recent = new Map<string, number[]>();
  private listeners: ((alive: Set<string>) => void)[] = [];

  constructor(
    private store: Store,
    private tables: TableService,
    readonly meter: LoadMeter,
    readonly opts: ClusterOptions,
  ) {}

  get name() {
    return this.opts.name;
  }

  load() {
    return { cpu: this.meter.cpu(), memory: this.meter.memory() };
  }

  /** Writes the heartbeat once, takes back this copy's own tables, then beats on. */
  async start() {
    this.meter.sample();
    await this.beat();
    await this.tables.resume();
    await this.sweep();
    this.timer = setInterval(() => void this.tick(), this.opts.beatMs ?? BEAT_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Calls back with the names of the live copies after every beat. */
  onBeat(f: (alive: Set<string>) => void) {
    this.listeners.push(f);
  }

  private beating: Promise<void> = Promise.resolve();

  /** Writes the heartbeat. Beats go one after another, each with the load as it is when it is written. */
  beat(): Promise<void> {
    const write = async () => {
      const { cpu, memory } = this.load();
      await this.store.beat({
        name: this.name,
        address: this.opts.address,
        cpu,
        memory,
        tables: this.tables.count(),
        stopping: this.stopping || !this.ready,
      });
    };
    const next = this.beating.then(write, write);
    this.beating = next.catch(() => undefined);
    return next;
  }

  /** One beat; a beat still running is not started again. */
  tick(): Promise<void> {
    this.ticking ??= (async () => {
      try {
        this.meter.sample();
        await this.beat();
        if (!this.stopping) await this.sweep();
      } catch (err) {
        console.error("heartbeat:", (err as Error).message);
      } finally {
        this.ticking = null;
      }
    })();
    return this.ticking;
  }

  private async sweep() {
    const before = performance.now();
    this.tables.verify(await this.store.owned(this.name), before);
    for (const got of await this.store.claimOrphans(this.name, this.opts.leaseMs, this.opts.claimBatch ?? 50)) {
      if (!this.tables.has(got.rec.id)) this.tables.takeUp(got);
    }
    const alive = new Set((await this.store.copies(this.opts.leaseMs)).map((c) => c.name));
    for (const f of this.listeners) f(alive);
  }

  /**
   * The copy a new table goes to (R64): one that isn't busy and doesn't stop, with the fewest tables, counting those
   * just sent to it. Null when every copy is busy (R65).
   */
  async place(): Promise<CopyBeat | null> {
    const [copies, counts] = await Promise.all([this.store.copies(this.opts.leaseMs), this.store.liveCounts()]);
    const now = Date.now();
    const me: CopyBeat = { name: this.name, address: this.opts.address, ...this.load(), tables: this.tables.count(), stopping: this.stopping };
    const all = [me, ...copies.filter((c) => c.name !== this.name)];
    let best: CopyBeat | null = null;
    let bestCount = Infinity;
    for (const c of all) {
      if (c.stopping || isBusy(c)) continue;
      const recent = (this.recent.get(c.name) ?? []).filter((t) => t > now - 3000);
      this.recent.set(c.name, recent);
      const n = (counts[c.name] ?? 0) + recent.length;
      if (n < bestCount) {
        best = c;
        bestCount = n;
      }
    }
    if (best && best.name !== this.name) this.recent.get(best.name)!.push(now);
    return best;
  }

  /** The table counted as placed, once its copy has written it. */
  placed(name: string) {
    this.recent.get(name)?.shift();
  }
}
