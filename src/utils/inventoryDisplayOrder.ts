import type {CategoryDefinition, InventoryItem} from '../types';

type InventoryRow = Pick<InventoryItem, 'id' | 'name'> & {code?: string};
type InventoryGroup = Pick<CategoryDefinition, 'id' | 'name'>;

const orderedViews = new WeakSet<readonly InventoryRow[]>();
const skuCollator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});
const cmp = (a: string, b: string) => skuCollator.compare(a, b);

/** Natural, deterministic SKU order. Unnumbered legacy rows follow coded rows. */
export function compareInventoryByCode(a: InventoryRow, b: InventoryRow): number {
  const ac = (a.code || '').trim(), bc = (b.code || '').trim();
  return Number(!ac) - Number(!bc)
    || cmp(ac, bc)
    || cmp(a.name || '', b.name || '')
    || cmp(a.id || '', b.id || '')
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Presentation only: never mutate, renumber or write catalog records. */
export function sortInventoryForDisplay<T extends InventoryRow>(items: readonly T[]): T[] {
  const ordered = [...items].sort(compareInventoryByCode);
  orderedViews.add(ordered);
  return ordered;
}

/** Ordered read-only directory arrays produced by the presentation helper. */
export function isInventoryDisplayOrdered(items: readonly InventoryRow[]):boolean {
  return orderedViews.has(items);
}

/** Include categories actually referenced by stock, including legacy/custom categories. */
export function inventoryCategoryOptions<T extends {category: string}>(
  items: readonly T[],
  configured: readonly InventoryGroup[],
  fallbackNames: Readonly<Record<string, {name: string}>> = {},
): Array<{id: string; name: string; count: number}> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (!item.category) continue;
    counts.set(item.category, (counts.get(item.category) || 0) + 1);
  }
  const known = new Set<string>();
  const result: Array<{id: string; name: string; count: number}> = [];
  for (const group of configured) {
    if (known.has(group.id)) continue;
    known.add(group.id);
    result.push({id: group.id, name: group.name, count: counts.get(group.id) || 0});
  }
  for (const id of [...counts.keys()].filter(id => !known.has(id)).sort((a,b)=>a.localeCompare(b,'ar'))) {
    result.push({id, name: fallbackNames[id]?.name || id, count: counts.get(id) || 0});
  }
  return result;
}