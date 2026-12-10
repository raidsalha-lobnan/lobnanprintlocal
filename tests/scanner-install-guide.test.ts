import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scannerInstallPlatform,scannerInstallUrl,scannerAlreadyInstalled}
  from '../src/remoteBarcode/installGuide';

const source=(name:string)=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('scanner installation guidance covers Android, iPhone, iPad and desktop browsers',()=>{
  assert.equal(scannerInstallPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 8) Chrome/131'),'android');
  assert.equal(scannerInstallPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_3) AppleWebKit'),'ios');
  assert.equal(scannerInstallPlatform('Mozilla/5.0 (iPad; CPU OS 18_2) AppleWebKit'),'ios');
  assert.equal(scannerInstallPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605',5),'ios');
  assert.equal(scannerInstallPlatform('Mozilla/5.0 (Windows NT 10.0) Chrome/130'),'other');
});

test('install link is scanner-only, HTTPS-only and never carries QR pairing credentials',()=>{
  assert.equal(scannerInstallUrl('https://lobnanprintlocal.vercel.app'),
    'https://lobnanprintlocal.vercel.app/barcode-remote.html');
  assert.equal(scannerInstallUrl('https://future-scanner.example.org'),
    'https://future-scanner.example.org/barcode-remote.html');
  assert.equal(scannerInstallUrl('http://insecure.example.com'),'');
  assert.equal(scannerInstallUrl('https://example.com/#pair=secret'),'');
  assert.equal(scannerInstallUrl('https://example.com/barcode-remote.html'),'');
  assert.equal(scannerInstallUrl('https://username:password@example.com'),'');
});

test('installed scanner is identified through iOS standalone and display mode',()=>{
  assert.equal(scannerAlreadyInstalled(true,false),true);
  assert.equal(scannerAlreadyInstalled(false,true),true);
  assert.equal(scannerAlreadyInstalled(false,false),false);
});

test('install button has a visible manual fallback and keeps the original PWA manifest',()=>{
  const app=source('src/remoteBarcode/main.tsx');
  assert.match(app,/onClick=\{\(\)=>void installApp\(\)\}/);
  assert.match(app,/setInstallHelpOpen\(true\)/);
  assert.match(app,/remote-install-overlay/);
  assert.match(app,/aria-modal="true"/);
  assert.match(app,/installPlatform==='ios'/);
  assert.match(app,/installPlatform==='android'/);
  assert.match(app,/إضافة إلى الشاشة الرئيسية/);
  assert.match(app,/navigator\.clipboard\.writeText\(installLink\)/);
  assert.doesNotMatch(app,/navigator\.clipboard\.writeText\(location\.href\)/);
  const html=source('barcode-remote.html');
  assert.match(html,/href="\/scanner.webmanifest"/);
  const manifest=JSON.parse(source('public/scanner.webmanifest'));
  assert.equal(manifest.id,'/barcode-remote.html');
  assert.equal(manifest.start_url,'/barcode-remote.html');
  assert.equal(manifest.display,'standalone');
});

test('Android download button uses a direct standalone APK anchor, not an API fetch or instructions',()=>{
  const app=source('src/remoteBarcode/main.tsx');
  assert.match(app,/androidTestApkUrl=installPlatform==='android'/);
  assert.match(app,/className="remote-apk-download" href=\{androidTestApkUrl\}/);
  const version=source('android-scanner/app/build.gradle').match(/versionName '([^']+)'/)?.[1];
  assert.ok(version);
  const route='/downloads/ayham-scanner.apk';
  assert.ok(app.includes(`ANDROID_TEST_APK_URL='${route}'`));
  const config=JSON.parse(source('vercel.json'));
  const redirect=config.redirects.find((entry:{source:string})=>entry.source===route);
  assert.equal(redirect?.permanent,false);
  const target=new URL(redirect.destination);
  assert.equal(target.origin,'https://raw.githubusercontent.com');
  assert.ok(target.pathname.startsWith('/raidsalha-lobnan/lobnanprintlocal/'));
  assert.ok(target.pathname.endsWith(`/Ayham-Scanner-${version}-standalone.apk`));
  assert.doesNotMatch(app,/ANDROID_TEST_RELEASE_API/);
  assert.doesNotMatch(app,/window\.location\.assign\(androidTestApkUrl\)/);
  assert.ok(app.includes(`نسخة اختبار ${version}`));
  assert.match(app,/LobnanScannerAndroid\//);
});
