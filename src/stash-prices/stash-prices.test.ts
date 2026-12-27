import { beforeEach, describe, expect, it, vi } from "vitest";
import { modData } from "../mod-data";
import raws from "../item/fixtures/trade-listings.json";
import { estimate } from "./estimate";
import { matchTab, PLACES, readLayout, sideOf, stashGrid, type Layout, type Picture, type Placed } from "./grid";
import { BUDGET, createQueue } from "./queue";
import type { StashItem } from "./tab";

// prices.ts listens to its window as soon as it loads.
vi.stubGlobal("window", { addEventListener: () => {} });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { byTab, gemRewardQuery, itemQuery, quoted, rewardGem, stashItem, tabLabels } = await import("./tab");

const ITEMS: Placed[] = [{ x: 0, y: 0, w: 2, h: 3 }, { x: 2, y: 0, w: 1, h: 4 }, { x: 5, y: 5, w: 1, h: 1 }];

/** A drawn tab, in the colours of a real one. */
function picture(layout: Layout, items: Placed[], game = { width: 1920, height: 1080 }): Picture {
  const width = Math.min(game.width, 1000), height = 840, data = new Uint8Array(width * height * 4).fill(120);
  const grid = stashGrid(game, layout), side = sideOf(layout.quad);
  const rect = (x: number, y: number, w: number, h: number, [r, g, b]: number[]) => {
    for (let py = Math.floor(y); py < Math.min(height, y + h); py++) for (let px = Math.floor(x); px < Math.min(width, x + w); px++) data.set([b!, g!, r!, 255], (py * width + px) * 4);
  };
  const { left, top, cell } = grid;
  rect(left, top, side * cell, side * cell, [8, 8, 8]);
  for (const i of items) rect(left + i.x * cell, top + i.y * cell, i.w * cell, i.h * cell, [4, 4, 42]);
  for (let n = 0; n <= side; n++) {
    rect(left + n * cell, top, 1, side * cell, [89, 83, 69]);
    rect(left, top + n * cell, side * cell, 1, [89, 83, 69]);
  }
  return { width, height, data, game };
}

describe("the tab on screen", () => {
  it.each([false, true].flatMap((quad) => PLACES.map((place) => ({ quad, ...place }))))("is found: %o", (layout) => {
    const image = picture(layout, ITEMS);
    const seen = readLayout(image)!;
    // The controller layout's two places are only 4 pixels apart.
    expect(seen).toMatchObject({ quad: layout.quad, controller: layout.controller });
    if (!layout.controller) expect(seen.folder).toBe(layout.folder);
  });
  it("is centred with the controller on a wide screen (measured at 3440 x 1440)", () => {
    expect(stashGrid({ width: 3440, height: 1440 }, { quad: false, folder: false, controller: true })).toEqual({ left: expect.closeTo(751, 0), top: expect.closeTo(224, 0), cell: expect.closeTo(72, 0) });
  });
  it("is told from the user's other tabs, and isn't seen in anything else", () => {
    const layout = { quad: false, folder: true, controller: false }, image = picture(layout, ITEMS);
    const other = [{ x: 8, y: 8, w: 2, h: 4 }, { x: 0, y: 0, w: 1, h: 1 }];
    expect(matchTab(image, layout, new Map([["other", other], ["dump", ITEMS]]))?.name).toBe("dump");
    expect(matchTab(image, layout, new Map([["other", other]]))).toBeNull();
    // Only the newest item was read.
    expect(matchTab(image, layout, new Map([["dump", ITEMS.slice(0, 1)]]), true)?.name).toBe("dump");
    expect(readLayout({ ...image, data: new Uint8Array(image.data.length).fill(8) })).toBeNull();
  });
});

describe("an item's value", () => {
  const ask = (price: number, seller: string, more = {}) => ({ price, seller, instant: true, age: 3_600_000, ...more });
  it("is a low price of several sellers, never the cheapest alone", () => {
    expect(estimate([ask(1, "a"), ask(10, "b"), ask(11, "c"), ask(12, "d")])).toBe(10);
    expect(estimate([ask(10, "a"), ask(9, "a"), ask(11, "b")])).toBeNull();
    // Not instant and far under the others: price fixing.
    expect(estimate([ask(1, "a", { instant: false }), ask(10, "b"), ask(11, "c"), ask(12, "d")])).toBe(11);
  });
  it("comes from poe.ninja for a stack", () => {
    const values = { "Chaos Orb": 2, "Uncut Skill Gem (Level 19)": 30 };
    expect(quoted({ rarity: "Currency", typeLine: "Chaos Orb", stackSize: 7 }, values)).toBe(14);
    expect(quoted({ rarity: "Currency", typeLine: "Uncut Skill Gem", properties: [{ name: "[Level]", values: [["19", 0]] }] }, values)).toBe(30);
    expect(quoted({ rarity: "Unique", typeLine: "Chaos Orb" }, values)).toBeUndefined();
  });
  it("needs a search for gear, by its best tiers", () => {
    const rares = (raws as any[]).filter((r) => r.rarity === "Rare");
    expect(rares.length).toBeGreaterThan(0);
    for (const raw of rares) {
      const query = itemQuery(raw, modData, {}) as any;
      const ticked = query.query.stats.flatMap((s: any) => s.filters).length + Object.keys(query.query.filters.equipment_filters?.filters ?? {}).length;
      expect(ticked, raw.name).toBeGreaterThan(0);
    }
    expect(itemQuery({ rarity: "Currency", typeLine: "Divine Orb" }, modData, {})).toBeUndefined();
  });
});

