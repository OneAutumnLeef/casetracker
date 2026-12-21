import { useEffect, useState } from 'react';
import { initials } from '../utils';

// A berth chart for a team: one square per seat. Members fill a seat with
// their initials; free seats are dashed. Display only.
//
// `stampKey` (a team id) turns on "chart prepared": when that team is full,
// a TEAM FULL stamp sits on the chart. The first time this device sees it full,
// the stamp thumps down once and the phone gives a short buzz where it can.
const seenKey = (k) => `ct_full_${k}`;

export default function Seats({ members = [], size = 0, min = 0, stampKey, compact = false, className = '' }) {
  const total = Math.max(size || 0, members.length, 1);
  const full = size > 0 && members.length >= size;
  const [thump, setThump] = useState(false);

  useEffect(() => {
    if (!stampKey || !full) return undefined;
    let seen = true;
    try { seen = localStorage.getItem(seenKey(stampKey)) === '1'; localStorage.setItem(seenKey(stampKey), '1'); } catch { /* private mode: no moment */ }
    if (seen) return undefined;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!still) setThump(true);
    // Phones only buzz after the person has touched the page at least once.
    try { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.([14, 60, 22]); } catch { /* not supported */ }
    const t = setTimeout(() => setThump(false), 900);
    return () => clearTimeout(t);
  }, [stampKey, full]);

  const label = size
    ? `${members.length} of ${size} seats filled${min && members.length < min ? `, needs at least ${min}` : ''}`
    : `${members.length} in the team`;

  return (
    <span className={`seats${compact ? ' compact' : ''}${full ? ' full' : ''}${className ? ` ${className}` : ''}`} role="img" aria-label={label}>
      {Array.from({ length: total }, (_, i) => {
        const m = members[i];
        return (
          <span key={i} className={`seat${m ? ' taken' : ''}${!m && min && i < min ? ' needed' : ''}`} aria-hidden="true">
            {m && !compact ? initials(m.name) : ''}
          </span>
        );
      })}
      {stampKey && full && <span className={`stamp${thump ? ' thump' : ''}`} aria-hidden="true">Team full</span>}
    </span>
  );
}
