import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  DndContext, DragOverlay, useDraggable, useDroppable,
  PointerSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, closestCenter,
} from '@dnd-kit/core';
import { useAppData } from '../App';
import {
  getCompetition, refreshCompetition, subscribeCompetition, teamsArray, addTeam, updateTeam, deleteTeam, moveMemberToTeam,
  joinTeam, leaveTeam, mustAsk, requestToJoin, cancelRequest, answerRequest, applyTeamAssignments, newTeamId, deleteCompetition, setInterest, errorText,
} from '../supabase/services';
import {
  ArrowLeft, Plus, Trash2, ExternalLink, Users, Calendar, Award, Edit3, AlertCircle,
  Lock, Unlock, Shuffle, Wand2, Copy, Download, GripVertical, Check, Crown, ChevronDown, Star, Heart,
  LogIn, LogOut, Search, UserSearch, UserPlus, Trophy, CloudOff, Send, X, DoorOpen,
} from 'lucide-react';
import Avatar from '../components/Avatar';
import CompositionBar from '../components/CompositionBar';
import Timeline from '../components/Timeline';
import CompetitionFormModal from '../components/CompetitionFormModal';
import BatchPicker from '../components/BatchPicker';
import {
  composition, deadlineInfo, formatDate, domainColor, domainAbbr, domainCounts, sectionsIn, sectionLabel, inBatch, safeUrl,
} from '../utils';

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

const RESULTS = ['', 'qualified', 'finalist', 'winner', 'runner-up', 'eliminated'];
const POOL_RENDER_CAP = 80; // drag chips are heavy; search/filters narrow the rest
const TEAM_TOOLS_FROM = 7; // from this many teams there is a search box and an "open teams" filter

const MOVE_TOASTS = {
  full: (t, max) => `${t} is full (max ${max}).`,
  locked: (t) => `${t} is locked.`,
  missing: () => 'That team no longer exists.',
};
const sizeOf = (team) => team.memberIds?.length || 0;

// A drop lands on the card or list that is under the finger or mouse, and
// nowhere else. Looking at the page itself stays right after scrolling, and
// never picks "the nearest one" instead. The keyboard has no pointer position.
const underPointer = (args) => {
  const at = args.pointerCoordinates;
  if (!at) return closestCenter(args);
  const zone = document.elementsFromPoint(at.x, at.y).map((e) => e.closest('[data-drop]')).find(Boolean);
  return args.droppableContainers.filter((c) => c.id === zone?.dataset.drop).map(({ id }) => ({ id }));
};

