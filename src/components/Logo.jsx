// The CaseTracker mark: a C on a split-flap board, caught mid-flip. The top flap
// (taxi yellow) is falling toward you onto the bottom one (paper). Same drawing
// as public/icon.svg.
export function Mark({ size = 34, className = '' }) {
  return (
    <svg className={`mark${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="4" fill="#161616" />
      <path className="mark-top" fill="#FFC400" d="M9 11H55L51.5 25H38.85L39.2 21H24.8L25.5 29.5H13.6Z" />
      <path fill="#F1EFE8" d="M13.5 33H25.5V43H38.5V38H50.5V53H13.5Z" />
    </svg>
  );
}

// Mark plus the name, set in the display face.
export function Wordmark({ size = 34 }) {
  return (
    <span className="wordmark">
      <Mark size={size} />
      <span className="wordmark-name">CaseTracker</span>
    </span>
  );
}
