import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useAppData } from '../App';
import { ArrowLeft, Users, AlertTriangle, Star, BadgeCheck, Edit3, ChevronRight } from 'lucide-react';
import Avatar from '../components/Avatar';
import Countdown from '../components/Countdown';
import ProfileModal from '../components/ProfileModal';

const STATUS_WORD = { open: 'Open', upcoming: 'Upcoming', ongoing: 'Ongoing', completed: 'Completed' };

export default function MemberProfile() {
  const { id } = useParams();
  const { allMembers, currentBatch, loading, competitions, allTeams, user, isAdmin, config } = useAppData();
  const [editing, setEditing] = useState(false);
  const member = allMembers.find((m) => m.id === id);

  if (!member) return <div className="animate-fade-up"><Link to="/members" className="back-link"><ArrowLeft size={16} /> Back</Link><p className="muted">{loading ? 'Loading…' : 'This person is not on the list any more.'}</p></div>;

  const memberTeams = allTeams.filter((t) => t.memberIds?.includes(id));
  // Competitions sorted: ones they're on first, then by deadline.
  const rows = competitions.map((c) => {
    const teamsHere = allTeams.filter((t) => t.competitionId === c.id && t.memberIds?.includes(id));
    return { comp: c, team: teamsHere[0] || null, conflict: teamsHere.length > 1, interested: (c.interestedIds || []).includes(id) };
  }).sort((a, b) => ((b.team || b.interested) ? 1 : 0) - ((a.team || a.interested) ? 1 : 0));
  const groups = [
    { key: 'team', label: 'On a team', items: rows.filter((r) => r.team) },
    { key: 'interested', label: 'Interested', items: rows.filter((r) => !r.team && r.interested) },
    { key: 'rest', label: 'Not on a team', items: rows.filter((r) => !r.team && !r.interested) },
  ].filter((g) => g.items.length);
  const interestedCount = rows.filter((r) => !r.team && r.interested).length;
  const canEdit = config?.upgraded && member.uid && (member.uid === user?.uid || isAdmin);
  const otherBatch = currentBatch && member.batch && member.batch !== currentBatch;

  return (
    <div className="animate-fade-up">
      <Link to="/members" className="back-link"><ArrowLeft size={16} /> Back to community</Link>

      {/* The member card: the one boxed thing on the page, because it is a card. */}
      <section className="id-card profile-header" aria-labelledby="id-name">
        <div className="id-band">
          <span className="id-band-title">{member.batch || currentBatch ? `Batch ${member.batch || currentBatch}` : 'Community'}</span>
          {member.uid
            ? <span className="id-linked"><BadgeCheck size={15} aria-hidden="true" /> Account linked</span>
            : <span className="id-unlinked">Not linked yet</span>}
        </div>
        <div className="id-body">
          <Avatar member={member} size={96} />
          <div className="id-main profile-info">
            <h1 id="id-name" className="id-name">{member.name}</h1>
            {member.bio && <p className="profile-bio">{member.bio}</p>}
            {otherBatch && <p className="id-note">From an earlier batch</p>}
          </div>
        </div>
        <dl className="id-fields">
          <div><dt>Section</dt><dd>{member.section || 'Not set'}</dd></div>
          <div><dt>Gender</dt><dd>{member.gender === 'male' ? 'Male' : 'Female'}</dd></div>
          <div><dt>Background</dt><dd>{member.background === 'engineering' ? 'Eng' : 'Non-eng'}</dd></div>
          <div><dt>Track</dt><dd>{member.domain || 'General'}</dd></div>
          <div><dt>Teams</dt><dd>{memberTeams.length}</dd></div>
        </dl>
        {(member.skills?.length > 0 || member.themes?.length > 0 || canEdit) && (
          <div className="id-words profile-words">
            {member.skills?.length > 0 && (
              <div className="word-tags"><span className="id-label">Good at</span><span className="tag-row">{member.skills.map((w) => <span key={w} className="word-tag">{w}</span>)}</span></div>
            )}
            {member.themes?.length > 0 && (
              <div className="word-tags"><span className="id-label">Likes</span><span className="tag-row">{member.themes.map((w) => <span key={w} className="word-tag match">{w}</span>)}</span></div>
            )}
            {/* Skills, themes and bio: the person linked to the name, and admins. */}
            {canEdit && (
              <button className="btn btn-secondary profile-edit" onClick={() => setEditing(true)}>
                <Edit3 size={15} /> {member.uid === user?.uid ? 'Edit your profile' : 'Edit profile'}
              </button>
            )}
          </div>
        )}
      </section>
      {editing && <ProfileModal member={member} onClose={() => setEditing(false)} />}

      <div className="section-head pf-head">
        <h2 className="section-title sm">Across every competition</h2>
        {competitions.length > 0 && (
          <span className="pf-tally">
            <b>{memberTeams.length}</b> {memberTeams.length === 1 ? 'team' : 'teams'} · <b>{interestedCount}</b> interested
          </span>
        )}
      </div>

      {competitions.length === 0 ? (
        <div className="empty-card"><h3>No competitions</h3><p>Add competitions from the overview.</p></div>
      ) : (
        <div className="timetable assignment-grid">
          {groups.map((g) => (
            <div key={g.key} className="tt-group">
              <h3 className="tt-label">{g.label} <span>{g.items.length}</span></h3>
              {g.items.map(({ comp, team, conflict, interested }) => (
                <Link key={comp.id} to={`/competition/${comp.id}`} className={`tt-row assignment-card${team ? ' assigned' : interested ? ' interested' : ''}`}>
                  <span className="tt-name">{comp.name}</span>
                  <span className="tt-you">
                    {conflict && <span className="conflict"><AlertTriangle size={14} /> In more than one team here</span>}
                    {team ? (
                      <span className="assigned-team"><Users size={14} /> {team.name}{team.registered ? ' · registered' : ''}{team.leadId === id ? ' · lead' : ''}</span>
                    ) : interested ? (
                      <span className="interested-note"><Star size={14} /> Interested, no team yet</span>
                    ) : (
                      <span className="not-assigned">{comp.isIndividual ? 'Individual competition' : 'Not on a team yet'}</span>
                    )}
                  </span>
                  <span className="tt-when"><Countdown comp={comp} /></span>
                  <span className="tt-status">
                    <span className={`status-pill ${comp.status || 'upcoming'}`}>{STATUS_WORD[comp.status] || 'Upcoming'}</span>
                    <ChevronRight size={18} className="tt-go" aria-hidden="true" />
                  </span>
                </Link>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
