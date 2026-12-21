import { initials, colorForName } from '../utils';

// An initials tag: paper with an ink edge, and a bar in the person's own colour
// along the bottom, so the colour still tells people apart without turning
// every face into a candy square.
export default function Avatar({ member, size = 36 }) {
  const color = member?.color || colorForName(member?.name);
  const bar = Math.max(3, Math.round(size / 9));
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.46)), boxShadow: `inset 0 -${bar}px 0 ${color}`, paddingBottom: bar / 2 }}
      title={member?.name}
    >
      {initials(member?.name)}
    </span>
  );
}
