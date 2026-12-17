import { useEffect, useId, useState } from 'react';
import { Megaphone, RefreshCw, Trash2 } from 'lucide-react';
import { useAppData } from '../App';
import { checkAnnouncement } from '../season';
import { fetchAnnouncements, addAnnouncement, deleteAnnouncement, seasonErrorText } from '../supabase/season';
import '../season.css';

const DAYS = [1, 3, 7, 14, 30];
const until = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

// Admin page panel: write an announcement (400 characters, a link, how many
// days it shows), see the current ones, delete one. `toast` is optional.
export default function AdminAnnouncements({ toast }) {
  const { config } = useAppData();
  const ids = useId();
  const [list, setList] = useState(null); // null = loading
  const [loadError, setLoadError] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState('');
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(null);
  const load = () => {
    setList(null);
    setLoadError('');
    fetchAnnouncements({ fresh: true }).then(setList, (e) => { setList([]); setLoadError(seasonErrorText(e, 'Could not load the announcements.')); });
  };
  useEffect(() => { if (config?.upgraded) load(); }, [config?.upgraded]);
  if (!config?.upgraded) return null;

  const say = (m) => toast?.(m, 4000);
  const post = async (e) => {
    e.preventDefault();
    const problem = checkAnnouncement({ body, link, days });
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError('');
    try {
      const a = await addAnnouncement({ body, link, days });
      setList((l) => [a, ...(l || [])]);
      setBody(''); setLink('');
      say('Posted. Everyone sees it the next time they open CaseTracker.');
    } catch (err) { setError(seasonErrorText(err, 'The announcement was not saved. Please try again.')); }
    setBusy(false);
  };
  const remove = async (id) => {
    setBusy(true);
    try { await deleteAnnouncement(id); setList((l) => l.filter((x) => x.id !== id)); setAsking(null); say('Deleted.'); }
    catch (err) { setError(seasonErrorText(err, 'That announcement could not be deleted.')); }
    setBusy(false);
  };

  return (
    <div className="panel">
      <h3 className="panel-title with-action">
        <span><Megaphone size={16} /> Announcements</span>
        <button className="icon-btn" title="Check again" aria-label="Check again" onClick={load}><RefreshCw size={14} /></button>
      </h3>
      <p className="muted sm">Shows at the top of everyone’s page until it runs out. Each person can hide it on their phone.</p>
      <form onSubmit={post} className="ss-stack" style={{ marginTop: 14 }} noValidate>
        <div className="form-group">
          <label className="form-label" htmlFor={`${ids}-b`}>Message</label>
          <textarea id={`${ids}-b`} className="form-input" rows={3} maxLength={400} value={body} onChange={(e) => setBody(e.target.value)} placeholder="For example: HUL LIME briefing today at 6 pm in the auditorium." style={{ minHeight: 90 }} />
          <p className={`ss-count${body.trim().length > 400 ? ' over' : ''}`}>{body.trim().length} / 400</p>
        </div>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor={`${ids}-l`}>Link (optional)</label>
            <input id={`${ids}-l`} className="form-input" type="url" inputMode="url" maxLength={500} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
          </div>
          <div className="form-group" style={{ flex: '0 1 140px' }}>
            <label className="form-label" htmlFor={`${ids}-d`}>Show for</label>
            <select id={`${ids}-d`} className="form-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {DAYS.map((d) => <option key={d} value={d}>{d === 1 ? '1 day' : `${d} days`}</option>)}
            </select>
          </div>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary full ss-tap" disabled={busy || !body.trim()}>{busy ? 'Posting…' : 'Post announcement'}</button>
      </form>

      <div className="admin-list">
        {list === null && <p className="muted sm">Loading…</p>}
        {loadError && <p className="form-error">{loadError}</p>}
        {list?.length === 0 && !loadError && <p className="muted sm">Nothing is showing right now.</p>}
        {list?.map((a) => (
          <div key={a.id} className="ss-ann-row">
            <div>
              <p>{a.body}</p>
              <em>Shows until {until(a.expiresAt)}{a.link ? ' · with a link' : ''}</em>
              {asking === a.id && (
                <div className="ss-confirm" style={{ marginTop: 8 }}>
                  <span>Take it down for everyone?</span>
                  <button className="btn btn-danger slim" disabled={busy} onClick={() => remove(a.id)}>Delete</button>
                  <button className="btn btn-ghost slim" disabled={busy} onClick={() => setAsking(null)}>Keep it</button>
                </div>
              )}
            </div>
            {asking !== a.id && <button className="icon-btn danger" aria-label="Delete announcement" title="Delete" onClick={() => setAsking(a.id)}><Trash2 size={15} /></button>}
          </div>
        ))}
      </div>
    </div>
  );
}
