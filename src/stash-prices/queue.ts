// The trade searches of the stash and gem prices: one at a time, spaced out, the user's own price checks first.

export interface Job {
  key: string;
  query: object;
  /** Least time since the search before, in ms. */
  gap: number;
}
interface Known { value: number | null; at: number }

/** Of the 600 searches the trade site allows an address in 6 hours, those these prices may use: the rest is the user's. */
export const BUDGET = 400;
const WINDOW = 6 * 3_600_000;
const SENT_KEY = "lazypoe2-stash-searches";

export interface QueueSources {
  /** Sends one search: a value in the league's primary currency, or null when too few are listed. */
  price: (query: object) => Promise<number | null>;
  /** The user is price checking: nothing is sent. */
  paused: () => boolean;
  changed: () => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
}

export function createQueue({ price, paused, changed, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }: QueueSources) {
  const known = new Map<string, Known>();
  let jobs: Job[] = [];
  let current: string | undefined;
  let running = false;
  let last = -Infinity, blocked = 0, failures = 0;
  const state = { problem: "" };

  // Shared by the overlay's windows and kept between launches: the site counts by address.
  function sent(): number[] {
    try {
      return (JSON.parse(localStorage.getItem(SENT_KEY) ?? "[]") as number[]).filter((at) => now() - at < WINDOW);
    } catch {
      return [];
    }
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      while (jobs.length) {
        if (sent().length >= BUDGET) {
          state.problem = "budget";
          jobs = [];
          break;
        }
        const hold = paused() ? 1000 : Math.max(last + jobs[0]!.gap, blocked) - now();
        if (hold > 0) {
          // In short steps: a gem asked for meanwhile goes first.
          await sleep(Math.min(hold, 1000));
          continue;
        }
        const job = jobs.shift()!;
        current = job.key;
        last = now();
        localStorage.setItem(SENT_KEY, JSON.stringify([...sent(), last]));
        try {
          known.set(job.key, { value: await price(job.query), at: now() });
          failures = 0;
          state.problem = "";
        } catch (e) {
          const wait = /^wait:(\d+)/.exec(String(e));
          if (wait) {
            blocked = now() + Number(wait[1]) * 1000;
            jobs.unshift(job);
          } else {
            // One search refused says nothing of the next; three in a row, the site has a problem.
            known.set(job.key, { value: null, at: now() });
            if (++failures >= 3) {
              state.problem = String(e);
              jobs = [];
              failures = 0;
            }
          }
        }
        current = undefined;
        changed();
      }
    } finally {
      running = false;
      changed();
    }
  }

  return {
    state,
    /** A value, null when it has none, undefined when it isn't known (yet). `keep`: for how long it is good, in ms. */
    get(key: string, keep = WINDOW): number | null | undefined {
      const k = known.get(key);
      return k && now() - k.at < keep ? k.value : undefined;
    },
    waiting: (key: string) => key === current || jobs.some((j) => j.key === key),
    /** `first`: before those waiting. The jobs already waiting whose key `drop` matches are forgotten. */
    add(more: Job[], first: boolean, drop: (key: string) => boolean = () => false) {
      const fresh = more.filter((j) => j.key !== current);
      const keys = new Set(fresh.map((j) => j.key));
      const rest = jobs.filter((j) => !keys.has(j.key) && !drop(j.key));
      jobs = first ? [...fresh, ...rest] : [...rest, ...fresh];
      void run();
    },
  };
}
