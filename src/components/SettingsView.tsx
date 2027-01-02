import {accountCompatibilityStorageKey} from '../services/secureAuth';
import {DailyUsagePanel} from './DailyUsagePanel';
import type {WorkspacePublication} from '../utils/workspaceSettingsSync';
import type {PrintSettingsDraft} from '../types';
import {PrintMarginEditor} from './common/PrintMarginEditor';
import { resizeAndCompressImage } from '../utils/imageCompress';
import {preparePrintLetterhead} from '../utils/printQualityAssets';
import {sharedMargins} from '../utils/printMargins';
import React, { useState } from 'react';
import { useAccounting } from '../context/AccountingContext';
import {HOME_SHORTCUTS,ALL_HOME_SHORTCUT_IDS,DEFAULT_HOME_SHORTCUT_IDS,resolveHomeShortcutIds,toggleHomeShortcut,moveHomeShortcut} from '../utils/homeShortcutCatalog';
import {HOME_SHORTCUT_ICONS} from './homeShortcutIcons';
import { ExpenseItemTemplateSettings } from './settings/ExpenseItemTemplateSettings';
import { CurrencySettings } from './settings/CurrencySettings';
import { OfflineSqlSettings } from './settings/OfflineSqlSettings';
import { TelegramSettings } from './settings/TelegramSettings';
import { GoogleDriveBackupSettings } from './settings/GoogleDriveBackupSettings';
import { PrintHeader, ThermalReceiptHeader } from './common/PrintHeader';
import { OfficialStamp } from './common/OfficialStamp';
import {
  Settings,
  Building,
  Save,
  Upload,
  Printer,
  ShieldAlert,
  Coins,
  Server,
  Scale,
  SlidersHorizontal,
  Sparkles,
  ShoppingCart,
  Users,
  Truck,
  Boxes,
  LayoutDashboard,
  Wallet,
  FileText,
  Image as ImageIcon,
  Trash2,
  Plus,
  Phone as PhoneIcon,
  MapPin,
  Eye,
  FileSpreadsheet,
  Database,
  Cloud,
  ChevronUp,
  ChevronDown
} from 'lucide-react';

interface SettingsViewProps {
  initialTab?: 'general' | 'shortcuts' | 'currency' | 'sql' | 'backup' | 'telegram';
}

