/** One shared source of truth for desktop home and Settings shortcut menus.
 * The array saved in settings.homeShortcuts is ordered and synchronised by the existing
 * settings service. Empty [] is an intentional selection, not a reset to defaults.
 */
export const HOME_SHORTCUTS = [
  {
    "id": "pos",
    "title": "كاشير المبيعات",
    "description": "إنشاء فاتورة بيع من الكاشير",
    "code": "POS",
    "category": "operations",
    "route": "pos",
    "voucher": null,
    "requiredPermissions": [
      "view_pos"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-emerald-500 to-teal-700"
  },
  {
    "id": "new_invoice",
    "title": "سجل فواتير المبيعات",
    "description": "استعراض الفواتير والبحث والطباعة",
    "code": "INV",
    "category": "operations",
    "route": "invoices",
    "voucher": null,
    "requiredPermissions": [
      "view_invoices"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-teal-500 to-emerald-700"
  },
  {
    "id": "new_print_order",
    "title": "أمر تشغيل جديد",
    "description": "إنشاء أمر ورشة طباعة",
    "code": "PRINT",
    "category": "operations",
    "route": "new_print_order",
    "voucher": null,
    "requiredPermissions": [
      "view_print_orders"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-blue-500 to-sky-700"
  },
  {
    "id": "print_orders",
    "title": "متابعة أوامر الورشة",
    "description": "مراحل التصميم والطباعة والتسليم",
    "code": "JOBS",
    "category": "operations",
    "route": "print_orders",
    "voucher": null,
    "requiredPermissions": [
      "view_print_orders"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-violet-500 to-purple-700"
  },
  {
    "id": "receipt_voucher",
    "title": "سند قبض جديد",
    "description": "فتح محرر سند القبض الرسمي فوق الشاشة الحالية",
    "code": "REC",
    "category": "finance",
    "route": null,
    "voucher": "receipt",
    "requiredPermissions": [
      "view_accounting",
      "create_receipt"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-emerald-600 to-teal-800"
  },
  {
    "id": "payment_voucher",
    "title": "سند صرف جديد",
    "description": "فتح محرر سند الصرف الرسمي فوق الشاشة الحالية",
    "code": "PAY",
    "category": "finance",
    "route": null,
    "voucher": "payment",
    "requiredPermissions": [
      "view_accounting",
      "create_payment"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-rose-500 to-pink-700"
  },
  {
    "id": "purchases",
    "title": "فاتورة شراء جديدة",
    "description": "فتح محرر فاتورة شراء خامات مباشرة",
    "code": "BUY",
    "category": "inventory",
    "route": "purchases_new_invoice",
    "voucher": null,
    "requiredPermissions": [
      "view_inventory"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-amber-500 to-orange-700"
  },
  {
    "id": "treasury_transfer",
    "title": "تحويل بين الخزائن",
    "description": "فتح نموذج التحويل بين الصناديق والبنوك",
    "code": "XFER",
    "category": "finance",
    "route": "treasuries_new_transfer",
    "voucher": null,
    "requiredPermissions": [
      "view_accounting",
      "transfer_funds"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-violet-600 to-purple-800"
  },
  {
    "id": "customer_statement",
    "title": "كشف حساب عميل",
    "description": "تقرير حركة وذمة العميل",
    "code": "CUST",
    "category": "finance",
    "route": "report_customer_statement",
    "voucher": null,
    "requiredPermissions": [
      "view_reports"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-blue-500 to-indigo-700"
  },
  {
    "id": "supplier_statement",
    "title": "كشف حساب مورد",
    "description": "تقرير حساب المورد ودفعاته",
    "code": "SUPP",
    "category": "finance",
    "route": "report_supplier_statement",
    "voucher": null,
    "requiredPermissions": [
      "view_reports"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-indigo-500 to-violet-700"
  },
  {
    "id": "parties",
    "title": "العملاء والذمم",
    "description": "دليل العملاء والأرصدة والتعاملات",
    "code": "PARTY",
    "category": "finance",
    "route": "parties",
    "voucher": null,
    "requiredPermissions": [],
    "anyPermissions": [
      "view_settings",
      "view",
      "view_invoices",
      "view_pos"
    ],
    "isDefault": true,
    "gradient": "from-blue-600 to-indigo-700"
  },
  {
    "id": "inventory",
    "title": "المخزون والأصناف",
    "description": "الأصناف والكميات والتنبيهات",
    "code": "STOCK",
    "category": "inventory",
    "route": "inventory",
    "voucher": null,
    "requiredPermissions": [
      "view_inventory"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-orange-500 to-amber-700"
  },
  {
    "id": "quotations",
    "title": "عروض الأسعار",
    "description": "سجل عروض الأسعار وإدارتها",
    "code": "QUOTE",
    "category": "operations",
    "route": "quotations",
    "voucher": null,
    "requiredPermissions": [
      "view_invoices"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-cyan-500 to-blue-700"
  },
  {
    "id": "sales_returns",
    "title": "مرتجعات المبيعات",
    "description": "إدارة مرتجعات فواتير المبيعات",
    "code": "RET",
    "category": "operations",
    "route": "sales_returns",
    "voucher": null,
    "requiredPermissions": [
      "view_invoices"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-rose-500 to-red-700"
  },
  {
    "id": "warehouses",
    "title": "المستودعات وحركات المخزون",
    "description": "حركات وتحويلات المخازن",
    "code": "WH",
    "category": "inventory",
    "route": "warehouses",
    "voucher": null,
    "requiredPermissions": [
      "view_inventory"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-amber-600 to-orange-800"
  },
  {
    "id": "reports",
    "title": "التقارير والأرباح",
    "description": "مركز التقارير والضريبة والقوائم المالية",
    "code": "REP",
    "category": "reports",
    "route": "reports",
    "voucher": null,
    "requiredPermissions": [
      "view_reports"
    ],
    "anyPermissions": [],
    "isDefault": true,
    "gradient": "from-emerald-600 to-teal-800"
  },
  {
    "id": "dashboard_info",
    "title": "لوحة المعلومات والأرصدة",
    "description": "المبيعات والأرصدة ومؤشرات النشاط",
    "code": "DASH",
    "category": "reports",
    "route": "dashboard",
    "voucher": null,
    "requiredPermissions": [
      "view_dashboard"
    ],
    "anyPermissions": [],
    "isDefault": false,
    "gradient": "from-indigo-500 to-blue-700"
  },
  {
    "id": "accounting",
    "title": "دفتر اليومية والقيود",
    "description": "دفتر الأستاذ وقيود اليومية",
    "code": "ACC",
    "category": "finance",
    "route": "accounting",
    "voucher": null,
    "requiredPermissions": [
      "view_accounting"
    ],
    "anyPermissions": [],
    "isDefault": false,
    "gradient": "from-cyan-600 to-blue-800"
  },
  {
    "id": "employees",
    "title": "شؤون الموظفين",
    "description": "دليل الموظفين وبياناتهم",
    "code": "HR",
    "category": "finance",
    "route": "employees",
    "voucher": null,
    "requiredPermissions": [
      "view_settings"
    ],
    "anyPermissions": [],
    "isDefault": false,
    "gradient": "from-blue-600 to-indigo-800"
  },
  {
    "id": "employees_payroll",
    "title": "مسيرات الرواتب",
    "description": "فتح مسيرات رواتب الموظفين",
    "code": "PAYROLL",
    "category": "finance",
    "route": "employees_payroll",
    "voucher": null,
    "requiredPermissions": [
      "view_settings"
    ],
    "anyPermissions": [],
    "isDefault": false,
    "gradient": "from-indigo-500 to-violet-700"
  },
  {
    "id": "employees_adjustments",
    "title": "السلف والخصومات",
    "description": "فتح حركات وسلف الموظفين",
    "code": "ADV",
    "category": "finance",
    "route": "employees_adjustments",
    "voucher": null,
    "requiredPermissions": [
      "view_settings"
    ],
    "anyPermissions": [],
    "isDefault": false,
    "gradient": "from-blue-500 to-cyan-700"
  },
  {
    "id": "cheques",
    "title": "دفتر الشيكات",
    "description": "إدارة الشيكات والتحصيل والتظهير",
    "code": "CHQ",
    "category": "finance",
    "route": "cheques",
    "voucher": null,
    "requiredPermissions": [
      "view_accounting"
    ],
    "anyPermissions": [],
    "isDefault": false,
    "gradient": "from-slate-600 to-indigo-800"
  },
  {
    "id": "debt_clearing",
    "title": "المقاصة وتسوية الذمم",
    "description": "تسوية حسابات العملاء والموردين",
    "code": "CLEAR",
    "category": "finance",
    "route": "debt_clearing",
    "voucher": null,
    "requiredPermissions": [
      "view_accounting"
    ],
    "anyPermissions": [],
    "isDefault": false,
    "gradient": "from-violet-500 to-purple-700"
  },
  {
    "id": "purchases_register",
    "title": "سجل فواتير المشتريات",
    "description": "مراجعة وطباعة فواتير شراء الخامات",
    "code": "BUYS",
    "category": "inventory",
    "route": "purchases_invoices",
    "voucher": null,
    "requiredPermissions": [
      "view_inventory"
    ],
    "anyPermissions": [],
    "isDefault": false,
    "gradient": "from-amber-500 to-yellow-700"
  },
  {
    "id": "purchases_suppliers",
    "title": "دليل الموردين",
    "description": "شاشة الموردين والأرصدة",
    "code": "VEND",
    "category": "inventory",
    "route": "purchases_suppliers",
    "voucher": null,
    "requiredPermissions": [
      "view_inventory"
    ],
    "anyPermissions": [],
    "isDefault": false,
    "gradient": "from-yellow-600 to-orange-700"
  }
] as const;

export type HomeShortcutId=typeof HOME_SHORTCUTS[number]['id'];
export type HomeShortcutDefinition=typeof HOME_SHORTCUTS[number];
export const DEFAULT_HOME_SHORTCUT_IDS:HomeShortcutId[]=HOME_SHORTCUTS
 .filter(x=>x.isDefault).map(x=>x.id);
export const ALL_HOME_SHORTCUT_IDS:HomeShortcutId[]=HOME_SHORTCUTS.map(x=>x.id);
const known=new Set<string>(ALL_HOME_SHORTCUT_IDS);
export const isHomeShortcutId=(id:string):id is HomeShortcutId=>known.has(id);

/** Preserve previously saved selections/order; never reenable a hidden shortcut. */
export function resolveHomeShortcutIds(saved:readonly string[]|null|undefined):HomeShortcutId[]{
 if(!Array.isArray(saved))return [...DEFAULT_HOME_SHORTCUT_IDS];
 return [...new Set(saved)].filter(isHomeShortcutId);
}
export function toggleHomeShortcut(ids:readonly string[],id:HomeShortcutId):HomeShortcutId[]{
 const selected=resolveHomeShortcutIds(ids);
 return selected.includes(id)?selected.filter(x=>x!==id):[...selected,id];
}
export function moveHomeShortcut(ids:readonly string[],id:HomeShortcutId,offset:-1|1):HomeShortcutId[]{
 const items=resolveHomeShortcutIds(ids);
 const at=items.indexOf(id),target=at+offset;
 if(at<0||target<0||target>=items.length)return items;
 [items[at],items[target]]=[items[target],items[at]];
 return items;
}
export function placeHomeShortcutBefore(ids:readonly string[],source:HomeShortcutId,target:HomeShortcutId):HomeShortcutId[]{
 const items=resolveHomeShortcutIds(ids);
 if(source===target||!items.includes(source)||!items.includes(target))return items;
 items.splice(items.indexOf(source),1);
 items.splice(items.indexOf(target),0,source);
 return items;
}
export function mayOpenHomeShortcut(shortcut:HomeShortcutDefinition,hasPermission:(permission:string)=>boolean):boolean{
 return shortcut.requiredPermissions.every(hasPermission) &&
  (shortcut.anyPermissions.length===0||shortcut.anyPermissions.some(hasPermission));
}
