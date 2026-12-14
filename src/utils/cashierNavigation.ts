import type {CashierOperation} from './cashierOperationMode';
import type {MultiItemDraftInvoice} from '../services/liveSheetService';
export type CashierRequest={operation:CashierOperation;partyId?:string;sourceId?:string;documentId?:string;
  /** Pre-posting Excel draft handoff: not an existing invoice edit. */
  excelDraft?:MultiItemDraftInvoice; excelDraftIndex?:number; excelDraftTotal?:number;
};
let pending:CashierRequest|undefined;
export function requestCashier(request:CashierRequest,navigate:(tab:string)=>void,authorized:boolean){
 if(!authorized){alert('لا تملك صلاحية فتح الكاشير لهذه العملية.');return;}
 pending={...request};navigate('pos');
}
export function consumeCashierRequest(){const request=pending;pending=undefined;return request;}

export function peekCashierRequest(){return pending;}
