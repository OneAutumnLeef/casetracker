import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppData } from '../App';
import CalendarSubscribe from '../components/CalendarSubscribe';
import { FLAGSHIP, tagLabel } from '../tags';
import { urgency } from '../components/Countdown';
import {
  Calendar, Award, Users, Layers, ChevronLeft, ChevronRight, ChevronDown, Check, Clock, CalendarPlus, Star,
} from 'lucide-react';
import {
  deadlineInfo, daysUntil, formatDate, parseDay, eventType,
  eventsByDate, monthGrid, isoDate, sameDay, initials, buildICS, isFlagship,
} from '../utils';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const LIST_PAGE = 25; // rows of "Later" before "Show more"
const DAY_PAGE = 8; // events of one day before "Show all"

// Event types drawn in the board's own inks, not the old type colours.
const TYPE_TONE = {
  deadline: 'signal', submission: 'taxi', result: 'go',
  registration: 'ink', finale: 'ink', round: 'ink2', workshop: 'ink2', event: 'ink2',
};
const toneOf = (type) => TYPE_TONE[type] || 'ink2';
const LEGEND = [
  ['signal', 'Deadline'], ['taxi', 'Submission'], ['ink', 'Registration, finale'], ['ink2', 'Round, workshop, other'], ['go', 'Result'],
];

function CompMark({ comp, size = 26 }) {
  const [broken, setBroken] = useState(false);
  if (comp.imageUrl && !broken) {
    return <img className="cal-mark-img" src={comp.imageUrl} alt="" loading="lazy" style={{ width: size, height: size }} onError={() => setBroken(true)} />;
  }
  return (
    <span className="cal-mark-fallback" style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {initials(comp.name)}
    </span>
  );
}

