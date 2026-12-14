/**
 * Deterministic, read-only interpretation of a free-text print-shop work row.
 * It produces suggestions, never an accounting command or inferred prices.
 * Keep the original text and uncertain sizes/quantities for operator review.
 */
export interface ParsedWorkItem {
  sourceText:string;
  itemName:string;
  quantity:number;
  count:number;
  length?:number;
  width?:number;
  unitPrice?:number;
  totalAmount?:number;
  isService:boolean;
  inheritedName:boolean;
  warnings:string[];
}
export interface NameCandidate {
  id:string;
  name:string;
  code?:string;
}
export interface RankedNameCandidate extends NameCandidate {
  score:number;
}

const westernDigits=(s:string)=>s
  .replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
  .replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));

export function normalizeWorkName(text:string):string{
  return westernDigits(String(text||''))
    .toLowerCase().trim()
    .replace(/[\u064b-\u065f\u0670\u0640]/g,'')
    .replace(/[إأآ]/g,'ا').replace(/[ى]/g,'ي')
    .replace(/[ة]/g,'ه').replace(/[ؤ]/g,'و').replace(/[ئ]/g,'ي')
    .replace(/[^\p{L}\p{N}\s]/gu,' ')
    // A4/أي فور/اي 4 are the same paper size, including Arabic numerals.
    .replace(/(^|\s)اي\s*(?:فور|4)(?=\s|$)/g,'$1a4')
    .replace(/(^|\s)a\s+4(?=\s|$)/g,'$1a4')
    // Common print-shop Arabic plurals: بوسترات -> بوستر, ملصقات -> ملصق.
    // Require a full token and a long stem to avoid partial-name guesses.
    .replace(/(^|\s)([\p{L}]{4,})ات(?=\s|$)/gu,'$1$2')
    .replace(/\s+/g,' ').trim();
}
const wordSet=(s:string)=>new Set(s.split(' ').filter(Boolean));
function similarity(a:string,b:string):number{
  if(!a||!b)return 0;
  if(a===b)return 1;
  const wa=wordSet(a),wb=wordSet(b);
  const overlap=Array.from(wa).filter(w=>wb.has(w)).length;
  const union=new Set([...wa,...wb]).size;
  const tokenOverlap=union>0?overlap/union:0;
  // Recognize a word-for-word reordering, but not a single common first name.
  if(wa.size===wb.size && wa.size>1 && overlap===wa.size)return 0.97;
  let prev=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    const next=[i];
    for(let j=1;j<=b.length;j++){
      next.push(Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1)));
    }
    prev=next;
  }
  const edit=1-prev[b.length]/Math.max(a.length,b.length);
  // A contained name is a suggestion, not an automatic financial match.
  const contained=a.length>=3&&b.length>=3&&(a.includes(b)||b.includes(a));
  return Math.max(
    Math.max(0,0.62*edit+0.38*tokenOverlap),
    contained ? Math.min(0.85,0.65+0.20*Math.min(a.length,b.length)/Math.max(a.length,b.length)):0
  );
}
export function rankWorkNameCandidates(
  sourceName:string,
  catalog:ReadonlyArray<NameCandidate>,
  limit=3
):RankedNameCandidate[]{
  const normalized=normalizeWorkName(sourceName);
  if(!normalized)return [];
  return catalog.map(row=>{
    const name=normalizeWorkName(row.name);
    const code=normalizeWorkName(row.code||'');
    const score=code&&code===normalized?1:similarity(normalized,name);
    return {...row,score:Number(score.toFixed(3))};
  }).filter(x=>x.score>=0.45)
    .sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id))
    .slice(0,limit);
}
/**
 * A shortened family name may identify an existing customer only when it is
 * the complete final surname token of exactly one registered customer.
 * Never guess from a common given name, fragments or duplicated surnames.
 * The resulting draft still needs operator review before financial posting.
 */
export function uniqueCustomerSurnameMatch(
  sourceName:string,catalog:ReadonlyArray<NameCandidate>
):NameCandidate|undefined{
  const normalized=normalizeWorkName(sourceName);
  if(!/^ال[\p{L}]{3,}$/u.test(normalized))return;
  const matches=catalog.filter(candidate=>{
    const words=normalizeWorkName(candidate.name).split(' ').filter(Boolean);
    return words.length>=2&&words[words.length-1]===normalized;
  });
  return matches.length===1?matches[0]:undefined;
}
/** Exact ID/name or unambiguous family name first; only then a unique
 * high-confidence fuzzy candidate. Used by editable invoice fields as well
 * as background matching, never to authorize posting by itself. */
export function resolveRegisteredNameInput(
  text:string,catalog:ReadonlyArray<NameCandidate>,
  allowUniqueSurname=false
):{match?:NameCandidate;status:'exact'|'fuzzy'|'none';suggestions:RankedNameCandidate[]}{
  const normalized=normalizeWorkName(text);
  const suggestions=rankWorkNameCandidates(text,catalog,10);
  if(!normalized)return {status:'none',suggestions};
  const exact=catalog.filter(row=>
    normalizeWorkName(row.name)===normalized||
    Boolean(row.code&&normalizeWorkName(row.code)===normalized));
  if(exact.length===1)return {match:exact[0],status:'exact',suggestions};
  if(exact.length>1)return {status:'none',suggestions};
  if(allowUniqueSurname){
    const surname=uniqueCustomerSurnameMatch(text,catalog);
    if(surname)return {match:surname,status:'fuzzy',suggestions};
  }
  const confident=confidentlyMatched(suggestions)||
    singleRelevantNameMatch(text,suggestions);
  return confident
    ? {match:confident,status:'fuzzy',suggestions}
    : {status:'none',suggestions};
}
/** A single meaningfully similar name can be chosen automatically,
 * including imported Excel aliases. Do not promote arbitrary low-quality
 * "only result" suggestions or short prefixes typed mid-word. */
