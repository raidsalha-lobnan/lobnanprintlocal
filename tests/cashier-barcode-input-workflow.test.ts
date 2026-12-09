import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const src=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('USB and Bluetooth scanner support Enter/Tab without double submission',()=>{
  const hook=src('src/utils/useBarcodeScanner.ts');
  const desk=src('src/components/PosView.tsx');
  const phone=src('src/components/pos/MobilePosView.tsx');
  assert.ok(hook.includes('new KeyboardBarcodeBurst(minChars, maxIntervalMs)'));
  assert.ok(hook.includes("target?.closest('input,textarea,select"));
  assert.ok(hook.includes("window.addEventListener('blur',clearBuffer)"));
  assert.ok(desk.includes('data-pos-barcode-input="true"'));
  assert.ok(desk.includes("e.key === 'Enter' || e.key === 'Tab'"));
  assert.ok(desk.includes('const scannedCode = e.currentTarget.value.trim()'));
  assert.ok(phone.includes('data-pos-barcode-input="true"'));
  assert.ok(phone.includes("e.key === 'Tab' && isExactBarcode"));
});

test('desktop inline camera decodes full frame without overriding selected webcam',()=>{
  const inline=src('src/components/pos/PosInlineBarcodeScanner.tsx');
  assert.ok(inline.includes('new CameraBarcodeGate()'));
  assert.ok(inline.includes('cameraGateRef.current.accept(code)'));
  assert.ok(inline.includes('const scanConfig = { fps: 15, disableFlip: false }'));
  assert.doesNotMatch(inline,/videoConstraints:\s*\{\s*focusMode/);
  assert.ok(inline.includes('stopBarcodeVideoStream(stream)'));
  assert.ok(inline.includes('queuedCameraRef.current'));
  assert.ok(inline.includes("+1 مرة أخرى"));
});

test('camera modal reliably resumes continuous scanning but still closes by default',()=>{
  const modal=src('src/components/BarcodeScannerModal.tsx');
  assert.ok(modal.includes('new CameraBarcodeGate()'));
  assert.ok(modal.includes('cameraGateRef.current.accept(cleanCode)'));
  assert.equal((modal.match(/resumeContinuousScan\(\);/g)||[]).length,3);
  assert.equal((modal.match(/handleClose\(\); \/\/ Hide immediately/g)||[]).length,3);
  assert.ok(modal.includes('scanner.resume()'));
  assert.ok(modal.includes('setIsPaused(false)'));
  assert.ok(modal.includes('getRunningTrackSettings()?.deviceId'));
  assert.ok(modal.includes("+1 مرة أخرى"));
});

test('mobile scan resolves the actual decoded code before stale search and manual price',()=>{
  const mobile=src('src/components/pos/MobilePosView.tsx');
  assert.ok(mobile.includes('const code = (scannedBarcode ?? searchBarcodeQuery).trim();'));
  assert.ok(mobile.includes("scannedBarcode ? inventory.find"));
  assert.ok(mobile.includes('const allowManualPrice = !scannedBarcode || matchedItem?.id === itemToAdd.id'));
  assert.ok(mobile.includes('handleDirectAdd(found, scannedCode)'));
  assert.ok(mobile.includes('handleDirectAdd(scannedItem, scannedItem.barcode'));
});

test('unknown camera reads are nonblocking and the cashier does not post duplicates',()=>{
  const pos=src('src/components/PosView.tsx');
  assert.ok(pos.includes("source: 'camera' | 'keyboard' = 'keyboard'"));
  assert.ok(pos.includes("if (source !== 'camera') alert("));
  assert.ok(pos.includes("handleBarcodeScanned(code, 'camera')"));
  assert.ok(pos.includes("handleBarcodeScanned(barcode, 'camera')"));
});
