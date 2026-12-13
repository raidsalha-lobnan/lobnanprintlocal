import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import {inspectAppCloseSafety} from '../utils/appCloseSafety';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
  repairError: string;
  repairing: boolean;
}

export class ErrorBoundary extends (React.Component as any) {
  private componentErrorStack = '';

  private getDiagnosticText = (): string => {
    const error = this.state.error as Error | null;
    const trace = error?.stack || '';
    return [
      'الشاشة: ' + (this.props.fallbackTitle || 'التطبيق'),
      'الرابط: ' + window.location.origin + window.location.pathname,
      'الخطأ: ' + (error?.name || 'Error') + ': ' + (error?.message || 'غير معروف'),
      'المتصفح: ' + navigator.userAgent,
      'stack: ' + trace.slice(0, 3000),
      'components: ' + this.componentErrorStack.slice(0, 2200),
    ].join('\n');
  };

  private copyDiagnostics = () => {
    const data = this.getDiagnosticText();
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(data).catch(() => window.prompt('انسخ تفاصيل الخطأ:', data));
    } else {
      window.prompt('انسخ تفاصيل الخطأ:', data);
    }
  };

  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      repairing:false,
      repairError:''
    };
  }

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error,repairing:false,repairError:'' };
  }

  public componentDidCatch(error: Error, errorInfo: any) {
    this.componentErrorStack = String(errorInfo?.componentStack || '');
    console.error('ErrorBoundary caught an error:', error, errorInfo);
  }

  private handleReset = () => {
    this.componentErrorStack = '';
    this.setState({ hasError: false, error: null, repairError:'',repairing:false });
  };

  private isQuotaFailure = () =>
    /quotaexceeded|exceeded the quota|quota exceeded|setting the value.*quota/i
      .test(String(this.state.error?.name||'')+' '+String(this.state.error?.message||''));

  private restoreFreshInterface = async () => {
    if(this.state.repairing)return;
    this.setState({repairing:true,repairError:''});
    try{
      if(!navigator.onLine)
        throw Error('يلزم اتصال إنترنت لجلب ملفات الواجهة الجديدة؛ لا نحذف نسخة العمل دون اتصال.');
      const status=await inspectAppCloseSafety();
      if(!status.mayClose)throw Error(
        'هناك كتابة محلية غير مكتملة. احفظ المعاملات أولًا قبل تحديث ملفات الواجهة.'
      );
      if(!window.confirm(
        'سيُحدّث البرنامج ملفات الواجهة المخزنة فقط (Workbox)، دون مسح LocalStorage أو IndexedDB '+
        'أو الفواتير والمزامنة. هل تريد متابعة التحديث الآمن الآن؟'
      ))return;
      if('serviceWorker' in navigator){
        const scope=new URL('/',window.location.origin).href;
        const regs=await navigator.serviceWorker.getRegistrations();
        for(const reg of regs){
          if(reg.scope===scope)await reg.unregister();
        }
      }
      if('caches' in window){
        const keys=await caches.keys();
        // Clear only app-shell assets, NEVER financial records stored in
        // IndexedDB, localStorage, the native vault or the accounting outbox.
        for(const key of keys){
          if(/^workbox-(?:precache|runtime)/i.test(key))await caches.delete(key);
        }
      }
      const dest=new URL(window.location.href);
      dest.searchParams.set('ui_recovery',String(Date.now()));
      window.location.replace(dest.toString());
    }catch(err){
      this.setState({repairError:String(err instanceof Error?err.message:err)});
    }finally{this.setState({repairing:false});}
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div
          className="min-h-[280px] w-full flex flex-col items-center justify-center p-6 text-center bg-white rounded-xl border border-rose-200 shadow-xs my-4"
          dir="rtl"
        >
          <div className="w-12 h-12 rounded-full bg-rose-50 flex items-center justify-center text-rose-600 mb-3">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-900 mb-1">
            {this.props.fallbackTitle || 'حدث تنبيه في عرض هذا الجزء'}
          </h3>
          <p className="text-[10px] text-slate-400 font-light max-w-md mb-4 leading-relaxed">
            تم تفادي توقف البرنامج تلقائياً. يمكنك إعادة المحاولة أو المتابعة بأمان.
          </p>
          {this.state.error && (
            <details className="mb-3 w-full max-w-lg rounded border border-slate-200 bg-slate-50 p-2 text-right text-xs">
              <summary className="cursor-pointer font-bold text-rose-700">عرض سبب الخطأ التقني</summary>
              <code dir="ltr" className="mt-2 block break-all text-left text-[11px] text-slate-700">
                {String(this.state.error?.message || 'خطأ غير معروف')}
              </code>
              <button type="button" onClick={this.copyDiagnostics}
                className="mt-2 rounded border border-slate-300 bg-white px-2 py-1 text-slate-800">
                نسخ تفاصيل الخطأ لإرسالها للدعم
              </button>
            </details>
          )}
          {this.isQuotaFailure()&&(
            <div className="w-full max-w-lg rounded-xl border border-amber-300 bg-amber-50 p-3 text-right mb-3 space-y-2">
              <p className="text-xs font-bold text-amber-900">
                التخزين الصغير LocalStorage ممتلئ. لن نحذف البيانات أو نعيد تهيئة قاعدة الفواتير.
              </p>
              <p className="text-xs text-amber-800">
                قد تكون واجهة قديمة من ذاكرة PWA المؤقتة ما زالت تعمل. حدّث ملفات الواجهة
                فقط دون حذف بيانات الحسابات أو المسودات.
              </p>
              <button type="button" disabled={this.state.repairing}
                onClick={()=>void this.restoreFreshInterface()}
                className="rounded-lg px-3 py-2 text-xs font-bold bg-amber-700 text-white disabled:opacity-50">
                {this.state.repairing?'التحقق من سلامة التحديث...':'إصلاح ملفات الواجهة دون مسح البيانات'}
              </button>
              {this.state.repairError&&
                <p role="alert" className="text-xs text-rose-800">{this.state.repairError}</p>}
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>إعادة المحاولة</span>
            </button>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg transition-colors cursor-pointer"
            >
              تحديث الصفحة
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
