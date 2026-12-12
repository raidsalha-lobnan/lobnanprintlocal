import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL('../src/components/'+path,import.meta.url),'utf8');
const help=read('HeaderHelpMenu.tsx');
const navbar=read('Navbar.tsx');
const pwa=read('PWAInstallButton.tsx');
const desktop=read('DesktopDownloadButton.tsx');

test('Help is a classic second-row menu beside Settings, with only a compact mobile titlebar fallback',()=>{
 const title=navbar.split('Left (in RTL): Classic Windows Window Controls')[1]
  ?.split('Back Button')[0]||'';
 const nav=navbar.slice(navbar.indexOf('      <nav\\n'),navbar.indexOf('      </nav>')+12);
 assert.match(title,/<div className="md:hidden"><HeaderHelpMenu \/><\/div>/);
 assert.doesNotMatch(title,/<DesktopDownloadButton|<PWAInstallButton|WEB_DISPLAY_SCALES|openDisplaySettings/);
 assert.match(title,/<DesktopStorageStatus \/>/);
 assert.match(title,/<DesktopUpdateStatus \/>/);
 assert.match(nav,/hidden md:flex min-h-\[31px\]/);
 assert.match(nav,/visibleMenuSections\.map\(\(section\) =>/);
 assert.match(nav,/<HeaderHelpMenu\s+placement="menu-bar"/);
 assert.match(nav,/expanded=\{openDropdownId==='help_menu'\}/);
 assert.match(nav,/onToggle=\{\(\)=>toggleDropdown\('help_menu'\)\}/);
 assert.ok(nav.indexOf('visibleMenuSections.map')<nav.indexOf('placement="menu-bar"'),
   'Help must follow Settings and other main menu buttons in one row');
 assert.match(help,/placement==='menu-bar'/);
 assert.match(help,/px-2 py-1 rounded-xs text-\[12px\]/);
 assert.match(help,/aria-label="مساعدة"/);
 assert.match(help,/data-testid="header-help-panel"/);
 assert.match(help,/title="مساعدة — إعدادات العرض وتثبيت البرنامج"/);
});

test('Help controls retain web zoom and native Windows display-settings paths',()=>{
 assert.match(help,/readWebDisplayScale/);
 assert.match(help,/WEB_DISPLAY_SCALES\.map\(percent=><option/);
 assert.match(help,/value=\{webDisplayScale\}/);
 assert.match(help,/setWebDisplayScale\(percent\)/);
 assert.match(help,/setWebDisplayScaleState\(percent\)/);
 assert.match(help,/electronAPI\?\.openDisplaySettings/);
 assert.match(help,/await electronAPI\.openDisplaySettings\(\)/);
 assert.match(help,/!\s*native&&\(/);
 assert.match(help,/<DesktopDownloadButton layout="help-menu"\/>/);
 assert.match(help,/<PWAInstallButton layout="help-menu"\/>/);
 assert.doesNotMatch(help,/onClick=\{.*window\.location\.reload/);
});

test('PWA listener and release validation stay mounted when Help is closed',()=>{
 assert.match(help,/className=\{\`.*open\?'block':'hidden'/s);
 assert.match(help,/Keep children mounted even when closed/);
 assert.doesNotMatch(help,/open&&\(<PWAInstallButton/);
 assert.match(pwa,/window\.addEventListener\('beforeinstallprompt',onPrompt\)/);
 assert.match(pwa,/layout==='help-menu'/);
 assert.match(pwa,/if\(!prompt\)\{setShowGuide\(true\);return;\}/);
 assert.match(desktop,/layout==='help-menu'/);
 assert.match(desktop,/validOfficialInstaller\(release\)/);
 assert.match(desktop,/VERIFIED_FALLBACK_WINDOWS_INSTALLER/);
 assert.match(desktop,/target="_blank" rel="noopener noreferrer"/);
});

test('Help menu works with mouse and keyboard and has responsive accessible bounds',()=>{
 assert.match(help,/aria-expanded=\{open\}/);
 assert.match(help,/aria-controls=\{panelId\}/);
 assert.match(help,/aria-hidden=\{!open\}/);
 assert.match(help,/document\.addEventListener\('pointerdown',outside\)/);
 assert.match(help,/document\.addEventListener\('keydown',escape\)/);
 assert.match(help,/event\.key==='Escape'/);
 assert.match(help,/buttonRef\.current\?\.focus\(\)/);
 assert.match(help,/max-w-\[calc\(100vw-1rem\)\]/);
 assert.match(help,/absolute left-0 top-full/);
 assert.match(help,/role="region" aria-label="قائمة مساعدة - إعدادات العرض والتثبيت"/);
});
