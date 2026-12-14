/** Don't search "Sony Sony WH-1000XM5" when the name already includes the brand. */
export function searchQueryForPreset(brand: string, name: string): string {
  const b = brand.trim();
  const n = name.trim();
  if (!b) return n;
  if (n.toLowerCase().includes(b.toLowerCase())) return n;
  return `${b} ${n}`;
}
