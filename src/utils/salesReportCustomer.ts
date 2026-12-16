import type {Invoice, Party} from '../types';
import {invoiceCustomerLabel} from './customerDisplayName';

export function salesReportCustomerName(invoice:Invoice,parties:readonly Party[]):string {
  return invoiceCustomerLabel(invoice,parties,'عميل غير محدد');
}
