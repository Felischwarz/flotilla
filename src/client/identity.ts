import type { Agent } from './types.ts';

/* IDENTITY IS TWO AXES: a colour AND a pattern.

   Colour alone does not scale. Twelve hues over hundreds of agents means every
   twelfth pane wears the same face, and those twelve sat in one narrow band of
   the wheel, so several read as "the blue one". A second, INDEPENDENT axis
   multiplies instead of adding: 15 colours × 8 patterns = 120 faces before two
   panes look alike.

   Still deliberately free of green, amber and red, because those three are the
   traffic light — an identity colour that looks like a state is worse than no
   identity colour at all. That leaves the cool half of the wheel, so the spread
   is bought with LIGHTNESS as well as hue: pale, mid and deep per family. */
const PALETTE = [
  '#67e8f9', '#22d3ee', '#0891b2', '#bae6fd', '#3b82f6', '#818cf8',
  '#4f46e5', '#c4b5fd', '#a855f7', '#f5d0fe', '#e879f9', '#c026d3',
];
/* CHOSEN BY MEASUREMENT, not by eye. Two rules decide the set:

   · at least 38° of hue from green (done), amber (needs you) and red (failed).
     A first draft broke this twice — a teal 30.6° from green painted an
     unmistakably GREEN letterhead onto a finished-looking pane, and a pink sat
     29.6° from red. Achieved: 45°.
   · no near-neutrals. Grey is already spoken for: `--rest` and `--off` mean
     "this one is idle", and an identity that reads as a state is worse than no
     identity.

   Those two leave a band of only 180°–322°, so the twelve were then picked to
   MAXIMISE the smallest perceptual distance between any two of them (redmean).
   A hand-picked list of fifteen had two entries 25 apart — two pale blues no
   one could tell apart; these twelve are never closer than 99. Fewer colours,
   each further from every other, and the pattern axis buys back the count. */
const PATTERNS = 12;
/* FNV-1a plus an avalanche step. The obvious `h*31 + c` hash collided badly
   here: agent ids are hex, and 31 mod 12 leaves the low bits barely mixed, so
   three of four agents came out the same colour. Measured before/after. */
function hashOf(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
const idOf = (a: Agent) => a.id || a.sessionId || '';
export function colorOf(a: Agent) { return PALETTE[hashOf(idOf(a)) % PALETTE.length]; }
/* A DIFFERENT seed on purpose: hashed from the same one, colour and pattern
   would move together and the second axis would buy nothing. */
export function patternOf(a: Agent) { return hashOf('pattern:' + idOf(a)) % PATTERNS; }
export const patClass = (a: Agent) => 'pat' + patternOf(a);
