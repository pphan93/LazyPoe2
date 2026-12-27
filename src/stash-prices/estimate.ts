// What an item is worth, from the cheapest listings of a search.
// Adapted from Kalandra (https://github.com/davidcristian/Kalandra), Copyright (c) 2026 davidcristian,
// under the GNU AGPL v3: see NOTICE.md in this folder.

/** One listing: its price in the league's primary currency, and since when it is listed. */
export interface Ask { price: number; seller: string; instant: boolean; age: number }

const HOUR = 3_600_000;

/**
 * The price a quarter of the sellers, by weight, ask as much or less for; null under three sellers. An older
 * listing weighs more: nobody bought at its price. One far under the median that isn't an instant buyout is
 * likely price fixing, and left out.
 */
export function estimate(asks: Ask[]): number | null {
  const cheapest = new Map<string, Ask>();
  for (const ask of asks) if (ask.price > 0 && !(cheapest.get(ask.seller)!?.price <= ask.price)) cheapest.set(ask.seller, ask);
  const sellers = [...cheapest.values()].sort((a, b) => a.price - b.price);
  const median = sellers[Math.floor(sellers.length / 2)]?.price ?? 0;
  const kept = sellers.filter((a) => a.instant || a.price >= median * 0.4);
  if (kept.length < 3) return null;
  const ages = kept.map((a) => a.age).sort((a, b) => a - b);
  const half = Math.min(Math.max(ages[Math.floor(ages.length / 2)]!, HOUR / 4), 12 * HOUR);
  const weights = kept.map((a) => a.age / (a.age + half));
  const quarter = weights.reduce((sum, w) => sum + w, 0) / 4;
  let sum = 0;
  const at = weights.findIndex((w) => (sum += w) >= quarter);
  // Never the cheapest seller alone.
  return Math.max(kept[Math.max(at, 0)]!.price, kept[1]!.price);
}