export default function CalendarPage() {
  const { competitions, allTeams, viewMember, loading, openClaim } = useAppData();
  // A month of 150 competitions doesn't fit on a phone, so phones start with the list.
  const [view, setView] = useState(() => (window.matchMedia('(max-width: 720px)').matches ? 'list' : 'month'));
  const [mine, setMine] = useState(false);
  const [flagshipOnly, setFlagshipOnly] = useState(false);
  const [laterShown, setLaterShown] = useState(LIST_PAGE);
  const now = new Date();
  const [cursor, setCursor] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [selected, setSelected] = useState(null);

  // Where the viewing person stands, only for competitions they have to do with.
  const myStatus = useMemo(() => {
    if (!viewMember) return {};
    const map = {};
    competitions.forEach((c) => { if (c.interestedIds?.includes(viewMember.id)) map[c.id] = { state: 'interested', label: 'Interested' }; });
    allTeams.forEach((t) => {
      if (t.memberIds?.includes(viewMember.id)) map[t.competitionId] = t.registered ? { state: 'registered', label: 'Registered' } : { state: 'pending', label: 'Not registered' };
    });
    return map;
  }, [competitions, allTeams, viewMember]);
  const mineOn = mine && !!viewMember;

  const viewComps = useMemo(
    () => competitions.filter((c) => (!mineOn || myStatus[c.id]) && (!flagshipOnly || isFlagship(c))),
    [competitions, mineOn, myStatus, flagshipOnly],
  );
  const peopleIn = useMemo(() => {
    const map = {};
    allTeams.forEach((t) => { map[t.competitionId] = (map[t.competitionId] || 0) + (t.memberIds?.length || 0); });
    return map;
  }, [allTeams]);

  // On a busy day the flagships and your own come first, so "+9 more" never hides them.
  const byDate = useMemo(() => {
    const rank = (e) => (isFlagship(e.comp) ? 0 : myStatus[e.compId] ? 1 : 2);
    const map = eventsByDate(viewComps);
    Object.values(map).forEach((evs) => evs.sort((a, b) => rank(a) - rank(b)));
    return map;
  }, [viewComps, myStatus]);

  const exportIcs = () => {
    const ics = buildICS(viewComps, mineOn ? `${viewMember.name}: case competitions` : 'Case competitions');
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    const a = document.createElement('a');
    a.href = url; a.download = mineOn ? `${viewMember.name.replace(/[^\w]+/g, '-')}-casecomps.ics` : 'casetracker-deadlines.ics'; a.click();
    URL.revokeObjectURL(url);
  };

  // ── Month view ─────────────────────────────────────
  const days = useMemo(() => monthGrid(cursor.y, cursor.m), [cursor]);
  const monthEventCount = useMemo(
    () => days.filter((d) => d.getMonth() === cursor.m).reduce((n, d) => n + (byDate[isoDate(d)]?.length || 0), 0),
    [days, byDate, cursor.m],
  );
  const step = (delta) => { setSelected(null); setCursor((c) => { const d = new Date(c.y, c.m + delta, 1); return { y: d.getFullYear(), m: d.getMonth() }; }); };
  const goToday = () => { setSelected(null); setCursor({ y: now.getFullYear(), m: now.getMonth() }); };

  const MonthView = (
    <div className="cal-wrap">
      <div className="cal-toolbar">
        <div className="cal-month-nav">
          <button className="btn-icon cal-step" onClick={() => step(-1)} title="Month before" aria-label="Month before"><ChevronLeft size={20} /></button>
          <h2 className="cal-month-title">{MONTHS[cursor.m]} <span>{cursor.y}</span></h2>
          <button className="btn-icon cal-step" onClick={() => step(1)} title="Month after" aria-label="Month after"><ChevronRight size={20} /></button>
        </div>
        <div className="cal-month-meta">
          <span className="cal-total">{monthEventCount} date{monthEventCount !== 1 ? 's' : ''}</span>
          <button className="btn btn-secondary cal-today" onClick={goToday}>Today</button>
        </div>
      </div>

      <div className="cal-legend">
        {LEGEND.map(([tone, label]) => (
          <span key={tone} className="cal-legend-item"><span className={`cal-swatch t-${tone}`} aria-hidden="true" /> {label}</span>
        ))}
        <span className="cal-legend-item flagship"><Star size={12} aria-hidden="true" /> {tagLabel(FLAGSHIP)}</span>
      </div>

      <div className="cal-grid">
        {WEEKDAYS.map((w) => <div key={w} className="cal-weekday">{w}</div>)}
        {days.map((d) => {
          const iso = isoDate(d);
          const evs = byDate[iso] || [];
          const flagships = evs.filter((e) => isFlagship(e.comp)).length;
          const dim = d.getMonth() !== cursor.m;
          const isToday = sameDay(d, now);
          return (
            <div
              key={iso}
              className={`cal-cell${dim ? ' dim' : ''}${isToday ? ' today' : ''}${evs.length ? ' has' : ''}${selected === iso ? ' selected' : ''}`}
              onClick={() => setSelected(evs.length ? (selected === iso ? null : iso) : null)}
            >
              {evs.length ? (
                <button
                  className="cal-cell-day" aria-pressed={selected === iso}
                  aria-label={`${formatDate(iso, { weekday: 'long', day: 'numeric', month: 'long' })}: ${evs.length} date${evs.length !== 1 ? 's' : ''}`}
                  onClick={(ev) => { ev.stopPropagation(); setSelected(selected === iso ? null : iso); }}
                >{d.getDate()}{isToday && <em> Today</em>}</button>
              ) : <span className="cal-cell-day">{d.getDate()}{isToday && <em> Today</em>}</span>}
              <div className="cal-cell-events">
                {evs.slice(0, 3).map((e, i) => (
                  <Link
                    key={i}
                    to={`/competition/${e.compId}`}
                    className={`cal-evt t-${toneOf(e.type)}${isFlagship(e.comp) ? ' flagship' : ''}`}
                    onClick={(ev) => ev.stopPropagation()}
                    title={`${e.comp.name}: ${e.label}`}
                  >
                    {isFlagship(e.comp) && <Star size={10} aria-hidden="true" />}{e.comp.name}
                  </Link>
                ))}
                {evs.length > 3 && <span className="cal-more">+{evs.length - 3} more</span>}
              </div>
              {/* Phones: names don't fit, so the day shows how many, and tapping it lists them. */}
              {evs.length > 0 && (
                <span className={`cal-mini${flagships ? ' flagship' : ''}`} aria-hidden="true">{evs.length}</span>
              )}
            </div>
          );
        })}
      </div>

      {selected
        ? <DayDetail key={selected} iso={selected} events={byDate[selected] || []} myStatus={myStatus} />
        : <p className="cal-hint muted sm">Tap a day to see everything on it.</p>}
    </div>
  );

  // ── List view ──────────────────────────────────────
  const groups = useMemo(() => {
    const g = { soon: [], later: [], undated: [], past: [] };
    viewComps.forEach((c) => {
      const d = daysUntil(c.deadline);
      if (c.status === 'completed' || (d !== null && d < 0)) g.past.push(c);
      else if (d === null) g.undated.push(c);
      else g[d <= 7 ? 'soon' : 'later'].push(c);
    });
    const order = (a, b) => (a.deadline || '').localeCompare(b.deadline || '') || isFlagship(b) - isFlagship(a) || (a.name || '').localeCompare(b.name || '');
    Object.values(g).forEach((list) => list.sort(order));
    g.past.reverse();
    return g;
  }, [viewComps]);

  const rows = (items) => items.map((c) => (
    <CompRow key={c.id} comp={c} st={myStatus[c.id]} people={peopleIn[c.id] || 0} />
  ));
  const ListView = (
    <>
      <Section title="Due this week" count={groups.soon.length} tone="soon">{rows(groups.soon)}</Section>
      <Section title="Later" count={groups.later.length}>
        {rows(groups.later.slice(0, laterShown))}
        {groups.later.length > laterShown && (
          <button className="btn btn-secondary" onClick={() => setLaterShown((n) => n + LIST_PAGE)}>Show more ({groups.later.length - laterShown} left)</button>
        )}
      </Section>
      <Section title="No date yet" count={groups.undated.length} folded>{rows(groups.undated)}</Section>
      <Section title="Closed" count={groups.past.length} tone="past" folded>{rows(groups.past)}</Section>
    </>
  );

  const counts = Object.values(myStatus).reduce((n, st) => { n[st.state] = (n[st.state] || 0) + 1; return n; }, {});

  return (
    <div className="animate-fade-up">
      <div className="page-header cal-header">
        <div>
          <h1 className="hero-title">Calendar</h1>
          <p>
            {mineOn ? 'Only the competitions you joined or marked interested.' : 'Every deadline in one place. The big company ones carry a yellow plate.'}
          </p>
        </div>
        <div className="cal-header-actions">
          <button className="btn btn-secondary" onClick={exportIcs} title="Download these dates for Google or Apple Calendar"><CalendarPlus size={15} /> Export</button>
          <div className="view-toggle" role="group" aria-label="View">
            <button className={`vt-btn${view === 'month' ? ' active' : ''}`} aria-pressed={view === 'month'} onClick={() => setView('month')}>Month</button>
            <button className={`vt-btn${view === 'list' ? ' active' : ''}`} aria-pressed={view === 'list'} onClick={() => setView('list')}>List</button>
          </div>
        </div>
      </div>

      <CalendarSubscribe />

      <div className="cal-filters">
        <div className="view-toggle" role="group" aria-label="Whose deadlines">
          <button className={`vt-btn${mineOn ? '' : ' active'}`} aria-pressed={!mineOn} onClick={() => setMine(false)}>All deadlines</button>
          <button className={`vt-btn${mineOn ? ' active' : ''}`} aria-pressed={mineOn} onClick={() => { setMine(true); if (!viewMember) openClaim(); }}>Mine</button>
        </div>
        <button className={`filter-chip${flagshipOnly ? ' active' : ''}`} aria-pressed={flagshipOnly} onClick={() => setFlagshipOnly((v) => !v)}><Star size={14} aria-hidden="true" /> {tagLabel(FLAGSHIP)} only</button>
        {mineOn && (
          <div className="board-summary">
            {counts.registered > 0 && <span className="board-pill registered"><Check size={13} /> {counts.registered} registered</span>}
            {counts.pending > 0 && <span className="board-pill pending"><Clock size={13} /> {counts.pending} not registered</span>}
            {counts.interested > 0 && <span className="board-pill none"><Star size={13} /> {counts.interested} interested</span>}
          </div>
        )}
      </div>

      {loading ? (
        <div className="cal-list">{[1, 2, 3, 4, 5].map((i) => <div key={i} className="cal-row cal-skel"><span className="skeleton cal-skel-tile" /><span className="skeleton cal-skel-line" /></div>)}</div>
      ) : viewComps.length > 0 ? (view === 'month' ? MonthView : ListView) : (
        <div className="empty-card">
          <Calendar size={44} />
          <h3>{mineOn ? 'Nothing of yours yet' : flagshipOnly && competitions.length ? 'No flagship or corporate competitions right now' : 'Nothing scheduled'}</h3>
          <p>{mineOn ? 'Join a team or press “I’m interested” on a competition, and its dates show up here.' : 'Dates show up here when competitions are added.'}</p>
          {(mineOn || flagshipOnly) && <button className="btn btn-secondary" onClick={() => { setMine(false); setFlagshipOnly(false); }}>Show all deadlines</button>}
        </div>
      )}
    </div>
  );
}

