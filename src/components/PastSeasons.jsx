import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useAppData } from '../App';
import seasonData from '../data/seasonMap.json';
import { matchSeries, seriesKeyFor, usualDates, describeOpening, dayMonth, kindLabel, safeLink, istToday } from '../season';
import { fetchNotes, deleteNote, ownsNote, seasonErrorText } from '../supabase/season';
import NoteForm from './NoteForm';
import '../season.css';

// "From past seasons" on a competition's page, and the pieces the playbook
// page shares with it.

export const SERIES = seasonData.series;
export const SERIES_BY_KEY = new Map(SERIES.map((s) => [s.key, s]));
// The year a competition's season belongs to: its deadline's, else this year.
export const seasonYearOf = (comp) => Number(/^\d{4}/.exec(comp?.deadline || '')?.[0] || istToday().slice(0, 4));

const teamWords = (t) => {
  const s = String(t || '').trim();
  if (!s) return '';
  if (s === '1') return 'On your own';
  const [a, b] = s.split('-');
  return b ? `Teams of ${a} to ${b}` : `Teams of ${a}`;
};
const shortLink = (url) => {
  try { const u = new URL(url); const s = (u.host + u.pathname).replace(/\/$/, ''); return s.length > 56 ? `${s.slice(0, 54)}…` : s; } catch { return url; }
};

// What is known from Unstop: the usual opening, then each season.
export function SeriesFacts({ series }) {
  if (!series?.seasons?.length) return null;
  const u = usualDates(series);
  return (
    <div className="ss-facts">
      {u && <p className="ss-usual">{describeOpening(u)}</p>}
      <ul className="ss-seasons">
        {series.seasons.map((s) => {
          const url = safeLink(s.url);
          return (
            <li key={`${s.year}-${s.opens}`}>
              <strong>{s.year}</strong>
              <span>{[`${dayMonth(s.opens)} to ${dayMonth(s.closes)}`, teamWords(s.team), s.registered > 0 && `${s.registered.toLocaleString('en-IN')} registered`].filter(Boolean).join(' · ')}</span>
              {url && <a href={url} target="_blank" rel="noopener noreferrer">Unstop page</a>}
            </li>
          );
        })}
      </ul>
      <p className="muted sm">Dates are from Unstop, so the next season may differ.</p>
    </div>
  );
}

export function useNotes(key) {
  const [notes, setNotes] = useState(null); // null = loading
  const [error, setError] = useState('');
  const load = useCallback(() => {
    if (!key) return undefined;
    let live = true;
    setNotes(null);
    setError('');
    fetchNotes(key).then((n) => live && setNotes(n), (e) => { if (live) { setNotes([]); setError(seasonErrorText(e, 'Could not load the notes.')); } });
    return () => { live = false; };
  }, [key]);
  useEffect(load, [load]);
  return { notes, error, reload: load, setNotes };
}

export function LoadError({ text, onRetry }) {
  return (
    <div className="ss-error" role="alert">
      <p className="form-error">{text}</p>
      {onRetry && <button className="btn btn-secondary slim" onClick={onRetry}><RefreshCw size={14} /> Try again</button>}
    </div>
  );
}

export function NotesLoading({ count = 2 }) {
  return <div className="ss-notes" aria-label="Loading notes">{Array.from({ length: count }, (_, i) => <div key={i} className="skeleton ss-skel" />)}</div>;
}

