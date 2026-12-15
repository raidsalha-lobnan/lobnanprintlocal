import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {writeOptionalLegacyJson} from '../src/utils/writeOptionalLegacyJson';

test('a successful optional legacy mirror serializes JSON without changing financial records',()=>{
 const entries=new Map<string,string>();
 const storage={setItem:(key:string,value:string)=>{entries.set(key,value);}};
 assert.equal(writeOptionalLegacyJson('optional-expense-cache',[{id:'test',amount:1}],storage),true);
 assert.deepEqual(JSON.parse(entries.get('optional-expense-cache')||'null'),
  [{id:'test',amount:1}]);
});
test('LocalStorage QuotaExceededError never crashes optional cache effect',()=>{
 let calls=0;
 const quotaStorage={setItem:()=>{calls++;const e=new Error('Quota exceeded');e.name='QuotaExceededError';throw e;}};
 const original=Object.freeze([{id:'row',amount:42}]);
 assert.doesNotThrow(()=>{
  assert.equal(writeOptionalLegacyJson('legacy-expenses',original,quotaStorage),false);
 });
 assert.equal(calls,1);
 assert.equal(original[0].amount,42);
});
test('unavailable or disabled browser storage never throws',()=>{
 assert.equal(writeOptionalLegacyJson('legacy-expenses',[],null),false);
 const blocked={setItem:()=>{throw Error('SecurityError: storage blocked');}};
 assert.equal(writeOptionalLegacyJson('legacy-expenses',[],blocked),false);
});
test('expense mirror uses quota-safe helper, with no local record removal',()=>{
 const src=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
 assert.match(src,/writeOptionalLegacyJson\(\`\$\{STORAGE_KEY\}_expenses\`, expenses\)/);
 assert.doesNotMatch(src,/useEffect\(\(\) => \{\s*localStorage\.setItem\(\`\$\{STORAGE_KEY\}_expenses\`/);
 const helper=readFileSync(new URL('../src/utils/writeOptionalLegacyJson.ts',import.meta.url),'utf8');
 assert.doesNotMatch(helper,/\.removeItem\(|\.clear\(|indexedDB\.deleteDatabase|\.delete\(/);
});
