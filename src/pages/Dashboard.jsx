import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppData } from '../App';
import { Trophy, Calendar, Award, Users, Search, Layers, AlertCircle, Plus, Star, Heart, Check, Zap, Link2, Archive } from 'lucide-react';
import { queueUnstopRequest, queueLinkRequest, fetchArchivedCompetitions, teamsArray } from '../supabase/services';
import Modal from '../components/Modal';
import { deadlineInfo, formatDate, isOver, isFlagship, registrationClosed, byPriority } from '../utils';

const PAGE = 24; // cards per "Show more"
const STATUS_FILTERS = ['all', 'upcoming', 'open', 'ongoing', 'completed'];

export default function Dashboard({ onAdd }) {
  const { competitions, allTeams, members, loading, viewMember } = useAppData();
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
  const navigate = useNavigate();

  const toast = (msg) => { setFlash(msg); setTimeout(() => setFlash(''), 4500); };

  // Old completed comps are archived out of the live listener; fetch them
  // once, only when someone actually opens the Completed tab.
  const loadArchive = async () => {
    setArchiveBusy(true);
    setArchive(await fetchArchivedCompetitions());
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
      return ['all', ...flag, ...Array.from(tags).sort()];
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

  return (
    <div className="animate-fade-up">
      <div className="page-header">
        <h1 className="hero-title">Overview.</h1>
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
            <div className="stat-value">{s.v}</div>
            <div className="stat-label">{s.l}</div>
          </div>
        ))}
      </div>

      {attention.length > 0 && (
        <div className="attention">
          <div className="attention-head"><Zap size={16} /> Needs your attention</div>
          <div className="attention-list">
            {attention.map(({ c, st, dl }) => (
              <div key={c.id} className="attention-row" onClick={() => navigate(`/competition/${c.id}`)}>
                <span className={`deadline-tag ${dl.tone}`}><Calendar size={12} /> {dl.label}</span>
                <span className="attention-name">{c.name}</span>
                <span className="attention-todo">{!st.team ? 'No team yet' : 'Not registered'}</span>
              </div>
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
          <p className="muted sm">Archive — past &amp; closed competitions, hidden from the main view.</p>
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
              <article key={c.id} className="comp-card" onClick={() => navigate(`/competition/${c.id}`)}>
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
              </article>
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
      onDone('Requested — it’ll appear at the next auto-sync (usually within an hour).');
      onClose();
    } catch (e) {
      setError(e?.message === 'offline'
        ? 'Can’t reach the shared database right now — try again when online.'
        : 'Could not queue that link — try again.');
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} title="Add from Unstop link">
      <div className="form-grid">
        <p className="muted sm">
          Paste any Unstop competition URL — a full link or an <code>unstop.com/o/…</code> short link.
          The scheduled sync fetches its details (name, prize, team size, deadline) and adds it for everyone.
        </p>
        <div className="form-group">
          <label className="form-label">Unstop URL</label>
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
          {busy ? 'Requesting…' : 'Request add'}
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
    catch { setError('That doesn’t look like a valid URL — include https://'); return; }
    if (/(^|\.)unstop\.com$/.test(host)) {
      setError('That’s an Unstop link — use “Add by link” instead.');
      return;
    }
    if (/forms/.test(u) && /(docs\.google\.com|forms\.gle|google\.com)$/.test(host)) {
      setError('Google Forms have no competition details to read — add it manually via a competition’s Edit form.');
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
      onDone('Requested — it’ll be parsed at the next auto-sync (usually within an hour) and added flagged for review.');
      onClose();
    } catch (e) {
      setError(e?.message === 'offline'
        ? 'Can’t reach the shared database right now — try again when online.'
        : 'Could not queue that link — try again.');
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} title="Add from any link">
      <div className="form-grid">
        <p className="muted sm">
          Paste a competition page from <strong>any</strong> site (not Unstop, not a Google Form).
          The scheduled sync fetches it and reads what it can — name, organizer, deadline, prize, team size.
          It’s added <strong>flagged “unconfirmed”</strong> so you can confirm or fill in details in the edit form.
        </p>
        <p className="muted sm">
          Some sites render entirely in the browser and expose nothing to read server-side — those can’t be
          auto-parsed and you’ll see an error on the request; add them manually instead.
        </p>
        <div className="form-group">
          <label className="form-label">Competition URL</label>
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
          {busy ? 'Requesting…' : 'Request add'}
        </button>
      </div>
    </Modal>
  );
}
