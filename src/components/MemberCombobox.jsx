import { useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { sectionLabel } from '../utils';

// Searchable member picker — a plain <select> is unusable at 500 people.
export default function MemberCombobox({ members, value, onChange, placeholder = 'Search people…' }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  const selected = members.find((m) => m.id === value) || null;

  const matches = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q) return members.slice(0, 25);
    return members.filter((m) => m.name?.toLowerCase().includes(q)).slice(0, 25);
  }, [members, text]);

  const pick = (id) => { onChange(id); setText(''); setOpen(false); };

  return (
    <div className="combobox" ref={boxRef} onBlur={(e) => { if (!boxRef.current.contains(e.relatedTarget)) setOpen(false); }}>
      {selected && !open ? (
        <div className="combobox-selected">
          <span onClick={() => setOpen(true)}>{selected.name}{selected.section && <em className="muted sm"> {sectionLabel(selected.section)}</em>}</span>
          <button className="chip-remove" onClick={() => pick('')} title="Clear"><X size={13} /></button>
        </div>
      ) : (
        <input
          className="form-input slim"
          placeholder={placeholder}
          value={text}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setText(e.target.value); setOpen(true); }}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); if (e.key === 'Enter' && matches[0]) pick(matches[0].id); }}
        />
      )}
      {open && (
        <div className="combobox-list">
          {matches.length === 0 && <div className="combobox-empty">No matches</div>}
          {matches.map((m) => (
            <button key={m.id} className="combobox-item" onMouseDown={(e) => { e.preventDefault(); pick(m.id); }}>
              <span>{m.name}</span>
              <em>{[sectionLabel(m.section), m.batch].filter(Boolean).join(' · ')}</em>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
