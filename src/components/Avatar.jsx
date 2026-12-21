import { initials, colorForName } from '../utils';

// Dark letters on light colours, white on dark ones, so the initials stay readable.
const inkFor = (bg) => {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(bg || '')?.[1];
  if (!hex) return '#fff';
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#0b0b12' : '#fff';
};

export default function Avatar({ member, size = 36 }) {
  const bg = member?.color || colorForName(member?.name);
  return (
    <span
      className="avatar"
      style={{ background: bg, color: inkFor(bg), width: size, height: size, fontSize: Math.max(12, size * 0.4), borderRadius: size * 0.28 }}
      title={member?.name}
    >
      {initials(member?.name)}
    </span>
  );
}
