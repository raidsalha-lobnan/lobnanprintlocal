import type { BusinessSettings } from '../types';
import type { LocalView } from '../sync-next/types';

// One authoritative settings record for the entire connected workspace.
// Historical imports may use workspace-settings; reuse it when no global exists.
export const GLOBAL_SETTINGS_ID='global';
export const LEGACY_SETTINGS_ID='workspace-settings';

export function selectWorkspaceSettings<T extends Pick<LocalView,'id'|'value'>>(rows:readonly T[]):T|undefined {
  const current=rows.find(row=>row.id===GLOBAL_SETTINGS_ID && row.value);
  const legacy=rows.find(row=>row.id===LEGACY_SETTINGS_ID && row.value);
  return current||legacy;
}

const DEVICE_ONLY_FIELDS = new Set(['sqlServerConfig']);
const SAFE_SHARED_KEYS = new Set([
 'appTitle','businessName','businessNameEn','activityType','taxNumber','crNumber',
 'showTaxNumberInPrints','showCrNumberInPrints','phone','email','address','logoUrl',
 'reportHeaderHeightMm','reportHeaderGapMm','reportPaperOrientation','printMargins','reportPaperOrientationOverrides',
 'headerImageUrl','stampUrl','taxStampUrl','signatureUrl','addresses','phones','name','description',
 'invoiceFooter','currency','baseCurrencyCode','vatRate','invoiceFooterNote',
 'logoText','currencies','expenseItemTemplates','expenseCategoryRegistry','unitsOfMeasure','defaultPosLayout','defaultPosButtons',
 'defaultPosColumnWidths','userScreenConfigs','homeShortcuts','categories',
 'telegramConfig',
]);

const plain=(value:unknown):Record<string,unknown>=>
  value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};

export function sharedWorkspaceSettings(value:unknown,id=GLOBAL_SETTINGS_ID):Record<string,unknown> {
  const source=plain(value);
  const shared:Record<string,unknown>={id};
  for(const [key,val] of Object.entries(source)){
    if(SAFE_SHARED_KEYS.has(key) && !DEVICE_ONLY_FIELDS.has(key) && val!==undefined){
      shared[key]=val;
    }
  }
  return shared;
}

export function applyWorkspaceSettings(
  previous:BusinessSettings, raw:unknown,
):BusinessSettings {
  const shared=sharedWorkspaceSettings(raw);
  const {id: _id,...values}=shared;
  // An authoritative record without a print asset means no shared asset.
  // Do not keep a stale browser-only letterhead on one device: the provider
  // makes a recoverable local backup before applying the authoritative blank.
  const images = {
    headerImageUrl: typeof values.headerImageUrl === 'string' ? values.headerImageUrl : '',
    logoUrl: typeof values.logoUrl === 'string' ? values.logoUrl : '',
    stampUrl: typeof values.stampUrl === 'string' ? values.stampUrl : '',
    taxStampUrl: typeof values.taxStampUrl === 'string' ? values.taxStampUrl : '',
    signatureUrl: typeof values.signatureUrl === 'string' ? values.signatureUrl : '',
  };
  // Preserve device-local SQL connector data, but NEVER retain a prior
  // administrator's Telegram configuration when the server now returns a
  // non-admin, sanitized settings snapshot for another signed-in user.
  const merged={...previous,...values,...images} as BusinessSettings;
  // Absent shared layout fields mean the common defaults on every device.
  // Never resurrect obsolete per-device margins from a previous session.
  for(const key of ['reportHeaderHeightMm','reportHeaderGapMm','reportPaperOrientation','printMargins','reportPaperOrientationOverrides'] as const){
    if(!Object.prototype.hasOwnProperty.call(values,key))delete merged[key];
  }
  if(!Object.prototype.hasOwnProperty.call(values,'expenseCategoryRegistry'))delete merged.expenseCategoryRegistry;
  if(!Object.prototype.hasOwnProperty.call(values,'expenseItemTemplates'))delete merged.expenseItemTemplates;
  if(!Object.prototype.hasOwnProperty.call(values,'telegramConfig'))
    delete merged.telegramConfig;
  return merged;
}

export function mergeWorkspaceSettingsDraft(
  current:unknown,change:Partial<BusinessSettings>,
  id=GLOBAL_SETTINGS_ID,
):Record<string,unknown>{
  const old=sharedWorkspaceSettings(current,id);
  const patch=sharedWorkspaceSettings(change,id);
  // Preserve existing shared fields that are not included in a partial edit.
  return {...old,...patch,id};
}

export type WorkspacePublication =
  | {state:'unverified'|'pending'|'conflict'|'rejected'|'different'}
  | {state:'confirmed';version:number};

// The settings record has its own version and durable queue. An unrelated
// invoice, a successful network probe or an optimistic view cannot confirm it.
export function workspacePublication(
  rows:readonly Pick<LocalView,'id'|'value'|'version'>[],
  commands:readonly Pick<import('../sync-next/types').SyncCommand,'changes'|'status'>[],
  expected?:Partial<BusinessSettings>,
):WorkspacePublication {
  const edits=commands.filter(cmd=>cmd.changes.some(change=>change.entity==='settings'&&
    (change.id===GLOBAL_SETTINGS_ID||change.id===LEGACY_SETTINGS_ID)));
  for(const state of ['rejected','conflict','pending'] as const){
    if(edits.some(cmd=>cmd.status===state))return {state};
  }
  const row=selectWorkspaceSettings(rows);
  if(!row?.value||!Number.isSafeInteger(row.version)||row.version<1)return {state:'unverified'};
  for(const [key,value] of Object.entries(expected||{})){
    // This deprecated private field is not projected to staff.
    if(value===undefined||key==='reportPaperOrientationOverrides')continue;
    if(!sameSetting(row.value[key],value))return {state:'different'};
  }
  return {state:'confirmed',version:row.version};
}

function sameSetting(a:unknown,b:unknown):boolean{
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.prototype.hasOwnProperty.call(b,k)&&
    sameSetting((a as Record<string,unknown>)[k],(b as Record<string,unknown>)[k]));
}
