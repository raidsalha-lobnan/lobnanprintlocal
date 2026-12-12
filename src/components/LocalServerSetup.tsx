import React,{useState} from 'react';
import {URL_KEY,TOKEN_KEY,WORKSPACE_KEY,DEFAULT_WORKSPACE_ID} from '../data/activeDataSource';

export function LocalServerSetup(){
  const [url,setUrl]=useState(localStorage.getItem(URL_KEY)||'');
  const [token,setToken]=useState(localStorage.getItem(TOKEN_KEY)||'');
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  async function save(){
    setBusy(true);setStatus('جاري التحقق من اتصال الخادم…');
    try {
      const cleaned=url.trim().replace(/\/+$/,'');
      if(!/^https?:\/\//.test(cleaned)||token.trim().length<32)throw new Error('أدخل عنوان الخادم ورمز الاتصال الصحيح');
      if(window.location.protocol==='https:' && !cleaned.startsWith('https://')) throw new Error('يجب استخدام رابط HTTPS آمن للخادم عند الدخول من الإنترنت؛ HTTP غير مدعوم هنا.');
      const response=await fetch(cleaned+'/api/v1/health?workspace=lobnan_main',{headers:{Authorization:'Bearer '+token.trim()},cache:'no-store'});
      if(!response.ok)throw new Error('الخادم لا يقبل الاتصال: '+response.status);
      const health=await response.json();
      if(health.workspace!==DEFAULT_WORKSPACE_ID)throw new Error('مساحة عمل مختلفة');
      localStorage.setItem(URL_KEY,cleaned);
      localStorage.setItem(TOKEN_KEY,token.trim());
      localStorage.setItem(WORKSPACE_KEY,DEFAULT_WORKSPACE_ID);
      // Historical data is never automatically imported to this new isolated workspace.
      localStorage.setItem('lobnan_local_new_database_consent','true');
      window.location.reload();
    } catch(err){setStatus(String((err as Error).message||err));setBusy(false);}
  }
  return <div dir="rtl" style={{minHeight:'100vh',display:'grid',placeItems:'center',background:'#f5f7fa',padding:20}}><section style={{maxWidth:540,width:'100%',padding:28,background:'#fff',borderRadius:16,boxShadow:'0 6px 22px #0001',fontFamily:'sans-serif'}}>
    <h1 style={{fontSize:23,fontWeight:700,marginBottom:8}}>ربط البرنامج بخادم PostgreSQL الخاص بالمطبعة</h1>
    <p style={{color:'#475569'}}>يجب أن يكون PostgreSQL على جهازك الرئيسي وأن يعمل خادم API ونفق HTTPS محمي للوصول إليه من أي مكان. لن تُستورد الحسابات والفواتير القديمة تلقائيًا.</p>
    <label style={{display:'block',marginTop:16}}>رابط HTTPS العام لخادم المزامنة المحمي</label>
    <input style={{width:'100%',padding:12,border:'1px solid #cbd5e1',borderRadius:8}} dir="ltr" value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://api.example.com"/>
    <label style={{display:'block',marginTop:16}}>رمز اتصال الأجهزة</label>
    <input style={{width:'100%',padding:12,border:'1px solid #cbd5e1',borderRadius:8}} dir="ltr" type="password" value={token} onChange={e=>setToken(e.target.value)}/>
    <button style={{width:'100%',marginTop:20,padding:12,border:0,borderRadius:9,background:'#0f766e',color:'white',fontWeight:700,cursor:'pointer'}} disabled={busy} onClick={()=>void save()}>اختبار الاتصال وربط الجهاز</button>
    <p role="status" style={{color:'#b45309',marginTop:12}}>{status}</p>
    <small>لا تُنشر قاعدة PostgreSQL مباشرة إلى الإنترنت. تُستخدم هذه النسخة للاختبار إلى حين اعتماد مصادقة خادمية منفصلة لكل موظف وتأمين النقل والنسخ الاحتياطية.</small>
  </section></div>;
}
