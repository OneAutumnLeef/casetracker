import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAppData } from '../App';
import './tour.css';

// "The route": a guided tour that walks a cursor (a fingertip on touch
// screens) across the real app. It dims everything except the part it is
// talking about, and moves between pages on its own. It only points: it never
// presses anything and never changes data. Steps whose target isn't on the
// page (no invites yet, no calendar link) are skipped.
const COMP = 'COMP'; // stands for "the competition from step one"

const STEPS = [
  {
    key: 'find', route: '/competitions', verb: 'Open',
    targets: ['[data-tour="comp-row"]', '[data-tour="comp-list"]', '[data-tour="search"]'],
    title: 'Find a competition',
    body: 'Every competition open to the batch is a row on this board. Search or filter, then tap a row to open it.',
  },
  {
    key: 'deadline', route: '/competitions', verb: 'Read',
    targets: ['[data-tour="deadline"]'],
    title: 'Read the deadline',
    body: 'The tiles count the days left to register. Yellow digits: 5 days or fewer. A red tile: 2 days or fewer.',
  },
  {
    key: 'interest', route: COMP, verb: 'Tap',
    targets: ['[data-tour="interest"]', '.interest-bar'],
    title: 'Say you’re interested',
    body: 'Tap I’m interested. You go on the list of people looking for a team, so team leads can find and invite you.',
  },
  {
    key: 'teams', route: COMP, verb: 'Join',
    targets: ['[data-tour="teams"]'],
    title: 'Form a team or join one',
    body: 'Start a new team, or ask to join one with a free seat. Each square is a seat, and a full team gets stamped.',
  },
  {
    key: 'invites', route: '/', verb: 'Accept', seasonOnly: true,
    targets: ['[data-tour="invites"]', '[data-tour="next-up"]'],
    title: 'Accept an invite',
    body: 'Invites to a team, and requests to join yours, land here in My season. Accept one and the seat is filled.',
  },
  {
    key: 'calendar', route: '/calendar', verb: 'Copy',
    targets: ['[data-tour="subscribe"]'],
    title: 'Deadlines in your calendar',
    body: 'Add the big deadlines to Google Calendar, or copy the link for an iPhone or Outlook. It keeps itself up to date.',
  },
];

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
const still = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const touch = () => !!window.matchMedia?.('(pointer: coarse)').matches;
const phone = () => window.innerWidth < 720;
const navH = () => (phone() ? 56 : 64);
const PAD = 6;

function find(selectors) {
  for (const s of selectors) {
    const el = document.querySelector(s);
    if (el && el.getClientRects().length) return el;
  }
  return null;
}

// Where the cursor lands on a target: its middle, or near the top left of a big one.
function pointFor(r) {
  return {
    x: r.left + Math.min(r.width / 2, 150),
    y: r.top + Math.min(r.height / 2, 56),
  };
}

