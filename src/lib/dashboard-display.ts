/** Number of filled stars (0-5) for a CSAT average such as "4.3". */
export function filledCsatStars(average: string | number | null | undefined): number {
  const n = typeof average === 'number' ? average : Number.parseFloat(average ?? '');
  if (!Number.isFinite(n)) return 0;
  return Math.min(5, Math.max(0, Math.round(n)));
}
