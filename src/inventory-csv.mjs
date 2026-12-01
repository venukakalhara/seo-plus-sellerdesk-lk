export function inventoryCsv(rows) {
 const columns=['name','sku','barcode','category','stock_on_hand','low_stock_threshold','average_cost_cents','archived'];
 const cell=value=>{let s=String(value??'');if(/^[\s]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 return '\uFEFF'+[columns,...rows.map(row=>columns.map(k=>row[k]))].map(row=>row.map(cell).join(',')).join('\r\n');
}
export function downloadCsv(rows){const url=URL.createObjectURL(new Blob([inventoryCsv(rows)],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='inventory.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}

export function reportCsv(report,from,to){
 const values=[['Period from',from],['Period through',to],['Currency','LKR'],['Amounts','Integer cents'],['Sales after discounts',report.sales],['Discounts',report.discounts],['Credits',report.credits],['Net sales activity',report.sales-report.credits],['Customer payments',report.payments],['Refunds paid',report.refunds],['Net expenses',report.expenses],['Net supplier payments',report.supplier_payments],['Net money flow',report.payments-report.refunds-report.expenses-report.supplier_payments],['Outstanding now',report.outstanding_now],['Refunds due now',report.refunds_due_now],[],['Day','Orders','Sales cents','Discount cents'],...report.daily.map(d=>[d.day,d.orders,d.sales_cents,d.discount_cents])];
 return '\uFEFF'+values.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n');
}
export function downloadReport(report,from,to){const url=URL.createObjectURL(new Blob([reportCsv(report,from,to)],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='business-report.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
