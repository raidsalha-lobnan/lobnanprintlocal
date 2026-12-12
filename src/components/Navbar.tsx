import React, { useState, useRef, useEffect } from 'react';
import { PWAInstallButton } from './PWAInstallButton';
import { DesktopDownloadButton } from './DesktopDownloadButton';
import { DesktopStorageStatus } from './DesktopStorageStatus';
import { DesktopUpdateStatus } from './DesktopUpdateStatus';
import { DesktopWindowControls, isNativeWindow, windowDragStyle } from './DesktopWindowControls';
import {WEB_DISPLAY_SCALES,readWebDisplayScale,setWebDisplayScale} from '../utils/webDisplayScale';
import { MobileNavigationModal } from './MobileNavigationModal';
import { useAccounting } from '../context/AccountingContext';
import {
  LayoutDashboard,
  ShoppingCart,
  Printer,
  FileText,
  FileSpreadsheet,
  Boxes,
  Truck,
  Users,
  UserCheck,
  Wallet,
  BookOpenCheck,
  BarChart3,
  Settings,
  Plus,
  Download,
  RotateCcw,
  Sparkles,
  Clock,
  AlertTriangle,
  Building2,
  ShieldCheck,
  ChevronDown,
  PackageCheck,
  Layers,
  ArrowRightLeft,
  Check,
  Receipt,
  History,
  Activity,
  Wifi,
  WifiOff,
  RefreshCw,
  Database,
  CheckCircle2,
  HardDrive,
  CalendarCheck,
  ShieldAlert,
  Menu,
  ArrowRight,
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  X,
  Minus,
  Square,
  Calculator,
  Coins,
  Send,
  HelpCircle,
  Info
} from 'lucide-react';
import { CalculatorModal } from './pos/CalculatorModal';
import {openOfficialVoucherOverlay} from '../utils/officialVoucherOverlay';
import { AboutAppModal } from './AboutAppModal';
import { Server, ServerOff, Monitor } from 'lucide-react';
import {authHeaders,clearSession,getCurrentSessionToken,publicSyncApiUrl,secureLoginEnabled} from '../services/secureAuth';

interface SubMenuItem {
  id: string;
  label: string;
  sublabel?: string;
  icon: React.ElementType;
  badge?: string | null;
  badgeColor?: string;
}

interface TopMenuSection {
  id: string;
  title: string;
  icon?: React.ElementType;
  items: SubMenuItem[];
}

