import { useState } from 'react';
import { LogIn } from 'lucide-react';
import { signInWithGoogle, redirectError } from '../supabase/auth';

const friendly = (msg) => {
  const m = String(msg || '');
  if (/provider is not enabled|Unsupported provider/i.test(m)) {
    return 'Google sign-in is not enabled for this Supabase project yet — enable the Google provider under Authentication → Providers.';
  }
  if (/redirect/i.test(m) && /not allowed|invalid/i.test(m)) {
    return 'This site’s URL is not in the allowed redirect list — add it under Supabase → Authentication → URL Configuration.';
  }
  return m || 'Sign-in failed — please try again.';
};

export default function AuthScreen() {
  const [busy, setBusy] = useState(false);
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
          Case competitions and team building for the whole batch — one shared, live workspace.
        </p>
        <button className="btn btn-primary auth-btn" onClick={go} disabled={busy}>
          <LogIn size={17} /> {busy ? 'Redirecting…' : 'Continue with Google'}
        </button>
        {error && <p className="auth-error">{error}</p>}
        <p className="auth-note">
          Sign-in keeps the workspace to the batch and stops anonymous edits.
          Use the Google account you check most — you’ll link it to your name on the roster once inside.
        </p>
      </div>
    </div>
  );
}
