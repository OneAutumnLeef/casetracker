import { useState, Suspense } from 'react';
import { useLocation } from 'react-router-dom';
import { LogIn, Play } from 'lucide-react';
import Flap from './Flap';
import { Mark } from './Logo';
import FilmLoop from '../film/FilmLoop';
import { FILM } from '../film/film';
import { lazyOverlay } from '../lazyPart';
import { signInWithGoogle, redirectError, ALLOWED_EMAIL_DOMAIN } from '../supabase/auth';

const FilmPlayer = lazyOverlay(() => import('../film/FilmPlayer'));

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
  const [film, setFilm] = useState(false);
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
    <div className="auth-screen signin">
      <section className="signin-film" aria-label="The CaseTracker film">
        <div className="film-head">
          <span className="film-tag">Now showing</span>
          <span className="film-title">The CaseTracker film</span>
        </div>
        <div className="signin-frame">
          <FilmLoop />
        </div>
        <button className="signin-watch" onClick={() => setFilm(true)}>
          <span className="signin-play" aria-hidden="true"><Play size={18} fill="currentColor" /></span>
          Watch the film <span className="signin-len">{FILM.length}, with sound</span>
        </button>
      </section>

      <main className="signin-panel">
        <Mark size={56} className="signin-mark" />
        <h1 className="signin-word">
          <span className="sr-only">CaseTracker</span>
          <Flap value="CASETRACKER" board="signin" decorative />
        </h1>
        <p className="auth-sub">
          {opening
            ? 'Sign in to open the competition you were sent.'
            : 'Case competitions open to the batch, the days left to register, and the teams forming for each one.'}
        </p>
        <p className="auth-account">
          Use your institute Google account: <strong>you@{ALLOWED_EMAIL_DOMAIN}</strong>
        </p>
        <button className="btn btn-primary auth-btn" onClick={go} disabled={busy}>
          <LogIn size={17} /> {busy ? 'Redirecting…' : 'Continue with Google'}
        </button>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <p className="auth-note">
          Personal Gmail accounts won’t work. After signing in, you pick your name from the batch list.
        </p>
      </main>
      {film && <Suspense fallback={null}><FilmPlayer onClose={() => setFilm(false)} /></Suspense>}
    </div>
  );
}
