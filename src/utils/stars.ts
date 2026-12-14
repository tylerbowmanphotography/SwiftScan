export type StarFill = "full" | "half" | "empty";

/** Five slots for a 0–5 average: full at .75, half at .25, otherwise empty. */
export function starFills(stars: number): StarFill[] {
  const v = Number.isFinite(stars) ? Math.max(0, Math.min(5, stars)) : 0;
  return Array.from({ length: 5 }, (_, i) => {
    const d = v - i;
    if (d >= 0.75) return "full";
    if (d >= 0.25) return "half";
    return "empty";
  });
}
