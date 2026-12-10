import React from 'react';
import {CustomerDisplayControl} from './CustomerDisplayControl';
import type {CustomerDisplayLine} from '../../utils/customerDisplayData';

/**
 * Invoice price display embedded in the cashier header.
 *
 * The customer-screen button below the price uses the SAME validated
 * Windows/browser bridge as every other cashier control. Do not add
 * a second Electron IPC protocol or a parallel popup implementation.
 */
export const PosCustomerPricePanel:React.FC<{
  amount:number;
  currency:string;
  lines:readonly CustomerDisplayLine[];
  enabled:boolean;
}>=({amount,currency,lines,enabled})=>{
  const money=(Number.isFinite(amount)?amount:0).toLocaleString('en-US',{
    minimumFractionDigits:2,maximumFractionDigits:2
  });
  const currencyLabel=currency==='ILS'?'₪':(currency||'₪');

  return (
    <div className="flex h-full w-full min-h-[116px] flex-col gap-1"
      data-testid="pos-customer-price-panel">
      <div className="flex min-h-[90px] w-full flex-1 flex-col items-center justify-center overflow-hidden rounded-lg border-2 border-slate-800 bg-black px-2 py-2 shadow-inner">
        <span className="text-[11px] font-bold text-slate-300">إجمالي الفاتورة</span>
        <div className="max-w-full truncate font-mono text-[clamp(30px,4.2vw,62px)] font-black leading-none tracking-tight tabular-nums text-red-500"
          dir="ltr" data-testid="pos-price-total">{money}</div>
        <span className="text-xs font-bold text-slate-200">{currencyLabel}</span>
      </div>
      <div data-testid="customer-display-under-price"
        className="flex shrink-0 items-center justify-center">
        <CustomerDisplayControl
          lines={lines} amount={amount} currency={currencyLabel} enabled={enabled}/>
      </div>
    </div>
  );
};
