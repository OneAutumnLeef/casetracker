import { useId, useMemo, useState } from 'react';
import { UserSearch } from 'lucide-react';
import Modal from './Modal';
import { useAppData } from '../App';
import seasonData from '../data/seasonMap.json';
import { NOTE_KINDS, RESULT_SUGGESTIONS, checkNote, derivedKey, matchSeries, istToday, titleFromKey } from '../season';
import { addNote, updateNote, seasonErrorText } from '../supabase/season';
import '../season.css';

const SERIES = seasonData.series;
const NOT_LINKED = 'Pick your name from the roster first, then post.';

// Write or edit a playbook note. Open it filled in from anywhere:
//   <NoteForm seriesKey="hul-lime" competitionId="unstop_1" seasonYear={2026} result="Won" onClose onSaved />
// Without seriesKey it asks which competition. With `note` it edits that note.
export default function NoteForm({ note, seriesKey = '', competitionId = '', seasonYear, result = '', title, onClose, onSaved }) {
  const { me, isAdmin, competitions = [], openClaim, config } = useAppData();
  const editing = !!note;
  const ids = useId();
  const [pick, setPick] = useState('');
  const [kind, setKind] = useState(note?.kind || 'tip');
  const [year, setYear] = useState(String(note?.seasonYear || seasonYear || istToday().slice(0, 4)));
  const [res, setRes] = useState(note?.result ?? result ?? '');
  const [body, setBody] = useState(note?.body || '');
  const [link, setLink] = useState(note?.link || '');
  const [senior, setSenior] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const fixedKey = note?.seriesKey || seriesKey;
  // Without a competition given: the known series, then other listed competitions.
  const choices = useMemo(() => {
    if (fixedKey) return null;
    const known = [...SERIES].sort((a, b) => a.company.localeCompare(b.company) || a.name.localeCompare(b.name))
      .map((s) => ({ value: `s:${s.key}`, label: `${s.company}: ${s.name}`, key: s.key, compId: '' }));
    const listed = competitions.filter((c) => !c.archived && !matchSeries(c, SERIES))
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
      .map((c) => ({ value: `c:${c.id}`, label: c.organizer ? `${c.name} (${c.organizer})` : c.name, key: derivedKey(c), compId: c.id }));
    return { known, listed };
  }, [fixedKey, competitions]);
  const chosen = choices && [...choices.known, ...choices.listed].find((x) => x.value === pick);
  const key = fixedKey || chosen?.key || '';
  const compId = note?.competitionId ?? (fixedKey ? competitionId : chosen?.compId || '');

  // Which competition, in words, when it was given.
  const about = useMemo(() => {
    if (!fixedKey) return '';
    const s = SERIES.find((x) => x.key === fixedKey);
    if (s) return `${s.name} (${s.company})`;
    return competitions.find((c) => c.id === competitionId)?.name || titleFromKey(fixedKey);
  }, [fixedKey, competitionId, competitions]);
  const canPost = editing || !!me || isAdmin;
  const length = body.trim().length;

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!canPost) { setError(NOT_LINKED); return; }
    const n = { seriesKey: key, competitionId: compId, seasonYear: Number(year), result: res, kind, body, link, authorName: isAdmin && !editing ? senior : '' };
    const problem = checkNote(n);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError('');
    try {
      const saved = editing ? await updateNote(note.id, n) : await addNote(n, { me });
      onSaved?.(saved, editing);
      onClose();
    } catch (err) {
      setError(seasonErrorText(err, 'The note was not saved. Please try again.'));
      setBusy(false);
    }
  };

  const hint = NOTE_KINDS.find((k) => k.value === kind)?.hint;
  if (config && !config.upgraded) return null; // the old database has no playbook
  return (
    <Modal onClose={onClose} title={title || (editing ? 'Edit your note' : 'Add a note for next year')}>
      <form onSubmit={submit} noValidate>
        <div className="form-grid">
          {about && <p className="muted sm">About <strong style={{ color: 'var(--text)' }}>{about}</strong></p>}
          {!canPost && (
            <div className="ss-error">
              <p className="form-error">{NOT_LINKED}</p>
              <button type="button" className="btn btn-secondary slim ss-tap" onClick={() => { onClose(); openClaim?.(); }}><UserSearch size={14} /> Find my name</button>
            </div>
          )}
          {choices && (
            <div className="form-group">
              <label className="form-label" htmlFor={`${ids}-c`}>Competition</label>
              <select id={`${ids}-c`} className="form-input" value={pick} onChange={(e) => setPick(e.target.value)} required>
                <option value="">Pick one</option>
                <optgroup label="Comes back every year">
                  {choices.known.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                </optgroup>
                {choices.listed.length > 0 && (
                  <optgroup label="Other competitions on CaseTracker">
                    {choices.listed.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                  </optgroup>
                )}
              </select>
            </div>
          )}

          <div className="form-group">
            <span className="form-label" id={`${ids}-k`}>What kind of note</span>
            <div className="ss-kinds" role="group" aria-labelledby={`${ids}-k`}>
              {NOTE_KINDS.map((k) => (
                <button key={k.value} type="button" className={`filter-chip subtle${kind === k.value ? ' active' : ''}`} aria-pressed={kind === k.value} onClick={() => setKind(k.value)}>{k.label}</button>
              ))}
            </div>
            {hint && <p className="ss-hint">{hint}</p>}
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor={`${ids}-y`}>Year you took part</label>
              <input id={`${ids}-y`} className="form-input" type="number" inputMode="numeric" min="2000" max="2100" value={year} onChange={(e) => setYear(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor={`${ids}-r`}>How far you got (optional)</label>
              <input id={`${ids}-r`} className="form-input" list={`${ids}-rl`} maxLength={60} value={res} onChange={(e) => setRes(e.target.value)} placeholder="For example: Runner-up" />
              <datalist id={`${ids}-rl`}>{RESULT_SUGGESTIONS.map((r) => <option key={r} value={r} />)}</datalist>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor={`${ids}-b`}>Your note</label>
            <textarea id={`${ids}-b`} className="form-input" rows={6} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)}
              placeholder="What should next year's batch know? What worked, what you would do differently." />
            <p className={`ss-count${length > 2000 ? ' over' : ''}`}>{length.toLocaleString('en-IN')} / 2,000</p>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor={`${ids}-l`}>Link (optional)</label>
            <input id={`${ids}-l`} className="form-input" type="url" inputMode="url" maxLength={500} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
            <p className="ss-hint">A deck, a video or an article. Everyone in the batch can open it.</p>
          </div>

          {isAdmin && !editing && (
            <div className="form-group">
              <label className="form-label" htmlFor={`${ids}-s`}>Posting a senior’s advice? Their name (optional)</label>
              <input id={`${ids}-s`} className="form-input" maxLength={120} value={senior} onChange={(e) => setSenior(e.target.value)} placeholder="Leave empty to post as yourself" />
            </div>
          )}
        </div>
        <div className="modal-actions">
          {error && canPost && <p className="form-error" role="alert">{error}</p>}
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !canPost}>{busy ? 'Saving…' : editing ? 'Save' : 'Post note'}</button>
        </div>
      </form>
    </Modal>
  );
}
