import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('backup page has one central backup panel and a real sync action', () => {
  const page = source('src/components/SettingsView.tsx');
  assert.equal(page.split('<GoogleDriveBackupSettings />').length - 1, 1);
  assert.match(page, /await forceSyncNow\(\)/);
  assert.match(page, /syncCoordinatorState\.pending/);
  assert.match(page, /syncCoordinatorState\.conflict/);
  assert.match(page, /syncCoordinatorState\.archived/);
});

test('backup page does not expose old restore, reset or duplicate JSON import', () => {
  const page = source('src/components/SettingsView.tsx');
  const backupSection = page.split('/* Backup operations are centrally managed;')[1]?.split('/* Tab 5: Database Zeroing')[0];
  assert.ok(backupSection);
  assert.doesNotMatch(backupSection, /resetAllData|importDataJSON|handleImportBackup|<input[^>]+type="file"|setActiveTab\('reset_db'\)/);
});

test('Drive backup controls use only authenticated central backup endpoints', () => {
  const component = source('src/components/settings/GoogleDriveBackupSettings.tsx');
  assert.match(component, /\/api\/v1\/drive\/status/);
  assert.match(component, /\/api\/v1\/backups\/run/);
  assert.match(component, /authHeaders\(base\)/);
  assert.match(component, /method: 'POST'/);
  assert.match(component, /response\.status !== 202 \|\| result\.accepted !== true/);
});

test('old browser token, fake scheduler and dangerous Drive deletion are absent from UI', () => {
  const component = source('src/components/settings/GoogleDriveBackupSettings.tsx');
  assert.doesNotMatch(component, /getCachedDriveToken|localStorage|handleToggleAutoBackup|handleConfirmRetentionPolicy|handleDeleteSingleFile|handleExecuteManualClean|cleanOldBackupsFromDrive|deleteSingleBackupFile|listDriveBackupFiles|importMasterDatabaseSnapshot|importDataJSON|resetAllData/);
});

test('JSON export checks success=false instead of falsely reporting backup completion', () => {
  const component = source('src/components/settings/GoogleDriveBackupSettings.tsx');
  assert.match(component, /const result = await exportDataJSON\(\)/);
  assert.match(component, /if \(!result\.success\) throw/);
  assert.match(component, /ليست نسخة PostgreSQL موثقة/);
});

test('backend requires admin for central backup requests and OAuth consent', () => {
  const backend = source('local-server/server.mjs');
  assert.match(backend, /url\.pathname==='\/api\/v1\/backups\/run'[\s\S]{0,190}access\?\.admin/);
  assert.match(backend, /url\.pathname==='\/api\/v1\/drive\/oauth\/send'[\s\S]{0,190}access\?\.admin/);
  assert.match(backend, /currentBackupScheduler\(\)\.runOnce\(\)/);
});

test('one account form uses authenticated Google OAuth; obsolete send-email flow is absent', () => {
  const component = source('src/components/settings/GoogleDriveBackupSettings.tsx');
  assert.doesNotMatch(component,
    /canOfferDriveEmailConsent|OAuthStatus|oauthStatus|driveEmail|sendConsentEmail|sendingConsent/);
  assert.doesNotMatch(component,
    /\/api\/v1\/drive\/oauth\/|إرسال رابط الموافقة|إعداد ربط Google Drive/);
  assert.match(component,/type="email"/);
  assert.match(component,/ربط الحساب والتحقق الفعلي/);
  assert.match(component,/body:JSON\.stringify\(\{email:ownerEmail\.trim\(\)\.toLowerCase\(\),/);
  assert.match(component,/confirmNewStorage:changingDriveAccount&&confirmNewStorage/);
  assert.match(component,/activeAccountEmail/);
  assert.equal(existsSync(new URL('../src/utils/driveConsentVisibility.ts', import.meta.url)), false);
});