export default function CompetitionPage() {
  const { id } = useParams();
  const {
    members, allMembers, currentBatch, config, competitions, requests, loading, me, viewMember, user, isAdmin, openClaim,
  } = useAppData();
  const navigate = useNavigate();
  const [comp, setComp] = useState(undefined); // undefined = not fetched yet, null = does not exist
  const [compError, setCompError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [showAddTeam, setShowAddTeam] = useState(false);
  const [busyTeam, setBusyTeam] = useState(''); // the team being joined, left or asked
  const [askTeam, setAskTeam] = useState(null); // the team I'm about to ask to join
  const [arranging, setArranging] = useState(false); // auto-balance or shuffle running
  const [teamSearch, setTeamSearch] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [activeMember, setActiveMember] = useState(null);
  const [flash, setFlash] = useState('');
  const [poolSearch, setPoolSearch] = useState('');
  const [poolSection, setPoolSection] = useState('all');
  const [poolInterestedOnly, setPoolInterestedOnly] = useState(false);
  const [poolBatch, setPoolBatch] = useState(''); // '' = current batch
  const flashTimer = useRef(null);

  // Live copy from the collection listener; for comps outside the live set
  // (archive deep links) a single-doc listener keeps edits reflecting in the
  // UI instead of rendering a frozen one-time fetch.
  const inLiveList = competitions.some((c) => c.id === id);
  const competition = competitions.find((c) => c.id === id) || (comp?.id === id ? comp : null);
  const teams = useMemo(() => (competition ? teamsArray(competition) : []), [competition]);

  // Wait for the live list first, or every shared link would load twice.
  useEffect(() => {
    if (loading || inLiveList) return;
    setCompError('');
    return subscribeCompetition(
      id,
      (c) => { setCompError(''); setComp(c); },
      (e) => setCompError(errorText(e, 'Something went wrong on our side.')),
    );
  }, [id, inLiveList, loading, attempt]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const showToast = (msg, ms = 2600) => {
    clearTimeout(flashTimer.current);
    setFlash(msg);
    flashTimer.current = setTimeout(() => setFlash(''), ms);
  };
  const showError = (e, fallback) => showToast(errorText(e, fallback), 6000);

  const memberById = useMemo(() => Object.fromEntries(allMembers.map((m) => [m.id, m])), [allMembers]);
  const getMember = (mid) => memberById[mid];
  const maxSize = competition?.teamSize || 0;

  const interestedIds = useMemo(() => new Set(competition?.interestedIds || []), [competition]);
  const assignedIds = useMemo(() => new Set(teams.flatMap((t) => t.memberIds || [])), [teams]);
  const poolMembers = useMemo(() => allMembers.filter((m) => inBatch(m, poolBatch, currentBatch)), [allMembers, poolBatch, currentBatch]);
  const unassigned = useMemo(() => poolMembers.filter((m) => !assignedIds.has(m.id)), [poolMembers, assignedIds]);
  const interestedFreeCount = useMemo(() => unassigned.filter((m) => interestedIds.has(m.id)).length, [unassigned, interestedIds]);
  const sections = useMemo(() => sectionsIn(poolMembers), [poolMembers]);
  const filteredPool = useMemo(() => unassigned
    .filter((m) => m.name?.toLowerCase().includes(poolSearch.toLowerCase()))
    .filter((m) => poolSection === 'all' || m.section === poolSection)
    .filter((m) => !poolInterestedOnly || interestedIds.has(m.id))
    .sort((a, b) => (interestedIds.has(b.id) ? 1 : 0) - (interestedIds.has(a.id) ? 1 : 0) || a.name.localeCompare(b.name)),
  [unassigned, poolSearch, poolSection, poolInterestedOnly, interestedIds]);
  const myInterest = viewMember ? interestedIds.has(viewMember.id) : false;

  // Joining always acts on your own profile, so an admin viewing as someone
  // else sees that person's team but gets no Join buttons.
  const viewingOther = !!viewMember && viewMember.id !== me?.id;
  const myTeam = viewMember ? teams.find((t) => t.memberIds?.includes(viewMember.id)) || null : null;
  // A team belongs to the people in it: name, status, lock, delete. While it is
  // still empty, to whoever made it.
  const ownsTeam = (t) => (!viewingOther && t.id === myTeam?.id) || (!sizeOf(t) && !!t.createdBy && t.createdBy === user?.uid);
  // Deleting a competition deletes its teams, so other people's teams keep it.
  const canDelete = isAdmin || (!!competition?.createdBy && competition.createdBy === user?.uid && teams.every(ownsTeam));
  const hasSpace = (t) => !t.locked && (maxSize <= 0 || sizeOf(t) < maxSize);
  // Who can move people: admins anyone, everyone else only in and out of their
  // own team. The database has the last word.
  const canBuild = (t) => isAdmin || ownsTeam(t);
  const canFill = teams.some((t) => canBuild(t) && hasSpace(t));
  const canEmpty = teams.some((t) => canBuild(t) && !t.locked);
  const fillTeam = !viewingOther && myTeam && hasSpace(myTeam) ? myTeam : null; // gets the + buttons
  const openCount = teams.filter(hasSpace).length;
  const showTeamTools = teams.length >= TEAM_TOOLS_FROM;
  const teamQuery = showTeamTools ? teamSearch.trim().toLowerCase() : '';
  const matchesTeam = (t) => !teamQuery || t.name?.toLowerCase().includes(teamQuery)
    || (t.memberIds || []).some((mid) => memberById[mid]?.name?.toLowerCase().includes(teamQuery));
  const shownTeams = teams
    .filter((t) => t.id === myTeam?.id || (matchesTeam(t) && (!showTeamTools || !openOnly || hasSpace(t))))
    .sort((a, b) => (b.id === myTeam?.id) - (a.id === myTeam?.id)); // your team first

  const toggleInterestFor = async (member) => {
    const on = !interestedIds.has(member.id);
    try {
      await setInterest(id, member.id, on);
      showToast(on ? `${member.name} marked interested.` : `${member.name} is no longer marked interested.`);
    } catch (e) { showError(e); }
  };

  if (!competition) {
    return (
      <div className="animate-fade-up">
        <Link to="/" className="back-link"><ArrowLeft size={16} /> Back to overview</Link>
        {compError ? (
          <div className="empty-card">
            <CloudOff size={44} /><h3>Could not load this competition</h3><p>{compError}</p>
            <button className="btn btn-primary" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </div>
        ) : !loading && comp === null ? (
          <div className="empty-card">
            <Trophy size={44} /><h3>This competition isn’t here any more</h3><p>It may have been deleted. The overview has the current list.</p>
          </div>
        ) : <p className="muted">Loading…</p>}
      </div>
    );
  }

  // A refusal usually means this screen is behind: show what is true now.
  const catchUp = () => refreshCompetition(id)
    .then((c) => { if (c && !inLiveList) setComp(c); return c; }, () => null);

  // ── Join and leave ─────────────────────────────────
  const join = async (team) => {
    if (myTeam && !confirm(`Leave ${myTeam.name} and join ${team.name}?`)) return;
    setBusyTeam(team.id);
    try { await joinTeam(id, team.id, me.id); showToast(`You joined ${team.name}.`); }
    catch (e) {
      const now = e.reason ? await catchUp() : null;
      // Someone got into the team a moment ago, so now it has to be asked.
      if (e.reason === 'ask-first' && now?.teams[team.id]?.memberIds?.length) setAskTeam(team);
      else showError(e, 'You were not added. Please try again.');
    }
    setBusyTeam('');
  };
  const leave = async (team) => {
    if (!confirm(`Leave ${team.name}? Someone else may take your place.`)) return;
    setBusyTeam(team.id);
    try { await leaveTeam(id, team.id, me.id); showToast(`You left ${team.name}.`); }
    catch (e) { showError(e, 'You are still in the team. Please try again.'); }
    setBusyTeam('');
  };
  const myRequestTo = (t) => (viewingOther || !me ? null
    : requests.find((r) => r.teamId === t.id && r.memberId === me.id && r.direction === 'request') || null);
  const withdraw = async (team, request) => {
    setBusyTeam(team.id);
    try { await cancelRequest(request); showToast(`You no longer ask to join ${team.name}.`); }
    catch (e) { showError(e, 'Your request is still there. Please try again.'); }
    setBusyTeam('');
  };
  const answer = async (team, request, accept) => {
    const name = getMember(request.memberId)?.name || 'They';
    try {
      await answerRequest(id, request, accept);
      showToast(accept ? `${name} is now in ${team.name}.` : `You said no to ${name}.`);
    } catch (e) { showError(e, 'Your answer didn’t save. Please try again.'); }
  };
  // What the button on a team card does for me, and why it can't when it can't.
  const joinFor = (t) => {
    if (viewingOther) return null;
    if (myTeam?.id === t.id) {
      return { label: 'Leave team', icon: LogOut, onClick: () => leave(t), disabled: t.locked, why: t.locked ? 'This team is locked. Unlock it first if you want to leave.' : '' };
    }
    const asked = myRequestTo(t);
    if (asked) return { label: 'Cancel request', icon: X, onClick: () => withdraw(t, asked), why: 'You asked to join. The team has to answer.', asked: true };
    if (t.locked) return { label: 'Locked', icon: Lock, disabled: true, why: 'This team isn’t taking new people.' };
    if (!hasSpace(t)) return { label: 'Full', icon: Users, disabled: true, why: `All ${maxSize} places are taken.` };
    if (!me) return { label: 'Join', icon: LogIn, primary: true, onClick: openClaim, why: 'You pick your name first.' };
    if (myTeam?.locked) return { label: 'Join', icon: LogIn, disabled: true, why: `You are in ${myTeam.name}, which is locked.` };
    if (mustAsk(t)) {
      return t.openToRequests === false
        ? { label: 'Not taking requests', icon: Users, disabled: true, why: 'This team isn’t looking for people right now.' }
        : { label: 'Ask to join', icon: Send, primary: !myTeam, onClick: () => setAskTeam(t) };
    }
    if (myTeam) return { label: 'Switch to this team', icon: LogIn, onClick: () => join(t) };
    return { label: 'Join', icon: LogIn, primary: true, onClick: () => join(t) };
  };
  // A student's new team always starts with the student, so the name comes first.
  const startTeam = () => (me || isAdmin ? setShowAddTeam(true) : openClaim());
  const ask = async (team, message) => {
    try { await requestToJoin(id, team.id, me.id, message); showToast(`${team.name} will see your request.`); }
    catch (e) {
      if (e.reason !== 'can-join') throw e;
      await joinTeam(id, team.id, me.id); // the team opened up a moment ago
      showToast(`You joined ${team.name}.`);
    }
  };

  // ── Drag handling ──────────────────────────────────
  const doMove = async (memberId, targetTeamId) => {
    try {
      const res = await moveMemberToTeam(id, memberId, targetTeamId);
      if (res.ok) return true;
      const team = teams.find((t) => t.id === targetTeamId);
      showToast(res.message || MOVE_TOASTS[res.reason]?.(team?.name || 'Team', maxSize) || 'That didn’t work. Please try again.', 5000);
      catchUp();
    } catch (e) { showError(e, 'The move didn’t save. Please try again.'); }
    return false;
  };
  const addToMyTeam = async (member) => {
    if (!confirm(`Add ${member.name} to ${fillTeam.name}?`)) return;
    if (await doMove(member.id, fillTeam.id)) showToast(`${member.name} is now in ${fillTeam.name}.`);
  };
  // On a phone the list is far below the teams.
  const addPeople = () => {
    const box = document.querySelector('.pool-search');
    box?.closest('.pool').scrollIntoView({ block: 'start', behavior: 'smooth' });
    box?.focus({ preventScroll: true });
  };
  const onDragStart = ({ active }) => setActiveMember(getMember(active.data.current.memberId));
  const onDragEnd = async ({ active, over }) => {
    setActiveMember(null);
    if (!over) return;
    const memberId = active.data.current.memberId;
    if (over.id === 'pool') { if (assignedIds.has(memberId)) await doMove(memberId, null); return; }
    if (String(over.id).startsWith('team:')) {
      const teamId = String(over.id).slice(5);
      const team = teams.find((t) => t.id === teamId);
      if (!team || team.memberIds?.includes(memberId)) return;
      if (team.locked) { showToast(`${team.name} is locked.`); return; }
      if (!canBuild(team)) { showToast(`Only people in ${team.name} can add someone to it.`, 4000); return; }
      if (!hasSpace(team)) { showToast(`${team.name} is full (max ${maxSize}).`); return; }
      await doMove(memberId, teamId);
    }
  };

  // ── Team ops ───────────────────────────────────────
  const removeFromTeam = (team, memberId) => {
    if (confirm(`Take ${getMember(memberId)?.name || 'this person'} out of ${team.name}?`)) doMove(memberId, null);
  };

  // Both of these write whole teams, so they start from what the database has
  // now. The screen may be minutes old, and someone who just joined would be
  // thrown out again.
  const freshTeams = async () => {
    const c = await refreshCompetition(id);
    if (!c) throw new Error('gone');
    if (!inLiveList) setComp(c);
    const list = teamsArray(c);
    return {
      teams: list, max: c.teamSize || 0,
      interested: new Set(c.interestedIds || []), assigned: new Set(list.flatMap((t) => t.memberIds || [])),
    };
  };

  // Fill open teams with a balanced mix of INTERESTED free people. (At batch
  // scale, pulling from all 500 free members would draft people who never
  // opted in — interest is the opt-in.)
  const autoBalance = async () => {
    setArranging(true);
    try {
      const now = await freshTeams();
      const space = (n) => now.max <= 0 || n < now.max;
      const openTeams = now.teams.filter((t) => !t.locked && space(sizeOf(t)));
      if (!openTeams.length) return showToast('No open teams to fill. Create a team first.');
      const pool = members.filter((m) => now.interested.has(m.id) && !now.assigned.has(m.id));
      if (!pool.length) return showToast('Nobody to place. Only people marked interested are placed.', 4000);
      const assign = Object.fromEntries(openTeams.map((t) => [t.id, [...(t.memberIds || [])]]));
      for (const m of interleaveByCategory(pool)) {
        const cand = openTeams.filter((t) => space(assign[t.id].length))
          .sort((a, b) => assign[a.id].length - assign[b.id].length);
        if (!cand.length) break;
        assign[cand[0].id].push(m.id);
      }
      const changed = Object.fromEntries(openTeams.filter((t) => assign[t.id].length !== sizeOf(t)).map((t) => [t.id, assign[t.id]]));
      await applyTeamAssignments(id, { assignments: changed });
      showToast('Open teams are filled with a balanced mix of interested people.', 4000);
    } catch (e) { showError(e, 'Auto-balance didn’t save. Please try again.'); }
    finally { setArranging(false); }
  };

  // Reshuffle the people involved in THIS comp (interested or already teamed)
  // into fresh balanced teams. One atomic write.
  const shuffleEveryone = async () => {
    setArranging(true);
    try {
      const now = await freshTeams();
      const lockedIds = new Set(now.teams.filter((t) => t.locked).flatMap((t) => t.memberIds || []));
      const current = new Set(members.map((m) => m.id));
      const involved = allMembers.filter((m) => !lockedIds.has(m.id)
        && (now.assigned.has(m.id) || (now.interested.has(m.id) && current.has(m.id))));
      if (!involved.length) return showToast('Nobody to shuffle. No one is interested or in a team yet.');
      if (!confirm(`Put ${involved.length} people (interested or already in a team) into new, balanced teams? Locked teams stay as they are.`)) return;
      const openTeams = now.teams.filter((t) => !t.locked);
      const per = now.max > 0 ? now.max : Math.max(2, Math.ceil(involved.length / Math.max(1, openTeams.length || 1)));
      const needed = Math.max(openTeams.length, Math.ceil(involved.length / per));
      const newTeams = [];
      const targets = [...openTeams.map((t) => t.id)];
      for (let i = openTeams.length; i < needed; i++) {
        const tid = newTeamId();
        newTeams.push({ id: tid, name: `Team ${i + 1}` });
        targets.push(tid);
      }
      const assign = Object.fromEntries(targets.map((tid) => [tid, []]));
      for (const m of interleaveByCategory(involved)) {
        const cand = targets.filter((tid) => assign[tid].length < per).sort((a, b) => assign[a].length - assign[b].length);
        assign[cand[0] || targets[0]].push(m.id);
      }
      await applyTeamAssignments(id, { assignments: assign, newTeams, clearLeads: true });
      showToast('Everyone is in new, balanced teams.');
    } catch (e) { showError(e, 'Shuffle didn’t save. Please try again.'); }
    finally { setArranging(false); }
  };

  // ── Share / export ─────────────────────────────────
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); showToast('Copied to clipboard.'); }
    catch { showToast('Could not copy.'); }
  };
  const rosterText = (t) => `*${t.name}* (${competition.name})\n` +
    (t.memberIds?.length ? t.memberIds.map((mid) => `• ${getMember(mid)?.name || 'Unknown'}${t.leadId === mid ? ' (lead)' : ''}`).join('\n') : '(no members yet)');
  const copyAll = () => copy(`${competition.name}\n\n${teams.map(rosterText).join('\n\n')}`);
  const exportCsv = () => {
    const rows = [['Team', 'Member', 'Section', 'Gender', 'Background', 'Domain', 'Lead', 'Registered', 'Round', 'Result']];
    teams.forEach((t) => (t.memberIds?.length ? t.memberIds : ['']).forEach((mid) => {
      const m = getMember(mid);
      rows.push([t.name, m?.name || '', m?.section || '', m?.gender || '', m?.background || '', m?.domain || '', t.leadId === mid ? 'yes' : '', t.registered ? 'yes' : 'no', t.round || 0, t.result || '']);
    }));
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${competition.name.replace(/[^\w]+/g, '-')}-teams.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteComp = async () => {
    if (!confirm('Delete this competition and all its teams?')) return;
    try {
      await deleteCompetition(id, { seedKey: competition.seedKey, canTombstone: isAdmin });
      navigate('/');
    } catch (e) { showError(e, 'Not deleted. Please try again.'); }
  };

  const teamRequests = (t) => requests.filter((r) => r.teamId === t.id && r.direction === 'request');
  const askedCount = teams.filter(myRequestTo).length;

  const dl = deadlineInfo(competition.deadline);
  const fullTeams = teams.filter((t) => maxSize > 0 && (t.memberIds?.length || 0) >= maxSize).length;

  return (
    <div className="animate-fade-up">
      <Link to="/" className="back-link"><ArrowLeft size={16} /> Back to overview</Link>

      <div className="detail-hero">
        {competition.imageUrl
          ? <img className="detail-img" src={competition.imageUrl} alt={competition.name} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          : <h1 className="detail-watermark">{competition.name?.substring(0, 3).toUpperCase()}</h1>}
        <span className={`status-pill ${competition.status || 'upcoming'} hero-pill`}>{competition.status || 'upcoming'}</span>
      </div>

      <div className="detail-content">
        <div className="detail-main">
          <h1 className="detail-title">{competition.name}</h1>
          {competition.organizer && <p className="detail-org">{competition.organizer}</p>}
          {(competition.tags?.length > 0) && (
            <div className="tag-row" style={{ marginBottom: 20 }}>
              {competition.tags.map((t) => <span key={t} className="theme-tag">{t}</span>)}
            </div>
          )}
          {competition.description && <p className="detail-desc">{competition.description}</p>}
          {competition.problemStatement && (
            <div className="callout">
              <span className="callout-label">Problem statement</span>
              <p>{competition.problemStatement}</p>
            </div>
          )}

          {(competition.timeline?.length > 0) && (
            <section className="timeline-section">
              <h2 className="section-title sm">Timeline</h2>
              <Timeline comp={competition} />
            </section>
          )}

          <div className="interest-bar">
            <span className="interest-info">
              <Heart size={15} /> <strong>{interestedIds.size}</strong> interested{interestedFreeCount > 0 ? ` · ${interestedFreeCount} still free` : ''}
            </span>
            {viewMember ? (
              <button className={`btn ${myInterest ? 'btn-secondary' : 'btn-primary'} interest-toggle`} onClick={() => toggleInterestFor(viewMember)}>
                <Star size={15} className={myInterest ? 'filled' : ''} /> {myInterest ? "You're in" : "I'm interested"}
              </button>
            ) : (
              <button className="btn btn-secondary" onClick={openClaim}><UserSearch size={15} /> Find my name first</button>
            )}
          </div>

          {/* ── Team builder ── */}
          <div className="builder-head">
            <h2 className="section-title sm">Teams ({teams.length})</h2>
            <div className="builder-actions">
              {isAdmin && (
                <>
                  <button className="btn btn-secondary" onClick={autoBalance} disabled={arranging} title="Fill open teams with a balanced mix of interested people"><Wand2 size={15} /> Auto-balance</button>
                  <button className="btn btn-secondary" onClick={shuffleEveryone} disabled={arranging} title="Reshuffle interested + teamed people into fresh teams"><Shuffle size={15} /> Shuffle</button>
                </>
              )}
              <button className="btn btn-primary" onClick={startTeam}><Plus size={15} /> New team</button>
            </div>
          </div>

          <p className="join-status">
            {viewingOther ? <>You are viewing as <strong>{viewMember.name}</strong>. Go back to yourself to join or leave a team.</>
              : !me ? <>To join a team, first <button className="link-btn" onClick={openClaim}>find your name on the list</button>.</>
                : myTeam ? (
                  <>You are in <strong>{myTeam.name}</strong>.{teamRequests(myTeam).length > 0 && <> {teamRequests(myTeam).length === 1 ? 'Someone wants' : `${teamRequests(myTeam).length} people want`} to join.</>}</>
                ) : askedCount > 0 ? `You asked ${askedCount === 1 ? 'one team' : `${askedCount} teams`} here. You can ask more while you wait.`
                  : 'You don’t have a team here yet. Join one below, or make a new one.'}
          </p>

          {(interestedFreeCount > 0 || fullTeams > 0) && (
            <div className="builder-hints">
              {interestedFreeCount > 0 && <span className="hint"><AlertCircle size={13} /> {interestedFreeCount} interested {interestedFreeCount !== 1 ? 'people' : 'person'} without a team</span>}
              {fullTeams > 0 && <span className="hint ok"><Check size={13} /> {fullTeams} team{fullTeams !== 1 ? 's' : ''} at full size</span>}
            </div>
          )}

          {showTeamTools && (
            <div className="team-tools">
              <div className="search-bar slim">
                <Search size={16} />
                <input className="form-input" placeholder="Team or person…" value={teamSearch} onChange={(e) => setTeamSearch(e.target.value)} />
              </div>
              <button className={`filter-chip${openOnly ? ' active' : ''}`} onClick={() => setOpenOnly((v) => !v)}>With space ({openCount})</button>
            </div>
          )}

          <DndContext sensors={sensors} collisionDetection={underPointer} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveMember(null)}>
            <div className={`team-builder${canFill ? '' : ' joining'}`}>
              <PoolZone
                canDrag={canFill}
                canDrop={canEmpty}
                fillTeam={fillTeam}
                onAdd={addToMyTeam}
                batch={poolBatch}
                setBatch={setPoolBatch}
                count={unassigned.length}
                interestedCount={interestedFreeCount}
                search={poolSearch}
                setSearch={setPoolSearch}
                members={filteredPool}
                interestedIds={interestedIds}
                interestedOnly={poolInterestedOnly}
                setInterestedOnly={setPoolInterestedOnly}
                sections={sections}
                section={poolSection}
                setSection={setPoolSection}
                onToggleInterest={toggleInterestFor}
              />

              <div className="teams-area">
                {teams.length === 0 ? (
                  <div className="empty-card slim">
                    <Users size={40} />
                    <h3>No teams yet</h3>
                    <p>{isAdmin ? 'Create a team and drag people in, or press Shuffle to form balanced teams.' : 'Be the first. Make a team and others can join it.'}</p>
                    <button className="btn btn-primary" onClick={startTeam}><Plus size={16} /> New team</button>
                  </div>
                ) : shownTeams.length === 0 ? (
                  <div className="empty-card slim"><Users size={40} /><h3>No teams match</h3><p>Try another name{openOnly ? ', or show full teams too' : ''}.</p></div>
                ) : (
                  shownTeams.map((t) => (
                    <TeamCard
                      key={t.id} team={t} comp={competition} getMember={getMember}
                      mine={t.id === myTeam?.id} canDrop={canEmpty} canEdit={canBuild(t)}
                      onAddPeople={t.id === fillTeam?.id ? addPeople : null}
                      requests={!viewingOther && t.id === myTeam?.id ? teamRequests(t) : []} onAnswer={answer}
                      join={joinFor(t)} busy={busyTeam === t.id} anyBusy={!!busyTeam}
                      onRemove={removeFromTeam} onCopy={() => copy(rosterText(t))} showError={showError}
                    />
                  ))
                )}
              </div>
            </div>

            <DragOverlay>
              {activeMember && (
                <div className="member-chip dragging-overlay">
                  <GripVertical size={14} className="grip" />
                  <Avatar member={activeMember} size={26} />
                  <span>{activeMember.name}</span>
                </div>
              )}
            </DragOverlay>
          </DndContext>
        </div>

        {/* ── Sidebar ── */}
        <aside className="sticky-sidebar">
          <div className="panel">
            <h3 className="panel-title">Details</h3>
            <Detail label="Status" value={<span className={`status-pill ${competition.status || 'upcoming'}`}>{competition.status || 'upcoming'}</span>} />
            <Detail label="Deadline" value={<span className={`deadline-tag ${dl.tone}`}>{competition.deadline ? `${formatDate(competition.deadline)} · ${dl.label}` : 'TBA'}</span>} />
            <Detail label="Team size" value={competition.isIndividual ? 'Individual' : (competition.teamSizeLabel || competition.teamSize || 'Varies')} />
            <Detail label="Rounds" value={competition.rounds || 'Not known'} />
            <Detail label="Prize" value={competition.prize || 'TBA'} icon={<Award size={14} />} />
            <Detail label="Reg. fee" value={competition.regFee || 'Not known'} />
            {competition.format && <DetailBlock label="Format" value={competition.format} />}
            {competition.eligibility && <DetailBlock label="Eligibility" value={competition.eligibility} />}

            <div className="panel-actions">
              {safeUrl(competition.externalLink) && (
                <a href={safeUrl(competition.externalLink)} target="_blank" rel="noopener noreferrer" className="btn btn-primary full">
                  Official page <ExternalLink size={15} />
                </a>
              )}
              <button className="btn btn-secondary full" onClick={copyAll}><Copy size={15} /> Copy all teams</button>
              <button className="btn btn-secondary full" onClick={exportCsv}><Download size={15} /> Export CSV</button>
              <button className="btn btn-secondary full" onClick={() => setShowEdit(true)}><Edit3 size={15} /> Edit competition</button>
              {canDelete && <button className="btn btn-danger full" onClick={handleDeleteComp}><Trash2 size={15} /> Delete</button>}
            </div>
          </div>

          <div className="panel">
            <h3 className="panel-title">Community mix</h3>
            <CompositionBar members={members} />
            <p className="muted sm" style={{ marginTop: 12 }}>{members.length} people · {members.filter((m) => !assignedIds.has(m.id)).length} free for this competition</p>
          </div>
        </aside>
      </div>

      {flash && <div className="toast">{flash}</div>}

      {askTeam && (
        <AskModal team={askTeam} myTeam={myTeam} onClose={() => setAskTeam(null)} send={(message) => ask(askTeam, message)} />
      )}
      {showAddTeam && (
        <NewTeamModal
          compId={id} me={viewingOther ? null : me} myTeam={viewingOther ? null : myTeam} isAdmin={isAdmin} canOpen={!!config?.upgraded}
          defaultName={`Team ${teams.length + 1}`} onClose={() => setShowAddTeam(false)} showToast={showToast}
        />
      )}
      {showEdit && <CompetitionFormModal competition={competition} onClose={() => setShowEdit(false)} onSaved={() => { if (!inLiveList) getCompetition(id).then(setComp, () => {}); }} />}
    </div>
  );
}

