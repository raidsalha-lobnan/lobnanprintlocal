import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';

/**
 * Architecture guard, phase 2: UI files cannot wire their own database
 * or synchronization engines.  This deliberately does not ban fetch() or
 * domain service calls yet: those must be inventoried and migrated safely.
 * Run with: npx tsx --test tests/central-ui-data-boundary.test.ts
 */
const sourceRoot=resolve(process.cwd(),'src');
const uiRoots=['components','context'].map(p=>join(sourceRoot,p));

function sourceFiles(directory:string):string[]{
  return readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
    const full=join(directory,entry.name);
    if(entry.isDirectory())return sourceFiles(full);
    return /\.(?:tsx?|jsx?)$/.test(entry.name)&&!entry.name.endsWith('.test.ts')
      ? [full] : [];
  });
}

const forbiddenConstructors=/\bnew\s+(?:LocalSyncDb|SyncCoordinator|LocalHttpSyncTransport|UnifiedRepository)\s*\(/g;
const forbiddenRuntimeImport=/\b(?:from\s*['"][^'"]*\/data\/dataRuntime['"]|import\s*\(\s*['"][^'"]*\/data\/dataRuntime['"]\s*\))/g;

test('every UI screen shares the central data runtime instead of creating a private sync engine',()=>{
  const violations:string[]=[];
  let checked=0;
  let legacyOneShotTransportCount=0;
  for(const root of uiRoots){
    for(const path of sourceFiles(root)){
      checked++;
      const source=readFileSync(path,'utf8');
      for(const [label,pattern] of [
        ['private data/sync instance',forbiddenConstructors],
        ['direct dataRuntime dependency',forbiddenRuntimeImport]
      ] as const){
        for(const match of source.matchAll(pattern)){
          const location=relative(process.cwd(),path).replace(/\\/g,'/');
          // Existing three one-shot AccountingContext HTTP clients handle
          // original cleanup, atomic voucher posting and receipt amendments.
          // Do not move financial code without validating each server contract.
          // Lock their exact count so a NEW independent transport fails CI.
          if(location==='src/context/AccountingContext.tsx' &&
             match[0]==='new LocalHttpSyncTransport('){
            legacyOneShotTransportCount++;
            continue;
          }
          const line=source.slice(0,match.index).split('\n').length;
          violations.push(`${location}:${line}: ${label}: ${match[0]}`);
        }
      }
    }
  }
  assert.ok(checked>20,'expected to inspect all production UI modules');
  assert.equal(legacyOneShotTransportCount,3,
    'Legacy audited one-shot transports changed; review before adding or removing one');
  assert.deepEqual(violations,[],
    'UI data access must go via domain services / shared AccountingProvider; never create per-screen synchronization');
});
