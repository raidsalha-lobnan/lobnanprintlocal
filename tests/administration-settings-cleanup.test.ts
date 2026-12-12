import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
const src=(relative:string)=>readFileSync(new URL('../src/'+relative,import.meta.url),'utf8');
const present=(relative:string)=>existsSync(new URL('../src/'+relative,import.meta.url));

test('administration has no obsolete snapshot, SQL dialect or zeroing screen controls',()=>{
  const nav=src('components/Navbar.tsx');
  const mobile=src('components/MobileNavigationModal.tsx');
  const settings=src('components/SettingsView.tsx');
  const sql=src('components/settings/OfflineSqlSettings.tsx');
  for(const s of [nav,mobile]) {
    assert.doesNotMatch(s,/action_import_master_snapshot|action_local_database/);
    assert.match(s,/id: 'users_permissions'/);
    assert.match(s,/id: 'branches'/);
    assert.match(s,/id: 'settings_backup'/);
  }
  assert.doesNotMatch(settings,/DatabaseZeroingSettings|reset_db|activeTab === 'units'/);
  assert.doesNotMatch(sql,/master_server_host_url|\/api\/sync\/status|syncToServer\(|generateSqlBackup|dbType|downloadSqlBackup|MySQL|SQLite|LocalStorage/);
  const health=src('services/syncHealthCheck.ts');
  assert.match(sql,/checkSyncHealth\(\)/);
  assert.match(health,/baseUrl\+'\/api\/v1\/health'/);
  assert.match(health,/reply\.workspace!=='lobnan_main'/);
  assert.match(health,/reply\.database==='connected'/);
  assert.match(sql,/await forceSyncNow\(\)/);
  assert.match(sql,/openConflictModal/);
  assert.equal(present('components/LocalDatabaseModal.tsx'),false);
  assert.equal(present('components/settings/DatabaseZeroingSettings.tsx'),false);
  assert.equal(present('components/ApiRequestLogsModal.tsx'),false);
});

test('Telegram pairing persists but needless manual Chat ID, setup guide and exposed token are gone',()=>{
  const s=src('components/settings/TelegramSettings.tsx');
  assert.match(s,/\/api\/v1\/telegram\/mini\/pair\/start/);
  assert.match(s,/authHeaders\(api, getCurrentSessionToken\(\)\)/);
  assert.match(s,/hasPermission\('view'\) && hasPermission\('view_pos'\) && hasPermission\('add'\)/);
  assert.match(s,/type="password" value=\{botToken\}/);
  assert.match(s,/defaultChatId: settings\.telegramConfig\?\.defaultChatId/);
  assert.match(s,/updateSettings\(/);
  assert.doesNotMatch(s,/type="text"[\s\S]{0,60}botToken|<input[\s\S]{0,50}value=\{defaultChatId\}|خطوات الحصول على التوكن|@BotFather/);
});

test('local document movements do not fabricate dates, times, users or immutable audit evidence',()=>{
  const s=src('components/AuditLogView.tsx');
  assert.match(s,/حركات المستندات المسجلة/);
  assert.match(s,/ليس سجلاً خادمياً غير قابل للتعديل/);
  assert.doesNotMatch(s,/2026-09-01|سجل العمليات والرقابة الداخلية \(Audit Trail\)|توثيق لحظي وتاريخي شامل|تقرير طلبات API \(خطأ 405\)/);
  assert.match(s,/userRole: '—'/);
  assert.match(s,/time: '—'/);
  assert.match(s,/const csvCell =/);
  assert.match(s,/r\.map\(csvCell\)/);
});

test('currency screen preserves source currencies and never invents update timestamps',()=>{
  const s=src('components/settings/CurrencySettings.tsx');
  assert.match(s,/تحتفظ الحركة بعملتها الأصلية/);
  assert.doesNotMatch(s,/curr\.updatedAt \|\| 'اليوم'/);
  assert.match(s,/curr\.updatedAt \|\| 'غير مسجل'/);
});

test('dangerous zeroing is not exposed as a daily settings action',()=>{
  const settings=src('components/SettingsView.tsx');
  assert.doesNotMatch(settings,/DatabaseZeroingSettings/);
  assert.equal(present('components/settings/DatabaseZeroingSettings.tsx'),false);
  assert.match(settings,/id:'backup'/);
  assert.match(settings,/id:'sql'/);
});