// ── Ask to join ──────────────────────────────────────
function AskModal({ team, myTeam, onClose, send }) {
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setSaving(true);
    setError('');
    try { await send(message.trim()); onClose(); }
    catch (e) { setError(errorText(e, 'Your request was not sent. Please try again.')); setSaving(false); }
  };
  return (
    <Modalish onClose={onClose} title={`Ask to join ${team.name}`}>
      <div className="form-grid">
        <p className="muted sm">
          The team sees your name and this note, and says yes or no.
          {myTeam && <> If they say yes, you leave <strong>{myTeam.name}</strong>.</>}
        </p>
        <div className="form-group">
          <label className="form-label">A note to the team (optional)</label>
          <textarea className="form-input" placeholder="What you are good at, or who you know there" maxLength={200} value={message} autoFocus onChange={(e) => setMessage(e.target.value)} />
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={submit} disabled={saving}>{saving ? 'Sending…' : 'Send request'}</button>
      </div>
    </Modalish>
  );
}

// ── New team ─────────────────────────────────────────
// Students are put in the team they make. Admins also set up teams for others,
// so they get a choice.
function NewTeamModal({ compId, me, myTeam, isAdmin, canOpen, defaultName, onClose, showToast }) {
  const [name, setName] = useState('');
  const [openJoin, setOpenJoin] = useState(false);
  const [joinIt, setJoinIt] = useState(!isAdmin);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const stuck = !!myTeam?.locked; // nobody can leave a locked team
  const includeMe = !!me && joinIt && !stuck;
  const blocked = stuck && !isAdmin;

  const create = async () => {
    if (saving || blocked) return;
    setSaving(true);
    setError('');
    let team = null;
    try {
      team = await addTeam(compId, { name: name.trim() || defaultName, openJoin: openJoin || undefined });
      if (includeMe) await joinTeam(compId, team.id, me.id);
      showToast(includeMe ? `${team.name} is ready, and you are in it.` : `${team.name} is ready.`);
      onClose();
    } catch (e) {
      // Don't leave an empty team behind when its maker couldn't join.
      if (team) await deleteTeam(compId, team.id).catch(() => {});
      setError(errorText(e, 'The team was not created. Please try again.'));
      setSaving(false);
    }
  };

  return (
    <Modalish onClose={onClose} title="New team">
      <div className="form-grid">
        <div className="form-group">
          <label className="form-label">Team name</label>
          <input className="form-input" placeholder={defaultName} value={name} autoFocus
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
        </div>
        {isAdmin && me && !stuck && (
          <label className="checkbox-row">
            <input type="checkbox" checked={joinIt} onChange={(e) => setJoinIt(e.target.checked)} />
            <span>Put me in this team</span>
          </label>
        )}
        {canOpen && !blocked && (
          <label className="checkbox-row">
            <input type="checkbox" checked={openJoin} onChange={(e) => setOpenJoin(e.target.checked)} />
            <span>Anyone can join without asking</span>
          </label>
        )}
        {blocked && <p className="form-error">You are in {myTeam.name}, which is locked. Unlock it first, then make a new team.</p>}
        {includeMe && (
          <p className="muted sm">
            {myTeam ? `You will leave ${myTeam.name} and be the first person in this team.` : `You will be the first person in it. ${canOpen && !openJoin ? 'Others ask you before they join.' : 'Others can then join.'}`}
          </p>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={create} disabled={saving || blocked}>{saving ? 'Creating…' : 'Create'}</button>
      </div>
    </Modalish>
  );
}

// ── Pool (droppable list of free members) ────────────
// Admins, and people whose team has space, add from it. For everyone else it is
// a folded list to look at.
function PoolZone({
  canDrag, canDrop, fillTeam, onAdd, batch, setBatch, count, interestedCount, search, setSearch, members, interestedIds,
  interestedOnly, setInterestedOnly, sections, section, setSection, onToggleInterest,
}) {
  const { setNodeRef, isOver } = useDroppable({ id: 'pool', disabled: !canDrop });
  const [open, setOpen] = useState(false);
  const shown = members.slice(0, POOL_RENDER_CAP);
  const hidden = members.length - shown.length;
  if (!canDrag && !open) {
    return (
      <button ref={setNodeRef} data-drop="pool" className={`pool pool-fold${isOver ? ' over' : ''}`} onClick={() => setOpen(true)}>
        <span>People without a team <span className="count-badge">{count}</span></span> <ChevronDown size={16} />
      </button>
    );
  }
  return (
    <div ref={setNodeRef} data-drop="pool" className="pool">
      <div className="pool-head">
        <h3>
          People without a team <span className="count-badge">{count}</span>
          {!canDrag && <button className="icon-btn pool-close" onClick={() => setOpen(false)} title="Close"><ChevronDown size={16} /></button>}
        </h3>
        <p className="muted sm">{fillTeam ? `Tap + to add someone to ${fillTeam.name}, or drag them. ` : canDrag ? 'Drag people into a team. ' : ''}Tap the <Star size={11} className="inline-star" /> to mark someone interested.</p>
      </div>
      <BatchPicker value={batch} onChange={setBatch} />
      <div className="pool-controls">
        <input className="form-input pool-search" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {interestedCount > 0 && (
          <button className={`filter-chip subtle${interestedOnly ? ' active' : ''}`} onClick={() => setInterestedOnly(!interestedOnly)} title="Show only interested people">
            <Star size={12} /> {interestedCount}
          </button>
        )}
      </div>
      {sections.length > 0 && (
        <div className="pool-sections">
          <button className={`filter-chip subtle${section === 'all' ? ' active' : ''}`} onClick={() => setSection('all')}>All</button>
          {sections.map((s) => (
            <button key={s} className={`filter-chip subtle${section === s ? ' active' : ''}`} onClick={() => setSection(section === s ? 'all' : s)}>
              {sectionLabel(s)}
            </button>
          ))}
        </div>
      )}
      <div className={`pool-list${isOver ? ' over' : ''}`}>
        {members.length === 0 ? (
          <div className="pool-empty">{count === 0 ? 'Everyone has a team.' : (interestedOnly ? 'No interested people free' : 'No matches')}</div>
        ) : (
          <>
            {shown.map((m) => (
              <DraggableMember key={m.id} member={m} canDrag={canDrag} interested={interestedIds.has(m.id)} onToggleInterest={onToggleInterest}
                addTo={fillTeam?.name} onAdd={fillTeam ? () => onAdd(m) : null} />
            ))}
            {hidden > 0 && <div className="pool-empty">+{hidden} more. Search to find someone.</div>}
          </>
        )}
      </div>
    </div>
  );
}

// ── Draggable member chip ────────────────────────────
function DraggableMember({ member, canDrag, isLead, onRemove, locked, interested, onToggleInterest, addTo, onAdd }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `member:${member.id}`, data: { memberId: member.id }, disabled: locked || !canDrag,
  });
  return (
    <div ref={setNodeRef} className={`member-chip${isDragging ? ' dragging' : ''}${locked ? ' locked' : ''}${interested ? ' interested' : ''}`}>
      {canDrag && <span className="drag-handle" {...listeners} {...attributes}><GripVertical size={14} /></span>}
      <Avatar member={member} size={26} />
      <span className="chip-body">
        <Link to={`/member/${member.id}`} className="chip-name" onClick={(e) => e.stopPropagation()}>{member.name}</Link>
        <span className="chip-tags">
          <span className={`dot ${member.gender}`} title={member.gender} />
          {[sectionLabel(member.section), member.background === 'engineering' ? 'Eng' : 'Non-eng'].filter(Boolean).join(' · ')}
          <span style={{ color: domainColor(member.domain) }} title={member.domain || 'General'}>{domainAbbr(member.domain)}</span>
        </span>
      </span>
      {onToggleInterest && (
        <button
          className={`chip-star-btn${interested ? ' on' : ''}`}
          title={interested ? 'Remove interest' : 'Mark interested'}
          onClick={(e) => { e.stopPropagation(); onToggleInterest(member); }}
        ><Star size={13} /></button>
      )}
      {onAdd && <button className="chip-star-btn chip-add" title={`Add to ${addTo}`} onClick={onAdd}><UserPlus size={14} /></button>}
      {isLead && <Crown size={13} className="lead-icon" title="Team lead" />}
      {onRemove && !locked && <button className="chip-remove" onClick={onRemove} title="Remove"><Trash2 size={13} /></button>}
    </div>
  );
}

