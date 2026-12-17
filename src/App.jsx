import { useState, useEffect, useMemo, useRef, createContext, useContext } from 'react';
import { Routes, Route, NavLink, useLocation } from 'react-router-dom';
import {
  subscribeRoster, subscribeCompetitions, subscribeConfig, subscribeStatus, clearProblem,
  reconcileSeedCompetitions, allTeamsOf, claimProfile, isDemoMode, demoUser, isAdminUser, APP_VERSION,
} from './supabase/services';
import { subscribeAuth, emailAllowed, signOutUser, ALLOWED_EMAIL_DOMAIN } from './supabase/auth';
import { Menu, X, WifiOff, ShieldAlert, HardDrive, RefreshCw } from 'lucide-react';
import Dashboard from './pages/Dashboard';
import MembersPage from './pages/MembersPage';
import CompetitionPage from './pages/CompetitionPage';
import MemberProfile from './pages/MemberProfile';
import CalendarPage from './pages/CalendarPage';
import Instructions from './pages/Instructions';
import AdminPage from './pages/AdminPage';
import CompetitionFormModal from './components/CompetitionFormModal';
import AuthScreen from './components/AuthScreen';
import ClaimProfileModal from './components/ClaimProfileModal';
import AccountMenu from './components/AccountMenu';

export const AppContext = createContext();
export const useAppData = () => useContext(AppContext);

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/calendar', label: 'Calendar' },
  { to: '/members', label: 'Community' },
  { to: '/help', label: 'Help' },
];

