/** Fit an unscaled page into the actual viewport, leaving breathing room for shadows. */
export function fitInvoicePreview(viewWidth:number,viewHeight:number,pageWidth:number,pageHeight:number):number {
 if(![viewWidth,viewHeight,pageWidth,pageHeight].every(n=>Number.isFinite(n)&&n>0))return 100;
 return Math.max(1,Math.min(100,Math.floor(100*Math.min(Math.max(1,viewWidth-20)/pageWidth,Math.max(1,viewHeight-20)/pageHeight))));
}
