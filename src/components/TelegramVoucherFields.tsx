import React from 'react';
export function QuickVoucherField({label,children,wide=false}:{label:string;children:React.ReactNode;wide?:boolean}){
 return <div className={'qv-field'+(wide?' qv-wide':'')}><span className="qv-label">{label}</span><div className="qv-input">{children}</div></div>;
}
export function QuickVoucherFrame({kind,onClose,onSwitch,children,footer}:{kind:'receipt'|'payment';onClose:()=>void;onSwitch?:()=>void;children:React.ReactNode;footer:React.ReactNode}){
 return <section dir="rtl" className="qv-frame" data-telegram-quick-voucher={kind}>
  <header className="qv-header"><strong>السندات المالية</strong><button type="button" onClick={onClose} aria-label="إغلاق">×</button></header>
  <div className="qv-tabs">
   <button type="button" aria-pressed={kind==='receipt'} disabled={kind!=='receipt'&&!onSwitch} onClick={kind==='payment'?onSwitch:undefined}>قبض</button>
   <button type="button" aria-pressed={kind==='payment'} disabled={kind!=='payment'&&!onSwitch} onClick={kind==='receipt'?onSwitch:undefined}>صرف</button>
  </div>
  <div className="qv-body">{children}</div>
  <footer className="qv-footer">{footer}</footer>
 </section>;
}