// Everything on one day, below the month.
function DayDetail({ iso, events, myStatus }) {
  const [all, setAll] = useState(false);
  const ref = useRef(null);
  // On a phone the list opens below the fold.
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, []);
  const shown = all ? events : events.slice(0, DAY_PAGE);
  return (
    <div className="cal-day-detail" ref={ref}>
      <h3>{formatDate(iso, { weekday: 'long', day: 'numeric', month: 'long' })} <span className="count-badge">{events.length}</span></h3>
      {shown.map((e, i) => {
        const t = eventType(e.type);
        return (
          <Link key={i} to={`/competition/${e.compId}`} className="cal-detail-row">
            <CompMark comp={e.comp} size={34} />
            <div className="cal-detail-body">
              <div className="cal-detail-name">{isFlagship(e.comp) && <span className="status-pill flagship">{tagLabel(FLAGSHIP)}</span>}{e.comp.name}</div>
              <div className="cal-detail-label">{e.label}{e.time ? ` · ${e.time}` : ''}</div>
            </div>
            {myStatus[e.compId] && <StatusChip st={myStatus[e.compId]} />}
            <span className={`cal-type t-${toneOf(e.type)}`}>{t.label}</span>
          </Link>
        );
      })}
      {events.length > shown.length && (
        <button className="btn btn-secondary full" onClick={() => setAll(true)}>Show all {events.length}</button>
      )}
    </div>
  );
}

