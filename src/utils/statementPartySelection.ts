import type {Party} from '../types';

export type StatementPartyKind = 'customer' | 'supplier';

/** 'both' is an intentional dual-role account; no single-role supplier enters customer results. */
export function matchesStatementPartyKind(
  party: Pick<Party, 'type'> | null | undefined,
  kind: StatementPartyKind
): boolean {
  return !!party && (party.type === kind || party.type === 'both');
}

export function statementPartiesForKind<T extends Pick<Party, 'type'>>(
  parties: readonly T[],
  kind: StatementPartyKind
): T[] {
  return parties.filter(party => matchesStatementPartyKind(party, kind));
}

export function initialStatementPartyKind(
  party: Pick<Party, 'type'> | null | undefined
): StatementPartyKind {
  return party?.type === 'supplier' ? 'supplier' : 'customer';
}
