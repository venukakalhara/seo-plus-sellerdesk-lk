import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import {supabaseConfig} from './src/supabase-config.mjs';

export default defineConfig(({command,mode})=>{
  if(command==='build'){
    const config=supabaseConfig(loadEnv(mode,'.','VITE_'));
    if(!config.configured)throw new Error('Supabase configuration missing or invalid. '+config.error);
  }
  return {
    plugins: [react()],
    build: { rollupOptions: { output: { manualChunks: { supabase: ['@supabase/supabase-js'] } } } },
  };
});
