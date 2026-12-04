import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canOfferDriveEmailConsent } from '../src/utils/driveConsentVisibility';

const google = { backend: 'google-oauth' };
const ready = { connected: false, oauthReady: true, mailReady: true };

test('email consent is absent until both server OAuth and mail are ready', () => {
  assert.equal(canOfferDriveEmailConsent(null, null), false);
  assert.equal(canOfferDriveEmailConsent(google, null), false);
  assert.equal(canOfferDriveEmailConsent(google, { ...ready, oauthReady: false }), false);
  assert.equal(canOfferDriveEmailConsent(google, { ...ready, mailReady: false }), false);
  assert.equal(canOfferDriveEmailConsent(google, { ...ready, connected: true }), false);
  assert.equal(canOfferDriveEmailConsent({ backend: 'encrypted-rclone' }, ready), false);
  assert.equal(canOfferDriveEmailConsent(google, ready), true);
});

test('email input is inside readiness-gated setup panel, not a permanently disabled form', () => {
  const page = readFileSync(new URL('../src/components/settings/GoogleDriveBackupSettings.tsx', import.meta.url), 'utf8');
  const start = page.indexOf('{canOfferDriveEmailConsent(serverStatus, oauthStatus) && (');
  const end = page.indexOf('      {notice && (', start);
  const details = page.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.match(details, /<details/);
  assert.match(details, /<input type="email"/);
  assert.match(details, /sendConsentEmail/);
  assert.match(details, /<\/details>/);
  assert.doesNotMatch(details, /إعداد OAuth أو خدمة البريد غير مكتمل/);
});

test('backup screen does not show unrelated facility settings banner', () => {
  const settings = readFileSync(new URL('../src/components/SettingsView.tsx', import.meta.url), 'utf8');
  assert.match(settings, /activeTab !== 'general' && activeTab !== 'backup'/);
  assert.match(settings, /<GoogleDriveBackupSettings \/>/);
});
