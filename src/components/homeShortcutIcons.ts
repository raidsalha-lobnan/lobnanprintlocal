import type {LucideIcon} from 'lucide-react';
import {
 ShoppingCart,FileText,Printer,ClipboardList,ArrowDownLeft,ArrowUpRight,
 PackagePlus,ArrowLeftRight,Users,Truck,Boxes,FileCheck,RotateCcw,Warehouse,
 BarChart3,LayoutDashboard,BookOpenCheck,UserCheck,Wallet,Coins,BookOpen,
 Landmark,ContactRound,FileSpreadsheet,PackageSearch
} from 'lucide-react';
import type {HomeShortcutId} from '../utils/homeShortcutCatalog';

/** Shared icon identity for home screen and both customization menus. */
export const HOME_SHORTCUT_ICONS:Record<HomeShortcutId,LucideIcon>={
 pos:ShoppingCart,
 new_invoice:FileText,
 new_print_order:Printer,
 print_orders:ClipboardList,
 receipt_voucher:ArrowDownLeft,
 payment_voucher:ArrowUpRight,
 purchases:PackagePlus,
 treasury_transfer:ArrowLeftRight,
 customer_statement:Users,
 supplier_statement:Truck,
 parties:ContactRound,
 inventory:Boxes,
 quotations:FileCheck,
 sales_returns:RotateCcw,
 warehouses:Warehouse,
 reports:BarChart3,
 dashboard_info:LayoutDashboard,
 accounting:BookOpenCheck,
 employees:UserCheck,
 employees_payroll:FileSpreadsheet,
 employees_adjustments:Wallet,
 cheques:BookOpen,
 debt_clearing:Landmark,
 purchases_register:PackageSearch,
 purchases_suppliers:Truck
};
