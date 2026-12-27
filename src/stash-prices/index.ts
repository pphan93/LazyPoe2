// The prices a screen read (one key press) asks the trade site for, when turned on in Options → Experimental:
// the items of the user's public stash tab, and the gems of a reward list poe.ninja has no price for.
import { invoke } from "@tauri-apps/api/core";
import { debugLog } from "../debug";
import { t } from "../i18n";
import { TRADE_DATA } from "../item/advanced-trade";
import { hasListingPrice } from "../item/listing-currency-filter";
import { instantBuyoutFromSearch } from "../item/listing-sale-type";
import { exchangeRates } from "../item/market";
import { isOwnAccount, type SearchAnswer } from "../item/trade-listing";
import { modData } from "../mod-data";
import { prices } from "../prices";
import type { Settings } from "../settings";
import type { Label } from "../views/labels";
import { shortPrice, type Stash } from "../wealth/stash-labels";
import { estimate, type Ask } from "./estimate";
import { matchTab, readLayout, stashGrid, type Picture } from "./grid";
import { createQueue } from "./queue";
import { accountQuery, byTab, gemRewardQuery, itemQuery, quoted, rewardGem, stashItem, tabLabels, type Priced, type StashItem } from "./tab";

/** The tab is read again from the trade site when the key is pressed after this long… */
const REFRESH = 5 * 60_000;
/** …or after this long when no tab read looks like the one on screen. */
const RETRY = 60_000;
const TAB_GAP = 15_000, GEM_GAP = 3_000;
const HOUR = 3_600_000;
const GEMS = [...new Set(TRADE_DATA.items.find((g) => g.id === "gem")?.entries.map((e) => e[0]))];

interface Sources { settings: () => Settings | null; league: () => string; /** A price check is on screen. */ busy: () => boolean }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Sent again after a short wait the limits ask for; a long one is an error. */
async function patiently<T>(send: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await send();
    } catch (e) {
      const wait = Number(/^wait:(\d+)/.exec(String(e))?.[1] ?? Infinity);
      if (wait > 15) throw e;
      await sleep(wait * 1000);
    }
  }
}
const problemText = (e: string) => {
  if (e === "budget") return t("Search limit reached: the next prices come later.");
  const wait = /^wait:(\d+)/.exec(e);
  return wait ? t("The trade site asks to wait {n} s.", { n: wait[1]! }) : t("Prices unavailable: {error}", { error: t(e) });
};

