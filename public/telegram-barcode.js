/* Continuous, locally decoded barcode scanning. No camera frames are uploaded. */
(function(root){
 'use strict';
 const clean=v=>String(v??'').trim().toLowerCase();
 function exactMatches(items,value){
  const code=clean(value);if(!code)return [];
  return [...new Map(items.filter(i=>[i.code,i.barcode].some(v=>clean(v)===code)).map(i=>[i.id,i])).values()];
 }
 function createScanGate(gap=1400){
  const seen=new Map();
  return (value,now=Date.now())=>{
   const code=clean(value);if(!code||code.length>160)return false;
   const last=seen.get(code);seen.set(code,now);
   for(const [k,t] of seen)if(now-t>gap*4)seen.delete(k);
   return last===undefined||now-last>=gap;
  };
 }
 function createCamera({readerId,onCode,onStatus,onClosed}){
  let scanner=null,desired=false,starting=false,stopping=false,epoch=0;
  let busy=false,gate=createScanGate();
  async function dispose(instance){
   if(!instance)return;
   try{if(instance.isScanning)await instance.stop();}catch{}
   try{await instance.clear();}catch{}
   // Also release any remaining media tracks if a browser stop failed.
   const reader=root.document?.getElementById(readerId);
   for(const video of reader?.querySelectorAll('video')||[])for(const track of video.srcObject?.getTracks?.()||[])track.stop();
  }
  async function stop(){
   desired=false;epoch++;onClosed();
   if(starting||stopping)return;
   const old=scanner;scanner=null;stopping=true;
   try{await dispose(old);}finally{stopping=false;}
  }
  async function start(){
   if(starting||stopping||desired)return;
   desired=true;starting=true;gate=createScanGate();const session=++epoch;
   let instance;
   try{
    if(!root.navigator?.mediaDevices?.getUserMedia||typeof root.Html5Qrcode!=='function')throw Error('CAMERA_UNAVAILABLE');
    const f=root.Html5QrcodeSupportedFormats;
    instance=new root.Html5Qrcode(readerId,{formatsToSupport:[f.CODE_128,f.CODE_39,f.CODE_93,f.EAN_13,f.EAN_8,f.UPC_A,f.UPC_E,f.ITF,f.CODABAR,f.QR_CODE,f.DATA_MATRIX],verbose:false});
    scanner=instance;
    const decoded=async value=>{
     if(!desired||epoch!==session)return;
     const fresh=gate(value);if(busy||!fresh)return;
     busy=true;
     try{await onCode(String(value).trim(),()=>desired&&epoch===session);}
     catch{if(desired&&epoch===session)onStatus('تعذر مطابقة الباركود؛ أعد المحاولة.','error');}
     finally{busy=false;}
    };
    await instance.start({facingMode:{ideal:'environment'}},{fps:12,disableFlip:false},decoded,()=>{});
    if(desired&&epoch===session)onStatus('وجّه الكاميرا للباركود، ثم أبعده واقرأ التالي.','');
   }catch(error){
    if(desired&&epoch===session){
     desired=false;
     onStatus(/permission|notallowed|denied/i.test(String(error))?'اسمح لكاشير تلغرام باستخدام الكاميرا من إعدادات الهاتف.':'تعذر تشغيل الكاميرا. يمكنك كتابة كود الصنف مباشرة.','error');
    }
   }finally{
    if(!desired||epoch!==session){scanner=null;await dispose(instance);if(epoch!==session)onClosed();}
    starting=false;
   }
  }
  return {start,stop,active:()=>desired||starting||stopping};
 }
 const api={exactMatches,createScanGate,createCamera};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.TelegramBarcode=api;
})(typeof window!=='undefined'?window:globalThis);
