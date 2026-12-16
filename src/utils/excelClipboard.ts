/** Excel's plain-text clipboard is TSV. Only separators outside quoted fields
 * delimit cells. A literal, unmatched quote must not swallow later rows. */
export function parseExcelClipboard(raw:string):string[][] {
  const text=raw.replace(/\r\n?/g,'\n');
  const rows:string[][]=[];
  let row:string[]=[];
  const field=/"((?:[^"]|"")*)"(?=\t|\n|$)|([^\t\n]*)/y;
  let start=0;
  while(start<text.length){
    field.lastIndex=start;
    const match=field.exec(text)!;
    row.push(match[1]===undefined ? match[2] : match[1].replace(/""/g,'"'));
    const separator=text[field.lastIndex];
    start=field.lastIndex+1;
    if(separator==='\t'){
      if(start===text.length)row.push('');
    }else{
      rows.push(row);
      row=[];
    }
  }
  if(row.length)rows.push(row);
  return rows;
}
