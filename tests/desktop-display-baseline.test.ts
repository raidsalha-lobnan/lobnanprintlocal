import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const display=require('../electron/display-scale.cjs') as {
 DISPLAY_BASE_ZOOM_FACTOR:number;
 DISPLAY_SCALE_VERSION:number;
 DISPLAY_ZOOM_PERCENTAGES:number[];
 toPhysicalZoom:(percent:number)=>number;
 toDisplayedPercent:(factor:number)=>number;
 readSavedPhysicalZoom:(saved:unknown)=>number;
};

test('Windows 100% now equals the formerly native 80% at all menu values',()=>{
 assert.equal(display.DISPLAY_BASE_ZOOM_FACTOR,0.8);
 assert.equal(display.DISPLAY_SCALE_VERSION,2);
 assert.deepEqual(display.DISPLAY_ZOOM_PERCENTAGES,[75,80,85,90,95,100,105,110,115,120,125,130,135,140,145,150]);
 for(const shown of display.DISPLAY_ZOOM_PERCENTAGES){
  const physical=display.toPhysicalZoom(shown);
  assert.ok(Math.abs(physical-0.8*shown/100)<1e-10);
  assert.equal(display.toDisplayedPercent(physical),shown);
 }
 assert.equal(display.toPhysicalZoom(100),0.8);
 assert.equal(display.toPhysicalZoom(125),1);
});

test('legacy Windows zoom profile resets once to new 100%, preserving other window settings',()=>{
 // Without displayScaleVersion, 0.8 used to mean '80%'. It must now
 // read as the 100% baseline instead of applying .8 twice.
 assert.equal(display.readSavedPhysicalZoom(null),0.8);
 assert.equal(display.readSavedPhysicalZoom({zoom:1,maximized:true,width:1600,height:900}),0.8);
 assert.equal(display.readSavedPhysicalZoom({zoom:0.8,maximized:false}),0.8);
 assert.equal(display.readSavedPhysicalZoom({displayScaleVersion:2,zoom:0.8}),0.8);
 assert.equal(display.readSavedPhysicalZoom({displayScaleVersion:2,zoom:1}),1);
 assert.equal(display.readSavedPhysicalZoom({displayScaleVersion:2,zoom:100}),0.8);
 assert.equal(display.readSavedPhysicalZoom({displayScaleVersion:2,zoom:0}),0.8);
});

test('main Electron window and settings menu consume normalized factor without financial writes',()=>{
 const main=readFileSync(new URL('../electron/main.cjs',import.meta.url),'utf8');
 const helper=readFileSync(new URL('../electron/display-scale.cjs',import.meta.url),'utf8');
 assert.match(main,/toPhysicalZoom,toDisplayedPercent,readSavedPhysicalZoom/);
 assert.match(main,/zoom:readSavedPhysicalZoom\(v\)/);
 assert.match(main,/displayScaleVersion:DISPLAY_SCALE_VERSION/);
 assert.match(main,/const current=toDisplayedPercent\(mainWindow.webContents.getZoomFactor\(\)\)/);
 assert.match(main,/mainWindow.webContents.setZoomFactor\(toPhysicalZoom\(percent\)\)/);
 assert.match(main,/mainWindow.webContents.setZoomFactor\(DISPLAY_BASE_ZOOM_FACTOR\)/);
 assert.match(main,/mainWindow\?\.webContents.setZoomFactor\(display.zoom\)/);
 assert.doesNotMatch(helper,/sqlite|localStorage|journal|accounting|postgres|clearSession|fetch\(/i);
});
