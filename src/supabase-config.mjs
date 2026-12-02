export function supabaseConfig(env) {
 const url=(env.VITE_SUPABASE_URL??'').trim();
 const key=(env.VITE_SUPABASE_PUBLISHABLE_KEY??'').trim()||(env.VITE_SUPABASE_ANON_KEY??'').trim();
 let error='';
 if(!url||!key||/YOUR_PROJECT|YOUR_PUBLISHABLE|YOUR_ANON|YOUR_SUPABASE/.test(url+' '+key))error='Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (or VITE_SUPABASE_PUBLISHABLE_KEY) in the deployment environment, then rebuild.';
 else {
  try{const parsed=new URL(url);if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash)throw new Error();}catch{error='VITE_SUPABASE_URL must be a valid HTTP(S) project URL.';}
  if(key.startsWith('sb_secret_'))error='Use a Supabase publishable/anon key in the browser, not a secret key.';
  if(key.startsWith('eyJ')){try{const payload=JSON.parse(atob(key.split('.')[1].replaceAll('-','+').replaceAll('_','/')));if(payload.role==='service_role')error='Use a Supabase publishable/anon key in the browser, not a service-role key.';}catch{error='The Supabase anon key is not a valid JWT. Copy the full public key again.';}}
 }
 return {url,key,error,configured:!error};
}
