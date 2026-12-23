import { cloneElement, useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Modal from './Modal';
import { addCompetition, updateCompetition, newId, errorText } from '../supabase/services';
import { EVENT_TYPE_KEYS, eventType } from '../utils';
import { parseTags, tagLabel } from '../tags';

const STATUS_OPTIONS = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'open', label: 'Registration open' },
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
];

// "2–4" from the sizes, or one number.
const autoLabel = (min, max) => (min && max && min !== max ? `${min}–${max}` : String(max || min || ''));

// A label tied to its field, so a screen reader says what the field is for.
function Field({ label, children }) {
  const id = useId();
  return (
    <div className="form-group">
      <label className="form-label" htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
    </div>
  );
}

// What the form sends, from what is typed in it.
function toPayload(form, timeline) {
  const min = Number(form.teamSizeMin) || 0;
  const max = Number(form.teamSize) || 0;
  return {
    ...form,
    teamSizeMin: min,
    teamSize: max,
    rounds: Number(form.rounds) || 0,
    teamSizeLabel: form.teamSizeLabel.trim() || autoLabel(min, max),
    tags: parseTags(form.tags),
    isIndividual: max === 1 ? true : form.isIndividual,
    timeline: timeline
      .filter((r) => r.label.trim())
      .map((r) => ({ label: r.label.trim(), date: r.date || '', time: r.time || '', type: r.type || 'event' })),
  };
}