export const Navbar: React.FC = () => {
  const {
    forcePushAndPullSync,
    activeTab,
    setActiveTab,
    goBack,
    canGoBack,
    currencies,
    updateCurrencyRate,
    settings,
    stats,
    exportDataJSON,
    resetAllData,
    branches,
    getActiveBranch,
    warehouses,
    warehouseOperations,
    users,
    currentUser,
    getAllowedBranchesForUser,
    isOnline,
    isLocalOnlyMode,
    lastSyncTime,
    isServerSyncing,
    lastServerSyncTime,
    hasUnsyncedChanges,
    pendingSyncCount,
    lastLocalSaveTime,
    forceSyncNow,
    hasPermission,
    syncCoordinatorState,
    openConflictModal
  } = useAccounting();

  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ message: string; success: boolean } | null>(null);

  const handleManualSync = async () => {
    const res = await forceSyncNow();
    setSyncFeedback(res);
    setTimeout(() => setSyncFeedback(null), 4500);
  };

  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [webDisplayScale,setWebDisplayScaleState] = useState(readWebDisplayScale);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const handleExitApp = () => {
    const stillLocal=(syncCoordinatorState?.pending||0)+(syncCoordinatorState?.conflict||0)+
      (syncCoordinatorState?.archived||0);
    if(stillLocal>0&&!window.confirm(
      'توجد '+stillLocal+' عملية محلية لم يؤكد PostgreSQL اعتمادها، أو تحتاج مراجعة. '+
      'ستبقى على هذا المتصفح، ولن يستطيع مستخدم آخر ترحيل عملياتك باسمك. '+
      'هل تريد متابعة تسجيل الخروج مع إبقاء بيانات الجهاز دون حذف؟'
    ))return;
    if (window.confirm('هل تريد إغلاق جلسة العمل وتسجيل الخروج من البرنامج؟')) {
      if(secureLoginEnabled()){
        const token=getCurrentSessionToken();
        const base=publicSyncApiUrl();
        clearSession();
        if(token) void fetch(base+'/api/v1/auth/logout',{
          method:'POST',headers:authHeaders(base,token),cache:'no-store'
        }).catch(()=>{ /* Local logout must work even when the server is offline. */ });
      }
      localStorage.removeItem('alnoor_press_accounting_v1_current_user_id');
      localStorage.removeItem('alnoor_press_accounting_v1_logged_in_user_id');
      localStorage.removeItem('alnoor_press_accounting_v1_current_user');
      localStorage.removeItem('alnoor_press_accounting_v1_session_admin');
      localStorage.removeItem('active_session_id');
      window.location.reload();
    }
  };

  const navRef = useRef<HTMLDivElement>(null);
  const closeTimeoutRef = useRef<any>(null);

  const activeBranch = getActiveBranch() || branches[0];
  const allowedBranches = getAllowedBranchesForUser(currentUser);

  // Close dropdown on click outside or escape key
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        if (closeTimeoutRef.current) clearTimeout(closeTimeoutRef.current);
        setOpenDropdownId(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (closeTimeoutRef.current) clearTimeout(closeTimeoutRef.current);
        setOpenDropdownId(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      if (closeTimeoutRef.current) clearTimeout(closeTimeoutRef.current);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const todayArabic = new Intl.DateTimeFormat('ar-SA', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  }).format(new Date());

  // Definition of Dropdown Menus in the Top Row matching user exact specifications
  const menuSections: TopMenuSection[] = [
    {
      id: 'control_panel_menu',
      title: 'الرئيسية',
      icon: LayoutDashboard,
      items: [
        {
          id: 'home',
          label: '1. الشاشة الرئيسية',
          sublabel: 'اختصارات سريعة للعمليات الدائمة وكشوف الحسابات والفواتير',
          icon: Sparkles,
          badge: 'سريعة ومخصصة',
          badgeColor: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
        },
        {
          id: 'dashboard',
          label: '2. لوحة المعلومات',
          sublabel: 'الأرصدة الشاملة وحركة المبيعات والصندوق والمؤشرات المالية',
          icon: LayoutDashboard,
          badge: 'الأرصدة والتحليلات',
          badgeColor: 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
        }
      ]
    },
    // 1. المبيعات : قائمة منسدلة
    {
      id: 'sales_menu',
      title: 'المبيعات',
      icon: ShoppingCart,
      items: [
        {
          id: 'pos',
          label: '1. الكاشير / نقطة البيع',
          sublabel: 'نقاط البيع السريعة والتحصيل الفوري والنقدي والآجل',
          icon: ShoppingCart,
          badge: 'سريع',
          badgeColor: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
        },
        {
          id: 'print_orders',
          label: '2. أوامر الطباعة والورشة',
          sublabel: 'إدارة أوامر التصنيع وتذاكر العمل ومراحل الإنجاز والتسليم',
          icon: Printer,
          badge: (stats?.pendingPrintJobs ?? 0) > 0 ? `${stats.pendingPrintJobs}` : null,
          badgeColor: 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
        },
        {
          id: 'parties',
          label: '3. العملاء',
          sublabel: 'بيانات العملاء وأرصدة الذمم والمديونيات وكشوف الحساب',
          icon: Users
        },
        {
          id: 'invoices',
          label: '4. فواتير المبيعات',
          sublabel: 'استعراض وطباعة فواتير المبيعات المعتمدة والتحصيل',
          icon: FileText
        },
        {
          id: 'quotations',
          label: 'عروض الأسعار',
          sublabel: 'سجل مستقل لعروض الأسعار غير المحاسبية',
          icon: FileText
        },
        {
          id: 'excel_drafts',
          label: '5. مسودات فواتير Excel و OneDrive',
          sublabel: 'استيراد الجداول وإضافة وتعديل البنود للزبون واعتماد الفواتير بالتتابع',
          icon: FileSpreadsheet,
          badge: 'شاشة مخصصة',
          badgeColor: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
        },
        {
          id: 'daily_entry_sheet',
          label: '6. كشف إدخال يومي',
          sublabel: 'جدول حركات كل يوم عمل للزبائن والأصناف والتحصيل وترحيلها لمسودات الفواتير',
          icon: CalendarCheck,
          badge: 'جديد',
          badgeColor: 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
        },
        {
          id: 'sales_returns',
          label: '7. مرتجع فواتير المبيعات',
          sublabel: 'إصدار إشعارات دائنة واسترداد المبالغ وإرجاع البضائع للمخزن',
          icon: RotateCcw,
          badge: (stats?.salesReturnsCount ?? 0) > 0 ? `${stats.salesReturnsCount}` : null,
          badgeColor: 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
        },
        {
          id: 'special_invoice',
          label: '7. فاتورة مبيعات خاصة',
          sublabel: 'إنشاء وطباعة فاتورة مبيعات خاصة بتصميم مخصص',
          icon: FileText
        },
        {
          id: 'tax_invoice_print',
          label: 'فاتورة ضريبية',
          sublabel: 'إخراج نسخة من فاتورة مسجلة للطباعة أو PDF دون قيد إضافي',
          icon: FileText
        }
      ]
    },
    // 2. المشتريات والمصروفات : قائمة منسدلة
    {
      id: 'purchases_expenses_menu',
      title: 'المشتريات',
      icon: Truck,
      items: [
        {
          id: 'purchases_suppliers',
          label: '1. الموردين',
          sublabel: 'سجل الموردين وأرصدة الالتزامات والمستحقات الضريبية',
          icon: Truck
        },
        {
          id: 'purchases_invoices',
          label: '2. فاتورة شراء',
          sublabel: 'تسجيل فواتير شراء الخامات والمستلزمات وتحديث المخزون',
          icon: FileText
        },
        {
          id: 'purchases_returns',
          label: '3. مرتجع فاتورة شراء',
          sublabel: 'مردودات المشتريات وإصدار إشعارات مدينة وتخفيض مديونية المورد',
          icon: RotateCcw
        },
      ]
    },
    // 3. الأصناف : قائمة منسدلة
    {
      id: 'items_menu',
      title: 'الأصناف والمخازن',
      icon: Boxes,
      items: [
        {
          id: 'inventory',
          label: '1. قائمة الأصناف وبطاقات المخزون',
          sublabel: 'بطاقات الأصناف وألواح الورق والأحبار وحدود الأمان والجرد',
          icon: Boxes,
          badge: stats.lowStockCount > 0 ? `${stats.lowStockCount} نواقص` : null,
          badgeColor: 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
        },
        {
          id: 'warehouses',
          label: '2. حركات وأذون المخازن',
          sublabel: 'أذون الصرف والتوريد والتحويلات المخزنية بين الفروع',
          icon: PackageCheck
        }
      ]
    },
    // 5. المالية والمحاسبة : قائمة منسدلة
    {
      id: 'finance_accounting_menu',
      title: 'المالية والمحاسبة',
      icon: Wallet,
      items: [
        {
          id: 'treasuries',
          label: '1. الصناديق والبنوك والعملات',
          sublabel: 'حركة الخزينة النقدية والحسابات البنكية وأسعار العملات',
          icon: Wallet,
          badge: stats.treasuriesCount > 0 ? `${stats.treasuriesCount}` : null,
          badgeColor: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
        },
        {
          id: 'receipt_vouchers',
          label: '2. سندات القبض',
          sublabel: 'تحرير وطباعة سندات القبض وتحصيل الدفعات المالية',
          icon: Receipt
        },
        {
          id: 'payment_vouchers',
          label: '3. سندات الصرف',
          sublabel: 'صرف مستحقات الموردين والعهد وتسديد الدفعات المالية',
          icon: Wallet
        },
        {
          id: 'expenses',
          label: '4. المصروفات',
          sublabel: 'تسجيل مصروفات الإيجار والكهرباء والرواتب والتشغيل اليومي',
          icon: ArrowRightLeft
        },
        {
          id: 'cheques',
          label: '5. دفتر الشيكات والتظهير',
          sublabel: 'حيازة الشيكات وتظهيرها وإيداعها وتحصيلها والمقاصة البنكية الخاصة بها',
          icon: BookOpenCheck
        },
        {
          id: 'debt_clearing',
          label: '6. المقاصة وتسوية الذمم',
          sublabel: 'تسوية الذمم بين الأطراف بقيود محاسبية من دون شيكات أو حركة خزينة',
          icon: ArrowRightLeft
        },
        {
          id: 'accounting',
          label: '7. دليل الحسابات والقيود ودفتر الأستاذ',
          sublabel: 'القيود المحاسبية المزدوجة ودليل الحسابات وميزان المراجعة',
          icon: BookOpenCheck,
          badge: 'مزدوج',
          badgeColor: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
        }
      ]
    },
    // 4. الموظفون والموارد البشرية : قائمة منسدلة
    {
      id: 'hr_menu',
      title: 'الموظفون',
      icon: UserCheck,
      items: [
        {
          id: 'employees',
          label: '1. سجل الموظفين وبيانات العمل',
          sublabel: 'سجلات العاملين والأقسام والرواتب والبيانات الشخصية',
          icon: Users,
          badge: stats.totalEmployeesCount > 0 ? `${stats.totalEmployeesCount}` : null,
          badgeColor: 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
        },
        {
          id: 'employees_adjustments',
          label: '2. السلف والاستقطاعات والمكافآت',
          sublabel: 'تسجيل سلف الموظفين والخصومات الشهرية والحوافز المالية',
          icon: Wallet
        },
        {
          id: 'employees_payroll',
          label: '3. مسيرات الرواتب وصرف المستحقات',
          sublabel: 'إعداد واعتماد مسير الرواتب الشهري والصرف النقدي والبنكي',
          icon: FileText
        }
      ]
    },
    // 6. التقارير : قائمة منسدلة
    {
      id: 'reports_menu',
      title: 'التقارير',
      icon: BarChart3,
      items: [
        {
          id: 'report_customer_statement',
          label: '1. كشف حساب تفصيلي عميل',
          sublabel: 'كشف حركة حساب العميل الرئيسي والفرعي والأرصدة',
          icon: Users
        },
        {
          id: 'report_customer_items',
          label: '2. كشف حساب الأصناف للعميل',
          sublabel: 'تجميع أصناف العميل للفترة المحددة ومعدلات الشراء',
          icon: Boxes
        },
        {
          id: 'report_supplier_statement',
          label: '3. كشف حساب تفصيلي مورد',
          sublabel: 'كشف حركة حساب المورد الرئيسي والفرعي والدفعات',
          icon: Truck
        },
        {
          id: 'report_supplier_items',
          label: '4. كشف حساب الأصناف للمورد',
          sublabel: 'تجميع خامات وأصناف المورد للفترة المحددة',
          icon: Boxes
        },
        {
          id: 'report_receipt_vouchers',
          label: '5. كشف تفصيلي سندات القبض',
          sublabel: 'تفاصيل التحصيلات والمقبوضات النقدية والبنكية بالخزائن',
          icon: Receipt
        },
        {
          id: 'report_payment_vouchers',
          label: '6. كشف تفصيلي سندات الصرف',
          sublabel: 'تفاصيل المدفوعات والمنصرفات النقدية والبنكية والمصاريف',
          icon: Wallet
        },
        {
          id: 'report_employee_statement',
          label: '7. كشف حساب تفصيلي موظف',
          sublabel: 'استحقاقات الموظف والسلف والاستقطاعات وصافي المستحق',
          icon: UserCheck
        },
        {
          id: 'report_payroll_sheets',
          label: '8. كشف رواتب الموظفين',
          sublabel: 'مسيرات الرواتب الشهرية الشاملة والمبالغ المعتمدة',
          icon: FileText
        },
        {
          id: 'report_treasuries_movement',
          label: '9. كشف تفصيلي للصناديق',
          sublabel: 'حركة الصناديق والتدفقات النقدية والبنكية الداخلة والخارجة',
          icon: Wallet
        },
        {
          id: 'reports',
          label: '10. المركز الشامل للتقارير والتحليلات',
          sublabel: 'لوحة التقارير المركزية والضرائب وقوائم الدخل والمبيعات',
          icon: BarChart3
        }
      ]
    },
    // Administration: only working screens and reports, in one consistent order.
    {
      id: 'settings_menu',
      title: 'الإعدادات والإدارة',
      icon: Settings,
      items: [
        {
          id: 'users_permissions',
          label: 'المستخدمون والصلاحيات',
          sublabel: 'حسابات المستخدمين والأدوار وحقوق الوصول',
          icon: ShieldCheck,
          badge: users.length > 0 ? String(users.length) : null,
          badgeColor: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
        },
        {
          id: 'branches',
          label: 'الشركات والفروع',
          sublabel: 'الفروع والمستودعات والصناديق التابعة لها',
          icon: Building2
        },
        {
          id: 'settings_general',
          label: 'بيانات المنشأة والطباعة',
          sublabel: 'الهوية الرسمية والعناوين والترويسة والختم',
          icon: Settings
        },
        {
          id: 'settings_currency',
          label: 'العملات وأسعار الصرف',
          sublabel: 'العملات المعتمدة وإعداد أسعار الصرف دون تعديل القيود التاريخية',
          icon: Coins
        },
        {
          id: 'settings_telegram',
          label: 'تكامل Telegram',
          sublabel: 'إعدادات تقارير ورسائل Telegram',
          icon: Send
        },
        {
          id: 'settings_sql',
          label: 'الاتصال والمزامنة',
          sublabel: 'فحص الخادم المعتمد والعمليات المعلقة والتعارضات',
          icon: Server
        },
        {
          id: 'sync_statement',
          label: 'تقرير المزامنة',
          sublabel: 'مراجعة النقل والمطابقة والأخطاء المؤرشفة',
          icon: Activity,
          badge: pendingSyncCount > 0 ? String(pendingSyncCount) + ' معلق' : null,
          badgeColor: 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
        },
        { id: 'audit_log', label: 'حركات المستندات', sublabel: 'الحركات المستخلصة من بيانات البرنامج', icon: History },
        {
          id: 'settings_backup',
          label: 'النسخ الاحتياطي والصيانة',
          sublabel: 'حالة PostgreSQL والنسخ والرفع إلى Drive',
          icon: Download
        },
        { id: 'action_about', label: 'حول البرنامج', icon: Info }
      ]
    },

  ];

  const handleSelectSubItem = (itemId: string) => {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
    if (itemId === 'action_about') {
      setIsAboutOpen(true);
      setOpenDropdownId(null);
      return;
    }
    if (itemId === 'action_calculator') {
      setIsCalculatorOpen(true);
      setOpenDropdownId(null);
      return;
    }
    setActiveTab(itemId);
    setOpenDropdownId(null);
  };

  const handleMouseEnter = (_sectionId: string) => {
    // Dropdowns do not open on hover; only upon explicit user click
  };

  const handleMouseLeave = () => {
    // Keep open until user clicks outside or selects an option
  };

  const toggleDropdown = (sectionId: string) => {
    setOpenDropdownId(prev => (prev === sectionId ? null : sectionId));
  };

  
  const filterMenuItems = (sections: TopMenuSection[]): TopMenuSection[] => {
    return sections.map(section => {
      const filteredItems = section.items.filter(item => {
        if (!item) return false;
        if ((item.id === 'users_permissions' || item.id === 'branches') &&
            !(currentUser?.roleId === 'role-admin' || currentUser?.id === 'usr-1' || currentUser?.roleName === 'مدير النظام')) return false;
        
        // Define screen permissions based on tab id
        let reqPerm: string | null = null;
        switch(item.id) {
          case 'home':
          case 'dashboard':
            reqPerm = 'view_dashboard';
            break;
          case 'pos':
            reqPerm = 'view_pos';
            break;
          case 'print_orders':
            reqPerm = 'view_print_orders';
            break;
          case 'invoices':
          case 'quotations':
          case 'tax_invoice_print':
          case 'sales_returns':
            reqPerm = 'view_invoices';
            break;
          case 'inventory':
          case 'warehouses':
          case 'purchases':
          case 'purchases_invoices':
          case 'purchases_suppliers':
          case 'purchases_returns':
            reqPerm = 'view_inventory';
            break;
          case 'accounting':
          case 'receipt_vouchers':
          case 'payment_vouchers':
          case 'expenses':
          case 'debt_clearing':
          case 'cheques':
          case 'treasuries':
            reqPerm = 'view_accounting';
            break;
          case 'reports':
          case 'report_customer_statement':
          case 'report_supplier_statement':
          case 'report_employee_statement':
          case 'report_customer_items':
          case 'report_supplier_items':
          case 'report_receipt_vouchers':
          case 'report_payment_vouchers':
          case 'report_payroll_sheets':
          case 'report_treasuries_movement':
            reqPerm = 'view_reports';
            break;
          case 'settings':
          case 'settings_general':
          case 'settings_currency':
          case 'settings_telegram':
          case 'settings_sql':
          case 'settings_backup':
          case 'audit_log':
          case 'users_permissions':
          case 'branches':
          case 'parties':
          case 'employees':
          case 'employees_adjustments':
          case 'employees_payroll':
            reqPerm = 'view_settings';
            break;
        }
        
        if (reqPerm) {
           return hasPermission(reqPerm as any);
        }
        return true;
      });
      return { ...section, items: filteredItems };
    }).filter(section => section.items.length > 0);
  };

  const visibleMenuSections = filterMenuItems(menuSections);

  const isSectionActive = (section: TopMenuSection) => {
    if (section.id === 'control_panel_menu' && ['home', 'dashboard'].includes(activeTab)) return true;
    if (section.id === 'sales_menu' && ['pos', 'print_orders', 'parties', 'invoices', 'quotations', 'sales_returns', 'tax_invoice_print'].includes(activeTab)) return true;
    if (section.id === 'purchases_expenses_menu' && ['purchases', 'purchases_suppliers', 'purchases_invoices', 'purchases_returns'].includes(activeTab)) return true;
    if (section.id === 'items_menu' && ['inventory', 'warehouses'].includes(activeTab)) return true;
    if (section.id === 'hr_menu' && ['employees', 'employees_adjustments', 'employees_payroll'].includes(activeTab)) return true;
    if (section.id === 'finance_accounting_menu' && ['treasuries', 'receipt_vouchers', 'payment_vouchers', 'expenses', 'cheques', 'debt_clearing', 'accounting'].includes(activeTab)) return true;
    if (section.id === 'reports_menu' && (activeTab === 'reports' || activeTab.startsWith('report_'))) return true;
    if (section.id === 'settings_menu' && (activeTab === 'settings' || activeTab.startsWith('settings_') || activeTab === 'users_permissions' || activeTab === 'branches' || activeTab === 'audit_log' || activeTab === 'sync_statement' || activeTab === 'sync_audit')) return true;
    return section.items.some(item => item.id === activeTab);
  };

  return (
    <header className="relative sticky top-0 z-50 bg-[#f0f2f5] text-slate-800 shadow-sm border-b border-slate-400 shrink-0 select-none overflow-visible font-sans">
      {/* Brand mark: exactly the same supplied Al-Ayham identity in the
          application header, without covering any menu or title-bar controls. */}
      <button type="button"
        onClick={() => {
          if (window.innerWidth < 768) setIsMobileNavOpen(true);
          else setActiveTab('home');
        }}
        aria-label="الأيهم Al-Ayham — الرئيسية"
        title="الأيهم Al-Ayham — الرئيسية"
        data-testid="al-ayham-header-brand"
        className="ayham-brand-lockup absolute right-0 top-0 z-[55] flex h-7 w-10 flex-col items-center justify-center border-l border-white/15 bg-[#092844] text-white hover:bg-[#15466e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-amber-300 md:h-[86px] md:w-[112px] md:py-[4px]">
        <img src={`${import.meta.env.BASE_URL}branding/al-ayham-mark.svg`} alt="" aria-hidden="true"
          className="ayham-brand-lockup__mark block h-6 w-9 shrink-0 object-contain" draggable={false}/>
        <span className="ayham-brand-lockup__arabic hidden md:block shrink-0 whitespace-nowrap font-extrabold tracking-tight text-white">الأيهم</span>
        <span className="ayham-brand-lockup__english hidden md:block shrink-0 whitespace-nowrap font-bold tracking-[.025em] text-[#E3BB6D]" dir="ltr">Al-Ayham</span>
      </button>
      {/* ========================================================
          Tier 1: Classic Windows Desktop Title Bar (شريط عنوان النافذة)
          ======================================================== */}
      <div className="h-7 bg-gradient-to-l from-[#071f3b] via-[#0a3258] to-[#0d355b] text-white pl-2 pr-11 md:pr-[120px] flex items-center justify-between border-b border-[#315578] text-xs">
        {/* Right (in RTL): Application Form Icon & Window Title */}
        <div className="flex flex-1 items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span style={isNativeWindow()?windowDragStyle:undefined} className="font-extrabold text-white text-[12px] tracking-tight truncate select-none">
              {settings.appTitle || (settings.businessName ? `برنامج الأيهم المحاسبي - ${settings.businessName} - م.رائد صالحة` : 'برنامج الأيهم المحاسبي - مطبعة ومكتبة لبنان - م.رائد صالحة')}
            </span>
            <span className="hidden min-[1780px]:inline max-w-[340px] truncate text-blue-200 text-[11px] border-r border-blue-400/40 pr-2 mr-1">
              [الفرع: {activeBranch?.name}] | [المستخدم: {currentUser?.fullName} ({currentUser?.roleName})]
            </span>
          </div>
        </div>

        {/* A truthful network indicator; not a guarantee the database is synchronized. */}
        <div
          className="hidden min-[1240px]:flex items-center gap-1.5 rounded-md border border-white/20 bg-black/20 px-2 py-0.5 text-[11px] whitespace-nowrap shrink-0"
          title={isOnline ? 'الشبكة متاحة، ويمكن فحص حالة المزامنة من أدوات البرنامج' : 'الاتصال بالشبكة غير متاح'}
        >
          {isOnline ? <Wifi className="h-3.5 w-3.5 text-emerald-300" /> : <WifiOff className="h-3.5 w-3.5 text-amber-300" />}
          <span>{!isOnline ? 'دون اتصال' : pendingSyncCount > 0 ? 'بانتظار PostgreSQL' :
             syncCoordinatorState?.conflict>0 ? 'تعارضات للمراجعة' :
             (syncCoordinatorState?.archived||0)>0 ? 'أرشيف غير مُرحّل' : 'الشبكة متاحة'}</span>
          {pendingSyncCount > 0 && <span className="rounded bg-amber-500 px-1 text-white">{pendingSyncCount}</span>}
          {(syncCoordinatorState?.conflict ?? 0) > 0 && <span className="rounded bg-rose-600 px-1 text-white">{syncCoordinatorState.conflict} مراجعة</span>}
           {(syncCoordinatorState?.archived||0)>0 && <span className="rounded bg-amber-700 px-1 text-white">{syncCoordinatorState.archived} مؤرشف</span>}
        </div>
        {/* Left (in RTL): Classic Windows Window Controls (─, ▢, ✕) */}
        <div className="flex items-center gap-1 shrink-0">
          {/* Always-visible install choices; never hide them in the horizontally
              clipped third toolbar. Native installs show verified SQLite. */}
          <DesktopDownloadButton />
          <PWAInstallButton />
          <DesktopStorageStatus />
          <DesktopUpdateStatus />
          {Boolean((globalThis as unknown as {electronAPI?: {isElectron?: boolean; openDisplaySettings?: () => Promise<boolean>}}).electronAPI?.isElectron) && (
            <button type="button"
              title="إعدادات العرض — 100% الجديدة تساوي 80% من الحجم السابق"
              aria-label="إعدادات العرض"
              className="h-5 px-1.5 flex items-center gap-1 shrink-0 rounded-xs bg-white/15 hover:bg-white/30 text-white font-bold text-[10px]"
              onClick={async () => {
                const api = (globalThis as unknown as {electronAPI?: {openDisplaySettings?: () => Promise<boolean>}}).electronAPI;
                try {
                  if (!api?.openDisplaySettings) throw Error('DISPLAY_SETTINGS_UNAVAILABLE');
                  await api.openDisplaySettings();
                } catch {
                  window.alert('تعذر فتح إعدادات العرض. تحقق من تثبيت أحدث إصدار Windows.');
                }
              }}>
              <Monitor className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">إعدادات العرض</span>
            </button>
          )}
          {!Boolean((globalThis as unknown as {electronAPI?: {isElectron?: boolean}}).electronAPI?.isElectron) && (
            <label className="h-5 px-1 flex items-center gap-1 shrink-0 rounded-xs bg-white/15 text-white font-bold text-[10px]" title="إعدادات العرض — 100% الجديدة تساوي 80% من الحجم السابق">
              <Monitor className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">إعدادات العرض</span>
              <select aria-label="إعدادات العرض" className="h-5 max-w-[65px] text-slate-900 text-[10px] font-bold"
                value={webDisplayScale} onChange={event=>{
                  const percent=Number(event.target.value);
                  if(!WEB_DISPLAY_SCALES.includes(percent))return;
                  setWebDisplayScale(percent);
                  setWebDisplayScaleState(percent);
                }}>
                {WEB_DISPLAY_SCALES.map(percent=><option key={percent} value={percent}>{percent}%</option>)}
              </select>
            </label>
          )}
          {/* Back Button */}
          <button
            type="button"
            onClick={goBack}
            disabled={!canGoBack}
            className={`h-5 px-1.5 rounded-xs flex items-center gap-0.5 text-[10px] font-bold transition shrink-0 ${
              canGoBack
                ? 'bg-white/15 hover:bg-white/30 text-white cursor-pointer'
                : 'bg-white/5 text-white/40 cursor-not-allowed'
            }`}
            title="رجوع للشاشة السابقة"
          >
            <ArrowRight className="w-3 h-3 text-blue-200" />
            <span className="hidden sm:inline">رجوع</span>
          </button>

          {/* Minimize Button */}
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="w-6 h-5 bg-white/10 hover:bg-white/25 active:bg-blue-900 text-white rounded-xs flex items-center justify-center transition cursor-pointer"
            title="الانتقال إلى الرئيسية"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
          </button>

          {isNativeWindow() ? <>
            <button type="button" onClick={handleExitApp}
              className="h-5 px-1.5 rounded-xs text-[10px] font-bold bg-white/10 hover:bg-white/25 text-white shrink-0"
              title="تسجيل الخروج دون إغلاق البرنامج">خروج</button>
            <DesktopWindowControls />
          </> : <>
          {/* Maximize / Restore Button */}
          <button
            type="button"
            onClick={toggleFullscreen}
            className="w-6 h-5 bg-white/10 hover:bg-white/25 active:bg-blue-900 text-white rounded-xs flex items-center justify-center transition cursor-pointer"
            title={isFullscreen ? "استعادة الحجم الطبيعي" : "تكبير ملء الشاشة"}
          >
            <Square className="w-2.5 h-2.5" />
          </button>

          {/* Close Window / Logout Button */}
          <button
            type="button"
            onClick={handleExitApp}
            className="w-8 h-5 bg-rose-600/80 hover:bg-rose-600 active:bg-rose-700 text-white rounded-xs flex items-center justify-center transition cursor-pointer"
            title="إغلاق البرنامج / تسجيل الخروج"
          >
            <X className="w-3.5 h-3.5 font-bold" />
          </button>
          </>}
        </div>
      </div>

      {/* ========================================================
          Tier 2: Classic Desktop MenuStrip (شريط القوائم الكلاسيكي)
          ======================================================== */}
      <nav
        ref={navRef}
        className="hidden md:flex min-h-[31px] bg-gradient-to-l from-[#0a2e52] via-[#103d68] to-[#0a3156] pl-1.5 pr-[120px] items-center border-b border-[#365f81] relative overflow-visible z-50 text-xs text-white"
      >
        <div className="flex items-center gap-0.5 py-0.5 flex-wrap min-w-0">
          {visibleMenuSections.map((section) => {
            const SectionIcon = section.icon;
            const isMenuOpen = openDropdownId === section.id;
            const isParentActive = isSectionActive(section);
            const isLeftAligned = section.id === 'settings_menu' || section.id === 'reports_menu' || section.id === 'help_menu';

            return (
              <div
                key={section.id}
                className="relative"
              >
                {/* Menu Item Button */}
                <button
                  onClick={() => toggleDropdown(section.id)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-xs text-[12px] font-bold transition select-none cursor-pointer border ${
                    isMenuOpen
                      ? 'bg-[#236090] text-white border-[#5188b2] shadow-2xs'
                      : isParentActive
                      ? 'bg-white/15 text-white border-[#7292ac]/50 shadow-2xs'
                      : 'border-transparent text-slate-100 hover:bg-white/10 hover:border-white/20'
                  }`}
                  aria-expanded={isMenuOpen}
                >
                  {SectionIcon && (
                    <SectionIcon className={`w-3 h-3 ${isMenuOpen ? 'text-white' : isParentActive ? 'text-[#E3BB6D]' : 'text-slate-200'}`} />
                  )}
                  <span>{section.title}</span>
                  <ChevronDown
                    className={`w-2.5 h-2.5 transition-transform duration-150 ${
                      isMenuOpen ? 'rotate-180 text-white' : 'text-slate-200/70'
                    }`}
                  />
                </button>

                {/* Classic Windows Context Menu Dropdown */}
                {isMenuOpen && (
                  <div
                    className={`absolute top-full mt-0.5 w-[330px] sm:w-[380px] max-w-[95vw] bg-white text-slate-800 rounded-xs shadow-xl border border-[#7f9db9] py-1 z-50 animate-in fade-in duration-75 divide-y divide-slate-100 font-sans ${
                      isLeftAligned ? 'left-0 right-auto' : 'right-0 left-auto'
                    }`}
                  >
                    <div className="px-3 py-1 bg-slate-100 text-[10px] font-bold text-slate-600 flex items-center justify-between border-b border-slate-200">
                      <span>{section.title}</span>
                    </div>

                    <div className="p-0.5 space-y-0.5">
                      {section.items.map((subItem) => {
                        const SubIcon = subItem.icon;
                        const isSubActive = activeTab === subItem.id;

                        return (
                          <button
                            key={subItem.id}
                            onClick={() => handleSelectSubItem(subItem.id)}
                            className={`w-full text-right flex items-center gap-2 px-2.5 py-1.5 rounded-xs text-[11.5px] transition cursor-pointer select-none ${
                              isSubActive
                                ? 'bg-[#0055ea] text-white font-bold'
                                : 'hover:bg-blue-600 hover:text-white text-slate-800 group'
                            }`}
                          >
                            <div className={`w-6 h-6 rounded-xs flex items-center justify-center shrink-0 border ${
                              isSubActive 
                                ? 'bg-white/20 text-white border-white/30' 
                                : 'bg-slate-100 text-blue-700 border-slate-300 group-hover:bg-white group-hover:text-blue-700'
                            }`}>
                              <SubIcon className="w-3.5 h-3.5" />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold whitespace-nowrap">
                                  {subItem.label.replace(/^\d+\.\s*/, '')}
                                </span>
                                {subItem.badge && /\d/.test(subItem.badge) && (
                                  <span className={`text-[9px] px-1 py-0.2 rounded-xs font-mono font-bold shrink-0 ${
                                    isSubActive ? 'bg-white/25 text-white' : subItem.badgeColor || 'bg-slate-200 text-slate-700 border border-slate-300'
                                  }`}>
                                    {subItem.badge}
                                  </span>
                                )}
                                {isSubActive && (
                                  <Check className="w-3 h-3 text-white shrink-0 mr-1" />
                                )}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

        </div>
      </nav>

      {/* ========================================================
          Tier 3: Classic Desktop ToolStrip (شريط الأدوات السريع)
          ======================================================== */}
      <div className="bg-[#f8fafc] border-b border-slate-300 pl-2 pr-2 md:pr-[120px] py-1 flex items-center justify-between text-xs gap-2 overflow-x-auto no-scrollbar">
        {/* Right: Quick Command Buttons */}
        <div className="flex items-center gap-1 shrink-0">
          {/* POS Button */}
          {hasPermission('view_pos') && (
            <button
              onClick={() => setActiveTab('pos')}
              className={`px-2 py-0.5 flex items-center gap-1 rounded-xs border font-bold text-[11px] shadow-2xs active:translate-y-px transition cursor-pointer ${
                activeTab === 'pos'
                  ? 'bg-gradient-to-b from-blue-600 to-blue-700 text-white border-blue-800'
                  : 'bg-gradient-to-b from-white to-slate-100 hover:from-blue-50 hover:to-blue-100 text-slate-800 border-slate-400 hover:border-blue-600'
              }`}
              title="فتح شاشة الكاشير والمبيعات السريعة"
            >
              <ShoppingCart className="w-3 h-3 text-emerald-600" />
              <span>+ فاتورة كاشير</span>
            </button>
          )}

          {/* Print Orders Button */}
          {hasPermission('view_print_orders') && (
            <button
              onClick={() => setActiveTab('print_orders')}
              className={`px-2 py-0.5 flex items-center gap-1 rounded-xs border font-bold text-[11px] shadow-2xs active:translate-y-px transition cursor-pointer ${
                activeTab === 'print_orders'
                  ? 'bg-gradient-to-b from-blue-600 to-blue-700 text-white border-blue-800'
                  : 'bg-gradient-to-b from-white to-slate-100 hover:from-blue-50 hover:to-blue-100 text-slate-800 border-slate-400 hover:border-blue-600'
              }`}
              title="أوامر التشغيل بالمطبعة"
            >
              <Printer className="w-3 h-3 text-blue-600" />
              <span>+ أمر تشغيل</span>
            </button>
          )}

          {/* Receipt Voucher Button - STRICTLY requires accounting and create_receipt permission */}
          {hasPermission('view_accounting') && hasPermission('create_receipt') && (
            <button
              onClick={() => openOfficialVoucherOverlay('receipt')}
              className={`px-2 py-0.5 flex items-center gap-1 rounded-xs border font-bold text-[11px] shadow-2xs active:translate-y-px transition cursor-pointer ${
                activeTab === 'receipt_vouchers'
                  ? 'bg-gradient-to-b from-blue-600 to-blue-700 text-white border-blue-800'
                  : 'bg-gradient-to-b from-white to-slate-100 hover:from-emerald-50 hover:to-emerald-100 text-slate-800 border-slate-400 hover:border-emerald-600'
              }`}
              title="سند قبض مالي"
            >
              <ArrowDownLeft className="w-3 h-3 text-emerald-600" />
              <span>سند قبض</span>
            </button>
          )}

          {/* Payment Voucher Button - STRICTLY requires accounting and create_payment permission */}
          {hasPermission('view_accounting') && hasPermission('create_payment') && (
            <button
              onClick={() => openOfficialVoucherOverlay('payment')}
              className={`px-2 py-0.5 flex items-center gap-1 rounded-xs border font-bold text-[11px] shadow-2xs active:translate-y-px transition cursor-pointer ${
                activeTab === 'payment_vouchers'
                  ? 'bg-gradient-to-b from-blue-600 to-blue-700 text-white border-blue-800'
                  : 'bg-gradient-to-b from-white to-slate-100 hover:from-rose-50 hover:to-rose-100 text-slate-800 border-slate-400 hover:border-rose-600'
              }`}
              title="سند صرف مالي"
            >
              <ArrowUpRight className="w-3 h-3 text-rose-600" />
              <span>سند صرف</span>
            </button>
          )}

          {/* Customers Directory */}
          {(hasPermission('view_settings') || hasPermission('view') || hasPermission('view_invoices')) && (
            <button
              onClick={() => setActiveTab('parties')}
              className={`px-2 py-0.5 flex items-center gap-1 rounded-xs border font-bold text-[11px] shadow-2xs active:translate-y-px transition cursor-pointer ${
                activeTab === 'parties'
                  ? 'bg-gradient-to-b from-blue-600 to-blue-700 text-white border-blue-800'
                  : 'bg-gradient-to-b from-white to-slate-100 hover:from-blue-50 hover:to-blue-100 text-slate-800 border-slate-400 hover:border-blue-600'
              }`}
              title="دليل الزبائن والموردين"
            >
              <Users className="w-3 h-3 text-indigo-600" />
              <span>الزبائن</span>
            </button>
          )}

          {/* Inventory */}
          {hasPermission('view_inventory') && (
            <button
              onClick={() => setActiveTab('inventory')}
              className={`px-2 py-0.5 flex items-center gap-1 rounded-xs border font-bold text-[11px] shadow-2xs active:translate-y-px transition cursor-pointer ${
                activeTab === 'inventory'
                  ? 'bg-gradient-to-b from-blue-600 to-blue-700 text-white border-blue-800'
                  : 'bg-gradient-to-b from-white to-slate-100 hover:from-blue-50 hover:to-blue-100 text-slate-800 border-slate-400 hover:border-blue-600'
              }`}
              title="جرد المخزون والأصناف"
            >
              <Boxes className="w-3 h-3 text-amber-600" />
              <span>المخزون</span>
            </button>
          )}

          {/* Calculator Tool */}
          <button
            onClick={() => setIsCalculatorOpen(true)}
            className="px-2 py-0.5 flex items-center gap-1 bg-gradient-to-b from-white to-slate-100 hover:from-blue-50 hover:to-blue-100 text-slate-800 border border-slate-400 hover:border-blue-600 font-bold text-[11px] rounded-xs shadow-2xs active:translate-y-px transition cursor-pointer"
            title="الآلة الحاسبة السريعة"
          >
            <Calculator className="w-3 h-3 text-blue-700" />
            <span>حاسبة</span>
          </button>

          {/* PROMINENT FORCED REAL-TIME RELOAD BUTTON */}
          {syncCoordinatorState?.conflict > 0 && (
            <button
              type="button"
              onClick={openConflictModal}
              className="px-2 py-0.5 flex items-center gap-1 bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] rounded-xs shadow-xs active:translate-y-px transition cursor-pointer border border-rose-800"
              title="يوجد تعارض في التزامن يتطلب المراجعة اليدوية"
            >
              <ShieldAlert className="w-3 h-3 text-white" />
              <span>{syncCoordinatorState.conflict} تعارض</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleManualSync}
            disabled={isServerSyncing}
            className="px-2 py-0.5 flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] rounded-xs shadow-xs active:translate-y-px transition cursor-pointer border border-emerald-800 disabled:opacity-75"
            title="مزامنة العمليات المعلقة وقراءة التغييرات من الخادم"
          >
            <RefreshCw className={`w-3 h-3 text-white ${isServerSyncing ? 'animate-spin' : ''}`} />
            <span>{isServerSyncing ? 'جاري المزامنة...' : 'مزامنة الآن'}</span>
          </button>

          {/* Mobile Menu Icon for Small Screens */}
          <button
            onClick={() => setIsMobileNavOpen(true)}
            className="md:hidden px-2 py-0.5 flex items-center gap-1 bg-blue-600 text-white font-bold text-[11px] rounded-xs shadow-2xs"
          >
            <Menu className="w-3.5 h-3.5" />
            <span>القوائم</span>
          </button>
        </div>

        {/* Workshop alert (remaining quick-toolbar notification) */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Workshop Alert - ONLY for users with print orders permission */}
          {hasPermission('view_print_orders') && stats.pendingPrintJobs > 0 && (
            <button
              onClick={() => setActiveTab('print_orders')}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded-xs bg-amber-100 border border-amber-400 text-amber-900 font-bold text-[10.5px] hover:bg-amber-200 transition cursor-pointer"
              title="أوامر تشغيل معلقة بالورشة"
            >
              <Clock className="w-3 h-3 text-amber-700" />
              <span>ورشة: {stats.pendingPrintJobs}</span>
            </button>
          )}



        </div>
      </div>

      {/* Sync Feedback Toast */}
      {syncFeedback && (
        <div role={syncFeedback.success ? "status" : "alert"} className={`fixed bottom-9 left-2 right-2 sm:right-auto sm:max-w-[min(32rem,calc(100vw-1rem))] z-10 print:hidden rounded-md border shadow-md px-3 py-1.5 text-xs flex items-center justify-between gap-2 ${
          syncFeedback.success
            ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
            : 'bg-rose-100 text-rose-900 border-rose-300'
        }`}>
          <div className="flex items-center gap-1.5">
            {syncFeedback.success ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
            )}
            <span className="font-bold text-[11px]">{syncFeedback.message}</span>
          </div>
          <button
            onClick={() => setSyncFeedback(null)}
            className="text-[11px] font-bold underline hover:text-black cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* Calculator Modal */}
      <CalculatorModal
        isOpen={isCalculatorOpen}
        onClose={() => setIsCalculatorOpen(false)}
      />

      {/* About Application Modal */}
      <AboutAppModal
        isOpen={isAboutOpen}
        onClose={() => setIsAboutOpen(false)}
      />

      {/* Mobile Navigation Hub / Modal */}
      <MobileNavigationModal
        isOpen={isMobileNavOpen}
        onClose={() => setIsMobileNavOpen(false)}
        onOpenAbout={() => setIsAboutOpen(true)}
      />
    </header>
  );
};
