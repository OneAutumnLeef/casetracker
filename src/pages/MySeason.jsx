import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarClock, Check, ChevronRight, Circle, Sparkles, Users, UserSearch, Clock, PartyPopper } from 'lucide-react';
import { useAppData } from '../App';
import {
  answerRequest, updateTeam, fetchTasks, updateTask, teamsArray, errorText, watchBoard,
} from '../supabase/services';
import Avatar from '../components/Avatar';
import ProfileModal from '../components/ProfileModal';
import AnnouncementBanner from '../components/AnnouncementBanner';
import { openingSoon, istToday } from '../season';
import { stageLabel } from '../components/TeamBits';
import {
  nextUp, grouped, NEXT_UP_LIMIT, firstSteps, nextDateFor, whenText, notRegistered,
} from '../nextUp';

// The page a student opens every day: what to do next, their teams, the
// competitions they still need a team for, and what usually opens soon.
// Only on the new database, for someone whose name is linked.
export default function MySeason() {
  const { me, competitions, requests, allMembers, members } = useAppData();
  const navigate = useNavigate();
  const [tasks, setTasks] = useState([]);
  const [busy, setBusy] = useState('');
  const [flash, setFlash] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [editProfile, setEditProfile] = useState(false);
  const [soon, setSoon] = useState(null); // what usually opens in the next 45 days
  const now = Date.now();

  const toast = (msg, ms = 4000) => { setFlash(msg); setTimeout(() => setFlash(''), ms); };
  const nameOf = useMemo(() => {
    const byId = new Map(allMembers.map((m) => [m.id, m]));
    return (id) => byId.get(id)?.name || 'Someone';
  }, [allMembers]);
  const memberById = useMemo(() => new Map(allMembers.map((m) => [m.id, m])), [allMembers]);

  const myTeams = useMemo(() => competitions.flatMap((c) => teamsArray(c)
    .filter((t) => t.memberIds?.includes(me.id)).map((t) => ({ ...t, comp: c }))), [competitions, me.id]);
  const teamKey = myTeams.map((t) => t.id).sort().join(',');
  // My own teams are live while this page is open.
  useEffect(() => watchBoard({ teams: teamKey ? teamKey.split(',') : [] }), [teamKey]);

  // Tasks are private to each team, so they are read when this page opens
  // and again when it comes back into view.
  useEffect(() => {
    const ids = teamKey ? teamKey.split(',') : [];
    let stop = false;
    const load = () => fetchTasks(ids, { openOnly: true }).then((list) => { if (!stop) setTasks(list); }, () => {});
    load();
    const onShow = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { stop = true; document.removeEventListener('visibilitychange', onShow); };
  }, [teamKey]);

  // The season map is big, so it loads only here, after the page.
  useEffect(() => {
    let stop = false;
    import('../data/seasonMap.json')
      .then((map) => {
        if (stop) return;
        const series = (map.default || map).series || [];
        setSoon(openingSoon(series, competitions, istToday(), 45).slice(0, 6));
      })
      .catch(() => { if (!stop) setSoon([]); });
    return () => { stop = true; };
  }, [competitions]);

  const items = useMemo(
    () => nextUp({ meId: me.id, competitions, requests, tasks, nameOf, now }),
    // now changes every render; the minute tick in App re-renders this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me.id, competitions, requests, tasks, nameOf, Math.floor(now / 60000)],
  );
  const groups = grouped(items, showAll ? Infinity : NEXT_UP_LIMIT);
  const todayCount = items.filter((i) => i.group === 'today').length;
  const lateCount = items.filter((i) => i.overdue).length;
  const steps = firstSteps({ me, competitions });
  const newHere = steps.some((s) => !s.done);

  // Competitions I marked and have no team in.
  const needTeam = useMemo(() => competitions
    .filter((c) => !c.archived && c.status !== 'completed' && !c.isIndividual && (c.interestedIds || []).includes(me.id)
      && !myTeams.some((t) => t.comp.id === c.id))
    .map((c) => {
      const teams = teamsArray(c);
      const max = c.teamSize || 0;
      const inTeam = new Set(teams.flatMap((t) => t.memberIds || []));
      return {
        comp: c,
        seats: teams.filter((t) => !t.locked && t.memberIds?.length > 0 && (max <= 0 || t.memberIds.length < max)).length,
        looking: (c.interestedIds || []).filter((id) => id !== me.id && !inTeam.has(id)).length,
      };
    })
    .sort((a, b) => (a.comp.deadline || '9999').localeCompare(b.comp.deadline || '9999')), [competitions, myTeams, me.id]);

  const act = async (item) => {
    const { action } = item;
    if (action.type === 'open-team') return navigate(`/team/${item.teamId}`);
    if (action.type === 'open-comp') return navigate(`/competition/${item.compId}`);
    setBusy(item.key);
    try {
      if (action.type === 'accept-invite' || action.type === 'accept-request') {
        const request = requests.find((r) => r.id === action.id);
        if (!request) throw new Error('gone');
        await answerRequest(item.compId, request, true);
        toast(action.type === 'accept-invite' ? 'You are in the team now.' : `${nameOf(request.memberId)} is in your team now.`);
      } else if (action.type === 'mark-registered') {
        const team = myTeams.find((t) => t.id === action.id);
        await updateTeam(item.compId, action.id, { registered: true, ...(team?.stage === 'forming' ? { stage: 'registered' } : {}) });
        toast(`${team?.name || 'Your team'} is marked registered.`);
      } else if (action.type === 'task-done') {
        const task = tasks.find((t) => t.id === action.id);
        await updateTask(task, { done: true });
        setTasks((list) => list.filter((t) => t.id !== action.id));
        toast('Done. Nice.');
      }
    } catch (e) { toast(e.message === 'gone' ? 'That is no longer waiting.' : errorText(e), 6000); }
    setBusy('');
  };

  return (
    <div className="animate-fade-up my-season">
      <div className="page-header">
        <h1 className="hero-title">My season.</h1>
        <p>
          Hi {me.name.split(' ')[0]}.{' '}
          {lateCount > 0 ? <strong className="lede-hot">{lateCount === 1 ? '1 thing is late.' : `${lateCount} things are late.`} </strong>
            : todayCount > 0 ? <strong className="lede-hot">{todayCount === 1 ? '1 thing needs you today.' : `${todayCount} things need you today.`} </strong>
              : null}
          {items.length === 0 ? 'Nothing is waiting for you.' : 'Here is what comes next.'}
        </p>
      </div>

      <AnnouncementBanner />

      <div className="season-grid">
      <div className="season-col">

      {newHere && (
        <section className="season-block first-steps">
          <h2 className="season-title"><Sparkles size={17} /> Get started</h2>
          <ol className="steps">
            {steps.map((s) => (
              <li key={s.key} className={s.done ? 'done' : ''}>
                {s.done ? <Check size={16} /> : <Circle size={16} />}
                <span>{s.label}</span>
                {!s.done && s.key === 'skills' && <button className="btn btn-secondary slim" onClick={() => setEditProfile(true)}>Add</button>}
                {!s.done && s.key === 'mark' && <Link className="btn btn-secondary slim" to="/competitions">Look</Link>}
                {!s.done && s.key === 'team' && <Link className="btn btn-secondary slim" to="/competitions">Find</Link>}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="season-block next-up">
        <h2 className="season-title"><CalendarClock size={18} /> Next up {items.length > 0 && <span className="count-badge">{items.length}</span>}</h2>
        {items.length === 0 ? (
          <div className="season-empty">
            <PartyPopper size={22} />
            <p>{myTeams.length ? 'All clear. Your teams are on track.' : 'Mark competitions you like, and their deadlines show up here.'}</p>
            {!myTeams.length && <Link className="btn btn-secondary slim" to="/competitions">Browse competitions</Link>}
          </div>
        ) : (
          <>
            {groups.map((g) => (
              <div key={g.key} className="next-group">
                <h3 className="next-group-title">{g.title}</h3>
                {g.items.map((item) => (
                  <div key={item.key} className={`next-row ${g.key}${item.overdue ? ' overdue' : ''}`}>
                    <div className="next-main">
                      <span className="next-title">{item.title}</span>
                      <span className="next-sub">
                        <Link to={`/competition/${item.compId}`}>{item.compName}</Link>
                        {item.kind === 'task' && ` · ${item.label}${item.mineToDo ? ', yours' : ''}`}
                      </span>
                      <span className={`next-when${item.overdue ? ' late' : ''}`}><Clock size={13} /> {item.when}</span>
                    </div>
                    <button
                      className={`btn slim ${item.action.type.startsWith('open') || item.action.type === 'task-done' ? 'btn-secondary' : 'btn-primary'}`}
                      onClick={() => act(item)} disabled={!!busy}
                    >{busy === item.key ? 'Saving…' : item.action.label}</button>
                  </div>
                ))}
              </div>
            ))}
            {items.length > NEXT_UP_LIMIT && (
              <button className="link-btn" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer' : `Show all ${items.length}`}</button>
            )}
          </>
        )}
      </section>
      </div>

      <div className="season-col">
      {myTeams.length > 0 && (
        <section className="season-block">
          <h2 className="season-title"><Users size={18} /> Your teams <span className="count-badge">{myTeams.length}</span></h2>
          <div className="my-teams">
            {myTeams.map((t) => {
              const next = nextDateFor(t.comp, t, now);
              return (
                <Link key={t.id} to={`/team/${t.id}`} className="my-team">
                  <span className="my-team-comp">{t.comp.name}</span>
                  <span className="my-team-name">{t.name}</span>
                  <span className="my-team-row">
                    <span className={`status-chip ${notRegistered(t) ? 'pending' : 'registered'}`}>{stageLabel(t)}</span>
                    <span className="my-team-faces">
                      {(t.memberIds || []).slice(0, 5).map((id) => <Avatar key={id} member={memberById.get(id)} size={28} />)}
                    </span>
                  </span>
                  <span className="my-team-next">{next ? `${next.label}: ${whenText(next.at, now, next.hasTime)}` : 'No dates coming up'}</span>
                  <ChevronRight size={16} className="my-team-go" />
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {needTeam.length > 0 && (
        <section className="season-block">
          <h2 className="season-title"><UserSearch size={18} /> Still need a team</h2>
          <div className="need-list">
            {needTeam.map(({ comp, seats, looking }) => (
              <Link key={comp.id} to={`/competition/${comp.id}`} className="need-row">
                <span className="need-name">{comp.name}</span>
                <span className="need-meta">
                  {seats === 1 ? '1 team has a seat' : `${seats} teams have a seat`} · {looking === 1 ? '1 other is looking' : `${looking} others are looking`}
                </span>
                <ChevronRight size={16} />
              </Link>
            ))}
          </div>
        </section>
      )}

      {soon?.length > 0 && (
        <section className="season-block">
          <h2 className="season-title"><CalendarClock size={18} /> Opening soon</h2>
          <p className="muted sm">From past seasons. Dates are a guide, not a promise.</p>
          <div className="need-list">
            {soon.map((e) => (e.open ? (
              <Link key={e.series.key} to={`/competition/${e.open.id}`} className="need-row">
                <span className="need-name">{e.series.company}: {e.series.name}</span>
                <span className="need-meta open-now">Open now</span>
                <ChevronRight size={16} />
              </Link>
            ) : (
              <Link key={e.series.key} to={`/playbook/${e.series.key}`} className="need-row">
                <span className="need-name">{e.series.company}: {e.series.name}</span>
                <span className="need-meta">{e.line}</span>
                <ChevronRight size={16} />
              </Link>
            )))}
          </div>
          <Link to="/season" className="link-btn">The whole season, month by month</Link>
        </section>
      )}

      </div>
      </div>

      {/* FEATURES.md section 7: "Add to calendar" for your own dates goes here. */}

      <p className="muted sm season-foot">
        <Link to="/competitions">All competitions</Link> · <Link to="/calendar">Calendar</Link> · {members.length} people in your batch
      </p>

      {editProfile && <ProfileModal member={me} onClose={() => setEditProfile(false)} />}
      {flash && <div className="toast" role="status">{flash}</div>}
    </div>
  );
}
