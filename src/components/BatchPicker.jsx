import { useAppData } from '../App';
import { ALL_BATCHES, earlierBatches } from '../utils';

// Current batch by default, with a way to look back. Shows nothing while
// there is only one batch. '' means the current batch.
export default function BatchPicker({ value, onChange }) {
  const { allMembers, currentBatch } = useAppData();
  const earlier = earlierBatches(allMembers, currentBatch);
  if (!earlier.length) return null;
  return (
    <select className="form-input slim batch-picker" aria-label="Which batch to show" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{currentBatch} (current)</option>
      {earlier.map((b) => <option key={b} value={b}>{b}</option>)}
      <option value={ALL_BATCHES}>Every batch</option>
    </select>
  );
}
