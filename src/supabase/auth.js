import { supabase } from './config';

// Supabase OAuth is a same-window redirect (PKCE) — no popups, no third-party
// storage, so it works on GitHub Pages, Safari, and installed iOS PWAs alike
// (the three places the old Firebase popup/redirect combo kept breaking).

// Institute gate. The authoritative enforcement is Postgres RLS (email_ok()
// on every read/write); this constant is the CLIENT mirror so outsiders get a
// clean "not allowed" screen instead of an empty app + red banner. Admins are
// the intentional escape hatch — see the gate in App.jsx.
export const ALLOWED_EMAIL_DOMAIN = 'email.iimcal.ac.in';
export const emailAllowed = (email) =>
  (email || '').toLowerCase().endsWith('@' + ALLOWED_EMAIL_DOMAIN);

const mapUser = (u) => (u ? {
  uid: u.id,
  email: (u.email || '').toLowerCase(),
  displayName: u.user_metadata?.full_name || u.user_metadata?.name || u.email || '',
  isDemo: false,
} : null);

// cb(user) when signed in, cb(null) when signed out, cb(undefined) when a saved
// sign-in exists but the server can't be reached to renew it. That last case
// must not look like "signed out"; the library keeps trying and reports back.
export function subscribeAuth(cb) {
  const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
    const user = mapUser(session?.user || null);
    cb(!user && event === 'INITIAL_SESSION' && localStorage.getItem(supabase.auth.storageKey) ? undefined : user);
  });
  return () => subscription.unsubscribe();
}

// ── Come back to the link you opened ─────────────────
// Google always returns to the home page (the only address on the allow-list),
// so the page someone opened, like a competition shared on WhatsApp, is kept
// here while they sign in.
const RETURN_KEY = 'ct_returnTo';
const RETURN_FOR = 30 * 60000;
const base = import.meta.env.BASE_URL.replace(/\/$/, '');
const currentPath = () => window.location.pathname.replace(base, '') || '/';
function rememberPath() {
  // A cancelled sign-in lands on the home page: keep what was saved before.
  if (redirectError()) return;
  const path = currentPath() + window.location.search;
  localStorage.setItem(RETURN_KEY, JSON.stringify({ path, at: Date.now() }));
}
export function takeReturnPath() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(RETURN_KEY)); } catch { /* unreadable: ignore */ }
  localStorage.removeItem(RETURN_KEY);
  return saved?.path?.startsWith('/') && Date.now() - saved.at < RETURN_FOR && currentPath() === '/' ? saved.path : null;
}

export async function signInWithGoogle() {
  rememberPath();
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin + import.meta.env.BASE_URL,
      // hd biases the Google account chooser toward the institute domain. It is
      // only a hint (a determined user can still pick another account), so the
      // real block is the client gate + RLS — not this line.
      // select_account: after picking the wrong account, Google would otherwise
      // sign the same one in again without asking.
      queryParams: { hd: ALLOWED_EMAIL_DOMAIN, prompt: 'select_account' },
    },
  });
  if (error) throw error;
  // On success the browser navigates away; nothing to do here.
}

// Errors from a failed OAuth redirect land back in the URL (?error_description=…).
export function redirectError() {
  const params = new URLSearchParams(window.location.search + '&' + window.location.hash.replace(/^#/, ''));
  return params.get('error_description') || params.get('error') || '';
}

// Signs out this browser only (other phones and laptops stay signed in).
// Offline, nothing changes and the error says why.
export async function signOutUser() {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw error;
}
