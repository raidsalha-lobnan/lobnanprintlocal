import React from 'react';

interface StatementClosingTotalLineProps {
  words: string;
  amount: string;
  currency: string;
}

/** One RTL print-safe totals line shared by customer, supplier and employee statements. */
export const StatementClosingTotalLine: React.FC<StatementClosingTotalLineProps> = ({
  words, amount, currency
}) => (
  <div
    data-statement-closing-total
    dir="rtl"
    className="statement-closing-total flex w-full items-center justify-between gap-2 whitespace-nowrap rounded border border-slate-300 bg-white px-1.5 py-1 text-[10px] leading-tight text-slate-900 print:text-[9px]"
  >
    <span className="min-w-0 text-right font-semibold">
      <strong>الإجمالي كلمات:</strong>{' '}
      <span className="font-arabic">{words}</span>
    </span>
    <span className="shrink-0 text-left font-semibold">
      <strong>الإجمالي أرقام:</strong>{' '}
      <bdi dir="ltr" className="font-mono font-black tabular-nums">{amount} {currency}</bdi>
    </span>
  </div>
);