export const SettingsView: React.FC<SettingsViewProps> = ({ initialTab = 'general' }) => {
  const {
    settings,
    updateSettings,
    forceSyncNow,
    invoices,
    parties,
    inventory,
    vouchers,
    purchases,
    accounts,
    treasuries,
    employees,
    printOrders,
    expenses,
    journalEntries,
    currentUser,
    roles,
    syncCoordinatorState,unifiedRepository,isLocalOnlyMode,
  } = useAccounting();
  const [isSyncingToCloud, setIsSyncingToCloud] = useState(false);
  const selectedHomeShortcutIds=resolveHomeShortcutIds(settings.homeShortcuts);
  const [syncFeedback, setSyncFeedback] = useState<{message:string;success:boolean}|null>(null);

  const totalDatabaseRecords = React.useMemo(() => {
    return (invoices?.length || 0) +
      (parties?.length || 0) +
      (inventory?.length || 0) +
      (vouchers?.length || 0) +
      (purchases?.length || 0) +
      (accounts?.length || 0) +
      (treasuries?.length || 0) +
      (employees?.length || 0) +
      (printOrders?.length || 0) +
      (expenses?.length || 0) +
      (journalEntries?.length || 0);
  }, [invoices, parties, inventory, vouchers, purchases, accounts, treasuries, employees, printOrders, expenses, journalEntries]);

  const isSystemAdmin = React.useMemo(() => {
    if (!currentUser) return true;
    const role = roles.find(r => r.id === currentUser.roleId);
    return !role || role.code === 'SYS_ADMIN' || role.code === 'GEN_MGR';
  }, [currentUser, roles]);

  type SettingsSection = 'general' | 'shortcuts' | 'currency' | 'sql' | 'backup' | 'telegram' | 'expenseItems';
  // An explicit section selected from the main menu always wins over an
  // earlier locally remembered section (for example backup vs currency).
  const [activeTab, setActiveTabState] = useState<SettingsSection>(initialTab);
  const [showSettingsOptions, setShowSettingsOptions] = useState(false);
  const settingsOptionsRef = React.useRef<HTMLDivElement | null>(null);

  const setActiveTab = React.useCallback((tab: SettingsSection) => {
    setActiveTabState(tab);
    setShowSettingsOptions(false);
  }, []);

  React.useEffect(() => {
    setActiveTabState(initialTab);
    setShowSettingsOptions(false);
  }, [initialTab]);

  React.useEffect(() => {
    if (!showSettingsOptions) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (!settingsOptionsRef.current?.contains(event.target as Node)) {
        setShowSettingsOptions(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowSettingsOptions(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [showSettingsOptions]);

  const settingsSections: Array<{id: SettingsSection;label: string;icon: React.ComponentType<{className?:string}>}> = [
    {id:'general',label:'بيانات المنشأة والطباعة',icon:Building},
    {id:'currency',label:'العملات وأسعار الصرف',icon:Coins},
    {id:'expenseItems',label:'بنود المصروفات الدائمة',icon:Wallet},
    {id:'shortcuts',label:'اختصارات الشاشة الرئيسية',icon:SlidersHorizontal},
    {id:'telegram',label:'تكامل Telegram',icon:Cloud},
    {id:'sql',label:'حالة الاتصال والمزامنة',icon:Server},
    {id:'backup',label:'النسخ الاحتياطي والصيانة',icon:ShieldAlert}
  ];

  const [appTitle, setAppTitle] = useState(settings.appTitle || 'برنامج الأيهم المحاسبي - مطبعة ومكتبة لبنان - م.رائد صالحة');
  const [businessName, setBusinessName] = useState(settings.businessName || 'مطبعة ومكتبة لبنان');
  const [businessNameEn, setBusinessNameEn] = useState(settings.businessNameEn || '');
  const [activityType, setActivityType] = useState(settings.activityType || '');
  const [taxNumber, setTaxNumber] = useState(settings.taxNumber || '');
  const [crNumber, setCrNumber] = useState(settings.crNumber || '');
  const [showTaxNumberInPrints, setShowTaxNumberInPrints] = useState<boolean>(settings.showTaxNumberInPrints !== false); // default true
  const [showCrNumberInPrints, setShowCrNumberInPrints] = useState<boolean>(settings.showCrNumberInPrints !== false); // default true
  
    // اللوقو والهيدر الكامل والختم والتوقيع
  const [logoUrl, setLogoUrl] = useState<string>(settings.logoUrl || '');
  const [headerImageUrl, setHeaderImageUrl] = useState<string>(settings.headerImageUrl || '');
  const [stampUrl, setStampUrl] = useState<string>(settings.stampUrl || '');
  const [signatureUrl, setSignatureUrl] = useState<string>(settings.signatureUrl || '');
  const [marginEdits,setMarginEdits]=useState<typeof settings.printMargins>(undefined);
  const printMargins=sharedMargins(marginEdits??settings.printMargins);
  const [reportHeaderHeightMm,setReportHeaderHeightMm]=useState(settings.reportHeaderHeightMm??44);
  const [reportHeaderGapMm,setReportHeaderGapMm]=useState(settings.reportHeaderGapMm??2);
  const [reportPaperOrientation,setReportPaperOrientation]=useState<'portrait'|'landscape'>(
    settings.reportPaperOrientation==='landscape'?'landscape':'portrait');

  // العناوين المتعددة
  const [addresses, setAddresses] = useState<string[]>(() => {
    if (settings.addresses && settings.addresses.length > 0) return settings.addresses;
    if (settings.address) return [settings.address];
    return ['الفرع الرئيسي: رام الله - شارع الإرسال'];
  });
  const [newAddressInput, setNewAddressInput] = useState('');

  // أرقام الهواتف المتعددة
  const [phones, setPhones] = useState<string[]>(() => {
    if (settings.phones && settings.phones.length > 0) return settings.phones;
    if (settings.phone) return [settings.phone];
    return ['02-2987654'];
  });
  const [newPhoneInput, setNewPhoneInput] = useState('');

  const [currency, setCurrency] = useState(settings.currency || '₪');
  const [vatRate, setVatRate] = useState(settings.vatRate || 0);
  const [invoiceFooter, setInvoiceFooter] = useState(settings.invoiceFooter || settings.invoiceFooterNote || '');
  const [expectedSettings,setExpectedSettings]=useState<Partial<typeof settings>>();
  const [publication,setPublication]=useState<WorkspacePublication>({state:'unverified'});
  const trackSave=(fields:Partial<typeof settings>)=>{
    setPublication({state:'unverified'});
    setExpectedSettings({...fields});
  };
  React.useEffect(()=>{
    let disposed=false,sequence=0;
    setPublication({state:'unverified'});
    if(!unifiedRepository)return;
    const refresh=async()=>{
      const read=++sequence;
      try{
        const result=await unifiedRepository.settingsPublication(expectedSettings);
        if(!disposed&&read===sequence)setPublication(result);
      }catch{
        if(!disposed&&read===sequence)setPublication({state:'unverified'});
      }
    };
    const stop=unifiedRepository.subscribe((changed,keys)=>{
      if(changed&&(!keys?.length||keys.some(key=>key.entity==='settings')))void refresh();
    });
    void refresh();
    return ()=>{disposed=true;stop();};
  },[unifiedRepository,expectedSettings,currentUser?.id]);
  const sharedMessage=publication.state==='rejected'?'رفض الخادم تعديل الإعدادات. راجع الصلاحيات والتعارضات.'
    :publication.state==='conflict'?'تعارض تعديل الإعدادات مع نسخة الخادم. راجع التعارضات قبل إعادة الحفظ.'
    :publication.state==='pending'?(isLocalOnlyMode?'التعديل محفوظ على الجهاز. أوقف الوضع المحلي لمزامنته مع المنشأة.':'حُفظ التعديل على الجهاز وينتظر اعتماد الخادم. ستتم المزامنة تلقائيًا عند الاتصال.')
    :publication.state==='different'?'تختلف الإعدادات المعتمدة عن آخر تعديل على هذا الجهاز. راجع القيم الحالية.'
    :publication.state==='confirmed'?'إعدادات المنشأة المعتمدة على الخادم · إصدار '+publication.version+' · تُطبّق على جميع النسخ عند المزامنة.'
    :'لم يتم التحقق من إصدار إعدادات المنشأة على الخادم بعد.';
  const sharedColor=publication.state==='confirmed'?'text-emerald-900':'text-amber-900';
  const [showLivePreview, setShowLivePreview] = useState(false);
  const [previewKind, setPreviewKind] = useState<'a4' | 'thermal'>('a4');

  const [printDirty,setPrintDirty]=useState(false);
  const [printResult,setPrintResult]=useState<'idle'|'saved'|'error'>('idle');
  const [preparingImage,setPreparingImage]=useState(false);
  const printEditor=React.useRef<HTMLFieldSetElement>(null);
  const markPrintChanged=()=>{
    setPrintDirty(true);
    setPrintResult('idle');
  };

  // Logo file upload handler
  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('يرجى اختيار ملف صورة صالح (PNG, JPG, SVG, WebP)');
      return;
    }
    // Preserve logo detail on the official A4 header; 400px was insufficient.
    setPreparingImage(true);
    resizeAndCompressImage(file, 1200, 1200, .96)
      .then(url=>{setLogoUrl(url);markPrintChanged();}).catch(()=>alert('تعذّر تجهيز الصورة. أعد اختيار صورة سليمة.'))
      .finally(()=>setPreparingImage(false));
  };

  // Full Header banner file upload handler
  const handleHeaderImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('يرجى اختيار ملف صورة صالح (PNG, JPG, SVG, WebP)');
      return;
    }
    // Preserve print-ready pixels: the old 1200x300 / 80% JPEG upload
    // irreversibly blurred official letterheads in both PDF and paper prints.
    setPreparingImage(true);
    preparePrintLetterhead(file)
      .then(url=>{setHeaderImageUrl(url);markPrintChanged();})
      .catch(error=>{
        console.error('Print letterhead upload failed',error);
        alert('تعذّر تجهيز الترويسة عالية الدقة. استخدم صورة PNG أو JPG سليمة، ويفضّل عرض 2400 إلى 3200 بكسل.');
      }).finally(()=>setPreparingImage(false));
  };

  
  const handleStampUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPreparingImage(true);
    resizeAndCompressImage(file, 300, 300).then(url=>{setStampUrl(url);markPrintChanged();}).catch(()=>alert('تعذّر تجهيز الصورة. أعد اختيار صورة سليمة.'))
      .finally(()=>setPreparingImage(false));
  };

  const handleSignatureUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPreparingImage(true);
    resizeAndCompressImage(file, 300, 300).then(url=>{setSignatureUrl(url);markPrintChanged();}).catch(()=>alert('تعذّر تجهيز الصورة. أعد اختيار صورة سليمة.'))
      .finally(()=>setPreparingImage(false));
  };

  // Multiple Addresses handlers
  const handleAddAddress = () => {
    const clean = newAddressInput.trim();
    if (!clean) return;
    if (addresses.includes(clean)) return;
    setAddresses([...addresses, clean]);
    setNewAddressInput('');
  };

  const handleRemoveAddress = (index: number) => {
    setAddresses(addresses.filter((_, i) => i !== index));
  };

  // Multiple Phones handlers
  const handleAddPhone = () => {
    const clean = newPhoneInput.trim();
    if (!clean) return;
    if (phones.includes(clean)) return;
    setPhones([...phones, clean]);
    setNewPhoneInput('');
  };

  const handleRemovePhone = (index: number) => {
    setPhones(phones.filter((_, i) => i !== index));
  };

  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsSaveError, setSettingsSaveError] = useState('');
  const [generalDirty, setGeneralDirty] = useState(false);
  const [legacyImageBackup, setLegacyImageBackup] = useState<Record<string, string> | null>(() => {
    try {
      const raw = localStorage.getItem(accountCompatibilityStorageKey()+'_settings_legacy_device_backup');
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  });
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(accountCompatibilityStorageKey()+'_settings_legacy_device_backup');
      const backup: Record<string, string> | null = raw ? JSON.parse(raw) : null;
      const keys = ['headerImageUrl', 'logoUrl', 'stampUrl', 'signatureUrl'] as const;
      if (backup && keys.some(key => backup[key] && backup[key] !== (settings[key] || ''))) {
        setLegacyImageBackup(backup);
      } else {
        setLegacyImageBackup(null);
      }
    } catch { setLegacyImageBackup(null); }
  }, [settings]);
  const recoverDeviceImages = async () => {
    if (!legacyImageBackup || !isSystemAdmin) return;
    const keys = ['headerImageUrl', 'logoUrl', 'stampUrl', 'signatureUrl'] as const;
    const restored = Object.fromEntries(
      keys.filter(key => legacyImageBackup[key] && legacyImageBackup[key] !== settings[key])
        .map(key => [key, legacyImageBackup[key]])
    ) as Partial<typeof settings>;
    if (!Object.keys(restored).length) return;
    if (!window.confirm('سيتم اعتماد الصور والترويسة المحفوظة سابقًا على هذا الجهاز لكل أجهزة المنشأة. هل أنت متأكد من أنها الأحدث؟')) return;
    setIsSavingSettings(true);
    setSettingsSaveError('');
    const accepted = await updateSettings(restored);
    setIsSavingSettings(false);
    if (accepted) {
      try { localStorage.removeItem(accountCompatibilityStorageKey()+'_settings_legacy_device_backup'); } catch {}
      setLegacyImageBackup(null);
      setPrintDirty(false);
      trackSave(restored);
    } else {
      setSettingsSaveError('تعذّر حفظ صور المنشأة في طابور المزامنة. النسخة المحلية الاحتياطية ما زالت محفوظة.');
    }
  };
  React.useEffect(() => {
    if (generalDirty) return;
    setAppTitle(settings.appTitle || '');
    setBusinessName(settings.businessName || '');
    setBusinessNameEn(settings.businessNameEn || '');
    setActivityType(settings.activityType || '');
    setTaxNumber(settings.taxNumber || '');
    setCrNumber(settings.crNumber || '');
    setShowTaxNumberInPrints(settings.showTaxNumberInPrints !== false);
    setShowCrNumberInPrints(settings.showCrNumberInPrints !== false);
    setAddresses(settings.addresses?.length ? settings.addresses : settings.address ? [settings.address] : []);
    setPhones(settings.phones?.length ? settings.phones : settings.phone ? [settings.phone] : []);
    setCurrency(settings.currency || '');
    setVatRate(settings.vatRate || 0);
    setInvoiceFooter(settings.invoiceFooter || settings.invoiceFooterNote || '');
  }, [settings, generalDirty]);
  React.useEffect(()=>{
    if(printDirty||preparingImage)return;
    setMarginEdits(undefined);
    setLogoUrl(settings.logoUrl || '');
    setHeaderImageUrl(settings.headerImageUrl || '');
    setStampUrl(settings.stampUrl || '');
    setSignatureUrl(settings.signatureUrl || '');
    setReportHeaderHeightMm(settings.reportHeaderHeightMm??44);
    setReportHeaderGapMm(settings.reportHeaderGapMm??2);
    setReportPaperOrientation(settings.reportPaperOrientation==='landscape'?'landscape':'portrait');
  },[settings,printDirty,preparingImage]);

  const printFields:PrintSettingsDraft={
      logoUrl: logoUrl.trim() || '',
      headerImageUrl: headerImageUrl.trim() || '',
      stampUrl: stampUrl.trim() || '',
      signatureUrl: signatureUrl.trim() || '',
      reportHeaderHeightMm: Math.max(20,Math.min(65,Math.round(Number(reportHeaderHeightMm)||44))),
      reportHeaderGapMm: Math.max(0,Math.min(12,Math.round(Number(reportHeaderGapMm)||0))),
      reportPaperOrientation,
      printMargins,
      reportPaperOrientationOverrides:{},
  };
  // This action is independent of required identity and tax inputs in the main form.
  const savePrintSettings=async()=>{
    if(isSavingSettings||preparingImage)return;
    const invalid=printEditor.current?.querySelector<HTMLInputElement>('input:invalid');
    if(invalid){invalid.reportValidity();return;}
    setIsSavingSettings(true);
    setPrintResult('idle');
    setSettingsSaveError('');
    try{
      const accepted=await updateSettings(printFields);
      if(!accepted){setPrintResult('error');return;}
      trackSave(printFields);
      setPrintDirty(false);
      setPrintResult('saved');
    }catch{
      setPrintResult('error');
    }finally{
      setIsSavingSettings(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if(isSavingSettings||preparingImage)return;
    const primaryAddress = addresses.length > 0 ? addresses.join(' / ') : '';
    const primaryPhone = phones.length > 0 ? phones.join(' / ') : '';
    setSettingsSaveError('');
    setIsSavingSettings(true);
    setPrintResult('idle');
    const generalFields={
      appTitle: appTitle.trim(),
      businessName,
      businessNameEn,
      activityType,
      taxNumber,
      crNumber,
      showTaxNumberInPrints,
      showCrNumberInPrints,
      ...(printDirty?printFields:{}),
      addresses: addresses.length > 0 ? addresses : [primaryAddress],
      phones: phones.length > 0 ? phones : [primaryPhone],
      phone: primaryPhone,
      address: primaryAddress,
      currency,
      vatRate: Number(vatRate),
      invoiceFooter,
      invoiceFooterNote: invoiceFooter
    };
    const accepted = await updateSettings({...generalFields});
    setIsSavingSettings(false);
    if (accepted) {
      setGeneralDirty(false);
      setPrintDirty(false);
      setPrintResult('saved');
      trackSave(generalFields);
    } else {
      setPrintResult('error');
      setSettingsSaveError('تعذّر حفظ إعدادات المنشأة في طابور المزامنة. لم يتم اعتماد التغييرات؛ راجع الاتصال والصلاحيات وحالة المزامنة.');
    }
  };

  const handleSyncPending = async () => {
    if (isSyncingToCloud) return;
    setIsSyncingToCloud(true);
    setSyncFeedback(null);
    try {
      const res = await forceSyncNow();
      setSyncFeedback({ message: res.message, success: res.success });
    } catch {
      setSyncFeedback({ message: 'تعذر التحقق من المزامنة؛ لم يتم تأكيد ترحيل العمليات المعلقة.', success: false });
    } finally {
      setIsSyncingToCloud(false);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-2 pb-2">
      {/* Header */}
      <div className="bg-white p-2 rounded-lg border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
            <Settings className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              {settingsSections.find(section => section.id === activeTab)?.label || 'إعدادات النظام والمنشأة'}
            </h2>
            <p className="text-[10px] text-slate-400 font-light">
              {activeTab === 'general' ? 'بيانات المنشأة والترويسة والأرقام الضريبية الرسمية'
                : activeTab === 'backup' ? 'حالة النسخ وعمليات الصيانة الموثقة'
                : 'خيارات هذا القسم فقط، وبقية الإعدادات من زر خيارات الإعدادات'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="relative" ref={settingsOptionsRef}>
            <button
              type="button"
              onClick={() => setShowSettingsOptions(open => !open)}
              aria-expanded={showSettingsOptions}
              aria-controls="settings-options-dropdown"
              className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
              data-testid="settings-options-toggle"
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span>خيارات الإعدادات</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showSettingsOptions ? 'rotate-180' : ''}`} />
            </button>
            {showSettingsOptions && (
              <div
                id="settings-options-dropdown"
                role="menu"
                aria-label="أقسام الإعدادات"
                className="absolute left-0 top-full z-50 mt-1 grid max-h-[65vh] w-[min(90vw,420px)] grid-cols-1 gap-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl sm:grid-cols-2"
                data-testid="settings-options-dropdown"
              >
                {settingsSections.map(section => (
                  <button
                    key={section.id}
                    type="button"
                    role="menuitem"
                    aria-current={activeTab === section.id ? 'page' : undefined}
                    onClick={() => setActiveTab(section.id)}
                    className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-right text-xs font-bold transition-colors ${
                      activeTab === section.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <section.icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{section.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div role="status" data-testid="workspace-settings-publication" className={'flex flex-wrap items-center gap-2 rounded-lg border bg-white p-3 text-xs font-bold '+sharedColor}>
        <span className="flex-1">{sharedMessage}</span>
        {!isLocalOnlyMode&&publication.state==='pending'&&(
          <button type="button" disabled={isSyncingToCloud} onClick={()=>void handleSyncPending()}
            className="rounded border px-3 py-1">{isSyncingToCloud?'جارٍ التحقق…':'مزامنة الآن'}</button>
        )}
      </div>
      {settingsSaveError && (
        <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
          {settingsSaveError}
        </div>
      )}
      {activeTab === 'general' && legacyImageBackup && isSystemAdmin && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          <span>توجد صورة ترويسة أو شعار أقدم محفوظ على هذا الجهاز تختلف عن الإعدادات المعتمدة. لن تُنشر تلقائيًا حتى لا تحل نسخة قديمة محل الأحدث.</span>
          <button type="button" onClick={() => { void recoverDeviceImages(); }} disabled={isSavingSettings||preparingImage}
            className="shrink-0 rounded-md bg-amber-800 px-3 py-1.5 font-bold text-white disabled:opacity-50">
            اعتماد صور هذا الجهاز على جميع الأجهزة
          </button>
        </div>
      )}
      {/* Compact official identity, print assets and taxation: all existing values remain editable. */}
      {activeTab === 'general' && (
        <form
          onSubmit={handleSave}
          className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-xs"
          data-testid="official-tax-compact-settings"
        >
          <section className="space-y-2" onChangeCapture={() => setGeneralDirty(true)} aria-label="البيانات الرسمية للمنشأة">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-1.5">
              <Building className="h-4 w-4 shrink-0 text-blue-600" />
              <h3 className="text-xs font-bold text-slate-900">بيانات المنشأة الرسمية</h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-blue-100 bg-blue-50/50 px-2 py-1.5">
              <label htmlFor="official-app-title" className="shrink-0 font-bold text-slate-700">
                اسم البرنامج في شريط العنوان
              </label>
              <input
                id="official-app-title"
                type="text"
                required
                value={appTitle}
                onChange={e => setAppTitle(e.target.value)}
                className="h-8 min-w-[240px] flex-1 rounded-md border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              <label className="block min-w-0">
                <span className="mb-1 block font-semibold text-slate-700">الاسم التجاري (عربي)</span>
                <input type="text" required value={businessName}
                  onChange={e => setBusinessName(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 font-bold focus:border-blue-500 focus:outline-none" />
              </label>
              <label className="block min-w-0">
                <span className="mb-1 block font-semibold text-slate-700">الاسم التجاري (إنجليزي)</span>
                <input type="text" value={businessNameEn}
                  onChange={e => setBusinessNameEn(e.target.value)} dir="ltr"
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-left focus:border-blue-500 focus:outline-none" />
              </label>
              <label className="block min-w-0 sm:col-span-2 xl:col-span-1">
                <span className="mb-1 block font-semibold text-slate-700">نوع النشاط والوصف الرسمي</span>
                <input type="text" value={activityType}
                  onChange={e => setActivityType(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 focus:border-blue-500 focus:outline-none" />
              </label>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <div className="min-w-0">
                <label htmlFor="official-vat-number" className="mb-1 block font-semibold text-slate-700">الرقم الضريبي الرسمي</label>
                <div className="flex min-w-0 items-center gap-1">
                  <input id="official-vat-number" type="text" value={taxNumber}
                    onChange={e => setTaxNumber(e.target.value)}
                    className="h-8 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 focus:border-blue-500 focus:outline-none" />
                  <label className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 px-1.5 text-[10px] text-slate-700" title="عرض الرقم الضريبي في المطبوعات">
                    <input type="checkbox" checked={showTaxNumberInPrints}
                      onChange={e => setShowTaxNumberInPrints(e.target.checked)} />
                    طباعة
                  </label>
                </div>
              </div>
              <div className="min-w-0">
                <label htmlFor="official-cr-number" className="mb-1 block font-semibold text-slate-700">رقم السجل التجاري / الترخيص</label>
                <div className="flex min-w-0 items-center gap-1">
                  <input id="official-cr-number" type="text" value={crNumber}
                    onChange={e => setCrNumber(e.target.value)}
                    className="h-8 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 focus:border-blue-500 focus:outline-none" />
                  <label className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 px-1.5 text-[10px] text-slate-700" title="عرض السجل التجاري في المطبوعات">
                    <input type="checkbox" checked={showCrNumberInPrints}
                      onChange={e => setShowCrNumberInPrints(e.target.checked)} />
                    طباعة
                  </label>
                </div>
              </div>
              <label className="block min-w-0">
                <span className="mb-1 block font-semibold text-slate-700">ضريبة القيمة المضافة (%)</span>
                <input type="number" value={vatRate} onChange={e => setVatRate(Number(e.target.value))}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 font-mono font-bold focus:border-blue-500 focus:outline-none" />
              </label>
              <label className="block min-w-0">
                <span className="mb-1 block font-semibold text-slate-700">رمز العملة المعروض</span>
                <input type="text" value={currency} onChange={e => setCurrency(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 font-bold focus:border-blue-500 focus:outline-none" />
              </label>
            </div>
          </section>

          <fieldset ref={printEditor} disabled={isSavingSettings||preparingImage} className="min-w-0 space-y-3">
          <section className="space-y-2 border-t border-slate-200 pt-2" aria-label="الهوية البصرية والترويسة">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <h3 className="flex items-center gap-1.5 font-bold text-slate-900">
                <ImageIcon className="h-4 w-4 text-blue-600" />
                صور المطبوعات والختم والتوقيع
              </h3>
              <span className="text-[10px] text-slate-500">
                الترويسة الكاملة لـ A4، والشعار للفاتورة الحرارية
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {[
                {
                  key:'logo', title:'شعار المنشأة',value:logoUrl,
                  onUpload:handleLogoUpload,
                  onRemove:() => {setLogoUrl('');markPrintChanged();},
                  hint:'يظهر في إيصال الكاشير الحراري'
                },
                {
                  key:'letterhead',title:'الترويسة الكاملة A4',value:headerImageUrl,
                  onUpload:handleHeaderImageUpload,
                  onRemove:() => {setHeaderImageUrl('');markPrintChanged();},
                  hint:'ترويسة عالية الدقة للمطبوعات'
                },
                {
                  key:'stamp',title:'الختم العام للكشوفات والسندات (4 سم)',value:stampUrl,
                  onUpload:handleStampUpload,
                  onRemove:() => {setStampUrl('');markPrintChanged();},
                  hint:'الختم المستخدم في الفواتير والسندات'
                },
                {
                  key:'signature',title:'توقيع المدير / المخوّل',value:signatureUrl,
                  onUpload:handleSignatureUpload,
                  onRemove:() => {setSignatureUrl('');markPrintChanged();},
                  hint:'التوقيع الرسمي للمستندات'
                }
              ].map(asset => (
                <div key={asset.key} className="min-w-0 rounded-md border border-slate-200 bg-slate-50/60 p-2">
                  <div className="mb-1.5 flex items-center justify-between gap-1">
                    <strong className="truncate text-[11px] text-slate-800" title={asset.hint}>{asset.title}</strong>
                    {asset.value && <span className="shrink-0 text-[10px] font-bold text-emerald-700">مرفوع</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex h-14 w-[76px] shrink-0 items-center justify-center overflow-hidden rounded border border-dashed border-slate-300 bg-white">
                      {asset.value ? (
                        <img src={asset.value} alt={asset.title} className="h-full w-full object-contain" />
                      ) : (
                        <ImageIcon className="h-5 w-5 text-slate-300" />
                      )}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <label className="inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-1.5 text-[11px] font-bold text-blue-800 hover:bg-blue-100">
                        <Upload className="h-3 w-3 shrink-0" />
                        <span>{asset.value ? 'استبدال' : 'رفع صورة'}</span>
                        <input type="file" accept="image/*" onChange={asset.onUpload} className="sr-only" aria-label={'رفع '+asset.title} />
                      </label>
                      {asset.value && (
                        <button type="button" onClick={asset.onRemove}
                          title={'إزالة '+asset.title}
                          className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-rose-200 bg-white px-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50">
                          <Trash2 className="h-3 w-3" />
                          إزالة
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2 border-t border-slate-200 pt-2" aria-label="إعدادات الطباعة الموحدة لجميع التقارير">
            <h3 className="font-bold text-slate-900">تنسيق التقارير وPDF الموحد</h3>
            <p className="text-slate-600">تُطبّق هذه الإعدادات على جميع التقارير والكشوفات والفواتير والسندات. يمكن تغيير الاتجاه مؤقتًا عند الطباعة.</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="min-w-0 font-semibold text-slate-800">
                ارتفاع الترويسة الرسمية (مم)
                <input type="number" min="20" max="65" step="1" value={reportHeaderHeightMm}
                  onChange={e=>{setReportHeaderHeightMm(Number(e.target.value));markPrintChanged();}}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-2 font-mono"/>
              </label>
              <label className="min-w-0 font-semibold text-slate-800">
                المسافة بعد الترويسة (مم)
                <input type="number" min="0" max="12" step="1" value={reportHeaderGapMm}
                  onChange={e=>{setReportHeaderGapMm(Number(e.target.value));markPrintChanged();}}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-2 font-mono"/>
              </label>
              <label className="min-w-0 font-semibold text-slate-800">
                اتجاه A4 الافتراضي
                <select value={reportPaperOrientation}
                  onChange={e=>{setReportPaperOrientation(e.target.value as 'portrait'|'landscape');markPrintChanged();}}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-2">
                  <option value="portrait">طولي (A4)</option>
                  <option value="landscape">عرضي (A4)</option>
                </select>
              </label>
            </div>
            <PrintMarginEditor value={printMargins} landscape={reportPaperOrientation==="landscape"} header={headerImageUrl} height={reportHeaderHeightMm} gap={reportHeaderGapMm} onChange={v=>{setMarginEdits(v);markPrintChanged();}}/>
            <p className="text-slate-600">يتبع ختم المنشأة الحجم الرسمي 4 سم. تعتمد المعاينة والحفظ والطباعة على نفس مستند PDF.</p>
          </section>

          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
            <button type="button" onClick={()=>void savePrintSettings()} disabled={isSavingSettings||preparingImage}
              data-testid="save-print-settings"
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-emerald-700 px-5 font-bold text-white hover:bg-emerald-800 disabled:opacity-60">
              <Save className="h-4 w-4"/>
              {preparingImage?'جارٍ تجهيز الصورة…':isSavingSettings?'جارٍ الحفظ…':'حفظ إعدادات الطباعة والتقارير'}
            </button>
            <div role="status" aria-live="polite" className="flex-1 font-semibold">
              {printResult==='error'?<span className="text-red-800">تعذّر الحفظ. بقيت التعديلات في هذه الشاشة. راجع صلاحية تعديل الإعدادات وحالة المزامنة ثم أعد المحاولة.</span>
                :printResult==='saved'?<span className={sharedColor}>{sharedMessage}{generalDirty?' تبقى تغييرات عامة لم تُحفظ.':''}</span>
                :printDirty?'لديك تعديلات طباعة غير محفوظة.':'يشمل الحفظ الترويسة والشعار والختم والتوقيع والهوامش واتجاه الورق.'}
            </div>
          </div>
          </fieldset>

          <section className="grid grid-cols-1 gap-2 border-t border-slate-200 pt-2 md:grid-cols-2" onChangeCapture={() => setGeneralDirty(true)} aria-label="التواصل والفروع">
            <div className="min-w-0 rounded-md border border-slate-200 p-2">
              <h3 className="mb-1.5 flex items-center gap-1.5 font-bold text-slate-900">
                <PhoneIcon className="h-3.5 w-3.5 text-blue-600" />
                أرقام الهواتف والتواصل
              </h3>
              <div className="flex items-center gap-1.5">
                <input type="text" value={newPhoneInput} placeholder="رقم هاتف جديد"
                  onChange={e => setNewPhoneInput(e.target.value)}
                  onKeyDown={e => {if(e.key==='Enter'){e.preventDefault();handleAddPhone();}}}
                  className="h-8 w-full min-w-0 flex-1 rounded-md border border-slate-300 px-2 focus:border-blue-500 focus:outline-none" />
                <button type="button" onClick={() => {handleAddPhone();setGeneralDirty(true);}}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-blue-600 px-2 font-bold text-white hover:bg-blue-700">
                  <Plus className="h-3.5 w-3.5" /> إضافة
                </button>
              </div>
              {phones.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {phones.map((phone,index) => (
                    <span key={index} className="inline-flex min-w-0 items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px]">
                      <span className="break-all">{phone}</span>
                      <button type="button" title="حذف الرقم" aria-label={'حذف '+phone}
                        onClick={() => {handleRemovePhone(index);setGeneralDirty(true);}}
                        className="font-bold text-rose-600 hover:text-rose-800">×</button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="min-w-0 rounded-md border border-slate-200 p-2">
              <h3 className="mb-1.5 flex items-center gap-1.5 font-bold text-slate-900">
                <MapPin className="h-3.5 w-3.5 text-blue-600" />
                العناوين وفروع المنشأة
              </h3>
              <div className="flex items-center gap-1.5">
                <input type="text" value={newAddressInput} placeholder="عنوان أو فرع جديد"
                  onChange={e => setNewAddressInput(e.target.value)}
                  onKeyDown={e => {if(e.key==='Enter'){e.preventDefault();handleAddAddress();}}}
                  className="h-8 w-full min-w-0 flex-1 rounded-md border border-slate-300 px-2 focus:border-blue-500 focus:outline-none" />
                <button type="button" onClick={() => {handleAddAddress();setGeneralDirty(true);}}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-blue-600 px-2 font-bold text-white hover:bg-blue-700">
                  <Plus className="h-3.5 w-3.5" /> إضافة
                </button>
              </div>
              {addresses.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {addresses.map((address,index) => (
                    <span key={index} className="inline-flex min-w-0 items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px]">
                      <span className="break-words">{address}</span>
                      <button type="button" title="حذف العنوان" aria-label={'حذف '+address}
                        onClick={() => {handleRemoveAddress(index);setGeneralDirty(true);}}
                        className="font-bold text-rose-600 hover:text-rose-800">×</button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="border-t border-slate-200 pt-2">
            <label htmlFor="official-invoice-footer" className="mb-1 block font-semibold text-slate-800">
              نص تذييل الفاتورة وسندات التسليم
            </label>
            <textarea id="official-invoice-footer" rows={2} value={invoiceFooter}
              onChange={e => {setInvoiceFooter(e.target.value);setGeneralDirty(true);}} placeholder="النص الذي يظهر أسفل الفاتورة"
              className="w-full resize-y rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-blue-500 focus:outline-none" />
          </section>

          {showLivePreview && (
            <section className="space-y-2 rounded-md border border-blue-200 bg-slate-50 p-2" aria-label="معاينة المطبوعات">
              <h3 className="flex items-center gap-1.5 font-bold text-slate-900">
                <Eye className="h-3.5 w-3.5 text-blue-600" />
                {previewKind === 'a4' ? 'معاينة الترويسة على A4 '+(reportPaperOrientation==='landscape'?'عرضي':'طولي') : 'معاينة إيصال الكاشير الحراري (80mm)'}
              </h3>
              <div className="max-h-[56vh] overflow-auto rounded border border-slate-200 bg-white p-3">
                {previewKind === 'a4' ? (
                  <>
                    <PrintHeader
                      title="فاتورة ضريبية / كشف حساب"
                      subtitle="معاينة حية"
                      docNumber="INV-PREVIEW"
                      docDate={new Date().toISOString().split('T')[0]}
                      overrideSettings={{
                        businessName,businessNameEn,activityType,taxNumber,crNumber,
                        showTaxNumberInPrints,showCrNumberInPrints,logoUrl,
                        headerImageUrl,addresses,phones,
                        reportHeaderHeightMm,reportHeaderGapMm,reportPaperOrientation
                      }}
                    />
                    <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-200 pt-2 text-center">
                      <div>
                        <span className="mb-1 block font-semibold text-slate-700">توقيع المدير</span>
                        {signatureUrl ? <img src={signatureUrl} alt="توقيع المدير" className="mx-auto h-16 max-w-[140px] object-contain" /> :
                          <div className="mx-auto mt-6 w-28 border-b border-dashed border-slate-400" />}
                      </div>
                      <div>
                        <span className="mb-1 block font-semibold text-slate-700">الختم الرسمي</span>
                        <OfficialStamp stampUrl={stampUrl} showDefaultIfEmpty={!stampUrl} />
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="mx-auto max-w-md">
                    <ThermalReceiptHeader
                      receiptTitle="فاتورة مبيعات نقدية"
                      overrideSettings={{
                        businessName,businessNameEn,activityType,taxNumber,crNumber,
                        showTaxNumberInPrints,showCrNumberInPrints,logoUrl,addresses,phones
                      }}
                    />
                  </div>
                )}
              </div>
            </section>
          )}

          <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white/95 px-1 pt-2 pb-1 backdrop-blur-sm">
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button"
                onClick={() => {setPreviewKind('a4');setShowLivePreview(showLivePreview && previewKind==='a4' ? false : true);}}
                aria-pressed={showLivePreview && previewKind==='a4'}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 px-2 font-bold text-slate-700 hover:bg-slate-50">
                <Eye className="h-3.5 w-3.5" /> معاينة A4
              </button>
              <button type="button"
                onClick={() => {setPreviewKind('thermal');setShowLivePreview(showLivePreview && previewKind==='thermal' ? false : true);}}
                aria-pressed={showLivePreview && previewKind==='thermal'}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 px-2 font-bold text-slate-700 hover:bg-slate-50">
                <Printer className="h-3.5 w-3.5" /> معاينة الحراري
              </button>
            </div>
            <button type="submit" disabled={isSavingSettings||preparingImage}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-emerald-700 px-4 font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60">
              <Save className="h-3.5 w-3.5" />
              {isSavingSettings ? 'جارٍ حفظ الإعدادات…' : 'حفظ البيانات الرسمية والترويسة'}
            </button>
          </div>
        </form>
      )}

      {/* Tab: Units of Measure & Calculation */}

      {/* The same catalogue, ordering and settings field are used by HomeScreenView. */}
      {activeTab==='shortcuts'&&(
        <div className="bg-white rounded-lg border border-slate-200 shadow-xs p-3 space-y-3 text-xs" dir="rtl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-blue-600"/>
                اختصارات الشاشة الرئيسية للمنشأة
              </h3>
              <p className="text-[11px] text-slate-500 mt-1">
                اختر الاختصارات ورتبها بالأسهم. التغيير مشترك بين أجهزة المنشأة، وتُطبق صلاحيات كل مستخدم تلقائيًا.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className="text-blue-700 hover:underline font-bold"
                onClick={()=>updateSettings({homeShortcuts:[...ALL_HOME_SHORTCUT_IDS]})}>
                تحديد الكل
              </button>
              <span className="text-slate-300">|</span>
              <button type="button" className="text-slate-600 hover:underline font-bold"
                onClick={()=>updateSettings({homeShortcuts:[...DEFAULT_HOME_SHORTCUT_IDS]})}>
                الافتراضي ({DEFAULT_HOME_SHORTCUT_IDS.length})
              </button>
              <span className="text-slate-500">المفعل: {selectedHomeShortcutIds.length}</span>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
            {[
              ...selectedHomeShortcutIds.map(id=>HOME_SHORTCUTS.find(s=>s.id===id)).filter((s):s is typeof HOME_SHORTCUTS[number]=>Boolean(s)),
              ...HOME_SHORTCUTS.filter(s=>!selectedHomeShortcutIds.includes(s.id))
            ].map(item=>{
              const ItemIcon=HOME_SHORTCUT_ICONS[item.id];
              const isChecked=selectedHomeShortcutIds.includes(item.id);
              const pos=selectedHomeShortcutIds.indexOf(item.id);
              return (
                <div key={item.id} className={`flex items-center justify-between gap-2 rounded-lg border p-2 ${
                  isChecked?'bg-blue-50/60 border-blue-200 text-slate-900':'bg-white border-slate-200 text-slate-500'
                }`}>
                  <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                    <input type="checkbox" checked={isChecked} aria-label={`إظهار ${item.title}`}
                      onChange={()=>updateSettings({homeShortcuts:toggleHomeShortcut(selectedHomeShortcutIds,item.id)})}
                      className="w-4 h-4 shrink-0 rounded text-blue-600 border-slate-300 focus:ring-blue-500"/>
                    <ItemIcon className="w-4 h-4 shrink-0 text-blue-600"/>
                    <span className="min-w-0">
                      <span className="block font-bold text-xs">{item.title}</span>
                      <span className="block text-[10px] text-slate-500 truncate" title={item.description}>{item.description}</span>
                    </span>
                  </label>
                  {isChecked&&(
                    <div className="flex items-center shrink-0">
                      <button type="button" aria-label={`نقل ${item.title} للأعلى`} disabled={pos===0}
                        onClick={()=>updateSettings({homeShortcuts:moveHomeShortcut(selectedHomeShortcutIds,item.id,-1)})}
                        className="p-1 rounded hover:bg-slate-200 disabled:opacity-25"><ChevronUp className="w-3.5 h-3.5"/></button>
                      <button type="button" aria-label={`نقل ${item.title} للأسفل`} disabled={pos===selectedHomeShortcutIds.length-1}
                        onClick={()=>updateSettings({homeShortcuts:moveHomeShortcut(selectedHomeShortcutIds,item.id,1)})}
                        className="p-1 rounded hover:bg-slate-200 disabled:opacity-25"><ChevronDown className="w-3.5 h-3.5"/></button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 2: Multi-Currency & Live Rates */}
      {activeTab === 'currency' && <CurrencySettings />}
      {activeTab === 'expenseItems' && <ExpenseItemTemplateSettings />}

      {/* Tab 3: Offline-First & SQL Server Integration */}
      {activeTab === 'sql' && <OfflineSqlSettings />}

      {activeTab === 'telegram' && <TelegramSettings />}

      {/* Backup operations are centrally managed; legacy local restore/erase controls are not offered here. */}
      {activeTab === 'backup' && (
        <div className="flex min-w-0 flex-col gap-2">
          {isSystemAdmin && <DailyUsagePanel />}
          <GoogleDriveBackupSettings />
          <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3">
            <div className="min-w-0">
              <h3 className="font-bold text-slate-900">صيانة المزامنة</h3>
              <p className="text-xs text-slate-600">
                العمليات المعلقة: {syncCoordinatorState.pending}،
                التعارضات: {syncCoordinatorState.conflict}،
                المؤرشفة للمراجعة: {syncCoordinatorState.archived || 0}
              </p>
            </div>
            <button type="button" disabled={isSyncingToCloud} onClick={() => void handleSyncPending()}
              className="rounded-md bg-emerald-700 px-3 py-2 font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">
              {isSyncingToCloud ? 'جارٍ فحص المزامنة...' : 'مزامنة العمليات المعلقة'}
            </button>
            {syncFeedback && (
              <p role={syncFeedback.success ? 'status' : 'alert'} className={'w-full text-xs font-semibold ' +
                (syncFeedback.success ? 'text-emerald-800' : 'text-rose-800')}>
                {syncFeedback.message}
              </p>
            )}
          </section>
          <p className="px-1 text-xs text-slate-500">
            استعادة PostgreSQL أو تصفير البيانات عملية إدارية مستقلة بعد التحقق من النسخة، ولا تُنفذ باستيراد ملف JSON فوق بيانات الإنتاج.
          </p>
        </div>
      )}

      {/* Tab 5: Database Zeroing for Go-Live */}
    </div>
  );
};

