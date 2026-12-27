# Stash prices: where this code comes from

`grid.ts` (finding a stash tab's grid on the picture, and which tab it is) and `estimate.ts` (the value worked out
from the cheapest listings) are adapted from [Kalandra](https://github.com/davidcristian/Kalandra), version 0.27.3:

> Kalandra, Copyright (c) 2026 davidcristian. Licensed under the GNU Affero General Public License, version 3.

These two files stay under the **GNU AGPL v3** (<https://www.gnu.org/licenses/agpl-3.0.txt>). The rest of LazyPoe2 is
under the GPL v3, whose section 13 allows the two to be combined and distributed together.

Changed on 2026-12-26: condensed into two files, reads BGRA pixels, finds the open tab among all the public tabs
instead of one with a set name, no Ritual window, no manual correction, no black bars at the sides.
Changed on 2026-12-27: the controller layout moves right by half of the extra width (measured at 3440 x 1440).
The rest of this folder is LazyPoe2's own, on Kalandra's idea.
