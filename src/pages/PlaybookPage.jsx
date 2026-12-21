import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, ArrowRight, CalendarRange, Plus, Search } from 'lucide-react';
import { useAppData } from '../App';
import { normalize, derivedKey, seriesIndex, openListing, usualDates, describeOpening, titleFromKey, NOTE_KINDS, SERIES_KEY, istToday } from '../season';
import { fetchNoteCounts, seasonErrorText } from '../supabase/season';
import { SERIES, SERIES_BY_KEY, SeriesFacts, NoteList, NotesLoading, LoadError, useNotes, seasonYearOf } from '../components/PastSeasons';
import NoteForm from '../components/NoteForm';
import '../season.css';

// /playbook        every competition with notes or past seasons, most notes first
// /playbook/:key   one competition: past seasons, then the notes
export default function PlaybookPage() {
  const { key } = useParams();
  const { config } = useAppData();
  if (config === undefined) return <NotesLoading count={4} />;
  if (!config?.upgraded) return <Navigate to="/" replace />;
  return key ? <PlaybookSeries seriesKey={key} /> : <PlaybookList />;
}

// A competition on CaseTracker whose notes live under `key` (for one that is not a known series).
const listedFor = (key, competitions) => competitions.find((c) => derivedKey(c) === key);

function PlaybookList() {
  const { competitions = [], me, isAdmin, openClaim } = useAppData();
  const [counts, setCounts] = useState(null); // null = loading
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [writing, setWriting] = useState(false);
  const load = () => {
    setCounts(null);
    setError('');
    fetchNoteCounts().then(setCounts, (e) => { setCounts(new Map()); setError(seasonErrorText(e, 'Could not load the notes.')); });
  };
  useEffect(load, []);

  const rows = useMemo(() => {
    const out = new Map();
    for (const s of SERIES) {
      if (s.seasons?.length || counts?.get(s.key)) out.set(s.key, { key: s.key, name: s.name, company: s.company, line: describeOpening(usualDates(s)), notes: 0 });
    }
    for (const [key, n] of counts || []) {
      if (!SERIES_KEY.test(key)) continue;
      const row = out.get(key) || (() => {
        const c = listedFor(key, competitions);
        return { key, name: c?.name || titleFromKey(key), company: c?.organizer || '', line: '', notes: 0 };
      })();
      out.set(key, { ...row, notes: n });
    }
    const q = normalize(query);
    return [...out.values()]
      .filter((r) => !q || normalize(`${r.name} ${r.company}`).includes(q))
      .sort((a, b) => b.notes - a.notes || a.company.localeCompare(b.company) || a.name.localeCompare(b.name));
  }, [counts, competitions, query]);

  return (
    <div className="animate-fade-up">
      <div className="page-header">
        <h1 className="hero-title">Playbook</h1>
        <p>What seniors learned from each competition, year after year. Read before you start, and add yours when you are done.</p>
      </div>
      <div className="toolbar">
        <label className="search-bar">
          <Search size={16} aria-hidden="true" />
          <input className="form-input" type="search" placeholder="Search a company or competition" aria-label="Search the playbook" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <button className="btn btn-primary ss-tap" onClick={() => (me || isAdmin ? setWriting(true) : openClaim?.())}><Plus size={15} /> Add a note</button>
        <Link to="/season" className="btn btn-secondary ss-tap"><CalendarRange size={15} /> When they open</Link>
      </div>
      {error && <div style={{ marginBottom: 16 }}><LoadError text={error} onRetry={load} /></div>}
      {counts === null ? (
        <div className="ss-list">{[1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="skeleton ss-skel" />)}</div>
      ) : rows.length === 0 ? (
        <div className="empty-card slim">
          <BookOpen size={40} />
          <h3>{query ? 'Nothing matches' : 'No notes yet'}</h3>
          <p>{query ? 'Try the company’s name, like Unilever or Tata.' : 'Took part in a competition? Be the first to tell next year’s batch.'}</p>
        </div>
      ) : (
        <div className="ss-list">
          <div className="ss-list-head" aria-hidden="true"><span>Competition</span><span>When it opens</span><span>Notes</span></div>
          {rows.map((r) => (
            <Link key={r.key} to={`/playbook/${r.key}`} className="ss-card">
              <span className="ss-card-main">
                {r.company && <span className="ss-company">{r.company}</span>}
                <span className="ss-card-name">{r.name}</span>
              </span>
              {r.line && <span className="ss-line">{r.line}</span>}
              {!error && (
                <span className={`ss-card-foot${r.notes === 0 ? ' none' : ''}`}>
                  {r.notes === 0 ? 'No notes yet' : <><b>{r.notes}</b> note{r.notes === 1 ? '' : 's'}</>}
                </span>
              )}
            </Link>
          ))}
        </div>
      )}
      {writing && <NoteForm onClose={() => setWriting(false)} onSaved={() => load()} />}
    </div>
  );
}

