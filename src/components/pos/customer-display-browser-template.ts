/** Trusted customer-only display markup. Never interpolate cashier or user data into this HTML. */
export const browserCustomerDisplayHtml = String.raw`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>شاشة الزبون — مطبعة ومكتبة لبنان</title>
  <style>
    :root{font-family:Tahoma,Arial,sans-serif;color-scheme:dark}
    *{box-sizing:border-box}
    body{margin:0;background:#081326;color:#eef6ff;min-height:100vh;overflow:hidden}
    main{height:100vh;display:flex;flex-direction:column;padding:clamp(12px,2.4vh,28px);gap:1.2vh}
    header{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding:0 2px}
    header .brand{font-weight:900;letter-spacing:.1px;font-size:clamp(22px,3.1vw,36px)}
    header .status{font-size:clamp(13px,1.65vw,20px);color:#94ffbe}
    header .brand-group,header .status-group{display:flex;align-items:center;gap:clamp(8px,1.5vw,18px);flex-wrap:wrap}
    header .counters{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
    header .counter{border:1px solid #36516c;background:#21354c;border-radius:9px;padding:5px 9px;font-size:clamp(12px,1.25vw,17px);font-weight:800;color:#d4e4f7;white-space:nowrap}
    header .counter strong{color:#fff;font-variant-numeric:tabular-nums}
    header .close-screen{width:32px;height:32px;border-radius:8px;border:1px solid #47617d;background:#1c2e47;color:white;font-size:24px;line-height:1;cursor:pointer}
    header .close-screen:hover,header .close-screen:focus-visible{background:#a52d42;outline:2px solid #f1f5f9}
    .items{flex:1;overflow:auto;background:#101f35;border:1px solid #344761;border-radius:20px;box-shadow:0 8px 34px #0005}
    .head,.item{display:grid;grid-template-columns:minmax(200px,1fr) minmax(95px,14%) minmax(115px,17%) minmax(125px,18%);gap:8px;align-items:center;padding:7px 20px}
    .head{position:sticky;top:0;background:#1c304b;color:#b7ccec;font-size:clamp(13px,1.65vw,21px);font-weight:800;z-index:1;padding-top:9px;padding-bottom:9px}
    .item{font-size:clamp(18px,2.55vw,35px);border-top:1px solid #ffffff1b;min-height:0;line-height:1.18}
    .item:first-child{background:#17415b}
    .item .name{font-weight:800;overflow-wrap:anywhere}
    .item .price,.item .qty,.item .subtotal{text-align:center;font-variant-numeric:tabular-nums}
    .item .subtotal{color:#e6fbff;font-weight:900}
    .empty{height:100%;min-height:180px;display:grid;place-content:center;text-align:center;gap:15px;font-size:clamp(25px,3.6vw,48px);color:#a5b9d6}
    .empty small{font-size:clamp(14px,1.65vw,22px)}
    .summary{flex:0 0 auto;height:clamp(112px,17vh,174px);padding:9px clamp(20px,3vw,38px);background:linear-gradient(135deg,#0e6d59,#075047);border:2px solid #42d4ac;border-radius:18px;display:flex;align-items:center;justify-content:space-between;flex-wrap:nowrap;gap:12px;min-width:0;overflow:hidden;box-shadow:0 0 30px #119e8760}
    .summary .label{font-size:clamp(25px,3.2vw,46px);font-weight:900;line-height:1.15;white-space:nowrap;flex:0 0 auto}
    /* Currency and the complete number stay on ONE horizontal line, alongside the right-hand label. */
    .summary-value{display:flex;direction:ltr;align-items:center;justify-content:flex-start;gap:clamp(4px,.7vw,10px);flex:1 1 auto;min-width:0;min-height:0;align-self:stretch;white-space:nowrap;overflow:hidden;font-size:1px;font-weight:900;line-height:1}
    .summary .amount{font-family:Tahoma,Arial,sans-serif;font-size:1em;font-weight:900;line-height:1;letter-spacing:-.035em;font-variant-numeric:tabular-nums;text-align:left;white-space:nowrap;overflow-wrap:normal;flex:0 0 auto}
    .summary .currency{font-size:.4em;font-weight:800;line-height:1;white-space:nowrap;flex:0 0 auto}
    .summary .currency:empty{display:none}
    footer{font-size:clamp(12px,1.4vw,18px);color:#9aafca;text-align:center}
    @media(max-width:750px){.head,.item{grid-template-columns:minmax(110px,1fr) 14% 20% 22%;gap:4px;padding:6px 10px}.head{padding-top:8px;padding-bottom:8px}.summary{height:clamp(88px,17vh,125px);padding:8px 14px;gap:6px}.summary .label{font-size:clamp(16px,4.1vw,32px)}}
    @media(max-height:480px){.summary{height:clamp(76px,19vh,100px)}}
  </style>
</head>
<body data-lobnan-customer-display="1">
 <main>
  <header><div class="brand-group"><div class="brand">مطبعة ومكتبة لبنان</div><div class="counters"><span class="counter">البنود: <strong id="item-count">0</strong></span><span class="counter">القطع: <strong id="piece-count">0</strong></span></div></div><div class="status-group"><div id="connection" class="status">بانتظار شاشة الكاشير…</div><button id="close-screen" class="close-screen" type="button" title="إغلاق شاشة الزبون" aria-label="إغلاق شاشة الزبون">×</button></div></header>
  <section class="items" aria-label="الأصناف المبيعة">
    <div class="head"><span>الصنف</span><span style="text-align:center">الكمية</span><span style="text-align:center">سعر الوحدة</span><span style="text-align:center">الإجمالي</span></div>
    <div id="rows"><div class="empty">أهلاً وسهلاً بكم<small>تظهر الأصناف عند بدء البيع</small></div></div>
  </section>
  <section class="summary" aria-live="polite">
    <div class="label">المجموع النهائي</div>
    <div id="summary-value" class="summary-value" dir="ltr"><span id="currency" class="currency"></span><span id="total" class="amount">0.00</span></div>
  </section>
  <footer>شاشة عرض للزبون فقط — تُحدّث مباشرة من الكاشير</footer>
 </main>
 <script>
 (function(){
  'use strict';
  const rows=document.getElementById('rows');
  const total=document.getElementById('total');
  const currency=document.getElementById('currency');
  const summary=document.querySelector('.summary');
  const summaryValue=document.getElementById('summary-value');
  let fitQueued=false;
  function fitSummaryTotal(){
    const summaryStyle=getComputedStyle(summary);
    const width=summaryValue.clientWidth-2;
    const height=summary.clientHeight-(parseFloat(summaryStyle.paddingTop)||0)-
      (parseFloat(summaryStyle.paddingBottom)||0)-4;
    if(width<=0||height<=0)return;
    const gap=parseFloat(getComputedStyle(summaryValue).columnGap)||0;
    const hasCurrency=!!currency.textContent.trim();
    let low=0,high=Math.max(1,height*2);
    for(let i=0;i<22;i++){
      const size=(low+high)/2;
      summaryValue.style.fontSize=size+'px';
      const amountBounds=total.getBoundingClientRect();
      const currencyBounds=currency.getBoundingClientRect();
      const usedWidth=amountBounds.width+(hasCurrency?currencyBounds.width+gap:0);
      const usedHeight=Math.max(amountBounds.height,hasCurrency?currencyBounds.height:0);
      if(usedWidth<=width&&usedHeight<=height)low=size;else high=size;
    }
    summaryValue.style.fontSize=Math.max(.1,Math.floor(low*10)/10)+'px';
  }
  function requestSummaryFit(){
    if(fitQueued)return;
    fitQueued=true;
    requestAnimationFrame(()=>{fitQueued=false;fitSummaryTotal();});
  }
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(requestSummaryFit).observe(summary);
  window.addEventListener('resize',requestSummaryFit);
  if(document.fonts)void document.fonts.ready.then(requestSummaryFit).catch(()=>{});
  const connection=document.getElementById('connection');
  const itemCount=document.getElementById('item-count');
  const pieceCount=document.getElementById('piece-count');
  // Browser cashier embeds this trusted page directly in a same-origin blank
  // popup. No service worker navigation or Vercel SPA fallback is involved.
  const parentOrigin=(()=>{
    try{return window.opener?.location.origin||location.origin}
    catch{return location.origin}
  })();
  const session=window.__lobnanCustomerDisplaySession||
    new URLSearchParams(location.search).get('session')||'';
  try{delete window.__lobnanCustomerDisplaySession}catch{}
  const safeSession=/^customer-display-[a-f0-9-]{36}$/i.test(session)?session:'';
  let lastReceived=0;
  const format=(value)=>Number.isFinite(value)?Number(value).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'0.00';
  const formatQty=(value)=>Number.isFinite(value)?Number(value).toLocaleString('en-US',{maximumFractionDigits:3}):'0';
  const empty=(message)=>{
    rows.replaceChildren();
    const box=document.createElement('div');box.className='empty';
    const heading=document.createElement('div');heading.textContent=message;
    const hint=document.createElement('small');hint.textContent='تظهر تفاصيل البيع مباشرة من الكاشير';
    box.append(heading,hint);rows.appendChild(box);
    total.textContent='0.00';currency.textContent='';
    itemCount.textContent='0';pieceCount.textContent='0';
    requestSummaryFit();
  };
  function render(data){
    if(!data||data.type!=='lobnan-customer-display-snapshot'||!Array.isArray(data.items))return;
    lastReceived=Date.now();
    connection.textContent='● متصل بالكاشير';
    itemCount.textContent=String(data.active?Math.max(0,Math.floor(Number(data.itemCount)||0)):0);
    pieceCount.textContent=formatQty(data.active?Math.max(0,Number(data.pieceCount)||0):0);
    if(!data.active||data.items.length===0)empty('أهلاً وسهلاً بكم');
    else{
      const frag=document.createDocumentFragment();
      for(const line of data.items.slice(0,60)){
        const row=document.createElement('div');row.className='item';
        for(const [name,value] of [
          ['name',String(line.name||'').slice(0,140)],
          ['qty',formatQty(line.quantity)],
          ['price',format(line.price)],['subtotal',format(line.total)]
        ]){
          const cell=document.createElement('div');cell.className=name;cell.textContent=value;row.appendChild(cell);
        }
        frag.appendChild(row);
      }
      rows.replaceChildren(frag);
      total.textContent=format(data.amount);
      currency.textContent=String(data.currency||'').slice(0,12);
      requestSummaryFit();
    }
  }
  requestSummaryFit();
  const desktop=window.customerDisplayBridge;
  document.getElementById('close-screen').addEventListener('click',()=>{
    if(desktop?.close)desktop.close();else window.close();
  });
  if(desktop?.onSnapshot){
    desktop.onSnapshot(render);
    desktop.ready();
  }else if(safeSession){
    // No login, accounting or server API permissions are present here.
    // A random per-window session and exact same-origin checks bind the
    // customer-only screen to the cashier window that opened it.
    const ch=typeof BroadcastChannel!=='undefined'?new BroadcastChannel(safeSession):null;
    const closePage=()=>{ch?.close();window.close();};
    const ready=(replyTo=null)=>{
      const message={type:'ready',session:safeSession};
      ch?.postMessage(message);
      try{window.opener?.postMessage(message,parentOrigin)}catch{}
      try{replyTo?.postMessage(message,parentOrigin)}catch{}
    };
    if(ch)ch.onmessage=event=>{
      if(event.data?.session!==safeSession)return;
      if(event.data.type==='ping'){ready();return;}
      if(event.data.type==='close'){closePage();return;}
      render(event.data.payload);
    };
    window.addEventListener('message',event=>{
      if(event.origin!==parentOrigin||event.data?.session!==safeSession||
        (window.opener&&event.source!==window.opener))return;
      if(event.data.type==='ping'){ready(event.source);return;}
      if(event.data.type==='close'){closePage();return;}
      render(event.data.payload);
    });
    ready();
    window.addEventListener('beforeunload',()=>{
      ch?.postMessage({type:'closed',session:safeSession});
      try{window.opener?.postMessage({type:'closed',session:safeSession},parentOrigin)}catch{}
      ch?.close();
    });
  }
  window.setInterval(()=>{
    if(lastReceived && Date.now()-lastReceived>6500){
      lastReceived=0;connection.textContent='الاتصال بالكاشير متوقف';empty('بانتظار اتصال الكاشير…');
    }
  },1800);
 })();
 </script>
</body>
</html>`;
