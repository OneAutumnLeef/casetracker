import { useEffect, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';

// Small controls shared by the team card and the team page. Each saves
// through `save(patch)`, which returns true when it worked.

export const STAGES = [
  { value: 'forming', label: 'Forming' },
  { value: 'registered', label: 'Registered' },
  { value: 'in_rounds', label: 'In the rounds' },
  { value: 'finals', label: 'In the finals' },
  { value: 'won', label: 'Won' },
  { value: 'runner_up', label: 'Runner-up' },
  { value: 'podium', label: 'Podium' },
  { value: 'out', label: 'Out' },
  { value: 'withdrawn', label: 'Withdrew' },
];
export const stageLabel = (team) => (team.stage
  ? STAGES.find((s) => s.value === team.stage)?.label || 'Forming'
  : team.registered ? 'Registered' : 'Not registered');

// The stage: one tap to change. Only on the new database.
export function StageSelect({ team, save, className = '' }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  if (!team.stage) return null;
  const change = async (stage) => {
    setBusy(true);
    await save({ stage });
    setBusy(false);
  };
  return (
    <span className={`stage-select ${className}`}>
      <label htmlFor={id}>Stage</label>
      <select id={id} className="form-input slim" value={team.stage} disabled={busy} onChange={(e) => change(e.target.value)}>
        {STAGES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </select>
    </span>
  );
}

// Registered on and off. On the new database, taking it off also moves the
// team back to "Forming": the stage and the tick stay in step.
export function RegisteredToggle({ team, save }) {
  const toggle = () => (team.registered
    ? save({ registered: false, ...(team.stage ? { stage: 'forming' } : {}) })
    : save({ registered: true, ...(team.stage === 'forming' ? { stage: 'registered' } : {}) }));
  return (
    <button className={`pill-toggle${team.registered ? ' on' : ''}`} onClick={toggle} aria-pressed={!!team.registered}>
      {team.registered ? <Check size={13} /> : null} Registered
    </button>
  );
}

// Round + and −. Quick taps add up: each one steps from the number on screen,
// and the saves go out one after another.
export function RoundStepper({ value, max, save }) {
  const [pending, setPending] = useState(null);
  const pendingRef = useRef(null);
  const chain = useRef(Promise.resolve());
  const running = useRef(0);
  const shown = pending ?? (value || 0);
  const step = (delta) => {
    const from = pendingRef.current ?? (value || 0);
    const next = Math.max(0, Math.min(max, from + delta));
    if (next === from) return;
    pendingRef.current = next;
    setPending(next);
    running.current++;
    chain.current = chain.current.then(() => save({ round: next })).finally(() => {
      if (--running.current) return;
      // Let the saved row reach the screen before the number follows it again.
      setTimeout(() => { if (!running.current) { pendingRef.current = null; setPending(null); } }, 150);
    });
  };
  return (
    <div className="round-stepper">
      <span>Round</span>
      <button onClick={() => step(-1)} aria-label="One round back">−</button>
      <strong aria-live="polite">{shown}/{max}</strong>
      <button onClick={() => step(1)} aria-label="One round on">+</button>
    </div>
  );
}

// Team notes. While you are typing, nothing from others replaces your text;
// otherwise the box shows the latest. Leaving the box saves only if you
// changed something since you went in, so a stale copy never overwrites a
// teammate's.
export function NotesBox({ notes, save, placeholder = 'Notes (mentor, submission link…)', className = 'form-input slim' }) {
  const [text, setText] = useState(notes || '');
  const focused = useRef(false);
  const atFocus = useRef('');
  useEffect(() => { if (!focused.current) setText(notes || ''); }, [notes]);
  return (
    <textarea
      className={className} placeholder={placeholder} maxLength={2000} value={text} aria-label="Team notes"
      onFocus={() => { focused.current = true; atFocus.current = text; }}
      onChange={(e) => setText(e.target.value)}
      onBlur={async () => {
        focused.current = false;
        if (text !== atFocus.current) await save({ notes: text });
        else setText(notes || '');
      }}
    />
  );
}
