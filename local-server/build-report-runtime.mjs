// Run after the current revision's Vite build. Reuse the actual built CSS,
// not a separately maintained report stylesheet, and rebuild React SSR.
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {reportBuildStylesheetHrefs} from './report-css-hrefs.mjs';
const root=path.resolve(import.meta.dirname,'..');
const dist=path.join(root,'dist');
const runtime=process.env.LOBNAN_REPORT_RUNTIME_DIR||path.join(import.meta.dirname,'node_modules','.lobnan-report-runtime');
const index=await fs.readFile(path.join(dist,'index.html'),'utf8');
const assetFiles=await fs.readdir(path.join(dist,'assets')).catch(()=>[]);
const hrefs=reportBuildStylesheetHrefs(index,assetFiles);
if(!hrefs.length)throw Error('APPLICATION_CSS_NOT_FOUND_BUILD_VITE_FIRST');
const mime={'.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml'};
let css='';
for(const href of hrefs){
 const file=path.resolve(dist,href.replace(/^\/|^\.\//,''));
 if(!file.startsWith(dist+path.sep)||!file.endsWith('.css'))throw Error('APPLICATION_CSS_PATH_INVALID');
 let part=await fs.readFile(file,'utf8');
 const urls=[...new Set([...part.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(m=>m[1]))];
 for(const url of urls){
  if(/^(data:|https?:|#)/i.test(url))continue;
  const asset=url.startsWith('/')?path.resolve(dist,url.slice(1)):path.resolve(path.dirname(file),url);
  const type=mime[path.extname(asset).toLowerCase()];
  if(!type||!asset.startsWith(dist+path.sep))continue;
  const bytes=await fs.readFile(asset).catch(()=>null);
  if(bytes)part=part.split(url).join('data:'+type+';base64,'+bytes.toString('base64'));
 }
 css+=part+'\n';
}
if(!css.includes('report-a4-container'))throw Error('APPLICATION_REPORT_CSS_MISSING');
await fs.mkdir(runtime,{recursive:true});
execFileSync(process.execPath,[path.join(import.meta.dirname,'report-ssr-build.mjs'),'--runtime'],{cwd:root,stdio:'inherit'});
await fs.writeFile(path.join(runtime,'report-styles.css'),css,'utf8');
const revision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
await fs.writeFile(path.join(runtime,'revision.txt'),revision+'\n','utf8');
console.log('REPORT_RUNTIME_SYNCED: '+revision);