export function singleRelevantNameMatch<T extends RankedNameCandidate>(
  input:string,options:ReadonlyArray<T>
):T|undefined{
  if(normalizeWorkName(input).length<4||options.length!==1)return;
  const only=options[0];
  return only.score>=0.67?only:undefined;
}
/** Only uniquely strong matches may set a registered catalog/customer ID. */
export function confidentlyMatched<T extends RankedNameCandidate>(options:ReadonlyArray<T>):T|undefined{
  const first=options[0],second=options[1];
  if(!first||first.score<0.90)return;
  if(second&&first.score-second.score<0.08)return;
  return first;
}

/**
 * "+", newline and semicolon delimit individual jobs. A named product
 * remains active across *dimension-only* segments until an explicit new
 * product name is encountered. Transport does not replace the active product.
 */
export function splitWorkDescription(source:string):ParsedWorkItem[]{
  const text=westernDigits(String(source||'')).replace(/\r/g,'').trim();
  if(!text)return [];
  const segments=text.split(/[+\n؛;]+/).map(x=>x.trim()).filter(Boolean);
  if(segments.length>120)throw new Error('WORK_DESCRIPTION_TOO_MANY_SEGMENTS');
  const items:ParsedWorkItem[]=[];
  let activeProductName='';
  const dimensions=/(\d+(?:[.,]\d+)?)\s*(?:\*|×|x|X|في)\s*(\d+(?:[.,]\d+)?)/;
  const amountPattern=/(?:^|\s)(?:مواصلات|توصيل|شحن|نقل)\s*(?:بقيمة|مبلغ|ب|:|=)?\s*(\d+(?:[.,]\d+)?)/i;
  for(const segment of segments){
    const warnings:string[]=[];
    let rest=segment;
    const match=rest.match(dimensions);
    const length=match?Number(match[1].replace(',','.')):undefined;
    const width=match?Number(match[2].replace(',','.')):undefined;
    if(match)rest=rest.replace(match[0],' ');
    const explicitCount=rest.match(/(?:^|\s)عدد\s*[:=]?\s*(\d+(?:[.,]\d+)?)/);
    const reverseCount=explicitCount?null:rest.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*(?:حبة|قطعة|نسخة|نسخ)(?:\s|$)/);
    let count=explicitCount?Number(explicitCount[1].replace(',','.')):reverseCount?Number(reverseCount[1].replace(',','.')):0;
    if(explicitCount)rest=rest.replace(explicitCount[0],' ');
    else if(reverseCount)rest=rest.replace(reverseCount[0],' ');
    const service=/(?:^|\s)(?:مواصلات|توصيل|شحن|نقل)(?:\s|$)/i.test(rest);
    const charge=service?segment.match(amountPattern):null;
    const amount=charge?Number(charge[1].replace(',','.')):undefined;
    if(service&&charge)rest=rest.replace(charge[0],'مواصلات');
    // "2 جالية بيج": count before the product, not dimensions.
    // Product size is descriptive: "15 poster 70x100" still starts with
    // a piece count after stripping the dimension token.
    const leading=(!count&&!service)?rest.match(/^\s*(\d+(?:[.,]\d+)?)\s+(?=\p{L})/u):null;
    if(leading){count=Number(leading[1].replace(',','.'));rest=rest.slice(leading[0].length);}
    const explicitName=rest.replace(/[(),،:]/g,' ').replace(/\s+/g,' ').trim();
    if(!Number.isFinite(count)||count<0)count=0;
    if(count===0){
      count=1;
      if(match)warnings.push('العدد غير مذكور؛ 1 قيمة مؤقتة تحتاج تأكيدًا');
    }
    if(match)warnings.push('وحدة أبعاد المقاس غير محددة في النص؛ راجع السنتيمتر أو المتر');
    let itemName=explicitName;
    let inheritedName=false;
    if(!service){
      if(itemName){
        activeProductName=itemName;
      }else if(activeProductName){
        itemName=activeProductName;
        inheritedName=true;
      }else{
        warnings.push('الصنف غير معروف؛ اختر الصنف من القائمة');
      }
    }
    if(service){
      itemName=explicitName.replace(/\d+(?:[.,]\d+)?$/,'').trim()||'مواصلات';
      if(amount===undefined)warnings.push('قيمة الخدمة غير محددة');
    }
    const totalAmount=service&&amount!==undefined&&Number.isFinite(amount)?amount:0;
    items.push({
      sourceText:segment,itemName,quantity:count,count,
      length,width,isService:service,inheritedName,warnings,
      unitPrice:service&&amount!==undefined&&Number.isFinite(amount)?amount:0,
      totalAmount
    });
  }
  return items;
}