export default function Tour({ onClose, season }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { competitions } = useAppData();
  const steps = useMemo(() => STEPS.filter((s) => !s.seasonOnly || season), [season]);

  const [at, setAt] = useState(-1); // the step on screen; -1 while finding the first
  const [rect, setRect] = useState(null);
  const [skipped, setSkipped] = useState(() => new Set());
  const [tapping, setTapping] = useState(0);
  const [ticketPos, setTicketPos] = useState(null);
  const [seeking, setSeeking] = useState(false); // on the way to a stop that isn't on screen yet

  const start = useRef(location.pathname);
  const compPath = useRef('');
  const targetRef = useRef(null);
  const ticketRef = useRef(null);
  const titleRef = useRef(null);
  const backFocus = useRef(document.activeElement);
  const seek = useRef(0); // cancels a search when the step changes again
  const isTouch = useMemo(touch, []);
  const reduced = useMemo(still, []);
  const [cursor, setCursor] = useState(() => ({ x: window.innerWidth / 2, y: window.innerHeight - 120 }));

  const routeFor = useCallback((step) => {
    if (step.route !== COMP) return step.route;
    if (compPath.current) return compPath.current;
    const row = document.querySelector('[data-tour="comp-row"]');
    const href = row?.getAttribute('href') || '';
    if (href.includes('/competition/')) compPath.current = href.slice(href.indexOf('/competition/'));
    else {
      const c = (competitions || []).find((x) => !x.archived && x.status !== 'completed') || (competitions || [])[0];
      compPath.current = c ? `/competition/${c.id}` : '';
    }
    return compPath.current;
  }, [competitions]);

  // Measure the target and the ticket, and decide where the ticket goes.
  const measure = useCallback(() => {
    const el = targetRef.current;
    if (!el || !el.isConnected) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth; const vh = window.innerHeight;
    const hole = {
      left: Math.max(4, r.left - PAD), top: Math.max(4, r.top - PAD),
      right: Math.min(vw - 4, r.right + PAD), bottom: Math.min(vh - 4, r.bottom + PAD),
    };
    setRect(hole);
    const t = ticketRef.current;
    const th = t ? t.offsetHeight : 240; const tw = t ? t.offsetWidth : 420;
    if (phone()) setTicketPos({ dock: true });
    else if (vh - hole.bottom >= th + 28) setTicketPos({ left: Math.min(Math.max(16, hole.left), vw - tw - 16), top: hole.bottom + 18 });
    else if (hole.top - navH() >= th + 28) setTicketPos({ left: Math.min(Math.max(16, hole.left), vw - tw - 16), top: hole.top - th - 18 });
    else setTicketPos({ dock: true });
  }, []);

  // Bring the target into the free part of the screen (above the ticket on phones).
  const bring = useCallback((el) => {
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const t = ticketRef.current;
    const reserve = phone() ? (t ? t.offsetHeight : 260) + 24 : Math.min((t ? t.offsetHeight : 240) + 40, vh * 0.42);
    const bandTop = navH() + 20; const bandH = Math.max(120, vh - reserve - bandTop);
    const want = r.height <= bandH ? bandTop + (bandH - r.height) * 0.3 : bandTop;
    window.scrollBy({ top: r.top - want, left: 0, behavior: 'auto' });
  }, []);

  const go = useCallback((i, dir = 1) => {
    const my = ++seek.current;
    if (i < 0) { go(0, 1); return; }
    if (i >= steps.length) { onClose(); return; }
    const step = steps[i];
    const path = routeFor(step);
    if (!path) { setSkipped((s) => new Set(s).add(step.key)); go(i + dir, dir); return; }
    if (path !== location.pathname) {
      // Leave the old stop behind with its page: no ticket about a button that's gone.
      setRect(null);
      setSeeking(true);
      navigate(path);
    }
    const began = Date.now();
    const look = () => {
      if (my !== seek.current) return;
      const el = find(step.targets);
      if (el) {
        targetRef.current = el;
        bring(el);
        setAt(i);
        setSeeking(false);
        requestAnimationFrame(() => { if (my === seek.current) measure(); });
        return;
      }
      if (Date.now() - began > 2600) { setSkipped((s) => new Set(s).add(step.key)); go(i + dir, dir); return; }
      setTimeout(look, 90);
    };
    setTimeout(look, path !== location.pathname ? 160 : 0);
  }, [steps, routeFor, location.pathname, navigate, bring, measure, onClose]);

  // Start at the first stop; give everything back on the way out.
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = 'hidden';
    go(0, 1);
    const back = backFocus.current;
    const from = start.current;
    return () => {
      seek.current += 1;
      html.style.overflow = prev;
      if (window.location.pathname !== BASE + from && window.location.pathname !== from) navigate(from);
      if (back && back.isConnected && back.focus) back.focus();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // When a stop is ready: move the cursor there, tap the air, and move focus to the ticket.
  useLayoutEffect(() => {
    if (at < 0 || !rect) return undefined;
    const p = pointFor({ left: rect.left + PAD, top: rect.top + PAD, width: rect.right - rect.left - PAD * 2, height: rect.bottom - rect.top - PAD * 2 });
    setCursor(p);
    const t = setTimeout(() => setTapping((n) => n + 1), reduced ? 0 : 720);
    return () => clearTimeout(t);
  }, [at, rect?.left, rect?.top]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (at >= 0) titleRef.current?.focus({ preventScroll: true }); }, [at]);

  // Keep the spotlight on its target when the window changes size.
  useEffect(() => {
    let raf = 0;
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); };
    window.addEventListener('resize', on);
    window.addEventListener('scroll', on, true);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', on); window.removeEventListener('scroll', on, true); };
  }, [measure]);

  const next = () => go(at + 1, 1);
  const back = () => go(at - 1, -1);

  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); next(); return; }
    if (e.key === 'ArrowLeft' && at > 0) { e.preventDefault(); back(); return; }
    if (e.key === 'Tab') {
      const items = [...ticketRef.current.querySelectorAll('button')];
      const i = items.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
      else if (!e.shiftKey && i === items.length - 1) { e.preventDefault(); items[0].focus(); }
    }
  };

  // Escape works even before focus reaches the ticket.
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', k, true);
    return () => document.removeEventListener('keydown', k, true);
  }, [onClose]);

  const step = at >= 0 ? steps[at] : null;
  const vw = window.innerWidth; const vh = window.innerHeight;
  const dim = rect
    ? `M0 0H${vw}V${vh}H0Z M${rect.left} ${rect.top}V${rect.bottom}H${rect.right}V${rect.top}Z`
    : `M0 0H${vw}V${vh}H0Z`;
  const stops = steps.length;
  const last = at === steps.length - 1;

  return (
    <div className={`tour${reduced ? ' still' : ''}${isTouch ? ' touch' : ''}`} onKeyDown={onKey}>
      <svg className="tour-dim" width={vw} height={vh} viewBox={`0 0 ${vw} ${vh}`} aria-hidden="true">
        <path d={dim} fillRule="evenodd" />
      </svg>
      {rect && (
        <div className="tour-frame" aria-hidden="true">
          <span className="tour-corner tl" style={{ transform: `translate(${rect.left}px, ${rect.top}px)` }} />
          <span className="tour-corner tr" style={{ transform: `translate(${rect.right}px, ${rect.top}px)` }} />
          <span className="tour-corner bl" style={{ transform: `translate(${rect.left}px, ${rect.bottom}px)` }} />
          <span className="tour-corner br" style={{ transform: `translate(${rect.right}px, ${rect.bottom}px)` }} />
        </div>
      )}

      <div className="tour-cursor" style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }} aria-hidden="true">
        <span className={`tour-hand${tapping > 0 ? ' tap' : ''}`} key={tapping}>
          {isTouch
            ? <span className="tour-finger" />
            : (
              <svg className="tour-arrow" width="26" height="30" viewBox="0 0 26 30">
                <path d="M2 2 L2 24 L8 18.5 L12.5 28 L17 26 L12.6 16.8 L21 16.8 Z" />
              </svg>
            )}
          {tapping > 0 && !reduced && <span className="tour-ripple" />}
        </span>
        {step && !seeking && <span className="tour-verb">{step.verb}</span>}
      </div>

      <section
        ref={ticketRef}
        className={`tour-ticket${ticketPos?.dock || !ticketPos ? ' dock' : ''}${step && !seeking ? '' : ' waiting'}`}
        style={ticketPos && !ticketPos.dock ? { left: ticketPos.left, top: ticketPos.top } : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
      >
        <div className="tour-stub" aria-hidden="true">
          <span className="tour-num">{String(Math.max(at, 0) + 1).padStart(2, '0')}</span>
          <span className="tour-of">of {String(stops).padStart(2, '0')}</span>
        </div>
        <div className="tour-main" key={at}>
          <p className="tour-kicker">The route <span className="sr-only">, stop {Math.max(at, 0) + 1} of {stops}</span></p>
          <h2 id="tour-title" ref={titleRef} tabIndex={-1}>{step ? step.title : 'Finding the way'}</h2>
          <p id="tour-body" className="tour-body">{step ? step.body : 'One moment.'}</p>
          <ol className="tour-line" aria-hidden="true">
            {steps.map((s, i) => (
              <li key={s.key} className={`${i < at ? 'done' : i === at ? 'here' : ''}${skipped.has(s.key) ? ' gone' : ''}`} />
            ))}
          </ol>
          <div className="tour-actions">
            <button className="tour-skip" onClick={onClose}>{last ? 'Close' : 'Skip the tour'}</button>
            {at > 0 && <button className="btn btn-secondary" onClick={back}>Back</button>}
            <button className="btn btn-primary" onClick={last ? onClose : next} disabled={!step || seeking}>{last ? 'Done' : 'Next'}</button>
          </div>
        </div>
      </section>
    </div>
  );
}