function PlaybookSeries({ seriesKey }) {
  const { competitions = [], me, isAdmin, openClaim } = useAppData();
  const known = SERIES_BY_KEY.get(seriesKey);
  const listed = known ? null : listedFor(seriesKey, competitions);
  const open = useMemo(() => {
    if (known) return openListing(known.key, competitions, seriesIndex(competitions, SERIES), istToday());
    return listed && !listed.archived && listed.status !== 'completed' && listed.deadline >= istToday() ? listed : null;
  }, [known, listed, competitions]);
  const { notes, error, reload, setNotes } = useNotes(SERIES_KEY.test(seriesKey) ? seriesKey : '');
  const [kind, setKind] = useState('');
  const [form, setForm] = useState(null);
  const valid = SERIES_KEY.test(seriesKey);

  const name = known?.name || listed?.name || titleFromKey(seriesKey);
  const company = known?.company || listed?.organizer || '';
  const shown = (notes || []).filter((n) => !kind || n.kind === kind);
  const write = () => (me || isAdmin ? setForm({}) : openClaim?.());
  const saved = (n, edited) => setNotes((all) => (edited ? all.map((x) => (x.id === n.id ? n : x)) : [n, ...(all || [])])
    .sort((a, b) => b.seasonYear - a.seasonYear || String(b.createdAt).localeCompare(String(a.createdAt))));

  return (
    <div className="animate-fade-up">
      <Link to="/playbook" className="back-link ss-back"><ArrowLeft size={16} /> All competitions</Link>
      <div className="page-header">
        {company && <span className="ss-company">{company}</span>}
        <h1 className="hero-title ss-series-title">{name}</h1>
        {open && (
          <Link to={`/competition/${open.id}`} className="btn btn-secondary slim ss-open-link ss-open-top">
            <span className="status-pill open as-is">Open now</span> {open.name} <ArrowRight size={14} />
          </Link>
        )}
      </div>

      {!valid ? (
        <div className="empty-card slim"><BookOpen size={40} /><h3>This link does not lead anywhere</h3><p>Pick a competition from the playbook.</p></div>
      ) : (
        <>
          {known?.seasons?.length > 0 && (
            <section className="ss-section">
              <div className="ss-section-head"><h2 className="section-title sm">Past seasons</h2></div>
              <SeriesFacts series={known} />
            </section>
          )}
          <section className="ss-section">
            <div className="ss-section-head">
              <h2 className="section-title sm">Notes{notes?.length ? ` (${notes.length})` : ''}</h2>
              <button className="btn btn-primary slim" onClick={write}><Plus size={14} /> Add a note</button>
            </div>
            {notes?.length > 0 && (
              <div className="ss-kinds ss-filter" role="group" aria-label="Show notes of one kind">
                <button className={`filter-chip subtle${kind ? '' : ' active'}`} aria-pressed={!kind} onClick={() => setKind('')}>All</button>
                {NOTE_KINDS.map((k) => {
                  const n = notes.filter((x) => x.kind === k.value).length;
                  return n > 0 && <button key={k.value} className={`filter-chip subtle${kind === k.value ? ' active' : ''}`} aria-pressed={kind === k.value} onClick={() => setKind(k.value)}>{k.label} ({n})</button>;
                })}
              </div>
            )}
            {error ? <LoadError text={error} onRetry={reload} />
              : notes === null ? <NotesLoading count={3} />
                : notes.length === 0 ? (
                  <div className="empty-card slim">
                    <BookOpen size={40} />
                    <h3>No notes yet</h3>
                    <p>Took part in {name}? A few lines on what worked will help next year’s batch.</p>
                    <button className="btn btn-primary ss-tap" onClick={write}><Plus size={15} /> Add the first note</button>
                  </div>
                ) : (
                  <NoteList notes={shown} onEdit={(note) => setForm({ note })} onDeleted={(id) => setNotes((all) => all.filter((x) => x.id !== id))} />
                )}
          </section>
        </>
      )}
      {form && (
        <NoteForm note={form.note} seriesKey={seriesKey} competitionId={open?.id || listed?.id || ''}
          seasonYear={open ? seasonYearOf(open) : undefined} onClose={() => setForm(null)} onSaved={saved} />
      )}
    </div>
  );
}
