import React from 'react';
import {CustomerDisplayControl} from './CustomerDisplayControl';
import {fitPosPriceFontSize} from '../../utils/customerDisplayData';
import type {CustomerDisplayLine} from '../../utils/customerDisplayData';

/**
 * Invoice price display embedded in the cashier header.
 *
 * The black panel contains ONLY the amount. Its dimensions stay anchored to
 * the cashier layout while the actual glyph bounds are fitted to its space.
 * The customer-screen controller beneath it continues to receive currency.
 * Do not add a second Electron IPC protocol or a parallel popup.
 */
export const PosCustomerPricePanel:React.FC<{
  amount:number;
  currency:string;
  lines:readonly CustomerDisplayLine[];
  enabled:boolean;
}>=({amount,currency,lines,enabled})=>{
  const money=(Number.isFinite(amount)?amount:0).toLocaleString('en-US',{
    minimumFractionDigits:2,maximumFractionDigits:2
  });
  const currencyLabel=currency==='ILS'?'₪':(currency||'₪');
  const priceBoxRef=React.useRef<HTMLDivElement|null>(null);
  const amountRef=React.useRef<HTMLSpanElement|null>(null);
  const [fontSize,setFontSize]=React.useState(1);

  React.useLayoutEffect(()=>{
    const panel=priceBoxRef.current;
    const digits=amountRef.current;
    if(!panel||!digits)return;
    let disposed=false;
    const fit=()=>{
      if(disposed)return;
      const styles=window.getComputedStyle(panel);
      const horizontal=(parseFloat(styles.paddingLeft)||0)+(parseFloat(styles.paddingRight)||0);
      const vertical=(parseFloat(styles.paddingTop)||0)+(parseFloat(styles.paddingBottom)||0);
      // Leave a small rasterization margin, but use as much of the rectangle as possible.
      const width=Math.max(0,panel.clientWidth-horizontal-2);
      const height=Math.max(0,panel.clientHeight-vertical-2);
      if(width<=0||height<=0)return;
      const next=fitPosPriceFontSize(width,height,size=>{
        digits.style.fontSize=size+'px';
        const rect=digits.getBoundingClientRect();
        return {width:rect.width,height:rect.height};
      });
      if(next>0){
        digits.style.fontSize=next+'px';
        setFontSize(previous=>previous===next?previous:next);
      }
    };
    fit();
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(fit):null;
    observer?.observe(panel);
    if(!observer)window.addEventListener('resize',fit);
    // Real font metrics can change when the installed font loads.
    if(document.fonts)void document.fonts.ready.then(fit).catch(()=>{});
    return ()=>{
      disposed=true;
      observer?.disconnect();
      if(!observer)window.removeEventListener('resize',fit);
    };
  },[money]);

  return (
    <div className="flex h-full w-full min-h-[116px] flex-col gap-1"
      data-testid="pos-customer-price-panel">
      <div ref={priceBoxRef} role="status" aria-label={'المجموع '+money}
        className="relative min-h-[90px] w-full flex-1 overflow-hidden rounded-lg border-2 border-slate-800 bg-black px-1 py-1 shadow-inner"
        data-testid="pos-price-box">
        <span ref={amountRef}
          className="absolute left-1/2 top-1/2 inline-block w-max -translate-x-1/2 -translate-y-1/2 shrink-0 whitespace-nowrap text-center font-black leading-none tracking-tighter tabular-nums text-red-500"
          style={{fontSize,fontFamily:'"Arial Narrow", "Roboto Condensed", Arial, sans-serif'}}
          dir="ltr" data-testid="pos-price-total">{money}</span>
      </div>
      <div data-testid="customer-display-under-price"
        className="flex shrink-0 items-center justify-center">
        <CustomerDisplayControl
          lines={lines} amount={amount} currency={currencyLabel} enabled={enabled}/>
      </div>
    </div>
  );
};