export function createTradePrices({ settings, league, busy }: Sources) {
  let read: { of: string; at: number; items: StashItem[]; unread: boolean } | undefined;
  /** Draws again what is on screen, when a price arrives. False: it isn't on screen any more. */
  let redraw: (() => Promise<boolean>) | undefined;

  async function price(query: object): Promise<number | null> {
    const name = league();
    const found = await invoke<SearchAnswer>("trade_search", { league: name, query, fresh: false });
    const instant = !!instantBuyoutFromSearch(JSON.stringify(query));
    const rates = exchangeRates(prices.snapshot, name, modData);
    const asks: Ask[] = [];
    for (const ids of [found.result.slice(0, 10), found.result.slice(10, 20)]) {
      if (!ids.length) break;
      const listings = await patiently(() => invoke<any[]>("trade_fetch", { searchId: found.id, ids, instant }));
      for (const entry of listings) {
        const seller = entry?.listing?.account?.name ?? "";
        if (!hasListingPrice(entry) || isOwnAccount(seller, settings()?.trade.account)) continue;
        const { amount, currency } = entry.listing.price;
        const rate = rates[currency];
        if (rate) asks.push({ price: amount * rate, seller, instant, age: Math.max(0, Date.now() - Date.parse(entry.listing.indexed)) || 0 });
      }
    }
    return estimate(asks);
  }

  const queue = createQueue({ price, paused: busy, changed: () => void draw() });

  async function draw() {
    const mine = redraw;
    if (mine && !(await mine()) && redraw === mine) redraw = undefined;
  }
  const put = (session: number, labels: Label[], names: string[] = []) => invoke("show_labels", { session, labels, names }).then(() => true, () => false);

  async function readTabs(account: string, name: string) {
    const found = await patiently(() => invoke<SearchAnswer>("trade_search", { league: name, query: accountQuery(account), fresh: true }));
    const items: StashItem[] = [];
    // A search answers at most 100 ids: ten requests.
    for (let i = 0; i < found.result.length; i += 10) {
      const entries = await patiently(() => invoke<any[]>("trade_fetch", { searchId: found.id, ids: found.result.slice(i, i + 10), instant: false }));
      items.push(...entries.map(stashItem).filter((x): x is StashItem => !!x));
    }
    read = { of: `${name}|${account}`, at: Date.now(), items, unread: found.total > found.result.length };
    debugLog(`stash prices: ${items.length} of ${found.total} items read, in ${byTab(items).size} tabs`);
  }

  /** A stash tab on screen: a price on each of its items. False when no tab is seen. */
  async function showTab(image: Picture, stash: Stash, session: number): Promise<boolean> {
    const chosen = settings();
    if (!chosen?.stashPrices) return false;
    const layout = readLayout(image);
    if (!layout) return debugLog("stash prices: no stash grid seen on screen"), false;
    redraw = undefined;
    const grid = stashGrid(image.game, layout);
    const line = Math.round(image.game.height / 60);
    const note = (text: string, muted = false): Label => ({ x: Math.round(stash.x + grid.left), y: Math.round(stash.y + grid.top - line * 1.6), height: line, text, muted });
    const say = async (text: string) => (await put(session, [note(text)]), true);
    const account = chosen.trade.account, name = league();
    if (!account) return say(t("Stash prices need your account name: Options → Price check."));
    const snapshot = prices.snapshot;
    if (!name || !snapshot || snapshot.league !== name) return say(t("Prices not loaded yet: press the key again in a moment."));

    let problem = "";
    const age = () => (read?.of === `${name}|${account}` ? Date.now() - read.at : Infinity);
    const match = () => (age() < Infinity ? matchTab(image, layout, byTab(read!.items), read!.unread) : null);
    let tab = match();
    if (age() > REFRESH || (!tab && age() > RETRY)) {
      await say(t("Reading your public stash tabs…"));
      await readTabs(account, name).catch((e) => (problem = String(e)));
      tab = match();
    }
    if (!tab) return say(problem ? problemText(problem) : t("Not one of your public tabs, or its items aren't on the trade site yet (a few minutes)."));

    const found = tab, keyOf = (item: StashItem) => `${name}|${item.id}`;
    const quote = (item: StashItem) => quoted(item.raw, snapshot.values);
    const queries = found.items.filter((i) => quote(i) === undefined && queue.get(keyOf(i)) === undefined).map((i) => ({ key: keyOf(i), query: itemQuery(i.raw, modData, chosen.trade), gap: TAB_GAP }));
    const { units } = chosen.prices;
    redraw = () => {
      const priceOf = (item: StashItem): Priced => quote(item) ?? (queue.waiting(keyOf(item)) ? "wait" : queue.get(keyOf(item)));
      const { labels, total, waiting } = tabLabels(found, stash, priceOf, units, snapshot.units, chosen.screenReadBest);
      const text = [t("Total: {price}", { price: shortPrice(total, units, snapshot.units) || "–" }), waiting && t("{n} being priced", { n: waiting }), queue.state.problem && problemText(queue.state.problem)];
      return put(session, [...labels, note(text.filter(Boolean).join(" · "))]);
    };
    queue.add(queries.flatMap(({ query, ...job }) => (query ? [{ ...job, query }] : [])), false);
    await draw();
    return true;
  }

  /** The gems among these reward lines: searched, and `show` called again as their prices come. */
  function priceGems(lines: string[], show: () => Promise<boolean>) {
    const chosen = settings();
    if (!chosen?.gemRewardPrices || !league()) return;
    const gems = lines.flatMap((line) => gemOf(line) ?? []);
    const jobs = gems.filter((g) => queue.get(g.key, HOUR) === undefined).map((g) => ({ key: g.key, query: gemRewardQuery(g.gem, chosen.trade.saleType), gap: GEM_GAP }));
    redraw = show;
    // Gems of a list left behind aren't searched any more.
    queue.add(jobs, true, (key) => key.startsWith("gem|"));
  }
  function gemOf(line: string) {
    const gem = rewardGem(line, GEMS);
    return gem && { gem, key: `gem|${league()}|${gem.name}|${gem.level ?? ""}` };
  }

  return {
    showTab,
    priceGems,
    gemPrice(line: string): Priced {
      const key = settings()?.gemRewardPrices ? gemOf(line)?.key : undefined;
      return key ? (queue.waiting(key) ? "wait" : queue.get(key, HOUR)) : undefined;
    },
    /** The labels left the screen. Gems still waiting aren't searched; the tab's items are, for the next key press. */
    hidden() {
      redraw = undefined;
      queue.add([], true, (key) => key.startsWith("gem|"));
    },
  };
}