// The notes, newest season first. Own notes can be edited; own or, for
// admins, any can be deleted. Text is shown as text, links only if http(s).
export function NoteList({ notes, onEdit, onDeleted }) {
  const { me, user, isAdmin } = useAppData();
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState({});
  const remove = async (id) => {
    setBusy(true);
    try { await deleteNote(id); setAsking(null); onDeleted?.(id); }
    catch (e) { setError((x) => ({ ...x, [id]: seasonErrorText(e, 'That note could not be deleted.') })); }
    setBusy(false);
  };
  return (
    <div className="ss-notes">
      {notes.map((n) => {
        const mine = ownsNote(n, { me, user });
        const url = safeLink(n.link);
        return (
          <article key={n.id} className="ss-note">
            <div className="ss-row">
              <span className={`ss-kind ${n.kind}`}>{kindLabel(n.kind)}</span>
              <span className="mini-tag">{n.seasonYear}</span>
              {n.result && <span className="mini-tag">{n.result}</span>}
            </div>
            <p className="ss-note-body">{n.body}</p>
            {url && <a className="ss-note-link" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> {shortLink(url)}</a>}
            {asking === n.id ? (
              <div className="ss-confirm">
                <span>Delete this note for everyone?</span>
                <button className="btn btn-danger slim" disabled={busy} onClick={() => remove(n.id)}>{busy ? 'Deleting…' : 'Delete'}</button>
                <button className="btn btn-ghost slim" disabled={busy} onClick={() => setAsking(null)}>Keep it</button>
              </div>
            ) : (
              <div className="ss-note-foot">
                <span>By {n.authorName || 'someone'}{mine ? ' (you)' : ''}</span>
                {(mine || isAdmin) && (
                  <span className="ss-note-actions">
                    {mine && onEdit && <button className="icon-btn" aria-label="Edit note" title="Edit" onClick={() => onEdit(n)}><Pencil size={15} /></button>}
                    <button className="icon-btn danger" aria-label="Delete note" title="Delete" onClick={() => { setError((x) => ({ ...x, [n.id]: '' })); setAsking(n.id); }}><Trash2 size={15} /></button>
                  </span>
                )}
              </div>
            )}
            {error[n.id] && <p className="form-error">{error[n.id]}</p>}
          </article>
        );
      })}
    </div>
  );
}

const SHOWN = 3;

// On a competition's page: <PastSeasons competition={competition} />
export default function PastSeasons({ competition }) {
  const { config, me, isAdmin, openClaim } = useAppData();
  const upgraded = !!config?.upgraded;
  const series = useMemo(() => (competition ? matchSeries(competition, SERIES) : null), [competition]);
  const key = useMemo(() => (competition ? seriesKeyFor(competition, SERIES) : ''), [competition]);
  const { notes, error, reload, setNotes } = useNotes(upgraded ? key : '');
  const [form, setForm] = useState(null); // null | {} | { note }
  if (!upgraded || !competition) return null;

  const write = () => (me || isAdmin ? setForm({}) : openClaim?.());
  const saved = (n, edited) => setNotes((all) => (edited ? all.map((x) => (x.id === n.id ? n : x)) : [n, ...(all || [])])
    .sort((a, b) => b.seasonYear - a.seasonYear || String(b.createdAt).localeCompare(String(a.createdAt))));
  return (
    <section className="ss-section" aria-labelledby="ss-past">
      <div className="ss-section-head">
        <h2 className="section-title sm" id="ss-past">From past seasons</h2>
        <button className="btn btn-secondary slim" onClick={write}><Plus size={14} /> Add a note</button>
      </div>
      <SeriesFacts series={series} />
      {error ? <LoadError text={error} onRetry={reload} />
        : notes === null ? <NotesLoading />
          : notes.length === 0 ? (
            <div className="ss-empty-inline">
              <span>No notes yet. Took part before? Tell next year’s batch what you learned.</span>
            </div>
          ) : (
            <div className="ss-stack">
              <NoteList notes={notes.slice(0, SHOWN)} onEdit={(note) => setForm({ note })} onDeleted={(id) => setNotes((all) => all.filter((x) => x.id !== id))} />
              {notes.length > SHOWN && <Link to={`/playbook/${key}`} className="btn btn-ghost slim ss-more">See all {notes.length} notes</Link>}
            </div>
          )}
      {form && (
        <NoteForm note={form.note} seriesKey={key} competitionId={competition.id} seasonYear={seasonYearOf(competition)}
          onClose={() => setForm(null)} onSaved={saved} />
      )}
    </section>
  );
}
