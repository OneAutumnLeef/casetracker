import { useState, useEffect, useMemo, useRef, createContext, useContext, Suspense } from 'react';
import { Routes, Route, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  subscribeRoster, subscribeCompetitions, subscribeConfig, subscribeRequests, subscribeStatus, retryLoad, networkBack, catchUpSoon,
  reconcileSeedCompetitions, allTeamsOf, claimProfile, isDemoMode, demoUser, isAdminUser, APP_VERSION, errorText,
} from './supabase/services';
import { subscribeAuth, takeReturnPath, emailAllowed, signOutUser, ALLOWED_EMAIL_DOMAIN } from './supabase/auth';
import { inBatch } from './utils';
import {
  X, WifiOff, ShieldAlert, HardDrive, RefreshCw, CloudOff, Plus, Home, Trophy, CalendarDays, Users, HelpCircle, BookOpen, ShieldCheck, MoreHorizontal, LayoutGrid, MousePointer2, Play,
} from 'lucide-react';
import Dashboard from './pages/Dashboard';
import MembersPage from './pages/MembersPage';
import CompetitionPage from './pages/CompetitionPage';
import MySeason from './pages/MySeason';
import TeamPage from './pages/TeamPage';
// Loaded when opened: they carry the season map.
const PlaybookPage = lazyPage(() => import('./pages/PlaybookPage'));
const SeasonPage = lazyPage(() => import('./pages/SeasonPage'));
// The guided tour and the film player load only when someone opens them.
const Tour = lazyOverlay(() => import('./tour/Tour'));
const FilmPlayer = lazyOverlay(() => import('./film/FilmPlayer'));
const TOUR_DONE = 'ct_tour_done';
import MemberProfile from './pages/MemberProfile';
import CalendarPage from './pages/CalendarPage';
import Instructions from './pages/Instructions';
import AdminPage from './pages/AdminPage';
import CompetitionFormModal from './components/CompetitionFormModal';
import AuthScreen from './components/AuthScreen';
import { Mark } from './components/Logo';
import { lazyOverlay, lazyPage } from './lazyPart';
import ClaimProfileModal from './components/ClaimProfileModal';
import AccountMenu from './components/AccountMenu';

export const AppContext = createContext();
export const useAppData = () => useContext(AppContext);

// With a linked name on the new database, "/" is My season and the list of
// competitions moves to /competitions. Everyone else lands on the list.
// `tab`: on a phone it sits in the bar at the bottom; the rest go under More.
const navFor = (season, upgraded) => [
  ...(season
    ? [{ to: '/', label: 'My season', short: 'Season', end: true, icon: Home, tab: true }, { to: '/competitions', label: 'Competitions', icon: Trophy, tab: true }]
    : [{ to: '/', label: 'Overview', end: true, icon: LayoutGrid, tab: true }]),
  { to: '/calendar', label: 'Calendar', icon: CalendarDays, tab: true },
  { to: '/members', label: 'Community', icon: Users, tab: true },
  { to: '/help', label: 'Help', icon: HelpCircle },
  // The season calendar is a link on the Playbook page, to keep the menu short.
  ...(upgraded ? [{ to: '/playbook', label: 'Playbook', icon: BookOpen }] : []),
];

