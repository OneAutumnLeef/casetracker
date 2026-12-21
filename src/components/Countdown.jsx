import { deadlineInfo, formatDate, registrationClosed } from '../utils';

// How loud a deadline is: two days or less is urgent.
export const urgency = (dl) => (dl.tone === 'soon' && dl.days <= 2 ? 'urgent' : dl.tone);

// "2 days left · 24 Dec", coloured by how close it is.
export default function Countdown({ comp, big = false, dateFormat = { day: 'numeric', month: 'short' } }) {
  const dl = deadlineInfo(comp.deadline);
  const closed = registrationClosed(comp);
  return (
    <span className={`countdown${big ? ' big' : ''} ${closed ? 'past' : urgency(dl)}`}>
      <span className="cd-dot" aria-hidden="true" />
      {!comp.deadline ? 'No deadline yet'
        : closed ? 'Registration closed'
          : <>{dl.label}<span className="cd-date"> · {formatDate(comp.deadline, dateFormat)}</span></>}
    </span>
  );
}