it("reads where a listed item is, and labels its cells", () => {
  const entry = (x: number, name: string) => ({ item: { id: `i${x}`, w: 1, h: 2, typeLine: name }, listing: { stash: { name: "dump", x, y: 0 } } });
  expect(stashItem({ item: { id: "a", w: 1, h: 1 }, listing: {} })).toBeUndefined();
  const items = [entry(0, "a"), entry(1, "b"), entry(2, "c"), entry(3, "d")].map((e) => stashItem(e)!);
  expect([...byTab(items).keys()]).toEqual(["dump"]);
  const layout = { quad: true, folder: false, controller: false };
  const known: Record<string, number | null | "wait"> = { i0: 240, i1: 0.5, i2: null, i3: "wait" };
  const { labels, total, waiting } = tabLabels({ name: "dump", items, layout, grid: { left: 10, top: 20, cell: 30 } }, { x: 100, y: 0 }, (i: StashItem) => known[i.id], ["exalted", "divine"], { exalted: 1, divine: 200, chaos: 1.5 }, true);
  expect(labels.map((l) => [l.x, l.text, l.muted, l.best])).toEqual([[112, "1.2d", false, true], [142, "0.5ex", true, false], [172, "–", true, false], [202, "…", true, false]]);
  expect([total, waiting]).toEqual([240.5, 1]);
});

it("names the gem of a reward line, with its level", () => {
  const names = ["Refutation", "Skyfall", "Healing Runes"];
  expect(rewardGem("Skill Level 2O: Refutation", names)).toEqual({ name: "Refutation", level: 20 });
  expect(rewardGem("Support: Healing Rune5", names)).toEqual({ name: "Healing Runes" });
  expect(rewardGem("Skill Level ??: Refutation", names)).toBeUndefined();
  expect(rewardGem("Skill: Something Else", names)).toBeUndefined();
  expect(rewardGem("3x Skyfall", names)).toBeUndefined();
  expect((gemRewardQuery({ name: "Refutation", level: 20 }, "securable") as any).query.filters.misc_filters.filters.gem_level).toEqual({ min: 20 });
});

describe("the queue of searches", () => {
  let time = 0, sent: [number, unknown][] = [];
  const store = new Map<string, string>();
  const job = (key: string, gap = 15_000) => ({ key, query: { key }, gap });
  const make = (price = async (_: object): Promise<number | null> => 5, paused = () => false) =>
    createQueue({ price: (q: any) => (sent.push([time, q.key]), price(q)), paused, changed: () => {}, now: () => time, sleep: async (ms) => { time += ms; } });
  beforeEach(() => {
    time = 1_000_000;
    sent = [];
    store.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  });

  it("spaces them out, gems first", async () => {
    const queue = make();
    queue.add([job("a"), job("b")], false);
    queue.add([job("gem", 3000)], true);
    await vi.waitFor(() => expect(sent.length).toBe(3));
    expect(sent.map(([, key]) => key)).toEqual(["a", "gem", "b"]);
    expect([sent[1]![0] - sent[0]![0], sent[2]![0] - sent[1]![0]]).toEqual([3000, 15_000]);
    await vi.waitFor(() => expect(queue.get("b")).toBe(5));
  });
  it("waits for a price check, and as long as the site says", async () => {
    let refused = false;
    const queue = make(async () => { if (!refused) { refused = true; throw "wait:60"; } return 7; }, () => time < 1_010_000);
    queue.add([job("a", 0)], false);
    await vi.waitFor(() => expect(queue.get("a")).toBe(7));
    expect(sent.map(([at]) => at)).toEqual([1_010_000, 1_070_000]);
  });
  it("stops at its budget, and after three errors in a row", async () => {
    store.set("lazypoe2-stash-searches", JSON.stringify(Array(BUDGET).fill(time)));
    const full = make();
    full.add([job("a")], false);
    await vi.waitFor(() => expect(full.state.problem).toBe("budget"));
    expect(sent).toEqual([]);
    store.clear();
    const broken = make(async () => { throw "down"; });
    broken.add(["a", "b", "c", "d"].map((k) => job(k, 0)), false);
    await vi.waitFor(() => expect(broken.state.problem).toBe("down"));
    expect(sent.length).toBe(3);
  });
});
