'use strict';
// Device-local desktop presentation settings only. Do not couple these values
// to receipt windows, printed PDFs or financial databases.
const DISPLAY_BASE_ZOOM_FACTOR=0.8;
const DISPLAY_SCALE_VERSION=2;
const DISPLAY_ZOOM_PERCENTAGES=Array.from({length:16},(_,i)=>75+i*5);

function toPhysicalZoom(displayedPercent){
 return DISPLAY_BASE_ZOOM_FACTOR*displayedPercent/100;
}
function toDisplayedPercent(physicalZoom){
 if(!Number.isFinite(physicalZoom))return 100;
 return Math.round(physicalZoom/DISPLAY_BASE_ZOOM_FACTOR*100);
}
function readSavedPhysicalZoom(saved){
 // Legacy v1 stored literal webContents zoom (e.g. 0.8 for its old 80%).
 // Intentional one-time normalization: on upgrade every device starts from
 // new 100% (old 80%), while preserving its saved window bounds/maximized.
 if(saved?.displayScaleVersion!==DISPLAY_SCALE_VERSION)return DISPLAY_BASE_ZOOM_FACTOR;
 const factor=Number(saved.zoom);
 return DISPLAY_ZOOM_PERCENTAGES.some(percent=>Math.abs(toPhysicalZoom(percent)-factor)<0.0001)
  ?factor:DISPLAY_BASE_ZOOM_FACTOR;
}
module.exports={
 DISPLAY_BASE_ZOOM_FACTOR,DISPLAY_SCALE_VERSION,DISPLAY_ZOOM_PERCENTAGES,
 toPhysicalZoom,toDisplayedPercent,readSavedPhysicalZoom
};
