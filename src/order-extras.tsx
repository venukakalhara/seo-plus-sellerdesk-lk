import {printedName,billLanguage} from './product-names';
import {logoData} from './business-logo';
import { useState, type FormEvent } from 'react';
import { rpc, message, type Order } from './lib';
import { Notice } from './ui';
import { documentHtml, type DocumentData } from './document-html.mjs';

export function DocumentButton({ orderId, paymentId }: { orderId: string; paymentId?: string }) {
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function open() {
  setError(''); const view=window.open('','_blank');
  if(!view){setError('Allow pop-ups for this app to open the printable document.');return;}
  view.opener=null; view.document.title='Preparing document'; view.document.body.textContent='Loading your document…'; setBusy(true);
  try { const data=await rpc<DocumentData>('order_document',{p_order_id:orderId,p_payment_id:paymentId??null}); if(data.business?.logo_path){try{data.logo_data_url=await logoData(data.business.logo_path);}catch{setError('Document opened without the logo because the image could not be loaded. Retry to include the logo.');}} if(view.closed) return; view.document.open();view.document.write(documentHtml({...data,lines:data.lines.map(line=>({...line,description:printedName(line.description,billLanguage())}))}));view.document.close(); }
  catch(e){view.close();setError(message(e));}finally{setBusy(false);}
 }
 return <div className="document-action"><button type="button" disabled={busy} onClick={()=>void open()}>{busy?'Preparing…':paymentId?'Receipt PDF':'Invoice PDF'}</button>{error&&<Notice>{error}</Notice>}</div>;
}
export function DueDateEditor({ order,writable,saved }: {order:Order;writable:boolean;saved:()=>void}) {
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[requestId]=useState(crypto.randomUUID());
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=new FormData(e.currentTarget);setBusy(true);setError('');try{await rpc('set_order_due_date',{p_order_id:order.id,p_expected_date:order.due_date??null,p_due_date:form.get('due_date')||null,p_request_id:requestId});saved();}catch(e){setError(message(e));}finally{setBusy(false);}}
 return <section className="order-progress"><h3>Fulfilment due date</h3>{error&&<Notice>{error}</Notice>}<form onSubmit={submit}><fieldset disabled={busy||!writable||order.fulfilment_status==='delivered'}><label>Due date · Sri Lanka<input type="date" name="due_date" min="2000-01-01" max="2100-12-31" defaultValue={order.due_date??''}/></label><p className="muted">Leave empty for no deadline. Delivered orders are excluded from reminders.</p><button disabled={busy||!writable||order.fulfilment_status==='delivered'}>{busy?'Saving…':'Save due date'}</button></fieldset></form></section>;
}
