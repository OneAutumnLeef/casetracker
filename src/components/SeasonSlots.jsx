import PastSeasons, { SERIES, seasonYearOf } from './PastSeasons';
import NoteForm from './NoteForm';
import { seriesKeyFor, resultForStage } from '../season';

// The season pieces that pages load only when they show them, so the season
// map stays out of the first download.
export { PastSeasons };

// Opens when a team's stage becomes won, runner-up, podium or out.
export function FinishedNote({ comp, stage, onClose }) {
  return (
    <NoteForm
      title="What should next year’s batch know?" seriesKey={seriesKeyFor(comp, SERIES)}
      competitionId={comp.id} seasonYear={seasonYearOf(comp)} result={resultForStage(stage)} onClose={onClose}
    />
  );
}
