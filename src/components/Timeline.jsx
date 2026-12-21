import { sortedTimeline, eventType, EVENT_TYPES, formatDate, daysUntil } from '../utils';

// Start to finish as a metro line: one square stop per step. Past stops go
// quiet, the next stop (or today's) is lit in taxi yellow. The kind of step
// changes the stop's shape, never its colour. markNext: say which step is next.
export default function Timeline({ comp, markNext = true }) {
  const items = sortedTimeline(comp);
  if (!items.length) return null;
  const next = items.findIndex((e) => e.date && daysUntil(e.date) >= 0);
  return (
    <ol className="timeline">
      {items.map((e, i) => {
        const t = eventType(e.type);
        const kind = EVENT_TYPES[e.type] ? e.type : 'event';
        const d = e.date ? daysUntil(e.date) : null;
        const past = d !== null && d < 0;
        const today = d === 0;
        const isNext = i === next;
        return (
          <li key={i} className={`tl-item tl-${kind}${past ? ' past' : ''}${today ? ' today' : ''}${isNext ? ' next' : ''}`}>
            <span className="tl-node" aria-hidden="true" />
            <div className="tl-body">
              <div className="tl-top">
                <span className="tl-label">{e.label}</span>
                {today ? <span className="tl-next">Today</span> : isNext && markNext ? <span className="tl-next">Next</span> : null}
              </div>
              <div className="tl-date">
                <span className="tl-when">
                  {e.date ? `${formatDate(e.date, { weekday: 'short', day: 'numeric', month: 'short' })}${e.time ? ` · ${e.time}` : ''}` : 'Date TBA'}
                </span>
                <span className="tl-type">{t.label}</span>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
