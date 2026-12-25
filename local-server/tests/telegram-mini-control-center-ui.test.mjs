import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {telegramMainInlineMenu,telegramQuickInvoiceUrl,TELEGRAM_INVOICE_URL,TELEGRAM_VOUCHERS_URL,TELEGRAM_LAUNCHER_URL} from '../telegram-bot-menu.mjs';
const read=(file)=>readFileSync(new URL(file,import.meta.url),'utf8');
const js=read('../../public/telegram-pos.js');
const html=read('../../public/telegram-pos.html');
const server=read('../server.mjs');
const menu=read('../telegram-bot-menu.mjs');

test('one embedded Mini App houses the management, reports, alerts, invoice and voucher views',()=>{
 for(const part of ['launcherPanel','miniDashboardOverview','miniDashboardReports',
  'miniDashboardAlerts','miniDashboardNumbers','miniDashboardStock','miniDashboardPeriod',
  'miniHomeButton','voucherPanel','cashier'])
  assert.match(html,new RegExp('id="'+part+'"'));
 assert.match(html,/data-telegram-launcher="telegram-launcher-v2"/);
 // Main options now live in native Telegram chat; the Mini App remains
 // available only for entry forms or an explicitly opened management view.
 assert.match(menu,/chat_dashboard_today/);
 assert.match(menu,/web_app:\{url:TELEGRAM_INVOICE_URL\}/);
 assert.match(menu,/TELEGRAM_LAUNCHER_URL/);
});
test('home and report tabs remain in the original Telegram webview',()=>{
 assert.match(js,/miniOpenHub\(action==='main'\?'overview':action\)/);
 assert.match(js,/el\('miniHomeButton'\)\.onclick=miniGoHome/);
 assert.match(js,/telegram\?\.BackButton\?\.onClick\?\.\(miniGoHome\)/);
 assert.match(js,/if\(miniCurrentMode===action&&localSessionUsable\(\)\)/);
 assert.match(js,/if\(action==='voucher'&&miniCurrentMode==='invoice'&&state\.lines\.length&&!state\.saved\)/);
 assert.match(js,/Number\(el\('vAmount'\)\.value\)>0/);
 assert.match(js,/if\(action==='invoice'&&state\.saved\)el\('newButton'\)\.click\(\)/);
 const launch=js.slice(js.indexOf("let launchBusy=false;"));
 assert.ok(launch.length>200);
 assert.ok(!launch.includes('telegram?.close?.()'));
 assert.ok(!launch.includes('window.open('));
 assert.ok(!launch.includes('location.href='));
});
test('report summaries read only from authenticated PostgreSQL route and erase stale amounts on failure',()=>{
 assert.match(js,/api\('control-center',\{period:el\('miniDashboardPeriod'\)\.value\},12000\)/);
 assert.match(js,/for\(const id of \['miniDashboardNumbers','miniDashboardTopAlerts','miniDashboardSales',/);
 assert.match(js,/miniDashboardVerifiedAt'\)\.textContent=''/);
 assert.match(server,/if\(method==='control-center'\)/);
 assert.match(server,/telegramMiniPos\.session\(data\?\.initData\)/);
 assert.match(server,/getMiniControlCenter\(/);
});
test('no external browser navigation, no sensitive local finance cache, optional PDFs stay in chat',()=>{
 assert.ok(!html.includes('target="_blank"'));
 assert.match(html,/إرسال قائمة الكشوف التفصيلية إلى محادثتي دون إغلاق الشاشة/);
 assert.match(js,/api\('menu\/navigate',\{action:'reports'\}\)/);
 assert.match(js,/no cached totals/i);
 assert.match(html,/telegram-offline-entry-v2/);
});

test('native Telegram shortcuts open direct invoice or voucher forms without an intermediate Mini App hub',()=>{
 const menuButtons=telegramMainInlineMenu().inline_keyboard.flat();
 const invoice=menuButtons.find(b=>b.text.includes('فواتير'));
 const voucher=menuButtons.find(b=>b.text.includes('سند قبض'));
 assert.ok(invoice?.web_app?.url&&voucher?.web_app?.url);
 assert.equal(new URL(invoice.web_app.url).searchParams.get('mode'),'invoice');
 assert.equal(new URL(voucher.web_app.url).searchParams.get('mode'),'voucher');
 assert.equal(invoice.web_app.url,TELEGRAM_INVOICE_URL);
 assert.equal(voucher.web_app.url,TELEGRAM_VOUCHERS_URL);
 assert.equal(new URL(TELEGRAM_LAUNCHER_URL).searchParams.get('mode'),'menu');
 assert.equal(telegramQuickInvoiceUrl('/invoice'),TELEGRAM_INVOICE_URL);
 const quick=new URL(telegramQuickInvoiceUrl('فاتورة ورق A4'));
 assert.equal(quick.searchParams.get('mode'),'invoice');
 assert.equal(quick.searchParams.get('quick'),'فاتورة ورق A4');
 assert.match(js,/const launchMode=\['invoice','voucher','menu'\]\.includes\(requestedMode\)\?requestedMode:'invoice'/);
 assert.match(js,/if\(launchMode==='menu'\)\{miniOpenHub\('overview'\)/);
 assert.match(js,/else\{\s*msg\(launchMode==='voucher'\?/);
 assert.match(js,/void bootstrap\(\)\.then\(\(\)=>\{/);
 assert.match(js,/if\(voucherMode\)\{openVoucher\(result\)/);
 assert.match(js,/renderLines\(\);show\('cashier'\)/);
 assert.ok(!js.includes('window.open('));
});
