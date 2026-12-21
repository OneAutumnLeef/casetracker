import { composition } from '../utils';

// Compact live readout of a team's mix: the gender split and the
// engineering / non-engineering split. The numbers are always written out,
// so the bars never have to be read by colour alone.
export default function CompositionBar({ members, showLabels = true }) {
  const c = composition(members);
  if (c.total === 0) return null;
  return (
    <div className="comp-bar">
      <div className="comp-bar-row">
        {showLabels && <span className="comp-bar-label">Gender</span>}
        <div className="comp-bar-track" title={`${c.male} male · ${c.female} female`}>
          {c.male > 0 && <span className="seg seg-male" style={{ flex: c.male }} />}
          {c.female > 0 && <span className="seg seg-female" style={{ flex: c.female }} />}
        </div>
        {showLabels && <span className="comp-bar-num">{c.male}M · {c.female}F</span>}
      </div>
      <div className="comp-bar-row">
        {showLabels && <span className="comp-bar-label">Background</span>}
        <div className="comp-bar-track" title={`${c.eng} engineering · ${c.nonEng} non-engineering`}>
          {c.eng > 0 && <span className="seg seg-eng" style={{ flex: c.eng }} />}
          {c.nonEng > 0 && <span className="seg seg-noneng" style={{ flex: c.nonEng }} />}
        </div>
        {showLabels && <span className="comp-bar-num">{c.eng} Eng · {c.nonEng} Non-eng</span>}
      </div>
    </div>
  );
}