// ── Team card (droppable) ────────────────────────────
// canEdit: admins and whoever's team it is. canDrop: someone here can
// drag, so every card takes a drop, if only to say why it can't.
function TeamCard({ team, comp, getMember, mine, canDrop, canEdit, onAddPeople, requests, onAnswer, join, busy, anyBusy, onRemove, onCopy, showError }) {
  const { setNodeRef, isOver: over } = useDroppable({ id: `team:${team.id}`, disabled: !canDrop });
  const isOver = over && canEdit && !team.locked;
  const [expanded, setExpanded] = useState(false);
  const [editName, setEditName] = useState(false);
  const [name, setName] = useState(team.name);
  const teamMembers = (team.memberIds || []).map(getMember).filter(Boolean);
  const max = comp.teamSize || 0;
  const count = teamMembers.length;
  const full = max > 0 && count >= max;
  const under = comp.teamSizeMin > 0 && count > 0 && count < comp.teamSizeMin;
  const c = composition(teamMembers);
  const skew = c.total >= 2 && (c.eng === 0 || c.nonEng === 0); // single-background team

  const patch = async (data) => {
    try { await updateTeam(comp.id, team.id, data); }
    catch (e) { showError(e); }
  };
  const [answering, setAnswering] = useState('');
  const reply = async (request, accept) => { setAnswering(request.id); await onAnswer(team, request, accept); setAnswering(''); };
  // A finished team should be locked, so nobody is moved in or out by mistake.
  const suggestLock = mine && !team.locked && count > 0 && (full || team.registered);
  const remove = async () => {
    const left = count === 0 ? '' : count === 1 ? ' Its one member will be without a team.' : ` Its ${count} members will be without a team.`;
    if (!confirm(`Delete ${team.name}?${left}`)) return;
    try { await deleteTeam(comp.id, team.id); } catch (e) { showError(e, 'The team was not deleted. Please try again.'); }
  };
  const statusText = `${team.registered ? '● Registered' : '○ Not registered'}${comp.rounds > 0 ? ` · Round ${team.round || 0}/${comp.rounds}` : ''}${team.result ? ` · ${team.result}` : ''}`;
  const saveName = async () => {
    setEditName(false);
    if (name.trim() && name !== team.name) await patch({ name: name.trim() });
    else setName(team.name);
  };
  const setLead = (mid) => patch({ leadId: team.leadId === mid ? '' : mid });

  return (
    <div ref={setNodeRef} data-drop={`team:${team.id}`} className={`team-card${mine ? ' mine' : ''}${team.locked ? ' locked' : ''}${isOver ? ' over' : ''}`}>
      {mine && <span className="mine-tag"><Check size={12} /> Your team</span>}
      <div className="team-card-head">
        {editName ? (
          <input className="form-input inline" value={name} autoFocus onChange={(e) => setName(e.target.value)}
            onBlur={saveName} onKeyDown={(e) => e.key === 'Enter' && saveName()} />
        ) : (
          <h3 className={`team-name${canEdit ? '' : ' fixed'}`} onClick={() => canEdit && !team.locked && setEditName(true)}>{team.name}</h3>
        )}
        <div className="team-head-actions">
          <span className={`size-badge${full ? ' full' : ''}${under ? ' under' : ''}`}>
            {count}{max > 0 ? `/${max}` : ''}
          </span>
          {canEdit && (
            <button className="icon-btn" title={team.locked ? 'Unlock' : 'Lock team'} onClick={() => patch({ locked: !team.locked })}>
              {team.locked ? <Lock size={15} /> : <Unlock size={15} />}
            </button>
          )}
          <button className="icon-btn" title="Copy the names" onClick={onCopy}><Copy size={15} /></button>
          {canEdit && <button className="icon-btn danger" title="Delete team" onClick={remove}><Trash2 size={15} /></button>}
        </div>
      </div>

      {requests.length > 0 && (
        <div className="team-requests">
          <span className="team-requests-head">Wants to join</span>
          {requests.map((r) => {
            const m = getMember(r.memberId);
            return (
              <div key={r.id} className="team-request">
                <div className="team-request-who">
                  <Avatar member={m} size={26} />
                  <span className="chip-body">
                    <Link to={`/member/${r.memberId}`} className="chip-name">{m?.name || 'Someone'}</Link>
                    <span className="chip-tags">{[sectionLabel(m?.section), m?.background === 'engineering' ? 'Eng' : 'Non-eng', m?.domain].filter(Boolean).join(' · ')}</span>
                  </span>
                </div>
                {r.message && <p className="team-request-note">{r.message}</p>}
                <div className="team-request-actions">
                  <button className="btn btn-secondary slim" disabled={!!answering} onClick={() => reply(r, false)}>No</button>
                  <button className="btn btn-primary slim" disabled={!!answering || full || team.locked} onClick={() => reply(r, true)}>{answering === r.id ? 'Saving…' : 'Yes, add'}</button>
                </div>
              </div>
            );
          })}
          {(full || team.locked) && <p className="join-why">{full ? 'Your team is full, so you can’t add anyone.' : 'Unlock the team to add someone.'}</p>}
        </div>
      )}

      {(under || skew) && (
        <div className="team-warn">
          {under && <span><AlertCircle size={12} /> Below minimum ({comp.teamSizeMin})</span>}
          {skew && <span><AlertCircle size={12} /> Everyone is {c.eng > 0 ? 'an engineer' : 'a non-engineer'}. A mix may help.</span>}
        </div>
      )}

      <div className={`team-drop${isOver ? ' active' : ''}`}>
        {teamMembers.length === 0 ? (
          <p className="drop-hint">{canEdit && canDrop && !team.locked ? 'Drop people here' : 'Nobody here yet'}</p>
        ) : (
          teamMembers.map((m) => (
            <div key={m.id} className="team-member-row">
              <DraggableMember member={m} canDrag={canEdit} locked={team.locked} isLead={team.leadId === m.id}
                onRemove={canEdit ? () => onRemove(team, m.id) : null} />
              {canEdit && !team.locked && (
                <button className={`lead-btn${team.leadId === m.id ? ' on' : ''}`} title="Set as lead" onClick={() => setLead(m.id)}>
                  <Crown size={13} />
                </button>
              )}
            </div>
          ))
        )}
        {onAddPeople && <button className="btn btn-ghost slim" onClick={onAddPeople}><UserPlus size={14} /> Add people</button>}
      </div>

      {teamMembers.length > 0 && <CompositionBar members={teamMembers} />}
      {teamMembers.length > 0 && (
        <div className="team-domains">
          {Object.entries(domainCounts(teamMembers)).map(([d, n]) => (
            <span key={d} className="domain-chip" style={{ color: domainColor(d), background: domainColor(d) + '1f' }}>{domainAbbr(d)} {n}</span>
          ))}
        </div>
      )}

      {suggestLock && (
        <div className="lock-hint">
          <span>{full ? 'This team is complete.' : 'This team is registered.'} Lock it so nobody moves in or out.</span>
          <button className="btn btn-secondary slim" onClick={() => patch({ locked: true })}><Lock size={13} /> Lock</button>
        </div>
      )}

      {canEdit ? (
        <button className="status-toggle" onClick={() => setExpanded((e) => !e)}>
          <span>{statusText}</span>
          <ChevronDown size={15} className={expanded ? 'flip' : ''} />
        </button>
      ) : <p className="status-line">{statusText}</p>}

      {canEdit && expanded && (
        <div className="status-panel">
          <button className={`pill-toggle${team.registered ? ' on' : ''}`} onClick={() => patch({ registered: !team.registered })}>
            {team.registered ? <Check size={13} /> : null} Registered
          </button>
          {team.openJoin !== undefined && (
            <button className={`pill-toggle${team.openJoin ? ' on' : ''}`} onClick={() => patch({ openJoin: !team.openJoin })} title="When this is off, people ask first">
              <DoorOpen size={13} /> {team.openJoin ? 'Anyone can join' : 'People ask first'}
            </button>
          )}
          {comp.rounds > 0 && (
            <div className="round-stepper">
              <span>Round</span>
              <button onClick={() => patch({ round: Math.max(0, (team.round || 0) - 1) })}>−</button>
              <strong>{team.round || 0}/{comp.rounds}</strong>
              <button onClick={() => patch({ round: Math.min(comp.rounds, (team.round || 0) + 1) })}>+</button>
            </div>
          )}
          <select className="form-input slim" value={team.result || ''} onChange={(e) => patch({ result: e.target.value })}>
            {RESULTS.map((r) => <option key={r} value={r}>{r ? r.charAt(0).toUpperCase() + r.slice(1) : 'No result yet'}</option>)}
          </select>
          <textarea className="form-input slim" placeholder="Notes (mentor, submission link…)" defaultValue={team.notes || ''} maxLength={2000}
            onBlur={(e) => e.target.value !== (team.notes || '') && patch({ notes: e.target.value })} />
        </div>
      )}

      {join && (
        <div className="team-join">
          {join.asked && <p className="asked-tag"><Check size={13} /> Asked</p>}
          <button className={`btn full ${join.primary ? 'btn-primary' : 'btn-secondary'}`} onClick={join.onClick} disabled={join.disabled || anyBusy}>
            <join.icon size={15} /> {busy ? 'Saving…' : join.label}
          </button>
          {join.why && <p className="join-why">{join.why}</p>}
        </div>
      )}
    </div>
  );
}

// ── Small presentational helpers ─────────────────────
function Detail({ label, value, icon }) {
  return (
    <div className="detail-row">
      <span className="detail-key">{icon}{label}</span>
      <span className="detail-val">{value}</span>
    </div>
  );
}
function DetailBlock({ label, value }) {
  return (
    <div className="detail-block">
      <span className="detail-key">{label}</span>
      <p>{value}</p>
    </div>
  );
}
function Modalish({ onClose, title, children }) {
  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header"><h2>{title}</h2></div>
        {children}
      </div>
    </div>
  );
}

// Interleave members across category buckets so round-robin assignment spreads
// gender + background + domain as evenly as possible. Buckets shuffled for randomness.
function interleaveByCategory(members) {
  const groups = {};
  shuffle(members).forEach((m) => { const k = `${m.background}|${m.gender}|${m.domain || 'General'}`; (groups[k] ||= []).push(m); });
  const keys = Object.keys(groups);
  const out = [];
  let more = true;
  while (more) { more = false; keys.forEach((k) => { if (groups[k].length) { out.push(groups[k].shift()); more = true; } }); }
  return out;
}
