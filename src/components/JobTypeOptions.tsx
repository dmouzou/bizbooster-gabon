import { HOME_JOB_TYPES, BUILDING_JOB_TYPES } from '../data/categoriesData';

/** Options de métiers groupées : Maison puis Bâtiment (à placer dans un <select>). */
export function JobTypeOptions() {
  return (
    <>
      <optgroup label="Maison">
        {HOME_JOB_TYPES.map((j) => (
          <option key={j} value={j}>
            {j}
          </option>
        ))}
      </optgroup>
      <optgroup label="Bâtiment">
        {BUILDING_JOB_TYPES.map((j) => (
          <option key={j} value={j}>
            {j}
          </option>
        ))}
      </optgroup>
    </>
  );
}
