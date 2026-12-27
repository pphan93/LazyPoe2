// Where a normal or quad stash tab is on a picture of the game, and which of the user's public tabs it is.
// Adapted from Kalandra (https://github.com/davidcristian/Kalandra), Copyright (c) 2026 davidcristian,
// under the GNU AGPL v3: see NOTICE.md in this folder.

/** BGRA pixels, top row first (as ocr.rs captures them). `game`: the whole game window's size. */
export interface Picture { width: number; height: number; data: Uint8Array | Uint8ClampedArray; game: { width: number; height: number } }
export interface Layout { quad: boolean; folder: boolean; controller: boolean }
export interface Grid { left: number; top: number; cell: number }
export interface Placed { x: number; y: number; w: number; h: number }

type GridOf = (layout: Layout) => Grid;
type Kind = "item" | "empty" | "other";
type State = "filled" | "empty" | "unknown";

export const PLACES = [
  { controller: false, folder: true }, { controller: false, folder: false },
  { controller: true, folder: true }, { controller: true, folder: false },
];
export const sideOf = (quad: boolean) => (quad ? 24 : 12);

/** The tab's grid in pixels of the game window: fractions of its height, measured on screenshots. */
export function stashGrid({ width, height }: Picture["game"], { quad, folder, controller }: Layout): Grid {
  const wider = width / height - 16 / 9;
  const at = controller
    ? { left: 311 / 1440 + 0.43 * wider, top: 229 / 1440, cell: 72 / 1440, row: 5 / 1440 }
    : { left: 17 / 1080, top: 161 / 1080, cell: 52.5 / 1080, row: 47 / 1440 };
  return { left: height * at.left, top: height * (folder ? at.top : at.top - at.row), cell: (height * at.cell) / (quad ? 2 : 1) };
}

/** An item's background (navy, red when unusable, green under the mouse), an empty cell, or anything else. */
export function pixelKind(r: number, g: number, b: number): Kind {
  if (b - Math.max(r, g) >= 18 || r - Math.max(g, b) >= 25 || (Math.max(r, b) <= 20 && g - Math.max(r, b) >= 18)) return "item";
  const brightest = Math.max(r, g, b);
  return brightest <= 40 && brightest - Math.min(r, g, b) <= 10 ? "empty" : "other";
}

function pixel(image: Picture, x: number, y: number): [number, number, number] | null {
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return null;
  const at = (y * image.width + x) * 4;
  return [image.data[at + 2]!, image.data[at + 1]!, image.data[at]!];
}

/** Each cell's state, row by row, from its four corners: the art covers its middle. */
function cellStates(image: Picture, grid: Grid, side: number): State[] {
  return Array.from({ length: side * side }, (_, i) => {
    const column = i % side, row = Math.floor(i / side);
    const kinds = [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].map(([dx, dy]) => {
      const p = pixel(image, grid.left + (column + dx!) * grid.cell, grid.top + (row + dy!) * grid.cell);
      return p ? pixelKind(...p) : "other";
    });
    const count = (kind: Kind) => kinds.filter((k) => k === kind).length;
    return count("item") >= 2 ? "filled" : !count("item") && count("empty") >= 3 ? "empty" : "unknown";
  });
}

/** Whether a side of a quad tab's cell has a grid line; null when item art or something else covers it. */
function hasLine(image: Picture, grid: Grid, across: boolean, line: number, cell: number): boolean | null {
  const brightness = (offset: number, isCell: boolean): number | null => {
    const place = (line + offset) * grid.cell;
    let sum = 0;
    for (const along of [0.15, 0.3, 0.7, 0.85]) {
      const other = (cell + along) * grid.cell;
      const p = across ? pixel(image, grid.left + place, grid.top + other) : pixel(image, grid.left + other, grid.top + place);
      if (!p || (isCell && pixelKind(...p) === "other")) return null;
      sum += (p[0] + p[1] + p[2]) / 3;
    }
    return sum / 4;
  };
  const before = brightness(-0.15, true), after = brightness(0.15, true);
  if (before === null || after === null) return null;
  const reach = Math.max(1, Math.round(0.08 * grid.cell));
  let brightest = 0;
  for (let d = -reach; d <= reach; d++) brightest = Math.max(brightest, brightness(d / grid.cell, false) ?? 0);
  return brightest - Math.max(before, after) >= 10;
}

/** The share of sides with a line, on the lines every tab has or (`half`) on those only a quad tab has; null: too few readable. */
function lineShare(image: Picture, grid: Grid, across: boolean, half: boolean): number | null {
  let sides = 0, lines = 0;
  for (let line = half ? 1 : 2; line < 24; line += 2)
    for (let cell = 0; cell < 24; cell++) {
      const found = hasLine(image, grid, across, line, cell);
      if (found === null) continue;
      sides++;
      if (found) lines++;
    }
  return sides < 12 ? null : lines / sides;
}

/** The layout of the stash grid on the picture, whatever is in it; null when none is seen. */
export function readLayout(image: Picture, gridOf: GridOf = (l) => stashGrid(image.game, l)): Layout | null {
  let best: { place: (typeof PLACES)[number]; grid: Grid; share: number } | null = null;
  for (const place of PLACES) {
    const grid = gridOf({ quad: true, ...place });
    const down = lineShare(image, grid, false, false) ?? 0, across = lineShare(image, grid, true, false) ?? 0;
    if (down < 0.5 || across < 0.15) continue;
    if (!best || down + across > best.share) best = { place, grid, share: down + across };
  }
  if (!best) return null;
  const { place, grid } = best;
  const between = [true, false].map((across) => lineShare(image, grid, across, true)).filter((s): s is number => s !== null);
  if (!between.length) return null;
  if (between.every((s) => s >= 0.5)) return { quad: true, ...place };
  return between.every((s) => s <= 0.2) ? { quad: false, ...place } : null;
}

export interface TabMatch<T> { name: string; items: T[]; layout: Layout; grid: Grid }

/**
 * Which tab the picture shows, among the listed items by tab name: the one whose items are where filled cells
 * are. `unread`: the account has more items than were read, so a filled cell without a listed item says nothing.
 */
export function matchTab<T extends Placed>(image: Picture, shown: Layout, tabs: Map<string, T[]>, unread = false, gridOf: GridOf = (l) => stashGrid(image.game, l)): TabMatch<T> | null {
  const side = sideOf(shown.quad), grid = gridOf(shown);
  const states = cellStates(image, grid, side);
  let best: { match: TabMatch<T>; share: number } | null = null;
  for (const [name, items] of tabs) {
    if (items.some((i) => i.x + i.w > side || i.y + i.h > side)) continue;
    const filled = new Set(items.flatMap((i) => Array.from({ length: i.w * i.h }, (_, k) => (i.y + Math.floor(k / i.w)) * side + i.x + (k % i.w))));
    if (!filled.size) continue;
    const seen = [...filled].filter((at) => states[at] === "filled").length / filled.size;
    const share = states.filter((s, at) => s === (filled.has(at) ? "filled" : "empty")).length / states.length;
    // With one or two cells filled, another tab nearly as empty would match too.
    if (seen < 0.9 || (!unread && share < (filled.size < 3 ? 0.99 : 0.9))) continue;
    if (!best || share > best.share) best = { match: { name, items, layout: shown, grid }, share };
  }
  return best?.match ?? null;
}
