// The What-If completion badge color: a straight blend from 100% yellow at move 1 to 100% green at the last move.
// Row i of n (1-based) is (i - 1) / (n - 1) of the way to green; a single move is fully green.
export const YELLOW = [0xff, 0xd2, 0x3f];
export const GREEN = [0x2e, 0xe5, 0x9d];

/** The share of green (0 to 1) for row i of n (1-based). */
export const greenFraction = (i, n) => (n <= 1 ? 1 : (i - 1) / (n - 1));

/** The blended color as #rrggbb. */
export function blendYellowGreen(fraction) {
  const f = Math.max(0, Math.min(1, fraction));
  return '#' + YELLOW.map((y, k) => Math.round(y + (GREEN[k] - y) * f).toString(16).padStart(2, '0')).join('');
}