export default function App() {
  const [user, setUser] = useState(undefined); // undefined = auth still resolving
  const [allMembers, setAllMembers] = useState([]); // every batch
  const [competitions, setCompetitions] = useState([]);
  const [config, setConfig] = useState(undefined); // undefined = loading, null = not bootstrapped
  const [requests, setRequests] = useState([]); // open requests to join, mine and my teams'
  const [status, setStatus] = useState({ mode: 'live', problem: null, load: 'loading', busy: false, live: true });
  const [unreachable, setUnreachable] = useState(false); // saved sign-in, but no server to renew it
  const [slow, setSlow] = useState(false); // still nothing on screen after a while
  const [online, setOnline] = useState(navigator.onLine);
  const [loading, setLoading] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showClaim, setShowClaim] = useState(false);
  const [claimDismissed, setClaimDismissed] = useState(() => sessionStorage.getItem('ct_claimDismissed') === '1');
  const [viewAsId, setViewAsId] = useState(''); // admin-only "view as" override
  const [tourOn, setTourOn] = useState(false); // the guided tour (UI only)
  const [filmOn, setFilmOn] = useState(false); // the launch film player
  const [paused, setPaused] = useState(false); // listener hygiene: detach when tab hidden
  const [, setTick] = useState(0); // heartbeat → keeps relative dates fresh
  const seededRef = useRef(false);
  const autoClaimTried = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => { setMobileOpen(false); }, [location]);
  useEffect(() => {
    if (!mobileOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMobileOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  // ── Auth ───────────────────────────────────────────
  useEffect(() => {
    if (isDemoMode()) { setUser(demoUser); return; }
    return subscribeAuth((u) => {
      setUnreachable(u === undefined);
      // The library reports the same sign-in again on every tab switch and
      // token refresh. Keep the old object then, so nothing reloads.
      setUser((old) => (old && u && old.uid === u.uid && old.email === u.email && old.displayName === u.displayName ? old : u));
    });
  }, []);
  const uid = user?.uid;

  // Back from Google: open the page the person was going to.
  useEffect(() => {
    if (!uid || isDemoMode()) return;
    const path = takeReturnPath();
    if (path) navigate(path, { replace: true });
  }, [uid, navigate]);

  // ── Listener hygiene ───────────────────────────────
  // Idle background tabs use up the limited realtime connections. Detach after
  // the tab has been hidden for 60s; coming back loads what changed meanwhile
  // (the old database: everything once more). A shorter look at another tab
  // changes nothing and loads nothing.
  // A tab left open on a screen nobody is using (a laptop at night) counts
  // too: after 15 minutes without a touch, click or key it lets go as well,
  // and the next touch brings it back. Coming back loads only what changed.
  useEffect(() => {
    let timer, idleTimer, idle = false, lastUse = 0;
    const IDLE = 15 * 60000;
    const idleSoon = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { idle = true; setPaused(true); }, IDLE);
    };
    const onVis = () => {
      clearTimeout(timer);
      if (document.hidden) { clearTimeout(idleTimer); timer = setTimeout(() => setPaused(true), 60000); }
      else { idle = false; setPaused(false); idleSoon(); }
    };
    const onUse = () => {
      if (idle) { idle = false; setPaused(false); }
      if (Date.now() - lastUse < 5000) return;
      lastUse = Date.now();
      idleSoon();
    };
    const uses = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'];
    document.addEventListener('visibilitychange', onVis);
    uses.forEach((e) => document.addEventListener(e, onUse, { passive: true, capture: true }));
    idleSoon();
    return () => {
      clearTimeout(timer); clearTimeout(idleTimer);
      document.removeEventListener('visibilitychange', onVis);
      uses.forEach((e) => document.removeEventListener(e, onUse, { capture: true }));
    };
  }, []);

  useEffect(() => {
    const on = () => { setOnline(true); networkBack(); };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // ── Data subscriptions (signed-in + visible only) ──
  useEffect(() => subscribeStatus(setStatus), []);
  useEffect(() => {
    if (!uid || paused) return;
    const unsubs = [
      subscribeRoster(setAllMembers),
      subscribeCompetitions((d) => { setCompetitions(d); setLoading(false); }),
      subscribeConfig((c) => setConfig(c)),
      subscribeRequests(setRequests),
    ];
    return () => unsubs.forEach((u) => u && u());
  }, [uid, paused]);

  // Lists and other whole-season pages are not live: moving between pages
  // loads what changed, at most every three minutes.
  useEffect(() => { catchUpSoon(); }, [location.pathname]);

  // Say something when the first load takes long, instead of a silent splash.
  const waiting = user === undefined || (!!uid && loading);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const id = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(id);
  }, [waiting]);

  // Seed reconcile: wait until BOTH comps and config have arrived, so the
  // dismissed-seed tombstones are respected. Runs once per session.
  useEffect(() => {
    if (seededRef.current || loading || config === undefined || !user) return;
    seededRef.current = true;
    reconcileSeedCompetitions(competitions, config?.dismissedSeedKeys || []);
  }, [loading, config, competitions, user]);

  // Re-render periodically (and on refocus) so "X days left" stays fresh.
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    const id = setInterval(bump, 60000);
    document.addEventListener('visibilitychange', bump);
    window.addEventListener('focus', bump);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', bump); window.removeEventListener('focus', bump); };
  }, []);

  // ── Identity ───────────────────────────────────────
  const allTeams = useMemo(() => allTeamsOf(competitions), [competitions]);
  const me = useMemo(() => (uid ? allMembers.find((m) => m.uid === uid) || null : null), [allMembers, uid]);
  // Pages work with the current batch. Looking people up by id uses allMembers.
  const currentBatch = config?.currentBatch || '';
  const members = useMemo(() => allMembers.filter((m) => inBatch(m, currentBatch, currentBatch)), [allMembers, currentBatch]);
  const isAdmin = isAdminUser(user, config);
  // Invites to me and people asking to join my teams: a count on the home tab.
  const waitingOnMe = useMemo(() => {
    if (!me) return 0;
    const mine = new Set(allTeams.filter((t) => t.memberIds?.includes(me.id)).map((t) => t.id));
    return requests.filter((r) => (r.direction === 'invite' ? r.memberId === me.id : mine.has(r.teamId))).length;
  }, [requests, allTeams, me]);

  // Auto-claim: roster entry pre-loaded with my email and not yet linked.
  useEffect(() => {
    if (!user || user.isDemo || me || autoClaimTried.current || !allMembers.length) return;
    const mine = allMembers.find((m) => !m.uid && m.email && m.email === (user.email || '').toLowerCase());
    if (mine) {
      autoClaimTried.current = true;
      claimProfile(mine.id).catch(() => {});
    }
  }, [user, me, allMembers]);

  // "Viewing as": yourself by default; admins may switch to anyone.
  const viewMember = (isAdmin && viewAsId ? allMembers.find((m) => m.id === viewAsId) : null) || me;
  const viewMemberId = viewMember?.id || '';
  const setViewMember = (id) => setViewAsId(id);

  const dismissClaim = () => { setClaimDismissed(true); sessionStorage.setItem('ct_claimDismissed', '1'); };

  // The guided tour: once on a first visit after signing in, and from Help or
  // More whenever someone asks. It only points; it never taps anything. It starts
  // by itself only on the two front pages, so it never pulls anyone away from a
  // team or competition link they just opened.
  useEffect(() => {
    if (!uid || loading || tourOn || showClaim) return undefined;
    let done = true;
    try { done = !!localStorage.getItem(TOUR_DONE); } catch { /* blocked storage: skip */ }
    if (done || !['/', '/competitions'].includes(location.pathname)) return undefined;
    const t = setTimeout(() => setTourOn('auto'), 1400);
    return () => clearTimeout(t);
  }, [uid, loading, showClaim, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  const startTour = () => { setMobileOpen(false); setTourOn(true); };
  const endTour = () => { setTourOn(false); try { localStorage.setItem(TOUR_DONE, '1'); } catch { /* fine */ } };

  const splash = <div className="auth-splash"><Mark size={48} className="mark-breathe" /> Loading…</div>;
  if (user === undefined) {
    if (!unreachable && !slow) return splash;
    return <div className="auth-screen"><LoadFailed busy={!unreachable} onRetry={() => window.location.reload()} /></div>;
  }
  if (user === null) {
    return <AuthScreen />;
  }

  // Institute gate: only @email.iimcal.ac.in accounts (or admins — the escape
  // hatch) may use the app. RLS enforces the same rule on the data; this is the
  // clean UX layer so an outsider sees a clear message, not an empty shell.
  // Admin status needs the config row, so while it's still resolving (and no
  // read has been rejected yet) we wait rather than flash the restricted screen.
  if (!user.isDemo && !emailAllowed(user.email) && !isAdmin) {
    if (config === undefined && status.problem === null) {
      return status.load === 'failed'
        ? <div className="auth-screen"><LoadFailed busy={status.busy} onRetry={retryLoad} /></div>
        : splash;
    }
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <h1>Wrong account</h1>
          <p className="auth-sub">
            You signed in as <strong>{user.email}</strong>. CaseTracker only works with your institute
            account, the one that ends in <strong>@{ALLOWED_EMAIL_DOMAIN}</strong>.
          </p>
          <SignOutButton />
        </div>
      </div>
    );
  }

  // Kill switch for stale tabs / installed PWAs after schema-changing deploys.
  // Admins can still open /admin, or a wrong number here would lock out
  // everybody, including the one person who could fix it.
  const outdated = Number(config?.minClientVersion || 0) > APP_VERSION;
  if (outdated && !(isAdmin && location.pathname === '/admin')) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <h1>Update required</h1>
          <p className="auth-sub">There is a newer version of CaseTracker. Reload the page to get it.</p>
          <button className="btn btn-primary auth-btn" onClick={() => window.location.reload()}>
            <RefreshCw size={16} /> Reload
          </button>
          {isAdmin && (
            <p className="auth-note">
              Still here after reloading? The minimum version may be set too high.{' '}
              <button className="link-btn" onClick={() => navigate('/admin')}>Open the admin page</button>
            </p>
          )}
        </div>
      </div>
    );
  }

  const banner = bannerFor({ status, online, loading, slow });
  const season = !!config?.upgraded && !!me;
  const NAV = navFor(season, !!config?.upgraded);
  const home = loading
    ? <div className="animate-fade-up" aria-busy="true"><div className="skeleton skel-title" /><div className="season-block skeleton" style={{ height: 180 }} /><div className="season-block skeleton" style={{ height: 120 }} /></div>
    : season ? <MySeason /> : <Dashboard landing onAdd={() => setShowAdd(true)} />;

  return (
    <AppContext.Provider value={{
      user, me, isAdmin, config, members, allMembers, currentBatch, competitions, allTeams, requests, loading,
      viewMember, viewMemberId, setViewMember, openClaim: () => setShowClaim(true),
      startTour, openFilm: () => { setMobileOpen(false); setFilmOn(true); },
    }}>
      <div className="app-layout">
        <header className="top-nav">
          <div className="nav-left">
            <NavLink to="/" className="logo">
              <Mark size={34} />
              <span>CaseTracker</span>
            </NavLink>
            <nav className="nav-links" aria-label="Main">
              {NAV.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
                  {n.label}
                  {n.end && waitingOnMe > 0 && <span className="nav-count" aria-label={`${waitingOnMe} waiting for you`}>{waitingOnMe}</span>}
                </NavLink>
              ))}
              {isAdmin && !user.isDemo && (
                <NavLink to="/admin" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>Admin</NavLink>
              )}
            </nav>
          </div>
          <div className="nav-right">
            <button className="btn btn-primary nav-add" onClick={() => setShowAdd(true)} aria-label="New competition" title="New competition">
              <Plus size={17} strokeWidth={2.4} /><span className="wide-only">New competition</span>
            </button>
            <AccountMenu onClaim={() => setShowClaim(true)} />
          </div>
        </header>

        {/* Phones: the main places sit under the thumb. The rest is under More. */}
        <nav className="tab-bar" aria-label="Main">
          {NAV.filter((n) => n.tab).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `tab-item${isActive ? ' active' : ''}`}>
              <span className="tab-icon"><n.icon size={21} />{n.end && waitingOnMe > 0 && <span className="tab-badge">{waitingOnMe}</span>}</span>
              <span className="tab-label">{n.short || n.label}</span>
            </NavLink>
          ))}
          <button className={`tab-item${mobileOpen || NAV.some((n) => !n.tab && location.pathname.startsWith(n.to)) || location.pathname.startsWith('/admin') ? ' active' : ''}`} onClick={() => setMobileOpen((o) => !o)} aria-expanded={mobileOpen} aria-controls="more-sheet">
            <span className="tab-icon">{mobileOpen ? <X size={21} /> : <MoreHorizontal size={21} />}</span>
            <span className="tab-label">More</span>
          </button>
        </nav>

        {mobileOpen && (
          <>
            <button className="sheet-scrim" aria-label="Close the menu" onClick={() => setMobileOpen(false)} />
            <nav className="more-sheet" id="more-sheet" aria-label="More">
              <div className="more-head" aria-hidden="true"><Mark size={30} /><span>CaseTracker</span></div>
              {NAV.filter((n) => !n.tab).map((n) => (
                <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `more-item${isActive ? ' active' : ''}`}>
                  <n.icon size={19} /> {n.label}
                </NavLink>
              ))}
              {isAdmin && !user.isDemo && (
                <NavLink to="/admin" className={({ isActive }) => `more-item${isActive ? ' active' : ''}`}><ShieldCheck size={19} /> Admin</NavLink>
              )}
              <button className="more-item" onClick={() => { setMobileOpen(false); setShowAdd(true); }}><Plus size={19} /> New competition</button>
              <button className="more-item" onClick={startTour}><MousePointer2 size={19} /> Take the tour</button>
              <button className="more-item" onClick={() => { setMobileOpen(false); setFilmOn(true); }}><Play size={19} /> Watch the film</button>
            </nav>
          </>
        )}

        <div className="banner-stack">
          {banner && (
            <div className={`app-banner ${banner.tone}`}>
              {banner.icon} <span>{banner.text}</span>
              {banner.retry && (
                <button className="banner-btn" onClick={retryLoad} disabled={status.busy}>
                  <RefreshCw size={13} /> {status.busy ? 'Trying…' : banner.retry}
                </button>
              )}
            </div>
          )}
          {!me && allMembers.length > 0 && !claimDismissed && (
            <div className="app-banner claim">
              <span>Pick your name from the batch list to join teams and see your own deadlines.</span>
              <span className="banner-actions">
                <button className="banner-btn strong" onClick={() => setShowClaim(true)}>Find my name</button>
                <button className="banner-btn" onClick={dismissClaim}>Later</button>
              </span>
            </div>
          )}
        </div>

        <main className="main-content">
          {/* Nothing to show and the load failed: say so, never an empty app. */}
          {loading && status.load === 'failed' ? (
            status.problem !== 'blocked' && <LoadFailed busy={status.busy} onRetry={retryLoad} />
          ) : (
            <Routes>
              <Route path="/" element={home} />
              <Route path="/competitions" element={<Dashboard onAdd={() => setShowAdd(true)} />} />
              <Route path="/team/:id" element={<TeamPage />} />
              <Route path="/playbook" element={<Suspense fallback={null}><PlaybookPage /></Suspense>} />
              <Route path="/playbook/:key" element={<Suspense fallback={null}><PlaybookPage /></Suspense>} />
              <Route path="/season" element={<Suspense fallback={null}><SeasonPage /></Suspense>} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/members" element={<MembersPage />} />
              <Route path="/competition/:id" element={<CompetitionPage />} />
              <Route path="/member/:id" element={<MemberProfile />} />
              <Route path="/help" element={<Instructions />} />
              <Route path="/admin" element={<AdminPage />} />
            </Routes>
          )}
        </main>
      </div>

      {showAdd && <CompetitionFormModal onClose={() => setShowAdd(false)} />}
      {showClaim && <ClaimProfileModal onClose={() => setShowClaim(false)} />}
      {tourOn && <Suspense fallback={null}><Tour onClose={endTour} onFail={() => setTourOn(false)} quiet={tourOn === 'auto'} season={season} /></Suspense>}
      {filmOn && <Suspense fallback={null}><FilmPlayer onClose={() => setFilmOn(false)} /></Suspense>}
    </AppContext.Provider>
  );
}

