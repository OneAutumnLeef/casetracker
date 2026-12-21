import { Fragment, useEffect, useState } from 'react';
import { deadlineInfo, registrationClosed } from '../utils';

// The split-flap board: days left on black flaps.
// It remembers, on this device, the number it last showed for each competition
// and flips from that one when a day has passed. The first board of a visit
// clatters in from blank, row by row. Only transform is animated, and nothing
// moves when the person asks for less motion. Display only: no data changes.
const KEY = 'ct_board';
let memory = null;
let saveTimer;
const load = () => {
  if (memory) return memory;
  try { memory = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { memory = {}; }
  return memory;
};
const remember = (id, value) => {
  const m = load();
  if (m[id] === value) return;
  m[id] = value;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* full or blocked: fine */ } }, 500);
};
const boardsUp = new Set(); // boards that have already clattered in during this visit
const still = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// What a competition's board shows.
export function boardFor(comp) {
  if (!comp?.deadline) return { value: '--', unit: 'No date', tone: 'none', label: 'No deadline yet' };
  if (registrationClosed(comp)) return { value: '--', unit: 'Closed', tone: 'past', label: 'Registration closed' };
  const dl = deadlineInfo(comp.deadline);
  const d = Math.max(0, Math.min(dl.days ?? 0, 999));
  const tone = dl.tone === 'soon' && dl.days <= 2 ? 'urgent' : dl.tone; // same rule as Countdown's urgency()
  return { value: String(d).padStart(2, '0'), unit: d === 0 ? 'Today' : d === 1 ? 'Day' : 'Days', tone, label: dl.label };
}

export default function Flap({ value, unit, tone = 'ok', label, id, board, index = 0, size, decorative = false, className = '', ...rest }) {
  const chars = String(value).split('');
  const [from, setFrom] = useState(null);
  const [run, setRun] = useState(0);

  useEffect(() => {
    const v = String(value);
    if (still()) { if (id) remember(id, v); return undefined; }
    let prev = null;
    if (id) { const m = load(); if (m[id] != null && m[id] !== v) prev = String(m[id]); }
    if (prev == null && board && !boardsUp.has(board)) prev = ' '.repeat(v.length);
    if (id) remember(id, v);
    if (prev == null) return undefined;
    setFrom(prev.padStart(v.length, ' ').slice(-v.length));
    setRun((r) => r + 1);
    const t = setTimeout(() => setFrom(null), 420 + Math.min(index, 12) * 30 + v.length * 50);
    return () => clearTimeout(t);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!board || boardsUp.has(board)) return undefined;
    const t = setTimeout(() => boardsUp.add(board), 900);
    return () => clearTimeout(t);
  }, [board]);

  return (
    <span className={`flap ${tone}${size ? ` ${size}` : ''}${className ? ` ${className}` : ''}`} {...(decorative ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': label || `${value} ${unit || ''}`.trim() })} {...rest}>
      <span className="flap-tiles" aria-hidden="true">
        {chars.map((ch, i) => {
          const old = from?.[i];
          const flip = from != null && old !== ch;
          const delay = { '--delay': `${(Math.min(index, 12) * 0.03 + i * 0.05).toFixed(2)}s` };
          return (
            <span className="flap-tile" key={i}>
              {ch === ' ' ? '\u00a0' : ch}
              {flip && (
                <Fragment key={run}>
                  <span className="flap-half bottom hold"><span>{old === ' ' ? '\u00a0' : old}</span></span>
                  <span className="flap-half top fall" style={delay}><span>{old === ' ' ? '\u00a0' : old}</span></span>
                  <span className="flap-half bottom land" style={delay}><span>{ch}</span></span>
                </Fragment>
              )}
            </span>
          );
        })}
      </span>
      {unit && <span className="flap-unit" aria-hidden="true">{unit}</span>}
    </span>
  );
}
