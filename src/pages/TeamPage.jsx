import { useEffect, useMemo, useState, lazy, Suspense } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Check, Crown, ExternalLink, Lock, LogIn, Mail, Plus, Send, Share2, Trash2, Users, X,
} from 'lucide-react';
import { useAppData } from '../App';
import {
  updateTeam, subscribeTasks, watchBoard, addTasks, updateTask, deleteTask, fetchLinks, addLink, deleteLink,
  answerRequest, cancelRequest, joinTeam, requestToJoin, mustAsk, errorText,
} from '../supabase/services';
import Avatar from '../components/Avatar';
import Seats from '../components/Seats';
import Countdown from '../components/Countdown';
import Timeline from '../components/Timeline';
import InviteModal from '../components/InviteModal';
import { WordPicker } from '../components/ProfileModal';
import { StageSelect, RoundStepper, NotesBox } from '../components/TeamBits';
import { FINAL_STAGES, usualSteps, whenText, istLocalInput, fromLocalInput } from '../nextUp';
import { SKILL_SUGGESTIONS, LOOKING_MAX, cleanList } from '../teammates';
import { formatDate, safeUrl, sectionLabel } from '../utils';

const FinishedNote = lazy(() => import('../components/SeasonSlots').then((m) => ({ default: m.FinishedNote })));

const KINDS = [
  { value: 'task', label: 'Task' }, { value: 'submission', label: 'Submission' },
  { value: 'meeting', label: 'Meeting' }, { value: 'round', label: 'Round' },
];
const LINK_LABELS = ['Deck', 'Drive', 'Submission form'];
const LINKS_MAX = 12;

// One team's own page. The people in it and admins see everything; anyone
// else sees what is on the competition page and can ask to join.
export default function TeamPage() {
  const { id } = useParams();
  const { competitions, config, me, isAdmin, loading } = useAppData();
  const found = useMemo(() => {
    for (const c of competitions) if (c.teams?.[id]) return { comp: c, team: { id, competitionId: c.id, ...c.teams[id] } };
    return null;
  }, [competitions, id]);
  // The team's competition is live while the page is open.
  const compId = found?.comp.id;
  useEffect(() => (compId ? watchBoard({ comps: [compId] }) : undefined), [compId]);

  if (loading) return <div className="animate-fade-up"><p className="muted">Loading…</p></div>;
  // The old database has no team pages: the competition page has the team.
  if (!config?.upgraded) return <Navigate to={found ? `/competition/${found.comp.id}` : '/competitions'} replace />;
  if (!found) {
    return (
      <div className="animate-fade-up">
        <Link to="/" className="back-link"><ArrowLeft size={16} /> My season</Link>
        <div className="empty-card"><Users size={44} /><h3>This team isn’t here any more</h3><p>It may have been deleted, or its competition is over.</p></div>
      </div>
    );
  }
  const inTeam = !!me && found.team.memberIds?.includes(me.id);
  return inTeam || isAdmin
    ? <TeamSpace comp={found.comp} team={found.team} inTeam={inTeam} />
    : <PublicTeam comp={found.comp} team={found.team} />;
}

