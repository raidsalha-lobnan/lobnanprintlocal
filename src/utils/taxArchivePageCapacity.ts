/** Count ordinary rows that fit the measured scrolling viewport. The final
 * partial page is still paginated normally; taller exceptional rows scroll. */
export function taxArchivePageCapacity(viewportHeight:number,headerHeight:number,rowHeight:number):number {
  if(!Number.isFinite(viewportHeight)||!Number.isFinite(headerHeight)||!Number.isFinite(rowHeight)||rowHeight<=0)return 1;
  return Math.max(1,Math.floor((viewportHeight-Math.max(0,headerHeight))/rowHeight));
}
