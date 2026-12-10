/** Ask the app shell to remount POS after the recovered form is durably staged.
 * This avoids a window reload, which can stall or be blocked in desktop mode.
 */
export const POS_DRAFT_REHYDRATE_EVENT = 'lobnan-pos-draft-rehydrate';

/** A stalled IndexedDB transaction must not trap the cashier in a disabled dialog.
 * Timeout never implies a successful write; the original source draft is preserved.
 */
export async function waitForCashierDraftCheckpoint(
  checkpoint: Promise<void>,
  timeoutMs = 12000
): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      checkpoint,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('CASHIER_DRAFT_CHECKPOINT_TIMEOUT')), timeoutMs);
      })
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

/** Read-only discovery of cashier drafts stranded under an older tab slot.
 * Never auto-replay a financial sale or silently take another open tab's form.
 */
export interface RecoverableCashierDraft {
  key: string;
  raw: string;
  timestamp: number;
  draftId: string;
  itemPreview: string;
}
/** Keep discovery and restoration aligned with the cashier's startup rehydration.
 * A visible recovery candidate must have a complete, owner-scoped editable form.
 */
export function isRestorableCashierDraft(candidate: unknown, ownerId: string): boolean {
  if (!ownerId || !candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  const draft = candidate as Record<string, unknown>;
  if (draft.ownerId !== ownerId || !Array.isArray(draft.tableLines) || draft.tableLines.length === 0) return false;
  if (draft.editingInvoiceId || draft.revisionTarget) return false; // Official edits must be reopened from history.
  return draft.tableLines.every((line: unknown) => {
    if (!line || typeof line !== 'object' || Array.isArray(line)) return false;
    const item = line as Record<string, unknown>;
    return typeof item.id === 'string' && typeof item.itemName === 'string';
  });
}

export function findRecoverableCashierDrafts(
  storage: Pick<Storage, 'length' | 'key' | 'getItem'>,
  ownerId: string,
  activeKey: string,
  activeDraftId?: string
): RecoverableCashierDraft[] {
  if (!ownerId) return [];
  const prefix = 'pos_active_full_draft:' + ownerId + ':';
  const drafts: RecoverableCashierDraft[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !key.startsWith(prefix) || key === activeKey) continue;
      const raw = storage.getItem(key);
      if (!raw) continue;
      let candidate: any;
      try { candidate = JSON.parse(raw); } catch { continue; }
      if (!isRestorableCashierDraft(candidate, ownerId) ||
          (activeDraftId && candidate.draftId === activeDraftId)) continue;
      const names = candidate.tableLines
        .filter((line: any) => line && typeof line.itemName === 'string' &&
          line.itemName.trim())
        .map((line: any) => line.itemName.trim());
      if (!names.length && !String(candidate.invoiceNotes || '').trim()) continue;
      drafts.push({
        key, raw, draftId: String(candidate.draftId || ''),
        timestamp: Number.isFinite(candidate.timestamp) ? candidate.timestamp : 0,
        itemPreview: names.slice(0, 2).join('، ') || 'مسودة مع ملاحظات'
      });
    }
  } catch { return drafts.sort((a, b) => b.timestamp - a.timestamp).slice(0, 8); }
  return drafts.sort((a, b) => b.timestamp - a.timestamp).slice(0, 8);
}

/** Explicitly discard one unchanged, owner-scoped recovery copy only.
 * Never touch the active form, PostgreSQL holds, or the durable posting outbox.
 */
export function discardRecoverableCashierDraft(
  storage: Pick<Storage, 'getItem' | 'removeItem'>,
  ownerId: string,
  activeKey: string,
  activeDraftId: string,
  candidate: RecoverableCashierDraft
): boolean {
  if (!ownerId || candidate.key === activeKey ||
      !candidate.key.startsWith('pos_active_full_draft:' + ownerId + ':')) return false;
  const raw = storage.getItem(candidate.key);
  if (raw === null || raw !== candidate.raw) return false;
  let draft: any;
  try { draft = JSON.parse(raw); } catch { return false; }
  if (!draft || draft.ownerId !== ownerId || !Array.isArray(draft.tableLines) ||
      String(draft.draftId || '') !== candidate.draftId ||
      (activeDraftId && draft.draftId === activeDraftId)) return false;
  storage.removeItem(candidate.key);
  return storage.getItem(candidate.key) === null;
}
