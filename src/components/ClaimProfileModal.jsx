import { useMemo, useState } from 'react';
import { CheckCircle2, UserPlus, Search } from 'lucide-react';
import Modal from './Modal';
import Avatar from './Avatar';
import { useAppData } from '../App';
import { claimProfile, addMember } from '../supabase/services';
import { DOMAINS, sectionLabel } from '../utils';

// Post-sign-in identity step: find yourself on the roster and claim your
// entry, or add yourself if you're not on it. Claiming is transactional —
// a profile someone else already claimed fails loudly instead of silently
// stealing it.
export default function ClaimProfileModal({ onClose }) {
  const { members, user, me } = useAppData();
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [addingSelf, setAddingSelf] = useState(false);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? members.filter((m) => m.name?.toLowerCase().includes(q)) : members;
    // Unclaimed first, then alphabetical.
    return [...list].sort((a, b) => (a.uid ? 1 : 0) - (b.uid ? 1 : 0) || (a.name || '').localeCompare(b.name || '')).slice(0, 40);
  }, [members, search]);

  const claim = async (m) => {
    if (m.uid && m.uid !== user.uid) return;
    setBusyId(m.id);
    setError('');
    try {
      const res = await claimProfile(m.id);
      if (res.ok) onClose();
      else if (res.reason === 'taken') setError(`"${m.name}" was just claimed by someone else — if that's wrong, ask an admin to release it.`);
      else setError('Could not claim that profile — try again.');
    } catch {
      setError('Could not claim right now — check your connection and try again.');
    } finally { setBusyId(''); }
  };

  if (addingSelf) return <AddSelfForm onBack={() => setAddingSelf(false)} onClose={onClose} />;

  return (
    <Modal onClose={onClose} title={me ? 'Switch your profile' : 'Who are you?'}>
      <div className="form-grid">
        <p className="muted sm">
          Signed in as <strong>{user.email}</strong>. Pick your name — your account gets linked to it,
          and the app personalizes deadlines, teams and reminders for you.
        </p>
        <div className="search-bar slim">
          <Search size={16} />
          <input className="form-input" placeholder="Search your name…" value={search} autoFocus onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="claim-list">
          {matches.length === 0 && <p className="muted sm">No one matches “{search}”.</p>}
          {matches.map((m) => {
            const mine = m.uid === user.uid;
            const taken = m.uid && !mine;
            return (
              <button
                key={m.id}
                className={`claim-row${taken ? ' taken' : ''}${mine ? ' mine' : ''}`}
                disabled={taken || busyId === m.id}
                onClick={() => claim(m)}
              >
                <Avatar member={m} size={30} />
                <span className="claim-name">{m.name}</span>
                <span className="claim-tags">
                  {m.section && <span className="mini-tag">{sectionLabel(m.section)}</span>}
                  <span className="mini-tag bg">{m.background === 'engineering' ? 'Eng' : 'Non-eng'}</span>
                </span>
                {mine && <span className="claim-state mine"><CheckCircle2 size={14} /> You</span>}
                {taken && <span className="claim-state">claimed</span>}
                {busyId === m.id && <span className="claim-state">linking…</span>}
              </button>
            );
          })}
        </div>
        {error && <p className="sm" style={{ color: 'var(--red)' }}>{error}</p>}
      </div>
      <div className="modal-actions between">
        <button className="btn btn-secondary" onClick={() => setAddingSelf(true)}><UserPlus size={15} /> I'm not on the list</button>
        <button className="btn btn-ghost" onClick={onClose}>Later</button>
      </div>
    </Modal>
  );
}

function AddSelfForm({ onBack, onClose }) {
  const { user } = useAppData();
  const [form, setForm] = useState({
    name: user.displayName || '', gender: 'male', background: 'engineering', domain: 'General', section: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const save = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    setError('');
    try {
      const created = await addMember({ ...form, name: form.name.trim(), section: form.section.trim().toUpperCase() });
      await claimProfile(created.id);
      onClose();
    } catch {
      setError('Could not add you right now — try again.');
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose} title="Add yourself">
      <div className="form-grid">
        <p className="muted sm">
          Check with your section rep first — if you were bulk-imported under a different spelling,
          claiming that entry is better than creating a duplicate.
        </p>
        <div className="form-group">
          <label className="form-label">Full name *</label>
          <input className="form-input" value={form.name} autoFocus onChange={(e) => set('name', e.target.value)} />
        </div>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label">Gender</label>
            <select className="form-input" value={form.gender} onChange={(e) => set('gender', e.target.value)}>
              <option value="male">Male</option><option value="female">Female</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Background</label>
            <select className="form-input" value={form.background} onChange={(e) => set('background', e.target.value)}>
              <option value="engineering">Engineering</option><option value="non-engineering">Non-Engineering</option>
            </select>
          </div>
        </div>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label">Section</label>
            <input className="form-input" placeholder="A" maxLength={3} value={form.section} onChange={(e) => set('section', e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">Domain / track</label>
            <select className="form-input" value={form.domain} onChange={(e) => set('domain', e.target.value)}>
              {DOMAINS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        </div>
        {error && <p className="sm" style={{ color: 'var(--red)' }}>{error}</p>}
      </div>
      <div className="modal-actions between">
        <button className="btn btn-ghost" onClick={onBack}>← Back to the list</button>
        <button className="btn btn-primary" onClick={save} disabled={saving || !form.name.trim()}>
          {saving ? 'Adding…' : 'Add & link me'}
        </button>
      </div>
    </Modal>
  );
}
