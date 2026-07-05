import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { UserCircle2, LogOut, Eye, BadgeCheck, UserPlus2 } from 'lucide-react';
import { useAppData } from '../App';
import { signOutUser } from '../supabase/auth';
import { initials, colorForName } from '../utils';
import MemberCombobox from './MemberCombobox';

// Replaces the old anyone-can-be-anyone <select>: you are your claimed
// profile; only admins can "view as" someone else.
export default function AccountMenu({ onClaim }) {
  const { user, me, isAdmin, members, viewMemberId, setViewMember } = useAppData();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const name = me?.name || user.displayName || user.email || 'Account';
  const bg = me?.color || colorForName(name);
  const viewingAsOther = isAdmin && viewMemberId && viewMemberId !== me?.id;

  return (
    <div className="account-menu" ref={ref}>
      <button className={`account-btn${viewingAsOther ? ' viewing' : ''}`} onClick={() => setOpen((o) => !o)} title={name}>
        <span className="avatar" style={{ background: bg, width: 30, height: 30, fontSize: 12, borderRadius: 9 }}>
          {initials(name)}
        </span>
      </button>

      {open && (
        <div className="account-panel">
          <div className="account-head">
            <span className="account-name">{name}</span>
            <span className="account-email">{user.email}</span>
          </div>

          {me ? (
            <Link to={`/member/${me.id}`} className="account-item" onClick={() => setOpen(false)}>
              <BadgeCheck size={15} /> My profile
            </Link>
          ) : !user.isDemo && (
            <button className="account-item strong" onClick={() => { setOpen(false); onClaim(); }}>
              <UserPlus2 size={15} /> Link my roster entry
            </button>
          )}
          {me && !user.isDemo && (
            <button className="account-item" onClick={() => { setOpen(false); onClaim(); }}>
              <UserCircle2 size={15} /> Switch profile
            </button>
          )}

          {isAdmin && (
            <div className="account-viewas">
              <span className="account-label"><Eye size={13} /> View as (admin)</span>
              <MemberCombobox members={members} value={viewingAsOther ? viewMemberId : ''} onChange={setViewMember} placeholder="Everyone / search…" />
            </div>
          )}

          {!user.isDemo && (
            <button className="account-item danger" onClick={() => signOutUser()}>
              <LogOut size={15} /> Sign out
            </button>
          )}
        </div>
      )}
    </div>
  );
}
