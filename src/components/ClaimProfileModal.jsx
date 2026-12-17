import { useMemo, useState } from 'react';
import { CheckCircle2, UserPlus, Search } from 'lucide-react';
import Modal from './Modal';
import Avatar from './Avatar';
import { useAppData } from '../App';
import { claimProfile, addMember, errorText } from '../supabase/services';
import { DOMAINS, sectionLabel } from '../utils';

// Post-sign-in identity step: find yourself on the list, confirm it's you, or
// add yourself if you're not on it. The database decides: a name that belongs
// to someone else is refused, and its message is shown here.
export default function ClaimProfileModal({ onClose }) {
  const { members, allMembers, currentBatch, user, me } = useAppData();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(null); // waiting for "yes, that's me"
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [addingSelf, setAddingSelf] = useState(false);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Current batch by default; searching also finds people from earlier ones.
    const list = q ? allMembers.filter((m) => m.name?.toLowerCase().includes(q)) : members;
    // Unclaimed first, then alphabetical.
    return [...list].sort((a, b) => (a.uid ? 1 : 0) - (b.uid ? 1 : 0) || (a.name || '').localeCompare(b.name || '')).slice(0, 40);
  }, [members, allMembers, search]);

  const claim = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await claimProfile(picked.id);
      if (res.ok) { onClose(); return; }
      setError(res.message);
    } catch (e) { setError(errorText(e, 'Could not link you to that name. Please try again.')); }
    setBusy(false);
  };

  if (addingSelf) return <AddSelfForm onBack={() => setAddingSelf(false)} onClose={onClose} />;

  if (picked) {
    return (
      <Modal onClose={onClose} title="Is this you?">
        <div className="form-grid">
          <div className="claim-confirm">
            <Avatar member={picked} size={56} />
            <div>
              <p className="claim-question">You are <strong>{picked.name}</strong>{picked.section ? <>, <strong>Section {picked.section}</strong></> : ''}?</p>
              <p className="muted sm">
                {[picked.background === 'engineering' ? 'Engineering' : 'Non-engineering', picked.domain !== 'General' && picked.domain, picked.batch].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>
          <p className="muted sm">
            Your account <strong>{user.email}</strong> will be linked to this name, and you join teams as this person.
            {me && me.id !== picked.id && <> You will no longer be <strong>{me.name}</strong>.</>}
          </p>
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
        <div className="modal-actions between">
          <button className="btn btn-ghost" onClick={() => { setPicked(null); setError(''); }} disabled={busy}>No, go back</button>
          <button className="btn btn-primary" onClick={claim} disabled={busy}>{busy ? 'Linking…' : 'Yes, that’s me'}</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal onClose={onClose} title={me ? 'Pick a different name' : 'Which name is yours?'}>
      <div className="form-grid">
        <p className="muted sm">
          Signed in as <strong>{user.email}</strong>. Pick your name so you can join teams and see your own deadlines.
        </p>
        <div className="search-bar slim">
          <Search size={16} />
          <input className="form-input" placeholder="Search your name…" value={search} autoFocus onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="claim-list">
          {matches.length === 0 && <p className="muted sm">{search.trim() ? `No one matches “${search}”.` : 'Nobody is on the list yet. Search for your name, or add yourself below.'}</p>}
          {matches.map((m) => {
            const mine = m.uid === user.uid;
            const taken = m.uid && !mine;
            return (
              <button
                key={m.id}
                className={`claim-row${taken ? ' taken' : ''}${mine ? ' mine' : ''}`}
                disabled={taken || mine}
                onClick={() => setPicked(m)}
              >
                <Avatar member={m} size={30} />
                <span className="claim-name">{m.name}</span>
                <span className="claim-tags">
                  {currentBatch && m.batch && m.batch !== currentBatch && <span className="mini-tag">{m.batch}</span>}
                  {m.section && <span className="mini-tag">{sectionLabel(m.section)}</span>}
                  <span className="mini-tag bg">{m.background === 'engineering' ? 'Eng' : 'Non-eng'}</span>
                </span>
                {mine && <span className="claim-state mine"><CheckCircle2 size={14} /> You</span>}
                {taken && <span className="claim-state">taken</span>}
              </button>
            );
          })}
        </div>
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
  const [added, setAdded] = useState(null);
  const [error, setError] = useState('');
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const save = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    setError('');
    try {
      // Keep the new entry if only the linking fails, so a second try doesn't add it twice.
      const entry = added || await addMember({ ...form, name: form.name.trim(), section: form.section.trim().toUpperCase() });
      setAdded(entry);
      const res = await claimProfile(entry.id);
      if (res.ok) { onClose(); return; }
      setError(res.message);
    } catch (e) { setError(errorText(e, 'Could not add you right now. Please try again.')); }
    setSaving(false);
  };

  return (
    <Modal onClose={onClose} title="Add yourself">
      <div className="form-grid">
        <p className="muted sm">
          Search the list once more first. Your name may be there with a different spelling, and picking it
          is better than being on the list twice.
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
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="modal-actions between">
        <button className="btn btn-ghost" onClick={onBack}>← Back to the list</button>
        <button className="btn btn-primary" onClick={save} disabled={saving || !form.name.trim()}>
          {saving ? 'Adding…' : 'Add me'}
        </button>
      </div>
    </Modal>
  );
}
