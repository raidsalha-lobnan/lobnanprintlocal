// Reuse the locale rules across all rows, without caching any report data.
export const reportMoney=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}).format;
export const reportQuantity=new Intl.NumberFormat('en-US',{maximumFractionDigits:4}).format;
