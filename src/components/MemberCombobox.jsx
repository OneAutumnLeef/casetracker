import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { sectionLabel } from '../utils';

// Searchable member picker — a plain <select> is unusable at 500 people.
// Keyboard: type to search, arrows to move, Enter to pick, Escape to close.
export default function MemberCombobox({ members, value, onChange, placeholder = 'Search people…', label }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false); // changing a picked person
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);
  const inputRef = useRef(null);
  const listId = useId();
  const selected = members.find((m) => m.id === value) || null;

  const matches = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q) return members.slice(0, 25);
    return members.filter((m) => m.name?.toLowerCase().includes(q)).slice(0, 25);
  }, [members, text]);
  useEffect(() => { setActive(0); }, [text, open]);
  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);

  const pick = (id) => { onChange(id); setText(''); setOpen(false); setEditing(false); };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, matches.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { if (open && matches[active]) { e.preventDefault(); pick(matches[active].id); } }
    else if (e.key === 'Escape') { if (open) { e.stopPropagation(); setOpen(false); setEditing(false); } }
  };
  const optionId = (i) => `${listId}-${i}`;

  return (
    <div className="combobox" ref={boxRef} onBlur={(e) => { if (!boxRef.current.contains(e.relatedTarget)) { setOpen(false); setEditing(false); } }}>
      {selected && !open && !editing ? (
        <div className="combobox-selected">
          <button type="button" className="combobox-current" onClick={() => setEditing(true)} aria-label={`${label ? `${label}: ` : ''}${selected.name}. Change`}>
            {selected.name}{selected.section && <em className="muted sm"> {sectionLabel(selected.section)}</em>}
          </button>
          <button type="button" className="chip-remove" onClick={() => pick('')} title="Clear" aria-label="Clear"><X size={13} /></button>
        </div>
      ) : (
        <input
          ref={inputRef}
          className="form-input slim"
          role="combobox"
          aria-label={label || placeholder}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && matches[active] ? optionId(active) : undefined}
          placeholder={placeholder}
          value={text}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setText(e.target.value); setOpen(true); }}
          onKeyDown={onKeyDown}
        />
      )}
      {open && (
        <div className="combobox-list" role="listbox" id={listId}>
          {matches.length === 0 && <div className="combobox-empty">No matches</div>}
          {matches.map((m, i) => (
            <button
              key={m.id} id={optionId(i)} type="button" role="option" aria-selected={i === active} tabIndex={-1}
              className={`combobox-item${i === active ? ' active' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); pick(m.id); }}
              onMouseEnter={() => setActive(i)}
            >
              <span>{m.name}</span>
              <em>{[sectionLabel(m.section), m.batch].filter(Boolean).join(' · ')}</em>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
