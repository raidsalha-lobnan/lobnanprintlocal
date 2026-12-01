import React from 'react';
import {RefreshCw} from 'lucide-react';
import {CASHIER_OPERATION_META,type CashierOperation} from '../../utils/cashierOperationMode';
export function CashierOperationButton({mode,onCycle,disabled=false}:{mode:CashierOperation;onCycle:()=>void;disabled?:boolean}){
 const meta=CASHIER_OPERATION_META[mode];
 return <button type="button" data-testid="cashier-operation-cycle" data-operation={mode} disabled={disabled} onClick={onCycle} title="تبديل نوع العملية" style={{backgroundColor:meta.color}} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-black/10 px-2 py-1 text-xs font-bold text-white disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5"/>{meta.label}</button>;
}
