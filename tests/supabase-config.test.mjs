import {test} from 'node:test';
import assert from 'node:assert/strict';
import {supabaseConfig} from '../src/supabase-config.mjs';
const url='https://example.supabase.co';
test('deployment config rejects missing values and placeholders',()=>{
 for(const env of [{},{VITE_SUPABASE_URL:url},{VITE_SUPABASE_URL:'https://YOUR_PROJECT.supabase.co',VITE_SUPABASE_ANON_KEY:'YOUR_PUBLISHABLE_OR_ANON_KEY'}])assert.equal(supabaseConfig(env).configured,false);
});
test('deployment config supports existing key and publishable alias with whitespace trimming',()=>{
 const old=supabaseConfig({VITE_SUPABASE_URL:' '+url+' ',VITE_SUPABASE_ANON_KEY:' sb_publishable_test '});assert.equal(old.configured,true);assert.equal(old.url,url);assert.equal(old.key,'sb_publishable_test');
 assert.equal(supabaseConfig({VITE_SUPABASE_URL:url,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'}).configured,true);
});
test('deployment config rejects malformed URLs and privileged keys',()=>{
 assert.equal(supabaseConfig({VITE_SUPABASE_URL:'invalid',VITE_SUPABASE_ANON_KEY:'test'}).configured,false);
 for(const key of ['sb_secret_test','eyJ.'+btoa(JSON.stringify({role:'service_role'}))+'.signature'])assert.equal(supabaseConfig({VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:key}).configured,false);
 const anon='eyJ.'+btoa(JSON.stringify({role:'anon'}))+'.signature';assert.equal(supabaseConfig({VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:anon}).configured,true);
});
