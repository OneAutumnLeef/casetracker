import { useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, ArrowRight } from 'lucide-react';
import { useAppData } from '../App';
import seasonData from '../data/seasonMap.json';
import { seasonMap, monthName, istToday, daysFromToday } from '../season';
import '../season.css';

const longDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const closes = (c, today) => {
  const d = daysFromToday(c.deadline, today);
  return d === 0 ? 'closes today' : d === 1 ? 'closes tomorrow' : `closes in ${d} days`;
};

// /season: when the big competitions usually open, June to May. A month at a
// time on a phone (arrows), the whole year on a desktop.
export default function SeasonPage() {
  const { config, competitions = [], loading } = useAppData();
  const today = istToday();
  const thisMonth = Number(today.slice(5, 7)) - 1;
  const months = useMemo(() => seasonMap(seasonData.series, loading ? [] : competitions, today), [competitions, loading, today]);
  const [at, setAt] = useState(() => Math.max(0, months.findIndex((m) => m.month === thisMonth)));
  if (config === undefined) return null;
  if (!config?.upgraded) return <Navigate to="/" replace />;

  const counted = months.reduce((n, m) => n + m.entries.length, 0);
  const current = months[at];
  return (
    <div className="animate-fade-up">
      <div className="page-header">
        <h1 className="hero-title">Season</h1>
        <p>When the big competitions usually open, June to May. These dates come from past seasons, so treat them as a guide.</p>
      </div>

      <div className="ss-month-nav">
        <button className="btn btn-secondary" aria-label={`Back to ${monthName(months[(at + 11) % 12].month)}`} onClick={() => setAt((at + 11) % 12)}><ChevronLeft size={18} /></button>
        <strong aria-live="polite">{monthName(current.month)}{current.month === thisMonth ? <span className="ss-now-word"> (now)</span> : ''}</strong>
        <button className="btn btn-secondary" aria-label={`On to ${monthName(months[(at + 1) % 12].month)}`} onClick={() => setAt((at + 1) % 12)}><ChevronRight size={18} /></button>
      </div>

      <div className="ss-year">
        {months.map((m, i) => (
          <section key={m.month} className={`ss-month${m.month === thisMonth ? ' now' : ''}${i === at ? ' shown' : ''}`} aria-label={monthName(m.month)}>
            <div className="ss-month-head">
              <h2>{monthName(m.month)}</h2>
              {m.month === thisMonth && <span className="mini-tag ss-now">Now</span>}
              <span className="ss-month-count">{m.entries.length === 1 ? '1 opens' : `${m.entries.length} open`}</span>
            </div>
            <div className="ss-month-body">
              {m.entries.length === 0 && <p className="ss-month-empty">Nothing big usually opens this month.</p>}
              {m.entries.map((e) => (
                <div key={e.series.key} className={`ss-entry${e.open ? ' is-open' : ''}`}>
                  <span className="ss-entry-main">
                    <span className="ss-company">{e.series.company}</span>
                    <Link to={`/playbook/${e.series.key}`} className="ss-entry-name">{e.series.name}</Link>
                  </span>
                  <span className="ss-line">{e.line}</span>
                  {e.open && (
                    <Link to={`/competition/${e.open.id}`} className="btn btn-secondary slim ss-open-link">
                      Open now, {closes(e.open, today)} <ArrowRight size={14} />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      <p className="ss-foot">
        {counted} competitions that come back every year, from their past listings on Unstop. Last checked {longDate(seasonData.checked || seasonData.built)}.
        {' '}Tap one for what seniors learned.
      </p>
    </div>
  );
}
