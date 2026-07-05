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

export function subscribeAuth(cb) {
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    cb(mapUser(session?.user || null));
  });
  return () => subscription.unsubscribe();
}

export async function signInWithGoogle() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin + import.meta.env.BASE_URL,
      // hd biases the Google account chooser toward the institute domain. It is
      // only a hint (a determined user can still pick another account), so the
      // real block is the client gate + RLS — not this line.
      queryParams: { hd: ALLOWED_EMAIL_DOMAIN },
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

export const signOutUser = () => supabase.auth.signOut();
