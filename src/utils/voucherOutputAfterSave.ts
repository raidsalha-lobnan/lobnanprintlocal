/** UI-only, one-shot output request, never a financial operation.
 * A posted payment can be shown/printed/exported WITHOUT reposting it.
 */
export type VoucherOutputAction='preview'|'print'|'pdf'|'pdf-single';
type Pending={id:string;action:VoucherOutputAction;createdAt:number};
let pending:Pending|null=null;
export function queuePostedVoucherOutput(id:string,action:VoucherOutputAction):void{
 if(!/^[a-z\d:_-]{1,200}$/i.test(id))throw Error('VOUCHER_OUTPUT_ID_INVALID');
 pending={id,action,createdAt:Date.now()};
}
export function consumePostedVoucherOutput(id:string):VoucherOutputAction|null{
 if(!pending||pending.id!==id)return null;
 const value=pending;
 pending=null;
 return Date.now()-value.createdAt<=120000?value.action:null;
}
export function clearPostedVoucherOutput():void{pending=null;}

