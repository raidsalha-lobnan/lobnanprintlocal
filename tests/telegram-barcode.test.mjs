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
 class Scanner{async start(camera,_config,cb){assert.equal(camera.facingMode,'environment');decode=cb;this.isScanning=true}async stop(){stops++;this.isScanning=false}async clear(){clears++}}
 const window={Html5Qrcode:Scanner,Html5QrcodeSupportedFormats:{},navigator:{mediaDevices:{getUserMedia(){}}}};
 vm.runInNewContext(source,{window});
 const cam=window.TelegramBarcode.createCamera({readerId:'reader',onCode:async(code,valid)=>{if(valid())reads.push(code)},onStatus(){},onClosed(){}});
 await cam.start();await decode('A');await decode('A');await decode('B');
 assert.deepEqual(reads,['A','B']);
 await cam.stop();await decode('C');
 assert.deepEqual(reads,['A','B']);assert.equal(stops,1);assert.equal(clears,1);
});

test('actual library accepts rear-camera configuration and rejects the old ideal object',()=>{
 const library=readFileSync(new URL('../public/vendor/html5-qrcode-2.3.8.min.js',import.meta.url),'utf8');
 const browser={};browser.window=browser;vm.runInNewContext(library,browser);
 const proto=browser.Html5Qrcode.prototype;
 const validate=proto.createVideoConstraints;
 assert.equal(typeof validate,'function');
 const result=validate.call({}, {facingMode:'environment'});
 assert.equal(result.facingMode,'environment');
 assert.throws(()=>validate.call({}, {facingMode:{ideal:'environment'}}),/facingMode/);
});
test('camera errors distinguish permission failure, blocked live camera and hardware failure',()=>{
 assert.match(policy.cameraError('NotAllowedError'),/إذن/);
 assert.match(policy.cameraError('CAMERA_UNAVAILABLE'),/البث المباشر/);
 assert.match(policy.cameraError('NotReadableError'),/مشغولة/);
});

test('failed camera startup enables the photo fallback after cleanup',async()=>{
 let fallback=0,closed=0;
 class Scanner{async start(){throw Error('NotAllowedError')}async clear(){}}
 const window={Html5Qrcode:Scanner,Html5QrcodeSupportedFormats:{},navigator:{mediaDevices:{getUserMedia(){}}}};
 vm.runInNewContext(source,{window});
 const cam=window.TelegramBarcode.createCamera({readerId:'reader',onCode(){},onStatus(){},onClosed(){closed++},onFailure(){fallback++;assert.equal(cam.active(),false)}});
 await cam.start();assert.equal(fallback,1);assert.equal(closed,0);
 await cam.stop();assert.equal(closed,1);
});
test('photo fallback decodes locally and clears its separate reader',async()=>{
 let clear=0;
 class Scanner{async scanFile(file,show){assert.equal(file.name,'barcode.jpg');assert.equal(show,false);return '00123'}async clear(){clear++}}
 const window={Html5Qrcode:Scanner};vm.runInNewContext(source,{window});
 assert.equal(await window.TelegramBarcode.decodePhoto('photo',{name:'barcode.jpg'}),'00123');assert.equal(clear,1);
});
