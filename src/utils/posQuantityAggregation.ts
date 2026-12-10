/**
 * Determines whether another catalogue selection/barcode scan can safely
 * increment a cashier line, without losing a distinct printed specification.
 * The setting affects future selections only. It never rewrites saved invoices.
 */
export interface PosAggregationLine {
  inventoryItemId?: string;
  itemCode?: string;
  itemName: string;
  unit: string;
  unitPrice: number;
  hasDimensions: boolean;
  length: number;
  width: number;
  quantity: number;
  discount: number;
  tax: number;
  taxRate?: number;
  notes?: string;
  description?: string;
  attachments?: readonly unknown[];
  imageThumbnail?: string;
  sourceInvoiceLineIndex?: number;
}

export interface PosAggregationItem {
  id: string;
  name: string;
  code?: string;
  unit?: string;
  category?: string;
  imageUrl?: string;
}

export interface PosAggregationOptions {
  price: number;
  hasDimensions: boolean;
  taxEnabled: boolean;
}

const equal = (a: number, b: number): boolean =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.000001;

export function canAggregatePosQuantity(
  line: PosAggregationLine,
  item: PosAggregationItem,
  options: PosAggregationOptions,
): boolean {
  if (!item.id || line.inventoryItemId !== item.id) return false;
  if ((line.itemName || '').trim() !== item.name.trim()) return false;
  if ((line.itemCode || '').trim() !== (item.code || '').trim()) return false;
  if (!equal(Number(line.unitPrice), Number(options.price))) return false;
  const existingQuantity = Number(line.quantity);
  if (!Number.isFinite(existingQuantity) || existingQuantity <= 0) return false;
  if (line.hasDimensions !== options.hasDimensions) return false;
  if ((line.unit || '').trim() !== (item.unit || (options.hasDimensions ? 'م²' : 'حبة')).trim()) return false;

  // A fresh dimensional selection represents 1m x 1m x 1 piece. If an
  // earlier line has different measurements, it is a separate print job.
  if (options.hasDimensions &&
      (!equal(Number(line.length), 1) || !equal(Number(line.width), 1))) return false;

  // New catalogue additions have no per-line discount, handwritten text
  // or design attachment; never absorb them into a customised invoice line.
  if (!equal(Number(line.discount || 0), 0)) return false;
  if (!equal(Number(line.taxRate || 0), 0)) return false;
  if (!options.taxEnabled && !equal(Number(line.tax || 0), 0)) return false;
  if ((line.notes || '').trim()) return false;
  const defaultDescription = item.category === 'shields_gifts' ? 'شكر وعرفان وتكريم' : '';
  if ((line.description || '').trim() !== defaultDescription) return false;
  if ((line.attachments?.length || 0) > 0) return false;
  const photo = (line.imageThumbnail || '').trim();
  if (photo && photo !== (item.imageUrl || '').trim()) return false;

  // A loaded document's original line has its own financial/source identity.
  if (line.sourceInvoiceLineIndex !== undefined) return false;
  return true;
}
