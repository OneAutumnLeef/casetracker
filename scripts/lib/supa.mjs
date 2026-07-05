// Supabase access for the ops scripts (sync, migrate, backup, merge).
// Uses the SERVICE ROLE key — bypasses RLS; never ship it to a client.
//
// Env (or .env): SUPABASE_URL (or VITE_SUPABASE_URL) + SUPABASE_SERVICE_ROLE_KEY.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function dotenv() {
  try {
    const out = {};
    for (const line of readFileSync(join(root, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.+?)\s*$/);
      if (m) out[m[1]] = m[2];
    }
    return out;
  } catch { return {}; }
}

export function openSupa() {
  const env = { ...dotenv(), ...process.env };
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Set SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY (Supabase → Project settings → API → service_role).');
  }
  // The scripts never use realtime, but the SupabaseClient constructor
  // initializes a RealtimeClient unconditionally, which throws on Node <22
  // (no native WebSocket) unless a transport is supplied. `ws` satisfies it
  // — this connection is simply never opened.
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: WebSocket },
  });
}

export const ok = ({ data, error }) => { if (error) throw new Error(error.message || String(error)); return data; };

// PostgREST caps selects at 1000 rows — page through everything.
export async function fetchAllRows(build) {
  const PAGE = 1000;
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const rows = ok(await build().range(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export const isoDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const daysAgoIso = (n) => isoDate(new Date(Date.now() - n * 86400000));