export default function App() {
  const [user, setUser] = useState(undefined); // undefined = auth still resolving
  const [members, setMembers] = useState([]);
  const [competitions, setCompetitions] = useState([]);
  const [config, setConfig] = useState(undefined); // undefined = loading, null = not bootstrapped
  const [status, setStatus] = useState({ mode: 'live', problem: null });
  const [online, setOnline] = useState(navigator.onLine);
  const [loading, setLoading] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showClaim, setShowClaim] = useState(false);
  const [claimDismissed, setClaimDismissed] = useState(() => sessionStorage.getItem('ct_claimDismissed') === '1');
  const [viewAsId, setViewAsId] = useState(''); // admin-only "view as" override
  const [paused, setPaused] = useState(false); // listener hygiene: detach when tab hidden
  const [retryNonce, setRetryNonce] = useState(0); // banner "Retry" → resubscribe
  const [, setTick] = useState(0); // heartbeat → keeps relative dates fresh
  const seededRef = useRef(false);
  const autoClaimTried = useRef(false);
  const location = useLocation();

  useEffect(() => { setMobileOpen(false); }, [location]);

  // ── Auth ───────────────────────────────────────────
  useEffect(() => {
    if (isDemoMode()) { setUser(demoUser); return; }
    return subscribeAuth((u) => setUser(u || null));
  }, []);

  // ── Listener hygiene ───────────────────────────────
  // A batch of idle background tabs multiplies every doc change into billed
  // reads + egress. Detach all listeners after the tab has been hidden for
  // 60s; the persistent cache makes resubscribing on return cheap.
  useEffect(() => {
    let timer;
    const onVis = () => {
      clearTimeout(timer);
      if (document.hidden) timer = setTimeout(() => setPaused(true), 60000);
      else setPaused(false);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, []);

  useEffect(() => {
    const on = () => { setOnline(true); setRetryNonce((n) => n + 1); };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // ── Data subscriptions (signed-in + visible only) ──
  useEffect(() => subscribeStatus(setStatus), []);
  useEffect(() => {
    if (!user || paused) return;
    const unsubs = [
      subscribeRoster(setMembers),
      subscribeCompetitions((d) => { setCompetitions(d); setLoading(false); }),
      subscribeConfig((c) => setConfig(c)),
    ];
    return () => unsubs.forEach((u) => u && u());
  }, [user, paused, retryNonce]);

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
  const me = useMemo(
    () => (user && !user.isDemo ? members.find((m) => m.uid === user.uid) || null : null),
    [members, user],
  );
  const isAdmin = isAdminUser(user, config);

  // Auto-claim: roster entry pre-loaded with my email and not yet linked.
  useEffect(() => {
    if (!user || user.isDemo || me || autoClaimTried.current || !members.length) return;
    const mine = members.find((m) => !m.uid && m.email && m.email === (user.email || '').toLowerCase());
    if (mine) {
      autoClaimTried.current = true;
      claimProfile(mine.id).catch(() => {});
    }
  }, [user, me, members]);

  // "Viewing as": yourself by default; admins may switch to anyone.
  const viewMember = (isAdmin && viewAsId ? members.find((m) => m.id === viewAsId) : null) || me;
  const viewMemberId = viewMember?.id || '';
  const setViewMember = (id) => setViewAsId(id);

  const dismissClaim = () => { setClaimDismissed(true); sessionStorage.setItem('ct_claimDismissed', '1'); };
  const retry = () => { clearProblem(); setRetryNonce((n) => n + 1); };

  if (user === undefined) {
    return <div className="auth-splash"><span className="logo-icon" aria-hidden="true" /> Loading…</div>;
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
      return <div className="auth-splash"><span className="logo-icon" aria-hidden="true" /> Loading…</div>;
    }
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <h1>Access restricted</h1>
          <p className="auth-sub">
            CaseTracker is limited to <strong>@{ALLOWED_EMAIL_DOMAIN}</strong> accounts.
            You’re signed in as <strong>{user.email}</strong>, which isn’t one of them.
          </p>
          <button className="btn btn-primary auth-btn" onClick={() => signOutUser()}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  // Kill switch for stale tabs / installed PWAs after schema-changing deploys.
  if (config && Number(config.minClientVersion || 0) > APP_VERSION) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <h1>Update required</h1>
          <p className="auth-sub">A newer version of CaseTracker is live and this tab is too old to write safely.</p>
          <button className="btn btn-primary auth-btn" onClick={() => window.location.reload()}>
            <RefreshCw size={16} /> Reload
          </button>
        </div>
      </div>
    );
  }

  const banner = bannerFor({ status, online });

  return (
    <AppContext.Provider value={{
      user, me, isAdmin, config, members, competitions, allTeams, loading,
      viewMember, viewMemberId, setViewMember, openClaim: () => setShowClaim(true),
    }}>
      <div className="app-layout">
        <header className="top-nav">
          <div className="nav-left">
            <NavLink to="/" className="logo">
              <span className="logo-icon" aria-hidden="true" />
              <span>CaseTracker</span>
            </NavLink>
            <nav className="nav-links">
              {NAV.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
                  {n.label}
                </NavLink>
              ))}
              {isAdmin && !user.isDemo && (
                <NavLink to="/admin" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>Admin</NavLink>
              )}
            </nav>
          </div>
          <div className="nav-right">
            <button className="btn btn-primary" onClick={() => setShowAdd(true)}><span className="wide-only">New competition</span><span className="narrow-only">+ Add</span></button>
            <AccountMenu onClaim={() => setShowClaim(true)} />
            <button className="btn-icon mobile-only" onClick={() => setMobileOpen((o) => !o)} aria-label="Menu">
              {mobileOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </header>

        {mobileOpen && (
          <nav className="mobile-nav">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `mobile-nav-item${isActive ? ' active' : ''}`}>
                {n.label}
              </NavLink>
            ))}
            {isAdmin && !user.isDemo && (
              <NavLink to="/admin" className={({ isActive }) => `mobile-nav-item${isActive ? ' active' : ''}`}>Admin</NavLink>
            )}
          </nav>
        )}

        <div className="banner-stack">
          {banner && (
            <div className={`app-banner ${banner.tone}`}>
              {banner.icon} <span>{banner.text}</span>
              {banner.retry && <button className="banner-btn" onClick={retry}><RefreshCw size={13} /> Retry</button>}
            </div>
          )}
          {!me && !user.isDemo && members.length > 0 && !claimDismissed && (
            <div className="app-banner claim">
              <span>Who are you? Link your account to your roster entry to get your personalized view.</span>
              <button className="banner-btn strong" onClick={() => setShowClaim(true)}>This is me</button>
              <button className="banner-btn" onClick={dismissClaim}>Later</button>
            </div>
          )}
        </div>

        <main className="main-content">
          <Routes>
            <Route path="/" element={<Dashboard onAdd={() => setShowAdd(true)} />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/members" element={<MembersPage />} />
            <Route path="/competition/:id" element={<CompetitionPage />} />
            <Route path="/member/:id" element={<MemberProfile />} />
            <Route path="/help" element={<Instructions />} />
            <Route path="/admin" element={<AdminPage />} />
          </Routes>
        </main>
      </div>

      {showAdd && <CompetitionFormModal onClose={() => setShowAdd(false)} />}
      {showClaim && <ClaimProfileModal onClose={() => setShowClaim(false)} />}
    </AppContext.Provider>
  );
}

function bannerFor({ status, online }) {
  if (status.mode === 'demo') {
    return { tone: 'demo', icon: <HardDrive size={14} />, text: 'Demo mode — no shared database configured. Data stays on this device.' };
  }
  if (status.problem === 'blocked') {
    return {
      tone: 'error', icon: <ShieldAlert size={14} />, retry: true,
      text: 'Access blocked — your account can’t read/write the shared data. Check that you’re signed in, not banned, and your email matches the batch domain, then retry.',
    };
  }
  if (!online) {
    return { tone: 'info', icon: <WifiOff size={14} />, text: 'You’re offline — you can look around, but changes won’t save until you’re back online.' };
  }
  return null;
}
