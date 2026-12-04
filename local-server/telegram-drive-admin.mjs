import {resolveAccess} from './access-policy.mjs';

// Never treat a Telegram chat ID or bot subscriber as administrator identity.
// Only an active, linked program user with server-resolved admin access may
// inspect Drive status; no Google authorization URL or token is sent to chat.
export async function telegramDriveAdminIdentity(pool,workspace,telegramUserId,adminUserId){
  if(!/^\d{1,20}$/.test(String(telegramUserId||'')))return null;
  const link=await pool.query(
    'SELECT app_user_id FROM sync_telegram_pos_links WHERE workspace=$1 AND telegram_user_id=$2',
    [workspace,String(telegramUserId)]);
  if(link.rows.length!==1)return null;
  const result=await pool.query(
    "SELECT p.value AS profile FROM sync_auth_users a JOIN sync_records p ON "+
    "p.workspace=a.workspace AND p.entity='users' AND p.record_id=a.user_id "+
    "WHERE a.workspace=$1 AND a.user_id=$2 AND a.status='active'",
    [workspace,link.rows[0].app_user_id]);
  if(result.rows.length!==1)return null;
  const profile=result.rows[0].profile;
  const access=await resolveAccess(pool,workspace,profile,adminUserId);
  if(!access?.admin)return null;
  return profile;
}

export function telegramDriveStatusMessage(status){
  const connected=status?.remoteAccessible===true;
  const ready=status?.ownerOAuthReady===true;
  const backend=status?.backend==='encrypted-rclone';
  return [
    'حالة تخزين مطبعة لبنان:',
    '• مساحة المرفقات والنسخ المشفّرة: '+(backend?'معتمدة':'غير متاحة'),
    '• الوصول الحالي إلى Google Drive: '+(connected?'متحقق منه':'غير متحقق منه'),
    '• إعادة التفويض من المتصفح: '+(ready?'جاهزة لمسؤول النظام':'تحتاج إعداد OAuth للويب على الخادم'),
    '• آخر رفع نسخة PostgreSQL: '+(status?.backupRemoteVerified===true?'متحقق منه':'لم يتأكد'),
    'تتم موافقة Google من صفحة إعدادات الإدارة؛ لا ترسل كلمة مرور أو رمزاً إلى البوت.'
  ].join('\n');
}
