import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';

// The line under a station board: what closes this week, running right to left.
// It stops while a finger or the mouse is on it, or a link in it has focus.
// With reduced motion it stands still and scrolls sideways by hand instead.
export default function Ticker({ label, items }) {
  const [held, setHeld] = useState(false);
  const timer = useRef();
  if (!items?.length) return null;
  // Enough items to fill a wide screen before the loop repeats.
  const run = items.length >= 4 ? items : Array.from({ length: Math.ceil(4 / items.length) }, () => items).flat();
  const hold = () => { clearTimeout(timer.current); setHeld(true); };
  const release = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setHeld(false), 1800); };
  const line = (hidden) => run.map((it, i) => (
    <Link
      key={`${it.id}-${i}`} to={it.to} className={`ticker-item ${it.tone || ''}`}
      tabIndex={hidden || i >= items.length ? -1 : undefined} aria-hidden={hidden || i >= items.length ? 'true' : undefined}
    >
      {it.name} <b>{it.when}</b>
    </Link>
  ));
  return (
    <section className={`ticker${held ? ' held' : ''}`} aria-label={label} onPointerDown={hold} onPointerUp={release} onPointerCancel={release} onPointerLeave={release}>
      <span className="ticker-label" aria-hidden="true">{label}</span>
      <div className="ticker-window">
        <div className="ticker-track" style={{ '--dur': `${Math.max(22, run.length * 6)}s` }}>
          <span className="ticker-run">{line(false)}</span>
          <span className="ticker-run" aria-hidden="true">{line(true)}</span>
        </div>
      </div>
    </section>
  );
}
