/**
 * Pack measured row heights into physical page capacity. The last page also
 * needs room for totals; an oversized item is never silently omitted.
 * Returns row counts, in saved order (zero is possible for a totals-only page).
 */
export function paginateSalesInvoice(rowHeights: readonly number[], bodyCapacity: number, lastCapacity: number): number[] {
  if (!rowHeights.length) return [0];
  const rows = rowHeights.map(h => Number.isFinite(h) && h > 0 ? h : 1);
  const capacity = Math.max(1, bodyCapacity);
  const finalCapacity = Math.max(0, Math.min(capacity, lastCapacity));
  const counts: number[] = [];
  const suffix = new Array<number>(rows.length + 1).fill(0);
  for (let i = rows.length - 1; i >= 0; i--) suffix[i] = suffix[i+1] + rows[i];
  let start = 0;
  while (start < rows.length) {
    if (suffix[start] <= finalCapacity) {
      counts.push(rows.length - start);
      return counts;
    }
    let end = start, height = 0;
    while (end < rows.length && height + rows[end] <= capacity) {
      height += rows[end++];
    }
    if (end === start) end++; // Always preserve even exceptionally tall rows.
    // If only the final-page totals prevent fitting, leave one row with them
    // when possible, instead of a second page containing only totals.
    if (end === rows.length && end - start > 1 && rows[end-1] <= finalCapacity) end--;
    counts.push(end - start);
    start = end;
  }
  counts.push(0); // An unusually tall last row needs its own totals page.
  return counts;
}
