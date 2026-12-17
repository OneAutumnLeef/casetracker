import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppData } from '../App';
import { Trophy, Calendar, Award, Users, Search, Layers, AlertCircle, Plus, Star, Heart, Check, Zap, Link2, Archive, UserPlus } from 'lucide-react';
import { queueUnstopRequest, queueLinkRequest, fetchArchivedCompetitions, teamsArray, errorText } from '../supabase/services';
import Modal from '../components/Modal';
import AnnouncementBanner from '../components/AnnouncementBanner';
import { deadlineInfo, formatDate, isOver, isFlagship, registrationClosed, byPriority } from '../utils';

const PAGE = 24; // cards per "Show more"
const STATUS_FILTERS = ['all', 'upcoming', 'open', 'ongoing', 'completed'];

// The list of every competition: /competitions, and the landing page for
// anyone whose name is not linked yet.
export default function Dashboard({ onAdd, landing = false }) {
  const { competitions, allTeams, requests, members, loading, viewMember } = useAppData();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [tag, setTag] = useState('all');
  const [forYou, setForYou] = useState(false);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => { setShown(PAGE); }, [search, filter, tag, forYou]);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [showAnyLinkModal, setShowAnyLinkModal] = useState(false);
  const [flash, setFlash] = useState('');
  const [archive, setArchive] = useState(null); // null = not loaded yet
  const [archiveBusy, setArchiveBusy] = useState(false);

  const toast = (msg) => { setFlash(msg); setTimeout(() => setFlash(''), 4500); };

  // Old completed comps are archived out of the live listener; fetch them
  // once, only when someone actually opens the Completed tab.
  const loadArchive = async () => {
    setArchiveBusy(true);
    try { setArchive(await fetchArchivedCompetitions()); }
    catch (e) { toast(errorText(e, 'Could not load the older seasons. Please try again.')); }
    setArchiveBusy(false);
  };
  const visibleComps = useMemo(() => {
    if (filter !== 'completed' || !archive) return competitions;
    const liveIds = new Set(competitions.map((c) => c.id));
    return [...competitions, ...archive.filter((c) => !liveIds.has(c.id))];
  }, [competitions, archive, filter]);

  const allTags = useMemo(
    () => {
      const tags = new Set(competitions.flatMap((c) => c.tags || []));
      const flag = tags.delete('Flagship') ? ['Flagship'] : [];
      const job = tags.delete('PPI/PPO') ? ['PPI/PPO'] : []; // next to Flagship
      return ['all', ...flag, ...job, ...Array.from(tags).sort()];
    },
    [competitions],
  );

  // Precomputed maps — statusFor/teamsFor were O(teams) per card per render,
  // which hurts at batch scale.
  const teamsByComp = useMemo(() => {
    const map = {};
    allTeams.forEach((t) => { (map[t.competitionId] ||= []).push(t); });
    return map;
  }, [allTeams]);
  const myTeamByComp = useMemo(() => {
    if (!viewMember) return {};
    const map = {};
    allTeams.forEach((t) => { if (t.memberIds?.includes(viewMember.id)) map[t.competitionId] ||= t; });
    return map;
  }, [allTeams, viewMember]);

  const statusFor = (c) => {
    if (!viewMember) return null;
    // Archived comps aren't in the live allTeams flatten — read their own doc.
    const team = myTeamByComp[c.id]
      || (c.archived ? teamsArray(c).find((t) => t.memberIds?.includes(viewMember.id)) : null)
      || null;
    return { interested: (c.interestedIds || []).includes(viewMember.id), team, registered: !!team?.registered };
  };

  const isDone = isOver;
  const completedCount = competitions.filter(isDone).length;

  const filtered = visibleComps.filter((c) => {
    const q = search.toLowerCase();
    if (q && !c.name?.toLowerCase().includes(q) && !c.organizer?.toLowerCase().includes(q)) return false;
    if (tag !== 'all' && !(c.tags || []).includes(tag)) return false;
    // Completed comps are hidden everywhere except the "Completed" filter.
    if (filter === 'completed') { if (!isDone(c) && !c.archived) return false; }
    else {
      if (isDone(c)) return false;
      if (filter !== 'all' && c.status !== filter) return false;
      // Closed to new entries but still running: only worth showing in the
      // main list to people who are in it. The Ongoing filter shows them all.
      if (filter === 'all' && !q && registrationClosed(c)) {
        const st = statusFor(c);
        if (!st?.team && !st?.interested) return false;
      }
    }
    if (forYou && viewMember) { const st = statusFor(c); if (!st.interested && !st.team) return false; }
    return true;
  }).sort(filter === 'completed' ? (a, b) => (b.deadline || '').localeCompare(a.deadline || '') : byPriority);

  const stats = {
    total: competitions.length - completedCount,
    live: competitions.filter((c) => (c.status === 'ongoing' || c.status === 'open') && !isDone(c)).length,
    members: members.length,
    teams: allTeams.length,
  };

  const teamsFor = (c) => teamsByComp[c.id] || (c.archived ? teamsArray(c) : []);

  // Things the viewing member should act on: soon deadlines where they're
  // interested or on a team but not yet registered.
  const attention = viewMember
    ? competitions.map((c) => ({ c, st: statusFor(c), dl: deadlineInfo(c.deadline) }))
      .filter(({ c, st, dl }) => dl.tone === 'soon' && c.status !== 'completed' && (st.interested || st.team) && !st.registered)
      .sort((a, b) => (a.dl.days ?? 99) - (b.dl.days ?? 99))
    : [];

  // People waiting for an answer from one of my teams.
  const waiting = viewMember
    ? allTeams.filter((t) => t.memberIds?.includes(viewMember.id))
      .map((t) => ({ t, n: requests.filter((r) => r.teamId === t.id && r.direction === 'request').length }))
      .filter(({ n }) => n > 0)
    : [];

  return (
    <div className="animate-fade-up">
      <AnnouncementBanner />
      <div className="page-header">
        <h1 className="hero-title">{landing ? 'Overview.' : 'Competitions.'}</h1>
        <p>Every case competition, every team, one place. Pick a competition to build or join a team.</p>
      </div>

      <div className="stat-strip">
        {[
          { v: stats.live, l: 'Live now' },
          { v: stats.total, l: 'Competitions' },
          { v: stats.members, l: 'Community' },
          { v: stats.teams, l: 'Teams formed' },
        ].map((s, i) => (
          <div key={i} className="stat-cell">
            <div className="stat-value">{loading ? '…' : s.v}</div>
            <div className="stat-label">{s.l}</div>
          </div>
        ))}
      </div>

      {attention.length + waiting.length > 0 && (
        <div className="attention">
          <div className="attention-head"><Zap size={16} /> Needs your attention</div>
          <div className="attention-list">
            {waiting.map(({ t, n }) => (
              <Link key={t.id} to={`/competition/${t.competitionId}`} className="attention-row">
                <span className="deadline-tag soon"><UserPlus size={12} /> {n} to answer</span>
                <span className="attention-name">{t.name}</span>
                <span className="attention-todo">{n === 1 ? 'Wants to join' : 'Want to join'}</span>
              </Link>
            ))}
            {attention.map(({ c, st, dl }) => (
              <Link key={c.id} to={`/competition/${c.id}`} className="attention-row">
                <span className={`deadline-tag ${dl.tone}`}><Calendar size={12} /> {dl.label}</span>
                <span className="attention-name">{c.name}</span>
                <span className="attention-todo">{!st.team ? 'No team yet' : 'Not registered'}</span>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="toolbar">
        <div className="search-bar">
          <Search size={18} />
          <input className="form-input" placeholder="Search competitions or organizers…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="filters">
          {viewMember && (
            <button className={`filter-chip${forYou ? ' active' : ''}`} onClick={() => setForYou((v) => !v)}>
              <Star size={13} /> For {viewMember.name.split(' ')[0]}
            </button>
          )}
          {STATUS_FILTERS.map((f) => (
            <button key={f} className={`filter-chip${filter === f ? ' active' : ''}`} onClick={() => setFilter(f)}>
              {f === 'all' ? 'Active' : f.charAt(0).toUpperCase() + f.slice(1)}
              {f === 'completed' && completedCount > 0 ? ` (${completedCount})` : ''}
            </button>
          ))}
        </div>
        <div className="toolbar-spacer" />
        <button className="btn btn-secondary" onClick={() => setShowLinkModal(true)} title="Add a competition from an Unstop URL">
          <Link2 size={15} /> Add by link
        </button>
        <button className="btn btn-secondary" onClick={() => setShowAnyLinkModal(true)} title="Add a competition from any other website link">
          <Zap size={15} /> Add any link
        </button>
      </div>

      {allTags.length > 1 && (
        <div className="filters" style={{ marginBottom: 28 }}>
          {allTags.map((t) => (
            <button key={t} className={`filter-chip subtle${tag === t ? ' active' : ''}`} onClick={() => setTag(t)}>
              {t === 'all' ? 'All themes' : t}
            </button>
          ))}
        </div>
      )}

      {filter === 'completed' && (
        <div className="archive-bar">
          <p className="muted sm">Finished and closed competitions. They don’t show in the main list.</p>
          {archive === null && (
            <button className="btn btn-secondary slim" onClick={loadArchive} disabled={archiveBusy}>
              <Archive size={14} /> {archiveBusy ? 'Loading…' : 'Load older seasons'}
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="comp-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="comp-card skeleton" />)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-card">
          <Trophy size={44} />
          <h3>{forYou && viewMember ? `Nothing for ${viewMember.name.split(' ')[0]} yet` : 'No competitions match'}</h3>
          <p>{forYou && viewMember ? 'Flag interest or join a team from any competition.' : 'Try clearing filters, or add a new competition.'}</p>
          {!(forYou && viewMember) && <button className="btn btn-primary" onClick={onAdd}><Plus size={16} /> Add competition</button>}
        </div>
      ) : (
        <div className="comp-grid">
          {filtered.slice(0, shown).map((c) => {
            const teams = teamsFor(c);
            const dl = deadlineInfo(c.deadline);
            const st = statusFor(c);
            const interestedCount = c.interestedIds?.length || 0;
            return (
              <Link key={c.id} to={`/competition/${c.id}`} className="comp-card">
                <div className="comp-img-wrapper">
                  {c.imageUrl
                    ? <img className="comp-img" src={c.imageUrl} alt={c.name} loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                    : <Trophy size={40} color="var(--text-muted)" />}
                  <span className={`status-pill ${c.status || 'upcoming'}`}>{c.status || 'upcoming'}</span>
                  {isFlagship(c) && !c.unconfirmed && <span className="status-pill flagship"><Star size={11} /> Flagship</span>}
                  {c.unconfirmed && <span className="status-pill warn"><AlertCircle size={11} /> unconfirmed</span>}
                </div>

                <div className="comp-content">
                  <h3 className="card-title">{c.name}</h3>
                  {c.organizer && <p className="comp-org">{c.organizer}</p>}

                  {st && (st.interested || st.team) && (
                    <div className="you-row">
                      {st.registered ? <span className="status-chip registered"><Check size={12} /> Registered</span>
                        : st.team ? <span className="status-chip pending"><Users size={12} /> {st.team.name}</span>
                          : <span className="status-chip interested"><Star size={12} /> You're interested</span>}
                    </div>
                  )}

                  {(c.tags || []).some((t) => t !== 'Flagship') && (
                    <div className="tag-row">
                      {c.tags.filter((t) => t !== 'Flagship').map((t) => <span key={t} className="theme-tag">{t}</span>)}
                    </div>
                  )}

                  <div className="comp-meta">
                    <span className="badge"><Users size={12} /> {c.isIndividual ? 'Individual' : (c.teamSizeLabel || c.teamSize || '?')}</span>
                    {c.rounds > 0 && <span className="badge"><Layers size={12} /> {c.rounds} rounds</span>}
                    {c.prize && c.prize !== 'TBA' && <span className="badge strong"><Award size={12} /> {c.prize}</span>}
                  </div>

                  <div className="comp-footer">
                    <span className={`deadline-tag ${dl.tone}`}>
                      <Calendar size={12} /> {!c.deadline ? 'No deadline' : registrationClosed(c) ? 'Registration closed' : `${formatDate(c.deadline, { day: 'numeric', month: 'short' })} · ${dl.label}`}
                    </span>
                    <span className="teams-count">
                      {interestedCount > 0 && <span className="interest-count"><Heart size={11} /> {interestedCount}</span>}
                      {!c.isIndividual && ` ${teams.length} team${teams.length !== 1 ? 's' : ''}`}
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
      {!loading && filtered.length > shown && (
        <div className="show-more">
          <button className="btn btn-secondary" onClick={() => setShown((n) => n + PAGE)}>
            Show more ({filtered.length - shown} left)
          </button>
        </div>
      )}

      {flash && <div className="toast">{flash}</div>}
      {showLinkModal && <AddByLinkModal competitions={competitions} onClose={() => setShowLinkModal(false)} onDone={toast} />}
      {showAnyLinkModal && <AddAnyLinkModal competitions={competitions} onClose={() => setShowAnyLinkModal(false)} onDone={toast} />}
    </div>
  );
}

// ── Request a competition by Unstop URL ──────────────
// The browser can't fetch Unstop (no CORS) and there's no server, so this
// queues the URL; the scheduled GitHub Action fetches and adds it. We do a
// cheap client-side duplicate check first from the already-loaded list.
function AddByLinkModal({ competitions, onClose, onDone }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    const u = url.trim();
    if (!u || busy) return;
    const id = (u.match(/-(\d+)(?:[/?#]|$)/) || u.match(/^(\d+)$/) || [])[1];
    if (id && competitions.some((c) => String(c.unstopId) === id || (c.externalLink || '').includes(`-${id}`))) {
      onDone('That competition is already in the tracker.');
      onClose();
      return;
    }
    setBusy(true); setError('');
    try {
      await queueUnstopRequest(u);
      onDone('Thanks. It should show up within an hour.');
      onClose();
    } catch (e) {
      setError(errorText(e, 'The link was not sent. Please try again.'));
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} title="Add from Unstop link">
      <div className="form-grid">
        <p className="muted sm">
          Paste the link of any competition on Unstop. Short <code>unstop.com/o/…</code> links work too.
          Within an hour it is added for everyone, with its name, prize, team size and deadline.
        </p>
        <div className="form-group">
          <label className="form-label">Unstop link</label>
          <input
            className="form-input" placeholder="https://unstop.com/competitions/…" value={url} autoFocus
            onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </div>
        {error && <p className="sm" style={{ color: 'var(--red)' }}>{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={submit} disabled={busy || !url.trim()}>
          {busy ? 'Sending…' : 'Add it'}
        </button>
      </div>
    </Modal>
  );
}

// ── Request a competition by ANY website link ────────
// Same queue as Add-by-link; the scheduled sync routes non-Unstop URLs to the
// generic web parser (schema.org / OpenGraph + per-site adapters like
// insidekampus). Details are best-effort, so the result lands flagged
// `unconfirmed` for a human to confirm/complete via the edit form.
function AddAnyLinkModal({ competitions, onClose, onDone }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    const u = url.trim();
    if (!u || busy) return;
    let host;
    try { host = new URL(u).hostname.replace(/^www\./i, '').toLowerCase(); }
    catch { setError('That doesn’t look like a link. It should start with https://'); return; }
    if (/(^|\.)unstop\.com$/.test(host)) {
      setError('That’s an Unstop link. Use “Add by link” instead.');
      return;
    }
    if (/forms/.test(u) && /(docs\.google\.com|forms\.gle|google\.com)$/.test(host)) {
      setError('A Google Form has no details we can read. Use “New competition” and type them in.');
      return;
    }
    // Cheap client-side dup check against the links already loaded.
    if (competitions.some((c) => (c.externalLink || '').trim() === u)) {
      onDone('That competition is already in the tracker.');
      onClose();
      return;
    }
    setBusy(true); setError('');
    try {
      await queueLinkRequest(u);
      onDone('Thanks. It should show up within an hour, marked “unconfirmed”.');
      onClose();
    } catch (e) {
      setError(errorText(e, 'The link was not sent. Please try again.'));
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} title="Add from any link">
      <div className="form-grid">
        <p className="muted sm">
          Paste a competition page from <strong>any</strong> site (not Unstop, not a Google Form).
          Within an hour we read what we can from it and add it, marked <strong>“unconfirmed”</strong>.
          Please check the details then, and fix them with Edit competition.
        </p>
        <p className="muted sm">
          Some sites can’t be read. If yours doesn’t show up, add it with New competition.
        </p>
        <div className="form-group">
          <label className="form-label">Competition link</label>
          <input
            className="form-input" placeholder="https://insidekampus.com/competition/…" value={url} autoFocus
            onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </div>
        {error && <p className="sm" style={{ color: 'var(--red)' }}>{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={submit} disabled={busy || !url.trim()}>
          {busy ? 'Sending…' : 'Add it'}
        </button>
      </div>
    </Modal>
  );
}
