import { deadlineInfo, formatDate, registrationClosed } from '../utils';
import Flap from './Flap';

// How loud a deadline is: two days or less is urgent.
export const urgency = (dl) => (dl.tone === 'soon' && dl.days <= 2 ? 'urgent' : dl.tone);

// "[0][2] days left · 24 Dec": a small flap board and the words.
export default function Countdown({ comp, big = false, dateFormat = { day: 'numeric', month: 'short' } }) {
  const dl = deadlineInfo(comp.deadline);
  const closed = registrationClosed(comp);
  const tone = closed ? 'past' : urgency(dl);
  if (!comp.deadline || closed) {
    return <span className={`countdown${big ? ' big' : ''} ${tone}`}>{!comp.deadline ? 'No deadline yet' : 'Registration closed'}</span>;
  }
  const d = Math.max(0, dl.days ?? 0);
  return (
    <span className={`countdown${big ? ' big' : ''} ${tone}`}>
      <Flap value={String(Math.min(d, 999)).padStart(2, '0')} tone={tone} size="mini" decorative />
      <span className="sr-only">{dl.label}</span>
      <span aria-hidden="true">{d === 0 ? 'due today' : d === 1 ? 'day left' : 'days left'}</span>
      <span className="cd-date"> · {formatDate(comp.deadline, dateFormat)}</span>
    </span>
  );
}
