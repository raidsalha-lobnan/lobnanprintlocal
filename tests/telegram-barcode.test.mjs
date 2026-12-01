import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../public/telegram-barcode.js',import.meta.url),'utf8');
const context={module:{exports:{}}};vm.runInNewContext(source,context);
const policy=context.module.exports;
test('continuous scanning suppresses held barcodes and accepts another code or re-presented item',()=>{
 const scan=policy.createScanGate(1400);
 assert.equal(scan('0012',0),true);
 assert.equal(scan('0012',300),false);
 assert.equal(scan('0012',1500),false);
 assert.equal(scan('PRI-00001',1600),true);
 assert.equal(scan('0012',1700),false);
 assert.equal(scan('0012',3200),true);
});
test('barcode only uses exact SKU or barcode, preserves leading zeros and rejects ambiguity',()=>{
 const items=[{id:'a',barcode:'00123',code:'PRI-00001'},{id:'b',barcode:'001234',code:'PRI-00002'},{id:'c',barcode:'00123',code:'BOK-00001'}];
 assert.equal(policy.exactMatches(items,'00123').length,2);
 assert.equal(policy.exactMatches(items,'0012').length,0);
 assert.equal(policy.exactMatches(items,'123').length,0);
 assert.equal(policy.exactMatches(items,'pri-00001')[0].id,'a');
});
test('camera controller keeps scanning until explicitly stopped and ignores late callbacks',async()=>{
 let decode,stops=0,clears=0,reads=[];
 class Scanner{async start(_camera,_config,cb){decode=cb;this.isScanning=true}async stop(){stops++;this.isScanning=false}async clear(){clears++}}
 const window={Html5Qrcode:Scanner,Html5QrcodeSupportedFormats:{},navigator:{mediaDevices:{getUserMedia(){}}}};
 vm.runInNewContext(source,{window});
 const cam=window.TelegramBarcode.createCamera({readerId:'reader',onCode:async(code,valid)=>{if(valid())reads.push(code)},onStatus(){},onClosed(){}});
 await cam.start();await decode('A');await decode('A');await decode('B');
 assert.deepEqual(reads,['A','B']);
 await cam.stop();await decode('C');
 assert.deepEqual(reads,['A','B']);assert.equal(stops,1);assert.equal(clears,1);
});
