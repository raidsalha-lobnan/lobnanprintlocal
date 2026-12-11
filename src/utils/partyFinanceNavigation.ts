/** One-shot in-memory navigation from the customer directory to the existing
 * official receipt, payment or debt-clearing registers. Never posts a financial
 * command, persists a draft or carries a complete party/customer record.
 */
export const PARTY_FINANCE_OPEN_EVENT = 'lobnan:open-official-party-finance';

export type PartyFinanceKind = 'receipt' | 'payment' | 'clearing';
export interface PartyFinanceIntent {
  kind: PartyFinanceKind;
  ownerId: string;
  partyId: string;
  subCustomerId?: string;
  suggestedAmount?: number;
}
export const partyFinanceRoute = (kind: PartyFinanceKind): string =>
  kind === 'receipt' ? 'receipt_vouchers' :
  kind === 'payment' ? 'payment_vouchers' : 'debt_clearing';

export function validPartyFinanceIntent(raw: unknown, ownerId: string): raw is PartyFinanceIntent {
  if (!ownerId || !raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const value = raw as Record<string, unknown>;
  return (value.kind === 'receipt' || value.kind === 'payment' || value.kind === 'clearing') &&
    value.ownerId === ownerId &&
    typeof value.partyId === 'string' && value.partyId.length > 0 && value.partyId.length <= 256 &&
    (value.subCustomerId === undefined || (typeof value.subCustomerId === 'string' &&
      value.subCustomerId.length > 0 && value.subCustomerId.length <= 256)) &&
    (value.suggestedAmount === undefined || (typeof value.suggestedAmount === 'number' &&
      Number.isFinite(value.suggestedAmount) && value.suggestedAmount >= 0 &&
      value.suggestedAmount < 1e12));
}
export function openOfficialPartyFinance(intent: PartyFinanceIntent): void {
  window.dispatchEvent(new CustomEvent(PARTY_FINANCE_OPEN_EVENT, {detail:intent}));
}
