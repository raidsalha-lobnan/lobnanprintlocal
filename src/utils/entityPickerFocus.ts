/** Entity lookups are editable match inputs, not ordinary dropdowns or amounts.
 * Mark shared pickers explicitly; recognize legacy Arabic/English search fields.
 * Do not select dates, numeric values, passwords or free-form descriptions.
 */
export interface EntityPickerInputInfo {
  type?: string;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  dataset?: {entitySearch?: string};
}
export function isEntityPickerTextInput(input: EntityPickerInputInfo): boolean {
  if (input.disabled || input.readOnly) return false;
  if (!['text', 'search'].includes(String(input.type || '').toLowerCase())) return false;
  if (input.dataset?.entitySearch === 'true') return true;
  const hint = String(input.placeholder || '');
  return /(ابحث|اختر|اكتب|البحث|search|choose|select)/i.test(hint)
    && /(عميل|زبون|مورد|موظف|صنف|الجهة|الطرف|المستفيد|المستلم|customer|supplier|employee|item|product|party)/i.test(hint);
}
