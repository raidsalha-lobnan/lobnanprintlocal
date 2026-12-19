import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  UserPlus,
  Phone,
  MapPin,
  Building,
  CreditCard,
  Wallet,
  FileText,
  Check,
  Briefcase,
  AlertCircle,
  Users
} from 'lucide-react';
import { useAccounting } from '../../context/AccountingContext';
import { Party, type Employee } from '../../types';
import {registeredSubCustomer} from '../../utils/subCustomerIdentity';

interface QuickAddPartyModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialType?: 'customer' | 'supplier' | 'employee';
  partyToEdit?: Party | null;
  initialName?: string;
  initialPhone?: string;
  isSubCustomer?: boolean;
  parentPartyId?: string;
  lockType?: boolean;
  onSuccess: (party: { id: string; name: string; code: string; phone?: string }) => void;
}

export const QuickAddPartyModal: React.FC<QuickAddPartyModalProps> = ({
  isOpen,
  onClose,
  initialType = 'customer',
  partyToEdit = null,
  initialName = '',
  initialPhone = '',
  isSubCustomer = false,
  parentPartyId,
  lockType = false,
  onSuccess
}) => {
  const { parties, addParty, savePartyProfile, employees, unifiedRepository, refreshEmployeeDirectory } = useAccounting();

  const [targetType, setTargetType] = useState<'customer' | 'supplier' | 'employee'>(initialType);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [taxNumber, setTaxNumber] = useState('');
  const [commercialRegister, setCommercialRegister] = useState('');
  const [creditLimit, setCreditLimit] = useState<number>(5000);
  const [openingBalance, setOpeningBalance] = useState<number>(0);
  const [openingBalanceType, setOpeningBalanceType] = useState<'debit' | 'credit'>('debit');
  const [notes, setNotes] = useState('');

  // Employee specific fields
  const [jobTitle, setJobTitle] = useState('موظف مبيعات');
  const [department, setDepartment] = useState('المبيعات والكاشير');
  const [salaryAmount, setSalaryAmount] = useState<number>(0);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const employeeWriteRef = useRef(false);
  const [savingEmployee, setSavingEmployee] = useState(false);
  const saveInFlightRef = useRef(false);
  useEffect(()=>{
    const preventRefreshMidWrite=(event:BeforeUnloadEvent)=>{
      if(!saveInFlightRef.current)return;
      event.preventDefault();
      event.returnValue='';
    };
    window.addEventListener('beforeunload',preventRefreshMidWrite);
    return()=>window.removeEventListener('beforeunload',preventRefreshMidWrite);
  },[]);
  const [savingEntry,setSavingEntry] = useState(false);

  useEffect(() => {
    if (isOpen) {
      if (partyToEdit) {
        setTargetType(partyToEdit.type === 'supplier' ? 'supplier' : 'customer');
        setName(partyToEdit.name || '');
        setPhone(partyToEdit.phone || '');
        setCity(partyToEdit.city || '');
        setAddress(partyToEdit.address || '');
        setContactPerson(partyToEdit.contactPerson || '');
        setTaxNumber(partyToEdit.taxNumber || '');
        setCommercialRegister(partyToEdit.commercialRegister || '');
        setCreditLimit(partyToEdit.creditLimit !== undefined ? partyToEdit.creditLimit : 5000);
        setOpeningBalance(partyToEdit.openingBalance ?? Math.abs((partyToEdit as Party&{initialBalance?:number}).initialBalance??0));
        setOpeningBalanceType(partyToEdit.openingBalanceType || (partyToEdit.type === 'supplier' ? 'credit' : 'debit'));
        setNotes(partyToEdit.notes || '');
        setErrorMessage(null);
      } else {
        setTargetType(initialType);
        setName(initialName);
        setPhone(initialPhone);
        setCity('');
        setAddress('');
        setContactPerson('');
        setTaxNumber('');
        setCommercialRegister('');
        setCreditLimit(5000);
        setOpeningBalance(0);
        setOpeningBalanceType(initialType === 'supplier' ? 'credit' : 'debit');
        setNotes('');
        setJobTitle('موظف مبيعات');
        setDepartment('المبيعات والكاشير');
        setSalaryAmount(0);
        setErrorMessage(null);
      }
    }
  }, [isOpen, initialType, partyToEdit, initialName, initialPhone, isSubCustomer, parentPartyId]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if(saveInFlightRef.current || (targetType==='employee'&&employeeWriteRef.current))return;
    setErrorMessage(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('يرجى إدخال اسم العميل / الطرف');
      return;
    }

    // Check duplicate warnings for default generic names
    if (
      trimmedName === 'زبون نقدي' ||
      trimmedName === 'عميل نقدي' ||
      trimmedName === 'عميل كاشير نقدي' ||
      trimmedName === 'زبون عام'
    ) {
      setErrorMessage('لا يمكن تكرار اسم الزبون النقدي العام، يرجى كتابة اسم العميل الحقيقي أو اسم الشركة/المحل');
      return;
    }

    if (isSubCustomer && (!parentPartyId || !parties.some(p =>
      p.id === parentPartyId && !p.isSubCustomer && (p.type === 'customer' || p.type === 'both')))) {
      setErrorMessage('يجب اختيار عميل رئيسي صحيح قبل إضافة الزبون الفرعي.');
      return;
    }

    if (partyToEdit) {
      saveInFlightRef.current=true;setSavingEntry(true);
      try {
      const saved=await savePartyProfile(partyToEdit.id, {
        name: trimmedName,
        type: partyToEdit.type,
        phone: phone.trim(),
        city: city.trim(),
        address: address.trim(),
        contactPerson: contactPerson.trim(),
        taxNumber: taxNumber.trim(),
        commercialRegister: commercialRegister.trim(),
        creditLimit: Number(creditLimit) || 0,
        ...(!isSubCustomer?{openingBalance:Number(openingBalance)||0,openingBalanceType}:{}),
        notes: notes.trim()
      });
      if(!saved)return;
      onSuccess({ id: partyToEdit.id, name: trimmedName, code: partyToEdit.code, phone: phone.trim() });
      onClose();
      } catch (err: any) {
        setErrorMessage(err?.message || 'تعذر تعديل بيانات العميل.');
      }finally{saveInFlightRef.current=false;setSavingEntry(false);}
      return;
    }

    // Check if customer already exists with this exact name
    const existingParty = isSubCustomer
      ? registeredSubCustomer(parties, parentPartyId || '', trimmedName)
      : parties.find(p => p.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
          !p.isSubCustomer && (targetType === 'customer'
            ? (p.type === 'customer' || p.type === 'both')
            : (p.type === 'supplier' || p.type === 'both')));
    if (existingParty && targetType !== 'employee') {
      const confirmUseExisting = window.confirm(
        `يوجد بالفعل ${existingParty.type === 'customer' ? 'عميل' : 'طرف'} مسجل باسم "${existingParty.name}" (كود: ${existingParty.code}).\nهل تريد اختياره مباشرة في الفاتورة؟`
      );
      if (confirmUseExisting) {
        onSuccess({ id: existingParty.id, name: existingParty.name, code: existingParty.code, phone: existingParty.phone });
        onClose();
        return;
      } else {
        setErrorMessage('يرجى إضافة تمييز لاسم العميل لمنع تكرار نفس الاسم مرتين في قاعدة البيانات');
        return;
      }
    }

    saveInFlightRef.current=true;
    setSavingEntry(true);
    try {
      if (targetType === 'customer' || targetType === 'supplier') {
        // The customer can be selected only AFTER a committed IndexedDB
        // outbox write. Never close the POS editor on an unresolved Promise.
        const created = await addParty({
          name: trimmedName,
          type: isSubCustomer ? 'customer' : targetType,
          isSubCustomer: isSubCustomer || undefined,
          parentPartyId: isSubCustomer ? parentPartyId : undefined,
          phone: phone.trim() || undefined,
          city: city.trim() || undefined,
          address: address.trim() || undefined,
          contactPerson: contactPerson.trim() || undefined,
          taxNumber: taxNumber.trim() || undefined,
          commercialRegister: commercialRegister.trim() || undefined,
          creditLimit: isSubCustomer ? 0 : Number(creditLimit) || 0,
          openingBalance: isSubCustomer ? 0 : Number(openingBalance) || 0,
          openingBalanceType: openingBalanceType,
          openingBalanceDate: new Date().toISOString().split('T')[0],
          notes: notes.trim() || undefined
        });

        onSuccess({ id: created.id, name: created.name, code: created.code, phone: created.phone });
        onClose();
      } else if (targetType === 'employee') {
        if(!unifiedRepository)throw new Error('قاعدة الموظفين المحلية غير جاهزة؛ لم يُحفظ الموظف.');
        employeeWriteRef.current=true;
        setSavingEmployee(true);
        const nextNumber=employees.reduce((highest,e)=>{
          const match=/^EMP-(\d+)$/i.exec(String(e.code||'').trim());
          return match?Math.max(highest,Number(match[1])):highest;
        },0)+1;
        const createdId='emp-'+crypto.randomUUID();
        const createdEmp:Employee={
          id:createdId,code:'EMP-'+String(nextNumber).padStart(3,'0'),
          name:trimmedName,jobTitle:jobTitle.trim()||'موظف',
          department:'sales_pos',phone:phone.trim()||'',
          salaryType:'monthly',salaryAmount:Number(salaryAmount)||0,
          status:'active',hireDate:new Date().toISOString().split('T')[0],
          paymentMethod:'cash',paymentHistory:[],
          notes:department.trim()&&department.trim()!=='المبيعات والكاشير'
            ? 'القسم المدخل: '+department.trim():undefined
        };
        // Do not close or report success until the durable device outbox commits.
        await unifiedRepository.put('employees',createdEmp.id,
          createdEmp as unknown as import('../../sync-next/types').JsonObject);
        try{await refreshEmployeeDirectory();}catch(error){
          console.warn('Quick employee will rehydrate from durable repository',error);
        }
        onSuccess({id:createdEmp.id,name:createdEmp.name,code:createdEmp.code,phone:createdEmp.phone});
        onClose();
      }
    } catch (err: any) {
      // Keep this form and its input values when IndexedDB or authentication
      // is unavailable. A green server icon does not certify local storage.
      setErrorMessage('لم يتم حفظ الطرف على هذا الجهاز: '+(err?.message||'تعذّر تأكيد الحفظ المحلي'));
    } finally {
      saveInFlightRef.current=false;
      setSavingEntry(false);
      if(targetType==='employee'){
        employeeWriteRef.current=false;
        setSavingEmployee(false);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 animate-in fade-in duration-200">
      <div
        className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-300 flex flex-col overflow-hidden text-slate-800 animate-in zoom-in-95 duration-200"
        dir="rtl"
      >
        {/* Header */}
        <div className="p-4 bg-gradient-to-r from-emerald-800 to-teal-900 text-white flex items-center justify-between border-b border-emerald-700">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-white/10 rounded-xl text-emerald-300">
              <UserPlus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">
                {partyToEdit
                  ? `تعديل بيانات ${targetType === 'customer' ? 'العميل' : targetType === 'supplier' ? 'المورد' : 'الموظف'}`
                  : targetType === 'customer'
                  ? 'إضافة عميل جديد للنظام'
                  : targetType === 'supplier'
                  ? 'إضافة مورد جديد للنظام'
                  : 'إضافة موظف جديد للنظام'}
              </h2>
              <p className="text-xs text-emerald-100">
                {partyToEdit ? 'تعديل البيانات التجارية وحفظها سحابياً ومحلياً فوراً' : 'فتح بطاقة عميل جديدة وإدراجها مباشرة في شاشة الكاشير'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={savingEntry}
            className="p-1.5 disabled:opacity-40 hover:bg-white/20 rounded-xl text-emerald-100 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Do not change an existing party's classification or a sub-customer's parent. */}
        {!partyToEdit && !isSubCustomer && !lockType && (
        <div className="bg-slate-100 p-2 flex items-center gap-1.5 border-b border-slate-200 text-xs font-bold">
          <button
            type="button"
            onClick={() => setTargetType('customer')}
            className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
              targetType === 'customer'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-white hover:bg-slate-200 text-slate-700'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>عميل (زبون)</span>
          </button>

          <button
            type="button"
            onClick={() => setTargetType('supplier')}
            className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
              targetType === 'supplier'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-white hover:bg-slate-200 text-slate-700'
            }`}
          >
            <Building className="w-3.5 h-3.5" />
            <span>مورد</span>
          </button>

          <button
            type="button"
            onClick={() => setTargetType('employee')}
            className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
              targetType === 'employee'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-white hover:bg-slate-200 text-slate-700'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" />
            <span>موظف</span>
          </button>
        </div>

        )}
        {isSubCustomer && (
          <p className="px-4 py-2 text-xs font-bold text-emerald-800 bg-emerald-50 border-b border-emerald-100">
            زبون فرعي تابع للعميل الرئيسي: {parties.find(p => p.id === parentPartyId)?.name || 'غير محدد'}
          </p>
        )}
        {/* Error Notification */}
        {errorMessage && (
          <div className="mx-4 mt-3 p-2.5 bg-rose-50 border border-rose-300 text-rose-800 text-xs rounded-xl flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-bold">{errorMessage}</span>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 max-h-[70vh] overflow-y-auto">
          {/* Name Field */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {targetType === 'customer'
                ? 'اسم العميل / المؤسسة'
                : targetType === 'supplier'
                ? 'اسم المورد / الشركة'
                : 'اسم الموظف'} <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={
                targetType === 'customer'
                  ? 'أدخل اسم العميل الحقيقي (مثال: شركة الأيهم، أحمد خليل)...'
                  : targetType === 'supplier'
                  ? 'أدخل اسم المورد...'
                  : 'أدخل اسم الموظف...'
              }
              autoFocus
              required
              className="w-full text-xs font-bold border border-slate-300 rounded-xl px-3 py-2 bg-slate-50 focus:bg-white focus:border-emerald-500 focus:outline-hidden focus:ring-1 focus:ring-emerald-500 transition"
            />
          </div>

          {/* Phone and City */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                <Phone className="w-3.5 h-3.5 text-slate-500" />
                <span>رقم الهاتف / الجوال</span>
              </label>
              <input
                type="text"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="059xxxxxxx"
                dir="ltr"
                className="w-full text-xs font-mono border border-slate-300 rounded-xl px-3 py-1.5 bg-slate-50 focus:bg-white focus:border-emerald-500 focus:outline-hidden transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-slate-500" />
                <span>المدينة / المنطقة</span>
              </label>
              <input
                type="text"
                value={city}
                onChange={e => setCity(e.target.value)}
                placeholder="مثال: غزة، رام الله، نابلس..."
                className="w-full text-xs border border-slate-300 rounded-xl px-3 py-1.5 bg-slate-50 focus:bg-white focus:border-emerald-500 focus:outline-hidden transition"
              />
            </div>
          </div>

          {/* Address and Contact Person */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                الشخص المسؤول / جهة الاتصال
              </label>
              <input
                type="text"
                value={contactPerson}
                onChange={e => setContactPerson(e.target.value)}
                placeholder="اسم الشخص المسؤول..."
                className="w-full text-xs border border-slate-300 rounded-xl px-3 py-1.5 bg-slate-50 focus:bg-white focus:border-emerald-500 focus:outline-hidden transition"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                العنوان التفصيلي
              </label>
              <input
                type="text"
                value={address}
                onChange={e => setAddress(e.target.value)}
                placeholder="الشارع، البناية..."
                className="w-full text-xs border border-slate-300 rounded-xl px-3 py-1.5 bg-slate-50 focus:bg-white focus:border-emerald-500 focus:outline-hidden transition"
              />
            </div>
          </div>

          {targetType !== 'employee' ? (
            <>
              {/* Financial Fields: Opening Balance & Credit Limit */}
              <div className={`p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 ${isSubCustomer ? 'hidden' : ''}`}>
                <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                  <Wallet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>البيانات المالية والأرصدة الافتتاحية (اختياري)</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      الرصيد الافتتاحي
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={openingBalance || ''}
                        onChange={e => setOpeningBalance(parseFloat(e.target.value) || 0)}
                        placeholder="0.00"
                        className="w-full text-xs font-mono font-bold border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white focus:border-emerald-500 focus:outline-hidden"
                      />
                      <select
                        value={openingBalanceType}
                        onChange={e => setOpeningBalanceType(e.target.value as 'debit' | 'credit')}
                        className="text-xs font-bold border border-slate-300 rounded-lg px-2 py-1.5 bg-white shrink-0"
                      >
                        <option value="debit">مدين (لنا عليه)</option>
                        <option value="credit">دائن (له علينا)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1">
                      <CreditCard className="w-3 h-3 text-slate-500" />
                      <span>سقف الائتمان (الحد الأقصى للآجل)</span>
                    </label>
                    <input
                      type="number"
                      step="100"
                      min="0"
                      value={creditLimit || ''}
                      onChange={e => setCreditLimit(parseFloat(e.target.value) || 0)}
                      placeholder="5000"
                      className="w-full text-xs font-mono font-bold border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white focus:border-emerald-500 focus:outline-hidden"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      الرقم الضريبي
                    </label>
                    <input
                      type="text"
                      value={taxNumber}
                      onChange={e => setTaxNumber(e.target.value)}
                      placeholder="رقم المشتغل المرخص..."
                      className="w-full text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-1 bg-white focus:border-emerald-500 focus:outline-hidden"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      السجل التجاري
                    </label>
                    <input
                      type="text"
                      value={commercialRegister}
                      onChange={e => setCommercialRegister(e.target.value)}
                      placeholder="رقم السجل التجاري..."
                      className="w-full text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-1 bg-white focus:border-emerald-500 focus:outline-hidden"
                    />
                  </div>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-slate-500" />
                  <span>ملاحظات إضافية</span>
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="أي ملاحظات خاصة بهذا العميل أو شروط تسليم ودفع..."
                  className="w-full text-xs border border-slate-300 rounded-xl p-2.5 bg-slate-50 focus:bg-white focus:border-emerald-500 focus:outline-hidden transition"
                />
              </div>
            </>
          ) : (
            /* Employee Fields */
            <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">المسمى الوظيفي</label>
                <input
                  type="text"
                  value={jobTitle}
                  onChange={e => setJobTitle(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">القسم</label>
                <input
                  type="text"
                  value={department}
                  onChange={e => setDepartment(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                />
              </div>
            </div>
          )}

          {/* Submit & Cancel Buttons */}
          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={savingEntry}
              className="px-4 py-2 disabled:opacity-40 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer transition-colors"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={savingEntry || (targetType==='employee'&&(savingEmployee||!unifiedRepository))}
              aria-busy={savingEntry}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-md cursor-pointer transition-colors active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Check className="w-4 h-4" />
              <span>{savingEntry?'جارٍ تأكيد الحفظ المحلي…':partyToEdit ? 'حفظ تعديلات العميل والاعتماد' : 'حفظ وإدراج في الفاتورة فوراً'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
