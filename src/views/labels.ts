/** One label over the game (labels.rs has the same fields). */
export interface Label {
  x: number;
  y: number;
  height: number;
  text: string;
  /** A reward without a price: greyed. */
  muted?: boolean;
  /** The note while the list is read again by itself: "OCR ON", green dot. */
  live?: boolean;
  /** The most expensive line: in the chosen colour. */
  best?: boolean;
  /** The width of the stash cell the price is written in; 0: beside a line. */
  cell?: number;
  /** In a quad tab's cell: larger for its width, or it couldn't be read. */
  compact?: boolean;
}