function SignOutButton() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setError('');
    try { await signOutUser(); } catch (e) { setError(errorText(e, 'You are still signed in. Please try again.')); }
    setBusy(false);
  };
  return (
    <>
      <button className="btn btn-primary auth-btn" onClick={go} disabled={busy}>{busy ? 'Signing out…' : 'Sign out and use that one'}</button>
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  );
}

function LoadFailed({ busy, onRetry }) {
  return (
    <div className="empty-card load-failed">
      <CloudOff size={44} />
      <h3>Can’t reach CaseTracker</h3>
      <p>Nothing is lost. Your internet may be slow, or the server may be busy. We keep trying by ourselves.</p>
      <button className="btn btn-primary" onClick={onRetry} disabled={busy}>
        <RefreshCw size={16} /> {busy ? 'Trying…' : 'Try now'}
      </button>
    </div>
  );
}

function bannerFor({ status, online, loading, slow }) {
  if (status.mode === 'demo') {
    return { tone: 'demo', icon: <HardDrive size={14} />, text: 'Demo mode. There is no shared database, so everything stays on this device.' };
  }
  if (status.problem === 'blocked') {
    return {
      tone: 'error', icon: <ShieldAlert size={14} />, retry: 'Try again',
      text: 'Your account can’t see the batch’s data. Sign out and in again with your institute account. If that doesn’t help, ask an admin.',
    };
  }
  if (!online) {
    return { tone: 'info', icon: <WifiOff size={14} />, text: 'You’re offline. You can look around, but changes won’t save until you’re back online.' };
  }
  if (status.load === 'failed' && !loading) {
    return { tone: 'info', icon: <CloudOff size={14} />, retry: 'Try now', text: 'Can’t reach CaseTracker right now. What you see may be old. We keep trying.' };
  }
  if (loading && slow && status.load !== 'failed') {
    return { tone: 'demo', icon: <CloudOff size={14} />, text: 'Still loading. Your internet may be slow.' };
  }
  if (!status.live && !loading) {
    return { tone: 'demo', icon: <CloudOff size={14} />, retry: 'Refresh', text: 'Live updates are paused. Changes by others may show up late.' };
  }
  return null;
}
