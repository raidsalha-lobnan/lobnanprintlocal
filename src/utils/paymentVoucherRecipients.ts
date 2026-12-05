import type {Party,Employee,ExpenseItem} from '../types';
import type {ComboboxOption} from '../components/common/AutocompleteCombobox';
import {isCashSupplier} from './cashSupplier';
import {isCashCustomerParty,sortPartiesByCode} from './partyUtils';

export type PaymentTarget = 'supplier'|'customer'|'employee'|'expense';

/**
 * A voucher can DISPLAY every centrally synchronized supplier, including the
 * permanent cash supplier, but cannot settle a debt against a cash-only party.
 * Disabled options remain visible to explain why they cannot be paid.
 *
 * Never manufacture a missing supplier or substitute an employee/customer ID
 * when the user switches the selected recipient type.
 */
export function paymentVoucherRecipientOptions(
  target:PaymentTarget,
  parties:readonly Party[],
  employees:readonly Employee[],
  expenses:readonly ExpenseItem[]
):ComboboxOption[]{
  const visible=(p:Party)=>!(p as Party&{_deleted?:boolean;deletedAt?:string})._deleted&&
    !(p as Party&{_deleted?:boolean;deletedAt?:string}).deletedAt;
  if(target==='supplier'){
    return sortPartiesByCode(parties.filter(p=>visible(p)&&(p.type==='supplier'||p.type==='both')))
      .map(p=>({id:p.id,name:p.name,code:p.code,
        badge:isCashSupplier(p)?'مورد نقدي':(Number.isFinite(p.balance)&&p.balance!==0?'رصيد: '+Math.abs(p.balance).toFixed(2):undefined),
        disabled:isCashSupplier(p),
        subText:isCashSupplier(p)?'للشراء النقدي فقط؛ لا يُصدر عليه سند سداد ذمة مستقل':undefined
      }));
  }
  if(target==='customer'){
    return sortPartiesByCode(parties.filter(p=>visible(p)&&(p.type==='customer'||p.type==='both')&&!p.isSubCustomer))
      .map(p=>({id:p.id,name:p.name,code:p.code,
        disabled:isCashCustomerParty(p),
        subText:isCashCustomerParty(p)?'الزبون النقدي العام غير مخصص لسند صرف مستقل':undefined
      }));
  }
  if(target==='employee'){
    return [...employees].sort((a,b)=>a.code.localeCompare(b.code,'en',{numeric:true}))
      .map(e=>({id:e.id,name:e.name,code:e.code,extraSearchCorpus:e.jobTitle,
        disabled:e.status==='terminated',
        subText:e.status==='terminated'?'موظف منتهية خدمته — راجع سجله':e.jobTitle
      }));
  }
  return expenses
    .filter(e=>e.expensePostingVersion===1&&e.status!=='reversed'&&
      Number.isFinite(e.remainingAmount)&&Number(e.remainingAmount)>0.005)
    .map(e=>({id:e.id,name:e.beneficiary||'مصروف مستحق',
      code:e.voucherNumber||e.taxInvoiceNumber||e.id,
      badge:'متبقٍ: '+Number(e.remainingAmount).toFixed(2)+' '+(e.currency||'ILS'),
      subText:e.categoryName
    }));
}

export function recipientTargetTitle(target:PaymentTarget):string {
 return target==='supplier'?'المورد المستلم':target==='customer'?'العميل المستلم':
   target==='employee'?'الموظف المستلم (سلفة)':'فاتورة المصروف المستحقة';
}
