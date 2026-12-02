// Unlike html2canvas 1.4.1 this renderer understands Tailwind 4 oklch/color-mix.
// Limit the substitution to official report PDF capture; other renderers stay unchanged.
import html2canvas from 'html2canvas-pro';
import jsPDF from 'jspdf';

/**
 * Capture an existing application print surface as an A4 PDF.
 * No independent Telegram markup or accounting calculations are involved.
 */
export async function captureOfficialPrintSurface(root: HTMLElement,signal?:AbortSignal):Promise<Blob>{
  const ensureActive=()=>{if(signal?.aborted)throw new Error('OFFICIAL_REPORT_RENDER_ABORTED');};
  ensureActive();
  if(!root.isConnected)throw new Error('OFFICIAL_REPORT_NOT_MOUNTED');
  const width=Math.ceil(Math.max(root.scrollWidth,root.getBoundingClientRect().width));
  if(width<400||width>3000)throw new Error('OFFICIAL_REPORT_INVALID_WIDTH');
  if(document.fonts?.ready){
    await Promise.race([document.fonts.ready,new Promise<void>(r=>setTimeout(r,6000))]);
  }
  const images=Array.from(root.querySelectorAll<HTMLImageElement>('img'));
  await Promise.all(images.map(async(img)=>{
    if(img.complete)return;
    await Promise.race([
      new Promise<void>(resolve=>{
        img.addEventListener('load',()=>resolve(),{once:true});
        img.addEventListener('error',()=>resolve(),{once:true});
      }),
      new Promise<void>(resolve=>setTimeout(resolve,6000))
    ]);
  }));
  ensureActive();
  const height=Math.ceil(Math.max(root.scrollHeight,root.getBoundingClientRect().height));
  if(height<50||height>160000)throw new Error('OFFICIAL_REPORT_INVALID_LENGTH');
  const pdf=new jsPDF('p','mm','a4');
  const pageWidth=210,pageHeight=297;
  const marginLeft=6,marginTop=6,marginBottom=6,contentWidth=pageWidth-12;
  const maxPx=Math.floor(width*(pageHeight-marginTop-marginBottom)/contentWidth);
  const top=root.getBoundingClientRect().top;
  // Break between *whole invoices* first. The invoice title row may be
  // followed by a detail row with several photos. Cutting after the title
  // produces an orphan title on the previous page and its photos on the next.
  const candidateRows=Array.from(root.querySelectorAll<HTMLElement>('tr'));
  const majorBreaks=candidateRows
    .filter(row=>{
      if(row.closest('thead')||row.closest('table.report-sub-table'))return false;
      const next=row.nextElementSibling as HTMLElement|null;
      if((row.classList.contains('statement-invoice-title')||
          row.classList.contains('employee-sales-invoice-heading')||
          row.classList.contains('invoice-heading'))&&next?.tagName==='TR'&&
          (next.classList.contains('print-allow-break')||
           Boolean(next.querySelector('.report-subtable-cell,.report-images,.report-sub-table'))))
        return false;
      return true;
    })
    .map(row=>Math.round(row.getBoundingClientRect().bottom-top))
    .filter(p=>p>0&&p<height).sort((a,b)=>a-b);
  // Very large invoice detail tables may still require a within-invoice
  // break; individual item rows provide a safer last resort.
  const minorBreaks=candidateRows
    .filter(row=>Boolean(row.closest('.report-sub-table')))
    .map(row=>Math.round(row.getBoundingClientRect().bottom-top))
    .filter(p=>p>0&&p<height).sort((a,b)=>a-b);
  let start=0,pageIndex=0;
  while(start<height){
    ensureActive();
    if(pageIndex>200)throw new Error('OFFICIAL_REPORT_TOO_MANY_PAGES');
    let end=Math.min(height,start+maxPx);
    if(end<height){
      // Prefer cutting BETWEEN invoice/table rows instead of through text.
      // Prefer the previous completed invoice even if it leaves modest
      // whitespace; avoid splitting a title from its item/photo details.
      const completed=majorBreaks.filter(n=>n<=end&&n>start+maxPx*.52).at(-1);
      const itemRow=minorBreaks.filter(n=>n<=end&&n>start+maxPx*.72).at(-1);
      if(completed)end=completed;
      else if(itemRow)end=itemRow;
    }
    const chunkHeight=end-start;
    if(chunkHeight<=0)throw new Error('OFFICIAL_REPORT_PAGINATION_ERROR');
    const canvas=await html2canvas(root,{
      backgroundColor:'#ffffff',useCORS:true,allowTaint:false,
      logging:false,scale:1.8,width,height:chunkHeight,
      x:0,y:start,scrollX:0,scrollY:0,
      windowWidth:width,windowHeight:Math.max(1200,chunkHeight),
      // Only the export clone changes; keep the live screen and images intact.
      onclone:clonedDocument=>{clonedDocument.documentElement.setAttribute('data-lobnan-flat-print','true');},
    });
    ensureActive();
    if(pageIndex>0)pdf.addPage();
    // A capture positioned outside the viewport can silently render a blank
    // white page instead of throwing. Do not deliver an empty account statement
    // to the customer as if it were a valid PDF.
    if(pageIndex===0){
      const ctx=canvas.getContext('2d');
      if(!ctx)throw new Error('OFFICIAL_REPORT_CANVAS_UNAVAILABLE');
      const imageData=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      let ink=0;
      const stride=Math.max(1,Math.floor(Math.min(canvas.width,canvas.height)/120));
      for(let py=0;py<canvas.height;py+=stride){
        for(let px=0;px<canvas.width;px+=stride){
          const at=(py*canvas.width+px)*4;
          if(imageData[at]<190||imageData[at+1]<190||imageData[at+2]<190){
            if(++ink>=8)break;
          }
        }
        if(ink>=8)break;
      }
      if(ink<8)throw new Error('OFFICIAL_REPORT_EMPTY_CAPTURE');
    }
    const image=canvas.toDataURL('image/jpeg',.94);
    pdf.addImage(image,'JPEG',marginLeft,marginTop,
      contentWidth,chunkHeight*contentWidth/width);
    canvas.width=0;canvas.height=0;
    start=end;pageIndex++;
  }
  return pdf.output('blob');
}
