/** Presentation only: one native titlebar control is either the installed
 * version, update progress, or the action to apply a verified release.
 * No UI state here installs a build or changes accounting data.
 */
export type NativeUpdatePhase='idle'|'checking'|'downloading'|'ready'|'current'|
  'error'|'install-error'|'disabled';

export type NativeVersionDisplayInput={
  phase:NativeUpdatePhase;
  currentVersion?:string|null;
  version?:string|null;
  percent?:number|null;
  downloadStage?:'preparing'|'connecting'|'waiting-data'|'transferring'|'verifying'|null;
  restartPending?:boolean;
};

export type NativeVersionVisual='version'|'checking'|'progress'|'update'|'error';
export function nativeVersionDisplay(input:NativeVersionDisplayInput):{
 label:string; visual:NativeVersionVisual; disabled:boolean;
 action:'check'|'restart'|'none';
}{
 const installed=input.currentVersion?'v'+input.currentVersion:'v—';
 if(input.restartPending)return{
  label:'جارٍ تجهيز التثبيت…',visual:'progress',disabled:true,action:'none'};
 if(input.phase==='ready')return{
  label:'تحديث إلى '+(input.version?'v'+input.version:'الإصدار الجديد'),
  visual:'update',disabled:false,action:'restart'};
 if(input.phase==='install-error')return{
  label:'استكمال التحديث',visual:'update',disabled:false,action:'restart'};
 if(input.phase==='downloading'){
  const pct=Number.isFinite(input.percent)
   ?' '+Math.max(0,Math.min(100,Math.round(Number(input.percent))))+'%':'';
  const stage=input.downloadStage==='verifying'?'التحقق من التحديث':
   input.downloadStage==='preparing'?'تجهيز التحديث':
   input.downloadStage==='connecting'?'الاتصال بالتحديث':
   input.downloadStage==='waiting-data'?'انتظار التنزيل':'تنزيل التحديث'+pct;
  return{label:stage,visual:'progress',disabled:true,action:'none'};
 }
 if(input.phase==='checking')return{label:installed,visual:'checking',disabled:true,action:'none'};
 if(input.phase==='error')return{label:installed,visual:'error',disabled:false,action:'check'};
 // The current and initially idle states intentionally have identical UI:
 // neither displays a second "تم تثبيت التحديث" success button.
 return{label:installed,visual:'version',disabled:false,
  action:input.phase==='disabled'?'none':'check'};
}
