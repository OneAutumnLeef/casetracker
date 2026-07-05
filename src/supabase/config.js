import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Demo mode (no env config): the app runs entirely on a localStorage store —
// services.js short-circuits every call before this (null) client is touched.
export const isConfigured = !!url && !!anonKey;

export const supabase = isConfigured
  ? createClient(url, anonKey, {
      auth: {
        flowType: 'pkce', // full-page redirect OAuth — works on GitHub Pages and inside installed PWAs
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
