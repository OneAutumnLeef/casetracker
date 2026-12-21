import { useId, useState } from 'react';
import Modal from './Modal';
import MemberCombobox from './MemberCombobox';
import { inviteToTeam, answerRequest, errorText } from '../supabase/services';

// Ask someone to join your team. They say yes or no.
export default function InviteModal({ comp, team, person = null, people = [], onClose, onDone }) {
  const [memberId, setMemberId] = useState(person?.id || '');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [theyAsked, setTheyAsked] = useState(null); // they asked us already: accept that instead
  const noteId = useId();
  const who = person || people.find((m) => m.id === memberId);

  const send = async () => {
    if (!memberId || saving) return;
    setSaving(true);
    setError('');
    setTheyAsked(null);
    try {
      const res = await inviteToTeam(comp.id, team.id, memberId, message.trim());
      onDone?.(res?.already ? `${who?.name || 'They'} already had an invite from ${team.name}.` : `${who?.name || 'They'} will see your invite.`);
      onClose();
    } catch (e) {
      setError(errorText(e, 'The invite was not sent. Please try again.'));
      if (e.reason === 'already-asked' && e.id) setTheyAsked(e.id);
      setSaving(false);
    }
  };
  const acceptThem = async () => {
    setSaving(true);
    try {
      await answerRequest(comp.id, { id: theyAsked, teamId: team.id, memberId }, true);
      onDone?.(`${who?.name || 'They'} is now in ${team.name}.`);
      try { navigator.vibrate?.(12); } catch { /* no vibration here */ }
      onClose();
    } catch (e) { setError(errorText(e, 'That didn’t save. Please try again.')); setSaving(false); }
  };

  return (
    <Modal onClose={onClose} title={person ? `Invite ${person.name}` : `Invite someone to ${team.name}`}>
      <div className="form-grid">
        <p className="modal-route"><span className="route-label">From</span> <strong>{team.name}</strong> <span className="route-label">to</span> <strong>{who?.name || 'someone without a team'}</strong></p>
        <p className="muted sm">They get your invite on their My season page and can say yes or no.</p>
        {!person && (
          <div className="form-group">
            <span className="form-label">Who</span>
            <MemberCombobox members={people} value={memberId} onChange={setMemberId} label="Who to invite" placeholder="Search people without a team…" />
          </div>
        )}
        <div className="form-group">
          <label className="form-label" htmlFor={noteId}>A note (optional)</label>
          <textarea id={noteId} className="form-input" maxLength={200} placeholder="Why you think they fit" value={message} onChange={(e) => setMessage(e.target.value)} />
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {theyAsked && <button className="btn btn-secondary" onClick={acceptThem} disabled={saving}>Accept their request</button>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={send} disabled={saving || !memberId}>{saving ? 'Sending…' : 'Send invite'}</button>
      </div>
    </Modal>
  );
}
