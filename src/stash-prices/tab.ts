// The user's public stash tabs, read from the trade site, and the search that prices each item of the one on screen.
import type { ModData } from "../item/possible-mods";
import { listingAsItem } from "../item/listing-copy";
import { listingItem, plainText } from "../item/listing-item";
import type { ParsedItem } from "../item/parser";
import { similarity } from "../item/screen-read";
import { tradeSearch, type TradeOptions } from "../item/trade";
import type { SaleType } from "../settings";
import type { Label } from "../views/labels";
import { formatPrice } from "../prices";
import { shortPrice } from "../wealth/stash-labels";
import type { TabMatch, Placed } from "./grid";

/** One item in a public tab, without a price. */
export interface StashItem extends Placed { id: string; tab: string; raw: any }

/** Every item of the account listed without a price, newest first. */
export const accountQuery = (account: string) => ({
  query: { status: { option: "any" }, filters: { trade_filters: { filters: { account: { input: account }, sale_type: { option: "unpriced" } } } } },
  sort: { indexed: "desc" },
});

/** A fetch answer's entry; undefined when it doesn't say where the item is. */
export function stashItem(entry: any): StashItem | undefined {
  const { item, listing } = entry ?? {};
  const numbers = [listing?.stash?.x, listing?.stash?.y, item?.w, item?.h];
  if (typeof item?.id !== "string" || typeof listing?.stash?.name !== "string" || !numbers.every((n) => Number.isInteger(n) && n >= 0)) return undefined;
  const [x, y, w, h] = numbers;
  return { id: item.id, tab: listing.stash.name, x, y, w, h, raw: item };
}

export function byTab(items: StashItem[]): Map<string, StashItem[]> {
  const tabs = new Map<string, StashItem[]>();
  for (const item of items) tabs.set(item.tab, [...(tabs.get(item.tab) ?? []), item]);
  return tabs;
}

/** The value poe.ninja gives, for the whole stack (currency, runes, uncut gems…). */
export function quoted(raw: any, values: Record<string, number>): number | undefined {
  if (["Magic", "Rare", "Unique"].includes(raw.rarity)) return undefined;
  const names = [raw.typeLine, raw.baseType].filter((n) => typeof n === "string").map(plainText);
  const level = (raw.properties ?? []).find((p: any) => plainText(String(p?.name ?? "")) === "Level")?.values?.[0]?.[0];
  const number = /\d+/.exec(String(level ?? ""))?.[0];
  if (number) names.push(...names.map((n) => `${n} (Level ${number})`));
  const each = names.map((n) => values[n]).find((v) => v !== undefined && v > 0);
  return each && each * (Number.isInteger(raw.stackSize) && raw.stackSize > 0 ? raw.stackSize : 1);
}

/** The listed item as a copied one. The site keeps tiers apart from the lines; the price check ticks by the line's tier. */
function asCopied(raw: any, data: ModData): ParsedItem | undefined {
  const copy = listingItem(raw)?.copy;
  if (!copy) return undefined;
  const item = listingAsItem(copy, data);
  return {
    ...item,
    mods: item.mods.map((mod) => {
      const tiers = copy.affixes.filter((a) => a.mod.tier && mod.lines.some((l) => a.mod.lines.includes(l))).map((a) => a.mod.tier!);
      return mod.kind !== "implicit" && tiers.length ? { ...mod, tier: Math.min(...tiers) } : mod;
    }),
  };
}

/** The search the price check would send for this item; undefined when it can't be read. */
export function itemQuery(raw: any, data: ModData, options: Partial<TradeOptions>): object | undefined {
  const item = asCopied(raw, data);
  if (!item) return undefined;
  const { query, found } = tradeSearch(item, data, options);
  return found.searchable ? query : undefined;
}

/** "Skill Level 20: Rain of Blades", "Support: Healing Runes": the gem named, among those the trade site knows. */
export function rewardGem(text: string, names: string[]): { name: string; level?: number } | undefined {
  const read = /^\s*(?:skill|support)\s*(level\s*(\S+))?\s*[:;]\s*(.+)$/i.exec(text);
  if (!read) return undefined;
  const digits = read[2]?.replace(/[oO]/g, "0").replace(/[lI|]/g, "1");
  // A level that can't be read: another level's price would be wrong.
  if (read[1] && !/^\d+$/.test(digits ?? "")) return undefined;
  const shape = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim();
  const wanted = shape(read[3]!);
  const ranked = names.map((name) => ({ name, score: similarity(wanted, shape(name)) })).sort((a, b) => b.score - a.score);
  const [best, next] = ranked;
  if (!best || best.score < 0.85 || (best.score < 1 && next && next.score === best.score)) return undefined;
  return { name: best.name, ...(digits ? { level: Number(digits) } : {}) };
}

export const gemRewardQuery = ({ name, level }: { name: string; level?: number }, saleType: SaleType) => ({
  query: {
    status: { option: saleType }, type: name, stats: [{ type: "and", filters: [] }],
    filters: { type_filters: { filters: { category: { option: "gem" } } }, ...(level ? { misc_filters: { filters: { gem_level: { min: level } } } } : {}) },
  },
  sort: { price: "asc" },
});

/** What is known of an item's price: a value, null (none found), "wait" (being searched), undefined (not searched). */
export type Priced = number | null | "wait" | undefined;

/** One label in each item's cells, and the total of those priced. Under one Chaos Orb: greyed. */
export function tabLabels(match: TabMatch<StashItem>, at: { x: number; y: number }, priceOf: (item: StashItem) => Priced, units: string[], rates: Partial<Record<string, number>>, best: boolean) {
  const priced = match.items.map((item) => ({ item, value: priceOf(item) }));
  const values = priced.map((p) => p.value).filter((v): v is number => typeof v === "number");
  const highest = best && values.length > 1 ? Math.max(...values) : undefined;
  const { grid } = match;
  // A quad tab's cell is too narrow for "1.2 div".
  const compact = match.layout.quad;
  const labels: Label[] = priced.map(({ item, value }) => {
    const known = typeof value === "number";
    const text = known ? shortPrice(value, units, rates) || formatPrice(value) : value === "wait" ? "…" : "–";
    return {
      x: Math.round(at.x + grid.left + item.x * grid.cell) + 2,
      y: Math.round(at.y + grid.top + item.y * grid.cell) + 2,
      height: Math.round(item.h * grid.cell) - 4,
      cell: Math.round(item.w * grid.cell) - 4,
      text: compact ? text.replace(" div", "d").replace(" ", "") : text,
      compact,
      muted: !known || value < (rates.chaos ?? 0),
      best: known && value === highest,
    };
  });
  return { labels, total: values.reduce((sum, v) => sum + v, 0), waiting: priced.filter((p) => p.value === "wait").length };
}
