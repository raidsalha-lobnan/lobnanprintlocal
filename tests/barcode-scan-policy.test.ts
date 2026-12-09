import test from 'node:test';
import assert from 'node:assert/strict';
import {CameraBarcodeGate,KeyboardBarcodeBurst} from '../src/utils/barcodeScanPolicy';

test('HID barcode gun recognises rapid suffix Enter and Bluetooth suffix Tab',()=>{
  const s=new KeyboardBarcodeBurst(3,125);
  for(const [i,k] of [...'001234567890'].entries())assert.equal(s.feed(k,i*22),null);
  assert.equal(s.feed('Enter',270),'001234567890');
  for(const [i,k] of [...'ABC-45'].entries())assert.equal(s.feed(k,1000+i*45),null);
  assert.equal(s.feed('Tab',1300),'ABC-45');
});

test('slow manual typing, delayed Enter and short code never become a scan',()=>{
  const s=new KeyboardBarcodeBurst(3,125);
  s.feed('A',0);s.feed('B',300);s.feed('C',600);
  assert.equal(s.feed('Enter',650),null);
  s.feed('A',1000);s.feed('B',1010);
  assert.equal(s.feed('Enter',1030),null);
  s.feed('A',1100);s.feed('B',1110);s.feed('C',1120);
  assert.equal(s.feed('Enter',1500),null);
});

test('camera records a barcode once while it remains visible',()=>{
  const gate=new CameraBarcodeGate();
  assert.equal(gate.accept(' 000123 ',1000),true);
  for(let t=1100;t<=8100;t+=100)assert.equal(gate.accept('000123',t),false);
  assert.equal(gate.accept('000123',9400),true);
  assert.equal(gate.accept('000123',9500),false);
});

test('camera accepts distinct products and explicit reset/repeat',()=>{
  const gate=new CameraBarcodeGate();
  assert.equal(gate.accept('SKU-A',1000),true);
  assert.equal(gate.accept('SKU-B',1100),false);
  assert.equal(gate.accept('SKU-B',1300),true);
  assert.equal(gate.accept('SKU-B',1400),false);
  gate.reset();
  assert.equal(gate.accept('SKU-B',1450),true);
});
