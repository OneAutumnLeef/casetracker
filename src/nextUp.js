// What a student should do next, worked out from what the app already has.
// Pure: no React, no database, no browser. Times are India time (UTC+5:30,
// no daylight saving), whatever the device's own time zone is.

const IST = 330 * 60000;
const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ── India time ───────────────────────────────────────
const shifted = (ms) => new Date(ms + IST);
// 'YYYY-MM-DD' of a moment, in India.
export const istDay = (ms) => shifted(ms).toISOString().slice(0, 10);
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
// The moment a time on an India day happens. 'HH:MM', default the last minute.
export const istAt = (day, time = '23:59') => {
  const [y, m, d] = day.split('-').map(Number);
  const [h, min] = (/^\d{1,2}:\d{2}$/.test(time || '') ? time : '23:59').split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, min) - IST;
};
export const daysApart = (fromDay, toDay) => Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
// A timestamp as India date and time, for a <input type="datetime-local">.
export const istLocalInput = (ms) => shifted(ms).toISOString().slice(0, 16);
export const fromLocalInput = (value) => (value ? new Date(`${value}:00+05:30`).toISOString() : '');

// "11:59 pm", "6 pm"
export function clock(ms) {
  const t = shifted(ms);
  const h = t.getUTCHours(), m = t.getUTCMinutes();
  const h12 = h % 12 || 12;
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}
// "Today, 11:59 pm", "Tomorrow", "Friday, 6 pm", "27 Dec", "2 days ago".
export function whenText(at, now, hasTime = true) {
  const day = istDay(at), d = daysApart(istDay(now), day);
  const time = hasTime ? `, ${clock(at)}` : '';
  if (d === 0) return `Today${time}`;
  if (d === 1) return `Tomorrow${time}`;
  if (d === -1) return `Yesterday${time}`;
  if (d < -1) return `${-d} days ago`;
  const t = shifted(at);
  if (d < 7) return `${WEEKDAYS[t.getUTCDay()]}${time}`;
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}${time}`;
}
// "today", "yesterday", "3 days ago": for things that are waiting.
export function sinceText(at, now) {
  const d = daysApart(istDay(at), istDay(now));
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}

// ── Stages ───────────────────────────────────────────
export const FINAL_STAGES = ['won', 'runner_up', 'podium', 'out'];
const DONE_STAGES = [...FINAL_STAGES, 'withdrawn'];
// The team has not registered yet. The old database has no stages.
export const notRegistered = (team) => (team.stage ? team.stage === 'forming' : !team.registered);
// Registered and not out yet.
export const stillIn = (team) => (team.stage
  ? ['registered', 'in_rounds', 'finals'].includes(team.stage)
  : !!team.registered && team.result !== 'eliminated' && team.result !== 'winner' && team.result !== 'runner-up');
const isLive = (comp) => !comp.archived && comp.status !== 'completed';

// Dated steps of a competition from its timeline, as moments in India time.
// The registration deadline is a separate item, so it is left out here.
export function timelineDates(comp) {
  return (comp.timeline || [])
    .filter((e) => isDay(e.date) && e.type !== 'registration' && !(e.date === comp.deadline && e.type === 'deadline'))
    .map((e) => ({ label: e.label || 'Next step', type: e.type || 'event', at: istAt(e.date, e.time), hasTime: !!e.time }));
}

// The next date that matters for one of my teams: a step of the competition,
// or the registration deadline while the team is not registered.
export function nextDateFor(comp, team, now) {
  const today = istDay(now);
  const dates = stillIn(team) || notRegistered(team) ? timelineDates(comp).filter((e) => istDay(e.at) >= today) : [];
  if (notRegistered(team) && isDay(comp.deadline) && comp.deadline >= today) {
    dates.push({ label: 'Registration closes', type: 'deadline', at: istAt(comp.deadline), hasTime: true });
  }
  return dates.sort((a, b) => a.at - b.at)[0] || null;
}

// ── Next up ──────────────────────────────────────────
// Overdue things stay on top for this many days, then drop off.
export const OVERDUE_DAYS = 3;
export const NEXT_UP_LIMIT = 8;
const TASK_KIND = { task: 'Task', submission: 'Submission', meeting: 'Meeting', round: 'Round' };

/**
 * Everything for one person to do, in order.
 *   meId          the person
 *   competitions  live competitions, each with `teams` ({id: team}) and `interestedIds`
 *   requests      open requests and invites: {id, teamId, memberId, direction, createdAt}
 *   tasks         open tasks of their teams: {id, teamId, title, kind, due, assigneeId, done}
 *   nameOf        member id → name
 *   now           ms
 * → [{ key, kind, group, title, compId, compName, teamId, at, when, overdue, action }]
 *   action: { type: 'accept-invite' | 'accept-request' | 'mark-registered' | 'task-done' | 'open-team' | 'open-comp', label, id? }
 */
export function nextUp({ meId, competitions = [], requests = [], tasks = [], nameOf = () => 'Someone', now = Date.now() }) {
  if (!meId) return [];
  const today = istDay(now);
  const out = [];
  const teamById = new Map();
  const myTeams = [];
  for (const comp of competitions) {
    for (const [id, team] of Object.entries(comp.teams || {})) {
      const t = { ...team, id, comp };
      teamById.set(id, t);
      if (team.memberIds?.includes(meId)) myTeams.push(t);
    }
  }
  const mine = new Set(myTeams.map((t) => t.id));
  const myTeamIn = new Map(myTeams.map((t) => [t.comp.id, t]));

  const dated = (at, hasTime) => {
    const d = daysApart(today, istDay(at));
    if (d < -OVERDUE_DAYS) return null;
    return { at, when: whenText(at, now, hasTime), overdue: at < now, group: d <= 0 ? 'today' : d < 7 ? 'week' : 'later' };
  };

  // Answers people are waiting for.
  for (const r of requests) {
    const team = teamById.get(r.teamId);
    if (!team || !isLive(team.comp)) continue;
    if (r.direction === 'invite' && r.memberId === meId && !team.memberIds?.includes(meId)) {
      out.push({
        key: `invite:${r.id}`, kind: 'invite', group: 'today', rank: 0, at: null, overdue: false,
        title: `${team.name} invited you`, compId: team.comp.id, compName: team.comp.name, teamId: team.id,
        when: `Sent ${sinceText(Date.parse(r.createdAt) || now, now)}`, action: { type: 'accept-invite', label: 'Accept', id: r.id },
      });
    } else if (r.direction === 'request' && mine.has(r.teamId)) {
      out.push({
        key: `request:${r.id}`, kind: 'request', group: 'today', rank: 0, at: null, overdue: false,
        title: `${nameOf(r.memberId)} asks to join ${team.name}`, compId: team.comp.id, compName: team.comp.name, teamId: team.id,
        when: `Asked ${sinceText(Date.parse(r.createdAt) || now, now)}`, action: { type: 'accept-request', label: 'Accept', id: r.id },
      });
    }
  }

  // Registration deadlines, until the team is registered.
  for (const comp of competitions) {
    if (!isLive(comp) || !isDay(comp.deadline)) continue;
    const team = myTeamIn.get(comp.id) || null;
    const marked = (comp.interestedIds || []).includes(meId);
    if (!team && !marked) continue;
    if (team && (!notRegistered(team) || team.stage === 'withdrawn')) continue;
    const when = dated(istAt(comp.deadline), true);
    if (!when) continue;
    out.push({
      key: `deadline:${comp.id}`, kind: 'deadline', rank: 1, ...when, compId: comp.id, compName: comp.name, teamId: team?.id || '',
      title: team ? `Register ${team.name}` : comp.isIndividual ? 'Register' : 'Find a team and register',
      action: team ? { type: 'mark-registered', label: 'Mark registered', id: team.id } : { type: 'open-comp', label: 'Open' },
    });
  }

  // Open tasks: mine, then nobody's. Other people's are theirs to see.
  for (const task of tasks) {
    const team = teamById.get(task.teamId);
    if (task.done || !team || !mine.has(task.teamId)) continue;
    if (task.assigneeId && task.assigneeId !== meId) continue;
    const at = Date.parse(task.due);
    const when = Number.isNaN(at) ? { at: null, when: 'No date', overdue: false, group: 'later' } : dated(at, true);
    if (!when) continue;
    out.push({
      key: `task:${task.id}`, kind: 'task', rank: task.assigneeId ? 1 : 2, ...when,
      title: task.title, label: TASK_KIND[task.kind] || 'Task', mineToDo: !!task.assigneeId,
      compId: team.comp.id, compName: team.comp.name, teamId: team.id,
      action: { type: 'task-done', label: 'Done', id: task.id },
    });
  }

  // What happens next in competitions my team is still in.
  for (const team of myTeams) {
    if (!stillIn(team) || !isLive(team.comp)) continue;
    for (const e of timelineDates(team.comp)) {
      if (istDay(e.at) < today) continue; // a round that is over needs nothing from you
      const when = dated(e.at, e.hasTime);
      if (!when) continue;
      out.push({
        key: `round:${team.comp.id}:${e.at}:${e.label}`, kind: 'round', rank: 1, ...when, title: e.label,
        compId: team.comp.id, compName: team.comp.name, teamId: team.id,
        action: { type: 'open-team', label: 'Open' },
      });
    }
  }

  const GROUP = { today: 0, week: 1, later: 2 };
  return out.sort((a, b) => (GROUP[a.group] - GROUP[b.group])
    || (b.overdue - a.overdue)
    || ((a.at === null) - (b.at === null)) * (a.group === 'later' ? 1 : -1) // waiting answers first today, undated last later
    || ((a.at ?? 0) - (b.at ?? 0))
    || (a.rank - b.rank)
    || a.title.localeCompare(b.title));
}

export const GROUP_TITLES = { today: 'Today', week: 'This week', later: 'Later' };
// The first `limit` items, under their headings.
export function grouped(items, limit = Infinity) {
  const groups = [];
  for (const item of items.slice(0, limit)) {
    const last = groups[groups.length - 1];
    if (last?.key === item.group) last.items.push(item);
    else groups.push({ key: item.group, title: GROUP_TITLES[item.group], items: [item] });
  }
  return groups;
}

// ── First steps for someone new ──────────────────────
export function firstSteps({ me, competitions = [] }) {
  const id = me?.id;
  const marked = competitions.some((c) => (c.interestedIds || []).includes(id));
  const inTeam = competitions.some((c) => Object.values(c.teams || {}).some((t) => t.memberIds?.includes(id)));
  return [
    { key: 'skills', label: 'Add your skills', done: !!(me?.skills?.length || me?.themes?.length) },
    { key: 'mark', label: 'Mark competitions you like', done: marked },
    { key: 'team', label: 'Find or start a team', done: inTeam },
  ];
}

// ── The usual steps ──────────────────────────────────
// For an empty task list: counting back from the date work is due. Steps that
// would already be past are put on today. Nothing is added without a tap.
const STEPS = [
  { title: 'Register the team', kind: 'task', before: 10, register: true },
  { title: 'Read last year’s tips', kind: 'task', before: 9 },
  { title: 'Split the case', kind: 'task', before: 7 },
  { title: 'First draft', kind: 'task', before: 4 },
  { title: 'Final check', kind: 'task', before: 1 },
  { title: 'Submit', kind: 'submission', before: 0 },
];
export function usualSteps({ comp, team, now = Date.now() }) {
  const today = istDay(now);
  // Work is due at the first submission after today, else the deadline.
  const submission = (comp.timeline || []).filter((e) => isDay(e.date) && e.type === 'submission' && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const end = submission?.date || (isDay(comp.deadline) && comp.deadline >= today ? comp.deadline : '');
  return STEPS
    .filter((s) => !(s.register && team && !notRegistered(team)))
    .map((s) => {
      if (!end) return { title: s.title, kind: s.kind, due: '' };
      let day = addDays(end, -s.before);
      if (s.register && isDay(comp.deadline) && comp.deadline >= today && comp.deadline < day) day = comp.deadline;
      if (day < today) day = today;
      return { title: s.title, kind: s.kind, due: new Date(istAt(day)).toISOString() };
    });
}
