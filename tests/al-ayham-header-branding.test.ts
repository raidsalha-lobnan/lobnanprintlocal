import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('AL-AYHAM uploaded mark is installed as a small, same-origin vector brand asset',()=>{
  const mark=source('public/branding/al-ayham-mark.svg');
  assert.match(mark,/<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 677 396"/);
  assert.match(mark,/fill="#EAF2FA"/);
  assert.match(mark,/fill="#A8B6C8"/);
  assert.match(mark,/fill="#D9AE50"/);
  assert.equal((mark.match(/<path /g)||[]).length,3);
  assert.doesNotMatch(mark,/<script|<foreignObject|(?:href|xlink:href)=['\"]https?:/);
  const icon=source('public/icon.svg');
  assert.match(icon,/الأيهم/);
  assert.match(icon,/fill="#092844"/);
  assert.equal((icon.match(/<path /g)||[]).length,3);
});

test('shared desktop and browser header has the supplied identity and two dark navy bars',()=>{
  const navbar=source('src/components/Navbar.tsx');
  const login=source('src/components/DesktopWindowControls.tsx');
  const index=source('index.html');
  assert.match(navbar,/data-testid="al-ayham-header-brand"/);
  assert.match(navbar,/src=\{\`\$\{import\.meta\.env\.BASE_URL\}branding\/al-ayham-mark\.svg\`\}/);
  assert.match(navbar,/>الأيهم<\/span>/);
  assert.match(navbar,/>AL-AYHAM<\/span>/);
  assert.match(navbar,/bg-gradient-to-l from-\[#071f3b\] via-\[#0a3258\] to-\[#0d355b\]/);
  assert.match(navbar,/hidden md:flex min-h-\[31px\] bg-gradient-to-l/);
  assert.match(navbar,/pr-\[120px\]/);
  assert.doesNotMatch(navbar,/src="\/branding\/al-ayham-mark.svg"/);
  assert.match(navbar,/md:h-\[90px\] md:w-\[112px\]/);
  assert.match(navbar,/className="ayham-brand-lockup absolute/);
  assert.doesNotMatch(navbar,/ayham-brand-lockup[^\n]+overflow-hidden/);
  const css=source('src/index.css');
  assert.match(css,/\.ayham-brand-lockup__arabic\s*\{/);
  assert.match(css,/\.ayham-brand-lockup__english\s*\{/);
  assert.match(css,/font-size: 14px !important;/);
  assert.match(css,/font-size: 11px !important;/);
  assert.match(css,/line-height: 15px !important;/);
  assert.match(css,/line-height: 13px !important;/);

  assert.match(navbar,/ayham-brand-lockup__mark/);
  assert.match(navbar,/md:py-\[4px\]/);
  assert.match(navbar,/md:pr-\[120px\] py-1/);
  assert.match(navbar,/ayham-brand-lockup__arabic/);
  assert.match(navbar,/ayham-brand-lockup__english/);
  assert.doesNotMatch(navbar,/>\s*P\s*<\/div>/);
  assert.match(login,/src=\{\`\$\{import\.meta\.env\.BASE_URL\}branding\/al-ayham-mark\.svg\`\}/);
  assert.match(index,/name="theme-color" content="#092844"/);
  assert.match(index,/href="%BASE_URL%icon.svg\?v=al-ayham-1"/);
});

test('branding must not replace menu routes, official vouchers or accounting operations',()=>{
  const navbar=source('src/components/Navbar.tsx');
  assert.match(navbar,/visibleMenuSections\.map\(\(section\) =>/);
  assert.match(navbar,/toggleDropdown\(section\.id\)/);
  assert.match(navbar,/handleSelectSubItem\(subItem\.id\)/);
  assert.match(navbar,/setActiveTab\('pos'\)/);
  assert.match(navbar,/openOfficialVoucherOverlay\('receipt'\)/);
  assert.match(navbar,/openOfficialVoucherOverlay\('payment'\)/);
  assert.match(navbar,/<DesktopWindowControls \/>/);
  assert.match(navbar,/<DesktopUpdateStatus \/>/);
  const logoButton=navbar.slice(navbar.indexOf('data-testid="al-ayham-header-brand"')-600,
    navbar.indexOf('data-testid="al-ayham-header-brand"')+650);
  assert.match(logoButton,/setActiveTab\('home'\)/);
  assert.match(logoButton,/setIsMobileNavOpen\(true\)/);
  assert.doesNotMatch(logoButton,/fetch\(|saveInvoice|resetAllData|localStorage/);
});

test('legacy print defaults resolve to AL-AYHAM without renaming a custom business',async()=>{
  const {printLogoText}=await import('../src/utils/printLogoText');
  for(const name of [undefined,'','  ','Al-Noor','AL NOOR','alnoor','النور','Al-Ayham']){
    assert.equal(printLogoText(name),'AL-AYHAM');
  }
  for(const name of ['مطبعة ومكتبة لبنان','مكتبة النور التجارية','Al-Noor Trading']){
    assert.equal(printLogoText(name),name);
  }
  assert.match(source('src/components/common/PrintHeader.tsx'),/printLogoText\(settings.logoText\)/);
});

test('web shortcuts, print order tickets and SQL backups use the same product name',()=>{
  assert.match(source('index.html'),/apple-mobile-web-app-title" content="AL-AYHAM"/);
  assert.match(source('vite.config.ts'),/short_name: 'AL-AYHAM'/);
  assert.match(source('src/components/NewPrintOrderView.tsx'),/>AL-AYHAM<\/h2>/);
  assert.match(source('src/context/AccountingContext.tsx'),/AL-AYHAM_backup_/);
  assert.match(source('src/utils/sqlExporter.ts'),/\(AL-AYHAM\)/);
});
