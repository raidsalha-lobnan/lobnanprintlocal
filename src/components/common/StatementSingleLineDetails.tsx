import React, {useLayoutEffect, useRef} from 'react';

type Props={
  text:string;
  className?:string;
};

/** Fits the complete accounting note inside one unshaded, full-width row.
 * ResizeObserver recalculates against the actual printed table width.
 * The PDF and native print paths both use the same DOM.
 */
export function StatementSingleLineDetails({text,className=''}:Props){
  const outer=useRef<HTMLDivElement>(null);
  const inner=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    const box=outer.current, content=inner.current;
    if(!box||!content)return;
    let raf=0;
    const fit=()=>{
      const available=Math.max(1,box.clientWidth-2);
      content.style.fontSize='11px';
      content.style.transform='none';
      const full=content.scrollWidth||1;
      const fontPx=Math.max(5.5,Math.min(11,11*available/full));
      content.style.fontSize=fontPx.toFixed(2)+'px';
      const stillTooWide=content.scrollWidth;
      if(stillTooWide>available){
        content.style.transform='scaleX('+(available/stillTooWide).toFixed(4)+')';
      }
    };
    const schedule=()=>{
      cancelAnimationFrame(raf);
      raf=requestAnimationFrame(fit);
    };
    fit();
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(schedule):null;
    observer?.observe(box);
    document.fonts?.ready.then(schedule).catch(()=>{});
    return ()=>{cancelAnimationFrame(raf);observer?.disconnect();};
  },[text]);
  return <div className={'statement-single-line-details '+className}
    ref={outer} dir="rtl" title={text} aria-label={text}>
    <span ref={inner} dir="rtl" className="statement-single-line-text">{text}</span>
  </div>;
}