// One form, used for both creating and editing a competition.
export default function CompetitionFormModal({ competition, onClose, onSaved }) {
  const editing = Boolean(competition);
  const [newCompId] = useState(() => newId('comp')); // the same on every try
  const [initial] = useState(() => ({
    name: competition?.name || '',
    organizer: competition?.organizer || '',
    description: competition?.description || '',
    problemStatement: competition?.problemStatement || '',
    format: competition?.format || '',
    imageUrl: competition?.imageUrl || '',
    externalLink: competition?.externalLink || '',
    teamSizeMin: competition?.teamSizeMin ?? '',
    teamSize: competition?.teamSize ?? '',
    // Only a label someone typed. The automatic one follows the sizes.
    teamSizeLabel: competition?.teamSizeLabel && competition.teamSizeLabel !== autoLabel(competition.teamSizeMin || 0, competition.teamSize || 0)
      ? competition.teamSizeLabel : '',
    rounds: competition?.rounds ?? '',
    deadline: competition?.deadline || '',
    prize: competition?.prize || '',
    regFee: editing ? competition.regFee || '' : 'Free',
    eligibility: competition?.eligibility || '',
    tags: (competition?.tags || []).map(tagLabel).join(', '),
    status: competition?.status || 'upcoming',
    isIndividual: competition?.isIndividual || false,
    unconfirmed: competition?.unconfirmed || false,
  }));
  const [form, setForm] = useState(initial);
  const [initialTimeline] = useState(() => (competition?.timeline || []).map((e) => ({ label: '', date: '', time: '', type: 'event', ...e })));
  const [timeline, setTimeline] = useState(initialTimeline);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const setRow = (i, k, v) => setTimeline((rows) => rows.map((r, idx) => (idx === i ? { ...r, [k]: v } : r)));
  const addRow = () => setTimeline((rows) => [...rows, { label: '', date: '', time: '', type: 'round' }]);
  const removeRow = (i) => setTimeline((rows) => rows.filter((_, idx) => idx !== i));

  const handleSave = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    setError('');
    const payload = toPayload(form, timeline);
    // Someone else may have changed other fields meanwhile: send only what was
    // changed here, so their changes stay.
    const before = toPayload(initial, initialTimeline);
    const changed = Object.fromEntries(Object.entries(payload).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])));
    try {
      if (editing && !Object.keys(changed).length) { onClose(); return; }
      const result = editing ? await updateCompetition(competition.id, changed) : await addCompetition(payload, newCompId);
      onSaved?.(result);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose} title={editing ? 'Edit competition' : 'New competition'}>
      <div className="form-grid">
        <Field label="Competition name *">
          <input className="form-input" placeholder="e.g. Trilytics '26" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus />
        </Field>
        <Field label="Organizer">
          <input className="form-input" placeholder="e.g. IIM Calcutta" value={form.organizer} onChange={(e) => set('organizer', e.target.value)} />
        </Field>
        <Field label="Description">
          <textarea className="form-input" placeholder="Short summary of the competition…" value={form.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        <Field label="Problem statement / what it asks for">
          <textarea className="form-input" placeholder="The actual task teams must solve…" value={form.problemStatement} onChange={(e) => set('problemStatement', e.target.value)} />
        </Field>
        <Field label="Format / rounds breakdown">
          <textarea className="form-input" placeholder="e.g. R1 Quiz → R2 Deck → R3 Finale" value={form.format} onChange={(e) => set('format', e.target.value)} />
        </Field>

        <div className="form-row">
          <Field label="Image URL">
            <input className="form-input" placeholder="https://… (logo / banner)" value={form.imageUrl} onChange={(e) => set('imageUrl', e.target.value)} />
          </Field>
          <Field label="Official link">
            <input className="form-input" placeholder="https://unstop.com/…" value={form.externalLink} onChange={(e) => set('externalLink', e.target.value)} />
          </Field>
        </div>

        <div className="form-row">
          <Field label="Min team size">
            <input className="form-input" type="number" min="0" placeholder="1" value={form.teamSizeMin} onChange={(e) => set('teamSizeMin', e.target.value)} />
          </Field>
          <Field label="Max team size">
            <input className="form-input" type="number" min="0" placeholder="4" value={form.teamSize} onChange={(e) => set('teamSize', e.target.value)} />
          </Field>
          <Field label="Size label (optional)">
            <input className="form-input" placeholder="auto: 1–4" value={form.teamSizeLabel} onChange={(e) => set('teamSizeLabel', e.target.value)} />
          </Field>
        </div>

        <div className="form-row">
          <Field label="Rounds">
            <input className="form-input" type="number" min="0" value={form.rounds} onChange={(e) => set('rounds', e.target.value)} />
          </Field>
          <Field label="Deadline">
            <input className="form-input" type="date" value={form.deadline} onChange={(e) => set('deadline', e.target.value)} />
          </Field>
          <Field label="Prize">
            <input className="form-input" placeholder="₹2,50,000" value={form.prize} onChange={(e) => set('prize', e.target.value)} />
          </Field>
        </div>

        <div className="form-row">
          <Field label="Registration fee">
            <input className="form-input" placeholder="Not known" value={form.regFee} onChange={(e) => set('regFee', e.target.value)} />
          </Field>
          <Field label="Status">
            <select className="form-input" value={form.status} onChange={(e) => set('status', e.target.value)}>
              {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </Field>
        </div>

        <Field label="Eligibility">
          <input className="form-input" placeholder="Who can apply" value={form.eligibility} onChange={(e) => set('eligibility', e.target.value)} />
        </Field>
        <Field label="Tags / themes (comma separated)">
          <input className="form-input" placeholder="College, Strategy, Finance" value={form.tags} onChange={(e) => set('tags', e.target.value)} />
        </Field>
        <label className="checkbox-row">
          <input type="checkbox" checked={form.isIndividual} onChange={(e) => set('isIndividual', e.target.checked)} />
          <span>Individual participation (no teams)</span>
        </label>
        <label className="checkbox-row">
          <input type="checkbox" checked={form.unconfirmed} onChange={(e) => set('unconfirmed', e.target.checked)} />
          <span>Details still need checking (shows an “unconfirmed” label)</span>
        </label>

        <div className="form-group">
          <span className="form-label" id="tl-head">Timeline (start → finish)</span>
          <p className="muted sm" style={{ marginBottom: 4 }}>Add each step. Steps with a date show up on the Calendar. Leave the date empty if it isn’t known yet.</p>
          <div className="tl-editor" role="group" aria-labelledby="tl-head">
            {timeline.map((r, i) => (
              <div key={i} className="tl-edit-row">
                <span className={`tl-edit-dot ${r.type || 'event'}`} aria-hidden="true" />
                <input className="form-input slim" placeholder="Step (e.g. Round 1: Quiz)" aria-label={`Step ${i + 1}`} value={r.label} onChange={(e) => setRow(i, 'label', e.target.value)} />
                <input className="form-input slim tl-edit-date" type="date" aria-label={`Date of step ${i + 1}`} value={r.date} onChange={(e) => setRow(i, 'date', e.target.value)} />
                <select className="form-input slim tl-edit-type" aria-label={`Kind of step ${i + 1}`} value={r.type} onChange={(e) => setRow(i, 'type', e.target.value)}>
                  {EVENT_TYPE_KEYS.map((k) => <option key={k} value={k}>{eventType(k).label}</option>)}
                </select>
                <button type="button" className="icon-btn danger" onClick={() => removeRow(i)} aria-label={`Remove step ${i + 1}`} title="Remove"><Trash2 size={14} /></button>
              </div>
            ))}
            <button type="button" className="btn btn-secondary tl-add" onClick={addRow}><Plus size={14} /> Add milestone</button>
          </div>
        </div>
      </div>
      <div className="modal-actions">
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={handleSave} disabled={saving || !form.name.trim()}>
          {saving ? 'Saving…' : editing ? 'Save changes' : 'Add competition'}
        </button>
      </div>
    </Modal>
  );
}
