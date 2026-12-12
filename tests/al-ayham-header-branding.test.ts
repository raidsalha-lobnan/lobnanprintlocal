import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('Al-Ayham uploaded mark is installed as a small, same-origin vector brand asset',()=>{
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
  assert.match(navbar,/>Al-Ayham<\/span>/);
  assert.match(navbar,/bg-gradient-to-l from-\[#071f3b\] via-\[#0a3258\] to-\[#0d355b\]/);
  assert.match(navbar,/hidden md:flex min-h-\[31px\] bg-gradient-to-l/);
  assert.match(navbar,/pr-\[100px\]/);
  assert.doesNotMatch(navbar,/src="\/branding\/al-ayham-mark.svg"/);
  assert.match(navbar,/md:h-\[74px\] md:w-\[94px\]/);
  assert.match(navbar,/md:h-\[39px\] md:w-\[84px\]/);
  assert.match(navbar,/md:py-\[3px\]/);
  assert.match(navbar,/md:pr-\[100px\] py-1/);
  assert.match(navbar,/shrink-0 whitespace-nowrap text-\[12px\] leading-\[14px\]/);
  assert.match(navbar,/shrink-0 whitespace-nowrap text-\[9px\] leading-\[11px\]/);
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
