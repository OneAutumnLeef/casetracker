import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useAppData } from '../App';
import { ArrowLeft, Trophy, Users, AlertTriangle, Star, BadgeCheck, Edit3 } from 'lucide-react';
import Avatar from '../components/Avatar';
import ProfileModal from '../components/ProfileModal';
import { deadlineInfo, formatDate, domainColor, domainAbbr, sectionLabel } from '../utils';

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

  return (
    <div className="animate-fade-up">
      <Link to="/members" className="back-link"><ArrowLeft size={16} /> Back to community</Link>

      <div className="profile-header">
        <Avatar member={member} size={88} />
        <div className="profile-info">
          <h2>{member.name}</h2>
          <div className="tags">
            {currentBatch && member.batch && member.batch !== currentBatch && <span className="mini-tag">{member.batch}</span>}
            {member.section && <span className="mini-tag">{sectionLabel(member.section)}</span>}
            <span className={`mini-tag ${member.gender}`}>{member.gender === 'male' ? '♂ Male' : '♀ Female'}</span>
            <span className="mini-tag bg">{member.background === 'engineering' ? 'Engineering' : 'Non-Engineering'}</span>
            <span className="mini-tag domain" style={{ color: domainColor(member.domain), background: domainColor(member.domain) + '22' }}>{member.domain || 'General'}</span>
            <span className="mini-tag count">{memberTeams.length} team{memberTeams.length !== 1 ? 's' : ''}</span>
            {member.uid && <span className="mini-tag claimed"><BadgeCheck size={12} /> Account linked</span>}
          </div>
          {member.bio && <p className="profile-bio">{member.bio}</p>}
          {(member.skills?.length > 0 || member.themes?.length > 0) && (
            <div className="profile-words">
              {member.skills?.length > 0 && <div className="word-tags"><span className="muted sm">Good at</span>{member.skills.map((w) => <span key={w} className="word-tag">{w}</span>)}</div>}
              {member.themes?.length > 0 && <div className="word-tags"><span className="muted sm">Likes</span>{member.themes.map((w) => <span key={w} className="word-tag match">{w}</span>)}</div>}
            </div>
          )}
          {/* Skills, themes and bio: the person linked to the name, and admins. */}
          {config?.upgraded && member.uid && (member.uid === user?.uid || isAdmin) && (
            <button className="btn btn-secondary slim profile-edit" onClick={() => setEditing(true)}>
              <Edit3 size={14} /> {member.uid === user?.uid ? 'Edit your profile' : 'Edit profile'}
            </button>
          )}
        </div>
      </div>
      {editing && <ProfileModal member={member} onClose={() => setEditing(false)} />}

      <h3 className="section-title sm" style={{ marginBottom: 20 }}>Across every competition</h3>

      {competitions.length === 0 ? (
        <div className="empty-card"><Trophy size={44} /><h3>No competitions</h3><p>Add competitions from the overview.</p></div>
      ) : (
        <div className="assignment-grid">
          {rows.map(({ comp, team, conflict, interested }) => {
            const dl = deadlineInfo(comp.deadline);
            return (
              <Link key={comp.id} to={`/competition/${comp.id}`} className={`assignment-card${team ? ' assigned' : interested ? ' interested' : ''}`}>
                <div className="assignment-top">
                  <span className={`status-pill ${comp.status || 'upcoming'}`}>{comp.status || 'upcoming'}</span>
                  {comp.deadline && <span className={`deadline-tag ${dl.tone}`}>{formatDate(comp.deadline, { day: 'numeric', month: 'short' })}</span>}
                </div>
                <h4>{comp.name}</h4>
                {conflict && <p className="conflict"><AlertTriangle size={13} /> In more than one team here</p>}
                {team ? (
                  <p className="assigned-team"><Users size={13} /> {team.name}{team.registered ? ' · registered' : ''}{team.leadId === id ? ' · lead' : ''}</p>
                ) : interested ? (
                  <p className="interested-note"><Star size={13} /> Interested, no team yet</p>
                ) : (
                  <p className="not-assigned">{comp.isIndividual ? 'Individual competition' : 'Not on a team yet'}</p>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
