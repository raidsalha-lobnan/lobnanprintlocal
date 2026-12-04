import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('manager Google Drive account is not prefilled with the publisher account', () => {
  const page = source('src/components/settings/GoogleDriveBackupSettings.tsx');
  assert.doesNotMatch(page, /lobnanprint@gmail\.com/i);
  assert.match(page, /setOwnerEmail\(old=>old\|\|status\.activeAccountEmail\|\|''\)/);
  assert.match(page, /body:JSON\.stringify\(\{email:ownerEmail\.trim\(\)\.toLowerCase\(\)\}\)/);
  assert.match(page, /\/api\/v1\/drive\/owner\/start/);
  assert.match(page, /window\.location\.assign\(url\.href\)/);
});

test('central consent is administrator-only and belongs to the selected account', () => {
  const server = source('local-server/server.mjs');
  const oauth = source('local-server/rclone-owner-web-oauth.mjs');
  assert.match(server, /url\.pathname==='\/api\/v1\/drive\/owner\/start'[\s\S]{0,190}access\?\.admin/);
  assert.match(oauth, /requestedEmail=canonicalEmail\(email\|\|this\.env\.GOOGLE_DRIVE_OWNER_EMAIL\)/);
  assert.match(oauth, /canonicalEmail\(identity\.email\)!==entry\.email/);
  assert.match(oauth, /code_challenge_method:'S256'/);
  assert.match(oauth, /await this\.verifyCandidate\(temp,/);
  assert.match(oauth, /fileScoped:entry\.scopeMode==='drive\.file'/);
});

test('customer is not instructed to manage Google Cloud or visit the server computer', () => {
  const page = source('src/components/settings/GoogleDriveBackupSettings.tsx');
  assert.match(page, /ناشر البرنامج/);
  assert.doesNotMatch(page, /فتح برنامج Windows على جهاز الخادم/);
});

test('callback returns to the verified application origin instead of a hardcoded shop', () => {
  const server = source('local-server/server.mjs');
  assert.match(server, /returnOrigin:cors\|\|null/);
  assert.match(server, /driveConsentReturnUrl/);
  assert.doesNotMatch(server, /location:'https:\/\/lobnanprintlocal\.vercel\.app/);
});

test('web consent stays enabled while a Windows-only owner authorization task is running', () => {
  const page = source('src/components/settings/GoogleDriveBackupSettings.tsx');
  assert.match(page, /\(ownerDrive\?\.running\|\|!ownerDrive\?\.available\)/);
  assert.match(page, /!\(webOwner\?\.ownerOAuthReady&&webOwner\.backend==='encrypted-rclone'\)/);
  assert.doesNotMatch(page, /disabled=\{startingWebOwner\|\|launchingOwner\|\|ownerDrive\?\.running/);
  assert.match(page, /webOwner\?\.ownerOAuthReady&&webOwner\.backend==='encrypted-rclone'[\s\S]{0,100}\?startWebOwnerConsent\(\):startOwnerConsent\(\)/);
});
