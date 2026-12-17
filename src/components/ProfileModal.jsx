import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import Modal from './Modal';
import { updateProfile, errorText } from '../supabase/services';
import {
  SKILL_SUGGESTIONS, THEME_SUGGESTIONS, LIST_MAX, WORD_MAX, BIO_MAX, cleanList, hasWord,
} from '../teammates';

// Pick from a few common words, or add your own.
export function WordPicker({ label, hint, suggestions, value, onChange, max = LIST_MAX }) {
  const [text, setText] = useState('');
  const id = useId();
  const own = value.filter((w) => !hasWord(suggestions, w));
  const toggle = (w) => onChange(hasWord(value, w) ? value.filter((x) => x.toLowerCase() !== w.toLowerCase()) : cleanList([...value, w], max));
  const add = () => {
    const words = text.split(',').map((w) => w.trim()).filter(Boolean);
    if (words.length) onChange(cleanList([...value, ...words], max));
    setText('');
  };
  return (
    <div className="form-group">
      <span className="form-label" id={`${id}-label`}>{label}</span>
      {hint && <p className="muted sm word-hint">{hint}</p>}
      <div className="word-chips" role="group" aria-labelledby={`${id}-label`}>
        {suggestions.map((w) => (
          <button key={w} type="button" className={`filter-chip subtle${hasWord(value, w) ? ' active' : ''}`} aria-pressed={hasWord(value, w)} onClick={() => toggle(w)}>{w}</button>
        ))}
        {own.map((w) => (
          <button key={w} type="button" className="filter-chip subtle active" aria-label={`Remove ${w}`} onClick={() => toggle(w)}>{w} <X size={11} /></button>
        ))}
      </div>
      {value.length < max && (
        <div className="word-add">
          <input id={id} className="form-input slim" placeholder="Your own words" maxLength={WORD_MAX * 3} value={text}
            aria-label={`Add to ${label.toLowerCase()}`}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <button type="button" className="btn btn-secondary slim" onClick={add} disabled={!text.trim()}><Plus size={13} /> Add</button>
        </div>
      )}
    </div>
  );
}

// Your skills, themes and one line about you.
export default function ProfileModal({ member, onClose, onSaved }) {
  const [skills, setSkills] = useState(member.skills || []);
  const [themes, setThemes] = useState(member.themes || []);
  const [bio, setBio] = useState(member.bio || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const bioId = useId();
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await updateProfile(member.id, { skills: cleanList(skills), themes: cleanList(themes), bio: bio.trim().slice(0, BIO_MAX) });
      onSaved?.();
      onClose();
    } catch (e) { setError(errorText(e, 'Your profile didn’t save. Please try again.')); setSaving(false); }
  };
  return (
    <Modal onClose={onClose} title="Your profile">
      <div className="form-grid">
        <p className="muted sm">Teams looking for people see this, and so do people looking for a team.</p>
        <WordPicker label="What you are good at" suggestions={SKILL_SUGGESTIONS} value={skills} onChange={setSkills} />
        <WordPicker label="What you like working on" suggestions={THEME_SUGGESTIONS} value={themes} onChange={setThemes} />
        <div className="form-group">
          <label className="form-label" htmlFor={bioId}>One line about you</label>
          <input id={bioId} className="form-input" maxLength={BIO_MAX} placeholder="Ex-analyst, love a good market sizing" value={bio} onChange={(e) => setBio(e.target.value)} />
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </Modal>
  );
}
