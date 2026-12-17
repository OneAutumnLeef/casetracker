import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { LogIn } from 'lucide-react';
import { signInWithGoogle, redirectError, ALLOWED_EMAIL_DOMAIN } from '../supabase/auth';

const friendly = (msg) => {
  const m = String(msg || '');
  if (/provider is not enabled|Unsupported provider/i.test(m)) {
    return 'Google sign-in is not turned on for this app yet. Please tell an admin. (Supabase: Authentication, Providers, Google.)';
  }
  if (/redirect/i.test(m) && /not allowed|invalid/i.test(m)) {
    return 'This site’s address is not allowed to sign people in yet. Please tell an admin. (Supabase: Authentication, URL Configuration.)';
  }
  if (/failed to fetch|networkerror|load failed/i.test(m)) return 'Can’t reach the sign-in server. Check your internet and try again.';
  return m || 'Sign-in failed. Please try again.';
};

export default function AuthScreen() {
  const [busy, setBusy] = useState(false);
  const opening = useLocation().pathname.startsWith('/competition/');
  const [error, setError] = useState(() => (redirectError() ? friendly(redirectError()) : ''));

  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await signInWithGoogle(); // navigates away on success
    } catch (e) {
      setError(friendly(e?.message));
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-logo"><span className="logo-icon big" aria-hidden="true" /></div>
        <h1>CaseTracker</h1>
        <p className="auth-sub">
          {opening
            ? 'Sign in to open the competition you were sent.'
            : 'Every case competition and every team in your batch, in one place.'}
        </p>
        <p className="auth-account">
          Use your institute Google account: <strong>you@{ALLOWED_EMAIL_DOMAIN}</strong>
        </p>
        <button className="btn btn-primary auth-btn" onClick={go} disabled={busy}>
          <LogIn size={17} /> {busy ? 'Redirecting…' : 'Continue with Google'}
        </button>
        {error && <p className="auth-error">{error}</p>}
        <p className="auth-note">
          Personal Gmail accounts won’t work. After signing in, you pick your name from the batch list.
        </p>
      </div>
    </div>
  );
}