function Section({ title, count, tone, folded = false, children }) {
  const [open, setOpen] = useState(!folded);
  if (!count) return null;
  const head = <>{title} <span className="count-badge">{count}</span></>;
  return (
    <section className="cal-section">
      {folded ? (
        <button className={`cal-section-title fold ${tone || ''}`} onClick={() => setOpen((o) => !o)}>{head} <ChevronDown size={16} className={open ? 'flip' : ''} /></button>
      ) : <h3 className={`cal-section-title ${tone || ''}`}>{head}</h3>}
      {open && <div className="cal-list">{children}</div>}
    </section>
  );
}

function CompRow({ comp: c, st, people }) {
  const dl = deadlineInfo(c.deadline);
  const flagship = isFlagship(c);
  return (
    <Link to={`/competition/${c.id}`} className={`cal-row${flagship ? ' flagship' : ''}`}>
      <div className={`cal-date ${c.deadline ? urgency(dl) : 'none'}`}>
        <span className="cal-day">{(c.deadline ? String(parseDay(c.deadline).getDate()).padStart(2, '0') : '--').split('').map((ch, i) => <span key={i}>{ch}</span>)}</span>
        <span className="cal-mon">{c.deadline ? parseDay(c.deadline).toLocaleDateString('en-IN', { month: 'short' }) : 'TBA'}</span>
      </div>
      <div className="cal-body">
        {flagship && <span className="status-pill flagship cal-plate">{tagLabel(FLAGSHIP)}</span>}
        <div className="cal-name">{c.name}</div>
        <div className="cal-meta">{c.organizer}</div>
      </div>
      <div className="cal-side">
        <div className="cal-state">
          {st && <StatusChip st={st} />}
          <span className={`deadline-tag ${urgency(dl)}`}>{c.deadline ? dl.label : 'No date yet'}</span>
        </div>
        <div className="cal-badges">
          {c.prize && c.prize !== 'TBA' && <span className="badge strong"><Award size={13} /> {c.prize}</span>}
          {people > 0 && <span className="badge"><Users size={13} /> {people} in</span>}
          {c.rounds > 0 && <span className="badge"><Layers size={13} /> {c.rounds} round{c.rounds !== 1 ? 's' : ''}</span>}
        </div>
      </div>
    </Link>
  );
}

function StatusChip({ st }) {
  const Icon = { registered: Check, pending: Clock, interested: Star }[st.state];
  return <span className={`status-chip ${st.state}`}><Icon size={12} /> {st.label}</span>;
}
