/**
 * Read the built Vite entry page's stylesheet links regardless of
 * attribute ordering. CSS must still pass the caller's local-path,
 * extension, and required report-selector checks before it is trusted.
 */
export function builtStylesheetHrefs(html){
 return [...String(html).matchAll(/<link\b[^>]*>/gi)]
  .map(match=>match[0])
  .filter(tag=>/\srel\s*=\s*(['"])stylesheet\1/i.test(tag))
  .map(tag=>tag.match(/\shref\s*=\s*(['"])([^'"]+)\1/i)?.[2])
  .filter(Boolean);
}

/** Vite can dynamically import the main app from entry.ts, so its compiled
 * CSS appears in dist/assets but not necessarily in dist/index.html. */
export function reportBuildStylesheetHrefs(html,assetFiles=[]){
 const bundled=assetFiles.filter(name=>/^[A-Za-z0-9_.-]+\.css$/.test(name))
  .map(name=>'/assets/'+name);
 return [...new Set([...builtStylesheetHrefs(html),...bundled])];
}