// ── For the team and admins ──────────────────────────
function TeamSpace({ comp, team, inTeam }) {
  const { allMembers, members, requests, competitions } = useAppData();
  const [flash, setFlash] = useState('');
  const [inviting, setInviting] = useState(false);
  const [noteFor, setNoteFor] = useState(null);
  const toast = (msg, ms = 4000) => { setFlash(msg); setTimeout(() => setFlash(''), ms); };
  const showError = (e, fallback) => toast(errorText(e, fallback), 6000);
  const byId = useMemo(() => new Map(allMembers.map((m) => [m.id, m])), [allMembers]);
  const people = (team.memberIds || []).map((mid) => byId.get(mid)).filter(Boolean);
  const max = comp.teamSize || 0;
  const full = max > 0 && people.length >= max;

  const save = async (patch) => {
    try {
      await updateTeam(comp.id, team.id, patch);
      if (patch.stage && FINAL_STAGES.includes(patch.stage) && patch.stage !== team.stage) setNoteFor(patch.stage);
      return true;
    } catch (e) { showError(e); return false; }
  };

  const freeHere = useMemo(() => {
    const busy = new Set(Object.values(competitions.find((c) => c.id === comp.id)?.teams || {}).flatMap((t) => t.memberIds || []));
    return members.filter((m) => !busy.has(m.id));
  }, [competitions, comp.id, members]);
  const asking = requests.filter((r) => r.teamId === team.id && r.direction === 'request');
  const invited = requests.filter((r) => r.teamId === team.id && r.direction === 'invite');

  const shareText = [
    `${team.name} (${comp.name})`,
    team.lookingFor?.length ? `We are looking for: ${team.lookingFor.join(', ')}.` : 'We have a seat free.',
    comp.deadline ? `Registration closes ${formatDate(comp.deadline, { day: 'numeric', month: 'short' })}.` : '',
    `${window.location.origin}${import.meta.env.BASE_URL}competition/${comp.id}`,
  ].filter(Boolean).join('\n');

  return (
    <div className="animate-fade-up team-space">
      <Link to="/" className="back-link"><ArrowLeft size={16} /> My season</Link>

      <header className="space-head">
        <Link to={`/competition/${comp.id}`} className="space-comp">{comp.name}</Link>
        <h1 className="space-title">{team.name} {team.locked && <span className="locked-plate"><Lock size={14} /> Locked</span>}</h1>
        <div className="space-meta">
          <Countdown comp={comp} />
          <span className="space-berth">
            <Seats members={people} size={max} min={comp.teamSizeMin || 0} stampKey={inTeam ? team.id : undefined} />
            <span className="size-badge" aria-hidden="true">{people.length}{max > 0 ? `/${max}` : ''}</span>
          </span>
        </div>
        <div className="space-controls">
          <StageSelect team={team} save={save} />
          {comp.rounds > 0 && <RoundStepper value={team.round || 0} max={comp.rounds} save={save} />}
        </div>
        {!inTeam && <p className="muted sm">You are an admin, not in this team. You can see and change everything here.</p>}
      </header>

      {/* The stage just became final: what should next year's batch know? */}
      {noteFor && <Suspense fallback={null}><FinishedNote comp={comp} stage={noteFor} onClose={() => setNoteFor(null)} /></Suspense>}

      <div className="space-grid">
        <div className="space-main">
          <Tasks comp={comp} team={team} people={people} showError={showError} toast={toast} />

          {comp.timeline?.length > 0 && (
            <section className="space-block">
              <h2 className="space-block-title">Rounds</h2>
              <Timeline comp={comp} markNext />
            </section>
          )}

          <Links team={team} showError={showError} />

          <section className="space-block">
            <h2 className="space-block-title">Notes</h2>
            <p className="muted sm">Everyone can read these. Keep private things in tasks and links.</p>
            <NotesBox notes={team.notes} save={save} className="form-input" />
          </section>
        </div>

        <aside className="space-side">
          <section className="space-block">
            <h2 className="space-block-title">People</h2>
            <div className="space-people">
              {people.map((m) => (
                <div key={m.id} className="space-person">
                  <Avatar member={m} size={32} />
                  <div className="finder-body">
                    <Link to={`/member/${m.id}`} className="chip-name">{m.name}</Link>
                    <span className="chip-tags">{[sectionLabel(m.section), m.background === 'engineering' ? 'Eng' : 'Non-eng'].filter(Boolean).join(' · ')}</span>
                    {m.skills?.length > 0 && <div className="word-tags">{m.skills.slice(0, 5).map((w) => <span key={w} className="word-tag">{w}</span>)}</div>}
                  </div>
                  <button
                    className={`lead-btn${team.leadId === m.id ? ' on' : ''}`} title={team.leadId === m.id ? 'Lead' : 'Make lead'}
                    aria-label={`Make ${m.name} the lead`} aria-pressed={team.leadId === m.id} disabled={team.locked}
                    onClick={() => save({ leadId: team.leadId === m.id ? '' : m.id })}
                  ><Crown size={13} /></button>
                </div>
              ))}
            </div>
            {inTeam && !full && !team.locked && (
              <button className="btn btn-primary full" onClick={() => setInviting(true)}><Mail size={15} /> Invite someone</button>
            )}
            {asking.length > 0 && (
              <div className="team-requests">
                <span className="team-requests-head">Wants to join</span>
                {asking.map((r) => <RequestRow key={r.id} r={r} m={byId.get(r.memberId)} comp={comp} canAdd={!full && !team.locked} toast={toast} showError={showError} />)}
              </div>
            )}
            {invited.length > 0 && (
              <div className="space-invited">
                <span className="muted sm">Invited, waiting for an answer</span>
                {invited.map((r) => (
                  <div key={r.id} className="space-invite">
                    <span>{byId.get(r.memberId)?.name || 'Someone'}</span>
                    <button className="btn btn-ghost slim" onClick={() => cancelRequest(r).then(() => toast('Invite taken back.'), (e) => showError(e))}><X size={13} /> Take back</button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <LookingFor team={team} save={save} />

          <a className="btn btn-secondary full" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer">
            <Share2 size={15} /> Share on WhatsApp
          </a>
        </aside>
      </div>

      {inviting && (
        <InviteModal comp={comp} team={team} people={freeHere} onClose={() => setInviting(false)} onDone={(msg) => toast(msg)} />
      )}
      {flash && <div className="toast" role="status">{flash}</div>}
    </div>
  );
}

function RequestRow({ r, m, comp, canAdd, toast, showError }) {
  const [busy, setBusy] = useState(false);
  const reply = async (accept) => {
    setBusy(true);
    try {
      await answerRequest(comp.id, r, accept);
      toast(accept ? `${m?.name || 'They'} is in your team now.` : `You said no to ${m?.name || 'them'}.`);
      if (accept) { try { navigator.vibrate?.(12); } catch { /* no vibration here */ } }
    }
    catch (e) { showError(e, 'Your answer didn’t save. Please try again.'); setBusy(false); }
  };
  return (
    <div className="team-request">
      <div className="team-request-who">
        <Avatar member={m} size={26} />
        <Link to={`/member/${r.memberId}`} className="chip-name">{m?.name || 'Someone'}</Link>
      </div>
      {m?.skills?.length > 0 && <div className="word-tags">{m.skills.map((w) => <span key={w} className="word-tag">{w}</span>)}</div>}
      {r.message && <p className="team-request-note">{r.message}</p>}
      <div className="team-request-actions">
        <button className="btn btn-secondary slim" disabled={busy} onClick={() => reply(false)}>Decline</button>
        <button className="btn btn-primary slim" disabled={busy || !canAdd} onClick={() => reply(true)}>{busy ? 'Saving…' : 'Accept'}</button>
      </div>
    </div>
  );
}

// ── Tasks ────────────────────────────────────────────
function Tasks({ comp, team, people, showError, toast }) {
  const [tasks, setTasks] = useState(null); // null = loading
  const [loadError, setLoadError] = useState('');
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('task');
  const [due, setDue] = useState('');
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState(false);
  const now = Date.now();
  useEffect(() => subscribeTasks(team.id, (list) => { setLoadError(''); setTasks(list); }, (e) => setLoadError(errorText(e, 'Could not load the tasks.'))), [team.id]);

  const add = async (e) => {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await addTasks(team.id, [{ title: title.trim(), kind, due: fromLocalInput(due), assigneeId: who }]);
      setTitle(''); setDue(''); setWho(''); setKind('task');
    } catch (err) { showError(err, 'The task was not added. Please try again.'); }
    setBusy(false);
  };
  const addUsual = async () => {
    setBusy(true);
    try { await addTasks(team.id, usualSteps({ comp, team, now })); toast('The usual steps are on the list. Change any of them.'); }
    catch (err) { showError(err, 'The steps were not added. Please try again.'); }
    setBusy(false);
  };
  const change = (task, patch) => updateTask(task, patch).catch((err) => showError(err));
  const remove = (task) => confirm(`Delete “${task.title}”?`) && deleteTask(task).catch((err) => showError(err));
  const open = (tasks || []).filter((t) => !t.done).length;

  return (
    <section className="space-block">
      <h2 className="space-block-title">Tasks {tasks && <span className="count-badge">{open} open</span>}</h2>
      {loadError && <p className="form-error" role="alert">{loadError}</p>}
      {tasks === null && !loadError && <p className="muted sm">Loading…</p>}
      {tasks?.length === 0 && (
        <div className="space-empty">
          <p className="muted sm">No tasks yet. Start with the usual steps, counted back from the deadline, or add your own below.</p>
          <button className="btn btn-secondary" onClick={addUsual} disabled={busy}><Plus size={15} /> Add the usual steps</button>
        </div>
      )}
      {tasks?.length > 0 && (
        <ul className="task-list">
          {tasks.map((t) => {
            const at = Date.parse(t.due);
            const late = !t.done && !Number.isNaN(at) && at < now;
            return (
              <li key={t.id} className={`task-row${t.done ? ' done' : ''}`}>
                <input type="checkbox" checked={t.done} aria-label={`${t.title}: done`} onChange={(e) => change(t, { done: e.target.checked })} />
                <div className="task-body">
                  <span className="task-title">{t.title}</span>
                  <span className="task-meta">
                    {KINDS.find((k) => k.value === t.kind)?.label || 'Task'}
                    {!Number.isNaN(at) && <span className={late ? 'late' : ''}> · {whenText(at, now)}</span>}
                    <select className="task-who" aria-label={`Who does ${t.title}`} value={t.assigneeId} onChange={(e) => change(t, { assigneeId: e.target.value })}>
                      <option value="">Nobody yet</option>
                      {people.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </span>
                </div>
                <button className="icon-btn danger" onClick={() => remove(t)} aria-label={`Delete ${t.title}`} title="Delete"><Trash2 size={14} /></button>
              </li>
            );
          })}
        </ul>
      )}
      <form className="task-add" onSubmit={add}>
        <input className="form-input" placeholder="Add a task" aria-label="New task" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
        <div className="task-add-row">
          <select className="form-input slim" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
          <input className="form-input slim" type="datetime-local" aria-label="Due (India time)" value={due}
            min={istLocalInput(now).slice(0, 10) + 'T00:00'} onChange={(e) => setDue(e.target.value)} />
          <select className="form-input slim" aria-label="Who" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Nobody yet</option>
            {people.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <button className="btn btn-primary slim" disabled={busy || !title.trim()}><Plus size={14} /> Add</button>
        </div>
      </form>
    </section>
  );
}

// ── Links ────────────────────────────────────────────
function Links({ team, showError }) {
  const [links, setLinks] = useState(null);
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Read when the page opens and when it comes back into view; never live.
  useEffect(() => {
    let stop = false;
    const load = () => fetchLinks(team.id).then((l) => { if (!stop) setLinks(l); }, (e) => { if (!stop) setError(errorText(e, 'Could not load the links.')); });
    load();
    const onShow = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { stop = true; document.removeEventListener('visibilitychange', onShow); };
  }, [team.id]);

  const add = async (e) => {
    e.preventDefault();
    const u = url.trim();
    if (!safeUrl(u)) { setError('The link has to start with https://'); return; }
    setBusy(true);
    setError('');
    try {
      const link = await addLink(team.id, { label: label.trim() || 'Link', url: u });
      setLinks((l) => [...(l || []), link]);
      setLabel(''); setUrl('');
    } catch (err) { setError(errorText(err, 'The link was not added. Please try again.')); }
    setBusy(false);
  };
  const remove = async (link) => {
    if (!confirm(`Remove the link “${link.label}”?`)) return;
    try { await deleteLink(link); setLinks((l) => l.filter((x) => x.id !== link.id)); }
    catch (err) { showError(err); }
  };
  return (
    <section className="space-block">
      <h2 className="space-block-title">Links</h2>
      {links?.length === 0 && <p className="muted sm">The deck, the shared drive, the submission form: keep them here, for the team only.</p>}
      {links?.length > 0 && (
        <ul className="link-list">
          {links.map((l) => (
            <li key={l.id}>
              {safeUrl(l.url) ? <a href={safeUrl(l.url)} target="_blank" rel="noopener noreferrer">{l.label} <ExternalLink size={13} /></a> : <span>{l.label}</span>}
              <button className="icon-btn danger" onClick={() => remove(l)} aria-label={`Remove ${l.label}`} title="Remove"><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {(links?.length || 0) < LINKS_MAX && (
        <form className="link-add" onSubmit={add}>
          <div className="word-chips">
            {LINK_LABELS.map((w) => <button key={w} type="button" className={`filter-chip subtle${label === w ? ' active' : ''}`} onClick={() => setLabel(w)}>{w}</button>)}
          </div>
          <div className="task-add-row">
            <input className="form-input slim" placeholder="Name" aria-label="Link name" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
            <input className="form-input slim" placeholder="https://…" aria-label="Link address" type="url" maxLength={500} value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="btn btn-primary slim" disabled={busy || !url.trim()}><Plus size={14} /> Add</button>
          </div>
        </form>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}

// ── Looking for ──────────────────────────────────────
function LookingFor({ team, save }) {
  const [words, setWords] = useState(team.lookingFor || []);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const saved = (team.lookingFor || []).join('\n');
  useEffect(() => { if (!dirty) setWords(team.lookingFor || []); }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const keep = async () => {
    setBusy(true);
    if (await save({ lookingFor: cleanList(words, LOOKING_MAX) })) setDirty(false);
    setBusy(false);
  };
  return (
    <section className="space-block">
      <h2 className="space-block-title">Looking for</h2>
      <WordPicker
        label="Skills you miss" hint="People who know these see your team first." suggestions={SKILL_SUGGESTIONS}
        value={words} max={LOOKING_MAX} onChange={(w) => { setWords(w); setDirty(true); }}
      />
      {dirty && <button className="btn btn-primary slim" onClick={keep} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>}
      <div className="space-toggles">
        <button className={`pill-toggle${team.openToRequests ? ' on' : ''}`} aria-pressed={!!team.openToRequests} onClick={() => save({ openToRequests: !team.openToRequests })}>
          {team.openToRequests ? <Check size={13} /> : null} Open to requests
        </button>
        <button className={`pill-toggle${team.openJoin ? ' on' : ''}`} aria-pressed={!!team.openJoin} onClick={() => save({ openJoin: !team.openJoin })}>
          {team.openJoin ? <Check size={13} /> : null} Anyone can join
        </button>
      </div>
      <p className="muted sm">{team.openJoin ? 'Anyone can join without asking.' : team.openToRequests ? 'People ask, and you say yes or no.' : 'Nobody can ask right now. You can still invite people.'}</p>
    </section>
  );
}

// ── For everyone else ────────────────────────────────
function PublicTeam({ comp, team }) {
  const { allMembers, me, requests, openClaim } = useAppData();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const byId = useMemo(() => new Map(allMembers.map((m) => [m.id, m])), [allMembers]);
  const people = (team.memberIds || []).map((mid) => byId.get(mid)).filter(Boolean);
  const max = comp.teamSize || 0;
  const full = max > 0 && people.length >= max;
  const asked = me && requests.find((r) => r.teamId === team.id && r.memberId === me.id && r.direction === 'request');
  const ask = mustAsk(team);

  const go = async () => {
    setBusy(true);
    setMsg('');
    try {
      if (ask) {
        try { await requestToJoin(comp.id, team.id, me.id, note.trim()); setMsg(`${team.name} will see your request.`); }
        catch (e) { if (e.reason !== 'can-join') throw e; await joinTeam(comp.id, team.id, me.id); setMsg(`You joined ${team.name}.`); }
      } else { await joinTeam(comp.id, team.id, me.id); setMsg(`You joined ${team.name}.`); }
    } catch (e) { setMsg(errorText(e, 'That didn’t work. Please try again.')); }
    setBusy(false);
  };

  return (
    <div className="animate-fade-up team-space">
      <Link to={`/competition/${comp.id}`} className="back-link"><ArrowLeft size={16} /> {comp.name}</Link>
      <header className="space-head">
        <Link to={`/competition/${comp.id}`} className="space-comp">{comp.name}</Link>
        <h1 className="space-title">{team.name} {team.locked && <span className="locked-plate"><Lock size={14} /> Locked</span>}</h1>
        <div className="space-meta">
          <span className="space-berth">
            <Seats members={people} size={max} min={comp.teamSizeMin || 0} />
            <span className="size-badge" aria-hidden="true">{people.length}{max > 0 ? `/${max}` : ''}</span>
          </span>
        </div>
      </header>
      <section className="space-block">
        <h2 className="space-block-title">People</h2>
        <div className="space-people">
          {people.map((m) => (
            <div key={m.id} className="space-person">
              <Avatar member={m} size={32} />
              <div className="finder-body">
                <Link to={`/member/${m.id}`} className="chip-name">{m.name}</Link>
                {m.skills?.length > 0 && <div className="word-tags">{m.skills.slice(0, 5).map((w) => <span key={w} className="word-tag">{w}</span>)}</div>}
              </div>
            </div>
          ))}
          {people.length === 0 && <p className="muted sm">Nobody here yet.</p>}
        </div>
        {team.lookingFor?.length > 0 && <div className="word-tags"><span className="muted sm">Looking for</span>{team.lookingFor.map((w) => <span key={w} className="word-tag match">{w}</span>)}</div>}
      </section>
      <section className="space-block">
        <h2 className="space-block-title">Join this team</h2>
        {!me ? (
          <button className="btn btn-primary" onClick={openClaim}>Find my name first</button>
        ) : asked ? (
          <p className="asked-tag"><Check size={13} /> You asked to join. The team will answer.</p>
        ) : team.locked || full ? (
          <p className="muted">{team.locked ? 'This team is locked.' : 'This team is full.'}</p>
        ) : ask && team.openToRequests === false ? (
          <p className="muted">This team isn’t taking requests right now.</p>
        ) : (
          <>
            {ask && (
              <div className="form-group">
                <label className="form-label" htmlFor="ask-note">A note to the team (optional)</label>
                <textarea id="ask-note" className="form-input" maxLength={200} placeholder="What you are good at, or who you know there" value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            )}
            <button className="btn btn-primary" onClick={go} disabled={busy}>{ask ? <><Send size={15} /> Ask to join</> : <><LogIn size={15} /> Join</>}</button>
          </>
        )}
        {msg && <p className="muted sm" role="status">{msg}</p>}
      </section>
    </div>
  );
}
